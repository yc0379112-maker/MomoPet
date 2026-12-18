'use strict';
/* 把 petdemo/scene.js 在 Node 里真渲染成 PNG。
 *
 * 为什么需要：改 3D 场景如果看不见画面，就只能盲写——上一版就是这么变成"纸箱"的。
 * 这个脚本用软件光栅器（scripts/lib/softrender.cjs）渲染，
 * 和页面里的 WebGL 用同一份 scene.js，所以构图/配色/描边线宽都能直接看出来。
 *
 * 用法：node scripts/pet-preview.cjs [输出路径] [缩放]
 */

const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { SoftRenderer } = require('./lib/softrender.cjs');
const { SoftCanvas } = require('./lib/softcanvas.cjs');

const ROOT = path.join(__dirname, '..');
const OUT = process.argv[2] || path.join(ROOT, '.tmp', 'pet-preview.png');
const SCALE = parseFloat(process.argv[3] || '2');

(async () => {
  /* Node 没有 document：给场景一个软件 canvas 用来画贴图 */
  globalThis.document = {
    createElement(tag){
      if (tag === 'canvas') return new SoftCanvas(1, 1);
      return { style: {} };
    }
  };
  globalThis.window = { devicePixelRatio: 1 };

  const THREE = await import(pathToFileURL(path.join(ROOT, 'public/petdemo/vendor/three.module.min.js')).href);
  const sceneMod = await import(pathToFileURL(path.join(ROOT, 'public/petdemo/scene.js')).href);

  const W = sceneMod.SPEC.W, H = sceneMod.SPEC.H;
  const RW = Math.round(W * SCALE), RH = Math.round(H * SCALE);

  const t0 = Date.now();
  const built = sceneMod.buildScene(THREE, {
    makeCanvas: (w, h) => new SoftCanvas(w, h),
    H: H
  });
  const { scene, camera, groundMat } = built;
  console.log('场景构建', Date.now() - t0, 'ms');

  /* 统计 */
  let meshes = 0, tris = 0;
  scene.traverse(o => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    tris += Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
  });
  console.log('Mesh', meshes, ' 三角面', tris);

  /* ---------- 反射通道：镜像相机渲染一遍 ---------- */
  const vcam = sceneMod.makeMirrorCamera(THREE, camera, 0);
  const texMat = sceneMod.mirrorMatrix(THREE, vcam);
  const rt = new SoftRenderer(THREE, RW, RH);
  rt.prepare(scene);
  rt.buildShadows(scene);
  rt.clear([0.004, 0.006, 0.012]);
  rt.render(scene, vcam, { skip: o => o.userData.noMirror || o.userData.isOutline });

  /* ---------- 主通道 ---------- */
  const main = new SoftRenderer(THREE, RW, RH);
  main.prepare(scene);
  main.buildShadows(scene);
  main.clear([0.004, 0.006, 0.012]);
  groundMat.userData.soft.rt = rt;
  groundMat.userData.soft.matrix = texMat;
  groundMat.userData.soft.tex = groundMat.uniforms.tBase.value;
  main.render(scene, camera, {});

  /* ---------- 雨丝（屏幕空间叠加，和页面一致） ---------- */
  drawRain(main, RW, RH);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await main.toPNG(OUT);
  console.log('输出', OUT, RW + 'x' + RH, ' 总耗时', Date.now() - t0, 'ms');
  console.log('主通道: 三角面', main.stats.tris, ' 着色像素', main.stats.px);
})().catch(e => { console.error('失败:', e); process.exit(1); });

/* 雨丝：固定种子的斜线，半透明。
   关键是"看得见但不能糊住招牌"——上一版 170 根 × 0.05~0.18 透明度，
   把白色招牌糊成了条形码。 */
function drawRain(r, W, H){
  let seed = 90210;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const col = r.col;
  const k = W / 520;
  const N = Math.round(96 * k);
  for (let i = 0; i < N; i++){
    const x0 = rnd() * (W + 80) - 40;
    const y0 = rnd() * H;
    const len = (7 + rnd() * 13) * k;
    const dx = -len * 0.15, dy = len;
    const a = 0.034 + rnd() * 0.075;
    const steps = Math.ceil(Math.hypot(dx, dy));
    for (let s = 0; s < steps; s++){
      const x = Math.round(x0 + dx * s / steps), y = Math.round(y0 + dy * s / steps);
      if (x < 0 || x >= W || y < 0 || y >= H) continue;
      const o = (y * W + x) * 3;
      col[o] = col[o] * (1 - a) + 0.62 * a;
      col[o + 1] = col[o + 1] * (1 - a) + 0.72 * a;
      col[o + 2] = col[o + 2] * (1 - a) + 0.88 * a;
    }
  }
}
