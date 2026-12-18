/* ps-complib.js — 运营平台组件库对接（浏览 / 搜索 / 添加到画布 / 从画布保存到组件库） */
(function () {
  const C = window.PSCore;
  const R = window.PSRender;
  const $ = (id) => document.getElementById(id);
  const Ap = () => window.PSApp;

  const S = {
    all: [],
    groups: {},
    loaded: false,
    loading: false,
    activeGroup: 'all',
    q: '',
    adding: false,
    saving: false,
    searchTimer: null,
  };

  const thumbCache = Object.create(null);
  const thumbQueue = [];
  let thumbBusy = false;
  let frameEl = null;
  let frameReady = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function errText(e) {
    return String((e && e.message) || e || '未知错误');
  }
  function toast(msg) {
    const A = window.PSApp;
    if (A && typeof A.toast === 'function') A.toast(msg);
  }
  function setStat(msg) {
    const el = $('complibStat');
    if (el) el.textContent = String(msg || '');
  }
  function setSaveStatus(msg, kind) {
    const el = $('complibSaveStatus');
    if (!el) return;
    el.textContent = String(msg || '');
    el.style.color = kind === 'ok' ? '#15803d' : (kind === 'err' ? '#dc2626' : '');
  }

  /* ---------------- 组件库读取 / 过滤 / 渲染 ---------------- */
  async function loadLib(force) {
    if (S.loading) return;
    S.loading = true;
    setStat('正在加载组件库…');
    try {
      const res = await fetch('/api/complib', { cache: 'no-store' });
      const data = await res.json();
      if (!data || !data.ok) throw new Error((data && data.error) || '加载失败');
      S.all = Array.isArray(data.items) ? data.items : [];
      S.groups = data.groups && typeof data.groups === 'object' ? data.groups : {};
      S.loaded = true;
      fillGroupControls();
      renderList();
      const gKeys = Object.keys(S.groups);
      setStat('共 ' + S.all.length + ' 个组件' + (gKeys.length ? '，' + gKeys.length + ' 个分类' : ''));
    } catch (e) {
      setStat('组件库加载失败：' + errText(e));
      if (!S.loaded) {
        const host = $('complibList');
        if (host) host.innerHTML = '<div class="ps-cl-empty">组件库加载失败：' + esc(errText(e)) + '</div>';
      }
    } finally {
      S.loading = false;
    }
  }

  function allGroupKeys() {
    const keys = Object.keys(S.groups || {});
    (S.all || []).forEach((it) => {
      const g = String(it.group || '');
      if (g && keys.indexOf(g) < 0) keys.push(g);
    });
    return keys;
  }

  function fillGroupControls() {
    const counts = {};
    (S.all || []).forEach((it) => {
      const g = String(it.group || '');
      counts[g] = (counts[g] || 0) + 1;
    });
    const keys = allGroupKeys();
    const sel = $('complibGroup');
    if (sel) {
      let opts = '<option value="all">全部分类（' + S.all.length + '）</option>';
      keys.forEach((k) => {
        opts += '<option value="' + esc(k) + '">' + esc(k) + '（' + (counts[k] || 0) + '）</option>';
      });
      if (counts['']) opts += '<option value="">未分类（' + counts[''] + '）</option>';
      sel.innerHTML = opts;
      const valid = S.activeGroup === 'all' || keys.indexOf(S.activeGroup) >= 0 || (S.activeGroup === '' && counts['']);
      if (!valid) S.activeGroup = 'all';
      sel.value = S.activeGroup;
    }
    const dl = $('complibGroupList');
    if (dl) {
      dl.innerHTML = keys.map((k) => '<option value="' + esc(k) + '"></option>').join('');
    }
  }

  function filteredItems() {
    const q = String(S.q || '').trim().toLowerCase();
    return (S.all || []).filter((it) => {
      if (S.activeGroup !== 'all') {
        if (String(it.group || '') !== S.activeGroup) return false;
      }
      if (!q) return true;
      const hay = [
        it.name, it.group, it.groupLabel, it.tpl, it.sourceLabel, it.note,
        (Array.isArray(it.tags) ? it.tags : []).join(' '),
      ].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function itemById(id) {
    const key = String(id || '');
    for (let i = 0; i < S.all.length; i++) {
      if (String(S.all[i].id || '') === key) return S.all[i];
    }
    return null;
  }

  function extractHtmlImg(item) {
    if (!item || item.tpl !== 'free-html') return '';
    const html = item.content && item.content.html;
    if (typeof html !== 'string' || !html) return '';
    const m = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(html);
    return m ? m[1] : '';
  }

  function staticThumbOf(item) {
    const from = (item && item.from) || {};
    if (typeof from.thumb === 'string' && from.thumb) return from.thumb;
    const psc = from.pscanv || {};
    if (typeof psc.flat === 'string' && psc.flat) return psc.flat;
    return extractHtmlImg(item);
  }

  function kindLabel(it) {
    if (!it) return '';
    if (it.kind === 'floor') return '整层版式';
    if (it.tpl === 'free-html') return '自由版式';
    return '组件';
  }

  function cardHtml(it) {
    const id = String(it.id || '');
    const tags = (Array.isArray(it.tags) ? it.tags : []).slice(0, 4)
      .map((t) => '<span>#' + esc(t) + '</span>').join('');
    const gl = it.groupLabel && it.groupLabel !== '未分类' ? it.groupLabel : '';
    const meta = [gl, it.sourceLabel || '', kindLabel(it)].filter(Boolean).join(' · ');
    const st = staticThumbOf(it);
    const thumbInner = st ? ('<img alt="" src="' + esc(st) + '" draggable="false">') : '加载中…';
    return '<div class="ps-cl-card" data-id="' + esc(id) + '">' +
      '<div class="ps-cl-thumb" data-thumb="' + esc(id) + '">' + thumbInner + '</div>' +
      '<div class="ps-cl-info">' +
        '<div class="ps-cl-name" title="' + esc(it.name || '') + '">' + esc(it.name || '未命名组件') + '</div>' +
        '<div class="ps-cl-meta">' + esc(meta) + '</div>' +
        (tags ? '<div class="ps-cl-tags">' + tags + '</div>' : '') +
        '<div class="ps-cl-actions"><button class="ps-btn sm primary" data-act="add" data-id="' + esc(id) + '">＋ 添加到画布</button></div>' +
      '</div>' +
    '</div>';
  }

  function renderList() {
    const host = $('complibList');
    if (!host) return;
    const items = filteredItems();
    const total = (S.all || []).length;
    const cnt = $('complibCount');
    if (cnt) {
      const filtering = String(S.q || '').trim() || S.activeGroup !== 'all';
      cnt.textContent = filtering ? ('（' + items.length + ' / ' + total + '）') : ('（共 ' + total + ' 个）');
    }
    if (!items.length) {
      host.innerHTML = '<div class="ps-cl-empty">' + (
        total
          ? '没有匹配的组件。'
          : '组件库还是空的。可以在下方把画布或选中的图层「保存到组件库」，之后就能直接添加到这里。'
      ) + '</div>';
      return;
    }
    host.innerHTML = items.map(cardHtml).join('');
    runThumbs(host);
  }

  /* ---------------- 缩略图（静态优先，缺失时用隐藏 iframe 渲染） ---------------- */
  function setThumbEl(el, url) {
    if (!el) return;
    if (url === null || url === undefined) { el.textContent = '加载中…'; return; }
    if (!url) { el.textContent = '无预览'; return; }
    el.innerHTML = '';
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = url;
    el.appendChild(img);
  }

  function inDom(el) {
    if (!el || !el.isConnected) return false;
    const host = $('complibList');
    return !!host && host.contains(el);
  }

  function updateThumbs(id, url) {
    const host = $('complibList');
    if (!host) return;
    const els = host.querySelectorAll('[data-thumb]');
    els.forEach((el) => {
      if (el.getAttribute('data-thumb') === id) setThumbEl(el, url);
    });
  }

  function enqueueThumb(id) {
    if (thumbQueue.indexOf(id) >= 0) return;
    thumbQueue.push(id);
  }

  function runThumbs(host) {
    if (!host) return;
    const els = host.querySelectorAll('[data-thumb]');
    els.forEach((el) => {
      const id = el.getAttribute('data-thumb');
      if (!id) return;
      if (el.querySelector('img')) return;
      const cached = thumbCache[id];
      if (typeof cached === 'string') {
        setThumbEl(el, cached || '');
        return;
      }
      enqueueThumb(id);
    });
    pumpThumbs();
  }

  async function pumpThumbs() {
    if (thumbBusy) return;
    thumbBusy = true;
    try {
      while (thumbQueue.length) {
        const id = thumbQueue.shift();
        const item = itemById(id);
        if (!item) { updateThumbs(id, ''); continue; }
        let fr = null;
        try {
          fr = await ensureFrame();
        } catch (e) {
          updateThumbs(id, '');
          while (thumbQueue.length) {
            const rid = thumbQueue.shift();
            updateThumbs(rid, '');
          }
          break;
        }
        let url = '';
        try {
          const res = await fr.__renderItem(item, { scale: 0.16, jpeg: true, quality: 0.7, bg: '#ffffff', timeout: 5000 });
          if (res && res.ok && res.dataUrl) url = res.dataUrl;
        } catch (e) {
          console.warn('[pscanvas-complib] 缩略图渲染失败', id, e);
        }
        thumbCache[id] = url;
        updateThumbs(id, url);
      }
    } finally {
      thumbBusy = false;
    }
  }

  function ensureFrame() {
    if (frameEl && frameEl.contentWindow && frameEl.contentWindow.__ready && typeof frameEl.contentWindow.__renderItem === 'function') {
      return Promise.resolve(frameEl.contentWindow);
    }
    if (frameReady) return frameReady;
    frameReady = new Promise((resolve, reject) => {
      let done = false;
      let tries = 0;
      const ifr = document.createElement('iframe');
      ifr.id = 'complibFrame';
      ifr.setAttribute('aria-hidden', 'true');
      ifr.style.cssText = 'position:fixed;left:-20000px;top:0;width:1120px;height:900px;border:0;opacity:0;pointer-events:none;';
      function fail(msg) {
        if (done) return;
        done = true;
        try { if (ifr.parentNode) ifr.parentNode.removeChild(ifr); } catch (e) { /* ignore */ }
        if (frameEl === ifr) frameEl = null;
        frameReady = null;
        reject(new Error(msg || '组件渲染器加载失败'));
      }
      function check() {
        if (done) return;
        let w = null;
        try { w = ifr.contentWindow; } catch (e) { w = null; }
        if (w && w.__ready && typeof w.__renderItem === 'function') {
          done = true;
          frameEl = ifr;
          resolve(w);
          return;
        }
        tries += 1;
        if (tries > 120) { fail('组件渲染器加载超时'); return; }
        setTimeout(check, 100);
      }
      ifr.addEventListener('error', () => fail('组件渲染器加载失败'));
      ifr.src = '/pscanvas/frame.html?v=2';
      document.body.appendChild(ifr);
      setTimeout(check, 80);
    });
    return frameReady;
  }

  /* ---------------- 添加到画布（矢量图层优先，光栅兜底） ---------------- */
  function cloneLayerTree(layers) {
    const out = [];
    (Array.isArray(layers) ? layers : []).forEach((src) => {
      if (!src || typeof src !== 'object') return;
      const l = Object.assign({}, src);
      ['stroke', 'shadow', 'gradient', 'fx', 'crop', 'adjust'].forEach((k) => {
        if (l[k] && typeof l[k] === 'object') {
          try { l[k] = JSON.parse(JSON.stringify(l[k])); } catch (e) { /* ignore */ }
        }
      });
      if (Array.isArray(l.paraStyle)) {
        try { l.paraStyle = JSON.parse(JSON.stringify(l.paraStyle)); } catch (e) { /* ignore */ }
      }
      if (Array.isArray(l.runs)) {
        try { l.runs = JSON.parse(JSON.stringify(l.runs)); } catch (e) { /* ignore */ }
      }
      delete l.psdSrc;
      if (l.type === 'text' && l.editBox) {
        l.x = C.num(l.editBox.x, C.num(l.x, 100));
        l.y = C.num(l.editBox.y, C.num(l.y, 100));
        l.w = Math.max(1, C.num(l.editBox.w, C.num(l.w, 480)));
        l.h = Math.max(1, C.num(l.editBox.h, C.num(l.h, 80)));
        l.rotation = C.num(l.editBox.rotation, C.num(l.rotation, 0));
      }
      delete l.editBox;
      if (l.type === 'text' && !Array.isArray(l.paraStyle)) l.paraStyle = [];
      if (l.type === 'group') {
        l.children = cloneLayerTree(l.children || []);
        l.expanded = true;
      }
      l.id = C.uid(l.type || 'layer');
      out.push(l);
    });
    return out;
  }

  function boundsOfLayers(layers) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    (layers || []).forEach((l) => {
      if (!l || l.type === 'adjustment') return;
      const b = R.layerBounds(l);
      if (!b) return;
      x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
      x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
    });
    if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 1, h: 1 };
    return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
  }

  function transformLayers(layers, bx, by, scale, dx, dy) {
    const round = (v) => Math.round(v * 100) / 100;
    const mul = (v) => (scale === 1 ? C.num(v, 0) : round(C.num(v, 0) * scale));
    function walk(list) {
      (list || []).forEach((l) => {
        if (!l || typeof l !== 'object') return;
        if (l.type === 'group') { walk(l.children); return; }
        if (l.type === 'adjustment') return;
        l.x = round((C.num(l.x, 0) - bx) * scale + dx);
        l.y = round((C.num(l.y, 0) - by) * scale + dy);
        if (l.w != null) l.w = round(C.num(l.w, 0) * scale);
        if (l.h != null) l.h = round(C.num(l.h, 0) * scale);
        if (l.type === 'text') {
          if (l.size != null) l.size = Math.max(1, mul(l.size));
          if (l.letterSpacing != null) l.letterSpacing = mul(l.letterSpacing);
          if (Array.isArray(l.paraStyle)) {
            l.paraStyle.forEach((ps) => {
              if (!ps) return;
              if (ps.size != null) ps.size = Math.max(1, mul(ps.size));
              if (ps.letterSpacing != null) ps.letterSpacing = mul(ps.letterSpacing);
              if (ps.paragraphSpacing != null) ps.paragraphSpacing = mul(ps.paragraphSpacing);
            });
          }
          if (Array.isArray(l.runs)) {
            l.runs.forEach((r) => {
              if (!r) return;
              if (r.size != null) r.size = Math.max(1, mul(r.size));
              if (r.letterSpacing != null) r.letterSpacing = mul(r.letterSpacing);
            });
          }
          if (l.stroke && l.stroke.width != null) l.stroke.width = mul(l.stroke.width);
          if (l.shadow) {
            if (l.shadow.blur != null) l.shadow.blur = mul(l.shadow.blur);
            if (l.shadow.x != null) l.shadow.x = mul(l.shadow.x);
            if (l.shadow.y != null) l.shadow.y = mul(l.shadow.y);
          }
        }
        if (l.type === 'shape') {
          if (l.strokeWidth != null) l.strokeWidth = mul(l.strokeWidth);
          if (l.radius != null) l.radius = mul(l.radius);
        }
      });
    }
    walk(layers);
  }

  function afterAdd(A, layerId) {
    A.S.psdSelTextIdx = null;
    A.S.psdSelUnitId = null;
    A.S.selectedId = layerId;
    A.pushHistory();
    A.rebuildAll();
    A.scheduleRender();
    A.markDirty();
    if (typeof A.preloadDocImages === 'function') A.preloadDocImages();
  }

  async function addFromLayers(item, psc) {
    const A = Ap();
    const doc = A.S.doc;
    const clones = cloneLayerTree(psc.layers);
    if (!clones.length) throw new Error('组件里没有可用的图层');
    const b = boundsOfLayers(clones);
    const maxW = doc.width * 0.92, maxH = doc.height * 0.92;
    const scale = Math.min(1, maxW / Math.max(1, b.w), maxH / Math.max(1, b.h));
    const newW = b.w * scale, newH = b.h * scale;
    const dx = Math.round((doc.width - newW) / 2);
    const dy = Math.round((doc.height - newH) / 2);
    transformLayers(clones, b.x, b.y, scale, dx, dy);
    let added;
    if (clones.length === 1) {
      added = clones[0];
    } else {
      added = R.createLayer('group', { name: (item && item.name) || '组件', children: clones, expanded: true });
    }
    doc.layers.push(added);
    afterAdd(A, added.id);
  }

  async function resolveRaster(item) {
    const psc = (item && item.from && item.from.pscanv) || {};
    if (typeof psc.flat === 'string' && /^(?:data:image\/|\/|https?:\/\/)/.test(psc.flat)) return psc.flat;
    const htmlImg = extractHtmlImg(item);
    if (htmlImg) return htmlImg;
    const fr = await ensureFrame();
    const res = await fr.__renderItem(item, { scale: 1, jpeg: true, quality: 0.92, bg: '#ffffff', timeout: 8000 });
    if (!res || !res.ok || !res.dataUrl) throw new Error('组件渲染失败');
    return res.dataUrl;
  }

  async function addRasterLayer(item, url) {
    const A = Ap();
    const doc = A.S.doc;
    const src = /^data:/.test(url) ? await A.uploadDataUrl(url) : url;
    const im = await C.loadImage(src);
    const psc = (item && item.from && item.from.pscanv) || {};
    const iw = (im && im.naturalWidth) || psc.width || 1080;
    const ih = (im && im.naturalHeight) || psc.height || 600;
    const scale = Math.min(1, (doc.width * 0.9) / Math.max(1, iw), (doc.height * 0.9) / Math.max(1, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));
    const layer = R.createLayer('image', {
      name: (item && item.name) || '组件',
      x: Math.round((doc.width - w) / 2),
      y: Math.round((doc.height - h) / 2),
      w: w, h: h, src: src, fit: 'cover',
    });
    doc.layers.push(layer);
    afterAdd(A, layer.id);
  }

  function mapPsFont(family) {
    const s = String(family || '').toLowerCase();
    if (/alibaba|puhui|普惠/.test(s)) return 'AlibabaPuHuiTi';
    if (/source\s*han|sourcehans|noto\s*sans|思源/.test(s)) return 'SourceHanSansCN';
    if (/yahei|微软雅黑/.test(s)) return 'Microsoft YaHei';
    if (/simsun|宋体/.test(s)) return 'SimSun';
    if (/simhei|黑体/.test(s)) return 'SimHei';
    if (/kaiti|楷体/.test(s)) return 'KaiTi';
    if (/arial|helvetica|sans-serif|pingfang|system-ui/.test(s)) return 'Arial';
    if (/georgia|times|serif/.test(s)) return 'Georgia';
    return 'AlibabaPuHuiTi';
  }

  /* 运营平台组件素材库的组件（非 pscanv 来源）：渲染后提取文字为可编辑图层，底图保留背景/图片/图表 */
  async function addEditableFromItem(item) {
    const A = Ap();
    const doc = A.S.doc;
    const fr = await ensureFrame();
    if (!fr || typeof fr.__extractItem !== 'function') return null;
    const res = await fr.__extractItem(item, { bg: '#ffffff', jpeg: true, quality: 0.92, timeout: 8000 });
    if (!res || !res.ok || !res.baseDataUrl) return null;
    const textItems = (Array.isArray(res.layers) ? res.layers : [])
      .filter((t) => t && t.type === 'text' && String(t.text == null ? '' : t.text).trim());
    if (!textItems.length) {
      /* 纯图片 / 无可提取文字：用底图走栅格兜底 */
      await addRasterLayer(item, res.baseDataUrl);
      return { mode: 'raster' };
    }
    const bw = Math.max(1, C.num(res.width, 1080));
    const bh = Math.max(1, C.num(res.height, 600));
    const baseSrc = await A.uploadDataUrl(res.baseDataUrl);
    const kids = [
      R.createLayer('image', { name: '底图', x: 0, y: 0, w: bw, h: bh, src: baseSrc, fit: 'cover' }),
    ];
    const used = Object.create(null);
    textItems.forEach((t, i) => {
      const txt = String(t.text);
      const first = (txt.split('\n')[0] || '').replace(/\s+/g, ' ').trim();
      let nm = first ? (first.length > 12 ? first.slice(0, 12) + '…' : first) : ('文字 ' + (i + 1));
      if (used[nm]) { used[nm] += 1; nm = nm + ' ' + used[nm]; } else { used[nm] = 1; }
      const color = /^#[0-9a-f]{6}$/i.test(String(t.color || '')) ? t.color : '#111827';
      kids.push(R.createLayer('text', {
        name: nm,
        text: txt,
        x: C.num(t.x, 0), y: C.num(t.y, 0),
        w: Math.max(1, C.num(t.w, 100)), h: Math.max(1, C.num(t.h, 40)),
        size: Math.max(1, C.num(t.fontSize, 24)),
        color: color,
        font: mapPsFont(t.fontFamily),
        align: (t.align === 'center' || t.align === 'right') ? t.align : 'left',
        lineHeight: Math.max(0.8, Math.min(3, C.num(t.lineHeight, 1.25))),
        letterSpacing: C.num(t.letterSpacing, 0),
        bold: !!t.bold,
        italic: !!t.italic,
        autoFit: false,
      }));
    });
    const b = boundsOfLayers([kids[0]]);
    const maxW = doc.width * 0.92, maxH = doc.height * 0.92;
    const scale = Math.min(1, maxW / Math.max(1, b.w), maxH / Math.max(1, b.h));
    const newW = b.w * scale, newH = b.h * scale;
    const dx = Math.round((doc.width - newW) / 2);
    const dy = Math.round((doc.height - newH) / 2);
    transformLayers(kids, b.x, b.y, scale, dx, dy);
    const group = R.createLayer('group', {
      name: (item && item.name) || '组件',
      children: kids,
      expanded: true,
    });
    doc.layers.push(group);
    afterAdd(A, group.id);
    return { mode: 'editable', textCount: textItems.length };
  }

  async function addItemToCanvas(item, btn) {
    const A = Ap();
    if (!A || !A.S.doc) { toast('画布尚未加载'); return; }
    if (!item) return;
    if (S.adding) { toast('正在添加组件，请稍候…'); return; }
    S.adding = true;
    const oldTxt = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '添加中…'; }
    try {
      const psc = (item.from && item.from.pscanv) || null;
      let doneMsg = '已添加组件：' + (item.name || '未命名组件');
      if (psc && Array.isArray(psc.layers) && psc.layers.length) {
        await addFromLayers(item, psc);
      } else {
        let handled = null;
        try {
          handled = await addEditableFromItem(item);
        } catch (e) {
          console.warn('[pscanvas-complib] 可编辑提取失败，回落光栅导入', e);
          handled = null;
        }
        if (!handled) {
          const url = await resolveRaster(item);
          await addRasterLayer(item, url);
        } else if (handled.mode === 'editable') {
          doneMsg = '已作为可编辑组件添加（' + handled.textCount + ' 个文字层）';
        }
      }
      toast(doneMsg);
    } catch (e) {
      toast('添加组件失败：' + errText(e));
    } finally {
      S.adding = false;
      if (btn) { btn.disabled = false; btn.textContent = oldTxt || '＋ 添加到画布'; }
    }
  }

  /* ---------------- 画布 → 组件库 ---------------- */
  async function cleanLayersForSave(input, startLv) {
    const A = Ap();
    const cache = new Map();

    async function fixData(v) {
      if (typeof v !== 'string' || !/^data:image\//i.test(v)) return v;
      if (cache.has(v)) return cache.get(v);
      let url = '';
      try { url = await A.uploadDataUrl(v); } catch (e) { url = ''; }
      cache.set(v, url || '');
      return cache.get(v);
    }

    const out = [];
    const list = Array.isArray(input) ? input : [];

    async function cleanOne(l, lv, target) {
      if (!l || typeof l !== 'object') return;
      if (l.type === 'group' && lv >= 1) {
        /* 服务端 from 清洗深度有限：第 2 层及以下的图层组摊平到同一层 */
        const kids = Array.isArray(l.children) ? l.children : [];
        for (let i = 0; i < kids.length; i++) await cleanOne(kids[i], lv, target);
        return;
      }
      const cs = {};
      Object.keys(l).forEach((k) => {
        if (k === 'children' || k === 'editBox' || k === 'psdSrc') return;
        if (k.charAt(0) === '_') return;
        if (lv >= 1 && k === 'fx') return; /* 子层 fx 会超出清洗深度，丢弃避免整块被裁 */
        cs[k] = l[k];
      });
      if (l.type === 'text') {
        if (l.editBox) {
          cs.x = C.num(l.editBox.x, C.num(l.x, 0));
          cs.y = C.num(l.editBox.y, C.num(l.y, 0));
          cs.w = Math.max(1, C.num(l.editBox.w, C.num(l.w, 1)));
          cs.h = Math.max(1, C.num(l.editBox.h, C.num(l.h, 1)));
          cs.rotation = C.num(l.editBox.rotation, C.num(l.rotation, 0));
        }
        cs.text = String(cs.text == null ? '' : cs.text).slice(0, 18000);
      }
      cs.name = String(cs.name || l.type || '图层').slice(0, 60);
      if (typeof cs.src === 'string' && cs.src) {
        const u = await fixData(cs.src);
        if (u) cs.src = u;
        else if (cs.src.length > 18000) cs.src = '';
      }
      if (typeof cs.mask === 'string' && cs.mask) {
        const u = await fixData(cs.mask);
        if (u) cs.mask = u;
        else if (cs.mask.length > 18000) cs.mask = '';
      }
      if (l.type === 'group') {
        cs.children = [];
        const kids = Array.isArray(l.children) ? l.children : [];
        for (let i = 0; i < kids.length; i++) await cleanOne(kids[i], lv + 1, cs.children);
        target.push(cs);
        return;
      }
      target.push(cs);
    }

    for (let i = 0; i < list.length; i++) await cleanOne(list[i], startLv, out);
    return out;
  }

  function renderPreviewCanvas(doc, layer) {
    const A = Ap();
    const W = Math.max(1, Math.round(doc.width));
    const H = Math.max(1, Math.round(doc.height));
    const full = R.makeCanvas(W, H);
    const fctx = full.getContext('2d');
    let sx = 0, sy = 0, sw = W, sh = H;
    if (layer) {
      const b = R.layerBounds(layer);
      if (!b) throw new Error('该图层没有可绘制的区域');
      const pad = 8;
      sx = Math.max(0, Math.floor(b.x - pad));
      sy = Math.max(0, Math.floor(b.y - pad));
      const ex = Math.min(W, Math.ceil(b.x + b.w + pad));
      const ey = Math.min(H, Math.ceil(b.y + b.h + pad));
      sw = ex - sx;
      sh = ey - sy;
      if (sw < 1 || sh < 1) throw new Error('图层位于画布之外，无法生成预览');
      R.paintSingleLayer(fctx, layer, doc);
    } else {
      R.renderDoc(fctx, doc, A.S.fx);
    }
    const MAXD = 2000;
    const sc = Math.min(1, MAXD / Math.max(sw, sh));
    const cw = Math.max(1, Math.round(sw * sc));
    const ch = Math.max(1, Math.round(sh * sc));
    const out = R.makeCanvas(cw, ch);
    const octx = out.getContext('2d');
    const bg = (doc.bg && doc.bg !== 'transparent') ? doc.bg : '#ffffff';
    octx.fillStyle = bg;
    octx.fillRect(0, 0, cw, ch);
    octx.drawImage(full, sx, sy, sw, sh, 0, 0, cw, ch);
    return { canvas: out, srcW: sw, srcH: sh };
  }

  function makeThumbDataUrl(canvas) {
    let w = Math.min(240, Math.max(1, canvas.width));
    let h = Math.max(1, Math.round(canvas.height * (w / Math.max(1, canvas.width))));
    for (let round = 0; round < 5; round++) {
      const tmp = R.makeCanvas(w, h);
      const tctx = tmp.getContext('2d');
      tctx.fillStyle = '#ffffff';
      tctx.fillRect(0, 0, w, h);
      tctx.drawImage(canvas, 0, 0, w, h);
      for (let q = 0.72; q >= 0.3; q -= 0.08) {
        let u = '';
        try { u = tmp.toDataURL('image/jpeg', q); } catch (e) { u = ''; }
        if (u && u.length <= 18000) return u;
      }
      w = Math.max(1, Math.round(w * 0.75));
      h = Math.max(1, Math.round(h * 0.75));
      if (w < 16 || h < 16) break;
    }
    return '';
  }

  function freeContentSize(srcW, srcH) {
    let w = Math.max(1, Math.round(srcW));
    let h = Math.max(1, Math.round(srcH));
    const k = Math.min(1, 4000 / w, 12000 / h);
    w = Math.max(1, Math.round(w * k));
    h = Math.max(1, Math.round(h * k));
    w = Math.max(240, Math.min(4000, w));
    h = Math.max(120, Math.min(12000, h));
    return { w: w, h: h };
  }

  async function onSaveClick() {
    const A = Ap();
    if (!A || !A.S.doc) { toast('画布尚未加载'); return; }
    if (S.saving) return;
    S.saving = true;
    const btn = $('complibSaveBtn');
    const oldTxt = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    setSaveStatus('正在生成组件预览…', '');
    try {
      const doc = A.S.doc;
      const allEl = $('complibSaveAll');
      const all = !!(allEl && allEl.checked);
      const sel = all ? null : A.getSelected();
      if (!all && !sel) {
        setSaveStatus('请先选中要保存的图层，或勾选「保存整张画布」', 'err');
        toast('请先选中要保存的图层');
        return;
      }
      if (!all && sel.type === 'adjustment') {
        setSaveStatus('调整图层不能单独保存，请勾选「保存整张画布」', 'err');
        return;
      }
      const nameEl = $('complibSaveName');
      let name = String((nameEl && nameEl.value) || '').trim();
      if (!name) name = String(A.S.name || '画布') + (all ? '' : ' · ' + (sel.name || '图层'));
      name = name.slice(0, 60);
      const groupEl = $('complibSaveGroup');
      const group = String((groupEl && groupEl.value) || '').trim().slice(0, 20);
      const tagsEl = $('complibSaveTags');
      const tags = String((tagsEl && tagsEl.value) || '').split(/[,，]/)
        .map((v) => v.trim()).filter(Boolean).slice(0, 20);
      const noteEl = $('complibSaveNote');
      const note = String((noteEl && noteEl.value) || '').trim().slice(0, 400);

      const sourceList = all ? (doc.layers || []) : [sel];
      const cleaned = await cleanLayersForSave(sourceList, 0);
      if (!cleaned.length) {
        setSaveStatus('画布里没有可保存的图层', 'err');
        return;
      }
      setSaveStatus('正在上传预览图…', '');
      const pv = renderPreviewCanvas(doc, all ? null : sel);
      const previewUrl = await A.uploadDataUrl(pv.canvas.toDataURL('image/jpeg', 0.92));
      const thumbUrl = makeThumbDataUrl(pv.canvas);
      const dims = freeContentSize(pv.srcW, pv.srcH);
      const html = '<img src="' + esc(previewUrl) + '" alt="" style="display:block;width:100%;height:auto">';
      const payload = {
        kind: 'block',
        tpl: 'free-html',
        name: name,
        group: group,
        tags: tags,
        note: note,
        source: 'manual',
        content: { html: html, w: dims.w, h: dims.h },
        from: {
          thumb: thumbUrl || '',
          pscanv: {
            v: 1,
            width: Math.round(doc.width),
            height: Math.round(doc.height),
            bg: doc.bg || '#ffffff',
            flat: previewUrl,
            sourceMode: all ? 'canvas' : 'layer',
            layers: cleaned,
          },
        },
      };
      setSaveStatus('正在写入组件库…', '');
      const res = await fetch('/api/complib', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || ('保存失败（HTTP ' + res.status + '）'));
      const saved = data.item || {};
      const savedName = saved.name || name;
      setSaveStatus('已存入组件库：' + savedName, 'ok');
      toast('已存入组件库：' + savedName);
      if (nameEl) nameEl.value = '';
      ['complibSaveTags', 'complibSaveNote'].forEach((id) => {
        const el = $(id);
        if (el) el.value = '';
      });
      if (group) {
        S.groups[group] = group;
        S.activeGroup = group;
      } else {
        S.activeGroup = 'all';
      }
      try {
        window.dispatchEvent(new CustomEvent('complib:changed', {
          detail: { origin: 'pscanvas', id: saved.id || '', action: 'create' },
        }));
      } catch (e) { /* ignore */ }
      await loadLib(true);
    } catch (e) {
      setSaveStatus('保存失败：' + errText(e), 'err');
      toast('保存到组件库失败：' + errText(e));
    } finally {
      S.saving = false;
      if (btn) { btn.disabled = false; btn.textContent = oldTxt || '保存到组件库'; }
    }
  }

  /* ---------------- 事件绑定 ---------------- */
  function init() {
    const search = $('complibSearch');
    if (search) {
      search.addEventListener('input', () => {
        if (S.searchTimer) clearTimeout(S.searchTimer);
        S.searchTimer = setTimeout(() => {
          S.q = String(search.value || '');
          renderList();
        }, 150);
      });
    }
    const sel = $('complibGroup');
    if (sel) {
      sel.addEventListener('change', () => {
        S.activeGroup = sel.value;
        renderList();
      });
    }
    const rf = $('complibRefresh');
    if (rf) rf.addEventListener('click', () => { loadLib(true); });
    const list = $('complibList');
    if (list) {
      list.addEventListener('click', (e) => {
        const t = e.target && e.target.closest ? e.target.closest('[data-act="add"]') : null;
        if (!t) return;
        const item = itemById(t.getAttribute('data-id'));
        if (!item) { toast('找不到该组件，请刷新组件库'); return; }
        addItemToCanvas(item, t);
      });
    }
    const saveBtn = $('complibSaveBtn');
    if (saveBtn) saveBtn.addEventListener('click', onSaveClick);
    window.addEventListener('complib:changed', (e) => {
      if (e && e.detail && e.detail.origin === 'pscanvas') return;
      loadLib(true);
    });
    loadLib(true);
  }

  window.PSCompLib = { reload: loadLib, addItem: addItemToCanvas };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
