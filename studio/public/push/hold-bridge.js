/* 推产品 · 留存「自由搭建」嵌入增强
   这个脚本在 iframe 里（index.html?embed=push&ns=hold）运行：
   1) 给 #pushPage 挂上「留存简报风」「页面透明」两个可切换的渲染类；
   2) 提供 Word 导入：把 /api/longimg/docx 解析出的 HTML 折成楼层 + 组件，
      存进 data/hold 独立文档库后直接打开编辑。
   外层页面（hold-panel.js）通过 iframe.contentWindow.HOLD_BRIDGE 调用。 */
(function () {
  'use strict';
  if (window.__EMBED_PUSH_NS__ !== 'hold') return;

  var BRIEF_KEY = 'hold_brief_style';
  var TRANSPARENT_KEY = 'hold_page_transparent';

  var briefOn = true;
  var transparentOn = true;
  try {
    var savedBrief = localStorage.getItem(BRIEF_KEY);
    if (savedBrief === '0') briefOn = false;
    if (localStorage.getItem(TRANSPARENT_KEY) === '0') transparentOn = false;
  } catch (e) { /* 隐私模式忽略 */ }

  /* 导出器读这个全局开关：页面透明、卡片白底 */
  window.PUSH_EXPORT_TRANSPARENT = transparentOn;

  function pageEl() {
    return document.getElementById('pushPage');
  }

  function paint() {
    var p = pageEl();
    if (!p) return false;
    p.classList.toggle('hold-brief', briefOn);
    p.classList.toggle('hold-transparent', transparentOn);
    window.PUSH_EXPORT_TRANSPARENT = transparentOn;
    /* 嵌入态把推产品的「工作台」措辞换成留存的说法 */
    var back = document.getElementById('pushBackHome');
    if (back && back.textContent.indexOf('长图列表') < 0) back.textContent = '← 长图列表';
    return true;
  }

  /* 画布是登录推产品视图后才挂出来的，轮询等到它出现再上类 */
  function paintUntilReady(tries) {
    if (paint()) return;
    if ((tries || 0) < 120) setTimeout(function () { paintUntilReady((tries || 0) + 1); }, 250);
  }
  paintUntilReady(0);

  function setBrief(on) {
    briefOn = !!on;
    try { localStorage.setItem(BRIEF_KEY, briefOn ? '1' : '0'); } catch (e) { /* 忽略 */ }
    paint();
    return briefOn;
  }

  function setTransparent(on) {
    transparentOn = !!on;
    try { localStorage.setItem(TRANSPARENT_KEY, transparentOn ? '1' : '0'); } catch (e) { /* 忽略 */ }
    paint();
    return transparentOn;
  }

  /* ------------------------------ Word → 楼层 ------------------------------ */

  var seq = 0;
  function uid(prefix) {
    seq += 1;
    return (prefix || 'b') + Date.now().toString(36).slice(-4) + seq;
  }

  function newFloor() {
    return { id: uid('f'), tpl: 'floor-card', preset: 'blank', freq: 'mid', lock: false, blocks: [] };
  }

  function textBlocks(tpl, content, span) {
    return { id: uid('b'), tpl: tpl, span: span || 100, content: content, bind: {} };
  }

  function plainText(node) {
    return String((node && node.textContent) || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
  }

  /* Word 里的标题多半不是 h1-h6，而是一整段加粗（<p><strong>），
     这里判定「整段只有一个加粗元素」的段落，交给标题逻辑处理。 */
  function boldOnly(p) {
    var kids = Array.prototype.slice.call(p.childNodes).filter(function (n) {
      return !(n.nodeType === 3 && !String(n.textContent || '').trim());
    });
    if (kids.length !== 1) return '';
    var n = kids[0];
    if (n.nodeName !== 'STRONG' && n.nodeName !== 'B') return '';
    return plainText(n);
  }

  var firstTitle = false;
  var pendingLabel = '';

  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, IFRAME: 1 };

  function htmlToFloors(html) {
    var box = document.createElement('div');
    box.innerHTML = String(html || '');
    var floors = [];
    var cur = null;

    function startFloor() {
      cur = newFloor();
      floors.push(cur);
      return cur;
    }

    function ensureFloor() {
      return cur || startFloor();
    }

    function pushBlock(b) {
      ensureFloor().blocks.push(b);
    }

    function pushText(t, size, color, align, lh) {
      if (!t) return;
      if (pendingLabel) {
        t = pendingLabel + t;
        pendingLabel = '';
      }
      pushBlock(textBlocks('text-body', {
        text: t,
        size: size || 28,
        lh: lh || 1.82,
        color: color || '#46505F',
        align: align || 'justify'
      }));
    }

    function pushImage(img) {
      var src = String(img.getAttribute('src') || '');
      if (!src) return;
      pushBlock(textBlocks('image-slot', {
        src: src,
        alt: String(img.getAttribute('alt') || '配图'),
        ratio: 'auto',
        h: 'auto',
        fit: 'contain',
        radius: 12,
        cap: false
      }));
    }

    function walkTable(table) {
      var rows = Array.prototype.slice.call(table.querySelectorAll('tr'));
      var lines = [];
      rows.forEach(function (tr) {
        var cells = Array.prototype.slice.call(tr.children).map(function (td) {
          return plainText(td).replace(/\n+/g, ' ').trim();
        }).filter(function (s) { return s; });
        if (cells.length) lines.push(cells.join(' ｜ '));
      });
      lines.forEach(function (line) { pushText(line, 24, '#46505F', 'left', 1.7); });
    }

    function walk(node) {
      if (!node || SKIP[node.nodeName]) return;
      var tag = node.nodeName;

      if (tag === 'H1' || tag === 'H2') {
        var ht = plainText(node);
        if (!ht) return;
        firstTitle = true;
        startFloor();
        cur.blocks.push(textBlocks('heading-xl', {
          text: ht,
          size: tag === 'H1' ? 54 : 44,
          weight: '800',
          color: '#1F2329',
          align: 'left'
        }));
        return;
      }

      if (tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6') {
        var h3 = plainText(node);
        if (h3) pushBlock(textBlocks('heading-l', { kicker: '', text: h3, showRule: tag === 'H3' }));
        return;
      }

      if (tag === 'IMG') {
        pushImage(node);
        return;
      }

      if (tag === 'TABLE') {
        walkTable(node);
        return;
      }

      if (tag === 'BLOCKQUOTE') {
        var bq = plainText(node);
        if (bq) pushText(bq, 26, '#5C6B7F', 'left');
        return;
      }

      if (tag === 'P' || tag === 'LI') {
        var pt = plainText(node);
        if (pt) {
          var bold = tag === 'P' ? boldOnly(node) : '';
          if (bold) {
            if (pendingLabel) { bold = pendingLabel + bold; pendingLabel = ''; }
            /* 第一个加粗段当大标题，后面短的是小标题，太长说明只是正文加粗 */
            if (!firstTitle) {
              firstTitle = true;
              startFloor();
              cur.blocks.push(textBlocks('heading-xl', {
                text: bold,
                size: 54,
                weight: '800',
                color: '#1F2329',
                align: 'left'
              }));
              return;
            }
            if (bold.length <= 34) {
              /* 「1）」「2.」「一、」这类只有编号的加粗段，挂到下一段正文前面 */
              if (bold.length <= 4 && /^[0-9一二三四五六七八九十]+[）).、]/i.test(bold)) {
                pendingLabel = bold + ' ';
                return;
              }
              if (!cur || cur.blocks.length >= 5) startFloor();
              pushBlock(textBlocks('heading-l', { kicker: '', text: bold, showRule: true }));
              return;
            }
            pushText(bold, 28);
            return;
          }
          pushText(tag === 'LI' ? '· ' + pt : pt, 28);
          return;
        }
        /* 段落里只有图片时，把图片捡出来 */
        Array.prototype.forEach.call(node.querySelectorAll('img'), pushImage);
        return;
      }

      /* 其它容器（div / body / ul / ol …）继续往里走 */
      Array.prototype.forEach.call(node.childNodes, walk);
    }

    Array.prototype.forEach.call(box.childNodes, walk);

    /* 套完风格自动排版的第一步：扔掉没装进任何内容的空楼层。
       Word 里的分页符、空段落、装饰性空 div 都会留下空壳，
       渲染出来就是「这个楼层还是空的」占位，导出长图里非常难看。 */
    var TEXT_KEYS = ['text', 'kicker', 'title', 'label', 'note', 'value'];
    function floorHasContent(f) {
      var list = (f && f.blocks) || [];
      for (var i = 0; i < list.length; i++) {
        var b = list[i] || {};
        var c = b.content || {};
        if (b.tpl === 'image-slot' || b.tpl === 'image') {
          if (String(c.src || '').trim()) return true;
          continue;
        }
        for (var j = 0; j < TEXT_KEYS.length; j++) {
          if (String(c[TEXT_KEYS[j]] == null ? '' : c[TEXT_KEYS[j]]).trim()) return true;
        }
      }
      return false;
    }
    return floors.filter(floorHasContent);
  }

  function waitPush(tries) {
    return new Promise(function (resolve, reject) {
      var n = tries || 0;
      if (window.PUSH && window.PUSH.loaded) { resolve(); return; }
      if (n > 160) { reject(new Error('长图编辑器还没准备好')); return; }
      setTimeout(function () { waitPush(n + 1).then(resolve, reject); }, 250);
    });
  }

  function postCreate(name, doc) {
    return fetch('/api/hold/docs/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, doc: doc, by: '留存自由搭建' })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '创建文档失败');
      return j;
    });
  }

  var importing = false;

  function importHtml(html, name) {
    if (importing) return Promise.reject(new Error('正在导入，请稍候'));
    var floors = htmlToFloors(html);
    if (!floors.length) return Promise.reject(new Error('这份 Word 里没解析出可用的标题或正文'));
    var docName = String(name || 'Word 导入长图').replace(/\.docx$/i, '').trim().slice(0, 60) || 'Word 导入长图';
    var doc = {
      meta: {
        product: '',
        index: '',
        as_of: '',
        canvasW: 1080,
        outputW: 2160,
        styleId: 'blue-classic',
        title: docName,
        updatedAt: ''
      },
      floors: floors
    };
    importing = true;
    return waitPush(0).then(function () {
      /* 先把当前文档存一下，避免切走时丢改动 */
      var saved;
      try { saved = window.PUSH.saveNow(); } catch (e) { saved = null; }
      return Promise.resolve(saved).catch(function () { return false; });
    }).then(function () {
      return postCreate(docName, doc);
    }).then(function (j) {
      return window.PUSH.openDoc(j.id, { silent: true }).then(function () {
        paint();
        return { id: j.id, floors: floors.length };
      });
    }).finally(function () {
      importing = false;
    });
  }

  window.HOLD_BRIDGE = {
    ready: true,
    getBrief: function () { return briefOn; },
    getTransparent: function () { return transparentOn; },
    setBrief: setBrief,
    setTransparent: setTransparent,
    importHtml: importHtml,
    toFloors: htmlToFloors
  };
})();
