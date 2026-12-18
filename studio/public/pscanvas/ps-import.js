// PS 画布 · PSD / PSB 文件导入（浏览器端用 ag-psd 解析）
// 保真原则：PSD 里 Photoshop 已为每一层（含文字层、矢量形状、智能对象、图层样式）生成了预渲染像素，
// 导入时直接采用这些像素生成图片图层，保留图层树 / 显隐 / 不透明度 / 混合模式 / 剪切蒙版 / 图层蒙版；
// 只有在拿不到位图数据时才回退到文字重排 / 调整图层近似，避免与 Photoshop 打开效果不一致。
(function () {
  const Ap = window.PSApp;
  const R = window.PSRender;
  const C = window.PSCore;
  if (!Ap || !R) return;
  const $ = (id) => document.getElementById(id);

  const BLEND_MAP = {
    'normal': 'normal',
    'dissolve': 'normal',
    'pass through': 'normal',
    'darken': 'darken',
    'multiply': 'multiply',
    'color burn': 'color-burn',
    'linear burn': 'linear-burn',
    'darker color': 'darker-color',
    'lighten': 'lighten',
    'screen': 'screen',
    'color dodge': 'color-dodge',
    'linear dodge': 'linear-dodge',
    'lighter color': 'lighter-color',
    'overlay': 'overlay',
    'soft light': 'soft-light',
    'hard light': 'hard-light',
    'vivid light': 'vivid-light',
    'linear light': 'linear-light',
    'pin light': 'pin-light',
    'hard mix': 'hard-mix',
    'difference': 'difference',
    'exclusion': 'exclusion',
    'subtract': 'subtract',
    'divide': 'divide',
    'hue': 'hue',
    'saturation': 'saturation',
    'color': 'color',
    'luminosity': 'luminosity',
  };
  function mapBlend(b) {
    return BLEND_MAP[String(b || '').toLowerCase()] || 'normal';
  }

  function num(v, d) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function hex2(n) {
    const s = clamp(Math.round(n), 0, 255).toString(16);
    return s.length < 2 ? '0' + s : s;
  }
  function colorHex(c, fallback) {
    if (!c) return fallback;
    if (typeof c === 'string') return c;
    if (typeof c.r === 'number' && typeof c.g === 'number' && typeof c.b === 'number') {
      return '#' + hex2(c.r) + hex2(c.g) + hex2(c.b);
    }
    if (typeof c.k === 'number') return c.k > 50 ? '#ffffff' : '#000000';
    return fallback;
  }
  function opacityOf(layer) {
    let op = num(layer && layer.opacity, 1);
    if (op > 1) op = op / 255;
    return clamp(op, 0, 1);
  }

  /* ---------------- 像素数据（8/16/32 位）归一化 → RGBA8 ---------------- */
  function pixelMeta(pd) {
    if (!pd || !pd.data) return null;
    const w = Math.max(1, pd.width | 0);
    const h = Math.max(1, pd.height | 0);
    const n = w * h * 4;
    const src = pd.data;
    if (src.length !== n) return null;
    const tag = Object.prototype.toString.call(src);
    return {
      src: src, w: w, h: h, n: n,
      kind: tag === '[object Float32Array]' ? 'float' : (tag === '[object Uint16Array]' ? 'u16' : 'u8'),
    };
  }

  function normalizePixels(pd) {
    const m = pixelMeta(pd);
    if (!m) return null;
    const src = m.src, n = m.n;
    let out;
    if (m.kind === 'u8' && src instanceof Uint8ClampedArray) {
      out = src;
    } else {
      out = new Uint8ClampedArray(n);
      if (m.kind === 'u16') {
        for (let i = 0; i < n; i++) out[i] = (src[i] * 255 + 32767) / 65535 | 0;
      } else if (m.kind === 'float') {
        for (let i = 0; i < n; i++) {
          const v = src[i];
          out[i] = v <= 0 ? 0 : (v >= 1 ? 255 : Math.round(v * 255));
        }
      } else {
        for (let i = 0; i < n; i++) out[i] = src[i];
      }
    }
    return { data: out, w: m.w, h: m.h };
  }

  function toCanvas(imageData, canvas) {
    if (canvas && canvas.width && canvas.height) return canvas;
    const norm = normalizePixels(imageData);
    if (!norm) return null;
    let id;
    try { id = new ImageData(norm.data, norm.w, norm.h); } catch (e) { return null; }
    const c = document.createElement('canvas');
    c.width = norm.w;
    c.height = norm.h;
    c.getContext('2d').putImageData(id, 0, 0);
    return c;
  }

  function hasVisiblePixels(imageData, canvas) {
    const m = pixelMeta(imageData);
    if (m) {
      const src = m.src, n = m.n;
      const eps = m.kind === 'float' ? 1e-6 : 0;
      for (let i = 3; i < n; i += 4) {
        if (src[i] > eps) return true;
      }
      return false;
    }
    if (canvas) {
      try {
        const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < d.length; i += 4) {
          if (d[i] > 0) return true;
        }
        return false;
      } catch (e) { return true; }
    }
    return false;
  }

  function hasTransparent(imageData, canvas) {
    const m = pixelMeta(imageData);
    if (m) {
      const maxA = m.kind === 'float' ? 1 : (m.kind === 'u16' ? 65535 : 255);
      const eps = m.kind === 'float' ? 1e-4 : 0.5;
      const src = m.src, n = m.n;
      for (let i = 3; i < n; i += 4) {
        if (src[i] < maxA - eps) return true;
      }
      return false;
    }
    if (canvas) {
      try {
        const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < d.length; i += 4) {
          if (d[i] < 255) return true;
        }
        return false;
      } catch (e) { return true; }
    }
    return false;
  }

  /* ---------------- 图层蒙版：mask + realMask 合并为白色 + alpha ---------------- */
  // 返回 null（无蒙版/全白无效果）或 alpha 蒙版 canvas；全黑也返回 canvas（保留图层，只是不可见）
  function maskCanvasFor(layer, bounds, scale) {
    const parts = [];
    if (layer && layer.mask && !layer.mask.disabled) parts.push(layer.mask);
    if (layer && layer.realMask && !layer.realMask.disabled) parts.push(layer.realMask);
    if (!parts.length) return null;
    const s = scale || 1;
    const w = Math.max(1, Math.round(bounds.w * s));
    const h = Math.max(1, Math.round(bounds.h * s));
    if (w > 12000 || h > 12000) return null; // 防御异常尺寸
    const alpha = new Float32Array(w * h);
    alpha.fill(1);
    let used = false;
    let anyGap = false;
    parts.forEach((m) => {
      const def = m.defaultColor === 255 ? 255 : 0; // 蒙版矩形外默认黑(0)=隐藏 / 白(255)=可见
      const src = toCanvas(m.imageData, m.canvas);
      let ml = num(m.left, 0);
      let mt = num(m.top, 0);
      if (m.positionRelativeToLayer) {
        ml = num(layer.left, 0) + ml;
        mt = num(layer.top, 0) + mt;
      }
      const dx = Math.round((ml - bounds.left) * s);
      const dy = Math.round((mt - bounds.top) * s);
      const tmp = document.createElement('canvas');
      tmp.width = w; tmp.height = h;
      const tctx = tmp.getContext('2d');
      tctx.fillStyle = 'rgb(' + def + ',' + def + ',' + def + ')';
      tctx.fillRect(0, 0, w, h);
      if (src && src.width && src.height) {
        tctx.imageSmoothingEnabled = true;
        tctx.imageSmoothingQuality = 'high';
        if (s !== 1) tctx.drawImage(src, dx, dy, Math.max(1, Math.round(src.width * s)), Math.max(1, Math.round(src.height * s)));
        else tctx.drawImage(src, dx, dy);
      }
      let img;
      try { img = tctx.getImageData(0, 0, w, h); } catch (e) { return; }
      const d = img.data;
      const invert = !!m.invert;
      const density = typeof m.userMaskDensity === 'number' ? clamp(m.userMaskDensity, 0, 1) : 1;
      used = true;
      for (let i = 0, p = 0; p < w * h; i += 4, p++) {
        let g = d[i]; // ag-psd 蒙版解码后灰度铺在 RGB 通道
        if (invert) g = 255 - g;
        if (density < 1) g = Math.round(g * density);
        alpha[p] *= g / 255;
      }
    });
    if (!used) return null;
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const octx = out.getContext('2d');
    const img = octx.createImageData(w, h);
    const d = img.data;
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      const a = Math.round(clamp(alpha[p], 0, 1) * 255);
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = a;
      if (a < 255) anyGap = true;
    }
    if (!anyGap) return null; // 全白蒙版：无效果，跳过上传
    octx.putImageData(img, 0, 0);
    return out;
  }

  async function uploadCanvas(canvas, ctx) {
    const url = await Ap.uploadDataUrl(canvas.toDataURL('image/png'));
    ctx.uploaded = (ctx.uploaded || 0) + 1;
    if (ctx.onProgress) ctx.onProgress(ctx.uploaded);
    return url;
  }

  function scaleCanvas(src, w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  /* ---------------- 图片（像素）图层：优先使用 Photoshop 预生成位图 ---------------- */
  async function convertRaster(layer, ctx) {
    const src = toCanvas(layer.imageData, layer.canvas);
    if (!src || !src.width || !src.height) return null;
    if (!hasVisiblePixels(layer.imageData, src)) return null;

    const left0 = num(layer.left, 0);
    const top0 = num(layer.top, 0);
    const w0 = src.width;
    const h0 = src.height;
    const s = ctx.scale || 1;

    // 蒙版按缩放后尺寸生成（全黑也保留，图层照常出现在面板）
    const maskCanvas = maskCanvasFor(layer, { left: left0, top: top0, w: w0, h: h0 }, s);

    let imgCanvas = src;
    let x = left0, y = top0, w = w0, h = h0;
    if (s !== 1) {
      imgCanvas = scaleCanvas(src, w0 * s, h0 * s);
      x = left0 * s;
      y = top0 * s;
      w = imgCanvas.width;
      h = imgCanvas.height;
    }

    const url = await uploadCanvas(imgCanvas, ctx);
    let maskUrl = '';
    if (maskCanvas) maskUrl = await uploadCanvas(maskCanvas, ctx);

    const extra = {
      name: layer.name || '图层',
      x: x,
      y: y,
      w: w,
      h: h,
      src: url,
      fit: 'stretch',
      visible: !layer.hidden,
      opacity: opacityOf(layer),
      blend: mapBlend(layer.blendMode),
      clip: !!layer.clipping,
      mask: maskUrl,
    };
    const fx = convertEffects(layer, ctx);
    if (fx) extra.fx = fx;
    const fo = fillOpacityOf(layer);
    if (fo < 1) extra.fillOpacity = fo;
    return R.createLayer('image', extra);
  }

  /* ---------------- 文字图层（仅在拿不到预生成位图时回退） ---------------- */
  function mapFontName(name) {
    const n = String(name || '');
    if (/yahei|微软雅黑/i.test(n)) return 'Microsoft YaHei';
    if (/simsun|song|宋体/i.test(n)) return 'SimSun';
    if (/simhei|heiti|黑体/i.test(n)) return 'SimHei';
    if (/kaiti|楷体/i.test(n)) return 'KaiTi';
    if (/arial/i.test(n)) return 'Arial';
    if (/georgia/i.test(n)) return 'Georgia';
    if (/source\s*han|思源/i.test(n)) return 'SourceHanSansCN';
    if (/alibaba|puhui|普惠/i.test(n)) return 'AlibabaPuHuiTi';
    return 'AlibabaPuHuiTi';
  }

  function layerBoxOf(layer, srcCanvas) {
    const left = num(layer.left, 0);
    const top = num(layer.top, 0);
    let w = srcCanvas ? srcCanvas.width : 0;
    let h = srcCanvas ? srcCanvas.height : 0;
    if (!(w > 0) || !(h > 0)) {
      w = layer.right == null ? 0 : num(layer.right, 0) - left;
      h = layer.bottom == null ? 0 : num(layer.bottom, 0) - top;
    }
    return { left: left, top: top, w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
  }

  /* ---------------- 文字层：runs 展开 / 样式提取 / 位图校准 ---------------- */
  function r2(v) { return Math.round(num(v, 0) * 100) / 100; }
  function styleBoldOf(s, fname) {
    return !!s.fauxBold || /bold|heavy|black|semibold|demibold/i.test(fname || '');
  }
  function modeKey(obj, fallback) {
    let best = fallback, bn = -1;
    Object.keys(obj || {}).forEach((k) => {
      if (obj[k] > bn) { bn = obj[k]; best = k; }
    });
    return best;
  }
  // 逐字符展开 ag-psd 的 styleRuns / paragraphStyleRuns（runs 里的字段是相对顶层 style 的增量，需合并）
  function expandPsdRuns(text, base, runs) {
    const out = new Array(text.length);
    const list = Array.isArray(runs) ? runs : [];
    let pos = 0;
    for (let i = 0; i < list.length && pos < text.length; i++) {
      const r = list[i];
      if (!r || typeof r !== 'object') continue;
      const n = Math.max(0, Math.floor(num(r.length, 0)));
      const merged = Object.assign({}, base, r.style || {});
      for (let k = 0; k < n && pos < text.length; k++, pos++) out[pos] = merged;
    }
    for (; pos < text.length; pos++) out[pos] = base;
    return out;
  }

  // 墨迹分析：按行扫描 alpha，得到包围盒与逐行带（y0/y1 含端点，x0/x1 含端点）
  function analyzeInk(canvas) {
    if (!canvas || !canvas.width || !canvas.height) return null;
    const w = canvas.width, h = canvas.height;
    let data;
    try { data = canvas.getContext('2d').getImageData(0, 0, w, h).data; } catch (e) { return null; }
    const TH = 24;
    const rowHas = new Uint8Array(h);
    const rowMin = new Int32Array(h).fill(-1);
    const rowMax = new Int32Array(h).fill(-1);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      let rx0 = -1, rx1 = -1;
      let row = y * w * 4;
      for (let x = 0; x < w; x++, row += 4) {
        if (data[row + 3] > TH) {
          if (rx0 < 0) rx0 = x;
          rx1 = x;
        }
      }
      if (rx0 >= 0) {
        rowHas[y] = 1; rowMin[y] = rx0; rowMax[y] = rx1;
        if (rx0 < x0) x0 = rx0;
        if (rx1 > x1) x1 = rx1;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return null;
    const raw = [];
    let start = -1;
    for (let y = 0; y <= h; y++) {
      const on = y < h && rowHas[y];
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        let bx0 = w, bx1 = -1;
        for (let yy = start; yy < y; yy++) {
          if (rowMin[yy] >= 0 && rowMin[yy] < bx0) bx0 = rowMin[yy];
          if (rowMax[yy] > bx1) bx1 = rowMax[yy];
        }
        raw.push({ y0: start, y1: y - 1, x0: bx0, x1: bx1 });
        start = -1;
      }
    }
    // 合并 1px 的细碎断行（抗锯齿/标点），并过滤 1px 噪点
    const bands = [];
    raw.forEach((b) => {
      const last = bands[bands.length - 1];
      if (last && b.y0 - last.y1 - 1 <= 1) {
        last.y1 = b.y1;
        last.x0 = Math.min(last.x0, b.x0);
        last.x1 = Math.max(last.x1, b.x1);
      } else {
        bands.push({ y0: b.y0, y1: b.y1, x0: b.x0, x1: b.x1 });
      }
    });
    const kept = bands.filter((b) => b.y1 - b.y0 + 1 >= 2);
    const outBands = (kept.length ? kept : bands);
    return { x0: x0, y0: y0, x1: x1, y1: y1, bands: outBands };
  }

  // 用原稿位图墨迹校准实时排版几何：字号（行带高度）、行距（行带间距）、
  // 文本块宽（不误折行/按原稿折行）、x/y（与墨迹包围盒重合）
  function calibratePsdText(layer, rawCan, psd) {
    if (!C || !C.layoutText) return null;
    const targetRaw = analyzeInk(rawCan);
    if (!targetRaw) return null;
    const sx = psd.sx, sy = psd.sy;
    if (!(sx > 0) || !(sy > 0)) return null;
    const toDoc = (ink, ox, oy) => ink ? {
      x0: ink.x0 * sx + ox, y0: ink.y0 * sy + oy,
      x1: (ink.x1 + 1) * sx + ox, y1: (ink.y1 + 1) * sy + oy,
      w: (ink.x1 - ink.x0 + 1) * sx, h: (ink.y1 - ink.y0 + 1) * sy,
      bands: ink.bands.map((b) => ({
        y0: b.y0 * sy + oy, y1: (b.y1 + 1) * sy + oy,
        x0: b.x0 * sx + ox, x1: (b.x1 + 1) * sx + ox,
        h: (b.y1 - b.y0 + 1) * sy,
      })),
    } : null;
    const tgt = toDoc(targetRaw, 0, 0);
    if (!tgt || !(tgt.w > 0.5) || !(tgt.h > 0.5)) return null;
    const med = (arr) => {
      const a = arr.filter((v) => Number.isFinite(v)).sort((p, q) => p - q);
      return a.length ? a[Math.floor(a.length / 2)] : 0;
    };
    const align0 = layer.align || 'left';

    function maxFontPx() {
      let m = num(layer.size, 12);
      (layer.runs || []).forEach((r) => { if (r && r.size != null) m = Math.max(m, num(r.size, 0)); });
      return Math.max(1, m);
    }
    function renderCand() {
      const lay = C.layoutText(layer);
      if (!lay.glyphs.length) return { lay: lay, ink: null };
      const pad = maxFontPx() + 4;
      const relX = num(layer.x, 0) - psd.psdX;
      const relY = num(layer.y, 0) - psd.psdY;
      const originDocX = Math.min(0, relX) - pad;
      const originDocY = Math.min(0, relY) - pad;
      const maxRelX = relX + Math.max(num(layer.w, 1), lay.width) + pad;
      const maxRelY = relY + lay.height + pad;
      const cw = Math.max(2, Math.ceil((maxRelX - originDocX) / sx));
      const ch = Math.max(2, Math.ceil((maxRelY - originDocY) / sy));
      // 防止极端文本生成超大离屏画布
      if (cw > 6000 || ch > 12000) return { lay: lay, ink: null };
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const cx = cv.getContext('2d');
      cx.setTransform(1 / sx, 0, 0, 1 / sy, -originDocX / sx, -originDocY / sy);
      cx.textBaseline = 'top';
      cx.textAlign = 'left';
      cx.fillStyle = '#000';
      lay.glyphs.forEach((gl) => {
        cx.font = gl.font;
        cx.fillText(gl.ch, relX + gl.x, relY + gl.y);
      });
      return { lay: lay, ink: toDoc(analyzeInk(cv), originDocX, originDocY) };
    }
    function scaleSizes(f) {
      if (!(f > 0)) return;
      layer.size = Math.max(1, num(layer.size, 12) * f);
      (layer.paraStyle || []).forEach((ps) => {
        if (!ps) return;
        if (ps.size != null) ps.size = Math.max(1, num(ps.size, 12) * f);
        if (ps.letterSpacing != null) ps.letterSpacing = num(ps.letterSpacing, 0) * f;
      });
      (layer.runs || []).forEach((r) => {
        if (!r) return;
        if (r.size != null) r.size = Math.max(1, num(r.size, 12) * f);
        if (r.letterSpacing != null) r.letterSpacing = num(r.letterSpacing, 0) * f;
      });
      layer.letterSpacing = num(layer.letterSpacing, 0) * f;
    }
    function scaleLH(f) {
      if (!(f > 0)) return;
      layer.lineHeight = Math.max(0.5, num(layer.lineHeight, 1.25) * f);
      (layer.paraStyle || []).forEach((ps) => {
        if (ps) ps.lineHeight = Math.max(0.5, num(ps.lineHeight, layer.lineHeight) * f);
      });
    }

    // 1) 文本块宽度：PSD 明确折行（墨迹行数 > 原文段落数）才按行数匹配搜索折行宽度，
    //    否则取「不折行」宽度（防止浏览器回退字体略宽导致原有段落被重新折行）
    const lines = Math.max(1, layer.text.split('\n').length);
    const K = tgt.bands.length;
    const saveW = layer.w;
    layer.w = 1e6;
    let natW = 1;
    try { natW = Math.max(1, C.layoutText(layer).width); } catch (e) { natW = Math.max(1, psd.psdW); }
    layer.w = saveW;
    let boxW;
    if (K > lines && natW > tgt.w * 0.5) {
      const lo = Math.max(maxFontPx(), tgt.w * 0.7);
      const hi = natW + 2;
      const countLines = (wTry) => {
        layer.w = wTry;
        const lay = C.layoutText(layer);
        const ys = new Set();
        lay.glyphs.forEach((gl) => ys.add(Math.round(gl.y * 10)));
        return ys.size;
      };
      let bestW = 0, bestDist = Infinity, bestErr = 1e9;
      for (let i = 0; i <= 24; i++) {
        const wTry = lo + (hi - lo) * i / 24;
        const lc = countLines(wTry);
        const err = Math.abs(lc - K);
        const dist = Math.abs(wTry - Math.max(tgt.w * 1.03, maxFontPx()));
        if (err < bestErr - 0.5 || (Math.abs(err - bestErr) <= 0.5 && dist < bestDist)) {
          bestErr = err; bestDist = dist; bestW = wTry;
        }
      }
      boxW = Math.max(maxFontPx(), bestW || Math.max(psd.psdW, natW + 2));
    } else {
      boxW = Math.max(tgt.w + 1, natW + 2, maxFontPx());
    }
    layer.w = boxW;
    layer.x = psd.psdX;
    layer.y = psd.psdY;
    layer.h = Math.max(1, psd.psdH);

    let cur = renderCand();

    // 2) 字号：按行带墨迹高度中位数匹配（回退字体与 PS 字体墨高不同时也能得到视觉同大小）
    if (cur && cur.ink && cur.ink.bands.length) {
      const tgtH = med(tgt.bands.map((b) => b.h));
      const candH = med(cur.ink.bands.map((b) => b.h));
      if (tgtH > 0.5 && candH > 0.5) {
        let f = clamp(tgtH / candH, 0.7, 1.4);
        if (Math.abs(f - 1) > 0.035) {
          scaleSizes(f);
          cur = renderCand();
        }
      }
    }

    // 3) 行距：行带数量一致时按相邻行带顶边间距中位数比例缩放 lineHeight
    if (cur && cur.ink && cur.ink.bands.length >= 2 && cur.ink.bands.length === K) {
      const pitches = (bands) => {
        const arr = [];
        for (let i = 1; i < bands.length; i++) {
          const d = bands[i].y0 - bands[i - 1].y0;
          if (d > 0.5) arr.push(d);
        }
        return arr;
      };
      const tp = pitches(tgt.bands), cp = pitches(cur.ink.bands);
      if (tp.length && cp.length) {
        let f = clamp(med(tp) / Math.max(0.1, med(cp)), 0.7, 1.45);
        if (Math.abs(f - 1) > 0.02) {
          scaleLH(f);
          cur = renderCand();
        }
      }
    }

    // 4) 位置：墨迹包围盒对齐（左/右/居中按段落对齐方式取对应基准），迭代两次消除阈值偏差
    for (let it = 0; it < 2; it++) {
      if (!cur || !cur.ink) break;
      const I = cur.ink;
      let dx;
      if (align0 === 'right') dx = tgt.x1 - I.x1;
      else if (align0 === 'center') dx = ((tgt.x0 + tgt.x1) - (I.x0 + I.x1)) / 2;
      else dx = tgt.x0 - I.x0;
      const dy = tgt.y0 - I.y0;
      if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) break;
      layer.x += dx;
      layer.y += dy;
      cur = renderCand();
    }

    const finalLay = C.layoutText(layer);
    return {
      x: r2(layer.x),
      y: r2(layer.y),
      w: Math.max(1, r2(layer.w)),
      h: Math.max(1, r2(Math.max(psd.psdH, finalLay.height))),
    };
  }

  async function convertTextLayer(layer, ctx) {
    const t = layer.text;
    if (!t || !t.text) return null;
    const text = String(t.text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!text.trim()) return null;
    const sc = (ctx && ctx.scale) || 1;
    const st = t.style || {};
    const para = t.paragraphStyle || {};
    // PSD 文字层同时带 PS 渲染好的像素：默认用原始像素保证和 PS 完全一致，
    // 一旦用户编辑文字/排版，则切到可编辑文字实时重绘（releasePsdText）。
    const rawCan = toCanvas(layer.imageData, layer.canvas);
    const b = layerBoxOf(layer, rawCan);
    const tf = Array.isArray(t.transform) && t.transform.length >= 6 ? t.transform : null;
    const tfScale = tf ? Math.max(0.05, Math.hypot(num(tf[0], 1), num(tf[1], 0))) : 1;
    const fsPt = Math.max(0.1, num(st.fontSize, 12));
    const ppi = ctx.ppi || 72;
    const fname = String((st.font && st.font.name) || '');
    const rawFontNames = [];
    const noteRawFont = (n) => {
      const s = String(n || '').trim();
      if (s && rawFontNames.indexOf(s) < 0) rawFontNames.push(s);
    };
    noteRawFont(fname);
    const italicBase = !!st.fauxItalic || /italic|oblique/i.test(fname);
    const pxPerPt = (ppi / 72) * tfScale * sc;
    const defFam = mapFontName(fname);
    let rotation = 0;
    if (tf) {
      // TySh transform: [xx, xy, yx, yy, tx, ty]，由基线方向求旋转角
      const ang = (Math.atan2(num(tf[1], 0), num(tf[0], 1)) * 180) / Math.PI;
      if (Math.abs(ang) > 0.5 && Math.abs(ang) < 359.5) rotation = Math.round(ang * 100) / 100;
    }

    // —— 解析 ag-psd 逐字符样式（styleRuns / paragraphStyleRuns）——
    const charStyleArr = expandPsdRuns(text, st, t.styleRuns);
    const charParaArr = expandPsdRuns(text, para, t.paragraphStyleRuns);
    const paras = text.split('\n');
    const model = [];
    let gOff = 0;
    paras.forEach((ptext, pi) => {
      const start = gOff;
      gOff += ptext.length + 1;
      const psRaw = (start < charParaArr.length ? charParaArr[start] : null) || para || {};
      const chars = [];
      let maxSize = 0, sumLs = 0, leadingRatio = 0, headStyle = st;
      let cntBold = 0, cntItalic = 0;
      const cntColor = {}, cntFam = {}, cntSize = {};
      for (let i = 0; i < ptext.length; i++) {
        const s = charStyleArr[start + i] || st;
        if (i === 0) headStyle = s;
        const fnRaw = String((s.font && s.font.name) || fname || '');
        noteRawFont(fnRaw);
        const fs = Math.max(0.1, num(s.fontSize, fsPt));
        const sz = Math.max(1, fs * pxPerPt);
        const bd = styleBoldOf(s, fnRaw);
        const it = !!s.fauxItalic || /italic|oblique/i.test(fnRaw);
        const col = colorHex(s.fillColor, '#111827');
        const tr = num(s.tracking, 0);
        const ls = tr ? sz * tr / 1000 : 0;
        const fam = mapFontName(fnRaw);
        chars.push({ size: sz, bold: bd, italic: it, color: col, font: fam, letterSpacing: ls });
        if (s.autoLeading === false && num(s.leading, 0) > 0) {
          const lr = num(s.leading, 0) / fs;
          if (lr >= 0.5 && lr <= 5) leadingRatio = lr;
        }
        if (sz > maxSize) maxSize = sz;
        sumLs += ls;
        if (bd) cntBold++;
        if (it) cntItalic++;
        cntColor[col] = (cntColor[col] || 0) + 1;
        cntFam[fam] = (cntFam[fam] || 0) + 1;
        const ks = sz.toFixed(1);
        cntSize[ks] = (cntSize[ks] || 0) + 1;
      }
      if (!chars.length) {
        const s = headStyle || st;
        const fnRaw = String((s.font && s.font.name) || fname || '');
        noteRawFont(fnRaw);
        const fs = Math.max(0.1, num(s.fontSize, fsPt));
        const sz = Math.max(1, fs * pxPerPt);
        const fam = mapFontName(fnRaw);
        const tr = num(s.tracking, 0);
        const ls = tr ? sz * tr / 1000 : 0;
        const col = colorHex(s.fillColor, '#111827');
        chars.push({ size: sz, bold: styleBoldOf(s, fnRaw), italic: false, color: col, font: fam, letterSpacing: ls });
        maxSize = sz; sumLs = ls;
        cntColor[col] = 1; cntFam[fam] = 1; cntSize[sz.toFixed(1)] = 1;
      }
      let lh = leadingRatio;
      if (!lh) {
        const al = num(psRaw.autoLeading, 0);
        lh = (al >= 0.5 && al <= 5) ? al : 1.2;
      }
      lh = clamp(lh, 0.5, 5);
      const j = String(psRaw.justification || '').toLowerCase();
      let align = 'left';
      if (j.indexOf('right') >= 0) align = 'right';
      else if (j.indexOf('center') >= 0 || j.indexOf('centre') >= 0) align = 'center';
      else if (j.indexOf('justif') >= 0) align = 'justify';
      const cnt = chars.length;
      model.push({
        align: align,
        lineHeight: lh,
        size: maxSize, // 段落行推进按段内最大字号；逐字符真实字号由 runs 承载
        letterSpacing: sumLs / Math.max(1, cnt),
        bold: cntBold * 2 >= cnt,
        italic: cntItalic * 2 >= cnt,
        color: modeKey(cntColor, colorHex(st.fillColor, '#111827')),
        font: modeKey(cntFam, defFam),
        spaceAfter: Math.max(0, num(psRaw.spaceAfter, 0) * pxPerPt),
        spaceBefore: Math.max(0, num(psRaw.spaceBefore, 0) * pxPerPt),
        chars: chars,
      });
    });

    // 段落样式：段间距 = 本段 spaceAfter + 下一段 spaceBefore（layoutText 只支持段后间距）
    const paraStyle = model.map((m, pi) => {
      const next = model[pi + 1];
      const gap = m.spaceAfter + (next ? next.spaceBefore : 0);
      return {
        align: m.align,
        lineHeight: r2(m.lineHeight),
        size: r2(m.size),
        letterSpacing: r2(m.letterSpacing),
        paragraphSpacing: r2(gap),
        bold: !!m.bold,
        color: m.color,
      };
    });

    // 段内 runs（对全文 UTF-16 下标，含 '\n'；只记录相对段落样式的差异无必要，逐字符完整记录并压缩合并）
    const runs = [];
    const pushRun = (cs) => {
      const size = r2(cs.size);
      const ls = r2(cs.letterSpacing);
      const last = runs[runs.length - 1];
      if (last && last.size === size && last.bold === !!cs.bold && last.italic === !!cs.italic &&
        last.color === cs.color && last.font === cs.font && last.letterSpacing === ls) {
        last.n += 1;
        return;
      }
      runs.push({ n: 1, size: size, bold: !!cs.bold, italic: !!cs.italic, color: cs.color, font: cs.font, letterSpacing: ls });
    };
    model.forEach((m, pi) => {
      m.chars.forEach((cs) => pushRun(cs));
      if (pi < model.length - 1) pushRun(m.chars[0]);
    });

    // 基础属性取全文字符众数，保证属性面板与无 runs 回退显示一致
    const all = [];
    model.forEach((m) => m.chars.forEach((cs) => all.push(cs)));
    const baseColorC = {}, baseFamC = {}, baseSizeC = {};
    let bBold = 0, bItalic = 0, bLs = 0;
    all.forEach((cs) => {
      if (cs.bold) bBold++;
      if (cs.italic) bItalic++;
      baseColorC[cs.color] = (baseColorC[cs.color] || 0) + 1;
      baseFamC[cs.font] = (baseFamC[cs.font] || 0) + 1;
      const k = cs.size.toFixed(1);
      baseSizeC[k] = (baseSizeC[k] || 0) + 1;
      bLs += cs.letterSpacing;
    });
    const nAll = Math.max(1, all.length);
    const baseSize = Math.max(1, num(modeKey(baseSizeC, '12'), 12));
    const baseFont = modeKey(baseFamC, defFam);
    const baseBold = bBold * 2 >= all.length;
    const baseItalic = italicBase || bItalic * 2 >= all.length;
    const baseColor = modeKey(baseColorC, colorHex(st.fillColor, '#111827'));
    const baseLS = bLs / nAll;
    const baseAlign = model[0] ? model[0].align : 'left';
    const baseLH = model[0] ? model[0].lineHeight : 1.25;

    const isVertical = t.orientation === 'vertical';
    const psdX = b.left * sc, psdY = b.top * sc;
    const psdW = Math.max(1, Math.round(b.w * sc)), psdH = Math.max(1, Math.round(b.h * sc));
    const hasBmp = !!(rawCan && rawCan.width > 1 && rawCan.height > 1 && hasVisiblePixels(layer.imageData, layer.canvas));
    const useBmp = hasBmp && psdW > 1 && psdH > 1;

    const work = {
      type: 'text', text: text, font: baseFont, size: baseSize, bold: baseBold, italic: baseItalic,
      color: baseColor, align: baseAlign, letterSpacing: baseLS, lineHeight: baseLH,
      paragraphSpacing: paraStyle[0] ? paraStyle[0].paragraphSpacing : 0,
      paraStyle: paraStyle, runs: runs, vertical: isVertical, autoFit: false,
      x: psdX, y: psdY, w: Math.max(1, psdW), h: Math.max(1, psdH),
    };

    // 计算实时排版的默认几何（无位图 / 旋转 / 竖排时回退）
    const natW = (function () {
      if (!C || !C.layoutText) return Math.max(baseSize * 4, psdW);
      const sw = work.w;
      work.w = 1e6;
      let ww = psdW;
      try { ww = Math.max(1, C.layoutText(work).width); } catch (e) { ww = psdW; }
      work.w = sw;
      return ww;
    })();
    const metaBoxW = Math.max(natW + 2, psdW, baseSize);
    let editBox = null;
    if (useBmp && !isVertical && Math.abs(rotation) < 0.5) {
      const cal = calibratePsdText(work, rawCan, {
        psdX: psdX, psdY: psdY, psdW: psdW, psdH: psdH,
        sx: rawCan.width ? psdW / rawCan.width : 1,
        sy: rawCan.height ? psdH / rawCan.height : 1,
      });
      if (cal) {
        editBox = { x: cal.x, y: cal.y, w: cal.w, h: cal.h, rotation: rotation };
      }
    }
    if (!editBox) {
      if (useBmp) {
        work.x = psdX; work.y = psdY; work.w = metaBoxW; work.h = psdH;
        let lhOut = psdH;
        try { if (C && C.layoutText) lhOut = Math.max(psdH, C.layoutText(work).height); } catch (e) { lhOut = psdH; }
        editBox = { x: psdX, y: psdY, w: metaBoxW, h: Math.max(1, lhOut), rotation: rotation };
      } else {
        work.x = psdX; work.y = psdY - baseSize * 0.12;
        work.w = metaBoxW; work.h = Math.max(baseSize * baseLH * Math.max(1, paras.length), metaBoxW * 0.1, 1);
      }
    }

    let bmpUrl = '';
    if (useBmp) bmpUrl = await uploadCanvas(rawCan, ctx);
    const extra = {
      name: layer.name || '文字图层',
      x: useBmp ? psdX : work.x,
      y: useBmp ? psdY : work.y,
      w: useBmp ? psdW : Math.max(1, work.w),
      h: useBmp ? psdH : Math.max(1, work.h),
      text: text,
      font: work.font,
      size: work.size,
      bold: work.bold,
      italic: work.italic,
      color: work.color,
      align: work.align,
      letterSpacing: r2(work.letterSpacing),
      lineHeight: r2(work.lineHeight),
      paragraphSpacing: work.paragraphSpacing,
      paraStyle: work.paraStyle,
      runs: work.runs,
      vertical: isVertical,
      autoFit: false,
      visible: !layer.hidden,
      opacity: opacityOf(layer),
      blend: mapBlend(layer.blendMode),
      clip: !!layer.clipping,
      rotation: useBmp ? 0 : rotation,
    };
    if (fname || rawFontNames.length) {
      extra.psdFontRaw = fname || rawFontNames[0] || '';
      extra.psdFontsRaw = rawFontNames.slice();
    }
    if (useBmp && bmpUrl) {
      extra.psdSrc = bmpUrl;
      extra.editBox = editBox;
    }
    const fillOp = fillOpacityOf(layer);
    if (fillOp < 1) extra.fillOpacity = fillOp;
    if (layer.mask || layer.realMask) {
      const mb = useBmp
        ? { left: b.left, top: b.top, w: b.w, h: b.h }
        : { left: work.x / sc, top: work.y / sc, w: work.w / sc, h: work.h / sc };
      const mc = maskCanvasFor(layer, mb, sc);
      if (mc) extra.mask = await uploadCanvas(mc, ctx);
    }
    const fx = convertEffects(layer, ctx);
    if (fx) extra.fx = fx;
    return R.createLayer('text', extra);
  }

  /* ---------------- 图层样式（effects）→ 渲染器 fx ---------------- */
  function colorCss(c) {
    if (!c) return '#000000';
    const r = clamp(Math.round(num(c.r, 0)), 0, 255);
    const g = clamp(Math.round(num(c.g, 0)), 0, 255);
    const b = clamp(Math.round(num(c.b, 0)), 0, 255);
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  function lenOf(u) {
    if (u == null) return 0;
    if (typeof u === 'number') return u;
    return num(u.value, 0);
  }
  function arrOf(v) { return Array.isArray(v) ? v : (v ? [v] : []); }
  function normGradient(g, scale, reverse) {
    if (!g) return null;
    const stops = arrOf(g.colorStops).map((s) => ({
      t: clamp(num(s.location, 0), 0, 1),
      color: colorCss(s.color),
    })).sort((a, b) => a.t - b.t);
    if (!stops.length) return null;
    const opStops = arrOf(g.opacityStops).map((s) => ({
      t: clamp(num(s.location, 0), 0, 1),
      o: clamp(num(s.opacity, 1), 0, 1),
    })).sort((a, b) => a.t - b.t);
    let type = 'linear';
    const gt = String(g.type || '').toLowerCase();
    if (gt.indexOf('radial') >= 0) type = 'radial';
    else if (gt.indexOf('angle') >= 0) type = 'angle';
    else if (gt.indexOf('reflected') >= 0) type = 'reflected';
    else if (gt.indexOf('diamond') >= 0) type = 'diamond';
    return {
      type: type,
      reverse: !!reverse,
      scale: num(scale, 1) || 1,
      stops: stops,
      opacityStops: opStops,
    };
  }
  function convertEffects(layer, ctx) {
    const e = layer.effects;
    if (!e || e.disabled) return null;
    const base = ctx && ctx.scale ? ctx.scale : 1;
    const fs = num(e.scale, 1) > 0 ? num(e.scale, 1) : 1;
    const s = base * fs;
    const out = {};
    let any = false;
    const shadowsOf = (list) => arrOf(list).filter((x) => x && x.enabled !== false).map((d) => ({
      blend: mapBlend(d.blendMode),
      color: colorCss(d.color),
      opacity: clamp(num(d.opacity, 0.75), 0, 1),
      angle: num(d.angle, 120),
      distance: lenOf(d.distance) * s,
      size: lenOf(d.size) * s,
      layerConceals: d.layerConceals !== false,
    }));
    const ds = shadowsOf(e.dropShadow);
    if (ds.length) { out.dropShadow = ds; any = true; }
    const is = shadowsOf(e.innerShadow);
    if (is.length) { out.innerShadow = is; any = true; }
    const glowsOf = (list) => arrOf(list).filter((x) => x && x.enabled !== false).map((g) => ({
      blend: mapBlend(g.blendMode),
      color: colorCss(g.color),
      opacity: clamp(num(g.opacity, 0.75), 0, 1),
      size: lenOf(g.size) * s,
      source: g.source,
    }));
    const og = glowsOf(e.outerGlow);
    if (og.length) { out.outerGlow = og; any = true; }
    const ig = glowsOf(e.innerGlow);
    if (ig.length) { out.innerGlow = ig; any = true; }
    const sf = arrOf(e.solidFill).filter((x) => x && x.enabled !== false).map((f) => ({
      blend: mapBlend(f.blendMode),
      color: colorCss(f.color),
      opacity: clamp(num(f.opacity, 1), 0, 1),
    }));
    if (sf.length) { out.solidFill = sf; any = true; }
    const go = [];
    arrOf(e.gradientOverlay).forEach((g) => {
      if (!g || g.enabled === false) return;
      const ng = normGradient(g.gradient, num(g.scale, 1), !!g.reverse);
      if (!ng) return;
      ng.blend = mapBlend(g.blendMode);
      ng.opacity = clamp(num(g.opacity, 1), 0, 1);
      ng.angle = num(g.angle, 90);
      const off = g.offset || {};
      ng.offset = { x: num(off.x, 0) * base, y: num(off.y, 0) * base };
      go.push(ng);
    });
    if (go.length) { out.gradientOverlay = go; any = true; }
    const st = arrOf(e.stroke).filter((x) => x && x.enabled !== false).map((x) => ({
      blend: mapBlend(x.blendMode),
      color: colorCss(x.color),
      opacity: clamp(num(x.opacity, 1), 0, 1),
      size: lenOf(x.size) * s,
      position: String(x.position || 'outside').toLowerCase(),
      fillType: x.fillType,
    }));
    if (st.length) { out.stroke = st; any = true; }
    return any ? out : null;
  }

  function fillOpacityOf(layer) {
    let f = layer && layer.fillOpacity;
    if (typeof f !== 'number' || !Number.isFinite(f)) return 1;
    if (f > 1) f = f / 255;
    return clamp(f, 0, 1);
  }

  /* ---------------- 兜底层：无位图/不支持类型也保留图层 ---------------- */
  async function placeholderLayer(layer, ctx) {
    const s = ctx.scale || 1;
    const src = toCanvas(layer.imageData, layer.canvas);
    const left = num(layer.left, 0);
    const top = num(layer.top, 0);
    let w = src && src.width ? src.width : (layer.right == null ? 0 : num(layer.right, 0) - left);
    let h = src && src.height ? src.height : (layer.bottom == null ? 0 : num(layer.bottom, 0) - top);
    if (!(w > 0)) w = 1;
    if (!(h > 0)) h = 1;
    const maskCanvas = maskCanvasFor(layer, { left: left, top: top, w: w, h: h }, s);
    let maskUrl = '';
    if (maskCanvas) maskUrl = await uploadCanvas(maskCanvas, ctx);
    const extra = {
      name: layer.name || '图层',
      x: left * s,
      y: top * s,
      w: w * s,
      h: h * s,
      src: '',
      fit: 'stretch',
      visible: !layer.hidden,
      opacity: opacityOf(layer),
      blend: mapBlend(layer.blendMode),
      clip: !!layer.clipping,
      mask: maskUrl,
    };
    const fx = convertEffects(layer, ctx);
    if (fx) extra.fx = fx;
    const fo = fillOpacityOf(layer);
    if (fo < 1) extra.fillOpacity = fo;
    return R.createLayer('image', extra);
  }

  /* ---------------- 调整图层 ---------------- */
  async function convertAdjustment(layer, ctx) {
    const a = layer.adjustment;
    if (!a || !a.type) return null;
    const adj = { brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, invert: 0, sepia: 0, grayscale: 0, type: String(a.type) };
    const params = {};
    const t = String(a.type);
    if (t === 'brightness/contrast') {
      adj.brightness = 100 + num(a.brightness, 0);
      adj.contrast = 100 + num(a.contrast, 0);
      params.brightness = num(a.brightness, 0);
      params.contrast = num(a.contrast, 0);
      params.useLegacy = !!a.useLegacy;
    } else if (t === 'levels') {
      params.channels = arrOf(a.channels).map((c) => ({
        shadowInput: num(c.shadowInput, 0),
        highlightInput: num(c.highlightInput, 255),
        shadowOutput: num(c.shadowOutput, 0),
        highlightOutput: num(c.highlightOutput, 255),
        midtoneInput: num(c.midtoneInput, 1),
      }));
    } else if (t === 'curves') {
      params.channels = arrOf(a.channels).map((ch) => arrOf(ch).map((p) => ({ input: num(p.input, 0), output: num(p.output, 0) })));
    } else if (t === 'exposure') {
      params.exposure = num(a.exposure, 0);
      params.offset = num(a.offset, 0);
      params.gamma = num(a.gamma, 1);
    } else if (t === 'hue/saturation') {
      const m = a.master || {};
      adj.hue = num(m.hue, 0);
      adj.saturation = 100 + num(m.saturation, 0);
      params.hue = num(m.hue, 0);
      params.saturation = num(m.saturation, 0);
      params.lightness = num(m.lightness, 0);
      params.colorize = !!a.colorize;
      if (a.colorization) {
        params.colorization = {
          hue: num(a.colorization.hue, 0),
          saturation: num(a.colorization.saturation, 0),
          lightness: num(a.colorization.lightness, 0),
        };
      }
    } else if (t === 'vibrance') {
      adj.saturation = 100 + num(a.saturation, 0);
      params.vibrance = num(a.vibrance, 0);
      params.saturation = num(a.saturation, 0);
    } else if (t === 'color balance') {
      params.shadows = a.shadows || {};
      params.midtones = a.midtones || {};
      params.highlights = a.highlights || {};
      params.preserveLuminosity = a.preserveLuminosity !== false;
    } else if (t === 'black & white') {
      ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'].forEach((k) => { params[k] = num(a[k], 0); });
      params.useTint = !!a.useTint;
      if (a.tintColor) params.tintColor = colorCss(a.tintColor);
    } else if (t === 'photo filter') {
      params.density = num(a.density, 0.25);
      params.preserveLuminosity = a.preserveLuminosity !== false;
      params.color = a.color ? { l: num(a.color.l, 0), a: num(a.color.a, 0), b: num(a.color.b, 0) } : null;
    } else if (t === 'channel mixer') {
      params.monochrome = !!a.monochrome;
      const conv = (m) => ({ red: num(m && m.red, 0), green: num(m && m.green, 0), blue: num(m && m.blue, 0), constant: num(m && m.constant, 0) });
      params.gray = a.gray ? conv(a.gray) : null;
      params.red = a.red ? conv(a.red) : null;
      params.green = a.green ? conv(a.green) : null;
      params.blue = a.blue ? conv(a.blue) : null;
    } else if (t === 'invert') {
      // 无参数
    } else if (t === 'posterize') {
      params.levels = num(a.levels, 4);
    } else if (t === 'threshold') {
      params.level = num(a.level, 128);
    } else if (t === 'gradient map') {
      const g = normGradient(a, 1, !!a.reverse);
      if (g) params.gradient = g;
    } else if (t === 'selective color') {
      params.method = a.method;
      params.colors = a.colors || null;
    }
    adj.params = params;
    const extra = {
      name: layer.name || '调整图层',
      adjust: adj,
      visible: !layer.hidden,
      opacity: opacityOf(layer),
      blend: mapBlend(layer.blendMode),
      clip: !!layer.clipping,
    };
    if (ctx && (layer.mask || layer.realMask)) {
      const mc = maskCanvasFor(layer, { left: 0, top: 0, w: ctx.psdW, h: ctx.psdH }, ctx.scale || 1);
      if (mc) extra.mask = await uploadCanvas(mc, ctx);
    }
    return R.createLayer('adjustment', extra);
  }

  /* ---------------- 递归转换 ---------------- */
  async function convertLayer(layer, ctx) {
    if (!layer) return null;
    if (layer.sectionDivider && layer.sectionDivider.type === 3) return null;

    if (Array.isArray(layer.children)) {
      const kids = [];
      // ag-psd 的 children 为自下而上，与 doc.layers 约定一致，直接按顺序转换（不能反转）
      for (let i = 0; i < layer.children.length; i++) {
        const l = await convertLayer(layer.children[i], ctx);
        if (l) kids.push(l);
      }
      let maskUrl = '';
      if (layer.mask || layer.realMask) {
        const mc = maskCanvasFor(layer, { left: 0, top: 0, w: ctx.psdW, h: ctx.psdH }, ctx.scale || 1);
        if (mc) maskUrl = await uploadCanvas(mc, ctx);
      }
      const pt = String(layer.blendMode || '').toLowerCase() === 'pass through';
      const extra = {
        name: layer.name || '图层组',
        children: kids,
        expanded: true,
        visible: !layer.hidden,
        opacity: opacityOf(layer),
        blend: pt ? 'pass-through' : mapBlend(layer.blendMode),
        clip: !!layer.clipping,
        mask: maskUrl,
      };
      const fx = convertEffects(layer, ctx);
      if (fx) extra.fx = fx;
      return R.createLayer('group', extra);
    }

    // 文字图层必须保留为可编辑文字层（PSD 同时带预渲染位图，不能优先转成图片层）
    if (layer.text && layer.text.text) {
      const tl = await convertTextLayer(layer, ctx);
      if (tl) return tl;
    }
    const hasBitmap = !!(layer.imageData || layer.canvas);
    if (hasBitmap) {
      const rl = await convertRaster(layer, ctx);
      if (rl) return rl;
    }
    if (layer.adjustment) {
      const al = await convertAdjustment(layer, ctx);
      if (al) return al;
    }
    // 兜底：任何图层都保留（名称/层级/顺序/显隐/混合/蒙版），不再丢层
    return placeholderLayer(layer, ctx);
  }

  function resolutionPpi(psd) {
    try {
      const r = psd.imageResources && psd.imageResources.resolutionInfo;
      if (!r) return 72;
      let ppi = num(r.horizontalResolution, 0);
      if (!(ppi > 0)) ppi = num(r.verticalResolution, 0);
      if (!(ppi > 0)) return 72;
      const unit = r.horizontalResolutionUnit;
      if (unit === 1 || ppi < 20) ppi = ppi * 2.54;
      if (ppi < 20 || ppi > 2400) return 72;
      return ppi;
    } catch (e) {
      return 72;
    }
  }

  function compositeThumb(canvas) {
    if (!canvas || !canvas.width || !canvas.height) return '';
    try {
      const s = Math.min(1, 640 / canvas.width, 400 / canvas.height);
      const w = Math.max(1, Math.round(canvas.width * s));
      const h = Math.max(1, Math.round(canvas.height * s));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.82);
    } catch (e) {
      return '';
    }
  }

  let busy = false;

  async function importPsdFile(file) {
    if (busy) { Ap.toast('正在导入 PSD，请稍候…'); return; }
    if (!file) return;
    if (!window.agPsd || !window.agPsd.readPsd) {
      Ap.toast('PSD 解析库未加载，请刷新页面重试');
      return;
    }
    busy = true;
    const maskEl = $('loadingMask');
    const oldText = maskEl ? maskEl.textContent : '';
    const setStatus = (t) => {
      if (maskEl) { maskEl.textContent = t; maskEl.style.display = 'flex'; }
    };
    const restoreMask = () => {
      if (maskEl) {
        maskEl.textContent = oldText || '正在加载 PSD 保真底图…';
        maskEl.style.display = 'none';
      }
    };
    try {
      setStatus('正在读取 PSD 文件…');
      const buf = await file.arrayBuffer();
      if (!buf || buf.byteLength < 26) throw new Error('文件内容为空或已损坏');
      const u8 = new Uint8Array(buf, 0, 4);
      const sig = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
      if (sig !== '8BPS') throw new Error('不是有效的 PSD / PSB 文件（文件头校验失败）');
      await new Promise((r) => setTimeout(r, 40));
      setStatus('正在解析 PSD 图层…');
      const psd = window.agPsd.readPsd(buf, {
        useImageData: true,
        skipThumbnail: true,
        skipLinkedFilesData: true,
      });
      if (!psd || !psd.width || !psd.height) throw new Error('PSD 缺少画布尺寸');
      const psdW = Math.max(1, Math.round(psd.width));
      const psdH = Math.max(1, Math.round(psd.height));
      const scale = Math.min(1, 8000 / Math.max(psdW, psdH));
      const docW = Math.max(64, Math.round(psdW * scale));
      const docH = Math.max(64, Math.round(psdH * scale));
      const composite = toCanvas(psd.imageData, psd.canvas);
      const bg = composite && hasTransparent(psd.imageData, psd.canvas) ? 'transparent' : '#ffffff';
      const ppi = resolutionPpi(psd);
      const doc = { version: 1, width: docW, height: docH, bg: bg, fidelity: null, layers: [] };
      const ctx = {
        ppi: ppi,
        scale: scale,
        psdW: psdW,
        psdH: psdH,
        uploaded: 0,
        onProgress: (n) => setStatus('正在写入图层素材（已上传 ' + n + ' 张）…'),
      };
      // ag-psd 的 psd.children 为自下而上，与 doc.layers 约定一致，直接按顺序转换（不能反转）
      const list = Array.isArray(psd.children) ? psd.children : [];
      for (let i = 0; i < list.length; i++) {
        setStatus('正在转换图层 ' + (i + 1) + ' / ' + list.length + (list[i] && list[i].name ? '：' + list[i].name : '') + '…');
        const l = await convertLayer(list[i], ctx);
        if (l) doc.layers.push(l);
      }
      if (!doc.layers.length && composite) {
        setStatus('正在导入合成图…');
        const url = await uploadCanvas(composite, ctx);
        doc.layers.push(R.createLayer('image', {
          name: 'PSD 合成图',
          x: 0, y: 0, w: docW, h: docH,
          src: url, fit: 'stretch',
        }));
      }
      if (!doc.layers.length) throw new Error('PSD 中没有可导入的图层或合成图');
      const thumb = compositeThumb(composite);
      setStatus('正在保存为画布项目…');
      const baseName = String(file.name || 'PSD 画布').replace(/\.(psd|psb)$/i, '').trim() || 'PSD 画布';
      const res = await fetch('/api/pscanvas/project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: baseName.slice(0, 60), doc: doc, thumb: thumb }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '保存项目失败');
      const modal = $('projectsModal');
      if (modal) modal.classList.remove('on');
      await Ap.loadProject(data.project.id);
      restoreMask();
      Ap.toast('已导入 PSD：' + baseName + '（' + doc.layers.length + ' 个顶层图层）');
    } catch (e) {
      console.error('[ps-import]', e);
      restoreMask();
      Ap.toast('PSD 导入失败：' + String((e && e.message) || e));
    } finally {
      busy = false;
    }
  }

  /* ---------------- 通用图片导入（JPG / PNG / WebP / GIF / BMP / SVG / AVIF） ---------------- */
  const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|ico)$/i;

  function readFileDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('读取文件失败'));
      fr.readAsDataURL(file);
    });
  }

  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('浏览器无法解码该图片'));
      im.src = src;
    });
  }

  function svgDimsFromDataUrl(dataUrl) {
    try {
      const m = /^data:image\/svg\+xml(;[^,]*)?,([\s\S]*)$/i.exec(dataUrl);
      if (!m) return null;
      let txt = m[2];
      if (/;base64/i.test(m[1] || '')) txt = decodeURIComponent(escape(atob(txt)));
      else txt = decodeURIComponent(txt);
      const vb = /viewBox\s*=\s*["']([^"']+)["']/i.exec(txt);
      if (vb) {
        const p = vb[1].trim().split(/[\s,]+/).map(Number);
        if (p.length === 4 && p[2] > 0 && p[3] > 0) return { w: p[2], h: p[3] };
      }
      const tag = /<svg[^>]*>/i.exec(txt);
      if (tag) {
        const wm = /\swidth\s*=\s*["']([\d.]+)/i.exec(tag[0]);
        const hm = /\sheight\s*=\s*["']([\d.]+)/i.exec(tag[0]);
        if (wm && hm && Number(wm[1]) > 0 && Number(hm[1]) > 0) return { w: Number(wm[1]), h: Number(hm[1]) };
      }
    } catch (e) {}
    return null;
  }

  function projectThumb(canvas) {
    try {
      const s = Math.min(1, 640 / canvas.width, 400 / canvas.height);
      const w = Math.max(1, Math.round(canvas.width * s));
      const h = Math.max(1, Math.round(canvas.height * s));
      const t = document.createElement('canvas');
      t.width = w; t.height = h;
      const tx = t.getContext('2d');
      tx.fillStyle = '#ffffff';
      tx.fillRect(0, 0, w, h);
      tx.imageSmoothingQuality = 'high';
      tx.drawImage(canvas, 0, 0, w, h);
      return t.toDataURL('image/jpeg', 0.82);
    } catch (e) {
      return '';
    }
  }

  async function importImageFile(file) {
    if (busy) { Ap.toast('正在导入，请稍候…'); return; }
    if (!file) return;
    const okType = /^image\//i.test(file.type || '') || IMAGE_EXT_RE.test(file.name || '');
    if (!okType) { Ap.toast('请选择 JPG / PNG / WebP / GIF / BMP / SVG / AVIF 等图片文件'); return; }
    busy = true;
    const maskEl = $('loadingMask');
    const oldText = maskEl ? maskEl.textContent : '';
    const setStatus = (t) => { if (maskEl) { maskEl.textContent = t; maskEl.style.display = 'flex'; } };
    const restoreMask = () => {
      if (maskEl) {
        maskEl.textContent = oldText || '正在加载 PSD 保真底图…';
        maskEl.style.display = 'none';
      }
    };
    try {
      setStatus('正在读取图片…');
      const rawDataUrl = await readFileDataUrl(file);
      const img = await loadImageElement(rawDataUrl).catch(() => {
        throw new Error('浏览器无法解码该图片格式，请转为 JPG / PNG 后重试');
      });
      let iw = img.naturalWidth || img.width || 0;
      let ih = img.naturalHeight || img.height || 0;
      if ((!(iw > 0) || !(ih > 0)) && /svg/i.test((file.type || '') + ' ' + (file.name || ''))) {
        const d = svgDimsFromDataUrl(rawDataUrl);
        if (d) { iw = d.w; ih = d.h; }
      }
      if (!(iw > 0) || !(ih > 0)) { iw = 1080; ih = 1080; }
      const MAX_EDGE = 4096;
      const scale = Math.min(1, MAX_EDGE / Math.max(iw, ih));
      const docW = Math.max(1, Math.round(iw * scale));
      const docH = Math.max(1, Math.round(ih * scale));
      const canvas = document.createElement('canvas');
      canvas.width = docW; canvas.height = docH;
      const cctx = canvas.getContext('2d');
      cctx.imageSmoothingEnabled = true;
      cctx.imageSmoothingQuality = 'high';
      cctx.drawImage(img, 0, 0, docW, docH);
      // 采样检测透明通道，决定画布底色
      let hasAlpha = false;
      try {
        const sw = Math.min(64, docW), sh = Math.min(64, docH);
        const s = document.createElement('canvas');
        s.width = sw; s.height = sh;
        const sx = s.getContext('2d');
        sx.drawImage(canvas, 0, 0, sw, sh);
        const px = sx.getImageData(0, 0, sw, sh).data;
        for (let i = 3; i < px.length; i += 4) { if (px[i] < 250) { hasAlpha = true; break; } }
      } catch (e) {}
      setStatus('正在上传图片素材…');
      const directOk = /^data:image\/(png|jpe?g|webp|gif);/i.test(rawDataUrl) && rawDataUrl.length <= 20 * 1024 * 1024;
      let srcUrl = '';
      if (directOk) {
        srcUrl = await Ap.uploadDataUrl(rawDataUrl);
      } else {
        let out = hasAlpha ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92);
        if (out.length > 20 * 1024 * 1024) {
          const flat = document.createElement('canvas');
          flat.width = docW; flat.height = docH;
          const fx = flat.getContext('2d');
          fx.fillStyle = '#ffffff'; fx.fillRect(0, 0, docW, docH);
          fx.drawImage(canvas, 0, 0);
          out = flat.toDataURL('image/jpeg', 0.9);
        }
        srcUrl = await Ap.uploadDataUrl(out);
      }
      if (!srcUrl) throw new Error('图片上传失败');
      const baseName = String(file.name || '图片画布').replace(/\.[^.]+$/, '').trim() || '图片画布';
      const doc = {
        version: 1, width: docW, height: docH,
        bg: hasAlpha ? 'transparent' : '#ffffff', fidelity: null,
        layers: [R.createLayer('image', {
          name: baseName.slice(0, 40), x: 0, y: 0, w: docW, h: docH, src: srcUrl, fit: 'stretch',
        })],
      };
      setStatus('正在保存为画布项目…');
      const res = await fetch('/api/pscanvas/project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: baseName.slice(0, 60), doc: doc, thumb: projectThumb(canvas) }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '保存项目失败');
      const modal = $('projectsModal');
      if (modal) modal.classList.remove('on');
      await Ap.loadProject(data.project.id);
      restoreMask();
      Ap.toast('已导入图片：' + baseName + '（' + docW + ' × ' + docH + '），可在 AI 面板「AI 组件复刻」一键复刻成组件');
    } catch (e) {
      console.error('[ps-import]', e);
      restoreMask();
      Ap.toast('图片导入失败：' + String((e && e.message) || e));
    } finally {
      busy = false;
    }
  }

  function bind() {
    const btn = $('projPsd');
    const input = $('psdFileInput');
    if (btn && input) {
      btn.addEventListener('click', () => input.click());
      input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        input.value = '';
        if (f) importPsdFile(f);
      });
    }
    const btnImg = $('projImg');
    const inputImg = $('projImageInput');
    if (btnImg && inputImg) {
      btnImg.addEventListener('click', () => inputImg.click());
      inputImg.addEventListener('change', () => {
        const f = inputImg.files && inputImg.files[0];
        inputImg.value = '';
        if (f) importImageFile(f);
      });
    }
  }

  if (window.PSImport) return;
  window.PSImport = { importPsdFile: importPsdFile, importImageFile: importImageFile };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
