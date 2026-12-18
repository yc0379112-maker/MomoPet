// 全局图片素材库：四个业务模块（留存/首购/拦截/异动）共用一套素材存储。
// 数据独立存放在 assets/ 目录，不写进 settings.json。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Jimp = require('jimp');
const JSZip = require('jszip');

const ROOT = require('./root').ROOT;
const store = require('./db/docstore');
const cloudOss = require('./db/oss');
const blobs = require('./db/blobs');
const ASSETS_DIR = path.join(ROOT, 'assets');
const IMAGES_DIR = path.join(ASSETS_DIR, 'images');
const THUMB_DIR = path.join(ASSETS_DIR, 'thumbs');
const INDEX_FILE = path.join(ASSETS_DIR, 'index.json');
const IMAGE_PREFIX = 'assets/images/';
const THUMB_PREFIX = 'assets/thumbs/';

// 缩略图：网格只加载它，详情才用原图；原图超过 4096 边长时上传阶段等比缩小
const THUMB_EDGE = 480;
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_EDGE = 4096;
// 回收站保留天数（软删除后仍可预览，到期由 purgeExpired 清理）
const TRASH_DAYS = 30;

const SOURCES = {
  chiying: '留存',
  firstbuy: '首购',
  jielan: '拦截',
  yidong: '异动',
  push: '推产品',
  hold: '留存',
  takeover: '承接',
  service: '主动服务',
  general: '通用',
};

const ORIGINS = {
  draft: '底稿导入',
  reference: '参考图库',
  generated: '生成结果',
  manual: '手动上传',
  crop: '裁切',
  resize: '改尺寸',
  ai: 'AI 重绘',
};

// 图片样式分类（通用素材区按视觉形态归类）
const STYLES = {
  bar: '柱状图',
  line: '折线图',
  pie: '饼图',
  table: '表格',
  cards: '数据卡片',
  flow: '逻辑链条',
  illustration: '插画/照片',
  other: '其他',
};

// 图片内容分类：业绩图=博道基金产品业绩；日常营销图=指数/市场数据与普通营销内容
const CONTENT_TYPES = {
  performance: '业绩图',
  marketing: '日常营销图',
};

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function atomicWrite(file, data) {
  store.write(file, data);
}

function readJson(file, fallback) {
  return store.read(file, fallback);
}

function nowText() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 把底稿里的「11.08」这类日期补成完整日期；无法识别时退回今天。
function normalizeDate(input) {
  const raw = String(input || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const m = /^(\d{1,2})[.\-/](\d{1,2})$/.exec(raw);
  if (m) {
    const year = new Date().getFullYear();
    return `${year}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  }
  return today();
}

function normalizeExt(ext, mime) {
  const e = String(ext || '').toLowerCase().replace(/^\./, '');
  if (e === 'jpeg') return 'jpg';
  if (e === 'svg+xml') return 'svg';
  if (e) return e;
  const m = /^image\/([a-z0-9+.-]+)$/i.exec(String(mime || ''));
  return m ? normalizeExt(m[1]) : 'png';
}

function mimeOf(ext) {
  const e = String(ext || 'png').toLowerCase();
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  if (e === 'bmp') return 'image/bmp';
  if (e === 'svg') return 'image/svg+xml';
  return 'image/png';
}

/* ---------- 轻量读取图片尺寸（PNG / JPEG / GIF / BMP / WebP） ---------- */
function imageSize(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  try {
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) {
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    }
    if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') {
      return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    }
    if (b.length > 26 && b.toString('ascii', 0, 2) === 'BM') {
      return { width: b.readInt32LE(18), height: Math.abs(b.readInt32LE(22)) };
    }
    if (b.length > 4 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const kind = b.toString('ascii', 12, 16);
      if (kind === 'VP8 ' && b.length > 30) {
        return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      }
      if (kind === 'VP8L' && b.length > 25) {
        const bits = b.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (kind === 'VP8X' && b.length > 30) {
        const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
        const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
        return { width: w, height: h };
      }
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        }
        i += 2 + len;
      }
    }
  } catch (_) { /* 解析失败时留空 */ }
  return { width: 0, height: 0 };
}

/* ---------- 上传加固 / 缩略图 ---------- */

// 按文件头判断真实类型，不信任扩展名与浏览器上报的 MIME
function sniffImage(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 6 && b.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (b.length > 2 && b.toString('ascii', 0, 2) === 'BM') return 'bmp';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

function thumbFileOf(rec) { return rec && rec.id ? rec.id + '.jpg' : ''; }

function thumbPathOf(rec) {
  const file = thumbFileOf(rec);
  return file ? path.join(THUMB_DIR, file) : '';
}

// 生成缩略图（JPEG，长边 480，质量 78）；失败返回空
async function writeThumb(id, buffer) {
  try {
    ensureDir(THUMB_DIR);
    const img = await Jimp.read(buffer);
    img.scaleToFit(THUMB_EDGE, THUMB_EDGE).quality(78);
    const file = id + '.jpg';
    await img.writeAsync(path.join(THUMB_DIR, file));
    blobs.pushFile(THUMB_DIR, THUMB_PREFIX, file).then((ok) => {
      if (!ok && blobs.enabled()) console.warn('[assets] 缩略图未同步到云端：' + file);
    }).catch(() => {});
    return file;
  } catch (e) {
    return '';
  }
}

const thumbQueue = new Map();
let thumbRunning = false;

// 入库是同步接口，缩略图丢后台队列，不阻塞保存；真要取图时还没生成就现场补
function queueThumb(rec, buffer) {
  if (!rec || !rec.id || !buffer) return;
  thumbQueue.set(rec.id, buffer);
  runThumbQueue();
}

async function runThumbQueue() {
  if (thumbRunning) return;
  thumbRunning = true;
  try {
    while (thumbQueue.size) {
      const id = thumbQueue.keys().next().value;
      const buf = thumbQueue.get(id);
      thumbQueue.delete(id);
      const rec = getAsset(id);
      if (rec) await writeThumb(id, buf);
    }
  } finally {
    thumbRunning = false;
  }
}

// 取缩略图；本机没有就按原图现场生成，再不行返回空（路由回落到原图）
async function ensureThumb(rec) {
  if (!rec) return '';
  const dest = thumbPathOf(rec);
  if (dest && fs.existsSync(dest)) return dest;
  const src = getFilePath(rec);
  if (!src) return '';
  try {
    const file = await writeThumb(rec.id, fs.readFileSync(src));
    return file ? path.join(THUMB_DIR, file) : '';
  } catch (e) {
    return '';
  }
}

// 上传前校验 + 超大图等比缩小（默认保留原格式）
async function normalizeUpload(buffer) {
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!data.length) throw new Error('图片内容为空');
  if (data.length > MAX_UPLOAD_BYTES) {
    throw new Error('图片超过 ' + Math.round(MAX_UPLOAD_BYTES / 1024 / 1024) + 'MB，请压缩后再上传');
  }
  const ext = sniffImage(data);
  if (!ext) throw new Error('不是可识别的图片格式（支持 PNG / JPG / GIF / BMP / WebP）');
  let img = null;
  try {
    img = await Jimp.read(data);
  } catch (e) {
    throw new Error('图片无法解码，可能已损坏或格式不受支持');
  }
  const width = img.bitmap.width;
  const height = img.bitmap.height;
  if (Math.max(width, height) <= MAX_EDGE) return { buffer: data, ext, width, height, resized: false };
  const scaled = img.scaleToFit(MAX_EDGE, MAX_EDGE);
  const keepJpeg = ext === 'jpg';
  const out = await scaled.quality(keepJpeg ? 92 : 90).getBufferAsync(keepJpeg ? 'image/jpeg' : 'image/png');
  return {
    buffer: out,
    ext: keepJpeg ? 'jpg' : 'png',
    width: scaled.bitmap.width,
    height: scaled.bitmap.height,
    resized: true,
  };
}

/* ---------- 索引 ---------- */
let storeReconciled = false;
function ensureStore() {
  ensureDir(ASSETS_DIR);
  ensureDir(IMAGES_DIR);
  ensureDir(THUMB_DIR);
  store.ensure(INDEX_FILE, { version: 1, assets: [] });
  purgeExpired();
  if (!storeReconciled) {
    storeReconciled = true;
    try {
      const result = reconcileStore();
      if (result.recovered || result.thumbs || result.missing) {
        console.log('[assets] 一致性检查：补登记 ' + result.recovered + ' 张，补建缩略图 ' + result.thumbs + ' 张，缺少原图 ' + result.missing + ' 张');
      }
    } catch (e) {
      console.error('[assets] 一致性检查未完成：' + String((e && e.message) || e));
    }
  }
}

// 图片先落盘、索引后提交。若进程在两步之间退出，下次启动把完整的孤儿图片补登记，
// 不删除任何文件；索引仍在但原图缺失的条目保留并报告，等待从云端或备份恢复。
function reconcileStore() {
  const idx = readIndex();
  const known = new Set(idx.assets.map((rec) => String(rec.file || '')));
  let recovered = 0;
  let thumbs = 0;
  let missing = 0;
  fs.readdirSync(IMAGES_DIR).forEach((name) => {
    if (!/^ast-[0-9a-f]{10}\.[a-z0-9]+$/i.test(name) || known.has(name)) return;
    const file = path.join(IMAGES_DIR, name);
    try {
      const data = fs.readFileSync(file);
      const md5 = crypto.createHash('md5').update(data).digest('hex');
      if (name !== 'ast-' + md5.slice(0, 10) + '.' + name.split('.').pop().toLowerCase()) return;
      addBuffer(data, { ext: name.split('.').pop(), origin: 'manual', source: 'general' }, { skipEnsure: true });
      known.add(name);
      recovered += 1;
    } catch (e) {
      console.error('[assets] 孤儿图片暂未恢复：' + name + '，' + String((e && e.message) || e));
    }
  });
  readIndex().assets.forEach((rec) => {
    const original = path.join(IMAGES_DIR, path.basename(String(rec.file || '')));
    if (!fs.existsSync(original)) {
      missing += 1;
      return;
    }
    if (!fs.existsSync(thumbPathOf(rec))) {
      try {
        queueThumb(rec, fs.readFileSync(original));
        thumbs += 1;
      } catch (e) {}
    }
  });
  return { recovered, thumbs, missing };
}

function readIndex() {
  ensureStore();
  const idx = readJson(INDEX_FILE, { version: 1, assets: [] });
  if (!Array.isArray(idx.assets)) idx.assets = [];
  return idx;
}

function writeIndex(idx) {
  atomicWrite(INDEX_FILE, { version: 1, assets: idx.assets || [] });
}

// 样式支持多标签（如一张图既是表格又是柱状图），style 保留首个作为主样式
function normalizeStyles(styles, style) {
  const list = Array.isArray(styles) ? styles : [];
  const out = [];
  list.forEach((k) => {
    const key = String(k || '').trim();
    if (STYLES[key] && !out.includes(key)) out.push(key);
  });
  if (!out.length && STYLES[style]) out.push(style);
  return out;
}

function publicRecord(rec, lite) {
  const styleKeys = normalizeStyles(rec.styles, rec.style);
  const out = Object.assign({}, rec, {
    url: '/api/assets/file/' + encodeURIComponent(rec.id),
    thumb: '/api/assets/thumb/' + encodeURIComponent(rec.id),
    inTrash: Boolean(rec.deletedAt),
    sourceLabel: SOURCES[rec.source] || rec.source || '通用',
    /* 模块归属：新素材写 module；老素材按来源板块兜底，保证素材库里能看到归属 */
    moduleLabel: SOURCES[rec.module] || (['push', 'hold', 'takeover', 'service'].indexOf(rec.source) >= 0 ? SOURCES[rec.source] : ''),
    originLabel: ORIGINS[rec.origin] || rec.origin || '素材',
    style: styleKeys[0] || '',
    styles: styleKeys,
    styleLabel: STYLES[styleKeys[0]] || '',
    styleLabels: styleKeys.map((k) => STYLES[k]),
    contentTypeLabel: CONTENT_TYPES[rec.contentType] || '',
  });
  // 列表只带轻量字段，详情（含 editable 画布）单独取
  if (lite) {
    delete out.editable;
    delete out.refs;
  }
  return out;
}

function filterAssets(filter) {
  const f = filter || {};
  const source = String(f.source || '').trim();
  const product = String(f.product || '').trim();
  const date = String(f.date || '').trim();
  const style = String(f.style || '').trim();
  const contentType = String(f.contentType || '').trim();
  const q = String(f.q || '').trim().toLowerCase();
  const trash = String(f.trash || '') === '1';
  const list = readIndex().assets.filter((rec) => {
    if (trash !== Boolean(rec.deletedAt)) return false;
    if (source && source !== 'all' && rec.source !== source) return false;
    if (product && rec.product !== product) return false;
    if (date && rec.date !== date) return false;
    if (style && style !== 'all' && !normalizeStyles(rec.styles, rec.style).includes(style)) return false;
    if (contentType && contentType !== 'all' && rec.contentType !== contentType) return false;
    if (q) {
      const styleText = normalizeStyles(rec.styles, rec.style).map((k) => STYLES[k] || '').join(' ');
      /* sourceLabel / originLabel 只在 publicRecord 里算出来、不回写索引，这里遍历的是
         原始记录，直接取会恒为 undefined，导致搜「留存」「底稿导入」永远 0 结果。
         所以按同一套映射现算一遍。 */
      const sourceText = SOURCES[rec.source] || rec.source || '通用';
      const originText = ORIGINS[rec.origin] || rec.origin || '素材';
      const moduleText = SOURCES[rec.module] || '';
      const hay = [rec.product, rec.position, originText, sourceText, moduleText, rec.date, styleText, CONTENT_TYPES[rec.contentType] || '', (rec.tags || []).join(' ')]
        .join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const sort = String(f.sort || '').trim();
  if (sort === 'size') list.sort((a, b) => (Number(b.bytes) || 0) - (Number(a.bytes) || 0));
  else if (sort === 'product') list.sort((a, b) => String(a.product || '').localeCompare(String(b.product || ''), 'zh-CN'));
  else list.sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')));
  return list;
}

function listAssets(filter = {}) {
  return filterAssets(filter).map((rec) => publicRecord(rec, Boolean(filter.lite)));
}

// 分页查询：素材库网格用，返回 total 供无限滚动判断
function pageAssets(filter = {}) {
  const pageSize = Math.max(1, Math.min(200, Number(filter.pageSize) || 60));
  const page = Math.max(0, Number(filter.page) || 0);
  const all = filterAssets(filter);
  const total = all.length;
  const start = page * pageSize;
  return {
    assets: all.slice(start, start + pageSize).map((rec) => publicRecord(rec, true)),
    total,
    page,
    pageSize,
    hasMore: start + pageSize < total,
    trashCount: readIndex().assets.filter((rec) => Boolean(rec.deletedAt)).length,
  };
}

function getAsset(id) {
  return readIndex().assets.find((x) => x.id === String(id)) || null;
}

function getFilePath(rec) {
  if (!rec) return null;
  const file = path.join(IMAGES_DIR, rec.file);
  return fs.existsSync(file) ? file : null;
}

function findIndexByMd5(idx, md5) {
  return idx.assets.findIndex((x) => x.md5 === md5);
}

/* 可编辑产物：画布（多内容块）或历史单块（图表组件 / 文字层）。做一层清洗与截断，避免 index.json 被撑爆 */
function clamp01(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : d;
}

function sanitizeComp(c) {
  return {
    type: String(c.type || 'bar'),
    title: String(c.title || ''),
    palette: String(c.palette || 'vivid'),
    showValues: !!c.showValues,
    showLegend: c.showLegend !== false,
    xKey: String(c.xKey || ''),
    series: Array.isArray(c.series) ? c.series.map((s) => String(s)).slice(0, 12) : [],
    columns: Array.isArray(c.columns) ? c.columns.slice(0, 40).map((col) => ({
      key: String((col && col.key) || ''),
      label: String((col && col.label) || ''),
      type: col && col.type === 'number' ? 'number' : 'string',
    })) : [],
    rows: Array.isArray(c.rows) ? c.rows.slice(0, 500).map((r) => {
      const o = {};
      if (r && typeof r === 'object') Object.keys(r).slice(0, 40).forEach((k) => { o[String(k)] = String(r[k] == null ? '' : r[k]); });
      return o;
    }) : [],
    style: c.style && typeof c.style === 'object' ? c.style : {},
    size: c.size && typeof c.size === 'object'
      ? { w: Number(c.size.w) || 0, h: Number(c.size.h) || 400 }
      : { w: 0, h: 400 },
  };
}

function sanitizeTextBlock(b) {
  return {
    text: String((b && b.text) || ''),
    fontSize: Number(b && b.fontSize) || 20,
    color: String((b && b.color) || '#12203a'),
    weight: Number(b && b.weight) || 400,
    align: ['left', 'center', 'right'].includes(b && b.align) ? b.align : 'left',
  };
}

function sanitizeBlock(b, i) {
  if (!b || typeof b !== 'object') return null;
  const type = b.type === 'chart' ? 'chart' : (b.type === 'icon' ? 'icon' : (b.type === 'text' ? 'text' : ''));
  if (!type) return null;
  const block = {
    id: String(b.id || ('b' + i)),
    type,
    x: clamp01(b.x, 0.05),
    y: clamp01(b.y, 0.08),
    w: Math.max(0.03, clamp01(b.w, 0.9)),
    h: Math.max(0.03, clamp01(b.h, 0.3)),
  };
  if (type === 'chart') block.comp = sanitizeComp(b.comp && typeof b.comp === 'object' ? b.comp : {});
  else if (type === 'text') Object.assign(block, sanitizeTextBlock(b));
  else { block.icon = String(b.icon || 'crown'); block.color = String(b.color || '#e5484d'); }
  return block;
}

function sanitizeEditable(input) {
  if (!input || typeof input !== 'object') return null;
  const kind = input.kind === 'canvas' ? 'canvas'
    : (input.kind === 'chart' ? 'chart' : (input.kind === 'text' ? 'text' : ''));
  if (!kind) return null;
  const out = {
    kind,
    source: ['heuristic', 'ai', 'manual'].includes(input.source) ? input.source : '',
    comp: null,
    layer: null,
    createdAt: String(input.createdAt || nowText()),
    updatedAt: nowText(),
  };
  if (kind === 'chart' && input.comp && typeof input.comp === 'object') {
    out.comp = sanitizeComp(input.comp);
  }
  if (kind === 'text' && input.layer && typeof input.layer === 'object') {
    const l = input.layer;
    out.layer = {
      width: Number(l.width) || 0,
      height: Number(l.height) || 0,
      bg: String(l.bg || ''),
      items: Array.isArray(l.items) ? l.items.slice(0, 200).map((it) => ({
        text: String((it && it.text) || ''),
        x: Number(it && it.x) || 0,
        y: Number(it && it.y) || 0,
        w: Number(it && it.w) || 0,
        h: Number(it && it.h) || 0,
        fontSize: Number(it && it.fontSize) || 14,
        color: String((it && it.color) || '#12203a'),
        weight: Number(it && it.weight) || 400,
        align: ['left', 'center', 'right'].includes(it && it.align) ? it.align : 'left',
      })) : [],
    };
  }
  if (kind === 'canvas') {
    out.canvas = {
      w: Number(input.canvas && input.canvas.w) || 0,
      h: Number(input.canvas && input.canvas.h) || 0,
      bg: String((input.canvas && input.canvas.bg) || ''),
    };
    out.blocks = Array.isArray(input.blocks)
      ? input.blocks.slice(0, 60).map(sanitizeBlock).filter(Boolean)
      : [];
  }
  return out;
}

function mergeMeta(rec, meta) {
  const list = ['product', 'position', 'date', 'source', 'module', 'origin', 'tags', 'styles', 'style', 'styleSource', 'contentType', 'contentTypeSource'];
  list.forEach((k) => {
    if (meta[k] !== undefined && meta[k] !== null && meta[k] !== '') rec[k] = meta[k];
  });
  if (meta.editable !== undefined) {
    const ed = sanitizeEditable(meta.editable);
    if (ed) rec.editable = ed;
  }
  if (meta.styles !== undefined || meta.style !== undefined) {
    // 重复入库时若本次没带样式，保留原有分类，避免被空值清空
    const styles = normalizeStyles(meta.styles, meta.style || rec.style);
    if (styles.length) {
      rec.styles = styles;
      rec.style = styles[0];
    }
  }
  if (!rec.date) rec.date = today();
  if (!Array.isArray(rec.tags)) rec.tags = [];
}

function addBuffer(buffer, meta = {}, options = {}) {
  if (!options.skipEnsure) ensureStore();
  ensureDir(IMAGES_DIR);
  ensureDir(THUMB_DIR);
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!data.length) throw new Error('图片内容为空');
  if (data.length > MAX_UPLOAD_BYTES) {
    throw new Error('图片超过 ' + Math.round(MAX_UPLOAD_BYTES / 1024 / 1024) + 'MB，请压缩后再上传');
  }
  const md5 = crypto.createHash('md5').update(data).digest('hex');
  const idx = readIndex();
  const existing = findIndexByMd5(idx, md5);
  if (existing >= 0) {
    const rec = idx.assets[existing];
    mergeMeta(rec, meta);
    rec.updatedAt = nowText();
    writeIndex(idx);
    return { record: publicRecord(rec), created: false };
  }
  const ext = normalizeExt(meta.ext, meta.mime);
  const size = imageSize(data);
  const width = Number(meta.width) || size.width || 0;
  const height = Number(meta.height) || size.height || 0;
  const id = 'ast-' + md5.slice(0, 10);
  const file = id + '.' + ext;
  const target = path.join(IMAGES_DIR, file);
  if (!fs.existsSync(target)) {
    const temporary = target + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(temporary, data);
    fs.renameSync(temporary, target);
  }
  blobs.pushFile(IMAGES_DIR, IMAGE_PREFIX, file);
  const styles = normalizeStyles(meta.styles, meta.style);
  const rec = {
    id,
    md5,
    file,
    ext,
    width,
    height,
    bytes: data.length,
    date: normalizeDate(meta.date),
    source: SOURCES[meta.source] ? meta.source : 'general',
    product: String(meta.product || '').trim() || '未分类',
    position: String(meta.position || '').trim(),
    origin: ORIGINS[meta.origin] ? meta.origin : 'manual',
    styles,
    style: styles[0] || '',
    styleSource: ['ai', 'rule', 'manual'].includes(meta.styleSource) ? meta.styleSource : '',
    contentType: CONTENT_TYPES[meta.contentType] ? meta.contentType : '',
    contentTypeSource: ['ai', 'rule', 'manual'].includes(meta.contentTypeSource) ? meta.contentTypeSource : '',
    tags: Array.isArray(meta.tags) ? meta.tags.filter(Boolean).slice(0, 20) : [],
    refs: Array.isArray(meta.refs) ? meta.refs : [],
    editable: sanitizeEditable(meta.editable),
    addedAt: nowText(),
    updatedAt: nowText(),
  };
  idx.assets.push(rec);
  writeIndex(idx);
  // 必须等索引提交后再排队：后台队列会立刻按 id 查记录，提前排队会把任务当成空记录跳过。
  queueThumb(rec, data);
  return { record: publicRecord(rec), created: true };
}

function dataUrlToBuffer(dataBase64) {
  const raw = String(dataBase64 || '').trim();
  if (!raw) throw new Error('缺少图片数据');
  const body = raw.replace(/^data:[^,]*,/, '');
  const buffer = Buffer.from(body, 'base64');
  if (!buffer.length) throw new Error('图片数据解码为空');
  const mimeMatch = /^data:([^;,]+)[;,]/.exec(raw);
  return { buffer, mime: mimeMatch ? mimeMatch[1] : 'image/png' };
}

function saveDataUrl(dataBase64, meta = {}) {
  const { buffer, mime } = dataUrlToBuffer(dataBase64);
  return addBuffer(buffer, Object.assign({ mime }, meta));
}

function updateAsset(id, patch = {}) {
  const idx = readIndex();
  const rec = idx.assets.find((x) => x.id === String(id));
  if (!rec) throw new Error('素材不存在');
  if (patch.product !== undefined) rec.product = String(patch.product || '').trim() || '未分类';
  if (patch.date !== undefined) rec.date = normalizeDate(patch.date);
  if (patch.source !== undefined && SOURCES[patch.source]) rec.source = patch.source;
  if (patch.position !== undefined) rec.position = String(patch.position || '').trim();
  if (patch.styles !== undefined || patch.style !== undefined) {
    const styles = normalizeStyles(patch.styles, patch.style !== undefined ? patch.style : rec.style);
    rec.styles = styles;
    rec.style = styles[0] || '';
  }
  if (patch.styleSource !== undefined) {
    rec.styleSource = ['ai', 'rule', 'manual'].includes(patch.styleSource) ? patch.styleSource : rec.styleSource || '';
  }
  if (patch.contentType !== undefined) rec.contentType = CONTENT_TYPES[patch.contentType] ? patch.contentType : '';
  if (patch.contentTypeSource !== undefined) {
    rec.contentTypeSource = ['ai', 'rule', 'manual'].includes(patch.contentTypeSource) ? patch.contentTypeSource : rec.contentTypeSource || '';
  }
  if (patch.tags !== undefined) {
    rec.tags = Array.isArray(patch.tags)
      ? patch.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20)
      : String(patch.tags || '').split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 20);
  }
  if (patch.editable !== undefined) {
    if (patch.editable === null) rec.editable = null;
    else {
      const ed = sanitizeEditable(patch.editable);
      if (ed) {
        ed.createdAt = (rec.editable && rec.editable.createdAt) || ed.createdAt;
        rec.editable = ed;
      }
    }
  }
  rec.updatedAt = nowText();
  writeIndex(idx);
  return publicRecord(rec);
}

function deleteAsset(id) {
  return purgeAsset(id);
}

/* ---------- 软删除（回收站）/ 彻底删除 ---------- */

function markTrash(id, on) {
  const idx = readIndex();
  const rec = idx.assets.find((x) => x.id === String(id));
  if (!rec) throw new Error('素材不存在');
  if (on) rec.deletedAt = nowText();
  else delete rec.deletedAt;
  rec.updatedAt = nowText();
  writeIndex(idx);
  return publicRecord(rec);
}

function softDeleteAsset(id) { return markTrash(id, true); }
function restoreAsset(id) { return markTrash(id, false); }

function purgeAsset(id) {
  const idx = readIndex();
  const rec = idx.assets.find((x) => x.id === String(id));
  if (!rec) throw new Error('素材不存在');
  const file = path.join(IMAGES_DIR, rec.file);
  if (fs.existsSync(file)) { try { fs.unlinkSync(file); } catch (e) { /* 删不掉就留着 */ } }
  const thumb = thumbPathOf(rec);
  if (thumb && fs.existsSync(thumb)) { try { fs.unlinkSync(thumb); } catch (e) { /* 同上 */ } }
  blobs.removeFile(IMAGE_PREFIX, rec.file);
  const thumbFile = thumbFileOf(rec);
  if (thumbFile) blobs.removeFile(THUMB_PREFIX, thumbFile);
  idx.assets = idx.assets.filter((x) => x.id !== rec.id);
  writeIndex(idx);
  return { ok: true, id: rec.id };
}

// 回收站到期自动清理；每次读索引顺带检查，最多一天一次
let lastPurge = 0;
function purgeExpired() {
  const now = Date.now();
  if (now - lastPurge < 24 * 60 * 60 * 1000) return 0;
  lastPurge = now;
  const idx = readIndex();
  const expired = idx.assets.filter((rec) => {
    if (!rec.deletedAt) return false;
    const t = Date.parse(String(rec.deletedAt).replace(' ', 'T'));
    return isFinite(t) && now - t > TRASH_DAYS * 86400000;
  });
  if (!expired.length) return 0;
  expired.forEach((rec) => { try { purgeAsset(rec.id); } catch (e) { /* 单条失败不阻断 */ } });
  return expired.length;
}

/* ---------- 批量操作 ---------- */

function normalizeIds(ids) {
  return Array.from(new Set((Array.isArray(ids) ? ids : [])
    .map((x) => String(x == null ? '' : x).trim())
    .filter(Boolean)));
}

// 批量改产品 / 样式 / 内容类型 / 标签
function batchUpdate(ids, patch) {
  const want = normalizeIds(ids);
  if (!want.length) return { updated: 0 };
  const idx = readIndex();
  let n = 0;
  idx.assets.forEach((rec) => {
    if (want.indexOf(rec.id) < 0) return;
    mergeMeta(rec, patch || {});
    rec.updatedAt = nowText();
    n += 1;
  });
  if (n) writeIndex(idx);
  return { updated: n };
}

// action: delete（移入回收站）/ restore / purge（彻底删除）
function batchAction(action, ids) {
  const want = normalizeIds(ids);
  if (!want.length) return { affected: 0 };
  if (action === 'purge') {
    want.forEach((id) => { try { purgeAsset(id); } catch (e) { /* 单条失败不阻断 */ } });
    return { affected: want.length };
  }
  const idx = readIndex();
  let n = 0;
  idx.assets.forEach((rec) => {
    if (want.indexOf(rec.id) < 0) return;
    if (action === 'delete') rec.deletedAt = nowText();
    else if (action === 'restore') delete rec.deletedAt;
    else return;
    rec.updatedAt = nowText();
    n += 1;
  });
  if (n) writeIndex(idx);
  return { affected: n };
}

/* ---------- 引用检查：删除前告诉用户这张图被谁用着 ---------- */

function collectSrcs(node, out) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((x) => collectSrcs(x, out));
    return out;
  }
  Object.keys(node).forEach((k) => {
    const v = node[k];
    if (k === 'src' && typeof v === 'string') out.push(v);
    else if (v && typeof v === 'object') collectSrcs(v, out);
  });
  return out;
}

function referencesOf(id) {
  const target = '/api/assets/file/' + encodeURIComponent(id);
  const hits = [];
  const scan = (file, kind, name) => {
    let doc = null;
    try {
      doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      return;
    }
    const count = collectSrcs(doc, []).filter((s) => s.indexOf(target) === 0).length;
    if (count) hits.push({ kind, name, count });
  };
  scan(path.join(ROOT, 'data', 'push', 'push-data.json'), '长图画布', '当前画布');
  const tplDir = path.join(ROOT, 'data', 'push', 'templates');
  try {
    fs.readdirSync(tplDir).filter((n) => /^tpl-.*\.json$/i.test(n)).forEach((n) => {
      const file = path.join(tplDir, n);
      let name = '';
      try { name = JSON.parse(fs.readFileSync(file, 'utf8')).name || ''; } catch (e) { name = ''; }
      scan(file, '长图模板', name);
    });
  } catch (e) {
    // 没有模板目录就跳过
  }
  return hits;
}

/* ---------- 从各模块批量导入（按 md5 找到源文件后复制） ---------- */
function moduleImageFile(source, md5) {
  if (source === 'chiying') {
    const found = require('./chiying').getImage(md5);
    return found ? found.file : null;
  }
  if (source === 'firstbuy') {
    const found = require('./firstbuy').getImage(md5);
    return found ? found.file : null;
  }
  return null;
}

function importFromModule(source, items = []) {
  if (source !== 'chiying' && source !== 'firstbuy') throw new Error('不支持的来源模块');
  const results = [];
  items.forEach((item) => {
    const md5 = String(item && item.md5 || '').trim();
    if (!md5) return;
    const file = moduleImageFile(source, md5);
    if (!file) return;
    const buffer = fs.readFileSync(file);
    const ext = path.extname(file).replace(/^\./, '') || 'png';
    const saved = addBuffer(buffer, {
      source,
      origin: 'draft',
      product: item.product,
      position: item.position,
      date: item.date,
      tags: item.tags,
      refs: item.refs,
      styles: item.styles,
      style: item.style,
      styleSource: item.styleSource,
      contentType: item.contentType,
      contentTypeSource: item.contentTypeSource,
      ext,
    });
    results.push(saved.record);
  });
  return results;
}

function products() {
  const set = new Set();
  readIndex().assets.forEach((rec) => { if (rec.product) set.add(rec.product); });
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

async function syncImages() {
  return blobs.syncDir(IMAGES_DIR, IMAGE_PREFIX);
}

// 按需从云端补一张原图（跨机器浏览素材库时用）
async function ensureFile(rec) {
  if (!rec || !rec.file) return null;
  const dest = path.join(IMAGES_DIR, rec.file);
  if (fs.existsSync(dest)) return dest;
  const ok = await blobs.pullFile(IMAGES_DIR, IMAGE_PREFIX, rec.file);
  return ok ? dest : null;
}

// 批量下载：把选中的原图打包成 zip
async function zipAssets(ids) {
  const want = normalizeIds(ids);
  const zip = new JSZip();
  let added = 0;
  const missing = [];
  for (let i = 0; i < want.length; i += 1) {
    const rec = getAsset(want[i]);
    if (!rec) { missing.push(want[i]); continue; }
    const file = await ensureFile(rec);
    if (!file) { missing.push(rec.id); continue; }
    const base = [rec.product || '素材', rec.date || '', rec.id].filter(Boolean).join('-');
    const name = base.replace(/[\\/:*?"<>|]/g, '_') + '.' + (rec.ext || 'png');
    zip.file(name, fs.readFileSync(file));
    added += 1;
  }
  if (!added) throw new Error('选中的素材都不在本机，无法打包');
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer, added, missing };
}

// 打开共享内容（如长图模板）时用：把引用的图片按需从云端补到本机
async function ensureFiles(ids) {
  const list = Array.isArray(ids) ? ids : [];
  const out = { total: list.length, pulled: 0, missing: [] };
  for (let i = 0; i < list.length; i += 1) {
    const id = String(list[i] || '').trim();
    if (!id) continue;
    const rec = getAsset(id);
    if (!rec || !rec.file) {
      out.missing.push(id);
      continue;
    }
    const dest = path.join(IMAGES_DIR, rec.file);
    if (fs.existsSync(dest)) continue;
    const ok = await blobs.pullFile(IMAGES_DIR, IMAGE_PREFIX, rec.file);
    if (ok) out.pulled += 1;
    else out.missing.push(id);
  }
  return out;
}

module.exports = {
  ASSETS_DIR,
  IMAGES_DIR,
  THUMB_DIR,
  SOURCES,
  ORIGINS,
  STYLES,
  CONTENT_TYPES,
  ensureStore,
  listAssets,
  pageAssets,
  publicRecord,
  getAsset,
  getFilePath,
  mimeOf,
  addBuffer,
  saveDataUrl,
  updateAsset,
  deleteAsset,
  softDeleteAsset,
  restoreAsset,
  purgeAsset,
  batchUpdate,
  batchAction,
  referencesOf,
  ensureThumb,
  ensureFile,
  normalizeUpload,
  zipAssets,
  importFromModule,
  products,
  today,
  normalizeDate,
  imageSize,
  syncImages,
  ensureFiles,
};
