/* 推产品 · 导出器：图表转图 → 分片截图（html-to-image 优先）→ 拼接 2160px PNG */
(function () {
  'use strict';

  var R = window.PushRender;
  if (!R) { console.error('[push/exporter] PushRender 未加载'); return; }

  var LOGIC_W = 1080;
  var MAX_SEG = 2400;
  var DEFAULT_OUT = 2160;

  function sleep(ms) {
    return new Promise(function (res) { setTimeout(res, ms); });
  }

  function outScale(outputW) {
    var w = Number(outputW) || DEFAULT_OUT;
    if (w < 540) w = 540;
    if (w > 4320) w = 4320;
    return w / LOGIC_W;
  }

  function safeName(s) {
    /* 兜底名不能写死某个产品：以前是「中证500增强长图」，导致任何没标题的长图
       导出文件名都叫中证500。改成中性名。 */
    return String(s || '未命名长图').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '').slice(0, 60);
  }

  function waitImage(img) {
    if (img.complete && img.naturalWidth) return Promise.resolve();
    return new Promise(function (res) { img.onload = res; img.onerror = res; });
  }

  /* html-to-image 走 SVG foreignObject，SVG 里的 <img> 不允许加载外部资源：
     页面里只要有相对地址的图片 / 背景图，整张 SVG 就会解码失败，
     表现成导出失败或者悄悄换了备用引擎导致版式变形。
     所以导出前把这些资源全部内联成 data URL，导出结束再还原。 */
  function blobToDataUrl(blob) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(String(fr.result || '')); };
      fr.onerror = function () { rej(fr.error || new Error('读取图片失败')); };
      fr.readAsDataURL(blob);
    });
  }

  function absUrl(u) {
    var s = String(u == null ? '' : u).trim();
    if (!s || /^(data:|blob:)/i.test(s)) return s;
    try { return new URL(s, document.baseURI).href; } catch (e) { return s; }
  }

  async function inlineMedia(root) {
    var restore = [];
    var cache = {};

    function toData(url) {
      if (cache[url] !== undefined) return Promise.resolve(cache[url]);
      return fetch(url, { credentials: 'same-origin' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.blob();
        })
        .then(blobToDataUrl)
        .then(function (d) { cache[url] = d; return d; })
        .catch(function () { cache[url] = ''; return ''; });
    }

    var imgs = Array.prototype.slice.call(root.querySelectorAll('img'));
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var raw = img.getAttribute('src');
      if (raw == null) continue;
      var src = raw.trim();
      /* 空 src 会让 <img> 退化成「解析页面地址」，同样会让 SVG 解码失败 */
      if (!src) {
        restore.push({ img: img, src: raw });
        img.removeAttribute('src');
        continue;
      }
      if (/^data:/i.test(src)) continue;
      var data = await toData(absUrl(src));
      if (!data) continue;
      restore.push({ img: img, src: raw, srcset: img.getAttribute('srcset') });
      img.removeAttribute('srcset');
      img.setAttribute('src', data);
      await waitImage(img);
    }

    var list = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
    for (var k = 0; k < list.length; k++) {
      var el = list[k];
      if (!el || el.nodeType !== 1) continue;
      var bg = '';
      try { bg = window.getComputedStyle(el).backgroundImage || ''; } catch (e) { continue; }
      if (!bg || bg === 'none' || bg.indexOf('url(') < 0) continue;

      /* 元素背景里的 data: 图片（三圆卡底部弧形、标题白光等）在 foreignObject
         里不会被渲染，实测整块背景直接消失。这里把「铺满型」的 data: 背景
         实体化成一个绝对定位的 <img> 子元素，截图结束再还原。 */
      var dataBg = /^url\((['"]?)([\s\S]+?)\1\)$/.exec(bg.trim());
      if (dataBg && !/^data:image\//i.test(dataBg[2])) dataBg = null;
      if (dataBg) {
        var bgSize = '';
        try { bgSize = window.getComputedStyle(el).backgroundSize || ''; } catch (e) { bgSize = ''; }
        if (/^100%\s+100%$/.test(bgSize.trim())) {
          var cs = window.getComputedStyle(el);
          var undoPos = null;
          if (cs.position === 'static') { undoPos = el.style.position; el.style.position = 'relative'; }
          var overlay = document.createElement('img');
          overlay.setAttribute('src', dataBg[2]);
          overlay.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;object-fit:fill;pointer-events:none;';
          var view = {
            el: el,
            bg: el.style.backgroundImage,
            overlay: overlay,
            pos: undoPos
          };
          el.style.backgroundImage = 'none';
          el.appendChild(overlay);
          restore.push(view);
          continue;
        }
      }

      var re = /url\((['"]?)([^'")]+)\1\)/g;
      var m;
      var next = bg;
      var hit = false;
      while ((m = re.exec(bg))) {
        var u = String(m[2] || '').trim();
        if (!u || /^(data:|blob:|#)/i.test(u)) continue;
        var d = await toData(absUrl(u));
        if (!d) continue;
        next = next.split(m[0]).join('url("' + d + '")');
        hit = true;
      }
      if (!hit) continue;
      restore.push({ el: el, bg: el.style.backgroundImage });
      el.style.backgroundImage = next;
    }
    return restore;
  }

  function restoreMedia(restore) {
    (restore || []).forEach(function (r) {
      if (r.img) {
        r.img.setAttribute('src', r.src);
        if (r.srcset) r.img.setAttribute('srcset', r.srcset);
      } else if (r.el) {
        r.el.style.backgroundImage = r.bg || '';
        if (r.overlay && r.overlay.parentNode) r.overlay.parentNode.removeChild(r.overlay);
        if (r.pos !== null && r.pos !== undefined) r.el.style.position = r.pos;
      }
    });
  }

  /* 导出引擎选择：html-to-image 走 SVG foreignObject，由浏览器自己渲染，
     能保住 clip-path / mask-image（八边形卡片、梯形吊牌、斜切标题条）；
     html2canvas 不支持 clip-path，仅作兜底 */
  function hasHtmlToImage() {
    return !!(window.htmlToImage && typeof window.htmlToImage.toCanvas === 'function');
  }

  function hasHtml2Canvas() {
    return !!window.html2canvas;
  }

  var fontCssCache = null;

  /* foreignObject 里浏览器不渲染伪元素，::first-line 的双色大标题导出后会整条
     变单色（实测注入 <style> 也无效）。这里在导出前把首行文本包进带内联 color
     的 <span>，导出结束再还原，等价于把伪元素「实体化」。 */
  var FL_SEL = /::?first-line\b/;

  function firstLineTargets(page) {
    var rules = [];
    if (document.styleSheets) {
      Array.prototype.forEach.call(document.styleSheets, function (sheet) {
        var list = null;
        try { list = sheet.cssRules; } catch (e) { return; }
        if (!list) return;
        Array.prototype.forEach.call(list, function (rule) {
          if (!rule.selectorText || !FL_SEL.test(rule.selectorText)) return;
          rules.push({
            base: rule.selectorText.replace(/::?first-line\b/g, ''),
            color: rule.style && rule.style.color
          });
        });
      });
    }
    var out = [];
    rules.forEach(function (r) {
      var els = null;
      try { els = document.querySelectorAll(r.base); } catch (e) { return; }
      Array.prototype.forEach.call(els, function (el) {
        if (page !== el && !page.contains(el)) return;
        if (out.some(function (t) { return t.el === el; })) return;
        var color = '';
        try {
          var pseudo = window.getComputedStyle(el, '::first-line');
          if (pseudo && pseudo.color) color = pseudo.color;
        } catch (e) { /* 旧内核不支持伪元素 computed，退回收到的规则值 */ }
        if (!color) color = r.color;
        var own = window.getComputedStyle(el).color;
        if (!color || !own || color === own) return;
        out.push({ el: el, color: color });
      });
    });
    return out;
  }

  /* 用 Range 逐字取 getClientRects 的 top，首字 top 为基准，第一个 top 明显更大的
     字符即第二行起点，返回首行的 [start, end) 文本范围 */
  function firstLineBoundary(el) {
    var walker = document.createTreeWalker(el, 4, null, false);
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue && n.nodeValue.length) nodes.push(n);
    }
    if (!nodes.length) return null;
    var range = document.createRange();
    var firstTop = null;
    for (var i = 0; i < nodes.length && firstTop === null; i++) {
      var s0 = nodes[i].nodeValue;
      for (var j = 0; j < s0.length; j++) {
        if (/\s/.test(s0[j])) continue;
        range.setStart(nodes[i], j);
        range.setEnd(nodes[i], j + 1);
        var r0 = range.getClientRects();
        for (var q = 0; q < r0.length; q++) {
          if (r0[q].width || r0[q].height) { firstTop = r0[q].top; break; }
        }
        if (firstTop !== null) break;
      }
    }
    if (firstTop === null) return null;
    var startNode = null, startOffset = 0, endNode = null, endOffset = 0;
    for (var k = 0; k < nodes.length; k++) {
      var s = nodes[k].nodeValue;
      for (var m = 0; m < s.length; m++) {
        range.setStart(nodes[k], m);
        range.setEnd(nodes[k], m + 1);
        var rects = range.getClientRects();
        var top = null;
        for (var p = 0; p < rects.length; p++) {
          if (rects[p].width || rects[p].height) { top = rects[p].top; break; }
        }
        if (top === null) continue;
        if (top > firstTop + 2) {
          if (!startNode) return null;
          return { startNode: startNode, startOffset: startOffset, endNode: endNode, endOffset: endOffset };
        }
        if (!startNode) { startNode = nodes[k]; startOffset = m; }
        endNode = nodes[k]; endOffset = m + 1;
      }
    }
    return null;
  }

  function applyFirstLine(page) {
    var done = [];
    firstLineTargets(page).forEach(function (t) {
      var bounds = firstLineBoundary(t.el);
      if (!bounds) return;
      var html = t.el.innerHTML;
      var span = document.createElement('span');
      span.style.color = t.color;
      var range = document.createRange();
      range.setStart(bounds.startNode, bounds.startOffset);
      range.setEnd(bounds.endNode, bounds.endOffset);
      try {
        range.surroundContents(span);
      } catch (e) {
        return;
      }
      done.push({ el: t.el, html: html });
    });
    return done;
  }

  function revertFirstLine(done) {
    (done || []).forEach(function (d) {
      try { d.el.innerHTML = d.html; } catch (e) { /* noop */ }
    });
  }

  /* @font-face 内联一次全导出复用，避免每段重复拉取字体 */
  async function primeFontCss(page) {
    if (!hasHtmlToImage() || fontCssCache !== null) return;
    try {
      fontCssCache = await window.htmlToImage.getFontEmbedCSS(page);
    } catch (e) {
      fontCssCache = '';
    }
  }

  async function shotSegment(node, h, scale) {
    /* 只有完全没加载 html-to-image 时才允许用 html2canvas（它不认 zoom / clip-path，版式会变形） */
    if (!hasHtmlToImage()) {
      if (!hasHtml2Canvas()) throw new Error('缺少导出引擎（html-to-image / html2canvas）');
      return window.html2canvas(node, {
        scale: scale,
        backgroundColor: exportBg(),
        useCORS: true,
        logging: false,
        width: LOGIC_W,
        height: h,
        windowWidth: LOGIC_W,
        windowHeight: h + 240
      });
    }
    var opt = {
      pixelRatio: scale,
      backgroundColor: exportBg(),
      width: LOGIC_W,
      height: h,
      cacheBust: false
    };
    if (fontCssCache !== null) opt.fontEmbedCSS = fontCssCache;
    try {
      return await window.htmlToImage.toCanvas(node, opt);
    } catch (e) {
      var why = (e && (e.message || e.msg)) || '';
      throw new Error('导出渲染失败' + (why ? '：' + why : '') +
        '。请再试一次；若仍失败，通常是图里还有未内嵌的外部图片。');
    }
  }

  /* 把页面内所有 ECharts 画布换成静态图，返回被换掉的容器 */
  function chartsToImages(page, ratio, doc) {
    // 懒加载的图表可能还没进过视口，导出前先全部挂出来
    if (R.mountAllCharts && doc) { try { R.mountAllCharts(page, doc); } catch (e0) { /* noop */ } }
    /* 自由版式（图片复刻产物）里的图表不在 .ps-chart 里，保存下来的 HTML 也没有图表本体
       —— 序列化时引擎容器被摘掉了。导出前必须按 data-chart-* 补画一次，
       否则导出的图上图表位置就是一块白。 */
    if (window.FreeReplica && window.FreeReplica.repaintCharts) {
      try {
        Array.prototype.forEach.call(page.querySelectorAll('.ps-free-in'), function (inner) {
          window.FreeReplica.repaintCharts(inner);
        });
      } catch (e1) { /* 画不出来就保留原样 */ }
    }
    var boxes = Array.prototype.slice.call(page.querySelectorAll('.ps-chart'));
    var shots = [];
    boxes.forEach(function (el) {
      var inst = el.__chart;
      if (!inst) return;
      var url = '';
      try {
        url = inst.getDataURL({ type: 'png', pixelRatio: Math.max(1, Math.min(3, ratio)), backgroundColor: '#FFFFFF' });
      } catch (e) {
        return;
      }
      if (!url) return;
      try { inst.dispose(); } catch (e2) { /* noop */ }
      delete el.__chart;
      el.innerHTML = '';
      var img = document.createElement('img');
      img.className = 'ps-chart-shot';
      img.src = url;
      img.alt = '';
      el.appendChild(img);
      shots.push(img);
    });
    if (R.disposeCharts) { try { R.disposeCharts(page); } catch (e) { /* noop */ } }
    return shots;
  }

  /* 清掉编辑态装饰 */
  function stripEditing(page) {
    var st = {
      cls: page.className,
      floors: [],
      bgs: []
    };
    page.classList.remove('is-edit');
    Array.prototype.forEach.call(page.querySelectorAll('.push-floor'), function (f) {
      if (f.classList.contains('is-edit')) {
        st.floors.push(f);
        f.classList.remove('is-edit');
      }
    });
    /* 底色平时由 .ps-block.has-bg::after 伪元素承载，导出引擎对伪元素的还原不稳定，
       这里把 --ps-bg 落到元素自身 background 上，两条导出链路都能拿到 */
    Array.prototype.forEach.call(page.querySelectorAll('.ps-block.has-bg'), function (n) {
      var bg = String(n.style.getPropertyValue('--ps-bg') || '').trim();
      if (!bg) return;
      st.bgs.push({ el: n, prev: n.style.background });
      n.style.background = bg;
    });
    Array.prototype.forEach.call(page.querySelectorAll('.ps-tools, .ps-float-bar, .ps-drop-line'), function (n) {
      n.style.display = 'none';
    });
    Array.prototype.forEach.call(page.querySelectorAll('.is-sel, .is-dragging'), function (n) {
      n.classList.remove('is-sel');
      n.classList.remove('is-dragging');
    });
    Array.prototype.forEach.call(page.querySelectorAll('.ps-e.ps-editing'), function (n) {
      n.removeAttribute('contenteditable');
      n.classList.remove('ps-editing');
    });
    /* 皮直出：空槽位在编辑器里显示虚线框标位置，导出前隐藏，
       否则成品里会带上虚线框。 */
    st.placeholders = [];
    Array.prototype.forEach.call(page.querySelectorAll('[data-skin-placeholder="1"]'), function (n) {
      st.placeholders.push({ el: n, vis: n.style.visibility, op: n.style.opacity });
      n.style.visibility = 'hidden';
    });
    return st;
  }

  function restoreEditing(page, st) {
    if (!st) return;
    page.className = st.cls;
    (st.floors || []).forEach(function (f) { f.classList.add('is-edit'); });
    (st.bgs || []).forEach(function (o) { o.el.style.background = o.prev; });
    Array.prototype.forEach.call(page.querySelectorAll('.ps-tools, .ps-float-bar, .ps-drop-line'), function (n) {
      n.style.display = '';
    });
    (st.placeholders || []).forEach(function (o) {
      o.el.style.visibility = o.vis || '';
      o.el.style.opacity = o.op || '';
    });
  }

  function rehydrateCharts(page, doc) {
    if (!doc) return;
    Array.prototype.forEach.call(page.querySelectorAll('.ps-chart'), function (el) {
      if (el.querySelector('.ps-chart-shot')) {
        el.innerHTML = '';
        delete el.__chart;
      }
    });
    var list = R.charts();
    for (var i = list.length - 1; i >= 0; i--) {
      var dom = null;
      try { dom = list[i].getDom(); } catch (e) { dom = null; }
      if (!dom || !document.body.contains(dom)) list.splice(i, 1);
    }
    R.mountIn(page, doc);
  }

  /* 导出底色：留存自由搭建支持页面透明（卡片自身仍白底），推产品默认白底 */
  function exportBg() {
    return window.PUSH_EXPORT_TRANSPARENT ? 'transparent' : '#FFFFFF';
  }

  /* 分片：克隆页面到固定裁剪框，避开父级 transform 与阴影 */
  function sliceClone(page, top, h) {
    var clip = document.createElement('div');
    clip.style.cssText = [
      'position:fixed', 'left:0', 'top:0',
      'width:' + LOGIC_W + 'px', 'height:' + h + 'px',
      'overflow:hidden', 'background:' + exportBg(),
      'z-index:2147483646', 'pointer-events:none'
    ].join(';');

    var inner = page.cloneNode(true);
    inner.style.margin = '0';
    inner.style.marginTop = (-top) + 'px';
    inner.style.boxShadow = 'none';
    Array.prototype.forEach.call(inner.querySelectorAll('.push-floor, .ps-block-inner'), function (n) {
      n.style.boxShadow = 'none';
    });

    clip.appendChild(inner);
    document.body.appendChild(clip);
    return clip;
  }

  /* 只导出指定楼层区间：临时把其它楼层隐藏，导出后恢复 */
  function hideFloors(page, floorIds) {
    var hidden = [];
    if (!page || !Array.isArray(floorIds) || !floorIds.length) return hidden;
    Array.prototype.forEach.call(page.querySelectorAll('.push-floor'), function (f) {
      var fid = f.getAttribute('data-floor');
      if (floorIds.indexOf(fid) >= 0) return;
      hidden.push({ el: f, display: f.style.display });
      f.style.display = 'none';
    });
    return hidden;
  }

  function restoreFloors(hidden) {
    (hidden || []).forEach(function (h) { if (h.el) h.el.style.display = h.display || ''; });
  }

  function drawWatermark(ctx, w, h, text) {
    var t = String(text || '').trim();
    if (!t) return;
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = '#1F2329';
    ctx.font = 'bold ' + Math.max(18, Math.round(w / 36)) + 'px "Alibaba PuHuiTi","Microsoft YaHei",sans-serif';
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-Math.PI / 7);
    var stepX = Math.round(w / 2.2);
    var stepY = Math.round(w / 6);
    for (var y = -h; y < h; y += stepY) {
      for (var x = -w; x < w; x += stepX) ctx.fillText(t, x, y);
    }
    ctx.restore();
  }

  /* 主流程：返回 { canvas, blob, width, height } */
  async function exportPNG(opts) {
    opts = opts || {};
    var page = opts.page;
    var doc = opts.doc;
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};
    if (!page) throw new Error('页面未就绪');
    if (!hasHtmlToImage() && !hasHtml2Canvas()) throw new Error('缺少导出引擎（html-to-image / html2canvas）');

    var format = String(opts.format || 'png').toLowerCase();
    if (format === 'jpg') format = 'jpeg';
    if (['png', 'jpeg', 'webp'].indexOf(format) < 0) format = 'png';
    var ext = format === 'jpeg' ? 'jpg' : format;
    var quality = isFinite(Number(opts.quality)) ? Math.max(0.3, Math.min(1, Number(opts.quality))) : 0.94;

    var outputW = opts.outputW || (doc && doc.meta && doc.meta.outputW) || DEFAULT_OUT;
    var scale = outScale(outputW);

    var scaleWrap = page.closest ? page.closest('.push-scale') : null;
    var prevTransform = scaleWrap ? scaleWrap.style.transform : null;
    if (scaleWrap) scaleWrap.style.transform = 'none';

    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

    var hidden = hideFloors(page, opts.floorIds);
    var pageEdit = stripEditing(page);
    var media = null;
    var shots = [];
    var clips = [];
    var flDone = [];

    try {
      onProgress('正在内联图片…', 0);
      media = await inlineMedia(page);

      onProgress('正在冻结图表…', 0);
      shots = chartsToImages(page, scale, doc);
      if (shots.length) await Promise.all(shots.map(waitImage));

      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (e) { /* 字体未就绪不阻塞 */ }
      }
      await primeFontCss(page);
      await sleep(140);

      flDone = applyFirstLine(page);
      if (flDone.length) console.log('[push/exporter] 首行实体化 ' + flDone.length + ' 处');

      var H = Math.ceil(page.offsetHeight);
      if (!H || H < 80) throw new Error('页面高度异常：' + H);

      var out = document.createElement('canvas');
      out.width = Math.round(LOGIC_W * scale);
      out.height = Math.round(H * scale);
      var ctx = out.getContext('2d');
      /* 留存自由搭建长图支持导出透明底：页面透明、卡片保留白底。
         开关由宿主页面设置 window.PUSH_EXPORT_TRANSPARENT，不影响推产品默认白底。 */
      if (!(window.PUSH_EXPORT_TRANSPARENT || opts.transparent)) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, out.width, out.height);
      }

      var total = Math.ceil(H / MAX_SEG);
      for (var i = 0; i < total; i++) {
        var top = i * MAX_SEG;
        var h = Math.min(MAX_SEG, H - top);
        onProgress('正在渲染第 ' + (i + 1) + ' / ' + total + ' 段…', Math.round((i / total) * 100));

        var clip = sliceClone(page, top, h);
        clips.push(clip);
        var shot = await shotSegment(clip, h, scale);
        document.body.removeChild(clip);
        clips.splice(clips.indexOf(clip), 1);

        ctx.drawImage(shot, 0, Math.round(top * scale));
        await sleep(0);
      }

      if (opts.watermark) drawWatermark(ctx, out.width, out.height, opts.watermark);

      onProgress('正在生成 ' + ext.toUpperCase() + '…', 100);
      var mime = 'image/' + format;
      var blob = await new Promise(function (res) { out.toBlob(res, mime, quality); });
      if (!blob) throw new Error('浏览器不支持导出 ' + ext.toUpperCase());
      return {
        canvas: out,
        blob: blob,
        format: ext,
        width: out.width,
        height: out.height,
        filename: safeName(opts.filename || (doc && doc.meta && doc.meta.title)) + '.' + ext
      };
    } finally {
      clips.forEach(function (c) { if (c.parentNode) c.parentNode.removeChild(c); });
      revertFirstLine(flDone);
      if (shots.length) rehydrateCharts(page, doc);
      restoreMedia(media);
      if (window.PushEditor && typeof window.PushEditor.render === 'function' && doc) {
        window.PushEditor.render();
      } else {
        restoreEditing(page, pageEdit);
        if (window.PushRender) R.resizeCharts();
      }
      restoreFloors(hidden);
      if (scaleWrap) scaleWrap.style.transform = prevTransform || '';
    }
  }

  /* 按楼层逐张导出「和画布一模一样」的图片，供 Word 里按图嵌入 */
  async function exportFloors(opts) {
    opts = opts || {};
    var page = opts.page;
    var doc = opts.doc;
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};
    if (!page) throw new Error('页面未就绪');
    if (!hasHtmlToImage() && !hasHtml2Canvas()) throw new Error('缺少导出引擎（html-to-image / html2canvas）');

    var scale = outScale(opts.outputW || LOGIC_W);
    var scaleWrap = page.closest ? page.closest('.push-scale') : null;
    var prevTransform = scaleWrap ? scaleWrap.style.transform : null;
    if (scaleWrap) scaleWrap.style.transform = 'none';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

    var pageEdit = stripEditing(page);
    var media = null;
    var charts = [];
    var flDone = [];
    var clips = [];

    try {
      onProgress('正在内联图片…', 0);
      media = await inlineMedia(page);

      onProgress('正在冻结图表…', 0);
      charts = chartsToImages(page, scale, doc);
      if (charts.length) await Promise.all(charts.map(waitImage));

      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (e) { /* 字体未就绪不阻塞 */ }
      }
      await primeFontCss(page);
      await sleep(120);
      flDone = applyFirstLine(page);

      var pageRect = page.getBoundingClientRect();
      var floors = Array.prototype.slice.call(page.querySelectorAll('.push-floor'));
      var result = [];
      for (var i = 0; i < floors.length; i++) {
        var f = floors[i];
        var r = f.getBoundingClientRect();
        var top = Math.max(0, Math.floor(r.top - pageRect.top));
        var h = Math.max(1, Math.ceil(r.bottom - pageRect.top) - top);
        if (h < 4) continue;
        onProgress('正在渲染第 ' + (i + 1) + ' / ' + floors.length + ' 层…', Math.round((i / floors.length) * 100));

        var cv = document.createElement('canvas');
        cv.width = Math.round(LOGIC_W * scale);
        cv.height = Math.round(h * scale);
        var cx = cv.getContext('2d');
        cx.fillStyle = '#FFFFFF';
        cx.fillRect(0, 0, cv.width, cv.height);

        /* 和整图导出走同一套裁剪逻辑，保证逐层图与长图对应位置完全一致 */
        var segTop = 0;
        while (segTop < h) {
          var segH = Math.min(MAX_SEG, h - segTop);
          var clip = sliceClone(page, top + segTop, segH);
          clips.push(clip);
          var shot = await shotSegment(clip, segH, scale);
          document.body.removeChild(clip);
          clips.splice(clips.indexOf(clip), 1);
          cx.drawImage(shot, 0, Math.round(segTop * scale));
          segTop += segH;
          await sleep(0);
        }

        result.push({
          id: f.getAttribute('data-floor') || '',
          data: cv.toDataURL('image/png'),
          w: cv.width,
          h: cv.height
        });
      }
      if (!result.length) throw new Error('这张长图里还没有楼层');
      return result;
    } finally {
      clips.forEach(function (c) { if (c.parentNode) c.parentNode.removeChild(c); });
      revertFirstLine(flDone);
      if (charts.length) rehydrateCharts(page, doc);
      restoreMedia(media);
      if (window.PushEditor && typeof window.PushEditor.render === 'function' && doc) {
        window.PushEditor.render();
      } else {
        restoreEditing(page, pageEdit);
        if (window.PushRender) R.resizeCharts();
      }
      if (scaleWrap) scaleWrap.style.transform = prevTransform || '';
    }
  }

  /* 量出每个目标组件的真实边界：组件自身 + 所有可见子元素的并集。
     只按「单个组件」量，绝不能退化成整页，否则 Word 里就会出现一张
     把标题、正文、数据来源全包进去的大图。 */
  function measureCloneBounds(page, targets) {
    var out = {};
    if (!page || !targets) return out;
    var pr = page.getBoundingClientRect();
    targets.forEach(function (t) {
      var el = page.querySelector(t.sel);
      if (!el) return;
      var top = Infinity;
      var bottom = -Infinity;
      var list = [el].concat(Array.prototype.slice.call(el.querySelectorAll('*')));
      list.forEach(function (n) {
        if (!n || n.nodeType !== 1) return;
        var cs = null;
        try { cs = window.getComputedStyle(n); } catch (e) { cs = null; }
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return;
        var r = n.getBoundingClientRect();
        if (!r || (!r.width && !r.height)) return;
        if (r.top < top) top = r.top;
        if (r.bottom > bottom) bottom = r.bottom;
      });
      if (!isFinite(top) || !isFinite(bottom)) {
        var own = el.getBoundingClientRect();
        top = own.top;
        bottom = own.bottom;
      }
      /* 贴齐页面上下边界，避免负偏移裁出白边 */
      out[t.key] = {
        top: Math.max(0, top - pr.top),
        bottom: Math.min(pr.height, bottom - pr.top)
      };
    });
    return out;
  }

  /* 只把指定的「非文本组件」（图表 / 图片）逐块渲染成图，供 Word 里按楼层顺序穿插嵌入。
     文字组件不在这里截图，Word 里输出的是真实文字。 */
  async function exportBlocks(opts) {
    opts = opts || {};
    var page = opts.page;
    var doc = opts.doc;
    var ids = Array.isArray(opts.ids) ? opts.ids : [];
    var floorIds = Array.isArray(opts.floorIds) ? opts.floorIds : [];
    var targets = [];
    floorIds.forEach(function (fid) { targets.push({ key: fid, sel: '[data-floor="' + fid + '"]' }); });
    ids.forEach(function (bid) { targets.push({ key: bid, sel: '[data-block="' + bid + '"]' }); });
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};
    if (!page) throw new Error('页面未就绪');
    if (!targets.length) return {};
    if (!hasHtmlToImage() && !hasHtml2Canvas()) throw new Error('缺少导出引擎（html-to-image / html2canvas）');

    var scale = outScale(opts.outputW || LOGIC_W);
    var scaleWrap = page.closest ? page.closest('.push-scale') : null;
    var prevTransform = scaleWrap ? scaleWrap.style.transform : null;
    if (scaleWrap) scaleWrap.style.transform = 'none';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

    var pageEdit = stripEditing(page);
    var media = null;
    var charts = [];
    var flDone = [];
    var clips = [];
    var result = {};

    try {
      onProgress('正在内联图片…', 0);
      media = await inlineMedia(page);

      onProgress('正在冻结图表…', 0);
      charts = chartsToImages(page, scale, doc);
      if (charts.length) await Promise.all(charts.map(waitImage));

      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (e) { /* 字体未就绪不阻塞 */ }
      }
      await primeFontCss(page);
      await sleep(120);
      flDone = applyFirstLine(page);

      var pageRect = page.getBoundingClientRect();
      var bounds = measureCloneBounds(page, targets);
      for (var i = 0; i < targets.length; i += 1) {
        var el = page.querySelector(targets[i].sel);
        if (!el) continue;
        var box = bounds[targets[i].key];
        if (!box) {
          var r = el.getBoundingClientRect();
          box = { top: r.top - pageRect.top, bottom: r.bottom - pageRect.top };
        }
        var top = Math.max(0, Math.floor(box.top) - 6);
        var h = Math.max(1, Math.ceil(box.bottom) + 6 - top);
        onProgress('正在渲染图表 / 图片 ' + (i + 1) + ' / ' + targets.length + '…', Math.round((i / targets.length) * 100));

        var cv = document.createElement('canvas');
        cv.width = Math.round(LOGIC_W * scale);
        cv.height = Math.round(h * scale);
        var cx = cv.getContext('2d');
        cx.fillStyle = '#FFFFFF';
        cx.fillRect(0, 0, cv.width, cv.height);

        var segTop = 0;
        while (segTop < h) {
          var segH = Math.min(MAX_SEG, h - segTop);
          var clip = sliceClone(page, top + segTop, segH);
          clips.push(clip);
          var shot = await shotSegment(clip, segH, scale);
          document.body.removeChild(clip);
          clips.splice(clips.indexOf(clip), 1);
          cx.drawImage(shot, 0, Math.round(segTop * scale));
          segTop += segH;
          await sleep(0);
        }

        result[targets[i].key] = { data: cv.toDataURL('image/png'), w: cv.width, h: cv.height };
      }
      return result;
    } finally {
      clips.forEach(function (c) { if (c.parentNode) c.parentNode.removeChild(c); });
      revertFirstLine(flDone);
      if (charts.length) rehydrateCharts(page, doc);
      restoreMedia(media);
      if (window.PushEditor && typeof window.PushEditor.render === 'function' && doc) {
        window.PushEditor.render();
      } else {
        restoreEditing(page, pageEdit);
        if (window.PushRender) R.resizeCharts();
      }
      if (scaleWrap) scaleWrap.style.transform = prevTransform || '';
    }
  }

  function saveBlob(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 3000);
  }

  /* 克隆节点不会带上 canvas 的位图，图表会变空白：把原画布的像素逐张拷过去 */
  function cloneCanvasBits(srcRoot, dstRoot) {
    var srcs = srcRoot.querySelectorAll('canvas');
    var dsts = dstRoot.querySelectorAll('canvas');
    var n = Math.min(srcs.length, dsts.length);
    for (var i = 0; i < n; i += 1) {
      var a = srcs[i];
      var b = dsts[i];
      if (!a || !b || !a.width || !a.height) continue;
      try {
        if (b.width !== a.width) b.width = a.width;
        if (b.height !== a.height) b.height = a.height;
        var ctx = b.getContext('2d');
        if (ctx) ctx.drawImage(a, 0, 0);
      } catch (e) { /* 个别画布跨域时跳过，不影响其余内容 */ }
    }
  }

  /* 判断截出来的是不是一张白纸：抽样缩小后看非白像素占比。
     读不到像素（跨域污染）时按「有内容」处理，不做无谓的重试。 */
  function canvasIsBlank(cv) {
    if (!cv || !cv.width || !cv.height) return true;
    try {
      var c = document.createElement('canvas');
      c.width = Math.min(cv.width, 240);
      c.height = Math.min(cv.height, 320);
      var x = c.getContext('2d');
      x.drawImage(cv, 0, 0, c.width, c.height);
      var d = x.getImageData(0, 0, c.width, c.height).data;
      var hit = 0;
      var total = d.length / 4;
      for (var i = 0; i < d.length; i += 4) {
        if (d[i] < 244 || d[i + 1] < 244 || d[i + 2] < 244) {
          hit += 1;
          if (hit > total * 0.004) return false;
        }
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /* 文档列表用的缩略图：只截顶部一段做封面。
     关键：截的是离屏克隆，真实画布一根手指都不碰。
     以前直接在真实画布上把缩放改成 none、摘掉 contenteditable / 选区再截，
     截图期间用户一双击选字就被打断，画布也会跳一下。 */
  async function thumbDataUrl(opts) {
    opts = opts || {};
    var page = opts.page;
    if (!page) return '';

    /* 正在改字 / 正在选字时先不截，避免任何干扰；下一次内容变更会重新排期 */
    var ed = window.PushEditor && window.PushEditor.state;
    if (ed && ed.editEl && ed.editEl.isConnected) return '';
    var ae = document.activeElement;
    if (ae && ae.isContentEditable && page.contains(ae)) return '';
    var sel = window.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed && sel.anchorNode && page.contains(sel.anchorNode)) return '';

    var H = Math.ceil(page.offsetHeight);
    if (!H || H < 40) return '';
    // 只截顶部一段做封面，长图整张截下来会让缩略图变成一两兆
    var captureH = Math.min(H, 1440);
    var ratio = Math.max(0.18, Math.min(0.34, 360 / LOGIC_W));

    var clip = document.createElement('div');
    clip.style.cssText = [
      'position:absolute', 'left:-20000px', 'top:0',
      'width:' + LOGIC_W + 'px', 'height:' + captureH + 'px',
      'overflow:hidden', 'background:#FFFFFF',
      'pointer-events:none', 'z-index:-1'
    ].join(';');

    var inner = page.cloneNode(true);
    inner.style.margin = '0';
    inner.style.boxShadow = 'none';
    /* 补封面时页面是挂在屏幕外渲染的（position:fixed; left:-12000px），
       克隆会把这套定位一起带过来，导致整页仍在视口外，截出来就是一张白纸。
       这里把克隆改回普通文档流，让它待在 clip 里。 */
    inner.style.position = 'static';
    inner.style.left = 'auto';
    inner.style.top = 'auto';
    /* 宿主为了不挡界面会设成透明 / 沉到最底层，克隆必须改回来，否则截出来是空白 */
    inner.style.opacity = '1';
    inner.style.zIndex = 'auto';
    Array.prototype.forEach.call(inner.querySelectorAll('.push-floor, .ps-block-inner'), function (n) {
      n.style.boxShadow = 'none';
    });
    clip.appendChild(inner);
    document.body.appendChild(clip);

    try {
      cloneCanvasBits(page, inner);
      /* 只清理克隆出来的这份：隐藏工具条、去掉选中态和编辑态 */
      stripEditing(inner);
      await inlineMedia(inner);
      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (e) { /* 忽略 */ }
      }
      var canvas = null;
      /* 画布里有图表（echarts 的 canvas）时优先用 html2canvas：
         html-to-image 走 foreignObject，序列化出来的 <canvas> 是空白的，
         封面上的图表就会凭空消失、只剩一块白。 */
      var hasChartCanvas = !!inner.querySelector('canvas');
      if (hasChartCanvas && hasHtml2Canvas()) {
        try {
          canvas = await window.html2canvas(clip, {
            backgroundColor: '#FFFFFF',
            width: LOGIC_W,
            height: captureH,
            windowWidth: LOGIC_W,
            scale: ratio,
            logging: false,
          });
        } catch (e) { canvas = null; }
      }
      if (!canvas && hasHtmlToImage()) {
        canvas = await window.htmlToImage.toCanvas(clip, {
          width: LOGIC_W,
          height: captureH,
          pixelRatio: ratio,
          backgroundColor: '#FFFFFF',
          skipFonts: false,
        });
      }
      /* html-to-image 偶尔会吐一张纯白（foreignObject 里样式没内联好），
         直接存下来就是「卡片一片白」。这里当场验一下，白就换 html2canvas 重来一次。 */
      if (canvasIsBlank(canvas) && hasHtml2Canvas()) {
        try {
          var retry = await window.html2canvas(clip, {
            backgroundColor: '#FFFFFF',
            width: LOGIC_W,
            height: captureH,
            windowWidth: LOGIC_W,
            scale: ratio,
            logging: false,
          });
          if (retry && !canvasIsBlank(retry)) canvas = retry;
        } catch (e) { /* 重试失败就用原来的 */ }
      }
      if (!canvas && hasHtml2Canvas()) {
        canvas = await window.html2canvas(clip, {
          backgroundColor: '#FFFFFF',
          width: LOGIC_W,
          height: captureH,
          windowWidth: LOGIC_W,
          scale: ratio,
          logging: false,
        });
      }
      return canvas ? canvas.toDataURL('image/png') : '';
    } catch (e) {
      return '';
    } finally {
      if (clip.parentNode) clip.parentNode.removeChild(clip);
    }
  }

  function bytesFromBase64(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function utf8(s) {
    var bin = unescape(encodeURIComponent(s));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function concatBytes(list) {
    var total = 0;
    list.forEach(function (a) { total += a.length; });
    var out = new Uint8Array(total);
    var at = 0;
    list.forEach(function (a) { out.set(a, at); at += a.length; });
    return out;
  }

  // 单页 PDF：把整张长图作为 JPEG 嵌进去，归档/打印都够用，不额外引依赖
  function buildPdfFromJpeg(jpeg, w, h) {
    var pageW = 595.28;
    var pageH = pageW * h / w;
    if (pageH > 14000) {
      var k = 14000 / pageH;
      pageH *= k;
      pageW *= k;
    }
    var content = 'q ' + pageW.toFixed(2) + ' 0 0 ' + pageH.toFixed(2) + ' 0 0 cm /Im0 Do Q';
    var objs = [];
    objs[1] = utf8('<</Type/Catalog/Pages 2 0 R>>');
    objs[2] = utf8('<</Type/Pages/Kids[3 0 R]/Count 1>>');
    objs[3] = utf8('<</Type/Page/Parent 2 0 R/MediaBox[0 0 ' + pageW.toFixed(2) + ' ' + pageH.toFixed(2) + ']/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R>>');
    objs[4] = concatBytes([
      utf8('<</Type/XObject/Subtype/Image/Width ' + w + '/Height ' + h + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ' + jpeg.length + '>>\nstream\n'),
      jpeg,
      utf8('\nendstream')
    ]);
    objs[5] = utf8('<</Length ' + content.length + '>>\nstream\n' + content + '\nendstream');

    var header = utf8('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    var parts = [header];
    var offsets = [0];
    var pos = header.length;
    for (var i = 1; i <= 5; i++) {
      var chunk = concatBytes([utf8(i + ' 0 obj\n'), objs[i], utf8('\nendobj\n')]);
      offsets[i] = pos;
      parts.push(chunk);
      pos += chunk.length;
    }
    var xrefPos = pos;
    var xref = 'xref\n0 6\n0000000000 65535 f \n';
    for (var j = 1; j <= 5; j++) {
      xref += ('0000000000' + offsets[j]).slice(-10) + ' 00000 n \n';
    }
    parts.push(utf8(xref));
    parts.push(utf8('trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n' + xrefPos + '\n%%EOF'));
    return new Blob(parts, { type: 'application/pdf' });
  }

  async function exportPDF(opts) {
    var r = await exportPNG(Object.assign({}, opts, { format: 'jpeg', quality: 0.92 }));
    var dataUrl = r.canvas.toDataURL('image/jpeg', 0.92);
    var jpeg = bytesFromBase64(dataUrl.split(',')[1] || '');
    var blob = buildPdfFromJpeg(jpeg, r.width, r.height);
    var base = safeName((opts && opts.filename) || (opts && opts.doc && opts.doc.meta && opts.doc.meta.title));
    return { blob: blob, filename: base + '.pdf', width: r.width, height: r.height, format: 'pdf' };
  }

  async function downloadPNG(opts) {
    var r = await exportPNG(opts);
    saveBlob(r.blob, r.filename);
    return r;
  }

  async function downloadPDF(opts) {
    var r = await exportPDF(opts);
    saveBlob(r.blob, r.filename);
    return r;
  }

  window.PushExport = {
    LOGIC_W: LOGIC_W,
    MAX_SEG: MAX_SEG,
    outScale: outScale,
    exportPNG: exportPNG,
    exportFloors: exportFloors,
    exportBlocks: exportBlocks,
    exportPDF: exportPDF,
    downloadPNG: downloadPNG,
    downloadPDF: downloadPDF,
    thumbDataUrl: thumbDataUrl,
    saveBlob: saveBlob
  };
})();
