/* 长图生产的四个业务模块首页
   - 推产品 / 承接 / 主动服务：整页模块首页（模板库 + 去长图生产）
   - 留存：在原有底稿页顶部加入口，并新增「长图模板库」页签
   每个模块的模板库互相独立；引用其他模块时复制一份过来，并保留来源标记。 */
(function () {
  'use strict';
  if (window.__EMBED_PUSH__) return;

  var MODULES = [
    { key: 'push', name: '推产品', short: '推', view: 'push', desc: '把产品卖点、业绩与配置逻辑，做成一张能直接发客户的长图。' },
    { key: 'hold', name: '留存', short: '留', view: 'chiying', desc: '面向已持有客户的持续陪伴，把持仓逻辑与后续安排讲清楚。' },
    { key: 'takeover', name: '承接', short: '承', view: 'takeover', desc: '接住新客与到期资金，把「接下来怎么做」讲明白。' },
    { key: 'service', name: '服务', short: '服', view: 'service', desc: '在关键时点主动触达，把服务动作做成客户看得懂的内容。' }
  ];
  var byKey = {};
  MODULES.forEach(function (m) { byKey[m.key] = m; });
  var NAME = { push: '推产品', hold: '留存', takeover: '承接', service: '主动服务' };

  var rendered = {};
  var counts = {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function api(url, opts) {
    return fetch(url, opts).then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, list: [] }; });
  }

  function timeText(v) {
    var s = String(v || '');
    if (!s) return '未记录时间';
    return s.slice(0, 16).replace('T', ' ');
  }

  function el(html) {
    var d = document.createElement('div');
    d.innerHTML = html.trim();
    return d.firstChild;
  }

  /* 进入长图生产：先把模块上下文交给编辑器，再切视图。
     不带 docId 时直接起一篇空白长图，落在编辑器而不是工作台列表。 */
  function goProduce(key, docId) {
    var PUSH = window.PUSH;
    if (!PUSH) return;
    var editing = !!(PUSH.loaded && PUSH.isEditing && PUSH.isEditing());
    var sameModule = !!(PUSH.loaded && PUSH.getModule && PUSH.getModule() === key);
    if (PUSH.loaded && !sameModule) PUSH.setModule(key);
    else window.STUDIO_MODULE = key;
    if (typeof window.switchSystem === 'function') window.switchSystem('longmake');
    else if (typeof window.switchView === 'function') window.switchView('longmake');
    /* 已经在同一模块的编辑器里就留在当前画布，避免重复新建空白长图 */
    if (!docId && editing && sameModule) return;
    setTimeout(function () {
      try {
        if (docId) PUSH.openDoc(docId, { silent: true });
        else if (PUSH.produce) PUSH.produce();
      } catch (e) { /* 打不开就停在列表 */ }
    }, docId ? 160 : 220);
  }

  function cardHtml(doc) {
    var badge = doc.sourceModule
      ? '<span class="mod-card-src">引用自' + esc(NAME[doc.sourceModule] || doc.sourceModule) + '</span>'
      : '';
    var cover = doc.cover
      ? '<img src="' + esc(doc.cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">'
      : '<span class="mod-card-ph">长图</span>';
    return [
      '<article class="mod-card" data-doc="' + esc(doc.id) + '">',
      '  <div class="mod-card-cover">' + cover + badge + '</div>',
      '  <div class="mod-card-body">',
      '    <b title="' + esc(doc.name) + '">' + esc(doc.name) + '</b>',
      '    <span>' + timeText(doc.updatedAt) + ' · ' + (Number(doc.floors) || 0) + ' 楼</span>',
      '  </div>',
      '</article>'
    ].join('');
  }

  function gridHtml(list) {
    if (!list || !list.length) {
      return '<div class="mod-empty"><b>这个模块还没有长图</b><span>点右上角「去长图生产」，生成后会默认存回这里。</span></div>';
    }
    return list.map(cardHtml).join('');
  }

  function bindGrid(box, mod) {
    if (!box) return;
    box.addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('.mod-card') : null;
      if (!card) return;
      goProduce(mod.key, card.getAttribute('data-doc'));
    });
  }

  /* ---------------- 跨模块引用 ---------------- */

  function openCopyDialog(mod, afterCopy) {
    var old = document.querySelector('.mod-modal');
    if (old) old.remove();
    var modal = el([
      '<div class="mod-modal" role="dialog" aria-modal="true">',
      '  <div class="mod-modal-box">',
      '    <div class="mod-modal-head">',
      '      <div><b>从其他模块引用模板</b><span>复制一份到「' + esc(mod.name) + '」模板库，原模板不受影响，卡片会标注来源。</span></div>',
      '      <button type="button" class="mod-x" data-close>×</button>',
      '    </div>',
      '    <div class="mod-modal-body"><div class="mod-copy-loading">正在读取其他模块的模板…</div></div>',
      '  </div>',
      '</div>'
    ].join(''));
    document.body.appendChild(modal);
    var body = modal.querySelector('.mod-modal-body');

    function close() { modal.remove(); }
    modal.addEventListener('click', function (e) {
      if (e.target === modal || (e.target.closest && e.target.closest('[data-close]'))) close();
    });
    var onKey = function (e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } };
    document.addEventListener('keydown', onKey);

    var others = MODULES.filter(function (m) { return m.key !== mod.key; });
    Promise.all(others.map(function (m) {
      return api('/api/push/docs?ns=' + m.key).then(function (res) {
        return { mod: m, list: (res && res.list) || [] };
      });
    })).then(function (groups) {
      body.innerHTML = groups.map(function (g) {
        var items = g.list.length
          ? g.list.map(function (doc) {
            return [
              '<button type="button" class="mod-pick" data-id="' + esc(doc.id) + '" data-mod="' + g.mod.key + '">',
              '  <b>' + esc(doc.name) + '</b>',
              '  <span>' + timeText(doc.updatedAt) + ' · ' + (Number(doc.floors) || 0) + ' 楼</span>',
              '</button>'
            ].join('');
          }).join('')
          : '<div class="mod-copy-empty">这个模块还没有可引用的长图</div>';
        return [
          '<section class="mod-copy-sec">',
          '  <div class="mod-copy-title"><b>' + esc(g.mod.name) + '</b><span>' + g.list.length + ' 篇</span></div>',
          '  <div class="mod-pick-list">' + items + '</div>',
          '</section>'
        ].join('');
      }).join('');
    });

    body.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.mod-pick') : null;
      if (!btn) return;
      var from = btn.getAttribute('data-mod');
      var id = btn.getAttribute('data-id');
      btn.disabled = true;
      btn.classList.add('is-busy');
      api('/api/push/docs/copy-from?ns=' + mod.key, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: from, id: id })
      }).then(function (res) {
        if (!res || !res.ok) {
          btn.disabled = false;
          btn.classList.remove('is-busy');
          alert((res && res.error) || '引用失败，请稍后再试');
          return;
        }
        close();
        if (afterCopy) afterCopy();
      });
    });
  }

  /* ---------------- 模块首页（推产品 / 承接 / 主动服务） ---------------- */

  function renderHome(mod) {
    var host = document.getElementById('view-' + mod.view);
    if (!host) return;
    var key = mod.key;
    host.innerHTML = [
      '<div class="mod-home">',
      '  <div class="mod-hero">',
      '    <div class="mod-mark">' + esc(mod.short) + '</div>',
      '    <div class="mod-copy">',
      '      <div class="mod-kicker">业务模块</div>',
      '      <h1>' + esc(mod.name) + '</h1>',
      '      <p>' + esc(mod.desc) + '</p>',
      '    </div>',
      '    <div class="mod-actions">',
      '      <button type="button" class="mod-go" data-go>去长图生产 <span>→</span></button>',
      '      <button type="button" class="mod-ghost" data-copy>从其他模块引用模板</button>',
      '    </div>',
      '  </div>',
      '  <div class="mod-metrics">',
      '    <div class="mod-metric"><b data-count>—</b><span>本模块长图</span></div>',
      '    <div class="mod-metric"><b data-ref>—</b><span>引用来的模板</span></div>',
      '  </div>',
      '  <section class="mod-lib">',
      '    <div class="mod-lib-head">',
      '      <div><b>' + esc(mod.name) + ' · 模板库</b><span>这里只放本模块生成的长图；其他模块的模板需要主动引用才会出现。</span></div>',
      '      <button type="button" class="mod-ghost small" data-copy>引用其他模块</button>',
      '    </div>',
      '    <div class="mod-grid" data-grid><div class="mod-loading">正在读取模板库…</div></div>',
      '  </section>',
      '</div>'
    ].join('');

    var go = host.querySelector('[data-go]');
    if (go) go.addEventListener('click', function () { goProduce(key); });
    host.querySelectorAll('[data-copy]').forEach(function (b) {
      b.addEventListener('click', function () { openCopyDialog(mod, function () { loadLibrary(mod, true); }); });
    });
    bindGrid(host.querySelector('[data-grid]'), mod);
  }

  function loadLibrary(mod, force) {
    var host = document.getElementById('view-' + mod.view);
    if (!host) return Promise.resolve();
    var grid = host.querySelector('[data-grid]');
    Promise.all([
      api('/api/push/docs?ns=' + mod.key),
      api('/api/push/modules')
    ]).then(function (res) {
      var list = (res[0] && res[0].list) || [];
      var mods = (res[1] && res[1].items) || [];
      mods.forEach(function (m) { counts[m.key] = m.count; });
      var total = counts[mod.key];
      if (typeof total !== 'number') total = list.length;
      var refs = list.filter(function (d) { return d.sourceModule; }).length;
      var c = host.querySelector('[data-count]');
      var r = host.querySelector('[data-ref]');
      if (c) c.textContent = total;
      if (r) r.textContent = refs;
      if (grid) grid.innerHTML = gridHtml(list);
      rendered[mod.view] = true;
    });
  }

  /* 模块入口落到该模块自己的长图工作台（列表），不自动新建长图 */
  function goWorkbench(key) {
    var PUSH = window.PUSH;
    if (!PUSH) return;
    if (PUSH.loaded && PUSH.getModule && PUSH.getModule() !== key) PUSH.setModule(key);
    else window.STUDIO_MODULE = key;
    if (typeof window.switchSystem === 'function') window.switchSystem('longmake');
    else if (typeof window.switchView === 'function') window.switchView('longmake');
    setTimeout(function () {
      try {
        if (!PUSH.loaded) PUSH.load();
        if (PUSH.showHome) PUSH.showHome();
      } catch (e) { /* 进不去就停在工作台 */ }
    }, 120);
  }

  /* ---------------- 统一入口 ---------------- */

  function enter(view) {
    if (view === 'push') {
      if (!rendered.push) renderHome(byKey.push);
      loadLibrary(byKey.push, true);
    } else if (view === 'takeover') {
      if (!rendered.takeover) renderHome(byKey.takeover);
      loadLibrary(byKey.takeover, true);
    } else if (view === 'service') {
      if (!rendered.service) renderHome(byKey.service);
      loadLibrary(byKey.service, true);
    }
  }

  window.MODULES = { enter: enter, goProduce: goProduce, goWorkbench: goWorkbench, list: MODULES };
})();
