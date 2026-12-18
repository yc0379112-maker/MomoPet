/* 推产品 · 模板注册表：组件 / 楼层外壳 / 版式预设 / 中证500 铺底 */
(function () {
  'use strict';

  var C = {
    ink: '#1F2329',
    ink2: '#46505F',
    ink3: '#8A93A3',
    ink4: '#B7BEC9',
    red: '#E8453C',
    blue: '#4A90E2',
    gold: '#B98A2E',
    green: '#2FA37C',
    violet: '#7B61C4',
    line: '#E4E8EF',
    line2: '#F1F4F8',
    paper: '#FFFFFF',
    paper2: '#F6F8FB',
    dark: '#151B23'
  };

  var SERIES_COLORS = ['#4A90E2', '#E8453C', '#B98A2E', '#2FA37C', '#7B61C4', '#5C6B7F', '#D4743C', '#3C8FA8'];
  var DONUT_COLORS = ['#E8453C', '#4A90E2', '#C9CDD6', '#F0A73C', '#7B61C4', '#2FA37C'];
  var RADAR_COLORS = ['#E0813C', '#EDC24A', '#8FB9E4', '#7B61C4', '#2FA37C'];

  var FONT_OPTS = [
    { v: '', label: '系统默认' },
    { v: 'yahei', label: '微软雅黑' },
    { v: 'pingfang', label: '苹方 / 思源黑体' },
    { v: 'song', label: '宋体' },
    { v: 'kai', label: '楷体' },
    { v: 'mono', label: '数字等宽' }
  ];
  var FONT_MAP = {
    yahei: "'Microsoft YaHei','PingFang SC',sans-serif",
    pingfang: "'PingFang SC','Source Han Sans SC','Microsoft YaHei',sans-serif",
    song: "'Songti SC','SimSun',serif",
    kai: "'Kaiti SC','KaiTi',serif",
    mono: "'DIN Alternate','SF Mono',Consolas,monospace"
  };
  function fontCss(token) { return FONT_MAP[token] || ''; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function getPath(obj, path) {
    if (!path) return obj;
    var parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.');
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null) return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  function setPath(obj, path, val) {
    var parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.');
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      var k = parts[i];
      if (cur[k] == null) cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      cur = cur[k];
    }
    cur[parts[parts.length - 1]] = val;
    return obj;
  }

  /* ============================ 分片样式 ============================
     每个组件内部由多段文字组成（标签 / 主数值 / 单位 / 子项…）。
     渲染前用 setParts(block.style.parts) 注入本组件各段的自定义样式，
     ed() 输出 <span data-edit> 时按路径把 style 拼上去，
     于是 61 个组件不用逐个改 render()，就都获得了「各部分单独调字号 / 字重 / 颜色 / 字体」的能力。
     结构：parts = { 'foot.0.d': { size: 24, weight: '800', color: '#1F2329', font: 'mono' }, ... } */
  var CUR_PARTS = null;

  function setParts(p) {
    CUR_PARTS = p && typeof p === 'object' && !Array.isArray(p) ? p : null;
  }

  function partCss(path) {
    if (!CUR_PARTS || !path) return '';
    var one = CUR_PARTS[path];
    if (!one || typeof one !== 'object' || Array.isArray(one)) return '';
    var out = [];
    var n = Number(one.size);
    if (isFinite(n) && n > 0) {
      n = Math.max(4, Math.min(240, Math.round(n)));
      out.push('font-size:' + n + 'px');
    }
    var wt = String(one.weight == null ? '' : one.weight).trim();
    if (/^[1-9]00$/.test(wt)) out.push('font-weight:' + wt);
    var col = String(one.color == null ? '' : one.color).trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(col)) out.push('color:' + col);
    var fam = fontCss(one.font);
    if (fam) out.push('font-family:' + fam);
    return out.join(';');
  }

  /* ============================ 段内样式 ============================
     一段文字里常常只有几个字跟别的不一样（例如「1.71万亿元」是蓝色、「241.6x」要更大）。
     这些样式不存在内容字符串里（那会被 esc() 转义掉），而是单独存在
     style.runs[路径] = [ { t: '前半段', c: '#1E6BD6', size: 24, weight: '700', font: 'mono' },
                          { t: '后半段', c: '', size: 0, weight: '', font: '' } ]。
     要求各段 t 拼起来恰好等于同一路径的纯文本，拼不上就当作过期数据、按纯文本渲染，
     所以 Wind 绑定 / 手改文字之后段内样式会自动失效，不会错位。 */
  var CUR_RUNS = null;

  function setRuns(r) {
    CUR_RUNS = r && typeof r === 'object' && !Array.isArray(r) ? r : null;
  }

  function hexColor(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    if (/^#[0-9a-fA-F]{3}$/.test(s) || /^#[0-9a-fA-F]{6}$/.test(s) || /^#[0-9a-fA-F]{8}$/.test(s)) return s.toUpperCase();
    var m = s.match(/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i);
    if (!m) return '';
    /* 透明底（rgba(0,0,0,0)）不能当成黑色，否则加粗等操作会把整段文字刷成黑底 */
    if (m[4] != null) {
      var a = m[4].indexOf('%') >= 0 ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (isFinite(a) && a < 0.2) return '';
    }
    var p = function (x) {
      var n = Math.max(0, Math.min(255, Math.round(Number(x))));
      var h = n.toString(16);
      return h.length < 2 ? '0' + h : h;
    };
    return ('#' + p(m[1]) + p(m[2]) + p(m[3])).toUpperCase();
  }

  function sizeOf(v) {
    var n = parseFloat(v);
    if (!isFinite(n) || n <= 0) return 0;
    return Math.max(4, Math.min(240, Math.round(n)));
  }

  function weightOf(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (s === 'bold' || s === 'bolder') return '700';
    if (s === 'normal' || s === 'lighter') return s === 'normal' ? '400' : '';
    if (!/^[1-9]00$/.test(s)) return '';
    return s;
  }

  function famTokOf(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase().replace(/['"]/g, '');
    if (!s || s === 'inherit') return '';
    if (Object.prototype.hasOwnProperty.call(FONT_MAP, s)) return s;
    var key = '';
    for (var k in FONT_MAP) {
      var first = String(FONT_MAP[k] || '').toLowerCase().replace(/['"]/g, '').split(',')[0].trim();
      if (first && s.indexOf(first) >= 0) { key = k; break; }
    }
    return key;
  }

  function spOf(v) {
    var n = parseFloat(v);
    if (!isFinite(n) || n === 0) return 0;
    return Math.round(Math.max(-20, Math.min(40, n)) * 10) / 10;
  }

  function vaOf(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase();
    return s === 'super' || s === 'sub' ? s : '';
  }

  function isLightHex(h) {
    var s = String(h || '').replace('#', '');
    if (s.length === 3) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
    if (s.length < 6) return false;
    var r = parseInt(s.slice(0, 2), 16);
    var g = parseInt(s.slice(2, 4), 16);
    var b = parseInt(s.slice(4, 6), 16);
    if (!isFinite(r + g + b)) return false;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 160;
  }

  function runStyle(o) {
    var one = o && typeof o === 'object' ? o : { c: o };
    var c = hexColor(one.c);
    var hl = hexColor(one.hl);
    /* 旧版本把「透明底」误存成 #000000，暗字黑底不可读，按无底色处理（白字黑底仍保留） */
    if (hl === '#000000' && !isLightHex(c)) hl = '';
    return {
      c: c,
      size: sizeOf(one.size),
      weight: weightOf(one.weight),
      font: famTokOf(one.font),
      i: one.i ? 1 : '',
      u: one.u ? 1 : '',
      s: one.s ? 1 : '',
      hl: hl,
      sp: spOf(one.sp),
      va: vaOf(one.va)
    };
  }

  function sameStyle(a, b) {
    return a.c === b.c && a.size === b.size && a.weight === b.weight && a.font === b.font &&
      a.i === b.i && a.u === b.u && a.s === b.s && a.hl === b.hl && a.sp === b.sp && a.va === b.va;
  }

  function styleCss(st) {
    var out = [];
    if (st.size) out.push('font-size:' + st.size + 'px');
    if (st.weight) out.push('font-weight:' + st.weight);
    if (st.c) out.push('color:' + st.c);
    var fam = fontCss(st.font);
    if (fam) out.push('font-family:' + fam);
    if (st.i) out.push('font-style:italic');
    var deco = [];
    if (st.u) deco.push('underline');
    if (st.s) deco.push('line-through');
    if (deco.length) out.push('text-decoration:' + deco.join(' '));
    if (st.hl) out.push('background-color:' + st.hl);
    if (st.sp) out.push('letter-spacing:' + st.sp + 'px');
    if (st.va) out.push('vertical-align:' + st.va + ';font-size:.72em');
    return out.join(';');
  }

  function runsOf(path) {
    if (!CUR_RUNS || !path) return null;
    var arr = CUR_RUNS[path];
    return Array.isArray(arr) ? arr : null;
  }

  function inlineHTML(path, text) {
    var t = String(text == null ? '' : text);
    var arr = runsOf(path);
    if (!arr || !arr.length) return esc(t);
    var join = '';
    var segs = [];
    for (var i = 0; i < arr.length; i++) {
      var one = arr[i];
      if (!one || typeof one !== 'object') return esc(t);
      var s = String(one.t == null ? '' : one.t);
      join += s;
      segs.push({ t: s, st: runStyle(one) });
    }
    if (join !== t) return esc(t);
    var out = '';
    for (var j = 0; j < segs.length; j++) {
      if (!segs[j].t) continue;
      var css = styleCss(segs[j].st);
      out += css ? '<span style="' + css + '">' + esc(segs[j].t) + '</span>' : esc(segs[j].t);
    }
    return out || esc(t);
  }

  function pushSeg(out, t, st) {
    if (!t) return;
    var one = runStyle(st);
    var last = out[out.length - 1];
    if (last && sameStyle(last, one)) last.t += t;
    else out.push({
      t: String(t), c: one.c, size: one.size, weight: one.weight, font: one.font,
      i: one.i, u: one.u, s: one.s, hl: one.hl, sp: one.sp, va: one.va
    });
  }

  function trimSegs(runs) {
    var arr = (runs || []).filter(function (o) { return o && o.t; }).map(function (o) {
      return { t: String(o.t), st: runStyle(o) };
    });
    if (!arr.length) return [];
    arr[0].t = arr[0].t.replace(/^[\s\u00a0]+/, '');
    arr[arr.length - 1].t = arr[arr.length - 1].t.replace(/[\s\u00a0]+$/, '');
    var out = [];
    arr.forEach(function (o) { pushSeg(out, o.t, o.st); });
    return out;
  }

  function runsText(runs) {
    var s = '';
    (runs || []).forEach(function (o) { s += o && o.t ? String(o.t) : ''; });
    return s;
  }

  function normRuns(runs, multi) {
    var out = [];
    (runs || []).forEach(function (o) {
      if (!o || !o.t) return;
      var t = String(o.t).replace(/\u00a0/g, ' ');
      t = multi ? t.replace(/[ \t]*\n/g, '\n').replace(/\n{3,}/g, '\n\n') : t.replace(/\s+/g, ' ');
      pushSeg(out, t, o);
    });
    return trimSegs(out);
  }

  function setRunsOf(target, path, runs) {
    if (!target || !path) return;
    var st = target.style;
    if (!runs || !runs.length) {
      if (st && typeof st === 'object') {
        var cur = st.runs;
        if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
          delete cur[path];
          if (!Object.keys(cur).length) delete st.runs;
        }
      }
      return;
    }
    if (!st || typeof st !== 'object') {
      st = {};
      target.style = st;
    }
    if (!st.runs || typeof st.runs !== 'object' || Array.isArray(st.runs)) st.runs = {};
    st.runs[path] = runs;
  }

  var BLOCK_TAGS = /^(ADDRESS|ARTICLE|BLOCKQUOTE|DD|DIV|DL|DT|FIGURE|H[1-6]|HR|LI|OL|P|PRE|SECTION|TABLE|TR|UL)$/;
  var SKIP_TAGS = /^(SCRIPT|STYLE|IMG|PICTURE|VIDEO|IFRAME|OBJECT|SVG|CANVAS|INPUT|BUTTON)$/;

  function clipColor(el) {
    var v = '';
    try { v = (el.style && el.style.color) || ''; } catch (e) { v = ''; }
    if (!v) {
      try { v = el.getAttribute('color') || ''; } catch (e2) { v = ''; }
    }
    return hexColor(v);
  }

  /* 剪贴板 HTML → 分段（认颜色 / 字号 / 斜体 / 下划线 / 删除线 / 底纹；图片一律丢掉） */
  function segFromHTML(html) {
    if (!html) return null;
    var doc = null;
    try { doc = new DOMParser().parseFromString(String(html), 'text/html'); } catch (e) { return null; }
    if (!doc || !doc.body) return null;
    var out = [];
    var ITAL = /^(I|EM|CITE|VAR|ADDRESS)$/;
    var UND = /^U$/;
    var STR = /^(S|STRIKE|DEL)$/;
    var BOLD = /^(B|STRONG)$/;
    var SUP = /^SUP$/;
    var SUB = /^SUB$/;
    function decoOf(el) {
      var d = '';
      try {
        var cs = window.getComputedStyle(el);
        d = String(cs.textDecorationLine || cs.textDecoration || '');
      } catch (e) { d = ''; }
      return { u: /underline/.test(d) ? 1 : '', s: /line-through/.test(d) ? 1 : '' };
    }
    function bgOf(el) {
      var v = '';
      try { v = (el.style && el.style.backgroundColor) || ''; } catch (e) { v = ''; }
      if (!v) {
        try {
          var cs = window.getComputedStyle(el);
          v = cs.backgroundColor || '';
        } catch (e2) { v = ''; }
      }
      return hexColor(v);
    }
    function walk(n, st) {
      var base = st || { c: '', weight: '', i: '', u: '', s: '', hl: '', sp: 0, va: '' };
      var kids = n.childNodes || [];
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (k.nodeType === 3) {
          pushSeg(out, k.nodeValue, base);
          continue;
        }
        if (k.nodeType !== 1) continue;
        var tag = String(k.tagName || '').toUpperCase();
        if (tag === 'BR') {
          pushSeg(out, '\n', null);
          continue;
        }
        if (SKIP_TAGS.test(tag)) continue;
        var st2 = { c: clipColor(k) || base.c, weight: base.weight, i: base.i, u: base.u, s: base.s, hl: base.hl, sp: base.sp, va: base.va };
        if (ITAL.test(tag)) st2.i = 1;
        if (UND.test(tag)) st2.u = 1;
        if (STR.test(tag)) st2.s = 1;
        if (BOLD.test(tag)) st2.weight = '700';
        if (SUP.test(tag)) st2.va = 'super';
        if (SUB.test(tag)) st2.va = 'sub';
        var d = decoOf(k);
        if (d.u) st2.u = 1;
        if (d.s) st2.s = 1;
        var bg = bgOf(k);
        if (bg) st2.hl = bg;
        var isBlock = BLOCK_TAGS.test(tag);
        if (isBlock && out.length) pushSeg(out, '\n', null);
        if (k.childNodes && k.childNodes.length) walk(k, st2);
        if (isBlock) pushSeg(out, '\n', null);
      }
    }
    walk(doc.body, null);
    return trimSegs(out);
  }

  /* 可编辑框里的实时 DOM → 分段（失焦存盘用：颜色 / 字号 / 字重 / 字体都从计算样式读，
     与整段基线一致的项存空值，渲染时自然继承整段样式） */
  function segFromNode(node) {
    if (!node) return null;
    var base = { c: '', size: 0, weight: '', font: '', i: '', u: '', s: '', hl: '', sp: 0, va: '' };
    function lspOf(v) {
      var n = parseFloat(v);
      return isFinite(n) ? Math.round(n * 10) / 10 : 0;
    }
    try {
      var cs0 = window.getComputedStyle(node);
      base.c = hexColor(cs0.color);
      base.size = sizeOf(cs0.fontSize);
      base.weight = weightOf(cs0.fontWeight);
      base.font = famTokOf(cs0.fontFamily);
      base.hl = hexColor(cs0.backgroundColor);
      base.sp = lspOf(cs0.letterSpacing);
    } catch (e) { /* 取不到就用空基线 */ }
    var out = [];
    function decoOf(cs) {
      var d = String(cs.textDecorationLine || cs.textDecoration || '');
      return { u: /underline/.test(d) ? 1 : '', s: /line-through/.test(d) ? 1 : '' };
    }
    function styleOf(el) {
      var st = { c: '', size: 0, weight: '', font: '', i: '', u: '', s: '', hl: '', sp: 0, va: '' };
      var cs = null;
      try { cs = window.getComputedStyle(el); } catch (e) { cs = null; }
      if (!cs) return st;
      var col = hexColor(cs.color);
      if (col && col !== base.c) st.c = col;
      var va = vaOf(cs.verticalAlign);
      /* 上下标渲染时会乘 .72em，这里先把字号换算回基准再比较，避免反复编辑越缩越小 */
      var szRaw = parseFloat(cs.fontSize) || 0;
      if (va && szRaw) szRaw = szRaw / 0.72;
      var sz = szRaw ? Math.round(szRaw) : 0;
      if (sz && Math.abs(sz - base.size) >= 0.6) st.size = sz;
      var wt = weightOf(cs.fontWeight);
      if (wt && wt !== base.weight) st.weight = wt;
      var fam = famTokOf(cs.fontFamily);
      if (fam !== base.font) st.font = fam;
      if (/italic|oblique/i.test(String(cs.fontStyle || ''))) st.i = 1;
      var d = decoOf(cs);
      if (d.u) st.u = 1;
      if (d.s) st.s = 1;
      var bg = hexColor(cs.backgroundColor);
      if (bg && bg !== base.hl) st.hl = bg;
      var sp = lspOf(cs.letterSpacing);
      if (sp !== base.sp) st.sp = sp;
      if (va) st.va = va;
      return st;
    }
    function walk(n, st) {
      var kids = n.childNodes || [];
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (k.nodeType === 3) {
          pushSeg(out, k.nodeValue, st);
          continue;
        }
        if (k.nodeType !== 1) continue;
        var tag = String(k.tagName || '').toUpperCase();
        if (tag === 'BR') {
          pushSeg(out, '\n', null);
          continue;
        }
        if (SKIP_TAGS.test(tag)) continue;
        var st2 = styleOf(k);
        var isBlock = BLOCK_TAGS.test(tag);
        if (isBlock && out.length) pushSeg(out, '\n', null);
        if (k.childNodes && k.childNodes.length) walk(k, st2);
        if (isBlock) pushSeg(out, '\n', null);
      }
    }
    walk(node, runStyle(null));
    return trimSegs(out);
  }

  /* 把分段插到当前光标处（替换选区），纯文本 + 我们的 style span，不引入外部 HTML */
  function insertRuns(runs, host) {
    if (!runs || !runs.length) return false;
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    var range = sel.getRangeAt(0);
    if (host && !host.contains(range.commonAncestorContainer)) return false;
    var frag = document.createDocumentFragment();
    runs.forEach(function (o) {
      if (!o || !o.t) return;
      var wrap = document.createElement('span');
      var css = styleCss(runStyle(o));
      if (css) wrap.setAttribute('style', css);
      String(o.t).split('\n').forEach(function (line, i) {
        if (i) wrap.appendChild(document.createElement('br'));
        if (line) wrap.appendChild(document.createTextNode(line));
      });
      if (wrap.firstChild) frag.appendChild(wrap);
    });
    if (!frag.firstChild) return false;
    range.deleteContents();
    var last = frag.lastChild;
    range.insertNode(frag);
    try {
      var r2 = document.createRange();
      r2.setStartAfter(last);
      r2.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r2);
    } catch (e) { /* 光标回位失败不影响内容 */ }
    return true;
  }

  function ed(path, value, cls, multi) {
    var css = partCss(path);
    return '<span class="ps-e ' + (cls || '') + '" data-edit="' + esc(path) + '"' +
      (multi ? ' data-multi="1"' : '') + (css ? ' style="' + esc(css) + '"' : '') + '>' + inlineHTML(path, value) + '</span>';
  }

  /* 标题分段是可选效果：只有显式写「|」才拆成左右两段（和图表标题同一约定）。
     一句话默认整段渲染，不再按空格或比例自动切断，避免加空格就跳段。 */
  function hSplit(text) {
    var t = String(text == null ? '' : text).trim();
    if (!t) return ['', ''];
    var ix = t.indexOf('|');
    if (ix < 0) return [t, ''];
    var a = t.slice(0, ix).trim();
    var b = t.slice(ix + 1).trim();
    if (a && b) return [a, b];
    return [a || b, ''];
  }

  function hSeg(path, seg, value) {
    var css = partCss(path);
    return '<span class="ps-e" data-edit="' + esc(path) + '" data-h2seg="' + seg + '"' +
      (css ? ' style="' + esc(css) + '"' : '') + '>' + esc(value) + '</span>';
  }

  function paragraphs(text) {
    var lines = String(text == null ? '' : text).split(/\n+/).filter(function (s) { return s.trim() !== ''; });
    if (!lines.length) return '<p class="ps-p ps-p-empty">（待填正文）</p>';
    return lines.map(function (s) { return '<p class="ps-p">' + esc(s) + '</p>'; }).join('');
  }

  function numOr(v, d) {
    var n = parseFloat(v);
    return isFinite(n) ? n : d;
  }

  function mix(hex, to, amt) {
    var h = String(hex == null ? '' : hex).replace('#', '');
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    var n = parseInt(h, 16);
    if (!isFinite(n) || h.length !== 6) return hex;
    var t = String(to == null ? '#FFFFFF' : to).replace('#', '');
    if (t.length === 3) t = t.charAt(0) + t.charAt(0) + t.charAt(1) + t.charAt(1) + t.charAt(2) + t.charAt(2);
    var m = parseInt(t, 16);
    if (!isFinite(m) || t.length !== 6) return hex;
    var k = typeof amt === 'number' ? amt : 0.5;
    var f = function (a, b) { return Math.round(a + (b - a) * k); };
    var pad = function (v) { var s = v.toString(16); return s.length < 2 ? '0' + s : s; };
    return '#' + pad(f((n >> 16) & 255, (m >> 16) & 255)) +
      pad(f((n >> 8) & 255, (m >> 8) & 255)) +
      pad(f(n & 255, m & 255));
  }

  function chart(kind, h, over, w) {
    var hh = Number(h);
    if (!isFinite(hh) || hh < 120) hh = 440;
    var ww = Number(w);
    var wcss = (isFinite(ww) && ww > 0 && ww < 100)
      ? ';width:' + ww + '%;margin-left:auto;margin-right:auto' : '';
    return '<div class="ps-chart-wrap">' + (over || '') +
      '<div class="ps-chart" data-chart="' + kind + '" style="height:' + hh + 'px' + wcss + '"></div></div>';
  }

  /* ============================ 原子组件 ============================ */

  function freeElHTML(e, i) {
    var t = e.t || 'text';
    var p = 'elements.' + i + '.';
    var al = e.align || 'left';
    var w = Math.max(10, Math.min(100, numOr(e.w, 100)));
    var ff = fontCss(e.font);
    var ffs = ff ? ';font-family:' + ff : '';
    var box = '<div class="ps-fe ps-fe-' + t + '" style="width:' + w + '%' +
      (al === 'center' ? ';text-align:center' : al === 'right' ? ';text-align:right' : '') + '">';
    if (t === 'num') {
      box += '<div class="ps-fe-num" style="font-size:' + numOr(e.size, 64) + 'px;font-weight:' + (e.weight || 800) +
        ';color:' + (e.color || C.red) + ffs + '">' + ed(p + 'v', e.v, null, true) + '</div>';
    } else if (t === 'tag') {
      box += '<span class="ps-fe-tag" style="background:' + (e.bg || '#EEF4FF') + ';color:' + (e.color || '#3C6FB0') +
        ';font-size:' + numOr(e.size, 17) + 'px;border-radius:' + numOr(e.radius, 999) + 'px' + ffs + '">' + ed(p + 'v', e.v) + '</span>';
    } else if (t === 'bar') {
      var n = Math.max(0, Math.min(100, numOr(e.n, 60)));
      box += '<div class="ps-fe-bar-in"><div class="ps-fe-bar-top"><span>' + ed(p + 'v', e.v) + '</span><b>' + n + '%</b></div>' +
        '<span class="ps-fe-bar-track"><i style="width:' + n + '%;background:' + (e.color || C.blue) + '"></i></span></div>';
    } else if (t === 'line') {
      box += '<div style="border-top:' + numOr(e.thick, 2) + 'px ' + (e.dashed ? 'dashed' : 'solid') + ' ' +
        (e.color || C.line) + '"></div>';
    } else if (t === 'img') {
      if (e.src) {
        box += '<figure class="ps-img" style="margin:0"><img src="' + esc(e.src) + '" alt="' + esc(e.alt || '') +
          '" style="display:block;width:100%;border-radius:' + numOr(e.radius, 12) + 'px"></figure>';
      } else {
        box += '<div class="ps-img ps-img-empty" style="height:160px;border-radius:' + numOr(e.radius, 12) +
          'px"><span>在右侧「自由元素」里填图片地址</span></div>';
      }
    } else {
      var st = ['font-size:' + numOr(e.size, 30) + 'px', 'font-weight:' + (e.weight || 600),
        'line-height:' + numOr(e.lh, 1.55), 'color:' + (e.color || C.ink)];
      if (ff) st.push('font-family:' + ff);
      if (e.bg) st.push('background:' + e.bg);
      if (numOr(e.pad, 0) > 0) st.push('padding:' + numOr(e.pad, 0) + 'px');
      if (numOr(e.radius, 0) > 0) st.push('border-radius:' + numOr(e.radius, 0) + 'px');
      box += '<div style="' + st.join(';') + '">' + ed(p + 'v', e.v, null, true) + '</div>';
    }
    box += '</div>';
    return box;
  }

  var COMPONENTS = [
    {
      key: 'heading-xl',
      name: '楼层大标题',
      group: '文字',
      fields: [
        { k: 'text', label: '文案', type: 'text', hint: '一行文字，默认「楼层大标题」' },
        { k: 'size', label: '字号', type: 'range', min: 28, max: 96, step: 1, def: 62, unit: ' px' },
        { k: 'weight', label: '字重', type: 'select', def: '800', options: [{ v: '600', label: '半粗' }, { v: '800', label: '特粗' }, { v: '900', label: '超粗' }] },
        { k: 'color', label: '文字色', type: 'color', def: '#1F2329' },
        { k: 'align', label: '对齐', type: 'align', def: 'left' }
      ],
      def: function () { return { text: '楼层大标题', size: 62, weight: '800', color: '#1F2329', align: 'left' }; },
      render: function (c) {
        var st = ['font-size:' + numOr(c.size, 62) + 'px', 'font-weight:' + (c.weight || '800'),
          'color:' + (c.color || C.ink), 'text-align:' + (c.align || 'left')];
        return '<div class="ps-xl" style="' + st.join(';') + '">' + ed('text', c.text) + '</div>';
      }
    },
    {
      key: 'heading-l',
      name: '楼层小标题',
      group: '文字',
      fields: [
        { k: 'text', label: '文案', type: 'text', hint: '一行文字，默认「楼层小标题」' },
        { k: 'size', label: '字号', type: 'range', min: 20, max: 72, step: 1, def: 40, unit: ' px' },
        { k: 'weight', label: '字重', type: 'select', def: '700', options: [{ v: '600', label: '半粗' }, { v: '700', label: '加粗' }, { v: '800', label: '特粗' }] },
        { k: 'color', label: '文字色', type: 'color', def: '#1F2329' },
        { k: 'align', label: '对齐', type: 'align', def: 'left' }
      ],
      def: function () { return { text: '楼层小标题', size: 40, weight: '700', color: '#1F2329', align: 'left' }; },
      /* 楼层小标题就是字号小一点的楼层大标题：同样一行字、同一套皮，
         不再带小标签、装饰线、双段对齐那套复杂样式。 */
      render: function (c) {
        var st = ['font-size:' + numOr(c.size, 40) + 'px', 'font-weight:' + (c.weight || '700'),
          'color:' + (c.color || C.ink), 'text-align:' + (c.align || 'left')];
        /* 旧预设里写死的英文小标签保留显示，新插入的组件不带 */
        var kicker = String(c.kicker == null ? '' : c.kicker).trim()
          ? '<div class="ps-kicker">' + ed('kicker', c.kicker) + '</div>' : '';
        return '<div class="ps-h-l is-solo">' + kicker +
          '<div class="ps-xl" style="' + st.join(';') + '">' + ed('text', c.text) + '</div></div>';
      }
    },
    {
      key: 'text-body',
      name: '正文段落',
      group: '文字',
      fields: [
        { k: 'text', label: '正文', type: 'area', hint: '回车分段；表格 / HTML / 代码块会被校验拦下' },
        { k: 'size', label: '字号', type: 'range', min: 13, max: 40, step: 1, def: 28, unit: ' px' },
        { k: 'lh', label: '行高', type: 'range', min: 1.2, max: 2.4, step: 0.05, def: 1.82 },
        { k: 'color', label: '文字色', type: 'color', def: '#46505F' },
        { k: 'align', label: '对齐', type: 'align', def: 'justify', options: [{ v: 'left', label: '左' }, { v: 'center', label: '中' }, { v: 'right', label: '右' }, { v: 'justify', label: '两端' }] }
      ],
      def: function () {
        return {
          text: '截至 2026 年 11 月，中证500指数近一年上涨 18.6%，增强策略同期超额收益 3.2 个百分点。市场成交活跃度同步回暖，中小盘风格相对占优。',
          size: 28, lh: 1.82, color: '#46505F', align: 'justify'
        };
      },
      render: function (c) {
        var st = ['font-size:' + numOr(c.size, 28) + 'px', 'line-height:' + numOr(c.lh, 1.82),
          'color:' + (c.color || C.ink2), 'text-align:' + (c.align || 'justify')];
        return '<div class="ps-body" style="' + st.join(';') + '">' + ed('text', c.text, 'ps-body-e', true) + '</div>';
      }
    },
    {
      key: 'kpi-circle-3',
      name: '三圆卡',
      group: '数据',
      fields: [{ k: 'items', label: '圆卡（可任意增删）', type: 'lines', cols: ['v', 'u', 'l'], heads: ['数值', '单位', '标签'], hint: '数值只写数字本体，单位单独填（亿 / % / 个 / 家）；想删几张就删几张' }],
      def: function () {
        return { items: [{ v: '18.6', u: '%', l: '近一年' }, { v: '32.4', u: '%', l: '近三年' }, { v: '56.8', u: '%', l: '成立以来' }] };
      },
      render: function (c) {
        var items = c.items || [];
        if (!items.length) return '<div class="ps-k3-empty">还没有圆卡，右侧「圆卡」里点「+ 加一行」</div>';
        return '<div class="ps-k3 is-n' + Math.min(items.length, 6) + '">' + items.map(function (it, i) {
          return '<div class="ps-k3-card ps-k3-t' + (i % 3) + '">' +
            '<i class="ps-k3-wave"></i>' +
            '<div class="ps-k3-in">' +
            '<div class="ps-k3-num">' + ed('items.' + i + '.v', it.v) +
            (String(it.u == null ? '' : it.u).trim() ? '<i class="ps-k3-unit">' + ed('items.' + i + '.u', it.u) + '</i>' : '') + '</div>' +
            '<div class="ps-k3-label">' + ed('items.' + i + '.l', it.l) + '</div>' +
            '</div>' +
            '</div>';
        }).join('') + '</div>';
      }
    },
    {
      key: 'kpi-bar-3',
      name: '三横条',
      group: '数据',
      fields: [{ k: 'items', label: '三根横条', type: 'lines', cols: ['l', 'v', 'u'], heads: ['名称', '数值', '单位'] }],
      def: function () {
        return { items: [{ l: '近一年', v: '18.6', u: '%' }, { l: '近三年', v: '32.4', u: '%' }, { l: '成立以来', v: '56.8', u: '%' }] };
      },
      render: function (c) {
        var items = c.items || [];
        if (!items.length) return '<div class="ps-k3-empty">还没有横条，右侧「三根横条」里点「+ 加一行」</div>';
        var max = 0;
        items.forEach(function (it) { var n = parseFloat(it.v); if (!isNaN(n) && Math.abs(n) > max) max = Math.abs(n); });
        return '<div class="ps-bars">' + items.map(function (it, i) {
          var n = parseFloat(it.v);
          var w = max > 0 && !isNaN(n) ? Math.max(6, Math.round(Math.abs(n) / max * 100)) : 6;
          return '<div class="ps-bar-row">' +
            '<span class="ps-bar-name">' + ed('items.' + i + '.l', it.l) + '</span>' +
            '<span class="ps-bar-track"><i style="width:' + w + '%"></i></span>' +
            '<span class="ps-bar-val">' + ed('items.' + i + '.v', it.v) + '<em>' + ed('items.' + i + '.u', it.u) + '</em></span>' +
            '</div>';
        }).join('') + '</div>';
      }
    },
    {
      key: 'kpi-stat-1',
      name: '大数字',
      group: '数据',
      fields: [
        { k: 'v', label: '数值', type: 'text' },
        { k: 'u', label: '单位', type: 'text' },
        { k: 'l', label: '说明', type: 'text' }
      ],
      def: function () { return { v: '18.6', u: '%', l: '中证500增强 · 近一年' }; },
      render: function (c) {
        return '<div class="ps-stat"><div class="ps-stat-num">' + ed('v', c.v) +
          (String(c.u == null ? '' : c.u).trim() ? '<i>' + ed('u', c.u) + '</i>' : '') + '</div><div class="ps-stat-label">' + ed('l', c.l) + '</div></div>';
      }
    },
    {
      key: 'chart-bar',
      name: '柱状图',
      group: '图表',
      fields: [
        { k: 'title', label: '图标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text', hint: '如 %、亿元、（贡献点）' },
        { k: 'rows', label: '数据', type: 'chartrows', hint: '像 Excel 一样填：每行一个分类，每个系列一列；点每行右侧色块即可给这根柱子单独取色；支持从 Excel 直接整块复制粘贴' },
        { k: 'h', label: '图表高度', type: 'range', min: 220, max: 900, step: 10, def: 440, unit: 'px' },
        { k: 'w', label: '图表宽度', type: 'range', min: 40, max: 100, step: 1, def: 100, unit: '%', hint: '也可以直接拖画布里这个组件块的右边缘' },
        { k: 'titleFs', label: '标题字号', type: 'range', min: 12, max: 72, step: 1, def: 34, unit: 'px' },
        { k: 'catFs', label: '类目字号', type: 'range', min: 8, max: 48, step: 1, def: 17, unit: 'px', hint: '底部那一行分类名的字号' },
        { k: 'valFs', label: '数值字号', type: 'range', min: 8, max: 60, step: 1, def: 20, unit: 'px', hint: '柱顶数值标签的字号' },
        { k: 'tickFs', label: '刻度字号', type: 'range', min: 8, max: 40, step: 1, def: 18, unit: 'px', hint: '左侧数值刻度 0 / 10 / 20 的字号' },
        { k: 'legendFs', label: '图例字号', type: 'range', min: 8, max: 40, step: 1, def: 19, unit: 'px', hint: '多系列时图例文字大小' },
        { k: 'barW', label: '柱子宽度', type: 'range', min: 0, max: 200, step: 1, def: 0, unit: 'px', hint: '0 为自动；想让柱子更粗 / 更细就填具体像素' },
        { k: 'barGap', label: '柱间距', type: 'range', min: 0, max: 200, step: 1, def: 34, unit: '%', hint: '多系列时同组柱子之间的间隔' },
        { k: 'catGap', label: '分类间距', type: 'range', min: 0, max: 80, step: 1, def: 30, unit: '%', hint: '数值越小柱子越粗、越挤' },
        { k: 'rot', label: '类目名旋转', type: 'range', min: -90, max: 90, step: 15, def: 0, unit: '°', hint: '0 = 自动（名字长会倾斜避免重叠）；也可手动指定 30 / 45 / 90 度' },
        { k: 'showVal', label: '显示数值', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' },
        { k: 'cols_note', label: '柱下注释', type: 'area', hint: '每行一条，用竖线分隔：分类|注释，如 2024|-15.6%（出清低点）' },
        { k: 'horizontal', label: '柱子方向', type: 'switch', def: false, onLabel: '横向', offLabel: '竖向' },
        { k: 'style', label: '样式', type: 'select', def: '', options: [
          { v: '', label: '自动（有注释就柱顶数值）' },
          { v: 'label', label: '柱顶数值 + 柱下注释' },
          { v: 'grid', label: '显示 Y 轴网格线' }
        ] },
        { k: 'tri', label: '标题三角', type: 'switch', def: false, onLabel: '加红三角', offLabel: '不加' }
      ],
      def: function () {
        return {
          title: '年度收益', unit: '%', series: ['年度收益'],
          rows: [
            { name: '2021', values: [15.6], note: '' },
            { name: '2022', values: [-20.4], note: '' },
            { name: '2023', values: [-7.4], note: '' },
            { name: '2024', values: [6.8], note: '' }
          ],
          cols_note: '', horizontal: 0, style: '', tri: '', colors: [], h: 440, w: 100
        };
      },
      render: function (c) { return chart('bar', c.h, '', c.w); }
    },
    {
      key: 'chart-donut',
      name: '环形图',
      group: '图表',
      fields: [
        { k: 'title', label: '图标题', type: 'text', hint: '双色标题写法：中证500|行业分布（竖线前红、后面墨黑）' },
        { k: 'rows', label: '分段', type: 'chartrows', shape: 'value', valueLabel: '占比', hint: '每行一个扇区；点右侧色块可单独取色；名称含「其他」自动置灰' },
        { k: 'h', label: '图表高度', type: 'range', min: 260, max: 900, step: 10, def: 520, unit: 'px' },
        { k: 'w', label: '图表宽度', type: 'range', min: 40, max: 100, step: 1, def: 100, unit: '%' },
        { k: 'titleFs', label: '标题字号', type: 'range', min: 12, max: 72, step: 1, def: 32, unit: 'px' },
        { k: 'labelFs', label: '扇形字号', type: 'range', min: 8, max: 60, step: 1, def: 26, unit: 'px', hint: '扇形内百分比数字的字号（小扇形在外部，会自动缩小一档）' },
        { k: 'callouts', label: '左右标注卡', type: 'lines', cols: ['side', 't', 's', 'd'], heads: ['位置', '标题', '副标题', '举例'], csv: true, hint: '每行一张卡：left,新质生产力行业,景气爆发,电子、电力、通信 医药等' }
      ],
      def: function () {
        return {
          title: '', rows: [
            { name: '新质生产力', value: 47 },
            { name: '先进制造', value: 19 },
            { name: '其他', value: 34 }
          ],
          callouts: [], h: 520, w: 100
        };
      },
      render: function (c) {
        var calls = (c.callouts || []).filter(function (x) { return x && (x.t || x.s || x.d); });
        var over = calls.map(function (x, i) {
          var side = /^r/i.test(String(x.side || '')) ? 'r' : 'l';
          return '<div class="ps-donut-call is-' + side + '">' +
            '<div class="ps-donut-call-t">' + ed('callouts.' + i + '.t', x.t) + '</div>' +
            '<div class="ps-donut-call-s">' + ed('callouts.' + i + '.s', x.s) + '</div>' +
            '<div class="ps-donut-call-d">' + ed('callouts.' + i + '.d', x.d) + '</div>' +
            '</div>';
        }).join('');
        return chart('donut', c.h, over, c.w);
      }
    },
    {
      key: 'chart-radar',
      name: '雷达图',
      group: '图表',
      fields: [
        { k: 'title', label: '图标题', type: 'text' },
        { k: 'dims', label: '维度', type: 'text', hint: '用 / 分隔，如 上涨速度/企业盈利增速/抗跌能力' },
        { k: 'rows', label: '序列', type: 'lines', cols: ['name', 'value'], heads: ['指数', '各维度分值'], hint: '分值用 / 分隔，满分 100；每行一个序列' },
        { k: 'h', label: '图表高度', type: 'range', min: 260, max: 900, step: 10, def: 560, unit: 'px' },
        { k: 'w', label: '图表宽度', type: 'range', min: 40, max: 100, step: 1, def: 100, unit: '%' },
        { k: 'titleFs', label: '标题字号', type: 'range', min: 12, max: 72, step: 1, def: 32, unit: 'px' },
        { k: 'nameFs', label: '维度字号', type: 'range', min: 8, max: 48, step: 1, def: 20, unit: 'px', hint: '雷达各角上维度名的字号' }
      ],
      def: function () {
        return {
          title: '', dims: '维度一/维度二/维度三',
          rows: [{ name: '中证500', value: '80/80/80' }], h: 560, w: 100
        };
      },
      render: function (c) {
        var all = c.rows || [];
        var legs = all.map(function (r, i) {
          if (!r || !r.name) return '';
          return '<div class="ps-radar-leg-row" style="color:' +
            RADAR_COLORS[i % RADAR_COLORS.length] + '">' + ed('rows.' + i + '.name', r.name) + '</div>';
        }).join('');
        var over = legs ? '<div class="ps-radar-leg">' + legs + '</div>' : '';
        return chart('radar', c.h, over, c.w);
      }
    },
    {
      key: 'chart-line',
      name: '折线图',
      group: '图表',
      fields: [
        { k: 'title', label: '图标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'rows', label: '数据', type: 'chartrows', colorScope: 'series', hint: '每行一个分类，每个系列一列；顶部色块给整条折线取色；支持从 Excel 整块粘贴' },
        { k: 'h', label: '图表高度', type: 'range', min: 220, max: 900, step: 10, def: 420, unit: 'px' },
        { k: 'w', label: '图表宽度', type: 'range', min: 40, max: 100, step: 1, def: 100, unit: '%' },
        { k: 'titleFs', label: '标题字号', type: 'range', min: 12, max: 72, step: 1, def: 34, unit: 'px' },
        { k: 'catFs', label: '类目字号', type: 'range', min: 8, max: 48, step: 1, def: 20, unit: 'px', hint: '横轴年份 / 分类名的字号' },
        { k: 'tickFs', label: '刻度字号', type: 'range', min: 8, max: 40, step: 1, def: 20, unit: 'px', hint: '纵轴数值刻度的字号' },
        { k: 'lineW', label: '线宽', type: 'range', min: 1, max: 14, step: 1, def: 3, unit: 'px' },
        { k: 'dotSize', label: '数据点大小', type: 'range', min: 0, max: 20, step: 1, def: 7, unit: 'px', hint: '0 = 不显示圆点' },
        { k: 'showVal', label: '点旁数值', type: 'switch', def: false, onLabel: '显示', offLabel: '隐藏' },
        { k: 'valFs', label: '数值字号', type: 'range', min: 8, max: 48, step: 1, def: 18, unit: 'px', hint: '打开「点旁数值」后生效' }
      ],
      def: function () {
        return {
          title: '', unit: '亿元', series: ['规模'],
          rows: [
            { name: '2019', values: [12] },
            { name: '2020', values: [24] },
            { name: '2021', values: [38] },
            { name: '2022', values: [31] },
            { name: '2023', values: [56] },
            { name: '2024', values: [78] }
          ],
          colors: [], h: 420, w: 100
        };
      },
      render: function (c) { return chart('line', c.h, '', c.w); }
    },
    {
      /* 图表工坊产物：content = { spec }，spec 就是图表工作区里那个组件的完整数据模型
         （type/columns/rows/series/style/size），渲染统一交给 charts.js 的 buildOption，
         这样柱/折/面积/条形/饼/环六种图、配色、标题样式、贴纸都能原样带到画布上。 */
      key: 'chart-studio',
      name: '图表工坊图表',
      group: '图表',
      fields: [],
      def: function () { return { spec: null }; },
      render: function (c) {
        var sp = (c && c.spec) || {};
        var size = sp.size || {};
        var h = Number(size.h);
        if (!isFinite(h) || h < 120) h = 440;
        return chart('studio', h, '', size.w);
      }
    },
    {
      key: 'image-free',
      name: '图片',
      group: '媒体',
      fields: [
        { k: 'src', label: '图片地址', type: 'text', hint: '如 /push/assets/xxx.png' },
        { k: 'alt', label: '中文描述', type: 'text', hint: '不放标点' }
      ],
      def: function () { return { src: '', alt: '业绩走势示意' }; },
      render: function (c) {
        if (!c.src) {
          return '<div class="ps-img ps-img-empty"><span>图片位 · 插入后从右侧换上你的图</span></div>';
        }
        return '<figure class="ps-img"><img src="' + esc(c.src) + '" alt="' + esc(c.alt) + '">' +
          (String(c.alt == null ? '' : c.alt).trim() ? '<figcaption>' + ed('alt', c.alt) + '</figcaption>' : '') + '</figure>';
      }
    },
    {
      key: 'image-slot',
      name: '图片占位',
      group: '媒体',
      fields: [
        { k: 'src', label: '图片', type: 'image', hint: '可从素材库选，也可以直接点画布里的占位框上传' },
        { k: 'alt', label: '中文描述', type: 'text', hint: '不放标点' },
        { k: 'ratio', label: '裁切比例', type: 'select', def: 'auto', options: [{ v: 'auto', label: '按原图' }, { v: '16:9', label: '16 : 9' }, { v: '4:3', label: '4 : 3' }, { v: '1:1', label: '1 : 1' }] },
        { k: 'h', label: '显示高度', type: 'select', def: 'auto', hint: '自适应＝按图片本身比例，也可以选固定高度', options: [{ v: 'auto', label: '自适应' }, { v: '160', label: '160 px' }, { v: '220', label: '220 px' }, { v: '300', label: '300 px' }, { v: '400', label: '400 px' }, { v: '520', label: '520 px' }] },
        { k: 'fit', label: '填充方式', type: 'select', def: 'cover', options: [{ v: 'cover', label: '铺满裁切' }, { v: 'contain', label: '完整显示' }] },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 48, step: 2, def: 16, unit: ' px' },
        { k: 'cap', label: '图注', type: 'switch', def: false, onLabel: '显示', offLabel: '隐藏' }
      ],
      def: function () {
        return { src: '', alt: '配图', ratio: 'auto', h: 'auto', fit: 'cover', radius: 16, cap: false };
      },
      render: function (c, o) {
        var editing = !o || o.editing !== false;
        var radius = numOr(c.radius, 16);
        var ratio = String(c.ratio || 'auto');
        var ar = ratio === '16:9' ? '16/9' : ratio === '4:3' ? '4/3' : ratio === '1:1' ? '1/1' : '';
        var hRaw = String(c.h == null ? 'auto' : c.h);
        var fixedH = /^\d+$/.test(hRaw) ? parseInt(hRaw, 10) : 0;
        var box = 'border-radius:' + radius + 'px;overflow:hidden;';
        if (fixedH) box += 'height:' + fixedH + 'px;';
        else if (ar) box += 'aspect-ratio:' + ar + ';';
        var imgBox = 'display:block;width:100%;max-width:100%;' + (fixedH || ar ? 'height:100%;' : 'height:auto;') +
          'object-fit:' + (c.fit === 'contain' ? 'contain' : 'cover') + ';';
        if (!c.src) {
          if (!editing) return '';
          return '<div class="ps-slot is-empty" style="' + box + (fixedH ? 'min-height:0;' : '') + '">' +
            '<i class="ps-slot-plus">+</i>' +
            '<b class="ps-slot-t">点击上传图片</b>' +
            '<small class="ps-slot-s">也可以从右侧「图片」选素材</small></div>';
        }
        var html = '<figure class="ps-img ps-slot" style="margin:0;position:relative">' +
          '<div style="' + box + '"><img src="' + esc(c.src) + '" alt="' + esc(c.alt) + '" style="' + imgBox + '"></div>';
        if (editing) html += '<button type="button" class="ps-slot-swap" data-slot-swap="1">换一张</button>';
        if (c.cap && String(c.alt == null ? '' : c.alt).trim()) {
          html += '<figcaption class="ps-slot-cap">' + ed('alt', c.alt) + '</figcaption>';
        }
        html += '</figure>';
        return html;
      }
    },
    {
      key: 'list-kv',
      name: '键值列表',
      group: '数据',
      fields: [
        { k: 'rows', label: '条目', type: 'lines', cols: ['k', 'v'], heads: ['名称', '数值'] },
        { k: 'size', label: '字号', type: 'range', min: 14, max: 40, step: 1, def: 25, unit: ' px' },
        { k: 'kColor', label: '名称色', type: 'color', def: '#46505F' },
        { k: 'vColor', label: '数值色', type: 'color', def: '#1F2329' },
        { k: 'line', label: '分隔线', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' }
      ],
      def: function () {
        return { rows: [{ k: '条目一', v: '—' }, { k: '条目二', v: '—' }], size: 25, kColor: '#46505F', vColor: '#1F2329', line: true };
      },
      render: function (c) {
        var rows = c.rows || [];
        var sz = numOr(c.size, 25);
        var cut = c.line === false ? ' style="border-bottom:0"' : '';
        return '<div class="ps-kv">' + rows.map(function (r, i) {
          return '<div class="ps-kv-row"' + cut + '>' +
            '<span style="font-size:' + sz + 'px;color:' + (c.kColor || '#46505F') + '">' + ed('rows.' + i + '.k', r.k) + '</span>' +
            '<b style="font-size:' + Math.round(sz * 1.06) + 'px;color:' + (c.vColor || '#1F2329') + '">' + ed('rows.' + i + '.v', r.v) + '</b></div>';
        }).join('') + '</div>';
      }
    },
    {
      key: 'table-ck',
      name: '备查表',
      group: '数据',
      fields: [
        { k: 'title', label: '表标题', type: 'text', hint: '可留空，留空则表头直接顶格' },
        { k: 'head', label: '表头', type: 'text', hint: '用竖线分隔：累计归母净利润同比增速|中证1000|沪深300|中证500' },
        { k: 'showHead', label: '表头行', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' },
        { k: 'rows', label: '数据行', type: 'lines', cols: ['k', 'vals'], heads: ['行名', '各列值'], csv: true, hint: '每行：行名, 值1, 值2, 值3（英文逗号分隔）' },
        { k: 'note', label: '口径脚注', type: 'area', hint: '每行一条，表下灰色小字；清空即不显示' }
      ],
      def: function () {
        return {
          title: '', head: '指标|系列一|系列二', showHead: true,
          rows: [{ k: '行名', vals: ['—', '—'] }], note: ''
        };
      },
      render: function (c) {
        var head = String(c.head || '').split('|').map(function (s) { return s.trim(); }).filter(Boolean);
        if (head.length < 2) head = ['指标', '数值'];
        var rows = c.rows || [];
        var cols = 'style="grid-template-columns:1.55fr ' + new Array(head.length).join('minmax(0,1fr) ') + '"';
        var html = '';
        if (String(c.title == null ? '' : c.title).trim()) html += '<div class="ps-tb-title">' + ed('title', c.title) + '</div>';
        html += '<div class="ps-tb">';
        if (c.showHead !== false) {
          html += '<div class="ps-tb-row is-head" ' + cols + '>' + head.map(function (h, i) {
            return '<div class="ps-tb-cell' + (i === 0 ? ' is-k' : '') + '">' + esc(h) + '</div>';
          }).join('') + '</div>';
        }
        rows.forEach(function (r, ri) {
          var vals = r.vals || [];
          html += '<div class="ps-tb-row' + (ri % 2 === 0 ? ' is-alt' : '') + '" ' + cols + '>' +
            '<div class="ps-tb-cell is-k">' + ed('rows.' + ri + '.k', r.k) + '</div>' +
            vals.map(function (v, vi) {
              return '<div class="ps-tb-cell">' + ed('rows.' + ri + '.vals.' + vi, v) + '</div>';
            }).join('') + '</div>';
        });
        html += '</div>';
        if (String(c.note == null ? '' : c.note).trim()) {
          html += '<div class="ps-tb-note">' + String(c.note).split(/\n+/).filter(function (s) { return s.trim(); })
            .map(function (s) { return '<p>' + esc(s) + '</p>'; }).join('') + '</div>';
        }
        return html;
      }
    },
    {
      key: 'formula-3',
      name: '三段式',
      group: '文字',
      fields: [
        { k: 'formula', label: '公式行', type: 'text' },
        { k: 'showFormula', label: '公式行显示', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' },
        { k: 'items', label: '三段', type: 'lines', cols: ['k', 't', 'd'], heads: ['标记', '标题', '说明'] },
        { k: 'size', label: '公式字号', type: 'range', min: 20, max: 52, step: 1, def: 33, unit: ' px' },
        { k: 'accent', label: '标记色', type: 'color', def: '#4A90E2' },
        { k: 'radius', label: '卡片圆角', type: 'range', min: 0, max: 32, step: 2, def: 14, unit: ' px' }
      ],
      def: function () {
        return {
          formula: '指数收益 ＋ 增强收益 ＝ 增强基金收益',
          showFormula: true,
          size: 33,
          accent: '#4A90E2',
          radius: 14,
          items: [
            { k: 'Beta', t: '跟上指数', d: '以指数为业绩基准，力求紧密跟踪' },
            { k: 'Alpha', t: '超越指数', d: '在跟踪误差约束下做主动偏离' },
            { k: '=', t: '指数增强', d: 'Beta 打底、Alpha 加成' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var sz = numOr(c.size, 33);
        var ac = c.accent || '#4A90E2';
        var rd = numOr(c.radius, 14);
        var html = '<div class="ps-f3">';
        if (c.showFormula !== false) {
          html += '<div class="ps-f3-formula" style="font-size:' + sz + 'px">' + ed('formula', c.formula) + '</div>';
        }
        if (!items.length) {
          html += '<div class="ps-k3-empty">还没有三段，右侧「三段」里点「+ 加一行」</div>';
        } else {
          html += '<div class="ps-f3-grid">' + items.map(function (it, i) {
            var eq = it.k === '=';
            return '<div class="ps-f3-card' + (eq ? ' is-eq' : '') + '" style="border-radius:' + rd + 'px">' +
              '<div class="ps-f3-k" style="color:' + (eq ? '#7FB3EE' : ac) + '">' + ed('items.' + i + '.k', it.k) + '</div>' +
              '<div class="ps-f3-t">' + ed('items.' + i + '.t', it.t) + '</div>' +
              '<div class="ps-f3-d">' + ed('items.' + i + '.d', it.d) + '</div>' +
              '</div>';
          }).join('') + '</div>';
        }
        return html + '</div>';
      }
    },
    {
      key: 'source-s',
      name: '数据来源',
      group: '文字',
      fields: [
        { k: 'text', label: '来源说明', type: 'area' },
        { k: 'size', label: '字号', type: 'range', min: 12, max: 30, step: 1, def: 19, unit: ' px' },
        { k: 'color', label: '文字色', type: 'color', def: '#8A93A3' },
        { k: 'align', label: '对齐', type: 'align', def: 'left' },
        { k: 'line', label: '顶部分隔线', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' }
      ],
      def: function () {
        return { text: '数据来源：Wind，数据截至 —。市场有风险，投资需谨慎。', size: 19, color: '#8A93A3', align: 'left', line: true };
      },
      render: function (c) {
        var st = ['font-size:' + numOr(c.size, 19) + 'px', 'color:' + (c.color || C.ink3), 'text-align:' + (c.align || 'left')];
        if (c.line === false) st.push('border-top:0', 'margin-top:0', 'padding-top:0');
        return '<div class="ps-src" style="' + st.join(';') + '">' + ed('text', c.text, 'ps-src-e', true) + '</div>';
      }
    },
    {
      key: 'divider',
      name: '分隔线',
      group: '排版',
      fields: [
        { k: 'color', label: '线条色', type: 'color', def: '#E4E8EF' },
        { k: 'thick', label: '线宽', type: 'range', min: 1, max: 12, step: 1, def: 2, unit: ' px' },
        { k: 'gap', label: '上下间距', type: 'range', min: 0, max: 64, step: 2, def: 16, unit: ' px' },
        { k: 'width', label: '线条长度', type: 'range', min: 10, max: 100, step: 5, def: 100, unit: ' %' },
        { k: 'dashed', label: '线型', type: 'switch', def: false, onLabel: '虚线', offLabel: '实线' }
      ],
      def: function () { return { color: '#E4E8EF', thick: 2, gap: 16, width: 100, dashed: false }; },
      render: function (c) {
        return '<div style="padding:' + numOr(c.gap, 16) + 'px 0">' +
          '<div style="width:' + numOr(c.width, 100) + '%;margin:0 auto;border-top:' +
          numOr(c.thick, 2) + 'px ' + (c.dashed ? 'dashed' : 'solid') + ' ' + (c.color || C.line) + '"></div></div>';
      }
    },
    {
      key: 'spacer',
      name: '留白',
      group: '排版',
      fields: [{ k: 'h', label: '高度', type: 'range', min: 4, max: 200, step: 4, def: 32, unit: ' px' }],
      def: function () { return { h: 32 }; },
      render: function (c) { return '<div style="height:' + numOr(c.h, 32) + 'px"></div>'; }
    },
    {
      key: 'style-text',
      name: '自由文字',
      group: '样式',
      fields: [
        { k: 'text', label: '文字内容', type: 'area', hint: '支持换行，画布上可直接点改' },
        { k: 'size', label: '字号', type: 'range', min: 12, max: 96, step: 1, def: 30, unit: ' px' },
        { k: 'weight', label: '字重', type: 'select', def: '600', options: [{ v: '400', label: '常规' }, { v: '600', label: '半粗' }, { v: '800', label: '特粗' }] },
        { k: 'lh', label: '行高', type: 'range', min: 1, max: 2.4, step: 0.05, def: 1.5 },
        { k: 'ls', label: '字间距', type: 'range', min: -2, max: 12, step: 0.5, def: 0, unit: ' px' },
        { k: 'color', label: '文字色', type: 'color', def: '#1F2329' },
        { k: 'align', label: '对齐', type: 'align', def: 'left' },
        { k: 'bg', label: '底色', type: 'color', def: '', clear: true },
        { k: 'pad', label: '内边距', type: 'range', min: 0, max: 60, step: 2, def: 0, unit: ' px' },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 40, step: 2, def: 0, unit: ' px' }
      ],
      def: function () {
        return { text: '在这里写一段自由文字', size: 30, weight: '600', lh: 1.5, ls: 0, color: '#1F2329', align: 'left', bg: '', pad: 0, radius: 0 };
      },
      render: function (c) {
        var st = [
          'font-size:' + numOr(c.size, 30) + 'px',
          'font-weight:' + (c.weight || '600'),
          'line-height:' + numOr(c.lh, 1.5),
          'letter-spacing:' + numOr(c.ls, 0) + 'px',
          'color:' + (c.color || '#1F2329'),
          'text-align:' + (c.align || 'left')
        ];
        if (c.bg) st.push('background:' + c.bg);
        var pad = numOr(c.pad, 0);
        if (pad > 0) st.push('padding:' + pad + 'px ' + Math.round(pad * 1.2) + 'px');
        var rd = numOr(c.radius, 0);
        if (rd > 0) st.push('border-radius:' + rd + 'px');
        return '<div style="' + st.join(';') + '">' + ed('text', c.text, null, true) + '</div>';
      }
    },
    {
      key: 'style-banner',
      name: '色块横幅',
      group: '样式',
      fields: [
        { k: 'title', label: '主标题', type: 'text' },
        { k: 'sub', label: '副标题', type: 'text' },
        { k: 'bg', label: '底色', type: 'color', def: '#EEF4FF' },
        { k: 'fg', label: '文字色', type: 'color', def: '#1F2329' },
        { k: 'accent', label: '左侧强调条', type: 'color', def: '#4A90E2', hint: '点「无」则不显示' },
        { k: 'align', label: '对齐', type: 'align', def: 'left' },
        { k: 'size', label: '主标题字号', type: 'range', min: 18, max: 64, step: 1, def: 36, unit: ' px' },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 36, step: 2, def: 16, unit: ' px' },
        { k: 'pad', label: '内边距', type: 'range', min: 8, max: 60, step: 2, def: 28, unit: ' px' }
      ],
      def: function () {
        return { title: '横幅标题', sub: '一句话说明这一块讲什么', bg: '#EEF4FF', fg: '#1F2329', accent: '#4A90E2', align: 'left', size: 36, radius: 16, pad: 28 };
      },
      render: function (c) {
        var pad = numOr(c.pad, 28);
        var st = [
          'position:relative',
          'overflow:hidden',
          'background:' + (c.bg || '#EEF4FF'),
          'color:' + (c.fg || '#1F2329'),
          'text-align:' + (c.align || 'left'),
          'padding:' + pad + 'px ' + Math.round(pad * 1.3) + 'px',
          'border-radius:' + numOr(c.radius, 16) + 'px'
        ];
        if (c.accent) st.push('padding-left:' + Math.round(pad * 1.3 + 14) + 'px');
        var html = '<div style="' + st.join(';') + '">';
        if (c.accent) html += '<span style="position:absolute;left:0;top:0;bottom:0;width:6px;background:' + esc(c.accent) + '"></span>';
        html += '<div style="font-size:' + numOr(c.size, 36) + 'px;font-weight:800;line-height:1.28">' + ed('title', c.title) + '</div>';
        if (String(c.sub == null ? '' : c.sub).trim()) html += '<div style="margin-top:8px;font-size:' + Math.max(14, Math.round(numOr(c.size, 36) * 0.44)) + 'px;opacity:.72;line-height:1.5">' + ed('sub', c.sub) + '</div>';
        html += '</div>';
        return html;
      }
    },
    {
      key: 'style-point',
      name: '观点卡',
      group: '样式',
      fields: [
        { k: 'title', label: '卡片标题', type: 'text' },
        { k: 'body', label: '正文', type: 'area', hint: '支持换行' },
        { k: 'bar', label: '强调条', type: 'color', def: '#E8453C' },
        { k: 'bg', label: '底色', type: 'color', def: '#FFFFFF' },
        { k: 'line', label: '描边', type: 'color', def: '#E4E8EF', hint: '点「无」则为无边框' },
        { k: 'size', label: '标题字号', type: 'range', min: 16, max: 44, step: 1, def: 26, unit: ' px' },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 32, step: 2, def: 12, unit: ' px' },
        { k: 'pad', label: '内边距', type: 'range', min: 8, max: 48, step: 2, def: 22, unit: ' px' }
      ],
      def: function () {
        return { title: '核心观点', body: '把这一条最想让客户记住的话写在这里。', bar: '#E8453C', bg: '#FFFFFF', line: '#E4E8EF', size: 26, radius: 12, pad: 22 };
      },
      render: function (c) {
        var pad = numOr(c.pad, 22);
        var st = [
          'position:relative',
          'overflow:hidden',
          'background:' + (c.bg || '#FFFFFF'),
          'padding:' + pad + 'px ' + Math.round(pad * 1.2) + 'px ' + pad + 'px ' + Math.round(pad * 1.2 + 10) + 'px',
          'border-radius:' + numOr(c.radius, 12) + 'px'
        ];
        if (c.line) st.push('border:1px solid ' + c.line);
        var html = '<div style="' + st.join(';') + '">';
        if (c.bar) html += '<span style="position:absolute;left:0;top:0;bottom:0;width:5px;background:' + esc(c.bar) + '"></span>';
        html += '<div style="font-size:' + numOr(c.size, 26) + 'px;font-weight:800;line-height:1.35">' + ed('title', c.title) + '</div>';
        if (String(c.body == null ? '' : c.body).trim()) {
          html += '<div style="margin-top:8px;font-size:' + Math.max(13, Math.round(numOr(c.size, 26) * 0.62)) + 'px;line-height:1.7;opacity:.82">' + ed('body', c.body, null, true) + '</div>';
        }
        html += '</div>';
        return html;
      }
    },
    {
      key: 'style-img-round',
      name: '圆角图片',
      group: '样式',
      fields: [
        { k: 'src', label: '图片', type: 'image', hint: '可从图片素材库直接选' },
        { k: 'alt', label: '中文描述', type: 'text', hint: '不放标点' },
        { k: 'ratio', label: '裁切比例', type: 'select', def: 'auto', options: [{ v: 'auto', label: '按原图' }, { v: '16:9', label: '16 : 9' }, { v: '4:3', label: '4 : 3' }, { v: '1:1', label: '1 : 1' }] },
        { k: 'h', label: '显示高度', type: 'select', def: 'auto', hint: '自适应＝按图片本身比例，也可以选固定高度', options: [{ v: 'auto', label: '自适应' }, { v: '160', label: '160 px' }, { v: '220', label: '220 px' }, { v: '300', label: '300 px' }, { v: '400', label: '400 px' }, { v: '520', label: '520 px' }] },
        { k: 'fit', label: '填充方式', type: 'select', def: 'cover', options: [{ v: 'cover', label: '铺满裁切' }, { v: 'contain', label: '完整显示' }] },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 48, step: 2, def: 18, unit: ' px' },
        { k: 'cap', label: '图注', type: 'switch', def: false, onLabel: '显示', offLabel: '隐藏' }
      ],
      def: function () {
        return { src: '', alt: '配图', ratio: 'auto', h: 'auto', fit: 'cover', radius: 18, cap: false };
      },
      render: function (c) {
        var ratio = String(c.ratio || 'auto');
        var hRaw = String(c.h == null ? 'auto' : c.h);
        var fixedH = /^\d+$/.test(hRaw) ? parseInt(hRaw, 10) : 0;
        if (!c.src) {
          return '<div class="ps-img ps-img-empty" style="border-radius:' + numOr(c.radius, 18) + 'px' +
            (fixedH ? ';height:' + fixedH + 'px' : '') + '"><span>点右侧「图片」从素材库选一张</span></div>';
        }
        var wrap = 'border-radius:' + numOr(c.radius, 18) + 'px;overflow:hidden;';
        if (fixedH) wrap += 'height:' + fixedH + 'px;';
        else if (ratio === '16:9') wrap += 'aspect-ratio:16/9;';
        else if (ratio === '4:3') wrap += 'aspect-ratio:4/3;';
        else if (ratio === '1:1') wrap += 'aspect-ratio:1/1;';
        var html = '<figure class="ps-img" style="margin:0">' +
          '<div style="' + wrap + '"><img src="' + esc(c.src) + '" alt="' + esc(c.alt) + '" style="display:block;width:100%;max-width:100%;' +
          (fixedH || ratio !== 'auto' ? 'height:100%;' : 'height:auto;') + 'object-fit:' + (c.fit === 'contain' ? 'contain' : 'cover') + '"></div>';
        if (c.cap && String(c.alt == null ? '' : c.alt).trim()) html += '<figcaption>' + ed('alt', c.alt) + '</figcaption>';
        html += '</figure>';
        return html;
      }
    },
    {
      key: 'style-tags',
      name: '标签行',
      group: '样式',
      fields: [
        { k: 'tags', label: '标签', type: 'tags', hint: '每个标签都能单独改、删、复制和上下移动' },
        { k: 'bg', label: '底色', type: 'color', def: '#EEF4FF' },
        { k: 'fg', label: '文字色', type: 'color', def: '#3C6FB0' },
        { k: 'size', label: '字号', type: 'range', min: 11, max: 30, step: 1, def: 17, unit: ' px' },
        { k: 'radius', label: '圆角', type: 'range', min: 2, max: 999, step: 1, def: 999, unit: ' px' },
        { k: 'align', label: '对齐', type: 'align', def: 'left' }
      ],
      def: function () {
        return { tags: ['标签一', '标签二', '标签三'], bg: '#EEF4FF', fg: '#3C6FB0', size: 17, radius: 999, align: 'left' };
      },
      render: function (c) {
        var arr = Array.isArray(c.tags) ? c.tags : null;
        var items = arr || String(c.text || '').split(/[，,、|｜\s]+/).filter(function (t) { return t.trim(); });
        var sz = numOr(c.size, 17);
        var pad = Math.max(6, Math.round(sz * 0.62));
        return '<div style="display:flex;flex-wrap:wrap;gap:' + Math.round(sz * 0.55) + 'px;justify-content:' +
          (c.align === 'center' ? 'center' : c.align === 'right' ? 'flex-end' : 'flex-start') + '">' +
          items.map(function (t, i) {
            return '<span style="display:inline-block;background:' + (c.bg || '#EEF4FF') + ';color:' + (c.fg || '#3C6FB0') +
              ';font-size:' + sz + 'px;line-height:1;padding:' + pad + 'px ' + Math.round(pad * 1.5) +
              'px;border-radius:' + numOr(c.radius, 999) + 'px">' +
              (arr ? ed('tags.' + i, t) : esc(t)) + '</span>';
          }).join('') + '</div>';
      }
    },
    {
      key: 'free-canvas',
      name: '自由画布',
      group: '样式',
      fields: [
        { k: 'pad', label: '内边距', type: 'range', min: 0, max: 64, step: 2, def: 24, unit: ' px' },
        { k: 'gap', label: '元素间距', type: 'range', min: 0, max: 48, step: 1, def: 14, unit: ' px' },
        { k: 'bg', label: '底色', type: 'color', def: '', clear: true },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 40, step: 2, def: 16, unit: ' px' },
        { k: 'elements', label: '自由元素', type: 'elements', hint: '每个元素都能单独改、删、复制和排序' }
      ],
      def: function () {
        return {
          pad: 24, gap: 14, bg: '', radius: 16,
          elements: [
            { t: 'text', v: '自由画布', size: 44, weight: 800, color: '#1F2329', align: 'left' },
            { t: 'text', v: '这里每个元素都能单独修改、删除、复制和排序。', size: 22, weight: 400, color: '#46505F', align: 'left' },
            { t: 'tag', v: '完全可编辑', size: 17, color: '#3C6FB0', bg: '#EEF4FF', radius: 999, align: 'left' }
          ]
        };
      },
      render: function (c) {
        var st = ['padding:' + numOr(c.pad, 24) + 'px', 'display:flex', 'flex-direction:column',
          'gap:' + numOr(c.gap, 14) + 'px'];
        if (c.bg) st.push('background:' + c.bg);
        if (numOr(c.radius, 0) > 0) st.push('border-radius:' + numOr(c.radius, 0) + 'px');
        var els = c.elements || [];
        var inner = els.length ? els.map(function (e, i) { return freeElHTML(e, i); }).join('') :
          '<div class="ps-fe-empty">画布还是空的，右侧「自由元素」里加一个</div>';
        return '<div class="ps-free-canvas" style="' + st.join(';') + '">' + inner + '</div>';
      }
    },
    {
      key: 'insight-quote',
      name: '金句引言',
      group: '文字',
      fields: [
        { k: 'text', label: '金句正文', type: 'area', hint: '一两句话，回车换行' },
        { k: 'by', label: '出处 / 作者', type: 'text', hint: '可留空' },
        { k: 'mark', label: '引号装饰', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' },
        { k: 'size', label: '字号', type: 'range', min: 18, max: 56, step: 1, def: 32, unit: ' px' },
        { k: 'color', label: '文字色', type: 'color', def: '#1F2329' },
        { k: 'accent', label: '点缀色', type: 'color', def: '#4A90E2' },
        { k: 'bg', label: '底色', type: 'color', def: '#F6F8FB', clear: true, hint: '点「无」则透明' },
        { k: 'align', label: '对齐', type: 'align', def: 'left' },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 32, step: 2, def: 16, unit: ' px' },
        { k: 'pad', label: '内边距', type: 'range', min: 0, max: 56, step: 2, def: 28, unit: ' px' }
      ],
      def: function () {
        return {
          text: '投资不是预测未来，而是为各种可能性做好准备。',
          by: '—— 投教笔记',
          mark: true, size: 32, color: '#1F2329', accent: '#4A90E2',
          bg: '#F6F8FB', align: 'left', radius: 16, pad: 28
        };
      },
      render: function (c) {
        var pad = numOr(c.pad, 28);
        var sz = numOr(c.size, 32);
        var st = [
          'position:relative',
          'padding:' + pad + 'px ' + Math.round(pad * 1.15) + 'px',
          'border-radius:' + numOr(c.radius, 16) + 'px',
          'text-align:' + (c.align || 'left'),
          'color:' + (c.color || '#1F2329')
        ];
        if (c.bg) st.push('background:' + c.bg);
        var html = '<div style="' + st.join(';') + '">';
        if (c.mark !== false) {
          html += '<div style="font-family:Georgia,serif;font-size:' + Math.round(sz * 1.9) +
            'px;line-height:.7;color:' + esc(c.accent || '#4A90E2') + ';opacity:.22">“</div>';
        }
        html += '<div style="font-size:' + sz + 'px;font-weight:700;line-height:1.6;white-space:pre-line">' +
          ed('text', c.text, null, true) + '</div>';
        if (String(c.by == null ? '' : c.by).trim()) {
          html += '<div style="margin-top:10px;font-size:' + Math.max(13, Math.round(sz * 0.44)) +
            'px;line-height:1.6;opacity:.6">' + ed('by', c.by) + '</div>';
        }
        html += '</div>';
        return html;
      }
    },
    {
      key: 'insight-list',
      name: '观点清单',
      group: '文字',
      fields: [
        { k: 'items', label: '观点（可增删）', type: 'lines', cols: ['t', 'd'], heads: ['观点标题', '展开说明'] },
        { k: 'accent', label: '序号色', type: 'color', def: '#E8453C' },
        { k: 'size', label: '标题字号', type: 'range', min: 14, max: 34, step: 1, def: 21, unit: ' px' },
        { k: 'showNo', label: '序号', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' }
      ],
      def: function () {
        return {
          accent: '#E8453C', size: 21, showNo: true,
          items: [
            { t: '分散配置，别把鸡蛋放在一个篮子里', d: '用不同资产、不同行业降低单一风险暴露。' },
            { t: '长期持有，减少频繁交易', d: '频繁进出会放大摩擦成本，也容易错过反弹。' },
            { t: '定投平滑成本，弱化择时压力', d: '分批买入摊薄波动，纪律比预测更重要。' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var sz = numOr(c.size, 21);
        return '<div style="display:flex;flex-direction:column;gap:' + Math.round(sz * 0.8) + 'px">' +
          items.map(function (it, i) {
            var dot = c.showNo === false ? '' :
              '<span style="flex:0 0 auto;width:' + Math.round(sz * 1.5) + 'px;height:' + Math.round(sz * 1.5) +
              'px;border-radius:50%;background:' + esc(c.accent || C.red) + ';color:#fff;font-size:' +
              Math.round(sz * 0.72) + 'px;font-weight:800;display:flex;align-items:center;justify-content:center">' +
              (i + 1) + '</span>';
            return '<div style="display:flex;gap:' + Math.round(sz * 0.6) + 'px;align-items:flex-start">' + dot +
              '<div style="flex:1 1 auto;min-width:0">' +
              '<div style="font-size:' + sz + 'px;font-weight:700;line-height:1.45">' + ed('items.' + i + '.t', it.t) + '</div>' +
              (String(it.d == null ? '' : it.d).trim()
                ? '<div style="margin-top:4px;font-size:' + Math.max(12, Math.round(sz * 0.68)) +
                  'px;line-height:1.65;color:#5B6474">' + ed('items.' + i + '.d', it.d, null, true) + '</div>'
                : '') +
              '</div></div>';
          }).join('') + '</div>';
      }
    },
    {
      key: 'stat-strip',
      name: '指标条带',
      group: '数据',
      fields: [
        { k: 'items', label: '指标（可增删）', type: 'lines', cols: ['v', 'u', 'l'], heads: ['数值', '单位', '标签'] },
        { k: 'color', label: '数值色', type: 'color', def: '#1F2329' },
        { k: 'accent', label: '首项强调色', type: 'color', def: '#E8453C' },
        { k: 'divider', label: '竖分隔线', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' },
        { k: 'bg', label: '底色', type: 'color', def: '#F6F8FB', clear: true },
        { k: 'size', label: '数值字号', type: 'range', min: 24, max: 72, step: 2, def: 42, unit: ' px' }
      ],
      def: function () {
        return {
          color: '#1F2329', accent: '#E8453C', divider: true, bg: '#F6F8FB', size: 42,
          items: [
            { v: '12.6', u: '%', l: '近一年涨幅' },
            { v: '3.2', u: '倍', l: '换手活跃度' },
            { v: '48', u: '只', l: '成分股数量' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var sz = numOr(c.size, 42);
        var st = ['display:flex', 'align-items:stretch', 'border-radius:14px',
          'padding:' + Math.round(sz * 0.5) + 'px 8px'];
        if (c.bg) st.push('background:' + c.bg);
        return '<div style="' + st.join(';') + '">' +
          items.map(function (it, i) {
            return (i > 0 && c.divider !== false
              ? '<span style="flex:0 0 auto;width:1px;background:#E4E8EF;margin:' + Math.round(sz * 0.18) + 'px 0"></span>'
              : '') +
              '<div style="flex:1 1 0;min-width:0;text-align:center;padding:0 6px">' +
              '<div style="font-size:' + sz + 'px;font-weight:800;line-height:1.1;white-space:nowrap;color:' +
              esc(i === 0 ? (c.accent || '#E8453C') : (c.color || '#1F2329')) + '">' + ed('items.' + i + '.v', it.v) +
              (String(it.u == null ? '' : it.u).trim()
                ? '<span style="font-size:' + Math.round(sz * 0.36) + 'px;font-weight:700;margin-left:2px">' +
                  ed('items.' + i + '.u', it.u) + '</span>'
                : '') + '</div>' +
              '<div style="margin-top:6px;font-size:' + Math.max(12, Math.round(sz * 0.32)) +
              'px;line-height:1.4;color:#6B7484">' + ed('items.' + i + '.l', it.l) + '</div>' +
              '</div>';
          }).join('') + '</div>';
      }
    },
    {
      key: 'metric-hero',
      name: '核心数据',
      group: '数据',
      fields: [
        { k: 'label', label: '指标名称', type: 'text' },
        { k: 'value', label: '数值', type: 'text', hint: '只写数字本体' },
        { k: 'unit', label: '单位', type: 'text', hint: '如 % / 亿 / 倍，可留空' },
        { k: 'delta', label: '变动', type: 'text', hint: '如 +12.6%，可留空' },
        { k: 'note', label: '说明', type: 'area', hint: '清空即不显示' },
        { k: 'bar', label: '进度条', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' },
        { k: 'n', label: '进度', type: 'range', min: 0, max: 100, step: 1, def: 68, unit: ' %' },
        { k: 'color', label: '数值色', type: 'color', def: '#E8453C' },
        { k: 'size', label: '数值字号', type: 'range', min: 48, max: 140, step: 2, def: 92, unit: ' px' }
      ],
      def: function () {
        return {
          label: '近一年涨幅', value: '12.6', unit: '%', delta: '+3.2pct',
          note: '数据说明写在下面一行小字里。', bar: true, n: 68, color: '#E8453C', size: 92
        };
      },
      render: function (c) {
        var sz = numOr(c.size, 92);
        var color = c.color || '#E8453C';
        var html = '<div>';
        if (String(c.label == null ? '' : c.label).trim()) {
          html += '<div style="font-size:18px;font-weight:700;letter-spacing:1px;color:#6B7484">' + ed('label', c.label) + '</div>';
        }
        html += '<div style="display:flex;align-items:baseline;gap:8px;margin-top:6px;flex-wrap:wrap">' +
          '<span style="font-size:' + sz + 'px;font-weight:800;line-height:1;color:' + esc(color) + '">' + ed('value', c.value) + '</span>' +
          (String(c.unit == null ? '' : c.unit).trim()
            ? '<span style="font-size:' + Math.max(20, Math.round(sz * 0.32)) + 'px;font-weight:700;color:' + esc(color) + '">' + ed('unit', c.unit) + '</span>'
            : '') +
          (String(c.delta == null ? '' : c.delta).trim()
            ? '<span style="margin-left:6px;padding:4px 10px;border-radius:999px;background:#FDECEA;color:#C8342B;font-size:' +
              Math.max(13, Math.round(sz * 0.18)) + 'px;font-weight:700">' + ed('delta', c.delta) + '</span>'
            : '') +
          '</div>';
        if (c.bar !== false) {
          var n = Math.max(0, Math.min(100, numOr(c.n, 68)));
          html += '<div style="margin-top:14px;height:10px;border-radius:999px;background:#F1F4F8;overflow:hidden">' +
            '<i style="display:block;height:100%;width:' + n + '%;border-radius:999px;background:' + esc(color) + '"></i></div>';
        }
        if (String(c.note == null ? '' : c.note).trim()) {
          html += '<div style="margin-top:10px;font-size:15px;line-height:1.7;color:#6B7484;white-space:pre-line">' +
            ed('note', c.note, null, true) + '</div>';
        }
        html += '</div>';
        return html;
      }
    },
    {
      key: 'cmp-two',
      name: '左右对比',
      group: '数据',
      fields: [
        { k: 'leftTitle', label: '左标题', type: 'text' },
        { k: 'left', label: '左边内容', type: 'area', hint: '回车换行' },
        { k: 'rightTitle', label: '右标题', type: 'text' },
        { k: 'right', label: '右边内容', type: 'area', hint: '回车换行' },
        { k: 'leftColor', label: '左主色', type: 'color', def: '#4A90E2' },
        { k: 'rightColor', label: '右主色', type: 'color', def: '#E8453C' },
        { k: 'vs', label: '中间标记', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' }
      ],
      def: function () {
        return {
          leftTitle: '指数本身', left: '被动跟踪指数\n费率更低\n完全承担市场波动',
          rightTitle: '指数增强', right: '在跟踪误差内做增强\n力争跑赢基准\n承担主动管理风险',
          leftColor: '#4A90E2', rightColor: '#E8453C', vs: true
        };
      },
      render: function (c) {
        var side = function (title, text, color, key) {
          return '<div style="flex:1 1 0;min-width:0;border-radius:14px;padding:18px;background:' +
            esc(color) + '14;border-top:4px solid ' + esc(color) + '">' +
            '<div style="font-size:19px;font-weight:800;color:' + esc(color) + '">' + ed(key + 'Title', title) + '</div>' +
            '<div style="margin-top:10px;font-size:15px;line-height:1.7;color:#3C4653;white-space:pre-line">' +
            ed(key, text, null, true) + '</div></div>';
        };
        var vs = c.vs === false ? '' :
          '<div style="flex:0 0 auto;display:flex;align-items:center;padding:0 8px">' +
          '<span style="width:40px;height:40px;border-radius:50%;background:#1F2329;color:#fff;font-size:13px;font-weight:800;display:flex;align-items:center;justify-content:center">VS</span></div>';
        return '<div style="display:flex;align-items:stretch">' +
          side(c.leftTitle, c.left, c.leftColor || '#4A90E2', 'left') + vs +
          side(c.rightTitle, c.right, c.rightColor || '#E8453C', 'right') + '</div>';
      }
    },
    {
      key: 'steps-flow',
      name: '流程步骤',
      group: '排版',
      fields: [
        { k: 'items', label: '步骤（可增删）', type: 'lines', cols: ['t', 'd'], heads: ['步骤名', '说明'] },
        { k: 'accent', label: '节点色', type: 'color', def: '#4A90E2' },
        { k: 'size', label: '标题字号', type: 'range', min: 14, max: 30, step: 1, def: 19, unit: ' px' }
      ],
      def: function () {
        return {
          accent: '#4A90E2', size: 19,
          items: [
            { t: '认识风险', d: '先想清楚能承受多大波动' },
            { t: '设定目标', d: '收益预期与期限写下来' },
            { t: '分批布局', d: '用定投摊薄买入成本' },
            { t: '长期复盘', d: '按计划调整，不追涨杀跌' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var sz = numOr(c.size, 19);
        var dotW = Math.round(sz * 2);
        return '<div style="display:flex;align-items:flex-start">' +
          items.map(function (it, i) {
            var last = i === items.length - 1;
            return '<div style="flex:1 1 0;min-width:0;position:relative;padding-right:' + (last ? 0 : 12) + 'px">' +
              (last ? '' : '<span style="position:absolute;top:' + Math.round(dotW / 2 - 1) + 'px;left:' + dotW +
                'px;right:0;height:2px;background:#E4E8EF"></span>') +
              '<div style="position:relative;z-index:1;width:' + dotW + 'px;height:' + dotW +
              'px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:' +
              esc(c.accent || '#4A90E2') + ';color:#fff;font-size:' + Math.round(sz * 0.82) + 'px;font-weight:800">' +
              (i + 1) + '</div>' +
              '<div style="margin-top:10px;font-size:' + sz + 'px;font-weight:800;line-height:1.4">' +
              ed('items.' + i + '.t', it.t) + '</div>' +
              (String(it.d == null ? '' : it.d).trim()
                ? '<div style="margin-top:4px;font-size:' + Math.max(12, Math.round(sz * 0.74)) +
                  'px;line-height:1.6;color:#5B6474">' + ed('items.' + i + '.d', it.d, null, true) + '</div>'
                : '') +
              '</div>';
          }).join('') + '</div>';
      }
    },
    {
      key: 'timeline-v',
      name: '时间线',
      group: '排版',
      fields: [
        { k: 'items', label: '节点（可增删）', type: 'lines', cols: ['date', 't', 'd'], heads: ['时间', '标题', '说明'] },
        { k: 'accent', label: '节点色', type: 'color', def: '#4A90E2' },
        { k: 'size', label: '标题字号', type: 'range', min: 14, max: 30, step: 1, def: 19, unit: ' px' }
      ],
      def: function () {
        return {
          accent: '#4A90E2', size: 19,
          items: [
            { date: '2024 Q1', t: '政策边际转暖', d: '流动性预期改善，市场情绪修复。' },
            { date: '2024 Q3', t: '盈利底部确认', d: '上市公司业绩增速止跌回升。' },
            { date: '2025 Q1', t: '估值中枢上移', d: '风险偏好回升带动估值修复。' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var sz = numOr(c.size, 19);
        return '<div>' + items.map(function (it, i) {
          var last = i === items.length - 1;
          return '<div style="display:flex;gap:14px;position:relative">' +
            '<div style="flex:0 0 96px;text-align:right;padding-top:2px;font-size:' + Math.max(13, Math.round(sz * 0.78)) +
            'px;font-weight:700;color:' + esc(c.accent || '#4A90E2') + '">' + ed('items.' + i + '.date', it.date) + '</div>' +
            '<div style="position:relative;flex:0 0 18px">' +
            (last ? '' : '<span style="position:absolute;left:50%;top:14px;bottom:-6px;width:2px;transform:translateX(-50%);background:#E4E8EF"></span>') +
            '<span style="position:absolute;left:50%;top:5px;width:11px;height:11px;border-radius:50%;transform:translateX(-50%);background:' +
            esc(c.accent || '#4A90E2') + '"></span>' +
            '</div>' +
            '<div style="flex:1 1 auto;min-width:0;padding-bottom:' + (last ? 0 : 20) + 'px">' +
            '<div style="font-size:' + sz + 'px;font-weight:800;line-height:1.45">' + ed('items.' + i + '.t', it.t) + '</div>' +
            (String(it.d == null ? '' : it.d).trim()
              ? '<div style="margin-top:4px;font-size:' + Math.max(12, Math.round(sz * 0.74)) +
                'px;line-height:1.65;color:#5B6474">' + ed('items.' + i + '.d', it.d, null, true) + '</div>'
              : '') +
            '</div></div>';
        }).join('') + '</div>';
      }
    },
    {
      key: 'bullet-list',
      name: '要点列表',
      group: '文字',
      fields: [
        { k: 'items', label: '要点（可增删）', type: 'tags', hint: '每条要点都能单独改、删、复制和上下移动' },
        { k: 'marker', label: '标记', type: 'select', def: 'dot', options: [{ v: 'dot', label: '圆点' }, { v: 'check', label: '对勾' }, { v: 'num', label: '序号' }] },
        { k: 'accent', label: '标记色', type: 'color', def: '#E8453C' },
        { k: 'size', label: '字号', type: 'range', min: 13, max: 30, step: 1, def: 19, unit: ' px' }
      ],
      def: function () {
        return {
          marker: 'dot', accent: '#E8453C', size: 19,
          items: ['先看风险，再看收益', '用闲钱投资，不加杠杆', '分散配置，长期持有', '定期复盘，按计划执行']
        };
      },
      render: function (c) {
        var items = Array.isArray(c.items) ? c.items : [];
        var sz = numOr(c.size, 19);
        var accent = c.accent || '#E8453C';
        var m = c.marker || 'dot';
        return '<div style="display:flex;flex-direction:column;gap:' + Math.round(sz * 0.55) + 'px">' +
          items.map(function (t, i) {
            var mark;
            if (m === 'num') {
              mark = '<span style="flex:0 0 auto;width:' + Math.round(sz * 1.2) + 'px;height:' + Math.round(sz * 1.2) +
                'px;border-radius:50%;background:' + esc(accent) + ';color:#fff;font-size:' + Math.round(sz * 0.66) +
                'px;font-weight:800;display:flex;align-items:center;justify-content:center">' + (i + 1) + '</span>';
            } else if (m === 'check') {
              mark = '<span style="flex:0 0 auto;color:' + esc(accent) + ';font-size:' + Math.round(sz * 1.05) +
                'px;font-weight:800;line-height:1.5">✓</span>';
            } else {
              mark = '<span style="flex:0 0 auto;width:' + Math.round(sz * 0.42) + 'px;height:' + Math.round(sz * 0.42) +
                'px;border-radius:50%;margin-top:' + Math.round(sz * 0.42) + 'px;background:' + esc(accent) + '"></span>';
            }
            return '<div style="display:flex;gap:' + Math.round(sz * 0.5) +
              'px;align-items:flex-start;font-size:' + sz + 'px;line-height:1.65;color:#2C333D">' + mark +
              '<span style="flex:1 1 auto;min-width:0">' + ed('items.' + i, t) + '</span></div>';
          }).join('') + '</div>';
      }
    },
    {
      key: 'card-grid',
      name: '图文卡片',
      group: '媒体',
      fields: [
        { k: 'items', label: '卡片（可增删）', type: 'lines', cols: ['t', 'd', 'src'], heads: ['标题', '说明', '图片地址'] },
        { k: 'cols', label: '列数', type: 'select', def: '2', options: [{ v: '2', label: '两列' }, { v: '3', label: '三列' }] },
        { k: 'radius', label: '圆角', type: 'range', min: 0, max: 28, step: 2, def: 14, unit: ' px' },
        { k: 'gap', label: '卡片间距', type: 'range', min: 6, max: 40, step: 2, def: 16, unit: ' px' }
      ],
      def: function () {
        return {
          cols: '2', radius: 14, gap: 16,
          items: [
            { t: '低门槛', d: '几十元也能开始，适合新手。', src: '' },
            { t: '透明费用', d: '管理费、托管费一目了然。', src: '' },
            { t: '分散持有', d: '一只基金打包一篮子资产。', src: '' },
            { t: '专业管理', d: '由基金经理按合同运作。', src: '' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var cols = numOr(c.cols, 2) >= 3 ? 3 : 2;
        var imgH = cols === 3 ? 110 : 150;
        return '<div style="display:grid;grid-template-columns:repeat(' + cols + ',minmax(0,1fr));gap:' +
          numOr(c.gap, 16) + 'px">' + items.map(function (it, i) {
            return '<div style="border:1px solid #E4E8EF;border-radius:' + numOr(c.radius, 14) +
              'px;overflow:hidden;background:#fff">' +
              (String(it.src == null ? '' : it.src).trim()
                ? '<img src="' + esc(it.src) + '" alt="' + esc(it.t || '') + '" style="display:block;width:100%;height:' +
                  imgH + 'px;object-fit:cover">'
                : '') +
              '<div style="padding:14px">' +
              '<div style="font-size:18px;font-weight:800;line-height:1.4">' + ed('items.' + i + '.t', it.t) + '</div>' +
              (String(it.d == null ? '' : it.d).trim()
                ? '<div style="margin-top:6px;font-size:14px;line-height:1.6;color:#5B6474">' +
                  ed('items.' + i + '.d', it.d, null, true) + '</div>'
                : '') +
              '</div></div>';
          }).join('') + '</div>';
      }
    },
    {
      key: 'rank-list',
      name: '排行列表',
      group: '数据',
      fields: [
        { k: 'items', label: '排行（可增删）', type: 'lines', cols: ['name', 'v', 'n'], heads: ['名称', '数值', '条形长度 0-100'] },
        { k: 'accent', label: '前三强调色', type: 'color', def: '#E8453C' },
        { k: 'showBar', label: '条形', type: 'switch', def: true, onLabel: '显示', offLabel: '隐藏' }
      ],
      def: function () {
        return {
          accent: '#E8453C', showBar: true,
          items: [
            { name: '电子', v: '18.2%', n: 92 },
            { name: '医药生物', v: '12.6%', n: 76 },
            { name: '电力设备', v: '9.8%', n: 62 },
            { name: '机械设备', v: '7.4%', n: 48 },
            { name: '基础化工', v: '5.1%', n: 34 }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var accent = c.accent || '#E8453C';
        return '<div style="display:flex;flex-direction:column;gap:14px">' + items.map(function (it, i) {
          var top3 = i < 3;
          var n = Math.max(0, Math.min(100, numOr(it.n, 100 - i * 12)));
          return '<div>' +
            '<div style="display:flex;align-items:center;gap:10px">' +
            '<span style="flex:0 0 auto;width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;background:' +
            esc(top3 ? accent : '#F1F4F8') + ';color:' + (top3 ? '#fff' : '#6B7484') + '">' + (i + 1) + '</span>' +
            '<span style="flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:17px;font-weight:700;color:#1F2329">' +
            ed('items.' + i + '.name', it.name) + '</span>' +
            '<span style="flex:0 0 auto;font-size:17px;font-weight:800;color:' + esc(accent) + '">' +
            ed('items.' + i + '.v', it.v) + '</span></div>' +
            (c.showBar === false ? '' :
              '<div style="margin:8px 0 0 36px;height:8px;border-radius:999px;background:#F1F4F8;overflow:hidden">' +
              '<i style="display:block;height:100%;width:' + n + '%;border-radius:999px;background:' +
              esc(top3 ? accent : '#9DB7D9') + '"></i></div>') +
            '</div>';
        }).join('') + '</div>';
      }
    },
    {
      key: 'compare-arrow-bars',
      name: '双向对比条',
      group: '图表',
      fields: [
        { k: 'tagL', label: '左侧标签', type: 'text', hint: '如 波动小' },
        { k: 'tagR', label: '右侧标签', type: 'text', hint: '如 盈利强' },
        { k: 'legL', label: '左侧图例', type: 'text' },
        { k: 'legR', label: '右侧图例', type: 'text' },
        { k: 'colL', label: '左侧配色', type: 'color', def: '#4A90E2' },
        { k: 'colR', label: '右侧配色', type: 'color', def: '#E8453C' },
        { k: 'items', label: '对比行（可增删）', type: 'lines', cols: ['name', 'lv', 'rv', 'ln', 'rn'], heads: ['名称', '左侧数值', '右侧数值', '左条 0-100', '右条 0-100'] }
      ],
      def: function () {
        return {
          tagL: '波动小 👑', tagR: '盈利强', legL: '年化波动率', legR: '年化收益率',
          colL: '#4A90E2', colR: '#E8453C',
          items: [
            { name: '中证红利', lv: '16.13%', rv: '3.66%', ln: 74, rn: 88 },
            { name: '沪深300', lv: '18.09%', rv: '-3.43%', ln: 83, rn: 18 },
            { name: '中证500', lv: '21.75%', rv: '1.95%', ln: 100, rn: 52 }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var colL = c.colL || '#4A90E2';
        var colR = c.colR || '#E8453C';
        var dk = '#2FA37C';
        var head = '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:22px">' +
          '<span style="padding:6px 16px;border-radius:999px;font-size:15px;font-weight:800;color:' + esc(colL) +
          ';background:' + esc(mix(colL, '#FFFFFF', 0.86)) + '">' + ed('tagL', c.tagL) + '</span>' +
          '<span style="padding:6px 16px;border-radius:999px;font-size:15px;font-weight:800;color:' + esc(colR) +
          ';background:' + esc(mix(colR, '#FFFFFF', 0.88)) + '">' + ed('tagR', c.tagR) + '</span></div>';
        var rows = items.map(function (it, i) {
          var ln = Math.max(0, Math.min(100, numOr(it.ln, 60)));
          var rn = Math.max(0, Math.min(100, numOr(it.rn, 40)));
          var rc = /^-/.test(String(it.rv == null ? '' : it.rv).trim()) ? dk : colR;
          return '<div style="display:flex;align-items:center;gap:10px;margin-bottom:18px">' +
            '<div style="flex:1 1 0;min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:8px">' +
            '<span style="flex:0 0 auto;font-size:16px;font-weight:800;color:' + esc(colL) + ';white-space:nowrap">' +
            ed('items.' + i + '.lv', it.lv) + '</span>' +
            '<span style="flex:0 1 auto;width:' + ln + '%;height:20px;border-radius:999px 3px 3px 999px;background:linear-gradient(90deg,' +
            esc(mix(colL, '#FFFFFF', 0.55)) + ',' + esc(colL) + ')"></span></div>' +
            '<div style="flex:0 0 116px;text-align:center;font-size:16px;font-weight:800;color:#1F2329;white-space:nowrap">' +
            ed('items.' + i + '.name', it.name) + '</div>' +
            '<div style="flex:1 1 0;min-width:0;display:flex;align-items:center;gap:8px">' +
            '<span style="flex:0 1 auto;width:' + rn + '%;height:20px;border-radius:3px 999px 999px 3px;background:linear-gradient(90deg,' +
            esc(rc) + ',' + esc(mix(rc, '#FFFFFF', 0.55)) + ')"></span>' +
            '<span style="flex:0 0 auto;font-size:16px;font-weight:800;color:' + esc(rc) + ';white-space:nowrap">' +
            ed('items.' + i + '.rv', it.rv) + '</span></div></div>';
        }).join('');
        var foot = '<div style="display:flex;justify-content:space-between;padding-top:4px">' +
          '<span style="font-size:14px;font-weight:700;color:' + esc(colL) + '">' + ed('legL', c.legL) + '</span>' +
          '<span style="font-size:14px;font-weight:700;color:' + esc(colR) + '">' + ed('legR', c.legR) + '</span></div>';
        return '<div style="width:100%">' + head + rows + foot + '</div>';
      }
    },
    {
      key: 'bar3d-annotate',
      name: '3D 立体柱',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'color', label: '柱体主色', type: 'color', def: '#3B7DD8' },
        { k: 'accent', label: '箭头色', type: 'color', def: '#F08C2E' },
        { k: 'h', label: '图高', type: 'range', min: 220, max: 560, step: 10, def: 340, unit: ' px' },
        { k: 'items', label: '柱子（可增删）', type: 'lines', cols: ['name', 'v', 'n', 'delta'], heads: ['分类', '柱顶标注', '柱高 0-100', '涨幅标注'] }
      ],
      def: function () {
        return {
          title: '长线资金持有A股流通市值变化', unit: '万亿元',
          color: '#3B7DD8', accent: '#F08C2E', h: 340,
          items: [
            { name: '2024年末', v: '约16.9万亿元', n: 58, delta: '' },
            { name: '2025年末', v: '约23万亿元', n: 79, delta: '+36%' },
            { name: '2026年半年度', v: '约25.9万亿元', n: 89, delta: '+12.5%' }
          ]
        };
      },
      render: function (c) {
        var h = numOr(c.h, 340);
        var base = c.color || '#3B7DD8';
        var accent = c.accent || '#F08C2E';
        var items = c.items || [];
        var grid = 'repeating-linear-gradient(to top,' + esc(mix(base, '#FFFFFF', 0.9)) + ' 0px,' +
          esc(mix(base, '#FFFFFF', 0.9)) + ' 1px,transparent 1px,transparent 25%)';
        var bars = items.map(function (it, i) {
          var n = Math.max(4, Math.min(100, numOr(it.n, 60)));
          var arr = (i < items.length - 1 && String(it.delta == null ? '' : it.delta).trim())
            ? '<span style="position:absolute;right:-42%;top:14%;z-index:3;white-space:nowrap;font-size:14px;font-weight:800;color:' +
              esc(accent) + '">&#8599; ' + ed('items.' + i + '.delta', it.delta) + '</span>' : '';
          return '<div style="flex:1 1 0;min-width:0;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;position:relative">' +
            '<div style="font-size:14px;font-weight:800;color:' + esc(mix(base, '#000000', 0.12)) + ';margin-bottom:8px;white-space:nowrap">' +
            ed('items.' + i + '.v', it.v) + '</div>' +
            '<div style="position:relative;width:60%;height:' + n + '%">' +
            '<i style="position:absolute;left:0;top:0;right:0;bottom:0;border-radius:8px 8px 2px 2px;background:linear-gradient(180deg,' +
            esc(mix(base, '#FFFFFF', 0.5)) + ',' + esc(base) + ' 58%,' + esc(mix(base, '#000000', 0.22)) + ')"></i>' +
            '<i style="position:absolute;left:0;right:0;top:-7px;height:14px;border-radius:50%;background:linear-gradient(180deg,' +
            esc(mix(base, '#FFFFFF', 0.74)) + ',' + esc(mix(base, '#FFFFFF', 0.34)) + ')"></i>' + arr +
            '</div></div>';
        }).join('');
        var axis = items.map(function (it, i) {
          return '<div style="flex:1 1 0;min-width:0;text-align:center;font-size:13px;font-weight:700;color:#6B7484;line-height:1.35;padding-top:10px">' +
            ed('items.' + i + '.name', it.name) + '</div>';
        }).join('');
        var head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:8px">' +
          '<div style="font-size:20px;font-weight:800;color:#1F2329">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:13px;font-weight:700;color:#8A93A3">' + ed('unit', c.unit) + '</div></div>';
        return '<div style="width:100%">' + head +
          '<div style="display:flex;align-items:flex-end;gap:22px;height:' + h + 'px;padding:20px 10px 0;background-image:' + grid + '">' +
          bars + '</div><div style="display:flex;gap:22px;padding:0 10px">' + axis + '</div></div>';
      }
    },
    {
      key: 'bar-round-arrow',
      name: '圆头柱 + 大箭头',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'color', label: '柱子主色', type: 'color', def: '#4A90E2' },
        { k: 'accent', label: '高亮色', type: 'color', def: '#F08C2E' },
        { k: 'arrowText', label: '箭头上文字', type: 'text' },
        { k: 'h', label: '图高', type: 'range', min: 220, max: 560, step: 10, def: 320, unit: ' px' },
        { k: 'items', label: '柱子（可增删）', type: 'lines', cols: ['name', 'v', 'n'], heads: ['分类', '柱顶数值', '柱高 0-100'] }
      ],
      def: function () {
        return {
          title: 'A股上市公司近6年现金分红总额', unit: '单位：万亿元',
          color: '#4A90E2', accent: '#F08C2E', arrowText: '年年创新高', h: 320,
          items: [
            { name: '2020', v: '1.52', n: 52 },
            { name: '2021', v: '1.82', n: 62 },
            { name: '2022', v: '2.19', n: 74 },
            { name: '2023', v: '2.23', n: 76 },
            { name: '2024', v: '2.34', n: 80 },
            { name: '2025', v: '2.61', n: 90 }
          ]
        };
      },
      render: function (c) {
        var h = numOr(c.h, 320);
        var base = c.color || '#4A90E2';
        var accent = c.accent || '#F08C2E';
        var items = c.items || [];
        var last = items.length - 1;
        var bars = items.map(function (it, i) {
          var n = Math.max(4, Math.min(100, numOr(it.n, 60)));
          var hot = i === last && last > 0;
          var col = hot ? accent : base;
          return '<div style="flex:1 1 0;min-width:0;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;position:relative">' +
            '<div style="margin-bottom:8px;padding:2px 12px;border-radius:999px;font-size:14px;font-weight:800;white-space:nowrap;' +
            (hot ? 'background:' + esc(accent) + ';color:#FFFFFF'
                 : 'background:#FFFFFF;color:' + esc(mix(base, '#000000', 0.12)) + ';border:2px solid ' + esc(mix(base, '#FFFFFF', 0.55))) +
            '">' + ed('items.' + i + '.v', it.v) + '</div>' +
            '<div style="width:46%;height:' + n + '%;border-radius:999px 999px 0 0;background:linear-gradient(180deg,' +
            esc(mix(col, '#FFFFFF', 0.42)) + ',' + esc(col) + ' 70%,' + esc(mix(col, '#000000', 0.12)) + ')"></div></div>';
        }).join('');
        var axis = items.map(function (it, i) {
          var hot = i === last && last > 0;
          return '<div style="flex:1 1 0;min-width:0;text-align:center;font-size:14px;font-weight:800;padding-top:10px;color:' +
            esc(hot ? accent : '#6B7484') + '">' + ed('items.' + i + '.name', it.name) + '</div>';
        }).join('');
        var head = '<div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">' +
          '<div style="flex:1 1 auto;border-radius:12px;padding:10px 16px;text-align:center;color:#FFFFFF;font-size:19px;font-weight:800;letter-spacing:1px;background:linear-gradient(90deg,' +
          esc(mix(accent, '#FFFFFF', 0.3)) + ',' + esc(accent) + ')">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:13px;font-weight:700;color:#8A93A3">' + ed('unit', c.unit) + '</div></div>';
        var svg = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:1">' +
          '<path d="M4 98 C 26 72, 48 40, 90 16" fill="none" stroke="' + esc(accent) + '" stroke-width="1.4" stroke-linecap="round" opacity="0.75"></path>' +
          '<path d="M90 16 L 79 17 L 85 26 Z" fill="' + esc(accent) + '"></path></svg>';
        var at = String(c.arrowText == null ? '' : c.arrowText).trim()
          ? '<span style="position:absolute;left:54%;top:20%;z-index:2;transform:rotate(-15deg);font-size:18px;font-weight:800;letter-spacing:2px;color:' +
            esc(accent) + ';white-space:nowrap">' + ed('arrowText', c.arrowText) + '</span>' : '';
        return '<div style="width:100%">' + head +
          '<div style="position:relative">' + svg + at +
          '<div style="display:flex;align-items:flex-end;gap:14px;height:' + h + 'px;padding:28px 10px 0">' + bars + '</div></div>' +
          '<div style="display:flex;gap:14px;padding:0 10px">' + axis + '</div></div>';
      }
    },
    {
      key: 'stat-tabs-axis',
      name: '标签卡组 + 进展轴',
      group: '数据',
      fields: [
        { k: 'color', label: '主色', type: 'color', def: '#3B7DD8' },
        { k: 'accent', label: '数值色', type: 'color', def: '#E8453C' },
        { k: 'top', label: '顶部卡（可增删）', type: 'lines', cols: ['v', 'l'], heads: ['数值', '说明（可换行）'] },
        { k: 'mid', label: '中轴标题', type: 'text' },
        { k: 'bottom', label: '底部卡（可增删）', type: 'lines', cols: ['t', 'd'], heads: ['名称', '区间'] }
      ],
      def: function () {
        return {
          color: '#3B7DD8', accent: '#E8453C',
          top: [
            { v: '578家', l: '上市科技\n企业' },
            { v: '96.3%', l: '市值\n覆盖' },
            { v: '98.4%', l: '营业收入\n覆盖' },
            { v: '50.3%', l: '专精\n特新' }
          ],
          mid: '🍃 覆盖全生命周期科技企业',
          bottom: [
            { t: '科技龙头', d: '>1000亿' },
            { t: '行业先锋', d: '500-1000亿' },
            { t: '成长新锐', d: '100-500亿' },
            { t: '初创新星', d: '<100亿' }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#3B7DD8';
        var accent = c.accent || '#E8453C';
        var top = c.top || [];
        var bottom = c.bottom || [];
        var topHTML = top.map(function (it, i) {
          return '<div style="flex:1 1 0;min-width:0;position:relative;margin-top:14px;border-radius:12px;padding:22px 8px 14px;text-align:center;background:linear-gradient(180deg,' +
            esc(base) + ',' + esc(mix(base, '#000000', 0.26)) + ')">' +
            '<div style="position:absolute;top:-14px;left:50%;transform:translateX(-50%);padding:2px 10px;border-radius:8px;background:#FFFFFF;font-size:16px;font-weight:800;color:' +
            esc(accent) + ';white-space:nowrap;box-shadow:0 2px 8px rgba(31,35,41,.12)">' + ed('top.' + i + '.v', it.v) + '</div>' +
            '<div style="font-size:13px;font-weight:700;line-height:1.45;color:rgba(255,255,255,.94);white-space:pre-wrap">' +
            ed('top.' + i + '.l', it.l) + '</div></div>';
        }).join('');
        var n = top.length || 1;
        var dots = top.map(function (it, i) {
          return '<i style="position:absolute;top:50%;left:' + ((i + 0.5) / n * 100).toFixed(2) +
            '%;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:' + esc(base) +
            ';box-shadow:0 0 0 3px rgba(255,255,255,.92)"></i>';
        }).join('');
        var axis = '<div style="display:flex;align-items:center;margin:24px 0 16px">' +
          '<div style="position:relative;flex:1 1 auto;height:22px;border-radius:11px 0 0 11px;background:linear-gradient(90deg,' +
          esc(mix(base, '#FFFFFF', 0.86)) + ',' + esc(mix(base, '#FFFFFF', 0.62)) + ')">' + dots + '</div>' +
          '<div style="flex:0 0 auto;width:0;height:0;border-top:11px solid transparent;border-bottom:11px solid transparent;border-left:22px solid ' +
          esc(mix(base, '#FFFFFF', 0.62)) + '"></div></div>';
        var midHTML = String(c.mid == null ? '' : c.mid).trim()
          ? '<div style="text-align:center;font-size:16px;font-weight:800;color:' + esc(base) + ';margin-top:24px">' + ed('mid', c.mid) + '</div>'
          : '';
        var botHTML = bottom.map(function (it, i) {
          return '<div style="flex:1 1 0;min-width:0;border-radius:12px;padding:14px 8px;text-align:center;background:' +
            esc(mix(base, '#FFFFFF', 0.9)) + '">' +
            '<div style="font-size:15px;font-weight:800;color:' + esc(base) + ';white-space:nowrap">' + ed('bottom.' + i + '.t', it.t) + '</div>' +
            '<div style="font-size:13px;font-weight:700;color:#5C6B7F;margin-top:5px;white-space:nowrap">' + ed('bottom.' + i + '.d', it.d) + '</div></div>';
        }).join('');
        return '<div style="width:100%">' +
          '<div style="display:flex;gap:12px">' + topHTML + '</div>' + midHTML + axis +
          '<div style="display:flex;gap:12px">' + botHTML + '</div></div>';
      }
    },
    {
      key: 'ring-progress',
      name: '环形进度组',
      group: '数据',
      fields: [
        { k: 'size', label: '环直径', type: 'range', min: 70, max: 170, step: 2, def: 108, unit: ' px' },
        { k: 'thick', label: '环粗', type: 'range', min: 6, max: 26, step: 1, def: 12, unit: ' px' },
        { k: 'track', label: '底环色', type: 'color', def: '#EEF2F7' },
        { k: 'items', label: '环（可增删）', type: 'lines', cols: ['l', 'v', 'p', 'c'], heads: ['标签', '中心数值', '进度 0-100', '颜色'] }
      ],
      def: function () {
        return {
          size: 108, thick: 12, track: '#EEF2F7',
          items: [
            { l: '专精特新', v: '72%', p: 72, c: '#4A90E2' },
            { l: '高新技术', v: '58%', p: 58, c: '#2FA37C' },
            { l: '市值覆盖', v: '46%', p: 46, c: '#E8453C' }
          ]
        };
      },
      render: function (c) {
        var size = numOr(c.size, 108);
        var thick = numOr(c.thick, 12);
        var track = c.track || '#EEF2F7';
        var items = c.items || [];
        var html = items.map(function (it, i) {
          var p = Math.max(0, Math.min(100, numOr(it.p, 60)));
          var col = it.c || SERIES_COLORS[i % SERIES_COLORS.length];
          return '<div style="display:flex;flex-direction:column;align-items:center;gap:12px">' +
            '<div style="position:relative;width:' + size + 'px;height:' + size + 'px;border-radius:50%;background:conic-gradient(' +
            esc(col) + ' 0 ' + p + '%,' + esc(track) + ' ' + p + '% 100%)">' +
            '<div style="position:absolute;inset:' + thick + 'px;border-radius:50%;background:#FFFFFF;display:flex;align-items:center;justify-content:center">' +
            '<span style="font-size:' + Math.round(size * 0.2) + 'px;font-weight:800;color:' + esc(col) + '">' +
            ed('items.' + i + '.v', it.v) + '</span></div></div>' +
            '<div style="font-size:14px;font-weight:700;color:#46505F;text-align:center">' + ed('items.' + i + '.l', it.l) + '</div></div>';
        }).join('');
        return '<div style="display:flex;justify-content:space-around;align-items:flex-start;flex-wrap:wrap;gap:16px">' + html + '</div>';
      }
    },
    {
      key: 'gauge-arc',
      name: '半环仪表',
      group: '数据',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'v', label: '中心数值', type: 'text' },
        { k: 'l', label: '中心说明', type: 'text' },
        { k: 'p', label: '进度 0-100', type: 'range', min: 0, max: 100, step: 1, def: 68 },
        { k: 'color', label: '进度色', type: 'color', def: '#4A90E2' },
        { k: 'track', label: '底弧色', type: 'color', def: '#E8EEF6' },
        { k: 'w', label: '宽度', type: 'range', min: 180, max: 460, step: 10, def: 260, unit: ' px' }
      ],
      def: function () {
        return { title: '', v: '68%', l: '达成度', p: 68, color: '#4A90E2', track: '#E8EEF6', w: 260 };
      },
      render: function (c) {
        var w = numOr(c.w, 260);
        var p = Math.max(0, Math.min(100, numOr(c.p, 68)));
        var col = c.color || '#4A90E2';
        var track = c.track || '#E8EEF6';
        var inner = Math.round(w * 0.72);
        return '<div style="display:flex;flex-direction:column;align-items:center">' +
          (String(c.title == null ? '' : c.title).trim()
            ? '<div style="font-size:16px;font-weight:800;color:#1F2329;margin-bottom:10px">' + ed('title', c.title) + '</div>' : '') +
          '<div style="position:relative;width:' + w + 'px;height:' + Math.round(w / 2) + 'px;overflow:hidden">' +
          '<div style="position:absolute;left:0;top:0;width:' + w + 'px;height:' + w + 'px;border-radius:50%;background:conic-gradient(from 270deg,' +
          esc(col) + ' 0 ' + (p / 2) + '%,' + esc(track) + ' ' + (p / 2) + '% 50%,transparent 50% 100%)"></div>' +
          '<div style="position:absolute;left:' + Math.round((w - inner) / 2) + 'px;top:' + Math.round((w - inner) / 2) +
          'px;width:' + inner + 'px;height:' + inner + 'px;border-radius:50%;background:#FFFFFF"></div>' +
          '<div style="position:absolute;left:0;right:0;bottom:6px;text-align:center">' +
          '<div style="font-size:' + Math.round(w * 0.13) + 'px;font-weight:800;color:' + esc(col) + ';line-height:1.1">' +
          ed('v', c.v) + '</div>' +
          '<div style="font-size:13px;font-weight:700;color:#8A93A3;margin-top:2px">' + ed('l', c.l) + '</div>' +
          '</div></div></div>';
      }
    },
    {
      key: 'bar-stack-percent',
      name: '百分比堆叠条',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'unit', label: '右侧说明', type: 'text' },
        { k: 'items', label: '分段（可增删）', type: 'lines', cols: ['l', 'v', 'p', 'c'], heads: ['名称', '数值', '占比 0-100', '颜色'] }
      ],
      def: function () {
        return {
          title: '公募基金资产结构占比', unit: '截至 2025Q4',
          items: [
            { l: '权益类', v: '42.6%', p: 42.6, c: '#4A90E2' },
            { l: '固收类', v: '31.2%', p: 31.2, c: '#2FA37C' },
            { l: '货币市场', v: '16.8%', p: 16.8, c: '#F0A73C' },
            { l: '其他', v: '9.4%', p: 9.4, c: '#B7BEC9' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var total = 0;
        items.forEach(function (it) { total += Math.max(0, numOr(it.p, 0)); });
        total = total || 1;
        var segs = items.map(function (it, i) {
          var p = Math.max(0, numOr(it.p, 0));
          var col = it.c || SERIES_COLORS[i % SERIES_COLORS.length];
          return '<i style="display:block;height:100%;width:' + (p / total * 100).toFixed(3) + '%;background:' + esc(col) + '"></i>';
        }).join('');
        var legend = items.map(function (it, i) {
          var col = it.c || SERIES_COLORS[i % SERIES_COLORS.length];
          return '<div style="flex:1 1 0;min-width:0;padding:12px 10px;border-radius:10px;background:' + esc(mix(col, '#FFFFFF', 0.9)) + '">' +
            '<div style="display:flex;align-items:center;gap:6px">' +
            '<i style="flex:0 0 auto;width:9px;height:9px;border-radius:3px;background:' + esc(col) + '"></i>' +
            '<span style="font-size:13px;font-weight:700;color:#46505F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
            ed('items.' + i + '.l', it.l) + '</span></div>' +
            '<div style="margin-top:6px;font-size:19px;font-weight:800;color:' + esc(col) + '">' +
            ed('items.' + i + '.v', it.v) + '</div></div>';
        }).join('');
        var head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:14px">' +
          '<div style="font-size:19px;font-weight:800;color:#1F2329">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:13px;font-weight:700;color:#8A93A3">' + ed('unit', c.unit) + '</div></div>';
        return '<div style="width:100%">' + head +
          '<div style="display:flex;height:26px;border-radius:999px;overflow:hidden;background:#F1F4F8">' + segs + '</div>' +
          '<div style="display:flex;gap:10px;margin-top:14px">' + legend + '</div></div>';
      }
    },
    {
      key: 'bar-waterfall',
      name: '瀑布增量条',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'color', label: '增长色', type: 'color', def: '#4A90E2' },
        { k: 'down', label: '回落色', type: 'color', def: '#C9CDD6' },
        { k: 'h', label: '图高', type: 'range', min: 200, max: 480, step: 10, def: 300, unit: ' px' },
        { k: 'items', label: '台阶（可增删）', type: 'lines', cols: ['name', 'v', 'n', 'sign'], heads: ['分类', '标注', '幅度', '方向 1/-1'] }
      ],
      def: function () {
        return {
          title: '净利润变动拆解', unit: '亿元', color: '#4A90E2', down: '#C9CDD6', h: 300,
          items: [
            { name: '期初', v: '128.4', n: 60, sign: 1 },
            { name: '收入增长', v: '+32.6', n: 26, sign: 1 },
            { name: '成本上升', v: '-14.2', n: 12, sign: -1 },
            { name: '费用优化', v: '+8.4', n: 7, sign: 1 },
            { name: '所得税', v: '-6.1', n: 5, sign: -1 },
            { name: '期末', v: '149.1', n: 70, sign: 1 }
          ]
        };
      },
      render: function (c) {
        var h = numOr(c.h, 300);
        var up = c.color || '#4A90E2';
        var dn = c.down || '#C9CDD6';
        var items = c.items || [];
        var acc = 0;
        var segs = [];
        items.forEach(function (it) {
          var n = Math.abs(numOr(it.n, 0));
          var s = numOr(it.sign, 1) >= 0 ? 1 : -1;
          var a = acc;
          var b = acc + n * s;
          acc = b;
          segs.push({ lo: Math.min(a, b), hi: Math.max(a, b), up: s > 0 });
        });
        var max = 1;
        var min = 0;
        segs.forEach(function (s) { if (s.hi > max) max = s.hi; if (s.lo < min) min = s.lo; });
        var span = (max - min) || 1;
        var bars = items.map(function (it, i) {
          var s = segs[i];
          var col = s.up ? up : dn;
          var bot = (s.lo - min) / span * 100;
          var bh = Math.max(1.5, (s.hi - s.lo) / span * 100);
          return '<div style="flex:1 1 0;min-width:0;height:100%;position:relative">' +
            '<div style="position:absolute;left:16%;right:16%;bottom:' + bot.toFixed(3) + '%;height:' + bh.toFixed(3) +
            '%;border-radius:6px 6px 2px 2px;background:linear-gradient(180deg,' + esc(mix(col, '#FFFFFF', 0.42)) + ',' + esc(col) + ')"></div>' +
            '<div style="position:absolute;left:0;right:0;bottom:' + (bot + bh + 2).toFixed(3) +
            '%;text-align:center;font-size:13px;font-weight:800;color:' + esc(mix(col, '#000000', 0.22)) + ';white-space:nowrap">' +
            ed('items.' + i + '.v', it.v) + '</div></div>';
        }).join('');
        var axis = items.map(function (it, i) {
          return '<div style="flex:1 1 0;min-width:0;text-align:center;font-size:13px;font-weight:700;color:#6B7484;padding-top:10px;line-height:1.3">' +
            ed('items.' + i + '.name', it.name) + '</div>';
        }).join('');
        var head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:10px">' +
          '<div style="font-size:19px;font-weight:800;color:#1F2329">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:13px;font-weight:700;color:#8A93A3">' + ed('unit', c.unit) + '</div></div>';
        return '<div style="width:100%">' + head +
          '<div style="display:flex;align-items:stretch;gap:10px;height:' + h + 'px;padding:16px 6px 0;background-image:repeating-linear-gradient(to top,' +
          esc(mix(up, '#FFFFFF', 0.9)) + ' 0px,' + esc(mix(up, '#FFFFFF', 0.9)) + ' 1px,transparent 1px,transparent 25%)">' + bars + '</div>' +
          '<div style="display:flex;gap:10px;padding:0 6px">' + axis + '</div></div>';
      }
    },
    {
      key: 'line-area-svg',
      name: '面积趋势线',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'color', label: '线条色', type: 'color', def: '#4A90E2' },
        { k: 'h', label: '图高', type: 'range', min: 180, max: 420, step: 10, def: 260, unit: ' px' },
        { k: 'items', label: '数据点（可增删）', type: 'lines', cols: ['name', 'v', 'n'], heads: ['横轴', '标注', '数值 0-100'] }
      ],
      def: function () {
        return {
          title: '近6年管理规模', unit: '亿元', color: '#4A90E2', h: 260,
          items: [
            { name: '2020', v: '326', n: 32 },
            { name: '2021', v: '418', n: 41 },
            { name: '2022', v: '502', n: 49 },
            { name: '2023', v: '471', n: 46 },
            { name: '2024', v: '638', n: 62 },
            { name: '2025', v: '812', n: 79 }
          ]
        };
      },
      render: function (c) {
        var h = numOr(c.h, 260);
        var base = c.color || '#4A90E2';
        var items = c.items || [];
        var n = items.length;
        if (!n) return '';
        var pts = items.map(function (it, i) {
          var x = n > 1 ? i / (n - 1) * 96 + 2 : 50;
          var y = 54 - Math.max(0, Math.min(100, numOr(it.n, 50))) / 100 * 46;
          return { x: x, y: y };
        });
        var line = pts.map(function (p) { return p.x.toFixed(2) + ' ' + p.y.toFixed(2); }).join(' L ');
        var area = 'M ' + line + ' L ' + pts[n - 1].x.toFixed(2) + ' 58 L ' + pts[0].x.toFixed(2) + ' 58 Z';
        var svg = '<svg viewBox="0 0 100 58" preserveAspectRatio="none" style="display:block;width:100%;height:' + h + 'px;overflow:visible">' +
          '<path d="' + area + '" fill="' + esc(mix(base, '#FFFFFF', 0.82)) + '"></path>' +
          '<path d="M ' + line + '" fill="none" stroke="' + esc(base) + '" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path></svg>';
        var dots = pts.map(function (p, i) {
          var tp = (p.y / 58 * 100).toFixed(3);
          return '<i style="position:absolute;left:' + p.x + '%;top:' + tp +
            '%;width:11px;height:11px;margin:-5.5px 0 0 -5.5px;border-radius:50%;background:#FFFFFF;border:3px solid ' + esc(base) + '"></i>' +
            '<span style="position:absolute;left:' + p.x + '%;top:' + tp +
            '%;margin-top:-26px;transform:translateX(-50%);font-size:13px;font-weight:800;color:' +
            esc(mix(base, '#000000', 0.2)) + ';white-space:nowrap">' + ed('items.' + i + '.v', items[i].v) + '</span>';
        }).join('');
        var axis = items.map(function (it, i) {
          return '<div style="flex:1 1 0;min-width:0;text-align:center;font-size:13px;font-weight:700;color:#6B7484">' +
            ed('items.' + i + '.name', it.name) + '</div>';
        }).join('');
        var head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:14px">' +
          '<div style="font-size:19px;font-weight:800;color:#1F2329">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:13px;font-weight:700;color:#8A93A3">' + ed('unit', c.unit) + '</div></div>';
        return '<div style="width:100%">' + head +
          '<div style="position:relative;height:' + h + 'px">' + svg + dots + '</div>' +
          '<div style="display:flex;margin-top:8px">' + axis + '</div></div>';
      }
    },
    {
      key: 'scatter-quadrant',
      name: '四象限散点',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'xl', label: '横轴名', type: 'text' },
        { k: 'yl', label: '纵轴名', type: 'text' },
        { k: 'q1', label: '右上象限语', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#4A90E2' },
        { k: 'h', label: '高度', type: 'range', min: 220, max: 460, step: 10, def: 300, unit: ' px' },
        { k: 'items', label: '散点（可增删）', type: 'lines', cols: ['name', 'x', 'y', 'r'], heads: ['名称', '横 0-100', '纵 0-100', '点半径'] }
      ],
      def: function () {
        return {
          title: '同类基金风险收益分布', xl: '年化波动率 →', yl: '年化收益率 ↑', q1: '高收益低波动', color: '#4A90E2', h: 300,
          items: [
            { name: '红利ETF', x: 26, y: 82, r: 13 },
            { name: '沪深300', x: 58, y: 44, r: 11 },
            { name: '中证500', x: 72, y: 36, r: 10 },
            { name: '科技成长', x: 84, y: 66, r: 12 },
            { name: '债券基金', x: 14, y: 30, r: 9 }
          ]
        };
      },
      render: function (c) {
        var h = numOr(c.h, 300);
        var base = c.color || '#4A90E2';
        var items = c.items || [];
        var dots = items.map(function (it, i) {
          var x = Math.max(3, Math.min(97, numOr(it.x, 50)));
          var y = Math.max(4, Math.min(96, numOr(it.y, 50)));
          var r = Math.max(5, Math.min(30, numOr(it.r, 11)));
          return '<div style="position:absolute;left:' + x + '%;bottom:' + y + '%;transform:translate(-50%,50%);display:flex;flex-direction:column;align-items:center;gap:5px;z-index:2">' +
            '<i style="width:' + (r * 2) + 'px;height:' + (r * 2) + 'px;border-radius:50%;background:' +
            esc(mix(base, '#FFFFFF', 0.35)) + ';border:3px solid ' + esc(base) + ';box-shadow:0 4px 12px rgba(31,35,41,.12)"></i>' +
            '<span style="font-size:12px;font-weight:800;color:#46505F;white-space:nowrap">' + ed('items.' + i + '.name', it.name) + '</span></div>';
        }).join('');
        var grid = '<i style="position:absolute;left:0;right:0;top:50%;border-top:2px dashed ' + esc(mix(base, '#FFFFFF', 0.62)) + '"></i>' +
          '<i style="position:absolute;top:0;bottom:0;left:50%;border-left:2px dashed ' + esc(mix(base, '#FFFFFF', 0.62)) + '"></i>';
        var q = String(c.q1 == null ? '' : c.q1).trim()
          ? '<span style="position:absolute;right:8px;top:6px;z-index:1;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:800;color:' +
            esc(base) + ';background:' + esc(mix(base, '#FFFFFF', 0.88)) + '">' + ed('q1', c.q1) + '</span>' : '';
        var head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px">' +
          '<div style="font-size:19px;font-weight:800;color:#1F2329">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:12px;font-weight:700;color:#8A93A3">' + ed('yl', c.yl) + '</div></div>';
        return '<div style="width:100%">' + head +
          '<div style="position:relative;height:' + h + 'px;border-left:2px solid #E4E8EF;border-bottom:2px solid #E4E8EF;background:' +
          esc(mix(base, '#FFFFFF', 0.96)) + '">' + grid + q + dots + '</div>' +
          '<div style="text-align:right;font-size:12px;font-weight:700;color:#8A93A3;margin-top:6px">' + ed('xl', c.xl) + '</div></div>';
      }
    },
    {
      key: 'funnel-h',
      name: '横向漏斗',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'color', label: '起始色', type: 'color', def: '#3B7DD8' },
        { k: 'accent', label: '结束色', type: 'color', def: '#8FB9E4' },
        { k: 'items', label: '层级（可增删）', type: 'lines', cols: ['l', 'v', 'p'], heads: ['名称', '数值', '宽度 0-100'] }
      ],
      def: function () {
        return {
          title: '客户转化漏斗', unit: '人数', color: '#3B7DD8', accent: '#8FB9E4',
          items: [
            { l: '触达客户', v: '128,400', p: 100 },
            { l: '浏览产品页', v: '63,200', p: 78 },
            { l: '预约咨询', v: '24,800', p: 58 },
            { l: '完成开户', v: '9,600', p: 40 },
            { l: '首次认购', v: '3,420', p: 26 }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#3B7DD8';
        var accent = c.accent || '#8FB9E4';
        var items = c.items || [];
        var n = items.length || 1;
        var rows = items.map(function (it, i) {
          var p = Math.max(6, Math.min(100, numOr(it.p, 100)));
          var col = mix(base, accent, n > 1 ? i / (n - 1) : 0);
          return '<div style="display:flex;align-items:center;gap:14px;margin-bottom:10px">' +
            '<div style="flex:0 0 96px;text-align:right;font-size:14px;font-weight:800;color:#46505F;white-space:nowrap">' +
            ed('items.' + i + '.l', it.l) + '</div>' +
            '<div style="flex:1 1 auto;min-width:0;display:flex;justify-content:center">' +
            '<div style="width:' + p + '%;height:38px;border-radius:8px;display:flex;align-items:center;justify-content:center;background:linear-gradient(90deg,' +
            esc(mix(col, '#FFFFFF', 0.3)) + ',' + esc(col) + ')">' +
            '<span style="font-size:15px;font-weight:800;color:#FFFFFF;white-space:nowrap">' +
            ed('items.' + i + '.v', it.v) + '</span></div></div></div>';
        }).join('');
        var head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:14px">' +
          '<div style="font-size:19px;font-weight:800;color:#1F2329">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:13px;font-weight:700;color:#8A93A3">' + ed('unit', c.unit) + '</div></div>';
        return '<div style="width:100%">' + head + rows + '</div>';
      }
    },
    {
      key: 'heat-matrix',
      name: '热力矩阵',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#3B7DD8' },
        { k: 'items', label: '行（可增删）', type: 'lines', cols: ['label', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'], heads: ['行名', '列1', '列2', '列3', '列4', '列5', '列6'] }
      ],
      def: function () {
        return {
          title: '各季度超额收益热力图', unit: '数值 0-100 表示强度', color: '#3B7DD8',
          items: [
            { label: '红利', c1: 82, c2: 74, c3: 66, c4: 58, c5: 71, c6: 88 },
            { label: '300', c1: 44, c2: 52, c3: 38, c4: 61, c5: 47, c6: 55 },
            { label: '500', c1: 30, c2: 36, c3: 48, c4: 42, c5: 58, c6: 64 },
            { label: '科技', c1: 66, c2: 78, c3: 84, c4: 62, c5: 44, c6: 72 }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#3B7DD8';
        var items = c.items || [];
        var cells = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
        var head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px">' +
          '<div style="font-size:19px;font-weight:800;color:#1F2329">' + ed('title', c.title) + '</div>' +
          '<div style="flex:0 0 auto;font-size:12px;font-weight:700;color:#8A93A3">' + ed('unit', c.unit) + '</div></div>';
        var body = items.map(function (it, i) {
          var tds = cells.map(function (k) {
            var v = Math.max(0, Math.min(100, numOr(it[k], 0)));
            var bg = mix('#FFFFFF', base, 0.1 + v / 100 * 0.85);
            var fg = v > 62 ? '#FFFFFF' : esc(mix(base, '#000000', 0.25));
            return '<div style="height:40px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;background:' +
              esc(bg) + ';color:' + fg + '">' + ed('items.' + i + '.' + k, it[k]) + '</div>';
          }).join('');
          return '<div style="display:grid;grid-template-columns:64px repeat(6,1fr);gap:8px;margin-bottom:8px;align-items:center">' +
            '<div style="font-size:14px;font-weight:800;color:#46505F;white-space:nowrap">' + ed('items.' + i + '.label', it.label) + '</div>' +
            tds + '</div>';
        }).join('');
        return '<div style="width:100%">' + head + body + '</div>';
      }
    },
    {
      key: 'kpi-hero-card',
      name: '巨数卡',
      group: '数据',
      fields: [
        { k: 'label', label: '上方标签', type: 'text' },
        { k: 'v', label: '主数值', type: 'text' },
        { k: 'unit', label: '数值单位', type: 'text' },
        { k: 'trend', label: '增长胶囊', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#3B7DD8' },
        { k: 'foot', label: '底部指标（可增删）', type: 'lines', cols: ['t', 'd'], heads: ['名称', '数值'] }
      ],
      def: function () {
        return {
          label: '全市场科技主题基金规模', v: '2.61', unit: '万亿元', trend: '↑ 36%', color: '#3B7DD8',
          foot: [
            { t: '近一年新增', d: '+6,842亿' },
            { t: '持有人数', d: '1.28亿' },
            { t: '产品数量', d: '1,536只' }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#3B7DD8';
        var foot = c.foot || [];
        var footHTML = foot.map(function (it, i) {
          return '<div style="flex:1 1 0;min-width:0;border-left:3px solid ' + esc(mix(base, '#FFFFFF', 0.6)) + ';padding-left:10px">' +
            '<div style="font-size:12px;font-weight:700;color:#6B7484;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
            ed('foot.' + i + '.t', it.t) + '</div>' +
            '<div style="margin-top:4px;font-size:17px;font-weight:800;color:#1F2329;white-space:nowrap">' +
            ed('foot.' + i + '.d', it.d) + '</div></div>';
        }).join('');
        var trend = String(c.trend == null ? '' : c.trend).trim()
          ? '<span style="margin-left:10px;padding:4px 12px;border-radius:999px;font-size:14px;font-weight:800;color:#FFFFFF;background:' +
            esc(base) + ';white-space:nowrap">' + ed('trend', c.trend) + '</span>' : '';
        return '<div style="width:100%;border-radius:16px;padding:22px 24px;background:linear-gradient(135deg,' +
          esc(mix(base, '#FFFFFF', 0.93)) + ',' + esc(mix(base, '#FFFFFF', 0.8)) + ')">' +
          '<div style="font-size:14px;font-weight:800;color:' + esc(mix(base, '#000000', 0.15)) + '">' + ed('label', c.label) + '</div>' +
          '<div style="display:flex;align-items:flex-end;gap:8px;margin-top:8px;flex-wrap:wrap">' +
          '<span style="font-size:54px;line-height:1;font-weight:800;color:' + esc(mix(base, '#000000', 0.28)) +
          ';letter-spacing:-1px">' + ed('v', c.v) + '</span>' +
          '<span style="font-size:18px;font-weight:800;color:' + esc(mix(base, '#000000', 0.1)) + ';padding-bottom:6px">' +
          ed('unit', c.unit) + '</span>' + trend + '</div>' +
          (foot.length ? '<div style="display:flex;gap:16px;margin-top:20px;padding-top:16px;border-top:2px solid ' +
            esc(mix(base, '#FFFFFF', 0.55)) + '">' + footHTML + '</div>' : '') + '</div>';
      }
    },
    {
      key: 'progress-ladder',
      name: '阶梯进度组',
      group: '数据',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'track', label: '底条色', type: 'color', def: '#EEF2F7' },
        { k: 'color', label: '默认条色', type: 'color', def: '#4A90E2' },
        { k: 'items', label: '进度（可增删）', type: 'lines', cols: ['l', 'v', 'p', 'c'], heads: ['名称', '数值', '进度 0-100', '颜色'] }
      ],
      def: function () {
        return {
          title: '重点指标达成进度', track: '#EEF2F7', color: '#4A90E2',
          items: [
            { l: '科技企业覆盖', v: '92.6%', p: 92.6, c: '#3B7DD8' },
            { l: '专精特新占比', v: '76.4%', p: 76.4, c: '#2FA37C' },
            { l: '研发投入强度', v: '58.2%', p: 58.2, c: '#F0A73C' },
            { l: '营收增速达标', v: '41.8%', p: 41.8, c: '#B7BEC9' }
          ]
        };
      },
      render: function (c) {
        var track = c.track || '#EEF2F7';
        var deft = c.color || '#4A90E2';
        var items = c.items || [];
        var rows = items.map(function (it, i) {
          var p = Math.max(0, Math.min(100, numOr(it.p, 60)));
          var col = it.c || deft;
          return '<div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">' +
            '<div style="flex:0 0 104px;font-size:14px;font-weight:800;color:#46505F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
            ed('items.' + i + '.l', it.l) + '</div>' +
            '<div style="flex:1 1 auto;min-width:0;height:18px;border-radius:999px;background:' + esc(track) + ';overflow:hidden">' +
            '<i style="display:block;height:100%;width:' + p + '%;border-radius:999px;background:linear-gradient(90deg,' +
            esc(mix(col, '#FFFFFF', 0.42)) + ',' + esc(col) + ')"></i></div>' +
            '<div style="flex:0 0 68px;text-align:right;font-size:15px;font-weight:800;color:' + esc(mix(col, '#000000', 0.15)) + '">' +
            ed('items.' + i + '.v', it.v) + '</div></div>';
        }).join('');
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:16px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head + rows + '</div>';
      }
    },
    {
      key: 'score-dots',
      name: '点阵评分',
      group: '数据',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'max', label: '满分点数', type: 'range', min: 3, max: 10, step: 1, def: 5 },
        { k: 'color', label: '点亮色', type: 'color', def: '#E8453C' },
        { k: 'items', label: '评分项（可增删）', type: 'lines', cols: ['l', 'n', 'v'], heads: ['名称', '点亮数', '显示值'] }
      ],
      def: function () {
        return {
          title: '综合评价', max: 5, color: '#E8453C',
          items: [
            { l: '长期收益', n: 5, v: '★★★★★' },
            { l: '回撤控制', n: 4, v: '★★★★☆' },
            { l: '波动水平', n: 4, v: '★★★★☆' },
            { l: '规模流动性', n: 3, v: '★★★☆☆' }
          ]
        };
      },
      render: function (c) {
        var max = Math.max(3, Math.min(10, numOr(c.max, 5)));
        var col = c.color || '#E8453C';
        var items = c.items || [];
        var rows = items.map(function (it, i) {
          var n = Math.max(0, Math.min(max, numOr(it.n, 3)));
          var dots = '';
          for (var j = 0; j < max; j++) {
            dots += '<i style="display:inline-block;width:14px;height:14px;border-radius:50%;margin-right:6px;background:' +
              esc(j < n ? col : mix(col, '#FFFFFF', 0.82)) + '"></i>';
          }
          return '<div style="display:flex;align-items:center;gap:14px;margin-bottom:12px">' +
            '<div style="flex:0 0 92px;font-size:14px;font-weight:800;color:#46505F;white-space:nowrap">' + ed('items.' + i + '.l', it.l) + '</div>' +
            '<div style="flex:1 1 auto;min-width:0;white-space:nowrap">' + dots + '</div>' +
            '<div style="flex:0 0 auto;font-size:14px;font-weight:800;color:' + esc(col) + ';white-space:nowrap">' +
            ed('items.' + i + '.v', it.v) + '</div></div>';
        }).join('');
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:14px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head + rows + '</div>';
      }
    },
    {
      key: 'badge-wall',
      name: '徽章墙',
      group: '数据',
      fields: [
        { k: 'color', label: '主色', type: 'color', def: '#3B7DD8' },
        { k: 'items', label: '徽章（可增删）', type: 'lines', cols: ['t', 's'], heads: ['标题', '说明'] }
      ],
      def: function () {
        return {
          color: '#3B7DD8',
          items: [
            { t: '高新技术企业', s: '占比 96.3%' },
            { t: '专精特新小巨人', s: '合计 578 家' },
            { t: '科创板上市', s: '占比 42.1%' },
            { t: '研发强度超5%', s: '占比 68.4%' },
            { t: '国家级实验室', s: '共 126 个' },
            { t: '发明专利', s: '年增 3.2 万件' }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#3B7DD8';
        var items = c.items || [];
        var cards = items.map(function (it, i) {
          return '<div style="border-radius:12px;padding:14px 14px;background:' + esc(mix(base, '#FFFFFF', 0.92)) +
            ';border:2px solid ' + esc(mix(base, '#FFFFFF', 0.76)) + '">' +
            '<div style="display:flex;align-items:center;gap:8px">' +
            '<i style="flex:0 0 auto;width:22px;height:22px;border-radius:50%;background:' + esc(base) +
            ';display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-size:12px;font-weight:800">&#10003;</i>' +
            '<span style="font-size:14px;font-weight:800;color:#1F2329;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
            ed('items.' + i + '.t', it.t) + '</span></div>' +
            '<div style="margin-top:8px;font-size:13px;font-weight:700;color:' + esc(mix(base, '#000000', 0.18)) + ';white-space:nowrap">' +
            ed('items.' + i + '.s', it.s) + '</div></div>';
        }).join('');
        return '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;width:100%">' + cards + '</div>';
      }
    },
    {
      key: 'donut-legend',
      name: '环图带图例',
      group: '数据',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'cv', label: '环心数值', type: 'text' },
        { k: 'cl', label: '环心说明', type: 'text' },
        { k: 'size', label: '环直径', type: 'range', min: 100, max: 220, step: 4, def: 150, unit: ' px' },
        { k: 'items', label: '分项（可增删）', type: 'lines', cols: ['l', 'v', 'p', 'c'], heads: ['名称', '数值', '占比 0-100', '颜色'] }
      ],
      def: function () {
        return {
          title: '持有人结构', cv: '128万', cl: '持有人数', size: 150,
          items: [
            { l: '机构投资者', v: '42.6%', p: 42.6, c: '#4A90E2' },
            { l: '个人投资者', v: '35.2%', p: 35.2, c: '#2FA37C' },
            { l: '内部持有', v: '14.8%', p: 14.8, c: '#F0A73C' },
            { l: '其他', v: '7.4%', p: 7.4, c: '#B7BEC9' }
          ]
        };
      },
      render: function (c) {
        var size = numOr(c.size, 150);
        var items = c.items || [];
        var stops = [];
        var acc = 0;
        items.forEach(function (it, i) {
          var p = Math.max(0, numOr(it.p, 0));
          var col = it.c || SERIES_COLORS[i % SERIES_COLORS.length];
          stops.push(esc(col) + ' ' + acc.toFixed(2) + '% ' + (acc + p).toFixed(2) + '%');
          acc += p;
        });
        if (acc < 100) stops.push('#EEF2F7 ' + acc.toFixed(2) + '% 100%');
        var ring = 'conic-gradient(' + stops.join(',') + ')';
        var inner = Math.max(20, Math.round(size * 0.62));
        var donut = '<div style="position:relative;flex:0 0 auto;width:' + size + 'px;height:' + size + 'px;border-radius:50%;background:' + ring + '">' +
          '<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:' + inner + 'px;height:' + inner +
          'px;border-radius:50%;background:#FFFFFF;display:flex;flex-direction:column;align-items:center;justify-content:center">' +
          '<span style="font-size:' + Math.round(size * 0.16) + 'px;font-weight:800;color:#1F2329;line-height:1.1">' + ed('cv', c.cv) + '</span>' +
          '<span style="font-size:12px;font-weight:700;color:#8A93A3;margin-top:2px">' + ed('cl', c.cl) + '</span></div></div>';
        var legend = items.map(function (it, i) {
          var col = it.c || SERIES_COLORS[i % SERIES_COLORS.length];
          return '<div style="display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #F1F4F8">' +
            '<i style="flex:0 0 auto;width:10px;height:10px;border-radius:3px;background:' + esc(col) + '"></i>' +
            '<span style="flex:1 1 auto;min-width:0;font-size:14px;font-weight:700;color:#46505F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
            ed('items.' + i + '.l', it.l) + '</span>' +
            '<span style="flex:0 0 auto;font-size:15px;font-weight:800;color:' + esc(col) + '">' + ed('items.' + i + '.v', it.v) + '</span></div>';
        }).join('');
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:16px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head +
          '<div style="display:flex;align-items:center;gap:24px;flex-wrap:wrap">' + donut +
          '<div style="flex:1 1 200px;min-width:180px">' + legend + '</div></div></div>';
      }
    },
    {
      key: 'legend-table',
      name: '图例数值表',
      group: '数据',
      fields: [
        { k: 'head', label: '表头语', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#4A90E2' },
        { k: 'items', label: '行（可增删）', type: 'lines', cols: ['name', 'v', 'p'], heads: ['名称', '数值', '条长 0-100'] }
      ],
      def: function () {
        return {
          head: '近一年业绩贡献拆分', color: '#4A90E2',
          items: [
            { name: '大盘成长', v: '+18.6%', p: 100 },
            { name: '中盘价值', v: '+12.3%', p: 74 },
            { name: '小盘成长', v: '+8.4%', p: 52 },
            { name: '红利低波', v: '+6.1%', p: 38 },
            { name: '其他', v: '+2.7%', p: 18 }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#4A90E2';
        var items = c.items || [];
        var rows = items.map(function (it, i) {
          var p = Math.max(2, Math.min(100, numOr(it.p, 50)));
          return '<div style="display:flex;align-items:center;gap:12px;padding:11px 8px;border-radius:8px;background:' +
            (i % 2 ? 'transparent' : esc(mix(base, '#FFFFFF', 0.95))) + '">' +
            '<i style="flex:0 0 auto;width:8px;height:8px;border-radius:50%;background:' + esc(mix(base, '#000000', i * 0.05)) + '"></i>' +
            '<span style="flex:0 0 96px;font-size:14px;font-weight:800;color:#46505F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
            ed('items.' + i + '.name', it.name) + '</span>' +
            '<div style="flex:1 1 auto;min-width:0;height:10px;border-radius:999px;background:#F1F4F8;overflow:hidden">' +
            '<i style="display:block;height:100%;width:' + p + '%;border-radius:999px;background:' +
            esc(mix(base, '#FFFFFF', 0.2 + i * 0.12)) + '"></i></div>' +
            '<span style="flex:0 0 72px;text-align:right;font-size:14px;font-weight:800;color:#1F2329">' +
            ed('items.' + i + '.v', it.v) + '</span></div>';
        }).join('');
        var head = String(c.head == null ? '' : c.head).trim()
          ? '<div style="font-size:15px;font-weight:800;color:' + esc(mix(base, '#000000', 0.2)) +
            ';padding:8px;border-bottom:2px solid ' + esc(mix(base, '#FFFFFF', 0.72)) + ';margin-bottom:4px">' +
            ed('head', c.head) + '</div>' : '';
        return '<div style="width:100%">' + head + rows + '</div>';
      }
    },
    {
      key: 'timeline-cards',
      name: '时间轴卡片',
      group: '数据',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#4A90E2' },
        { k: 'items', label: '节点（可增删）', type: 'lines', cols: ['t', 'h', 'd'], heads: ['时间', '标题', '说明'] }
      ],
      def: function () {
        return {
          title: '产品发展里程碑', color: '#4A90E2',
          items: [
            { t: '2021', h: '基金成立', d: '首募规模突破 10 亿元，正式起航' },
            { t: '2023', h: '规模翻番', d: '持有人数突破 50 万，规模稳步攀升' },
            { t: '2024', h: '业绩领先', d: '近三年超额收益位居同类前 10%' },
            { t: '2025', h: '持续创新', d: '上线智能定投与组合配置服务' }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#4A90E2';
        var items = c.items || [];
        var rows = items.map(function (it, i) {
          var last = i === items.length - 1;
          return '<div style="position:relative;padding-left:34px;padding-bottom:' + (last ? 0 : 14) + 'px">' +
            '<span style="position:absolute;left:5px;top:3px;width:12px;height:12px;border-radius:50%;background:' + esc(base) +
            ';box-shadow:0 0 0 4px ' + esc(mix(base, '#FFFFFF', 0.82)) + '"></span>' +
            (last ? '' : '<span style="position:absolute;left:10px;top:17px;bottom:0;width:2px;background:' + esc(mix(base, '#FFFFFF', 0.84)) + '"></span>') +
            '<div style="background:' + esc(mix(base, '#FFFFFF', 0.95)) + ';border-radius:12px;padding:12px 14px">' +
            '<div style="display:flex;align-items:center;gap:8px">' +
            '<span style="flex:0 0 auto;font-size:12px;font-weight:800;color:#FFFFFF;background:' + esc(base) + ';border-radius:6px;padding:2px 8px;white-space:nowrap">' + ed('items.' + i + '.t', it.t) + '</span>' +
            '<span style="flex:1 1 auto;min-width:0;font-size:15px;font-weight:800;color:#1F2329;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + ed('items.' + i + '.h', it.h) + '</span></div>' +
            '<div style="margin-top:6px;font-size:13px;line-height:1.55;color:#46505F">' + ed('items.' + i + '.d', it.d) + '</div>' +
            '</div></div>';
        }).join('');
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:16px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head + '<div style="position:relative">' + rows + '</div></div>';
      }
    },
    {
      key: 'pyramid-3',
      name: '三层金字塔',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#4A90E2' },
        { k: 'items', label: '层级（可增删）', type: 'lines', cols: ['l', 'v'], heads: ['层级', '数值'] }
      ],
      def: function () {
        return {
          title: '资产配置金字塔', color: '#4A90E2',
          items: [
            { l: '进攻层 · 权益类', v: '30%' },
            { l: '平衡层 · 固收+', v: '40%' },
            { l: '稳健层 · 货币短债', v: '30%' }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#4A90E2';
        var items = c.items || [];
        var n = items.length || 1;
        var tone = function (i) { return mix(base, '#FFFFFF', 0.46 - i * 0.13); };
        var beads = items.map(function (it, i) {
          var topW = 100 - (i / n) * 64;
          var botW = 100 - ((i + 1) / n) * 64;
          var tl = (100 - topW) / 2;
          var bl = (100 - botW) / 2;
          var clip = 'polygon(' + tl.toFixed(2) + '% 0,' + (100 - tl).toFixed(2) + '% 0,' +
            (100 - bl).toFixed(2) + '% 100%,' + bl.toFixed(2) + '% 100%)';
          return '<div style="height:52px;margin-top:3px;clip-path:' + clip + ';background:' + esc(tone(i)) +
            ';display:flex;align-items:center;justify-content:center">' +
            '<span style="font-size:15px;font-weight:800;color:#FFFFFF;white-space:nowrap">' + ed('items.' + i + '.v', it.v) + '</span></div>';
        }).join('');
        var legend = items.map(function (it, i) {
          return '<div style="display:flex;align-items:center;gap:8px;padding:5px 0">' +
            '<i style="flex:0 0 auto;width:10px;height:10px;border-radius:2px;background:' + esc(tone(i)) + '"></i>' +
            '<span style="flex:1 1 auto;min-width:0;font-size:13px;font-weight:700;color:#46505F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + ed('items.' + i + '.l', it.l) + '</span>' +
             '<span style="flex:0 0 auto;font-size:14px;font-weight:800;color:' + esc(mix(base, '#000000', 0.2)) + '">' + esc(it.v) + '</span></div>';
         }).join('');
         var head = String(c.title == null ? '' : c.title).trim()
           ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:14px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head +
          '<div style="display:flex;align-items:center;gap:24px;flex-wrap:wrap">' +
          '<div style="flex:1 1 220px;min-width:200px">' + beads + '</div>' +
          '<div style="flex:0 0 190px;min-width:170px">' + legend + '</div></div></div>';
      }
    },
    {
      key: 'quote-hero',
      name: '大引言',
      group: '文字',
      fields: [
        { k: 'quote', label: '引言内容', type: 'area' },
        { k: 'author', label: '署名', type: 'text' },
        { k: 'role', label: '身份', type: 'text' },
        { k: 'color', label: '强调色', type: 'color', def: '#B98A2E' }
      ],
      def: function () {
        return {
          quote: '投资不是一场短跑，而是一场与时间为友的马拉松。坚持长期主义，才能在波动中穿越周期，分享企业成长的长期红利。',
          author: '基金经理 · 张明',
          role: '15 年从业经验',
          color: '#B98A2E'
        };
      },
      render: function (c) {
        var base = c.color || '#B98A2E';
        return '<div style="width:100%;padding:6px 4px">' +
          '<div style="font-size:64px;line-height:0.62;font-weight:900;color:' + esc(mix(base, '#FFFFFF', 0.6)) + ';font-family:Georgia,serif">&#8220;</div>' +
          '<div style="margin-top:4px;font-size:22px;line-height:1.6;font-weight:800;color:#1F2329">' + ed('quote', c.quote, 'ps-multi', true) + '</div>' +
          '<div style="margin-top:18px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
          '<i style="flex:0 0 auto;width:28px;height:2px;border-radius:2px;background:' + esc(base) + '"></i>' +
          '<span style="font-size:15px;font-weight:800;color:' + esc(mix(base, '#000000', 0.15)) + '">' + ed('author', c.author) + '</span>' +
          (String(c.role == null ? '' : c.role).trim() ? '<span style="font-size:13px;color:#8A93A3">' + ed('role', c.role) + '</span>' : '') +
          '</div></div>';
      }
    },
    {
      key: 'icon-list',
      name: '图标清单',
      group: '排版',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#4A90E2' },
        { k: 'items', label: '条目（可增删）', type: 'lines', cols: ['icon', 't', 'v'], heads: ['图标', '名称', '数值'] }
      ],
      def: function () {
        return {
          title: '产品核心亮点', color: '#4A90E2',
          items: [
            { icon: '📈', t: '长期业绩领先', v: '近三年 +42%' },
            { icon: '🛡️', t: '回撤控制优秀', v: '最大回撤 -12%' },
            { icon: '💰', t: '分红持续稳定', v: '年化 3.6%' },
            { icon: '🎯', t: '专注核心赛道', v: '科技 + 消费' }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#4A90E2';
        var items = c.items || [];
        var rows = items.map(function (it, i) {
          return '<div style="display:flex;align-items:center;gap:14px;padding:12px 4px;border-bottom:1px solid #F1F4F8">' +
            '<span style="flex:0 0 auto;width:40px;height:40px;border-radius:12px;background:' + esc(mix(base, '#FFFFFF', 0.88)) +
            ';display:flex;align-items:center;justify-content:center;font-size:20px">' + ed('items.' + i + '.icon', it.icon) + '</span>' +
            '<span style="flex:1 1 auto;min-width:0;font-size:15px;font-weight:700;color:#1F2329;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + ed('items.' + i + '.t', it.t) + '</span>' +
            '<span style="flex:0 0 auto;font-size:15px;font-weight:800;color:' + esc(mix(base, '#000000', 0.15)) + '">' + ed('items.' + i + '.v', it.v) + '</span></div>';
        }).join('');
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:8px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head + rows + '</div>';
      }
    },
    {
      key: 'star-rating',
      name: '星级评分',
      group: '数据',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'score', label: '评分 0-5', type: 'range', min: 0, max: 5, step: 0.1, def: 4.6 },
        { k: 'desc', label: '说明', type: 'text' },
        { k: 'color', label: '星色', type: 'color', def: '#F0A73C' }
      ],
      def: function () {
        return { title: '综合评级', score: 4.6, desc: '同类排名前 10%', color: '#F0A73C' };
      },
      render: function (c) {
        var base = c.color || '#F0A73C';
        var score = Math.max(0, Math.min(5, numOr(c.score, 4)));
        var pct = score / 5 * 100;
        var stars = '★★★★★';
        var layer = function (col) {
          return '<span style="font-size:34px;line-height:1;letter-spacing:5px;color:' + col + '">' + stars + '</span>';
        };
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:15px;font-weight:800;color:#46505F;margin-bottom:8px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head +
          '<div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">' +
          '<div style="position:relative;display:inline-block;line-height:0">' + layer('#E4E8EF') +
          '<span style="position:absolute;left:0;top:0;overflow:hidden;white-space:nowrap;width:' + pct.toFixed(1) + '%">' + layer(esc(base)) + '</span></div>' +
          '<span style="font-size:30px;font-weight:800;color:' + esc(mix(base, '#000000', 0.25)) + '">' + score.toFixed(1) + '</span>' +
          (String(c.desc == null ? '' : c.desc).trim() ? '<span style="font-size:13px;color:#8A93A3">' + ed('desc', c.desc) + '</span>' : '') +
          '</div></div>';
      }
    },
    {
      key: 'dual-axis-line',
      name: '双轴折线',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'color', label: '系列1 颜色', type: 'color', def: '#4A90E2' },
        { k: 'color2', label: '系列2 颜色', type: 'color', def: '#E8453C' },
        { k: 'items', label: '数据（可增删）', type: 'lines', cols: ['l', 'a', 'b'], heads: ['标签', '系列1 0-100', '系列2 0-100'] }
      ],
      def: function () {
        return {
          title: '规模与收益走势', color: '#4A90E2', color2: '#E8453C',
          items: [
            { l: 'Q1', a: 32, b: 18 },
            { l: 'Q2', a: 48, b: 36 },
            { l: 'Q3', a: 61, b: 30 },
            { l: 'Q4', a: 78, b: 52 },
            { l: 'Q5', a: 92, b: 66 }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#4A90E2';
        var base2 = c.color2 || '#E8453C';
        var items = c.items || [];
        var n = items.length || 1;
        var lineOf = function (key) {
          return items.map(function (it, i) {
            var x = n > 1 ? i / (n - 1) * 96 + 2 : 50;
            var y = 54 - Math.max(0, Math.min(100, numOr(it[key], 50))) / 100 * 44;
            return x.toFixed(2) + ' ' + y.toFixed(2);
          }).join(' ');
        };
        var grid = '';
        for (var g = 0; g < 4; g++) {
          grid += '<line x1="0" y1="' + (8 + g * 15) + '" x2="100" y2="' + (8 + g * 15) + '" stroke="#EEF2F7" stroke-width="1" vector-effect="non-scaling-stroke"></line>';
        }
        var plot = '<svg viewBox="0 0 100 58" preserveAspectRatio="none" style="display:block;width:100%;height:170px;overflow:visible">' + grid +
          '<polyline points="' + lineOf('a') + '" fill="none" stroke="' + esc(base) + '" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"></polyline>' +
          '<polyline points="' + lineOf('b') + '" fill="none" stroke="' + esc(base2) + '" stroke-width="2.2" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"></polyline>' +
          '</svg>';
        var axis = items.map(function (it, i) {
          return '<span style="flex:1 1 0;text-align:center;font-size:12px;font-weight:700;color:#8A93A3;white-space:nowrap">' + ed('items.' + i + '.l', it.l) + '</span>';
        }).join('');
        var lg = '<div style="display:flex;align-items:center;gap:20px;margin-bottom:10px">' +
          '<span style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:#46505F"><i style="width:16px;height:3px;border-radius:2px;background:' + esc(base) + '"></i>系列一</span>' +
          '<span style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:#46505F"><i style="width:16px;height:3px;border-radius:2px;background:' + esc(base2) + '"></i>系列二</span></div>';
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:10px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head + lg + plot +
          '<div style="display:flex;margin-top:6px">' + axis + '</div></div>';
      }
    },
    {
      key: 'bar-line-combo',
      name: '柱线组合',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'color', label: '柱色', type: 'color', def: '#4A90E2' },
        { k: 'color2', label: '线色', type: 'color', def: '#E8453C' },
        { k: 'items', label: '数据（可增删）', type: 'lines', cols: ['l', 'bar', 'line'], heads: ['标签', '柱值 0-100', '线值 0-100'] }
      ],
      def: function () {
        return {
          title: '营收与利润率', color: '#4A90E2', color2: '#E8453C',
          items: [
            { l: '2021', bar: 38, line: 24 },
            { l: '2022', bar: 52, line: 34 },
            { l: '2023', bar: 66, line: 48 },
            { l: '2024', bar: 80, line: 62 },
            { l: '2025', bar: 96, line: 74 }
          ]
        };
      },
      render: function (c) {
        var base = c.color || '#4A90E2';
        var base2 = c.color2 || '#E8453C';
        var items = c.items || [];
        var n = items.length || 1;
        var bars = items.map(function (it, i) {
          var p = Math.max(3, Math.min(100, numOr(it.bar, 50)));
          return '<div style="flex:1 1 0;display:flex;flex-direction:column;justify-content:flex-end;height:100%;padding:0 6%">' +
            '<div style="height:' + p + '%;border-radius:6px 6px 0 0;background:linear-gradient(180deg,' + esc(mix(base, '#FFFFFF', 0.34)) + ',' + esc(base) + ')"></div></div>';
        }).join('');
        var pts = items.map(function (it, i) {
          var x = n > 1 ? (i + 0.5) / n * 100 : 50;
          var y = 100 - Math.max(0, Math.min(100, numOr(it.line, 50)));
          return x.toFixed(2) + ' ' + y.toFixed(2);
        }).join(' ');
        var dots = items.map(function (it, i) {
          var x = n > 1 ? (i + 0.5) / n * 100 : 50;
          var y = 100 - Math.max(0, Math.min(100, numOr(it.line, 50)));
          return '<circle cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) + '" r="1.6" fill="#FFFFFF" stroke="' + esc(base2) + '" stroke-width="1.2" vector-effect="non-scaling-stroke"></circle>';
        }).join('');
        var axis = items.map(function (it, i) {
          return '<span style="flex:1 1 0;text-align:center;font-size:12px;font-weight:700;color:#8A93A3;white-space:nowrap">' + ed('items.' + i + '.l', it.l) + '</span>';
        }).join('');
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:12px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head +
          '<div style="position:relative;height:180px">' + bars +
          '<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible">' +
          '<polyline points="' + pts + '" fill="none" stroke="' + esc(base2) + '" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"></polyline>' +
          dots + '</svg></div>' +
          '<div style="display:flex;margin-top:6px">' + axis + '</div></div>';
      }
    },
    {
      key: 'corner-ribbon',
      name: '角标卡',
      group: '数据',
      fields: [
        { k: 'badge', label: '角标文字', type: 'text' },
        { k: 'label', label: '指标名', type: 'text' },
        { k: 'value', label: '数值', type: 'text' },
        { k: 'unit', label: '单位', type: 'text' },
        { k: 'desc', label: '说明', type: 'text' },
        { k: 'color', label: '主色', type: 'color', def: '#E8453C' }
      ],
      def: function () {
        return {
          badge: '限时首发', label: '年化收益率', value: '18.6', unit: '%',
          desc: '过去一年表现，历史业绩不代表未来', color: '#E8453C'
        };
      },
      render: function (c) {
        var base = c.color || '#E8453C';
        var badge = String(c.badge == null ? '' : c.badge).trim()
          ? '<div style="position:absolute;right:-44px;top:16px;width:150px;transform:rotate(45deg);background:' + esc(base) +
            ';color:#FFFFFF;text-align:center;font-size:12px;font-weight:800;padding:5px 0;letter-spacing:1px">' + ed('badge', c.badge) + '</div>' : '';
        var unit = String(c.unit == null ? '' : c.unit).trim()
          ? '<span style="font-size:22px;font-weight:800;color:' + esc(mix(base, '#000000', 0.2)) + ';margin-left:2px">' + ed('unit', c.unit) + '</span>' : '';
        var desc = String(c.desc == null ? '' : c.desc).trim()
          ? '<div style="margin-top:10px;font-size:12px;color:#8A93A3;line-height:1.5">' + ed('desc', c.desc) + '</div>' : '';
        return '<div style="position:relative;width:100%;border-radius:14px;padding:22px 24px;overflow:hidden;background:' + esc(mix(base, '#FFFFFF', 0.93)) + '">' +
          badge +
          '<div style="font-size:14px;font-weight:800;color:' + esc(mix(base, '#000000', 0.15)) + '">' + ed('label', c.label) + '</div>' +
          '<div style="display:flex;align-items:baseline;margin-top:10px">' +
          '<span style="font-size:48px;line-height:1;font-weight:800;color:' + esc(mix(base, '#000000', 0.28)) + ';letter-spacing:-1px">' + ed('value', c.value) + '</span>' + unit + '</div>' +
          desc + '</div>';
      }
    },
    {
      key: 'panel-3d',
      name: '立体面板',
      group: '排版',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'sub', label: '副标题', type: 'text' },
        { k: 'desc', label: '正文', type: 'area' },
        { k: 'color', label: '主色', type: 'color', def: '#4A90E2' }
      ],
      def: function () {
        return {
          title: '科技成长', sub: '聚焦硬科技与数字经济',
          desc: '精选具备长期竞争力的科技龙头，围绕人工智能、半导体、云计算等核心赛道，力争把握产业升级红利。',
          color: '#4A90E2'
        };
      },
      render: function (c) {
        var base = c.color || '#4A90E2';
        var head = '<div style="display:flex;align-items:center;gap:10px">' +
          '<i style="flex:0 0 auto;width:6px;height:26px;border-radius:3px;background:' + esc(base) + '"></i>' +
          '<div><div style="font-size:20px;font-weight:800;color:' + esc(mix(base, '#000000', 0.3)) + ';line-height:1.2">' + ed('title', c.title) + '</div>' +
          '<div style="font-size:13px;font-weight:700;color:#8A93A3;margin-top:2px">' + ed('sub', c.sub) + '</div></div></div>';
        var body = String(c.desc == null ? '' : c.desc).trim()
          ? '<div style="margin-top:16px;font-size:14px;line-height:1.7;color:#46505F">' + ed('desc', c.desc, 'ps-multi', true) + '</div>' : '';
        return '<div style="width:100%;perspective:1000px">' +
          '<div style="transform:rotateY(-8deg) rotateX(3deg);border-radius:16px;padding:26px;background:linear-gradient(135deg,' +
          esc(mix(base, '#FFFFFF', 0.94)) + ',' + esc(mix(base, '#FFFFFF', 0.76)) + ');box-shadow:0 20px 44px -18px ' +
          esc(mix(base, '#000000', 0.5)) + ',inset 0 1px 0 #FFFFFF">' + head + body + '</div></div>';
      }
    },
    {
      key: 'segmented-ring',
      name: '分段环组',
      group: '图表',
      fields: [
        { k: 'title', label: '标题', type: 'text' },
        { k: 'items', label: '分项（可增删）', type: 'lines', cols: ['l', 'v', 'p', 'c'], heads: ['名称', '数值', '进度 0-100', '颜色'] }
      ],
      def: function () {
        return {
          title: '关键指标完成度',
          items: [
            { l: '规模完成', v: '128亿', p: 86, c: '#4A90E2' },
            { l: '客户增长', v: '52万', p: 72, c: '#2FA37C' },
            { l: '收益达标', v: '94%', p: 94, c: '#E8453C' }
          ]
        };
      },
      render: function (c) {
        var items = c.items || [];
        var sz = 96;
        var rings = items.map(function (it, i) {
          var p = Math.max(0, Math.min(100, numOr(it.p, 50)));
          var col = it.c || SERIES_COLORS[i % SERIES_COLORS.length];
          return '<div style="flex:1 1 0;min-width:0;text-align:center">' +
            '<div style="position:relative;width:' + sz + 'px;height:' + sz + 'px;margin:0 auto;border-radius:50%;background:conic-gradient(' +
            esc(col) + ' 0 ' + p + '%,' + esc(mix(col, '#FFFFFF', 0.86)) + ' ' + p + '% 100%)">' +
            '<div style="position:absolute;inset:11px;border-radius:50%;background:#FFFFFF;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800;color:' + esc(mix(col, '#000000', 0.2)) + '">' + p + '%</div></div>' +
            '<div style="margin-top:8px;font-size:13px;font-weight:800;color:#1F2329;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + ed('items.' + i + '.l', it.l) + '</div>' +
            '<div style="font-size:12px;color:#8A93A3;margin-top:2px">' + ed('items.' + i + '.v', it.v) + '</div></div>';
        }).join('');
        var head = String(c.title == null ? '' : c.title).trim()
          ? '<div style="font-size:19px;font-weight:800;color:#1F2329;margin-bottom:16px">' + ed('title', c.title) + '</div>' : '';
        return '<div style="width:100%">' + head +
          '<div style="display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap">' + rings + '</div></div>';
      }
    },
    {
      /* 自由版式：由「组件创造 → 图片复刻」生成。源码里的每个元素都已把计算样式
         烘焙成内联绝对坐标，所以不依赖任何样式表，放到哪都能原样画出来。 */
      key: 'free-html',
      name: '自由版式',
      group: '排版',
      fields: [{ k: 'html', label: '版式源码', type: 'area', hint: '由「图片复刻」生成并烘焙过，一般不需要手改' }],
      def: function () {
        return { html: '<div data-fr-root="1" style="position:relative;overflow:hidden;width:1080px;height:240px;box-sizing:border-box;background:#F6F7FB">' +
          '<div style="position:absolute;left:48px;top:96px;width:984px;height:48px;font-family:\'PingFang SC\',\'Microsoft YaHei\',sans-serif;font-size:36px;font-weight:800;line-height:48px;color:#1F2329;text-align:center">在组件创造里用「图片复刻」生成版式</div></div>', w: 1080, h: 240 };
      },
      render: function (c) {
        var html = String(c && c.html != null ? c.html : '');
        var w = Number(c && c.w) || 0;
        var hh = Number(c && c.h) || 0;
        if (!w || !hh) {
          var mm = /data-fr-root[^>]*style="([^"]*)"/i.exec(html);
          var st = (mm && mm[1]) || '';
          var mw = /width:\s*(\d+(?:\.\d+)?)px/i.exec(st);
          var mh = /height:\s*(\d+(?:\.\d+)?)px/i.exec(st);
          if (!w && mw) w = Number(mw[1]);
          if (!hh && mh) hh = Number(mh[1]);
        }
        w = w || 1080;
        hh = hh || 240;
        /* 源码里既没有图形也没有文字，就等于什么都没有。以前这种情况会静默显示成
           一张空白画布，看不出是坏了还是本来就这么空；给一句提示更容易定位。
           注意：纯图表块（只有 data-chart-*、图表本体由引擎运行时补画）算「有内容」。 */
        var plain = html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
        if (!plain && !/<(svg|img|canvas)\b/i.test(html) && !/data-chart-(type|series|cats)\s*=/i.test(html)) {
          return '<div class="ps-free ps-free-blank" data-fr-w="' + w + '" data-fr-h="' + hh + '"' +
            ' style="position:relative;width:100%;min-height:96px;display:flex;align-items:center;justify-content:center;' +
            'border:1px dashed #D9DEEA;border-radius:10px;background:#FAFBFF;color:#93A0B5;font-size:14px">' +
            '这个版式没有可显示的内容，请回「组件创造 → 图片复刻」重新保存</div>';
        }
        /* 版式内部是 1080 像素绝对坐标，组件库里的可用宽度通常小于 1080；
           这里按可用宽度等比缩放（scale 由 PushRender.fitFree 计算），不再横向裁掉 */
        return '<div class="ps-free" data-fr-w="' + w + '" data-fr-h="' + hh + '"' +
          ' style="position:relative;width:100%;overflow:hidden;aspect-ratio:' + w + ' / ' + hh + ';line-height:1.2;font-size:16px;color:#1F2329">' +
          '<div class="ps-free-in" style="position:absolute;left:0;top:0;width:' + w + 'px;height:' + hh + 'px;transform-origin:0 0">' + html + '</div></div>';
      }
    }
  ];

  /* ============================ 5 个楼层外壳 ============================ */

  var SHELLS = [
    { key: 'floor-hero', name: '头图', desc: '深墨渐变 · 大标题', pad: 'hero' },
    { key: 'floor-card', name: '白卡片', desc: '细描边 · 常规楼层', pad: 'card' },
    { key: 'floor-band', name: '浅色带', desc: '通栏底色 · 强调', pad: 'band' },
    { key: 'floor-plain', name: '素底', desc: '无容器 · 合规声明', pad: 'plain' },
    { key: 'floor-dark', name: '深色块', desc: '深墨通栏 · 反白', pad: 'dark' }
  ];

  /* ============================ 12 个版式预设 ============================ */

  var PRESETS = [
    {
      key: 'hero', name: '头图', shell: 'floor-hero', freq: 'high',
      blocks: [
        { tpl: 'heading-xl', span: 100, content: { text: '主标题写在这里' } },
        { tpl: 'text-body', span: 100, content: { text: '副标题：一句话说清本期看点' } }
      ]
    },
    {
      key: 'hotspot', name: '热点速递', shell: 'floor-card', freq: 'high',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: '', text: '版块标题' } },
        { tpl: 'text-body', span: 100, content: { text: '' } },
        { tpl: 'chart-bar', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind，统计截至 —。市场有风险，投资需谨慎。' } }
      ]
    },
    {
      key: 'circle3', name: '三圆卡', shell: 'floor-card', freq: 'mid',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: '', text: '版块标题' } },
        { tpl: 'text-body', span: 100, content: { text: '' } },
        { tpl: 'kpi-circle-3', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind，数据截至 —。市场有风险，投资需谨慎。' } }
      ]
    },
    {
      key: 'growth', name: '增速柱', shell: 'floor-card', freq: 'mid',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: 'EARNINGS', text: '盈利轨迹' } },
        { tpl: 'text-body', span: 100, content: { text: '' } },
        { tpl: 'chart-bar', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind。市场有风险，投资需谨慎。' } }
      ]
    },
    {
      key: 'donut', name: '行业环形', shell: 'floor-card', freq: 'mid',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: 'SECTOR', text: '行业分布' } },
        { tpl: 'text-body', span: 100, content: { text: '' } },
        { tpl: 'chart-donut', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind，数据截至 —。市场有风险，投资需谨慎。' } }
      ]
    },
    {
      key: 'top10', name: '贡献TOP10', shell: 'floor-card', freq: 'mid',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: 'CONTRIBUTION', text: '行业贡献排行 TOP10' } },
        { tpl: 'chart-bar', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind，中信一级行业分类（30 个行业）。行业贡献点＝区间涨跌幅 × 权重占比。市场有风险，投资需谨慎。' } }
      ]
    },
    {
      key: 'dual', name: '结构 + 贡献（两图）', shell: 'floor-card', freq: 'mid',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: '', text: '版块标题' } },
        { tpl: 'text-body', span: 100, content: { text: '' } },
        { tpl: 'chart-donut', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind，数据截至 —。市场有风险，投资需谨慎。' } },
        { tpl: 'chart-bar', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind，中信一级行业分类。市场有风险，投资需谨慎。' } }
      ]
    },
    {
      key: 'fixedimg', name: '固定原图', shell: 'floor-card', freq: 'fixed',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: '', text: '版块标题' } },
        { tpl: 'text-body', span: 100, content: { text: '' } },
        { tpl: 'image-free', span: 100, content: null }
      ]
    },
    {
      key: 'radar', name: '三楼层雷达', shell: 'floor-card', freq: 'fixed',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: '', text: '版块标题' } },
        { tpl: 'text-body', span: 100, content: { text: '' } },
        { tpl: 'chart-radar', span: 100, content: null },
        { tpl: 'source-s', span: 100, content: { text: '数据来源：Wind。市场有风险，投资需谨慎。' } }
      ]
    },
    {
      key: 'alpha', name: '“指”在超额', shell: 'floor-band', freq: 'fixed',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: 'ALPHA', text: '“指”在超额 比指数更多一点' } },
        { tpl: 'image-free', span: 100, content: null }
      ]
    },
    {
      key: 'risk', name: '风险提示', shell: 'floor-plain', freq: 'fixed',
      blocks: [
        { tpl: 'heading-l', span: 100, content: { kicker: 'DISCLAIMER', text: '风险提示' } },
        { tpl: 'text-body', span: 100, content: { text: '' } }
      ]
    },
    {
      key: 'blank', name: '空白楼层', shell: 'floor-card', freq: 'mid',
      /* 空白楼层就是真的空白：不再预置「新楼层」小标题和正文，
         避免插入第一个组件时平白多出别的组件。 */
      blocks: []
    }
  ];

  var COMP_MAP = {};
  COMPONENTS.forEach(function (c) { COMP_MAP[c.key] = c; });

  var GROUP_ORDER = ['文字', '数据', '图表', '媒体', '头图', '排版', '样式'];
  var GROUPS = [];
  COMPONENTS.forEach(function (c) {
    var g = null;
    for (var i = 0; i < GROUPS.length; i += 1) {
      if (GROUPS[i].name === c.group) { g = GROUPS[i]; break; }
    }
    if (!g) { g = { name: c.group, comps: [] }; GROUPS.push(g); }
    g.comps.push(c);
  });
  GROUPS.sort(function (a, b) {
    var ia = GROUP_ORDER.indexOf(a.name);
    var ib = GROUP_ORDER.indexOf(b.name);
    if (ia < 0) ia = 99;
    if (ib < 0) ib = 99;
    return ia - ib;
  });

  var SHELL_MAP = {};
  SHELLS.forEach(function (s) { SHELL_MAP[s.key] = s; });
  var PRESET_MAP = {};
  PRESETS.forEach(function (p) { PRESET_MAP[p.key] = p; });

  function defContent(key) {
    var c = COMP_MAP[key];
    return c ? c.def() : {};
  }

  function clone(o) {
    return JSON.parse(JSON.stringify(o == null ? null : o));
  }

  var seq = 0;
  function uid(prefix) {
    seq += 1;
    return (prefix || 'x') + Date.now().toString(36).slice(-4) + seq;
  }

  function makeBlock(tpl, span, content, bind) {
    return {
      id: uid('b'),
      tpl: tpl,
      span: span || 100,
      content: content ? clone(content) : defContent(tpl),
      bind: bind ? clone(bind) : {}
    };
  }

  function floorFromPreset(presetKey, freq, lock) {
    var p = PRESET_MAP[presetKey];
    if (!p) p = PRESET_MAP.blank;
    return {
      id: uid('f'),
      tpl: p.shell,
      preset: p.key,
      freq: freq || p.freq || 'mid',
      lock: lock || (p.freq === 'fixed' ? 'fixed' : (p.freq === 'mid' ? 'stage' : false)),
      blocks: p.blocks.map(function (b) { return makeBlock(b.tpl, b.span, b.content); })
    };
  }

  /* 换版式：按组件类型搬内容，搬不过去的报给调用方，绝不静默丢数据 */
  function remapFloor(floor, presetKey) {
    var p = PRESET_MAP[presetKey];
    if (!p) return { floor: floor, lost: [], kept: 0 };
    var pool = {};
    (floor.blocks || []).forEach(function (b) {
      if (!pool[b.tpl]) pool[b.tpl] = [];
      pool[b.tpl].push(b);
    });
    var kept = 0;
    var used = {};
    var blocks = p.blocks.map(function (spec) {
      var src = (pool[spec.tpl] || []).filter(function (b) { return !used[b.id]; })[0];
      if (src) {
        used[src.id] = 1;
        kept += 1;
        return { id: src.id, tpl: spec.tpl, span: src.span || spec.span, content: src.content, bind: src.bind || {} };
      }
      return makeBlock(spec.tpl, spec.span, spec.content);
    });
    var lost = (floor.blocks || []).filter(function (b) { return !used[b.id]; }).map(function (b) {
      var nm = (COMP_MAP[b.tpl] && COMP_MAP[b.tpl].name) || b.tpl;
      return nm;
    });
    return {
      floor: {
        id: floor.id, tpl: p.shell, preset: p.key, freq: floor.freq, lock: floor.lock, blocks: blocks
      },
      lost: lost,
      kept: kept
    };
  }

  /* 版式校验：交接包红线，破了渲染端会失败 */
  function scanContent(doc) {
    var issues = [];
    (doc.floors || []).forEach(function (f, fi) {
      (f.blocks || []).forEach(function (b, bi) {
        var c = b.content || {};
        var walk = function (v, path) {
          if (typeof v === 'string') {
            if (/\|\s*---/.test(v) || /\n\s*\|/.test(v)) {
              issues.push({ floor: fi + 1, block: bi + 1, path: path, msg: '出现表格语法，渲染器会把表格误判成图表' });
            }
            if (/<\/?[a-zA-Z][^>]*>/.test(v)) {
              issues.push({ floor: fi + 1, block: bi + 1, path: path, msg: '出现 HTML 标签，请改成纯文字' });
            }
            if (/```/.test(v)) {
              issues.push({ floor: fi + 1, block: bi + 1, path: path, msg: '出现代码块围栏，请删掉' });
            }
          } else if (Array.isArray(v)) {
            v.forEach(function (x, i) { walk(x, path + '[' + i + ']'); });
          } else if (v && typeof v === 'object') {
            Object.keys(v).forEach(function (k) { walk(v[k], path ? path + '.' + k : k); });
          }
        };
        walk(c, '');
      });
    });
    return issues;
  }

  /* ============================ 中证500 一键铺 8 层 ============================ */

  function fmt(n, d) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    return d == null ? String(v) : v.toFixed(d);
  }

  function dictToRows(dict) {
    return Object.keys(dict || {}).map(function (k) { return { name: k, values: [Number(dict[k])] }; });
  }

  function seed500(snap) {
    snap = snap || {};
    var g2 = snap.g2_structure || {};
    var g3 = snap.g3_profit_growth || {};
    var g4 = snap.g4_industry || {};
    var g5 = snap.g5_contribution || {};
    var g1 = snap.g1_hero || {};
    var g2h = snap.g2_hotspot || {};
    var g6 = snap.g6_alpha || {};
    var g7 = snap.g7_floor3 || {};
    var risk = snap.footer_risk || {};
    var asOf = (snap.meta && snap.meta.as_of) || '—';

    var S = g3.series || {};
    var mid = (S.middle || []).map(function (x) { return Number(x.eps); });
    var large = (S.large || []).map(function (x) { return Number(x.eps); });
    var small = (S.small || []).map(function (x) { return Number(x.eps); });
    var periods = (S.middle || []).map(function (x) { return x.period; });
    var growthRows = periods.map(function (p, i) {
      return { name: p, values: [small[i], large[i], mid[i]] };
    });

    var w = g4.weights_pct || {};
    var r = g5.returns_pct || {};
    var contrib = Object.keys(w).map(function (k) {
      return { name: k, v: Number(w[k]) * Number(r[k] || 0) };
    }).filter(function (x) { return isFinite(x.v); })
      .sort(function (a, b) { return b.v - a.v; })
      .slice(0, 10);

    var floors = [];

    var hero = floorFromPreset('hero');
    hero.freq = 'high'; hero.lock = false;
    hero.blocks[0].content.text = g1.main || '本期主标题';
    hero.blocks[1].content.text = (g1.sub || '') + '\n' + '数据截至 ' + asOf + ' · 中证500（000905.SH）';
    floors.push(hero);

    var hot = floorFromPreset('hotspot');
    hot.freq = 'high'; hot.lock = false;
    hot.blocks[0].content.text = '中证500 净利增速领跑 A 股';
    hot.blocks[1].content.text = g2h.text || '';
    hot.blocks[2].content = {
      title: '单季度净利润同比增速：中证500 领跑',
      unit: '%',
      series: ['中证1000', '沪深300', '中证500'],
      rows: growthRows,
      horizontal: 0,
      h: 460
    };
    hot.blocks[3].content.text = '数据来源：Wind，统计指数成分股整体法单季度归母净利润（同比增长率），数据截至 ' + asOf + '。市场有风险，投资需谨慎。';
    floors.push(hot);

    var c3 = floorFromPreset('circle3');
    c3.freq = 'mid'; c3.lock = 'stage';
    c3.blocks[0].content = { kicker: '', text: '中盘代表 · 覆盖广、成长性强' };
    c3.blocks[1].content.text = '中证500 成分股市值中位数 ' + fmt(g2.market_cap_median_yi, 1) + ' 亿元，恰好卡在「已度过初创期、但仍具成长弹性」的阶段。' +
      '比沪深300 更具进攻性，能捕捉 AI 算力、半导体、高端制造等新质生产力主线；比中证1000 基本面更成熟、流动性更充裕。';
    c3.blocks[2].content = {
      items: [
        { v: fmt(g2.market_cap_median_yi, 0), u: '亿', l: '市值中位数' },
        { v: fmt(g2.srdi_ratio_pct, 1), u: '%', l: '专精特新占比' },
        { v: fmt(g2.industry_count, 0), u: '个', l: '中信一级行业全覆盖' }
      ]
    };
    c3.blocks[3].content.text = '数据来源：Wind，数据截至 ' + asOf + '。我国股市运作时间较短，不能反映证券市场发展的所有阶段。市场有风险，投资需谨慎。';
    floors.push(c3);

    var gr = floorFromPreset('growth');
    gr.freq = 'mid'; gr.lock = 'stage';
    gr.blocks[0].content = { kicker: 'EARNINGS', text: '长期视角：中证500 盈利轨迹' };
    gr.blocks[1].content.text = '从更长的时间维度看，中证500 的归母净利润走出一条清晰的 V 型轨迹：出清、修复、加速三段走完，中盘利润的抬升正在为估值消化提供更厚的分母。';
    gr.blocks[2].content = {
      title: 'V 型反转后的「利润加速带」（亿元）',
      unit: '亿元',
      series: ['归母净利润'],
      rows: [
        { name: '2023', values: [5303] },
        { name: '2024', values: [4476] },
        { name: '2025', values: [5072] },
        { name: '2026E', values: [7179] },
        { name: '2027E', values: [8628] }
      ],
      colors: ['#4A90E2', '#2FA37C', '#4A90E2', '#E8453C', '#E8453C'],
      horizontal: 0,
      h: 460
    };
    gr.blocks[3].content.text = '数据来源：Wind，一致预期为第三方盈利预测，存在不确定性及下修风险，不构成收益承诺。市场有风险，投资需谨慎。';
    floors.push(gr);

    var f2 = floorFromPreset('donut');
    f2.freq = 'mid'; f2.lock = 'stage';
    f2.blocks[0].content = { kicker: '', text: '打包本轮经济复苏核心行业' };
    f2.blocks[1].content.text = '将市场活跃主线编织在一起，中证500 进可扛起 AI 大旗，退有制造业底色，也留着有色与化工那扇门，均衡宽基把握「有底线的弹性」。';
    f2.blocks[2].content = {
      title: '行业分布：新质生产力 vs 顺周期',
      rows: [{ name: '新质生产力', value: 47 }, { name: '顺周期', value: 19 }, { name: '其他', value: 34 }],
      h: 500
    };
    f2.blocks[3].content.text = '数据来源：Wind，中信一级行业分类，数据截至 ' + asOf + '。市场有风险，投资需谨慎。';
    var top10 = makeBlock('chart-bar', 100, {
      title: '行业贡献排行 TOP10（五个年度区间）',
      unit: '基点',
      series: ['贡献点'],
      rows: contrib.map(function (x) { return { name: x.name, values: [Math.round(x.v * 10) / 10] }; }).reverse(),
      horizontal: 0,
      label: 0,
      h: 620
    });
    var top10Head = makeBlock('heading-l', 100, { kicker: 'CONTRIBUTION', text: '行业贡献排行 TOP10' });
    var top10Src = makeBlock('source-s', 100, {
      text: '数据来源：Wind，行业分类采用中信一级行业分类（30 个行业），统计区间 ' + (g5.window || '—') + '。行业贡献点统计方式：区间涨跌幅 × 权重占比。市场有风险，投资需谨慎。'
    });
    f2.blocks.splice(4, 0, top10Head, top10);
    f2.blocks.push(top10Src);
    floors.push(f2);

    var radar = floorFromPreset('radar');
    radar.freq = 'fixed'; radar.lock = 'fixed';
    radar.blocks[0].content = { kicker: '', text: g7.title || '适合底仓配置：「均衡多面」战士' };
    radar.blocks[1].content.text = g7.desc || '';
    radar.blocks[2].content = {
      title: '历史风险收益特征对比',
      dims: (g7.dims || ['上涨速度', '企业盈利增速', '抗跌能力']).join('/'),
      rows: [
        { name: '中证500', value: '82/80/84' },
        { name: '沪深300', value: '70/86/86' },
        { name: '中证1000', value: '90/62/64' }
      ],
      h: 560
    };
    radar.blocks[3].content.text = '雷达分值为占位，正式出图请按原稿打分算法填入，或改用固定素材图。数据来源：Wind。市场有风险，投资需谨慎。';
    floors.push(radar);

    var alpha = floorFromPreset('alpha');
    alpha.freq = 'fixed'; alpha.lock = 'fixed';
    alpha.blocks[0].content = { kicker: 'ALPHA', text: g6.title || '“指”在超额 比指数更多一点' };
    alpha.blocks[1].content = {
      formula: g6.formula || '指数收益 ＋ 增强收益 ＝ 增强基金收益',
      items: g6.blocks || []
    };
    floors.push(alpha);

    var rk = floorFromPreset('risk');
    rk.freq = 'fixed'; rk.lock = 'fixed';
    rk.blocks[0].content = { kicker: 'DISCLAIMER', text: risk.title || '风险提示' };
    rk.blocks[1].content.text = risk.text || '';
    floors.push(rk);

    return {
      meta: {
        /* 不写死中证500：产品与指数代码由用户自己归类，标题留空由文档名兜底 */
        product: '',
        index: '',
        as_of: asOf,
        canvasW: 1080,
        outputW: 2160,
        title: '',
        updatedAt: new Date().toISOString()
      },
      floors: floors
    };
  }

  /* ============================ 楼层类型 ============================ */

  var FLOOR_TYPES = [
    { key: 'hero', name: '头图', desc: '带主副标题的大图' },
    { key: 'hot', name: '热点楼层', desc: '热点素材 / 核心要点' },
    { key: 'normal', name: '普通楼层', desc: '常规内容卡片' },
    { key: 'risk', name: '风险提示', desc: '免责声明 / 风险提示文本框' }
  ];

  /* ============================ 风格（皮肤） ============================ */
  /* 只描述外观，不涉及内容；实际颜色/边框由 push.css 的 [data-fstyle] 规则决定 */

  /* 风格库只保留从参考长图 AI 复刻出来的风格；上面四种写死的皮肤已全部移除。
     内置风格列表恒为空，风格一律走 loadStyles() 从服务端读取自定义风格。 */
  var STYLES = [];

  /* 自定义风格：从服务端读取，合并进同一份 STYLES（原地改数组，T.styles 引用不变） */
  var BUILTIN_KEYS = STYLES.map(function (s) { return s.key; });
  var stylesLoaded = false;

  function applyCustomStyles(list) {
    for (var i = STYLES.length - 1; i >= 0; i -= 1) {
      if (STYLES[i] && STYLES[i].custom) STYLES.splice(i, 1);
    }
    (list || []).forEach(function (s) {
      if (!s || !s.key || !s.custom) return;
      if (BUILTIN_KEYS.indexOf(s.key) >= 0) return;
      STYLES.push(s);
    });
  }

  function loadStyles(cb, force) {
    if (stylesLoaded && !force) {
      if (cb) cb(STYLES);
      return;
    }
    var done = function (list) {
      stylesLoaded = true;
      applyCustomStyles(list);
      if (cb) cb(STYLES);
    };
    if (!window.fetch) { done([]); return; }
    fetch('/api/push/styles?t=' + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (j) { done(j && Array.isArray(j.list) ? j.list : []); })
      .catch(function () { done([]); });
  }

  /* 自定义皮肤的颜色变量，写到 [data-fstyle="custom"] 元素的内联 style 上 */
  /* 复刻风格是不是「只换壳」：卡片皮复刻（replica）都只换外壳，不碰卡片内部的文字/数字/图表。
     早期取色风格没有 replica，仍走老的全局换肤逻辑。 */
  function isShellStyle(style) {
    return !!(style && style.custom && style.replica);
  }

  /* 复刻皮的两个标题槽 → 组件样式变量。
     皮是一整张 1080px 的绝对定位 HTML，不能整段套到流式组件上；
     但槽里写死的 background / color / 字号 / 圆角 / padding 正是用户
     「复刻编辑后确定的标题样式」。把这些外观属性抽成 CSS 变量，
     让插入的「楼层大标题」(.ps-xl) /「楼层小标题」(.ps-h2) 真正套上皮的样式。
     只取外观属性，绝不带 position/left/top/width/height 这类定位属性。 */
  var SLOT_VAR_MAP = {
    'background-color': 'bg',
    'background-image': 'bgimg',
    'color': 'color',
    'font-size': 'size',
    'font-weight': 'weight',
    'font-family': 'font',
    'line-height': 'lh',
    'text-align': 'align',
    'letter-spacing': 'ls',
    'border-radius': 'radius',
    'padding': 'pad',
    'border': 'border',
    'border-top': 'bt',
    'border-right': 'br',
    'border-bottom': 'bb',
    'border-left': 'bl',
    'box-shadow': 'shadow',
    'text-shadow': 'tshadow'
  };

  /* 皮是按固定画布宽度（skin.w）设计的，字号 / 圆角 / 内边距都是那个宽度下的像素值。
     楼层实际可用宽度 1000px（1080 画布减两侧留白），按比例把这些长度缩放过去，
     标题胶囊在楼层里的观感才和皮里看到的一致（否则 44px 的字贴到 1080 楼层上就变小了）。 */
  var SKIN_TARGET_W = 1000;
  function skinScaleOf(sk) {
    var w = Number(sk && sk.w);
    if (!isFinite(w) || w < 200) w = 1080;
    var k = SKIN_TARGET_W / w;
    if (!isFinite(k) || k <= 0) k = 1;
    return Math.max(0.4, Math.min(2.4, k));
  }
  function scalePx(v, k) {
    var s = String(v == null ? '' : v);
    if (!s || Math.abs(k - 1) < 0.02) return s;
    return s.replace(/(-?\d*\.?\d+)px/g, function (m, n) {
      var x = Number(n) * k;
      if (!isFinite(x)) return m;
      return (Math.round(x * 10) / 10) + 'px';
    });
  }
  var SCALED_KEYS = {
    'font-size': 1, 'padding': 1, 'border-radius': 1, 'border': 1,
    'border-top': 1, 'border-right': 1, 'border-bottom': 1, 'border-left': 1,
    'box-shadow': 1, 'text-shadow': 1, 'letter-spacing': 1, 'line-height': 1
  };

  /* 皮 HTML 是 FreeReplica.toHtml 烘出来的：它写的是 padding-top / border-top-width /
     border-top-left-radius 这类**分写**属性，src 里的 padding / border / border-radius
     简写一条都不存在（CSSStyleDeclaration 也不会自动合成简写）。
     只读简写的话胶囊的圆角、描边、内边距全部读成空 —— 皮就只剩一个底色。
     所以这里把分写属性重新拼回简写。 */
  function joinSides(vals) {
    var v = vals.map(function (x) { return String(x == null ? '' : x).trim(); });
    if (!v[0]) {
      for (var i = 1; i < v.length; i++) if (v[i]) return '';
      return '';
    }
    if (v[1] === v[0] && v[2] === v[0] && v[3] === v[0]) return v[0];
    return v.join(' ');
  }
  function readBox(st) {
    if (!st) return {};
    function g(p) {
      var v = String(st.getPropertyValue(p) || '').trim();
      return (v === 'initial' || v === 'auto' || v === 'normal' || v === 'none') ? '' : v;
    }
    var out = {};
    var padAll = g('padding');
    var pad = joinSides([
      g('padding-top') || padAll, g('padding-right') || padAll,
      g('padding-bottom') || padAll, g('padding-left') || padAll
    ]);
    if (pad && !/^0(px|%)?$/.test(pad)) out.padding = pad;
    var bw = [g('border-top-width'), g('border-right-width'), g('border-bottom-width'), g('border-left-width')];
    var bs = [g('border-top-style'), g('border-right-style'), g('border-bottom-style'), g('border-left-style')];
    var bc = [g('border-top-color'), g('border-right-color'), g('border-bottom-color'), g('border-left-color')];
    /* 边框必须逐边读：皮里常见的「只有左边一条竖线」小标题，
       底边/顶边宽度都是 0，按上边取会把整条竖线丢掉。
       四边一致时再额外合成 border 简写给胶囊标题用。 */
    var sideName = ['top', 'right', 'bottom', 'left'];
    var sideVal = [];
    var allSame = true;
    for (var i = 0; i < 4; i++) {
      var vis = bw[i] && bs[i] && bs[i] !== 'none' && bs[i] !== 'hidden' && !/^0(px)?$/.test(bw[i]);
      var one = vis ? (bw[i] + ' ' + bs[i] + ' ' + (bc[i] || 'currentColor')) : '0 none';
      sideVal.push(one);
      out['border-' + sideName[i]] = one;
      if (one !== sideVal[0]) allSame = false;
    }
    if (allSame && sideVal[0] !== '0 none') out.border = sideVal[0];
    var rad = joinSides([
      g('border-top-left-radius'), g('border-top-right-radius'),
      g('border-bottom-right-radius'), g('border-bottom-left-radius')
    ]);
    if (rad && !/^0(px|%)?$/.test(rad)) out['border-radius'] = rad;
    return out;
  }

  /* 标题槽在皮里是绝对定位摆在画布上的：它自己的 text-align 多半还是 left，
     真正决定「居中 / 靠左 / 靠右」的是这一块相对画布的左右留白。
     按几何位置反推水平对齐，套到流式楼层里才不会把居中的标题挤到左边。 */
  function slotBoxAlign(el) {
    if (!el || !el.style) return '';
    function px(v) { var n = parseFloat(v); return isFinite(n) ? n : NaN; }
    var cs = el.style;
    var parent = el.parentElement;
    var pw = parent ? px(parent.style.getPropertyValue('width')) : NaN;
    if (!isFinite(pw) || pw < 200) pw = 1080;
    var inset = String(cs.getPropertyValue('inset') || '').trim();
    var ip = inset ? inset.split(/\s+/) : [];
    var left = px(cs.getPropertyValue('left'));
    var right = px(cs.getPropertyValue('right'));
    if (!isFinite(right) && ip.length >= 2) right = px(ip[1]);
    if (!isFinite(left) && ip.length >= 4) left = px(ip[3]);
    var w = px(cs.getPropertyValue('width'));
    if (!isFinite(w) && isFinite(left) && isFinite(right)) w = pw - left - right;
    if (!isFinite(left) && isFinite(right) && isFinite(w)) left = pw - right - w;
    if (!isFinite(right) && isFinite(left) && isFinite(w)) right = pw - left - w;
    if (!isFinite(left) || !isFinite(right)) return '';
    var tol = Math.max(8, pw * 0.02);
    if (Math.abs(left - right) <= tol) return 'center';
    if (left <= tol) return 'left';
    if (right <= tol) return 'right';
    return '';
  }

  function parseSlotStyle(html, slot) {
    if (!html || typeof DOMParser === 'undefined') return null;
    try {
      var d = new DOMParser().parseFromString(String(html), 'text/html');
      var el = d.querySelector('[data-fslot="' + slot + '"]');
      if (!el) return null;
      var cs = el.style;
      var out = {};
      for (var p in SLOT_VAR_MAP) {
        if (!Object.prototype.hasOwnProperty.call(SLOT_VAR_MAP, p)) continue;
        var v = cs.getPropertyValue(p);
        if (v) out[p] = String(v).trim();
      }
      /* 有些皮用 background 简写而不是 background-color */
      var bg = cs.getPropertyValue('background');
      if (bg && !out['background-color'] && !out['background-image']) out['background-color'] = String(bg).trim();
      /* 分写的 padding / border / border-radius 合成简写（烘出来的皮只有分写属性） */
      var box = readBox(cs);
      for (var b in box) {
        if (Object.prototype.hasOwnProperty.call(box, b)) out[b] = box[b];
      }
      if (slot === 'floorTitle') {
        var ga = slotBoxAlign(el);
        if (ga) out['text-align'] = ga;
      }
      return out;
    } catch (e) { return null; }
  }

  function appendSkinTitleVars(style, out) {
    var rp = style && style.replica;
    var skins = rp && rp.skins;
    if (!skins) return;
    /* 估算胶囊标题的实际高度（字号×行高 + 上下内边距）。
       标题要「骑」在白面板顶边框上，上半个身位必须落在壳的留白里，
       所以壳需要按这个高度补足上内边距，否则高标题会顶出卡片。 */
    function titleHeightPx(sty, k) {
      if (!sty) return 0;
      var fs = parseFloat(scalePx(String(sty['font-size'] || ''), k));
      if (!isFinite(fs) || fs <= 0) return 0;
      var lhRaw = String(sty['line-height'] || '').trim();
      var lh = parseFloat(scalePx(lhRaw, k));
      if (!isFinite(lh) || lh <= 0) lh = fs * 1.25;
      else if (/^\d*\.?\d+$/.test(lhRaw)) lh = fs * lh;
      var parts = String(sty['padding'] || '').split(/\s+/).filter(Boolean).map(function (x) {
        var n = parseFloat(scalePx(x, k));
        return isFinite(n) ? n : 0;
      });
      var pt = parts[0] || 0;
      var pb = parts.length >= 3 ? parts[2] : pt;
      return Math.round(lh + pt + pb);
    }
    ['hot', 'normal'].forEach(function (ft) {
      var sk = skins[ft] || {};
      var k = skinScaleOf(sk);
      /* 保存时可能已把槽样式抽成 titleStyle/subStyle 结构化对象 */
      var tStyle = sk.titleStyle || parseSlotStyle(sk.html, 'floorTitle');
      var sStyle = sk.subStyle || parseSlotStyle(sk.html, 'floorSub');
      [['title', tStyle], ['sub', sStyle]].forEach(function (pair) {
        var sty = pair[1];
        if (!sty) return;
        var prefix = '--fs-' + ft + '-' + pair[0] + '-';
        for (var p in SLOT_VAR_MAP) {
          if (!Object.prototype.hasOwnProperty.call(SLOT_VAR_MAP, p)) continue;
          var v = sty[p];
          if (!v) continue;
          if (SCALED_KEYS[p]) v = scalePx(v, k);
          out.push(prefix + SLOT_VAR_MAP[p] + ':' + v);
        }
        if (pair[0] === 'title') {
          var th = titleHeightPx(sty, k);
          if (th > 0) out.push('--fs-' + ft + '-title-h:' + th + 'px');
        }
      });
    });
  }

  /* 标题是不是「胶囊」：有底色 / 描边 / 圆角才骑在白面板顶边框上；
     纯文字标题（皮里是顶部色带上的字）留在面板上方正常流里，
     否则压线后下半截会被白面板吞掉。 */
  /* 皮里的「空装饰值」判定：透明底 / none / 0 边框都不算真的画了东西 */
  function fsSolid(v) {
    v = String(v == null ? '' : v).trim();
    return !!v && v !== 'none' && v !== 'transparent' &&
      !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(\.0+)?\s*\)/.test(v);
  }
  function fsBorderOn(v) {
    v = String(v == null ? '' : v).trim();
    if (!v || v === 'none') return false;
    var n = parseFloat(v);
    return isFinite(n) && n > 0.01;
  }
  function fsRadiusOn(v) {
    var s = String(v == null ? '' : v).trim();
    return !!s && !/^0(px|%)?$/.test(s);
  }
  function fsShadowOn(v) {
    var s = String(v == null ? '' : v).trim();
    return !!s && s !== 'none';
  }
  /* 皮的外壳是不是「整张画布」（只有底色、没有描边/圆角/阴影）：
     这种壳其实就是长图的背景，不该当成卡片；卡片由里面的白面板担任。 */
  function fsShellIsCanvas(box) {
    if (!box) return false;
    return !fsBorderOn(box['border']) && !fsBorderOn(box['border-top']) &&
      !fsBorderOn(box['border-right']) && !fsBorderOn(box['border-bottom']) &&
      !fsBorderOn(box['border-left']) && !fsRadiusOn(box['border-radius']) &&
      !fsShadowOn(box['box-shadow']);
  }

  function skinTitlePill(style, ftype) {
    var rp = style && style.replica;
    var sk = rp && rp.skins && rp.skins[ftype];
    if (!sk) return false;
    var t = sk.titleStyle || parseSlotStyle(sk.html, 'floorTitle');
    if (!t) return false;
    /* 皮里会显式写 background-color: rgba(0,0,0,0) / background-image: none /
       border: 0 none，这些「透明的空值」不能当有底色 / 有描边。
       否则普通皮（蓝条上的纯文字标题）会被误判成胶囊，压到面板顶边吃掉下半截。 */
    return fsSolid(t['background-color']) || fsSolid(t['background-image']) ||
      fsRadiusOn(t['border-radius']) ||
      fsBorderOn(t['border']) || fsBorderOn(t['border-top']) || fsBorderOn(t['border-right']) ||
      fsBorderOn(t['border-bottom']) || fsBorderOn(t['border-left']);
  }

  /* 从复刻皮 HTML 抽取「卡片外壳」样式：背景（含渐变）/圆角/描边/阴影/内边距。
     皮是一整张绝对定位的 1080px 图，整段套不到流式楼层上；
     但承载两个标题槽的外壳容器上写死的这些外观属性，正是用户复刻确认的卡片样式。
     定位属性（position/left/top/width/height）一律不取，避免把绝对定位带进流式布局。 */
  function parseShellStyle(html) {
    if (!html || typeof DOMParser === 'undefined') return null;
    try {
      var d = new DOMParser().parseFromString(String(html), 'text/html');
      var title = d.querySelector('[data-fslot="floorTitle"]');
      function hasShellLook(el) {
        if (!el || !el.style) return false;
        var s = el.style;
        var bg = String(s.getPropertyValue('background') || '');
        var bgc = String(s.getPropertyValue('background-color') || '');
        var bgi = String(s.getPropertyValue('background-image') || '');
        var rad = String(s.getPropertyValue('border-radius') || '');
        var sh = String(s.getPropertyValue('box-shadow') || '');
        var bd = String(s.getPropertyValue('border') || '');
        return (bg && bg !== 'none' && bg !== 'transparent') ||
          (bgc && bgc !== 'transparent' && bgc !== 'rgba(0, 0, 0, 0)') ||
          (bgi && bgi !== 'none') || !!rad || (sh && sh !== 'none') ||
          (bd && bd !== 'none' && bd !== '0px');
      }
      /* 卡片外壳取皮的最外层容器（AI 复刻的皮根 div 就是整张卡片），
         不能取 floorTitle 的近身色块——那是标题胶囊，误当卡片底色会串进褐色。
         但皮里常有一层「画布留白」外壳（一个子节点、自己不直接放标题槽），
         取 root 会把留白色当卡片底色、把真正的蓝色卡片丢掉：
         所以沿「只有一个元素子节点、且自己不含标题槽」的单链往下剥，最多 3 层。 */
      var shell = null;
      var root = d.body.firstElementChild;
      if (root) {
        var cur = root;
        for (var k = 0; k < 3; k++) {
          var kids = [];
          var directSlot = false;
          for (var ki = 0; ki < cur.children.length; ki++) {
            var kid = cur.children[ki];
            var tg = kid.tagName;
            if (tg === 'SCRIPT' || tg === 'STYLE') continue;
            kids.push(kid);
            if (kid.getAttribute && kid.getAttribute('data-fslot')) directSlot = true;
          }
          if (kids.length !== 1 || directSlot) break;
          if (!hasShellLook(kids[0]) || !kids[0].querySelector('[data-fslot]')) break;
          cur = kids[0];
        }
        if (hasShellLook(cur)) shell = cur;
      }
      if (!shell && root) {
        var inner = root.querySelector('[data-fslot]') ? root.firstElementChild : root;
        if (hasShellLook(inner)) shell = inner;
      }
      if (!shell && title) {
        var el = title.parentElement;
        while (el && el !== d.body) { if (hasShellLook(el)) { shell = el; break; } el = el.parentElement; }
      }
      if (!shell) return null;
      var cs = shell.style || {};
      var out = {};
      var bg2 = String(cs.getPropertyValue('background') || '');
      if (/gradient/i.test(bg2)) out['background-image'] = bg2;
      else if (bg2 && bg2 !== 'none' && bg2 !== 'transparent') out['background-color'] = bg2;
      var c = String(cs.getPropertyValue('background-color') || '');
      if (c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)') out['background-color'] = c;
      var i = String(cs.getPropertyValue('background-image') || '');
      if (i && i !== 'none') out['background-image'] = i;
      var sh = String(cs.getPropertyValue('box-shadow') || '').trim();
      if (sh && sh !== 'none') out['box-shadow'] = sh;
      var box = readBox(cs);
      for (var bk in box) {
        if (Object.prototype.hasOwnProperty.call(box, bk)) out[bk] = box[bk];
      }
      return out;
    } catch (e) { return null; }
  }

  /* 从皮里找「内容面板」：壳里那块承载内容的白底大圆角面板。
     皮是烘过内联样式的固定画布，DOMParser 里没有布局，只能按元素自己声明的
     width / height（或 left-right / top-bottom）估面积，取「不含两个标题槽、
     有不透明背景、面积最大」的那一块。找不到就返回 null（只套壳 + 标题，仍然成立）。 */
  function parsePanelStyle(html) {
    if (!html || typeof DOMParser === 'undefined') return null;
    try {
      var d = new DOMParser().parseFromString(String(html), 'text/html');
      var root = d.body.firstElementChild;
      if (!root) return null;
      var slots = root.querySelectorAll('[data-fslot]');
      /* 大标题槽本身和它的所有祖先都不算内容面板 —— 那是标题区。
         小标题槽不参与排除：它本来就该放在内容面板里，排掉会把整块白面板一起排掉。 */
      var skip = [];
      Array.prototype.slice.call(slots).forEach(function (s) {
        if (s.getAttribute('data-fslot') !== 'floorTitle') return;
        var p = s;
        while (p && p !== root) { skip.push(p); p = p.parentElement; }
      });
      function skipped(el) { return skip.indexOf(el) >= 0; }
      function opaque(el) {
        var s = el.style;
        var bgc = String(s.getPropertyValue('background-color') || '').trim();
        var bgi = String(s.getPropertyValue('background-image') || '').trim();
        var bg = String(s.getPropertyValue('background') || '').trim();
        if (/gradient|url\(/i.test(bgi) || /gradient|url\(/i.test(bg)) return true;
        function solid(v) {
          return !!v && v !== 'none' && v !== 'transparent' &&
            !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(v) &&
            !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0%?\s*\)/.test(v);
        }
        return solid(bgc) || solid(bg);
      }
      function num(el, p) {
        var v = parseFloat(el.style.getPropertyValue(p));
        return isFinite(v) ? v : 0;
      }
      function areaOf(el) {
        var w = num(el, 'width'), h = num(el, 'height');
        if (!w) { var r = num(el, 'right'); if (r) w = Math.abs(r - num(el, 'left')); }
        if (!h) { var b = num(el, 'bottom'); if (b) h = Math.abs(b - num(el, 'top')); }
        return w * h;
      }
      var best = null, bestArea = 0;
      Array.prototype.slice.call(root.querySelectorAll('*')).forEach(function (el) {
        if (el === root || skipped(el)) return;
        if (!opaque(el)) return;
        var a = areaOf(el);
        if (a > bestArea) { bestArea = a; best = el; }
      });
      if (!best) return null;
      var cs = best.style;
      var out = {};
      var bg2 = String(cs.getPropertyValue('background') || '');
      if (/gradient|url\(/i.test(bg2)) out['background-image'] = bg2;
      else if (bg2 && bg2 !== 'none' && bg2 !== 'transparent') out['background-color'] = bg2;
      var c = String(cs.getPropertyValue('background-color') || '');
      if (c && c !== 'transparent' && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(c)) out['background-color'] = c;
      var i = String(cs.getPropertyValue('background-image') || '');
      if (i && i !== 'none') out['background-image'] = i;
      var sh = String(cs.getPropertyValue('box-shadow') || '').trim();
      if (sh && sh !== 'none') out['box-shadow'] = sh;
      var box = readBox(cs);
      for (var bk in box) {
        if (Object.prototype.hasOwnProperty.call(box, bk)) out[bk] = box[bk];
      }
      /* 面板在皮里的上偏移：皮的面板是绝对定位的（如 inset:89.48px 26px 26px），
         壳自己的 padding-top 并不决定它的位置。标题就骑在这条偏移线上。
         四边偏移同时留作卡片的四周留白，套出来面板的位置才和皮一致。 */
      var boxTop = num(best, 'top');
      var boxRight = num(best, 'right');
      var boxBottom = num(best, 'bottom');
      var boxLeft = num(best, 'left');
      var ins = String(cs.getPropertyValue('inset') || '').trim();
      var ip = ins ? ins.split(/\s+/) : [];
      if (!boxTop && ip.length >= 1) boxTop = parseFloat(ip[0]);
      if (!boxRight && ip.length >= 2) boxRight = parseFloat(ip[1]);
      if (!boxBottom && ip.length >= 3) boxBottom = parseFloat(ip[2]);
      if (!boxLeft && ip.length >= 4) boxLeft = parseFloat(ip[3]);
      if (isFinite(boxTop) && boxTop > 0) out.__top = boxTop;
      if (isFinite(boxTop) && isFinite(boxLeft) &&
          (boxTop > 0 || boxLeft > 0)) {
        out.__insetPad = [
          (isFinite(boxTop) ? boxTop : 0) + 'px',
          (isFinite(boxRight) ? boxRight : 0) + 'px',
          (isFinite(boxBottom) ? boxBottom : 0) + 'px',
          (isFinite(boxLeft) ? boxLeft : 0) + 'px'
        ];
      }
      return out;
    } catch (e) { return null; }
  }

  function appendSkinShellVars(style, out) {
    var rp = style && style.replica, skins = rp && rp.skins;
    if (!skins) return;
    ['hot', 'normal'].forEach(function (ft) {
      var sk = skins[ft] || {};
      var k = skinScaleOf(sk);
      var shell = sk.shellStyle || parseShellStyle(sk.html);
      var panel = sk.panelStyle || parsePanelStyle(sk.html);
      var prefix = '--fs-' + ft + '-shell-';
      /* 壳只是整张画布（只有底色，没有描边/圆角/阴影）时，它不属于卡片：
         线框外的东西都是长图背景，卡片由里面的白面板担任。
         否则热点皮会把米色画布整块包成卡片，而且比普通皮的蓝壳更宽、左右对不齐。 */
      if (shell && panel && fsShellIsCanvas(shell)) {
        out.push(prefix + 'bgc:transparent');
        out.push(prefix + 'bgimg:none');
        out.push(prefix + 'radius:0px');
        out.push(prefix + 'border:0');
        out.push(prefix + 'shadow:none');
        out.push(prefix + 'pad:0px');
        out.push(prefix + 'padt:0px');
      } else if (shell) {
        var map = {
          'background-color': 'bgc', 'background-image': 'bgimg',
          'border-radius': 'radius', 'border': 'border',
          'box-shadow': 'shadow'
        };
        for (var p in map) {
          if (!Object.prototype.hasOwnProperty.call(map, p)) continue;
          var v = shell[p];
          if (v) out.push(prefix + map[p] + ':' + scalePx(v, k));
        }
        /* 四周留白优先取「白面板在皮里的四边偏移」：
           皮的面板是绝对定位的（inset:89px 26px 26px），壳的 padding 只是摆设，
           照抄壳 padding 会让面板的边距和上下位置都和皮对不上。 */
        var padSides = null;
        if (panel && panel.__insetPad) padSides = panel.__insetPad.slice();
        if (!padSides && shell['padding']) padSides = String(shell['padding']).split(/\s+/);
        if (padSides) {
          out.push(prefix + 'pad:' + scalePx(padSides.join(' '), k));
          /* 单独再给一个上内边距：标题胶囊要骑在面板顶边框上，
             上半个身位必须落在壳的顶部留白里（见 appendSkinTitleVars 的 title-h） */
          if (padSides[0] && !/^0(px|%)?$/.test(padSides[0])) out.push(prefix + 'padt:' + scalePx(padSides[0], k));
        }
      }
      if (panel) {
        var pfx = '--fs-' + ft + '-panel-';
        var pmap = {
          'background-color': 'bgc', 'background-image': 'bgimg',
          'border-radius': 'radius', 'border': 'border', 'box-shadow': 'shadow'
        };
        for (var q in pmap) {
          if (!Object.prototype.hasOwnProperty.call(pmap, q)) continue;
          var pv = panel[q];
          if (pv) out.push(pfx + pmap[q] + ':' + scalePx(pv, k));
        }
        if (panel['padding']) out.push(pfx + 'pad:' + scalePx(panel['padding'], k));
      }
    });
  }

  /* 画布级布局：卡片左右边距（px）。
     存在 style.replica.layout（复刻风格编辑时设置），输出成 --fs-card-inset，
     push.css 用它们改画布内边距，编辑预览与导出长图保持一致。
     画布底色一律由文稿自己的 doc.meta.canvasBg 决定，这里不再输出 --fs-canvas-bg。 */
  function appendLayoutVars(style, out) {
    var rp = style && style.replica;
    var lay = rp && rp.layout;
    if (!lay || typeof lay !== 'object') return;
    var inset = Number(lay.cardInsetX);
    if (isFinite(inset) && inset >= 0) {
      out.push('--fs-card-inset:' + Math.round(Math.max(0, Math.min(200, inset))) + 'px');
    }
  }

  function styleVars(style) {
    if (!style || !style.custom) return '';
    var t = style.tokens || {};
    var shellOnly = isShellStyle(style);
    var map = {
      page: t.page || style.surface,
      card: t.card,
      ink: t.ink,
      sub: t.sub,
      line: t.line,
      tone: t.tone || style.tone,
      accent: t.accent || style.accent
    };
    if (shellOnly) {
      /* 只换壳：外壳仍用风格色，文字色变量不输出，让卡片内部文字回落默认灰稿色 */
      map = { page: t.page || style.surface, card: t.card, line: t.line, tone: t.tone || style.tone, accent: t.accent || style.accent };
    }
    var out = [];
    for (var k in map) {
      if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
      var v = String(map[k] == null ? '' : map[k]).trim();
      if (/^#[0-9a-fA-F]{3,8}$/.test(v)) out.push('--fs-' + k + ':' + v);
    }
    /* 圆角 / 字体也走 CSS 变量，卡片外壳与正文一起换 */
    var radius = Number(style.radius);
    if (isFinite(radius) && radius >= 0) out.push('--fs-radius:' + Math.round(radius) + 'px');
    var fam = fontCss(style.fontSet === 'sans' ? '' : style.fontSet);
    if (fam) out.push('--fs-font:' + fam);
    var skin = String(style.skin || 'outline');
    if (skin === 'shadow' || skin === 'flat') out.push('--fs-skin:' + skin);
    /* 风格包：热点 / 普通楼层各自的卡片底色、标题色与标题胶囊、正文颜色与字号，
       风险提示文本框，以及头图蒙层。只输出合法的颜色 / 数值，坏值一律跳过，
       缺省时 CSS 里用 var(--fs-*, 内置默认) 兜底。 */
    var pack = style.pack && typeof style.pack === 'object' ? style.pack : null;
    if (pack) {
      var putHex = function (name, val) {
        var s = String(val == null ? '' : val).trim();
        if (/^#[0-9a-fA-F]{3,8}$/.test(s)) out.push(name + ':' + s);
      };
      var putPx = function (name, val, min, max) {
        var n = Number(val);
        if (!isFinite(n) || n <= 0) return;
        out.push(name + ':' + Math.round(Math.max(min, Math.min(max, n))) + 'px');
      };
      var ph = pack.hot && typeof pack.hot === 'object' ? pack.hot : {};
      var pn = pack.normal && typeof pack.normal === 'object' ? pack.normal : {};
      var pr = pack.risk && typeof pack.risk === 'object' ? pack.risk : {};
      /* 只换壳：卡片底色 / 标题胶囊底色 / 风险框外壳 / 头图蒙层照出，
         标题色、正文色、胶囊文字色、各字号一律不输出——内部文字保持灰稿原样。 */
      putHex('--fs-hot-bg', ph.bg);
      putHex('--fs-hot-lb', ph.titleBg);
      putHex('--fs-normal-bg', pn.bg);
      putHex('--fs-normal-lb', pn.titleBg);
      putHex('--fs-risk-bg', pr.bg);
      putHex('--fs-risk-border', pr.border);
      putHex('--fs-hero-scrim', pack.heroScrim);
      if (!shellOnly) {
        putHex('--fs-hot-h2', ph.h2Color);
        putPx('--fs-hot-h2s', ph.h2Size, 18, 72);
        putHex('--fs-hot-lbc', ph.titleColor);
        putHex('--fs-hot-body', ph.bodyColor);
        putPx('--fs-hot-bodys', ph.bodySize, 13, 44);
        putHex('--fs-normal-h2', pn.h2Color);
        putPx('--fs-normal-h2s', pn.h2Size, 18, 72);
        putHex('--fs-normal-lbc', pn.titleColor);
        putHex('--fs-normal-body', pn.bodyColor);
        putPx('--fs-normal-bodys', pn.bodySize, 13, 44);
        putHex('--fs-risk-color', pr.color);
        putPx('--fs-risk-size', pr.size, 11, 32);
      }
    }
    /* 复刻风格：标记「只换外壳」，push.css 据此把卡片内部正文/数字/图表恢复成灰稿默认色；
       同时把皮里两个标题槽的真实样式输出成变量，交给大小标题组件套用。 */
    if (shellOnly) {
      out.push('--fs-shell-only:1');
      appendSkinTitleVars(style, out);
      appendSkinShellVars(style, out);
    }
    appendLayoutVars(style, out);
    return out.join(';');
  }

  /* ============================ 风格主题（组件级联变色） ============================
     组件颜色以前全是 JS 常量（C / SERIES_COLORS / DONUT_COLORS / RADAR_COLORS），
     写成行内 style 或喂给 ECharts，CSS 变量管不到，所以「换风格」只换了外壳，图表和数字不动。
     这里把风格解析成一份主题，渲染前原地改写这几个常量对象：
     组件与图表读到的永远是当前风格的颜色，切回内置风格时整体还原。 */

  var C_DEFAULT = {};
  for (var ck in C) if (Object.prototype.hasOwnProperty.call(C, ck)) C_DEFAULT[ck] = C[ck];
  var SERIES_DEFAULT = SERIES_COLORS.slice();
  var DONUT_DEFAULT = DONUT_COLORS.slice();
  var RADAR_DEFAULT = RADAR_COLORS.slice();
  var MULTI3_DEFAULT = ['#A9C8EF', '#2F6FD0', '#E8453C'];
  var MULTI3L_DEFAULT = ['#4C86D6', '#2F6FD0', '#E8453C'];
  var CUR_THEME = null;

  function hexOr(v, def) {
    var s = String(v == null ? '' : v).trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : def;
  }

  function fill(arr, list) {
    arr.length = 0;
    for (var i = 0; i < list.length; i++) arr.push(list[i]);
    return arr;
  }

  function resolveTheme(style) {
    var t = (style && style.tokens) || {};
    var page = hexOr(t.page || style.surface, '#F5F9FF');
    var card = hexOr(t.card, '#FFFFFF');
    var ink = hexOr(t.ink, '#15203A');
    var sub = hexOr(t.sub, '#46505F');
    var line = hexOr(t.line, mix(page, ink, 0.1));
    var tone = hexOr(t.tone || style.tone, '#1B5BE0');
    var accent = hexOr(t.accent || style.accent, '#2E7CF6');

    var series = [];
    (Array.isArray(t.series) ? t.series : []).forEach(function (s) {
      var v = hexOr(s, '');
      if (v && series.indexOf(v) < 0) series.push(v);
    });
    /* 没指定序列色就按主色 / 强调色派生，保证同一套风格下图表配色协调 */
    var derived = [
      tone, accent,
      mix(tone, ink, 0.42), mix(accent, ink, 0.32),
      mix(tone, '#FFFFFF', 0.45), mix(accent, '#FFFFFF', 0.4),
      mix(ink, '#FFFFFF', 0.35), mix(ink, '#FFFFFF', 0.6)
    ];
    for (var i = 0; series.length < 8 && i < derived.length; i++) {
      if (series.indexOf(derived[i]) < 0) series.push(derived[i]);
    }

    return {
      page: page, card: card, ink: ink, sub: sub, line: line, tone: tone, accent: accent,
      radius: isFinite(Number(style.radius)) ? Math.round(Number(style.radius)) : 18,
      fontSet: String(style.fontSet || 'sans'),
      skin: String(style.skin || 'outline'),
      c: {
        ink: ink,
        ink2: sub,
        ink3: mix(sub, '#FFFFFF', 0.38),
        ink4: mix(sub, '#FFFFFF', 0.62),
        line: line,
        line2: mix(line, '#FFFFFF', 0.5),
        paper: card,
        paper2: page,
        blue: tone,
        red: accent,
        dark: ink
      },
      series: series,
      donut: [
        accent, tone,
        mix(ink, '#FFFFFF', 0.55),
        mix(tone, '#FFFFFF', 0.45),
        mix(accent, '#FFFFFF', 0.4),
        mix(tone, ink, 0.35)
      ],
      radar: [
        accent,
        mix(accent, '#FFFFFF', 0.42),
        mix(tone, '#FFFFFF', 0.55),
        tone,
        mix(tone, ink, 0.3)
      ],
      multi3: [mix(tone, '#FFFFFF', 0.5), tone, accent],
      multi3l: [mix(tone, ink, 0.18), tone, accent]
    };
  }

  /* 渲染前调用：自定义风格写入主题，其余风格还原默认配色 */
  function resetTheme() {
    for (var k in C_DEFAULT) if (Object.prototype.hasOwnProperty.call(C_DEFAULT, k)) C[k] = C_DEFAULT[k];
    fill(SERIES_COLORS, SERIES_DEFAULT);
    fill(DONUT_COLORS, DONUT_DEFAULT);
    fill(RADAR_COLORS, RADAR_DEFAULT);
    CUR_THEME = null;
    return null;
  }

  function applyResolved(th) {
    for (var k2 in th.c) if (Object.prototype.hasOwnProperty.call(th.c, k2)) C[k2] = th.c[k2];
    fill(SERIES_COLORS, th.series);
    fill(DONUT_COLORS, th.donut);
    fill(RADAR_COLORS, th.radar);
    CUR_THEME = th;
    return th;
  }

  function applyTheme(style) {
    if (!style || !style.custom) return resetTheme();
    /* 复刻风格只换外壳：不改组件文字色与图表色板，保持灰稿原样 */
    if (isShellStyle(style)) return resetTheme();
    return applyResolved(resolveTheme(style));
  }

  /* 缩略图渲染会临时换色，渲染完把之前的主题对象原样恢复（null = 默认色板） */
  function restoreTheme(th) {
    return th ? applyResolved(th) : resetTheme();
  }

  function theme() { return CUR_THEME; }

  window.PushTpl = {
    C: C,
    SERIES_COLORS: SERIES_COLORS,
    DONUT_COLORS: DONUT_COLORS,
    RADAR_COLORS: RADAR_COLORS,
    esc: esc,
    getPath: getPath,
    setPath: setPath,
    components: COMPONENTS,
    isShellStyle: isShellStyle,
    parseShellStyle: parseShellStyle,
    parsePanelStyle: parsePanelStyle,
    parseSlotStyle: parseSlotStyle,
    skinTitlePill: skinTitlePill,
    appendSkinShellVars: appendSkinShellVars,
    groups: GROUPS,
    groupOrder: GROUP_ORDER,
    shells: SHELLS,
    floorTypes: FLOOR_TYPES,
    styles: STYLES,
    loadStyles: loadStyles,
    styleVars: styleVars,
    applyTheme: applyTheme,
    restoreTheme: restoreTheme,
    theme: theme,
    resolveTheme: resolveTheme,
    presets: PRESETS,
    compMap: COMP_MAP,
    shellMap: SHELL_MAP,
    presetMap: PRESET_MAP,
    defContent: defContent,
    clone: clone,
    uid: uid,
    makeBlock: makeBlock,
    floorFromPreset: floorFromPreset,
    remapFloor: remapFloor,
    scanContent: scanContent,
    seed500: seed500,
    FONT_OPTS: FONT_OPTS,
    FONT_MAP: FONT_MAP,
    fontCss: fontCss,
    setParts: setParts,
    partCss: partCss,
    setRuns: setRuns,
    setRunsOf: setRunsOf,
    inlineHTML: inlineHTML,
    hexColor: hexColor,
    runStyle: runStyle,
    styleCss: styleCss,
    sizeOf: sizeOf,
    weightOf: weightOf,
    famTokOf: famTokOf,
    segFromHTML: segFromHTML,
    segFromNode: segFromNode,
    insertRuns: insertRuns,
    normRuns: normRuns,
    runsText: runsText
  };
})();
