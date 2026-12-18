/* 长图套用 v2 · 内容来自当前长图，视觉来自参考风格图。

   三条路径：
   1) editable：逐层「结构分析 → 生成自由版式 → 截图对照 → 自动修正」，产出可编辑 HTML；
   2) shot：把当前长图按真实宽度渲染后逐层高清截图，作为图片块放回，保证 100% 直出；
   3) skin：不调 AI，只套结构化外壳（复用 PushStyleKit.quickSkin）。

   与旧 stylekit 的区别：旧流程把每个图表 / 数据卡单独交给图像模型重画成位图，
   文字和数字容易错，而且风格皮只贡献几个颜色。这里以「整层」为单位，把当前层的
   真实渲染截图、完整内容 JSON、对应参考皮原图一起交给视觉模型，要求保留全部文字数字，
   参考图只提供布局、质感、标题区与装饰。 */
(function () {
  'use strict';
  if (window.PushApply) return;

  var T = window.PushTpl;
  var R = window.PushRender;
  var api = '/api/push';
  var busyEl = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function clone(o) { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return o; } }
  function uid(p) { return (p || 'b') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }
  function toast(msg) {
    if (window.PushEditor && PushEditor.toast) return PushEditor.toast(msg);
    if (window.UI && UI.toast) return UI.toast(msg);
  }
  function post(url, body) {
    return fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status));
        return j;
      });
    });
  }
  function get(url) {
    return fetch(url).then(function (r) { return r.json(); });
  }
  function vision(messages, opt) {
    var A = window.Api || {};
    var fn = A.visionChat || A.chat;
    if (!fn) return Promise.reject(new Error('AI 视觉模型还没配置'));
    return fn.call(A, {
      messages: messages,
      temperature: 0,
      maxTokens: (opt && opt.maxTokens) || 16000,
      signal: opt && opt.signal
    });
  }
  function extractHtml(text) {
    var FR = window.FreeReplica;
    if (FR && FR.extractHtml) {
      var got = FR.extractHtml(String(text || ''));
      if (!got.ok) throw new Error(got.error || 'AI 没有返回完整版式');
      return got.html;
    }
    var s = String(text || '').replace(/```html?/gi, '').replace(/```/g, '');
    var a = s.indexOf('<!DOCTYPE'); if (a < 0) a = s.indexOf('<html');
    var b = s.lastIndexOf('</html>');
    if (a < 0 || b < 0) throw new Error('AI 返回里没有完整 HTML');
    return s.slice(a, b + 7);
  }

  function styleOf(key) {
    return (T && T.styles || []).filter(function (s) { return s.key === key; })[0] || null;
  }
  function skinOf(style, ftype) {
    var rp = style && style.replica;
    var skins = rp && rp.skins;
    if (!skins) return null;
    return skins[ftype] || skins.normal || skins.hot || null;
  }
  function styleImage(style, ftype) {
    var sk = skinOf(style, ftype);
    if (sk && (sk.sourceUrl || sk.refUrl || sk.imageUrl)) return sk.sourceUrl || sk.refUrl || sk.imageUrl;
    /* 兼容旧数据：sourceAsset / sourceId 指向素材库 */
    var id = sk && (sk.sourceAsset || sk.assetId);
    return id ? '/api/assets/file/' + encodeURIComponent(id) : '';
  }

  /* ---------------- 内容提取：只取真实内容，不让模型自由发挥 ---------------- */

  function plainOf(v, out, depth) {
    out = out || [];
    depth = depth || 0;
    if (v == null || depth > 7) return out;
    if (typeof v === 'string' || typeof v === 'number') {
      var s = String(v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
      if (s) out.push(s);
      return out;
    }
    if (typeof v !== 'object') return out;
    if (Array.isArray(v)) {
      v.forEach(function (x) { plainOf(x, out, depth + 1); });
      return out;
    }
    /* 样式 / 绑定 / id 不是要复刻的内容 */
    Object.keys(v).forEach(function (k) {
      if (/^(style|bind|id|key|tpl|span|w|h|x|y|color|bg|font|radius|align|size|lh|fit|ratio|src|url|html|parts|runs|show|cap|editing)$/i.test(k)) return;
      plainOf(v[k], out, depth + 1);
    });
    return out;
  }

  function blockDigest(b) {
    var c = b && b.content || {};
    var comp = T && T.compMap && T.compMap[b.tpl];
    var texts = [];
    Object.keys(c).forEach(function (k) {
      if (/^(html|src|url|style|parts|runs)$/i.test(k)) return;
      var one = [];
      plainOf(c[k], one, 0);
      one.forEach(function (s) { if (texts.indexOf(s) < 0) texts.push(s); });
    });
    /* 自由版式本身已有完整设计：只作为整体参考，不抽里面的字让模型重排，避免重复 */
    if (b.tpl === 'free-html' || b.tpl === 'free-canvas') texts = [];
    return {
      id: b.id,
      tpl: b.tpl,
      name: (comp && comp.name) || b.tpl,
      group: (comp && comp.group) || '',
      span: b.span || 100,
      bind: b.bind && b.bind.source ? { source: b.bind.source, fields: b.bind.fields || {} } : null,
      content: c,
      texts: texts
    };
  }

  function floorDigest(f, i) {
    var type = f && f.type || 'normal';
    return {
      index: i,
      id: f.id,
      type: type,
      tpl: f.tpl,
      badge: f.badge || '',
      heroimg: f.heroimg || '',
      heroFull: !!f.heroFull,
      blocks: (f.blocks || []).map(blockDigest)
    };
  }

  function requiredLines(f) {
    var out = [];
    (f.blocks || []).forEach(function (b) {
      blockDigest(b).texts.forEach(function (s) {
        /* 长段落保留完整句子；数字 / 单位 / 小字也不能漏 */
        if (out.indexOf(s) < 0) out.push(s);
      });
    });
    return out;
  }

  /* ---------------- 离屏真实渲染 / 整层截图 ---------------- */

  function ensureCharts(host, doc) {
    if (!R) return;
    try {
      if (R.mountAllCharts) R.mountAllCharts(host, doc);
      if (R.fitFree) R.fitFree(host);
      /* 套用产出的 free-html 是完整 1080 画布，必须先按层宽缩放，
         否则离屏截图只会截到左上角。 */
      if (R.fitFree) {
        Array.prototype.forEach.call(host.querySelectorAll('.ps-free'), function (box) {
          var inner = box.querySelector('.ps-free-in');
          var w = Number(box.getAttribute('data-fr-w')) || 1080;
          var avail = box.clientWidth || (box.parentElement && box.parentElement.clientWidth) || 992;
          var s = Math.min(1, avail / w);
          if (inner) inner.style.transform = 'scale(' + s + ')';
        });
      }
    } catch (e) {}
  }

  /* 把一篇文档按 1080 宽渲染到屏幕外。editing=false：不显示占位提示和工具条。 */
  function buildStage(doc, opt) {
    opt = opt || {};
    var host = document.createElement('div');
    host.className = 'push-page';
    host.setAttribute('data-fstyle', doc.meta && doc.meta.styleId || 'none');
    if (opt.attr) {
      Object.keys(opt.attr).forEach(function (k) { host.setAttribute(k, opt.attr[k]); });
    }
    host.style.cssText = 'position:fixed;left:-20000px;top:0;z-index:-1;width:1080px;margin:0;padding:40px;' +
      'box-sizing:border-box;background:#FFFFFF;pointer-events:none;';
    var style = styleOf(doc.meta && doc.meta.styleId);
    if (T && T.styleVars && style) host.setAttribute('style', host.getAttribute('style') + ';' + T.styleVars(style));
    (doc.floors || []).forEach(function (f) {
      var wrap = document.createElement('div');
      wrap.setAttribute('data-shot-floor', f.id);
      wrap.innerHTML = R.floorHTML(f, false, style);
      var node = wrap.firstElementChild;
      if (node) host.appendChild(node);
    });
    document.body.appendChild(host);
    ensureCharts(host, doc);
    return host;
  }

  function waitImages(host) {
    var imgs = Array.prototype.slice.call(host.querySelectorAll('img'));
    return Promise.all(imgs.map(function (im) {
      if (im.complete) return Promise.resolve();
      return new Promise(function (resolve) {
        im.onload = im.onerror = function () { resolve(); };
        setTimeout(resolve, 2500);
      });
    })).then(function () {
      if (document.fonts && document.fonts.ready) return document.fonts.ready.catch(function () {});
    });
  }

  async function canvasOf(node, scale) {
    if (!window.html2canvas) throw new Error('截图组件没有加载');
    var cv = await window.html2canvas(node, {
      backgroundColor: null, scale: scale || 1, logging: false,
      useCORS: true, allowTaint: false, width: node.offsetWidth, height: node.offsetHeight,
      windowWidth: 1200
    });
    return cv;
  }

  function dataUrlToBlob(dataUrl) {
    var m = /^data:([^;,]+)?;base64,(.*)$/s.exec(String(dataUrl || ''));
    if (!m) return Promise.reject(new Error('截图格式不正确'));
    var bin = atob(m[2]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return Promise.resolve(new Blob([arr], { type: m[1] || 'image/png' }));
  }

  async function uploadDataUrl(dataUrl, name) {
    var j = await post('/api/assets/upload', {
      dataBase64: dataUrl,
      meta: { name: String(name || '长图套用'), product: '长图套用' }
    });
    var url = j && j.asset && j.asset.url;
    if (!url) throw new Error('图片素材保存失败');
    return { url: url, asset: j.asset };
  }

  /* 整层截图：返回 dataUrl / 宽高 / 上传后的 URL。
     截图前临时去掉编辑态外框；只截当前层，不把楼层间距带进去。 */
  async function shootFloor(doc, floor, opt) {
    opt = opt || {};
    var one = clone(doc);
    one.floors = [clone(floor)];
    var stage = buildStage(one, { attr: { 'data-shot-one': '1' } });
    stage.style.padding = '0';
    stage.style.background = 'transparent';
    var node = stage.querySelector('.push-floor');
    if (!node) { stage.remove(); throw new Error('这一层没有可截取的内容'); }
    node.style.margin = '0';
    try {
      await waitImages(stage);
      /* 等一帧让图表布局稳定 */
      await new Promise(function (r) { requestAnimationFrame(function () { setTimeout(r, 120); }); });
      var scale = opt.scale || 1;
      var cv = await canvasOf(node, scale);
      var dataUrl = cv.toDataURL('image/png');
      var out = { dataUrl: dataUrl, w: cv.width, h: cv.height, logicW: node.offsetWidth, logicH: node.offsetHeight };
      if (opt.upload !== false) {
        var up = await uploadDataUrl(dataUrl, opt.name || ('长图套用·第' + ((opt.index || 0) + 1) + '层'));
        out.url = up.url;
      }
      return out;
    } finally {
      if (stage.parentNode) stage.parentNode.removeChild(stage);
    }
  }

  /* ---------------- 提示词：整层还原 + 内容锁定 ---------------- */

  var TYPE_CN = { hero: '头图', hot: '热点楼层', normal: '普通内容楼层', risk: '风险提示 / 数据来源' };

  function contentPrompt(digest) {
    var clean = clone(digest);
    /* 完整 content 可能很大（图表 rows），但这正是数字不丢的保证；限制在合理体积 */
    var s = JSON.stringify(clean);
    if (s.length > 28000) {
      clean.blocks = clean.blocks.map(function (b) {
        var c = clone(b.content || {});
        Object.keys(c).forEach(function (k) {
          if (Array.isArray(c[k]) && c[k].length > 30) c[k] = c[k].slice(0, 30);
        });
        b.content = c;
        return b;
      });
      s = JSON.stringify(clean);
    }
    return s;
  }

  function analysisPrompt(f, digest, refInfo, refAnalysis) {
    var lines = requiredLines(f);
    return [
      '你是中文金融长图的资深视觉设计师。现在要把【当前长图的一层】套用成参考风格，并保留这一层的全部内容。',
      '楼层类型：' + (TYPE_CN[digest.type] || digest.type) + '。目标画布宽 1080px，高度按内容自适应（不要把内容裁掉）。',
      '第一张图：当前长图这一层的真实截图（内容与布局依据）。第二张图：要套用的参考风格楼层（只学它的视觉语言）。',
      '',
      '请先做结构分析，只输出文字，不要代码、不要 JSON、不要 Markdown 代码块：',
      '一、参考风格拆解：背景 / 卡片层次 / 标题区位置与形状 / 字体层级 / 配色 / 圆角 / 描边 / 阴影 / 装饰 / 图标 / 图表画法。',
      '二、当前内容清单：按阅读顺序列出当前层的标题、正文、数据、图表、图片、来源、风险提示。逐字记录，尤其不能漏数字、单位、日期、口径与小字。',
      '三、套用方案：哪些内容放进参考风格的标题区，哪些进内容面板；如何按参考图重排；哪些复杂图形适合数据图表、SVG 或保留原图。',
      '四、逐块判定：对每一张完整的图（图表 / 流程图 / 图解 / 插画）输出一行：',
      'VERDICT|编号|engine|downgrade|svg|shot|unsupported|简短说明',
      'engine=标准统计图且引擎可画；downgrade=可退化为引擎图型；svg=非统计图形，适合手绘；shot=参考图里这一块无法用 HTML 或引擎可靠复刻，应直接裁参考原图；unsupported=无法判断。',
      '判定单位是「一张完整的图」，不要把图例、坐标轴、标签、装饰拆成多行。通常一层只有 0~3 行。',
      '',
      '【内容铁律】',
      '1) 当前长图里的文字、数字、日期、单位、来源、风险提示必须全部保留，不得改写、不得概括、不得新增产品名或业绩数字。',
      '2) 参考图里的示例文案、示例数字、产品名、代码、免责声明一律不许搬进结果；它只提供视觉风格。',
      '3) 已经绑定 Wind 的数据块，保留其 data-bind 信息或原始数据节点，不能把数字写死成不可更新的图片。',
      '4) 当前层若已有真实照片 / 产品图，必须保留，不要用参考图里的产品或人物替换。',
      '5) 标题层级按参考风格，但不要因为参考图只有一个大标题就丢掉当前层的小标题、来源或风险提示。',
      '',
      '【之前对参考风格完整楼层的结构分析，供你学习画法；其中的示例内容与数字禁止照搬】',
      String(refAnalysis || '（没有保存完整分析，请直接从第二张参考图读取）').slice(0, 12000),
      '',
      '当前层的结构化内容如下（程序读取，优先级高于你对截图的猜测）：',
      contentPrompt(digest),
      '',
      '必须逐字出现的文本清单：',
      lines.length ? lines.map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n') : '（这一层没有文字，以结构化 content 与图片为准）',
      refInfo ? '参考图尺寸：' + refInfo.w + '×' + refInfo.h : ''
    ].join('\n');
  }

  function codePrompt(f, digest, analysis, decisions) {
    var dec = decisions || {};
    var decLines = Object.keys(dec).map(function (no) {
      var v = dec[no];
      var how = v === 'engine' ? '改成数据驱动图表（data-role="chart" + data-chart-*），数据取当前长图'
        : v === 'shot' ? '只留一个 <div data-sr-shot="1" data-shot-no="' + no + '" data-shot-box="x,y,w,h"> 占位；x,y,w,h 是该图在【参考原图】上的归一化位置（0~1，例如 0.08,0.32,0.84,0.36），程序会按这个框裁参考原图贴入。div 的 left/top/width/height 按目标版式另写'
        : v === 'svg' ? '用内联 SVG / HTML 手绘，尽量贴近参考图'
        : '按结构分析选择最保真的方式';
      return '· 图块 ' + no + '：' + how;
    });
    return [
      '根据结构分析，输出这一层套用参考风格后的完整 HTML 文档。只输出 <!DOCTYPE html> 开头、</html> 结尾的代码，不要解释。',
      '',
      '【画布与编辑契约】',
      '1) body 下唯一根节点：<div data-k="canvas" data-role="container" style="position:relative;width:1080px;min-height:…;overflow:hidden;…">。',
      '2) 每个可见元素独立节点，带唯一 data-k 与 data-role（container/shape/text/icon/img/chart/deco）；坐标可用 absolute 像素，也可用正常文档流，但不得使用 % 宽度造成横向溢出。',
      '3) 所有文字必须是真实 HTML 文字或 SVG <text>，不得把文字做进图片或 path。每个文字节点写清 font-size / font-weight / line-height / color；禁止 transform:scaleX 压字。',
      '4) 不允许 <script>、iframe、外链 CSS / 字体 / 图片；SVG 与内联 style 可以。已有图片使用内容 JSON 里的原 src。',
      '5) 一层的高度按真实内容撑开，宁可留白也不能切掉来源、风险提示或图表；根节点高度必须覆盖全部内容。',
      '6) 保留当前内容：下面 JSON 里的 text / rows / series / items 等要逐项出现在对应位置；禁止省略、改写或编造。',
      '',
      '【视觉要求 — 这是「完美套用」的关键】',
      '7) 不要只换底色。参考图的标题区形状、标题字层级、卡片嵌套、留白、分隔线、角标、渐变、阴影、装饰与图表气质都要尽量还原；但这些装饰不能压住正文。',
      '8) 参考图中的示例文字和数字全部替换成当前长图的内容；没有对应内容的装饰性标题不要新增。',
      '9) 热点 / 普通楼层如参考图有明确的标题胶囊或色带，要用真实 DOM / CSS 画出来，标题放在其中；正文放进参考图对应的内容面板。',
      '10) 标准统计图优先数据驱动：data-chart-type 支持 bar/line/area/hbar/pie/doughnut/rose/treemap/funnel/radar/gauge；cats 与 series 取当前内容，不要同时手写图例、坐标标签或数值造成重复。',
      '11) 非统计图解 / 流程 / 时间轴 / 蜂窝 / 插画用 SVG 或 HTML 绘制；无法可靠绘制的复杂参考图按用户选择留 data-sr-shot 占位，不要退化成普通横条或表格。',
      '12) 当前长图里已有的照片、产品图、二维码等，用 <img src="原地址"> 保留；参考图里的产品、Logo、二维码、人物不要复制。',
      '',
      '【用户逐块决定 · 优先级最高】',
      decLines.length ? decLines.join('\n') : '（没有单独指定，按结构分析中最保真的方案）',
      '',
      '当前楼层内容 JSON：',
      contentPrompt(digest),
      '',
      '结构分析：',
      String(analysis || '').slice(0, 14000)
    ].join('\n');
  }

  function fixPrompt(f, digest, analysis, html, note) {
    return [
      '你是严格的视觉校对员。第一张图是【当前长图这一层的内容截图】，第二张图是【目标参考风格】，第三张图是【刚生成结果的真实渲染截图】。',
      '请同时检查两类问题并直接修正 HTML：',
      'A. 内容完整性：当前层的每个标题、正文段落、数字、日期、单位、图例、来源、风险提示是否都在？有没有被改写、重复、编造？数据绑定是否保留？',
      'B. 视觉还原：标题区、卡片层次、配色、圆角、描边、阴影、对齐、间距、装饰是否贴近参考风格？有没有溢出、遮挡、重叠、空白过大、字号失衡、图片变形？',
      '只输出修正后的完整 HTML（<!DOCTYPE html>…</html>），不要解释。必须保留 data-k / data-role / data-chart-* / data-sr-shot 契约与全部真实内容。',
      '已经是 data-chart-* 的节点，分类和数值不许改；只能调整位置、尺寸与外观属性。<img data-asset> 与 data-sr-shot 节点必须原样保留。',
      '若没有任何需要修正的地方，原样输出 HTML。',
      note ? '【用户追加要求，优先满足】' + note : '',
      '',
      '当前内容 JSON（核对依据）：',
      contentPrompt(digest),
      '',
      '上一版 HTML：',
      String(html || '').slice(0, 42000)
    ].join('\n');
  }

  function parseVerdicts(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (ln) {
      var m = /^VERDICT\s*\|\s*([^|]+)\|\s*([a-z]+)\s*\|\s*(.*)$/i.exec(ln.trim().replace(/^[-*·]\s*/, ''));
      if (!m) return;
      var kind = m[2].toLowerCase();
      if (['engine', 'downgrade', 'svg', 'shot', 'unsupported'].indexOf(kind) < 0) return;
      out.push({ no: m[1].trim(), kind: kind, why: m[3].trim() });
    });
    return out;
  }

  /* ---------------- UI：进度 / 选择目标 / 逐块定夺 ---------------- */

  function modal(title, desc) {
    var mask = document.createElement('div');
    mask.className = 'sl-mask psa-mask';
    mask.innerHTML = '<div class="sl-modal psa-modal is-wide">' +
      '<div class="sl-modal-head"><b></b><span></span><button type="button" class="sl-x" aria-label="关闭">×</button></div>' +
      '<div class="sl-modal-body"></div><div class="sl-modal-foot"></div></div>';
    mask.querySelector('.sl-modal-head b').textContent = title;
    mask.querySelector('.sl-modal-head span').textContent = desc || '';
    document.body.appendChild(mask);
    var apiBox = {
      mask: mask, body: mask.querySelector('.sl-modal-body'), foot: mask.querySelector('.sl-modal-foot'),
      close: function () { if (mask.parentNode) mask.parentNode.removeChild(mask); }
    };
    mask.querySelector('.sl-x').onclick = function () { apiBox.close(); if (apiBox.onCancel) apiBox.onCancel(); };
    mask.addEventListener('click', function (e) { if (e.target === mask) { apiBox.close(); if (apiBox.onCancel) apiBox.onCancel(); } });
    return apiBox;
  }

  function busy(title, desc) {
    var d = modal(title, desc || '');
    d.body.innerHTML = '<div class="psa-busy"><i class="psa-spin"></i><div class="psa-msg">准备中…</div>' +
      '<div class="psa-bar"><span></span></div><div class="psa-detail"></div></div>';
    var msg = d.body.querySelector('.psa-msg');
    var detail = d.body.querySelector('.psa-detail');
    var bar = d.body.querySelector('.psa-bar span');
    var stopped = false;
    d.onCancel = function () { stopped = true; };
    return {
      modal: d, stopped: function () { return stopped; },
      set: function (s, pct) { if (msg) msg.textContent = s; if (isFinite(pct) && bar) bar.style.width = Math.max(3, Math.min(96, pct)) + '%'; },
      detail: function (s) { if (detail) detail.textContent = s || ''; },
      close: function () { if (bar) bar.style.width = '100%'; setTimeout(d.close, 120); }
    };
  }

  function chooseDoc(docs, currentId) {
    return new Promise(function (resolve) {
      var d = modal('把风格套到哪篇长图？', '会复制出一篇新长图，原稿不会被覆盖');
      var list = (docs || []).slice();
      if (!list.length) {
        d.body.innerHTML = '<div class="psa-empty">还没有可套用的长图。先新建一篇并排好内容，再回来套风格。</div>';
      } else {
        d.body.innerHTML = '<div class="psa-doc-list">' + list.map(function (x) {
          return '<button type="button" class="psa-doc' + (x.id === currentId ? ' is-current' : '') + '" data-id="' + esc(x.id) + '">' +
            '<b>' + esc(x.name || x.title || '未命名长图') + '</b>' +
            '<span>' + (x.floors || x.floorCount || 0) + ' 层 · ' + esc(x.updatedAt || x.mtime || '') + '</span></button>';
        }).join('') + '</div>';
      }
      var val = null;
      d.body.querySelectorAll('.psa-doc').forEach(function (b) {
        b.onclick = function () {
          d.body.querySelectorAll('.psa-doc').forEach(function (x) { x.classList.remove('is-on'); });
          b.classList.add('is-on'); val = b.getAttribute('data-id'); ok.disabled = false;
        };
      });
      var cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'as-btn as-btn-ghost'; cancel.textContent = '取消';
      cancel.onclick = function () { d.close(); resolve(null); };
      var ok = document.createElement('button');
      ok.type = 'button'; ok.className = 'as-btn as-btn-primary'; ok.textContent = '下一步'; ok.disabled = true;
      ok.onclick = function () { var id = val; d.close(); resolve(id); };
      d.foot.appendChild(cancel); d.foot.appendChild(ok);
      d.onCancel = function () { resolve(null); };
    });
  }

  function chooseMode(style, doc, styles) {
    return new Promise(function (resolve) {
      var list = (styles && styles.length ? styles : (style ? [style] : [])).slice();
      var d = modal('选择套用方式', style ? ('风格：' + (style.name || style.key)) : '先选一个参考风格');
      var stylePick = list.length
        ? '<label class="psa-style-row"><span>参考风格</span><select data-style-key>' +
          list.map(function (s) { return '<option value="' + esc(s.key) + '"' + (style && s.key === style.key ? ' selected' : '') + '>' + esc(s.name || s.key) + '</option>'; }).join('') +
          '</select></label>'
        : '<div class="psa-empty">风格库还是空的，请先去「风格库」复刻一个风格。</div>';
      d.body.innerHTML = stylePick +
        '<div class="psa-modes">' +
          '<button type="button" class="psa-mode is-on" data-mode="editable">' +
            '<b>AI 精装套用 <em>推荐</em></b>' +
            '<span>整层读取你的真实文字、数字和图表，参考风格重新排版；生成后自动对照修正。产出仍可双击改字。</span>' +
            '<small>每层约 1–3 分钟；复杂图可选择「直接裁参考原图」保证效果。</small></button>' +
          '<button type="button" class="psa-mode" data-mode="shot">' +
            '<b>当前稿高清直出</b>' +
            '<span>不调 AI，把你当前长图逐层渲染成高清图块，100% 保留当前内容和排版。</span>' +
            '<small>最快、最稳，但文字和数字变成图片，不能再单独改。适合定稿后交付。</small></button>' +
          '<button type="button" class="psa-mode" data-mode="skin">' +
            '<b>快速套皮</b>' +
            '<span>只换卡片外壳、标题版式与配色，保留现有结构化组件和 Wind 绑定，不调 AI。</span>' +
            '<small>秒出；复杂图表内部仍是原组件样式，不会变成参考图的精美画法。</small></button>' +
        '</div>' +
        '<label class="psa-check"><input type="checkbox" data-auto-fix checked> 精装后自动对照原图修正一轮（推荐）</label>' +
        '<label class="psa-check"><input type="checkbox" data-final-shot> 精装完成后再生成一份「高清定稿版」（图片块，预览与导出最稳）</label>';
      var mode = 'editable';
      d.body.querySelectorAll('.psa-mode').forEach(function (b) {
        b.onclick = function () {
          mode = b.getAttribute('data-mode');
          d.body.querySelectorAll('.psa-mode').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        };
      });
      var cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'as-btn as-btn-ghost'; cancel.textContent = '取消';
      cancel.onclick = function () { d.close(); resolve(null); };
      var ok = document.createElement('button');
      ok.type = 'button'; ok.className = 'as-btn as-btn-primary'; ok.textContent = '开始套用';
      ok.onclick = function () {
        var sel = d.body.querySelector('[data-style-key]');
        var out = {
          mode: mode,
          styleKey: sel ? sel.value : (style && style.key),
          autoFix: !!(d.body.querySelector('[data-auto-fix]') || {}).checked,
          finalShot: !!(d.body.querySelector('[data-final-shot]') || {}).checked
        };
        d.close(); resolve(out);
      };
      d.foot.appendChild(cancel); d.foot.appendChild(ok);
      d.onCancel = function () { resolve(null); };
    });
  }

  function chooseVerdicts(items, floorNo) {
    if (!items || !items.length) return Promise.resolve({});
    return new Promise(function (resolve) {
      var d = modal('第 ' + floorNo + ' 层有 ' + items.length + ' 张图需要定夺',
        '默认「尽量保真」；选「裁参考原图」的部分会直接取参考风格对应区域，最像但不可改');
      var picks = {};
      items.forEach(function (v) { picks[v.no] = v.kind === 'engine' || v.kind === 'downgrade' ? 'engine' : (v.kind === 'shot' || v.kind === 'unsupported' ? 'shot' : 'svg'); });
      d.body.innerHTML = items.map(function (v) {
        return '<div class="psa-vd" data-no="' + esc(v.no) + '"><b>图块 ' + esc(v.no) + '</b>' +
          '<span>' + esc(v.why || v.kind) + '</span><div class="psa-vd-opts">' +
          [['engine', '数据图表（可改数）'], ['svg', '手绘 SVG'], ['shot', '裁参考原图（最保真）']].map(function (p) {
            return '<button type="button" data-pick="' + p[0] + '" class="' + (picks[v.no] === p[0] ? 'is-on' : '') + '">' + p[1] + '</button>';
          }).join('') + '</div></div>';
      }).join('');
      d.body.querySelectorAll('.psa-vd').forEach(function (row) {
        var no = row.getAttribute('data-no');
        row.querySelectorAll('[data-pick]').forEach(function (b) {
          b.onclick = function () {
            picks[no] = b.getAttribute('data-pick');
            row.querySelectorAll('[data-pick]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
          };
        });
      });
      var cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'as-btn as-btn-ghost'; cancel.textContent = '其余按 AI 建议';
      cancel.onclick = function () { d.close(); resolve({}); };
      var ok = document.createElement('button');
      ok.type = 'button'; ok.className = 'as-btn as-btn-primary'; ok.textContent = '按选择生成';
      ok.onclick = function () { d.close(); resolve(picks); };
      d.foot.appendChild(cancel); d.foot.appendChild(ok);
      d.onCancel = function () { resolve(null); };
    });
  }

  /* ---------------- 参考图裁片：用于 shot 决策 ----------------
     参考皮 HTML 是固定 1080×H 的画布，优先从风格保存的原图裁；没有原图时用皮渲染截图。
     这里只按 VERDICT 编号无法知道像素框，因此采用「把整张参考皮作为底图，由模型在后续
     代码里写 data-sr-shot 占位的近似区域」不可靠。保守做法：shot 决策在生成后由模型
     指定 data-shot-ref 区域（x/y/w/h，0~1），再本地裁参考图。 */

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = function () { resolve(im); };
      im.onerror = function () { reject(new Error('参考图读取失败')); };
      im.src = src;
    });
  }

  async function applyReferenceShots(html, refUrl, name) {
    if (!html || !refUrl || typeof DOMParser === 'undefined') return html;
    var doc = new DOMParser().parseFromString(String(html), 'text/html');
    var nodes = Array.prototype.slice.call(doc.querySelectorAll('[data-sr-shot="1"]'));
    if (!nodes.length) return html;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var raw = String(n.getAttribute('data-shot-box') || '').split(',').map(Number);
      var box = raw.length === 4 && raw.every(function (x) { return isFinite(x); })
        ? { x: raw[0], y: raw[1], w: raw[2], h: raw[3] } : null;
      if (!box || box.w <= 0 || box.h <= 0) {
        /* 没有参考框：宁可删掉空占位，也不能在成品里留一个空 div */
        if (n.parentNode) n.parentNode.removeChild(n);
        continue;
      }
      try {
        var url = await cropRef(refUrl, box, name || '套用·参考图块');
        var img = doc.createElement('img');
        Array.prototype.slice.call(n.attributes).forEach(function (a) {
          if (a.name.indexOf('data-') !== 0 || a.name === 'data-k') return;
          if (a.name === 'data-sr-shot' || a.name === 'data-shot-box' || a.name === 'data-shot-no') return;
          img.setAttribute(a.name, a.value);
        });
        img.setAttribute('src', url);
        img.setAttribute('data-role', 'img');
        img.setAttribute('data-ref-shot', '1');
        img.style.cssText = n.style.cssText + ';display:block;object-fit:fill;';
        if (n.parentNode) n.parentNode.replaceChild(img, n);
      } catch (e) {
        if (n.parentNode) n.parentNode.removeChild(n);
      }
    }
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }

  async function cropRef(src, box, name) {
    var im = await loadImage(src);
    var W = im.naturalWidth || im.width, H = im.naturalHeight || im.height;
    var x = Math.max(0, Math.round((box.x || 0) * W));
    var y = Math.max(0, Math.round((box.y || 0) * H));
    var w = Math.min(W - x, Math.round((box.w || 1) * W));
    var h = Math.min(H - y, Math.round((box.h || 1) * H));
    if (w < 4 || h < 4) throw new Error('参考图裁切区域太小');
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(im, x, y, w, h, 0, 0, w, h);
    var url = cv.toDataURL('image/png');
    var up = await uploadDataUrl(url, name || '参考原图裁片');
    return up.url;
  }

  /* ---------------- 主流程 ---------------- */

  function normalizeFloorForFree(f, html, h) {
    var nb = {
      id: uid('b'), tpl: 'free-html', span: 100,
      content: { html: html, w: 1080, h: h || 0 },
      _styled: { mode: 'apply-ai', at: Date.now() }
    };
    return {
      id: f.id || uid('f'), tpl: 'floor-plain', type: f.type || 'normal',
      badge: f.badge || '', blocks: [nb],
      /* 套用前的整层原样留底：Wind 绑定、原始组件、文字都在里面，
         后续「还原本层」不需要依赖外部版本历史。 */
      _applyOriginal: clone(f)
    };
  }

  /* 生成结果先在离屏画布真实挂载，再截图给视觉模型校对。
     只用于分析，不碰当前编辑器里的 ECharts 实例。 */
  async function snapshotHtml(html, w) {
    var FR = window.FreeReplica;
    if (!FR || typeof FR.mount !== 'function') return '';
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + (w || 1080) + 'px;z-index:-1;';
    document.body.appendChild(host);
    var ctl = null;
    try {
      ctl = FR.mount(host, html, { width: w || 1080, maxWidth: w || 1080 });
      if (ctl && ctl.ready && ctl.ready.then) await ctl.ready;
      if (ctl && ctl.paintCharts) { try { ctl.paintCharts(); } catch (e) {} }
      await new Promise(function (r) { setTimeout(r, 260); });
      if (ctl && ctl.snapshotCanvas) {
        var cv = await ctl.snapshotCanvas(900);
        if (cv) return cv.toDataURL('image/jpeg', 0.86);
      }
      return '';
    } catch (e) { return ''; } finally {
      try { if (ctl && ctl.destroy) ctl.destroy(); } catch (e) {}
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  }

  function normText(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '').replace(/[，。；：、“”‘’（）()【】\[\].,;:!！?？%％\-—_/\\|]/g, '');
  }
  function missingRequired(html, f) {
    var text = String(html || '');
    try { text = new DOMParser().parseFromString(text, 'text/html').body.textContent || ''; } catch (e) {}
    var hay = normText(text);
    var miss = [];
    requiredLines(f).forEach(function (line) {
      var n = normText(line);
      if (!n) return;
      /* 很短的数字 / 单位容易被图表数据 JSON 命中；只检查长度≥4 的文本，
         数字清单由额外的数字校验负责，避免误报。 */
      if (n.length < 4) return;
      if (hay.indexOf(n) < 0 && miss.indexOf(line) < 0) miss.push(line);
    });
    return miss;
  }

  async function applyEditable(srcDoc, style, opt) {
    var doc = clone(srcDoc);
    var outFloors = [];
    var total = (doc.floors || []).length;
    var b = busy('AI 精装套用', '逐层读取真实内容并套用「' + (style.name || '') + '」');
    var completed = 0;
    try {
      for (var i = 0; i < total; i++) {
        if (b.stopped()) throw new Error('已终止套用');
        var f = doc.floors[i];
        var type = f.type || 'normal';
        var ref = styleImage(style, type) || styleImage(style, 'normal');
        var refSkin = skinOf(style, type) || skinOf(style, 'normal') || {};
        var refAnalysis = refSkin.fullAnalysis || '';
        var digest = floorDigest(f, i);
        b.set('第 ' + (i + 1) / total + ' 层 · 正在截取当前层并分析参考风格', 4 + (i / total) * 88);
        var shot = await shootFloor(doc, f, { upload: false, scale: 0.85, index: i });
        var refSize = { w: 1080, h: 600 };
        var analysis = await vision([{ role: 'user', content: [
          { type: 'text', text: analysisPrompt(f, digest, refSize, refAnalysis) },
          { type: 'image_url', image_url: { url: shot.dataUrl } }
        ].concat(ref ? [{ type: 'image_url', image_url: { url: ref } }] : []) }], { maxTokens: 7000 });
        var verdicts = parseVerdicts(analysis);
        var decisions = {};
        if (opt.askVerdicts !== false) {
          b.close();
          var picked = await chooseVerdicts(verdicts, i + 1);
          if (picked === null) throw new Error('已在图块定夺处取消');
          decisions = picked;
          b = busy('AI 精装套用', '继续处理第 ' + (i + 1) + ' 层');
        }
        b.set('第 ' + (i + 1) + ' / ' + total + ' 层 · 正在生成可编辑版式', 16 + (i / total) * 88);
        var code = await vision([{ role: 'user', content: [
          { type: 'text', text: codePrompt(f, digest, analysis, decisions) },
          { type: 'image_url', image_url: { url: shot.dataUrl } }
        ].concat(ref ? [{ type: 'image_url', image_url: { url: ref } }] : []) }], { maxTokens: 18000 });
        var html = extractHtml(code);
        var miss0 = missingRequired(html, f);
        if (opt.autoFix !== false) {
          b.set('第 ' + (i + 1) + ' / ' + total + ' 层 · 截图对照并自动修正', 30 + (i / total) * 88);
          var rendered = await snapshotHtml(html, 1080);
          var extra = miss0.length ? '程序核对发现以下原文可能在第一版中丢失，必须逐项补回：\n' +
            miss0.slice(0, 30).map(function (s) { return '· ' + s; }).join('\n') : '';
          var content2 = [
            { type: 'text', text: fixPrompt(f, digest, analysis, html, extra) },
            { type: 'image_url', image_url: { url: shot.dataUrl } }
          ];
          if (ref) content2.push({ type: 'image_url', image_url: { url: ref } });
          if (rendered) content2.push({ type: 'image_url', image_url: { url: rendered } });
          var fixed = await vision([{ role: 'user', content: content2 }], { maxTokens: 18000 });
          try {
            var html2 = extractHtml(fixed);
            /* 修正版若把大段内容改丢，保留内容更完整的那一版，而不是盲目用新的 */
            var miss1 = missingRequired(html2, f);
            if (miss1.length <= miss0.length) html = html2;
          } catch (e) { /* 修正失败保留第一版 */ }
        }
        html = await applyReferenceShots(html, ref, '套用·第' + (i + 1) + '层参考图块');
        var h = Number((/data-role="container"[^>]*style="[^"]*height:\s*(\d+)px/i.exec(html) || [])[1]) || 0;
        outFloors.push(normalizeFloorForFree(f, html, h));
        completed++;
      }
      b.set('正在保存新长图', 96);
      var out = clone(srcDoc);
      out.floors = outFloors;
      out.meta = out.meta || {};
      out.meta.styleId = style.key;
      out.meta.applyMode = 'editable';
      out.meta.updatedAt = new Date().toISOString();
      return out;
    } finally {
      b.close();
    }
  }

  async function applyShot(srcDoc, style, opt) {
    var out = clone(srcDoc);
    var b = busy('当前稿高清直出', '逐层截图并上传，内容与排版保持 100% 一致');
    var floors = [];
    try {
      for (var i = 0; i < srcDoc.floors.length; i++) {
        if (b.stopped()) throw new Error('已终止');
        var f = srcDoc.floors[i];
        b.set('正在高清截取第 ' + (i + 1) + ' / ' + srcDoc.floors.length + ' 层', 6 + i / srcDoc.floors.length * 88);
        var sh = await shootFloor(srcDoc, f, { scale: 2, index: i, name: '长图定稿·第' + (i + 1) + '层' });
        floors.push({
          id: f.id || uid('f'), tpl: 'floor-plain', type: f.type || 'normal', badge: '',
          _applyOriginal: clone(f),
          blocks: [{
            id: uid('b'), tpl: 'image-slot', span: 100,
            content: { src: sh.url, alt: '第' + (i + 1) + '层定稿图', ratio: 'auto', h: 'auto', fit: 'contain', radius: 0, cap: false },
            _styled: { mode: 'shot', at: Date.now() }
          }]
        });
      }
      out.floors = floors;
      out.meta = out.meta || {};
      out.meta.styleId = style && style.key || out.meta.styleId;
      out.meta.applyMode = 'shot';
      return out;
    } finally { b.close(); }
  }

  async function createAndOpen(name, doc) {
    var j = await post(api + '/docs/create', { name: name, doc: doc, by: '本机用户' });
    if (!j || !j.id) throw new Error('新长图保存失败');
    if (window.PUSH && PUSH.openDoc) await PUSH.openDoc(j.id);
    return j;
  }

  async function start(opt) {
    opt = opt || {};
    var styleList = (T && T.styles || []).filter(function (s) { return s && s.key; });
    var style = opt.style || styleOf(opt.styleKey) || (opt.pickStyle ? null : styleList[0]);
    if (!style && !opt.pickStyle) { toast('风格库还是空的，先去复刻一个风格'); return; }
    var current = null;
    try {
      if (window.PUSH && PUSH.isEditing && PUSH.isEditing() && PUSH.getDoc) {
        current = { id: PUSH.getDocId ? PUSH.getDocId() : '', doc: PUSH.getDoc(), name: PUSH.getDocName ? PUSH.getDocName() : '' };
      }
    } catch (e) {}
    var docs = opt.docs;
    if (!docs) {
      var j = await get(api + '/docs');
      docs = (j && j.list) || [];
    }
    var id = opt.docId;
    /* 从编辑器工具栏进来，默认处理当前篇；从风格库进来则先让用户选目标，
       避免把「后台还开着的那篇」误当成用户想套用的对象。 */
    if (!id && opt.preferCurrent && current && current.doc && current.doc.floors && current.doc.floors.length) id = current.id;
    if (!id) id = await chooseDoc(docs, current && current.id);
    if (!id) return;
    var srcDoc;
    if (current && id === current.id && current.doc) srcDoc = clone(current.doc);
    else {
      var dj = await get(api + '/doc?id=' + encodeURIComponent(id));
      if (!dj || !dj.doc) { toast('没读到这篇长图'); return; }
      srcDoc = dj.doc;
    }
    if (!srcDoc || !srcDoc.floors || !srcDoc.floors.length) { toast('这篇长图还没有楼层，先排好内容'); return; }
    var choice = opt.mode ? { mode: opt.mode, styleKey: style && style.key, autoFix: opt.autoFix !== false, finalShot: !!opt.finalShot } : await chooseMode(style, srcDoc, styleList);
    if (!choice) return;
    if (choice.styleKey && (!style || choice.styleKey !== style.key)) style = styleOf(choice.styleKey) || style;
    var docSummary = docs.filter(function (x) { return x.id === id; })[0];
    var baseName = opt.docName || (docSummary && (docSummary.name || docSummary.title)) || (current && current.id === id && current.name) || '长图';
    var out;
    if (choice.mode === 'skin') {
      out = clone(srcDoc);
      if (window.PushStyleKit && PushStyleKit._dbg && PushStyleKit.quickSkin) {
        PushStyleKit.quickSkin(out, style);
      } else {
        out.meta = out.meta || {}; out.meta.styleId = style.key;
      }
      out.meta.applyMode = 'skin';
    } else if (choice.mode === 'shot') {
      out = await applyShot(srcDoc, style, choice);
    } else {
      out = await applyEditable(srcDoc, style, choice);
      if (choice.finalShot) {
        var shotDoc = await applyShot(out, style, choice);
        shotDoc.meta.applyMode = 'editable-shot';
        /* 同时保存可编辑版与定稿版：先开可编辑版，定稿版作为另一篇，避免用户找不到 */
        var editableName = String(baseName + ' · ' + (style.name || '风格') + ' · 可编辑版').slice(0, 60);
        await createAndOpen(editableName, out);
        var finalName = String(baseName + ' · ' + (style.name || '风格') + ' · 高清定稿').slice(0, 60);
        await createAndOpen(finalName, shotDoc);
        toast('已生成可编辑版与高清定稿版');
        return;
      }
    }
    var name = String(baseName + ' · ' + (style.name || '风格') + (choice.mode === 'shot' ? ' · 高清定稿' : '')).slice(0, 60);
    await createAndOpen(name, out);
    toast('套用完成，已另存为新长图');
  }

  /* 供风格库直接调用：不再要求当前恰好打开着文档 */
  function openWithStyle(styleKey, opts) {
    return start(Object.assign({ styleKey: styleKey }, opts || {})).catch(function (e) {
      toast('套用失败：' + ((e && e.message) || e));
    });
  }

  window.PushApply = {
    start: start, openWithStyle: openWithStyle,
    /* 纯函数 / 单测钩子 */
    _dbg: {
      blockDigest: blockDigest, floorDigest: floorDigest, requiredLines: requiredLines,
      analysisPrompt: analysisPrompt, codePrompt: codePrompt, fixPrompt: fixPrompt,
      parseVerdicts: parseVerdicts, normalizeFloorForFree: normalizeFloorForFree,
      contentPrompt: contentPrompt, styleImage: styleImage,
      applyEditable: applyEditable, applyShot: applyShot, shootFloor: shootFloor,
      applyReferenceShots: applyReferenceShots, missingRequired: missingRequired,
      chooseMode: chooseMode, chooseDoc: chooseDoc, start: start
    }
  };
})();
