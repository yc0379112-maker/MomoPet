(function () {
  'use strict';

  const root = document.getElementById('view-community');
  if (!root) return;

  const state = {
    columns: [],
    articles: [],
    scenes: [],
    psychology: [],
    sceneLabel: {},
    sceneTrigger: {},
    activeTab: 'columns',
    profileColumnId: '',
    currentColumn: null,
    currentProfile: null,
    profileStats: null,
    sceneKey: '',
    aiSceneKey: '',
    ratioDims: [],
    ratioPresets: [],
    genRatio: null,
    genRatioDirty: false,
    genRatioSource: '',
    genRatioJudge: null,
    ratioJudging: false,
    scoreRunning: false,
    lastScore: null,
    currentArticleId: '',
    knowledge: null,
    kbCat: 'all',
    kbSubjectKey: 'all',
    kbSceneKey: 'all',
    kbAiSubject: '',
    kbAiScene: 'all',
    kbAiPage: 1,
    kbQuery: '',
    kbSummarizing: false,
    pendingKbCol: '',
    rebuilding: false,
    upgrading: false,
    synthesizing: false,
    loaded: false,
    loading: false,
  };

  let toastBox = null;
  let uploadModal = null;
  let upColSel = null;
  let upTitle = null;
  let upFile = null;
  let upName = null;
  let upConfirm = null;

  const $ = (sel) => root.querySelector(sel);

  const FIELD_LABEL = {
    traits: '内容写法',
    logic: '行文逻辑',
    frameworks: '行文框架',
    openings: '开头范式',
    endings: '结尾范式',
    voices: '语气 · 人称',
    phrases: '高频话术',
    psychology: '心理手法',
    product: '产品方向',
    products: '产品方向',
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function ensureToastBox() {
    if (toastBox && document.body.contains(toastBox)) return toastBox;
    toastBox = document.createElement('div');
    toastBox.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:200;display:flex;flex-direction:column;gap:8px;align-items:flex-end;';
    document.body.appendChild(toastBox);
    return toastBox;
  }

  function toast(msg, type) {
    if (typeof window.__toast === 'function') { window.__toast(msg, type || ''); return; }
    const box = ensureToastBox();
    const color = type === 'err' ? '#cf222e' : type === 'warn' ? '#9a6700' : '#1f2328';
    const bg = type === 'err' ? '#fff2f3' : type === 'warn' ? '#fff8e6' : '#ffffff';
    const el = document.createElement('div');
    el.style.cssText = 'max-width:340px;padding:10px 14px;border-radius:10px;border:1px solid rgba(0,0,0,.08);'
      + 'box-shadow:0 8px 24px rgba(31,35,40,.12);font-size:13px;line-height:1.6;color:' + color + ';background:' + bg + ';';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }

  function mkMini(text, fn, extra) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cm-mini' + (extra ? ' ' + extra : '');
    b.textContent = text;
    b.onclick = fn;
    return b;
  }

  function textConfig() {
    if (window.Api && typeof Api.getTextConfig === 'function') return Api.getTextConfig();
    return { baseUrl: '', apiKey: '', textModel: '' };
  }

  function requireText() {
    const cfg = textConfig();
    if (!cfg.baseUrl || !cfg.apiKey || !cfg.textModel) {
      toast('请先在顶栏「AI 配置」里配置文本模型（地址 / Key / 模型名）', 'warn');
      return null;
    }
    return cfg;
  }

  async function apiGet(url) {
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || ('请求失败 HTTP ' + res.status));
    return data;
  }

  async function apiJson(url, method, body) {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || ('请求失败 HTTP ' + res.status));
    return data;
  }

  async function postSSE(url, body, handlers) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      let msg = '请求失败 HTTP ' + res.status;
      try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const line = chunk.split('\n').find((l) => l.indexOf('data:') === 0);
        if (!line) continue;
        let payload;
        try { payload = JSON.parse(line.replace(/^data:\s?/, '')); } catch (_) { continue; }
        if (payload && payload.event && typeof handlers[payload.event] === 'function') {
          await handlers[payload.event](payload.data);
        }
      }
    }
  }

  /* ---------- 流程可视化 ---------- */
  function flowStart(title, nodes) {
    const flow = $('#cmFlow');
    flow.hidden = false;
    $('#cmFlowTitle').textContent = title;
    $('#cmFlowStatus').textContent = '进行中…';
    $('#cmFlowNodes').innerHTML = '';
    $('#cmFlowLog').innerHTML = '';
    const fd = $('#cmFlowDetail');
    if (fd) { fd.hidden = true; $('#cmFlowDetailBody').textContent = ''; }
    (nodes || []).forEach((n) => {
      const node = document.createElement('div');
      node.className = 'cm-node';
      node.dataset.key = n.key;
      const dot = document.createElement('span');
      dot.className = 'cm-node-dot';
      const body = document.createElement('span');
      body.className = 'cm-node-body';
      const label = document.createElement('span');
      label.className = 'cm-node-label';
      label.textContent = n.label || n.key;
      const detail = document.createElement('span');
      detail.className = 'cm-node-detail';
      body.appendChild(label);
      body.appendChild(detail);
      node.appendChild(dot);
      node.appendChild(body);
      node.addEventListener('click', () => openFlowDetail(node));
      $('#cmFlowNodes').appendChild(node);
    });
  }

  function openFlowDetail(node) {
    const payload = node.dataset.payload || '';
    const label = node.querySelector('.cm-node-label').textContent || '';
    if (!payload) { toast('这一步没有可展开的详情', 'warn'); return; }
    $('#cmFlowDetailTitle').textContent = label;
    $('#cmFlowDetailBody').textContent = payload;
    $('#cmFlowDetail').hidden = false;
  }

  function flowLog(text, cls) {
    const log = $('#cmFlowLog');
    const line = document.createElement('div');
    if (cls) line.className = cls;
    line.textContent = text;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }

  const STATUS_TEXT = { running: '开始', done: '完成', warn: '注意', error: '失败' };

  function flowNode(key, status, detail, payload) {
    const node = $('#cmFlowNodes').querySelector('.cm-node[data-key="' + key + '"]');
    let label = key;
    if (node) {
      label = node.querySelector('.cm-node-label').textContent || key;
      node.classList.remove('running', 'done', 'warn', 'error');
      if (status) node.classList.add(status);
      if (detail !== undefined) node.querySelector('.cm-node-detail').textContent = detail;
      if (payload !== undefined && payload !== null && payload !== '') {
        node.dataset.payload = payload;
        node.classList.add('has-payload');
        node.title = '点击查看这一步的完整内容';
      }
    }
    const st = STATUS_TEXT[status] || status || '';
    flowLog('[' + label + '] ' + st + (detail ? ' — ' + detail : ''), status === 'error' ? 'cm-log-err' : '');
  }

  function flowEnd(text) {
    $('#cmFlowStatus').textContent = text;
  }

  /* ---------- 数据加载 ---------- */
  async function refreshAll() {
    const data = await apiGet('/api/community');
    state.columns = data.columns || [];
    state.articles = data.articles || [];
    state.scenes = data.scenes || [];
    state.psychology = data.psychology || [];
    state.sceneLabel = state.scenes.reduce((m, s) => { m[s.key] = s.label; return m; }, {});
    state.sceneTrigger = state.scenes.reduce((m, s) => { if (s.trigger) m[s.key] = s.trigger; return m; }, {});
    renderColumns();
    renderArticleFilter();
    renderArticles();
    renderProfileSelect();
    renderGenSelectors();
    renderKbSelect();
    renderKpis();
    renderRail(state.profileStats);
    if (state.activeTab === 'generate') {
      loadKnowledge($('#cmGenCol').value, { quiet: true });
      fetchRatioPresets($('#cmGenCol').value);
    }
    if (state.activeTab === 'score') renderScoreSelectors();
  }

  async function load() {
    if (state.loading) return;
    state.loading = true;
    try {
      await refreshAll();
      state.loaded = true;
    } catch (e) {
      toast('加载社区数据失败：' + e.message, 'err');
    } finally {
      state.loading = false;
    }
  }

  /* ---------- 指标条 / 侧栏快照 ---------- */
  function renderKpis() {
    const box = $('#cmKpis');
    if (!box) return;
    const cols = state.columns.length;
    const arts = state.articles.length;
    const analyzed = state.articles.filter((a) => a.analyzed).length;
    const scenes = new Set(state.articles.map((a) => a.scene).filter(Boolean)).size;
    const products = new Set(state.articles.map((a) => a.product).filter(Boolean)).size;
    const covered = state.columns.filter((c) => (c.analyzedCount || 0) > 0).length;
    const cells = [
      ['栏目', cols, '独立归纳单元'],
      ['文章', arts, '累计归档'],
      ['已分析', analyzed, '待分析 ' + (arts - analyzed) + ' 篇'],
      ['策略覆盖', covered + ' / ' + cols, '已形成内容策略的栏目'],
      ['覆盖情境', scenes, '去重后的市场情境'],
      ['覆盖产品', products, '同义写法已归一'],
    ];
    box.innerHTML = cells.map((c) => '<div class="cm-metric"><span>' + esc(c[0]) + '</span><b>'
      + esc(c[1]) + '</b><small>' + esc(c[2]) + '</small></div>').join('');
  }

  function renderRail(profile) {
    if (profile && profile.stats) state.profileStats = profile.stats;
    const arts = state.articles.length;
    const analyzed = state.articles.filter((a) => a.analyzed).length;
    const setText = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
    setText('#cmRailNum', String(arts));
    setText('#cmRailMeta', '已分析 ' + analyzed + ' 篇 · 待分析 ' + (arts - analyzed) + ' 篇');
    setText('#cmRailCols', String(state.columns.length));
    setText('#cmRailAnalyzed', String(analyzed));
    const stats = state.profileStats;
    setText('#cmRailConcepts', stats && stats.concepts != null ? String(stats.concepts) : '—');
    const dot = $('#cmRailDot');
    if (dot) dot.classList.toggle('warn', analyzed === 0);
  }

  /* ---------- 标签页 ---------- */
  function switchTab(name) {
    state.activeTab = name;
    root.querySelectorAll('#cmTabs .cm-tab').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.tab === name);
    });
    root.querySelectorAll('.cm-page[data-cm-page]').forEach((p) => {
      const on = p.dataset.cmPage === name;
      p.classList.toggle('is-active', on);
      p.hidden = !on;
    });
    if (name === 'profile') loadProfile($('#cmProfColSelect').value || state.profileColumnId);
    if (name === 'generate') fetchRatioPresets($('#cmGenCol').value);
    if (name === 'score') renderScoreSelectors();
    if (name === 'knowledge') {
      const pending = state.pendingKbCol || null;
      state.pendingKbCol = null;
      loadKnowledge(pending, { quiet: true });
    }
  }

  /* ---------- 栏目管理 ---------- */
  function renderColumns() {
    const list = $('#cmColList');
    list.innerHTML = '';
    $('#cmColEmpty').hidden = state.columns.length > 0;
    const badge = $('#cmColCount');
    if (badge) badge.textContent = state.columns.length + ' 个栏目';
    state.columns.forEach((col) => {
      const card = document.createElement('div');
      card.className = 'cm-col-card';
      const head = document.createElement('div');
      head.className = 'cm-col-card-head';
      const name = document.createElement('span');
      name.className = 'cm-col-name';
      name.textContent = col.name;
      head.appendChild(name);
      const desc = document.createElement('div');
      desc.className = 'cm-col-desc';
      desc.textContent = col.desc || '（未填写说明）';
      const stats = document.createElement('div');
      stats.className = 'cm-col-stats';
      stats.innerHTML = '<span>文章 <b>' + (col.articleCount || 0) + '</b></span><span>已分析 <b>' + (col.analyzedCount || 0) + '</b></span>';
      const acts = document.createElement('div');
      acts.className = 'cm-col-acts';
      acts.appendChild(mkMini('上传文章', () => openUpload(col.id)));
      acts.appendChild(mkMini('查看文章', () => { switchTab('articles'); $('#cmArtColFilter').value = col.id; renderArticles(); }));
      acts.appendChild(mkMini('看策略', () => { switchTab('profile'); state.profileColumnId = col.id; $('#cmProfColSelect').value = col.id; loadProfile(col.id); }));
      acts.appendChild(mkMini('看知识库', () => { state.pendingKbCol = col.id; switchTab('knowledge'); }));
      acts.appendChild(mkMini('删除', () => removeColumn(col), 'danger'));
      card.appendChild(head);
      card.appendChild(desc);
      card.appendChild(stats);
      card.appendChild(acts);
      list.appendChild(card);
    });
  }

  function goNewColumn() {
    switchTab('columns');
    const input = $('#cmNewColName');
    if (!input) return;
    input.focus({ preventScroll: true });
    if (typeof input.scrollIntoView === 'function') {
      input.scrollIntoView({ block: 'center', behavior: prefersReduced() ? 'auto' : 'smooth' });
    }
  }

  async function addColumn() {
    const name = $('#cmNewColName').value.trim();
    if (!name) { toast('请填写栏目名称', 'warn'); return; }
    try {
      await apiJson('/api/community/columns', 'POST', { name, desc: $('#cmNewColDesc').value.trim() });
      $('#cmNewColName').value = '';
      $('#cmNewColDesc').value = '';
      await refreshAll();
      toast('已新建栏目');
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  async function removeColumn(col) {
    const n = col.articleCount || 0;
    if (!window.confirm('删除栏目「' + col.name + '」？该栏目下的 ' + n + ' 篇文章、分析证据与内容策略也会一并删除。')) return;
    try {
      await apiJson('/api/community/columns/' + encodeURIComponent(col.id), 'DELETE');
      await refreshAll();
      if (state.profileColumnId === col.id) {
        state.profileColumnId = '';
        state.profileStats = null;
        $('#cmProfileBody').innerHTML = '';
        $('#cmProfEmpty').hidden = false;
      }
      toast('已删除栏目');
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  /* ---------- 文章库 ---------- */
  function renderArticleFilter() {
    const sel = $('#cmArtColFilter');
    const prev = sel.value;
    sel.innerHTML = '<option value="">全部栏目</option>';
    state.columns.forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      sel.appendChild(o);
    });
    sel.value = state.columns.some((c) => c.id === prev) ? prev : '';
  }

  function renderArticles() {
    const colFilter = $('#cmArtColFilter').value;
    const q = ($('#cmArtSearch').value || '').trim().toLowerCase();
    let list = state.articles.slice();
    if (colFilter) list = list.filter((a) => a.columnId === colFilter);
    if (q) {
      list = list.filter((a) => (a.title + ' ' + (a.tags || []).join(' ') + ' ' + (a.scene || '') + ' ' + (a.summary || '')).toLowerCase().indexOf(q) >= 0);
    }
    const wrap = $('#cmArtList');
    wrap.innerHTML = '';
    $('#cmArtEmpty').hidden = list.length > 0;
    const badge = $('#cmArtCount');
    if (badge) badge.textContent = list.length + ' 篇';
    list.forEach((a) => {
      const card = document.createElement('div');
      card.className = 'cm-art-card';
      const chips = [];
      chips.push('<span class="cm-chip">' + esc(a.columnName || '') + '</span>');
      if (a.scene) chips.push('<span class="cm-chip scene">' + esc(state.sceneLabel[a.scene] || a.scene) + '</span>');
      if (a.product) chips.push('<span class="cm-chip product">' + esc(a.product) + '</span>');
      (a.tags || []).slice(0, 3).forEach((t) => chips.push('<span class="cm-chip">' + esc(t) + '</span>'));
      if (typeof a.score === 'number') {
        chips.push('<span class="cm-chip score-' + (a.score >= 70 ? 'ok' : 'warn') + '">' + a.score + ' 分 · ' + esc(a.grade || '已评分') + '</span>');
      }
      if (!a.analyzed) chips.push('<span class="cm-chip pending">待分析</span>');
      const title = document.createElement('div');
      title.className = 'cm-art-title';
      title.textContent = a.title;
      const sum = document.createElement('div');
      sum.className = 'cm-art-sum';
      sum.textContent = a.summary || '（尚未分析，点开可在详情里重新分析）';
      const meta = document.createElement('div');
      meta.className = 'cm-art-meta';
      meta.innerHTML = chips.join('') + '<span>' + esc(a.importedAt || '') + '</span>';
      const acts = document.createElement('div');
      acts.className = 'cm-art-acts';
      acts.appendChild(mkMini('删除', (ev) => { if (ev) ev.stopPropagation(); removeArticle(a); }, 'danger'));
      card.appendChild(title);
      card.appendChild(sum);
      card.appendChild(meta);
      card.appendChild(acts);
      card.onclick = () => openArticle(a.id);
      wrap.appendChild(card);
    });
  }

  async function removeArticle(a) {
    if (!window.confirm('删除文章「' + a.title + '」？')) return;
    try {
      await apiJson('/api/community/articles/' + encodeURIComponent(a.id), 'DELETE');
      await refreshAll();
      toast('已删除文章');
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  /* ---------- 通用渲染小件 ---------- */
  function pointText(t) {
    if (t == null) return '';
    if (typeof t === 'string') return t;
    return t.text || t.name || t.label || '';
  }

  function pointCount(t) {
    if (!t || typeof t !== 'object') return 0;
    const n = Number(t.count);
    return isFinite(n) && n > 0 ? n : 0;
  }

  function ulNode(items, opts) {
    const o = opts || {};
    const ul = document.createElement('ul');
    ul.className = 'cm-list' + (o.dense ? ' dense' : '');
    (items || []).filter(Boolean).forEach((t) => {
      const text = pointText(t);
      if (!text) return;
      const li = document.createElement('li');
      li.appendChild(document.createTextNode(text));
      const n = pointCount(t);
      if (n) {
        li.appendChild(document.createTextNode(' '));
        const b = document.createElement('b');
        b.textContent = n + ' 篇';
        li.appendChild(b);
      }
      const vars = (t && typeof t === 'object' && Array.isArray(t.variants)) ? t.variants.filter(Boolean) : [];
      if (o.variants && vars.length) {
        const em = document.createElement('em');
        em.textContent = '（含 ' + vars.slice(0, 4).join('、') + (vars.length > 4 ? ' 等' : '') + '）';
        li.appendChild(em);
      }
      const sample = (t && typeof t === 'object' && o.sample !== false && typeof t.sample === 'string') ? t.sample.trim() : '';
      if (sample && sample !== text) {
        const sp = document.createElement('span');
        sp.className = 'cm-sample';
        sp.textContent = '原文：' + (sample.length > 48 ? sample.slice(0, 48) + '…' : sample);
        li.appendChild(sp);
      }
      ul.appendChild(li);
    });
    return ul;
  }

  function tagsNode(items) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-tags';
    (items || []).filter(Boolean).forEach((t) => {
      const text = pointText(t);
      if (!text) return;
      const c = document.createElement('span');
      c.className = 'cm-chip';
      c.textContent = text;
      wrap.appendChild(c);
    });
    return wrap;
  }

  function psyNode(items) {
    const table = document.createElement('table');
    table.className = 'cm-psy-table';
    table.innerHTML = '<thead><tr><th>概念</th><th>文中如何运用</th></tr></thead>';
    const tb = document.createElement('tbody');
    (items || []).forEach((x) => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.className = 'psy-name';
      td1.textContent = typeof x === 'string' ? x : (x.name || '');
      const td2 = document.createElement('td');
      td2.textContent = (x && x.how) ? x.how : '—';
      tr.appendChild(td1);
      tr.appendChild(td2);
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    return table;
  }

  function sec(title, node) {
    const s = document.createElement('div');
    s.className = 'cm-sec';
    const h = document.createElement('h5');
    h.textContent = title;
    s.appendChild(h);
    if (typeof node === 'string') {
      const p = document.createElement('p');
      p.className = 'cm-para';
      p.textContent = node;
      s.appendChild(p);
    } else if (node) {
      s.appendChild(node);
    }
    return s;
  }

  function cardBase(title, cls, sub) {
    const card = document.createElement('div');
    card.className = 'cm-card' + (cls ? ' ' + cls : '');
    const h = document.createElement('h4');
    h.textContent = title;
    if (sub) {
      const s = document.createElement('small');
      s.textContent = sub;
      h.appendChild(s);
    }
    card.appendChild(h);
    return card;
  }

  function subBlock(label, items, opts) {
    const o = opts || {};
    const wrap = document.createElement('div');
    wrap.className = 'cm-sub';
    const s = document.createElement('span');
    s.textContent = label;
    wrap.appendChild(s);
    if (o.tags) wrap.appendChild(tagsNode(items));
    else wrap.appendChild(ulNode(items, { dense: true, variants: o.variants }));
    return wrap;
  }

  function muted(text) {
    const m = document.createElement('div');
    m.className = 'cm-muted';
    m.textContent = text;
    return m;
  }

  /* ---------- 策略视图动效 ---------- */
  function prefersReduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  let cmRevealObserver = null;
  function revealNode(el, order) {
    if (!el || prefersReduced() || !('IntersectionObserver' in window)) return el;
    el.classList.add('cm-reveal');
    el.style.setProperty('--cm-delay', Math.min(Math.max(Number(order) || 0, 0), 8) * 55 + 'ms');
    if (!cmRevealObserver) {
      cmRevealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-revealed');
          cmRevealObserver.unobserve(entry.target);
        });
      }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
    }
    cmRevealObserver.observe(el);
    return el;
  }

  function growBar(el, percent, delay) {
    if (!el) return;
    const target = Math.max(0, Math.min(100, Number(percent) || 0));
    el.style.width = '0%';
    if (delay) el.style.transitionDelay = delay + 'ms';
    if (prefersReduced()) {
      el.style.width = target + '%';
      return;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => { el.style.width = target + '%'; });
    });
  }

  function countUp(node, target, suffix, fallbackText) {
    if (!node) return;
    const value = Number(target);
    if (target === null || target === undefined || !Number.isFinite(value)) {
      node.textContent = fallbackText || '—';
      return;
    }
    const tail = suffix || '';
    if (prefersReduced()) {
      node.textContent = value + tail;
      return;
    }
    const duration = 780;
    const start = performance.now();
    node.textContent = '0' + tail;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      node.textContent = Math.round(value * (1 - Math.pow(1 - t, 3))) + tail;
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  async function openArticle(id) {
    try {
      const data = await apiGet('/api/community/articles/' + encodeURIComponent(id));
      const art = data.article || {};
      state.currentArticleId = id;
      $('#cmModalTitle').textContent = art.title || '文章详情';
      const body = $('#cmModalBody');
      body.innerHTML = '';
      const meta = document.createElement('div');
      meta.className = 'cm-art-meta';
      meta.style.marginBottom = '14px';
      const chips = [];
      chips.push('<span class="cm-chip">' + esc(art.columnName || '') + '</span>');
      if (art.scene) chips.push('<span class="cm-chip scene">' + esc(state.sceneLabel[art.scene] || art.scene) + '</span>');
      if (art.product) chips.push('<span class="cm-chip product">' + esc(art.product) + '</span>');
      (art.tags || []).forEach((t) => chips.push('<span class="cm-chip">' + esc(t) + '</span>'));
      chips.push('<span class="cm-chip">' + esc(art.chars || 0) + ' 字</span>');
      if (!art.analyzed) chips.push('<span class="cm-chip pending">待分析</span>');
      meta.innerHTML = chips.join('');
      body.appendChild(meta);

      if (art.score && typeof art.score.total === 'number') {
        const scoreBox = document.createElement('div');
        scoreBox.className = 'cm-modal-score';
        scoreBox.appendChild(scoreCardNode(art.score, { compact: true }));
        body.appendChild(scoreBox);
      }

      const a = art.analysis || {};
      if (a.summary) body.appendChild(sec('摘要', a.summary));
      if (a.tone) body.appendChild(sec('栏目调性', a.tone));
      if (a.readerNeed) body.appendChild(sec('文章实际回应的读者心理（非真实读者调研）', a.readerNeed));
      if ((a.empathyMoves || []).length) body.appendChild(sec('共情动作', ulNode(a.empathyMoves)));
      if (a.coreMessage) body.appendChild(sec('核心记忆点', a.coreMessage));
      if (a.hook) body.appendChild(sec('开头阅读钩子', a.hook));
      if ((a.evidence || []).length) {
        const evidence = a.evidence.map((x) => {
          if (typeof x === 'string') return x;
          return (x.type ? '【' + x.type + '】' : '') + (x.text || '');
        });
        body.appendChild(sec('数据与案例证据', ulNode(evidence)));
      }
      if ((a.readability || []).length) body.appendChild(sec('可读性设计', ulNode(a.readability)));
      if (a.actionAsk) body.appendChild(sec('读者下一步行动', a.actionAsk));
      if (a.productBridge) body.appendChild(sec('产品衔接方式', a.productBridge));
      if (a.indexAngle) body.appendChild(sec('指数卖点落点', a.indexAngle));
      if (a.educationGoal) body.appendChild(sec('投教目标', a.educationGoal));
      if ((a.avoid || []).length) body.appendChild(sec('表达边界', ulNode(a.avoid)));

      const legacy = document.createElement('details');
      legacy.className = 'cm-article-legacy';
      const legacySummary = document.createElement('summary');
      legacySummary.textContent = '辅助写法证据';
      legacy.appendChild(legacySummary);
      if ((a.traits || []).length) legacy.appendChild(sec('内容写法特点', ulNode(a.traits)));
      if ((a.logic || []).length) legacy.appendChild(sec('行文逻辑', ulNode(a.logic)));
      if ((a.frameworks || []).length) legacy.appendChild(sec('行文框架', ulNode(a.frameworks)));
      if (a.opening) legacy.appendChild(sec('开头范式', a.opening));
      if (a.ending) legacy.appendChild(sec('结尾范式', a.ending));
      if (a.voice) legacy.appendChild(sec('语气 · 人称', a.voice));
      if ((a.phrases || []).length) legacy.appendChild(sec('高频话术', tagsNode(a.phrases)));
      if ((a.psychology || []).length) legacy.appendChild(sec('心理学手法', psyNode(a.psychology)));
      if ((a.keyPoints || []).length) legacy.appendChild(sec('表达要点', ulNode(a.keyPoints)));
      if (legacy.children.length > 1) body.appendChild(legacy);
      const txt = document.createElement('div');
      txt.className = 'cm-body-text' + (art.html ? ' cm-rich-body' : '');
      if (art.html) txt.innerHTML = art.html;
      else txt.textContent = art.text || (art.paragraphs || []).join('\n');
      if (Array.isArray(art.images) && art.images.length) {
        const imgTip = document.createElement('div');
        imgTip.className = 'cm-art-meta';
        imgTip.style.marginBottom = '8px';
        imgTip.textContent = '原文含图片 ' + art.images.length + ' 张（按文档顺序保留）';
        body.appendChild(imgTip);
      }
      body.appendChild(sec('正文', txt));
      $('#cmArticleModal').hidden = false;
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  async function runReanalyze(id, cfg) {
    try {
      await postSSE('/api/community/articles/' + encodeURIComponent(id) + '/analyze',
        { baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, models: [cfg.textModel] },
        {
          pipeline: (d) => flowStart('重新分析流程', d.nodes),
          node: (d) => flowNode(d.key, d.status, d.detail),
          analysis: (d) => flowLog('分析摘要：' + ((d.analysis && d.analysis.summary) || '')),
          done: async () => {
            flowEnd('分析完成');
            toast('仅当前文章已重新分析，栏目策略已基于现有证据在本地聚合');
            await refreshAll();
            if (state.profileColumnId) await loadProfile(state.profileColumnId);
          },
          error: (d) => { flowEnd('失败'); flowLog(d.message, 'cm-log-err'); toast(d.message, 'err'); },
        });
    } catch (e) {
      flowEnd('失败');
      toast(e.message, 'err');
    }
  }

  function closeModal() {
    $('#cmArticleModal').hidden = true;
  }

  /* ---------- 内容策略 ---------- */
  function renderProfileSelect() {
    const sel = $('#cmProfColSelect');
    const prev = state.profileColumnId || sel.value;
    sel.innerHTML = '';
    state.columns.forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      sel.appendChild(o);
    });
    if (state.columns.some((c) => c.id === prev)) sel.value = prev;
    else if (state.columns[0]) sel.value = state.columns[0].id;
    state.profileColumnId = sel.value;
  }

  async function loadProfile(id) {
    if (!id) {
      $('#cmProfileBody').innerHTML = '';
      $('#cmProfEmpty').hidden = false;
      $('#cmProfTip').textContent = '选择栏目后查看调性、情境打法、投教目标与指数衔接建议';
      return;
    }
    try {
      const data = await apiGet('/api/community/columns/' + encodeURIComponent(id) + '/profile');
      state.profileColumnId = id;
      state.ratioDims = data.ratioDims || [];
      state.ratioPresets = data.ratioPresets || [];
      state.writingRules = data.writingRules || '';
      state.formatLine = data.formatLine || '';
      state.lengthManual = !!data.lengthManual;
      renderProfile(data.column, data.profile);
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  function formatCards(prof) {
    const ls = prof && prof.lengthStats;
    const tp = prof && prof.titlePattern;
    const stc = prof && prof.structure;
    if (!ls && !tp && !stc) return null;

    const section = document.createElement('section');
    section.className = 'cm-format-section';

    const head = document.createElement('div');
    head.className = 'cm-section-heading';
    const titleBox = document.createElement('div');
    const h = document.createElement('h3');
    h.textContent = '这个栏目的版式统计';
    const tip = document.createElement('p');
    tip.textContent = '字数与标题规律会写进生成提示词；段数、小标题个数、每段句数是历史文章的统计，只作参考——同一个作者每篇本来就不一样，不会当要求。';
    titleBox.appendChild(h);
    titleBox.appendChild(tip);
    head.appendChild(titleBox);
    const badge = document.createElement('span');
    badge.textContent = '字数·标题进提示词';
    head.appendChild(badge);
    section.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'cm-format-grid';

    if (ls) {
      const card = cardBase('字数规律', 'cm-format-card', '实测 ' + ls.total + ' 篇');
      const big = document.createElement('div');
      big.className = 'cm-format-big';
      const strong = document.createElement('b');
      strong.textContent = ls.typical.low + '–' + ls.typical.high;
      const unit = document.createElement('span');
      unit.textContent = '字';
      big.appendChild(strong);
      big.appendChild(unit);
      card.appendChild(big);
      card.appendChild(subBlock('常见区间', [
        '中位数 ' + ls.median + ' 字',
        '最短 ' + ls.min + ' 字 / 最长 ' + ls.max + ' 字',
        '平均 ' + ls.avg + ' 字',
      ], { dense: true }));

      const editor = document.createElement('div');
      editor.className = 'cm-format-len-editor';
      const lo = document.createElement('input');
      lo.type = 'number';
      lo.min = '100';
      lo.max = '20000';
      lo.step = '50';
      lo.className = 'cm-format-len-input';
      lo.value = String(ls.typical.low);
      const dash = document.createElement('span');
      dash.textContent = '–';
      const hi = document.createElement('input');
      hi.type = 'number';
      hi.min = '100';
      hi.max = '20000';
      hi.step = '50';
      hi.className = 'cm-format-len-input';
      hi.value = String(ls.typical.high);
      const saveLen = document.createElement('button');
      saveLen.type = 'button';
      saveLen.className = 'cm-btn cm-btn-ghost';
      saveLen.textContent = state.lengthManual ? '已手动设定 · 保存' : '改字数';
      editor.appendChild(lo);
      editor.appendChild(dash);
      editor.appendChild(hi);
      editor.appendChild(saveLen);
      card.appendChild(editor);
      card.appendChild(muted('上传的历史文章带文末风险提示，生成稿不带，实测字数会比正文长；这里可以按你实际要的正文长度改，改完会进生成提示词。'));

      saveLen.addEventListener('click', async () => {
        const id = state.profileColumnId;
        if (!id) return;
        saveLen.disabled = true;
        try {
          await apiJson('/api/community/columns/' + encodeURIComponent(id) + '/length', 'PUT', {
            low: Number(lo.value),
            high: Number(hi.value),
          });
          toast('字数已保存');
          await loadProfile(id);
        } catch (e) {
          toast(e.message, 'err');
          saveLen.disabled = false;
        }
      });
      if (Array.isArray(ls.buckets) && ls.buckets.length) {
        const bars = document.createElement('div');
        bars.className = 'cm-format-bars';
        const maxCount = ls.buckets.reduce((m, b) => Math.max(m, Number(b.count) || 0), 0) || 1;
        ls.buckets.forEach((b) => {
          const row = document.createElement('div');
          row.className = 'cm-format-bar-row';
          const lab = document.createElement('span');
          lab.textContent = b.label;
          const track = document.createElement('i');
          const fill = document.createElement('b');
          fill.style.width = Math.max(4, Math.round(((Number(b.count) || 0) / maxCount) * 100)) + '%';
          track.appendChild(fill);
          const num = document.createElement('em');
          num.textContent = (Number(b.count) || 0) + ' 篇';
          row.appendChild(lab);
          row.appendChild(track);
          row.appendChild(num);
          bars.appendChild(row);
        });
        card.appendChild(bars);
      }
      grid.appendChild(card);
    }

    if (tp) {
      const card = cardBase('标题范式', 'cm-format-card');
      const facts = [];
      facts.push(tp.prefix
        ? '固定前缀「' + tp.prefix + '」占 ' + Math.round(Number(tp.prefixRatio || 0) * 100) + '%'
        : '标题不带固定前缀');
      facts.push('主要句式：' + ((tp.style && tp.style.label) || '—'));
      facts.push('长度 ' + tp.minLen + '–' + tp.maxLen + ' 字（中位 ' + tp.medianLen + ' 字）');
      card.appendChild(subBlock('实测规律', facts, { dense: true }));
      if (Array.isArray(tp.examples) && tp.examples.length) {
        card.appendChild(subBlock('历史标题样例', tp.examples.slice(0, 4), { dense: true }));
      }
      grid.appendChild(card);
    }

    if (stc) {
      const card = cardBase('历史结构', 'cm-format-card', '只作参考');
      const sk = document.createElement('p');
      sk.className = 'cm-format-skeleton';
      sk.textContent = stc.skeleton || '';
      card.appendChild(sk);
      card.appendChild(subBlock('历史分布（不作为写作要求）', [
        '平均 ' + stc.paragraphs.median + ' 段（' + stc.paragraphs.min + '–' + stc.paragraphs.max + ' 段）',
        stc.headings > 0 ? '小标题 ' + stc.headings + ' 个' : '不用小标题、纯段落推进',
        '每段约 ' + stc.sentencesPerPara + ' 句',
      ], { dense: true }));
      if (Array.isArray(stc.frameworks) && stc.frameworks.length) {
        card.appendChild(subBlock('常用展开框架', stc.frameworks.slice(0, 4), { tags: true }));
      }
      grid.appendChild(card);
    }

    section.appendChild(grid);
    return section;
  }

  function renderProfile(column, p) {
    const body = $('#cmProfileBody');
    const prof = p || {};
    const strategy = prof.strategy || null;
    state.currentColumn = column || null;
    state.currentProfile = prof;
    state.sceneKey = '';
    state.aiSceneKey = '';
    body.innerHTML = '';
    const analyzed = Number(prof.analyzedCount || 0) > 0;
    $('#cmProfEmpty').hidden = analyzed;
    body.appendChild(profHead(column || {}, prof));
    const fmtSection = formatCards(prof);
    if (fmtSection) body.appendChild(fmtSection);
    body.appendChild(writingRulesCard(prof));
    if (prof.stats) renderRail(prof);
    if (!analyzed) {
      $('#cmProfTip').textContent = '上传并逐篇分析文章后，这里会沉淀栏目调性与不同行情下的内容打法';
      return;
    }
    $('#cmProfTip').textContent = '一页只有三层：① 文风基线（这个栏目是谁、怎么写）② 情境卡（这一波行情下读者在担心什么、历史怎么回应）③ 篇幅参考分布（数据/共情/归因/行动历史上各占多少，只作参考，写的时候按素材自己判断）。这三层会原样写进生成提示词；复盘结论、机制与证据收在底部「复盘详情」。';

    if (strategy && Number(strategy.total || 0) > 0) {
      const upgrade = upgradeNotice(column || {}, prof, strategy);
      if (upgrade) body.appendChild(upgrade);
      const ai = prof.aiStrategy;
      body.appendChild(strategyHero(strategy, ai));
      if (ai) {
        body.appendChild(aiStrategyReport(ai, strategy, {
          ratioDims: prof.ratioDims || state.ratioDims,
          ratioPresets: prof.ratioPresets || state.ratioPresets,
        }));
        body.appendChild(localReference(prof, strategy));
      } else {
        body.appendChild(aiPending());
        localStrategyBlocks(prof, strategy).forEach((node) => body.appendChild(node));
      }
    } else {
      const pending = cardBase('策略视图待生成');
      pending.appendChild(muted('点击「本地更新策略」，系统会只用已有分析证据生成栏目策略，不会调用模型重跑历史文章。'));
      body.appendChild(pending);
    }
    body.appendChild(legacyEvidence(prof));
  }

  /* ---------- 额外要求：默认不注入，只有手写才生效 ---------- */
  function writingRulesCard(prof) {
    const card = cardBase('额外要求', 'is-rules', state.writingRules ? '已填写' : '默认不生效');
    card.appendChild(muted('文风不靠规则，靠范文：生成时会直接给模型看两篇本栏目的历史文章，学的是它们的句子、口吻和收尾方式。这里留空即可。只有你亲手写下的内容才会加进提示词，适合补一句硬性要求，比如「不出现某个词」「必须提某个风险」。'));
    if (state.formatLine) {
      const line = document.createElement('div');
      line.className = 'cm-muted';
      line.style.marginTop = '8px';
      line.textContent = '自动带上的格式：' + state.formatLine;
      card.appendChild(line);
    }

    const ta = document.createElement('textarea');
    ta.className = 'cm-rules-text';
    ta.rows = 5;
    ta.value = state.writingRules || '';
    ta.placeholder = '可不填。要填就写成一句句能检查的要求，不要写「要通俗易懂」这种空话。';
    card.appendChild(ta);

    const row = document.createElement('div');
    row.className = 'cm-rules-actions';
    const save = document.createElement('button');
    save.className = 'cm-btn cm-btn-primary';
    save.textContent = '保存';
    const clear = document.createElement('button');
    clear.className = 'cm-btn cm-btn-ghost';
    clear.textContent = '清空';
    row.appendChild(clear);
    row.appendChild(save);
    card.appendChild(row);

    const hint = document.createElement('div');
    hint.className = 'cm-muted';
    hint.style.marginTop = '8px';
    hint.textContent = state.writingRules ? '当前已填写，会追加进提示词。' : '当前为空，不向提示词注入任何额外要求。';
    card.appendChild(hint);

    save.addEventListener('click', async () => {
      const id = state.profileColumnId;
      if (!id) return;
      save.disabled = true;
      try {
        const d = await apiJson('/api/community/columns/' + encodeURIComponent(id) + '/rules', 'PUT', { text: ta.value });
        state.writingRules = d.writingRules || '';
        ta.value = state.writingRules;
        toast(state.writingRules ? '已保存' : '已清空');
        hint.textContent = state.writingRules ? '当前已填写，会追加进提示词。' : '当前为空，不向提示词注入任何额外要求。';
      } catch (e) {
        toast(e.message, 'err');
      }
      save.disabled = false;
    });

    clear.addEventListener('click', () => {
      ta.value = '';
      toast('已清空，点「保存」后生效', 'warn');
    });

    return card;
  }

  function localStrategyBlocks(prof, strategy) {
    const nodes = [];

    const overview = document.createElement('div');
    overview.className = 'cm-grid2 cm-strategy-overview';
    overview.appendChild(revealNode(voiceStrategyCard(strategy), 1));
    overview.appendChild(revealNode(funnelStrategyCard(strategy.funnel || {}), 2));
    nodes.push(overview);

    const playbook = document.createElement('section');
    playbook.className = 'cm-playbook-section';
    const head = document.createElement('div');
    head.className = 'cm-section-heading';
    const title = document.createElement('div');
    const h = document.createElement('h3');
    h.textContent = '不同行情下，栏目该怎么表达';
    const tip = document.createElement('p');
    tip.textContent = '先提出行情下的读者心理假设，再对照历史文章实际回应，最后找未回应缺口';
    title.appendChild(h);
    title.appendChild(tip);
    const badge = document.createElement('span');
    badge.textContent = (strategy.playbook || []).length + ' 类情境';
    head.appendChild(title);
    head.appendChild(badge);
    playbook.appendChild(head);
    playbook.appendChild(sceneStage(strategy));
    nodes.push(playbook);

    nodes.push(gapActionGrid(strategy));

    const evolution = evolutionCard(strategy.evolution || prof.evolution || []);
    if (evolution) nodes.push(evolution);

    return nodes;
  }

  function localReference(prof, strategy) {
    const box = document.createElement('details');
    box.className = 'cm-local-ref';
    const summary = document.createElement('summary');
    const b = document.createElement('b');
    b.textContent = '本地聚合证据（AI 复盘的输入参考）';
    const small = document.createElement('small');
    const funnel = strategy.funnel || {};
    small.textContent = '已评估 ' + (funnel.evaluated || 0) + ' / ' + (funnel.total || 0)
      + ' 篇 · ' + (strategy.playbook || []).length + ' 类情境 · ' + (strategy.gaps || []).length + ' 条规则缺口';
    summary.appendChild(b);
    summary.appendChild(small);
    box.appendChild(summary);
    const bodyNode = document.createElement('div');
    bodyNode.className = 'cm-local-ref-body';
    localStrategyBlocks(prof, strategy).forEach((node) => bodyNode.appendChild(node));
    box.appendChild(bodyNode);
    return box;
  }

  function aiPending() {
    const box = document.createElement('section');
    box.className = 'cm-ai-pending';
    const b = document.createElement('b');
    b.textContent = '还没有 AI 栏目复盘';
    const p = document.createElement('p');
    p.textContent = '下面这些是本地聚合出的证据。点「AI 重新总结策略」，模型会基于这些证据做一次完整复盘：栏目定位与内容责任、反复有效的文本机制、分行情该怎么写、新文章带来的变化，以及下一步动作。只调用 1 次模型，不重跑历史文章。';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cm-btn cm-btn-primary';
    btn.textContent = '生成 AI 栏目复盘';
    btn.addEventListener('click', () => synthesizeStrategy($('#cmProfColSelect').value || state.profileColumnId));
    box.appendChild(b);
    box.appendChild(p);
    box.appendChild(btn);
    return box;
  }

  function strategyBlock(label, items, opts) {
    const arr = (items || []).filter((x) => pointText(x));
    if (!arr.length) return null;
    const box = document.createElement('div');
    box.className = 'cm-playbook-block';
    const h = document.createElement('h5');
    h.textContent = label;
    box.appendChild(h);
    box.appendChild(opts && opts.tags ? tagsNode(arr) : ulNode(arr, { dense: true }));
    return box;
  }

  function appendStrategyBlock(parent, label, items, opts) {
    const block = strategyBlock(label, items, opts);
    if (block) parent.appendChild(block);
  }

  function upgradeNotice(column, prof, strategy) {
    const funnel = strategy.funnel || {};
    const total = Number(funnel.total || strategy.total || prof.analyzedCount || 0);
    const evaluated = Number(funnel.evaluated || 0);
    const legacyCount = Math.max(0, total - evaluated);
    if (!legacyCount) return null;
    const banner = document.createElement('div');
    banner.className = 'cm-upgrade-banner';
    const copy = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = legacyCount + ' 篇旧版文章需要一次性升级分析';
    const text = document.createElement('p');
    text.textContent = '只对这些旧文章各调用一次模型；已升级和未分析文章自动跳过。当前质量指标为“待评估”，不会按 0% 误判。';
    copy.appendChild(title);
    copy.appendChild(text);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cm-btn cm-btn-primary';
    button.dataset.cmUpgrade = 'true';
    button.dataset.legacyCount = String(legacyCount);
    button.disabled = state.upgrading || state.rebuilding;
    button.textContent = state.upgrading ? '正在升级…' : '一次性升级 ' + legacyCount + ' 篇';
    button.onclick = () => upgradeColumn(column.id);
    banner.appendChild(copy);
    banner.appendChild(button);
    return banner;
  }

  function adaptAiPlaybook(list) {
    const arr = (v) => {
      if (Array.isArray(v)) return v.filter(Boolean);
      return (v === undefined || v === null || v === '') ? [] : [v];
    };
    const seen = {};
    return (Array.isArray(list) ? list : []).map((pb) => {
      if (!pb || !pb.scene || seen[pb.scene]) return null;
      seen[pb.scene] = true;
      const sample = Number(pb.sampleCount || pb.count || pb.evidenceCount || 0);
      const indexAngle = arr(pb.indexAngle || pb.index);
      return {
        scene: pb.scene,
        label: pb.label || state.sceneLabel[pb.scene] || pb.scene,
        trigger: pb.trigger || '',
        count: sample,
        evaluated: pb.evaluated != null ? Number(pb.evaluated) || 0 : 0,
        sampleCount: sample,
        readerAssumption: arr(pb.readerAssumption || pb.reader),
        addressed: arr(pb.addressed),
        missed: arr(pb.missed),
        goal: pb.goal || '',
        coreMessage: arr(pb.coreMessage),
        say: arr(pb.say),
        empathy: arr(pb.empathy),
        evidence: arr(pb.evidence),
        hook: arr(pb.hook),
        action: arr(pb.action),
        indexAngle: indexAngle,
        avoid: arr(pb.avoid),
        marketing: pb.marketing || indexAngle[0] || '',
        exemplars: arr(pb.exemplars).map((e) => (typeof e === 'string' ? { title: e, point: '' } : e)).filter(Boolean),
      };
    }).filter(Boolean);
  }

  function aiBlockHead(text, tail) {
    const hd = document.createElement('div');
    hd.className = 'cm-ai-block-head';
    const b = document.createElement('b');
    b.textContent = text;
    hd.appendChild(b);
    if (tail) {
      const s = document.createElement('span');
      s.textContent = tail;
      hd.appendChild(s);
    }
    return hd;
  }

  const GAP_NOISE = /未提供.{0,8}原文|上一版|转述|逐句措辞|独立复核|尚不能|缺少样本|样本不足|暂无证据|证据暂缺|暂缺证据/;

  function cleanGapText(text) {
    return String(text || '')
      .split(/[；;]/)
      .map((s) => s.trim())
      .filter((s) => s && !GAP_NOISE.test(s))
      .join('；');
  }

  function aiStrategyReport(ai, strategy, opts) {
    const o = opts || {};
    const card = document.createElement('section');
    card.className = 'cm-ai-report';

    const layerTag = (text, off) => {
      const s = document.createElement('span');
      s.className = 'cm-layer-tag' + (off ? ' is-off' : '');
      s.textContent = text || '会原样进入提示词';
      return s;
    };

    const review = document.createElement('details');
    review.className = 'cm-review-details';
    const reviewSummary = document.createElement('summary');
    const reviewTitle = document.createElement('b');
    reviewTitle.textContent = '复盘详情';
    const reviewHint = document.createElement('small');
    reviewHint.textContent = '不参与生成 · 完整复盘结论、历史分析与证据';
    reviewSummary.appendChild(reviewTitle);
    reviewSummary.appendChild(reviewHint);
    review.appendChild(reviewSummary);
    const reviewBody = document.createElement('div');
    reviewBody.className = 'cm-review-body';
    const reviewHead = (text, tail) => {
      const hd = aiBlockHead(text, tail);
      hd.appendChild(layerTag('不参与生成', true));
      return hd;
    };

    const head = document.createElement('div');
    head.className = 'cm-ai-report-head';
    const badge = document.createElement('span');
    badge.className = 'cm-ai-badge';
    badge.textContent = 'AI 栏目复盘';
    const titleBox = document.createElement('div');
    titleBox.className = 'cm-ai-report-title';
    const title = document.createElement('b');
    title.textContent = ai.headline || '栏目定位 · 有效机制 · 分行情打法';
    const meta = document.createElement('small');
    const ev = ai.evidence || {};
    const parts = [];
    if (ai.model) parts.push(ai.model);
    if (ai.generatedAt) parts.push(ai.generatedAt);
    if (ev.mode === 'delta') parts.push('第 ' + Number(ev.round || 1) + ' 轮增量更新');
    else if (ev.mode === 'refresh') parts.push('第 ' + Number(ev.round || 1) + ' 轮 · 无新增文章复核');
    else if (ev.mode === 'full') parts.push('首次全量复盘');
    else parts.push('旧版复盘 · 建议重新复盘');
    const evidenceCount = Number(ev.articleCount || (strategy && strategy.total) || 0);
    if (evidenceCount) parts.push('累计 ' + evidenceCount + ' 篇');
    if (ev.mode === 'delta' && (ev.newArticleIds || []).length) parts.push('本次新增 ' + ev.newArticleIds.length + ' 篇');
    if (ev.chars) parts.push('本轮读入 ' + ev.chars + ' 字');
    meta.textContent = parts.join(' · ');
    titleBox.appendChild(title);
    if (meta.textContent) titleBox.appendChild(meta);
    const regen = document.createElement('button');
    regen.type = 'button';
    regen.className = 'cm-btn cm-btn-ghost cm-ai-regen';
    regen.textContent = state.synthesizing ? '正在复盘…' : '重新复盘';
    regen.disabled = !!state.synthesizing;
    regen.addEventListener('click', () => synthesizeStrategy($('#cmProfColSelect').value || state.profileColumnId));
    head.appendChild(badge);
    head.appendChild(titleBox);
    head.appendChild(regen);
    card.appendChild(head);

    const fmt = (ai && ai.format) || {};

    const voiceBlock = document.createElement('div');
    voiceBlock.className = 'cm-ai-block cm-ai-layer';
    const voiceHead = aiBlockHead('① 文风基线 · 这个栏目是谁、怎么写');
    voiceHead.appendChild(layerTag('会原样进入提示词'));
    voiceBlock.appendChild(voiceHead);

    const rows = document.createElement('div');
    rows.className = 'cm-ai-rows';
    const addRow = (label, text, host) => {
      if (!text) return;
      const row = document.createElement('div');
      row.className = 'cm-ai-row';
      const s = document.createElement('span');
      s.textContent = label;
      const p = document.createElement('p');
      p.textContent = text;
      row.appendChild(s);
      row.appendChild(p);
      (host || rows).appendChild(row);
    };
    addRow('栏目定位', ai.positioning);
    addRow('调性与边界', ai.voice);
    addRow('整体风格', fmt.style);
    if (rows.children.length > 0) voiceBlock.appendChild(rows);

    const toneLabel = (ai.tone && ai.tone.label) ? ai.tone.label : '';
    const toneNote = (ai.tone && ai.tone.note) ? ai.tone.note : '';
    if (toneLabel || toneNote) {
      const toneBox = document.createElement('div');
      toneBox.className = 'cm-ai-tone';
      if (toneLabel) {
        const chip = document.createElement('span');
        chip.textContent = toneLabel;
        toneBox.appendChild(chip);
      }
      if (toneNote) {
        const p = document.createElement('p');
        p.textContent = toneNote;
        toneBox.appendChild(p);
      }
      reviewBody.appendChild(reviewHead('历史文章主导调性', toneLabel || '跨行情共性'));
      reviewBody.appendChild(toneBox);
    }
    const readability = Array.isArray(ai.readability) ? ai.readability : [];
    if (readability.length) voiceBlock.appendChild(subBlock('让人读下去的具体手法', readability, { tags: true }));

    const list = adaptAiPlaybook(ai.playbook);
    const sceneKeys = list.map((pb) => (pb && pb.scene) || '');
    let sceneIdx = sceneKeys.indexOf(state.aiSceneKey);
    if (sceneIdx < 0) sceneIdx = 0;

    if (list.length) {
      const sceneBlock = document.createElement('div');
      sceneBlock.className = 'cm-ai-block cm-ai-layer';
      const sceneHead = aiBlockHead('② 情境卡 · 这一波行情下读者在担心什么、该给什么');
      sceneHead.appendChild(layerTag('会原样进入提示词'));
      sceneBlock.appendChild(sceneHead);

      const panelWrap = document.createElement('div');
      panelWrap.className = 'cm-scene-body';
      const paintPanel = (key) => {
        const i = Math.max(sceneKeys.indexOf(key), 0);
        state.aiSceneKey = sceneKeys[i];
        panelWrap.innerHTML = '';
        panelWrap.appendChild(scenePanel(list[i], i, list.length));
      };
      const switchRow = sceneSwitcher(list, sceneKeys[sceneIdx], (key) => {
        if (!key || key === state.aiSceneKey) return;
        paintPanel(key);
        switchRow.setActive(key);
        renderRatio();
      });
      state.aiSceneKey = sceneKeys[sceneIdx];
      sceneBlock.appendChild(switchRow.el);
      sceneBlock.appendChild(panelWrap);
      paintPanel(sceneKeys[sceneIdx]);
      card.appendChild(sceneBlock);
    }

    const dims = Array.isArray(o.ratioDims) ? o.ratioDims : [];
    const presets = Array.isArray(o.ratioPresets) ? o.ratioPresets : [];
    const ratioBlock = document.createElement('div');
    ratioBlock.className = 'cm-ai-block cm-ai-layer';
    let ratioJudge = null;
    const renderRatio = () => {
      if (!dims.length) return;
      ratioBlock.innerHTML = '';
      const judged = ratioJudge && ratioJudge.scene === state.aiSceneKey ? ratioJudge : null;
      const hit = judged || presets.find((r) => r && r.key === state.aiSceneKey)
        || presets.find((r) => r && r.key === 'other')
        || null;
      const sceneName = hit ? (hit.label || state.sceneLabel[state.aiSceneKey]) : (state.sceneLabel[state.aiSceneKey] || '其他');
      const ratioHead = aiBlockHead('③ 篇幅参考分布 · 这个情境下数据/共情/归因/行动历史上各占多少（只作参考）');
      const headTail = document.createElement('div');
      headTail.className = 'cm-ai-head-tail';
      const sceneNode = document.createElement('span');
      sceneNode.className = 'cm-ai-head-scene';
      sceneNode.textContent = sceneName;
      headTail.appendChild(sceneNode);
      headTail.appendChild(layerTag('会原样进入提示词 · 生成时可调'));
      const judgeBtn = document.createElement('button');
      judgeBtn.type = 'button';
      judgeBtn.className = 'cm-btn cm-btn-ghost cm-ratio-judge';
      judgeBtn.textContent = state.ratioJudging ? 'AI 判断中…' : (judged ? '重新判断篇幅分布' : 'AI 判断篇幅分布');
      judgeBtn.disabled = !!state.ratioJudging;
      judgeBtn.addEventListener('click', async () => {
        if (state.ratioJudging) return;
        const scene = state.aiSceneKey;
        state.ratioJudging = true;
        renderRatio();
        try {
          const res = await judgeRatio({
            columnId: (state.currentColumn && state.currentColumn.id) || state.profileColumnId,
            scene,
          });
          if (res) {
            ratioJudge = res;
            toast('AI 已按本次素材判断「' + res.label + '」的篇幅分布');
          }
        } catch (e) {
          toast(e.message, 'err');
        } finally {
          state.ratioJudging = false;
          renderRatio();
        }
      });
      headTail.appendChild(judgeBtn);
      if (judged) {
        const restore = document.createElement('button');
        restore.type = 'button';
        restore.className = 'cm-btn cm-btn-ghost cm-ratio-judge';
        restore.textContent = '恢复历史实测';
        restore.disabled = !!state.ratioJudging;
        restore.addEventListener('click', () => { ratioJudge = null; renderRatio(); });
        headTail.appendChild(restore);
      }
      ratioHead.appendChild(headTail);
      ratioBlock.appendChild(ratioHead);

      if (!hit) {
        ratioBlock.appendChild(muted('还没有这个情境的篇幅分布数据'));
        return;
      }
      const src = hit.source === 'ai'
        ? '来源：AI 按本次素材判断' + (hit.model ? '（' + hit.model + '）' : '') + (hit.rationale ? '｜' + hit.rationale : '')
        : (hit.source === 'history'
          ? '来源：本栏目该情境的历史文章实测分布（样本 ' + Number(hit.sample || 0) + ' 条），只作参考'
          : '来源：预设经验分布（该情境历史样本不足，先用经验值，样本够了会自动切换为实测），只作参考');
      const srcNode = document.createElement('p');
      srcNode.className = 'cm-ratio-source';
      srcNode.textContent = src;
      ratioBlock.appendChild(srcNode);

      const bars = document.createElement('div');
      bars.className = 'cm-ratio-bars';
      dims.forEach((d) => {
        const val = Math.max(0, Math.min(100, Number(hit[d.key]) || 0));
        const item = document.createElement('div');
        item.className = 'cm-ratio-item';
        const top = document.createElement('div');
        top.className = 'cm-ratio-top';
        const name = document.createElement('b');
        name.textContent = d.label;
        const pct = document.createElement('span');
        pct.textContent = val + '%';
        top.appendChild(name);
        top.appendChild(pct);
        const bar = document.createElement('div');
        bar.className = 'cm-ratio-bar';
        const fill = document.createElement('i');
        fill.style.width = val + '%';
        bar.appendChild(fill);
        const rule = document.createElement('p');
        rule.className = 'cm-ratio-rule';
        rule.textContent = d.rule || '';
        item.appendChild(top);
        item.appendChild(bar);
        item.appendChild(rule);
        bars.appendChild(item);
      });
      ratioBlock.appendChild(bars);

      const touch = document.createElement('p');
      touch.className = 'cm-ratio-tip';
      touch.textContent = '这组比例只是这个情境下历史文章的分布，只说明「这类内容通常占多重」，不是要凑的篇幅指标：素材撑得住哪一块就写实哪一块，撑不住就带过。生成助手页可以临时改。';
      ratioBlock.appendChild(touch);
      const gapItems = (Array.isArray(ai.gaps) ? ai.gaps : []).map(cleanGapText).filter(Boolean).slice(0, 3);
      if (gapItems.length) ratioBlock.appendChild(subBlock('这次最该补强', gapItems));
    };
    if (dims.length) {
      card.appendChild(ratioBlock);
      renderRatio();
    }

    if (ai.retrospective) {
      const retro = document.createElement('div');
      retro.className = 'cm-ai-retro';
      const rt = document.createElement('b');
      rt.textContent = '复盘结论';
      const rp = document.createElement('p');
      rp.textContent = ai.retrospective;
      retro.appendChild(rt);
      retro.appendChild(rp);
      reviewBody.appendChild(retro);
    }

    const extraRows = document.createElement('div');
    extraRows.className = 'cm-ai-rows';
    addRow('服务对象', ai.audience, extraRows);
    addRow('字数区间', fmt.length, extraRows);
    addRow('标题范式', fmt.title, extraRows);
    addRow('结构骨架', fmt.structure, extraRows);
    addRow('行文思路', fmt.flow, extraRows);
    if (extraRows.children.length) {
      reviewBody.appendChild(reviewHead('栏目定位的原始字段'));
      reviewBody.appendChild(extraRows);
    }

    const mechs = Array.isArray(ai.mechanisms) ? ai.mechanisms : [];
    if (mechs.length) {
      reviewBody.appendChild(reviewHead('反复有效的文本机制', mechs.length + ' 条'));
      const mechList = document.createElement('div');
      mechList.className = 'cm-ai-mechanisms';
      mechs.forEach((m, i) => {
        const item = document.createElement('article');
        item.className = 'cm-ai-mechanism';
        const no = document.createElement('span');
        no.className = 'cm-ai-mech-no';
        no.textContent = String(i + 1).padStart(2, '0');
        const name = document.createElement('b');
        name.textContent = m.name || '';
        item.appendChild(no);
        item.appendChild(name);
        const line = (label, value) => {
          if (!value) return;
          const p = document.createElement('p');
          const em = document.createElement('em');
          em.textContent = label;
          p.appendChild(em);
          p.appendChild(document.createTextNode(value));
          item.appendChild(p);
        };
        line('怎么用', m.how);
        line('为何有效', m.why);
        line('文本里的证据', m.evidence);
        mechList.appendChild(item);
      });
      reviewBody.appendChild(mechList);
    }

    if (ai.changes && ai.changes.length) {
      reviewBody.appendChild(reviewHead('新文章带来的变化', ai.changes.length + ' 条'));
      reviewBody.appendChild(ulNode(ai.changes, { dense: true }));
    }

    if (ai.education) {
      const edu = document.createElement('div');
      edu.className = 'cm-ai-row';
      const s = document.createElement('span');
      s.textContent = '投教落地';
      const p = document.createElement('p');
      p.textContent = ai.education;
      edu.appendChild(s);
      edu.appendChild(p);
      reviewBody.appendChild(edu);
    }

    if (ai.actions && ai.actions.length) {
      reviewBody.appendChild(reviewHead('本周动作', ai.actions.length + ' 条'));
      reviewBody.appendChild(ulNode(ai.actions, { dense: true }));
    }

    card.insertBefore(voiceBlock, card.children[1] || null);
    if (reviewBody.children.length) card.appendChild(review);

    const note = document.createElement('p');
    note.className = 'cm-ai-note';
    note.textContent = '以上复盘由模型直接通读本栏目文章正文归纳：首次读入全部正文，之后只读入新增正文并在上一版结论上增量更新，本地聚合仅作对照。读者心理均为行情经验假设，不代表真实读者状态，也不证明阅读量、转化或营销效果。';
    card.appendChild(note);
    return card;
  }

  function strategyHero(strategy, ai) {
    const hero = document.createElement('section');
    hero.className = 'cm-strategy-hero';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'cm-strategy-eyebrow';
    eyebrow.textContent = ai ? 'AI COLUMN REVIEW' : 'COLUMN CONTENT PLAYBOOK';
    const h = document.createElement('h3');
    h.textContent = (ai && ai.headline) || strategy.headline || '栏目内容策略';
    const note = document.createElement('p');
    note.textContent = ai
      ? '这句话由模型在本地证据基础上归纳得出，下面才是完整复盘；本地聚合已收进「输入参考」，只用于支撑判断。'
      : '读者心理来自行情经验假设，文章回应来自文本分析；两者都不是投资者调研结论，也不证明真实阅读或转化效果。';
    hero.appendChild(eyebrow);
    hero.appendChild(h);

    const voice = strategy.voice || {};
    const tone = voice.tone || (voice.toneRank && voice.toneRank[0] ? (voice.toneRank[0].name || '') : '');
    if (tone) {
      const chip = document.createElement('div');
      chip.className = 'cm-tone-chip';
      const dot = document.createElement('i');
      const label = document.createElement('span');
      label.textContent = (ai ? '历史文章主导调性 · ' : '栏目调性 · ') + tone;
      chip.appendChild(dot);
      chip.appendChild(label);
      hero.appendChild(chip);
    }
    hero.appendChild(note);

    const metrics = document.createElement('div');
    metrics.className = 'cm-strategy-hero-metrics';
    const funnel = strategy.funnel || {};
    const total = Number(funnel.total || strategy.total || 0);
    const evaluated = funnel.evaluated == null ? null : Number(funnel.evaluated || 0);
    [
      { label: '已沉淀证据', value: Number(strategy.total || 0), suffix: ' 篇' },
      { label: '覆盖市场情境', value: (strategy.playbook || []).length, suffix: ' 类' },
      { label: '新版策略评估', value: evaluated, suffix: ' / ' + total + ' 篇', fallback: '待评估' },
    ].forEach((item) => {
      const box = document.createElement('div');
      const value = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = item.label;
      box.appendChild(value);
      box.appendChild(label);
      metrics.appendChild(box);
      countUp(value, item.value, item.suffix, item.fallback);
    });
    hero.appendChild(metrics);
    return revealNode(hero, 0);
  }

  function toneSpectrum(voice) {
    const ranks = (voice.toneRank || []).filter((r) => r && (r.name || r.key || r.label));
    if (!ranks.length) return null;
    const box = document.createElement('div');
    box.className = 'cm-tone-spectrum';
    const head = document.createElement('div');
    head.className = 'cm-tone-spectrum-head';
    const label = document.createElement('span');
    label.textContent = '调性谱';
    const top = document.createElement('b');
    top.textContent = voice.tone || ranks[0].name || '';
    head.appendChild(label);
    head.appendChild(top);
    box.appendChild(head);
    const total = ranks.reduce((sum, r) => sum + (Number(r.count) || 0), 0) || 1;
    const bar = document.createElement('div');
    bar.className = 'cm-tone-bar';
    const legend = document.createElement('div');
    legend.className = 'cm-tone-legend';
    ranks.forEach((r, i) => {
      const name = r.name || r.key || r.label || '';
      const count = Number(r.count) || 0;
      const seg = document.createElement('i');
      seg.className = 'cm-tone-seg' + (i === 0 ? ' is-dominant' : '');
      seg.title = name + ' ' + count + ' 篇';
      bar.appendChild(seg);
      growBar(seg, (count / total) * 100, i * 90);
      const item = document.createElement('span');
      item.textContent = name + ' · ' + count;
      legend.appendChild(item);
    });
    box.appendChild(bar);
    box.appendChild(legend);
    return box;
  }

  function sceneSwitcher(items, activeKey, onPick) {
    const max = items.reduce((m, p) => Math.max(m, Number(p.count) || 0), 1);
    const wrap = document.createElement('div');
    wrap.className = 'cm-scene-switch';
    const buttons = [];
    items.forEach((pb, i) => {
      const key = pb.scene || String(i);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-scene-card' + (key === activeKey ? ' is-active' : '');
      btn.setAttribute('aria-pressed', key === activeKey ? 'true' : 'false');
      const no = document.createElement('span');
      no.className = 'cm-scene-no';
      no.textContent = String(i + 1).padStart(2, '0');
      const name = document.createElement('b');
      name.textContent = pb.label || pb.scene || '其他情境';
      const meta = document.createElement('em');
      const count = Number(pb.count) || 0;
      const evaluated = Number(pb.evaluated) || 0;
      meta.textContent = count + ' 篇 · 已评估 ' + evaluated;
      const weight = document.createElement('div');
      weight.className = 'cm-scene-weight';
      const fill = document.createElement('i');
      if (evaluated > 0) fill.classList.add('is-evaluated');
      weight.appendChild(fill);
      btn.appendChild(no);
      btn.appendChild(name);
      btn.appendChild(meta);
      btn.appendChild(weight);
      const width = Math.max(6, Math.round((count / max) * 100));
      fill.style.width = '0%';
      if (prefersReduced()) fill.style.width = width + '%';
      else requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = width + '%'; }));
      btn.onclick = () => onPick(key);
      wrap.appendChild(btn);
      buttons.push({ key: key, btn: btn });
    });
    return {
      el: wrap,
      setActive: (key) => {
        buttons.forEach((item) => {
          const on = item.key === key;
          item.btn.classList.toggle('is-active', on);
          item.btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      },
      focus: (key) => {
        const hit = buttons.filter((item) => item.key === key)[0];
        if (hit) hit.btn.focus();
      },
      step: (key, dir) => {
        const idx = buttons.map((item) => item.key).indexOf(key);
        if (idx < 0) return null;
        const next = (idx + dir + buttons.length) % buttons.length;
        return buttons[next].key;
      },
    };
  }

  function voiceStrategyCard(strategy) {
    const voice = strategy.voice || {};
    const card = cardBase('栏目调性与阅读机制', 'cm-strategy-card', '跨行情共性');
    const statement = document.createElement('p');
    statement.className = 'cm-voice-statement';
    statement.textContent = voice.statement || '尚未形成栏目调性结论';
    card.appendChild(statement);
    const spectrum = toneSpectrum(voice);
    if (spectrum) card.appendChild(spectrum);
    const mechanisms = document.createElement('div');
    mechanisms.className = 'cm-mechanism-grid';
    appendStrategyBlock(mechanisms, '共情动作', strategy.resonance || []);
    appendStrategyBlock(mechanisms, '提升可读性', voice.readability || []);
    appendStrategyBlock(mechanisms, '开头阅读钩子', ((strategy.funnel || {}).hookRank || []));
    card.appendChild(mechanisms);
    const evaluated = Number(((strategy.funnel || {}).evaluated) || 0);
    if (!evaluated) {
      const pending = document.createElement('div');
      pending.className = 'cm-pending-note';
      pending.textContent = '待评估：旧版分析没有共情动作、可读性和阅读钩子的字段，一次性升级后这里才会给出跨行情的阅读机制结论。';
      card.appendChild(pending);
    }
    appendStrategyBlock(card, '表达边界（避免）', voice.principles || []);
    return card;
  }

  function funnelStrategyCard(funnel) {
    const evaluated = Number(funnel.evaluated || 0);
    const total = Number(funnel.total || 0);
    const card = cardBase('投教与指数转化链路', 'cm-strategy-card', '已评估 ' + evaluated + ' / ' + total + ' 篇');
    const note = document.createElement('p');
    note.className = 'cm-card-note';
    note.textContent = '覆盖率只表示文本中是否识别到对应机制，不代表文章质量得分或实际营销效果。';
    card.appendChild(note);
    const coverage = document.createElement('div');
    coverage.className = 'cm-coverage';
    (funnel.coverage || []).forEach((item, i) => {
      const pending = item.value === null || item.value === undefined;
      const value = pending ? 0 : Math.max(0, Math.min(100, Number(item.value) || 0));
      const zero = !pending && value === 0;
      const row = document.createElement('div');
      row.className = 'cm-coverage-row' + (pending ? ' is-pending' : '') + (zero ? ' is-zero' : '');
      const head = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = item.label;
      const right = document.createElement('div');
      right.className = 'cm-coverage-right';
      if (zero) {
        const flag = document.createElement('em');
        flag.className = 'cm-coverage-flag';
        flag.textContent = '未覆盖';
        right.appendChild(flag);
      }
      const number = document.createElement('b');
      number.textContent = pending ? '待评估' : value + '% · ' + (item.count || 0) + '/' + evaluated;
      right.appendChild(number);
      head.appendChild(label);
      head.appendChild(right);
      const track = document.createElement('div');
      track.className = 'cm-coverage-track';
      const fill = document.createElement('i');
      track.appendChild(fill);
      row.appendChild(head);
      row.appendChild(track);
      coverage.appendChild(row);
      if (pending) fill.style.width = '0%';
      else growBar(fill, value, 120 + i * 80);
    });
    card.appendChild(coverage);
    if (!evaluated) {
      const pending = document.createElement('div');
      pending.className = 'cm-pending-note';
      pending.textContent = '旧版分析不含这些字段，因此全部显示“待评估”，不按 0% 计算。';
      card.appendChild(pending);
    }
    const ranks = document.createElement('div');
    ranks.className = 'cm-grid2 cm-rank-grid';
    appendStrategyBlock(ranks, '投教目标', funnel.goalRank || [], { tags: true });
    appendStrategyBlock(ranks, '产品衔接', funnel.bridgeRank || [], { tags: true });
    card.appendChild(ranks);
    return card;
  }

  function readerPanel(title, badgeText, items, className, emptyText, noteText) {
    const panel = document.createElement('div');
    panel.className = 'cm-reader-panel ' + className;
    const head = document.createElement('div');
    head.className = 'cm-reader-panel-head';
    const h = document.createElement('h5');
    h.textContent = title;
    const badge = document.createElement('span');
    badge.textContent = badgeText;
    head.appendChild(h);
    head.appendChild(badge);
    panel.appendChild(head);
    if (noteText) {
      const note = document.createElement('p');
      note.textContent = noteText;
      panel.appendChild(note);
    }
    if ((items || []).length) panel.appendChild(ulNode(items, { dense: true }));
    else panel.appendChild(muted(emptyText));
    return panel;
  }

  function scenePanel(pb, index, total) {
    const card = document.createElement('article');
    card.className = 'cm-playbook cm-scene-panel';

    const head = document.createElement('header');
    head.className = 'cm-playbook-head';
    const title = document.createElement('div');
    const kicker = document.createElement('span');
    kicker.className = 'cm-scene-kicker';
    kicker.textContent = '场景 ' + String(index + 1).padStart(2, '0') + ' / ' + String(total).padStart(2, '0');
    const h = document.createElement('h4');
    h.textContent = pb.label || pb.scene || '其他情境';
    title.appendChild(kicker);
    title.appendChild(h);
    const meta = document.createElement('div');
    meta.className = 'cm-playbook-meta';
    const count = document.createElement('span');
    count.textContent = (pb.count || 0) + ' 篇样本';
    const evaluated = document.createElement('span');
    evaluated.textContent = (pb.evaluated || 0) + ' 篇已评估';
    meta.appendChild(count);
    meta.appendChild(evaluated);
    head.appendChild(title);
    head.appendChild(meta);
    card.appendChild(head);

    const trigger = document.createElement('p');
    trigger.className = 'cm-scene-trigger';
    const triggerLabel = document.createElement('b');
    triggerLabel.textContent = '触发条件';
    trigger.appendChild(triggerLabel);
    trigger.appendChild(document.createTextNode(pb.trigger || state.sceneTrigger[pb.scene] || '该情境的行情触发条件尚未归纳'));
    card.appendChild(trigger);

    const flow = document.createElement('div');
    flow.className = 'cm-scene-flow';
    const step = (no, label, node, tone) => {
      const box = document.createElement('div');
      box.className = 'cm-flow-step' + (tone ? ' is-' + tone : '');
      const tag = document.createElement('span');
      tag.textContent = no + ' ' + label;
      box.appendChild(tag);
      box.appendChild(node);
      flow.appendChild(box);
    };
    const legacyNote = '旧版分析没有此字段，升级后才有';
    step('01', '读者心理 · 经验假设', (pb.readerAssumption || []).length
      ? ulNode(pb.readerAssumption, { dense: true })
      : muted('暂无心理假设'), 'assumption');
    step('02', '文本实际回应', (pb.addressed || []).length
      ? ulNode(pb.addressed, { dense: true })
      : muted(pb.evaluated ? '已评估文章中尚未识别到具体心理回应' : legacyNote), 'addressed');
    step('03', '未回应缺口', (pb.evaluated && (pb.missed || []).length)
      ? tagsNode(pb.missed)
      : muted(pb.evaluated ? '现有文章已覆盖主要心理诉求' : '待评估：升级前不能把“未回应心理”当作该场景的内容缺口'), 'missed');
    const goalText = document.createElement('p');
    goalText.textContent = pb.goal || '让读者带着一个明确收获离开';
    step('04', '内容任务', goalText);
    step('05', '陪伴思路', (pb.coreMessage || []).length
      ? tagsNode(pb.coreMessage)
      : muted(pb.evaluated ? '已评估文章中尚未识别出稳定记忆点' : legacyNote));
    step('06', '具体怎么讲', (pb.say || []).length
      ? ulNode(pb.say, { dense: true })
      : muted(pb.evaluated ? '尚未归纳出稳定的表达方式' : legacyNote));
    step('07', '共情与安抚', (pb.empathy || []).length
      ? ulNode(pb.empathy, { dense: true })
      : muted(pb.evaluated ? '尚未归纳出共情动作' : legacyNote));
    const markText = document.createElement('p');
    markText.textContent = pb.marketing || '自然关联对应指数工具，不做收益承诺';
    step('08', '指数承接', markText, 'index');
    card.appendChild(flow);

    const grid = document.createElement('div');
    grid.className = 'cm-playbook-grid cm-scene-evidence';
    [
      ['数据与案例证据', pb.evidence],
      ['阅读钩子', pb.hook],
      ['读者下一步行动', pb.action],
      ['落到指数卖点的角度', pb.indexAngle],
      ['避免这样表达', pb.avoid],
    ].forEach((item) => appendStrategyBlock(grid, item[0], item[1]));
    if (!grid.children.length) grid.appendChild(muted('该情境暂时没有可执行的表达证据'));
    card.appendChild(grid);

    if ((pb.exemplars || []).length) {
      const details = document.createElement('details');
      details.className = 'cm-evidence-articles';
      const summary = document.createElement('summary');
      summary.textContent = '查看 ' + pb.exemplars.length + ' 篇证据文章';
      details.appendChild(summary);
      const links = document.createElement('div');
      pb.exemplars.forEach((article) => {
        const label = article.title || article.articleId || '未命名文章';
        if (!article.articleId) {
          const plain = document.createElement('span');
          plain.className = 'cm-evidence-plain';
          plain.textContent = label + (article.point ? '：' + article.point : '');
          links.appendChild(plain);
          return;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.onclick = () => openArticle(article.articleId);
        links.appendChild(button);
      });
      details.appendChild(links);
      card.appendChild(details);
    }
    return revealNode(card, 0);
  }

  function sceneStage(strategy, opts) {
    const o = opts || {};
    const slot = o.key || 'sceneKey';
    const items = (strategy.playbook || []).filter((pb) => pb && pb.scene);
    const wrap = document.createElement('div');
    wrap.className = 'cm-scene-stage';
    if (!items.length) {
      wrap.appendChild(muted('还没有可归入具体行情的文章证据'));
      return wrap;
    }
    const keys = items.map((pb, i) => pb.scene || String(i));
    let active = keys.indexOf(state[slot]) >= 0 ? state[slot] : keys[0];

    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'cm-scene-body';
    bodyWrap.setAttribute('role', 'tabpanel');
    bodyWrap.setAttribute('aria-live', 'polite');

    const paint = (key) => {
      const idx = Math.max(keys.indexOf(key), 0);
      bodyWrap.setAttribute('aria-label', (items[idx].label || '场景') + ' 内容策略');
      bodyWrap.innerHTML = '';
      bodyWrap.appendChild(scenePanel(items[idx], idx, items.length));
    };

    const go = (key) => {
      if (!key || key === active) return;
      active = key;
      state[slot] = key;
      switcher.setActive(key);
      paint(key);
    };

    const switcher = sceneSwitcher(items, active, go);
    switcher.el.setAttribute('role', 'tablist');
    switcher.el.setAttribute('aria-label', '按行情情境切换栏目打法');

    switcher.el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      const node = ev.target;
      if (!node || !node.classList || !node.classList.contains('cm-scene-card')) return;
      ev.preventDefault();
      const next = switcher.step(active, ev.key === 'ArrowRight' ? 1 : -1);
      if (!next) return;
      active = next;
      state[slot] = next;
      switcher.setActive(next);
      switcher.focus(next);
      paint(next);
    });

    const hint = document.createElement('div');
    hint.className = 'cm-scene-hint';
    hint.textContent = o.hint || '点击场景卡切换下方内容打法，也可用键盘 ← → 逐张切换';

    state[slot] = active;
    wrap.appendChild(hint);
    wrap.appendChild(switcher.el);
    wrap.appendChild(bodyWrap);
    paint(active);
    return wrap;
  }

  function gapActionGrid(strategy) {
    const grid = document.createElement('div');
    grid.className = 'cm-grid2 cm-gap-action-grid';
    const gaps = strategy.gaps || [];
    const gapCard = cardBase('内容缺口', 'cm-gap-card', gaps.length + ' 项');
    if (!gaps.length) {
      gapCard.appendChild(muted('现有文本证据中暂未识别出明显缺口，仍需结合真实阅读行为持续验证'));
    } else {
      const list = document.createElement('div');
      list.className = 'cm-gap-list';
      gaps.forEach((gap) => {
        const item = document.createElement('div');
        item.className = 'cm-gap-item ' + (gap.level === 'high' ? 'is-high' : 'is-mid');
        const head = document.createElement('div');
        const badge = document.createElement('span');
        badge.textContent = gap.level === 'high' ? '优先补强' : '持续优化';
        const title = document.createElement('b');
        title.textContent = gap.title || '';
        head.appendChild(badge);
        head.appendChild(title);
        const why = document.createElement('p');
        why.textContent = gap.why || '';
        item.appendChild(head);
        item.appendChild(why);
        list.appendChild(item);
      });
      gapCard.appendChild(list);
    }
    grid.appendChild(gapCard);

    const actions = strategy.actions || [];
    const actionCard = cardBase('下一步内容建议', 'cm-action-card', '按优先级执行');
    if (!actions.length) {
      actionCard.appendChild(muted('继续导入新文章，栏目策略会基于新增证据自动修正'));
    } else {
      const list = document.createElement('ol');
      list.className = 'cm-action-list';
      actions.forEach((action) => {
        const item = document.createElement('li');
        const text = document.createElement('p');
        text.textContent = action.text || '';
        const why = document.createElement('span');
        why.textContent = action.why || '';
        item.appendChild(text);
        item.appendChild(why);
        list.appendChild(item);
      });
      actionCard.appendChild(list);
    }
    grid.appendChild(actionCard);
    return revealNode(grid, 0);
  }

  function evolutionCard(items) {
    const list = (items || []).filter(Boolean);
    if (!list.length) return null;
    const card = cardBase('新文章带来的策略演进', 'cm-evolution-card', '保留最近 ' + Math.min(list.length, 12) + ' 条');
    const note = document.createElement('p');
    note.className = 'cm-card-note';
    note.textContent = '只记录新文章或单篇重分析产生的证据变化；本地更新不会重新调用模型分析历史文章。';
    card.appendChild(note);
    const timeline = document.createElement('div');
    timeline.className = 'cm-evolution-list';
    const labels = { added: '新增证据', updated: '修正策略', unchanged: '复核无变化' };
    const fields = {
      tone: '调性', readerNeed: '心理回应', actionAsk: '行动落点', productBridge: '产品衔接',
      indexAngle: '指数落点', educationGoal: '投教目标', hook: '阅读钩子',
    };
    list.slice(0, 12).forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'cm-evolution-item';
      const marker = document.createElement('i');
      const content = document.createElement('div');
      const head = document.createElement('div');
      const title = document.createElement('b');
      title.textContent = entry.title || entry.articleId || '文章证据';
      const type = document.createElement('span');
      type.textContent = labels[entry.type] || '证据更新';
      head.appendChild(title);
      head.appendChild(type);
      const meta = document.createElement('p');
      const parts = [entry.at || ''];
      (entry.scenes || []).forEach((scene) => parts.push(state.sceneLabel[scene] || scene));
      if (entry.product) parts.push(entry.product);
      if (entry.tone) parts.push('调性：' + entry.tone);
      meta.textContent = parts.filter(Boolean).join(' · ');
      content.appendChild(head);
      content.appendChild(meta);
      if ((entry.changes || []).length) {
        const changes = document.createElement('div');
        changes.className = 'cm-evolution-changes';
        entry.changes.forEach((change) => {
          const chip = document.createElement('span');
          chip.textContent = (fields[change.field] || change.field) + '：' + (change.from || '空') + ' → ' + (change.to || '空');
          changes.appendChild(chip);
        });
        content.appendChild(changes);
      }
      row.appendChild(marker);
      row.appendChild(content);
      timeline.appendChild(row);
    });
    card.appendChild(timeline);
    return card;
  }

  function legacyEvidence(prof) {
    const details = document.createElement('details');
    details.className = 'cm-legacy-evidence';
    const summary = document.createElement('summary');
    const title = document.createElement('span');
    title.textContent = '辅助证据：共性、差异与原始写法词表';
    const hint = document.createElement('small');
    hint.textContent = '用于追溯，不作为内容策略首屏';
    summary.appendChild(title);
    summary.appendChild(hint);
    details.appendChild(summary);
    const content = document.createElement('div');
    content.className = 'cm-legacy-body';
    if (prof.narrative) {
      const narr = document.createElement('div');
      narr.className = 'cm-narrative';
      narr.textContent = prof.narrative;
      content.appendChild(narr);
    }
    const top = document.createElement('div');
    top.className = 'cm-grid2';
    top.appendChild(commonCard(prof));
    top.appendChild(specificCard(prof));
    content.appendChild(top);
    if ((prof.synonyms || []).length) content.appendChild(mergeCard(prof));
    const delta = deltaCard(prof);
    if (delta) content.appendChild(delta);
    content.appendChild(detailGrid(prof));
    content.appendChild(sceneCard(prof));
    content.appendChild(prodCard(prof));
    content.appendChild(psychologyCard(prof));
    if ((prof.exemplars || []).length) {
      const exCard = cardBase('范例文章');
      const ul = document.createElement('ul');
      ul.className = 'cm-list dense';
      prof.exemplars.forEach((example) => {
        const li = document.createElement('li');
        li.textContent = example.title + (example.note ? '：' + example.note : '');
        ul.appendChild(li);
      });
      exCard.appendChild(ul);
      content.appendChild(exCard);
    }
    details.appendChild(content);
    return details;
  }

  function profHead(column, p) {
    const div = document.createElement('div');
    div.className = 'cm-prof-head';
    const title = document.createElement('div');
    title.className = 'cm-prof-title';
    title.textContent = (column.name || '栏目') + ' · 内容策略';
    const meta = document.createElement('div');
    meta.className = 'cm-prof-meta';
    const parts = [
      '文章 ' + (p.articleCount || 0) + ' 篇',
      '已分析 ' + (p.analyzedCount || 0) + ' 篇',
    ];
    if (p.scope && (p.scope.from || p.scope.to)) {
      parts.push('覆盖 ' + (p.scope.from || '—') + ' ~ ' + (p.scope.to || '—'));
    }
    if (p.rebuiltAt) parts.push('策略更新于 ' + p.rebuiltAt);
    meta.textContent = parts.join(' · ');
    const spacer = document.createElement('span');
    spacer.className = 'cm-prof-spacer';
    const st = p.stats || {};
    const strategy = p.strategy || {};
    const funnel = strategy.funnel || {};
    const small = document.createElement('small');
    small.className = 'cm-muted';
    small.textContent = '情境 ' + ((strategy.playbook || []).length || st.scenes || 0)
      + ' · 策略评估 ' + (funnel.evaluated || 0) + '/' + (funnel.total || p.analyzedCount || 0)
      + ' · 辅助证据 ' + (st.concepts || 0) + ' 条';
    div.appendChild(title);
    div.appendChild(meta);
    div.appendChild(spacer);
    div.appendChild(small);
    return div;
  }

  function commonCard(p) {
    const c = p.common || {};
    const card = cardBase('共性写法', 'is-common', '≥ ' + (c.threshold || 0) + ' 篇共识');
    const groups = [
      ['内容写法', c.traits],
      ['行文逻辑', c.logic],
      ['行文框架', c.frameworks],
      ['开头范式', c.openings],
      ['结尾范式', c.endings],
      ['语气 · 人称', c.voices],
      ['高频话术', c.phrases, true],
      ['心理手法', c.psychology],
      ['产品方向', c.products],
      ['市场情境', (c.scenes || []).map((k) => state.sceneLabel[k] || k)],
    ];
    let any = false;
    groups.forEach((g) => {
      const list = (g[1] || []).filter(Boolean);
      if (!list.length) return;
      any = true;
      card.appendChild(subBlock(g[0], list, { tags: !!g[2] }));
    });
    if (!any) card.appendChild(muted('（还没有形成稳定共性，多上传几篇同栏目文章后再看）'));
    return card;
  }

  function specificCard(p) {
    const s = p.specific || {};
    const card = cardBase('差异点', 'is-specific', '未达共性的个别写法');
    const groups = [
      ['内容写法', s.traits],
      ['行文逻辑', s.logic],
      ['行文框架', s.frameworks],
      ['开头范式', s.openings],
      ['结尾范式', s.endings],
      ['语气 · 人称', s.voices],
      ['高频话术', s.phrases],
      ['心理手法', s.psychology],
      ['产品方向', s.products],
    ];
    let any = false;
    groups.forEach((g) => {
      const list = (g[1] || []).filter(Boolean);
      if (!list.length) return;
      any = true;
      card.appendChild(subBlock(g[0], list));
    });
    if (!any) card.appendChild(muted('本栏目写法较统一，暂时没有分散的个体差异点'));
    return card;
  }

  function mergeCard(p) {
    const rows = (p.synonyms || []).filter((s) => s && s.canonical && (s.variants || []).length);
    const card = cardBase('同义写法合并', '', rows.length + ' 组');
    if (!rows.length) {
      card.appendChild(muted('（暂无需要合并的同义写法）'));
      return card;
    }
    const scroll = document.createElement('div');
    scroll.className = 'cm-scroll';
    const table = document.createElement('table');
    table.className = 'cm-merge-table';
    table.innerHTML = '<thead><tr><th>字段</th><th>归并后的概念</th><th>被合并的写法（出现篇数）</th></tr></thead>';
    const tb = document.createElement('tbody');
    rows.forEach((s) => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.textContent = FIELD_LABEL[s.field] || s.field || '—';
      const td2 = document.createElement('td');
      td2.className = 'canon';
      td2.textContent = s.canonical;
      const td3 = document.createElement('td');
      s.variants.forEach((v) => {
        const span = document.createElement('span');
        span.className = 'cm-var';
        span.textContent = pointText(v) + (pointCount(v) ? ' · ' + pointCount(v) + ' 篇' : '');
        td3.appendChild(span);
      });
      tr.appendChild(td1);
      tr.appendChild(td2);
      tr.appendChild(td3);
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    scroll.appendChild(table);
    card.appendChild(scroll);
    return card;
  }

  function deltaCard(p) {
    const d = p.delta || {};
    if (!(Number(d.baseAnalyzed || 0) > 0)) return null;
    const added = d.added || {};
    const groups = [
      ['内容写法', added.traits],
      ['行文逻辑', added.logic],
      ['行文框架', added.frameworks],
      ['高频话术', added.phrases],
      ['心理手法', added.psychology],
      ['产品方向', added.products],
    ];
    const newArts = (d.newArticles || []).filter(Boolean);
    const addedCount = groups.reduce((n, g) => n + ((g[1] || []).length), 0);
    const removed = (d.removed || []).filter(Boolean);

    const card = cardBase('新增差异（相对上次分析）', 'is-delta', '基线 ' + d.baseAnalyzed + ' 篇');
    if (!newArts.length && !addedCount && !removed.length) {
      card.appendChild(muted('与上次分析相比没有新增写法：本次为本地聚合，文章集合与上次一致。'));
      return card;
    }
    if (newArts.length) {
      card.appendChild(subBlock('本次新增文章', newArts.map((a) => a.title || a.id)));
    }
    groups.forEach((g) => {
      const list = (g[1] || []).filter(Boolean);
      if (list.length) card.appendChild(subBlock(g[0], list, { tags: true }));
    });
    if (removed.length) card.appendChild(subBlock('本次移除文章', removed.map(String)));
    return card;
  }

  function detailGrid(p) {
    const items = p.items || {};
    const grid = document.createElement('div');
    grid.className = 'cm-grid2';
    grid.appendChild(listCard('内容写法特点', items.traits, { sub: '按出现篇数排序' }));
    grid.appendChild(listCard('行文逻辑', items.logic));
    grid.appendChild(listCard('行文框架', items.frameworks));
    grid.appendChild(listCard('高频话术', items.phrases, { tags: true }));
    grid.appendChild(listCard(
      '开头 / 结尾范式',
      (items.openings || []).map((x) => Object.assign({}, x, { text: '开头：' + pointText(x) }))
        .concat((items.endings || []).map((x) => Object.assign({}, x, { text: '结尾：' + pointText(x) })))
    ));
    grid.appendChild(listCard('语气 · 人称', items.voices));
    return grid;
  }

  function listCard(title, items, opts) {
    const o = opts || {};
    const card = cardBase(title, null, o.sub);
    const arr = (items || []).filter(Boolean);
    if (!arr.length) {
      card.appendChild(muted('（暂无，上传并分析文章后自动沉淀）'));
      return card;
    }
    if (o.tags) card.appendChild(tagsNode(arr));
    else card.appendChild(ulNode(arr, { dense: o.dense, variants: true }));
    return card;
  }

  function sceneCard(p) {
    const card = cardBase('按「市场情境」的表达经验');
    const defs = state.scenes.filter((s) => p.scenes && p.scenes[s.key]);
    const extra = Object.keys(p.scenes || {}).filter((k) => !state.scenes.some((s) => s.key === k));
    if (!defs.length && !extra.length) {
      card.appendChild(muted('（暂无）'));
      return card;
    }
    defs.forEach((s) => card.appendChild(sceneRow(s, p.scenes[s.key])));
    extra.forEach((k) => card.appendChild(sceneRow({ label: k, hint: '' }, p.scenes[k])));
    return card;
  }

  function sceneRow(scene, s) {
    const data = s || {};
    const row = document.createElement('div');
    row.className = 'cm-scene-row';
    const top = document.createElement('div');
    top.className = 'cm-scene-top';
    const name = document.createElement('span');
    name.className = 'cm-scene-name';
    name.textContent = scene.label + (scene.hint ? '（' + scene.hint + '）' : '');
    const cnt = document.createElement('span');
    cnt.className = 'cm-scene-count';
    cnt.textContent = '出现 ' + (data.count || 0) + ' 次';
    top.appendChild(name);
    top.appendChild(cnt);
    row.appendChild(top);
    if ((data.points || []).length) row.appendChild(ulNode(data.points, { variants: true }));
    if ((data.examples || []).length) {
      const m = document.createElement('div');
      m.className = 'cm-muted';
      m.textContent = '例：' + data.examples.map((e) => e.title).filter(Boolean).join('、');
      row.appendChild(m);
    }
    return row;
  }

  function prodCard(p) {
    const card = cardBase('按「产品」的表达经验');
    const keys = Object.keys(p.products || {});
    if (!keys.length) {
      card.appendChild(muted('（暂无）'));
      return card;
    }
    keys.forEach((k) => card.appendChild(prodRow(k, p.products[k])));
    return card;
  }

  function prodRow(name, s) {
    const data = s || {};
    const row = document.createElement('div');
    row.className = 'cm-prod-row';
    const head = document.createElement('div');
    head.className = 'cm-prod-head';
    const t = document.createElement('div');
    t.className = 'cm-prod-name';
    t.textContent = name + ((data.variants || []).length ? '（含 ' + data.variants.join('、') + '）' : '');
    const cnt = document.createElement('span');
    cnt.className = 'cm-scene-count';
    cnt.textContent = '出现 ' + (data.count || 0) + ' 次';
    head.appendChild(t);
    head.appendChild(cnt);
    row.appendChild(head);
    if ((data.points || []).length) row.appendChild(ulNode(data.points, { variants: true }));
    return row;
  }

  function psychologyCard(p) {
    const card = cardBase('心理学 · 行为金融学手法');
    const uses = (p.psychology || []).filter((x) => x && x.name);
    if (uses.length) {
      const cap = document.createElement('div');
      cap.className = 'cm-muted';
      cap.style.margin = '0 0 8px';
      cap.textContent = '栏目内文章已用到的手法（按出现篇数）：';
      card.appendChild(cap);
      const scroll = document.createElement('div');
      scroll.className = 'cm-scroll';
      const table = document.createElement('table');
      table.className = 'cm-psy-table';
      table.innerHTML = '<thead><tr><th>概念</th><th>篇数</th><th>栏目内文章如何运用</th></tr></thead>';
      const tb = document.createElement('tbody');
      uses.forEach((u) => {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.className = 'psy-name';
        td1.textContent = u.name;
        const td2 = document.createElement('td');
        td2.textContent = String(u.count || 0);
        const td3 = document.createElement('td');
        td3.textContent = u.how || '—';
        tr.appendChild(td1);
        tr.appendChild(td2);
        tr.appendChild(td3);
        tb.appendChild(tr);
      });
      table.appendChild(tb);
      scroll.appendChild(table);
      card.appendChild(scroll);
    }

    const refTitle = document.createElement('div');
    refTitle.className = 'cm-muted';
    refTitle.style.margin = '10px 0 8px';
    refTitle.textContent = uses.length ? '手法库（参考）：' : '尚未从栏目内文章中识别到手法，以下是可参考的手法库：';
    card.appendChild(refTitle);

    const refTable = document.createElement('table');
    refTable.className = 'cm-psy-table';
    refTable.innerHTML = '<thead><tr><th>概念</th><th>适用情境</th><th>投资者偏差</th><th>表达建议</th></tr></thead>';
    const rtb = document.createElement('tbody');
    (state.psychology || []).forEach((x) => {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td class="psy-name">' + esc(x.name) + '</td><td>' + esc(x.scene || '') + '</td><td>' + esc(x.bias || '') + '</td><td>' + esc(x.tactic || '') + '</td>';
      rtb.appendChild(tr);
    });
    refTable.appendChild(rtb);
    const refScroll = document.createElement('div');
    refScroll.className = 'cm-scroll';
    refScroll.appendChild(refTable);
    card.appendChild(refScroll);
    return card;
  }

  /* ---------- 策略本地更新 ---------- */
  function syncOperationButtons() {
    const busy = state.rebuilding || state.upgrading || state.synthesizing;
    const btn = $('#cmRebuildBtn');
    const pbtn = $('#cmProfRebuild');
    const sbtn = $('#cmProfSynthesize');
    if (btn) btn.disabled = busy;
    if (pbtn) {
      pbtn.disabled = busy;
      pbtn.textContent = state.rebuilding ? '正在更新…' : '本地更新策略';
    }
    if (sbtn) {
      sbtn.disabled = busy;
      sbtn.textContent = state.synthesizing ? 'AI 总结中…' : 'AI 重新总结策略';
    }
    root.querySelectorAll('[data-cm-upgrade]').forEach((button) => {
      button.disabled = busy;
      button.textContent = state.upgrading
        ? '正在升级…'
        : '一次性升级 ' + (button.dataset.legacyCount || '0') + ' 篇';
    });
  }

  async function upgradeColumn(columnId) {
    if (!columnId) { toast('请先选择栏目', 'warn'); return; }
    if (state.upgrading) { toast('正在升级旧版文章，请稍候', 'warn'); return; }
    if (state.rebuilding) { toast('正在本地更新策略，请稍候', 'warn'); return; }
    const cfg = requireText();
    if (!cfg) return;
    state.upgrading = true;
    syncOperationButtons();
    let settled = false;
    let failed = false;
    try {
      await postSSE('/api/community/columns/' + encodeURIComponent(columnId) + '/upgrade', {
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        models: [cfg.textModel],
      }, {
        pipeline: (d) => flowStart('旧版文章一次性升级', d.nodes),
        node: (d) => flowNode(d.key, d.status, d.detail),
        'upgrade-progress': (d) => {
          const current = (d.current || 0) + '/' + (d.total || 0);
          if (d.status === 'running') flowLog('[' + current + '] 正在分析：' + (d.title || d.articleId));
          if (d.status === 'done') flowLog('[' + current + '] 已升级：' + (d.title || d.articleId) + (d.model ? ' · ' + d.model : ''));
          if (d.status === 'error') flowLog('[' + current + '] 升级失败：' + (d.title || d.articleId) + ' — ' + (d.message || '未知错误'), 'cm-log-err');
        },
        profile: (d) => {
          if (d && d.profile) {
            state.profileColumnId = columnId;
            if ($('#cmProfColSelect').value !== columnId) $('#cmProfColSelect').value = columnId;
            renderProfile(d.column || state.currentColumn || {}, d.profile);
          }
        },
        done: async (d) => {
          settled = true;
          const result = d || {};
          const upgraded = Number(result.upgraded || 0);
          const failedCount = Number(result.failed || 0);
          const processed = Number(result.processed || 0);
          const unanalyzed = Number(result.unanalyzed || 0);
          const st = result.profileStat || {};
          flowLog('策略统计：文章 ' + (st.articleCount || 0) + ' / 已分析 ' + (st.analyzedCount || 0)
            + ' / 概念 ' + (st.concepts || 0) + ' / 合并 ' + (st.merged || 0));
          if (result.partial || (upgraded > 0 && failedCount > 0)) {
            flowEnd('部分升级完成');
            toast('已升级 ' + upgraded + ' 篇，失败 ' + failedCount + ' 篇；失败文章仍保留旧版分析，可稍后重试', 'warn');
          } else if (failedCount > 0) {
            flowEnd('升级未完成');
            toast('本次 ' + failedCount + ' 篇均未升级，原有分析未被覆盖，请查看流程日志', 'err');
          } else if (result.ok === false) {
            flowEnd('升级未完成');
            toast('升级未完成，请查看流程日志', 'err');
          } else if (!processed) {
            flowEnd('无需升级');
            toast(unanalyzed
              ? '没有旧版文章，未调用模型；另有 ' + unanalyzed + ' 篇未分析文章需在文章库单独分析'
              : '没有需要升级的旧版文章，未调用模型；策略已在本地更新');
          } else {
            flowEnd('升级完成');
            toast(upgraded + ' 篇旧版文章已完成一次性升级，栏目策略已在本地聚合');
          }
          if (unanalyzed) flowLog('另有 ' + unanalyzed + ' 篇未分析文章，本次已跳过，不会误当作旧版文章');
          await refreshAll();
          if (state.profileColumnId) await loadProfile(state.profileColumnId);
        },
        error: (d) => {
          failed = true;
          flowEnd('升级失败');
          flowLog((d && d.message) || '未知错误', 'cm-log-err');
          toast((d && d.message) || '升级失败', 'err');
        },
      });
      if (!settled && !failed) throw new Error('连接已结束，但未收到升级结果');
    } catch (e) {
      if (!failed) {
        flowEnd('升级失败');
        flowLog(e.message, 'cm-log-err');
        toast(e.message, 'err');
      }
    } finally {
      state.upgrading = false;
      syncOperationButtons();
    }
  }

  async function rebuildColumn(columnId) {
    if (!columnId) { toast('请先选择栏目', 'warn'); return; }
    if (state.rebuilding) { toast('正在本地更新策略，请稍候', 'warn'); return; }
    if (state.upgrading) { toast('正在升级旧版文章，请稍候', 'warn'); return; }
    state.rebuilding = true;
    syncOperationButtons();
    try {
      await postSSE('/api/community/columns/' + encodeURIComponent(columnId) + '/rebuild', {}, {
        pipeline: (d) => flowStart('本地更新栏目策略', d.nodes),
        node: (d) => flowNode(d.key, d.status, d.detail),
        profile: (d) => {
          if (d && d.profile) {
            state.profileColumnId = columnId;
            if ($('#cmProfColSelect').value !== columnId) $('#cmProfColSelect').value = columnId;
            renderProfile(d.column || state.currentColumn || {}, d.profile);
          }
        },
        done: async (d) => {
          flowEnd(d && d.ok === false ? '未完成' : '本地更新完成');
          const st = (d && d.profileStat) || {};
          flowLog('策略统计：文章 ' + (st.articleCount || 0) + ' / 已分析 ' + (st.analyzedCount || 0)
            + ' / 概念 ' + (st.concepts || 0) + ' / 合并 ' + (st.merged || 0));
          toast('已仅用现有分析证据在本地更新策略，未调用模型重跑历史文章');
          await refreshAll();
          if (state.profileColumnId) await loadProfile(state.profileColumnId);
        },
        error: (d) => {
          flowEnd('本地更新失败');
          flowLog((d && d.message) || '未知错误', 'cm-log-err');
          toast((d && d.message) || '本地更新失败', 'err');
        },
      });
    } catch (e) {
      flowEnd('本地更新失败');
      toast(e.message, 'err');
    } finally {
      state.rebuilding = false;
      syncOperationButtons();
    }
  }

  function rebuildTarget() {
    const sel = $('#cmProfColSelect');
    if (sel && sel.value) return sel.value;
    if (state.profileColumnId) return state.profileColumnId;
    return state.columns[0] ? state.columns[0].id : '';
  }

  async function synthesizeStrategy(columnId) {
    if (!columnId) { toast('请先选择栏目', 'warn'); return; }
    if (state.synthesizing) { toast('正在由 AI 总结栏目策略，请稍候', 'warn'); return; }
    if (state.rebuilding || state.upgrading) { toast('正在更新策略，请稍候', 'warn'); return; }
    const cfg = requireText();
    if (!cfg) return;
    state.synthesizing = true;
    syncOperationButtons();
    let settled = false;
    let failed = false;
    try {
      await postSSE('/api/community/columns/' + encodeURIComponent(columnId) + '/synthesize', {
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        models: [cfg.textModel],
      }, {
        pipeline: (d) => flowStart('AI 总结栏目策略', d.nodes),
        node: (d) => flowNode(d.key, d.status, d.detail),
        profile: (d) => {
          if (d && d.profile) {
            state.profileColumnId = columnId;
            if ($('#cmProfColSelect').value !== columnId) $('#cmProfColSelect').value = columnId;
            renderProfile(d.column || state.currentColumn || {}, d.profile);
          }
        },
        done: async (d) => {
          settled = true;
          const stat = (d && d.aiStat) || {};
          flowEnd('AI 总结完成');
          const chars = stat.chars ? '，合计 ' + stat.chars + ' 字' : '';
          if (stat.mode === 'delta') {
            flowLog('本次增量更新：只读入 ' + (stat.newCount || 0) + ' 篇新增文章正文' + chars + '，在上一版结论（第 ' + (stat.round || 2) + ' 轮）基础上补充与修正，未重跑历史文章');
            toast('AI 已在上一版结论上完成第 ' + (stat.round || 2) + ' 轮增量更新');
          } else if (stat.mode === 'refresh') {
            flowLog('本次没有新增文章，模型只复核上一版结论（第 ' + (stat.round || 1) + ' 轮），未读入历史正文');
            toast('没有新增文章，AI 只复核了上一版结论');
          } else {
            flowLog('首次全量复盘：模型直接通读 ' + (stat.evaluated || 0) + ' 篇文章完整正文' + chars + '，1 次调用完成');
            toast('AI 已通读全部文章正文并完成首次复盘');
          }
          flowLog('已写回：' + (stat.scenes || 0) + ' 类情境打法 / ' + (stat.gaps || 0) + ' 条缺口 / ' + (stat.actions || 0) + ' 条动作');
          await refreshAll();
          if (state.profileColumnId) await loadProfile(state.profileColumnId);
        },
        error: (dd) => {
          failed = true;
          flowEnd('AI 总结失败');
          flowLog((dd && dd.message) || '未知错误', 'cm-log-err');
          toast((dd && dd.message) || 'AI 总结失败', 'err');
        },
      });
      if (!settled && !failed) throw new Error('连接已结束，但未收到总结结果');
    } catch (e) {
      if (!failed) {
        flowEnd('AI 总结失败');
        flowLog(e.message, 'cm-log-err');
        toast(e.message, 'err');
      }
    } finally {
      state.synthesizing = false;
      syncOperationButtons();
    }
  }

  /* ---------- 上传弹层 ---------- */
  function buildUploadModal() {
    uploadModal = document.createElement('div');
    uploadModal.className = 'cm-modal';
    uploadModal.hidden = true;
    uploadModal.innerHTML = ''
      + '<div class="cm-modal-mask" data-up-close></div>'
      + '<div class="cm-modal-box cm-narrow">'
      + '  <div class="cm-modal-head"><b>上传文章 (docx · 保留样式与图片)</b><button class="cm-modal-x" type="button" data-up-close aria-label="关闭">×</button></div>'
      + '  <div class="cm-modal-body">'
      + '    <div class="cm-up-row"><span>选择栏目</span><select id="cmUpCol"></select></div>'
      + '    <div class="cm-up-row"><span>文章标题（选填，默认取正文首行）</span><input id="cmUpTitle" type="text" placeholder="不填则自动识别"></div>'
      + '    <div class="cm-up-row"><span>选择 .docx 文件</span><input id="cmUpFile" type="file" accept=".docx"></div>'
      + '    <div class="cm-up-file" id="cmUpName"></div>'
      + '  </div>'
      + '  <div class="cm-modal-foot">'
      + '    <button class="cm-btn cm-btn-ghost" type="button" data-up-close>取消</button>'
      + '    <button class="cm-btn cm-btn-primary" type="button" id="cmUpConfirm">开始上传与分析</button>'
      + '  </div>'
      + '</div>';
    document.body.appendChild(uploadModal);
    upColSel = uploadModal.querySelector('#cmUpCol');
    upTitle = uploadModal.querySelector('#cmUpTitle');
    upFile = uploadModal.querySelector('#cmUpFile');
    upName = uploadModal.querySelector('#cmUpName');
    upConfirm = uploadModal.querySelector('#cmUpConfirm');
    uploadModal.querySelectorAll('[data-up-close]').forEach((el) => {
      el.addEventListener('click', () => { uploadModal.hidden = true; });
    });
    upFile.addEventListener('change', () => {
      const f = upFile.files && upFile.files[0];
      upName.textContent = f ? ('已选择：' + f.name) : '';
    });
    upConfirm.addEventListener('click', doUpload);
  }

  function openUpload(columnId) {
    if (!state.columns.length) {
      toast('还没有栏目，先新建一个再上传文章', 'warn');
      goNewColumn();
      return;
    }
    if (!uploadModal) buildUploadModal();
    upColSel.innerHTML = '';
    state.columns.forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      upColSel.appendChild(o);
    });
    if (columnId && state.columns.some((c) => c.id === columnId)) upColSel.value = columnId;
    upTitle.value = '';
    upFile.value = '';
    upName.textContent = '';
    upConfirm.disabled = false;
    uploadModal.hidden = false;
  }

  function readFileBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error('读取文件失败'));
      r.readAsDataURL(file);
    });
  }

  async function doUpload() {
    const file = upFile.files && upFile.files[0];
    if (!file) { toast('请选择 .docx 文件', 'warn'); return; }
    if (!/\.docx$/i.test(file.name)) { toast('目前仅支持 .docx 文件', 'warn'); return; }
    const cfg = requireText();
    if (!cfg) return;
    const columnId = upColSel.value;
    const title = upTitle.value.trim();
    let dataBase64;
    try {
      dataBase64 = await readFileBase64(file);
    } catch (e) {
      toast(e.message, 'err');
      return;
    }
    uploadModal.hidden = true;
    try {
      await postSSE('/api/community/upload', {
        dataBase64,
        filename: file.name,
        columnId,
        title,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        models: [cfg.textModel],
      }, {
        pipeline: (d) => flowStart('AI 文章分析流程', d.nodes),
        node: (d) => flowNode(d.key, d.status, d.detail),
        article: (d) => flowLog('已归档：' + ((d.article && d.article.title) || '')),
        analysis: (d) => flowLog('分析摘要：' + ((d.analysis && d.analysis.summary) || '')),
        done: async (d) => {
          if (d.ok) {
            flowEnd('分析完成');
            toast('文章已上传并仅分析本次新文章，栏目策略已基于现有证据在本地聚合');
          } else {
            flowEnd('未完成');
            if (d.note) toast(d.note, 'warn');
          }
          switchTab('articles');
          if (columnId) $('#cmArtColFilter').value = columnId;
          await refreshAll();
          renderArticles();
          if (columnId) {
            state.profileColumnId = columnId;
            const sel = $('#cmProfColSelect');
            if (sel) sel.value = columnId;
          }
        },
        error: (d) => { flowEnd('失败'); flowLog(d.message, 'cm-log-err'); toast(d.message, 'err'); },
      });
    } catch (e) {
      flowEnd('失败');
      toast(e.message, 'err');
    }
  }

  /* ---------- 知识库：可复用话术库（本地分句 + 剔除时效，AI 抽象模板） ---------- */
  async function loadKnowledge(columnId, opts) {
    const grid = $('#cmKbGrid');
    if (!grid) return;
    renderKbSelect();
    const sel = $('#cmKbCol');
    const id = columnId || (sel && sel.value) || (state.columns[0] && state.columns[0].id) || '';
    const meta = $('#cmKbMeta');
    if (!id) {
      state.knowledge = null;
      grid.innerHTML = '';
      $('#cmKbEmpty').hidden = false;
      if ($('#cmKbAi')) $('#cmKbAi').hidden = true;
      if ($('#cmKbRefHead')) $('#cmKbRefHead').hidden = true;
      if (meta) meta.textContent = '还没有栏目，先在「栏目管理」建一个栏目';
      return;
    }
    if (sel && sel.value !== id) sel.value = id;
    if (meta && (!opts || !opts.quiet)) meta.textContent = '正在本地扫描正文，剔除时效性内容…';
    try {
      const data = await apiGet('/api/community/knowledge?columnId=' + encodeURIComponent(id));
      state.knowledge = data;
      renderKnowledge();
      if (opts && opts.toast) {
        const n = (data.index && Array.isArray(data.index.sentences)) ? data.index.sentences.length : 0;
        const seasonal = Number((data.seasonal && data.seasonal.total) || 0);
        toast('已重新扫描：可复用 ' + n + ' 条，剔除时效性 ' + seasonal + ' 条');
      }
    } catch (e) {
      state.knowledge = null;
      grid.innerHTML = '';
      $('#cmKbEmpty').hidden = false;
      if (meta) meta.textContent = '扫描失败：' + String(e.message || e);
      if (opts && opts.toast) toast('知识库扫描失败：' + String(e.message || e), 'err');
    }
  }

  function renderKnowledgeAi(ai) {
    const box = $('#cmKbAi');
    if (!box) return;
    const groups = (ai && Array.isArray(ai.groups))
      ? ai.groups.filter((g) => g && Array.isArray(g.templates) && g.templates.length)
      : [];
    const cats = (ai && ai.categories)
      ? Object.keys(ai.categories).map((k) => ai.categories[k]).filter((c) => c && (c.templates || []).length)
      : [];
    if (!groups.length && !cats.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const m = ai.meta || {};
    const headMeta = [
      (Number(m.templateCount) || 0) + ' 条模板',
      groups.length ? groups.length + ' 个组合' : '',
      (Number(m.analyzedCount) || 0) + ' 篇正文',
      m.mode === 'incremental' ? '增量补充 +' + (Number(m.addedTemplateCount) || 0) + ' 条'
        : (m.mode === 'full' ? '首次全量抽象' : ''),
      m.model || '',
      m.generatedAt || '',
    ].filter(Boolean).join(' · ');

    const tplHtml = (list) => (list || []).map((t) => {
      const bits = [];
      if (t.usage) bits.push('<p class="cm-kb-ai-use"><span>用途</span>' + esc(t.usage) + '</p>');
      if (t.taboo) bits.push('<p class="cm-kb-ai-taboo"><span>禁忌</span>' + esc(t.taboo) + '</p>');
      return '<div class="cm-kb-ai-tpl">'
        + '<p class="cm-kb-ai-pattern" data-kb-copy="' + esc(t.pattern) + '" title="点击复制模板">' + esc(t.pattern) + '</p>'
        + bits.join('') + '</div>';
    }).join('');

    const KB_AI_PAGE_SIZE = 6;
    const pagerHtml = (total, unit) => {
      const pages = Math.max(1, Math.ceil(total / KB_AI_PAGE_SIZE));
      const pg = Math.min(Math.max(1, Number(state.kbAiPage) || 1), pages);
      state.kbAiPage = pg;
      if (pages <= 1) return '';
      const nums = [];
      for (let i = 1; i <= pages; i++) {
        if (pages <= 9 || i === 1 || i === pages || Math.abs(i - pg) <= 1) nums.push(i);
        else if (nums[nums.length - 1] !== '…') nums.push('…');
      }
      const btns = nums.map((n) => (n === '…'
        ? '<span class="cm-kb-ai-pgdot">…</span>'
        : '<button type="button" class="cm-kb-ai-pg' + (n === pg ? ' is-on' : '')
          + '" data-kb-ai-page="' + n + '">' + n + '</button>')).join('');
      return '<div class="cm-kb-ai-pager">'
        + '<div class="cm-kb-ai-pgbtns">'
        + '<button type="button" class="cm-kb-ai-pg is-nav" data-kb-ai-page="prev"'
        + (pg <= 1 ? ' disabled' : '') + '>‹ 上一页</button>'
        + btns
        + '<button type="button" class="cm-kb-ai-pg is-nav" data-kb-ai-page="next"'
        + (pg >= pages ? ' disabled' : '') + '>下一页 ›</button>'
        + '</div>'
        + '<span class="cm-kb-ai-pginfo">第 ' + pg + ' / ' + pages + ' 页 · 共 ' + total + ' ' + unit + '</span>'
        + '</div>';
    };
    const pageOf = (list) => {
      const pages = Math.max(1, Math.ceil(list.length / KB_AI_PAGE_SIZE));
      const pg = Math.min(Math.max(1, Number(state.kbAiPage) || 1), pages);
      state.kbAiPage = pg;
      return list.slice((pg - 1) * KB_AI_PAGE_SIZE, pg * KB_AI_PAGE_SIZE);
    };

    let bodyHtml = '';
    let tabHtml = '';
    if (groups.length) {
      const order = ['index', 'fund', 'knowledge', 'general'];
      const bySubj = {};
      groups.forEach((g) => {
        const k = order.indexOf(g.subject) >= 0 ? g.subject : 'general';
        (bySubj[k] = bySubj[k] || []).push(g);
      });
      const subjKeys = order.filter((k) => bySubj[k]);
      const sk = subjKeys.indexOf(state.kbAiSubject) >= 0 ? state.kbAiSubject : subjKeys[0];
      state.kbAiSubject = sk;

      const subjTabs = subjKeys.map((k) => {
        const list = bySubj[k];
        const n = list.reduce((t, g) => t + g.templates.length, 0);
        return '<button type="button" class="cm-kb-chip' + (k === sk ? ' is-on' : '')
          + '" data-kb-ai-subj="' + esc(k) + '">' + esc(list[0].subjectLabel || k) + '<em>' + n + '</em></button>';
      }).join('');

      const curList = bySubj[sk];
      const sceneMap = new Map();
      curList.forEach((g) => {
        const key = g.scene || 'other';
        const cur = sceneMap.get(key) || { key, label: g.sceneLabel || '', groups: [], count: 0 };
        cur.groups.push(g);
        cur.count += g.templates.length;
        sceneMap.set(key, cur);
      });
      const sceneKeys = Array.from(sceneMap.keys());
      const ck = (state.kbAiScene === 'all' || sceneMap.has(state.kbAiScene)) ? state.kbAiScene : 'all';
      state.kbAiScene = ck;

      const totalN = curList.reduce((t, g) => t + g.templates.length, 0);
      let sceneTabs = '';
      if (sceneKeys.length > 1) {
        sceneTabs = '<button type="button" class="cm-kb-chip' + (ck === 'all' ? ' is-on' : '')
          + '" data-kb-ai-scene="all">全部场景<em>' + totalN + '</em></button>'
          + sceneKeys.map((k) => {
            const it = sceneMap.get(k);
            return '<button type="button" class="cm-kb-chip' + (ck === k ? ' is-on' : '')
              + '" data-kb-ai-scene="' + esc(k) + '">' + esc(it.label || k) + '<em>' + it.count + '</em></button>';
          }).join('');
      }

      const shown = ck === 'all' ? curList : (sceneMap.get(ck) || { groups: [] }).groups;
      const groupsHtml = pageOf(shown).map((g) => {
        const head = [ck === 'all' ? (g.sceneLabel || '') : '', g.categoryLabel || ''].filter(Boolean).join(' · ');
        return '<div class="cm-kb-ai-group">'
          + (head ? '<p class="cm-kb-ai-grouphead">' + esc(head) + '</p>' : '')
          + '<div class="cm-kb-ai-tpls">' + tplHtml(g.templates) + '</div></div>';
      }).join('');

      tabHtml = '<div class="cm-kb-ai-tabrow"><span class="cm-kb-ai-tablab">内容轴</span>'
        + '<div class="cm-kb-tabs">' + subjTabs + '</div></div>'
        + (sceneTabs ? '<div class="cm-kb-ai-tabrow"><span class="cm-kb-ai-tablab">适用场景</span>'
          + '<div class="cm-kb-tabs">' + sceneTabs + '</div></div>' : '');
      bodyHtml = '<div class="cm-kb-ai-panel"><div class="cm-kb-ai-catbody">' + groupsHtml + '</div></div>'
        + pagerHtml(shown.length, '组');
    } else {
      bodyHtml = '<div class="cm-kb-ai-panel"><div class="cm-kb-ai-panelinner">'
        + pageOf(cats).map((c) => '<article class="cm-kb-ai-cat">'
          + '<h4>' + esc(c.label) + '<em>' + (c.templates || []).length + '</em>'
          + '<small>' + esc(c.hint || '') + '</small></h4>'
          + '<div class="cm-kb-ai-catbody">' + tplHtml(c.templates) + '</div></article>').join('')
        + '</div></div>'
        + pagerHtml(cats.length, '类');
    }

    const st = ai.style || {};
    const stRows = [['语气', st.tone], ['节奏', st.rhythm], ['密度', st.density], ['人称', st.person]]
      .filter((x) => x[1])
      .map((x) => '<div class="cm-kb-ai-st"><span>' + x[0] + '</span>' + esc(x[1]) + '</div>').join('');
    const doNot = (ai.doNot || []).map((x) => '<li>' + esc(x) + '</li>').join('');

    box.innerHTML = '<div class="cm-kb-ai-head"><b>AI 抽象的话术模板</b><span>' + esc(headMeta) + '</span></div>'
      + (ai.headline ? '<p class="cm-kb-ai-sum">' + esc(ai.headline) + '</p>' : '')
      + tabHtml
      + bodyHtml
      + (stRows ? '<div class="cm-kb-ai-style">' + stRows + '</div>' : '')
      + (doNot ? '<div class="cm-kb-ai-donot"><b>写作禁区</b><ul>' + doNot + '</ul></div>' : '')
      + '<p class="cm-kb-ai-note">模板里的 ＿＿ 是占位符，写新文章时换成本次素材即可；模板按内容轴与适用场景分组、每页 6 组，用页码翻页查看，本身不含任何历史数字、日期与行情表现。</p>';
    box.hidden = false;
  }

  async function runKnowledgeAi() {
    const colSel = $('#cmKbCol');
    const id = (colSel && colSel.value) || '';
    if (!id) { toast('请先选择栏目', 'warn'); return; }
    if (state.kbSummarizing) { toast('正在由 AI 总结可复用话术，请稍候', 'warn'); return; }
    const cfg = requireText();
    if (!cfg) return;
    state.kbSummarizing = true;
    const btn = $('#cmKbAiRun');
    if (btn) btn.disabled = true;
    let settled = false;
    let failed = false;
    try {
      await postSSE('/api/community/knowledge/summarize', {
        columnId: id,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        models: [cfg.textModel],
      }, {
        pipeline: (d) => flowStart('AI 总结可复用话术', d.nodes),
        node: (d) => flowNode(d.key, d.status, d.detail),
        done: (d) => {
          settled = true;
          const ai = (d && d.ai) || null;
          if (d && d.skipped) {
            flowEnd('无新增文章，已跳过模型');
            flowLog('话术库没有新文章需要补充，本次不调用模型（0 tokens）；当前保留 '
              + ((ai && ai.meta && Number(ai.meta.templateCount)) || 0) + ' 条模板');
            toast('没有新文章，已跳过 AI 调用');
            return;
          }
          flowEnd('AI 总结完成');
          if (!ai) return;
          if (state.knowledge) state.knowledge.ai = ai;
          renderKnowledgeAi(ai);
          const s = (state.knowledge && state.knowledge.index && state.knowledge.index.sentences) || [];
          const refHead = $('#cmKbRefHead');
          if (refHead) refHead.hidden = !s.length;
          const n = (ai.meta && Number(ai.meta.templateCount)) || 0;
          const gCount = Array.isArray(ai.groups) ? ai.groups.length : 0;
          if ((d && d.mode) === 'incremental') {
            const add = (ai.meta && Number(ai.meta.addedTemplateCount)) || 0;
            const prev = (ai.meta && Number(ai.meta.prevTemplateCount)) || 0;
            flowLog('增量补充：新增 ' + ((d && d.newArticleCount) || 0) + ' 篇文章带来 '
              + add + ' 条新模板，累计 ' + n + ' 条（上一版 ' + prev + ' 条）');
            toast(add ? '已增量补充 ' + add + ' 条模板，累计 ' + n + ' 条' : '新增文章没有带来新模板，已沿用上一版 ' + n + ' 条');
            return;
          }
          flowLog('已抽出 ' + n + ' 条带 ＿＿ 的话术模板，覆盖 '
            + (gCount ? gCount + ' 个「内容轴 × 场景 × 功能」组合' : Object.keys(ai.categories || {}).length + ' 类表达功能'));
          toast('AI 已抽象出 ' + n + ' 条可复用话术模板');
        },
        error: (dd) => {
          failed = true;
          flowEnd('AI 总结失败');
          flowLog((dd && dd.message) || '未知错误', 'cm-log-err');
          toast((dd && dd.message) || 'AI 总结失败', 'err');
        },
      });
      if (!settled && !failed) throw new Error('连接已结束，但未收到总结结果');
    } catch (e) {
      if (!failed) {
        flowEnd('AI 总结失败');
        flowLog(e.message, 'cm-log-err');
        toast(e.message, 'err');
      }
    } finally {
      state.kbSummarizing = false;
      if (btn) btn.disabled = false;
    }
  }

  function renderKnowledge() {
    const grid = $('#cmKbGrid');
    const meta = $('#cmKbMeta');
    const empty = $('#cmKbEmpty');
    const tabs = $('#cmKbTabs');
    const subjTabs = $('#cmKbSubjTabs');
    const sceneTabs = $('#cmKbSceneTabs');
    const subjRow = $('#cmKbSubjTabs') ? $('#cmKbSubjTabs').parentNode : null;
    const sceneRow = $('#cmKbSceneTabs') ? $('#cmKbSceneTabs').parentNode : null;
    const tools = $('.cm-kb-tools');
    const refHead = $('#cmKbRefHead');
    if (!grid) return;
    const data = state.knowledge;
    if (!data || !data.index) {
      grid.innerHTML = '';
      if (tabs) tabs.innerHTML = '';
      if (subjTabs) subjTabs.innerHTML = '';
      if (sceneTabs) sceneTabs.innerHTML = '';
      if (subjRow) subjRow.hidden = true;
      if (sceneRow) sceneRow.hidden = true;
      if (tools) tools.hidden = true;
      if (empty) empty.hidden = false;
      renderKnowledgeAi(null);
      if (refHead) refHead.hidden = true;
      return;
    }
    const idx = data.index;
    const analyzed = Number(idx.analyzedCount || 0);
    const total = Number(idx.articleCount || 0);
    const newCount = Number(idx.newCount || 0);
    const cachedCount = Number(idx.cachedCount || 0);
    const sentences = Array.isArray(idx.sentences) ? idx.sentences : [];
    const cats = data.categories || [];
    const subjDefs = data.subjects || [];
    const seasonal = Number((data.seasonal && data.seasonal.total) || 0);
    const subjTotals = idx.subjectTotals || data.subjectTotals || {};
    const sceneTotals = idx.sceneTotals || data.sceneTotals || {};

    if (meta) {
      const subjBits = ['index', 'fund', 'knowledge']
        .filter((k) => Number(subjTotals[k]) > 0)
        .map((k) => {
          const def = subjDefs.find((x) => x.key === k);
          return (def ? def.label : k) + ' ' + Number(subjTotals[k]);
        });
      meta.textContent = (data.column && data.column.name ? data.column.name + '：' : '')
        + '已解析 ' + analyzed + ' 篇正文（共 ' + total + ' 篇）· 可直接复用 ' + sentences.length + ' 条'
        + (subjBits.length ? '（' + subjBits.join(' / ') + '）' : '')
        + (seasonal ? ' · 已剔除当期事实句 ' + seasonal + ' 条（写死数字 / 时点 / 事件 / 特定公司）' : '')
        + (newCount || cachedCount
          ? ' · 本次增量：新解析 ' + newCount + ' 篇 / 命中缓存 ' + cachedCount + ' 篇'
          : '');
    }
    renderKnowledgeAi(data.ai);
    if (empty) empty.hidden = analyzed > 0;
    if (refHead) refHead.hidden = !(sentences.length && data.ai);

    if (!sentences.length) {
      grid.innerHTML = '';
      if (tabs) tabs.innerHTML = '';
      if (subjTabs) subjTabs.innerHTML = '';
      if (sceneTabs) sceneTabs.innerHTML = '';
      if (subjRow) subjRow.hidden = true;
      if (sceneRow) sceneRow.hidden = true;
      if (tools) tools.hidden = true;
      if (analyzed > 0) {
        grid.innerHTML = '<p class="cm-kb-none">这个栏目的句子基本都写死了当期事实（含具体数字、时点、当期事件或特定公司），'
          + '本地已剔除 ' + seasonal + ' 条，没有留下可直接复用的原句。'
          + '点右上角「AI 总结可复用话术」，模型会从这些句子里抽出可复用的句式骨架。</p>';
      }
      return;
    }

    if (tools) tools.hidden = false;

    if (tabs) {
      const counts = {};
      sentences.forEach((s) => { counts[s.category] = (counts[s.category] || 0) + 1; });
      const chips = [{ key: 'all', label: '全部', n: sentences.length }]
        .concat(cats.map((c) => ({ key: c.key, label: c.label, n: counts[c.key] || 0 })));
      tabs.innerHTML = chips.map((c) => {
        const on = state.kbCat === c.key ? ' is-on' : '';
        const off = !c.n && c.key !== 'all' ? ' is-off' : '';
        return '<button class="cm-kb-chip' + on + off + '" type="button" data-kb-cat="' + esc(c.key) + '">'
          + esc(c.label) + '<em>' + c.n + '</em></button>';
      }).join('');
    }

    if (subjTabs) {
      const chips = [{ key: 'all', label: '全部', n: sentences.length }]
        .concat(subjDefs.map((s) => ({ key: s.key, label: s.label, n: Number(subjTotals[s.key]) || 0 })));
      subjTabs.innerHTML = chips.map((c) => {
        const on = state.kbSubjectKey === c.key ? ' is-on' : '';
        const off = !c.n && c.key !== 'all' ? ' is-off' : '';
        return '<button class="cm-kb-chip' + on + off + '" type="button" data-kb-subj="' + esc(c.key) + '">'
          + esc(c.label) + '<em>' + c.n + '</em></button>';
      }).join('');
      if (subjRow) subjRow.hidden = false;
    }

    if (sceneTabs) {
      const sceneLabelOf = (k) => {
        const sc = (state.scenes || []).find((x) => x.key === k);
        return sc ? sc.label : k;
      };
      const keys = Object.keys(sceneTotals).filter((k) => Number(sceneTotals[k]) > 0);
      const chips = [{ key: 'all', label: '全部', n: sentences.length }]
        .concat(keys.map((k) => ({ key: k, label: sceneLabelOf(k), n: Number(sceneTotals[k]) || 0 })));
      sceneTabs.innerHTML = chips.map((c) => {
        const on = state.kbSceneKey === c.key ? ' is-on' : '';
        return '<button class="cm-kb-chip' + on + '" type="button" data-kb-scene="' + esc(c.key) + '">'
          + esc(c.label) + '<em>' + c.n + '</em></button>';
      }).join('');
      if (sceneRow) sceneRow.hidden = chips.length <= 1;
    }

    const q = String(state.kbQuery || '').trim().toLowerCase();
    let rows = sentences;
    if (state.kbCat !== 'all') rows = rows.filter((s) => s.category === state.kbCat);
    if (state.kbSubjectKey !== 'all') rows = rows.filter((s) => (s.subject || 'general') === state.kbSubjectKey);
    if (state.kbSceneKey !== 'all') rows = rows.filter((s) => (s.scenes || []).indexOf(state.kbSceneKey) >= 0);
    if (q) {
      rows = rows.filter((s) => String(s.text || '').toLowerCase().indexOf(q) >= 0
        || String(s.label || '').toLowerCase().indexOf(q) >= 0
        || String(s.source || '').toLowerCase().indexOf(q) >= 0);
    } else if (state.kbCat === 'all' && state.kbSubjectKey === 'all' && state.kbSceneKey === 'all') {
      rows = rows.slice().sort((a, b) => (Number(b.count) - Number(a.count)) || 0);
    }

    if (!rows.length) {
      grid.innerHTML = '<p class="cm-kb-none">'
        + (sentences.length ? '当前筛选条件下没有句子，换个分类或关键词试试' : '这个栏目还没有可摘句的正文')
        + '</p>';
      return;
    }
    const sceneLabelOf = (k) => {
      const sc = (state.scenes || []).find((x) => x.key === k);
      return sc ? sc.label : k;
    };
    const LIMIT = 120;
    const html = rows.slice(0, LIMIT).map((s) => {
      const info = [s.source ? '《' + s.source + '》' : '', s.position || '', Number(s.count) > 1 ? '复用 ' + s.count + ' 次' : '']
        .filter(Boolean).join(' · ');
      const subjKey = s.subject || 'general';
      const subjHtml = '<span class="cm-kb-subj-tag is-' + esc(subjKey) + '">'
        + esc(s.subjectLabel || subjKey) + '</span>';
      const sceneHtml = (s.scenes || []).slice(0, 2)
        .map((k) => '<span class="cm-kb-scene-tag">' + esc(sceneLabelOf(k)) + '</span>').join('');
      return '<div class="cm-kb-row">'
        + '<p class="cm-kb-sent">' + esc(s.text) + '</p>'
        + '<div class="cm-kb-from"><span class="cm-kb-tag">' + esc(s.label || '') + '</span>'
        + subjHtml + sceneHtml
        + '<span>' + esc(info) + '</span></div>'
        + '</div>';
    }).join('');
    grid.innerHTML = html
      + (rows.length > LIMIT
        ? '<p class="cm-kb-none">另有 ' + (rows.length - LIMIT) + ' 条未展示，用搜索或分类筛选继续查看</p>'
        : '');
  }

  function renderGenRefs(kb) {
    const el = $('#cmGenRefs');
    if (!el) return;
    if (!kb) {
      el.textContent = '';
      el.title = '';
      return;
    }
    if (Number(kb.templates) > 0) {
      el.textContent = '本次借用 ' + Number(kb.templates) + ' 条可复用话术模板';
      el.title = '模板来自知识库的 AI 总结：只提供句式与表达套路，具体数字、日期与行情由本次素材填充';
      return;
    }
    if (!kb.count) {
      el.textContent = '';
      el.title = '';
      return;
    }
    el.textContent = '本次借用 ' + kb.count + ' 条历史素材（该栏目还没做 AI 总结）';
    el.title = (kb.flat || []).map((x) => '· ' + x.label + '：' + x.text).join('\n');
  }

  function renderKbSelect() {
    const sel = $('#cmKbCol');
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = '';
    if (!state.columns.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '暂无栏目';
      sel.appendChild(o);
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    state.columns.forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      sel.appendChild(o);
    });
    if (state.columns.some((c) => c.id === prev)) sel.value = prev;
    else if (state.columns.length) sel.value = state.columns[0].id;
  }

  function renderGenSelectors() {
    const col = $('#cmGenCol');
    const prev = col.value;
    col.innerHTML = '';
    state.columns.forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      col.appendChild(o);
    });
    if (state.columns.some((c) => c.id === prev)) col.value = prev;

    const scene = $('#cmGenScene');
    const prevS = scene.value;
    scene.innerHTML = '<option value="">不指定</option>';
    state.scenes.forEach((s) => {
      const o = document.createElement('option');
      o.value = s.key;
      o.textContent = s.label;
      scene.appendChild(o);
    });
    if (prevS) scene.value = prevS;
  }

  function genRatioPreset(scene) {
    const key = scene || 'other';
    const list = Array.isArray(state.ratioPresets) ? state.ratioPresets : [];
    return list.find((r) => r && r.key === key) || list.find((r) => r && r.key === 'other') || null;
  }

  function syncGenRatioSum() {
    const sum = $('#cmGenRatioSum');
    if (!sum) return;
    const dims = Array.isArray(state.ratioDims) ? state.ratioDims : [];
    const ratio = state.genRatio || {};
    const total = dims.reduce((n, d) => n + (Number(ratio[d.key]) || 0), 0);
    sum.textContent = total === 100 ? '合计 100%' : '合计 ' + total + '%（按比例归一）';
    sum.classList.toggle('is-off', total !== 100);
  }

  function renderGenRatio(force) {
    const wrap = $('#cmGenRatio');
    if (!wrap) return;
    const dims = Array.isArray(state.ratioDims) ? state.ratioDims : [];
    const preset = genRatioPreset($('#cmGenScene').value);
    const hint = $('#cmGenRatioHint');
    const reset = $('#cmGenRatioReset');
    if (force) {
      state.genRatioSource = '';
      state.genRatioJudge = null;
    }
    if (!dims.length) {
      wrap.innerHTML = '';
      wrap.hidden = true;
      if (reset) reset.hidden = true;
      if (hint) hint.textContent = '该栏目还没有篇幅分布数据，生成时按默认经验值参考';
      syncGenRatioSum();
      syncGenRatioMode();
      return;
    }
    wrap.hidden = false;
    if (!state.genRatio || force) {
      state.genRatio = {};
      dims.forEach((d) => {
        state.genRatio[d.key] = preset ? (Number(preset[d.key]) || 0) : 25;
      });
      state.genRatioDirty = false;
    }
    wrap.innerHTML = '';
    dims.forEach((d) => {
      const row = document.createElement('div');
      row.className = 'cm-gen-ratio-row';
      const name = document.createElement('span');
      name.textContent = d.label;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.step = '5';
      input.value = String(Number(state.genRatio[d.key]) || 0);
      const numBox = document.createElement('input');
      numBox.type = 'number';
      numBox.className = 'ps-num';
      numBox.min = '0';
      numBox.max = '100';
      numBox.step = '1';
      numBox.value = String(Number(state.genRatio[d.key]) || 0);
      numBox.title = '可直接输入数字';
      const pct = document.createElement('b');
      pct.textContent = (Number(state.genRatio[d.key]) || 0) + '%';
      const paint = (v, fromBox) => {
        const n = Math.max(0, Math.min(100, Math.round(Number(v)) || 0));
        input.value = String(n);
        if (!fromBox) numBox.value = String(n);
        state.genRatio[d.key] = n;
        state.genRatioDirty = true;
        state.genRatioSource = '';
        state.genRatioJudge = null;
        pct.textContent = n + '%';
        syncGenRatioSum();
        syncGenRatioMode();
        if (reset) reset.hidden = false;
      };
      input.addEventListener('input', () => paint(input.value, false));
      numBox.addEventListener('input', () => {
        const raw = String(numBox.value == null ? '' : numBox.value).trim();
        if (!raw) return;
        paint(raw, true);
      });
      numBox.addEventListener('change', () => { numBox.value = String(state.genRatio[d.key] || 0); });
      row.appendChild(name);
      row.appendChild(input);
      row.appendChild(numBox);
      row.appendChild(pct);
      wrap.appendChild(row);
    });
    if (reset) reset.hidden = !state.genRatioDirty;
    if (hint) {
      if (state.genRatioSource === 'ai' && state.genRatioJudge) {
        const j = state.genRatioJudge;
        hint.textContent = 'AI 按本次素材判断：建议情境「' + (j.label || '') + '」'
          + (j.rationale ? '｜' + j.rationale : '') + '，仍可手动微调';
      } else {
        hint.textContent = preset
          ? (preset.source === 'history'
            ? '按该情境历史实测分布预填（样本 ' + Number(preset.sample || 0) + ' 条），只作参考，可临时改'
            : '该情境历史样本不足，按预设经验分布预填，只作参考，可临时改')
          : '按默认经验分布预填，只作参考，可临时改';
      }
    }
    syncGenRatioSum();
    syncGenRatioMode();
  }

  function syncGenRatioMode() {
    const manual = $('#cmGenRatioManual');
    const ai = $('#cmGenRatioAi');
    const on = state.genRatioSource === 'ai';
    if (manual) manual.classList.toggle('is-active', !on);
    if (ai) ai.classList.toggle('is-active', on);
  }

  async function judgeRatio(payload) {
    const p = payload || {};
    const cfg = requireText();
    if (!cfg) return null;
    const data = await apiJson('/api/community/ratio/judge', 'POST', {
      columnId: p.columnId,
      scene: p.scene || '',
      material: p.material || '',
      requirement: p.requirement || '',
      product: p.product || '',
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      models: [cfg.textModel],
    });
    return Object.assign({ model: data.model }, data.judged || {});
  }

  async function judgeGenRatio() {
    if (state.ratioJudging) return;
    const colSel = $('#cmGenCol');
    const columnId = colSel ? colSel.value : '';
    if (!columnId) { toast('请先选择栏目', 'warn'); return; }
    const material = $('#cmGenMaterial') ? $('#cmGenMaterial').value.trim() : '';
    if (!material) { toast('先把这次要用的素材填进去，AI 才有依据判断情境与篇幅分布', 'warn'); return; }
    const btn = $('#cmGenRatioAi');
    state.ratioJudging = true;
    if (btn) { btn.disabled = true; btn.textContent = 'AI 判断中…'; }
    try {
      const res = await judgeRatio({
        columnId,
        scene: '',
        material,
        requirement: $('#cmGenRequirement') ? $('#cmGenRequirement').value.trim() : '',
        product: $('#cmGenProduct') ? $('#cmGenProduct').value.trim() : '',
      });
      if (!res) return;
      const sceneSel = $('#cmGenScene');
      if (sceneSel && res.scene && Array.prototype.some.call(sceneSel.options, (o) => o.value === res.scene)) {
        sceneSel.value = res.scene;
      }
      const dims = Array.isArray(state.ratioDims) ? state.ratioDims : [];
      state.genRatio = {};
      dims.forEach((d) => { state.genRatio[d.key] = Number(res[d.key]) || 0; });
      state.genRatioDirty = true;
      state.genRatioSource = 'ai';
      state.genRatioJudge = res;
      renderGenRatio();
      toast('AI 判断：这波走「' + (res.label || '') + '」，篇幅分布已回填，可继续手拖');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      state.ratioJudging = false;
      if (btn) { btn.disabled = false; btn.textContent = '让 AI 按素材判断'; }
      syncGenRatioMode();
    }
  }

  async function fetchRatioPresets(columnId) {
    if (!columnId) { state.genRatio = null; renderGenRatio(true); return; }
    try {
      const data = await apiGet('/api/community/columns/' + encodeURIComponent(columnId) + '/profile');
      state.ratioDims = data.ratioDims || [];
      state.ratioPresets = data.ratioPresets || [];
    } catch (e) {
      state.ratioDims = state.ratioDims || [];
      state.ratioPresets = state.ratioPresets || [];
    }
    state.genRatio = null;
    renderGenRatio(true);
  }

  function renderGenOutline(outline, revised) {
    const box = $('#cmGenOutline');
    if (!box) return;
    box.innerHTML = '';
    if (!outline || (!outline.blocks || !outline.blocks.length) && !outline.keyPoint) {
      box.hidden = true;
      return;
    }
    const blocks = Array.isArray(outline.blocks) ? outline.blocks : [];
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'cm-gen-outline-head';
    head.setAttribute('aria-expanded', 'false');
    head.innerHTML = '<span class="cm-gen-outline-title">动笔前先定了大纲：' + blocks.length + ' 块'
      + (outline.keyPoint ? ' · ' + esc(outline.keyPoint) : '')
      + '</span><span class="cm-gen-outline-caret">展开</span>';
    const bodyEl = document.createElement('div');
    bodyEl.className = 'cm-gen-outline-body';
    bodyEl.hidden = true;
    const lines = [];
    if (outline.title) lines.push('<div class="cm-gen-outline-row"><b>拟用标题</b>' + esc(outline.title) + '</div>');
    if (outline.keyPoint) lines.push('<div class="cm-gen-outline-row"><b>核心结论</b>' + esc(outline.keyPoint) + '</div>');
    if (outline.opening) lines.push('<div class="cm-gen-outline-row"><b>开场</b>' + esc(outline.opening) + '</div>');
    blocks.forEach((b, i) => {
      const bits = [esc(b.point || '')];
      if (b.role) bits.push('<i>作用：' + esc(b.role) + '</i>');
      if (b.how) bits.push('<i>怎么讲：' + esc(b.how) + '</i>');
      if (b.quote) bits.push('<em>引「' + esc(b.quote) + '」</em>');
      lines.push('<div class="cm-gen-outline-row cm-gen-outline-blk"><b>' + (i + 1) + '</b>' + bits.join('｜') + '</div>');
    });
    if (outline.ending) lines.push('<div class="cm-gen-outline-row"><b>收尾</b>' + esc(outline.ending) + '</div>');
    if (revised) lines.push('<div class="cm-gen-outline-row cm-gen-outline-rev">成稿后已按同栏目范文重说了一遍（事实与顺序未动，只调了口气和节奏）</div>');
    bodyEl.innerHTML = lines.join('');
    head.addEventListener('click', () => {
      const open = bodyEl.hidden;
      bodyEl.hidden = !open;
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      head.querySelector('.cm-gen-outline-caret').textContent = open ? '收起' : '展开';
    });
    box.appendChild(head);
    box.appendChild(bodyEl);
    box.hidden = false;
  }

  function renderGenIssues(issues, model) {
    const out = $('#cmGenOutput').parentElement;
    const old = out.querySelector('.cm-gen-issues');
    if (old) old.remove();
    const box = document.createElement('div');
    if (issues && issues.length) {
      box.className = 'cm-gen-issues warn';
      box.textContent = '合规自查提示：' + issues.join('；');
    } else {
      box.className = 'cm-gen-issues ok';
      box.textContent = '合规自查：未发现明显问题' + (model ? '（模型 ' + model + '）' : '');
    }
    out.appendChild(box);
  }

  async function runGenerate() {
    const colId = $('#cmGenCol').value;
    if (!colId) { toast('请先选择栏目', 'warn'); return; }
    const cfg = requireText();
    if (!cfg) return;
    $('#cmGenBtn').disabled = true;
    $('#cmGenOutput').textContent = '正在写正文…';
    renderGenOutline(null);
    renderGenRefs(null);
    const old = $('#cmGenOutput').parentElement.querySelector('.cm-gen-issues');
    if (old) old.remove();
    const scoreBox = $('#cmGenScore');
    if (scoreBox) { scoreBox.innerHTML = ''; scoreBox.hidden = true; }
    try {
      await postSSE('/api/community/generate', {
        columnId: colId,
        scene: $('#cmGenScene').value,
        product: $('#cmGenProduct').value.trim(),
        material: $('#cmGenMaterial').value.trim(),
        requirement: $('#cmGenRequirement').value.trim(),
        ratio: state.genRatio || undefined,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        models: [cfg.textModel],
      }, {
        pipeline: (d) => flowStart('AI 生成流程', d.nodes),
        node: (d) => flowNode(d.key, d.status, d.detail, d.payload),
        done: (d) => {
          flowEnd(d.ok ? '生成完成' : '未完成');
          if (d.text) $('#cmGenOutput').textContent = d.text;
          renderGenOutline(d.outline, d.revised);
          renderGenIssues(d.issues, d.model);
          renderGenRefs(d.knowledge);
          const sb = $('#cmGenScore');
          if (sb) {
            if (d.score) {
              sb.innerHTML = '';
              sb.appendChild(scoreCardNode(d.score, {}));
              sb.hidden = false;
            } else {
              sb.innerHTML = '';
              sb.hidden = true;
            }
          }
        },
        error: (d) => {
          flowEnd('生成失败');
          flowLog(d.message, 'cm-log-err');
          $('#cmGenOutput').textContent = '生成失败：' + d.message;
          toast(d.message, 'err');
        },
      });
    } catch (e) {
      flowEnd('生成失败');
      $('#cmGenOutput').textContent = '生成失败：' + e.message;
      toast(e.message, 'err');
    } finally {
      $('#cmGenBtn').disabled = false;
    }
  }

  async function copyGen() {
    const text = ($('#cmGenOutput').textContent || '').trim();
    if (!text || text === '生成的正文会出现在这里。' || text === '正在生成…') {
      toast('还没有可复制的内容', 'warn');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
    } catch (_) {
      toast('复制失败，请手动选择文本', 'warn');
    }
  }

  /* ---------- 文章打分 ---------- */
  const RATIO_LABEL = { data: '数据佐证', empathy: '情绪安放', reason: '归因解释', action: '行动指引' };

  function scoreTone(total) {
    const t = Number(total) || 0;
    if (t >= 85) return 'ok';
    if (t >= 70) return 'mid';
    if (t >= 55) return 'warn';
    return 'bad';
  }

  function scoreCardNode(score, opts) {
    const o = opts || {};
    const s = score || {};
    const tone = s.tone || scoreTone(s.total);
    const card = document.createElement('div');
    card.className = 'cm-score-card' + (o.compact ? ' compact' : '');

    const head = document.createElement('div');
    head.className = 'cm-score-head';
    head.innerHTML = '<div class="cm-score-total tone-' + esc(tone) + '"><b>' + esc(s.total == null ? '—' : s.total) + '</b><span>分</span></div>'
      + '<div class="cm-score-verdict"><span class="cm-score-grade tone-' + esc(tone) + '">' + esc(s.grade || '未评级') + '</span>'
      + '<p>' + esc(s.verdict || s.gradeNote || '') + '</p></div>';
    card.appendChild(head);

    const dims = Array.isArray(s.dims) ? s.dims : [];
    if (dims.length) {
      const grid = document.createElement('div');
      grid.className = 'cm-score-dims';
      dims.forEach((d) => {
        const w = Number(d.weight) || 1;
        const got = Number(d.score) || 0;
        const pct = Math.max(0, Math.min(100, Math.round((got / w) * 100)));
        const dtone = pct >= 85 ? 'ok' : pct >= 70 ? 'mid' : pct >= 55 ? 'warn' : 'bad';
        const item = document.createElement('div');
        item.className = 'cm-score-dim';
        item.innerHTML = '<div class="cm-score-dim-top"><span>' + esc(d.label || d.key) + '</span><b>' + got + ' / ' + w + '</b></div>'
          + '<div class="cm-score-bar"><i class="tone-' + dtone + '" style="width:' + pct + '%"></i></div>'
          + (d.note ? '<p class="cm-score-note">' + esc(d.note) + '</p>' : '')
          + (d.fix ? '<p class="cm-score-fix">改法：' + esc(d.fix) + '</p>' : '');
        grid.appendChild(item);
      });
      card.appendChild(grid);
    }

    const target = s.target || null;
    const actual = s.actual || null;
    if (target || actual) {
      const rows = Object.keys(RATIO_LABEL).map((k) => {
        const tv = target ? Number(target[k]) || 0 : null;
        const av = actual ? Number(actual[k]) || 0 : null;
        if (tv == null) {
          return '<div class="cm-score-ratio-row"><span>' + RATIO_LABEL[k] + '</span>'
            + '<em style="grid-column:2 / 4">实际 ' + (av == null ? '—' : av + '%') + '</em>'
            + '<b>—</b></div>';
        }
        const diff = av == null ? null : av - tv;
        const dtxt = diff == null ? '—' : (diff > 0 ? '+' : '') + diff + ' pt';
        return '<div class="cm-score-ratio-row"><span>' + RATIO_LABEL[k] + '</span>'
          + '<em>参考 ' + tv + '%</em>'
          + '<em>实际 ' + (av == null ? '—' : av + '%') + '</em>'
          + '<b>' + dtxt + '</b></div>';
      }).join('');
      const box = document.createElement('div');
      box.className = 'cm-score-ratio';
      const headText = target && actual
        ? '篇幅分布：实际 vs 历史参考（仅参考，不按偏差扣分）'
        : (actual ? '篇幅分布：本地估算的篇幅分布' : '篇幅分布：历史上大致占多重');
      box.innerHTML = '<h4>' + headText + '</h4>' + rows;
      card.appendChild(box);
    }

    const fixes = Array.isArray(s.topFixes) ? s.topFixes : [];
    const keep = Array.isArray(s.keep) ? s.keep : [];
    if (fixes.length || keep.length) {
      const lists = document.createElement('div');
      lists.className = 'cm-score-lists';
      if (fixes.length) {
        const col = document.createElement('div');
        col.innerHTML = '<h4>最该改的地方</h4><ol class="cm-score-fix-list">'
          + fixes.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ol>';
        lists.appendChild(col);
      }
      if (keep.length) {
        const col = document.createElement('div');
        col.innerHTML = '<h4>已经做得好的</h4><ul class="cm-score-keep-list">'
          + keep.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>';
        lists.appendChild(col);
      }
      card.appendChild(lists);
    }

    if (!o.compact) {
      const foot = document.createElement('div');
      foot.className = 'cm-score-foot';
      foot.textContent = [
        s.columnId ? '' : '通用标准',
        s.scene ? (state.sceneLabel[s.scene] || s.scene) : '',
        s.model || '',
        s.at || '',
      ].filter(Boolean).join(' · ');
      if (foot.textContent) card.appendChild(foot);
    }
    return card;
  }

  function updateScoreChars() {
    const ta = $('#cmScoreText');
    const el = $('#cmScoreChars');
    if (!ta || !el) return;
    const n = (ta.value || '').trim().length;
    el.textContent = n + ' 字' + (n > 0 && n < 120 ? '（至少 120 字）' : '');
    el.classList.toggle('is-off', n > 0 && n < 120);
  }

  function renderScoreSelectors() {
    const col = $('#cmScoreCol');
    if (col) {
      const prev = col.value;
      col.innerHTML = '<option value="">不指定栏目（通用标准）</option>';
      state.columns.forEach((c) => {
        const o = document.createElement('option');
        o.value = c.id;
        o.textContent = c.name;
        col.appendChild(o);
      });
      col.value = state.columns.some((c) => c.id === prev) ? prev : '';
    }
    const scene = $('#cmScoreScene');
    if (scene) {
      const prev = scene.value;
      scene.innerHTML = '<option value="">跟随文章 / 不指定</option>';
      state.scenes.forEach((s) => {
        const o = document.createElement('option');
        o.value = s.key;
        o.textContent = s.label;
        scene.appendChild(o);
      });
      scene.value = state.scenes.some((s) => s.key === prev) ? prev : '';
    }
    updateScoreChars();
  }

  function scorePipe(nodes) {
    const box = $('#cmScorePipeline');
    if (!box) return;
    box.innerHTML = '';
    (nodes || []).forEach((n) => {
      const row = document.createElement('div');
      row.className = 'cm-score-pipe-node';
      row.dataset.key = n.key;
      const dot = document.createElement('i');
      const label = document.createElement('span');
      label.textContent = n.label || n.key;
      const detail = document.createElement('em');
      row.appendChild(dot);
      row.appendChild(label);
      row.appendChild(detail);
      box.appendChild(row);
    });
  }

  function scorePipeNode(key, status, detail) {
    const box = $('#cmScorePipeline');
    if (!box) return;
    const row = box.querySelector('.cm-score-pipe-node[data-key="' + key + '"]');
    if (!row) return;
    row.classList.remove('running', 'done', 'warn', 'error');
    if (status) row.classList.add(status);
    if (detail !== undefined) row.querySelector('em').textContent = detail || '';
  }

  function setScoreBadge(text) {
    const badge = $('#cmScoreBadge');
    if (badge) badge.textContent = text;
  }

  async function runScore() {
    if (state.scoreRunning) return;
    const text = ($('#cmScoreText').value || '').trim();
    if (text.length < 120) { toast('正文太短，至少 120 字才能评分', 'warn'); return; }
    const cfg = requireText();
    if (!cfg) return;
    state.scoreRunning = true;
    const btn = $('#cmScoreBtn');
    if (btn) { btn.disabled = true; btn.textContent = '打分中…'; }
    setScoreBadge('打分中…');
    $('#cmScoreResult').hidden = true;
    $('#cmScoreEmpty').hidden = true;
    scorePipe([]);
    try {
      await postSSE('/api/community/score', {
        text,
        title: ($('#cmScoreTitle').value || '').trim(),
        columnId: $('#cmScoreCol').value || '',
        scene: $('#cmScoreScene').value || '',
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        models: [cfg.textModel],
      }, {
        pipeline: (d) => scorePipe(d.nodes),
        node: (d) => scorePipeNode(d.key, d.status, d.detail),
        done: (d) => {
          if (!d.score) { toast('未拿到评分结果', 'warn'); setScoreBadge('未评分'); return; }
          state.lastScore = d.score;
          const box = $('#cmScoreResult');
          box.innerHTML = '';
          box.appendChild(scoreCardNode(d.score, {}));
          box.hidden = false;
          $('#cmScoreEmpty').hidden = true;
          setScoreBadge(d.score.total + ' 分 · ' + d.score.grade);
          toast('打分完成：' + d.score.total + ' 分 · ' + d.score.grade, d.score.total >= 70 ? '' : 'warn');
        },
        error: (d) => {
          toast(d.message, 'err');
          setScoreBadge('打分失败');
          $('#cmScoreEmpty').hidden = false;
        },
      });
    } catch (e) {
      toast(e.message, 'err');
      setScoreBadge('打分失败');
      $('#cmScoreEmpty').hidden = false;
    } finally {
      state.scoreRunning = false;
      if (btn) { btn.disabled = false; btn.textContent = '开始打分'; }
    }
  }

  function clearScore() {
    $('#cmScoreText').value = '';
    $('#cmScoreTitle').value = '';
    const box = $('#cmScoreResult');
    box.innerHTML = '';
    box.hidden = true;
    $('#cmScoreEmpty').hidden = false;
    scorePipe([]);
    setScoreBadge('未评分');
    state.lastScore = null;
    updateScoreChars();
  }

  async function scoreCurrentArticle() {
    const id = state.currentArticleId;
    if (!id) { toast('请先打开一篇文章', 'warn'); return; }
    const cfg = requireText();
    if (!cfg) return;
    const btn = $('#cmModalScore');
    if (btn) { btn.disabled = true; btn.textContent = '打分中…'; }
    try {
      await postSSE('/api/community/score', {
        articleId: id,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        models: [cfg.textModel],
      }, {
        done: async (d) => {
          if (!d.score) { toast('未拿到评分结果', 'warn'); return; }
          toast('打分完成：' + d.score.total + ' 分 · ' + d.score.grade, d.score.total >= 70 ? '' : 'warn');
          await refreshAll();
          await openArticle(id);
        },
        error: (d) => toast(d.message, 'err'),
      });
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'AI 打分'; }
    }
  }

  /* ---------- 事件绑定 ---------- */
  function onKey(e) {
    if (e.key !== 'Escape') return;
    if (!$('#cmArticleModal').hidden) closeModal();
    if (uploadModal && !uploadModal.hidden) uploadModal.hidden = true;
  }

  function onReanalyze() {
    const id = state.currentArticleId;
    if (!id) return;
    const cfg = requireText();
    if (!cfg) return;
    closeModal();
    runReanalyze(id, cfg);
  }

  function bind() {
    $('#cmUploadBtn').addEventListener('click', () => openUpload(''));
    root.querySelectorAll('#cmTabs .cm-tab').forEach((b) => {
      b.addEventListener('click', () => switchTab(b.dataset.tab));
    });
    const rebuildBtn = $('#cmRebuildBtn');
    if (rebuildBtn) {
      rebuildBtn.addEventListener('click', () => rebuildColumn(rebuildTarget()));
    }
    const profRebuild = $('#cmProfRebuild');
    if (profRebuild) {
      profRebuild.addEventListener('click', () => rebuildColumn($('#cmProfColSelect').value || state.profileColumnId));
    }
    const profSynth = $('#cmProfSynthesize');
    if (profSynth) {
      profSynth.addEventListener('click', () => synthesizeStrategy($('#cmProfColSelect').value || state.profileColumnId));
    }
    $('#cmAddColBtn').addEventListener('click', addColumn);
    $('#cmArtColFilter').addEventListener('change', renderArticles);
    $('#cmArtSearch').addEventListener('input', renderArticles);
    $('#cmArtRefresh').addEventListener('click', async () => { await refreshAll(); toast('已刷新'); });
    const artNewCol = $('#cmArtNewCol');
    if (artNewCol) {
      artNewCol.addEventListener('click', goNewColumn);
    }
    $('#cmProfColSelect').addEventListener('change', (e) => {
      state.profileColumnId = e.target.value;
      loadProfile(e.target.value);
    });
    $('#cmGenBtn').addEventListener('click', runGenerate);
    $('#cmGenCopy').addEventListener('click', copyGen);
    $('#cmFlowZoom').addEventListener('click', () => {
      const flow = $('#cmFlow');
      const on = flow.classList.toggle('is-full');
      $('#cmFlowZoom').textContent = on ? '还原' : '放大';
    });
    $('#cmFlowDetailClose').addEventListener('click', () => { $('#cmFlowDetail').hidden = true; });
    $('#cmFlowDetailCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('#cmFlowDetailBody').textContent || '');
        toast('已复制');
      } catch (_) { toast('复制失败，请手动选择', 'warn'); }
    });
    const genCol = $('#cmGenCol');
    if (genCol) {
      genCol.addEventListener('change', () => {
        renderGenRefs(null);
        fetchRatioPresets(genCol.value);
      });
    }
    const genScene = $('#cmGenScene');
    if (genScene) {
      genScene.addEventListener('change', () => renderGenRatio(true));
    }
    const genRatioReset = $('#cmGenRatioReset');
    if (genRatioReset) {
      genRatioReset.addEventListener('click', () => renderGenRatio(true));
    }
    const genRatioManual = $('#cmGenRatioManual');
    if (genRatioManual) {
      genRatioManual.addEventListener('click', () => renderGenRatio(true));
    }
    const genRatioAi = $('#cmGenRatioAi');
    if (genRatioAi) {
      genRatioAi.addEventListener('click', judgeGenRatio);
    }
    const kbCol = $('#cmKbCol');
    if (kbCol) {
      kbCol.addEventListener('change', () => {
        state.kbCat = 'all';
        state.kbSubjectKey = 'all';
        state.kbSceneKey = 'all';
        state.kbAiSubject = '';
        state.kbAiScene = 'all';
        state.kbAiPage = 1;
        state.kbQuery = '';
        const s = $('#cmKbSearch');
        if (s) s.value = '';
        loadKnowledge(kbCol.value);
      });
    }
    const kbRefresh = $('#cmKbRefresh');
    if (kbRefresh) {
      kbRefresh.addEventListener('click', () => loadKnowledge(null, { toast: true }));
    }
    const kbAiRun = $('#cmKbAiRun');
    if (kbAiRun) {
      kbAiRun.addEventListener('click', runKnowledgeAi);
    }
    const kbAiBox = $('#cmKbAi');
    if (kbAiBox) {
      kbAiBox.addEventListener('click', async (e) => {
        const pageBtn = e.target.closest('[data-kb-ai-page]');
        if (pageBtn) {
          const raw = pageBtn.dataset.kbAiPage || '';
          const cur = Math.max(1, Number(state.kbAiPage) || 1);
          const next = raw === 'prev' ? cur - 1 : (raw === 'next' ? cur + 1 : Number(raw) || 1);
          if (next !== cur) {
            state.kbAiPage = Math.max(1, next);
            renderKnowledgeAi(state.knowledge && state.knowledge.ai);
          }
          return;
        }
        const subjBtn = e.target.closest('[data-kb-ai-subj]');
        if (subjBtn) {
          const next = subjBtn.dataset.kbAiSubj || '';
          if (next !== state.kbAiSubject) {
            state.kbAiSubject = next;
            state.kbAiScene = 'all';
            state.kbAiPage = 1;
            renderKnowledgeAi(state.knowledge && state.knowledge.ai);
          }
          return;
        }
        const sceneBtn = e.target.closest('[data-kb-ai-scene]');
        if (sceneBtn) {
          const next = sceneBtn.dataset.kbAiScene || 'all';
          if (next !== state.kbAiScene) {
            state.kbAiScene = next;
            state.kbAiPage = 1;
            renderKnowledgeAi(state.knowledge && state.knowledge.ai);
          }
          return;
        }
        const p = e.target.closest('[data-kb-copy]');
        if (!p) return;
        try {
          await navigator.clipboard.writeText(p.dataset.kbCopy || '');
          toast('模板已复制');
        } catch (_) {
          toast('复制失败，请手动选择文本', 'warn');
        }
      });
    }
    const kbTabs = $('#cmKbTabs');
    if (kbTabs) {
      kbTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-kb-cat]');
        if (!btn) return;
        state.kbCat = btn.dataset.kbCat || 'all';
        renderKnowledge();
      });
    }
    const kbSubjTabs = $('#cmKbSubjTabs');
    if (kbSubjTabs) {
      kbSubjTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-kb-subj]');
        if (!btn) return;
        state.kbSubjectKey = btn.dataset.kbSubj || 'all';
        renderKnowledge();
      });
    }
    const kbSceneTabs = $('#cmKbSceneTabs');
    if (kbSceneTabs) {
      kbSceneTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-kb-scene]');
        if (!btn) return;
        state.kbSceneKey = btn.dataset.kbScene || 'all';
        renderKnowledge();
      });
    }
    const kbSearch = $('#cmKbSearch');
    if (kbSearch) {
      kbSearch.addEventListener('input', () => {
        state.kbQuery = kbSearch.value;
        renderKnowledge();
      });
    }
    $('#cmModalReanalyze').addEventListener('click', onReanalyze);
    const modalScore = $('#cmModalScore');
    if (modalScore) modalScore.addEventListener('click', scoreCurrentArticle);
    const scoreBtn = $('#cmScoreBtn');
    if (scoreBtn) scoreBtn.addEventListener('click', runScore);
    const scoreClear = $('#cmScoreClear');
    if (scoreClear) scoreClear.addEventListener('click', clearScore);
    const scoreText = $('#cmScoreText');
    if (scoreText) scoreText.addEventListener('input', updateScoreChars);
    root.querySelectorAll('[data-cm-close]').forEach((el) => el.addEventListener('click', closeModal));
    document.addEventListener('keydown', onKey);
  }

  bind();
  switchTab('columns');
  window.CM = {
    load,
    reload: refreshAll,
    get loaded() { return state.loaded; },
  };
})();
