/* 风格复刻流程（第一期：真实代码路径 + 桩模型）
 * 开关：?replica=1 开启；默认关闭时本模块不注册事件、不改 DOM、不发请求。
 * 模型调用一律经过 callModel()：第一期只返回 MOCK，else 分支只 Promise.reject。 */
(function () {
  'use strict';

  /* ================= 1) 开关 ================= */

  /* 地址带 ?replica=1 时把开关记到本机，之后直接打开普通地址也保持开启；
     带 ?replica=0 时清除。这样测试时不用每次手敲参数。 */
  function replicaOn() {
    try {
      if (/[?&]replica=1\b/.test(location.search)) {
        try { localStorage.setItem('style.replica', '1'); } catch (e2) {}
        return true;
      }
      if (/[?&]replica=0\b/.test(location.search)) {
        try { localStorage.removeItem('style.replica'); } catch (e2) {}
        return false;
      }
      return localStorage.getItem('style.replica') === '1';
    } catch (e) { return false; }
  }

  /* 地址带 ?stub=1 → 全部走桩（不花钱、离线可用）；不带 → 第 1/2/6 步走真模型。
     读不到地址时按走桩处理，宁可看到假数据也不要意外花钱。 */
  function stubOn() {
    try { return /[?&]stub=1\b/.test(location.search); } catch (e) { return true; }
  }

  /* ================= 2) 工具 ================= */

  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; });
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function postJson(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || j.ok === false) throw new Error((j && j.error) || ('HTTP ' + r.status));
        return j;
      });
    });
  }

  var toastTimer = null;
  function toast(msg) {
    var old = document.querySelector('.sr-toast');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var n = el('div', 'sr-toast', msg);
    document.body.appendChild(n);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (n.parentNode) n.parentNode.removeChild(n);
    }, 2600);
  }

  function pick(options, id) {
    var hit = null;
    (options || []).forEach(function (o) { if (o && o.id === id) hit = o; });
    return hit || (options && options[0]) || null;
  }

  /* ================= 3) MOCK（第一期假数据，集中在这里） ================= */

  var P = {
    dark: '#1B2B45', gold: '#B9762A', ink: '#17202E', sub: '#4E5765',
    line: '#E2DDD3', paper: '#FDFAF4', cream: '#F7F3EC', soft: '#EFE9DF'
  };
  var FONT = 'font-family:Microsoft YaHei,sans-serif;';

  /* --- 头图样板 --- */
  function heroHtml(v) {
    var base = 'width:1080px;height:620px;box-sizing:border-box;position:relative;overflow:hidden;' + FONT;
    if (v === 'b') {
      return '<div style="' + base + 'padding:84px 72px;background:linear-gradient(180deg,#FDFAF4 0%,#F2ECE1 100%);color:' + P.ink + '">'
        + '<div style="display:inline-block;padding:8px 18px;border:1px solid ' + P.gold + ';color:' + P.gold + ';font-size:18px;letter-spacing:4px">指数观察</div>'
        + '<div style="margin-top:40px;font-size:64px;font-weight:700;line-height:1.2;letter-spacing:1px">宽基配置的<br><span style="color:' + P.gold + '">价值重估</span></div>'
        + '<div style="margin-top:30px;font-size:21px;line-height:1.8;color:' + P.sub + ';max-width:700px">增量资金持续入场，指数化配置的性价比正在被重新定价</div>'
        + '<div style="position:absolute;right:0;bottom:0;width:360px;height:220px;background:' + P.dark + '"></div>'
        + '</div>';
    }
    if (v === 'c') {
      return '<div style="' + base + 'background:' + P.dark + ';color:#F4EFE7">'
        + '<div style="position:absolute;left:0;top:0;width:100%;height:240px;background:linear-gradient(90deg,' + P.gold + ' 0%,#8A5316 100%);opacity:.9"></div>'
        + '<div style="position:absolute;left:72px;top:110px;font-size:96px;font-weight:800;letter-spacing:8px;line-height:1">宽基</div>'
        + '<div style="position:absolute;left:76px;top:300px;font-size:40px;line-height:1.6;color:#EDE4D4">配置价值重估 · 增量资金加速入场</div>'
        + '<div style="position:absolute;left:76px;bottom:64px;font-size:20px;color:rgba(237,228,212,.6);letter-spacing:3px">博道基金 · 指数投资月报</div>'
        + '</div>';
    }
    return '<div style="' + base + 'padding:84px 72px;background:linear-gradient(158deg,' + P.dark + ' 0%,#0E1725 100%);color:#F4EFE7">'
      + '<div style="position:absolute;right:-180px;top:-160px;width:680px;height:680px;border-radius:50%;background:radial-gradient(circle,rgba(185,118,42,.5),rgba(185,118,42,0) 66%)"></div>'
      + '<div style="position:relative;width:64px;height:6px;background:' + P.gold + '"></div>'
      + '<div style="position:relative;margin-top:36px;font-size:66px;font-weight:800;line-height:1.18;letter-spacing:2px">宽基配置<br>价值重估</div>'
      + '<div style="position:relative;margin-top:30px;font-size:22px;line-height:1.8;color:rgba(244,239,231,.72);max-width:660px">增量资金持续入场，指数化配置的性价比正在被重新定价</div>'
      + '</div>';
  }

  /* --- 楼层卡片样板 --- */
  function cardHtml(kind, v) {
    var isHot = kind === 'hot';
    var title = isHot ? '增量资金加速入市 宽基配置价值提升' : '宽基指数近一年走势';
    var body = isHot
      ? '10月末，保险资金持有A股流通市值达1.71万亿元，环比增长8.74%，政策持续引导中长期资金入市。'
      : '近一年沪深300与中证A500震荡上行，波动率逐步收敛，估值分位仍处中位偏下区间。';
    var nums = isHot
      ? [['1.71', '万亿元', '保险资金持股市值'], ['8.74', '%', '环比增长'], ['3.66', '亿元', '固收类专项申购']]
      : [['+12.4', '%', '近一年涨幅'], ['18.7', '倍', '估值分位'], ['2.1', '%', '年化波动']];
    var badge = isHot ? '热点直击' : '数据观察';
    var wrap = 'width:1080px;box-sizing:border-box;' + FONT;
    var numRow = '<div style="display:flex;gap:16px;margin-top:26px">' + nums.map(function (n) {
      return '<div style="flex:1;padding:16px 18px;border-radius:10px;background:' + P.soft + '">'
        + '<div style="font-size:28px;font-weight:700;color:' + P.gold + '">' + n[0] + '<span style="font-size:14px;margin-left:3px">' + n[1] + '</span></div>'
        + '<div style="margin-top:6px;font-size:13px;color:' + P.sub + '">' + n[2] + '</div></div>';
    }).join('') + '</div>';

    if (v === 'b') {
      return '<div style="' + wrap + 'height:300px;padding:34px 40px;background:#fff;border-radius:16px;box-shadow:0 18px 44px -28px rgba(23,32,46,.4)">'
        + '<div style="display:inline-block;padding:5px 14px;border-radius:20px;background:' + P.dark + ';color:#F4EFE7;font-size:13px;letter-spacing:2px">' + badge + '</div>'
        + '<div style="margin-top:16px;font-size:27px;font-weight:700;color:' + P.ink + ';line-height:1.4">' + title + '</div>'
        + '<div style="margin-top:12px;font-size:15px;line-height:1.9;color:' + P.sub + '">' + body + '</div>'
        + '</div>';
    }
    if (v === 'c') {
      return '<div style="' + wrap + 'height:300px;padding:0;background:' + P.paper + ';border:1px solid ' + P.line + ';border-radius:4px;overflow:hidden">'
        + '<div style="height:6px;background:' + P.gold + '"></div>'
        + '<div style="padding:26px 36px">'
        + '<div style="font-size:13px;color:' + P.gold + ';letter-spacing:3px">' + badge + '</div>'
        + '<div style="margin-top:12px;font-size:26px;font-weight:700;color:' + P.ink + ';line-height:1.4">' + title + '</div>'
        + '<div style="margin-top:10px;font-size:15px;line-height:1.9;color:' + P.sub + '">' + body + '</div>'
        + '</div></div>';
    }
    return '<div style="' + wrap + 'height:300px;padding:32px 40px;background:#fff;border:1px solid ' + P.line + ';border-left:5px solid ' + P.gold + ';border-radius:6px">'
      + '<div style="display:inline-block;padding:4px 12px;border:1px solid ' + P.gold + ';color:' + P.gold + ';font-size:12px;letter-spacing:2px">' + badge + '</div>'
      + '<div style="margin-top:14px;font-size:26px;font-weight:700;color:' + P.ink + ';line-height:1.45">' + title + '</div>'
      + '<div style="margin-top:10px;font-size:15px;line-height:1.9;color:' + P.sub + '">' + body + '</div>'
      + numRow
      + '</div>';
  }

  /* --- 楼层文本样板 --- */
  function textHtml(kind, v) {
    var isHot = kind === 'hot';
    var body = isHot
      ? '从资金结构看，保险与理财的权益仓位仍处低位，增量入市更偏向宽基与红利资产；指数化工具在低费率与透明度上的优势，使其成为承接长钱的主要通道。'
      : '指数近一年呈现震荡上行格局，成交量温和放大；行业轮动速度放缓，宽基的相对收益稳定性提升。';
    var wrap = 'width:1080px;box-sizing:border-box;' + FONT;
    if (v === 'b') {
      return '<div style="' + wrap + 'height:260px;padding:30px 40px;background:#fff">'
        + '<div style="font-size:32px;font-weight:800;color:' + P.ink + ';line-height:1.35">资金结构正在变化</div>'
        + '<div style="margin-top:14px;font-size:14.5px;line-height:2;color:' + P.sub + '">' + body + '</div>'
        + '</div>';
    }
    if (v === 'c') {
      return '<div style="' + wrap + 'height:260px;padding:30px 40px;background:' + P.cream + '">'
        + '<div style="display:flex;gap:14px">'
        + '<div style="width:4px;background:' + P.gold + '"></div>'
        + '<div><div style="font-size:22px;font-weight:700;color:' + P.ink + ';line-height:1.5">资金结构正在变化</div>'
        + '<div style="margin-top:12px;font-size:14.5px;line-height:2;color:' + P.sub + '">' + body + '</div></div>'
        + '</div></div>';
    }
    return '<div style="' + wrap + 'height:260px;padding:30px 40px;background:#fff">'
      + '<div style="font-size:24px;font-weight:700;color:' + P.ink + ';line-height:1.5">资金结构正在变化</div>'
      + '<div style="margin-top:12px;font-size:14.5px;line-height:2.05;color:' + P.sub + '">' + body + '</div>'
      + '</div>';
  }

  /* --- 楼层配图样板（纯 CSS 画，不引外部资源） --- */
  function imgHtml(kind, v) {
    var isHot = kind === 'hot';
    var cap = isHot ? '保险资金权益仓位变化' : '宽基指数近一年走势';
    var wrap = 'width:1080px;box-sizing:border-box;position:relative;overflow:hidden;' + FONT;
    if (v === 'b') {
      return '<div style="' + wrap + 'height:320px;background:' + P.dark + '">'
        + '<div style="position:absolute;inset:0;background-image:radial-gradient(rgba(244,239,231,.22) 1px,transparent 1px);background-size:22px 22px"></div>'
        + '<div style="position:absolute;left:40px;right:40px;bottom:8px;height:200px;display:flex;align-items:flex-end;gap:18px">'
        + [38, 52, 46, 64, 58, 76, 88].map(function (h) {
          return '<div style="flex:1;height:' + h + '%;background:linear-gradient(180deg,' + P.gold + ',rgba(185,118,42,.35));border-radius:3px 3px 0 0"></div>';
        }).join('')
        + '</div>'
        + '<div style="position:absolute;left:40px;top:24px;font-size:14px;letter-spacing:2px;color:rgba(244,239,231,.75)">' + cap + '</div>'
        + '</div>';
    }
    if (v === 'c') {
      return '<div style="' + wrap + 'height:320px;background:linear-gradient(120deg,#F7F3EC,#E7DFD2)">'
        + '<div style="position:absolute;left:-60px;top:-80px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,rgba(185,118,42,.35),rgba(185,118,42,0) 62%)"></div>'
        + '<div style="position:absolute;left:40px;bottom:26px;font-size:15px;color:' + P.sub + ';letter-spacing:2px">' + cap + '</div>'
        + '<div style="position:absolute;right:48px;top:60px;width:260px;height:180px;border:1px solid rgba(185,118,42,.5);border-radius:12px;background:rgba(255,255,255,.55)"></div>'
        + '</div>';
    }
    return '<div style="' + wrap + 'height:320px;background:' + P.soft + '">'
      + '<div style="position:absolute;left:40px;right:40px;top:52px;bottom:56px;background:#fff;border-radius:12px;box-shadow:0 14px 36px -26px rgba(23,32,46,.5);display:flex;align-items:flex-end;gap:14px;padding:20px 24px">'
      + [46, 58, 50, 70, 62, 84].map(function (h) {
        return '<div style="flex:1;height:' + h + '%;background:' + (h > 70 ? P.gold : P.dark) + ';border-radius:3px 3px 0 0;opacity:' + (h > 70 ? 1 : .72) + '"></div>';
      }).join('')
      + '</div>'
      + '<div style="position:absolute;left:40px;bottom:24px;font-size:15px;color:' + P.sub + '">' + cap + '</div>'
      + '</div>';
  }

  /* --- 风险提示样板 --- */
  function riskHtml(v) {
    var wrap = 'width:1080px;box-sizing:border-box;' + FONT;
    var txt = '本材料仅供参考，不构成投资建议。基金有风险，投资须谨慎。指数历史表现不预示未来收益，请根据自身风险承受能力选择产品。';
    if (v === 'b') {
      return '<div style="' + wrap + 'height:300px;padding:34px 40px;background:' + P.soft + ';border-radius:12px">'
        + '<div style="font-size:16px;font-weight:700;color:' + P.ink + '">风险提示</div>'
        + '<div style="margin-top:12px;font-size:13.5px;line-height:2;color:' + P.sub + '">' + txt + '</div></div>';
    }
    if (v === 'c') {
      return '<div style="' + wrap + 'height:300px;padding:34px 0 0;background:transparent">'
        + '<div style="height:1px;background:' + P.line + '"></div>'
        + '<div style="margin-top:26px;font-size:12.5px;line-height:2.1;color:#8A8578;letter-spacing:.4px">' + txt + '</div></div>';
    }
    return '<div style="' + wrap + 'height:300px;padding:32px 40px;background:#fff;border:1px solid ' + P.line + '">'
      + '<div style="font-size:15px;font-weight:700;color:' + P.ink + ';letter-spacing:2px">风险提示</div>'
      + '<div style="margin-top:14px;font-size:13px;line-height:2;color:#8A8578">' + txt + '</div></div>';
  }

  function segList() {
    var raw = [
      ['hero', 0.15], ['hot', 0.11], ['normal', 0.13], ['hot', 0.12], ['normal', 0.12],
      ['hot', 0.11], ['normal', 0.13], ['normal', 0.08], ['risk', 0.05]
    ];
    var y = 0;
    return raw.map(function (it, i) {
      var seg = { id: 's' + (i + 1), type: it[0], y: Math.round(y * 10000) / 10000, h: it[1] };
      y += it[1];
      return seg;
    });
  }

  var MOCK = {
    segments: function () {
      return { segs: segList() };
    },
    hero: function () {
      return {
        prompt: '深墨渐层底，右上暖金光晕压暗角；主标题超大字重、左对齐、两行断句；金色细分隔线；副标题字号小一号、字距放宽，整体留白多、无边框装饰。',
        options: [
          { id: 'a', label: '深墨暖金', desc: '深墨渐层 + 右上暖金光晕，主标题两行断句', h: 620, html: heroHtml('a') },
          { id: 'b', label: '暖白描金', desc: '米白底 + 金色描边标签，标题深墨、金色强调词', h: 620, html: heroHtml('b') },
          { id: 'c', label: '色块分割', desc: '顶部金色大色块 + 竖排超大字，底部落款', h: 620, html: heroHtml('c') }
        ]
      };
    },
    floor: function (p) {
      var kind = (p && p.kind) === 'normal' ? 'normal' : 'hot';
      return {
        card: {
          options: [
            { id: 'a', label: '白卡描边', desc: '白底细描边 + 左侧金色竖条，带数字条', h: 300, html: cardHtml(kind, 'a') },
            { id: 'b', label: '白卡投影', desc: '无描边，靠大投影浮起，深色胶囊徽标', h: 300, html: cardHtml(kind, 'b') },
            { id: 'c', label: '米色顶条', desc: '米色底 + 顶部金条，直角近方，更稳', h: 300, html: cardHtml(kind, 'c') }
          ]
        },
        text: {
          options: [
            { id: 'a', label: '常规小标题', desc: '24px 标题 + 15px 正文，行距 2.05', h: 260, html: textHtml(kind, 'a') },
            { id: 'b', label: '大标题重排版', desc: '32px 特粗标题，正文更紧凑', h: 260, html: textHtml(kind, 'b') },
            { id: 'c', label: '米底竖线引文', desc: '米色底 + 金色竖线，正文略缩进', h: 260, html: textHtml(kind, 'c') }
          ]
        },
        img: {
          prompt: '低饱和暖灰调，抽象柱状/光斑意象，深墨与暖金双色，无照片质感，留白偏多。',
          options: [
            { id: 'a', label: '白卡柱状', desc: '白卡内嵌双色柱状，暖金高亮末柱', h: 320, html: imgHtml(kind, 'a') },
            { id: 'b', label: '深底点阵', desc: '深墨底 + 点阵纹理 + 金色柱形', h: 320, html: imgHtml(kind, 'b') },
            { id: 'c', label: '米底光斑', desc: '米色底 + 暖金光斑 + 描边框', h: 320, html: imgHtml(kind, 'c') }
          ]
        }
      };
    },
    risk: function () {
      return {
        options: [
          { id: 'a', label: '白卡描边', desc: '白底细描边，标题加粗字距放宽', h: 300, html: riskHtml('a') },
          { id: 'b', label: '浅米底块', desc: '浅米色圆角底块，无描边', h: 300, html: riskHtml('b') },
          { id: 'c', label: '细线分隔', desc: '仅一条细线 + 小字，最轻', h: 300, html: riskHtml('c') }
        ]
      };
    },
    unify: function () {
      return {
        bg: {
          options: [
            { id: 'a', label: '暖白底', desc: 'FDFAF4，接近纸张，最通用', css: 'background:#FDFAF4' },
            { id: 'b', label: '米灰底', desc: 'F2ECE1，更沉，适合研报', css: 'background:#F2ECE1' },
            { id: 'c', label: '深墨底', desc: '1B2B45，整套深色，适合路演', css: 'background:#1B2B45' }
          ]
        },
        tokens: {
          page: '#FDFAF4', card: '#FFFFFF', ink: '#17202E', sub: '#4E5765',
          line: '#E2DDD3', tone: '#1B2B45', accent: '#B9762A',
          series: ['#1B2B45', '#B9762A', '#7C8DA6', '#D9C9AE']
        },
        radius: 8,
        fontSet: 'sans',
        skin: 'outline',
        badge: '热点直击',
        category: '通用',
        types: {
          hero: '深墨渐层 · 暖金光晕 · 大字断句',
          hot: '白卡描边 · 金色竖条 · 数字条',
          normal: '白卡 · 常规小标题 · 暖金强调'
        }
      };
    }
  };

  /* ================= 4) 统一模型入口 ================= */

  /* 统一入口：桩模式下全部返回 MOCK；真模式下第 1 / 2 / 3 / 4 / 5 / 6 步都走真模型。
     第 2 步按 state.hero.mode 分成两条：shot（原图直贴，不调模型）/ layered（原位擦字 + 文字层）。 */
  function callModel(kind, payload) {
    if (stubOn()) return Promise.resolve(MOCK[kind](payload || {}));
    if (kind === 'hero') {
      var mode = (state.hero && state.hero.mode) || 'shot';
      return mode === 'layered' ? callHeroLayered(payload || {}) : callHeroShot(payload || {});
    }
    if (kind === 'unify') return callUnify(payload || {});
    if (kind === 'floor') return callFloor(payload || {});
    if (kind === 'risk') return callFloor({ kind: 'risk', onStep: payload.onStep, ac: payload.ac });
    return Promise.reject(new Error('这一步还没接真模型：' + kind));
  }

  /* ================= 4.6) 位图素材：内联 / 反内联 ================= */
  /* 为什么不能直接写 <img src="/api/assets/file/ast-x">：
     1) FreeReplica 会往样板里注入 CSP（img-src data: blob:），站内路径会被浏览器拦掉；
     2) FreeReplica.sanitize() 会剥掉非 #/data: 的 src。
     所以落盘只认 data-asset 属性（sanitize 保留 data-*），渲染前把真实图片内联成 data URL。 */
  var ASSET_1PX = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  var assetPulls = {};

  function assetFileUrl(id) { return '/api/assets/file/' + encodeURIComponent(String(id)); }

  function blobDataUrlOf(id) {
    if (!assetPulls[id]) {
      var p = fetch(assetFileUrl(id)).then(function (r) {
        if (!r.ok) throw new Error('素材取不到（HTTP ' + r.status + '）');
        return r.blob();
      }).then(function (b) {
        return new Promise(function (res, rej) {
          var fr = new FileReader();
          fr.onload = function () { res(String(fr.result || '')); };
          fr.onerror = function () { rej(new Error('素材读取失败')); };
          fr.readAsDataURL(b);
        });
      });
      assetPulls[id] = p;
      /* 失败的不要留在缓存里，否则重试永远拿不到 */
      p.catch(function () { if (assetPulls[id] === p) delete assetPulls[id]; });
    }
    return assetPulls[id];
  }

  function inlineAssets(html) {
    var src = String(html || '');
    var doc;
    try { doc = new DOMParser().parseFromString(src, 'text/html'); } catch (e) { return Promise.resolve(src); }
    var imgs = doc.querySelectorAll('img[data-asset]');
    if (!imgs.length) return Promise.resolve(src);
    var jobs = [];
    Array.prototype.forEach.call(imgs, function (im) {
      var id = im.getAttribute('data-asset');
      if (!id) return;
      jobs.push(blobDataUrlOf(id).then(function (url) {
        im.setAttribute('src', url);
        im.removeAttribute('data-asset-missing');
      }).catch(function () {
        /* 缺图不许让楼层塌掉：保留 1×1 占位，补浅灰底和最小高度 */
        im.setAttribute('src', ASSET_1PX);
        im.setAttribute('data-asset-missing', '1');
        var st = String(im.getAttribute('style') || '');
        if (!/background/i.test(st)) st += ';background:#EFE9DF';
        if (!/(^|;)\s*(min-)?height/i.test(st)) st += ';min-height:160px';
        im.setAttribute('style', st.replace(/^;/, ''));
      }));
    });
    return Promise.all(jobs).then(function () {
      return '<!DOCTYPE html>' + doc.documentElement.outerHTML;
    });
  }

  /* 保存前把内联进去的 data URL 换回 1×1 占位，只留 data-asset。 */
  function outlineAssets(html) {
    var src = String(html || '');
    if (src.indexOf('data-asset') < 0) return src;
    var doc;
    try { doc = new DOMParser().parseFromString(src, 'text/html'); } catch (e) { return src; }
    var n = 0;
    Array.prototype.forEach.call(doc.querySelectorAll('img[data-asset]'), function (im) {
      im.setAttribute('src', ASSET_1PX);
      im.removeAttribute('srcset');
      n += 1;
    });
    return n ? ('<!DOCTYPE html>' + doc.documentElement.outerHTML) : src;
  }

  function placeAssets(html, arts) {
    var doc;
    try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) {
      return { html: String(html || ''), placed: 0 };
    }
    var n = 0;
    Array.prototype.forEach.call(doc.querySelectorAll('[data-asset-slot]'), function (im) {
      var slot = im.getAttribute('data-asset-slot');
      var a = arts && arts[slot];
      if (!a || !a.id) return;
      im.removeAttribute('data-asset-slot');
      im.setAttribute('data-asset', a.id);
      im.setAttribute('src', ASSET_1PX);
      n += 1;
    });
    return { html: '<!DOCTYPE html>' + doc.documentElement.outerHTML, placed: n };
  }

  /* ================= 4.7) 第 2 步：头图复刻（真模型） ================= */

  function srcImage() {
    return new Promise(function (res, rej) {
      if (!state || !state.src || !state.src.url) { rej(new Error('还没有参考长图')); return; }
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { rej(new Error('参考长图读不出来')); };
      im.src = state.src.url;
    });
  }

  /* 按段裁真实像素（不是 CSS 背景图），转 JPEG data URL。 */
  function cropShot(im, seg, opt) {
    var o = opt || {};
    var maxW = o.maxW || 1080, maxH = o.maxH || 1600, q = o.quality || 0.82;
    var W = im.naturalWidth || im.width, H = im.naturalHeight || im.height;
    var sy = Math.max(0, Math.round((seg.y || 0) * H));
    var sh = Math.max(1, Math.round((seg.h || 0.2) * H));
    var sc = Math.min(1, maxW / W, maxH / sh);
    var tw = Math.max(1, Math.round(W * sc)), th = Math.max(1, Math.round(sh * sc));
    var cv = document.createElement('canvas');
    cv.width = tw; cv.height = th;
    var cx = cv.getContext('2d');
    cx.fillStyle = '#FFFFFF';
    cx.fillRect(0, 0, tw, th);
    cx.drawImage(im, 0, sy, W, sh, 0, 0, tw, th);
    return { url: cv.toDataURL('image/jpeg', q), w: tw, h: th };
  }

  /* 文本模型本身支持看图时，才在写样板时再附一次图（否则请求会被上游 400）。 */
  function textSeesImage() {
    try {
      var A = window.Api;
      if (!A || typeof A.getTextConfig !== 'function' || typeof A.visionReady !== 'function') return false;
      var t = A.getTextConfig();
      var v = A.visionReady();
      return !!(v && v.ok && t && t.textModel && t.textModel === v.model);
    } catch (e) { return false; }
  }

  function heroCrop() {
    return srcImage().then(function (im) {
      var c = cropShot(im, firstSeg('hero'), { maxW: 1080, maxH: 1600, quality: 0.82 });
      return c;
    });
  }

  function heroVisual(cropUrl, signal) {
    var A = window.Api;
    var v = visionInfo();
    if (!v.ok) throw new Error(v.reason || '视觉模型不可用');
    var cmd = '这张图是一张中文投资长图的顶部头图。请分析它的画风，只返回下面这个 JSON：\n' +
      '{"prompt":"用中文描述这张头图的画风：底色与渐变、主色与强调色、标题字号字重与断句方式、装饰元素、留白比例、整体调性",' +
      '"palette":["#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB"],' +
      '"layout":"一句话说明版式结构",' +
      '"artSlots":[{"slot":"hero-art","desc":"需要生成的插画或背景位图的中文描述"}]}\n' +
      '规则：palette 必须是 5 个 6 位十六进制颜色；artSlots 最多 2 个，纯文字排版不需要位图就返回空数组；不要输出任何解释。';
    return A.visionChat({
      temperature: 0, signal: signal,
      messages: [
        { role: 'system', content: '你是长图视觉分析助手，只返回 JSON，不要解释。' },
        { role: 'user', content: [
          { type: 'text', text: cmd },
          { type: 'image_url', image_url: { url: cropUrl } }
        ] }
      ]
    }).then(function (text) { return jsonFromText(text); });
  }

  function heroHtmlOf(prompt, palette, cropUrl, signal) {
    var A = window.Api;
    if (!A || typeof A.chat !== 'function') throw new Error('文本模型通道没加载出来');
    var cmd = '照下面的画风描述，复刻这张中文投资长图的头图版式，输出一个完整的 HTML 文档。\n' +
      '【画风描述】' + prompt + '\n' +
      '【调色板】' + (palette || []).join(' ') + '\n' +
      '硬性要求：\n' +
      '1) 以 <!DOCTYPE html> 开头，包含 <meta charset="utf-8">；\n' +
      '2) 根容器 width:1080px，高度写成一个具体像素值，并在最后一行用注释报出高度，形如 <!--HEIGHT:620-->；\n' +
      '3) 禁止 <script>，禁止任何外链（src/href 指向网址、link、@import、url(http...)），只能用 HTML + 内联 CSS + <style>；\n' +
      '4) 文字必须是真实中文文案，尽量沿用原图标题；字号、字重、断句按画风描述；\n' +
      '5) 需要插画或背景位图的位置，用 <img data-asset-slot="hero-art" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width:...;height:..."> 占位，不要自己画位图；\n' +
      '6) 不要 markdown 围栏，不要解释，不要省略。';
    var content = cmd;
    if (cropUrl && textSeesImage()) {
      content = [
        { type: 'text', text: cmd + '\n（下面附了原头图，仅供对照版式，不要直接引用它的图片地址）' },
        { type: 'image_url', image_url: { url: cropUrl } }
      ];
    }
    return A.chat({
      temperature: 0.3, maxTokens: 8000, signal: signal,
      messages: [
        { role: 'system', content: '你是长图版式工程师，只输出一段完整的自包含 HTML，不要解释。' },
        { role: 'user', content: content }
      ]
    }).then(function (text) {
      if (!window.FreeReplica || typeof window.FreeReplica.extractHtml !== 'function') {
        throw new Error('可编辑画布模块没加载出来，刷新页面再试');
      }
      var ex = window.FreeReplica.extractHtml(text);
      if (!ex || !ex.ok) throw new Error((ex && ex.error) || '模型没给出完整 HTML');
      if (ex.truncated) throw new Error('模型输出的 HTML 被截断了');
      var m = /HEIGHT\s*[:：]\s*(\d{3,5})/i.exec(String(text)) || /HEIGHT\s*[:：]\s*(\d{3,5})/i.exec(String(ex.html));
      var h = m ? Math.max(120, Math.min(2000, parseInt(m[1], 10))) : 620;
      return { html: ex.html, h: h };
    });
  }

  function compressBlob(blob, maxW, q) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(blob);
      var im = new Image();
      im.onload = function () {
        try {
          var W = im.naturalWidth || maxW, H = im.naturalHeight || maxW;
          var sc = Math.min(1, maxW / W);
          var tw = Math.max(1, Math.round(W * sc)), th = Math.max(1, Math.round(H * sc));
          var cv = document.createElement('canvas');
          cv.width = tw; cv.height = th;
          var cx = cv.getContext('2d');
          cx.fillStyle = '#FFFFFF';
          cx.fillRect(0, 0, tw, th);
          cx.drawImage(im, 0, 0, tw, th);
          var out = cv.toDataURL('image/jpeg', q || 0.8);
          URL.revokeObjectURL(url);
          res(out);
        } catch (e) { URL.revokeObjectURL(url); rej(e); }
      };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('生成的图读不出来')); };
      im.src = url;
    });
  }

  function uploadArt(blob, name) {
    return compressBlob(blob, 1080, 0.8).then(function (dataUrl) {
      return postJson('/api/assets/upload', {
        dataBase64: dataUrl,
        meta: { source: '风格复刻', name: String(name || '复刻').slice(0, 40) }
      }).then(function (j) {
        var a = j && j.asset;
        if (!a || !a.id) throw new Error('素材库没有返回 id');
        return { id: a.id, url: a.url, dataUrl: dataUrl };
      });
    });
  }

  function heroArt(slots, prompt, palette, name, signal, onStep) {
    var A = window.Api;
    if (!A || typeof A.generate !== 'function') return Promise.resolve({});
    var list = (slots || []).slice(0, 2);
    var out = {};
    var chain = Promise.resolve();
    list.forEach(function (slot, i) {
      chain = chain.then(function () {
        if (signal && signal.aborted) throw new Error('已取消');
        onStep && onStep('正在生成插画 ' + (i + 1) + '/' + list.length + '…');
        var key = slot.slot || ('art' + i);
        return A.generate({
          prompt: slot.desc + '；画风：' + String(prompt || '').slice(0, 200) +
            '；主色 ' + (palette || []).slice(0, 3).join(' ') + '；无文字、无水印、无边框',
          size: '3:4', quality: 'high', signal: signal,
          onProgress: function (m) { onStep && onStep('插画 ' + (i + 1) + '：' + m); }
        }).then(function (r) {
          return uploadArt(r && r.imageBlob, (name || '复刻') + '·' + key);
        }).then(function (asset) { out[key] = asset; });
      });
    });
    return chain.then(function () { return out; });
  }

  /* 第 2 步主流程：裁图 → 看画风 → 写样板 → 出插画 → 落到素材库并回填 data-asset。 */
  function callHero(p) {
    var o = p || {};
    var onStep = o.onStep || function () {};
    var ac = o.ac || null;
    var signal = ac ? ac.signal : o.signal;
    var t0 = Date.now();
    var calls = { vision: 0, chat: 0, gen: 0 };

    if (!state.src || !state.src.uploaded) {
      return Promise.reject(new Error('还没选参考长图（当前是占位示意图），先选图再复刻'));
    }
    onStep('正在裁出头图段…');
    var cropRef = null;
    return heroCrop().then(function (crop) {
      cropRef = crop;
      state.hero.crop = crop;
      onStep('视觉模型正在看头图画风…');
      calls.vision += 1;
      return heroVisual(crop.url, signal);
    }).then(function (vis) {
      var prompt = String((vis && vis.prompt) || '').trim() || MOCK.hero().prompt;
      var palette = ((vis && vis.palette) || []).filter(function (c) {
        return /^#[0-9a-fA-F]{6}$/.test(String(c || ''));
      }).slice(0, 5);
      var slots = ((vis && vis.artSlots) || []).filter(function (s) {
        return s && s.slot && s.desc;
      }).slice(0, 2);
      state.hero.palette = palette;
      state.hero.slots = slots;
      state.hero.layout = String((vis && vis.layout) || '');
      onStep('文本模型正在写头图样板…');
      calls.chat += 1;
      return heroHtmlOf(prompt, palette, cropRef && cropRef.url, signal).then(function (r) {
        return { html: r.html, h: r.h, prompt: prompt, palette: palette, slots: slots };
      });
    }).then(function (box) {
      if (!box.slots.length) return box;
      onStep('正在生成插画…');
      calls.gen += box.slots.length;
      return heroArt(box.slots, box.prompt, box.palette, state.name, signal, onStep).then(function (arts) {
        var pl = placeAssets(box.html, arts);
        box.html = pl.html;
        box.placed = pl.placed;
        return box;
      }).catch(function (e) {
        /* 出图失败不影响样板：槽位留灰块，状态条说明 */
        box.artErr = e.message;
        return box;
      });
    }).then(function (r) {
      var note = '视觉 ' + calls.vision + ' 次 · 文本 ' + calls.chat + ' 次' + (calls.gen ? (' · 出图 ' + calls.gen + ' 次') : '');
      return {
        prompt: r.prompt,
        palette: r.palette,
        slots: r.slots,
        options: [{
          id: 'a', label: 'AI 候选 1',
          desc: String(r.prompt).slice(0, 20),
          h: r.h, html: r.html
        }],
        ai: {
          used: true,
          model: (visionInfo().model || 'AI 模型'),
          ms: Date.now() - t0,
          note: note,
          slots: r.placed || 0,
          reason: r.artErr ? ('插画没生成出来，位图位置留了灰块：' + r.artErr) : ''
        }
      };
    });
  }

  /* 补候选：复用已生成的画风描述与位图槽位，只重写样板（不重新看图、不重复出图）。 */
  function callHeroMore(p) {
    var o = p || {};
    var onStep = o.onStep || function () {};
    var ac = o.ac || null;
    var signal = ac ? ac.signal : o.signal;
    var have = (state.hero.options || []).map(function (x) { return x.id; });
    var want = ['b', 'c'].filter(function (id) { return have.indexOf(id) < 0; });
    var t0 = Date.now();
    var chatN = 0;
    if (!want.length) return Promise.resolve({ options: [], ai: { used: true, model: '', ms: 0, note: '候选已经齐了' } });

    onStep('正在补 ' + want.length + ' 个候选…');
    var made = [];
    var chain = Promise.resolve();
    want.forEach(function (id, i) {
      chain = chain.then(function () {
        if (signal && signal.aborted) throw new Error('已取消');
        onStep('写第 ' + (i + 2) + ' 个样板…');
        chatN += 1;
        return heroHtmlOf(state.hero.prompt, state.hero.palette, state.hero.crop && state.hero.crop.url, signal)
          .then(function (r) {
            made.push({
              id: id, label: 'AI 候选 ' + (made.length + 2),
              desc: String(state.hero.prompt).slice(0, 20),
              h: r.h, html: r.html
            });
          });
      });
    });
    return chain.then(function () {
      return {
        options: made,
        ai: { used: true, model: (visionInfo().model || 'AI 模型'), ms: Date.now() - t0, note: '补写 ' + chatN + ' 个样板' }
      };
    });
  }

  /* ================= 4.7) 第 2 步：头图两种形态 ================= */
  /* A（shot）：把头图段裁下来直接当样板。零模型调用、秒出、100% 还原，
     代价是位图上的文字改不了，套到别的产品上还是旧文案。
     B（layered）：视觉模型只负责找出文字框并读出文字，擦字在本地画布按框补底色完成
     （图像模型接口是「照参考图重画一张」，让它擦字必然把插画一起改掉），再按框生成可编辑文字层。
     文案能改、画风就是原图本身，代价是多两次模型调用。
     两者产物都是同一套 HTML 样板（data-asset 占位），下游第 6 步和保存一行都不用改。 */

  function blobFromDataUrl(u) {
    return fetch(u).then(function (r) { return r.blob(); });
  }

  /* 生图接口只认比例字符串，按裁剪图的宽高比挑最接近的一档 */
  function aspectSize(w, h) {
    var r = (w || 1) / (h || 1);
    if (r >= 1.6) return '16:9';
    if (r >= 1.2) return '4:3';
    if (r >= 0.9) return '1:1';
    if (r >= 0.7) return '3:4';
    return '9:16';
  }

  function uploadDataUrl(dataUrl, name) {
    return postJson('/api/assets/upload', {
      dataBase64: dataUrl,
      meta: { source: '风格复刻', name: String(name || '复刻').slice(0, 40) }
    }).then(function (j) {
      var a = j && j.asset;
      if (!a || !a.id) throw new Error('素材库没有返回 id');
      return { id: a.id, url: a.url, dataUrl: dataUrl };
    });
  }

  /* 把一份样板 HTML 渲染成一张参考位图。
     套风格走 A「图像模型学参考风格生成图片」时，参考图必须是这一类楼层的样板，
     以前只有 HTML、没有位图，所以退回去拿头图当参考，画风必然跑偏。
     链路：离屏挂载 → 素材内联（foreignObject 加载不了外链）→ FreeReplica 装配 →
     画图表 → foreignObject 截图 → 存素材库。任何一步失败都返回 null，绝不让保存失败。 */
  function renderFloorRef(html, name, opt) {
    var o = opt || {};
    if (!html || !window.FreeReplica || typeof window.FreeReplica.mount !== 'function') {
      return Promise.resolve(null);
    }
    var host = document.createElement('div');
    host.setAttribute('data-sr-ref', '1');
    host.style.cssText = 'position:fixed;left:-100000px;top:0;width:1080px;height:' +
      (o.h || 800) + 'px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden';
    document.body.appendChild(host);
    var ctl = null;
    var cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      try { if (ctl) ctl.destroy(); } catch (e) {}
      if (host.parentNode) host.parentNode.removeChild(host);
    }
    function within(p, ms, fallback) {
      return new Promise(function (resolve) {
        var done = false;
        var t = setTimeout(function () { if (!done) { done = true; resolve(fallback); } }, ms);
        Promise.resolve(p).then(function (v) {
          if (done) return;
          done = true; clearTimeout(t); resolve(v);
        }, function () {
          if (done) return;
          done = true; clearTimeout(t); resolve(fallback);
        });
      });
    }
    return inlineAssets(html).then(function (inlined) {
      ctl = window.FreeReplica.mount(host, inlined, { width: 1080 });
      return within(ctl.ready, 6000, null);            /* 装配卡住也不许永远等 */
    }).then(function () {
      if (ctl && typeof ctl.paintCharts === 'function') {
        try { ctl.paintCharts(); } catch (e) {}
      }
      return new Promise(function (r) { setTimeout(r, 160); });   /* 等图表层画完 */
    }).then(function () {
      if (!ctl || typeof ctl.snapshotCanvas !== 'function') return null;
      return within(ctl.snapshotCanvas(o.maxW || 1080), 8000, null);
    }).then(function (cv) {
      if (!cv) { cleanup(); return null; }
      var url = cv.toDataURL('image/jpeg', 0.92);
      return within(uploadDataUrl(url, name), 15000, null);
    }).then(function (a) {
      cleanup();
      return (a && a.id) ? a : null;
    }).catch(function () {
      cleanup();
      return null;
    });
  }

  /* 保存前把各类样板渲染成参考位图塞进风格包。
     失败不阻塞保存 —— 只是这一类没有参考图，走 A 时退回纯文字描述。 */
  function withFloorRefs(style) {
    var rp = style && style.replica;
    if (!rp) return Promise.resolve(style);
    var base = String(style.name || '复刻');
    var jobs = [
      { node: rp.hero, name: base + '·头图参考' },
      { node: rp.hot, name: base + '·热点楼层参考' },
      { node: rp.normal, name: base + '·普通楼层参考' },
      { node: rp.risk, name: base + '·风险楼层参考' }
    ].filter(function (j) { return !!(j.node && j.node.html); });
    if (!jobs.length) return Promise.resolve(style);
    var seq = Promise.resolve();
    jobs.forEach(function (j) {
      seq = seq.then(function () {
        return renderFloorRef(j.node.html, j.name, { h: j.node.h || 800 }).then(function (a) {
          if (a && a.id) { j.node.ref = a.id; j.node.refUrl = a.url || ''; }
        });
      });
    });
    return seq.then(function () {
      rp.v = 2;                                        /* 风格包结构版本 */
      return style;
    });
  }

  function heroShotHtml(assetId, h) {
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
      'html,body{margin:0;padding:0;background:#fff}' +
      '.hero{position:relative;width:1080px;height:' + h + 'px;overflow:hidden}' +
      '.hero>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}' +
      '</style></head><body><div class="hero">' +
      '<img data-asset="' + assetId + '" src="' + ASSET_1PX + '" alt=""></div></body></html>';
  }

  function heroLayerHtml(assetId, h, textHtml) {
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
      'html,body{margin:0;padding:0;background:#fff}' +
      '.hero{position:relative;width:1080px;height:' + h + 'px;overflow:hidden}' +
      '.hero>.bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}' +
      '.hero>.txt{position:absolute;inset:0}' +
      '</style></head><body><div class="hero">' +
      '<img class="bg" data-asset="' + assetId + '" src="' + ASSET_1PX + '" alt="">' +
      '<div class="txt">' + textHtml + '</div></div></body></html>';
  }

  /* 文字层来自模型，进样板上画布之前先剥掉危险节点；位图一律不许进来 */
  function cleanTextHtml(s) {
    var wrap = document.createElement('div');
    wrap.innerHTML = String(s || '');
    ['script', 'img', 'iframe', 'object', 'embed', 'link', 'style', 'video', 'audio', 'canvas', 'svg', 'form', 'input'].forEach(function (t) {
      Array.prototype.slice.call(wrap.querySelectorAll(t)).forEach(function (n) {
        if (n.parentNode) n.parentNode.removeChild(n);
      });
    });
    Array.prototype.slice.call(wrap.querySelectorAll('*')).forEach(function (n) {
      Array.prototype.slice.call(n.attributes).forEach(function (a) {
        if (/^on/i.test(a.name)) n.removeAttribute(a.name);
        if (/^(href|src|xlink:href)$/i.test(a.name)) n.removeAttribute(a.name);
        if (/url\s*\(/i.test(a.value || '')) n.removeAttribute(a.name);
      });
    });
    return wrap.innerHTML;
  }

  /* A：裁头图段 → 存素材库 → 一个铺满的 img，就完事了 */
  function callHeroShot(p) {
    var o = p || {};
    var onStep = o.onStep || function () {};
    var signal = (o.ac && o.ac.signal) || o.signal;
    var t0 = Date.now();
    if (!state.src || !state.src.uploaded) {
      return Promise.reject(new Error('还没选参考长图（当前是占位示意图），先选图再复刻'));
    }
    var cropRef = null;
    onStep('正在裁出头图段…');
    return heroCrop().then(function (crop) {
      cropRef = crop;
      state.hero.crop = crop;
      if (signal && signal.aborted) throw new Error('已取消');
      onStep('正在把头图存进素材库…');
      return uploadDataUrl(crop.url, (state.name || '复刻') + '·头图');
    }).then(function (asset) {
      var h = Math.max(120, Math.round(1080 * cropRef.h / cropRef.w));
      var opt = {
        id: 'a', label: '原图头图',
        desc: '原图直接裁下来 ' + cropRef.w + '×' + cropRef.h,
        h: h, html: heroShotHtml(asset.id, h), kind: 'shot'
      };
      /* A 模式图上的文字锁死改不了，但套风格渲染头图时仍然要靠字体规范表算字号，
         所以扫一次文字框把字号量出来。扫不到就算了，不影响保存。 */
      onStep('正在量出标题字号（套风格渲染头图要用）…');
      return heroTextScan(cropRef.url, signal).then(function (sc) {
        return {
          prompt: (sc && sc.prompt) || '', palette: (sc && sc.palette) || [], slots: [],
          fontSpec: heroFontSpec((sc && sc.blocks) || [], 1080, h),
          options: [opt],
          ai: {
            used: true, byDesign: true, model: (visionInfo().model || 'AI 模型'),
            ms: Date.now() - t0,
            note: '原图直贴 · 图上文字不可改 · 已量出字号规范'
          }
        };
      }).catch(function (e) {
        if (isAbort(e)) throw e;
        return {
          prompt: '', palette: [], slots: [], fontSpec: null, options: [opt],
          ai: {
            used: false, byDesign: true, model: '',
            ms: Date.now() - t0,
            note: '原图直贴 · 图上文字不可改 · 没量出字号规范',
            reason: '字号规范没量出来：' + String((e && e.message) || e)
          }
        };
      });
    });
  }

  /* ---------- B 的引擎：原位擦字，绝不重画 ---------- */
  /* 图像模型接口是「照着参考图重新画一张」，不是「在原图上涂改」（没有 mask 通道），
     所以让它擦字 = 让它重画，插画、方块、光效必然被改掉甚至抹掉。
     换一条路：原图像素当底，只在文字所在的框里补背景；模型只负责「找框 + 读字」。
     零重画、几秒出图、文案照样可编辑。 */

  /* 模型偶尔按 0~100 give 坐标，统一收敛到 0~1 */
  function num01(v) {
    var n = Number(v);
    if (!isFinite(n)) return null;
    if (n > 2.5) n = n / 100;
    return Math.max(0, Math.min(1, n));
  }

  function heroTextScan(cropUrl, signal) {
    var A = window.Api;
    var v = visionInfo();
    if (!v.ok) throw new Error(v.reason || '视觉模型不可用');
    var cmd = '这是一张中文投资长图的顶部头图。请做两件事：找出图上所有文字，并描述画风。\n' +
      '只返回这个 JSON：\n' +
      '{"prompt":"用中文描述画风：底色与渐变、主色与强调色、装饰元素、整体调性",' +
      '"palette":["#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB"],' +
      '"blocks":[{"text":"图上这段文字原样打出来","x":0.06,"y":0.12,"w":0.55,"h":0.09,' +
      '"color":"#FFFFFF","weight":800,"align":"left","kind":"title"}]}\n' +
      'blocks 规则：\n' +
      '1) 只收真正的文字（标题、副标题、标签、数字、英文、logo 字样），插画、几何图形、装饰色块一律不收；\n' +
      '2) x/y/w/h 是相对整张图的**比例**，取值 0~1：x/y 是文字框左上角，w/h 是文字框宽高，' +
      '框要贴着文字实际笔画边缘，可以略留余量；\n' +
      '3) 一行字一个框；字号不同的两行不要塞进同一个框；\n' +
      '4) color 是这段文字的颜色（十六进制），weight 是字重（400/600/800），align 取 left/center/right；\n' +
      '5) kind 取 title / sub / label / num / body 之一；\n' +
      '6) 图上确实没有文字就返回 "blocks":[]。\n' +
      '不要输出解释。';
    return A.visionChat({
      temperature: 0, maxTokens: 3000, signal: signal,
      messages: [
        { role: 'system', content: '你是长图版式分析助手，只返回 JSON，不要解释。' },
        { role: 'user', content: [
          { type: 'text', text: cmd },
          { type: 'image_url', image_url: { url: cropUrl } }
        ] }
      ]
    }).then(function (text) {
      var j = jsonFromText(text);
      var raw = (j && Array.isArray(j.blocks)) ? j.blocks : [];
      var blocks = [];
      raw.forEach(function (b) {
        var t = String((b && b.text) || '').replace(/\s+/g, ' ').trim();
        if (!t || t.length > 60) return;
        var x = num01(b.x), y = num01(b.y), w = num01(b.w), h = num01(b.h);
        if (x === null || y === null || w === null || h === null) return;
        if (w < 0.02 || h < 0.008) return;
        var wt = Number(b.weight);
        blocks.push({
          text: t, x: x, y: y,
          w: Math.min(w, 1 - x), h: Math.min(h, 1 - y),
          color: /^#[0-9a-fA-F]{6}$/.test(String(b.color || '')) ? String(b.color) : '#FFFFFF',
          weight: [400, 500, 600, 700, 800, 900].indexOf(wt) >= 0 ? wt : 700,
          align: ['left', 'center', 'right'].indexOf(String(b.align || '')) >= 0 ? String(b.align) : 'left',
          kind: String(b.kind || 'body')
        });
      });
      blocks.sort(function (p1, p2) { return p1.y - p2.y; });
      return {
        prompt: String((j && j.prompt) || ''),
        palette: ((j && j.palette) || []).filter(function (c) { return /^#[0-9a-fA-F]{6}$/.test(String(c || '')); }).slice(0, 5),
        blocks: blocks.slice(0, 24)
      };
    });
  }

  /* 取文字框外圈的底色：外圈是纯色就直接刷同色，外圈有花样就克隆邻近一块补上 */
  function ringColor(cx, W, H, x, y, w, h) {
    var m = 3;
    var sx = Math.max(0, x - m), sy = Math.max(0, y - m);
    var ex = Math.min(W, x + w + m), ey = Math.min(H, y + h + m);
    var rw = Math.max(1, ex - sx), rh = Math.max(1, ey - sy);
    var d;
    try { d = cx.getImageData(sx, sy, rw, rh).data; } catch (e) { return { r: 255, g: 255, b: 255, flat: true }; }
    var n = 0, sr = 0, sg = 0, sb = 0, sl = 0, sq = 0;
    for (var yy = 0; yy < rh; yy += 1) {
      var py = sy + yy;
      var edge = (py < y) || (py >= y + h);
      for (var xx = 0; xx < rw; xx += 1) {
        var px = sx + xx;
        if (!edge && px >= x && px < x + w) continue;
        var i = (yy * rw + xx) * 4;
        sr += d[i]; sg += d[i + 1]; sb += d[i + 2];
        var l = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
        sl += l; sq += l * l; n += 1;
      }
    }
    if (!n) return { r: 255, g: 255, b: 255, flat: true };
    var ml = sl / n;
    var sd = Math.sqrt(Math.max(0, sq / n - ml * ml));
    return { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n), sd: sd, flat: sd < 18 };
  }

  /* 一块区域的均色与方差，用来判断那里是纯色、竖直渐变、还是有花样 */
  function meanOf(cx, x, y, w, h) {
    x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
    w = Math.max(1, Math.min(cx.canvas.width - x, Math.round(w)));
    h = Math.max(1, Math.min(cx.canvas.height - y, Math.round(h)));
    var d;
    try { d = cx.getImageData(x, y, w, h).data; } catch (e) { return { r: 255, g: 255, b: 255, sd: 0 }; }
    var n = 0, sr = 0, sg = 0, sb = 0, sl = 0, sq = 0;
    for (var i = 0; i < d.length; i += 4) {
      sr += d[i]; sg += d[i + 1]; sb += d[i + 2];
      var l = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
      sl += l; sq += l * l; n += 1;
    }
    if (!n) return { r: 255, g: 255, b: 255, sd: 0 };
    var ml = sl / n;
    return {
      r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n),
      sd: Math.sqrt(Math.max(0, sq / n - ml * ml))
    };
  }

  function patchTextBlocks(cx, W, H, blocks) {
    blocks.forEach(function (b) {
      var pad = Math.max(2, Math.round(b.h * H * 0.18));
      var x = Math.max(0, Math.round(b.x * W) - pad);
      var y = Math.max(0, Math.round(b.y * H) - pad);
      var w = Math.max(1, Math.min(W - x, Math.round(b.w * W) + pad * 2));
      var h = Math.max(1, Math.min(H - y, Math.round(b.h * H) + pad * 2));
      var ring = ringColor(cx, W, H, x, y, w, h);
      var solid = 'rgb(' + ring.r + ',' + ring.g + ',' + ring.b + ')';
      if (ring.flat) {
        cx.fillStyle = solid;
        cx.fillRect(x, y, w, h);
        return;
      }
      /* 上下两条都是均色 → 这里是竖直渐变，按渐变补，接缝看不出来 */
      var top = meanOf(cx, x, y - 5, w, 4);
      var bot = meanOf(cx, x, y + h + 1, w, 4);
      if (top.sd < 20 && bot.sd < 20) {
        var g;
        try {
          g = cx.createLinearGradient(0, y, 0, y + h);
          g.addColorStop(0, 'rgb(' + top.r + ',' + top.g + ',' + top.b + ')');
          g.addColorStop(1, 'rgb(' + bot.r + ',' + bot.g + ',' + bot.b + ')');
        } catch (e) { g = null; }
        cx.fillStyle = g || solid;
        cx.fillRect(x, y, w, h);
        return;
      }
      /* 有花样：从正下方（不行就正上方）克隆同样大小的一块，再用均值压一层 */
      var sy2 = y + h + 4;
      if (sy2 + h > H) sy2 = y - h - 4;
      if (sy2 >= 0 && sy2 + h <= H) {
        cx.drawImage(cx.canvas, x, sy2, w, h, x, y, w, h);
      }
      cx.globalAlpha = 0.45;
      cx.fillStyle = solid;
      cx.fillRect(x, y, w, h);
      cx.globalAlpha = 1;
    });
  }

  function eraseTextLocal(crop, blocks) {
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () {
        try {
          var W = im.naturalWidth || crop.w || 1080;
          var H = im.naturalHeight || crop.h || 600;
          var cv = document.createElement('canvas');
          cv.width = W; cv.height = H;
          var cx = cv.getContext('2d');
          cx.fillStyle = '#FFFFFF';
          cx.fillRect(0, 0, W, H);
          cx.drawImage(im, 0, 0, W, H);
          patchTextBlocks(cx, W, H, blocks);
          res({ dataUrl: cv.toDataURL('image/jpeg', 0.92), w: W, h: H });
        } catch (e) { rej(e); }
      };
      im.onerror = function () { rej(new Error('头图读不出来')); };
      im.src = crop.url;
    });
  }

  /* 兜底估算：中文按 1 个字宽，英文数字 0.56，空格 0.3（量字失败时才用） */
  function textUnits(s) {
    var u = 0;
    for (var i = 0; i < s.length; i += 1) {
      var c = s.charCodeAt(i);
      u += c > 255 ? 1 : (c === 32 ? 0.3 : 0.56);
    }
    return Math.max(0.6, u);
  }

  var LAYER_FONT = "'PingFang SC','Hiragino Sans GB','Microsoft YaHei',system-ui,sans-serif";
  var measureCx = null;

  /* 用浏览器自己量一遍这段字在 1px 字号下有多宽，字号才能刚好塞进原来的框 */
  function widthPerPx(txt, weight) {
    try {
      if (!measureCx) measureCx = document.createElement('canvas').getContext('2d');
      measureCx.font = String(weight || 700) + ' 100px ' + LAYER_FONT;
      var w = measureCx.measureText(txt).width;
      if (w > 0) return w / 100;
    } catch (e) { /* 量不出来就走估算 */ }
    return textUnits(txt);
  }

  /* 文字层由我们自己算：字号同时受「框高」和「框宽装不装得下」两道限制，
     位置直接用模型给的框，所以不会跑位、不会撑破原版式。 */
  var HERO_ROLE_LABEL = { title: '主标题', sub: '副标题', tag: '角标', note: '底部小字' };

  /* 头图字体规范表：把复刻头图上每个文字角色的「字号 / 字重 / 颜色 / 位置 / 最大宽」量出来。
     套风格渲染头图时，新文案按这张表解字号 —— 字号是算死的，不让图像模型猜。
     blocks 是 0~1 归一化的文字框（heroTextScan 的产物），W/H 是 1080 基准下的画布尺寸。 */
  function heroFontSpec(blocks, W, H) {
    if (!blocks || !blocks.length) return null;
    var rows = [];
    blocks.forEach(function (b) {
      if (!b || !String(b.text || '').trim()) return;
      var x = Math.round((b.x || 0) * W), y = Math.round((b.y || 0) * H);
      var w = Math.max(16, Math.round((b.w || 0) * W)), h = Math.max(10, Math.round((b.h || 0) * H));
      /* 和 textLayerHtml 用同一套反推：框高 0.8 倍、框宽按量出来的字宽反推，取小的那个 */
      var byH = h * 0.8;
      var byW = w / Math.max(0.1, widthPerPx(b.text, b.weight)) * 0.97;
      var fs = Math.max(9, Math.floor(Math.min(byH, byW)));
      rows.push({
        text: String(b.text || ''), size: fs,
        weight: Number(b.weight) || 700, color: b.color || '#FFFFFF',
        align: b.align || 'left', x: x, y: y, w: w, h: h
      });
    });
    if (!rows.length) return null;
    /* 字号从大到小：最大的是主标题，其次副标题；剩下的按位置归角标（靠上）/ 底部小字（靠下） */
    rows.sort(function (a, b) { return b.size - a.size; });
    if (rows[0]) rows[0].role = 'title';
    if (rows[1]) rows[1].role = 'sub';
    rows.forEach(function (r) {
      if (r.role) return;
      r.role = (r.y < H * 0.35) ? 'tag' : 'note';
    });
    return {
      W: W, H: H,
      roles: rows.map(function (r) {
        var isMain = (r.role === 'title' || r.role === 'sub');
        return {
          role: r.role, label: HERO_ROLE_LABEL[r.role] || '文字',
          size: r.size,
          minSize: Math.max(18, Math.round(r.size * 0.55)),
          weight: r.weight, color: r.color, align: r.align,
          x: r.x, y: r.y, w: r.w, h: r.h,
          maxLines: isMain ? 2 : 1,
          sample: r.text
        };
      })
    };
  }

  function textLayerHtml(blocks, W, H) {
    return blocks.map(function (b) {
      var x = Math.round(b.x * W), y = Math.round(b.y * H);
      var w = Math.max(16, Math.round(b.w * W)), h = Math.max(10, Math.round(b.h * H));
      var byH = h * 0.8;
      var byW = w / Math.max(0.1, widthPerPx(b.text, b.weight)) * 0.97;
      var fs = Math.max(9, Math.floor(Math.min(byH, byW)));
      return '<div style="position:absolute;left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;' +
        'line-height:' + h + 'px;font-family:' + LAYER_FONT + ';font-size:' + fs + 'px;font-weight:' + b.weight + ';' +
        'color:' + b.color + ';text-align:' + b.align + ';white-space:pre;overflow:hidden;letter-spacing:0">' +
        esc(b.text) + '</div>';
    }).join('');
  }

  /* B：裁头图 → 找文字框 → 原位擦字 → 净底图存素材库 → 按框生成文字层 → 合成样板 */
  function callHeroLayered(p) {
    var o = p || {};
    var onStep = o.onStep || function () {};
    var ac = o.ac || null;
    var signal = ac ? ac.signal : o.signal;
    var t0 = Date.now();
    if (!state.src || !state.src.uploaded) {
      return Promise.reject(new Error('还没选参考长图（当前是占位示意图），先选图再复刻'));
    }
    var cropRef = null, baseAsset = null, scan = null, blocks = null;
    return heroCrop().then(function (crop) {
      cropRef = crop;
      state.hero.crop = crop;
      if (signal && signal.aborted) throw new Error('已取消');
      onStep('视觉模型正在找出头图上的文字…');
      return heroTextScan(crop.url, signal);
    }).then(function (sc) {
      scan = sc;
      blocks = sc.blocks || [];
      if (!blocks.length) throw new Error('这张头图上没找到可拆出来的文字，已退成原图直贴');
      if (signal && signal.aborted) throw new Error('已取消');
      onStep('正在原位擦掉 ' + blocks.length + ' 段文字（插画不重画）…');
      return eraseTextLocal(cropRef, blocks);
    }).then(function (er) {
      if (signal && signal.aborted) throw new Error('已取消');
      onStep('正在存净底图…');
      return uploadDataUrl(er.dataUrl, (state.name || '复刻') + '·净底图');
    }).then(function (asset) {
      baseAsset = asset;
      var H = Math.max(120, Math.round(1080 * cropRef.h / cropRef.w));
      var html = textLayerHtml(blocks, 1080, H);
      return {
        prompt: scan.prompt, palette: scan.palette, slots: [],
        fontSpec: heroFontSpec(blocks, 1080, H),
        options: [{
          id: 'a', label: '净底图 + 文字层',
          desc: '原位擦掉 ' + blocks.length + ' 段文字 · 高 ' + H + 'px',
          h: H, html: heroLayerHtml(baseAsset.id, H, html), kind: 'layered'
        }],
        ai: {
          used: true, model: (visionInfo().model || 'AI 模型'),
          ms: Date.now() - t0,
          note: '找到 ' + blocks.length + ' 段文字 · 原位擦字 · 零重画'
        }
      };
    }).catch(function (e) {
      if (isAbort(e)) throw e;
      /* 找字或擦字挂了就别卡死：退成 A，把原因写在脸上 */
      return callHeroShot({ onStep: onStep, ac: ac }).then(function (res) {
        res.ai = {
          used: false, model: '', ms: Date.now() - t0,
          note: '原位擦字失败，已退成原图直贴',
          reason: String((e && e.message) || e)
        };
        return res;
      });
    });
  }

  /* ================= 4.9) 第 3 / 4 / 5 步：楼层与风险提示（真模型） ================= */
  /* 楼层拆成三块：卡片（card）、内部文本（text）、配图（img）。
     AI 的分工和第 2 步一致：视觉模型只「读」——读版式、读文案、框出配图；
     文本模型照规格写 HTML 片段；配图默认从原图按框裁下来（零重画），
     需要时再用图像模型重画。高度由原图比例定死，模型只填内容，不许改尺寸。 */

  function clamp01(v, d) {
    var n = Number(v);
    if (!isFinite(n)) return d;
    return Math.max(0, Math.min(1, n));
  }

  /* 这一段在 1080 宽下应该有多少像素高：直接按原图比例算，不问模型。
     注意：楼层复刻不要用这个（见 canvasHOf），这个只是没有裁片时的兜底估算。 */
  function segPxH(seg) {
    var s = state.src || { w: 1080, h: 6420 };
    var px = 1080 * (seg.h || 0.2) * (s.h || 6420) / (s.w || 1080);
    return Math.max(160, Math.min(1400, Math.round(px)));
  }

  /* 楼层画布高度必须和交给模型的裁片【严格等比】：ch = 裁片高 × 1080 / 裁片宽。
     以前用 segPxH 单独算并 clamp 到 1400，而裁片是 cropShot(maxH:1600) 出来的，
     两者比例对不上 —— prompt 却告诉模型「等比缩放、1 原图像素 ≈ k 画布像素」，
     于是模型估的纵向坐标整体错位，「截原图」就把上下文字切掉半行。 */
  function canvasHOf(crop) {
    if (!crop || !crop.w || !crop.h) return 0;
    return Math.max(160, Math.round(crop.h * 1080 / crop.w));
  }

  function floorCropOf(kind) {
    return srcImage().then(function (im) {
      return cropShot(im, firstSeg(kind), { maxW: 1080, maxH: 1600, quality: 0.82 });
    });
  }

  /* 按任意矩形裁真实像素（配图用：x/w 也要能指定） */
  function cropBox(im, box, opt) {
    var o = opt || {};
    var maxW = o.maxW || 1080, maxH = o.maxH || 1600, q = o.quality || 0.86;
    var W = im.naturalWidth || im.width, H = im.naturalHeight || im.height;
    var sx = Math.max(0, Math.round((box.x || 0) * W));
    var sy = Math.max(0, Math.round((box.y || 0) * H));
    var sw = Math.max(1, Math.min(W - sx, Math.round((box.w || 1) * W)));
    var sh = Math.max(1, Math.min(H - sy, Math.round((box.h || 0.2) * H)));
    var sc = Math.min(1, maxW / sw, maxH / sh);
    var tw = Math.max(1, Math.round(sw * sc)), th = Math.max(1, Math.round(sh * sc));
    var cv = document.createElement('canvas');
    cv.width = tw; cv.height = th;
    var cx = cv.getContext('2d');
    cx.fillStyle = '#FFFFFF';
    cx.fillRect(0, 0, tw, th);
    cx.drawImage(im, sx, sy, sw, sh, 0, 0, tw, th);
    return { url: cv.toDataURL('image/jpeg', q), w: tw, h: th };
  }

  function hexList(arr, n) {
    return (Array.isArray(arr) ? arr : []).filter(function (c) {
      return /^#[0-9a-fA-F]{6}$/.test(String(c || ''));
    }).slice(0, n || 5);
  }

  function txt(v, max) {
    return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 200);
  }

  /* ================= 4.7b) 第 3 / 4 / 5 步：楼层复刻 =================
     直接复用「组件复刻」（complib-studio.js）已经验证过的四步链路，不再自己另造：
       ① 结构分析（视觉）：逐元素清单 + 逐块图表判定 VERDICT
       ② 生成版式（视觉）：按 FreeReplica 契约产出完整 HTML
          —— body 下唯一根 <div data-k="canvas" data-role="container">，
             每个可见元素一个独立节点带 data-k / data-role，坐标写像素绝对值
       ③ 挂载后逐块定夺：图表引擎 / 纯 SVG / 截原图
       ④ 可选自动校对一轮
     以前那条「读成 card/text/img 规格 → 文本模型写流式布局 → 本地贴一张配图」的路子有四个死结：
       · 流式布局没有 data-k，编辑态 absolutize() 一跑整层叠成一团（用户截图那样）
       · 只会按一个 bbox 裁原图，图表从不问用户
       · 规格只有 card/text/img 三个字段，数据来源那种小字没处放，直接丢
       · 一层只支持一张配图，第二张图没位置、还被 object-fit:cover 拉变形 */

  var FLOOR_VERDICTS = ['engine', 'downgrade', 'unsupported', 'nodata', 'unsure', 'svg'];
  var FLOOR_ASK = { downgrade: 1, unsupported: 1, nodata: 1, unsure: 1 };

  /* 「生成前定夺」用：AI 在分析阶段给出的判定 → 弹窗里默认勾哪个选项 + 怎么跟用户解释。
     口径：引擎能画就默认引擎；引擎做不了 / 读不出数据就默认截原图（最保真）；
     拿不准默认引擎（数据可改优先，用户不认同可以自己改）。 */
  var FLOOR_PRE_DEFAULT = {
    engine: 'engine', downgrade: 'engine', unsupported: 'shot',
    nodata: 'shot', unsure: 'engine', svg: 'svg'
  };
  var FLOOR_PRE_LABEL = {
    engine: 'AI 判定：标准统计图表，引擎能直接画',
    downgrade: 'AI 判定：是统计图表，但引擎要「降维」才能画',
    unsupported: 'AI 判定：是统计图表，但引擎确实做不了',
    nodata: 'AI 判定：是统计图表，但原图读不出可用数据',
    unsure: 'AI 判定：拿不准它是统计图表还是示意图',
    svg: 'AI 判定：不是统计图表，建议手绘 SVG'
  };
  function safeId(no) {
    var s = String(no == null ? '' : no).replace(/[^A-Za-z0-9_-]/g, '');
    return s || 'x';
  }
  /* 零散装饰 / 图标类的小块：模型偶尔还是会把「硬币堆、箭头、徽章、底纹」单独报一行 svg。
     这类东西一律手绘就行，用户没什么可定夺的，上报只会添乱，本地直接过滤掉。
     只过滤 svg 类；凡是判成统计图表（engine / downgrade / unsupported / nodata / unsure）的一律保留，必须让用户定夺。 */
  var FLOOR_DECO_RE = /图标|角标|装饰|点缀|插画|纹理|底纹|背景|箭头|徽章|硬币|底座|光效|投影|阴影|描边|边框|分隔线|线条|色块|图案|花纹|渐变|小图形|小元素|小图/i;
  function floorIsDeco(v) {
    if (!v || v.kind !== 'svg') return false;
    return FLOOR_DECO_RE.test((v.brief || '') + ' ' + (v.why || ''));
  }
  /* 分析阶段的元素清单 + VERDICT 行 → 生成前就要问用户的候选块（单位是「一张完整的图」） */
  function floorPreItems(verdicts) {
    return (verdicts || []).filter(function (v) { return !floorIsDeco(v); }).map(function (v) {
      return {
        key: safeId(v.no), no: v.no, phase: 'pre',
        verdict: v.kind,
        current: FLOOR_PRE_DEFAULT[v.kind] || 'engine',
        brief: v.brief || '', why: v.why || '',
        title: '', chartType: ''
      };
    });
  }

  function floorAnalysisPrompt(size, ch, kind) {
    var k = (1080 / (size.w || 1080)).toFixed(3);
    var what = kind === 'hot' ? '热点楼层' : kind === 'normal' ? '普通楼层' : '风险提示区域';
    return [
      '你是一名资深视觉设计师，擅长把设计稿拆解成可编辑的图层。这是中文投资长图里的一个「' + what + '」截图（原图 ' + size.w + '×' + size.h + ' 像素）。',
      '目标：把它还原到一张宽 1080px、高 ' + ch + 'px 的画布上（等比缩放，1 原图像素 ≈ ' + k + ' 画布像素）。',
      '请先做「结构分析」，只输出文字，不要输出任何代码、JSON 或 Markdown 代码块。',
      '必须包含四部分：',
      '一、版式：整张图分成几个区块，每个区块是网格 / 流式 / 蜂窝 / 环形 / 时间轴 / 自由摆放，行列数，区块之间如何对齐。',
      '二、元素清单：逐个列出所有可见元素，每个元素一行，格式：',
      '  [编号] 类型｜所属区块｜x,y,w,h（画布像素）｜颜色（十六进制）｜文字内容（原样照抄）',
      '  类型只能用：容器 / 图表 / 形状 / 文字 / 数字 / 标签 / 图标 / 图片 / 分隔线。形状与它上面的文字要分成两个元素；图表本体与图表层画不出来的文字要分成两个元素（图表层会自己画的名称、数值、百分比不要再拆出来）。',
      '  【一段正文只算一个文字元素·必须遵守】连续的一段正文可能占好几行、行内可能有变色或加粗的强调词（比如整段灰字里有一句红色加粗），这整段只算 1 个「文字」元素，整段写在这一行里；行内的变色 / 加粗在文字内容里用 <span style="color:#...;font-weight:...">强调词</span> 标出来即可，绝对不要把同一段按视觉行拆成多个文字元素，也不要把行内那句强调词另行单列成一个元素。只有空间上明显分离的文字块（标题与正文、正文与图注、不同卡片里的文字、图表下方的数据来源）才算不同的文字元素。',
      '  蜂窝、不规则图形要把每个独立单元（每个格子）单独列出来，并写清形状种类与顶点坐标。',
      '  凡是图形，先按图层拆一遍再判断：图表本体（含标题）是一层；图表层画不出来的文字（环心合计与口径、图注、单位、来源）是第二层；纹理、插画、装饰是第三层。三层各自独立成元素，不要合并。',
      '  【去重原则·必须遵守】凡是图表组件会自己画出来的信息——扇区 / 柱 / 折线的名称、数值与百分比、引线、端点圆点、坐标轴刻度、轴标签、图例、图表标题——只在「图表」这一个元素上声明一次，绝对不要再另外列为文字 / 标签 / 形状元素。原图上确实画了两遍，也只留图表层这一遍。',
      '  然后补一句判断：这个图形属于「标准统计图表」还是「示意图 / 定制图形」。判断只看数据结构，不看样式：有分类 + 数值、份额合计 100%、有坐标轴的柱 / 折线 / 面积 / 横向条形 / 饼 / 环形 / 玫瑰 / 矩形树图 / 漏斗 / 雷达 / 仪表盘，一律算标准统计图表；只有示意图、流程图、组织架构图、时间轴、蜂窝图、关系图、图标、插画、纹理才不算。样式差距（圆角扇段、缝宽、阴影、椭圆轮廓、3D 厚度、引线标签、渐变）一律不算理由。',
      '  【样式参数】如果是标准统计图表，在「图表」这一行后面补注原图的样式：radius=圆角像素、gap=扇段缝宽像素、grad=linear/radial/无、shadow=投影模糊半径、labelPos=outside/inside、labelSize=标签字号。看不清的项就写「无」，不要猜。',
      '  【重要】这一段只是你的分析，**不是最终决定**。每一张完整的图到底怎么处理，要按下面「五、图表判定」的格式逐张上报，由用户来定；你只负责如实说明「引擎能不能画、要不要降维、你为什么拿不准」，不许自己替用户决定。',
      '  份额类图形（饼 / 环形）：在「图表」这一行后面直接补注数据即可——cats=[扇区名,按原图顺序]、values=[对应数值或百分比]、colors=[逐段十六进制色]；不要再把扇区名、百分比、引线、圆点各列成独立元素。只有环心上的合计 / 口径文字才单独列成一个文字元素。',
      '  柱 / 折线 / 面积这类多系列图：同样在「图表」这一行后面补注 cats=[分类名,按原图顺序]、series=[{name:系列名,values:[数值],color:十六进制}]，不要把每个柱子、每个数值、每个轴标签各列成独立元素。',
      '三、配色与字体：背景色、主色、辅色、强调色；字号至少列出 3 档并说明各用于什么。',
      '四、不确定项：看不清的文字、拿不准的间距，逐条写明。',
      '五、图表判定（这一段会被程序读取，必须严格按格式，一行一块，不要写任何多余的话）：',
      '  【判定单位是「一张完整的图」，不是图里的某个元素 —— 这一条最容易搞错，必须照做】',
      '  原图上一个视觉上完整、独立成幅的图（一张统计图表 / 一张示意图 / 一张流程图 / 一张插画）= 1 块，只上报 1 行判定。',
      '  一张图内部的东西全都属于这一张图，绝对不许单独上报：图表自带的标题、图例、坐标轴与刻度、引线标签、环心合计、',
      '  背景色块、底纹纹理、装饰小插画（比如硬币堆、金色底座、向上箭头、徽章、光效、投影、描边）——它们是这张图的组成部分，',
      '  不是独立的图。你把一张图拆成好几行上报，就是错的。',
      '  反过来，页面上零散的小图标、角标、分隔线、背景纹理、纯装饰小图形，如果它自己【不构成一张完整的图】，就【不要上报判定】：',
      '  它们一律手绘即可，用户没什么可定夺的，上报只会给用户添乱。',
      '  一个楼层里通常只有 1~3 张完整的图，所以判定行通常只有 1~3 行。如果你写出了 4 行以上，几乎可以肯定你把某张图拆碎了。',
      '  判定行格式：VERDICT|元素编号|结论|说明（元素编号写这张图在元素清单里最外层那个元素的编号）',
      '  结论只能填下面六个之一：',
      '    engine      是统计图表，图表引擎能直接画',
      '    downgrade   是统计图表，但引擎需要「降维」才能画。说明里写清：原图是什么样子、能退化成引擎的什么图型',
      '    unsupported 是统计图表，但引擎确实做不了。说明里写清：为什么做不了',
      '    nodata      是统计图表，但原图读不出可用的分类名或数值。说明里写清：缺的是什么',
      '    unsure      你拿不准它是统计图表还是示意图。说明里写清：你犹豫在哪',
      '    svg         不是统计图表（示意图 / 流程图 / 组织架构 / 时间轴 / 关系图 / 整幅插画），直接手绘',
      '  判断只看数据结构，不看样式。原图是 3D 饼图、椭圆轮廓、异形扇段、带厚度的柱子、圆角、阴影、渐变、引线标签——这些一律算「样式差异」，',
      '  引擎按默认 2D 样式画就行，不许因此判成 unsupported。3D 饼 → 判 downgrade（可退化成 2D 饼）；椭圆 / 异形轮廓 → 判 downgrade（可退化成正圆）。',
      '  拿不准就老实判 unsure，不要自己替用户做决定，也不要为了省事一律判 svg 或一律判 engine。',
      '要求：位置尺寸按比例估算到整数像素即可，但相对关系（谁在谁上方、谁大谁小、间距是否均匀）必须与原图一致；',
      '【最要紧的一条】不要遗漏任何小字：数据来源、统计区间、免责声明、注释、角标、单位说明，一个字都不能省，逐条列成独立的文字元素。'
    ].join('\n');
  }

  /* AI 没按格式上报时的补救：只让它补这一段，不重新分析 */
  function floorVerdictPrompt(analysis) {
    return [
      '下面是针对一张设计稿的「结构分析」。请只做一件事：把其中【每一张完整的图】的判定补出来。',
      '只输出 VERDICT 行，一行一张图，不要任何解释、不要代码块、不要别的内容。',
      '【判定单位是「一张完整的图」，不是图里的某个元素】原图上一个视觉上完整、独立成幅的图（一张统计图表 / 一张示意图 / 一张流程图 / 一张整幅插画）= 1 行。',
      '一张图内部的东西——图表自带的标题、图例、坐标轴与刻度、引线标签、环心合计、背景色块、纹理、装饰小插画（硬币堆、金色底座、向上箭头、徽章、光效、投影、描边）——全都属于这一张图，绝对不许单独上报。',
      '页面上零散的小图标、角标、分隔线、背景纹理、纯装饰小图形，自己不构成一张完整的图的，【不要上报】。',
      '一个楼层里通常只有 1~3 张完整的图，所以通常只输出 1~3 行。写 4 行以上基本就是拆碎了。',
      '格式：VERDICT|元素编号|结论|说明（元素编号写这张图在元素清单里最外层那个元素的编号）',
      '结论只能填：engine / downgrade / unsupported / nodata / unsure / svg',
      '  engine      是统计图表，图表引擎能直接画',
      '  downgrade   是统计图表，但引擎需要降维才能画（说明写清：原图什么样、能退化成什么）',
      '  unsupported 是统计图表，但引擎确实做不了（说明写清：为什么）',
      '  nodata      是统计图表，但原图读不出可用的分类名或数值（说明写清：缺什么）',
      '  unsure      你拿不准它是统计图表还是示意图（说明写清：犹豫在哪）',
      '  svg         不是统计图表（示意图 / 流程图 / 组织架构 / 时间轴 / 关系图 / 整幅插画），直接手绘',
      '样式差异（3D、椭圆、异形、圆角、阴影、渐变、引线标签）一律不算做不了：3D 饼 → downgrade，椭圆 / 异形轮廓 → downgrade。',
      '拿不准就老实判 unsure，不要替用户做决定。',
      '',
      '结构分析：',
      analysis
    ].join('\n');
  }

  /* 把用户的选择写成生成 / 修正轮必须照办的硬约束（按分析阶段的元素编号指认）。
     forFix=true 是修正轮：此时「截原图」的块已经是 <img data-asset>，要求原样保留而不是再输出占位。 */
  function floorDecisionBlock(decisions, verdicts, forFix) {
    var byNo = {};
    verdicts.forEach(function (v) { byNo[v.no] = v; });
    var lines = [];
    Object.keys(decisions || {}).forEach(function (no) {
      var pick = decisions[no];
      var v = byNo[no];
      var brief = v ? v.brief : '';
      if (pick === 'engine') {
        lines.push('  · 元素 [' + no + ']（' + brief + '）：用户选择【改成图表引擎】。' +
          '这一块必须改写成 data-role="chart" 的数据节点：data-chart-type 按原图图型选，分类名写进 data-chart-cats，' +
          '数值与逐段颜色写进 data-chart-series；节点里不许再出现 <svg> / <path> / <polygon> / <circle> 之类手绘图元，' +
          '扇区名 / 数值 / 图例 / 轴标签一律交给图表层，不要再手写一遍。');
      } else if (pick === 'svg') {
        lines.push('  · 元素 [' + no + ']（' + brief + '）：用户选择【改成纯 SVG】。' +
          '这一块必须改写成 data-role="shape" 的手绘节点：用 <svg> 逐元素贴原图，' +
          '不要写 data-chart-*；原图上的数值、标签照原样手写在 SVG 里。');
      } else if (pick === 'shot') {
        if (forFix) {
          lines.push('  · 元素 [' + no + ']（' + brief + '）：用户选择【截原图】。' +
            '这一块现在已经是原图裁下来的位图（<img data-asset="...">），必须原样保留：' +
            'data-k、left / top / width / height、data-asset 一个字都不许改，不许重画成图表或 SVG，也不许删掉。');
        } else {
          lines.push('  · 元素 [' + no + ']（' + brief + '）：用户选择【截原图】。' +
            '这一块你【什么都不要画】——不要 SVG、不要 data-chart-*、不要任何文字或图形——只输出一个占位节点：' +
            '<div data-k="sr-shot-' + safeId(no) + '" data-role="img" data-sr-shot="1" ' +
            'style="position:absolute;left:Xpx;top:Ypx;width:Wpx;height:Hpx"></div>，' +
            'left / top / width / height 严格按结构分析里这一块的位置尺寸写。程序会把原图这一块原样裁下来贴进去。');
        }
      }
    });
    if (!lines.length) return '';
    return ['【用户亲自定夺的块 —— 优先级最高，生成时绝不许推翻】', lines.join('\n'), '除上面列出的这些块以外，其余内容按常规规则做。'].join('\n');
  }

  function floorKeyDecisionNote(items) {
    if (!items || !items.length) return '';
    var lines = [];
    items.forEach(function (it) {
      if (it.pick === 'engine') {
        lines.push('  · 节点 data-k="' + it.key + '"（' + (it.brief || '') + '）：用户选择【改成图表引擎】。' +
          '这一块必须改写成 data-role="chart" 的数据节点：data-chart-type 按原图图型选，分类名写进 data-chart-cats，' +
          '数值与逐段颜色写进 data-chart-series；节点里不许再出现 <svg> / <path> / <polygon> / <circle> 之类手绘图元，' +
          '扇区名 / 数值 / 图例 / 轴标签一律交给图表层，不要再手写一遍。');
      } else {
        lines.push('  · 节点 data-k="' + it.key + '"（' + (it.brief || '') + '）：用户选择【改成纯 SVG】。' +
          '这一块必须改写成 data-role="shape" 的手绘节点：用 <svg> 逐元素贴原图，不要写 data-chart-*。');
      }
    });
    return ['【用户亲自定夺的块 —— 优先级最高，修正时绝不许推翻】', lines.join('\n'), '除上面列出的这些块以外，其余内容保持不变。'].join('\n');
  }

  function floorCodePrompt(ch, analysis, decisions, verdicts) {
    return [
      '下面是针对一张设计稿的「结构分析」。请依据它，把这张图 1:1 还原成一份可编辑的 HTML 版式。',
      '只输出代码：以 <!DOCTYPE html> 开头、以 </html> 结尾，不要任何解释、不要 Markdown 代码块。',
      '',
      '【硬性要求，违反任意一条都会被拒收】',
      '1. 画布：body 下只有一个根节点 <div data-k="canvas" data-role="container" style="position:relative;width:1080px;height:' + ch + 'px;overflow:hidden;background:背景色">，所有内容都放在它里面。坐标一律写像素绝对值，不要用 %、vw、auto、calc、rem。',
      '2. 自由度：任意版式都可以做——absolute / grid / flex / 内联 SVG 随意混用；渐变、阴影、圆角、透明度、旋转、描边尽量贴近原图。蜂窝、环形、不规则图形用 <polygon> / <path> / <circle> / <ellipse> 画，不要用图片代替，也不要退化为横条或表格。',
      '3. 原子化：每个可见元素是一个独立节点，必须带 data-k="唯一英文id" 和 data-role（container / shape / text / icon / chart / deco）。形状与它上面的文字是两个节点；一组重复图形（如多个六边形）每个都是独立节点，不要合并成一个 path。',
      '4. 文字必须是真文字：HTML 文本或 SVG <text>。禁止把文字做进路径或图片，禁止用 emoji 当图标，禁止省略成"…"。每个文字节点显式写 font-family、font-size、font-weight、line-height、color。',
      '   【一段正文只能是一个文字节点·违反会被拒收】连续的一段正文——哪怕它在原图上占了好几行、哪怕行内有变色 / 加粗的强调词——必须写成【一个】 data-role="text" 节点，让它在节点内部自然换行；行内变色 / 加粗用节点内的 <span style="color:#...;font-weight:700">强调词</span> 表达。禁止把同一段正文拆成多个 data-k 不同的 text 节点（例如 line-1-text / line-2-text / line-3-text 这种写法一律拒收），也禁止把行内那句强调词单独拆成一个绝对定位节点。只有空间上明显分离的文字块（标题、正文、图注、数据来源、不同卡片里的字）才各自成节点。',
      '   【最要紧】结构分析里列出的每一个文字元素都必须出现在代码里，尤其是数据来源、统计区间、免责声明、注释、角标、单位说明这类小字——一个字都不许省、不许改写、不许用"等"字糊过去。',
      '5. 字体只能用："PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif；数字可用 "DIN Alternate","Arial Narrow",Arial,sans-serif。',
      '6. 不要 <script>、<form>、<iframe>，不要外链的 CSS / 字体 / 图片（内联 style 与 <style> 块可以）。图片类元素只能省略或用 data: URI。',
      '7. SVG 根节点写 width / height 像素值，viewBox 与之一致或省略；SVG 内不要用 transform 做缩放。',
      '8. 不要省略任何元素：结构分析里列出的每一项都要出现在代码里。',
      '9. 图表的画法：先看数据结构，别看样式。',
      '   (a) 只要数据结构上属于标准统计图表，就必须做成数据驱动，一律不要手绘：柱状 / 折线 / 面积 / 横向条形 / 饼 / 环形 / 玫瑰 / 矩形树图 / 漏斗 / 雷达 / 仪表盘。判据是有分类 + 数值、有坐标轴或等宽柱、或各扇区份额合计 100%。',
      '   原图的圆角扇段、扇段之间的缝、投影、略椭圆轮廓、两侧引线标签、渐变，都由图表渲染层自动贴近，不要因为这些样式不是 Excel 默认样子就改回手绘。可数据化优先于逐像素保真。',
      '   硬约束：图表本体节点里永远不许出现 <svg> / <path> / <polygon> / <circle> 之类的手绘图元——图表本体只能由数据驱动。SVG 只允许出现在「用户明确选了改成 SVG」的块、以及纯装饰上。',
      '   这类整块只写一个节点：',
      '   <div data-k="chart-1" data-role="chart" data-chart-type="bar" data-chart-title="标题" data-chart-unit="亿元"',
      '        data-chart-cats=\'["分类A","分类B","分类C"]\'',
      '        data-chart-series=\'[{"name":"系列1","values":[12,34,56],"color":"#2F66F5"}]\' style="position:absolute;left:60px;top:420px;width:520px;height:300px"></div>',
      '   data-chart-type 可以是 bar（柱状）/ line（折线）/ area（面积）/ hbar（横向条形）/ pie（饼）/ doughnut（环形）/ rose（玫瑰）/ treemap（矩形树图）/ funnel（漏斗）/ radar（雷达）/ gauge（仪表盘）；多系列就在 series 数组里加对象，color 取原图对应的那个颜色。',
      '   样式按原图补成属性（看不清就不要写，引擎会用默认值）：data-chart-radius="圆角像素" data-chart-gap="扇段缝宽像素" data-chart-grad="linear|radial" data-chart-gradto="#RRGGBB" data-chart-shadow="投影模糊半径" data-chart-label="outside|inside" data-chart-labelsize="字号" data-chart-labelcolor="#RRGGBB" data-chart-labelline="引线长度" data-chart-inner="环形内径占比 0-1"。',
      '   原图是椭圆 / 3D / 异形轮廓时：默认按正圆画（除非用户在下面【用户已经亲自定夺的块】里把这一块选了改成 SVG）。',
      '   饼图 / 环形图：cats 按原图顺序写每个扇区的名称，series 只放一个对象，values 写各扇区的数值（原图只标百分比就写百分比数字，合计 100），逐段颜色不同的用 colors 数组按同一顺序写十六进制色（例如 data-chart-series=\'[{"name":"权重","values":[22.92,17.66,6.87],"colors":["#7C5CD6","#5B8FF9","#F0A02A"]}]\'）。',
      '   图表节点的边界：只装图表本体（含标题——标题写进 data-chart-title，由图表层渲染），不要往里面塞任何别的文字或装饰。',
      '   扇区名称、百分比、引线、端点圆点、坐标轴刻度、轴标签、图例、图表标题，全部由图表层自动排布，一个都不许再手写：不许写文字节点，不许写 <polyline> / <line> 引线，不许写 <circle> 端点，也不许写 SVG <text> 重复一遍。',
      '   判不合格的标准：同一张图上同一个行业名或同一个百分比出现了两遍（一遍在图表层、一遍在手写文字里），就是重复渲染，必须只留图表层这一遍。',
      '   但环心文字（环形图中间的口径 / 合计）、图表上方的额外文字、图注、单位说明、背景纹理、插画装饰，必须各自成独立节点，叠在图表节点上面或排在它旁边，绝对不能塞进图表节点、也不能写进 data-chart-series：',
      '   <div data-k="chart-1" data-role="chart" ...图表节点的 data-chart-* 全部放这里... style="position:absolute;left:60px;top:420px;width:520px;height:300px"></div>',
      '   <div data-k="chart-1-center" data-role="text" style="position:absolute;left:220px;top:560px;width:200px;text-align:center;font-family:\'PingFang SC\',\'Microsoft YaHei\',sans-serif;font-size:20px;font-weight:600;line-height:1.4;color:#1F2329">合计 100%</div>',
      '   图表节点里不要放柱子、弧段、网格线，也不要写死 <svg> 内容——这些都由数据自动画出来。',
      '   (b) 只有真正不是统计图形的才手绘死 SVG：示意图、流程图、组织架构图、时间轴、关系网络图、图标、插画、纹理装饰。漏斗图 / 仪表盘 / 雷达图已经是引擎原生图型，一律按 (a) 数据化，不要再手绘。',
      '   这类图形的 data-role 用 shape（或 container），不要写 chart，免得被当成数据图表处理。',
      '   死 SVG 里该有的 <rect> / <path> / <circle> / <text> / 渐变 / 圆角 / 描边 / 阴影 / 配色，全部按原图坐标与取色写死。',
      '   注意：只要这块图形带分类和数值（哪怕样子很花哨、很像插画），它就是统计图表，不许走 (b)。',
      '   (c) 结构分析里「五、图表判定」只是 AI 自己的判断，仅供参考，**不替你做决定**：程序已经在生成之前把每一块图形拿给用户逐块定夺过了（图表引擎 / 纯 SVG / 截原图）。',
      '   下面【用户亲自定夺的块】里列出的每一块，都必须严格照用户的选择做，优先级高于上面所有规则，绝不许推翻、也不许折中。',
      '   没被列进去的块，按 (a) 优先数据化的原则画就行，不要因为拿不准就停下来，也不要因为判成 svg 就偷懒不画。',
      '   标成 engine 的按 (a) 做，标成 svg 的按 (b) 做。',
      '10. 文字**绝对禁止**用 transform 做非等比缩放来把字「压进」某个宽度——',
      '   也就是不许写 transform:scaleX(0.89) / scaleY(...) / matrix(sx, 0, 0, sy, ...) 且 sx≠sy / skew(...)。',
      '   那会把字形压扁，是一眼就能看出来的失真，比「字稍微小一点」严重得多。',
      '   宽度不够时只有三种合法做法：① 调小 font-size；② 把这个文字节点的 width 写宽一些（文字节点可以比它底下的色板宽，配合 text-align:center 即可）；③ 允许换行（去掉 white-space:nowrap）。',
      '   允许的 transform 只有两种：整体旋转 rotate(...)、整体等比缩放 scale(同一个数)。',
      '   位置一律用 left / top 写，不要用 translate。',
      floorDecisionBlock(decisions, verdicts),
      '',
      '【参考写法】（蜂窝的一格，仅示意格式）',
      '<div data-k="hex-1" data-role="shape" style="position:absolute;left:490px;top:40px;width:100px;height:112px">',
      '  <svg width="100" height="112" viewBox="0 0 100 112"><polygon points="50,2 98,30 98,82 50,110 2,82 2,30" fill="#F2B233" stroke="#FFFFFF" stroke-width="3"/></svg>',
      '</div>',
      '<div data-k="hex-1-t" data-role="text" style="position:absolute;left:490px;top:84px;width:100px;text-align:center;font-family:\'PingFang SC\',\'Microsoft YaHei\',sans-serif;font-size:22px;font-weight:600;line-height:1.2;color:#3A2C1A">华东</div>',
      '',
      '结构分析：',
      analysis
    ].join('\n');
  }

  function floorFixPrompt(F, note) {
    var info = F.info || {};
    var lines = [
      '你是严格的视觉校对员。给你三样东西：',
      '① 原设计稿（第一张图）；② 按要求生成的版式渲染出来的截图（第二张图）；③ 该版式的 HTML 源码。',
      '请逐项核对：元素有无遗漏或多出、位置与大小、颜色、字号、文字内容、对齐与间距。针对每一处差异修正源码。',
      '只输出修正后的完整 HTML（以 <!DOCTYPE html> 开头、</html> 结尾），不要解释、不要代码块。',
      '必须保留原有的 data-k / data-role 标注方式与全部硬性要求：画布宽 1080px' + (info.canvasH ? '、高 ' + info.canvasH + 'px' : '') + '、坐标为像素绝对值、每个可见元素独立节点、文字必须是真文字、不要 <script> 与外链资源。',
      '【文字校对·最要紧】原图上有的每一个字都必须在源码里，尤其是数据来源、统计区间、免责声明、注释、角标、单位说明这类小字。发现源码里少了、或者被改写 / 省略成"等"字的，必须照原图补回来。',
      '【段落合并·必须做】检查源码：同一段连续正文（哪怕占多行、行内有变色 / 加粗强调词）如果目前被拆成了多个相邻的 text 节点（例如 description-line-1-text / line-2-text 这种，或几个 left 对齐、top 紧挨着、字号行高一致的文字节点），必须把它们合并成【一个】 text 节点，让文字在节点内部自然换行，行内变色 / 加粗用节点内的 <span style="color:#...;font-weight:700">强调词</span> 表达。合并时一个字都不能丢。只有空间上明显分离的文字块（标题与正文、图注、数据来源、不同卡片）才保持各自独立。',
      '文字校对规则：源码里任何文字节点只要用了 transform 做非等比缩放（scaleX / scaleY / matrix 里 sx≠sy / skew）把字压扁，必须把这个 transform 删掉，改用「调小 font-size」「把节点 width 写宽」「允许换行」三种办法之一保证不溢出。绝不许保留、也不许新增压扁字形的写法。位置一律用 left / top，不要用 translate。',
      '图表校对规则：',
      '1) 已经是数据驱动的图表节点（data-role="chart" 且带 data-chart-type）必须原样保留 data-chart-cats 与 data-chart-series 里的分类名和数值，一个字都不要改，也不要展开成手绘柱子或弧段。',
      '   但样式属性（data-chart-radius / gap / grad / gradto / shadow / label / labelsize / labelcolor / labelline / inner）可以按原图调整——这些只影响外观，不影响数据。',
      '   data-chart-type 只有在原图明显是另一种图型时才改（例如原图是横向条形而源码写成了柱状）。',
      '2) 图层必须分清：图表节点只装图表本体（标题写进 data-chart-title）。环心文字、图注、单位说明、额外文字、纹理插画装饰，各自必须是图表节点之外的独立节点（data-role 用 text / shape / deco），叠在图表节点上方或排在旁边；发现塞在图表节点内部、或写进 data-chart-series 的，必须拆出来单独成节点。',
      '3) 反过来，如果源码里把结构上是标准统计图表（柱 / 折线 / 面积 / 横向条形 / 饼 / 环形 / 玫瑰 / 矩形树图 / 漏斗 / 雷达 / 仪表盘，有分类 + 数值、份额合计 100%）的图形画成了手绘死 SVG，必须改写成 data-chart-* 数据节点：名称写进 data-chart-cats，数值与逐段颜色写进 data-chart-series。扇段样式、引线、投影交给图表层，不要继续手绘。',
      '4) 只有示意图、流程图、组织架构图、时间轴、关系网络图、图标、插画、纹理这类非统计图形才继续逐元素手绘，不要写成 data-chart-*。漏斗 / 仪表盘 / 雷达现在都是引擎原生图型，一律数据化，不要再手绘。只要这块带分类和数值（哪怕样子很花哨），它就是统计图表。',
      '5) 去重：图表节点（带 data-chart-type）之外，凡是手写的扇区名 / 百分比 / 图例 / 轴标签文字、引线（<polyline> / <line>）、端点圆点（<circle>），都和图表层重复，一律直接删除这些节点，不要保留、不要换一种形式重画。只有图表层画不出来的（环心合计与口径、图注、单位、来源说明）可以留在图表节点之外。',
      '6) 图表本体节点里永远不许出现 <svg> / <path> / <polygon> / <circle> 之类的手绘图元——图表本体只能由数据驱动。',
      '7) 源码里凡是 <img data-asset="..."> 的节点，都是用户选了「截原图」、程序把原图那一块裁下来的位图。必须原样保留：data-k、data-asset、left / top / width / height 一个字都不许改，不许重画成图表或 SVG，不许换成别的图，也不许删掉。',
      '若确实没有差异，原样输出源码。'
    ];
    var fixDecide = floorDecisionBlock(F.decisions || {}, F.verdicts || [], true);
    if (fixDecide) lines.push(fixDecide);
    var keyDecide = floorKeyDecisionNote(F.keyPicks || []);
    if (keyDecide) lines.push(keyDecide);
    if (note && String(note).trim()) {
      lines.push('', '【本次额外要求，优先满足】', String(note).trim());
    }
    lines.push('', 'HTML 源码：', F.html);
    return lines.join('\n');
  }

  function parseFloorVerdicts(text) {
    var out = [];
    var seen = {};
    var lines = String(text || '').split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      var ln = lines[i].trim().replace(/^[-*·\s]+/, '').replace(/^`+|`+$/g, '');
      if (!/^VERDICT\s*\|/i.test(ln)) continue;
      var p = ln.split('|');
      if (p.length < 4) continue;
      var no = p[1].trim();
      var kind = p[2].trim().toLowerCase();
      if (FLOOR_VERDICTS.indexOf(kind) < 0) continue;
      if (!no || seen[no]) continue;
      seen[no] = 1;
      out.push({
        no: no, kind: kind, why: p.slice(3).join('|').trim(),
        ask: !!FLOOR_ASK[kind], brief: floorElementBrief(text, no)
      });
    }
    return out;
  }

  /* 从分析里把这一块的「类型｜位置」捞出来，弹窗里好让用户对照着认 */
  function floorElementBrief(analysis, no) {
    var src = String(analysis || '');
    var key = String(no).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var m = new RegExp('^\\s*\\[' + key + '\\]\\s*(.+)$', 'm').exec(src);
    if (!m) return '';
    var parts = m[1].split(/｜|\|/).map(function (s) { return s.trim(); });
    return parts.slice(0, 2).join(' · ').slice(0, 60);
  }

  /* 看起来像统计图表的手绘块：有重复图元 + 多个数值 + 够大 */
  function floorSuspectChart(el) {
    var role = el.getAttribute('data-role') || '';
    if (role === 'icon' || role === 'text') return false;
    if (el.querySelector('[data-role="chart"],[data-chart-type],[data-chart-series]')) return false;
    var shapes = el.querySelectorAll('rect,path,circle,ellipse,polygon,polyline,line');
    if (shapes.length < 3) return false;
    var byTag = {};
    for (var i = 0; i < shapes.length; i += 1) {
      var t = shapes[i].localName || shapes[i].tagName.toLowerCase();
      byTag[t] = (byTag[t] || 0) + 1;
    }
    var maxSame = 0;
    for (var k in byTag) { if (byTag[k] > maxSame) maxSame = byTag[k]; }
    if (maxSame < 3) return false;
    var txt = '';
    /* 逐个文本节点取：相邻元素里的数字在 textContent 里会连成一片（115328511453371），
       当成一个数就漏判了。真实版式里每个数值是独立节点，按节点数才准。 */
    var walker = el.ownerDocument && el.ownerDocument.createTreeWalker
      ? el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */, null, false)
      : null;
    if (walker) {
      var tn = walker.nextNode();
      while (tn) { txt += ' ' + String(tn.nodeValue || ''); tn = walker.nextNode(); }
    } else {
      txt = String(el.textContent || '');
    }
    var nums = txt.match(/\d+(?:\.\d+)?\s*%?/g) || [];
    if (nums.length < 3) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 160 || r.height < 90) return false;
    return true;
  }

  /* 扫真实画布，返回需要用户定夺的块。候选来自真实代码，AI 判错也拦不住用户。 */
  function floorScanBlocks(ctl) {
    var doc = ctl && ctl.doc;
    if (!doc || !doc.body) return [];
    var CHART_SEL = '[data-role="chart"],[data-chart-type],[data-chart-series]';
    var out = [];
    var autoNo = 0;
    function keyOf(el) {
      var k = el.getAttribute('data-k');
      if (!k) { autoNo += 1; k = 'fr-block-' + autoNo; el.setAttribute('data-k', k); }
      return k;
    }
    function briefOf(el) {
      var r = el.getBoundingClientRect();
      var b = (el.getAttribute('data-role') || el.localName || 'div') +
        ' · ' + Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width) + ',' + Math.round(r.height);
      var t = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) b += ' · ' + t.slice(0, 26);
      return b.slice(0, 90);
    }
    var charts = doc.body.querySelectorAll(CHART_SEL);
    for (var i = 0; i < charts.length; i += 1) {
      var c = charts[i];
      if (c.parentElement && c.parentElement.closest(CHART_SEL)) continue;
      out.push({
        key: keyOf(c), current: 'engine', brief: briefOf(c),
        title: c.getAttribute('data-chart-title') || '',
        chartType: c.getAttribute('data-chart-type') || ''
      });
    }
    var cands = doc.body.querySelectorAll('[data-role="shape"],[data-role="container"],[data-role="deco"]');
    var hit = [];
    for (var j = 0; j < cands.length; j += 1) {
      var el = cands[j];
      if (el.closest(CHART_SEL)) continue;
      if (el.getAttribute('data-fr-root')) continue;
      if (el.getAttribute('data-k') === 'canvas') continue;
      if (!floorSuspectChart(el)) continue;
      hit.push(el);
    }
    hit = hit.filter(function (el) {
      for (var n = 0; n < hit.length; n += 1) {
        if (hit[n] !== el && hit[n].contains(el)) return false;
      }
      return true;
    });
    hit.forEach(function (el) {
      out.push({ key: keyOf(el), current: 'svg', brief: briefOf(el), title: '', chartType: '' });
    });
    return out;
  }

  /* 逐块选择弹窗。返回 { key: 'engine' | 'svg' | 'shot' }；取消返回 null（= 全部保持现状）。 */
  function askFloorChoice(items) {
    return new Promise(function (resolve) {
      var seq = sessionSeq;
      if (!isLive(seq)) { resolve(null); return; }
      var picks = {};
      items.forEach(function (it) { picks[it.key] = it.current; });
      /* 必须带 sr-vd-mask：通用的 .cs-vd-mask 是 z-index:1400，会被全屏向导的遮罩（1710）盖住，
         变成「弹了但你看不见」，等你退出向导后才冒出来。这里抬到向导之上。 */
      var mask = el('div', 'cs-vd-mask sr-vd-mask');
      mask.setAttribute('data-sr-ask', '1');
      var box = el('div', 'cs-vd');
      var isPre = !!(items[0] && items[0].phase === 'pre');
      var head = el('div', 'cs-vd-head');
      head.appendChild(el('div', 'cs-vd-title', isPre
        ? ('AI 在这一层找出 ' + items.length + ' 张图，生成前先由你定夺')
        : ('有 ' + items.length + ' 块图形需要你定夺')));
      head.appendChild(el('div', 'cs-vd-sub', isPre
        ? ('版式还没开始生成，现在定最省事：你的选择会直接写进生成要求，AI 必须照办，不用等它做完再返工。' +
           '图表引擎 = 数据可改、可绑 Wind，样式由引擎统一；纯 SVG = 逐像素贴原图，但数据从此不可改；' +
           '截原图 = 直接把原图这一块裁下来贴进去，最保真但完全不可改。默认按 AI 的判定预选，你只要改想改的那几块。')
        : ('AI 的判断只作参考，最终由你决定。图表引擎 = 数据可改、可绑 Wind，样式由引擎统一；' +
           '纯 SVG = 逐像素贴原图，但数据从此不可改；截原图 = 直接把原图这一块裁下来贴进去，最保真但完全不可改。' +
           '默认保持现状，你只要改想改的那几块。')));
      box.appendChild(head);

      var body = el('div', 'cs-vd-body');
      items.forEach(function (it) {
        var card = el('div', 'cs-vd-card');
        var top = el('div', 'cs-vd-top');
        top.appendChild(el('span', 'cs-vd-no', it.key));
        if (isPre) {
          top.appendChild(el('span', 'cs-vd-kind is-' + it.verdict,
            FLOOR_PRE_LABEL[it.verdict] || 'AI 判定'));
        } else {
          top.appendChild(el('span', 'cs-vd-kind is-' + it.current,
            it.current === 'engine' ? '现在是图表引擎' : '现在是手绘 SVG'));
        }
        if (it.brief) top.appendChild(el('span', 'cs-vd-brief', it.brief));
        card.appendChild(top);
        if (isPre) {
          if (it.why) card.appendChild(el('div', 'cs-vd-why', 'AI 说明：' + it.why));
        } else if (it.current === 'engine' && it.chartType) {
          card.appendChild(el('div', 'cs-vd-why', '图型：' + it.chartType + (it.title ? ' · ' + it.title : '')));
        } else if (it.current === 'svg') {
          card.appendChild(el('div', 'cs-vd-why', '这一块现在按原图逐元素手绘，结构上看着像统计图表（有重复图元 + 多个数值）。'));
        }
        var opts = el('div', 'cs-vd-opts');
        var mkOpt = function (val, title, desc) {
          var o = el('button', 'cs-vd-opt' + (picks[it.key] === val ? ' is-on' : ''));
          o.type = 'button';
          o.appendChild(el('b', null, title));
          o.appendChild(el('span', null, desc));
          o.addEventListener('click', function () {
            picks[it.key] = val;
            Array.prototype.forEach.call(opts.children, function (c) { c.classList.remove('is-on'); });
            o.classList.add('is-on');
          });
          return o;
        };
        opts.appendChild(mkOpt('engine', '图表引擎', '数据可改、可绑 Wind；圆角 / 投影 / 引线标签由引擎统一排。'));
        opts.appendChild(mkOpt('svg', '纯 SVG', '逐像素贴原图，保真度高；数据从此不可改、不可绑 Wind。'));
        opts.appendChild(mkOpt('shot', '截原图', '把原图这一块直接裁下来贴进去，最保真；完全不可改、不可绑 Wind。'));
        card.appendChild(opts);
        body.appendChild(card);
      });
      box.appendChild(body);

      var foot = el('div', 'cs-vd-foot');
      foot.appendChild(el('div', 'cs-vd-note', isPre
        ? '你的选择只影响这一层这一次。选「全部按 AI 判定」= 不干预，直接开始生成。'
        : '不记住你的选择，以后每次生成都会再问。取消 = 全部保持现状。'));
      var acts = el('div', 'cs-vd-acts');
      var cancel = el('button', 'as-btn', isPre ? '全部按 AI 判定' : '全部保持现状');
      cancel.type = 'button';
      cancel.addEventListener('click', function () { close(null); });
      var go = el('button', 'as-btn as-btn-primary', isPre ? '按上面的选择开始生成' : '按上面的选择继续');
      go.type = 'button';
      go.addEventListener('click', function () { close(picks); });
      acts.appendChild(cancel);
      acts.appendChild(go);
      foot.appendChild(acts);
      box.appendChild(foot);
      mask.appendChild(box);
      document.body.appendChild(mask);

      function onKey(e) { if (e.key === 'Escape') close(null); }
      document.addEventListener('keydown', onKey);
      /* 看门狗：只要向导被关掉 / 被重开（任何退出路径都算），这个弹窗立刻自己收掉，
         绝不留在平台上变成"退出后还看到弹窗"。 */
      var guard = setInterval(function () {
        if (!isLive(seq)) close(null);
      }, 300);
      function close(val) {
        clearInterval(guard);
        document.removeEventListener('keydown', onKey);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        if (activeAskClose === close) activeAskClose = null;
        resolve(val);
      }
      activeAskClose = close;              /* 登记，供关闭向导时一并收掉 */
    });
  }

  /* 楼层画布上的矩形 → 原图上的归一化框（画布 1080×H 对应长图里这一段） */
  function floorShotBox(kind, rect, H) {
    var seg = firstSeg(kind);
    return {
      x: Math.max(0, Math.min(1, rect.l / 1080)),
      w: Math.max(0.01, Math.min(1, rect.w / 1080)),
      y: Math.max(0, Math.min(1, seg.y + (rect.t / H) * seg.h)),
      h: Math.max(0.01, Math.min(1, (rect.h / H) * seg.h))
    };
  }

  /* 把某一块换成「原图裁下来的位图」：裁真实像素 → 存素材库 → 节点换成 <img data-asset> */
  function shotBlockInHtml(html, key, assetId, rect) {
    var doc;
    try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { return null; }
    var node = doc.querySelector('[data-k="' + String(key).replace(/"/g, '') + '"]');
    if (!node) return null;
    var img = doc.createElement('img');
    img.setAttribute('data-k', key);
    img.setAttribute('data-role', 'img');
    img.setAttribute('data-asset', assetId);
    img.setAttribute('src', ASSET_1PX);
    img.setAttribute('style', 'position:absolute;left:' + Math.round(rect.l) + 'px;top:' + Math.round(rect.t) +
      'px;width:' + Math.round(rect.w) + 'px;height:' + Math.round(rect.h) + 'px;display:block;object-fit:fill');
    node.parentNode.replaceChild(img, node);
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }

  /* 生成前用户选了「截原图」的块：模型只输出占位节点 <div data-sr-shot="1">，
     这里按占位节点自己的 left/top/width/height 回原图上裁一块，存素材库，再把节点换成 <img data-asset>。
     整段是纯本地操作，不花模型的钱。 */
  function applyPreShots(htmlFull, kind, H) {
    var doc;
    try { doc = new DOMParser().parseFromString(String(htmlFull || ''), 'text/html'); } catch (e) { return Promise.resolve(htmlFull); }
    if (!doc || !doc.body) return Promise.resolve(htmlFull);
    var nodes = Array.prototype.slice.call(doc.querySelectorAll('[data-sr-shot="1"]'));
    if (!nodes.length) return Promise.resolve(htmlFull);
    function num(v) { var f = parseFloat(v); return isNaN(f) ? 0 : f; }
    var jobs = [];
    nodes.forEach(function (n, i) {
      var r = { l: num(n.style.left), t: num(n.style.top), w: num(n.style.width), h: num(n.style.height) };
      if (r.w < 4 || r.h < 4) return;                 /* 模型没写尺寸：没法裁，保留占位（下面会清掉标记） */
      jobs.push({ node: n, rect: r, key: n.getAttribute('data-k') || ('sr-shot-' + (i + 1)) });
    });
    if (!jobs.length) return Promise.resolve(htmlFull);
    return srcImage().then(function (im) {
      var seq = Promise.resolve();
      jobs.forEach(function (j) {
        seq = seq.then(function () {
          var box = floorShotBox(kind, j.rect, H);
          var c = cropBox(im, box, { maxW: 1080, maxH: 1400, quality: 0.88 });
          return uploadDataUrl(c.url, (state.name || '复刻') + '·' + blockLabel(kind) + '·原图块').then(function (asset) {
            var img = doc.createElement('img');
            img.setAttribute('data-k', j.key);
            img.setAttribute('data-role', 'img');
            img.setAttribute('data-asset', asset.id);
            img.setAttribute('src', ASSET_1PX);
            img.setAttribute('style', 'position:absolute;left:' + Math.round(j.rect.l) + 'px;top:' + Math.round(j.rect.t) +
              'px;width:' + Math.round(j.rect.w) + 'px;height:' + Math.round(j.rect.h) + 'px;display:block;object-fit:fill');
            if (j.node.parentNode) j.node.parentNode.replaceChild(img, j.node);
          });
        });
      });
      return seq;
    }).then(function () {
      /* 尺寸没写、没裁成的占位节点不能留在成品里（它是个空 div） */
      var rest = Array.prototype.slice.call(doc.querySelectorAll('[data-sr-shot="1"]'));
      rest.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
      return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
    }).catch(function () {
      return htmlFull;                                /* 裁图/上传失败：退回原样，不让整层失败 */
    });
  }

  /* 本地兜底：模型偶尔还是把一段连续正文按「视觉行」拆成多个相邻 text 节点
     （description-line-1-text / line-2-text 这种）。这里按几何 + 样式自动合并回去，
     只在非常确定的情况下动手：left 对齐、top 紧挨、字号行高颜色一致、都不在图表里。
     合并后仍是绝对定位的 text 节点，编辑契约不受影响。 */
  function mergeSplitParagraphs(htmlFull) {
    var doc;
    try { doc = new DOMParser().parseFromString(String(htmlFull || ''), 'text/html'); } catch (e) { return htmlFull; }
    if (!doc || !doc.body) return htmlFull;
    var nodes = Array.prototype.slice.call(doc.querySelectorAll('[data-role="text"]'));
    nodes = nodes.filter(function (n) {
      if (n.closest('[data-role="chart"],[data-chart-type],[data-chart-series]')) return false;
      var t = String(n.textContent || '').replace(/\s+/g, '');
      return t.length > 0;
    });
    function num(v) { var f = parseFloat(v); return isNaN(f) ? 0 : f; }
    function styleSig(n) {
      var s = n.style || {};
      return [num(s.fontSize).toFixed(1), num(s.lineHeight).toFixed(1),
        String(s.color || '').toLowerCase(), String(s.fontWeight || ''),
        String(s.fontFamily || '')].join('|');
    }
    nodes.sort(function (a, b) {
      var da = num(a.style.top) - num(b.style.top);
      if (Math.abs(da) > 2) return da;
      return num(a.style.left) - num(b.style.left);
    });
    var merged = 0;
    for (var i = 0; i < nodes.length - 1; i += 1) {
      var a = nodes[i], b = nodes[i + 1];
      if (!a.parentNode || !b.parentNode || a === b) continue;
      if (styleSig(a) !== styleSig(b)) continue;                       /* 字号/行高/颜色/字重/字体必须一致 */
      var al = num(a.style.left), bl = num(b.style.left);
      var aw = num(a.style.width), bw = num(b.style.width);
      if (Math.abs(al - bl) > 10) continue;                             /* 左边缘必须对齐 */
      var at = num(a.style.top), ah = num(a.style.height || num(a.style.lineHeight));
      var bt = num(b.style.top);
      var gap = bt - (at + ah);
      if (gap < -Math.max(4, ah * 0.25) || gap > 6) continue;           /* 上下必须紧挨 */
      var ta = String(a.textContent || '').replace(/\s+/g, ' ').trim();
      var tb = String(b.textContent || '').replace(/\s+/g, ' ').trim();
      if (!ta || !tb) continue;
      /* 合并：用 innerHTML 相接，保留模型写在行内的 <span> 强调（红色加粗那句不能丢样式）。
         中文段落里换行不代表分隔，直接相接即可；宽度取两者较大，高度相加。 */
      var ha = String(a.innerHTML || '').trim();
      var hb = String(b.innerHTML || '').trim();
      a.innerHTML = ha + hb;
      if (bw > aw) a.style.width = b.style.width;
      if (num(a.style.height) && num(b.style.height)) {
        a.style.height = (num(a.style.height) + num(b.style.height)) + 'px';
      }
      if (b.parentNode) b.parentNode.removeChild(b);
      nodes[i + 1] = a;
      merged += 1;
      i -= 1;                                                           /* 合并后继续和下一个比 */
    }
    if (!merged) return htmlFull;
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }

  /* 完整文档 → body 里的片段（第 6 步拼长图、保存风格时都要片段） */
  function bodyFragOf(docHtml) {
    var s = String(docHtml || '');
    try {
      var doc = new DOMParser().parseFromString(s, 'text/html');
      if (doc && doc.body) return doc.body.innerHTML;
    } catch (e) { /* 落回原串 */ }
    return s;
  }

  function floorAsk(messages, signal, maxTokens) {
    var A = window.Api;
    if (!A || typeof A.visionChat !== 'function') throw new Error('视觉模型通道没加载出来');
    var v = visionInfo();
    if (!v.ok) throw new Error(v.reason || '视觉模型不可用');
    return A.visionChat({ temperature: 0, maxTokens: maxTokens || 4000, signal: signal, messages: messages });
  }

  /* ---- 第 3 / 4 / 5 步主流程：结构分析 1 次 + 生成 1 次（+ 修正若干次） ---- */
  function callFloor(p) {
    var o = p || {};
    var kind = o.kind === 'normal' ? 'normal' : (o.kind === 'risk' ? 'risk' : 'hot');
    var st = blockState(kind);
    var onStep = o.onStep || function () {};
    var ac = o.ac || null;
    var signal = ac ? ac.signal : o.signal;
    var t0 = Date.now();
    if (!state.src || !state.src.uploaded) {
      return Promise.reject(new Error('还没选参考长图（当前是占位示意图），先选图再复刻'));
    }
    if (!window.FreeReplica || typeof window.FreeReplica.extractHtml !== 'function') {
      return Promise.reject(new Error('自由版式内核没加载出来，刷新页面再试'));
    }
    var crop = null, ch = 0, analysis = '', verdicts = [], calls = { vision: 0, chat: 0 };
    var seq = sessionSeq;                 /* 这一轮属于哪一代向导 */
    return floorCropOf(kind).then(function (c) {
      crop = c;
      ch = canvasHOf(crop) || segPxH(firstSeg(kind));   /* 必须和裁片等比，否则纵向坐标全错 */
      onStep('第 1 步 / 2 · 视觉模型正在分析这一层的版式结构…');
      calls.vision += 1;
      return floorAsk([
        { role: 'system', content: '只输出文字分析，不要代码。' },
        { role: 'user', content: [
          { type: 'text', text: floorAnalysisPrompt({ w: crop.w, h: crop.h }, ch, kind) },
          { type: 'image_url', image_url: { url: crop.url } }
        ] }
      ], signal, 4000);
    }).then(function (text) {
      analysis = String(text || '').trim().slice(0, 16000);
      if (!analysis) throw new Error('视觉模型没给出结构分析');
      st.analysis = analysis;
      st.H = ch;
      st.crop = crop;
      verdicts = parseFloorVerdicts(analysis);
      if (verdicts.length) return null;
      /* 没按格式上报就再要一次；拿不到也无所谓，后面按真实代码扫 */
      onStep('第 1 步 / 2 · 补要图表判定…');
      calls.vision += 1;
      return floorAsk([
        { role: 'system', content: '只输出 VERDICT 行，不要解释、不要代码块。' },
        { role: 'user', content: [
          { type: 'text', text: floorVerdictPrompt(analysis) },
          { type: 'image_url', image_url: { url: crop.url } }
        ] }
      ], signal, 1500).then(function (again) {
        verdicts = parseFloorVerdicts(again);
      }).catch(function (err) {
        /* 补救失败按「没上报」处理；但用户点取消时不能吞掉 AbortError，否则流程继续跑、取消无效 */
        if (isAbort(err)) throw err;
      });
    }).then(function () {
      st.verdicts = verdicts;
      st.decisions = {};
      st.keyPicks = [];
      st.preAsked = false;
      /* ★ 生成前先问：分析阶段已经有元素清单 + VERDICT 判定，信息足够让用户先定夺。
         这样 AI 不会先按自己的判断把图做成组件、用户只能事后补救。 */
      var items = floorPreItems(verdicts);
      if (!items.length) return null;                 /* AI 一块图形都没上报：退回「生成后扫真实代码再问」 */
      onStep('第 1 步 / 2 · 请先定夺 ' + items.length + ' 块图形怎么处理…');
      return askFloorChoice(items).then(function (picks) {
        if (!isLive(seq) || (signal && signal.aborted)) throw new Error('已取消');
        st.preAsked = true;
        if (!picks) return null;                      /* 用户选「全部按 AI 判定」：不干预 */
        items.forEach(function (it) {
          var p = picks[it.key];
          if (p) st.decisions[it.no] = p;
        });
        return null;
      });
    }).then(function () {
      onStep('第 2 步 / 2 · 正在生成可编辑版式（HTML + SVG）…');
      calls.chat += 1;
      return floorAsk([
        { role: 'system', content: '只输出完整的 HTML 文档，不要解释、不要代码块。' },
        { role: 'user', content: [
          { type: 'text', text: floorCodePrompt(ch, analysis, st.decisions, verdicts) },
          { type: 'image_url', image_url: { url: crop.url } }
        ] }
      ], signal, 16000);
    }).then(function (code) {
      var got = window.FreeReplica.extractHtml(code);
      if (!got.ok) throw new Error(got.error);
      var cleaned = mergeSplitParagraphs(got.html);
      var shotN = Object.keys(st.decisions || {}).filter(function (k) { return st.decisions[k] === 'shot'; }).length;
      return applyPreShots(cleaned, kind, ch).then(function (finalHtml) {
        var stillShot = (finalHtml.match(/data-sr-shot="1"/g) || []).length;
        var why = '';
        if (got.truncated) why = '模型输出疑似被截断，版式可能不完整，可点「再修一轮」';
        else if (shotN && stillShot) why = '有 ' + stillShot + ' 块你选了「截原图」，但模型没按要求输出占位节点，这几块没裁成';
        return {
          options: [{
            id: 'a', label: '第 1 版',
            desc: got.truncated ? '输出疑似被截断，可能不完整' : '照原图 1:1 还原',
            h: ch, html: finalHtml
          }],
          ai: {
            used: true, model: (visionInfo().model || 'AI 模型'), ms: Date.now() - t0,
            note: '结构分析 ' + calls.vision + ' 次 · 生成版式 ' + calls.chat + ' 次' +
              (st.preAsked ? ' · 生成前已按你的选择定夺' : ''),
            reason: why
          }
        };
      });
    });
  }

  /* 修正一轮：把当前画布的样子（含用户手动改过的）当底稿，连同渲染截图一起交给模型逐项核对 */
  function callFloorRevise(p) {
    var o = p || {};
    var kind = o.kind === 'normal' ? 'normal' : (o.kind === 'risk' ? 'risk' : 'hot');
    var st = blockState(kind);
    var onStep = o.onStep || function () {};
    var ac = o.ac || null;
    var signal = ac ? ac.signal : o.signal;
    var t0 = Date.now();
    var opt = pick(st.options, st.option);
    if (!opt) return Promise.reject(new Error('先跑一次「AI 复刻」，才有底稿可修'));
    if (!st.crop || !st.H) return Promise.reject(new Error('这一层还没有原图裁片，重新复刻一次'));
    var F = { html: opt.html, info: { canvasH: st.H }, decisions: st.decisions || {}, verdicts: st.verdicts || [], keyPicks: st.keyPicks || [] };
    var shot = null;
    onStep('正在给当前画布截图…');
    return Promise.resolve(floorCtl && floorCtl.snapshotCanvas ? floorCtl.snapshotCanvas(900) : null).then(function (cv) {
      if (!cv) return null;
      try { shot = cv.toDataURL('image/jpeg', 0.8); } catch (e) { shot = null; }
      onStep('视觉模型正在对照原图逐项校对…');
      var content = [{ type: 'text', text: floorFixPrompt(F, o.note || '') }];
      content.push({ type: 'image_url', image_url: { url: st.crop.url } });
      if (shot) content.push({ type: 'image_url', image_url: { url: shot } });
      return floorAsk([
        { role: 'system', content: '只输出完整的 HTML 文档，不要解释、不要代码块。' },
        { role: 'user', content: content }
      ], signal, 16000);
    }).then(function (code) {
      if (!code) throw new Error('视觉模型没有返回修正后的版式');
      var got = window.FreeReplica.extractHtml(code);
      if (!got.ok) throw new Error(got.error);
      var cleaned = mergeSplitParagraphs(got.html);
      var n = (st.options || []).length + 1;
      return {
        options: [{
          id: 'v' + n, label: '第 ' + n + ' 版',
          desc: o.label || '对照原图校对',
          h: st.H, html: cleaned
        }],
        ai: {
          used: true, model: (visionInfo().model || 'AI 模型'), ms: Date.now() - t0,
          note: '校对 1 次', reason: got.truncated ? '模型输出疑似被截断' : ''
        }
      };
    });
  }

  /* 按用户逐块定夺的结果落地：截原图的本地做，引擎 / SVG 的交给模型改一轮 */
  function applyFloorPicks(kind, picks, items) {
    var st = blockState(kind);
    var opt = pick(st.options, st.option);
    if (!opt || !picks) return Promise.resolve(null);
    var H = st.H || opt.h;
    var shotJobs = [];
    var changed = [];
    items.forEach(function (b) {
      var pick2 = picks[b.key];
      if (!pick2 || pick2 === b.current) return;
      if (pick2 === 'shot') {
        var node = floorCtl && floorCtl.doc ? floorCtl.doc.querySelector('[data-k="' + String(b.key).replace(/"/g, '') + '"]') : null;
        if (!node) return;
        var base = floorCtl.doc.body.getBoundingClientRect();
        var r = node.getBoundingClientRect();
        var rect = { l: r.left - base.left, t: r.top - base.top, w: r.width, h: r.height };
        shotJobs.push({ key: b.key, rect: rect });
      } else {
        changed.push({ key: b.key, brief: b.brief, pick: pick2, current: b.current });
      }
    });
    var chain = Promise.resolve();
    var html = opt.html;
    if (shotJobs.length) {
      chain = chain.then(function () {
        return srcImage();
      }).then(function (im) {
        var seq = Promise.resolve();
        shotJobs.forEach(function (j) {
          seq = seq.then(function () {
            var box = floorShotBox(kind, j.rect, H);
            var c = cropBox(im, box, { maxW: 1080, maxH: 1400, quality: 0.88 });
            return uploadDataUrl(c.url, (state.name || '复刻') + '·' + blockLabel(kind) + '·原图块').then(function (asset) {
              var next = shotBlockInHtml(html, j.key, asset.id, j.rect);
              if (next) html = next;
            });
          });
        });
        return seq;
      });
    }
    return chain.then(function () {
      if (html !== opt.html) {
        var n = (st.options || []).length + 1;
        st.options = (st.options || []).concat([{
          id: 'v' + n, label: '第 ' + n + ' 版',
          desc: '已把 ' + shotJobs.length + ' 块换成原图裁片',
          h: opt.h, html: html
        }]);
        st.option = 'v' + n;
      }
      st.keyPicks = changed;
      if (!changed.length) return null;
      return callFloorRevise({ kind: kind, note: floorKeyDecisionNote(changed), label: '按你的选择调整' });
    });
  }

  /* ================= 4.8) 第 6 步：统一风格（真模型） ================= */
  /* 配色/圆角/字体/皮肤只出一套，背景出 3 个；输出形状必须与 MOCK.unify 一致。 */

  var UNIFY_CMD =
    '你是长图风格统一师。下面给你：原长图的整图缩略、已复刻好的各楼层样板 HTML、以及楼层序列。\n' +
    '请判断这套长图应该统一成的风格，只返回 JSON：\n' +
    '{"bg":{"options":[{"id":"a","label":"四个字以内","desc":"一句话","css":"background:#RRGGBB"},' +
    '{"id":"b","label":"","desc":"","css":"background:linear-gradient(...)"},{"id":"c","label":"","desc":"","css":"background:#RRGGBB"}]},' +
    '"tokens":{"page":"#RRGGBB","card":"#RRGGBB","ink":"#RRGGBB","sub":"#RRGGBB","line":"#RRGGBB","tone":"#RRGGBB","accent":"#RRGGBB",' +
    '"series":["#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB"]},' +
    '"radius":8,"fontSet":"sans","skin":"outline","badge":"热点直击","category":"通用",' +
    '"types":{"hero":"一句话","hot":"一句话","normal":"一句话"}}\n' +
    '规则：颜色一律 6 位十六进制（#RRGGBB）；配色/圆角/字体/皮肤只给一套，不要给备选；' +
    '背景必须给 3 个不同方案，css 只能是 background 属性、值只能是十六进制颜色或 linear-gradient(...)；' +
    'fontSet 只能取 sans / serif / round / song 之一；skin 只能取 outline / shadow / flat 之一；' +
    'badge 不超过 12 字，category 只能取 通用/品牌/研报/投教/路演 之一；不要输出解释。';

  var FONT_OK = ['sans', 'serif', 'round', 'song'];
  var SKIN_OK = ['outline', 'shadow', 'flat'];
  var CAT_OK = ['通用', '品牌', '研报', '投教', '路演'];

  function hex6(c) { return /^#[0-9a-fA-F]{6}$/.test(String(c || '')) ? String(c) : null; }

  function mthumbDataUrl() {
    return srcImage().then(function (im) {
      return cropShot(im, { y: 0, h: 1 }, { maxW: 720, maxH: 4000, quality: 0.78 }).url;
    });
  }

  function sampleSources() {
    var hero = pick(state.hero.options, state.hero.option);
    function cut(s, n) { return String(s || '').slice(0, n); }
    var out = [];
    /* 只喂真实存在的样板：没标头图的流程里根本没有头图样板，别塞空块进提示词 */
    if (hero && hero.html) {
      out.push('【头图样板】\n' + cut(hero.html, 6000));
      out.push('【头图画风】' + cut(state.hero.prompt, 500));
      if (state.hero.palette && state.hero.palette.length) {
        out.push('【头图调色板】' + state.hero.palette.join(' '));
      }
    }
    ['hot', 'normal'].forEach(function (k) {
      var o = pick(state[k].options, state[k].option);
      if (o && o.html) out.push('【' + (k === 'hot' ? '热点' : '普通') + '楼层整层样板】\n' + cut(bodyFragOf(o.html), 9000));
    });
    var risk = pick(state.risk.options, state.risk.option);
    if (risk && risk.html) out.push('【风险提示文本框】\n' + cut(bodyFragOf(risk.html), 4000));
    out.push('【楼层序列】' + (state.segs || []).map(function (s) {
      return s.type + '(' + Math.round(s.h * 100) + '%)';
    }).join(' → '));
    return out.join('\n\n');
  }

  function checkUnify(raw) {
    var mock = MOCK.unify();
    var bad = 0;
    var out = { bg: { options: mock.bg.options }, tokens: {}, radius: mock.radius,
      fontSet: mock.fontSet, skin: mock.skin, badge: mock.badge, category: mock.category, types: {} };

    var tk = (raw && raw.tokens) || {};
    ['page', 'card', 'ink', 'sub', 'line', 'tone', 'accent'].forEach(function (k) {
      var v = hex6(tk[k]);
      if (v) out.tokens[k] = v; else { out.tokens[k] = mock.tokens[k]; bad += 1; }
    });
    var ser = Array.isArray(tk.series) ? tk.series : [];
    var goodSer = [];
    for (var i = 0; i < 4; i += 1) {
      var c = hex6(ser[i]);
      if (c) goodSer.push(c); else { goodSer.push(mock.tokens.series[i]); bad += 1; }
    }
    out.tokens.series = goodSer;

    var r = Number(raw && raw.radius);
    if (isFinite(r) && r >= 0 && r <= 40) out.radius = Math.round(r); else { out.radius = mock.radius; bad += 1; }

    if (raw && FONT_OK.indexOf(raw.fontSet) >= 0) out.fontSet = raw.fontSet; else { out.fontSet = mock.fontSet; bad += 1; }
    if (raw && SKIN_OK.indexOf(raw.skin) >= 0) out.skin = raw.skin; else { out.skin = mock.skin; bad += 1; }

    var badge = String((raw && raw.badge) || '').trim();
    if (badge && badge.length <= 12) out.badge = badge; else { out.badge = mock.badge; bad += 1; }

    var cat = String((raw && raw.category) || '').trim();
    if (CAT_OK.indexOf(cat) >= 0) out.category = cat; else { out.category = mock.category; bad += 1; }

    var ty = (raw && raw.types) || {};
    ['hero', 'hot', 'normal'].forEach(function (k) {
      var s = String(ty[k] || '').trim();
      if (s) out.types[k] = s.slice(0, 30); else { out.types[k] = mock.types[k]; bad += 1; }
    });

    var bg = raw && raw.bg && Array.isArray(raw.bg.options) ? raw.bg.options : null;
    var bgOk = !!bg && bg.length === 3;
    if (bgOk) {
      var ids = ['a', 'b', 'c'];
      var got = [];
      for (var j = 0; j < 3; j += 1) {
        var one = bg[j] || {};
        var css = String(one.css || '').trim();
        if (!/^background:(#[0-9a-fA-F]{3,8}|linear-gradient\([^;]*\))$/.test(css)) { bgOk = false; break; }
        got.push({
          id: ids[j],
          label: String(one.label || '').trim().slice(0, 8) || ('方案 ' + (j + 1)),
          desc: String(one.desc || '').trim().slice(0, 40) || 'AI 给的背景方案',
          css: css
        });
      }
      if (bgOk) out.bg = { options: got };
    }
    if (!bgOk) bad += 1;

    return { data: out, bad: bad };
  }

  function callUnify(p) {
    var o = p || {};
    var onStep = o.onStep || function () {};
    var ac = o.ac || null;
    var signal = ac ? ac.signal : o.signal;
    var t0 = Date.now();
    var v = visionInfo();
    if (!v.ok) return Promise.reject(new Error(v.reason || '视觉模型不可用'));

    onStep('正在准备原图与样板…');
    var thumbP = state.src && state.src.uploaded ? mthumbDataUrl().catch(function () { return ''; }) : Promise.resolve('');
    return thumbP.then(function (thumb) {
      onStep('视觉模型正在统一整套风格…');
      var content = [];
      var text = UNIFY_CMD + '\n\n' + sampleSources();
      content.push({ type: 'text', text: text });
      if (thumb) content.push({ type: 'image_url', image_url: { url: thumb } });
      return window.Api.visionChat({
        temperature: 0, signal: signal,
        messages: [
          { role: 'system', content: '你是长图风格统一师，只返回 JSON，不要解释。' },
          { role: 'user', content: content }
        ]
      });
    }).then(function (txt) {
      var raw = jsonFromText(txt);
      var ck = checkUnify(raw);
      var out = ck.data;
      out.ai = {
        used: true, model: v.model || 'AI 模型', ms: Date.now() - t0,
        bad: ck.bad, note: '视觉 1 次'
      };
      return out;
    });
  }


  /* ================= 4.5) 楼层切分：纯本地预切 + 手动调整 ================= */
  /* 这一步不调模型（AI 判类/合并/下刀都试过，不准，用户宁可自己切）：
     1) 本地扫一遍长图，找"留白带"和"底色突变"两种候选切点（零成本、秒出），只当草稿；
     2) 类别给默认值（第一段头图、末尾很矮的一段风险提示、其余普通）；
     3) 边界、类别、合并全部由用户手动决定：拖横条、✂ 加切点、点一层改类别/切开/合并。 */

  function visionInfo() {
    var A = window.Api;
    if (!A || typeof A.visionReady !== 'function') {
      return { ok: false, model: '', reason: 'AI 通道没加载出来，刷新页面再试' };
    }
    return A.visionReady();
  }

  function jsonFromText(text) {
    var s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('模型没有返回 JSON');
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { throw new Error('模型返回的 JSON 解析失败'); }
  }

  /* 长图缩到 200 宽后逐行统计：行内差异（是否整行留白）+ 与上一行的平均色差（底色是否突变）。 */
  function scanCuts(img) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var TW = 200, TH = Math.max(8, Math.min(4000, Math.round(TW * h / w)));
    var cv = document.createElement('canvas');
    cv.width = TW; cv.height = TH;
    var cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, TW, TH);
    var px = cx.getImageData(0, 0, TW, TH).data;
    var varRow = new Float32Array(TH), mean = new Float32Array(TH * 3), diff = new Float32Array(TH);
    var x, y, i;
    for (y = 0; y < TH; y++) {
      var r = 0, g = 0, b = 0;
      i = y * TW * 4;
      for (x = 0; x < TW; x++) { r += px[i]; g += px[i + 1]; b += px[i + 2]; i += 4; }
      r /= TW; g /= TW; b /= TW;
      mean[y * 3] = r; mean[y * 3 + 1] = g; mean[y * 3 + 2] = b;
      var v = 0;
      i = y * TW * 4;
      for (x = 0; x < TW; x++) {
        v += Math.abs(px[i] - r) + Math.abs(px[i + 1] - g) + Math.abs(px[i + 2] - b);
        i += 4;
      }
      varRow[y] = v / TW;
    }
    for (y = 1; y < TH; y++) {
      diff[y] = Math.abs(mean[y * 3] - mean[(y - 1) * 3])
        + Math.abs(mean[y * 3 + 1] - mean[(y - 1) * 3 + 1])
        + Math.abs(mean[y * 3 + 2] - mean[(y - 1) * 3 + 2]);
    }
    var cuts = [];
    var start = -1, quiet = 0, minBand = Math.max(3, Math.round(TH * 0.004));
    for (y = 0; y <= TH; y++) {
      var flat = y < TH && varRow[y] < 6;
      if (flat) { if (start < 0) start = y; quiet++; continue; }
      if (start >= 0 && quiet >= minBand) cuts.push({ r: (start + y) / 2 / TH, why: '留白' });
      start = -1; quiet = 0;
    }
    for (y = 2; y < TH - 2; y++) {
      if (diff[y] > 24 && diff[y] >= diff[y - 1] && diff[y] >= diff[y + 1]) cuts.push({ r: y / TH, why: '突变' });
    }
    cuts.sort(function (a, b) { return a.r - b.r; });
    // 过近的切点合并；贴边的丢掉。切点太多就加大最小间距，直到不超过 24 个。
    var minGap = Math.max(0.02, 140 / h);
    var out = [];
    function pick(gap) {
      out = [];
      cuts.forEach(function (c) {
        if (c.r < gap || c.r > 1 - gap) return;
        if (out.length && c.r - out[out.length - 1].r < gap) return;
        out.push(c);
      });
    }
    pick(minGap);
    while (out.length > 18) { minGap *= 1.2; pick(minGap); }
    return { cuts: out, w: w, h: h };
  }

  function boundsOf(scan) {
    var b = [0];
    (scan && scan.cuts || []).forEach(function (c) { b.push(c.r); });
    b.push(1);
    /* 找不到明显边界就不硬切：整张先当一层，用户自己拿「加切点」下刀。 */
    return b;
  }

  /* 第 1 步不调模型：AI 切图试过，判类/合并/下刀都不准，用户宁可自己切。
     这里只做一件纯本地的事——按留白和底色突变给出候选边界当草稿，类别给默认值，
     剩下的边界、类别、合并全部由用户手动决定。 */

  /* 段落必须首尾相接、铺满整张图，否则后面的裁剪会漏内容。
     y 一律由前一段的 h 累加得到，最后一段吃掉余数，保证 0 → 1 严格连续。 */
  function normalizeSegs(list) {
    var total = 0;
    list.forEach(function (s) { total += Math.max(0.004, s.h); });
    var y = 0;
    var out = list.map(function (s, i) {
      var h = Math.round(Math.max(0.004, s.h) / total * 10000) / 10000;
      var o = {
        id: 's' + (i + 1), type: TYPE_NAME[s.type] ? s.type : 'normal',
        y: y, h: h, title: s.title || '', why: s.why || ''
      };
      y = Math.round((y + h) * 10000) / 10000;
      return o;
    });
    if (out.length) {
      var last = out[out.length - 1];
      last.h = Math.round((1 - last.y) * 10000) / 10000;
    }
    return out;
  }

  function draftFromBounds(bounds, scan) {
    var raw = [];
    for (var i = 0; i < bounds.length - 1; i++) {
      raw.push({ type: 'normal', y: bounds[i], h: bounds[i + 1] - bounds[i], why: '' });
    }
    return raw;
  }

  /* 纯本地草稿：按留白/底色突变切出候选边界，第一段默认头图、末尾很矮的一段默认风险提示，
     其余默认普通楼层。类别只是默认值，怎么切、怎么归类全由用户手动决定。 */
  function draftSegments(img) {
    var scan = null;
    try { scan = scanCuts(img); } catch (e) { scan = null; }
    var cuts = (scan && scan.cuts) || [];
    var raw = draftFromBounds(boundsOf(scan), scan);
    raw.forEach(function (s, i) {
      if (i === 0) s.type = 'hero';
      else if (i === raw.length - 1 && s.h < 0.12) s.type = 'risk';
    });
    return { segs: normalizeSegs(raw), info: { cuts: cuts.length } };
  }


  /* ================= 5) 状态与渲染 ================= */

  var STEPS = ['切分楼层', '头图复刻', '热点楼层', '普通楼层', '风险提示', '统一风格', '分析风格', '保存风格'];
  var TYPE_NAME = { hero: '头图', hot: '热点', normal: '普通', risk: '风险' };
  var TYPE_LIST = [['hero', '头图'], ['hot', '热点'], ['normal', '普通'], ['risk', '风险']];
  var STEP_MAX = 8;

  var state = null;
  var refs = null;
  var currentFit = null;
  /* 会话代数：每次 open 递增、close 作废。所有后台异步（AI 请求、轮询、定夺弹窗）
     回调回来时先查 isLive()，向导已关或已重开就静默退出，不再操作旧 DOM。 */
  var sessionSeq = 0;
  function isLive(seq) { return !!refs && (seq === undefined || seq === sessionSeq); }

  /* 一个楼层 = 一组「整层候选」。以前拆成卡片/文本/配图三块各自选，选项又多又对不上，
     现在一个候选就是完整的一层，右侧只选版本、只确认一次。 */
  /* 楼层状态：走组件复刻那套链路，html 是完整文档（<!DOCTYPE html>…），
     所以渲染、内联素材、截图都要按整份文档处理，不能再当片段拼。 */
  function floorState() {
    return {
      option: 'a', options: [],
      analysis: '', verdicts: [], decisions: {}, keyPicks: [],
      H: 0, crop: null,
      ai: null, edit: false, dirty: false,
      preAsked: false,  /* 生成前已经逐块问过用户：生成后不再自动重复问 */
      needAsk: false   /* 生成后待逐块定夺：等画布真正 ready 再弹，不能靠 setTimeout 猜 */
    };
  }

  function analysisState() {
    return {
      status: 'idle',        /* idle | running | done */
      ai: null,
      summary: '',
      rules: [],
      typeRules: [],         /* [{type, rule}]：这类组件在这套风格里长什么样 */
      comps: [],             /* 组件级视觉样板 */
      selId: null,
      draw: false,
      note: ''
    };
  }

  function freshState() {
    return {
      step: 1,
      maxStep: 1,
      src: { url: '', name: '参考长图.png', w: 1080, h: 6420 },
      segs: [],
      ai: null,
      segInfo: null,
      selId: null,
      splitMode: false,
      hero: {
        /* shot = 原图直贴（零成本，文字锁死）；layered = 原图擦字 + 文字层（文案可改） */
        mode: 'shot', kind: 'shot',
        option: 'a', options: [], prompt: '',
        palette: [], slots: [], crop: null, ai: null, edit: false, dirty: false
      },
      hot: floorState(),
      normal: floorState(),
      risk: floorState(),
      unify: null,
      analysis: analysisState(),
      bgOption: 'a',
      ok: {
        s1: false, hero: false, risk: false, unify: false,
        hot: false, normal: false, analysis: false
      },
      name: '', desc: '', category: '通用', badge: '热点直击'
    };
  }

  /* 参考长图的模拟图（data URI，纯 SVG，自包含） */
  function buildSrcSvg(segs) {
    var W = 1080, H = 6420, out = [];
    var look = {
      hero: ['#1B2B45', '#F4EFE7'],
      hot: ['#FDFAF4', '#17202E'],
      normal: ['#F7F3EC', '#17202E'],
      risk: ['#EDEAE4', '#5A5F6B']
    };
    out.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">');
    out.push('<rect width="' + W + '" height="' + H + '" fill="#F4EFE7"/>');
    segs.forEach(function (seg) {
      var y = Math.round(seg.y * H), h = Math.round(seg.h * H);
      var L = look[seg.type] || look.normal;
      out.push('<rect x="0" y="' + y + '" width="' + W + '" height="' + h + '" fill="' + L[0] + '"/>');
      var labelColor = seg.type === 'hero' ? '#B9762A' : '#A9A296';
      out.push('<text x="48" y="' + (y + 44) + '" font-family="Microsoft YaHei, sans-serif" font-size="22" fill="' + labelColor + '" letter-spacing="6">' + TYPE_NAME[seg.type] + '</text>');
      if (seg.type === 'hero') {
        out.push('<rect x="48" y="' + (y + 110) + '" width="70" height="7" fill="#B9762A"/>');
        out.push('<rect x="48" y="' + (y + 160) + '" width="620" height="56" fill="#F4EFE7" opacity=".92"/>');
        out.push('<rect x="48" y="' + (y + 236) + '" width="430" height="56" fill="#F4EFE7" opacity=".92"/>');
        out.push('<rect x="48" y="' + (y + 330) + '" width="520" height="18" fill="#F4EFE7" opacity=".5"/>');
        out.push('<rect x="48" y="' + (y + 366) + '" width="400" height="18" fill="#F4EFE7" opacity=".5"/>');
      } else if (seg.type === 'risk') {
        out.push('<rect x="48" y="' + (y + 92) + '" width="900" height="14" fill="#C9C4B8"/>');
        out.push('<rect x="48" y="' + (y + 122) + '" width="820" height="14" fill="#C9C4B8"/>');
        out.push('<rect x="48" y="' + (y + 152) + '" width="700" height="14" fill="#C9C4B8"/>');
      } else {
        var top = y + 96;
        out.push('<rect x="48" y="' + top + '" width="984" height="' + Math.max(60, h - 150) + '" rx="14" fill="#FFFFFF"/>');
        out.push('<rect x="88" y="' + (top + 34) + '" width="120" height="24" rx="12" fill="#EFE9DF"/>');
        out.push('<rect x="88" y="' + (top + 82) + '" width="620" height="24" fill="#2B3444"/>');
        out.push('<rect x="88" y="' + (top + 126) + '" width="820" height="13" fill="#C7C2B6"/>');
        out.push('<rect x="88" y="' + (top + 154) + '" width="780" height="13" fill="#C7C2B6"/>');
        out.push('<rect x="88" y="' + (top + 182) + '" width="560" height="13" fill="#C7C2B6"/>');
      }
    });
    out.push('</svg>');
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(out.join(''));
  }

  function docOf(parts, bgCss) {
    return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
      '<style>html,body{margin:0;padding:0;background:#fff}</style></head><body>' +
      '<div style="width:1080px;' + (bgCss || '') + '">' + parts.join('') + '</div></body></html>';
  }

  function mountFrame(stage, html, totalH, fitWidth) {
    stage.innerHTML = '';
    var f = el('iframe', 'sr-frame');
    f.setAttribute('sandbox', 'allow-same-origin');
    f.style.height = totalH + 'px';
    stage.appendChild(f);
    f.srcdoc = html;
    function fit() {
      var box = stage.parentNode;
      var w = (box && box.clientWidth) || 600;
      var cap = fitWidth ? 1e9 : 372;
      var s = Math.max(0.05, Math.min(1, w / 1080, cap / totalH));
      f.style.transform = 'scale(' + s + ')';
      stage.style.width = Math.round(1080 * s) + 'px';
      stage.style.height = Math.round(totalH * s) + 'px';
    }
    currentFit = fit;
    fit();
    setTimeout(fit, 50);
  }

  function cropOf(seg, width) {
    var W = width || 420;
    var fullH = Math.round(W * state.src.h / state.src.w);
    var c = el('div', 'sr-crop');
    c.style.width = W + 'px';
    c.style.height = Math.round(fullH * seg.h) + 'px';
    c.style.backgroundImage = 'url(' + state.src.url + ')';
    c.style.backgroundSize = W + 'px ' + fullH + 'px';
    c.style.backgroundPosition = '0 ' + (-Math.round(fullH * seg.y)) + 'px';
    return c;
  }

  function firstSeg(type) {
    var hit = null;
    state.segs.forEach(function (s) { if (!hit && s.type === type) hit = s; });
    return hit || state.segs[0] || { y: 0, h: 0.2, type: type };
  }

  /* 原图在左、复刻结果在右并排：对着看才知道像不像。
     以前把原图缩略图放在上面、成品放在下面，屏幕大半被原图占掉，成品反而要往下翻。 */
  function compareRow(origNode, stageNode, origCap, resCap) {
    var row = el('div', 'sr-compare');
    var a = el('div', 'sr-cmp-a');
    a.appendChild(el('div', 'sr-cap', origCap));
    a.appendChild(origNode);
    var b = el('div', 'sr-cmp-b');
    b.appendChild(el('div', 'sr-cap', resCap));
    b.appendChild(stageNode);
    row.appendChild(a);
    row.appendChild(b);
    return row;
  }

  function section(title) {
    var s = el('div', 'sr-sec');
    s.appendChild(el('div', 'sr-sec-h', title));
    return s;
  }

  function radioGroup(group, options, selected, onPick) {
    var box = el('div', 'sr-opts');
    options.forEach(function (o) {
      var row = el('label', 'sr-opt' + (o.id === selected ? ' on' : ''));
      var input = document.createElement('input');
      input.type = 'radio';
      input.name = group;
      input.checked = o.id === selected;
      input.addEventListener('change', function () { onPick(o.id); });
      var txt = el('div', 'sr-opt-txt');
      txt.appendChild(el('b', null, o.label));
      txt.appendChild(el('span', null, o.desc));
      row.appendChild(input);
      row.appendChild(txt);
      box.appendChild(row);
    });
    return box;
  }

  function checkRow(label, checked, onToggle) {
    var row = el('label', 'sr-check');
    var input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!checked;
    input.addEventListener('change', function () { onToggle(input.checked); });
    row.appendChild(input);
    row.appendChild(el('span', null, label));
    return row;
  }

  function loadBusy(fn) {
    var o = el('div', 'sr-busy', '识别中…');
    refs.modal.appendChild(o);
    setTimeout(function () {
      try { fn(); } finally { if (o.parentNode) o.parentNode.removeChild(o); }
    }, 480);
  }

  /* 真模型要等几秒到几十秒，用可更新的遮罩把进度说清楚。 */
  function busyStart(msg) {
    var o = el('div', 'sr-busy', msg || '处理中…');
    refs.modal.appendChild(o);
    return {
      set: function (m) { o.textContent = m; },
      done: function () { if (o.parentNode) o.parentNode.removeChild(o); }
    };
  }

  /* 会花钱的步骤用这个：带进度文案 + 取消按钮，取消走同一个 AbortSignal。 */
  var activeAc = null;
  var activeBusy = null;
  var activeAskClose = null;

  function busyRun(msg, withCancel) {
    var o = el('div', 'sr-busy sr-busy2');
    var t = el('div', 'sr-busy-t', msg || '处理中…');
    o.appendChild(t);
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    if (withCancel && ac) {
      var btn = el('button', 'sr-busy-x', '取消');
      btn.type = 'button';
      btn.addEventListener('click', function () {
        btn.disabled = true;
        btn.textContent = '正在取消…';
        try { ac.abort(); } catch (e) {}
      });
      o.appendChild(btn);
      /* 第二个按钮：直接退出整个复刻向导，回平台干别的事。
         和「取消」的区别：取消只中断这一次的 AI 任务、留在向导里；退出是关掉全屏。 */
      var quit = el('button', 'sr-busy-x sr-busy-quit', '退出复刻');
      quit.type = 'button';
      quit.addEventListener('click', function () {
        try { ac.abort(); } catch (e) {}
        close();
      });
      o.appendChild(quit);
    }
    refs.modal.appendChild(o);
    activeAc = ac;
    activeBusy = o;
    return {
      ac: ac,
      set: function (m) { t.textContent = m; },
      done: function () {
        if (o.parentNode) o.parentNode.removeChild(o);
        if (activeAc === ac) activeAc = null;
        if (activeBusy === o) activeBusy = null;
      }
    };
  }

  function isAbort(e) {
    var m = String((e && e.message) || e || '');
    return !!(e && (e.name === 'AbortError')) || /abort|取消|aborted/i.test(m);
  }

  /* AI 有没有真的参与，如实写在右栏顶部。 */
  function aiBar(ai, what) {
    var n = el('div', 'sr-ai');
    if (!ai) {
      n.className = 'sr-ai off';
      n.textContent = stubOn()
        ? ('桩模式：' + what + '用的是示例样板（地址带 ?stub=1）')
        : (what + '还没跑真模型');
      return n;
    }
    if (ai.byDesign) {
      /* 这一步本来就不该调模型（比如头图直接用原图），别写成"AI 没参与"吓人 */
      n.className = 'sr-ai on';
      n.textContent = (ai.note || '这一步不需要 AI') + (ai.ms ? (' · ' + (Math.round(ai.ms / 100) / 10) + ' 秒') : '');
      return n;
    }
    if (ai.used) {
      var bits = ['AI 已参与', ai.model || '', ((Math.round((ai.ms || 0) / 100) / 10) + ' 秒')];
      if (ai.note) bits.push(ai.note);
      if (ai.bad) bits.push('有 ' + ai.bad + ' 项不合法已回落');
      n.className = ai.reason ? 'sr-ai warn' : 'sr-ai on';
      n.textContent = bits.filter(Boolean).join(' · ') + (ai.reason ? (' · ' + ai.reason) : '');
    } else {
      n.className = 'sr-ai warn';
      n.textContent = 'AI 没参与（' + (ai.reason || '未知原因') + '）· 当前是示例样板';
    }
    return n;
  }

  /* ================= 6) 七步 ================= */

  /* 切分时没标成某一类的楼层，就不该出现那一步：没标头图就没有「头图复刻」这一步。 */
  function hasSeg(type) {
    return (state.segs || []).some(function (s) { return s.type === type; });
  }

  function stepOn(n) {
    if (n === 2) return hasSeg('hero');
    if (n === 3) return hasSeg('hot');
    if (n === 4) return hasSeg('normal');
    if (n === 5) return hasSeg('risk');
    return true;
  }

  function activeSteps() {
    var out = [];
    for (var i = 1; i <= STEP_MAX; i++) if (stepOn(i)) out.push(i);
    return out;
  }

  /* 沿方向找下一步/上一步（跳过没开的步骤）；到头就返回 null。 */
  function stepInDir(from, dir) {
    var list = activeSteps(), best = null;
    list.forEach(function (s) {
      if (dir > 0 ? s > from : s < from) {
        if (best === null || (dir > 0 ? s < best : s > best)) best = s;
      }
    });
    return best;
  }

  function go(n) {
    if (n < 1 || n > STEP_MAX) return;
    if (!stepOn(n)) {
      var f = stepInDir(n, 1) || stepInDir(n, -1);
      if (f === null) return;
      n = f;
    }
    state.step = n;
    state.maxStep = Math.max(state.maxStep, n);
    render();
  }

  function canNext() {
    var ok = state.ok;
    if (state.step === 1) return ok.s1 && state.segs.length > 0;
    if (state.step === 2) return ok.hero;
    if (state.step === 3 || state.step === 4) {
      var k = state.step === 3 ? 'hot' : 'normal';
      var opts = state[k] && state[k].options;
      return !!(opts && opts.length) && !!ok[k];
    }
    if (state.step === 5) return ok.risk && !!(state.risk && state.risk.options && state.risk.options.length);
    if (state.step === 6) return ok.unify;
    if (state.step === 7) return !!ok.analysis && keptComps().length > 0;
    return true;
  }

  /* 每次 render 都会把左右两栏整个重建，长图框、候选列表这些滚动容器因此回到顶部，
     改一刀切分就得从头翻。渲染前记下滚动位置，渲染后原样放回去（只在同一步内保留，换步归零）。 */
  var SCROLL_SELS = ['.sr-longbox', '.sr-seglist', '.sr-stage', '.sr-pane-r', '.sl-modal-body'];
  var renderedStep = 0;

  function saveScroll() {
    var memo = {};
    SCROLL_SELS.forEach(function (sel) {
      var list = document.querySelectorAll(sel);
      memo[sel] = Array.prototype.map.call(list, function (n) { return n.scrollTop; });
    });
    return memo;
  }

  function restoreScroll(memo) {
    if (!memo) return;
    var again = function () {
      Object.keys(memo).forEach(function (sel) {
        var list = document.querySelectorAll(sel);
        memo[sel].forEach(function (v, i) {
          if (list[i] && v) list[i].scrollTop = v;
        });
      });
    };
    again();
    /* 长图/预览里的图可能还没解码完，高度为 0 时 scrollTop 会被夹回 0，等图好了再放一次 */
    setTimeout(again, 60);
    setTimeout(again, 240);
    Array.prototype.forEach.call(document.querySelectorAll('.sr-longbox img, .sr-stage img'), function (im) {
      if (!im.complete) im.addEventListener('load', again, { once: true });
    });
  }

  function render() {
    /* 手动框选中途重画：先把挂在 window 上的鼠标监听收掉，否则会操作已经不在页面上的节点 */
    try { if (drawCleanup) drawCleanup(); } catch (e) {}
    /* 切分改动后当前步可能已经不该存在（比如把唯一的头图层改成了普通）：退到最近的一步 */
    if (!stepOn(state.step)) {
      var back = stepInDir(state.step, -1) || stepInDir(state.step, 1) || 1;
      state.step = back;
    }
    var memo = renderedStep === state.step ? saveScroll() : null;
    refs.left.innerHTML = '';
    refs.right.innerHTML = '';
    renderSteps();
    var fn = [renderStep1, renderStep2, renderStep3, renderStep4, renderStep5, renderStep6, renderStep7, renderStep8][state.step - 1];
    /* 某一步渲染抛错时以前会静默留下一片空白（右栏什么都没有、按钮也不出来），
       现在把错误摆到明面上：左栏写清楚哪一步坏了、错在哪，右栏至少还能看提示。 */
    try {
      fn();
    } catch (e) {
      if (window.console && console.error) console.error('[风格复刻] 第 ' + state.step + ' 步渲染失败', e);
      refs.left.appendChild(el('p', 'sr-hint', '这一步渲染出错了：' + (e && e.message ? e.message : e)));
      refs.right.appendChild(el('p', 'sr-hint', '右栏没画出来，说明这一步渲染时抛错了。把浏览器控制台（F12）里以 [风格复刻] 开头的那条报错发我。'));
    }
    renderFoot();
    renderedStep = state.step;
    restoreScroll(memo);
    autoRunStep();
  }

  /* 进入第 2 / 6 步才开始花真模型的钱（打开弹窗只铺示例骨架）。
     延迟一拍避免在 render 里重入；同一时刻只跑一个，失败过的不自动重试。 */
  function autoRunStep() {
    if (stubOn()) return;
    var step = state.step;
    if (step === 2 && !state.hero.ai && !heroBusy) {
      setTimeout(function () { if (state.step === 2 && !state.hero.ai && !heroBusy) refreshHero(false); }, 80);
    }
    if (step === 6 && (!state.unify || !state.unify.ai) && !unifyBusy) {
      setTimeout(function () {
        if (state.step === 6 && (!state.unify || !state.unify.ai) && !unifyBusy) refreshUnify();
      }, 80);
    }
    /* 第 7 步：进这一步时如果还没分析过，就自动跑一次（可取消、失败不自动重试） */
    if (step === 7 && state.src && state.src.uploaded && state.analysis && state.analysis.status === 'idle' && !analysisBusy) {
      setTimeout(function () {
        if (state.step === 7 && state.analysis.status === 'idle' && !analysisBusy) runAnalysis();
      }, 140);
    }
    /* 第 3 / 4 / 5 步：进这一步时如果还没有 AI 结果，就自动跑一次（可取消） */
    var k = step === 3 ? 'hot' : step === 4 ? 'normal' : (step === 5 ? 'risk' : null);
    if (k && !floorBusy && state.src && state.src.uploaded) {
      var empty = k === 'risk' ? !state.risk.options.length : !state[k].options.length;
      if (empty) {
        setTimeout(function () {
          if (state.step !== step || floorBusy) return;
          var still = k === 'risk' ? !state.risk.options.length : !state[k].options.length;
          if (!still) return;
          runFloorJob(k === 'risk' ? '正在复刻风险提示…' : ('正在复刻' + (k === 'hot' ? '热点楼层' : '普通楼层') + '…'),
            function (o) { return blockAll(k, o); },
            function (res) { applyBlock(k, res, false); });
        }, 120);
      }
    }
  }

  function renderSteps() {
    refs.steps.innerHTML = '';
    var list = activeSteps();
    list.forEach(function (n, idx) {
      var cls = 'sr-step' + (n === state.step ? ' on' : '') + (n < state.step ? ' done' : '');
      var b = el('button', cls);
      b.type = 'button';
      b.appendChild(el('i', null, String(idx + 1)));
      b.appendChild(el('span', null, STEPS[n - 1]));
      if (n < state.step) {
        b.addEventListener('click', function () { go(n); });
      }
      refs.steps.appendChild(b);
    });
  }

  function renderFoot() {
    var prevStep = stepInDir(state.step, -1);
    var nextStep = stepInDir(state.step, 1);
    refs.prev.disabled = prevStep === null;
    refs.next.textContent = nextStep === null ? '保存风格' : '下一步';
    refs.next.disabled = !canNext();
    refs.prev.onclick = function () { if (prevStep !== null) go(prevStep); };
    refs.next.onclick = function () {
      if (nextStep === null) { doSave(); return; }
      go(nextStep);
    };
  }

  /* --- 第 1 步：切分楼层 --- */
  /* 参考长图上传：选了本地图就用它当切分底图；没选时下面显示占位示意图。
     这一步不调模型：只按留白给一份草稿，剩下的全靠手动。 */
  function runSegment(img) {
    var res;
    try {
      res = draftSegments(img);
    } catch (e) {
      toast('预切失败：' + e.message);
      return;
    }
    state.segs = res.segs || [];
    state.segInfo = res.info || null;
    state.ok.s1 = false;
    state.splitMode = false;
    state.selId = null;
    render();
    if (state.segs.length <= 1) {
      toast('没找到明显的留白边界，整张先当一层：点「✂ 加切点」在长图上点一下就能切');
    } else {
      toast('按留白预切出 ' + state.segs.length + ' 段（本地计算，没调模型），边界和类别都可以再改');
    }
  }

  /* 换了一张参考长图：之前的所有结论都作废（切分、头图、楼层、风险提示、统一风格）。
     抽成函数是为了能离线测：上传后各步的状态形状必须和渲染代码对得上，
     否则 renderBlockStep 读 st.options 会抛错、右栏整片空白。 */
  function resetForNewImage() {
    state.segs = [];
    state.ai = null;
    state.segInfo = null;
    state.selId = null;
    state.splitMode = false;
    state.ok = freshState().ok;
    state.hero = freshState().hero;
    ['hot', 'normal', 'risk'].forEach(function (k) { state[k] = floorState(); });
    state.unify = MOCK.unify();
    state.unify.ai = null;
    state.analysis = analysisState();
    state.bgOption = 'a';
    state.maxStep = 1;
    state.step = 1;
  }

  function useLocalImage(f) {
    if (!f || !/^image\//.test(f.type || '')) { toast('请选择图片文件'); return; }
    var url = URL.createObjectURL(f);
    var probe = new Image();
    probe.onload = function () {
      state.src = {
        url: url, name: f.name || '参考长图.png',
        w: probe.naturalWidth || 1080, h: probe.naturalHeight || 6420,
        uploaded: true
      };
      resetForNewImage();
      render();
      runSegment(probe);
    };
    probe.onerror = function () { toast('这张图读不出来，换一张试试'); };
    probe.src = url;
  }

  /* 手动改过之后重新串一遍 y，保证段落首尾相接、铺满 0→1。 */
  function rechain() {
    var y = 0;
    state.segs.forEach(function (s) {
      s.y = Math.round(y * 10000) / 10000;
      s.h = Math.round(Math.max(0.004, s.h) * 10000) / 10000;
      y = s.y + s.h;
    });
    if (state.segs.length) {
      var last = state.segs[state.segs.length - 1];
      last.h = Math.round((1 - last.y) * 10000) / 10000;
    }
  }

  /* 在长图的某个位置插一条边界，把所在楼层一分为二。 */
  function splitAt(ratio) {
    if (!(ratio > 0.004 && ratio < 0.996)) return;
    var hit = null;
    state.segs.forEach(function (s) { if (!hit && ratio >= s.y && ratio < s.y + s.h) hit = s; });
    if (!hit) return;
    if (ratio - hit.y < 0.006 || hit.y + hit.h - ratio < 0.006) { toast('离现有边界太近了'); return; }
    var oldH = hit.h;
    hit.h = ratio - hit.y;
    state.segs.splice(state.segs.indexOf(hit) + 1, 0, {
      id: 'n' + Date.now(), type: hit.type, y: ratio, h: oldH - hit.h, title: '', why: '手动'
    });
    rechain();
    state.ok.s1 = false;
    render();
  }

  function mergeSeg(i) {
    if (i <= 0 || i >= state.segs.length) return;
    var prev = state.segs[i - 1], cur = state.segs[i];
    prev.h = prev.h + cur.h;
    state.segs.splice(i, 1);
    rechain();
    state.ok.s1 = false;
    render();
  }

  /* 拖动边界：相邻两段此消彼长，保证整张图始终被铺满。 */
  function bindHandle(hd, wrap, seg, next, paint) {
    hd.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var minH = 0.004;
      var top = seg.y, bottom = seg.y + seg.h + next.h;
      var moved = false;
      try { hd.setPointerCapture(e.pointerId); } catch (err) {}
      function onMove(ev) {
        var r = wrap.getBoundingClientRect();
        if (!r.height) return;
        var cut = Math.max(top + minH, Math.min(bottom - minH, (ev.clientY - r.top) / r.height));
        seg.h = cut - top;
        next.y = cut;
        next.h = bottom - cut;
        moved = true;
        paint();
      }
      function onUp() {
        hd.removeEventListener('pointermove', onMove);
        hd.removeEventListener('pointerup', onUp);
        hd.removeEventListener('pointercancel', onUp);
        if (moved) { rechain(); state.ok.s1 = false; render(); }
      }
      hd.addEventListener('pointermove', onMove);
      hd.addEventListener('pointerup', onUp);
      hd.addEventListener('pointercancel', onUp);
    });
  }

  function aiLine() {
    if (!state.src.uploaded) return { cls: 'off', text: '还没选图 · 下面是占位示意图，切分结果与你的图无关' };
    if (!state.segs.length) return { cls: 'off', text: '还没切分：先选一张参考长图' };
    if (state.segs.length === 1) {
      return { cls: 'warn', text: '没找到明显的留白边界，整张先当一层 · 点「✂ 加切点」在长图上点一下就能切' };
    }
    return {
      cls: 'on',
      text: '按留白预切 ' + state.segs.length + ' 段（本地计算，没调模型）'
        + ((state.segInfo && state.segInfo.cuts) ? ' · 找到 ' + state.segInfo.cuts + ' 处留白' : '')
        + ' · 类别只是默认值，请自己核对'
    };
  }

  function uploadRow() {
    var row = el('div', 'sr-up');
    var lab = el('label', 'sr-btn sr-btn-up', '选择参考长图');
    var file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.className = 'sr-up-file';
    lab.appendChild(file);
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (f) useLocalImage(f);
    });
    row.appendChild(lab);
    row.appendChild(el('span', 'sr-up-meta', state.src.uploaded
      ? (state.src.name + ' · ' + state.src.w + '×' + state.src.h)
      : '还没选图，下面是占位示意图；选图后先按留白预切一刀，剩下的你自己切'));
    row.addEventListener('dragover', function (e) { e.preventDefault(); row.classList.add('is-drag'); });
    row.addEventListener('dragleave', function () { row.classList.remove('is-drag'); });
    row.addEventListener('drop', function (e) {
      e.preventDefault();
      row.classList.remove('is-drag');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) useLocalImage(f);
    });
    return row;
  }

  function renderStep1() {
    var left = el('div', 'sr-col-l');
    left.appendChild(uploadRow());
    var wrap = el('div', 'sr-long' + (state.splitMode ? ' is-split' : ''));
    var img = el('img', 'sr-long-img');
    img.src = state.src.url;
    wrap.appendChild(img);

    var boxEls = {}, handleEls = {};
    state.segs.forEach(function (seg, i) {
      var b = el('div', 'sr-seg' + (seg.id === state.selId ? ' is-sel' : ''));
      b.style.top = (seg.y * 100) + '%';
      b.style.height = (seg.h * 100) + '%';
      b.setAttribute('data-type', seg.type);
      b.appendChild(el('em', 'sr-seg-tag', TYPE_NAME[seg.type] + ' ' + (i + 1)));
      b.addEventListener('click', function (e) {
        if (state.splitMode) return;
        e.stopPropagation();
        state.selId = seg.id;
        render();
      });
      wrap.appendChild(b);
      boxEls[seg.id] = b;
    });
    state.segs.forEach(function (seg, i) {
      if (i === state.segs.length - 1) return;
      var next = state.segs[i + 1];
      var hd = el('div', 'sr-handle');
      hd.style.top = ((seg.y + seg.h) * 100) + '%';
      hd.title = '上下拖动改这条边界';
      hd.appendChild(el('i'));
      wrap.appendChild(hd);
      handleEls[seg.id] = hd;
      bindHandle(hd, wrap, seg, next, function () {
        [seg, next].forEach(function (s) {
          var e2 = boxEls[s.id];
          if (!e2) return;
          e2.style.top = (s.y * 100) + '%';
          e2.style.height = (s.h * 100) + '%';
        });
        var h2 = handleEls[seg.id];
        if (h2) h2.style.top = ((seg.y + seg.h) * 100) + '%';
      });
    });
    if (state.splitMode) {
      wrap.addEventListener('click', function (e) {
        if (e.target && e.target.closest && e.target.closest('.sr-handle')) return;
        var r = wrap.getBoundingClientRect();
        if (!r.height) return;
        splitAt((e.clientY - r.top) / r.height);
      });
    }

    var box = el('div', 'sr-longbox');
    box.appendChild(wrap);
    left.appendChild(box);

    /* 手动切图是第一等公民：选中哪一层，下面就直接给这一层能做的操作 */
    var selIdx = -1;
    state.segs.forEach(function (s, i) { if (s.id === state.selId) selIdx = i; });
    var bar = el('div', 'sr-segbar');
    if (selIdx < 0) {
      bar.appendChild(el('span', 'sr-segbar-t', '点长图上的任意一层，这里会出现这一层的操作（改类别 / 切一刀 / 合并）'));
    } else {
      var cur = state.segs[selIdx];
      bar.appendChild(el('span', 'sr-segbar-t', '第 ' + (selIdx + 1) + ' 层'));
      TYPE_LIST.forEach(function (t) {
        var tb = el('button', 'sr-chip' + (t[0] === cur.type ? ' on' : ''), t[1]);
        tb.type = 'button';
        tb.addEventListener('click', function () {
          cur.type = t[0];
          state.ok.s1 = false;
          render();
        });
        bar.appendChild(tb);
      });
      var cutMid = el('button', 'sr-chip', '从中间切开');
      cutMid.type = 'button';
      cutMid.addEventListener('click', function () { splitAt(cur.y + cur.h / 2); });
      bar.appendChild(cutMid);
      var upBtn = el('button', 'sr-chip', '并入上一段');
      upBtn.type = 'button';
      upBtn.disabled = selIdx === 0;
      upBtn.addEventListener('click', function () { mergeSeg(selIdx); });
      bar.appendChild(upBtn);
      var downBtn = el('button', 'sr-chip', '并入下一段');
      downBtn.type = 'button';
      downBtn.disabled = selIdx === state.segs.length - 1;
      downBtn.addEventListener('click', function () { mergeSeg(selIdx + 1); });
      bar.appendChild(downBtn);
    }
    left.appendChild(bar);

    left.appendChild(el('p', 'sr-hint', state.splitMode
      ? '已开启加切点：在长图上点一下，就在那个位置多切一刀。再点一次按钮退出。'
      : '两条虚线之间的横条可以上下拖动改边界；点一层可选中它，类别、切分、合并都在上面这一排。'));
    refs.left.appendChild(left);

    var right = el('div', 'sr-col-r');
    var info = aiLine();
    right.appendChild(el('div', 'sr-ai ' + info.cls, info.text));

    var head = section('切分结果 · 共 ' + state.segs.length + ' 个楼层');
    var list = el('div', 'sr-seglist');
    state.segs.forEach(function (seg, i) {
      var row = el('div', 'sr-segrow' + (seg.id === state.selId ? ' is-sel' : ''));
      if (seg.title) row.title = seg.title;
      row.addEventListener('click', function (e) {
        /* 点在下拉框或按钮上时不要重绘，否则控件会被重建、点不开 */
        if (e.target && e.target.closest && e.target.closest('select,button')) return;
        state.selId = seg.id;
        render();
      });
      row.appendChild(el('i', 'sr-idx', String(i + 1)));
      var sel = document.createElement('select');
      sel.setAttribute('data-segtype', seg.id);
      TYPE_LIST.forEach(function (t) {
        var o = document.createElement('option');
        o.value = t[0];
        o.textContent = t[1];
        if (t[0] === seg.type) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        seg.type = sel.value;
        state.ok.s1 = false;
        render();
      });
      var selWrap = el('div', 'sr-segsel');
      selWrap.appendChild(sel);
      row.appendChild(selWrap);
      row.appendChild(el('span', 'sr-pct', Math.round(seg.h * 100) + '%'));
      var mg = el('button', 'sr-merge', '并');
      mg.type = 'button';
      mg.disabled = i === 0;
      mg.title = i === 0 ? '第一段没有上一段可并' : '并入上一段（两段合成一个楼层）';
      mg.addEventListener('click', function () { mergeSeg(i); });
      row.appendChild(mg);
      list.appendChild(row);
    });
    head.appendChild(list);

    var btnRow = el('div', 'sr-btnrow');
    var reBtn = el('button', 'sr-btn', '按留白重切');
    reBtn.type = 'button';
    reBtn.disabled = !state.src.uploaded;
    reBtn.title = state.src.uploaded ? '重新按留白/底色突变预切一遍（本地计算，不调模型）' : '先选一张参考长图';
    reBtn.addEventListener('click', function () {
      if (!state.src.uploaded) { toast('先选一张参考长图'); return; }
      var probe = new Image();
      probe.onload = function () { runSegment(probe); };
      probe.onerror = function () { toast('这张图读不出来了，重新选一次'); };
      probe.src = state.src.url;
    });
    btnRow.appendChild(reBtn);
    var cutBtn = el('button', 'sr-btn' + (state.splitMode ? ' is-on' : ''), state.splitMode ? '退出加切点' : '✂ 加切点');
    cutBtn.type = 'button';
    cutBtn.disabled = !state.segs.length;
    cutBtn.addEventListener('click', function () {
      state.splitMode = !state.splitMode;
      render();
    });
    btnRow.appendChild(cutBtn);
    head.appendChild(btnRow);

    /* 想完全自己从零切：把预切的草稿全并掉，整张当一层，再一刀一刀加 */
    var oneBtn = el('button', 'sr-btn', '全部并成一段（从零手动切）');
    oneBtn.type = 'button';
    oneBtn.disabled = state.segs.length <= 1;
    oneBtn.addEventListener('click', function () {
      state.segs = normalizeSegs([{ type: 'hero', y: 0, h: 1, title: '', why: '手动' }]);
      state.segInfo = null;
      state.ok.s1 = false;
      state.selId = state.segs[0].id;
      render();
      toast('已并成一段：点「✂ 加切点」在长图上点一下切一刀');
    });
    head.appendChild(oneBtn);
    head.appendChild(checkRow('我确认楼层切分（类别 / 边界）', state.ok.s1, function (v) {
      state.ok.s1 = v; renderFoot();
    }));
    right.appendChild(head);
    refs.right.appendChild(right);
  }

  /* --- 第 2 步：头图 --- */
  var heroCtl = null;
  var heroSeq = 0;
  var heroBusy = false;

  function killHeroCtl() {
    heroSeq += 1;
    if (heroCtl) { try { heroCtl.destroy(); } catch (e) {} heroCtl = null; }
  }

  /* 预览用可编辑画布（FreeReplica）：先把 data-asset 内联成真实图片再挂载。 */
  function mountHeroPreview(stage, opt) {
    var seq = ++heroSeq;
    stage.innerHTML = '';
    stage.appendChild(el('p', 'sr-hint', '正在装配可编辑预览…'));
    inlineAssets(opt && opt.html).then(function (html) {
      if (seq !== heroSeq) return;
      stage.innerHTML = '';
      if (!window.FreeReplica || typeof window.FreeReplica.mount !== 'function') {
        mountFrame(stage, html, (opt && opt.h) || 620);
        return;
      }
      var ctl = window.FreeReplica.mount(stage, html, { width: 1080 });
      heroCtl = ctl;
      /* 记下"用户真的改过"，切回「看效果」再确认也不会丢改动 */
      try { ctl.on('change', function () { state.hero.dirty = true; }); } catch (e2) {}
      ctl.ready.then(function () {
        if (seq !== heroSeq) { try { ctl.destroy(); } catch (e) {} return; }
        ctl.fit();
        if (state.hero.edit) ctl.setEditing(true);
      });
    }).catch(function (e) {
      if (seq !== heroSeq) return;
      stage.innerHTML = '';
      mountFrame(stage, (opt && opt.html) || '', (opt && opt.h) || 620);
      toast('预览装配失败：' + e.message);
    });
  }

  /* 确认时把画布上改过的内容烘焙回来，再反内联成 data-asset 占位。 */
  function commitHeroEdit() {
    if (!heroCtl || (!state.hero.edit && !state.hero.dirty)) return;
    var opt = pick(state.hero.options, state.hero.option);
    if (!opt) return;
    var baked = null;
    try { baked = heroCtl.toHtml(); } catch (e) { baked = null; }
    /* toHtml 返回的是 {w,h,html}，不是字符串：以前直接把对象丢进 outlineAssets，
       String(对象) 会变成 "[object Object]"，确认一次就把样板写坏。 */
    if (!baked || !baked.html) return;
    var stored = outlineAssets(baked.html);
    if (stored.length > 55000) {
      /* 超单串上限就会整份被服务端丢弃，宁可不写 */
      toast('改后的样板太大，已保留原样板');
      if (state.hero.ai) state.hero.ai.reason = '改后的样板超出存储上限，保留原样板';
      return;
    }
    opt.html = stored;
    opt.h = baked.h || heroCtl.H || opt.h;
  }

  function refreshHero(more) {
    if (heroBusy) return;
    var layered = (state.hero.mode === 'layered') && !stubOn();
    heroBusy = true;
    var job = busyRun(more ? '正在补候选…' : (layered ? '正在找文字框并原位擦字…' : '正在裁出头图…'), true);
    var fn = more ? callHeroMore : function (o) { return callModel('hero', o); };
    fn({ onStep: function (m) { job.set(m); }, ac: job.ac }).then(function (res) {
      job.done();
      heroBusy = false;
      if (more) {
        var add = res.options || [];
        state.hero.options = (state.hero.options || []).concat(add);
        if (add[0]) state.hero.option = add[0].id;
        state.hero.ai = res.ai || state.hero.ai;
      } else {
        state.hero.prompt = res.prompt || state.hero.prompt;
        state.hero.palette = res.palette || [];
        state.hero.slots = res.slots || [];
        state.hero.fontSpec = res.fontSpec || null;
        state.hero.options = res.options || [];
        state.hero.option = (res.options && res.options[0] && res.options[0].id) || 'a';
        state.hero.ai = res.ai || null;
        state.hero.kind = (res.options && res.options[0] && res.options[0].kind) || state.hero.mode;
      }
      state.ok.hero = false;
      state.hero.dirty = false;
      render();
      if (res.ai && res.ai.reason) toast(res.ai.reason);
    }).catch(function (e) {
      job.done();
      heroBusy = false;
      var cancelled = isAbort(e);
      /* 只有桩模式才塞示例样板；真模式失败就留空，别拿假样板骗人 */
      if (!more && !(state.hero.options || []).length && stubOn()) {
        var m = MOCK.hero();
        state.hero.options = m.options;
        state.hero.option = m.options[0].id;
      }
      state.hero.ai = { used: false, reason: cancelled ? '你点了取消' : String((e && e.message) || e) };
      state.ok.hero = false;
      render();
      toast(cancelled ? '已取消' : ('头图没生成出来：' + ((e && e.message) || e)));
    });
  }

  /* 原图直贴是免费的，进第 2 步就自动跑一次，不用等用户点 */
  function autoHeroShot() {
    if (heroBusy || stubOn()) return;
    if (state.hero.mode !== 'shot') return;
    if ((state.hero.options || []).length) return;
    if (!state.src || !state.src.uploaded) return;
    refreshHero(false);
  }

  function renderStep2() {
    killHeroCtl();
    /* 桩模式先塞示例样板，保证不花钱也能把七步走完 */
    if (stubOn() && !(state.hero.options || []).length) {
      var mk = MOCK.hero();
      state.hero.options = mk.options || [];
      state.hero.option = (state.hero.options[0] && state.hero.options[0].id) || 'a';
      state.hero.prompt = mk.prompt || '';
      state.hero.ai = { used: false, byDesign: true, model: '', ms: 0, note: '桩模式示例样板（地址带 ?stub=1）' };
    }
    var layered = state.hero.mode === 'layered';
    var left = el('div', 'sr-col-l');
    var heroStage = el('div', 'sr-stage');
    left.appendChild(compareRow(cropOf(firstSeg('hero'), 300), heroStage,
      '原图·头图段',
      layered ? '净底图（原图原位擦字）+ 可编辑文字层' : '头图成品（原图裁下来的，图上文字是位图）'));
    refs.left.appendChild(left);

    var opt = pick(state.hero.options, state.hero.option);
    if (opt) mountHeroPreview(heroStage, opt);
    else heroStage.appendChild(el('p', 'sr-hint', '还没生成。右栏选形态，再点下面的按钮。'));

    var right = el('div', 'sr-col-r');
    right.appendChild(aiBar(state.hero.ai, '头图'));

    var sMode = section('头图形态');
    sMode.appendChild(radioGroup('sr-hmode', [
      { id: 'shot', label: '用原图', desc: '把头图段裁下来直接用：秒出、不调模型；图上的文字改不了，套到别的产品上还是旧文案' },
      { id: 'layered', label: '原图 + 文字层', desc: '把原图上的文字原位擦掉、重写成可编辑文字：插画一个像素都不重画，文案能改，约 20 秒' }
    ], state.hero.mode, function (id) {
      if (id === state.hero.mode) return;
      state.hero.mode = id;
      state.hero.kind = id;
      state.hero.options = [];
      state.hero.option = 'a';
      state.hero.ai = null;
      state.hero.dirty = false;
      state.ok.hero = false;
      render();
    }));
    right.appendChild(sMode);

    if (layered && (state.hero.palette || []).length) {
      var s1 = section('从原图取到的颜色');
      var sw = el('div', 'sr-swatches');
      state.hero.palette.forEach(function (c) {
        var one = el('div', 'sr-sw');
        var dot = el('i');
        dot.style.background = c;
        one.appendChild(dot);
        one.appendChild(el('span', null, c));
        sw.appendChild(one);
      });
      s1.appendChild(sw);
      if (state.hero.prompt) { var ph = el('p', 'sr-hint', String(state.hero.prompt).slice(0, 88) + (String(state.hero.prompt).length > 88 ? '…' : '')); ph.title = state.hero.prompt; s1.appendChild(ph); }
      right.appendChild(s1);
    }

    var s2 = section('头图样式');
    if (state.hero.options && state.hero.options.length) {
      s2.appendChild(radioGroup('sr-hero', state.hero.options, state.hero.option, function (id) {
        state.hero.option = id;
        state.ok.hero = false;
        render();
      }));
    }

    var row = el('div', 'sr-btnrow');
    var reBtn = el('button', 'sr-btn', layered ? '原位擦字 + 写文字层' : '重新裁一次原图');
    reBtn.type = 'button';
    reBtn.disabled = heroBusy || (!stubOn() && !(state.src && state.src.uploaded));
    reBtn.addEventListener('click', function () {
      state.hero.ai = null;
      refreshHero(false);
    });
    row.appendChild(reBtn);
    s2.appendChild(row);
    if (layered) {
      s2.appendChild(el('p', 'sr-hint', '文字框由视觉模型找，擦字在我们本地按框补底色——原图插画不重画；文字层生成后可在画布上直接改。'));
    }

    if (layered && state.hero.options.length && window.FreeReplica && typeof window.FreeReplica.mount === 'function') {
      var editRow = el('div', 'sr-btnrow');
      ['看效果', '改文字'].forEach(function (label, i) {
        var on = !!state.hero.edit === (i === 1);
        var b = el('button', 'sr-btn' + (on ? ' is-on' : ''), label);
        b.type = 'button';
        b.addEventListener('click', function () {
          state.hero.edit = (i === 1);
          if (heroCtl) heroCtl.setEditing(state.hero.edit);
          Array.prototype.forEach.call(editRow.children, function (c, j) {
            c.className = 'sr-btn' + (state.hero.edit === (j === 1) ? ' is-on' : '');
          });
        });
        editRow.appendChild(b);
      });
      s2.appendChild(editRow);
    }

    s2.appendChild(checkRow(layered ? '我确认头图的底图与文字层' : '我确认用这张头图（图上文字不可改）', state.ok.hero, function (v) {
      if (v) commitHeroEdit();
      state.ok.hero = v; renderFoot();
    }));
    right.appendChild(s2);
    refs.right.appendChild(right);

    autoHeroShot();
  }


  /* --- 第 3 / 4 / 5 步：楼层与风险提示（真模型，整层一次生成） --- */
  var floorBusy = false;
  var floorCtl = null;
  var floorSeq = 0;
  var thumbSeq = 0;

  function killFloorCtl() {
    floorSeq += 1;
    if (floorCtl) { try { floorCtl.destroy(); } catch (e) {} floorCtl = null; }
  }

  /* 统一跑一次花钱的楼层任务：带进度、可取消、失败只提示不卡死 */
  function runFloorJob(msg, fn, apply) {
    if (floorBusy) return;
    floorBusy = true;
    var seq = sessionSeq;                 /* 这一轮属于哪一代向导 */
    var job = busyRun(msg, true);
    fn({ onStep: function (m) { if (isLive(seq)) job.set(m); }, ac: job.ac }).then(function (res) {
      job.done();
      if (!isLive(seq)) return;            /* 向导已关 / 已重开：旧结果直接丢弃 */
      floorBusy = false;
      apply(res);
      render();
    }).catch(function (e) {
      job.done();
      if (!isLive(seq)) return;            /* 关掉向导触发的 abort：不出提示、不重画 */
      floorBusy = false;
      if (isAbort(e)) { toast('已取消'); render(); return; }
      toast('复刻失败：' + ((e && e.message) || e));
      render();
    });
  }

  function blockState(kind) { return kind === 'risk' ? state.risk : state[kind]; }

  function blockLabel(kind) {
    return { hot: '热点楼层', normal: '普通楼层', risk: '风险提示' }[kind] || kind;
  }

  function blockAll(kind, o) {
    if (stubOn()) {
      var parts = kind === 'risk'
        ? [MOCK.risk().options[0]]
        : (function () {
            var f = MOCK.floor({ kind: kind });
            return [f.card.options[0], f.text.options[0], f.img.options[0]];
          })();
      var hh = parts.reduce(function (s, x) { return s + (x.h || 0); }, 0);
      return Promise.resolve({
        options: [{
          id: 'a', label: '第 1 版', desc: '桩模式示例', h: hh,
          html: docOf(parts.map(function (x) { return x.html; }))
        }],
        ai: { used: false, model: '', ms: 0, note: '桩模式示例样板' }
      });
    }
    return callModel(kind === 'risk' ? 'risk' : 'floor', { kind: kind, onStep: o && o.onStep, ac: o && o.ac });
  }

  /* 「再修一轮」：把当前画布当底稿，连同渲染截图一起交给模型对照原图校对 */
  function blockMore(kind, o) {
    return callFloorRevise({ kind: kind, onStep: o.onStep, ac: o.ac, label: '对照原图校对' });
  }

  /* append=true 是「再补几版」：接在后面并默认选中新出的那一版；否则整组替换 */
  function applyBlock(kind, res, append) {
    var st = blockState(kind);
    var add = (res && res.options) || [];
    if (!add.length) return;
    st.options = append ? (st.options || []).concat(add) : add;
    st.option = add[0].id;
    st.ai = res.ai || st.ai;
    st.edit = false;
    st.dirty = false;
    state.ok[kind] = false;
    /* 首次生成（不是补版本）后必须问一次图形块怎么处理 —— 口径是「每生成一层都问一次」。
       但如果生成前已经问过（st.preAsked），就不再重复问，改用右栏「图形块定夺」按钮手动调。
       生成前没问到（AI 一块都没上报）时，仍退回「画布 ready 后扫真实代码再问」这条兜底路径。 */
    if (!append && !stubOn() && !st.preAsked) {
      st.needAsk = true;
      armFloorAsk(kind);
    }
  }

  /* 等画布真正 ready 后再弹「逐块定夺」。画布就绪时 mountBlockPreview 会调 consumeFloorAsk；
     这里另外挂一个带超时的轮询兜底：只要标记还在且用户在当前步、没在跑别的任务，就继续等。 */
  function armFloorAsk(kind) {
    var tries = 0;
    var seq = sessionSeq;
    (function poll() {
      if (!isLive(seq)) return;                                   /* 向导已关 / 已重开：立刻停 */
      tries += 1;
      var st = blockState(kind);
      if (!st.needAsk) return;                                   /* 已被 ready 消费 */
      if (state.step !== stepOfKind(kind) || floorBusy) {         /* 用户切走了/在跑别的：稍后再看 */
        if (tries < 60) setTimeout(poll, 300);
        return;
      }
      if (floorCtl && floorCtl.doc && floorCtl.readyDone) {
        st.needAsk = false;
        doFloorAsk(kind);
        return;
      }
      if (tries < 60) setTimeout(poll, 250);                      /* 最多再等 ~15 秒 */
    })();
  }

  /* ready 后主动消费一次，避免走轮询 */
  function consumeFloorAsk(kind) {
    var st = blockState(kind);
    if (!st.needAsk || !isLive()) return;
    if (state.step !== stepOfKind(kind) || floorBusy) return;
    st.needAsk = false;
    doFloorAsk(kind);
  }

  function doFloorAsk(kind) {
    var cur = pick(blockState(kind).options, blockState(kind).option);
    if (!cur || !floorCtl || !floorCtl.doc) return;
    var items = floorScanBlocks(floorCtl);
    if (!items.length) return;                                    /* 这一层确实没有图形块 */
    askFloorChoice(items).then(function (picks) {
      if (!picks) return;
      var changed = items.filter(function (b) { return picks[b.key] && picks[b.key] !== b.current; });
      if (!changed.length) return;
      runFloorJob('正在按你的选择调整 ' + changed.length + ' 块…', function () {
        return applyFloorPicks(kind, picks, items).then(function (res2) { return res2 || { options: [], ai: null }; });
      }, function (res2) {
        if (res2 && res2.options && res2.options.length) applyBlock(kind, res2, true);
      });
    });
  }

  function stepOfKind(kind) { return kind === 'hot' ? 3 : kind === 'normal' ? 4 : 5; }

  /* 候选缩略图：把这一版真的渲染出来给人看，不再拿一句被截断的描述充数 */
  function mountThumb(host, frag, h) {
    var seq = ++thumbSeq;
    host._seq = seq;
    var W = 164, s = W / 1080;
    host.style.width = W + 'px';
    host.style.height = Math.min(230, Math.max(40, Math.round(h * s))) + 'px';
    /* 楼层样板现在是完整文档：直接内联素材后塞 srcdoc，不要再包一层 docOf */
    inlineAssets(frag).then(function (html) {
      if (host._seq !== seq) return;
      var f = document.createElement('iframe');
      f.className = 'sr-thumb-f';
      f.setAttribute('sandbox', 'allow-same-origin');
      f.style.width = '1080px';
      f.style.height = h + 'px';
      f.style.transform = 'scale(' + s + ')';
      f.srcdoc = html;
      host.innerHTML = '';
      host.appendChild(f);
    }).catch(function () { if (host._seq === seq) host.innerHTML = ''; });
  }

  function candGrid(kind, st, onPick) {
    var grid = el('div', 'sr-cands');
    (st.options || []).forEach(function (o) {
      var cell = el('button', 'sr-cand' + (o.id === st.option ? ' on' : ''));
      cell.type = 'button';
      var th = el('div', 'sr-thumb');
      cell.appendChild(th);
      mountThumb(th, o.html, o.h || 400);
      var cap = el('div', 'sr-cand-cap');
      cap.appendChild(el('b', null, o.label));
      cap.appendChild(el('span', null, o.desc || ''));
      cell.appendChild(cap);
      cell.addEventListener('click', function () { onPick(o.id); });
      grid.appendChild(cell);
    });
    return grid;
  }

  /* 保存前把内联进去的 data URL 换回 1×1 占位（片段版，不包 html/body） */
  function outlineFragAssets(frag) {
    var s = String(frag || '');
    if (s.indexOf('data-asset') < 0) return s;
    var doc;
    try { doc = new DOMParser().parseFromString('<body>' + s + '</body>', 'text/html'); } catch (e) { return s; }
    Array.prototype.forEach.call(doc.querySelectorAll('img[data-asset]'), function (im) {
      im.setAttribute('src', ASSET_1PX);
      im.removeAttribute('srcset');
    });
    return doc.body.innerHTML;
  }

  /* 大预览：挂可编辑画布。楼层样板是完整文档，直接交给 FreeReplica（它会自己 sanitize），
     图表节点必须先 paintCharts() 预渲染一遍，不然没进编辑态时只是个空框。 */
  function mountBlockPreview(stage, st, opt, kind) {
    var seq = ++floorSeq;
    stage.innerHTML = '';
    stage.appendChild(el('p', 'sr-hint', '正在装配预览…'));
    if (floorCtl) floorCtl.readyDone = false;
    inlineAssets(opt.html).then(function (html) {
      if (seq !== floorSeq) return;
      stage.innerHTML = '';
      if (!window.FreeReplica || typeof window.FreeReplica.mount !== 'function') {
        mountFrame(stage, html, opt.h || 400, true);
        return;
      }
      var ctl = window.FreeReplica.mount(stage, html, { width: 1080 });
      ctl.readyDone = false;
      floorCtl = ctl;
      try { ctl.on('change', function () { st.dirty = true; }); } catch (e2) {}
      if (typeof ctl.paintCharts === 'function') {
        try { ctl.paintCharts(); } catch (e3) {}
        ctl.ready.then(function () {
          if (seq === floorSeq && floorCtl === ctl && typeof ctl.paintCharts === 'function') {
            try { ctl.paintCharts(); } catch (e4) {}
          }
        });
      }
      ctl.ready.then(function () {
        if (seq !== floorSeq) { try { ctl.destroy(); } catch (e) {} return; }
        ctl.readyDone = true;
        ctl.fit();
        if (st.edit) ctl.setEditing(true);
        /* 画布真的装配好了，这时才问「逐块定夺」，彻底避开 setTimeout 赌时序的老问题 */
        if (kind) consumeFloorAsk(kind);
      });
    }).catch(function () {
      if (seq !== floorSeq) return;
      stage.innerHTML = '';
      mountFrame(stage, opt.html, opt.h || 400, true);
    });
  }

  /* 确认时把画布上改过的内容烘焙回来。toHtml 给的是 {w,h,html}，html 是单个根 div，
     要包回完整文档再存 —— 楼层样板统一按完整文档流转。 */
  function commitBlockEdit(kind) {
    var st = blockState(kind);
    if (!floorCtl || (!st.edit && !st.dirty)) return;
    var opt = pick(st.options, st.option);
    if (!opt) return;
    var baked = null;
    try { baked = floorCtl.toHtml(); } catch (e) { baked = null; }
    if (!baked || !baked.html) return;
    var stored = outlineAssets('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' + baked.html + '</body></html>');
    if (stored.length > 180000) {
      toast('改后的这一层太大，已保留原样板');
      return;
    }
    opt.html = stored;
    opt.h = baked.h || opt.h;
    st.H = baked.h || st.H;
    st.dirty = false;
  }

  function renderBlockStep(kind) {
    var st = blockState(kind);
    var label = blockLabel(kind);
    killFloorCtl();

    var left = el('div', 'sr-col-l');
    var orig = cropOf(firstSeg(kind), 300);
    orig.classList.add('is-sm');
    var stage = el('div', 'sr-stage is-scroll');
    left.appendChild(compareRow(orig, stage,
      '原图·' + label + '段',
      '复刻结果（1080 宽 · 高 ' + (st.H || segPxH(firstSeg(kind))) + 'px · 按原图比例）'));
    refs.left.appendChild(left);

    var opt = pick(st.options, st.option);
    if (opt) mountBlockPreview(stage, st, opt, kind);
    else stage.appendChild(el('p', 'sr-hint', '还没复刻。点右栏「AI 复刻' + label + '」：先做结构分析，**分析完会先弹窗让你逐块定夺**（图表引擎 / 纯 SVG / 截原图），你的选择直接写进生成要求，然后再生成整层。'));

    var right = el('div', 'sr-col-r');
    right.appendChild(aiBar(st.ai, label));

    var s0 = section(label + '复刻');
    var row0 = el('div', 'sr-btnrow');
    var allBtn = el('button', 'sr-btn sr-btn-main', opt ? '重新 AI 复刻' : ('AI 复刻' + label));
    allBtn.type = 'button';
    allBtn.disabled = floorBusy || (!stubOn() && !(state.src && state.src.uploaded));
    allBtn.addEventListener('click', function () {
      st.ai = null;
      killFloorCtl();
      runFloorJob('正在复刻' + label + '…', function (o) { return blockAll(kind, o); },
        function (res) { applyBlock(kind, res, false); });
    });
    row0.appendChild(allBtn);
    var moreBtn = el('button', 'sr-btn', '再修一轮');
    moreBtn.type = 'button';
    moreBtn.disabled = floorBusy || !opt || stubOn();
    moreBtn.addEventListener('click', function () {
      runFloorJob('正在对照原图校对…', function (o) { return blockMore(kind, o); },
        function (res) { applyBlock(kind, res, true); });
    });
    row0.appendChild(moreBtn);
    var pickBtn = el('button', 'sr-btn', '图形块定夺');
    pickBtn.type = 'button';
    pickBtn.disabled = floorBusy || !opt || stubOn();
    pickBtn.addEventListener('click', function () { askFloorPicks(kind); });
    row0.appendChild(pickBtn);
    s0.appendChild(row0);

    if (st.options.length) {
      s0.appendChild(candGrid(kind, st, function (id) {
        if (id === st.option) return;
        killFloorCtl();
        st.option = id;
        st.edit = false;
        st.dirty = false;
        state.ok[kind] = false;
        render();
      }));
      s0.appendChild(el('p', 'sr-hint', '缩略图就是这一版的真实样子；换版本会丢掉你在画布上的改动。'));
    } else {
      s0.appendChild(el('p', 'sr-hint', '还没有候选'));
    }

    if (st.options.length && window.FreeReplica && typeof window.FreeReplica.mount === 'function') {
      var editRow = el('div', 'sr-btnrow');
      ['看效果', '改这一版'].forEach(function (txt, i) {
        var on = !!st.edit === (i === 1);
        var b = el('button', 'sr-btn' + (on ? ' is-on' : ''), txt);
        b.type = 'button';
        b.addEventListener('click', function () {
          st.edit = (i === 1);
          if (floorCtl) floorCtl.setEditing(st.edit);
          Array.prototype.forEach.call(editRow.children, function (c, j) {
            c.className = 'sr-btn' + (st.edit === (j === 1) ? ' is-on' : '');
          });
        });
        editRow.appendChild(b);
      });
      s0.appendChild(editRow);
      s0.appendChild(el('p', 'sr-hint', '「改这一版」：在左边画布上点选元素拖动、拖角缩放、双击文字改内容；Alt+点选父级，Delete 删除，方向键微调，Ctrl+Z 撤销。改完勾下面的确认。'));
    }

    s0.appendChild(checkRow('我确认' + label + (opt ? ('（' + opt.label + '）') : ''), state.ok[kind], function (v) {
      if (v) commitBlockEdit(kind);
      state.ok[kind] = v;
      renderFoot();
    }));
    right.appendChild(s0);

    refs.right.appendChild(right);
  }

  /* 生成后逐块必问：图表引擎 / 纯 SVG / 截原图。候选来自真实画布，AI 判错也拦不住用户。 */
  function askFloorPicks(kind) {
    if (!floorCtl || !floorCtl.doc) { toast('画布还没装配好，稍等一下'); return; }
    var items = floorScanBlocks(floorCtl);
    if (!items.length) { toast('这一层没扫到需要定夺的图形块'); return; }
    askFloorChoice(items).then(function (picks) {
      if (!picks) { toast('全部保持现状'); return; }
      var changed = items.filter(function (b) { return picks[b.key] && picks[b.key] !== b.current; });
      if (!changed.length) { toast('全部保持现状'); return; }
      runFloorJob('正在按你的选择调整 ' + changed.length + ' 块…', function (o) {
        return applyFloorPicks(kind, picks, items).then(function (res) {
          return res || { options: [], ai: null };
        });
      }, function (res) {
        if (res && res.options && res.options.length) applyBlock(kind, res, true);
        else { state.ok[kind] = false; }
      });
    });
  }

  function renderStep3() { renderBlockStep('hot'); }
  function renderStep4() { renderBlockStep('normal'); }
  function renderStep5() { renderBlockStep('risk'); }

  /* 第 6 步拼长图用：楼层样板是完整文档，要先取出 body 里的内容当片段；
     头图样板本来就是片段，原样返回。 */
  function unifiedParts() {
    var hero = pick(state.hero.options, state.hero.option);
    var hot = pick(state.hot.options, state.hot.option);
    var normal = pick(state.normal.options, state.normal.option);
    var risk = pick(state.risk.options, state.risk.option);
    return [hero, hot, normal, risk]
      .filter(function (o) { return o && o.html; })
      .map(function (o) { return /^<!doctype|^<html/i.test(String(o.html).trim()) ? bodyFragOf(o.html) : o.html; });
  }

  function unifiedH() {
    var hero = pick(state.hero.options, state.hero.option);
    var hot = pick(state.hot.options, state.hot.option);
    var normal = pick(state.normal.options, state.normal.option);
    var risk = pick(state.risk.options, state.risk.option);
    return [hero, hot, normal, risk]
      .reduce(function (s, o) { return s + ((o && o.h) || 0); }, 0);
  }

  function bgOf(id) {
    if (!state.unify || !state.unify.bg) return { css: 'background:#FDFAF4' };
    return pick(state.unify.bg.options, id) || state.unify.bg.options[0];
  }

  /* 楼层片段里的 data-asset 也得先内联成真实图片，否则 iframe 里只显示 1×1 占位 */
  function inlineFragAssets(frag) {
    var s = String(frag || '');
    if (s.indexOf('data-asset') < 0) return Promise.resolve(s);
    var doc;
    try { doc = new DOMParser().parseFromString('<body>' + s + '</body>', 'text/html'); } catch (e) { return Promise.resolve(s); }
    var imgs = doc.querySelectorAll('img[data-asset]');
    if (!imgs.length) return Promise.resolve(s);
    var jobs = [];
    Array.prototype.forEach.call(imgs, function (im) {
      var id = im.getAttribute('data-asset');
      if (!id) return;
      jobs.push(blobDataUrlOf(id).then(function (url) {
        im.setAttribute('src', url);
      }).catch(function () {
        im.setAttribute('src', ASSET_1PX);
        im.setAttribute('data-asset-missing', '1');
        var st = String(im.getAttribute('style') || '');
        if (!/background/i.test(st)) st += ';background:#EFE9DF';
        im.setAttribute('style', st.replace(/^;/, ''));
      }));
    });
    return Promise.all(jobs).then(function () { return doc.body.innerHTML; });
  }

  /* 把若干片段拼成一个长文档挂进 iframe；带序号保护，避免慢请求盖掉新画面 */
  function mountFragParts(stage, parts, total, bgCss, fitWidth) {
    var seq = ++heroSeq;
    stage.innerHTML = '';
    stage.appendChild(el('p', 'sr-hint', '正在装配预览…'));
    return Promise.all((parts || []).map(inlineFragAssets)).then(function (frags) {
      if (seq !== heroSeq) return;
      mountFrame(stage, docOf(frags, bgCss), total, fitWidth);
    }).catch(function () {
      if (seq !== heroSeq) return;
      mountFrame(stage, docOf(parts || [], bgCss), total, fitWidth);
    });
  }

  /* --- 第 6 步：统一风格 --- */
  var unifyBusy = false;

  function refreshUnify() {
    if (unifyBusy) return;
    unifyBusy = true;
    var job = busyRun('正在统一整套风格…', true);
    callUnify({ onStep: function (m) { job.set(m); }, ac: job.ac }).then(function (res) {
      job.done();
      unifyBusy = false;
      state.unify = res;
      state.bgOption = (res.bg.options[0] && res.bg.options[0].id) || 'a';
      state.badge = res.badge || state.badge;
      state.category = res.category || state.category;
      state.ok.unify = false;
      render();
    }).catch(function (e) {
      job.done();
      unifyBusy = false;
      var cancelled = isAbort(e);
      if (!state.unify || !state.unify.bg) {
        state.unify = MOCK.unify();
        state.bgOption = 'a';
      }
      state.unify.ai = { used: false, reason: cancelled ? '你点了取消' : String((e && e.message) || e) };
      state.ok.unify = false;
      render();
      if (!cancelled) toast('统一风格失败：' + ((e && e.message) || e));
    });
  }

  function renderStep6() {
    var left = el('div', 'sr-col-l');
    var srcImg = el('img', 'sr-cmp-orig');
    srcImg.src = state.src.url;
    srcImg.alt = '参考长图';
    var box = el('div', 'sr-longbox');
    var stage = el('div', 'sr-stage');
    box.appendChild(stage);
    left.appendChild(compareRow(srcImg, box, '原图（整张长图）', '整套风格试样（按你切出的楼层顺序），可上下滚动'));
    refs.left.appendChild(left);
    mountFragParts(stage, unifiedParts(), unifiedH(), bgOf(state.bgOption).css, true);

    var right = el('div', 'sr-col-r');
    right.appendChild(aiBar(state.unify && state.unify.ai, '统一风格'));
    var s1 = section('统一结果');
    var u = state.unify;
    var sw = el('div', 'sr-swatches');
    [['页面', u.tokens.page], ['卡片', u.tokens.card], ['正文', u.tokens.ink], ['辅助', u.tokens.sub],
      ['线条', u.tokens.line], ['主色', u.tokens.tone], ['强调', u.tokens.accent]].forEach(function (it) {
      var one = el('div', 'sr-sw');
      var dot = el('i');
      dot.style.background = it[1];
      one.appendChild(dot);
      one.appendChild(el('span', null, it[0] + ' ' + it[1]));
      sw.appendChild(one);
    });
    s1.appendChild(sw);
    var se = el('div', 'sr-swatches');
    u.tokens.series.forEach(function (c, i) {
      var one = el('div', 'sr-sw');
      var dot = el('i');
      dot.style.background = c;
      one.appendChild(dot);
      one.appendChild(el('span', null, '序列 ' + (i + 1) + ' ' + c));
      se.appendChild(one);
    });
    s1.appendChild(se);
    var meta = el('p', 'sr-meta', '圆角 ' + u.radius + 'px · 字体 ' + u.fontSet + ' · 卡片 ' + u.skin
      + ' · 徽标「' + u.badge + '」· 分类 ' + u.category);
    s1.appendChild(meta);
    right.appendChild(s1);

    var s2 = section('统一背景');
    s2.appendChild(radioGroup('sr-bg', u.bg.options, state.bgOption, function (id) {
      state.bgOption = id; state.ok.unify = false; render();
    }));
    var again = el('button', 'sr-btn', '让 AI 重出一次');
    again.type = 'button';
    again.disabled = unifyBusy;
    again.addEventListener('click', function () {
      if (state.unify) state.unify.ai = null;
      refreshUnify();
    });
    s2.appendChild(again);
    s2.appendChild(checkRow('我确认整条长图的风格统一（含背景）', state.ok.unify, function (v) {
      state.ok.unify = v; renderFoot();
    }));
    right.appendChild(s2);
    refs.right.appendChild(right);
  }

  /* ================= 6.5) 第 7 步：分析风格（风格规范 + 组件级视觉样板） =================
     这一步是整个风格包的「大脑」。以前复刻只存了色值和几段楼层 HTML，套风格时图像模型
     既看不到同类组件长什么样、也不知道这套风格的画法，于是自由发挥 —— 结果既不像灰稿也不像风格。

     现在的口径：
       · 参考图只提供「规则」和「组件样板」，不提供固定坐标 —— 灰稿决定内容、组件数量、顺序和高度；
       · 组件样板回答的是「这类东西长什么样」，不是「写什么字」：提示词里只许描述视觉，不许带文案和数字；
       · AI 给的框只是草稿：用户可以删掉、改类型、自己拖框补一个，没选过的东西不会进风格包。 */

  var COMP_TYPES = [
    ['hero-cover', '头图 / 封面'],
    ['title-block', '标题区'],
    ['text-block', '正文段'],
    ['data-card', '数据卡 / KPI'],
    ['kpi-strip', '指标条'],
    ['bar-chart', '柱状图'],
    ['line-chart', '折线 / 面积图'],
    ['pie-chart', '饼图 / 环形图'],
    ['radar-chart', '雷达图'],
    ['table', '表格'],
    ['compare', '对比模块'],
    ['timeline', '时间轴'],
    ['steps', '流程步骤'],
    ['rank-list', '排行 / 清单'],
    ['progress', '进度 / 仪表'],
    ['photo', '照片 / 配图'],
    ['illustration', '插画'],
    ['badge-tags', '标签 / 徽标'],
    ['quote', '金句 / 引述'],
    ['risk-note', '风险提示 / 免责'],
    ['source-note', '数据来源 / 注释'],
    ['divider', '分隔 / 装饰'],
    ['other', '其它']
  ];
  var COMP_TYPE_NAME = {};
  COMP_TYPES.forEach(function (t) { COMP_TYPE_NAME[t[0]] = t[1]; });

  var analysisBusy = false;
  var drawCleanup = null;

  function compTypeOk(t) { return !!COMP_TYPE_NAME[t]; }

  function newCompId() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function r4(v) { return Math.round((Number(v) || 0) * 10000) / 10000; }

  function normLines(v, max, len) {
    var arr = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[\n；;]/);
    return arr.map(function (x) { return txt(x, len || 120); }).filter(Boolean).slice(0, max || 8);
  }

  /* 0~1 的比例框；太小的框不是组件，直接丢掉 */
  function normBox(b) {
    if (!b || typeof b !== 'object') return null;
    var x = clamp01(b.x, 0), y = clamp01(b.y, 0);
    var w = clamp01(b.w, 0), h = clamp01(b.h, 0);
    if (x + w > 1) w = 1 - x;
    if (y + h > 1) h = 1 - y;
    if (w < 0.04 || h < 0.012) return null;
    return { x: r4(x), y: r4(y), w: r4(w), h: r4(h) };
  }

  /* 构图规则：内容如何分布、哪些可增减、适合几个数据项、推荐比例。
     存进风格库的键名必须全 ASCII（store 清洗会丢非 ASCII 键）。 */
  function normLayout(v) {
    v = (v && typeof v === 'object') ? v : {};
    var min = Math.max(1, Math.round(Number(v.min) || 0));
    var max = Math.max(0, Math.round(Number(v.max) || 0));
    if (!min && max) min = 1;
    if (max && max < min) max = min;
    return {
      dist: txt(v.dist, 160),
      flex: txt(v.flex, 120),
      ratio: txt(v.ratio, 24),
      min: min,
      max: max
    };
  }

  function keptComps() {
    var an = (state && state.analysis) || null;
    if (!an) return [];
    return (an.comps || []).filter(function (c) { return c && c.keep !== false; });
  }

  function slotOfBox(box) {
    var cy = box.y + box.h / 2, hit = null;
    (state.segs || []).forEach(function (s) {
      if (cy >= s.y && cy <= s.y + s.h) hit = s.type;
    });
    return hit || 'normal';
  }

  function floorCompPrompt(crop, kind) {
    var what = { hero: '头图', hot: '热点楼层', normal: '普通楼层', risk: '风险提示区域' }[kind] || '楼层';
    return [
      '你是一名资深视觉设计师，擅长把设计稿拆成可复用的组件。这是一张中文投资长图里「' + what + '」的截图（宽 ' + crop.w + ' 像素，高 ' + crop.h + ' 像素）。',
      '请找出这块区域里所有「视觉上完整、独立成幅」的组件，并总结这一块的设计规则。',
      '只返回一个 JSON 对象，不要任何解释、不要 markdown 围栏。格式：',
      '{"summary":"这一块的整体视觉特点，一句话",' +
      '"rules":["可复用的视觉规则，每条一句，最多 8 条"],' +
      '"components":[{"name":"组件的中文名，如：三列业绩数据卡","type":"类型表里的英文 key",' +
      '"box":{"x":0.1,"y":0.2,"w":0.8,"h":0.3},' +
      '"content":["这个组件承载的内容槽位，如：标题 / 三个数值 / 标签"],' +
      '"visual":["配色、质感、圆角、描边、阴影、图标风格等，每条一句，最多 6 条"],' +
      '"layout":{"dist":"内容如何分布，如：三列等宽并排，每列一个指标，指标名在上、数值居中、同比在下",' +
      '"flex":"哪些部分可增减，如：列数随指标个数增减，指标少于 3 个时改为两列",' +
      '"min":3,"max":6,"ratio":"推荐宽高比，如 3:2"},' +
      '"prompt":"把这个组件的视觉风格写成一段可直接喂给图像模型的中文提示词：只描述视觉，不许出现具体文案和数字"}]}',
      '类型表（type 只能填下面的英文 key）：' + COMP_TYPES.map(function (t) { return t[0] + '=' + t[1]; }).join(' / '),
      '硬性规则：',
      '1) box 用相对这张截图的 0~1 比例坐标，x、y 是组件左上角；必须把组件完整框进去、四周留一点边，不要框到相邻组件。',
      '2) 「一张完整的图」= 1 个组件：一张统计图表、一组数据卡、一条指标条、一张插画或照片、一段标题区、一段正文、一条注释，都各算 1 个。',
      '3) 图表自带的标题、图例、坐标轴、引线、底纹、装饰小图标都属于这张图，不要拆成多个组件。',
      '4) 零散的小图标、角标、分隔线、背景纹理不要单独报。',
      '5) 这一块通常有 1~6 个组件；超过 8 个基本就是拆碎了。',
      '6) prompt 里只写视觉（配色、材质、圆角、描边、阴影、字体气质、图标风格、留白），绝对不许写具体文案、数字、百分比。',
      '7) 拿不准类型就填 other，不要猜。',
      '8) layout 是这个组件的【构图规则】，给以后生成用的：dist 写内容怎么分布，flex 写哪些部分可增减，' +
      'min/max 写这个构图适合几个数据项（数据项 = 指标 / 柱子 / 扇区 / 卡片 / 步骤，正文与照片类组件填 0），ratio 写推荐宽高比。' +
      '以后灰稿的数据项个数可能和这张样板不一样，所以 flex 必须写清楚「个数变了该怎么改构图」。'
    ].join('\n');
  }

  /* 模型返回的一层拆解 → 组件清单（框换算成整张长图的坐标） */
  function parseFloorComps(raw, seg) {
    var out = { seg: seg, summary: '', rules: [], comps: [], bad: 0 };
    if (!raw || typeof raw !== 'object') { out.bad += 1; return out; }
    out.summary = txt(raw.summary, 200);
    out.rules = normLines(raw.rules, 8, 120);
    var list = Array.isArray(raw.components) ? raw.components : [];
    list.slice(0, 10).forEach(function (c) {
      if (!c || typeof c !== 'object') { out.bad += 1; return; }
      var lb = normBox(c.box);
      if (!lb) { out.bad += 1; return; }
      var type = String(c.type || '').trim();
      if (!compTypeOk(type)) { type = 'other'; out.bad += 1; }
      out.comps.push({
        id: newCompId(),
        name: txt(c.name, 24) || COMP_TYPE_NAME[type],
        type: type,
        slot: seg.type,
        box: {
          x: lb.x,
          y: r4(seg.y + lb.y * seg.h),
          w: lb.w,
          h: r4(lb.h * seg.h)
        },
        ar: 0,
        content: normLines(c.content, 8, 60),
        visual: normLines(c.visual, 6, 120),
        layout: normLayout(c.layout),
        prompt: txt(c.prompt, 600),
        asset: '', assetUrl: '',
        keep: true, manual: false
      });
    });
    return out;
  }

  function globalSpecPrompt(floors) {
    var u = state.unify || MOCK.unify();
    var lines = [];
    floors.forEach(function (f) {
      if (!f.summary && !(f.rules || []).length && !(f.comps || []).length) return;
      lines.push('【' + (TYPE_NAME[f.seg.type] || '楼层') + '】' + (f.summary || ''));
      (f.rules || []).forEach(function (r) { lines.push('  · ' + r); });
      (f.comps || []).forEach(function (c) {
        lines.push('  · 组件「' + c.name + '」（' + (COMP_TYPE_NAME[c.type] || c.type) + '）：' + (c.visual || []).join('；'));
      });
    });
    return [
      '下面是对一张中文投资长图各楼层的视觉拆解结果。请把它们汇总成一套可复用的「风格规范」。',
      '只返回一个 JSON 对象，不要解释、不要 markdown 围栏。格式：',
      '{"summary":"整套风格的总体描述，2~3 句，不超过 120 字",' +
      '"rules":["全局视觉规则，每条一句，最多 12 条"],' +
      '"typeRules":[{"type":"类型表里的英文 key","rule":"这类组件在这套风格里长什么样，一句话"}]}',
      '要求：',
      '1) rules 写「怎么画」而不是「画了什么」：底色与渐变、卡片材质与圆角、描边与阴影、标题字号字重与断句、正文行距与颜色、强调色的用法、图标与装饰风格、留白与间距。',
      '2) 不许出现具体文案、具体数字、百分比 —— 风格规范里只写视觉规则。',
      '3) typeRules 只写这套风格里真实出现过的组件类型，最多 12 条。',
      '4) 已知配色：页面 ' + u.tokens.page + '、卡片 ' + u.tokens.card + '、正文 ' + u.tokens.ink + '、辅助 ' + u.tokens.sub +
      '、线条 ' + u.tokens.line + '、主色 ' + u.tokens.tone + '、强调 ' + u.tokens.accent + '；卡片圆角 ' + u.radius + 'px。',
      '',
      '各楼层拆解：',
      lines.join('\n')
    ].join('\n');
  }

  /* 各层拆解 → 一份全局风格规范。模型不可用 / 解析失败时退回本地拼接，绝不让这一步整体失败。 */
  function globalSpec(floors, signal) {
    /* 类型级画法：模型没给（或给的全不在类型表里）时，按识别出的同类组件本地聚合，
       绝不因为模型漏返回就整份为空 —— 套风格时「这类组件长什么样」是硬需求。 */
    var localTypeRules = function () {
      var by = {};
      floors.forEach(function (f) {
        (f.comps || []).forEach(function (c) {
          if (!c || !c.type || c.type === 'other') return;
          (by[c.type] = by[c.type] || []).push(c);
        });
      });
      return Object.keys(by).slice(0, 12).map(function (t) {
        var vs = [];
        by[t].slice(0, 3).forEach(function (c) {
          (c.visual || []).forEach(function (v) {
            if (vs.length < 4 && v && vs.indexOf(v) < 0) vs.push(v);
          });
        });
        return { type: t, rule: txt(vs.join('；'), 160) };
      }).filter(function (x) { return !!x.rule; });
    };
    var local = function () {
      var sum = [], rules = [];
      floors.forEach(function (f) {
        if (f.summary) sum.push(f.summary);
        (f.rules || []).forEach(function (r) { rules.push(r); });
      });
      return { summary: txt(sum.join('；'), 300), rules: normLines(rules, 12, 120), typeRules: localTypeRules() };
    };
    var A = window.Api;
    if (!A || typeof A.chat !== 'function') return Promise.resolve(local());
    return A.chat({
      temperature: 0.2, maxTokens: 2400, signal: signal,
      messages: [
        { role: 'system', content: '你是长图风格规范撰写者，只返回 JSON，不要解释。' },
        { role: 'user', content: globalSpecPrompt(floors) }
      ]
    }).then(function (text) {
      var raw = jsonFromText(text);
      var out = local();
      if (raw && typeof raw === 'object') {
        if (raw.summary) out.summary = txt(raw.summary, 300);
        var r = normLines(raw.rules, 12, 120);
        if (r.length) out.rules = r;
        var tr = Array.isArray(raw.typeRules) ? raw.typeRules : [];
        var got = tr.slice(0, 12).map(function (t) {
          if (!t || typeof t !== 'object') return null;
          var type = String(t.type || '').trim();
          if (!compTypeOk(type)) return null;
          return { type: type, rule: txt(t.rule, 160) };
        }).filter(Boolean);
        if (got.length) out.typeRules = got;
      }
      return out;
    }).catch(function (e) {
      if (isAbort(e)) throw e;
      return local();
    });
  }

  /* 手动框选出来的组件：让视觉模型补一份描述，失败就留默认值让用户自己改 */
  function describeComp(cropUrl) {
    var A = window.Api;
    var v = visionInfo();
    if (!A || typeof A.visionChat !== 'function' || !v.ok) return Promise.resolve(null);
    var cmd = [
      '这是一张中文投资长图里某个组件的截图。请描述它的视觉风格，只返回一个 JSON 对象：',
      '{"name":"组件的中文名，不超过 12 字","type":"类型表里的英文 key",' +
      '"content":["这个组件承载的内容槽位，最多 6 条"],' +
      '"visual":["配色、质感、圆角、描边、阴影、图标风格等，最多 6 条"],' +
      '"layout":{"dist":"内容如何分布","flex":"哪些部分可增减、个数变了怎么改构图","min":0,"max":0,"ratio":"推荐宽高比"},' +
      '"prompt":"把它的视觉风格写成一段可直接喂给图像模型的中文提示词：只描述视觉，不许出现具体文案和数字"}',
      '类型表：' + COMP_TYPES.map(function (t) { return t[0] + '=' + t[1]; }).join(' / '),
      '不要输出解释、不要 markdown 围栏。'
    ].join('\n');
    return A.visionChat({
      temperature: 0,
      messages: [
        { role: 'system', content: '你是长图视觉设计分析师，只返回 JSON，不要解释。' },
        { role: 'user', content: [
          { type: 'text', text: cmd },
          { type: 'image_url', image_url: { url: cropUrl } }
        ] }
      ]
    }).then(function (text) {
      var raw = jsonFromText(text);
      if (!raw || typeof raw !== 'object') return null;
      var type = String(raw.type || '').trim();
      return {
        name: txt(raw.name, 24),
        type: compTypeOk(type) ? type : 'other',
        content: normLines(raw.content, 8, 60),
        visual: normLines(raw.visual, 6, 120),
        layout: normLayout(raw.layout),
        prompt: txt(raw.prompt, 600)
      };
    });
  }

  function addManualComp(box) {
    var an = state.analysis;
    var b = normBox(box);
    if (!b) { toast('框太小了，按住拖出一个矩形'); return; }
    var comp = {
      id: newCompId(), name: '手动组件', type: 'other', slot: slotOfBox(b), box: b, ar: 0,
      content: [], visual: [], layout: normLayout(null), prompt: '', asset: '', assetUrl: '', keep: true, manual: true
    };
    an.comps.push(comp);
    an.selId = comp.id;
    state.ok.analysis = false;
    render();
    var seq = sessionSeq;
    srcImage().then(function (im) {
      var shot = cropBox(im, comp.box, { maxW: 900, maxH: 1200, quality: 0.88 });
      comp.ar = Math.round((shot.w / shot.h) * 1000) / 1000;
      return uploadDataUrl(shot.url, (state.name || '复刻') + '·' + comp.name).then(function (a) {
        comp.asset = a.id; comp.assetUrl = a.url || '';
        return describeComp(shot.url);
      });
    }).then(function (d) {
      if (!isLive(seq)) return;
      if (d) {
        if (d.name) comp.name = d.name;
        if (d.type) comp.type = d.type;
        if (d.content.length) comp.content = d.content;
        if (d.visual.length) comp.visual = d.visual;
        if (d.layout) comp.layout = d.layout;
        if (d.prompt) comp.prompt = d.prompt;
      }
      render();
    }).catch(function (e) {
      if (!isLive(seq)) return;
      toast('这个组件没能自动描述：' + ((e && e.message) || e) + '，名称和类型可以自己改');
      render();
    });
  }

  /* 逐段看参考长图 → 找出组件 → 裁出样板入库 → 汇总风格规范。
     全程可取消；某一段失败只记一条备注，不让整步失败。 */
  function runAnalysis() {
    if (analysisBusy) return;
    if (!state.src || !state.src.uploaded) { toast('先在第 1 步上传参考长图'); return; }
    var v = visionInfo();
    if (!v.ok) { toast(v.reason || '视觉模型不可用'); return; }
    var segs = (state.segs || []).filter(function (s) { return (s.h || 0) > 0.01; });
    if (!segs.length) { toast('第 1 步还没有切出楼层'); return; }

    analysisBusy = true;
    var seq = sessionSeq;
    var t0 = Date.now();
    var an = state.analysis;
    an.status = 'running';
    an.draw = false;
    var job = busyRun('正在分析风格…', true);
    var onStep = function (m) { if (isLive(seq)) job.set(m); };
    var signal = job.ac ? job.ac.signal : undefined;
    var im = null;
    var floors = [];
    var bad = 0;
    var notes = [];

    srcImage().then(function (img) {
      im = img;
      var chain = Promise.resolve();
      segs.forEach(function (seg, i) {
        chain = chain.then(function () {
          if (!isLive(seq)) return null;
          onStep('正在分析第 ' + (i + 1) + ' / ' + segs.length + ' 段（' + (TYPE_NAME[seg.type] || '楼层') + '）…');
          var crop = cropShot(im, seg, { maxW: 1080, maxH: 1600, quality: 0.82 });
          return window.Api.visionChat({
            temperature: 0, signal: signal,
            messages: [
              { role: 'system', content: '你是长图视觉设计分析师，只返回 JSON，不要解释。' },
              { role: 'user', content: [
                { type: 'text', text: floorCompPrompt(crop, seg.type) },
                { type: 'image_url', image_url: { url: crop.url } }
              ] }
            ]
          }).then(function (text) {
            var got = parseFloorComps(jsonFromText(text), seg);
            bad += got.bad;
            floors.push(got);
          }).catch(function (e) {
            if (isAbort(e)) throw e;
            notes.push((TYPE_NAME[seg.type] || '楼层') + '没分析出来：' + ((e && e.message) || e));
          });
        });
      });
      return chain;
    }).then(function () {
      if (!isLive(seq)) return null;
      /* 兜底：头图 / 风险提示如果一个组件都没识别出来，就按整段补一个，保证至少有样板可用 */
      ['hero', 'risk'].forEach(function (type) {
        var seg = firstSeg(type);
        if (!seg || seg.type !== type) return;
        var has = floors.some(function (f) {
          return (f.comps || []).some(function (c) { return c.slot === type; });
        });
        if (has) return;
        floors.push({
          seg: seg, summary: '', rules: [], bad: 0,
          comps: [{
            id: newCompId(),
            name: type === 'hero' ? '头图' : '风险提示',
            type: type === 'hero' ? 'hero-cover' : 'risk-note',
            slot: type,
            box: { x: 0, y: r4(seg.y), w: 1, h: r4(seg.h) },
            ar: 0, content: [], visual: [], prompt: '',
            asset: '', assetUrl: '', keep: true, manual: false
          }]
        });
      });
      var all = [];
      floors.forEach(function (f) { (f.comps || []).forEach(function (c) { all.push(c); }); });
      onStep('正在裁出 ' + all.length + ' 个组件样板并入库…');
      var chain = Promise.resolve();
      all.forEach(function (c, i) {
        chain = chain.then(function () {
          if (!isLive(seq)) return null;
          onStep('正在保存组件样板 ' + (i + 1) + ' / ' + all.length + '：' + c.name);
          var shot = cropBox(im, c.box, { maxW: 900, maxH: 1200, quality: 0.88 });
          c.ar = Math.round((shot.w / shot.h) * 1000) / 1000;
          return uploadDataUrl(shot.url, (state.name || '复刻') + '·' + c.name).then(function (a) {
            c.asset = a.id; c.assetUrl = a.url || '';
          }).catch(function () {
            notes.push('样板「' + c.name + '」没能入库');
          });
        });
      });
      return chain.then(function () { return all; });
    }).then(function (all) {
      if (!isLive(seq) || !all) return null;
      onStep('正在汇总整套风格规范…');
      return globalSpec(floors, signal).then(function (spec) {
        return { all: all, spec: spec };
      });
    }).then(function (r) {
      if (!isLive(seq) || !r) return;
      job.done();
      analysisBusy = false;
      var a2 = state.analysis;
      a2.comps = r.all;
      a2.summary = r.spec.summary;
      a2.rules = r.spec.rules;
      a2.typeRules = r.spec.typeRules;
      a2.status = 'done';
      a2.selId = r.all.length ? r.all[0].id : null;
      a2.ai = {
        used: true, model: v.model || 'AI 模型', ms: Date.now() - t0, bad: bad,
        note: '视觉 ' + floors.length + ' 次 · 组件 ' + r.all.length + ' 个'
      };
      a2.note = notes.join('；');
      state.ok.analysis = false;
      render();
    }).catch(function (e) {
      job.done();
      if (!isLive(seq)) { analysisBusy = false; return; }
      analysisBusy = false;
      var cancelled = isAbort(e);
      var a3 = state.analysis;
      /* 之前已经有一份结果就留着；没有就标成 failed —— 不自动重试，免得反复花钱 */
      a3.status = (a3.comps || []).length ? 'done' : 'failed';
      a3.ai = { used: false, reason: cancelled ? '你点了取消' : String((e && e.message) || e) };
      render();
      if (!cancelled) toast('风格分析失败：' + ((e && e.message) || e));
    });
  }

  /* 在长图上拖框：手动补一个组件样板 */
  function bindDraw(wrap) {
    var cur = null;
    function rel(ev) {
      var r = wrap.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (ev.clientX - r.left) / (r.width || 1))),
        y: Math.max(0, Math.min(1, (ev.clientY - r.top) / (r.height || 1)))
      };
    }
    function onMove(ev) {
      if (!cur) return;
      var p = rel(ev);
      cur.node.style.left = (Math.min(cur.x0, p.x) * 100) + '%';
      cur.node.style.top = (Math.min(cur.y0, p.y) * 100) + '%';
      cur.node.style.width = (Math.abs(p.x - cur.x0) * 100) + '%';
      cur.node.style.height = (Math.abs(p.y - cur.y0) * 100) + '%';
    }
    function off() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      drawCleanup = null;
    }
    function onUp(ev) {
      if (!cur) { off(); return; }
      var p = rel(ev);
      var b = {
        x: Math.min(cur.x0, p.x), y: Math.min(cur.y0, p.y),
        w: Math.abs(p.x - cur.x0), h: Math.abs(p.y - cur.y0)
      };
      var node = cur.node;
      cur = null;
      off();
      if (node.parentNode) node.parentNode.removeChild(node);
      if (b.w < 0.03 || b.h < 0.012) { toast('框太小了，按住拖出一个矩形'); return; }
      state.analysis.draw = false;
      addManualComp(b);
    }
    wrap.addEventListener('mousedown', function (ev) {
      ev.preventDefault();
      var p = rel(ev);
      cur = { x0: p.x, y0: p.y, node: el('div', 'sr-draw') };
      wrap.appendChild(cur.node);
    });
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    drawCleanup = function () {
      off();
      if (cur && cur.node.parentNode) cur.node.parentNode.removeChild(cur.node);
      cur = null;
    };
  }

  /* --- 第 7 步：分析风格 --- */
  function renderStep7() {
    var an = state.analysis || analysisState();
    var kept = keptComps();

    var left = el('div', 'sr-col-l');
    left.appendChild(el('div', 'sr-cap', '参考长图：蓝框是识别出的组件样板，点一下选中；框不准就删掉，或点「手动框选组件」自己拖一个'));
    var box = el('div', 'sr-longbox');
    var wrap = el('div', 'sr-long' + (an.draw ? ' is-draw' : ''));
    var img = el('img', 'sr-long-img');
    img.src = state.src.url;
    img.alt = '参考长图';
    wrap.appendChild(img);
    (an.comps || []).forEach(function (c, i) {
      var b = el('div', 'sr-cbox' + (c.id === an.selId ? ' is-sel' : '') + (c.keep === false ? ' is-off' : ''));
      b.style.left = (c.box.x * 100) + '%';
      b.style.top = (c.box.y * 100) + '%';
      b.style.width = (c.box.w * 100) + '%';
      b.style.height = (c.box.h * 100) + '%';
      b.appendChild(el('i', null, (i + 1) + ' ' + c.name));
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        an.selId = c.id;
        render();
      });
      wrap.appendChild(b);
    });
    if (an.draw) bindDraw(wrap);
    box.appendChild(wrap);
    left.appendChild(box);
    refs.left.appendChild(left);

    var right = el('div', 'sr-col-r');
    right.appendChild(aiBar(an.ai, '分析风格'));
    right.appendChild(el('p', 'sr-meta', '这一步把参考长图拆成「风格规范 + 组件级视觉样板」。以后套风格时，灰稿里的图表 / 数据卡这类视觉组件会拿同类样板去让图像模型美化成图；文字和数字始终来自灰稿，样板只提供画法。'));
    if (an.note) right.appendChild(el('p', 'sr-meta', '备注：' + an.note));

    function f2(label, node) {
      var w = el('label', 'sr-f2');
      w.appendChild(el('span', null, label));
      w.appendChild(node);
      return w;
    }
    function touched() { state.ok.analysis = false; renderFoot(); }

    var s1 = section('风格总纲（套风格时喂给图像模型）');
    var sumTa = document.createElement('textarea');
    sumTa.className = 'sr-ta sr-ta-sm';
    sumTa.value = an.summary || '';
    sumTa.placeholder = '整套风格的总体描述';
    sumTa.addEventListener('input', function () { an.summary = sumTa.value; touched(); });
    s1.appendChild(sumTa);
    var ruleTa = document.createElement('textarea');
    ruleTa.className = 'sr-ta';
    ruleTa.value = (an.rules || []).join('\n');
    ruleTa.placeholder = '视觉规则，一行一条：底色 / 卡片材质 / 圆角描边阴影 / 标题字重与断句 / 强调色用法 / 图标与装饰 / 留白';
    ruleTa.addEventListener('input', function () { an.rules = normLines(ruleTa.value, 16, 120); touched(); });
    s1.appendChild(ruleTa);
    right.appendChild(s1);

    var s2 = section('组件样板（保留 ' + kept.length + ' / ' + (an.comps || []).length + '）');
    var list = el('div', 'sr-comps');
    (an.comps || []).forEach(function (c, i) {
      var row = el('div', 'sr-comp' + (c.id === an.selId ? ' is-sel' : '') + (c.keep === false ? ' is-off' : ''));
      var th = document.createElement('img');
      th.src = c.asset ? assetFileUrl(c.asset) : ASSET_1PX;
      th.alt = c.name;
      row.appendChild(th);
      var t = el('div', 'sr-comp-t');
      t.appendChild(el('b', null, (i + 1) + '. ' + c.name));
      t.appendChild(el('span', null, (COMP_TYPE_NAME[c.type] || c.type) + ' · ' + (TYPE_NAME[c.slot] || '楼层') + (c.manual ? ' · 手动框选' : '')));
      row.appendChild(t);
      row.addEventListener('click', function () { an.selId = c.id; render(); });
      var del = el('button', 'sr-comp-x', '删');
      del.type = 'button';
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        an.comps = (an.comps || []).filter(function (x) { return x.id !== c.id; });
        if (an.selId === c.id) an.selId = null;
        state.ok.analysis = false;
        render();
      });
      row.appendChild(del);
      list.appendChild(row);
    });
    if (!(an.comps || []).length) {
      list.appendChild(el('p', 'sr-hint', '还没有组件样板：点「重新分析」，或者点「手动框选组件」在左边长图上拖一个框。'));
    }
    s2.appendChild(list);

    var btnRow = el('div', 'sr-btnrow');
    var again = el('button', 'sr-btn', analysisBusy ? '正在分析…' : '重新分析');
    again.type = 'button';
    again.disabled = analysisBusy || !(state.src && state.src.uploaded);
    again.addEventListener('click', function () { runAnalysis(); });
    btnRow.appendChild(again);
    var drawBtn = el('button', 'sr-btn' + (an.draw ? ' is-on' : ''), an.draw ? '取消框选' : '手动框选组件');
    drawBtn.type = 'button';
    drawBtn.addEventListener('click', function () { an.draw = !an.draw; render(); });
    btnRow.appendChild(drawBtn);
    s2.appendChild(btnRow);
    right.appendChild(s2);

    var sel = null;
    (an.comps || []).forEach(function (c) { if (c.id === an.selId) sel = c; });
    if (sel) {
      var s3 = section('选中的组件：' + sel.name);
      s3.appendChild(checkRow('保留这个组件样板（不保留就不会存进风格）', sel.keep !== false, function (v) {
        sel.keep = v; state.ok.analysis = false; render();
      }));
      var nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.maxLength = 24;
      nameIn.value = sel.name;
      nameIn.addEventListener('input', function () { sel.name = nameIn.value; touched(); });
      s3.appendChild(f2('名称', nameIn));

      var typeSel = document.createElement('select');
      COMP_TYPES.forEach(function (t) {
        var o = document.createElement('option');
        o.value = t[0];
        o.textContent = t[1];
        if (t[0] === sel.type) o.selected = true;
        typeSel.appendChild(o);
      });
      typeSel.addEventListener('change', function () { sel.type = typeSel.value; touched(); });
      s3.appendChild(f2('类型', typeSel));

      var cIn = document.createElement('input');
      cIn.type = 'text';
      cIn.value = (sel.content || []).join(' / ');
      cIn.placeholder = '如：标题 / 三个数值 / 标签';
      cIn.addEventListener('input', function () {
        sel.content = normLines(String(cIn.value).split(/[\/、,，]/), 8, 60);
        touched();
      });
      s3.appendChild(f2('内容槽位', cIn));

      var vTa = document.createElement('textarea');
      vTa.value = (sel.visual || []).join('\n');
      vTa.placeholder = '视觉规则，一行一条';
      vTa.addEventListener('input', function () { sel.visual = normLines(vTa.value, 6, 120); touched(); });
      s3.appendChild(f2('视觉规则', vTa));

      /* 构图规则：以后灰稿的数据项个数可能和这张样板不一样，靠它决定怎么排 */
      var lay = normLayout(sel.layout);
      sel.layout = lay;
      var dIn = document.createElement('textarea');
      dIn.value = lay.dist || '';
      dIn.placeholder = '内容如何分布，如：三列等宽并排，每列指标名在上、数值居中、同比在下';
      dIn.addEventListener('input', function () { lay.dist = dIn.value; touched(); });
      s3.appendChild(f2('构图：内容分布', dIn));
      var xIn = document.createElement('textarea');
      xIn.value = lay.flex || '';
      xIn.placeholder = '哪些部分可增减、个数变了怎么改构图，如：列数随指标个数增减，少于 3 个改两列';
      xIn.addEventListener('input', function () { lay.flex = xIn.value; touched(); });
      s3.appendChild(f2('构图：可增减', xIn));
      var capBox = el('div', 'sr-f2');
      var mkNum = function (label, key, ph) {
        var w = document.createElement('label');
        w.className = 'sr-cap';
        var t = document.createElement('span');
        t.textContent = label;
        var n = document.createElement('input');
        n.type = 'number'; n.min = '0'; n.max = '99'; n.placeholder = ph;
        n.value = lay[key] || '';
        n.addEventListener('input', function () { lay[key] = Math.max(0, Math.round(Number(n.value) || 0)); touched(); });
        w.appendChild(t); w.appendChild(n);
        return w;
      };
      capBox.appendChild(mkNum('最少几项', 'min', '0'));
      capBox.appendChild(mkNum('最多几项', 'max', '0'));
      var rIn = document.createElement('input');
      rIn.type = 'text'; rIn.maxLength = 24; rIn.value = lay.ratio || '';
      rIn.placeholder = '推荐比例，如 3:2';
      rIn.addEventListener('input', function () { lay.ratio = rIn.value; touched(); });
      var rLab = document.createElement('label');
      rLab.className = 'sr-cap';
      var rT = document.createElement('span'); rT.textContent = '比例';
      rLab.appendChild(rT); rLab.appendChild(rIn);
      capBox.appendChild(rLab);
      s3.appendChild(f2('构图：容量与比例', capBox));
      s3.appendChild(el('p', 'sr-hint', '容量填 0 表示不限（正文 / 照片类）。灰稿数据项超出这个范围时，套风格会让你选拆成两个、换构图还是保留可编辑版。'));

      var pTa = document.createElement('textarea');
      pTa.value = sel.prompt || '';
      pTa.placeholder = '给图像模型的视觉提示词：只写画法，不许写具体文案和数字';
      pTa.addEventListener('input', function () { sel.prompt = pTa.value; touched(); });
      s3.appendChild(f2('提示词', pTa));
      right.appendChild(s3);
    }

    var s4 = section('确认');
    s4.appendChild(checkRow('我确认这份风格规范和组件样板（之后套风格就按它来美化灰稿）', state.ok.analysis, function (v) {
      state.ok.analysis = v; renderFoot();
    }));
    if (!kept.length) s4.appendChild(el('p', 'sr-hint', '至少保留一个组件样板才能保存。'));
    right.appendChild(s4);

    refs.right.appendChild(right);
  }

  /* 风格包里的 analysis：只存用户保留的组件；键名全部用 ASCII（服务端清洗只放行这种键） */
  function analysisPack() {
    var an = (state && state.analysis) || analysisState();
    var srcW = (state.src && state.src.w) || 1080;
    var srcH = (state.src && state.src.h) || 6420;
    return {
      v: 1,
      summary: txt(an.summary, 400),
      rules: normLines(an.rules, 16, 120),
      typeRules: (an.typeRules || []).slice(0, 16).map(function (t) {
        return { type: String(t.type || 'other'), rule: txt(t.rule, 160) };
      }),
      comps: keptComps().slice(0, 60).map(function (c) {
        return {
          id: String(c.id || ''),
          name: txt(c.name, 24),
          type: compTypeOk(c.type) ? c.type : 'other',
          slot: String(c.slot || 'normal'),
          box: { x: r4(c.box.x), y: r4(c.box.y), w: r4(c.box.w), h: r4(c.box.h) },
          ar: Math.round(((c.box.w * srcW) / Math.max(1, c.box.h * srcH)) * 1000) / 1000,
          content: normLines(c.content, 8, 60),
          visual: normLines(c.visual, 6, 120),
          layout: normLayout(c.layout),
          prompt: txt(c.prompt, 600),
          asset: String(c.asset || ''),
          assetUrl: String(c.assetUrl || '').slice(0, 200)
        };
      })
    };
  }

  /* 服务端对 replica 的清洗上限是 120 万字符（单串 16 万）。超了会直接拒存，
     所以保存前先自己量一遍：先砍分析里最不值钱的字段，还超就明说，不静默丢数据。 */
  var REPLICA_LIMIT = 1180000;
  var REPLICA_STR_LIMIT = 160000;

  function replicaSize(style) {
    try { return JSON.stringify(style.replica).length; } catch (e) { return Infinity; }
  }

  /* 找最长的那个字符串：服务端会把超过 16 万字符的串【静默截断】，楼层 HTML 被截一半就是坏样板 */
  function scanLongest(v, path, acc) {
    if (typeof v === 'string') {
      if (v.length > acc.len) { acc.len = v.length; acc.path = path; }
      return;
    }
    if (Array.isArray(v)) {
      v.forEach(function (x, i) { scanLongest(x, path + '[' + i + ']', acc); });
      return;
    }
    if (v && typeof v === 'object') {
      Object.keys(v).forEach(function (k) { scanLongest(v[k], path + '.' + k, acc); });
    }
  }

  function fitReplica(style) {
    var size = replicaSize(style);
    var an = style.replica.analysis;
    var trimmed = 0;
    if (size > REPLICA_LIMIT && an && an.comps) {
      an.comps.forEach(function (c) { if (c.prompt) { delete c.prompt; trimmed += 1; } });
      size = replicaSize(style);
      if (size > REPLICA_LIMIT) {
        an.comps.forEach(function (c) { if (c.visual) { delete c.visual; trimmed += 1; } });
        size = replicaSize(style);
      }
      if (size > REPLICA_LIMIT && an.typeRules) { delete an.typeRules; trimmed += 1; size = replicaSize(style); }
    }
    var acc = { len: 0, path: '' };
    scanLongest(style.replica, '', acc);
    return {
      ok: size <= REPLICA_LIMIT && acc.len <= REPLICA_STR_LIMIT,
      size: size, trimmed: trimmed,
      longest: acc.len, longestPath: acc.path,
      overSize: size > REPLICA_LIMIT,
      overStr: acc.len > REPLICA_STR_LIMIT
    };
  }

  /* --- 第 8 步：保存 --- */
  function renderStep8() {
    var left = el('div', 'sr-col-l');
    left.appendChild(el('div', 'sr-cap', '即将保存的风格，可上下滚动'));
    var box = el('div', 'sr-longbox');
    var stage = el('div', 'sr-stage');
    box.appendChild(stage);
    left.appendChild(box);
    refs.left.appendChild(left);
    mountFragParts(stage, unifiedParts(), unifiedH(), bgOf(state.bgOption).css, true);

    var right = el('div', 'sr-col-r');
    var kept = keptComps();
    var s0 = section('已确认的风格分析');
    s0.appendChild(el('p', 'sr-meta', '风格规范 ' + ((state.analysis && state.analysis.rules || []).length) + ' 条 · 组件样板 ' + kept.length + ' 个'));
    if (kept.length) {
      var thumbs = el('div', 'sr-swatches');
      kept.slice(0, 8).forEach(function (c) {
        var one = el('div', 'sr-sw');
        var dot = el('i');
        dot.style.background = '#eef2f8';
        one.appendChild(dot);
        one.appendChild(el('span', null, c.name + '（' + (COMP_TYPE_NAME[c.type] || c.type) + '）'));
        thumbs.appendChild(one);
      });
      s0.appendChild(thumbs);
    }
    s0.appendChild(el('p', 'sr-hint', '想改风格规范或组件样板，回到上一步「分析风格」。'));
    right.appendChild(s0);

    var s = section('风格信息');

    function field(label, node) {
      var f = el('label', 'sr-f');
      f.appendChild(el('span', null, label));
      f.appendChild(node);
      return f;
    }

    var nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.maxLength = 24;
    nameIn.value = state.name;
    nameIn.placeholder = '例如：深墨暖金';
    nameIn.addEventListener('input', function () { state.name = nameIn.value; refs.next.disabled = !canNext(); });
    s.appendChild(field('风格名称', nameIn));

    var descIn = document.createElement('input');
    descIn.type = 'text';
    descIn.maxLength = 80;
    descIn.value = state.desc;
    descIn.placeholder = '一句话说明适用场景';
    descIn.addEventListener('input', function () { state.desc = descIn.value; });
    s.appendChild(field('风格描述', descIn));

    var catSel = document.createElement('select');
    ['通用', '品牌', '研报', '投教', '路演'].forEach(function (c) {
      var o = document.createElement('option');
      o.value = c;
      o.textContent = c;
      if (c === state.category) o.selected = true;
      catSel.appendChild(o);
    });
    catSel.addEventListener('change', function () { state.category = catSel.value; });
    s.appendChild(field('分类', catSel));

    var badgeIn = document.createElement('input');
    badgeIn.type = 'text';
    badgeIn.maxLength = 12;
    badgeIn.value = state.badge;
    badgeIn.addEventListener('input', function () { state.badge = badgeIn.value; });
    s.appendChild(field('热点徽标', badgeIn));

    var saveBtn = el('button', 'sr-btn sr-btn-main', '保存风格');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', doSave);
    s.appendChild(saveBtn);
    s.appendChild(el('p', 'sr-hint', '保存后可在风格库随时套用到长图，也可以删除。'));

    right.appendChild(s);
    refs.right.appendChild(right);
  }

  function buildStyle() {
    var u = state.unify;
    function pack(st) {
      var o = pick(st.options, st.option);
      /* 楼层样板存完整文档（<!DOCTYPE html>…），下游按整份文档处理 */
      return {
        option: st.option,
        html: o ? o.html : '',
        h: o ? o.h : 0
      };
    }
    var hero = pick(state.hero.options, state.hero.option);
    var risk = pick(state.risk.options, state.risk.option);
    var bg = bgOf(state.bgOption);
    return {
      key: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: state.name,
      desc: state.desc,
      custom: true,
      tone: u.tokens.tone,
      accent: u.tokens.accent,
      surface: u.tokens.page,
      badge: state.badge,
      radius: u.radius,
      fontSet: u.fontSet,
      skin: u.skin,
      category: state.category,
      tokens: u.tokens,
      types: u.types,
      replica: {
        v: 2,
        src: { name: state.src.name, w: state.src.w, h: state.src.h },
        segs: state.segs.map(function (s) { return { id: s.id, type: s.type, y: s.y, h: s.h }; }),
        hero: { kind: (hero && hero.kind) || state.hero.mode || 'shot', prompt: state.hero.prompt, option: state.hero.option, html: hero ? hero.html : '', h: hero ? hero.h : 0, fontSpec: state.hero.fontSpec || null },
        hot: pack(state.hot),
        normal: pack(state.normal),
        risk: { option: state.risk.option, html: risk ? risk.html : '', h: risk ? risk.h : 0 },
        bg: { option: state.bgOption, css: bg.css },
        unified: {
          tokens: u.tokens, radius: u.radius, fontSet: u.fontSet, skin: u.skin,
          badge: state.badge, category: state.category, types: u.types
        },
        analysis: analysisPack()
      }
    };
  }

  function validColor(c) {
    return /^#([0-9a-fA-F]{3,8})$/.test(String(c || ''));
  }

  function doSave() {
    if (refs.saving) return;
    var name = String(state.name || '').trim();
    if (!name) { toast('请先填写风格名称'); return; }
    var u = state.unify;
    var keys = ['page', 'card', 'ink', 'sub', 'line', 'tone', 'accent'];
    for (var i = 0; i < keys.length; i++) {
      if (!validColor(u.tokens[keys[i]])) { toast('配色不完整，无法保存'); return; }
    }
    if (!u.types || !u.types.hero || !u.types.hot || !u.types.normal) { toast('楼层描述不完整，无法保存'); return; }
    /* 没分析过、没确认过、没留样板：一律不让存 —— 否则存下来的还是「只有色值」的老风格 */
    var an = state.analysis;
    if (!an || an.status !== 'done') { toast('先在第 7 步完成风格分析'); return; }
    if (!state.ok.analysis) { toast('请先在第 7 步勾选确认风格分析结果'); return; }
    if (!keptComps().length) { toast('至少保留一个组件样板才能保存'); return; }

    var style = buildStyle();
    var fit = fitReplica(style);
    if (fit.overStr) {
      toast('有一份楼层样板太长（约 ' + Math.round(fit.longest / 10000) + ' 万字符，单份上限 16 万），' +
        '直接存会被截断成坏样板。请回楼层步骤点「让 AI 重出一次」换一版更精简的。');
      return;
    }
    if (fit.overSize) {
      toast('风格数据太大（约 ' + Math.round(fit.size / 10000) + ' 万字符，上限 118 万），没保存。' +
        '请回上一步删掉几个不用的组件样板，或回楼层步骤选一版更精简的样板。');
      return;
    }
    refs.saving = true;
    refs.next.disabled = true;
    var label0 = refs.next.textContent;
    refs.next.textContent = '正在渲染参考图…';
    withFloorRefs(style).then(function (s) {
      refs.next.textContent = '正在保存…';
      return postJson('/api/push/styles', { style: s });
    }).then(function () {
      refs.saving = false;
      refs.next.textContent = label0;
      close();
      toast('风格「' + name + '」已保存');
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
      refs.saving = false;
      refs.next.textContent = label0;
      refs.next.disabled = !canNext();
      toast('保存失败：' + e.message);
    });
  }

  /* ================= 7) 打开弹窗 ================= */

  function close() {
    /* 关掉全屏向导 = 立刻停掉一切后台任务，把控制权还给平台。
       以前只删 DOM，请求还在跑、floorBusy 还卡着，用户以为"取消不了 / 被锁死"。 */
    sessionSeq += 1;                       /* 作废所有异步回调（含楼层轮询、定夺弹窗） */
    currentFit = null;
    try { if (activeAskClose) activeAskClose(null); } catch (e) {}  /* 收掉逐块定夺弹窗 */
    activeAskClose = null;
    /* 兜底：不管从哪条路退出，把还挂在 body 上的定夺弹窗一律清掉。
       弹窗是挂在 document.body 上的，向导自己的遮罩删掉并不会带走它。 */
    try {
      var leftovers = document.querySelectorAll('.cs-vd-mask[data-sr-ask], .cs-vd-mask.sr-vd-mask');
      for (var li = 0; li < leftovers.length; li += 1) {
        if (leftovers[li].parentNode) leftovers[li].parentNode.removeChild(leftovers[li]);
      }
    } catch (e2) {}
    try { if (activeAc) activeAc.abort(); } catch (e) {}   /* 中断正在跑的 AI 请求 */
    activeAc = null;
    if (activeBusy && activeBusy.parentNode) activeBusy.parentNode.removeChild(activeBusy);
    activeBusy = null;
    floorBusy = false;                     /* 关键：不清的话重开后所有按钮还是 disabled */
    analysisBusy = false;
    try { if (drawCleanup) drawCleanup(); } catch (e3) {}   /* 收掉手动框选的鼠标监听 */
    drawCleanup = null;
    if (state) {
      ['hot', 'normal', 'risk'].forEach(function (k) {
        if (state[k]) state[k].needAsk = false;   /* 停掉待定夺轮询 */
      });
    }
    killFloorCtl();                        /* 销毁编辑画布，释放 iframe */
    if (refs && refs.mask && refs.mask.parentNode) refs.mask.parentNode.removeChild(refs.mask);
    refs = null;
  }

  function open() {
    if (refs && refs.mask) return;
    sessionSeq += 1;                       /* 新的一代向导：旧的异步回调一律失效 */
    floorBusy = false;
    activeAc = null;
    activeBusy = null;
    activeAskClose = null;
    try {
      var stale = document.querySelectorAll('.cs-vd-mask[data-sr-ask], .cs-vd-mask.sr-vd-mask');
      for (var si = 0; si < stale.length; si += 1) {
        if (stale[si].parentNode) stale[si].parentNode.removeChild(stale[si]);
      }
    } catch (e) {}
    state = freshState();
    renderedStep = 0;

    var mask = el('div', 'sl-mask sr-mask');
    var modal = el('div', 'sl-modal is-wide sr-modal');

    var head = el('div', 'sl-modal-head');
    head.appendChild(el('b', null, '风格复刻'));
    head.appendChild(el('span', null, '发一张长图，按楼层（头图 / 热点 / 普通 / 风险）分别复刻，统一成一套风格，再拆出「风格规范 + 组件级视觉样板」'));
    var x = el('button', 'sl-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', '关闭');
    x.addEventListener('click', close);
    head.appendChild(x);

    var body = el('div', 'sl-modal-body');
    var steps = el('div', 'sr-steps');
    var panes = el('div', 'sr-panes');
    var left = el('div', 'sr-pane-l');
    var right = el('div', 'sr-pane-r');
    panes.appendChild(left);
    panes.appendChild(right);
    body.appendChild(steps);
    body.appendChild(panes);

    var foot = el('div', 'sl-modal-foot');
    var cancel = el('button', 'sr-btn sr-btn-ghost', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', close);
    var prev = el('button', 'sr-btn', '上一步');
    prev.type = 'button';
    /* 上下步的跳转由 renderFoot() 每次渲染时重绑（要跳过没开的步骤），这里不再监听 */
    var next = el('button', 'sr-btn sr-btn-main', '下一步');
    next.type = 'button';
    foot.appendChild(cancel);
    foot.appendChild(prev);
    foot.appendChild(next);

    modal.appendChild(head);
    modal.appendChild(body);
    modal.appendChild(foot);
    mask.appendChild(modal);
    document.body.appendChild(mask);

    refs = { mask: mask, modal: modal, steps: steps, left: left, right: right, prev: prev, next: next, saving: false };

    window.addEventListener('resize', function () { if (currentFit) currentFit(); });

    loadBusy(function () {
      /* 打开弹窗只铺示例骨架，不调真模型：第 1 步等用户选图后才真识别，
         第 2 / 6 步进入该步时才开始花钱（见 autoRunStep）。 */
      try {
        state.segs = MOCK.segments().segs;
        state.src.url = buildSrcSvg(state.segs);
        var h = MOCK.hero();
        state.hero.prompt = h.prompt;
        state.hero.options = h.options;
        state.hero.option = h.options[0].id;
        state.hero.ai = null;
        /* 桩模式铺示例骨架；真模式下楼层与风险提示一律留空，等 AI 跑出来再显示，
           免得把示例当成复刻结果。桩骨架是片段，包成完整文档才能挂 FreeReplica。 */
        ['hot', 'normal', 'risk'].forEach(function (k) {
          state[k] = floorState();
          if (!stubOn()) return;
          var parts = k === 'risk'
            ? [MOCK.risk().options[0]]
            : (function () {
                var f = MOCK.floor({ kind: k });
                return [f.card.options[0], f.text.options[0], f.img.options[0]];
              })();
          var hh = parts.reduce(function (s, x) { return s + (x.h || 0); }, 0);
          state[k].options = [{
            id: 'a', label: '第 1 版', desc: '桩模式示例', h: hh,
            html: docOf(parts.map(function (x) { return x.html; }))
          }];
          state[k].H = hh;
        });
        state.unify = MOCK.unify();
        state.unify.ai = null;
        state.bgOption = 'a';
        state.badge = state.unify.badge;
        state.category = state.unify.category;
        render();
      } catch (e) {
        toast('初始化失败：' + e.message);
        close();
      }
    });
  }

  /* 载入时同步一次开关：地址里显式写了 replica=1 / replica=0 就记到本机，
     其它情况只读不写。开关关闭时除了这一行读写，本模块不做任何事。 */
  try { replicaOn(); } catch (e) {}

  window.StyleReplica = {
    enabled: replicaOn, open: open, stub: stubOn,
    /* 仅供离线自测与排查用：读写内部状态、重画、走一遍「换图重置」 */
    _dbg: function () {
      return {
        state: function () { return state; },
        render: render, go: go, resetForNewImage: resetForNewImage,
        activeSteps: activeSteps, draftSegments: draftSegments
      };
    }
  };
})();
