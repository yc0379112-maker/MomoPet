// PS 画布 · 核心：工具、字体、文字排版（高级）、图片缓存、PSD 保真底图渲染
(function () {
  const uid = (p) => (p || 'l') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

  const BLEND_LIST = [
    ['normal', '正常'], ['multiply', '正片叠底'], ['screen', '滤色'], ['overlay', '叠加'],
    ['darken', '变暗'], ['lighten', '变亮'], ['color-dodge', '颜色减淡'], ['color-burn', '颜色加深'],
    ['linear-burn', '线性加深'], ['linear-dodge', '线性减淡'], ['darker-color', '深色'], ['lighter-color', '浅色'],
    ['hard-light', '强光'], ['soft-light', '柔光'], ['vivid-light', '亮光'], ['linear-light', '线性光'],
    ['pin-light', '点光'], ['hard-mix', '实色混合'], ['difference', '差值'], ['exclusion', '排除'],
    ['subtract', '减去'], ['divide', '划分'],
    ['hue', '色相'], ['saturation', '饱和度'], ['color', '颜色'], ['luminosity', '明度'],
  ];
  // 浏览器 canvas 原生支持的混合模式；未列出的（linear-burn / vivid-light / pin-light 等）由渲染器做像素级混合
  const BLEND_MAP = {
    normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay',
    darken: 'darken', lighten: 'lighten', 'color-dodge': 'color-dodge', 'color-burn': 'color-burn',
    'hard-light': 'hard-light', 'soft-light': 'soft-light', difference: 'difference', exclusion: 'exclusion',
    hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
    'linear-dodge': 'lighter',
  };

  // 平台内置字体 + 系统回退（交接包 9 个字体平台没有，改字时用近似字体，原稿像素不受影响）
  const FONT_LIST = [
    ['AlibabaPuHuiTi', '阿里普惠体'],
    ['SourceHanSansCN', '思源黑体'],
    ['Microsoft YaHei', '微软雅黑'],
    ['SimSun', '宋体'],
    ['SimHei', '黑体'],
    ['KaiTi', '楷体'],
    ['Arial', 'Arial'],
    ['Georgia', 'Georgia'],
  ];
  const FONT_ALIAS = {
    'AlibabaPuHuiTi-Regular': 'AlibabaPuHuiTi', 'AlibabaPuHuiTi-Medium': 'AlibabaPuHuiTi', 'AlibabaPuHuiTi-Bold': 'AlibabaPuHuiTi',
    'Alibaba-PuHuiTi-M': 'AlibabaPuHuiTi', 'AlibabaPuHuiTi-Heavy': 'AlibabaPuHuiTi',
    'SourceHanSansCN-Normal': 'SourceHanSansCN', 'SourceHanSansCN-Regular': 'SourceHanSansCN',
    'SourceHanSansCN-Medium': 'SourceHanSansCN', 'SourceHanSansCN-Bold': 'SourceHanSansCN', 'SourceHanSansCN-Heavy': 'SourceHanSansCN',
    'YouSheBiaoTiHei': 'YouSheBiaoTiHei',
  };
  function fontCss(family, bold, italic, size) {
    let fam = String(family || 'AlibabaPuHuiTi');
    fam = FONT_ALIAS[fam] || fam;
    const weight = bold ? '700' : '400';
    const style = italic ? 'italic ' : '';
    return style + weight + ' ' + size + 'px "' + fam + '", "Microsoft YaHei", "Noto Sans SC", sans-serif';
  }

  /* ---------------- 字体可用性判定（平台实际可用字体） ----------------
     平台内置：AlibabaPuHuiTi（Regular/Bold 两份 ttf）；系统字体：微软雅黑/宋体/黑体/楷体/Arial/Georgia。
     思源黑体 SourceHanSansCN、优设标题黑 YouSheBiaoTiHei 以及其它未列出的字体均视为「平台缺少」。 */
  const FONT_LABELS = {
    'AlibabaPuHuiTi': '阿里普惠体', 'Microsoft YaHei': '微软雅黑', 'SimSun': '宋体',
    'SimHei': '黑体', 'KaiTi': '楷体', 'Arial': 'Arial', 'Georgia': 'Georgia',
    'SourceHanSansCN': '思源黑体', 'YouSheBiaoTiHei': '优设标题黑',
  };
  const MISSING_FONT_FAMILIES = { 'SourceHanSansCN': 1, 'YouSheBiaoTiHei': 1 };
  const AVAILABLE_FONTS = FONT_LIST.filter(function (f) { return !MISSING_FONT_FAMILIES[f[0]]; });
  function resolveFontName(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { raw: '', family: 'AlibabaPuHuiTi', available: true, label: FONT_LABELS['AlibabaPuHuiTi'] };
    const low = s.toLowerCase();
    let fam = '';
    if (/alibaba|puhui|普惠/.test(low)) fam = 'AlibabaPuHuiTi';
    else if (/youshe|优设/.test(low)) fam = 'YouSheBiaoTiHei';
    else if (/source\s*han|思源/.test(low)) fam = 'SourceHanSansCN';
    else if (/yahei|微软雅黑/.test(low)) fam = 'Microsoft YaHei';
    else if (/kaiti|楷体/.test(low)) fam = 'KaiTi';
    else if (/simsun|宋体|song|serif/.test(low)) fam = 'SimSun';
    else if (/simhei|黑体|heiti/.test(low)) fam = 'SimHei';
    else if (/arial/.test(low)) fam = 'Arial';
    else if (/georgia/.test(low)) fam = 'Georgia';
    if (fam) {
      const available = !MISSING_FONT_FAMILIES[fam];
      return { raw: s, family: fam, available: available, label: FONT_LABELS[fam] || fam };
    }
    // 未知字体：保留原始名，替代家族回退阿里普惠体，可用性为 false
    return { raw: s, family: 'AlibabaPuHuiTi', available: false, label: s };
  }
  function isFontAvailable(family) {
    return !!resolveFontName(family).available;
  }
  function suggestFont(raw) {
    const r = resolveFontName(raw);
    if (r.available) return r.family;
    const low = String(r.raw || '').toLowerCase();
    if (/simsun|宋体|song|serif/.test(low)) return 'SimSun';
    if (/kaiti|楷体/.test(low)) return 'KaiTi';
    if (/arial/.test(low)) return 'Arial';
    if (/georgia/.test(low)) return 'Georgia';
    if (/yahei|微软雅黑/.test(low)) return 'Microsoft YaHei';
    return 'AlibabaPuHuiTi';
  }
  function fontLabel(raw) {
    const r = resolveFontName(raw);
    if (r.available || r.label) return r.label || r.family;
    return r.raw || r.family;
  }

  /* ---------------- 图片缓存 ---------------- */
  const IMG = new Map();
  const IMG_LOADING = new Map();
  function loadImage(src) {
    if (!src) return Promise.resolve(null);
    if (IMG.has(src)) return Promise.resolve(IMG.get(src));
    if (IMG_LOADING.has(src)) return IMG_LOADING.get(src);
    const p = new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => { IMG.set(src, im); IMG_LOADING.delete(src); resolve(im); };
      im.onerror = () => { IMG_LOADING.delete(src); resolve(null); };
      im.src = src;
    });
    IMG_LOADING.set(src, p);
    return p;
  }
  function getImage(src) { return src ? IMG.get(src) || null : null; }

  /* ---------------- 文字高级排版 ---------------- */
  let mctx = null;
  function measureCtx() {
    if (!mctx) {
      const c = document.createElement('canvas');
      c.width = 8; c.height = 8;
      mctx = c.getContext('2d');
    }
    return mctx;
  }
  function measureChar(ch, font) {
    const c = measureCtx();
    if (c.font !== font) c.font = font;
    return c.measureText(ch).width;
  }

  // 段内 run 样式：layer.runs = [{ n, size?, bold?, italic?, color?, font?, letterSpacing? }, ...]
  // 按 UTF-16 下标与 layer.text 对齐；无 runs 时返回 null（普通文字图层走原逻辑，行为完全兼容）
  function charRunStyles(runs, text) {
    if (!Array.isArray(runs) || !runs.length) return null;
    const n = text.length;
    if (!n) return null;
    const out = new Array(n);
    let pos = 0;
    for (let i = 0; i < runs.length && pos < n; i++) {
      const r = runs[i];
      if (!r || typeof r !== 'object') continue;
      const len = Math.max(0, Math.floor(num(r.n, 0)));
      for (let k = 0; k < len && pos < n; k++, pos++) out[pos] = r;
    }
    return pos > 0 ? out : null;
  }

  // 文字编辑后把旧 runs 的字符样式平移到新文本：公共前后缀保留原样式，新插入字符继承前一个字符样式
  function remapRuns(runs, oldText, newText) {
    if (!Array.isArray(runs) || !runs.length) return null;
    if (oldText === newText) return runs;
    const a = String(oldText == null ? '' : oldText);
    const b = String(newText == null ? '' : newText);
    const oldChar = a.length ? charRunStyles(runs, a) : null;
    const styleOf = (r) => {
      if (!r) return {};
      const s = {};
      ['size', 'bold', 'italic', 'color', 'font', 'letterSpacing'].forEach((k) => { if (r[k] !== undefined) s[k] = r[k]; });
      return s;
    };
    const out = [];
    let curKey = '';
    let curRun = null;
    const push = (r) => {
      const s = styleOf(r);
      const key = JSON.stringify(s);
      if (curRun && key === curKey) { curRun.n += 1; return; }
      curRun = Object.assign({ n: 1 }, s);
      curKey = key;
      out.push(curRun);
    };
    const max = Math.min(a.length, b.length);
    let pre = 0;
    while (pre < max && a[pre] === b[pre]) pre++;
    let suf = 0;
    while (suf < max - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    for (let i = 0; i < pre; i++) push(oldChar ? oldChar[i] : null);
    const insLen = b.length - pre - suf;
    if (insLen > 0) {
      let inherit = null;
      if (oldChar) inherit = pre > 0 ? oldChar[pre - 1] : (a.length ? oldChar[0] : null);
      for (let i = 0; i < insLen; i++) push(inherit);
    }
    for (let i = a.length - suf; i < a.length; i++) push(oldChar ? oldChar[i] : null);
    return out;
  }

  function layoutText(layer) {
    const text = String(layer.text == null ? '' : layer.text);
    const paras = text.split('\n');
    const baseSize = Math.max(1, num(layer.size, 48));
    const boxW = Math.max(1, num(layer.w, 400));
    const boxH = Math.max(1, num(layer.h, 200));
    const vertical = !!layer.vertical;
    const runArr = charRunStyles(layer.runs, text);

    // 预解析每段的字符及其 run 样式（全局 UTF-16 偏移，与 runs 对齐）
    let off = 0;
    const paraChars = paras.map((ptext) => {
      const list = [];
      if (ptext.length) {
        for (const ch of Array.from(ptext)) {
          list.push({ ch: ch, rs: runArr ? runArr[off] || null : null });
          off += ch.length;
        }
      } else {
        list.push({ ch: ' ', rs: null });
      }
      off += 1; // 段尾换行符
      return list;
    });

    function build(scale) {
      const glyphs = [];
      let y = 0;
      let maxW = 0;
      paras.forEach((ptext, pi) => {
        const ps = (layer.paraStyle && layer.paraStyle[pi]) || {};
        const size = Math.max(1, (num(ps.size, baseSize)) * scale);
        const bold = ps.bold !== undefined ? !!ps.bold : !!layer.bold;
        const italic = !!layer.italic;
        const color = ps.color || layer.color || '#111827';
        const align = ps.align || layer.align || 'left';
        const lh = Math.max(0.5, num(ps.lineHeight, num(layer.lineHeight, 1.25)));
        const ls = num(ps.letterSpacing, num(layer.letterSpacing, 0));
        const chars = paraChars[pi].map((item) => {
          const rs = item.rs;
          const csize = Math.max(1, (rs && rs.size != null ? num(rs.size, num(ps.size, baseSize)) : num(ps.size, baseSize)) * scale);
          const cbold = rs && rs.bold !== undefined ? !!rs.bold : bold;
          const citalic = rs && rs.italic !== undefined ? !!rs.italic : italic;
          const ccolor = (rs && rs.color) || color;
          const cfam = (rs && rs.font) || layer.font;
          const cls = rs && rs.letterSpacing !== undefined ? num(rs.letterSpacing, ls) : ls;
          const cfont = fontCss(cfam, cbold, citalic, csize);
          return { ch: item.ch, cw: measureChar(item.ch, cfont), size: csize, font: cfont, color: ccolor, ls: cls };
        });
        if (!vertical) {
          const lines = [[]];
          let lw = 0;
          chars.forEach((c) => {
            const w = c.cw + c.ls;
            if (lw + w > boxW + 0.5 && lines[lines.length - 1].length) {
              lines.push([]); lw = 0;
            }
            lines[lines.length - 1].push(c);
            lw += w;
          });
          lines.forEach((line, li) => {
            const sumW = line.reduce((a, c) => a + c.cw, 0);
            let lineW = sumW;
            for (let k = 0; k < line.length - 1; k++) lineW += line[k].ls;
            const lastLine = li === lines.length - 1;
            let x = 0;
            let extra = 0; // 两端对齐时单行额外字距增量
            if (align === 'center') x = (boxW - lineW) / 2;
            else if (align === 'right') x = boxW - lineW;
            else if (align === 'justify' && !lastLine && line.length > 1) {
              extra = (boxW - lineW) / (line.length - 1);
            }
            let lineSize = size;
            line.forEach((c) => {
              glyphs.push({ ch: c.ch, x: x, y: y, w: c.cw, size: c.size, font: c.font, color: c.color });
              x += c.cw + c.ls + extra;
              if (c.size > lineSize) lineSize = c.size;
            });
            maxW = Math.max(maxW, lineW);
            y += lineSize * lh;
          });
        } else {
          // 竖排：字符自上而下，列从右到左
          const colStep = size * lh;
          const maxChars = Math.max(1, Math.floor((boxH + 0.5) / Math.max(1, size + ls)));
          let col = 0;
          let row = 0;
          let colUsed = 0;
          chars.forEach((c) => {
            if (row >= maxChars) { row = 0; col++; }
            const gx = boxW - (col + 1) * colStep + (colStep - c.cw) / 2;
            const gy = row * (size + ls);
            glyphs.push({ ch: c.ch, x: gx, y: gy, w: c.cw, size: c.size, font: c.font, color: c.color });
            row++;
            colUsed = Math.max(colUsed, gy + size);
          });
          const usedCols = Math.max(1, col + 1);
          maxW = Math.max(maxW, usedCols * colStep);
          y += Math.max(colUsed, size);
        }
        if (pi < paras.length - 1) {
          y += num(ps.paragraphSpacing, num(layer.paragraphSpacing, 0));
        }
      });
      return { glyphs: glyphs, width: maxW, height: y };
    }

    let scale = 1;
    let out = build(scale);
    if (layer.autoFit && out.height > boxH) {
      for (let i = 0; i < 32 && out.height > boxH && scale > 0.18; i++) {
        scale *= 0.94;
        out = build(scale);
      }
    }
    if (!vertical && !layer.autoFit) {
      // 文本框高度随内容自动增长（保留用户设置时的最小值）
      out.height = Math.max(out.height, num(layer.h, 0));
    }
    out.scale = scale;
    return out;
  }

  function textBounds(layer) {
    const lay = layoutText(layer);
    return { x: num(layer.x, 0), y: num(layer.y, 0), w: Math.max(1, num(layer.w, 1)), h: Math.max(1, layer.autoFit ? num(layer.h, 1) : lay.height) };
  }

  /* ---------------- PSD 保真底图 ---------------- */
  function px(pt) { return pt * 300 / 72; }
  function fam(f) {
    const m = { 'Alibaba-PuHuiTi-M': 'AlibabaPuHuiTi-Medium', 'SourceHanSansCN-Heavy': 'SourceHanSansCN-Bold' };
    return m[f] || f;
  }
  function legFont(name, size, bold) {
    const b = bold === undefined ? /Bold|Heavy|Medium/.test(String(name)) : !!bold;
    return fontCss(name, b, false, size);
  }

  function stateOf(fx) {
    if (!fx.state || typeof fx.state !== 'object') fx.state = {};
    const st = fx.state;
    if (!st.edits || typeof st.edits !== 'object') st.edits = {};
    if (!st.drags || typeof st.drags !== 'object') st.drags = {};
    if (!st.hiddenT || typeof st.hiddenT !== 'object') st.hiddenT = {};
    if (!st.hiddenU || typeof st.hiddenU !== 'object') st.hiddenU = {};
    if (!st.fonts || typeof st.fonts !== 'object') st.fonts = {};
    return st;
  }

  // 加载保真底图数据：meta(JSON) + 原图 + 去字底图；L/E 组件贴图按需惰性加载
  async function loadFidelity(fx, onDirty) {
    if (!fx || !fx.metaUrl) return false;
    fx._onDirty = onDirty;
    if (fx.ready && fx.metaUrl === fx._loadedMeta && fx.origUrl === fx._loadedOrig) return true;
    fx.loading = true;
    try {
      const res = await fetch(fx.metaUrl, { cache: 'force-cache' });
      const meta = await res.json();
      fx.data = meta.data || { layers: [] };
      fx.drag = meta.drag || { units: [] };
      fx.owner = meta.owner || { owner: {}, by_top: {} };
      const [orig, nobg] = await Promise.all([loadImage(fx.origUrl), loadImage(fx.nobgUrl)]);
      fx.LAYERS = Array.isArray(fx.data.layers) ? fx.data.layers : [];
      fx.UNITS = Array.isArray(fx.drag.units) ? fx.drag.units : [];
      fx.BY = {};
      fx.LAYERS.forEach((l) => { fx.BY[l.idx] = l; });
      fx.UBY = {};
      fx.UNITS.forEach((u) => { fx.UBY[u.id] = u; });
      const cw = (fx.data.canvas && fx.data.canvas[0]) || 2481;
      const ch = (fx.data.canvas && fx.data.canvas[1]) || 3502;
      fx.W = cw; fx.H = ch;
      if (!fx.canvas) { fx.canvas = document.createElement('canvas'); }
      fx.canvas.width = cw; fx.canvas.height = ch;
      fx.imgO = orig; fx.imgN = nobg;
      fx.LIMG = fx.LIMG || {}; fx.EIMG = fx.EIMG || {};
      fx._unitLoading = fx._unitLoading || {};
      fx.ready = !!(orig && nobg);
      fx._loadedMeta = fx.metaUrl; fx._loadedOrig = fx.origUrl;
      fx.loading = false;
      stateOf(fx);
      try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (fx._onDirty) fx._onDirty(); }); } catch (e) { /* ignore */ }
      return fx.ready;
    } catch (e) {
      fx.loading = false;
      console.warn('[pscanvas] 保真底图加载失败', e);
      return false;
    }
  }

  function ensureUnitImages(fx, id) {
    if (!fx || !fx.assetsBase || fx._unitLoading[id]) return;
    const u = fx.UBY && fx.UBY[id];
    if (!u) return;
    fx._unitLoading[id] = true;
    const base = String(fx.assetsBase).replace(/\/$/, '') + '/';
    const tasks = [];
    if (!fx.LIMG[id]) tasks.push(loadImage(base + 'L' + id + '.png').then((im) => { if (im) fx.LIMG[id] = im; }));
    if (!fx.EIMG[id]) {
      // E 贴图是隐藏组件时用来挖除的；并非所有组件都有
      tasks.push(new Promise((resolve) => {
        const im = new Image();
        im.onload = () => { fx.EIMG[id] = im; resolve(); };
        im.onerror = () => resolve();
        im.src = base + 'E' + id + '.png';
      }));
    }
    Promise.all(tasks).then(() => {
      fx._unitLoading[id] = false;
      if (fx._onDirty) fx._onDirty();
    });
  }

  function renderFidelity(fx) {
    if (!fx || !fx.ready || !fx.canvas) return;
    const ctx = fx.canvas.getContext('2d');
    const W = fx.W, H = fx.H;
    const st = stateOf(fx);
    const edits = st.edits, drags = st.drags, hiddenT = st.hiddenT, hiddenU = st.hiddenU;
    const LAYERS = fx.LAYERS, UNITS = fx.UNITS, BY = fx.BY, UBY = fx.UBY, OWNER = fx.owner || {};
    const imgO = fx.imgO, imgN = fx.imgN;

    function runTexts(l) {
      return l.runs.map((r, i) => (edits[l.idx] && edits[l.idx][i] !== undefined ? edits[l.idx][i] : r.t));
    }
    function isChanged(l) {
      if (!edits[l.idx]) return false;
      const t = runTexts(l);
      return t.some((v, i) => v !== l.runs[i].t);
    }
    function unitOff(u) { return drags[u.id] || { dx: 0, dy: 0 }; }
    function textOwner(l) {
      const top = OWNER.owner ? OWNER.owner[l.idx] : undefined;
      return (top !== undefined && UBY[top]) ? UBY[top] : null;
    }
    function textOff(l) { const u = textOwner(l); return u ? unitOff(u) : { dx: 0, dy: 0 }; }
    function topChangedText(u) {
      const ids = (OWNER.by_top && OWNER.by_top[String(u.id)]) || [];
      for (let i = 0; i < ids.length; i++) {
        const l = BY[ids[i]];
        if (l && isChanged(l) && !hiddenT[l.idx]) return l;
      }
      return null;
    }
    function bandHeight(l) {
      const b = l.bands || [];
      let g = [];
      for (let i = 1; i < b.length; i++) g.push(b[i].y0 - b[i - 1].y0);
      g = g.filter((v) => v > 2).sort((a, b2) => a - b2);
      if (g.length) return g[Math.floor(g.length / 2)];
      const fs = l.runs.map((r) => px(r.s));
      const mx = Math.max.apply(null, fs.concat([1]));
      return Math.max(mx * 1.18, Math.min(l.bbox[3] - l.bbox[1], mx * 1.6));
    }
    function fontScale(l) {
      if (!textOwner(l)) return 1;
      const raw = Math.max.apply(null, (l.runs || []).map((r) => px(r.s)).concat([1]));
      const hs = ((l.bands) || []).map((b) => b.y1 - b.y0).filter((v) => v > 2);
      if (!hs.length) return 1;
      const target = Math.max.apply(null, hs) / 0.75;
      const ratio = target / raw;
      return (ratio < 0.6 || ratio > 1.5) ? ratio : 1;
    }
    function makeLines(l, texts) {
      const lines = []; let cur = []; const fs = fontScale(l);
      function flush() { if (cur.length) { lines.push(cur); cur = []; } }
      for (let i = 0; i < l.runs.length; i++) {
        const segs = String(texts[i]).split(/\r|\n/);
        for (let k = 0; k < segs.length; k++) {
          if (k > 0) flush();
          const s = segs[k];
          if (!s) continue;
          const r = l.runs[i], fp = px(r.s) * fs;
          const ov = st.fonts && st.fonts[l.idx];
          const f = ov || fam(r.f), b = ov ? /Bold|Heavy|Medium|Semibold/i.test(String(r.f || '')) : undefined, c = r.c || '#000000';
          s.split('').forEach((ch) => { cur.push({ t: ch, px: fp, f: f, b: b, c: c }); });
        }
        if (/\r|\n$/.test(l.runs[i].t || '')) flush();
      }
      flush();
      return lines;
    }
    function drawLayer(l, ox, oy) {
      ox = ox || 0; oy = oy || 0;
      const texts = runTexts(l), pb = l.patch_box;
      const x0 = l.bbox[0] - pb[0], y0 = l.bbox[1] - pb[1];
      const Wm = l.bbox[2] - l.bbox[0];
      const lines = makeLines(l, texts), h = bandHeight(l);
      const big = lines.length > (l.bands || []).length && (l.bands || []).length > 0;
      let lh = h;
      if (big) { const mx = Math.max.apply(null, l.runs.map((r) => px(r.s))); lh = Math.min(h, mx * 1.22); }
      const center = (l.paras && l.paras[0] && l.paras[0].justification === 2);
      ctx.save(); ctx.translate(pb[0] + ox, pb[1] + oy); ctx.textBaseline = 'top';
      lines.forEach((line, li) => {
        let tw = 0, mx = 0;
        line.forEach((s) => { const f = legFont(s.f, s.px, s.b); ctx.font = f; tw += ctx.measureText(s.t).width; mx = Math.max(mx, s.px); });
        let x = x0 + (center ? Math.max(0, (Wm - tw) / 2) : 0);
        const y = y0 + li * lh;
        line.forEach((s) => {
          ctx.font = legFont(s.f, s.px, s.b);
          ctx.fillStyle = s.c;
          ctx.fillText(s.t, x, y + (mx - s.px) * 0.34);
          x += ctx.measureText(s.t).width;
        });
      });
      ctx.restore();
    }
    function eraseRect(x, y, w, h) {
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.drawImage(imgN, 0, 0); ctx.restore();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(imgO, 0, 0);

    // 预加载被拖动/隐藏组件需要的贴图
    UNITS.forEach((u) => {
      const o = unitOff(u);
      if ((hiddenU[u.id] || o.dx || o.dy) && (!fx.LIMG[u.id] || !fx.EIMG[u.id])) ensureUnitImages(fx, u.id);
    });

    // 1. 原稿正文改字（不参与拖动）
    LAYERS.forEach((l) => {
      if (!isChanged(l) || hiddenT[l.idx] || textOwner(l)) return;
      const pb = l.patch_box;
      eraseRect(pb[0], pb[1], pb[2] - pb[0], pb[3] - pb[1]);
      drawLayer(l, 0, 0);
    });
    // 2. 顶层组件：拖动 + 改字
    UNITS.forEach((u) => {
      if (hiddenU[u.id]) return;
      const o = unitOff(u), b = u.box, cl = topChangedText(u);
      if (!o.dx && !o.dy) {
        if (cl) {
          const pb = cl.patch_box;
          eraseRect(pb[0], pb[1], pb[2] - pb[0], pb[3] - pb[1]);
          drawLayer(cl, 0, 0);
        }
        return;
      }
      if (fx.EIMG[u.id]) {
        ctx.save(); ctx.beginPath(); ctx.rect(b[0], b[1], b[2] - b[0], b[3] - b[1]); ctx.clip();
        ctx.drawImage(fx.EIMG[u.id], b[0], b[1]); ctx.restore();
      }
      const nx = b[0] + o.dx, ny = b[1] + o.dy;
      if (fx.LIMG[u.id]) ctx.drawImage(fx.LIMG[u.id], nx, ny);
      if (cl) {
        const pb = cl.patch_box;
        eraseRect(pb[0] + o.dx, pb[1] + o.dy, pb[2] - pb[0], pb[3] - pb[1]);
        drawLayer(cl, o.dx, o.dy);
      }
    });
    // 3. 隐藏原稿文字
    LAYERS.forEach((l) => {
      if (!hiddenT[l.idx]) return;
      const pb = l.patch_box, o = textOff(l);
      eraseRect(pb[0] + o.dx, pb[1] + o.dy, pb[2] - pb[0], pb[3] - pb[1]);
    });
    // 4. 隐藏原稿组件
    UNITS.forEach((u) => {
      if (!hiddenU[u.id] || !fx.EIMG[u.id]) return;
      const b = u.box;
      ctx.save(); ctx.beginPath(); ctx.rect(b[0], b[1], b[2] - b[0], b[3] - b[1]); ctx.clip();
      ctx.drawImage(fx.EIMG[u.id], b[0], b[1]); ctx.restore();
    });
  }

  window.PSCore = {
    uid, clamp, num, BLEND_LIST, BLEND_MAP, FONT_LIST, FONT_ALIAS, fontCss,
    AVAILABLE_FONTS, FONT_LABELS, resolveFontName, isFontAvailable, suggestFont, fontLabel,
    loadImage, getImage, measureChar,
    layoutText, textBounds, charRunStyles, remapRuns,
    px, fam, legFont, stateOf,
    loadFidelity, ensureUnitImages, renderFidelity,
  };
})();
