/*!
 * free-replica.js — 「图片复刻 · 自由版式」内核
 *
 * 图片复刻的产物不再是一份只能塞进六种内置类型的 IR，而是一段模型写的
 * 自包含 HTML（含内联 SVG）。本模块负责四件事：
 *   1. 渲染隔离：把 HTML 放进同源 iframe 里画出来，画布固定宽（默认 1080），
 *      整体按容器宽度缩放，页面自身的样式进不去、它也漏不出来。
 *   2. 绝对定位化：进入编辑态时遍历所有「单元」，把当前量到的位置与尺寸
 *      改写成绝对坐标。不管模型用的是 flex / grid / SVG，画完都变成一堆
 *      带坐标的盒子，于是任何版式都能逐个拖动。
 *   3. 编辑层：点选、悬停、拖动、八向缩放、双击改字、属性读写、图层顺序、
 *      删除 / 复制、撤销 / 重做。
 *   4. 导出：把计算样式「烘焙」成内联样式，脱离 iframe 与 <style> 也能原样画出来；
 *      另提供整画布截图（foreignObject 序列化），用于比对与缩略图。
 *
 * 对外：window.FreeReplica = { sanitize, extractHtml, mount }
 *   mount(host, html, { width, maxWidth, maxScale }) → 控制器
 */
(function () {
  'use strict';
  if (window.FreeReplica) return;

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var SKIP = { SCRIPT: 1, STYLE: 1, LINK: 1, META: 1, TITLE: 1, BASE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1 };
  var INLINE = { SPAN: 1, B: 1, I: 1, STRONG: 1, EM: 1, U: 1, S: 1, SMALL: 1, A: 1, BR: 1, MARK: 1, LABEL: 1, WBR: 1 };
  var SVG_SKIP = { defs: 1, clipPath: 1, mask: 1, pattern: 1, marker: 1, linearGradient: 1, radialGradient: 1, filter: 1, style: 1, title: 1, desc: 1, symbol: 1, metadata: 1, foreignObject: 1, script: 1 };
  var SVG_SHAPE = { rect: 1, circle: 1, ellipse: 1, line: 1, polyline: 1, polygon: 1, path: 1, text: 1, image: 1, use: 1 };
  var HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  var CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };

  /* 导出时烘焙到内联样式上的属性：只挑影响「画出来长什么样」的 */
  var BAKE_HTML = [
    'position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
    'box-sizing', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'display', 'flex-direction', 'justify-content', 'align-items', 'align-content', 'flex-wrap', 'gap', 'order', 'flex-grow', 'flex-shrink',
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-break', 'white-space',
    'color', 'text-align', 'text-decoration-line', 'text-indent', 'text-shadow', 'vertical-align',
    'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
    'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
    'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
    'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
    'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
    'box-shadow', 'opacity', 'overflow', 'transform', 'z-index', 'object-fit'
  ];
  var BAKE_SVG = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'paint-order'];
  /* 顶层 <svg>（直接挂在 HTML 里的那一个）除了画法属性，还必须把**布局属性**一起烘掉。
     复刻出来的图形常常把 position:absolute 写在 <style> 块里、left/top 写在 inline style 上；
     保存时 <style> 整块被摘掉，而 BAKE_SVG 里没有 position/left/top/width/height，
     于是图形退化成文档流里的 inline 元素 —— 编辑器里好好的，存进组件库就「只剩文字、图形全丢」。
     SVG 内部的子图元（rect/path/...）坐标全在属性上，不需要这张表。 */
  var BAKE_SVG_ROOT = [
    'position', 'left', 'top', 'right', 'bottom', 'width', 'height',
    'min-width', 'min-height', 'max-width', 'max-height', 'box-sizing',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'display', 'overflow', 'vertical-align', 'transform', 'z-index'
  ].concat(BAKE_SVG);
  /* 这些值写进 inline style 等于把布局钉死或直接失效（SVG 根的 width:auto 会让图形塌掉） */
  var BAKE_SVG_ROOT_SKIP = {
    width: { auto: 1, none: 1 }, height: { auto: 1, none: 1 },
    'min-width': { auto: 1 }, 'min-height': { auto: 1 },
    'max-width': { none: 1 }, 'max-height': { none: 1 },
    left: { auto: 1 }, top: { auto: 1 }, right: { auto: 1 }, bottom: { auto: 1 },
    transform: { none: 1 },
    'vertical-align': { baseline: 1 }
  };

  var uidCounter = 0;
  function nextUid() { uidCounter += 1; return 'u' + uidCounter.toString(36) + Date.now().toString(36).slice(-3); }
  function el(tag, cls) { var n = document.createElement(tag); if (cls) n.className = cls; return n; }
  function round2(v) { return Math.round(v * 100) / 100; }
  function round4(v) { return Math.round(v * 10000) / 10000; }
  function px(v) { return round2(v) + 'px'; }
  function isSvgNode(n) { return !!(n && n.namespaceURI === SVG_NS); }
  function kids(n) { return Array.prototype.slice.call(n.children || []); }
  function each(list, fn) { for (var i = 0; i < list.length; i += 1) fn(list[i], i); }
  function inSvg(n) { while (n && n.nodeType === 1) { if (n.namespaceURI === SVG_NS) return true; n = n.parentNode; } return false; }

  /* ============================== 净化 ============================== */
  function purify(root) {
    each(root.querySelectorAll('script, iframe, object, embed, base, frame, frameset, applet, form, link[rel="stylesheet"], link[rel="import"], link[rel="preload"], meta[http-equiv]'), function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    each(root.querySelectorAll('*'), function (n) {
      if (n.nodeType !== 1) return;
      for (var i = n.attributes.length - 1; i >= 0; i -= 1) {
        var a = n.attributes[i];
        var name = a.name.toLowerCase();
        var v = String(a.value || '').replace(/[\s\u0000-\u001f]/g, '');
        if (name.indexOf('on') === 0 && name.length > 2) n.removeAttribute(a.name);
        else if (/^(javascript|vbscript|data:text\/html):/i.test(v)) n.removeAttribute(a.name);
        else if ((name === 'href' || name === 'src' || name === 'xlink:href') && v && v.charAt(0) !== '#' && !/^data:(image|font)/i.test(v)) {
          n.removeAttribute(a.name);
        }
      }
      if (n.tagName === 'STYLE') {
        n.textContent = String(n.textContent || '')
          .replace(/@import[^;]*;/g, '')
          .replace(/url\(\s*['"]?(?!#|data:)[^)]*\)/g, 'url(#)');
      }
    });
  }

  function sanitize(html) {
    var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    purify(doc);
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }

  /* 从模型输出里取出 HTML。返回 { ok, html, truncated, error } */
  function extractHtml(text) {
    var s = String(text || '').replace(/```[a-zA-Z0-9_-]*\s*/g, '').replace(/```/g, '');
    var lo = s.indexOf('<!DOCTYPE');
    if (lo < 0) lo = s.indexOf('<!doctype');
    var hi = s.indexOf('<html');
    var start = lo >= 0 ? lo : hi;
    if (start < 0) {
      var first = s.indexOf('<');
      if (first < 0) return { ok: false, error: '模型没有返回 HTML 代码' };
      start = first;
    }
    s = s.slice(start).trim();
    var truncated = false;
    if (/^<!doctype|^<html/i.test(s)) {
      var end = s.toLowerCase().lastIndexOf('</html>');
      if (end < 0) truncated = true;
      else s = s.slice(0, end + 7);
    } else {
      /* 片段：去掉零散的 html/head/body 标签，包成完整文档 */
      s = s.replace(/<\/?(html|head|body)[^>]*>/gi, '');
      s = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0">' + s + '</body></html>';
    }
    var doc = new DOMParser().parseFromString(s, 'text/html');
    var nodes = doc.body ? doc.body.querySelectorAll('*').length : 0;
    var textLen = doc.body ? doc.body.textContent.trim().length : 0;
    if (!doc.body || (nodes < 2 && textLen < 2)) return { ok: false, error: '模型返回的 HTML 是空的' };
    purify(doc);
    return { ok: true, html: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML, truncated: truncated };
  }

  function withCsp(html) {
    var csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:;">';
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, function (m) { return m + '<meta charset="utf-8">' + csp; });
    return '<meta charset="utf-8">' + csp + html;
  }

  var PARENT_CSS = [
    '.fr-wrap{position:relative;margin:0 auto;overflow:hidden}',
    '.fr-scale{transform-origin:0 0;position:relative}',
    '.fr-frame{display:block;border:0;background:#fff;}',
    '.fr-pop{position:fixed;z-index:100050;background:#fff;border:1px solid #D9DEE8;border-radius:10px;box-shadow:0 10px 30px rgba(20,30,60,.18);padding:8px;width:300px;}',
    '.fr-pop textarea{display:block;width:100%;min-height:64px;max-height:260px;resize:vertical;border:1px solid #D9DEE8;border-radius:8px;padding:6px 8px;font:13px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1F2329;background:#fff;outline:none;}',
    '.fr-pop textarea:focus{border-color:#2F6FED;}',
    '.fr-pop-bar{display:flex;gap:6px;justify-content:flex-end;margin-top:6px;}',
    '.fr-pop-hint{color:#8A919F;font-size:12px;margin-right:auto;align-self:center;}',
    '.fr-pop button{border:1px solid #D9DEE8;background:#fff;border-radius:6px;padding:3px 10px;font-size:12px;cursor:pointer;color:#1F2329;}',
    '.fr-pop button.is-pri{background:#2F6FED;border-color:#2F6FED;color:#fff;}'
  ].join('');

  var FRAME_CSS = [
    '[data-fr-overlay], [data-fr-overlay] *{box-sizing:border-box;}',
    '[data-fr-overlay]{position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483647;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;}',
    '.fr-hb{position:absolute;border:1px solid #4C8DFF;pointer-events:none;display:none;}',
    '.fr-sb{position:absolute;border:1.5px solid #2F6FED;pointer-events:none;display:none;}',
    '.fr-lb{position:absolute;left:-1.5px;top:0;pointer-events:none;background:#2F6FED;color:#fff;font-size:12px;line-height:18px;padding:0 6px;border-radius:0 0 4px 4px;white-space:nowrap;transform:translateY(-100%);}',
    '.fr-h{position:absolute;background:#fff;border:1.5px solid #2F6FED;border-radius:2px;pointer-events:auto;}',
    '.fr-lbsel{position:absolute;border:1.5px dashed #F08A24;border-radius:3px;background:rgba(240,138,36,.08);pointer-events:none;display:none;}',
    'img{-webkit-user-drag:none;}',
    '[data-fr-id].fr-text-edit{outline:1.5px dashed #2F6FED !important;outline-offset:2px;cursor:text !important;user-select:text !important;}'
  ].join('');

  function ensureStyle() {
    if (document.getElementById('fr-parent-style')) return;
    var st = document.createElement('style');
    st.id = 'fr-parent-style';
    st.textContent = PARENT_CSS;
    document.head.appendChild(st);
  }

  /* ============================== 控制器 ============================== */
  function Ctl(host, html, opt) {
    ensureStyle();
    this.host = host;
    this.html = html;
    this.opt = opt || {};
    /* preserveFlow：源 HTML 是「正常文档流」写出来的（卡片皮就是这种），进编辑态
       会把每个单元改写成绝对定位，保存时若原样烘焙，整张卡的流式布局就没了。
       打开这个开关后：没被用户动过的单元，保存时恢复它进编辑态之前的内联样式，
       往返一次等于什么都没改；只有真正拖过 / 缩过 / 改过字的单元才保留新几何。 */
    this.preserveFlow = !!this.opt.preserveFlow;
    this.W = Math.max(240, this.opt.width || 1080);
    this.H = 600;
    this.scale = 1;
    this.editing = false;
    this.sel = null;
    this.units = [];
    this.byId = {};
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = {};
    this.dead = false;

    this.wrap = el('div', 'fr-wrap');
    this.box = el('div', 'fr-scale');
    this.frame = document.createElement('iframe');
    this.frame.className = 'fr-frame';
    this.frame.setAttribute('title', '复刻画布');
    this.frame.setAttribute('scrolling', 'no');
    this.frame.style.width = this.W + 'px';
    this.frame.style.height = this.H + 'px';
    this.box.appendChild(this.frame);
    this.wrap.appendChild(this.box);
    host.appendChild(this.wrap);

    var self = this;
    this.ready = new Promise(function (resolve) { self._resolveReady = resolve; });
    /* resize 走防抖：拖窗口边缘时 resize 会连着来几十次，每次都 fit 会让画布
       反复重排、选框乱跳。等停下来再算一次。 */
    this._onResize = function () {
      if (self._fitTimer) clearTimeout(self._fitTimer);
      self._fitTimer = setTimeout(function () { self._fitTimer = null; self.fit(); }, 120);
    };
    window.addEventListener('resize', this._onResize);
    this.frame.addEventListener('load', function () { self._onLoad(); });
    this.frame.srcdoc = withCsp(html);
  }

  Ctl.prototype.emit = function (evt, payload) {
    var list = this.listeners[evt];
    if (!list) return;
    for (var i = 0; i < list.length; i += 1) {
      try { list[i](payload); } catch (e) { /* 监听器出错不影响内核 */ }
    }
  };
  Ctl.prototype.on = function (evt, fn) {
    (this.listeners[evt] = this.listeners[evt] || []).push(fn);
    return this;
  };
  Ctl.prototype.inFrame = function () { return !!(this.doc && !this.dead); };

  Ctl.prototype._onLoad = function () {
    if (this.dead) return;
    var doc = this.frame.contentDocument;
    var win = this.frame.contentWindow;
    if (!doc || !doc.body) { this._resolveReady({ ok: false, error: '画布文档加载失败' }); return; }
    this.doc = doc;
    this.win = win;
    /* 契约要求 body 无边距；即便模型写了居中边距也以画布左上角为原点 */
    doc.body.style.margin = '0';
    doc.documentElement.style.overflow = 'hidden';
    var self = this;
    var settled = false;
    var settle = function () {
      if (self.dead || settled) return;
      settled = true;
      /* 图表层已经画得出来的文字 / 引线 / 圆点，先在这里删掉再量高度，
         否则重复层会一并算进画布高度，且用户进编辑态看到的就是重复内容 */
      dedupeChartLabels(doc.body);
      self.measure();
      self.fit();
      if (self.editing) self._refreshOverlay();
      self._resolveReady({ ok: true, width: self.W, height: self.H });
    };
    var pending = 0;
    each(doc.images, function (im) {
      if (im.complete) return;
      pending += 1;
      im.addEventListener('load', doneOne);
      im.addEventListener('error', doneOne);
    });
    function doneOne() { pending -= 1; if (pending <= 0) later(); }
    function later() {
      var p = (doc.fonts && doc.fonts.ready) ? doc.fonts.ready : Promise.resolve();
      p.then(function () {
        return win.requestAnimationFrame ? new Promise(function (r) { win.requestAnimationFrame(function () { win.requestAnimationFrame(r); }); }) : null;
      }).then(settle).catch(settle);
    }
    /* 最多等图片 2.5 秒，到点先按当前状态定尺寸，图片到了再重量一次 */
    if (pending > 0) setTimeout(function () { pending = 0; later(); }, 2500);
    else later();
  };

  /* 量出画布高度：只量内容实际底边。
     绝对不要把 html / body 的 scrollHeight、offsetHeight 算进来：iframe 的视口高度
     就是上一次的 this.H，把它算进来等于自己喂自己，高度只涨不落（600 就是这么来的），
     保存后容器会比内容高一截，看起来像被压扁 / 下面一大片空白。
     另外，已经烘焙过的根容器带着上次写死的高度，先松开让内容说话，量完再还原。 */
  Ctl.prototype.measure = function () {
    if (!this.inFrame()) return;
    var doc = this.doc;
    var root = this.canvasRoot();
    var frozen = null;
    if (root && root.getAttribute && root.getAttribute('data-fr-root') != null) {
      frozen = { h: root.style.height, mh: root.style.minHeight };
      if (frozen.h) root.style.height = 'auto';
      if (frozen.mh) root.style.minHeight = '0';
    }
    var H = 0;
    var all = doc.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i += 1) {
      var n = all[i];
      if (SKIP[n.tagName]) continue;
      if (n.getAttribute && n.getAttribute('data-fr-overlay') != null) continue;
      var r = null;
      try { r = n.getBoundingClientRect(); } catch (e) { r = null; }
      if (!r || r.width <= 0 || r.height <= 0) continue;
      var bottom = Math.ceil(r.bottom + (doc.documentElement.scrollTop || 0));
      if (bottom > H) H = bottom;
    }
    if (frozen) {
      if (frozen.h) root.style.height = frozen.h; else root.style.removeProperty('height');
      if (frozen.mh) root.style.minHeight = frozen.mh; else root.style.removeProperty('min-height');
    }
    this.H = Math.max(120, Math.round(H) || 600);
  };

  Ctl.prototype.canvasRoot = function () {
    if (!this.inFrame()) return null;
    var doc = this.doc;
    var c = doc.querySelector('body > [data-k="canvas"]') || doc.querySelector('body > [data-role="container"]') || doc.querySelector('body > [data-fr-root]');
    if (c) return c;
    var first = null;
    each(doc.body.children, function (k) {
      if (first) return;
      if (!isSvgNode(k) && !SKIP[k.tagName]) first = k;
    });
    return first;
  };

  Ctl.prototype.fit = function () {
    if (this.dead) return;
    var avail = this.opt.maxWidth || this.host.clientWidth || 880;
    var s = Math.min(this.opt.maxScale || 1, avail / this.W);
    s = Math.max(0.08, s);
    /* 缩放比没变就什么都别动：fit 会改 host 的高度，改完又可能让外层滚动条
       出现 / 消失，滚动条一变化又触发 resize → 再 fit → 画布来回跳。
       只在真变了的时候写样式，把这个回路掐断。 */
    if (this._fitS != null && Math.abs(this._fitS - s) < 0.0005) return;
    this._fitS = s;
    this.scale = s;
    this.box.style.transform = 'scale(' + s + ')';
    this.frame.style.width = this.W + 'px';
    this.frame.style.height = this.H + 'px';
    this.wrap.style.width = Math.round(this.W * s) + 'px';
    this.wrap.style.height = Math.round(this.H * s) + 'px';
    this.host.style.height = Math.round(this.H * s) + 'px';
    if (this.editing) {
      this._overlayVar(Math.max(8, Math.min(26, 9 / s)));
      this._refreshOverlay();
    }
  };

  Ctl.prototype._overlayVar = function (hs) {
    this.handleSize = hs;
    if (!this.ov) return;
    each(this.ov.querySelectorAll('.fr-h'), function (n) {
      var half = hs / 2;
      n.style.width = hs + 'px';
      n.style.height = hs + 'px';
      var k = n.getAttribute('data-h');
      n.style.left = '';
      n.style.right = '';
      n.style.top = '';
      n.style.bottom = '';
      if (k.indexOf('w') >= 0) n.style.left = -half + 'px';
      else if (k.indexOf('e') >= 0) n.style.right = -half + 'px';
      else n.style.left = 'calc(50% - ' + half + 'px)';
      if (k.indexOf('n') >= 0) n.style.top = -half + 'px';
      else if (k.indexOf('s') >= 0) n.style.bottom = -half + 'px';
      else n.style.top = 'calc(50% - ' + half + 'px)';
    });
  };

  /* ============================== 单元收集与绝对定位化 ============================== */
  function isInlineOnly(n) {
    var ch = n.children;
    for (var i = 0; i < ch.length; i += 1) {
      var c = ch[i];
      if (c.namespaceURI === SVG_NS) continue;
      if (INLINE[c.tagName]) continue;
      return false;
    }
    return true;
  }

  function hasVisibleSurface(n) {
    try {
      var cs = n.ownerDocument.defaultView.getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
      if (cs.backgroundColor && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(cs.backgroundColor)) return true;
      var bw = parseFloat(cs.borderTopWidth) || 0;
      return bw > 0 && cs.borderTopStyle !== 'none';
    } catch (e) { return false; }
  }

  function isTextLike(n) {
    if (isSvgNode(n)) return n.localName === 'text';
    return isInlineOnly(n) && !hasVisibleSurface(n) && String(n.textContent || '').trim().length > 0;
  }

  /* 「单元」= 可被单独选中 / 拖动的东西。
     模型按契约给了 data-k 时，以 data-k 为准；没给时按启发式：
     顶层容器里带底色 / 边框 / 背景的块，以及只含文字的叶子，都算单元。 */
  Ctl.prototype.collect = function (heuristic) {
    var doc = this.doc;
    var hasK = !heuristic && !!doc.body.querySelector('[data-k]');
    var root = this.canvasRoot();
    var units = [];

    function isChartNode(n) {
      if (!n || !n.hasAttribute) return false;
      return n.hasAttribute('data-chart-type') || n.hasAttribute('data-chart-series') ||
        n.hasAttribute('data-chart') || /^(chart|graph|图表)$/i.test(String(n.getAttribute('data-role') || ''));
    }

    function walkSvg(node, shapesEditable) {
      each(kids(node), function (c) {
        if (SVG_SKIP[c.localName]) return;
        /* 图表块的子图形（柱子 / 弧段 / 折线）不能各算一个单元，整块才是一个 */
        if (isChartNode(c)) { units.push(c); return; }
        if (c.localName === 'svg' || c.localName === 'g' || c.localName === 'a') {
          if (c.hasAttribute('data-k')) units.push(c);
          walkSvg(c, shapesEditable);
          return;
        }
        if (SVG_SHAPE[c.localName]) {
          if (c.hasAttribute('data-k') || (!hasK && shapesEditable)) units.push(c);
        }
      });
    }

    function walk(node, depth, leafParent) {
      each(kids(node), function (c) {
        if (isChartNode(c)) {
          units.push(c);
          /* 图表本体整块算一个单元；但叠在它上面的独立图层（环心文字 / 图注 / 纹理）
             仍要能单独选中、单独拖动，所以再捡一层带 data-k 的子节点。 */
          each(kids(c), function (g) {
            if (g.hasAttribute && g.hasAttribute('data-k') && !isChartNode(g)) units.push(g);
          });
          return;
        }
        if (isSvgNode(c)) { walkSvg(c, !leafParent); return; }
        if (SKIP[c.tagName]) return;
        var u;
        if (hasK) u = c.hasAttribute('data-k') && c !== root;
        else if (depth === 0) u = c !== root && isInlineOnly(c);
        else u = isInlineOnly(c) || hasVisibleSurface(c);
        if (u) units.push(c);
        walk(c, depth + 1, isInlineOnly(c));
      });
    }
    walk(doc.body, 0, false);
    return units;
  };

  /* 把 HTML 单元改写成绝对坐标；SVG 单元只记元信息（位置靠 transform 增量）。

     必须「先全部量完、再统一改写」：如果边量边改，前一个单元被抽离文档流之后，
     后面还没量的兄弟节点会先重排（下面的块顶到上面来），量到的就是错位后的坐标，
     整张卡片一进编辑态就形变。 */
  Ctl.prototype.absolutize = function () {
    var win = this.win;
    var doc = this.doc;
    var body = this.doc.body;
    var self = this;

    /* 改写之后真正生效的包含块：单元自己会变成 absolute，所以「最近的祖先单元」
       优先于「本来就定位过的祖先」（canvasRoot / body 在 _startEditNow 里已设 relative）。 */
    var unitIds = {};
    each(this.units, function (u) { unitIds[u.getAttribute('data-fr-id')] = u; });

    function finalParent(u) {
      var n = u.parentNode;
      while (n && n.nodeType === 1 && n !== body && n !== doc.documentElement) {
        if (unitIds[n.getAttribute('data-fr-id')]) return n;
        if (isSvgNode(n)) return n;
        var cs = win.getComputedStyle(n);
        if (cs.position && cs.position !== 'static') return n;
        if (cs.transform && cs.transform !== 'none') return n;
        if (cs.filter && cs.filter !== 'none') return n;
        if (cs.perspective && cs.perspective !== 'none') return n;
        if (cs.willChange && /transform|perspective|filter/.test(cs.willChange)) return n;
        n = n.parentNode;
      }
      return body;
    }

    /* ---- 第一遍：只量，一个字都不改 ---- */
    var plans = [];
    each(this.units, function (u) {
      if (isSvgNode(u)) { svgMeta(u, win); return; }
      var cs = win.getComputedStyle(u);
      var fp = finalParent(u);
      var fr = fp.getBoundingClientRect();
      var baseL = fr.left + (fp.clientLeft || 0);
      var baseT = fr.top + (fp.clientTop || 0);
      var r = u.getBoundingClientRect();
      var left;
      var top;
      var w;
      var h;
      if (cs.transform && cs.transform !== 'none') {
        /* 带 rotate / scale 的元素，包围盒不等于布局盒，改用布局坐标 */
        var op = u.offsetParent || body;
        var or = op.getBoundingClientRect();
        left = (or.left + (op.clientLeft || 0) + (u.offsetLeft || 0)) - baseL;
        top = (or.top + (op.clientTop || 0) + (u.offsetTop || 0)) - baseT;
        w = u.offsetWidth || r.width;
        h = u.offsetHeight || r.height;
      } else {
        left = r.left - baseL;
        top = r.top - baseT;
        w = r.width;
        h = r.height;
      }
      var text = isTextLike(u);
      plans.push({
        u: u,
        cs: cs,
        fp: fp,
        text: text,
        left: left,
        top: top,
        w: w,
        h: h,
        /* 文字盒比文字窄时（nowrap / 字体度量差异）以文字实际宽度为准 */
        sw: text ? Math.ceil(u.scrollWidth || 0) : 0,
        align: String(cs.textAlign || '')
      });
    });

    /* ---- 第二遍：统一改写成绝对定位 ---- */
    each(plans, function (p) {
      var u = p.u;
      var st = u.style;
      var cs = p.cs;
      var left = p.left;
      var w = p.w;
      /* 流式皮：改写前先存一份「进编辑态之前的计算布局值」，保存时没被动过的单元
         只把这几项布局属性写回去 —— 背景 / 颜色 / 字体 / 边框这些「画出来长什么样」
         的属性保留烘焙结果（它们可能来自 <style> + class，整条覆盖内联样式会全丢）。 */
      if (self.preserveFlow) {
        if (u.frOrigLayout == null) {
          u.frOrigLayout = {
            position: cs.position, left: cs.left, top: cs.top,
            right: cs.right, bottom: cs.bottom,
            width: cs.width, height: cs.height,
            'min-width': cs.minWidth, 'min-height': cs.minHeight,
            'max-width': cs.maxWidth, 'max-height': cs.maxHeight,
            'margin-top': cs.marginTop, 'margin-right': cs.marginRight,
            'margin-bottom': cs.marginBottom, 'margin-left': cs.marginLeft,
            display: cs.display, float: cs.float, transform: cs.transform
          };
          u.frOrigPos = String(cs.position || 'static');
          u.frFinalParent = p.fp || null;
          u.frOrigText = String(u.textContent || '');
        } else if ((u.getAttribute('style') || '') !== u.frAbsStyle) {
          /* 同一个编辑器实例里第二次进编辑态：上次出来之后用户已经改过它 */
          u.frTouched = true;
        }
      }
      st.position = 'absolute';
      st.left = px(left);
      st.top = px(p.top);
      st.right = 'auto';
      st.bottom = 'auto';
      st.margin = '0';
      st.boxSizing = 'border-box';
      if (cs.display.indexOf('inline') === 0) st.display = 'block';
      st.width = px(w);
      u.frText = p.text;
      if (!p.text) st.height = px(p.h);
      st.maxWidth = 'none';
      st.minHeight = '0';
      if (p.text) {
        var ow = Math.ceil(w);
        if (p.sw > ow + 1) {
          var extra = p.sw - ow;
          if (p.align.indexOf('right') >= 0) left -= extra;
          else if (p.align.indexOf('center') >= 0) left -= Math.round(extra / 2);
          w = p.sw;
          st.left = px(left);
          st.width = px(p.sw);
        }
      }
      u.frOrigin = { x: left, y: p.top, w: w, h: p.h };
      /* 改写完的样子也存一份：保存时样式串和它一样 = 用户没动过这个单元 */
      if (self.preserveFlow) u.frAbsStyle = u.getAttribute('style') || '';
    });

    this.byId = {};
    each(this.units, function (u) { self.byId[u.getAttribute('data-fr-id')] = u; });
  };

  function svgMeta(u, win) {
    var k = 1;
    try {
      var m = u.parentNode.getCTM && u.parentNode.getCTM();
      if (m) k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
    } catch (e) { k = 1; }
    var bb = { x: 0, y: 0, width: 1, height: 1 };
    try { bb = u.getBBox(); } catch (e) { /* display:none 的元素没有包围盒 */ }
    u.frSvg = {
      base: u.getAttribute('transform') || '',
      k: k,
      dx: 0, dy: 0, sx: 1, sy: 1,
      text: u.localName === 'text',
      bw: Math.max(0.01, bb.width * k), bh: Math.max(0.01, bb.height * k)
    };
    /* 缩放锚点：包围盒左上角经过原始 transform 之后的父坐标 */
    var P = { x: bb.x, y: bb.y };
    var r = u.getBoundingClientRect();
    try {
      var tm = u.transform && u.transform.baseVal;
      if (tm && tm.numberOfItems) {
        var mat = tm.consolidate().matrix;
        P = { x: mat.a * bb.x + mat.c * bb.y + mat.e, y: mat.b * bb.x + mat.d * bb.y + mat.f };
      }
    } catch (e) { /* 没有 transform 就用原始包围盒 */ }
    u.frSvg.P = P;
    u.frSvg.originL = r.left;
    u.frSvg.originT = r.top;
    u.frText = u.localName === 'text';
  }

  function svgApply(u) {
    var f = u.frSvg;
    if (!f) return;
    var t = '';
    if (f.dx || f.dy) t += 'translate(' + round2(f.dx) + ' ' + round2(f.dy) + ') ';
    if (f.sx !== 1 || f.sy !== 1) t += 'translate(' + round2(f.P.x) + ' ' + round2(f.P.y) + ') scale(' + round4(f.sx) + ' ' + round4(f.sy) + ') translate(' + round2(-f.P.x) + ' ' + round2(-f.P.y) + ') ';
    if (f.base) t += f.base;
    if (t) u.setAttribute('transform', t.trim());
    else u.removeAttribute('transform');
  }

  /* ============================== 编辑层 ============================== */
  var EDIT_CSS_ID = 'fr-edit-style';

  Ctl.prototype.setEditing = function (on) { return on ? this.startEdit() : this.stopEdit(); };

  Ctl.prototype.startEdit = function () {
    if (this.editing || this.dead) return false;
    this.editing = true;
    var self = this;
    this.ready.then(function () { if (!self.dead && self.editing) self._startEditNow(); });
    return true;
  };

  Ctl.prototype._startEditNow = function () {
    var doc = this.doc;
    var self = this;
    this.frame.classList.add('is-edit');
    if (!doc.getElementById(EDIT_CSS_ID)) {
      var st = doc.createElement('style');
      st.id = EDIT_CSS_ID;
      st.textContent = FRAME_CSS;
      doc.head.appendChild(st);
    }
    /* 编辑态下画布尺寸固定：根容器与 body 都钉死，避免拖动时整页跟着重排 */
    this.doc.body.style.position = 'relative';
    this.doc.body.style.width = this.W + 'px';
    this.doc.body.style.height = this.H + 'px';
    this.doc.body.style.overflow = 'visible';
    var root = this.canvasRoot();
    if (root) {
      root.style.position = 'relative';
      root.style.width = this.W + 'px';
      root.style.height = this.H + 'px';
      root.style.maxWidth = 'none';
      root.style.boxSizing = 'border-box';
    }
    /* 先把图表画一遍：图表标题、饼图数据标签会在这一步被拆成独立图层，
       之后 collect 才能把它们也当成可编辑单元收进来（否则它们只能看不能选） */
    this.paintCharts();
    this.units = this.collect();
    /* 模型只在根节点标了 data-k、子元素没标：按契约一个单元都收不到，退回启发式 */
    if (this.units.length < 2) this.units = this.collect(true);
    each(this.units, function (u) { u.setAttribute('data-fr-id', nextUid()); });
    this.absolutize();
    /* 进编辑态先按当前尺寸重绘一次图表，保证柱子高度和数据对得上 */
    each(this.units, function (u) {
      if (readChart(u)) self.paintChart(u.getAttribute('data-fr-id'));
    });
    this._buildOverlay();
    this._bindFrame();
    this.sel = null;
    this.undoStack = [];
    this.redoStack = [];
    this._onKey = function (e) { self._key(e); };
    /* 点过画布之后焦点在 iframe 里，按键事件只到 iframe 文档；两边都要监听 */
    window.addEventListener('keydown', this._onKey, true);
    doc.addEventListener('keydown', this._onKey, true);
    this._refreshOverlay();
    this.emit('select', null);
    this.emit('change', { type: 'start' });
  };

  Ctl.prototype.stopEdit = function () {
    if (!this.editing) return;
    this.editing = false;
    this.frame.classList.remove('is-edit');
    this.closePop();
    this.sel = null;
    if (this._onKey) {
      window.removeEventListener('keydown', this._onKey, true);
      if (this.inFrame()) this.doc.removeEventListener('keydown', this._onKey, true);
      this._onKey = null;
    }
    if (this.inFrame()) {
      if (this._bound) {
        this.doc.removeEventListener('pointerdown', this._bound.down, true);
        this.doc.removeEventListener('mousemove', this._bound.move, true);
        this.doc.removeEventListener('dblclick', this._bound.dbl, true);
        this.doc.removeEventListener('dragstart', this._bound.drag, true);
        this._bound = null;
      }
      if (this.ov && this.ov.parentNode) this.ov.parentNode.removeChild(this.ov);
      this.ov = null;
      each(this.doc.querySelectorAll('[data-fr-id]'), function (u) {
        u.removeAttribute('data-fr-id');
        u.removeAttribute('contenteditable');
        u.classList.remove('fr-text-edit');
      });
    }
    this.emit('select', null);
  };

  Ctl.prototype._buildOverlay = function () {
    var doc = this.doc;
    var ov = doc.createElement('div');
    ov.setAttribute('data-fr-overlay', '');
    var parts = ['<div class="fr-hb"></div><div class="fr-sb"><div class="fr-lb"></div>'];
    each(HANDLES, function (k) {
      parts.push('<div class="fr-h" data-h="' + k + '" style="cursor:' + CURSORS[k] + '"></div>');
    });
    parts.push('</div>');
    ov.innerHTML = parts.join('');
    doc.documentElement.appendChild(ov);
    this.ov = ov;
    this.hb = ov.querySelector('.fr-hb');
    this.sb = ov.querySelector('.fr-sb');
    this.lb = ov.querySelector('.fr-lb');
    this._overlayVar(Math.max(8, Math.min(26, 9 / this.scale)));
  };

  Ctl.prototype._bindFrame = function () {
    var self = this;
    var doc = this.doc;
    if (this._bound) return;
    this._bound = {
      down: function (e) { self._down(e); },
      move: function (e) { self._hover(e); },
      dbl: function (e) { self._dbl(e); },
      drag: function (e) { e.preventDefault(); }
    };
    doc.addEventListener('pointerdown', this._bound.down, true);
    doc.addEventListener('mousemove', this._bound.move, true);
    doc.addEventListener('dblclick', this._bound.dbl, true);
    doc.addEventListener('dragstart', this._bound.drag, true);
  };

  Ctl.prototype.unitOf = function (t) {
    var n = t;
    while (n && n.nodeType === 1 && n !== this.doc.body) {
      if (n.hasAttribute && n.hasAttribute('data-fr-id')) return n;
      n = n.parentNode;
    }
    return null;
  };

  Ctl.prototype.rectOf = function (u) {
    var c = this.doc.body.getBoundingClientRect();
    var r = u.getBoundingClientRect();
    return { l: r.left - c.left, t: r.top - c.top, w: r.width, h: r.height };
  };

  /* 量出一个标签在画布坐标系里的矩形（给选中框用）。
     标签是引擎画的 SVG 文本，拿不到 DOM 矩形，就用 zrender 元素的包围盒 +
     容器左上角换算。量不到返回 null。 */
  Ctl.prototype.labelRect = function (id, index) {
    var u = this.byId[id];
    if (!u || !u.querySelector) return null;
    var host = u.querySelector('[data-fr-echarts]');
    var inst = host ? chartInstOf(host) : null;
    if (!inst || inst.isDisposed && inst.isDisposed()) return null;
    try {
      var data = inst.getModel().getSeriesByIndex(0).getData();
      var g = data.getItemGraphicEl(index);
      var t = g && g.getTextContent && g.getTextContent();
      if (!t || t.ignore) return null;
      var r = t.getBoundingRect();
      var hr = host.getBoundingClientRect();
      var br = this.doc.body.getBoundingClientRect();
      return {
        l: hr.left - br.left + (t.x || 0) + r.x,
        t: hr.top - br.top + (t.y || 0) + r.y,
        w: r.width,
        h: r.height
      };
    } catch (e) { return null; }
  };

  Ctl.prototype._refreshOverlay = function () {
    if (!this.editing || !this.ov) return;
    var sb = this.sb;
    if (!this.sel) { sb.style.display = 'none'; this._placeHover(null); return; }
    var u = this.byId[this.sel];
    if (!u) { this.sel = null; sb.style.display = 'none'; return; }
    var r = this.rectOf(u);
    sb.style.display = 'block';
    sb.style.left = r.l + 'px';
    sb.style.top = r.t + 'px';
    sb.style.width = Math.max(0, r.w) + 'px';
    sb.style.height = Math.max(0, r.h) + 'px';
    var label = (u.getAttribute('data-k') || '') + (u.getAttribute('data-role') ? ' · ' + u.getAttribute('data-role') : '');
    if (this.lb.textContent !== label) this.lb.textContent = label || u.localName;
    /* 纯文字只开放横向缩放，纵向手柄收掉，免得拖了没反应 */
    var hideV = !!u.frText;
    each(this.ov.querySelectorAll('.fr-h'), function (n) {
      var k = n.getAttribute('data-h');
      n.style.display = hideV && (k === 'n' || k === 's') ? 'none' : 'block';
    });
    this._placeLabelSel();
  };

  /* 选中了一个标签时，在它外面套一个框，让人看得见「现在改的是这一个」。
     标签是引擎画的 SVG 文本，没有 DOM 节点可框，所以单独画一层。 */
  Ctl.prototype._placeLabelSel = function () {
    if (!this.ov) return;
    var lb = this.ov.querySelector('.fr-lbsel');
    if (!lb) {
      lb = this.doc.createElement('div');
      lb.className = 'fr-lbsel';
      this.ov.appendChild(lb);
    }
    var s = this.labelSel;
    if (!this.editing || !s || s.id !== this.sel) { lb.style.display = 'none'; return; }
    var r = this.labelRect(s.id, s.index);
    if (!r) { lb.style.display = 'none'; return; }
    lb.style.display = 'block';
    lb.style.left = (r.l - 3) + 'px';
    lb.style.top = (r.t - 2) + 'px';
    lb.style.width = Math.max(0, r.w + 6) + 'px';
    lb.style.height = Math.max(0, r.h + 4) + 'px';
  };

  Ctl.prototype._placeHover = function (u) {
    if (!this.hb) return;
    if (!u || u === (this.byId[this.sel] || null)) { this.hb.style.display = 'none'; return; }
    var r = this.rectOf(u);
    this.hb.style.display = 'block';
    this.hb.style.left = r.l + 'px';
    this.hb.style.top = r.t + 'px';
    this.hb.style.width = Math.max(0, r.w) + 'px';
    this.hb.style.height = Math.max(0, r.h) + 'px';
  };

  Ctl.prototype.select = function (id) {
    var next = id == null ? null : String(id);
    if (next && !this.byId[next]) next = null;
    if (next === this.sel) return;
    this.sel = next;
    this._refreshOverlay();
    this.emit('select', next);
  };

  Ctl.prototype._hover = function (e) {
    if (!this.editing || this.dragging) return;
    if (this._hoverRaf) return;
    var self = this;
    var t = e.target;
    this._hoverRaf = (window.requestAnimationFrame || setTimeout)(function () {
      self._hoverRaf = null;
      if (!self.editing) return;
      var u = self.unitOf(t);
      self._placeHover(u || null);
    });
  };

  Ctl.prototype._down = function (e) {
    if (!this.editing) return;
    var t = e.target;
    if (t.nodeType === 1 && t.closest && t.closest('[data-fr-overlay]')) {
      var hd = t.getAttribute('data-h');
      e.preventDefault();
      e.stopPropagation();
      if (hd && this.sel) this._beginResize(e, hd);
      return;
    }
    var u = this.unitOf(t);
    if (!u) { this.select(null); return; }
    if (u.isContentEditable || u.getAttribute('contenteditable')) return;
    if (e.button !== 0) return;
    if (e.altKey) {
      var p = this.unitOf(u.parentNode);
      if (p) u = p;
    }
    /* 按在引擎画出来的图形 / 标签上（SVG 内部元素）：不能 preventDefault + stopPropagation，
       否则引擎自己的拖拽（标签拖动）和点击（选中标签）全被掐断 —— 这就是
       「标签不能移动」和环心「权重」文字拖不动的根因。
       这里只把整块图表选上，事件照常往下走，交给引擎处理。 */
    if (t.nodeType === 1 && t.closest && t.closest('[data-fr-echarts]')) {
      this.select(u.getAttribute('data-fr-id'));
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.select(u.getAttribute('data-fr-id'));
    this._beginMove(e, u);
  };

  Ctl.prototype._dbl = function (e) {
    if (!this.editing) return;
    var u = this.unitOf(e.target);
    if (!u || !u.frText) return;
    e.preventDefault();
    this.select(u.getAttribute('data-fr-id'));
    if (isSvgNode(u)) this._popFor(u);
    else this._editHtmlText(u);
  };

  /* 拖动 / 缩放的后续事件怎么收：
     鼠标按下后浏览器会把 move / up 持续投递给「按下时所在的文档」（这里是 iframe），
     在父页面上盖挡板是收不到的。所以在 iframe 内做指针捕获，同时监听 iframe 与父窗口两边，
     哪边来事件都能接住；父窗口来的坐标要换算回 iframe 坐标系。 */
  Ctl.prototype._track = function (e, cursor, onMove, onUp) {
    var self = this;
    var win = this.win;
    var done = false;
    function pos(ev) {
      var x = ev.clientX;
      var y = ev.clientY;
      /* iframe 的外层带 transform:scale，它内部的事件坐标已经是画布像素，不用再换算；
         只有父窗口来的事件才需要减去画布偏移并除以缩放比 */
      if (ev.view !== win) {
        var fr = self.frame.getBoundingClientRect();
        x = (x - fr.left) / self.scale;
        y = (y - fr.top) / self.scale;
      }
      return { x: x, y: y, shift: ev.shiftKey };
    }
    function move(ev) { if (!done) onMove(pos(ev)); }
    function up() {
      if (done) return;
      done = true;
      win.removeEventListener('pointermove', move, true);
      win.removeEventListener('pointerup', up, true);
      win.removeEventListener('pointercancel', up, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      if (self.doc && self.doc.documentElement) self.doc.documentElement.style.cursor = '';
      onUp();
    }
    try {
      if (e.target && e.target.setPointerCapture) e.target.setPointerCapture(e.pointerId);
    } catch (err) { /* 捕获不到就靠两边的监听 */ }
    if (this.doc && this.doc.documentElement) this.doc.documentElement.style.cursor = cursor || '';
    win.addEventListener('pointermove', move, true);
    win.addEventListener('pointerup', up, true);
    win.addEventListener('pointercancel', up, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };

  Ctl.prototype._beginMove = function (e, u) {
    var self = this;
    var snap = this.snapshot();
    var sx = e.clientX;
    var sy = e.clientY;
    var svg = !!u.frSvg;
    var l0 = svg ? u.frSvg.dx : parseFloat(u.style.left) || 0;
    var t0 = svg ? u.frSvg.dy : parseFloat(u.style.top) || 0;
    var moved = false;
    this.dragging = true;
    this._track(e, 'move', function (p) {
      var dx = p.x - sx;
      var dy = p.y - sy;
      if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      moved = true;
      if (p.shift) { dx = Math.round(dx / 10) * 10; dy = Math.round(dy / 10) * 10; }
      if (svg) { u.frSvg.dx = l0 + dx / u.frSvg.k; u.frSvg.dy = t0 + dy / u.frSvg.k; svgApply(u); }
      else {
        u.style.left = px(l0 + dx);
        u.style.top = px(t0 + dy);
        /* 图例被挪过也一样：位置由用户定，重绘时不再自动居中 */
        if (u.hasAttribute('data-fr-legend')) u.setAttribute('data-fr-lgmove', '1');
      }
      self._refreshOverlay();
      self.emit('live', { type: 'move', id: u.getAttribute('data-fr-id') });
    }, function () {
      self.dragging = false;
      if (moved) self._commit(snap, 'move', u);
    });
  };

  Ctl.prototype._beginResize = function (e, h) {
    var self = this;
    var u = this.byId[this.sel];
    if (!u) return;
    var snap = this.snapshot();
    var r0 = this.rectOf(u);
    var sx = e.clientX;
    var sy = e.clientY;
    var svg = u.frSvg;
    var f = svg || null;
    var s0 = svg ? { sx: f.sx, sy: f.sy, fs: parseFloat(this.win.getComputedStyle(u).fontSize) || 16 } : null;
    var text = !!u.frText;
    var moved = false;
    this.dragging = true;
    this._track(e, CURSORS[h], function (p) {
      var dx = p.x - sx;
      var dy = p.y - sy;
      if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      moved = true;
      var l = r0.l;
      var t = r0.t;
      var rr = r0.l + r0.w;
      var b = r0.t + r0.h;
      if (h.indexOf('e') >= 0) rr = Math.max(l + 8, r0.l + r0.w + dx);
      if (h.indexOf('w') >= 0) l = Math.min(rr - 8, r0.l + dx);
      if (!text && h.indexOf('s') >= 0) b = Math.max(t + 8, r0.t + r0.h + dy);
      if (!text && h.indexOf('n') >= 0) t = Math.min(b - 8, r0.t + dy);
      var nw = rr - l;
      var nh = b - t;
      if (svg) {
        if (svg.text) {
          u.style.fontSize = Math.max(6, Math.min(600, s0.fs * (nw / Math.max(1, r0.w)))) + 'px';
        } else {
          f.sx = s0.sx * (nw / Math.max(0.01, r0.w));
          f.sy = s0.sy * (nh / Math.max(0.01, r0.h));
        }
        svgApply(u);
        /* 锚住不动的那条边：量一次实际位置，把偏差补回位移里 */
        var now = self.rectOf(u);
        var ax = h.indexOf('w') >= 0 ? r0.l + r0.w : r0.l;
        var ay = h.indexOf('n') >= 0 ? r0.t + r0.h : r0.t;
        var curX = h.indexOf('w') >= 0 ? now.l + now.w : now.l;
        var curY = h.indexOf('n') >= 0 ? now.t + now.h : now.t;
        f.dx += (ax - curX) / f.k;
        f.dy += (ay - curY) / f.k;
        svgApply(u);
      } else {
        u.style.left = px(l);
        u.style.top = px(t);
        u.style.width = px(nw);
        if (!text) u.style.height = px(nh);
      }
      self._refreshOverlay();
      self.emit('live', { type: 'resize', id: u.getAttribute('data-fr-id') });
    }, function () {
      self.dragging = false;
      /* 拖完尺寸定下来了，按新尺寸重排一次，柱子不会是被拉扁的老图 */
      if (moved && readChart(u)) self.paintChart(u.getAttribute('data-fr-id'));
      if (moved) self._commit(snap, 'resize', u);
    });
  };

  /* 快照 = body 的标记（编辑层的覆盖框挂在 <html> 下，不受影响）。
     事件都是委托在文档上的，整段写回 innerHTML 也不会丢监听。
     图表块的引擎 SVG 不存进撤销栈：序列化时把容器节点临时摘下来，存完再原样挂回去。
     数据本来就挂在 data-chart-* 上，恢复时按数据重画就行。 */
  Ctl.prototype.snapshot = function () {
    return { html: bodyHtmlFor(this), sel: this.sel };
  };

  Ctl.prototype._commit = function (snap, type, u) {
    this.undoStack.push(snap);
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack.length = 0;
    this.emit('change', { type: type, id: u ? u.getAttribute('data-fr-id') : null });
  };

  Ctl.prototype._rebuild = function () {
    var self = this;
    this.units = Array.prototype.slice.call(this.doc.querySelectorAll('[data-fr-id]'));
    this.byId = {};
    each(this.units, function (u) {
      self.byId[u.getAttribute('data-fr-id')] = u;
      if (isSvgNode(u)) svgMeta(u, self.win);
      else {
        u.frText = isTextLike(u);
        u.frOrigin = { x: parseFloat(u.style.left) || 0, y: parseFloat(u.style.top) || 0, w: parseFloat(u.style.width) || 0, h: parseFloat(u.style.height) || 0 };
      }
    });
  };

  Ctl.prototype._restore = function (snap) {
    if (!snap) return false;
    /* 整段写回 innerHTML 会毁掉引擎容器，实例先全部回收，写完再按 data-chart-* 重画 */
    disposeAllCharts();
    this.doc.body.innerHTML = snap.html;
    this._rebuild();
    this.sel = null;
    this.select(snap.sel);
    this._refreshOverlay();
    this.paintCharts();
    this.emit('change', { type: 'history' });
    return true;
  };

  Ctl.prototype.undo = function () {
    if (!this.editing || !this.undoStack.length) return false;
    this.redoStack.push(this.snapshot());
    return this._restore(this.undoStack.pop());
  };
  Ctl.prototype.redo = function () {
    if (!this.editing || !this.redoStack.length) return false;
    this.undoStack.push(this.snapshot());
    return this._restore(this.redoStack.pop());
  };

  /* ---------- 文字编辑 ---------- */
  Ctl.prototype._editHtmlText = function (u) {
    var self = this;
    var snap = this.snapshot();
    var before = u.innerText;
    u.classList.add('fr-text-edit');
    u.style.whiteSpace = 'pre-wrap';
    try { u.contentEditable = 'plaintext-only'; } catch (e) { u.contentEditable = 'true'; }
    if (u.contentEditable !== 'plaintext-only') u.contentEditable = 'true';
    u.focus();
    try {
      var rng = this.doc.createRange();
      rng.selectNodeContents(u);
      var s = this.win.getSelection();
      s.removeAllRanges();
      s.addRange(rng);
    } catch (e) { /* 选不中也能直接打字 */ }
    function finish(commit) {
      u.removeEventListener('blur', onBlur);
      u.removeEventListener('keydown', onKey);
      u.removeAttribute('contenteditable');
      u.classList.remove('fr-text-edit');
      var after = String(u.innerText || '').replace(/\u00a0/g, ' ');
      if (!commit || !after.trim()) { u.innerText = before; }
      else if (after !== before) {
        u.textContent = after;
        self._commit(snap, 'text', u);
      }
      if (self.sel !== u.getAttribute('data-fr-id')) self.select(u.getAttribute('data-fr-id'));
      self._refreshOverlay();
    }
    function onBlur() { finish(true); }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true); }
      e.stopPropagation();
    }
    u.addEventListener('blur', onBlur);
    u.addEventListener('keydown', onKey);
  };

  Ctl.prototype.closePop = function () {
    if (this.pop && this.pop.parentNode) this.pop.parentNode.removeChild(this.pop);
    this.pop = null;
    this.popTarget = null;
  };

  /* SVG 的 <text> 没法就地编辑，在父页面弹一个小编辑框贴着它 */
  Ctl.prototype._popFor = function (u) {
    var self = this;
    this.closePop();
    var r = this.rectOf(u);
    var fr = this.frame.getBoundingClientRect();
    var s = this.scale;
    var before = u.textContent;
    var snap = this.snapshot();
    var pop = el('div', 'fr-pop');
    var ta = document.createElement('textarea');
    ta.value = before;
    ta.setAttribute('aria-label', '编辑文字');
    pop.appendChild(ta);
    var bar = el('div', 'fr-pop-bar');
    bar.appendChild(el('span', 'fr-pop-hint', 'Ctrl+Enter 确定 · Esc 取消'));
    var cancel = el('button', null, '取消');
    cancel.type = 'button';
    var ok = el('button', 'is-pri', '确定');
    ok.type = 'button';
    bar.appendChild(cancel);
    bar.appendChild(ok);
    pop.appendChild(bar);
    document.body.appendChild(pop);
    var left = Math.round(fr.left + r.l * s);
    var top = Math.round(fr.top + (r.t + r.h) * s + 6);
    pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, left)) + 'px';
    if (top + pop.offsetHeight > window.innerHeight - 8) top = Math.round(fr.top + r.t * s - pop.offsetHeight - 6);
    pop.style.top = Math.max(8, top) + 'px';
    this.pop = pop;
    this.popTarget = u;
    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      self.closePop();
      self.win && self.win.focus();
    }
    function commit() {
      if (closed) return;
      var v = String(ta.value || '').replace(/\r/g, '');
      if (v !== before && v.trim()) {
        var x = u.getAttribute('x');
        if (!x) { var t0 = u.querySelector('tspan'); x = t0 ? (t0.getAttribute('x') || '0') : '0'; }
        u.textContent = '';
        var lines = v.split('\n');
        for (var i = 0; i < lines.length; i += 1) {
          var ts = self.doc.createElementNS(SVG_NS, 'tspan');
          ts.setAttribute('x', x);
          if (i) ts.setAttribute('dy', '1.25em');
          ts.textContent = lines[i];
          u.appendChild(ts);
        }
        self._commit(snap, 'text', u);
        self._refreshOverlay();
      }
      close();
    }
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); }
      e.stopPropagation();
    });
    ta.addEventListener('blur', function () { setTimeout(commit, 0); });
    cancel.addEventListener('mousedown', function (e) { e.preventDefault(); close(); });
    ok.addEventListener('mousedown', function (e) { e.preventDefault(); commit(); });
    ta.focus();
    ta.select();
  };

  /* ---------- 键盘 ---------- */
  Ctl.prototype._key = function (e) {
    if (!this.editing) return;
    var t = e.target;
    var tag = t && t.tagName ? t.tagName : '';
    if (t && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable)) return;
    var mod = e.ctrlKey || e.metaKey;
    var key = e.key;
    if (mod && (key === 'z' || key === 'Z')) { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && (key === 'y' || key === 'Y')) { e.preventDefault(); e.stopPropagation(); this.redo(); return; }
    if (mod && (key === 'd' || key === 'D')) { if (this.sel) { e.preventDefault(); e.stopPropagation(); this.duplicate(this.sel); } return; }
    /* 编辑态的 Esc 只是取消选中，不能让外层工作区把它当成「关闭」 */
    if (key === 'Escape') { e.stopPropagation(); this.closePop(); if (this.sel) { var u0 = this.byId[this.sel]; var p0 = u0 ? this.unitOf(u0.parentNode) : null; this.select(p0 ? p0.getAttribute('data-fr-id') : null); } return; }
    if (!this.sel) return;
    var u = this.byId[this.sel];
    if (!u) return;
    if (key === 'Delete' || key === 'Backspace') { e.preventDefault(); e.stopPropagation(); this.remove(this.sel); return; }
    var step = e.shiftKey ? 10 : 1;
    var dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
    var dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
    if (dx || dy) {
      e.preventDefault();
      e.stopPropagation();
      var snap = this.snapshot();
      if (u.frSvg) { u.frSvg.dx += dx / u.frSvg.k; u.frSvg.dy += dy / u.frSvg.k; svgApply(u); }
      else { u.style.left = px((parseFloat(u.style.left) || 0) + dx); u.style.top = px((parseFloat(u.style.top) || 0) + dy); }
      this._refreshOverlay();
      this._commit(snap, 'move', u);
    }
  };

  /* ---------- 对外：图层 / 属性 / 增删 / 顺序 ---------- */
  function snippet(u) {
    var s = String(u.textContent || '').replace(/\s+/g, ' ').trim();
    return s.length > 36 ? s.slice(0, 36) + '…' : s;
  }

  /* ---------- 数据驱动图表 ----------
     画布 iframe 的 CSP 把脚本全禁掉了，ECharts 这类库进不了画布，所以图表只能「父窗口算好 SVG、
     写回画布 DOM」。约定：一个图表就是一个 data-k 单元，数据写在它的 data-chart-* 上，
     子图形一律不带 data-k（整块只算一个可拖拽单元），改数据时整块重绘。 */
  var CHART_PALETTE = ['#2F66F5', '#E4473B', '#F0A02A', '#3FA97A', '#8A6BD9', '#12A5B8', '#C24D9B', '#7A8AA3'];
  var CHART_FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
  /* 引擎原生支持的图型。rose 是饼图的变体（roseType），其余四种走各自的 series type。
     扩容的判据是「ECharts 5.5.1 完整包里已经有」，不是「看起来好看」——
     这样每加一种都是填参数，不需要额外引库。 */
  var CHART_TYPES = ['bar', 'line', 'area', 'hbar', 'pie', 'doughnut', 'rose', 'treemap', 'funnel', 'radar', 'gauge'];
  /* 环形 / 饼 / 玫瑰共用同一套饼图 series 配置 */
  function isPieLike(t) { return t === 'pie' || t === 'doughnut' || t === 'rose'; }

  function chartNum(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  /* 饼 / 环形逐段配色：优先用 series.colors，其次首段 color，最后回落调色板 */
  function sliceColors(series, n) {
    var s0 = series[0] || {};
    var list = s0.colors instanceof Array ? s0.colors : null;
    var out = [];
    for (var i = 0; i < n; i += 1) {
      var c = list && list[i] ? String(list[i]) : '';
      if (!c) {
        if (series.length === 1 && s0.color && i === 0) c = String(s0.color);
        else c = CHART_PALETTE[i % CHART_PALETTE.length];
      }
      out.push(c);
    }
    return out;
  }

  /* 百分比去掉多余的 0：22.92% / 3.7% / 100% */
  function trimPct(v) {
    return (Math.round(v * 100) / 100).toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + '%';
  }

  /* 每张图一个独立 filter id，避免同页多图的投影互相覆盖 */
  var __chartFxSeq = 0;

  function jsonAttr(u, name) {
    var raw = u.getAttribute(name);
    if (raw == null || raw === '') return null;
    var s = String(raw).trim();
    try { return JSON.parse(s); } catch (e) { /* 宽松再试一次 */ }
    try { return JSON.parse(s.replace(/'/g, '"')); } catch (e2) { return null; }
  }

  /* 图表的长期键：data-k 是模型给的语义键；模型没给的旧图，补一个
     data-chart-key 并跟着 HTML 一起保存。没有它，Wind 绑定路径在每次保存后
     都会变，整表绑定和单格绑定都会失联。 */
  function chartKeyOf(u) {
    if (!u || !u.getAttribute) return '';
    return String(u.getAttribute('data-k') || u.getAttribute('data-chart-key') || '');
  }

  function ensureChartKey(u) {
    if (!u || !u.getAttribute || isSvgNode(u)) return '';
    var k = chartKeyOf(u);
    if (!k) {
      k = 'chart-' + nextUid();
      u.setAttribute('data-chart-key', k);
    }
    return k;
  }

  /* 把一个单元的 data-chart-* 读成统一的数据对象；不是图表就返回 null。
     只有真的带 data-chart-*（或 data-chart JSON 里有 chartType）才算数据图表；
     仅写 data-role="chart" 的是模型手绘的死 SVG，必须当作普通图形，绝不能当空图表重绘，
     否则 clearChartBody 会把不带 data-k 的手绘柱子 / 弧段整块抹掉。 */
  function readChart(u) {
    if (!u || !u.getAttribute) return null;
    var one = jsonAttr(u, 'data-chart');
    var src = one && typeof one === 'object' && !(one instanceof Array) ? one : {};
    var declared = u.hasAttribute('data-chart-type') || u.hasAttribute('data-chart-series') || !!src.chartType;
    if (!declared) return null;
    var type = String(u.getAttribute('data-chart-type') || src.chartType || 'bar').toLowerCase().replace(/\s+/g, '');
    /* 环形图 / 圆环图 / 空心饼 都要归到 doughnut，注意「环形图」带「图」字也要认 */
    if (/doughnut|donut|ring|环|空心/.test(type)) type = 'doughnut';
    if (CHART_TYPES.indexOf(type) < 0) {
      if (/rose|玫瑰|南丁格尔/i.test(type)) type = 'rose';
      else if (/treemap|树图|矩形树/i.test(type)) type = 'treemap';
      else if (/funnel|漏斗/i.test(type)) type = 'funnel';
      else if (/radar|雷达/i.test(type)) type = 'radar';
      else if (/gauge|仪表/i.test(type)) type = 'gauge';
      else if (/pie|饼/i.test(type)) type = 'pie';
      else if (/line|折线|曲线/i.test(type)) type = 'line';
      else if (/area|面积/i.test(type)) type = 'area';
      else if (/hbar|条形|横向/i.test(type)) type = 'hbar';
      else if (/doughnut|donut|ring|环|空心/i.test(type)) type = 'doughnut';
      else type = 'bar';
    }
    var cats = jsonAttr(u, 'data-chart-cats');
    if (!(cats instanceof Array)) cats = src.categories instanceof Array ? src.categories : [];
    cats = cats.map(function (v) { return v == null ? '' : String(v); });
    var series = jsonAttr(u, 'data-chart-series');
    if (!(series instanceof Array) || !series.length) series = src.series instanceof Array ? src.series : [];
    series = series.map(function (s, i) {
      if (s instanceof Array) s = { name: '系列 ' + (i + 1), values: s };
      s = s && typeof s === 'object' ? s : {};
      var vals = s.values instanceof Array ? s.values : (s.data instanceof Array ? s.data : []);
      var cols = s.colors instanceof Array ? s.colors : (s.colorList instanceof Array ? s.colorList : null);
      return {
        name: String(s.name == null ? '系列 ' + (i + 1) : s.name),
        values: vals.map(chartNum),
        color: String(s.color || CHART_PALETTE[i % CHART_PALETTE.length]),
        colors: cols ? cols.map(function (c) { return String(c || ''); }) : null
      };
    });
    if (!series.length) series = [{ name: '数值', values: [], color: CHART_PALETTE[0] }];
    series.forEach(function (s) {
      while (s.values.length < cats.length) s.values.push(0);
      if (s.values.length > cats.length) s.values.length = cats.length;
    });
    /* 标题拆成独立图层后，图上那句才是用户实际看到 / 改过的，优先读它 */
    var layer = u.querySelector ? u.querySelector('[data-fr-title]') : null;
    var title = layer ? String(layer.textContent || '') : String(u.getAttribute('data-chart-title') || src.title || '');
    /* 数据齐全才允许重绘：模型偶尔会写出 data-chart-type 但 series 解析失败
       （引号转义、被净化截断），这时如果照样交给引擎画，clearChartBody 会先把
       它手绘的图形删掉、引擎又画不出东西，整块就变成空白。宁可留着原图。 */
    var values = 0;
    series.forEach(function (s) { values += s.values.length; });
    var unit = String(u.getAttribute('data-chart-unit') || src.unit || '');
    /* 占比图的标签口径：Wind 给的是原始权重时，前十合计通常不到 100%。
       这种图不能把标签重新归一成 100%，否则 9.31% 会被写成 13.x%。
       显式标记 raw，或单位本身就是 %，都按原始值显示；金额等其它单位仍按占比。 */
    var pctAttr = String(u.getAttribute('data-chart-pct') || '').toLowerCase();
    var rawPct = pctAttr === 'raw' || /%|百分/.test(unit);
    return {
      chartType: type,
      title: String(title).trim() ? title : '',
      unit: unit,
      categories: cats,
      series: series,
      rawPct: rawPct,
      /* 标题已经被拆成独立图层（可单独拖动）时为 true，引擎不再重复画一遍 */
      noTitle: u.getAttribute('data-fr-notitle') === '1',
      empty: !(cats.length > 0 && values > 0),
      style: readChartStyle(u, src),
      /* 用户手动拖过的标签偏移：{ 分类序号: [dx, dy] }，相对引擎自动排布 */
      labelOffsets: readLabelOffsets(u),
      /* 用户单独调过的标签样式：{ 分类序号: {size, color, weight} } */
      labelStyles: readLabelStyles(u)
    };
  }

  /* ---- 图表样式参数 -------------------------------------------------------
     复刻要「像原图」，就不能把圆角 / 缝宽 / 渐变 / 投影写死在引擎里。
     这些属性由模型从原图读出来挂在标签上，引擎照着画；Wind 抓数只改
     data-chart-cats / series / unit / pct（见 lib/push/wind.js 的 setChartAttr，
     它按属性名定点替换），不会把这些样式属性洗掉。
     没写属性时全部回落默认值 —— 老资料不需要迁移，画出来和以前一样。 */
  var STYLE_DEFAULTS = {
    radius: null,      /* 扇段 / 柱子的圆角像素；null = 用类型默认值 */
    gap: null,         /* 扇段之间的缝宽（描边宽） */
    grad: '',          /* 渐变：'' | 'linear' | 'radial' */
    gradTo: '',        /* 渐变终点色（起点色取扇区自身颜色） */
    shadow: null,      /* 投影模糊半径；0 = 明确关掉 */
    labelPos: '',      /* 标签位置：'' | 'outside' | 'inside' */
    labelSize: null,   /* 标签字号；null = 按画布自适应 */
    labelColor: '',    /* 标签颜色 */
    labelLine: null,   /* 引导线长度；null = 引擎默认 */
    inner: null,       /* 环形内径占比 0-1；null = 引擎默认 */
    ellipse: false     /* 原图是椭圆 / 异形轮廓：引擎画不了，退化成正圆并提示 */
  };

  function numAttr(u, name) {
    var raw = u.getAttribute(name);
    if (raw == null || String(raw).trim() === '') return null;
    var n = Number(raw);
    return isFinite(n) ? n : null;
  }

  function readChartStyle(u, src) {
    var s = src && src.style && typeof src.style === 'object' ? src.style : {};
    function pick(attr, key) {
      var v = u.getAttribute(attr);
      if (v == null || String(v).trim() === '') v = s[key];
      return v == null ? null : String(v).trim();
    }
    function num(attr, key) {
      var v = pick(attr, key);
      if (v == null || v === '') return null;
      var n = Number(v);
      return isFinite(n) ? n : null;
    }
    var grad = String(pick('data-chart-grad', 'grad') || '').toLowerCase();
    if (grad !== 'linear' && grad !== 'radial') grad = '';
    var pos = String(pick('data-chart-label', 'labelPos') || '').toLowerCase();
    if (pos !== 'inside' && pos !== 'outside') pos = '';
    return {
      radius: num('data-chart-radius', 'radius'),
      gap: num('data-chart-gap', 'gap'),
      grad: grad,
      gradTo: String(pick('data-chart-gradto', 'gradTo') || ''),
      shadow: num('data-chart-shadow', 'shadow'),
      labelPos: pos,
      labelSize: num('data-chart-labelsize', 'labelSize'),
      labelColor: String(pick('data-chart-labelcolor', 'labelColor') || ''),
      labelLine: num('data-chart-labelline', 'labelLine'),
      inner: num('data-chart-inner', 'inner'),
      ellipse: /^(1|true|yes|椭圆|异形)$/i.test(String(pick('data-chart-ellipse', 'ellipse') || ''))
    };
  }

  /* 样式写回标签：右栏改了样式要能存进组件库、跟着撤销栈回滚 */
  function writeChartStyle(u, st) {
    if (!u || !st) return;
    var map = [
      ['data-chart-radius', st.radius], ['data-chart-gap', st.gap],
      ['data-chart-grad', st.grad], ['data-chart-gradto', st.gradTo],
      ['data-chart-shadow', st.shadow], ['data-chart-label', st.labelPos],
      ['data-chart-labelsize', st.labelSize], ['data-chart-labelcolor', st.labelColor],
      ['data-chart-labelline', st.labelLine], ['data-chart-inner', st.inner]
    ];
    for (var i = 0; i < map.length; i += 1) {
      var name = map[i][0];
      var v = map[i][1];
      if (v == null || v === '') u.removeAttribute(name);
      else u.setAttribute(name, String(v));
    }
    if (st.ellipse) u.setAttribute('data-chart-ellipse', '1');
    else u.removeAttribute('data-chart-ellipse');
  }

  /* 数据写回 data-*：撤销栈只存 body.innerHTML，所以数据挂在属性上才能跟着 Ctrl+Z 一起回滚 */
  function writeChart(u, d) {
    if (!d) return;
    ensureChartKey(u);
    u.setAttribute('data-chart-type', d.chartType || 'bar');
    u.setAttribute('data-chart-cats', JSON.stringify(d.categories || []));
    u.setAttribute('data-chart-series', JSON.stringify(d.series || []));
    if (d.title) u.setAttribute('data-chart-title', String(d.title));
    else u.removeAttribute('data-chart-title');
    syncTitleLayer(u, d.title);
    if (d.unit) u.setAttribute('data-chart-unit', String(d.unit));
    else u.removeAttribute('data-chart-unit');
    var pie = isPieLike(String(d.chartType || ''));
    var raw = d.rawPct != null ? !!d.rawPct : /%|百分/.test(String(d.unit || ''));
    if (pie && raw) u.setAttribute('data-chart-pct', 'raw');
    else u.removeAttribute('data-chart-pct');
    writeChartStyle(u, d.style);
    u.removeAttribute('data-chart');
    if (!/chart/i.test(u.getAttribute('data-role') || '')) u.setAttribute('data-role', 'chart');
  }

  /* 标题层的文字跟着 data-chart-title 走：右栏改标题、图表转类型都不能让两者脱节 */
  function syncTitleLayer(u, t) {
    if (!u.querySelector) return false;
    var layer = u.querySelector('[data-fr-title]');
    if (!layer) return false;
    var s = String(t == null ? '' : t);
    if (s.trim()) {
      layer.textContent = s;
      layer.style.display = '';
    } else {
      layer.textContent = '';
      layer.style.display = 'none';
    }
    return true;
  }

  /* ===== 图表层已经画出来的信息，不允许再用手写图层重复一遍 =====
     模型即使被提示词要求「不要重复」，仍会在 ECharts 层之外手写一遍扇区名 / 百分比 /
     引线 / 端点圆点。这里做硬兜底：图表节点带 data-chart-cats/series 时，
     扫它之外的节点，文本命中 ≥2 项（分类名或对应数值）就判为重复层，直接删掉。
     保护项：名称像环心 / 合计的，或者中心点落在图表自身矩形内的文字（环心合计、图内注），
     这些是图表层画不出来的，必须保留。 */
  var CHART_SEL = '[data-chart-type],[data-chart-series],[data-chart]';
  var DUP_KEY_RE = /(leader|callout|guide|anno|dot|arrow|indicator)/i;
  var KEEP_KEY_RE = /(center|centre|hub|hole|total|sum|core|mid|inner|subtotal)/i;

  function normNum(s) {
    s = String(s);
    if (s.indexOf('.') < 0) return s.replace(/^0+(?=\d)/, '');
    return s.replace(/0+$/, '').replace(/\.$/, '');
  }

  function textNumSet(t) {
    var out = {};
    var re = /(\d+(?:\.\d+)?)/g;
    var m;
    var s = String(t || '');
    while ((m = re.exec(s))) out[normNum(m[1])] = 1;
    return out;
  }

  function hitAnyNumber(t, nums) {
    var got = textNumSet(t);
    for (var k in nums) { if (got[k]) return true; }
    return false;
  }

  function insideRect(n, r) {
    var b = null;
    try { b = n.getBoundingClientRect(); } catch (e) { return false; }
    if (!b || !b.width || !b.height) return false;
    var cx = (b.left + b.right) / 2;
    var cy = (b.top + b.bottom) / 2;
    var pad = 1;
    return cx > r.left + pad && cx < r.right - pad && cy > r.top + pad && cy < r.bottom - pad;
  }

  function dedupeChartLabels(root) {
    if (!root || !root.querySelectorAll) return 0;
    var charts = [];
    each(root.querySelectorAll(CHART_SEL), function (u) {
      var d = readChart(u);
      if (!d || !d.categories.length) return;
      var nums = {};
      each(d.series, function (s) {
        each(s.values, function (v) {
          var n = Math.round(chartNum(v) * 100) / 100;
          if (n) nums[normNum(String(n))] = 1;
        });
      });
      var cats = [];
      each(d.categories, function (c) {
        var s = String(c == null ? '' : c).trim();
        if (s.length >= 2) cats.push(s);
      });
      charts.push({ el: u, cats: cats, nums: nums });
    });
    if (!charts.length) return 0;

    var doomed = [];
    var isDoomed = function (n) { return doomed.indexOf(n) >= 0; };

    each(charts, function (ch) {
      var crect = null;
      try { crect = ch.el.getBoundingClientRect(); } catch (e) { crect = null; }

      /* 1) 文字层：同时命中分类名与数值 → 和图表层重复 */
      each(root.querySelectorAll('[data-k], [data-role]'), function (n) {
        if (n === root || n === ch.el || ch.el.contains(n)) return;
        if (n.querySelector && n.querySelector(CHART_SEL)) return;
        if (SKIP[n.tagName]) return;
        if (KEEP_KEY_RE.test(String(n.getAttribute('data-k') || ''))) return;
        if (crect && insideRect(n, crect)) return;
        var t = String(n.textContent || '').trim();
        if (!t || t.length > 240) return;
        var catHits = 0;
        each(ch.cats, function (c) { if (t.indexOf(c) >= 0) catHits += 1; });
        var hits = catHits + (hitAnyNumber(t, ch.nums) ? 1 : 0);
        if (hits >= 2) doomed.push(n);
      });

      /* 2) 引线 / 端点圆点 / 角标：名字认得出来且自身不含文字，就是图表层的附件 */
      each(root.querySelectorAll('[data-k]'), function (n) {
        if (n === root || n === ch.el || ch.el.contains(n)) return;
        if (n.querySelector && n.querySelector(CHART_SEL)) return;
        if (!DUP_KEY_RE.test(String(n.getAttribute('data-k') || ''))) return;
        if (String(n.textContent || '').trim()) return;
        if (!n.querySelector('svg, path, polyline, line, circle, polygon, rect, ellipse')) return;
        doomed.push(n);
      });
    });

    var removed = 0;
    var names = [];
    each(doomed, function (n) {
      var p = n.parentNode;
      if (!p) return;
      var a = p;
      while (a && a !== root) { if (isDoomed(a)) return; a = a.parentNode; }
      names.push(String(n.getAttribute('data-k') || n.getAttribute('data-role') || n.tagName).slice(0, 40));
      p.removeChild(n);
      removed += 1;
    });
    if (removed) {
      try {
        console.info('[free-replica] 图表层已经渲染的信息不再重复，丢弃 ' + removed + ' 个冗余图层：' +
          names.slice(0, 12).join(', ') + (names.length > 12 ? ' …' : ''));
      } catch (e) { /* 控制台不可用就算了 */ }
    }
    return removed;
  }

  function chartBox(u, ctl) {
    if (isSvgNode(u)) {
      var vb = String(u.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
      if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { w: vb[2], h: vb[3] };
      var aw = parseFloat(u.getAttribute('width'));
      var ah = parseFloat(u.getAttribute('height'));
      if (aw > 0 && ah > 0) return { w: aw, h: ah };
    }
    var r = ctl.rectOf(u);
    /* 还没进编辑态时块可能没被撑开，退回它自己写死的宽高，别画成一个小方块 */
    var w = r.w > 8 ? r.w : (parseFloat(u.style.width) || 520);
    var h = r.h > 8 ? r.h : (parseFloat(u.style.height) || 300);
    return { w: Math.max(60, w), h: Math.max(48, h) };
  }

  function escTx(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmtVal(v) {
    var n = chartNum(v);
    var a = Math.abs(n);
    if (a >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
    if (a >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
    return String(Math.round(n * 100) / 100);
  }
  function niceMax(v) {
    if (!(v > 0)) return 1;
    var exp = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var f = v / exp;
    var m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 3 ? 3 : f <= 5 ? 5 : f <= 7.5 ? 7.5 : 10;
    return m * exp;
  }
  function truncTx(s, maxChars) {
    var t = String(s == null ? '' : s);
    return t.length > maxChars ? t.slice(0, Math.max(1, maxChars - 1)) + '…' : t;
  }
  function svgText(x, y, txt, o) {
    o = o || {};
    return '<text x="' + round2(x) + '" y="' + round2(y) + '" text-anchor="' + (o.anchor || 'middle') +
      '" font-family=\'' + CHART_FONT + '\' font-size="' + (o.size || 10) +
      '" font-weight="' + (o.weight || 400) + '" fill="' + (o.fill || '#5A6B85') + '">' + escTx(txt) + '</text>';
  }

  /* ---------- ECharts 渲染层 ----------
     画布 iframe 的 CSP 是 default-src 'none'，脚本进不去；但实例跑在父窗口、容器却是画布文档里的
     一个 div —— CSP 只约束子文档自己去加载资源，不拦父文档往子 DOM 里画。实测 5.5.1 + svg
     renderer 可正常出图，所以图表本体交给真正的图表引擎，不再拼死 SVG 坐标。
     实例按容器节点登记：重绘前复用 + resize，撤销 / 销毁时统一 dispose，避免实例泄漏。 */
  var __chartHosts = []; /* [{ el, inst }] */

  function ecLib() {
    return (typeof window !== 'undefined' && window.echarts) || null;
  }

  function chartInstOf(el) {
    for (var i = 0; i < __chartHosts.length; i += 1) {
      if (__chartHosts[i].el === el) return __chartHosts[i].inst;
    }
    return null;
  }

  function bindChartInst(el, inst) {
    for (var i = 0; i < __chartHosts.length; i += 1) {
      if (__chartHosts[i].el === el) { __chartHosts[i].inst = inst; return inst; }
    }
    __chartHosts.push({ el: el, inst: inst });
    return inst;
  }

  function disposeChartInst(el) {
    var inst = chartInstOf(el);
    if (!inst) return;
    try { inst.dispose(); } catch (e) { /* 已销毁 */ }
    for (var i = __chartHosts.length - 1; i >= 0; i -= 1) {
      if (__chartHosts[i].el === el) __chartHosts.splice(i, 1);
    }
  }

  function disposeAllCharts() {
    for (var i = 0; i < __chartHosts.length; i += 1) {
      try { __chartHosts[i].inst.dispose(); } catch (e) { /* 忽略 */ }
    }
    __chartHosts = [];
  }

  /* 图层被删 / 快照写回后，容器已经脱离文档，实例就没用了，顺手回收 */
  function sweepDetachedCharts() {
    for (var i = __chartHosts.length - 1; i >= 0; i -= 1) {
      var el = __chartHosts[i].el;
      if (el && el.isConnected === false) {
        try { __chartHosts[i].inst.dispose(); } catch (e) { /* 忽略 */ }
        __chartHosts.splice(i, 1);
      }
    }
  }

  function chartHostsOf(ctl) {
    try { return Array.prototype.slice.call(ctl.doc.body.querySelectorAll('[data-fr-echarts]')); }
    catch (e) { return []; }
  }

  /* 序列化前把引擎容器整体摘下来再挂回去：直接改 innerHTML 会毁掉实例持有的 SVG 根节点，
     摘节点不会 —— 同一个节点连同子树原地来回，实例仍然有效。这样撤销栈里就不会塞进整份引擎 SVG。 */
  function bodyHtmlFor(ctl) {
    var hs = chartHostsOf(ctl);
    var info = [];
    for (var i = 0; i < hs.length; i += 1) {
      var p = hs[i].parentNode;
      if (!p) { info.push(null); continue; }
      info.push({ p: p, next: hs[i].nextSibling });
      p.removeChild(hs[i]);
    }
    var html = ctl.doc.body.innerHTML;
    for (var j = 0; j < hs.length; j += 1) {
      if (!info[j]) continue;
      info[j].p.insertBefore(hs[j], info[j].next);
    }
    return html;
  }

  var EC_AXIS = '#6B7A90';
  var EC_GRID = '#EDF1F7';

  /* 把 readChart 出来的数据 + 容器尺寸翻成 ECharts option。样式取 charts.js 的已验证写法：
     环形用 ['46%','68%'] 双半径 + 圆角扇段 + 白缝 + 引线标签，柱形按方向给圆角，折线/面积同源。 */
  function buildChartOption(d, box, auto) {
    var cats = d.categories || [];
    var series = d.series || [];
    var type = d.chartType;
    var w = Math.max(60, box.w);
    var h = Math.max(48, box.h);
    var isPie = isPieLike(type);
    var isH = type === 'hbar';
    var isLine = type === 'line' || type === 'area';
    var isArea = type === 'area';
    var compact = w < 320 || h < 200;
    var fs = compact ? 10 : 11;
    var maxLen = cats.reduce(function (m, c) { return Math.max(m, String(c).length); }, 0);
    var crowded = cats.length * Math.max(2, maxLen) * 6.2 > (w - 56);
    var showVal = !compact && cats.length * Math.max(1, series.length) <= 18;
    var unit = d.unit || '';
    var fewSeries = series.length === 1;
    var withUnit = fewSeries && !!unit && cats.length <= 8;
    /* 标题已被拆成独立图层时，引擎这边不再画，避免同一句话出现两遍 */
    var showTitle = !!d.title && !d.noTitle;

    var opt = {
      backgroundColor: 'transparent',
      animation: false,
      textStyle: { fontFamily: CHART_FONT },
      tooltip: { show: false },
      title: showTitle ? {
        text: d.title,
        left: 'center',
        top: 4,
        textStyle: {
          fontSize: Math.max(11, Math.min(17, Math.round(w / 30))),
          color: '#1F2329',
          fontWeight: 600,
          fontFamily: CHART_FONT
        }
      } : { show: false },
      legend: { show: false }
    };

    if (isPie) {
      var vals = series[0] ? series[0].values : [];
      opt.color = sliceColors(series, cats.length);
      var st = d.style || STYLE_DEFAULTS;
      var geo = pieLayout(d, box);
      var outerPct = geo.outerPct;
      var innerPct = geo.innerPct;
      var lm = geo.metrics;
      /* 标签位置由 pieLabelPlan 自己算（Excel 式双栏，标签不压环、不互相叠、不出框）。
         实测纯引擎的 alignTo:'labelLine' 在长尾数据下会把标签压进环里 ——
         「电力设备及新能源」离圆心 61px 而环外半径 99px —— 所以不再交给引擎排。
         拖拽仍然用 labelLayout.draggable，拖完的偏移存在 data-chart-lboff。 */
      var lfs = lm.lfs;
      var pieSeries = {
        type: 'pie',
        radius: innerPct > 0 ? [innerPct.toFixed(1) + '%', outerPct.toFixed(1) + '%'] : outerPct.toFixed(1) + '%',
        center: ['50%', '50%'],
        /* 保持 0：扇区角度严格按数据比例，极小扇区不会被撑大，
           标签由 minShowLabelAngle 决定隐不隐藏，而不是靠把扇区撑开。 */
        minAngle: 0,
        /* 环外：位置由 pieLabelPlan 算准了，引擎不要再二次避让（会把双栏挪乱）。
           环内：标签就在扇区里，交给引擎自己的 avoidLabelOverlap 避让。 */
        avoidLabelOverlap: !!geo.inside,
        /* 扇区小于这个角度就不画标签：0.3% 这种长尾硬要画出来只会挤成一团 */
        minShowLabelAngle: geo.minLabelAngle,
        itemStyle: pieBaseItemStyle(st),
        label: {
          show: true,
          position: geo.inside ? 'inside' : 'outside',
          /* 位置由 labelLayout 给绝对坐标；这里不设 alignTo / edgeDistance，
             否则引擎会按 labelLine 模式再算一遍、把标签推回环上。 */
          /* 默认是 truncate：长行业名会被截成「…」，这里允许换行 */
          overflow: 'break',
          fontSize: lfs,
          color: st.labelColor || '#44506A',
          fontFamily: CHART_FONT,
          lineHeight: lm.lh,
          formatter: function (p) {
            var name = p.name == null ? '' : String(p.name);
            var pct;
            /* 原始占比模式（Wind 前十行业权重）：显示接口返回的原始值，
               不按当前扇区总和再折算；固定两位小数，11 也写成 11.00。 */
            if (d.rawPct) pct = (isFinite(p.value) ? p.value : 0).toFixed(2);
            else pct = String(Math.round(p.percent * 100) / 100);
            return name + '\n' + pct + '%';
          }
        },
        labelLine: {
          show: !geo.inside,
          length: st.labelLine != null ? st.labelLine : 12,
          length2: Math.max(0, lm.lineGap - (st.labelLine != null ? st.labelLine : 12)),
          smooth: false,
          lineStyle: { width: 1, color: '#B9C2D4' }
        },
        emphasis: { scale: true, scaleSize: 5 },
        data: cats.map(function (n, i) {
          var one = { name: n, value: chartNum(vals[i]) };
          /* 渐变 / 逐段配色都要落到每一段的 itemStyle 上 */
          var col = sliceColors(series, cats.length)[i];
          var fill = pieSliceFill(st, col);
          if (fill !== col) one.itemStyle = { color: fill };
          /* 逐个标签的样式（Excel 里点中一个标签改字号 / 颜色 / 加粗）。
             实测 data[i].label 会完整覆盖 series.label 的同名字段，
             没写的字段仍然继承 series 上的默认值。 */
          var ls = (d.labelStyles || {})[String(i)];
          if (ls) {
            var lo = {};
            if (isFinite(ls.size) && ls.size > 0) { lo.fontSize = ls.size; lo.lineHeight = ls.size + 3; }
            if (ls.color) lo.color = ls.color;
            if (ls.weight) lo.fontWeight = ls.weight;
            one.label = lo;
          }
          return one;
        })
      };
      if (type === 'rose') pieSeries.roseType = 'radius';
      if (geo.inside) {
        /* 环内标签：位置就在扇区里，交给引擎排 + 避让；只保留拖拽能力 */
        pieSeries.labelLayout = function (params) {
          var key = String(params.dataIndex);
          var r = params.labelRect;
          if (r && isFinite(r.x) && isFinite(r.y)) {
            auto[key] = { x: r.x, y: r.y, w: r.width || 0, h: r.height || 0 };
          }
          var out = { draggable: true, hideOverlap: true, moveOverlap: 'shiftY' };
          var off = (d.labelOffsets || {})[key];
          if (off && r && isFinite(r.x) && isFinite(r.y)) {
            var al = params.align, va = params.verticalAlign;
            out.x = r.x + (al === 'right' ? r.width : al === 'center' ? r.width / 2 : 0) + off[0];
            out.y = r.y + (va === 'middle' ? r.height / 2 : va === 'bottom' ? r.height : 0) + off[1];
            out.hideOverlap = false;
          }
          return out;
        };
      } else {
        /* 先排一次：拿 hidden（放不下被砍掉的标签）去关 label / labelLine，
           否则引擎会拿自己的自动位置把它们补画出来，反而更乱。 */
        var planned = pieLabelPlan(d, box);
        pieSeries.labelLayout = pieLabelLayout(d, box, auto || {});
        if (planned.hidden && Object.keys(planned.hidden).length) {
          pieSeries.data.forEach(function (one, i) {
            if (!planned.hidden[String(i)]) return;
            one.label = { show: false };
            one.labelLine = { show: false };
          });
        }
      }
      opt.series = [pieSeries];
      return opt;
    }

    /* ---- 扩容的四种图型：都是 ECharts 5.5.1 完整包里的原生 series ---- */
    if (type === 'funnel') {
      var fvals = series[0] ? series[0].values : [];
      opt.color = sliceColors(series, cats.length);
      opt.series = [{
        type: 'funnel',
        left: '8%', top: 10, bottom: 10, width: '84%',
        sort: 'descending', gap: 2,
        minSize: '12%', maxSize: '100%',
        label: {
          show: true, position: 'inside', fontSize: fs, color: '#ffffff', fontFamily: CHART_FONT,
          formatter: function (p) { return p.name + ' ' + fmtVal(p.value) + (unit ? ' ' + unit : ''); }
        },
        itemStyle: { borderColor: '#ffffff', borderWidth: 1 },
        data: cats.map(function (n, i) { return { name: n, value: chartNum(fvals[i]) }; })
      }];
      return opt;
    }

    if (type === 'treemap') {
      var tvals = series[0] ? series[0].values : [];
      opt.color = sliceColors(series, cats.length);
      opt.series = [{
        type: 'treemap',
        left: 4, top: showTitle ? 30 : 6, right: 4, bottom: 6,
        roam: false, nodeClick: false, breadcrumb: { show: false },
        itemStyle: { borderColor: '#ffffff', borderWidth: 2, gapWidth: 2 },
        label: {
          show: true, fontSize: fs, fontFamily: CHART_FONT, color: '#ffffff',
          formatter: function (p) { return p.name + '\n' + fmtVal(p.value) + (unit ? ' ' + unit : ''); }
        },
        data: cats.map(function (n, i) {
          return { name: n, value: Math.max(0, chartNum(tvals[i])), itemStyle: { color: sliceColors(series, cats.length)[i] } };
        })
      }];
      return opt;
    }

    if (type === 'radar') {
      var rvals = series.map(function (s) { return s.values; });
      var rmax = 0;
      rvals.forEach(function (vs) { vs.forEach(function (v) { rmax = Math.max(rmax, Math.abs(chartNum(v))); }); });
      rmax = niceMax(rmax);
      opt.color = series.map(function (s) { return s.color; });
      opt.radar = {
        radius: Math.max(30, Math.min(w, h) / 2 - 34),
        center: ['50%', showTitle ? '56%' : '52%'],
        indicator: cats.map(function (n) { return { name: n, max: rmax }; }),
        axisName: { fontSize: fs, color: EC_AXIS, fontFamily: CHART_FONT },
        splitLine: { lineStyle: { color: EC_GRID } },
        splitArea: { show: false }
      };
      opt.series = [{
        type: 'radar',
        symbolSize: 4,
        lineStyle: { width: 2 },
        areaStyle: { opacity: 0.16 },
        label: { show: false },
        data: series.map(function (s) {
          return { name: s.name, value: s.values.map(chartNum), itemStyle: { color: s.color } };
        })
      }];
      return opt;
    }

    if (type === 'gauge') {
      var gv = series[0] && series[0].values.length ? chartNum(series[0].values[0]) : 0;
      var gmax = niceMax(Math.max(gv, Math.abs(chartNum(series[0] && series[0].values[1]))));
      opt.series = [{
        type: 'gauge',
        startAngle: 210, endAngle: -30,
        min: 0, max: gmax || 100,
        radius: Math.max(30, Math.min(w, h) / 2 - 14),
        center: ['50%', showTitle ? '58%' : '55%'],
        progress: { show: true, width: 12 },
        axisLine: { lineStyle: { width: 12, color: [[1, '#E8EDF5']] } },
        axisLabel: { fontSize: fs - 1, color: EC_AXIS, fontFamily: CHART_FONT },
        pointer: { width: 4 },
        detail: {
          valueAnimation: false, fontSize: Math.max(14, Math.round(Math.min(w, h) / 9)),
          color: series[0] ? series[0].color : CHART_PALETTE[0], fontFamily: CHART_FONT,
          formatter: function (v) { return fmtVal(v) + (unit ? ' ' + unit : ''); }
        },
        data: [{ value: gv, name: cats[0] || '' }]
      }];
      return opt;
    }

    var catLabel = {
      fontSize: fs,
      color: EC_AXIS,
      fontFamily: CHART_FONT,
      interval: 0,
      hideOverlap: false,
      lineHeight: fs + 4
    };
    if (crowded && !isH) {
      catLabel.rotate = 34;
      catLabel.align = 'right';
      catLabel.verticalAlign = 'top';
      catLabel.margin = 10;
    }
    var catAxis = {
      type: 'category',
      data: cats,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: '#DCE3EE' } },
      axisLabel: catLabel
    };
    var valAxis = {
      type: 'value',
      name: unit || '',
      nameLocation: 'end',
      nameGap: 8,
      nameTextStyle: { color: '#8794A8', fontSize: fs - 1, fontFamily: CHART_FONT, align: 'left' },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { fontSize: fs, color: EC_AXIS, fontFamily: CHART_FONT },
      splitLine: { lineStyle: { color: EC_GRID } }
    };
    if (isH) { opt.yAxis = catAxis; opt.xAxis = valAxis; }
    else { opt.xAxis = catAxis; opt.yAxis = valAxis; }

    /* 图例已经拆成独立图层时，引擎这边就不再画，绘图区要给它让出位置 */
    var legendInLayer = !!d.legendLayer;
    opt.grid = {
      left: isH ? 10 : 8,
      right: isH ? 28 : 14,
      top: (d.title ? Math.max(30, 26 + fs) : 12) + (legendInLayer ? fs + 16 : 0),
      bottom: (crowded && !isH) ? Math.min(64, Math.round(maxLen * 6.4) + 16) : 6,
      containLabel: true
    };

    if (series.length > 1 && !legendInLayer) {
      opt.legend = {
        show: true,
        top: d.title ? 2 : 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 8,
        itemGap: 10,
        textStyle: { fontSize: fs - 1, color: '#5A6B85', fontFamily: CHART_FONT }
      };
    }

    opt.series = series.map(function (s) {
      var cols = s.colors && s.colors.length ? s.colors : null;
      var data = (s.values || []).map(function (v, i) {
        var val = chartNum(v);
        if (!isLine && cols && cols[i]) return { value: val, itemStyle: { color: cols[i] } };
        return val;
      });
      var base = { name: s.name, type: isLine ? 'line' : 'bar', emphasis: { focus: 'series' } };
      if (isLine) {
        base.smooth = true;
        base.symbol = 'circle';
        base.symbolSize = compact ? 4 : 5;
        base.lineStyle = { width: compact ? 2 : 2.6, color: s.color };
        base.itemStyle = { color: s.color };
        if (isArea) base.areaStyle = { opacity: 0.18, color: s.color };
        base.label = {
          show: showVal,
          position: 'top',
          fontSize: fs - 1,
          color: '#44506A',
          fontFamily: CHART_FONT,
          formatter: function (p) { return fmtVal(p.value) + (withUnit ? ' ' + unit : ''); }
        };
      } else {
        var slot = (isH ? h : w) * 0.62 / Math.max(1, cats.length * Math.max(1, series.length));
        base.barMaxWidth = Math.max(10, Math.min(44, Math.round(slot * 0.8)));
        base.itemStyle = {
          color: s.color,
          borderRadius: isH ? [0, 4, 4, 0] : [4, 4, 0, 0]
        };
        if (series.length > 1) { base.barGap = '12%'; base.barCategoryGap = '34%'; }
        base.label = {
          show: showVal,
          position: isH ? 'right' : 'top',
          fontSize: fs - 1,
          color: '#44506A',
          fontFamily: CHART_FONT,
          formatter: function (p) { return fmtVal(p.value) + (withUnit ? ' ' + unit : ''); }
        };
      }
      base.data = data;
      return base;
    });
    return opt;
  }

  /* 纯字符串拼一份 SVG 内容：柱 / 折线 / 面积 / 条形 / 饼 / 环形 */
  function chartMarkup(d, w, h) {
    var cats = d.categories || [];
    var series = d.series || [];
    var type = d.chartType;
    var unit = d.unit || '';
    var out = [];
    var top = 8;
    if (d.title) {
      out.push(svgText(w / 2, top + 12, d.title, { size: Math.min(15, Math.max(10, w / 34)), weight: 700, fill: '#1F2329' }));
      top += 24;
    }

    /* —— 饼图 / 环形图：逐段配色 + 圆角扇段 + 缝 + 投影 + 两侧引线标签 —— */
    if (type === 'pie' || type === 'doughnut') {
      var vals = series[0].values;
      var n = Math.max(vals.length, cats.length);
      var total = 0;
      for (var i = 0; i < vals.length; i += 1) total += Math.max(0, vals[i]);
      var cols = sliceColors(series, n);
      var names = [];
      for (var ni = 0; ni < n; ni += 1) names.push(cats[ni] == null ? '' : String(cats[ni]));
      var usableH = Math.max(40, h - top);
      /* 段数不多且画布够宽时，学原图用两侧引线标签，不再挤一列图例 */
      var lead = n >= 3 && n <= 14 && w >= 420;
      var sideW = lead ? Math.max(84, Math.min(150, w * 0.23)) : (w >= 340 ? Math.min(180, w * 0.4) : 0);
      var cx = lead ? w / 2 : (w - sideW) / 2;
      var cy = top + usableH / 2;
      var rr = Math.max(10, Math.min((w - sideW * (lead ? 2 : 1)) / 2 - 12, usableH / 2 - 12));
      var ir = type === 'doughnut' ? rr * 0.58 : 0;
      if (!total) {
        out.push('<circle cx="' + round2(cx) + '" cy="' + round2(cy) + '" r="' + round2(rr) + '" fill="none" stroke="#E8EDF5" stroke-width="2"/>');
        out.push(svgText(cx, cy + 4, '暂无数据', { size: 12, fill: '#9AA7BB' }));
      } else {
        var fid = 'csPie' + (__chartFxSeq += 1);
        out.push('<defs><filter id="' + fid + '" x="-30%" y="-30%" width="160%" height="160%">' +
          '<feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#1B2A4A" flood-opacity="0.16"/></filter></defs>');
        out.push('<g filter="url(#' + fid + ')">');
        /* 同色粗描边把尖角磨成圆角，缝后面用白线切出来 */
        var cornerW = Math.max(0, Math.min(rr * 0.05, 6));
        var ang = -Math.PI / 2;
        var arcs = [];
        for (var k = 0; k < vals.length; k += 1) {
          var v = Math.max(0, vals[k]);
          if (!v) continue;
          var sw = (v / total) * Math.PI * 2;
          var a1 = ang;
          var a2 = ang + sw;
          ang = a2;
          var big = sw > Math.PI ? 1 : 0;
          var p1 = [cx + rr * Math.cos(a1), cy + rr * Math.sin(a1)];
          var p2 = [cx + rr * Math.cos(a2), cy + rr * Math.sin(a2)];
          var dpath;
          if (!ir) {
            dpath = 'M' + round2(cx) + ' ' + round2(cy) + ' L' + round2(p1[0]) + ' ' + round2(p1[1]) +
              ' A' + round2(rr) + ' ' + round2(rr) + ' 0 ' + big + ' 1 ' + round2(p2[0]) + ' ' + round2(p2[1]) + ' Z';
          } else {
            var q1 = [cx + ir * Math.cos(a1), cy + ir * Math.sin(a1)];
            var q2 = [cx + ir * Math.cos(a2), cy + ir * Math.sin(a2)];
            dpath = 'M' + round2(p1[0]) + ' ' + round2(p1[1]) +
              ' A' + round2(rr) + ' ' + round2(rr) + ' 0 ' + big + ' 1 ' + round2(p2[0]) + ' ' + round2(p2[1]) +
              ' L' + round2(q2[0]) + ' ' + round2(q2[1]) +
              ' A' + round2(ir) + ' ' + round2(ir) + ' 0 ' + big + ' 0 ' + round2(q1[0]) + ' ' + round2(q1[1]) + ' Z';
          }
          out.push('<path d="' + dpath + '" fill="' + escTx(cols[k]) + '" stroke="' + escTx(cols[k]) +
            '" stroke-width="' + round2(cornerW) + '" stroke-linejoin="round"/>');
          arcs.push({ a1: a1, a2: a2, mid: (a1 + a2) / 2, k: k, v: v, color: cols[k] });
        }
        out.push('</g>');
        if (arcs.length > 1) {
          var gw = Math.max(2, Math.min(7, rr * 0.04));
          for (var gi2 = 0; gi2 < arcs.length; gi2 += 1) {
            var ga = arcs[gi2].a1;
            var r0 = ir ? ir - 1 : 0;
            var r1 = rr + cornerW / 2;
            out.push('<line x1="' + round2(cx + r0 * Math.cos(ga)) + '" y1="' + round2(cy + r0 * Math.sin(ga)) +
              '" x2="' + round2(cx + r1 * Math.cos(ga)) + '" y2="' + round2(cy + r1 * Math.sin(ga)) +
              '" stroke="#FFFFFF" stroke-width="' + round2(gw) + '" stroke-linecap="round"/>');
          }
        }
        /* 环心写总计，环形图专属 */
        if (ir) {
          out.push(svgText(cx, cy - 2, fmtVal(total) + unit, { size: Math.min(16, rr / 4), weight: 700, fill: '#1F2329' }));
          out.push(svgText(cx, cy + 14, '合计', { size: 9.5, fill: '#8494AB' }));
        }
        if (lead) {
          /* 两侧引线标签：名称靠圆、百分比靠画布边，左右各占一列，纵向防重叠 */
          var items = [];
          for (var la = 0; la < arcs.length; la += 1) {
            var ar = arcs[la];
            var cosA = Math.cos(ar.mid);
            var sinA = Math.sin(ar.mid);
            items.push({
              right: cosA >= 0,
              ax: cx + (rr + 1) * cosA,
              ay: cy + (rr + 1) * sinA,
              y: cy + (rr + 20) * sinA,
              pct: (ar.v / total) * 100,
              text: truncTx(names[ar.k], Math.max(2, Math.floor((sideW - 16) / 11))),
              color: ar.color
            });
          }
          var minY = top + 10;
          var maxY = h - 8;
          [true, false].forEach(function (right) {
            var box = items.filter(function (it) { return it.right === right; });
            if (!box.length) return;
            box.sort(function (a, b) { return a.y - b.y; });
            var span = Math.max(0, maxY - minY);
            if (box.length > 1) {
              /* 先按自然位置排序，再等距铺开：间距夹在 13~40，整列以自然位置均值为中心，
                 这样一列标签不会被挤在圆的一侧，也不会散到画布外 */
              var mean = 0;
              for (var qm = 0; qm < box.length; qm += 1) mean += box[qm].y;
              mean /= box.length;
              var step = Math.max(13, Math.min(40, span / (box.length - 1)));
              var start = mean - (step * (box.length - 1)) / 2;
              if (start < minY) start = minY;
              if (start + step * (box.length - 1) > maxY) start = Math.max(minY, maxY - step * (box.length - 1));
              for (var q = 0; q < box.length; q += 1) box[q].y = start + step * q;
            } else {
              box[0].y = Math.max(minY, Math.min(maxY, box[0].y));
            }
            var colX = right ? Math.min(w - 10, cx + rr + 26) : Math.max(10, cx - rr - 26);
            var endX = right ? w - 6 : 6;
            for (var q4 = 0; q4 < box.length; q4 += 1) {
              var it2 = box[q4];
              var elbowX = right ? colX - 10 : colX + 10;
              out.push('<polyline points="' + round2(it2.ax) + ',' + round2(it2.ay) + ' ' + round2(elbowX) + ',' + round2(it2.y) + ' ' + round2(colX) + ',' + round2(it2.y) +
                '" fill="none" stroke="' + escTx(it2.color) + '" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>');
              out.push('<circle cx="' + round2(it2.ax) + '" cy="' + round2(it2.ay) + '" r="2" fill="' + escTx(it2.color) + '"/>');
              out.push(svgText(right ? colX + 4 : colX - 4, it2.y + 3.5, it2.text, { anchor: right ? 'start' : 'end', size: 10, fill: '#3B4D6D' }));
              out.push(svgText(endX, it2.y + 3.5, trimPct(it2.pct), { anchor: right ? 'end' : 'start', size: 10, weight: 600, fill: '#1F2329' }));
            }
          });
        }
      }
      if (!total) return out.join('');
      if (lead) return out.join('');
      if (sideW) {
        var lh = Math.min(20, Math.max(13, (h - top) / Math.max(1, cats.length)));
        var ly = top + Math.max(6, ((h - top) - lh * cats.length) / 2);
        for (var m = 0; m < cats.length; m += 1) {
          var pct2 = total ? (Math.max(0, vals[m]) / total) * 100 : 0;
          out.push('<rect x="' + round2(w - sideW + 4) + '" y="' + round2(ly + m * lh + lh / 2 - 4) + '" width="8" height="8" rx="2" fill="' + escTx(cols[m]) + '"/>');
          out.push(svgText(w - sideW + 18, ly + m * lh + lh / 2 + 3, truncTx(cats[m], Math.floor((sideW - 70) / 6)), { anchor: 'start', size: 10, fill: '#3B4D6D' }));
          out.push(svgText(w - 6, ly + m * lh + lh / 2 + 3, pct2.toFixed(1) + '%', { anchor: 'end', size: 10, weight: 600, fill: '#5A6B85' }));
        }
      }
      return out.join('');
    }

    /* —— 条形图（横向） —— */
    if (type === 'hbar') {
      var labelW = Math.min(Math.max(44, w * 0.24), 110);
      var hPadL = labelW + 8;
      var hPadR = 40;
      var plotH2 = Math.max(10, h - top - 6);
      var rows = Math.max(1, cats.length);
      var rowH = plotH2 / rows;
      var maxH = 0;
      series.forEach(function (s) { s.values.forEach(function (v) { if (v > maxH) maxH = v; }); });
      var topH = niceMax(maxH * 1.02);
      var barH = Math.max(3, Math.min(18, (rowH * 0.62) / series.length));
      for (var ri = 0; ri < rows; ri += 1) {
        var yBase = top + ri * rowH + rowH / 2;
        out.push('<line x1="' + round2(hPadL) + '" y1="' + round2(yBase - rowH / 2 + 1) + '" x2="' + round2(hPadL) + '" y2="' + round2(yBase + rowH / 2 - 1) + '" stroke="#EEF2F8"/>');
        out.push(svgText(hPadL - 6, yBase + 3.5, truncTx(cats[ri], Math.floor(labelW / 11)), { anchor: 'end', size: 10, fill: '#5A6B85' }));
        for (var sj = 0; sj < series.length; sj += 1) {
          var val = Math.max(0, series[sj].values[ri] || 0);
          var bw2 = topH ? ((w - hPadL - hPadR) * val) / topH : 0;
          var yy = yBase - (barH * series.length) / 2 + sj * barH;
          out.push('<rect x="' + round2(hPadL) + '" y="' + round2(yy) + '" width="' + round2(Math.max(0.6, bw2)) + '" height="' + round2(barH - 1.5) + '" rx="2" fill="' + escTx(series[sj].color) + '"/>');
          if (bw2 > 24) out.push(svgText(hPadL + bw2 - 5, yy + barH / 2 + 3, fmtVal(val) + unit, { anchor: 'end', size: 9.5, fill: '#FFFFFF' }));
        }
      }
      return out.join('');
    }

    /* —— 柱 / 折线 / 面积 —— */
    var padL = 42;
    var padR = 12;
    var padB = cats.length ? 24 : 10;
    var plotW = Math.max(10, w - padL - padR);
    var plotH = Math.max(10, h - top - padB);
    var maxV = 0;
    series.forEach(function (s) { s.values.forEach(function (v) { if (v > maxV) maxV = v; }); });
    var topV = niceMax(maxV * 1.05);
    var ticks = plotH > 90 ? 4 : 2;
    for (var t = 0; t <= ticks; t += 1) {
      var gy = top + plotH - (plotH * t) / ticks;
      out.push('<line x1="' + round2(padL) + '" y1="' + round2(gy) + '" x2="' + round2(padL + plotW) + '" y2="' + round2(gy) + '" stroke="#EEF2F8" stroke-width="1"/>');
      out.push(svgText(padL - 6, gy + 3, fmtVal((topV * t) / ticks), { anchor: 'end', size: 9.5, fill: '#8494AB' }));
    }
    if (unit) out.push(svgText(padL - 6, top + 2, unit, { anchor: 'end', size: 9, fill: '#A7B3C4' }));

    var slot = plotW / Math.max(1, cats.length);
    var baseY = top + plotH;
    var m2 = series.length;

    if (type === 'bar') {
      var bw = Math.max(3, Math.min(30, (slot * 0.66) / m2));
      for (var ci = 0; ci < cats.length; ci += 1) {
        for (var si = 0; si < m2; si += 1) {
          var v2 = Math.max(0, series[si].values[ci] || 0);
          var bh = topV ? (plotH * v2) / topV : 0;
          var bx = padL + slot * ci + slot / 2 - (bw * m2) / 2 + bw * si;
          out.push('<rect x="' + round2(bx) + '" y="' + round2(baseY - bh) + '" width="' + round2(bw - 1.5) + '" height="' + round2(Math.max(0.6, bh)) + '" rx="2" fill="' + escTx(series[si].color) + '"/>');
        }
      }
    } else {
      for (var li = 0; li < m2; li += 1) {
        var pts = [];
        for (var pi = 0; pi < cats.length; pi += 1) {
          var pv = Math.max(0, series[li].values[pi] || 0);
          var ph = topV ? (plotH * pv) / topV : 0;
          pts.push([padL + slot * pi + slot / 2, baseY - ph]);
        }
        if (!pts.length) continue;
        var pointStr = pts.map(function (p) { return round2(p[0]) + ',' + round2(p[1]); }).join(' ');
        if (type === 'area') {
          out.push('<polygon points="' + pointStr + ' ' + round2(pts[pts.length - 1][0]) + ',' + round2(baseY) + ' ' + round2(pts[0][0]) + ',' + round2(baseY) + '" fill="' + escTx(series[li].color) + '" fill-opacity="0.16"/>');
        }
        out.push('<polyline points="' + pointStr + '" fill="none" stroke="' + escTx(series[li].color) + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
        if (cats.length <= 24) {
          for (var di = 0; di < pts.length; di += 1) {
            out.push('<circle cx="' + round2(pts[di][0]) + '" cy="' + round2(pts[di][1]) + '" r="' + (cats.length > 14 ? 1.8 : 3) + '" fill="#FFFFFF" stroke="' + escTx(series[li].color) + '" stroke-width="1.8"/>');
          }
        }
      }
    }

    /* 分类标签 */
    var maxChars = Math.max(2, Math.floor(slot / 11));
    for (var ci2 = 0; ci2 < cats.length; ci2 += 1) {
      out.push(svgText(padL + slot * ci2 + slot / 2, baseY + 14, truncTx(cats[ci2], maxChars), { size: 9.5, fill: '#7A8AA3' }));
    }

    /* 多系列图例：左上角一行 */
    if (m2 > 1) {
      var lx = padL + 2;
      var ly2 = top - 2;
      if (!d.title) ly2 = top + 6;
      for (var gi = 0; gi < m2; gi += 1) {
        out.push('<rect x="' + round2(lx) + '" y="' + round2(ly2 + 1) + '" width="8" height="8" rx="2" fill="' + escTx(series[gi].color) + '"/>');
        out.push(svgText(lx + 12, ly2 + 8, truncTx(series[gi].name, 8), { anchor: 'start', size: 9.5, fill: '#5A6B85' }));
        lx += 14 + Math.min(8, String(series[gi].name).length) * 5.5 + 8;
      }
    }
    return out.join('');
  }

  /* 只摘掉「不是图层」的旧图形（不带 data-k / data-fr-id 的子节点），
     这样万一用户把图表标题单独做成了图层，重绘时不会被抹掉。 */
  function clearChartBody(u) {
    each(kids(u), function (c) {
      if (!c.hasAttribute('data-k') && !c.hasAttribute('data-fr-id')) u.removeChild(c);
    });
  }

  /* 找到（或新建）承载引擎的容器 div。普通单元直接塞一个铺满的 div；svg 单元用 foreignObject
     外挂一个 div（两种情况都实测能出图）。已有容器就原地复用，只把尺寸改到最新。 */
  function chartHostOf(u, ctl, box) {
    var doc = ctl.doc;
    var host = u.querySelector ? u.querySelector('[data-fr-echarts]') : null;
    var pxStyle = 'display:block;width:' + Math.round(box.w) + 'px;height:' + Math.round(box.h) + 'px;overflow:hidden;';
    if (host) {
      host.setAttribute('style', pxStyle);
      var holder = host.parentNode;
      if (holder && holder.localName === 'foreignObject') {
        holder.setAttribute('width', round2(box.w));
        holder.setAttribute('height', round2(box.h));
      }
      return host;
    }
    if (isSvgNode(u)) {
      var fo = doc.createElementNS(SVG_NS, 'foreignObject');
      fo.setAttribute('x', '0');
      fo.setAttribute('y', '0');
      fo.setAttribute('width', round2(box.w));
      fo.setAttribute('height', round2(box.h));
      var hd = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      hd.setAttribute('data-fr-echarts', '1');
      hd.setAttribute('style', pxStyle);
      fo.appendChild(hd);
      u.appendChild(fo);
      return hd;
    }
    var d2 = doc.createElement('div');
    d2.setAttribute('data-fr-echarts', '1');
    d2.setAttribute('style', pxStyle);
    u.appendChild(d2);
    return d2;
  }

  function dropChartHosts(u) {
    if (!u.querySelectorAll) return;
    var ns = u.querySelectorAll('[data-fr-echarts]');
    for (var i = 0; i < ns.length; i += 1) disposeChartInst(ns[i]);
  }

  /* 手绘退路：按老办法拼 SVG。
     **不再自动触发** —— 只有节点上显式写了 data-chart-fallback="svg" 才会走这里。
     那是在复刻阶段用户明确点头「这块改成 SVG」之后才打的标记；
     运行时引擎缺失、容器建不出来、init 抛错，一律只显示 engineMissingLayer 的提示，
     绝不悄悄画一张数据改不了、绑不了 Wind 的假图。 */
  function paintChartElLegacy(u, d, box) {
    var body = chartMarkup(d, box.w, box.h);
    if (isSvgNode(u)) {
      u.setAttribute('viewBox', '0 0 ' + round2(box.w) + ' ' + round2(box.h));
      if (!parseFloat(u.getAttribute('width'))) u.setAttribute('width', round2(box.w));
      if (!parseFloat(u.getAttribute('height'))) u.setAttribute('height', round2(box.h));
      clearChartBody(u);
      if (body) u.insertAdjacentHTML('beforeend', body);
    } else {
      clearChartBody(u);
      if (body) {
        u.insertAdjacentHTML('beforeend',
          '<svg viewBox="0 0 ' + round2(box.w) + ' ' + round2(box.h) +
          '" preserveAspectRatio="none" style="display:block;width:100%;height:100%;overflow:visible">' + body + '</svg>');
      }
    }
    return true;
  }

  /* 把图表标题从引擎里「拿出来」变成一个独立图层。
     ECharts 的 title 只能在九宫格里定位，拖不动；写成带 data-k 的绝对定位文字之后，
     它就和普通文字单元一样：能选、能拖、双击能改字、跟着撤销栈回滚，
     保存进组件库后也还是一段真文字。 */
  function chartTitleLayer(u, ctl, box) {
    if (!u || !u.getAttribute || isSvgNode(u) || !ctl.doc) return false;
    if (u.getAttribute('data-fr-notitle') === '1') return false;
    var t = String(u.getAttribute('data-chart-title') || '').trim();
    if (!t) return false;
    if (u.querySelector && u.querySelector('[data-fr-title]')) {
      u.setAttribute('data-fr-notitle', '1');
      return true;
    }
    var w = box && box.w > 40 ? Math.round(box.w) : 0;
    if (!w) return false;
    var key = chartKeyOf(u) || ('chart-' + (u.getAttribute('data-fr-id') || 'x'));
    var fs = Math.max(11, Math.min(17, Math.round(w / 30)));
    var lh = Math.round(fs * 1.5);
    var font = CHART_FONT.replace(/"/g, "'");
    var div = ctl.doc.createElement('div');
    div.setAttribute('data-k', key + '-title');
    div.setAttribute('data-fr-title', '1');
    div.setAttribute('data-role', 'text');
    div.setAttribute('style', 'position:absolute;left:0;top:0;width:' + w + 'px;height:' + lh + 'px;' +
      'margin:0;padding:0;box-sizing:border-box;font-family:' + font + ';font-size:' + fs + 'px;' +
      'font-weight:600;line-height:' + lh + 'px;color:#1F2329;text-align:center;white-space:nowrap;overflow:hidden;z-index:2');
    div.textContent = t;
    var cs = ctl.win.getComputedStyle(u);
    if (cs.position === 'static') u.style.position = 'relative';
    u.appendChild(div);
    u.setAttribute('data-fr-notitle', '1');
    return true;
  }

  /* 图例同样从引擎里「拿出来」，变成一整块可以单独拖动 / 缩放的图层。
     ECharts 的图例只能在九宫格里定位，拖不动；但图例本来就是图表的一部分，
     应当像 Excel 那样整块挪位置，而改数据时只刷新条目文字和色块。 */
  function chartLegendItems(d) {
    var out = [];
    var list = (d && d.series) || [];
    for (var i = 0; i < list.length; i += 1) {
      var s = list[i] || {};
      out.push({
        name: String(s.name == null ? '系列 ' + (i + 1) : s.name),
        color: String(s.color || CHART_PALETTE[i % CHART_PALETTE.length])
      });
    }
    return out;
  }

  function chartLegendLayer(u, ctl, d, box) {
    if (!ctl.doc || isSvgNode(u) || !u.querySelector) return false;
    var items = chartLegendItems(d);
    var old = u.querySelector('[data-fr-legend]');
    /* 饼 / 环形图的分段名就是数据标签，不再另画图例；
       单系列也没有图例（和原来引擎里的表现一致），顺手把遗留的清掉 */
    if (d.chartType === 'pie' || d.chartType === 'doughnut' || items.length < 2) {
      if (old && old.parentNode) old.parentNode.removeChild(old);
      return false;
    }
    var fs = box.w < 320 || box.h < 200 ? 10 : 11;
    var font = CHART_FONT.replace(/"/g, "'");
    var key = chartKeyOf(u) || ('chart-' + (u.getAttribute('data-fr-id') || 'x'));
    var node = old;
    var fresh = false;
    if (!node) {
      node = ctl.doc.createElement('div');
      node.setAttribute('data-fr-legend', '1');
      node.setAttribute('data-k', key + '-legend');
      node.setAttribute('data-role', 'legend');
      node.setAttribute('style', 'position:absolute;display:flex;align-items:center;gap:14px;' +
        'margin:0;padding:0;box-sizing:border-box;font-family:' + font + ';font-size:' + fs + 'px;' +
        'line-height:1.4;color:#5A6B85;font-weight:400;white-space:nowrap;z-index:3');
      var cs = ctl.win.getComputedStyle(u);
      if (cs.position === 'static') u.style.position = 'relative';
      u.appendChild(node);
      fresh = true;
    }
    var sig = items.map(function (it) { return it.name + '|' + it.color; }).join('~');
    if (node.getAttribute('data-fr-lgsig') !== sig) {
      node.setAttribute('data-fr-lgsig', sig);
      node.innerHTML = items.map(function (it) {
        return '<span style="display:inline-flex;align-items:center;gap:5px">' +
          '<i style="display:inline-block;width:10px;height:8px;border-radius:2px;background:' +
          escTx(it.color) + '"></i><b style="font-weight:400">' + escTx(it.name) + '</b></span>';
      }).join('');
    }
    /* 没被用户拖过就自动摆在标题下方居中；拖过之后位置归用户管，重绘不再覆盖 */
    if (fresh || !node.getAttribute('data-fr-lgmove')) {
      var lhT = Math.round(Math.max(11, Math.min(17, Math.round(box.w / 30))) * 1.5);
      var nw = node.offsetWidth || 0;
      if (!nw) nw = Math.min(box.w, sig.length * fs * 0.7 + 40);
      node.style.left = Math.round(Math.max(0, (box.w - nw) / 2)) + 'px';
      node.style.top = Math.round(d.title ? lhT + 2 : 4) + 'px';
    }
    return true;
  }

  /* ---- 饼 / 环形 / 玫瑰：标签与引导线交回引擎 ------------------------------
     旧版把 ECharts 的 label / labelLine 关掉，自己用 DOM 图层重写了一套排版
     （pieLabelLayers + settleColumn + labelMetrics + paintPieLeaders），
     目的是让每个标签能单独选中、单独拖。但代价是丢掉了引擎的成熟能力：
     avoidLabelOverlap、labelLine、minShowLabelAngle、labelLayout —— 长尾数据下
     必然重叠、铺成一列清单、和扇区脱节。

     现在标签由引擎排，拖拽用 labelLayout.draggable，拖完的偏移存在图表标签的
     data-chart-lboff 上（相对「本扇区锚点」，不是屏幕绝对坐标 —— 扇区一动标签跟着动，
     这就是 Excel 的语义）。标签文字来自数据源，不再能单独改字（Excel 也一样）。 */

  /* ---------- 饼 / 环形 / 玫瑰：标签排布自己算（Excel 式双栏） ----------
     为什么不用引擎的 alignTo:'labelLine' + avoidLabelOverlap：
     实测（真实 ECharts 5.5.1 + 截图那组数据）纯引擎排出来就有 3 个标签压在环上 ——
     「电力设备及新能源」离圆心只有 61px，而环外半径是 99px。原因是 labelLine 模式下
     标签被贴着引线末端放，引线只有 12+10px，长标签必然压进环里；avoidLabelOverlap
     只管标签之间不重叠，不管标签和环。
     所以这里自己排：按扇区中角分左右两栏，标签钉在环外固定距离的栏线上，
     栏内按 y 做一维防重叠推开，再整体回推保证不出框。标签之间、标签与环之间都不会叠。
     手动拖过的偏移仍然叠加在自动位置上（相对自动位置，不是钉死在屏幕上）。 */

  /* 估算一段文字的像素宽：中日韩字符按 1em，其余按 0.56em。
     只用于排版留位，宁可估大一点 —— 估小了会出框，估大了只是空一点。 */
  function estTextW(s, fs) {
    var t = String(s == null ? '' : s);
    var w = 0;
    for (var i = 0; i < t.length; i += 1) w += t.charCodeAt(i) > 255 ? fs : fs * 0.56;
    return w;
  }

  /* 第 i 个标签的文字（与 series[0].label.formatter 保持一致：名称换行 + 百分比） */
  function pieLabelText(d, i) {
    var cats = d.categories || [];
    var vals = (d.series[0] && d.series[0].values) || [];
    var name = cats[i] == null ? '' : String(cats[i]);
    var v = chartNum(vals[i]);
    var pct = d.rawPct ? v.toFixed(2) : String(Math.round((v / (pieTotal(d) || 1)) * 10000) / 100);
    return { name: name, pct: pct + '%' };
  }

  /* 标签占位：宽 = 两行里较宽那行，高 = 行数 × 行高。
     余量给到 12%：估算永远不可能和真实字体度量一致（不同字体 / 字重 / 字距），
     估小了标签会被挤出框，估大了只是栏里空一点。 */
  function pieLabelSize(d, i, lfs, lh) {
    var t = pieLabelText(d, i);
    /* 单独调过字号的标签按自己的字号占位，否则放大后会压到邻居或出框 */
    var fs = labelFontSizeOf(d, i, lfs);
    var lhOne = fs === lfs ? lh : fs + 3;
    var w = Math.max(estTextW(t.name, fs), estTextW(t.pct, fs));
    return { w: Math.ceil(w * 1.12) + 4, h: Math.ceil(lhOne * 2) };
  }

  /* 标签排版参数：字号、行高、栏线离环多远、栏内最小间距 */
  function pieLabelMetrics(d, box) {
    var st = d.style || STYLE_DEFAULTS;
    var n = (d.categories && d.categories.length) || 0;
    var base = st.labelSize || (box.w < 320 || box.h < 200 ? 10 : 11);
    /* 字号封顶：模型从原图读来的字号常是「原图上那个大环」的尺寸，落到小块里比环还大 */
    var lfsMax = Math.max(9, Math.round(Math.min(box.w, box.h) / 18));
    var lfs = Math.min(base, lfsMax);
    /* 块太窄放不下两侧标签栏时先缩字号：栏宽跟着字号走，缩到 9px 还放不下
       就由 pieLayout 把环压到最小、剩下的交给 pieLabelPlan 少画几个。 */
    var lineGap = st.labelLine != null ? Math.max(8, st.labelLine + 6) : 16;
    var edge = 4;
    var minRing = 30;
    var i;
    while (lfs > 9) {
      var need = 0;
      for (i = 0; i < n; i += 1) need = Math.max(need, pieLabelSize(d, i, lfs, lfs + 3).w);
      if ((need + lineGap + edge) * 2 + minRing * 2 <= box.w) break;
      lfs -= 1;
    }
    var lh = lfs + 3;
    return {
      lfs: lfs,
      lh: lh,
      /* 标签栏线离环外缘的水平距离（引线水平段） */
      lineGap: lineGap,
      /* 栏内标签之间至少隔这么远 */
      pad: Math.max(2, Math.round(lfs * 0.35)),
      edge: edge
    };
  }

  /* 饼图几何：外半径占比、内半径占比、标签最小显示角度。
     环要先把两侧标签栏的位置让出来，否则标签只能压环或者出框。 */
  function pieLayout(d, box) {
    var half = Math.min(box.w, box.h) / 2;
    var st = d.style || STYLE_DEFAULTS;
    var n = (d.categories && d.categories.length) || 0;
    var isDonut = d.chartType === 'doughnut';
    var m = pieLabelMetrics(d, box);
    var inside = st.labelPos === 'inside';
    /* 环外标签：两侧各要留一栏，栏宽取最宽的那个标签 */
    var colW = 0;
    if (!inside) {
      var i;
      for (i = 0; i < n; i += 1) colW = Math.max(colW, pieLabelSize(d, i, m.lfs, m.lh).w);
      colW += m.lineGap + m.edge;
    }
    /* 栏宽已经按块宽收敛过（pieLabelMetrics 会缩字号），这里再兜一次底：
       两侧栏 + 最小环 不能超过块宽，否则栏线会跑到框外。 */
    var minRing = 30;
    if (!inside && colW * 2 + minRing * 2 > box.w) {
      colW = Math.max(0, (box.w - minRing * 2) / 2);
    }
    var availW = Math.max(minRing * 2, box.w - colW * 2);
    var availH = Math.max(minRing * 2, box.h - (inside ? 12 : m.lh * 2 + 12));
    /* 环外半径 = 可用宽高里较紧的那一半；再按「标签在环内可以画满」放宽 */
    var outerPx = Math.min(availW, availH) / 2;
    var capPx = half * (inside ? 0.8 : 0.72);
    if (outerPx > capPx) outerPx = capPx;
    if (outerPx < minRing) outerPx = minRing;
    var outerPct = outerPx / half * 100;
    var innerPct = 0;
    if (isDonut) {
      var ratio = st.inner != null ? Math.max(0.1, Math.min(0.9, st.inner)) : 0.676;
      innerPct = outerPct * ratio;
    }
    /* 扇区小于约 3° 就不画标签：0.3% 这种长尾硬画出来只会挤成一团。
       段数多时放宽一点，避免一整圈标签全被吞掉。 */
    var minLabelAngle = n > 12 ? 2 : 3;
    return {
      cx: box.w * 0.5,
      cy: box.h * 0.5,
      outerPct: outerPct,
      innerPct: innerPct,
      outerPx: outerPx,
      innerPx: outerPx * (innerPct / (outerPct || 1)),
      minLabelAngle: minLabelAngle,
      metrics: m,
      colW: colW,
      inside: inside
    };
  }

  /* 扇区中角（弧度制，y 轴向上）。锚点计算和拖拽偏移都用它。 */
  function pieSliceAngle(d, i) {
    var vals = (d.series[0] && d.series[0].values) || [];
    var total = 0;
    var k;
    for (k = 0; k < vals.length; k += 1) total += Math.abs(chartNum(vals[k])) || 0;
    if (!total) return 0;
    var acc = 0;
    for (k = 0; k < i; k += 1) acc += Math.abs(chartNum(vals[k])) || 0;
    var a0 = 90 - acc / total * 360;
    var a1 = a0 - (Math.abs(chartNum(vals[i])) || 0) / total * 360;
    return ((a0 + a1) / 2) * Math.PI / 180;
  }

  function pieTotal(d) {
    var vals = (d.series[0] && d.series[0].values) || [];
    var t = 0;
    for (var i = 0; i < vals.length; i += 1) t += Math.abs(chartNum(vals[i])) || 0;
    return t;
  }

  /* 第 i 个扇区在环外侧的锚点：标签偏移是相对它算的，数据变了锚点跟着扇区走 */
  function pieLabelAnchor(d, box, i) {
    var g = pieLayout(d, box);
    var total = pieTotal(d);
    if (!total) return { x: g.cx, y: g.cy };
    var rad = pieSliceAngle(d, i);
    var r = g.outerPx * 1.12;
    return { x: g.cx + Math.cos(rad) * r, y: g.cy - Math.sin(rad) * r };
  }

  /* 扇区基础 itemStyle：圆角 / 缝宽 / 投影都从样式参数来，没写就走默认值 */
  function pieBaseItemStyle(st) {
    var base = {
      borderRadius: st.radius != null ? st.radius : 6,
      borderColor: '#ffffff',
      borderWidth: st.gap != null ? st.gap : 2
    };
    if (st.shadow != null && st.shadow > 0) {
      base.shadowBlur = st.shadow;
      base.shadowColor = 'rgba(27,42,74,0.18)';
      base.shadowOffsetY = Math.max(1, Math.round(st.shadow / 3));
    } else if (st.shadow === 0) {
      base.shadowBlur = 0;
    }
    return base;
  }

  /* 渐变填充：echarts.graphic 里有 LinearGradient / RadialGradient（5.5.1 完整包自带）。
     起点色取扇区自身颜色，终点色优先用模型给的 gradTo，没有就自动压暗一档。 */
  function pieSliceFill(st, color) {
    if (!st.grad) return color;
    var ec = ecLib();
    var G = ec && ec.graphic ? ec.graphic : null;
    if (!G || !G.LinearGradient) return color;
    var to = st.gradTo || shadeHex(color, -0.18);
    return st.grad === 'radial'
      ? new G.RadialGradient(0.5, 0.5, 0.9, [{ offset: 0, color: to }, { offset: 1, color: color }])
      : new G.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: color }, { offset: 1, color: to }]);
  }

  /* 颜色明暗微调：给渐变算终点色用（没有 gradTo 时）。
     认不出来的颜色统一回中性灰，避免把脏值直接塞进渐变里。 */
  function shadeHex(hex, amt) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return '#888780';
    var v = parseInt(m[1], 16);
    function f(c) { return Math.max(0, Math.min(255, Math.round(c + 255 * amt))); }
    return '#' + [f((v >> 16) & 255), f((v >> 8) & 255), f(v & 255)]
      .map(function (c) { return ('0' + c.toString(16)).slice(-2); }).join('');
  }

  /* labelLayout：把拖过的标签偏移叠回引擎的自动排布上。
     引擎每次排版都会调这个函数，params.labelRect 是它算好的自动位置；
     我们只叠加「用户拖出来的偏移」，所以数据一变，引擎重新贴着扇区排，
     标签仍然跟着自己的扇区走 —— 偏移是相对自动排布的，不是钉死在屏幕上。
     auto 是本图的自动位置表，拖拽结束时要靠它反算偏移。

     两个实测出来的引擎行为（ECharts 5.5.1，别再凭文档想当然）：
       1. hideOverlap / moveOverlap 必须放在**返回值**里。挂在函数对象上引擎不读，
          一旦漏了，avoidLabelOverlap 整条链路失效，长尾数据下标签必然叠成一列。
       2. dx / dy 在 5.5.1 里完全不生效（对象形式也一样），只有绝对 x / y 有用，
          而且 x / y 是**锚点**不是左上角。锚点 = labelRect 左上角 + align/verticalAlign
          对应的偏移（实测：right = +宽，center = +宽/2，left = +0；middle = +高/2，
          top = +0，bottom = +高）。引导线末端会跟着标签走、起点仍在扇区边缘。
     手动拖过的标签返回 hideOverlap:false：用户拖到哪就是哪，引擎不许再挪它、
     也不许因为别人压上来就把它藏掉；其余标签照常参与避让。
     注意 params.labelRect 是**避让前**的自动位置：自动标签还会被 moveOverlap 二次挪动，
     手动标签因为关了避让，labelRect 就是它的最终落点，偏移量按它算才准。 */
  /* 一次排好全部标签的落点（Excel 式双栏）：
     1. 每个扇区按中角分到右栏（cos ≥ 0）或左栏；
     2. 栏内先按扇区中角的 y 从上到下排，标签中心对齐扇区外缘高度；
     3. 自上而下推开：后一个至少在前一个下面 pad 之外；
     4. 整体回推：超了下边界就整体往上挪，再不行从上边界往下推；
     5. 一栏实在放不下（标签太多 / 块太矮）就把这一栏的标签等比压缩间距，
        压到最小间距还放不下就只保留靠前的几个 —— 宁可少画几个，也不要糊成一团。
     放不下被砍掉的标签记在 hidden 里，option 据此把它们的 label / labelLine 关掉
     （只靠 labelLayout 返回空是关不掉的，引擎会拿自己的自动位置补画，反而更乱）。
     返回 { plan, hidden, geo }，plan 的 x/y 是标签左上角（画布坐标系）。 */
  function pieLabelPlan(d, box) {
    var g = pieLayout(d, box);
    var m = g.metrics;
    var n = (d.categories && d.categories.length) || 0;
    var total = pieTotal(d);
    var plan = {};
    var hidden = {};
    if (!n || !total) return { plan: plan, hidden: hidden, geo: g };
    /* 环内标签由引擎自己排（位置就在扇区里，不存在压环 / 出框问题） */
    if (g.inside) return { plan: plan, hidden: hidden, geo: g };

    /* 环外标签：栏线 x 坐标（标签贴着的竖线）。右栏标签左对齐到 colX，左栏右对齐到 colX */
    var colXR = g.cx + g.outerPx + m.lineGap;
    var colXL = g.cx - g.outerPx - m.lineGap;
    var i;

    var sides = { L: [], R: [] };
    for (i = 0; i < n; i += 1) {
      var vals = (d.series[0] && d.series[0].values) || [];
      var v = Math.abs(chartNum(vals[i])) || 0;
      /* 扇区太小就不画标签：和引擎的 minShowLabelAngle 一个口径 */
      if (v / total * 360 < g.minLabelAngle) { hidden[String(i)] = 1; continue; }
      var rad = pieSliceAngle(d, i);
      var sz = pieLabelSize(d, i, m.lfs, m.lh);
      var side = Math.cos(rad) >= 0 ? 'R' : 'L';
      /* 标签中心对着扇区外缘的高度 */
      var cy = g.cy - Math.sin(rad) * g.outerPx;
      sides[side].push({ idx: i, w: sz.w, h: sz.h, cy: cy });
    }

    ['L', 'R'].forEach(function (side) {
      var list = sides[side];
      if (!list.length) return;
      list.sort(function (a, b) { return a.cy - b.cy; });
      var top = m.edge;
      var bottom = box.h - m.edge;
      var k;
      var sumH = 0;
      for (k = 0; k < list.length; k += 1) sumH += list[k].h;
      var room = bottom - top;
      /* 放不下就压缩间距；间距压到 0 还放不下就只能少画几个 */
      var pad = m.pad;
      if (sumH + pad * (list.length - 1) > room) {
        pad = list.length > 1 ? Math.max(0, Math.floor((room - sumH) / (list.length - 1))) : 0;
        if (sumH > room) {
          /* 留到能放下的个数为止：按「前面几个」留（扇区大的优先，已按 y 排好） */
          var keep = 0;
          var used = 0;
          for (k = 0; k < list.length; k += 1) {
            if (used + list[k].h > room) break;
            used += list[k].h;
            keep += 1;
          }
          keep = Math.max(1, keep);
          for (k = keep; k < list.length; k += 1) hidden[String(list[k].idx)] = 1;
          list = list.slice(0, keep);
          sumH = 0;
          for (k = 0; k < list.length; k += 1) sumH += list[k].h;
        }
      }
      /* 自上而下推开 */
      var y = top;
      for (k = 0; k < list.length; k += 1) {
        var it = list[k];
        var want = it.cy - it.h / 2;
        if (want < y) want = y;
        it.y = want;
        y = want + it.h + pad;
      }
      /* 超了下边界就整体往上回推 */
      var over = (list[list.length - 1].y + list[list.length - 1].h) - bottom;
      if (over > 0) {
        for (k = 0; k < list.length; k += 1) list[k].y -= over;
        /* 回推后顶上出界，再从上面顺推回来 */
        if (list[0].y < top) {
          var y2 = top;
          for (k = 0; k < list.length; k += 1) {
            if (list[k].y < y2) list[k].y = y2;
            y2 = list[k].y + list[k].h + pad;
          }
        }
      }
      for (k = 0; k < list.length; k += 1) {
        var one = list[k];
        /* 栏线不能跑出块外：栏宽不够时贴边，宁可贴边也不出框 */
        var x = side === 'R' ? colXR : colXL - one.w;
        var align = side === 'R' ? 'left' : 'right';
        if (x < m.edge) { x = m.edge; align = 'left'; }
        if (x + one.w > box.w - m.edge) {
          x = Math.max(m.edge, box.w - m.edge - one.w);
          align = 'right';
        }
        plan[String(one.idx)] = {
          x: x,
          y: one.y,
          w: one.w,
          h: one.h,
          align: align,
          side: side
        };
      }
    });
    return { plan: plan, hidden: hidden, geo: g };
  }

  /* labelLayout：返回我们自己排好的双栏位置，手动拖过的再叠加偏移。
     引擎每次排版都会调这个函数；auto 是本图的自动位置表，dragend 靠它反算偏移。

     实测出来的引擎行为（ECharts 5.5.1，别再凭文档想当然）：
       1. dx / dy 在 5.5.1 里完全不生效（对象形式也一样），只有绝对 x / y 有用。
       2. x / y 是**锚点**不是左上角：锚点 = 左上角 + align/verticalAlign 对应的偏移
          （right = +宽，center = +宽/2，left = +0；middle = +高/2，top = +0，bottom = +高）。
       3. 返回值里的 align / verticalAlign 会被引擎采纳（实测传 left+middle 生效）。
       4. hideOverlap 必须放在返回值里；一旦返回了 x/y，引擎就不再自己挪这个标签，
          所以这里统一 hideOverlap:false —— 位置我们已经算准了，不许引擎再二次挪动。
     引导线末端会跟着标签走、起点仍在扇区边缘。 */
  function pieLabelLayout(d, box, auto) {
    var offs = d.labelOffsets || {};
    var built = pieLabelPlan(d, box || { w: 520, h: 300 });
    var plan = built.plan;
    return function (params) {
      var key = String(params.dataIndex);
      var p = plan[key];
      var out = { draggable: true, hideOverlap: false };
      if (!p) return out;
      /* 锚点：left 对齐时是左边缘，right 对齐时是右边缘。
         auto 记的必须是**同一套基准**（左上角 + 真实宽高），否则 dragend 用
         「真实左上角 - 自动左上角」反算出来的偏移会带上「估算宽 - 真实宽」的误差。
         真实宽高从 params.labelRect 取（引擎按实际字体量过），取不到才退回估算值。 */
      var r = params.labelRect;
      var rw = r && isFinite(r.width) && r.width > 0 ? r.width : p.w;
      var rh = r && isFinite(r.height) && r.height > 0 ? r.height : p.h;
      var ax = p.align === 'right' ? p.x + rw : p.align === 'center' ? p.x + rw / 2 : p.x;
      var ay = p.y + rh / 2;
      auto[key] = {
        x: p.align === 'right' ? ax - rw : p.align === 'center' ? ax - rw / 2 : ax,
        y: ay - rh / 2,
        w: rw,
        h: rh
      };
      var off = offs[key];
      if (off) { ax += off[0]; ay += off[1]; }
      out.x = ax;
      out.y = ay;
      out.align = p.align;
      out.verticalAlign = 'middle';
      return out;
    };
  }

  /* 读出图表标签上的手动标签偏移：{ 分类序号: [dx, dy] } */
  function readLabelOffsets(u) {
    var raw = jsonAttr(u, 'data-chart-lboff');
    if (!raw || typeof raw !== 'object' || raw instanceof Array) return {};
    var out = {};
    Object.keys(raw).forEach(function (k) {
      var v = raw[k];
      if (v instanceof Array && v.length >= 2 && isFinite(Number(v[0])) && isFinite(Number(v[1]))) {
        out[String(k)] = [Number(v[0]), Number(v[1])];
      }
    });
    return out;
  }

  function writeLabelOffsets(u, offs) {
    if (!u || !u.setAttribute) return;
    var keys = Object.keys(offs || {});
    if (!keys.length) { u.removeAttribute('data-chart-lboff'); return; }
    u.setAttribute('data-chart-lboff', JSON.stringify(offs));
  }

  /* 逐个标签的样式：{ "0": {size, color, weight} }。
     和偏移一样挂在图表节点上，跟着数据一起存，改数据不会丢。 */
  function readLabelStyles(u) {
    var raw = jsonAttr(u, 'data-chart-lbstyle');
    if (!raw || typeof raw !== 'object' || raw instanceof Array) return {};
    var out = {};
    Object.keys(raw).forEach(function (k) {
      var v = raw[k];
      if (!v || typeof v !== 'object') return;
      var one = {};
      if (isFinite(Number(v.size)) && Number(v.size) > 0) one.size = Number(v.size);
      if (v.color) one.color = String(v.color);
      if (v.weight) one.weight = String(v.weight);
      if (Object.keys(one).length) out[String(k)] = one;
    });
    return out;
  }
  function writeLabelStyles(u, styles) {
    if (!u || !u.setAttribute) return;
    var keys = Object.keys(styles || {});
    if (!keys.length) { u.removeAttribute('data-chart-lbstyle'); return; }
    u.setAttribute('data-chart-lbstyle', JSON.stringify(styles));
  }
  /* 第 i 个标签实际用的字号：单独设过就用自己的，否则用全局的 */
  function labelFontSizeOf(d, i, base) {
    var ls = (d.labelStyles || {})[String(i)];
    if (ls && isFinite(ls.size) && ls.size > 0) return ls.size;
    return base;
  }

  /* 标签元素当前在图表坐标系里的左上角。
     zrender 里 el.x / el.y 与 transform[4] / [5] 是同一份平移（decomposeTransform
     会把 transform 折回 x/y），不能相加；getBoundingRect() 是相对锚点的局部矩形。
     所以真实左上角 = el.x + rect.x，el.y + rect.y。 */
  function labelPosOf(el) {
    if (!el) return null;
    var r = el.getBoundingRect ? el.getBoundingRect() : null;
    var rx = r && isFinite(r.x) ? r.x : 0;
    var ry = r && isFinite(r.y) ? r.y : 0;
    if (isFinite(el.x) && isFinite(el.y)) return { x: el.x + rx, y: el.y + ry };
    var t = el.transform;
    if (t && isFinite(t[4]) && isFinite(t[5])) return { x: t[4] + rx, y: t[5] + ry };
    if (r && isFinite(r.x) && isFinite(r.y)) return { x: rx, y: ry };
    return null;
  }

  /* 拖完一个标签：当前位置 - 引擎自动位置 = 偏移，存回图表标签。
     存的是相对自动排布的偏移，所以数据更新后标签仍跟着自己的扇区。 */
  function captureLabelOffset(el, auto, idx) {
    var cur = labelPosOf(el);
    var base = auto[String(idx)];
    if (!cur || !base) return null;
    return [Math.round(cur.x - base.x), Math.round(cur.y - base.y)];
  }

  /* 旧资料里手写的饼图标签图层 / 引导线：标签交回引擎后必须清掉，
     否则同一个行业名会画两遍（一遍引擎、一遍遗留 DOM）。 */
  function dropLegacyPieLabels(u) {
    if (!u || !u.querySelectorAll) return 0;
    var n = 0;
    var list = u.querySelectorAll('[data-fr-label],[data-fr-leaders]');
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].parentNode) { list[i].parentNode.removeChild(list[i]); n += 1; }
    }
    return n;
  }

  /* 给引擎实例挂上标签拖拽的收尾：拖完把偏移写回 data-chart-lboff，
     再按新偏移重画一遍（引擎的 draggable 只改本次渲染，不落盘）。
     静态场景（推产品卡片 / 导出预览）没有撤销栈也没有提交通道，
     拖拽不该落盘 —— 直接不挂监听，否则拖完会在 _commit 上抛错。 */
  function bindPieLabelDrag(host, inst, u, ctl, getState) {
    if (!inst || !inst.getZr || host.__frDragBound) return;
    if (!ctl || typeof ctl.snapshot !== 'function' || typeof ctl._commit !== 'function') return;
    var zr = inst.getZr();
    if (!zr || !zr.on) return;
    host.__frDragBound = true;

    /* 标签元素 → 数据项序号。引擎的标签是挂在扇区图形上的 textContent，
       逐项比对即可命中。 */
    function labelIndexOf(el) {
      if (!el) return -1;
      try {
        var sers = inst.getModel().getSeries();
        for (var si = 0; si < sers.length; si += 1) {
          var data = sers[si].getData();
          for (var i = 0; i < data.count(); i += 1) {
            var g = data.getItemGraphicEl(i);
            if (g && g.getTextContent && g.getTextContent() === el) return i;
          }
        }
      } catch (e) { return -1; }
      return -1;
    }

    /* 点一下标签 = 选中这个标签（Excel 里点中一个数据标签）。
       选中态放在 ctl.labelSel 上，右栏据此显示「标签」面板。 */
    zr.on('click', function (ev) {
      var el = ev && ev.target;
      var idx = labelIndexOf(el);
      var id = u.getAttribute('data-fr-id') || null;
      if (idx < 0) {
        /* 点在扇区 / 空白上：取消标签选中，回到「整块图表」 */
        if (ctl.labelSel && ctl.labelSel.id === id) {
          ctl.labelSel = null;
          ctl._refreshOverlay();
          ctl.emit('labelselect', null);
        }
        return;
      }
      ctl.labelSel = { id: id, index: idx };
      ctl._refreshOverlay();
      ctl.emit('labelselect', { id: id, index: idx });
    });

    zr.on('dragend', function (ev) {
      var st = getState();
      if (!st || !st.auto) return;
      var el = ev && ev.target;
      if (!el) return;
      var idx = labelIndexOf(el);
      if (idx < 0) return;
      var off = captureLabelOffset(el, st.auto, idx);
      if (!off) return;
      var snap = ctl.snapshot();
      var next = readLabelOffsets(u);
      next[String(idx)] = off;
      writeLabelOffsets(u, next);
      paintChartEl(u, ctl);
      ctl._refreshOverlay();
      ctl._commit(snap, 'label', u);
      /* 拖完这个标签仍然是选中态，右栏可以接着改它的字号 */
      ctl.labelSel = { id: u.getAttribute('data-fr-id') || null, index: idx };
      ctl._refreshOverlay();
      ctl.emit('labelselect', ctl.labelSel);
      ctl.emit('chartlabel', { id: u.getAttribute('data-fr-id') || null });
    });
  }

  /* 引擎用不了时的处理。
     口径是「图表本体永远走引擎，画不出来就停下来，不许自己画一张改不了数据的假图」。
     以前这里会自动改走 paintChartElLegacy 手绘一套饼图 —— 那套图看着像（有圆角扇段、
     有引线标签），但数据改不了、绑不了 Wind，而且标签排版 / 避让 / 拖拽一条都不生效，
     因为它压根不经过引擎。用户要的是能改数的图，不是一张长得像的假图。
     所以现在只留一句提示，把原因说清楚；真要改成 SVG，那是复刻阶段由用户点头的事，
     不是运行时偷偷替用户决定。 */
  function engineMissingLayer(u, ctl, box, why) {
    if (!ctl.doc || !u.querySelector) return false;
    var old = u.querySelector('[data-fr-noengine]');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var font = CHART_FONT.replace(/"/g, "'");
    var node = ctl.doc.createElement('div');
    node.setAttribute('data-fr-noengine', '1');
    node.setAttribute('style', 'position:absolute;left:0;top:0;right:0;bottom:0;margin:auto;' +
      'height:44px;max-width:' + Math.max(120, Math.round((box && box.w) || 240) - 24) + 'px;' +
      'padding:0 12px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;' +
      'text-align:center;border:1px dashed #D3D1C7;border-radius:8px;background:#FAF9F6;' +
      'font-family:' + font + ';font-size:12px;line-height:1.5;color:#5F5E5A;z-index:2;pointer-events:none');
    node.textContent = '图表引擎未就绪，这块暂时画不出来（' + String(why || '引擎不可用') + '）';
    var cs = ctl.win && ctl.win.getComputedStyle ? ctl.win.getComputedStyle(u) : null;
    if (cs && cs.position === 'static') u.style.position = 'relative';
    u.appendChild(node);
    return false;
  }

  /* 椭圆 / 异形轮廓：引擎画不了就退化成正圆，不在画布上挂任何提示。
     口径是「优先图表引擎，不必和原图一模一样」—— 画布上挂一句「这里被简化过」
     只是噪音，用户要的是能改数的图，不是一张说明书。
     这里只负责清掉旧资料里遗留的角标。 */
  function ellipseNoteLayer(u, ctl, d, box) {
    if (!ctl.doc || isSvgNode(u) || !u.querySelector) return false;
    var old = u.querySelector('[data-fr-ellipse]');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    return false;
  }

  /* 绘制一个图表块。图层切分口径：本函数只负责「图表本体（含标题）」，
     环心文字 / 额外文字 / 纹理插画是带 data-k 的独立单元，clearChartBody 不会碰它们，
     引擎容器也只是往里追加一个 div，天然叠在下面，互不覆盖。 */
  function paintChartEl(u, ctl) {
    var d = readChart(u);
    if (!d) return false;
    ensureChartKey(u);
    /* 数据不全就一律不动：模型偶尔写出 data-chart-type 但 series 解析不出来，
       照常重绘会先删掉它手绘的图形、再画出一个空图，整块变白。保留原样更安全。 */
    if (d.empty) return false;
    var box = chartBox(u, ctl);
    /* 引擎拿不到就停下来，不许自己改走手绘。只有节点上显式写了
       data-chart-fallback="svg"（复刻阶段用户点头要 SVG）才允许走老路。 */
    var ec = ecLib();
    var allowSvg = u.getAttribute && u.getAttribute('data-chart-fallback') === 'svg';
    if (!ec || !ctl.doc) {
      return allowSvg ? paintChartElLegacy(u, d, box) : engineMissingLayer(u, ctl, box, '引擎未加载');
    }
    /* 引擎回来了：把上次留下的「引擎未就绪」提示撤掉。
       注意不能指望 clearChartBody —— 复用已有容器时它不会跑，提示会盖在真图上面。 */
    if (u.querySelector) {
      var staleNote = u.querySelector('[data-fr-noengine]');
      if (staleNote && staleNote.parentNode) staleNote.parentNode.removeChild(staleNote);
    }
    /* 标题拆层只做一次；拆完 readChart 的 noTitle 会变 true，重读一遍再画 */
    if (chartTitleLayer(u, ctl, box)) d = readChart(u) || d;
    /* 图例拆成整块独立图层：能单独拖，改数据时只刷新条目 */
    d.legendLayer = chartLegendLayer(u, ctl, d, box);
    /* 饼 / 环形 / 玫瑰的标签由引擎自己排（avoidLabelOverlap + labelLine +
       minShowLabelAngle），不再拆成 DOM 图层。旧资料里遗留的手写标签图层
       要清掉，否则同一句话会画两遍。 */
    dropLegacyPieLabels(u);
    var host = u.querySelector ? u.querySelector('[data-fr-echarts]') : null;
    if (!host) {
      dropChartHosts(u);
      /* 只清掉旧的死 SVG，带 data-k / data-fr-id 的独立图层原样保留 */
      clearChartBody(u);
      host = chartHostOf(u, ctl, box);
      if (!host) {
        return allowSvg ? paintChartElLegacy(u, d, box) : engineMissingLayer(u, ctl, box, '建不出绘图容器');
      }
    } else {
      chartHostOf(u, ctl, box);
    }
    var inst = chartInstOf(host);
    if (inst && typeof inst.isDisposed === 'function' && inst.isDisposed()) {
      disposeChartInst(host);
      inst = null;
    }
    var bw = Math.round(box.w);
    var bh = Math.round(box.h);
    /* 尺寸真变了就重建实例，而不是 resize：resize 会拿上一份 option 再跑一遍
       labelLayout，把标签偏移又叠一次。重建的代价很小，换来的是位置永远精确。 */
    if (inst && (host.__frW !== bw || host.__frH !== bh)) {
      disposeChartInst(host);
      inst = null;
      /* 实例换了，挂在旧 zr 上的 dragend 监听也跟着没了，要允许重新绑 */
      host.__frDragBound = false;
      try { host.innerHTML = ''; } catch (eClr) { /* 忽略 */ }
    }
    if (!inst) {
      /* 没有活实例却已经有容器：里面可能是上一版烘进来的静态快照
         （修正轮底稿 / 旧保存产物都会把引擎容器连渲染结果一起带上）。
         实测 echarts.init 不会清空容器，它把自己的根 append 在已有内容之后；
         而宿主是定高 + overflow:hidden 的块 —— 快照占满可视区，活引擎被挤到下面裁掉，
         画布上就永远停在那张改不了数据的旧图上。所以先清空再 init。 */
      try { host.innerHTML = ''; } catch (eClr0) { /* 忽略 */ }
      /* 容器上还留着上一次 init 打的 _echarts_instance_ 标识（保存产物 / 克隆体都会带上）。
         实测：init 看到「属性存在且 instances 表里还有同 id 的活实例」时，
         会直接返回那个旧实例 —— 它绑的是另一棵 DOM 树，setOption 画到那边去了，
         这块容器里就什么都没有（楼层 / 长图空白就是它）。
         所以 init 前必须把标识摘掉，让引擎老老实实建一个绑在当前容器上的新实例。 */
      try { host.removeAttribute('_echarts_instance_'); } catch (eAttr) { /* 忽略 */ }
      try {
        inst = ec.init(host, null, { renderer: 'svg', width: bw, height: bh });
      } catch (e) {
        return allowSvg ? paintChartElLegacy(u, d, box) : engineMissingLayer(u, ctl, box, '引擎初始化失败');
      }
      bindChartInst(host, inst);
      host.__frW = bw;
      host.__frH = bh;
      host.__frLbApplied = {};
    }
    /* 本次排版的「引擎自动位置」表：labelLayout 回调往里写，dragend 靠它反算偏移。
       每次重画都要换一张新表，否则上一次的自动位置会污染这一次的偏移。 */
    host.__frAuto = {};
    if (isPieLike(d.chartType)) {
      bindPieLabelDrag(host, inst, u, ctl, function () {
        return { auto: host.__frAuto };
      });
    }
    if (isSvgNode(u)) {
      u.setAttribute('viewBox', '0 0 ' + round2(box.w) + ' ' + round2(box.h));
      if (!parseFloat(u.getAttribute('width'))) u.setAttribute('width', round2(box.w));
      if (!parseFloat(u.getAttribute('height'))) u.setAttribute('height', round2(box.h));
    }
    try { inst.setOption(buildChartOption(d, box, host.__frAuto), true); } catch (e3) {
      return allowSvg ? paintChartElLegacy(u, d, box) : engineMissingLayer(u, ctl, box, '引擎绘制失败');
    }
    /* 椭圆 / 异形轮廓退化成正圆时，在画布上给一句提示。
       必须放在 clearChartBody 之后：它不带 data-k，会被当作旧图形清掉。 */
    ellipseNoteLayer(u, ctl, d, box);
    return true;
  }

  /* 图表里被单独摆过的从属部分有几处（饼图标签偏移 + 图例），右栏据此决定要不要显示「恢复自动排布」 */
  Ctl.prototype.countMovedLabels = function (id) {
    var u = this.byId[id];
    if (!u || !u.querySelectorAll) return 0;
    var n = Object.keys(readLabelOffsets(u)).length;
    return n + u.querySelectorAll('[data-fr-legend][data-fr-lgmove]').length;
  };

  /* 把标签 / 图例的位置交回自动排布：清掉手动偏移与标记，再重画一遍 */
  Ctl.prototype.resetChartLabels = function (id) {
    var u = this.byId[id];
    if (!u || !u.querySelectorAll) return 0;
    var self = this;
    var list = u.querySelectorAll('[data-fr-legend]');
    var n = Object.keys(readLabelOffsets(u)).length;
    each(list, function (c) {
      if (c.hasAttribute('data-fr-lgmove')) n += 1;
    });
    if (!n) return 0;
    var snap = this.snapshot();
    writeLabelOffsets(u, {});
    each(list, function (c) {
      c.removeAttribute('data-fr-lgmove');
    });
    self.paintChart(id);
    self._refreshOverlay();
    self._commit(snap, 'label', u);
    return n;
  };

  Ctl.prototype.paintChart = function (id) {
    var u = this.byId[id];
    return u ? paintChartEl(u, this) : false;
  };

  /* ---------- 单个标签的选中 / 样式（Excel 式：点中一个标签，只改这一个） ----------
     标签是引擎画在 SVG 里的，不是 DOM 单元，所以没法走 units / byId 那套。
     这里用「图表 id + 数据项序号」定位一个标签，样式存在 data-chart-lbstyle。 */

  /* 列出这块图表的标签：序号、分类名、当前字号 / 颜色 / 字重、是否被单独调过 */
  Ctl.prototype.listLabels = function (id) {
    var u = this.byId[id];
    if (!u) return [];
    var d = readChart(u);
    if (!d || d.empty || !isPieLike(d.chartType)) return [];
    var box = chartBox(u, this);
    var m = pieLabelMetrics(d, box);
    var styles = d.labelStyles || {};
    var offs = d.labelOffsets || {};
    var out = [];
    for (var i = 0; i < d.categories.length; i += 1) {
      var key = String(i);
      var ls = styles[key] || {};
      out.push({
        index: i,
        name: String(d.categories[i] == null ? '' : d.categories[i]),
        text: pieLabelText(d, i),
        size: isFinite(ls.size) && ls.size > 0 ? ls.size : m.lfs,
        color: ls.color || (d.style && d.style.labelColor) || '#44506A',
        weight: ls.weight || '400',
        custom: !!styles[key],
        moved: !!offs[key]
      });
    }
    return out;
  };

  /* 改一个标签的样式。patch: { size, color, weight }；传 null 表示清掉这一项回到默认 */
  Ctl.prototype.setLabelStyle = function (id, index, patch, opt) {
    var u = this.byId[id];
    if (!u) return false;
    var d = readChart(u);
    if (!d || d.empty || !isPieLike(d.chartType)) return false;
    var key = String(index);
    if (!(key in d.labelStyles) && !patch) return false;
    var o = opt || {};
    var snap = o.noUndo ? null : this.snapshot();
    var next = readLabelStyles(u);
    var cur = next[key] || {};
    if (patch) {
      ['size', 'color', 'weight'].forEach(function (k) {
        if (!(k in patch)) return;
        var v = patch[k];
        if (v == null || v === '') delete cur[k];
        else cur[k] = k === 'size' ? Number(v) : String(v);
      });
    }
    if (Object.keys(cur).length) next[key] = cur;
    else delete next[key];
    writeLabelStyles(u, next);
    paintChartEl(u, this);
    this._refreshOverlay();
    if (snap) this._commit(snap, 'labelstyle', u);
    this.emit('labelstyle', { id: id, index: Number(index) });
    return true;
  };

  /* 把所有标签的单独样式清掉，回到统一字号 / 颜色 */
  Ctl.prototype.resetLabelStyles = function (id) {
    var u = this.byId[id];
    if (!u) return 0;
    var n = Object.keys(readLabelStyles(u)).length;
    if (!n) return 0;
    var snap = this.snapshot();
    writeLabelStyles(u, {});
    paintChartEl(u, this);
    this._refreshOverlay();
    this._commit(snap, 'labelstyle', u);
    return n;
  };

  /* 按 data-chart-* 把整页图表都重绘一遍：还没进编辑态（没有 data-fr-id / 没量过尺寸）时也能画出来 */
  Ctl.prototype.paintCharts = function () {
    if (!this.doc || !this.doc.body) return 0;
    sweepDetachedCharts();
    var nodes = [];
    try {
      nodes = this.doc.body.querySelectorAll('[data-chart-type],[data-chart],[data-role="chart"]');
    } catch (e) { nodes = []; }
    var n = 0;
    for (var i = 0; i < nodes.length; i += 1) {
      var u = nodes[i];
      var par = u.parentNode;
      /* 外层已经是图表块了，内层就别重复画 */
      if (par && par.closest && par.closest('[data-chart-type],[data-chart],[data-role="chart"]')) continue;
      if (paintChartEl(u, this)) n += 1;
    }
    return n;
  };

  /* 对外：一次性回收所有引擎实例（重建预览 / 切页面前调用） */
  Ctl.prototype.disposeCharts = function () {
    disposeAllCharts();
  };

  /* 改数据：写回 data-* → 重绘 SVG → 刷新选框 → 进撤销栈
     silent / noUndo：输入过程中只重绘，不广播、不落撤销点（否则右栏重建会让输入框失焦）；
     但会把「第一次输入前的样子」攒下来，失焦提交时作为撤销点，这样 Ctrl+Z 能一次退回到改之前 */
  /* 读出一块图表当前的数据：给「图表数据」面板用，读到的就是画布上正在画的那份 */
  Ctl.prototype.getChart = function (id) {
    var u = this.byId[id];
    if (!u) return null;
    var d = readChart(u);
    if (!d) return null;
    var st = d.style || STYLE_DEFAULTS;
    return {
      chartType: d.chartType,
      title: d.title,
      unit: d.unit,
      rawPct: !!d.rawPct,
      categories: d.categories.slice(),
      series: d.series.map(function (s) {
        var one = { name: s.name, values: s.values.slice(), color: s.color };
        if (s.colors && s.colors.length) one.colors = s.colors.slice();
        return one;
      }),
      /* 样式参数：右栏「图表样式」面板据此显示与回写 */
      style: {
        radius: st.radius, gap: st.gap, grad: st.grad, gradTo: st.gradTo,
        shadow: st.shadow, labelPos: st.labelPos, labelSize: st.labelSize,
        labelColor: st.labelColor, labelLine: st.labelLine, inner: st.inner,
        ellipse: !!st.ellipse
      },
      labelOffsets: JSON.parse(JSON.stringify(d.labelOffsets || {}))
    };
  };

  Ctl.prototype.setChart = function (id, data, opt) {
    var u = this.byId[id];
    if (!u) return false;
    var o = opt || {};
    var key = String(id);
    /* 数据面板只管数值，样式面板只管样式：两边都往同一个 writeChart 走，
       所以这里要把「面板没提到的那一半」原样保留，不能因为 data 里没带 style
       就把样式属性洗掉。 */
    var cur = readChart(u);
    var merged = {};
    for (var k in data) merged[k] = data[k];
    if (cur) {
      if (merged.style == null) merged.style = cur.style;
      else {
        var st = {};
        for (var sk in cur.style) st[sk] = cur.style[sk];
        for (var sk2 in merged.style) st[sk2] = merged.style[sk2];
        merged.style = st;
      }
      if (merged.title == null) merged.title = cur.title;
      if (merged.unit == null) merged.unit = cur.unit;
      if (merged.rawPct == null) merged.rawPct = cur.rawPct;
      if (merged.chartType == null) merged.chartType = cur.chartType;
    }
    data = merged;
    if (o.silent || o.noUndo) {
      if (!this._chartSnap || this._chartSnapId !== key) {
        this._chartSnap = this.snapshot();
        this._chartSnapId = key;
      }
      writeChart(u, data);
      this.paintChart(id);
      this._refreshOverlay();
      return true;
    }
    var snap = (this._chartSnap && this._chartSnapId === key) ? this._chartSnap : this.snapshot();
    this._chartSnap = null;
    this._chartSnapId = null;
    writeChart(u, data);
    this.paintChart(id);
    this._refreshOverlay();
    /* 数据没真变就不占一个撤销点（比较前把引擎容器摘掉，否则永远是「变了」） */
    if (snap.html !== bodyHtmlFor(this)) this._commit(snap, 'chart', u);
    return true;
  };

  Ctl.prototype.list = function () {
    var out = [];
    for (var i = this.units.length - 1; i >= 0; i -= 1) {
      var u = this.units[i];
      var svg = isSvgNode(u);
      out.push({
        id: u.getAttribute('data-fr-id'),
        key: u.getAttribute('data-k') || '',
        role: u.getAttribute('data-role') || '',
        tag: svg ? 'svg:' + u.localName : u.localName,
        text: u.frText ? snippet(u) : '',
        svg: svg,
        textNode: !!u.frText,
        chart: !!readChart(u)
      });
    }
    return out;
  };

  Ctl.prototype.selected = function () { return this.sel; };

  Ctl.prototype.getProps = function (id) {
    var u = this.byId[id];
    if (!u) return null;
    var r = this.rectOf(u);
    var cs = this.win.getComputedStyle(u);
    var svg = !!u.frSvg;
    var shapeIn = svg || u.frText ? null : fillNodeOf(u, this.win);
    return {
      id: id,
      key: u.getAttribute('data-k') || '',
      role: u.getAttribute('data-role') || '',
      tag: svg ? 'svg:' + u.localName : u.localName,
      text: u.frText ? String(u.textContent || '') : '',
      textNode: !!u.frText,
      svg: svg,
      x: round2(r.l), y: round2(r.t), w: round2(r.w), h: round2(r.h),
      fontSize: parseFloat(cs.fontSize) || 16,
      fontWeight: cs.fontWeight || '400',
      fontFamily: cs.fontFamily || '',
      color: svg ? cs.fill : cs.color,
      align: svg ? (cs.textAnchor || 'start') : cs.textAlign,
      lineHeight: cs.lineHeight,
      bg: svg ? cs.fill : (shapeIn ? this.win.getComputedStyle(shapeIn).fill : cs.backgroundColor),
      fillInShape: !!shapeIn,
      radius: svg ? '' : cs.borderRadius,
      stroke: svg ? cs.stroke : '',
      strokeWidth: svg ? cs.strokeWidth : '',
      chart: readChart(u)
    };
  };

  /* 非文字的 HTML 容器（如"六边形 = 一个 div 包一个 svg polygon"）：自己没底色时，
     填充色应指向里面第一个图形，而不是把容器刷成色块 */
  function fillNodeOf(u, win) {
    if (!u || isSvgNode(u) || u.frText) return null;
    var bg = win.getComputedStyle(u).backgroundColor;
    if (bg && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(bg)) return null;
    var sh = u.querySelector('polygon,circle,ellipse,rect,path,polyline');
    return sh || null;
  }

  Ctl.prototype.setProps = function (id, p, opt) {
    var u = this.byId[id];
    if (!u) return false;
    p = p || {};
    var o = opt || {};
    var snap = o.noUndo ? null : this.snapshot();
    var changed = false;
    var st = u.style;
    /* 右栏改过样式就说明这个图例「归用户管」了：之后重绘别再拿自动排布覆盖它 */
    if (u.hasAttribute && u.hasAttribute('data-fr-legend')) u.setAttribute('data-fr-lgmove', '1');
    function set(k, v) {
      if (v == null || v === '') return;
      changed = true;
      st[k] = v;
    }
    var r = this.rectOf(u);
    var f = u.frSvg;
    if (p.x != null || p.y != null) {
      var nx = p.x != null ? Number(p.x) : r.l;
      var ny = p.y != null ? Number(p.y) : r.t;
      if (f) { f.dx += (nx - r.l) / f.k; f.dy += (ny - r.t) / f.k; svgApply(u); }
      else { st.left = px(nx); st.top = px(ny); }
      changed = true;
    }
    if (p.w != null) {
      var nw = Math.max(8, Number(p.w) || 8);
      if (f) {
        if (f.text) st.fontSize = Math.max(6, (parseFloat(this.win.getComputedStyle(u).fontSize) || 16) * (nw / Math.max(1, r.w))) + 'px';
        else { f.sx = f.sx * (nw / Math.max(0.01, r.w)); svgApply(u); }
      } else st.width = px(nw);
      changed = true;
    }
    if (p.h != null && !(f && f.text)) {
      var nh = Math.max(8, Number(p.h) || 8);
      if (f) { f.sy = f.sy * (nh / Math.max(0.01, r.h)); svgApply(u); }
      else if (!u.frText) st.height = px(nh);
      changed = true;
    }
    if (p.fontSize != null) { var fs = Math.max(6, Math.min(600, Number(p.fontSize) || 16)); if (f) u.style.fontSize = fs + 'px'; else set('fontSize', fs + 'px'); }
    if (p.fontWeight != null) set('fontWeight', String(p.fontWeight));
    if (p.fontFamily != null) set('fontFamily', String(p.fontFamily));
    if (p.color != null) { if (f) set('fill', String(p.color)); else set('color', String(p.color)); }
    if (p.align != null) { if (f) set('textAnchor', String(p.align)); else set('textAlign', String(p.align)); }
    if (p.lineHeight != null) set('lineHeight', String(p.lineHeight));
    if (p.bg != null) {
      var fillNode = !f && !u.frText ? fillNodeOf(u, this.win) : null;
      if (f) set('fill', String(p.bg));
      else if (fillNode) { fillNode.style.fill = String(p.bg); changed = true; }
      else set('backgroundColor', String(p.bg));
    }
    if (p.radius != null && !f) set('borderRadius', String(p.radius));
    if (p.stroke != null && f) set('stroke', String(p.stroke));
    if (p.strokeWidth != null && f) set('strokeWidth', String(p.strokeWidth));
    if (p.text != null && u.frText) {
      var v = String(p.text);
      if (v !== u.textContent) {
        if (isSvgNode(u)) {
          u.textContent = v;
        } else {
          u.textContent = v;
          st.whiteSpace = 'pre-wrap';
        }
        changed = true;
      }
    }
    if (!changed) return false;
    /* 图表块的尺寸变了，按新尺寸重排一遍，别让老 SVG 被拉伸变形 */
    if (!u.frSvg && readChart(u)) this.paintChart(id);
    this._refreshOverlay();
    if (snap) this._commit(snap, 'props', u);
    else this.emit('change', { type: 'props', id: id });
    return true;
  };

  Ctl.prototype.remove = function (id) {
    var u = this.byId[id];
    if (!u) return false;
    var snap = this.snapshot();
    if (u.parentNode) u.parentNode.removeChild(u);
    this._rebuild();
    this.sel = null;
    this._refreshOverlay();
    this.emit('select', null);
    this._commit(snap, 'remove', null);
    return true;
  };

  Ctl.prototype.duplicate = function (id) {
    var u = this.byId[id];
    if (!u) return null;
    var snap = this.snapshot();
    var c = u.cloneNode(true);
    var newId = nextUid();
    c.setAttribute('data-fr-id', newId);
    each(c.querySelectorAll('[data-fr-id]'), function (d) { d.setAttribute('data-fr-id', nextUid()); });
    if (u.frSvg) { c.setAttribute('transform', ('translate(14 14) ' + (u.frSvg.base || '')).trim()); }
    else { c.style.left = px((parseFloat(u.style.left) || 0) + 14); c.style.top = px((parseFloat(u.style.top) || 0) + 14); }
    u.parentNode.insertBefore(c, u.nextSibling);
    this._rebuild();
    this.select(newId);
    this._refreshOverlay();
    this._commit(snap, 'duplicate', c);
    return newId;
  };

  Ctl.prototype.order = function (id, dir) {
    var u = this.byId[id];
    if (!u || !u.parentNode) return false;
    var sib = dir < 0 ? u.previousElementSibling : u.nextElementSibling;
    while (sib && (SKIP[sib.tagName] || sib.hasAttribute('data-fr-overlay'))) sib = dir < 0 ? sib.previousElementSibling : sib.nextElementSibling;
    if (!sib) return false;
    var snap = this.snapshot();
    if (dir < 0) u.parentNode.insertBefore(u, sib);
    else u.parentNode.insertBefore(sib, u);
    this._rebuild();
    this.select(id);
    this._refreshOverlay();
    this._commit(snap, 'order', u);
    return true;
  };

  /* ---------- 导出 ---------- */
  function prefixIds(clone) {
    var map = {};
    var tag = 'fr' + Math.random().toString(36).slice(2, 7) + '-';
    each(clone.querySelectorAll('[id]'), function (n) {
      var old = n.getAttribute('id');
      if (!old || old.indexOf(tag) === 0) return;
      var nw = tag + old;
      map[old] = nw;
      n.setAttribute('id', nw);
    });
    each(clone.querySelectorAll('*'), function (n) {
      for (var i = 0; i < n.attributes.length; i += 1) {
        var a = n.attributes[i];
        var v = a.value;
        if (v.indexOf('#') < 0) continue;
        var nv = v.replace(/url\(\s*['"]?#([^'")]+)['"]?\s*\)/g, function (m, id) { return map[id] ? 'url(#' + map[id] + ')' : m; });
        nv = nv.replace(/^#(.+)$/, function (m, id) { return map[id] ? '#' + map[id] : m; });
        if (nv !== v) n.setAttribute(a.name, nv);
      }
    });
  }

  /* 返回 { html, w, h }：一段脱离 iframe 也能原样画出来的片段 */
  Ctl.prototype.toHtml = function () {
    if (!this.inFrame()) return null;
    var body = this.doc.body;
    /* 保存前再兜一次：挂载后又新增的重复图层也一并去掉，保证存进组件库的是干净版式 */
    dedupeChartLabels(body);
    var live = body.cloneNode(true);
    each(live.querySelectorAll('[contenteditable]'), function (n) { n.removeAttribute('contenteditable'); });
    /* 克隆体里每个元素的计算样式要从真实文档里对应的元素读：两棵树同序 */
    var realAll = body.querySelectorAll('*');
    var cloneAll = live.querySelectorAll('*');
    /* 流式皮：先算出哪些单元被用户真正动过（样式串和 absolutize 写完时不一样）。
       被动过的单元要保留新几何；它换算坐标时用的那个包含块（finalParent）必须继续
       是定位元素 —— 否则子元素换了包含块，位置会整体跑偏。 */
    if (this.preserveFlow) {
      var touched = false;
      each(realAll, function (n) {
        if (n.frOrigLayout == null) return;
        if ((n.getAttribute('style') || '') !== n.frAbsStyle) n.frTouched = true;
        if (n.frOrigText != null && String(n.textContent || '') !== n.frOrigText) n.frTouched = true;
      });
      each(realAll, function (n) {
        if (!n.frTouched) return;
        touched = true;
        var fp = n.frFinalParent;
        if (fp && fp.frOrigLayout != null) fp.frKeepBlock = true;
      });
      /* 被删掉的单元也算动过：样式串和文字都还在，但节点已经不在文档里 */
      each(this.units || [], function (u) {
        if (u && u.frOrigLayout != null && !body.contains(u)) touched = true;
      });
      this.lastTouched = touched;
    }
    for (var i = 0; i < cloneAll.length && i < realAll.length; i += 1) bakeOne(realAll[i], cloneAll[i], this.win);
    each(live.querySelectorAll('script, style, link, meta, [data-fr-overlay]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    /* 图表本体不进保存产物：引擎容器连同渲染结果一起存下来的话，楼层 / 导出按
       data-chart-* 补画时会被「已有容器」判据跳过，画布上就永远停在这张快照上，
       改数也只改到看不见的那一层。这里只留 data-chart-* 数据，运行时由引擎按数据画。 */
    each(live.querySelectorAll('[data-fr-echarts]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    prefixIds(live);
    var bg = this.win.getComputedStyle(this.canvasRoot() || body).backgroundColor;
    var hasBg = bg && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(bg);
    var wrapStyle = 'position:relative;overflow:hidden;width:' + this.W + 'px;height:' + this.H + 'px;box-sizing:border-box;' +
      (hasBg ? 'background:' + bg + ';' : '');
    /* body 下已经只有一个 data-fr-root 画布时（AI 生成的源码就是这样），直接用它当根，
       不要再包一层 —— 双层 root 会让「哪个是画布」变得不确定，组件库 / 推产品按
       data-fr-root 取根时可能取到内层，尺寸和背景就都丢了。 */
    var kids = live.children;
    if (kids.length === 1 && kids[0].getAttribute('data-fr-root')) {
      var only = kids[0];
      var st = only.style;
      if (!st.position) st.position = 'relative';
      if (!st.overflow) st.overflow = 'hidden';
      if (!st.width) st.width = this.W + 'px';
      if (!st.height) st.height = this.H + 'px';
      st.boxSizing = 'border-box';
      if (hasBg && !st.backgroundColor && !st.background) st.background = bg;
      if (!only.getAttribute('data-k')) only.setAttribute('data-k', 'canvas');
      if (!only.getAttribute('data-role')) only.setAttribute('data-role', 'container');
      return { w: this.W, h: this.H, html: only.outerHTML };
    }
    return {
      w: this.W,
      h: this.H,
      html: '<div data-fr-root="1" data-k="canvas" data-role="container" style="' + wrapStyle + '">' + live.innerHTML + '</div>'
    };
  };

  function bakeOne(l, c, win) {
    if (c.nodeType !== 1) return;
    var svg = isSvgNode(c) || inSvg(c);
    if (!svg && SKIP[c.tagName]) return;
    /* 顶层 <svg>：父节点不是 SVG，才需要布局属性（内部图元坐标都在属性上） */
    var svgRoot = isSvgNode(c) && !(c.parentNode && isSvgNode(c.parentNode));
    c.removeAttribute('data-fr-id');
    c.removeAttribute('contenteditable');
    c.classList.remove('fr-text-edit');
    /* 样式表已经整块摘掉了，class 留下来只会撞上宿主页面（组件库 / 推产品）的同名样式，
       把图形或文字改坏。SVG 也一并摘掉 —— 需要的样子都已经烘进 inline style。 */
    c.removeAttribute('class');
    var cs = win.getComputedStyle(l);
    var list = svgRoot ? BAKE_SVG_ROOT : (svg ? BAKE_SVG : BAKE_HTML);
    /* frText 只在编辑态（absolutize）打过标记；没开过编辑就保存时用结构判定兜底，
       否则文字会被写死 height，换个字体就把字压扁 */
    var textLike = !svg && (!!l.frText || isTextLike(l));
    for (var j = 0; j < list.length; j += 1) {
      /* 文字单元的高度交给内容自己撑开：钉死 height 会在换环境（字体/行高不同）时把文字压扁或裁掉。
         right / bottom 同样要跳过：浏览器会把 left/top/right/bottom 合并成 inset，
         留着 bottom 等于把高度又钉回去了，前功尽弃 */
      if (textLike && (list[j] === 'height' || list[j] === 'min-height' || list[j] === 'max-height' ||
        list[j] === 'right' || list[j] === 'bottom')) continue;
      var v = cs.getPropertyValue(list[j]);
      if (!v) continue;
      if (svgRoot) {
        var skip = BAKE_SVG_ROOT_SKIP[list[j]];
        if (skip && skip[String(v).trim()]) continue;
      }
      c.style.setProperty(list[j], v);
    }
    if (textLike) {
      c.style.removeProperty('height');
      c.style.removeProperty('min-height');
      c.style.removeProperty('max-height');
      c.style.removeProperty('right');
      c.style.removeProperty('bottom');
    }
    /* 内部图元的 transform 保持原样（属性里已经写着）；只有顶层 <svg> 的 CSS transform 要留，
       它常常就是这块图形的位置来源 */
    if (svg && !svgRoot) c.style.removeProperty('transform');
    /* 流式皮：没被用户动过的单元，把「布局属性」还原成进编辑态之前量到的计算值。
       只还原布局（position / left / top / right / bottom / 宽高 / margin / display /
       float / transform）；背景、颜色、字体、边框、圆角、阴影这些「画出来长什么样」
       的属性保留烘焙结果 —— 它们可能来自 <style> + class，整条覆盖内联样式会全丢。
       文字单元和 bakeOne 一样不还原高度类属性，避免换字体把字压扁。
       被动过的单元保留 absolutize 写下的新几何。 */
    if (l.frOrigLayout && !l.frTouched) {
      var ol = l.frOrigLayout;
      for (var oKey in ol) {
        if (!Object.prototype.hasOwnProperty.call(ol, oKey)) continue;
        if (textLike && (oKey === 'height' || oKey === 'min-height' || oKey === 'max-height' ||
          oKey === 'right' || oKey === 'bottom')) continue;
        var ov = ol[oKey];
        if (ov == null || ov === '') continue;
        c.style.setProperty(oKey, ov);
      }
      /* 这个单元本身没被动，但它是被拖动元素的包含块 —— 还原流式布局的同时
         必须让它继续是定位元素（原来是 static 就补 relative，位置不变） */
      if (l.frKeepBlock && l.frOrigPos === 'static') c.style.position = 'relative';
    }
  }

  /* 整画布截图：body 序列化成 XHTML 塞进 <foreignObject>，再画到 canvas */
  Ctl.prototype.snapshotCanvas = function (maxW) {
    if (!this.inFrame()) return Promise.resolve(null);
    var body = this.doc.body;
    var clone = body.cloneNode(true);
    each(clone.querySelectorAll('[contenteditable]'), function (n) { n.removeAttribute('contenteditable'); });
    each(clone.querySelectorAll('[data-fr-overlay]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    var styles = '';
    each(this.doc.querySelectorAll('style'), function (s) { if (s.id !== EDIT_CSS_ID) styles += '<style>' + String(s.textContent || '').replace(/<\/style/gi, '') + '</style>'; });
    var W = this.W;
    var H = this.H;
    var str = '<!DOCTYPE html><html xmlns="' + 'http://www.w3.org/1999/xhtml' + '"><head><meta charset="utf-8">' + styles + '</head>' +
      '<body style="margin:0;padding:0;width:' + W + 'px;height:' + H + 'px;overflow:hidden;position:relative;background:#fff">' + clone.innerHTML + '</body></html>';
    /* 只序列化根元素：带 <!DOCTYPE> 的字符串塞进 <svg> 会变成非法 XML，图片直接加载失败 */
    var xdoc = new DOMParser().parseFromString(str, 'text/html');
    var xhtml = new XMLSerializer().serializeToString(xdoc.documentElement);
    var svg = '<svg xmlns="' + SVG_NS + '" width="' + W + '" height="' + H + '"><foreignObject width="' + W + '" height="' + H + '">' + xhtml + '</foreignObject></svg>';
    var self = this;
    return new Promise(function (resolve) {
      var img = new Image();
      var done = false;
      var finish = function (ok) {
        if (done) return;
        done = true;
        if (!ok) { resolve(null); return; }
        try {
          var w2 = Math.max(120, Math.min(1600, maxW || W));
          var h2 = Math.max(60, Math.round(H * w2 / W));
          var cv = document.createElement('canvas');
          cv.width = w2;
          cv.height = h2;
          var x = cv.getContext('2d');
          x.fillStyle = '#fff';
          x.fillRect(0, 0, w2, h2);
          x.drawImage(img, 0, 0, w2, h2);
          resolve(cv);
        } catch (e) { resolve(null); }
      };
      img.onload = function () { finish(true); };
      img.onerror = function () { finish(false); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      setTimeout(function () { finish(false); }, 4000);
    });
  };

  Ctl.prototype.destroy = function () {
    if (this.dead) return;
    this.stopEdit();
    this.dead = true;
    disposeAllCharts();
    window.removeEventListener('resize', this._onResize);
    try { this.frame.srcdoc = ''; } catch (e) { /* 已经销毁 */ }
    if (this.wrap.parentNode) this.wrap.parentNode.removeChild(this.wrap);
    this.host.style.height = '';
    this.doc = null;
    this.win = null;
    this.units = [];
    this.byId = {};
  };

  /* 只读页面（推产品 / 预览）里把「数据被改过」的图表原地重画一遍。
     推产品存的是烘焙好的 SVG，Wind 抓取只改了 data-chart-series，
     不重画的话画面还停在旧图上。这里不建编辑器、不接管交互，
     只借一层很小的 ctl 让引擎把图补上，画完把 dirty 标记摘掉。 */
  function staticCtl(doc) {
    return {
      doc: doc,
      win: (doc && doc.defaultView) || window,
      byId: {},
      rectOf: function (u) {
        return {
          l: u.offsetLeft || 0,
          t: u.offsetTop || 0,
          w: u.offsetWidth || 0,
          h: u.offsetHeight || 0
        };
      }
    };
  }

  /* 静态场景（推产品卡片 / 导出预览）把图表补画出来。
     编辑保存时 bodyHtmlFor 会把引擎容器整体摘掉，存下来的 HTML 里图表是空的，
     所以这里不能只补 Wind 标过脏的那几块 —— 凡是「声明了图表数据、但里面没有
     引擎容器」的块都要画，否则卡片上就是一块白。
     dirty 标记仍然保留语义：Wind 抓完数要求重画，用完就摘掉，避免重复触发。 */
  function repaintCharts(scope) {
    var root = scope || document;
    if (!root || !root.querySelectorAll) return 0;
    var nodes = root.querySelectorAll('[data-fr-dirty="1"],[data-chart-type],[data-chart-series],[data-chart],[data-role="chart"]');
    var n = 0;
    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      /* 只处理图表单元本身：嵌在图表里的子节点（标题层 / 环心文字）不是图表 */
      if (el.parentElement && el.parentElement.closest &&
          el.parentElement.closest('[data-chart-type],[data-chart-series],[data-chart],[data-role="chart"]')) continue;
      var dirty = el.getAttribute('data-fr-dirty') === '1';
      /* 「已经画过」的判据是「容器里还挂着活实例」，不是「容器存在」。
         存下来的 HTML 可能带着上一版烘进去的引擎容器（toHtml / 修正轮底稿都不摘），
         那种容器里没有实例 —— 不重画的话楼层上就是一块白。
         有活实例才跳过：重复 setOption 会把拖过的标签偏移叠两次。 */
      var host0 = el.querySelector ? el.querySelector('[data-fr-echarts]') : null;
      var inst0 = host0 ? chartInstOf(host0) : null;
      var alive = !!(inst0 && !(typeof inst0.isDisposed === 'function' && inst0.isDisposed()));
      if (!dirty && alive) continue;
      try {
        if (paintChartEl(el, staticCtl(el.ownerDocument || document))) {
          el.removeAttribute('data-fr-dirty');
          n += 1;
        }
      } catch (e) { /* 单块画不出来不影响其它图表 */ }
    }
    return n;
  }

  window.FreeReplica = {
    /* 构建标记：排查「改了没生效」时先看这个值对不对 */
    build: '2026-12-09-absolutize-2pass',
    sanitize: sanitize,
    extractHtml: extractHtml,
    dedupeChartLabels: dedupeChartLabels,
    repaintCharts: repaintCharts,
    mount: function (host, html, opt) { return new Ctl(host, sanitize(html), opt || {}); }
  };
})();
