/* 等待画面 · 2D 版 —— 工作台正式组件
 *
 * 只有一只猫，而且是**会动**的猫：
 *   1. 猫的造型直接从参考图里「描」出来（见 cat-data.js），所以长得就是参考图那只猫，
 *      而不是另画一只。轮廓是矢量路径，任何尺寸都清晰。
 *   2. 四个阶段（趴睡 → 眯眼将醒 → 伸懒腰打哈欠 → 坐直睁眼）是同一只猫的四个姿态，
 *      进度在阶段之间连续插值 —— 猫是「动过去」的，不是四张图交叉淡变。
 *   3. 叠加与进度无关的持续小动作：呼吸、摇尾、抖耳、眨眼、Zzz 飘浮、汗滴晃动、星光闪烁。
 *
 * 用法：
 *   const w = Wait2D.mount(hostEl, {
 *     message: '正在生成…',
 *     doneMessage: '生成完成',
 *     auto: false,        // 工作台里一律 false，由真实进度驱动
 *     layout: 'auto'      // auto | wide | tall | mini
 *   });
 *   w.setProgress(0.5);    // 真实进度 0~1
 *   w.setStage(2);         // 或者直接指定阶段
 *   w.setMessage('正在校色…');
 *   w.setHint('已等待 12 秒');
 *   w.setTime(1.5);        // 冻结在某一时刻（截图自检用）
 *   w.destroy();
 *
 * 动画由 mount 时启动的 rAF 驱动，不依赖 start()：
 * 宿主（jielan.js / complib-studio.js）只调 setProgress，从不调 start()。
 * auto 只决定「进度要不要自己往前走」，和猫的小动作无关。
 *
 * 写成普通脚本而不是 ES module：演示页要能双击（file://）打开。
 */
(function (root){
'use strict';

const STAGES = [
  { label: '熟睡中',   at: 0.00 },
  { label: '慢慢醒来', at: 0.36 },
  { label: '伸个懒腰', at: 0.64 },
  { label: '醒啦',     at: 0.90 }
];

const PAW_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
  '<ellipse cx="12" cy="16.2" rx="6.2" ry="5"/>' +
  '<ellipse cx="4.9" cy="10.4" rx="2.3" ry="3"/>' +
  '<ellipse cx="9.4" cy="6.2" rx="2.3" ry="3"/>' +
  '<ellipse cx="14.6" cy="6.2" rx="2.3" ry="3"/>' +
  '<ellipse cx="19.1" cy="10.4" rx="2.3" ry="3"/>' +
  '</svg>';

/* ================= 猫：描出来的矢量造型 ================= */

const DATA = root.W2D_CAT;
const VB = DATA.vb;                 // [x, y, w, h] —— 直接用原图坐标
const ART_RATIO = VB[2] / VB[3];
const SD = DATA.stages;             // 四个阶段的描图数据

const INK = '#6e4d33';              // 描边棕
const FUR = '#fdfbf7';              // 猫身奶白
const EYE = '#3d7fc4';              // 眼睛蓝
const ZZ = '#a9cbe6';               // Zzz / 汗滴浅蓝
const BLUSH = '#f4a79f';            // 腮红
const MOUTH = '#f0908c';            // 嘴
const SPARK = '#fbcb62';            // 星光黄
const DESK_TOP = '#fde0c0', DESK_FRONT = '#e6c198', DESK_LINE = '#a8805e', SHADE = '#d9b488';

const f  = n => String(Math.round(n * 10) / 10);
const f2 = n => String(Math.round(Math.max(0, Math.min(1, n)) * 100) / 100);
const smooth = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const lerp = (a, b, u) => a + (b - a) * u;

/* 进度 → 阶段关键帧。阶段文案在 0.36 / 0.64 / 0.90 切换，
   姿态过渡故意横跨这些点：文案换的时候猫正在动，而不是先换文案再动。 */
const KEYS = [
  [0.00, 0], [0.28, 0],
  [0.40, 1], [0.54, 1],
  [0.66, 2], [0.78, 2],
  [0.89, 3], [1.00, 3]
];

function segAt(p){
  p = Math.max(0, Math.min(1, p));
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1][0]) i++;
  const span = KEYS[i + 1][0] - KEYS[i][0];
  const lin = span > 0 ? (p - KEYS[i][0]) / span : 0;
  return { i: KEYS[i][1], j: KEYS[i + 1][1], u: lin * lin * (3 - 2 * lin) };
}

/* 尾巴枢轴（尾巴和身体相接的地方），摇尾巴时绕它转。四个阶段各一个。 */
const TAIL_PIVOT = [[300, 362], [302, 358], [300, 352], [292, 352]];

function loopPath(loop){
  let d = '';
  for (let i = 0; i < loop.length; i++){
    d += (i ? 'L' : 'M') + f(loop[i][0]) + ',' + f(loop[i][1]);
  }
  return d + 'Z';
}

function catSVG(){
  const desk = DATA.desk;
  const dTop = 356, dFront = 430, dBottom = 459;
  return '' +
  '<svg class="w2d-cat" viewBox="' + VB[0] + ' ' + VB[1] + ' ' + VB[2] + ' ' + VB[3] + '" ' +
    'xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">' +
    /* 台面：浅色台面 + 深一点的立面，外圈一道木色描边 */
    '<g class="c-desk">' +
      '<rect x="' + desk.x0 + '" y="' + dTop + '" width="' + (desk.x1 - desk.x0) + '" height="' + (dBottom - dTop) + '" rx="10" fill="' + DESK_FRONT + '"/>' +
      '<path d="M' + desk.x0 + ',' + (dFront) + ' V' + (dTop + 10) + ' a10,10 0 0 1 10,-10 H' + (desk.x1 - 10) + ' a10,10 0 0 1 10,10 V' + dFront + ' Z" fill="' + DESK_TOP + '"/>' +
      '<line x1="' + desk.x0 + '" y1="' + dFront + '" x2="' + desk.x1 + '" y2="' + dFront + '" stroke="' + DESK_LINE + '" stroke-width="3" opacity=".55"/>' +
      '<rect x="' + desk.x0 + '" y="' + dTop + '" width="' + (desk.x1 - desk.x0) + '" height="' + (dBottom - dTop) + '" rx="10" fill="none" stroke="' + DESK_LINE + '" stroke-width="6"/>' +
    '</g>' +
    '<ellipse class="c-shade" cx="190" cy="392" rx="118" ry="9" fill="' + SHADE + '" opacity=".45"/>' +
    /* 身体：整只猫（含尾巴）的轮廓，奶白填充 + 棕色描边 */
    '<path class="c-body" fill="' + FUR + '" stroke="' + INK + '" stroke-width="5.6" stroke-linejoin="round"/>' +
    /* 猫身内部的棕色线条（爪、腿、尾巴内沿），四个阶段各一组，按阶段淡入淡出 */
    '<g class="c-ink" fill="' + INK + '" fill-rule="evenodd">' +
      '<g class="c-ink0"></g><g class="c-ink1"></g><g class="c-ink2"></g><g class="c-ink3"></g>' +
    '</g>' +
    /* 五官 */
    '<g class="c-face">' +
      '<g class="c-blush" fill="' + BLUSH + '">' +
        '<circle class="c-bl-l1"/><circle class="c-bl-l2"/><circle class="c-br-l1"/><circle class="c-br-l2"/>' +
      '</g>' +
      '<path class="c-arc-l" fill="none" stroke="' + EYE + '" stroke-width="7.5" stroke-linecap="round"/>' +
      '<path class="c-arc-r" fill="none" stroke="' + EYE + '" stroke-width="7.5" stroke-linecap="round"/>' +
      '<rect class="c-eye-l" fill="' + EYE + '"/><rect class="c-eye-r" fill="' + EYE + '"/>' +
      '<path class="c-nose" fill="none" stroke="' + INK + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<ellipse class="c-mouth" fill="' + MOUTH + '"/>' +
    '</g>' +
    /* 点缀：Zzz、汗滴、星光 */
    '<g class="c-zzz" fill="none" stroke="' + ZZ + '" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round">' +
      '<path class="c-z0"/><path class="c-z1"/><path class="c-z2"/><path class="c-z3"/><path class="c-z4"/>' +
    '</g>' +
    '<g class="c-drops" fill="' + ZZ + '">' +
      '<ellipse class="c-d0"/><ellipse class="c-d1"/><ellipse class="c-d2"/><ellipse class="c-d3"/>' +
    '</g>' +
    '<g class="c-sparks" fill="none" stroke="' + SPARK + '" stroke-width="12" stroke-linecap="round">' +
      '<path class="c-s0"/><path class="c-s1"/><path class="c-s2"/>' +
    '</g>' +
  '</svg>';
}

/* 把 SVG 里的节点抓出来，draw(t, p) 每帧按「时间 t + 平滑进度 p」重算所有形状 */
function bindCat(svg){
  const q = s => svg.querySelector(s);
  const body = q('.c-body');
  const inks = [q('.c-ink0'), q('.c-ink1'), q('.c-ink2'), q('.c-ink3')];
  const blL1 = q('.c-bl-l1'), blL2 = q('.c-bl-l2'), blR1 = q('.c-br-l1'), blR2 = q('.c-br-l2');
  const arcL = q('.c-arc-l'), arcR = q('.c-arc-r');
  const eyeL = q('.c-eye-l'), eyeR = q('.c-eye-r');
  const nose = q('.c-nose'), mouth = q('.c-mouth');
  const zs = [q('.c-z0'), q('.c-z1'), q('.c-z2'), q('.c-z3'), q('.c-z4')];
  const drops = [q('.c-d0'), q('.c-d1'), q('.c-d2'), q('.c-d3')];
  const sps = [q('.c-s0'), q('.c-s1'), q('.c-s2')];

  /* 静态内容只写一次：每个连通块一条路径（外环 + 自己的洞环，evenodd 填充） */
  const SVGNS = 'http://www.w3.org/2000/svg';
  for (let i = 0; i < 4; i++){
    for (const group of SD[i].ink){
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', group.map(loopPath).join(''));
      inks[i].appendChild(p);
    }
  }

  /* 属性没变就不写 DOM —— 每帧几十个属性，值多数是稳定的 */
  const last = new Map();
  function setA(el, k, v){
    let m = last.get(el);
    if (!m){ m = {}; last.set(el, m); }
    if (m[k] === v) return;
    m[k] = v;
    el.setAttribute(k, v);
  }

  /* 鼻子中心：四个阶段各量一个 */
  const noseC = SD.map(s => {
    if (!s.nose.length) return null;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const group of s.nose)
      for (const loop of group)
        for (const p of loop){
          if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
          if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
        }
    return [(x0 + x1) / 2, (y0 + y1) / 2];
  });

  function draw(t, p){
    const sg = segAt(p);
    const A = SD[sg.i], B = SD[sg.j], u = sg.u;
    const w = [0, 0, 0, 0];
    w[sg.i] = 1 - u;
    if (sg.j !== sg.i) w[sg.j] = u;

    /* ---- 与进度无关的持续小动作 ---- */
    const breath = Math.sin(t * 1.85);              // 呼吸，约 3.4 秒一次
    const s1 = Math.sin(t * 2.3), s2 = Math.sin(t * 2.3 + 0.9);
    const wag = 0.35 + 0.65 * smooth(0.1, 0.9, p);   // 越醒尾巴甩得越开

    /* ---- 轮廓：阶段间插值，再叠呼吸 / 摇尾 / 抖耳 ---- */
    const ca = A.contour, cb = B.contour;
    const px = TAIL_PIVOT[sg.i], py = TAIL_PIVOT[sg.j];
    const tx = lerp(px[0], py[0], u), ty = lerp(px[1], py[1], u);
    let yTop = 1e9, yBot = -1e9;
    for (let k = 0; k < ca.length; k++){
      const y = lerp(ca[k][1], cb[k][1], u);
      if (y < yTop) yTop = y;
      if (y > yBot) yBot = y;
    }
    /* 耳朵尖：左半边和右半边各取最高点 */
    let cxm = 0;
    for (let k = 0; k < ca.length; k++) cxm += lerp(ca[k][0], cb[k][0], u);
    cxm /= ca.length;
    let eL = null, eR = null;
    for (let k = 0; k < ca.length; k++){
      const x = lerp(ca[k][0], cb[k][0], u), y = lerp(ca[k][1], cb[k][1], u);
      if (x < cxm){ if (!eL || y < eL[1]) eL = [x, y]; }
      else { if (!eR || y < eR[1]) eR = [x, y]; }
    }
    /* 抖耳：左右耳错开时间，偶尔抖一下 */
    const ep1 = t % 3.7, ep2 = (t + 1.9) % 5.3;
    const earA = ep1 < 0.4 ? -13 * Math.sin(Math.PI * ep1 / 0.4) : 0;
    const earB = ep2 < 0.4 ?  12 * Math.sin(Math.PI * ep2 / 0.4) : 0;

    let d = '';
    for (let k = 0; k < ca.length; k++){
      let x = lerp(ca[k][0], cb[k][0], u);
      let y = lerp(ca[k][1], cb[k][1], u);

      /* 呼吸：越靠上起伏越大，脚底不动 */
      const lift = (yBot - y) / Math.max(1, yBot - yTop);
      y -= 2.4 * breath * lift * lift;

      /* 摇尾：离尾巴枢轴越远转得越多 */
      const dx = x - tx, dy = y - ty;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 6){
        const tw = smooth(18, 96, dist) * wag;
        const ang = (5.5 * s1 + 2.5 * s2) * tw * Math.PI / 180;
        const cs = Math.cos(ang), sn = Math.sin(ang);
        x = tx + dx * cs - dy * sn;
        y = ty + dx * sn + dy * cs;
      }

      /* 抖耳：绕耳根转一个小角度 */
      if (earA && eL){
        const ex = x - eL[0], ey = y - (eL[1] + 34);
        const ew = smooth(46, 4, Math.sqrt(ex * ex + ey * ey));
        if (ew > 0){
          const ang = earA * ew * Math.PI / 180, cs = Math.cos(ang), sn = Math.sin(ang);
          x = eL[0] + ex * cs - ey * sn;
          y = eL[1] + 34 + ex * sn + ey * cs;
        }
      }
      if (earB && eR){
        const ex = x - eR[0], ey = y - (eR[1] + 34);
        const ew = smooth(46, 4, Math.sqrt(ex * ex + ey * ey));
        if (ew > 0){
          const ang = earB * ew * Math.PI / 180, cs = Math.cos(ang), sn = Math.sin(ang);
          x = eR[0] + ex * cs - ey * sn;
          y = eR[1] + 34 + ex * sn + ey * cs;
        }
      }
      d += (k ? 'L' : 'M') + f(x) + ',' + f(y);
    }
    setA(body, 'd', d + 'Z');

    /* ---- 内部线条：按阶段权重淡入淡出 ---- */
    for (let i = 0; i < 4; i++){
      setA(inks[i], 'opacity', f2(w[i] > 0.02 ? Math.min(1, w[i] * 1.6) : 0));
    }

    /* ---- 五官：位置尺寸跟着阶段插值 ---- */
    const eLc = [lerp(A.eyeL.cx, B.eyeL.cx, u), lerp(A.eyeL.cy, B.eyeL.cy, u)];
    const eRc = [lerp(A.eyeR.cx, B.eyeR.cx, u), lerp(A.eyeR.cy, B.eyeR.cy, u)];
    const eLw = lerp(A.eyeL.w, B.eyeL.w, u), eLh = lerp(A.eyeL.h, B.eyeL.h, u);
    const eRw = lerp(A.eyeR.w, B.eyeR.w, u), eRh = lerp(A.eyeR.h, B.eyeR.h, u);
    /* 睁眼程度：只有最后一个阶段是睁开的 */
    const open = lerp(sg.i === 3 ? 1 : 0, sg.j === 3 ? 1 : 0, u);

    /* 眨眼：只有睁着眼的时候才眨 */
    let blink = 1;
    const bp = t % 3.1;
    if (open > 0.6 && bp < 0.18) blink = 1 - Math.sin(Math.PI * bp / 0.18) * 0.92;

    const arcOp = 1 - smooth(0.25, 0.75, open);
    const pillOp = smooth(0.25, 0.75, open);
    const arc = (c, w2, h2) => {
      const x0 = c[0] - w2 / 2 + 4, x1 = c[0] + w2 / 2 - 4, y0 = c[1] - h2 * 0.24;
      return 'M' + f(x0) + ',' + f(y0) + ' Q' + f(c[0]) + ',' + f(c[1] + h2 * 0.8) + ' ' + f(x1) + ',' + f(y0);
    };
    setA(arcL, 'd', arc(eLc, eLw, eLh));
    setA(arcR, 'd', arc(eRc, eRw, eRh));
    setA(arcL, 'opacity', f2(arcOp));
    setA(arcR, 'opacity', f2(arcOp));

    const pill = (el, c, w2, h2) => {
      const hh = Math.max(1.5, h2 * blink);
      setA(el, 'x', f(c[0] - w2 / 2));
      setA(el, 'y', f(c[1] - hh / 2));
      setA(el, 'width', f(w2));
      setA(el, 'height', f(hh));
      setA(el, 'rx', f(Math.min(w2 / 2, hh / 2)));
      setA(el, 'opacity', f2(pillOp));
    };
    pill(eyeL, eLc, eLw, eLh);
    pill(eyeR, eRc, eRw, eRh);

    /* 腮红：两团并排的小圆 */
    const blush = (b1, b2, b) => {
      if (!b){ setA(b1, 'r', '0'); setA(b2, 'r', '0'); return; }
      const r = b.h * 0.44, off = Math.max(r * 0.9, b.w / 2 - r);
      setA(b1, 'cx', f(b.cx - off)); setA(b1, 'cy', f(b.cy)); setA(b1, 'r', f(r));
      setA(b2, 'cx', f(b.cx + off)); setA(b2, 'cy', f(b.cy)); setA(b2, 'r', f(r));
    };
    const bl = {
      cx: lerp(A.blushL.cx, B.blushL.cx, u), cy: lerp(A.blushL.cy, B.blushL.cy, u),
      w: lerp(A.blushL.w, B.blushL.w, u), h: lerp(A.blushL.h, B.blushL.h, u)
    };
    const br = {
      cx: lerp(A.blushR.cx, B.blushR.cx, u), cy: lerp(A.blushR.cy, B.blushR.cy, u),
      w: lerp(A.blushR.w, B.blushR.w, u), h: lerp(A.blushR.h, B.blushR.h, u)
    };
    blush(blL1, blL2, bl);
    blush(blR1, blR2, br);

    /* 鼻子：跟着脸走的两拱波浪线 */
    const na = noseC[sg.i], nb = noseC[sg.j];
    if (na && nb){
      const nx = lerp(na[0], nb[0], u), ny = lerp(na[1], nb[1], u) - 1.6 * breath;
      setA(nose, 'd',
        'M' + f(nx - 17) + ',' + f(ny + 4) +
        ' Q' + f(nx - 8.5) + ',' + f(ny - 11) + ' ' + f(nx) + ',' + f(ny + 4) +
        ' Q' + f(nx + 8.5) + ',' + f(ny - 11) + ' ' + f(nx + 17) + ',' + f(ny + 4));
      setA(nose, 'opacity', '1');
    } else {
      setA(nose, 'opacity', '0');
    }

    /* 嘴：只有伸懒腰那个阶段有 */
    const mOp = w[2];
    if (A.mouth && mOp > 0.01){
      const m = A.mouth;
      const mx = lerp(m.cx, B.mouth ? B.mouth.cx : m.cx, u), my = lerp(m.cy, B.mouth ? B.mouth.cy : m.cy, u);
      setA(mouth, 'cx', f(mx)); setA(mouth, 'cy', f(my));
      setA(mouth, 'rx', f(m.w / 2)); setA(mouth, 'ry', f(m.h / 2));
      setA(mouth, 'opacity', f2(mOp));
    } else if (B.mouth && mOp > 0.01){
      const m = B.mouth;
      setA(mouth, 'cx', f(m.cx)); setA(mouth, 'cy', f(m.cy));
      setA(mouth, 'rx', f(m.w / 2)); setA(mouth, 'ry', f(m.h / 2));
      setA(mouth, 'opacity', f2(mOp));
    } else {
      setA(mouth, 'opacity', '0');
    }

    /* ---- Zzz：五个 Z 依次往上飘、淡出、循环 ---- */
    const zOp = w[0];
    const zsrc = SD[0].dots;
    for (let i = 0; i < 5; i++){
      const z = zsrc[i];
      if (!z || zOp < 0.01){ setA(zs[i], 'opacity', '0'); continue; }
      const ph = ((t / 3.4) + i * 0.19) % 1;
      const x = z.cx - 5 * ph, y = z.cy - 16 * ph;
      const sw = z.w * 0.72, sh = z.h * 0.78;
      setA(zs[i], 'd',
        'M' + f(x - sw / 2) + ',' + f(y - sh / 2) +
        ' H' + f(x + sw / 2) +
        ' L' + f(x - sw / 2) + ',' + f(y + sh / 2) +
        ' H' + f(x + sw / 2));
      setA(zs[i], 'opacity', f2(zOp * (0.25 + 0.75 * Math.sin(Math.PI * ph))));
    }

    /* ---- 汗滴：阶段二、阶段三各两滴，轻轻晃 ---- */
    for (let i = 0; i < 4; i++){
      const st = i < 2 ? 1 : 2;
      const src = SD[st].dots[i % 2];
      const op = w[st];
      if (!src || op < 0.01){ setA(drops[i], 'opacity', '0'); continue; }
      const wob = Math.sin(t * 3.1 + i * 1.3);
      setA(drops[i], 'cx', f(src.cx + 2.2 * wob));
      setA(drops[i], 'cy', f(src.cy + 3.4 * Math.sin(t * 2.2 + i)));
      setA(drops[i], 'rx', f(src.w / 2));
      setA(drops[i], 'ry', f(src.h / 2));
      setA(drops[i], 'transform', 'rotate(' + f(-18 + 6 * wob) + ',' + f(src.cx) + ',' + f(src.cy) + ')');
      setA(drops[i], 'opacity', f2(op * (0.72 + 0.28 * wob)));
    }

    /* ---- 星光：头右上角三道短划，一伸一缩地闪 ---- */
    const spOp = w[3];
    const sp = SD[3].sparks;
    for (let i = 0; i < 3; i++){
      const s = sp[i];
      if (!s || spOp < 0.01){ setA(sps[i], 'opacity', '0'); continue; }
      const ang = (-81 + i * 32) * Math.PI / 180;
      const len = Math.max(s.w, s.h) * (0.72 + 0.16 * Math.sin(t * 4.6 + i * 1.9));
      const ox = s.cx - Math.cos(ang) * len / 2, oy = s.cy - Math.sin(ang) * len / 2;
      setA(sps[i], 'd',
        'M' + f(ox) + ',' + f(oy) +
        ' L' + f(ox + Math.cos(ang) * len) + ',' + f(oy + Math.sin(ang) * len));
      setA(sps[i], 'opacity', f2(spOp * (0.7 + 0.3 * Math.sin(t * 4.2 + i * 2.1))));
    }
  }

  return { draw };
}

function stageOf(p){
  let i = 0;
  for (let k = 0; k < STAGES.length; k++) if (p >= STAGES[k].at) i = k;
  return i;
}

function mount(host, opts){
  const o = Object.assign({
    auto: true,
    duration: 9000,
    base: '/wait2d',          // 保留给旧调用方，矢量版不再需要加载任何图片
    message: '正在打开博道电商平台',
    doneMessage: '博道电商平台已就绪',
    static: false,
    layout: 'auto'
  }, opts || {});

  const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let animate = !o.static && !reduce;

  host.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'w2d' + (o.static ? ' is-static' : '');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.innerHTML =
    '<div class="w2d-art"></div>' +
    '<div class="w2d-side">' +
      '<div class="w2d-row">' +
        '<span class="w2d-paw">' + PAW_SVG + '</span>' +
        '<span class="w2d-msg"><span class="w2d-msg-text"></span><span class="w2d-dots"><i></i><i></i><i></i></span></span>' +
        '<span class="w2d-pill"></span>' +
      '</div>' +
      '<div class="w2d-bar"><i></i></div>' +
      '<div class="w2d-hint"></div>' +
      '<ol class="w2d-steps"></ol>' +
    '</div>';
  host.appendChild(el);

  const art = el.querySelector('.w2d-art');
  art.innerHTML = catSVG();
  const cat = bindCat(art.querySelector('.w2d-cat'));

  const msgText = el.querySelector('.w2d-msg-text');
  const dots = el.querySelector('.w2d-dots');
  const pill = el.querySelector('.w2d-pill');
  const bar = el.querySelector('.w2d-bar i');
  const hint = el.querySelector('.w2d-hint');
  const row = el.querySelector('.w2d-row');
  const list = el.querySelector('.w2d-steps');

  const items = STAGES.map(s => {
    const li = document.createElement('li');
    const dot = document.createElement('i');
    const tag = document.createElement('span');
    tag.textContent = s.label;
    li.appendChild(dot);
    li.appendChild(tag);
    list.appendChild(li);
    return li;
  });

  let progress = 0;   // 外部给的真实进度
  let ps = 0;         // 平滑后的进度：猫跟着它动，真实进度跳变时猫不会瞬移
  let stage = -1;
  let raf = 0;
  let timers = [];
  let alive = true;
  let t0 = 0;
  let tAnim = 0;      // 小动作的时钟
  let lastNow = 0;
  let autoOn = false; // 自动播放进行中
  let externalMsg = '';   // 外部 setMessage 设过的文字，优先于默认文案
  let mode = '';

  /* ---------- 布局：按容器实际尺寸算两种排法 ----------
     wide（宽扁容器）：左插画 + 右信息列。
     tall（近方容器）：上插画 + 下信息列。 */
  function layout(){
    if (!alive) return;
    const cs = window.getComputedStyle(el);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const gap = parseFloat(cs.columnGap) || 16;

    const W = el.clientWidth - padX;
    const H = el.clientHeight - padY;
    if (W < 40 || H < 40) return;          // 还没布局好，等下一次 resize

    const statusH = (row.offsetHeight || 22) + 10 + 6 + (hint.offsetHeight ? 7 + hint.offsetHeight : 0);
    const stepsH = list.offsetHeight || 0;

    let next = o.layout;
    if (next !== 'wide' && next !== 'tall' && next !== 'mini'){
      next = (W / H >= 1.45) ? 'wide' : 'tall';
    }
    /* mini 是给「又矮又扁」的容器用的（横排：插画 + 一行状态）。
       小方容器不能走 mini —— 横排会超出宽度，猫被裁掉。 */
    if (next !== 'mini' && H < 210 && W / H >= 1.6) next = 'mini';

    let artW, artH, sideW;

    if (next === 'mini'){
      artH = Math.max(24, H - statusH - gap);
      artW = artH * ART_RATIO;
      /* 横排：状态文字至少留 120，否则一行字都放不下 */
      const roomForArt = W - gap - 120;
      if (artW > roomForArt){
        artW = Math.max(0, roomForArt);
        artH = artW / ART_RATIO;
      }
      sideW = Math.max(0, Math.min(420, W - gap - artW));
    } else if (next === 'wide'){
      const sideMin = Math.min(320, W - gap);
      artH = H;
      artW = artH * ART_RATIO;
      const artCap = Math.min(W * WIDE_ART_SHARE, W - gap - sideMin);
      if (artW > artCap){
        artW = Math.max(0, artCap);
        artH = artW / ART_RATIO;
      }
      sideW = Math.max(0, Math.min(SIDE_MAX, W - gap - artW));
    } else {
      const availH = H - statusH - STEPS_MARGIN - stepsH - gap;
      artH = Math.max(24, Math.min(availH, H * TALL_ART_SHARE));
      artW = artH * ART_RATIO;
      if (artW > W){ artW = W; artH = artW / ART_RATIO; }
      sideW = Math.min(W, Math.max(artW, 380));
    }

    el.style.setProperty('--w2d-art-w', artW.toFixed(1) + 'px');
    el.style.setProperty('--w2d-art-h', artH.toFixed(1) + 'px');
    el.style.setProperty('--w2d-side-w', sideW.toFixed(1) + 'px');

    if (next !== mode){
      el.classList.remove('is-tall', 'is-wide', 'is-mini');
      el.classList.add('is-' + next);
      mode = next;
    }
  }

  function paint(){
    bar.style.width = (Math.max(0, Math.min(1, progress)) * 100).toFixed(1) + '%';
    const i = stageOf(progress);
    if (i !== stage){
      stage = i;
      pill.textContent = STAGES[i].label;
      pill.classList.remove('is-pop');
      void pill.offsetWidth;
      pill.classList.add('is-pop');
      items.forEach((li, k) => {
        li.classList.toggle('is-on', k === i);
        li.classList.toggle('is-done', k < i);
      });
    }
    const done = progress >= 1;
    msgText.textContent = externalMsg || (done ? o.doneMessage : o.message);
    dots.style.display = done ? 'none' : 'inline-flex';
  }

  function setProgress(p){
    progress = Math.max(0, Math.min(1, +p || 0));
    paint();
    if (!animate) { ps = progress; cat.draw(tAnim, ps); }
  }

  function setStage(i){
    const k = Math.max(0, Math.min(STAGES.length - 1, i | 0));
    setProgress(STAGES[k].at + (k === 0 ? 0 : 0.001));
  }

  function setMessage(t){
    const next = (t == null ? '' : String(t)).trim();
    if (next === externalMsg) return;
    externalMsg = next;
    paint();
  }

  function setHint(t){
    const next = (t == null ? '' : String(t)).trim();
    if (hint.textContent !== next) hint.textContent = next;
    layout();   /* 副行出现/消失会改变底部高度，主体要重排 */
  }

  /* 冻结在某一时刻：截图自检用。传 null 恢复。 */
  function setTime(t){
    if (t == null){ if (animate && !raf) { lastNow = 0; raf = requestAnimationFrame(tick); } return; }
    if (raf){ cancelAnimationFrame(raf); raf = 0; }
    tAnim = +t || 0;
    ps = progress;
    cat.draw(tAnim, ps);
  }

  /* 静态模式开关。演示页「自动播放」用：挂载时是静态的，之后要恢复动画。 */
  function setStatic(flag){
    o.static = !!flag;
    animate = !o.static && !reduce;
    el.classList.toggle('is-static', o.static);
    if (!animate){
      stop();
      autoOn = false;
      ps = progress;
      cat.draw(tAnim, ps);
    } else if (!raf){
      lastNow = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  function tick(now){
    if (!alive) return;
    const dt = lastNow ? Math.min(0.05, Math.max(0, (now - lastNow) / 1000)) : 0.016;
    lastNow = now;
    tAnim += dt;
    /* 自动播放：进度和动画共用这一条 rAF 链 */
    if (autoOn){
      const t = Math.max(0, Math.min(1, (now - t0) / o.duration));
      progress = 1 - Math.pow(1 - t, 1.6);   /* 稍微前快后慢：真实加载也是开头快、收尾慢 */
      paint();
      if (t >= 1) autoOn = false;
    }
    /* 进度按指数逼近目标（时间常数约 0.26 秒）：真实进度无论是慢慢涨还是一次跳到位，
       猫都是连续地动过去。 */
    ps += (progress - ps) * (1 - Math.exp(-dt / 0.26));
    cat.draw(tAnim, ps);
    raf = requestAnimationFrame(tick);
  }

  function stop(){
    if (raf){ cancelAnimationFrame(raf); raf = 0; }
    timers.forEach(clearTimeout);
    timers = [];
  }

  function start(){
    stop();
    progress = 0; stage = -1; ps = 0; tAnim = 0; lastNow = 0; autoOn = false;
    paint();
    cat.draw(0, 0);
    if (!o.auto) { if (animate) raf = requestAnimationFrame(tick); return; }
    t0 = performance.now();
    if (animate){
      autoOn = true;
      raf = requestAnimationFrame(tick);
      return;
    }
    /* 静态 / 减少动效：不做逐帧动画，直接分四段定时切换 */
    STAGES.forEach((s, k) => {
      timers.push(setTimeout(() => { if (alive) setStage(k); }, o.duration * (k / STAGES.length)));
    });
    timers.push(setTimeout(() => { if (alive) setProgress(1); }, o.duration));
  }

  /* 页面切到后台就别烧 CPU 了 */
  function onVis(){
    if (!animate || !alive) return;
    if (document.hidden){
      if (raf){ cancelAnimationFrame(raf); raf = 0; }
    } else if (!raf){
      lastNow = 0;
      raf = requestAnimationFrame(tick);
    }
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);

  let ro = null;
  if (typeof ResizeObserver !== 'undefined'){
    ro = new ResizeObserver(() => layout());
    ro.observe(el);
  } else {
    window.addEventListener('resize', layout);
  }

  paint();
  layout();
  cat.draw(0, 0);
  if (animate) raf = requestAnimationFrame(tick);

  return {
    el,
    setProgress, setStage, setMessage, setHint, setTime, setStatic, start, stop,
    get progress(){ return progress; },
    get stage(){ return stage; },
    get layout(){ return mode; },
    destroy(){
      alive = false;
      stop();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
      if (ro) ro.disconnect();
      else window.removeEventListener('resize', layout);
      host.innerHTML = '';
    }
  };
}

/* 横版里插画最多占宽度的多少 —— 插画是陪伴，不是主体 */
const WIDE_ART_SHARE = 0.42;
/* 信息列最宽就这么宽：再宽状态文字只有一行，右侧全是空白 */
const SIDE_MAX = 460;
/* 竖版里插画最多占主体高度的多少 —— 再大就压住信息区了 */
const TALL_ART_SHARE = 0.52;
/* 信息列里状态块与步骤条之间 */
const STEPS_MARGIN = 14;

const Wait2D = { mount, STAGES };
if (typeof module !== 'undefined' && module.exports) module.exports = Wait2D;
else root.Wait2D = Wait2D;
})(typeof window !== 'undefined' ? window : globalThis);
