/* 全局图片素材库：四模块共用；浏览、筛选、改尺寸、裁切、AI 重绘、确认入库 */
(function () {
  'use strict';

  const root = document.getElementById('view-assets');
  if (!root) return;

  const $ = (sel, ctx = root) => ctx.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const state = {
    assets: [],
    products: [],
    styles: {},
    types: {},
    source: 'all',
    product: '',
    date: '',
    style: '',
    contentType: '',
    q: '',
    // 分页与回收站
    page: 0,
    pageSize: 60,
    total: 0,
    hasMore: false,
    trash: false,
    trashCount: 0,
    sel: new Set(),
    loading: false,
    current: null,
    mode: 'info',
    ai: { resultBlob: null, resultUrl: '', refs: [], busy: false },
    crop: null,
    edit: { draft: null, saved: false, busy: false, sel: -1, autoTried: false },
    resizeLock: true,
    classifying: new Set(),
  };

  async function api(path, options = {}) {
    const res = await fetch(path, Object.assign({
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    }, options));
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) { body = { error: text }; }
    if (!res.ok || (body && body.ok === false)) {
      throw new Error((body && body.error) || ('请求失败 HTTP ' + res.status));
    }
    return body;
  }

  function today() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('读取图片失败'));
      r.readAsDataURL(file);
    });
  }

  function blobToDataUrl(blob) {
    return fileToDataUrl(blob);
  }

  /* ---------- 列表 ---------- */
  function cardHtml(a) {
    const isGeneral = a.source === 'general';
    const checked = state.sel.has(a.id);
    const chips = (Array.isArray(a.styleLabels) ? a.styleLabels : (a.styleLabel ? [a.styleLabel] : []))
      .map((s) => '<span class="as-style-chip">' + esc(s) + '</span>').join('');
    const trashActs = state.trash
      ? '<div class="as-card-acts">'
        + '<button class="as-card-btn" data-act="restore" type="button">恢复</button>'
        + '<button class="as-card-btn is-danger" data-act="purge" type="button">彻底删除</button>'
        + '</div>'
      : '';
    return ''
      + '<div class="as-card' + (checked ? ' is-selected' : '') + (state.trash ? ' is-trash' : '') + '" data-id="' + esc(a.id) + '">'
      +   (state.trash ? '' : '<label class="as-pick" title="选择这张素材"><input type="checkbox"' + (checked ? ' checked' : '') + '><i></i></label>')
      +   '<div class="as-thumb">'
      +     '<span class="as-badge' + (isGeneral ? ' is-general' : '') + '">' + esc(a.sourceLabel) + '</span>'
      +     '<img src="' + esc(a.thumb || a.url) + '" alt="' + esc(a.product) + '" loading="lazy">'
      +   '</div>'
      +   '<div class="as-meta">'
      +     '<div class="as-name">' + esc(a.product || '未分类') + '</div>'
      +     '<div class="as-sub"><span>' + esc(a.date || '') + '</span><span>' + esc(a.originLabel) + '</span>'
      +       (a.width ? '<span>' + a.width + '×' + a.height + '</span>' : '')
      +       (a.moduleLabel ? '<span class="as-mod-chip">模块 · ' + esc(a.moduleLabel) + '</span>' : '')
      +       chips
      +       (a.contentTypeLabel ? '<span class="as-type-chip">' + esc(a.contentTypeLabel) + '</span>' : '') + '</div>'
      +   '</div>'
      +   trashActs
      + '</div>';
  }

  function buildQuery() {
    const params = new URLSearchParams();
    if (state.source && state.source !== 'all') params.set('source', state.source);
    if (state.product) params.set('product', state.product);
    if (state.date) params.set('date', state.date);
    if (state.style) params.set('style', state.style);
    if (state.contentType) params.set('contentType', state.contentType);
    if (state.q) params.set('q', state.q);
    if (state.trash) params.set('trash', '1');
    params.set('page', String(state.page));
    params.set('pageSize', String(state.pageSize));
    return params;
  }

  async function load(reset) {
    const fresh = reset !== false;
    if (state.loading) return;
    state.loading = true;
    if (fresh) {
      state.page = 0;
      state.assets = [];
      state.sel.clear();
    }
    let data;
    try {
      data = await api('/api/assets?' + buildQuery().toString());
    } catch (e) {
      state.loading = false;
      $('#asGrid').innerHTML = '';
      $('#asEmpty').style.display = 'block';
      $('#asEmpty').textContent = '素材库读取失败：' + e.message;
      return;
    }
    state.products = data.products || [];
    state.styles = data.styles || {};
    state.types = data.contentTypes || {};
    state.total = Number(data.total) || 0;
    state.hasMore = Boolean(data.hasMore);
    state.trashCount = Number(data.trashCount) || 0;
    const list = data.assets || [];
    state.assets = fresh ? list : state.assets.concat(list);
    renderGrid();
    renderProductOptions();
    renderStyles();
    renderTypes();
    renderBatchBar();
    updateTrashBtn();
    state.loading = false;
    window.dispatchEvent(new CustomEvent('assets:changed', { detail: { assets: state.assets } }));
  }

  function notice(msg) {
    if (window.UI && UI.toast) return UI.toast(msg);
    let box = document.getElementById('asNotice');
    if (!box) {
      box = document.createElement('div');
      box.id = 'asNotice';
      box.className = 'as-notice';
      document.body.appendChild(box);
    }
    box.textContent = msg;
    box.classList.add('on');
    clearTimeout(box._timer);
    box._timer = setTimeout(() => box.classList.remove('on'), 2200);
  }

  function askConfirm(msg, opts) {
    if (window.UI && UI.confirm) return UI.confirm(Object.assign({ message: msg }, opts || {}));
    return Promise.resolve(window.confirm(msg));
  }

  function renderStyles() {
    const box = $('#asStyles');
    if (!box) return;
    box.style.display = 'flex';
    const list = state.styles || {};
    box.innerHTML = '<span class="as-styles-label">样式</span>'
      + '<button type="button" data-style=""' + (state.style === '' ? ' class="on"' : '') + '>全部</button>'
      + Object.keys(list).map((k) => '<button type="button" data-style="' + esc(k) + '"'
        + (state.style === k ? ' class="on"' : '') + '>' + esc(list[k]) + '</button>').join('')
      + '<button type="button" class="as-styles-auto" id="asAutoClassify">自动识别未分类</button>';
  }

  function renderTypes() {
    const box = $('#asTypes');
    if (!box) return;
    box.style.display = 'flex';
    const list = state.types || {};
    box.innerHTML = '<span class="as-styles-label">类型</span>'
      + '<button type="button" data-ctype=""' + (state.contentType === '' ? ' class="on"' : '') + '>全部</button>'
      + Object.keys(list).map((k) => '<button type="button" data-ctype="' + esc(k) + '"'
        + (state.contentType === k ? ' class="on"' : '') + '>' + esc(list[k]) + '</button>').join('')
      + '<button type="button" class="as-styles-auto" id="asAutoType">自动识别未分类</button>';
  }

  function renderGrid() {
    const grid = $('#asGrid');
    grid.innerHTML = state.assets.map(cardHtml).join('');
    const empty = $('#asEmpty');
    empty.style.display = state.assets.length ? 'none' : 'block';
    if (!state.assets.length) {
      empty.textContent = state.trash
        ? '回收站是空的。删除的素材会先放这里，30 天内可以恢复。'
        : '还没有素材。导入底稿会自动出现在这里，也可以点右上角「上传素材」自己加。';
    }
    grid.querySelectorAll('.as-card').forEach((card) => {
      const id = card.getAttribute('data-id');
      const found = state.assets.find((a) => a.id === id);
      const pick = card.querySelector('.as-pick input');
      if (pick) {
        pick.addEventListener('click', (e) => e.stopPropagation());
        pick.addEventListener('change', () => {
          if (pick.checked) state.sel.add(id); else state.sel.delete(id);
          card.classList.toggle('is-selected', pick.checked);
          renderBatchBar();
        });
      }
      card.querySelectorAll('.as-card-btn').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const act = btn.getAttribute('data-act');
          try {
            if (act === 'restore') {
              await api('/api/assets/' + encodeURIComponent(id) + '/restore', { method: 'POST' });
              notice('已恢复到素材库');
            } else if (act === 'purge') {
              if (!await askConfirm('彻底删除后不可恢复，确定？', { danger: true, title: '彻底删除素材', confirmText: '彻底删除' })) return;
              await api('/api/assets/' + encodeURIComponent(id) + '?purge=1', { method: 'DELETE' });
              notice('已彻底删除');
            }
            await load();
          } catch (err) { alert(err.message); }
        });
      });
      card.addEventListener('click', (ev) => {
        if (ev.target.closest('.as-pick') || ev.target.closest('.as-card-btn')) return;
        if (found) openDetail(found);
      });
    });
  }

  /* ---------- 多选批量条 ---------- */

  function ensureBatchBar() {
    const pane = root.querySelector('.as-pane[data-pane="image"]');
    if (!pane || $('#asBatch')) return;
    const bar = document.createElement('div');
    bar.id = 'asBatch';
    bar.className = 'as-batch';
    bar.innerHTML = ''
      + '<span class="as-batch-count" id="asBatchCount">已选 0 张</span>'
      + '<input id="asBatchProduct" type="text" maxlength="30" placeholder="批量设置产品（留空不改）">'
      + '<input id="asBatchTags" type="text" maxlength="60" placeholder="批量加标签（逗号分隔）">'
      + '<select id="asBatchStyle"><option value="">样式：不改</option></select>'
      + '<select id="asBatchType"><option value="">类型：不改</option></select>'
      + '<button class="as-btn as-btn-primary" id="asBatchApply" type="button">应用到选中</button>'
      + '<button class="as-btn" id="asBatchDownload" type="button">打包下载</button>'
      + '<button class="as-btn as-btn-danger" id="asBatchDelete" type="button">移入回收站</button>'
      + '<button class="as-btn as-btn-ghost" id="asBatchClear" type="button">取消选择</button>';
    pane.appendChild(bar);
    bar.querySelector('#asBatchApply').addEventListener('click', applyBatch);
    bar.querySelector('#asBatchDownload').addEventListener('click', downloadBatch);
    bar.querySelector('#asBatchDelete').addEventListener('click', deleteBatch);
    bar.querySelector('#asBatchClear').addEventListener('click', () => {
      state.sel.clear();
      renderGrid();
      renderBatchBar();
    });
  }

  async function applyBatch() {
    const ids = Array.from(state.sel);
    if (!ids.length) return;
    const patch = {};
    const product = $('#asBatchProduct').value.trim();
    const tags = $('#asBatchTags').value.trim();
    const style = $('#asBatchStyle').value;
    const type = $('#asBatchType').value;
    if (product) patch.product = product;
    if (tags) patch.tags = tags;
    if (style) { patch.styles = [style]; patch.style = style; patch.styleSource = 'manual'; }
    if (type) { patch.contentType = type; patch.contentTypeSource = 'manual'; }
    if (!Object.keys(patch).length) { notice('先填一项要改的内容'); return; }
    try {
      const r = await api('/api/assets/batch', { method: 'POST', body: JSON.stringify({ action: 'update', ids, patch }) });
      notice('已更新 ' + r.updated + ' 张');
      $('#asBatchProduct').value = '';
      $('#asBatchTags').value = '';
      $('#asBatchStyle').value = '';
      $('#asBatchType').value = '';
      await load();
    } catch (e) { alert(e.message); }
  }

  async function downloadBatch() {
    const ids = Array.from(state.sel);
    if (!ids.length) return;
    try {
      const res = await fetch('/api/assets/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text.slice(0, 120));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = '素材-' + today() + '.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      notice('已打包 ' + ids.length + ' 张');
    } catch (e) { alert('打包下载失败：' + e.message); }
  }

  async function deleteBatch() {
    const ids = Array.from(state.sel);
    if (!ids.length) return;
    if (!await askConfirm('把选中的 ' + ids.length + ' 张移入回收站？30 天内可以恢复。', { title: '批量移入回收站', confirmText: '移入回收站' })) return;
    try {
      const r = await api('/api/assets/batch', { method: 'POST', body: JSON.stringify({ action: 'delete', ids }) });
      notice('已移入回收站 ' + r.affected + ' 张');
      await load();
    } catch (e) { alert(e.message); }
  }

  function renderBatchBar() {
    ensureBatchBar();
    const bar = $('#asBatch');
    if (!bar) return;
    const count = state.sel.size;
    bar.style.display = (!state.trash && count) ? 'flex' : 'none';
    const c = bar.querySelector('#asBatchCount');
    if (c) c.textContent = '已选 ' + count + ' 张';
    const s = bar.querySelector('#asBatchStyle');
    if (s && s.options.length <= 1) {
      Object.keys(state.styles || {}).forEach((k) => {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = '样式：' + state.styles[k];
        s.appendChild(o);
      });
    }
    const t = bar.querySelector('#asBatchType');
    if (t && t.options.length <= 1) {
      Object.keys(state.types || {}).forEach((k) => {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = '类型：' + state.types[k];
        t.appendChild(o);
      });
    }
  }

  function updateTrashBtn() {
    const btn = $('#asTrash');
    if (!btn) return;
    btn.classList.toggle('on', state.trash);
    btn.textContent = state.trash
      ? '返回素材库'
      : ('回收站' + (state.trashCount ? '（' + state.trashCount + '）' : ''));
  }

  /* ---------- 无限滚动 ---------- */

  function setupInfiniteScroll() {
    if ($('#asSentinel')) return;
    const grid = $('#asGrid');
    if (!grid || !grid.parentNode) return;
    const sentinel = document.createElement('div');
    sentinel.id = 'asSentinel';
    grid.parentNode.insertBefore(sentinel, grid.nextSibling);
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((x) => x.isIntersecting)) return;
      if (!state.hasMore || state.loading) return;
      state.page += 1;
      load(false);
    }, { rootMargin: '360px' });
    io.observe(sentinel);
  }

  /* ---------- 拖拽 / 粘贴上传 ---------- */

  function isAssetsViewVisible() {
    const view = document.getElementById('view-assets');
    return Boolean(view && !view.hidden && view.offsetParent !== null);
  }

  async function uploadFiles(files) {
    const imgs = Array.from(files || []).filter((f) => /^image\//i.test(f.type || '')
      || /\.(png|jpe?g|gif|bmp|webp)$/i.test(f.name || ''));
    if (!imgs.length) { notice('只支持 PNG / JPG / GIF / BMP / WebP'); return; }
    try {
      const saved = await AssetBridge.confirmFiles(imgs, {
        source: 'general',
        origin: 'manual',
        product: '未分类',
        date: today(),
        position: '手动上传',
      });
      if (saved && saved.length) {
        notice('已入库 ' + saved.length + ' 张');
        await load();
      }
    } catch (e) { alert('上传失败：' + e.message); }
  }

  function bindExtras() {
    ensureBatchBar();
    setupInfiniteScroll();
    const trashBtn = $('#asTrash');
    if (trashBtn && !trashBtn.dataset.bound) {
      trashBtn.dataset.bound = '1';
      trashBtn.addEventListener('click', () => {
        state.trash = !state.trash;
        state.sel.clear();
        load();
      });
    }
    const pane = root.querySelector('.as-pane[data-pane="image"]');
    if (pane && !pane.dataset.dropBound) {
      pane.dataset.dropBound = '1';
      ['dragenter', 'dragover'].forEach((name) => {
        pane.addEventListener(name, (e) => {
          const types = e.dataTransfer && e.dataTransfer.types;
          const hasFiles = types && Array.from(types).indexOf('Files') >= 0;
          if (!hasFiles) return;
          e.preventDefault();
          pane.classList.add('is-drop');
        });
      });
      ['dragleave', 'drop'].forEach((name) => {
        pane.addEventListener(name, () => pane.classList.remove('is-drop'));
      });
      pane.addEventListener('drop', (e) => {
        if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
        e.preventDefault();
        uploadFiles(e.dataTransfer.files);
      });
      document.addEventListener('paste', (e) => {
        if (!isAssetsViewVisible()) return;
        const files = e.clipboardData && e.clipboardData.files;
        if (!files || !files.length) return;
        e.preventDefault();
        uploadFiles(files);
      });
    }
  }

  function renderProductOptions() {
    const sel = $('#asProduct');
    if (!sel) return;
    const cur = state.product;
    sel.innerHTML = '<option value="">全部产品</option>' + state.products
      .map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join('');
    sel.value = state.products.includes(cur) ? cur : '';
  }

  function bindToolbar() {
    $('#asTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-source]');
      if (!btn) return;
      $('#asTabs').querySelectorAll('button').forEach((b) => b.classList.remove('on'));
      btn.classList.add('on');
      state.source = btn.getAttribute('data-source');
      state.style = '';
      state.contentType = '';
      load();
    });
    $('#asProduct').addEventListener('change', (e) => { state.product = e.target.value; load(); });
    $('#asDate').addEventListener('change', (e) => { state.date = e.target.value; load(); });
    let timer = null;
    $('#asSearch').addEventListener('input', (e) => {
      state.q = e.target.value.trim();
      clearTimeout(timer);
      timer = setTimeout(load, 240);
    });
    $('#asRefresh').addEventListener('click', load);
    $('#asStyles').addEventListener('click', (e) => {
      const auto = e.target.closest('#asAutoClassify');
      if (auto) { autoClassifyUncategorized('style', auto); return; }
      const btn = e.target.closest('button[data-style]');
      if (!btn) return;
      state.style = btn.getAttribute('data-style');
      renderStyles();
      load();
    });
    $('#asTypes').addEventListener('click', (e) => {
      const auto = e.target.closest('#asAutoType');
      if (auto) { autoClassifyUncategorized('contentType', auto); return; }
      const btn = e.target.closest('button[data-ctype]');
      if (!btn) return;
      state.contentType = btn.getAttribute('data-ctype');
      renderTypes();
      load();
    });

    const fileInput = $('#asUploadFile');
    $('#asUploadBtn').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const files = Array.from(fileInput.files || []);
      fileInput.value = '';
      if (!files.length) return;
      const saved = await AssetBridge.confirmFiles(files, {
        source: 'general',
        origin: 'manual',
        product: '未分类',
        date: today(),
        position: '手动上传',
      });
      if (saved && saved.length) load();
    });
  }

  /* ---------- 详情弹窗 ---------- */
  let modal = null;

  function ensureModal() {
    if (modal) return modal;
    const mask = document.createElement('div');
    mask.className = 'as-modal-mask';
    mask.style.display = 'none';
    mask.innerHTML = ''
      + '<div class="as-modal">'
      +   '<div class="as-modal-head">'
      +     '<div class="as-title"><span id="asTitleName">素材</span><small id="asTitleSub"></small></div>'
      +     '<button class="as-close" type="button" id="asClose">×</button>'
      +   '</div>'
      +   '<div class="as-modal-body">'
      +     '<div class="as-stage"><div class="as-stage-inner" id="asStageInner"><img id="asBigImg" alt="素材预览"></div></div>'
      +     '<div class="as-side">'
      +       '<div class="as-tabs2" id="asModeTabs">'
      +         '<button data-mode="info" class="on">信息</button>'
      +         '<button data-mode="crop">裁切</button>'
      +         '<button data-mode="ai">AI 修改</button>'
      +         '<button data-mode="edit">转为可编辑</button>'
      +       '</div>'
      +       '<div id="asPanel"></div>'
      +     '</div>'
      +   '</div>'
      + '</div>';
    document.body.appendChild(mask);
    mask.addEventListener('click', (e) => { if (e.target === mask) closeModal(); });
    mask.querySelector('#asClose').addEventListener('click', closeModal);
    mask.querySelector('#asModeTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.mode = btn.getAttribute('data-mode');
      renderMode();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mask.style.display !== 'none') closeModal();
    });
    modal = { mask, panel: mask.querySelector('#asPanel'), stage: mask.querySelector('#asStageInner') };
    return modal;
  }

  async function openDetail(asset) {
    // 列表里是轻量字段（不含 editable 画布与引用），打开详情时再取完整记录
    let full = asset;
    try {
      const r = await api('/api/assets/item?id=' + encodeURIComponent(asset.id));
      if (r && r.asset) full = r.asset;
    } catch (e) { /* 离线时退回列表记录 */ }
    state.current = full;
    state.mode = 'info';
    state.ai = { resultBlob: null, resultUrl: '', refs: [], busy: false };
    state.crop = null;
    state.edit = { draft: null, saved: false, busy: false, sel: -1, autoTried: false };
    const m = ensureModal();
    m.mask.style.display = 'flex';
    m.mask.querySelector('#asTitleName').textContent = full.product || '未分类';
    m.mask.querySelector('#asTitleSub').textContent = [full.sourceLabel, full.moduleLabel ? ('模块 · ' + full.moduleLabel) : '', full.originLabel, full.date, full.width + '×' + full.height].filter(Boolean).join(' · ');
    renderMode();
  }

  function closeModal() {
    if (!modal) return;
    modal.mask.style.display = 'none';
    if (state.ai.resultUrl) URL.revokeObjectURL(state.ai.resultUrl);
    state.ai = { resultBlob: null, resultUrl: '', refs: [], busy: false };
    state.crop = null;
    if (state.edit && state.edit.draft) disposeCanvas(state.edit.draft);
    state.edit = { draft: null, saved: false, busy: false, sel: -1, autoTried: false };
  }

  function renderMode() {
    const m = ensureModal();
    const a = state.current;
    if (!a) return;
    m.mask.querySelectorAll('#asModeTabs button').forEach((b) => {
      b.classList.toggle('on', b.getAttribute('data-mode') === state.mode);
    });
    // 舞台复位（先释放上一轮画布内的实时图表实例，避免内存泄漏）
    if (state.edit && state.edit.draft) disposeCanvas(state.edit.draft);
    m.stage.style.width = '';
    m.stage.style.height = '';
    m.stage.innerHTML = '<img id="asBigImg" alt="素材预览">';
    const img = m.stage.querySelector('img');
    img.src = a.url;

    if (state.mode === 'info') return renderInfo(m.panel, a, img);
    if (state.mode === 'crop') return renderCrop(m.panel, a, img, m.stage);
    if (state.mode === 'ai') return renderAI(m.panel, a, img, m.stage);
    if (state.mode === 'edit') return renderEditable(m.panel, a, img, m.stage);
  }

  function renderInfo(panel, a, img) {
    panel.innerHTML = ''
      + '<div class="as-field"><label>产品</label><input id="asMetaProduct" type="text" value="' + esc(a.product) + '"></div>'
      + '<div class="as-field"><label>日期</label><input id="asMetaDate" type="date" value="' + esc(a.date) + '"></div>'
      + '<div class="as-field"><label>来源模块</label><select id="asMetaSource">'
      +   ['general', 'chiying', 'firstbuy', 'jielan', 'yidong'].map((k) => {
        const labels = { general: '通用', chiying: '留存', firstbuy: '首购', jielan: '拦截', yidong: '异动' };
        return '<option value="' + k + '"' + (a.source === k ? ' selected' : '') + '>' + labels[k] + '</option>';
      }).join('')
      + '</select></div>'
      + '<div class="as-field"><label>来源位置</label><input id="asMetaPosition" type="text" value="' + esc(a.position) + '"></div>'
      + '<div class="as-field"><label>图片样式（可多选）</label><div class="as-style-picks" id="asMetaStyle">'
      +   Object.keys(state.styles || {}).map((k) => {
        const cur = Array.isArray(a.styles) && a.styles.length ? a.styles : (a.style ? [a.style] : []);
        return '<label class="as-check"><input type="checkbox" value="' + esc(k) + '"' + (cur.includes(k) ? ' checked' : '') + '> ' + esc(state.styles[k]) + '</label>';
      }).join('')
      + '</div></div>'
      + '<div class="as-field"><label>内容类型</label><select id="asMetaType">'
      +   '<option value="">未分类</option>'
      +   Object.keys(state.types || {}).map((k) => '<option value="' + esc(k) + '"' + (a.contentType === k ? ' selected' : '') + '>' + esc(state.types[k]) + '</option>').join('')
      + '</select></div>'
      + '<div class="as-hintline">样式：' + (a.styleSource === 'ai' ? 'AI 自动识别' : a.styleSource === 'rule' ? '本地规则自动识别' : a.styleSource === 'manual' ? '手动设置' : '未识别')
      +   '；类型：' + (a.contentTypeSource === 'ai' ? 'AI 自动识别' : a.contentTypeSource === 'rule' ? '本地规则自动识别' : a.contentTypeSource === 'manual' ? '手动设置' : '未识别') + '</div>'
      + '<div class="as-field"><label>标签（逗号分隔）</label><input id="asMetaTags" type="text" value="' + esc((a.tags || []).join('，')) + '"></div>'
      + '<div class="as-field"><label>原始尺寸</label><div class="as-kv"><b>像素</b><span>' + (a.width || '?') + ' × ' + (a.height || '?') + '</span><b>体积</b><span>' + Math.round((a.bytes || 0) / 1024) + ' KB</span><b>格式</b><span>' + esc(String(a.ext || '').toUpperCase()) + '</span><b>入库</b><span>' + esc(a.addedAt || '') + '</span></div></div>'
      + (a.inTrash
        ? '<div class="as-hintline">这张素材在回收站，30 天内可以恢复；到期会自动清理。</div>'
          + '<div class="as-actions">'
          +   '<button class="as-btn as-btn-primary" id="asRestore" type="button">恢复到素材库</button>'
          +   '<button class="as-btn as-btn-ghost" id="asDownload" type="button">下载原图</button>'
          +   '<button class="as-btn as-btn-danger" id="asPurge" type="button">彻底删除</button>'
          + '</div>'
        : '<div class="as-actions">'
          +   '<button class="as-btn as-btn-primary" id="asSaveMeta" type="button">保存信息</button>'
          +   '<button class="as-btn as-btn-primary" id="asMakeEditable" type="button">一键变为可编辑</button>'
          +   '<button class="as-btn as-btn-ghost" id="asReclassify" type="button">重新识别样式与类型</button>'
          +   '<button class="as-btn as-btn-ghost" id="asDownload" type="button">下载原图</button>'
          +   '<button class="as-btn as-btn-danger" id="asDelete" type="button">移入回收站</button>'
          + '</div>');

    // 回收站里的素材只提供恢复 / 彻底删除 / 下载
    const restoreBtn = panel.querySelector('#asRestore');
    if (restoreBtn) {
      restoreBtn.addEventListener('click', async () => {
        try {
          await api('/api/assets/' + encodeURIComponent(a.id) + '/restore', { method: 'POST' });
          closeModal();
          notice('已恢复到素材库');
          await load();
        } catch (e) { alert(e.message); }
      });
      panel.querySelector('#asDownload').addEventListener('click', () => downloadAsset(a));
      panel.querySelector('#asPurge').addEventListener('click', async () => {
        if (!await askConfirm('彻底删除后不可恢复，确定？', { danger: true, title: '彻底删除素材', confirmText: '彻底删除' })) return;
        try {
          await api('/api/assets/' + encodeURIComponent(a.id) + '?purge=1', { method: 'DELETE' });
          closeModal();
          notice('已彻底删除');
          await load();
        } catch (e) { alert(e.message); }
      });
      return;
    }

    panel.querySelector('#asMakeEditable').addEventListener('click', () => {
      state.mode = 'edit';
      renderMode();
    });
    panel.querySelector('#asDownload').addEventListener('click', () => downloadAsset(a));
    panel.querySelector('#asReclassify').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '识别中…';
      try {
        const r = await detectMeta(a);
        const saved = await api('/api/assets/' + encodeURIComponent(a.id), { method: 'PATCH', body: JSON.stringify(r) });
        state.current = saved.asset;
        await load();
        openDetail(saved.asset);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = '重新识别样式与类型';
        alert(err.message);
      }
    });
    panel.querySelector('#asSaveMeta').addEventListener('click', async () => {
      try {
        const styles = Array.from(panel.querySelectorAll('#asMetaStyle input:checked')).map((el) => el.value);
        const contentType = panel.querySelector('#asMetaType').value;
        const prevStyles = Array.isArray(a.styles) && a.styles.length ? a.styles : (a.style ? [a.style] : []);
        const patch = {
          product: panel.querySelector('#asMetaProduct').value.trim(),
          date: panel.querySelector('#asMetaDate').value,
          source: panel.querySelector('#asMetaSource').value,
          position: panel.querySelector('#asMetaPosition').value.trim(),
          styles,
          style: styles[0] || '',
          contentType,
          tags: panel.querySelector('#asMetaTags').value,
        };
        if (styles.join(',') !== prevStyles.join(',')) patch.styleSource = 'manual';
        if (contentType !== a.contentType) patch.contentTypeSource = 'manual';
        const r = await api('/api/assets/' + encodeURIComponent(a.id), { method: 'PATCH', body: JSON.stringify(patch) });
        state.current = r.asset;
        ensureModal().mask.querySelector('#asTitleName').textContent = r.asset.product;
        ensureModal().mask.querySelector('#asTitleSub').textContent = [r.asset.sourceLabel, r.asset.moduleLabel ? ('模块 · ' + r.asset.moduleLabel) : '', r.asset.originLabel, r.asset.date, r.asset.width + '×' + r.asset.height].filter(Boolean).join(' · ');
        await load();
      } catch (e) { alert(e.message); }
    });
    panel.querySelector('#asDelete').addEventListener('click', async () => {
      try {
        // 先查引用：被长图画布 / 模板用着时提醒用户，删除会缺图
        let refs = [];
        try {
          const r = await api('/api/assets/refs?id=' + encodeURIComponent(a.id));
          refs = (r && r.refs) || [];
        } catch (e) { refs = []; }
        let msg = '把这张素材移入回收站？30 天内可以恢复。';
        if (refs.length) {
          msg = '这张素材正在被 ' + refs.map((x) => x.kind + '「' + (x.name || '') + '」×' + x.count).join('、')
            + ' 使用，删除后这些位置会缺图。仍要移入回收站？';
        }
        if (!await askConfirm(msg, { title: '移入回收站', confirmText: '移入回收站' })) return;
        await api('/api/assets/' + encodeURIComponent(a.id), { method: 'DELETE' });
        closeModal();
        notice('已移入回收站');
        await load();
      } catch (e) { alert(e.message); }
    });
  }

  function downloadAsset(a) {
    const link = document.createElement('a');
    link.href = a.url;
    link.download = (a.product || '素材') + '-' + a.id + '.' + (a.ext || 'png');
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  /* ---------- 裁切 ---------- */
  function renderCrop(panel, a, img, stage) {
    const natW = a.width || img.naturalWidth || 1;
    const natH = a.height || img.naturalHeight || 1;

    panel.innerHTML = ''
      + '<div class="as-row">'
      +   '<div class="as-field"><label>宽 px</label><input id="asCropW" type="number" min="1" step="1" value="' + natW + '"></div>'
      +   '<div class="as-field"><label>高 px</label><input id="asCropH" type="number" min="1" step="1" value="' + natH + '"></div>'
      + '</div>'
      + '<div class="as-hintline">先输入想要的宽高（像素）再点「确认」，图片上就会出现对应大小的裁切框。默认等于原图尺寸，即 1:1 无损裁切，最清晰。</div>'
      + '<div class="as-actions"><button class="as-btn as-btn-primary" id="asCropConfirmSize" type="button">确认</button></div>'
      + '<div id="asCropFramePanel" style="display:none">'
      +   '<div class="as-hintline">拖动框可移动位置；拖四角可拉伸大小（宽高比锁定为输入的宽高）。</div>'
      +   '<div class="as-kv"><b>选区</b><span id="asCropRegion">-</span><b>输出</b><span id="asCropOut">-</span><b>清晰度</b><span id="asCropQuality">-</span></div>'
      +   '<div class="as-actions">'
      +     '<button class="as-btn as-btn-primary" id="asDoCropDownload" type="button">裁切并下载</button>'
      +     '<button class="as-btn as-btn-ghost" id="asDoCropSave" type="button">裁切并存入素材库</button>'
      +     '<button class="as-btn as-btn-ghost" id="asCropReset" type="button">重新输入尺寸</button>'
      +   '</div>'
      + '</div>'
      + '<div class="as-status" id="asCropStatus"></div>';

    const status = panel.querySelector('#asCropStatus');
    const cropWEl = panel.querySelector('#asCropW');
    const cropHEl = panel.querySelector('#asCropH');
    const confirmBtn = panel.querySelector('#asCropConfirmSize');
    const framePanel = panel.querySelector('#asCropFramePanel');
    const regionEl = panel.querySelector('#asCropRegion');
    const outEl = panel.querySelector('#asCropOut');
    const qualityEl = panel.querySelector('#asCropQuality');

    let targetW = natW;
    let targetH = natH;
    let box = null;

    const paintBox = () => {
      if (!box) return;
      const c = state.crop;
      box.style.left = (c.x * 100) + '%';
      box.style.top = (c.y * 100) + '%';
      box.style.width = (c.w * 100) + '%';
      box.style.height = (c.h * 100) + '%';
    };

    const updateReadout = () => {
      if (!box) return;
      const c = state.crop;
      const rw = Math.max(1, Math.round(c.w * natW));
      const rh = Math.max(1, Math.round(c.h * natH));
      regionEl.textContent = rw + ' × ' + rh + ' px';
      outEl.textContent = targetW + ' × ' + targetH + ' px';
      const scale = targetW / rw;
      let q = '1:1 无损';
      if (scale < 0.98) q = '缩小 ' + Math.round(scale * 100) + '%，依然清晰';
      else if (scale > 1.02) q = '放大 ' + scale.toFixed(1) + '×，可能变糊';
      qualityEl.textContent = q;
      qualityEl.style.color = scale > 1.02 ? '#c0392b' : '#1f8a4c';
    };

    const buildFrame = () => {
      targetW = Math.max(1, Math.round(Number(cropWEl.value) || 0)) || natW;
      targetH = Math.max(1, Math.round(Number(cropHEl.value) || 0)) || natH;
      const r = targetW / targetH;
      let fw = Math.min(1, targetW / natW);
      let fh = fw * (natW / natH) / r;
      if (fh > 1) { fh = 1; fw = fh * r * (natH / natW); }
      fw = Math.min(1, fw); fh = Math.min(1, fh);
      state.crop = { x: (1 - fw) / 2, y: (1 - fh) / 2, w: fw, h: fh, ratio: r };

      const old = stage.querySelector('.as-crop-box');
      if (old) old.remove();
      box = document.createElement('div');
      box.className = 'as-crop-box';
      box.innerHTML = '<span class="as-handle nw" data-h="nw"></span><span class="as-handle ne" data-h="ne"></span>'
        + '<span class="as-handle sw" data-h="sw"></span><span class="as-handle se" data-h="se"></span>';
      stage.appendChild(box);
      paintBox();
      bindCropDrag(box, stage, () => { paintBox(); updateReadout(); });
      framePanel.style.display = 'block';
      confirmBtn.disabled = true;
      updateReadout();
    };

    confirmBtn.addEventListener('click', buildFrame);

    panel.querySelector('#asCropReset').addEventListener('click', () => {
      if (box) { box.remove(); box = null; }
      state.crop = null;
      framePanel.style.display = 'none';
      confirmBtn.disabled = false;
    });

    const doCrop = async () => {
      const c = state.crop;
      if (!c) throw new Error('请先输入宽高并确认');
      const source = await loadImage(a.url);
      const nw = source.naturalWidth || natW;
      const nh = source.naturalHeight || natH;
      const sx = Math.max(0, Math.round(c.x * nw));
      const sy = Math.max(0, Math.round(c.y * nh));
      const sw = Math.min(nw - sx, Math.max(1, Math.round(c.w * nw)));
      const sh = Math.min(nh - sy, Math.max(1, Math.round(c.h * nh)));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetW, targetH);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      return { blob, sw, sh };
    };

    panel.querySelector('#asDoCropDownload').addEventListener('click', async () => {
      status.textContent = '正在裁切…';
      status.className = 'as-status';
      try {
        const { blob, sw, sh } = await doCrop();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = (a.product || '素材') + '-裁切-' + targetW + '×' + targetH + '.png';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        status.textContent = '已下载 ' + targetW + '×' + targetH + '（选区 ' + sw + '×' + sh + '）';
        status.className = 'as-status';
      } catch (e) {
        status.textContent = e.message;
        status.className = 'as-status error';
      }
    });

    panel.querySelector('#asDoCropSave').addEventListener('click', async () => {
      status.textContent = '正在裁切…';
      status.className = 'as-status';
      try {
        const { blob } = await doCrop();
        const saved = await saveBlobWithConfirm(blob, {
          source: a.source, origin: 'crop', product: a.product, date: today(),
          position: (a.position || '素材') + ' · 裁切 ' + targetW + '×' + targetH,
          tags: a.tags,
        }, '裁切 ' + targetW + '×' + targetH);
        if (!saved) { status.textContent = ''; return; }
        await load();
        openDetail(saved);
      } catch (e) {
        status.textContent = e.message;
        status.className = 'as-status error';
      }
    });
  }

  function bindCropDrag(box, stage, paint) {
    const img = stage.querySelector('img');
    let drag = null;

    const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

    const onMove = (e) => {
      if (!drag) return;
      e.preventDefault();
      const rect = img.getBoundingClientRect();
      const dx = (e.clientX - drag.startX) / rect.width;
      const dy = (e.clientY - drag.startY) / rect.height;
      const c = state.crop;
      if (drag.mode === 'move') {
        c.x = clamp(drag.x + dx, 0, 1 - c.w);
        c.y = clamp(drag.y + dy, 0, 1 - c.h);
      } else {
        const h = drag.h;
        const x2 = drag.x + drag.w;
        const y2 = drag.y + drag.hh;
        let nx = c.x, ny = c.y, nw = c.w, nh = c.h;
        if (h === 'se') { nw = clamp(drag.w + dx, 0.05, 1 - drag.x); nh = clamp(drag.hh + dy, 0.05, 1 - drag.y); }
        if (h === 'sw') { nx = clamp(drag.x + dx, 0, x2 - 0.05); nw = x2 - nx; nh = clamp(drag.hh + dy, 0.05, 1 - drag.y); }
        if (h === 'ne') { ny = clamp(drag.y + dy, 0, y2 - 0.05); nh = y2 - ny; nw = clamp(drag.w + dx, 0.05, 1 - drag.x); }
        if (h === 'nw') {
          nx = clamp(drag.x + dx, 0, x2 - 0.05);
          ny = clamp(drag.y + dy, 0, y2 - 0.05);
          nw = x2 - nx; nh = y2 - ny;
        }
        if (c.ratio) {
          const frac = c.ratio * (state.current.height / state.current.width);
          nh = nw / frac;
          if (ny + nh > 1) { nh = 1 - ny; nw = nh * frac; }
          if (h === 'nw' || h === 'sw') nx = x2 - nw;
          if (h === 'nw' || h === 'ne') ny = y2 - nh;
        }
        c.x = clamp(nx, 0, 1); c.y = clamp(ny, 0, 1);
        c.w = clamp(nw, 0.05, 1 - c.x); c.h = clamp(nh, 0.05, 1 - c.y);
      }
      paint();
    };
    const onUp = () => {
      drag = null;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
    };
    box.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.as-handle');
      drag = {
        mode: handle ? 'resize' : 'move',
        h: handle ? handle.getAttribute('data-h') : '',
        startX: e.clientX, startY: e.clientY,
        x: state.crop.x, y: state.crop.y, w: state.crop.w, hh: state.crop.h,
      };
      drag.h = drag.h || '';
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  }

  /* ---------- AI 重绘 ---------- */
  function renderAI(panel, a, img, stage) {
    const cfg = window.Api && window.Api.getConfig ? window.Api.getConfig() : { imageModel: '', baseUrl: '', apiKey: '' };
    // 模型列表沿用工作台顶栏「AI 配置」里动态拉取的结果，不在代码里写死
    const sourceSelect = document.getElementById('ai-image-model');
    const fromSettings = sourceSelect ? Array.from(sourceSelect.options).map((o) => o.value).filter(Boolean) : [];
    const models = fromSettings.length ? fromSettings : (cfg.imageModel ? [cfg.imageModel] : []);
    const current = models.includes(cfg.imageModel) ? cfg.imageModel : (models[0] || '');

    panel.innerHTML = ''
      + '<div class="as-field"><label>提示词</label><textarea id="asPrompt" placeholder="描述你想怎么改这张图，例如：把背景换成浅蓝渐变，保留主体，改为扁平插画风格"></textarea></div>'
      + '<div class="as-field"><label>参考图</label>'
      +   '<label class="as-check"><input id="asUseCurrent" type="checkbox" checked> 使用当前素材作为参考图</label>'
      +   '<div style="height:8px"></div>'
      +   '<label class="file-pick"><input id="asRefFiles" type="file" accept="image/*" multiple>'
      +     '<span class="file-pick-btn">选择参考图</span>'
      +     '<span class="file-pick-name" id="asRefName">未选择文件</span></label>'
      + '</div>'
      + '<div class="as-row">'
      +   '<div class="as-field"><label>尺寸</label><select id="asSize">'
      +     ['1:1', '16:9', '9:16', '4:3', '3:4'].map((s) => '<option value="' + s + '"' + (s === '1:1' ? ' selected' : '') + '>' + s + '</option>').join('')
      +   '</select></div>'
      +   '<div class="as-field"><label>分辨率</label><select id="asResolution">'
      +     '<option value="1k">1K</option><option value="2k" selected>2K</option><option value="4k">4K</option>'
      +   '</select></div>'
      + '</div>'
      + '<div class="as-row">'
      +   '<div class="as-field"><label>模型（复用工作台 AI 配置）</label><select id="asModel">'
      +     models.map((m) => '<option value="' + m + '"' + (m === current ? ' selected' : '') + '>' + m + '</option>').join('')
      +   '</select></div>'
      +   '<div class="as-field"><label>画质</label><select id="asQuality">'
      +     '<option value="high" selected>高</option><option value="medium">中</option><option value="low">低</option>'
      +   '</select></div>'
      + '</div>'
      + '<div class="as-field"><label class="as-check"><input id="asTransparent" type="checkbox"> 透明底（PNG）</label></div>'
      + '<div class="as-hintline">AI 接口复用工作台顶栏「AI 配置」中的 Base URL 与 Key。</div>'
      + '<div class="as-actions">'
      +   '<button class="as-btn as-btn-primary" id="asRunAI" type="button">生成</button>'
      + '</div>'
      + '<div class="as-status" id="asAiStatus"></div>'
      + '<div class="as-result" id="asAiResult">'
      +   '<img id="asAiImg" alt="AI 结果">'
      +   '<div class="as-actions"><button class="as-btn as-btn-primary" id="asSaveAI" type="button">存入素材库</button></div>'
      + '</div>';

    const status = panel.querySelector('#asAiStatus');
    const resultWrap = panel.querySelector('#asAiResult');
    const resultImg = panel.querySelector('#asAiImg');

    if (state.ai.resultUrl) {
      resultWrap.style.display = 'block';
      resultImg.src = state.ai.resultUrl;
    }

    const refInput = panel.querySelector('#asRefFiles');
    const refName = panel.querySelector('#asRefName');
    if (refInput && refName) {
      refInput.addEventListener('change', () => {
        const files = Array.from(refInput.files || []);
        refName.textContent = files.length
          ? (files.length === 1 ? files[0].name : '已选 ' + files.length + ' 张')
          : '未选择文件';
        refName.classList.toggle('is-set', files.length > 0);
      });
    }

    panel.querySelector('#asRunAI').addEventListener('click', async () => {
      if (state.ai.busy) return;
      const prompt = panel.querySelector('#asPrompt').value.trim();
      if (!prompt) { status.textContent = '请先写提示词'; status.className = 'as-status error'; return; }
      if (!window.Api) { status.textContent = 'AI 组件未加载，请刷新页面'; status.className = 'as-status error'; return; }
      const apiCfg = window.Api.getConfig();
      if (!apiCfg.apiKey) {
        status.textContent = '还没有 API Key：请先在顶栏「AI 配置」里填写 Base URL 和 Key';
        status.className = 'as-status error';
        return;
      }
      if (!models.length) {
        status.textContent = '还没有可选模型：请到顶栏「AI 配置」刷新图像模型后重试';
        status.className = 'as-status error';
        return;
      }
      state.ai.busy = true;
      const btn = panel.querySelector('#asRunAI');
      btn.disabled = true;
      status.className = 'as-status';
      status.textContent = '准备生成…';
      try {
        window.Api.saveConfig({ imageModel: panel.querySelector('#asModel').value });
        const extra = Array.from(panel.querySelector('#asRefFiles').files || []);
        const refs = [];
        if (panel.querySelector('#asUseCurrent').checked) {
          const res = await fetch(a.url);
          refs.push(new File([await res.blob()], 'current.' + (a.ext || 'png'), { type: 'image/' + (a.ext === 'jpg' ? 'jpeg' : a.ext || 'png') }));
        }
        extra.forEach((f, i) => refs.push(new File([f], f.name || ('ref-' + i + '.png'), { type: f.type || 'image/png' })));

        const opts = {
          prompt,
          size: panel.querySelector('#asSize').value,
          resolution: panel.querySelector('#asResolution').value,
          quality: panel.querySelector('#asQuality').value,
          transparent: panel.querySelector('#asTransparent').checked,
          onProgress: (t) => { status.textContent = t; },
        };
        const r = refs.length
          ? await window.Api.edit(Object.assign({}, opts, { images: refs }))
          : await window.Api.generate(opts);
        if (state.ai.resultUrl) URL.revokeObjectURL(state.ai.resultUrl);
        state.ai.resultBlob = r.imageBlob;
        state.ai.resultUrl = URL.createObjectURL(r.imageBlob);
        resultWrap.style.display = 'block';
        resultImg.src = state.ai.resultUrl;
        status.textContent = '生成完成，可存入素材库';
      } catch (e) {
        status.textContent = e.message || String(e);
        status.className = 'as-status error';
      } finally {
        state.ai.busy = false;
        btn.disabled = false;
      }
    });

    panel.querySelector('#asSaveAI').addEventListener('click', async () => {
      if (!state.ai.resultBlob) { status.textContent = '还没有生成结果'; status.className = 'as-status error'; return; }
      try {
        status.textContent = '正在保存…';
        status.className = 'as-status';
        const blob = state.ai.resultBlob;
        const saved = await saveBlobWithConfirm(blob, {
          source: 'general', origin: 'ai', product: a.product, date: today(),
          position: (a.position || '素材') + ' · AI 重绘',
          tags: a.tags,
        }, 'AI 重绘');
        if (!saved) { status.textContent = ''; status.className = 'as-status'; return; }
        status.textContent = '已存入素材库';
        await load();
        openDetail(saved);
      } catch (e) {
        status.textContent = e.message;
        status.className = 'as-status error';
      }
    });
  }

  /* ---------- 一键变为可编辑 ---------- */
  const COMP_TYPES = [
    ['bar', '柱状图'], ['line', '折线图'], ['area', '面积图'],
    ['hbar', '条形图'], ['pie', '饼图'], ['doughnut', '环形图'],
  ];
  const PALETTE_OPTS = [
    ['vivid', '明快'], ['blue', '企业蓝'], ['fresh', '清新'], ['warm', '暖色'], ['ink', '墨色'],
  ];
  const LEGEND_POS_OPTS = [['top', '顶部'], ['bottom', '底部'], ['left', '左侧'], ['right', '右侧']];
  const CHART_STYLE_MAP = { bar: 'bar', line: 'line', pie: 'pie' };
  let editTokenSeq = 0;
  let editShowRef = false;
  let blockSeq = 0;
  let compSeq = 0;

  function compTypeLabel(type) {
    const hit = COMP_TYPES.find((o) => o[0] === type);
    return hit ? hit[1] : '柱状图';
  }

  function defaultComp(type, a) {
    const t = COMP_TYPES.some((o) => o[0] === type) ? type : 'bar';
    compSeq += 1;
    return {
      id: 'c-' + ((a && a.id) || 'x') + '-' + compSeq,
      type: t,
      title: a.title && String(a.title).trim() ? String(a.title).trim() : '',
      palette: 'vivid',
      showValues: (t === 'pie' || t === 'doughnut'),
      showLegend: true,
      xKey: 'c0',
      series: ['c1'],
      columns: [
        { key: 'c0', label: '分类', type: 'string' },
        { key: 'c1', label: '数值', type: 'number' },
      ],
      rows: [],
      style: {},
      size: { w: 0, h: 400 },
    };
  }

  // 纯前端把粘贴的 Excel/CSV 文本解析成 columns/rows（与图表区 parseGrid 同构，避免跨模块依赖）
  // 单元格内的换行/制表符用 \n \t 转义表示（见 compToText），这里解析后还原
  function parseGridText(text) {
    const dec = (s) => String(s).replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
    const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
    if (!lines.length) return null;
    const sep = lines.some((l) => l.includes('\t')) ? '\t' : ',';
    const grid = lines.map((l) => l.split(sep).map((s) => dec(s.trim())));
    const width = Math.max.apply(null, grid.map((r) => r.length));
    if (!width) return null;
    const isNum = (s) => s !== '' && !isNaN(Number(String(s).replace(/[%％,，\s]/g, '')));
    const headerless = grid[0].every((s) => isNum(s));
    const columns = [];
    for (let i = 0; i < width; i++) {
      columns.push({ key: 'c' + i, label: headerless ? ('列' + (i + 1)) : (grid[0][i] || ('列' + (i + 1))), type: 'string' });
    }
    const body = headerless ? grid : grid.slice(1);
    columns.forEach((col, i) => {
      const vals = body.map((r) => r[i]).filter((v) => v != null && v !== '');
      if (vals.length && vals.every((v) => isNum(v))) col.type = 'number';
    });
    const rows = body.map((r) => {
      const o = {};
      columns.forEach((col, i) => {
        let v = r[i] == null ? '' : String(r[i]);
        if (col.type === 'number') v = v.replace(/[%％,，\s]/g, '');
        o[col.key] = v;
      });
      return o;
    });
    const catCol = columns.find((c) => c.type === 'string') || columns[0];
    const numCols = columns.filter((c) => c.type === 'number').map((c) => c.key);
    return { columns, rows, xKey: catCol ? catCol.key : 'c0', series: numCols.slice(0, 6) };
  }

  // 图表类型别名 → 图表区标准类型
  const CHART_TYPE_MAP = {
    bar: 'bar', line: 'line', area: 'area', hbar: 'hbar', pie: 'pie', doughnut: 'doughnut',
    柱状图: 'bar', 折线图: 'line', 面积图: 'area', 条形图: 'hbar', 饼图: 'pie', 环形图: 'doughnut',
  };

  // 从 AI 返回文本里抠出 JSON 对象（容忍 ```json 包裹与前后解释文字）
  function parseChartJson(text) {
    if (!text) return null;
    const s = String(text).replace(/```[a-z]*\n?/gi, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try {
      const obj = JSON.parse(s.slice(a, b + 1));
      return obj && typeof obj === 'object' ? obj : null;
    } catch (_) { return null; }
  }

  // 把 AI 的图表 JSON 写入 comp：还原标题、分类、单/多系列、逐系列配色、轴名、图例位置与高亮贴纸
  function applyChartJson(comp, obj) {
    const cats = Array.isArray(obj.categories) ? obj.categories.map((c) => String(c == null ? '' : c)) : [];
    // 多系列优先（series:[{name,values,color}]），兼容旧的单系列（values + seriesName）
    let seriesArr = Array.isArray(obj.series) ? obj.series.filter((s) => s && typeof s === 'object') : [];
    if (!seriesArr.length && Array.isArray(obj.values)) {
      seriesArr = [{ name: (obj.seriesName && String(obj.seriesName).trim()) || '数值', values: obj.values }];
    }
    const seriesVals = seriesArr.map((s) => (Array.isArray(s.values) ? s.values.slice() : []));
    if (!cats.length) {
      const maxLen0 = seriesVals.reduce((m, v) => Math.max(m, v.length), 0);
      for (let i = 0; i < maxLen0; i++) cats.push(String(i + 1));
    }
    if (!cats.length || !seriesVals.length) return false;
    const n = Math.max(cats.length, ...seriesVals.map((v) => v.length));
    while (cats.length < n) cats.push('');
    const seriesCount = Math.min(seriesVals.length, 8);

    const columns = [{ key: 'c0', label: (obj.categoryName && String(obj.categoryName).trim()) || '分类', type: 'string' }];
    const seriesKeys = [];
    for (let si = 0; si < seriesCount; si++) {
      const key = 'c' + (si + 1);
      const nm = (seriesArr[si].name && String(seriesArr[si].name).trim()) || ('系列' + (si + 1));
      columns.push({ key, label: nm, type: 'number' });
      seriesKeys.push(key);
    }
    const rows = [];
    for (let i = 0; i < n; i++) {
      const row = { c0: cats[i] };
      for (let si = 0; si < seriesCount; si++) {
        let v = (seriesVals[si] || [])[i];
        if (typeof v === 'string') v = Number(String(v).replace(/[%％,，\s]/g, ''));
        row['c' + (si + 1)] = Number.isFinite(Number(v)) ? String(Number(v)) : '';
      }
      rows.push(row);
    }
    comp.type = CHART_TYPE_MAP[obj.chartType] || comp.type || 'bar';
    comp.columns = columns;
    comp.rows = rows;
    comp.xKey = 'c0';
    comp.series = seriesKeys;
    if (obj.title && String(obj.title).trim()) comp.title = String(obj.title).trim();
    comp.showValues = seriesCount === 1;
    comp.showLegend = seriesCount > 1 ? true : comp.showLegend;
    if (!comp.style || typeof comp.style !== 'object') comp.style = {};
    if (obj.yAxisName && String(obj.yAxisName).trim()) comp.style.yAxisName = String(obj.yAxisName).trim();
    if (['top', 'bottom', 'left', 'right'].includes(obj.legend)) comp.style.legendPos = obj.legend;
    else if (seriesCount > 1) comp.style.legendPos = 'bottom';
    if (String(obj.unit || '').trim() === '%' || obj.isPercent === true) comp.style.percent = true;
    if (cats.some((c) => c.indexOf('\n') >= 0)) comp.style.catBox = true;
    // 逐系列配色
    const colors = {};
    seriesArr.slice(0, seriesCount).forEach((s, si) => {
      const raw = (typeof s.color === 'string' ? s.color.trim() : '');
      if (/^#?[0-9a-f]{6}$/i.test(raw)) colors['c' + (si + 1)] = (raw[0] === '#' ? raw : '#' + raw);
    });
    if (Object.keys(colors).length) comp.style.colors = Object.assign({}, comp.style.colors, colors);
    if (seriesCount > 1) comp.style.itemColors = [];

    // 高亮（贴纸 / 单系列变色）：兼容 highlights（多系列）与 highlight（旧单系列）
    const his = Array.isArray(obj.highlights) ? obj.highlights.slice() : (obj.highlight ? [obj.highlight] : []);
    his.forEach((hi) => {
      if (!hi || typeof hi !== 'object') return;
      const idx = Number(hi.index);
      if (!Number.isFinite(idx)) return;
      const si = Math.max(0, Math.min(seriesCount - 1, Math.round(Number(hi.series) || 0)));
      const ci = Math.max(0, Math.min(n - 1, Math.round(idx)));
      const raw = (typeof hi.color === 'string' ? hi.color.trim() : '');
      const color = /^#?[0-9a-f]{6}$/i.test(raw) ? (raw[0] === '#' ? raw : '#' + raw) : '#fcc44c';
      if (seriesCount === 1) {
        const itemColors = [];
        for (let i = 0; i < n; i++) itemColors.push(i === ci ? color : '');
        comp.style.itemColors = itemColors;
      }
      if (hi.icon) {
        const isH = comp.type === 'hbar';
        let x, y;
        if (isH) {
          y = 0.07 + ((ci + 0.5) / n) * 0.82;
          x = seriesCount === 1 ? 0.06 : Math.min(0.3, 0.06 + ((si + 0.5) / seriesCount) * 0.24);
        } else {
          const frac = seriesCount === 1
            ? ((ci + 0.5) / n)
            : ((ci + (si + 0.5) / seriesCount) / n);
          x = Math.max(0.05, Math.min(0.95, 0.06 + frac * 0.87));
          y = 0.14;
        }
        comp.style.marks = (comp.style.marks || []).filter((m) => !m || m.icon !== hi.icon);
        comp.style.marks.push({ icon: String(hi.icon), x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, size: 30, color });
      }
    });
    return true;
  }

  function compToText(c) {
    if (!c || !c.columns || !c.columns.length) return '';
    const filled = (c.rows || []).filter((r) => c.columns.some((col) => String(r[col.key] == null ? '' : r[col.key]).trim() !== ''));
    if (!filled.length) return '';
    const enc = (v) => String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
    return c.columns.map((col) => enc(col.label)).join('\t') + '\n'
      + filled.map((r) => c.columns.map((col) => enc(r[col.key])).join('\t')).join('\n');
  }

  // 画布内的一个内容块（位置/尺寸均为相对画布的 0~1 比例）
  function blockUid() { blockSeq += 1; return 'b' + Date.now().toString(36) + '-' + blockSeq; }

  function normBlock(b, i) {
    if (!b || typeof b !== 'object') return null;
    const type = b.type === 'chart' ? 'chart' : (b.type === 'icon' ? 'icon' : (b.type === 'text' ? 'text' : ''));
    if (!type) return null;
    const clamp = (v, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : d; };
    const block = {
      id: String(b.id || blockUid()),
      type,
      x: clamp(b.x, 0.05),
      y: clamp(b.y, 0.08),
      w: Math.max(0.03, clamp(b.w, 0.9)),
      h: Math.max(0.03, clamp(b.h, 0.4)),
    };
    if (type === 'chart') {
      block.comp = (b.comp && typeof b.comp === 'object') ? b.comp : defaultComp('bar', { id: block.id });
    } else if (type === 'text') {
      block.text = String(b.text == null ? '' : b.text);
      block.fontSize = Math.max(8, Math.min(200, Number(b.fontSize) || 20));
      block.color = (typeof b.color === 'string' && b.color) ? b.color : '#12203a';
      block.weight = Number(b.weight) || 400;
      block.align = (b.align === 'center' || b.align === 'right') ? b.align : 'left';
    } else {
      block.icon = String(b.icon || 'crown');
      block.color = (typeof b.color === 'string' && b.color) ? b.color : '#e5484d';
    }
    return block;
  }

  function normCanvas(ed, a) {
    const cw = Number(ed && ed.canvas && ed.canvas.w) || (a && a.width) || 800;
    const ch = Number(ed && ed.canvas && ed.canvas.h) || (a && a.height) || 600;
    const blocks = Array.isArray(ed && ed.blocks) ? ed.blocks.map(normBlock).filter(Boolean) : [];
    return {
      kind: 'canvas',
      source: (ed && ed.source) || 'heuristic',
      canvas: { w: cw, h: ch, bg: '' },
      blocks,
      createdAt: (ed && ed.createdAt) || '',
    };
  }

  // 历史单块（chart / text）自动迁移到画布模型；已是画布则规范化
  function migrateEditable(ed, a) {
    if (!ed || typeof ed !== 'object') return null;
    if (ed.kind === 'canvas') return normCanvas(ed, a);
    if (ed.kind === 'chart' && ed.comp) {
      return {
        kind: 'canvas', source: ed.source || 'manual',
        canvas: { w: (a && a.width) || 800, h: (a && a.height) || 600, bg: '' },
        blocks: [normBlock({ type: 'chart', x: 0.05, y: 0.08, w: 0.9, h: 0.8, comp: ed.comp })],
        createdAt: ed.createdAt || '',
      };
    }
    if (ed.kind === 'text' && ed.layer) {
      const items = Array.isArray(ed.layer.items) ? ed.layer.items : [];
      return {
        kind: 'canvas', source: ed.source || 'manual',
        canvas: { w: ed.layer.width || (a && a.width) || 800, h: ed.layer.height || (a && a.height) || 600, bg: '' },
        blocks: items.map((it) => normBlock({ type: 'text', x: it.x, y: it.y, w: it.w, h: it.h, text: it.text, fontSize: it.fontSize, color: it.color, weight: it.weight, align: it.align })),
        createdAt: ed.createdAt || '',
      };
    }
    return null;
  }

  // 本地无 AI：heuristicStyles 命中 bar/line/pie → 画布放一个图表块；否则空画布交给 AI / 手工
  function buildEditableDraft(a, img) {
    const cw = (img && img.naturalWidth) || a.width || 800;
    const ch = (img && img.naturalHeight) || a.height || 600;
    let styles = [];
    try { styles = heuristicStyles(img) || []; } catch (_) { styles = []; }
    const list = Array.isArray(styles) ? styles : [styles];
    const chartType = list.map((k) => CHART_STYLE_MAP[k]).find(Boolean);
    const blocks = [];
    if (chartType) {
      blocks.push(normBlock({ type: 'chart', x: 0.05, y: 0.08, w: 0.9, h: 0.78, comp: defaultComp(chartType, a) }));
    }
    return { kind: 'canvas', source: 'heuristic', canvas: { w: cw, h: ch, bg: '' }, blocks, createdAt: '' };
  }

  function cloneEditable(ed) {
    return {
      kind: 'canvas',
      source: (ed && ed.source) || '',
      canvas: (ed && ed.canvas) ? JSON.parse(JSON.stringify(ed.canvas)) : { w: 0, h: 0, bg: '' },
      blocks: (ed && Array.isArray(ed.blocks)) ? JSON.parse(JSON.stringify(ed.blocks)) : [],
      createdAt: (ed && ed.createdAt) || '',
    };
  }

  function sampleTextColor(img) {
    try {
      const w = Math.min(160, img.naturalWidth || 160);
      const h = Math.min(160, img.naturalHeight || 160);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        if (lum < 110) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      }
      if (!n) return '#12203a';
      const hx = (x) => ('0' + Math.round(x / n).toString(16)).slice(-2);
      return '#' + hx(r) + hx(g) + hx(b);
    } catch (_) { return '#12203a'; }
  }

  function chartPanelHtml(comp, block) {
    const c = comp;
    return ''
      + '<div class="as-row">'
      +   '<div class="as-field"><label>图表类型</label><select id="asCompType">'
      +     COMP_TYPES.map((o) => '<option value="' + o[0] + '"' + (c.type === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('')
      +   '</select></div>'
      +   '<div class="as-field"><label>配色</label><select id="asCompPalette">'
      +     PALETTE_OPTS.map((o) => '<option value="' + o[0] + '"' + (c.palette === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('')
      +   '</select></div>'
      + '</div>'
      + '<div class="as-field"><label>图表标题</label><input id="asCompTitle" type="text" value="' + esc(c.title) + '"></div>'
      + '<div class="as-row">'
      +   '<div class="as-field"><label>Y轴名称</label><input id="asCompYName" type="text" placeholder="如 成交额（亿元）" value="' + esc((c.style && c.style.yAxisName) || '') + '"></div>'
      +   '<div class="as-field"><label>图例位置</label><select id="asCompLegendPos">'
      +     LEGEND_POS_OPTS.map((o) => '<option value="' + o[0] + '"' + (((c.style && c.style.legendPos) || 'top') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('')
      +   '</select></div>'
      + '</div>'
      + '<div class="as-field"><label>数据（第一列=横轴标签/分类；单元格内换行写 \\n）</label>'
      +   '<textarea id="asCompData" placeholder="分类,数值\n一季度,120\n二季度,180">' + esc(compToText(c)) + '</textarea></div>'
      + '<label class="as-check"><input id="asCompValues" type="checkbox"' + (c.showValues ? ' checked' : '') + '> 显示数值</label>'
      + '<label class="as-check"><input id="asCompLegend" type="checkbox"' + (c.showLegend !== false ? ' checked' : '') + '> 显示图例</label>'
      + '<label class="as-check"><input id="asCompPercent" type="checkbox"' + (c.style && c.style.percent ? ' checked' : '') + '> 按百分比显示（数值加 %）</label>'
      + '<label class="as-check"><input id="asCompCatBox" type="checkbox"' + (c.style && c.style.catBox ? ' checked' : '') + '> 分类标签加边框（分组标签更清晰）</label>'
      + '<div class="as-hintline">提示：图表标题与图例可直接在左侧图上拖动到任意位置；横轴灰框标签文字来自下方「数据」的第一列，改这一列即可（换行写 \\n）。</div>'
      + (block ? posPanelHtml(block) : '')
      + markPanelHtml(c);
  }

  // 贴纸（图标）编辑面板：可新增 / 改颜色尺寸 / 删除，位置也可在左侧图上直接拖动
  function markPanelHtml(comp) {
    const marks = (comp.style && Array.isArray(comp.style.marks)) ? comp.style.marks : [];
    const defs = (window.CW && typeof window.CW.markDefs === 'function') ? window.CW.markDefs() : [];
    const opts = defs.map((m) => '<option value="' + esc(m.key) + '">' + esc(m.title) + '</option>').join('');
    const rows = marks.length ? marks.map((m, i) => {
      const def = defs.find((x) => x.key === m.icon);
      return '<div class="as-field as-mark-item" data-i="' + i + '">'
        + '<label>贴纸 ' + (i + 1) + '<button class="as-btn as-btn-danger as-layer-del" data-del="' + i + '" type="button">删除</button></label>'
        + '<div class="as-mark-preview">' + (def ? def.icon : '') + '</div>'
        + '<div class="as-row">'
        +   '<div class="as-field"><label>颜色</label><input type="color" data-k="color" value="' + esc(m.color || '#e5484d') + '"></div>'
        +   '<div class="as-field"><label>大小</label><input type="number" data-k="size" min="12" max="120" value="' + (m.size || 34) + '"></div>'
        + '</div>'
        + '<div class="as-row">'
        +   '<div class="as-field"><label>X（0~1）</label><input type="number" data-k="x" step="0.01" min="0" max="1" value="' + Number(m.x == null ? 0.5 : m.x) + '"></div>'
        +   '<div class="as-field"><label>Y（0~1）</label><input type="number" data-k="y" step="0.01" min="0" max="1" value="' + Number(m.y == null ? 0.2 : m.y) + '"></div>'
        + '</div>'
        + '</div>';
    }).join('') : '<div class="as-hintline">还没有贴纸：选择图标后点「添加贴纸」，或在左侧图上直接拖动贴纸调整位置。</div>';
    return ''
      + '<div class="as-field"><label>贴纸 / 图标</label><div class="as-row as-mark-add">'
      +   '<select id="asMarkAdd">' + opts + '</select>'
      +   '<button class="as-btn as-btn-ghost" id="asMarkAddBtn" type="button">添加贴纸</button>'
      + '</div></div>'
      + rows
      + '<div class="as-hintline">用于标记重点（如第一名 / 高亮项）；贴纸可在左侧图上直接拖动，红色常用于强调。</div>';
  }

  function round3(v) { return Math.round((Number(v) || 0) * 1000) / 1000; }

  // 位置 / 尺寸（相对画布 0~1 比例）通用控件
  function posPanelHtml(b) {
    return ''
      + '<div class="as-pos-fields">'
      + '<div class="as-row">'
      +   '<div class="as-field"><label>X</label><input type="number" data-k="x" step="0.01" min="0" max="1" value="' + round3(b.x) + '"></div>'
      +   '<div class="as-field"><label>Y</label><input type="number" data-k="y" step="0.01" min="0" max="1" value="' + round3(b.y) + '"></div>'
      +   '<div class="as-field"><label>宽</label><input type="number" data-k="w" step="0.01" min="0.03" max="1" value="' + round3(b.w) + '"></div>'
      +   '<div class="as-field"><label>高</label><input type="number" data-k="h" step="0.01" min="0.03" max="1" value="' + round3(b.h) + '"></div>'
      + '</div>'
      + '</div>';
  }

  // 单个文字块的编辑面板
  function textPanelHtml(b) {
    return ''
      + '<div class="as-text-editor">'
      + '<div class="as-field"><label>文字内容</label><textarea class="as-block-textarea" data-k="text">' + esc(b.text || '') + '</textarea></div>'
      + '<div class="as-row">'
      +   '<div class="as-field"><label>字号</label><input type="number" data-k="fontSize" min="8" max="200" value="' + (b.fontSize || 18) + '"></div>'
      +   '<div class="as-field"><label>颜色</label><input type="color" data-k="color" value="' + esc(b.color || '#12203a') + '"></div>'
      + '</div>'
      + '<div class="as-row">'
      +   '<div class="as-field"><label>粗细</label><select data-k="weight">'
      +     '<option value="400"' + (Number(b.weight) === 400 ? ' selected' : '') + '>常规</option>'
      +     '<option value="600"' + (Number(b.weight) === 600 ? ' selected' : '') + '>半粗</option>'
      +     '<option value="700"' + (Number(b.weight) === 700 ? ' selected' : '') + '>加粗</option>'
      +   '</select></div>'
      +   '<div class="as-field"><label>对齐</label><select data-k="align">'
      +     '<option value="left"' + (b.align === 'left' ? ' selected' : '') + '>左</option>'
      +     '<option value="center"' + (b.align === 'center' ? ' selected' : '') + '>中</option>'
      +     '<option value="right"' + (b.align === 'right' ? ' selected' : '') + '>右</option>'
      +   '</select></div>'
      + '</div>'
      + '</div>'
      + posPanelHtml(b)
      + '<div class="as-hintline">在左侧画布中可直接拖动移动、拖角缩放该文字块。</div>';
  }

  // 单个图标块的编辑面板
  function iconPanelHtml(b) {
    const defs = (window.CW && typeof window.CW.markDefs === 'function') ? window.CW.markDefs() : [];
    const opts = defs.map((m) => '<option value="' + esc(m.key) + '"' + (m.key === b.icon ? ' selected' : '') + '>' + esc(m.title) + '</option>').join('');
    const def = defs.find((x) => x.key === b.icon);
    return ''
      + '<div class="as-icon-editor">'
      + '<div class="as-row">'
      +   '<div class="as-field"><label>图标</label><select data-k="icon">' + opts + '</select></div>'
      +   '<div class="as-field"><label>颜色</label><input type="color" data-k="color" value="' + esc(b.color || '#e5484d') + '"></div>'
      + '</div>'
      + '<div class="as-mark-preview">' + (def ? def.icon : '') + '</div>'
      + '</div>'
      + posPanelHtml(b)
      + '<div class="as-hintline">图标可自由拖动 / 缩放，用于标记重点。</div>';
  }

  function bindChartPanel(panel, a, img, stage, block) {
    const comp = block.comp;
    const d = state.edit.draft;
    const readData = () => {
      const ta = panel.querySelector('#asCompData');
      if (!ta) return;
      const dataText = ta.value;
      if (dataText.trim()) {
        const g = parseGridText(dataText);
        if (g) { comp.columns = g.columns; comp.rows = g.rows; comp.xKey = g.xKey; if (g.series.length) comp.series = g.series; }
      }
    };
    const repaint = () => paintCanvasStage(stage, a, d, img);
    panel.querySelector('#asCompType').addEventListener('change', (e) => {
      readData();
      comp.title = panel.querySelector('#asCompTitle').value.trim();
      comp.palette = panel.querySelector('#asCompPalette').value;
      comp.type = e.target.value;
      if (comp.type === 'pie' || comp.type === 'doughnut') comp.showValues = true;
      const vEl = panel.querySelector('#asCompValues');
      if (vEl) vEl.checked = comp.showValues;
      repaint();
    });
    panel.querySelector('#asCompPalette').addEventListener('change', (e) => { comp.palette = e.target.value; repaint(); });
    panel.querySelector('#asCompTitle').addEventListener('input', (e) => { comp.title = e.target.value; repaint(); });
    const yNameEl = panel.querySelector('#asCompYName');
    if (yNameEl) yNameEl.addEventListener('input', (e) => {
      if (!comp.style || typeof comp.style !== 'object') comp.style = {};
      comp.style.yAxisName = e.target.value;
      repaint();
    });
    const legendPosEl = panel.querySelector('#asCompLegendPos');
    if (legendPosEl) legendPosEl.addEventListener('change', (e) => {
      if (!comp.style || typeof comp.style !== 'object') comp.style = {};
      comp.style.legendPos = e.target.value;
      delete comp.style.legendX;
      delete comp.style.legendY;
      repaint();
    });
    panel.querySelector('#asCompValues').addEventListener('change', (e) => { comp.showValues = e.target.checked; repaint(); });
    panel.querySelector('#asCompLegend').addEventListener('change', (e) => { comp.showLegend = e.target.checked; repaint(); });
    const pctEl = panel.querySelector('#asCompPercent');
    if (pctEl) pctEl.addEventListener('change', (e) => {
      if (!comp.style || typeof comp.style !== 'object') comp.style = {};
      comp.style.percent = e.target.checked;
      repaint();
    });
    const catBoxEl = panel.querySelector('#asCompCatBox');
    if (catBoxEl) catBoxEl.addEventListener('change', (e) => {
      if (!comp.style || typeof comp.style !== 'object') comp.style = {};
      comp.style.catBox = e.target.checked;
      repaint();
    });
    panel.querySelector('#asCompData').addEventListener('input', () => { readData(); repaint(); });
    const marks = () => {
      if (!comp.style || typeof comp.style !== 'object') comp.style = {};
      if (!Array.isArray(comp.style.marks)) comp.style.marks = [];
      return comp.style.marks;
    };
    const markDefs = (window.CW && typeof window.CW.markDefs === 'function') ? window.CW.markDefs() : [];
    const addMarkBtn = panel.querySelector('#asMarkAddBtn');
    if (addMarkBtn) {
      addMarkBtn.addEventListener('click', () => {
        const sel = panel.querySelector('#asMarkAdd');
        const icon = sel && sel.value ? sel.value : (markDefs[0] ? markDefs[0].key : 'crown');
        marks().push({ icon, x: 0.5, y: 0.2, size: 34, color: '#e5484d' });
        renderEditable(panel, a, img, stage);
      });
    }
    panel.querySelectorAll('.as-mark-item').forEach((row) => {
      const i = Number(row.getAttribute('data-i'));
      row.querySelectorAll('[data-k]').forEach((el) => {
        el.addEventListener('input', () => {
          const m = marks()[i];
          if (!m) return;
          const k = el.getAttribute('data-k');
          if (k === 'size') m.size = Number(el.value) || 34;
          else if (k === 'x' || k === 'y') m[k] = Math.min(1, Math.max(0, Number(el.value)));
          else m[k] = el.value;
          repaint();
        });
      });
      const del = row.querySelector('[data-del]');
      if (del) del.addEventListener('click', () => {
        marks().splice(i, 1);
        renderEditable(panel, a, img, stage);
      });
    });
    bindPosFields(panel, stage, block);
  }

  // 位置 / 尺寸数值输入 → 同步到舞台上的内容块
  function bindPosFields(panel, stage, block) {
    panel.querySelectorAll('.as-pos-fields [data-k]').forEach((el) => {
      el.addEventListener('input', () => {
        const k = el.getAttribute('data-k');
        if (k === 'x' || k === 'y') block[k] = Math.min(1, Math.max(0, Number(el.value) || 0));
        else block[k] = Math.max(0.03, Math.min(1, Number(el.value) || 0.03));
        const d = state.edit.draft;
        updateBlockEl(stage, block, d);
      });
    });
  }

  function bindTextPanel(panel, a, img, stage, block) {
    panel.querySelectorAll('.as-text-editor [data-k]').forEach((el) => {
      el.addEventListener('input', () => {
        const k = el.getAttribute('data-k');
        if (k === 'fontSize') block.fontSize = Math.max(8, Math.min(200, Number(el.value) || 18));
        else if (k === 'weight') block.weight = Number(el.value) || 400;
        else block[k] = el.value;
        updateBlockEl(stage, block, state.edit.draft);
      });
    });
    bindPosFields(panel, stage, block);
  }

  function bindIconPanel(panel, a, img, stage, block) {
    panel.querySelectorAll('.as-icon-editor [data-k]').forEach((el) => {
      el.addEventListener('input', () => {
        const k = el.getAttribute('data-k');
        block[k] = el.value;
        if (k === 'icon') {
          const defs = (window.CW && typeof window.CW.markDefs === 'function') ? window.CW.markDefs() : [];
          const def = defs.find((x) => x.key === block.icon);
          const prev = panel.querySelector('.as-mark-preview');
          if (prev) prev.innerHTML = def ? def.icon : '';
        }
        updateBlockEl(stage, block, state.edit.draft);
      });
    });
    bindPosFields(panel, stage, block);
  }

  // 把某个内容块的当前数据同步到舞台对应 DOM（不整体重绘，保证拖动流畅）
  function updateBlockEl(stage, block, d) {
    if (!stage) return;
    const idx = (d && d.blocks) ? d.blocks.indexOf(block) : -1;
    const el = stage.querySelector('.as-block[data-i="' + idx + '"]');
    if (!el) return;
    const scale = (d && d.canvas && d.canvas.w) ? (stage.clientWidth / d.canvas.w) : 1;
    el.style.left = (block.x * 100) + '%';
    el.style.top = (block.y * 100) + '%';
    el.style.width = (block.w * 100) + '%';
    el.style.height = (block.h * 100) + '%';
    if (block.type === 'text') {
      el.textContent = block.text || '';
      el.style.fontSize = Math.round((block.fontSize || 18) * scale) + 'px';
      el.style.color = block.color || '#12203a';
      el.style.fontWeight = String(block.weight || 400);
      el.style.textAlign = block.align || 'left';
    } else if (block.type === 'icon') {
      el.style.color = block.color || '#e5484d';
      fillIconEl(el, block.icon);
    } else if (block.type === 'chart' && block._inst && typeof block._inst.resize === 'function') {
      try { block._inst.resize(); } catch (_) { /* 忽略 */ }
    }
  }

  // 选中某个内容块：高亮 + 刷新右侧编辑面板（不重绘画布，避免打断拖拽）
  function paintSelection(stage, d) {
    if (!stage) return;
    stage.querySelectorAll('.as-block').forEach((el) => {
      el.classList.toggle('on', Number(el.getAttribute('data-i')) === state.edit.sel);
    });
  }

  // 释放画布内全部 ECharts 实例（图表块实例挂在 block._inst 上）
  function disposeCanvas(d) {
    if (!d || !Array.isArray(d.blocks)) return;
    d.blocks.forEach((b) => {
      if (b && b._inst && typeof b._inst.dispose === 'function') { try { b._inst.dispose(); } catch (_) { /* 忽略 */ } }
      if (b) b._inst = null;
    });
  }

  // 「图表组件之外」的文本框 / 图标块自由拖动 + 拖动缩放（成熟方案 interact.js），位置/尺寸回写为相对画布 0~1 比例
  // 注意：图表是主组件，位置与尺寸由版式决定、保持固定，不参与拖动/缩放
  function bindBlockDrag(stage, host, block, el, d) {
    if (!block || block.type === 'chart') return;
    const it = window.interact;
    if (!it || typeof it !== 'function') return;
    const curIdx = () => d.blocks.indexOf(block);
    const openEditor = () => {
      const c = state.edit.panelCtx;
      if (c && c.panel) renderEditPanel(c.panel, c.a, c.img, stage);
    };
    it(el)
      .draggable({
        ignoreFrom: '[class*="interact-resize"], .cw-mark, .cw-mark-del',
        modifiers: [it.modifiers.restrictRect({ restriction: host })],
      })
      .on('dragstart', () => {
        state.edit.sel = curIdx();
        paintSelection(stage, d);
        openEditor();
      })
      .on('dragmove', (event) => {
        const rect = host.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        block.x = Math.min(1, Math.max(0, block.x + event.dx / rect.width));
        block.y = Math.min(1, Math.max(0, block.y + event.dy / rect.height));
        el.style.left = (block.x * 100) + '%';
        el.style.top = (block.y * 100) + '%';
      });

    it(el)
      .resizable({
        edges: { left: true, right: true, top: true, bottom: true },
        modifiers: [it.modifiers.restrictRect({ restriction: host })],
        listeners: {
          start: () => { state.edit.sel = curIdx(); paintSelection(stage, d); openEditor(); },
          move: (event) => {
            const rect = host.getBoundingClientRect();
            const cw = (d.canvas && d.canvas.w) || 1;
            if (!rect.width || !rect.height) return;
            block.w = Math.min(1, Math.max(0.03, event.rect.width / rect.width));
            block.h = Math.min(1, Math.max(0.03, event.rect.height / rect.height));
            block.x = Math.min(1, Math.max(0, (event.rect.left - rect.left) / rect.width));
            block.y = Math.min(1, Math.max(0, (event.rect.top - rect.top) / rect.height));
            el.style.left = (block.x * 100) + '%';
            el.style.top = (block.y * 100) + '%';
            el.style.width = (block.w * 100) + '%';
            el.style.height = (block.h * 100) + '%';
            if (block.type === 'chart' && block._inst && typeof block._inst.resize === 'function') {
              try { block._inst.resize(); } catch (_) { /* 忽略 */ }
            } else if (block.type === 'text') {
              el.style.fontSize = Math.round((block.fontSize || 20) * ((host.clientWidth || cw) / cw)) + 'px';
            }
          },
        },
      });
  }

  // 图表内部「标题 / 图例」画布直接拖动：用 zrender 命中检测定位到 title/legend 组件，回写 style.titleX/titleY、legendX/legendY（相对图表 0~1），实时重绘
  function bindChartContentDrag(stage, block, el, d) {
    const body = el.querySelector('.as-echart');
    const comp = block.comp;
    if (!body || !comp) return;
    if (!comp.style || typeof comp.style !== 'object') comp.style = {};
    let drag = null;
    const outer = () => body.getBoundingClientRect();
    // 命中：ECharts 的标题文本默认 silent=true，zrender.findHover 命中不到标题；
    // 改为遍历显示列表，按「组件根 group 的全局包围盒」判定命中（图例/标题整块都可抓），取命中面积最小者
    const pick = (inst, ev) => {
      const r = outer();
      if (!r.width || !r.height) return null;
      const zr = typeof inst.getZr === 'function' ? inst.getZr() : null;
      if (!zr || !zr.storage || typeof zr.storage.getDisplayList !== 'function') return null;
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      const list = zr.storage.getDisplayList();
      const seen = [];
      let best = null;
      for (let i = 0; i < list.length; i++) {
        let node = list[i];
        let root = null;
        while (node) { if (node.__ecComponentInfo) { root = node; break; } node = node.parent; }
        if (!root) continue;
        const info = root.__ecComponentInfo;
        if (!info || (info.mainType !== 'title' && info.mainType !== 'legend')) continue;
        if (seen.indexOf(root) !== -1) continue;
        seen.push(root);
        let bx;
        let by;
        let bw;
        let bh;
        try {
          if (typeof root.getComputedTransform === 'function') root.getComputedTransform();
          const rb = root.getBoundingRect();
          bx = rb.x; by = rb.y; bw = rb.width; bh = rb.height;
          if (typeof root.transformCoordToGlobal === 'function') {
            const p0 = root.transformCoordToGlobal(bx, by);
            const p1 = root.transformCoordToGlobal(bx + bw, by + bh);
            bx = Math.min(p0[0], p1[0]); by = Math.min(p0[1], p1[1]);
            bw = Math.abs(p1[0] - p0[0]); bh = Math.abs(p1[1] - p0[1]);
          }
        } catch (_) { continue; }
        if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) {
          const area = bw * bh;
          if (!best || area < best.area) best = { group: root, which: info.mainType, rect: r, box: { x: bx, y: by }, area };
        }
      }
      return best;
    };
    const apply = (instant) => {
      const inst = block._inst;
      if (!inst || !window.CW || typeof window.CW.applyOption !== 'function') return;
      try { window.CW.applyOption(inst, comp, { instant: !!instant }); } catch (_) { /* 忽略 */ }
    };
    body.addEventListener('pointerdown', (ev) => {
      const inst = block._inst;
      if (!inst) return;
      const hit = pick(inst, ev);
      if (!hit) return;
      ev.preventDefault();
      ev.stopPropagation();
      const r = hit.rect;
      const g = hit.box;
      const sx = Math.max(0, Math.min(1, g.x / r.width));
      const sy = Math.max(0, Math.min(1, g.y / r.height));
      if (hit.which === 'title') {
        if (!Number.isFinite(comp.style.titleX)) comp.style.titleX = sx;
        if (!Number.isFinite(comp.style.titleY)) comp.style.titleY = sy;
      } else {
        if (!Number.isFinite(comp.style.legendX)) comp.style.legendX = sx;
        if (!Number.isFinite(comp.style.legendY)) comp.style.legendY = sy;
      }
      drag = {
        which: hit.which,
        startX: ev.clientX - r.left,
        startY: ev.clientY - r.top,
        baseX: hit.which === 'title' ? comp.style.titleX : comp.style.legendX,
        baseY: hit.which === 'title' ? comp.style.titleY : comp.style.legendY,
      };
      try { body.setPointerCapture(ev.pointerId); } catch (_) { /* 忽略 */ }
      body.style.cursor = 'grabbing';
      apply(true);
    }, true);
    body.addEventListener('pointermove', (ev) => {
      const inst = block._inst;
      if (drag) {
        ev.preventDefault();
        const r = outer();
        if (!r.width || !r.height) return;
        const nx = Math.max(0, Math.min(1, drag.baseX + (ev.clientX - r.left - drag.startX) / r.width));
        const ny = Math.max(0, Math.min(1, drag.baseY + (ev.clientY - r.top - drag.startY) / r.height));
        if (drag.which === 'title') { comp.style.titleX = nx; comp.style.titleY = ny; }
        else { comp.style.legendX = nx; comp.style.legendY = ny; }
        apply(true);
        return;
      }
      if (!inst) return;
      body.style.cursor = pick(inst, ev) ? 'grab' : '';
    });
    const end = (ev) => {
      if (!drag) return;
      drag = null;
      body.style.cursor = '';
      try { if (ev && typeof body.releasePointerCapture === 'function') body.releasePointerCapture(ev.pointerId); } catch (_) { /* 忽略 */ }
    };
    body.addEventListener('pointerup', end);
    body.addEventListener('pointercancel', end);
    body.addEventListener('pointerleave', (ev) => { if (!drag && ev.buttons === 0) body.style.cursor = ''; });
  }

  // AI 识别：只还原「图表组件」（类型/标题/横纵轴/分类刻度/各系列数据与颜色/图例），
  // 图表以外的标题、正文文字、图标、贴纸等装饰元素不在识别范围内——由用户在编辑区手动添加（AI 猜测自由漂浮物的像素位置不可靠）
  async function aiExtractEditable(asset) {
    const dataUrl = await imageToDataUrl(asset.url, 1024);
    const prompt = '这是一张图片。请只识别其中的「数据图表」部分，把它还原为可编辑的图表组件，并只返回一个 JSON 对象，不要输出任何解释、Markdown 或代码块。\n'
      + '重要：图表内部、直接叠在柱/点/扇区上的高亮贴纸（如柱顶的皇冠、星标、点赞等）属于图表的一部分，请识别到 highlights 里；但图表之外的独立文字标题、正文段落、独立图标请忽略——这些由用户手动添加。\n'
      + '返回结构：'
      + '{"canvas":{"w":图片宽像素,"h":图片高像素},"blocks":['
      + '{"type":"chart","x":0.06,"y":0.12,"w":0.88,"h":0.7,"chart":{"chartType":"bar|line|area|hbar|pie|doughnut","title":"图表自身标题（没有则省略）","categoryName":"分类轴名","categories":["分类1","分类2"],"series":[{"name":"系列名","values":[数值1,数值2],"color":"#e5484d"}],"yAxisName":"纵轴名称","legend":"top|bottom|left|right","unit":"%","highlights":[{"series":0,"index":0,"color":"#fcc44c","icon":"crown"}]}}'
      + ']}。\n'
      + '要求：\n'
      + '- 通常只有一个主数据图表；若图中存在多处相互独立的数据图表，才各生成一个 chart 块，按真实位置排布。\n'
      + '- x/y/w/h 均为相对整张图片宽高的 0~1 比例（左上角为原点），按图中图表主体的真实位置与大小填写（图表通常占据画面中部，顶部可能留有空白）。\n'
      + '- canvas.w / canvas.h 尽量按图片真实像素比例填写。\n'
      + '- 多系列分组柱 / 多折线（图例含多项，如 沪深300/中证1000/中证500/科创50/上证50/中证A500）：每个图例项作为一个 series，name 用图例原文，values 按 categories 顺序逐个填该系列数值；务必列全每个系列与每个分类，不要合并、不要遗漏。\n'
      + '- 单系列（只有一组数值，如单柱/单折线/饼图/环形图）：series 只放一个元素，name 填该组含义。\n'
      + '- categories 与每个 series.values 一一对应、顺序与图中一致、数量完整。\n'
      + '- 分类标签多行时（如上一行 24年2月、下一行 A股低迷）用 \\n 连接。\n'
      + '- 数值只写数字，不带单位与千分位；坐标轴为百分比（如 0%~20%）时 unit 填 "%"。\n'
      + '- color：尽量给出该系列在主图中的真实颜色（十六进制），无法判断时省略。\n'
      + '- legend：图例通常位于底部，填 "bottom"；没有图例则省略。\n'
      + '- highlights：仅当图中某个柱/点/扇区上直接叠了高亮贴纸时才填写。series 为该系列序号（单系列填 0），index 为该分类在 categories 中的序号（从 0 开始），icon 从以下选一个最接近的：crown(皇冠)、star(星标)、thumbUp(点赞)、thumbDown(点踩)、heart(喜欢)、fire(热门)、bolt(爆发)、rocket(增长)、target(目标)、flag(里程碑)、check(达标)、warn(预警)、arrowUp(上升)、arrowDown(下降)、trendUp(上升趋势)、trendDown(下降趋势)、gem(精品)；color 为该贴纸颜色（十六进制，无法判断则用 #fcc44c）。没有高亮贴纸则省略 highlights。\n'
      + '- 数值无法辨认时按同量级近似取值，务必保证数量完整。';
    const text = await Promise.race([
      window.Api.chat({
        temperature: 0,
        messages: [
          { role: 'system', content: 'Return a single JSON object only.' },
          { role: 'user', content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: dataUrl } },
          ] },
        ],
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('识别超时')), 30000)),
    ]);
    return String(text || '').replace(/```[a-z]*\n?/gi, '').trim();
  }

  // 用 markDefs 里的 SVG 填充图标块
  function fillIconEl(el, key) {
    const defs = (window.CW && typeof window.CW.markDefs === 'function') ? window.CW.markDefs() : [];
    const def = defs.find((x) => x.key === key) || defs[0];
    el.innerHTML = def ? def.icon : '';
  }

  // 文字块显示字号 = 原图像素字号 × 舞台缩放比
  function scaleCanvasText(canvas, stage, d) {
    if (!canvas || !stage || !d) return;
    const cw = (d.canvas && d.canvas.w) || 1;
    const scale = (stage.clientWidth || 1) / cw;
    canvas.querySelectorAll('.as-block[data-type="text"]').forEach((el) => {
      const b = d.blocks[Number(el.getAttribute('data-i'))];
      if (b) el.style.fontSize = Math.round((b.fontSize || 18) * scale) + 'px';
    });
  }

  // 依据内容自适应画布显示尺寸：纯图表时按图表块比例挑一个协调的宽高比，避免又宽又扁
  function fitCanvasBox(stage, d) {
    const box = (stage && stage.parentElement) || stage;
    const availW = Math.max(240, ((box && box.clientWidth) || 900) - 56);
    const availH = Math.max(220, Math.min((window.innerHeight || 800) * 0.58, 560));
    const bigImg = stage ? stage.querySelector('#asBigImg') : null;
    const natW = (bigImg && bigImg.naturalWidth) || (d.canvas && d.canvas.w) || 800;
    const natH = (bigImg && bigImg.naturalHeight) || (d.canvas && d.canvas.h) || 600;
    let aspect = natW / natH;
    const blocks = Array.isArray(d.blocks) ? d.blocks : [];
    const charts = blocks.filter((b) => b && b.type === 'chart');
    const others = blocks.length - charts.length;
    if (charts.length >= 1 && others <= 1) {
      let cw = 0.88, ch = 0.7, cover = 0;
      charts.forEach((c) => {
        const a = (c.w || 0) * (c.h || 0);
        if (a >= cover) { cover = a; cw = c.w || 0.88; ch = c.h || 0.7; }
      });
      const blockAspect = Math.max(0.08, cw) / Math.max(0.08, ch);
      aspect = Math.min(aspect, Math.max(0.9, 1.5 / blockAspect));
    }
    let w = availW, h = w / aspect;
    if (h > availH) { h = availH; w = h * aspect; }
    return { w: Math.round(w), h: Math.round(h) };
  }

  // 把画布、舞台与原图统一到自适应尺寸，并触发图表实例重排
  function applyCanvasLayout(stage, canvas, d) {
    if (!stage || !canvas || !d) return;
    const bigImg = stage.querySelector('#asBigImg');
    const size = fitCanvasBox(stage, d);
    canvas.style.width = size.w + 'px';
    canvas.style.height = size.h + 'px';
    stage.style.width = size.w + 'px';
    stage.style.height = size.h + 'px';
    if (bigImg) {
      bigImg.style.maxWidth = 'none';
      bigImg.style.maxHeight = 'none';
      bigImg.style.width = size.w + 'px';
      bigImg.style.height = size.h + 'px';
      bigImg.style.objectFit = 'contain';
    }
    scaleCanvasText(canvas, stage, d);
    d.blocks.forEach((b) => { if (b && b._inst && typeof b._inst.resize === 'function') { try { b._inst.resize(); } catch (_) { /* 忽略 */ } } });
  }

  let stageResizeBound = false;
  function bindStageResize() {
    if (stageResizeBound) return;
    stageResizeBound = true;
    window.addEventListener('resize', () => {
      const cv = document.querySelector('.as-canvas');
      if (!cv) return;
      const stage = cv.parentElement;
      const d = state.edit && state.edit.draft;
      if (!stage || !d) return;
      applyCanvasLayout(stage, cv, d);
    });
  }

  // 把整张画布（不透明底 + 所有内容块）渲染到左侧舞台：图表块为实时 ECharts（固定组件），文字/图标块可自由拖动缩放
  function paintCanvasStage(stage, a, d, img) {
    if (!stage || !d || !Array.isArray(d.blocks)) return;
    disposeCanvas(d);
    stage.querySelectorAll('.as-canvas').forEach((el) => el.remove());
    const bigImg = stage.querySelector('#asBigImg');
    if (bigImg) {
      bigImg.style.visibility = editShowRef ? 'visible' : 'hidden';
      bigImg.style.opacity = editShowRef ? '0.35' : '';
    }
    const cw = (d.canvas && d.canvas.w) || (img && img.naturalWidth) || (a && a.width) || 800;
    const canvas = document.createElement('div');
    canvas.className = 'as-canvas';
    canvas.setAttribute('data-w', String(cw));
    canvas.style.background = editShowRef ? 'transparent' : ((d.canvas && d.canvas.bg) || '#ffffff');
    d.blocks.forEach((block, i) => {
      const el = document.createElement('div');
      el.className = 'as-block';
      el.setAttribute('data-i', String(i));
      el.setAttribute('data-type', block.type);
      el.style.left = (block.x * 100) + '%';
      el.style.top = (block.y * 100) + '%';
      el.style.width = (block.w * 100) + '%';
      el.style.height = (block.h * 100) + '%';
      if (block.type === 'chart') {
        const cv = document.createElement('div');
        cv.className = 'as-echart';
        const mk = document.createElement('div');
        mk.className = 'cw-marks';
        el.append(cv, mk);
      } else if (block.type === 'text') {
        el.classList.add('as-block-text');
        el.textContent = block.text || '';
        el.style.color = block.color || '#12203a';
        el.style.fontWeight = String(block.weight || 400);
        el.style.textAlign = block.align || 'left';
      } else {
        el.classList.add('as-block-icon');
        el.style.color = block.color || '#e5484d';
        fillIconEl(el, block.icon);
      }
      canvas.appendChild(el);
      bindBlockDrag(stage, canvas, block, el, d);
      if (block.type === 'chart') bindChartContentDrag(stage, block, el, d);
      el.addEventListener('pointerdown', () => {
        if (state.edit.sel === i) return;
        state.edit.sel = i;
        paintSelection(stage, d);
        const c = state.edit.panelCtx;
        if (c && c.panel) renderEditPanel(c.panel, c.a, c.img, stage);
      });
    });
    stage.appendChild(canvas);

    const layout = () => { applyCanvasLayout(stage, canvas, d); };
    bindStageResize();
    if (bigImg && !bigImg.complete) bigImg.addEventListener('load', layout, { once: true });
    else layout();

    d.blocks.forEach((block, i) => {
      if (block.type !== 'chart') return;
      const el = canvas.querySelector('.as-block[data-i="' + i + '"]');
      if (!el) return;
      const cv = el.querySelector('.as-echart');
      const mk = el.querySelector('.cw-marks');
      if (window.CW && typeof window.CW.renderInto === 'function' && cv) {
        try { block._inst = window.CW.renderInto(cv, block.comp); } catch (_) { block._inst = null; }
      }
      if (mk && window.CW && typeof window.CW.renderMarksInto === 'function') {
        try {
          window.CW.renderMarksInto(mk, block.comp, {
            draggable: true,
            onChange: () => { if (block._inst && typeof block._inst.resize === 'function') { try { block._inst.resize(); } catch (_) { /* 忽略 */ } } },
          });
        } catch (_) { /* 忽略 */ }
      }
    });
    paintSelection(stage, d);
  }

  // 把 AI 返回的 JSON 写入 draft：一次识别还原「画布 + 多个内容块」，全流程以 AI 结果为准
  function applyAiResult(d, text, img, a) {
    if (!d || !text) return false;
    const obj = parseChartJson(text);
    if (!obj || typeof obj !== 'object') return false;
    let srcBlocks = Array.isArray(obj.blocks) ? obj.blocks.slice() : [];
    // 兼容历史单块返回（kind=chart / kind=text）
    if (!srcBlocks.length && obj.kind === 'chart') srcBlocks = [{ type: 'chart', x: 0.05, y: 0.08, w: 0.9, h: 0.8, chart: obj }];
    if (!srcBlocks.length && obj.kind === 'text') {
      srcBlocks = (Array.isArray(obj.lines) ? obj.lines : []).map((t, i) => ({ type: 'text', text: t, x: 0.08, y: Math.min(0.9, 0.12 + i * 0.08), w: 0.6, h: 0.07 }));
    }
    // 退化：整段文本按行拆成文字块
    if (!srcBlocks.length) {
      const lines = String(text).split('\n').map((s) => s.trim()).filter(Boolean);
      srcBlocks = lines.slice(0, 40).map((t, i) => ({ type: 'text', text: t, x: 0.08, y: Math.min(0.9, 0.12 + i * 0.08), w: 0.6, h: 0.07 }));
    }
    if (!srcBlocks.length) return false;
    const cw = Number(obj.canvas && obj.canvas.w) || (img && img.naturalWidth) || a.width || 800;
    const ch = Number(obj.canvas && obj.canvas.h) || (img && img.naturalHeight) || a.height || 600;
    const blocks = [];
    srcBlocks.forEach((b, i) => {
      if (!b || typeof b !== 'object') return;
      let type = b.type;
      if (!type) type = b.chart ? 'chart' : (b.icon ? 'icon' : (b.text != null ? 'text' : ''));
      const nb = normBlock({
        type, x: b.x, y: b.y, w: b.w, h: b.h,
        text: b.text, fontSize: b.fontSize, color: b.color, weight: b.weight, align: b.align, icon: b.icon,
      }, i);
      if (!nb) return;
      if (nb.type === 'chart') applyChartJson(nb.comp, b.chart || b);
      blocks.push(nb);
    });
    if (!blocks.length) return false;
    d.kind = 'canvas';
    d.source = 'ai';
    d.canvas = { w: cw, h: ch, bg: '' };
    d.blocks = blocks;
    return true;
  }

  // AI 全流程：进入「转为可编辑」后优先用 AI 识别（自动判断图表 / 图文）；AI 未就绪时退回本地规则
  function maybeAutoEnrich(panel, a, img, stage, d, setStatus) {
    if (state.edit.autoTried) return;
    if (d.source === 'manual' || d.source === 'ai') return;
    if (!window.Api || typeof window.Api.isTextReady !== 'function' || !window.Api.isTextReady()) {
      setStatus('AI 未就绪：当前为本地识别结果；到顶栏「AI 配置」选好文本模型后可用「重新 AI 识别」。', true);
      return;
    }
    state.edit.autoTried = true;
    setStatus('AI 正在识别图片（自动判断图表 / 图文）…');
    aiExtractEditable(a).then((text) => {
      if (state.edit.draft !== d) return;
      if (!text || !applyAiResult(d, text, img, a)) {
        setStatus('AI 未返回可用内容，可在右侧手工填写', true);
        return;
      }
      state.edit.sel = -1;
      renderEditable(panel, a, img, stage);
    }).catch((err) => {
      if (state.edit.draft !== d) return;
      setStatus('AI 识别失败：' + (err && err.message ? err.message : err) + '，可手工填写', true);
    });
  }

  // 右侧编辑面板：按选中的内容块切换编辑器（图表 / 文字 / 图标），并可整体保存 / 重新 AI 识别
  function renderEditPanel(panel, a, img, stage) {
    const d = state.edit.draft;
    if (!d || !Array.isArray(d.blocks)) { panel.innerHTML = ''; return; }
    state.edit.panelCtx = { panel, a, img };
    const sel = state.edit.sel;
    const setStatus = (text, isErr) => {
      const el = panel.querySelector('#asEditStatus');
      if (!el) return;
      el.textContent = text || '';
      el.className = 'as-status' + (isErr ? ' error' : '');
    };

    const chipLabel = (b) => {
      if (b.type === 'chart') return '图表' + (b.comp && b.comp.title ? '：' + b.comp.title : '');
      if (b.type === 'text') { const t = String(b.text || '').replace(/\s+/g, ' ').trim(); return '文字：' + (t ? t.slice(0, 12) : '（空）'); }
      return '图标';
    };
    const chips = d.blocks.length
      ? '<div class="as-chips">' + d.blocks.map((b, i) => '<button class="as-chip' + (i === sel ? ' on' : '') + '" data-sel="' + i + '" type="button">' + esc(chipLabel(b)) + '</button>').join('') + '</div>'
      : '<div class="as-hintline">AI 未识别到内容块，可点「重新 AI 识别」补齐。</div>';

    const hint = d.source === 'ai'
      ? 'AI 已还原图表组件；图表是固定组件不可拖动，其余文本框 / 图标请用下方按钮添加，添加后可自由拖动、缩放。'
      : d.source === 'manual'
        ? '已载入此前保存的可编辑结果。'
        : '已按本地规则初步识别，可点「重新 AI 识别」获得更完整的图表。';

    let editor;
    if (sel >= 0 && d.blocks[sel]) {
      const b = d.blocks[sel];
      editor = b.type === 'chart' ? chartPanelHtml(b.comp, b)
        : b.type === 'text' ? textPanelHtml(b)
        : iconPanelHtml(b);
    } else {
      editor = '<div class="as-hintline">点上方内容块标签，或直接在左侧画布中点击某个块，即可编辑它的内容、位置与样式。</div>';
    }

    const isChartSel = sel >= 0 && d.blocks[sel] && d.blocks[sel].type === 'chart';

    panel.innerHTML = ''
      + '<div class="as-field"><label>内容块（共 ' + d.blocks.length + ' 个）</label>' + chips + '</div>'
      + '<div class="as-addrow">'
      +   '<button class="as-btn as-btn-mini" id="asAddText" type="button">＋ 文本框</button>'
      +   '<button class="as-btn as-btn-mini" id="asAddIcon" type="button">＋ 图标</button>'
      + '</div>'
      + '<div class="as-field" style="margin-top:12px"><label>原图参考</label>'
      +   '<select id="asRefMode">'
      +     '<option value="hidden"' + (!editShowRef ? ' selected' : '') + '>不显示原图</option>'
      +     '<option value="ghost"' + (editShowRef ? ' selected' : '') + '>显示原图（半透明垫底，便于对齐）</option>'
      +   '</select>'
      + '</div>'
      + '<div class="as-hintline">' + hint + '</div>'
      + editor
      + '<div class="as-actions">'
      +   '<button class="as-btn as-btn-primary" id="asSaveEditable" type="button">保存到素材</button>'
      +   (isChartSel ? '<button class="as-btn as-btn-primary" id="asImportChart" type="button">导入图表区</button>' : '')
      +   '<button class="as-btn as-btn-ghost" id="asAiEditable" type="button">重新 AI 识别</button>'
      + '</div>'
      + '<div class="as-status" id="asEditStatus"></div>';

    // 内容块标签点选 → 选中并切换到对应编辑器
    panel.querySelectorAll('.as-chip[data-sel]').forEach((el) => {
      el.addEventListener('click', () => {
        state.edit.sel = Number(el.getAttribute('data-sel'));
        paintSelection(stage, d);
        renderEditPanel(panel, a, img, stage);
      });
    });

    // 手动添加「图表组件之外」的装饰元素：文本框 / 图标（居中新增，随后可自由拖动、缩放、编辑）
    const addBlock = (type) => {
      const nb = normBlock(type === 'text'
        ? { type: 'text', x: 0.36, y: 0.44, w: 0.28, h: 0.1, text: '编辑文字', fontSize: 24, color: '#12203a', weight: 700, align: 'left' }
        : { type: 'icon', x: 0.46, y: 0.44, w: 0.09, h: 0.12, icon: 'crown', color: '#e5484d' });
      if (!nb) return;
      d.blocks.push(nb);
      state.edit.sel = d.blocks.length - 1;
      paintCanvasStage(stage, a, d, img);
      renderEditPanel(panel, a, img, stage);
      setStatus(type === 'text' ? '已添加文本框：左侧拖动 / 拖角缩放，下方改文字' : '已添加图标：左侧拖动 / 拖角缩放，下方换图标');
    };
    const addTextBtn = panel.querySelector('#asAddText');
    if (addTextBtn) addTextBtn.addEventListener('click', () => addBlock('text'));
    const addIconBtn = panel.querySelector('#asAddIcon');
    if (addIconBtn) addIconBtn.addEventListener('click', () => addBlock('icon'));

    // 原图参考：右侧下拉选择是否把原图半透明垫底（默认不显示）
    const refSel = panel.querySelector('#asRefMode');
    if (refSel) {
      refSel.addEventListener('change', () => {
        editShowRef = refSel.value === 'ghost';
        const bigImg = stage.querySelector('#asBigImg');
        if (bigImg) {
          bigImg.style.visibility = editShowRef ? 'visible' : 'hidden';
          bigImg.style.opacity = editShowRef ? '0.35' : '';
        }
        const cvEl = stage.querySelector('.as-canvas');
        if (cvEl) cvEl.style.background = editShowRef ? 'transparent' : ((d.canvas && d.canvas.bg) || '#ffffff');
      });
    }

    // 按选中块绑定对应编辑控件（输入即实时回写画布）
    if (sel >= 0 && d.blocks[sel]) {
      const b = d.blocks[sel];
      if (b.type === 'chart') bindChartPanel(panel, a, img, stage, b);
      else if (b.type === 'text') bindTextPanel(panel, a, img, stage, b);
      else bindIconPanel(panel, a, img, stage, b);
    }

    // 保存：把整张画布（画布尺寸 + 全部内容块）写回素材
    panel.querySelector('#asSaveEditable').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      setStatus('正在保存…');
      try {
        const blocks = d.blocks.map((b) => {
          const o = Object.assign({}, b);
          delete o._inst;
          return o;
        });
        const r = await api('/api/assets/' + encodeURIComponent(a.id), {
          method: 'PATCH',
          body: JSON.stringify({
            editable: { kind: 'canvas', source: 'manual', canvas: d.canvas, blocks, createdAt: d.createdAt || undefined },
          }),
        });
        state.current = r.asset;
        a.editable = r.asset.editable;
        setStatus('已保存到素材，下次在「一键变为可编辑」中可继续修改');
      } catch (err) {
        setStatus(err.message || String(err), true);
      } finally {
        btn.disabled = false;
      }
    });

    // 把当前选中的图表块导入「图表区」，作为可复用图表组件
    const importBtn = panel.querySelector('#asImportChart');
    if (importBtn) {
      importBtn.addEventListener('click', () => {
        const b = (state.edit.sel >= 0 && d.blocks[state.edit.sel]) ? d.blocks[state.edit.sel] : null;
        if (!b || b.type !== 'chart') { setStatus('请先选中一个图表块', true); return; }
        if (!window.CW || typeof window.CW.importComp !== 'function') { setStatus('图表工坊未加载，请刷新页面后重试', true); return; }
        const created = window.CW.importComp(b.comp);
        if (!created) { setStatus('导入失败：请刷新页面后再试', true); return; }
        setStatus('已存入组件库 · 图表工坊，可在组件库里继续调整');
      });
    }

    // 重新 AI 识别：整图重新识别并覆盖当前画布
    panel.querySelector('#asAiEditable').addEventListener('click', async (e) => {
      if (state.edit.busy) return;
      if (!window.Api || typeof window.Api.isTextReady !== 'function' || !window.Api.isTextReady()) {
        setStatus('AI 未就绪（需配置文本模型），可先手工填写', true);
        return;
      }
      const btn = e.currentTarget;
      state.edit.busy = true;
      btn.disabled = true;
      setStatus('AI 识别中…');
      try {
        const text = await aiExtractEditable(a);
        if (!text) { setStatus('AI 未返回可用内容', true); return; }
        if (!applyAiResult(d, text, img, a)) { setStatus('AI 结果无法解析，请手工填写', true); return; }
        state.edit.autoTried = true;
        state.edit.sel = -1;
        renderEditable(panel, a, img, stage);
      } catch (err) {
        setStatus(err.message || String(err), true);
      } finally {
        state.edit.busy = false;
        btn.disabled = false;
      }
    });
  }

  function renderEditable(panel, a, img, stage) {
    // 已有转换结果直接载入；否则先用本地规则（无 AI）识别
    if (!state.edit.draft) {
      const mig = migrateEditable(a.editable, a);
      if (mig) {
        state.edit.draft = mig;
      } else {
        const token = ++editTokenSeq;
        state.edit.token = token;
        panel.innerHTML = '<div class="as-status" id="asEditStatus">正在本地识别图片结构…</div>';
        loadImage(a.url).then((im) => {
          if (state.edit.token !== token || state.edit.draft) return;
          state.edit.draft = buildEditableDraft(a, im);
          renderEditable(panel, a, im, stage);
        }).catch(() => {
          if (state.edit.token !== token || state.edit.draft) return;
          state.edit.draft = buildEditableDraft(a, img);
          renderEditable(panel, a, img, stage);
        });
        return;
      }
    }

    const d = state.edit.draft;
    state.edit.rerender = () => renderEditable(panel, a, img, stage);
    const setStatus = (text, isErr) => {
      const el = panel.querySelector('#asEditStatus');
      if (!el) return;
      el.textContent = text || '';
      el.className = 'as-status' + (isErr ? ' error' : '');
    };

    // 舞台：原图 + 画布内容块（图表为实时 ECharts，文字/图标可拖拽缩放）
    paintCanvasStage(stage, a, d, img);

    // 右侧编辑面板：按内容块切换编辑器 + 保存 / 重新识别
    renderEditPanel(panel, a, img, stage);

    // 一键进入后自动识别：本地规则优先，缺数据/缺文字时自动接 AI
    maybeAutoEnrich(panel, a, img, stage, d, setStatus);
  }

  /* ---------- 公共工具 ---------- */
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片加载失败'));
      image.src = src;
    });
  }

  async function uploadBlob(blob, meta) {
    const dataBase64 = await blobToDataUrl(blob);
    const r = await api('/api/assets/upload', {
      method: 'POST',
      body: JSON.stringify({ dataBase64, meta }),
    });
    return r.asset;
  }

  // 派生产物（改尺寸/裁切/AI 结果）也走一遍分类预览 + 人工确认
  async function saveBlobWithConfirm(blob, meta, name) {
    const file = new File([blob], (name || ('素材-' + Date.now())) + '.png', { type: blob.type || 'image/png' });
    const list = await AssetBridge.confirmFiles([file], Object.assign({
      title: '确认分类后存入素材库',
      note: '已先做自动分类，请核对后勾选补充标签，再确认入库。',
    }, meta));
    return list[0] || null;
  }

  /* ---------- 样式自动识别（AI 优先，失败退回像素规则） ---------- */
  function styleKeyFromText(text) {
    const t = String(text || '').trim();
    if (/^[a-z]+$/i.test(t) && ['bar', 'line', 'pie', 'table', 'cards', 'flow', 'illustration', 'other'].includes(t)) return t;
    const pairs = [
      ['table', '表格'], ['bar', '柱状'], ['line', '折线'], ['pie', '饼图'],
      ['cards', '数据卡片'], ['flow', '逻辑链'], ['illustration', '插画'], ['illustration', '照片'],
    ];
    for (const [key, word] of pairs) if (t.includes(word)) return key;
    if (/其他|other/i.test(t)) return 'other';
    return '';
  }

  async function imageToDataUrl(url, max) {
    const img = await loadImage(url);
    const scale = Math.min(1, max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.82);
  }

  function contentTypeKeyFromText(text) {
    const t = String(text || '').trim();
    if (t === 'performance' || t === 'marketing') return t;
    if (/业绩图|产品业绩/.test(t)) return 'performance';
    if (/日常营销图|营销图|指数|市场数据/.test(t)) return 'marketing';
    return '';
  }

  function parseDetectText(text) {
    const raw = String(text || '');
    const m = /\{[\s\S]*\}/.exec(raw);
    let obj = null;
    if (m) { try { obj = JSON.parse(m[0]); } catch (_) { obj = null; } }
    const keys = [];
    const push = (v) => {
      const k = styleKeyFromText(String(v || ''));
      if (k && !keys.includes(k)) keys.push(k);
    };
    if (obj) {
      if (Array.isArray(obj.styles)) obj.styles.forEach(push);
      if (!keys.length && obj.style) String(obj.style).split(/[、,，/|]+/).forEach(push);
    } else {
      push(raw);
    }
    const contentType = obj ? contentTypeKeyFromText(String(obj.contentType || '')) : contentTypeKeyFromText(raw);
    if (!keys.length && !contentType) return null;
    return { styles: keys, style: keys[0] || '', contentType };
  }

  async function aiDetectMeta(asset) {
    const Api = window.Api;
    if (!Api || typeof Api.isTextReady !== 'function' || !Api.isTextReady()) return null;
    const dataUrl = await imageToDataUrl(asset.url, 768);
    const prompt = '你是图片素材分类器。观察这张图，返回两个分类：\n'
      + '1) styles 视觉形态，可多选（同一张图既是表格又是柱状图时，就同时返回两个），每个只能从以下选：柱状图、折线图、饼图、表格、数据卡片、逻辑链条、插画/照片、其他。'
      + '柱状图=用柱体长度对比数值；折线图=用折线或曲线展示趋势；饼图=饼状或环形占比；表格=行列网格与文字数据；'
      + '数据卡片=多个卡片或数字看板；逻辑链条=用方框/节点和箭头表达流程或因果；插画/照片=人物、场景、摄影或插画；其他=以上都不符合。\n'
      + '2) contentType 内容类型，只能从以下选一个：业绩图、日常营销图。'
      + '业绩图=展示博道基金自家产品的业绩（产品名称、年度或区间收益率、业绩比较基准对比、跑赢指数等）；'
      + '日常营销图=展示指数或市场数据（如指数走势、行业占比、宏观数据）、策略说明、流程图、插画等非自家产品业绩的内容。\n'
      + '只返回 JSON，例如 {"styles":["表格","柱状图"],"contentType":"业绩图"}，不要解释。';
    const text = await Promise.race([
      Api.chat({
        temperature: 0,
        messages: [
          { role: 'system', content: 'Return JSON only.' },
          { role: 'user', content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: dataUrl } },
          ] },
        ],
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('识别超时')), 25000)),
    ]);
    return parseDetectText(text);
  }

  // 轻量像素规则：表格线 / 柱体基线 / 圆形色块 / 流程框 / 卡片网格 / 细线趋势 / 照片
  // 返回样式数组（可多标签，如既像表格又像柱状图）
  function heuristicStyles(img) {
    const max = 220;
    const scale = Math.min(1, max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(8, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(8, Math.round((img.naturalHeight || 1) * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const total = w * h;

    const sat = new Float32Array(total);
    let satSum = 0, white = 0;
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (r > 240 && g > 240 && b > 240) white++;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const s = mx ? (mx - mn) / mx : 0;
      sat[j] = s;
      satSum += s;
    }
    const whiteRatio = white / total;
    const satAvg = satSum / total;

    let br = 0, bg = 0, bb = 0, n = 0;
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        const i = (y * w + x) * 4;
        br += d[i]; bg += d[i + 1]; bb += d[i + 2]; n++;
      }
    }
    const bgLum = (br / n + bg / n + bb / n) / 3;
    const ink = new Uint8Array(total);
    let inkCount = 0;
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      if (Math.abs((d[i] + d[i + 1] + d[i + 2]) / 3 - bgLum) > 38) { ink[j] = 1; inkCount++; }
    }
    const inkRatio = inkCount / total;

    // 浅色块（如浅蓝药丸标签）与白底亮度差很小，单独用低阈值掩码
    const soft = new Uint8Array(total);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (Math.abs(lum - bgLum) > 8) soft[j] = 1;
    }
    // 去掉细线（箭头、连接线），只保留有一定厚度的浅色块，避免标签与箭头粘连
    const softBlock = new Uint8Array(total);
    for (let x = 0; x < w; x++) {
      let s = -1;
      for (let y = 0; y <= h; y++) {
        const on = y < h && soft[y * w + x];
        if (on && s < 0) s = y;
        else if (!on && s >= 0) {
          if (y - s >= 4) for (let k = s; k < y; k++) softBlock[k * w + x] = 1;
          s = -1;
        }
      }
    }

    const colCov = new Float32Array(w);
    const rowCov = new Float32Array(h);
    for (let x = 0; x < w; x++) {
      let cnt = 0;
      for (let y = 0; y < h; y++) cnt += ink[y * w + x];
      colCov[x] = cnt / h;
    }
    for (let y = 0; y < h; y++) {
      let cnt = 0;
      for (let x = 0; x < w; x++) cnt += ink[y * w + x];
      rowCov[y] = cnt / w;
    }
    let hLines = 0, vLines = 0;
    for (let y = 0; y < h; y++) if (rowCov[y] > 0.6) hLines++;
    for (let x = 0; x < w; x++) if (colCov[x] > 0.6) vLines++;

    const median = (arr) => {
      if (!arr.length) return 0;
      const a = arr.slice().sort((p, q) => p - q);
      const mid = a.length >> 1;
      return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
    };
    const std = (arr) => {
      if (arr.length < 2) return 0;
      const m = arr.reduce((p, q) => p + q, 0) / arr.length;
      return Math.sqrt(arr.reduce((p, q) => p + (q - m) * (q - m), 0) / arr.length);
    };
    const runs = (prof, thr) => {
      const out = [];
      let s = -1;
      for (let i = 0; i < prof.length; i++) {
        if (prof[i] > thr) { if (s < 0) s = i; }
        else if (s >= 0) { out.push([s, i - 1]); s = -1; }
      }
      if (s >= 0) out.push([s, prof.length - 1]);
      return out;
    };

    // 每列/每行最长的连续墨迹（避开文字、数值标签与刻度线的干扰）
    const colRun = new Float32Array(w);
    const colBase = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let best = 0, cur = 0, end = 0;
      for (let y = 0; y < h; y++) {
        if (ink[y * w + x]) { cur++; if (cur > best) { best = cur; end = y; } }
        else cur = 0;
      }
      colRun[x] = best / h;
      colBase[x] = best ? end / h : 0;
    }
    const rowRun = new Float32Array(h);
    const rowBase = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      let best = 0, cur = 0, end = 0;
      for (let x = 0; x < w; x++) {
        if (ink[y * w + x]) { cur++; if (cur > best) { best = cur; end = x; } }
        else cur = 0;
      }
      rowRun[y] = best / w;
      rowBase[y] = best ? end / w : 0;
    }

    // 柱状图：3~24 根等宽柱体，高度不一但底边对齐
    const isBar = (prof, base, maxW, thr) => {
      const cut = typeof thr === 'number' ? thr : 0.08;
      const minW = Math.max(2, Math.round(prof.length * 0.015));
      const rs = runs(prof, cut).filter(([a, b]) => b - a + 1 >= minW);
      if (rs.length < 3 || rs.length > 24) return false;
      const widths = rs.map(([a, b]) => b - a + 1);
      const wMed = median(widths);
      if (maxW && wMed > maxW) return false;
      const extents = rs.map(([a, b]) => {
        let m = 0;
        for (let i = a; i <= b; i++) if (prof[i] > m) m = prof[i];
        return m;
      });
      const bases = rs.map(([a, b]) => {
        let sum = 0;
        for (let i = a; i <= b; i++) sum += base[i];
        return sum / (b - a + 1);
      });
      if (!wMed || !widths.every((L) => L >= wMed * 0.5 && L <= wMed * 1.8)) return false;
      if (median(extents) < 0.12) return false;
      if (std(extents) < 0.035) return false;
      if (std(bases) > 0.05) return false;
      return true;
    };

    // 组合图（上方表格 + 下方柱状图）：表格线会让整幅图的全列/全行墨迹统计失真，
    // 因此再取「下半部的饱和色竖向连续块」单独判断柱体
    const satColRun = new Float32Array(w);
    const satBase = new Float32Array(w);
    const satStart = Math.round(h * 0.25);
    for (let x = 0; x < w; x++) {
      let best = 0, cur = 0, end = 0;
      for (let y = satStart; y < h; y++) {
        if (sat[y * w + x] > 0.15) { cur++; if (cur > best) { best = cur; end = y; } }
        else cur = 0;
      }
      satColRun[x] = best / h;
      satBase[x] = best ? end / h : 0;
    }

    const tableLike = hLines >= 2 && vLines >= 2 && satAvg < 0.2;
    const barLike = isBar(colRun, colBase) || isBar(rowRun, rowBase) || isBar(satColRun, satBase, w * 0.12, 0.12);
    if (tableLike && barLike) return ['table', 'bar'];
    if (tableLike) return ['table'];
    if (barLike) return ['bar'];

    // 连通块统计
    const buildComps = (mask) => {
      const out = [];
      const seen = new Uint8Array(total);
      const stack = new Int32Array(total);
      for (let i = 0; i < total; i++) {
        if (!mask[i] || seen[i]) continue;
        let sp = 0, area = 0, minX = w, maxX = 0, minY = h, maxY = 0, satS = 0;
        stack[sp++] = i;
        seen[i] = 1;
        while (sp) {
          const p = stack[--sp];
          const x = p % w, y = (p - x) / w;
          area++;
          satS += sat[p];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
          if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
          if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
          if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
        }
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        out.push({
          area, bw, bh,
          fill: area / (bw * bh),
          sat: satS / area,
          cx: (minX + maxX) / 2,
          cy: (minY + maxY) / 2,
        });
      }
      out.sort((p, q) => q.area - p.area);
      return out;
    };
    const comps = buildComps(ink);
    const main = comps[0];

    // 饼图：一个接近圆形的高饱和色块
    if (main && main.area > total * 0.1 && main.fill > 0.55 && main.sat > 0.25) {
      const ar = main.bw / Math.max(1, main.bh);
      if (ar > 0.7 && ar < 1.45) return ['pie'];
    }

    const big = comps.filter((p) => p.area > total * 0.004);
    const softComps = buildComps(softBlock);

    // 逻辑链条：闭合方框形成的多个内部空白区（方框之间有箭头连接时会连成一块）
    const holes = (() => {
      const outside = new Uint8Array(total);
      const seen = new Uint8Array(total);
      const stack = new Int32Array(total);
      let sp = 0;
      const pushOutside = (p) => {
        if (!ink[p] && !outside[p]) { outside[p] = 1; stack[sp++] = p; }
      };
      for (let x = 0; x < w; x++) { pushOutside(x); pushOutside((h - 1) * w + x); }
      for (let y = 0; y < h; y++) { pushOutside(y * w); pushOutside(y * w + w - 1); }
      while (sp) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        if (x > 0) pushOutside(p - 1);
        if (x < w - 1) pushOutside(p + 1);
        if (y > 0) pushOutside(p - w);
        if (y < h - 1) pushOutside(p + w);
      }
      const out = [];
      for (let i = 0; i < total; i++) {
        if (ink[i] || outside[i] || seen[i]) continue;
        let s2 = 0, area = 0, minX = w, maxX = 0, minY = h, maxY = 0;
        stack[s2++] = i;
        seen[i] = 1;
        while (s2) {
          const p = stack[--s2];
          const x = p % w, y = (p - x) / w;
          area++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (x > 0 && !ink[p - 1] && !outside[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[s2++] = p - 1; }
          if (x < w - 1 && !ink[p + 1] && !outside[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[s2++] = p + 1; }
          if (y > 0 && !ink[p - w] && !outside[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[s2++] = p - w; }
          if (y < h - 1 && !ink[p + w] && !outside[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[s2++] = p + w; }
        }
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        out.push({ area, bw, bh, fill: area / (bw * bh) });
      }
      return out;
    })();
    // 只认“尺寸相近的矩形空白框”，避免把折线交叉围出的不规则区域当成流程框
    const rectHoles = holes.filter((p) => p.fill > 0.78 && p.area > total * 0.008 && p.bw > w * 0.05 && p.bh > h * 0.04);
    if (rectHoles.length >= 2 && inkRatio < 0.4 && whiteRatio > 0.25) {
      const m = median(rectHoles.map((p) => p.area));
      if (m && rectHoles.every((p) => p.area > m * 0.4 && p.area < m * 2.5)) return ['flow'];
    }

    // 数据卡片：2~10 个实心规整色块，按网格（多行多列）排布
    const solidRects = big.filter((p) => p.fill > 0.55 && p.area > total * 0.02 && p.bw / p.bh < 6 && p.bh / p.bw < 8);
    if (solidRects.length >= 2) {
      const rows = new Set(solidRects.map((p) => Math.round(p.cy / (h * 0.16)))).size;
      const cols = new Set(solidRects.map((p) => Math.round(p.cx / (w * 0.16)))).size;
      if (rows >= 2 && cols >= 2) return ['cards'];
      if (solidRects.length >= 3) return ['cards'];
    }

    // 逻辑链条：多个空心框（大外框、低填充）+ 箭头/细线，按同一轴线串联
    const outline = big.filter((p) => p.fill > 0.1 && p.fill < 0.45 && p.bw > w * 0.08 && p.bh > h * 0.06 && p.bw / p.bh < 6 && p.bh / p.bw < 6);
    if (outline.length >= 2) {
      const ys = outline.map((p) => p.cy);
      const xs = outline.map((p) => p.cx);
      const rowChain = std(ys) < h * 0.14 && new Set(xs.map((v) => Math.round(v / (w * 0.16)))).size >= outline.length;
      const colChain = std(xs) < w * 0.14 && new Set(ys.map((v) => Math.round(v / (h * 0.16)))).size >= outline.length;
      if (rowChain || colChain) return ['flow'];
    }
    if (outline.length >= 3) return ['flow'];

    // 逻辑链条（标签链条）：同一水平线上有一排大小接近的短标签块
    const chips = comps.filter((p) => p.area > total * 0.0015 && p.area < total * 0.06
      && p.fill > 0.05 && p.fill < 0.5
      && p.bw > w * 0.07 && p.bw < w * 0.4
      && p.bh > h * 0.04 && p.bh < h * 0.3
      && p.cy > h * 0.2 && p.cy < h * 0.8);
    const chipRows = [];
    let chipGroup = [];
    chips.slice().sort((p, q) => p.cy - q.cy).forEach((p) => {
      if (chipGroup.length && p.cy - chipGroup[chipGroup.length - 1].cy > h * 0.05) {
        chipRows.push(chipGroup);
        chipGroup = [];
      }
      chipGroup.push(p);
    });
    if (chipGroup.length) chipRows.push(chipGroup);
    const chipRow = chipRows.sort((p, q) => q.length - p.length)[0] || [];
    if (chipRow.length >= 4 && std(chipRow.map((p) => p.bh)) < h * 0.05
      && new Set(chipRow.map((p) => Math.round(p.cx / (w * 0.12)))).size >= 3) return ['flow'];

    // 逻辑链条（浅色标签）：浅底药丸标签对比度低，用低阈值掩码再找一排等大标签
    const pills = softComps.filter((p) => p.area > total * 0.0012
      && p.fill > (p.bh < h * 0.05 ? 0.8 : 0.6) && p.fill < 0.995
      && p.bw > w * 0.05 && p.bw < w * 0.32
      && p.bh > h * 0.02 && p.bh < h * 0.2
      && p.bw / p.bh > 1.2 && p.bw / p.bh < 9
      && p.cy > h * 0.3 && p.cy < h * 0.95);
    const pillRows = [];
    let pillGroup = [];
    pills.slice().sort((p, q) => p.cy - q.cy).forEach((p) => {
      if (pillGroup.length && p.cy - pillGroup[pillGroup.length - 1].cy > h * 0.045) {
        pillRows.push(pillGroup);
        pillGroup = [];
      }
      pillGroup.push(p);
    });
    if (pillGroup.length) pillRows.push(pillGroup);
    const pillRow = pillRows.sort((p, q) => q.length - p.length)[0] || [];
    if (pillRow.length >= 4) {
      const ws = pillRow.map((p) => p.bw);
      const span = Math.max(...pillRow.map((p) => p.cx)) - Math.min(...pillRow.map((p) => p.cx));
      const sameWidth = Math.max(...ws) / Math.max(1, Math.min(...ws)) < 2.4;
      if (sameWidth && span > w * 0.4 && std(pillRow.map((p) => p.bh)) < h * 0.04) return ['flow'];
    }

    // 折线/趋势：大面积浅色填充带（面积图的填充区）
    const filledBand = big.find((p) => p.bw > w * 0.4 && p.bh > h * 0.15 && p.fill > 0.5 && p.sat > 0.03);
    if (filledBand && whiteRatio > 0.4) return ['line'];

    // 折线/趋势：存在细长且填充很低的线条（兼容带坐标轴、图例、文字混排的图表）
    const strokes = comps.filter((p) => p.fill < 0.35 && p.area > total * 0.001
      && ((p.bw > w * 0.28 && p.bh < h * 0.6) || (p.bh > h * 0.28 && p.bw < w * 0.6)));
    if (strokes.length >= 1 && whiteRatio > 0.4) return ['line'];

    // 折线/趋势：白底页面上有少量彩色线条（浅色折线可能未被墨迹掩码连通）
    let colorPx = 0;
    for (let j = 0; j < total; j++) if (sat[j] > 0.12) colorPx++;
    const colorRatio = colorPx / total;
    if (colorRatio > 0.004 && colorRatio < 0.15 && whiteRatio > 0.6 && inkRatio < 0.22) return ['line'];

    // 折线/趋势：白底 + 稀疏细长线条
    const thin = comps.find((p) => p.fill < 0.4 && (p.bw > w * 0.35 || p.bh > h * 0.35));
    if (whiteRatio > 0.5 && inkRatio < 0.2 && thin) return ['line'];

    // 插画/照片：高饱和、满版
    if (inkRatio > 0.45 && satAvg > 0.16) return ['illustration'];
    if (satAvg > 0.2 && whiteRatio < 0.45) return ['illustration'];
    return ['other'];
  }

  // 内容分类：业绩图=含博道基金产品业绩表（多行、多列对齐的数值行）；其余归为日常营销图
  function heuristicContentType(img) {
    const max = 720;
    const scale = Math.min(1, max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(16, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(16, Math.round((img.naturalHeight || 1) * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const total = w * h;

    let br = 0, bg = 0, bb = 0, n = 0;
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        const i = (y * w + x) * 4;
        br += d[i]; bg += d[i + 1]; bb += d[i + 2]; n++;
      }
    }
    const bgLum = (br / n + bg / n + bb / n) / 3;
    const ink = new Uint8Array(total);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      if (Math.abs((d[i] + d[i + 1] + d[i + 2]) / 3 - bgLum) > 38) ink[j] = 1;
    }

    const rowInk = new Int32Array(h);
    const colInk = new Int32Array(w);
    for (let y = 0; y < h; y++) {
      let cnt = 0;
      for (let x = 0; x < w; x++) {
        const v = ink[y * w + x];
        cnt += v;
        colInk[x] += v;
      }
      rowInk[y] = cnt;
    }
    let hLines = 0, vLines = 0;
    for (let y = 0; y < h; y++) if (rowInk[y] / w > 0.6) hLines++;
    for (let x = 0; x < w; x++) if (colInk[x] / h > 0.6) vLines++;

    // 全高度找文字行带（业绩表可能在顶部，也可能在图表下方）
    const rowMin = Math.max(2, Math.round(w * 0.012));
    const bands = [];
    let s = -1;
    for (let y = Math.ceil(h * 0.03); y <= h; y++) {
      const on = y < h && rowInk[y] >= rowMin;
      if (on && s < 0) s = y;
      else if (!on && s >= 0) {
        if (y - s >= 2) bands.push([s, y - 1]);
        s = -1;
      }
    }

    const gt = Math.max(2, Math.round(w * 0.014));
    const numericRows = [];
    bands.forEach(([a, b]) => {
      if (b - a + 1 > h * 0.09) return;
      const proj = new Uint8Array(w);
      for (let x = 0; x < w; x++) {
        for (let y = a; y <= b; y++) {
          if (ink[y * w + x]) { proj[x] = 1; break; }
        }
      }
      const runs = [];
      let rs = -1, last = -2;
      for (let x = 0; x < w; x++) {
        if (proj[x]) {
          if (rs < 0) rs = x;
          last = x;
        } else if (rs >= 0 && x - last > gt) {
          runs.push([rs, last]);
          rs = -1;
        }
      }
      if (rs >= 0) runs.push([rs, last]);
      if (runs.length < 4) return;
      const widths = runs.map(([p, q]) => q - p + 1).sort((p, q) => p - q);
      const gaps = [];
      for (let i = 1; i < runs.length; i++) gaps.push(runs[i][0] - runs[i - 1][1] - 1);
      gaps.sort((p, q) => p - q);
      const medW = widths[widths.length >> 1];
      const medG = gaps[gaps.length >> 1];
      const span = runs[runs.length - 1][1] - runs[0][0] + 1;
      if (medW < w * 0.015) return;
      if (medW > w * 0.16) return;
      if (medG < w * 0.02 || medG > w * 0.3) return;
      if (span < w * 0.42) return;
      numericRows.push({ y: (a + b) / 2, w: medW });
    });

    // 相邻两行数值行且列宽接近 → 业绩表（避免把正文里的两行文字当成表格）
    for (let i = 1; i < numericRows.length; i++) {
      const dy = numericRows[i].y - numericRows[i - 1].y;
      const ratio = Math.max(numericRows[i].w, numericRows[i - 1].w) / Math.max(1, Math.min(numericRows[i].w, numericRows[i - 1].w));
      if (dy <= h * 0.15 && ratio <= 1.4) return 'performance';
    }
    // 明显表格式网格（纵横线齐全）且至少有一行对齐数值 → 业绩表
    if (hLines >= 3 && vLines >= 3 && numericRows.length >= 1) return 'performance';
    return 'marketing';
  }

  async function detectMeta(asset) {
    try {
      const ai = await aiDetectMeta(asset);
      if (ai && ((ai.styles && ai.styles.length) || ai.contentType)) {
        return {
          styles: ai.styles || [],
          style: ai.style || '',
          styleSource: ai.styles && ai.styles.length ? 'ai' : '',
          contentType: ai.contentType || '',
          contentTypeSource: ai.contentType ? 'ai' : '',
        };
      }
    } catch (_) { /* 文本模型不可用或超时，走本地规则 */ }
    try {
      const img = await loadImage(asset.url);
      const styles = heuristicStyles(img);
      return {
        styles,
        style: styles[0] || '',
        styleSource: 'rule',
        contentType: heuristicContentType(img),
        contentTypeSource: 'rule',
      };
    } catch (_) {
      return { styles: ['other'], style: 'other', styleSource: 'rule', contentType: '', contentTypeSource: '' };
    }
  }

  async function autoClassifyAssets(list, silent, fields) {
    const want = Array.isArray(fields) && fields.length ? fields : ['style', 'contentType'];
    let changed = false;
    for (const asset of list || []) {
      if (!asset || state.classifying.has(asset.id)) continue;
      state.classifying.add(asset.id);
      try {
        const r = await detectMeta(asset);
        const patch = {};
        if (want.includes('style') && r.styles && r.styles.length) {
          patch.styles = r.styles;
          patch.style = r.styles[0];
          patch.styleSource = r.styleSource || 'rule';
        }
        if (want.includes('contentType') && r.contentType) {
          patch.contentType = r.contentType;
          patch.contentTypeSource = r.contentTypeSource || 'rule';
        }
        if (Object.keys(patch).length) {
          await api('/api/assets/' + encodeURIComponent(asset.id), { method: 'PATCH', body: JSON.stringify(patch) });
          changed = true;
        }
      } catch (_) { /* 忽略单张失败 */ }
      state.classifying.delete(asset.id);
    }
    if (changed && !silent) load();
  }

  async function autoClassifyUncategorized(field, btn) {
    const key = field === 'contentType' ? 'contentType' : 'style';
    let all = state.assets;
    try {
      const data = await api('/api/assets');
      if (data && Array.isArray(data.assets)) all = data.assets;
    } catch (_) { /* 退回当前列表 */ }
    const todo = all.filter((a) => !a[key]);
    if (!todo.length) {
      const original = btn.textContent;
      btn.textContent = '暂无待识别图片';
      setTimeout(() => { btn.textContent = original || '自动识别未分类'; }, 1600);
      return;
    }
    const label = btn.textContent;
    btn.disabled = true;
    for (let i = 0; i < todo.length; i += 3) {
      btn.textContent = '识别中 ' + Math.min(todo.length, i + 3) + '/' + todo.length;
      await Promise.all(todo.slice(i, i + 3).map((a) => autoClassifyAssets([a], true, [key])));
    }
    btn.disabled = false;
    btn.textContent = label || '自动识别未分类';
    load();
  }

  /* ---------- 入库确认弹窗：先自动分类预览，人工确认并可勾选补充标签 ---------- */
  const STYLE_LABELS_FALLBACK = {
    bar: '柱状图', line: '折线图', pie: '饼图', table: '表格',
    cards: '数据卡片', flow: '逻辑链条', illustration: '插画/照片', other: '其他',
  };
  const TYPE_LABELS_FALLBACK = { performance: '业绩图', marketing: '日常营销图' };

  function styleLabelMap() {
    return (state.styles && Object.keys(state.styles).length) ? state.styles : STYLE_LABELS_FALLBACK;
  }
  function typeLabelMap() {
    return (state.types && Object.keys(state.types).length) ? state.types : TYPE_LABELS_FALLBACK;
  }

  const AssetBridge = {
    confirm(payload) {
      return new Promise((resolve) => {
        const items = (payload.items || []).map((it) => Object.assign({
          styles: [], styleSource: '', contentType: '', contentTypeSource: '', touched: false,
        }, it));
        if (!items.length) { resolve([]); return; }

        const mask = document.createElement('div');
        mask.className = 'as-modal-mask';
        mask.innerHTML = ''
          + '<div class="as-confirm">'
          +   '<div class="as-confirm-head"><b>' + esc(payload.title || '确认加入素材库') + '</b>'
          +     '<p>' + esc(payload.note || '已先做自动分类，请核对后再归档；可以勾选补充标签。点图片可取消不想入库的那张。') + '</p></div>'
          +   '<div class="as-confirm-list" id="asConfirmList"></div>'
          +   '<div class="as-confirm-foot">'
          +     '<span class="as-count" id="asConfirmCount"></span>'
          +     '<button class="as-btn as-btn-ghost" id="asConfirmAll" type="button">全不选</button>'
          +     '<button class="as-btn as-btn-ghost" id="asConfirmCancel" type="button">取消</button>'
          +     '<button class="as-btn as-btn-primary" id="asConfirmOk" type="button">确认入库</button>'
          +   '</div>'
          + '</div>';
        document.body.appendChild(mask);

        const list = mask.querySelector('#asConfirmList');
        const count = mask.querySelector('#asConfirmCount');
        const allBtn = mask.querySelector('#asConfirmAll');
        const selected = new Set(items.map((_, i) => i));
        const styleOpts = styleLabelMap();
        const typeOpts = typeLabelMap();

        const renderItem = (item, i) => ''
          + '<div class="as-confirm-item' + (selected.has(i) ? ' on' : '') + '" data-i="' + i + '">'
          +   '<div class="ph"><span class="tick">✓</span><img src="' + esc(item.preview) + '" alt=""></div>'
          +   '<div class="as-ci-body">'
          +     '<div class="as-ci-head"><span class="cap">' + esc(item.label || '') + '</span>'
          +       '<span class="as-ci-state is-busy">自动识别中…</span></div>'
          +     '<div class="as-ci-tags">'
          +       '<div class="as-tag-line"><span class="as-tag-label">样式</span>'
          +         Object.keys(styleOpts).map((k) => '<label class="as-tag-check" data-style="' + esc(k) + '">'
          +           '<input type="checkbox" value="' + esc(k) + '"> ' + esc(styleOpts[k]) + '</label>').join('')
          +       '</div>'
          +       '<div class="as-tag-line"><span class="as-tag-label">类型</span>'
          +         Object.keys(typeOpts).map((k) => '<label class="as-tag-check" data-ctype="' + esc(k) + '">'
          +           '<input type="radio" name="asCtype' + i + '" value="' + esc(k) + '"> ' + esc(typeOpts[k]) + '</label>').join('')
          +       '</div>'
          +     '</div>'
          +   '</div>'
          + '</div>';

        const syncCount = () => {
          count.textContent = '已选 ' + selected.size + ' / ' + items.length + ' 张';
          allBtn.textContent = selected.size === items.length ? '全不选' : '全选';
        };

        const paintTags = (i) => {
          const item = items[i];
          const node = list.querySelector('.as-confirm-item[data-i="' + i + '"]');
          if (!node) return;
          node.querySelectorAll('.as-tag-check[data-style]').forEach((lb) => {
            const on = (item.styles || []).includes(lb.getAttribute('data-style'));
            lb.classList.toggle('on', on);
            lb.querySelector('input').checked = on;
          });
          node.querySelectorAll('.as-tag-check[data-ctype]').forEach((lb) => {
            const on = lb.getAttribute('data-ctype') === item.contentType;
            lb.classList.toggle('on', on);
            lb.querySelector('input').checked = on;
          });
          const stateEl = node.querySelector('.as-ci-state');
          stateEl.classList.remove('is-busy');
          const names = (item.styles || []).map((k) => styleOpts[k]).filter(Boolean);
          stateEl.textContent = '自动识别：' + (names.length ? names.join('、') : '未识别')
            + (item.contentType ? ' · ' + (typeOpts[item.contentType] || '') : '')
            + (item.touched ? '（已手动调整）' : '');
        };

        const bindItem = (node, i) => {
          node.addEventListener('click', (e) => {
            if (e.target.closest('.as-tag-check')) return;
            if (selected.has(i)) selected.delete(i); else selected.add(i);
            node.classList.toggle('on', selected.has(i));
            syncCount();
          });
          node.querySelectorAll('.as-tag-check[data-style]').forEach((lb) => {
            lb.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              const key = lb.getAttribute('data-style');
              const item = items[i];
              const on = !(item.styles || []).includes(key);
              const next = on ? (item.styles || []).concat(key) : (item.styles || []).filter((k) => k !== key);
              item.styles = Array.from(new Set(next));
              item.touched = true;
              paintTags(i);
            });
          });
          node.querySelectorAll('.as-tag-check[data-ctype]').forEach((lb) => {
            lb.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              const key = lb.getAttribute('data-ctype');
              const item = items[i];
              item.contentType = item.contentType === key ? '' : key;
              item.touched = true;
              paintTags(i);
            });
          });
        };

        const render = () => {
          list.innerHTML = items.map(renderItem).join('');
          list.querySelectorAll('.as-confirm-item').forEach((node) => {
            bindItem(node, Number(node.getAttribute('data-i')));
          });
          syncCount();
        };
        render();

        // 自动分类：AI 可用时优先，失败退回像素规则；用户已手动调整过的不再覆盖
        (async () => {
          const queue = items.map((_, i) => i);
          const worker = async () => {
            while (queue.length) {
              const i = queue.shift();
              let r = null;
              try { r = await detectMeta({ url: items[i].preview }); } catch (_) { r = null; }
              const item = items[i];
              if (!item.touched) {
                item.styles = (r && r.styles) ? r.styles.slice() : [];
                item.styleSource = (r && r.styleSource) || '';
                item.contentType = (r && r.contentType) || '';
                item.contentTypeSource = (r && r.contentTypeSource) || '';
              }
              paintTags(i);
            }
          };
          await Promise.all([worker(), worker(), worker()]);
        })();

        const close = (value) => { mask.remove(); resolve(value); };
        allBtn.addEventListener('click', () => {
          if (selected.size === items.length) selected.clear();
          else items.forEach((_, i) => selected.add(i));
          list.querySelectorAll('.as-confirm-item').forEach((node) => {
            node.classList.toggle('on', selected.has(Number(node.getAttribute('data-i'))));
          });
          syncCount();
        });
        mask.querySelector('#asConfirmCancel').addEventListener('click', () => close([]));
        mask.querySelector('#asConfirmOk').addEventListener('click', () => {
          const chosen = [];
          items.forEach((it, i) => {
            if (!selected.has(i)) return;
            it.styleSource = (it.styles || []).length ? (it.touched ? 'manual' : (it.styleSource || 'rule')) : '';
            it.contentTypeSource = it.contentType ? (it.touched ? 'manual' : (it.contentTypeSource || 'rule')) : '';
            chosen.push(it);
          });
          close(chosen);
        });
      });
    },

    // 留存 / 首购：candidates 来自导入接口，选中后按 md5 复制进全局库
    async forModule(source, candidates, meta = {}) {
      const list = (candidates || []).filter((c) => c && c.md5);
      if (!list.length) return [];
      const items = list.map((c) => ({
        preview: '/api/' + source + '/image/' + encodeURIComponent(c.md5),
        label: (c.product || meta.product || '') + ' · ' + (c.position || ''),
        payload: c,
      }));
      const labels = { chiying: '留存', firstbuy: '首购' };
      const selected = await AssetBridge.confirm({
        title: '把本次' + (labels[source] || '') + '底稿的图片加入素材库？',
        note: '本次识别到 ' + list.length + ' 张图片，已先做自动分类；请核对后勾选补充标签，再确认入库。',
        items,
      });
      if (!selected.length) return [];
      const payloads = selected.map((s) => Object.assign({}, s.payload, {
        styles: s.styles || [],
        style: (s.styles || [])[0] || '',
        styleSource: s.styleSource || '',
        contentType: s.contentType || '',
        contentTypeSource: s.contentTypeSource || '',
      }));
      const r = await api('/api/assets/import', {
        method: 'POST',
        body: JSON.stringify({ source, items: payloads }),
      });
      const added = r.assets || [];
      const need = added.filter((a) => !a.styles || !a.styles.length || !a.contentType);
      if (need.length) autoClassifyAssets(need);
      return added;
    },

    // 文件：拦截参考图 / 手动上传 / 裁切、改尺寸、AI 结果
    async confirmFiles(files, meta = {}) {
      const list = Array.from(files || []);
      if (!list.length) return [];
      const previews = list.map((f) => URL.createObjectURL(f));
      const items = list.map((f, i) => ({
        preview: previews[i],
        label: f.name || ('图片 ' + (i + 1)),
        payload: f,
      }));
      const selected = await AssetBridge.confirm({
        title: meta.title || '把图片加入素材库？',
        note: meta.note || '本次共 ' + list.length + ' 张图片，已先做自动分类；请核对后勾选补充标签，再确认入库。',
        items,
      });
      previews.forEach((u) => URL.revokeObjectURL(u));
      const base = Object.assign({}, meta);
      delete base.title;
      delete base.note;
      delete base.name;
      const out = [];
      for (const item of selected) {
        const m = Object.assign({}, base, {
          styles: item.styles || [],
          style: (item.styles || [])[0] || '',
          styleSource: item.styleSource || '',
          contentType: item.contentType || '',
          contentTypeSource: item.contentTypeSource || '',
        });
        out.push(await uploadBlob(item.payload, m));
      }
      const need = out.filter((a) => !a.styles || !a.styles.length || !a.contentType);
      if (need.length) autoClassifyAssets(need);
      return out;
    },

    // 单张 Blob：拦截生成结果 / 异动导出
    async confirmBlob(blob, meta = {}) {
      if (!blob) return null;
      const name = meta.name || '生成结果';
      const file = new File([blob], name + '.png', { type: blob.type || 'image/png' });
      const list = await AssetBridge.confirmFiles([file], Object.assign({
        title: '把本次生成的图片加入素材库？',
        note: '已先做自动分类，请核对后勾选补充标签，再确认入库。',
      }, meta));
      return list[0] || null;
    },
  };

  window.AssetBridge = AssetBridge;

  // 供其它模块（推产品上传图片等）复用同一套「AI 视觉 + 本地规则」自动分类
  window.AssetMeta = {
    detect: detectMeta,
    // 识别并写回素材库（样式 + 内容类型），失败时静默返回原记录
    autoTag: async function (asset) {
      if (!asset || !asset.id || !asset.url) return asset;
      try {
        const r = await detectMeta(asset);
        const patch = {};
        if (r.styles && r.styles.length) {
          patch.styles = r.styles;
          patch.style = r.style || r.styles[0];
          patch.styleSource = r.styleSource || 'rule';
        }
        if (r.contentType) {
          patch.contentType = r.contentType;
          patch.contentTypeSource = r.contentTypeSource || 'rule';
        }
        if (!Object.keys(patch).length) return asset;
        const res = await fetch('/api/assets/' + encodeURIComponent(asset.id), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const j = await res.json().catch(() => null);
        return (j && j.asset) || asset;
      } catch (e) {
        return asset;
      }
    },
  };

  // 云同步拉到别人改的素材后，就地重排列表：不刷新页面、有勾选或弹窗时不动，避免打断操作
  window.AssetsView = {
    reload: function () {
      if (!$('#asGrid')) return Promise.resolve();
      if (state.loading) return Promise.resolve();
      if (state.sel && state.sel.size) return Promise.resolve();
      if (document.querySelector('.ai-modal:not([hidden])')) return Promise.resolve();
      /* 素材库的两种弹窗（详情 .as-modal / 入库确认 .as-confirm）都是「外层 .as-modal-mask
         靠 display 开关、内层永远存在且从不带 hidden」，所以不能按内层 :not([hidden]) 判，
         否则打开过一次详情后这个判定永远命中、reload 变成永久空转。
         改判遮罩本身是否真的可见：内联 display:none 优先；.as-modal-mask 的 CSS 默认是
         display:flex，所以没有内联 display 时要落到 computed style 上再判。 */
      if (Array.prototype.some.call(document.querySelectorAll('.as-modal-mask'), function (m) {
        if (m.style.display === 'none') return false;
        var cs = window.getComputedStyle ? window.getComputedStyle(m) : null;
        if (cs && cs.display === 'none') return false;
        if (cs && cs.visibility === 'hidden') return false;
        return true;
      })) return Promise.resolve();
      return load(true);
    },
  };

  function init() {
    if (!$('#asGrid')) return;
    bindToolbar();
    bindExtras();
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
