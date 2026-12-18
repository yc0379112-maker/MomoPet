/*
  最小 GLB 读取器 —— 只做本项目需要的那一种情况：
  单个 mesh、POSITION / NORMAL / TEXCOORD_0 / indices、可选 baseColor 贴图。
  目的：让 Node 端的软渲染器能把下载的猫渲染成 PNG，改之前先看得见。
*/
const fs = require('fs');
const path = require('path');

function readGLB(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'glTF') throw new Error('不是 GLB 文件');
  const ver = b.readUInt32LE(4);
  if (ver !== 2) throw new Error('只支持 glTF 2.0，实际 ' + ver);
  const total = b.readUInt32LE(8);
  if (total !== b.length) {
    throw new Error('GLB 被截断：头声明 ' + total + ' 实际 ' + b.length);
  }
  let off = 12;
  let json = null, bin = null;
  while (off < b.length) {
    const len = b.readUInt32LE(off);
    const type = b.toString('ascii', off + 4, off + 8);
    const start = off + 8;
    if (type === 'JSON') json = JSON.parse(b.toString('utf8', start, start + len));
    else if (type === 'BIN\0') bin = b.subarray(start, start + len);
    off = start + len;
  }
  if (!json) throw new Error('缺 JSON chunk');
  return { json, bin };
}

/* 把 accessor 读成普通数组（每个元素长度 = type 的分量数） */
const TYPE_N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMP = {
  5120: { size: 1, get: (v, o) => v.readInt8(o), norm: 127 },
  5121: { size: 1, get: (v, o) => v.readUInt8(o), norm: 255 },
  5122: { size: 2, get: (v, o) => v.readInt16LE(o), norm: 32767 },
  5123: { size: 2, get: (v, o) => v.readUInt16LE(o), norm: 65535 },
  5125: { size: 4, get: (v, o) => v.readUInt32LE(o), norm: 4294967295 },
  5126: { size: 4, get: (v, o) => v.readFloatLE(o), norm: 1 }
};

function readAccessor(json, bin, index) {
  const acc = json.accessors[index];
  const n = TYPE_N[acc.type];
  const comp = COMP[acc.componentType];
  if (!comp) throw new Error('不支持的 componentType ' + acc.componentType);
  if (acc.sparse) throw new Error('不支持 sparse accessor');

  const out = new Float32Array(acc.count * n);
  if (acc.bufferView === undefined) return { data: out, n, count: acc.count };

  const bv = json.bufferViews[acc.bufferView];
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || comp.size * n;
  const scale = acc.normalized ? 1 / comp.norm : 1;

  for (let i = 0; i < acc.count; i++) {
    const p = base + i * stride;
    for (let k = 0; k < n; k++) {
      out[i * n + k] = comp.get(bin, p + k * comp.size) * scale;
    }
  }
  return { data: out, n, count: acc.count };
}

/* 把 GLB 里的图取出为 {width,height,buf(0~255 float RGBA)}，供软渲染器采样 */
async function extractImage(json, bin, imgIndex, Jimp) {
  const im = json.images[imgIndex];
  const bv = json.bufferViews[im.bufferView];
  const off = bv.byteOffset || 0;
  const raw = bin.subarray(off, off + bv.byteLength);
  const img = await Jimp.read(Buffer.from(raw));
  const w = img.bitmap.width, h = img.bitmap.height, d = img.bitmap.data;
  const buf = new Float32Array(w * h * 4);
  for (let i = 0, n = w * h * 4; i < n; i++) buf[i] = d[i];
  return {
    width: w, height: h, buf,
    toTexture() { return { width: w, height: h, data: buf }; }
  };
}

/* 构建 THREE 对象。flipY：glTF 的 v 轴朝下，软采样器按 (1-v) 取，需要试验确认 */
async function buildMesh(THREE, file, opts) {
  opts = opts || {};
  const Jimp = opts.Jimp;
  const { json, bin } = readGLB(file);
  const prim = json.meshes[0].primitives[0];
  const attrs = prim.attributes;

  const geo = new THREE.BufferGeometry();
  const pos = readAccessor(json, bin, attrs.POSITION);
  geo.setAttribute('position', new THREE.BufferAttribute(pos.data, 3));
  if (attrs.NORMAL !== undefined) {
    const nor = readAccessor(json, bin, attrs.NORMAL);
    geo.setAttribute('normal', new THREE.BufferAttribute(nor.data, 3));
  }
  if (attrs.TEXCOORD_0 !== undefined) {
    const uv = readAccessor(json, bin, attrs.TEXCOORD_0);
    let u = uv.data;
    if (opts.flipV) { u = uv.data.slice(); for (let i = 1; i < u.length; i += 2) u[i] = 1 - u[i]; }
    geo.setAttribute('uv', new THREE.BufferAttribute(u, 2));
  }
  if (prim.indices !== undefined) {
    const idx = readAccessor(json, bin, prim.indices);
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx.data), 1));
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const mat = json.materials[0];
  let tex = null;
  const bct = mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorTexture;
  if (bct && Jimp) {
    const src = json.textures[bct.index].source;
    tex = await extractImage(json, bin, src, Jimp);
  }
  return { geometry: geo, tex, material: mat, json };
}

module.exports = { readGLB, readAccessor, extractImage, buildMesh };
