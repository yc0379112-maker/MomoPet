// PS 画布 · 应用主框架（项目存取 / 渲染调度 / 历史 / 图层面板 / PSD 面板 / 导出）
(function () {
  const C = window.PSCore;
  const R = window.PSRender;
  const $ = (id) => document.getElementById(id);
  const Ap = window.PSApp = {};

  const S = Ap.S = {
    doc: null, projectId: null, name: '', demo: false,
    fx: null, fxDirty: true, fxLoading: false,
    selectedId: null,
    psdSelTextIdx: null, psdSelUnitId: null,
    tool: 'select',
    zoom: 1,
    dirty: false, saving: false,
    history: [], histIndex: -1,
    cropRect: null,
    mouseDoc: null,
    options: { shape: 'rect', shapeFill: '#2f6fed', shapeStroke: '#111827', shapeStrokeWidth: 0, brushSize: 80, brushFeather: 0.45 },
    aiText: '', aiImg: '',
    imagePurpose: null,
  };

  Ap.$ = $;
  Ap.els = {
    board: $('board'), view: $('view'), overlay: $('overlay'), stage: $('stage'),
  };

  /* ---------------- 通用 ---------------- */
  let toastTimer = null;
  Ap.toast = function (msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.add('on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
  };

  let renderQueued = false;
  Ap.scheduleRender = function () {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; Ap.render(); });
  };

  Ap.render = function () {
    const doc = S.doc;
    if (!doc) return;
    const view = Ap.els.view, overlay = Ap.els.overlay, board = Ap.els.board;
    if (view.width !== doc.width || view.height !== doc.height) {
      view.width = doc.width; view.height = doc.height;
      overlay.width = doc.width; overlay.height = doc.height;
    }
    board.style.width = Math.max(1, Math.round(doc.width * S.zoom)) + 'px';
    board.style.height = Math.max(1, Math.round(doc.height * S.zoom)) + 'px';
    if (doc.fidelity && doc.fidelity.enabled !== false && S.fx) {
      if (S.fx.ready) {
        if (S.fxDirty) {
          try { C.renderFidelity(S.fx); } catch (e) { console.warn('[pscanvas] fidelity render', e); }
          S.fxDirty = false;
        }
      }
    }
    const ctx = view.getContext('2d');
    R.renderDoc(ctx, doc, S.fx);
    Ap.drawOverlay();
    $('statusSize').textContent = doc.width + ' × ' + doc.height + ' px · ' + Math.round(S.zoom * 100) + '%';
    if (window.PSInteract && typeof window.PSInteract.syncCanvasSize === 'function') window.PSInteract.syncCanvasSize();
  };

  /* ---------------- 坐标 / 选区 ---------------- */
  Ap.clientToDoc = function (clientX, clientY) {
    const rect = Ap.els.board.getBoundingClientRect();
    const doc = S.doc;
    return {
      x: (clientX - rect.left) / Math.max(1, rect.width) * doc.width,
      y: (clientY - rect.top) / Math.max(1, rect.height) * doc.height,
    };
  };
  Ap.getSelected = function () {
    if (!S.selectedId || !S.doc) return null;
    const hit = R.locate(S.doc.layers, S.selectedId);
    return hit ? hit.layer : null;
  };
  Ap.locate = (id) => R.locate(S.doc.layers, id);

  /* ---------------- 历史 ---------------- */
  function snapshot() { return JSON.stringify(S.doc); }
  Ap.resetHistory = function () {
    S.history = [snapshot()];
    S.histIndex = 0;
  };
  Ap.pushHistory = function () {
    if (!S.doc) return;
    const snap = snapshot();
    if (S.history[S.histIndex] === snap) return;
    S.history = S.history.slice(0, S.histIndex + 1);
    S.history.push(snap);
    if (S.history.length > 30) S.history.shift();
    S.histIndex = S.history.length - 1;
    Ap.markDirty();
  };
  Ap.applySnapshot = function (index) {
    if (index < 0 || index >= S.history.length) return;
    S.histIndex = index;
    S.doc = JSON.parse(S.history[index]);
    if (S.doc.fidelity) {
      S.doc.fidelity.state = C.stateOf(S.doc.fidelity);
      if (S.fx) { S.fx.state = S.doc.fidelity.state; }
      S.fxDirty = true;
    }
    if (S.selectedId && !R.locate(S.doc.layers, S.selectedId)) S.selectedId = null;
    Ap.preloadDocImages();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  };
  Ap.undo = function () { if (S.histIndex > 0) Ap.applySnapshot(S.histIndex - 1); };
  Ap.redo = function () { if (S.histIndex < S.history.length - 1) Ap.applySnapshot(S.histIndex + 1); };

  Ap.preloadDocImages = function () {
    const doc = S.doc;
    if (!doc) return;
    const walk = (layers) => {
      (layers || []).forEach((l) => {
        if (l.type === 'image' && l.src) C.loadImage(l.src).then(() => Ap.scheduleRender());
        if (l.psdSrc) C.loadImage(l.psdSrc).then(() => Ap.scheduleRender());
        if (l.mask) C.loadImage(l.mask).then(() => Ap.scheduleRender());
        if (l.type === 'group') walk(l.children);
      });
    };
    walk(doc.layers);
  };

  /* ---------------- 标记 / 保存 ---------------- */
  let autoTimer = null;
  Ap.markDirty = function () {
    S.dirty = true;
    const el = $('saveState');
    if (el) { el.textContent = '未保存'; el.classList.remove('err'); }
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(() => { if (S.dirty && !S.saving) Ap.save(true); }, 3000);
  };

  function makeThumbDataUrl() {
    try {
      const view = Ap.els.view;
      const maxH = 320;
      const scale = Math.min(1, maxH / view.height);
      const c = R.makeCanvas(Math.max(1, Math.round(view.width * scale)), Math.max(1, Math.round(view.height * scale)));
      const ctx = c.getContext('2d');
      ctx.drawImage(view, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.82);
    } catch (e) { return ''; }
  }

  Ap.save = async function (silent) {
    if (!S.doc || S.saving) return;
    S.saving = true;
    const el = $('saveState');
    if (el && !silent) el.textContent = '保存中…';
    try {
      const payload = {
        id: S.projectId || undefined,
        name: S.name || '未命名画布',
        doc: S.doc,
        thumb: makeThumbDataUrl(),
      };
      const res = await fetch('/api/pscanvas/project', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '保存失败');
      S.projectId = data.project.id;
      S.name = data.project.name;
      S.dirty = false;
      try { localStorage.setItem('pscanvas.lastId', S.projectId); } catch (e) { /* ignore */ }
      const now = new Date();
      const hhmm = ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2);
      if (el) { el.textContent = '已保存 ' + hhmm; el.classList.remove('err'); }
      const nameInput = $('docName');
      if (nameInput && document.activeElement !== nameInput) nameInput.value = S.name;
    } catch (e) {
      if (el) { el.textContent = '保存失败'; el.classList.add('err'); }
      if (!silent) Ap.toast('保存失败：' + String((e && e.message) || e));
    } finally {
      S.saving = false;
    }
  };

  /* ---------------- 加载项目 ---------------- */
  Ap.loadProject = async function (id) {
    try {
      const res = await fetch('/api/pscanvas/project?id=' + encodeURIComponent(id));
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '加载失败');
      await Ap.applyProject(data.project);
      try { localStorage.setItem('pscanvas.lastId', id); } catch (e) { /* ignore */ }
      // 工作台首页态打开项目（含 PSD/图片/工程导入）成功后自动进入画布编辑态
      if (window.PSWorkbench && typeof window.PSWorkbench.enterCanvas === 'function' &&
          document.body.classList.contains('ps-mode-home')) {
        window.PSWorkbench.enterCanvas();
      }
      return true;
    } catch (e) {
      Ap.toast('加载项目失败：' + String((e && e.message) || e));
      return false;
    }
  };

  Ap.applyProject = async function (project) {
    S.projectId = project.id;
    S.name = project.name || '未命名画布';
    S.demo = !!project.demo;
    const doc = project.doc || {};
    doc.width = Math.max(64, Number(doc.width) || 1080);
    doc.height = Math.max(64, Number(doc.height) || 1440);
    doc.bg = typeof doc.bg === 'string' ? doc.bg : '#ffffff';
    doc.layers = Array.isArray(doc.layers) ? doc.layers : [];
    if (doc.fidelity && typeof doc.fidelity === 'object') {
      C.stateOf(doc.fidelity);
    } else {
      doc.fidelity = null;
    }
    S.doc = doc;
    S.selectedId = null;
    S.psdSelTextIdx = null;
    S.psdSelUnitId = null;
    S.cropRect = null;
    S.fx = null;
    $('docName').value = S.name;
    $('loadingMask').style.display = 'none';
    if (doc.fidelity) {
      const fid = doc.fidelity;
      S.fx = {
        metaUrl: fid.metaUrl, origUrl: fid.origUrl, nobgUrl: fid.nobgUrl,
        assetsBase: fid.assetsBase, state: fid.state,
        LIMG: {}, EIMG: {}, _unitLoading: {},
      };
      S.fxLoading = true;
      $('loadingMask').style.display = 'flex';
      S.fx._onDirty = () => { S.fxDirty = true; Ap.refreshPSD(); Ap.scheduleRender(); };
      const ok = await C.loadFidelity(S.fx, S.fx._onDirty);
      S.fxLoading = false;
      $('loadingMask').style.display = ok ? 'none' : 'flex';
      if (!ok) $('loadingMask').textContent = '保真底图加载失败（可继续使用通用图层）';
      S.fx.state = doc.fidelity.state;
    }
    S.fxDirty = true;
    $('fxEnabled').checked = !!(doc.fidelity && doc.fidelity.enabled !== false);
    $('fxOx').value = doc.fidelity ? (doc.fidelity.ox || 0) : 0;
    $('fxOy').value = doc.fidelity ? (doc.fidelity.oy || 0) : 0;
    if (S.fx && S.fx.ready) {
      const origFonts = document.fonts && document.fonts.ready ? document.fonts.ready : null;
      if (origFonts) origFonts.then(() => { S.fxDirty = true; Ap.scheduleRender(); });
    }
    Ap.preloadDocImages();
    Ap.resetHistory();
    Ap.rebuildAll();
    Ap.fitZoom();
    Ap.render();
    Ap.refreshAI();
    if (window.PSWind && typeof window.PSWind.autoRefresh === 'function') {
      try { window.PSWind.autoRefresh(); }
      catch (e) { console.warn('[ps-wind] autoRefresh', e); }
    }
  };

  Ap.fitZoom = function () {
    const doc = S.doc;
    if (!doc) return;
    const stage = $('stage');
    const w = Math.max(120, stage.clientWidth - 72);
    const h = Math.max(120, stage.clientHeight - 72);
    let z = Math.min(w / doc.width, h / doc.height);
    z = Math.max(0.04, Math.min(2, z));
    S.zoom = z;
    Ap.updateZoomLabel();
  };
  Ap.setZoom = function (z) {
    S.zoom = Math.max(0.04, Math.min(6, z));
    Ap.updateZoomLabel();
    Ap.scheduleRender();
  };
  Ap.updateZoomLabel = function () {
    const el = $('zoomLabel');
    if (el) el.textContent = Math.round((S.zoom || 1) * 100) + '%';
  };

  /* ---------------- 图层列表 ---------------- */
  function layerIcon(l) {
    if (l.type === 'text') return 'T';
    if (l.type === 'image') return l.src ? '<img src="' + l.src + '">' : '🖼';
    if (l.type === 'shape') return l.shape === 'ellipse' ? '●' : (l.shape === 'line' || l.shape === 'arrow' ? '↗' : (l.shape === 'triangle' ? '▲' : (l.shape === 'star' ? '★' : (l.shape === 'diamond' ? '◆' : '▭'))));
    if (l.type === 'adjustment') return '◐';
    if (l.type === 'group') return '▣';
    return '▢';
  }
  Ap.rebuildLayers = function () {
    const wrap = $('layerList');
    if (!wrap || !S.doc) return;
    const q = ($('layerSearch') && $('layerSearch').value || '').trim().toLowerCase();
    const rows = [];
    function matches(l) {
      if (!q) return true;
      const s = ((l.name || '') + ' ' + l.type + ' ' + (l.text || '') + ' ' + (l.shape || '')).toLowerCase();
      return s.indexOf(q) >= 0;
    }
    function walk(list, depth, parent) {
      for (let i = list.length - 1; i >= 0; i--) {
        const l = list[i];
        const childMatch = l.type === 'group' && (l.children || []).some(function cm(c) { return matches(c) || (c.type === 'group' && (c.children || []).some(cm)); });
        if (q && !matches(l) && !childMatch) continue;
        rows.push({ l: l, depth: depth });
        if (l.type === 'group' && l.expanded !== false && (l.children || []).length) {
          walk(l.children, depth + 1, l);
        }
      }
    }
    walk(S.doc.layers, 0, null);
    if (!rows.length) {
      wrap.innerHTML = '<div class="ps-empty">' + (q ? '没有匹配的图层' : '还没有图层，点击上方按钮或左侧工具新建') + '</div>';
      return;
    }
    wrap.innerHTML = rows.map(({ l, depth }) => {
      const on = l.id === S.selectedId;
      const badges = [];
      if (l.type === 'group') badges.push('<span class="badge">组</span>');
      if (l.type === 'adjustment') badges.push('<span class="badge">调整</span>');
      if (l.clip) badges.push('<span class="badge clip">剪切</span>');
      if (l.mask) badges.push('<span class="badge mask">蒙版</span>');
      const thumb = l.type === 'image' && l.src ? '<img src="' + l.src + '">' : layerIcon(l);
      return '<div class="ps-lrow' + (on ? ' on' : '') + (l.visible === false ? ' hidden' : '') + '" data-lid="' + l.id + '" draggable="true" style="padding-left:' + (8 + depth * 16) + 'px">' +
        '<span class="eye' + (l.visible === false ? ' off' : '') + '" data-act="eye" title="显示/隐藏">' + (l.visible === false ? '◌' : '◉') + '</span>' +
        '<span class="lock' + (l.locked ? ' on' : '') + '" data-act="lock" title="锁定">' + (l.locked ? '🔒' : '🔓') + '</span>' +
        '<span class="thumb">' + thumb + '</span>' +
        '<span class="lname" data-act="name" title="双击重命名">' + (l.name || '未命名') + '</span>' + badges.join('') +
        (l.type === 'group' ? '<span class="act" data-act="fold" title="展开/收起">' + (l.expanded === false ? '▸' : '▾') + '</span>' +
          '<span class="act" data-act="ungroup" title="取消编组（拆开这个组）" style="font-size:11px;opacity:.75">拆组</span>' : '') +
        '</div>';
    }).join('');
  };

  function bindLayerList() {
    const wrap = $('layerList');
    if (!wrap) return;
    wrap.addEventListener('click', (e) => {
      const row = e.target.closest('.ps-lrow');
      if (!row) return;
      const id = row.getAttribute('data-lid');
      const hit = R.locate(S.doc.layers, id);
      if (!hit) return;
      const act = e.target.closest('[data-act]');
      const action = act ? act.getAttribute('data-act') : '';
      if (action === 'eye') { hit.layer.visible = hit.layer.visible === false; Ap.pushHistory(); Ap.rebuildLayers(); Ap.scheduleRender(); return; }
      if (action === 'lock') { hit.layer.locked = !hit.layer.locked; Ap.rebuildLayers(); return; }
      if (action === 'fold') { hit.layer.expanded = hit.layer.expanded === false; Ap.rebuildLayers(); return; }
      if (action === 'ungroup') {
        if (hit.layer.type === 'group') {
          S.selectedId = id;
          Ap.ungroupSelected();
        }
        return;
      }
      if (action === 'name') return;
      Ap.selectLayer(id);
    });
    wrap.addEventListener('dblclick', (e) => {
      const row = e.target.closest('.ps-lrow');
      if (!row) return;
      const hit = R.locate(S.doc.layers, row.getAttribute('data-lid'));
      if (!hit) return;
      const name = window.prompt('重命名图层', hit.layer.name || '');
      if (name && name.trim()) { hit.layer.name = name.trim().slice(0, 40); Ap.pushHistory(); Ap.rebuildLayers(); Ap.rebuildProps(); }
    });
    // 拖拽排序 / 移入组
    let dragId = null;
    wrap.addEventListener('dragstart', (e) => {
      const row = e.target.closest('.ps-lrow');
      if (!row) return;
      dragId = row.getAttribute('data-lid');
      try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch (err) { /* ignore */ }
    });
    wrap.addEventListener('dragover', (e) => {
      if (!dragId) return;
      const row = e.target.closest('.ps-lrow');
      if (!row) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
    });
    wrap.addEventListener('drop', (e) => {
      const row = e.target.closest('.ps-lrow');
      if (!row || !dragId) return;
      e.preventDefault();
      const targetId = row.getAttribute('data-lid');
      if (targetId === dragId) { dragId = null; return; }
      const rect = row.getBoundingClientRect();
      const rel = (e.clientY - rect.top) / Math.max(1, rect.height);
      const pos = rel < 0.3 ? 'above' : (rel > 0.7 ? 'below' : 'inside');
      Ap.moveLayerRelative(dragId, targetId, pos);
      dragId = null;
    });
    wrap.addEventListener('dragend', () => { dragId = null; });
  }

  Ap.selectLayer = function (id) {
    S.selectedId = id || null;
    if (S.psdSelTextIdx !== null || S.psdSelUnitId !== null) {
      S.psdSelTextIdx = null;
      S.psdSelUnitId = null;
      Ap.rebuildPSD();
    }
    Ap.rebuildLayers();
    Ap.rebuildProps();
    Ap.refreshAI();
    Ap.drawOverlay();
  };
  Ap.rebuildAll = function () {
    Ap.rebuildLayers();
    Ap.rebuildProps();
    Ap.rebuildPSD();
    Ap.refreshAI();
  };
  Ap.refreshAI = function () {
    if (window.PSAI && window.PSAI.refreshTarget) window.PSAI.refreshTarget();
    if (window.PSAI && window.PSAI.refreshConfig) window.PSAI.refreshConfig();
    if (window.PSReplicate && window.PSReplicate.refreshTarget) window.PSReplicate.refreshTarget();
    if (window.PSReplicate && window.PSReplicate.refreshConfig) window.PSReplicate.refreshConfig();
  };

  /* ---------------- PSD 原稿面板 ---------------- */
  function fxLayers() { return (S.fx && S.fx.LAYERS) || []; }
  function fxUnits() { return (S.fx && S.fx.UNITS) || []; }
  function runTextsOf(l) {
    const edits = S.fx && S.fx.state ? S.fx.state.edits : {};
    return (l.runs || []).map((r, i) => (edits[l.idx] && edits[l.idx][i] !== undefined ? edits[l.idx][i] : r.t));
  }
  Ap.runTextsOf = runTextsOf;
  function fullTextOf(l) { return runTextsOf(l).join('').replace(/\r|\n/g, ' '); }
  function isChangedText(l) {
    const t = runTextsOf(l);
    return t.some((v, i) => v !== (l.runs[i] ? l.runs[i].t : ''));
  }
  function unitName(u) {
    return String(u.label || u.name || u.key || ('组件 #' + u.id));
  }

  Ap.rebuildPSD = function () {
    const tl = $('psdTextList'), ul = $('psdUnitList');
    if (!tl || !ul) return;
    if (!S.fx || !S.fx.ready) {
      tl.innerHTML = '<div class="ps-empty">' + (S.doc && S.doc.fidelity ? '保真底图加载中…' : '当前项目没有 PSD 保真底图') + '</div>';
      ul.innerHTML = '';
      $('psdTextCount').textContent = '';
      $('psdUnitCount').textContent = '';
      return;
    }
    const q = (($('psdTextSearch') && $('psdTextSearch').value) || '').trim().toLowerCase();
    const layers = fxLayers().filter((l) => {
      if (!q) return true;
      return (fullTextOf(l) + ' ' + (l.name || '')).toLowerCase().indexOf(q) >= 0;
    });
    $('psdTextCount').textContent = layers.length + ' / ' + fxLayers().length;
    const st = S.fx.state;
    tl.innerHTML = layers.map((l) => {
      const on = l.idx === S.psdSelTextIdx;
      const hid = !!st.hiddenT[l.idx];
      const chg = isChangedText(l);
      let html = '<div class="ps-psd-item' + (on ? ' on' : '') + (hid ? ' hidden' : '') + '" data-tidx="' + l.idx + '">' +
        '<div class="t"><span class="idx">#' + l.idx + '</span><span class="txt' + (chg ? ' chg' : '') + '">' + escapeHtml(fullTextOf(l) || '（空）') + '</span>' +
        '<span class="eye" data-pact="hide" title="隐藏/显示原稿文字">' + (hid ? '◌' : '◉') + '</span></div></div>';
      if (on) {
        html += '<div class="ps-psd-editor" data-tidx="' + l.idx + '">';
        const texts = runTextsOf(l);
        (l.runs || []).forEach((r, i) => {
          html += '<div class="ps-field-row"><label>片段 ' + (i + 1) + '</label>' +
            '<textarea data-run="' + i + '" rows="2">' + escapeHtml(texts[i]) + '</textarea></div>';
        });
        html += '<div class="ps-btns" style="margin-bottom:6px">' +
          '<button class="ps-btn sm" data-pact="reset">恢复原文</button>' +
          '<button class="ps-btn sm" data-pact="hide">' + (hid ? '显示此层' : '隐藏此层') + '</button>' +
          '<button class="ps-btn sm" data-pact="ai">用 AI 文案替换</button></div>';
        html += '<div class="ps-muted">修改文字后底图按原稿算法重排；改字所用字体平台缺失时使用近似字体。</div></div>';
      }
      return html;
    }).join('') || '<div class="ps-empty">没有匹配的原稿文字</div>';

    const uq = (($('psdUnitSearch') && $('psdUnitSearch').value) || '').trim().toLowerCase();
    const units = fxUnits().filter((u) => !uq || (unitName(u) + ' #' + u.id).toLowerCase().indexOf(uq) >= 0);
    $('psdUnitCount').textContent = units.length + ' / ' + fxUnits().length;
    ul.innerHTML = units.map((u) => {
      const on = u.id === S.psdSelUnitId;
      const hid = !!st.hiddenU[u.id];
      const off = st.drags[u.id] || { dx: 0, dy: 0 };
      const moved = !!(off.dx || off.dy);
      let html = '<div class="ps-psd-item' + (on ? ' on' : '') + (hid ? ' hidden' : '') + '" data-uid="' + u.id + '">' +
        '<div class="t"><span class="idx">#' + u.id + '</span><span class="txt">' + escapeHtml(unitName(u)) +
        (moved ? ' <span class="chg">[偏移 ' + Math.round(off.dx) + ',' + Math.round(off.dy) + ']</span>' : '') + '</span>' +
        '<span class="eye" data-pact="uhide" title="隐藏/显示组件">' + (hid ? '◌' : '◉') + '</span></div></div>';
      if (on) {
        html += '<div class="ps-psd-editor" data-uid="' + u.id + '">' +
          '<div class="ps-grid2">' +
          '<div class="ps-field-row"><label>偏移 X</label><input type="number" data-uoff="dx" value="' + Math.round(off.dx) + '"></div>' +
          '<div class="ps-field-row"><label>偏移 Y</label><input type="number" data-uoff="dy" value="' + Math.round(off.dy) + '"></div>' +
          '</div>' +
          '<div class="ps-btns" style="margin-bottom:6px">' +
          '<button class="ps-btn sm" data-pact="ureset">复位位置</button>' +
          '<button class="ps-btn sm" data-pact="uhide">' + (hid ? '显示组件' : '隐藏组件') + '</button></div>' +
          '<div class="ps-muted">也可以直接在画布上拖动该组件；隐藏会同时挖除其文字与图形。</div></div>';
      }
      return html;
    }).join('') || '<div class="ps-empty">没有匹配的原稿组件</div>';
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  Ap.escapeHtml = escapeHtml;

  function setFxStateChange() {
    S.fxDirty = true;
    Ap.scheduleRender();
  }

  function bindPSD() {
    const tl = $('psdTextList');
    const ul = $('psdUnitList');
    if (tl) {
      tl.addEventListener('click', (e) => {
        if (!S.fx || !S.fx.ready) return;
        const act = e.target.closest('[data-pact]');
        const editor = e.target.closest('.ps-psd-editor');
        const item = e.target.closest('.ps-psd-item');
        const st = S.fx.state;
        if (act && act.getAttribute('data-pact') === 'hide') {
          const idx = Number((item || editor).getAttribute('data-tidx') || (editor && editor.getAttribute('data-tidx')));
          if (Number.isFinite(idx)) {
            if (st.hiddenT[idx]) delete st.hiddenT[idx]; else st.hiddenT[idx] = 1;
            Ap.pushHistory(); Ap.rebuildPSD(); setFxStateChange();
          }
          return;
        }
        if (act) {
          const editorEl = act.closest('.ps-psd-editor');
          if (!editorEl) return;
          const idx = Number(editorEl.getAttribute('data-tidx'));
          if (act.getAttribute('data-pact') === 'reset') {
            delete st.edits[idx];
            Ap.pushHistory(); Ap.rebuildPSD(); setFxStateChange();
          } else if (act.getAttribute('data-pact') === 'ai') {
            S.psdSelTextIdx = idx;
            const tab = document.querySelector('.ps-dock-tabs button[data-tab="ai"]');
            if (tab) tab.click();
            Ap.refreshAI();
          } else if (act.getAttribute('data-pact') === 'hide') {
            const l = S.fx.LAYERS.find((x) => x.idx === idx);
            const u = l ? S.fx.owner.owner[idx] : undefined;
            if (st.hiddenT[idx]) { delete st.hiddenT[idx]; if (u !== undefined) delete st.hiddenU[u]; }
            else { st.hiddenT[idx] = 1; }
            Ap.pushHistory(); Ap.rebuildPSD(); setFxStateChange();
          }
          return;
        }
        if (item) {
          const idx = Number(item.getAttribute('data-tidx'));
          S.psdSelTextIdx = S.psdSelTextIdx === idx ? null : idx;
          if (S.psdSelTextIdx !== null) {
            S.psdSelUnitId = null;
            S.selectedId = null;
            Ap.rebuildLayers();
            Ap.rebuildProps();
          }
          Ap.rebuildPSD();
          Ap.refreshAI();
          Ap.drawOverlay();
        }
      });
      function applyPsdTextarea(ta, l, idx, run) {
        const st = S.fx.state;
        if (!st.edits[idx]) st.edits[idx] = l.runs.map((r) => r.t);
        st.edits[idx][run] = ta.value;
        // 如果所有 run 都等于原文，清掉 edits 条目
        if (st.edits[idx].every((v, i) => v === l.runs[i].t)) delete st.edits[idx];
        setFxStateChange();
      }
      tl.addEventListener('input', (e) => {
        const ta = e.target.closest('textarea[data-run]');
        if (!ta || !S.fx || !S.fx.ready) return;
        if (ta.__fwPending) return;
        const editor = ta.closest('.ps-psd-editor');
        const idx = Number(editor.getAttribute('data-tidx'));
        const run = Number(ta.getAttribute('data-run'));
        const l = S.fx.LAYERS.find((x) => x.idx === idx);
        if (!l) return;
        const F = window.PSFontWarn;
        if (F) {
          const miss = F.missingForPsd(l);
          if (miss.length) {
            const st = S.fx.state;
            ta.__fwPending = true;
            ta.readOnly = true;
            const oldVal = (st.edits[idx] && st.edits[idx][run] !== undefined) ? st.edits[idx][run] : ((l.runs[run] && l.runs[run].t) || '');
            F.prompt({ items: miss }).then((res) => {
              ta.__fwPending = false;
              ta.readOnly = false;
              if (!res || !res.ok) {
                // 取消：还原输入框内容，不写入 st.edits / 不改原稿
                ta.value = oldVal;
                ta.__fwSkipChange = true;
                return;
              }
              F.convertPsd(l, res.choice);
              applyPsdTextarea(ta, l, idx, run);
              Ap.pushHistory();
              ta.__fwSkipChange = true;
              if (S.psdSelTextIdx === idx && Ap.rebuildProps) Ap.rebuildProps();
            });
            return;
          }
        }
        applyPsdTextarea(ta, l, idx, run);
      });
      tl.addEventListener('change', (e) => {
        const ta = e.target.closest('textarea[data-run]');
        if (!ta) return;
        if (ta.__fwSkipChange) { ta.__fwSkipChange = false; return; }
        if (ta.__fwPending) return;
        Ap.pushHistory();
        Ap.rebuildLayers();
      });
    }
    if (ul) {
      ul.addEventListener('click', (e) => {
        if (!S.fx || !S.fx.ready) return;
        const act = e.target.closest('[data-pact]');
        const item = e.target.closest('.ps-psd-item');
        const st = S.fx.state;
        if (act) {
          const editor = act.closest('.ps-psd-editor');
          if (!editor) return;
          const uid = Number(editor.getAttribute('data-uid'));
          const pact = act.getAttribute('data-pact');
          if (pact === 'ureset') { delete st.drags[uid]; }
          else if (pact === 'uhide') {
            if (st.hiddenU[uid]) delete st.hiddenU[uid]; else st.hiddenU[uid] = 1;
            if (st.hiddenU[uid]) C.ensureUnitImages(S.fx, uid);
          }
          Ap.pushHistory(); Ap.rebuildPSD(); setFxStateChange();
          return;
        }
        if (item) {
          const uid = Number(item.getAttribute('data-uid'));
          S.psdSelUnitId = S.psdSelUnitId === uid ? null : uid;
          if (S.psdSelUnitId !== null) C.ensureUnitImages(S.fx, uid);
          Ap.rebuildPSD();
          Ap.drawOverlay();
        }
      });
      ul.addEventListener('input', (e) => {
        const inp = e.target.closest('input[data-uoff]');
        if (!inp || !S.fx || !S.fx.ready) return;
        const editor = inp.closest('.ps-psd-editor');
        const uid = Number(editor.getAttribute('data-uid'));
        const st = S.fx.state;
        if (!st.drags[uid]) st.drags[uid] = { dx: 0, dy: 0 };
        const key = inp.getAttribute('data-uoff');
        st.drags[uid][key] = Number(inp.value) || 0;
        C.ensureUnitImages(S.fx, uid);
        setFxStateChange();
      });
      ul.addEventListener('change', (e) => {
        if (!e.target.closest('input[data-uoff]')) return;
        Ap.pushHistory();
        Ap.rebuildPSD();
      });
    }
    const tsearch = $('psdTextSearch'); if (tsearch) tsearch.addEventListener('input', () => Ap.rebuildPSD());
    const usearch = $('psdUnitSearch'); if (usearch) usearch.addEventListener('input', () => Ap.rebuildPSD());
  }

  /* ---------------- 项目弹窗 ---------------- */
  async function refreshProjects() {
    try {
      const res = await fetch('/api/pscanvas/projects');
      const data = await res.json();
      const list = (data && data.list) || [];
      const wrap = $('projList');
      if (!wrap) return;
      if (!list.length) { wrap.innerHTML = '<div class="ps-empty">还没有项目</div>'; return; }
      wrap.innerHTML = list.map((p) => {
        const active = p.id === S.projectId;
        const thumb = p.thumb ? '<img src="' + p.thumb + '">' : '无预览';
        return '<div class="ps-proj-item" data-pid="' + p.id + '">' +
          '<div class="pthumb">' + thumb + '</div>' +
          '<div class="pmain"><div class="pname">' + escapeHtml(p.name) + (active ? ' <span class="badge">当前</span>' : '') + (p.demo ? ' <span class="badge">示例</span>' : '') + '</div>' +
          '<div class="pmeta">' + p.width + ' × ' + p.height + ' · 更新于 ' + escapeHtml(p.updatedAt || '') + '</div></div>' +
          '<div class="pacts">' +
          '<button class="ps-btn sm" data-pact="open">打开</button>' +
          '<button class="ps-btn sm" data-pact="rename">重命名</button>' +
          '<button class="ps-btn sm" data-pact="dup">复制</button>' +
          (p.demo ? '' : '<button class="ps-btn sm danger" data-pact="del">删除</button>') +
          '</div></div>';
      }).join('');
    } catch (e) {
      Ap.toast('项目列表加载失败');
    }
  }

  async function importDocAsProject(doc, name) {
    const res = await fetch('/api/pscanvas/project', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name || '导入的画布', doc: doc }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '创建失败');
    await Ap.loadProject(data.project.id);
  }

  function bindProjects() {
    const modal = $('projectsModal');
    $('btnProjects').addEventListener('click', async () => {
      modal.classList.add('on');
      await refreshProjects();
    });
    $('projClose').addEventListener('click', () => modal.classList.remove('on'));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('on'); });
    $('projNew').addEventListener('click', async () => {
      if (S.dirty) await Ap.save(true);
      try {
        const res = await fetch('/api/pscanvas/project', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: '未命名画布', doc: { version: 1, width: 1080, height: 1440, bg: '#ffffff', fidelity: null, layers: [] } }),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || '创建失败');
        modal.classList.remove('on');
        await Ap.loadProject(data.project.id);
      } catch (e) { Ap.toast('新建失败：' + String(e.message || e)); }
    });
    $('projImport').addEventListener('click', () => $('projImportFile').click());
    $('projImportFile').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const text = await f.text();
        const data = JSON.parse(text);
        const doc = data.doc ? data.doc : data;
        if (!doc || !Array.isArray(doc.layers)) throw new Error('不是有效的画布工程 JSON');
        if (doc.fidelity) doc.fidelity = doc.fidelity.metaUrl ? doc.fidelity : null;
        await importDocAsProject(doc, (data.name || f.name.replace(/\.json$/i, '') || '导入的画布'));
        modal.classList.remove('on');
      } catch (err) { Ap.toast('导入失败：' + String(err.message || err)); }
    });
    $('projList').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pact]');
      const item = e.target.closest('.ps-proj-item');
      if (!btn || !item) return;
      const id = item.getAttribute('data-pid');
      const act = btn.getAttribute('data-pact');
      try {
        if (act === 'open') {
          if (S.dirty) await Ap.save(true);
          modal.classList.remove('on');
          await Ap.loadProject(id);
        } else if (act === 'rename') {
          const cur = (item.querySelector('.pname') || {}).textContent || '';
          const name = window.prompt('重命名项目', cur.replace(/\s*(当前|示例)\s*$/, '').trim());
          if (!name || !name.trim()) return;
          await fetch('/api/pscanvas/projects/rename', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, name: name.trim() }) });
          if (id === S.projectId) { S.name = name.trim(); $('docName').value = S.name; }
          await refreshProjects();
        } else if (act === 'dup') {
          await fetch('/api/pscanvas/projects/duplicate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id }) });
          await refreshProjects();
        } else if (act === 'del') {
          if (!window.confirm('确定删除这个画布项目？删除后不可恢复。')) return;
          const res = await fetch('/api/pscanvas/projects/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id }) });
          const data = await res.json();
          if (!data.ok) throw new Error(data.error || '删除失败');
          if (id === S.projectId) {
            const lastRes = await fetch('/api/pscanvas/projects');
            const lastData = await lastRes.json();
            const first = (lastData.list || [])[0];
            if (first) await Ap.loadProject(first.id);
          }
          await refreshProjects();
        }
      } catch (err) { Ap.toast(String(err.message || err)); }
    });
  }

  /* ---------------- 导出 ---------------- */
  function downloadUrl(url, filename) {
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  }
  function bindExport() {
    const modal = $('exportModal');
    $('btnExport').addEventListener('click', () => {
      $('exportInfo').textContent = '当前画布：' + S.doc.width + ' × ' + S.doc.height + ' px';
      modal.classList.add('on');
    });
    $('exportClose').addEventListener('click', () => modal.classList.remove('on'));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('on'); });
    $('exportDo').addEventListener('click', () => {
      const fmt = $('exportFormat').value;
      const scale = Number($('exportScale').value) || 1;
      const tw = Math.max(1, Math.round(S.doc.width * scale));
      const th = Math.max(1, Math.round(S.doc.height * scale));
      const c = R.makeCanvas(tw, th);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      if (fmt === 'jpeg') { ctx.fillStyle = S.doc.bg && S.doc.bg !== 'transparent' ? S.doc.bg : '#ffffff'; ctx.fillRect(0, 0, tw, th); }
      ctx.drawImage(Ap.els.view, 0, 0, tw, th);
      const ext = fmt === 'jpeg' ? 'jpg' : 'png';
      const url = c.toDataURL(fmt === 'jpeg' ? 'image/jpeg' : 'image/png', 0.94);
      downloadUrl(url, (S.name || 'pscanvas') + '.' + ext);
      modal.classList.remove('on');
      Ap.toast('已导出 ' + (S.name || 'pscanvas') + '.' + ext);
    });
    $('exportJson').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ app: 'pscanvas', version: 1, name: S.name, doc: S.doc }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, (S.name || 'pscanvas') + '.json');
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      modal.classList.remove('on');
    });
  }

  /* ---------------- 启动绑定（与交互脚本协同） ---------------- */
  Ap.escapeHtml = escapeHtml;
  Ap.bindBase = function () {
    bindLayerList();
    bindPSD();
    bindProjects();
    bindExport();
    $('layerSearch').addEventListener('input', () => Ap.rebuildLayers());
    $('docName').addEventListener('change', () => {
      const v = $('docName').value.trim();
      if (!v) { $('docName').value = S.name; return; }
      S.name = v;
      Ap.markDirty();
    });
    $('btnSave').addEventListener('click', () => Ap.save(false));
    $('btnUndo').addEventListener('click', () => Ap.undo());
    $('btnRedo').addEventListener('click', () => Ap.redo());
    $('zoomIn').addEventListener('click', () => Ap.setZoom(S.zoom * 1.2));
    $('zoomOut').addEventListener('click', () => Ap.setZoom(S.zoom / 1.2));
    $('zoomFit').addEventListener('click', () => { Ap.fitZoom(); Ap.scheduleRender(); });
    // 面板切换
    document.querySelectorAll('.ps-dock-tabs button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        document.querySelectorAll('.ps-dock-tabs button').forEach((b) => b.classList.toggle('on', b === btn));
        document.querySelectorAll('.ps-panel').forEach((p) => p.classList.toggle('on', p.id === 'panel-' + tab));
      });
    });
    // 保真底图设置
    $('fxEnabled').addEventListener('change', (e) => {
      if (!S.doc.fidelity) return;
      S.doc.fidelity.enabled = !!e.target.checked;
      S.fxDirty = true;
      Ap.pushHistory(); Ap.scheduleRender();
    });
    const fxOff = (key, id) => {
      $(id).addEventListener('input', (e) => {
        if (!S.doc.fidelity) return;
        S.doc.fidelity[key] = Number(e.target.value) || 0;
        S.fxDirty = true;
        Ap.scheduleRender();
      });
      $(id).addEventListener('change', () => Ap.pushHistory());
    };
    fxOff('ox', 'fxOx'); fxOff('oy', 'fxOy');
    // AI hook
    if (window.PSAI) {
      window.PSAI.init({
        getTextContext: () => Ap.getTextContext(),
        applyText: (text, asNew) => Ap.applyAIText(text, asNew),
        applyTextToPSD: (text) => Ap.applyAITextToPSD(text),
        insertImage: (dataUrl, mode) => Ap.insertImageLayer(dataUrl, mode),
        getRefImageFile: () => Ap.getRefImageFile(),
        toast: Ap.toast,
      });
    }
  };

  /* ---------------- 启动 ---------------- */
  Ap.boot = async function () {
    Ap.bindBase();
    // 工作台模式：启动只初始化空白文档（隐藏编辑器不报错、不自动保存），首页显示项目列表
    if (window.PSWorkbench && typeof window.PSWorkbench.showHome === 'function') {
      await Ap.applyProject({ id: null, name: '未命名画布', doc: { version: 1, width: 1080, height: 1440, bg: '#ffffff', fidelity: null, layers: [] } });
      S.dirty = false;
      const saveEl = $('saveState');
      if (saveEl) { saveEl.textContent = '未保存'; saveEl.classList.remove('err'); }
      try { localStorage.removeItem('pscanvas.lastId'); } catch (e) { /* ignore */ }
      window.PSWorkbench.showHome();
      return;
    }
    let lastId = '';
    try { lastId = localStorage.getItem('pscanvas.lastId') || ''; } catch (e) { /* ignore */ }
    if (lastId) {
      try {
        const res = await fetch('/api/pscanvas/project?id=' + encodeURIComponent(lastId));
        const data = await res.json();
        if (data.ok && data.project) { await Ap.applyProject(data.project); return; }
      } catch (e) { /* ignore */ }
    }
    try {
      const res = await fetch('/api/pscanvas/projects');
      const data = await res.json();
      const first = (data.list || [])[0];
      if (first) { await Ap.loadProject(first.id); return; }
    } catch (e) { /* ignore */ }
    // 兜底：本地新建空白文档
    await Ap.applyProject({ id: null, name: '未命名画布', doc: { version: 1, width: 1080, height: 1440, bg: '#ffffff', fidelity: null, layers: [] } });
  };

  window.addEventListener('DOMContentLoaded', () => {
    if (window.PSInteract && window.PSInteract.bind) window.PSInteract.bind();
    Ap.boot();
  });
})();
