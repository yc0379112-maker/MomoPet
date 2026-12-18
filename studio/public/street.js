/* ============================================================
   博道电商平台 · 新界面外壳与皮肤层
   只做壳层增强：左侧边栏 + 顶栏 + 三套皮肤 + 运营总览工作台。
   不改写平台任何业务逻辑、数据接口与功能入口。
   ============================================================ */
(function () {
  'use strict';
  if (!document.documentElement.hasAttribute('data-street')) return;

  var SKIN_KEY = 'street.skin';
  var FOLLOW_KEY = 'street.followMomo';
  var TODO_KEY = 'street.todos';
  var SKINS = { night: '雨夜深炭', day: '白昼暖灰', classic: '经典蓝白' };
  var MOMO_MAP = { warm: 'day', classic: 'classic' };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  /* ---------------- 皮肤 ---------------- */
  function applySkin(skin) {
    if (!SKINS[skin]) skin = 'day';
    document.documentElement.dataset.streetSkin = skin;
    $$('.st-skins button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.skin === skin);
    });
    updateFollowFlag();
  }
  function setSkin(skin, manual) {
    applySkin(skin);
    store(SKIN_KEY, skin);
    if (manual) store(FOLLOW_KEY, '0');
    updateFollowFlag();
  }
  function updateFollowFlag() {
    var follow = read(FOLLOW_KEY) !== '0';
    var sync = $('#st-sync');
    if (sync) {
      sync.classList.toggle('manual', !follow);
      var s = sync.querySelector('span');
      if (s) s.textContent = follow ? '跟随博道咪 · 自动换肤' : '手动皮肤';
      sync.title = follow ? '皮肤随博道咪 ui-skin 自动切换，点击改为手动' : '当前为手动皮肤，点击恢复跟随博道咪';
    }
    var lab = $('#st-skin-label');
    if (lab) lab.textContent = SKINS[document.documentElement.dataset.streetSkin] || SKINS.day;
  }
  function toggleFollow() {
    if (read(FOLLOW_KEY) === '0') { store(FOLLOW_KEY, '1'); initMomoSync(); }
    else { store(FOLLOW_KEY, '0'); }
    updateFollowFlag();
  }
  function cycleSkin() {
    var order = ['night', 'day', 'classic'];
    var cur = document.documentElement.dataset.streetSkin;
    var next = order[(Math.max(0, order.indexOf(cur)) + 1) % order.length];
    setSkin(next, true);
  }
  function initMomoSync() {
    if (read(FOLLOW_KEY) === '0') return;
    var tick = function () {
      fetch('/api/street/momo-skin', { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (read(FOLLOW_KEY) === '0') return;
          var mapped = d && d.skin && MOMO_MAP[d.skin];
          if (mapped && document.documentElement.dataset.streetSkin !== mapped) {
            applySkin(mapped);
            store(SKIN_KEY, mapped);
          }
        })
        .catch(function () {});
    };
    tick();
    setInterval(tick, 6000);
  }

  /* ---------------- 原型 Shell：左侧边栏 + 顶栏 + 状态栏 ---------------- */
  /* 导航图标：统一 24 视框线性图标，描边走 currentColor，激活态由 CSS 换成强调色 */
  function navIcon(d) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>'; }
  var ICON = {
    home: navIcon('<path d="M4 11.5 12 4.5l8 7"/><path d="M6.5 10.2V19.5h11V10.2"/><path d="M10 19.5v-4.5h4v4.5"/>'),
    calendar: navIcon('<rect x="4.5" y="6" width="15" height="13.5" rx="2"/><path d="M4.5 10.5h15M9 4v4M15 4v4"/>'),
    image: navIcon('<rect x="4.5" y="4.5" width="15" height="15" rx="2"/><path d="M4.5 15.5l4-4 3.5 3.5 2.5-2.5 5 5"/><circle cx="15.5" cy="9" r="1.2"/>'),
    send: navIcon('<path d="M20.5 3.5 10.8 13.2"/><path d="M20.5 3.5 14 20.5l-3.2-7.3-7.3-3.2 17-6.5Z"/>'),
    archive: navIcon('<rect x="4" y="8.5" width="16" height="11" rx="2"/><path d="M3 4.5h18v4H3z"/><path d="M10 12.5h4"/>'),
    bolt: navIcon('<path d="M13 3.5 5.5 13.5H12l-1 7 7.5-10H12l1-7Z"/>'),
    inbox: navIcon('<path d="M4 13.5 6.5 5.5h11L20 13.5v5H4v-5Z"/><path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20"/>'),
    headset: navIcon('<path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"/><rect x="3.5" y="14.5" width="4" height="5.5" rx="1.5"/><rect x="16.5" y="14.5" width="4" height="5.5" rx="1.5"/>'),
    doc: navIcon('<path d="M6.5 3.5h7.5l4.5 4.5v12.5h-12z"/><path d="M14 3.5V8h4.5"/><path d="M9 12.5h6M9 16h6"/>'),
    shield: navIcon('<path d="M12 3.5 19 6v6c0 4-3 7-7 8.5-4-1.5-7-4.5-7-8.5V6l7-2.5Z"/>'),
    trend: navIcon('<path d="M4 16.5 9.5 11l3.5 3.5L20 7.5"/><path d="M20 7.5h-4.5M20 7.5V12"/>'),
    images: navIcon('<rect x="4.5" y="7" width="13" height="12" rx="2"/><path d="M7.5 7V5.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V15a1 1 0 0 1-1 1h-1"/><path d="M4.5 16l3.5-3.5 3 3 2-2 4.5 4.5"/>'),
    blocks: navIcon('<rect x="4.5" y="4.5" width="6.5" height="6.5" rx="1.5"/><rect x="13" y="4.5" width="6.5" height="6.5" rx="1.5"/><rect x="4.5" y="13" width="6.5" height="6.5" rx="1.5"/><rect x="13" y="13" width="6.5" height="6.5" rx="1.5"/>'),
    users: navIcon('<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c0-3.2 2.5-5.2 5.5-5.2s5.5 2 5.5 5.2"/><path d="M16 5.6a3.2 3.2 0 0 1 0 5.8"/><path d="M17.5 14.6c1.9.6 3 2.4 3 4.9"/>'),
    bars: navIcon('<path d="M4.5 19.5h15"/><path d="M7.5 19.5v-5.5"/><path d="M12 19.5V8"/><path d="M16.5 19.5v-8.5"/>'),
    layout: navIcon('<rect x="4.5" y="4.5" width="15" height="15" rx="2"/><path d="M4.5 10h15"/><path d="M10.5 10v9.5"/>'),
    layers: navIcon('<path d="M12 4 20.5 8.5 12 13 3.5 8.5 12 4Z"/><path d="M3.5 12.8 12 17.3l8.5-4.5"/><path d="M3.5 17 12 21.5l8.5-4.5"/>')
  };
  var NAV_GROUPS = [
    { label: '工作空间', items: [
      { key: 'street', view: 'street', sys: 'street', ico: ICON.home, name: '运营总览' },
      { key: 'today', view: 'today', sys: 'today', ico: ICON.calendar, name: '今日工作' }
    ] },
    { label: '长图与模块', items: [
      { key: 'longmake', view: 'longmake', sys: 'longmake', ico: ICON.image, name: '长图生产' },
      { key: 'push', view: 'push', sys: 'push', ico: ICON.send, name: '推产品' },
      { key: 'chiying', view: 'chiying', sys: 'chiying', ico: ICON.archive, name: '留存' },
      { key: 'autoop', view: 'autoop', sys: 'autoop', ico: ICON.bolt, name: '自动操作' },
      { key: 'takeover', view: 'takeover', sys: 'takeover', ico: ICON.inbox, name: '承接' },
      { key: 'service', view: 'service', sys: 'service', ico: ICON.headset, name: '主动服务' }
    ] },
    { label: '内容生产', items: [
      { key: 'firstbuy', view: 'firstbuy', sys: 'chiying', ico: ICON.doc, name: '首购底稿' },
      { key: 'jielan', view: 'jielan', sys: 'chiying', ico: ICON.shield, name: '拦截 · 蓝底工坊' },
      { key: 'yidong', view: 'yidong', sys: 'chiying', ico: ICON.trend, name: '异动点评' }
    ] },
    { label: '资产与研究', items: [
      { key: 'assets', view: 'assets', sys: 'assets', ico: ICON.images, name: '图片素材库' },
      { key: 'components', view: 'assets', sys: 'assets', pane: 'lib', ico: ICON.blocks, name: '组件与风格' },
      { key: 'community', view: 'community', sys: 'community', ico: ICON.users, name: '社区内容' },
      { key: 'datacenter', view: 'datacenter', sys: 'datacenter', ico: ICON.bars, name: '数据中心' },
      { key: 'canvas', view: 'canvas', sys: 'canvas', ico: ICON.layout, name: '拼版画布' },
      { key: 'pscanvas', view: 'pscanvas', sys: 'pscanvas', ico: ICON.layers, name: 'PS 画布' }
    ] }
  ];
  var NAV_TITLE = {
    street: '运营总览', today: '今日工作', longmake: '长图生产', chiying: '留存', firstbuy: '首购底稿',
    jielan: '拦截 · 蓝底工坊', yidong: '异动点评', push: '推产品', takeover: '承接', service: '主动服务',
    assets: '图片素材库', community: '社区内容', datacenter: '数据中心', canvas: '拼版画布', pscanvas: 'PS 画布',
    autoop: '自动操作'
  };
  var KEY_BY_VIEW = {
    street: 'street', today: 'today', longmake: 'longmake', chiying: 'chiying', firstbuy: 'firstbuy',
    jielan: 'jielan', yidong: 'yidong', push: 'push', takeover: 'takeover', service: 'service',
    assets: 'assets', community: 'community', datacenter: 'datacenter',
    canvas: 'canvas', pscanvas: 'pscanvas', charts: 'datacenter', autoop: 'autoop'
  };

  function markNav(key) {
    var active = null;
    $$('.st-nav-item').forEach(function (b) {
      var on = b.dataset.navKey === key;
      b.classList.toggle('active', on);
      if (on) { active = b; b.setAttribute('aria-current', 'page'); }
      else b.removeAttribute('aria-current');
    });
    /* 激活项若被侧栏滚动区裁掉，就地滚到可见位置；只动侧栏自己的滚动容器，不影响页面 */
    var box = active && active.closest ? active.closest('.st-nav') : null;
    if (box) {
      var top = active.offsetTop, bottom = top + active.offsetHeight;
      if (top < box.scrollTop) box.scrollTop = Math.max(0, top - 8);
      else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8;
    }
  }
  function setCrumb(title) {
    var c = $('#st-crumb');
    if (c) c.textContent = title || '运营总览';
  }
  function setSidebarOpen(open) {
    var s = $('.st-sidebar');
    var m = $('.st-scrim');
    if (s) { s.classList.toggle('open', !!open); if (!open) s.classList.remove('peek'); }
    if (m) m.classList.toggle('show', !!open);
  }
  function closeSidebarIfMobile() {
    if (window.innerWidth <= 1180) setSidebarOpen(false);
  }

  /* 侧边栏收起/展开：收起后功能区铺满全屏，框架让位给内容 */
  var NAV_KEY = 'street.nav';
  function isNavCollapsed() {
    return document.documentElement.getAttribute('data-street-nav') === 'collapsed';
  }
  function setNavCollapsed(collapsed, remember) {
    document.documentElement.setAttribute('data-street-nav', collapsed ? 'collapsed' : 'expanded');
    var s = $('.st-sidebar');
    if (s) s.classList.remove('peek', 'open');
    var m = $('.st-scrim');
    if (m) m.classList.remove('show');
    if (remember !== false) store(NAV_KEY, collapsed ? 'collapsed' : 'expanded');
    var btn = $('#st-menu');
    if (btn) btn.title = collapsed ? '展开导航（Alt N）' : '收起导航，让功能区铺满（Alt N）';
  }
  function toggleNav() { setNavCollapsed(!isNavCollapsed()); }
  /* 长图生产 → 编辑器；推产品/承接/主动服务 → 各自模块的长图工作台；
     留存 → 自己的页面（留存底稿 / 长图渲染 / 长图工作台 三个页签）。 */
  var WORKBENCH_MOD = { push: 'push', takeover: 'takeover', service: 'service' };
  function navTo(btn) {
    var view = btn.dataset.navView;
    var sys = btn.dataset.navSys;
    var pane = btn.dataset.navPane;
    var key = btn.dataset.navKey;
    if (!pane && key === 'longmake' && window.MODULES && window.MODULES.goProduce) {
      var mod = (window.PUSH && window.PUSH.getModule) ? window.PUSH.getModule() : (window.STUDIO_MODULE || 'push');
      window.MODULES.goProduce(mod);
    } else if (!pane && WORKBENCH_MOD.hasOwnProperty(key) && window.MODULES && window.MODULES.goWorkbench) {
      window.MODULES.goWorkbench(WORKBENCH_MOD[key]);
    } else {
      go(sys || view, view);
    }
    markNav(btn.dataset.navKey);
    setCrumb(btn.dataset.navTitle || NAV_TITLE[view]);
    if (pane) {
      setTimeout(function () {
        var p = $('#asSwitch [data-pane="' + pane + '"]');
        if (p) p.click();
      }, 80);
    }
    closeSidebarIfMobile();
  }
  function installNavHook() {
    if (typeof window.switchView !== 'function' || window.switchView.__streetHooked) return;
    var orig = window.switchView;
    var wrapped = function (name) {
      var out = orig.apply(this, arguments);
      markNav(KEY_BY_VIEW[name] || null);
      setCrumb(NAV_TITLE[name] || '运营总览');
      return out;
    };
    wrapped.__streetHooked = true;
    window.switchView = wrapped;
  }

  function buildShell() {
    if ($('.st-sidebar')) return;

    // 隐藏的 street / today 顶级按钮：只用于 switchSystem 记录 / 恢复“运营总览”“今日工作”
    var topsys = $('#topsys');
    if (topsys) {
      ['today', 'street'].forEach(function (sys) {
        if ($('[data-sys="' + sys + '"]', topsys)) return;
        var hb = document.createElement('button');
        hb.type = 'button';
        hb.dataset.sys = sys;
        hb.setAttribute('data-street-hidden', '');
        topsys.insertBefore(hb, topsys.firstChild);
      });
    }

    var navHtml = NAV_GROUPS.map(function (g) {
      return '<div class="st-nav-group"><span class="st-nav-label">' + g.label + '</span>' +
        g.items.map(function (it) {
          return '<button class="st-nav-item" type="button"' +
            ' data-nav-key="' + it.key + '" data-nav-view="' + it.view + '" data-nav-sys="' + it.sys + '"' +
            (it.pane ? ' data-nav-pane="' + it.pane + '"' : '') +
            ' data-nav-title="' + esc(it.name) + '">' +
            '<span class="st-nav-ico">' + it.ico + '</span><span>' + esc(it.name) + '</span></button>';
        }).join('') + '</div>';
    }).join('');

    var aside = document.createElement('aside');
    aside.className = 'st-sidebar';
    aside.innerHTML =
      '<div class="st-brand">' +
        '<span class="st-brand-cat" aria-hidden="true">' +
          '<svg viewBox="0 0 32 32" fill="none"><path d="M6 12 5.4 5.8l5.2 3A15 15 0 0 1 16 8c1.9 0 3.7.3 5.4.8l5.2-3L26 12c1.4 1.8 2.2 3.9 2.2 6.1C28.2 23 22.7 26.5 16 26.5S3.8 23 3.8 18.1C3.8 15.9 4.6 13.8 6 12Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="17.5" r="1.2" fill="currentColor"/><circle cx="20" cy="17.5" r="1.2" fill="currentColor"/><path d="M13.5 21c1.5 1.2 3.5 1.2 5 0" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>' +
        '</span>' +
        '<span class="st-brand-copy"><b>博道电商平台</b><small>OPERATIONS DISTRICT</small></span>' +
      '</div>' +
      '<button class="st-search" id="st-search" type="button">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>' +
        '<span>搜索功能、产品、底稿</span><kbd>Ctrl K</kbd></button>' +
      '<nav class="st-nav" aria-label="平台功能">' + navHtml + '</nav>' +
      '<div class="st-side-foot">' +
        '<button class="st-sync" id="st-sync" type="button"><i></i><span>跟随博道咪 · 自动换肤</span></button>' +
        '<button class="st-skin" id="st-skin" type="button"><span class="st-skin-dot"></span><span id="st-skin-label">白昼暖灰</span><small>切换</small></button>' +
      '</div>';
    document.body.appendChild(aside);

    var bar = document.createElement('header');
    bar.className = 'st-topbar';
    bar.innerHTML =
      '<div class="st-crumb">' +
        '<button class="st-menu-btn" id="st-menu" type="button" aria-label="展开导航">☰</button>' +
        '<span>博道电商平台</span><b>/</b><strong id="st-crumb">运营总览</strong>' +
      '</div>' +
      '<div class="st-top-right">' +
        '<button class="st-top-btn" id="st-top-flow" type="button">流程</button>' +
        '<button class="st-top-btn" id="st-top-ai" type="button">AI 配置</button>' +
        '<button class="st-top-btn" id="st-top-cloud" type="button">云同步</button>' +
        '<button class="st-top-btn" id="st-top-guide" type="button">怎么用</button>' +
        '<div class="st-avatar" title="本地账号">运</div>' +
      '</div>';
    document.body.insertBefore(bar, document.body.firstChild);

    var scrim = document.createElement('div');
    scrim.className = 'st-scrim';
    document.body.appendChild(scrim);

    // 收起态的左边缘热区：鼠标贴边时侧边栏以浮层临时展开，不占功能区
    var edge = document.createElement('div');
    edge.className = 'st-edge';
    document.body.appendChild(edge);

    $('#st-search').addEventListener('click', function () { setSidebarOpen(false); openPalette(); });
    $('#st-top-flow').addEventListener('click', function () { setSidebarOpen(false); openDrawer(); });
    $('#st-top-ai').addEventListener('click', function () { var b = $('#btn-ai-settings'); if (b) b.click(); });
    $('#st-top-cloud').addEventListener('click', function () { var b = $('#btn-cloud-settings'); if (b) b.click(); });
    $('#st-top-guide').addEventListener('click', function () { var b = $('#btnGuide'); if (b) b.click(); });
    $('#st-skin').addEventListener('click', cycleSkin);
    $('#st-sync').addEventListener('click', toggleFollow);
    $('#st-menu').addEventListener('click', function () {
      if (window.innerWidth <= 1180) setSidebarOpen(!aside.classList.contains('open'));
      else toggleNav();
    });
    scrim.addEventListener('click', function () { setSidebarOpen(false); });
    edge.addEventListener('mouseenter', function () { aside.classList.add('peek'); });
    aside.addEventListener('mouseleave', function () { aside.classList.remove('peek'); });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 1180) setSidebarOpen(false);
    });
    $$('.st-nav-item', aside).forEach(function (btn) {
      btn.addEventListener('click', function () { navTo(btn); });
    });
    updateFollowFlag();
  }

  /* ---------------- 业务模块内容区 ----------------
     推产品/社区/数据中心/素材库/拼版画布/图表内部大量沿用平台自己的浅色变量与写死底色。
     日间皮肤下用 data-street-light 把它们统一到中性的纸面令牌；
     夜间皮肤下由 street.css 末尾的夜间覆盖层接管，内容区整体深色。 */
  var LIGHT_SYS = { push: 1, community: 1, assets: 1, datacenter: 1, canvas: 1, pscanvas: 1, charts: 1 };
  function syncLightZone(sys) {
    if (LIGHT_SYS[sys]) document.documentElement.setAttribute('data-street-light', '1');
    else document.documentElement.removeAttribute('data-street-light');
  }
  function installLightZoneHook() {
    if (typeof window.switchSystem !== 'function' || window.switchSystem.__streetHooked) return;
    var orig = window.switchSystem;
    var wrapped = function (sys) {
      var out = orig.apply(this, arguments);
      syncLightZone(sys);
      return out;
    };
    wrapped.__streetHooked = true;
    window.switchSystem = wrapped;
  }

  /* ---------------- 导航封装 ---------------- */
  function go(sys, view) {
    closePalette();
    closeDrawer();
    if (sys && typeof window.switchSystem === 'function') window.switchSystem(sys);
    if (view && typeof window.switchView === 'function') window.switchView(view);
    markNav(KEY_BY_VIEW[view || sys] || null);
    setCrumb(NAV_TITLE[view || sys] || '运营总览');
  }

  /* ---------------- 总览视图 ---------------- */
  function todayText() {
    try {
      var d = new Date();
      var w = '日一二三四五六'[d.getDay()];
      return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · 周' + w;
    } catch (e) { return ''; }
  }

  function insertView(v) {
    var anchor = $('#view-chiying');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(v, anchor);
    else document.body.appendChild(v);
  }

  /* 今日工作 = 工作台：今天要做 / 按产品并行 / 卡点 / 新建。
     不放装饰与存量计数，每一格都对应一个可以立刻执行的动作。 */
  function buildToday() {
    if ($('#view-today')) return;
    var v = document.createElement('div');
    v.className = 'view';
    v.id = 'view-today';
    v.innerHTML =
      '<div class="st-page">' +
        '<section class="st-todaybar">' +
          '<div class="st-tb-left"><h1>今天</h1>' +
            '<span class="st-tb-date">' + esc(todayText()) + '</span>' +
            '<span class="st-tb-sum" id="st-tb-sum">加载中…</span></div>' +
          '<div class="st-tb-actions">' +
            '<button class="st-btn primary" type="button" id="st-act-dup">复制最近一份长图</button>' +
            '<button class="st-btn" type="button" id="st-act-newpush">新建推产品长图</button>' +
            '<button class="st-btn ghost" type="button" id="st-act-cmd">命令面板 Ctrl K</button>' +
          '</div>' +
        '</section>' +

        '<div class="st-work">' +
          '<div class="st-col">' +
            '<section class="st-panel">' +
              '<div class="st-panel-head">' +
                '<div class="st-panel-title"><h2>今天要做</h2><span id="st-q-count"></span></div>' +
                '<button class="st-link" type="button" data-sys-tile="chiying" data-view-tile="chiying">底稿库 →</button>' +
              '</div>' +
              '<div class="st-queue" id="st-queue"><div class="st-empty">加载中…</div></div>' +
              '<div class="st-q-add"><input id="st-q-input" maxlength="80" placeholder="加一条今天要做的事，回车保存">' +
                '<button class="st-q-act" type="button" id="st-q-save">添加</button></div>' +
            '</section>' +
            '<section class="st-panel">' +
              '<div class="st-panel-head">' +
                '<div class="st-panel-title"><h2>按产品并行</h2><span>点进去只看这只产品</span></div>' +
              '</div>' +
              '<div class="st-prod-grid" id="st-prods"><div class="st-empty">加载中…</div></div>' +
            '</section>' +
          '</div>' +
          '<div class="st-col">' +
            '<section class="st-panel">' +
              '<div class="st-panel-head">' +
                '<div class="st-panel-title"><h2>卡点</h2><span id="st-block-count"></span></div>' +
              '</div>' +
              '<div class="st-block-list" id="st-blocks"><div class="st-empty">加载中…</div></div>' +
            '</section>' +
            '<section class="st-panel">' +
              '<div class="st-panel-head">' +
                '<div class="st-panel-title"><h2>新建</h2><span>直接进编辑态</span></div>' +
              '</div>' +
              '<div class="st-new-grid">' +
                newBtn('留', '留存长图', '导入 Word 排版', 'long', 'chiying', 'chiying') +
                newBtn('推', '推产品长图', '楼层 + 组件', 'pushnew', 'push', null) +
                newBtn('拦', '拦截图', '蓝底工坊', 'go', 'chiying', 'jielan') +
                newBtn('异', '异动点评', '异动跟踪', 'go', 'chiying', 'yidong') +
                newBtn('稿', '导入留存底稿', 'docx 自动归档', 'sel', 'chiying', 'chiying', '#btnCyImport') +
                newBtn('稿', '导入首购底稿', 'docx 自动归档', 'sel', 'chiying', 'firstbuy', '#btnFbImport') +
              '</div>' +
            '</section>' +
          '</div>' +
        '</div>' +
      '</div>';

    insertView(v);

    $$('[data-sys-tile]', v).forEach(function (el) {
      el.addEventListener('click', function () { go(el.dataset.sysTile, el.dataset.viewTile || null); });
    });
    $$('.st-new', v).forEach(function (b) { b.addEventListener('click', function () { newAction(b); }); });
    var dup = $('#st-act-dup', v); if (dup) dup.addEventListener('click', duplicateLatest);
    var np = $('#st-act-newpush', v); if (np) np.addEventListener('click', function () { newAction({ dataset: { newAct: 'pushnew', newSys: 'push', newView: '' } }); });
    var cmd = $('#st-act-cmd', v); if (cmd) cmd.addEventListener('click', openPalette);
    initQueueInput();
  }

  /* ---------------- 运营总览：金融实时热点 + 市场金融数据 ---------------- */
  // 三块功能各自独立成页签，避免全部堆在一屏
  var MK_TAB_KEY = 'street.mkTab';
  var MK_TAB = 'hot';
  function setMkTab(name, remember) {
    MK_TAB = (name === 'board' || name === 'advice') ? name : 'hot';
    $$('#st-mk-tabs [data-mk-tab]').forEach(function (b) {
      var on = b.dataset.mkTab === MK_TAB;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    $$('[data-mk-panel]').forEach(function (p) {
      var on = p.dataset.mkPanel === MK_TAB;
      p.classList.toggle('off', !on);
      if (on) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
    });
    if (remember !== false) store(MK_TAB_KEY, MK_TAB);
  }

  function buildMarket() {
    if ($('#view-street')) return;
    var v = document.createElement('div');
    v.className = 'view';
    v.id = 'view-street';
    v.innerHTML =
      '<div class="st-page">' +
        '<section class="st-todaybar">' +
          '<div class="st-tb-left"><h1>市场</h1>' +
            '<span class="st-tb-date">' + esc(todayText()) + '</span>' +
            '<span class="st-tb-sum" id="st-mk-sum">加载中…</span></div>' +
          '<div class="st-tb-actions">' +
            '<span class="st-mk-meta" id="st-mk-meta"></span>' +
            '<button class="st-btn ghost" type="button" id="st-mk-focus">本周重点产品 · 全部</button>' +
            '<button class="st-btn" type="button" id="st-mk-refresh">立即刷新</button>' +
          '</div>' +
        '</section>' +

        '<section class="st-focus" id="st-mk-focusbox" hidden>' +
          '<div class="st-focus-head">' +
            '<div><b>本周重点运营产品</b><span>勾选后，热点只查找并匹配这些产品，AI 运营建议也只围绕它们生成；不勾选 = 全部产品。</span></div>' +
            '<button class="st-btn ghost" type="button" id="st-mk-focus-close">收起</button>' +
          '</div>' +
          '<div class="st-focus-list" id="st-mk-focus-list"></div>' +
          '<div class="st-focus-foot">' +
            '<span class="st-focus-tip" id="st-mk-focus-tip"></span>' +
            '<button class="st-btn ghost" type="button" id="st-mk-focus-all">全选</button>' +
            '<button class="st-btn ghost" type="button" id="st-mk-focus-none">清空</button>' +
            '<button class="st-btn" type="button" id="st-mk-focus-save">保存并重算</button>' +
          '</div>' +
        '</section>' +

        '<div class="st-mk-tabs" id="st-mk-tabs" role="tablist" aria-label="运营总览功能">' +
          '<button class="st-mk-tab" type="button" role="tab" data-mk-tab="hot">金融热点<span id="st-tab-hot-n">—</span></button>' +
          '<button class="st-mk-tab" type="button" role="tab" data-mk-tab="board">指数行情<span id="st-tab-board-n">—</span></button>' +
          '<button class="st-mk-tab" type="button" role="tab" data-mk-tab="advice">AI 运营建议<span id="st-tab-adv-n">—</span></button>' +
        '</div>' +

        '<div class="st-mk-stack">' +
          '<section class="st-panel st-mk-pane" data-mk-panel="advice">' +
            '<div class="st-panel-head">' +
              '<div class="st-panel-title"><h2>AI 运营建议</h2><span id="st-mk-adv-tag">随每次刷新自动生成</span></div>' +
              '<span class="st-mk-meta" id="st-mk-adv-meta"></span>' +
            '</div>' +
            '<div class="st-adv" id="st-mk-advice"><div class="st-empty">加载中…</div></div>' +
          '</section>' +

          '<section class="st-panel st-mk-pane" data-mk-panel="board">' +
            '<div class="st-panel-head">' +
              '<div class="st-panel-title"><h2>指数行情</h2><span>东方财富 · 实时快照与日 K 口径</span></div>' +
            '</div>' +
            '<div class="st-mk-board-wrap"><table class="st-mk-board" id="st-mk-board"></table></div>' +
          '</section>' +

          '<section class="st-panel st-mk-pane" data-mk-panel="hot">' +
            '<div class="st-panel-head">' +
              '<div class="st-panel-title"><h2>金融实时热点</h2><span id="st-mk-hot-tag"></span></div>' +
              '<button class="st-btn ghost" type="button" id="st-mk-onlyprod" aria-pressed="false">只看关联产品的</button>' +
            '</div>' +
            '<div class="st-mk-hot" id="st-mk-hot"><div class="st-empty">加载中…</div></div>' +
          '</section>' +
        '</div>' +
      '</div>';

    insertView(v);
    var tabs = $('#st-mk-tabs', v);
    if (tabs) tabs.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-mk-tab]') : null;
      if (b) setMkTab(b.dataset.mkTab);
    });
    var btn = $('#st-mk-refresh', v);
    if (btn) btn.addEventListener('click', refreshMarket);
    installFocusPanel(v);
    var only = $('#st-mk-onlyprod', v);
    if (only) only.addEventListener('click', function () {
      HOT_ONLY_PROD = !HOT_ONLY_PROD;
      only.classList.toggle('on', HOT_ONLY_PROD);
      only.setAttribute('aria-pressed', String(HOT_ONLY_PROD));
      if (MKT_LAST) renderHot(MKT_LAST.hot || [], MKT_LAST.hotErrors || []);
    });
    installHotToggle();
    installAdviceActions();
    MK_TAB = read(MK_TAB_KEY) || 'hot';
    if (['hot', 'board', 'advice'].indexOf(MK_TAB) < 0) MK_TAB = 'hot';
    setMkTab(MK_TAB, false);
  }

  /* A 股习惯：红涨绿跌 */
  function dirClass(v) {
    var n = Number(v);
    if (!isFinite(n) || n === 0) return '';
    return n > 0 ? ' st-mk-up' : ' st-mk-down';
  }
  function fmtNum(v, digits) {
    var n = Number(v);
    if (v === null || v === undefined || v === '' || !isFinite(n)) return '—';
    return n.toFixed(digits == null ? 2 : digits);
  }
  function fmtPct(v) {
    var n = Number(v);
    if (v === null || v === undefined || v === '' || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAmount(v) {
    var n = Number(v);
    if (v === null || v === undefined || v === '' || !isFinite(n)) return '—';
    if (n >= 1e12) return (n / 1e12).toFixed(2) + ' 万亿';
    if (n >= 1e8) return (n / 1e8).toFixed(0) + ' 亿';
    if (n >= 1e4) return (n / 1e4).toFixed(0) + ' 万';
    return n.toFixed(0);
  }
  function clockText(iso) {
    var t = iso ? new Date(iso) : null;
    if (!t || isNaN(t.getTime())) return '';
    return pad2(t.getHours()) + ':' + pad2(t.getMinutes());
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  var MKT_LAST = null;
  function renderMarket(d) {
    if (!d) return;
    MKT_LAST = d;
    if (Array.isArray(d.catalog)) FOCUS_CATALOG = d.catalog;
    if (d.focus && Array.isArray(d.focus.codes)) FOCUS_SELECTED = d.focus.codes.slice();
    renderFocusPanel();
    renderAdvice(d.advice, d);
    renderBoard(d.indices || []);
    renderHot(d.hot || [], d.hotErrors || []);

    var sum = $('#st-mk-sum');
    if (sum) {
      var hotList = d.hot || [];
      var dims = { '宏观': 0, '中观': 0, '微观': 0, '海外': 0 };
      hotList.forEach(function (n) { var k = hotDim(n); if (dims[k] !== undefined) dims[k]++; });
      var parts = [];
      parts.push('热点 <b>' + hotList.length + '</b> 条（宏观 ' + dims['宏观'] + ' · 中观 ' + dims['中观'] +
        ' · 微观 ' + dims['微观'] + ' · 海外 ' + dims['海外'] + '）');
      parts.push('指数 <b>' + (d.indices || []).length + '</b> 个');
      sum.innerHTML = parts.join(' · ');
    }
    var meta = $('#st-mk-meta');
    if (meta) {
      var txt = d.updatedAt ? '数据截至 ' + clockText(d.updatedAt) : '尚未取数';
      var next = clockText(d.nextRun);
      if (next) txt += ' · 下次 ' + next;
      if (d.refreshing) txt += ' · 刷新中…';
      meta.textContent = txt;
    }
    // 页签计数：热点条数 / 指数个数 / AI 建议模块数
    var nHot = $('#st-tab-hot-n');
    if (nHot) nHot.textContent = String((d.hot || []).length);
    var nBoard = $('#st-tab-board-n');
    if (nBoard) nBoard.textContent = String((d.indices || []).length);
    var nAdv = $('#st-tab-adv-n');
    if (nAdv) {
      var mods = (d.advice && d.advice.status === 'ok' && Array.isArray(d.advice.modules)) ? d.advice.modules.length : 0;
      nAdv.textContent = mods ? mods + ' 模块' : '—';
    }
    var tag = $('#st-mk-hot-tag');
    if (tag) tag.textContent = '联网搜索 · 每天 ' + (d.slots || []).join(' / ') + ' 自动更新';
  }

  /* ---------------- AI 运营建议 ----------------
     后端每次刷新（定时 / 补跑 / 手动）都会调文本模型总结一份建议：
     平台各功能模块分别推什么产品、结合哪条热点、按什么思路运营。 */
  var ADV_NAV = {};
  NAV_GROUPS.forEach(function (g) {
    g.items.forEach(function (it) { ADV_NAV[it.key] = it; });
  });

  function advCard(m) {
    var nav = ADV_NAV[m.key];
    var items = Array.isArray(m.items) ? m.items.filter(function (item) { return item && typeof item === 'object'; }) : [];
    if (!items.length && (m.hotspot || m.idea || (Array.isArray(m.products) && m.products.length))) items = [m];
    return '<article class="st-adv-card">' +
      '<header><b>' + esc(m.name) + '</b>' +
        (nav ? '<button class="st-link" type="button" data-adv-go="' + esc(m.key) + '">进入模块</button>' : '') +
      '</header>' +
      (items.length ? items.map(function (item, index) {
        var prods = (Array.isArray(item.products) ? item.products : []).map(function (p) {
          return '<span class="st-adv-prod">' + esc(p) + '</span>';
        }).join('');
        return '<div class="st-adv-item">' +
          (items.length > 1 ? '<div class="st-adv-item-label">建议 ' + (index + 1) + '</div>' : '') +
          '<div class="st-adv-row"><i>推荐产品</i>' +
            (prods ? '<div class="st-adv-prods">' + prods + '</div>' : '<p class="st-adv-none">这一轮没有指定产品</p>') +
          '</div>' +
          '<div class="st-adv-row"><i>结合热点</i>' +
            (item.hotspot ? '<p>' + esc(item.hotspot) + '</p>' : '<p class="st-adv-none">这一轮没有指定热点</p>') +
          '</div>' +
          '<div class="st-adv-row"><i>运营思路</i>' +
            (item.idea ? '<p>' + esc(item.idea) + '</p>' : '<p class="st-adv-none">这一轮没有给出思路</p>') +
          '</div></div>';
      }).join('') : '<p class="st-adv-none">这一轮没有建议</p>') +
    '</article>';
  }

  function advEnvTone(key) {
    if (key === 'down_trend' || key === 'bottom_grind') return 'down';
    if (key === 'trend_up' || key === 'overheat' || key === 'range_up') return 'up';
    return 'mid';
  }

  /* 市场环境卡：定性 + 定调 + 指数信号 + 判断依据 */
  function advHero(adv) {
    var mkt = adv.market || {};
    var tone = advEnvTone(mkt.key);
    var tagChips = (mkt.tags || []).map(function (t) {
      return '<span class="st-adv-tag">' + esc(t) + '</span>';
    }).join('');
    var signals = (mkt.signals || []).map(function (s) {
      return '<span class="st-adv-sig' + dirClass(s.pct) + '">' +
        '<b>' + esc(s.name) + '</b>' +
        '<em>' + fmtPct(s.pct) + '</em>' +
        '<small>20日 ' + fmtPct(s.d20) + '</small>' +
      '</span>';
    }).join('');
    var basis = (mkt.basis || []).map(function (b) {
      return '<span>' + esc(b) + '</span>';
    }).join('');
    return '<section class="st-adv-hero tone-' + tone + '">' +
      '<div class="st-adv-hero-head">' +
        '<div class="st-adv-hero-title">' +
          '<span class="st-adv-env">' + esc(mkt.name || '震荡轮动') + '</span>' +
          '<span class="st-adv-stance">定调 · ' + esc(mkt.stance || '均衡') + '</span>' +
          '<span class="st-adv-conf">置信度 ' + esc(mkt.confidence || '中') + '</span>' +
        '</div>' +
        (tagChips ? '<div class="st-adv-tags">' + tagChips + '</div>' : '') +
      '</div>' +
      (adv.summary ? '<p class="st-adv-sum">' + esc(adv.summary) + '</p>' : '') +
      '<div class="st-adv-judge"><b>为什么这么定性</b><p>' + esc(mkt.judge || '') + '</p>' +
        (basis ? '<div class="st-adv-basis">' + basis + '</div>' : '') +
      '</div>' +
      (signals ? '<div class="st-adv-signals">' + signals + '</div>' : '') +
    '</section>';
  }

  /* 热点主线 */
  function advHotspots(adv) {
    var list = (adv.market && adv.market.hotspots) || [];
    if (!list.length) return '';
    var rows = list.map(function (h) {
      var meta = [h.dimension, h.industry].filter(Boolean).join(' · ');
      return '<div class="st-adv-hot-row' + (h.role === '主线' ? ' on' : '') + '">' +
        '<span class="st-adv-hot-role">' + esc(h.role || '观察') + '</span>' +
        '<b>' + esc(h.title) + '</b>' +
        (meta ? '<em>' + esc(meta) + '</em>' : '') +
        '<span class="st-adv-hot-n">关联 ' + ((h.products || []).length) + ' 只产品</span>' +
      '</div>';
    }).join('');
    return '<section class="st-adv-sec">' +
      '<h3>热点主线 <span>今天客户在问什么、钱在往哪去</span></h3>' +
      '<div class="st-adv-hots">' + rows + '</div>' +
    '</section>';
  }

  /* 客户心理 + 禁忌话术 */
  function advPsychology(adv) {
    var mkt = adv.market || {};
    var psych = (mkt.psychology || []).map(function (p) {
      return '<li>' + esc(p) + '</li>';
    }).join('');
    var avoid = (mkt.avoid || []).map(function (p) {
      return '<li>' + esc(p) + '</li>';
    }).join('');
    var questions = (mkt.questions || []).map(function (q) {
      return '<span class="st-adv-q">' + esc(q) + '</span>';
    }).join('');
    if (!psych && !avoid) return '';
    return '<div class="st-adv-two">' +
      '<section class="st-adv-sec">' +
        '<h3>客户此刻在想什么</h3>' +
        '<ul class="st-adv-psych">' + psych + '</ul>' +
        (questions ? '<div class="st-adv-qs"><b>大概率会问</b>' + questions + '</div>' : '') +
      '</section>' +
      '<section class="st-adv-sec st-adv-warn">' +
        '<h3>今天不要说的话</h3>' +
        '<ul class="st-adv-avoid">' + avoid + '</ul>' +
      '</section>' +
    '</div>';
  }

  /* 共情四步 */
  function advEmpathy(adv) {
    var list = adv.empathy || [];
    if (!list.length) return '';
    var steps = list.map(function (s) {
      return '<div class="st-adv-step">' +
        '<i>' + esc(s.n) + '</i>' +
        '<div><b>' + esc(s.title) + '</b><p>' + esc(s.text) + '</p></div>' +
      '</div>';
    }).join('');
    return '<section class="st-adv-sec">' +
      '<h3>共情四步 <span>先接住情绪，再讲事实，最后给选择</span></h3>' +
      '<div class="st-adv-steps">' + steps + '</div>' +
    '</section>';
  }

  /* 五类持仓状态 */
  function advStates(adv) {
    var list = adv.states || [];
    if (!list.length) return '';
    var cards = list.map(function (s) {
      return '<article class="st-adv-state">' +
        '<header><b>' + esc(s.name) + '</b><em>' + esc(s.action || '') + '</em></header>' +
        '<div class="st-adv-state-feel">' +
          (s.feel ? '<p>' + esc(s.feel) + '</p>' : '') +
          (s.fear ? '<p class="fear">怕：' + esc(s.fear) + '</p>' : '') +
        '</div>' +
        (s.say ? '<p class="st-adv-state-say">' + esc(s.say) + '</p>' : '') +
      '</article>';
    }).join('');
    return '<section class="st-adv-sec">' +
      '<h3>五类持仓状态 · 一句话接住 <span>同一个行情，客户处境不同，说法就不同</span></h3>' +
      '<div class="st-adv-states">' + cards + '</div>' +
    '</section>';
  }

  /* 产品落地与转换 */
  function advLanding(adv) {
    var mkt = adv.market || {};
    var land = (mkt.landing || []).map(function (p) {
      return '<div class="st-adv-land-item">' +
        '<span class="st-adv-kind ' + (p.kind === '底仓' ? 'base' : 'grow') + '">' + esc(p.kind) + '</span>' +
        '<b>' + esc(p.name) + '</b>' +
        '<p>' + esc(p.say || '') + '</p>' +
        '<em>' + esc(p.action || '') + '</em>' +
      '</div>';
    }).join('');
    var trans = (adv.transfers || []).map(function (t) {
      return '<div class="st-adv-trans-row">' +
        '<span class="st-adv-trans-act">' + esc(t.action) + '</span>' +
        '<div><b>' + esc(t.from) + ' → ' + esc(t.to) + '</b><p>' + esc(t.why) + '</p></div>' +
      '</div>';
    }).join('');
    if (!land && !trans) return '';
    return '<section class="st-adv-sec">' +
      '<h3>产品怎么落地 <span>讲什么、给什么动作</span></h3>' +
      (land ? '<div class="st-adv-lands">' + land + '</div>' : '') +
      (trans ? '<h4 class="st-adv-sub">需要转换时怎么说</h4><div class="st-adv-trans">' + trans + '</div>' : '') +
    '</section>';
  }

  /* 体系分析链：默认只给「结论」，点开某一环再看详细剖析、证据、心理与话术 */
  var ADV_PHASE = { fact: '事实', judge: '判断', emotion: '情绪', talk: '沟通', hold: '持仓', act: '动作' };

  /* 把一段剖析拆成可读的条目：先按分号，再按句号，避免一整段密密麻麻 */
  function advPoints(text) {
    return String(text || '')
      .replace(/\r/g, '')
      .replace(/；/g, '\n')
      .replace(/。/g, '。\n')
      .split('\n')
      .map(function (x) { return x.trim(); })
      .filter(function (x) { return x.length > 1; });
  }

  function advDSub(title, inner, cls) {
    if (!inner) return '';
    return '<div class="st-adv-d-sub' + (cls ? ' ' + cls : '') + '">' +
      '<h5>' + esc(title) + '</h5>' + inner + '</div>';
  }

  function advDSigs(signals) {
    var list = Array.isArray(signals) ? signals : [];
    if (!list.length) return '';
    var inner = '<div class="st-adv-d-sigs">' + list.map(function (s) {
      return '<span class="' + (dirClass(s.pct) || '').trim() + '">' +
        '<b>' + esc(s.name) + '</b>' +
        '<em>' + fmtPct(s.pct) + '</em>' +
        '<small>20日 ' + fmtPct(s.d20) + ' · 年初 ' + fmtPct(s.ytd) + '</small>' +
      '</span>';
    }).join('') + '</div>';
    return advDSub('指数信号', inner);
  }

  function advDBasis(list) {
    if (!Array.isArray(list) || !list.length) return '';
    return advDSub('判定依据', '<div class="st-adv-d-basis">' +
      list.map(function (b) { return '<span>' + esc(b) + '</span>'; }).join('') + '</div>');
  }

  function advDHotspots(list) {
    if (!Array.isArray(list) || !list.length) return '';
    var rows = list.map(function (h) {
      var meta = [h.dimension, h.industry].filter(Boolean).join(' · ');
      var n = (h.products || []).length;
      return '<div class="st-adv-d-hot' + (h.role === '主线' ? ' on' : '') + '">' +
        '<span class="st-adv-d-role">' + esc(h.role || '观察') + '</span>' +
        '<b>' + esc(h.title) + '</b>' +
        '<em>' + esc(meta) + (n ? ' · 关联 ' + n + ' 只产品' : '') + '</em>' +
      '</div>';
    }).join('');
    return advDSub('今日热点证据', '<div class="st-adv-d-hots">' + rows + '</div>');
  }

  function advDQuestions(list) {
    if (!Array.isArray(list) || !list.length) return '';
    return advDSub('客户大概率会问', '<div class="st-adv-d-qs">' +
      list.map(function (q) { return '<span>' + esc(q) + '</span>'; }).join('') + '</div>');
  }

  function advDBiases(list) {
    if (!Array.isArray(list) || !list.length) return '';
    var inner = '<div class="st-adv-d-biases">' + list.map(function (b) {
      return '<div class="st-adv-d-bias">' +
        '<header><b>' + esc(b.name) + '</b></header>' +
        '<p>' + esc(b.note || '') + '</p>' +
        (b.handle ? '<em>话术应对 · ' + esc(b.handle) + '</em>' : '') +
      '</div>';
    }).join('') + '</div>';
    return advDSub('行为金融视角', inner);
  }

  function advDAvoid(list) {
    if (!Array.isArray(list) || !list.length) return '';
    return advDSub('今天不能说的话', '<ul class="st-adv-d-avoid">' +
      list.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>');
  }

  function advDEmpathy(list) {
    if (!Array.isArray(list) || !list.length) return '';
    var inner = '<div class="st-adv-d-steps">' + list.map(function (s) {
      return '<div class="st-adv-d-step">' +
        '<i>' + esc(s.n) + '</i>' +
        '<div><b>' + esc(s.title) + '</b><p>' + esc(s.text) + '</p></div>' +
      '</div>';
    }).join('') + '</div>';
    return advDSub('共情四步 · 可直接照着说', inner);
  }

  function advDStates(list) {
    if (!Array.isArray(list) || !list.length) return '';
    var inner = '<div class="st-adv-d-states">' + list.map(function (s) {
      return '<div class="st-adv-d-state">' +
        '<header><b>' + esc(s.name) + '</b><span>' + esc(s.action || '') + '</span></header>' +
        '<div class="st-adv-d-state-feel">' +
          (s.feel ? '<p>想的是：' + esc(s.feel) + '</p>' : '') +
          (s.fear ? '<p>怕的是：' + esc(s.fear) + '</p>' : '') +
        '</div>' +
        (s.say ? '<p class="st-adv-d-state-say">' + esc(s.say) + '</p>' : '') +
      '</div>';
    }).join('') + '</div>';
    return advDSub('五类持仓状态 · 分开说', inner);
  }

  function advDLanding(adv) {
    var mkt = adv.market || {};
    var land = Array.isArray(mkt.landing) ? mkt.landing : [];
    var trans = Array.isArray(adv.transfers) ? adv.transfers : [];
    if (!land.length && !trans.length) return '';
    var inner = '';
    if (land.length) {
      inner += '<div class="st-adv-d-lands">' + land.map(function (p) {
        return '<div class="st-adv-d-land">' +
          '<div class="st-adv-d-land-head"><span class="st-adv-kind ' + (p.kind === '底仓' ? 'base' : 'grow') + '">' +
            esc(p.kind) + '</span><b>' + esc(p.name) + '</b></div>' +
          '<p>' + esc(p.say || '') + '</p>' +
          (p.action ? '<em>动作 · ' + esc(p.action) + '</em>' : '') +
        '</div>';
      }).join('') + '</div>';
    }
    if (trans.length) {
      inner += '<h6 class="st-adv-d-h6">需要转换时怎么说</h6><div class="st-adv-d-trans">' + trans.map(function (t) {
        return '<div class="st-adv-d-trans-row">' +
          '<span>' + esc(t.action) + '</span>' +
          '<div><b>' + esc(t.from) + ' → ' + esc(t.to) + '</b><p>' + esc(t.why) + '</p></div>' +
        '</div>';
      }).join('') + '</div>';
    }
    return advDSub('产品落地与转换', inner);
  }

  /* 每一环展开后的结构化补充：直接复用建议里的原始数据，保证有证据可看 */
  function advChainExtras(key, adv) {
    var mkt = adv.market || {};
    if (key === 'facts') return advDSigs(mkt.signals) + advDBasis(mkt.basis);
    if (key === 'hotspots') return advDHotspots(mkt.hotspots);
    if (key === 'env') {
      return (mkt.judge ? advDSub('为什么这么定性', '<p class="st-adv-d-text">' + esc(mkt.judge) + '</p>') : '') +
        advDBasis(mkt.basis);
    }
    if (key === 'mind') return advDQuestions(mkt.questions) + advDBiases(mkt.biases);
    if (key === 'avoid') return advDAvoid(mkt.avoid);
    if (key === 'empathy') return advDEmpathy(adv.empathy);
    if (key === 'states') return advDStates(adv.states);
    if (key === 'landing') return advDLanding(adv);
    return '';
  }

  function advChain(adv) {
    var list = (Array.isArray(adv.chain) ? adv.chain : []).filter(function (s) {
      return s && typeof s === 'object' && (s.conclusion || s.detail);
    });
    if (!list.length) return '';

    var map = list.map(function (s, i) {
      var brief = String(s.title || '').split('·')[0].trim();
      return '<i data-adv-jump="' + i + '"><em>' + ((i + 1 < 10 ? '0' : '') + (i + 1)) + '</em>' +
        esc(brief) + '</i>';
    }).join('<b>›</b>');

    var nodes = list.map(function (s, i) {
      var no = (i + 1 < 10 ? '0' : '') + (i + 1);
      var tags = (Array.isArray(s.tags) ? s.tags : []).map(function (t) {
        return '<span>' + esc(t) + '</span>';
      }).join('');
      var extras = advChainExtras(s.key, adv);
      // 话术 / 持仓 / 落地三类直接给结构化卡片，不再重复剖析段落；
      // 规则引擎下 facts / env 的 detail 本身就是依据拼接，避免与下方证据重复。
      var dupByRule = adv.model === '规则引擎' && (s.key === 'facts' || s.key === 'env');
      var showPoints = !dupByRule && ['avoid', 'empathy', 'states', 'landing'].indexOf(s.key) < 0;
      var pts = showPoints ? advPoints(s.detail) : [];
      var pointHtml = pts.length ? '<ul class="st-adv-node-points">' + pts.map(function (p) {
        return '<li>' + esc(p) + '</li>';
      }).join('') + '</ul>' : '';
      var detailInner = pointHtml + extras;
      var panel = detailInner
        ? '<div class="st-adv-node-panel"><div class="st-adv-d-inner">' +
            detailInner +
            '<div class="st-adv-d-foot"><button class="st-adv-d-close" type="button" data-adv-toggle="' + i + '">收起这一环</button></div>' +
          '</div></div>'
        : '';
      return '<article class="st-adv-node phase-' + esc(s.phase || 'fact') + '" id="st-adv-node-' + i + '">' +
        '<div class="st-adv-node-no">' + no + '</div>' +
        '<div class="st-adv-node-body">' +
          '<button class="st-adv-node-head" type="button" data-adv-toggle="' + i + '" aria-expanded="false">' +
            '<span class="st-adv-node-title">' + esc(s.title || '') + '</span>' +
            '<span class="st-adv-node-phase">' + esc(ADV_PHASE[s.phase] || '分析') + '</span>' +
            '<span class="st-adv-node-caret" aria-hidden="true"></span>' +
          '</button>' +
          (s.conclusion ? '<p class="st-adv-node-concl">' + esc(s.conclusion) + '</p>' : '') +
          (tags ? '<div class="st-adv-node-tags">' + tags + '</div>' : '') +
          panel +
        '</div>' +
      '</article>';
    }).join('');

    return '<section class="st-adv-sec st-adv-chain-sec">' +
      '<h3>体系分析链 <span>行情事实 → 热点主线 → 环境定性 → 客户心理 → 沟通红线 → 共情话术 → 持仓分层 → 产品落地 → 模块执行</span></h3>' +
      '<p class="st-adv-chain-hint">默认只给结论，点击任意环节展开详细剖析、证据与话术。</p>' +
      '<div class="st-adv-chain-map">' + map + '</div>' +
      '<div class="st-adv-chain">' + nodes + '</div>' +
    '</section>';
  }

  function renderAdvice(adv, d) {
    var box = $('#st-mk-advice');
    if (!box) return;
    var tag = $('#st-mk-adv-tag');
    var meta = $('#st-mk-adv-meta');
    var setMeta = function (t) { if (meta) meta.textContent = t || ''; };

    if (!adv) {
      if (tag) tag.textContent = '随每次刷新自动生成';
      setMeta('');
      box.innerHTML = '<div class="st-empty">' +
        (d && d.refreshing ? '本次刷新正在生成 AI 运营建议…' : '还没有 AI 运营建议，点右上角「立即刷新」生成一次。') +
        '</div>';
      return;
    }

    if (adv.status !== 'ok') {
      if (tag) tag.textContent = adv.status === 'unconfigured' ? '未配置文本模型' : '本次未生成';
      setMeta('');
      var why = adv.error || (adv.status === 'unconfigured' ? '还没有配置文本模型' : '这一轮没有生成建议');
      box.innerHTML = '<div class="st-empty">' + esc(why) +
        '　<button class="st-link" type="button" data-act="aicfg">AI 配置</button></div>';
      return;
    }

    var rule = adv.model === '规则引擎';
    if (tag) tag.textContent = rule ? '规则引擎 · 行情推导' : 'AI · ' + (adv.model || '文本模型');
    setMeta(adv.updatedAt ? '生成于 ' + clockText(adv.updatedAt) : '');

    var mods = adv.modules || [];
    var grid = mods.length ? '<div class="st-adv-grid">' + mods.map(advCard).join('') + '</div>' : '';

    // 旧缓存（没有 market 结构）：按原样只渲染定调与模块
    if (!adv.market) {
      box.innerHTML =
        (adv.summary ? '<div class="st-adv-sum"><i>今日定调</i><p>' + esc(adv.summary) + '</p></div>' : '') +
        (adv.note ? '<div class="st-adv-note">' + esc(adv.note) + '</div>' : '') +
        grid;
      return;
    }

    var chainHtml = advChain(adv);
    if (chainHtml) {
      box.innerHTML =
        (adv.note ? '<div class="st-adv-note">' + esc(adv.note) + '</div>' : '') +
        (adv.summary ? '<div class="st-adv-sum"><i>今日定调</i><p>' + esc(adv.summary) + '</p></div>' : '') +
        chainHtml +
        (grid ? '<section class="st-adv-sec"><h3>六大模块执行清单 <span>把上面的判断落到每个功能里</span></h3>' + grid + '</section>' : '');
      return;
    }

    box.innerHTML =
      (adv.note ? '<div class="st-adv-note">' + esc(adv.note) + '</div>' : '') +
      advHero(adv) +
      advHotspots(adv) +
      advPsychology(adv) +
      advEmpathy(adv) +
      advStates(adv) +
      advLanding(adv) +
      (grid ? '<section class="st-adv-sec"><h3>六大模块执行清单 <span>把上面的判断落到每个功能里</span></h3>' + grid + '</section>' : '');
  }

  /* 展开 / 收起体系链的某一环 */
  function toggleAdvNode(i, force) {
    var node = document.getElementById('st-adv-node-' + i);
    if (!node) return null;
    var open = typeof force === 'boolean' ? force : !node.classList.contains('open');
    node.classList.toggle('open', open);
    var head = node.querySelector('.st-adv-node-head');
    if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
    return node;
  }

  function installAdviceActions() {
    var box = $('#st-mk-advice');
    if (!box || box.__advBound) return;
    box.__advBound = true;
    box.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      var toggle = t.closest('[data-adv-toggle]');
      if (toggle) {
        toggleAdvNode(toggle.dataset.advToggle);
        return;
      }

      var jump = t.closest('[data-adv-jump]');
      if (jump) {
        var node = toggleAdvNode(jump.dataset.advJump, true);
        if (node) {
          node.scrollIntoView({ behavior: 'smooth', block: 'center' });
          node.classList.remove('flash');
          void node.offsetWidth;
          node.classList.add('flash');
        }
        return;
      }

      var goBtn = t.closest('[data-adv-go]');
      if (goBtn) {
        var nav = ADV_NAV[goBtn.dataset.advGo];
        if (nav) {
          go(nav.sys || nav.view, nav.view);
          closeSidebarIfMobile();
        }
        return;
      }

      if (t.closest('[data-act="aicfg"]')) {
        var b = $('#btn-ai-settings');
        if (b) b.click();
      }
    });
  }

  function renderBoard(list) {
    var box = $('#st-mk-board');
    if (!box) return;
    if (!list.length) {
      box.innerHTML = '<tbody><tr><td class="st-mk-td-empty">还没有取到指数数据。</td></tr></tbody>';
      return;
    }
    var head = '<thead><tr>' +
      ['指数', '最新', '涨跌幅', '20 日', '60 日', '年初至今', '成交额']
        .map(function (h) { return '<th>' + h + '</th>'; }).join('') +
      '</tr></thead>';
    var body = list.map(function (it) {
      if (it.error) {
        return '<tr><td><b>' + esc(it.name) + '</b><small>' + esc(it.code) + '</small></td>' +
          '<td class="st-mk-td-err" colspan="6">' + esc(it.error) + '</td></tr>';
      }
      return '<tr>' +
        '<td><b>' + esc(it.name) + '</b><small>' + esc(it.code) + '</small></td>' +
        '<td>' + fmtNum(it.last) + '</td>' +
        '<td class="st-mk-num' + dirClass(it.pct) + '">' + fmtPct(it.pct) + '</td>' +
        '<td class="st-mk-num' + dirClass(it.d20) + '">' + fmtPct(it.d20) + '</td>' +
        '<td class="st-mk-num' + dirClass(it.d60) + '">' + fmtPct(it.d60) + '</td>' +
        '<td class="st-mk-num' + dirClass(it.ytd) + '">' + fmtPct(it.ytd) + '</td>' +
        '<td>' + fmtAmount(it.amount) + '</td>' +
      '</tr>';
    }).join('');
    box.innerHTML = head + '<tbody>' + body + '</tbody>';
  }

  var HOT_ONLY_PROD = false;
  var HOT_SECTOR = '';
  var HOT_DIM = '全部';
  var HOT_PROD = '';
  var HOT_Q = '';
  var HOT_DATA = [];
  var HOT_DIMS = ['全部', '宏观', '中观', '微观', '海外'];
  var HOT_DIM_CLASS = { '宏观': 'macro', '中观': 'meso', '微观': 'micro', '海外': 'oversea' };
  function hotDim(n) { return (n && n.dimension) || '中观'; }
  function hotGroupKey(n) { return n.industry || (n.sectors && n.sectors[0]) || hotDim(n); }

  // 只应用产品开关、产品筛选与关键词，不应用维度筛选（维度计数要用）
  function hotBase(list) {
    var items = HOT_ONLY_PROD ? list.filter(function (n) { return n.products && n.products.length; }) : list.slice();
    if (HOT_PROD) {
      items = items.filter(function (n) {
        return (n.products || []).some(function (p) { return (p.name + '|' + p.code).indexOf(HOT_PROD) >= 0; });
      });
    }
    var q = HOT_Q.toLowerCase();
    if (q) {
      items = items.filter(function (n) {
        return (String(n.title || '') + ' ' + String(n.content || '')).toLowerCase().indexOf(q) >= 0;
      });
    }
    return items;
  }

  function renderHot(list, errors) {
    var box = $('#st-mk-hot');
    if (!box) return;
    if (!list.length) {
      box.__shell = false;
      box.innerHTML = '<div class="st-empty">' +
        (errors && errors.length ? '热点取数失败：' + esc(errors[0]) : '还没有取到热点，点右上角「立即刷新」试一次。') +
        '</div>';
      return;
    }
    HOT_DATA = list;
    if (!box.__shell) {
      box.innerHTML =
        '<div class="st-hot-tools">' +
          '<div class="st-hot-dims" id="st-hot-dims" role="tablist" aria-label="热点维度"></div>' +
          '<div class="st-hot-filters">' +
            '<label class="st-hot-search"><input id="st-hot-q" type="search" autocomplete="off" maxlength="30" placeholder="搜索标题或关键词"></label>' +
            '<label class="st-hot-pick"><select id="st-hot-prod" aria-label="按产品筛选"></select></label>' +
          '</div>' +
        '</div>' +
        '<p class="st-hot-note" id="st-hot-note"></p>' +
        '<div class="st-hot-sectors" id="st-hot-sectors"></div>' +
        '<section class="st-hot-group" id="st-hot-group"></section>';
      box.__shell = true;
    }
    renderHotBody();
  }

  function renderHotBody() {
    var list = HOT_DATA || [];
    var base = hotBase(list);
    var counts = { '全部': base.length, '宏观': 0, '中观': 0, '微观': 0, '海外': 0 };
    base.forEach(function (n) { var d = hotDim(n); counts[d] = (counts[d] || 0) + 1; });

    var dims = $('#st-hot-dims');
    if (dims) {
      dims.innerHTML = HOT_DIMS.map(function (d) {
        var on = d === HOT_DIM;
        return '<button class="st-hot-dim' + (on ? ' on' : '') + '" type="button" role="tab" aria-selected="' +
          on + '" data-hot-dim="' + esc(d) + '">' + esc(d) + '<span>' + (counts[d] || 0) + '</span></button>';
      }).join('');
    }

    // 产品下拉：汇总全部热点里的产品名称与代码
    var prodCount = {};
    list.forEach(function (n) {
      (n.products || []).forEach(function (p) {
        if (!p || !p.name) return;
        var k = p.name + '|' + p.code;
        prodCount[k] = (prodCount[k] || 0) + 1;
      });
    });
    var keys = Object.keys(prodCount).sort(function (a, b) { return prodCount[b] - prodCount[a]; });
    if (HOT_PROD && keys.indexOf(HOT_PROD) < 0) HOT_PROD = '';
    var sel = $('#st-hot-prod');
    if (sel) {
      sel.innerHTML = '<option value="">全部产品（' + list.length + ' 条）</option>' + keys.map(function (k) {
        var parts = k.split('|');
        return '<option value="' + esc(k) + '">' + esc(parts[0]) + ' · ' + esc(parts[1]) +
          '（' + prodCount[k] + '）</option>';
      }).join('');
      sel.value = HOT_PROD;
    }

    var note = $('#st-hot-note');
    if (note) {
      var report = MKT_LAST && MKT_LAST.holdings && MKT_LAST.holdings.reportLabel;
      note.textContent = '按宏观（政策 / 经济数据）、中观（行业 / 板块）、微观（个股 / 公司）、海外（全球市场）分层。' +
        '中观与微观的产品关联依据季报前十大重仓' + (report ? '（' + report + '）' : '') +
        '，宏观与海外为主题关联，仅供运营参考，不代表实时持仓或完整权重。';
    }

    var items = base;
    if (HOT_DIM !== '全部') {
      items = items.filter(function (n) { return hotDim(n) === HOT_DIM; });
    }
    var sectorsBox = $('#st-hot-sectors');
    var groupBox = $('#st-hot-group');
    if (!items.length) {
      if (sectorsBox) sectorsBox.innerHTML = '';
      if (groupBox) {
        groupBox.innerHTML = '<div class="st-empty">当前筛选下没有热点，试试切换维度，或' +
          '<button class="st-link" type="button" data-hot-reset>重置筛选</button>。</div>';
      }
      return;
    }

    var groups = Object.create(null);
    items.forEach(function (n) {
      var key = hotGroupKey(n);
      if (!groups[key]) groups[key] = [];
      groups[key].push(n);
    });
    // 每个板块至少 5 条：不足 5 条的细分行业按维度并入「其他」，避免点进去只有一两条
    var BUCKET = { '宏观': '其他宏观主题', '海外': '其他海外主题', '微观': '其他个股', '中观': '其他持仓行业' };
    var bucketNames = {};
    Object.keys(BUCKET).forEach(function (d) { bucketNames[BUCKET[d]] = 1; });
    var sparse = Object.keys(groups).filter(function (key) {
      return groups[key].length < 5 && !bucketNames[key];
    });
    sparse.forEach(function (key) {
      var arr = groups[key];
      delete groups[key];
      arr.forEach(function (n) {
        var bucket = BUCKET[hotDim(n)] || '其他行业';
        if (!groups[bucket]) groups[bucket] = [];
        groups[bucket].push(n);
      });
    });
    var order = Object.keys(groups);
    order.forEach(function (key) {
      groups[key].sort(function (a, b) { return (Number(b.score) || 0) - (Number(a.score) || 0); });
    });
    order.sort(function (a, b) {
      return (Number(groups[b][0].score) || 0) - (Number(groups[a][0].score) || 0);
    });
    if (!groups[HOT_SECTOR]) HOT_SECTOR = order[0];

    if (sectorsBox) {
      sectorsBox.innerHTML = order.map(function (key) {
        var arr = groups[key];
        var active = key === HOT_SECTOR;
        var d = hotDim(arr[0]);
        return '<button class="st-hot-sector' + (active ? ' on' : '') + '" type="button" data-hot-sector="' +
          esc(key) + '" aria-pressed="' + active + '">' +
          '<span class="st-hot-sector-head"><b>' + esc(key) + '</b><span>' + arr.length + ' 条</span></span>' +
          '<span class="st-hot-sector-title">' + esc(arr[0].title) + '</span>' +
          '<small><em class="st-hot-dim-badge ' + (HOT_DIM_CLASS[d] || 'meso') + '">' + esc(d) + '</em>最高评分 ' +
          fmtNum(arr[0].score, 1) + '</small></button>';
      }).join('');
    }

    if (groupBox) {
      groupBox.innerHTML = '<header class="st-hot-ghead"><b>' + esc(HOT_SECTOR) + '</b>' +
        '<span>' + groups[HOT_SECTOR].length + ' 条热点 · ' + esc(hotDim(groups[HOT_SECTOR][0])) + '</span></header>' +
        groups[HOT_SECTOR].map(hotCard).join('');
    }
  }

  function hotCard(n) {
    var full = String(n.content || '');
    var sum = full.length > 110 ? full.slice(0, 110) + '…' : full;
    var held = (n.products || []).some(function (p) { return Number(p.weight) > 0; });
    var prods = (n.products || []).map(function (p) {
      var sub = p.code;
      if (Number(p.weight) > 0) sub += ' · 占净值 ' + fmtNum(p.weight, 2) + '%';
      else sub += ' · 主题';
      return '<button class="st-hot-prod" type="button" data-hot-prod="' + esc(p.name + '|' + p.code) +
        '" title="' + esc((p.basis || '') + '，点击按该产品筛选') + '"><b>' + esc(p.name) + '</b><small>' +
        esc(sub) + '</small></button>';
    }).join('');
    var why = (n.why || []).map(function (reason) { return String(reason); });
    var dim = hotDim(n);
    return '<article class="st-hot">' +
      '<div class="st-hot-top">' +
        '<span class="st-hot-score" title="重要性评分">' + fmtNum(n.score, 1) + '</span>' +
        '<span class="st-hot-dim-badge ' + (HOT_DIM_CLASS[dim] || 'meso') + '">' + esc(dim) + '</span>' +
        '<span class="st-hot-type">' + esc(n.type || '市场') + '</span>' +
        (why.length ? '<span class="st-hot-why">' + esc(why.join(' · ')) + '</span>' : '') +
        '<time>' + esc(String(n.time || '').slice(5)) + '</time>' +
      '</div>' +
      '<b>' + esc(n.title) + '</b>' +
      (sum ? '<p class="st-hot-sum">' + esc(sum) + '</p>' : '') +
      (full.length > 110 ? '<div class="st-hot-full" hidden>' + esc(full) + '</div>' : '') +
      '<div class="st-hot-actions">' +
        (full.length > 110 ? '<button class="st-link" type="button" data-hot-toggle>展开全文</button>' : '') +
        (n.url ? '<a class="st-link" href="' + esc(n.url) + '" target="_blank" rel="noopener noreferrer">原文</a>' : '') +
        (n.source ? '<span class="st-hot-src">' + esc(n.source) + '</span>' : '') +
      '</div>' +
      (prods ? '<div class="st-hot-prods"><i>' + (held ? '持仓关联产品' : '主题关联产品') + '</i>' + prods + '</div>' : '') +
    '</article>';
  }

  function installHotToggle() {
    var box = $('#st-mk-hot');
    if (!box || box.__hotBound) return;
    box.__hotBound = true;
    box.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var dimBtn = t.closest('[data-hot-dim]');
      if (dimBtn && box.contains(dimBtn)) {
        HOT_DIM = dimBtn.dataset.hotDim;
        HOT_SECTOR = '';
        renderHotBody();
        return;
      }
      var sector = t.closest('[data-hot-sector]');
      if (sector && box.contains(sector)) {
        HOT_SECTOR = sector.dataset.hotSector;
        renderHotBody();
        var selected = $('.st-hot-sector.on', box);
        if (selected) selected.focus();
        return;
      }
      var chip = t.closest('[data-hot-prod]');
      if (chip && box.contains(chip)) {
        HOT_PROD = chip.dataset.hotProd;
        HOT_DIM = '全部';
        HOT_SECTOR = '';
        renderHotBody();
        return;
      }
      if (t.closest('[data-hot-reset]')) {
        HOT_DIM = '全部';
        HOT_PROD = '';
        HOT_Q = '';
        HOT_SECTOR = '';
        var input = $('#st-hot-q', box);
        if (input) input.value = '';
        renderHotBody();
        return;
      }
      if (!t.dataset || t.dataset.hotToggle === undefined) return;
      var card = t.closest('.st-hot');
      if (!card) return;
      var full = $('.st-hot-full', card);
      var sum = $('.st-hot-sum', card);
      if (!full) return;
      var open = full.hasAttribute('hidden');
      if (open) { full.removeAttribute('hidden'); if (sum) sum.setAttribute('hidden', ''); t.textContent = '收起'; }
      else { full.setAttribute('hidden', ''); if (sum) sum.removeAttribute('hidden'); t.textContent = '展开全文'; }
    });
    box.addEventListener('input', function (e) {
      if (!e.target || e.target.id !== 'st-hot-q') return;
      HOT_Q = String(e.target.value || '').trim();
      renderHotBody();
    });
    box.addEventListener('change', function (e) {
      if (!e.target || e.target.id !== 'st-hot-prod') return;
      HOT_PROD = e.target.value;
      renderHotBody();
    });
  }

  /* ---------------- 本周重点运营产品 ----------------
     勾选后落盘并由后端重算热点与建议；面板数据来自 overview 的 focus / catalog。 */
  var FOCUS_CATALOG = [];
  var FOCUS_SELECTED = [];
  function renderFocusPanel(rebuild) {
    var box = $('#st-mk-focusbox');
    if (!box) return;
    var list = $('#st-mk-focus-list', box);
    var btn = $('#st-mk-focus');
    var tip = $('#st-mk-focus-tip', box);
    var chosen = FOCUS_SELECTED.length
      ? FOCUS_SELECTED.length + ' / ' + FOCUS_CATALOG.length + ' 只'
      : '全部 ' + FOCUS_CATALOG.length + ' 只';
    if (btn) btn.textContent = '本周重点产品 · ' + chosen;
    if (list && rebuild !== false) {
      var set = {};
      FOCUS_SELECTED.forEach(function (c) { set[c] = 1; });
      list.innerHTML = FOCUS_CATALOG.map(function (p) {
        var on = !!set[p.code];
        return '<label class="st-focus-item' + (on ? ' on' : '') + '">' +
          '<input type="checkbox" value="' + esc(p.code) + '"' + (on ? ' checked' : '') + '>' +
          '<span><b>' + esc(p.name) + '</b><small>' + esc(p.tracking) + ' · ' + esc(p.pitch) + '</small></span>' +
        '</label>';
      }).join('') || '<div class="st-empty">产品目录加载失败</div>';
    }
    if (tip) tip.textContent = FOCUS_SELECTED.length
      ? '已选 ' + FOCUS_SELECTED.length + ' 只；保存后热点与建议只围绕这些产品。'
      : '未勾选 = 全部产品都参与查找与匹配。';
  }
  function toggleFocusBox(show) {
    var box = $('#st-mk-focusbox');
    if (!box) return;
    var on = show == null ? box.hidden : show;
    box.hidden = !on;
    if (on) renderFocusPanel();
  }
  function installFocusPanel(scope) {
    var btn = $('#st-mk-focus', scope);
    if (btn) btn.addEventListener('click', function () { toggleFocusBox(); });
    var close = $('#st-mk-focus-close', scope);
    if (close) close.addEventListener('click', function () { toggleFocusBox(false); });
    var box = $('#st-mk-focusbox', scope);
    if (box) box.addEventListener('change', function (e) {
      var cb = e.target;
      if (!cb || cb.type !== 'checkbox') return;
      FOCUS_SELECTED = $$('input[type=checkbox]:checked', box).map(function (x) { return x.value; });
      var lab = cb.closest ? cb.closest('.st-focus-item') : null;
      if (lab) lab.classList.toggle('on', cb.checked);
      renderFocusPanel(false);
    });
    var all = $('#st-mk-focus-all', scope);
    if (all) all.addEventListener('click', function () {
      FOCUS_SELECTED = FOCUS_CATALOG.map(function (p) { return p.code; });
      renderFocusPanel(true);
      $$('input[type=checkbox]', box).forEach(function (cb) {
        cb.checked = true;
        var lab = cb.closest ? cb.closest('.st-focus-item') : null;
        if (lab) lab.classList.add('on');
      });
    });
    var none = $('#st-mk-focus-none', scope);
    if (none) none.addEventListener('click', function () {
      FOCUS_SELECTED = [];
      renderFocusPanel(false);
      $$('input[type=checkbox]', box).forEach(function (cb) {
        cb.checked = false;
        var lab = cb.closest ? cb.closest('.st-focus-item') : null;
        if (lab) lab.classList.remove('on');
      });
    });
    var save = $('#st-mk-focus-save', scope);
    if (save) save.addEventListener('click', function () {
      var old = save.textContent;
      save.disabled = true;
      save.textContent = '重算中…';
      if (MKT_TIMER) { clearTimeout(MKT_TIMER); MKT_TIMER = null; }
      fetch('/api/market/focus', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codes: FOCUS_SELECTED })
      }).then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.overview) renderMarket(d.overview);
          toggleFocusBox(false);
        })
        .catch(function () {})
        .then(function () { save.disabled = false; save.textContent = old; });
    });
  }

  var MKT_TIMER = null;
  function loadMarket() {
    return getJSON('/api/market/overview').then(function (d) {
      renderMarket(d);
      // 后端正在补跑时加快轮询，跑完就回到常规节奏
      if (MKT_TIMER) clearTimeout(MKT_TIMER);
      if (d && d.refreshing) MKT_TIMER = setTimeout(loadMarket, 4000);
    }).catch(function () {
      var sum = $('#st-mk-sum');
      if (sum) sum.textContent = '行情接口读取失败';
    });
  }

  function refreshMarket() {
    var btn = $('#st-mk-refresh');
    if (btn) { btn.disabled = true; btn.textContent = '刷新中…'; }
    fetch('/api/market/refresh', { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (d) { renderMarket(d); })
      .catch(function () {})
      .then(function () {
        if (btn) { btn.disabled = false; btn.textContent = '立即刷新'; }
      });
  }

  function newBtn(ic, name, sub, act, sys, view, sel) {
    return '<button class="st-new" type="button" data-new-act="' + act + '" data-new-sys="' + sys + '"' +
      (view ? ' data-new-view="' + view + '"' : '') +
      (sel ? ' data-new-sel="' + sel + '"' : '') + '>' +
      '<i>' + ic + '</i><span><b>' + esc(name) + '</b><small>' + esc(sub) + '</small></span></button>';
  }

  /* 新建：直接落到编辑态，而不是列表页 */
  function newAction(btn) {
    var act = btn.dataset.newAct;
    var sys = btn.dataset.newSys;
    var view = btn.dataset.newView || null;
    go(sys, view);
    if (act === 'long') {
      setTimeout(function () {
        var scope = document.getElementById('view-' + (view || sys));
        var t = scope && scope.querySelector('.tabs [data-tab="long"]');
        if (t) t.click();
      }, 350);
    } else if (act === 'pushnew') {
      setTimeout(function () { var b = $('#phNewBlank'); if (b) b.click(); }, 900);
    } else if (act === 'sel') {
      setTimeout(function () { var b = $(btn.dataset.newSel); if (b) b.click(); }, 500);
    }
  }

  function flow(no, name, sub, sys, view) {
    return '<button class="st-flow-step" type="button" data-sys-tile="' + sys + '"' +
      (view ? ' data-view-tile="' + view + '"' : '') + '>' +
      '<i>' + no + '</i><span><b>' + esc(name) + '</b><small>' + esc(sub) + '</small></span></button>';
  }

  /* ---------------- 数据聚合（只读） ---------------- */
  function getJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function pickList(d, keys) {
    if (!d) return [];
    if (Array.isArray(d)) return d;
    for (var i = 0; i < keys.length; i++) if (Array.isArray(d[keys[i]])) return d[keys[i]];
    return [];
  }
  var WORK = { items: [], blocks: [], products: [] };
  var DONE_KEY = 'street.done';
  function readDone() {
    try { return JSON.parse(read(DONE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function stamp(v) {
    var t = v ? new Date(v) : null;
    if (!t || isNaN(t.getTime())) return '';
    var now = Date.now();
    var diff = Math.max(0, now - t.getTime());
    var m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    return (t.getMonth() + 1) + '/' + t.getDate();
  }

  function loadData() {
    Promise.all([
      getJSON('/api/chiying').catch(function () { return null; }),
      getJSON('/api/firstbuy').catch(function () { return null; }),
      getJSON('/api/push/docs').catch(function () { return null; }),
      getJSON('/api/pscanvas/projects').catch(function () { return null; }),
      getJSON('/api/canvas/projects').catch(function () { return null; })
    ]).then(function (res) {
      var items = [], blocks = [];

      var cg = res[0] ? pickList(res[0], ['drafts', 'items', 'list']) : [];
      var fb = res[1] ? pickList(res[1], ['drafts', 'items', 'list']) : [];
      var pd = res[2] ? pickList(res[2], ['docs', 'items', 'list']) : [];
      var cv = res[3] ? pickList(res[3], ['projects', 'items', 'list']) : [];
      var cvs = res[4] ? pickList(res[4], ['projects', 'items', 'list']) : [];

      var addDraft = function (list, kind, view) {
        list.forEach(function (x) {
          var imgs = Number(x.images || 0);
          var secs = Number(x.sections || 0);
          var it = {
            key: 'cy:' + (x.id || x.title),
            kind: kind, sys: 'chiying', view: view,
            product: x.product || x.productName || '',
            title: x.title || x.name || '未命名底稿',
            at: x.updatedAt || x.importedAt || x.createdAt,
            state: { t: secs + ' 文段 · ' + imgs + ' 图', ok: imgs > 0 },
            ref: { type: 'cy', id: x.id, view: view }
          };
          items.push(it);
          if (imgs === 0) blocks.push({ title: it.title, reason: '底稿没有配图', ref: it.ref });
        });
      };
      addDraft(cg, '留存底稿', 'chiying');
      addDraft(fb, '首购底稿', 'firstbuy');

      pd.forEach(function (x) {
        var name = x.name || x.title || '推产品长图';
        var it = {
          key: 'push:' + (x.id || name),
          kind: '推产品长图', sys: 'push', view: null,
          product: x.product || '',
          title: name,
          at: x.updatedAt || x.createdAt,
          state: {
            t: (x.floors || 0) + ' 层 · ' + (x.blocks || 0) + ' 组件 · 第 ' + (x.revision || 0) + ' 版',
            ok: !!x.hasImage
          },
          ref: { type: 'push', name: name }
        };
        items.push(it);
        if (!x.hasImage) blocks.push({ title: name, reason: '没有封面图，列表里认不出来', ref: it.ref });
        if (x.thumbStale) blocks.push({ title: name, reason: '缩略图已过期', ref: it.ref });
        if (!x.useCount) blocks.push({ title: name, reason: '从未复用，可以当模板', ref: it.ref });
      });

      cv.forEach(function (x) {
        var name = x.name || x.title || 'PS 画布项目';
        items.push({
          key: 'pscanvas:' + (x.id || name),
          kind: 'PS 画布稿', sys: 'pscanvas', view: null,
          product: x.product || '',
          title: name,
          at: x.updatedAt || x.createdAt,
          state: { t: (x.width || 1080) + ' × ' + (x.height || 1440), ok: true },
          ref: { type: 'pscanvas', id: x.id }
        });
      });

      cvs.forEach(function (x) {
        var name = x.name || x.title || '拼版画布项目';
        var sz = x.size || {};
        items.push({
          key: 'canvas:' + (x.id || name),
          kind: '拼版画布', sys: 'canvas', view: null,
          product: x.product || '',
          title: name,
          at: x.updatedAt || x.createdAt,
          state: { t: (sz.w || 1080) + ' × ' + (sz.h || 1440) + ' · ' + (x.pageCount || 1) + ' 页', ok: true },
          ref: { type: 'canvas', id: x.id }
        });
      });

      items.sort(function (a, b) {
        var ta = a.at ? new Date(a.at).getTime() : 0;
        var tb = b.at ? new Date(b.at).getTime() : 0;
        return tb - ta;
      });

      WORK.items = items;
      WORK.blocks = mergeBlocks(blocks);
      WORK.products = groupProducts(items);
      renderQueue();
      renderProducts();
      renderBlocks();
      renderSummary();
    });
  }

  function mergeBlocks(list) {
    var map = {}, order = [];
    list.forEach(function (b) {
      var k = b.title + '|' + (b.ref && b.ref.type);
      if (!map[k]) { map[k] = { title: b.title, reasons: [], ref: b.ref }; order.push(map[k]); }
      if (map[k].reasons.indexOf(b.reason) < 0) map[k].reasons.push(b.reason);
    });
    return order.map(function (b) { return { title: b.title, reason: b.reasons.join(' · '), ref: b.ref }; });
  }

  function groupProducts(items) {
    var map = {}, order = [];
    items.forEach(function (x) {
      if (!x.product) return;
      if (!map[x.product]) {
        map[x.product] = { name: x.product, kinds: {}, count: 0, at: 0, sys: x.sys, view: x.view };
        order.push(map[x.product]);
      }
      var p = map[x.product];
      p.count++;
      p.kinds[x.kind] = (p.kinds[x.kind] || 0) + 1;
      var t = x.at ? new Date(x.at).getTime() : 0;
      if (t >= p.at) { p.at = t; p.sys = x.sys; p.view = x.view; }
    });
    order.sort(function (a, b) { return b.at - a.at; });
    return order;
  }

  function renderQueue() {
    var box = $('#st-queue');
    if (!box) return;
    var done = readDone();
    var todos = readTodos();
    var rows = [];

    todos.forEach(function (x, i) {
      rows.push({
        key: 'todo:' + i, title: x.t, product: '', kind: '待办',
        meta: '自己加的', done: !!x.d, ref: { type: 'todo', i: i }, act: ''
      });
    });
    WORK.items.slice(0, 6).forEach(function (x) {
      rows.push({
        key: x.key, title: x.title, product: x.product, kind: x.kind,
        meta: (x.at ? stamp(x.at) : '—') + ' · ' + x.state.t,
        stateOk: x.state.ok, done: !!done[x.key], ref: x.ref, act: '继续'
      });
    });

    var cnt = $('#st-q-count');
    if (cnt) cnt.textContent = rows.filter(function (r) { return !r.done; }).length + ' 件未完成';

    if (!rows.length) {
      box.innerHTML = '<div class="st-empty">还没有在做的稿子。右边「新建」可以直接开一份，或者把底稿导入进来。</div>';
      return;
    }
    box.innerHTML = rows.map(function (r, i) {
      return '<div class="st-q' + (r.done ? ' done' : '') + '" data-qi="' + i + '">' +
        '<button class="st-q-check' + (r.done ? ' on' : '') + '" type="button" data-act="check" aria-label="标记完成">✓</button>' +
        '<div class="st-q-body">' +
          '<div class="st-q-title">' + (r.product ? '<span class="st-q-prod">' + esc(r.product) + '</span>' : '') +
            '<span>' + esc(r.title) + '</span></div>' +
          '<div class="st-q-meta"><span>' + esc(r.kind) + '</span><span>' + esc(r.meta) + '</span>' +
            (r.stateOk === false ? '<span class="st-q-state">缺图</span>' : '') + '</div>' +
        '</div>' +
        (r.act ? '<button class="st-q-act" type="button" data-act="open">' + r.act + '</button>' : '<span></span>') +
      '</div>';
    }).join('');

    $$('.st-q', box).forEach(function (row) {
      var r = rows[Number(row.dataset.qi)];
      if (!r) return;
      var ck = $('[data-act="check"]', row);
      if (ck) ck.addEventListener('click', function () { toggleRow(r); });
      var op = $('[data-act="open"]', row);
      if (op) op.addEventListener('click', function () { openItem(r.ref); });
    });
  }

  function toggleRow(r) {
    if (r.ref.type === 'todo') {
      var arr = readTodos();
      if (arr[r.ref.i]) { arr[r.ref.i].d = !arr[r.ref.i].d; writeTodos(arr); }
    } else {
      var done = readDone();
      if (done[r.key]) delete done[r.key]; else done[r.key] = 1;
      store(DONE_KEY, JSON.stringify(done));
    }
    renderQueue();
    renderSummary();
  }

  function renderProducts() {
    var box = $('#st-prods');
    if (!box) return;
    if (!WORK.products.length) {
      box.innerHTML = '<div class="st-empty">底稿和长图带产品名后，这里会按产品分组。</div>';
      return;
    }
    box.innerHTML = WORK.products.slice(0, 8).map(function (p, i) {
      var kinds = Object.keys(p.kinds).map(function (k) {
        return '<i>' + esc(k.replace('底稿', '').replace('长图', '')) + ' ' + p.kinds[k] + '</i>';
      }).join('');
      return '<button class="st-prod" type="button" data-pi="' + i + '">' +
        '<b>' + esc(p.name) + '</b>' +
        '<div class="st-prod-kinds">' + kinds + '</div>' +
        '<small>' + p.count + ' 份 · ' + esc(p.at ? stamp(p.at) : '—') + '</small></button>';
    }).join('');
    $$('.st-prod', box).forEach(function (b) {
      var p = WORK.products[Number(b.dataset.pi)];
      if (p) b.addEventListener('click', function () { filterProduct(p); });
    });
  }

  function renderBlocks() {
    var box = $('#st-blocks');
    if (!box) return;
    var cnt = $('#st-block-count');
    if (cnt) cnt.textContent = WORK.blocks.length ? WORK.blocks.length + ' 处要处理' : '没有卡点';
    if (!WORK.blocks.length) {
      box.innerHTML = '<div class="st-empty">稿子都有图、也都复用过了。</div>';
      return;
    }
    box.innerHTML = WORK.blocks.slice(0, 8).map(function (b, i) {
      return '<div class="st-block" data-bi="' + i + '">' +
        '<div class="st-block-main"><b>' + esc(b.title) + '</b><small>' + esc(b.reason) + '</small></div>' +
        '<button class="st-q-act" type="button" data-act="open">去处理</button></div>';
    }).join('');
    $$('.st-block', box).forEach(function (row) {
      var b = WORK.blocks[Number(row.dataset.bi)];
      var op = $('[data-act="open"]', row);
      if (b && op) op.addEventListener('click', function () { openItem(b.ref); });
    });
  }

  function renderSummary() {
    var el = $('#st-tb-sum');
    if (!el) return;
    var done = readDone();
    var open = WORK.items.filter(function (x) { return !done[x.key]; }).length;
    var todo = readTodos().filter(function (x) { return !x.d; }).length;
    var blocks = WORK.blocks.length;
    if (!open && !todo && !blocks) { el.textContent = '没有待处理的事'; return; }
    var parts = [];
    if (open || todo) parts.push('<b>' + (open + todo) + '</b> 件要做');
    if (blocks) parts.push('<b>' + blocks + '</b> 处卡点');
    el.innerHTML = parts.join(' · ');
  }

  /* 继续：直接落到那份稿子的编辑态，而不是回到列表页 */
  function openItem(ref) {
    if (!ref) return;
    if (ref.type === 'cy') {
      go('chiying', ref.view || 'chiying');
      setTimeout(function () {
        var c = document.querySelector('.tpl-card[data-cy="' + ref.id + '"]');
        if (c) c.click();
      }, 500);
    } else if (ref.type === 'push') {
      go('push', null);
      setTimeout(function () { pushCardOp(ref.name, ['打开', '继续']); }, 1100);
    } else if (ref.type === 'canvas') {
      go('canvas', null);
    } else if (ref.type === 'pscanvas') {
      go('pscanvas', null);
    }
  }

  function pushCardOp(name, labels) {
    var pv = document.getElementById('view-push');
    if (!pv) return false;
    var names = pv.querySelectorAll('.ph-card-name, .ph-row-name');
    var card = null;
    for (var i = 0; i < names.length; i++) {
      if (!name || names[i].textContent.trim() === name) { card = names[i].closest('.ph-card, .ph-row-card'); break; }
    }
    if (!card) card = pv.querySelector('.ph-card, .ph-row-card');
    if (!card) return false;
    var btns = card.querySelectorAll('.ph-op, .ph-row-go');
    for (var j = 0; j < btns.length; j++) {
      if (labels.indexOf(btns[j].textContent.trim()) >= 0) { btns[j].click(); return true; }
    }
    return false;
  }

  /* 同结构换产品：复制最近一份推产品长图，改产品名和数据即可 */
  function duplicateLatest() {
    var latest = null;
    for (var i = 0; i < WORK.items.length; i++) {
      if (WORK.items[i].ref && WORK.items[i].ref.type === 'push') { latest = WORK.items[i]; break; }
    }
    go('push', null);
    setTimeout(function () {
      var pv = document.getElementById('view-push');
      if (!pv) return;
      var cards = pv.querySelectorAll('.ph-card');
      var card = null;
      for (var k = 0; k < cards.length; k++) {
        var nm = cards[k].querySelector('.ph-card-name');
        if (!latest || (nm && nm.textContent.trim() === latest.title)) { card = cards[k]; break; }
      }
      if (!card) card = pv.querySelector('.ph-card');
      if (!card) return;
      var btns = card.querySelectorAll('.ph-op');
      for (var j = 0; j < btns.length; j++) {
        if (btns[j].textContent.trim() === '复制') { btns[j].click(); return; }
      }
    }, 1100);
  }

  /* 按产品筛选：跳到对应模块并只留这只产品 */
  function filterProduct(p) {
    go(p.sys, p.view);
    setTimeout(function () {
      if (p.sys === 'chiying') {
        var sel = document.getElementById(p.view === 'firstbuy' ? 'fbFilter' : 'cyFilter');
        if (!sel) return;
        for (var i = 0; i < sel.options.length; i++) {
          if (sel.options[i].value === p.name || sel.options[i].textContent.trim() === p.name) {
            sel.selectedIndex = i;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return;
          }
        }
      } else if (p.sys === 'push') {
        var inp = document.getElementById('phSearch');
        if (inp) { inp.value = p.name; inp.dispatchEvent(new Event('input', { bubbles: true })); }
      }
    }, 600);
  }

  function initQueueInput() {
    var input = $('#st-q-input');
    var save = $('#st-q-save');
    if (!input || !save) return;
    if (!readTodos().length) {
      writeTodos([
        { t: '检查今日留存底稿排期', d: false },
        { t: '首购冷启动素材补齐', d: false },
        { t: '异动提示复核并归档', d: false }
      ]);
    }
    var add = function () {
      var v = input.value.trim();
      if (!v) return;
      var arr = readTodos();
      arr.unshift({ t: v, d: false });
      writeTodos(arr);
      input.value = '';
      renderQueue();
      renderSummary();
    };
    save.addEventListener('click', add);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  }

  /* ---------------- 待办 ---------------- */
  function readTodos() {
    try {
      var arr = JSON.parse(read(TODO_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function writeTodos(arr) { store(TODO_KEY, JSON.stringify(arr.slice(0, 60))); }

  /* ---------------- 命令面板 ---------------- */
  var CMDS = [
    { ic: '街', name: '运营总览', k: '总览 首页 驾驶舱 行情 热点 盯盘', run: function () { go('street', 'street'); } },
    { ic: '今', name: '今日工作', k: '今天 待办 工作台 卡点', run: function () { go('today', 'today'); } },
    { ic: '留', name: '留存底稿', k: '留存 底稿 长图 chiying', run: function () { go('chiying', 'chiying'); } },
    { ic: '购', name: '首购营销', k: '首购 firstbuy', run: function () { go('chiying', 'firstbuy'); } },
    { ic: '拦', name: '拦截底稿', k: '拦截 jielan', run: function () { go('chiying', 'jielan'); } },
    { ic: '异', name: '异动跟踪', k: '异动 yidong', run: function () { go('chiying', 'yidong'); } },
    { ic: '社', name: '社区内容', k: '社区 community 文章', run: function () { go('community', null); } },
    { ic: '数', name: '数据中心', k: '数据中心 组合 反弹', run: function () { go('datacenter', null); } },
    { ic: '推', name: '推产品', k: '推产品 push 文案 版式', run: function () { go('push', null); } },
    { ic: '材', name: '素材库', k: '素材 assets 图片', run: function () { go('assets', null); } },
    { ic: '版', name: '拼版画布', k: '拼版画布 画布 模板 多页面 canvas 设计', run: function () { go('canvas', null); } },
    { ic: '画', name: 'PS 画布', k: 'PS 画布 图层 蒙版 pscans 设计 PSD', run: function () { go('pscanvas', null); } },
    { ic: '夜', name: '皮肤：雨夜深炭', k: '皮肤 night 深色 夜间', run: function () { setSkin('night', true); } },
    { ic: '昼', name: '皮肤：白昼暖灰', k: '皮肤 day 浅色 白天', run: function () { setSkin('day', true); } },
    { ic: '蓝', name: '皮肤：经典蓝白', k: '皮肤 classic 蓝白 默认', run: function () { setSkin('classic', true); } },
    { ic: '流', name: '打开流程与待办', k: '流程 抽屉 待办', run: function () { closePalette(); openDrawer(); } },
    { ic: '设', name: 'AI / Wind 设置', k: '设置 ai wind 配置', run: function () { closePalette(); var b = $('#btn-ai-settings'); if (b) b.click(); } },
    { ic: '云', name: '云同步设置', k: '云同步 阿里云 备份 多台电脑', run: function () { closePalette(); var b = $('#btn-cloud-settings'); if (b) b.click(); } },
    { ic: '导', name: '使用指南', k: '指南 帮助 guide', run: function () { closePalette(); var b = $('#btnGuide'); if (b) b.click(); } }
  ];
  var palIdx = 0, palItems = [];

  function openPalette() {
    if ($('.st-palette-mask')) return;
    var mask = document.createElement('div');
    mask.className = 'st-palette-mask';
    mask.innerHTML =
      '<div class="st-palette" role="dialog" aria-modal="true">' +
        '<div class="st-palette-input">' +
          '<span style="color:var(--ink-4);font-size:14px">⌘</span>' +
          '<input id="st-pal-input" placeholder="搜索模块、动作或皮肤…" autocomplete="off">' +
          '<kbd>Esc</kbd>' +
        '</div>' +
        '<div class="st-palette-list" id="st-pal-list"></div>' +
        '<div class="st-palette-foot"><span>↑↓ 选择</span><span>Enter 执行</span><span style="margin-left:auto">博道电商平台</span></div>' +
      '</div>';
    document.body.appendChild(mask);
    var input = $('#st-pal-input');
    renderPalette('');
    input.addEventListener('input', function () { renderPalette(input.value); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); palIdx = Math.min(palIdx + 1, palItems.length - 1); paintPalette(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); palIdx = Math.max(palIdx - 1, 0); paintPalette(); }
      else if (e.key === 'Enter') { e.preventDefault(); var it = palItems[palIdx]; if (it) { closePalette(); it.run(); } }
      else if (e.key === 'Escape') { closePalette(); }
    });
    mask.addEventListener('click', function (e) { if (e.target === mask) closePalette(); });
    setTimeout(function () { input.focus(); }, 30);
  }
  function renderPalette(q) {
    q = (q || '').trim().toLowerCase();
    palItems = CMDS.filter(function (c) {
      return !q || (c.name + ' ' + c.k).toLowerCase().indexOf(q) >= 0;
    });
    palIdx = 0;
    paintPalette();
  }
  function paintPalette() {
    var list = $('#st-pal-list');
    if (!list) return;
    if (!palItems.length) { list.innerHTML = '<div class="st-palette-empty">没有匹配的动作</div>'; return; }
    list.innerHTML = palItems.map(function (c, i) {
      return '<button class="st-cmd ' + (i === palIdx ? 'on' : '') + '" type="button" data-i="' + i + '">' +
        '<i>' + esc(c.ic) + '</i><span>' + esc(c.name) + '</span>' +
        '<small>' + (i === palIdx ? 'Enter' : '') + '</small></button>';
    }).join('');
    $$('.st-cmd', list).forEach(function (b) {
      b.addEventListener('mouseenter', function () { palIdx = Number(b.dataset.i); paintPalette(); });
      b.addEventListener('click', function () { var it = palItems[Number(b.dataset.i)]; closePalette(); if (it) it.run(); });
    });
    var on = $('.st-cmd.on', list);
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }
  function closePalette() {
    var m = $('.st-palette-mask');
    if (m) m.remove();
  }

  /* ---------------- 流程抽屉 ---------------- */
  function openDrawer() {
    if ($('.st-drawer')) return;
    var mask = document.createElement('div');
    mask.className = 'st-drawer-mask';
    var d = document.createElement('aside');
    d.className = 'st-drawer';
    d.innerHTML =
      '<div class="st-drawer-head"><div><b>流程与待办</b><div><span>按流程推进今天的工作</span></div></div>' +
        '<button class="st-drawer-close" type="button" aria-label="关闭">×</button></div>' +
      '<div class="st-drawer-body">' +
        '<div class="st-drawer-sec"><b class="st-drawer-title">留存交付</b>' +
          '<div class="st-flow">' +
            flow(1, '写底稿', '底稿库新建 / 续写', 'chiying', 'chiying') +
            flow(2, '排长图', '长图渲染与版式检查', 'chiying', 'chiying') +
            flow(3, '导出交付', '浅色纸面导出', 'chiying', 'chiying') +
          '</div></div>' +
        '<div class="st-drawer-sec"><b class="st-drawer-title">推产品出稿</b>' +
          '<div class="st-flow">' +
            flow(1, '选模板', '产品与版式模板', 'push', null) +
            flow(2, '编辑文案', '卖点 / 数据 / 风险提示', 'push', null) +
            flow(3, '导出长图', '校验留白与字号', 'push', null) +
          '</div></div>' +
        '<div class="st-drawer-sec"><b class="st-drawer-title">今日待办（同步总览）</b>' +
          '<ul class="st-todo" id="st-drawer-todo"></ul></div>' +
        '<div class="st-drawer-sec"><b class="st-drawer-title">快捷键</b>' +
          '<div class="st-drawer-note">Ctrl K 打开命令面板 · Alt N 收起 / 展开左侧导航 · Alt 1~0 直接跳模块 · Esc 关闭面板与抽屉。</div></div>' +
      '</div>';
    document.body.appendChild(mask);
    document.body.appendChild(d);

    mask.addEventListener('click', closeDrawer);
    $('.st-drawer-close', d).addEventListener('click', closeDrawer);
    $$('[data-sys-tile]', d).forEach(function (el) {
      el.addEventListener('click', function () { go(el.dataset.sysTile, el.dataset.viewTile || null); });
    });
    var list = $('#st-drawer-todo');
    var arr = readTodos();
    list.innerHTML = arr.length ? arr.map(function (x) {
      return '<li class="' + (x.d ? 'done' : '') + '"><span class="st-check">✓</span><span>' + esc(x.t) + '</span></li>';
    }).join('') : '<li class="empty" style="font-size:12px">暂无待办</li>';
  }
  function closeDrawer() {
    var m = $('.st-drawer-mask'); if (m) m.remove();
    var d = $('.st-drawer'); if (d) d.remove();
  }

  /* ---------------- 快捷键 ----------------
     Ctrl K 命令面板 · Alt N 收起/展开侧边栏 · Alt 1~0 直接跳模块（收起导航时也能切） */
  var HOTKEYS = ['street', 'chiying', 'firstbuy', 'jielan', 'yidong', 'push', 'assets', 'community', 'datacenter', 'canvas'];
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      openPalette();
    } else if (e.altKey && (e.key === 'n' || e.key === 'N')) {
      e.preventDefault();
      toggleNav();
    } else if (e.altKey && /^[0-9]$/.test(e.key)) {
      var key = HOTKEYS[e.key === '0' ? 9 : Number(e.key) - 1];
      var btn = key && $('.st-nav-item[data-nav-key="' + key + '"]');
      if (btn) { e.preventDefault(); navTo(btn); }
    } else if (e.key === 'Escape') {
      closePalette();
      closeDrawer();
      setSidebarOpen(false);
    }
  });

  /* ---------------- 启动 ---------------- */
  function boot() {
    applySkin(read(SKIN_KEY) || document.documentElement.dataset.streetSkin || 'day');
    buildShell();
    buildMarket();
    buildToday();
    installLightZoneHook();
    installNavHook();
    setNavCollapsed(read(NAV_KEY) === 'collapsed', false);
    var vis = document.querySelector('.view.on');
    var vname = vis ? vis.id.replace('view-', '') : 'street';
    syncLightZone(vname === 'street' || vname === 'today' ? 'street' : vname);
    markNav(KEY_BY_VIEW[vname] || 'street');
    setCrumb(NAV_TITLE[vname] || '运营总览');
    initMomoSync();
    loadData();
    setInterval(loadData, 30000);
    loadMarket();
    setInterval(loadMarket, 20000);
    // 首次进入街区直接落地运营总览；之后记住用户上次所在板块
    if (!read('street.seen')) {
      store('street.seen', '1');
      go('street', 'street');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
