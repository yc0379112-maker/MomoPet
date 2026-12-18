/* 图片素材库 · 自由拼版画布：固定尺寸、多图拖拽缩放、按设定尺寸整图导出 */
(function () {
  'use strict';

  const root = document.getElementById('view-assets');
  const board = document.getElementById('fcBoard');
  if (!root || !board) return;

  const $ = (id) => document.getElementById(id);
  const stage = $('fcStage');
  const canvasEl = $('fcCanvas');
  const hintEl = $('fcHint');
  const placeholder = $('fcPlaceholder');
  const fileInput = $('fcFile');
  const sizeW = $('fcW');
  const sizeH = $('fcH');
  const transparentBox = $('fcTransparent');
  const btnFront = $('fcFront');
  const btnDelete = $('fcDelete');
  const btnClear = $('fcClear');
  const btnExport = $('fcExport');
  const btnToggle = $('fcToggle');
  const bodyEl = $('fcBody');

  const state = {
    w: 1080,
    h: 1440,
    scale: 1,
    items: [],
    sel: null,
    zTop: 0,
    seq: 0,
    flash: '',
    flashTimer: 0,
    exporting: false,
    clearArmed: 0,
    armTimer: 0,
  };

  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const round2 = (n) => Math.round(n * 100) / 100;

  /* ---------------- 画布尺寸与显示比例 ---------------- */

  function fitCanvas() {
    const cw = state.w;
    const ch = state.h;
    const stageW = stage.clientWidth;
    if (!stageW) return;
    const availW = stageW - 36;
    const availH = Math.max(220, Math.min(640, Math.round(window.innerHeight * 0.62)));
    let s = Math.min(1, availW / cw, availH / ch);
    if (!isFinite(s) || s <= 0) s = 1;
    state.scale = s;
    canvasEl.style.width = Math.round(cw * s) + 'px';
    canvasEl.style.height = Math.round(ch * s) + 'px';
    state.items.forEach(layoutItem);
    renderHint();
  }

  function layoutItem(it) {
    const el = it.el;
    el.style.left = round2(it.x * state.scale) + 'px';
    el.style.top = round2(it.y * state.scale) + 'px';
    el.style.width = round2(it.w * state.scale) + 'px';
    el.style.height = round2(it.h * state.scale) + 'px';
    el.style.zIndex = String(it.z);
  }

  function renderHint() {
    const sel = state.sel;
    const extra = sel ? ' · 已选（' + Math.round(sel.w) + ' × ' + Math.round(sel.h) + '）' : '';
    const base = '画布 ' + state.w + ' × ' + state.h + ' · ' + state.items.length + ' 张图片 · 显示 '
      + Math.round(state.scale * 100) + '%' + extra;
    hintEl.textContent = state.flash || base;
    placeholder.hidden = state.items.length > 0;
  }

  function flash(msg) {
    state.flash = msg;
    renderHint();
    clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(() => { state.flash = ''; renderHint(); }, 2600);
  }

  /* ---------------- 选中 ---------------- */

  function select(it) {
    if (state.sel && state.sel !== it) state.sel.el.classList.remove('is-sel');
    state.sel = it || null;
    if (it) it.el.classList.add('is-sel');
    btnFront.disabled = !it;
    btnDelete.disabled = !it;
    renderHint();
  }

  function bringFront(it) {
    if (!it) return;
    it.z = ++state.zTop;
    layoutItem(it);
  }

  /* ---------------- 新建图片 ---------------- */

  function addImage(src, natW, natH) {
    const iw = natW || 400;
    const ih = natH || 300;
    const k = Math.min(1, (state.w * 0.62) / iw, (state.h * 0.62) / ih);
    const dw = Math.max(24, Math.round(iw * k));
    const dh = Math.max(24, Math.round(ih * k));
    const n = state.items.length;
    const it = {
      id: ++state.seq,
      x: Math.round((state.w - dw) / 2) + (n % 5) * 20,
      y: Math.round((state.h - dh) / 2) + (n % 5) * 20,
      w: dw,
      h: dh,
      z: ++state.zTop,
      el: null,
      imgEl: null,
    };

    const el = document.createElement('div');
    el.className = 'fc-item';
    el.setAttribute('data-id', String(it.id));

    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.draggable = false;
    el.appendChild(img);

    ['nw', 'ne', 'sw', 'se'].forEach((dir) => {
      const hd = document.createElement('span');
      hd.className = 'fc-hd fc-hd-' + dir;
      hd.setAttribute('data-dir', dir);
      hd.addEventListener('pointerdown', (ev) => onHandleDown(ev, it, dir));
      el.appendChild(hd);
    });
    el.addEventListener('pointerdown', (ev) => onItemDown(ev, it));

    it.el = el;
    it.imgEl = img;
    canvasEl.appendChild(el);
    state.items.push(it);
    layoutItem(it);
    select(it);
    return it;
  }

  /* ---------------- 拖动与缩放 ---------------- */

  function bindDrag(target, onMove, onUp) {
    const move = (e) => onMove(e);
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      onUp();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  function onItemDown(ev, it) {
    if (ev.button !== 0) return;
    if (ev.target && ev.target.classList && ev.target.classList.contains('fc-hd')) return;
    ev.preventDefault();
    select(it);
    bringFront(it);
    const startX = ev.clientX;
    const startY = ev.clientY;
    const ox = it.x;
    const oy = it.y;
    let moved = false;
    if (it.el.setPointerCapture) { try { it.el.setPointerCapture(ev.pointerId); } catch (e) { /* noop */ } }
    bindDrag(it.el, (e) => {
      const dx = (e.clientX - startX) / state.scale;
      const dy = (e.clientY - startY) / state.scale;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moved = true;
      it.x = ox + dx;
      it.y = oy + dy;
      layoutItem(it);
      renderHint();
    }, () => {
      if (!moved) return;
      it.x = Math.round(it.x);
      it.y = Math.round(it.y);
      layoutItem(it);
      renderHint();
    });
  }

  function onHandleDown(ev, it, dir) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    select(it);
    bringFront(it);
    const startX = ev.clientX;
    const startY = ev.clientY;
    const o = { x: it.x, y: it.y, w: it.w, h: it.h };
    const ratio = o.w / Math.max(1, o.h);
    const hd = ev.currentTarget;
    if (hd.setPointerCapture) { try { hd.setPointerCapture(ev.pointerId); } catch (e) { /* noop */ } }
    bindDrag(hd, (e) => {
      const dx = (e.clientX - startX) / state.scale;
      const dy = (e.clientY - startY) / state.scale;
      let x = o.x;
      let y = o.y;
      let w = o.w;
      let h = o.h;
      if (dir === 'nw' || dir === 'sw') { x = o.x + dx; w = o.w - dx; }
      if (dir === 'ne' || dir === 'se') { w = o.w + dx; }
      if (dir === 'nw' || dir === 'ne') { y = o.y + dy; h = o.h - dy; }
      if (dir === 'sw' || dir === 'se') { h = o.h + dy; }
      if (w < 24) { if (dir === 'nw' || dir === 'sw') x = o.x + o.w - 24; w = 24; }
      if (h < 24) { if (dir === 'nw' || dir === 'ne') y = o.y + o.h - 24; h = 24; }
      if (e.shiftKey) {
        const hh = Math.max(24, w / ratio);
        if (dir === 'nw' || dir === 'ne') y = o.y + o.h - hh;
        h = hh;
      }
      it.x = x;
      it.y = y;
      it.w = w;
      it.h = h;
      layoutItem(it);
      renderHint();
    }, () => {
      it.x = Math.round(it.x);
      it.y = Math.round(it.y);
      it.w = Math.max(24, Math.round(it.w));
      it.h = Math.max(24, Math.round(it.h));
      layoutItem(it);
      renderHint();
    });
  }

  /* ---------------- 上传 ---------------- */

  function readFile(file) {
    return new Promise((resolve) => {
      if (!file || !/^image\//.test(file.type || '')) { resolve(false); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const src = String(reader.result || '');
        if (!src) { resolve(false); return; }
        const probe = new Image();
        probe.onload = () => {
          addImage(src, probe.naturalWidth, probe.naturalHeight);
          resolve(true);
        };
        probe.onerror = () => {
          addImage(src, 400, 300);
          resolve(true);
        };
        probe.src = src;
      };
      reader.onerror = () => resolve(false);
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    let ok = 0;
    for (const f of list) {
      if (await readFile(f)) ok += 1;
    }
    renderHint();
    if (!ok) flash('这些文件不是图片，换 PNG / JPG 再试');
  }

  /* ---------------- 删除 / 置顶 / 清空 ---------------- */

  function removeItem(it) {
    if (!it) return;
    if (it.el && it.el.parentNode) it.el.parentNode.removeChild(it.el);
    state.items = state.items.filter((x) => x !== it);
    if (state.sel === it) {
      state.sel = null;
      btnFront.disabled = true;
      btnDelete.disabled = true;
    }
    renderHint();
  }

  function clearCanvas() {
    state.items.forEach((it) => { if (it.el && it.el.parentNode) it.el.parentNode.removeChild(it.el); });
    state.items = [];
    select(null);
    renderHint();
  }

  /* ---------------- 导出 ---------------- */

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  function exportPng() {
    if (state.exporting) return;
    if (!state.items.length) { flash('画布还是空的，先上传图片'); return; }
    state.exporting = true;
    const oldText = btnExport.textContent;
    btnExport.disabled = true;
    btnExport.textContent = '导出中…';

    const cv = document.createElement('canvas');
    cv.width = state.w;
    cv.height = state.h;
    const ctx = cv.getContext('2d');
    if (!transparentBox.checked) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, state.w, state.h);
    }

    const list = state.items.slice().sort((a, b) => a.z - b.z);
    let chain = Promise.resolve();
    list.forEach((it) => {
      chain = chain.then(() => new Promise((done) => {
        const img = it.imgEl;
        const draw = () => {
          try { ctx.drawImage(img, it.x, it.y, it.w, it.h); } catch (e) { /* noop */ }
          done();
        };
        if (img && img.complete && img.naturalWidth) { draw(); return; }
        if (!img) { done(); return; }
        img.addEventListener('load', draw, { once: true });
        img.addEventListener('error', () => done(), { once: true });
      }));
    });

    chain
      .then(() => new Promise((resolve) => {
        if (cv.toBlob) cv.toBlob((b) => resolve(b), 'image/png');
        else resolve(null);
      }))
      .then((blob) => {
        if (!blob) throw new Error('浏览器不支持导出');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = '自由画布_' + state.w + 'x' + state.h + '_' + stamp() + '.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        flash('已导出 ' + state.w + ' × ' + state.h + ' PNG');
      })
      .catch((e) => {
        flash('导出失败：' + ((e && e.message) || e));
      })
      .then(() => {
        state.exporting = false;
        btnExport.disabled = false;
        btnExport.textContent = oldText || '导出整张图';
      });
  }

  /* ---------------- 尺寸 ---------------- */

  function applySize() {
    const w = parseInt(sizeW.value, 10);
    const h = parseInt(sizeH.value, 10);
    if (!w || !h || w < 64 || h < 64 || w > 8000 || h > 8000) {
      flash('宽高需在 64 – 8000 px 之间');
      return;
    }
    state.w = w;
    state.h = h;
    sizeW.value = String(w);
    sizeH.value = String(h);
    fitCanvas();
    flash('画布已设为 ' + w + ' × ' + h);
  }

  function syncBg() {
    canvasEl.classList.toggle('is-transparent', !!transparentBox.checked);
  }

  /* ---------------- 事件绑定 ---------------- */

  $('fcUpload').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = '';
    addFiles(files);
  });

  $('fcApply').addEventListener('click', applySize);
  sizeW.addEventListener('keydown', (e) => { if (e.key === 'Enter') applySize(); });
  sizeH.addEventListener('keydown', (e) => { if (e.key === 'Enter') applySize(); });

  transparentBox.addEventListener('change', syncBg);

  btnFront.addEventListener('click', () => {
    if (!state.sel) return;
    bringFront(state.sel);
    flash('已把所选图片移到最上层');
  });

  btnDelete.addEventListener('click', () => {
    if (!state.sel) return;
    removeItem(state.sel);
    flash('已删除所选图片');
  });

  btnClear.addEventListener('click', () => {
    if (!state.items.length) { flash('画布已经是空的'); return; }
    if (!state.clearArmed) {
      state.clearArmed = 1;
      btnClear.textContent = '再点一次清空';
      clearTimeout(state.armTimer);
      state.armTimer = setTimeout(() => { state.clearArmed = 0; btnClear.textContent = '清空画布'; }, 3000);
      return;
    }
    state.clearArmed = 0;
    clearTimeout(state.armTimer);
    btnClear.textContent = '清空画布';
    clearCanvas();
    flash('画布已清空');
  });

  btnExport.addEventListener('click', exportPng);

  btnToggle.addEventListener('click', () => {
    const collapsed = board.classList.toggle('is-collapsed');
    bodyEl.hidden = collapsed;
    btnToggle.textContent = collapsed ? '展开' : '收起';
    if (!collapsed) fitCanvas();
  });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target === stage || e.target === canvasEl || e.target === placeholder) select(null);
  });

  stage.addEventListener('dragover', (e) => {
    e.preventDefault();
    board.classList.add('is-dragover');
  });
  stage.addEventListener('dragleave', (e) => {
    if (e.target === stage || e.target === canvasEl) board.classList.remove('is-dragover');
  });
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    board.classList.remove('is-dragover');
    if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
  });

  document.addEventListener('keydown', (e) => {
    if (!state.sel) return;
    if (!board.offsetWidth) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeItem(state.sel);
      return;
    }
    if (e.key === 'Escape') { select(null); return; }
    const step = e.shiftKey ? 10 : 1;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;
    e.preventDefault();
    const it = state.sel;
    it.x = clamp(it.x + dx, -it.w + 12, state.w - 12);
    it.y = clamp(it.y + dy, -it.h + 12, state.h - 12);
    layoutItem(it);
    renderHint();
  });

  window.addEventListener('resize', () => {
    clearTimeout(fitCanvas._timer);
    fitCanvas._timer = setTimeout(fitCanvas, 160);
  });

  window.addEventListener('as:pane', (e) => {
    if (!e.detail || e.detail.pane === 'image') setTimeout(fitCanvas, 40);
  });

  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => fitCanvas());
    ro.observe(stage);
  }

  /* ---------------- 初始化 ---------------- */

  syncBg();
  btnToggle.textContent = '收起';
  fitCanvas();
})();
