/* 组件素材库 · 可编辑组件与整层版式
   —— 数据模型完全复用 PushTpl（组件 {tpl,content} / 整层 {shell,preset,blocks[]}），
      所以这里做出来的东西，推产品、做持营都能直接塞进楼层。
   工具：原子组件 + 5 种楼层外壳 + 字段驱动属性面板 + 画布点字改字。 */
(function () {
  'use strict';

  var root = document.getElementById('view-assets');
  if (!root) return;
  var T = window.PushTpl;
  var R = window.PushRender;
  if (!T || !R) return;

  var libPane = root.querySelector('.as-pane[data-pane="lib"]');
  if (!libPane) return;

  var q = function (s, c) { return (c || libPane).querySelector(s); };
  var qa = function (s, c) { return Array.prototype.slice.call((c || libPane).querySelectorAll(s)); };
  var esc = T.esc;

  var SWATCHES = [
    '#1F2329', '#46505F', '#8A93A3', '#FFFFFF', '#F6F8FB', '#EEF4FF',
    '#4A90E2', '#E8453C', '#B98A2E', '#2FA37C', '#7B61C4', '#151B23'
  ];
  var ALIGNS = [{ v: 'left', label: '左' }, { v: 'center', label: '中' }, { v: 'right', label: '右' }];

  function numOf(v, d) {
    var n = Number(v);
    return isFinite(n) && String(v).trim() !== '' ? n : d;
  }

  function fmtNum(v) {
    var n = Number(v);
    if (!isFinite(n)) return String(v);
    return String(Math.round(n * 100) / 100);
  }

  function pickImage(onPick) {
    var mask = el('div', 'cl-zoom');
    var card = el('div', 'cl-zoom-card cl-zoom-narrow');
    var bar = el('div', 'cl-zoom-bar');
    bar.appendChild(el('b', null, '从图片素材库选图'));
    bar.appendChild(el('span', 'cl-zoom-tag', '点一张即填入图片地址'));
    bar.appendChild(el('span', 'sp'));
    var close = el('button', 'as-btn as-btn-ghost', '关闭');
    close.type = 'button';
    bar.appendChild(close);
    card.appendChild(bar);
    var body = el('div', 'cl-asset-body');
    body.appendChild(el('div', 'cl-asset-note', '正在读取图片素材…'));
    card.appendChild(body);
    mask.appendChild(card);
    document.body.appendChild(mask);

    api('/api/assets').then(function (data) {
      var list = data.assets || [];
      body.innerHTML = '';
      if (!list.length) {
        body.appendChild(el('div', 'cl-asset-note', '图片素材库还是空的，先去「图片素材库」上传一张。'));
        return;
      }
      list.forEach(function (a) {
        var it = el('button', 'cl-asset-card');
        it.type = 'button';
        var thumb = el('div', 'cl-asset-thumb');
        var img = document.createElement('img');
        img.src = '/api/assets/file/' + encodeURIComponent(a.id);
        img.alt = a.product || '';
        img.loading = 'lazy';
        thumb.appendChild(img);
        it.appendChild(thumb);
        var meta = el('div', 'cl-asset-meta');
        meta.appendChild(el('b', null, a.product || '未分类'));
        meta.appendChild(el('span', null, a.position || a.sourceLabel || ''));
        it.appendChild(meta);
        it.addEventListener('click', function () {
          shut();
          onPick('/api/assets/file/' + encodeURIComponent(a.id));
        });
        body.appendChild(it);
      });
    }).catch(function (e) {
      body.innerHTML = '';
      body.appendChild(el('div', 'cl-asset-note', '读取素材失败：' + e.message));
    });

    function shut() { if (mask.parentNode) mask.parentNode.removeChild(mask); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') shut(); }
    document.addEventListener('keydown', onKey);
    close.addEventListener('click', shut);
    mask.addEventListener('click', function (e) { if (e.target === mask) shut(); });
  }

  /* 分类不再写死：由组件库自己新建 / 删除，服务端存在 data/complib/groups.json */

  /* 推产品的「基础」组件按中文分组，取用器里要把它们并进同一套英文分组键 */
  var BASE_GROUP_KEY = {
    '文字': 'text', '数据': 'data', '图表': 'chart', '媒体': 'media',
    '头图': 'hero', '排版': 'layout', '样式': 'style'
  };

  var state = {
    items: [],
    groups: {},
    sources: {},
    counts: {},
    group: 'all',
    q: '',
    loaded: false,
    loading: false,
    draft: null,
    saving: false,
    selBlock: null,
    hist: { stack: [], idx: -1 },
    modal: null,
    observer: null,
    libObserver: null,
    openBlocks: {},
    libSearch: '',
    libGroup: '',
    setupCollapsed: false
  };

  function groupNames() { return Object.keys(state.groups || {}); }

  /* -------- 卡片信息：用途 / 占位大小 / 使用频率（本地记忆） -------- */

  var USAGE_LABEL = {
    text: '文案排版', data: '数据展示', chart: '图表可视化', media: '图片 / 媒体',
    hero: '封面头图', style: '装饰样式', layout: '版式布局', floor: '整层版式', stack: '多层版式', custom: '自定义'
  };
  /* 取用器里的分类改成「按用途」的短标签 */
  var USAGE_KEY = 'complib_usage_v1';

  function usageOf(item) {
    if (!item) return '组件';
    if (item.kind === 'floor') return USAGE_LABEL.floor;
    return USAGE_LABEL[item.group] || '组件';
  }

  function spanText(item) {
    return Number(item && item.span) && Number(item.span) < 100 ? '半栏' : '通栏';
  }

  function sizeText(pageH) {
    var h = Number(pageH);
    if (!h) return '';
    return '约 ' + Math.round(h / 10) * 10 + 'px 高';
  }

  function cardMetaText(item, pageH) {
    return [usageOf(item), spanText(item), sizeText(pageH)].filter(Boolean).join(' · ');
  }

  function usageMap() {
    try { return JSON.parse(localStorage.getItem(USAGE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function usageCount(item) {
    if (!item) return 0;
    /* 基础组件与推送面板共用同一份使用记录，排序口径一致 */
    if (item.__base) {
      try {
        var use = JSON.parse(localStorage.getItem('push_lib_use') || '{}') || {};
        return Number(use[item.tpl]) || 0;
      } catch (e) { return 0; }
    }
    var m = usageMap();
    var hit = m[String(item.id || '')];
    return hit && Number(hit.n) || 0;
  }

  function markUsage(item) {
    if (!item) return;
    if (item.__base) {
      try {
        var use = JSON.parse(localStorage.getItem('push_lib_use') || '{}') || {};
        use[item.tpl] = (Number(use[item.tpl]) || 0) + 1;
        localStorage.setItem('push_lib_use', JSON.stringify(use));
      } catch (e) { /* 隐私模式忽略 */ }
      return;
    }
    var k = String(item.id || '');
    if (!k) return;
    var m = usageMap();
    m[k] = { n: (m[k] && Number(m[k].n) || 0) + 1, at: Date.now() };
    try { localStorage.setItem(USAGE_KEY, JSON.stringify(m)); } catch (e) { /* 隐私模式忽略 */ }
  }

  function sortByUsage(list) {
    return list.slice().sort(function (a, b) {
      var d = usageCount(b) - usageCount(a);
      if (d) return d;
      return 0;
    });
  }

  function contentText(item) {
    if (!item) return '';
    try {
      if (item.__base) return JSON.stringify(item.content || {});
      return [item.note, item.tags && item.tags.join(' ')].filter(Boolean).join(' ');
    } catch (e) { return ''; }
  }

  function updateCardMeta(root, item, pageH) {
    if (!root) return;
    var sub = root.querySelector('.cl-card-usage, .cl-pick-usage');
    if (sub) sub.textContent = cardMetaText(item, pageH);
  }

  function skeletonCards(n) {
    var out = document.createDocumentFragment();
    for (var i = 0; i < (n || 6); i++) out.appendChild(el('div', 'cl-skel'));
    return out;
  }

  /* ------------------------------- 工具 ------------------------------- */

  function el(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  var clipboard = null;
  var xbar = null;
  var xlayer = null;

  function toast(msg) {
    if (window.UI && UI.toast) return UI.toast(msg);
    var t = el('div', 'cl-toast', msg);
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); }, 1800);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2300);
  }

  async function api(path, opt) {
    var o = opt || {};
    var init = { method: o.method || 'GET', headers: {} };
    if (o.body != null) {
      init.headers['Content-Type'] = 'application/json; charset=utf-8';
      init.body = JSON.stringify(o.body);
    }
    var res = await fetch(path, init);
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || ('请求失败 ' + res.status));
    }
    return data;
  }

  function groupLabel(key) {
    var k = String(key == null ? '' : key);
    if (!k) return '未分类';
    return state.groups[k] || k;
  }

  function nameOfComp(tpl) {
    var c = T.compMap[tpl];
    return c ? c.name : tpl;
  }

  function splitTags(text) {
    return String(text || '').split(/[,，\s]+/).map(function (s) { return s.trim(); })
      .filter(Boolean).slice(0, 20);
  }

  /* ---------------------------- 多库切换 ---------------------------- */

  var PANES = { image: 1, lib: 1, style: 1 };

  function switchPane(name) {
    var target = PANES[name] ? name : 'image';
    qa('[data-pane]', root).forEach(function (p) {
      var on = p.getAttribute('data-pane') === target;
      if (p.classList.contains('as-pane')) p.hidden = !on;
    });
    var sw = root.querySelector('#asSwitch');
    if (sw) qa('button', sw).forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-pane') === target);
    });
    if (target === 'lib' && !state.loaded) load();
    try {
      window.dispatchEvent(new CustomEvent('as:pane', { detail: { pane: target } }));
    } catch (e) { /* noop */ }
  }

  /* ------------------------------ 列表 ------------------------------ */

  async function load() {
    if (state.loading) return;
    state.loading = true;
    var grid = q('#clGrid');
    if (grid && !state.items.length) {
      grid.innerHTML = '';
      grid.appendChild(skeletonCards(6));
    }
    try {
      var params = [];
      if (state.group !== 'all') params.push('group=' + encodeURIComponent(state.group));
      if (state.q) params.push('q=' + encodeURIComponent(state.q));
      var data = await api('/api/complib' + (params.length ? '?' + params.join('&') : ''));
      state.items = data.items || [];
      state.groups = data.groups || state.groups;
      state.sources = data.sources || {};
      state.counts = data.counts || {};
      state.loaded = true;
      renderGrid();
      window.dispatchEvent(new CustomEvent('complib:changed', {
        detail: { items: state.items, groups: state.groups }
      }));
    } catch (e) {
      toast('组件库加载失败：' + e.message);
    } finally {
      state.loading = false;
    }
  }

  function renderGrid() {
    var grid = q('#clGrid');
    var empty = q('#clEmpty');
    if (!grid) return;
    R.disposeCharts(grid);
    grid.innerHTML = '';
    if (!state.items.length) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    var frag = document.createDocumentFragment();
    state.items.forEach(function (item) { frag.appendChild(cardNode(item)); });
    grid.appendChild(frag);
    observeCards();
  }

  function cardNode(item) {
    var card = el('article', 'cl-card');
    card.setAttribute('data-id', item.id);

    var stage = el('div', 'cl-card-stage');
    stage.setAttribute('data-preview', '1');
    card.appendChild(stage);

    var badge = el('span', 'cl-card-badge', item.kind === 'floor' ? '整层版式' : nameOfComp(item.tpl));
    card.appendChild(badge);

    var meta = el('div', 'cl-card-meta');
    var title = el('b', null, item.name);
    var sub = el('span', 'cl-card-usage', cardMetaText(item, 0));
    meta.appendChild(title);
    meta.appendChild(sub);
    card.appendChild(meta);

    var acts = el('div', 'cl-card-acts');
    acts.appendChild(actBtn('编辑', function () { openEditorFromItem(item); }));
    acts.appendChild(actBtn('复制', async function () {
      try { await api('/api/complib/' + item.id + '/duplicate', { method: 'POST', body: {} }); toast('已复制'); load(); }
      catch (e) { toast(e.message); }
    }));
    acts.appendChild(actBtn('删除', async function () {
      if (!window.confirm('删除组件「' + item.name + '」？')) return;
      try { await api('/api/complib/' + item.id, { method: 'DELETE' }); toast('已删除'); load(); }
      catch (e) { toast(e.message); }
    }));
    card.appendChild(acts);

    card.addEventListener('click', function (e) {
      if (e.target.closest('.cl-card-acts')) return;
      openEditorFromItem(item);
    });
    return card;
  }

  function actBtn(label, fn) {
    var b = el('button', 'cl-act', label);
    b.type = 'button';
    b.addEventListener('click', function (e) { e.stopPropagation(); fn(); });
    return b;
  }

  /* --------------------------- 卡片预览渲染 --------------------------- */

  /* 整层 / 多层版式统一取层列表：多层版式存在 floors，单层版式回落到自身 blocks */
  function floorLayers(item) {
    if (!item || item.kind !== 'floor') return [];
    if (Array.isArray(item.floors) && item.floors.length) return item.floors;
    return [{ shell: item.shell || 'floor-card', preset: item.preset || '', name: item.name || '', blocks: item.blocks || [] }];
  }

  function docOfItem(item) {
    if (item.kind === 'floor') {
      return {
        floors: floorLayers(item).map(function (f, i) {
          return {
            id: 'lib-floor-' + i, tpl: f.shell || 'floor-card', preset: f.preset || '',
            freq: 'mid', lock: false,
            blocks: (f.blocks || []).map(function (b) {
              return { id: b.id || T.uid('b'), tpl: b.tpl, span: b.span || 100, content: b.content || {}, bind: T.clone(b.bind || {}), style: T.clone(b.style || {}) };
            })
          };
        })
      };
    }
    return {
      floors: [{
        id: 'lib-floor', tpl: 'floor-plain', preset: '', freq: 'mid', lock: false,
        blocks: [{ id: item.id || '__solo', tpl: item.tpl, span: item.span || 100, content: item.content || {}, bind: T.clone(item.bind || {}), style: T.clone(item.style || {}) }]
      }]
    };
  }

  function paintPreview(host, item, opts) {
    var o = opts || {};
    var editing = !!o.editing;
    var width = o.width || host.clientWidth || 320;
    R.disposeCharts(host);
    host.innerHTML = '';
    var stage = el('div', 'cl-stage');
    stage.style.width = '1080px';
    var page = el('div', 'push-page' + (editing ? ' is-edit' : ''));
    stage.appendChild(page);
    host.appendChild(stage);
    R.renderPage(page, docOfItem(item), { editing: editing });
    if (!editing && !(page.innerText || '').trim() && !page.querySelector('.ps-chart, canvas')) {
      host.appendChild(el('div', 'cl-stage-empty', '暂无内容 · 点开编辑'));
    }
    var pageH = page.scrollHeight || page.offsetHeight || 160;
    var wScale = Math.max(0.04, Math.min(1.6, width / 1080));
    var fixed = Number(o.fixed) || 0;
    /* 缩略图按卡片宽度铺满：单组件直接裁到底，整层版式才等比完整显示，
       避免以前「宽度溢出被横向切掉、内容缩成一小条」的问题。
       自由版式必须完整显示：它是一整张 1080 宽的画布，裁到底只剩顶部一条，
       卡片上就什么也认不出来了。 */
    var contain = !!o.contain || item.kind === 'floor' || item.tpl === 'free-html';
    var scale = wScale;
    if (fixed && contain) {
      var fit = pageH > 0 ? fixed / pageH : wScale;
      scale = Math.min(wScale, fit);
    }
    stage.style.transform = 'scale(' + scale + ')';
    page.style.setProperty('--push-inv', Math.min(2.6, Math.max(1, 1 / scale)).toFixed(3));
    if (fixed) {
      var usedW = 1080 * scale;
      if (usedW < width) stage.style.marginLeft = Math.round((width - usedW) / 2) + 'px';
      var usedH = pageH * scale;
      if (usedH < fixed) stage.style.marginTop = Math.round((fixed - usedH) / 2) + 'px';
      else if (usedH > fixed + 4) host.appendChild(el('span', 'cl-crop-fade'));
      host.style.height = fixed + 'px';
      if (typeof o.onSize === 'function') o.onSize(Math.round(pageH));
      return scale;
    }
    var h = pageH;
    host.style.height = Math.round(h * scale) + 'px';
    /* 缩放只影响显示、不影响布局盒；把舞台本身的占位高度也按缩放后的尺寸收紧，
       否则画布下方会多出一大截空白，滚下去像「组件没了」 */
    stage.style.height = Math.round(h * scale) + 'px';
    if (o.maxHeight && host.style.height) {
      var px = Math.round(h * scale);
      if (px > o.maxHeight) host.style.height = o.maxHeight + 'px';
    }
    /* 图片是异步加载的，先测出来的高度会偏小，加载完再复算一次，避免底部被裁掉 */
    function remeasure() {
      var ph = page.scrollHeight || page.offsetHeight || 0;
      if (!ph) return;
      var out = Math.round(ph * scale);
      if (o.maxHeight && out > o.maxHeight) out = o.maxHeight;
      if (out > 0) {
        host.style.height = out + 'px';
        stage.style.height = out + 'px';
      }
      if (typeof o.onResize === 'function') o.onResize();
    }
    var imgs = page.querySelectorAll('img');
    for (var ii = 0; ii < imgs.length; ii++) {
      if (imgs[ii].complete) continue;
      imgs[ii].addEventListener('load', remeasure);
      imgs[ii].addEventListener('error', remeasure);
    }
    if (window.requestAnimationFrame) window.requestAnimationFrame(remeasure);
    return scale;
  }

  function observeCards() {
    if (!('IntersectionObserver' in window)) {
      qa('[data-preview]').forEach(function (host) {
        var card = host.closest('[data-id]');
        var item = state.items.find(function (x) { return x.id === (card && card.getAttribute('data-id')); });
        if (item) paintPreview(host, item, { fixed: 176, onSize: function (h) { updateCardMeta(card, item, h); } });
      });
      return;
    }
    if (!state.observer) {
      state.observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var host = en.target;
          var card = host.closest('[data-id]');
          var id = card && card.getAttribute('data-id');
          var item = id ? state.items.find(function (x) { return x.id === id; }) : null;
          if (!item) return;
          if (en.isIntersecting) {
            if (!host.getAttribute('data-painted')) {
              paintPreview(host, item, { fixed: 176, onSize: function (h) { updateCardMeta(card, item, h); } });
              host.setAttribute('data-painted', '1');
            }
          } else if (host.getAttribute('data-painted')) {
            R.disposeCharts(host);
            host.innerHTML = '';
            host.removeAttribute('data-painted');
            host.style.height = '';
          }
        });
      }, { root: null, rootMargin: '220px', threshold: 0.01 });
    }
    qa('[data-preview]').forEach(function (h) { state.observer.observe(h); });
  }

  /* ----------------------------- 大图预览 ----------------------------- */

  /* 取用器里的大图预览：先看清再插入 */
  function openEntryPreview(item, onUse) {
    var mask = el('div', 'cl-zoom');
    var card = el('div', 'cl-zoom-card cl-zoom-preview');
    var bar = el('div', 'cl-zoom-bar');
    var info = el('div', 'cl-zoom-info');
    info.appendChild(el('b', null, item.name));
    info.appendChild(el('span', 'cl-zoom-tag', usageOf(item) + ' · ' + spanText(item)));
    bar.appendChild(info);
    bar.appendChild(el('span', 'sp'));
    var use = el('button', 'as-btn as-btn-primary', '插入到画布');
    var close = el('button', 'as-btn as-btn-ghost', '关闭');
    use.type = close.type = 'button';
    bar.appendChild(use);
    bar.appendChild(close);

    var body = el('div', 'cl-preview-body');
    var host = el('div', 'cl-preview-host');
    body.appendChild(host);
    card.appendChild(bar);
    card.appendChild(body);
    mask.appendChild(card);
    document.body.appendChild(mask);

    function shut() {
      R.disposeCharts(host);
      document.removeEventListener('keydown', onKey);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
    }
    function onKey(e) { if (e.key === 'Escape') shut(); }
    document.addEventListener('keydown', onKey);
    mask.addEventListener('click', function (e) { if (e.target === mask) shut(); });
    close.addEventListener('click', shut);
    use.addEventListener('click', function () { shut(); if (onUse) onUse(); });

    requestAnimationFrame(function () {
      var w = Math.max(320, Math.min(920, card.clientWidth - 32));
      host.style.width = w + 'px';
      paintPreview(host, item, { width: w });
    });
  }

  /* --------------------------- 形状转换工具 --------------------------- */

  function rowsToText(tpl, arr) {
    arr = arr || [];
    return arr.map(function (r) {
      if (tpl === 'table-ck') return [r.k].concat(r.vals || []).join(', ');
      if (tpl === 'chart-radar') return [r.name, r.value].join(', ');
      if (r.values && r.values.length != null) return [r.name].concat(r.values).join(', ');
      if (r.value != null) return [r.name, r.value].join(', ');
      if (r.k != null) return [r.k, r.v].join(', ');
      return String(r.name || '');
    }).join('\n');
  }

  function textToRows(tpl, txt) {
    var out = [];
    String(txt || '').split('\n').forEach(function (line) {
      if (!line.trim()) return;
      var parts = line.split(',');
      var name = (parts[0] || '').trim();
      var rest = parts.slice(1).map(function (s) { return s.trim(); }).filter(function (s) { return s !== ''; });
      if (tpl === 'table-ck') out.push({ k: name, vals: parts.slice(1).map(function (s) { return s.trim(); }) });
      else if (tpl === 'chart-radar') out.push({ name: name, value: rest.join('/') });
      else if (tpl === 'chart-donut') out.push({ name: name, value: Number(rest[0]) || 0 });
      else if (tpl === 'chart-bar' || tpl === 'chart-line') {
        out.push({ name: name, values: rest.map(function (s) { var n = Number(s); return isFinite(n) ? n : 0; }) });
      } else out.push({ name: name, value: rest.join(', ') });
    });
    return out;
  }

  /* ---------------------------- 属性面板 ---------------------------- */

  function bindReg(key) {
    return new RegExp('^' + String(key).replace(/\./g, '\\.') + '\\.(\\d+)(?:\\.(.+))?$');
  }

  /* 数组删/移/换序时，把 bind 里的下标一起搬走，避免绑到别的行 */
  function bindArrayShift(block, key, mapper) {
    if (!block || !block.bind) return;
    var re = bindReg(key);
    var out = {};
    Object.keys(block.bind).forEach(function (p) {
      var m = p.match(re);
      if (!m) { out[p] = block.bind[p]; return; }
      var ni = mapper(Number(m[1]));
      if (ni == null) return;
      out[key + '.' + ni + (m[2] ? '.' + m[2] : '')] = block.bind[p];
    });
    block.bind = out;
  }

  /* 复制某一行时，把该行的 bind 一起复制到新行 */
  function bindArrayCopy(block, key, i) {
    if (!block || !block.bind) return;
    var re = bindReg(key);
    var out = {};
    Object.keys(block.bind).forEach(function (p) {
      var m = p.match(re);
      if (!m) { out[p] = block.bind[p]; return; }
      var j = Number(m[1]);
      var tail = m[2] ? '.' + m[2] : '';
      if (j === i) {
        out[p] = block.bind[p];
        out[key + '.' + (i + 1) + tail] = block.bind[p];
      } else {
        out[key + '.' + (j > i ? j + 1 : j) + tail] = block.bind[p];
      }
    });
    block.bind = out;
  }

  function rowOps(list, i, onChange, onCopy) {
    var ops = el('div', 'cl-row-ops');
    var mk = function (icon, title, fn, danger) {
      var b = el('button', 'cl-icon' + (danger ? ' is-danger' : ''), icon);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', fn);
      ops.appendChild(b);
    };
    mk('↑', '上移', function () {
      if (i <= 0) return;
      var t = list[i - 1]; list[i - 1] = list[i]; list[i] = t;
      onChange('up', i);
    });
    mk('↓', '下移', function () {
      if (i >= list.length - 1) return;
      var t = list[i + 1]; list[i + 1] = list[i]; list[i] = t;
      onChange('down', i);
    });
    mk('⧉', '复制这一行', function () { onCopy(i); });
    mk('×', '删除这一行', function () { onChange('del', i); }, true);
    return ops;
  }

  /* 标签数组：每个标签单独一行，可改、删、复制、上下移动 */
  function tagsField(f, content, after, block) {
    var list = T.getPath(content, f.k);
    if (!Array.isArray(list)) {
      list = String(content.text || '').split(/[，,、|｜\/\s]+/).filter(function (s) { return s.trim(); });
      T.setPath(content, f.k, list);
    }
    var box = el('div', 'cl-rows');
    var commit = function (light) { T.setPath(content, f.k, list); after(light); };

    list.forEach(function (v, i) {
      var row = el('div', 'cl-row');
      var inp = document.createElement('input');
      inp.type = 'text';
      inp.value = v == null ? '' : String(v);
      inp.placeholder = '标签 ' + (i + 1);
      inp.addEventListener('input', function () { list[i] = inp.value; after(true); });
      row.appendChild(inp);
      row.appendChild(rowOps(list, i, function (act, idx) {
        if (act === 'del') {
          list.splice(idx, 1);
          bindArrayShift(block, f.k, function (j) {
            if (j === idx) return null;
            return j > idx ? j - 1 : j;
          });
        } else if (act === 'up') {
          bindArrayShift(block, f.k, function (j) {
            if (j === idx) return idx - 1;
            if (j === idx - 1) return idx;
            return j;
          });
        } else if (act === 'down') {
          bindArrayShift(block, f.k, function (j) {
            if (j === idx) return idx + 1;
            if (j === idx + 1) return idx;
            return j;
          });
        }
        commit(false);
      }, function (idx) {
        list.splice(idx + 1, 0, list[idx]);
        bindArrayCopy(block, f.k, idx);
        commit(false);
      }));
      box.appendChild(row);
    });

    var add = el('button', 'cl-row-add', '+ 加一个标签');
    add.type = 'button';
    add.addEventListener('click', function () { list.push('新标签'); commit(false); });
    box.appendChild(add);

    var wrap = el('div', 'cl-rows-wrap');
    wrap.appendChild(box);
    wrap.appendChild(el('div', 'cl-hint', f.hint || '每个标签都能单独改、删、复制和上下移动。'));
    return wrap;
  }

  var EL_TYPES = [
    { v: 'text', label: '文本' },
    { v: 'num', label: '数字' },
    { v: 'tag', label: '标签' },
    { v: 'bar', label: '进度条' },
    { v: 'line', label: '分隔线' },
    { v: 'img', label: '图片' }
  ];

  function elementsField(f, content, after, block) {
    var list = T.getPath(content, f.k);
    if (!Array.isArray(list)) { list = []; T.setPath(content, f.k, list); }
    var wrap = el('div', 'cl-els');
    var commit = function (light) { T.setPath(content, f.k, list); after(light); };

    var mini = function (lab, node) {
      var w = el('label', 'cl-mini-f');
      w.appendChild(el('span', null, lab));
      w.appendChild(node);
      return w;
    };
    var txt = function (obj, key, ph) {
      var i = document.createElement('input');
      i.type = 'text';
      i.value = obj[key] != null ? obj[key] : '';
      i.placeholder = ph || '';
      i.addEventListener('input', function () {
        if (i.value) obj[key] = i.value;
        else delete obj[key];
        after(true);
      });
      return i;
    };
    var nmin = function (obj, key, min, max, step, def) {
      var i = document.createElement('input');
      i.type = 'number';
      i.min = min; i.max = max; i.step = step;
      i.value = obj[key] != null ? obj[key] : (def != null ? def : '');
      i.addEventListener('input', function () {
        var v = i.value === '' ? null : Number(i.value);
        if (v == null || !isFinite(v)) delete obj[key];
        else obj[key] = Math.min(max, Math.max(min, v));
        after(true);
      });
      return i;
    };
    var col = function (obj, key, def) {
      var box = el('div', 'cl-mini-row');
      var i = document.createElement('input');
      i.type = 'color';
      i.value = /^#[0-9a-fA-F]{6}$/.test(obj[key] || '') ? obj[key] : (def || '#4A90E2');
      i.addEventListener('input', function () { obj[key] = String(i.value).toUpperCase(); after(true); });
      var none = el('button', 'cl-mini-none', '无');
      none.type = 'button';
      none.title = '不设颜色（跟随默认）';
      none.addEventListener('click', function () { delete obj[key]; after(true); });
      box.appendChild(i);
      box.appendChild(none);
      return box;
    };
    var sel = function (obj, key, opts, def) {
      var s = document.createElement('select');
      opts.forEach(function (o) {
        var op = document.createElement('option');
        op.value = o.v;
        op.textContent = o.label;
        s.appendChild(op);
      });
      s.value = obj[key] != null && obj[key] !== '' ? String(obj[key]) : String(def || opts[0].v);
      s.addEventListener('change', function () { obj[key] = s.value; after(true); });
      return s;
    };

    if (!list.length) {
      wrap.appendChild(el('div', 'cl-hint', '画布还是空的，下面加一个元素。'));
    }

    list.forEach(function (e, i) {
      var card = el('div', 'cl-el');
      var head = el('div', 'cl-el-head');
      var typeSel = document.createElement('select');
      typeSel.className = 'cl-el-type';
      EL_TYPES.forEach(function (o) {
        var op = document.createElement('option');
        op.value = o.v;
        op.textContent = o.label;
        typeSel.appendChild(op);
      });
      typeSel.value = e.t || 'text';
      typeSel.addEventListener('change', function () {
        e.t = typeSel.value;
        if (e.t === 'line' && e.thick == null) e.thick = 2;
        if (e.t === 'bar' && e.n == null) e.n = 60;
        if (e.t === 'num' && e.size == null) e.size = 64;
        if (e.t === 'tag' && e.radius == null) e.radius = 999;
        if (e.t === 'img' && e.radius == null) e.radius = 12;
        commit(false);
      });
      head.appendChild(typeSel);
      head.appendChild(el('span', 'cl-el-name', '元素 ' + (i + 1)));
      head.appendChild(rowOps(list, i, function (act, idx) {
        if (act === 'del') {
          list.splice(idx, 1);
          bindArrayShift(block, f.k, function (j) {
            if (j === idx) return null;
            return j > idx ? j - 1 : j;
          });
        } else if (act === 'up') {
          bindArrayShift(block, f.k, function (j) {
            if (j === idx) return idx - 1;
            if (j === idx - 1) return idx;
            return j;
          });
        } else if (act === 'down') {
          bindArrayShift(block, f.k, function (j) {
            if (j === idx) return idx + 1;
            if (j === idx + 1) return idx;
            return j;
          });
        }
        commit(false);
      }, function (idx) {
        list.splice(idx + 1, 0, T.clone(list[idx] || {}));
        bindArrayCopy(block, f.k, idx);
        commit(false);
      }));
      card.appendChild(head);

      var body = el('div', 'cl-el-body');
      var t = e.t || 'text';
      if (t === 'text' || t === 'num') {
        body.appendChild(mini('文字', txt(e, 'v', t === 'num' ? '86' : '写点什么')));
        body.appendChild(mini('字号', nmin(e, 'size', 10, 180, 1, t === 'num' ? 64 : 30)));
        body.appendChild(mini('字重', sel(e, 'weight', [
          { v: '400', label: '常规' }, { v: '500', label: '中等' },
          { v: '600', label: '半粗' }, { v: '700', label: '粗' }, { v: '800', label: '特粗' }
        ], t === 'num' ? '800' : '600')));
        body.appendChild(mini('字体', sel(e, 'font', T.FONT_OPTS || [{ v: '', label: '系统默认' }], '')));
        body.appendChild(mini('颜色', col(e, 'color', t === 'num' ? '#E8453C' : '#1F2329')));
        body.appendChild(mini('对齐', sel(e, 'align', ALIGNS, 'left')));
        body.appendChild(mini('宽度%', nmin(e, 'w', 10, 100, 1, 100)));
        if (t === 'text') {
          body.appendChild(mini('行高', nmin(e, 'lh', 1, 3, 0.05, 1.55)));
          body.appendChild(mini('底色', col(e, 'bg', '#F6F8FB')));
          body.appendChild(mini('圆角', nmin(e, 'radius', 0, 40, 2, 0)));
          body.appendChild(mini('内边距', nmin(e, 'pad', 0, 64, 2, 0)));
        }
      } else if (t === 'tag') {
        body.appendChild(mini('文字', txt(e, 'v', '标签')));
        body.appendChild(mini('字号', nmin(e, 'size', 10, 48, 1, 17)));
        body.appendChild(mini('字体', sel(e, 'font', T.FONT_OPTS || [{ v: '', label: '系统默认' }], '')));
        body.appendChild(mini('文字色', col(e, 'color', '#3C6FB0')));
        body.appendChild(mini('底色', col(e, 'bg', '#EEF4FF')));
        body.appendChild(mini('圆角', nmin(e, 'radius', 0, 999, 1, 999)));
        body.appendChild(mini('对齐', sel(e, 'align', ALIGNS, 'left')));
      } else if (t === 'bar') {
        body.appendChild(mini('说明文字', txt(e, 'v', '占比说明')));
        body.appendChild(mini('百分比', nmin(e, 'n', 0, 100, 1, 60)));
        body.appendChild(mini('颜色', col(e, 'color', '#4A90E2')));
        body.appendChild(mini('宽度%', nmin(e, 'w', 10, 100, 1, 100)));
      } else if (t === 'line') {
        body.appendChild(mini('粗细', nmin(e, 'thick', 1, 12, 1, 2)));
        body.appendChild(mini('颜色', col(e, 'color', '#E4E8EF')));
        var dashWrap = el('label', 'cl-mini-f');
        dashWrap.appendChild(el('span', null, '虚线'));
        var dash = document.createElement('input');
        dash.type = 'checkbox';
        dash.checked = !!e.dashed;
        dash.addEventListener('change', function () { e.dashed = dash.checked; after(true); });
        dashWrap.appendChild(dash);
        body.appendChild(dashWrap);
      } else if (t === 'img') {
        body.appendChild(mini('图片地址', txt(e, 'src', 'https://…')));
        body.appendChild(mini('描述', txt(e, 'alt', '图片说明')));
        body.appendChild(mini('圆角', nmin(e, 'radius', 0, 40, 2, 12)));
        body.appendChild(mini('宽度%', nmin(e, 'w', 10, 100, 1, 100)));
      }
      if (body.childNodes.length) card.appendChild(body);
      wrap.appendChild(card);
    });

    var addRow = el('div', 'cl-el-add');
    var addType = document.createElement('select');
    EL_TYPES.forEach(function (o) {
      var op = document.createElement('option');
      op.value = o.v;
      op.textContent = o.label;
      addType.appendChild(op);
    });
    var addBtn = el('button', 'cl-row-add', '+ 添加元素');
    addBtn.type = 'button';
    addBtn.addEventListener('click', function () {
      var t = addType.value;
      var fresh = { t: t, align: 'left', w: 100 };
      if (t === 'text') { fresh.v = '新的文本'; fresh.size = 28; fresh.weight = 600; fresh.color = '#1F2329'; }
      else if (t === 'num') { fresh.v = '86'; fresh.size = 64; fresh.weight = 800; fresh.color = '#E8453C'; }
      else if (t === 'tag') { fresh.v = '新标签'; fresh.size = 17; fresh.color = '#3C6FB0'; fresh.bg = '#EEF4FF'; fresh.radius = 999; }
      else if (t === 'bar') { fresh.v = '占比说明'; fresh.n = 60; fresh.color = '#4A90E2'; }
      else if (t === 'line') { fresh.thick = 2; fresh.color = '#E4E8EF'; }
      else if (t === 'img') { fresh.src = ''; fresh.alt = ''; fresh.radius = 12; }
      list.push(fresh);
      commit(false);
    });
    addRow.appendChild(addType);
    addRow.appendChild(addBtn);
    wrap.appendChild(addRow);
    wrap.appendChild(el('div', 'cl-hint', f.hint || '每个元素都能单独改、删、复制、上下移动。'));
    return wrap;
  }

  function fieldNode(comp, f, content, after, block) {
    var wrap = el('div', 'ps-field');
    var lab = el('label', null, f.label);
    wrap.appendChild(lab);
    var val = T.getPath(content, f.k);

    /* 图表数据表：像 Excel 一样一行一个分类，一列一个系列，右侧色块逐柱取色 */
    if (f.type === 'chartrows') {
      var crRows = T.getPath(content, f.k);
      if (!Array.isArray(crRows)) { crRows = []; T.setPath(content, f.k, crRows); }
      var crAsVal = f.shape === 'value';
      var crSns = T.getPath(content, 'series');
      if (!Array.isArray(crSns) || !crSns.length) crSns = ['系列一'];
      var crCols = T.getPath(content, 'colors');
      if (!Array.isArray(crCols)) crCols = [];
      var crSingle = crAsVal || crSns.length === 1;
      var crSeriesMode = f.colorScope === 'series';
      var crCommit = function (light) {
        T.setPath(content, f.k, crRows);
        if (!crAsVal) {
          crSns = crSns.map(function (s, si) { return String(s == null ? '' : s).trim() || ('系列' + (si + 1)); });
          T.setPath(content, 'series', crSns);
        }
        T.setPath(content, 'colors', crCols);
        after(light);
      };
      var crBox = el('div', 'cl-crow-box');
      crBox.title = '可以直接从 Excel 复制整块，粘贴到这里';

      if (!crAsVal && (crSeriesMode || crSns.length > 1)) {
        var crSer = el('div', 'cl-crow-series');
        crSns.forEach(function (sn, si) {
          var sItem = el('div', 'cl-crow-sitem');
          var sInp = document.createElement('input');
          sInp.type = 'text';
          sInp.className = 'cl-crow-sname';
          sInp.value = sn;
          sInp.placeholder = '系列 ' + (si + 1);
          sInp.title = '系列名（多系列时用于图例与整列配色）';
          sInp.addEventListener('input', function () { crSns[si] = sInp.value; after(true); });
          sInp.addEventListener('change', function () { crCommit(false); });
          sItem.appendChild(sInp);
          var sPick = document.createElement('input');
          sPick.type = 'color';
          sPick.className = 'cl-crow-scolor';
          sPick.value = /^#[0-9a-fA-F]{6}$/.test(crCols[si] || '') ? crCols[si] : '#2F6FD0';
          sPick.title = '这一整列的颜色；双击恢复自动配色';
          sPick.addEventListener('input', function () { crCols[si] = String(sPick.value).toUpperCase(); after(true); });
          sPick.addEventListener('dblclick', function () { crCols[si] = ''; crCommit(false); });
          sItem.appendChild(sPick);
          if (crSns.length > 1) {
            var sDel = el('button', 'cl-icon is-danger', '×');
            sDel.type = 'button';
            sDel.title = '删掉这个系列';
            sDel.addEventListener('click', function () {
              crSns.splice(si, 1);
              crCols.splice(si, 1);
              crRows.forEach(function (r) { if (Array.isArray(r.values)) r.values.splice(si, 1); });
              crCommit(false);
            });
            sItem.appendChild(sDel);
          }
          crSer.appendChild(sItem);
        });
        crBox.appendChild(crSer);
      }

      crRows.forEach(function (item, i) {
        if (!item || typeof item !== 'object') { item = {}; crRows[i] = item; }
        var card = el('div', 'cl-crow');
        var line = el('div', 'cl-crow-top');
        var nm = document.createElement('input');
        nm.type = 'text';
        nm.className = 'cl-crow-name';
        nm.value = item.name != null ? item.name : '';
        nm.placeholder = crAsVal ? '名称，如 电子' : '分类，如 2024';
        nm.addEventListener('input', function () { item.name = nm.value; after(true); });
        nm.addEventListener('change', function () { crCommit(true); });
        line.appendChild(nm);

        if (crSingle) {
          var vIn = document.createElement('input');
          vIn.type = 'number';
          vIn.className = 'cl-crow-val';
          vIn.step = 'any';
          vIn.placeholder = crAsVal ? (f.valueLabel || '数值') : '数值';
          var curV = crAsVal ? item.value : (item.values || [])[0];
          vIn.value = (curV == null || curV === '') ? '' : curV;
          vIn.addEventListener('input', function () {
            var n = vIn.value === '' ? null : Number(vIn.value);
            if (n != null && !isFinite(n)) n = null;
            if (crAsVal) item.value = n;
            else { if (!Array.isArray(item.values)) item.values = []; item.values[0] = n; }
            after(true);
          });
          line.appendChild(vIn);

          if (!crSeriesMode) {
            var pick = document.createElement('input');
            pick.type = 'color';
            pick.className = 'cl-crow-color';
            pick.value = /^#[0-9a-fA-F]{6}$/.test(crCols[i] || '') ? crCols[i] : '#2F6FD0';
            pick.title = crAsVal ? '这一块的颜色；双击恢复自动配色' : '这一根柱子的颜色；双击恢复自动配色';
            pick.addEventListener('input', function () { crCols[i] = String(pick.value).toUpperCase(); after(true); });
            pick.addEventListener('dblclick', function () { crCols[i] = ''; crCommit(false); });
            line.appendChild(pick);
          }
        }

        line.appendChild(rowOps(crRows, i, function (act, idx) {
          if (act === 'del') {
            crRows.splice(idx, 1);
            crCols.splice(idx, 1);
            bindArrayShift(block, f.k, function (j) { return j === idx ? null : (j > idx ? j - 1 : j); });
          } else if (act === 'up') {
            var cu = crCols[idx - 1]; crCols[idx - 1] = crCols[idx]; crCols[idx] = cu;
            bindArrayShift(block, f.k, function (j) {
              if (j === idx) return idx - 1;
              if (j === idx - 1) return idx;
              return j;
            });
          } else if (act === 'down') {
            var cd = crCols[idx + 1]; crCols[idx + 1] = crCols[idx]; crCols[idx] = cd;
            bindArrayShift(block, f.k, function (j) {
              if (j === idx) return idx + 1;
              if (j === idx + 1) return idx;
              return j;
            });
          }
          crCommit(false);
        }, function (idx) {
          crRows.splice(idx + 1, 0, T.clone(crRows[idx] || {}));
          crCols.splice(idx + 1, 0, crCols[idx] || '');
          bindArrayCopy(block, f.k, idx);
          crCommit(false);
        }));
        card.appendChild(line);

        if (!crSingle) {
          var vals = el('div', 'cl-crow-vals');
          crSns.forEach(function (sn, si) {
            var vi = document.createElement('input');
            vi.type = 'number';
            vi.step = 'any';
            vi.placeholder = sn;
            var cv = (item.values || [])[si];
            vi.value = (cv == null || cv === '') ? '' : cv;
            vi.addEventListener('input', function () {
              if (!Array.isArray(item.values)) item.values = [];
              var n2 = vi.value === '' ? null : Number(vi.value);
              item.values[si] = (n2 != null && isFinite(n2)) ? n2 : null;
              after(true);
            });
            vals.appendChild(vi);
          });
          card.appendChild(vals);
        }
        crBox.appendChild(card);
      });

      var crAdd = el('button', 'cl-row-add', '+ 加一行');
      crAdd.type = 'button';
      crAdd.addEventListener('click', function () {
        var fresh = { name: '' };
        if (crAsVal) fresh.value = null;
        else { fresh.values = []; crSns.forEach(function () { fresh.values.push(null); }); }
        crRows.push(fresh);
        crCommit(false);
      });
      crBox.appendChild(crAdd);

      if (!crAsVal) {
        var crAddS = el('button', 'cl-row-add', '+ 加一个系列');
        crAddS.type = 'button';
        crAddS.addEventListener('click', function () {
          crSns.push('系列' + (crSns.length + 1));
          crRows.forEach(function (r) { if (!Array.isArray(r.values)) r.values = []; r.values.push(null); });
          crCommit(false);
        });
        crBox.appendChild(crAddS);
      }

      crBox.addEventListener('paste', function (ev) {
        var cd = ev.clipboardData || window.clipboardData;
        var txt = cd ? cd.getData('text') : '';
        if (!txt || (txt.indexOf('\t') < 0 && txt.indexOf('\n') < 0)) return;
        ev.preventDefault();
        var lines = txt.replace(/\r/g, '').split('\n').filter(function (l) { return l.trim() !== ''; });
        if (lines.length && lines[0].indexOf('\t') >= 0) {
          var probe = lines[0].split('\t').slice(1);
          var numHit = probe.some(function (x) { return /^[-+]?[\d.]/.test(String(x).trim()); });
          if (!numHit) lines.shift();
        }
        var next = lines.map(function (l, ri) {
          var cells = l.split('\t').map(function (x) { return x.trim(); });
          var it = { name: cells[0] || '' };
          var rest = cells.slice(1);
          if (crAsVal) {
            var n1 = parseFloat(String(rest[0] == null ? '' : rest[0]).replace(/[,%\s]/g, ''));
            it.value = isFinite(n1) ? n1 : null;
          } else {
            it.values = crSns.map(function (sn, si) {
              var n2 = parseFloat(String(rest[si] == null ? '' : rest[si]).replace(/[,%\s]/g, ''));
              return isFinite(n2) ? n2 : null;
            });
          }
          var prev = crRows[ri];
          if (prev && typeof prev === 'object') {
            Object.keys(prev).forEach(function (k) { if (it[k] === undefined) it[k] = prev[k]; });
          }
          return it;
        });
        if (!next.length) return;
        crRows.length = 0;
        next.forEach(function (r) { crRows.push(r); });
        crCommit(false);
      });

      wrap.appendChild(crBox);
      wrap.appendChild(el('div', 'cl-hint', f.hint || '每行一个分类、每个系列一列；右侧色块可直接取色；支持从 Excel 整块粘贴。'));
      return wrap;
    }

    if (f.type === 'lines') {
      if (f.csv) {
        var ta = document.createElement('textarea');
        ta.spellcheck = false;
        ta.value = rowsToText(comp.key, val || []);
        var timer = null;
        ta.addEventListener('input', function () {
          if (timer) clearTimeout(timer);
          timer = setTimeout(function () {
            var prev = T.getPath(content, f.k) || [];
            var next = textToRows(comp.key, ta.value);
            next.forEach(function (r, i) {
              var p = prev[i];
              if (!p) return;
              Object.keys(p).forEach(function (k) { if (r[k] === undefined) r[k] = p[k]; });
            });
            T.setPath(content, f.k, next);
            after(true);
          }, 180);
        });
        wrap.appendChild(ta);
        wrap.appendChild(el('div', 'cl-hint', f.hint || '每行一条：名称, 数值, 数值…'));
        return wrap;
      }

      var cols = f.cols || [];
      var heads = f.heads || cols;
      var arr = Array.isArray(val) ? val : [];
      var box = el('div', 'cl-rows');
      var commit = function (light) {
        T.setPath(content, f.k, arr);
        after(light);
      };
      arr.forEach(function (item, i) {
        var row = el('div', 'cl-row');
        cols.forEach(function (col, ci) {
          var inp = document.createElement('input');
          inp.type = 'text';
          inp.value = item && item[col] != null ? item[col] : '';
          inp.placeholder = heads[ci] || col;
          inp.addEventListener('input', function () {
            if (!item) return;
            item[col] = inp.value;
            after(true);
          });
          row.appendChild(inp);
        });
        row.appendChild(rowOps(arr, i, function (act, idx) {
          if (act === 'del') {
            arr.splice(idx, 1);
            bindArrayShift(block, f.k, function (j) {
              if (j === idx) return null;
              return j > idx ? j - 1 : j;
            });
          } else if (act === 'up') {
            bindArrayShift(block, f.k, function (j) {
              if (j === idx) return idx - 1;
              if (j === idx - 1) return idx;
              return j;
            });
          } else if (act === 'down') {
            bindArrayShift(block, f.k, function (j) {
              if (j === idx) return idx + 1;
              if (j === idx + 1) return idx;
              return j;
            });
          }
          commit(false);
        }, function (idx) {
          arr.splice(idx + 1, 0, T.clone(arr[idx] || {}));
          bindArrayCopy(block, f.k, idx);
          commit(false);
        }));
        box.appendChild(row);
      });
      var add = el('button', 'cl-row-add', '+ 加一行');
      add.type = 'button';
      add.addEventListener('click', function () {
        var obj = {};
        cols.forEach(function (c) { obj[c] = ''; });
        arr.push(obj);
        commit(false);
      });
      box.appendChild(add);
      wrap.appendChild(box);
      wrap.appendChild(el('div', 'cl-hint', f.hint || (heads.join(' / '))));
      return wrap;
    }

    if (f.type === 'elements') {
      wrap.appendChild(elementsField(f, content, after, block));
      return wrap;
    }

    if (f.type === 'tags') {
      wrap.appendChild(tagsField(f, content, after, block));
      return wrap;
    }

    if (f.type === 'area') {
      var area = document.createElement('textarea');
      area.value = val == null ? '' : String(val);
      area.spellcheck = false;
      var t2 = null;
      area.addEventListener('input', function () {
        if (t2) clearTimeout(t2);
        t2 = setTimeout(function () { T.setPath(content, f.k, area.value); after(true); }, 180);
      });
      wrap.appendChild(area);
      if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
      return wrap;
    }

    /* 下拉选择：字体 / 线型 / 裁切方式 … */
    if (f.type === 'select') {
      var sel = document.createElement('select');
      (f.options || []).forEach(function (o) {
        var op = document.createElement('option');
        op.value = o && o.v != null ? o.v : o;
        op.textContent = o && o.label != null ? o.label : String(op.value);
        sel.appendChild(op);
      });
      sel.value = val == null || val === '' ? (f.def != null ? String(f.def) : '') : String(val);
      sel.addEventListener('change', function () {
        T.setPath(content, f.k, sel.value);
        after(true);
      });
      wrap.appendChild(sel);
      if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
      return wrap;
    }

    /* 数字滑杆：字号 / 圆角 / 行高 / 高度 …
       拖动滑块与直接输入数字两条路都通，像 Excel 一样想填几就是几 */
    if (f.type === 'range') {
      var min = f.min != null ? f.min : 0;
      var max = f.max != null ? f.max : 100;
      var step = f.step != null ? f.step : 1;
      var start = numOf(val, numOf(f.def, min));
      var row = el('div', 'cl-ctl cl-ctl-range');
      var rg = document.createElement('input');
      rg.type = 'range';
      rg.min = min;
      rg.max = max;
      rg.step = step;
      rg.value = Math.min(max, Math.max(min, start));
      var box = document.createElement('input');
      box.type = 'number';
      box.className = 'cl-num';
      box.min = min;
      box.max = max;
      box.step = step;
      box.value = fmtNum(rg.value);
      box.title = '可直接输入数字' + (f.unit ? '（单位：' + String(f.unit).trim() + '）' : '');
      var snap = function (v) {
        var n = Number(v);
        if (!isFinite(n)) return null;
        n = Math.min(max, Math.max(min, n));
        n = Math.round(n / step) * step;
        return Math.round(n * 1000) / 1000;
      };
      var paint = function (v, fromBox) {
        var n = snap(v);
        if (n == null) return;
        rg.value = String(n);
        if (!fromBox) box.value = fmtNum(n);
        T.setPath(content, f.k, n);
        after(true);
      };
      rg.addEventListener('input', function () { paint(rg.value, false); });
      box.addEventListener('input', function () {
        var raw = String(box.value == null ? '' : box.value).trim();
        if (!raw || raw === '-' || raw === '.' || raw === '-.') return;
        paint(raw, true);
      });
      box.addEventListener('change', function () {
        var n = snap(box.value);
        if (n == null) { box.value = fmtNum(rg.value); return; }
        box.value = fmtNum(n);
        paint(n, true);
      });
      row.appendChild(rg);
      row.appendChild(box);
      if (f.unit) row.appendChild(el('span', 'cl-ctl-unit', String(f.unit).trim()));
      wrap.appendChild(row);
      if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
      return wrap;
    }

    /* 取色：色板 + 原生取色器 + 十六进制输入 */
    if (f.type === 'color') {
      var cur = val == null ? '' : String(val);
      var hexOk = /^#[0-9a-fA-F]{6}$/.test(cur);
      var cRow = el('div', 'cl-ctl cl-ctl-color');
      var pick = document.createElement('input');
      pick.type = 'color';
      pick.value = hexOk ? cur : (f.def && /^#[0-9a-fA-F]{6}$/.test(f.def) ? f.def : '#FFFFFF');
      var hex = document.createElement('input');
      hex.type = 'text';
      hex.className = 'cl-hex';
      hex.value = cur;
      hex.placeholder = f.def || '#FFFFFF';
      var setColor = function (v) {
        T.setPath(content, f.k, v);
        hex.value = v;
        pick.value = /^#[0-9a-fA-F]{6}$/.test(v) ? v : '#FFFFFF';
        after(true);
      };
      pick.addEventListener('input', function () { setColor(String(pick.value).toUpperCase()); });
      hex.addEventListener('input', function () {
        var v = hex.value.trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)) setColor(v.toUpperCase());
        else if (!v) setColor('');
      });
      cRow.appendChild(pick);
      cRow.appendChild(hex);
      wrap.appendChild(cRow);

      var sw = el('div', 'cl-swatches');
      (f.palette || SWATCHES).forEach(function (col) {
        var sb = el('button', 'cl-swatch');
        sb.type = 'button';
        sb.title = col;
        sb.style.background = col;
        sb.addEventListener('click', function () { setColor(col); });
        sw.appendChild(sb);
      });
      if (f.clear !== false) {
        var none = el('button', 'cl-swatch is-none', '无');
        none.type = 'button';
        none.title = '透明 / 不设底色';
        none.addEventListener('click', function () { setColor(''); });
        sw.appendChild(none);
      }
      wrap.appendChild(sw);
      if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
      return wrap;
    }

    /* 对齐：左 / 中 / 右 */
    if (f.type === 'align') {
      var aRow = el('div', 'cl-seg');
      var curAlign = val == null || val === '' ? (f.def || 'left') : String(val);
      (f.options || ALIGNS).forEach(function (o) {
        var ab = el('button', 'cl-chip' + (o.v === curAlign ? ' on' : ''), o.label);
        ab.type = 'button';
        ab.title = o.v;
        ab.addEventListener('click', function () {
          T.setPath(content, f.k, o.v);
          Array.prototype.forEach.call(aRow.children, function (x) { x.classList.remove('on'); });
          ab.classList.add('on');
          after(true);
        });
        aRow.appendChild(ab);
      });
      wrap.appendChild(aRow);
      return wrap;
    }

    /* 开关：描边 / 显示 / 反色 … */
    if (f.type === 'switch') {
      var sRow = el('div', 'cl-seg');
      var onV = f.on !== undefined ? f.on : true;
      var offV = f.off !== undefined ? f.off : false;
      var isOn = val === undefined || val === null || val === '' ? !!f.def : !(val === false || val === 'false' || val === 0 || val === '0' || val === offV);
      [[true, f.onLabel || '开'], [false, f.offLabel || '关']].forEach(function (pair) {
        var wantOn = pair[0];
        var swb = el('button', 'cl-chip' + ((wantOn ? isOn : !isOn) ? ' on' : ''), pair[1]);
        swb.type = 'button';
        swb.addEventListener('click', function () {
          T.setPath(content, f.k, wantOn ? onV : offV);
          Array.prototype.forEach.call(sRow.children, function (x) { x.classList.remove('on'); });
          swb.classList.add('on');
          after(true);
        });
        sRow.appendChild(swb);
      });
      wrap.appendChild(sRow);
      if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
      return wrap;
    }

    /* 图片：地址输入 + 从图片素材库选 */
    if (f.type === 'image') {
      var iRow = el('div', 'cl-ctl cl-ctl-img');
      var iInp = document.createElement('input');
      iInp.type = 'text';
      iInp.value = val == null ? '' : String(val);
      iInp.placeholder = '图片地址，如 /api/assets/file/xxx';
      var iTimer = null;
      iInp.addEventListener('input', function () {
        if (iTimer) clearTimeout(iTimer);
        iTimer = setTimeout(function () {
          T.setPath(content, f.k, iInp.value.trim());
          after(true);
        }, 180);
      });
      var pickBtn = el('button', 'cl-mini is-flat', '选素材');
      pickBtn.type = 'button';
      pickBtn.addEventListener('click', function () {
        pickImage(function (url) {
          iInp.value = url;
          T.setPath(content, f.k, url);
          after(false);
        });
      });
      iRow.appendChild(iInp);
      iRow.appendChild(pickBtn);
      wrap.appendChild(iRow);
      if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
      return wrap;
    }

    /* 纯数字 */
    if (f.type === 'number') {
      var nInp = document.createElement('input');
      nInp.type = 'number';
      if (f.min != null) nInp.min = f.min;
      if (f.max != null) nInp.max = f.max;
      if (f.step != null) nInp.step = f.step;
      nInp.value = val == null ? (f.def != null ? f.def : '') : val;
      var nTimer = null;
      nInp.addEventListener('input', function () {
        if (nTimer) clearTimeout(nTimer);
        nTimer = setTimeout(function () {
          T.setPath(content, f.k, numOf(nInp.value, numOf(f.def, 0)));
          after(true);
        }, 160);
      });
      wrap.appendChild(nInp);
      if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
      return wrap;
    }

    var inp2 = document.createElement('input');
    inp2.type = 'text';
    inp2.value = val == null ? '' : String(val);
    var t3 = null;
    inp2.addEventListener('input', function () {
      if (t3) clearTimeout(t3);
      t3 = setTimeout(function () { T.setPath(content, f.k, inp2.value); after(true); }, 140);
    });
    wrap.appendChild(inp2);
    if (f.hint) wrap.appendChild(el('div', 'cl-hint', f.hint));
    return wrap;
  }

  /* ---------------------------- 编辑器 ---------------------------- */

  function groupKeyOfComp(compGroup) {
    var cn = String(compGroup || '').trim();
    if (!cn) return '';
    var names = Object.keys(state.groups || {});
    for (var i = 0; i < names.length; i += 1) {
      if (names[i] === cn || state.groups[names[i]] === cn) return names[i];
    }
    return '';
  }

  /* 分类下拉：未分类 + 当前已保存的分类 + 现场新建入口 */
  function fillGroupSelect(sel, current) {
    var cur = String(current == null ? '' : current);
    sel.innerHTML = '';
    var blank = document.createElement('option');
    blank.value = '';
    blank.textContent = '未分类';
    sel.appendChild(blank);
    var names = Object.keys(state.groups || {});
    names.forEach(function (k) {
      var o = document.createElement('option');
      o.value = k;
      o.textContent = state.groups[k] || k;
      sel.appendChild(o);
    });
    if (cur && names.indexOf(cur) < 0) {
      var legacy = document.createElement('option');
      legacy.value = cur;
      legacy.textContent = cur;
      sel.appendChild(legacy);
    }
    var add = document.createElement('option');
    add.value = '__new__';
    add.textContent = '＋ 新建分类…';
    sel.appendChild(add);
    if (cur && names.indexOf(cur) >= 0) {
      var del = document.createElement('option');
      del.value = '__del__';
      del.textContent = '－ 删除当前分类…';
      sel.appendChild(del);
    }
    sel.value = cur;
  }

  function blankDraft(kind) {
    var first = T.components[0];
    var isFloor = kind === 'floor';
    return {
      id: '',
      kind: isFloor ? 'floor' : 'block',
      name: isFloor ? '未命名整层版式' : '未命名组件',
      group: '',
      tpl: isFloor ? '' : first.key,
      content: isFloor ? {} : T.defContent(first.key),
      preset: '',
      shell: 'floor-card',
      blocks: [],
      floors: [],
      span: 100,
      bind: {},
      style: {},
      tagsText: '',
      note: '',
      dirty: false
    };
  }

  function draftFromItem(item) {
    return {
      id: item.id,
      kind: item.kind,
      name: item.name,
      group: item.group,
      tpl: item.tpl || '',
      content: T.clone(item.content || {}),
      preset: item.preset || '',
      shell: item.shell || 'floor-card',
      blocks: (item.blocks || []).map(function (b) {
        return { id: b.id || T.uid('b'), tpl: b.tpl, span: b.span || 100, content: T.clone(b.content || {}), bind: T.clone(b.bind || {}), style: T.clone(b.style || {}) };
      }),
      /* 多层版式：第一层就是正在编辑的 blocks，其余层保存时原样带回去 */
      floors: Array.isArray(item.floors) ? T.clone(item.floors) : [],
      span: item.span || 100,
      bind: T.clone(item.bind || {}),
      style: T.clone(item.style || {}),
      tagsText: (item.tags || []).join(', '),
      note: item.note || '',
      dirty: false
    };
  }

  function activeBlocks() {
    if (!state.draft) return [];
    if (state.draft.kind === 'floor') return state.draft.blocks;
    return [{ id: '__solo', tpl: state.draft.tpl, span: state.draft.span, content: state.draft.content, bind: state.draft.bind || {}, style: state.draft.style || {} }];
  }

  /* ------------------ Wind 数据绑定（复用推产品那套字段级面板） ------------------
     组件素材库是唯一编组件的地方，所以 Wind 接口也在这里绑：
     绑定关系跟着组件走，推产品 / 做持营拿去用的时候一起带走。 */

  var WIND_HOST = {
    editing: function () { return !!(state.modal && state.draft); },
    getBlock: function (bid) { return findBlockById(bid); },
    getBlockEl: function (bid) {
      var host = state.modal && state.modal.querySelector('#clCanvas');
      if (!host) return null;
      return host.querySelector('[data-block="' + (bid || '__solo') + '"]');
    },
    idOf: function (b) {
      if (!state.draft || state.draft.kind !== 'floor') return '__solo';
      return (b && b.id) || '__solo';
    },
    toast: function (msg) { toast(msg); },
    save: function () {
      var d = state.draft;
      if (!d) return Promise.resolve();
      d.dirty = true;
      if (!d.id) return Promise.resolve();
      var payload = draftPayload();
      if (!payload.name) return Promise.resolve();
      return api('/api/complib/' + d.id, { method: 'PUT', body: payload })
        .then(function () { d.dirty = false; })
        .catch(function (e) { toast('保存失败：' + e.message); throw e; });
    },
    refresh: function () {
      renderProps();
      refreshCanvas(true);
    },
    runBinds: function (ids) {
      var d = state.draft;
      if (!d) return Promise.resolve({ changed: 0, failed: 0, okFields: 0, results: [] });
      var solo = d.kind !== 'floor';
      var item = JSON.parse(JSON.stringify(d));
      return api('/api/complib/wind/binds', {
        method: 'POST',
        body: { item: item, blockIds: solo ? null : ids }
      }).then(function (j) {
        var blocks = j.blocks || [];
        if (solo) {
          if (blocks[0]) {
            d.content = blocks[0].content || {};
            if (blocks[0].bind) d.bind = blocks[0].bind;
          }
        } else {
          blocks.forEach(function (nb) {
            var old = (d.blocks || []).find(function (x) { return x.id === nb.id; });
            if (!old) return;
            old.content = nb.content || {};
            if (nb.bind) old.bind = nb.bind;
          });
        }
        d.dirty = true;
        pushHistory();
        return j;
      });
    }
  };

  function openWind(bid) {
    if (window.PushBind && typeof PushBind.open === 'function') PushBind.open(bid, WIND_HOST);
    else toast('Wind 绑定面板没加载出来，刷新一下页面');
  }

  function windPanelFor(block) {
    if (!(window.PushBind && typeof PushBind.renderPanel === 'function')) return;
    var props = state.modal && state.modal.querySelector('#clProps');
    if (!props || !block) return;
    var target = block;
    if (state.draft.kind !== 'floor') {
      target = Object.assign({}, block, { id: '__solo' });
    }
    PushBind.renderPanel(props, target, WIND_HOST);
  }

  /* ---------------------------- 历史栈 ---------------------------- */

  function draftSnapshot() {
    var d = state.draft;
    if (!d) return null;
    return {
      kind: d.kind,
      tpl: d.tpl,
      content: T.clone(d.content || {}),
      shell: d.shell,
      preset: d.preset,
      span: d.span || 100,
      bind: T.clone(d.bind || {}),
      style: T.clone(d.style || {}),
      blocks: (d.blocks || []).map(function (b) {
        return { id: b.id, tpl: b.tpl, span: b.span || 100, content: T.clone(b.content || {}), bind: T.clone(b.bind || {}), style: T.clone(b.style || {}) };
      })
    };
  }

  function applySnapshot(snap) {
    var d = state.draft;
    if (!d || !snap) return;
    d.kind = snap.kind;
    d.tpl = snap.tpl;
    d.content = T.clone(snap.content || {});
    d.shell = snap.shell;
    d.preset = snap.preset;
    d.span = snap.span || 100;
    d.bind = T.clone(snap.bind || {});
    d.style = T.clone(snap.style || {});
    d.blocks = (snap.blocks || []).map(function (b) {
      return { id: b.id, tpl: b.tpl, span: b.span || 100, content: T.clone(b.content || {}), bind: T.clone(b.bind || {}), style: T.clone(b.style || {}) };
    });
    d.dirty = true;
    if (state.selBlock && d.kind === 'floor' &&
      !d.blocks.some(function (b) { return b.id === state.selBlock; })) {
      state.selBlock = null;
    }
    renderEditor();
    syncHistoryButtons();
  }

  /* ---------------------------- 草稿落盘 ----------------------------
     手搓一个组件可能十几分钟，误关标签页 / 刷新就全没了。这里把草稿定时写进
     localStorage，下次打开编辑器时提示恢复。存的是 draft 本身的深拷贝，
     draft 全是纯 JSON（content / bind / style / blocks），可以直接序列化。 */
  var DRAFT_KEY = 'complib_draft_v1';
  var draftSaveTimer = null;

  function draftStoreWrite() {
    var d = state.draft;
    if (!d) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), draft: d }));
    } catch (e) { /* 隐私模式或超额：存不下就不存，不影响编辑 */ }
  }

  function touchDraft() {
    var d = state.draft;
    if (!d || !d.dirty) return;
    if (draftSaveTimer) clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(function () {
      draftSaveTimer = null;
      draftStoreWrite();
    }, 700);
  }

  function clearDraftDisk() {
    if (draftSaveTimer) { clearTimeout(draftSaveTimer); draftSaveTimer = null; }
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* noop */ }
  }

  function loadDraftDisk() {
    try {
      var raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var j = JSON.parse(raw);
      if (!j || !j.draft || !j.draft.kind || !j.draft.dirty) return null;
      return j;
    } catch (e) { return null; }
  }

  function clockText(ts) {
    var d = new Date(Number(ts) || 0);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function restoreDraft(stored) {
    var d = stored && stored.draft;
    if (!d || !d.kind) return;
    destroyFreeCanvas();
    state.draft = d;
    state.draft.dirty = true;
    state.openBlocks = {};
    state.selBlock = null;
    state.hist = { stack: [], idx: -1, at: 0 };
    renderEditor();
    pushHistory();
    toast('已恢复上次未保存的草稿');
  }

  function pushHistory(coalesce) {
    if (!state.draft) return;
    var snap = draftSnapshot();
    var key = JSON.stringify(snap);
    var h = state.hist;
    var now = Date.now();
    if (h.idx >= 0 && h.stack[h.idx] && h.stack[h.idx].key === key) return;
    if (coalesce && h.idx === h.stack.length - 1 && h.idx >= 0 && (now - (h.at || 0)) < 500) {
      h.stack[h.idx] = { key: key, snap: snap };
      h.at = now;
      syncHistoryButtons();
      return;
    }
    h.stack = h.stack.slice(0, h.idx + 1);
    h.stack.push({ key: key, snap: snap });
    if (h.stack.length > 80) h.stack.shift();
    h.idx = h.stack.length - 1;
    h.at = now;
    syncHistoryButtons();
    touchDraft();
  }

  function undo() {
    var h = state.hist;
    if (h.idx <= 0) { toast('没有可撤销的操作了'); return; }
    h.idx -= 1;
    h.at = 0;
    applySnapshot(h.stack[h.idx].snap);
  }

  function redo() {
    var h = state.hist;
    if (h.idx >= h.stack.length - 1) { toast('没有可重做的操作了'); return; }
    h.idx += 1;
    h.at = 0;
    applySnapshot(h.stack[h.idx].snap);
  }

  function syncHistoryButtons() {
    if (!state.modal) return;
    var h = state.hist;
    var u = state.modal.querySelector('#clUndo');
    var r = state.modal.querySelector('#clRedo');
    if (u) u.disabled = h.idx <= 0;
    if (r) r.disabled = h.idx >= h.stack.length - 1;
  }

  /* -------------------------- 组件增删改排序 -------------------------- */

  function clampSpan(v) {
    var n = Number(v);
    if (!isFinite(n)) n = 100;
    return Math.max(10, Math.min(100, Math.round(n)));
  }

  function blockIndex(id) {
    var arr = state.draft && state.draft.blocks ? state.draft.blocks : [];
    for (var i = 0; i < arr.length; i++) { if (arr[i].id === id) return i; }
    return -1;
  }

  function findBlockById(id) {
    if (!state.draft) return null;
    if (state.draft.kind !== 'floor') return state.draft;
    var i = blockIndex(id);
    return i < 0 ? null : state.draft.blocks[i];
  }

  function commitBlockChange() {
    if (!state.draft) return;
    state.draft.dirty = true;
    pushHistory();
    renderEditor();
  }

  function selectBlock(id) {
    state.selBlock = id || null;
    if (id && state.draft && state.draft.kind === 'floor') state.openBlocks[id] = true;
    renderProps();
    paintSelection();
  }

  function setBlockSpan(id, v) {
    var b = findBlockById(id);
    if (!b) return;
    b.span = clampSpan(v);
    commitBlockChange();
  }

  function moveBlock(id, dir) {
    if (!state.draft || state.draft.kind !== 'floor') return;
    var arr = state.draft.blocks;
    var i = blockIndex(id);
    if (i < 0) return;
    var j = i + dir;
    if (j < 0) { toast('已经是最前面了'); return; }
    if (j >= arr.length) { toast('已经是最后面了'); return; }
    var tmp = arr[j]; arr[j] = arr[i]; arr[i] = tmp;
    state.selBlock = id;
    commitBlockChange();
  }

  function moveBlockTo(id, beforeId) {
    if (!state.draft || state.draft.kind !== 'floor') return;
    if (id === beforeId) return;
    var arr = state.draft.blocks;
    var from = blockIndex(id);
    if (from < 0) return;
    var item = arr.splice(from, 1)[0];
    var to = beforeId ? blockIndex(beforeId) : arr.length;
    if (to < 0) to = arr.length;
    arr.splice(to, 0, item);
    state.selBlock = id;
    commitBlockChange();
  }

  function duplicateBlock(id) {
    if (!state.draft || state.draft.kind !== 'floor') { toast('整层版式里才能复制组件'); return; }
    var arr = state.draft.blocks;
    var i = blockIndex(id);
    if (i < 0) return;
    var src = arr[i];
    var cp = { id: T.uid('b'), tpl: src.tpl, span: src.span || 100, content: T.clone(src.content || {}), bind: T.clone(src.bind || {}), style: T.clone(src.style || {}) };
    arr.splice(i + 1, 0, cp);
    state.selBlock = cp.id;
    commitBlockChange();
  }

  function removeBlock(id) {
    if (!state.draft || state.draft.kind !== 'floor') { toast('整层版式里才能删除组件'); return; }
    var arr = state.draft.blocks;
    var i = blockIndex(id);
    if (i < 0) return;
    arr.splice(i, 1);
    delete state.openBlocks[id];
    if (state.selBlock === id) state.selBlock = null;
    commitBlockChange();
  }

  function insertBlock(tpl, beforeId) {
    if (!state.draft || state.draft.kind !== 'floor') return;
    var blk = T.makeBlock(tpl, 100);
    var i = beforeId ? blockIndex(beforeId) : -1;
    if (i < 0) state.draft.blocks.push(blk);
    else state.draft.blocks.splice(i, 0, blk);
    state.selBlock = blk.id;
    state.openBlocks[blk.id] = true;
    commitBlockChange();
  }

  function copyBlock(id) {
    var b = findBlockById(id);
    if (!b) return;
    clipboard = { tpl: b.tpl, span: b.span || 100, content: T.clone(b.content || {}), bind: T.clone(b.bind || {}), style: T.clone(b.style || {}) };
    toast('已复制组件');
  }

  function pasteBlock(refId) {
    if (!state.draft || state.draft.kind !== 'floor') { toast('整层版式里才能粘贴组件'); return; }
    if (!clipboard) return;
    var cp = { id: T.uid('b'), tpl: clipboard.tpl, span: clipboard.span || 100, content: T.clone(clipboard.content || {}), bind: T.clone(clipboard.bind || {}), style: T.clone(clipboard.style || {}) };
    var arr = state.draft.blocks;
    var i = refId ? blockIndex(refId) : arr.length - 1;
    arr.splice(i + 1, 0, cp);
    state.selBlock = cp.id;
    commitBlockChange();
  }

  function applyComponentKey(key) {
    var d = state.draft;
    if (!d || d.kind === 'floor') return;
    var def = T.defContent(key);
    Object.keys(d.content || {}).forEach(function (k) { if (def[k] !== undefined) def[k] = d.content[k]; });
    d.tpl = key;
    d.content = def;
    commitBlockChange();
  }

  /* --------------------------- 画布装饰层 --------------------------- */

  var dragState = { id: null, line: null, beforeId: null };
  var dragNew = null;

  function firstColorField(b) {
    var comp = T.compMap[b.tpl];
    if (!comp || !comp.fields) return null;
    for (var i = 0; i < comp.fields.length; i++) {
      if (comp.fields[i].type === 'color') return comp.fields[i];
    }
    return null;
  }

  function paintSelection() {
    if (!state.modal) return;
    var host = state.modal.querySelector('#clCanvas');
    if (host) {
      qa('.ps-block', host).forEach(function (n) {
        if (n.getAttribute('data-block') === state.selBlock) n.classList.add('is-sel');
        else n.classList.remove('is-sel');
      });
    }
    var blocksCol = state.modal.querySelector('#clBlocks');
    if (blocksCol) {
      qa('.cl-block-card', blocksCol).forEach(function (n) {
        if (n.getAttribute('data-bid') === state.selBlock) n.classList.add('is-sel');
        else n.classList.remove('is-sel');
      });
    }
  }

  function toolBtn(label, title, fn, extra) {
    var b = el('button', 'cl-tool' + (extra ? ' is-' + extra : ''), label);
    b.type = 'button';
    b.title = title;
    b.draggable = false;
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      fn(e);
    });
    return b;
  }

  function decorateCanvas(host) {
    var solo = state.draft && state.draft.kind !== 'floor';
    qa('.ps-block', host).forEach(function (node) {
      var bid = node.getAttribute('data-block');
      node.setAttribute('draggable', solo ? 'false' : 'true');
      if (node.querySelector(':scope > .cl-tools')) return;
      var tools = el('div', 'cl-tools');
      if (!solo) {
        tools.appendChild(toolBtn('↑', '上移', function () { moveBlock(bid, -1); }));
        tools.appendChild(toolBtn('↓', '下移', function () { moveBlock(bid, 1); }));
        tools.appendChild(toolBtn('复制', '复制组件 (Ctrl+D)', function () { duplicateBlock(bid); }));
      }
      tools.appendChild(toolBtn('色', '快捷改色', function (e) { openXmenu(e.clientX, e.clientY, bid); }));
      tools.appendChild(toolBtn('Wind', 'Wind 数据绑定', function () { openWind(bid); }));
      if (!solo) {
        tools.appendChild(toolBtn('删', '删除组件 (Delete)', function () { removeBlock(bid); }, 'danger'));
      }
      var grip = el('div', 'cl-wresize');
      grip.title = '拖动调整宽度';
      node.appendChild(tools);
      node.appendChild(grip);
    });
    paintSelection();
  }

  function clearDrop() {
    if (dragState.line && dragState.line.parentNode) dragState.line.parentNode.removeChild(dragState.line);
    dragState.line = null;
    dragState.beforeId = null;
  }

  function pickBefore(flow, x, y) {
    var blocks = Array.prototype.slice.call(flow.querySelectorAll(':scope > .ps-block'));
    for (var i = 0; i < blocks.length; i++) {
      var r = blocks[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return blocks[i];
      if (y < r.bottom && x < r.left + r.width / 2) return blocks[i];
    }
    return null;
  }

  function showDrop(flow, beforeEl) {
    if (!dragState.line) {
      dragState.line = el('div', 'cl-drop-line');
      dragState.line.style.flex = '0 0 100%';
    }
    var line = dragState.line;
    if (beforeEl) flow.insertBefore(line, beforeEl);
    else flow.appendChild(line);
    dragState.beforeId = beforeEl ? beforeEl.getAttribute('data-block') : null;
  }

  function beginResize(e, node, b) {
    e.preventDefault();
    e.stopPropagation();
    var flow = node.parentNode;
    var flowW = flow.getBoundingClientRect().width || 1;
    var startX = e.clientX;
    var startSpan = Number(b.span) || 100;
    var span = startSpan;
    var badge = el('div', 'cl-wbadge', startSpan + '%');
    node.appendChild(badge);
    node.classList.add('is-resizing');
    document.body.classList.add('cl-resizing');

    function onMove(ev) {
      span = clampSpan(startSpan + ((ev.clientX - startX) / flowW) * 100);
      node.style.flex = span >= 100 ? '0 0 100%'
        : '0 0 calc(' + span + '% - ' + (24 * (1 - span / 100)).toFixed(2) + 'px)';
      badge.textContent = span + '%';
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('cl-resizing');
      node.classList.remove('is-resizing');
      if (badge.parentNode) badge.parentNode.removeChild(badge);
      if (span !== startSpan) {
        b.span = span;
        commitBlockChange();
      }
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function closeXlayer() {
    if (!xlayer) return false;
    if (xlayer._onDocDown) document.removeEventListener('mousedown', xlayer._onDocDown);
    if (xlayer.parentNode) xlayer.parentNode.removeChild(xlayer);
    xlayer = null;
    return true;
  }

  function openXmenu(x, y, bid) {
    closeXlayer();
    var b = findBlockById(bid);
    if (!b) return;
    var solo = state.draft.kind !== 'floor';
    var menu = el('div', 'cl-xmenu');
    xlayer = menu;

    function item(label, fn, cls) {
      var n = el('button', 'cl-xitem' + (cls ? ' ' + cls : ''), label);
      n.type = 'button';
      n.addEventListener('click', function () {
        closeXlayer();
        fn();
      });
      menu.appendChild(n);
      return n;
    }

    function spanRow() {
      var row = el('div', 'cl-xrow');
      row.appendChild(el('span', 'cl-xlabel', '宽度'));
      [100, 75, 50, 33, 25].forEach(function (v) {
        var cur = Number(b.span) || 100;
        var c = el('button', 'cl-xchip' + (Math.abs(cur - v) < 0.6 ? ' on' : ''), v + '%');
        c.type = 'button';
        c.addEventListener('click', function () {
          closeXlayer();
          setBlockSpan(bid, v);
        });
        row.appendChild(c);
      });
      menu.appendChild(row);
    }

    function colorRow() {
      var f = firstColorField(b);
      if (!f) return;
      menu.appendChild(el('div', 'cl-xsep'));
      var row = el('div', 'cl-xrow');
      row.appendChild(el('span', 'cl-xlabel', '颜色'));
      var cur = String(T.getPath(b.content, f.k) || '').toUpperCase();
      (f.palette || SWATCHES).forEach(function (c) {
        var s = el('button', 'cl-xswatch' + (cur === String(c).toUpperCase() ? ' on' : ''));
        s.type = 'button';
        s.style.background = c;
        s.title = c;
        s.addEventListener('click', function () {
          closeXlayer();
          T.setPath(b.content, f.k, c);
          commitBlockChange();
        });
        row.appendChild(s);
      });
      menu.appendChild(row);
    }

    item('编辑内容字段', function () { selectBlock(bid); });
    item('Wind 数据绑定', function () { openWind(bid); });
    if (!solo) {
      item('上移一层', function () { moveBlock(bid, -1); });
      item('下移一层', function () { moveBlock(bid, 1); });
      item('复制组件', function () { duplicateBlock(bid); });
    }
    menu.appendChild(el('div', 'cl-xsep'));
    spanRow();
    colorRow();
    if (!solo) {
      menu.appendChild(el('div', 'cl-xsep'));
      item('删除组件', function () { removeBlock(bid); }, 'is-danger');
    }

    document.body.appendChild(menu);
    var mw = menu.offsetWidth || 200;
    var mh = menu.offsetHeight || 200;
    menu.style.left = Math.max(10, Math.min(window.innerWidth - mw - 10, x)) + 'px';
    menu.style.top = Math.max(10, Math.min(window.innerHeight - mh - 10, y)) + 'px';

    setTimeout(function () {
      function onDocDown(ev) {
        if (menu.contains(ev.target)) return;
        closeXlayer();
      }
      menu._onDocDown = onDocDown;
      document.addEventListener('mousedown', onDocDown);
    }, 0);
  }

  /* 图片占位：点画布上的占位框（或「换一张」）直接选本地图片 */
  function pickSlotImage(block) {
    var file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.style.display = 'none';
    document.body.appendChild(file);
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (file.parentNode) file.parentNode.removeChild(file);
      if (!f) return;
      toast('正在处理图片…');
      imageFileToDataUrl(f, 1280).then(function (dataUrl) {
        return api('/api/assets/upload', {
          method: 'POST',
          body: { dataBase64: dataUrl, meta: { product: '组件库', position: '组件图片', source: 'general' } }
        }).then(function (j) {
          return (j && j.asset && j.asset.id)
            ? ('/api/assets/file/' + encodeURIComponent(j.asset.id))
            : dataUrl;
        }).catch(function () { return dataUrl; });
      }).then(function (url) {
        if (!block.content) block.content = {};
        block.content.src = url;
        commitBlockChange();
        toast('图片已放入占位框');
      }).catch(function (err) {
        toast('上传失败：' + (err && err.message ? err.message : err));
      });
    });
    file.click();
  }

  function bindCanvasEvents(canvas) {
    canvas.addEventListener('click', function (e) {
      var slotEl = e.target.closest && e.target.closest('.ps-slot');
      if (slotEl) {
        var slotHost = slotEl.closest('.ps-block');
        var sbid = slotHost ? slotHost.getAttribute('data-block') : null;
        if (sbid) {
          if (state.selBlock !== sbid) selectBlock(sbid);
          var wantUpload = slotEl.classList.contains('is-empty') ||
            !!(e.target.closest && e.target.closest('[data-slot-swap]'));
          if (wantUpload) {
            var sb = findBlockById(sbid);
            if (sb) pickSlotImage(sb);
          }
          return;
        }
      }
      var node = e.target.closest && e.target.closest('.ps-block');
      if (!node) {
        if (state.selBlock) selectBlock(null);
        return;
      }
      var bid = node.getAttribute('data-block');
      if (state.selBlock === bid) return;
      selectBlock(bid);
    });

    canvas.addEventListener('contextmenu', function (e) {
      var node = e.target.closest && e.target.closest('.ps-block');
      if (!node) return;
      e.preventDefault();
      var bid = node.getAttribute('data-block');
      if (state.selBlock !== bid) {
        state.selBlock = bid;
        paintSelection();
      }
      openXmenu(e.clientX, e.clientY, bid);
    });

    canvas.addEventListener('dragstart', function (e) {
      var node = e.target.closest && e.target.closest('.ps-block');
      if (!node || (state.draft && state.draft.kind !== 'floor')) {
        e.preventDefault();
        return;
      }
      dragState.id = node.getAttribute('data-block');
      try {
        e.dataTransfer.setData('text/plain', dragState.id);
        e.dataTransfer.effectAllowed = 'move';
      } catch (err) { /* 部分浏览器限制 */ }
      node.classList.add('is-dragging');
    });

    canvas.addEventListener('dragend', function () {
      clearDrop();
      qa('.ps-block.is-dragging', canvas).forEach(function (n) { n.classList.remove('is-dragging'); });
      dragState.id = null;
    });

    canvas.addEventListener('dragover', function (e) {
      if (!dragState.id && !dragNew) return;
      e.preventDefault();
      if (state.draft && state.draft.kind !== 'floor') {
        e.dataTransfer.dropEffect = 'copy';
        return;
      }
      var flow = canvas.querySelector('.ps-flow');
      if (!flow) return;
      e.dataTransfer.dropEffect = dragState.id ? 'move' : 'copy';
      showDrop(flow, pickBefore(flow, e.clientX, e.clientY));
    });

    canvas.addEventListener('dragleave', function (e) {
      if (!canvas.contains(e.relatedTarget)) clearDrop();
    });

    canvas.addEventListener('drop', function (e) {
      if (!dragState.id && !dragNew) return;
      e.preventDefault();
      var beforeId = dragState.line ? dragState.beforeId : null;
      if (state.draft && state.draft.kind === 'floor') {
        if (dragNew) insertBlock(dragNew, beforeId);
        else if (dragState.id) moveBlockTo(dragState.id, beforeId);
      } else if (dragNew) {
        applyComponentKey(dragNew);
      }
      clearDrop();
      dragState.id = null;
      dragNew = null;
    });

    canvas.addEventListener('mousedown', function (e) {
      var grip = e.target.closest && e.target.closest('.cl-wresize');
      if (!grip) return;
      var node = grip.closest('.ps-block');
      if (!node) return;
      var b = findBlockById(node.getAttribute('data-block'));
      if (!b) return;
      beginResize(e, node, b);
    });
  }

  function openEditorFromItem(ref) {
    var item = findItem(ref);
    if (!item || !item.kind) { toast('没找到这个组件'); return; }
    // 图表工坊产出的组件：直接用图表工坊打开（保留 6 种类型 / 配色 / 标题样式 / 贴纸等全部能力）
    if (item.kind === 'block' && item.tpl === 'chart-studio') {
      if (window.CW && typeof window.CW.openStudio === 'function') window.CW.openStudio({ item: item });
      else toast('图表工坊还没加载出来，刷新页面再试');
      return;
    }
    state.draft = draftFromItem(item);
    state.openBlocks = {};
    buildModal();
    renderEditor();
  }

  function openChartStudio() {
    if (window.CW && typeof window.CW.openStudio === 'function') { window.CW.openStudio({}); return; }
    toast('图表工坊还没加载出来，刷新页面再试');
  }

  function openBlankEditor(kind) {
    state.draft = blankDraft(kind);
    state.openBlocks = {};
    buildModal();
    renderEditor();
  }

  /* ------------------ 上传图片 → AI 解析成可编辑组件 ------------------
     和图片素材库同一条链路（图片压缩 → 视觉大模型 → JSON），
     但产物不是死图，而是「自由画布」组件：每段文字/数字/标签都是独立元素，
     可以改字号、字重、字体、颜色、底色、圆角、对齐、宽度，也能删能复制能排序。
     每个元素的文字路径天然带 data-edit，所以 Wind 面板会自动列出这些字段。 */

  var AI_COMP_PROMPT = [
    '这是一张设计稿 / 截图。请把它还原成一个「可编辑组件」的 JSON，只返回一个 JSON 对象，不要输出任何解释、Markdown 或代码块。',
    '返回结构：',
    '{"name":"组件名（6-14 个字，概括这张图的用途）","canvas":{"w":图片宽像素,"h":图片高像素},"blocks":[{"type":"elements","bg":"整块底色#FFFFFF","pad":24,"gap":12,"elements":[ ... ]},{"type":"chart","chart":{ ... }}]}',
    'elements 里每个元素代表视觉上独立的一段内容，按从上到下的阅读顺序排列：',
    '{"t":"text|num|tag|bar|line|img","v":"文字内容","size":字号,"weight":400|500|600|700|800,"font":"yahei|pingfang|song|kai|mono","color":"#1F2329","align":"left|center|right","w":宽度百分比,"lh":行高,"bg":"底色","radius":圆角,"pad":内边距}',
    '规则：',
    '- 大号强调数字（如 2.35%、+18.6%、86.5亿）用 t:"num"；数字下方的说明小字用 t:"text" 并把 size 调小。',
    '- 圆角胶囊 / 徽标文字用 t:"tag"（bg 填胶囊底色、color 填文字色、radius 一般填 999）。',
    '- 带进度百分比的横条用 t:"bar"（再补 "n": 0-100）。',
    '- 分隔细线用 t:"line"（可补 "thick" 粗细、"dashed" 是否虚线）。',
    '- logo / 图片 / 图标占位用 t:"img"（src 留空，alt 写描述）。',
    '- 其余标题、正文、注释都用 t:"text"。',
    '- size 以 1080 宽画布为基准换算，视觉层级必须与图中一致；weight 只用 400/500/600/700/800。',
    '- color / bg 尽量取图中真实十六进制颜色，判断不了就省略。',
    '- w 是元素占容器宽度的百分比，满宽填 100。',
    '- 不要编造图中不存在的文字；看不清就按同量级近似。',
    '- 若图里存在数据图表（柱状 / 折线 / 面积 / 横向条形 / 饼图 / 环形 / 玫瑰 / 矩形树图 / 漏斗 / 雷达 / 仪表盘），额外生成一个 {"type":"chart","chart":{"chartType":"bar|line|area|hbar|pie|doughnut|rose|treemap|funnel|radar|gauge","title":"图表标题","categories":["分类1","分类2"],"series":[{"name":"系列名","values":[数值1,数值2],"color":"#e5484d"}],"unit":"%","style":{"radius":扇段或柱子圆角像素,"gap":扇段缝宽像素,"grad":"linear|radial 或留空","shadow":投影模糊半径,"labelPos":"outside|inside 或留空","labelSize":标签字号}}} 块，按真实上下顺序放在 blocks 里。style 里只填原图确实能看出来的那几项，看不出就整个省略，不要编造。原图是椭圆 / 3D / 异形轮廓时直接按正圆处理，不要因此退回手绘。',
    '- 顶部 / 底部的品牌名与免责小字也要按实际文字保留成一个 text 元素，不要丢。'
  ].join('\n');

  function pickAiJson(text) {
    var s = String(text || '').replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '').trim();
    var m = /\{[\s\S]*\}/.exec(s);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (e) { return null; }
  }

  function imageFileToDataUrl(file, max) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('读取图片失败')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('图片解码失败')); };
        img.onload = function () {
          var cap = max || 1280;
          var scale = Math.min(1, cap / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          var w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
          var h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
          var cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(cv.toDataURL('image/jpeg', 0.85));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  function openAiCreate() {
    if (!(window.Api && typeof window.Api.chat === 'function')) { toast('AI 通道没加载出来，刷新一下页面再试'); return; }
    if (typeof window.Api.isTextReady === 'function' && !window.Api.isTextReady()) {
      toast('还没配文本模型：先去顶栏「AI 配置」里配好再回来解析');
      return;
    }

    var mask = el('div', 'cl-zoom');
    var card = el('div', 'cl-zoom-card cl-zoom-narrow');
    var bar = el('div', 'cl-zoom-bar');
    bar.appendChild(el('b', null, '上传图片 · AI 解析成组件'));
    bar.appendChild(el('span', 'cl-zoom-tag', '解析后可自由改字 / 色 / 字体，也能绑 Wind'));
    bar.appendChild(el('span', 'sp'));
    var close = el('button', 'as-btn as-btn-ghost', '关闭');
    close.type = 'button';
    bar.appendChild(close);
    card.appendChild(bar);

    var body = el('div', 'cl-ai-body');
    var drop = el('label', 'cl-ai-drop');
    drop.appendChild(el('b', null, '点这里选图，或把图片拖进来'));
    drop.appendChild(el('span', null, 'PNG / JPG / WEBP · 截图、设计稿、海报都行'));
    var file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    drop.appendChild(file);
    body.appendChild(drop);
    var prev = el('div', 'cl-ai-prev');
    body.appendChild(prev);
    var status = el('div', 'cl-ai-status', '');
    body.appendChild(status);
    card.appendChild(body);
    mask.appendChild(card);
    document.body.appendChild(mask);

    var busy = false;
    function setStatus(t, isErr) {
      status.textContent = t || '';
      status.className = 'cl-ai-status' + (isErr ? ' is-err' : '');
    }

    async function run(f) {
      if (!f || busy) return;
      if (!/^image\//.test(String(f.type || ''))) { setStatus('请选一张图片文件', true); return; }
      busy = true;
      setStatus('正在压缩图片…');
      try {
        var dataUrl = await imageFileToDataUrl(f, 1280);
        prev.innerHTML = '<img src="' + dataUrl + '" alt="">';
        setStatus('AI 正在解析版式与配色…（大概 10–30 秒）');
        var text = await Promise.race([
          window.Api.chat({
            temperature: 0,
            messages: [
              { role: 'system', content: 'Return a single JSON object only.' },
              { role: 'user', content: [
                { type: 'text', text: AI_COMP_PROMPT },
                { type: 'image_url', image_url: { url: dataUrl } }
              ] }
            ]
          }),
          new Promise(function (_, rej) { setTimeout(function () { rej(new Error('AI 超时（90 秒）')); }, 90000); })
        ]);
        var parsed = pickAiJson(text);
        if (!parsed || !Array.isArray(parsed.blocks) || !parsed.blocks.length) {
          setStatus('AI 没返回可用结构，换张更清晰的图再试', true);
          return;
        }
        setStatus('正在生成可编辑组件…');
        var j = await api('/api/complib/from-image', {
          method: 'POST',
          body: {
            editable: { kind: 'canvas', source: 'ai', canvas: parsed.canvas || {}, blocks: parsed.blocks },
            name: String(parsed.name || '').slice(0, 40)
          }
        });
        shut();
        state.draft = draftFromItem(j.item);
        state.draft.dirty = true;
        state.openBlocks = {};
        buildModal();
        renderEditor();
        toast('已生成可编辑组件：改好颜色字体后点保存');
      } catch (e) {
        setStatus('解析失败：' + (e && e.message ? e.message : e), true);
      } finally {
        busy = false;
      }
    }

    file.addEventListener('change', function () { if (file.files && file.files[0]) run(file.files[0]); });
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('on'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('on'); });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      drop.classList.remove('on');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) run(f);
    });

    function shut() { if (mask.parentNode) mask.parentNode.removeChild(mask); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') shut(); }
    document.addEventListener('keydown', onKey);
    close.addEventListener('click', shut);
    mask.addEventListener('click', function (e) { if (e.target === mask) shut(); });
  }

  function openAssetPicker() {
    var mask = el('div', 'cl-zoom');
    var card = el('div', 'cl-zoom-card');
    var bar = el('div', 'cl-zoom-bar');
    bar.appendChild(el('b', null, '从图片素材转化成组件'));
    bar.appendChild(el('span', 'cl-zoom-tag', '只列出带可编辑图层的素材'));
    bar.appendChild(el('span', 'sp'));
    var close = el('button', 'as-btn as-btn-ghost', '关闭');
    close.type = 'button';
    bar.appendChild(close);
    var go = el('button', 'as-btn as-btn-primary', '转化成组件');
    go.type = 'button';
    bar.appendChild(go);
    card.appendChild(bar);

    var body = el('div', 'cl-asset-body');
    body.appendChild(el('div', 'cl-asset-note', '正在读取图片素材…'));
    card.appendChild(body);
    mask.appendChild(card);
    document.body.appendChild(mask);

    var picked = {};

    api('/api/assets').then(function (data) {
      var list = (data.assets || []).filter(function (a) { return a && a.editable; });
      body.innerHTML = '';
      if (!list.length) {
        body.appendChild(el('div', 'cl-asset-note',
          '还没有带可编辑图层的素材。先去「图片素材库」点开一张图，用「提取图层 / 图表识别」生成可编辑内容，再来这里转化。'));
        return;
      }
      list.forEach(function (a) {
        var it = el('button', 'cl-asset-card');
        it.type = 'button';
        var thumb = el('div', 'cl-asset-thumb');
        var img = document.createElement('img');
        img.src = '/api/assets/file/' + encodeURIComponent(a.id);
        img.alt = a.product || '';
        img.loading = 'lazy';
        thumb.appendChild(img);
        it.appendChild(thumb);
        var meta = el('div', 'cl-asset-meta');
        meta.appendChild(el('b', null, a.product || '未分类'));
        var kind = a.editable.kind === 'canvas'
          ? ('画布 · ' + ((a.editable.blocks || []).length) + ' 个图层')
          : (a.editable.kind === 'chart' ? '图表' : '文字');
        meta.appendChild(el('span', null, kind + ' ｜ ' + (a.position || a.sourceLabel || '')));
        it.appendChild(meta);
        it.addEventListener('click', function () {
          if (picked[a.id]) { delete picked[a.id]; it.classList.remove('on'); }
          else { picked[a.id] = 1; it.classList.add('on'); }
        });
        body.appendChild(it);
      });
    }).catch(function (e) {
      body.innerHTML = '';
      body.appendChild(el('div', 'cl-asset-note', '读取素材失败：' + e.message));
    });

    go.addEventListener('click', async function () {
      var ids = Object.keys(picked);
      if (!ids.length) { toast('先选一张素材'); return; }
      go.disabled = true;
      try {
        var res = await api('/api/complib/from-asset', { method: 'POST', body: { assetIds: ids } });
        var msg = '转化成功 ' + res.imported + ' 个';
        if (res.skipped && res.skipped.length) msg += '，跳过 ' + res.skipped.length + ' 个';
        toast(msg);
        shut();
        load();
      } catch (e) {
        toast(e.message);
      } finally {
        go.disabled = false;
      }
    });

    function shut() { if (mask.parentNode) mask.parentNode.removeChild(mask); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') shut(); }
    document.addEventListener('keydown', onKey);
    close.addEventListener('click', shut);
    mask.addEventListener('click', function (e) { if (e.target === mask) shut(); });
  }

  /* ---------------------------- 编辑器骨架 ---------------------------- */

  function buildModal() {
    closeModal();
    var mask = el('div', 'cl-modal-mask');
    var box = el('div', 'cl-modal');

    var head = el('div', 'cl-modal-head');
    var titleWrap = el('div', 'cl-modal-title');
    var tb = el('b', null, state.draft.id ? '编辑组件' : '新建组件');
    titleWrap.appendChild(tb);
    head.appendChild(titleWrap);

    var nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'cl-name';
    nameInp.placeholder = '组件名称，例如 三圆卡·规模结构';
    nameInp.value = state.draft.name;
    nameInp.addEventListener('input', function () {
      state.draft.name = nameInp.value;
      state.draft.dirty = true;
      touchDraft();
    });
    head.appendChild(nameInp);

    var groupSel = document.createElement('select');
    groupSel.className = 'cl-group';
    fillGroupSelect(groupSel, state.draft.group);
    groupSel.addEventListener('change', async function () {
      if (groupSel.value === '__new__') {
        var label = window.prompt('新分类名称（例如：规模结构 / 收益展示）', '');
        label = String(label == null ? '' : label).trim();
        if (!label) { fillGroupSelect(groupSel, state.draft.group); return; }
        try {
          var out = await api('/api/complib/groups', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ label: label })
          });
          state.groups = out.groups || state.groups;
          state.draft.group = label;
          state.draft.dirty = true;
          touchDraft();
          fillGroupSelect(groupSel, label);
          window.dispatchEvent(new CustomEvent('complib:changed', {
            detail: { items: state.items, groups: state.groups }
          }));
        } catch (e) {
          toast('新建分类失败：' + e.message);
          fillGroupSelect(groupSel, state.draft.group);
        }
        return;
      }
      if (groupSel.value === '__del__') {
        var delName = state.draft.group;
        if (!window.confirm('删除分类「' + delName + '」？\n该分类下的组件会回到「未分类」，不会被删除。')) {
          fillGroupSelect(groupSel, state.draft.group);
          return;
        }
        try {
          var out2 = await api('/api/complib/groups/' + encodeURIComponent(delName), { method: 'DELETE' });
          state.groups = out2.groups || state.groups;
          state.draft.group = '';
          state.draft.dirty = true;
          touchDraft();
          fillGroupSelect(groupSel, '');
          window.dispatchEvent(new CustomEvent('complib:changed', {
            detail: { items: state.items, groups: state.groups }
          }));
        } catch (e) {
          toast('删除分类失败：' + e.message);
          fillGroupSelect(groupSel, state.draft.group);
        }
        return;
      }
      state.draft.group = groupSel.value;
      state.draft.dirty = true;
      touchDraft();
    });
    head.appendChild(groupSel);

    var right = el('div', 'cl-modal-actions');
    var cancel = el('button', 'as-btn as-btn-ghost', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', function () {
      if (state.draft.dirty &&
        !window.confirm('有未保存的修改，确定关闭吗？\n（草稿已自动保存，下次打开可以恢复）')) return;
      closeModal();
    });
    var save = el('button', 'as-btn as-btn-primary', '保存到组件库');
    save.type = 'button';
    save.addEventListener('click', saveDraft);
    right.appendChild(cancel);
    right.appendChild(save);
    head.appendChild(right);
    box.appendChild(head);

    /* 上次没保存完的草稿：只在「同一个组件」或「都是新建」时才提示恢复 */
    var stored = loadDraftDisk();
    if (stored && String(stored.draft.id || '') === String(state.draft.id || '')) {
      var bar = el('div', 'cl-draft-bar');
      bar.appendChild(el('b', null, '发现未保存的草稿'));
      bar.appendChild(el('span', 'cl-draft-when', '自动保存于 ' + clockText(stored.at)));
      bar.appendChild(el('span', 'sp'));
      var useDraft = el('button', 'cl-mini', '恢复草稿');
      useDraft.type = 'button';
      useDraft.addEventListener('click', function () {
        if (bar.parentNode) bar.parentNode.removeChild(bar);
        restoreDraft(stored);
      });
      var dropDraft = el('button', 'cl-mini is-flat', '丢弃');
      dropDraft.type = 'button';
      dropDraft.addEventListener('click', function () {
        if (bar.parentNode) bar.parentNode.removeChild(bar);
        clearDraftDisk();
        toast('已丢弃草稿');
      });
      bar.appendChild(useDraft);
      bar.appendChild(dropDraft);
      box.appendChild(bar);
    }

    var body = el('div', 'cl-modal-body');

    var blocksCol = el('aside', 'cl-blocks-col');
    blocksCol.id = 'clBlocks';
    body.appendChild(blocksCol);

    var canvasCol = el('div', 'cl-canvas-col');
    var canvasBar = el('div', 'cl-canvas-bar');
    var tipBtn = el('button', 'cl-tip-btn', '?');
    tipBtn.type = 'button';
    tipBtn.title = [
      '点选组件 · 直接改字 · 拖拽排序 · 右键更多',
      '左侧管本层组件，右侧组件库加 / 换',
      'Ctrl+Z 撤销 · Ctrl+Shift+Z 重做',
      'Ctrl+D 复制 · Alt+↑↓ 移动 · Delete 删除'
    ].join('\n');
    canvasBar.appendChild(tipBtn);
    var colTools = el('div', 'cl-canvas-tools');
    var leftBtn = el('button', 'cl-tool', '◀ 左栏');
    leftBtn.type = 'button';
    leftBtn.title = '收起 / 展开左栏，画布变宽';
    leftBtn.addEventListener('click', function () { toggleCol('left'); });
    var rightBtn = el('button', 'cl-tool', '右栏 ▶');
    rightBtn.type = 'button';
    rightBtn.title = '收起 / 展开右栏，画布变宽';
    rightBtn.addEventListener('click', function () { toggleCol('right'); });
    colTools.appendChild(leftBtn);
    colTools.appendChild(rightBtn);
    canvasBar.appendChild(colTools);
    var histWrap = el('div', 'cl-canvas-tools');
    var undoBtn = el('button', 'cl-tool', '撤销');
    undoBtn.type = 'button';
    undoBtn.id = 'clUndo';
    undoBtn.title = '撤销 (Ctrl+Z)';
    undoBtn.addEventListener('click', undo);
    var redoBtn = el('button', 'cl-tool', '重做');
    redoBtn.type = 'button';
    redoBtn.id = 'clRedo';
    redoBtn.title = '重做 (Ctrl+Shift+Z)';
    redoBtn.addEventListener('click', redo);
    histWrap.appendChild(undoBtn);
    histWrap.appendChild(redoBtn);
    canvasBar.appendChild(histWrap);
    var zoomTag = el('span', 'cl-canvas-size', '100%');
    zoomTag.title = '组件按 1080px 宽设计，这里是当前窗口下的实际显示比例';
    canvasBar.appendChild(zoomTag);
    canvasCol.appendChild(canvasBar);
    var canvas = el('div', 'cl-canvas');
    canvas.id = 'clCanvas';
    bindCanvasEvents(canvas);
    canvasCol.appendChild(canvas);
    body.appendChild(canvasCol);

    var libCol = el('aside', 'cl-lib-col');
    libCol.id = 'clLib';
    body.appendChild(libCol);
    box.appendChild(body);

    mask.appendChild(box);
    document.body.appendChild(mask);
    state.modal = mask;
    state.zoomTag = zoomTag;

    document.addEventListener('keydown', onModalKey);
    mask.addEventListener('mousedown', function (e) {
      if (e.target !== mask) return;
      if (!state.draft.dirty) { closeModal(); return; }
      if (window.confirm('有未保存的修改，确定关闭吗？\n（草稿已自动保存，下次打开可以恢复）')) closeModal();
    });
    state.selBlock = null;
    state.libMode = 'add';
    state.libSearch = '';
    state.libGroup = '';
    state.setupCollapsed = false;
    state.libObserver = null;
    state.hist = { stack: [], idx: -1, at: 0 };
    pushHistory();
  }

  /* 侧栏折叠：两侧各 336 / 400px，1440 屏上画布只剩 700 出头，
     缩到 65% 后字小得看不清。收掉一侧就能回到接近 1:1。 */
  function toggleCol(side) {
    var body = state.modal && state.modal.querySelector('.cl-modal-body');
    if (!body) return;
    body.classList.toggle(side === 'left' ? 'is-left-off' : 'is-right-off');
    refreshCanvas();
  }

  function showScale(k) {
    var tag = state.zoomTag;
    if (!tag || !k) return;
    var pct = Math.round(k * 100);
    tag.textContent = pct + '%';
    tag.classList.toggle('is-warn', pct < 85);
  }

  /* 量出画布里 1080px 宽的基准元素实际被缩了多少：布局宽不受 transform 影响，
     屏幕宽受，两者相除就是总缩放比（外层舞台 + free-html 内部各算一次都涵盖）。 */
  function scaleOfHost(host) {
    if (!host) return 0;
    var probe = host.querySelector('[data-fr-root], .ps-free-in, .push-page');
    if (!probe) return 0;
    var lay = probe.offsetWidth || 0;
    var vis = probe.getBoundingClientRect().width || 0;
    if (!lay || !vis) return 0;
    return vis / lay;
  }

  function scheduleScale(host) {
    var run = function () { showScale(scaleOfHost(host)); };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 60);
  }

  function isTypingTarget(t) {
    return !!(t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]'));
  }

  function onModalKey(e) {
    if (!state.draft) return;
    if (e.key === 'Escape') {
      if (document.querySelector('.cl-zoom')) return;
      if (closeXlayer()) return;
      if (state.selBlock) { selectBlock(null); return; }
      closeModal();
      return;
    }
    if (isTypingTarget(e.target)) return;
    var mod = e.ctrlKey || e.metaKey;
    var isFloor = state.draft.kind === 'floor';
    var k = String(e.key || '').toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 'd') {
      if (isFloor && state.selBlock) { e.preventDefault(); duplicateBlock(state.selBlock); }
      return;
    }
    if (mod && k === 'c') {
      if (state.selBlock) { e.preventDefault(); copyBlock(state.selBlock); }
      return;
    }
    if (mod && k === 'v') {
      if (isFloor && clipboard) { e.preventDefault(); pasteBlock(state.selBlock); }
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && isFloor && state.selBlock) {
      e.preventDefault();
      removeBlock(state.selBlock);
      return;
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && isFloor && state.selBlock) {
      e.preventDefault();
      moveBlock(state.selBlock, e.key === 'ArrowUp' ? -1 : 1);
    }
  }

  function closeModal() {
    if (canvasTimer) { clearTimeout(canvasTimer); canvasTimer = null; }
    if (freeTimer) { clearTimeout(freeTimer); freeTimer = null; }
    /* 没改动就直接关：盘上那份草稿是过期的，清掉；有改动则留着，下次打开能恢复。
       必须限定「真的有弹窗在关」——buildModal 开头也会调 closeModal 做清理，
       那时新草稿刚挂上、dirty 还是 false，不加这个判断会把待恢复的草稿擦掉。 */
    if (state.modal && state.draft && !state.draft.dirty) clearDraftDisk();
    destroyFreeCanvas();
    closeXlayer();
    if (state.modal) {
      var host = state.modal.querySelector('#clCanvas');
      if (host) R.disposeCharts(host);
      qa('[data-painted]', state.modal).forEach(function (n) {
        R.disposeCharts(n);
        n.innerHTML = '';
      });
      if (state.modal.parentNode) state.modal.parentNode.removeChild(state.modal);
    }
    if (state.libObserver) { state.libObserver.disconnect(); state.libObserver = null; }
    state.modal = null;
    state.zoomTag = null;
    state.selBlock = null;
    dragState.id = null;
    dragState.line = null;
    dragNew = null;
    document.body.classList.remove('cl-resizing');
    document.removeEventListener('keydown', onModalKey);
  }

  /* ---------------------------- 编辑器渲染 ---------------------------- */

  function renderEditor() {
    var d = state.draft;
    if (!d || !state.modal) return;
    var nameInp = state.modal.querySelector('.cl-name');
    if (nameInp && nameInp.value !== d.name) nameInp.value = d.name;
    var groupSel = state.modal.querySelector('.cl-group');
    if (groupSel) groupSel.value = d.group;
    refreshCanvas();
    renderProps();
  }

  /* --------------------- 自由版式：画布内就地编辑 ---------------------
     图片复刻产物保存下来是一段烘焙好的 HTML，元素上没有 .ps-e[data-edit]，
     走通用画布（bindInlineEdit）永远点不动文字。这里直接把复刻编辑器挂进
     #clCanvas，进入编辑态后就能点选拖动、双击改字，改完实时写回 content。 */

  function freeCanvasTarget() {
    var d = state.draft;
    if (!d || d.kind === 'floor' || d.tpl !== 'free-html') return null;
    if (!window.FreeReplica || typeof window.FreeReplica.mount !== 'function') return null;
    var html = String((d.content && d.content.html) || '');
    if (!html) return null;
    return { d: d, html: html };
  }

  function destroyFreeCanvas() {
    if (!state.freeCtl) return;
    var ctl = state.freeCtl;
    state.freeCtl = null;
    state.freeSrc = '';
    state.freeDraft = null;
    freePropsDirty = false;
    try { ctl.destroy(); } catch (e) { /* 已销毁 */ }
  }

  function mountFreeCanvas(host) {
    var t = freeCanvasTarget();
    if (!t) { destroyFreeCanvas(); return false; }
    var keepTop = host.scrollTop;
    if (state.freeCtl && !state.freeCtl.dead && state.freeDraft === t.d &&
      state.freeSrc === t.html && host.contains(state.freeCtl.wrap)) {
      try { state.freeCtl.fit(); } catch (e) { /* 忽略 */ }
      host.scrollTop = keepTop;
      return true;
    }
    destroyFreeCanvas();
    R.disposeCharts(host);
    host.innerHTML = '';
    var maxW = Math.max(320, Math.min(1000, (host.clientWidth || 720) - 40));
    var ctl = window.FreeReplica.mount(host, t.html, { width: 1080, maxWidth: maxW });
    state.freeCtl = ctl;
    state.freeSrc = t.html;
    state.freeDraft = t.d;
    ctl.ready.then(function () {
      if (ctl.dead || state.freeCtl !== ctl) return;
      ctl.setEditing(true);
      try { ctl.fit(); } catch (e) { /* 忽略 */ }
      host.scrollTop = keepTop;
    });
    ctl.on('change', function (ev) {
      if (ctl.dead || state.freeCtl !== ctl) return;
      if (ev && ev.type === 'start') return;
      freeWriteBack(t.d, ctl, ev && ev.type);
    });
    return true;
  }

  var freeTimer = null;
  var freePropsDirty = false;
  function freeWriteBack(d, ctl, kind) {
    var out = null;
    try { out = ctl.toHtml(); } catch (e) { out = null; }
    if (!out || !out.html) return;
    if (!d.content) d.content = {};
    d.content.html = out.html;
    d.content.w = out.w;
    d.content.h = out.h;
    d.dirty = true;
    /* 画布上的实时编辑不再重画（重画会把正在编辑的 iframe 换掉） */
    state.freeSrc = d.content.html;
    /* 改了字要刷左栏（版式源码 / 字段），拖动缩放不用，免得整列抖 */
    if (kind === 'text') freePropsDirty = true;
    /* 拖动 / 改字每一步都进历史太碎，攒 400ms 合成一步 */
    if (freeTimer) clearTimeout(freeTimer);
    freeTimer = setTimeout(function () {
      freeTimer = null;
      pushHistory(true);
      if (freePropsDirty) { freePropsDirty = false; renderProps(); }
    }, 400);
  }

  var canvasTimer = null;
  var canvasDirty = false;
  function refreshCanvas() {
    if (canvasTimer) clearTimeout(canvasTimer);
    canvasTimer = setTimeout(function () {
      canvasTimer = null;
      var host = state.modal && state.modal.querySelector('#clCanvas');
      if (!host || !state.draft) return;
      /* 正在就地编辑文字：这时候整块重画会把正在输入的内容换掉，表现为“后面的字打不进去/前面的字消失”。
         先记一笔，等编辑结束（blur → commit）再重画 */
      var ae = document.activeElement;
      if (ae && ae.classList && ae.classList.contains('ps-editing') && host.contains(ae)) {
        canvasDirty = true;
        return;
      }
      canvasDirty = false;
      /* 自由版式直接在画布里挂复刻编辑器（见 mountFreeCanvas），不走通用画布 */
      if (mountFreeCanvas(host)) { scheduleScale(host); return; }
      var width = host.clientWidth || 720;
      var item = state.draft.kind === 'floor'
        ? { kind: 'floor', shell: state.draft.shell, preset: state.draft.preset, blocks: state.draft.blocks }
        : {
          kind: 'block',
          tpl: state.draft.tpl,
          content: state.draft.content,
          span: state.draft.span || 100,
          bind: state.draft.bind || {},
          style: state.draft.style || {}
        };
      /* 重画前记住画布的滚动位置，重画后回填，否则每加一个组件画面就跳回顶部 */
      var keepTop = host.scrollTop;
      var scale = paintPreview(host, item, {
        editing: true,
        width: width,
        onResize: function () { host.scrollTop = keepTop; }
      }) || 1;
      decorateCanvas(host);
      bindInlineEdit(host);
      restoreCanvasScroll(host, keepTop, scale);
      showScale(scale);
    }, 30);
  }

  function restoreCanvasScroll(host, keepTop, scale) {
    host.scrollTop = keepTop;
    var id = state.selBlock;
    if (!id) return;
    var sel = host.querySelector('[data-block="' + id + '"]');
    if (!sel) return;
    var hr = host.getBoundingClientRect();
    var br = sel.getBoundingClientRect();
    var s = scale || 1;
    if (br.top < hr.top + 4) host.scrollTop += Math.round((br.top - hr.top - 8) / s);
    else if (br.bottom > hr.bottom - 4) host.scrollTop += Math.round((br.bottom - hr.bottom + 8) / s);
  }

  function bindInlineEdit(host) {
    var blocks = activeBlocks();
    qa('.ps-e', host).forEach(function (node) {
      node.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (node.isContentEditable) return;
        var path = node.getAttribute('data-edit');
        if (!path) return;
        var owner = findBlockByNode(node, host, blocks);
        if (!owner) return;
        var before = String(node.innerText || '').replace(/\u00a0/g, ' ');
        var hadRuns = !!(owner.style && owner.style.runs && owner.style.runs[path]);
        var multiEd = node.hasAttribute('data-multi');
        node.setAttribute('contenteditable', 'true');
        node.classList.add('ps-editing');
        node.focus();
        /* 光标落到鼠标点的位置，不要全选——全选后一打字就把原文整段替换掉了 */
        try {
          var sel = window.getSelection();
          var range = null;
          if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
          else if (document.caretPositionFromPoint) {
            var cp = document.caretPositionFromPoint(e.clientX, e.clientY);
            if (cp) { range = document.createRange(); range.setStart(cp.offsetNode, cp.offset); range.collapse(true); }
          }
          if (range && range.startContainer && node.contains(range.startContainer)) {
            sel.removeAllRanges();
            sel.addRange(range);
          } else {
            range = document.createRange();
            range.selectNodeContents(node);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        } catch (err) { /* 选区失败不影响编辑 */ }

        /* 粘贴：保留文字颜色，其余字体/底纹/图片丢掉 */
        function onPaste(ev) {
          if (!T.segFromHTML || !T.insertRuns) return;
          var cd = ev.clipboardData || window.clipboardData;
          if (!cd) return;
          var html = '';
          try { html = cd.getData('text/html') || ''; } catch (err2) { html = ''; }
          var segs = T.segFromHTML(html);
          if (!segs || !segs.length) return;
          var colored = segs.some(function (o) { return !!o.c; });
          if (!colored) return;
          ev.preventDefault();
          T.insertRuns(segs, node);
        }
        node.addEventListener('paste', onPaste);
        if (window.PushBind && PushBind.attachSpanPicker) PushBind.attachSpanPicker(node, WIND_HOST);

        function commit() {
          node.removeEventListener('blur', commit);
          node.removeEventListener('paste', onPaste);
          if (window.PushBind && PushBind.hideSelbar) PushBind.hideSelbar();
          if (!node.classList.contains('ps-editing')) return;
          node.removeAttribute('contenteditable');
          node.classList.remove('ps-editing');
          var val = String(node.innerText || '').replace(/\u00a0/g, ' ');
          val = multiEd
            ? val.replace(/[ \t]*\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
            : val.replace(/\s+/g, ' ').trim();
          var runs = null;
          var segs = null;
          try { segs = T.segFromNode ? T.segFromNode(node) : null; } catch (err3) { segs = null; }
          if (segs && segs.length && T.normRuns && T.runsText) {
            var nr = T.normRuns(segs, multiEd);
            var colored = nr.some(function (o) { return !!o.c; });
            if (colored && T.runsText(nr) === val) runs = nr;
          }
          var hadKey = hadRuns ? JSON.stringify(hadRuns) : '';
          var nowKey = runs ? JSON.stringify(runs) : '';
          if (val !== before || nowKey !== hadKey) {
            T.setPath(owner.content, path, val);
            if (T.setRunsOf) T.setRunsOf(owner, path, runs);
            state.draft.dirty = true;
            pushHistory(true);
            renderProps();
            refreshCanvas();
          } else if (canvasDirty) {
            /* 编辑期间被压住的重画，这里补上 */
            refreshCanvas();
          }
        }
        node.addEventListener('blur', commit);
        node.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' && !node.hasAttribute('data-multi')) {
            ev.preventDefault();
            node.blur();
          }
        });
      });
    });
  }

  function findBlockByNode(node, host, blocks) {
    var hostBlock = node.closest('[data-block]');
    if (!hostBlock) return null;
    var bid = hostBlock.getAttribute('data-block');
    if (state.draft.kind !== 'floor') return blocks[0] || null;
    return blocks.find(function (b) { return b.id === bid; }) || null;
  }

  function renderProps() {
    if (!state.modal || !state.draft) return;
    renderBlocksCol();
    renderLibCol();
  }

  function sectionTitle(text, extra) {
    var h = el('div', 'cl-sec');
    h.appendChild(el('b', null, text));
    if (extra) h.appendChild(extra);
    return h;
  }

  function renderBlockProps(props) {
    var d = state.draft;
    var comp = T.compMap[d.tpl];

    props.appendChild(sectionTitle('宽度占比'));
    props.appendChild(spanPicker(d.span, function (v) {
      d.span = clampSpan(v);
      commitBlockChange();
    }));

    var appearHead = sectionTitle('外观 · 整个组件');
    var appearReset = el('button', 'cl-mini is-flat', '还原');
    appearReset.type = 'button';
    appearReset.title = '清掉整体缩放、底色、描边、圆角、内边距和不透明度（不影响各段文字的自定义样式）';
    appearReset.addEventListener('click', function () { resetStyle(d); });
    appearHead.appendChild(appearReset);
    props.appendChild(appearHead);
    props.appendChild(appearanceBox(d, function (light) {
      d.dirty = true;
      pushHistory(light ? true : undefined);
      if (!light) renderProps();
      refreshCanvas();
    }));

    props.appendChild(sectionTitle('内容'));
    if (d.tpl === 'free-html') props.appendChild(freeEditorEntry(d));
    if (!comp || !comp.fields.length) {
      props.appendChild(el('div', 'cl-hint', '这个组件没有可填字段（纯装饰）。'));
    } else {
      var box = el('div');
      comp.fields.forEach(function (f) {
        box.appendChild(fieldWithParts(comp, f, d, function (light) {
          d.dirty = true;
          pushHistory(light ? true : undefined);
          if (!light) renderProps();
          refreshCanvas();
        }));
      });
      props.appendChild(box);
    }
  }

  /* 自由版式（图片复刻产物）：在复刻画布里重新编辑，改完写回 content.html */
  function freeEditorEntry(d) {
    var wrap = el('div', 'ps-field');
    wrap.appendChild(el('label', null, '版式编辑'));
    var btn = el('button', 'cl-mini', '在复刻画布里编辑');
    btn.type = 'button';
    btn.addEventListener('click', function () { openFreeBlockEditor(d); });
    wrap.appendChild(btn);
    wrap.appendChild(el('div', 'cl-hint', '点选元素可拖动 / 拖角缩放，双击文字改字，方向键微调；改完点「完成」写回这个组件。'));
    return wrap;
  }

  function openFreeBlockEditor(d) {
    var FR = window.FreeReplica;
    if (!FR || typeof FR.mount !== 'function') { toast('复刻内核没有加载出来，请刷新页面'); return; }
    var html = String((d.content && d.content.html) || '');
    if (!html) { toast('这个组件还没有版式源码'); return; }

    var mask = document.createElement('div');
    mask.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;';
    var panel = document.createElement('div');
    panel.style.cssText = 'background:#fff;border-radius:12px;box-shadow:0 24px 60px rgba(15,23,42,.35);display:flex;flex-direction:column;width:1120px;max-width:94vw;max-height:92vh;overflow:hidden;';
    var bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #EEF1F6;';
    bar.appendChild(el('b', null, '编辑自由版式'));
    var hint = el('span', null, '点选拖动 / 拖角缩放 · 双击文字改字 · Ctrl+Z 撤销');
    hint.style.cssText = 'color:#8A919F;font-size:12px;';
    bar.appendChild(hint);
    var spacer = document.createElement('span');
    spacer.style.cssText = 'flex:1;';
    bar.appendChild(spacer);
    var cancel = el('button', 'cl-mini is-flat', '取消');
    cancel.type = 'button';
    var ok = el('button', 'cl-mini', '完成');
    ok.type = 'button';
    bar.appendChild(cancel);
    bar.appendChild(ok);
    var body = document.createElement('div');
    body.style.cssText = 'padding:12px 14px 16px;overflow:auto;';
    panel.appendChild(bar);
    panel.appendChild(body);
    mask.appendChild(panel);
    document.body.appendChild(mask);

    var ctl = FR.mount(body, html, { width: 1080, maxWidth: Math.max(320, Math.min(1000, window.innerWidth - 80)) });
    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      try { ctl.destroy(); } catch (e) { /* 已销毁 */ }
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    ctl.setEditing(true);
    cancel.addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    ok.addEventListener('click', function () {
      var out = null;
      try { out = ctl.toHtml(); } catch (e) { out = null; }
      if (!out || !out.html) { toast('版式导出失败，请重试'); return; }
      if (!d.content) d.content = {};
      d.content.html = out.html;
      d.content.w = out.w;
      d.content.h = out.h;
      d.dirty = true;
      close();
      pushHistory();
      renderProps();
      refreshCanvas();
      toast('版式已更新，记得点「保存到组件库」');
    });
  }

  function renderFloorProps(props) {
    var d = state.draft;
    var shellWrap = el('div', 'ps-field');
    shellWrap.appendChild(el('label', null, '楼层外壳'));
    var shellSel = document.createElement('select');
    (T.shells || []).forEach(function (s) {
      var o = document.createElement('option');
      o.value = s.key;
      o.textContent = s.name + ' · ' + s.desc;
      shellSel.appendChild(o);
    });
    shellSel.value = d.shell;
    shellSel.addEventListener('change', function () {
      d.shell = shellSel.value;
      d.dirty = true;
      pushHistory();
      refreshCanvas();
    });
    shellWrap.appendChild(shellSel);
    props.appendChild(sectionTitle('楼层外壳'));
    props.appendChild(shellWrap);
  }

  /* 画布最左侧：最上面是可收起的设置区，下面是楼层内的组件列表 */
  function renderBlocksCol() {
    var col = state.modal && state.modal.querySelector('#clBlocks');
    if (!col || !state.draft) return;
    var d = state.draft;
    var oldList = col.querySelector('.cl-blocks-list');
    var oldScroll = oldList ? oldList.scrollTop : 0;
    var oldSetup = col.querySelector('.cl-setup-body');
    var oldSetupScroll = oldSetup ? oldSetup.scrollTop : 0;
    col.innerHTML = '';

    var setup = el('section', 'cl-setup' + (state.setupCollapsed ? ' is-collapsed' : ''));
    var setupHead = el('div', 'cl-setup-head');
    setupHead.appendChild(el('b', null, d.kind === 'floor' ? '整层设置' : '组件设置'));
    var setupToggle = el('button', 'cl-setup-toggle', state.setupCollapsed ? '展开' : '收起');
    setupToggle.type = 'button';
    setupToggle.title = '收起 / 展开这一块设置';
    setupToggle.addEventListener('click', function () {
      state.setupCollapsed = !state.setupCollapsed;
      renderProps();
    });
    setupHead.appendChild(setupToggle);
    setup.appendChild(setupHead);

    var setupBody = el('div', 'cl-setup-body');
    setupBody.id = 'clProps';
    setup.appendChild(setupBody);
    col.appendChild(setup);

    if (d.kind === 'floor') {
      renderFloorProps(setupBody);
      if (state.selBlock) windPanelFor(findBlockById(state.selBlock));
    } else {
      renderBlockProps(setupBody);
      windPanelFor(d);
    }
    setupBody.appendChild(renderMetaBlock());
    if (oldSetupScroll) setupBody.scrollTop = oldSetupScroll;

    if (d.kind !== 'floor') return;

    var head = el('div', 'cl-blocks-head');
    head.appendChild(el('b', null, '楼层内的组件（' + d.blocks.length + '）'));
    col.appendChild(head);

    if (!d.blocks.length) {
      col.appendChild(el('div', 'cl-hint', '这一层还是空的，在右侧组件库里点一个（或拖进来）就能加。'));
    }

    var list = el('div', 'cl-blocks-list');
    d.blocks.forEach(function (b, i) {
      var comp = T.compMap[b.tpl];
      var wrap = el('div', 'cl-block-card' + (state.selBlock === b.id ? ' is-sel' : ''));
      wrap.setAttribute('data-bid', b.id);
      var bar = el('div', 'cl-block-bar');
      var tag = el('span', 'cl-block-tag', (i + 1) + ' · ' + (comp ? comp.name : b.tpl));
      bar.appendChild(tag);
      var sp = el('span', 'sp');
      bar.appendChild(sp);
      var up = el('button', 'cl-icon', '↑');
      up.type = 'button';
      up.title = '上移';
      up.addEventListener('click', function () { moveBlock(b.id, -1); });
      var down = el('button', 'cl-icon', '↓');
      down.type = 'button';
      down.title = '下移';
      down.addEventListener('click', function () { moveBlock(b.id, 1); });
      var wind = el('button', 'cl-mini is-flat', 'Wind');
      wind.type = 'button';
      wind.title = 'Wind 数据绑定';
      wind.addEventListener('click', function (e) { e.stopPropagation(); openWind(b.id); });
      var dup = el('button', 'cl-icon', '⧉');
      dup.type = 'button';
      dup.title = '复制组件';
      dup.addEventListener('click', function () { duplicateBlock(b.id); });
      var del = el('button', 'cl-icon is-danger', '×');
      del.type = 'button';
      del.title = '删除';
      del.addEventListener('click', function () { removeBlock(b.id); });
      /* Wind 是低频功能：只有选中这个组件时才露出入口，否则每行都挂一个按钮，
         一层六七个组件就把工具条挤满了 */
      if (state.selBlock === b.id) bar.appendChild(wind);
      bar.appendChild(up); bar.appendChild(down); bar.appendChild(dup); bar.appendChild(del);
      bar.addEventListener('mousedown', function () { if (state.selBlock !== b.id) selectBlock(b.id); });
      wrap.appendChild(bar);

      var bodyWrap = el('div', 'cl-block-body');
      if (state.openBlocks[b.id]) {
        var spanRow = el('div', 'cl-inline');
        spanRow.appendChild(spanPicker(b.span || 100, function (v) {
          setBlockSpan(b.id, v);
        }));
        bodyWrap.appendChild(spanRow);
        var bAppearHead = sectionTitle('外观 · 整个组件');
        var bAppearReset = el('button', 'cl-mini is-flat', '还原');
        bAppearReset.type = 'button';
        bAppearReset.title = '清掉整体缩放、底色、描边、圆角、内边距和不透明度（不影响各段文字的自定义样式）';
        bAppearReset.addEventListener('click', function () { resetStyle(b); });
        bAppearHead.appendChild(bAppearReset);
        bodyWrap.appendChild(bAppearHead);
        bodyWrap.appendChild(appearanceBox(b, function (light) {
          d.dirty = true;
          pushHistory(light ? true : undefined);
          if (!light) renderProps();
          refreshCanvas();
        }));
        if (comp && comp.fields.length) {
          comp.fields.forEach(function (f) {
            bodyWrap.appendChild(fieldWithParts(comp, f, b, function (light) {
              d.dirty = true;
              pushHistory(light ? true : undefined);
              if (!light) renderProps();
              refreshCanvas();
            }));
          });
        } else {
          bodyWrap.appendChild(el('div', 'cl-hint', '这个组件没有可填字段。'));
        }
        bodyWrap.hidden = false;
      } else {
        bodyWrap.hidden = true;
      }
      wrap.appendChild(bodyWrap);

      var toggle = el('button', 'cl-block-toggle', state.openBlocks[b.id] ? '收起字段' : '展开字段');
      toggle.type = 'button';
      toggle.addEventListener('click', function () {
        state.openBlocks[b.id] = !state.openBlocks[b.id];
        renderProps();
      });
      wrap.appendChild(toggle);
      list.appendChild(wrap);
    });
    col.appendChild(list);
    if (oldScroll) list.scrollTop = oldScroll;
  }

  /* 右侧独立的组件库栏：挑选组件 / 换组件都在这边，左边只管选中的楼层和它的编辑 */
  function renderLibCol() {
    var col = state.modal && state.modal.querySelector('#clLib');
    if (!col || !state.draft) return;
    var d = state.draft;
    col.innerHTML = '';

    var head = el('div', 'cl-lib-head');
    head.appendChild(el('b', null, '组件库'));
    head.appendChild(el('em', 'cl-lib-tag', '点一下即用 · 也能拖到画布'));
    col.appendChild(head);

    var selIdx = d.kind === 'floor' && state.selBlock ? blockIndex(state.selBlock) : -1;
    var mode = d.kind === 'floor' ? (selIdx >= 0 && state.libMode === 'replace' ? 'replace' : 'add') : 'replace';

    if (d.kind === 'floor' && selIdx >= 0) {
      var tabs = el('div', 'cl-lib-tabs');
      [['add', '追加到本层'], ['replace', '替换第 ' + (selIdx + 1) + ' 个']].forEach(function (it) {
        var t = el('button', 'cl-lib-tab' + (mode === it[0] ? ' on' : ''), it[1]);
        t.type = 'button';
        t.addEventListener('click', function () {
          state.libMode = it[0];
          renderLibCol();
        });
        tabs.appendChild(t);
      });
      col.appendChild(tabs);
    }

    var body = el('div', 'cl-lib-body');
    var picker;

    if (d.kind === 'floor' && mode === 'replace') {
      var target = d.blocks[selIdx];
      var tc = target ? T.compMap[target.tpl] : null;
      body.appendChild(el('div', 'cl-hint', '点下面的组件，替换第 ' + (selIdx + 1) + ' 个' + (tc ? '（' + tc.name + '）' : '') + '，原有内容会重置。'));
      picker = componentPicker(function (key) {
        var t2 = d.blocks[selIdx];
        if (!t2) return;
        t2.tpl = key;
        t2.content = T.defContent(key);
        t2.bind = {};
        state.openBlocks[t2.id] = true;
        commitBlockChange();
      }, target ? target.tpl : '', 'replace', state.libSearch, saveLibSearch, state.libGroup, saveLibGroup);
    } else if (d.kind === 'floor') {
      body.appendChild(el('div', 'cl-hint', '点下面的组件，追加到本层末尾；也可以直接拖到画布里任意位置。'));
      picker = componentPicker(function (key) {
        insertBlock(key, null);
      }, '', 'add', state.libSearch, saveLibSearch, state.libGroup, saveLibGroup);
    } else {
      var cur = T.compMap[d.tpl];
      body.appendChild(el('div', 'cl-hint', '当前是「' + (cur ? cur.name : d.tpl) + '」，点下面的组件就换成它，内容会重置。'));
      picker = componentPicker(function (key) {
        if (!d.name || d.name === nameOfComp(d.tpl)) d.name = '';
        applyComponentKey(key);
      }, d.tpl, 'replace', state.libSearch, saveLibSearch, state.libGroup, saveLibGroup);
    }

    body.appendChild(picker);
    col.appendChild(body);
  }

  function saveLibSearch(v) {
    state.libSearch = v || '';
  }

  function saveLibGroup(v) {
    state.libGroup = v || '';
  }

  /* 组件库缩略图：进入视口才真渲染，离开即销毁 echarts，避免几十个图表实例把页面拖死 */
  function libCardItem(key) {
    var c = T.compMap[key];
    return {
      kind: 'block', tpl: key, content: T.defContent(key), span: 100,
      group: (c && BASE_GROUP_KEY[c.group]) || 'custom'
    };
  }

  function observeLibCards(scope) {
    var hosts = qa('[data-lib-preview]', scope);
    var paint = function (host) {
      if (host.getAttribute('data-painted')) return;
      var key = host.getAttribute('data-lib-preview');
      if (!T.compMap[key]) return;
      paintPreview(host, libCardItem(key), {
        fixed: 150,
        onSize: function (h) {
          var card = host.closest('.cl-lib-card');
          var sub = card && card.querySelector('.cl-lib-usage');
          if (sub) sub.textContent = cardMetaText(libCardItem(key), h);
        }
      });
      host.setAttribute('data-painted', '1');
    };
    if (state.libObserver) state.libObserver.disconnect();
    if (!('IntersectionObserver' in window)) {
      state.libObserver = null;
      hosts.forEach(paint);
      return;
    }
    var ob = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var host = en.target;
        if (en.isIntersecting) {
          paint(host);
        } else if (host.getAttribute('data-painted')) {
          R.disposeCharts(host);
          host.innerHTML = '';
          host.removeAttribute('data-painted');
          host.style.height = '';
        }
      });
    }, { root: null, rootMargin: '200px', threshold: 0.01 });
    state.libObserver = ob;
    hosts.forEach(function (h) { ob.observe(h); });
  }

  var PICKER_GROUP_ORDER = ['文字', '数据', '图表', '媒体', '头图', '排版', '样式'];

  function componentPicker(onPick, current, mode, initSearch, onSearch, initGroup, onGroup) {
    var box = el('div', 'cl-picker');
    var search = document.createElement('input');
    search.type = 'search';
    search.className = 'cl-picker-search';
    search.placeholder = '搜索组件，如 圆卡 / 时间线 / 观点 / 图片';
    if (initSearch) search.value = initSearch;
    box.appendChild(search);
    var cats = el('div', 'cl-picker-cats');
    box.appendChild(cats);
    var listWrap = el('div');
    box.appendChild(listWrap);

    var activeGroup = initGroup ? String(initGroup) : '';
    var groupOrder = PICKER_GROUP_ORDER.slice();
    T.components.forEach(function (c) {
      if (c.group && groupOrder.indexOf(c.group) < 0) groupOrder.push(c.group);
    });

    var build = function () {
      if (state.libObserver) { state.libObserver.disconnect(); state.libObserver = null; }
      listWrap.innerHTML = '';
      var needle = String(search.value || '').trim().toLowerCase();
      var matched = [];
      T.components.forEach(function (c) {
        if (needle) {
          var hay = (c.name + ' ' + c.key + ' ' + c.group + ' ' + contentText({ __base: true, tpl: c.key, content: T.defContent(c.key) })).toLowerCase();
          if (hay.indexOf(needle) < 0) return;
        }
        matched.push(c);
      });

      var counts = {};
      matched.forEach(function (c) { counts[c.group] = (counts[c.group] || 0) + 1; });

      cats.innerHTML = '';
      var makeCat = function (name, label, num, alwaysOn) {
        var cls = 'cl-chip cl-cat' + (activeGroup === name ? ' on' : '') + ((!num && !alwaysOn) ? ' is-off' : '');
        var b = el('button', cls, label);
        b.type = 'button';
        b.title = name ? ('只看「' + name + '」分类，再点一下取消') : '显示全部分类';
        b.addEventListener('click', function () {
          activeGroup = (activeGroup === name) ? '' : name;
          if (onGroup) onGroup(activeGroup);
          build();
        });
        cats.appendChild(b);
      };
      makeCat('', '全部 ' + matched.length, matched.length, true);
      groupOrder.forEach(function (g) {
        makeCat(g, g + ' ' + (counts[g] || 0), counts[g] || 0, false);
      });

      var groups = {};
      var hit = 0;
      matched.forEach(function (c) {
        if (activeGroup && c.group !== activeGroup) return;
        hit += 1;
        if (!groups[c.group]) groups[c.group] = [];
        groups[c.group].push(c);
      });
      if (!hit) {
        listWrap.appendChild(el('div', 'cl-hint', activeGroup ? ('「' + activeGroup + '」分类下没有匹配的组件，换一个分类试试。') : '没有匹配的组件，换个关键词试试。'));
        return;
      }
      Object.keys(groups).sort(function (a, b) {
        return groupOrder.indexOf(a) - groupOrder.indexOf(b);
      }).forEach(function (g) {
        var row = el('div', 'cl-picker-group');
        row.appendChild(el('span', 'cl-picker-gname', g));
        var inner = el('div', 'cl-picker-items');
        groups[g].forEach(function (c) {
          var b = el('button', 'cl-lib-card' + (c.key === current ? ' on' : ''));
          b.type = 'button';
          b.title = c.name + ' · ' + c.key + (mode === 'replace' ? ' · 点一下替换选中组件' : ' · 点一下追加，也可拖到画布插入');
          b.setAttribute('draggable', 'true');
          var prev = el('div', 'cl-lib-prev');
          prev.setAttribute('data-lib-preview', c.key);
          b.appendChild(prev);
          b.appendChild(el('span', 'cl-lib-name', c.name));
          b.appendChild(el('span', 'cl-lib-usage', cardMetaText(libCardItem(c.key), 0)));
          b.addEventListener('click', function () { onPick(c.key); });
          b.addEventListener('dragstart', function (e) {
            dragNew = c.key;
            try {
              e.dataTransfer.setData('text/plain', c.key);
              e.dataTransfer.effectAllowed = 'copy';
            } catch (err) { /* 部分浏览器限制 */ }
          });
          b.addEventListener('dragend', function () {
            dragNew = null;
            clearDrop();
          });
          inner.appendChild(b);
        });
        row.appendChild(inner);
        listWrap.appendChild(row);
      });
      observeLibCards(listWrap);
    };
    search.addEventListener('input', function () {
      if (onSearch) onSearch(search.value);
      build();
    });
    build();
    return box;
  }

  function spanPicker(value, onChange) {
    var cur = clampSpan(value);
    var wrap = el('div', 'cl-spans');
    [100, 75, 66, 50, 33, 25].forEach(function (v) {
      var b = el('button', 'cl-chip' + (cur === v ? ' on' : ''), v + '%');
      b.type = 'button';
      b.addEventListener('click', function () { onChange(v); });
      wrap.appendChild(b);
    });
    var num = document.createElement('input');
    num.type = 'number';
    num.className = 'cl-span-num';
    num.min = '10';
    num.max = '100';
    num.step = '1';
    num.value = cur;
    num.title = '自由宽度（10–100%）';
    num.addEventListener('change', function () {
      var v = clampSpan(num.value);
      num.value = v;
      onChange(v);
    });
    wrap.appendChild(num);
    var unit = el('span', 'cl-span-unit', '% 自由');
    wrap.appendChild(unit);
    return wrap;
  }

  var STYLE_FIELDS = [
    { k: 'fs', label: '整体缩放', type: 'range', min: 60, max: 180, step: 5, def: 100, unit: ' %', hint: '按同一比例缩放整个组件（文字、图表、间距一起变）。想单独调某段文字的字号，用下面「内容」里每项的「单独调节」' },
    { k: 'bg', label: '组件底色', type: 'color', def: '#F6F8FB', hint: '铺满整个组件框。配合内边距使用最直观：底色 + 内边距 = 一圈卡片底板' },
    { k: 'border', label: '描边色', type: 'color', def: '#E4E8EF' },
    { k: 'radius', label: '圆角', type: 'range', min: 0, max: 40, step: 2, def: 0, unit: ' px' },
    { k: 'pad', label: '内边距', type: 'range', min: 0, max: 48, step: 2, def: 0, unit: ' px', hint: '组件内容与组件框之间的留白，值越大底色露出得越多' },
    { k: 'alpha', label: '不透明度', type: 'range', min: 20, max: 100, step: 5, def: 100, unit: ' %' }
  ];

  /* ------------------ 分片样式：组件内部各段文字单独调 ------------------
     数据存在 style.parts[路径] = { size, weight, color, font }
     渲染时由 tpl.js 的 ed() 自动拼到对应 <span data-edit> 上。 */

  var PART_WEIGHT_OPTS = [
    { v: '', label: '继承' },
    { v: '400', label: '常规 400' },
    { v: '500', label: '中粗 500' },
    { v: '600', label: '半粗 600' },
    { v: '700', label: '粗 700' },
    { v: '800', label: '特粗 800' },
    { v: '900', label: '超粗 900' }
  ];

  function partsOf(target) {
    var st = target && target.style;
    if (!st || typeof st !== 'object') return null;
    var p = st.parts;
    return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
  }

  function partOf(target, path) {
    var p = partsOf(target);
    var one = p && p[path];
    return one && typeof one === 'object' ? one : {};
  }

  function partSet(target, path, k, v) {
    if (!target.style || typeof target.style !== 'object') target.style = {};
    var st = target.style;
    if (!st.parts || typeof st.parts !== 'object' || Array.isArray(st.parts)) st.parts = {};
    var one = st.parts[path];
    if (!one || typeof one !== 'object') {
      one = {};
      st.parts[path] = one;
    }
    if (v == null || v === '') delete one[k];
    else one[k] = v;
    if (!Object.keys(one).length) delete st.parts[path];
    if (!Object.keys(st.parts).length) delete st.parts;
  }

  function partClear(target, path) {
    var p = partsOf(target);
    if (!p) return;
    delete p[path];
    if (!Object.keys(p).length && target.style) delete target.style.parts;
  }

  function partsCount(target) {
    var p = partsOf(target);
    return p ? Object.keys(p).length : 0;
  }

  /* 一个字段对应哪些可单独调样式的文本路径 */
  function partPathsOf(f, content) {
    var out = [];
    if (!f || !f.k) return out;
    if (f.type === 'elements' || f.type === 'tags') return out;
    if (f.type === 'color' || f.type === 'range' || f.type === 'align' || f.type === 'switch' || f.type === 'image') return out;
    if (f.type === 'chartrows') return out;
    if (f.type === 'lines') {
      var cols = f.cols || [];
      if (f.csv || !cols.length) return out;
      var heads = f.heads || cols;
      var arr = T.getPath(content, f.k);
      (Array.isArray(arr) ? arr : []).forEach(function (it, i) {
        cols.forEach(function (col, ci) {
          out.push({
            path: f.k + '.' + i + '.' + col,
            label: '第 ' + (i + 1) + ' 项 · ' + (heads[ci] || col)
          });
        });
      });
      return out;
    }
    out.push({ path: f.k, label: f.label || f.k });
    return out;
  }

  function partRow(label) {
    var r = el('div', 'cl-part-row');
    r.appendChild(el('span', 'cl-part-k', label));
    return r;
  }

  function partSizeRow(target, path, commit) {
    var one = partOf(target, path);
    var has = one.size != null && one.size !== '';
    var r = partRow('字号');
    var rg = document.createElement('input');
    rg.type = 'range';
    rg.min = '0';
    rg.max = '96';
    rg.step = '1';
    rg.value = has ? Math.min(96, Math.max(0, numOf(one.size, 0))) : 0;
    rg.className = 'cl-part-range';
    var num = document.createElement('input');
    num.type = 'number';
    num.className = 'cl-part-num';
    num.min = '6';
    num.max = '200';
    num.step = '1';
    num.placeholder = '继承';
    num.value = has ? one.size : '';
    num.title = '直接输入想要的字号（px），留空 = 跟随组件原字号';
    var paint = function (v) {
      partSet(target, path, 'size', v);
      num.value = v;
      rg.value = v === '' ? 0 : Math.min(96, Math.max(0, Number(v)));
      commit();
    };
    rg.addEventListener('input', function () {
      paint(rg.value === '0' ? '' : Number(rg.value));
    });
    num.addEventListener('input', function () {
      var v = String(num.value || '').trim();
      if (!v) { partSet(target, path, 'size', ''); commit(); return; }
      var n = Number(v);
      if (!isFinite(n) || n <= 0) return;
      partSet(target, path, 'size', Math.round(n));
      rg.value = Math.min(96, Math.max(0, Math.round(n)));
      commit();
    });
    r.appendChild(rg);
    r.appendChild(num);
    r.appendChild(el('span', 'cl-part-unit', 'px'));
    return r;
  }

  function partSelectRow(target, path, key, label, opts, commit) {
    var one = partOf(target, path);
    var r = partRow(label);
    var sel = document.createElement('select');
    opts.forEach(function (o) {
      var op = document.createElement('option');
      op.value = o.v;
      op.textContent = o.label;
      sel.appendChild(op);
    });
    sel.value = one[key] == null ? '' : String(one[key]);
    if (sel.selectedIndex < 0) sel.value = '';
    sel.addEventListener('change', function () {
      partSet(target, path, key, sel.value);
      commit();
    });
    r.appendChild(sel);
    return r;
  }

  function partColorRow(target, path, commit) {
    var one = partOf(target, path);
    var cur = one.color == null ? '' : String(one.color);
    var r = partRow('颜色');
    var pick = document.createElement('input');
    pick.type = 'color';
    pick.value = /^#[0-9a-fA-F]{6}$/.test(cur) ? cur : '#1F2329';
    var hex = document.createElement('input');
    hex.type = 'text';
    hex.className = 'cl-hex';
    hex.value = cur;
    hex.placeholder = '继承';
    var set = function (v) {
      partSet(target, path, 'color', v);
      hex.value = v;
      pick.value = /^#[0-9a-fA-F]{6}$/.test(v) ? v : '#1F2329';
      commit();
    };
    pick.addEventListener('input', function () { set(String(pick.value).toUpperCase()); });
    hex.addEventListener('input', function () {
      var v = hex.value.trim();
      if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)) set(v.toUpperCase());
      else if (!v) set('');
    });
    var none = el('button', 'cl-mini is-flat', '继承');
    none.type = 'button';
    none.title = '清掉这个颜色，回到组件原色';
    none.addEventListener('click', function () { set(''); });
    r.appendChild(pick);
    r.appendChild(hex);
    r.appendChild(none);
    return r;
  }

  function partField(target, item, onChange) {
    var commit = function () { onChange(true); };
    var box = el('div', 'cl-part');
    var head = el('div', 'cl-part-head');
    head.appendChild(el('b', null, item.label));
    var clear = el('button', 'cl-mini is-flat', '还原');
    clear.type = 'button';
    clear.title = '清掉这一部分的自定义样式';
    clear.addEventListener('click', function () {
      partClear(target, item.path);
      onChange(false);
    });
    head.appendChild(clear);
    box.appendChild(head);
    box.appendChild(partSizeRow(target, item.path, commit));
    box.appendChild(partSelectRow(target, item.path, 'weight', '字重', PART_WEIGHT_OPTS, commit));
    box.appendChild(partSelectRow(target, item.path, 'font', '字体', T.FONT_OPTS, commit));
    box.appendChild(partColorRow(target, item.path, commit));
    return box;
  }

  function fieldWithParts(comp, f, target, onChange) {
    var wrap = el('div', 'cl-fields');
    wrap.appendChild(fieldNode(comp, f, target.content, onChange, target));
    var paths = partPathsOf(f, target.content);
    if (!paths.length) return wrap;
    var toggle = el('button', 'cl-part-toggle', '单独调这部分样式');
    toggle.type = 'button';
    toggle.title = '展开后可以单独设置这段文字的字号、字重、字体和颜色';
    var panel = el('div', 'cl-parts');
    panel.hidden = true;
    var touched = 0;
    paths.forEach(function (it) {
      if (partOf(target, it.path) && Object.keys(partOf(target, it.path)).length) touched += 1;
      panel.appendChild(partField(target, it, onChange));
    });
    if (touched) toggle.classList.add('on');
    toggle.addEventListener('click', function () {
      panel.hidden = !panel.hidden;
      toggle.classList.toggle('on', !panel.hidden);
    });
    wrap.appendChild(toggle);
    wrap.appendChild(panel);
    return wrap;
  }

  function styleStore(target) {
    if (!target.style || typeof target.style !== 'object') target.style = {};
    return target.style;
  }

  function setStyleKey(target, k, v) {
    var st = styleStore(target);
    var n = Number(v);
    var drop = v == null || v === '' ||
      ((k === 'radius' || k === 'pad') && (!isFinite(n) || n === 0)) ||
      (k === 'alpha' && (!isFinite(n) || n >= 100)) ||
      (k === 'fs' && (!isFinite(n) || n === 100));
    if (drop) delete st[k];
    else st[k] = v;
  }

  function styleColorNode(target, f, val, commit) {
    var cur = val == null ? '' : String(val);
    var hexOk = /^#[0-9a-fA-F]{6}$/.test(cur);
    var cRow = el('div', 'cl-ctl cl-ctl-color');
    var pick = document.createElement('input');
    pick.type = 'color';
    pick.value = hexOk ? cur : (/^#[0-9a-fA-F]{6}$/.test(f.def || '') ? f.def : '#FFFFFF');
    var hex = document.createElement('input');
    hex.type = 'text';
    hex.className = 'cl-hex';
    hex.value = cur;
    hex.placeholder = f.def || '#FFFFFF';
    var setColor = function (v) {
      hex.value = v;
      pick.value = /^#[0-9a-fA-F]{6}$/.test(v) ? v : '#FFFFFF';
      commit(v, true);
    };
    pick.addEventListener('input', function () { setColor(String(pick.value).toUpperCase()); });
    hex.addEventListener('input', function () {
      var v = hex.value.trim();
      if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)) setColor(v.toUpperCase());
      else if (!v) setColor('');
    });
    cRow.appendChild(pick);
    cRow.appendChild(hex);

    var sw = el('div', 'cl-swatches');
    SWATCHES.forEach(function (col) {
      var sb = el('button', 'cl-swatch');
      sb.type = 'button';
      sb.title = col;
      sb.style.background = col;
      sb.addEventListener('click', function () { setColor(col); });
      sw.appendChild(sb);
    });
    var none = el('button', 'cl-swatch is-none', '无');
    none.type = 'button';
    none.title = '透明 / 不设';
    none.addEventListener('click', function () { setColor(''); });
    sw.appendChild(none);

    var box = el('div');
    box.appendChild(cRow);
    box.appendChild(sw);
    return box;
  }

  function styleRangeNode(target, f, val, commit) {
    var min = f.min != null ? f.min : 0;
    var max = f.max != null ? f.max : 100;
    var step = f.step != null ? f.step : 1;
    var start = numOf(val, numOf(f.def, min));
    var row = el('div', 'cl-ctl cl-ctl-range');
    var rg = document.createElement('input');
    rg.type = 'range';
    rg.min = min;
    rg.max = max;
    rg.step = step;
    rg.value = Math.min(max, Math.max(min, start));
    var box = document.createElement('input');
    box.type = 'number';
    box.className = 'cl-num';
    box.min = min;
    box.max = max;
    box.step = step;
    box.value = fmtNum(rg.value);
    box.title = '可直接输入数字' + (f.unit ? '（单位：' + String(f.unit).trim() + '）' : '');
    var snap = function (v) {
      var n = Number(v);
      if (!isFinite(n)) return null;
      n = Math.min(max, Math.max(min, n));
      n = Math.round(n / step) * step;
      return Math.round(n * 1000) / 1000;
    };
    var paint = function (v, fromBox) {
      var n = snap(v);
      if (n == null) return;
      rg.value = String(n);
      if (!fromBox) box.value = fmtNum(n);
      commit(n, true);
    };
    rg.addEventListener('input', function () { paint(rg.value, false); });
    box.addEventListener('input', function () {
      var raw = String(box.value == null ? '' : box.value).trim();
      if (!raw || raw === '-' || raw === '.' || raw === '-.') return;
      paint(raw, true);
    });
    box.addEventListener('change', function () {
      var n = snap(box.value);
      if (n == null) { box.value = fmtNum(rg.value); return; }
      box.value = fmtNum(n);
      paint(n, true);
    });
    row.appendChild(rg);
    row.appendChild(box);
    if (f.unit) row.appendChild(el('span', 'cl-ctl-unit', String(f.unit).trim()));
    return row;
  }

  function appearanceBox(target, onChange) {
    var wrap = el('div', 'cl-appear');
    var st = target.style || {};
    STYLE_FIELDS.forEach(function (f) {
      var field = el('div', 'ps-field');
      field.appendChild(el('label', null, f.label));
      var commit = function (v, light) {
        setStyleKey(target, f.k, v);
        onChange(light);
      };
      field.appendChild(f.type === 'color'
        ? styleColorNode(target, f, st[f.k], commit)
        : styleRangeNode(target, f, st[f.k], commit));
      if (f.hint) field.appendChild(el('div', 'cl-hint', f.hint));
      wrap.appendChild(field);
    });
    return wrap;
  }

  function resetStyle(target) {
    if (target.style && typeof target.style === 'object') {
      STYLE_FIELDS.forEach(function (f) { delete target.style[f.k]; });
      if (!Object.keys(target.style).length) target.style = {};
    }
    state.draft.dirty = true;
    pushHistory();
    renderProps();
    refreshCanvas();
  }

  function renderMetaBlock() {
    var d = state.draft;
    var box = el('div', 'cl-meta');
    box.appendChild(sectionTitle('入库信息'));

    var tagField = el('div', 'ps-field');
    tagField.appendChild(el('label', null, '标签（逗号分隔）'));
    var tagInp = document.createElement('input');
    tagInp.type = 'text';
    tagInp.value = d.tagsText;
    tagInp.placeholder = '如 规模结构, 中证500';
    tagInp.addEventListener('input', function () {
      d.tagsText = tagInp.value;
      d.dirty = true;
      touchDraft();
    });
    tagField.appendChild(tagInp);
    box.appendChild(tagField);

    var noteField = el('div', 'ps-field');
    noteField.appendChild(el('label', null, '备注（给同事看的用法说明）'));
    var noteInp = document.createElement('textarea');
    noteInp.value = d.note;
    noteInp.addEventListener('input', function () {
      d.note = noteInp.value;
      d.dirty = true;
      touchDraft();
    });
    noteField.appendChild(noteInp);
    box.appendChild(noteField);
    return box;
  }

  /* ------------------------------ 保存 ------------------------------ */

  function draftPayload() {
    var d = state.draft;
    var payload = {
      kind: d.kind,
      name: String(d.name || '').trim(),
      group: d.group,
      tags: splitTags(d.tagsText),
      note: String(d.note || '').trim(),
      span: d.span || 100
    };
    if (d.kind === 'floor') {
      payload.shell = d.shell;
      payload.preset = d.preset || '';
      payload.blocks = d.blocks.map(function (b) {
        return { id: b.id, tpl: b.tpl, span: b.span || 100, content: b.content || {}, bind: T.clone(b.bind || {}), style: T.clone(b.style || {}) };
      });
      /* 多层版式：第一层跟随当前编辑内容，其余层原样保留，避免编辑后拆散 */
      if (d.floors && d.floors.length) {
        payload.floors = d.floors.map(function (f, i) {
          return {
            shell: i === 0 ? (d.shell || f.shell || 'floor-card') : (f.shell || 'floor-card'),
            preset: i === 0 ? (d.preset || '') : (f.preset || ''),
            name: f.name || '',
            blocks: i === 0 ? payload.blocks : (f.blocks || [])
          };
        });
      }
    } else {
      payload.tpl = d.tpl;
      payload.content = d.content || {};
      payload.bind = T.clone(d.bind || {});
      payload.style = T.clone(d.style || {});
    }
    if (!d.id) payload.source = d.preset ? 'preset' : 'manual';
    return payload;
  }

  /* ------------------------------ 保存前冒烟 ------------------------------
     用推产品同一套渲染管线（renderPage + mountAllCharts + fitFree）在离屏容器里
     把要存的东西先画一遍。画不出内容 / 图表是空壳 / 画布 0×0 一律先拦下来问一句，
     不让「存进去在推产品里是一整块空白」的组件进库 —— 那种问题事后排查比保存时
     拦下贵得多。 */
  var SMOKE_W = 1080;

  function smokeItemOf(payload) {
    if (payload.kind === 'floor') {
      return { kind: 'floor', shell: payload.shell, preset: payload.preset || '', blocks: payload.blocks || [] };
    }
    return {
      kind: 'block', tpl: payload.tpl, content: payload.content || {},
      span: payload.span || 100, bind: payload.bind || {}, style: payload.style || {}
    };
  }

  var SMOKE_CHART_SEL = '.ps-chart,[data-chart-type],[data-chart-series],[data-chart],[data-role="chart"]';

  /* 返回 { blockers, warnings }：
     blockers = 一定是坏件（图表没画出来 / 画布 0×0），保存前要拦一下；
     warnings = 可疑但合法（分隔线、留白这类本来就该是空的），只提示不拦。 */
  function smokeCheck(payload) {
    var out = { blockers: [], warnings: [] };
    if (!window.echarts) return out;
    var host = document.createElement('div');
    host.setAttribute('data-smoke', '1');
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + SMOKE_W +
      'px;height:2px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1';
    document.body.appendChild(host);
    try {
      var item = smokeItemOf(payload);
      paintPreview(host, item, { width: SMOKE_W });
      var page = host.querySelector('.push-page') || host;
      var doc = docOfItem(item);
      if (R.mountAllCharts) R.mountAllCharts(page, doc);
      if (R.fitFree) R.fitFree(page);

      var text = String(page.innerText || '').replace(/\s+/g, '');
      var hasChart = !!page.querySelector(SMOKE_CHART_SEL);
      if (!text && !hasChart && !page.querySelector('img')) {
        out.warnings.push('渲染出来是空的（没有文字、没有图表、没有图片）');
      }

      /* 图表必须真的画出来了：只看最外层图表单元，嵌在里面的子节点跳过 */
      var seen = 0;
      qa(SMOKE_CHART_SEL, page).forEach(function (n) {
        if (n.parentElement && n.parentElement.closest && n.parentElement.closest(SMOKE_CHART_SEL)) return;
        seen += 1;
        var cv = n.querySelector('canvas, svg');
        if (!cv) { out.blockers.push('第 ' + seen + ' 个图表没有画出来'); return; }
        var r = cv.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) out.blockers.push('第 ' + seen + ' 个图表画出来是 0 尺寸');
      });

      /* 任何 0×0 的 canvas 都是「引擎没起来」的信号 */
      qa('canvas', page).forEach(function (cv) {
        var r = cv.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) out.blockers.push('有一块图表画布是 0 尺寸');
      });
    } catch (e) {
      out.warnings.push('预渲染出错：' + (e && e.message ? e.message : e));
    } finally {
      try { R.disposeCharts(host); } catch (e2) { /* noop */ }
      if (host.parentNode) host.parentNode.removeChild(host);
    }
    return out;
  }

  async function saveDraft() {
    if (state.saving || !state.draft) return;
    var payload = draftPayload();
    if (!payload.name) { toast('先给组件起个名字'); return; }
    if (payload.kind === 'block' && !payload.tpl) { toast('先选一个组件类型'); return; }
    var smoke = smokeCheck(payload);
    if (smoke.blockers.length) {
      var msg = '这个组件在推产品里显示不出来：\n\n· ' + smoke.blockers.join('\n· ') +
        '\n\n仍然保存吗？（建议先回去检查图表数据是否填全）';
      if (!window.confirm(msg)) return;
    }
    var draft = state.draft;
    var saveBtn = state.modal && q('.cl-modal-actions .as-btn-primary', state.modal);
    state.saving = true;
    if (saveBtn) { saveBtn.disabled = true; saveBtn.classList.add('is-busy'); }
    try {
      if (draft.id) {
        await api('/api/complib/' + draft.id, { method: 'PUT', body: payload });
      } else {
        var res = await api('/api/complib', { method: 'POST', body: payload });
        if (res && res.item && res.item.id) draft.id = res.item.id;
      }
      draft.dirty = false;
      clearDraftDisk();
      toast(smoke.warnings.length ? '已保存（注意：' + smoke.warnings[0] + '）' : '已保存到组件库');
      closeModal();
      await load();
    } catch (e) {
      toast('保存失败：' + e.message);
    } finally {
      state.saving = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.classList.remove('is-busy'); }
    }
  }

  /* ------------------------------ 绑定 ------------------------------ */

  function bind() {
    var sw = root.querySelector('#asSwitch');
    if (sw) {
      qa('button', sw).forEach(function (b) {
        b.addEventListener('click', function () { switchPane(b.getAttribute('data-pane')); });
      });
    }
    var tabs = q('#clTabs');
    if (tabs) qa('button', tabs).forEach(function (b) {
      b.addEventListener('click', function () {
        qa('button', tabs).forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        state.group = b.getAttribute('data-group');
        load();
      });
    });
    var search = q('#clSearch');
    if (search) {
      var timer = null;
      search.addEventListener('input', function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () { state.q = search.value.trim(); load(); }, 240);
      });
    }
    var studioBtn = q('#clChartStudio');
    if (studioBtn) studioBtn.addEventListener('click', openChartStudio);
    // 图表工坊关闭后图表的增删改已经落库，这里静默刷新列表（detail 为空表示外部模块派发）
    window.addEventListener('complib:changed', function (e) {
      if (e && e.detail) return;
      if (state.loaded && !state.modal && root && root.offsetParent !== null) load();
    });
    var newBtn = q('#clNew');
    if (newBtn) {
      newBtn.addEventListener('click', function () {
        var mask = el('div', 'cl-zoom');
        var card = el('div', 'cl-zoom-card cl-zoom-narrow');
        var bar = el('div', 'cl-zoom-bar');
        bar.appendChild(el('b', null, '新建什么？'));
        bar.appendChild(el('span', 'sp'));
        var close = el('button', 'as-btn as-btn-ghost', '关闭');
        close.type = 'button';
        bar.appendChild(close);
        card.appendChild(bar);
        var body = el('div', 'cl-new-body');
        [
          ['block', '单个组件', '从全部原子组件里挑一个：标题、正文、圆卡、柱状图、环形图、雷达图、图片、备查表、色块横幅、观点卡、自由画布……'],
          ['chart', '图表工坊', '做柱状 / 折线 / 面积 / 条形 / 饼图 / 环形图：录入自己的数据，调配色、标题样式与贴纸，做好自动存进组件库，可直接插入推产品。'],
          ['ai', '上传图片 AI 解析', '传一张设计稿 / 截图，AI 认出里面的文字、数字、标签与图表，直接变成可编辑组件；颜色、字体、样式都能再改，也能绑 Wind。'],
          ['floor', '整层版式', '选楼层外壳，一层里拼多个组件，直接当整层素材复用。']
        ].forEach(function (row) {
          var b = el('button', 'cl-new-card');
          b.type = 'button';
          b.appendChild(el('b', null, row[1]));
          b.appendChild(el('span', null, row[2]));
          b.addEventListener('click', function () {
            shut();
            if (row[0] === 'ai') openAiCreate();
            else if (row[0] === 'chart') openChartStudio();
            else openBlankEditor(row[0]);
          });
          body.appendChild(b);
        });
        card.appendChild(body);
        mask.appendChild(card);
        document.body.appendChild(mask);
        function shut() { if (mask.parentNode) mask.parentNode.removeChild(mask); document.removeEventListener('keydown', onKey); }
        function onKey(e) { if (e.key === 'Escape') shut(); }
        document.addEventListener('keydown', onKey);
        close.addEventListener('click', shut);
        mask.addEventListener('click', function (e) { if (e.target === mask) shut(); });
      });
    }
    var assetBtn = q('#clAssetBtn');
    if (assetBtn) assetBtn.addEventListener('click', openAssetPicker);

    window.addEventListener('resize', function () {
      if (state.modal) refreshCanvas();
    });
  }

  /* ---------------------------- 跨模块 API ---------------------------- */

  function findItem(ref) {
    if (!ref) return null;
    if (typeof ref === 'object') return ref;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === ref) return state.items[i];
    }
    return null;
  }

  /* 通用取用器：任何业务模块（推产品 / 做持营 / 未来的模块）都能调
     var item = await CompLib.pick({ title: '从组件库插入' });
     返回被选中的 item，取消则返回 null。 */
  function pick(opts) {
    var o = opts || {};
    return new Promise(function (resolve) {
      var mask = el('div', 'cl-pick-mask');
      var box = el('div', 'cl-pick');
      var bar = el('div', 'cl-pick-bar');
      bar.appendChild(el('b', null, o.title || '从组件库取一个组件'));
      bar.appendChild(el('span', 'cl-pick-sub', o.hint || '点选即插入；单个组件会自动包成一层'));
      var sp = el('span', 'sp');
      bar.appendChild(sp);
      var closeBtn = el('button', 'as-btn as-btn-ghost', '取消');
      closeBtn.type = 'button';
      bar.appendChild(closeBtn);

      var tools = el('div', 'cl-pick-tools');
      var chips = el('div', 'cl-pick-chips');
      var search = el('input', 'cl-pick-search');
      search.type = 'search';
      search.placeholder = '搜索组件名 / 标签';
      tools.appendChild(chips);
      tools.appendChild(search);

      var grid = el('div', 'cl-pick-grid');
      box.appendChild(bar);
      box.appendChild(tools);
      box.appendChild(grid);
      mask.appendChild(box);
      document.body.appendChild(mask);

      var pstate = { group: o.group || 'all', q: '' };
      var groups = {};
      var lastItems = [];

      function shut(item) {
        document.removeEventListener('keydown', onKey);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        if (item) markUsage(item);
        resolve(item || null);
      }
      function onKey(e) { if (e.key === 'Escape') shut(null); }
      document.addEventListener('keydown', onKey);
      closeBtn.addEventListener('click', function () { shut(null); });
      mask.addEventListener('click', function (e) { if (e.target === mask) shut(null); });

      function renderChips() {
        chips.innerHTML = '';
        var often = lastItems.some(function (it) { return usageCount(it) > 0; });
        var keys = ['all'];
        if (often) keys.push('often');
        keys = keys.concat(Object.keys(groups));
        keys.forEach(function (k) {
          var label = k === 'all' ? '全部'
            : k === 'often' ? '常用'
            : (groups[k] || groupLabel(k));
          var b = el('button', 'cl-chip' + (pstate.group === k ? ' on' : ''), label);
          b.type = 'button';
          b.addEventListener('click', function () { pstate.group = k; fill(); });
          chips.appendChild(b);
        });
      }

      async function fill() {
        var params = [];
        if (pstate.group !== 'all' && pstate.group !== 'often') params.push('group=' + encodeURIComponent(pstate.group));
        if (pstate.q) params.push('q=' + encodeURIComponent(pstate.q));
        grid.innerHTML = '';
        grid.appendChild(skeletonCards(6));
        var data;
        try {
          data = await api('/api/complib' + (params.length ? '?' + params.join('&') : ''));
        } catch (e) {
          grid.innerHTML = '';
          grid.appendChild(el('div', 'cl-pick-empty', '组件库加载失败：' + e.message));
          return;
        }
        groups = data.groups || groups;
        var items = (data.items || []).slice();
        if (pstate.group === 'often') items = items.filter(function (it) { return usageCount(it) > 0; });
        if (pstate.group === 'all' || pstate.group === 'often') items = sortByUsage(items);
        lastItems = items;
        renderChips();
        grid.innerHTML = '';
        if (!items.length) {
          grid.appendChild(el('div', 'cl-pick-empty', pstate.q
            ? '没有匹配「' + pstate.q + '」的组件'
            : (pstate.group === 'often' ? '还没有常用组件：用过的组件会自动出现在这里' : '还没有组件，先去组件库建一个')));
          return;
        }
        items.forEach(function (item) {
          var card = el('div', 'cl-pick-card');
          var stage = el('div', 'cl-pick-stage');
          stage.setAttribute('data-preview', '1');
          var ops = el('div', 'cl-pick-ops');
          var pv = el('button', 'cl-pick-op', '预览');
          var ins = el('button', 'cl-pick-op is-primary', '插入');
          pv.type = ins.type = 'button';
          ops.appendChild(pv);
          ops.appendChild(ins);
          var meta = el('div', 'cl-pick-meta');
          meta.appendChild(el('b', null, item.name));
          meta.appendChild(el('span', 'cl-pick-usage', cardMetaText(item, 0)));
          card.appendChild(stage);
          card.appendChild(ops);
          card.appendChild(meta);
          grid.appendChild(card);
          paintPreview(stage, item, {
            fixed: 168,
            onSize: function (h) { updateCardMeta(card, item, h); }
          });
          pv.addEventListener('click', function (e) {
            e.stopPropagation();
            openEntryPreview(item, function () { shut(item); });
          });
          ins.addEventListener('click', function (e) { e.stopPropagation(); shut(item); });
          card.addEventListener('click', function () { shut(item); });
        });
      }

      var timer = null;
      search.addEventListener('input', function () {
        pstate.q = String(search.value || '').trim();
        if (timer) clearTimeout(timer);
        timer = setTimeout(fill, 220);
      });

      fill();
    });
  }

  window.CompLib = {
    open: function () { switchPane('lib'); },
    reload: load,
    pick: pick,
    // 给外部模块复用的渲染器：把 item 画进任意容器（推产品右栏就靠这两个）
    preview: function (host, item, opts) { return paintPreview(host, item, opts || {}); },
    // 保存前冒烟：组件创造工作区（新建组件的主链路）也靠它拦坏件
    smoke: smokeCheck,
    docOf: docOfItem,
    list: function () { return state.items.slice(); },
    get: function (id) { return findItem(id); },
    // 变成 PushTpl block，可直接 push 进 doc.floors[i].blocks（接受 id 或 item）
    toBlock: function (ref) {
      var item = findItem(ref);
      if (!item || item.kind !== 'block') return null;
      return T.makeBlock(item.tpl, item.span || 100, item.content || {}, item.bind || {});
    },
    // 变成整层，可直接塞进 doc.floors（接受 id 或 item）；多层版式只还原第一层
    toFloor: function (ref) {
      var item = findItem(ref);
      if (!item) return null;
      if (item.kind === 'floor') {
        var one = floorLayers(item)[0] || {};
        return {
          id: T.uid('f'),
          tpl: one.shell || 'floor-card',
          preset: one.preset || '',
          freq: 'mid',
          lock: false,
          blocks: (one.blocks || []).map(function (b) {
            return T.makeBlock(b.tpl, b.span || 100, b.content || {}, b.bind || {});
          })
        };
      }
      return {
        id: T.uid('f'),
        tpl: 'floor-card',
        preset: '',
        freq: 'mid',
        lock: false,
        blocks: [T.makeBlock(item.tpl, item.span || 100, item.content || {}, item.bind || {})]
      };
    },
    // 变成楼层数组：多层版式一次还原 N 层，单个组件包成 1 层（推产品插入用这个）
    toFloors: function (ref) {
      var item = findItem(ref);
      if (!item) return [];
      if (item.kind === 'floor') {
        return floorLayers(item).map(function (f) {
          return {
            id: T.uid('f'),
            tpl: f.shell || 'floor-card',
            preset: f.preset || '',
            freq: 'mid',
            lock: false,
            blocks: (f.blocks || []).map(function (b) {
              var blk = T.makeBlock(b.tpl, b.span || 100, b.content || {}, b.bind || {});
              if (b.style && Object.keys(b.style).length) blk.style = T.clone(b.style);
              return blk;
            })
          };
        });
      }
      return [{
        id: T.uid('f'),
        tpl: 'floor-card',
        preset: '',
        freq: 'mid',
        lock: false,
        blocks: [T.makeBlock(item.tpl, item.span || 100, item.content || {}, item.bind || {})]
      }];
    },
    // 单组件 → 单独一层（推产品里「插入到当前楼层之后」最常用）
    fieldNode: function (comp, f, content, after, block) {
      return fieldNode(comp, f, content, after, block);
    },
    pickImage: pickImage,
    imageFileToDataUrl: imageFileToDataUrl,
    // 组件创造工作区复用的内部入口（不改变原有逻辑）
    chartStudio: openChartStudio,
    assetImport: openAssetPicker,
    newFloor: function () { openBlankEditor('floor'); },
    EDITOR: { openBlank: openBlankEditor, openItem: openEditorFromItem }
  };

  /* ------------------------------ 启动 ------------------------------ */

  function init() {
    bind();
    if (!libPane.hidden) load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
