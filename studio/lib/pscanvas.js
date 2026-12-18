// PS 画布 · 工程 / 资产 / 缩略图
// 前端是 public/pscanvas/ 下的单页编辑器：统一图层模型 + PSD 保真渲染 + 平台 AI 接入。
// 工程按 id 分文件存放在 data/pscanvas/projects/<id>.json，列表索引在 projects.json。
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./root');

const DIR = path.join(ROOT, 'data', 'pscanvas');
const PROJ_DIR = path.join(DIR, 'projects');
const ASSET_DIR = path.join(DIR, 'assets');
const THUMB_DIR = path.join(DIR, 'thumbs');
const INDEX_FILE = path.join(DIR, 'projects.json');
const DEMO_ID = 'ps-demo';

function ensure() {
  fs.mkdirSync(PROJ_DIR, { recursive: true });
  fs.mkdirSync(ASSET_DIR, { recursive: true });
  fs.mkdirSync(THUMB_DIR, { recursive: true });
}

function nowText() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function newId() {
  return 'ps-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function safeId(id) {
  return String(id || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
}

function readIndex() {
  ensure();
  let data;
  try {
    const raw = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    const items = raw && Array.isArray(raw.items) ? raw.items : [];
    data = { version: 1, items };
  } catch (e) {
    data = { version: 1, items: [] };
  }
  // 清理历史上内置的 PSD 保真示例项目
  if (data.items.some((x) => x && (x.id === DEMO_ID || x.demo))) {
    data.items = data.items.filter((x) => x && x.id !== DEMO_ID && !x.demo);
    writeIndex(data);
    try { fs.unlinkSync(path.join(PROJ_DIR, DEMO_ID + '.json')); } catch (e) { /* ignore */ }
    try { fs.unlinkSync(path.join(THUMB_DIR, DEMO_ID + '.png')); } catch (e) { /* ignore */ }
  }
  return data;
}

function writeIndex(data) {
  ensure();
  fs.writeFileSync(INDEX_FILE, JSON.stringify({ version: 1, items: data.items || [] }));
}

function thumbUrl(id, updatedAt) {
  const v = encodeURIComponent(String(updatedAt || '').replace(/[^\d]/g, '').slice(0, 14));
  return '/api/pscanvas/thumb/' + encodeURIComponent(id) + (v ? '?v=' + v : '');
}

function summary(item) {
  return {
    id: item.id,
    name: item.name || '未命名画布',
    width: Number(item.width) || 1080,
    height: Number(item.height) || 1440,
    thumb: item.thumb || '',
    demo: Boolean(item.demo),
    createdAt: item.createdAt || '',
    updatedAt: item.updatedAt || '',
  };
}

/* ---------------------------- 工程 CRUD ---------------------------- */

function listProjects() {
  const data = readIndex();
  return data.items.map(summary).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function readDocFile(id) {
  const file = path.join(PROJ_DIR, safeId(id) + '.json');
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return null;
  }
}

function getProject(id) {
  const data = readIndex();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('画布项目不存在');
  let doc = readDocFile(item.id);
  if (!doc) doc = defaultBlankDoc();
  return { ...summary(item), doc };
}

function defaultBlankDoc() {
  return {
    version: 1,
    width: 1080,
    height: 1440,
    bg: '#ffffff',
    fidelity: null,
    layers: [],
  };
}

function saveThumb(id, dataUrl) {
  const raw = String(dataUrl || '');
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i.exec(raw);
  if (!m) return '';
  try {
    ensure();
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return '';
    fs.writeFileSync(path.join(THUMB_DIR, safeId(id) + '.png'), buf);
    return '';
  } catch (e) {
    return '';
  }
}

function saveProject(input) {
  const body = input || {};
  ensure();
  const data = readIndex();
  const now = nowText();
  let item = body.id ? data.items.find((x) => x.id === String(body.id)) : null;
  let doc = body.doc && typeof body.doc === 'object' ? body.doc : null;
  if (!item) {
    item = { id: newId(), createdAt: now, demo: false };
    data.items.push(item);
    if (!doc) doc = defaultBlankDoc();
  } else if (!doc) {
    doc = readDocFile(item.id) || defaultBlankDoc();
  }
  doc.version = 1;
  doc.width = Math.max(64, Math.min(8000, Number(doc.width) || 1080));
  doc.height = Math.max(64, Math.min(8000, Number(doc.height) || 1440));
  doc.bg = typeof doc.bg === 'string' && doc.bg ? doc.bg : '#ffffff';
  doc.layers = Array.isArray(doc.layers) ? doc.layers : [];
  if (!doc.fidelity || !doc.fidelity.enabled) doc.fidelity = doc.fidelity || null;

  item.name = String(body.name || item.name || '未命名画布').replace(/\s+/g, ' ').trim().slice(0, 60) || '未命名画布';
  item.width = doc.width;
  item.height = doc.height;
  item.updatedAt = now;
  if (body.thumb) saveThumb(item.id, body.thumb);
  item.thumb = thumbUrl(item.id, now);
  fs.writeFileSync(path.join(PROJ_DIR, item.id + '.json'), JSON.stringify(doc));
  writeIndex(data);
  return { ...summary(item), doc };
}

function renameProject(id, name) {
  const data = readIndex();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('画布项目不存在');
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!clean) throw new Error('名称不能为空');
  item.name = clean;
  item.updatedAt = nowText();
  writeIndex(data);
  return summary(item);
}

function duplicateProject(id) {
  const data = readIndex();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('画布项目不存在');
  const doc = readDocFile(item.id) || defaultBlankDoc();
  const now = nowText();
  const copy = {
    ...summary(item),
    id: newId(),
    name: (item.name || '未命名') + ' 副本',
    demo: false,
    createdAt: now,
    updatedAt: now,
    thumb: '',
  };
  fs.writeFileSync(path.join(PROJ_DIR, copy.id + '.json'), JSON.stringify(doc));
  const srcThumb = path.join(THUMB_DIR, safeId(item.id) + '.png');
  if (fs.existsSync(srcThumb)) {
    try {
      fs.writeFileSync(path.join(THUMB_DIR, copy.id + '.png'), fs.readFileSync(srcThumb));
      copy.thumb = thumbUrl(copy.id, now);
    } catch (e) { /* ignore */ }
  }
  data.items.push(copy);
  writeIndex(data);
  return summary(copy);
}

function deleteProject(id) {
  const data = readIndex();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('画布项目不存在');
  data.items = data.items.filter((x) => x.id !== String(id));
  writeIndex(data);
  try { fs.unlinkSync(path.join(PROJ_DIR, safeId(item.id) + '.json')); } catch (e) { /* ignore */ }
  try { fs.unlinkSync(path.join(THUMB_DIR, safeId(item.id) + '.png')); } catch (e) { /* ignore */ }
  return { ok: true, id: item.id };
}

function thumbPath(id) {
  const file = path.join(THUMB_DIR, safeId(id) + '.png');
  return fs.existsSync(file) ? file : '';
}

/* ---------------------------- 资产上传 / 读取 ---------------------------- */

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

const EXT_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

function saveAsset(input) {
  const body = input || {};
  const raw = String(body.dataUrl || '');
  const m = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(raw);
  if (!m) throw new Error('仅支持上传图片（png / jpg / webp / gif / svg）');
  const ext = MIME_EXT[m[1].toLowerCase()] || 'png';
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw new Error('图片内容为空');
  if (buf.length > 60 * 1024 * 1024) throw new Error('单张图片不能超过 60MB');
  ensure();
  const name = newId() + '.' + ext;
  fs.writeFileSync(path.join(ASSET_DIR, name), buf);
  return { ok: true, url: '/api/pscanvas/asset/' + name, name, size: buf.length };
}

function assetPath(name) {
  const clean = String(name || '').replace(/[^A-Za-z0-9._-]/g, '');
  if (!clean) return null;
  const file = path.join(ASSET_DIR, clean);
  if (!fs.existsSync(file)) return null;
  const ext = (clean.split('.').pop() || '').toLowerCase();
  return { file, mime: EXT_MIME[ext] || 'application/octet-stream' };
}

module.exports = {
  listProjects,
  getProject,
  saveProject,
  renameProject,
  duplicateProject,
  deleteProject,
  thumbPath,
  saveAsset,
  assetPath,
  DEMO_ID,
};
