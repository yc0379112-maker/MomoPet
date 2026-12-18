/* 全站统一 UI 基础层（无依赖）
   - UI.toast：统一提示，支持撤销 action
   - UI.confirm：Promise 化确认框，支持危险操作二次输入
   - UI.palette：Ctrl/Cmd+K 命令面板 + 最近使用
   - UI.skeletonCards：列表骨架屏
   同时接管 window.__toast / window.alert，让历史模块立即获得统一反馈。 */
(function () {
  'use strict';

  var RECENT_KEY = 'ui_recent_cmds';
  var MAX_RECENT = 8;
  var toastHost = null;
  var liveToasts = [];

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normType(t) {
    var s = String(t || '').toLowerCase();
    if (s === 'ok' || s === 'success') return 'ok';
    if (s === 'err' || s === 'error' || s === 'danger') return 'err';
    if (s === 'warn' || s === 'warning') return 'warn';
    return '';
  }

  function iconOf(type) {
    if (type === 'ok') return '✓';
    if (type === 'err') return '!';
    if (type === 'warn') return '!';
    return 'i';
  }

  /* ---------------------------- Toast ---------------------------- */

  function ensureToastHost() {
    if (toastHost && toastHost.parentNode) return toastHost;
    toastHost = document.getElementById('uiToasts');
    if (!toastHost) {
      toastHost = el('div', 'ui-toasts');
      toastHost.id = 'uiToasts';
      toastHost.setAttribute('role', 'status');
      toastHost.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastHost);
    }
    return toastHost;
  }

  function dismissToast(node, immediate) {
    if (!node || node.__closing) return;
    node.__closing = true;
    if (node.__timer) clearTimeout(node.__timer);
    if (immediate) {
      if (node.parentNode) node.parentNode.removeChild(node);
      liveToasts = liveToasts.filter(function (x) { return x !== node; });
      return;
    }
    node.classList.add('is-out');
    setTimeout(function () {
      if (node.parentNode) node.parentNode.removeChild(node);
      liveToasts = liveToasts.filter(function (x) { return x !== node; });
    }, 200);
  }

  function toast(msg, opts) {
    var o = typeof opts === 'string' ? { type: opts } : (opts || {});
    var type = normType(o.type);
    var text = String(msg == null ? '' : msg);
    if (!text) return null;
    var host = ensureToastHost();
    while (liveToasts.length >= 4) dismissToast(liveToasts[0], true);

    var node = el('div', 'ui-toast' + (type ? ' is-' + type : ''));
    var icon = el('span', 'ui-toast-icon', iconOf(type));
    var body = el('div', 'ui-toast-msg');
    body.textContent = text;
    node.appendChild(icon);
    node.appendChild(body);

    var action = o.action && o.action.label ? o.action : null;
    if (action) {
      var act = el('button', 'ui-toast-action');
      act.type = 'button';
      act.textContent = action.label;
      act.addEventListener('click', function () {
        dismissToast(node);
        try { if (typeof action.onClick === 'function') action.onClick(); } catch (e) { console.error(e); }
      });
      node.appendChild(act);
    }

    var x = el('button', 'ui-toast-x', '×');
    x.type = 'button';
    x.title = '关闭';
    x.addEventListener('click', function () { dismissToast(node); });
    node.appendChild(x);

    var duration = Number(o.duration);
    if (!isFinite(duration) || duration <= 0) duration = action ? 6500 : 3600;
    if (o.sticky) duration = 0;
    if (duration) {
      var bar = el('span', 'ui-toast-bar');
      bar.style.animationDuration = duration + 'ms';
      node.appendChild(bar);
    }

    host.appendChild(node);
    liveToasts.push(node);

    if (duration) {
      var remain = duration;
      var startedAt = Date.now();
      var arm = function () {
        startedAt = Date.now();
        node.__timer = setTimeout(function () { dismissToast(node); }, remain);
      };
      arm();
      node.addEventListener('mouseenter', function () {
        if (!node.__timer) return;
        clearTimeout(node.__timer);
        node.__timer = null;
        remain = Math.max(400, remain - (Date.now() - startedAt));
      });
      node.addEventListener('mouseleave', function () {
        if (node.__closing || !remain) return;
        arm();
      });
    }
    return node;
  }

  /* ---------------------------- Confirm ---------------------------- */

  function confirmDialog(opts) {
    var o = typeof opts === 'string' ? { message: opts } : (opts || {});
    return new Promise(function (resolve) {
      var mask = el('div', 'ui-mask');
      var panel = el('div', 'ui-dialog');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');

      var title = o.title || '确认操作';
      var head = el('h3');
      head.textContent = title;
      panel.appendChild(head);

      if (o.message) {
        var p = el('p');
        p.textContent = String(o.message);
        panel.appendChild(p);
      }
      if (o.detail) {
        var d = el('div', 'ui-dialog-detail');
        d.textContent = String(o.detail);
        panel.appendChild(d);
      }

      var input = null;
      if (o.requireText) {
        input = el('input', 'ui-dialog-input');
        input.type = 'text';
        input.placeholder = '输入「' + o.requireText + '」以确认';
        panel.appendChild(input);
        var note = el('div', 'ui-dialog-note', '这个操作不可撤销，请输入指定文字后再继续。');
        panel.appendChild(note);
      }

      var foot = el('div', 'ui-dialog-foot');
      var cancel = el('button', 'ui-btn is-ghost');
      cancel.type = 'button';
      cancel.textContent = o.cancelText || '取消';
      var ok = el('button', 'ui-btn ' + (o.danger ? 'is-danger' : 'is-primary'));
      ok.type = 'button';
      ok.textContent = o.confirmText || '确定';
      foot.appendChild(cancel);
      foot.appendChild(ok);
      panel.appendChild(foot);

      mask.appendChild(panel);
      document.body.appendChild(mask);

      var done = false;
      function finish(v) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(v);
      }
      function tryOk() {
        if (input) {
          var want = String(o.requireText);
          if (input.value.trim() !== want) {
            input.classList.remove('is-error');
            void input.offsetWidth;
            input.classList.add('is-error');
            input.focus();
            return;
          }
        }
        finish(true);
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); finish(false); return; }
        if (e.key === 'Tab') {
          var f = [cancel, ok].concat(input ? [input] : []);
          var i = f.indexOf(document.activeElement);
          e.preventDefault();
          var next = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i >= f.length - 1 ? 0 : i + 1);
          f[next].focus();
        }
      }

      cancel.addEventListener('click', function () { finish(false); });
      ok.addEventListener('click', tryOk);
      mask.addEventListener('click', function (e) { if (e.target === mask) finish(false); });
      if (input) input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); tryOk(); } });
      document.addEventListener('keydown', onKey, true);
      setTimeout(function () {
        if (input) input.focus();
        else if (o.danger) cancel.focus();
        else ok.focus();
      }, 30);
    });
  }

  /* ---------------------------- 骨架屏 ---------------------------- */

  function skeletonCards(n) {
    var count = Math.max(1, Math.min(12, Number(n) || 5));
    var rows = [];
    for (var i = 0; i < count; i += 1) {
      rows.push('<div class="ui-skeleton-card">' +
        '<div class="ui-skeleton-line h16 w40"></div>' +
        '<div class="ui-skeleton-line w80"></div>' +
        '<div class="ui-skeleton-line w60"></div>' +
        '</div>');
    }
    return '<div class="ui-skeleton-list" aria-hidden="true">' + rows.join('') + '</div>';
  }

  /* ---------------------------- 最近使用 ---------------------------- */

  function readRecent() {
    try {
      var raw = localStorage.getItem(RECENT_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter(function (x) { return typeof x === 'string'; }).slice(0, MAX_RECENT) : [];
    } catch (e) { return []; }
  }

  function addRecent(id) {
    if (!id) return;
    var arr = readRecent().filter(function (x) { return x !== id; });
    arr.unshift(id);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(arr.slice(0, MAX_RECENT))); } catch (e) { /* 忽略 */ }
  }

  /* ---------------------------- 命令面板 ---------------------------- */

  var palette = null;
  var paletteState = { open: false, items: [], active: 0, query: '', visible: [] };

  function clickWhenReady(id, tries) {
    var left = typeof tries === 'number' ? tries : 20;
    var node = document.getElementById(id);
    if (node) { node.click(); return; }
    if (left <= 0) return;
    setTimeout(function () { clickWhenReady(id, left - 1); }, 100);
  }

  function builtinCommands() {
    return [
      { id: 'nav-chiying', title: '做持营 · 留存', group: '导航', keywords: 'liucun 留存 底稿 长图', hint: '底稿库 / 长图渲染', run: function () { window.switchSystem('chiying'); window.switchView('chiying'); } },
      { id: 'nav-firstbuy', title: '做持营 · 首购', group: '导航', keywords: 'shougou 首购 底稿', hint: '底稿库 / 长图渲染', run: function () { window.switchSystem('chiying'); window.switchView('firstbuy'); } },
      { id: 'nav-jielan', title: '做持营 · 拦截（蓝底工坊）', group: '导航', keywords: 'jielan 拦截 蓝底 生成 重绘 参考图', hint: '生成 / 重绘 / 参考图 / 背景替换', run: function () { window.switchSystem('chiying'); window.switchView('jielan'); } },
      { id: 'nav-yidong', title: '做持营 · 异动点评图', group: '导航', keywords: 'yidong 异动 点评 事件 后市', hint: '今天发生了什么 / 后市怎么看', run: function () { window.switchSystem('chiying'); window.switchView('yidong'); } },
      { id: 'nav-push', title: '推产品 · 长图楼层', group: '导航', keywords: 'tuichanpin push 长图 楼层 组件', hint: '楼层搭建 / 模板 / 导出', run: function () { window.switchSystem('push'); } },
      { id: 'nav-assets', title: '素材库', group: '导航', keywords: 'sucai 素材 图片 组件 风格', hint: '图片 / 组件 / 风格', run: function () { window.switchSystem('assets'); } },
      { id: 'nav-canvas', title: '拼版画布', group: '导航', keywords: 'canvas 拼版 画布 自由', hint: '自由拖拽 / 多画板 / 导出', run: function () { window.switchSystem('canvas'); } },
      { id: 'nav-pscanvas', title: 'PS 画布', group: '导航', keywords: 'pscanvas ps 画布 图层 蒙版 psd', hint: '图层 / 蒙版 / PSD 导入 / AI 能力', run: function () { window.switchSystem('pscanvas'); } },
      { id: 'nav-datacenter', title: '数据中心', group: '导航', keywords: 'shuju 数据 定投 组合 反弹', hint: '定投 / 组合 / 反弹测算', run: function () { window.switchSystem('datacenter'); } },
      { id: 'nav-community', title: '社区 · 栏目内容', group: '导航', keywords: 'shequ 社区 栏目 文章 生成 打分', hint: '文章库 / 知识库 / 生成助手', run: function () { window.switchSystem('community'); } },

      { id: 'act-import-cy', title: '导入留存底稿', group: '动作', keywords: 'daoru 导入 留存 docx 底稿', hint: '上传 Word 底稿', run: function () { window.switchSystem('chiying'); window.switchView('chiying'); clickWhenReady('btnCyImport'); } },
      { id: 'act-import-fb', title: '导入首购底稿', group: '动作', keywords: 'daoru 导入 首购 docx 底稿', hint: '上传 Word 底稿', run: function () { window.switchSystem('chiying'); window.switchView('firstbuy'); clickWhenReady('btnFbImport'); } },
      { id: 'act-upload-asset', title: '上传素材', group: '动作', keywords: 'shangchuan 上传 素材 图片', hint: '图片素材库', run: function () { window.switchSystem('assets'); clickWhenReady('asUploadBtn'); } },
      { id: 'act-new-canvas', title: '打开我的画布', group: '动作', keywords: 'huabu 画布 新建 打开', hint: '拼版画布工程列表', run: function () { window.switchSystem('canvas'); clickWhenReady('cvProjectBtn'); } },
      { id: 'act-push-docs', title: '推产品 · 长图工作台', group: '动作', keywords: 'changtu 长图 文档 新建 打开', hint: '新建 / 打开 / 历史版本', run: function () { window.switchSystem('push'); clickWhenReady('pushDocs'); } },
      { id: 'act-push-trash', title: '推产品 · 回收站', group: '动作', keywords: 'huishou 回收站 删除 恢复 长图', hint: '恢复 / 彻底删除长图', run: function () { window.switchSystem('push'); clickWhenReady('pushTpl'); } },

      { id: 'set-ai', title: 'AI 配置', group: '设置', keywords: 'ai 模型 api key 配置', hint: '图像模型 / 文本模型 / Wind', run: function () { if (window.AISettings && window.AISettings.open) window.AISettings.open(); } },
      { id: 'set-cloud', title: '云同步', group: '设置', keywords: 'yun 云同步 阿里云 备份', hint: '多台电脑共用数据', run: function () { if (window.CloudSetup && window.CloudSetup.open) window.CloudSetup.open(); } },
      { id: 'help-guide', title: '使用指南', group: '设置', keywords: 'bangzhu 帮助 指南 怎么用', hint: '五个板块与常用流程', run: function () { if (window.openGuide) window.openGuide(true); } }
    ];
  }

  var commands = builtinCommands();
  function registerCommands(list) {
    if (!Array.isArray(list)) return;
    list.forEach(function (c) {
      if (!c || !c.id) return;
      var i = commands.findIndex(function (x) { return x.id === c.id; });
      if (i >= 0) commands[i] = c;
      else commands.push(c);
    });
    if (paletteState.open) renderPalette();
  }

  function scoreCommand(cmd, q) {
    var hay = (cmd.title + ' ' + (cmd.keywords || '') + ' ' + (cmd.group || '')).toLowerCase();
    var idx = hay.indexOf(q);
    if (idx >= 0) return 100 - Math.min(60, idx);
    var parts = q.split(/\s+/).filter(Boolean);
    if (parts.length && parts.every(function (p) { return hay.indexOf(p) >= 0; })) return 40;
    return -1;
  }

  function buildPalette() {
    if (palette) return palette;
    var mask = el('div', 'ui-palette-mask');
    mask.id = 'uiPalette';
    var panel = el('div', 'ui-palette');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '命令面板');

    var head = el('div', 'ui-palette-head');
    head.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.6-3.6"></path></svg>';
    var input = el('input', 'ui-palette-input');
    input.type = 'text';
    input.placeholder = '搜索功能、页面或动作…';
    input.autocomplete = 'off';
    input.spellcheck = false;
    head.appendChild(input);
    var kbd = el('span', 'ui-palette-kbd', 'Esc');
    head.appendChild(kbd);
    panel.appendChild(head);

    var list = el('div', 'ui-palette-list');
    list.id = 'uiPaletteList';
    panel.appendChild(list);

    var foot = el('div', 'ui-palette-foot');
    foot.innerHTML = '<span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 执行</span><span><kbd>Esc</kbd> 关闭</span>';
    panel.appendChild(foot);

    mask.appendChild(panel);
    document.body.appendChild(mask);
    mask.style.display = 'none';

    mask.addEventListener('click', function (e) { if (e.target === mask) closePalette(); });
    input.addEventListener('input', function () {
      paletteState.query = input.value.trim();
      renderPalette();
    });
    input.addEventListener('keydown', onPaletteKey);
    list.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.ui-palette-item') : null;
      if (!btn) return;
      var i = Number(btn.getAttribute('data-idx'));
      if (isFinite(i)) runVisible(i);
    });
    list.addEventListener('mousemove', function (e) {
      var btn = e.target.closest ? e.target.closest('.ui-palette-item') : null;
      if (!btn) return;
      var i = Number(btn.getAttribute('data-idx'));
      if (isFinite(i) && i !== paletteState.active) {
        paletteState.active = i;
        paintActive();
      }
    });

    palette = { mask: mask, panel: panel, input: input, list: list };
    return palette;
  }

  function onPaletteKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); closePalette(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); return; }
    if (e.key === 'Enter') { e.preventDefault(); runVisible(paletteState.active); return; }
    if (e.key === 'Tab') { e.preventDefault(); }
  }

  function moveActive(delta) {
    var n = paletteState.visible.length;
    if (!n) return;
    paletteState.active = (paletteState.active + delta + n * 2) % n;
    paintActive();
    var list = palette && palette.list;
    if (!list) return;
    var node = list.querySelector('.ui-palette-item[data-idx="' + paletteState.active + '"]');
    if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
  }

  function paintActive() {
    if (!palette) return;
    Array.prototype.forEach.call(palette.list.querySelectorAll('.ui-palette-item'), function (n) {
      n.classList.toggle('is-active', Number(n.getAttribute('data-idx')) === paletteState.active);
    });
  }

  function runVisible(i) {
    var cmd = paletteState.visible[i];
    if (!cmd) return;
    addRecent(cmd.id);
    closePalette();
    setTimeout(function () {
      try { cmd.run(); } catch (e) { console.error(e); toast('执行失败：' + (e.message || e), { type: 'err' }); }
    }, 30);
  }

  function renderPalette() {
    if (!palette) return;
    var q = paletteState.query.toLowerCase();
    var groupOrder = ['最近使用', '导航', '动作', '设置'];
    var groups = {};

    if (!q) {
      readRecent().forEach(function (id) {
        var cmd = commands.find(function (x) { return x.id === id; });
        if (cmd) {
          groups['最近使用'] = groups['最近使用'] || [];
          groups['最近使用'].push(cmd);
        }
      });
    }

    var matched = commands.slice();
    if (q) {
      matched = matched.map(function (c) { return { c: c, s: scoreCommand(c, q) }; })
        .filter(function (x) { return x.s >= 0; })
        .sort(function (a, b) { return b.s - a.s; })
        .map(function (x) { return x.c; });
    }
    matched.forEach(function (c) {
      groups[c.group || '其它'] = groups[c.group || '其它'] || [];
      groups[c.group || '其它'].push(c);
    });

    var seen = {};
    var html = [];
    var visible = [];
    groupOrder.concat(Object.keys(groups).filter(function (g) { return groupOrder.indexOf(g) < 0; })).forEach(function (g) {
      var arr = (groups[g] || []).filter(function (c) {
        if (seen[c.id]) return false;
        seen[c.id] = 1;
        return true;
      });
      if (!arr.length) return;
      html.push('<div class="ui-palette-group">' + esc(g) + '</div>');
      arr.forEach(function (c) {
        var idx = visible.length;
        visible.push(c);
        html.push('<button type="button" class="ui-palette-item" data-idx="' + idx + '">' +
          '<b>' + esc(c.title) + '</b>' +
          (c.hint ? '<span>' + esc(c.hint) + '</span>' : '') +
          '</button>');
      });
    });
    if (!visible.length) {
      html.push('<div class="ui-palette-empty">没有匹配的命令，换个关键词试试</div>');
    }
    palette.list.innerHTML = html.join('');
    paletteState.visible = visible;
    if (paletteState.active >= visible.length) paletteState.active = 0;
    if (visible.length && paletteState.active < 0) paletteState.active = 0;
    paintActive();
  }

  function openPalette() {
    buildPalette();
    paletteState.open = true;
    paletteState.query = '';
    paletteState.active = 0;
    palette.input.value = '';
    palette.mask.style.display = 'flex';
    renderPalette();
    setTimeout(function () { palette.input.focus(); }, 20);
  }

  function closePalette() {
    if (!palette || !paletteState.open) return;
    paletteState.open = false;
    palette.mask.style.display = 'none';
  }

  function togglePalette() {
    if (paletteState.open) closePalette();
    else openPalette();
  }

  /* ---------------------------- 全局键盘 ---------------------------- */

  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var key = String(e.key || '').toLowerCase();
    if (mod && key === 'k') {
      e.preventDefault();
      togglePalette();
      return;
    }
    if (e.key === '/' && !paletteState.open) {
      var ae = document.activeElement;
      var tag = ae ? String(ae.tagName || '').toLowerCase() : '';
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (ae && ae.isContentEditable);
      if (typing) return;
      var view = document.querySelector('.view.on');
      var search = view ? view.querySelector('input[type="search"], input[id$="Search"], input[id$="search"]') : null;
      if (search) {
        e.preventDefault();
        search.focus();
      }
    }
  });

  /* ---------------------------- 接管历史接口 ---------------------------- */

  window.UI = {
    toast: toast,
    confirm: confirmDialog,
    skeletonCards: skeletonCards,
    palette: { open: openPalette, close: closePalette, toggle: togglePalette, register: registerCommands },
    recent: { add: addRecent, list: readRecent }
  };

  // 让已有模块里的 toast 封装直接走统一提示
  window.__toast = function (msg, type) { return toast(msg, { type: type }); };

  // alert 是非阻塞提示，直接替换成统一 Toast；confirm 保持原生，逐步迁移
  window.alert = function (msg) {
    try { console.warn('[alert]', msg); } catch (e) { /* 忽略 */ }
    toast(String(msg == null ? '' : msg), { type: 'warn', duration: 5200 });
  };
})();
