// OSS：图片等二进制文件的共享存储。
// 本地保留一份缓存（读写照旧走磁盘），云端负责跨机器共享。

const OSS = require('ali-oss');

const cfg = require('./config');

const BLOB_ROOT = 'blobs/';

let cached = null;
const mimeCache = new Map();

function required() {
  const c = cfg.raw();
  const need = ['ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET', 'ALIYUN_OSS_REGION', 'ALIYUN_OSS_BUCKET'];
  const miss = need.filter((k) => !c[k]);
  if (miss.length) throw new Error('OSS 配置不完整，缺少：' + miss.join(', '));
  return c;
}

function client() {
  if (cached) return cached;
  const c = required();
  cached = new OSS({
    region: c.ALIYUN_OSS_REGION,
    accessKeyId: c.ALIYUN_ACCESS_KEY_ID,
    accessKeySecret: c.ALIYUN_ACCESS_KEY_SECRET,
    bucket: c.ALIYUN_OSS_BUCKET,
    secure: true,
    timeout: 600000,
  });
  return cached;
}

function reset() {
  cached = null;
  mimeCache.clear();
}

function keyOf(relPath) {
  return BLOB_ROOT + String(relPath || '').replace(/^\/+/, '').replace(/\\/g, '/');
}

function publicBase() {
  const c = cfg.raw();
  const base = String(c.ALIYUN_OSS_PUBLIC_BASE || '').trim();
  if (base) return base.replace(/\/+$/, '');
  const region = String(c.ALIYUN_OSS_REGION || '').trim();
  const bucket = String(c.ALIYUN_OSS_BUCKET || '').trim();
  if (!region || !bucket) return '';
  const host = region.indexOf('oss-') === 0 ? region : 'oss-' + region;
  return 'https://' + bucket + '.' + host + '.aliyuncs.com';
}

function urlOf(relPath) {
  const base = publicBase();
  if (!base) return '';
  return base + '/' + keyOf(relPath).split('/').map(encodeURIComponent).join('/');
}

function guessMime(relPath) {
  const ext = String(relPath || '').toLowerCase().split('.').pop();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'json') return 'application/json';
  if (ext === 'txt' || ext === 'md') return 'text/plain; charset=utf-8';
  return 'image/png';
}

async function put(relPath, buffer, mime) {
  const key = keyOf(relPath);
  const type = mime || guessMime(relPath);
  await client().put(key, Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []), {
    mime: type,
    headers: { 'Cache-Control': 'public, max-age=31536000' },
  });
  mimeCache.set(key, type);
  return key;
}

async function get(relPath) {
  const key = keyOf(relPath);
  const data = await client().get(key);
  return data && data.content ? Buffer.from(data.content) : null;
}

async function exists(relPath) {
  try {
    await client().head(keyOf(relPath));
    return true;
  } catch (e) {
    return false;
  }
}

async function remove(relPath) {
  try {
    await client().delete(keyOf(relPath));
    return true;
  } catch (e) {
    return false;
  }
}

async function list(prefixRel) {
  const prefix = keyOf(prefixRel || '');
  const out = [];
  let marker = '';
  for (let guard = 0; guard < 200; guard += 1) {
    const res = await client().list({ prefix, marker, 'max-keys': 1000 }, {});
    const objects = res && res.objects ? res.objects : [];
    objects.forEach((o) => {
      out.push({ key: o.name, size: Number(o.size) || 0, mtime: o.lastModified ? new Date(o.lastModified).getTime() : 0 });
    });
    if (!res || !res.isTruncated) break;
    marker = res.nextMarker || '';
    if (!marker) break;
  }
  return out;
}

async function ping() {
  const res = await client().list({ 'max-keys': 1 }, {});
  return { bucket: required().ALIYUN_OSS_BUCKET, base: publicBase() };
}

function relOf(key) {
  const k = String(key || '');
  return k.indexOf(BLOB_ROOT) === 0 ? k.slice(BLOB_ROOT.length) : k;
}

module.exports = {
  BLOB_ROOT,
  client,
  reset,
  keyOf,
  relOf,
  urlOf,
  publicBase,
  guessMime,
  put,
  get,
  exists,
  remove,
  list,
  ping,
};
