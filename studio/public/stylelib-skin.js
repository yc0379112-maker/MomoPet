/* 风格复刻 v4：头图 + 两张楼层卡片皮（热点 / 普通）。
   两张皮各自上传「带内容的楼层截图」，AI 只保留卡片外壳（底色 / 圆角 / 描边 /
   阴影 / 角饰 / 徽标），以及楼层大标题 / 楼层小标题两个标题区。
   复刻结果直接在预览里双击皮上元素就地拖动（没有单独的「调形状」模式），
   确认后固化成风格样式。

   复刻链路与组件复刻一致：Api.chat → FreeReplica.extractHtml → mount → toHtml。 */
(function () {
  'use strict';

  var ASSET_API = '/api/assets/upload';

  /* 卡片样式图里只做两样：卡片外壳 + 楼层大标题 / 楼层小标题。
     正文、图片占位、风险提示等是文稿渲染时往里填的内容，不进复刻结果。 */
  /* 卡片样式图：保留完整视觉骨架 + 四个语义槽。
     与旧版最大区别：不再要求「只画外壳 + 两个标题」，而是要求把参考图里的
     渐变、丝带、折角、斜纹、角饰、SVG、反白文字、底部色带全部原样保留，
     只把「会被真实长图内容替换」的正文区域抽成 floorBody 槽。 */
  var SLOTS = [
    { key: 'floorTitle', cn: '楼层大标题1', hint: '楼层主标题所在的位置：丝带、胶囊、顶部色带、骑线大字均可；有左右两个大标题时这里放左边' },
    { key: 'floorTitle2', cn: '大标题2', hint: '闪电 / 分割装饰右侧的第二个大标题位；原图只有一个大标题时留空隐藏' },
    { key: 'floorSub', cn: '楼层小标题', hint: '正文上方的次级标题；原图没有可留空隐藏' },
    { key: 'floorBody', cn: '正文内容区', hint: '承载正文 / 数据卡 / 图表的面板；只保留底色、圆角、内边距与文字颜色，里面不放示例内容' },
    { key: 'floorFoot', cn: '底部注脚栏', hint: '卡片最底部独立的来源 / 风险提示色带；没有就留空隐藏' }
  ];
  var SLOT_KEYS = SLOTS.map(function (s) { return s.key; });
  var SLOT_CN = {};
  SLOTS.forEach(function (s) { SLOT_CN[s.key] = s.cn; });
  function slotCn(key) { return SLOT_CN[key] || key; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'cl-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () {
      t.classList.add('is-out');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 420);
    }, 1900);
  }

  function postJson(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('请求失败 ' + r.status));
        return j;
      });
    });
  }

  function openModal(opt) {
    var mask = document.createElement('div');
    mask.className = 'sl-mask';
    mask.innerHTML =
      '<div class="sl-modal is-wide sks-modal sks-modal-full">' +
        '<div class="sl-modal-head"><b></b><span></span><button class="sl-x" type="button" aria-label="关闭">×</button></div>' +
        '<div class="sl-modal-body"></div>' +
        '<div class="sl-modal-foot"></div>' +
      '</div>';
    mask.querySelector('.sl-modal-head b').textContent = opt.title || '';
    mask.querySelector('.sl-modal-head span').textContent = opt.desc || '';
    var body = mask.querySelector('.sl-modal-body');
    var foot = mask.querySelector('.sl-modal-foot');
    function close() {
      document.removeEventListener('keydown', onKey);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.body.appendChild(mask);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    mask.querySelector('.sl-x').addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    return { body: body, foot: foot, close: close, mask: mask };
  }

  function dataUrlOfFile(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(new Error('读取图片失败')); };
      fr.readAsDataURL(file);
    });
  }

  function imgSize(dataUrl) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () { resolve({ w: im.naturalWidth || 0, h: im.naturalHeight || 0 }); };
      im.onerror = function () { resolve({ w: 0, h: 0 }); };
      im.src = dataUrl;
    });
  }

  /* 显示坐标 → 原图像素坐标，抽成纯函数便于单测 */
  function cropRect(sel, disp, natural) {
    var sx = Math.max(0, Math.round(sel.x * natural.w / disp.w));
    var sy = Math.max(0, Math.round(sel.y * natural.h / disp.h));
    var sw = Math.min(natural.w - sx, Math.round(sel.w * natural.w / disp.w));
    var sh = Math.min(natural.h - sy, Math.round(sel.h * natural.h / disp.h));
    return { x: sx, y: sy, w: Math.max(1, sw), h: Math.max(1, sh) };
  }

  /* 前端裁切器：拖动选区 / 拖四角缩放 / 在空白处重新框选。
     确认后返回裁切好的 dataUrl 与原图像素尺寸；「恢复原图」把原图交回去。 */
  function openCropper(src, cb, orig) {
    var mask = document.createElement('div');
    mask.className = 'sl-mask';
    mask.innerHTML =
      '<div class="sl-modal sks-crop-modal">' +
        '<div class="sl-modal-head"><b>裁切图片</b><span>拖动选区，拖四角调整大小，在空白处按一下可重新框选</span>' +
          '<button class="sl-x" type="button" aria-label="关闭">×</button></div>' +
        '<div class="sl-modal-body"><div class="sks-crop-stage" data-crop-stage>' +
          '<img alt="待裁切图片"><div class="sks-crop-sel" data-crop-sel>' +
            '<i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i>' +
          '</div></div></div>' +
        '<div class="sl-modal-foot">' +
          '<button type="button" class="as-btn as-btn-ghost" data-crop-reset>恢复原图</button>' +
          '<button type="button" class="as-btn as-btn-ghost" data-crop-cancel>取消</button>' +
          '<button type="button" class="as-btn as-btn-primary" data-crop-ok>完成裁切</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(mask);
    var stage = mask.querySelector('[data-crop-stage]');
    var imgEl = mask.querySelector('img');
    var sel = mask.querySelector('[data-crop-sel]');
    var disp = { w: 1, h: 1 };
    var natural = { w: 1, h: 1 };
    var rect = { x: 0, y: 0, w: 0, h: 0 };
    var drag = null;

    function paint() {
      sel.style.left = Math.round(rect.x) + 'px';
      sel.style.top = Math.round(rect.y) + 'px';
      sel.style.width = Math.round(rect.w) + 'px';
      sel.style.height = Math.round(rect.h) + 'px';
    }
    function norm() {
      rect.x = Math.max(0, Math.min(rect.x, disp.w - 40));
      rect.y = Math.max(0, Math.min(rect.y, disp.h - 40));
      rect.w = Math.max(40, Math.min(rect.w, disp.w - rect.x));
      rect.h = Math.max(40, Math.min(rect.h, disp.h - rect.y));
    }
    function onMove(e) {
      if (!drag) return;
      var dx = e.clientX - drag.x;
      var dy = e.clientY - drag.y;
      var r = drag.r;
      if (drag.mode === 'move') {
        rect.x = r.x + dx;
        rect.y = r.y + dy;
      } else {
        var x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
        if (drag.mode.indexOf('w') >= 0) x1 = r.x + dx;
        if (drag.mode.indexOf('e') >= 0) x2 = r.x + r.w + dx;
        if (drag.mode.indexOf('n') >= 0) y1 = r.y + dy;
        if (drag.mode.indexOf('s') >= 0) y2 = r.y + r.h + dy;
        x1 = Math.max(0, Math.min(x1, disp.w));
        x2 = Math.max(0, Math.min(x2, disp.w));
        y1 = Math.max(0, Math.min(y1, disp.h));
        y2 = Math.max(0, Math.min(y2, disp.h));
        rect.x = Math.min(x1, x2 - 40);
        rect.y = Math.min(y1, y2 - 40);
        rect.w = Math.max(40, x2 - rect.x);
        rect.h = Math.max(40, y2 - rect.y);
      }
      norm();
      paint();
      e.preventDefault();
    }
    function onUp() { drag = null; }
    function onKey(e) { if (e.key === 'Escape') cleanup(); }
    function cleanup() {
      drag = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keydown', onKey);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
    }

    imgEl.onload = function () {
      natural = { w: imgEl.naturalWidth || 1, h: imgEl.naturalHeight || 1 };
      var maxW = Math.min(900, (window.innerWidth || 1200) - 120);
      var maxH = Math.min(560, (window.innerHeight || 800) - 220);
      disp.w = maxW;
      disp.h = maxW * natural.h / natural.w;
      if (disp.h > maxH) { disp.h = maxH; disp.w = maxH * natural.w / natural.h; }
      imgEl.style.width = Math.round(disp.w) + 'px';
      imgEl.style.height = Math.round(disp.h) + 'px';
      stage.style.width = Math.round(disp.w) + 'px';
      stage.style.height = Math.round(disp.h) + 'px';
      /* 默认整图：不切四边 —— 骑在卡片上沿的标题丝带才不会被切掉 */
      rect = { x: 0, y: 0, w: Math.round(disp.w), h: Math.round(disp.h) };
      paint();
    };
    imgEl.src = src;

    sel.addEventListener('mousedown', function (e) {
      var h = e.target && e.target.getAttribute ? e.target.getAttribute('data-h') : '';
      drag = { mode: h || 'move', x: e.clientX, y: e.clientY, r: { x: rect.x, y: rect.y, w: rect.w, h: rect.h } };
      e.preventDefault();
      e.stopPropagation();
    });
    stage.addEventListener('mousedown', function (e) {
      if (e.target === sel || (e.target.getAttribute && e.target.getAttribute('data-h'))) return;
      var b = stage.getBoundingClientRect();
      var x = Math.max(0, Math.min(e.clientX - b.left, disp.w - 40));
      var y = Math.max(0, Math.min(e.clientY - b.top, disp.h - 40));
      rect = { x: x, y: y, w: 0, h: 0 };
      drag = { mode: 'se', x: e.clientX, y: e.clientY, r: { x: x, y: y, w: 0, h: 0 } };
      paint();
      e.preventDefault();
    });
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keydown', onKey);
    mask.querySelector('.sl-x').addEventListener('click', cleanup);
    mask.querySelector('[data-crop-cancel]').addEventListener('click', cleanup);
    mask.querySelector('[data-crop-reset]').addEventListener('click', function () {
      cleanup();
      if (orig && orig.url) cb(orig.url, { w: orig.w || natural.w, h: orig.h || natural.h });
      else cb(src, natural);
    });
    mask.querySelector('[data-crop-ok]').addEventListener('click', function () {
      var r = cropRect(rect, disp, natural);
      if (r.w > 16000 || r.h > 16000) { toast('裁切区域太大，请把选区缩小一些'); return; }
      var canvas = document.createElement('canvas');
      canvas.width = r.w;
      canvas.height = r.h;
      var ctx = canvas.getContext('2d');
      if (!ctx) { toast('当前浏览器不支持图片裁切'); return; }
      ctx.drawImage(imgEl, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      var png = /^data:image\/png/i.test(src);
      var out = canvas.toDataURL(png ? 'image/png' : 'image/jpeg', png ? undefined : 0.92);
      cleanup();
      cb(out, { w: r.w, h: r.h });
    });
  }

  function saveAsset(dataUrl, name) {
    return postJson(ASSET_API, { dataBase64: dataUrl, meta: { name: String(name || 'skin') } })
      .then(function (j) {
        var url = j && j.asset && j.asset.url;
        if (!url) throw new Error('素材保存失败');
        return url;
      });
  }

  function parseJsonLoose(text) {
    var s = String(text == null ? '' : text).trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
    try { return JSON.parse(s); } catch (e) {}
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (e2) {} }
    throw new Error('AI 返回的不是合法 JSON');
  }

  function hexOr(v, def) {
    var s = String(v == null ? '' : v).trim().toUpperCase();
    if (/^#[0-9A-F]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return /^#[0-9A-F]{6}$/.test(s) ? s : def;
  }

  function clampNum(v, min, max, def) {
    var n = Number(v);
    if (!isFinite(n)) return def;
    return Math.max(min, Math.min(max, Math.round(n)));
  }

  /* 与组件复刻同一条模型链路：Api.chat 支持图片 + maxTokens，visionChat 兜底 */
  function callVision(messages, opt) {
    opt = opt || {};
    var A = window.Api || {};
    var fn = typeof A.chat === 'function' ? A.chat : (typeof A.visionChat === 'function' ? A.visionChat : null);
    if (!fn) return Promise.reject(new Error('AI 模型还没有配置好'));
    var req = { temperature: opt.temperature == null ? 0 : opt.temperature, messages: messages };
    if (opt.maxTokens) req.maxTokens = opt.maxTokens;
    var sec = opt.timeout || 180;
    return Promise.race([
      fn.call(A, req),
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error('AI 超时（' + sec + ' 秒）')); }, sec * 1000);
      })
    ]);
  }

  function aiReady() {
    var A = window.Api || {};
    if (typeof A.chat === 'function') {
      /* 和组件复刻同一套判定：文本通道没配好时直接给提示，不发注定失败的请求 */
      if (typeof A.isTextReady === 'function' && !A.isTextReady()) return false;
      return true;
    }
    return typeof A.visionChat === 'function';
  }

  var TYPE_CN = { pill: '胶囊', rect: '直角块', tag: '标签', none: '无' };
  var KIND_CN = { hot: '热点楼层', normal: '普通楼层' };

  function defaultSkin() {
    return {
      page: '#F5F9FF', card: '#FFFFFF', ink: '#15203A', sub: '#46505F', line: '#E3E9F4',
      tone: '#1B5BE0', accent: '#2E7CF6',
      series: ['#1B5BE0', '#2E7CF6', '#4A6FA5', '#3F8FC4'],
      radius: 18, border: 1, shadow: 2, badge: 'pill', badgeBg: '', badgeInk: '',
      h2Size: 36, bodySize: 28,
      hotBg: '', normalBg: '',
      desc: ''
    };
  }

  function skinStyle(sk) {
    var t = {
      page: sk.page, card: sk.card, ink: sk.ink, sub: sk.sub,
      line: sk.line, tone: sk.tone, accent: sk.accent, series: sk.series
    };
    return {
      key: 'sks-preview',
      custom: true,
      name: '预览',
      tone: sk.tone, accent: sk.accent, surface: sk.page,
      radius: sk.radius, skin: sk.shadow > 0 ? 'shadow' : (sk.border > 0 ? 'outline' : 'flat'),
      fontSet: 'sans',
      tokens: t,
      pack: {
        hot: { bg: sk.hotBg || sk.card, h2Color: sk.ink, h2Size: sk.h2Size, bodyColor: sk.sub, bodySize: sk.bodySize },
        normal: { bg: sk.normalBg || sk.card, h2Color: sk.ink, h2Size: sk.h2Size, bodyColor: sk.sub, bodySize: sk.bodySize },
        heroMode: 'image'
      }
    };
  }

  /* 把 tokens 合并进 sk，v3 读皮和 v4 读皮共用 */
  function mergeTokens(sk, raw) {
    var t = raw && raw.tokens ? raw.tokens : (raw || {});
    ['page', 'card', 'ink', 'sub', 'line', 'tone', 'accent', 'badgeBg', 'badgeInk'].forEach(function (k) {
      if (t[k]) sk[k] = hexOr(t[k], sk[k]);
    });
    if (Array.isArray(t.series)) {
      t.series.slice(0, 4).forEach(function (c, i) { if (c) sk.series[i] = hexOr(c, sk.series[i] || sk.tone); });
    }
    ['radius', 'border', 'shadow', 'h2Size', 'bodySize'].forEach(function (k) {
      var n = Number(t[k]);
      if (isFinite(n)) sk[k] = n;
    });
    if (t.badge && TYPE_CN[t.badge]) sk.badge = t.badge;
    if (t.desc) sk.desc = String(t.desc).slice(0, 60);
    return sk;
  }

  /* 风格卡 / 套皮读回来：v4 两张皮，v3 一张皮，都还原成完整 sk */
  function fromReplica(style) {
    var sk = defaultSkin();
    var rp = (style && style.replica) || {};
    if (Number(rp.v) >= 4 && rp.skins) {
      var hot = rp.skins.hot || {};
      var normal = rp.skins.normal || {};
      mergeTokens(sk, hot.tokens || hot);
      if (hot.hotBg) sk.hotBg = hexOr(hot.hotBg, '');
      if (normal.tokens && normal.tokens.card) sk.normalBg = hexOr(normal.tokens.card, '');
      else if (normal.card) sk.normalBg = hexOr(normal.card, '');
      if (hot.desc) sk.desc = String(hot.desc).slice(0, 60);
      return sk;
    }
    var ps = rp.skin || {};
    var t = ps.tokens || (style && style.tokens) || {};
    ['page', 'card', 'ink', 'sub', 'line', 'tone', 'accent'].forEach(function (k) {
      if (t[k]) sk[k] = hexOr(t[k], sk[k]);
    });
    if (Array.isArray(t.series)) {
      t.series.slice(0, 4).forEach(function (c, i) {
        if (c) sk.series[i] = hexOr(c, sk.series[i] || sk.tone);
      });
    }
    if (isFinite(Number(ps.radius))) sk.radius = Number(ps.radius);
    else if (isFinite(Number(style && style.radius))) sk.radius = Number(style.radius);
    if (isFinite(Number(ps.border))) sk.border = Number(ps.border);
    if (isFinite(Number(ps.shadow))) sk.shadow = Number(ps.shadow);
    if (ps.badge) sk.badge = ps.badge;
    if (ps.badgeBg) sk.badgeBg = hexOr(ps.badgeBg, '');
    if (ps.badgeInk) sk.badgeInk = hexOr(ps.badgeInk, '');
    if (isFinite(Number(ps.h2Size))) sk.h2Size = Number(ps.h2Size);
    if (isFinite(Number(ps.bodySize))) sk.bodySize = Number(ps.bodySize);
    var pack = ps.pack || (style && style.pack) || {};
    if (pack.hot && pack.hot.bg) sk.hotBg = hexOr(pack.hot.bg, '');
    if (pack.normal && pack.normal.bg) sk.normalBg = hexOr(pack.normal.bg, '');
    if (style && style.desc) sk.desc = String(style.desc).slice(0, 60);
    return sk;
  }

  function previewHTML(sk) {
    var st = skinStyle(sk);
    var T = window.PushTpl;
    var vars = T && T.styleVars ? T.styleVars(st) : '';
    var radius = Math.round(sk.radius) + 'px';
    var borderW = sk.border > 0 ? Math.max(1, Math.round(sk.border)) + 'px solid ' + sk.line : '0';
    var shadowCss = sk.shadow <= 0 ? 'none'
      : (sk.shadow === 1 ? '0 4px 12px rgba(21,32,58,.05)'
      : (sk.shadow === 2 ? '0 10px 26px rgba(21,32,58,.06)'
      : '0 18px 44px rgba(21,32,58,.12)'));
    var badgeR = sk.badge === 'pill' ? '999px' : (sk.badge === 'tag' ? '6px' : '0');
    var badgeBg = sk.badgeBg || sk.tone;
    var badgeInk = sk.badgeInk || '#FFFFFF';
    var badgeHtml = sk.badge === 'none' ? ''
      : '<i class="sks-badge" style="border-radius:' + badgeR + ';background:' + badgeBg + ';color:' + badgeInk + '">热点直击</i>';
    return '' +
      '<div class="sks-pv" style="' + esc(vars) + '">' +
        '<div class="sks-hero" style="background:' + sk.page + '">' +
          '<div class="sks-hero-in" style="background:' + (sk.card) + ';border-radius:' + radius + '">' +
            '<b style="color:' + sk.ink + '">头图占位</b>' +
            '<span style="color:' + sk.sub + '">套用时这里换成你复刻的头图</span>' +
          '</div>' +
        '</div>' +
        '<div class="sks-floor" style="background:' + (sk.hotBg || sk.card) + ';border:' + borderW + ';border-radius:' + radius + ';box-shadow:' + shadowCss + '">' +
          badgeHtml +
          '<div class="sks-h2" style="color:' + sk.ink + ';font-size:' + Math.round(sk.h2Size * 0.62) + 'px">标题在这里，颜色跟着卡片皮走</div>' +
          '<div class="sks-body" style="color:' + sk.sub + ';font-size:' + Math.round(sk.bodySize * 0.62) + 'px">' +
            '正文段落也一起换色，<b style="color:' + sk.tone + '">重点数字</b>和<b style="color:' + sk.accent + '">强调项</b>用主色与强调色。' +
          '</div>' +
          '<div class="sks-kpis">' +
            '<div class="sks-kpi" style="background:' + sk.page + ';border-radius:' + Math.round(sk.radius * 0.6) + 'px">' +
              '<b style="color:' + sk.ink + '">12.7<i style="color:' + sk.sub + '">%</i></b><span style="color:' + sk.sub + '">数据卡</span></div>' +
            '<div class="sks-kpi" style="background:' + sk.page + ';border-radius:' + Math.round(sk.radius * 0.6) + 'px">' +
              '<b style="color:' + sk.tone + '">1.71<i style="color:' + sk.sub + '">万亿</i></b><span style="color:' + sk.sub + '">数字卡</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="sks-floor" style="background:' + (sk.normalBg || sk.card) + ';border:' + borderW + ';border-radius:' + radius + ';box-shadow:' + shadowCss + '">' +
          '<div class="sks-h2" style="color:' + sk.ink + '">普通楼层用另一张皮</div>' +
          '<div class="sks-body" style="color:' + sk.sub + '">两张皮分别复刻，组件和图片内部不动。</div>' +
          '<div class="sks-series">' + sk.series.slice(0, 4).map(function (c) {
            return '<i style="background:' + c + '"></i>';
          }).join('') + '</div>' +
        '</div>' +
      '</div>';
  }

  function previewCard(sk) {
    var bg = sk.hotBg || sk.card;
    var borderW = sk.border > 0 ? Math.max(1, Math.round(sk.border)) + 'px solid ' + sk.line : '0';
    var shadowCss = sk.shadow <= 0 ? 'none'
      : (sk.shadow === 1 ? '0 4px 12px rgba(21,32,58,.05)'
      : (sk.shadow === 2 ? '0 10px 26px rgba(21,32,58,.06)'
      : '0 18px 44px rgba(21,32,58,.12)'));
    var badgeR = sk.badge === 'pill' ? '999px' : (sk.badge === 'tag' ? '6px' : '0');
    var badgeHtml = sk.badge === 'none' ? ''
      : '<i class="sks-badge" style="border-radius:' + badgeR + ';background:' + (sk.badgeBg || sk.tone) + ';color:' + (sk.badgeInk || '#FFFFFF') + '">热点直击</i>';
    return '<div class="sks-pv"><div class="sks-floor" style="background:' + bg + ';border:' + borderW +
      ';border-radius:' + sk.radius + 'px;box-shadow:' + shadowCss + '">' + badgeHtml +
      '<div class="sks-h2" style="color:' + sk.ink + '">标题跟着卡片皮走</div>' +
      '<div class="sks-body" style="color:' + sk.sub + '">正文与' +
      '<b style="color:' + sk.tone + '">重点</b>一起换色。</div>' +
      '<div class="sks-kpis">' +
        '<div class="sks-kpi" style="background:' + sk.page + ';border-radius:' + Math.round(sk.radius * 0.6) + 'px">' +
          '<b style="color:' + sk.ink + '">12.7<i style="color:' + sk.sub + '">%</i></b><span style="color:' + sk.sub + '">数据卡</span></div>' +
      '</div></div></div>';
  }

  /* ---------------------- AI 识别 + 复刻卡片皮 ---------------------- */

  function analysisPrompt(kind, size) {
    var h = Math.max(240, Math.round(1080 * (size.h || 800) / (size.w || 1080)));
    return [
      '这是一张【' + KIND_CN[kind] + '】卡片的纯卡片图：卡外是透明底（没有页面背景），正文区是空白的（没有正文、图表、数据卡、插画）。',
      '请只输出一个 JSON 对象，描述这张卡片本身的视觉骨架，以及五个语义区域的位置与样式。',
      '目标：复刻出的卡片外壳套用到新文稿时，外壳、渐变、丝带标题、折角 / 斜纹 / 角饰、',
      '反白文字、底部色带都要与原图一致；只有正文、数据、图表等示例内容会被替换。',
      '注意：卡片里的示例文字 / 数字 / 图表 / 图标 / 插画只用于判断它们所在区域的样式，不要当成要复刻的内容。',
      '',
      'JSON 结构（坐标按宽 ' + 1080 + '、高 ' + h + ' 的卡片换算，画布就是这张卡片）：',
      '{',
      ' "page":"页面底色 #RRGGBB","card":"卡片底色 #RRGGBB","ink":"标题文字色",',
      ' "sub":"正文辅助文字色（深色底上就是白色）","line":"描边色","tone":"主色","accent":"强调色",',
      ' "series":["图表色1","图表色2","图表色3"],',
      ' "radius":圆角像素0-40,"border":描边0无1细2中3粗,"shadow":阴影0无1轻2中3重,',
      ' "badge":"pill胶囊|tag标签|rect直角块|none没有","badgeBg":"徽标底色","badgeInk":"徽标文字色",',
      ' "h2Size":大标题字号24-56,"bodySize":正文字号18-40,',
      ' "desc":"一句话描述这张卡片的质感、装饰与视觉语言",',
      ' "slots":{',
      '   "floorTitle":{"x":0,"y":0,"w":0,"h":0,"size":0,"weight":700,"color":"#RRGGBB","bg":"#RRGGBB","align":"left"},',
      '   "floorTitle2":{"x":0,"y":0,"w":0,"h":0,"size":0,"weight":700,"color":"#RRGGBB","bg":"#RRGGBB","align":"left"},',
      '   "floorSub":{"x":0,"y":0,"w":0,"h":0,"size":0,"weight":600,"color":"#RRGGBB","bg":"#RRGGBB","align":"left"},',
      '   "floorBody":{"x":0,"y":0,"w":0,"h":0,"bg":"#RRGGBB","color":"#RRGGBB","padding":0,"radius":0},',
      '   "floorFoot":{"x":0,"y":0,"w":0,"h":0,"bg":"#RRGGBB","color":"#RRGGBB"}',
      ' },',
      ' "panel":{"x":0,"y":0,"w":0,"h":0,"bg":"#RRGGBB"},',
      ' "hasSub":true,"hasFoot":false',
      '}',
      '',
      'floorTitle = 楼层大标题1：参考图上最显眼的那行大字及其装饰载体（丝带 / 胶囊 / 色块 / 描边），按真实位置给坐标；左右各有一个大标题时这里放左边那个。',
      'floorTitle2 = 大标题2：参考图里如果闪电 / 分割线 / 竖线两侧各写了一个大标题，这里放右边那个的坐标与样式；只有一个大标题时 w/h 给 0。',
      'floorSub = 楼层小标题：正文上方的次级标题；确实没有时 hasSub=false、w/h 给 0。',
      'floorBody = 正文内容区：承载正文、数据卡、图表的那块面板 / 留白区域；必须给出它的底色、文字颜色（深色底上为白字）、内边距与圆角。',
      'floorFoot = 卡片最底部独立的来源 / 风险提示色带或栏；没有独立底栏时 hasFoot=false、w/h 给 0。',
      'panel = floorBody 所在的整块内容面板；没有独立面板就给全 0。',
      '【重点】请额外在 desc 里写清：渐变方向与颜色、丝带 / 折角 / 斜纹 / 点阵 / SVG 装饰的位置、标题是否反白、底部是否有深色栏。',
      '只输出 JSON，不要解释，不要代码块。'
    ].join('\n');
  }

  function codePrompt(kind, size, analysis, raw) {
    var h = Math.max(240, Math.round(1080 * (size.h || 800) / (size.w || 1080)));
    var slots = [];
    SLOT_KEYS.forEach(function (k) {
      var s = (raw && raw.slots && raw.slots[k]) || {};
      slots.push(k + ' → x:' + (s.x || 0) + ' y:' + (s.y || 0) + ' w:' + (s.w || 0) + ' h:' + (s.h || 0) +
        (s.size ? ' 字号:' + s.size : '') + (s.color ? ' 色:' + s.color : '') +
        (s.bg ? ' 底色:' + s.bg : '') + (s.align ? ' 对齐:' + s.align : ''));
    });
    return [
      '参考图【纯卡片图】：图里只有这一张【' + KIND_CN[kind] + '】楼层卡片的空壳 —— 卡外是透明底（没有页面背景），正文区是空白的（没有任何正文、图表、数据卡、插画）。',
      '请输出这张卡片的"外壳样式骨架"，自包含 HTML 文档。',
      '画布就是卡片本身：宽 ' + 1080 + 'px，高约 ' + h + 'px，根元素即卡片。',
      '',
      '【最高目标】套用后卡片外壳必须与参考图"长得一模一样"：卡片外壳的渐变、描边、圆角、阴影、',
      '丝带 / 胶囊 / 色块标题、折角、斜纹、点阵、角标、内联 SVG 装饰、反白文字、底部深色注脚栏，',
      '全部都要保留并还原。绝对不允许只画一个纯色圆角矩形 + 两个标题。',
      '',
      '【卡外铁律】画布就是卡片，卡片之外不许有任何东西：不要画页面底色、页面渐变、网格、光斑、',
      '投影、截图留白，也不要给根元素加 outer padding / margin 去模拟"页面边距"。',
      '',
      '硬性要求：',
      '1. 保留参考图的完整视觉骨架与所有装饰元素；只把"会被真实文稿替换的示例内容"清空。',
      '2. 原图里的具体正文、数字、数据卡、图表、产品图、风险提示文案一律不要出现；',
      '   但它们所在区域的背景、渐变、圆角、内边距、文字颜色必须保留。',
      '3. 必须输出以下语义槽，都是普通 DOM 元素并带 data-fslot；正文槽内一律留空，标题槽内只允许装饰（丝带底图、图标）不许写示例文字：',
      '   data-fslot="floorTitle" → 楼层大标题1的载体：丝带 / 胶囊 / 色块 / 描边 + 反白字样式，位置按原图；标题本身不要写死 width，也不要 white-space:nowrap。',
      '   data-fslot="floorTitle2" → 大标题2：原图里闪电 / 分割装饰另一侧（通常是右侧）的第二个大标题位，按真实位置与样式输出；',
      '     原图只有一个大标题就输出一个空槽并设 display:none，不要无中生有。两个大标题各自独立成槽（左 floorTitle、右 floorTitle2），不要合成一个。',
      '   data-fslot="floorSub" → 正文上方的次级标题位；原图没有就输出一个空槽并设 display:none。',
      '   data-fslot="floorBody" → 正文内容容器：完整保留该区域的背景 / 渐变 / 圆角 / 描边 / 文字颜色（深色或渐变底上必须是白字），并给它 padding：左右至少 32px、上下至少 28px，保证正文、图片、风险提示都不会贴到卡片边缘。',
      '   data-fslot="floorFoot" → 底部独立的来源 / 风险提示色带或栏；原图没有就输出一个空槽并设 display:none。',
      '   为保证槽在编辑器里可见，给槽加 min-height：标题 ≥ 56px、大标题2 ≥ 56px、小标题 ≥ 36px、正文区 ≥ 200px、底栏 ≥ 36px。',
      '3.5 【标题不许无中生有】参考图里如果看不出楼层大标题 / 小标题（没有丝带、胶囊、色块、大字标题区），',
      '   就不要自己造标题条、丝带、胶囊或顶部色带：floorTitle / floorTitle2 / floorSub 直接输出空槽并设 display:none，',
      '   不画任何装饰。渲染时这两个槽会沿用灰稿（无风格）的标题样式，不需要皮来提供。',
      '4. 【流式布局铁律】',
      '   - 卡片外壳与 floorBody 必须是正常文档流（block / flex column），高度写 auto，可用 min-height，严禁写死 height；',
      '   - 不要用 position:absolute + inset 去摆放外壳、标题、正文面板这些主要结构；',
      '   - 只有丝带、折角、斜纹、光斑、角标等纯装饰允许 position:absolute，且必须锚定在 position:relative 的父容器上（top/left/right/bottom 贴边）；',
      '   - floorBody 内部留空，不要放任何示例段落或假图表。',
      '   - 【骑线标题】参考图里标题丝带 / 胶囊如果骑在卡片上沿（有一部分超出卡片边界），必须原样骑线：用 position:absolute 锚在卡片上沿（top 可以是负值），卡片外壳不许写 overflow:hidden，丝带允许超出卡片边界；不要把丝带画成贴在卡片里面的色块。',
      '5. 【全部内联】所有元素直接写 style 属性；不要使用 <style> 标签、class 选择器、',
      '   ::before / ::after 伪元素（保存与导出时会丢失）。装饰用真实 div / 内联 SVG / CSS 渐变实现。',
      '6. 不允许 <script>、iframe、外链资源；不要 markdown 代码块。',
      '6.5 【外壳骨架铁律】按这套写法画外壳，结构才稳定、每次生成都一致：',
      '   - 卡片外形（切角 / 斜切边 / 圆角）必须由底面本身决定：用 SVG path / polygon 或 clip-path 把卡片底面画成那条轮廓，',
      '     严禁「直角矩形纯色底 + 另外画一条切角描边」拼出来（那样白底会露出直角边，和描边对不上）。',
      '   - 卡片外壳自上而下分三段连续拼接：顶部 SVG（上沿 + 肩部）→ 中段拉伸层（position:absolute; top:Xpx; bottom:Ypx 的纯色 / 渐变块）',
      '     → 底部 SVG（下沿），三段边界必须严丝合缝，不能断开、不能重叠错位。',
      '   - 骑线标题丝带 / 胶囊的宽度必须明显窄于卡片宽度，绝不能 left:0;right:0 通栏铺满：',
      '     通栏不透明丝带会把上沿描边整条盖掉，卡片看起来是断的。丝带之外必须能看见完整的上沿轮廓线。',
      '   - SVG 描边禁止写 vector-effect="non-scaling-stroke"（线宽不随缩放变化，横竖线粗细会不一致）。',
      '7. 只输出完整 HTML 文档（含 <!DOCTYPE html>），不要任何解释。',
      '',
      '视觉分析（含五个槽位坐标与样式）：',
      String(analysis || '').slice(0, 8000)
    ].join('\n');
  }

  /* 完整楼层结构分析：卡片皮仍然只生成「外壳 + 两个标题」，但这份分析与原图
     会一起保存。后续「AI 精装套用」要靠它学习参考图的真实布局、图表与装饰，
     而不是只拿到几个色值。格式与组件复刻的 VERDICT 对齐。 */
  function fullAnalysisPrompt(kind, size) {
    var h = Math.max(240, Math.round(1080 * (size.h || 800) / (size.w || 1080)));
    return [
      '你是资深视觉设计师。请分析这张中文投资长图里的「' + (KIND_CN[kind] || '楼层') + '」截图，目标画布宽 1080、高约 ' + h + '。',
      '只输出文字分析，不要代码、JSON 或 Markdown 代码块。必须包含：',
      '一、整体版式：画布背景、卡片外壳的层次 / 内边距 / 圆角 / 描边 / 阴影，标题区与内容面板的位置关系。',
      '二、元素清单：按从上到下、从左到右列出标题、正文、数据卡、图表、图片、来源、风险提示；给出大致 x,y,w,h、字号、颜色、对齐。',
      '三、视觉语言：主色 / 辅色 / 强调色、字体层级、分隔线、角标、装饰、图标、图表配色与质感。',
      '四、可套用规则：哪些是外壳与标题区必须保留的，哪些属于示例内容应替换成用户自己的长图内容。',
      '五、图表判定：每一张完整的图输出一行 VERDICT|编号|结论|说明。',
      '结论只能是 engine / downgrade / svg / shot / unsupported：',
      'engine=标准统计图可由数据图表引擎画；downgrade=可退化为引擎图型；svg=流程 / 图解 / 插画等适合手绘；shot=太复杂，建议直接裁参考原图；unsupported=无法判断。',
      '判定单位是一张完整的图，不要把图例、坐标轴、标签、装饰拆成多行；通常一层只有 0~3 行。',
      '参考图里的具体产品、文案和数字只用于分析，后续套用绝不允许照搬到另一篇长图。'
    ].join('\n');
  }

  /* 生成后的校对：同时看原图与真实渲染截图，重点修「不像」和布局硬伤。
     仍然只允许外壳 + 两个 data-fslot，防止模型把示例正文 / 图表又画回来。 */
  function refinePrompt(kind, size, analysis, html, audit) {
    var auditLines = [];
    if (audit && audit.length) {
      auditLines.push('');
      auditLines.push('【结构体检未通过项（必须一并修正，其余部分别动）】');
      audit.forEach(function (s, i) { auditLines.push((i + 1) + ') ' + s); });
    }
    return [
      '你是严格的视觉校对员。第一张是纯卡片参考图（卡外透明底、正文区空白），第二张是刚生成的卡片骨架渲染截图。',
      '请修正第二张，使它的【渐变、外壳、标题丝带 / 胶囊形状、折角 / 斜纹 / 角饰、反白文字、',
      '底部色带、配色、圆角、描边、阴影、留白】尽可能贴近第一张。',
      '只输出修正后的完整 HTML 文档（<!DOCTYPE html>…</html>），不要解释。',
      '硬性要求：',
      '1) 必须保留 data-fslot="floorTitle" / "floorTitle2" / "floorSub" / "floorBody" / "floorFoot" 五个槽（floorTitle2 是闪电 / 分割装饰另一侧的第二个大标题位）；',
      '    原图没有大标题 / 大标题2 / 小标题 / 独立底栏时，槽保留但设 display:none，并且不许补画丝带、胶囊、顶部色带等标题装饰',
      '    （这两个标题槽会按灰稿原样渲染，皮不需要提供）；',
      '2) 正文槽 floorBody 内部必须为空：不许有示例文字、数字、图表、图标、插画、<img>；',
      '    标题槽 floorTitle 里只允许装饰（丝带底图、图标），不许写任何示例文字；小标题槽 / 底栏槽同理。',
      '    槽的可见性用 min-height 保证（标题 ≥ 56px、大标题2 ≥ 56px、小标题 ≥ 36px、正文区 ≥ 200px、底栏 ≥ 36px）。',
      '3) 严禁把参考图里的正文段落、数字、数据卡、图表、产品图、风险提示文案照抄进结果；',
      '    但这些内容所在区域的底色 / 渐变 / 圆角 / 内边距 / 白字必须保留。',
      '4) 画布就是卡片：不允许出现卡片之外的页面底色、渐变、投影、截图留白。',
      '5) 标题槽不许写死 width、不许 white-space:nowrap；正文槽必须有左右 ≥ 32px、上下 ≥ 28px 的内边距。',
      '6) 不允许 <script>、iframe、外链 CSS / JS / 图片；所有样式必须内联在 style 属性里，',
      '    不要 <style>、class 或 ::before / ::after 伪元素；装饰用真实元素或内联 SVG。',
      '7) 卡片外壳与 floorBody 用正常文档流、height:auto；只有纯装饰允许 absolute 贴边；',
      '    标题丝带如果骑在卡片上沿，必须保持骑线（absolute 锚在上沿、top 可为负、外壳不许 overflow:hidden），不许画成贴在卡片里面的色块；',
      '    画布宽 1080，不得有元素横向溢出或遮挡标题。',
      '8) 如果已经足够接近，原样输出 HTML，不要为了改而改。'
    ].concat(auditLines).concat([
      '',
      '之前的视觉分析：',
      String(analysis || '').slice(0, 10000),
      '',
      '上一版 HTML：',
      String(html || '').slice(0, 36000)
    ]).join('\n');
  }

  /* 结构体检：只查「会让外壳看起来是拼的 / 断的」三类硬伤，命中才在对照修正里点名。
     不命中就一条都不加 —— 已经好看的皮不受任何影响。 */
  function auditSkin(html) {
    var out = [];
    try {
      var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
      var root = doc.querySelector('[data-fr-root]') || doc.body.firstElementChild || doc.body;
      if (!root) return out;
      var all = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
      /* 1) 线宽不随缩放 */
      var nonScaling = all.some(function (el) {
        if (!el.getAttribute) return false;
        if (String(el.getAttribute('vector-effect') || '').indexOf('non-scaling-stroke') >= 0) return true;
        return String(el.getAttribute('style') || '').indexOf('non-scaling-stroke') >= 0;
      });
      if (nonScaling) {
        out.push('存在 vector-effect="non-scaling-stroke"：线宽不随缩放变化，横线与竖线粗细会不一致，必须删掉。');
      }
      /* 2) 直角矩形纯色底 + 另画切角线框 */
      var st = root.getAttribute('style') || '';
      var solidRect = /background(-color)?\s*:\s*(#|rgb|hsl)/i.test(st) &&
        !/linear-gradient|radial-gradient|url\(/i.test(st);
      var plainShape = !/clip-path/i.test(st) && !/border-radius/i.test(st);
      if (solidRect && plainShape && root.querySelector('path, polygon')) {
        out.push('根元素是直角矩形纯色底，但卡片轮廓另由 SVG path / polygon 画切角：两者形状对不上，直角白底会露在描边外面。必须让底面本身就用同一条 path / clip-path 贴合切角轮廓。');
      }
      /* 3) 标题槽被左右同时定位 → 宽度被撑成整卡宽，骑线丝带会盖住上沿描边 */
      var t = root.querySelector('[data-fslot="floorTitle"]');
      if (t) {
        var ts = t.getAttribute('style') || '';
        var leftSet = /(^|;)\s*left\s*:/.test(ts);
        var rightSet = /(^|;)\s*right\s*:/.test(ts);
        var wideW = /(^|;)\s*width\s*:\s*(100%|[6-9]\d{2}px|1\d{3}px)(\s*;|$)/.test(ts);
        if ((leftSet && rightSet) || wideW) {
          out.push('楼层大标题槽的宽度被撑成了整卡宽（同时写了 left/right，或直接给了接近 1080 的宽度）：骑线丝带会把卡片上沿描边整条盖住，上沿看起来是断的。丝带宽度必须明显窄于卡片，宽度用定宽 + 居中，不要用 left+right 撑满。');
        }
      }
    } catch (e) { /* 体检失败不阻断生成 */ }
    return out;
  }

  /* 本地兜底：模型多画的正文/图片/风险提示一律删掉，只留两个标题槽。
     位置规则：大标题留在卡片最上方（顶部色带）；小标题必须进卡片内部的内容面板、
     放在面板顶部（正文上方），面板没识别到才退回「大标题下方留足间距」。
     图里没有的小标题按主色补一个，复刻后照样能拖动缩放。 */
  function cssLum(c) {
    var s = String(c || '').trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'none' || s === 'inherit') return -1;
    if (s === 'white') return 1;
    var m = /^#([0-9a-f]{3,8})$/.exec(s);
    if (m) {
      var h = m[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      if (h.length < 6) return -1;
      return (0.2126 * parseInt(h.slice(0, 2), 16) + 0.7152 * parseInt(h.slice(2, 4), 16) + 0.0722 * parseInt(h.slice(4, 6), 16)) / 255;
    }
    var rm = /^rgba?\(([^)]+)\)$/.exec(s);
    if (rm) {
      var p = rm[1].split(',').map(function (x) { return parseFloat(x); });
      if (p.length >= 4 && p[3] === 0) return -1;
      return (0.2126 * (p[0] || 0) + 0.7152 * (p[1] || 0) + 0.0722 * (p[2] || 0)) / 255;
    }
    return -1;
  }
  /* 在卡片外壳里找「内容面板」：白/浅底 + 尺寸较大，或 class/id 语义像面板 */
  function findPanel(host, keepOut) {
    var best = null, bestScore = 0;
    Array.prototype.slice.call(host.querySelectorAll('*')).forEach(function (el) {
      if (el === host) return;
      if (keepOut && (keepOut === el || keepOut.contains(el) || el.contains(keepOut))) return;
      var cls = String(el.className || '') + ' ' + String(el.id || '');
      var hint = /panel|inner|content|sheet|body|board/i.test(cls);
      var lum = cssLum(el.style.backgroundColor);
      if (lum < 0.86 && !hint) return;
      var w = parseFloat(el.style.width) || 0;
      var h = parseFloat(el.style.height) || 0;
      var score = (lum >= 0.86 ? 2 : 0) + (hint ? 2 : 0) + Math.min(2, (w * h) / 200000);
      if (score > bestScore) { bestScore = score; best = el; }
    });
    return bestScore >= 2 ? best : null;
  }

  /* 本地兜底：只补缺失的语义槽，不再搬动、删除任何视觉元素。
     旧实现会把大标题强行搬出面板、把小标题强行塞进白面板，
     还会删掉所有「非槽位」内容 —— 丝带 / 折角 / 斜纹 / 角饰就这样没了。
     现在：AI 把装饰放在哪就保留在哪；槽位已存在则原样保留其位置与样式。 */
  function ensureSlots(html, tokens) {
    if (typeof DOMParser === 'undefined') return html;
    var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    if (!doc.body) return html;
    var changed = false;
    /* 未约定的槽位标记：只移除标记，元素本身可能是装饰，保留 */
    Array.prototype.slice.call(doc.querySelectorAll('[data-fslot]')).forEach(function (el) {
      var k = el.getAttribute('data-fslot');
      if (SLOT_KEYS.indexOf(k) < 0) {
        el.removeAttribute('data-fslot');
        changed = true;
      }
    });
    var tone = (tokens && tokens.tone) || '#2F66F5';
    var ink = (tokens && tokens.ink) || '#1F2A44';
    var titleEl = doc.querySelector('[data-fslot="floorTitle"]');
    var title2El = doc.querySelector('[data-fslot="floorTitle2"]');
    var subEl = doc.querySelector('[data-fslot="floorSub"]');
    var bodyEl = doc.querySelector('[data-fslot="floorBody"]');
    var footEl = doc.querySelector('[data-fslot="floorFoot"]');

    /* 宿主：body 下最外层可见元素（整幅画布） */
    var host = null;
    if (titleEl && titleEl.parentNode) {
      host = titleEl;
      while (host.parentNode && host.parentNode !== doc.body) host = host.parentNode;
      if (host === titleEl) host = titleEl.parentNode;
    } else {
      var els = Array.prototype.slice.call(doc.body.children).filter(function (e) {
        return !/^(SCRIPT|STYLE)$/i.test(e.tagName);
      });
      host = els[0] || doc.body;
    }

    function makeSlot(k) {
      var el = doc.createElement('div');
      el.setAttribute('data-fslot', k);
      el.setAttribute('data-fslot-added', '1');
      if (k === 'floorTitle') {
        el.style.cssText = 'display:block;box-sizing:border-box;position:relative;margin:16px 24px 6px;padding:10px 14px;' +
          'min-height:56px;border-radius:8px;font:700 34px/1.4 sans-serif;background:' + tone + ';color:#FFFFFF;text-align:center;';
      } else if (k === 'floorSub') {
        el.style.cssText = 'display:block;box-sizing:border-box;position:relative;margin:0 0 20px;padding:0;' +
          'min-height:36px;font:700 30px/1.4 sans-serif;color:' + ink + ';background:transparent;text-align:left;';
      } else if (k === 'floorFoot') {
        el.style.cssText = 'display:block;box-sizing:border-box;position:relative;margin:0;padding:18px 24px;' +
          'min-height:36px;font:400 20px/1.5 sans-serif;color:rgba(255,255,255,.82);background:rgba(0,0,0,.18);text-align:left;';
      } else {
        el.style.cssText = 'display:block;box-sizing:border-box;position:relative;width:100%;min-height:200px;' +
          'margin:0;padding:30px 32px;background:transparent;color:inherit;';
      }
      return el;
    }

    if (!titleEl) {
      titleEl = makeSlot('floorTitle');
      host.insertBefore(titleEl, host.firstChild);
      changed = true;
    }
    if (titleEl.style.display === 'inline' || titleEl.style.display === 'inline-block') {
      titleEl.style.display = 'block';
      changed = true;
    }
    /* 大标题2 是可选槽：原图只有一个大标题时不主动捏造，已有时统一成块级 */
    if (title2El && (title2El.style.display === 'inline' || title2El.style.display === 'inline-block')) {
      title2El.style.display = 'block';
      changed = true;
    }

    /* 内容面板：优先用已存在 body 槽的父级，其次找大块浅色容器 */
    var panel = bodyEl ? bodyEl.parentElement : findPanel(host, titleEl);

    if (!subEl) {
      subEl = makeSlot('floorSub');
      if (panel && panel !== host) panel.insertBefore(subEl, panel.firstChild);
      else if (titleEl.parentNode) titleEl.parentNode.insertBefore(subEl, titleEl.nextSibling);
      else host.appendChild(subEl);
      changed = true;
    } else if (subEl.style.display === 'inline') {
      subEl.style.display = 'block';
      changed = true;
    }

    if (!bodyEl) {
      bodyEl = makeSlot('floorBody');
      var box = (panel && panel !== host) ? panel : (subEl && subEl.parentElement) || host;
      if (subEl && subEl.parentNode === box) {
        if (subEl.nextSibling) box.insertBefore(bodyEl, subEl.nextSibling);
        else box.appendChild(bodyEl);
      } else if (titleEl && titleEl.parentNode === box) {
        if (titleEl.nextSibling) box.insertBefore(bodyEl, titleEl.nextSibling);
        else box.appendChild(bodyEl);
      } else {
        box.appendChild(bodyEl);
      }
      changed = true;
    } else {
      /* 清掉 body 槽里的示例内容，但保留嵌套的其它语义槽（如小标题）与装饰节点 */
      Array.prototype.slice.call(bodyEl.childNodes).forEach(function (node) {
        if (node.nodeType === 3) {
          if (String(node.nodeValue || '').trim()) { bodyEl.removeChild(node); changed = true; }
          return;
        }
        if (node.nodeType !== 1) return;
        if (node.hasAttribute && node.hasAttribute('data-fslot')) return;
        if (node.querySelector && node.querySelector('[data-fslot]')) return;
        bodyEl.removeChild(node);
        changed = true;
      });
    }

    /* floorFoot 是可选槽：原图没有独立底栏时不捏造 */
    if (footEl && footEl.style.display === 'inline') {
      footEl.style.display = 'block';
      changed = true;
    }
    var out = changed ? '<!DOCTYPE html>\n' + doc.documentElement.outerHTML : html;
    /* 落地前统一清洗：卡内不留示例内容，槽位排版规范一并写死 */
    if (window.PushSkinLive && typeof window.PushSkinLive.sanitize === 'function') {
      out = window.PushSkinLive.sanitize(out);
    }
    return out;
  }

  /* 把生成的卡片皮真实挂载并截图，供下一轮视觉校对。失败不阻塞主流程。 */
  function snapshotSkinHtml(html, w) {
    var FR = window.FreeReplica;
    if (!FR || typeof FR.mount !== 'function') return Promise.resolve('');
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + (w || 1080) + 'px;z-index:-1';
    document.body.appendChild(host);
    var ctl = null;
    return Promise.resolve().then(function () {
      ctl = FR.mount(host, html, { width: w || 1080, maxWidth: w || 1080 });
      if (ctl && ctl.ready && ctl.ready.then) return ctl.ready;
    }).then(function () {
      return new Promise(function (r) { setTimeout(r, 220); });
    }).then(function () {
      if (!ctl || typeof ctl.snapshotCanvas !== 'function') return '';
      return ctl.snapshotCanvas(900).then(function (cv) {
        return cv ? cv.toDataURL('image/jpeg', 0.86) : '';
      });
    }).catch(function () { return ''; }).then(function (shot) {
      try { if (ctl && ctl.destroy) ctl.destroy(); } catch (e) {}
      if (host.parentNode) host.parentNode.removeChild(host);
      return shot;
    });
  }

  /* 两张皮都点复刻时会同时发两次 16000 tokens 的长请求，最容易撞上游限流
     拿到空正文。这里排队串行跑，一张跑完再跑下一张。 */
  var replQueue = Promise.resolve();
  function queuedReplicate(card, kind, onStage) {
    var run = replQueue.then(function () { return replicateCard(card, kind, onStage); });
    replQueue = run.catch(function () {});
    return run;
  }

  /* AI 复刻一张皮：
     ① JSON 识别外壳与两个标题槽；
     ② 额外做完整楼层结构分析（保存给后续长图套用）；
     ③ 生成可编辑 HTML；
     ④ 真实渲染截图 + 原图对照，自动修正一轮。 */
  function replicateCard(card, kind, onStage) {
    if (!card.dataUrl) return Promise.reject(new Error('先上传一张楼层截图'));
    if (!aiReady()) return Promise.reject(new Error('AI 模型还没有配置好'));
    var FR = window.FreeReplica;
    if (!FR || typeof FR.extractHtml !== 'function') return Promise.reject(new Error('组件复刻内核没有加载出来，请刷新页面'));
    var size = card.size || { w: 1080, h: 1080 };
    var raw = null, analysis = '';
    card.busy = true;
    onStage('第 1 步 / 4 · AI 识别完整视觉骨架与四个内容区');
    var msgs1 = [
      { role: 'system', content: '你是版面视觉分析器，只返回 JSON，不要解释。' },
      { role: 'user', content: [
        { type: 'text', text: analysisPrompt(kind, size) },
        { type: 'image_url', image_url: { url: card.dataUrl } }
      ] }
    ];
    /* 测试 / 离线环境可以用 data-ai-steps="basic" 只跑原有的两步；
       正常界面永远走完整四步，避免为了测试牺牲线上质量。 */
    var basicOnly = document.documentElement.getAttribute('data-ai-steps') === 'basic';
    return callVision(msgs1, { temperature: 0, timeout: 120 }).then(function (txt) {
      raw = parseJsonLoose(txt);
      card.raw = raw;
      /* 四个语义区都保存：标题 / 正文 / 底栏的几何信息供后续套用与校对 */
      card.slots = {};
      if (raw && raw.slots) {
        SLOT_KEYS.forEach(function (k) { if (raw.slots[k]) card.slots[k] = raw.slots[k]; });
      }
      card.tokens = {};
      ['page', 'card', 'ink', 'sub', 'line', 'tone', 'accent', 'badgeBg', 'badgeInk', 'desc'].forEach(function (k) {
        if (raw[k] != null) card.tokens[k] = raw[k];
      });
      card.tokens.series = Array.isArray(raw.series) ? raw.series.slice(0, 4) : [];
      ['radius', 'border', 'shadow', 'h2Size', 'bodySize'].forEach(function (k) {
        if (raw[k] != null) card.tokens[k] = raw[k];
      });
      if (raw.badge) card.tokens.badge = raw.badge;
      if (basicOnly) return '';
      onStage('第 2 步 / 4 · 记录完整楼层的版式与图表画法');
      return callVision([
        { role: 'system', content: '你是资深视觉分析师，只输出结构化的文字分析。' },
        { role: 'user', content: [
          { type: 'text', text: fullAnalysisPrompt(kind, size) },
          { type: 'image_url', image_url: { url: card.dataUrl } }
        ] }
      ], { temperature: 0, timeout: 180, maxTokens: 7000 }).catch(function () { return ''; });
    }).then(function (text) {
      analysis = String(text || '').trim();
      card.fullAnalysis = analysis;
      onStage('第 3 步 / 4 · 生成可编辑的卡片皮（约 1–2 分钟）');
      var msgs2 = [
        { role: 'system', content: '只输出完整的 HTML 文档，不要解释、不要代码块。' },
        { role: 'user', content: [
          { type: 'text', text: codePrompt(kind, size, JSON.stringify(raw || {}), raw) },
          { type: 'image_url', image_url: { url: card.dataUrl } }
        ] }
      ];
      return callVision(msgs2, { temperature: 0, timeout: 300, maxTokens: 16000 }).catch(function (e) {
        /* 长输出偶发空正文 / 上游抽风：同样的请求再试一次；超时就不重试了，省得白等 */
        if (/超时|timeout/i.test(String(e && e.message))) throw e;
        onStage('第 3 步 / 4 · 上一步返回为空，正在重试生成卡片皮');
        return new Promise(function (r) { setTimeout(r, 1200); }).then(function () {
          return callVision(msgs2, { temperature: 0, timeout: 300, maxTokens: 16000 });
        });
      });
    }).then(function (code) {
      var got = FR.extractHtml(code);
      if (!got.ok) throw new Error(got.error);
      var first = ensureSlots(got.html, card.tokens);
      if (basicOnly) return first;
      onStage('第 4 步 / 4 · 对照原图自动修正版式与质感');
      return snapshotSkinHtml(first, 1080).then(function (shot) {
        var risks = auditSkin(first);
        var content = [
          { type: 'text', text: refinePrompt(kind, size, analysis, first, risks) },
          { type: 'image_url', image_url: { url: card.dataUrl } }
        ];
        if (shot) content.push({ type: 'image_url', image_url: { url: shot } });
        return callVision([
          { role: 'system', content: '只输出完整的 HTML 文档，不要解释、不要代码块。' },
          { role: 'user', content: content }
        ], { temperature: 0, timeout: 300, maxTokens: 16000 }).then(function (code2) {
          try {
            var got2 = FR.extractHtml(code2);
            if (got2.ok) {
              var second = ensureSlots(got2.html, card.tokens);
              /* 体检项只许减少不许增多：修出来更差就留第一版，保证好看的皮不被改坏 */
              return auditSkin(second).length <= risks.length ? second : first;
            }
          } catch (e) { /* 修正失败用第一版 */ }
          return first;
        }).catch(function () { return first; });
      });
    }).then(function (html) {
      card.html = html;
      card.confirmed = false;
      card.busy = false;
      onStage('已生成并完成一轮对照修正，可拖动画布微调，确认后固定成风格');
      return card;
    }).catch(function (e) {
      card.busy = false;
      throw e;
    });
  }

  /* ---------------------------- 向导 ---------------------------- */

  function newCardState() {
    return {
      dataUrl: '', sourceUrl: '', assetUrl: '', w: 0, h: 0, size: { w: 1080, h: 1080 }, name: '', origUrl: null,
      html: '', tokens: {}, slots: {}, raw: null, fullAnalysis: '', tune: {},
      rules: {}, test: null, sel: '',
      cropped: false,
      confirmed: false, busy: false, ctl: null, editing: false, active: false, mode: 'preview'
    };
  }

  /* editStyle：传入已保存的 v4 风格时进入「编辑模式」——加载原头图与两张皮，
     可直接改字/拖动，保存时覆盖原 key（头图没换就不重复上传）。 */
  function open(editStyle) {
    var editing = !!(editStyle && editStyle.replica && editStyle.replica.skins);
    var rp0 = editing ? editStyle.replica : null;
    var sk = editing ? fromReplica(editStyle) : defaultSkin();
    var hero0 = editing ? (rp0.hero || {}) : {};
    var savedHeroUrl = editing ? (hero0.assetUrl || '') : '';
    var hero = {
      dataUrl: savedHeroUrl, assetUrl: savedHeroUrl,
      w: Number(hero0.w) || 0, h: Number(hero0.h) || 0,
      name: hero0.name || '', changed: false,
      origUrl: savedHeroUrl ? { url: savedHeroUrl, w: Number(hero0.w) || 0, h: Number(hero0.h) || 0 } : null
    };
    var cards = { hot: newCardState(), normal: newCardState() };
    if (editing) {
      ['hot', 'normal'].forEach(function (kind) {
        var s = rp0.skins[kind] || {};
        var c = cards[kind];
        c.html = String(s.html || '');
        c.w = Number(s.w) || 0;
        c.h = Number(s.h) || 0;
        c.tokens = s.tokens || {};
        c.slots = s.slots || {};
        c.tune = s.tune || {};
        c.rules = s.rules || {};
        c.fullAnalysis = s.fullAnalysis || '';
        c.sourceUrl = s.sourceUrl || (s.sourceAsset ? '/api/assets/file/' + encodeURIComponent(s.sourceAsset) : '');
        /* 编辑态也保留参考原图地址：否则「裁切图片」拿到空字符串，点了没反应 */
        c.dataUrl = c.sourceUrl;
        c.name = s.sourceName || '';
        c.confirmed = !!c.html;
      });
    }
    /* 画布级布局：卡片左右边距（px）。存在 replica.layout，
       套用到长图时由 tpl.styleVars 输出成 --fs-card-inset。
       canvasBg 只用于本弹窗的示意预览，长图页面底色由文稿自己决定。 */
    var lay0 = (rp0 && rp0.layout) || {};
    var layout = {
      cardInsetX: clampNum(lay0.cardInsetX, 0, 200, 40),
      canvasBg: hexOr(lay0.canvasBg, sk.page)
    };
    var BG_SWATCHES = ['#FFFFFF', '#F5F9FF', '#F3F4F6', '#FAF6EE', '#EEF4FF', '#FFF8E1'];
    var curKind = 'hot';
    var d = openModal({
      title: editing ? '编辑风格 · ' + (editStyle.name || '') : '从参考图复刻风格',
      desc: editing
        ? '已载入保存的头图与两张卡片皮，可直接编辑后保存修改'
        : '头图 1 张 + 热点 / 普通楼层卡片皮各 1 张，卡片皮可编辑后固定'
    });

    var body = d.body;
    /* 打开即全屏：左上传复刻 / 中长图预览 / 右编辑修改 */
    var modalEl = d.mask.querySelector('.sks-modal');
    if (modalEl) modalEl.classList.add('is-fs');
    body.innerHTML =
      '<div class="sks-r4-wrap">' +
        '<div class="sks-r4-left">' +
          '<div class="sks-sec">' +
            '<div class="sks-sec-h"><b>1 · 头图</b><span>上传一张成品头图，套用时整张替换</span></div>' +
            '<label class="sks-drop" data-drop="hero">' +
              '<input type="file" accept="image/*" data-file="hero">' +
              '<img data-hero-img alt="" hidden>' +
              '<span data-hero-hint>点这里选一张头图（也可以拖进来）</span>' +
            '</label>' +
            '<div class="sks-row"><button type="button" class="as-btn as-btn-ghost" data-act="crop" data-target="hero" disabled>裁切图片</button>' +
              '<span class="sks-read-state" data-crop-state="hero"></span></div>' +
          '</div>' +
          '<div class="sks-sec" data-card-sec="hot">' +
            '<div class="sks-sec-h"><b>2 · 热点楼层卡片皮</b><span>上传纯卡片图：卡外无背景、正文区留空</span></div>' +
            '<label class="sks-drop" data-drop="hot">' +
              '<input type="file" accept="image/*" data-file="hot">' +
              '<img data-hot-img alt="" hidden>' +
              '<span data-hot-hint>点这里选热点楼层截图</span>' +
            '</label>' +
            '<div class="sks-row"><button type="button" class="as-btn as-btn-ghost" data-act="crop" data-target="hot" disabled>裁切图片</button>' +
              '<span class="sks-read-state" data-crop-state="hot"></span></div>' +
            '<div class="sks-row">' +
              '<button type="button" class="as-btn as-btn-primary" data-act="replicate" data-kind="hot">AI 识别并复刻</button>' +
              '<button type="button" class="as-btn as-btn-ghost" data-act="confirm" data-kind="hot" disabled>确认这张皮</button>' +
              '<button type="button" class="as-btn as-btn-ghost" data-act="dump" data-kind="hot">导出皮源码</button>' +
            '</div>' +
            '<div class="sks-read-state" data-state="hot">上传截图后点「AI 识别并复刻」</div>' +
          '</div>' +
          '<div class="sks-sec" data-card-sec="normal">' +
            '<div class="sks-sec-h"><b>3 · 普通楼层卡片皮</b><span>上传纯卡片图：卡外无背景、正文区留空</span></div>' +
            '<label class="sks-drop" data-drop="normal">' +
              '<input type="file" accept="image/*" data-file="normal">' +
              '<img data-normal-img alt="" hidden>' +
              '<span data-normal-hint>点这里选普通楼层截图</span>' +
            '</label>' +
            '<div class="sks-row"><button type="button" class="as-btn as-btn-ghost" data-act="crop" data-target="normal" disabled>裁切图片</button>' +
              '<span class="sks-read-state" data-crop-state="normal"></span></div>' +
            '<div class="sks-row">' +
              '<button type="button" class="as-btn as-btn-primary" data-act="replicate" data-kind="normal">AI 识别并复刻</button>' +
              '<button type="button" class="as-btn as-btn-ghost" data-act="confirm" data-kind="normal" disabled>确认这张皮</button>' +
              '<button type="button" class="as-btn as-btn-ghost" data-act="dump" data-kind="normal">导出皮源码</button>' +
            '</div>' +
            '<div class="sks-read-state" data-state="normal">上传截图后点「AI 识别并复刻」</div>' +
          '</div>' +
        '</div>' +
        '<div class="sks-r4-mid">' +
          '<div class="sks-r4-tabs">' +
            '<button type="button" data-tab="hot" class="is-on">热点楼层皮</button>' +
            '<button type="button" data-tab="normal">普通楼层皮</button>' +
            '<span data-slot-count></span>' +
          '</div>' +
          '<div class="sks-r4-toolbar">' +
            '<span data-editor-hint>复刻完成后，卡片上按位置显示四个槽位的示例内容</span>' +
            '<button type="button" class="as-btn as-btn-ghost" data-act="stage-fs">退出全屏</button>' +
          '</div>' +
          '<div class="sks-scalebar" data-scalebar hidden></div>' +
          '<div class="sks-r4-stage" data-stage></div>' +
          '<div class="sks-r4-slots" data-slots></div>' +
        '</div>' +
        '<div class="sks-r4-right">' +
          '<div class="sks-test" data-test>' +
            '<div class="sks-test-h"><b>套用测试</b>' +
              '<span data-test-hint>用真实组件试这张皮：加组件看中间是否自适应延伸，点组件调位置与样式</span>' +
              '<button type="button" class="as-btn as-btn-ghost" data-act="test-reset">恢复标准测试</button></div>' +
            '<div class="sks-test-list" data-test-list></div>' +
            '<div class="sks-test-add" data-test-add></div>' +
          '</div>' +
          '<div class="sks-comp" data-comp>' +
            '<div class="sks-comp-h"><b data-comp-name>组件调整</b>' +
              '<span data-comp-hint>在上面的卡片里点一个组件，这里就能改它的位置与样式</span>' +
              '<button type="button" class="as-btn as-btn-ghost" data-act="comp-reset" disabled>复位这个组件</button></div>' +
            '<div class="sks-comp-grid" data-comp-grid></div>' +
          '</div>' +
          '<div class="sks-tune" data-tune>' +
            '<div class="sks-tune-h"><b>终稿微调</b>' +
              '<span data-tune-hint>AI 终稿值原样保留，这里填的是叠加值，只影响套用；留空即用终稿</span>' +
              '<button type="button" class="as-btn as-btn-ghost" data-act="tune-reset-all">全部复位</button></div>' +
            '<div class="sks-tune-grid" data-tune-grid></div>' +
          '</div>' +
          '<div class="sks-sec">' +
            '<div class="sks-sec-h"><b>4 · 画布与卡片宽度</b><span>套用到长图后生效，编辑预览与导出图一致</span></div>' +
            '<div class="sks-row"><label class="sl-f"><span>卡片左右边距</span>' +
              '<span class="sks-inset-ctl">' +
                '<input type="range" min="0" max="200" step="1" data-fld="insetRange" aria-label="卡片左右边距">' +
                '<input type="number" min="0" max="200" step="1" data-fld="insetNum" aria-label="卡片左右边距像素">' +
                '<em>px</em>' +
              '</span></label></div>' +
            '<div class="sks-row"><label class="sl-f"><span>预览底色</span>' +
              '<span class="sks-bg-ctl">' +
                '<input type="color" data-fld="bgPicker" aria-label="画布背景色取色器">' +
                '<input type="text" maxlength="7" spellcheck="false" data-fld="bgHex" aria-label="画布背景色色值">' +
                '<button type="button" class="as-btn as-btn-ghost" data-act="eyedropper">吸管取色</button>' +
              '</span></label></div>' +
            '<div class="sks-row sks-bg-swatches" data-swatches></div>' +
            '<div class="sks-canvas-pv" data-canvas-pv><i data-canvas-card></i></div>' +
            '<div class="sks-tip">边距 = 卡片左右边界到画布边缘的距离（画布宽 1080px，可直接输入数字），这条会写进风格；预览底色只用于这里的示意预览，长图页面底色由文稿自己决定，套用不会覆盖。</div>' +
          '</div>' +
          '<div class="sks-sec">' +
            '<div class="sks-sec-h"><b>5 · 起名保存</b></div>' +
            '<div class="sks-row"><label class="sl-f"><span>风格名称</span><input type="text" data-fld="name" maxlength="24" placeholder="例如：红利智航Q2"></label></div>' +
            '<div class="sks-row"><label class="sl-f"><span>一句话描述</span><input type="text" data-fld="desc" maxlength="60" placeholder="可选"></label></div>' +
            '<div class="sks-tip">样式图会完整保留原图的渐变、丝带标题、折角 / 斜纹 / 角饰、反白文字和底部色带，只把正文、数据、图表换成内容槽。套用时你的文稿会自动填进对应区域，卡片高度随内容自适应。</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var stage = body.querySelector('[data-stage]');
    var slotCount = body.querySelector('[data-slot-count]');
    var slotsBox = body.querySelector('[data-slots]');

    /* ---------------- 画布级布局：卡片左右边距 + 画布背景色 ---------------- */
    var insetRange = body.querySelector('[data-fld="insetRange"]');
    var insetNum = body.querySelector('[data-fld="insetNum"]');
    var bgPicker = body.querySelector('[data-fld="bgPicker"]');
    var bgHex = body.querySelector('[data-fld="bgHex"]');
    var swatchBox = body.querySelector('[data-swatches]');
    var canvasPv = body.querySelector('[data-canvas-pv]');
    var canvasCard = body.querySelector('[data-canvas-card]');

    function paintLayout() {
      var inset = clampNum(layout.cardInsetX, 0, 200, 40);
      layout.cardInsetX = inset;
      if (insetRange && Number(insetRange.value) !== inset) insetRange.value = String(inset);
      if (insetNum && Number(insetNum.value) !== inset) insetNum.value = String(inset);
      var bg = hexOr(layout.canvasBg, '#FFFFFF');
      layout.canvasBg = bg;
      if (bgPicker && String(bgPicker.value).toUpperCase() !== bg) bgPicker.value = bg.toLowerCase();
      if (bgHex && String(bgHex.value).toUpperCase() !== bg) bgHex.value = bg;
      /* 示意预览：画布宽 1080px，边距按同比例换算成百分比 */
      if (canvasPv) {
        canvasPv.style.background = bg;
        canvasPv.style.paddingLeft = (inset / 1080 * 100).toFixed(3) + '%';
        canvasPv.style.paddingRight = (inset / 1080 * 100).toFixed(3) + '%';
      }
      if (canvasCard) {
        canvasCard.style.background = (cards.hot.tokens && cards.hot.tokens.card) || sk.hotBg || sk.card;
      }
      if (swatchBox) {
        swatchBox.querySelectorAll('[data-swatch]').forEach(function (b) {
          b.classList.toggle('is-on', String(b.getAttribute('data-swatch')).toUpperCase() === bg);
        });
      }
    }

    function setInset(v) {
      layout.cardInsetX = clampNum(v, 0, 200, 40);
      paintLayout();
      refreshPreview();
    }
    function setBg(v) {
      layout.canvasBg = hexOr(v, layout.canvasBg);
      paintLayout();
      refreshPreview();
    }

    if (swatchBox) {
      swatchBox.innerHTML = BG_SWATCHES.map(function (c) {
        return '<button type="button" class="sks-swatch" data-swatch="' + c + '" title="' + c + '" style="background:' + c + '"></button>';
      }).join('');
      swatchBox.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('[data-swatch]');
        if (b) setBg(b.getAttribute('data-swatch'));
      });
    }
    if (insetRange) insetRange.addEventListener('input', function () { setInset(insetRange.value); });
    if (insetNum) {
      insetNum.addEventListener('input', function () {
        if (insetNum.value === '') return;
        setInset(insetNum.value);
      });
      insetNum.addEventListener('blur', function () { setInset(insetNum.value); });
    }
    if (bgPicker) bgPicker.addEventListener('input', function () { setBg(bgPicker.value); });
    if (bgHex) {
      bgHex.addEventListener('input', function () {
        var v = String(bgHex.value || '').trim();
        if (/^#?[0-9a-fA-F]{6}$/.test(v)) setBg(v.charAt(0) === '#' ? v : '#' + v);
      });
      bgHex.addEventListener('blur', function () {
        var v = String(bgHex.value || '').trim();
        setBg(v.charAt(0) === '#' ? v : '#' + v);
      });
    }
    var dropBtn = body.querySelector('[data-act="eyedropper"]');
    if (dropBtn) {
      dropBtn.addEventListener('click', function () {
        if (!window.EyeDropper) { toast('当前浏览器不支持吸管取色，请用左侧取色器或直接输入色值'); return; }
        try {
          new window.EyeDropper().open().then(function (r) {
            if (r && r.sRGBHex) setBg(r.sRGBHex);
          }).catch(function () {});
        } catch (e) { toast('吸管取色没有启动，请用左侧取色器'); }
      });
    }
    paintLayout();

    function stateText(kind, text) {
      var el = body.querySelector('[data-state="' + kind + '"]');
      if (el) el.textContent = text;
    }

    /* 编辑模式：回填已有数据，让两张皮和头图直接可见、可继续编辑 */
    if (editing) {
      body.querySelector('[data-fld="name"]').value = editStyle.name || '';
      body.querySelector('[data-fld="desc"]').value = editStyle.desc || '';
      if (savedHeroUrl) {
        var himg = body.querySelector('[data-hero-img]');
        himg.src = savedHeroUrl; himg.hidden = false;
        body.querySelector('[data-hero-hint]').hidden = true;
        body.querySelector('[data-act="crop"][data-target="hero"]').disabled = false;
      }
      ['hot', 'normal'].forEach(function (kind) {
        var c = cards[kind];
        if (!c.html) return;
        var im = body.querySelector('[data-' + kind + '-img]');
        if (im) { im.hidden = true; }
        var hint = body.querySelector('[data-' + kind + '-hint]');
        if (hint) { hint.textContent = '已载入保存的卡片皮，可直接在右侧编辑'; hint.hidden = false; }
        body.querySelector('[data-act="crop"][data-target="' + kind + '"]').disabled = false;
        var cbtn = body.querySelector('[data-act="confirm"][data-kind="' + kind + '"]');
        cbtn.disabled = false; cbtn.textContent = '已确认 ✓'; cbtn.classList.add('is-done');
        stateText(kind, '已载入保存的卡片皮，可编辑后重新确认、保存修改');
      });
    }

    function repaintSlots() {
      var c = cards[curKind];
      /* 以最终 HTML 里真实存在的 [data-fslot] 为准，不再只信第 1 步 JSON 的 w，
         避免出现「已接上 1 / 2 个标题区」但实际槽位都在的误报。 */
      var actual = (window.PushSkinLive && window.PushSkinLive.scanSlots)
        ? window.PushSkinLive.scanSlots(c.html)
        : {};
      var got = SLOT_KEYS.filter(function (k) {
        if (actual[k]) return true;
        if (c.html) return false;
        var v = c.slots && c.slots[k];
        return !!(v && Number(v.w) > 0);
      });
      var titleOk = got.indexOf('floorTitle') >= 0 ? 1 : 0;
      var title2Ok = got.indexOf('floorTitle2') >= 0 ? 1 : 0;
      var subOk = got.indexOf('floorSub') >= 0 ? 1 : 0;
      var bodyOk = got.indexOf('floorBody') >= 0 ? 1 : 0;
      slotCount.textContent = '标题槽 ' + (titleOk + title2Ok + subOk) + ' / 3 · 正文区 ' + (bodyOk ? '已接好' : '缺失');
      slotsBox.innerHTML = SLOTS.map(function (s) {
        var ok = got.indexOf(s.key) >= 0;
        return '<span class="sks-slot ' + (ok ? 'is-ok' : '') + '">' + esc(s.cn) + '</span>';
      }).join('');
    }

    /* ---------------- 终稿微调：AI 终稿 / 你设 / 生效 三值 ---------------- */
    var TUNE_FIELDS = [
      { k: 'fs', label: '字号', num: true, unit: 'px' },
      { k: 'tsx', label: '字宽', full: '文字横向缩放（%，与丝带互不影响）', num: true, unit: '%' },
      { k: 'tsy', label: '字高', full: '文字纵向缩放（%，与丝带互不影响）', num: true, unit: '%' },
      { k: 'color', label: '颜色', num: false },
      { k: 'padX', label: '左右', full: '左右内边距', num: true, unit: 'px' },
      { k: 'padY', label: '上下', full: '上下内边距', num: true, unit: 'px' },
      { k: 'mt', label: '上距', full: '上间距', num: true, unit: 'px' }
    ];
    var tuneGrid = body.querySelector('[data-tune-grid]');
    var editorHint = body.querySelector('[data-editor-hint]');

    function tuneBaseValues(c) {
      var out = {};
      SLOT_KEYS.forEach(function (k) {
        out[k] = (window.PushSkinLive && window.PushSkinLive.readSlotStyle && c.html)
          ? window.PushSkinLive.readSlotStyle(c.html, k) : {};
      });
      return out;
    }

    /* ---------------- 只有一个预览框：套用测试即编辑 ----------------
       用长图自己的渲染器，把真实组件灌进这张皮里 —— 与保存后套用到文稿上
       完全是同一条链路。可以在下面加减组件，看卡片中间区域是否顺着向下
       延伸；点某个组件就能调它的位置与样式，改完立刻重画。
       皮本身要挪位置就直接在预览里双击它拖动，没有单独的「调形状」模式。 */
    function stageInnerW() {
      var w = stage.clientWidth || 720;
      return Math.max(240, w - 24);
    }

    /* 套用测试只放 5 个基础组件：楼层大标题 / 楼层小标题 / 正文 / 图片占位 / 风险提示·数据来源 */
    var TEST_BASIC = ['heading-xl', 'heading-l', 'text-body', 'image-slot', 'source-s'];
    var TEST_DEFAULT = TEST_BASIC.slice();
    var LONG_TEXT = '压力测试：这一段故意写得很长，用来检查卡片中间区域能不能顺着内容向下延伸，' +
      '头尾的丝带、边框和底部注脚栏会不会走样。\n' +
      '第二段：截至 2026 年 11 月，中证500指数近一年上涨 18.6%，增强策略同期超额收益 3.2 个百分点，' +
      '市场成交活跃度同步回暖，中小盘风格相对占优。\n' +
      '第三段：如果这段文字被挤到卡片边缘、或者卡片没有跟着变高，就说明这张皮还需要再调。';

    function testList(c) {
      if (!c.test) c.test = TEST_DEFAULT.slice();
      return c.test;
    }

    function compDef(tpl) {
      var T = window.PushTpl;
      var comp = T && T.compMap && T.compMap[tpl];
      var content = {};
      if (comp && typeof comp.def === 'function') {
        try { content = comp.def() || {}; } catch (e) { content = {}; }
      }
      return { comp: comp, content: content };
    }

    function testBlocks(c) {
      return testList(c).map(function (item, i) {
        var tpl = typeof item === 'string' ? item : item.tpl;
        var d = compDef(tpl);
        var content = d.content;
        if (typeof item === 'object' && item.long) {
          content = {};
          Object.keys(d.content).forEach(function (k) { content[k] = d.content[k]; });
          content.text = LONG_TEXT;
        }
        return { id: 'sks-tb' + i, tpl: tpl, span: 100, content: content, style: {} };
      });
    }

    function testStyle(c, kind) {
      var rp = { v: 6, layout: { cardInsetX: layout.cardInsetX }, skins: {} };
      rp.skins[kind] = {
        html: c.html, w: c.w, h: c.h,
        tune: c.tune || {}, rules: c.rules || {}, confirmed: true
      };
      /* 与保存后的风格同构：custom 皮肤 + 顶层 replica，渲染器走同一条读取路径 */
      var st = skinStyle(sk);
      st.key = '__sks_test';
      st.name = '套用测试';
      st.replica = rp;
      return st;
    }

    function markSelected() {
      var c = cards[curKind];
      stage.querySelectorAll('.is-sks-sel').forEach(function (el) { el.classList.remove('is-sks-sel'); });
      if (!c.sel) return;
      stage.querySelectorAll('[data-tpl="' + c.sel + '"]').forEach(function (el) {
        el.classList.add('is-sks-sel');
      });
    }

    /* ---------------- 独立缩放：丝带（装饰）与文字分开，X / Y 不必等比 ----------------
       预览里双击一个皮元素就选中它：
         · 双击丝带 / 装饰 → 拖动仍可移位，顶部缩放条改它的 X / Y（写进皮源码内联 scale）；
         · 双击标题文字     → 只缩文字层（写进 tune[槽].tsx / tsy），丝带不动。
       槽容器被缩放时，渲染端会让文字层反向抵消，所以两者互不影响。 */
    var scaleSel = null; /* { type:'deco', path, label } | { type:'text', slot } */
    var scaleBar = body.querySelector('[data-scalebar]');
    var scaleBarFor = null; /* 当前缩放条绑定的是哪一次选中，避免重复重建把输入焦点弄丢 */

    function roundScale(v) { return Math.round(v * 1000) / 1000; }
    function parseScalePct(str) {
      var v = String(str == null ? '' : str).trim().replace(/%/g, '');
      if (v === '') return 100;
      var n = Number(v);
      if (!isFinite(n)) return null;
      return Math.max(10, Math.min(500, Math.round(n * 10) / 10));
    }
    function scaleSelValue() {
      var c = cards[curKind];
      if (!scaleSel || !c) return { x: 100, y: 100 };
      if (scaleSel.type === 'text') {
        var t = (c.tune && c.tune[scaleSel.slot]) || {};
        var tx = Number(t.tsx), ty = Number(t.tsy);
        return {
          x: (isFinite(tx) && tx > 0) ? tx : 100,
          y: (isFinite(ty) && ty > 0) ? ty : 100
        };
      }
      var PSL = window.PushSkinLive;
      var sc = (PSL && PSL.srcScale && c.html) ? PSL.srcScale(c.html, scaleSel.path) : { x: 1, y: 1 };
      return { x: Math.round(sc.x * 1000) / 10, y: Math.round(sc.y * 1000) / 10 };
    }
    function setScaleSelValue(xPct, yPct) {
      var c = cards[curKind];
      if (!scaleSel || !c || !c.html) return;
      if (scaleSel.type === 'text') {
        c.tune = c.tune || {};
        c.tune[scaleSel.slot] = c.tune[scaleSel.slot] || {};
        if (Math.abs(xPct - 100) < 0.05) delete c.tune[scaleSel.slot].tsx;
        else c.tune[scaleSel.slot].tsx = xPct;
        if (Math.abs(yPct - 100) < 0.05) delete c.tune[scaleSel.slot].tsy;
        else c.tune[scaleSel.slot].tsy = yPct;
        if (!Object.keys(c.tune[scaleSel.slot]).length) delete c.tune[scaleSel.slot];
        markDraft();
        renderTune();
        refreshPreview();
        return;
      }
      var PSL = window.PushSkinLive;
      if (!PSL || !PSL.srcPatch) return;
      var sx = xPct / 100, sy = yPct / 100;
      var next = PSL.srcPatch(c.html, scaleSel.path, function (node) {
        if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) {
          node.style.removeProperty('scale');
        } else {
          node.style.setProperty('scale', roundScale(sx) + ' ' + roundScale(sy));
        }
      });
      if (next && next !== c.html) {
        c.html = next;
        markDraft();
        refreshPreview();
      }
    }
    function highlightScaleSel() {
      stage.querySelectorAll('[data-sks-scale-hl]').forEach(function (el) {
        el.style.outline = el.getAttribute('data-sks-scale-old') || '';
        el.removeAttribute('data-sks-scale-hl');
        el.removeAttribute('data-sks-scale-old');
      });
      if (!scaleSel) return;
      var el = null;
      if (scaleSel.type === 'text') {
        var slotEl = stage.querySelector('[data-fslot="' + scaleSel.slot + '"]');
        if (slotEl) {
          for (var i = 0; i < slotEl.children.length; i++) {
            if (slotEl.children[i].getAttribute('data-skin-text') === '1') { el = slotEl.children[i]; break; }
          }
          if (!el) el = slotEl;
        }
      } else {
        el = stage.querySelector('[data-skin-src="' + scaleSel.path + '"]');
      }
      if (!el) return;
      el.setAttribute('data-sks-scale-old', el.style.outline || '');
      el.setAttribute('data-sks-scale-hl', '1');
      el.style.outline = '2px dashed #0969da';
    }
    function renderScaleBar(force) {
      if (!scaleBar) return;
      var c = cards[curKind];
      if (!scaleSel || !c || !c.html) {
        scaleBar.hidden = true;
        scaleBar.innerHTML = '';
        scaleBarFor = null;
        return;
      }
      var key = scaleSel.type === 'text'
        ? ('text|' + curKind + '|' + scaleSel.slot)
        : ('deco|' + curKind + '|' + scaleSel.path);
      if (!force && scaleBarFor === key) return;
      scaleBarFor = key;
      var val = scaleSelValue();
      var label = scaleSel.type === 'text'
        ? (slotCn(scaleSel.slot) + ' · 文字')
        : (scaleSel.label || '丝带 / 装饰');
      scaleBar.hidden = false;
      scaleBar.innerHTML =
        '<b>已选中：' + esc(label) + '</b>' +
        '<span class="sks-scale-tip">' +
          (scaleSel.type === 'text'
            ? '只缩文字，丝带不动；X / Y 可分别调，不必等比'
            : '只缩丝带 / 装饰，文字不动；X / Y 可分别调，不必等比') +
        '</span>' +
        '<label>X<input type="text" data-scale-x value="' + esc(String(val.x)) + '" placeholder="100"><em>%</em></label>' +
        '<label>Y<input type="text" data-scale-y value="' + esc(String(val.y)) + '" placeholder="100"><em>%</em></label>' +
        '<button type="button" class="as-btn as-btn-ghost" data-scale-reset>复位 100%</button>' +
        '<button type="button" class="as-btn as-btn-ghost" data-scale-close>取消选中</button>';
      var ix = scaleBar.querySelector('[data-scale-x]');
      var iy = scaleBar.querySelector('[data-scale-y]');
      function apply() {
        var nx = parseScalePct(ix.value);
        var ny = parseScalePct(iy.value);
        if (nx == null || ny == null) return;
        setScaleSelValue(nx, ny);
      }
      ix.addEventListener('input', apply);
      iy.addEventListener('input', apply);
      scaleBar.querySelector('[data-scale-reset]').addEventListener('click', function () {
        ix.value = '100';
        iy.value = '100';
        setScaleSelValue(100, 100);
      });
      scaleBar.querySelector('[data-scale-close]').addEventListener('click', function () {
        scaleSel = null;
        renderScaleBar(true);
        highlightScaleSel();
      });
    }

    function paintPreview() {
      var c = cards[curKind];
      stage.classList.add('is-preview');
      stage.classList.remove('is-edit');
      if (editorHint) {
        editorHint.textContent = '套用测试：用真实组件试这张皮；双击丝带 / 标题文字可拖动移位、改 X / Y 缩放（不必等比）';
      }
      if (!c.html) {
        if (scaleSel) scaleSel = null;
        renderScaleBar(true);
        stage.innerHTML = '<div class="sks-r4-empty">' +
          (c.busy ? 'AI 正在复刻，请稍候…' : '还没有卡片皮。上传一张【' + KIND_CN[curKind] + '】截图，点「AI 识别并复刻」。') +
          '</div>';
        return;
      }
      var PR = window.PushRender, T = window.PushTpl;
      var fit = Math.min(1, stageInnerW() / 1080);
      if (!PR || !PR.floorHTML || !T || !T.compMap) {
        stage.innerHTML = '<div class="sks-r4-empty">长图渲染器没有加载出来，请刷新页面</div>';
        return;
      }
      var floor = { id: 'sks-tf', tpl: 'floor-card', type: curKind, lock: '', blocks: testBlocks(c) };
      var st = testStyle(c, curKind);
      var host = document.createElement('div');
      host.className = 'push-page is-edit sks-test-page';
      host.setAttribute('data-fstyle', 'custom');
      var vars = T.styleVars ? T.styleVars(st) : '';
      host.setAttribute('style', vars || '');
      if (/--fs-shell-only\s*:/.test(vars)) {
        host.setAttribute('data-fskin', 'shell');
        host.setAttribute('data-fskin-live', '1');
      }
      host.style.width = '1080px';
      host.style.background = hexOr(layout.canvasBg, '#FFFFFF');
      var prevTheme = T.theme ? T.theme() : null;
      var html = '';
      try { html = PR.floorHTML(floor, true, st); } catch (e) { html = ''; }
      if (T.restoreTheme && prevTheme) { try { T.restoreTheme(prevTheme); } catch (e2) {} }
      host.innerHTML = html || '<div class="sks-r4-empty">这张皮没能渲染出来，请重新复刻</div>';
      stage.innerHTML = '';
      var wrap = document.createElement('div');
      wrap.className = 'sks-stcanvas';
      wrap.style.width = Math.round(1080 * fit) + 'px';
      var inner = document.createElement('div');
      inner.style.cssText = 'width:1080px;transform:scale(' + fit + ');transform-origin:top left;';
      inner.appendChild(host);
      wrap.appendChild(inner);
      stage.appendChild(wrap);
      function fitH() {
        /* 骑线丝带 / 顶部装饰会溢到卡片上沿之外（负 top / 负 margin）。
           旧写法只按卡片高度算，溢出的上半截就被舞台容器裁掉。
           这里按「溢出量 − 皮在页面里已有的上边距」算出真正缺的那一截，
           在舞台顶部补等量空白，让丝带完整露出。 */
        var need = 0;
        var live = host.querySelector('[data-skin-live]');
        if (live) {
          var bleed = parseFloat(live.getAttribute('data-skin-bleed')) || 0;
          var top = live.offsetTop || 0;
          need = Math.max(0, bleed - top);
        }
        var h = host.offsetHeight || 0;
        wrap.style.paddingTop = Math.round(need * fit) + 'px';
        if (h > 0) wrap.style.height = Math.round((h + need) * fit) + 'px';
      }
      fitH();
      try { PR.mountIn(host, { meta: {}, floors: [floor] }, true); } catch (e3) {}
      try { PR.fitFree(host); } catch (e4) {}
      fitH();
      setTimeout(fitH, 220);
      setTimeout(fitH, 900);
      /* 内容稳定后（字体换完、图片加载完、图表重排）皮的高度还会变。
         一次性量早了就出现「卡片比舞台高、底部超出画布」。这里盯着 host 的
         尺寸实时重算，不再靠定时器碰运气。 */
      if (window.ResizeObserver) {
        if (stage.__sksRO) { try { stage.__sksRO.disconnect(); } catch (e5) {} }
        try {
          stage.__sksRO = new ResizeObserver(function () { fitH(); });
          stage.__sksRO.observe(host);
        } catch (e6) {}
      }
      if (document.fonts && document.fonts.ready) {
        try { document.fonts.ready.then(function () { fitH(); }, function () {}); } catch (e7) {}
      }
      Array.prototype.forEach.call(host.querySelectorAll('img'), function (im) {
        if (!im.complete) im.addEventListener('load', function () { fitH(); });
      });
      enableDirectEdit(host, fit);
      markSelected();
      highlightScaleSel();
    }

    /* 预览里直接改皮：双击皮上的元素 → 只有它变成可拖动，松手后把位移写回皮源码。
       预览里双击就能直接改，所见即所得；注入的测试内容不能拖。 */
    function enableDirectEdit(host, fit) {
      if (!host || host.__sksDirect) return;
      host.__sksDirect = true;
      host.addEventListener('dblclick', function (e) {
        var pick = pickSkinElAt(e.clientX, e.clientY, host);
        if (!pick) return;
        if (pick.type === 'text') {
          /* 选中标题 / 小标题 / 底栏里的文字层：只缩文字，丝带不动 */
          scaleSel = { type: 'text', slot: pick.slot };
          renderScaleBar(true);
          highlightScaleSel();
          e.preventDefault();
          return;
        }
        var el = pick.el;
        var path = pick.path;
        scaleSel = { type: 'deco', path: path, label: pick.label };
        renderScaleBar(true);
        highlightScaleSel();
        var base = el.style.transform || '';
        /* 渲染时皮里的 px 已经按 k 缩放过；写回源码要换算回设计坐标，否则每次都偏 */
        var kNode = host.querySelector('[data-skin-k]');
        var k = parseFloat(kNode && kNode.getAttribute('data-skin-k')) || 1;
        var sx = e.clientX, sy = e.clientY, dx = 0, dy = 0, moved = false;
        el.style.outline = '2px dashed #0969da';
        function mv(ev) {
          dx = Math.round((ev.clientX - sx) / (fit || 1) * 10) / 10;
          dy = Math.round((ev.clientY - sy) / (fit || 1) * 10) / 10;
          if (dx || dy) moved = true;
          el.style.transform = (base && base !== 'none' ? base + ' ' : '') +
            'translate(' + dx + 'px,' + dy + 'px)';
        }
        function up() {
          document.removeEventListener('mousemove', mv);
          document.removeEventListener('mouseup', up);
          el.style.outline = '';
          if (!moved) { highlightScaleSel(); return; }
          var c = cards[curKind];
          var PSL = window.PushSkinLive;
          if (!c || !c.html || !PSL || !PSL.srcPatch) { highlightScaleSel(); return; }
          var sdx = Math.round(dx / k * 10) / 10;
          var sdy = Math.round(dy / k * 10) / 10;
          var next = PSL.srcPatch(c.html, path, function (node) {
            var t = String(node.style.transform || '');
            if (t === 'none') t = '';
            /* 落点 = 拖之前的位置 + 这一次拖了多少。拖之前的位置里既有皮自带的位移，
               也有以前每一次拖动留下的位移 —— 只能「合并后相加」，不能「替换」。
               替换会把以前的位移整个丢掉，重绘后元素就跳回原处。
               尾部连续的纯 px 位移可以直接相加（平移之间可交换），合成一段写回去；
               皮自带的 translateX(-50%) / translate(-50%,-50%) / rotate 一律不动。 */
            var ox = 0, oy = 0;
            var tail = /(?:\s*translate\(\s*-?[\d.]+px\s*,\s*-?[\d.]+px\s*\))+\s*$/.exec(t);
            if (tail) {
              var re = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px\s*\)/g;
              var mm;
              while ((mm = re.exec(tail[0]))) { ox += parseFloat(mm[1]); oy += parseFloat(mm[2]); }
              t = t.slice(0, tail.index);
            }
            var nx = Math.round((ox + sdx) * 100) / 100;
            var ny = Math.round((oy + sdy) * 100) / 100;
            node.style.transform = (t ? t + ' ' : '') + 'translate(' + nx + 'px,' + ny + 'px)';
          });
          if (next && next !== c.html) {
            c.html = next;
            markDraft();
            refreshPreview();
          } else {
            highlightScaleSel();
          }
        }
        document.addEventListener('mousemove', mv);
        document.addEventListener('mouseup', up);
        e.preventDefault();
      });
    }

    /* 皮里的装饰常写 pointer-events:none（为了不挡内容），直接点不到，
       所以小装饰临时打开命中测试再取点下最上层的皮元素；大块的外壳层保持原样，
       免得它把下面的内容整片挡住。 */
    function pickSkinElAt(x, y, host) {
      /* 正文槽整块不参与拖动：里面是注入的测试组件，拖它等于把整段内容搬走，
         而且它是流式布局，位移会被折算进 margin，视觉上偏得很远。 */
      var bodySlot = host.querySelector('[data-fslot="floorBody"]');
      var bodyHost = host.querySelector('[data-skin-body-host]');
      var list = host.querySelectorAll('[data-skin-src]');
      var saved = [];
      Array.prototype.forEach.call(list, function (n) {
        var r = n.getBoundingClientRect();
        /* 骑线丝带 / 顶部色带可能很宽（>420px），一样要能点中；超过整卡宽或过高的壳层除外 */
        if (r.width > 1080 || r.height > 420) return;
        saved.push([n, n.style.pointerEvents]);
        n.style.pointerEvents = 'auto';
      });
      var hits = [];
      try {
        hits = document.elementsFromPoint ? document.elementsFromPoint(x, y)
          : [document.elementFromPoint(x, y)];
      } catch (e) { hits = []; }
      Array.prototype.forEach.call(saved, function (p) { p[0].style.pointerEvents = p[1]; });
      var top = hits && hits[0];

      /* 1) 点中标题 / 小标题 / 底栏里的文字层 → 返回「文字缩放」目标（丝带不动） */
      for (var j = 0; j < hits.length; j++) {
        var h = hits[j];
        if (!h || h === host || !host.contains(h)) continue;
        var tw = h.closest && h.closest('[data-skin-text]');
        if (!tw) continue;
        if (bodyHost && (bodyHost === tw || bodyHost.contains(tw))) {
          toast('这是测试内容，不能缩放；丝带和标题文字才能调');
          return null;
        }
        var sl = tw.closest && tw.closest('[data-fslot]');
        var sk = sl && sl.getAttribute('data-fslot');
        if (sk && sk !== 'floorBody' && SLOT_KEYS.indexOf(sk) >= 0) {
          return { type: 'text', slot: sk };
        }
        break;
      }
      if (top && top.closest && top.closest('[data-skin-body-host]')) {
        toast('这是测试内容，不能缩放 / 移动；丝带、图标、外框这些装饰才能调');
        return null;
      }
      if (top && bodySlot && (top === bodySlot || bodySlot.contains(top))) {
        toast('正文区不能缩放 / 移动，里面是测试内容；丝带、图标、外框这些装饰才能调');
        return null;
      }
      /* 2) 点在丝带 / 装饰上 → 返回可拖动、可缩放的皮元素（带源码路径） */
      for (var i = 0; i < hits.length; i++) {
        var n = hits[i];
        if (!n || n === host || !host.contains(n)) continue;
        if (!(n.getAttribute && n.getAttribute('data-skin-src') != null)) continue;
        if (n.closest && n.closest('[data-skin-body-host],[data-skin-text]')) continue;
        if (bodySlot && (n === bodySlot || bodySlot.contains(n))) continue;
        if (bodyHost && (n === bodyHost || bodyHost.contains(n))) continue;
        var path = n.getAttribute('data-skin-src');
        if (path === '') continue; /* 卡片根不整张缩放 */
        /* 装下了别的语义槽的外壳层跳过，免得点空白就选中整张卡 */
        if (!n.getAttribute('data-fslot') && n.querySelector('[data-fslot]')) continue;
        var r = n.getBoundingClientRect();
        if (r.width > 1080 || r.height > 420) continue;
        var fslot = n.getAttribute('data-fslot');
        var label = fslot ? (slotCn(fslot) + ' · 丝带 / 装饰') : '丝带 / 装饰';
        return { type: 'deco', el: n, path: path, label: label };
      }
      return null;
    }

    /* 微调改了数值 / 复位 / 确认后都走这里 */
    function refreshPreview() {
      var c = cards[curKind];
      if (!c || !c.html) return;
      paintPreview();
    }

    /* ---------------- 套用测试：加减组件 ---------------- */
    var testListBox = body.querySelector('[data-test-list]');
    var testAddBox = body.querySelector('[data-test-add]');
    var compName = body.querySelector('[data-comp-name]');
    var compHint = body.querySelector('[data-comp-hint]');
    var compGrid = body.querySelector('[data-comp-grid]');
    var compReset = body.querySelector('[data-act="comp-reset"]');

    /* 一类基础组件能调的东西：位置（上距 / 下距 / 内边距 / 宽度 / 左右移 / 上下移）
       与样式（字号 / 文字色 / 对齐 / 底色 / 圆角） */
    var COMP_FIELDS = [
      { k: 'size', label: '字号', num: true, unit: 'px' },
      { k: 'color', label: '文字色', num: false },
      { k: 'align', label: '对齐', num: false, hint: 'left/center/right' },
      { k: 'mt', label: '上距', num: true, unit: 'px' },
      { k: 'mb', label: '下距', num: true, unit: 'px' },
      { k: 'pad', label: '内边距', num: true, unit: 'px' },
      { k: 'span', label: '宽度', num: true, unit: '%' },
      { k: 'dx', label: '左右移', num: true, unit: 'px' },
      { k: 'dy', label: '上下移', num: true, unit: 'px' },
      { k: 'bg', label: '底色', num: false },
      { k: 'radius', label: '圆角', num: true, unit: 'px' }
    ];

    function compLabel(tpl) {
      var T = window.PushTpl;
      var comp = T && T.compMap && T.compMap[tpl];
      return (comp && comp.name) || tpl;
    }

    function tplOf(item) { return typeof item === 'string' ? item : item.tpl; }

    function renderTest() {
      var c = cards[curKind];
      if (!testListBox || !testAddBox) return;
      var list = testList(c);
      testListBox.innerHTML = list.map(function (item, i) {
        var tpl = tplOf(item);
        return '<span class="sks-chip' + (c.sel === tpl ? ' is-on' : '') + '" data-chip="' + i + '" data-tpl="' + esc(tpl) + '">' +
          esc(compLabel(tpl)) + (item && item.long ? '（长）' : '') +
          '<i data-del="' + i + '" title="从测试里去掉">×</i></span>';
      }).join('') || '<span class="sks-test-none">测试里还没有组件，从下面加</span>';
      var T = window.PushTpl;
      var comps = (T && T.components) || [];
      testAddBox.innerHTML =
        '<button type="button" class="sks-add is-stress" data-add-long="text-body">＋长正文（压力测试）</button>' +
        comps.filter(function (cp) { return TEST_BASIC.indexOf(cp.key) >= 0; }).map(function (cp) {
          return '<button type="button" class="sks-add" data-add="' + esc(cp.key) + '">＋' + esc(cp.name || cp.key) + '</button>';
        }).join('');
    }

    function renderComp() {
      if (!compGrid) return;
      var c = cards[curKind];
      compGrid.innerHTML = '';
      if (!c.sel) {
        if (compName) compName.textContent = '组件调整';
        if (compHint) compHint.textContent = '在上面的卡片里点一个组件（或点测试区里的标签），这里就能改它的位置与样式';
        if (compReset) compReset.disabled = true;
        return;
      }
      var tpl = c.sel;
      var r = (c.rules && c.rules[tpl]) || {};
      var base = compDef(tpl).content || {};
      if (compName) compName.textContent = '组件调整 · ' + compLabel(tpl);
      if (compHint) compHint.textContent = '留空 = 用组件默认值；这里改的会写进风格，套用时同类组件都按这套来';
      if (compReset) compReset.disabled = !Object.keys(r).length;
      var row = document.createElement('div');
      row.className = 'sks-tune-row';
      COMP_FIELDS.forEach(function (f) {
        var cell = document.createElement('label');
        cell.className = 'sks-tune-cell';
        var cap = document.createElement('span');
        cap.textContent = f.label;
        cell.title = f.hint || f.label;
        cell.appendChild(cap);
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.spellcheck = false;
        inp.maxLength = 24;
        var cur = r[f.k];
        inp.value = (cur != null && cur !== '') ? String(cur) : '';
        var bv = base[f.k];
        inp.placeholder = f.hint || ((bv != null && bv !== '') ? String(bv) : '—');
        inp.classList.toggle('is-override', inp.value !== '');
        inp.addEventListener('input', function () {
          var v = String(inp.value || '').trim();
          c.rules = c.rules || {};
          c.rules[tpl] = c.rules[tpl] || {};
          if (v === '') delete c.rules[tpl][f.k];
          else c.rules[tpl][f.k] = f.num ? Number(v) : v;
          if (!Object.keys(c.rules[tpl]).length) delete c.rules[tpl];
          inp.classList.toggle('is-override', v !== '');
          if (compReset) compReset.disabled = !(c.rules[tpl] && Object.keys(c.rules[tpl]).length);
          refreshPreview();
        });
        cell.appendChild(inp);
        if (f.unit) {
          var u = document.createElement('em');
          u.textContent = f.unit;
          cell.appendChild(u);
        }
        row.appendChild(cell);
      });
      compGrid.appendChild(row);
    }

    if (testAddBox) {
      testAddBox.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('[data-add],[data-add-long]');
        if (!b) return;
        var c = cards[curKind];
        if (!c.html) { toast('先复刻一张皮，再做套用测试'); return; }
        var long = b.hasAttribute('data-add-long');
        var tpl = long ? b.getAttribute('data-add-long') : b.getAttribute('data-add');
        testList(c).push(long ? { tpl: tpl, long: true } : tpl);
        c.sel = tpl;
        renderTest();
        renderComp();
        refreshPreview();
      });
    }
    if (testListBox) {
      testListBox.addEventListener('click', function (e) {
        var c = cards[curKind];
        var del = e.target.closest && e.target.closest('[data-del]');
        if (del) {
          var ix = Number(del.getAttribute('data-del'));
          var list = testList(c);
          if (ix >= 0 && ix < list.length) list.splice(ix, 1);
          renderTest();
          renderComp();
          refreshPreview();
          return;
        }
        var chip = e.target.closest && e.target.closest('[data-chip]');
        if (chip) {
          c.sel = chip.getAttribute('data-tpl');
          renderTest();
          renderComp();
          markSelected();
        }
      });
    }
    var testResetBtn = body.querySelector('[data-act="test-reset"]');
    if (testResetBtn) {
      testResetBtn.addEventListener('click', function () {
        var c = cards[curKind];
        c.test = TEST_DEFAULT.slice();
        c.sel = '';
        renderTest();
        renderComp();
        refreshPreview();
      });
    }
    if (compReset) {
      compReset.addEventListener('click', function () {
        var c = cards[curKind];
        if (c.sel && c.rules) delete c.rules[c.sel];
        renderComp();
        refreshPreview();
      });
    }
    /* 直接点卡片上的组件选中它 */
    stage.addEventListener('click', function (e) {
      var c = cards[curKind];
      var blk = e.target.closest && e.target.closest('[data-tpl]');
      if (!blk) return;
      c.sel = blk.getAttribute('data-tpl');
      renderTest();
      renderComp();
      markSelected();
    });

    function renderTune() {
      if (!tuneGrid) return;
      var c = cards[curKind];
      var base = tuneBaseValues(c);
      var overrides = 0;
      tuneGrid.innerHTML = '';
      SLOT_KEYS.forEach(function (k) {
        var t = (c.tune && c.tune[k]) || {};
        if (Object.keys(t).length) overrides += 1;
        var row = document.createElement('div');
        row.className = 'sks-tune-row';
        var nm = document.createElement('div');
        nm.className = 'sks-tune-nm';
        nm.textContent = slotCn(k);
        row.appendChild(nm);

        var rst = document.createElement('button');
        rst.type = 'button';
        rst.className = 'sks-tune-rst';
        rst.textContent = '复位';
        rst.hidden = Object.keys(t).length === 0;
        rst.addEventListener('click', function () {
          if (c.tune) delete c.tune[k];
          renderTune();
          refreshPreview();
        });

        TUNE_FIELDS.forEach(function (f) {
          var cell = document.createElement('label');
          cell.className = 'sks-tune-cell';
          var cap = document.createElement('span');
          cap.textContent = f.label;
          cell.title = f.full || f.label;
          cell.appendChild(cap);
          var inp = document.createElement('input');
          inp.type = 'text';
          inp.spellcheck = false;
          inp.maxLength = 24;
          var cur = t[f.k];
          inp.value = (cur != null && cur !== '') ? String(cur) : '';
          var bv = base[k][f.k];
          inp.placeholder = (bv != null && bv !== '') ? String(bv) : '—';
          inp.classList.toggle('is-override', inp.value !== '');
          inp.addEventListener('input', function () {
            var v = String(inp.value || '').trim();
            c.tune = c.tune || {};
            c.tune[k] = c.tune[k] || {};
            if (v === '') delete c.tune[k][f.k];
            else c.tune[k][f.k] = f.num ? Number(v) : v;
            if (!Object.keys(c.tune[k]).length) delete c.tune[k];
            inp.classList.toggle('is-override', v !== '');
            rst.hidden = !(c.tune[k] && Object.keys(c.tune[k]).length);
            if (row._refreshDiff) row._refreshDiff();
            refreshPreview();
          });
          cell.appendChild(inp);
          if (f.unit) {
            var u = document.createElement('em');
            u.textContent = f.unit;
            cell.appendChild(u);
          }
          row.appendChild(cell);
        });
        row.appendChild(rst);
        /* 改过的项把「终稿值 → 你设的值」摊开写在行下，避免只能靠占位字猜 */
        var dif = document.createElement('div');
        dif.className = 'sks-tune-base';
        row.appendChild(dif);
        function refreshDiff() {
          var tt = (c.tune && c.tune[k]) || {};
          var list = [];
          TUNE_FIELDS.forEach(function (f) {
            var cur = tt[f.k];
            if (cur == null || cur === '') return;
            var bv = base[k][f.k];
            list.push(f.label + ' 终稿 ' + (bv != null && bv !== '' ? bv : '—') +
              ' → 你设 ' + cur + (f.unit || ''));
          });
          dif.textContent = list.join(' / ');
        }
        refreshDiff();
        row._refreshDiff = refreshDiff;
        tuneGrid.appendChild(row);
      });
      var hint = body.querySelector('[data-tune-hint]');
      if (hint) {
        hint.textContent = overrides
          ? '已改 ' + overrides + ' 个槽（灰底 = 你设，占位字 = AI 终稿值），可单点或全部复位'
          : 'AI 终稿值原样保留，这里填的是叠加值，只影响套用；留空即用终稿';
      }
      var allBtn = body.querySelector('[data-act="tune-reset-all"]');
      if (allBtn) allBtn.disabled = overrides === 0;
    }

    var resetAllBtn = body.querySelector('[data-act="tune-reset-all"]');
    if (resetAllBtn) {
      resetAllBtn.addEventListener('click', function () {
        cards[curKind].tune = {};
        renderTune();
        refreshPreview();
      });
    }

    function showActive(kind) {
      if (kind && kind !== curKind) curKind = kind;
      scaleSel = null;
      renderScaleBar(true);
      body.querySelectorAll('[data-tab]').forEach(function (b) {
        b.classList.toggle('is-on', b.getAttribute('data-tab') === curKind);
      });
      repaintSlots();
      renderTune();
      renderTest();
      renderComp();
      paintPreview();
    }

    body.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        showActive(b.getAttribute('data-tab'));
      });
    });

    /* 全屏预览：弹窗铺满整屏，舞台按新宽度重算，下面照样可以微调 */
    var fsBtn = body.querySelector('[data-act="stage-fs"]');
    function relayoutStage() {
      var c = cards[curKind];
      if (!c || !c.html) return;
      paintPreview();
    }
    if (fsBtn && modalEl) {
      fsBtn.addEventListener('click', function () {
        var on = modalEl.classList.toggle('is-fs');
        fsBtn.textContent = on ? '退出全屏' : '全屏预览';
        setTimeout(relayoutStage, 40);
      });
    }
    var rsTimer = 0;
    function onWinResize() {
      if (!document.body.contains(d.mask)) { window.removeEventListener('resize', onWinResize); return; }
      clearTimeout(rsTimer);
      rsTimer = setTimeout(relayoutStage, 140);
    }
    window.addEventListener('resize', onWinResize);

    /* 微调某一行时，预览里对应的槽位描边高亮，一眼看出改的是哪块 */
    if (tuneGrid) {
      tuneGrid.addEventListener('focusin', function (e) {
        var row = e.target.closest ? e.target.closest('[data-slot]') : null;
        if (!row) return;
        var el = stage.querySelector('[data-fslot="' + row.getAttribute('data-slot') + '"]');
        if (el) el.classList.add('is-tune-focus');
      });
      tuneGrid.addEventListener('focusout', function () {
        stage.querySelectorAll('.is-tune-focus').forEach(function (el) {
          el.classList.remove('is-tune-focus');
        });
      });
    }

    /* 裁切结果回写：头图 / 两张楼层皮 */
    function applyCrop(target, url, size) {
      var cropState = body.querySelector('[data-crop-state="' + target + '"]');
      if (cropState) cropState.textContent = '已裁切 ' + size.w + '×' + size.h;
      if (target === 'hero') {
        hero.dataUrl = url; hero.w = size.w; hero.h = size.h; hero.changed = true;
        var himg = body.querySelector('[data-hero-img]');
        himg.src = url; himg.hidden = false;
        return;
      }
      var c = cards[target];
      c.dataUrl = url;
      c.sourceUrl = '';
      c.cropped = true;
      c.size = { w: size.w || 1080, h: size.h || 1080 };
      /* 参考图变了，之前的复刻结果作废，逼着重新识别一次 */
      c.html = ''; c.slots = {}; c.tokens = {}; c.fullAnalysis = ''; c.confirmed = false;
      var im = body.querySelector('[data-' + target + '-img]');
      im.src = url; im.hidden = false;
      var confirmBtn = body.querySelector('[data-act="confirm"][data-kind="' + target + '"]');
      confirmBtn.disabled = true;
      confirmBtn.textContent = '确认这张皮';
      confirmBtn.classList.remove('is-done');
      stateText(target, '已裁到卡片本身 ' + c.size.w + '×' + c.size.h + '，可点「AI 识别并复刻」');
      if (curKind === target) showActive();
    }

    body.querySelectorAll('[data-act="crop"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.getAttribute('data-target');
        var cur = target === 'hero' ? hero : cards[target];
        if (!cur.dataUrl) { toast('先上传一张图片'); return; }
        var orig = cur.origUrl;
        openCropper(cur.dataUrl, function (url, size) { applyCrop(target, url, size); },
          orig ? { url: orig.url, w: orig.w, h: orig.h } : null);
      });
    });

    /* 头图上传 */
    var heroFile = body.querySelector('[data-file="hero"]');
    heroFile.addEventListener('change', function () {
      var f = heroFile.files && heroFile.files[0];
      if (!f) return;
      dataUrlOfFile(f).then(function (url) {
        return imgSize(url).then(function (sz) {
          hero.dataUrl = url; hero.w = sz.w; hero.h = sz.h; hero.name = f.name;
          hero.origUrl = { url: url, w: sz.w, h: sz.h };
          var im = body.querySelector('[data-hero-img]');
          im.src = url; im.hidden = false;
          body.querySelector('[data-hero-hint]').hidden = true;
          body.querySelector('[data-act="crop"][data-target="hero"]').disabled = false;
          body.querySelector('[data-crop-state="hero"]').textContent = '';
        });
      }).catch(function (e) { toast('头图读取失败：' + e.message); });
    });

    /* 两张卡片图上传 */
    ['hot', 'normal'].forEach(function (kind) {
      var file = body.querySelector('[data-file="' + kind + '"]');
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        dataUrlOfFile(f).then(function (url) {
          return imgSize(url).then(function (sz) {
            var c = cards[kind];
            c.dataUrl = url;
            c.size = { w: sz.w || 1080, h: sz.h || 1080 };
            c.origUrl = { url: url, w: c.size.w, h: c.size.h };
            c.name = f.name;
            c.sourceUrl = '';
            c.html = ''; c.slots = {}; c.tokens = {}; c.fullAnalysis = ''; c.confirmed = false;
            var im = body.querySelector('[data-' + kind + '-img]');
            im.src = url; im.hidden = false;
            body.querySelector('[data-' + kind + '-hint]').hidden = true;
            body.querySelector('[data-act="crop"][data-target="' + kind + '"]').disabled = false;
            body.querySelector('[data-crop-state="' + kind + '"]').textContent = '';
            body.querySelector('[data-act="confirm"][data-kind="' + kind + '"]').disabled = true;
            stateText(kind, '已上传，可直接点「AI 识别并复刻」；卡外还有背景时再点「裁切图片」');
            if (curKind === kind) showActive();
          });
        }).catch(function (e) { toast(KIND_CN[kind] + '截图读取失败：' + e.message); });
      });
    });

    /* AI 复刻 */
    body.querySelectorAll('[data-act="replicate"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.getAttribute('data-kind');
        var c = cards[kind];
        if (!c.dataUrl) { toast('先上传一张' + KIND_CN[kind] + '截图'); return; }
        if (c.busy) return;
        var oldText = btn.textContent;
        btn.disabled = true;
        btn.textContent = '正在复刻…';
        if (curKind === kind) showActive();
        queuedReplicate(c, kind, function (msg) { stateText(kind, msg); })
          .then(function () {
            btn.disabled = false; btn.textContent = oldText;
            body.querySelector('[data-act="confirm"][data-kind="' + kind + '"]').disabled = false;
            stateText(kind, '复刻完成：可编辑后点「确认这张皮」');
            if (curKind === kind) showActive();
            markDraft();
            toast(KIND_CN[kind] + '卡片皮已复刻');
          })
          .catch(function (e) {
            btn.disabled = false; btn.textContent = oldText;
            stateText(kind, '复刻失败：' + (e.message || e));
            if (curKind === kind) showActive();
            toast('复刻失败：' + (e.message || e));
          });
      });
    });

    /* 确认 */
    body.querySelectorAll('[data-act="confirm"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.getAttribute('data-kind');
        var c = cards[kind];
        if (!c.html) { toast('还没有可确认的卡片皮'); return; }
        c.confirmed = true;
        btn.textContent = '已确认 ✓';
        btn.classList.add('is-done');
        stateText(kind, '已固定，保存后成为风格样式');
        toast(KIND_CN[kind] + '卡片皮已固定');
        /* 终稿值变了（可能刚手动改过），微调面板的基准同步刷新 */
        if (curKind === kind) { renderTune(); refreshPreview(); }
      });
    });

    /* 导出皮源码：把当前这张皮的 HTML 原样存成文件，方便排查复刻结果 */
    body.querySelectorAll('[data-act="dump"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.getAttribute('data-kind');
        var c = cards[kind];
        if (!c || !c.html) { toast('这张皮还没有源码，先点「AI 识别并复刻」'); return; }
        var name = 'skin-' + kind + '.html';
        var blob = new Blob(['<!DOCTYPE html>\n' + c.html], { type: 'text/html;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          URL.revokeObjectURL(url);
          if (a.parentNode) a.parentNode.removeChild(a);
        }, 800);
        toast('已导出 ' + name + '，在浏览器下载目录里');
      });
    });

    /* 底部按钮 */
    var cancel = document.createElement('button');
    cancel.className = 'as-btn as-btn-ghost';
    cancel.type = 'button';
    cancel.textContent = '取消';
    cancel.addEventListener('click', d.close);

    var save = document.createElement('button');
    save.className = 'as-btn as-btn-primary';
    save.type = 'button';
    save.textContent = editing ? '保存修改' : '保存风格';
    save.addEventListener('click', function () {
      var name = String(body.querySelector('[data-fld="name"]').value || '').trim();
      if (!name) { toast('先给风格起个名字'); return; }
      if (!hero.dataUrl) { toast('先上传一张头图'); return; }
      if (!cards.hot.confirmed || !cards.normal.confirmed) {
        toast('请先确认【' + (!cards.hot.confirmed ? KIND_CN.hot : KIND_CN.normal) + '】卡片皮');
        return;
      }
      /* 保存门禁：四个槽必须齐、槽内不许有示例内容、卡外不许留画布底色。
         缺一条就不让保存，避免把「能套上但很丑」的皮存进风格库。 */
      var bad = [];
      ['hot', 'normal'].forEach(function (kind) {
        var c = cards[kind];
        if (!c.html) { bad.push(KIND_CN[kind] + '：还没有复刻结果'); return; }
        if (window.PushSkinLive && window.PushSkinLive.sanitize) {
          c.html = window.PushSkinLive.sanitize(c.html);
        }
        var found = (window.PushSkinLive && window.PushSkinLive.scanSlots)
          ? window.PushSkinLive.scanSlots(c.html) : {};
        var miss = ['floorTitle', 'floorBody'].filter(function (k) { return !found[k]; });
        if (miss.length) {
          bad.push(KIND_CN[kind] + ' 缺 ' + miss.map(function (k) { return slotCn(k); }).join(' / ') + ' 槽');
        }
      });
      if (bad.length) {
        toast('还不能保存：' + bad.join('；') + '（点「AI 识别并复刻」重新生成即可补齐）');
        return;
      }
      save.disabled = true;
      save.textContent = '正在保存…';
      var heroName = hero.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 20) || (name + ' 头图');
      /* 编辑模式：头图若仍是已保存 URL（没重新上传 / 裁切），直接复用，不重复上传 */
      var heroUpload = (editing && hero.dataUrl && hero.dataUrl.indexOf('data:') !== 0)
        ? Promise.resolve(hero.dataUrl)
        : saveAsset(hero.dataUrl, heroName);
      heroUpload.then(function (url) {
        hero.assetUrl = url;
        /* 两张参考原图也要留存：精装套用与「裁参考原图」都要用。
           已经是素材 URL 的（编辑且没换图）不重复上传。 */
        return Promise.all(['hot', 'normal'].map(function (kind) {
          var c = cards[kind];
          if (!c.dataUrl) return Promise.resolve(c.sourceUrl || '');
          if (String(c.dataUrl).indexOf('data:') !== 0) {
            c.sourceUrl = c.dataUrl;
            return Promise.resolve(c.dataUrl);
          }
          return saveAsset(c.dataUrl, name + '·' + KIND_CN[kind] + '参考原图').then(function (u) {
            c.sourceUrl = u;
            return u;
          });
        })).then(function () { return url; });
      }).then(function (url) {
        /* 两张皮的 tokens 合并进现有 custom 皮肤，保证套皮链路不变 */
        mergeTokens(sk, cards.hot.tokens || {});
        sk.hotBg = (cards.hot.tokens && cards.hot.tokens.card) || sk.card;
        sk.normalBg = (cards.normal.tokens && cards.normal.tokens.card) || sk.card;
        var desc = String(body.querySelector('[data-fld="desc"]').value || '').trim() || sk.desc || '头图 + 两张楼层卡片皮';
        var st = skinStyle(sk);
        /* 编辑模式沿用原 key，服务端 upsert 覆盖同一条，不产生重复风格 */
        st.key = editing ? editStyle.key : ('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
        st.name = name;
        st.desc = desc;
        st.badge = '热点直击';
        st.category = '通用';
        st.types = {
          hero: '复刻头图 · 整张成品图',
          hot: '热点楼层卡片皮 · 完整骨架 + 四槽',
          normal: '普通楼层卡片皮 · 完整骨架 + 四槽'
        };
        /* 保留该风格已配置的文字样式，避免皮重存时把 typo 覆盖丢掉 */
        if (editing && editStyle.typo && typeof editStyle.typo === 'object') {
          st.typo = JSON.parse(JSON.stringify(editStyle.typo));
        }
        function packCard(kind) {
          var c = cards[kind];
          /* 卡外背景不再采集：页面底色只由文稿自己的画布背景决定，
             皮只负责卡片本身，避免把参考图里的页面底色套到长图上。 */
          return {
            html: c.html, w: c.w, h: c.h,
            tokens: c.tokens || {}, slots: c.slots || {}, tune: c.tune || {}, rules: c.rules || {},
            sourceName: c.name || '',
            sourceUrl: c.sourceUrl || '',
            sourceW: (c.size && c.size.w) || 0,
            sourceH: (c.size && c.size.h) || 0,
            fullAnalysis: c.fullAnalysis || '',
            desc: (c.tokens && c.tokens.desc) || ''
          };
        }
        st.replica = {
          v: 6,
          hero: { assetUrl: url, w: hero.w, h: hero.h, name: heroName },
          skins: { hot: packCard('hot'), normal: packCard('normal') },
          layout: { cardInsetX: layout.cardInsetX },
          rules: [
            '头图：整张替换',
            '热点卡片皮：' + (packCard('hot').desc || 'AI 复刻卡片外壳'),
            '普通卡片皮：' + (packCard('normal').desc || 'AI 复刻卡片外壳'),
            '样式图：只复刻卡片本身（四槽齐全、卡内无示例内容、卡外无背景）',
            '画布：左右边距 ' + layout.cardInsetX + 'px · 页面底色由文稿自己决定',
            '配色：页面 ' + sk.page + ' / 卡片 ' + sk.card + ' / 主色 ' + sk.tone + ' / 强调 ' + sk.accent
          ]
        };
        return postJson('/api/push/styles', { style: st }).then(function () { return st; });
      }).then(function (st) {
        d.close();
        clearDraft();
        toast('风格「' + st.name + '」已' + (editing ? '更新' : '保存'));
        var T = window.PushTpl;
        if (T && typeof T.loadStyles === 'function') {
          T.loadStyles(function () {
            if (window.StyleLib && window.StyleLib.refresh) window.StyleLib.refresh();
          }, true);
        } else if (window.StyleLib && window.StyleLib.refresh) {
          window.StyleLib.refresh();
        }
        if (window.PUSH && window.PUSH.reloadStyles) window.PUSH.reloadStyles();
      }).catch(function (e) {
        save.disabled = false;
        save.textContent = '保存风格';
        toast('保存失败：' + (e.message || e));
      });
    });

    d.foot.appendChild(cancel);
    d.foot.appendChild(save);

    /* ---------------- 草稿：没保存就退出，回来内容还在 ---------------- */
    var DRAFT_KEY = 'momopet.skin.draft.v1';
    var draftDirty = false;
    var draftTimer = 0;
    function draftCard(c) {
      return {
        dataUrl: c.dataUrl, sourceUrl: c.sourceUrl, w: c.w, h: c.h, size: c.size, name: c.name,
        html: c.html, tokens: c.tokens, slots: c.slots, tune: c.tune, rules: c.rules,
        fullAnalysis: c.fullAnalysis, cropped: c.cropped, confirmed: c.confirmed,
        test: c.test, origUrl: c.origUrl
      };
    }
    function writeDraft() {
      draftDirty = false;
      if (!document.body.contains(d.mask)) return;
      var payload = {
        v: 1, ts: Date.now(), editingKey: editing ? editStyle.key : '', curKind: curKind,
        name: String(body.querySelector('[data-fld="name"]').value || ''),
        desc: String(body.querySelector('[data-fld="desc"]').value || ''),
        layout: { cardInsetX: layout.cardInsetX, canvasBg: layout.canvasBg },
        hero: {
          dataUrl: hero.dataUrl, assetUrl: hero.assetUrl, w: hero.w, h: hero.h,
          name: hero.name, origUrl: hero.origUrl, changed: hero.changed
        },
        cards: { hot: draftCard(cards.hot), normal: draftCard(cards.normal) }
      };
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(payload)); } catch (e) { /* 图片太大存不下就放弃 */ }
    }
    function clearDraft() {
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* noop */ }
    }
    function readDraft() {
      try {
        var s = localStorage.getItem(DRAFT_KEY);
        var o = s ? JSON.parse(s) : null;
        return o && o.v === 1 ? o : null;
      } catch (e) { return null; }
    }
    function applyDraft(dr) {
      if (dr.name) body.querySelector('[data-fld="name"]').value = dr.name;
      if (dr.desc) body.querySelector('[data-fld="desc"]').value = dr.desc;
      if (dr.layout) {
        layout.cardInsetX = clampNum(dr.layout.cardInsetX, 0, 200, layout.cardInsetX);
        layout.canvasBg = hexOr(dr.layout.canvasBg, layout.canvasBg);
        paintLayout();
      }
      if (dr.hero && dr.hero.dataUrl) {
        hero.dataUrl = dr.hero.dataUrl;
        hero.assetUrl = dr.hero.assetUrl || '';
        hero.w = Number(dr.hero.w) || 0;
        hero.h = Number(dr.hero.h) || 0;
        hero.name = dr.hero.name || '';
        hero.origUrl = dr.hero.origUrl || null;
        hero.changed = !!dr.hero.changed;
        var himg = body.querySelector('[data-hero-img]');
        himg.src = hero.dataUrl; himg.hidden = false;
        body.querySelector('[data-hero-hint]').hidden = true;
        body.querySelector('[data-act="crop"][data-target="hero"]').disabled = false;
      }
      ['hot', 'normal'].forEach(function (kind) {
        var dc = dr.cards && dr.cards[kind];
        if (!dc) return;
        var c = cards[kind];
        ['dataUrl', 'sourceUrl', 'name', 'html', 'fullAnalysis'].forEach(function (k) {
          if (dc[k] != null && dc[k] !== '') c[k] = dc[k];
        });
        c.w = Number(dc.w) || c.w;
        c.h = Number(dc.h) || c.h;
        if (dc.size) c.size = dc.size;
        if (dc.tokens) c.tokens = dc.tokens;
        if (dc.slots) c.slots = dc.slots;
        if (dc.tune) c.tune = dc.tune;
        if (dc.rules) c.rules = dc.rules;
        if (dc.test) c.test = dc.test;
        if (dc.origUrl) c.origUrl = dc.origUrl;
        c.cropped = !!dc.cropped;
        c.confirmed = !!dc.confirmed;
        if (c.dataUrl) {
          var im = body.querySelector('[data-' + kind + '-img]');
          if (im) { im.src = c.dataUrl; im.hidden = false; }
          var hint = body.querySelector('[data-' + kind + '-hint]');
          if (hint) hint.hidden = true;
          var cropBtn = body.querySelector('[data-act="crop"][data-target="' + kind + '"]');
          if (cropBtn) cropBtn.disabled = false;
        }
        if (c.html) {
          var cbtn = body.querySelector('[data-act="confirm"][data-kind="' + kind + '"]');
          if (cbtn) {
            cbtn.disabled = false;
            if (c.confirmed) { cbtn.textContent = '已确认 ✓'; cbtn.classList.add('is-done'); }
          }
          stateText(kind, '已恢复上次没保存的草稿，可继续编辑');
        }
      });
      if (dr.curKind === 'hot' || dr.curKind === 'normal') curKind = dr.curKind;
    }

    var draft0 = readDraft();
    if (draft0 && String(draft0.editingKey || '') === (editing ? editStyle.key : '')) {
      applyDraft(draft0);
      setTimeout(function () { toast('已恢复上次没保存的草稿'); }, 60);
    }
    /* 任何改动都标脏，2 秒后落一次草稿；弹窗关掉就停 */
    function markDraft() { draftDirty = true; }
    body.addEventListener('input', markDraft, true);
    body.addEventListener('change', markDraft, true);
    body.addEventListener('click', markDraft, true);
    draftTimer = setInterval(function () {
      if (!document.body.contains(d.mask)) { clearInterval(draftTimer); return; }
      if (draftDirty) writeDraft();
    }, 2000);

    showActive();
  }

  window.StyleSkin = {
    open: open, defaultSkin: defaultSkin, fromReplica: fromReplica,
    previewHTML: previewHTML, previewCard: previewCard, skinStyle: skinStyle,
    SLOTS: SLOTS, SLOT_KEYS: SLOT_KEYS,
    analysisPrompt: analysisPrompt, codePrompt: codePrompt,
    fullAnalysisPrompt: fullAnalysisPrompt, refinePrompt: refinePrompt,
    replicateCard: replicateCard, snapshotSkinHtml: snapshotSkinHtml,
    mergeTokens: mergeTokens, ensureSlots: ensureSlots,
    cropRect: cropRect, openCropper: openCropper
  };
})();
