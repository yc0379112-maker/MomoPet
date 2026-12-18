/* 等待画面 · 2D 版 —— 组件逻辑
 *
 * 用法：
 *   const w = Wait2D.mount(document.querySelector('#slot'), { duration: 9000 });
 *   w.setProgress(0.5);      // 真实加载时由外部驱动进度（0~1）
 *   w.setStage(2);           // 或者直接指定阶段
 *   w.destroy();
 *
 * auto:true（默认）时自己按 duration 走完一遍，方便演示。
 *
 * 写成普通脚本而不是 ES module：这样双击 index.html（file://）也能跑，
 * 浏览器不允许 file:// 下的 module import。
 */
(function (root){
'use strict';

const STAGES = [
  { label: '熟睡中', at: 0.00, src: 'assets/stage-1.jpg' },
  { label: '慢慢醒来', at: 0.36, src: 'assets/stage-2.jpg' },
  { label: '伸个懒腰', at: 0.64, src: 'assets/stage-3.jpg' },
  { label: '醒啦', at: 0.90, src: 'assets/stage-4.jpg' }
];

const PAW_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
  '<ellipse cx="12" cy="16.2" rx="6.2" ry="5"/>' +
  '<ellipse cx="4.9" cy="10.4" rx="2.3" ry="3"/>' +
  '<ellipse cx="9.4" cy="6.2" rx="2.3" ry="3"/>' +
  '<ellipse cx="14.6" cy="6.2" rx="2.3" ry="3"/>' +
  '<ellipse cx="19.1" cy="10.4" rx="2.3" ry="3"/>' +
  '</svg>';

function stageOf(p){
  let i = 0;
  for (let k = 0; k < STAGES.length; k++) if (p >= STAGES[k].at) i = k;
  return i;
}

function mount(host, opts){
  const o = Object.assign({ auto: true, duration: 9000, base: '.', message: '正在打开博道电商平台', doneMessage: '博道电商平台已就绪', static: false }, opts || {});
  const asset = f => o.base.replace(/\/$/, '') + '/' + f;

  host.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'w2d' + (o.static ? ' is-static' : '');
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.innerHTML =
    '<div class="w2d-hero"><img alt=""></div>' +
    '<div class="w2d-row">' +
      '<span class="w2d-paw">' + PAW_SVG + '</span>' +
      '<span class="w2d-msg"><span class="w2d-msg-text"></span><span class="w2d-dots"><i></i><i></i><i></i></span></span>' +
      '<span class="w2d-pill"></span>' +
    '</div>' +
    '<div class="w2d-bar"><i></i></div>' +
    '<ol class="w2d-stages"></ol>';
  host.appendChild(root);

  const heroImg = root.querySelector('.w2d-hero img');
  const msgText = root.querySelector('.w2d-msg-text');
  const dots = root.querySelector('.w2d-dots');
  const pill = root.querySelector('.w2d-pill');
  const bar = root.querySelector('.w2d-bar i');
  const list = root.querySelector('.w2d-stages');

  heroImg.src = asset('assets/hero.jpg');
  heroImg.alt = '小猫趴在台面上睡着等你';

  const items = STAGES.map(s => {
    const li = document.createElement('li');
    const im = document.createElement('img');
    im.src = asset(s.src);
    im.alt = s.label;
    im.loading = 'lazy';
    li.appendChild(im);
    list.appendChild(li);
    return li;
  });

  let progress = 0;
  let stage = -1;
  let raf = 0;
  let timers = [];
  let alive = true;
  let t0 = 0;

  function paint(){
    bar.style.width = (Math.max(0, Math.min(1, progress)) * 100).toFixed(1) + '%';
    const i = stageOf(progress);
    if (i !== stage){
      stage = i;
      pill.textContent = STAGES[i].label;
      /* 重启动画：去掉类再强制回流，否则连续换阶段时不会重新弹 */
      pill.classList.remove('is-pop');
      void pill.offsetWidth;
      pill.classList.add('is-pop');
      items.forEach((li, k) => {
        li.classList.toggle('is-on', k === i);
        li.classList.toggle('is-done', k < i);
      });
    }
    const done = progress >= 1;
    msgText.textContent = done ? o.doneMessage : o.message;
    dots.style.display = done ? 'none' : 'inline-flex';
  }

  function setProgress(p){
    progress = Math.max(0, Math.min(1, +p || 0));
    paint();
  }

  function setStage(i){
    const k = Math.max(0, Math.min(STAGES.length - 1, i | 0));
    /* 落在这一阶段的起点稍后一点，避免 0.36 这种边界值来回跳 */
    setProgress(STAGES[k].at + (k === 0 ? 0 : 0.001));
  }

  function stop(){
    if (raf){ cancelAnimationFrame(raf); raf = 0; }
    timers.forEach(clearTimeout);
    timers = [];
  }

  function start(){
    stop();
    progress = 0; stage = -1; paint();
    if (!o.auto) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    /* 减少动效时不做逐帧动画，直接分四段定时切换 */
    if (reduce){
      STAGES.forEach((s, k) => {
        timers.push(setTimeout(() => { if (alive) setStage(k); }, o.duration * (k / STAGES.length)));
      });
      timers.push(setTimeout(() => { if (alive) setProgress(1); }, o.duration));
      return;
    }
    t0 = performance.now();
    const step = now => {
      /* rAF 的时间戳是帧开始时间，可能比 t0 还早一点，夹住避免负数 */
      const t = Math.max(0, Math.min(1, (now - t0) / o.duration));
      /* 稍微前快后慢：真实加载也是开头快、收尾慢 */
      setProgress(1 - Math.pow(1 - t, 1.6));
      raf = t < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  }

  paint();

  return {
    el: root,
    setProgress, setStage, start, stop,
    get progress(){ return progress; },
    get stage(){ return stage; },
    destroy(){ alive = false; stop(); host.innerHTML = ''; }
  };
}

const Wait2D = { mount };
if (typeof module !== 'undefined' && module.exports) module.exports = Wait2D;
else root.Wait2D = Wait2D;
})(typeof window !== 'undefined' ? window : globalThis);
