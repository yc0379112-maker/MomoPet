// 推产品 · 长图模板库
//
// 一整张画布（楼层 + 组件 + 版式 + 风格）可以存成模板，之后随时加载回来继续改。
// 每个模板一个 JSON 文件，落在 data/push/templates 下；列表只回摘要，加载时才取完整文档。
const fs = require('fs');
const path = require('path');
const { ROOT, SRC } = require('../root');
const store = require('../db/docstore');
const blobs = require('../db/blobs');
const AT = require('../assets');

const DIR = path.join(ROOT, 'data', 'push', 'templates');
const VDIR = path.join(DIR, 'versions');
const THUMB_DIR = path.join(DIR, 'thumbs');
const THUMB_PREFIX = 'data/push/templates/thumbs/';
const MAX_NAME = 40;
const MAX_TEMPLATES = 200;
const MAX_VERSIONS = 10;

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.mkdirSync(VDIR, { recursive: true });
  fs.mkdirSync(THUMB_DIR, { recursive: true });
}

function thumbUrl(id, updatedAt) {
  if (!id) return '';
  const v = String(updatedAt || '').replace(/[^\d]/g, '').slice(0, 14);
  return '/api/push/templates/thumb/' + encodeURIComponent(id) + (v ? '?v=' + v : '');
}

function saveThumb(id, dataUrl) {
  const m = /^data:image\/([a-z+]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return false;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return false;
  try {
    ensure();
    const file = id + '.png';
    fs.writeFileSync(path.join(THUMB_DIR, file), buf);
    blobs.pushFile(THUMB_DIR, THUMB_PREFIX, file).then((ok) => {
      if (!ok && blobs.enabled()) console.warn('[push/templates] 缩略图未同步到云端：' + file);
    }).catch(() => {});
    return true;
  } catch (e) {
    return false;
  }
}

function thumbPath(id) {
  const safe = String(id || '').replace(/[^A-Za-z0-9._-]/g, '');
  if (!safe) return '';
  const file = path.join(THUMB_DIR, safe + '.png');
  return fs.existsSync(file) ? file : '';
}

// 本机没有就去云端拉一份，换机器后模板封面也能显示
async function ensureThumb(id) {
  const safe = String(id || '').replace(/[^A-Za-z0-9._-]/g, '');
  if (!safe) return '';
  const file = path.join(THUMB_DIR, safe + '.png');
  if (fs.existsSync(file)) return file;
  if (!blobs.enabled()) return '';
  try {
    ensure();
    const ok = await blobs.pullFile(THUMB_DIR, THUMB_PREFIX, safe + '.png');
    if (ok && fs.existsSync(file)) return file;
  } catch (e) { /* 离线时保持本机现状 */ }
  return '';
}

// 全量拉取时顺带把缩略图目录双向对齐（新机器一次性拿到全部封面）
function syncThumbs() {
  if (!blobs.enabled()) return Promise.resolve({ pushed: 0, skipped: 0, pulled: 0, removed: 0, pruned: 0 });
  ensure();
  return blobs.syncDir(THUMB_DIR, THUMB_PREFIX);
}

function validId(id) {
  const s = String(id || '').trim();
  return /^tpl-[a-z0-9]{4,40}$/i.test(s) ? s : '';
}

function newId() {
  return 'tpl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function fileOf(id) {
  return path.join(DIR, id + '.json');
}

function cleanName(raw, doc) {
  const name = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  if (name) return name;
  const meta = (doc && doc.meta) || {};
  const fallback = String(meta.title || meta.product || '').trim();
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return (fallback || '长图模板') + ' ' + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
}

function floorsOf(doc) {
  return doc && Array.isArray(doc.floors) ? doc.floors : [];
}

/* --------------------- 图片入库：模板里的图也要上云 --------------------- */

function assetIdOf(src) {
  const m = /^\/api\/assets\/file\/([^/?#]+)/.exec(String(src || ''));
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}

// 画布里的本地图片地址 → 本机文件；找不到返回空
function localFileOf(src) {
  const s = String(src || '').trim();
  if (!s || s.charAt(0) !== '/') return '';
  if (/^\/api\//.test(s)) return '';
  const clean = s.split('?')[0].split('#')[0].replace(/^\/+/, '');
  const candidates = [path.join(ROOT, 'public', clean)];
  if (SRC !== ROOT) candidates.push(path.join(SRC, 'public', clean));
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      if (fs.existsSync(candidates[i])) return candidates[i];
    } catch (e) { /* 继续找下一个 */ }
  }
  return '';
}

function bufferOfSrc(src) {
  const s = String(src || '');
  if (s.indexOf('data:image/') === 0) {
    const m = /^data:image\/([a-z0-9+.-]+);base64,(.+)$/i.exec(s);
    if (!m) return null;
    return { buffer: Buffer.from(m[2], 'base64'), ext: m[1].toLowerCase().replace('jpeg', 'jpg') };
  }
  const file = localFileOf(s);
  if (!file) return null;
  try {
    return { buffer: fs.readFileSync(file), ext: path.extname(file).replace(/^\./, '').toLowerCase() || 'png' };
  } catch (e) {
    return null;
  }
}

// 把画布里的图片收进全局素材库（按 md5 去重，二进制由素材库自动上云），
// src 改写成 /api/assets/file/<id>。同事加载模板时按这个 id 从云端补图。
function ingestImages(doc, meta) {
  let imported = 0;
  let reused = 0;
  const m = meta || {};
  floorsOf(doc).forEach((floor) => {
    const blocks = (floor && floor.blocks) || [];
    blocks.forEach((block) => {
      const c = block && block.content;
      if (!c || !c.src) return;
      const src = String(c.src);
      if (assetIdOf(src) || /^https?:/i.test(src)) return;
      const buf = bufferOfSrc(src);
      if (!buf || !buf.buffer || !buf.buffer.length) return;
      try {
        const saved = AT.addBuffer(buf.buffer, {
          source: 'push',
          origin: 'manual',
          ext: buf.ext,
          product: String(m.product || '').trim(),
          position: String(m.position || '长图模板'),
          tags: ['长图模板'],
        });
        c.src = '/api/assets/file/' + encodeURIComponent(saved.record.id);
        if (saved.created) imported += 1;
        else reused += 1;
      } catch (e) {
        // 单张失败不影响模板保存，原地址留着
      }
    });
  });
  return { imported, reused };
}

function assetIdsOf(doc) {
  const ids = [];
  floorsOf(doc).forEach((floor) => {
    ((floor && floor.blocks) || []).forEach((block) => {
      const src = block && block.content && block.content.src;
      const id = src ? assetIdOf(src) : '';
      if (id && ids.indexOf(id) < 0) ids.push(id);
    });
  });
  return ids;
}

// 打开模板前先把引用的图片补到本机：缺图时拉一次云端索引，再按需下载
async function ensureImages(doc) {
  const ids = assetIdsOf(doc);
  if (!ids.length) return { total: 0, pulled: 0, missing: [] };
  const missingNow = ids.filter((id) => {
    const rec = AT.getAsset(id);
    return !rec || !rec.file || !fs.existsSync(path.join(AT.IMAGES_DIR, rec.file));
  });
  if (!missingNow.length) return { total: ids.length, pulled: 0, missing: [] };
  try { await store.pull({ force: true }); } catch (e) { /* 离线时保持本机现状 */ }
  const out = await AT.ensureFiles(ids);
  return out;
}

// 首图取画布里第一张有地址的图片，用作模板卡片预览
function coverOf(doc) {
  const floors = floorsOf(doc);
  for (let i = 0; i < floors.length; i++) {
    const blocks = (floors[i] && floors[i].blocks) || [];
    for (let j = 0; j < blocks.length; j++) {
      const src = blocks[j] && blocks[j].content && blocks[j].content.src;
      if (src && /^(data:image\/|\/|https?:)/i.test(String(src))) return String(src);
    }
  }
  return '';
}

function summarize(item) {
  const doc = item.doc || {};
  const floors = floorsOf(doc);
  const blocks = floors.reduce((n, f) => n + (((f && f.blocks) || []).length), 0);
  return {
    id: item.id,
    name: item.name,
    title: (doc.meta && doc.meta.title) || '',
    floors: floors.length,
    blocks,
    cover: item.thumb || coverOf(doc),
    thumb: item.thumb || (thumbPath(item.id) ? thumbUrl(item.id, item.updatedAt) : ''),
    category: item.category || '',
    tags: Array.isArray(item.tags) ? item.tags : [],
    favorite: Boolean(item.favorite),
    useCount: Number(item.useCount) || 0,
    createdAt: item.createdAt || '',
    updatedAt: item.updatedAt || ''
  };
}

function readItem(id) {
  const safe = validId(id);
  if (!safe) throw new Error('模板 id 不合法');
  const item = store.read(fileOf(safe), null);
  if (!item || !item.doc) throw new Error('模板不存在或已损坏');
  item.id = safe;
  return item;
}

function list() {
  let names = [];
  try {
    ensure();
    names = fs.readdirSync(DIR).filter((n) => /^tpl-[a-z0-9]+\.json$/i.test(n));
  } catch (e) {
    return [];
  }
  const out = [];
  names.forEach((n) => {
    try {
      const item = JSON.parse(fs.readFileSync(path.join(DIR, n), 'utf8'));
      if (!item || !item.doc) return;
      item.id = n.replace(/\.json$/i, '');
      out.push(summarize(item));
    } catch (e) {
      // 单个模板坏了不影响其它模板
    }
  });
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

// 存为模板：带 id 就是覆盖该模板，不带就是新建
function save(input) {
  const body = input || {};
  const doc = body.doc;
  if (!doc || !Array.isArray(doc.floors)) throw new Error('画布为空，无法保存为模板');
  ensure();
  if (!body.id && list().length >= MAX_TEMPLATES) throw new Error('模板数量已达上限（' + MAX_TEMPLATES + ' 个），先删掉不用的再存');

  const now = new Date().toISOString();
  let old = null;
  const id = validId(body.id) || newId();
  if (validId(body.id)) {
    try { old = readItem(id); } catch (e) { old = null; }
  }
  // 覆盖旧模板前，先把旧内容存一份本地版本，误覆盖可恢复
  if (old && old.doc) pushTemplateVersion(id, old);
  const name = cleanName(body.name, doc);
  // 先深拷贝再入库图片：模板里统一用云端素材地址，当前画布保持原样
  const stored = JSON.parse(JSON.stringify({ meta: doc.meta || {}, floors: doc.floors }));
  const images = ingestImages(stored, { product: (stored.meta && stored.meta.product) || '' });
  const item = {
    id,
    name,
    createdAt: (old && old.createdAt) || now,
    updatedAt: now,
    category: String(body.category != null ? body.category : (old && old.category) || '').slice(0, 30),
    tags: normalizeTags(body.tags != null ? body.tags : (old && old.tags)),
    favorite: body.favorite != null ? Boolean(body.favorite) : Boolean(old && old.favorite),
    useCount: Number((old && old.useCount) || 0),
    thumb: (old && old.thumb) || '',
    doc: {
      meta: Object.assign({}, stored.meta, { templateId: id, templateName: name, updatedAt: now }),
      floors: stored.floors
    }
  };
  if (body.thumb && saveThumb(id, body.thumb)) item.thumb = thumbUrl(id, now);
  store.write(fileOf(id), item);
  const summary = summarize(item);
  summary.images = images.imported + images.reused;
  summary.imagesImported = images.imported;
  return summary;
}

function normalizeTags(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[,，;；\s]+/);
  const out = [];
  arr.forEach((t) => {
    const s = String(t || '').trim().slice(0, 20);
    if (s && out.indexOf(s) < 0) out.push(s);
  });
  return out.slice(0, 12);
}

function setMeta(id, patch) {
  const item = readItem(id);
  const b = patch || {};
  if (b.name != null) {
    const clean = String(b.name).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    if (clean) item.name = clean;
  }
  if (b.category != null) item.category = String(b.category).slice(0, 30);
  if (b.tags != null) item.tags = normalizeTags(b.tags);
  if (b.favorite != null) item.favorite = Boolean(b.favorite);
  store.write(fileOf(item.id), item);
  return summarize(item);
}

function markUsed(id) {
  const item = readItem(id);
  item.useCount = (Number(item.useCount) || 0) + 1;
  item.lastUsedAt = new Date().toISOString();
  store.write(fileOf(item.id), item);
  return summarize(item);
}

/* ---------------------------- 模板历史版本 ---------------------------- */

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

function pushTemplateVersion(id, item) {
  ensure();
  const list = readVersions(id);
  list.unshift({ at: item.updatedAt || new Date().toISOString(), name: item.name || '', doc: item.doc });
  try { fs.writeFileSync(versionFile(id), JSON.stringify({ items: list.slice(0, MAX_VERSIONS) }), 'utf8'); } catch (e) { /* 版本写不进去不影响本次保存 */ }
}

function listVersions(id) {
  return readVersions(id).map((v) => ({
    at: v.at,
    name: v.name,
    floors: ((v.doc && v.doc.floors) || []).length,
  }));
}

function restoreVersion(id, at) {
  const item = readItem(id);
  const hit = readVersions(id).find((v) => v.at === String(at));
  if (!hit || !hit.doc) throw new Error('这个版本已经不在了');
  item.doc = hit.doc;
  item.updatedAt = new Date().toISOString();
  store.write(fileOf(item.id), item);
  return { id: item.id, doc: item.doc, name: item.name };
}

function rename(id, name) {
  const item = readItem(id);
  const clean = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  if (!clean) throw new Error('模板名称不能为空');
  item.name = clean;
  item.updatedAt = new Date().toISOString();
  if (item.doc.meta) {
    item.doc.meta.templateId = item.id;
    item.doc.meta.templateName = clean;
  }
  store.write(fileOf(item.id), item);
  return summarize(item);
}

function remove(id) {
  const item = readItem(id);
  // 走 docstore：本地删文件 + 云端写墓碑，其他同事的机器才会同步消失
  store.remove(fileOf(item.id));
  // 缩略图与历史版本一并清理，避免删完还在磁盘上留垃圾
  try { fs.unlinkSync(thumbPath(item.id)); } catch (e) { /* 没有缩略图 */ }
  try { require('../db/blobs').removeFile(THUMB_PREFIX, item.id + '.png'); } catch (e) { /* 云端清理失败下次再清 */ }
  try { fs.unlinkSync(versionFile(item.id)); } catch (e) { /* 没有版本 */ }
  return { id: item.id };
}

// 一键把旧模板里的本地图片补进素材库（不动 updatedAt，避免批量操作打乱排序）
function migrateImages() {
  const out = { total: 0, updated: 0, imported: 0, reused: 0, failed: [] };
  let names = [];
  try {
    ensure();
    names = fs.readdirSync(DIR).filter((n) => /^tpl-[a-z0-9]+\.json$/i.test(n));
  } catch (e) {
    return out;
  }
  names.forEach((n) => {
    const id = n.replace(/\.json$/i, '');
    out.total += 1;
    let item = null;
    try {
      item = JSON.parse(fs.readFileSync(path.join(DIR, n), 'utf8'));
    } catch (e) {
      out.failed.push(id);
      return;
    }
    if (!item || !item.doc || !Array.isArray(item.doc.floors)) return;
    const before = JSON.stringify(item.doc.floors);
    const r = ingestImages(item.doc, { product: (item.doc.meta && item.doc.meta.product) || '' });
    if (JSON.stringify(item.doc.floors) === before) return;   // 已经没有本地图片要入库
    item.id = id;
    item.updatedAt = item.updatedAt || new Date().toISOString();
    store.write(fileOf(id), item);
    out.imported += r.imported;
    out.reused += r.reused;
    out.updated += 1;
  });
  return out;
}

/* ---------------------------- 模板分类（全局共享，无默认分类） ---------------------------- */

const CAT_FILE = path.join(ROOT, 'data', 'push', 'template-categories.json');
const CAT_MAX = 30;

function readCategories() {
  try {
    const raw = JSON.parse(fs.readFileSync(CAT_FILE, 'utf8'));
    const arr = Array.isArray(raw && raw.items) ? raw.items : [];
    return arr
      .filter((c) => c && c.id && c.name)
      .map((c, i) => ({
        id: String(c.id),
        name: String(c.name).slice(0, 20),
        color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '',
        order: Number(c.order) || i + 1,
      }))
      .sort((a, b) => a.order - b.order);
  } catch (e) {
    return [];
  }
}

function writeCategories(list) {
  ensure();
  fs.mkdirSync(path.dirname(CAT_FILE), { recursive: true });
  fs.writeFileSync(CAT_FILE, JSON.stringify({ items: list }, null, 2), 'utf8');
}

// 整份覆盖保存：新增、改名、排序、删除都在这里一次提交
function saveCategories(input) {
  const arr = Array.isArray(input) ? input : ((input && input.items) || []);
  const out = [];
  const names = new Set();
  arr.forEach((c) => {
    if (!c) return;
    const name = String(c.name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!name || names.has(name)) return;
    names.add(name);
    let id = String(c.id || '').trim();
    if (!/^cat-[a-z0-9]{4,24}$/i.test(id)) id = 'cat-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    out.push({
      id,
      name,
      color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '',
      order: out.length + 1,
    });
  });
  if (out.length > CAT_MAX) throw new Error('分类最多 ' + CAT_MAX + ' 个');
  writeCategories(out);

  // 被删掉的分类，其下模板归到「未分类」（清空 category）
  const alive = new Set(out.map((c) => c.id));
  let names2 = [];
  try { names2 = fs.readdirSync(DIR).filter((n) => /^tpl-[a-z0-9]+\.json$/i.test(n)); } catch (e) { names2 = []; }
  names2.forEach((n) => {
    try {
      const file = path.join(DIR, n);
      const item = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (item && item.category && !alive.has(String(item.category))) {
        item.category = '';
        store.write(file, item);
      }
    } catch (e) { /* 单个模板坏了不影响分类保存 */ }
  });
  return out;
}

module.exports = {
  DIR,
  list,
  save,
  rename,
  remove,
  readItem,
  ensureImages,
  assetIdsOf,
  migrateImages,
  setMeta,
  markUsed,
  saveThumb,
  thumbPath,
  ensureThumb,
  syncThumbs,
  thumbUrl,
  listVersions,
  restoreVersion,
  readCategories,
  saveCategories,
};
