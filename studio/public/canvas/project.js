/* 拼版画布 · 工程 / 素材面板 / 导出 / 模板 / 批量套版 / 版本 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let CV = null;
  let OBJ = null;
  let assets = [];
  let assetSel = new Set();
  let saving = false;
  let saveAgain = false;
  let autoTimer = 0;
  let opening = false;
  let pendingOpen = null;
  const DRAFT_KEY = 'cv_recovery_draft_v1';

  function askConfirm(opts) {
    if (window.UI && window.UI.confirm) return window.UI.confirm(opts);
    return Promise.resolve(window.confirm((opts && opts.message) || ''));
  }

  const SIZES = [
    { name: '竖版长图 1080×1440', w: 1080, h: 1440 },
    { name: '公众号首图 900×383', w: 900, h: 383 },
    { name: '小红书 1242×1660', w: 1242, h: 1660 },
    { name: '朋友圈方图 1080×1080', w: 1080, h: 1080 },
    { name: '手机海报 1080×1920', w: 1080, h: 1920 },
    { name: 'PPT 16:9 1920×1080', w: 1920, h: 1080 },
  ];

  /* ---------------------------- 启动 ---------------------------- */

  function init() {
    CV = window.CV;
    OBJ = window.CVObjects;
    if (!CV || !OBJ) { console.error('[canvas] 依赖未加载'); return; }
    CV.init('cvCanvas');
    OBJ.init();
    bindTop();
    bindPreset();
    const last = localStorage.getItem('cv_last_project') || '';
    if (last) openProject(last, true, true);
    else blankProject(true);
    setTimeout(checkRecoveryDraft, 500);
    clearInterval(autoTimer);
    autoTimer = setInterval(() => {
      if (!CV.state.dirty) return;
      if (CV.state.projectId) save(false);
      else if (!CV.state.pageLoading) writeRecoveryDraft();
    }, 6000);
    window.addEventListener('beforeunload', (e) => {
      if (!CV.state.dirty) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  async function confirmDiscard(message) {
    if (!CV.state.dirty) return true;
    return askConfirm({ title: '有未保存的修改', message: message || '当前画布还没保存，继续操作会丢失这些修改。建议先点“保存”。', danger: true, confirmText: '放弃修改并继续' });
  }

  function blankProject(force) {
    if (!force && CV.state.dirty) {
      confirmDiscard('新建空白画布会离开当前内容。').then((ok) => { if (ok) blankProject(true); });
      return;
    }
    CV.state.navSeq += 1;
    CV.state.projectId = '';
    CV.state.projectName = '未命名画布';
    CV.state.size = { w: 1080, h: 1440 };
    CV.state.pages = [{ id: 'p1', name: '页面 1', bg: { type: 'color', color: '#ffffff' }, guides: { x: [], y: [] }, json: { version: '5.3.0', objects: [] } }];
    CV.state.active = 0;
    CV.state.guides = { x: [], y: [] };
    CV.state.history = { stack: [], idx: -1, timer: 0, lock: false, seq: CV.state.history.seq + 1 };
    CV.state.zoom = 1;
    CV.applySizeToCanvas();
    CV.loadPage(CV.state.pages[0]);
    CV.renderPageBar();
    $('cvProjectName').textContent = CV.state.projectName;
    CV.syncSizeUi();
    setTimeout(() => CV.fit(), 60);
  }

  async function openProject(id, silent, force) {
    if (opening) { pendingOpen = { id, silent }; return; }
    if (!force && !await confirmDiscard('打开其他画布前，建议先保存当前画布。')) return;
    opening = true;
    const navSeq = ++CV.state.navSeq;
    CV.api('/project?id=' + encodeURIComponent(id)).then((j) => {
      if (navSeq !== CV.state.navSeq) return;
      const p = j.project;
      CV.state.projectId = p.id;
      CV.state.projectName = p.name;
      CV.state.size = p.size || { w: 1080, h: 1440 };
      CV.state.pages = (p.pages || []).map((pg, i) => ({ id: pg.id || ('p' + (i + 1)), name: pg.name || ('页面 ' + (i + 1)), bg: pg.bg || { type: 'color', color: '#ffffff' }, guides: pg.guides || { x: [], y: [] }, json: pg.json || { version: '5.3.0', objects: [] } }));
      if (!CV.state.pages.length) CV.state.pages = [{ id: 'p1', name: '页面 1', bg: { type: 'color', color: '#ffffff' }, guides: { x: [], y: [] }, json: { version: '5.3.0', objects: [] } }];
      CV.state.active = Math.max(0, Math.min(CV.state.pages.length - 1, Number(p.activePage) || 0));
      CV.state.history = { stack: [], idx: -1, timer: 0, lock: false, seq: CV.state.history.seq + 1 };
      CV.state.zoom = 1;
      CV.applySizeToCanvas();
      CV.loadPage(CV.state.pages[CV.state.active]);
      CV.renderPageBar();
      $('cvProjectName').textContent = CV.state.projectName;
      CV.syncSizeUi();
      localStorage.setItem('cv_last_project', p.id);
      CV.setDirty(false);
      setTimeout(() => CV.fit(), 60);
      if (!silent) CV.notify('已打开「' + p.name + '」');
    }).catch((e) => {
      CV.notify('打开失败：' + e.message + '；当前画布仍保留');
    }).finally(() => {
      opening = false;
      if (pendingOpen) {
        const next = pendingOpen;
        pendingOpen = null;
        if (next.id !== CV.state.projectId) openProject(next.id, next.silent, true);
      }
    });
  }

  /* ---------------------------- 顶部按钮 ---------------------------- */

  function bindTop() {
    $('cvProjectBtn').addEventListener('click', openProjectList);
    $('cvTemplateBtn').addEventListener('click', openTemplates);
    $('cvSaveBtn').addEventListener('click', () => save(true));
    $('cvExportBtn').addEventListener('click', openExport);
    $('cvProjectName').addEventListener('click', () => {
      const name = prompt('重命名这个画布', CV.state.projectName);
      if (name == null) return;
      const clean = String(name).trim();
      if (!clean) return;
      CV.state.projectName = clean;
      $('cvProjectName').textContent = clean;
      if (CV.state.projectId) {
        CV.api('/projects/rename', { method: 'POST', body: JSON.stringify({ id: CV.state.projectId, name: clean }) }).catch(() => {});
      } else {
        save(true);
      }
    });
  }

  function bindPreset() {
    const sel = $('cvSizePreset');
    if (!sel) return;
    sel.innerHTML = '<option value="">尺寸预设</option>' + SIZES.map((s, i) => '<option value="' + i + '">' + s.name + '</option>').join('')
      + '<option value="custom">自定义…</option>';
    sel.addEventListener('change', async () => {
      const v = sel.value;
      sel.value = '';
      if (v === '') return;
      if (v === 'custom') {
        const w = prompt('画布宽度（px）', String(CV.state.size.w));
        if (w == null) return;
        const h = prompt('画布高度（px）', String(CV.state.size.h));
        if (h == null) return;
        setCanvasSize(Number(w) || CV.state.size.w, Number(h) || CV.state.size.h);
        return;
      }
      const s = SIZES[Number(v)];
      if (!s) return;
      if (!await askConfirm({ title: '修改画布尺寸', message: '把画布改成 ' + s.w + ' × ' + s.h + '？已有元素不会自动缩放。', confirmText: '修改' })) return;
      setCanvasSize(s.w, s.h);
    });
  }

  function setCanvasSize(w, h) {
    CV.state.size = { w: Math.max(64, Math.min(8000, w)), h: Math.max(64, Math.min(8000, h)) };
    CV.applySizeToCanvas();
    CV.syncSizeUi();
    CV.commit();
    CV.fit();
    CV.renderProps();
  }

  /* ---------------------------- 素材面板 ---------------------------- */

  // 素材库列表状态：筛选 / 排序 / 密度 / 分页，全部由后端 /api/assets 承担
  const LIB_PAGE_SIZE = 60;
  const lib = {
    q: '',
    product: '',
    source: '',
    sort: 'recent',
    cols: '2',
    page: 0,
    pageSize: LIB_PAGE_SIZE,
    total: 0,
    hasMore: false,
    loading: false,
    loaded: false,
    meta: { products: [], sources: {} },
  };
  let libSeq = 0;
  let libObserver = null;
  let libChipsKey = '';

  function loadAssets(opts) {
    let reset = true;
    let cb = null;
    if (typeof opts === 'function') {
      cb = opts;
    } else if (opts && typeof opts === 'object') {
      reset = opts.reset !== false;
      if (typeof opts.cb === 'function') cb = opts.cb;
    }
    if (!reset && (lib.loading || !lib.hasMore)) { if (cb) cb(); return; }
    lib.loading = true;
    if (reset) { lib.page = 0; lib.hasMore = true; }
    const params = new URLSearchParams();
    params.set('page', String(lib.page));
    params.set('pageSize', String(lib.pageSize));
    if (lib.q) params.set('q', lib.q);
    if (lib.product) params.set('product', lib.product);
    if (lib.source) params.set('source', lib.source);
    if (lib.sort && lib.sort !== 'recent') params.set('sort', lib.sort);
    const seq = ++libSeq;
    fetch('/api/assets?' + params.toString()).then((r) => r.json()).then((j) => {
      if (seq !== libSeq) return;
      lib.loading = false;
      if (!j || j.ok === false) { renderAssets(); if (cb) cb(); return; }
      if (reset) assets = [];
      const seen = {};
      assets.forEach((a) => { seen[a.id] = 1; });
      (j.assets || []).forEach((a) => {
        if (seen[a.id]) return;
        seen[a.id] = 1;
        assets.push(a);
      });
      lib.total = Number(j.total) || assets.length;
      lib.hasMore = Boolean(j.hasMore);
      lib.page = Number(j.page || 0) + 1;
      lib.loaded = true;
      if (j.products || j.sources) lib.meta = { products: j.products || [], sources: j.sources || {} };
      renderAssets();
      if (cb) cb();
    }).catch(() => {
      if (seq !== libSeq) return;
      lib.loading = false;
      renderAssets();
      if (cb) cb();
    });
  }

  function loadMoreAssets() {
    if (lib.loading || !lib.hasMore) return;
    loadAssets({ reset: false });
  }

  function watchSentinel() {
    const sentinel = $('cvAssetSentinel');
    const root = $('cvAssetList');
    if (libObserver) { libObserver.disconnect(); libObserver = null; }
    if (!sentinel || !root || !('IntersectionObserver' in window)) return;
    libObserver = new IntersectionObserver((entries) => {
      for (let i = 0; i < entries.length; i += 1) {
        if (entries[i].isIntersecting) { loadMoreAssets(); break; }
      }
    }, { root, rootMargin: '360px' });
    libObserver.observe(sentinel);
  }

  function assetCardHtml(a) {
    const on = assetSel.has(a.id);
    const date = a.date || (a.addedAt ? String(a.addedAt).slice(0, 10) : '');
    const sub = [date, a.sourceLabel].filter(Boolean).join(' · ');
    return ''
      + '<div class="cv-asset' + (on ? ' on' : '') + '" data-id="' + CV.escapeHtml(a.id) + '" title="点击插入画布；右上角可多选">'
      +   '<div class="cv-asset-thumb"><img src="' + CV.escapeHtml(a.thumb || a.url) + '" alt="" loading="lazy"></div>'
      +   '<div class="cv-asset-info">'
      +     '<b class="cv-asset-name">' + CV.escapeHtml(a.product || '未分类') + '</b>'
      +     '<span class="cv-asset-sub">' + CV.escapeHtml(sub) + '</span>'
      +   '</div>'
      +   '<span class="cv-asset-pick" data-pick="1">' + (on ? '✓' : '') + '</span>'
      + '</div>';
  }

  function renderChips() {
    const box = $('cvAssetChips');
    if (!box) return;
    const meta = lib.meta || {};
    const prods = meta.products || [];
    const srcs = meta.sources || {};
    const key = JSON.stringify([lib.product, lib.source, prods, srcs]);
    if (key === libChipsKey) return;
    libChipsKey = key;
    let html = '<button type="button" class="cv-chip' + (lib.product ? '' : ' on') + '" data-kind="product" data-value="">全部产品</button>';
    prods.forEach((p) => {
      html += '<button type="button" class="cv-chip' + (lib.product === p ? ' on' : '') + '" data-kind="product" data-value="' + CV.escapeHtml(p) + '">' + CV.escapeHtml(p) + '</button>';
    });
    html += '<span class="cv-chip-sep"></span>';
    html += '<button type="button" class="cv-chip' + (lib.source ? '' : ' on') + '" data-kind="source" data-value="">全部来源</button>';
    Object.keys(srcs).forEach((k) => {
      html += '<button type="button" class="cv-chip' + (lib.source === k ? ' on' : '') + '" data-kind="source" data-value="' + CV.escapeHtml(k) + '">' + CV.escapeHtml(srcs[k]) + '</button>';
    });
    box.innerHTML = html;
  }

  function renderAssets() {
    const box = $('cvAssetList');
    if (!box) return;
    box.className = 'cv-assets cols-' + lib.cols;
    if (!assets.length) {
      if (libObserver) { libObserver.disconnect(); libObserver = null; }
      const filtered = lib.q || lib.product || lib.source;
      box.innerHTML = '<div class="cv-empty">'
        + (!lib.loaded ? '读取中…'
          : filtered ? '没有匹配的素材，换个筛选条件试试。'
            : '素材库还没有图片。<br>可以点「上传」，或去素材库页上传。')
        + '</div>';
      renderChips();
      updateBatchBar();
      return;
    }
    let html = assets.map(assetCardHtml).join('');
    if (!lib.hasMore) html += '<div class="cv-asset-end">已经全部 ' + assets.length + ' 张</div>';
    html += '<div class="cv-asset-sentinel" id="cvAssetSentinel"></div>';
    box.innerHTML = html;
    box.querySelectorAll('.cv-asset').forEach((node) => {
      const id = node.getAttribute('data-id');
      const asset = assets.find((x) => x.id === id);
      node.addEventListener('click', (e) => {
        if (e.target.closest('[data-pick]')) {
          if (assetSel.has(id)) assetSel.delete(id); else assetSel.add(id);
          renderAssets();
          updateBatchBar();
          return;
        }
        hidePreview();
        if (asset) OBJ.addAsset(asset);
      });
      if (asset) {
        node.addEventListener('mouseenter', () => showPreview(node, asset));
        node.addEventListener('mouseleave', hidePreview);
      }
    });
    renderChips();
    updateBatchBar();
    watchSentinel();
  }

  /* hover 大图预览 */

  let previewEl = null;

  function showPreview(node, asset) {
    if (!previewEl) {
      previewEl = document.createElement('div');
      previewEl.className = 'cv-asset-preview';
      document.body.appendChild(previewEl);
    }
    const info = [
      asset.sourceLabel,
      asset.originLabel,
      asset.date,
      (asset.width && asset.height) ? (asset.width + ' × ' + asset.height) : '',
      asset.styleLabel,
    ].filter(Boolean).join(' · ');
    previewEl.innerHTML = '<img src="' + CV.escapeHtml(asset.url || asset.thumb) + '" alt="">'
      + '<div class="cv-asset-preview-meta">'
      +   '<b>' + CV.escapeHtml(asset.product || '未分类') + '</b>'
      +   '<span>' + CV.escapeHtml(info) + '</span>'
      + '</div>';
    const width = 300;
    previewEl.style.width = width + 'px';
    previewEl.style.display = 'block';
    const r = node.getBoundingClientRect();
    const h = previewEl.offsetHeight || 360;
    let left = r.right + 12;
    if (left + width > window.innerWidth - 12) left = Math.max(12, r.left - width - 12);
    let top = r.top;
    if (top + h > window.innerHeight - 12) top = Math.max(12, window.innerHeight - h - 12);
    previewEl.style.left = Math.round(left) + 'px';
    previewEl.style.top = Math.round(top) + 'px';
  }

  function hidePreview() {
    if (previewEl) previewEl.style.display = 'none';
  }

  function updateBatchBar() {
    const bar = $('cvAssetBatch');
    if (!bar) return;
    bar.style.display = assetSel.size ? 'flex' : 'none';
    const c = $('cvAssetCount');
    if (c) c.textContent = '已选 ' + assetSel.size + ' 张';
  }

  function bindAssetsPane() {
    // 左栏只保留一个入口，点开后在弹窗里搜索 / 筛选 / 多选
    const open = $('cvAssetOpen');
    if (open) open.addEventListener('click', pickImages);
    const up = $('cvAssetUpload');
    if (up) up.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      input.addEventListener('change', () => {
        const files = Array.from(input.files || []);
        if (!files.length) return;
        uploadFiles(files);
      });
      input.click();
    });
    const paneBtns = document.querySelectorAll('#cvSideTabs button');
    paneBtns.forEach((b) => {
      b.addEventListener('click', () => {
        paneBtns.forEach((x) => x.classList.toggle('on', x === b));
        document.querySelectorAll('.cv-pane').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.pane; });
        hidePreview();
      });
    });
  }

  function uploadFiles(files) {
    let pending = files.length;
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        fetch('/api/assets/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataBase64: reader.result, meta: { source: 'general', origin: 'manual', product: '未分类', position: '拼版画布' } }),
        }).then((r) => r.json()).then((j) => {
          pending -= 1;
          if (j && j.ok) {
            OBJ.addAsset(j.asset);
          } else {
            CV.notify('上传失败：' + ((j && j.error) || '未知错误'));
          }
          if (pending === 0) CV.notify('图片已入库并插入画布');
        }).catch((e) => { pending -= 1; CV.notify('上传失败：' + e.message); });
      };
      reader.readAsDataURL(file);
    });
  }

  // 素材库选择器：左栏只留入口，搜索 / 筛选 / 多选都在这个弹窗里完成
  function openAssetPicker(conf) {
    const o = conf || {};
    const multi = o.multi !== false;
    const picked = new Set();
    const view = { q: '', product: '', source: '', sort: 'recent', items: [], products: [], sources: {}, seq: 0 };
    const activeObj = CV.canvas ? CV.canvas.getActiveObject() : null;
    const canBatch = multi && !!activeObj && activeObj.type === 'image';

    const body = ''
      + '<div class="cv-picker">'
      +   '<div class="cv-picker-bar">'
      +     '<input id="cvpkQ" type="search" placeholder="搜索产品 / 日期 / 标签">'
      +     '<select id="cvpkSort" class="cv-select">'
      +       '<option value="recent">最近上传</option>'
      +       '<option value="size">体积最大</option>'
      +       '<option value="product">按产品</option>'
      +     '</select>'
      +     '<span class="cv-picker-count" id="cvpkCount">已选 0 张</span>'
      +   '</div>'
      +   '<div class="cv-picker-chips" id="cvpkChips"></div>'
      +   '<div class="cv-picker-list" id="cvpkList">读取中…</div>'
      + '</div>';

    const mask = OBJ.modal(o.title || '从素材库选图', body, () => {
      const list = pickedList();
      if (!list.length) { CV.notify('先选一张图片'); return false; }
      if (o.onPick) o.onPick(multi ? list : list[0]);
    }, multi ? '插入画布' : '用这张');

    const listEl = mask.querySelector('#cvpkList');
    const chipsEl = mask.querySelector('#cvpkChips');
    const countEl = mask.querySelector('#cvpkCount');
    const qEl = mask.querySelector('#cvpkQ');
    const sortEl = mask.querySelector('#cvpkSort');

    function pickedList() {
      return Array.from(picked).map((id) => view.items.find((x) => x.id === id)).filter(Boolean);
    }

    function syncCount() {
      if (countEl) countEl.textContent = '已选 ' + picked.size + ' 张';
    }

    function paintChips() {
      if (!chipsEl) return;
      let html = '<button type="button" class="cv-chip' + (view.product ? '' : ' on') + '" data-kind="product" data-value="">全部产品</button>';
      view.products.forEach((p) => {
        html += '<button type="button" class="cv-chip' + (view.product === p ? ' on' : '') + '" data-kind="product" data-value="' + CV.escapeHtml(p) + '">' + CV.escapeHtml(p) + '</button>';
      });
      html += '<span class="cv-chip-sep"></span>';
      html += '<button type="button" class="cv-chip' + (view.source ? '' : ' on') + '" data-kind="source" data-value="">全部来源</button>';
      Object.keys(view.sources).forEach((k) => {
        html += '<button type="button" class="cv-chip' + (view.source === k ? ' on' : '') + '" data-kind="source" data-value="' + CV.escapeHtml(k) + '">' + CV.escapeHtml(view.sources[k]) + '</button>';
      });
      chipsEl.innerHTML = html;
    }

    function paintList() {
      if (!listEl) return;
      if (!view.items.length) {
        listEl.innerHTML = '<div class="cv-empty">'
          + (view.q || view.product || view.source ? '没有匹配的素材，换个筛选条件试试。' : '素材库还没有图片，可以先去素材库页上传。')
          + '</div>';
        return;
      }
      listEl.innerHTML = view.items.map((a) => {
        const on = picked.has(a.id);
        const sub = [a.date || (a.addedAt ? String(a.addedAt).slice(0, 10) : ''), a.sourceLabel].filter(Boolean).join(' · ');
        return ''
          + '<button type="button" class="cv-pk-card' + (on ? ' on' : '') + '" data-id="' + CV.escapeHtml(a.id) + '">'
          +   '<img src="' + CV.escapeHtml(a.thumb || a.url) + '" alt="" loading="lazy">'
          +   '<b>' + CV.escapeHtml(a.product || '未分类') + '</b>'
          +   '<span>' + CV.escapeHtml(sub) + '</span>'
          +   '<i class="cv-pk-tick">' + (on ? '✓' : '') + '</i>'
          + '</button>';
      }).join('');
    }

    function load() {
      const seq = ++view.seq;
      const params = new URLSearchParams();
      params.set('page', '0');
      params.set('pageSize', '120');
      if (view.q) params.set('q', view.q);
      if (view.product) params.set('product', view.product);
      if (view.source) params.set('source', view.source);
      if (view.sort && view.sort !== 'recent') params.set('sort', view.sort);
      fetch('/api/assets?' + params.toString()).then((r) => r.json()).then((j) => {
        if (seq !== view.seq) return;
        if (!j || j.ok === false) { view.items = []; paintList(); return; }
        view.items = j.assets || [];
        if (j.products) view.products = j.products;
        if (j.sources) view.sources = j.sources;
        // 过滤掉已不在当前结果里的选中项，避免出现「已选 3 张但一张都看不到」
        const ids = {};
        view.items.forEach((a) => { ids[a.id] = 1; });
        Array.from(picked).forEach((id) => { if (!ids[id]) picked.delete(id); });
        paintChips();
        paintList();
        syncCount();
      }).catch(() => {
        if (seq !== view.seq) return;
        view.items = [];
        paintList();
      });
    }

    let qTimer = 0;
    if (qEl) qEl.addEventListener('input', () => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => { view.q = qEl.value.trim(); load(); }, 240);
    });
    if (sortEl) sortEl.addEventListener('change', () => { view.sort = sortEl.value; load(); });
    if (chipsEl) chipsEl.addEventListener('click', (e) => {
      const b = e.target.closest('.cv-chip');
      if (!b) return;
      const kind = b.getAttribute('data-kind');
      const val = b.getAttribute('data-value') || '';
      if (kind === 'product') view.product = val;
      else if (kind === 'source') view.source = val;
      load();
    });
    if (listEl) listEl.addEventListener('click', (e) => {
      const card = e.target.closest('.cv-pk-card');
      if (!card) return;
      const id = card.getAttribute('data-id');
      if (!multi) picked.clear();
      if (picked.has(id)) picked.delete(id); else picked.add(id);
      paintList();
      syncCount();
    });

    if (canBatch) {
      const foot = mask.querySelector('.cv-dialog-foot');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cv-btn';
      btn.textContent = '批量套版';
      btn.addEventListener('click', () => {
        const list = pickedList();
        if (!list.length) { CV.notify('先勾选要套用的图片'); return; }
        mask.remove();
        if (o.onPick) o.onPick(list, 'batch');
      });
      foot.insertBefore(btn, foot.querySelector('[data-ok]'));
    }

    load();
    return mask;
  }

  // 单张选择：背景图、替换图片用
  function pickAssets(cb, opts) {
    const o = opts || {};
    return openAssetPicker({
      title: o.title || '从素材库选图',
      multi: false,
      onPick: (item) => { if (item) cb(item); },
    });
  }

  function insertAssets(list) {
    if (!list || !list.length) return;
    if (list.length === 1) { OBJ.addAsset(list[0]); return; }
    list.forEach((a, i) => OBJ.addAsset(a, { x: 60 + i * 24, y: 60 + i * 24 }));
  }

  function pickImages() {
    openAssetPicker({
      title: '从素材库选图',
      multi: true,
      onPick: (list, mode) => {
        if (mode === 'batch') batchApply(list);
        else insertAssets(list);
      },
    });
  }

  /* ---------------------------- 保存 / 工程列表 ---------------------------- */

  function thumbDataUrl() {
    const oldZoom = CV.state.zoom;
    try {
      CV.state.zoom = Math.max(0.05, Math.min(1, 360 / CV.state.size.w));
      CV.applySizeToCanvas();
      return CV.canvas.toDataURL({ format: 'png', multiplier: 1 });
    } catch (e) {
      return '';
    } finally {
      CV.state.zoom = oldZoom;
      CV.applySizeToCanvas();
    }
  }

  function collectAssetIds() {
    const ids = [];
    CV.canvas.getObjects().forEach((o) => { if (o.assetId && ids.indexOf(o.assetId) < 0) ids.push(o.assetId); });
    return ids;
  }

  function projectPayload(withThumb) {
    CV.saveCurrentPage();
    return {
      id: CV.state.projectId || undefined,
      name: CV.state.projectName,
      size: CV.state.size,
      pages: CV.state.pages,
      activePage: CV.state.active,
      guides: CV.state.guides,
      assetIds: collectAssetIds(),
      thumb: withThumb ? thumbDataUrl() : '',
    };
  }

  function writeRecoveryDraft() {
    try {
      const payload = projectPayload(false);
      payload.recoveryAt = Date.now();
      localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
    } catch (e) { /* 图片过多时超出 localStorage 容量，不影响正常保存 */ }
  }

  function clearRecoveryDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
  }

  function save(manual) {
    if (saving) { saveAgain = true; return Promise.resolve(false); }
    if (CV.state.pageLoading) { saveAgain = true; return Promise.resolve(false); }
    CV.saveCurrentPage();
    saving = true;
    const navSeq = CV.state.navSeq;
    const contextId = CV.state.projectId;
    const revision = CV.state.history.idx;
    writeRecoveryDraft();
    const payload = projectPayload(Boolean(manual || !CV.state.projectId));
    return CV.api('/projects', { method: 'POST', body: JSON.stringify(payload) }).then((j) => {
      const sameContext = navSeq === CV.state.navSeq && (!contextId || contextId === j.project.id || !CV.state.projectId);
      if (!sameContext) return false;
      CV.state.projectId = j.project.id;
      CV.state.projectName = j.project.name;
      localStorage.setItem('cv_last_project', j.project.id);
      $('cvProjectName').textContent = j.project.name;
      if (revision === CV.state.history.idx && !saveAgain) CV.setDirty(false);
      else CV.setDirty(true);
      clearRecoveryDraft();
      if (manual) {
        CV.notify('已保存');
        CV.api('/versions', { method: 'POST', body: JSON.stringify({ id: j.project.id, name: j.project.name, size: CV.state.size, pages: CV.state.pages }) }).catch(() => {});
      }
      return true;
    }).catch((e) => {
      CV.notify('保存失败：' + e.message + '；已在本机保留恢复副本');
      return false;
    }).finally(() => {
      saving = false;
      if (saveAgain || (revision !== CV.state.history.idx)) {
        saveAgain = false;
        setTimeout(() => { if (!CV.state.pageLoading) save(false); }, 300);
      }
    });
  }

  async function checkRecoveryDraft() {
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { draft = null; }
    if (!draft || !Array.isArray(draft.pages) || !draft.pages.length) return;
    // 刚保存成功时副本会被删除；仍存在通常意味着上次异常退出或保存失败
    const when = new Date(Number(draft.recoveryAt) || Date.now()).toLocaleString();
    const ok = await askConfirm({ title: '发现未保存的恢复副本', message: '检测到 ' + when + ' 的画布副本（' + (draft.name || '未命名') + '）。要恢复到当前窗口吗？', confirmText: '恢复副本' });
    if (!ok) { clearRecoveryDraft(); return; }
    CV.state.navSeq += 1;
    CV.state.projectId = '';
    CV.state.projectName = (draft.name || '未命名画布') + ' · 恢复';
    CV.state.size = draft.size || { w: 1080, h: 1440 };
    CV.state.pages = draft.pages;
    CV.state.active = Math.max(0, Math.min(draft.pages.length - 1, Number(draft.activePage) || 0));
    CV.state.guides = draft.guides || { x: [], y: [] };
    CV.applySizeToCanvas();
    CV.loadPage(CV.state.pages[CV.state.active]);
    $('cvProjectName').textContent = CV.state.projectName;
    CV.syncSizeUi();
    CV.setDirty(true);
    setTimeout(() => CV.fit(), 80);
    CV.notify('恢复成功，请尽快点“保存”另存为正式工程');
  }

  function duplicateCurrentPage() {
    CV.saveCurrentPage();
    const cur = CV.currentPage();
    if (!cur) return;
    const copy = JSON.parse(JSON.stringify(cur));
    copy.id = 'p' + Date.now().toString(36);
    copy.name = (cur.name || '页面') + ' 副本';
    CV.state.pages.splice(CV.state.active + 1, 0, copy);
    CV.state.active += 1;
    CV.loadPage(copy);
    CV.renderPageBar();
    CV.snapshotNow();
    CV.notify('已复制当前页面');
  }

  function openProjectList() {
    const mask = OBJ.modal('我的画布', '<div id="cvProjList" class="cv-proj-list">读取中…</div>'
      + '<div class="cv-actions" style="margin-top:12px">'
      + '<button class="cv-btn is-primary" id="cvProjNew" type="button">新建空白画布</button>'
      + '<button class="cv-btn" id="cvProjVer" type="button">历史版本</button>'
      + '</div>', () => true, '关闭');
    const list = mask.querySelector('#cvProjList');
    CV.api('/projects').then((j) => {
      const items = j.list || [];
      if (!items.length) { list.innerHTML = '<div class="cv-empty">还没有保存过的画布</div>'; return; }
      list.innerHTML = items.map((p) => ''
        + '<div class="cv-proj' + (p.id === CV.state.projectId ? ' on' : '') + '" data-id="' + p.id + '">'
        +   '<div class="cv-proj-thumb">' + (p.thumb ? '<img src="' + p.thumb + '" alt="">' : '') + '</div>'
        +   '<div class="cv-proj-main"><b>' + CV.escapeHtml(p.name) + '</b>'
        +     '<span>' + p.size.w + '×' + p.size.h + ' · ' + p.pageCount + ' 页 · ' + CV.escapeHtml(p.updatedAt || '') + '</span></div>'
        +   '<div class="cv-proj-ops">'
        +     '<button class="cv-btn" data-act="open" type="button">打开</button>'
        +     '<button class="cv-btn" data-act="rename" type="button">改名</button>'
        +     '<button class="cv-btn" data-act="dup" type="button">复制</button>'
        +     '<button class="cv-btn is-danger" data-act="del" type="button">删除</button>'
        +   '</div>'
        + '</div>').join('');
      list.querySelectorAll('.cv-proj').forEach((row) => {
        const id = row.getAttribute('data-id');
        row.querySelectorAll('[data-act]').forEach((b) => {
          b.addEventListener('click', async () => {
            const act = b.dataset.act;
            if (act === 'open') { mask.remove(); openProject(id); return; }
            if (act === 'rename') {
              const cur = row.querySelector('b').textContent;
              const name = prompt('新的名字', cur);
              if (name == null) return;
              CV.api('/projects/rename', { method: 'POST', body: JSON.stringify({ id, name }) }).then(() => { if (id === CV.state.projectId) { CV.state.projectName = String(name).trim(); $('cvProjectName').textContent = CV.state.projectName; } mask.remove(); openProjectList(); }).catch((e) => CV.notify(e.message));
              return;
            }
            if (act === 'dup') { CV.api('/projects/duplicate', { method: 'POST', body: JSON.stringify({ id }) }).then(() => { mask.remove(); openProjectList(); }).catch((e) => CV.notify(e.message)); return; }
            if (act === 'del') {
              if (!await askConfirm({ title: '删除画布', message: '删除这个画布？删除后不可恢复。', danger: true, confirmText: '删除' })) return;
              CV.api('/projects/delete', { method: 'POST', body: JSON.stringify({ id }) }).then(() => {
                if (id === CV.state.projectId) { localStorage.removeItem('cv_last_project'); blankProject(); }
                mask.remove();
                openProjectList();
              }).catch((e) => CV.notify(e.message));
            }
          });
        });
      });
    }).catch((e) => { list.innerHTML = '<div class="cv-empty">读取失败：' + CV.escapeHtml(e.message) + '</div>'; });
    mask.querySelector('#cvProjNew').addEventListener('click', async () => {
      if (CV.state.dirty && !await askConfirm({ title: '新建画布', message: '当前画布有未保存的修改，仍要新建吗？', confirmText: '仍要新建' })) return;
      mask.remove();
      blankProject();
    });
    mask.querySelector('#cvProjVer').addEventListener('click', () => { mask.remove(); openVersions(); });
  }

  function openVersions() {
    if (!CV.state.projectId) { CV.notify('先保存一次，才有历史版本'); return; }
    const mask = OBJ.modal('历史版本', '<div id="cvVerList" class="cv-proj-list">读取中…</div>', () => true, '关闭');
    const list = mask.querySelector('#cvVerList');
    CV.api('/versions?id=' + encodeURIComponent(CV.state.projectId)).then((j) => {
      const items = j.list || [];
      if (!items.length) { list.innerHTML = '<div class="cv-empty">还没有历史版本（每次手动保存会存一份，最多 10 份）</div>'; return; }
      list.innerHTML = items.map((v, i) => ''
        + '<div class="cv-proj" data-at="' + CV.escapeHtml(v.id || v.at) + '">'
        +   '<div class="cv-proj-main"><b>' + CV.escapeHtml(v.name || '版本 ' + (i + 1)) + '</b><span>' + CV.escapeHtml(v.at) + ' · ' + v.pageCount + ' 页</span></div>'
        +   '<div class="cv-proj-ops"><button class="cv-btn is-primary" data-restore type="button">恢复</button></div>'
        + '</div>').join('');
      list.querySelectorAll('[data-restore]').forEach((b) => {
        b.addEventListener('click', async () => {
          const at = b.closest('.cv-proj').getAttribute('data-at');
          if (!await askConfirm({ title: '恢复历史版本', message: '恢复到这个版本？当前画布会被替换（建议先手动保存一次）。', confirmText: '恢复' })) return;
          CV.api('/versions/restore', { method: 'POST', body: JSON.stringify({ id: CV.state.projectId, at }) }).then((r) => {
            const v = r.version;
            CV.state.size = v.size || CV.state.size;
            CV.state.pages = v.pages || CV.state.pages;
            CV.state.active = 0;
            CV.applySizeToCanvas();
            CV.loadPage(CV.state.pages[0]);
            CV.renderPageBar();
            mask.remove();
            CV.notify('已恢复到 ' + v.at);
          }).catch((e) => CV.notify(e.message));
        });
      });
    }).catch((e) => { list.innerHTML = '<div class="cv-empty">读取失败：' + CV.escapeHtml(e.message) + '</div>'; });
  }

  /* ---------------------------- 导出 ---------------------------- */

  function download(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function safeName(s) {
    return String(s || '画布').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 60) || '画布';
  }

  function loadImageForExport(src) {
    return new Promise((resolve, reject) => {
      if (!src) { resolve(null); return; }
      fabric.Image.fromURL(src, (img) => {
        if (img && img.width) resolve(img);
        else reject(new Error('背景图加载失败'));
      }, { crossOrigin: 'anonymous' });
    });
  }

  async function renderPageDataUrl(page, opts) {
    const o = opts || {};
    const fmt = o.format || 'png';
    const mul = Math.max(0.1, Math.min(4, Number(o.multiplier) || 1));
    const width = Math.round(CV.state.size.w);
    const height = Math.round(CV.state.size.h);
    const source = JSON.parse(JSON.stringify(page.json || { version: '5.3.0', objects: [] }));
    if (o.selectionIds && o.selectionIds.length) {
      source.objects = (source.objects || []).filter((x) => o.selectionIds.indexOf(x.cvId || x.id) >= 0);
    }
    const tmp = new fabric.StaticCanvas(null, {
      width,
      height,
      backgroundColor: 'rgba(0,0,0,0)',
      enableRetinaScaling: false,
      renderOnAddRemove: false,
    });
    try {
      await new Promise((resolve, reject) => {
        try {
          tmp.loadFromJSON(source, () => resolve());
        } catch (e) { reject(e); }
      });
      (tmp.getObjects() || []).forEach((obj) => {
        obj.visible = obj.hidden ? false : obj.visible !== false;
        obj.selectable = false;
        obj.evented = false;
        if (obj.type === 'image' && obj.cvClip && window.CVObjects && CVObjects.restoreClip) CVObjects.restoreClip(obj);
      });
      // loadFromJSON 会恢复画布 JSON 里的旧背景；必须先清空，再按当前页面设置重建
      tmp.backgroundColor = 'rgba(0,0,0,0)';
      tmp.backgroundImage = null;
      const bg = page.bg || { type: 'color', color: '#ffffff' };
      if (!o.transparent && bg.type !== 'transparent') {
        tmp.backgroundColor = bg.type === 'image' ? '#ffffff' : (bg.color || '#ffffff');
      }
      if (!o.transparent && bg.type === 'image' && bg.image) {
        try {
          const img = await loadImageForExport(bg.image);
          if (img) {
            const k = Math.max(width / img.width, height / img.height);
            img.set({ left: 0, top: 0, originX: 'left', originY: 'top', scaleX: k, scaleY: k, selectable: false, evented: false });
            tmp.setBackgroundImage(img, tmp.renderAll.bind(tmp));
          }
        } catch (e) { /* 背景失败时仍导出主体，避免整单失败 */ }
      }
      tmp.renderAll();
      const canvasEl = tmp.toCanvasElement(mul, {
        width,
        height,
        left: 0,
        top: 0,
        enableRetinaScaling: false,
      });
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(width * mul));
      out.height = Math.max(1, Math.round(height * mul));
      const ctx = out.getContext('2d');
      if (fmt === 'jpeg') {
        ctx.fillStyle = (o.transparent ? '#ffffff' : (bg.color || '#ffffff'));
        ctx.fillRect(0, 0, out.width, out.height);
      }
      ctx.drawImage(canvasEl, 0, 0, out.width, out.height);
      return out.toDataURL(fmt === 'jpeg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png', 0.94);
    } finally {
      try { tmp.dispose(); } catch (e) {}
    }
  }

  function exportDataUrl(format, multiplier, selectionOnly) {
    const active = CV.canvas.getActiveObject();
    const ids = selectionOnly && active ? CV.canvas.getActiveObjects().map((o) => o.id) : null;
    if (selectionOnly && active && (!ids || !ids.length)) throw new Error('当前选择不支持单独导出');
    // 保留同步接口给旧调用方：直接导出当前页（不等待背景图）
    const page = CV.currentPage();
    const scale = Number(multiplier) || 1;
    if (!ids && page && (!page.bg || page.bg.type !== 'image')) {
      return CV.canvas.toDataURL({ format: format || 'png', multiplier: scale, quality: 0.94 });
    }
    throw new Error('请使用新版导出窗口');
  }

  function dataUrlToBlob(url) {
    const m = /^data:([^;]+);base64,(.+)$/.exec(url || '');
    if (!m) throw new Error('导出数据格式异常');
    const bin = atob(m[2]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: m[1] });
  }

  async function copyImage(dataUrl) {
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error('当前浏览器不支持复制图片，请用“下载图片”');
    const blob = dataUrlToBlob(dataUrl);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' }) })]);
  }

  function openExport() {
    const active = CV.canvas.getActiveObject();
    const hasSel = Boolean(active && CV.canvas.getActiveObjects().length);
    const pageCount = CV.state.pages.length;
    const mask = OBJ.modal('导出图片', ''
      + '<div class="cv-export-grid">'
      + '<label><span>格式</span><select id="cvExFmt"><option value="png">PNG（推荐，支持透明）</option><option value="jpeg">JPG（体积小）</option><option value="webp">WebP</option></select></label>'
      + '<label><span>清晰度</span><select id="cvExMul"><option value="1">1x · ' + CV.state.size.w + '×' + CV.state.size.h + '</option><option value="2" selected>2x · ' + CV.state.size.w * 2 + '×' + CV.state.size.h * 2 + '</option><option value="3">3x · ' + CV.state.size.w * 3 + '×' + CV.state.size.h * 3 + '</option></select></label>'
      + '<label><span>范围</span><select id="cvExScope"><option value="current">当前页面</option><option value="all"' + (pageCount > 1 ? '' : ' disabled') + '>全部 ' + pageCount + ' 页（ZIP）</option><option value="selection"' + (hasSel ? '' : ' disabled') + '>仅选中对象</option></select></label>'
      + '</div>'
      + '<label class="cv-check cv-block-check"><input id="cvExTransparent" type="checkbox"> 透明背景（仅 PNG / WebP；会忽略页面背景色和背景图）</label>'
      + '<div class="cv-tip">2x 适合手机长图和印刷预览；导出不会改变你的画布。多页导出会逐页生成并打包，页面较多时请耐心等待。</div>'
      + '<div id="cvExProgress" class="cv-export-progress" hidden><i></i><span>准备中…</span></div>',
    () => false, '开始导出');
    const okBtn = mask.querySelector('[data-ok]');
    const copyBtn = document.createElement('button');
    copyBtn.className = 'cv-btn';
    copyBtn.type = 'button';
    copyBtn.textContent = '复制当前页';
    copyBtn.style.marginRight = 'auto';
    mask.querySelector('.cv-dialog-foot').insertBefore(copyBtn, mask.querySelector('[data-cancel]'));
    copyBtn.addEventListener('click', async () => {
      copyBtn.disabled = true;
      try {
        CV.saveCurrentPage();
        const page = JSON.parse(JSON.stringify(CV.currentPage()));
        const url = await renderPageDataUrl(page, { format: 'png', multiplier: 1, transparent: mask.querySelector('#cvExTransparent').checked });
        await copyImage(url);
        CV.notify('已复制图片，可以直接粘贴到微信 / PPT');
      } catch (e) { CV.notify('复制失败：' + e.message); }
      finally { copyBtn.disabled = false; }
    });
    okBtn.addEventListener('click', async () => {
      const fmt = mask.querySelector('#cvExFmt').value;
      const mul = Number(mask.querySelector('#cvExMul').value) || 2;
      const scope = mask.querySelector('#cvExScope').value;
      const transparent = mask.querySelector('#cvExTransparent').checked;
      const progress = mask.querySelector('#cvExProgress');
      const progressText = progress.querySelector('span');
      okBtn.disabled = true;
      try {
        CV.saveCurrentPage();
        const baseName = safeName(CV.state.projectName);
        if (scope === 'all') {
          if (!window.JSZip) throw new Error('ZIP 组件未加载，请刷新页面后重试');
          const zip = new JSZip();
          const pages = JSON.parse(JSON.stringify(CV.state.pages));
          for (let i = 0; i < pages.length; i++) {
            progress.hidden = false;
            progressText.textContent = '正在导出第 ' + (i + 1) + ' / ' + pages.length + ' 页';
            const url = await renderPageDataUrl(pages[i], { format: fmt, multiplier: mul, transparent });
            zip.file(baseName + '_第' + String(i + 1).padStart(2, '0') + '页.' + (fmt === 'jpeg' ? 'jpg' : fmt), dataUrlToBlob(url));
          }
          progressText.textContent = '正在打包 ZIP…';
          const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 5 } });
          const a = document.createElement('a');
          const objUrl = URL.createObjectURL(blob);
          a.href = objUrl; a.download = baseName + '_全部页面.zip'; a.click();
          setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
          CV.notify('已导出全部 ' + pages.length + ' 页');
        } else {
          const page = JSON.parse(JSON.stringify(CV.currentPage()));
          let ids = null;
          if (scope === 'selection') {
            ids = CV.canvas.getActiveObjects().map((o) => o.cvId || o.id).filter(Boolean);
            if (!ids.length) throw new Error('先在画布上选中要导出的对象');
          }
          progress.hidden = false;
          progressText.textContent = '正在生成高清图片…';
          const url = await renderPageDataUrl(page, { format: fmt, multiplier: mul, transparent, selectionIds: ids });
          const ext = fmt === 'jpeg' ? 'jpg' : fmt;
          download(url, baseName + (scope === 'selection' ? '_选中对象' : '') + '_' + CV.state.size.w + 'x' + CV.state.size.h + '@' + mul + 'x.' + ext);
          CV.notify('已导出 ' + ext.toUpperCase());
        }
        mask.remove();
      } catch (e) {
        CV.notify('导出失败：' + e.message);
        progressText.textContent = '导出失败：' + e.message;
      } finally { okBtn.disabled = false; }
    });
  }

  function exportProjectBackup() {
    CV.saveCurrentPage();
    const payload = {
      app: 'retention-canvas',
      format: 'cv-project',
      version: 1,
      exportedAt: new Date().toISOString(),
      name: CV.state.projectName,
      size: CV.state.size,
      pages: CV.state.pages,
      activePage: CV.state.active,
      assetIds: collectAssetIds(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = safeName(CV.state.projectName) + '_可编辑画布.cvjson';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    CV.notify('已导出可编辑工程备份（不是图片）');
  }

  function importProjectBackup(file) {
    if (!file) return;
    if (file.size > 80 * 1024 * 1024) { CV.notify('工程文件过大（超过 80MB）'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(String(reader.result || ''));
        if (!data || data.format !== 'cv-project' || !Array.isArray(data.pages) || !data.pages.length) throw new Error('不是有效的拼版画布工程文件');
        if (!await confirmDiscard('导入工程会替换当前画布，建议先保存或导出备份。')) return;
        const pages = data.pages.slice(0, 50).map((p, i) => ({
          id: String(p.id || ('p' + (i + 1))),
          name: String(p.name || ('页面 ' + (i + 1))).slice(0, 30),
          bg: p.bg || { type: 'color', color: '#ffffff' },
          guides: p.guides || { x: [], y: [] },
          json: p.json || { version: '5.3.0', objects: [] },
        }));
        CV.state.navSeq += 1;
        CV.state.projectId = '';
        CV.state.projectName = String(data.name || '导入的画布').slice(0, 40);
        CV.state.size = { w: Math.max(64, Math.min(8000, Number(data.size && data.size.w) || 1080)), h: Math.max(64, Math.min(8000, Number(data.size && data.size.h) || 1440)) };
        CV.state.pages = pages;
        CV.state.active = Math.max(0, Math.min(pages.length - 1, Number(data.activePage) || 0));
        CV.state.guides = pages[CV.state.active].guides || { x: [], y: [] };
        CV.applySizeToCanvas();
        CV.loadPage(pages[CV.state.active]);
        CV.renderPageBar();
        $('cvProjectName').textContent = CV.state.projectName;
        CV.syncSizeUi();
        CV.setDirty(true);
        setTimeout(() => CV.fit(), 80);
        CV.notify('工程已导入；点“保存”可存到我的画布');
      } catch (e) { CV.notify('导入失败：' + e.message); }
    };
    reader.readAsText(file, 'utf-8');
  }

  function openHelp() {
    const mask = OBJ.modal('拼版画布 · 新手速查', ''
      + '<div class="cv-help-grid">'
      + '<section><b>1. 先建画布</b><p>顶部选择公众号首图、小红书、方图等尺寸；右侧“页面”可改背景色、透明背景和页面名称。</p></section>'
      + '<section><b>2. 放入内容</b><p>点“图片 / 素材库”，或直接把图片拖进画布、Ctrl+V 粘贴截图。文字、矩形、圆形、直线、箭头都可拖拽绘制。</p></section>'
      + '<section><b>3. 改样式</b><p>单击对象，在右侧改字号、颜色、圆角、透明度、位置和大小。图片可裁剪、圆角、加滤镜；文字有标题/正文预设。</p></section>'
      + '<section><b>4. 对齐与图层</b><p>拖动时会自动吸附边缘和中线。左侧“图层”可改名、排序、锁定和隐藏；Shift 可多选，顶部可对齐、分布、编组。</p></section>'
      + '<section><b>5. 撤销与保存</b><p>Ctrl+Z 撤销，Ctrl+Shift+Z 重做，Ctrl+S 立即保存。未保存离开会提醒；异常退出后会尝试恢复副本。</p></section>'
      + '<section><b>6. 导出与备份</b><p>“导出”得到 PNG/JPG/WebP；多页可打包 ZIP。“多尺寸”一稿导出多个尺寸。“导出工程备份”得到可再次导入编辑的文件。</p></section>'
      + '</div>'
      + '<div class="cv-shortcut-list"><span><kbd>V</kbd>选择</span><span><kbd>T</kbd>文字</span><span><kbd>R</kbd>矩形</span><span><kbd>O</kbd>圆形</span><span><kbd>P</kbd>画笔</span><span><kbd>Ctrl+D</kbd>复制</span><span><kbd>Ctrl+G</kbd>编组</span><span><kbd>方向键</kbd>微调 1px</span><span><kbd>Shift+方向键</kbd>微调 10px</span><span><kbd>空格+拖动</kbd>平移</span><span><kbd>Ctrl+滚轮</kbd>缩放</span><span><kbd>0</kbd>适应窗口</span></div>'
      + '<div class="cv-tip">小技巧：选中图片后，在右侧打开“锁定宽高比”，改宽度就不会把人或 Logo 拉变形。按住 Shift 画矩形/圆可得到正方形/正圆。</div>',
    () => true, '知道了');
    mask.querySelector('[data-cancel]').hidden = true;
  }

  function exportMultiSizes() {
    const mask = OBJ.modal('多尺寸导出', ''
      + '<div class="cv-tip" style="margin-bottom:10px">按目标尺寸等比缩放当前页并分别导出，原画布不会被修改。适合一稿生成公众号首图、方图和手机海报。</div>'
      + '<div class="cv-field-row"><label>尺寸列表</label><textarea id="cvMultiRaw" rows="4" style="width:100%">1080x1440,1080x1080,900x383</textarea></div>'
      + '<div class="cv-field-row"><label>清晰度</label><select id="cvMultiMul"><option value="1">1x</option><option value="2" selected>2x</option></select></div>',
    () => false, '开始导出');
    mask.querySelector('[data-ok]').addEventListener('click', async () => {
      const raw = mask.querySelector('#cvMultiRaw').value;
      const mul = Number(mask.querySelector('#cvMultiMul').value) || 2;
      const list = raw.split(/[,，;；\s]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
        const m = /^(\d{2,4})\s*[x×*]\s*(\d{2,4})$/i.exec(s);
        return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
      }).filter((x) => x && x.w >= 64 && x.h >= 64 && x.w <= 8000 && x.h <= 8000);
      if (!list.length) { CV.notify('请输入有效尺寸，例如 1080x1440,1080x1080'); return; }
      const btn = mask.querySelector('[data-ok]');
      btn.disabled = true;
      try {
        CV.saveCurrentPage();
        const baseSize = CV.state.size;
        const basePage = JSON.parse(JSON.stringify(CV.currentPage()));
        for (let i = 0; i < list.length; i++) {
          const target = list[i];
          const k = Math.min(target.w / baseSize.w, target.h / baseSize.h);
          const scaled = scaleJson(basePage.json, k);
          const page = Object.assign({}, basePage, { json: scaled });
          const oldSize = CV.state.size;
          CV.state.size = { w: target.w, h: target.h };
          try {
            const url = await renderPageDataUrl(page, { format: 'png', multiplier: mul });
            download(url, safeName(CV.state.projectName) + '_' + target.w + 'x' + target.h + '@' + mul + 'x.png');
          } finally { CV.state.size = oldSize; }
          await new Promise((r) => setTimeout(r, 180));
        }
        mask.remove();
        CV.notify('多尺寸导出完成，共 ' + list.length + ' 个尺寸');
      } catch (e) { CV.notify('多尺寸导出失败：' + e.message); }
      finally { btn.disabled = false; }
    });
  }

  // 按比例缩放顶层对象的几何变换。文字 fontSize 与组内子对象不再单独乘 k，
  // 因为它们已经包含在对象/父组的 scaleX/scaleY 中，重复缩放会变成 k²。
  function scaleJson(source, k) {
    const json = JSON.parse(JSON.stringify(source || { version: '5.3.0', objects: [] }));
    (json.objects || []).forEach((o) => {
      if (typeof o.left === 'number') o.left *= k;
      if (typeof o.top === 'number') o.top *= k;
      if (typeof o.scaleX === 'number') o.scaleX *= k;
      if (typeof o.scaleY === 'number') o.scaleY *= k;
      if (typeof o.strokeWidth === 'number') o.strokeWidth *= k;
    });
    return json;
  }

  /* ---------------------------- 批量套版 ---------------------------- */

  function batchApply(list) {
    const img = CV.canvas.getActiveObject();
    if (!img || img.type !== 'image') { CV.notify('先在画布上选中一个图片对象作为占位'); return; }
    const items = (list || []).filter(Boolean);
    if (!items.length) { CV.notify('先勾选要套用的图片'); return; }
    CV.saveCurrentPage();
    const snapshot = JSON.stringify(CV.state.pages);
    const originalSrc = img.getSrc();
    const run = (i) => {
      if (i >= items.length) {
        img.setSrc(originalSrc, () => { CV.canvas.requestRenderAll(); });
        CV.state.pages = JSON.parse(snapshot);
        CV.notify('批量套版完成，共导出 ' + items.length + ' 张');
        return;
      }
      const asset = items[i];
      img.setSrc('/api/assets/file/' + encodeURIComponent(asset.id), () => {
        CV.canvas.requestRenderAll();
        setTimeout(() => {
          try {
            const url = exportDataUrl('png', 2, false);
            const name = (asset.product || '素材') + '_' + CV.state.size.w + 'x' + CV.state.size.h + '.png';
            download(url, name);
          } catch (e) { CV.notify('导出失败：' + e.message); }
          setTimeout(() => run(i + 1), 260);
        }, 220);
      });
    };
    run(0);
  }

  /* ---------------------------- 模板 ---------------------------- */

  function currentPagesForTemplate() {
    CV.saveCurrentPage();
    return CV.state.pages.map((p) => ({ id: p.id, name: p.name, bg: p.bg, json: p.json }));
  }

  function openTemplates() {
    const mask = OBJ.modal('画布模板库', ''
      + '<div class="cv-tpl-save"><input id="cvTplName" type="text" maxlength="40" placeholder="给当前画布起个模板名">'
      + '<button class="cv-btn is-primary" id="cvTplSave" type="button">存为模板</button></div>'
      + '<div class="cv-tip">模板会保存整份画布（所有页面 + 版式），同事开启云同步后也能看到。</div>'
      + '<div id="cvTplList" class="cv-proj-list">读取中…</div>', () => true, '关闭');
    const list = mask.querySelector('#cvTplList');
    mask.querySelector('#cvTplName').value = CV.state.projectName === '未命名画布' ? '' : CV.state.projectName;
    mask.querySelector('#cvTplSave').addEventListener('click', () => {
      const name = mask.querySelector('#cvTplName').value.trim();
      CV.api('/templates', {
        method: 'POST',
        body: JSON.stringify({ name: name || CV.state.projectName, size: CV.state.size, pages: currentPagesForTemplate(), thumb: thumbDataUrl() }),
      }).then(() => { CV.notify('已存为模板'); loadTpl(); }).catch((e) => CV.notify(e.message));
    });
    function loadTpl() {
      CV.api('/templates').then((j) => {
        const items = j.list || [];
        if (!items.length) { list.innerHTML = '<div class="cv-empty">还没有模板</div>'; return; }
        list.innerHTML = items.map((t) => ''
          + '<div class="cv-proj" data-id="' + t.id + '">'
          +   '<div class="cv-proj-thumb">' + (t.thumb ? '<img src="' + t.thumb + '" alt="">' : '') + '</div>'
          +   '<div class="cv-proj-main"><b>' + CV.escapeHtml(t.name) + '</b><span>' + t.size.w + '×' + t.size.h + ' · ' + t.pageCount + ' 页 · ' + CV.escapeHtml(t.updatedAt || '') + '</span></div>'
          +   '<div class="cv-proj-ops">'
          +     '<button class="cv-btn is-primary" data-act="use" type="button">用这个模板</button>'
          +     '<button class="cv-btn" data-act="rename" type="button">改名</button>'
          +     '<button class="cv-btn is-danger" data-act="del" type="button">删除</button>'
          +   '</div>'
          + '</div>').join('');
        list.querySelectorAll('.cv-proj').forEach((row) => {
          const id = row.getAttribute('data-id');
          const name = row.querySelector('b').textContent;
          row.querySelector('[data-act="use"]').addEventListener('click', async () => {
            if (!await askConfirm({ title: '套用模板', message: '用模板「' + name + '」替换当前画布？', confirmText: '替换' })) return;
            CV.api('/template?id=' + encodeURIComponent(id)).then((r) => {
              const t = r.template;
              CV.state.size = t.size;
              CV.state.pages = t.pages;
              CV.state.active = 0;
              CV.applySizeToCanvas();
              CV.loadPage(CV.state.pages[0]);
              CV.renderPageBar();
              CV.state.dirty = true;
              CV.setDirty(true);
              mask.remove();
              CV.notify('已套用模板，记得保存');
            }).catch((e) => CV.notify(e.message));
          });
          row.querySelector('[data-act="rename"]').addEventListener('click', () => {
            const next = prompt('模板新名字', name);
            if (next == null) return;
            CV.api('/templates/rename', { method: 'POST', body: JSON.stringify({ id, name: next }) }).then(loadTpl).catch((e) => CV.notify(e.message));
          });
          row.querySelector('[data-act="del"]').addEventListener('click', async () => {
            if (!await askConfirm({ title: '删除模板', message: '删除模板「' + name + '」？', danger: true, confirmText: '删除' })) return;
            CV.api('/templates/delete', { method: 'POST', body: JSON.stringify({ id }) }).then(loadTpl).catch((e) => CV.notify(e.message));
          });
        });
      }).catch((e) => { list.innerHTML = '<div class="cv-empty">读取失败：' + CV.escapeHtml(e.message) + '</div>'; });
    }
    loadTpl();
  }

  /* ---------------------------- 二维码 / 贴纸 ---------------------------- */

  function addQrFlow() {
    const mask = OBJ.modal('插入二维码', ''
      + '<div class="cv-field-row"><label>内容</label><input id="cvQrText" type="text" placeholder="网址或一段文字"></div>'
      + '<div class="cv-field-row"><label>尺寸</label><input id="cvQrSize" type="number" min="64" max="1024" value="320"></div>',
    (m) => {
      const text = m.querySelector('#cvQrText').value.trim();
      if (!text) { CV.notify('先填写内容'); return false; }
      const size = Number(m.querySelector('#cvQrSize').value) || 320;
      CV.api('/qrcode', { method: 'POST', body: JSON.stringify({ text, size }) }).then((j) => {
        OBJ.addQr(j.dataUrl);
        CV.notify('二维码已插入');
      }).catch((e) => CV.notify('生成失败：' + e.message));
    }, '生成');
    setTimeout(() => { const el = mask.querySelector('#cvQrText'); if (el) el.focus(); }, 30);
  }

  function openStickers() {
    const list = ['⭐', '🔥', '✅', '❗', '💰', '📈', '📉', '🎯', '💡', '📌', '🏆', '🚀', '❤️', '👉', '👈', '💬', '🎉', '👍', '⚠️', '📊'];
    const mask = OBJ.modal('贴纸', '<div class="cv-stickers">' + list.map((s) => '<button type="button" class="cv-sticker" data-s="' + s + '">' + s + '</button>').join('') + '</div>', () => true, '关闭');
    mask.querySelectorAll('.cv-sticker').forEach((b) => {
      b.addEventListener('click', () => {
        OBJ.addSticker(b.dataset.s);
        mask.remove();
      });
    });
  }

  /* ---------------------------- 对外 ---------------------------- */

  window.CVProject = {
    init,
    openProject,
    blankProject,
    save,
    pickAssets,
    pickImages,
    addQrFlow,
    openStickers,
    openTemplates,
    openExport,
    renderPageDataUrl,
    exportProjectBackup,
    importProjectBackup,
    exportMultiSizes,
    openVersions,
    duplicateCurrentPage,
    openHelp,
  };

  function bindExtButtons() {
    const qr = $('cvAddQr');
    if (qr) qr.addEventListener('click', addQrFlow);
    const sticker = $('cvAddSticker');
    if (sticker) sticker.addEventListener('click', openStickers);
    const multi = $('cvMultiExport');
    if (multi) multi.addEventListener('click', exportMultiSizes);
    const backup = $('cvBackupBtn');
    if (backup) backup.addEventListener('click', exportProjectBackup);
    const help = $('cvHelpBtn');
    if (help) help.addEventListener('click', openHelp);
    const imp = $('cvImportBtn');
    if (imp) imp.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.cvjson,application/json';
      input.addEventListener('change', () => importProjectBackup(input.files && input.files[0]));
      input.click();
    });
    const snap = $('cvSnapBtn');
    if (snap) {
      snap.classList.toggle('on', CV.state.snap);
      snap.addEventListener('click', () => { snap.classList.toggle('on', CV.toggleSnap()); });
    }
    const grid = $('cvGridBtn');
    if (grid) {
      grid.classList.toggle('on', CV.state.grid);
      grid.addEventListener('click', () => { grid.classList.toggle('on', CV.toggleGrid()); });
    }
    bindAssetsPane();
  }

  function boot() {
    if (!$('view-canvas') || !$('cvCanvas')) return;
    if (window.__cvBooted) return;
    window.__cvBooted = true;
    init();
    bindExtButtons();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
