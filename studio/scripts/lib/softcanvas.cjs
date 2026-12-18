'use strict';
/* 最小软件 2D canvas。
   只为让 Node 里的场景代码能生成贴图（招牌、售货机面板、光晕）。
   支持：纯色/线性/径向渐变填充、矩形、圆、多边形、文字占位块。
   浏览器里用的是真 canvas，这里只是"够用"。

   为什么需要它：three.js 的 CanvasTexture 在 Node 里没有 document，
   没有它就渲染不出带贴图的画面，也就无从判断招牌排版对不对。 */

function parseColor(str){
  if (typeof str !== 'string') return [255, 255, 255, 1];
  const s = str.trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m){
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a];
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m){
    const p = m[1].split(',').map(v => parseFloat(v));
    return [p[0] | 0, p[1] | 0, p[2] | 0, p.length > 3 ? p[3] : 1];
  }
  return [255, 255, 255, 1];
}

class Gradient {
  constructor(kind, coords){
    this.kind = kind; this.coords = coords; this.stops = [];
  }
  addColorStop(t, c){ this.stops.push([t, parseColor(c)]); this.stops.sort((a, b) => a[0] - b[0]); }
  at(x, y){
    let t;
    if (this.kind === 'linear'){
      const [x0, y0, x1, y1] = this.coords;
      const dx = x1 - x0, dy = y1 - y0;
      const len2 = dx * dx + dy * dy || 1;
      t = ((x - x0) * dx + (y - y0) * dy) / len2;
    } else {
      const [x0, y0, r0, x1, y1, r1] = this.coords;
      const d = Math.hypot(x - x1, y - y1);
      t = (d - r0) / ((r1 - r0) || 1);
    }
    t = Math.max(0, Math.min(1, t));
    const st = this.stops;
    if (!st.length) return [0, 0, 0, 1];
    if (t <= st[0][0]) return st[0][1];
    if (t >= st[st.length - 1][0]) return st[st.length - 1][1];
    for (let i = 0; i < st.length - 1; i++){
      const [t0, c0] = st[i], [t1, c1] = st[i + 1];
      if (t >= t0 && t <= t1){
        const k = (t - t0) / ((t1 - t0) || 1);
        return [0, 1, 2, 3].map(j => c0[j] + (c1[j] - c0[j]) * k);
      }
    }
    return st[0][1];
  }
}

class Ctx2D {
  constructor(cv){
    this.cv = cv;
    this.fillStyle = '#000';
    this.strokeStyle = '#000';
    this.font = '16px sans-serif';
    this.textAlign = 'left';
    this.textBaseline = 'alphabetic';
    this.globalAlpha = 1;
    this.lineWidth = 1;
    this._path = [];
    this._cur = null;
    this._m = [1, 0, 0, 1, 0, 0];
    this._stack = [];
  }

  save(){ this._stack.push([this._m.slice(), this.fillStyle, this.strokeStyle, this.globalAlpha, this.font, this.textAlign, this.textBaseline]); }
  restore(){
    const s = this._stack.pop();
    if (!s) return;
    [this._m, this.fillStyle, this.strokeStyle, this.globalAlpha, this.font, this.textAlign, this.textBaseline] = s;
  }
  translate(x, y){ const m = this._m; m[4] += m[0] * x + m[2] * y; m[5] += m[1] * x + m[3] * y; }
  scale(x, y){ const m = this._m; m[0] *= x; m[1] *= x; m[2] *= y; m[3] *= y; }
  rotate(a){
    const m = this._m, c = Math.cos(a), s = Math.sin(a);
    const a0 = m[0] * c + m[2] * s, a1 = m[1] * c + m[3] * s;
    const b0 = m[0] * -s + m[2] * c, b1 = m[1] * -s + m[3] * c;
    m[0] = a0; m[1] = a1; m[2] = b0; m[3] = b1;
  }
  _tx(x, y){ const m = this._m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }

  clearRect(x, y, w, h){
    const cv = this.cv;
    for (let j = Math.max(0, y | 0); j < Math.min(cv.height, (y + h) | 0); j++)
      for (let i = Math.max(0, x | 0); i < Math.min(cv.width, (x + w) | 0); i++){
        const k = (j * cv.width + i) * 4;
        cv.buf[k] = cv.buf[k + 1] = cv.buf[k + 2] = cv.buf[k + 3] = 0;
      }
  }

  beginPath(){ this._path = []; this._cur = null; }
  moveTo(x, y){ this._cur = [this._tx(x, y)]; this._path.push(this._cur); }
  lineTo(x, y){ if (!this._cur) this.moveTo(x, y); else this._cur.push(this._tx(x, y)); }
  closePath(){ if (this._cur && this._cur.length) this._cur.push(this._cur[0].slice()); }
  arc(cx, cy, r, a0, a1, ccw){
    if (!this._cur){ this._cur = []; this._path.push(this._cur); }
    const n = Math.max(8, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 18)));
    for (let i = 0; i <= n; i++){
      let a = a0 + (a1 - a0) * (i / n);
      if (ccw && a1 < a0) a = a0 - (a0 - a1) * (i / n);
      this._cur.push(this._tx(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
    }
  }
  arcTo(x1, y1, x2, y2, r){ this.lineTo(x1, y1); }
  quadraticCurveTo(cx, cy, x, y){ this.lineTo(cx, cy); this.lineTo(x, y); }
  bezierCurveTo(a, b, c, d, e, f){ this.lineTo(a, b); this.lineTo(c, d); this.lineTo(e, f); }
  roundRect(x, y, w, h, r){
    const rr = typeof r === 'number' ? r : (Array.isArray(r) ? r[0] : 0);
    this.moveTo(x + rr, y);
    this.lineTo(x + w - rr, y); this.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
    this.lineTo(x + w, y + h - rr); this.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
    this.lineTo(x + rr, y + h); this.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
    this.lineTo(x, y + rr); this.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5);
    this.closePath();
  }
  rect(x, y, w, h){
    this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath();
  }
  ellipse(cx, cy, rx, ry){ this.arc(cx, cy, Math.max(rx, ry), 0, Math.PI * 2); }

  createLinearGradient(x0, y0, x1, y1){ return new Gradient('linear', [x0, y0, x1, y1]); }
  createRadialGradient(x0, y0, r0, x1, y1, r1){ return new Gradient('radial', [x0, y0, r0, x1, y1, r1]); }

  /* 扫描线 + 奇偶规则。多边形按顶点 y 分桶，逐行求交点。 */
  _fillPoly(pts, style){
    if (pts.length < 3) return;
    const cv = this.cv;
    let minY = Infinity, maxY = -Infinity;
    for (const p of pts){ if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
    const y0 = Math.max(0, Math.ceil(minY - 0.5));
    const y1 = Math.min(cv.height - 1, Math.floor(maxY - 0.5));
    const grad = style instanceof Gradient ? style : null;
    const solid = grad ? null : parseColor(style);
    for (let y = y0; y <= y1; y++){
      const sy = y + 0.5;
      const xs = [];
      for (let i = 0, n = pts.length; i < n; i++){
        const a = pts[i], b = pts[(i + 1) % n];
        if ((a[1] <= sy && b[1] > sy) || (b[1] <= sy && a[1] > sy)){
          xs.push(a[0] + (sy - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2){
        const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
        const xb = Math.min(cv.width - 1, Math.floor(xs[k + 1] - 0.5));
        for (let x = xa; x <= xb; x++){
          const c = grad ? grad.at(x + 0.5, sy) : solid;
          const o = (y * cv.width + x) * 4;
          const a = c[3] * this.globalAlpha;
          const inv = 1 - a;
          cv.buf[o] = cv.buf[o] * inv + c[0] * a;
          cv.buf[o + 1] = cv.buf[o + 1] * inv + c[1] * a;
          cv.buf[o + 2] = cv.buf[o + 2] * inv + c[2] * a;
          cv.buf[o + 3] = cv.buf[o + 3] * inv + 255 * a;
        }
      }
    }
  }

  fill(){ const s = this.fillStyle; for (const p of this._path) this._fillPoly(p, s); }
  stroke(){
    /* 描边：把每条边变成一个细长四边形填充 */
    const s = this.strokeStyle, lw = Math.max(0.5, this.lineWidth);
    const paths = this._path.map(p => p.slice());
    for (const p of paths){
      for (let i = 0; i + 1 < p.length; i++){
        const [ax, ay] = p[i], [bx, by] = p[i + 1];
        const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
        if (len < 1e-6) continue;
        const nx = -dy / len * lw / 2, ny = dx / len * lw / 2;
        this._fillPoly([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]], s);
      }
    }
  }
  fillRect(x, y, w, h){
    const a = this._tx(x, y), b = this._tx(x + w, y), c = this._tx(x + w, y + h), d = this._tx(x, y + h);
    this._fillPoly([a, b, c, d], this.fillStyle);
  }
  strokeRect(x, y, w, h){ this.beginPath(); this.rect(x, y, w, h); this.stroke(); }

  _fontSize(){
    const m = /(\d+(?:\.\d+)?)px/.exec(this.font || '');
    return m ? parseFloat(m[1]) : 16;
  }
  measureText(str){
    const fs = this._fontSize();
    let w = 0;
    for (const ch of String(str)) w += (ch.charCodeAt(0) > 0x2E80 ? 1.0 : 0.58) * fs;
    return { width: w };
  }
  /* 文字用圆角占位块代替：宽度按 measureText，高度按字号，
     这样招牌的排版、间距、占比都能在预览里判断，只是看不出字形。 */
  fillText(str, x, y){
    const fs = this._fontSize();
    const m = /(\d+)\s*$/.exec(this.font || '');
    const weight = m ? parseInt(m[1], 10) : 400;
    const adv = this.measureText(str).width;
    let ox = x;
    if (this.textAlign === 'center') ox = x - adv / 2;
    else if (this.textAlign === 'right' || this.textAlign === 'end') ox = x - adv;
    let oy = y;
    if (this.textBaseline === 'middle') oy = y - fs * 0.5;
    else if (this.textBaseline === 'top' || this.textBaseline === 'hanging') oy = y;
    else oy = y - fs * 0.78;
    const thin = weight < 600 ? 0.62 : 0.86;
    let cx = ox;
    for (const ch of String(str)){
      const cw = (ch.charCodeAt(0) > 0x2E80 ? 1.0 : 0.58) * fs;
      if (ch !== ' '){
        const pad = cw * (1 - thin) / 2;
        const h = fs * (weight < 600 ? 0.46 : 0.74);
        const ty = oy + (fs - h) / 2;
        this._fillPoly([[cx + pad, ty], [cx + cw - pad, ty], [cx + cw - pad, ty + h], [cx + pad, ty + h]], this.fillStyle);
      }
      cx += cw;
    }
  }
  drawImage(){ /* 未实现 */ }
}

class SoftCanvas {
  constructor(w, h){
    this.width = w; this.height = h;
    this.buf = new Float32Array(w * h * 4);
    this._ctx = new Ctx2D(this);
  }
  getContext(){ return this._ctx; }
  /* 取 RGBA（0~255）给光栅器当贴图用 */
  toTexture(){
    return { width: this.width, height: this.height, data: this.buf, flipY: true };
  }
}

module.exports = { SoftCanvas, Ctx2D, parseColor, Gradient };
