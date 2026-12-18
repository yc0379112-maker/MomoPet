/* 留存底稿「底图」渲染器
   自动选取 近况分析 / 后市展望 / 看好理由 等文段（排除主标题、简要说明、页面四角文案、行动卡、风险提示等固定区段），
   按 750px 暖白卡片版式排稿，顶部固定绘制当前产品的矢量图素材，再用 html2canvas 导出 702px 宽的 PNG。
   暴露 window.BaseImage.selectSections / generate / generateAndSave，便于后续「自动操作」在留存流程开始时直接调用。 */
(function () {
  'use strict';
  var PAGE_W = 750;
  var OUT_W = 702; // 留存底图固定宽度（唯一允许值）
  var FONT = "'Alibaba PuHuiTi', 'PingFang SC', 'Microsoft YaHei', sans-serif";
  var EXCLUDE_KEYS = ['title', 'mainTitle', 'summary', 'tags', 'action', 'risk'];
  var EXCLUDE_LABEL = /^(标题|主标题|简要说明|页面四角文案|左侧上方文案|左侧下方文案|右侧上方文案|右侧下方文案|行动卡|风险提示)$/;
  var THEME = { h1: '#15508a', body: '#24282e', sub: '#1d63c7', source: '#8fa1b8', accent: '#2f7fe0', cardBorder: '#cfe0f2' };

  function cleanHeading(text) {
    var s = String(text == null ? '' : text).replace(/^(?:主标题|副标题)[：:]\s*/, '').trim();
    return s.replace(/^(近况分析|后市展望|市场展望|行情展望|近期分析|核心观点)\s*[：:·、\-]?\s*/, '').trim() || s;
  }

  // 自动选取要进「底图」的文段：只排除主标题/简要说明/页面四角文案/行动卡/风险提示等固定版式区段，其余（含泛化通用段）按序全部进入；空段跳过
  function selectSections(draft) {
    var out = [];
    var secs = draft && Array.isArray(draft.sections) ? draft.sections : [];
    secs.forEach(function (sec) {
      if (!sec || typeof sec !== 'object') return;
      var key = String(sec.key || '');
      var label = String(sec.label || '').trim();
      if (EXCLUDE_KEYS.indexOf(key) >= 0) return;
      if (label && EXCLUDE_LABEL.test(label)) return;
      var blocks = Array.isArray(sec.blocks) ? sec.blocks : [];
      var usable = blocks.filter(function (b) {
        return b && ((b.type === 'text' && String(b.text || '').trim()) || (b.type === 'image' && b.image));
      });
      if (!usable.length) return;
      out.push({ key: key, label: label, heading: String(sec.heading || label || '').trim(), blocks: usable });
    });
    return out;
  }

  function el(tag, css, text) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function safeRunColor(c) {
    var s = String(c == null ? '' : c).trim();
    if (/^#[0-9A-Fa-f]{6}$/.test(s)) return s;
    if (/^[0-9A-Fa-f]{6}$/.test(s)) return '#' + s;
    return '';
  }

  function sliceRuns(runs, cut) {
    if (!Array.isArray(runs) || !runs.length || !cut) return runs;
    var left = cut;
    var out = [];
    runs.forEach(function (r) {
      var t = String(r && r.text != null ? r.text : '');
      if (left >= t.length) { left -= t.length; return; }
      var nt = left > 0 ? t.slice(left) : t;
      left = 0;
      if (nt) out.push(Object.assign({}, r, { text: nt }));
    });
    return out;
  }

  // 富文本渲染：保留 Word 的加粗/字体颜色/斜体/下划线/删除线（无 runs 时退化为纯文本）
  function richTextNode(tag, css, text, runs) {
    var n = el(tag, css, null);
    if (!Array.isArray(runs) || !runs.length) {
      n.textContent = String(text == null ? '' : text);
      return n;
    }
    n.setAttribute('data-baseimage-rich', '1');
    runs.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var t = String(r.text == null ? '' : r.text);
      if (!t) return;
      var styles = [];
      var c = safeRunColor(r.color);
      if (c) styles.push('color:' + c);
      if (r.bold) styles.push('font-weight:700');
      if (r.italic) styles.push('font-style:italic');
      if (r.underline || r.strike) {
        var deco = [];
        if (r.underline) deco.push('underline');
        if (r.strike) deco.push('line-through');
        styles.push('text-decoration:' + deco.join(' '));
      }
      var span = document.createElement('span');
      if (styles.length) span.style.cssText = styles.join(';');
      span.textContent = t;
      n.appendChild(span);
    });
    if (!n.childNodes.length) n.textContent = String(text == null ? '' : text);
    return n;
  }
  function blockKind(text) {
    var t = String(text || '').trim();
    if (/^(副标题[：:]|原因来自)/.test(t)) return 'sub';
    if (/^(数据来源|资料来源|注[：:])/.test(t)) return 'source';
    if (/^\d+[）)]/.test(t) && t.length <= 46 && !/[。！？]$/.test(t)) return 'minor';
    return 'para';
  }

  function buildPage(sections, vector) {
    var page = el('div', 'width:' + PAGE_W + 'px;box-sizing:border-box;padding:24px 20px 36px;background:#ffffff;font-family:' + FONT + ';color:' + THEME.body + ';');
    page.setAttribute('data-baseimage-page', '1');
    if (vector && vector.url) {
      var head = el('div', 'display:flex;align-items:center;justify-content:flex-start;box-sizing:border-box;width:100%;padding:2px 6px 16px;');
      var logo = document.createElement('img');
      logo.src = vector.url;
      logo.alt = '';
      logo.style.cssText = 'display:block;height:56px;width:auto;max-width:240px;object-fit:contain;';
      logo.setAttribute('data-baseimage-vector', '1');
      head.appendChild(logo);
      page.appendChild(head);
    }
    sections.forEach(function (sec) {
      var card = el('div', 'box-sizing:border-box;width:100%;background:#ffffff;border:1px solid ' + THEME.cardBorder + ';border-radius:22px;box-shadow:0 6px 22px rgba(28,79,151,.07);padding:28px 30px 30px;margin:0 0 34px 0;');
      card.appendChild(el('div', 'font-size:32px;font-weight:800;line-height:1.3;color:' + THEME.h1 + ';text-align:center;word-break:break-word;', cleanHeading(sec.heading || sec.label)));
      card.appendChild(el('div', 'width:46px;height:5px;border-radius:3px;background:linear-gradient(90deg,#2f7fe0,#9ccbf3);margin:10px auto 22px;'));
      (sec.blocks || []).forEach(function (b) {
        if (b.type === 'image') {
          var img = document.createElement('img');
          img.src = '/api/chiying/image/' + encodeURIComponent(String(b.image));
          img.alt = '';
          img.style.cssText = 'display:block;width:100%;height:auto;border-radius:12px;margin:8px 0 16px;';
          img.setAttribute('data-baseimage-img', '1');
          card.appendChild(img);
          return;
        }
        var text = String(b.text || '').trim();
        if (!text) return;
        var kind = blockKind(text);
        if (kind === 'sub') {
          var subText = text.replace(/^副标题[：:]\s*/, '');
          var cutPrefix = text.length - subText.length;
          var subRuns = cutPrefix > 0 ? sliceRuns(b.runs, cutPrefix) : b.runs;
          var wrap = el('div', 'position:relative;padding-left:20px;margin:10px 0 14px;');
          wrap.appendChild(el('span', 'position:absolute;left:0;top:5px;bottom:5px;width:6px;border-radius:3px;background:' + THEME.accent + ';'));
          wrap.appendChild(richTextNode('div', 'font-size:28px;font-weight:700;line-height:1.36;color:' + THEME.sub + ';word-break:break-word;', subText, subRuns));
          card.appendChild(wrap);
        } else if (kind === 'source') {
          card.appendChild(richTextNode('div', 'font-size:15px;line-height:1.75;color:' + THEME.source + ';margin:8px 0 14px;white-space:pre-wrap;word-break:break-word;', text, b.runs));
        } else if (kind === 'minor') {
          card.appendChild(richTextNode('div', 'font-size:27px;font-weight:700;line-height:1.55;color:' + THEME.body + ';margin:8px 0 8px;white-space:pre-wrap;word-break:break-word;', text, b.runs));
        } else {
          card.appendChild(richTextNode('div', 'font-size:28px;line-height:1.8;color:' + THEME.body + ';margin:0 0 12px 0;text-align:justify;white-space:pre-wrap;word-break:break-word;', text, b.runs));
        }
      });
      page.appendChild(card);
    });
    return page;
  }

  function waitFonts() {
    if (document.fonts && document.fonts.ready) return document.fonts.ready.catch(function () {});
    return Promise.resolve();
  }

  // 先把图片取成 data URL 再交给 html2canvas：html2canvas 会克隆 DOM 到隐藏 iframe，
  // 克隆文档里的相对地址图片可能二次请求失败/未解码，导致画布上留出空白占位。
  // 转成 data URL 后图片已在内存中，克隆时同步可用；失败的图片直接隐藏，不留空洞。
  function fetchAsDataUrl(src, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (e) {} reject(new Error('timeout')); }, timeoutMs || 20000);
      var cleanup = function () { clearTimeout(timer); };
      fetch(src, { credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined })
        .then(function (resp) {
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          return resp.blob();
        })
        .then(function (blob) {
          if (!blob || !blob.size) throw new Error('空图片');
          return new Promise(function (res, rej) {
            var rd = new FileReader();
            rd.onload = function () { res(String(rd.result || '')); };
            rd.onerror = function () { rej(new Error('读取图片失败')); };
            rd.readAsDataURL(blob);
          });
        })
        .then(function (dataUrl) { cleanup(); resolve(dataUrl); })
        .catch(function (err) { cleanup(); reject(err); });
    });
  }

  function decodeImage(src) {
    return new Promise(function (resolve) {
      var probe = new Image();
      var done = false;
      var finish = function (ok) { if (done) return; done = true; resolve(ok); };
      probe.onload = function () { finish(probe.naturalWidth > 0); };
      probe.onerror = function () { finish(false); };
      probe.src = src;
      setTimeout(function () { finish(probe.complete && probe.naturalWidth > 0); }, 15000);
    });
  }

  function waitImages(root, timeoutMs) {
    var imgs = Array.prototype.slice.call(root.querySelectorAll('img'));
    if (!imgs.length) return Promise.resolve();
    return Promise.all(imgs.map(function (img) {
      var src = img.getAttribute('src') || '';
      if (!src || /^data:/i.test(src)) {
        return decodeImage(src).then(function (ok) { return ok; });
      }
      return fetchAsDataUrl(src, timeoutMs).then(function (dataUrl) {
        return decodeImage(dataUrl).then(function (ok) {
          if (!ok) return false;
          img.src = dataUrl;
          return true;
        });
      }).catch(function () { return false; });
    })).then(function (list) {
      imgs.forEach(function (img, i) {
        if (!list[i]) { try { img.style.display = 'none'; } catch (e) {} }
      });
      // 确认最终写入的图片已解码完成，并等一帧让布局稳定
      return Promise.all(imgs.filter(function (img) { return img.style.display !== 'none' && img.src; }).map(function (img) {
        if (typeof img.decode === 'function') return img.decode().catch(function () {});
        return Promise.resolve();
      }));
    });
  }

  async function generate(draft, opts) {
    opts = opts || {};
    if (!window.html2canvas) throw new Error('页面未加载 html2canvas，无法渲染底图');
    var sections = selectSections(draft);
    if (!sections.length) throw new Error('这份底稿里没有可渲染成底图的文段（近况分析、后市展望、看好理由等）');
    var outW = OUT_W; // 固定 702px，不受调用参数影响
    var vector = null;
    try {
      var vr = await fetch('/api/chiying/vector/resolve?draftId=' + encodeURIComponent(draft.id), { credentials: 'same-origin', cache: 'no-store' });
      if (vr.ok) {
        var vj = await vr.json();
        if (vj && vj.ok && vj.vector && vj.vector.url) {
          vector = { url: vj.vector.url, key: vj.vector.key || '', fileName: vj.vector.fileName || '', productName: vj.vector.productName || '' };
        }
      }
    } catch (e) { vector = null; }
    var host = document.createElement('div');
    host.id = 'baseImageRenderHost';
    host.style.cssText = 'position:fixed;left:0;top:0;z-index:-2147483000;pointer-events:none;background:#ffffff;';
    var page = buildPage(sections, vector);
    host.appendChild(page);
    document.body.appendChild(host);
    try {
      await waitFonts();
      await waitImages(page, 20000);
      await new Promise(function (resolve) { requestAnimationFrame(function () { requestAnimationFrame(resolve); }); });
      var H = Math.max(200, Math.ceil(page.getBoundingClientRect().height));
      var canvas = await window.html2canvas(page, {
        scale: outW / PAGE_W,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
        width: PAGE_W,
        height: H,
        windowWidth: PAGE_W,
        scrollX: 0,
        scrollY: 0
      });
      var dataUrl = canvas.toDataURL('image/png');
      return {
        dataUrl: dataUrl,
        width: canvas.width,
        height: canvas.height,
        outW: outW,
        pageWidth: PAGE_W,
        pageHeight: H,
        vector: vector ? { key: vector.key, fileName: vector.fileName, productName: vector.productName, url: vector.url } : null,
        sections: sections.map(function (s) { return { key: s.key, label: s.label, heading: s.heading }; })
      };
    } finally {
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  }

  async function generateAndSave(draft, opts) {
    var payload = await generate(draft, opts);
    var resp = await fetch('/api/chiying/' + encodeURIComponent(draft.id) + '/baseimage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataBase64: payload.dataUrl, width: payload.width, height: payload.height, outW: 702 })
    });
    var j = null;
    try { j = await resp.json(); } catch (e) { j = null; }
    if (!resp.ok || !j || !j.ok) throw new Error((j && j.error) || ('保存底图失败（HTTP ' + resp.status + '）'));
    return { draft: j.draft, baseImage: j.baseImage, render: { width: payload.width, height: payload.height, outW: payload.outW, pageHeight: payload.pageHeight, vector: payload.vector, sections: payload.sections } };
  }

  window.BaseImage = {
    PAGE_W: PAGE_W,
    OUT_W: OUT_W,
    selectSections: selectSections,
    cleanHeading: cleanHeading,
    generate: generate,
    generateAndSave: generateAndSave
  };
})();
