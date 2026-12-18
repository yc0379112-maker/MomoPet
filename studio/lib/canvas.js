// 拼版画布 · 工程 / 模板 / 版本 / 缩略图 / 二维码
//
// 画布的图形数据由前端 fabric.js 序列化成 JSON，这里只负责存：
//   工程 projects.json      —— 一块画布可以有多个页面，走 docstore 共享（逐条合并）
//   模板 templates.json     —— 整份工程存成模板，同样共享
//   版本 versions/<id>.json —— 本地历史快照，最多 10 份，不参与云同步
//   缩略图 thumbs/<id>.png  —— 前端导出的小图，列表卡片用
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { ROOT } = require('./root');
const store = require('./db/docstore');
const blobs = require('./db/blobs');

const DIR = path.join(ROOT, 'data', 'canvas');
const PROJECTS = path.join(DIR, 'projects.json');
const TEMPLATES = path.join(DIR, 'templates.json');
const THUMB_DIR = path.join(DIR, 'thumbs');
const THUMB_PREFIX = 'data/canvas/thumbs/';
const VDIR = path.join(DIR, 'versions');
const MAX_VERSIONS = 10;
const MAX_PAGES = 50;

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.mkdirSync(THUMB_DIR, { recursive: true });
  fs.mkdirSync(VDIR, { recursive: true });
}

function readList(file, field) {
  ensure();
  const raw = store.read(file, null);
  const items = raw && Array.isArray(raw[field]) ? raw[field] : [];
  return { version: 1, [field]: items };
}

function writeList(file, field, data) {
  ensure();
  store.write(file, { version: 1, [field]: data[field] || [] });
}

function nowText() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function newId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function thumbUrl(id, updatedAt) {
  const v = encodeURIComponent(String(updatedAt || '').replace(/[^\d]/g, '').slice(0, 14));
  return '/api/canvas/thumb/' + encodeURIComponent(id) + (v ? '?v=' + v : '');
}

// 前端传来的 data:image/png;base64 缩略图 → 落盘 + 上云
function saveThumb(id, dataUrl) {
  const raw = String(dataUrl || '');
  const m = /^data:image\/([a-z+]+);base64,(.+)$/i.exec(raw);
  if (!m) return '';
  const buffer = Buffer.from(m[2], 'base64');
  if (!buffer.length) return '';
  const file = id + '.png';
  try {
    ensure();
    fs.writeFileSync(path.join(THUMB_DIR, file), buffer);
    blobs.pushFile(THUMB_DIR, THUMB_PREFIX, file);
  } catch (e) {
    return '';
  }
  return thumbUrl(id);
}

function summary(item) {
  const pages = Array.isArray(item.pages) ? item.pages : [];
  return {
    id: item.id,
    name: item.name,
    size: item.size || { w: 1080, h: 1440 },
    pageCount: pages.length,
    thumb: item.thumb || thumbUrl(item.id, item.updatedAt),
    assetIds: Array.isArray(item.assetIds) ? item.assetIds : [],
    createdAt: item.createdAt || '',
    updatedAt: item.updatedAt || '',
  };
}

function normalizePages(pages) {
  const list = Array.isArray(pages) ? pages.slice(0, MAX_PAGES) : [];
  return list.map((p, i) => ({
    id: String((p && p.id) || ('p' + (i + 1))),
    name: String((p && p.name) || ('页面 ' + (i + 1))),
    bg: (p && p.bg) || { type: 'color', color: '#ffffff' },
    guides: p && p.guides && typeof p.guides === 'object' ? {
      x: Array.isArray(p.guides.x) ? p.guides.x.filter((v) => Number.isFinite(Number(v))).map(Number).slice(0, 100) : [],
      y: Array.isArray(p.guides.y) ? p.guides.y.filter((v) => Number.isFinite(Number(v))).map(Number).slice(0, 100) : [],
    } : { x: [], y: [] },
    json: (p && p.json) || { version: '5.3.0', objects: [] },
  }));
}

/* ---------------------------- 工程 ---------------------------- */

function listProjects() {
  const data = readList(PROJECTS, 'items');
  return data.items.map(summary).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function getProject(id) {
  const data = readList(PROJECTS, 'items');
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('工程不存在');
  return item;
}

function saveProject(input) {
  const body = input || {};
  const pages = normalizePages(body.pages);
  if (!pages.length) throw new Error('画布还没有内容');
  ensure();
  const data = readList(PROJECTS, 'items');
  const now = nowText();
  let item = body.id ? data.items.find((x) => x.id === String(body.id)) : null;
  const isNew = !item;
  if (isNew) {
    item = { id: newId('cv-'), createdAt: now };
    data.items.push(item);
  }
  item.name = String(body.name || item.name || '未命名画布').trim().slice(0, 40) || '未命名画布';
  item.size = {
    w: Math.max(64, Math.min(8000, Number(body.size && body.size.w) || 1080)),
    h: Math.max(64, Math.min(8000, Number(body.size && body.size.h) || 1440)),
  };
  item.pages = pages;
  item.activePage = Math.max(0, Math.min(pages.length - 1, Number(body.activePage) || 0));
  item.assetIds = Array.from(new Set((Array.isArray(body.assetIds) ? body.assetIds : []).map(String))).slice(0, 300);
  item.updatedAt = now;
  const savedThumb = saveThumb(item.id, body.thumb);
  if (savedThumb) item.thumb = savedThumb;
  else if (!item.thumb) item.thumb = thumbUrl(item.id, now);
  writeList(PROJECTS, 'items', data);
  return summary(item);
}

function renameProject(id, name) {
  const data = readList(PROJECTS, 'items');
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('工程不存在');
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new Error('名称不能为空');
  item.name = clean;
  item.updatedAt = nowText();
  writeList(PROJECTS, 'items', data);
  return summary(item);
}

function duplicateProject(id) {
  const data = readList(PROJECTS, 'items');
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('工程不存在');
  const now = nowText();
  const copy = JSON.parse(JSON.stringify(item));
  copy.id = newId('cv-');
  copy.name = (item.name || '未命名') + ' 副本';
  copy.createdAt = now;
  copy.updatedAt = now;
  copy.thumb = '';
  data.items.push(copy);
  writeList(PROJECTS, 'items', data);
  // 缩略图文件复制一份，避免两个工程共用同一张图
  try {
    const src = path.join(THUMB_DIR, item.id + '.png');
    if (fs.existsSync(src)) {
      fs.writeFileSync(path.join(THUMB_DIR, copy.id + '.png'), fs.readFileSync(src));
      copy.thumb = thumbUrl(copy.id, now);
      writeList(PROJECTS, 'items', data);
    }
  } catch (e) { /* 缩略图复制失败不影响工程复制 */ }
  return summary(copy);
}

function deleteProject(id) {
  const data = readList(PROJECTS, 'items');
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('工程不存在');
  data.items = data.items.filter((x) => x.id !== String(id));
  writeList(PROJECTS, 'items', data);
  try {
    const file = path.join(THUMB_DIR, item.id + '.png');
    if (fs.existsSync(file)) fs.unlinkSync(file);
    blobs.removeFile(THUMB_PREFIX, item.id + '.png');
  } catch (e) { /* 缩略图删不掉就留着 */ }
  try {
    const vf = versionFile(item.id);
    if (fs.existsSync(vf)) fs.unlinkSync(vf);
  } catch (e) { /* 版本文件删不掉就留着 */ }
  return { ok: true, id: item.id };
}

function thumbPath(id) {
  const file = path.join(THUMB_DIR, String(id || '').replace(/[^A-Za-z0-9._-]/g, '') + '.png');
  return fs.existsSync(file) ? file : '';
}

/* ---------------------------- 模板 ---------------------------- */

function listTemplates() {
  const data = readList(TEMPLATES, 'items');
  return data.items.map((item) => ({
    id: item.id,
    name: item.name,
    size: item.size || { w: 1080, h: 1440 },
    pageCount: (item.pages || []).length,
    thumb: item.thumb || '',
    updatedAt: item.updatedAt || '',
  })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function getTemplate(id) {
  const data = readList(TEMPLATES, 'items');
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('模板不存在');
  return item;
}

function saveTemplate(input) {
  const body = input || {};
  const pages = normalizePages(body.pages);
  if (!pages.length) throw new Error('画布还没有内容');
  ensure();
  const data = readList(TEMPLATES, 'items');
  const now = nowText();
  let item = body.id ? data.items.find((x) => x.id === String(body.id)) : null;
  if (!item) {
    item = { id: newId('cvt-'), createdAt: now };
    data.items.push(item);
  }
  item.name = String(body.name || item.name || '画布模板').replace(/\s+/g, ' ').trim().slice(0, 40) || '画布模板';
  item.size = {
    w: Math.max(64, Math.min(8000, Number(body.size && body.size.w) || 1080)),
    h: Math.max(64, Math.min(8000, Number(body.size && body.size.h) || 1440)),
  };
  item.pages = pages;
  item.updatedAt = now;
  if (body.thumb) {
    const saved = saveThumb(item.id, body.thumb);
    if (saved) item.thumb = saved;
  } else if (!item.thumb) {
    item.thumb = thumbUrl(item.id, now);
  }
  writeList(TEMPLATES, 'items', data);
  return { id: item.id, name: item.name, updatedAt: now };
}

function renameTemplate(id, name) {
  const data = readList(TEMPLATES, 'items');
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('模板不存在');
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new Error('名称不能为空');
  item.name = clean;
  item.updatedAt = nowText();
  writeList(TEMPLATES, 'items', data);
  return { id: item.id, name: item.name };
}

function deleteTemplate(id) {
  const data = readList(TEMPLATES, 'items');
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw new Error('模板不存在');
  data.items = data.items.filter((x) => x.id !== String(id));
  writeList(TEMPLATES, 'items', data);
  return { ok: true, id: item.id };
}

/* ---------------------------- 历史版本（本地） ---------------------------- */

function versionFile(id) {
  return path.join(VDIR, String(id || '').replace(/[^A-Za-z0-9._-]/g, '') + '.json');
}

function readVersions(id) {
  try {
    const raw = JSON.parse(fs.readFileSync(versionFile(id), 'utf8'));
    return Array.isArray(raw.items) ? raw.items : [];
  } catch (e) {
    return [];
  }
}

function saveVersion(id, payload) {
  ensure();
  const list = readVersions(id);
  const at = nowText();
  list.unshift({
    id: 'cvver-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    at,
    name: String((payload && payload.name) || ''),
    size: (payload && payload.size) || { w: 1080, h: 1440 },
    pages: normalizePages(payload && payload.pages),
  });
  const trimmed = list.slice(0, MAX_VERSIONS);
  try {
    fs.writeFileSync(versionFile(id), JSON.stringify({ items: trimmed }), 'utf8');
  } catch (e) {
    return { saved: 0, items: [] };
  }
  return { saved: trimmed.length, items: trimmed.map((v) => ({ id: v.id || v.at, at: v.at, name: v.name, pageCount: (v.pages || []).length })) };
}

function listVersions(id) {
  return readVersions(id).map((v) => ({ id: v.id || v.at, at: v.at, name: v.name, pageCount: (v.pages || []).length }));
}

function getVersion(id, at) {
  const key = String(at);
  const hit = readVersions(id).find((v) => (v.id || v.at) === key) || readVersions(id).find((v) => v.at === key);
  if (!hit) throw new Error('这个版本已经不在了');
  return hit;
}

/* ---------------------------- 二维码 ---------------------------- */

async function qrcodeDataUrl(text, size) {
  const content = String(text || '').trim();
  if (!content) throw new Error('二维码内容不能为空');
  const px = Math.max(64, Math.min(1024, Number(size) || 320));
  return QRCode.toDataURL(content, {
    width: px,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#1F2329FF', light: '#FFFFFFFF' },
  });
}

module.exports = {
  DIR,
  listProjects,
  getProject,
  saveProject,
  renameProject,
  duplicateProject,
  deleteProject,
  thumbPath,
  listTemplates,
  getTemplate,
  saveTemplate,
  renameTemplate,
  deleteTemplate,
  saveVersion,
  listVersions,
  getVersion,
  qrcodeDataUrl,
};
