/* 复刻皮「直出」渲染内核（万能套）
 * ------------------------------------------------------------------
 * 皮就是一张卡片本身（参考图已是透明底纯卡片）。渲染时只做三件事——
 *   1) 找语义槽位 floorTitle / floorSub / floorBody / floorFoot，灌入真实
 *      内容（皮自己的字体、配色、形状、装饰全部保留）；槽里不留任何示例字；
 *   2) 把「正文链」上被烘焙成 absolute + 定高的盒子改写成 relative + margin
 *      （允许负 margin），高度改 auto，让卡片随正文自然撑开；
 *   3) 整块皮按「楼层可用宽 / 皮设计宽」等比缩放 px。
 *
 * 绝不做的事：挑卡片、删卡外元素、重锚、清涂装。
 * 早先版本靠这些启发式「猜」哪一层是卡片、哪些算卡外装饰，结果每张皮结构不同，
 * 改对一张必然撞坏另一张（描边 / 折角被删、骑线丝带错位、页面底色被留下）。
 * 预览与长图必须和编辑器里看到的完全一致。
 *
 * 渲染前还会套用用户的三值覆盖（tune）：AI 终稿值保持不动，用户改过的
 * 参数叠加在上面，单点 / 全部都可复位。
 *
 * 纯字符串进、字符串出，编辑器与导出共用同一结果。
 */
(function () {
  'use strict';

  var SLOT_KEYS = ['floorTitle', 'floorTitle2', 'floorSub', 'floorBody', 'floorFoot'];
  /* 正文安全边距：皮的正文区没有内边距时补这么多，避免文字 / 图片 / 风险提示贴边 */
  var MIN_BODY_PAD_X = 26;
  var MIN_BODY_PAD_B = 22;
  var MIN_BODY_PAD_T = 10;

  function toPx(v) {
    if (v == null || v === '') return null;
    var s = String(v);
    /* 百分比不是像素值：按「没写死」处理（画布宽按 1080 设计宽量） */
    if (s.indexOf('%') >= 0) return null;
    var n = parseFloat(s);
    return isFinite(n) ? n : null;
  }

  function padPx(st, side) {
    var n = parseFloat(st.getPropertyValue('padding-' + side));
    return isFinite(n) ? n : 0;
  }

  function borderPx(st, side) {
    var w = parseFloat(st.getPropertyValue('border-' + side + '-width'));
    var style = st.getPropertyValue('border-' + side + '-style');
    if (style === 'none' || style === 'hidden') return 0;
    return isFinite(w) ? w : 0;
  }

  function slotsIn(el) {
    return (el && el.querySelectorAll) ? el.querySelectorAll('[data-fslot]').length : 0;
  }

  /* 皮的根节点。有 data-fr-root 就用它；否则看 body 的第一个子元素：
     它装不下全部语义槽、而 body 里有 —— 说明 AI 把卡片根写在了 <body> 上，
     body 就是卡片本身，不能只取第一个子元素（否则整张卡只剩一层外壳）。 */
  function pickSkinRoot(doc) {
    if (!doc) return null;
    var marked = doc.querySelector('[data-fr-root]');
    if (marked) return marked;
    var body = doc.body;
    if (!body) return null;
    var kids = Array.prototype.filter.call(body.children, function (c) { return c.nodeType === 1; });
    if (!kids.length) return body;
    if (kids.length > 1 && slotsIn(body) > slotsIn(kids[0])) return body;
    return kids[0];
  }

  /* 根是 <body> 时包一层 div，把 body 的样式搬过来：
     渲染结果要塞进 innerHTML，而 innerHTML 会把 <body> 标签连同样式一起丢掉。 */
  function unwrapBodyRoot(doc, src) {
    if (!doc || !src || src !== doc.body) return src;
    var wrap = doc.createElement('div');
    wrap.setAttribute('data-skin-root', '1');
    var st = src.getAttribute('style');
    if (st) wrap.setAttribute('style', st);
    var cls = src.getAttribute('class');
    if (cls) wrap.setAttribute('class', cls);
    while (src.firstChild) wrap.appendChild(src.firstChild);
    return wrap;
  }

  /* 皮里的 id（SVG 渐变 / 滤镜 / clipPath / mask）会和页面上别的元素撞名：
     url(#ribbon) 找不到自己的渐变，丝带就整条消失。渲染时统一加唯一前缀，
     并同步改写 url(#…) 与 href="#…"。 */
  function prefixIds(root) {
    if (!root || !root.querySelectorAll) return;
    var P = 'sk' + Math.random().toString(36).slice(2, 8) + '_';
    var all = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
    var map = {};
    var has = false;
    all.forEach(function (el) {
      var id = el.getAttribute && el.getAttribute('id');
      if (id) { map[id] = P + id; has = true; }
    });
    if (!has) return;
    function rewrite(s) {
      if (!s || s.indexOf('#') < 0) return s;
      return String(s)
        .replace(/url\(\s*#([^)\s"']+)\s*\)/g, function (m, ref) {
          return map[ref] ? 'url(#' + map[ref] + ')' : m;
        })
        .replace(/(^|[\s,(])#([A-Za-z_][\w:.-]*)/g, function (m, pre, ref) {
          return map[ref] ? pre + '#' + map[ref] : m;
        });
    }
    all.forEach(function (el) {
      if (el.getAttribute) {
        var id = el.getAttribute('id');
        if (id && map[id]) el.setAttribute('id', map[id]);
        var attrs = el.attributes;
        if (attrs) {
          for (var i = 0; i < attrs.length; i++) {
            var a = attrs[i];
            if (!a || !a.value || a.value.indexOf('#') < 0) continue;
            a.value = rewrite(a.value);
          }
        }
      }
      if (el.tagName === 'STYLE' && el.textContent) el.textContent = rewrite(el.textContent);
    });
  }

  function firstEl(node) {
    var n = node && node.firstElementChild;
    return n || null;
  }

  /* 元素是否有「卡片相」：渐变 / 实底 + 圆角 / 描边 / 阴影。
     用于区分真正的卡片外壳与外层画布底色层。 */
  function cardScore(el) {
    if (!el || !el.style) return 0;
    var st = el.style;
    var score = 0;
    /* 注意：皮里常写 background: linear-gradient(...) 简写，
       此时 style.backgroundImage 可能为空，必须同时看 background 本身。 */
    var bgAll = st.background || st.getPropertyValue('background') || '';
    var bi = st.backgroundImage || st.getPropertyValue('background-image') || '';
    if (/gradient|url\(/i.test(bgAll) || /gradient|url\(/i.test(bi)) score += 4;
    var bc = st.backgroundColor || st.getPropertyValue('background-color') || '';
    if (bc && bc !== 'transparent' && !/rgba\([^)]*,\s*0(?:\.0+)?\s*\)/i.test(bc)) score += 2;
    var bw = borderPx(st, 'top');
    if (bw > 0) score += 2;
    var br = parseFloat(st.borderTopLeftRadius) || 0;
    if (br > 6) score += 1;
    if (st.boxShadow && st.boxShadow !== 'none') score += 1;
    return score;
  }

  /* ---------------- 几何测量 ----------------
     皮是按设计宽画出来的画稿：绝对定位的盒子能读 left/top，但 static / flex
     的盒子只看内联 style 推不出真实矩形。所以先把皮真实挂进一个离屏容器，
     量出每个盒子相对画布左上角的矩形，「卡片真实范围」与「流式化」全部以
     实测几何为准；量完立刻摘掉容器，不影响页面。 */
  function measure(root) {
    if (typeof document === 'undefined' || !document.body || !root.getBoundingClientRect) return null;
    if (root.ownerDocument !== document) return null;
    /* 上一轮万一中途抛错留下的离屏容器，先清掉，不让它越积越多 */
    var stale = document.querySelectorAll('[data-skin-measure]');
    for (var s = 0; s < stale.length; s++) {
      if (stale[s].parentNode) stale[s].parentNode.removeChild(stale[s]);
    }
    var skinW = toPx(root.style.width) || 1080;
    var box = document.createElement('div');
    box.setAttribute('data-skin-measure', '1');
    box.style.cssText = 'position:fixed;left:-200000px;top:0;width:' + skinW +
      'px;visibility:hidden;pointer-events:none;z-index:-1;margin:0;padding:0;border:0;';
    document.body.appendChild(box);
    box.appendChild(root);
    var base = root.getBoundingClientRect();
    if (!(base.width > 10)) {
      box.removeChild(root);
      if (box.parentNode) box.parentNode.removeChild(box);
      return null;
    }
    var rects = new Map();
    var all = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
    all.forEach(function (el) {
      var r = el.getBoundingClientRect();
      rects.set(el, {
        l: r.left - base.left, t: r.top - base.top, w: r.width, h: r.height,
        r: r.right - base.left, b: r.bottom - base.top
      });
    });
    return { box: box, rects: rects, all: all, canvasW: base.width, canvasH: base.height };
  }

  function rectOf(m, el) { return (m && m.rects.get(el)) || null; }

  /* 实测矩形已经包含 transform 的位移：换算成 margin / left / top 之后必须把
     纯位移的 transform 去掉，否则会二次偏移（left:50% + translateX(-50%) 最常见）。
     带 rotate / skew / scale 的装饰不动。 */
  function dropTranslate(st) {
    if (!st) return;
    var t = st.transform || '';
    if (!t || t === 'none') return;
    if (/rotate|skew|scale|matrix|perspective/i.test(t)) return;
    if (/^\s*translate/i.test(t)) st.transform = 'none';
  }

  function scaleStylePx(st, k) {
    if (!st || !k || k === 1) return;
    var props = [];
    for (var i = 0; i < st.length; i++) props.push(st[i]);
    props.forEach(function (prop) {
      var val = st.getPropertyValue(prop);
      if (!val || val.indexOf('px') < 0) return;
      var next = val.replace(/(-?\d*\.?\d+)px/g, function (m, num) {
        var n = parseFloat(num);
        if (!isFinite(n)) return m;
        var v = n * k;
        if (Math.abs(v) < 0.005) v = 0;
        return (Math.round(v * 100) / 100) + 'px';
      });
      if (next !== val) {
        try { st.setProperty(prop, next, st.getPropertyPriority(prop)); } catch (e) { /* noop */ }
      }
    });
  }

  function findSlot(root, key) {
    return root.querySelector('[data-fslot="' + key + '"]');
  }

  /* 标题 / 小标题槽：文字必须留在标题框里 —— 去掉 nowrap，允许换行，
     宽度不动（丝带 / 胶囊的定宽是设计的一部分）。 */
  function normalizeTextSlot(el) {
    if (!el || !el.style) return;
    var st = el.style;
    st.boxSizing = 'border-box';
    st.whiteSpace = 'normal';
    st.overflowWrap = 'break-word';
    st.wordBreak = 'break-word';
    if (toPx(st.width) != null) st.maxWidth = '100%';
  }

  /* 正文槽：保证内容不贴卡片边缘（皮的正文区本身有内边距就沿用） */
  function ensureBodyPadding(el) {
    if (!el || !el.style) return;
    var st = el.style;
    st.boxSizing = 'border-box';
    if (padPx(st, 'left') < MIN_BODY_PAD_X) st.paddingLeft = MIN_BODY_PAD_X + 'px';
    if (padPx(st, 'right') < MIN_BODY_PAD_X) st.paddingRight = MIN_BODY_PAD_X + 'px';
    if (padPx(st, 'bottom') < 1) st.paddingBottom = MIN_BODY_PAD_B + 'px';
    if (padPx(st, 'top') < 1) st.paddingTop = MIN_BODY_PAD_T + 'px';
  }

  /* 若 body 槽本身还包着小标题 / 装饰，不能整体清空：
     在其内部追加一个专用内容宿主，保留原有结构。 */
  function ensureBodyHost(doc, root, bodySlot, subEl) {
    if (bodySlot) {
      var hasSlotChild = bodySlot.querySelector('[data-fslot]');
      if (!hasSlotChild && bodySlot !== subEl) {
        /* 槽内没有别的语义槽：直接把它当内容容器，清空示例内容 */
        while (bodySlot.firstChild) bodySlot.removeChild(bodySlot.firstChild);
        ensureBodyPadding(bodySlot);
        return bodySlot;
      }
      var host = doc.createElement('div');
      host.setAttribute('data-skin-body-host', '1');
      host.style.cssText = 'display:block;position:relative;width:100%;box-sizing:border-box;';
      /* 小标题后面插入，避免内容盖到小标题 */
      if (subEl && subEl.parentNode === bodySlot) {
        if (subEl.nextSibling) bodySlot.insertBefore(host, subEl.nextSibling);
        else bodySlot.appendChild(host);
      } else {
        bodySlot.appendChild(host);
      }
      return host;
    }
    /* 老皮（没有正文槽）：正文挂在小标题所在的内容面板里、紧跟小标题，
       面板高度交给内容，卡片中间不会留一块空白 */
    var host2 = doc.createElement('div');
    host2.setAttribute('data-fslot', 'floorBody');
    host2.setAttribute('data-fslot-added', '1');
    host2.style.cssText = 'display:block;position:relative;width:100%;box-sizing:border-box;' +
      'padding:' + MIN_BODY_PAD_T + 'px ' + MIN_BODY_PAD_X + 'px ' + MIN_BODY_PAD_B + 'px;';
    if (subEl && subEl.parentNode && root.contains(subEl)) {
      if (subEl.nextSibling) subEl.parentNode.insertBefore(host2, subEl.nextSibling);
      else subEl.parentNode.appendChild(host2);
    } else {
      root.appendChild(host2);
    }
    return host2;
  }

  /* ---------------- 用户覆盖：三值里的「你设」 ---------------- */
  function applyTune(el, t) {
    if (!el || !t || !el.style) return;
    var st = el.style;
    if (Number(t.fs) > 0) st.fontSize = Number(t.fs) + 'px';
    if (/^#[0-9a-fA-F]{3,8}$/.test(String(t.color || ''))) st.color = String(t.color);
    if (t.align === 'left' || t.align === 'center' || t.align === 'right') st.textAlign = t.align;
    if (t.padX != null && t.padX !== '') {
      st.paddingLeft = Number(t.padX) + 'px';
      st.paddingRight = Number(t.padX) + 'px';
    }
    if (t.padY != null && t.padY !== '') {
      st.paddingTop = Number(t.padY) + 'px';
      st.paddingBottom = Number(t.padY) + 'px';
    }
    if (t.mt != null && t.mt !== '') st.marginTop = Number(t.mt) + 'px';
    if (t.mb != null && t.mb !== '') st.marginBottom = Number(t.mb) + 'px';
  }

  /* ---------------- 独立缩放：丝带（装饰）与文字分开，X / Y 不必等比 ----------------
     · 丝带 / 装饰的缩放直接写进皮源码内联 style.scale（预览里选中后改）；
     · 文字层的缩放记在 tune[槽].tsx / tsy（百分比）；
     · 槽容器本身被缩放时，文字层按祖先累计 scale 反向抵消，
       这样「缩丝带不改字、缩字不改丝带」，且 X / Y 各自独立。 */
  function parseScaleProp(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s || s === 'none' || s === 'normal') return { x: 1, y: 1 };
    var a = s.split(/\s+/);
    var x = parseFloat(a[0]);
    var y = a.length > 1 ? parseFloat(a[1]) : x;
    if (!isFinite(x) || x === 0) x = 1;
    if (!isFinite(y) || y === 0) y = 1;
    return { x: x, y: y };
  }
  function ancScaleOf(el, root) {
    var sx = 1, sy = 1;
    var n = el;
    while (n && n.nodeType === 1) {
      if (n.style && n.style.getPropertyValue) {
        var t = parseScaleProp(n.style.getPropertyValue('scale'));
        sx *= t.x; sy *= t.y;
      }
      if (n === root) break;
      n = n.parentElement;
    }
    return { x: sx || 1, y: sy || 1 };
  }
  function applyTextScale(el, t, root) {
    if (!el || !el.style || !el.children) return;
    var layer = null;
    for (var i = 0; i < el.children.length; i++) {
      if (el.children[i].getAttribute('data-skin-text') === '1') { layer = el.children[i]; break; }
    }
    if (!layer) return;
    var cx = Number(t && t.tsx), cy = Number(t && t.tsy);
    var dx = (isFinite(cx) && cx > 0) ? cx / 100 : 1;
    var dy = (isFinite(cy) && cy > 0) ? cy / 100 : 1;
    var a = ancScaleOf(el, root);
    var fx = dx / (a.x || 1);
    var fy = dy / (a.y || 1);
    if (Math.abs(fx - 1) > 0.0005 || Math.abs(fy - 1) > 0.0005) {
      layer.style.transformOrigin = 'center center';
      layer.style.setProperty('scale',
        (Math.round(fx * 1000) / 1000) + ' ' + (Math.round(fy * 1000) / 1000));
    }
  }

  function render(skinHtml, parts, scale, opts) {
    if (typeof DOMParser === 'undefined' || !skinHtml) return '';
    parts = parts || {};
    opts = opts || {};
    var showPlaceholder = opts.placeholder !== false;
    var tune = opts.tune && typeof opts.tune === 'object' ? opts.tune : {};
    var parsed;
    try {
      parsed = new DOMParser().parseFromString(String(skinHtml), 'text/html');
    } catch (e) { return ''; }
    var src = unwrapBodyRoot(parsed, pickSkinRoot(parsed));
    if (!src) return '';
    /* 后续全部在页面文档里做：要先真实挂载才能量出每个盒子的矩形 */
    var root = (typeof document !== 'undefined' && document.importNode)
      ? document.importNode(src, true) : src;
    var doc = root.ownerDocument;
    /* 皮里的渐变 / 滤镜 id 加唯一前缀，避免和页面上别的元素撞名导致引用落空 */
    prefixIds(root);
    /* 给每个源元素打上「源码路径」：预览里直接拖动时用它把位移写回皮源码 */
    (function markSrc(el, path) {
      if (el.setAttribute) el.setAttribute('data-skin-src', path);
      var kids = el.children;
      for (var i = 0; i < kids.length; i++) markSrc(kids[i], path ? path + '/' + i : String(i));
    })(root, '');

    var titleEl = findSlot(root, 'floorTitle');
    var title2El = findSlot(root, 'floorTitle2');
    var subEl = findSlot(root, 'floorSub');
    var bodySlot = findSlot(root, 'floorBody');
    var footEl = findSlot(root, 'floorFoot');

    /* ---------- 0. 兜住 AI 复刻最常踩的两类结构坑 ----------
       同一张参考图每次复刻出来的结构都不一样，这两类坑必须在渲染时兜住，
       否则「重新生成一次」就可能整张卡走样：
       1) 标题槽里当背景用的丝带 SVG 常写 z-index:-1，但槽本身不是层叠上下文时，
          它会逃到卡片根的层叠上下文里，被背景层盖住 → 丝带整条消失，只剩白字；
       2) 卡片根 / 外壳层写了 display:flex 却漏了 flex-direction:column →
          语义槽被横着排，正文挤成一条竖排，卡片也被撑出画布。
       这两条只补结构、不改视觉：正常皮里它们本来就是这个状态。 */
    (function hardenStructure() {
      var all = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
      all.forEach(function (el) {
        if (!el || !el.style || !el.children) return;
        for (var i = 0; i < el.children.length; i++) {
          var cz = el.children[i].style && el.children[i].style.zIndex;
          if (cz && /^\s*-\d/.test(String(cz))) { el.style.isolation = 'isolate'; break; }
        }
      });
      all.forEach(function (el) {
        if (!el || !el.style || !el.children) return;
        if (String(el.style.display || '').toLowerCase().indexOf('flex') < 0) return;
        for (var k = 0; k < el.children.length; k++) {
          if (el.children[k].hasAttribute && el.children[k].hasAttribute('data-fslot')) {
            el.style.flexDirection = 'column';
            break;
          }
        }
      });
      /* 3) vector-effect="non-scaling-stroke" 让线宽不跟着 k 缩放：
         同一张皮里横向线和纵向线粗细对不上，框看起来是拼的。
         统一去掉，所有描边一起按 k 缩。 */
      all.forEach(function (el) {
        if (!el || !el.getAttribute) return;
        if (el.getAttribute('vector-effect')) el.removeAttribute('vector-effect');
        var st = el.style;
        if (st && st.vectorEffect) st.vectorEffect = '';
      });
    })();

    /* 4) 卡片左右边距必须一样：
       (a) 皮根写死 width 又带 padding 时，content-box 会把卡片撑得比画布宽，
           左对齐后右边被挤没 —— 统一按 border-box 算，宽度含内边距；
       (b) 皮设计宽比画布窄时，卡片会贴左 —— 左右 margin 都设 auto，始终居中。
       这两条都不改外观，只保证「缩放后左右留白相等」。 */
    if (root && root.style) {
      root.style.boxSizing = 'border-box';
      if (toPx(root.style.width) != null) {
        root.style.marginLeft = 'auto';
        root.style.marginRight = 'auto';
      }
    }

    /* 用户给丝带 / 装饰加的独立缩放（内联 style.scale）不属于版式：量矩形前先摘掉，
       量完立刻还原，否则缩放过的大丝带会把实测宽高带偏，minHeight / 流式 margin 全失真。 */
    var savedScale = [];
    (function suspendScale() {
      var scoped = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
      scoped.forEach(function (el) {
        if (!el || !el.style || !el.style.getPropertyValue) return;
        var sc = el.style.getPropertyValue('scale');
        if (sc && sc !== 'none') {
          savedScale.push([el, sc]);
          el.style.removeProperty('scale');
        }
      });
    })();
    var m = measure(root);
    savedScale.forEach(function (p) {
      try { p[0].style.setProperty('scale', p[1]); } catch (e) { /* noop */ }
    });

    /* ---------- 1. 原样保留皮的结构，不做任何「挑卡片」手术 ----------
       皮本身就是一张卡片（参考图已是透明底纯卡片），这里不挑卡片、不删卡外元素、
       不重锚、不清涂装 —— 这类启发式每张皮结构都不同，改对一张必然撞坏另一张。
       预览与长图必须和编辑器里看到的完全一致。 */

    /* ---------- 2. 正文宿主 + 内容链（宿主与它的全部祖先直到根） ----------
       只有正文链做流式化，标题 / 小标题 / 底栏槽一律不碰：
       它们的定位、尺寸、层级都是设计的一部分（丝带骑线、叠压、绝对定位都原样保留）。 */
    var bodyHost = ensureBodyHost(doc, root, bodySlot, subEl);
    var flow = [];
    function addChain(el) {
      var n = el;
      while (n && n.nodeType === 1 && n !== root.parentElement) {
        if (flow.indexOf(n) < 0) flow.push(n);
        n = n.parentElement;
      }
    }
    if (bodyHost) addChain(bodyHost);

    /* ---------- 3. absolute → relative + margin 等价流式化 ----------
       用实测矩形换算：元素原来的顶边 − 它前面内容的底边 = margin-top，
       差值可为负 —— 标题丝带骑面板顶边、标题与面板叠压都原样保留。 */
    var parents = [];
    flow.forEach(function (el) {
      var p = el.parentElement;
      if (p && parents.indexOf(p) < 0) parents.push(p);
    });

    parents.forEach(function (parent) {
      var pst = parent.style;
      if (!pst) return;
      var pr = rectOf(m, parent);
      var pt = padPx(pst, 'top');
      var pl = padPx(pst, 'left');
      var prr = padPx(pst, 'right');
      var pbl = borderPx(pst, 'left');
      var pbt = borderPx(pst, 'top');
      var pbr = borderPx(pst, 'right');
      var contentTop = pr ? pr.t + pbt + pt : pt;
      var contentLeft = pr ? pr.l + pbl + pl : pl;
      var contentW = pr ? pr.w - pl - prr - pbl - pbr : null;
      var cursor = contentTop;
      var kids = parent.children;

      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (!el || el.nodeType !== 1) continue;
        var tag = String(el.tagName || '').toUpperCase();
        if (tag === 'SVG' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK') continue;
        var st = el.style;
        if (!st) continue;
        var er = rectOf(m, el);
        var isFlow = flow.indexOf(el) >= 0;
        var pos = st.position || '';
        var abs = (pos === 'absolute' || pos === 'fixed');

        if (isFlow && abs) {
          var top = er ? er.t : cursor;
          st.marginTop = (top - cursor) + 'px';
          if (er) st.marginLeft = (er.l - contentLeft) + 'px';
          st.position = 'relative';
          st.top = 'auto';
          st.left = 'auto';
          st.right = 'auto';
          st.bottom = 'auto';
          st.maxWidth = 'none';
          dropTranslate(st);
          cursor = er ? er.b : cursor;
        } else if (isFlow) {
          /* 非 absolute 的 relative 偏移会「占位后再位移」，和流式语义冲突，
             清掉 top/left，避免二次偏移。 */
          if (pos === 'relative') {
            if (st.top && st.top !== 'auto') st.top = 'auto';
            if (st.left && st.left !== 'auto') st.left = 'auto';
          }
          cursor = er ? er.b + (toPx(st.marginBottom) || 0) : cursor + (toPx(st.height) || 0);
        } else if (!abs) {
          cursor = er ? er.b : cursor + (toPx(st.height) || 0);
        }

        /* 宽度与父内容区几乎一致 → 改 auto，父级变宽后能自适应 */
        if (isFlow && er && contentW != null && Math.abs(er.w - contentW) <= 12) {
          st.width = 'auto';
          st.maxWidth = 'none';
        }
      }
    });

    /* ---------- 4. 高度全部交给内容：清掉定高、定底高与 flex 定高 ---------- */
    flow.forEach(function (el) {
      var st = el.style;
      if (!st) return;
      st.height = 'auto';
      st.maxHeight = 'none';
      var isSlot = el.hasAttribute && el.hasAttribute('data-fslot');
      var er = rectOf(m, el);
      if (isSlot && el !== bodySlot && er && er.h > 0) {
        /* 标题 / 小标题 / 底栏槽：保住设计高度（丝带的形状是设计的一部分），
           文字变长时照样能撑高 */
        var curMin = toPx(st.minHeight) || 0;
        if (er.h > curMin) st.minHeight = (Math.round(er.h * 100) / 100) + 'px';
      } else if (!isSlot && el !== bodyHost) {
        /* 结构层（卡片 / 面板 / 包装）不留最小高度，否则删掉组件后底部仍空一大块 */
        st.minHeight = '0';
      }
      var flex = st.flex || '';
      if (/(^|\s)1\s+1\s+0(%|px)?(\s|$)/.test(flex) || st.flexBasis === '0%') {
        st.flex = '0 0 auto';
        st.flexBasis = 'auto';
      }
    });

    /* ---------- 4.5 标题 / 小标题 / 底栏槽：定位与宽度一律不动 ----------
       只把定高换成「最小高度 = 原设计高」：文字短的时候和原图一模一样，
       文字变长时能撑高、不被裁。丝带的骑线位置、叠压关系全部原样保留。 */
    [titleEl, title2El, subEl, footEl].forEach(function (el) {
      if (!el || !el.style || !root.contains(el)) return;
      var st = el.style;
      var er = rectOf(m, el);
      st.height = 'auto';
      st.maxHeight = 'none';
      if (er && er.h > 0) {
        var curMin = toPx(st.minHeight) || 0;
        if (er.h > curMin) st.minHeight = (Math.round(er.h * 100) / 100) + 'px';
      }
    });

    /* ---------- 5. 槽位内容注入 ---------- */
    var hasBody = !!(parts.body && String(parts.body).trim());
    /* 皮里本来就是 display:none 的槽（小标题 / 底栏）：参考图没有这块区域，
       强行显示会把文字甩到卡片外面。内容改并进正文末尾，不丢。 */
    var hiddenExtra = '';
    function skinHidden(el) {
      return !!(el && el.style && el.style.display === 'none');
    }

    function textLayerOf(el) {
      for (var i = 0; i < el.children.length; i++) {
        if (el.children[i].getAttribute('data-skin-text') === '1') return el.children[i];
      }
      return null;
    }
    function stripTextNodes(el, keep) {
      var walker = doc.createTreeWalker(el, 4, null, false);
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(function (n) {
        var p = n.parentElement;
        if (keep && p && (p === keep || keep.contains(p))) return;
        if (n.parentNode) n.parentNode.removeChild(n);
      });
    }
    function hasInFlowChild(el) {
      for (var i = 0; i < el.children.length; i++) {
        var c = el.children[i];
        if (c.getAttribute && c.getAttribute('data-skin-text') === '1') continue;
        var pos = (c.style && c.style.position) || '';
        if (pos !== 'absolute' && pos !== 'fixed') return true;
      }
      return false;
    }
    /* 槽里被清空文字的纯文本容器（<p>示例标题</p> 之类）一并删掉，
       免得留下空段落把丝带撑高；带底色 / 描边 / 图标的装饰元素一律保留 */
    function pruneEmptyTextEls(el) {
      var list = Array.prototype.slice.call(
        el.querySelectorAll('p,span,h1,h2,h3,h4,h5,h6,strong,em,b,i,small,label,li'));
      list.forEach(function (n) {
        if (n.getAttribute('data-skin-text') === '1') return;
        if (n.querySelector('img,svg,canvas,video,iframe,table,picture')) return;
        if (cardScore(n) > 0) return;
        if (String(n.textContent || '').trim()) return;
        if (n.parentNode) n.parentNode.removeChild(n);
      });
    }
    /* 标题 / 小标题 / 底栏槽：装饰子元素（丝带、闪电、图标）一律保留，
       文字灌进槽内一个专用文字层里叠在最上面 —— 绝不再整槽覆盖。 */
    function fillTextSlot(el, html, opt) {
      if (!el) return;
      opt = opt || {};
      var layer = textLayerOf(el);
      if (!layer) {
        /* 槽里的示例字（AI 照抄参考图标题）清掉，装饰结构不动 */
        stripTextNodes(el, null);
        pruneEmptyTextEls(el);
        layer = doc.createElement('div');
        layer.setAttribute('data-skin-text', '1');
        var slotDisp = String((el.style && el.style.display) || '').toLowerCase();
        if (slotDisp.indexOf('flex') >= 0) {
          /* 槽本身是 flex 容器（图标 + 文字并排）：文字层也做 flex 项，
             跟图标并排走槽里的 gap。绝对定位盖上去会把图标压住。 */
          layer.style.cssText = 'position:relative;z-index:2;display:flex;flex-direction:column;' +
            'justify-content:center;flex:0 1 auto;min-width:0;box-sizing:border-box;';
        } else if (hasInFlowChild(el)) {
          /* 槽里有占位的装饰（丝带形状本身在流里）：文字层绝对定位盖在内容区上，
             不打断装饰自己的排版；文字在丝带里垂直居中 */
          var st0 = el.style;
          if (!st0.position || st0.position === 'static') st0.position = 'relative';
          layer.style.cssText = 'position:absolute;z-index:2;display:flex;flex-direction:column;' +
            'justify-content:center;box-sizing:border-box;' +
            'left:' + padPx(st0, 'left') + 'px;right:' + padPx(st0, 'right') + 'px;' +
            'top:' + padPx(st0, 'top') + 'px;bottom:' + padPx(st0, 'bottom') + 'px;';
        } else {
          /* 槽里只有绝对定位的装饰或没有装饰：文字层走流，由文字决定槽的高度 */
          layer.style.cssText = 'position:relative;z-index:2;display:flex;flex-direction:column;' +
            'justify-content:center;width:100%;box-sizing:border-box;';
        }
        el.appendChild(layer);
      }
      layer.innerHTML = html || '';
      /* 文字层里的组件块必须老实待在层里：组件自带的绝对定位 / 偏移会把文字甩到
         卡片外面（丝带里没字、字跑到左上角就是这么来的）。这里直接写死内联。 */
      Array.prototype.forEach.call(layer.children, function (ch) {
        if (!ch || !ch.style) return;
        ch.style.position = 'static';
        ch.style.left = 'auto';
        ch.style.top = 'auto';
        ch.style.right = 'auto';
        ch.style.bottom = 'auto';
        ch.style.width = '100%';
        ch.style.maxWidth = 'none';
        ch.style.margin = '0';
      });
      if (html) {
        /* 皮里这个槽本来就是 display:none（参考图没有小标题 / 底栏这块区域）：
           强行显示会把文字甩到卡片外面。内容并进正文末尾，不丢。 */
        if (opt.optional && skinHidden(el)) {
          /* dropWhenHidden：皮里没有这块区域、而布局层会按灰稿原样渲染（大 / 小标题），
             这里就不能再并进正文末尾，否则标题会跑到卡片底部。 */
          if (!opt.dropWhenHidden) hiddenExtra += html;
          return;
        }
        el.style.visibility = 'visible';
        /* 只在皮把这个槽写成 display:none 时才解封；否则不能动它的 display ——
           把 inline-flex / flex 抹成 block，槽里的图标和文字会从并排变成上下堆叠。 */
        if (el.style.display === 'none') el.style.display = '';
        el.style.opacity = '';
        el.removeAttribute('data-skin-placeholder');
        return;
      }
      /* 第二标题位（floorTitle2）：文稿只有一个大标题时这里留空，
         但皮上自带的右半丝带 / 装饰照常显示 —— 不收起、不占位、不置灰。 */
      if (opt.keepEmpty) return;
      /* 空槽：文字层留空，装饰照旧。可选槽（小标题 / 底栏）直接收起；
         主槽在编辑态用虚线框标出来，导出态彻底隐藏。 */
      el.setAttribute('data-skin-placeholder', '1');
      if (opt.optional) {
        el.style.display = 'none';
        return;
      }
      if (el.style.display === 'none') el.style.display = '';
      el.style.visibility = showPlaceholder ? 'visible' : 'hidden';
    }

    fillTextSlot(titleEl, parts.title || '', { optional: true, dropWhenHidden: true, placeholder: true });
    fillTextSlot(title2El, parts.title2 || '', { optional: true, dropWhenHidden: true, keepEmpty: true });
    fillTextSlot(subEl, parts.sub || '', { optional: true, dropWhenHidden: true });
    fillTextSlot(footEl, parts.foot || '', { optional: true });

    if (bodyHost) {
      var bodyHtml = (parts.body || '') + hiddenExtra;
      if (hasBody || hiddenExtra) {
        bodyHost.innerHTML = bodyHtml;
        bodyHost.style.visibility = 'visible';
        bodyHost.removeAttribute('data-skin-placeholder');
      } else {
        bodyHost.innerHTML = '';
        bodyHost.setAttribute('data-skin-placeholder', '1');
        bodyHost.style.visibility = showPlaceholder ? 'visible' : 'hidden';
        if (showPlaceholder) bodyHost.style.minHeight = '180px';
      }
    }

    /* ---------- 6. 排版规范：标题不溢框、正文不贴边 ---------- */
    normalizeTextSlot(titleEl);
    normalizeTextSlot(title2El);
    normalizeTextSlot(subEl);
    if (footEl) footEl.style.boxSizing = 'border-box';
    if (bodySlot) {
      ensureBodyPadding(bodySlot);
      if (hasBody || hiddenExtra) {
        bodySlot.style.minHeight = '0';
        if (bodyHost !== bodySlot) bodyHost.style.minHeight = '0';
      }
    }
    if (bodyHost && bodyHost !== bodySlot && hasBody) bodyHost.style.padding = '0';

    /* ---------- 7. 用户覆盖（三值里的「你设」） ---------- */
    applyTune(titleEl, tune.floorTitle);
    applyTune(title2El, tune.floorTitle2);
    applyTune(subEl, tune.floorSub);
    applyTune(bodySlot || bodyHost, tune.floorBody);
    applyTune(footEl, tune.floorFoot);
    /* 文字层独立缩放（X / Y 各自独立），与丝带 / 槽容器的缩放互不影响 */
    applyTextScale(titleEl, tune.floorTitle, root);
    applyTextScale(title2El, tune.floorTitle2, root);
    applyTextScale(subEl, tune.floorSub, root);
    applyTextScale(footEl, tune.floorFoot, root);

    /* ---------- 8. 卡片高度随内容：不留底部空白 ---------- */
    if (root && root.style) {
      root.style.height = 'auto';
      root.style.maxHeight = 'none';
      root.style.position = 'relative';
      root.style.marginTop = '0';
      root.style.overflow = 'visible';
      /* 有真实正文时，皮的固定最小高度会让卡片底部留一大块空白，
         正文短就按内容收，正文长自然撑开。 */
      if (hasBody) root.style.minHeight = '0';
    }

    /* ---------- 9. 等比缩放全部 px（皮按设计宽画，楼层可用宽更小） ---------- */
    var k = Number(scale);
    if (isFinite(k) && k > 0 && Math.abs(k - 1) > 0.001) {
      var all = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
      all.forEach(function (el) { if (el && el.style) scaleStylePx(el.style, k); });
    }
    /* 记下这次用的缩放比：预览里直接拖动时要把屏幕位移换算回皮源码的设计坐标 */
    if (root && root.setAttribute) {
      root.setAttribute('data-skin-k', String(isFinite(k) && k > 0 ? k : 1));
    }

    /* ---------- 9.5 骑线溢出量：给预览 / 导出留出卡片上沿之外的空间 ----------
       丝带、顶部标签本来就画在卡片上沿之外（负 top / 负 margin）。舞台容器若只按
       卡片高度算，骑线的上半截就会被裁掉。这里量出溢出的最大高度记在皮上，
       由预览与导出按这个值在顶部补空白。 */
    var bleedTop = 0;
    if (m && m.box && root.getBoundingClientRect) {
      var rootB = root.getBoundingClientRect();
      var probes = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
      probes.forEach(function (el) {
        if (!el || !el.getBoundingClientRect) return;
        var rb2 = el.getBoundingClientRect();
        if (!(rb2.width > 0) || !(rb2.height > 0)) return;
        var d = rb2.top - rootB.top;
        if (d < bleedTop) bleedTop = d;
      });
    }
    /* 上限 160px：防止页面层残留导致留出一大块空白 */
    root.setAttribute('data-skin-bleed', String(
      Math.round(Math.min(160, Math.max(0, -bleedTop)) * 100) / 100
    ));

    root.setAttribute('data-skin-live', '1');
    var outHtml = root.outerHTML;
    if (m && m.box && m.box.parentNode) m.box.parentNode.removeChild(m.box);
    return outHtml;
  }

  /* ---------------- 皮落地前的清洗：卡内不留示例内容 ---------------- */
  /* 复刻最容易犯的错：把参考图里的正文、数字、图表、图标、插画一起画进皮里。
     这里在保存前统一清一遍：
       · 正文槽强制清空 —— 槽内只留底色 / 渐变 / 圆角 / 内边距 / 文字色，
         任何子元素（面板、胶囊、白框、气泡、图标、图表）一律删，嵌套的语义槽除外；
       · 皮里不留任何示例字 —— 所有文字节点一律删（正文、标题、图表标签、SVG 里的字都不留）；
       · 槽外的装饰（SVG 丝带、折角、斜纹、角标、图标）一律保留，
         多出来的东西在预览里双击选中后删掉即可，不在这里误删；
       · 槽位的排版规范（不 nowrap、正文有安全内边距、槽有最小高度）一并写死。 */
  function sanitize(html) {
    if (!html || typeof DOMParser === 'undefined') return html;
    var doc;
    try {
      doc = new DOMParser().parseFromString(String(html), 'text/html');
    } catch (e) { return html; }
    var root = unwrapBodyRoot(doc, pickSkinRoot(doc));
    if (!root) return html;

    function isSlotEl(el) {
      return !!(el && el.getAttribute && SLOT_KEYS.indexOf(el.getAttribute('data-fslot')) >= 0);
    }
    function hasSlotInside(el) {
      return !!(el && el.querySelector && el.querySelector('[data-fslot]'));
    }

    /* 正文槽强制清空：只留外壳属性，子元素全删（嵌套语义槽保留） */
    var bodySlot = findSlot(root, 'floorBody');
    if (bodySlot) {
      Array.prototype.slice.call(bodySlot.childNodes).forEach(function (n) {
        if (n.nodeType !== 1) return;
        if (isSlotEl(n) || hasSlotInside(n)) return;
        bodySlot.removeChild(n);
      });
    }

    /* 皮里不留任何示例字：所有文字节点一律删（文字层里的内容是渲染时灌的，不动） */
    var walker = doc.createTreeWalker(root, 4, null, false);
    var texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    texts.forEach(function (n) {
      var p = n.parentElement;
      if (p && /^(SCRIPT|STYLE)$/i.test(p.tagName)) return;
      if (p && p.closest && p.closest('[data-skin-text]')) return;
      if (n.parentNode) n.parentNode.removeChild(n);
    });

    /* 槽位排版规范 */
    var titleEl = findSlot(root, 'floorTitle');
    var title2El = findSlot(root, 'floorTitle2');
    var subEl = findSlot(root, 'floorSub');
    var bodyEl = findSlot(root, 'floorBody');
    var footEl = findSlot(root, 'floorFoot');
    normalizeTextSlot(titleEl);
    normalizeTextSlot(title2El);
    normalizeTextSlot(subEl);
    if (titleEl && toPx(titleEl.style.minHeight) == null) titleEl.style.minHeight = '56px';
    if (title2El && toPx(title2El.style.minHeight) == null) title2El.style.minHeight = '56px';
    if (subEl && toPx(subEl.style.minHeight) == null) subEl.style.minHeight = '36px';
    if (footEl && toPx(footEl.style.minHeight) == null) footEl.style.minHeight = '36px';
    if (bodyEl) {
      ensureBodyPadding(bodyEl);
      if (toPx(bodyEl.style.minHeight) == null) bodyEl.style.minHeight = '200px';
    }
    /* 根元素不允许定高：卡片高度必须由内容决定 */
    root.style.height = 'auto';
    root.style.maxHeight = 'none';

    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }

  window.PushSkinLive = {
    render: render,
    sanitize: sanitize,
    slotKeys: SLOT_KEYS.slice(),
    /* 按「源码路径」找到皮源码里的元素并改它，改完返回新的源码。
       路径是渲染时打在每个元素上的 data-skin-src（从皮根算起的子元素下标）。 */
    srcPatch: function (html, path, fn) {
      if (!html || typeof DOMParser === 'undefined') return html;
      var parsed;
      try { parsed = new DOMParser().parseFromString(String(html), 'text/html'); }
      catch (e) { return html; }
      var root = unwrapBodyRoot(parsed, pickSkinRoot(parsed));
      if (!root) return html;
      var el = root;
      if (path) {
        var parts = String(path).split('/');
        for (var i = 0; i < parts.length; i++) {
          var idx = parseInt(parts[i], 10);
          var kids = el.children;
          if (!isFinite(idx) || !kids[idx]) return html;
          el = kids[idx];
        }
      }
      try { if (fn(el) === false) return html; } catch (e2) { return html; }
      return root.outerHTML;
    },
    /* 读皮源码里某元素的独立缩放（内联 scale）：预览里选中丝带后回填 X / Y 百分比 */
    srcScale: function (html, path) {
      var out = { x: 1, y: 1 };
      if (!html || typeof DOMParser === 'undefined') return out;
      try {
        var parsed = new DOMParser().parseFromString(String(html), 'text/html');
        var root = unwrapBodyRoot(parsed, pickSkinRoot(parsed));
        if (!root) return out;
        var el = root;
        if (path) {
          var parts = String(path).split('/');
          for (var i = 0; i < parts.length; i++) {
            var idx = parseInt(parts[i], 10);
            var kids = el.children;
            if (!isFinite(idx) || !kids[idx]) return out;
            el = kids[idx];
          }
        }
        if (el && el.style) {
          var sc = parseScaleProp(el.style.getPropertyValue
            ? el.style.getPropertyValue('scale') : el.style.scale);
          out.x = sc.x; out.y = sc.y;
        }
      } catch (e) { /* noop */ }
      return out;
    },
    /* 皮的设计宽：只认根节点的 width。
       以前用正则扫整份 HTML 的第一个 width:NNNpx，常常抓到丝带 / 装饰的宽度，
       导致同一风格的两张皮算出不同缩放比 —— 卡片宽窄不一、左右留白不等。 */
    designWidth: function (html) {
      var w = null;
      try {
        var doc = new DOMParser().parseFromString(String(html), 'text/html');
        var root = unwrapBodyRoot(doc, pickSkinRoot(doc));
        w = toPx(root && root.style ? root.style.width : null);
      } catch (e) { w = null; }
      if (!(w >= 600)) w = 1080;
      return w;
    },
    /* 供风格编辑器统计：最终 HTML 里真实存在的槽位 */
    /* visibleOnly：把皮里显式 display:none 的槽当作「没有这块区域」，
       标题 / 小标题据此回落到灰稿样式渲染，而不是塞进一个看不见的槽。 */
    scanSlots: function (html, visibleOnly) {
      var found = {};
      if (!html || typeof DOMParser === 'undefined') return found;
      try {
        var doc = new DOMParser().parseFromString(String(html), 'text/html');
        Array.prototype.forEach.call(doc.querySelectorAll('[data-fslot]'), function (el) {
          var k = el.getAttribute('data-fslot');
          if (SLOT_KEYS.indexOf(k) < 0) return;
          if (visibleOnly && el.style && el.style.display === 'none') return;
          found[k] = true;
        });
      } catch (e) { /* noop */ }
      return found;
    },
    /* 编辑器读「AI 终稿值」：槽位上的字号 / 颜色 / 内边距 / 对齐 */
    readSlotStyle: function (html, key) {
      var out = {};
      if (!html || typeof DOMParser === 'undefined') return out;
      try {
        var doc = new DOMParser().parseFromString(String(html), 'text/html');
        var el = doc.querySelector('[data-fslot="' + key + '"]');
        if (!el || !el.style) return out;
        var st = el.style;
        var fs = parseFloat(st.fontSize);
        if (isFinite(fs) && fs > 0) out.fs = Math.round(fs);
        if (/^#[0-9a-fA-F]{3,8}$/.test(String(st.color || ''))) out.color = String(st.color);
        if (st.textAlign === 'left' || st.textAlign === 'center' || st.textAlign === 'right') out.align = st.textAlign;
        var pl = parseFloat(st.paddingLeft), pr = parseFloat(st.paddingRight);
        if (isFinite(pl) && isFinite(pr) && Math.abs(pl - pr) < 1) out.padX = Math.round(pl);
        var pt = parseFloat(st.paddingTop), pb = parseFloat(st.paddingBottom);
        if (isFinite(pt) && isFinite(pb) && Math.abs(pt - pb) < 1) out.padY = Math.round(pt);
        var mt = parseFloat(st.marginTop);
        if (isFinite(mt)) out.mt = Math.round(mt);
      } catch (e) { /* noop */ }
      return out;
    }
  };
})();
