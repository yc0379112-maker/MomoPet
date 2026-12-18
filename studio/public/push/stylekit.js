/* 推产品 · 风格包：参考长图 AI 复刻（含风格分析） + 灰稿一键套风格
   两段闭环：
   1) 风格复刻（public/stylelib-replica.js）：上传参考长图 → 切楼层 → 逐层复刻 → 统一风格
      → 【分析风格】拆出「风格规范 + 组件级视觉样板」→ 你确认 → 保存为风格包；
   2) 推产品画布里的灰稿 → 选风格 → AI 预判楼层类型与文字角色（你确认）
      → 套用卡片/标题/正文样式（文字保持可编辑）
      → 灰稿里的视觉组件（图表 / 数据卡 / 流程 / 时间轴…）默认交给图像模型美化成图：
         输入 = 灰稿组件实景截图 + 组件完整内容 + 风格里同类组件的样板 + 风格规范 + 目标尺寸；
         生成后做文字 / 数值校验，不通过不许替换进画布；
      → 头图整张出图（文字只取你确认过的那几行）
      → 另存为新文档，原灰稿保留；被美化成位图的组件保留原始内容，可还原、可改完重新生成。

   硬口径：
   - 参考图只提供「画法」，灰稿决定内容、组件数量、顺序和高度；不把参考图当固定坐标模板；
   - 图像模型只做视觉美化，不许编造文案、数字、标签、组件；
   - 凡是会生成图片的处置，都必须你在确认弹窗里逐块亲自选，没有默认预选。 */
(function () {
  'use strict';

  var T = window.PushTpl;
  if (!T) { console.error('[push/stylekit] PushTpl 未加载'); return; }

  var DOC_API = '/api/push/docs/create';
  var ASSET_API = '/api/assets/upload';
  var CSS_ID = 'push-stylekit-css';

  var SAFE_TPL = {
    'heading-xl': 1, 'heading-l': 1, 'text-body': 1, 'source-s': 1,
    'insight-quote': 1, 'style-text': 1, 'spacer': 1, 'divider': 1,
    'image-free': 1, 'image-slot': 1, 'style-img-round': 1
  };

  /* ============================== 通用工具 ============================== */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function clone(o) {
    try { return JSON.parse(JSON.stringify(o)); } catch (e) { return o; }
  }

  function hex(v, def) {
    var s = String(v == null ? '' : v).trim().toUpperCase();
    return /^#[0-9A-F]{3,8}$/.test(s) ? s : (def || '');
  }

  function clamp(v, min, max, def) {
    var n = Number(v);
    if (!isFinite(n)) n = def;
    return Math.max(min, Math.min(max, Math.round(n)));
  }

  function toast(msg) {
    if (window.UI && UI.toast) { UI.toast(msg); return; }
    if (window.PushEditor && PushEditor.toast) { PushEditor.toast(msg); return; }
    var box = document.createElement('div');
    box.className = 'sk-toast';
    box.textContent = msg;
    document.body.appendChild(box);
    requestAnimationFrame(function () { box.classList.add('show'); });
    setTimeout(function () { box.classList.remove('show'); }, 2400);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 3000);
  }

  function postJson(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || j.ok === false) throw new Error((j && (j.error || j.message)) || '请求失败');
      return j;
    });
  }

  function getJson(url) {
    return fetch(url).then(function (r) { return r.json(); });
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(new Error('图片读取失败')); };
      fr.readAsDataURL(blob);
    });
  }

  function fetchBlob(url) {
    return fetch(url).then(function (r) { return r.blob(); });
  }

  function saveAsset(dataUrl, name) {
    return postJson(ASSET_API, { dataBase64: dataUrl, meta: { name: String(name || 'stylekit') } })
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
    var a = s.indexOf('{');
    var b = s.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try { return JSON.parse(s.slice(a, b + 1)); } catch (e2) {}
    }
    throw new Error('AI 返回的不是合法 JSON');
  }

  /* ============================== 弹窗 / 进度 ============================== */

  function injectCss() {
    if (document.getElementById(CSS_ID)) return;
    var style = document.createElement('style');
    style.id = CSS_ID;
    style.textContent = [
      '.sk-desc{font-size:12px;color:#7a8494;line-height:1.6;word-break:break-all;margin-top:2px}',
      '.sk-styles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;max-height:420px;overflow:auto;padding:2px}',
      '.sk-style{border:1px solid #e4e8ef;border-radius:12px;padding:10px;cursor:pointer;background:#fff;transition:border-color .15s,box-shadow .15s}',
      '.sk-style:hover{border-color:#2E7CF6;box-shadow:0 6px 18px rgba(46,124,246,.14)}',
      '.sk-style .sw{display:flex;gap:4px;margin-bottom:8px}',
      '.sk-style .sw i{width:18px;height:18px;border-radius:5px;display:block;border:1px solid rgba(0,0,0,.06)}',
      '.sk-style b{display:block;font-size:13px;color:#1f2329;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.sk-style em{font-style:normal;font-size:11px;color:#8a93a3;display:block;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.sk-tip{font-size:12px;color:#8a93a3;line-height:1.6;margin:8px 0 0}',
      '.sk-busy{padding:26px 10px;text-align:center;color:#5c6675;font-size:13px}',
      '.sk-spin{width:34px;height:34px;border:3px solid #e3ebfa;border-top-color:#2E7CF6;border-radius:50%;margin:0 auto 12px;animation:sk-spin .8s linear infinite}',
      '@keyframes sk-spin{to{transform:rotate(360deg)}}',
      '.sk-preview{display:block;max-width:100%;max-height:56vh;margin:0 auto;border-radius:12px;border:1px solid #e4e8ef;background:#fff}',
      '.sk-note{background:#f6f9ff;border:1px solid #dce8ff;border-radius:10px;padding:10px 12px;font-size:12px;color:#3d5066;line-height:1.7;margin:10px 0}',
      '.sk-summary{font-size:12px;color:#5c6675;line-height:1.7;background:#fafbfd;border:1px solid #eef1f6;border-radius:10px;padding:10px 12px;max-height:150px;overflow:auto;white-space:pre-wrap;word-break:break-all}',
      '.sk-toast{position:fixed;left:50%;bottom:48px;transform:translateX(-50%) translateY(12px);background:rgba(23,32,46,.94);color:#fff;padding:9px 16px;border-radius:9px;font-size:13px;z-index:99999;opacity:0;transition:opacity .2s,transform .2s;pointer-events:none}',
      '.sk-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}',
      '.sk-skel-kind{flex:0 0 auto;font-size:11px;font-weight:600;color:#2E7CF6;background:#eef4ff;border-radius:999px;padding:2px 8px}',
      '.sk-pickleft{font-size:12px;color:#c0392b;font-weight:600;margin-right:auto;align-self:center}',
      /* 灰稿缩略图：真实渲染后等比缩放，不是截图 */
      '.sk-thumb{position:relative;flex:0 0 auto;overflow:hidden;border:1px solid #e4e8ef;border-radius:8px;background:#fff}',
      '.sk-thumb-in{transform-origin:0 0;pointer-events:none}',
      '.sk-thumb .ps-chart{min-height:120px}',
      '.sk-fline{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.sk-fline>b{font-size:12px;color:#5c6675}',
      '.sk-fline select{flex:0 0 118px;border:1px solid #dfe4ec;border-radius:8px;padding:5px 6px;font-size:12px;background:#fff}',
      /* 楼层对照：左边是这一层在灰稿里的实际样子，右边是这一层要你确认的事，序号一一对应 */
      '.sl-modal.is-xl{width:min(1360px,calc(100vw - 32px));max-width:none}',
      '.sk-pairhead{position:sticky;top:-16px;z-index:4;display:grid;grid-template-columns:400px minmax(0,1fr);gap:18px;background:#fff;padding:10px 0 8px;margin-top:2px;border-bottom:1px solid #e8ecf3;font-size:12px;font-weight:700;color:#5c6675}',
      '.sk-pairhead span:last-child{color:#2E7CF6}',
      '.sk-pair{display:grid;grid-template-columns:400px minmax(0,1fr);gap:18px;align-items:start;padding:16px 0 18px;border-bottom:1px dashed #e3e8f0}',
      '.sk-pair:last-child{border-bottom:0}',
      '.sk-pair-l{min-width:0;display:flex;flex-direction:column;gap:8px}',
      '.sk-pair-cap{display:flex;align-items:center;gap:8px;font-size:12px;color:#5c6675}',
      '.sk-pair-cap b{font-size:13px;color:#1f2329}',
      '.sk-pair-cap .as-btn{margin-left:auto;font-size:11px;padding:4px 10px}',
      '.sk-pair-r{position:sticky;top:40px;min-width:0;display:flex;flex-direction:column;gap:10px}',
      '.sk-grp{border:1px solid #e8ecf3;border-radius:12px;padding:10px 12px;background:#fafbfd;display:flex;flex-direction:column;gap:8px}',
      '.sk-grp-h{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;color:#3d4654}',
      '.sk-grp-h em{font-style:normal;font-weight:400;font-size:11px;color:#8a93a3}',
      '.sk-item{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:6px 10px;align-items:center;border:1px solid #e6ebf3;border-radius:10px;padding:8px 10px;background:#fff;transition:border-color .15s,background .15s,box-shadow .15s}',
      '.sk-item.is-hot{border-color:#2E7CF6;background:#f5f9ff;box-shadow:0 0 0 3px rgba(46,124,246,.12)}',
      '.sk-item.is-bad{border-color:#e5484d;background:#fff5f5}',
      '.sk-no{width:22px;height:22px;border-radius:11px;background:#2E7CF6;color:#fff;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center}',
      '.sk-item-head{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}',
      '.sk-item-name{font-size:13px;font-weight:600;color:#1f2329}',
      '.sk-item>select{grid-column:3;justify-self:end}',
      '.sk-item select{border:1px solid #dfe4ec;border-radius:8px;padding:5px 6px;font-size:12px;background:#fff;max-width:250px}',
      '.sk-item .sk-summary{grid-column:2 / -1;margin:0;max-height:64px;font-size:12px;padding:6px 8px}',
      '.sk-item-hint{grid-column:2 / -1;font-size:11px;color:#8a93a3;line-height:1.6}',
      /* 头图文字：逐行照抄的那一格，必须能看见、能改 */
      '.sk-htext{display:flex;flex-direction:column;gap:6px;border:1px solid #e6ebf3;border-radius:10px;padding:9px 10px;background:#fff}',
      '.sk-htext label{font-size:12px;font-weight:700;color:#3d4654}',
      '.sk-htext label em{font-style:normal;font-weight:400;font-size:11px;color:#8a93a3;margin-left:6px}',
      '.sk-htext textarea{width:100%;box-sizing:border-box;border:1px solid #dfe4ec;border-radius:8px;padding:7px 9px;font-size:13px;line-height:1.7;color:#1f2329;resize:vertical;font-family:inherit}',
      '.sk-htext textarea.is-bad{border-color:#e5484d;background:#fff5f5;box-shadow:0 0 0 3px rgba(229,72,77,.14)}',
      '.sk-htext-tip{font-size:11px;color:#8a93a3;line-height:1.6}',
      /* 左侧灰稿上的对应标记：粗描边 + 浮在缩放层之外的序号角标（角标不跟着缩放，否则太小看不见） */
      '.sk-draft .sk-mark{outline:5px solid rgba(46,124,246,.42);outline-offset:3px;border-radius:8px;pointer-events:auto;cursor:pointer}',
      '.sk-draft .sk-mark.is-hot{outline:8px solid #2E7CF6;outline-offset:3px;background:rgba(46,124,246,.10)}',
      '.sk-badge{position:absolute;z-index:6;min-width:20px;height:20px;line-height:20px;padding:0 5px;border-radius:10px;background:#2E7CF6;color:#fff;font-size:11px;font-weight:700;text-align:center;font-style:normal;cursor:pointer;box-shadow:0 2px 6px rgba(46,124,246,.45);pointer-events:auto}',
      '.sk-badge.is-hot{background:#e5484d;box-shadow:0 2px 8px rgba(229,72,77,.5)}',
      '.sk-draft-empty{border:1px dashed #dfe4ec;border-radius:10px;padding:16px;font-size:12px;color:#8a93a3;text-align:center;background:#fafbfd}',
      /* 视觉组件：参照哪一张样板 */
      '.sk-sample{grid-column:2 / -1;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11px;color:#5c6675}',
      '.sk-sample label{font-weight:700;color:#3d4654}',
      '.sk-sample select{border:1px solid #dfe4ec;border-radius:8px;padding:4px 6px;font-size:12px;background:#fff;max-width:260px}',
      '.sk-sample-img{height:44px;max-width:120px;object-fit:contain;border:1px solid #e4e8ef;border-radius:6px;background:#fff}',
      /* 美化结果预览：左边参考图，右边结果 + 校验结论 */
      '.sk-tri{display:grid;grid-template-columns:minmax(0,320px) minmax(0,1fr);gap:16px;align-items:start}',
      '.sk-tri figure{margin:0 0 10px}',
      '.sk-tri figcaption{font-size:11px;color:#8a93a3;margin-bottom:4px}',
      '.sk-tri img{display:block;max-width:100%;border:1px solid #e4e8ef;border-radius:8px;background:#fff}',
      '.sk-tri-out img{max-height:52vh;margin:0 auto}',
      '.sk-check{margin-top:8px;border-radius:8px;padding:8px 10px;font-size:12px;line-height:1.7}',
      '.sk-check.is-ok{border:1px solid #cfe9d8;background:#f1fbf4;color:#1f6b3d}',
      '.sk-check.is-bad{border:1px solid #f3dcc0;background:#fff8ee;color:#9a5a12}',
      '.sk-shot-host{pointer-events:none}',
      '.sk-crowd{display:flex;flex-direction:column;gap:8px;margin-top:12px}',
      '.sk-crowd-item{display:block;width:100%;text-align:left;border:1px solid #dfe4ec;border-radius:10px;padding:10px 12px;background:#fff;cursor:pointer;font:inherit}',
      '.sk-crowd-item:hover{border-color:#2e7cf6;background:#f6f9ff}',
      '.sk-crowd-item b{display:block;font-size:13px;color:#1f2329;margin-bottom:3px}',
      '.sk-crowd-item span{display:block;font-size:12px;color:#5c6675;line-height:1.6}',
      '.sk-crowd-item.is-off{opacity:.5;cursor:not-allowed;background:#f5f6f8}',
      '.sk-crowd-item.is-off:hover{border-color:#dfe4ec;background:#f5f6f8}',
      '@media(max-width:980px){.sk-tri{grid-template-columns:minmax(0,1fr)}}',
      '@media(max-width:980px){.sk-pair,.sk-pairhead{grid-template-columns:minmax(0,1fr)}.sk-pair-r{position:static}}',
      '@media(max-width:680px){.sk-styles{grid-template-columns:repeat(2,minmax(0,1fr))}}'
    ].join('');
    document.head.appendChild(style);
  }

  function openModal(opt) {
    opt = opt || {};
    injectCss();
    var mask = document.createElement('div');
    mask.className = 'sl-mask';
    mask.innerHTML =
      '<div class="sl-modal' + (opt.wide ? ' is-wide' : '') + (opt.xl ? ' is-xl' : '') + '" role="dialog" aria-modal="true">' +
      '<div class="sl-modal-head"><div><b>' + esc(opt.title || '') + '</b>' +
      (opt.desc ? '<p class="sl-modal-sub">' + esc(opt.desc) + '</p>' : '') + '</div>' +
      '<button type="button" class="sl-x" title="关闭">×</button></div>' +
      '<div class="sl-modal-body"></div>' +
      '<div class="sl-modal-foot"></div></div>';
    document.body.appendChild(mask);
    var body = mask.querySelector('.sl-modal-body');
    var foot = mask.querySelector('.sl-modal-foot');
    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      if (typeof opt.onClose === 'function') opt.onClose();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    mask.querySelector('.sl-x').addEventListener('click', close);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) close(); });
    return { mask: mask, body: body, foot: foot, close: close };
  }

  function button(text, primary, ghost) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'as-btn' + (primary ? ' as-btn-primary' : '') + (ghost ? ' as-btn-ghost' : '');
    b.textContent = text;
    return b;
  }

  function busy(title, desc) {
    var d = openModal({ title: title || '处理中…', desc: desc || '' });
    d.body.innerHTML = '<div class="sk-busy"><div class="sk-spin"></div><p class="sk-status">请稍候…</p></div>';
    var p = d.body.querySelector('.sk-status');
    return {
      set: function (t) { if (p) p.textContent = t; },
      close: d.close
    };
  }

  /* 图片生成结果预览：采用 / 重新生成 / 放弃。
     点 × / 按 Esc / 点遮罩都算「放弃」，绝不能把流程挂在这里。 */
  function previewImage(blob, title, hint) {
    return new Promise(function (resolve) {
      var settled = false;
      var d = openModal({
        title: title || '生成结果预览',
        desc: hint || '确认没问题再采用；不满意可以重新生成',
        wide: true,
        onClose: function () { if (!settled) { settled = true; resolve('cancel'); } }
      });
      var url = URL.createObjectURL(blob);
      d.body.innerHTML = '<img class="sk-preview" alt="生成结果">' +
        '<p class="sk-tip">采用后这一块会变成一张位图：<b>文字和数据改不了</b>。原始内容会保留，随时可以还原。</p>';
      d.body.querySelector('img').src = url;
      var cancel = button('放弃');
      var retry = button('重新生成');
      var adopt = button('采用这张', true);
      d.foot.appendChild(cancel);
      d.foot.appendChild(retry);
      d.foot.appendChild(adopt);
      function done(v) {
        if (settled) return;
        settled = true;
        try { URL.revokeObjectURL(url); } catch (e) {}
        d.close();
        resolve(v);
      }
      cancel.addEventListener('click', function () { done('cancel'); });
      retry.addEventListener('click', function () { done('retry'); });
      adopt.addEventListener('click', function () { done('adopt'); });
    });
  }

  function askError(err, title) {
    return new Promise(function (resolve) {
      var settled = false;
      var d = openModal({
        title: title || '生成失败',
        desc: String((err && err.message) || err || '未知错误'),
        onClose: function () { if (!settled) { settled = true; resolve('skip'); } }
      });
      d.body.innerHTML = '<div class="sk-note">可以检查设置里的图像模型与 Key，或先跳过这一项（文字与组件仍会套用风格）。</div>';
      var skip = button('跳过');
      var retry = button('重试', true);
      d.foot.appendChild(skip);
      d.foot.appendChild(retry);
      function done(v) {
        if (settled) return;
        settled = true;
        d.close();
        resolve(v);
      }
      skip.addEventListener('click', function () { done('skip'); });
      retry.addEventListener('click', function () { done('retry'); });
    });
  }

  /* ============================== AI 能力判断 ============================== */

  function textReady() {
    try { return !!(window.Api && Api.isTextReady && Api.isTextReady()); } catch (e) { return false; }
  }

  function imageReady() {
    try {
      var c = window.Api && Api.getConfig ? Api.getConfig() : null;
      return !!(window.Api && Api.generate && c && c.apiKey && c.imageModel);
    } catch (e) { return false; }
  }

  function chat(messages, temperature) {
    if (!window.Api || !Api.chat) return Promise.reject(new Error('AI 接口未加载'));
    return Api.chat({ temperature: temperature == null ? 0.2 : temperature, messages: messages });
  }

  /* 新版「风格复刻」向导（public/stylelib-replica.js）保存的风格里没有 pack，只有 replica。
     而套风格这条链路一直读的是 style.pack —— 字段全空就全走默认值：
     头图退化成纯文生图（完全没有参考图，画出来跟复刻的头图毫无关系），
     楼层卡片的底色 / 标题色 / 正文字号也全是默认，跟复刻出来的风格对不上。
     这层适配把 replica 派生出一份等价的 pack。 */
  function assetUrlOf(html) {
    var m = /<img[^>]*\sdata-asset="([^"]+)"/i.exec(String(html || ''));
    return m ? '/api/assets/file/' + encodeURIComponent(m[1]) : '';
  }

  /* 复刻保存时把每类样板渲染成了一张参考位图（replica.*.ref）。
     这是「图像模型学这一类楼层的参考风格」唯一可靠的参考图来源 ——
     以前只能从 HTML 里找 <img data-asset>，找不到就退回拿头图当参考，画风必然跑偏。 */
  function refUrlOf(node) {
    if (!node) return '';
    if (node.refUrl) return node.refUrl;
    if (node.ref) return '/api/assets/file/' + encodeURIComponent(node.ref);
    return '';
  }

  function packOf(style) {
    if (style && style.pack) return style.pack;
    var rp = style && style.replica;
    if (!rp) return {};
    var uni = rp.unified || {};
    var tk = uni.tokens || style.tokens || {};
    var page = tk.page || '#F4F6FA';
    var card = tk.card || '#FFFFFF';
    var ink = tk.ink || '#1F2329';
    var sub = tk.sub || '#46505F';
    var line = tk.line || '#E2DDD3';
    var tone = tk.tone || style.tone || '#1B5BE0';
    var accent = tk.accent || style.accent || '#2E7CF6';
    var badge = uni.badge || style.badge || tone;
    function cardPack(titleBg) {
      return { bg: card, h2Size: 34, h2Color: ink, titleBg: titleBg, titleColor: '#FFFFFF', bodySize: 24, bodyColor: sub };
    }
    return {
      heroMode: 'image',
      heroRef: refUrlOf(rp.hero) || assetUrlOf(rp.hero && rp.hero.html),
      heroPrompt: String((rp.hero && rp.hero.prompt) || style.desc || '').slice(0, 3000),
      heroScrim: '',
      hot: cardPack(badge),
      normal: cardPack(tone),
      risk: { bg: page, border: line, color: sub, size: 18 },
      components: [],
      notes: String(style.desc || '').slice(0, 2000),
      palette: { page: page, card: card, ink: ink, sub: sub, line: line, tone: tone, accent: accent, series: (tk.series || []) }
    };
  }

  /* 某一类楼层对应的复刻样板图：套风格时生成楼层里的图，要拿【这一类楼层】的样板当参考，
     而不是拿头图当参考（头图的画风跟楼层里的配图往往不是一回事）。 */
  function floorRefOf(style, type) {
    var rp = style && style.replica;
    if (!rp) return packOf(style).heroRef;
    var node = type === 'risk' ? rp.risk : (type === 'hot' ? rp.hot : rp.normal);
    /* 优先用复刻时渲染出来的整层参考图；老风格没有就退回 HTML 里的截原图块；再没有才退回头图 */
    return refUrlOf(node) || assetUrlOf(node && node.html) || packOf(style).heroRef;
  }

  /* 图像模型只认比例字符串：按目标宽高比挑最接近的一档，出来再按精确比例裁 */
  function ratioSize(w, h) {
    var r = (w || 1) / (h || 1);
    if (r >= 1.6) return '16:9';
    if (r >= 1.2) return '4:3';
    if (r >= 0.9) return '1:1';
    if (r >= 0.7) return '3:4';
    return '9:16';
  }

  function generateImage(prompt, style, refs, opt) {
    if (!imageReady()) return Promise.reject(new Error('还没有配置图像模型'));
    var o = opt || {};
    var list = (Array.isArray(refs) ? refs : [refs || packOf(style).heroRef]).filter(Boolean);
    var size = o.size || '';
    if (list.length && Api.edit) {
      return Promise.all(list.map(fetchBlob)).then(function (blobs) {
        return Api.edit(size ? { prompt: prompt, images: blobs, size: size } : { prompt: prompt, images: blobs });
      }).catch(function () {
        return Api.generate(size ? { prompt: prompt, size: size } : { prompt: prompt });
      });
    }
    return Api.generate(size ? { prompt: prompt, size: size } : { prompt: prompt });
  }

  /* ============================== 风格分析结果：规范 + 组件级样板 ==============================
     复刻向导第 7 步存下来的 replica.analysis：
       summary / rules      整套风格怎么画（只写画法，不写文案）
       typeRules            某一类组件在这套风格里长什么样
       comps[]              组件级视觉样板：从参考长图裁出来的真实位图 + 它的类型 / 内容槽位 / 视觉规则 / 提示词
     套风格时，灰稿的每个视觉组件都要先匹配到「同类样板」，再连同灰稿实景和完整内容一起交给图像模型。 */

  function analysisOf(style) {
    var rp = style && style.replica;
    var an = rp && rp.analysis;
    if (!an || typeof an !== 'object') return null;
    return an;
  }

  function assetUrlOfId(id) {
    return id ? ('/api/assets/file/' + encodeURIComponent(String(id))) : '';
  }

  function samplesOf(style) {
    var an = analysisOf(style);
    var list = (an && Array.isArray(an.comps)) ? an.comps : [];
    return list.filter(function (c) {
      return c && c.asset && c.keep !== false;
    }).map(function (c) {
      return {
        id: String(c.id || ''),
        name: String(c.name || '组件样板'),
        type: String(c.type || 'other'),
        slot: String(c.slot || ''),
        url: c.assetUrl || assetUrlOfId(c.asset),
        content: Array.isArray(c.content) ? c.content : [],
        visual: Array.isArray(c.visual) ? c.visual : [],
        layout: (c.layout && typeof c.layout === 'object') ? {
          dist: String(c.layout.dist || ''),
          flex: String(c.layout.flex || ''),
          ratio: String(c.layout.ratio || ''),
          min: Math.max(0, Math.round(Number(c.layout.min) || 0)),
          max: Math.max(0, Math.round(Number(c.layout.max) || 0))
        } : null,
        prompt: String(c.prompt || ''),
        ar: Number(c.ar) || 0
      };
    });
  }

  /* 灰稿这一块到底有几个数据项（指标 / 柱子 / 扇区 / 卡片 / 步骤）。
     决定「照哪个构图画」以及「是不是塞不下」，不是拿样板图的数量硬套。 */
  var COUNT_KEY = /^(items|list|rows|cols|cards|cats|categories|labels|values|series|steps|nodes|points|data|metrics|kpis|bars|slices|lines)$/i;
  function dataCountOf(b) {
    var best = 0, seen = 0;
    var walk = function (o, depth) {
      if (!o || depth > 3) return;
      if (Array.isArray(o)) {
        if (o.length && o.every(function (x) { return typeof x === 'string' || typeof x === 'number'; })) {
          best = Math.max(best, o.length);
        }
        o.slice(0, 12).forEach(function (x) { walk(x, depth + 1); });
        return;
      }
      if (typeof o !== 'object') return;
      Object.keys(o).forEach(function (k) {
        var v = o[k];
        if (v == null) return;
        if (COUNT_KEY.test(k) && Array.isArray(v)) {
          seen = 1;
          best = Math.max(best, v.length);
        }
        walk(v, depth + 1);
      });
    };
    walk(b && b.content, 0);
    if (!best) walk(b, 0);
    return seen || best ? best : 0;
  }

  /* 灰稿组件 → 它属于哪一类「组件类型」（和复刻分析里的类型表一一对应） */
  var TPL_TYPE = {
    'chart-bar': 'bar-chart', 'bar3d-annotate': 'bar-chart', 'bar-round-arrow': 'bar-chart',
    'bar-stack-percent': 'bar-chart', 'bar-waterfall': 'bar-chart', 'stat-tabs-axis': 'bar-chart',
    'chart-line': 'line-chart', 'line-area-svg': 'line-chart', 'dual-axis-line': 'line-chart',
    'bar-line-combo': 'line-chart',
    'chart-donut': 'pie-chart', 'donut-legend': 'pie-chart', 'segmented-ring': 'pie-chart',
    'chart-radar': 'radar-chart',
    'kpi-circle-3': 'data-card', 'kpi-bar-3': 'data-card', 'kpi-stat-1': 'data-card',
    'metric-hero': 'data-card', 'kpi-hero-card': 'data-card', 'cmp-two': 'data-card',
    'stat-strip': 'kpi-strip',
    'compare-arrow-bars': 'compare', 'scatter-quadrant': 'compare', 'pyramid-3': 'compare',
    'steps-flow': 'steps', 'progress-ladder': 'steps', 'funnel-h': 'steps',
    'timeline-v': 'timeline', 'timeline-cards': 'timeline',
    'rank-list': 'rank-list', 'legend-table': 'rank-list', 'badge-wall': 'rank-list',
    'score-dots': 'rank-list', 'heat-matrix': 'rank-list',
    'ring-progress': 'progress', 'gauge-arc': 'progress',
    'insight-quote': 'quote', 'quote-hero': 'quote',
    'source-s': 'source-note', 'divider': 'divider', 'spacer': 'divider'
  };

  function visualTypeOf(b) {
    if (!b || !b.tpl) return 'other';
    if (TPL_TYPE[b.tpl]) return TPL_TYPE[b.tpl];
    var key = String(b.tpl);
    if (/chart|bar|column|hist/.test(key)) return 'bar-chart';
    if (/line|area|trend/.test(key)) return 'line-chart';
    if (/pie|donut|ring/.test(key)) return 'pie-chart';
    if (/radar/.test(key)) return 'radar-chart';
    if (/kpi|stat|metric|number|count/.test(key)) return 'data-card';
    if (/table|matrix|grid/.test(key)) return 'table';
    if (/timeline|axis/.test(key)) return 'timeline';
    if (/step|flow|ladder|funnel/.test(key)) return 'steps';
    if (/rank|list|legend|badge|dot/.test(key)) return 'rank-list';
    if (/progress|gauge/.test(key)) return 'progress';
    if (/compare|cmp|scatter|pyramid/.test(key)) return 'compare';
    return 'other';
  }

  /* 同一类里按「类型完全一致 > 内容槽位重合 > 同楼层 > 任意」挑样板 */
  function matchSample(style, b, fType) {
    var list = samplesOf(style);
    if (!list.length) return null;
    var type = visualTypeOf(b);
    var words = blockStrings(b).join(' ').slice(0, 200);
    var n = dataCountOf(b);
    var best = null, bestScore = -1;
    list.forEach(function (s) {
      var score = 0;
      if (s.type === type) score += 100;
      else if (s.type === 'other' || type === 'other') score += 20;
      if (s.slot && s.slot === fType) score += 15;
      (s.content || []).forEach(function (c) {
        if (c && words.indexOf(String(c).slice(0, 4)) >= 0) score += 4;
      });
      /* 构图容量：灰稿有 2 个数据就该配「能排 2 个」的样板，有 5 个就配能排 5 个的 */
      var lay = s.layout;
      if (lay && n) {
        var lo = lay.min || 0, hi = lay.max || 0;
        if (hi && n >= (lo || 1) && n <= hi) score += 40;
        else if (hi && n > hi) score -= 45;
        else if (lo && n < lo) score -= 12;
      }
      if (score > bestScore) { bestScore = score; best = s; }
    });
    return best;
  }

  /* 风格规范（喂给图像模型的「怎么画」） */
  function styleSpecText(style, type) {
    var an = analysisOf(style);
    var L = [];
    if (an && an.summary) L.push('总体：' + String(an.summary).slice(0, 300));
    if (an && Array.isArray(an.rules) && an.rules.length) {
      L.push('全局规则：');
      an.rules.slice(0, 12).forEach(function (r) { L.push('· ' + String(r).slice(0, 140)); });
    }
    if (an && Array.isArray(an.typeRules) && type) {
      an.typeRules.forEach(function (t) {
        if (t && t.type === type && t.rule) L.push('这类组件（' + type + '）的画法：' + String(t.rule).slice(0, 180));
      });
    }
    var tk = ((style && style.replica && style.replica.unified && style.replica.unified.tokens) || (style && style.tokens) || {});
    L.push('配色：页面 ' + (tk.page || '#FFFFFF') + '、卡片 ' + (tk.card || '#FFFFFF') + '、正文 ' + (tk.ink || '#1F2329') +
      '、次要 ' + (tk.sub || '#46505F') + '、描边 ' + (tk.line || '#E2DDD3') +
      '、主色 ' + (tk.tone || style.tone || '#1B5BE0') + '、强调 ' + (tk.accent || style.accent || '#2E7CF6') + '。');
    return L.join('\n');
  }

  /* ============================== 风格刷新 / 按钮注入 ============================== */

  function styleList() {
    var list = (T.styles || []).filter(function (s) { return s && s.key; });
    return list;
  }

  /* ============================== 文字提取 ============================== */

  function blockText(block) {
    if (!block || !block.content) return '';
    var c = block.content;
    var out = [];
    var keys = ['text', 'title', 'kicker', 'sub', 'desc', 'lead', 'label', 'value', 'unit', 'suffix'];
    keys.forEach(function (k) { if (typeof c[k] === 'string' && c[k]) out.push(c[k]); });
    ['items', 'rows', 'list', 'points', 'tags'].forEach(function (k) {
      if (!Array.isArray(c[k])) return;
      c[k].forEach(function (it) {
        if (typeof it === 'string') out.push(it);
        else if (it && typeof it === 'object') {
          ['text', 'l', 'label', 'v', 'title', 'name'].forEach(function (kk) {
            if (typeof it[kk] === 'string' && it[kk]) out.push(it[kk]);
          });
        }
      });
    });
    return out.join(' ').replace(/\s+/g, ' ').trim();
  }

  function floorText(floor) {
    var out = [];
    (floor && floor.blocks || []).forEach(function (b) {
      var t = blockText(b);
      if (t) out.push(t);
    });
    return out.join(' ').replace(/\s+/g, ' ').trim();
  }

  /* 一个组件里「所有会被画出来的字」——递归扫内容，不靠字段白名单。
     用途有两个：① 完整内容交给图像模型；② 生成后逐条核对，一个字都不能丢、不能多。
     跳过的是颜色 / 尺寸 / 地址这类不是文字的字段。 */
  var NON_TEXT_KEY = /^(color|colors|palette|bg|background|gradient|size|fs|lh|weight|align|radius|border|stroke|fill|font|opacity|shadow|pad|padding|margin|gap|src|url|href|html|w|h|ratio|fit|type|kind|style|id|key|bind|show|flag|cap|pos|x|y|dx|dy|lineWidth|dash|unit_px)$/i;

  function blockStrings(block, depth) {
    var out = [];
    var d = depth || 0;
    if (d > 6) return out;
    function walk(v, key) {
      if (v == null) return;
      if (typeof v === 'string') {
        var s = v.replace(/\s+/g, ' ').trim();
        if (s && !NON_TEXT_KEY.test(String(key || '')) && !/^(data:|https?:|\/api\/|#|rgba?\(|linear-gradient)/i.test(s)) out.push(s);
        return;
      }
      if (typeof v === 'number') {
        /* 数字也是内容（数值 / 百分比 / 年份），必须一起核对 */
        if (!NON_TEXT_KEY.test(String(key || ''))) out.push(String(v));
        return;
      }
      if (Array.isArray(v)) { v.forEach(function (x) { walk(x, key); }); return; }
      if (typeof v === 'object') {
        Object.keys(v).forEach(function (k) { walk(v[k], k); });
      }
    }
    walk(block && block.content, '');
    /* 去重但保序 */
    var seen = {}, uniq = [];
    out.forEach(function (s) {
      if (seen[s]) return;
      seen[s] = 1;
      uniq.push(s);
    });
    return uniq;
  }

  /* 组件完整内容（结构化）——原样给图像模型，不做摘要、不做省略 */
  function blockContentJson(block) {
    var c = clone((block && block.content) || {});
    Object.keys(c).forEach(function (k) {
      if (/^(src|url|html)$/i.test(k)) delete c[k];      /* 位图地址对模型没意义 */
    });
    var s = '';
    try { s = JSON.stringify(c); } catch (e) { s = ''; }
    return s.length > 6000 ? (s.slice(0, 6000) + '…（内容较长，已截断）') : s;
  }

  function textBlocks(doc) {
    var out = [];
    (doc && doc.floors || []).forEach(function (f, i) {
      (f.blocks || []).forEach(function (b) {
        if (SAFE_TPL[b.tpl] && b.tpl.indexOf('image') !== 0 && b.tpl !== 'style-img-round' && b.tpl !== 'spacer' && b.tpl !== 'divider' && b.tpl !== 'source-s') {
          var t = blockText(b);
          if (t) out.push({ f: i, b: b, text: t });
        }
      });
    });
    return out;
  }

  function normType(t) {
    t = String(t || '').toLowerCase();
    if (t === 'hero' || t === 'hot' || t === 'normal' || t === 'risk') return t;
    return 'normal';
  }

  function options(list, val) {
    return list.map(function (o) {
      return '<option value="' + o[0] + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('');
  }

  /* ============================== 灰稿套风格：楼层与文字判定 ============================== */

  function guessFloorType(f, i) {
    var txt = floorText(f);
    if (/风险提示|免责声明|投资有风险|市场有风险|基金有风险|不构成投资建议|本材料仅供|过往业绩/.test(txt) && txt.length < 900) return 'risk';
    if (f.type === 'hero' || f.tpl === 'floor-hero' || i === 0) return 'hero';
    if (f.type === 'hot' || f.preset === 'hotspot' || f.tpl === 'floor-hot') return 'hot';
    return 'normal';
  }

  function guessRole(b, ftype) {
    if (!b) return 'keep';
    if (b.tpl === 'heading-xl' || b.tpl === 'heading-l') return 'title';
    if (b.tpl === 'text-body') {
      var t = blockText(b).trim();
      var bound = !!(b.bind && b.bind.source);
      if (!bound && t && t.length <= 32 && !/[。；;！!？?]/.test(t)) return 'title';
      return 'body';
    }
    return 'keep';
  }

  function predictPlan(doc) {
    var baseFloors = (doc.floors || []).map(guessFloorType);
    var baseRoles = {};
    textBlocks(doc).forEach(function (o) {
      baseRoles[o.f + ':' + o.b.id] = guessRole(o.b, baseFloors[o.f]);
    });
    var brief = {
      floors: (doc.floors || []).map(function (f, i) {
        return { i: i, layout: f.tpl, preset: f.preset || '', type: f.type || '', text: floorText(f).slice(0, 100) };
      }),
      texts: textBlocks(doc).map(function (o) {
        return { f: o.f, b: o.b.id, tpl: o.b.tpl, text: o.text.slice(0, 80) };
      })
    };
    if (!textReady() || !brief.floors.length) return Promise.resolve({ floors: baseFloors, roles: baseRoles, ai: false });
    var prompt =
      '下面是推产品长图画布里的楼层与文字摘要（JSON）。请判断：\n' +
      '1) 每个楼层的类型：hero=头图（开头整图大字）、hot=热点楼层（含徽标/核心数据卡/热点解读）、normal=普通楼层、risk=风险提示（免责声明/风险揭示，通常很短的整段文字）。\n' +
      '2) 每个文字块的角色：title=标题（含小标题）、whiteTitle=需要反白的大标题（落在深色或彩色底上）、body=正文段落、keep=不处理。\n' +
      '只输出合法 JSON：{"floors":[{"i":0,"type":"normal"}],"roles":[{"f":0,"b":"块id","role":"title"}]}。不要解释。\n' +
      '输入：' + JSON.stringify(brief);
    return chat([
      { role: 'system', content: '你是金融长图编辑助手，只输出合法 JSON。' },
      { role: 'user', content: prompt }
    ], 0.1).then(function (txt) {
      var raw = parseJsonLoose(txt);
      var floors = baseFloors.slice();
      (raw.floors || []).forEach(function (o) {
        var i = Number(o && o.i);
        if (i >= 0 && i < floors.length) floors[i] = normType(o.type);
      });
      var roles = clone(baseRoles);
      (raw.roles || []).forEach(function (o) {
        var k = Number(o && o.f) + ':' + String((o && o.b) || '');
        if (!Object.prototype.hasOwnProperty.call(roles, k)) return;
        var r = String((o && o.role) || '');
        if (r === 'title' || r === 'whiteTitle' || r === 'body' || r === 'keep') roles[k] = r;
      });
      return { floors: floors, roles: roles, ai: true };
    }).catch(function () {
      return { floors: baseFloors, roles: baseRoles, ai: false };
    });
  }

  function swatches(style) {
    var t = (style && style.tokens) || {};
    return [t.page, t.card, t.ink, t.tone, t.accent].map(function (c) {
      return '<i style="background:' + hex(c, '#EEF2F8') + '"></i>';
    }).join('');
  }

  /* ============================== 灰稿缩略图（真实渲染，不是截图） ==============================
     确认弹窗里光给一行文字，用户根本认不出是哪个组件。这里把灰稿真实渲染出来再等比缩小：
     楼层用 PushRender.floorHTML，单块用 blockHTML，图表走 mountAllCharts 强制画出来
     （懒加载在弹窗里永远不进视口），自由版式走 fitFree。全部只读态，不带编辑手柄。 */
  var THUMB_W = 1080;

  /* 缩略图宿主要带上文档自己的皮肤属性，否则渲染出来是白板。
     注意：故意不调 T.applyTheme —— 那会改写全局 JS 配色常量，影响正在编辑的画布。 */
  function themeHost(host, doc) {
    var styleId = (doc && doc.meta && doc.meta.styleId) || '';
    var style = null;
    (T.styles || []).forEach(function (s) { if (s.key === styleId) style = s; });
    var isCustom = !!styleId && ((style && style.custom) || styleId.charAt(0) === 'c');
    if (isCustom) {
      host.setAttribute('data-fstyle', 'custom');
      var vars = T.styleVars ? T.styleVars(style) : '';
      if (vars) host.setAttribute('style', vars);
      if (/--fs-shell-only\s*:/.test(vars)) host.setAttribute('data-fskin', 'shell');
      else host.removeAttribute('data-fskin');
    } else {
      host.setAttribute('data-fstyle', styleId || 'none');
      host.removeAttribute('data-fskin');
    }
    return host;
  }

  function thumbBox(inner, w, doc) {
    var box = document.createElement('div');
    box.className = 'sk-thumb';
    box.style.width = w + 'px';
    var holder = themeHost(document.createElement('div'), doc);
    holder.className = 'sk-thumb-in';
    holder.style.width = THUMB_W + 'px';
    holder.style.transform = 'scale(' + (w / THUMB_W) + ')';
    holder.appendChild(inner);
    box.appendChild(holder);
    return box;
  }

  /* 把一段已经渲染好的楼层/组件 HTML 装进缩略图框，并补画图表与自由版式 */
  function fillThumb(box, html, doc, scope) {
    var host = box.querySelector('.sk-thumb-in');
    if (!host) return box;
    host.innerHTML = html;
    try {
      if (window.PushRender) {
        window.PushRender.mountAllCharts(host, doc);
        window.PushRender.fitFree(host);
      }
    } catch (e) { /* 画不出来就留白，不影响确认 */ }
    /* 图片加载完高度会变，等它们都到位再收一次高度 */
    var imgs = host.querySelectorAll('img');
    Array.prototype.forEach.call(imgs, function (im) {
      im.addEventListener('load', function () { fitThumb(box); });
      im.addEventListener('error', function () { fitThumb(box); });
    });
    fitThumb(box);
    return box;
  }

  /* 缩放后外框要按真实内容高度收口，否则 transform 不改布局高度、框会留一大片空白 */
  function fitThumb(box) {
    var host = box.querySelector('.sk-thumb-in');
    if (!host) return;
    var w = parseFloat(box.style.width) || 200;
    var k = w / THUMB_W;
    var h = host.scrollHeight || host.offsetHeight || 0;
    box.style.height = Math.max(24, Math.round(h * k)) + 'px';
  }

  /* ============================== 楼层对照：左灰稿 / 右确认 ==============================
     硬口径：确认时不能只给一行文字，也不该甩一墙缩略图让人自己找。
     做法是按楼层铺开 —— 左边是这一层在灰稿里的真实样子（整层渲染），
     右边紧贴着这一层要你确认的事；两边用同一个序号角标一一对应，鼠标移上去两边同时亮。 */

  var DRAFT_W = 400;

  /* 块的确认键：楼层序号 + 块 id。processVisuals 必须用同一个函数，否则弹窗里的选择传不进去 */
  function itemKey(fi, b, idx) {
    return 'f' + fi + '_' + (b && b.id ? b.id : 'i' + idx);
  }

  function attrSel(attr, v) {
    return '[' + attr + '="' + String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"]';
  }

  /* 一层里需要你确认的块，按灰稿里的先后顺序编号：
     skel 骨架组件 / custom 自建组件 / img 带图的基础块 / text 要套样式的文字块 */
  function floorItems(floor, fi) {
    var out = [];
    (floor && floor.blocks || []).forEach(function (b, idx) {
      var kind = kindOfBlock(b);
      var hasImg = !!(b.content && (b.content.src || b.content.url || b.content.html));
      var isText = !!SAFE_TPL[b.tpl] && b.tpl.indexOf('image') !== 0 && b.tpl !== 'style-img-round' &&
        b.tpl !== 'spacer' && b.tpl !== 'divider' && b.tpl !== 'source-s' && !!blockText(b);
      var type = '';
      if (kind === 'skel') type = 'skel';
      else if (kind === 'custom') type = 'custom';
      else if (kind === 'img') type = 'img';
      else if (isText) type = 'text';
      else if (hasImg) type = 'img';
      if (!type) return;
      var comp = T.compMap[b.tpl] || {};
      var imgEmpty = type === 'img' && !hasImg;
      out.push({
        no: out.length + 1, f: fi, b: b, type: type, kind: kind,
        key: itemKey(fi, b, idx),
        rk: fi + ':' + b.id,
        name: comp.name || b.tpl,
        group: comp.group || '',
        kindLabel: type === 'skel' ? skelKindOf(b) : (type === 'custom' ? '自建组件' : (type === 'img' ? '图片' : '文字')),
        emptyImg: imgEmpty,
        summary: String(blockText(b) || '').replace(/\s+/g, ' ').trim().slice(0, 300)
      });
    });
    return out;
  }

  /* 左侧灰稿：整层真实渲染，并给需要确认的块打上描边（序号角标由 layoutBadges 浮在外面） */
  function draftPane(floor, doc, items, w) {
    var box = thumbBox(document.createElement('div'), w || DRAFT_W, doc);
    var html = '';
    try {
      html = window.PushRender ? window.PushRender.floorHTML(floor, false, null) : '';
    } catch (e) { html = ''; }
    fillThumb(box, html, doc);
    box.classList.add('sk-draft');
    (items || []).forEach(function (it) {
      if (!it.b || !it.b.id) return;
      var el = box.querySelector(attrSel('data-block', it.b.id));
      if (!el) return;                                  /* 只读态里被过滤掉的空占位：右边照样列，左边不标 */
      el.classList.add('sk-mark');
      el.setAttribute('data-sk-no', String(it.no));
      el.setAttribute('data-sk-key', it.key);
    });
    return box;
  }

  /* 角标不能画在缩放层里（1080 缩到 400，字会小到看不见），按真实坐标浮在缩略图框上 */
  function layoutBadges(box) {
    var host = box.querySelector('.sk-thumb-in');
    if (!host || !box.isConnected) return;
    Array.prototype.forEach.call(box.querySelectorAll('.sk-badge'), function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    var br = box.getBoundingClientRect();
    if (!br.width) return;
    Array.prototype.forEach.call(box.querySelectorAll('.sk-mark'), function (m) {
      var r = m.getBoundingClientRect();
      var b = document.createElement('i');
      b.className = 'sk-badge';
      b.textContent = m.getAttribute('data-sk-no') || '';
      b.setAttribute('data-sk-key', m.getAttribute('data-sk-key') || '');
      b.style.left = Math.max(2, Math.round(r.left - br.left)) + 'px';
      b.style.top = Math.max(2, Math.round(r.top - br.top)) + 'px';
      box.appendChild(b);
    });
  }

  /* 图片 / 图表异步到位后高度会变，跟着重新收口 + 摆角标 */
  function watchDraft(box) {
    var host = box.querySelector('.sk-thumb-in');
    var run = function () { fitThumb(box); layoutBadges(box); };
    if (window.ResizeObserver && host) {
      var ro = new ResizeObserver(run);
      ro.observe(host);
      box._ro = ro;
    } else {
      setTimeout(run, 60);
      setTimeout(run, 400);
    }
    Array.prototype.forEach.call(box.querySelectorAll('img'), function (im) {
      im.addEventListener('load', run);
      im.addEventListener('error', run);
    });
    setTimeout(run, 350);
    return box;
  }

  function disposeDrafts(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('.sk-draft'), function (box) {
      if (box._ro) { try { box._ro.disconnect(); } catch (e) {} box._ro = null; }
    });
  }

  /* 两边联动：右边某一行（或左边某个角标 / 描边）移上去，两边同时高亮 */
  function setHot(scope, key, on) {
    if (!key) return;
    Array.prototype.forEach.call(scope.querySelectorAll(attrSel('data-sk-key', key)), function (n) {
      n.classList.toggle('is-hot', !!on);
    });
    Array.prototype.forEach.call(scope.querySelectorAll(attrSel('data-row', key)), function (n) {
      n.classList.toggle('is-hot', !!on);
    });
  }

  function linkPairs(scope) {
    function bind(node, key) {
      node.addEventListener('mouseenter', function () { setHot(scope, key, true); });
      node.addEventListener('mouseleave', function () { setHot(scope, key, false); });
      node.addEventListener('focusin', function () { setHot(scope, key, true); });
      node.addEventListener('focusout', function () { setHot(scope, key, false); });
    }
    Array.prototype.forEach.call(scope.querySelectorAll('[data-row]'), function (row) {
      bind(row, row.getAttribute('data-row'));
    });
    Array.prototype.forEach.call(scope.querySelectorAll('.sk-mark,.sk-badge'), function (m) {
      bind(m, m.getAttribute('data-sk-key'));
    });
  }

  /* 400px 看着还是小，点一下可以放大看整层（只读预览，不影响确认） */
  function zoomFloor(floor, doc, items) {
    var d = openModal({
      title: '灰稿楼层预览（只读）',
      desc: '看完关掉就行，回到刚才的确认',
      xl: true,
      onClose: function () {
        disposeDrafts(d.body);
        try { if (window.PushRender) window.PushRender.disposeCharts(d.body); } catch (e) {}
      }
    });
    var box = draftPane(floor, doc, items, 1000);
    d.body.appendChild(box);
    watchDraft(box);
    linkPairs(d.body);
    var ok = button('关闭', true);
    d.foot.appendChild(ok);
    ok.addEventListener('click', function () { d.close(); });
  }

  /* 每类块在这一步能选的处置方式。「ask」= 留到下一步逐块定夺（骨架组件专用）。
     硬口径：凡是会「重画图片」的选项，文案必须写明是照着【参考风格样板】画的 ——
     只写「生成图片 / 重新绘制」会让人以为是按原图重画一遍，或者以为是随便画一张。 */
  var TYPE_CN = {
    'hero-cover': '头图', 'title-block': '标题区', 'text-block': '正文段', 'data-card': '数据卡',
    'kpi-strip': '指标条', 'bar-chart': '柱状图', 'line-chart': '折线图', 'pie-chart': '饼/环形图',
    'radar-chart': '雷达图', 'table': '表格', 'compare': '对比', 'timeline': '时间轴', 'steps': '流程',
    'rank-list': '排行/清单', 'progress': '进度/仪表', 'photo': '照片', 'illustration': '插画',
    'badge-tags': '标签', 'quote': '金句', 'risk-note': '风险提示', 'source-note': '来源注释',
    'divider': '分隔', 'other': '其它'
  };

  function visualChoices(v, styleName) {
    var sn = styleName ? '「' + styleName + '」' : '参考';
    if (v.kind === 'skel') {
      return [
        ['', '请选择这一块怎么处理…'],
        ['image', '让图像模型美化成一张图（内容取灰稿这一块，画法照' + sn + '的同类样板）'],
        ['keep', '保留灰稿原组件，只套外层样式'],
        ['html', '做成可编辑版式（文字可改，但做不出复杂质感）']
      ];
    }
    if (v.kind === 'custom') {
      return [
        ['keep', '保留（风格只换外层容器）'],
        ['skip', '完全不动']
      ];
    }
    if (v.emptyImg) {
      return [
        ['keep', '先空着，不配图'],
        ['draw', '让图像模型照这一层的内容画一张插图（不会画占位框）'],
        ['skip', '完全不动']
      ];
    }
    if (v.kind === 'img') {
      /* 灰稿里已经放了图的块：以前只有「保留」，结果榜单 / 表格 / 图解这类
         本来就该重画的信息图也被原样留着，跟参考风格完全不搭。 */
      return [
        ['keep', '保留这张原图，只做外层处理'],
        ['image', '让图像模型照这张原图的内容、用' + sn + '的画法重画成一张图'],
        ['skip', '完全不动（连外层也不碰）']
      ];
    }
    return [
      ['keep', '保留这张原图，只做外层处理'],
      ['skip', '完全不动（连外层也不碰）']
    ];
  }

  function visualHint(v, styleName) {
    var sn = styleName ? '「' + styleName + '」' : '参考';
    if (v.kind === 'skel') {
      return '灰稿里的这类组件直接放进长图不好看，通常选第一项：图像模型会同时拿到「这一块的实景截图 + 完整内容 + ' +
        sn + '里同类组件的样板 + 风格规范」，只做视觉美化，文字和数字逐字照抄、不许编造；' +
        '生成后我会核对文字和数值，对不上不会替换进画布。原组件会保留，随时可以还原。';
    }
    if (v.kind === 'custom') return '自建组件：本身已有完整设计，风格只作用外层容器，内部一个字都不会改。';
    if (v.emptyImg) {
      return '这一块还没有放图。默认留空；只有你选「画一张插图」时才会让图像模型照这一层的内容画一张，不会画图片占位图标。';
    }
    if (v.kind === 'img') {
      return '灰稿里已经放了一张图。' +
        '如果它是照片 / 人物 / 实拍素材，选「保留」；' +
        '如果它是榜单 / 表格 / 流程图 / 图解这类信息图，选「重画」——' +
        '图像模型会拿到「这张原图 + ' + sn + '里同类组件的样板 + 风格规范」，' +
        '原图里的文字和数字逐字照抄，只换画法；生成后我会拿原图逐行核对文字和数值，对不上不会替换。原图会保留，随时可以还原。';
    }
    return '灰稿里已有的照片 / 素材默认保留，只套外层的圆角、边框和尺寸，不会重画。';
  }

  /* 右侧一行：序号 + 类型 + 名称 + 处置控件；序号与左边灰稿上的角标一一对应。
     说明必须直接写在行里（不能只塞 tooltip），否则「美化成图」到底照着什么画会被误解。
     视觉组件多一格「参照的样板」：默认自动匹配同类样板，你可以改成风格里的任意一个。 */
  function sampleOptionsFor(style, it, fType) {
    var list = samplesOf(style);
    var auto = matchSample(style, it.b, fType);
    if (it.kind === 'img') {
      /* 原图重画：这一块是什么类型只有你知道（榜单？表格？图解？照片？），
         自动匹配只会按「其它」乱挑一个按钮样板给你，必须自己选。 */
      return {
        opts: [['', '请你自己选一个样板…']].concat(list.map(function (s) {
          return [s.id, s.name + '（' + (TYPE_CN[s.type] || s.type) + '）'];
        })),
        auto: null, list: list
      };
    }
    var opts = [['', auto ? ('自动匹配：' + auto.name + '（' + (TYPE_CN[auto.type] || auto.type) + '）') : '自动匹配（这个风格没有同类样板）']];
    list.forEach(function (s) {
      opts.push([s.id, s.name + '（' + (TYPE_CN[s.type] || s.type) + '）']);
    });
    return { opts: opts, auto: auto, list: list };
  }

  function itemRow(it, mode, val, style) {
    var row = document.createElement('div');
    row.className = 'sk-item';
    row.setAttribute('data-row', it.key);
    row.setAttribute('data-no', String(it.no));
    row.setAttribute('data-kind', String(it.kind || ''));
    var sname = (style && style.name) || '';
    var head = '<span class="sk-no">' + it.no + '</span>' +
      '<div class="sk-item-head"><span class="sk-skel-kind">' + esc(it.kindLabel) + '</span>' +
      '<span class="sk-item-name">' + esc(it.name) + '</span></div>';
    var sum = '<div class="sk-summary">' + esc(it.summary || '（这一块没有文字内容）') + '</div>';
    if (mode === 'rk') {
      row.innerHTML = head + '<select data-rk="' + esc(it.rk) + '">' +
        options([['title', '标题'], ['whiteTitle', '白标题'], ['body', '正文段落'], ['keep', '不处理']], val || 'keep') +
        '</select>' + sum;
      return row;
    }
    var html = head + '<select data-vp="' + esc(it.key) + '">' +
      options(visualChoices(it, sname), val == null ? '' : val) + '</select>' + sum +
      '<div class="sk-item-hint">' + esc(visualHint(it, sname)) + '</div>';
    /* 能「美化成图 / 重画」的块才需要选参照样板：骨架组件，以及已经放了图的信息图 */
    var canImage = it.kind === 'skel' || (it.kind === 'img' && !it.emptyImg);
    if (canImage) {
      var so = sampleOptionsFor(style, it, it.ftype);
      html += '<div class="sk-sample"><label>参照的样板</label>' +
        '<select data-vs="' + esc(it.key) + '">' + options(so.opts, '') + '</select>' +
        '<img class="sk-sample-img" alt="样板"' + (so.auto ? ' src="' + esc(so.auto.url) + '"' : ' hidden') + '>' +
        '</div>';
    }
    row.innerHTML = html;
    if (canImage) {
      var sel = row.querySelector('[data-vs]');
      var img = row.querySelector('.sk-sample-img');
      var byId = {};
      so.list.forEach(function (s) { byId[s.id] = s; });
      if (sel && img) {
        sel.addEventListener('change', function () {
          var s = byId[sel.value] || so.auto;
          if (s) { img.src = s.url; img.hidden = false; }
          else img.hidden = true;
        });
      }
      /* 处置方式联动：只有选了「美化成图」，参照样板才有意义 */
      var vp = row.querySelector('[data-vp]');
      var box = row.querySelector('.sk-sample');
      if (vp && box) {
        var sync = function () { box.style.display = vp.value === 'image' ? '' : 'none'; };
        vp.addEventListener('change', sync);
        sync();
      }
    }
    return row;
  }

  /* 确认弹窗 ============================== */

  function confirmPlan(doc, pred, style) {
    return new Promise(function (resolve) {
      var settled = false;
      var d = null;
      function done(v) {
        if (settled) return;
        settled = true;
        try { if (d) d.close(); } catch (e) {}
        resolve(v);
      }
      d = openModal({
        title: '确认楼层与文字角色',
        desc: 'AI 先预判，你再确认；确认后开始套用风格并另存为新长图（原灰稿保留）',
        xl: true,
        /* 点 × / 按 Esc / 点遮罩都算取消，绝不能把流程卡在这里；
           灰稿里的图表实例是真实 echarts，弹窗关掉必须释放，否则实例泄漏 */
        onClose: function () {
          disposeDrafts(d.body);
          try { if (window.PushRender) window.PushRender.disposeCharts(d.body); } catch (e) {}
          done(null);
        }
      });

      d.body.innerHTML =
        '<div class="sk-note"><b>风格：' + esc(style.name || style.key) + '</b>' +
        (pred.ai ? ' · AI 已预判楼层与文字角色' : ' · 已按规则预判，可手动修正') +
        '<br>会另存为新文档；原灰稿和里面的 Wind 绑定都不会被改动。' +
        '<br><b>左边是这一层在灰稿里的实际样子，右边紧贴着这一层要你确认的事</b>；' +
        '两边的序号一一对应，鼠标移上去两边同时亮，不用靠文字猜是哪一个。' +
        '<br>灰稿里的<b>图表 / 数据卡 / 流程 / 时间轴</b>这类视觉组件：内容永远取灰稿这一块（文字、数字逐字照抄），' +
        '画法照「' + esc(style.name || '参考') + '」里<b>同类组件的样板</b>，由图像模型美化成一张图；' +
        '生成后我会核对文字和数值，对不上不会替换进画布。原组件会保留，随时可以还原。' +
        '<br><b>这一类必须你逐块亲自选，没有默认选项</b>；没选完不能开始。</div>' +
        '<div class="sk-pairhead"><span>灰稿 · 这一层实际长什么样</span><span>这一层要你确认的事</span></div>';

      (doc.floors || []).forEach(function (f, i) {
        var items = floorItems(f, i);
        var vis = items.filter(function (it) { return it.type !== 'text'; });
        var txt = items.filter(function (it) { return it.type === 'text'; });
        var hasImg = !!f.heroimg;

        var sec = document.createElement('section');
        sec.className = 'sk-pair';
        sec.setAttribute('data-frow', String(i));

        var left = document.createElement('div');
        left.className = 'sk-pair-l';
        var cap = document.createElement('div');
        cap.className = 'sk-pair-cap';
        cap.innerHTML = '<b>第 ' + (i + 1) + ' 层</b><span>' +
          (items.length ? ('这一层有 ' + items.length + ' 块要确认') : '这一层没有要单独确认的块') + '</span>';
        var zoom = button('放大看这一层');
        zoom.addEventListener('click', function () { zoomFloor(f, doc, items); });
        cap.appendChild(zoom);
        left.appendChild(cap);
        var slot = document.createElement('div');
        slot.className = 'sk-draft-slot';
        left.appendChild(slot);
        sec.appendChild(left);

        var right = document.createElement('div');
        right.className = 'sk-pair-r';

        /* 楼层类型 + 头图处置 */
        var g1 = document.createElement('div');
        g1.className = 'sk-grp';
        g1.innerHTML =
          '<div class="sk-grp-h">楼层类型 <em>AI 预判，可改</em></div>' +
          '<div class="sk-fline"><select data-f="' + i + '">' +
          options([['hero', '头图'], ['hot', '热点楼层'], ['normal', '普通楼层'], ['risk', '风险提示']], pred.floors[i]) +
          '</select></div>' +
          '<div class="sk-hero-box"><div class="sk-grp-h">这一层的头图</div>' +
          '<div class="sk-fline"><select data-hp="' + i + '" class="sk-hero-pick">' +
          options([['gen', '照「' + (style.name || '参考') + '」风格样板重画头图（内容取这一层）'],
            ['keep', '保留灰稿现有头图，不重画']], 'gen') +
          '</select></div>' +
          '<div class="sk-htext">' +
          '<label>头图上要出现文字 <em>一行一句 · 会逐字写进提示词，模型不许改</em></label>' +
          '<textarea data-ht="' + i + '" rows="2" placeholder="照着灰稿头图，把上面的大字一行一句抄进来">' +
          esc(heroLinesOf(f, doc).join('\n')) + '</textarea>' +
          '<div class="sk-htext-tip">' +
          (heroLinesOf(f, doc).length
            ? '这些是从灰稿头图里读到的文字。不对就改这里 —— 模型只会照这些字画，多一个字都不许加。'
            : '这一层读不到可照抄的头图文字。' + (hasImg
                ? '<b>灰稿头图是图片，我读不出上面的字</b>，请照着它一行一句填进来；留空就<b>不会重画</b>。'
                : '请把这一层头图要的大字填进来；留空就<b>不会重画</b>。')) +
          '</div></div>' +
          '<div class="sk-tip sk-hero-tip">' +
          '选「重画」会让图像模型<b>照着「' + esc(style.name || '参考') + '」风格样板</b>的画风重画一张，' +
          '文字只取上面那一格，画面主体取这一层的内容（不是把原图原样再画一遍，也不是照抄样板的文案）。' +
          ' 只有楼层类型选「头图」时这项才生效。</div></div>' +
          '<div class="sk-desc">' + esc(floorText(f).slice(0, 120) || '（空楼层）') + '</div>';
        right.appendChild(g1);

        /* 这一层的图片与非文段组件 */
        if (vis.length) {
          var g2 = document.createElement('div');
          g2.className = 'sk-grp';
          g2.innerHTML = '<div class="sk-grp-h">图片与非文段组件 <em>' + vis.length + ' 块 · 序号对应左边</em></div>';
          vis.forEach(function (it) {
            it.ftype = pred.floors[i];
            /* 视觉组件：必须亲自选（默认留空）；图片 / 自建组件：默认保留，不生成任何东西 */
            var def = it.kind === 'skel' ? '' : 'keep';
            g2.appendChild(itemRow(it, 'vp', def, style));
          });
          right.appendChild(g2);
        }

        /* 这一层的文字角色 */
        if (txt.length) {
          var g3 = document.createElement('div');
          g3.className = 'sk-grp';
          g3.innerHTML = '<div class="sk-grp-h">文字角色 <em>' + txt.length + ' 块 · 标题套标题样式，正文套正文样式</em></div>';
          txt.forEach(function (it) { g3.appendChild(itemRow(it, 'rk', pred.roles[it.rk] || 'keep', style)); });
          right.appendChild(g3);
        }

        sec.appendChild(right);
        d.body.appendChild(sec);

        /* 灰稿必须等节点进文档之后再渲染：图表要量宽度、图片要加载 */
        var box = draftPane(f, doc, items, DRAFT_W);
        slot.appendChild(box);
        watchDraft(box);
      });
      linkPairs(d.body);

      var cancel = button('取消');
      var left = document.createElement('span');
      left.className = 'sk-pickleft';
      var go = button('开始套用', true);
      d.foot.appendChild(left);
      d.foot.appendChild(cancel);
      d.foot.appendChild(go);

      /* 视觉组件必须逐块亲自选：没选完不许开始（没有默认预选，也没有一键全选） */
      function unpicked() {
        return Array.prototype.filter.call(d.body.querySelectorAll('[data-vp]'), function (el) {
          return !el.value;
        });
      }
      function syncGo() {
        var n = unpicked().length;
        go.disabled = n > 0;
        go.textContent = n > 0 ? '还不能开始' : '开始套用';
        left.textContent = n > 0 ? ('还有 ' + n + ' 个视觉组件没选') : '';
      }
      Array.prototype.forEach.call(d.body.querySelectorAll('[data-vp]'), function (el) {
        el.addEventListener('change', function () {
          var row = el.closest('.sk-item');
          if (row) row.classList.remove('is-bad');
          syncGo();
        });
      });
      syncGo();

      /* 头图处置只在楼层类型选「头图」时才有意义：跟着楼层类型联动显隐 */
      function syncHeroPick() {
        Array.prototype.forEach.call(d.body.querySelectorAll('[data-f]'), function (sel) {
          var i = sel.getAttribute('data-f');
          var row = d.body.querySelector('[data-frow="' + i + '"]');
          if (!row) return;
          var on = sel.value === 'hero';
          var boxEl = row.querySelector('.sk-hero-box');
          if (boxEl) boxEl.style.display = on ? '' : 'none';
        });
      }
      Array.prototype.forEach.call(d.body.querySelectorAll('[data-f]'), function (sel) {
        sel.addEventListener('change', syncHeroPick);
      });
      syncHeroPick();

      cancel.addEventListener('click', function () { done(null); });
      go.addEventListener('click', function () {
        var left0 = unpicked();
        if (left0.length) {
          left0.forEach(function (el) {
            var row = el.closest('.sk-item');
            if (row) row.classList.add('is-bad');
          });
          try { left0[0].scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
          toast('还有 ' + left0.length + ' 个视觉组件没选，每一块都要你亲自定夺');
          return;
        }
        /* 原图重画必须自己挑样板：自动匹配只会按「其它」乱挑一个，不能替你决定 */
        var noSample = Array.prototype.filter.call(d.body.querySelectorAll('.sk-item'), function (row) {
          if (row.getAttribute('data-kind') !== 'img') return false;
          var vp = row.querySelector('[data-vp]');
          var vs = row.querySelector('[data-vs]');
          return vp && vp.value === 'image' && vs && !vs.value;
        });
        if (noSample.length) {
          noSample.forEach(function (row) {
            row.classList.add('is-bad');
            var vs = row.querySelector('[data-vs]');
            if (vs) vs.classList.add('is-bad');
          });
          try { noSample[0].scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
          toast('有 ' + noSample.length + ' 块要「照原图重画」，请先给它选一个参照样板');
          return;
        }
        var floors = [];
        Array.prototype.forEach.call(d.body.querySelectorAll('[data-f]'), function (el) {
          floors[Number(el.getAttribute('data-f'))] = normType(el.value);
        });
        var roles = {};
        Array.prototype.forEach.call(d.body.querySelectorAll('[data-rk]'), function (el) {
          roles[el.getAttribute('data-rk')] = el.value;
        });
        /* 图片 / 非文段组件的处置：image = 美化成图；html = 做成可编辑版式；draw = 给空位画插图；keep / skip = 不动 */
        var vpick = {};
        Array.prototype.forEach.call(d.body.querySelectorAll('[data-vp]'), function (el) {
          vpick[el.getAttribute('data-vp')] = el.value;
        });
        /* 视觉组件参照哪一张样板：空 = 自动匹配同类样板 */
        var vsample = {};
        Array.prototype.forEach.call(d.body.querySelectorAll('[data-vs]'), function (el) {
          vsample[el.getAttribute('data-vs')] = el.value || '';
        });
        /* 头图处置：gen = 重新生成；keep = 保留灰稿现有头图 */
        var hpick = {};
        Array.prototype.forEach.call(d.body.querySelectorAll('[data-hp]'), function (el) {
          hpick[Number(el.getAttribute('data-hp'))] = el.value;
        });
        /* 头图文字：用户在弹窗里核对/填写的逐行文字，最高优先级 —— 模型只许照这些字画 */
        var htext = {};
        Array.prototype.forEach.call(d.body.querySelectorAll('[data-ht]'), function (el) {
          htext[Number(el.getAttribute('data-ht'))] = String(el.value || '')
            .split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
        });
        /* 要重画头图却一个字都没填：不许开始 —— 否则模型只会照着风格样板自己编文案 */
        var badHT = -1;
        Object.keys(hpick).forEach(function (k) {
          if (badHT >= 0) return;
          if (hpick[k] === 'gen' && floors[Number(k)] === 'hero' && !(htext[Number(k)] || []).length) badHT = Number(k);
        });
        if (badHT >= 0) {
          var ta = d.body.querySelector('[data-ht="' + badHT + '"]');
          if (ta) {
            ta.classList.add('is-bad');
            try { ta.focus(); } catch (e) {}
            try { ta.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
          }
          toast('第 ' + (badHT + 1) + ' 层要重画头图，请先在「头图上要出现文字」里把文字填上（一行一句）');
          return;
        }
        done({ floors: floors, roles: roles, vpick: vpick, vsample: vsample, hpick: hpick, htext: htext });
      });
    });
  }

  function applyPlan(doc, plan, style) {
    var pack = packOf(style);
    var imgHero = pack.heroMode === 'image';
    doc.meta = doc.meta || {};
    doc.meta.styleId = style.key;
    (doc.floors || []).forEach(function (f, idx) {
      var type = plan.floors[idx] || guessFloorType(f, idx);
      f.type = type;
      if (type === 'hero') {
        if (f.tpl !== 'floor-hero') f.tpl = 'floor-hero';
      } else if (type === 'risk') {
        f.tpl = 'floor-plain';
      } else if (f.tpl === 'floor-hero' || f.tpl === 'floor-plain') {
        f.tpl = 'floor-card';
      }
      var card = type === 'hot' ? (pack.hot || {}) : (pack.normal || {});
      var risk = pack.risk || {};
      (f.blocks || []).forEach(function (b) {
        var role = plan.roles[idx + ':' + b.id] || guessRole(b, type);
        var bound = !!(b.bind && b.bind.source);
        if (!b.content) b.content = {};
        /* 自建组件（组件复刻 / 自由画布产出）本身已有完整设计，风格只作用外层容器，
           内部一个字都不许改 —— 以前这里会把它的 color / size 也一并改掉。 */
        if (kindOfBlock(b) === 'custom') return;
        /* 图片头图：文字保持可编辑，颜色交给 CSS 反白；这里只兜底把旧的深色标题改白 */
        if (type === 'hero' && imgHero && b.tpl === 'heading-xl' && !bound) {
          if (!b.content.color || b.content.color === '#1F2329') b.content.color = '#FFFFFF';
        }
        if (bound) return;
        if ((role === 'title' || role === 'whiteTitle') && b.tpl === 'text-body') {
          var txt = blockText(b);
          b.tpl = 'heading-l';
          b.content = { kicker: '', text: txt, showRule: true };
          b.role = role;
          return;
        }
        if (role === 'title' || role === 'whiteTitle') {
          if (b.tpl === 'heading-xl') {
            if (role === 'whiteTitle') b.content.color = '#FFFFFF';
            else if (card.h2Color) b.content.color = card.h2Color;
            if (card.h2Size) b.content.size = clamp(card.h2Size, 28, 96, 62);
            if (!b.content.align) b.content.align = 'left';
            b.role = role;
          }
          return;
        }
        if (b.tpl === 'heading-xl' && role === 'body' && blockText(b).length > 40) {
          var bodyTxt = blockText(b);
          b.tpl = 'text-body';
          b.content = {
            text: bodyTxt,
            size: clamp(card.bodySize, 13, 40, 28),
            lh: 1.82,
            color: card.bodyColor || '#46505F',
            align: 'justify'
          };
          b.role = 'body';
          return;
        }
        if (b.tpl === 'text-body') {
          if (type === 'risk') {
            if (risk.color) b.content.color = risk.color;
            if (risk.size) b.content.size = clamp(risk.size, 13, 40, 20);
          } else if (card.bodyColor) {
            b.content.color = card.bodyColor;
            if (card.bodySize) b.content.size = clamp(card.bodySize, 13, 40, 28);
          }
          b.role = role;
        }
      });
    });
    return doc;
  }

  /* ============================== 头图 / 复杂组件图片 ============================== */

  function heroText(f) {
    var out = [];
    (f && f.blocks || []).forEach(function (b) {
      if (b.tpl === 'heading-xl' || b.tpl === 'heading-l' || b.tpl === 'text-body') {
        var t = blockText(b);
        if (t) out.push(t);
      }
    });
    return out.join(' ').slice(0, 100);
  }

  /* ---------- 头图：字号是算出来的，不让图像模型猜 ---------- */

  /* 视觉宽度单位：中文/全角 1，ASCII 0.55，空白 0.3 */
  function heroUnits(txt) {
    var n = 0;
    String(txt || '').split('').forEach(function (ch) {
      if (/\s/.test(ch)) n += 0.3;
      else if (/[\x00-\x7F]/.test(ch)) n += 0.55;
      else n += 1;
    });
    return Math.max(0.5, n);
  }

  /* 按可用宽度解字号：能一行放下就一行，放不下才折行。返回 { size, lines }
     文案里写死的换行（\n）必须当成硬换行 —— 逐行照抄，行序不变，字号按最长那行统一。 */
  function solveHeroSize(role, txt) {
    var W = Math.max(40, role.w || 600);
    var units = heroUnits(txt);
    var pad = 1.03;                                   /* 留 3% 字距余量，别顶到框边 */
    var minSize = role.minSize || Math.max(18, Math.round((role.size || 40) * 0.55));
    var maxSize = role.size || 40;
    var segs = String(txt || '').split('\n');
    if (segs.length > 1) {
      var best = Infinity;
      segs.forEach(function (s) {
        if (!String(s).trim()) return;
        best = Math.min(best, Math.floor(W / (heroUnits(s) * pad)));
      });
      if (!isFinite(best)) best = maxSize;
      return { size: Math.max(minSize, Math.min(best, maxSize)), lines: segs.length };
    }
    var oneLine = Math.floor(W / (units * pad));
    if (oneLine >= minSize) return { size: Math.min(oneLine, maxSize), lines: 1 };
    var maxLines = role.maxLines || 2;
    for (var lines = 2; lines <= maxLines; lines++) {
      var per = Math.ceil(units / lines);
      var s = Math.floor(W / (per * pad));
      if (s >= minSize) return { size: Math.min(s, maxSize), lines: lines };
    }
    /* 折到上限还放不下：给最小字号，行数按实际需要 */
    var perMin = Math.max(1, Math.floor(W / (minSize * pad)));
    return { size: minSize, lines: Math.max(1, Math.ceil(units / perMin)) };
  }

  /* 头图上「要逐字照抄的文字」从哪来：
     1) 你在确认弹窗里核过 / 亲手填的那几行（最高优先级，永远以它为准）
     2) 灰稿头图楼层里的标题级块（heading-xl / heading-l）
     绝不拿 doc.meta.title 兜底 —— 那是文档名，不是头图文案；
     也绝不拿正文段落充标题 —— 以前这里会把整段正文塞进「底部小字」，
     模型看不懂就干脆自己编了一套（「智慧投资 把握财富机遇」就是这么来的）。 */
  function heroRoleTexts(f, doc, lines) {
    var out = { title: '', sub: '', tag: '', note: '', lines: [] };
    var L = (lines || []).map(function (s) { return String(s || '').replace(/\s+/g, ' ').trim(); })
      .filter(Boolean);
    if (!L.length) {
      ((f && f.blocks) || []).forEach(function (b) {
        var t = String(blockText(b) || '').replace(/\s+/g, ' ').trim();
        if (!t) return;
        if (b.tpl === 'heading-xl' || b.tpl === 'heading-l') L.push(t);
      });
    }
    if (L.length) {
      out.lines = L;
      out.title = L.join('\n');                       /* 多行标题：逐行照抄，行序不变 */
    }
    ((f && f.blocks) || []).forEach(function (b) {
      if (out.note) return;
      if (b.tpl !== 'source-s') return;
      var t = String(blockText(b) || '').replace(/\s+/g, ' ').trim();
      if (t) out.note = t;
    });
    return out;
  }

  /* 头图这一层有没有「能照抄的文字」—— 没有就不许生成，不能让模型自由发挥 */
  function heroTextsAvailable(f, doc, lines) {
    var t = heroRoleTexts(f, doc, lines);
    return !!(t.title || t.note);
  }

  /* 确认弹窗里预填用：从灰稿头图楼层能读到的标题行 */
  function heroLinesOf(f, doc) {
    return heroRoleTexts(f, doc).lines || [];
  }

  var HERO_ROLE_NAMES = { title: '主标题', sub: '副标题', tag: '角标', note: '底部小字' };

  /* 规范表里没有的角色（底稿文字比复刻头图多）绝不能丢字 —— 数据来源、注释、免责
     这类小字以前就是这样被静默丢掉的。按最接近的已有角色推一个出来。 */
  function synthHeroRole(role, spec) {
    var roles = (spec && spec.roles) || [];
    if (!roles.length) return null;
    var base = roles[roles.length - 1];              /* 字号最小、位置最靠下的那个 */
    var size = role === 'title' ? Math.round(base.size * 2.2)
      : role === 'sub' ? Math.round(base.size * 1.3)
      : role === 'tag' ? base.size
      : Math.max(16, Math.round(base.size * 0.72));
    var y = role === 'tag' ? Math.max(0, base.y - Math.round(base.h * 1.5))
      : role === 'note' ? Math.round(base.y + base.h + 24)
      : base.y;
    return {
      role: role, label: HERO_ROLE_NAMES[role] || '文字',
      size: size, minSize: Math.max(16, Math.round(size * 0.55)),
      weight: role === 'title' ? 800 : (role === 'sub' ? 400 : base.weight),
      color: base.color, align: base.align,
      x: base.x, y: y,
      w: role === 'tag' ? Math.min(320, base.w) : Math.max(520, base.w),
      maxLines: (role === 'title' || role === 'sub') ? 2 : 1,
      synthesized: true
    };
  }

  /* 规范表 + 新文案 → 每个角色的最终字号。
     层级比例锁死：主标题因为字多缩了多少，其余角色按同一比例缩，不许各自放大。 */
  function heroRolePlan(spec, texts) {
    if (!spec || !spec.roles || !spec.roles.length) return [];
    var byRole = {};
    spec.roles.forEach(function (r) { if (!byRole[r.role]) byRole[r.role] = r; });
    var title = byRole.title || synthHeroRole('title', spec);
    var titleSol = (title && texts.title) ? solveHeroSize(title, texts.title) : null;
    var ratio = (title && titleSol && title.size) ? Math.min(1, titleSol.size / title.size) : 1;
    var plan = [];
    ['title', 'sub', 'tag', 'note'].forEach(function (role) {
      var r = byRole[role] || synthHeroRole(role, spec);
      var txt = String(texts[role] || '').trim();
      if (!r || !txt) return;
      var sol = solveHeroSize(r, txt);
      var size = sol.size;
      if (role !== 'title' && ratio < 1) {
        size = Math.min(sol.size, Math.max(r.minSize || 18, Math.round(r.size * ratio)));
      }
      plan.push({
        role: role, label: r.label || HERO_ROLE_NAMES[role] || role, text: txt,
        size: size, lines: sol.lines,
        weight: r.weight || 700, color: r.color || '#FFFFFF', align: r.align || 'left',
        x: r.x || 0, y: r.y || 0, w: r.w || 600,
        synthesized: !!r.synthesized
      });
    });
    return plan;
  }

  /* 生图接口的宽高比不归我们管：按风格头图的比例 cover 裁一遍再存 */
  function cropToRatio(dataUrl, ratio) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () {
        var W = im.naturalWidth || im.width, H = im.naturalHeight || im.height;
        if (!W || !H) { resolve(dataUrl); return; }
        var cur = H / W;
        if (Math.abs(cur - ratio) < 0.01) { resolve(dataUrl); return; }
        var sw = W, sh = H;
        if (cur > ratio) sh = Math.round(W * ratio); else sw = Math.round(H / ratio);
        var sx = Math.max(0, Math.round((W - sw) / 2)), sy = Math.max(0, Math.round((H - sh) / 2));
        var cv = document.createElement('canvas');
        cv.width = sw; cv.height = sh;
        var cx = cv.getContext('2d');
        cx.fillStyle = '#FFFFFF';
        cx.fillRect(0, 0, sw, sh);
        cx.drawImage(im, sx, sy, sw, sh, 0, 0, sw, sh);
        resolve(cv.toDataURL('image/jpeg', 0.92));
      };
      im.onerror = function () { resolve(dataUrl); };
      im.src = dataUrl;
    });
  }

  /* 头图 prompt：双参考图分工 + 逐字照抄 + 我算死的字体规范 */
  /* 头图 prompt：双参考图分工 + 逐字照抄 + 我算死的字体规范。
     htext = 你在确认弹窗里核对过的头图文字（一行一句），优先级最高。 */
  function heroPrompt(style, f, doc, opt) {
    var o = opt || {};
    var pack = packOf(style);
    var rp = style && style.replica;
    var spec = o.spec || (rp && rp.hero && rp.hero.fontSpec);
    var texts = heroRoleTexts(f, doc, o.htext);
    var W = (spec && spec.W) || 1080;
    var H = (spec && spec.H) || 620;
    var plan = heroRolePlan(spec, texts);
    var L = [];
    L.push('你在为一张中文投资长图重画顶部头图。画布 ' + W + '×' + H + 'px。');
    L.push('');
    L.push('【两张参考图的分工 —— 按名字认，不要按顺序猜】');
    if (o.hasRef1) {
      L.push('「风格样板图」只提供风格：底色与渐变、主色与强调色、装饰元素与光效、字体气质、构图比例、留白。');
      L.push('画布宽高比必须和「风格样板图」一致。');
      L.push('「风格样板图」是一份画风样板，它上面写的字不是文案 —— 它的每一个字都要被擦掉，换成下面【文字】里的字。');
    } else {
      L.push('（这次没有风格样板图，请严格按下面的【风格补充】和字体规范来画。）');
    }
    if (o.hasRef2) {
      L.push('「内容来源图」是灰稿现在的头图，它只提供内容：画面主体、以及它上面原有的文字。' +
        '它上面原有的文字必须原样保留（见下面【文字】），但它的画风、配色、字体一律不要带进来。');
    } else {
      L.push('（这次没有内容来源图，内容主体按下面【文字】的含义来画。）');
    }
    L.push('');
    L.push('【铁律】');
    L.push('1. 下面列出的每一段文字都必须逐字照抄，一个字不许改、不许增、不许删、不许改写、不许换同义词、不许漏标点。');
    if (o.hasRef1) {
      L.push('2. 文字样式（字体气质、字重、颜色、描边、投影、位置、断句）和背景画风，全部改成「风格样板图」的样子。');
    } else {
      L.push('2. 文字样式与背景画风严格按下面【风格补充】里写的来。');
    }
    if (o.hasRef1 && o.hasRef2) {
      L.push('3. 绝不要把「内容来源图」的画风带进来 —— 内容来自它，画风只来自「风格样板图」。');
    }
    L.push('');
    L.push('【绝对禁止 —— 违反任何一条都算画错】');
    L.push('1. 画面里只允许出现下面【文字】里列出的这些字，除此之外一个汉字、一个字母、一个数字、一个标点都不许出现。');
    L.push('2. 不许自己加标语、卖点、按钮、标签、徽标、角标、英文副标题、数字徽章、二维码。');
    if (o.hasRef1) {
      L.push('3. 「风格样板图」里原有的任何文字（标语、按钮、标签、数字、价格、占位文案）一个字都不许带进画面。');
    }
    L.push('');
    if (plan.length) {
      L.push('【字体规范 —— 必须严格照这些数字画，不要自己判断大小】');
      plan.forEach(function (p) {
        var segs = String(p.text || '').split('\n');
        if (segs.length > 1) {
          L.push(p.label + '：共 ' + segs.length + ' 行，<b>逐行照抄、行序不变、行内不许再折行</b>；' +
            segs.map(function (s, i) { return '第 ' + (i + 1) + ' 行「' + s + '」'; }).join('；') +
            '。字号统一 ' + p.size + 'px（每行都这个字号），字重 ' + p.weight +
            '，颜色 ' + p.color + '，位置 左 ' + p.x + 'px 上 ' + p.y + 'px，最大宽 ' + p.w + 'px，' +
            (p.align === 'center' ? '居中' : (p.align === 'right' ? '右对齐' : '左对齐')) + '。');
        } else {
          L.push(p.label + '「' + p.text + '」：字号 ' + p.size + 'px，字重 ' + p.weight +
            '，颜色 ' + p.color + '，位置 左 ' + p.x + 'px 上 ' + p.y + 'px，最大宽 ' + p.w + 'px，' +
            (p.lines > 1 ? (p.lines + ' 行') : '单行不折行') + '，' +
            (p.align === 'center' ? '居中' : (p.align === 'right' ? '右对齐' : '左对齐')) + '。');
        }
      });
      L.push('字体气质：' + (o.hasRef1 ? '「风格样板图」' : '同类金融长图') + '里同类文字的笔画粗细、衬线有无、描边与投影，按它的样子画。');
    } else {
      /* 老风格没有字体规范表：文字一个都不能丢，但字号只能让模型参照同类长图 */
      L.push('【文字 —— 必须逐字照抄，一个字不许改】');
      (texts.lines || []).forEach(function (t, i) {
        L.push('第 ' + (i + 1) + ' 行「' + t + '」');
      });
      if (texts.note) L.push('底部小字「' + texts.note + '」');
      L.push('字号与样式参照' + (o.hasRef1 ? '「风格样板图」' : '同类金融长图') + '里同类文字的大小和气质。');
    }
    L.push('');
    L.push('【画面】构图完整、视觉重心明确；文字必须清晰可读，压在亮背景上时加深色描边或投影。');
    var notes = pack.notes || style.desc || '';
    if (notes) L.push('【风格补充】' + String(notes).slice(0, 600));
    return L.join('\n');
  }

  /* ---------- 灰稿组件实景截图：图像模型的「内容来源图」 ----------
     图像模型必须先看到灰稿这一块真实长什么样（有哪些字、什么结构、几列几行），
     以前只给一段文字摘要，画出来既不像原图也不像风格。
     做法：离屏按 1080 宽渲染整层 → 强制画图表 → 找到这一块 → html2canvas 截成位图。 */
  function waitImages(host, ms) {
    var imgs = Array.prototype.slice.call(host.querySelectorAll('img'));
    if (!imgs.length) return Promise.resolve();
    return new Promise(function (resolve) {
      var left = imgs.length, done = false;
      var fin = function () {
        if (done) return;
        left -= 1;
        if (left <= 0) { done = true; resolve(); }
      };
      imgs.forEach(function (im) {
        if (im.complete) { fin(); return; }
        im.addEventListener('load', fin, { once: true });
        im.addEventListener('error', fin, { once: true });
      });
      setTimeout(function () { if (!done) { done = true; resolve(); } }, ms || 2500);
    });
  }

  function shotBlock(block, floor, doc) {
    if (!window.PushRender || !window.html2canvas || !block || !block.id) return Promise.resolve(null);
    var host = document.createElement('div');
    host.className = 'sk-shot-host';
    host.style.cssText = 'position:fixed;left:-100000px;top:0;width:1080px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden';
    try { themeHost(host, doc); } catch (e) {}
    document.body.appendChild(host);
    var cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      try { if (window.PushRender) window.PushRender.disposeCharts(host); } catch (e) {}
      if (host.parentNode) host.parentNode.removeChild(host);
    }
    var html = '';
    try { html = window.PushRender.floorHTML(floor, false, null); } catch (e) { html = ''; }
    host.innerHTML = html;
    try {
      window.PushRender.mountAllCharts(host, doc);
      window.PushRender.fitFree(host);
    } catch (e2) {}
    var node = host.querySelector(attrSel('data-block', block.id));
    if (!node) { cleanup(); return Promise.resolve(null); }
    return waitImages(host, 2500).then(function () {
      return new Promise(function (r) { setTimeout(r, 140); });   /* 等图表真正画完 */
    }).then(function () {
      return window.html2canvas(node, { backgroundColor: '#FFFFFF', scale: 1, logging: false, useCORS: true });
    }).then(function (cv) {
      var w = Math.max(1, Math.round(node.offsetWidth || cv.width));
      var h = Math.max(1, Math.round(node.offsetHeight || cv.height));
      var out = { dataUrl: cv.toDataURL('image/png'), w: w, h: h };
      cleanup();
      return out;
    }).catch(function () { cleanup(); return null; });
  }

  /* ---------- 美化成图的提示词：内容来自灰稿，画法来自风格 ---------- */
  function beautifyPrompt(style, it, sample, shot, target, fType, opt) {
    var o = opt || {};
    var sname = (style && style.name) || '参考风格';
    var type = visualTypeOf(it.b);
    var strings = blockStrings(it.b);
    var L = [];
    L.push('你在为一张中文投资长图把一个【灰稿组件】美化成成品图。');
    L.push('画布：宽 ' + target.w + 'px × 高 ' + target.h + 'px。必须严格按这个宽高比画，铺满整张画布，四周不要留白边、不要留透明边。');
    L.push('');
    L.push('【两张参考图的分工 —— 按顺序认，不要按内容猜】');
    if (shot) {
      L.push('第 1 张 = 「灰稿组件实景」：它只提供内容 —— 有哪些文字、哪些数字、什么结构、几列几行、谁在谁上面。');
    } else {
      L.push('（这次没有灰稿实景图，内容以下面【完整内容】为准。）');
    }
    if (sample) {
      L.push('第 2 张 = 「风格样板」（来自风格「' + sname + '」，同类组件：' + sample.name + '）：它只提供画法 —— 配色、材质、圆角、描边、阴影、字体气质、图标与装饰风格、留白。');
      L.push('第 2 张上面写的字不是文案，一个字都不许带进画面。');
    } else {
      L.push('（这个风格没有同类组件样板，画法按下面【风格规范】来。）');
    }
    L.push('');
    L.push('【铁律 —— 违反任何一条都算画错】');
    L.push('1. 内容只能来自「灰稿组件实景」和下面【完整内容】：文字逐字照抄，数字逐个照抄；不许改、不许增、不许删、不许换同义词、不许改写、不许省略成「…」。');
    L.push('2. 画法只能来自「风格样板」和【风格规范】：把灰稿那个简陋的线框换成风格样板那种成品质感。');
    L.push('3. 组件的种类和结构不变：灰稿是三列数据卡就还画三列数据卡，是柱状图就还画柱状图；柱子 / 扇区 / 条的数量、顺序、高低大小关系一律不变。');
    L.push('4. 不许新增任何灰稿里没有的东西：标签、角标、按钮、徽标、图标、英文副标题、水印、二维码、装饰文字，一律不许加。');
    L.push('5. 数据来源、统计区间、注释、单位说明这类小字必须保留，一个字都不许省。');
    L.push('');
    if (o.fromShot) {
      /* 这一块的内容全在原图里（榜单 / 表格 / 图解）：结构化内容是空的，只有图 */
      L.push('【这一块的内容只在第 1 张图里】');
      L.push('第 1 张就是这块内容的原图。请把它上面出现的每一个文字、每一个数字、每一行每一列都逐字照抄进新画面，顺序和层级保持不变；');
      L.push('表格还是表格、几行几列还是几行几列、谁在谁上面还是谁在谁上面。只换画法，不换内容。');
      if (o.shotLines && o.shotLines.length) {
        L.push('');
        L.push('【原图里读出来的文字清单 —— 一条都不能少，一条都不能多】');
        o.shotLines.slice(0, 60).forEach(function (s, i) { L.push((i + 1) + '. ' + s); });
      }
    } else {
      L.push('【完整内容（结构化，原样照抄）】');
      L.push(blockContentJson(it.b) || '（这一块没有结构化内容）');
      if (strings.length) {
        L.push('');
        L.push('【必须出现的文字清单 —— 一条都不能少，一条都不能多】');
        strings.slice(0, 40).forEach(function (s, i) { L.push((i + 1) + '. ' + s); });
      }
    }
    L.push('');
    L.push('【风格规范】');
    L.push(styleSpecText(style, type));
    if (sample && (sample.visual.length || sample.prompt)) {
      L.push('');
      L.push('【同类样板「' + sample.name + '」的画法】');
      if (sample.visual.length) sample.visual.forEach(function (v) { L.push('· ' + v); });
      if (sample.prompt) L.push('提示词：' + sample.prompt);
    }
    /* 构图规则：样板给「怎么排」，个数由灰稿实际内容决定 —— 不是照样板的数量画 */
    var n = dataCountOf(it.b);
    var lay = sample && sample.layout;
    L.push('');
    L.push('【构图规则 —— 个数听灰稿的，排法听样板的】');
    if (n) L.push('这一块灰稿实际有 ' + n + ' 个数据项（指标 / 柱子 / 扇区 / 卡片 / 步骤），画面里就必须正好是 ' + n + ' 个，一个不多一个不少。');
    if (lay && lay.dist) L.push('· 内容分布：' + lay.dist);
    if (lay && lay.flex) L.push('· 可增减：' + lay.flex);
    if (lay && lay.ratio) L.push('· 推荐比例：' + lay.ratio + '（以画布实际宽高为准，内容优先清晰可读）');
    if (!lay || (!lay.dist && !lay.flex)) {
      L.push('· 这个样板没写构图规则，按灰稿自己的结构排，画法和质感照样板。');
    }
    L.push('· 不要拿样板那张图当固定模板反复用：个数、文字、数值都以灰稿为准重新排布。');
    L.push('');
    L.push('【绝对禁止】');
    L.push('1. 不许把「风格样板」里的文字、数字、图表数据带进画面。');
    L.push('2. 不许把「灰稿组件实景」那个简陋线框的画风带进画面 —— 内容来自它，画风只来自风格样板。');
    L.push('3. 不许画「图片占位框 / 相册图标 / 播放按钮 / 上传框」这类界面元素。');
    L.push('4. 不许出现任何水印、签名、logo。');
    L.push('');
    L.push('【画面】构图完整、层次清楚、留白克制；文字必须清晰可读，不要压在高噪点背景上。');
    return L.join('\n');
  }

  /* 空图片位「照这一层内容画一张插图」：画的是这一层讲的东西，绝不画占位图标 */
  function drawPrompt(style, it, floorWords) {
    var L = [];
    L.push('你在为一张中文投资长图里的一块「配图」画一张插图。');
    L.push('');
    L.push('【这一块要画什么】');
    L.push('这一层讲的是：' + (floorWords || '（这一层没有文字）'));
    var alt = String((it.b && it.b.content && it.b.content.alt) || '').trim();
    if (alt && alt !== '配图') L.push('这块图的说明是：' + alt);
    L.push('请画一张能说明上面这段内容的插图：主体明确、画面干净、信息量克制。');
    L.push('');
    L.push('【绝对不要画】');
    L.push('1. 不要画「图片占位框 / 相册图标 / 图片图标 / 播放按钮 / 上传框」这类界面元素 —— 这是内容插图，不是 UI 占位。');
    L.push('2. 不要画任何文字、数字、标签、按钮、水印。');
    L.push('');
    L.push('【风格规范】');
    L.push(styleSpecText(style, 'illustration'));
    L.push('【要求】背景铺满，不要留透明边；与同一篇长图里的其它图风格统一。');
    return L.join('\n');
  }

  /* ---------- 生成后的文字 / 数值校验：不通过不许替换进画布 ---------- */
  function normText(s) {
    return String(s == null ? '' : s)
      .replace(/[\s\u3000]/g, '')
      /* 全角数字 / 小数点先折成半角：OCR 有时会把「2024」认成「２０２４」 */
      .replace(/[０-９]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 0xFEE0); })
      .replace(/．/g, '.')
      .replace(/[，、]/g, ',')
      .replace(/[：]/g, ':')
      .replace(/[（]/g, '(')
      .replace(/[）]/g, ')')
      .replace(/[％]/g, '%')
      .replace(/[—－–]/g, '-')
      .toLowerCase();
  }

  function numsOf(s) {
    return String(s == null ? '' : s)
      /* 全角数字先折成半角，否则 OCR 出来的「１２．５」会被当成没有数值 */
      .replace(/[０-９]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 0xFEE0); })
      .replace(/．/g, '.')
      .replace(/[，]/g, ',')
      .replace(/,/g, '')
      .match(/\d+(?:\.\d+)?/g) || [];
  }

  /* 两个字符串的公共子序列占比：OCR 偶尔会认错一两个字，不能因此判整块失败 */
  function lcsRatio(a, b) {
    if (!a || !b) return 0;
    var m = a.length, n = b.length;
    if (m * n > 40000) return a === b ? 1 : (b.indexOf(a) >= 0 ? 1 : 0);
    var prev = new Array(n + 1).fill(0), cur = new Array(n + 1).fill(0);
    for (var i = 1; i <= m; i++) {
      for (var j = 1; j <= n; j++) {
        cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      }
      var t = prev; prev = cur; cur = t;
      cur.fill(0);
    }
    return prev[n] / m;
  }

  /* 把一张图里的文字和数字逐行读出来（视觉模型）。不可用 / 出错时返回 null。 */
  function ocrLines(dataUrl) {
    var A = window.Api;
    var ready = false;
    try { ready = !!(A && A.visionChat && A.visionReady && A.visionReady().ok); } catch (e) { ready = false; }
    if (!ready) return Promise.resolve(null);
    var cmd = '请把这张图里出现的所有文字和数字逐行照抄出来，只输出 JSON：' +
      '{"lines":["第 1 行文字","第 2 行文字"]}。不要解释、不要补全、不要改写、不要翻译。';
    return A.visionChat({
      temperature: 0,
      messages: [
        { role: 'system', content: '你是版面文字识别器，只返回 JSON，不要解释。' },
        { role: 'user', content: [
          { type: 'text', text: cmd },
          { type: 'image_url', image_url: { url: dataUrl } }
        ] }
      ]
    }).then(function (txt) {
      var raw = parseJsonLoose(txt) || {};
      return Array.isArray(raw.lines) ? raw.lines : [];
    }).catch(function () { return null; });
  }

  function verifyImage(dataUrl, expect) {
    var A = window.Api;
    var ready = false;
    try { ready = !!(A && A.visionChat && A.visionReady && A.visionReady().ok); } catch (e) { ready = false; }
    if (!ready) {
      return Promise.resolve({ ok: false, skipped: true, why: '视觉模型不可用，没法核对文字，这一块不会自动替换' });
    }
    return ocrLines(dataUrl).then(function (lines) {
      if (!lines) return { ok: false, error: '识别失败' };
      var got = lines.join(' ');
      var g = normText(got);
      var missing = [], weak = [];
      (expect || []).forEach(function (e) {
        var n = normText(e);
        if (!n) return;
        if (g.indexOf(n) >= 0) return;
        if (lcsRatio(n, g) >= 0.85) { weak.push(e); return; }
        missing.push(e);
      });
      /* 数值必须从【没去掉空格】的原文里取：normText 会把空格全删掉，
         「2024 2025 2026」会被拼成一个 202420252026 —— 所有数值都被误判成「缺失 + 多出」，
         只要图里有 2 个以上并排数字就永远不让采用。文字比对仍然用归一化后的 g。 */
      var expNums = {}, gotNums = numsOf(got);
      numsOf((expect || []).join(' ')).forEach(function (x) { expNums[x] = 1; });
      var extraNums = [];
      gotNums.forEach(function (x) { if (!expNums[x] && extraNums.indexOf(x) < 0) extraNums.push(x); });
      var missNums = [];
      Object.keys(expNums).forEach(function (x) { if (gotNums.indexOf(x) < 0) missNums.push(x); });
      return {
        ok: !missing.length && !missNums.length && !extraNums.length,
        missing: missing, weak: weak, missNums: missNums, extraNums: extraNums, got: got
      };
    }).catch(function (e) {
      return { ok: false, error: String((e && e.message) || e || '识别失败') };
    });
  }

  /* 美化结果预览：左边灰稿实景 + 风格样板，右边生成结果 + 校验结论。
     校验不通过时没有「仍然采用」这个按钮 —— 不通过就不能替换进画布。 */
  function previewStyled(opt) {
    return new Promise(function (resolve) {
      var o = opt || {};
      var settled = false;
      var d = openModal({
        title: o.title || '美化结果预览',
        desc: '内容取灰稿这一块，画法照风格样板；确认没问题再采用',
        xl: true,
        onClose: function () { if (!settled) { settled = true; resolve('cancel'); } }
      });
      var url = o.url || '';
      var check = o.check || { ok: true };
      var refs = '';
      if (o.shotUrl) refs += '<figure><figcaption>灰稿这一块（内容来源）</figcaption><img src="' + esc(o.shotUrl) + '" alt="灰稿实景"></figure>';
      if (o.sampleUrl) refs += '<figure><figcaption>风格样板「' + esc(o.sampleName || '同类组件') + '」（画法来源）</figcaption><img src="' + esc(o.sampleUrl) + '" alt="风格样板"></figure>';
      var verdict = '';
      if (check.skipped) {
        verdict = '<div class="sk-check is-bad">没能核对文字：' + esc(check.why || '') + '</div>';
      } else if (check.error) {
        verdict = '<div class="sk-check is-bad">核对时出错：' + esc(check.error) + '</div>';
      } else if (check.ok) {
        verdict = '<div class="sk-check is-ok">文字与数值核对通过' +
          (check.weak && check.weak.length ? '（有 ' + check.weak.length + ' 处识别略有出入，已人工比对通过）' : '') + '</div>';
      } else {
        verdict = '<div class="sk-check is-bad"><b>文字 / 数值对不上，这张不能用：</b>' +
          (check.missing && check.missing.length ? '<br>缺少：' + esc(check.missing.slice(0, 8).join('、')) : '') +
          (check.missNums && check.missNums.length ? '<br>缺少数值：' + esc(check.missNums.slice(0, 8).join('、')) : '') +
          (check.extraNums && check.extraNums.length ? '<br>多出数值：' + esc(check.extraNums.slice(0, 8).join('、')) : '') +
          '</div>';
      }
      d.body.innerHTML =
        '<div class="sk-tri">' +
        '<div class="sk-tri-refs">' + (refs || '<div class="sk-draft-empty">这次没有参考图</div>') + '</div>' +
        '<div class="sk-tri-out"><figure><figcaption>生成结果（' + esc(o.target ? (o.target.w + '×' + o.target.h) : '') + '）</figcaption>' +
        '<img src="' + esc(url) + '" alt="生成结果"></figure>' + verdict + '</div>' +
        '</div>' +
        '<p class="sk-tip">采用后这一块会变成一张位图：<b>文字和数据改不了</b>。原始组件和内容会保留，' +
        '随时可以「还原」，也可以改完内容后重新生成。</p>';
      var cancel = button('放弃这一块（保留原组件）');
      var retry = button('重新生成');
      var adopt = button('采用这张', true);
      d.foot.appendChild(cancel);
      d.foot.appendChild(retry);
      d.foot.appendChild(adopt);
      if (!check.ok) {
        adopt.disabled = true;
        adopt.title = '文字 / 数值核对没通过，不能替换进画布';
      }
      function done(v) {
        if (settled) return;
        settled = true;
        try { if (url && url.indexOf('blob:') === 0) URL.revokeObjectURL(url); } catch (e) {}
        d.close();
        resolve(v);
      }
      cancel.addEventListener('click', function () { done('cancel'); });
      retry.addEventListener('click', function () { done('retry'); });
      adopt.addEventListener('click', function () { if (check.ok) done('adopt'); });
    });
  }

  /* 把一个组件换成「一张图」：保留原始组件与内容（可还原、可改完重新生成） */
  function replaceWithImage(b, url, style, meta) {
    backupBlock(b);
    b.tpl = 'image-slot';
    b.content = {
      src: url, alt: '', ratio: 'auto', h: 'auto', fit: 'contain',
      radius: clamp((style && style.radius) || 12, 0, 48, 12), cap: false
    };
    delete b.bind;
    delete b.role;
    b._styled = meta || { mode: 'image', at: Date.now() };
  }

  /* 一个视觉组件走完整的美化链路：截图 → 匹配样板 → 生成 → 校验 → 预览 → 替换 */
  /* 内容是不是塞不进这个尺寸 / 这个构图。
     两种判据：① 数据项个数超过样板构图的容量；② 文字量超过这块画布能清晰排下的量。
     超了就必须让用户定夺，不许硬塞成一张看不清的图。 */
  function crowdInfo(it, sample, target) {
    var n = dataCountOf(it.b);
    var lay = sample && sample.layout;
    var chars = blockStrings(it.b).join('').length;
    var w = Math.max(1, target.w), h = Math.max(1, target.h);
    var perLine = Math.max(4, Math.floor(w / 26));
    var lines = Math.max(1, Math.floor(h / 42));
    var cap = perLine * lines;
    var out = { over: false, n: n, max: lay && lay.max ? lay.max : 0, chars: chars, cap: cap, reason: '' };
    if (out.max && n > out.max) {
      out.over = true;
      out.reason = '这个构图最多排 ' + out.max + ' 个数据项，灰稿这一块有 ' + n + ' 个';
    } else if (chars > cap * 1.15) {
      out.over = true;
      out.reason = '这一块有 ' + chars + ' 个字，' + w + '×' + h + ' 的画布清晰排下大约 ' + cap + ' 字';
    }
    return out;
  }

  /* 把内容拆成两半：找出组件里最长的那个列表（指标 / 柱子 / 卡片 / 步骤），对半分。
     拆出来的两块各自是一整块内容，不是把一张图裁两半。 */
  function splitVisualBlock(b) {
    var content = b && b.content;
    if (!content || typeof content !== 'object') return null;
    var path = null, best = 1;
    (function walk(o, p, depth) {
      if (!o || depth > 3) return;
      if (Array.isArray(o)) {
        if (o.length > best && o.length >= 4) { best = o.length; path = p; }
        return;
      }
      if (typeof o !== 'object') return;
      Object.keys(o).forEach(function (k) { walk(o[k], p.concat(k), depth + 1); });
    })(content, [], 0);
    if (!path || !path.length) return null;
    var clone = JSON.parse(JSON.stringify(content));
    var get = function (o) { var t = o; path.forEach(function (k) { t = t[k]; }); return t; };
    var arr = get(clone);
    if (!Array.isArray(arr) || arr.length < 4) return null;
    var mid = Math.ceil(arr.length / 2);
    var second = JSON.parse(JSON.stringify(clone));
    get(clone).splice(mid);
    get(second).splice(0, mid);
    var mk = function (c, suffix) {
      var nb = JSON.parse(JSON.stringify(b));
      nb.id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + suffix;
      nb.content = c;
      delete nb._backup; delete nb._styled;
      return nb;
    };
    return [mk(clone, 'a'), mk(second, 'b')];
  }

  function askCrowd(it, info, target, canSplit) {
    return new Promise(function (resolve) {
      var settled = false;
      var done = function (v) { if (settled) return; settled = true; d.close(); resolve(v); };
      var d = openModal({
        title: '「' + it.name + '」内容偏多，硬塞会看不清',
        desc: '你定夺怎么处理，我不会自动硬塞',
        onClose: function () { if (!settled) { settled = true; resolve('keep'); } }
      });
      d.body.innerHTML = '<div class="sk-note"><b>' + esc(info.reason) + '</b>。<br>' +
        '生成一张挤满小字的图没有意义，你选一种处理方式：</div>';
      var list = document.createElement('div');
      list.className = 'sk-crowd';
      var mk = function (val, title, desc, disabled) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'sk-crowd-item' + (disabled ? ' is-off' : '');
        row.innerHTML = '<b>' + esc(title) + '</b><span>' + esc(desc) + '</span>';
        if (disabled) row.disabled = true;
        else row.addEventListener('click', function () { done(val); });
        list.appendChild(row);
      };
      mk('split', '拆成两个组件', '把内容对半分，各自生成一张图，上下排在这一层里；每块都清晰可读', !canSplit);
      mk('taller', '换构图、把这一块加高', '画布从 ' + target.h + 'px 加高到 ' + Math.round(target.h * 1.6) + 'px，让图像模型换成更舒展的构图（多行 / 分组）');
      mk('keep', '保留可编辑版本', '这一块不出图，保留灰稿原来的可编辑组件，文字和数值随时能改');
      d.body.appendChild(list);
      var stop = button('终止套用');
      stop.addEventListener('click', function () { done('stop'); });
      d.foot.appendChild(stop);
    });
  }

  async function beautifyOne(doc, style, it, fType, sampleId, onStep) {
    var list = samplesOf(style);
    var sample = null;
    if (sampleId) list.forEach(function (s) { if (s.id === sampleId) sample = s; });
    if (!sample) sample = matchSample(style, it.b, fType);
    if (onStep) onStep('正在截取灰稿这一块的实景…');
    var floor = (doc.floors || [])[it.f];
    var shot = await shotBlock(it.b, floor, doc);
    var target = shot ? { w: shot.w, h: shot.h } : { w: 1080, h: Math.round(1080 / (sample && sample.ar ? sample.ar : 2)) };
    /* 「照原图重画」：这一块的内容全在图里（榜单 / 表格 / 图解），结构化内容是空的。
       先把原图里的文字和数字读出来，既写进提示词，也用来核对生成结果。 */
    var isImgRedraw = it.kind === 'img' && !!(it.b && it.b.content && (it.b.content.src || it.b.content.url));
    var shotLines = null;
    if (isImgRedraw) {
      if (!sampleId) {
        toast('「' + it.name + '」是照原图重画，必须先选一个参照样板；这次没有替换，已保留原图');
        return 'skip';
      }
      if (onStep) onStep('正在读出原图里的文字和数字…');
      shotLines = shot ? await ocrLines(shot.dataUrl) : null;
      if (!shotLines || !shotLines.length) {
        toast('「' + it.name + '」原图里的文字读不出来（视觉模型不可用或这张图上没有文字），这一块不会重画，已保留原图');
        return 'skip';
      }
    }
    /* 内容偏多：必须让你定夺，不许硬塞成一张看不清的图 */
    if (!it.noAsk) {
      var crowd = crowdInfo(it, sample, target);
      if (crowd.over) {
        if (onStep) onStep('「' + it.name + '」内容偏多，等你定夺怎么处理…');
        var act = await askCrowd(it, crowd, target, !!splitVisualBlock(it.b));
        if (act === 'stop') return 'stop';
        if (act === 'keep') return 'keep';
        if (act === 'split') return 'split';
        target = { w: target.w, h: Math.round(target.h * 1.6) };
      }
    }
    var prompt = beautifyPrompt(style, it, sample, shot, target, fType, { fromShot: isImgRedraw, shotLines: shotLines });
    var refs = [];
    if (shot) refs.push(shot.dataUrl);
    if (sample && sample.url) refs.push(sample.url);
    if (!refs.length) refs.push(floorRefOf(style, fType));
    var expect = isImgRedraw ? (shotLines || []) : blockStrings(it.b);
    for (;;) {
      var res;
      try {
        if (onStep) onStep('图像模型正在美化「' + it.name + '」…');
        res = await generateImage(prompt, style, refs, { size: ratioSize(target.w, target.h) });
      } catch (e) {
        var c = await askError(e, '图像生成失败');
        if (c === 'retry') continue;
        return 'skip';
      }
      var dataUrl = await blobToDataUrl(res.imageBlob);
      dataUrl = await cropToRatio(dataUrl, target.h / target.w);
      if (onStep) onStep('正在核对生成结果里的文字和数值…');
      var check = await verifyImage(dataUrl, expect);
      var v = await previewStyled({
        title: '「' + it.name + '」的美化结果',
        url: dataUrl,
        shotUrl: shot ? shot.dataUrl : '',
        sampleUrl: sample ? sample.url : '',
        sampleName: sample ? sample.name : '',
        target: target,
        check: check
      });
      if (v === 'retry') continue;
      if (v !== 'adopt' || !check.ok) return 'skip';
      var saved = await saveAsset(dataUrl, '风格组件-' + it.b.tpl);
      replaceWithImage(it.b, saved, style, {
        mode: 'image', at: Date.now(), sample: sample ? sample.id : '',
        sampleName: sample ? sample.name : '', type: visualTypeOf(it.b),
        w: target.w, h: target.h
      });
      return 'done';
    }
  }

  /* 兜底路径：做成「可编辑版式」。只有你在确认弹窗里明确选了才走这里 ——
     复杂质感做不出来（所以默认是美化成图），但文字是真文字、数据能改。 */
  function skelSvgPrompt(style, fType, it) {
    var rp = style && style.replica;
    var node = fType === 'risk' ? (rp && rp.risk) : (fType === 'hot' ? (rp && rp.hot) : (rp && rp.normal));
    var sample = String((node && node.html) || '').slice(0, 6000);
    var type = visualTypeOf(it.b);
    var strings = blockStrings(it.b);
    var L = [];
    L.push('你要把一个灰稿组件做成「可编辑版式」。画布宽 1080px，高度按内容自定并写在根节点上。');
    L.push('');
    L.push('【风格参考】下面这一份是同类楼层的成品样板。只学它的风格：配色、字号层级、圆角、线条粗细、留白、图形语言。');
    L.push(sample || '（没有样板，按下面【风格规范】来画）');
    L.push('');
    L.push('【完整内容（结构化，原样照抄）】');
    L.push(blockContentJson(it.b) || '（这一块没有结构化内容）');
    if (strings.length) {
      L.push('【必须出现的文字清单 —— 一条都不能少，一条都不能多】');
      strings.slice(0, 40).forEach(function (s, i) { L.push((i + 1) + '. ' + s); });
    }
    L.push('');
    L.push('【风格规范】');
    L.push(styleSpecText(style, type));
    L.push('');
    L.push('【输出契约 —— 必须严格遵守】');
    L.push('1. 只输出一个 <div data-fr-root="1" style="position:relative;overflow:hidden;width:1080px;height:NNNpx;box-sizing:border-box;background:#FFFFFF"> ... </div>；不要 <html>/<head>/<body>，不要解释，不要代码块。');
    L.push('2. 里面每个元素都是绝对定位的原子节点：<div data-k="唯一名字" style="position:absolute;left:..px;top:..px;width:..px;height:..px;...">。');
    L.push('3. 文字必须是真文字（HTML 文本或 SVG <text>）。禁止把文字做进路径或图片，禁止用 emoji 当图标，禁止省略成「…」。');
    L.push('4. 数据来源、统计区间、免责声明、注释、角标、单位说明这类小字，一个字都不许省、不许改写。');
    L.push('5. 图形用 <svg> 手绘，不要写 data-chart-*（这里不做图表引擎）。');
    L.push('6. 位置一律用 left / top；不要用 translate，不要用 transform 做非等比缩放。');
    L.push('7. 不许新增灰稿里没有的标签、角标、按钮、徽标、图标、英文副标题。');
    return L.join('\n');
  }

  /* 从模型输出里抠出根节点（容忍代码块包裹和前后废话） */
  function extractFreeRoot(code) {
    var s = String(code || '').replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '').trim();
    var i = s.indexOf('<div data-fr-root');
    if (i < 0) i = s.indexOf('<div');
    if (i < 0) return '';
    var j = s.lastIndexOf('</div>');
    if (j < 0 || j <= i) return '';
    var out = s.slice(i, j + 6);
    return /data-fr-root/.test(out) ? out : '';
  }

  function runSkelB(style, fType, it) {
    return chat([
      { role: 'system', content: '只输出 HTML 片段，不要解释、不要代码块。' },
      { role: 'user', content: skelSvgPrompt(style, fType, it) }
    ], 0.2).then(function (code) {
      var html = extractFreeRoot(code);
      if (!html) throw new Error('模型没有返回可用的版式');
      var m = /height:\s*(\d+(?:\.\d+)?)px/i.exec(html);
      return { html: html, w: 1080, h: m ? Math.round(Number(m[1])) : 320 };
    });
  }

  async function imageLoop(prompt, style, label, refs) {
    /* 生成 → 预览确认；不满意可反复重新生成，直到采用或放弃。
       预览标题必须点明「照哪个风格样板画的」，否则会被当成「把原图重画了一遍」。 */
    var sname = (style && style.name) || '参考风格';
    for (;;) {
      var res;
      try {
        res = await generateImage(prompt, style, refs);
      } catch (e) {
        var c = await askError(e, '图像生成失败');
        if (c === 'retry') continue;
        return null;
      }
      var v = await previewImage(res.imageBlob,
        '照「' + sname + '」风格样板重画的结果',
        (label ? label + ' · ' : '') + '这是照风格样板画的，不是把原图原样再画一遍；确认没问题再采用，不满意可以重新生成');
      if (v === 'adopt') return res;
      if (v === 'cancel') return null;
    }
  }

  /* 头图：整层出一张图。
     参考图分工：
       「风格样板图」= 风格分析里 type=hero-cover 的样板（没有就退回复刻渲染出来的头图参考）→ 只管画法；
       「内容来源图」= 灰稿头图楼层的实景截图（没有就退回灰稿已有的头图位图）→ 只管内容主体；
     文字只取你在确认弹窗里核对过的那几行，一个字都不许模型自己加；
     生成后同样做文字核对，对不上不替换。 */
  async function heroStep(doc, style, hpick, htext) {
    var idx = -1;
    (doc.floors || []).forEach(function (f, i) { if (f.type === 'hero' && idx < 0) idx = i; });
    if (idx < 0) return true;
    /* 你在确认弹窗里选了「保留灰稿现有头图」：不重画，也不弹图像模型不可用的提示 */
    if (hpick && hpick[idx] === 'keep') { delete f.heroFull; return true; }
    if (!imageReady()) {
      return await new Promise(function (resolve) {
        var d = openModal({ title: '头图这一步先不画', desc: '当前没有配置图像模型' });
        d.body.innerHTML = '<div class="sk-note">没有检测到可用的图像模型，<b>头图不会重画</b>，会保留灰稿现有的头图（文字排版照常套风格）。' +
          '配置图像模型后重新套用，即可照「' + esc((style && style.name) || '参考') + '」风格样板重画头图。</div>';
        var ok = button('继续', true);
        d.foot.appendChild(ok);
        ok.addEventListener('click', function () { d.close(); resolve(true); });
      });
    }
    var f = doc.floors[idx];
    var heroSample = null;
    samplesOf(style).forEach(function (s) { if (!heroSample && s.type === 'hero-cover') heroSample = s; });
    var styleRef = (heroSample && heroSample.url) || packOf(style).heroRef;
    var contentRef = f.heroimg || heroImageOf(f);
    var lines = (htext && htext[idx]) || [];
    /* 没有任何可照抄的文字、也没有内容来源图 —— 不许生成。
       以前这种情况照样发提示词，模型就照着风格样板编了一套文案出来。 */
    if (!heroTextsAvailable(f, doc, lines) && !contentRef) {
      return await new Promise(function (resolve) {
        var d = openModal({ title: '头图这一步没有画', desc: '这一层读不到可以照抄的文字' });
        d.body.innerHTML = '<div class="sk-note">这一层的灰稿里<b>读不到头图文字</b>（不是标题块，也没有头图图片），' +
          '这种情况下让图像模型去画，它只会自己编一套文案。所以这次<b>头图保留灰稿现有的样子，没有重画</b>。' +
          '<br><br>要重画的话：回到灰稿，把这一层的头图标题写成标题块（或者在确认弹窗里把文字填进去），再套一次。</div>';
        var ok = button('知道了', true);
        d.foot.appendChild(ok);
        ok.addEventListener('click', function () { d.close(); resolve(true); });
      });
    }
    /* 灰稿头图楼层的实景截图：让模型看到内容主体与文字排布 */
    var shot = null;
    try {
      var firstText = (f.blocks || []).filter(function (b) { return !!blockText(b); })[0];
      if (firstText) shot = await shotBlock(firstText, f, doc);
    } catch (e) { shot = null; }
    var refs = [styleRef, contentRef || (shot && shot.dataUrl)].filter(Boolean);
    /* 头图高度：默认沿用复刻头图的版式；但灰稿文字比样板多时【增高】，绝不把字缩到看不清 */
    var spec = (style && style.replica && style.replica.hero && style.replica.hero.fontSpec) || null;
    var texts0 = heroRoleTexts(f, doc, lines);
    var specUse = spec;
    if (spec && spec.W && spec.H) {
      var plan0 = heroRolePlan(spec, texts0);
      var need = 0;
      plan0.forEach(function (p) {
        need = Math.max(need, (p.y || 0) + (p.lines || 1) * p.size * 1.4 + 28);
      });
      if (need > spec.H) {
        specUse = Object.assign({}, spec, { H: Math.round(Math.min(2600, need + 40)) });
      }
    }
    var prompt = heroPrompt(style, f, doc, {
      hasRef1: !!styleRef, hasRef2: !!(contentRef || shot), htext: lines, spec: specUse
    });
    var expect = [];
    (texts0.lines || []).forEach(function (t) { expect.push(t); });
    if (texts0.note) expect.push(texts0.note);
    var ratio = (specUse && specUse.W && specUse.H) ? (specUse.H / specUse.W) : 0;
    for (;;) {
      var res;
      try {
        res = await generateImage(prompt, style, refs, { size: ratio ? ratioSize(specUse.W, specUse.H) : '' });
      } catch (e) {
        var c = await askError(e, '头图生成失败');
        if (c === 'retry') continue;
        return true;
      }
      var dataUrl = await blobToDataUrl(res.imageBlob);
      if (ratio > 0) dataUrl = await cropToRatio(dataUrl, ratio);
      var check = await verifyImage(dataUrl, expect);
      var v = await previewStyled({
        title: '头图的重画结果',
        url: dataUrl,
        shotUrl: (shot && shot.dataUrl) || contentRef || '',
        sampleUrl: styleRef || '',
        sampleName: heroSample ? heroSample.name : '复刻头图',
        target: specUse && specUse.W ? { w: specUse.W, h: specUse.H } : null,
        check: check
      });
      if (v === 'retry') continue;
      if (v !== 'adopt' || !check.ok) return true;      /* 放弃：保留灰稿现有头图 */
      try {
        var url = await saveAsset(dataUrl, '风格头图');
        f.heroimg = url;
        f.heromask = false;
        /* 头图已经是一整张带字的成品图：文字层必须收起来，
           否则原来的标题块会叠在图片上，擦字残影、重影都出来了。
           文字块本身留在灰稿里，随时可以在楼层属性里把「文字层」打开。 */
        f.heroFull = true;
      } catch (e2) {
        toast('头图保存失败：' + e2.message);
      }
      return true;
    }
  }

  /* 头图楼层里的图片（有些灰稿头图不是 heroimg，而是一个 image-slot 块） */
  function heroImageOf(f) {
    var out = '';
    ((f && f.blocks) || []).forEach(function (b) {
      if (out) return;
      var c = b.content || {};
      if (c.src && /^(\/api\/assets|data:|https?:)/.test(String(c.src))) out = String(c.src);
    });
    return out;
  }

  /* ---------- 骨架组件：渲染风格时逐块定夺 A / B ---------- */

  var BASE_TPL = {
    'heading-xl': 1, 'heading-l': 1, 'text-body': 1, 'formula-3': 1, 'source-s': 1,
    'insight-quote': 1, 'insight-list': 1, 'bullet-list': 1, 'quote-hero': 1,
    'style-text': 1, 'style-banner': 1, 'style-point': 1, 'style-tags': 1, 'style-img-round': 1,
    'divider': 1, 'spacer': 1
  };
  /* 自建组件：组件复刻 / 自由画布产出，本身已有完整设计 */
  var CUSTOM_TPL = { 'free-html': 1, 'free-canvas': 1 };

  /* 底稿组件分四类，决定风格怎么作用：
     base   基础灰稿组件 —— 文字 / 分隔这类，tokens 直接映射，保持可编辑
     skel   灰稿视觉组件 —— 图表 / 数据卡 / 流程 / 时间轴等；渲染风格时逐块由你定夺：
                            美化成图（默认推荐）/ 保留原组件 / 做成可编辑版式（兜底）
     img    图片类       —— 已有照片默认保留只套外层；空位默认留空，只有显式选择才画插图
     custom 自建组件     —— 已有完整设计，风格只作用外层容器，内部一个字都不许改
     装饰 / 插画底稿（灰稿）里根本不存在，属于风格自带的固定层，不在这里处理。 */
  function kindOfBlock(b) {
    if (!b || !b.tpl) return 'base';
    if (CUSTOM_TPL[b.tpl]) return 'custom';
    /* 媒体组（图片 / 图片占位 / 图文卡片）天生就是「一张图」，不是骨架组件。
       以前它们被当成 skel，用户一选 A 就让图像模型「照占位图重画占位图」——
       画出来是一个 3D 图片占位图标，跟这一层的内容毫无关系，而且用户根本不知道自己选了什么。 */
    if ((T.compMap[b.tpl] || {}).group === '媒体') return 'img';
    if (BASE_TPL[b.tpl]) return 'base';
    return 'skel';
  }

  /* 图片块：有没有真放图都要能被确认，不能因为没 src 就从确认列表里消失 */
  function isImageBlock(b) {
    if (!b || !b.tpl) return false;
    if (kindOfBlock(b) !== 'img') return false;
    return true;
  }

  var SKEL_KIND_LABEL = { '图表': '图表线框', '数据': '数据组件线框', '媒体': '占位图框', '排版': '结构示意线框' };

  function skelKindOf(b) {
    var comp = T.compMap[b.tpl] || {};
    return SKEL_KIND_LABEL[comp.group] || '骨架组件';
  }

  function backupBlock(b) {
    b._backup = {
      tpl: b.tpl, span: b.span,
      content: clone(b.content),
      style: b.style ? clone(b.style) : null,
      bind: b.bind ? clone(b.bind) : null,
      role: b.role || ''
    };
  }

  /* 视觉组件的处理：只做你在确认弹窗里亲自选过的那几块，没选过的一块都不碰。
     image = 图像模型美化成图（截图 + 完整内容 + 同类样板 + 风格规范 → 校验 → 预览 → 替换）
     html  = 做成可编辑版式（兜底：复杂质感做不出来，但文字和数据能改）
     draw  = 给空图片位照这一层内容画一张插图（绝不画占位图标） */
  async function processVisuals(doc, style, plan) {
    var vpick = (plan && plan.vpick) || {};
    var vsample = (plan && plan.vsample) || {};
    var todo = [];
    (doc.floors || []).forEach(function (f, fi) {
      (f.blocks || []).forEach(function (b, bi) {
        var kind = kindOfBlock(b);
        if (kind !== 'skel' && kind !== 'img') return;
        var key = itemKey(fi, b, bi);
        var pick = vpick[key] || '';
        if (pick !== 'image' && pick !== 'html' && pick !== 'draw') return;
        var comp = T.compMap[b.tpl] || {};
        todo.push({
          key: key, f: fi, b: b, doc: doc, kind: kind, pick: pick,
          sampleId: vsample[key] || '',
          name: comp.name || b.tpl,
          fType: f.type || 'normal'
        });
      });
    });
    if (!todo.length) return { ok: true, done: 0, skipped: 0 };

    if (!imageReady() && todo.some(function (it) { return it.pick !== 'html'; })) {
      return await new Promise(function (resolve) {
        var d = openModal({ title: '图像模型这一步先不画', desc: '当前没有配置图像模型' });
        d.body.innerHTML = '<div class="sk-note">没有检测到可用的图像模型，<b>需要出图的那几块不会生成</b>，会保留灰稿原组件。' +
          '配置图像模型后重新套用即可。</div>';
        var keep = button('继续（这几块保留原样）', true);
        var stop = button('终止套用');
        d.foot.appendChild(stop);
        d.foot.appendChild(keep);
        stop.addEventListener('click', function () { d.close(); resolve({ ok: false }); });
        keep.addEventListener('click', function () { d.close(); resolve({ ok: true, done: 0, skipped: todo.length }); });
      });
    }

    var bd = openModal({
      title: '正在处理你选中的 ' + todo.length + ' 块…',
      desc: '每一块都会先给你看结果，确认后才替换；随时可以终止'
    });
    bd.body.innerHTML = '<div class="sk-busy"><div class="sk-spin"></div><p class="sk-status">请稍候…</p></div>';
    var statusEl = bd.body.querySelector('.sk-status');
    var aborted = false;
    var stopBtn = button('终止套用');
    bd.foot.appendChild(stopBtn);
    stopBtn.addEventListener('click', function () {
      aborted = true;
      stopBtn.disabled = true;
      stopBtn.textContent = '正在停止…';
    });
    var b = {
      set: function (t) { if (statusEl) statusEl.textContent = t; },
      close: bd.close
    };
    var done = 0, skipped = 0;
    for (var i = 0; i < todo.length; i++) {
      if (aborted) break;
      var it = todo[i];
      b.set('第 ' + (i + 1) + ' / ' + todo.length + ' 块：' + it.name);
      try {
        if (it.pick === 'image') {
          var r = await beautifyOne(doc, style, it, it.fType, it.sampleId, function (m) { b.set(m); });
          if (r === 'done') done += 1;
          else if (r === 'stop') { aborted = true; break; }
          else if (r === 'split') {
            /* 拆成两个组件：把内容对半分，两块各自生成一张图，插回这一层原位置 */
            var parts = splitVisualBlock(it.b);
            var fl = (doc.floors || [])[it.f];
            var idx = fl ? fl.blocks.indexOf(it.b) : -1;
            if (!parts || idx < 0) {
              toast('「' + it.name + '」拆不了（没找到可对半分的列表），已保留原组件');
              skipped += 1;
            } else {
              fl.blocks.splice(idx, 1, parts[0], parts[1]);
              var add = parts.map(function (nb, k) {
                return {
                  key: itemKey(it.f, nb, idx + k), f: it.f, b: nb, doc: doc, kind: it.kind, pick: 'image',
                  sampleId: it.sampleId, name: it.name + '（' + (k + 1) + ' / 2）', fType: it.fType, noAsk: true
                };
              });
              todo.splice.apply(todo, [i + 1, 0].concat(add));
              done += 1;
              b.set('已把「' + it.name + '」拆成两块，接下来分别出图');
            }
          } else skipped += 1;
        } else if (it.pick === 'html') {
          b.set('正在把「' + it.name + '」做成可编辑版式…');
          var rr = await runSkelB(style, it.fType, it);
          backupBlock(it.b);
          it.b.tpl = 'free-html';
          it.b.content = { html: rr.html, w: rr.w, h: rr.h };
          delete it.b.bind;
          delete it.b.role;
          it.b._styled = { mode: 'html', at: Date.now() };
          done += 1;
        } else if (it.pick === 'draw') {
          var words = floorText((doc.floors || [])[it.f]).slice(0, 300);
          if (!words && !String(blockText(it.b) || '').trim()) {
            toast('「' + it.name + '」这一层没有任何文字，没法照内容画，已保留原样');
            skipped += 1;
            continue;
          }
          b.set('正在给「' + it.name + '」画一张插图…');
          var res = await imageLoop(drawPrompt(style, it, words), style,
            '正在照这一层的内容画插图', [floorRefOf(style, it.fType)].filter(Boolean));
          if (!res || !res.imageBlob) { skipped += 1; continue; }
          var url = await saveAsset(await blobToDataUrl(res.imageBlob), '风格配图-' + it.b.tpl);
          backupBlock(it.b);
          it.b.tpl = 'image-slot';
          it.b.content = {
            src: url, alt: '', ratio: 'auto', h: 'auto', fit: 'cover',
            radius: clamp((style && style.radius) || 12, 0, 48, 12), cap: false
          };
          delete it.b.bind;
          delete it.b.role;
          it.b._styled = { mode: 'draw', at: Date.now() };
          done += 1;
        }
      } catch (e) {
        skipped += 1;
        toast('「' + it.name + '」处理失败：' + ((e && e.message) || e) + '，已保留原组件');
      }
    }
    b.close();
    if (aborted) return { ok: false, done: done, skipped: skipped };
    return { ok: true, done: done, skipped: skipped };
  }

  /* ============================== 快速换肤（辅助功能，秒出，不调 AI） ============================== */

  /* 只换 tokens（色板 / 字号 / 圆角），不改结构、不调 AI。
     作用范围严格限定在【基础灰稿组件】和【外层容器】：
     - 骨架组件（图表 / 表格 / 占位图 / 结构示意）内部一个字不碰 —— 它们要长出设计，得走 AI 复刻那条路
     - 自建组件（free-html / free-canvas）内部一个字不碰 —— 你自己搭的，风格只配改外层 */
  function quickSkin(doc, style) {
    var pack = packOf(style);
    var u = (style.replica && style.replica.unified) || {};
    var tk = u.tokens || style.tokens || {};
    var ink = tk.ink || '#1F2329', sub = tk.sub || '#46505F', tone = tk.tone || style.tone || '#1B2B45';
    var imgHero = pack.heroMode === 'image';
    doc.meta = doc.meta || {};
    doc.meta.styleId = style.key;
    (doc.floors || []).forEach(function (f, idx) {
      var type = f.type || guessFloorType(f, idx);
      f.type = type;
      /* 外层容器：只换外壳，不动里面的块 */
      if (type === 'hero') {
        if (f.tpl !== 'floor-hero') f.tpl = 'floor-hero';
      } else if (type === 'risk') {
        f.tpl = 'floor-plain';
      } else if (f.tpl === 'floor-hero' || f.tpl === 'floor-plain') {
        f.tpl = 'floor-card';
      }
      var card = type === 'hot' ? (pack.hot || {}) : (pack.normal || {});
      var risk = pack.risk || {};
      (f.blocks || []).forEach(function (b) {
        if (kindOfBlock(b) !== 'base') return;              /* 骨架与自建：一律不碰内部 */
        if (b.bind && b.bind.source) return;                /* 绑了 Wind 的不动 */
        if (!b.content) b.content = {};
        var role = b.role || guessRole(b, type);
        if (b.tpl === 'heading-xl') {
          if (type === 'hero' && imgHero) {
            if (!b.content.color || b.content.color === '#1F2329') b.content.color = '#FFFFFF';
          } else if (card.h2Color) {
            b.content.color = card.h2Color;
          }
          if (type !== 'hero' && card.h2Size) b.content.size = clamp(card.h2Size, 28, 96, 62);
          return;
        }
        if (b.tpl === 'heading-l') {
          if (card.h2Color) b.content.color = card.h2Color;
          if (card.h2Size) b.content.size = clamp(card.h2Size, 22, 72, 40);
          return;
        }
        if (b.tpl === 'text-body') {
          if (type === 'risk') {
            if (risk.color) b.content.color = risk.color;
            if (risk.size) b.content.size = clamp(risk.size, 13, 40, 20);
          } else {
            if (card.bodyColor || sub) b.content.color = card.bodyColor || sub;
            if (card.bodySize) b.content.size = clamp(card.bodySize, 13, 40, 28);
          }
          b.role = role;
          return;
        }
        if (b.tpl === 'source-s') {
          b.content.color = sub;
          return;
        }
        if (b.tpl === 'insight-quote') {
          b.content.color = tone;
          return;
        }
      });
    });
    return doc;
  }

  /* ============================== 一键套风格主流程 ============================== */

  function currentDocName() {
    var el = document.getElementById('pushDocName');
    return el ? String(el.textContent || '').trim() : '';
  }

  async function saveAsNew(doc, style, srcDoc) {
    var save = busy('正在另存为新长图…', '原灰稿保留，新文档完全可编辑');
    try {
      if (window.PUSH && PUSH.isDirty && PUSH.isDirty() && PUSH.saveNow) {
        try { await PUSH.saveNow(); } catch (e) {}
      }
      var base = currentDocName() || (srcDoc.meta && srcDoc.meta.title) || '长图';
      var name = (String(base).trim() + ' · ' + (style.name || '风格')).slice(0, 60);
      var j = await postJson(DOC_API, { name: name, doc: doc });
      save.close();
      toast('已生成新长图「' + name + '」，原稿保留');
      if (window.PUSH && PUSH.openDoc && j && j.id) await PUSH.openDoc(j.id);
    } catch (e) {
      save.close();
      toast('保存新长图失败：' + e.message);
      await notSaved('新长图没存上：' + ((e && e.message) || e), (style && style.name) || '风格');
    }
  }

  /* 没走到「另存为新长图」就必须明说，不能静默回到画布让人以为套完了 */
  function notSaved(why, sname) {
    return new Promise(function (resolve) {
      var d = openModal({ title: '这次没有生成新长图', desc: why || '' });
      d.body.innerHTML =
        '<div class="sk-note">套用「' + esc(sname || '风格') + '」的流程停在了这一步：<br><b>' + esc(why || '已中止') + '</b><br>' +
        '当前画布上的灰稿<b>一个字都没有改</b>，也没有新建任何长图。想重新来就再点一次「一键套风格」。</div>';
      var ok = button('知道了', true);
      d.foot.appendChild(ok);
      ok.addEventListener('click', function () { d.close(); resolve(); });
    });
  }

  /* 主路径：AI 复刻套风格
     识别灰稿 → 你逐块确认 → 套文字与容器样式 → 头图整张出图（文字只取你确认过的几行）
     → 视觉组件逐块美化成图（截图 + 完整内容 + 同类样板 + 风格规范 → 校验 → 你预览确认）
     → 程序组装另存为新长图 */
  async function runPipeline(style, srcDoc) {
    var sname = (style && style.name) || '风格';
    /* 没有做过「风格分析」的风格（老风格 / 内置风格）走不了这条路：没有组件级样板，
       图像模型不知道同类组件长什么样，画出来必然和风格没关系 —— 明说，不硬跑。 */
    if (!analysisOf(style)) {
      await new Promise(function (resolve) {
        var d = openModal({ title: '这个风格还不能「美化成图」', desc: '缺少风格分析与组件级样板' });
        d.body.innerHTML = '<div class="sk-note">「' + esc(sname) + '」<b>没有做过风格分析</b>（不是新版复刻向导存下来的风格），' +
          '里面没有风格规范，也没有组件级视觉样板。这种情况下让图像模型去画，结果既不像灰稿也不像风格。<br><br>' +
          '可以先用「快速换肤」只换配色；或者去风格库用新版复刻向导重新复刻一张长图（会多出「分析风格」这一步）。</div>';
        var ok = button('知道了', true);
        d.foot.appendChild(ok);
        ok.addEventListener('click', function () { d.close(); resolve(); });
      });
      return;
    }
    var b = busy('AI 正在识别楼层与文字角色…', '识别完会先让你确认');
    try {
      var pred = await predictPlan(srcDoc);
      b.close();
      var plan = await confirmPlan(srcDoc, pred, style);
      if (!plan) { await notSaved('你在「确认楼层与文字角色」那一步取消了', sname); return; }
      var doc = clone(srcDoc);
      applyPlan(doc, plan, style);
      var okHero = await heroStep(doc, style, plan.hpick, plan.htext);
      if (!okHero) { await notSaved('头图这一步中断了', sname); return; }
      var res = await processVisuals(doc, style, plan);
      if (!res || !res.ok) { await notSaved('你在处理视觉组件那一步终止了套用', sname); return; }
      await saveAsNew(doc, style, srcDoc);
    } catch (e) {
      try { b.close(); } catch (e2) {}
      await notSaved('中途出错了：' + ((e && e.message) || e), sname);
    }
  }

  /* 辅助路径：快速换肤 —— 只换 tokens，不调 AI，秒出。
     骨架组件和自建组件内部一律不碰（要长出设计请走上面的主路径）。 */
  async function runQuickSkin(style, srcDoc) {
    var doc = clone(srcDoc);
    quickSkin(doc, style);
    await saveAsNew(doc, style, srcDoc);
  }

  function openApply() {
    var E = window.PushEditor;
    if (!E || !E.getDoc) { toast('请先打开一篇长图再套风格'); return; }
    var doc = E.getDoc();
    if (!doc || !doc.floors || !doc.floors.length) { toast('当前画布还没有楼层，先排好灰稿'); return; }
    var list = styleList();
    if (!list.length) { toast('风格库还是空的，先去风格库新建或复刻一个风格'); return; }
    var d = openModal({
      title: '套风格',
      desc: '先选一个风格，再选怎么套。只会新建文档，不会覆盖当前灰稿',
      wide: true
    });
    var cards = list.map(function (s, i) {
      var an = analysisOf(s);
      var comps = an && Array.isArray(an.comps) ? an.comps.length : 0;
      return '<div class="sk-style" data-i="' + i + '">' +
        '<div class="sw">' + swatches(s) + '</div>' +
        '<b>' + esc(s.name || s.key) + '</b>' +
        '<em>' + esc(s.category || '通用') + (s.custom ? ' · 自定义' : ' · 内置') +
        (an ? (' · 已分析 · 样板 ' + comps + ' 个') : ' · 未分析（只能快速换肤）') + '</em></div>';
    }).join('');
    d.body.innerHTML =
      '<div class="sk-note">' +
      '<b>AI 复刻套风格</b>：先让你逐块确认；文字保持可编辑；' +
      '灰稿里的<b>图表 / 数据卡 / 流程 / 时间轴</b>这类视觉组件会由图像模型美化成一张图 —— ' +
      '内容取灰稿这一块（文字数字逐字照抄），画法照风格里<b>同类组件的样板</b>；' +
      '生成后会核对文字和数值，对不上不会替换进画布；原组件保留，可还原、可改完重新生成。<br>' +
      '<b>快速换肤</b>：只换配色 / 字号 / 圆角，<b>不调 AI、秒出</b>。' +
      '骨架组件和你自己搭的组件<b>内部一个字都不动</b>，只改外层容器和基础文字。' +
      '</div>' +
      '<div class="sk-styles">' + cards + '</div>';
    var chosen = null;
    var cancel = button('取消');
    var quick = button('快速换肤（只换配色）');
    var ai = button('AI 复刻套风格', true);
    quick.disabled = true;
    ai.disabled = true;
    d.foot.appendChild(cancel);
    d.foot.appendChild(quick);
    d.foot.appendChild(ai);
    cancel.addEventListener('click', d.close);
    function refresh() {
      quick.disabled = !chosen;
      ai.disabled = !chosen;
    }
    Array.prototype.forEach.call(d.body.querySelectorAll('.sk-style'), function (card) {
      card.addEventListener('click', function () {
        var style = list[Number(card.getAttribute('data-i'))];
        if (!style) return;
        chosen = style;
        Array.prototype.forEach.call(d.body.querySelectorAll('.sk-style'), function (c) {
          c.style.borderColor = (c === card) ? '#2E7CF6' : '';
          c.style.boxShadow = (c === card) ? '0 6px 18px rgba(46,124,246,.14)' : '';
        });
        refresh();
      });
    });
    quick.addEventListener('click', function () {
      if (!chosen) return;
      d.close();
      runQuickSkin(chosen, doc);
    });
    ai.addEventListener('click', function () {
      if (!chosen) return;
      d.close();
      runPipeline(chosen, doc);
    });
  }

  /* ============================== 还原 / 重新生成：位图块 ↔ 原组件 ============================== */

  function findBlockIn(doc, bid) {
    var hit = null, fi = -1;
    (doc.floors || []).forEach(function (f, i) {
      (f.blocks || []).forEach(function (b) { if (b.id === bid) { hit = b; fi = i; } });
    });
    return { block: hit, fi: fi };
  }

  function restoreBlock(bid) {
    var E = window.PushEditor;
    if (!E || !E.getDoc) { toast('编辑器还没准备好'); return; }
    var doc = E.getDoc();
    var hit = findBlockIn(doc, bid).block;
    if (!hit || !hit._backup) { toast('这个块没有可还原的备份'); return; }
    var bk = hit._backup;
    hit.tpl = bk.tpl;
    hit.span = bk.span;
    hit.content = clone(bk.content);
    if (bk.style) hit.style = clone(bk.style); else delete hit.style;
    if (bk.bind) hit.bind = clone(bk.bind); else delete hit.bind;
    if (bk.role) hit.role = bk.role; else delete hit.role;
    /* 还原后不能把「这一块曾经被美化成图」的记号一起删掉：
       否则你改完内容就没有入口重新生成了（工具条上两个按钮都会消失）。
       记成 restored —— 「还原」不再出现（否则会把你刚改的内容又覆盖回原始内容），
       「重新生成」继续可用。 */
    var prev = hit._styled || {};
    hit._styled = {
      mode: 'restored', at: Date.now(),
      sample: prev.sample || '', sampleName: prev.sampleName || '', type: prev.type || ''
    };
    try {
      if (E.state && typeof E.state.onChange === 'function') E.state.onChange(doc);
    } catch (e) {}
    try { E.render(); } catch (e2) {}
    toast('已还原为可编辑组件（数值与 Wind 绑定一起恢复）；改完内容可以点「重新生成」');
  }

  /* 把一个被美化成位图的块重新生成，走一遍「截图 → 样板 → 生成 → 校验 → 预览」：
     · 还是位图：先按备份还原成原组件，再生成；
     · 已经还原过（你改过内容）：直接按现在的内容生成，不覆盖你的修改。 */
  async function regenBlock(bid) {
    var E = window.PushEditor;
    if (!E || !E.getDoc) { toast('编辑器还没准备好'); return; }
    var doc = E.getDoc();
    var found = findBlockIn(doc, bid);
    var b = found.block;
    if (!b) { toast('找不到这个块'); return; }
    if (!b._backup) { toast('这个块不是套风格生成的，没有可重新生成的原始内容'); return; }
    var style = null;
    var key = (doc.meta && doc.meta.styleId) || '';
    (T.styles || []).forEach(function (s) { if (s.key === key) style = s; });
    if (!style) { toast('找不到这个文档用的风格'); return; }
    if (!analysisOf(style)) { toast('这个风格没有做过风格分析，无法重新生成'); return; }
    if (!imageReady()) { toast('还没有配置图像模型'); return; }
    var meta = b._styled || {};
    var bk = b._backup;
    var tpl = bk.tpl, name = (T.compMap[tpl] || {}).name || tpl;
    /* 还是位图（没还原过）：先按备份还原成原组件，再生成。
       已经还原过（你可能改过内容）：直接按【现在的内容】生成，绝不再用备份覆盖你的修改。 */
    if (meta.mode !== 'restored') restoreBlock(bid);
    var fresh = findBlockIn(E.getDoc(), bid);
    var comp = T.compMap[fresh.block.tpl] || {};
    /* 还原后如果变回「一张原图」，仍然按原图重画处理（内容只在图里） */
    var isImg = kindOfBlock(fresh.block) === 'img' && !!(fresh.block.content && fresh.block.content.src);
    var it = {
      key: 'regen_' + bid, f: fresh.fi, b: fresh.block, doc: E.getDoc(), kind: isImg ? 'img' : 'skel',
      name: comp.name || name
    };
    var fType = ((E.getDoc().floors || [])[fresh.fi] || {}).type || 'normal';
    var r = await beautifyOne(E.getDoc(), style, it, fType, meta.sample || '', null);
    try {
      if (E.state && typeof E.state.onChange === 'function') E.state.onChange(E.getDoc());
    } catch (e) {}
    try { E.render(); } catch (e2) {}
    toast(r === 'done' ? '已按最新内容重新生成' : '这次没有替换，保留原组件');
  }

  /* ============================== 按钮注入 / 初始化 ============================== */

  /* 只注入样式；工具栏不再挂「一键套风格」。
     套风格现在就是换皮（走风格下拉的 setStyle），逐块图像重绘属于组件复刻，
     由编辑器里每块的「重新生成」单独触发，不再由套风格代劳。 */
  function mountButtons() {
    injectCss();
  }

  function init() {
    mountButtons();
    var pending = false;
    try {
      var mo = new MutationObserver(function () {
        if (pending) return;
        pending = true;
        setTimeout(function () { pending = false; mountButtons(); }, 260);
      });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  window.PushStyleKit = {
    openApply: openApply,
    quickSkin: quickSkin,
    restoreBlock: restoreBlock,
    regenBlock: regenBlock,
    textReady: textReady,
    imageReady: imageReady,
    /* 仅供离线自测与排查用 */
    _dbg: {
      blockStrings: blockStrings,
      blockContentJson: blockContentJson,
      visualTypeOf: visualTypeOf,
      samplesOf: samplesOf,
      matchSample: matchSample,
      styleSpecText: styleSpecText,
      visualChoices: visualChoices,
      beautifyPrompt: beautifyPrompt,
      verifyImage: verifyImage,
      normText: normText,
      lcsRatio: lcsRatio,
      kindOfBlock: kindOfBlock,
      itemKey: itemKey,
      ratioSize: ratioSize
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
