/* 组件创造工作区
   全屏独立新增层，不改动组件库原有编辑器：
   - 文字生成 / 图片复刻 / 改造现有 / 手工搭建 四种模式，各自保留草稿
   - 中间用 PushRender 把 IR 渲染成 1080 预览（不依赖已保存组件，也不碰真实画布）
   - IR 统一 {"name","canvas":{"w","h"},"blocks":[elements|chart]}
   - 保存按组件库 /api/complib 的 payload 规则新建，不覆盖原件 */
(function () {
  'use strict';
  if (window.CompStudio) return;
  if (document.getElementById('compStudio')) return;

  var T = window.PushTpl;
  var R = window.PushRender;

  /* ============================== 常量 ============================== */
  var CFG_KEY = 'complib.studio.cfg.v1';
  var WEIGHTS = [400, 500, 600, 700, 800];
  var FONTS = ['yahei', 'pingfang', 'song', 'kai', 'mono'];
  var ALIGNS = ['left', 'center', 'right'];
  var EL_TYPES = ['text', 'num', 'tag', 'bar', 'line', 'img'];
  /* 引擎原生支持的图型（与 free-replica.js 的 CHART_TYPES 保持一致）。
     新增四种都是 ECharts 5.6 完整包里已有的 series，不需要额外引库。 */
  var CHART_TYPES = ['bar', 'line', 'area', 'hbar', 'pie', 'doughnut', 'rose', 'treemap', 'funnel', 'radar', 'gauge'];
  /* 只吃一个系列的图型：饼 / 环形 / 玫瑰 / 漏斗 / 树图 / 仪表盘 */
  function singleSeriesType(t) {
    return t === 'pie' || t === 'doughnut' || t === 'rose' ||
      t === 'funnel' || t === 'treemap' || t === 'gauge';
  }
  var MODES = [
    { key: 'text', name: '文字生成', hint: '从一句需求生成结构大纲与完整组件' },
    { key: 'image', name: '图片复刻', hint: '上传设计稿，AI 还原成可自由拖动、改字的版式' },
    { key: 'remix', name: '改造现有', hint: '以组件库已有组件为基底，按指令改版' },
    { key: 'manual', name: '手工搭建', hint: '图表工坊 / 图片转化 / 整层版式等原有入口' }
  ];
  var STYLES = {
    steady: { name: '稳健数据风', desc: '白底为主，深蓝与红色数字强调，细线分隔，整体规整克制' },
    clean: { name: '清爽白底', desc: '大面积留白，浅灰底卡片，深灰正文，只用一个蓝色做强调' },
    gradient: { name: '渐变强调', desc: '浅蓝到白色渐变底色，强调块用渐变蓝，圆角偏大' },
    dark: { name: '深色质感', desc: '深墨蓝 #151B23 底色，浅色文字，金色与蓝色做强调' },
    brand: { name: '品牌蓝', desc: '品牌蓝 #2F66F5 主色，浅蓝 #EEF4FF 辅助底色，白底承载' }
  };
  var STYLE_KEYS = ['steady', 'clean', 'gradient', 'dark', 'brand'];
  var MODE_NAME = {};
  MODES.forEach(function (m) { MODE_NAME[m.key] = m.name; });

  /* ============================== 配置 ============================== */
  function loadCfg() {
    var def = {
      visionModel: '视觉模型：沿用「AI 配置」里的多模态文本模型（需支持图片输入）',
      textModel: '文本模型：沿用「AI 配置」里的文本模型，用于大纲、IR 与微调',
      maxRounds: 4,
      threshold: 0.82,
      stepTimeout: 90,
      selfCheck: true
    };
    try {
      var raw = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        Object.keys(def).forEach(function (k) {
          if (raw[k] != null) def[k] = raw[k];
        });
      }
    } catch (e) { /* 忽略损坏的本地配置 */ }
    def.maxRounds = clampNum(def.maxRounds, 1, 10, 4);
    def.threshold = clampNum(def.threshold, 0.3, 0.99, 0.82);
    def.stepTimeout = clampNum(def.stepTimeout, 10, 300, 90);
    def.selfCheck = def.selfCheck !== false;
    return def;
  }
  var cfg = loadCfg();
  function saveCfg() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { /* 本地存储不可用时忽略 */ }
  }

  /* ============================== 工具 ============================== */
  function h(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }
  function btn(cls, txt, fn) {
    var b = h('button', cls, txt);
    b.type = 'button';
    if (fn) b.addEventListener('click', fn);
    return b;
  }
  function clampNum(v, min, max, dft) {
    var n = Number(v);
    if (!isFinite(n)) n = dft;
    return Math.max(min, Math.min(max, n));
  }
  function toast(msg) {
    if (window.UI && typeof UI.toast === 'function') return UI.toast(msg);
    var t = h('div', 'cs-toast', msg);
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); }, 1800);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2400);
  }
  async function api(path, opt) {
    var o = opt || {};
    var init = { method: o.method || 'GET', headers: {} };
    if (o.body != null) {
      init.headers['Content-Type'] = 'application/json; charset=utf-8';
      init.body = JSON.stringify(o.body);
    }
    var res = await fetch(path, init);
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || ('请求失败 ' + res.status));
    }
    return data;
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function clone(o) { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return null; } }
  function hexOk(v) { return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(v || '')); }
  function normHex(v) {
    var s = String(v || '').trim();
    if (!hexOk(s)) return '';
    if (s.length === 4) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return s.toUpperCase();
  }
  function hexOr(v, dft) { return normHex(v) || dft || ''; }
  function str(v, max) { return String(v == null ? '' : v).slice(0, max || 800); }

  function toDataUrl(url) {
    return fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
      return new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onerror = function () { reject(new Error('读取图片失败')); };
        fr.onload = function () { resolve(String(fr.result)); };
        fr.readAsDataURL(b);
      });
    });
  }

  /* ============================== IR 校验 ============================== */
  function extractJson(text) {
    var s = String(text || '').replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '').trim();
    var m = /\{[\s\S]*\}/.exec(s);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (e) { return null; }
  }

  function normElement(e) {
    if (!e || typeof e !== 'object') return null;
    var t = EL_TYPES.indexOf(String(e.t || '')) >= 0 ? String(e.t) : 'text';
    var o = { t: t };
    o.v = str(e.v, 800).trim();
    if (t !== 'line' && t !== 'img' && !o.v) return null;
    if (t === 'img') {
      o.src = str(e.src, 2000);
      o.alt = str(e.alt, 200);
      o.radius = Math.round(clampNum(e.radius, 0, 40, 12));
      if (!o.src && !o.alt) return null;
      o.w = Math.round(clampNum(e.w, 0, 100, 100));
      o.align = ALIGNS.indexOf(String(e.align || '')) >= 0 ? String(e.align) : 'left';
      return o;
    }
    if (t === 'line') {
      o.thick = Math.round(clampNum(e.thick, 1, 12, 2));
      o.color = hexOr(e.color, '#E4E8EF');
      o.dashed = !!e.dashed;
      o.w = Math.round(clampNum(e.w, 0, 100, 100));
      return o;
    }
    if (t === 'bar') {
      o.n = Math.round(clampNum(e.n, 0, 100, 60));
      o.color = hexOr(e.color, '#4A90E2');
      o.size = Math.round(clampNum(e.size, 8, 200, 18));
      o.w = Math.round(clampNum(e.w, 0, 100, 100));
      o.align = ALIGNS.indexOf(String(e.align || '')) >= 0 ? String(e.align) : 'left';
      return o;
    }
    o.size = Math.round(clampNum(e.size, 8, 200, t === 'num' ? 64 : (t === 'tag' ? 17 : 30)));
    o.weight = WEIGHTS.indexOf(Number(e.weight)) >= 0 ? Number(e.weight) : (t === 'num' ? 800 : 600);
    if (FONTS.indexOf(String(e.font || '')) >= 0) o.font = String(e.font);
    o.color = hexOr(e.color, t === 'num' ? '#E8453C' : (t === 'tag' ? '#3C6FB0' : '#1F2329'));
    o.align = ALIGNS.indexOf(String(e.align || '')) >= 0 ? String(e.align) : 'left';
    o.w = Math.round(clampNum(e.w, 0, 100, 100));
    if (t === 'text') {
      o.lh = Math.round(clampNum(e.lh, 1, 3, 1.55) * 100) / 100;
      o.pad = Math.round(clampNum(e.pad, 0, 64, 0));
      o.radius = Math.round(clampNum(e.radius, 0, 40, 0));
      if (hexOk(e.bg)) o.bg = normHex(e.bg);
    }
    if (t === 'tag') {
      o.radius = Math.round(clampNum(e.radius, 0, 999, 999));
      o.bg = hexOr(e.bg, '#EEF4FF');
    }
    return o;
  }

  function normChart(c) {
    if (!c || typeof c !== 'object') return null;
    var type = CHART_TYPES.indexOf(String(c.chartType || '')) >= 0 ? String(c.chartType) : 'bar';
    var cats = Array.isArray(c.categories) ? c.categories.slice(0, 20).map(function (x) { return str(x, 40).trim(); }) : [];
    var seriesIn = Array.isArray(c.series) ? c.series.slice(0, 4) : [];
    var maxLen = 0;
    seriesIn.forEach(function (s) {
      var n = s && Array.isArray(s.values) ? s.values.length : 0;
      if (n > maxLen) maxLen = n;
    });
    if (!cats.length && maxLen) {
      for (var i = 0; i < maxLen; i++) cats.push('分类' + (i + 1));
    }
    cats = cats.filter(function (x) { return x !== ''; });
    if (!cats.length) return null;
    var series = seriesIn.map(function (s, i) {
      var one = {
        name: str(s && s.name, 24).trim() || ('系列' + (i + 1)),
        values: cats.map(function (_, j) {
          var v = s && Array.isArray(s.values) ? s.values[j] : 0;
          var n = Number(v);
          return isFinite(n) ? n : 0;
        }),
        color: hexOk(s && s.color) ? normHex(s.color) : ''
      };
      if (s && Array.isArray(s.colors) && s.colors.length) {
        one.colors = s.colors.map(function (x) { return hexOk(x) ? normHex(x) : ''; });
      }
      return one;
    });
    if (!series.length) series = [{ name: '数值', values: cats.map(function () { return 0; }), color: '' }];
    /* 样式参数：模型从原图读出来，图表层照着画，这样「数据能改」和「样子像原图」不打架 */
    var stIn = c && c.style && typeof c.style === 'object' ? c.style : {};
    function sNum(k, lo, hi) {
      var v = stIn[k];
      if (v == null || v === '') return null;
      var n = Number(v);
      if (!isFinite(n)) return null;
      return Math.max(lo, Math.min(hi, n));
    }
    var grad = String(stIn.grad || '').toLowerCase();
    if (grad !== 'linear' && grad !== 'radial') grad = '';
    var labelPos = String(stIn.labelPos || '').toLowerCase();
    if (labelPos !== 'inside' && labelPos !== 'outside') labelPos = '';
    return {
      chartType: type,
      title: str(c.title, 60).trim(),
      categories: cats,
      series: series,
      unit: str(c.unit, 12).trim(),
      style: {
        radius: sNum('radius', 0, 40),
        gap: sNum('gap', 0, 20),
        grad: grad,
        gradTo: hexOk(stIn.gradTo) ? normHex(stIn.gradTo) : '',
        shadow: sNum('shadow', 0, 40),
        labelPos: labelPos,
        labelSize: sNum('labelSize', 6, 40),
        labelColor: hexOk(stIn.labelColor) ? normHex(stIn.labelColor) : '',
        labelLine: sNum('labelLine', 0, 40),
        inner: sNum('inner', 0.1, 0.9),
        ellipse: !!stIn.ellipse
      }
    };
  }

  function sanitizeIR(raw, fallbackName) {
    var errors = [];
    if (!raw || typeof raw !== 'object') return { ok: false, errors: ['模型返回的不是 JSON 对象'] };
    var ir = {
      name: (str(raw.name, 40).trim() || String(fallbackName || '未命名组件')).slice(0, 40),
      canvas: {
        w: Math.round(clampNum(raw.canvas && raw.canvas.w, 320, 2160, 1080)),
        h: Math.round(clampNum(raw.canvas && raw.canvas.h, 0, 4000, 0))
      },
      blocks: []
    };
    var src = Array.isArray(raw.blocks) ? raw.blocks : [];
    src.forEach(function (b) {
      if (!b || typeof b !== 'object') return;
      if (b.type === 'chart') {
        var ch = normChart(b.chart || b);
        if (ch) ir.blocks.push({ type: 'chart', chart: ch });
        else errors.push('丢弃了一个没有分类或数值的图表块');
        return;
      }
      var els = [];
      (Array.isArray(b.elements) ? b.elements : []).forEach(function (e) {
        var o = normElement(e);
        if (o) els.push(o);
      });
      if (!els.length) { errors.push('丢弃了一个没有有效元素的内容块'); return; }
      ir.blocks.push({
        type: 'elements',
        bg: hexOr(b.bg, ''),
        pad: Math.round(clampNum(b.pad, 0, 64, 24)),
        gap: Math.round(clampNum(b.gap, 0, 48, 12)),
        radius: Math.round(clampNum(b.radius, 0, 40, 16)),
        elements: els
      });
    });
    if (!ir.blocks.length) {
      errors.push('没有任何可用的内容块');
      return { ok: false, errors: errors };
    }
    return { ok: true, ir: ir, errors: errors };
  }

  /* ============================== IR → 组件块 ============================== */
  function irToBlocks(ir) {
    var out = [];
    (ir && ir.blocks || []).forEach(function (b, i) {
      if (!b) return;
      var id = 'csb' + i;
      if (b.type === 'chart') {
        var conv = chartBlock(b.chart);
        if (conv) out.push({ id: id, tpl: conv.tpl, span: 100, content: conv.content, bind: {}, style: {} });
        return;
      }
      var els = Array.isArray(b.elements) ? b.elements : [];
      if (!els.length) return;
      out.push({
        id: id, tpl: 'free-canvas', span: 100, bind: {}, style: {},
        content: {
          pad: b.pad != null ? b.pad : 24,
          gap: b.gap != null ? b.gap : 12,
          bg: b.bg || '',
          radius: b.radius != null ? b.radius : 16,
          elements: clone(els) || []
        }
      });
    });
    return out;
  }

  function chartBlock(ch) {
    if (!ch || !ch.categories || !ch.categories.length) return null;
    var cats = ch.categories;
    var series = ch.series && ch.series.length ? ch.series : [{ name: '数值', values: cats.map(function () { return 0; }) }];
    var unit = ch.unit || '';
    var st = ch.style || {};
    /* 样式属性串：老模板（chart-bar / line / donut）不认这些，交给自由版式渲染时带上 */
    function styleAttrs() {
      var out = '';
      var map = [
        ['data-chart-radius', st.radius], ['data-chart-gap', st.gap],
        ['data-chart-grad', st.grad], ['data-chart-gradto', st.gradTo],
        ['data-chart-shadow', st.shadow], ['data-chart-label', st.labelPos],
        ['data-chart-labelsize', st.labelSize], ['data-chart-labelcolor', st.labelColor],
        ['data-chart-labelline', st.labelLine], ['data-chart-inner', st.inner]
      ];
      for (var i = 0; i < map.length; i += 1) {
        if (map[i][1] != null && map[i][1] !== '') {
          out += ' ' + map[i][0] + '="' + String(map[i][1]).replace(/"/g, '&quot;') + '"';
        }
      }
      if (st.ellipse) out += ' data-chart-ellipse="1"';
      return out;
    }
    /* 新增的四种图型（玫瑰 / 树图 / 漏斗 / 雷达 / 仪表盘）老模板里没有对应实现，
       统一走自由版式：生成一个带 data-chart-* 的节点，free-replica 会用引擎画出来，
       样式参数也能一起带上，不受老模板限制。 */
    if (ch.chartType === 'rose' || ch.chartType === 'treemap' || ch.chartType === 'funnel' ||
      ch.chartType === 'radar' || ch.chartType === 'gauge') {
      var sJson = series.map(function (s) {
        var one = { name: s.name || '数值', values: s.values.map(function (v) { return Number(v) || 0; }) };
        if (hexOk(s.color)) one.color = normHex(s.color);
        if (Array.isArray(s.colors) && s.colors.length) one.colors = s.colors.slice();
        return one;
      });
      var node = '<div data-k="chart-1" data-role="chart" data-chart-type="' + ch.chartType + '"' +
        (ch.title ? ' data-chart-title="' + String(ch.title).replace(/"/g, '&quot;') + '"' : '') +
        (unit ? ' data-chart-unit="' + String(unit).replace(/"/g, '&quot;') + '"' : '') +
        ' data-chart-cats=\'' + JSON.stringify(cats).replace(/'/g, '&#39;') + '\'' +
        ' data-chart-series=\'' + JSON.stringify(sJson).replace(/'/g, '&#39;') + '\'' +
        styleAttrs() +
        ' style="position:absolute;left:24px;top:24px;width:1032px;height:520px"></div>';
      return {
        tpl: 'free-html',
        content: {
          html: '<div data-fr-root="1" style="position:relative;overflow:hidden;width:1080px;height:568px;' +
            'box-sizing:border-box;background:#FFFFFF">' + node + '</div>',
          w: 1080, h: 568
        }
      };
    }
    if (ch.chartType === 'pie' || ch.chartType === 'doughnut') {
      return {
        tpl: 'chart-donut',
        content: {
          title: ch.title || '', unit: unit || '%', callouts: [], h: 520,
          rows: cats.map(function (c, i) {
            return { name: c, value: Number(series[0].values[i]) || 0 };
          })
        }
      };
    }
    var rows = cats.map(function (c, i) {
      return { name: c, values: series.map(function (s) { return Number(s.values[i]) || 0; }), note: '' };
    });
    var labels = series.map(function (s) { return s.name || '数值'; });
    if (ch.chartType === 'line' || ch.chartType === 'area') {
      return {
        tpl: 'chart-line',
        content: { title: ch.title || '', unit: unit || '', series: labels, rows: rows, h: 420 }
      };
    }
    return {
      tpl: 'chart-bar',
      content: {
        title: ch.title || '', unit: unit || '%', series: labels, rows: rows,
        cols_note: '', horizontal: ch.chartType === 'hbar' ? 1 : 0, style: 'label', tri: '',
        colors: series.map(function (s) { return hexOk(s.color) ? normHex(s.color) : ''; }).filter(Boolean),
        h: 440
      }
    };
  }

  /* ============================== 组件 → IR ============================== */
  function blockToIR(tpl, content) {
    var c = content && typeof content === 'object' ? content : {};
    if (tpl === 'free-canvas') {
      var els = [];
      (Array.isArray(c.elements) ? c.elements : []).forEach(function (e) {
        var o = normElement(e);
        if (o) els.push(o);
      });
      return els.length ? {
        type: 'elements', bg: hexOr(c.bg, ''), pad: clampNum(c.pad, 0, 64, 24),
        gap: clampNum(c.gap, 0, 48, 12), radius: clampNum(c.radius, 0, 40, 16), elements: els
      } : null;
    }
    if (tpl === 'chart-bar' || tpl === 'chart-line' || tpl === 'chart-donut') {
      var rows = Array.isArray(c.rows) ? c.rows : [];
      if (!rows.length) return null;
      var isDonut = tpl === 'chart-donut';
      var ch = {
        chartType: isDonut ? 'doughnut' : (tpl === 'chart-line' ? 'line' : (c.horizontal ? 'hbar' : 'bar')),
        title: c.title || '', unit: c.unit || '',
        categories: rows.map(function (r) { return r.name || ''; }),
        series: isDonut
          ? [{ name: '占比', values: rows.map(function (r) { return Number(r.value) || 0; }), color: '' }]
          : (Array.isArray(c.series) ? c.series : ['数值']).map(function (name, i) {
            return {
              name: name,
              values: rows.map(function (r) { var vv = r.values && r.values[i]; return Number(vv) || 0; }),
              color: Array.isArray(c.colors) && hexOk(c.colors[i]) ? normHex(c.colors[i]) : ''
            };
          })
      };
      var nc = normChart(ch);
      return nc ? { type: 'chart', chart: nc } : null;
    }
    /* 其他原子组件：把常见文字字段抽成自由画布元素，保证在 IR 里可继续编辑 */
    var out = [];
    function pushText(v, size, weight) {
      var s = str(v, 300).trim();
      if (!s) return;
      out.push({ t: 'text', v: s, size: size, weight: weight, color: '#1F2329', align: 'left', w: 100, lh: 1.55 });
    }
    pushText(c.kicker || c.kick, 18, 500);
    pushText(c.title, 36, 800);
    pushText(c.text || c.desc || c.body, 24, 400);
    pushText(c.by || c.note, 18, 400);
    var tags = Array.isArray(c.tags) ? c.tags : [];
    tags.slice(0, 6).forEach(function (t) {
      var s = str(t, 20).trim();
      if (s) out.push({ t: 'tag', v: s, size: 17, color: '#3C6FB0', bg: '#EEF4FF', radius: 999, align: 'left', w: 100 });
    });
    if (!out.length) return null;
    return { type: 'elements', bg: '', pad: 24, gap: 12, radius: 16, elements: out };
  }

  function ownDoc(item) {
    if (!item) return { floors: [] };
    if (item.kind === 'floor') {
      var blocks = Array.isArray(item.blocks) && item.blocks.length ? item.blocks
        : (Array.isArray(item.floors) && item.floors[0] ? (item.floors[0].blocks || []) : []);
      return {
        floors: [{
          id: 'cs-doc', tpl: item.shell || 'floor-card', preset: item.preset || '', freq: 'mid', lock: false,
          blocks: blocks.map(function (b) { return { id: b.id, tpl: b.tpl, span: b.span || 100, content: b.content || {}, bind: b.bind || {}, style: b.style || {} }; })
        }]
      };
    }
    return {
      floors: [{
        id: 'cs-doc', tpl: 'floor-plain', preset: '', freq: 'mid', lock: false,
        blocks: [{ id: item.id || 'cs-one', tpl: item.tpl, span: item.span || 100, content: item.content || {}, bind: item.bind || {}, style: item.style || {} }]
      }]
    };
  }

  function itemToIR(item) {
    var doc = null;
    try {
      if (window.CompLib && typeof CompLib.docOf === 'function') doc = CompLib.docOf(item);
    } catch (e) {
      /* docOf 的整层分支依赖内部函数，失败时退回本地转换，避免工作区被卡住 */
      doc = null;
    }
    if (!doc || !Array.isArray(doc.floors)) doc = ownDoc(item);
    var blocks = [];
    (doc.floors || []).forEach(function (f) {
      (f.blocks || []).forEach(function (b) {
        var irb = blockToIR(b.tpl, b.content);
        if (irb) blocks.push(irb);
      });
    });
    return {
      name: (item && item.name ? String(item.name).slice(0, 40) : '未命名组件'),
      canvas: { w: 1080, h: 0 },
      blocks: blocks
    };
  }

  /* ============================== 渲染 ============================== */
  function docOfIR(ir) {
    var blocks = irToBlocks(ir);
    return {
      floors: [{
        id: 'cs-studio-floor', tpl: 'floor-card', preset: '', freq: 'mid', lock: false, blocks: blocks
      }]
    };
  }

  function renderInto(host, ir, width, raw) {
    if (!host || !R || typeof R.renderPage !== 'function' || !ir) return null;
    R.disposeCharts(host);
    host.innerHTML = '';
    var stage = h('div', 'cs-pv-stage');
    stage.style.width = '1080px';
    stage.style.transformOrigin = 'top left';
    var page = h('div', 'push-page');
    stage.appendChild(page);
    host.appendChild(stage);
    try {
      R.renderPage(page, docOfIR(ir), { editing: false });
    } catch (e) {
      host.appendChild(h('div', 'cs-stage-error', '渲染失败：' + (e && e.message ? e.message : e)));
      return null;
    }
    var pageH = page.scrollHeight || page.offsetHeight || 160;
    if (raw) {
      stage.style.height = pageH + 'px';
      host.style.height = pageH + 'px';
      return { page: page, stage: stage, height: pageH, scale: 1 };
    }
    var scale = Math.max(0.05, Math.min(1.6, width / 1080));
    stage.style.transform = 'scale(' + scale + ')';
    stage.style.height = Math.round(pageH * scale) + 'px';
    var usedW = 1080 * scale;
    if (usedW < width) stage.style.marginLeft = Math.round((width - usedW) / 2) + 'px';
    host.style.height = Math.round(pageH * scale) + 'px';
    function remeasure() {
      var ph = page.scrollHeight || page.offsetHeight || 0;
      if (!ph) return;
      var out = Math.round(ph * scale);
      host.style.height = out + 'px';
      stage.style.height = out + 'px';
    }
    var imgs = page.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      if (imgs[i].complete) continue;
      imgs[i].addEventListener('load', remeasure);
      imgs[i].addEventListener('error', remeasure);
    }
    if (window.requestAnimationFrame) window.requestAnimationFrame(remeasure);
    return { page: page, stage: stage, height: pageH, scale: scale };
  }

  /* ========================= 手工搭建（复用推产品编辑器） ========================= */
  /* 手工搭建不再自己画一套预览，而是把 push/editor.js 的交互内核挂进来：
     选中、小手拖拽、组件工具条、属性面板、富文本排版、撤销重做全部与原编辑器一致。 */

  function blankManualDoc() {
    return {
      meta: {},
      floors: [{ id: 'cs-mf1', tpl: 'floor-card', preset: '', freq: 'mid', lock: false, blocks: [] }]
    };
  }

  function manualDoc() {
    var m = cur();
    if (!m.doc || !Array.isArray(m.doc.floors) || !m.doc.floors.length) {
      m.doc = m.ir ? docOfIR(m.ir) : blankManualDoc();
      if (!m.doc.meta) m.doc.meta = {};
    }
    return m.doc;
  }

  /* doc → IR 只作为保存 / 缩略图的投影；编辑过程中以 doc 为准 */
  function irOfDoc(doc) {
    var blocks = [];
    ((doc && doc.floors) || []).forEach(function (f) {
      (f.blocks || []).forEach(function (b) {
        var irb = blockToIR(b.tpl, b.content);
        if (irb) blocks.push(irb);
      });
    });
    return {
      name: (cur().ir && cur().ir.name) || '未命名组件',
      canvas: { w: 1080, h: 0 },
      blocks: blocks
    };
  }

  function resizeManualStage() {
    if (!manual.mounted || !manual.scale || !manual.frame) return;
    var wrapW = (S.refs.stageWrap && S.refs.stageWrap.clientWidth) || 900;
    var avail = Math.max(320, Math.min(1040, wrapW - 56));
    var s = Math.max(0.18, Math.min(1, avail / 1080));
    var pageH = (manual.page && (manual.page.scrollHeight || manual.page.offsetHeight)) || 600;
    manual.scale.style.transform = 'scale(' + s + ')';
    manual.frame.style.width = Math.round(1080 * s) + 'px';
    manual.frame.style.height = Math.round(pageH * s) + 'px';
    if (S.refs.stage) S.refs.stage.style.height = Math.round(pageH * s) + 'px';
    if (window.PushRender) {
      try { window.PushRender.resizeCharts(); } catch (e) { /* 图表还没挂载完就跳过 */ }
    }
  }

  function mountManualEditor() {
    var E = window.PushEditor;
    var host = S.refs.stage;
    if (!E || !window.PushTpl || !host) return false;
    if (manual.mounted) { resizeManualStage(); return true; }

    host.innerHTML = '';
    host.classList.add('is-edit');
    var stage = h('div', 'cs-edit-stage');
    var frame = h('div', 'push-frame');
    var scale = h('div', 'push-scale');
    var page = h('div', 'push-page');
    scale.appendChild(page);
    frame.appendChild(scale);
    stage.appendChild(frame);
    host.appendChild(stage);

    if (!manual.right) manual.right = h('div', 'ps-insp-float');

    if (window.PUSH && typeof window.PUSH.stash === 'function') window.PUSH.stash();
    E.init({
      page: page,
      right: manual.right,
      doc: manualDoc(),
      editing: true,
      /* 只在自己这段 DOM 里找停靠槽 / 图层树，避免拿到背后隐藏的推产品节点 */
      scope: S.root,
      onChange: function (doc) {
        var m = cur();
        m.doc = doc;
        m.ir = irOfDoc(doc);
        if (S.refs.saveBtn) S.refs.saveBtn.disabled = false;
      }
    });

    manual.mounted = true;
    manual.page = page;
    manual.frame = frame;
    manual.scale = scale;
    manual.stage = stage;
    resizeManualStage();
    if (window.requestAnimationFrame) window.requestAnimationFrame(resizeManualStage);
    return true;
  }

  function teardownManual() {
    if (!manual.mounted) return;
    try { if (window.PushEditor) window.PushEditor.setEditing(false); } catch (e) { /* noop */ }
    try {
      if (manual.page && window.PushRender) window.PushRender.disposeCharts(manual.page);
    } catch (e) { /* noop */ }
    if (manual.right && manual.right.parentNode) manual.right.parentNode.removeChild(manual.right);
    if (S.refs.stage) {
      S.refs.stage.classList.remove('is-edit');
      S.refs.stage.style.height = '';
    }
    manual.mounted = false;
    manual.page = null;
    manual.frame = null;
    manual.scale = null;
    manual.stage = null;
    /* 把推产品自己的画布与文档还回去 */
    if (window.PUSH && typeof window.PUSH.restore === 'function') window.PUSH.restore();
  }

  function capturePage(page, targetW) {
    if (!page || !window.html2canvas) return Promise.resolve(null);
    var w = page.scrollWidth || 1080;
    var scale = Math.max(0.1, targetW / w);
    return window.html2canvas(page, {
      backgroundColor: '#ffffff',
      scale: scale,
      logging: false,
      useCORS: true
    }).catch(function () { return null; });
  }

  /* ============================== 图片比对 ============================== */
  function loadCanvas(dataUrl, W) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onerror = function () { resolve(null); };
      img.onload = function () {
        var hh = Math.max(1, Math.round((img.naturalHeight || 1) * W / (img.naturalWidth || 1)));
        var c = document.createElement('canvas');
        c.width = W; c.height = hh;
        var x = c.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, W, hh);
        x.drawImage(img, 0, 0, W, hh);
        resolve(c);
      };
      img.src = dataUrl;
    });
  }

  function diffCanvases(a, b) {
    var W = Math.min(a.width, b.width);
    var H = Math.min(a.height, b.height);
    if (!W || !H) return { score: 0, cells: [], width: 0, height: 0 };
    var ca = document.createElement('canvas'); ca.width = W; ca.height = H;
    var cb = document.createElement('canvas'); cb.width = W; cb.height = H;
    ca.getContext('2d').drawImage(a, 0, 0, W, H);
    cb.getContext('2d').drawImage(b, 0, 0, W, H);
    var da = ca.getContext('2d').getImageData(0, 0, W, H).data;
    var db = cb.getContext('2d').getImageData(0, 0, W, H).data;
    var cells = [];
    for (var i = 0; i < 64; i++) cells.push({ sum: 0, n: 0 });
    var total = 0;
    for (var y = 0; y < H; y++) {
      var ry = Math.min(7, Math.floor(y * 8 / H));
      for (var x = 0; x < W; x++) {
        var p = (y * W + x) * 4;
        var d = (Math.abs(da[p] - db[p]) + Math.abs(da[p + 1] - db[p + 1]) + Math.abs(da[p + 2] - db[p + 2])) / 3;
        total += d;
        var cell = cells[ry * 8 + Math.min(7, Math.floor(x * 8 / W))];
        cell.sum += d; cell.n++;
      }
    }
    var mean = total / (W * H);
    var score = Math.max(0, Math.min(1, 1 - mean / 255));
    var out = cells.map(function (c) { return c.n ? Math.max(0, Math.min(1, 1 - (c.sum / c.n) / 255)) : 1; });
    return { score: Math.round(score * 1000) / 1000, cells: out, width: W, height: H };
  }

  function heatmapUrl(cells) {
    var cv = document.createElement('canvas');
    cv.width = 288; cv.height = 288;
    var x = cv.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 288, 288);
    for (var i = 0; i < 64; i++) {
      var s = cells[i] == null ? 1 : cells[i];
      var d = 1 - s;
      var r = Math.round(250 - 20 * (1 - d));
      var g = Math.round(250 - 170 * d);
      var b = Math.round(250 - 205 * d);
      x.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
      x.fillRect((i % 8) * 36 + 2, Math.floor(i / 8) * 36 + 2, 32, 32);
    }
    return cv.toDataURL('image/png');
  }

  function worstCells(cells, n) {
    var arr = cells.map(function (s, i) { return { i: i, s: s }; });
    arr.sort(function (a, b) { return a.s - b.s; });
    return arr.slice(0, n || 3).map(function (o) {
      return '第' + (Math.floor(o.i / 8) + 1) + '行第' + (o.i % 8 + 1) + '列（相似度 ' + o.s.toFixed(2) + '）';
    });
  }

  /* ============================== AI 调用 ============================== */
  function checkAI() {
    if (!(window.Api && typeof window.Api.chat === 'function')) {
      toast('AI 通道没加载出来，刷新页面再试');
      return false;
    }
    if (typeof window.Api.isTextReady === 'function' && !window.Api.isTextReady()) {
      toast('还没配文本模型：先去顶栏「AI 配置」里配好再回来生成');
      return false;
    }
    return true;
  }

  function askAI(messages, temperature, timeoutSec, maxTokens) {
    if (!checkAI()) return Promise.reject(new Error('AI 未就绪'));
    var sec = Math.max(10, timeoutSec || cfg.stepTimeout);
    var ms = sec * 1000;
    var req = { temperature: temperature == null ? 0 : temperature, messages: messages };
    if (maxTokens) req.maxTokens = maxTokens;
    return Promise.race([
      window.Api.chat(req),
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error('AI 超时（' + sec + ' 秒）')); }, ms);
      })
    ]);
  }

  function repairPrompt(desc) {
    return [
      '你是一个严格的 JSON 修复器。下面给出一段模型原始输出与目标结构说明。',
      '请把它修复成合法的组件 IR JSON，只返回 JSON 对象，不要解释、不要代码块。',
      '目标结构说明：',
      desc,
      '原始输出：'
    ].join('\n');
  }

  async function parseIR(text, fallbackName, desc, onRetry) {
    var raw = extractJson(text);
    var res = sanitizeIR(raw, fallbackName);
    if (res.ok) return res;
    if (typeof onRetry === 'function') onRetry();
    var fixed = await askAI([
      { role: 'system', content: '只返回一个 JSON 对象。' },
      { role: 'user', content: repairPrompt(desc) + '\n' + String(text || '').slice(0, 7000) }
    ], 0);
    var res2 = sanitizeIR(extractJson(fixed), fallbackName);
    if (!res2.ok) {
      throw new Error('模型返回的结构不合规：' + (res2.errors.join('；') || res.errors.join('；') || '未知原因'));
    }
    res2.repaired = true;
    return res2;
  }

  var IR_SHAPE_DESC = '{"name":"组件名","canvas":{"w":1080,"h":0},"blocks":[{"type":"elements","bg":"#FFFFFF","pad":24,"gap":12,"radius":16,"elements":[{"t":"text|num|tag|bar|line","v":"文字","size":30,"weight":600,"font":"yahei","color":"#1F2329","align":"left","w":100,"lh":1.55,"bg":"","radius":0,"pad":0}]},{"type":"chart","chart":{"chartType":"bar|line|area|hbar|pie|doughnut|rose|treemap|funnel|radar|gauge","title":"图表标题","categories":["分类1"],"series":[{"name":"系列","values":[1],"color":"#4A90E2"}],"unit":"%"}}]}';

  /* ============================== 工作区状态 ============================== */
  var CMP_FOLD_KEY = 'cs.compareFolded';
  function loadCmpFold() {
    try { return localStorage.getItem(CMP_FOLD_KEY) === '1'; } catch (e) { return false; }
  }
  function saveCmpFold(v) {
    try { localStorage.setItem(CMP_FOLD_KEY, v ? '1' : '0'); } catch (e) { /* 本地存储不可用时忽略 */ }
  }
  var S = { open: false, mode: 'text', rightTab: 'props', ms: {}, root: null, refs: {}, saving: false, busy: false, busyMsg: '', busyHint: '', busyAt: 0, compareFolded: loadCmpFold(), launch: null };

  /* 手工搭建（manual）模式下，编辑器挂载出来的画布节点与缩放容器。
     这段状态以前只写不声明，严格模式下一打开工作区就抛 ReferenceError，
     renderAll 在渲染左栏之前中断，整个组件创造工作区于是只剩一片空白。 */
  var manual = { mounted: false, page: null, frame: null, scale: null, stage: null, right: null };

  function cur() { return ms(S.mode); }

  function ms(mode) {
    if (!S.ms[mode]) {
      S.ms[mode] = {
        ir: null,
        doc: null,
        variants: [],
        activeVariant: 0,
        history: [],
        compare: null,
        round: 0,
        startedAt: 0,
        elapsed: 0,
        busy: false,
        form: { type: '数据卡', scene: '', core: '', points: '', width: 1080, style: 'steady' },
        outline: null,
        image: { dataUrl: '', sourceName: '', assetQ: '' },
        remix: { base: null, q: '', instruction: '' },
        chat: '',
        fromImage: false,
        free: null
      };
    }
    return S.ms[mode];
  }

  function pushHistory(label, ir, meta) {
    var m = cur();
    m.history.unshift({
      id: 'h' + Date.now() + Math.random().toString(16).slice(2, 6),
      label: label,
      time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      ir: ir ? clone(ir) : null,
      meta: meta || {}
    });
    if (m.history.length > 40) m.history.length = 40;
    if (S.rightTab === 'history') renderRight();
  }

  function setStatus(txt) {
    if (!S.refs.status) return;
    S.refs.status.classList.remove('is-busy');
    S.refs.status.textContent = txt || '';
  }

  /* 处理中就用遮罩里的提示，结束后再退回普通状态栏 */
  function stepStatus(txt) {
    if (S.busy) setBusyMsg(txt);
    else setStatus(txt);
  }

  function paintStatus() {
    if (!S.refs.status) return;
    var m = cur();
    if (S.busy) {
      S.refs.status.classList.add('is-busy');
      S.refs.status.textContent = (S.busyMsg || 'AI 处理中…') + '（已 ' + busyElapsed() + ' 秒）';
      paintBusy();
      return;
    }
    S.refs.status.classList.remove('is-busy');
    var parts = [MODE_NAME[S.mode]];
    if (S.mode === 'image' && m.round) parts.push('第 ' + m.round + ' 轮');
    if (m.compare && m.compare.score != null) parts.push('比对 ' + m.compare.score.toFixed(3));
    if (m.elapsed) parts.push('耗时 ' + m.elapsed.toFixed(1) + ' 秒');
    if (m.variants.length > 1) parts.push('变体 ' + (m.activeVariant + 1) + '/' + m.variants.length);
    S.refs.status.textContent = parts.join(' · ');
    paintBusy();
  }

  /* ============================== 处理中提示 ============================== */
  /* 画布上盖一层遮罩 + 转圈 + 文字流动画 + 已等待秒数，底部状态栏同步高亮。 */
  var busyTimer = null;

  function busyElapsed() {
    return S.busyAt ? Math.max(0, Math.round((Date.now() - S.busyAt) / 1000)) : 0;
  }

  function stopBusyTimer() {
    if (busyTimer) { clearInterval(busyTimer); busyTimer = null; }
  }

  function startBusyTimer() {
    stopBusyTimer();
    busyTimer = setInterval(function () {
      if (!S.busy) { stopBusyTimer(); return; }
      paintStatus();
    }, 500);
  }

  function paintBusy() {
    var wrap = S.refs && S.refs.stageWrap;
    if (!wrap) return;
    var node = wrap.querySelector('.cs-busy');
    if (!S.busy) {
      if (node && node.parentNode) node.parentNode.removeChild(node);
      return;
    }
    if (!node) {
      node = h('div', 'cs-busy');
      var card = h('div', 'cs-busy-card');
      card.appendChild(h('div', 'cs-busy-spin'));
      card.appendChild(h('div', 'cs-busy-ttl', S.busyMsg || 'AI 处理中…'));
      card.appendChild(h('div', 'cs-busy-sub', ''));
      var dots = h('div', 'cs-busy-dots');
      dots.appendChild(h('i')); dots.appendChild(h('i')); dots.appendChild(h('i'));
      card.appendChild(dots);
      node.appendChild(card);
      wrap.appendChild(node);
    }
    var sec = busyElapsed();
    var hintText = '已等待 ' + sec + ' 秒' + (S.busyHint ? ' · ' + S.busyHint : '');
    var ttl = node.querySelector('.cs-busy-ttl');
    var sub = node.querySelector('.cs-busy-sub');
    if (ttl) ttl.textContent = S.busyMsg || 'AI 处理中…';
    if (sub) sub.textContent = hintText;
  }

  /* 只换提示文字，不重建整页（用于同一轮里的步骤切换） */
  function setBusyMsg(txt, hint) {
    if (!S.busy) return;
    S.busyMsg = txt;
    if (hint != null) S.busyHint = hint;
    paintStatus();
  }

  function busy(on, msg, hint) {
    var m = cur();
    m.busy = !!on;
    S.busy = !!on;
    if (on) {
      S.busyMsg = msg || 'AI 处理中…';
      S.busyHint = hint || '';
      S.busyAt = Date.now();
      startBusyTimer();
    } else {
      S.busyMsg = '';
      S.busyHint = '';
      S.busyAt = 0;
      stopBusyTimer();
    }
    renderAll(true);
  }

  /* ============================== 结构搭建 ============================== */
  function ensureRoot() {
    if (S.root) return;
    var root = h('div', 'cs-root');
    root.id = 'compStudio';
    root.hidden = true;
    /* 工作区本身铺满全屏；原有图表工坊 / 图片转化的浮层层级更高，手工入口打开时能正常盖在上面 */
    root.style.zIndex = '900';

    var top = h('header', 'cs-top');
    var back = btn('as-btn as-btn-ghost', '返回组件库', function () { close(); });
    top.appendChild(back);
    var ttl = h('div', 'cs-title');
    var tb = h('b', null, '组件创造工作区');
    var ts = h('span', 'cs-sub', '');
    ttl.appendChild(tb); ttl.appendChild(ts);
    top.appendChild(ttl);
    var sp = h('span', 'cs-spacer');
    top.appendChild(sp);
    var applyBtn = btn('as-btn as-btn-primary', '覆盖到这里', function () { applyToPush(); });
    applyBtn.style.display = 'none';
    var saveBtn = btn('as-btn as-btn-primary', '存入组件库', function () { saveCurrent(); });
    var closeBtn = btn('as-btn as-btn-ghost', '关闭', function () { close(); });
    top.appendChild(applyBtn);
    top.appendChild(saveBtn);
    top.appendChild(closeBtn);
    root.appendChild(top);

    var body = h('div', 'cs-main');
    var left = h('aside', 'cs-left');
    var modes = h('div', 'cs-modes');
    left.appendChild(modes);
    /* 手工搭建的楼层树：放在 form 外面，避免每次重建左栏把编辑器缓存的节点冲掉 */
    var treePane = h('div', 'cs-manual-tree');
    var treeHead = h('div', 'push-tree-head');
    treeHead.appendChild(h('b', null, '楼层'));
    var treeCount = h('span', 'push-tree-count', '0');
    treeHead.appendChild(treeCount);
    treeHead.appendChild(h('span', 'sp'));
    treeHead.appendChild(btn('push-tree-btn', '⇤', function () {
      if (window.PushEditor) window.PushEditor.toggleTreeFoldAll();
    }));
    var treeBody = h('div', 'push-tree-body');
    treeBody.id = 'pushTreeBody';
    treePane.appendChild(treeHead);
    treePane.appendChild(treeBody);
    treePane.hidden = true;
    left.appendChild(treePane);
    var form = h('div', 'cs-form');
    left.appendChild(form);
    body.appendChild(left);

    var center = h('main', 'cs-center');
    var centerBar = h('div', 'cs-center-bar');
    center.appendChild(centerBar);
    var stageWrap = h('div', 'cs-stage-wrap');
    var stage = h('div', 'cs-stage-host');
    stageWrap.appendChild(stage);
    center.appendChild(stageWrap);
    var compare = h('div', 'cs-compare');
    center.appendChild(compare);
    var chat = h('div', 'cs-chat');
    center.appendChild(chat);
    var status = h('div', 'cs-status', '');
    center.appendChild(status);
    body.appendChild(center);

    var right = h('aside', 'cs-right');
    var tabs = h('div', 'cs-right-tabs');
    right.appendChild(tabs);
    var rbody = h('div', 'cs-right-body');
    right.appendChild(rbody);
    body.appendChild(right);

    root.appendChild(body);
    document.body.appendChild(root);
    window.addEventListener('resize', function () {
      if (manual.mounted) resizeManualStage();
    });

    S.root = root;
    S.refs = {
      root: root, top: top, sub: ts, saveBtn: saveBtn, applyBtn: applyBtn, modes: modes, form: form,
      treePane: treePane,
      centerBar: centerBar, stageWrap: stageWrap, stage: stage, compare: compare,
      chat: chat, status: status, tabs: tabs, rbody: rbody
    };
  }

  function renderAll(keepScroll) {
    if (!S.root) return;
    /* 切到别的模式时先把编辑器卸载，避免它继续占着画布和全局 PushEditor 状态 */
    if (S.mode !== 'manual') teardownManual();
    /* 自由版式的 iframe 只属于「图片复刻」，切走就卸掉，回来时按保存的 HTML 重挂 */
    if (S.mode !== 'image') teardownFree();
    if (S.refs.treePane) S.refs.treePane.hidden = S.mode !== 'manual';
    S.refs.sub.textContent = MODE_NAME[S.mode] || '';
    renderModes();
    var scrollTop = keepScroll && S.refs.form ? S.refs.form.scrollTop : 0;
    renderLeft();
    if (keepScroll && S.refs.form) S.refs.form.scrollTop = scrollTop;
    renderCenter();
    renderRight();
  }

  function renderModes() {
    var host = S.refs.modes;
    host.innerHTML = '';
    MODES.forEach(function (m) {
      var b = btn('cs-mode-btn' + (S.mode === m.key ? ' on' : ''), '', function () {
        if (S.mode === m.key) return;
        /* 从「图片复刻」点进编辑器改完再切回去，要把改动带回复刻模式，
           否则再点「存入组件库」保存的还是解析那一刻的旧结果 */
        if (S.mode === 'manual') {
          var M = ms('manual');
          if (M.fromImage && M.ir) ms('image').ir = clone(M.ir);
        }
        S.mode = m.key;
        renderAll();
      });
      b.appendChild(h('b', null, m.name));
      b.appendChild(h('span', null, m.hint));
      host.appendChild(b);
    });
  }

  function renderLeft() {
    var form = S.refs.form;
    form.innerHTML = '';
    if (S.mode === 'text') buildTextForm(form);
    else if (S.mode === 'image') buildImageForm(form);
    else if (S.mode === 'remix') buildRemixForm(form);
    else buildManualForm(form);
  }

  function renderCenter() {
    if (!S.refs.centerBar) return;
    var m = cur();
    var bar = S.refs.centerBar;
    bar.innerHTML = '';

    if (S.mode === 'manual') {
      bar.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '撤销', function () {
        if (window.PushEditor) window.PushEditor.undo();
      }));
      bar.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '重做', function () {
        if (window.PushEditor) window.PushEditor.redo();
      }));
      bar.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '适应宽度', function () { resizeManualStage(); }));
      mountManualEditor();
      if (S.refs.compare) S.refs.compare.hidden = true;
      if (S.refs.chat) S.refs.chat.hidden = true;
      paintStatus();
      return;
    }

    if (S.mode === 'text' && m.variants.length) {
      var tabs = h('div', 'cs-variant-tabs');
      m.variants.forEach(function (v, i) {
        var b = btn('cs-variant' + (i === m.activeVariant ? ' on' : ''), v.label, function () {
          m.activeVariant = i;
          m.ir = clone(m.variants[i].ir);
          renderCenter();
          renderRight();
        });
        tabs.appendChild(b);
      });
      bar.appendChild(tabs);
    }

    if (m.ir) {
      bar.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '重新渲染', function () { paintCurrent(); }));
    }
    if (S.mode === 'image') {
      var F = freeState(m);
      var canFix = !!F.html && m.round < cfg.maxRounds;
      var fix = btn('as-btn' + (canFix ? ' as-btn-primary' : ' as-btn-ghost') + ' cs-bar-btn', '再修一轮', function () { fixRound(); });
      fix.disabled = !canFix || m.busy;
      bar.appendChild(fix);
      if (F.html) {
        if (F.editing) {
          bar.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '撤销', function () { if (F.ctl) F.ctl.undo(); }));
          bar.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '重做', function () { if (F.ctl) F.ctl.redo(); }));
        }
        var accept = btn('as-btn as-btn-primary cs-bar-btn', F.editing ? '结束编辑' : '开始编辑（拖动 / 缩放 / 双击改字）', function () { toggleFreeEdit(); });
        bar.appendChild(accept);
      }
    }

    paintCurrent();
    renderCompare();
    renderChat();
    paintStatus();
    syncTopActions();
  }

  /* 图片复刻的「开始编辑」走自由版式内核：不换模式，直接在画布上开启拖动 / 缩放 / 改字。
     文字生成 / 改造现有的结果仍只是「预览」，要拖要改数据得切到手工搭建那套编辑器内核。 */
  function enterEdit() {
    toggleFreeEdit();
  }

  function paintCurrent() {
    var m = cur();
    var host = S.refs.stage;
    if (!host) return;
    if (S.mode === 'image') { paintFree(); return; }
    if (!m.ir) {
      if (R) R.disposeCharts(host);
      host.innerHTML = '';
      host.appendChild(h('div', 'cs-empty', '左侧完成设置后，这里会实时预览生成的组件'));
      host.style.height = '';
      return;
    }
    var width = Math.max(320, Math.min(880, (S.refs.stageWrap.clientWidth || 880) - 48));
    renderInto(host, m.ir, width, false);
  }

  function renderCompare() {
    var box = S.refs.compare;
    if (!box) return;
    box.innerHTML = '';
    var m = cur();
    if (S.mode !== 'image' || !m.compare) {
      box.hidden = true;
      box.classList.remove('is-folded');
      return;
    }
    box.hidden = false;
    var folded = !!S.compareFolded;
    box.classList.toggle('is-folded', folded);
    var head = h('div', 'cs-compare-head');
    head.appendChild(h('b', null, '原图 / 渲染结果 / 差异热力图'));
    head.appendChild(h('span', 'cs-compare-sum',
      '相似度 ' + (m.compare.score != null ? m.compare.score.toFixed(3) : '—') +
      ' · 轮次 ' + m.round + ' / ' + cfg.maxRounds));
    var tg = btn('cs-compare-tg', folded ? '展开比对' : '收起比对', function () {
      S.compareFolded = !S.compareFolded;
      saveCmpFold(S.compareFolded);
      renderCompare();
    });
    tg.setAttribute('aria-expanded', folded ? 'false' : 'true');
    head.appendChild(tg);
    box.appendChild(head);
    if (folded) return;
    var trio = h('div', 'cs-trio');
    function card(label, node) {
      var c = h('div', 'cs-trio-card');
      c.appendChild(h('b', null, label));
      c.appendChild(node);
      return c;
    }
    var o = h('img', 'cs-trio-img');
    o.src = m.image.dataUrl || '';
    o.alt = '原图';
    trio.appendChild(card('原图', o));
    var r = h('img', 'cs-trio-img');
    r.src = m.compare.resultUrl || '';
    r.alt = '渲染结果';
    trio.appendChild(card('渲染结果', r));
    var heat = h('img', 'cs-trio-img');
    heat.src = m.compare.heatUrl || '';
    heat.alt = '差异热力图';
    trio.appendChild(card('差异热力图', heat));
    box.appendChild(trio);
    var meta = h('div', 'cs-trio-meta');
    meta.appendChild(h('span', null, '整体相似度 ' + (m.compare.score != null ? m.compare.score.toFixed(3) : '—')));
    /* 分区报：图表是算出来的，本来就比手绘排版难贴近原图，混成一个总分会掩盖问题 */
    if (m.compare.layoutScore != null) {
      meta.appendChild(h('span', null, '排版区 ' + m.compare.layoutScore.toFixed(3)));
    }
    if (m.compare.chartScore != null) {
      meta.appendChild(h('span', null, '图表区 ' + m.compare.chartScore.toFixed(3) +
        '（' + (m.compare.chartCells || 0) + ' 格）'));
    }
    meta.appendChild(h('span', null, '分数只作参考，请以肉眼对照原图为准'));
    meta.appendChild(h('span', null, '轮次 ' + m.round + ' / ' + cfg.maxRounds));
    meta.appendChild(h('span', null, '比对尺寸 ' + (m.compare.width || 0) + '×' + (m.compare.height || 0)));
    box.appendChild(meta);
  }

  function renderChat() {
    var box = S.refs.chat;
    if (!box) return;
    box.innerHTML = '';
    var m = cur();
    if (S.mode !== 'text' && S.mode !== 'remix') { box.hidden = true; return; }
    if (!m.ir) { box.hidden = true; return; }
    box.hidden = false;
    var inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'cs-chat-input';
    inp.placeholder = '用一句话微调，例如「标题再大一点，数字改成红色」';
    inp.value = m.chat || '';
    inp.addEventListener('input', function () { m.chat = inp.value; });
    var go = btn('as-btn as-btn-primary cs-chat-btn', '微调', function () { refineChat(); });
    go.disabled = m.busy;
    box.appendChild(inp);
    box.appendChild(go);
  }

  /* ============================== 通用控件 ============================== */
  function field(label, node, hint) {
    var row = h('div', 'cs-field');
    row.appendChild(h('label', 'cs-field-label', label));
    row.appendChild(node);
    if (hint) row.appendChild(h('span', 'cs-hint', hint));
    return row;
  }

  function rangeNum(min, max, step, val, onChange) {
    var wrap = h('div', 'cs-rn');
    var rg = document.createElement('input');
    rg.type = 'range'; rg.min = min; rg.max = max; rg.step = step; rg.value = val;
    var nm = document.createElement('input');
    nm.type = 'number'; nm.min = min; nm.max = max; nm.step = step; nm.value = val;
    var lock = false;
    function apply(v) {
      if (lock) return;
      lock = true;
      var n = Math.max(min, Math.min(max, Number(v) || 0));
      rg.value = n; nm.value = n;
      lock = false;
      onChange(n);
    }
    rg.addEventListener('input', function () { apply(rg.value); });
    nm.addEventListener('input', function () { apply(nm.value); });
    wrap.appendChild(rg);
    wrap.appendChild(nm);
    return wrap;
  }

  function colorField(val, onChange, allowEmpty) {
    var wrap = h('div', 'cs-color');
    var pk = document.createElement('input');
    pk.type = 'color';
    pk.value = hexOk(val) ? normHex(val) : '#ffffff';
    var tx = document.createElement('input');
    tx.type = 'text';
    tx.placeholder = allowEmpty ? '留空为透明' : '#RRGGBB';
    tx.value = val || '';
    pk.addEventListener('input', function () {
      tx.value = pk.value.toUpperCase();
      onChange(pk.value.toUpperCase());
    });
    tx.addEventListener('change', function () {
      var v = tx.value.trim();
      if (!v) {
        if (allowEmpty) { onChange(''); return; }
        tx.value = val || '';
        return;
      }
      if (!hexOk(v)) { toast('颜色需写成 #RRGGBB'); tx.value = val || ''; return; }
      var nv = normHex(v);
      tx.value = nv;
      pk.value = nv;
      onChange(nv);
    });
    wrap.appendChild(pk);
    wrap.appendChild(tx);
    return wrap;
  }

  function selectField(options, val, onChange) {
    var sel = document.createElement('select');
    options.forEach(function (o) {
      var op = document.createElement('option');
      op.value = o.v;
      op.textContent = o.label;
      sel.appendChild(op);
    });
    sel.value = val;
    sel.addEventListener('change', function () { onChange(sel.value); });
    return sel;
  }

  /* ============================== 文字生成 ============================== */
  function buildTextForm(form) {
    var m = ms('text');
    var f = m.form;

    form.appendChild(field('组件类型', selectField([
      { v: '数据卡', label: '数据卡' },
      { v: '观点卡', label: '观点卡' },
      { v: '标题', label: '标题' },
      { v: '正文', label: '正文' },
      { v: '标签组', label: '标签组' },
      { v: '图文组合', label: '图文组合' },
      { v: '自由画布', label: '自由画布' }
    ], f.type, function (v) { f.type = v; })));

    var scene = document.createElement('input');
    scene.type = 'text';
    scene.placeholder = '例如：基金周报里的收益表现楼层';
    scene.value = f.scene;
    scene.addEventListener('input', function () { f.scene = scene.value; });
    form.appendChild(field('使用场景', scene));

    var core = document.createElement('textarea');
    core.rows = 4;
    core.placeholder = '想表达的核心内容，越具体越好';
    core.value = f.core;
    core.addEventListener('input', function () { f.core = core.value; });
    form.appendChild(field('核心内容', core));

    var points = document.createElement('textarea');
    points.rows = 3;
    points.placeholder = '数据点，一行一个，例如：近一年收益 12.6%';
    points.value = f.points;
    points.addEventListener('input', function () { f.points = points.value; });
    form.appendChild(field('数据点', points));

    form.appendChild(field('组件宽度', rangeNum(320, 2160, 10, f.width, function (v) { f.width = v; }), '默认 1080，单位像素'));

    var styleWrap = h('div', 'cs-field');
    styleWrap.appendChild(h('label', 'cs-field-label', '风格'));
    var grid = h('div', 'cs-style-grid');
    STYLE_KEYS.forEach(function (k) {
      var b = btn('cs-style-card' + (f.style === k ? ' on' : ''), '', function () {
        f.style = k;
        Array.prototype.forEach.call(grid.children, function (c) { c.classList.remove('on'); });
        b.classList.add('on');
      });
      b.appendChild(h('b', null, STYLES[k].name));
      b.appendChild(h('span', null, STYLES[k].desc));
      grid.appendChild(b);
    });
    styleWrap.appendChild(grid);
    form.appendChild(styleWrap);

    var acts = h('div', 'cs-actions');
    var olBtn = btn('as-btn as-btn-ghost', '生成结构大纲', function () { generateOutline(); });
    olBtn.disabled = m.busy;
    var varBtn = btn('as-btn as-btn-ghost', '生成 3 个变体', function () { generateVariants(); });
    varBtn.disabled = m.busy;
    acts.appendChild(olBtn);
    acts.appendChild(varBtn);
    form.appendChild(acts);

    var outlineBox = h('div', 'cs-outline');
    form.appendChild(outlineBox);
    renderOutline(outlineBox);
  }

  function normOutlineRow(r) {
    return {
      type: str(r && (r.type || r.block), 12).trim() || '正文',
      role: str(r && (r.role || r.purpose || r.note), 80).trim(),
      points: str(r && (r.points || r.content || r.text), 400).trim()
    };
  }

  async function generateOutline() {
    var m = ms('text');
    if (!checkAI()) return;
    var f = m.form;
    if (!f.core.trim()) { toast('先写清楚核心内容'); return; }
    var started = Date.now();
    m.startedAt = started;
    busy(true, '正在生成结构大纲…');
    try {
      var prompt = [
        '你是投教长图的组件设计助手。根据下面的需求设计组件结构大纲。',
        '只返回一个 JSON 对象，不要解释、不要 Markdown 代码块。',
        '结构：{"name":"组件名（6-16字）","outline":[{"type":"标题|正文|数据点|标签组|图表|分隔线","role":"这块在版面里的作用","points":"要写的内容要点"}]}',
        '大纲 4-8 块，按从上到下的顺序；图表块在 points 里写清图表类型、分类与数值。',
        '组件类型：' + f.type,
        '使用场景：' + (f.scene || '未填写'),
        '核心内容：' + f.core,
        '数据点：' + (f.points || '无'),
        '风格倾向：' + STYLES[f.style].desc
      ].join('\n');
      var text = await askAI([
        { role: 'system', content: '只返回一个 JSON 对象。' },
        { role: 'user', content: prompt }
      ], 0.4);
      var raw = extractJson(text);
      var arr = raw && (raw.outline || raw.blocks);
      if (!Array.isArray(arr) || !arr.length) throw new Error('没有拿到大纲数组');
      m.outline = arr.map(normOutlineRow);
      m.elapsed = (Date.now() - started) / 1000;
      pushHistory('生成结构大纲', null, { raw: text, outline: clone(m.outline) });
      renderLeft();
      paintStatus();
      toast('大纲已生成，确认后再生成组件');
    } catch (e) {
      toast('大纲生成失败：' + (e && e.message ? e.message : e));
      busy(false);
    } finally {
      busy(false);
    }
  }

  function renderOutline(box) {
    box.innerHTML = '';
    var m = ms('text');
    if (!m.outline) return;
    box.appendChild(h('div', 'cs-outline-title', '结构大纲（可编辑）'));
    m.outline.forEach(function (row, i) {
      var card = h('div', 'cs-outline-card');
      var head = h('div', 'cs-outline-head');
      var sel = selectField([
        { v: '标题', label: '标题' },
        { v: '正文', label: '正文' },
        { v: '数据点', label: '数据点' },
        { v: '标签组', label: '标签组' },
        { v: '图表', label: '图表' },
        { v: '分隔线', label: '分隔线' }
      ], row.type, function (v) { row.type = v; });
      head.appendChild(sel);
      head.appendChild(h('span', 'cs-outline-idx', '第 ' + (i + 1) + ' 块'));
      var ops = h('div', 'cs-mini-ops');
      ops.appendChild(btn('cs-mini', '上移', function () {
        if (i === 0) return;
        var t = m.outline[i - 1]; m.outline[i - 1] = m.outline[i]; m.outline[i] = t;
        renderLeft();
      }));
      ops.appendChild(btn('cs-mini', '下移', function () {
        if (i === m.outline.length - 1) return;
        var t = m.outline[i + 1]; m.outline[i + 1] = m.outline[i]; m.outline[i] = t;
        renderLeft();
      }));
      ops.appendChild(btn('cs-mini is-danger', '删除', function () {
        m.outline.splice(i, 1);
        renderLeft();
      }));
      head.appendChild(ops);
      card.appendChild(head);

      var role = document.createElement('input');
      role.type = 'text';
      role.placeholder = '这块的作用';
      role.value = row.role;
      role.addEventListener('input', function () { row.role = role.value; });
      card.appendChild(role);

      var pts = document.createElement('textarea');
      pts.rows = 2;
      pts.placeholder = '内容要点';
      pts.value = row.points;
      pts.addEventListener('input', function () { row.points = pts.value; });
      card.appendChild(pts);
      box.appendChild(card);
    });

    var add = btn('as-btn as-btn-ghost cs-outline-add', '新增一块', function () {
      m.outline.push({ type: '正文', role: '', points: '' });
      renderLeft();
    });
    box.appendChild(add);
    var go = btn('as-btn as-btn-primary cs-outline-go', '确认大纲，生成组件', function () { generateFromOutline(); });
    go.disabled = m.busy;
    box.appendChild(go);
    var again = btn('as-btn as-btn-ghost cs-outline-go', '重新生成大纲', function () { generateOutline(); });
    again.disabled = m.busy;
    box.appendChild(again);
  }

  function outlinePromptExtra() {
    var m = ms('text');
    return [
      '组件类型：' + m.form.type,
      '使用场景：' + (m.form.scene || '未填写'),
      '核心内容：' + m.form.core,
      '数据点：' + (m.form.points || '无'),
      '已确认的结构大纲：' + JSON.stringify(m.outline || [])
    ].join('\n');
  }

  function irPrompt(styleKey) {
    var m = ms('text');
    return [
      '你是投教长图的组件设计师，负责把结构大纲实现成一个可编辑组件 IR。',
      '只返回一个 JSON 对象，不要解释、不要 Markdown 代码块。',
      '结构：' + IR_SHAPE_DESC,
      'blocks 只允许 elements 与 chart 两种：',
      '- elements 块里，t 只能是 text/num/tag/bar/line；v 是文字；size 为字号；weight 只能用 400/500/600/700/800；font 可用 yahei/pingfang/song/kai/mono；color 与 bg 用 #RRGGBB；w 是占容器宽度的百分比 0-100。',
      '- chart 块里，categories 与每个 series 的 values 长度必须一致。',
      '规则：blocks 2-6 个，按从上到下顺序；每个 elements 块放 2-5 个元素；不要输出空文字；字号以 1080 宽画布为基准（主标题 34-48，正文 20-26，强调数字 48-72）；不使用 emoji。',
      '风格要求：' + STYLES[styleKey].desc,
      outlinePromptExtra()
    ].join('\n');
  }

  async function generateFromOutline() {
    var m = ms('text');
    if (!m.outline || !m.outline.length) { toast('先生成结构大纲'); return; }
    if (!checkAI()) return;
    var started = Date.now();
    m.startedAt = started;
    busy(true, '正在生成组件…');
    try {
      var text = await askAI([
        { role: 'system', content: '只返回一个 JSON 对象。' },
        { role: 'user', content: irPrompt(m.form.style) }
      ], 0);
      var res = await parseIR(text, (m.form.scene || m.form.type) + '组件', IR_SHAPE_DESC);
      res.ir.canvas.w = m.form.width;
      m.ir = res.ir;
      m.variants = [];
      m.activeVariant = 0;
      m.elapsed = (Date.now() - started) / 1000;
      pushHistory('生成组件', res.ir, { raw: text, errors: res.errors, repaired: !!res.repaired });
      renderAll();
    } catch (e) {
      toast('生成失败：' + (e && e.message ? e.message : e));
      busy(false);
    } finally {
      busy(false);
    }
  }

  async function generateVariants() {
    var m = ms('text');
    if (!m.outline || !m.outline.length) { toast('先生成结构大纲，再生成变体'); return; }
    if (!checkAI()) return;
    var keys = ['steady', 'clean', 'brand'];
    var started = Date.now();
    m.startedAt = started;
    busy(true, '正在并行生成 3 个风格变体…');
    try {
      var results = await Promise.all(keys.map(function (k) {
        return askAI([
          { role: 'system', content: '只返回一个 JSON 对象。' },
          { role: 'user', content: irPrompt(k) }
        ], 0).then(function (text) {
          return parseIR(text, (m.form.scene || m.form.type) + '组件', IR_SHAPE_DESC).then(function (res) {
            return { label: STYLES[k].name, ir: res.ir, raw: text };
          });
        });
      }));
      m.variants = results;
      m.activeVariant = 0;
      m.ir = clone(results[0].ir);
      m.elapsed = (Date.now() - started) / 1000;
      results.forEach(function (r, i) {
        pushHistory('变体 ' + (i + 1) + ' · ' + r.label, r.ir, { raw: r.raw });
      });
      renderAll();
    } catch (e) {
      toast('变体生成失败：' + (e && e.message ? e.message : e));
      busy(false);
    } finally {
      busy(false);
    }
  }

  async function refineChat() {
    var m = cur();
    if (!m.ir) { toast('还没有可微调的组件'); return; }
    var instr = String(m.chat || '').trim();
    if (!instr) { toast('先写一句微调指令'); return; }
    if (!checkAI()) return;
    var started = Date.now();
    busy(true, '正在按指令微调…');
    try {
      var text = await askAI([
        { role: 'system', content: '只返回一个 JSON 对象。' },
        { role: 'user', content: [
          '下面是一个组件的 IR JSON，请按修改指令调整，返回修改后的完整 IR。',
          '只能改内容、字号、字重、颜色、底色、宽度等字段，保持结构合法。只返回 JSON 对象。',
          '目标结构：' + IR_SHAPE_DESC,
          '当前 IR：' + JSON.stringify(m.ir),
          '修改指令：' + instr
        ].join('\n') }
      ], 0);
      var res = await parseIR(text, m.ir.name, IR_SHAPE_DESC);
      m.ir = res.ir;
      m.chat = '';
      m.elapsed = (Date.now() - started) / 1000;
      pushHistory('微调：' + instr.slice(0, 18), res.ir, { raw: text, instruction: instr });
      renderAll();
    } catch (e) {
      toast('微调失败：' + (e && e.message ? e.message : e));
      busy(false);
    } finally {
      busy(false);
    }
  }

  /* ============================== 图片复刻 ============================== */

  function buildImageForm(form) {
    var m = ms('image');

    var drop = h('label', 'cs-drop');
    drop.appendChild(h('b', null, '点这里上传图片'));
    drop.appendChild(h('span', null, 'PNG / JPG / WEBP，截图或设计稿都行'));
    var file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    drop.appendChild(file);
    form.appendChild(drop);

    var prev = h('div', 'cs-img-prev');
    if (m.image.dataUrl) {
      var im = h('img');
      im.src = m.image.dataUrl;
      im.alt = '待复刻图片';
      prev.appendChild(im);
    } else {
      prev.appendChild(h('span', 'cs-hint', '还没有选图'));
    }
    form.appendChild(prev);

    form.appendChild(btn('as-btn as-btn-ghost cs-wide-btn', '从图片素材库选图', function () {
      openAssetPicker(form, m);
    }));

    var nameRow = h('div', 'cs-field');
    nameRow.appendChild(h('label', 'cs-field-label', '图片'));
    nameRow.appendChild(h('span', 'cs-hint', m.image.sourceName || '未选择'));
    form.appendChild(nameRow);

    var chkWrap = h('div', 'cs-field');
    chkWrap.appendChild(h('label', 'cs-field-label', '生成后自动校对一轮'));
    var chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = cfg.selfCheck !== false;
    chk.addEventListener('change', function () {
      cfg.selfCheck = !!chk.checked;
      saveCfg();
    });
    chkWrap.appendChild(chk);
    chkWrap.appendChild(h('span', 'cs-hint', '把渲染结果与原图一起交给模型逐项核对，多花 30–60 秒，相似度明显更高'));
    form.appendChild(chkWrap);

    var roundWrap = h('div', 'cs-field');
    roundWrap.appendChild(h('label', 'cs-field-label', '最大修正轮次'));
    var rn = document.createElement('input');
    rn.type = 'number'; rn.min = 1; rn.max = 10; rn.value = cfg.maxRounds;
    rn.addEventListener('input', function () {
      cfg.maxRounds = Math.round(clampNum(rn.value, 1, 10, 4));
      saveCfg();
      renderCenter();
    });
    roundWrap.appendChild(rn);
    form.appendChild(roundWrap);

    var noteWrap = h('div', 'cs-field');
    noteWrap.appendChild(h('label', 'cs-field-label', '修改要求（可选）'));
    var note = document.createElement('input');
    note.type = 'text';
    note.placeholder = '例如：蜂窝整体放大 10%，标题换成深蓝';
    note.value = freeState(m).note || '';
    note.addEventListener('input', function () { freeState(m).note = note.value; });
    noteWrap.appendChild(note);
    noteWrap.appendChild(h('span', 'cs-hint', '填了就按这个要求修；不填则由模型对照原图自己找差异'));
    form.appendChild(noteWrap);

    form.appendChild(h('div', 'cs-hint', '流程：分析结构 → 生成可编辑版式 → 自动校对。约 1–2 分钟，请勿关闭窗口。'));

    var acts = h('div', 'cs-actions');
    var F = freeState(m);
    var go = btn('as-btn as-btn-primary', m.busy ? '正在解析…' : '开始解析', function () { parseImage(); });
    go.disabled = m.busy || !m.image.dataUrl;
    var fix = btn('as-btn as-btn-ghost', '再修一轮', function () { fixRound(); });
    fix.disabled = m.busy || !F.html || m.round >= cfg.maxRounds;
    acts.appendChild(go);
    acts.appendChild(fix);
    form.appendChild(acts);

    file.addEventListener('change', function () {
      if (file.files && file.files[0]) useImageFile(file.files[0]);
    });
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('on'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('on'); });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      drop.classList.remove('on');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) useImageFile(f);
    });
  }

  async function useImageFile(f) {
    var m = ms('image');
    if (!f || !/^image\//.test(String(f.type || ''))) { toast('请选一张图片文件'); return; }
    var dataUrl;
    try {
      if (window.CompLib && typeof CompLib.imageFileToDataUrl === 'function') {
        dataUrl = await CompLib.imageFileToDataUrl(f, 1800);
      } else {
        dataUrl = await new Promise(function (resolve, reject) {
          var fr = new FileReader();
          fr.onerror = function () { reject(new Error('读取图片失败')); };
          fr.onload = function () { resolve(String(fr.result)); };
          fr.readAsDataURL(f);
        });
      }
    } catch (e) {
      toast('读取图片失败：' + (e && e.message ? e.message : e));
      return;
    }
    m.image.dataUrl = dataUrl;
    m.image.sourceName = f.name || '本地上传';
    m.compare = null;
    m.round = 0;
    resetFree();
    renderLeft();
    renderCenter();
  }

  /* 换了图就清掉上一张的复刻结果 */
  function resetFree() {
    var m = ms('image');
    var F = freeState(m);
    teardownFree();
    F.html = '';
    F.src = '';
    F.analysis = '';
    F.info = null;
    F.note = '';
    m.ir = null;
  }

  function openAssetPicker(form, m) {
    var old = form.querySelector('.cs-asset-panel');
    if (old) { old.parentNode.removeChild(old); return; }
    var panel = h('div', 'cs-asset-panel');
    var bar = h('div', 'cs-asset-bar');
    var q = document.createElement('input');
    q.type = 'search';
    q.placeholder = '搜索产品 / 位置 / 标签';
    q.value = m.image.assetQ || '';
    bar.appendChild(q);
    var close = btn('cs-mini', '收起', function () {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
    });
    bar.appendChild(close);
    panel.appendChild(bar);
    var grid = h('div', 'cs-asset-grid');
    panel.appendChild(grid);
    form.appendChild(panel);

    var timer = null;
    function load() {
      grid.innerHTML = '';
      grid.appendChild(h('div', 'cs-hint', '正在读取图片素材…'));
      api('/api/assets?page=0&pageSize=60&q=' + encodeURIComponent(m.image.assetQ || '')).then(function (data) {
        var list = data.assets || [];
        grid.innerHTML = '';
        if (!list.length) { grid.appendChild(h('div', 'cs-hint', '没有找到图片素材')); return; }
        list.forEach(function (a) {
          var card = btn('cs-asset-card', '', async function () {
            try {
              var dataUrl = await toDataUrl('/api/assets/file/' + encodeURIComponent(a.id));
              m.image.dataUrl = dataUrl;
              m.image.sourceName = [a.product, a.position].filter(Boolean).join(' · ') || '图片素材';
              m.compare = null;
              m.round = 0;
              resetFree();
              renderLeft();
              renderCenter();
              toast('已选入素材图');
            } catch (e) {
              toast('读取素材图失败：' + (e && e.message ? e.message : e));
            }
          });
          var thumb = h('div', 'cs-asset-thumb');
          var im = h('img');
          im.loading = 'lazy';
          im.src = '/api/assets/file/' + encodeURIComponent(a.id);
          im.alt = a.product || '';
          thumb.appendChild(im);
          card.appendChild(thumb);
          card.appendChild(h('span', null, a.product || '未分类'));
          grid.appendChild(card);
        });
      }).catch(function (e) {
        grid.innerHTML = '';
        grid.appendChild(h('div', 'cs-hint', '读取素材失败：' + e.message));
      });
    }
    q.addEventListener('input', function () {
      m.image.assetQ = q.value.trim();
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 240);
    });
    load();
  }

  /* ============================== 自由版式复刻 ============================== */
  /* 图片复刻的产物是模型写的自包含 HTML：先分析结构，再据此写版式，最后对照原图校对。
     渲染与编辑都在 FreeReplica 内核里（iframe 隔离 + 绝对定位化），这里只负责串流程。 */
  var FR = window.FreeReplica || null;
  var LONG_STEP = 300;          /* 写一整页版式的超时，秒 */
  var LONG_TOKENS = 16000;      /* 一整页版式通常 6k–12k token，给足余量 */

  function freeState(m) {
    m = m || ms('image');
    if (!m.free) {
      m.free = { html: '', analysis: '', ctl: null, src: '', editing: false, sel: null, note: '', name: '', info: null };
    }
    return m.free;
  }

  function teardownFree() {
    var F = ms('image').free;
    if (!F) return;
    if (F.ctl) { F.ctl.destroy(); F.ctl = null; }
    F.editing = false;
    F.sel = null;
  }

  function frMounted(F) {
    return F.ctl && F.ctl.ready ? F.ctl.ready : Promise.resolve();
  }

  function imageSize(dataUrl) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve({ w: img.naturalWidth || 1080, h: img.naturalHeight || 1080 }); };
      img.onerror = function () { resolve({ w: 1080, h: 1080 }); };
      img.src = dataUrl;
    });
  }

  /* 把 iframe 里当前的样子（含用户手动改过的）收成一份完整文档，供修正轮当底稿 */
  function frCurrentHtml(F) {
    if (!F.ctl || !F.ctl.doc) return F.html;
    try {
      var c = F.ctl.doc.documentElement.cloneNode(true);
      eachNode(c.querySelectorAll('[data-fr-overlay], #fr-edit-style, [data-fr-echarts]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
      eachNode(c.querySelectorAll('[data-fr-id]'), function (n) {
        n.removeAttribute('data-fr-id');
        n.removeAttribute('contenteditable');
        if (n.classList) n.classList.remove('fr-text-edit');
      });
      return '<!DOCTYPE html>\n' + c.outerHTML;
    } catch (e) { return F.html; }
  }
  function eachNode(list, fn) { for (var i = 0; i < list.length; i += 1) fn(list[i]); }

  function frAnalysisPrompt(size, ch) {
    var k = (1080 / (size.w || 1080)).toFixed(3);
    return [
      '你是一名资深视觉设计师，擅长把设计稿拆解成可编辑的图层。这是一张设计稿 / 信息图（原图 ' + size.w + '×' + size.h + ' 像素）。',
      '目标：把它还原到一张宽 1080px、高 ' + ch + 'px 的画布上（等比缩放，1 原图像素 ≈ ' + k + ' 画布像素）。',
      '请先做「结构分析」，只输出文字，不要输出任何代码、JSON 或 Markdown 代码块。',
      '必须包含四部分：',
      '一、版式：整张图分成几个区块，每个区块是网格 / 流式 / 蜂窝 / 环形 / 时间轴 / 自由摆放，行列数，区块之间如何对齐。',
      '二、元素清单：逐个列出所有可见元素，每个元素一行，格式：',
      '  [编号] 类型｜所属区块｜x,y,w,h（画布像素）｜颜色（十六进制）｜文字内容（原样照抄）',
      '  类型只能用：容器 / 图表 / 形状 / 文字 / 数字 / 标签 / 图标 / 图片 / 分隔线。形状与它上面的文字要分成两个元素；图表本体与图表层画不出来的文字要分成两个元素（图表层会自己画的名称、数值、百分比不要再拆出来）。',
      '  蜂窝、不规则图形要把每个独立单元（每个格子）单独列出来，并写清形状种类与顶点坐标。',
      '  凡是图形，先按图层拆一遍再判断：图表本体（含标题）是一层；图表层画不出来的文字（环心合计与口径、图注、单位、来源）是第二层；纹理、插画、装饰是第三层。三层各自独立成元素，不要合并。',
      '  【去重原则·必须遵守】凡是图表组件会自己画出来的信息——扇区 / 柱 / 折线的名称、数值与百分比、引线、端点圆点、坐标轴刻度、轴标签、图例、图表标题——只在「图表」这一个元素上声明一次，绝对不要再另外列为文字 / 标签 / 形状元素。原图上确实画了两遍，也只留图表层这一遍。',
      '  然后补一句判断：这个图形属于「标准统计图表」还是「示意图 / 定制图形」。判断只看数据结构，不看样式：有分类 + 数值、份额合计 100%、有坐标轴的柱 / 折线 / 面积 / 横向条形 / 饼 / 环形 / 玫瑰 / 矩形树图 / 漏斗 / 雷达 / 仪表盘，一律算标准统计图表；只有示意图、流程图、组织架构图、时间轴、蜂窝图、关系图、图标、插画、纹理才不算。样式差距（圆角扇段、缝宽、阴影、椭圆轮廓、3D 厚度、引线标签、渐变）一律不算理由。',
      '  【样式参数】如果是标准统计图表，在「图表」这一行后面补注原图的样式：radius=圆角像素、gap=扇段缝宽像素、grad=linear/radial/无、shadow=投影模糊半径、labelPos=outside/inside、labelSize=标签字号。看不清的项就写「无」，不要猜。',
      '  【重要】这一段只是你的分析，**不是最终决定**。每块图形到底怎么处理，要按下面「五、图表判定」的格式逐块上报，由用户来定；你只负责如实说明「引擎能不能画、要不要降维、你为什么拿不准」，不许自己替用户决定。',
      '  份额类图形（饼 / 环形）：在「图表」这一行后面直接补注数据即可——cats=[扇区名,按原图顺序]、values=[对应数值或百分比]、colors=[逐段十六进制色]；不要再把扇区名、百分比、引线、圆点各列成独立元素。只有环心上的合计 / 口径文字才单独列成一个文字元素。',
      '三、配色与字体：背景色、主色、辅色、强调色；字号至少列出 3 档并说明各用于什么。',
      '四、不确定项：看不清的文字、拿不准的间距，逐条写明。',
      '五、图表判定（这一段会被程序读取，必须严格按格式，一行一块，不要写任何多余的话）：',
      '  每块图形（凡是有形状的、不是纯文字的）都必须给一行判定，一块都不能漏。',
      '  判定行格式：VERDICT|元素编号|结论|说明',
      '  结论只能填下面六个之一：',
      '    engine      是统计图表，图表引擎能直接画',
      '    downgrade   是统计图表，但引擎需要「降维」才能画。说明里写清：原图是什么样子、能退化成引擎的什么图型',
      '    unsupported 是统计图表，但引擎确实做不了。说明里写清：为什么做不了',
      '    nodata      是统计图表，但原图读不出可用的分类名或数值。说明里写清：缺的是什么',
      '    unsure      你拿不准它是统计图表还是示意图。说明里写清：你犹豫在哪',
      '    svg         不是统计图表（示意图 / 流程图 / 组织架构 / 时间轴 / 关系图 / 图标 / 插画 / 纹理），直接手绘',
      '  判断只看数据结构，不看样式。原图是 3D 饼图、椭圆轮廓、异形扇段、带厚度的柱子、圆角、阴影、渐变、引线标签——这些一律算「样式差异」，',
      '  引擎按默认 2D 样式画就行，不许因此判成 unsupported。3D 饼 → 判 downgrade（可退化成 2D 饼）；椭圆 / 异形轮廓 → 判 downgrade（可退化成正圆）。',
      '  拿不准就老实判 unsure，不要自己替用户做决定，也不要为了省事一律判 svg 或一律判 engine。',
      '要求：位置尺寸按比例估算到整数像素即可，但相对关系（谁在谁上方、谁大谁小、间距是否均匀）必须与原图一致；不要遗漏小字、角标、免责声明。'
    ].join('\n');
  }

  /* ── 图表判定：AI 上报（只当参考） ──────────────────────────────
     口径（用户 2026-12-04 改定）：
       AI 的判断**不再决定问不问**。每生成一个组件，都由「生成后逐块必问」把
       图里可能是统计图表的块列出来让用户选 图表引擎 / 纯 SVG（见 frScanChartBlocks）。
       这里保留 VERDICT 解析只是为了把 AI 的判断当参考信息用，不再据此弹窗、
       也不再注入生成提示词。`ask` 字段保留旧语义，供校验脚本与历史数据使用。 */

  var FR_VERDICTS = ['engine', 'downgrade', 'unsupported', 'nodata', 'unsure', 'svg'];
  /* 这四种必须问用户 */
  var FR_ASK = { downgrade: 1, unsupported: 1, nodata: 1, unsure: 1 };

  var FR_VERDICT_LABEL = {
    engine: '引擎能做',
    downgrade: '需要降维',
    unsupported: '引擎做不了',
    nodata: '读不出数据',
    unsure: 'AI 拿不准',
    svg: '非图表'
  };

  function parseChartVerdicts(text) {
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
      if (FR_VERDICTS.indexOf(kind) < 0) continue;
      if (!no || seen[no]) continue;
      seen[no] = 1;
      out.push({
        no: no,
        kind: kind,
        why: p.slice(3).join('|').trim(),
        ask: !!FR_ASK[kind],
        brief: frElementBrief(text, no)
      });
    }
    return out;
  }

  /* 从分析里把这一块的「类型｜位置」捞出来，弹窗里好让用户对照着认 */
  function frElementBrief(analysis, no) {
    var src = String(analysis || '');
    var key = String(no).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var m = new RegExp('^\\s*\\[' + key + '\\]\\s*(.+)$', 'm').exec(src);
    if (!m) return '';
    var parts = m[1].split(/｜|\|/).map(function (s) { return s.trim(); });
    var type = parts[0] || '';
    var pos = parts[2] || '';
    var brief = type;
    if (pos) brief += ' · ' + pos;
    return brief.slice(0, 80);
  }

  /* 把用户的决定写成生成代码时要遵守的硬约束 */
  function frDecisionBlock(decisions, verdicts) {
    if (!decisions) return '';
    var byNo = {};
    verdicts.forEach(function (v) { byNo[v.no] = v; });
    var lines = [];
    Object.keys(decisions).forEach(function (no) {
      var v = byNo[no] || {};
      if (decisions[no] === 'engine') {
        lines.push('  · 元素 #' + no + '（' + (FR_VERDICT_LABEL[v.kind] || '') + '）：用户选择【强制用引擎】。' +
          '这一块必须写成 data-role="chart" 的数据节点，样式完全不要管——正圆、默认配色或取原图主色都行，' +
          '只按原图的数据和内容重新画。绝不许手绘成死 SVG。');
      } else {
        lines.push('  · 元素 #' + no + '（' + (FR_VERDICT_LABEL[v.kind] || '') + '）：用户选择【改成 SVG】。' +
          '这一块按原图坐标与取色手绘死 SVG，data-role 用 shape，不要写 data-chart-*。');
      }
    });
    if (!lines.length) return '';
    return [
      '',
      '【用户已经亲自定夺的块 —— 优先级最高，和上面任何规则冲突时以这里为准】',
      lines.join('\n'),
      '除上面列出的这些块以外，其余图形一律按 (a) 数据化，不许手绘。'
    ].join('\n');
  }

  /* ── 生成后逐块必问：图表引擎 还是 纯 SVG ──────────────────────
     口径（用户定的）：AI 的判断只当参考，不许替用户决定。
     每生成一个组件，都把图里「可能是统计图表」的块逐块列出来让用户选：
       · 现在是引擎图表的块  → 保持引擎 / 改成 SVG
       · 现在是手绘、但看着像统计图表的块 → 改成引擎 / 保持 SVG
     选完只要有块和现状不一样，就自动跑一轮带决策的修正把它落到代码里。
     候选完全来自**生成后的真实代码**，所以 AI 判错、漏报都不影响 —— 它判它的，用户定用户的。 */

  /* 手绘块里「看着像统计图表」的启发式：同类图元 ≥3 个 + 数值文本 ≥3 处 + 块够大 */
  function frSuspectChart(el) {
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
    var txt = String(el.textContent || '');
    var nums = txt.match(/\d+(?:\.\d+)?\s*%?/g) || [];
    if (nums.length < 3) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 160 || r.height < 90) return false;
    return true;
  }

  /* 扫描生成结果，返回需要用户定夺的块：[{ key, current, brief, text }] */
  function frScanChartBlocks(F) {
    var doc = F && F.ctl && F.ctl.doc;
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
        key: keyOf(c),
        current: 'engine',
        brief: briefOf(c),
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
      if (!frSuspectChart(el)) continue;
      hit.push(el);
    }
    /* 只留最外层：内层已被外层包住的不再单独列 */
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

  /* 逐块选择弹窗。返回 { key: 'engine' | 'svg' }；取消返回 null（= 全部保持现状）。 */
  function askChartChoice(items) {
    return new Promise(function (resolve) {
      var picks = {};
      items.forEach(function (it) { picks[it.key] = it.current; });
      var mask = h('div', 'cs-vd-mask');
      var box = h('div', 'cs-vd');
      var head = h('div', 'cs-vd-head');
      head.appendChild(h('div', 'cs-vd-title', '有 ' + items.length + ' 块图形需要你定夺：图表引擎 还是 纯 SVG'));
      head.appendChild(h('div', 'cs-vd-sub',
        'AI 的判断只作参考，最终由你决定。图表引擎 = 数据可改、可绑 Wind，样式由引擎统一；' +
        '纯 SVG = 逐像素贴原图，但数据从此不可改、不可绑 Wind。默认保持现状，你只要改想改的那几块。'));
      box.appendChild(head);

      var body = h('div', 'cs-vd-body');
      items.forEach(function (it) {
        var card = h('div', 'cs-vd-card');
        var top = h('div', 'cs-vd-top');
        top.appendChild(h('span', 'cs-vd-no', it.key));
        top.appendChild(h('span', 'cs-vd-kind is-' + it.current,
          it.current === 'engine' ? '现在是图表引擎' : '现在是手绘 SVG'));
        if (it.brief) top.appendChild(h('span', 'cs-vd-brief', it.brief));
        card.appendChild(top);
        if (it.current === 'engine' && it.chartType) {
          card.appendChild(h('div', 'cs-vd-why', '图型：' + it.chartType + (it.title ? ' · ' + it.title : '')));
        } else if (it.current === 'svg') {
          card.appendChild(h('div', 'cs-vd-why', '这一块现在按原图逐元素手绘，结构上看着像统计图表（有重复图元 + 多个数值）。'));
        }

        var opts = h('div', 'cs-vd-opts');
        var mkOpt = function (val, title, desc) {
          var o = h('button', 'cs-vd-opt' + (picks[it.key] === val ? ' is-on' : ''));
          o.type = 'button';
          o.appendChild(h('b', null, title));
          o.appendChild(h('span', null, desc));
          o.addEventListener('click', function () {
            picks[it.key] = val;
            Array.prototype.forEach.call(opts.children, function (c) { c.classList.remove('is-on'); });
            o.classList.add('is-on');
          });
          return o;
        };
        opts.appendChild(mkOpt('engine', '图表引擎', '数据可改、可绑 Wind；圆角 / 投影 / 引线标签由引擎统一排。'));
        opts.appendChild(mkOpt('svg', '纯 SVG', '逐像素贴原图，保真度最高；数据从此不可改、不可绑 Wind。'));
        card.appendChild(opts);
        body.appendChild(card);
      });
      box.appendChild(body);

      var foot = h('div', 'cs-vd-foot');
      foot.appendChild(h('div', 'cs-vd-note', '不记住你的选择，以后每次生成都会再问。取消 = 全部保持现状。'));
      var acts = h('div', 'cs-vd-acts');
      acts.appendChild(btn('as-btn', '全部保持现状', function () { close(null); }));
      acts.appendChild(btn('as-btn as-btn-primary', '按上面的选择继续', function () { close(picks); }));
      foot.appendChild(acts);
      box.appendChild(foot);
      mask.appendChild(box);
      document.body.appendChild(mask);

      function onKey(e) { if (e.key === 'Escape') close(null); }
      document.addEventListener('keydown', onKey);

      function close(val) {
        document.removeEventListener('keydown', onKey);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(val);
      }
    });
  }

  /* 把用户的选择写成修正轮必须照办的硬约束（按 data-k 指认，不依赖 AI 的元素编号） */
  function frKeyDecisionNote(items) {
    if (!items || !items.length) return '';
    var lines = [];
    items.forEach(function (it) {
      if (it.pick === 'svg') {
        lines.push('  · 节点 data-k="' + it.key + '"（' + (it.brief || '') + '）：用户选择【改成纯 SVG】。' +
          '这一块按原图坐标与取色手绘死 SVG：data-role 改成 shape，删掉全部 data-chart-* 属性，不再是图表节点；' +
          '分类名、数值、图例、坐标轴、标签全部按原图手写出来。');
      } else {
        lines.push('  · 节点 data-k="' + it.key + '"（' + (it.brief || '') + '）：用户选择【改成图表引擎】。' +
          '这一块必须改写成 data-role="chart" 的数据节点：data-chart-type 按原图图型选，分类名写进 data-chart-cats，' +
          '数值与逐段颜色写进 data-chart-series；节点里不许再出现 <svg> / <path> / <polygon> / <circle> 之类手绘图元，' +
          '扇区名 / 数值 / 图例 / 轴标签一律交给图表层，不要再手写一遍。');
      }
    });
    return [
      '【用户亲自定夺的块 —— 优先级最高，修正时绝不许推翻】',
      lines.join('\n'),
      '除上面列出的这些块以外，其余内容保持不变。'
    ].join('\n');
  }

  /* AI 没按格式上报时的补救：只让它补这一段，不重新分析 */
  function frVerdictPrompt(analysis) {
    return [
      '下面是针对一张设计稿的「结构分析」。请只做一件事：把其中每一块图形（凡是有形状的、不是纯文字的）的判定补出来。',
      '只输出 VERDICT 行，一行一块，不要任何解释、不要代码块、不要别的内容。',
      '格式：VERDICT|元素编号|结论|说明',
      '结论只能填：engine / downgrade / unsupported / nodata / unsure / svg',
      '  engine      是统计图表，图表引擎能直接画',
      '  downgrade   是统计图表，但引擎需要降维才能画（说明写清：原图什么样、能退化成什么）',
      '  unsupported 是统计图表，但引擎确实做不了（说明写清：为什么）',
      '  nodata      是统计图表，但原图读不出可用的分类名或数值（说明写清：缺什么）',
      '  unsure      你拿不准它是统计图表还是示意图（说明写清：犹豫在哪）',
      '  svg         不是统计图表（示意图 / 流程图 / 组织架构 / 时间轴 / 关系图 / 图标 / 插画 / 纹理），直接手绘',
      '样式差异（3D、椭圆、异形、圆角、阴影、渐变、引线标签）一律不算做不了：3D 饼 → downgrade，椭圆 / 异形轮廓 → downgrade。',
      '拿不准就老实判 unsure，不要替用户做决定。',
      '',
      '结构分析：',
      analysis
    ].join('\n');
  }

  function frCodePrompt(size, ch, analysis, decisions, verdicts) {
    return [
      '下面是针对一张设计稿的「结构分析」。请依据它，把这张图 1:1 还原成一份可编辑的 HTML 版式。',
      '只输出代码：以 <!DOCTYPE html> 开头、以 </html> 结尾，不要任何解释、不要 Markdown 代码块。',
      '',
      '【硬性要求，违反任意一条都会被拒收】',
      '1. 画布：body 下只有一个根节点 <div data-k="canvas" data-role="container" style="position:relative;width:1080px;height:' + ch + 'px;overflow:hidden;background:背景色">，所有内容都放在它里面。坐标一律写像素绝对值，不要用 %、vw、auto、calc、rem。',
      '2. 自由度：任意版式都可以做——absolute / grid / flex / 内联 SVG 随意混用；渐变、阴影、圆角、透明度、旋转、描边尽量贴近原图。蜂窝、环形、不规则图形用 <polygon> / <path> / <circle> / <ellipse> 画，不要用图片代替，也不要退化为横条或表格。',
      '3. 原子化：每个可见元素是一个独立节点，必须带 data-k="唯一英文id" 和 data-role（container / shape / text / icon / chart / deco）。形状与它上面的文字是两个节点；一组重复图形（如多个六边形）每个都是独立节点，不要合并成一个 path。',
      '4. 文字必须是真文字：HTML 文本或 SVG <text>。禁止把文字做进路径或图片，禁止用 emoji 当图标，禁止省略成"…"。每个文字节点显式写 font-family、font-size、font-weight、line-height、color。',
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
      '   (c) 结构分析里「五、图表判定」只是 AI 自己的判断，仅供参考，**不替你做决定**：生成完成后程序会把每一块图形拿给用户逐块定夺（图表引擎 / 纯 SVG），再按用户的选择修正一轮。所以这一轮你按 (a) 优先数据化的原则画就行，不要因为拿不准就停下来，也不要因为判成 svg 就偷懒不画。',
      '   标成 engine 的按 (a) 做，标成 svg 的按 (b) 做。',
      '10. 文字**绝对禁止**用 transform 做非等比缩放来把字「压进」某个宽度——',
      '   也就是不许写 transform:scaleX(0.89) / scaleY(...) / matrix(sx, 0, 0, sy, ...) 且 sx≠sy / skew(...)。',
      '   那会把字形压扁，是一眼就能看出来的失真，比「字稍微小一点」严重得多。',
      '   宽度不够时只有三种合法做法：① 调小 font-size；② 把这个文字节点的 width 写宽一些（文字节点可以比它底下的色板宽，配合 text-align:center 即可）；③ 允许换行（去掉 white-space:nowrap）。',
      '   允许的 transform 只有两种：整体旋转 rotate(...)、整体等比缩放 scale(同一个数)。',
      '   位置一律用 left / top 写，不要用 translate。',
      frDecisionBlock(decisions, verdicts),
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

  function frFixPrompt(F, m, note) {
    var info = F.info || {};
    var lines = [
      '你是严格的视觉校对员。给你三样东西：',
      '① 原设计稿（第一张图）；② 按要求生成的版式渲染出来的截图（第二张图）；③ 该版式的 HTML 源码。',
      '请逐项核对：元素有无遗漏或多出、位置与大小、颜色、字号、文字内容、对齐与间距。针对每一处差异修正源码。',
      '只输出修正后的完整 HTML（以 <!DOCTYPE html> 开头、</html> 结尾），不要解释、不要代码块。',
      '必须保留原有的 data-k / data-role 标注方式与全部硬性要求：画布宽 1080px' + (info.canvasH ? '、高 ' + info.canvasH + 'px' : '') + '、坐标为像素绝对值、每个可见元素独立节点、文字必须是真文字、不要 <script> 与外链资源。',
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
      '若确实没有差异，原样输出源码。'
    ];
    /* 用户亲自定夺过的那几块，修正轮绝不许推翻 */
    var fixDecide = frDecisionBlock(F.decisions, F.verdicts || []);
    if (fixDecide) {
      lines.push(fixDecide.replace('【用户已经亲自定夺的块 —— 优先级最高，和上面任何规则冲突时以这里为准】',
        '【用户已经亲自定夺的块 —— 优先级最高，修正时绝不许推翻】'));
    }
    /* 生成后用户逐块选过（引擎 / SVG）的块，按 data-k 指认，优先级同样最高 */
    var keyDecide = frKeyDecisionNote(F.keyPicks || []);
    if (keyDecide) lines.push(keyDecide);
    if (note && String(note).trim()) {
      lines.push('', '【本次额外要求，优先满足】', String(note).trim());
    }
    lines.push('', 'HTML 源码：', F.html);
    return lines.join('\n');
  }

  function paintFree() {
    var m = cur();
    var F = freeState(m);
    var host = S.refs.stage;
    if (!host) return;
    if (R && typeof R.disposeCharts === 'function') R.disposeCharts(host);
    if (!F.html || !FR) {
      host.innerHTML = '';
      host.style.height = '';
      host.appendChild(h('div', 'cs-empty', !FR ? '自由版式内核没有加载出来，请刷新页面' : '左侧上传图片后点「开始解析」，这里会显示 AI 还原的可编辑版式'));
      return;
    }
    var width = Math.max(320, Math.min(880, (S.refs.stageWrap.clientWidth || 880) - 48));
    /* 同一份 HTML 只挂一次：右栏刷新、改配置都会走到这里，不能把用户正在编辑的画布重挂掉 */
    if (F.ctl && F.src === F.html && F.ctl.wrap.parentNode === host) {
      F.ctl.opt.maxWidth = width;
      F.ctl.fit();
      return;
    }
    teardownFree();
    host.innerHTML = '';
    F.src = F.html;
    F.ctl = FR.mount(host, F.html, { width: 1080, maxWidth: width });
    /* 复刻结果里如果带 data-chart-*（柱状 / 折线 / 饼 …），先按数据预渲染一遍，
       不然没进编辑态时用户看到的只是一个空框 */
    if (typeof F.ctl.paintCharts === 'function') {
      F.ctl.paintCharts();
      if (F.ctl.ready && typeof F.ctl.ready.then === 'function') {
        var ctl0 = F.ctl;
        ctl0.ready.then(function () {
          if (F.ctl === ctl0) ctl0.paintCharts();
        });
      }
    }
    F.ctl.on('select', function (id) {
      F.sel = id;
      if (S.rightTab === 'props') renderRight();
    });
    F.ctl.on('change', function () { scheduleFreeProps(); });
  }

  function scheduleFreeProps() {
    clearTimeout(scheduleFreeProps._t);
    scheduleFreeProps._t = setTimeout(function () {
      if (S.mode === 'image' && S.rightTab === 'props' && !S.busy) renderRight();
    }, 90);
  }

  function toggleFreeEdit() {
    var F = freeState(cur());
    if (!F.ctl) { toast('还没有可编辑的版式'); return; }
    F.editing = !F.editing;
    F.ctl.setEditing(F.editing);
    F.sel = null;
    S.rightTab = 'props';
    renderCenter();
    renderRight();
    toast(F.editing
      ? '已开启编辑：点选元素拖动，拖角缩放，双击文字改内容；Alt+点选父级，Delete 删除，方向键微调，Ctrl+Z 撤销'
      : '已结束编辑');
  }

  /* 原图与渲染结果都补白到同一尺寸再比：高度不一致也算差异，不再只比上半截 */
  function diffPadded(a, b) {
    var W = Math.max(a.width, b.width);
    var H = Math.max(a.height, b.height);
    function pad(c) {
      var o = document.createElement('canvas');
      o.width = W;
      o.height = H;
      var x = o.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, W, H);
      x.drawImage(c, 0, 0);
      return o;
    }
    return diffCanvases(pad(a), pad(b));
  }

  /* 图表节点在 8×8 网格里占了哪些格：用来把「图表区」和「排版区」的相似度分开报。
     混成一个总分会掩盖问题——图表是算出来的，本来就比手绘排版难贴近原图，
     总分被图表拖低时看不出到底是排版没还原还是图表样式没还原。 */
  function chartCellsOf(ctl, W, H) {
    var set = {};
    if (!ctl || !ctl.doc || !ctl.doc.body) return set;
    var nodes;
    try { nodes = ctl.doc.body.querySelectorAll('[data-chart-type],[data-chart],[data-role="chart"]'); }
    catch (e) { return set; }
    var base = ctl.doc.body.getBoundingClientRect();
    var bw = base.width || 1;
    var bh = base.height || 1;
    Array.prototype.forEach.call(nodes, function (n) {
      var r = n.getBoundingClientRect();
      if (!r.width || !r.height) return;
      /* 换算成比对画布（宽 W 高 H）上的像素范围，再落到 8×8 格 */
      var x0 = (r.left - base.left) / bw * W;
      var x1 = (r.right - base.left) / bw * W;
      var y0 = (r.top - base.top) / bh * H;
      var y1 = (r.bottom - base.top) / bh * H;
      var c0 = Math.max(0, Math.min(7, Math.floor(x0 * 8 / W)));
      var c1 = Math.max(0, Math.min(7, Math.floor(x1 * 8 / W)));
      var r0 = Math.max(0, Math.min(7, Math.floor(y0 * 8 / H)));
      var r1 = Math.max(0, Math.min(7, Math.floor(y1 * 8 / H)));
      for (var ry = r0; ry <= r1; ry += 1) {
        for (var cx = c0; cx <= c1; cx += 1) set[ry * 8 + cx] = 1;
      }
    });
    return set;
  }

  /* 把 64 格的相似度按「图表区 / 排版区」分别汇总 */
  function zoneScores(cells, chartSet) {
    var c = { sum: 0, n: 0 };
    var l = { sum: 0, n: 0 };
    for (var i = 0; i < cells.length; i += 1) {
      var s = cells[i] == null ? 1 : cells[i];
      if (chartSet[i]) { c.sum += s; c.n += 1; } else { l.sum += s; l.n += 1; }
    }
    return {
      chart: c.n ? Math.round(c.sum / c.n * 1000) / 1000 : null,
      layout: l.n ? Math.round(l.sum / l.n * 1000) / 1000 : null,
      chartCells: c.n
    };
  }

  async function freeCompare() {
    var m = cur();
    var F = freeState(m);
    if (S.mode !== 'image' || !F.ctl || !m.image.dataUrl) return null;
    var cv = await F.ctl.snapshotCanvas(720);
    var orig = await loadCanvas(m.image.dataUrl, 720);
    if (!cv || !orig) { m.compare = null; return null; }
    var diff = diffPadded(orig, cv);
    var chartSet = chartCellsOf(F.ctl, diff.width || 720, diff.height || 720);
    var zones = zoneScores(diff.cells, chartSet);
    m.compare = {
      score: diff.score,
      cells: diff.cells,
      width: diff.width,
      height: diff.height,
      /* 分区相似度：图表区单独看，排版区单独看 */
      chartScore: zones.chart,
      layoutScore: zones.layout,
      chartCells: zones.chartCells,
      resultUrl: cv.toDataURL('image/jpeg', 0.86),
      heatUrl: heatmapUrl(diff.cells)
    };
    return diff.score;
  }

  /* 修正轮：原图 + 当前渲染截图 + 当前源码 → 新源码；新版本若明显更差就退回 */
  async function frRevise(F, m, note, label) {
    if (!F.ctl) return false;
    F.html = frCurrentHtml(F);
    var shot = await F.ctl.snapshotCanvas(720);
    if (!shot) throw new Error('当前环境无法截图比对');
    var text = await askAI([
      { role: 'system', content: '只输出修正后的完整 HTML 文档，不要解释、不要代码块。' },
      { role: 'user', content: [
        { type: 'text', text: frFixPrompt(F, m, note) },
        { type: 'image_url', image_url: { url: m.image.dataUrl } },
        { type: 'image_url', image_url: { url: shot.toDataURL('image/jpeg', 0.86) } }
      ] }
    ], 0, LONG_STEP, LONG_TOKENS);
    var got = FR.extractHtml(text);
    if (!got.ok) throw new Error(got.error);
    var keep = F.html;
    var s1 = m.compare ? m.compare.score : null;
    F.html = got.html;
    F.editing = false;
    F.sel = null;
    renderCenter();
    await frMounted(F);
    var s2 = await freeCompare();
    if (s1 != null && s2 != null && s2 + 0.015 < s1) {
      F.html = keep;
      renderCenter();
      await frMounted(F);
      await freeCompare();
      toast('修正版反而离原图更远，已保留上一版');
      return false;
    }
    pushHistory((label || '修正') + ' · 第 ' + (m.round + 1) + ' 版', null, { html: F.html, score: s2, prevScore: s1 });
    return true;
  }

  async function parseImage() {
    var m = ms('image');
    var F = freeState(m);
    if (!m.image.dataUrl) { toast('先选一张图片'); return; }
    if (!FR) { toast('自由版式内核没有加载出来，请刷新页面'); return; }
    if (!checkAI()) return;
    var started = Date.now();
    m.startedAt = started;
    var hint = '通常 1–2 分钟，请不要关闭窗口';
    busy(true, 'AI 正在分析版式结构', hint);
    try {
      var size = await imageSize(m.image.dataUrl);
      var ch = Math.max(240, Math.round(1080 * size.h / size.w));
      F.analysis = '';
      F.html = '';
      F.info = null;
      F.editing = false;
      F.sel = null;
      m.ir = null;
      m.compare = null;
      m.round = 0;
      teardownFree();
      renderCenter();

      setBusyMsg('第 1 步 / 3 · 分析版式结构（区块、元素、配色）', hint);
      var analysis = await askAI([
        { role: 'system', content: '只输出文字分析，不要代码。' },
        { role: 'user', content: [
          { type: 'text', text: frAnalysisPrompt(size, ch) },
          { type: 'image_url', image_url: { url: m.image.dataUrl } }
        ] }
      ], 0, Math.max(120, cfg.stepTimeout));
      F.analysis = String(analysis || '').trim().slice(0, 16000);
      pushHistory('结构分析', null, { analysis: F.analysis });

      /* AI 逐块上报判定 —— 只当参考，不再据此决定问不问、也不再注入生成提示词：
         口径是「每生成一个组件都问用户一次」，AI 判错也不影响结果。 */
      var verdicts = parseChartVerdicts(F.analysis);
      if (!verdicts.length) {
        /* 没按格式上报就再要一次；拿不到也无所谓，后面按真实代码扫 */
        setBusyMsg('第 1 步 / 3 · 补要图表判定', hint);
        try {
          var again = await askAI([
            { role: 'system', content: '只输出 VERDICT 行，不要解释、不要代码块。' },
            { role: 'user', content: [
              { type: 'text', text: frVerdictPrompt(F.analysis) },
              { type: 'image_url', image_url: { url: m.image.dataUrl } }
            ] }
          ], 0, Math.max(90, cfg.stepTimeout));
          verdicts = parseChartVerdicts(again);
        } catch (eV) { /* 补救失败就按「没上报」处理 */ }
      }
      F.verdicts = verdicts;
      F.decisions = {};
      F.keyPicks = [];

      setBusyMsg('第 2 步 / 3 · 生成可编辑版式（HTML + SVG）', '代码较长，通常 40–120 秒');
      var code = await askAI([
        { role: 'system', content: '只输出完整的 HTML 文档，不要解释、不要代码块。' },
        { role: 'user', content: [
          { type: 'text', text: frCodePrompt(size, ch, F.analysis, {}, verdicts) },
          { type: 'image_url', image_url: { url: m.image.dataUrl } }
        ] }
      ], 0, LONG_STEP, LONG_TOKENS);
      var got = FR.extractHtml(code);
      if (!got.ok) throw new Error(got.error);
      F.html = got.html;
      F.info = { truncated: got.truncated, w: size.w, h: size.h, canvasH: ch };
      m.round = 1;
      renderCenter();
      await frMounted(F);
      var s1 = await freeCompare();
      pushHistory('生成版式 · 第 1 版', null, { html: F.html, score: s1, raw: String(code).slice(0, 20000) });

      /* 生成后逐块必问：图表引擎 还是 纯 SVG。候选来自真实代码，AI 判错也拦不住用户 */
      var blocks = frScanChartBlocks(F);
      if (blocks.length) {
        busy(false);
        var picks = await askChartChoice(blocks);
        busy(true, '正在按你的选择调整', hint);
        if (picks) {
          var changed = [];
          blocks.forEach(function (b) {
            if (picks[b.key] && picks[b.key] !== b.current) {
              changed.push({ key: b.key, brief: b.brief, pick: picks[b.key], current: b.current });
            }
          });
          F.keyPicks = changed;
          if (changed.length) {
            setBusyMsg('第 3 步 / 4 · 按你的选择调整 ' + changed.length + ' 块', '通常 40–120 秒');
            try {
              if (await frRevise(F, m, frKeyDecisionNote(changed), '按你的选择调整')) {
                m.round += 1;
                toast('已按你的选择调整 ' + changed.length + ' 块');
              }
            } catch (e3) {
              toast('按选择调整没有成功，已保留第一版：' + (e3 && e3.message ? e3.message : e3));
            }
          } else {
            toast('全部保持现状');
          }
        }
      }

      if (cfg.selfCheck && m.round < cfg.maxRounds) {
        setBusyMsg('第 4 步 / 4 · 对照原图自动校对', '把渲染截图与原图一起交给模型逐项核对，通常 30–90 秒');
        try {
          if (await frRevise(F, m, '', '自动校对')) m.round += 1;
        } catch (e2) {
          toast('自动校对没有成功，已保留上一版：' + (e2 && e2.message ? e2.message : e2));
        }
      }
      m.elapsed = (Date.now() - started) / 1000;
      renderCenter();
      renderRight();
      paintStatus();
      if (F.info.truncated) toast('模型输出疑似被截断，版式可能不完整，可点「再修一轮」');
      else toast('复刻完成：点「开始编辑」即可拖动、缩放、改字');
    } catch (e) {
      toast('解析失败：' + (e && e.message ? e.message : e));
      m.elapsed = (Date.now() - started) / 1000;
      renderCenter();
      renderRight();
    } finally {
      busy(false);
      renderLeft();
    }
  }

  async function fixRound() {
    var m = ms('image');
    var F = freeState(m);
    if (!F.html) { toast('先解析一次图片'); return; }
    if (m.round >= cfg.maxRounds) { toast('已经到最大修正轮次'); return; }
    if (!checkAI()) return;
    var started = Date.now();
    busy(true, '正在对照原图修正版式', '通常 40–120 秒');
    try {
      if (await frRevise(F, m, F.note || '', '再修一轮')) {
        m.round += 1;
        F.note = '';
        toast('已修正到第 ' + m.round + ' 版，可在「历史」里回到任意一版');
      }
      m.elapsed = (Date.now() - started) / 1000;
      renderCenter();
      renderRight();
    } catch (e) {
      toast('修正失败：' + (e && e.message ? e.message : e));
    } finally {
      busy(false);
      renderLeft();
    }
  }

  function freePropRow(label, node) {
    var r = h('div', 'cs-fr-row');
    r.appendChild(h('label', null, label));
    r.appendChild(node);
    return r;
  }

  /* 自由版式的图表数据面板：
     改数字 → ctl.setChart 即时重画 iframe 里的柱子/折线/扇区。
     输入过程用 silent 只重绘不广播 change（否则右栏被重建，输入框会失焦），
     失焦时才落一个撤销点。 */
  function freeChartPanel(p, ctl) {
    var box = h('div', 'cs-fr-chart');
    box.appendChild(h('label', 'cs-field-label', '图表数据（改数字即时生效）'));

    if (!p.chart) {
      box.appendChild(h('div', 'cs-hint',
        '这一块现在按原图逐元素手绘（静态图形）。如果它结构上其实是标准统计图表（有分类 + 数值、有坐标轴或等宽柱、或各扇区合计 100%），建议转成数据图表——图表层会自动补上圆角、投影、扇区缝和引线标签，改数字就能重画；原来的手绘装饰会被覆盖。'));
      box.appendChild(btn('cs-mini', '转为可编辑数据图表', function () {
        if (typeof window.confirm === 'function' &&
          !window.confirm('转成数据图表会用内置图表样式把这一块重画：改数字即可更新，圆角 / 投影 / 引线由图表层负责；当前手绘的图形与装饰会被覆盖，且不容易还原。确定要转吗？')) return;
        ctl.setChart(p.id, {
          chartType: 'bar',
          title: '',
          unit: '',
          categories: ['分类 1', '分类 2', '分类 3', '分类 4'],
          series: [{ name: '数值', values: [42, 68, 35, 86], color: '' }]
        });
        renderRight();
      }));
      return box;
    }

    var d = {
      chartType: p.chart.chartType,
      title: p.chart.title,
      unit: p.chart.unit,
      categories: p.chart.categories.slice(),
      series: p.chart.series.map(function (s) {
        var one = { name: s.name, values: s.values.slice(), color: s.color };
        if (s.colors && s.colors.length) one.colors = s.colors.slice();
        return one;
      })
    };
    function live() { ctl.setChart(p.id, d, { silent: true, noUndo: true }); }
    function commit() { ctl.setChart(p.id, d); }

    var typeSel = document.createElement('select');
    [
      ['bar', '柱状图'],
      ['line', '折线图'],
      ['area', '面积图'],
      ['hbar', '条形图（横向）'],
      ['pie', '饼图'],
      ['doughnut', '环形图'],
      ['rose', '玫瑰图'],
      ['treemap', '矩形树图'],
      ['funnel', '漏斗图'],
      ['radar', '雷达图'],
      ['gauge', '仪表盘']
    ].forEach(function (it) {
      var o = document.createElement('option');
      o.value = it[0];
      o.textContent = it[1];
      if (d.chartType === it[0]) o.selected = true;
      typeSel.appendChild(o);
    });
    typeSel.addEventListener('change', function () {
      d.chartType = typeSel.value;
      commit();
      renderRight();
    });
    box.appendChild(freePropRow('图表类型', typeSel));

    var titleInp = document.createElement('input');
    titleInp.type = 'text';
    titleInp.value = d.title || '';
    titleInp.placeholder = '图表标题（可留空）';
    titleInp.addEventListener('input', function () { d.title = titleInp.value; live(); });
    titleInp.addEventListener('change', commit);
    box.appendChild(freePropRow('标题', titleInp));

    var unitInp = document.createElement('input');
    unitInp.type = 'text';
    unitInp.value = d.unit || '';
    unitInp.placeholder = '单位，例如 亿元 / %';
    unitInp.addEventListener('input', function () { d.unit = unitInp.value; live(); });
    unitInp.addEventListener('change', commit);
    box.appendChild(freePropRow('单位', unitInp));

    box.appendChild(chartDataEditor(d, {
      onChange: live,
      onCommit: commit,
      onStruct: function () { commit(); renderRight(); }
    }));

    /* 样式参数：复刻要「像原图」就靠这些。数据仍然由 data-chart-* 驱动，
       样式单独挂在标签上，Wind 抓数不会把它们洗掉。 */
    var sty = (p.chart && p.chart.style) ? JSON.parse(JSON.stringify(p.chart.style)) : {};
    d.style = sty;
    var pieLike = d.chartType === 'pie' || d.chartType === 'doughnut' || d.chartType === 'rose';
    box.appendChild(h('label', 'cs-field-label', '样式（贴近原图用）'));
    function styNum(label, key, ph, min, max) {
      var inp = document.createElement('input');
      inp.type = 'number';
      inp.value = sty[key] == null ? '' : sty[key];
      inp.placeholder = ph;
      if (min != null) inp.min = String(min);
      if (max != null) inp.max = String(max);
      inp.addEventListener('input', function () {
        var v = inp.value.trim();
        sty[key] = v === '' ? null : Number(v);
        live();
      });
      inp.addEventListener('change', commit);
      box.appendChild(freePropRow(label, inp));
    }
    function stySel(label, key, opts) {
      var sel = document.createElement('select');
      opts.forEach(function (it) {
        var o = document.createElement('option');
        o.value = it[0];
        o.textContent = it[1];
        if (String(sty[key] || '') === it[0]) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        sty[key] = sel.value;
        commit();
        renderRight();
      });
      box.appendChild(freePropRow(label, sel));
    }
    if (pieLike) {
      styNum('扇段圆角', 'radius', '默认 6', 0, 40);
      styNum('扇段缝宽', 'gap', '默认 2', 0, 20);
      stySel('渐变', 'grad', [['', '无'], ['linear', '线性'], ['radial', '径向']]);
      styNum('投影模糊', 'shadow', '0 = 关', 0, 40);
      stySel('标签位置', 'labelPos', [['', '环外（默认）'], ['inside', '环内']]);
      styNum('标签字号', 'labelSize', '自动', 6, 40);
      if (d.chartType === 'doughnut') styNum('内径占比', 'inner', '默认 0.68', 0.1, 0.9);
    } else {
      styNum('圆角', 'radius', '默认 4', 0, 40);
      styNum('投影模糊', 'shadow', '0 = 关', 0, 40);
    }
    /* 标签由引擎自动避让；只有被手动拖过才给「恢复自动排布」 */
    var moved = 0;
    try { moved = ctl.countMovedLabels(p.id); } catch (e) { moved = 0; }
    if (moved) {
      box.appendChild(freePropRow('标签位置', btn('cs-mini', '恢复自动排布（' + moved + ' 个已手调）', function () {
        ctl.resetChartLabels(p.id);
        renderRight();
      })));
    }
    box.appendChild(h('div', 'cs-hint', '拖动或缩放这一块，图表会按新尺寸重新排版。标签由引擎自动避让、不会重叠；在画布上直接拖某个数据标签可以单独挪它，偏移会记住，改数字后仍跟着自己的扇区。'));
    return box;
  }

  /* 编辑态右栏：图层列表 + 选中元素的属性 */
  function buildFreeProps(host) {
    var m = cur();
    var F = freeState(m);
    var ctl = F.ctl;

    var nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.value = F.name || '';
    nameInp.placeholder = '存入组件库时使用的名字';
    nameInp.addEventListener('input', function () { F.name = nameInp.value; });
    host.appendChild(field('组件名称', nameInp));

    if (!F.html || !ctl) {
      host.appendChild(h('div', 'cs-hint', '还没有版式。左侧上传图片并点「开始解析」后，这里会显示图层与属性。'));
      return;
    }

    if (F.analysis) {
      var det = document.createElement('details');
      det.className = 'cs-fr-details';
      var sum = h('summary', null, '查看 AI 的结构分析');
      det.appendChild(sum);
      var preA = document.createElement('pre');
      preA.textContent = F.analysis;
      det.appendChild(preA);
      host.appendChild(det);
    }

    if (!F.editing) {
      host.appendChild(h('div', 'cs-hint', '点画布上方「开始编辑」，就能拖动、缩放、双击改字；这里会出现图层与属性。'));
      return;
    }

    var ops = h('div', 'cs-mini-ops');
    ops.appendChild(btn('cs-mini', '撤销', function () { ctl.undo(); }));
    ops.appendChild(btn('cs-mini', '重做', function () { ctl.redo(); }));
    host.appendChild(ops);

    var p = F.sel ? ctl.getProps(F.sel) : null;
    if (!p) {
      host.appendChild(h('div', 'cs-hint', '点画布上的元素，或在下方图层里点一项，就能改它的位置、尺寸、文字、颜色。'));
    } else {
      var grid = h('div', 'cs-fr-grid');
      function num(label, key, step) {
        var wrap = h('label', 'cs-fr-cell');
        wrap.appendChild(h('span', null, label));
        var ip = document.createElement('input');
        ip.type = 'number';
        ip.step = step || 1;
        ip.value = Math.round(p[key] * 100) / 100;
        ip.addEventListener('change', function () {
          var v = parseFloat(ip.value);
          if (!isFinite(v)) { ip.value = p[key]; return; }
          var patch = {};
          patch[key] = v;
          ctl.setProps(p.id, patch);
        });
        ip.addEventListener('keydown', function (e) { if (e.key === 'Enter') ip.blur(); e.stopPropagation(); });
        wrap.appendChild(ip);
        grid.appendChild(wrap);
      }
      num('X', 'x');
      num('Y', 'y');
      num('宽', 'w');
      if (!p.textNode) num('高', 'h');
      host.appendChild(grid);

      /* 图表块（或名字里明显是图表的块）给一份数据面板 */
      var looksChart = !!p.chart || /chart|graph|图表|柱状|折线|饼|环形|条形/i.test(String(p.role || '') + ' ' + String(p.key || ''));
      if (!p.textNode && looksChart) host.appendChild(freeChartPanel(p, ctl));

      function row(label, node) {
        var r = h('div', 'cs-fr-row');
        r.appendChild(h('label', null, label));
        r.appendChild(node);
        host.appendChild(r);
        return r;
      }
      function stopKey(e) { e.stopPropagation(); }
      function onCommit(fn) {
        return function (e) {
          var v = e.target.value;
          var patch = {};
          fn(v, patch);
          ctl.setProps(p.id, patch);
        };
      }

      if (p.textNode) {
        var ta = document.createElement('textarea');
        ta.rows = 3;
        ta.value = p.text;
        ta.addEventListener('change', onCommit(function (v, patch) { patch.text = v; }));
        ta.addEventListener('keydown', stopKey);
        row('文字', ta);
      }

      if (p.textNode) {
        var fs = document.createElement('input');
        fs.type = 'number';
        fs.min = 6;
        fs.max = 600;
        fs.value = Math.round(p.fontSize);
        fs.addEventListener('change', onCommit(function (v, patch) { if (v) patch.fontSize = parseFloat(v); }));
        fs.addEventListener('keydown', function (e) { if (e.key === 'Enter') fs.blur(); stopKey(e); });
        row('字号', fs);

        var fw = document.createElement('select');
        ['300', '400', '500', '600', '700', '800'].forEach(function (v) {
          var o = document.createElement('option');
          o.value = v;
          o.textContent = '字重 ' + v;
          if (String(p.fontWeight) === v) o.selected = true;
          fw.appendChild(o);
        });
        fw.addEventListener('change', onCommit(function (v, patch) { patch.fontWeight = v; }));
        fw.addEventListener('keydown', stopKey);
        if (p.textNode) row('字重', fw);

        var ff = document.createElement('select');
        [
          ['inherit', '沿用原字体'],
          ['"PingFang SC","Microsoft YaHei",sans-serif', '苹方 / 微软雅黑'],
          ['"DIN Alternate","Arial Narrow",Arial,sans-serif', 'DIN（数字）'],
          ['Georgia,"Songti SC","SimSun",serif', '衬线']
        ].forEach(function (it) {
          var o = document.createElement('option');
          o.value = it[0];
          o.textContent = it[1];
          ff.appendChild(o);
        });
        ff.addEventListener('change', onCommit(function (v, patch) { if (v && v !== 'inherit') patch.fontFamily = v; }));
        ff.addEventListener('keydown', stopKey);
        if (p.textNode) row('字体', ff);

        var al = document.createElement('select');
        [['left', '左对齐'], ['center', '居中'], ['right', '右对齐']].forEach(function (it) {
          var o = document.createElement('option');
          o.value = it[0];
          o.textContent = it[1];
          if (String(p.align) === it[0] || (it[0] === 'left' && String(p.align) === 'start')) o.selected = true;
          al.appendChild(o);
        });
        al.addEventListener('change', onCommit(function (v, patch) { patch.align = v; }));
        al.addEventListener('keydown', stopKey);
        if (p.textNode) row('对齐', al);
      }

      function colorRow(label, key, value) {
        var wrap = h('div', 'cs-fr-color');
        var ip = document.createElement('input');
        ip.type = 'color';
        ip.value = normHex(value) || (/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)|transparent/.test(value || '') ? '#ffffff' : '#000000');
        var tx = document.createElement('input');
        tx.type = 'text';
        tx.value = value || '';
        tx.placeholder = '#RRGGBB';
        function apply(v) {
          var hex = normHex(v);
          if (!hex) return false;
          var patch = {};
          patch[key] = hex;
          ip.value = hex;
          tx.value = hex;
          ctl.setProps(p.id, patch);
          return true;
        }
        ip.addEventListener('change', function () { apply(ip.value); });
        tx.addEventListener('change', function () { if (!apply(tx.value)) tx.value = value || ''; });
        ip.addEventListener('keydown', stopKey);
        tx.addEventListener('keydown', function (e) { if (e.key === 'Enter') tx.blur(); stopKey(e); });
        wrap.appendChild(ip);
        wrap.appendChild(tx);
        row(label, wrap);
      }

      if (p.textNode) colorRow('文字色', 'color', p.color);
      colorRow(p.svg || p.fillInShape ? '填充色' : '底色', 'bg', p.bg);

      if (!p.svg && !p.textNode) {
        var rd = document.createElement('input');
        rd.type = 'number';
        rd.min = 0;
        rd.max = 200;
        rd.value = parseInt(p.radius, 10) || 0;
        rd.addEventListener('change', onCommit(function (v, patch) { patch.radius = (parseFloat(v) || 0) + 'px'; }));
        rd.addEventListener('keydown', function (e) { if (e.key === 'Enter') rd.blur(); stopKey(e); });
        row('圆角', rd);
      }
      if (p.svg && !p.textNode) {
        colorRow('描边', 'stroke', p.stroke);
        var sw = document.createElement('input');
        sw.type = 'number';
        sw.min = 0;
        sw.max = 40;
        sw.step = 0.5;
        sw.value = parseFloat(p.strokeWidth) || 0;
        sw.addEventListener('change', onCommit(function (v, patch) { patch.strokeWidth = (parseFloat(v) || 0) + 'px'; }));
        sw.addEventListener('keydown', function (e) { if (e.key === 'Enter') sw.blur(); stopKey(e); });
        row('描边宽', sw);
      }

      var ops2 = h('div', 'cs-mini-ops');
      ops2.appendChild(btn('cs-mini', '复制', function () { ctl.duplicate(p.id); }));
      ops2.appendChild(btn('cs-mini', '上移一层', function () { ctl.order(p.id, -1); }));
      ops2.appendChild(btn('cs-mini', '下移一层', function () { ctl.order(p.id, 1); }));
      ops2.appendChild(btn('cs-mini cs-fr-danger', '删除', function () { ctl.remove(p.id); }));
      host.appendChild(ops2);
    }

    host.appendChild(h('label', 'cs-field-label', '图层（上层的排在前面）'));
    var list = h('div', 'cs-fr-layers');
    var items = ctl.list();
    if (!items.length) list.appendChild(h('div', 'cs-hint', '没有可编辑的图层'));
    items.forEach(function (it) {
      var r = h('div', 'cs-fr-layer' + (F.sel === it.id ? ' on' : ''));
      r.appendChild(h('i', null, it.role || it.tag));
      r.appendChild(h('b', null, it.key || it.tag));
      if (it.text) r.appendChild(h('span', null, it.text));
      r.addEventListener('click', function () { ctl.select(it.id); });
      list.appendChild(r);
    });
    host.appendChild(list);
  }

  async function saveFree() {
    var m = cur();
    var F = freeState(m);
    if (!F.ctl) { toast('还没有可保存的版式'); return; }
    var out = null;
    try { out = F.ctl.toHtml(); } catch (e) { out = null; }
    if (!out || !out.html) { toast('版式导出失败，无法保存'); return; }
    if (out.html.length > 380000) { toast('版式源码过大（' + Math.round(out.html.length / 1024) + 'KB），请删减图片后再保存'); return; }
    /* 没填名字就按时间自动编号：以前全叫「图片复刻组件」，
       卡片上名字一样、图又认不出来，根本分不清哪个是哪个 */
    var nm = String(F.name || '').trim();
    if (!nm) {
      var nd = new Date();
      var pad2 = function (v) { return String(v).padStart(2, '0'); };
      nm = '图片复刻组件 ' + pad2(nd.getMonth() + 1) + pad2(nd.getDate()) + '-' + pad2(nd.getHours()) + pad2(nd.getMinutes());
    }
    var payload = {
      kind: 'block',
      name: nm,
      group: '',
      tags: ['图片复刻', '自由版式'],
      note: '由图片复刻生成：文字与图形已烘焙为内联样式',
      span: 100,
      tpl: 'free-html',
      content: { html: out.html, w: out.w, h: out.h },
      bind: {},
      style: {},
      source: 'manual'
    };
    if (!smokeGuard(payload)) return;
    S.saving = true;
    if (S.refs.saveBtn) { S.refs.saveBtn.disabled = true; S.refs.saveBtn.classList.add('is-busy'); }
    try {
      var res = await api('/api/complib', { method: 'POST', body: payload });
      toast('已存入组件库：' + ((res.item && res.item.name) || nm));
      if (window.CompLib && typeof CompLib.reload === 'function') {
        try { await CompLib.reload(); } catch (e) { /* 列表刷新失败不影响保存结果 */ }
      }
      pushHistory('保存到组件库', null, { savedId: res.item && res.item.id });
    } catch (e) {
      toast('保存失败：' + (e && e.message ? e.message : e));
    } finally {
      S.saving = false;
      if (S.refs.saveBtn) { S.refs.saveBtn.disabled = false; S.refs.saveBtn.classList.remove('is-busy'); }
    }
  }

  /* ============================== 改造现有 ============================== */
  function buildRemixForm(form) {
    var m = ms('remix');
    var bar = h('div', 'cs-asset-bar');
    var q = document.createElement('input');
    q.type = 'search';
    q.placeholder = '搜索组件名 / 标签';
    q.value = m.remix.q || '';
    bar.appendChild(q);
    form.appendChild(bar);
    var grid = h('div', 'cs-remix-grid');
    form.appendChild(grid);

    var selected = m.remix.base ? h('div', 'cs-base-info') : null;
    if (selected) {
      selected.appendChild(h('b', null, '当前基底：' + (m.remix.base.name || '未命名')));
      selected.appendChild(h('span', null, (m.remix.base.kind === 'floor' ? '整层版式' : '单个组件') + ' · 保存时会新建副本'));
      form.appendChild(selected);
    }

    var instr = document.createElement('textarea');
    instr.rows = 3;
    instr.placeholder = '例如：改成深色底、把收益数字放大到 72 号、加一个标签组';
    instr.value = m.remix.instruction || '';
    instr.addEventListener('input', function () { m.remix.instruction = instr.value; });
    form.appendChild(field('改造指令', instr));

    var acts = h('div', 'cs-actions');
    var go = btn('as-btn as-btn-primary', '生成改版', function () { remixGenerate(); });
    go.disabled = m.busy || !m.remix.base;
    acts.appendChild(go);
    form.appendChild(acts);

    function fill() {
      grid.innerHTML = '';
      grid.appendChild(h('div', 'cs-hint', '正在读取组件库…'));
      api('/api/complib').then(function (data) {
        var list = data.items || [];
        var kw = String(m.remix.q || '').toLowerCase();
        if (kw) {
          list = list.filter(function (it) {
            return [it.name, it.group, (it.tags || []).join(' ')].join(' ').toLowerCase().indexOf(kw) >= 0;
          });
        }
        grid.innerHTML = '';
        if (!list.length) { grid.appendChild(h('div', 'cs-hint', '没有找到组件')); return; }
        list.forEach(function (it) {
          var card = btn('cs-remix-card' + (m.remix.base && m.remix.base.id === it.id ? ' on' : ''), '', function () {
            m.remix.base = it;
            m.ir = itemToIR(it);
            m.compare = null;
            pushHistory('载入基底：' + (it.name || ''), m.ir, { baseId: it.id });
            renderLeft();
            renderCenter();
            renderRight();
          });
          card.appendChild(h('b', null, it.name || '未命名'));
          card.appendChild(h('span', null, (it.groupLabel || '') + ' · ' + (it.kind === 'floor' ? '整层' : '组件')));
          grid.appendChild(card);
        });
      }).catch(function (e) {
        grid.innerHTML = '';
        grid.appendChild(h('div', 'cs-hint', '读取组件库失败：' + e.message));
      });
    }
    q.addEventListener('input', function () {
      m.remix.q = q.value.trim();
      fill();
    });
    fill();
  }

  async function remixGenerate() {
    var m = ms('remix');
    if (!m.remix.base) { toast('先选一个基底组件'); return; }
    if (!m.ir) { toast('基底组件没有可编辑内容'); return; }
    var instr = String(m.remix.instruction || '').trim();
    if (!instr) { toast('写一句改造指令'); return; }
    if (!checkAI()) return;
    var started = Date.now();
    busy(true, '正在按指令改造组件…');
    try {
      var text = await askAI([
        { role: 'system', content: '只返回一个 JSON 对象。' },
        { role: 'user', content: [
          '下面是组件库里的一个组件 IR。请按改造指令生成一个新的改版 IR。',
          '只返回完整 IR JSON，不要解释。结构：' + IR_SHAPE_DESC,
          '当前 IR：' + JSON.stringify(m.ir),
          '改造指令：' + instr
        ].join('\n') }
      ], 0);
      var res = await parseIR(text, m.ir.name + ' · 改版', IR_SHAPE_DESC);
      m.ir = res.ir;
      if (!/改版/.test(m.ir.name)) m.ir.name = (String(m.ir.name || m.remix.base.name) + ' · 改版').slice(0, 40);
      m.elapsed = (Date.now() - started) / 1000;
      pushHistory('生成改版：' + instr.slice(0, 18), m.ir, { raw: text, baseId: m.remix.base.id });
      renderAll();
    } catch (e) {
      toast('改造失败：' + (e && e.message ? e.message : e));
      busy(false);
    } finally {
      busy(false);
    }
  }

  /* ============================== 手工搭建 ============================== */
  function buildManualForm(form) {
    var T = window.PushTpl;
    form.appendChild(h('div', 'cs-hint', '画布与推产品是同一套编辑器：选中、小手拖拽、改字段、排版、撤销都一致。点组件插到选中楼层，也可以直接拖进画布。'));
    if (!T || !T.components) {
      form.appendChild(h('div', 'cs-hint', '编辑器还没加载好，请刷新后重试。'));
      return;
    }

    var m = cur();
    var nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'cs-manual-name';
    nameInp.placeholder = '组件名称（存入组件库时用）';
    nameInp.value = (m.ir && m.ir.name) || '';
    nameInp.addEventListener('input', function () {
      if (!m.ir) m.ir = irOfDoc(manualDoc());
      m.ir.name = nameInp.value;
    });
    form.appendChild(field('组件名称', nameInp));

    var tools = h('div', 'cs-manual-tools');
    tools.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '＋ 楼层', function () {
      if (window.PushEditor) window.PushEditor.addFloor('blank');
      resizeManualStage();
    }));
    tools.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '撤销', function () {
      if (window.PushEditor) window.PushEditor.undo();
    }));
    tools.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', '重做', function () {
      if (window.PushEditor) window.PushEditor.redo();
    }));
    form.appendChild(tools);

    var search = document.createElement('input');
    search.type = 'search';
    search.className = 'cs-manual-search';
    search.placeholder = '搜索组件：标题 / 正文 / 图片 / 图表…';
    form.appendChild(search);

    var grid = h('div', 'cs-manual-grid');
    form.appendChild(grid);

    function paint(q) {
      grid.innerHTML = '';
      var kw = String(q || '').trim().toLowerCase();
      (T.components || []).forEach(function (c) {
        if (!c || !c.key) return;
        var label = (c.name || c.key) + ' ' + (c.group || '');
        if (kw && label.toLowerCase().indexOf(kw) < 0) return;
        var card = h('div', 'cs-manual-card');
        card.draggable = true;
        card.title = '点击插入到选中楼层，或拖进画布';
        card.appendChild(h('b', null, c.name || c.key));
        card.appendChild(h('span', null, c.group || ''));
        card.addEventListener('click', function () {
          var E = window.PushEditor;
          if (!E) return;
          E.addBlock(c.key, E.state.selFloor, null);
          resizeManualStage();
        });
        card.addEventListener('dragstart', function (e) {
          try {
            e.dataTransfer.setData('text/ps-comp', c.key);
            e.dataTransfer.effectAllowed = 'copy';
          } catch (err) { /* 部分浏览器禁写剪贴板，点击插入仍可用 */ }
        });
        grid.appendChild(card);
      });
      if (!grid.children.length) grid.appendChild(h('div', 'cs-hint', '没有匹配的组件'));
    }
    search.addEventListener('input', function () { paint(search.value); });
    paint('');

    form.appendChild(h('div', 'cs-hint', '图表工坊 / 图片转化 / 整层版式仍可在下面直接打开：'));
    var legacy = h('div', 'cs-manual-legacy');
    [
      { t: '图表工坊', fn: function () { CompLib.chartStudio(); } },
      { t: '从图片转化', fn: function () { CompLib.assetImport(); } },
      { t: '整层版式', fn: function () { CompLib.newFloor(); } }
    ].forEach(function (c) {
      legacy.appendChild(btn('as-btn as-btn-ghost cs-bar-btn', c.t, c.fn));
    });
    form.appendChild(legacy);
  }

  /* ============================== 右侧检查器 ============================== */
  function renderRight() {
    var host = S.refs.rbody;
    var tabs = S.refs.tabs;
    host.innerHTML = '';
    tabs.innerHTML = '';
    [
      { k: 'props', label: '属性' },
      { k: 'history', label: '历史' },
      { k: 'config', label: '配置' }
    ].forEach(function (t) {
      tabs.appendChild(btn('cs-tab' + (S.rightTab === t.k ? ' on' : ''), t.label, function () {
        S.rightTab = t.k;
        renderRight();
      }));
    });
    if (S.rightTab === 'props' && S.mode === 'manual') {
      var slot = h('div', 'cs-insp-slot');
      host.appendChild(slot);
      if (manual.mounted && manual.right && window.PushEditor && window.PushEditor.dockNode) {
        window.PushEditor.dockNode(manual.right, slot);
        /* 没选中组件时，编辑器会把检查器整块隐藏，右栏是一整片白 —— 补一句引导，
           一旦在画布上点了东西（选中了组件）就把这句撤掉 */
        var hiddenInsp = getComputedStyle(manual.right).display === 'none' ||
          !String(manual.right.textContent || '').trim();
        if (hiddenInsp) {
          var tip = h('div', 'cs-hint', '点画布上的组件块（标题 / 数字 / 图表），就能在这里改数据、文字、字号和位置；点楼层可改整层版式。');
          slot.appendChild(tip);
          var dropTip = function () {
            document.removeEventListener('click', dropTip, true);
            if (tip.parentNode) tip.parentNode.removeChild(tip);
          };
          document.addEventListener('click', dropTip, true);
        }
      } else {
        slot.appendChild(h('div', 'cs-hint', '画布准备好后，这里会显示选中组件的全部属性。'));
      }
      return;
    }
    if (S.rightTab === 'props') {
      if (S.mode === 'image') buildFreeProps(host);
      else buildProps(host);
    }
    else if (S.rightTab === 'history') buildHistory(host);
    else buildConfig(host);
  }

  function repaintSoon() {
    clearTimeout(repaintSoon._t);
    repaintSoon._t = setTimeout(function () { paintCurrent(); }, 120);
  }

  function buildProps(host) {
    var m = cur();
    if (!m.ir) {
      host.appendChild(h('div', 'cs-hint', '还没有组件。左侧完成生成后，这里会列出可改的块和元素。'));
      return;
    }
    var ir = m.ir;

    var nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.value = ir.name || '';
    nameInp.addEventListener('input', function () { ir.name = nameInp.value; });
    host.appendChild(field('组件名称', nameInp));

    host.appendChild(field('画布宽度', rangeNum(320, 2160, 10, ir.canvas.w || 1080, function (v) {
      ir.canvas.w = v;
      repaintSoon();
    }), '只影响导出的画布标注，预览固定 1080'));

    ir.blocks.forEach(function (b, bi) {
      var card = h('div', 'cs-prop-card');
      var head = h('div', 'cs-prop-head');
      head.appendChild(h('b', null, b.type === 'chart' ? '图表块 ' + (bi + 1) : '内容块 ' + (bi + 1)));
      head.appendChild(h('span', 'cs-hint', b.type === 'chart' ? 'chart' : 'elements'));
      card.appendChild(head);

      if (b.type === 'chart') {
        var c = b.chart;
        var title = document.createElement('input');
        title.type = 'text';
        title.value = c.title || '';
        title.placeholder = '图表标题';
        title.addEventListener('input', function () { c.title = title.value; repaintSoon(); });
        card.appendChild(title);

        var typeSel = selectField([
          { v: 'bar', label: '柱状图' },
          { v: 'line', label: '折线图' },
          { v: 'area', label: '面积图' },
          { v: 'hbar', label: '条形图' },
          { v: 'pie', label: '饼图' },
          { v: 'doughnut', label: '环形图' }
        ], c.chartType, function (v) { c.chartType = v; repaintSoon(); });
        card.appendChild(typeSel);

        var unit = document.createElement('input');
        unit.type = 'text';
        unit.value = c.unit || '';
        unit.placeholder = '单位';
        unit.addEventListener('input', function () { c.unit = unit.value; repaintSoon(); });
        card.appendChild(unit);

        card.appendChild(chartDataEditor(c));
        card.appendChild(h('span', 'cs-hint', '改完即时看中间预览；要拖块、调位置或改文字，点上方「开始编辑」。'));
      } else {
        var bgField = colorField(b.bg, function (v) { b.bg = v; repaintSoon(); }, true);
        card.appendChild(field('块底色', bgField));
        card.appendChild(field('内边距', rangeNum(0, 64, 2, b.pad != null ? b.pad : 24, function (v) { b.pad = v; repaintSoon(); })));
        card.appendChild(field('元素间距', rangeNum(0, 48, 1, b.gap != null ? b.gap : 12, function (v) { b.gap = v; repaintSoon(); })));

        b.elements.forEach(function (e, ei) {
          card.appendChild(elementEditor(e, ei));
        });
      }
      host.appendChild(card);
    });
  }

  /* 图表数据表格：分类 × 系列，像 Excel 一样一格一格改。
     opts.onChange 改数值时调用（自由版式传 ctl.setChart，即时重绘画布）
     opts.onCommit 失焦/回车时调用（落一个撤销点）
     opts.onStruct 增删行列时调用（需要重建面板） */
  function chartDataEditor(c, opts) {
    var opt = opts || {};
    var onChange = opt.onChange || repaintSoon;
    var onCommit = opt.onCommit || null;
    var onStruct = opt.onStruct || renderRight;
    var box = h('div', 'cs-cdt-box');
    if (!c || typeof c !== 'object') return box;
    var cats = Array.isArray(c.categories) ? c.categories : (c.categories = []);
    var series = Array.isArray(c.series) ? c.series : (c.series = []);
    if (!series.length) series.push({ name: '数值', values: [], color: '' });
    var isPie = c.chartType === 'pie' || c.chartType === 'doughnut';

    /* 先把长度对齐，避免某列多一个 / 少一个值渲染时整块错位 */
    cats = cats.map(function (v) { return v == null ? '' : String(v); });
    c.categories = cats;
    series.forEach(function (s) {
      if (!Array.isArray(s.values)) s.values = [];
      while (s.values.length < cats.length) s.values.push(0);
      if (s.values.length > cats.length) s.values.length = cats.length;
    });
    /* 饼 / 环形是「一个扇区一个颜色」，逐段配色存在 series[0].colors，长度也要跟分类对齐 */
    if (isPie && series[0]) {
      var s0c = series[0];
      if (!Array.isArray(s0c.colors)) s0c.colors = [];
      while (s0c.colors.length < cats.length) s0c.colors.push('');
      if (s0c.colors.length > cats.length) s0c.colors.length = cats.length;
    }

    function commit() { if (onCommit) onCommit(); }

    /* —— 系列：名称 + 颜色 —— */
    var sWrap = h('div', 'cs-cdt-series');
    series.forEach(function (s, si) {
      var row = h('div', 'cs-cdt-srow');
      if (!isPie) {
        var color = document.createElement('input');
        color.type = 'color';
        color.className = 'cs-cdt-color';
        color.title = '这一系列的颜色';
        color.value = hexOk(s.color) ? normHex(s.color) : (['#2F66F5', '#E4473B', '#F0A02A', '#3FA97A', '#8A6BD9'][si % 5]);
        color.addEventListener('input', function () {
          s.color = color.value;
          onChange();
        });
        color.addEventListener('change', commit);
        row.appendChild(color);
      }
      var name = document.createElement('input');
      name.type = 'text';
      name.className = 'cs-cdt-name';
      name.value = s.name || ('系列 ' + (si + 1));
      name.placeholder = '系列名';
      name.addEventListener('input', function () {
        s.name = name.value;
        onChange();
      });
      name.addEventListener('change', commit);
      row.appendChild(name);
      if (series.length > 1) {
        row.appendChild(btn('cs-cdt-del', '×', function () {
          series.splice(si, 1);
          onStruct();
        }));
      }
      sWrap.appendChild(row);
    });
    if (!isPie) {
      sWrap.appendChild(btn('cs-mini', '＋ 系列', function () {
        series.push({ name: '系列 ' + (series.length + 1), values: c.categories.map(function () { return 0; }), color: '' });
        onStruct();
      }));
    }
    box.appendChild(sWrap);

    /* —— 饼 / 环形：逐扇区配色（按分类顺序，写回 series[0].colors） —— */
    if (isPie) {
      var PIE_COLORS = ['#7C5CD6', '#5B8FF9', '#4FC3D9', '#F0A02A', '#F27BA8', '#4BC08B',
        '#E8CE45', '#9B6BE8', '#7A8FF0', '#F09A5B', '#5FD3C0'];
      var pieRow = series[0];
      box.appendChild(h('label', 'cs-field-label', '扇区配色（按分类顺序）'));
      var cWrap = h('div', 'cs-cdt-series');
      cats.forEach(function (cat, ci) {
        var row = h('div', 'cs-cdt-srow');
        var inp = document.createElement('input');
        inp.type = 'color';
        inp.className = 'cs-cdt-color';
        inp.title = (cat || '分类 ' + (ci + 1)) + ' 的颜色';
        inp.value = hexOk(pieRow.colors[ci]) ? normHex(pieRow.colors[ci]) : PIE_COLORS[ci % PIE_COLORS.length];
        inp.addEventListener('input', function () {
          pieRow.colors[ci] = inp.value;
          onChange();
        });
        inp.addEventListener('change', commit);
        row.appendChild(inp);
        row.appendChild(h('span', 'cs-hint', cat || ('分类 ' + (ci + 1))));
        cWrap.appendChild(row);
      });
      box.appendChild(cWrap);
    }

    /* —— 数据网格 —— */
    var grid = h('div', 'cs-cdt-grid');
    grid.style.gridTemplateColumns = 'minmax(74px, 1.2fr) repeat(' + series.length + ', minmax(46px, 1fr)) 22px';
    var head = h('span', 'cs-cdt-h', '分类');
    grid.appendChild(head);
    series.forEach(function (s) {
      grid.appendChild(h('span', 'cs-cdt-h', s.name || '数值'));
    });
    grid.appendChild(h('span', 'cs-cdt-h', ''));

    cats.forEach(function (cat, ci) {
      var nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'cs-cdt-cell';
      nameInp.value = cat;
      nameInp.placeholder = '分类名';
      nameInp.addEventListener('input', function () {
        c.categories[ci] = nameInp.value;
        onChange();
      });
      nameInp.addEventListener('change', commit);
      grid.appendChild(nameInp);
      series.forEach(function (s) {
        var vInp = document.createElement('input');
        vInp.type = 'number';
        vInp.className = 'cs-cdt-cell cs-cdt-num';
        vInp.step = 'any';
        vInp.value = s.values[ci] == null ? 0 : s.values[ci];
        vInp.addEventListener('input', function () {
          var n = Number(vInp.value);
          s.values[ci] = isFinite(n) ? n : 0;
          onChange();
        });
        vInp.addEventListener('change', commit);
        grid.appendChild(vInp);
      });
      grid.appendChild(btn('cs-cdt-del', '×', function () {
        c.categories.splice(ci, 1);
        series.forEach(function (s) { s.values.splice(ci, 1); });
        if (isPie && series[0] && Array.isArray(series[0].colors)) series[0].colors.splice(ci, 1);
        onStruct();
      }));
    });
    box.appendChild(grid);

    box.appendChild(btn('cs-mini', '＋ 一行', function () {
      c.categories.push('新分类');
      series.forEach(function (s) { s.values.push(0); });
      if (isPie && series[0] && Array.isArray(series[0].colors)) series[0].colors.push('');
      onStruct();
    }));
    return box;
  }

  function elementEditor(e, idx) {
    var card = h('div', 'cs-el-card');
    var head = h('div', 'cs-el-head');
    head.appendChild(h('b', null, '元素 ' + (idx + 1)));
    head.appendChild(h('span', 'cs-hint', e.t));
    card.appendChild(head);

    if (e.t !== 'line' && e.t !== 'img') {
      var vInp = document.createElement('textarea');
      vInp.rows = 2;
      vInp.value = e.v || '';
      vInp.placeholder = '文字内容';
      vInp.addEventListener('input', function () { e.v = vInp.value; repaintSoon(); });
      card.appendChild(vInp);
    }

    var row = h('div', 'cs-el-row');
    if (e.t === 'text' || e.t === 'num' || e.t === 'tag' || e.t === 'bar') {
      row.appendChild(field('字号', rangeNum(8, 200, 1, e.size || 30, function (v) { e.size = v; repaintSoon(); })));
    }
    if (e.t === 'text' || e.t === 'num') {
      row.appendChild(field('字重', selectField([
        { v: '400', label: '常规' }, { v: '500', label: '中等' }, { v: '600', label: '半粗' },
        { v: '700', label: '粗' }, { v: '800', label: '特粗' }
      ], String(e.weight || 600), function (v) { e.weight = Number(v); repaintSoon(); })));
    }
    row.appendChild(field('宽度%', rangeNum(0, 100, 1, e.w != null ? e.w : 100, function (v) { e.w = v; repaintSoon(); })));
    card.appendChild(row);

    if (e.t !== 'line' && e.t !== 'img') {
      var crow = h('div', 'cs-el-row');
      crow.appendChild(field('文字色', colorField(e.color, function (v) { e.color = v || '#1F2329'; repaintSoon(); }, false)));
      if (e.t === 'text' || e.t === 'tag') {
        crow.appendChild(field('底色', colorField(e.bg || '', function (v) {
          if (v) e.bg = v; else delete e.bg;
          repaintSoon();
        }, true)));
      }
      card.appendChild(crow);
    }
    if (e.t === 'bar') {
      card.appendChild(field('百分比', rangeNum(0, 100, 1, e.n != null ? e.n : 60, function (v) { e.n = v; repaintSoon(); })));
    }
    return card;
  }

  function buildHistory(host) {
    var m = cur();
    if (!m.history.length) {
      host.appendChild(h('div', 'cs-hint', '还没有历史记录。每次生成、微调、修正都会在这里留一版。'));
      return;
    }
    m.history.forEach(function (item, i) {
      var card = h('div', 'cs-his-item');
      var bar = h('div', 'cs-his-bar');
      bar.appendChild(h('b', null, item.label));
      bar.appendChild(h('span', 'cs-hint', item.time));
      if (item.meta && item.meta.score != null) bar.appendChild(h('em', null, '相似度 ' + Number(item.meta.score).toFixed(3)));
      card.appendChild(bar);
      var ops = h('div', 'cs-mini-ops');
      if (item.ir) {
        ops.appendChild(btn('cs-mini', '回滚', function () {
          m.ir = clone(item.ir);
          if (S.mode === 'text' && m.variants.length) m.variants = [];
          renderCenter();
          renderRight();
          toast('已回滚到：' + item.label);
        }));
      }
      if (item.meta && item.meta.html && S.mode === 'image') {
        ops.appendChild(btn('cs-mini', '回到这一版', function () {
          var FH = freeState(m);
          FH.html = String(item.meta.html);
          FH.editing = false;
          FH.sel = null;
          renderCenter();
          renderRight();
          toast('已回到：' + item.label);
        }));
      }
      var detail = h('div', 'cs-his-detail');
      detail.hidden = true;
      if (item.meta && item.meta.analysis) {
        detail.appendChild(h('span', 'cs-hint', '结构分析'));
        var preA = document.createElement('pre');
        preA.textContent = String(item.meta.analysis).slice(0, 6000);
        detail.appendChild(preA);
      }
      if (item.meta && item.meta.html) {
        detail.appendChild(h('span', 'cs-hint', '版式源码'));
        var preH = document.createElement('pre');
        preH.textContent = String(item.meta.html).slice(0, 6000);
        detail.appendChild(preH);
      }
      if (item.ir) {
        var pre = document.createElement('pre');
        pre.textContent = JSON.stringify(item.ir, null, 2);
        detail.appendChild(pre);
      }
      if (item.meta && item.meta.raw) {
        detail.appendChild(h('span', 'cs-hint', '模型原始返回'));
        var pre2 = document.createElement('pre');
        pre2.textContent = String(item.meta.raw).slice(0, 6000);
        detail.appendChild(pre2);
      }
      if (item.meta && item.meta.errors && item.meta.errors.length) {
        detail.appendChild(h('span', 'cs-hint', '校验提示：' + item.meta.errors.join('；')));
      }
      ops.appendChild(btn('cs-mini', '展开', function () {
        detail.hidden = !detail.hidden;
      }));
      card.appendChild(ops);
      card.appendChild(detail);
      host.appendChild(card);
    });
  }

  function buildConfig(host) {
    var vIn = document.createElement('input');
    vIn.type = 'text';
    vIn.value = cfg.visionModel || '';
    vIn.addEventListener('input', function () { cfg.visionModel = vIn.value; saveCfg(); });
    host.appendChild(field('视觉模型说明', vIn));

    var tIn = document.createElement('input');
    tIn.type = 'text';
    tIn.value = cfg.textModel || '';
    tIn.addEventListener('input', function () { cfg.textModel = tIn.value; saveCfg(); });
    host.appendChild(field('文本模型说明', tIn));

    host.appendChild(field('最大修正轮次', rangeNum(1, 10, 1, cfg.maxRounds, function (v) {
      cfg.maxRounds = Math.round(v);
      saveCfg();
      renderCenter();
    }), '图片复刻最多允许再修的轮数'));

    host.appendChild(field('单步超时（秒）', rangeNum(10, 300, 5, cfg.stepTimeout, function (v) {
      cfg.stepTimeout = Math.round(v);
      saveCfg();
    }), '结构分析这一步的上限；生成与校对版式固定给 300 秒'));

    host.appendChild(h('div', 'cs-hint', '配置保存在本机 localStorage。模型真实地址与密钥请在顶栏「AI 配置」里维护。'));
  }

  /* ============================== 保存 ============================== */
  function payloadOfIR(ir, name) {
    var blocks = irToBlocks(ir);
    if (!blocks.length) return null;
    var nm = String(name || ir.name || '').trim() || '未命名组件';
    if (blocks.length === 1) {
      var one = blocks[0];
      return {
        kind: 'block',
        name: nm,
        group: '',
        tags: [MODE_NAME[S.mode] || '工作区'],
        note: '由组件创造工作区生成',
        span: 100,
        tpl: one.tpl,
        content: one.content,
        bind: {},
        style: {},
        source: 'manual'
      };
    }
    var fb = blocks.map(function (b) {
      return { id: b.id, tpl: b.tpl, span: 100, content: b.content, bind: {}, style: {} };
    });
    return {
      kind: 'floor',
      name: nm,
      group: '',
      tags: [MODE_NAME[S.mode] || '工作区'],
      note: '由组件创造工作区生成',
      span: 100,
      shell: 'floor-card',
      preset: '',
      blocks: fb,
      floors: [{ shell: 'floor-card', preset: '', name: '', blocks: fb }],
      source: 'manual'
    };
  }

  async function offscreenThumb(ir, targetW) {
    var host = h('div', 'cs-offscreen');
    document.body.appendChild(host);
    try {
      renderInto(host, ir, 1080, true);
      await wait(260);
      var page = host.querySelector('.push-page');
      var cv = await capturePage(page, targetW || 360);
      return cv ? cv.toDataURL('image/jpeg', 0.82) : '';
    } finally {
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  }

  /* ============================== 保存前冒烟 ==============================
     复刻 / 手搓出来的东西可能「存得进、推产品里画不出来」（典型是图表没数据、
     自由版式里的图表引擎没起来）。这里在落库前用推产品同一套渲染管线离屏画一遍，
     图表画不出来就拦一下问一句。判据实现在 complib.js 的 smokeCheck 里，
     两条保存链路共用一份，避免两处各写一遍又走偏。 */
  function smokeGuard(payload) {
    if (!window.CompLib || typeof window.CompLib.smoke !== 'function') return true;
    var r;
    try { r = window.CompLib.smoke(payload); } catch (e) { return true; }
    if (!r || !r.blockers || !r.blockers.length) return true;
    var msg = '这个组件在推产品里显示不出来：\n\n· ' + r.blockers.join('\n· ') +
      '\n\n仍然存入组件库吗？（建议先回去检查图表数据是否填全）';
    return window.confirm(msg);
  }

  async function saveCurrent() {
    if (S.saving) return;
    var m = cur();
    if (S.mode === 'image') { saveFree(); return; }
    if (S.mode === 'manual' && !m.ir) m.ir = irOfDoc(manualDoc());
    if (!m.ir) { toast('还没有可保存的组件'); return; }
    var payload = payloadOfIR(m.ir, m.ir.name);
    if (!payload) { toast('组件没有内容，无法保存'); return; }
    if (!payload.name) { toast('先给组件起个名字'); return; }
    if (!smokeGuard(payload)) return;
    S.saving = true;
    if (S.refs.saveBtn) { S.refs.saveBtn.disabled = true; S.refs.saveBtn.classList.add('is-busy'); }
    try {
      /* 缩略图始终离屏渲染，不截真实画布，也不寄生在组件库 UI 上 */
      await offscreenThumb(m.ir, 360);
      var res = await api('/api/complib', { method: 'POST', body: payload });
      toast('已存入组件库：' + ((res.item && res.item.name) || payload.name));
      if (window.CompLib && typeof CompLib.reload === 'function') {
        try { await CompLib.reload(); } catch (e) { /* 列表刷新失败不影响保存结果 */ }
      }
      pushHistory('保存到组件库', m.ir, { savedId: res.item && res.item.id });
    } catch (e) {
      toast('保存失败：' + (e && e.message ? e.message : e));
    } finally {
      S.saving = false;
      if (S.refs.saveBtn) { S.refs.saveBtn.disabled = false; S.refs.saveBtn.classList.remove('is-busy'); }
    }
  }

  /* ============================== 打开 / 关闭 ============================== */
  /* 从长图编辑器的「复刻成组件」进来时，S.launch 记着原图片位置；
     复刻完成后可以「覆盖到这里」，也可以照常「存入组件库」 */
  function syncTopActions() {
    var b = S.refs && S.refs.applyBtn;
    if (!b) return;
    var fromPush = !!(S.launch && S.mode === 'image');
    var F = fromPush ? freeState(ms('image')) : null;
    var ready = !!(F && F.ctl);
    b.style.display = fromPush ? '' : 'none';
    b.disabled = !ready;
    b.title = ready ? '用刚复刻的组件替换长图里原来那张图片' : '等图片解析出组件后，再覆盖回长图';
  }

  function applyToPush() {
    if (S.mode !== 'image') return;
    var F = freeState(ms('image'));
    if (!F.ctl) { toast('还没有复刻结果，等解析完成再覆盖'); return; }
    var out = null;
    try { out = F.ctl.toHtml(); } catch (e) { out = null; }
    if (!out || !out.html) { toast('版式导出失败，无法覆盖'); return; }
    if (!window.PUSH || typeof window.PUSH.replaceImageWithHTML !== 'function') {
      toast('请从长图编辑器的「复刻成组件」进入再覆盖');
      return;
    }
    var ctx = S.launch || {};
    var ok = false;
    try { ok = window.PUSH.replaceImageWithHTML(ctx.fid, ctx.bid, { html: out.html, w: out.w, h: out.h }); } catch (e) { ok = false; }
    if (!ok) { toast('覆盖失败：长图里找不到原来那张图片'); return; }
    toast('已用复刻组件覆盖到长图');
    close();
  }

  function open(mode, opts) {
    ensureRoot();
    var opt = opts || {};
    S.launch = opt.launch || null;
    S.mode = MODE_NAME[mode] ? mode : 'text';
    S.root.hidden = false;
    document.body.classList.add('cs-lock');
    if (S.mode === 'manual') ms('manual').fromImage = false;
    var m = ms(S.mode);
    if (opt.image && S.mode === 'image') {
      m.image = m.image || {};
      m.image.dataUrl = String(opt.image);
      m.image.sourceName = String(opt.name || '长图图片');
      m.compare = null;
      m.round = 0;
      /* 换了图就清掉上一张的复刻结果，避免「覆盖到这里」拿到旧版式 */
      resetFree();
    }
    renderAll();
    if (S.mode === 'manual' && window.requestAnimationFrame) {
      window.requestAnimationFrame(resizeManualStage);
    }
    if (S.refs.stageWrap) S.refs.stageWrap.scrollTop = 0;
    if (opt.autoStart && S.mode === 'image' && m.image && m.image.dataUrl) {
      var startUrl = m.image.dataUrl;
      window.setTimeout(function () {
        if (!S.root || S.root.hidden || S.mode !== 'image') return;
        if (ms('image').image.dataUrl !== startUrl) return;
        if (S.busy) return;
        parseImage();
      }, 500);
    }
  }

  function close() {
    if (!S.root) return;
    teardownManual();
    teardownFree();
    S.root.hidden = true;
    S.launch = null;
    document.body.classList.remove('cs-lock');
    if (R && S.refs.stage) R.disposeCharts(S.refs.stage);
  }

  /* 入口：组件库「创造组件」按钮改由工作区接管；用捕获阶段拦截，原有点击逻辑保持不变 */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var b = t.closest('#clNew');
    if (!b) return;
    if (!document.getElementById('view-assets')) return;
    e.preventDefault();
    e.stopPropagation();
    open('text');
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !S.root || S.root.hidden) return;
    if (document.querySelector('.cl-zoom, .cl-pick-mask')) return;
    close();
  });

  window.addEventListener('resize', function () {
    if (!S.root || S.root.hidden) return;
    paintCurrent();
  });

  window.CompStudio = {
    open: open,
    close: close,
    getMode: function () { return S.mode; },
    config: function () { return clone(cfg); }
  };
})();
