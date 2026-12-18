'use strict';
/* 软件光栅器：把 three.js 场景在 Node 里真渲染成像素。
   目的不是替代 WebGL，而是让我在改设计时能看见画面——
   之前盲写 CSS/three 场景导致"看着像纸箱"却不知道，就是缺这个。

   支持：
     - MeshToonMaterial（3 段色阶）+ 多光源 + 环境光
     - MeshBasicMaterial（纯色 / 贴图 / 透明 / 加色）
     - ShaderMaterial + BackSide（背面外扩描边）
     - Sprite（加色光晕）
     - 地面镜面反射（第二遍镜像相机渲染）
     - 单张阴影贴图（平行光 / 聚光灯）
   不支持：点光源阴影、点光源立方体阴影、逐顶点动画。
*/

const { SoftCanvas } = require('./softcanvas.cjs');

const GRAD3 = [92 / 255, 176 / 255, 255 / 255];
const NEAR_EPS = 0.05;

function srgb2lin(c){
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function lin2srgb(c){
  if (c <= 0) return 0;
  if (c >= 1) return 255;
  return (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255;
}

class SoftRenderer {
  constructor(THREE, W, H){
    this.THREE = THREE;
    this.W = W; this.H = H;
    this.col = new Float32Array(W * H * 3);
    this.zb = new Float32Array(W * H);
    this.shadowMaps = [];
    this.stats = { tris: 0, px: 0, meshes: 0 };
    this._tex = new Map();
  }

  /* ---------- 背景 ---------- */
  clear(bg){
    const { W, H, col } = this;
    for (let y = 0; y < H; y++){
      for (let x = 0; x < W; x++){
        const c = typeof bg === 'function' ? bg(x, y) : bg;
        const o = (y * W + x) * 3;
        col[o] = c[0]; col[o + 1] = c[1]; col[o + 2] = c[2];
      }
    }
    this.zb.fill(Infinity);
  }

  /* ---------- 收集 ---------- */
  _collect(root){
    const out = [];
    const walk = o => {
      if (!o.visible) return;
      if (o.isMesh || o.isSprite) out.push(o);
      for (const c of o.children) walk(c);
    };
    walk(root);
    return out;
  }

  _texOf(mat){
    const map = mat.map || (mat.uniforms && mat.uniforms.tMap && mat.uniforms.tMap.value);
    if (!map) return null;
    return this._texOfAny(map);
  }

  _texOfAny(map){
    if (!map) return null;
    if (this._tex.has(map)) return this._tex.get(map);
    let t = null;
    const img = map.image;
    if (img && img.getContext){
      t = img.toTexture();
    } else if (img && img.buf){
      t = img.toTexture();
    }
    this._tex.set(map, t);
    return t;
  }

  _sampleTex(t, u, v){
    if (!t) return [1, 1, 1, 1];
    const W = t.width, H = t.height;
    let x = u * W, y = (1 - v) * H;
    x = Math.max(0, Math.min(W - 1, Math.floor(x)));
    y = Math.max(0, Math.min(H - 1, Math.floor(y)));
    const o = (y * W + x) * 4;
    return [srgb2lin(t.data[o]), srgb2lin(t.data[o + 1]), srgb2lin(t.data[o + 2]), t.data[o + 3] / 255];
  }

  /* ---------- 阴影贴图 ---------- */
  buildShadows(scene){
    const THREE = this.THREE;
    this.shadowMaps = [];
    scene.updateMatrixWorld(true);
    const lights = [];
    scene.traverse(o => { if (o.isLight && o.castShadow) lights.push(o); });
    for (const light of lights){
      if (light.isPointLight) continue; /* 不支持立方体阴影 */
      const size = (light.shadow && light.shadow.mapSize && light.shadow.mapSize.x) || 1024;
      const sc = light.shadow.camera;
      let cam;
      if (light.isDirectionalLight){
        cam = new THREE.OrthographicCamera(sc.left, sc.right, sc.top, sc.bottom, sc.near, sc.far);
      } else {
        const fov = (light.angle ? light.angle * 2 : 60) * 180 / Math.PI;
        cam = new THREE.PerspectiveCamera(fov, 1, sc.near, sc.far);
      }
      const lp = new THREE.Vector3(), lt = new THREE.Vector3();
      light.getWorldPosition(lp);
      light.target.getWorldPosition(lt);
      cam.position.copy(lp);
      cam.up.set(0, 1, 0);
      cam.lookAt(lt);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();

      const depth = new Float32Array(size * size).fill(Infinity);
      const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      const objs = this._collect(scene).filter(o => o.isMesh && o.castShadow && !o.material.transparent &&
        !(o.material.isShaderMaterial && o.material.side === THREE.BackSide));
      for (const o of objs) this._rasterDepth(o, vp, size, depth);
      this.shadowMaps.push({ light, depth, size, vp });
    }
  }

  _rasterDepth(obj, vp, size, depth){
    const THREE = this.THREE;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    if (!pos) return;
    const idx = geo.index;
    const m = obj.matrixWorld;
    const v = new THREE.Vector3();
    const n = idx ? idx.count : pos.count;
    const P = new Float32Array(n * 3), Wc = new Float32Array(n);
    for (let i = 0; i < n; i++){
      const k = idx ? idx.getX(i) : i;
      v.fromBufferAttribute(pos, k).applyMatrix4(m);
      const c = new THREE.Vector4(v.x, v.y, v.z, 1).applyMatrix4(vp);
      P[i * 3] = (c.x / c.w * 0.5 + 0.5) * size;
      P[i * 3 + 1] = (1 - (c.y / c.w * 0.5 + 0.5)) * size;
      P[i * 3 + 2] = c.z / c.w;
      Wc[i] = c.w;
    }
    for (let t = 0; t + 2 < n; t += 3){
      if (Wc[t] <= 0.02 || Wc[t + 1] <= 0.02 || Wc[t + 2] <= 0.02) continue;
      this._triDepth(P, t * 3, t * 3 + 3, t * 3 + 6, size, depth);
    }
  }

  _triDepth(P, a, b, c, size, depth){
    const x0 = P[a], y0 = P[a + 1], z0 = P[a + 2];
    const x1 = P[b], y1 = P[b + 1], z1 = P[b + 2];
    const x2 = P[c], y2 = P[c + 1], z2 = P[c + 2];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) return;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2)));
    const inv = 1 / area;
    for (let y = minY; y <= maxY; y++){
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++){
        const px = x + 0.5;
        const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv;
        const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * z0 + w1 * z1 + w2 * z2;
        const o = y * size + x;
        if (z < depth[o]) depth[o] = z;
      }
    }
  }

  _shadowed(light, wx, wy, wz){
    for (const sm of this.shadowMaps){
      if (sm.light !== light) continue;
      const c = this._v4.set(wx, wy, wz, 1).applyMatrix4(sm.vp);
      if (c.w <= 0) return false;
      const u = c.x / c.w * 0.5 + 0.5, v = 1 - (c.y / c.w * 0.5 + 0.5);
      if (u < 0 || u > 1 || v < 0 || v > 1) return false;
      const sx = Math.min(sm.size - 1, Math.floor(u * sm.size));
      const sy = Math.min(sm.size - 1, Math.floor(v * sm.size));
      const d = sm.depth[sy * sm.size + sx];
      const bias = (light.shadow && light.shadow.bias) || -0.002;
      return (c.z / c.w) > d + Math.abs(bias);
    }
    return false;
  }

  /* ---------- 主渲染 ---------- */
  render(scene, camera, opts){
    const THREE = this.THREE;
    const o = opts || {};
    this._v4 = this._v4 || new THREE.Vector4();
    this.stats = { tris: 0, px: 0, meshes: 0 };
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    const objs = this._collect(scene);
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);

    const opaque = [], transp = [];
    for (const obj of objs){
      if (o.skip && o.skip(obj)) continue;
      const mat = obj.material;
      if (obj.isSprite){ transp.push(obj); continue; }
      const isOutline = mat.isShaderMaterial && mat.side === THREE.BackSide;
      if (mat.transparent || isOutline && false) transp.push(obj);
      else if (mat.transparent) transp.push(obj);
      else opaque.push(obj);
    }
    for (const obj of opaque) this._drawMesh(obj, vp, camPos, camera, false, o);
    transp.sort((a, b) => this._dist(b, camPos) - this._dist(a, camPos));
    for (const obj of transp){
      if (obj.isSprite) this._drawSprite(obj, camera, camPos);
      else this._drawMesh(obj, vp, camPos, camera, true, o);
    }
  }

  _dist(obj, camPos){
    if (obj.userData && obj.userData.sortZ !== undefined) return obj.userData.sortZ;
    const p = new this.THREE.Vector3().setFromMatrixPosition(obj.matrixWorld);
    return p.distanceTo(camPos);
  }

  _drawSprite(sprite, camera, camPos){
    const THREE = this.THREE;
    const mat = sprite.material;
    const tex = this._texOf(mat);
    const c = new THREE.Vector3().setFromMatrixPosition(sprite.matrixWorld);
    const sc = new THREE.Vector3().setFromMatrixScale(sprite.matrixWorld);
    const right = new THREE.Vector3(), up = new THREE.Vector3();
    camera.matrixWorld.extractBasis(right, up, new THREE.Vector3());
    const hw = sc.x / 2, hh = sc.y / 2;
    const corners = [
      c.clone().addScaledVector(right, -hw).addScaledVector(up, -hh),
      c.clone().addScaledVector(right, hw).addScaledVector(up, -hh),
      c.clone().addScaledVector(right, hw).addScaledVector(up, hh),
      c.clone().addScaledVector(right, -hw).addScaledVector(up, hh)
    ];
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const clip = corners.map(p => new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)));
    if (clip.some(c2 => c2.w <= 0.02)) return;
    const col = mat.color ? [mat.color.r, mat.color.g, mat.color.b] : [1, 1, 1];
    const op = mat.opacity === undefined ? 1 : mat.opacity;
    const additive = mat.blending === THREE.AdditiveBlending;
    const S = clip.map(c2 => [(c2.x / c2.w * 0.5 + 0.5) * this.W, (1 - (c2.y / c2.w * 0.5 + 0.5)) * this.H, c2.z / c2.w]);
    this._quad(S, uvs, (u, v) => {
      const t = this._sampleTex(tex, u, v);
      const a = t[3] * op;
      return [t[0] * col[0], t[1] * col[1], t[2] * col[2], a];
    }, additive, false);
  }

  _quad(S, uvs, shade, additive, writeDepth){
    const { W, H, col, zb } = this;
    const minX = Math.max(0, Math.floor(Math.min(S[0][0], S[1][0], S[2][0], S[3][0])));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(S[0][0], S[1][0], S[2][0], S[3][0])));
    const minY = Math.max(0, Math.floor(Math.min(S[0][1], S[1][1], S[2][1], S[3][1])));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(S[0][1], S[1][1], S[2][1], S[3][1])));
    for (let y = minY; y <= maxY; y++){
      for (let x = minX; x <= maxX; x++){
        const px = x + 0.5, py = y + 0.5;
        const d = (ax, ay, bx, by) => (bx - ax) * (py - ay) - (px - ax) * (by - ay);
        const d0 = d(S[0][0], S[0][1], S[1][0], S[1][1]);
        const d1 = d(S[1][0], S[1][1], S[2][0], S[2][1]);
        const d2 = d(S[2][0], S[2][1], S[3][0], S[3][1]);
        const d3 = d(S[3][0], S[3][1], S[0][0], S[0][1]);
        if ((d0 < 0 || d1 < 0 || d2 < 0 || d3 < 0) && (d0 > 0 || d1 > 0 || d2 > 0 || d3 > 0)) continue;
        const tot = d0 + d1 + d2 + d3;
        if (Math.abs(tot) < 1e-9) continue;
        const w0 = d2 / tot, w1 = d3 / tot, w2 = d0 / tot, w3 = d1 / tot;
        const u = w0 * uvs[0][0] + w1 * uvs[1][0] + w2 * uvs[2][0] + w3 * uvs[3][0];
        const v = w0 * uvs[0][1] + w1 * uvs[1][1] + w2 * uvs[2][1] + w3 * uvs[3][1];
        const z = w0 * S[0][2] + w1 * S[1][2] + w2 * S[2][2] + w3 * S[3][2];
        const o2 = y * W + x;
        if (z > zb[o2]) continue;
        const c = shade(u, v);
        if (!c) continue;
        this._blend(o2, c, additive);
        if (writeDepth) zb[o2] = z;
      }
    }
  }

  _blend(o, c, additive){
    const col = this.col;
    const a = c[3] === undefined ? 1 : c[3];
    if (additive){
      col[o * 3] += c[0] * a; col[o * 3 + 1] += c[1] * a; col[o * 3 + 2] += c[2] * a;
    } else {
      const inv = 1 - a;
      col[o * 3] = col[o * 3] * inv + c[0] * a;
      col[o * 3 + 1] = col[o * 3 + 1] * inv + c[1] * a;
      col[o * 3 + 2] = col[o * 3 + 2] * inv + c[2] * a;
    }
  }

  _drawMesh(obj, vp, camPos, camera, isTransparent, opts){
    const THREE = this.THREE;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    if (!pos) return;
    const mat = obj.material;
    const nor = geo.attributes.normal;
    /* 描边优先用平滑法线 onormal：硬边模型沿原始法线外扩会在角上裂开 */
    const norOut = (mat.isShaderMaterial && mat.side === THREE.BackSide && geo.attributes.onormal)
      ? geo.attributes.onormal : nor;
    const uvA = geo.attributes.uv;
    const idx = geo.index;
    const m = obj.matrixWorld;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const isOutline = mat.isShaderMaterial && mat.side === THREE.BackSide;
    const thick = isOutline ? (mat.uniforms.uT ? mat.uniforms.uT.value : 0) : 0;
    const outlineCol = isOutline && mat.uniforms.uColor ? mat.uniforms.uColor.value : null;

    const n = idx ? idx.count : pos.count;
    const CX = new Float32Array(n), CY = new Float32Array(n), CZ = new Float32Array(n), CW = new Float32Array(n);
    const WX = new Float32Array(n), WY = new Float32Array(n), WZ = new Float32Array(n);
    const NX = new Float32Array(n), NY = new Float32Array(n), NZ = new Float32Array(n);
    const U = new Float32Array(n), V = new Float32Array(n);
    const v3 = new THREE.Vector3(), v4 = new THREE.Vector4();
    for (let i = 0; i < n; i++){
      const k = idx ? idx.getX(i) : i;
      v3.fromBufferAttribute(pos, k);
      if (norOut){
        const nx = norOut.getX(k), ny = norOut.getY(k), nz = norOut.getZ(k);
        if (isOutline && thick){
          const len = Math.hypot(nx, ny, nz) || 1;
          v3.x += nx / len * thick; v3.y += ny / len * thick; v3.z += nz / len * thick;
        }
        const t = new THREE.Vector3(nx, ny, nz).applyMatrix3(nm).normalize();
        NX[i] = t.x; NY[i] = t.y; NZ[i] = t.z;
      }
      v3.applyMatrix4(m);
      WX[i] = v3.x; WY[i] = v3.y; WZ[i] = v3.z;
      v4.set(v3.x, v3.y, v3.z, 1).applyMatrix4(vp);
      CX[i] = v4.x; CY[i] = v4.y; CZ[i] = v4.z; CW[i] = v4.w;
      if (uvA){ U[i] = uvA.getX(k); V[i] = uvA.getY(k); }
    }
    this.stats.meshes++;

    const side = mat.side === undefined ? THREE.FrontSide : mat.side;
    const shade = this._makeShader(mat, obj, opts, outlineCol, isOutline);
    const additive = mat.blending === THREE.AdditiveBlending;
    const writeDepth = !isTransparent && mat.depthWrite !== false;
    const W = this.W, H = this.H;

    /* 顶点记录：保留裁剪空间坐标，才能做近平面裁剪 */
    const mk = i => ({
      cx: CX[i], cy: CY[i], cz: CZ[i], cw: CW[i],
      wx: WX[i], wy: WY[i], wz: WZ[i], nx: NX[i], ny: NY[i], nz: NZ[i], u: U[i], v: V[i]
    });
    const lerpRec = (a, b, t) => {
      const L = k => a[k] + (b[k] - a[k]) * t;
      return {
        cx: L('cx'), cy: L('cy'), cz: L('cz'), cw: L('cw'),
        wx: L('wx'), wy: L('wy'), wz: L('wz'), nx: L('nx'), ny: L('ny'), nz: L('nz'), u: L('u'), v: L('v')
      };
    };
    const clipNear = poly => {
      const out = [];
      for (let i = 0; i < poly.length; i++){
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ain = a.cw >= NEAR_EPS, bin = b.cw >= NEAR_EPS;
        if (ain) out.push(a);
        if (ain !== bin) out.push(lerpRec(a, b, (NEAR_EPS - a.cw) / (b.cw - a.cw)));
      }
      return out;
    };
    const proj = r => {
      r.sx = (r.cx / r.cw * 0.5 + 0.5) * W;
      r.sy = (1 - (r.cy / r.cw * 0.5 + 0.5)) * H;
      r.sz = r.cz / r.cw;
      r.iw = 1 / r.cw;
      return r;
    };

    for (let t = 0; t + 2 < n; t += 3){
      const a = t, b = t + 1, c = t + 2;
      let poly = [mk(a), mk(b), mk(c)];
      /* 关键：不能因为有顶点在相机背后就整块丢掉三角形——
         路面这种横跨相机前后的大平面会被整个丢掉，画面底部就只剩背景色。
         必须像 WebGL 那样按近平面裁剪。 */
      if (poly[0].cw < NEAR_EPS || poly[1].cw < NEAR_EPS || poly[2].cw < NEAR_EPS){
        poly = clipNear(poly);
        if (poly.length < 3) continue;
      }
      for (const r of poly) proj(r);
      /* 朝向：屏幕坐标 y 向下，所以 NDC 逆时针（正面）对应屏幕面积为负 */
      const area = (poly[1].sx - poly[0].sx) * (poly[2].sy - poly[0].sy)
                 - (poly[2].sx - poly[0].sx) * (poly[1].sy - poly[0].sy);
      const front = area < 0;
      if (side === THREE.FrontSide && !front) continue;
      if (side === THREE.BackSide && front) continue;
      for (let i = 1; i + 1 < poly.length; i++){
        this._triVals(poly[0], poly[i], poly[i + 1], shade, additive, writeDepth);
        this.stats.tris++;
      }
    }
  }

  _triVals(r0, r1, r2, shade, additive, writeDepth){
    const { W, H, col, zb } = this;
    const x0 = r0.sx, y0 = r0.sy, x1 = r1.sx, y1 = r1.sy, x2 = r2.sx, y2 = r2.sy;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) return;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) return;
    const inv = 1 / area;
    const iw0 = r0.iw, iw1 = r1.iw, iw2 = r2.iw;
    const z0 = r0.sz, z1 = r1.sz, z2 = r2.sz;
    for (let y = minY; y <= maxY; y++){
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++){
        const px = x + 0.5;
        const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv;
        const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * z0 + w1 * z1 + w2 * z2;
        const o = y * W + x;
        if (z > zb[o]) continue;
        /* 透视校正插值 */
        const iw = w0 * iw0 + w1 * iw1 + w2 * iw2;
        const p0 = w0 * iw0 / iw, p1 = w1 * iw1 / iw, p2 = w2 * iw2 / iw;
        const wx = p0 * r0.wx + p1 * r1.wx + p2 * r2.wx;
        const wy = p0 * r0.wy + p1 * r1.wy + p2 * r2.wy;
        const wz = p0 * r0.wz + p1 * r1.wz + p2 * r2.wz;
        let nx = p0 * r0.nx + p1 * r1.nx + p2 * r2.nx;
        let ny = p0 * r0.ny + p1 * r1.ny + p2 * r2.ny;
        let nz = p0 * r0.nz + p1 * r1.nz + p2 * r2.nz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        const u = p0 * r0.u + p1 * r1.u + p2 * r2.u;
        const v = p0 * r0.v + p1 * r1.v + p2 * r2.v;
        const c3 = shade(wx, wy, wz, nx, ny, nz, u, v, z, x, y);
        if (!c3) continue;
        this._blend(o, c3, additive);
        if (writeDepth) zb[o] = z;
        this.stats.px++;
      }
    }
  }

  /* ---------- 着色 ---------- */
  _makeShader(mat, obj, opts, outlineCol, isOutline){
    const THREE = this.THREE;
    const self = this;

    if (isOutline){
      const c = outlineCol ? [outlineCol.r, outlineCol.g, outlineCol.b, 1] : [0.1, 0.1, 0.1, 1];
      return () => c;
    }

    /* 地面反射：自定义 ShaderMaterial，由 userData.soft 描述 */
    if (mat.userData && mat.userData.soft && mat.userData.soft.kind === 'reflect'){
      const soft = mat.userData.soft;
      const base = soft.baseColor || [0.05, 0.06, 0.09];
      const strength = soft.strength === undefined ? 0.6 : soft.strength;
      const fres = soft.fresnel || 0;
      return (wx, wy, wz, nx, ny, nz, u, v) => {
        /* 和 WebGL 版一致：有底图就直接用底图当基色，没有才退回 baseColor */
        let c = base.slice();
        if (soft.tex){
          const t = self._sampleTex(self._texOfAny(soft.tex), u, v);
          c = [t[0], t[1], t[2]];
        }
        if (soft.rt){
          const p = self._v4.set(wx, wy, wz, 1).applyMatrix4(soft.matrix);
          if (p.w > 0){
            /* soft.matrix 里已经含 0.5 偏置（和 WebGL 的 uTexMatrix 一致），
               这里不能再乘一次，否则采样位置全错、反射等于没有。 */
            const ru = p.x / p.w, rv = 1 - p.y / p.w;
            /* 竖向拉长模糊，和 WebGL 着色器里的 5 次采样保持一致 */
            const w = [0.30, 0.26, 0.20, 0.14, 0.10];
            const off = [0, 0.016, 0.036, 0.060, 0.090];
            let r0 = 0, r1 = 0, r2 = 0;
            for (let i = 0; i < w.length; i++){
              const rc = self._sampleRT(soft.rt, ru, rv + off[i]);
              r0 += rc[0] * w[i]; r1 += rc[1] * w[i]; r2 += rc[2] * w[i];
            }
            const k = strength;
            c = [c[0] + r0 * k, c[1] + r1 * k, c[2] + r2 * k];
          }
        }
        return [c[0], c[1], c[2], 1];
      };
    }

    /* 自定义平面着色（招牌灯箱、屏幕等） */
    if (mat.userData && mat.userData.soft && mat.userData.soft.kind === 'flat'){
      const soft = mat.userData.soft;
      const tex = soft.tex || self._texOf(mat);
      const col = soft.color || (mat.color ? [mat.color.r, mat.color.g, mat.color.b] : [1, 1, 1]);
      const gain = soft.gain === undefined ? 1 : soft.gain;
      return (wx, wy, wz, nx, ny, nz, u, v) => {
        const t = self._sampleTex(tex, u, v);
        return [t[0] * col[0] * gain, t[1] * col[1] * gain, t[2] * col[2] * gain, t[3] * (soft.opacity === undefined ? 1 : soft.opacity)];
      };
    }

    if (mat.isMeshBasicMaterial){
      const tex = self._texOf(mat);
      const col = mat.color ? [mat.color.r, mat.color.g, mat.color.b] : [1, 1, 1];
      const op = mat.opacity === undefined ? 1 : mat.opacity;
      const tint = mat.userData && mat.userData.soft && mat.userData.soft.gain || 1;
      return (wx, wy, wz, nx, ny, nz, u, v) => {
        const t = self._sampleTex(tex, u, v);
        return [t[0] * col[0] * tint, t[1] * col[1] * tint, t[2] * col[2] * tint, t[3] * op];
      };
    }

    /* MeshToonMaterial */
    const tex = self._texOf(mat);
    const albedo = mat.color ? [mat.color.r, mat.color.g, mat.color.b] : [1, 1, 1];
    const em = mat.emissive ? [mat.emissive.r * (mat.emissiveIntensity === undefined ? 1 : mat.emissiveIntensity),
      mat.emissive.g * (mat.emissiveIntensity === undefined ? 1 : mat.emissiveIntensity),
      mat.emissive.b * (mat.emissiveIntensity === undefined ? 1 : mat.emissiveIntensity)] : [0, 0, 0];
    const lights = this._lights || [];
    const amb = this._ambient || [0, 0, 0];
    const opacity = mat.opacity === undefined ? 1 : mat.opacity;

    return (wx, wy, wz, nx, ny, nz, u, v) => {
      const t = self._sampleTex(tex, u, v);
      const ar = albedo[0] * t[0], ag = albedo[1] * t[1], ab = albedo[2] * t[2];
      let ir = amb[0], ig = amb[1], ib = amb[2];
      for (const L of lights){
        let lx, ly, lz, att = 1;
        if (L.type === 'dir'){
          lx = L.dx; ly = L.dy; lz = L.dz;
        } else {
          const ddx = L.px - wx, ddy = L.py - wy, ddz = L.pz - wz;
          const dist = Math.hypot(ddx, ddy, ddz) || 1e-6;
          lx = ddx / dist; ly = ddy / dist; lz = ddz / dist;
          let fall = 1 / Math.max(Math.pow(dist, L.decay), 0.01);
          if (L.distance > 0){
            const k = Math.max(0, 1 - Math.pow(dist / L.distance, 4));
            fall *= k * k;
          }
          att = fall;
          if (L.type === 'spot'){
            const cosA = -(lx * L.sx + ly * L.sy + lz * L.sz);
            const cosOuter = Math.cos(L.angle);
            const cosInner = Math.cos(L.angle * (1 - L.penumbra));
            att *= Math.max(0, Math.min(1, (cosA - cosOuter) / ((cosInner - cosOuter) || 1e-6)));
          }
          if (att <= 0) continue;
        }
        const dotNL = nx * lx + ny * ly + nz * lz;
        const uu = dotNL * 0.5 + 0.5;
        const band = uu < 1 / 3 ? GRAD3[0] : (uu < 2 / 3 ? GRAD3[1] : GRAD3[2]);
        if (L.castShadow && self._shadowed(L.ref, wx, wy, wz)) continue;
        const k = band * att * L.intensity;
        ir += L.r * k; ig += L.g * k; ib += L.b * k;
      }
      const s = 1 / Math.PI;
      return [ar * ir * s + em[0], ag * ig * s + em[1], ab * ib * s + em[2], opacity * t[3]];
    };
  }

  _sampleRT(rt, u, v){
    if (u < 0 || u > 1 || v < 0 || v > 1) return [0, 0, 0];
    const x = Math.min(rt.W - 1, Math.max(0, Math.floor(u * rt.W)));
    const y = Math.min(rt.H - 1, Math.max(0, Math.floor(v * rt.H)));
    const o = (y * rt.W + x) * 3;
    return [rt.col[o], rt.col[o + 1], rt.col[o + 2]];
  }

  /* 灯光要在渲染前登记（着色器里要用） */
  prepare(scene){
    const THREE = this.THREE;
    this._lights = [];
    let amb = [0, 0, 0];
    scene.traverse(o => {
      if (!o.isLight) return;
      const c = o.color;
      if (o.isAmbientLight){
        amb = [amb[0] + c.r * o.intensity, amb[1] + c.g * o.intensity, amb[2] + c.b * o.intensity];
        return;
      }
      if (o.isHemisphereLight){
        amb = [amb[0] + c.r * o.intensity * 0.5, amb[1] + c.g * o.intensity * 0.5, amb[2] + c.b * o.intensity * 0.5];
        return;
      }
      const L = {
        ref: o, type: 'point', r: c.r, g: c.g, b: c.b, intensity: o.intensity,
        decay: o.decay === undefined ? 2 : o.decay, distance: o.distance || 0, castShadow: !!o.castShadow
      };
      const p = new THREE.Vector3();
      o.getWorldPosition(p);
      L.px = p.x; L.py = p.y; L.pz = p.z;
      if (o.isDirectionalLight){
        const t = new THREE.Vector3();
        o.target.getWorldPosition(t);
        const d = t.sub(p).normalize();
        L.type = 'dir'; L.dx = -d.x; L.dy = -d.y; L.dz = -d.z;
      } else if (o.isSpotLight){
        const t = new THREE.Vector3();
        o.target.getWorldPosition(t);
        const d = t.sub(p).normalize();
        L.type = 'spot'; L.sx = d.x; L.sy = d.y; L.sz = d.z;
        L.angle = o.angle; L.penumbra = o.penumbra || 0;
      }
      this._lights.push(L);
    });
    this._ambient = amb;
  }

  /* ---------- 输出 ---------- */
  toBuffer(){
    const { W, H, col } = this;
    const out = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++){
      out[i * 4] = lin2srgb(col[i * 3]);
      out[i * 4 + 1] = lin2srgb(col[i * 3 + 1]);
      out[i * 4 + 2] = lin2srgb(col[i * 3 + 2]);
      out[i * 4 + 3] = 255;
    }
    return out;
  }

  async toPNG(file){
    const JimpMod = require('jimp');
    const Jimp = JimpMod.Jimp || JimpMod;
    const img = new Jimp({ width: this.W, height: this.H, data: this.toBuffer() });
    await img.writeAsync(file);
  }
}

module.exports = { SoftRenderer, SoftCanvas, lin2srgb, srgb2lin };
