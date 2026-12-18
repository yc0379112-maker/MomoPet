// PS 画布 · 通用图层渲染引擎（混合模式 / 不透明度 / 剪切蒙版 / 图层蒙版 / 旋转 / 调整图层 / 分组）
(function () {
  const C = window.PSCore;
  const { clamp, num } = C;

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  function fullTemp(W, H) {
    const c = makeCanvas(W, H);
    return { canvas: c, ctx: c.getContext('2d') };
  }

  function createLayer(type, extra) {
    const base = {
      id: C.uid(type), type: type, name: '',
      visible: true, locked: false, opacity: 1, blend: 'normal',
      clip: false, mask: '', rotation: 0,
    };
    let d = {};
    if (type === 'text') {
      d = {
        name: '文字图层', x: 100, y: 100, w: 480, h: 80, text: '双击编辑文字',
        font: 'AlibabaPuHuiTi', size: 48, bold: false, italic: false, color: '#111827',
        align: 'left', letterSpacing: 0, lineHeight: 1.25, paragraphSpacing: 0,
        vertical: false, autoFit: false,
        stroke: { enabled: false, color: '#ffffff', width: 2 },
        shadow: { enabled: false, color: 'rgba(0,0,0,0.45)', blur: 8, x: 0, y: 4 },
        gradient: { enabled: false, c1: '#2f6fed', c2: '#8b5cf6', angle: 0 },
        paraStyle: [],
      };
    } else if (type === 'shape') {
      d = { name: '形状图层', x: 100, y: 100, w: 240, h: 160, shape: 'rect', fill: '#2f6fed', stroke: '#111827', strokeWidth: 0, radius: 0 };
    } else if (type === 'image') {
      d = { name: '图片图层', x: 100, y: 100, w: 400, h: 300, src: '', fit: 'cover' };
    } else if (type === 'adjustment') {
      d = {
        name: '调整图层',
        adjust: { brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, invert: 0, sepia: 0, grayscale: 0 },
      };
    } else if (type === 'group') {
      d = { name: '图层组', children: [], expanded: true };
    }
    const layer = Object.assign(base, d, extra || {});
    if (type === 'text') {
      layer.stroke = Object.assign({ enabled: false, color: '#ffffff', width: 2 }, extra && extra.stroke ? extra.stroke : {});
      layer.shadow = Object.assign({ enabled: false, color: 'rgba(0,0,0,0.45)', blur: 8, x: 0, y: 4 }, extra && extra.shadow ? extra.shadow : {});
      layer.gradient = Object.assign({ enabled: false, c1: '#2f6fed', c2: '#8b5cf6', angle: 0 }, extra && extra.gradient ? extra.gradient : {});
    }
    if (type === 'group' && !Array.isArray(layer.children)) layer.children = [];
    return layer;
  }

  function locate(layers, id, parent) {
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (l.id === id) return { layer: l, list: layers, index: i, parent: parent || null };
      if (l.type === 'group' && Array.isArray(l.children)) {
        const r = locate(l.children, id, l);
        if (r) return r;
      }
    }
    return null;
  }

  function textLayoutSafe(layer) {
    try { return C.layoutText(layer); } catch (e) { return { glyphs: [], width: 1, height: 1 }; }
  }

  function layerBounds(layer) {
    if (!layer) return null;
    if (layer.type === 'adjustment') return null;
    if (layer.type === 'group') {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      (layer.children || []).forEach((c) => {
        const b = layerBounds(c);
        if (!b || !c.visible) return;
        x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
        x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
      });
      if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 1, h: 1 };
      return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
    }
    const x = num(layer.x, 0), y = num(layer.y, 0);
    const w = num(layer.w, 0), h = num(layer.h, 0);
    if (layer.type === 'text') {
      // PSD 导入文字层：未编辑前按原始像素盒返回（与 PS 完全对齐）
      if (layer.psdSrc) return { x: x, y: y, w: Math.max(1, Math.abs(w)), h: Math.max(1, Math.abs(h)) };
      const lay = textLayoutSafe(layer);
      const bh = layer.autoFit ? Math.max(1, h) : Math.max(1, lay.height, 8);
      return { x: x, y: y, w: Math.max(1, w), h: bh };
    }
    return {
      x: Math.min(x, x + w), y: Math.min(y, y + h),
      w: Math.max(1, Math.abs(w)), h: Math.max(1, Math.abs(h)),
    };
  }

  /* ---------------- 本地绘制（坐标原点 = 图层左上角） ---------------- */
  function drawTextLocal(ctx, layer) {
    // PSD 导入文字层：保留 PS 原稿像素显示（字体/断行/多段样式与 PS 完全一致），
    // 用户一旦修改文字或排版（releasePsdText 清空 psdSrc）再切换为实时文字绘制。
    if (layer.psdSrc) {
      const im = C.getImage(layer.psdSrc);
      if (im && im.width) {
        const w = Math.abs(num(layer.w, 0)), h = Math.abs(num(layer.h, 0));
        if (w > 0 && h > 0) ctx.drawImage(im, 0, 0, w, h);
      }
      return;
    }
    const lay = textLayoutSafe(layer);
    if (!lay.glyphs.length) return;
    let fill = layer.color || '#111827';
    const g = layer.gradient;
    if (g && g.enabled) {
      const b = layerBounds(layer);
      const W = Math.max(1, b ? b.w : num(layer.w, 1));
      const H = Math.max(1, b ? b.h : num(layer.h, 1));
      const rad = (num(g.angle, 0) * Math.PI) / 180;
      const cx = W / 2, cy = H / 2;
      const r = Math.max(W, H) / 2;
      const grd = ctx.createLinearGradient(cx - Math.cos(rad) * r, cy - Math.sin(rad) * r, cx + Math.cos(rad) * r, cy + Math.sin(rad) * r);
      grd.addColorStop(0, g.c1 || '#2f6fed');
      grd.addColorStop(1, g.c2 || '#8b5cf6');
      fill = grd;
    }
    const sh = layer.shadow || {};
    const st = layer.stroke || {};
    ctx.save();
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    lay.glyphs.forEach((gl) => {
      ctx.font = gl.font;
      if (sh.enabled) {
        ctx.shadowColor = sh.color || 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = Math.max(0, num(sh.blur, 0));
        ctx.shadowOffsetX = num(sh.x, 0);
        ctx.shadowOffsetY = num(sh.y, 0);
      } else {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      }
      if (st.enabled && num(st.width, 0) > 0) {
        ctx.strokeStyle = st.color || '#ffffff';
        ctx.lineWidth = num(st.width, 1);
        ctx.strokeText(gl.ch, gl.x, gl.y);
      }
      ctx.fillStyle = gl.color;
      if (g && g.enabled) ctx.fillStyle = fill;
      ctx.fillText(gl.ch, gl.x, gl.y);
    });
    ctx.restore();
  }

  function shapePath(ctx, layer) {
    const w = num(layer.w, 0), h = num(layer.h, 0);
    ctx.beginPath();
    const s = layer.shape || 'rect';
    if (s === 'rect') {
      if (num(layer.radius, 0) > 0 && ctx.roundRect) ctx.roundRect(0, 0, w, h, Math.min(num(layer.radius, 0), Math.abs(w) / 2, Math.abs(h) / 2));
      else ctx.rect(0, 0, w, h);
    } else if (s === 'ellipse') {
      ctx.ellipse(w / 2, h / 2, Math.max(1, Math.abs(w / 2)), Math.max(1, Math.abs(h / 2)), 0, 0, Math.PI * 2);
    } else if (s === 'triangle') {
      ctx.moveTo(w / 2, 0); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
    } else if (s === 'diamond') {
      ctx.moveTo(w / 2, 0); ctx.lineTo(w, h / 2); ctx.lineTo(w / 2, h); ctx.lineTo(0, h / 2); ctx.closePath();
    } else if (s === 'star') {
      const cx = w / 2, cy = h / 2, Rx = Math.abs(w) / 2, Ry = Math.abs(h) / 2;
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const k = i % 2 === 0 ? 1 : 0.42;
        const px = cx + Math.cos(a) * Rx * k;
        const py = cy + Math.sin(a) * Ry * k;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else if (s === 'square') {
      const m = Math.min(Math.abs(w), Math.abs(h));
      ctx.rect(0, 0, m, m);
    }
  }

  function drawShapeLocal(ctx, layer) {
    const s = layer.shape || 'rect';
    ctx.save();
    if (s === 'line' || s === 'arrow') {
      const sw = Math.max(1, num(layer.strokeWidth, 0) || 8);
      const w = num(layer.w, 0), h = num(layer.h, 0);
      ctx.lineWidth = sw;
      ctx.strokeStyle = layer.stroke || layer.fill || '#e11d48';
      ctx.fillStyle = layer.stroke || layer.fill || '#e11d48';
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, h); ctx.stroke();
      if (s === 'arrow') {
        const ang = Math.atan2(h, w), hd = Math.max(16, sw * 4.5);
        ctx.beginPath(); ctx.moveTo(w, h);
        ctx.lineTo(w - hd * Math.cos(ang - 0.48), h - hd * Math.sin(ang - 0.48));
        ctx.lineTo(w - hd * Math.cos(ang + 0.48), h - hd * Math.sin(ang + 0.48));
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      return;
    }
    shapePath(ctx, layer);
    if (layer.fill && layer.fill !== 'none') { ctx.fillStyle = layer.fill; ctx.fill(); }
    if (num(layer.strokeWidth, 0) > 0) {
      ctx.lineWidth = num(layer.strokeWidth, 1);
      ctx.strokeStyle = layer.stroke || '#111827';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawImageLocal(ctx, layer) {
    const im = C.getImage(layer.src);
    const w = Math.abs(num(layer.w, 0)), h = Math.abs(num(layer.h, 0));
    if (!im || !w || !h) return;
    const fit = layer.fit || 'cover';
    ctx.save();
    // 支持裁剪区域 crop（0~1 归一化，相对原图宽高），用于 AI 组件复刻里的图片块
    const cr = layer.crop;
    if (cr && num(cr.w, 0) > 0 && num(cr.h, 0) > 0) {
      const fx = clamp(num(cr.x, 0), 0, 1), fy = clamp(num(cr.y, 0), 0, 1);
      const fw = clamp(num(cr.w, 0), 0, 1 - fx), fh = clamp(num(cr.h, 0), 0, 1 - fy);
      if (fw > 0.0001 && fh > 0.0001) {
        ctx.drawImage(im, fx * im.width, fy * im.height, Math.max(1, fw * im.width), Math.max(1, fh * im.height), 0, 0, w, h);
        ctx.restore();
        return;
      }
    }
    if (fit === 'stretch') {
      ctx.drawImage(im, 0, 0, w, h);
    } else {
      const ir = im.width / Math.max(1, im.height);
      const br = w / Math.max(1, h);
      let dw, dh;
      if ((fit === 'cover') === (ir > br)) { dh = h; dw = dh * ir; }
      else { dw = w; dh = dw / ir; }
      ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      ctx.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    ctx.restore();
  }

  function drawLocal(ctx, layer) {
    if (layer.type === 'text') drawTextLocal(ctx, layer);
    else if (layer.type === 'shape') drawShapeLocal(ctx, layer);
    else if (layer.type === 'image') drawImageLocal(ctx, layer);
  }

  function drawMaskInto(ctx, layer, ox, oy) {
    if (!layer.mask) return;
    const im = C.getImage(layer.mask);
    if (!im) return;
    const b = layerBounds(layer);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'transparent';
    ctx.drawImage(im, ox + (b.x - num(layer.x, 0)) * 0 + 0, oy, b.w, b.h);
    ctx.restore();
  }

  function filterString(adj) {
    const a = adj || {};
    const parts = [];
    if (num(a.brightness, 100) !== 100) parts.push('brightness(' + num(a.brightness, 100) + '%)');
    if (num(a.contrast, 100) !== 100) parts.push('contrast(' + num(a.contrast, 100) + '%)');
    if (num(a.saturation, 100) !== 100) parts.push('saturate(' + num(a.saturation, 100) + '%)');
    if (num(a.hue, 0) !== 0) parts.push('hue-rotate(' + num(a.hue, 0) + 'deg)');
    if (num(a.blur, 0) > 0) parts.push('blur(' + num(a.blur, 0) + 'px)');
    if (num(a.invert, 0) !== 0) parts.push('invert(' + num(a.invert, 0) + '%)');
    if (num(a.sepia, 0) !== 0) parts.push('sepia(' + num(a.sepia, 0) + '%)');
    if (num(a.grayscale, 0) !== 0) parts.push('grayscale(' + num(a.grayscale, 0) + '%)');
    return parts.join(' ');
  }

  /* ---------------- 混合模式（像素级自定义，补足 canvas 原生不支持的模式） ---------------- */
  function isCustomBlend(mode) {
    const m = String(mode || 'normal');
    if (m === 'normal' || m === 'pass-through' || m === 'pass through') return false;
    return !C.BLEND_MAP[m];
  }
  function lumOf(r, g, b) { return 0.3 * r + 0.59 * g + 0.11 * b; }
  function blendChannel(mode, b, s) {
    switch (mode) {
      case 'linear-burn': return Math.max(0, b + s - 1);
      case 'linear-light': return Math.max(0, Math.min(1, b + 2 * s - 1));
      case 'vivid-light':
        if (s <= 0.5) { const s2 = 2 * s; return b >= 1 ? 1 : (s2 <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s2)); }
        { const s2 = 2 * s - 1; return s2 >= 1 ? 1 : (b <= 0 ? 0 : Math.min(1, b / (1 - s2))); }
      case 'pin-light': return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
      case 'hard-mix': return b + s >= 1 ? 1 : 0;
      case 'subtract': return Math.max(0, b - s);
      case 'divide': return s <= 0 ? (b <= 0 ? 0 : 1) : Math.min(1, b / s);
      case 'linear-dodge': return Math.min(1, b + s);
      default: return s;
    }
  }
  function blendPixels(dst, src, mode, opacity) {
    const n = Math.min(dst.length, src.length);
    const special = mode === 'darker-color' || mode === 'lighter-color';
    for (let i = 0; i < n; i += 4) {
      const sa = (src[i + 3] / 255) * opacity;
      if (sa <= 0) continue;
      const da = dst[i + 3] / 255;
      const sb = [src[i] / 255, src[i + 1] / 255, src[i + 2] / 255];
      const db = [dst[i] / 255, dst[i + 1] / 255, dst[i + 2] / 255];
      const out = [0, 0, 0];
      if (special) {
        const useB = mode === 'darker-color'
          ? lumOf(db[0], db[1], db[2]) <= lumOf(sb[0], sb[1], sb[2])
          : lumOf(db[0], db[1], db[2]) >= lumOf(sb[0], sb[1], sb[2]);
        const B = useB ? db : sb;
        for (let k = 0; k < 3; k++) {
          const bl = da > 0 ? B[k] : sb[k];
          out[k] = sa * (1 - da) * sb[k] + sa * da * bl + (1 - sa) * da * db[k];
        }
      } else {
        for (let k = 0; k < 3; k++) {
          const bl = blendChannel(mode, db[k], sb[k]);
          out[k] = sa * (1 - da) * sb[k] + sa * da * bl + (1 - sa) * da * db[k];
        }
      }
      const ao = sa + da * (1 - sa);
      if (ao <= 0) continue;
      dst[i] = Math.round(Math.max(0, Math.min(1, out[0] / ao)) * 255);
      dst[i + 1] = Math.round(Math.max(0, Math.min(1, out[1] / ao)) * 255);
      dst[i + 2] = Math.round(Math.max(0, Math.min(1, out[2] / ao)) * 255);
      dst[i + 3] = Math.round(Math.min(1, ao) * 255);
    }
  }
  // 把 src 合成到 ctx（支持自定义混合模式；原生模式直接走 canvas）
  function compositeCanvas(ctx, src, dx, dy, mode, opacity) {
    const op = clamp(num(opacity, 1), 0, 1);
    if (op <= 0) return;
    let m = String(mode || 'normal');
    if (m === 'pass-through' || m === 'pass through') m = 'normal';
    const gco = C.BLEND_MAP[m] || (m === 'normal' ? 'source-over' : '');
    if (gco) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = op;
      ctx.globalCompositeOperation = gco;
      ctx.drawImage(src, dx, dy);
      ctx.restore();
      return;
    }
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const x0 = Math.max(0, Math.floor(dx)), y0 = Math.max(0, Math.floor(dy));
    const x1 = Math.min(W, Math.ceil(dx + src.width)), y1 = Math.min(H, Math.ceil(dy + src.height));
    if (x1 <= x0 || y1 <= y0) return;
    const rw = x1 - x0, rh = y1 - y0;
    const tmp = makeCanvas(rw, rh);
    tmp.getContext('2d').drawImage(src, x0 - dx, y0 - dy);
    let srcImg, dstImg;
    try {
      srcImg = tmp.getContext('2d').getImageData(0, 0, rw, rh);
      dstImg = ctx.getImageData(x0, y0, rw, rh);
    } catch (e) { return; }
    blendPixels(dstImg.data, srcImg.data, m, op);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.putImageData(dstImg, x0, y0);
    ctx.restore();
  }

  /* ---------------- 调整图层：颜色/像素变换辅助 ---------------- */
  function hexRgb(h) {
    const s = String(h || '#000000').replace('#', '');
    const v = parseInt(s.length === 3 ? s[0] + s[0] + s[1] + s[1] + s[2] + s[2] : s, 16);
    if (!Number.isFinite(v)) return [0, 0, 0];
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (mx === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [h, s, l];
  }
  function hsl2rgb(h, s, l, out) {
    h = ((h % 1) + 1) % 1;
    if (s <= 0) { out[0] = out[1] = out[2] = l * 255; return; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    out[0] = f(h + 1 / 3) * 255;
    out[1] = f(h) * 255;
    out[2] = f(h - 1 / 3) * 255;
  }
  function labToRgb(L, a, b) {
    let y = (L + 16) / 116;
    let x = a / 500 + y;
    let z = y - b / 200;
    const f3 = (v) => (v * v * v > 0.008856 ? v * v * v : (v - 16 / 116) / 7.787);
    x = 0.95047 * f3(x); y = 1.0 * f3(y); z = 1.08883 * f3(z);
    const r = x * 3.2406 - y * 1.5372 - z * 0.4986;
    const g = -x * 0.9689 + y * 1.8758 + z * 0.0415;
    const bl = x * 0.0557 - y * 0.204 + z * 1.057;
    const gam = (v) => clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055, 0, 1) * 255;
    return [Math.round(gam(r)), Math.round(gam(g)), Math.round(gam(bl))];
  }
  function buildLut(fn) {
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) lut[i] = clamp(Math.round(fn(i)), 0, 255);
    return lut;
  }
  function curveLut(points) {
    const pts = (points || []).slice().sort((a, b) => num(a.input, 0) - num(b.input, 0));
    if (!pts.length) return null;
    return buildLut((v) => {
      if (v <= pts[0].input) return pts[0].output;
      const last = pts[pts.length - 1];
      if (v >= last.input) return last.output;
      for (let i = 1; i < pts.length; i++) {
        if (v <= pts[i].input) {
          const p0 = pts[i - 1], p1 = pts[i];
          const t = p1.input === p0.input ? 0 : (v - p0.input) / (p1.input - p0.input);
          return p0.output + (p1.output - p0.output) * t;
        }
      }
      return last.output;
    });
  }

  function levelsLut(c) {
    if (!c) return null;
    const si = num(c.shadowInput, 0), hi = num(c.highlightInput, 255);
    const so = num(c.shadowOutput, 0), ho = num(c.highlightOutput, 255);
    const mid = Math.max(0.01, num(c.midtoneInput, 1));
    if (si === 0 && hi === 255 && so === 0 && ho === 255 && mid === 1) return null;
    const range = hi - si || 1;
    return buildLut((v) => {
      let t = clamp((v - si) / range, 0, 1);
      if (mid !== 1) t = Math.pow(t, 1 / mid);
      return so + t * (ho - so);
    });
  }
  function applyLuts(luts, r, g, b, out) {
    let rr = r, gg = g, bb = b;
    for (let i = 0; i < luts.length; i++) {
      const L = luts[i];
      if (L.ch < 0) {
        rr = L.lut[clamp(Math.round(rr), 0, 255)];
        gg = L.lut[clamp(Math.round(gg), 0, 255)];
        bb = L.lut[clamp(Math.round(bb), 0, 255)];
      } else if (L.ch === 0) rr = L.lut[clamp(Math.round(rr), 0, 255)];
      else if (L.ch === 1) gg = L.lut[clamp(Math.round(gg), 0, 255)];
      else bb = L.lut[clamp(Math.round(bb), 0, 255)];
    }
    out[0] = rr; out[1] = gg; out[2] = bb;
  }
  function chLuts(channels) {
    const chs = Array.isArray(channels) ? channels : [];
    const luts = [];
    const l0 = levelsLut(chs[0]);
    if (l0) luts.push({ ch: -1, lut: l0 });
    for (let k = 1; k < 4; k++) {
      const L = levelsLut(chs[k]);
      if (L) luts.push({ ch: k - 1, lut: L });
    }
    return luts;
  }
  function adjLutFn(type, p) {
    if (type === 'brightness/contrast') {
      const bv = num(p.brightness, 0), cv = num(p.contrast, 0);
      if (!bv && !cv) return null;
      const c = clamp(cv, -100, 100);
      const factor = c <= -100 ? 0 : 259 * (c + 255) / (255 * (259 - c));
      const shift = clamp(bv, -150, 150) * 2.55;
      return (r, g, b, out) => {
        out[0] = clamp(factor * (r + shift - 128) + 128, 0, 255);
        out[1] = clamp(factor * (g + shift - 128) + 128, 0, 255);
        out[2] = clamp(factor * (b + shift - 128) + 128, 0, 255);
      };
    }
    if (type === 'levels') {
      const luts = chLuts(p.channels);
      if (!luts.length) return null;
      return (r, g, b, out) => applyLuts(luts, r, g, b, out);
    }
    if (type === 'curves') {
      const chs = Array.isArray(p.channels) ? p.channels : [];
      const luts = [];
      const l0 = curveLut(chs[0]);
      if (l0) luts.push({ ch: -1, lut: l0 });
      for (let k = 1; k < 4; k++) {
        const L = curveLut(chs[k]);
        if (L) luts.push({ ch: k - 1, lut: L });
      }
      if (!luts.length) return null;
      return (r, g, b, out) => applyLuts(luts, r, g, b, out);
    }
    if (type === 'exposure') {
      const ev = num(p.exposure, 0), off = num(p.offset, 0), gm = Math.max(0.01, num(p.gamma, 1));
      if (!ev && !off && gm === 1) return null;
      const f = Math.pow(2, ev);
      const lut = buildLut((v) => {
        let x = clamp((v / 255 + off) * f, 0, 1);
        if (gm !== 1) x = Math.pow(x, 1 / gm);
        return x * 255;
      });
      return (r, g, b, out) => applyLuts([{ ch: -1, lut: lut }], r, g, b, out);
    }
    if (type === 'invert') {
      return (r, g, b, out) => { out[0] = 255 - r; out[1] = 255 - g; out[2] = 255 - b; };
    }
    if (type === 'posterize') {
      const lv = Math.max(2, Math.round(num(p.levels, 4)));
      const q = (v) => Math.round(Math.round(v / 255 * (lv - 1)) / (lv - 1) * 255);
      return (r, g, b, out) => { out[0] = q(r); out[1] = q(g); out[2] = q(b); };
    }
    if (type === 'threshold') {
      const lv = num(p.level, 128);
      return (r, g, b, out) => {
        const v = lumOf(r, g, b) >= lv ? 255 : 0;
        out[0] = out[1] = out[2] = v;
      };
    }
    return null;
  }

  function adjHslFn(type, p) {
    if (type === 'hue/saturation') {
      const hue = num(p.hue, 0) / 360;
      const sat = num(p.saturation, 0) / 100;
      const lit = num(p.lightness, 0) / 100;
      const col = !!p.colorize;
      const cz = p.colorization || {};
      if (!hue && !sat && !lit && !col) return null;
      return (r, g, b, out) => {
        const hsl = rgb2hsl(r, g, b);
        let h = hsl[0], s = hsl[1], l = hsl[2];
        if (col) {
          h = num(cz.hue, 0) / 360;
          s = clamp(num(cz.saturation, 25) / 100, 0, 1);
          l = clamp(l + num(cz.lightness, 0) / 100 * 0.5, 0, 1);
        } else {
          h = h + hue;
          s = clamp(s * (1 + sat), 0, 1);
          if (lit >= 0) l = l + (1 - l) * lit;
          else l = l * (1 + lit);
        }
        hsl2rgb(h, s, clamp(l, 0, 1), out);
      };
    }
    if (type === 'vibrance') {
      const vib = num(p.vibrance, 0) / 100;
      const sat = num(p.saturation, 0) / 100;
      if (!vib && !sat) return null;
      return (r, g, b, out) => {
        const hsl = rgb2hsl(r, g, b);
        let s = hsl[1] * (1 + sat);
        s = s * (1 + vib * (1 - Math.min(1, s)));
        hsl2rgb(hsl[0], clamp(s, 0, 1), hsl[2], out);
      };
    }
    if (type === 'color balance') {
      const arr = (o) => [num(o && o.cyanRed, 0), num(o && o.magentaGreen, 0), num(o && o.yellowBlue, 0)];
      const s = arr(p.shadows), m = arr(p.midtones), h = arr(p.highlights);
      if (!s.some((v) => v) && !m.some((v) => v) && !h.some((v) => v)) return null;
      const keep = p.preserveLuminosity !== false;
      return (r, g, b, out) => {
        const l = clamp(lumOf(r, g, b) / 255, 0, 1);
        const ws = (1 - l) * (1 - l), wh = l * l, wm = Math.max(0, 1 - ws - wh);
        let rr = clamp(r + (s[0] * ws + m[0] * wm + h[0] * wh) * 0.8, 0, 255);
        let gg = clamp(g + (s[1] * ws + m[1] * wm + h[1] * wh) * 0.8, 0, 255);
        let bb = clamp(b + (s[2] * ws + m[2] * wm + h[2] * wh) * 0.8, 0, 255);
        if (keep) {
          const dl = lumOf(r, g, b) - lumOf(rr, gg, bb);
          rr = clamp(rr + dl, 0, 255); gg = clamp(gg + dl, 0, 255); bb = clamp(bb + dl, 0, 255);
        }
        out[0] = rr; out[1] = gg; out[2] = bb;
      };
    }
    return null;
  }

  function adjMixFn(type, p) {
    if (type === 'black & white') {
      let reds = num(p.reds, 0), yellows = num(p.yellows, 0), greens = num(p.greens, 0);
      let cyans = num(p.cyans, 0), blues = num(p.blues, 0), magentas = num(p.magentas, 0);
      if (!reds && !yellows && !greens && !cyans && !blues && !magentas) {
        reds = 40; yellows = 60; greens = 40; cyans = 60; blues = 20; magentas = 80;
      }
      const tint = p.useTint ? hexRgb(p.tintColor || '#ffffff') : null;
      const stops = [reds, yellows, greens, cyans, blues, magentas, reds];
      const sum = Math.max(1, reds + greens + blues);
      return (r, g, b, out) => {
        const hsl = rgb2hsl(r, g, b);
        const hp = hsl[0] * 6;
        const i = Math.floor(hp) % 6;
        const w = hsl[1] >= 0.02 ? hp - Math.floor(hp) : 0;
        const weight = stops[i] * (1 - w) + stops[i + 1] * w;
        const base = (r * reds + g * greens + b * blues) / sum;
        const neutral = lumOf(r, g, b);
        let gv = clamp(neutral + (base - neutral) * 0.6 + (weight - 45) * 0.5 * hsl[1], 0, 255);
        if (tint) { out[0] = gv * tint[0] / 255; out[1] = gv * tint[1] / 255; out[2] = gv * tint[2] / 255; }
        else { out[0] = out[1] = out[2] = gv; }
      };
    }
    if (type === 'photo filter') {
      const c = p.color;
      if (!c) return null;
      let d = num(p.density, 0.25);
      if (d > 1) d = d / 100;
      const fc = labToRgb(num(c.l, 0), num(c.a, 0), num(c.b, 0));
      const keep = p.preserveLuminosity !== false;
      return (r, g, b, out) => {
        let rr = r * (1 - d + d * fc[0] / 255);
        let gg = g * (1 - d + d * fc[1] / 255);
        let bb = b * (1 - d + d * fc[2] / 255);
        if (keep) {
          const dl = lumOf(r, g, b) - lumOf(rr, gg, bb);
          rr += dl; gg += dl; bb += dl;
        }
        out[0] = clamp(rr, 0, 255); out[1] = clamp(gg, 0, 255); out[2] = clamp(bb, 0, 255);
      };
    }
    if (type === 'channel mixer') {
      const mix = (m, r, g, b) => (r * num(m.red, 0) + g * num(m.green, 0) + b * num(m.blue, 0)) / 100 + num(m.constant, 0) * 2.55;
      if (p.monochrome) {
        const g0 = p.gray || { red: 40, green: 40, blue: 20, constant: 0 };
        return (r, g, b, out) => { const v = clamp(mix(g0, r, g, b), 0, 255); out[0] = out[1] = out[2] = v; };
      }
      const R0 = p.red || { red: 100, green: 0, blue: 0, constant: 0 };
      const G0 = p.green || { red: 0, green: 100, blue: 0, constant: 0 };
      const B0 = p.blue || { red: 0, green: 0, blue: 100, constant: 0 };
      return (r, g, b, out) => {
        out[0] = clamp(mix(R0, r, g, b), 0, 255);
        out[1] = clamp(mix(G0, r, g, b), 0, 255);
        out[2] = clamp(mix(B0, r, g, b), 0, 255);
      };
    }
    if (type === 'gradient map') {
      const g = p.gradient;
      if (!g || !Array.isArray(g.stops) || !g.stops.length) return null;
      const stops = g.stops.map((s) => ({ t: clamp(num(s.t, 0), 0, 1), c: hexRgb(s.color) })).sort((a, b) => a.t - b.t);
      const rev = !!g.reverse;
      return (r, g0, b, out) => {
        let l = clamp(lumOf(r, g0, b) / 255, 0, 1);
        if (rev) l = 1 - l;
        let c0 = stops[0], c1 = stops[stops.length - 1];
        for (let i = 0; i < stops.length - 1; i++) {
          if (l >= stops[i].t && l <= stops[i + 1].t) { c0 = stops[i]; c1 = stops[i + 1]; break; }
        }
        const span = c1.t - c0.t;
        const t = span > 0 ? clamp((l - c0.t) / span, 0, 1) : 0;
        out[0] = c0.c[0] + (c1.c[0] - c0.c[0]) * t;
        out[1] = c0.c[1] + (c1.c[1] - c0.c[1]) * t;
        out[2] = c0.c[2] + (c1.c[2] - c0.c[2]) * t;
      };
    }
    return null;
  }

  function adjustFnOf(type, p) {
    return adjLutFn(type, p) || adjHslFn(type, p) || adjMixFn(type, p);
  }

  function applyAdjustment(ctx, layer) {
    const adj = layer.adjust || {};
    const op = clamp(num(layer.opacity, 1), 0, 1);
    if (op <= 0) return;
    const can = ctx.canvas, W = can.width, H = can.height;
    if (!adj.type) {
      // 手工创建的调整层：沿用 CSS filter 近似
      const f = filterString(adj);
      if (!f) return;
      const before = makeCanvas(W, H);
      before.getContext('2d').drawImage(can, 0, 0);
      const filtered = makeCanvas(W, H);
      const fctx = filtered.getContext('2d');
      fctx.filter = f;
      fctx.drawImage(before, 0, 0);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(filtered, 0, 0);
      if (op < 1) {
        ctx.globalAlpha = 1 - op;
        ctx.drawImage(before, 0, 0);
      }
      ctx.restore();
      return;
    }
    const fn = adjustFnOf(adj.type, adj.params || {});
    if (!fn) return; // 未支持的调整类型：保留图层，不做像素变换
    let maskIm = null;
    if (layer.mask) {
      maskIm = C.getImage(layer.mask);
      if (!maskIm) C.loadImage(layer.mask).then(() => { if (window.__psDirty) window.__psDirty(); });
    }
    let before, mdata = null;
    try { before = ctx.getImageData(0, 0, W, H); } catch (e) { return; }
    const bd = before.data;
    const out = new Uint8ClampedArray(bd.length);
    const rgb = [0, 0, 0];
    for (let i = 0; i < bd.length; i += 4) {
      if (bd[i + 3] === 0) continue;
      fn(bd[i], bd[i + 1], bd[i + 2], rgb);
      out[i] = rgb[0]; out[i + 1] = rgb[1]; out[i + 2] = rgb[2]; out[i + 3] = bd[i + 3];
    }
    if (maskIm && maskIm.width) {
      try {
        const mc = makeCanvas(W, H);
        const mx = mc.getContext('2d');
        mx.drawImage(maskIm, 0, 0, W, H);
        mdata = mx.getImageData(0, 0, W, H).data;
      } catch (e) { mdata = null; }
    }
    for (let i = 0; i < bd.length; i += 4) {
      let t = op;
      if (mdata) t *= mdata[i + 3] / 255;
      if (t >= 1) continue;
      if (t <= 0) {
        out[i] = bd[i]; out[i + 1] = bd[i + 1]; out[i + 2] = bd[i + 2]; out[i + 3] = bd[i + 3];
        continue;
      }
      out[i] = bd[i] + (out[i] - bd[i]) * t;
      out[i + 1] = bd[i + 1] + (out[i + 1] - bd[i + 1]) * t;
      out[i + 2] = bd[i + 2] + (out[i + 2] - bd[i + 2]) * t;
      out[i + 3] = bd[i + 3];
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.putImageData(new ImageData(out, W, H), 0, 0);
    ctx.restore();
  }

  /* ---------------- 图层样式 fx 近似渲染 ---------------- */
  function fxActive(fx) {
    if (!fx) return false;
    return !!((fx.dropShadow && fx.dropShadow.length) || (fx.innerShadow && fx.innerShadow.length) ||
      (fx.outerGlow && fx.outerGlow.length) || (fx.innerGlow && fx.innerGlow.length) ||
      (fx.solidFill && fx.solidFill.length) || (fx.gradientOverlay && fx.gradientOverlay.length) ||
      (fx.stroke && fx.stroke.length));
  }
  function fxPadding(fx) {
    if (!fx) return 0;
    let pad = 0;
    (fx.dropShadow || []).forEach((d) => { pad = Math.max(pad, Math.abs(d.distance || 0) + (d.size || 0) * 1.5 + 2); });
    (fx.outerGlow || []).forEach((g) => { pad = Math.max(pad, (g.size || 0) * 1.5 + 2); });
    (fx.stroke || []).forEach((s) => { if (s.position !== 'inside') pad = Math.max(pad, (s.size || 0) + 2); });
    return Math.ceil(pad);
  }
  function silhouette(can, color) {
    const c = makeCanvas(can.width, can.height);
    const x = c.getContext('2d');
    x.drawImage(can, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color || '#000000';
    x.fillRect(0, 0, c.width, c.height);
    return c;
  }
  function shadowOffset(angle, distance) {
    const rad = (num(angle, 120) * Math.PI) / 180;
    return { dx: -Math.cos(rad) * num(distance, 0), dy: Math.sin(rad) * num(distance, 0) };
  }
  function blurredFx(sil, dx, dy, blur, opacity, blend, targetCtx) {
    const tmp = makeCanvas(sil.width, sil.height);
    const t = tmp.getContext('2d');
    const b = Math.max(0, num(blur, 0));
    if (b > 0.2) t.filter = 'blur(' + (b / 2) + 'px)';
    t.drawImage(sil, dx, dy);
    compositeCanvas(targetCtx, tmp, 0, 0, blend || 'normal', clamp(num(opacity, 1), 0, 1));
  }
  function innerFxCanvas(can, color, dx, dy, blur) {
    const W = can.width, H = can.height;
    const solid = makeCanvas(W, H);
    const sx = solid.getContext('2d');
    sx.fillStyle = color || '#000000';
    sx.fillRect(0, 0, W, H);
    sx.globalCompositeOperation = 'destination-out';
    sx.drawImage(silhouette(can, '#000000'), 0, 0);
    const tmp = makeCanvas(W, H);
    const t = tmp.getContext('2d');
    const b = Math.max(0, num(blur, 0));
    if (b > 0.2) t.filter = 'blur(' + (b / 2) + 'px)';
    t.drawImage(solid, dx, dy);
    t.filter = 'none';
    t.globalCompositeOperation = 'destination-in';
    t.drawImage(silhouette(can, '#ffffff'), 0, 0);
    return tmp;
  }
  function strokeRing(can, color, size, position) {
    const W = can.width, H = can.height;
    const s = Math.max(0, num(size, 0));
    if (s <= 0) return null;
    const sil = silhouette(can, color || '#000000');
    const dil = makeCanvas(W, H);
    const dctx = dil.getContext('2d');
    if (s <= 1.2) dctx.drawImage(sil, 0, 0);
    else {
      const n = 20;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        dctx.drawImage(sil, Math.cos(a) * s, Math.sin(a) * s);
      }
    }
    const ring = makeCanvas(W, H);
    const rctx = ring.getContext('2d');
    rctx.drawImage(dil, 0, 0);
    if (position === 'inside') {
      rctx.globalCompositeOperation = 'destination-in';
      rctx.drawImage(sil, 0, 0);
    } else if (position !== 'center') {
      rctx.globalCompositeOperation = 'destination-out';
      rctx.drawImage(sil, 0, 0);
    }
    return ring;
  }
  function gradStopsCss(stops, opStops) {
    const keys = {};
    const add = (t) => { keys[Math.round(clamp(t, 0, 1) * 1000)] = clamp(t, 0, 1); };
    (stops || []).forEach((s) => add(s.t));
    (opStops || []).forEach((s) => add(s.t));
    add(0); add(1);
    const list = Object.keys(keys).map(Number).sort((a, b) => a - b).map((k) => keys[k]);
    const colorAt = (t) => {
      const arr = stops && stops.length ? stops : [{ t: 0, color: '#000000' }];
      let c0 = arr[0], c1 = arr[arr.length - 1];
      for (let i = 0; i < arr.length - 1; i++) {
        if (t >= arr[i].t && t <= arr[i + 1].t) { c0 = arr[i]; c1 = arr[i + 1]; break; }
      }
      const span = c1.t - c0.t;
      const k = span > 0 ? clamp((t - c0.t) / span, 0, 1) : 0;
      const a = hexRgb(c0.color), b = hexRgb(c1.color);
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    };
    const alphaAt = (t) => {
      const arr = opStops && opStops.length ? opStops : [{ t: 0, o: 1 }, { t: 1, o: 1 }];
      let o0 = arr[0], o1 = arr[arr.length - 1];
      for (let i = 0; i < arr.length - 1; i++) {
        if (t >= arr[i].t && t <= arr[i + 1].t) { o0 = arr[i]; o1 = arr[i + 1]; break; }
      }
      const span = o1.t - o0.t;
      const k = span > 0 ? clamp((t - o0.t) / span, 0, 1) : 0;
      return num(o0.o, 1) + (num(o1.o, 1) - num(o0.o, 1)) * k;
    };
    return list.map((t) => {
      const c = colorAt(t), a = clamp(alphaAt(t), 0, 1);
      return { t: t, css: 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + a + ')' };
    });
  }
  function gradientOverlayCanvas(W, H, go) {
    const stops = gradStopsCss(go.stops, go.opacityStops);
    if (!stops.length) return null;
    const c = makeCanvas(W, H);
    const x = c.getContext('2d');
    const sc = num(go.scale, 1) || 1;
    const off = go.offset || { x: 0, y: 0 };
    const cx = W / 2 + num(off.x, 0), cy = H / 2 + num(off.y, 0);
    let g;
    if (go.type === 'radial' || go.type === 'reflected' || go.type === 'diamond') {
      const r = Math.max(1, Math.max(W, H) / 2 * sc);
      g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    } else {
      const rad = (num(go.angle, 90) * Math.PI) / 180;
      const ux = Math.cos(rad), uy = -Math.sin(rad);
      const half = Math.max(1, (Math.abs(W * ux) + Math.abs(H * uy)) / 2 * sc);
      const f = go.reverse ? -1 : 1;
      g = x.createLinearGradient(cx - f * ux * half, cy - f * uy * half, cx + f * ux * half, cy + f * uy * half);
    }
    stops.forEach((s) => { try { g.addColorStop(s.t, s.css); } catch (e) {} });
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    return c;
  }
  function applyFx(can, fx, fillOpacity) {
    if (!fxActive(fx)) return can;
    const W = can.width, H = can.height;
    const out = makeCanvas(W, H);
    const octx = out.getContext('2d');
    const fo = clamp(num(fillOpacity, 1), 0, 1);
    // 底层：投影 / 外发光 / 外描边
    (fx.dropShadow || []).forEach((d) => {
      const sil = silhouette(can, d.color || '#000000');
      const o = shadowOffset(d.angle, d.distance);
      blurredFx(sil, o.dx, o.dy, d.size, d.opacity, d.blend, octx);
    });
    (fx.outerGlow || []).forEach((g) => {
      const sil = silhouette(can, g.color || '#ffffbe');
      blurredFx(sil, 0, 0, Math.max(1, g.size), g.opacity, g.blend, octx);
    });
    (fx.stroke || []).forEach((s) => {
      if (s.position === 'inside') return;
      const ring = strokeRing(can, s.color || '#000000', s.size, 'outside');
      if (ring) compositeCanvas(octx, ring, 0, 0, s.blend || 'normal', s.opacity);
    });
    // 图层本体（填充不透明度只影响本体，不影响样式）
    if (fo > 0) {
      octx.save();
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.globalAlpha = fo;
      octx.drawImage(can, 0, 0);
      octx.restore();
    }
    // 颜色叠加 / 渐变叠加
    (fx.solidFill || []).forEach((f) => {
      const sil = silhouette(can, f.color || '#ffffff');
      compositeCanvas(octx, sil, 0, 0, f.blend || 'normal', f.opacity);
    });
    (fx.gradientOverlay || []).forEach((go) => {
      const gc = gradientOverlayCanvas(W, H, go);
      if (!gc) return;
      const gx = gc.getContext('2d');
      gx.globalCompositeOperation = 'destination-in';
      gx.drawImage(silhouette(can, '#ffffff'), 0, 0);
      compositeCanvas(octx, gc, 0, 0, go.blend || 'normal', go.opacity);
    });
    // 内阴影 / 内发光 / 内描边
    (fx.innerShadow || []).forEach((d) => {
      const o = shadowOffset(d.angle, d.distance);
      const t = innerFxCanvas(can, d.color || '#000000', o.dx, o.dy, d.size);
      compositeCanvas(octx, t, 0, 0, d.blend || 'normal', d.opacity);
    });
    (fx.innerGlow || []).forEach((g) => {
      const t = innerFxCanvas(can, g.color || '#ffffbe', 0, 0, Math.max(1, g.size));
      compositeCanvas(octx, t, 0, 0, g.blend || 'normal', g.opacity);
    });
    (fx.stroke || []).forEach((s) => {
      if (s.position === 'outside') return;
      const ring = strokeRing(can, s.color || '#000000', s.size, s.position === 'center' ? 'center' : 'inside');
      if (ring) compositeCanvas(octx, ring, 0, 0, s.blend || 'normal', s.opacity);
    });
    return out;
  }

  function tempBounds(layer, extraPad) {
    const b = layerBounds(layer);
    const pad = 4 + (extraPad || 0);
    if (layer.rotation) {
      const rad = (num(layer.rotation, 0) * Math.PI) / 180;
      const rw = Math.abs(b.w * Math.cos(rad)) + Math.abs(b.h * Math.sin(rad));
      const rh = Math.abs(b.w * Math.sin(rad)) + Math.abs(b.h * Math.cos(rad));
      return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rw: rw + pad * 2, rh: rh + pad * 2, b: b, pad: pad };
    }
    return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rw: b.w + pad * 2, rh: b.h + pad * 2, b: b, pad: pad };
  }

  function paintSingleLayer(ctx, layer, doc) {
    if (!layer || layer.visible === false) return;
    if (layer.type === 'adjustment') { applyAdjustment(ctx, layer); return; }
    const op = clamp(num(layer.opacity, 1), 0, 1);
    if (op <= 0) return;
    if (layer.type === 'group') {
      const W = doc.width, H = doc.height;
      const pt = layer.blend === 'pass-through';
      const hasFx = fxActive(layer.fx);
      const hasMask = !!layer.mask;
      // 穿透组：不孤立合成，子层直接画到父画布（与 Photoshop 一致）
      if (pt && op >= 1 && !hasMask && !hasFx) {
        renderLayers(ctx, layer.children || [], doc);
        return;
      }
      const tmp = fullTemp(W, H);
      renderLayers(tmp.ctx, layer.children || [], doc);
      if (hasMask) {
        const im = C.getImage(layer.mask);
        if (!im) C.loadImage(layer.mask).then(() => { if (window.__psDirty) window.__psDirty(); });
        else {
          tmp.ctx.save();
          tmp.ctx.setTransform(1, 0, 0, 1, 0, 0);
          tmp.ctx.globalCompositeOperation = 'destination-in';
          tmp.ctx.globalAlpha = 1;
          tmp.ctx.drawImage(im, 0, 0, W, H);
          tmp.ctx.restore();
        }
      }
      const outCan = hasFx ? applyFx(tmp.canvas, layer.fx, 1) : tmp.canvas;
      compositeCanvas(ctx, outCan, 0, 0, pt ? 'normal' : layer.blend, op);
      return;
    }
    const hasFx = fxActive(layer.fx);
    const fo = typeof layer.fillOpacity === 'number' ? clamp(num(layer.fillOpacity, 1), 0, 1) : 1;
    const custom = isCustomBlend(layer.blend) && layer.blend !== 'normal';
    const opaqueFast = !layer.mask && !num(layer.rotation, 0) && !hasFx && fo >= 1 && !custom;
    if (opaqueFast) {
      ctx.save();
      ctx.globalAlpha = op;
      ctx.globalCompositeOperation = C.BLEND_MAP[layer.blend] || 'source-over';
      ctx.translate(num(layer.x, 0), num(layer.y, 0));
      drawLocal(ctx, layer);
      ctx.restore();
      return;
    }
    // 需要临时画布：旋转 / 蒙版 / 图层样式 / 填充不透明度 / 自定义混合
    if (layer.mask) {
      if (!C.getImage(layer.mask)) C.loadImage(layer.mask).then(() => { if (window.__psDirty) window.__psDirty(); });
    }
    const pad = hasFx ? fxPadding(layer.fx) : 0;
    const tb = tempBounds(layer, pad);
    const tw = Math.max(1, Math.ceil(tb.rw)), th = Math.max(1, Math.ceil(tb.rh));
    const tmp = makeCanvas(tw, th);
    const tctx = tmp.getContext('2d');
    const b = tb.b;
    const rad = (num(layer.rotation, 0) * Math.PI) / 180;
    tctx.save();
    tctx.translate(tw / 2, th / 2);
    if (rad) tctx.rotate(rad);
    tctx.translate(-tb.cx, -tb.cy);
    tctx.translate(num(layer.x, 0), num(layer.y, 0));
    drawLocal(tctx, layer);
    if (layer.mask) {
      const im = C.getImage(layer.mask);
      if (im) {
        tctx.globalCompositeOperation = 'destination-in';
        tctx.globalAlpha = 1;
        tctx.drawImage(im, 0, 0, Math.abs(num(layer.w, b.w)), Math.abs(num(layer.h, b.h)));
      }
    }
    tctx.restore();
    const outCan = hasFx ? applyFx(tmp, layer.fx, fo) : tmp;
    const alpha = hasFx ? op : op * fo;
    compositeCanvas(ctx, outCan, tb.cx - tw / 2, tb.cy - th / 2, layer.blend, alpha);
  }

  function renderLayers(ctx, layers, doc) {
    const W = doc.width, H = doc.height;
    let i = 0;
    while (i < layers.length) {
      const l = layers[i];
      if (l.clip && i > 0) { i++; continue; }
      const clips = [];
      let j = i + 1;
      while (j < layers.length && layers[j].clip) { clips.push(layers[j]); j++; }
      if (clips.length) {
        if (l.visible !== false && l.type !== 'adjustment') {
          paintSingleLayer(ctx, l, doc);
          const sil = fullTemp(W, H);
          // 剪贴蒙版取基底图层的不透明区域轮廓：不受基底自身不透明度/混合影响
          paintSingleLayer(sil.ctx, Object.assign({}, l, { opacity: 1, blend: 'normal' }), doc);
          clips.forEach((cl) => {
            if (!cl.visible) return;
            const lc = fullTemp(W, H);
            // 剪贴层在临时画布上按原样绘制（不透明度/混合延后到合成时只应用一次）
            paintSingleLayer(lc.ctx, Object.assign({}, cl, { opacity: 1, blend: 'normal' }), doc);
            lc.ctx.save();
            lc.ctx.setTransform(1, 0, 0, 1, 0, 0);
            lc.ctx.globalCompositeOperation = 'destination-in';
            lc.ctx.globalAlpha = 1;
            lc.ctx.drawImage(sil.canvas, 0, 0);
            lc.ctx.restore();
            compositeCanvas(ctx, lc.canvas, 0, 0, cl.blend, clamp(num(cl.opacity, 1), 0, 1));
          });
        }
      } else {
        paintSingleLayer(ctx, l, doc);
      }
      i = j;
    }
  }

  function renderDoc(ctx, doc, fx) {
    const W = doc.width, H = doc.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    if (doc.bg && doc.bg !== 'transparent') {
      ctx.fillStyle = doc.bg;
      ctx.fillRect(0, 0, W, H);
    }
    const fid = doc.fidelity;
    if (fid && fid.enabled !== false && fx && fx.ready && fx.canvas) {
      ctx.drawImage(fx.canvas, num(fid.ox, 0), num(fid.oy, 0));
    }
    renderLayers(ctx, doc.layers || [], doc);
    ctx.restore();
  }

  /* ---------------- 命中测试 ---------------- */
  function rotatePoint(x, y, cx, cy, deg) {
    const rad = (-deg * Math.PI) / 180;
    const dx = x - cx, dy = y - cy;
    return { x: cx + dx * Math.cos(rad) - dy * Math.sin(rad), y: cy + dx * Math.sin(rad) + dy * Math.cos(rad) };
  }
  function pointInLayer(layer, x, y) {
    const b = layerBounds(layer);
    if (!b) return false;
    let px = x, py = y;
    if (num(layer.rotation, 0)) {
      const r = rotatePoint(x, y, b.x + b.w / 2, b.y + b.h / 2, num(layer.rotation, 0));
      px = r.x; py = r.y;
    }
    if (layer.type === 'shape' && (layer.shape === 'line' || layer.shape === 'arrow')) {
      const x1 = num(layer.x, 0), y1 = num(layer.y, 0);
      const x2 = x1 + num(layer.w, 0), y2 = y1 + num(layer.h, 0);
      const dx = x2 - x1, dy = y2 - y1;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((x - x1) * dx + (y - y1) * dy) / len2;
      t = clamp(t, 0, 1);
      const qx = x1 + t * dx, qy = y1 + t * dy;
      const dist = Math.hypot(x - qx, y - qy);
      return dist <= Math.max(10, num(layer.strokeWidth, 8) / 2 + 6);
    }
    return px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
  }
  function hitTest(layers, x, y) {
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (l.visible === false) continue;
      if (l.type === 'adjustment') continue;
      if (l.type === 'group') {
        if (hitTest(l.children || [], x, y)) return l;
        continue;
      }
      if (pointInLayer(l, x, y)) return l;
    }
    return null;
  }

  window.PSRender = {
    makeCanvas, createLayer, locate, layerBounds, textLayoutSafe,
    drawLocal, paintSingleLayer, renderLayers, renderDoc,
    hitTest, pointInLayer, rotatePoint, filterString,
  };
})();
