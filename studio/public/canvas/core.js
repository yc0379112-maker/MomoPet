/* 拼版画布 · 核心：fabric 画布、缩放平移、标尺、参考线、吸附、撤销重做、快捷键、页面 */

/* 【这里和 /push/ 的分工，别混着改】
   - /push/  推产品长图：楼层 + 组件的结构化编辑器，产出「可复用的推品长图」，样式由 stylelib 统一，
             每个组件的数据能对接 Wind 刷新。改文案、换组件、绑定数据都去那边。
   - /canvas/ 拼版画布：自由拖拽的像素级画布（fabric.js），适合做海报、封面这类一次性视觉稿，
             没有组件语义、没有 Wind 绑定，产出是图片。
   两者共用同一套「创建项目 / 保存」后端入口（/api/canvas），但渲染模型完全独立，
   不要试图把 push 的组件渲染搬进这里，也不要把 fabric 的自由布局塞回 push。 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const API = '/api/canvas';
  const PROPS = ['assetId', 'kind', 'locked', 'hidden', 'name', 'cvRole', 'cvClip', 'cvId'];

  const state = {
    projectId: '',
    projectName: '未命名画布',
    size: { w: 1080, h: 1440 },
    pages: [],
    active: 0,
    zoom: 1,
    tool: 'select',
    dirty: false,
    guides: { x: [], y: [] },
    history: { stack: [], idx: -1, timer: 0, lock: false, seq: 0 },
    clipboard: null,
    saving: false,
    loaded: false,
    snap: localStorage.getItem('cv_snap') !== '0',
    grid: localStorage.getItem('cv_grid') === '1',
    pageLoading: 0,
    navSeq: 0,
  };

  let canvas = null;
  let wrap = null;
  let scroll = null;
  let spaceDown = false;
  let panning = null;

  /* ---------------------------- 小工具 ---------------------------- */

  function notify(msg) {
    if (window.UI && UI.toast) return UI.toast(msg);
    let box = $('cvNotice');
    if (!box) {
      box = document.createElement('div');
      box.id = 'cvNotice';
      box.className = 'cv-notice';
      document.body.appendChild(box);
    }
    box.textContent = msg;
    box.classList.add('on');
    clearTimeout(box._t);
    box._t = setTimeout(() => box.classList.remove('on'), 2200);
  }

  function askConfirm(opts) {
    if (window.UI && window.UI.confirm) return window.UI.confirm(opts);
    return Promise.resolve(window.confirm((opts && opts.message) || ''));
  }

  function api(path, options) {
    const opt = Object.assign({ headers: options && options.body ? { 'Content-Type': 'application/json' } : undefined }, options || {});
    return fetch(API + path, opt).then((r) => r.text().then((text) => {
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch (e) { body = { error: text }; }
      if (!r.ok || (body && body.ok === false)) throw new Error((body && body.error) || ('HTTP ' + r.status));
      return body;
    }));
  }

  function json() {
    if (!canvas) return { version: '5.3.0', objects: [] };
    return canvas.toJSON(PROPS);
  }

  function setDirty(on) {
    state.dirty = Boolean(on);
    const el = $('cvSaveState');
    if (el) {
      el.textContent = state.dirty ? '未保存' : '已保存';
      el.classList.toggle('is-dirty', state.dirty);
    }
  }

  /* ---------------------------- 画布初始化 ---------------------------- */

  function init(el) {
    wrap = $('cvCanvasWrap');
    scroll = $('cvScroll');
    canvas = new fabric.Canvas(el, {
      preserveObjectStacking: true,
      selection: true,
      backgroundColor: '#ffffff',
      fireRightClick: true,
      stopContextMenu: true,
    });
    applySizeToCanvas();
    bindCanvasEvents();
    bindWheel();
    bindKeyboard();
    bindSpacePan();
    bindRulerGuides();
    bindToolbar();
    bindZoomButtons();
    bindPageBar();
    setTool('select');
    pushHistory(true);
    state.loaded = true;
    if (window.ResizeObserver && scroll) new ResizeObserver(() => fit()).observe(scroll);
  }

  function applySizeToCanvas() {
    if (!canvas) return;
    canvas.setZoom(state.zoom);
    canvas.setDimensions({ width: Math.round(state.size.w * state.zoom), height: Math.round(state.size.h * state.zoom) });
    canvas.setBackgroundColor(currentBgColor(), canvas.renderAll.bind(canvas));
    drawRulers();
    sizeCanvasWrap();
    renderZoomLabel();
    drawGrid();
    // 画布在滚动容器里，缩放或滚动后要重算命中偏移，否则鼠标坐标会飘
    canvas.calcOffset();
  }

  // 标尺占上方 / 左侧 22px，画布离边 30px（含 8px 间隙），右下同样留 30px
  const RULER = 30;

  function sizeCanvasWrap() {
    if (!wrap) return;
    wrap.style.width = Math.round(state.size.w * state.zoom) + RULER * 2 + 'px';
    wrap.style.height = Math.round(state.size.h * state.zoom) + RULER * 2 + 'px';
  }

  function canvasRect() {
    const inner = wrap && wrap.querySelector('.cv-canvas-inner');
    return (inner || wrap).getBoundingClientRect();
  }

  function currentPage() {
    return state.pages[state.active] || null;
  }

  function currentBgColor() {
    const page = currentPage();
    const bg = page && page.bg;
    if ((bg && (bg.type === 'image' || bg.type === 'transparent')) || !bg) return 'rgba(0,0,0,0)';
    return bg.color || '#ffffff';
  }

  function applyPageBackground() {
    const page = currentPage();
    const bg = (page && page.bg) || { type: 'color', color: '#ffffff' };
    const pageId = page && page.id;
    const navSeq = state.navSeq;
    const sizeW = state.size.w;
    const sizeH = state.size.h;
    if (canvas.backgroundImage) {
      canvas.setBackgroundImage(null, canvas.renderAll.bind(canvas));
    }
    canvas.setBackgroundColor(bg.type === 'image' || bg.type === 'transparent' ? 'rgba(0,0,0,0)' : (bg.color || '#ffffff'), canvas.renderAll.bind(canvas));
    if (bg.type === 'image' && bg.image) {
      fabric.Image.fromURL(bg.image, (img) => {
        const cur = currentPage();
        if (!img || !canvas || !cur || cur.id !== pageId || navSeq !== state.navSeq || sizeW !== state.size.w || sizeH !== state.size.h) return;
        const k = Math.max(state.size.w / img.width, state.size.h / img.height);
        img.set({ left: 0, top: 0, originX: 'left', originY: 'top', scaleX: k, scaleY: k, selectable: false, evented: false });
        canvas.setBackgroundImage(img, canvas.renderAll.bind(canvas));
      }, { crossOrigin: 'anonymous' });
    }
  }

  /* ---------------------------- 缩放 / 平移 ---------------------------- */

  function setZoom(z, point) {
    const next = Math.max(0.05, Math.min(4, Math.round(z * 100) / 100));
    const prev = state.zoom;
    state.zoom = next;
    // 以鼠标位置为中心缩放：换算到滚动容器里的坐标
    if (point && scroll) {
      const rect = scroll.getBoundingClientRect();
      const cx = point.x - rect.left + scroll.scrollLeft;
      const cy = point.y - rect.top + scroll.scrollTop;
      const k = next / prev;
      applySizeToCanvas();
      scroll.scrollLeft = cx * k - (point.x - rect.left);
      scroll.scrollTop = cy * k - (point.y - rect.top);
    } else {
      applySizeToCanvas();
    }
    if (CV.renderProps) CV.renderProps();
  }

  function fit() {
    if (!scroll) return;
    const availW = Math.max(120, scroll.clientWidth - 64);
    const availH = Math.max(120, scroll.clientHeight - 64);
    const z = Math.min(availW / state.size.w, availH / state.size.h, 1);
    state.zoom = Math.max(0.05, Math.round(z * 100) / 100);
    applySizeToCanvas();
    scroll.scrollLeft = 0;
    scroll.scrollTop = 0;
  }

  function renderZoomLabel() {
    const el = $('cvZoomVal');
    if (el) el.textContent = Math.round(state.zoom * 100) + '%';
  }

  function bindWheel() {
    if (!scroll) return;
    scroll.addEventListener('scroll', () => { if (canvas) canvas.calcOffset(); }, { passive: true });
    scroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const step = e.deltaY > 0 ? 0.9 : 1.1;
      setZoom(state.zoom * step, { x: e.clientX, y: e.clientY });
    }, { passive: false });

    // 拖动画布空白处 = 平移（不需要按空格也能用，和常见设计工具一致）
    scroll.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      if (e.button === 0 && !spaceDown && e.target.closest('.canvas-container, .cv-ruler, .cv-guides')) return;
      if (e.button === 1) e.preventDefault();
      panning = { x: e.clientX, y: e.clientY, l: scroll.scrollLeft, t: scroll.scrollTop };
      scroll.classList.add('is-panning');
    });
    window.addEventListener('pointermove', (e) => {
      if (!panning) return;
      scroll.scrollLeft = panning.l - (e.clientX - panning.x);
      scroll.scrollTop = panning.t - (e.clientY - panning.y);
    });
    window.addEventListener('pointerup', () => {
      if (!panning) return;
      panning = null;
      scroll.classList.remove('is-panning');
    });
  }

  function bindZoomButtons() {
    const out = $('cvZoomOut');
    const inn = $('cvZoomIn');
    const fitBtn = $('cvFit');
    if (out) out.addEventListener('click', () => setZoom(state.zoom - 0.1));
    if (inn) inn.addEventListener('click', () => setZoom(state.zoom + 0.1));
    if (fitBtn) fitBtn.addEventListener('click', fit);
  }

  function bindSpacePan() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !isTyping(e)) { spaceDown = true; if (scroll) scroll.classList.add('is-space'); }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') { spaceDown = false; if (scroll) scroll.classList.remove('is-space'); }
    });
  }

  /* ---------------------------- 标尺 / 参考线 ---------------------------- */

  function drawRulers() {
    const rh = $('cvRulerH');
    const rv = $('cvRulerV');
    if (!rh || !rv) return;
    const w = Math.round(state.size.w * state.zoom);
    const h = Math.round(state.size.h * state.zoom);
    const dpr = window.devicePixelRatio || 1;

    rh.width = Math.max(1, Math.round(w * dpr));
    rh.height = Math.round(22 * dpr);
    rh.style.width = w + 'px';
    rh.style.height = '22px';
    const ch = rh.getContext('2d');
    ch.setTransform(dpr, 0, 0, dpr, 0, 0);
    ch.clearRect(0, 0, w, 22);
    ch.fillStyle = '#eef3fa';
    ch.fillRect(0, 0, w, 22);
    ch.strokeStyle = 'rgba(20,45,90,.16)';
    ch.fillStyle = '#7b8aa1';
    ch.font = '10px sans-serif';
    ch.beginPath();
    const stepDesign = state.zoom >= 1 ? 50 : state.zoom >= 0.5 ? 100 : 200;
    for (let x = 0; x <= state.size.w; x += stepDesign) {
      const sx = Math.round(x * state.zoom) + 0.5;
      const major = x % (stepDesign * 2) === 0;
      ch.moveTo(sx, major ? 6 : 13);
      ch.lineTo(sx, 22);
      if (major) ch.fillText(String(x), sx + 3, 11);
    }
    ch.stroke();

    rv.width = Math.round(22 * dpr);
    rv.height = Math.max(1, Math.round(h * dpr));
    rv.style.width = '22px';
    rv.style.height = h + 'px';
    const cv = rv.getContext('2d');
    cv.setTransform(dpr, 0, 0, dpr, 0, 0);
    cv.clearRect(0, 0, 22, h);
    cv.fillStyle = '#eef3fa';
    cv.fillRect(0, 0, 22, h);
    cv.strokeStyle = 'rgba(20,45,90,.16)';
    cv.fillStyle = '#7b8aa1';
    cv.font = '10px sans-serif';
    cv.beginPath();
    for (let y = 0; y <= state.size.h; y += stepDesign) {
      const sy = Math.round(y * state.zoom) + 0.5;
      const major = y % (stepDesign * 2) === 0;
      cv.moveTo(major ? 6 : 13, sy);
      cv.lineTo(22, sy);
      if (major) {
        cv.save();
        cv.translate(10, sy + 3);
        cv.rotate(-Math.PI / 2);
        cv.fillText(String(y), 0, 0);
        cv.restore();
      }
    }
    cv.stroke();
    drawGrid();
    drawGuideLines();
  }

  function guideLayer() {
    let layer = $('cvGuides');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'cvGuides';
      layer.className = 'cv-guides';
      const inner = wrap.querySelector('.cv-canvas-inner') || wrap;
      inner.appendChild(layer);
    }
    return layer;
  }

  function drawGrid() {
    const layer = guideLayer();
    let grid = layer.querySelector('.cv-grid-layer');
    if (!state.grid) { if (grid) grid.remove(); return; }
    if (!grid) {
      grid = document.createElement('div');
      grid.className = 'cv-grid-layer';
      layer.insertBefore(grid, layer.firstChild);
    }
    const minor = 20 * state.zoom;
    const major = 100 * state.zoom;
    grid.style.backgroundImage =
      'linear-gradient(to right, rgba(47,127,240,.10) 1px, transparent 1px),' +
      'linear-gradient(to bottom, rgba(47,127,240,.10) 1px, transparent 1px),' +
      'linear-gradient(to right, rgba(47,127,240,.18) 1px, transparent 1px),' +
      'linear-gradient(to bottom, rgba(47,127,240,.18) 1px, transparent 1px)';
    grid.style.backgroundSize = minor + 'px ' + minor + 'px, ' + minor + 'px ' + minor + 'px, ' + major + 'px ' + major + 'px, ' + major + 'px ' + major + 'px';
  }

  function toggleGrid(on) {
    state.grid = typeof on === 'boolean' ? on : !state.grid;
    localStorage.setItem('cv_grid', state.grid ? '1' : '0');
    drawGrid();
    return state.grid;
  }

  function toggleSnap(on) {
    state.snap = typeof on === 'boolean' ? on : !state.snap;
    localStorage.setItem('cv_snap', state.snap ? '1' : '0');
    if (!state.snap) clearSnapLines();
    return state.snap;
  }

  function drawGuideLines() {
    const layer = guideLayer();
    layer.querySelectorAll('.cv-guide').forEach((n) => n.remove());
    const mk = (axis, value) => {
      const line = document.createElement('div');
      line.className = 'cv-guide cv-guide-' + axis;
      line.dataset.axis = axis;
      line.dataset.value = String(value);
      if (axis === 'x') line.style.left = Math.round(value * state.zoom) + 'px';
      else line.style.top = Math.round(value * state.zoom) + 'px';
      line.title = '双击删除参考线';
      line.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        state.guides[axis] = state.guides[axis].filter((v) => v !== value);
        drawGuideLines();
        snapshotNow();
      });
      layer.appendChild(line);
    };
    state.guides.x.forEach((v) => mk('x', v));
    state.guides.y.forEach((v) => mk('y', v));
  }

  // 从标尺拖出参考线
  function bindRulerGuides() {
    const rh = $('cvRulerH');
    const rv = $('cvRulerV');
    const start = (axis) => (e) => {
      e.preventDefault();
      const rect = canvasRect();
      const move = (ev) => {
        const value = axis === 'x'
          ? Math.round((ev.clientX - rect.left) / state.zoom)
          : Math.round((ev.clientY - rect.top) / state.zoom);
        const layer = guideLayer();
        let temp = layer.querySelector('.cv-guide-temp');
        if (!temp) {
          temp = document.createElement('div');
          temp.className = 'cv-guide cv-guide-temp cv-guide-' + axis;
          layer.appendChild(temp);
        }
        if (axis === 'x') temp.style.left = Math.round(value * state.zoom) + 'px';
        else temp.style.top = Math.round(value * state.zoom) + 'px';
      };
      const up = (ev) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        const layer = guideLayer();
        const temp = layer.querySelector('.cv-guide-temp');
        if (temp) temp.remove();
        const value = axis === 'x'
          ? Math.round((ev.clientX - rect.left) / state.zoom)
          : Math.round((ev.clientY - rect.top) / state.zoom);
        if (value >= 0 && value <= (axis === 'x' ? state.size.w : state.size.h)) {
          if (state.guides[axis].indexOf(value) < 0) state.guides[axis].push(value);
          drawGuideLines();
          commit();
          notify(axis === 'x' ? '已添加竖向参考线 ' + value + 'px（双击可删除）' : '已添加横向参考线 ' + value + 'px（双击可删除）');
        }
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };
    if (rh) rh.addEventListener('pointerdown', start('x'));
    if (rv) rv.addEventListener('pointerdown', start('y'));
  }

  /* ---------------------------- 吸附 ---------------------------- */

  const SNAP = 6;

  function objectRect(obj) {
    const r = obj.getBoundingRect(true, true);
    return { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  }

  function snapTargets(exclude) {
    const xs = [0, state.size.w / 2, state.size.w];
    const ys = [0, state.size.h / 2, state.size.h];
    canvas.getObjects().forEach((o) => {
      if (o === exclude || o.excludeFromExport || o.hidden) return;
      const r = objectRect(o);
      xs.push(r.left, r.cx, r.right);
      ys.push(r.top, r.cy, r.bottom);
    });
    state.guides.x.forEach((v) => xs.push(v));
    state.guides.y.forEach((v) => ys.push(v));
    return { xs, ys };
  }

  let snapLines = [];

  function showSnapLines(lines) {
    const layer = guideLayer();
    layer.querySelectorAll('.cv-snap').forEach((n) => n.remove());
    lines.forEach((l) => {
      const n = document.createElement('div');
      n.className = 'cv-snap cv-snap-' + l.axis;
      if (l.axis === 'x') n.style.left = Math.round(l.value * state.zoom) + 'px';
      else n.style.top = Math.round(l.value * state.zoom) + 'px';
      layer.appendChild(n);
    });
  }

  function clearSnapLines() {
    const layer = $('cvGuides');
    if (layer) layer.querySelectorAll('.cv-snap').forEach((n) => n.remove());
    snapLines = [];
  }

  function applySnap(obj) {
    if (!state.snap || !obj || obj.kind === 'guide') { clearSnapLines(); return; }
    const r = objectRect(obj);
    const t = snapTargets(obj);
    const th = SNAP / state.zoom;
    let dx = 0;
    let dy = 0;
    let bx = null;
    let by = null;
    [r.left, r.cx, r.right].forEach((v) => {
      t.xs.forEach((tv) => {
        const d = tv - v;
        if (Math.abs(d) <= th && (bx === null || Math.abs(d) < Math.abs(dx))) { dx = d; bx = tv; }
      });
    });
    [r.top, r.cy, r.bottom].forEach((v) => {
      t.ys.forEach((tv) => {
        const d = tv - v;
        if (Math.abs(d) <= th && (by === null || Math.abs(d) < Math.abs(dy))) { dy = d; by = tv; }
      });
    });
    if (bx !== null) { obj.left += dx; obj.setCoords(); }
    if (by !== null) { obj.top += dy; obj.setCoords(); }
    snapLines = [];
    if (bx !== null) snapLines.push({ axis: 'x', value: bx });
    if (by !== null) snapLines.push({ axis: 'y', value: by });
    showSnapLines(snapLines);
  }

  /* ---------------------------- 撤销 / 重做 ---------------------------- */

  function historySnapshot() {
    const page = currentPage();
    return JSON.stringify({
      v: 2,
      size: state.size,
      bg: page && page.bg ? page.bg : { type: 'color', color: '#ffffff' },
      guides: state.guides,
      json: json(),
    });
  }

  function pushHistory(initial, clean) {
    const h = state.history;
    if (!canvas || (h.lock && !initial)) return;
    const snap = historySnapshot();
    if (!initial) {
      if (h.stack[h.idx] === snap) return;
      h.stack = h.stack.slice(0, h.idx + 1);
      h.stack.push(snap);
      if (h.stack.length > 60) h.stack.shift();
      h.idx = h.stack.length - 1;
    } else {
      h.stack = [snap];
      h.idx = 0;
    }
    updateUndoBtns();
    if (!clean) setDirty(true);
  }

  function commit() {
    clearTimeout(state.history.timer);
    if (state.history.lock) return;
    state.history.timer = setTimeout(() => { if (!state.history.lock) pushHistory(false); }, 260);
  }

  function snapshotNow() {
    clearTimeout(state.history.timer);
    pushHistory(false);
  }

  function applyObjectFlags(obj, seenIds) {
    if (!obj) return;
    const ids = seenIds || (CV._seenCvIds = new Set());
    if (!obj.cvId || ids.has(obj.cvId)) obj.cvId = 'cvo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    ids.add(obj.cvId);
    if (obj.locked) {
      obj.selectable = false;
      obj.evented = false;
      obj.lockMovementX = obj.lockMovementY = true;
      obj.lockScalingX = obj.lockScalingY = true;
      obj.lockRotation = true;
    }
    if (obj.hidden) obj.visible = false;
    if (obj.type === 'image' && obj.cvClip && window.CVObjects && CVObjects.restoreClip) CVObjects.restoreClip(obj);
    if (obj.type === 'group' && typeof obj.getObjects === 'function') obj.getObjects().forEach(applyObjectFlags);
  }

  function syncSizeUi() {
    const meta = $('cvMeta');
    if (meta) meta.textContent = state.size.w + ' × ' + state.size.h;
  }

  function loadJson(snap) {
    const h = state.history;
    clearTimeout(h.timer);
    let data = null;
    try { data = JSON.parse(snap); } catch (e) { data = null; }
    const wrapped = data && data.v === 2 && data.json;
    const objectsJson = wrapped ? JSON.stringify(data.json) : snap;
    const seq = ++h.seq;
    h.lock = true;
    state.pageLoading += 1;
    if (wrapped) {
      if (data.size && isFinite(data.size.w) && isFinite(data.size.h)) state.size = { w: data.size.w, h: data.size.h };
      state.guides = { x: [], y: [] };
      (data.guides && data.guides.x || []).forEach((v) => { if (isFinite(v)) state.guides.x.push(v); });
      (data.guides && data.guides.y || []).forEach((v) => { if (isFinite(v)) state.guides.y.push(v); });
      const page = currentPage();
      if (page && data.bg) page.bg = data.bg;
      syncSizeUi();
    }
    canvas.loadFromJSON(objectsJson, () => {
      if (seq !== h.seq) { state.pageLoading = Math.max(0, state.pageLoading - 1); return; }
      CV._seenCvIds = new Set();
      canvas.getObjects().forEach((o) => applyObjectFlags(o, CV._seenCvIds));
      canvas.setZoom(state.zoom);
      canvas.setDimensions({ width: Math.round(state.size.w * state.zoom), height: Math.round(state.size.h * state.zoom) });
      applyPageBackground();
      drawGrid();
      drawGuideLines();
      canvas.renderAll();
      h.lock = false;
      state.pageLoading = Math.max(0, state.pageLoading - 1);
      updateUndoBtns();
      CV.refreshUI();
    });
  }

  function undo() {
    const h = state.history;
    if (h.idx <= 0) { notify('没有可撤销的操作'); return; }
    h.idx -= 1;
    loadJson(h.stack[h.idx]);
    setDirty(true);
    notify('已撤销');
  }

  function redo() {
    const h = state.history;
    if (h.idx >= h.stack.length - 1) { notify('没有可重做的操作'); return; }
    h.idx += 1;
    loadJson(h.stack[h.idx]);
    setDirty(true);
    notify('已重做');
  }

  function updateUndoBtns() {
    const u = $('cvUndo');
    const r = $('cvRedo');
    if (u) u.disabled = state.history.idx <= 0;
    if (r) r.disabled = state.history.idx >= state.history.stack.length - 1;
  }

  /* ---------------------------- 画布事件 ---------------------------- */

  function bindCanvasEvents() {
    canvas.on('object:modified', () => { commit(); CV.refreshUI(); });
    canvas.on('object:added', (e) => { if (!state.history.lock && !e.target.kind) commit(); });
    canvas.on('object:removed', () => { if (!state.history.lock) commit(); });
    canvas.on('object:moving', (e) => applySnap(e.target));
    canvas.on('object:scaling', (e) => applySnap(e.target));
    canvas.on('mouse:up', () => clearSnapLines());
    canvas.on('selection:created', () => CV.refreshUI());
    canvas.on('selection:updated', () => CV.refreshUI());
    canvas.on('selection:cleared', () => CV.refreshUI());
    canvas.on('object:rotating', () => {});
    canvas.on('mouse:move', (e) => {
      const pos = $('cvPos');
      if (!pos) return;
      const p = canvas.getPointer(e.e);
      pos.textContent = Math.round(p.x) + ', ' + Math.round(p.y);
    });
  }

  /* ---------------------------- 工具 ---------------------------- */

  function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll('#cvTools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
    if (!canvas) return;
    if (tool !== 'select') {
      canvas.discardActiveObject();
      canvas.renderAll();
      canvas.defaultCursor = 'crosshair';
      canvas.hoverCursor = 'crosshair';
    } else {
      canvas.defaultCursor = 'default';
      canvas.hoverCursor = 'move';
    }
    if (window.CVObjects) CVObjects.onTool(tool);
  }

  function bindToolbar() {
    document.querySelectorAll('#cvTools button').forEach((b) => {
      b.addEventListener('click', () => {
        const tool = b.dataset.tool;
        if (tool === 'image') { if (window.CVProject) CVProject.pickImages(); return; }
        setTool(tool);
      });
    });
    const undoBtn = $('cvUndo');
    const redoBtn = $('cvRedo');
    if (undoBtn) undoBtn.addEventListener('click', undo);
    if (redoBtn) redoBtn.addEventListener('click', redo);
    document.querySelectorAll('#cvAlign button').forEach((b) => {
      b.addEventListener('click', () => { if (window.CVObjects) CVObjects.align(b.dataset.align); });
    });
    document.querySelectorAll('#cvLayerOps button').forEach((b) => {
      b.addEventListener('click', () => { if (window.CVObjects) CVObjects.layerOp(b.dataset.op); });
    });
    const del = $('cvDelete');
    if (del) del.addEventListener('click', () => { if (window.CVObjects) CVObjects.removeSelected(); });
    const group = $('cvGroup');
    if (group) group.addEventListener('click', () => { if (window.CVObjects) CVObjects.group(); });
    const ungroup = $('cvUngroup');
    if (ungroup) ungroup.addEventListener('click', () => { if (window.CVObjects) CVObjects.ungroup(); });
    const lock = $('cvLock');
    if (lock) lock.addEventListener('click', () => { if (window.CVObjects) CVObjects.toggleLock(); });
    const hide = $('cvHide');
    if (hide) hide.addEventListener('click', () => { if (window.CVObjects) CVObjects.toggleHide(); });
  }

  function bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      const view = $('view-canvas');
      if (!view || !view.classList.contains('on')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (window.CVProject) CVProject.save(true); return; }
      if (mod && e.key.toLowerCase() === 'c') { if (window.CVObjects) CVObjects.copy(); return; }
      if (mod && e.key.toLowerCase() === 'x') { e.preventDefault(); if (window.CVObjects) { CVObjects.copy(); CVObjects.removeSelected(); } return; }
      if (mod && e.key.toLowerCase() === 'v') return; // 由 paste 事件统一处理图片 / 对象
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); if (window.CVObjects) CVObjects.duplicate(); return; }
      if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); if (window.CVObjects) CVObjects.textStyle('bold'); return; }
      if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); if (window.CVObjects) CVObjects.textStyle('italic'); return; }
      if (mod && e.key.toLowerCase() === 'u') { e.preventDefault(); if (window.CVObjects) CVObjects.textStyle('underline'); return; }
      if (mod && e.key.toLowerCase() === 'g') { e.preventDefault(); if (e.shiftKey) { if (window.CVObjects) CVObjects.ungroup(); } else if (window.CVObjects) CVObjects.group(); return; }
      if (mod && e.key === ']') { e.preventDefault(); if (window.CVObjects) CVObjects.layerOp(e.shiftKey ? 'front' : 'up'); return; }
      if (mod && e.key === '[') { e.preventDefault(); if (window.CVObjects) CVObjects.layerOp(e.shiftKey ? 'back' : 'down'); return; }
      if (!mod && (e.key === '+' || e.key === '=')) { e.preventDefault(); setZoom(state.zoom * 1.15); return; }
      if (!mod && e.key === '-') { e.preventDefault(); setZoom(state.zoom / 1.15); return; }
      if (!mod && e.key === '0') { e.preventDefault(); fit(); return; }
      if (!mod && e.key === '?') { e.preventDefault(); if (window.CVProject) CVProject.openHelp(); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); canvas.discardActiveObject(); const sel = new fabric.ActiveSelection(canvas.getObjects().filter((o) => o.selectable), { canvas }); canvas.setActiveObject(sel); canvas.requestRenderAll(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (window.CVObjects) CVObjects.removeSelected(); return; }
      if (e.key === 'Escape') { setTool('select'); canvas.discardActiveObject(); canvas.requestRenderAll(); return; }
      const map = { v: 'select', t: 'text', r: 'rect', o: 'circle', l: 'line', a: 'arrow', p: 'pen' };
      if (!mod && map[e.key.toLowerCase()]) { setTool(map[e.key.toLowerCase()]); return; }
      // 方向键微调
      const activeObj = canvas.getActiveObject();
      if (!activeObj) return;
      const step = e.shiftKey ? 10 : 1;
      let dx = 0; let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;
      e.preventDefault();
      if (activeObj.locked) return;
      activeObj.set({ left: activeObj.left + dx, top: activeObj.top + dy });
      activeObj.setCoords();
      if (activeObj.type === 'activeSelection') activeObj.forEachObject((o) => o.setCoords());
      canvas.requestRenderAll();
      commit();
      if (CV.renderProps) CV.renderProps();
    });
  }

  function isTyping(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  }

  /* ---------------------------- 页面 ---------------------------- */

  function newPage(name) {
    saveCurrentPage();
    const page = { id: 'p' + Date.now().toString(36), name: name || ('页面 ' + (state.pages.length + 1)), bg: { type: 'color', color: '#ffffff' }, json: { version: '5.3.0', objects: [] } };
    state.pages.push(page);
    state.active = state.pages.length - 1;
    loadPage(page);
    renderPageBar();
    setDirty(true);
    return page;
  }

  function saveCurrentPage(force) {
    const page = currentPage();
    if (!page || !canvas) return false;
    // loadFromJSON 尚未完成时，画布上还是上一页内容，绝不能写回当前页
    if (state.pageLoading && !force) return false;
    page.json = json();
    page.guides = { x: state.guides.x.slice(), y: state.guides.y.slice() };
    return true;
  }

  function loadPage(page) {
    if (!page) return;
    const seq = ++state.history.seq;
    state.pageLoading += 1;
    clearTimeout(state.history.timer);
    state.history.lock = true;
    state.guides = {
      x: Array.isArray(page.guides && page.guides.x) ? page.guides.x.filter(isFinite) : [],
      y: Array.isArray(page.guides && page.guides.y) ? page.guides.y.filter(isFinite) : [],
    };
    canvas.loadFromJSON(page.json || { version: '5.3.0', objects: [] }, () => {
      if (seq !== state.history.seq) { state.pageLoading = Math.max(0, state.pageLoading - 1); return; }
      CV._seenCvIds = new Set();
      canvas.getObjects().forEach((o) => applyObjectFlags(o, CV._seenCvIds));
      canvas.setZoom(state.zoom);
      canvas.setDimensions({ width: Math.round(state.size.w * state.zoom), height: Math.round(state.size.h * state.zoom) });
      applyPageBackground();
      drawGrid();
      drawGuideLines();
      canvas.renderAll();
      state.history.lock = false;
      state.pageLoading = Math.max(0, state.pageLoading - 1);
      pushHistory(true, true);
      CV.refreshUI();
      renderPageBar();
    });
  }

  function switchPage(i) {
    if (i === state.active) return;
    saveCurrentPage();
    state.active = i;
    loadPage(currentPage());
  }

  function deletePage(i) {
    if (state.pages.length <= 1) { notify('至少保留一个页面'); return; }
    saveCurrentPage();
    state.pages.splice(i, 1);
    state.active = Math.max(0, Math.min(state.pages.length - 1, state.active));
    loadPage(currentPage());
    setDirty(true);
  }

  function renderPageBar() {
    const bar = $('cvPages');
    if (!bar) return;
    bar.innerHTML = state.pages.map((p, i) => ''
      + '<button class="cv-page' + (i === state.active ? ' on' : '') + '" data-i="' + i + '">'
      +   '<span>' + escapeHtml(p.name || ('页面 ' + (i + 1))) + '</span>'
      +   (state.pages.length > 1 ? '<i data-del="' + i + '" title="删除页面">×</i>' : '')
      + '</button>').join('') + '<button class="cv-page-add" id="cvPageAdd" title="新增页面">＋</button>';
    bar.querySelectorAll('.cv-page').forEach((b) => {
      b.addEventListener('click', async (e) => {
        if (e.target.closest('[data-del]')) {
          e.stopPropagation();
          const i = Number(e.target.getAttribute('data-del'));
          if (!await askConfirm({ title: '删除页面', message: '删除这个页面？', danger: true, confirmText: '删除' })) return;
          deletePage(i);
          return;
        }
        switchPage(Number(b.dataset.i));
      });
    });
    const add = bar.querySelector('#cvPageAdd');
    if (add) add.addEventListener('click', () => newPage());
  }

  function bindPageBar() {
    renderPageBar();
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------------------------- 对外 API ---------------------------- */

  const CV = window.CV = {
    state,
    get canvas() { return canvas; },
    PROPS,
    init,
    api,
    notify,
    json,
    setDirty,
    fit,
    setZoom,
    setTool,
    undo,
    redo,
    snapshotNow,
    commit,
    pushHistory,
    applySizeToCanvas,
    applyPageBackground,
    drawRulers,
    renderZoomLabel,
    currentPage,
    saveCurrentPage,
    newPage,
    loadPage,
    deletePage,
    switchPage,
    renderPageBar,
    escapeHtml,
    applyObjectFlags,
    syncSizeUi,
    toggleGrid,
    toggleSnap,
    clearSnapLines,
    refreshUI() {
      if (CV.renderProps) CV.renderProps();
      if (CV.renderLayers) CV.renderLayers();
      if (CV.renderAssets) CV.renderAssets();
    },
  };
})();
