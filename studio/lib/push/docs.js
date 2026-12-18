// 推产品 · 长图文档（多文档 / 版本快照 / 编辑锁 / 缩略图）
//
// 设计要点：
//   data/push/docs.json        文档索引，走 docstore 的数组集合逐条合并（不同文档互不覆盖）
//   data/push/docs/versions/   每个文档本地历史版本（最多 20 份，不参与云同步）
//   data/push/docs/thumbs/     PNG 缩略图，走 blobs 同步
// 旧版单文档 data/push/push-data.json 会在第一次访问时自动迁移成一篇「默认长图」。
const fs = require('fs');
const path = require('path');
const { ROOT, SRC } = require('../root');
const store = require('../db/docstore');
const blobs = require('../db/blobs');
const AT = require('../assets');

/* 命名空间：push=推产品，hold=留存，takeover=承接，service=主动服务。
   四个模块共用缩略图 / 素材目录，文档索引、版本目录与分类各自独立，
   见 lib/push/ns.js 与 lib/push/docs-instances.js。 */
const NS = ['hold', 'takeover', 'service'].includes(process.env.STUDIO_PUSH_NS)
  ? process.env.STUDIO_PUSH_NS
  : 'push';
const SHARED = path.join(ROOT, 'data', 'push');
const DIR = NS === 'push' ? SHARED : path.join(ROOT, 'data', NS);
const DOCS = path.join(DIR, 'docs.json');
const LEGACY = path.join(SHARED, 'push-data.json');
const VDIR = path.join(DIR, 'docs', 'versions');
const THUMB_DIR = path.join(SHARED, 'docs', 'thumbs');
const THUMB_PREFIX = 'data/push/docs/thumbs/';
const TPL_DIR = path.join(SHARED, 'templates');
const TPL_THUMB_DIR = path.join(TPL_DIR, 'thumbs');
const CAT_FILE = path.join(DIR, 'template-categories.json');
const CAT_MAX = 30;
const MAX_VERSIONS = 20;
const LOCK_MS = 30 * 60 * 1000;
/* 缩略图算法版本。以前截图偶尔会截出纯白（引擎 foreignObject 没内联好样式），
   现在截完会自检并重试；版本号 +1 后，前端会把这些旧封面重新补一次。 */
const THUMB_VER = 3;

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.mkdirSync(VDIR, { recursive: true });
  fs.mkdirSync(THUMB_DIR, { recursive: true });
}

function nowIso() { return new Date().toISOString(); }

function newId() {
  return 'pd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function fail(code, message, extra) {
  const e = new Error(message);
  e.code = code;
  if (extra) Object.assign(e, extra);
  return e;
}

function cleanName(v, fallback) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 60);
  return s || fallback || '未命名长图';
}

function readIndex() {
  ensure();
  const raw = store.read(DOCS, null);
  const items = raw && Array.isArray(raw.items) ? raw.items : [];
  return { version: 1, items };
}

function writeIndex(data) {
  ensure();
  store.write(DOCS, { version: 1, items: (data && data.items) || [] });
}

function normalizeDoc(input) {
  const doc = input && typeof input === 'object' ? input : {};
  const floors = Array.isArray(doc.floors) ? doc.floors : [];
  return { meta: Object.assign({}, doc.meta || {}), floors };
}

function legacyDoc() {
  try {
    const d = store.read(LEGACY, null);
    if (d && Array.isArray(d.floors)) return d;
  } catch (e) { /* 旧文件损坏就当没有 */ }
  return null;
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

/* ---------------------------- 封面（首图） ---------------------------- */
// 卡片缩略图统一取「画布里从上到下的第一张图」：头图 / image-slot / image-free / 背景图都算。
// 这样只要第一张图没换，封面地址就不变，也不用再截图，页面顶部没渲染完就截出白图的问题一并消失。

function usableImage(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (/^data:image\//i.test(s)) return s;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.charAt(0) === '/') return s;
  return '';
}

// 长图里第一张有地址的图片；没有就返回空
function firstImageOf(doc) {
  const floors = (doc && Array.isArray(doc.floors)) ? doc.floors : [];
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i] || {};
    const hero = usableImage(f.heroimg);
    if (hero) return hero;
    const blocks = (f.blocks || []);
    for (let j = 0; j < blocks.length; j++) {
      const c = (blocks[j] && blocks[j].content) || {};
      const direct = usableImage(c.src) || usableImage(c.img) || usableImage(c.url) || usableImage(c.cover);
      if (direct) return direct;
      const keys = ['images', 'items', 'urls', 'list'];
      for (let k = 0; k < keys.length; k += 1) {
        const arr = c[keys[k]];
        if (!Array.isArray(arr)) continue;
        for (let n = 0; n < arr.length; n += 1) {
          const it = arr[n];
          const v = typeof it === 'string' ? usableImage(it) : usableImage(it && (it.src || it.url || it.img));
          if (v) return v;
        }
      }
      const bg = /url\((['"]?)([^)'"]+)\1\)/i.exec(String(c.bg || ''));
      if (bg) {
        const v = usableImage(bg[2]);
        if (v) return v;
      }
    }
  }
  return '';
}

// 封面给前端的地址：普通图片直接用；内嵌的 base64 头图不能塞进列表 JSON（一篇就上百 KB），
// 改成走 /api/push/docs/cover/<id>，由服务端把字节吐出来。
function coverOf(item) {
  const one = item && typeof item === 'object' ? item : { doc: item };
  const src = firstImageOf(one.doc);
  if (!src) return '';
  if (/^data:image\//i.test(src)) {
    if (!one.id) return '';
    const v = String(one.updatedAt || '').replace(/[^\d]/g, '').slice(0, 14);
    return '/api/push/docs/cover/' + encodeURIComponent(one.id) + (v ? '?v=' + v : '');
  }
  return src;
}

/* ---------------------------- 图片入库 ---------------------------- */
// 画布里的本地图片 / dataURL 收进全局素材库（按 md5 去重，二进制自动上云），
// src 改写成 /api/assets/file/<id>。长图全员共享，图必须跟着走上云，同事才看得到。

function floorsOf(doc) {
  return doc && Array.isArray(doc.floors) ? doc.floors : [];
}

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

function ingestImages(doc, meta) {
  let imported = 0;
  let reused = 0;
  const m = meta || {};

  // 把一张 dataURL / 本地路径收进素材库，返回新的地址（失败原样返回）
  const absorb = (src) => {
    const s = String(src || '');
    if (!s) return '';
    if (assetIdOf(s) || /^https?:/i.test(s)) return '';
    const buf = bufferOfSrc(s);
    if (!buf || !buf.buffer || !buf.buffer.length) return '';
    try {
      const saved = AT.addBuffer(buf.buffer, {
        source: NS,
        module: NS,
        origin: 'manual',
        ext: buf.ext,
        product: String(m.product || '').trim(),
        position: String(m.position || '长图'),
        tags: ['长图'],
      });
      if (saved.created) imported += 1;
      else reused += 1;
      return '/api/assets/file/' + encodeURIComponent(saved.record.id);
    } catch (e) {
      return '';
    }
  };

  floorsOf(doc).forEach((floor) => {
    if (!floor) return;
    /* 头图也一起入库：以前只处理内容块，头图一直是几百 KB 的 base64 躺在 docs.json 里，
       列表取封面时还得把它整段塞给前端 */
    const hero = usableImage(floor.heroimg);
    if (hero && !assetIdOf(hero) && !/^https?:/i.test(hero)) {
      const next = absorb(hero);
      if (next) floor.heroimg = next;
    }
    const blocks = (floor && floor.blocks) || [];
    blocks.forEach((block) => {
      const c = block && block.content;
      if (!c || !c.src) return;
      const next = absorb(c.src);
      if (next) c.src = next;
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

// 打开长图前先把引用的图片补到本机：缺图时拉一次云端索引，再按需下载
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

// 全量拉取时顺带把缩略图目录双向对齐（新机器一次性拿到全部封面）
function syncThumbs() {
  if (!blobs.enabled()) return Promise.resolve({ pushed: 0, skipped: 0, pulled: 0, removed: 0, pruned: 0 });
  ensure();
  return blobs.syncDir(THUMB_DIR, THUMB_PREFIX);
}

function thumbUrl(id, updatedAt) {
  if (!id) return '';
  const v = String(updatedAt || '').replace(/[^\d]/g, '').slice(0, 14);
  return '/api/push/docs/thumb/' + encodeURIComponent(id) + (v ? '?v=' + v : '');
}

function saveThumb(id, dataUrl) {
  const m = /^data:image\/([a-z+]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return '';
  const buffer = Buffer.from(m[2], 'base64');
  if (!buffer.length) return '';
  try {
    ensure();
    const file = id + '.png';
    fs.writeFileSync(path.join(THUMB_DIR, file), buffer);
    // 上传结果不能丢：以前推失败也照样回 true，别人那边就永远只看到「还没有缩略图」
    blobs.pushFile(THUMB_DIR, THUMB_PREFIX, file).then((ok) => {
      if (!ok) console.warn('[push/docs] 缩略图未同步到云端：' + file);
    }).catch(() => {});
    return true;
  } catch (e) {
    return false;
  }
}

// 只更新封面缩略图，不动正文、版本号与修改时间（前端编辑空闲时自动补封面用）
function saveCover(id, dataUrl) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw fail('not_found', '长图不存在');
  if (!saveThumb(item.id, dataUrl)) return { ok: false };
  // 带上新的时间戳做缓存版本，避免浏览器按旧地址一直显示老封面
  item.thumb = thumbUrl(item.id, String(Date.now()));
  item.thumbVer = THUMB_VER;
  writeIndex(data);
  return { ok: true, thumb: item.thumb };
}

function thumbPath(id) {
  const safe = String(id || '').replace(/[^A-Za-z0-9._-]/g, '');
  if (!safe) return '';
  const file = path.join(THUMB_DIR, safe + '.png');
  return fs.existsSync(file) ? file : '';
}

// 本机没有就去云端拉一份，换机器后长图封面也能显示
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

// 首次访问时把旧版单文档迁进来，保证老用户升级后内容不丢
// 再把旧的「模板」文件（data/push/templates/tpl-*.json）并进长图库：
//   · 长图与模板本来就是同一件事，合并后只保留「长图」一个概念
//   · id 用 tpl id 派生（pd-tpl-xxx），所有机器生成的 id 一致，数组集合按 id 合并不会重复
//   · 旧模板文件原样保留，绝不能用 store.remove 删（那会向云端写墓碑，把同事的模板删掉）
function migrate() {
  const data = readIndex();
  let changed = false;
  /* 只有推产品继承旧的单文档与模板；留存 / 承接 / 主动服务都是全新库 */
  if (NS !== 'push') return data;
  if (!data.items.length) {
    const old = legacyDoc();
    if (old) {
      const now = nowIso();
      data.items.push({
        id: 'pd-main',
        name: cleanName((old.meta && old.meta.title) || '我的长图'),
        revision: 1,
        createdAt: (old.meta && old.meta.updatedAt) || now,
        updatedAt: (old.meta && old.meta.updatedAt) || now,
        updatedBy: '',
        category: '',
        tags: [],
        favorite: false,
        useCount: 0,
        thumb: '',
        doc: normalizeDoc(old),
        lock: null,
      });
      changed = true;
    }
  }
  if (migrateTemplates(data)) changed = true;
  if (changed) writeIndex(data);
  return data;
}

function migrateTemplates(data) {
  let names = [];
  try {
    names = fs.readdirSync(TPL_DIR).filter((n) => /^tpl-[a-z0-9]+\.json$/i.test(n));
  } catch (e) {
    return false;
  }
  if (!names.length) return false;
  // 已经被迁移过的（包括进了回收站、彻底删掉的空壳）都不能再搬一次
  const known = new Set();
  data.items.forEach((x) => {
    known.add(String(x.id));
    if (x.legacyTplId) known.add(String(x.legacyTplId));
  });
  let changed = false;
  names.forEach((n) => {
    const tplId = n.replace(/\.json$/i, '');
    if (known.has(tplId) || known.has('pd-' + tplId)) return;
    let tpl = null;
    try { tpl = JSON.parse(fs.readFileSync(path.join(TPL_DIR, n), 'utf8')); } catch (e) { return; }
    if (!tpl || !tpl.doc || !Array.isArray(tpl.doc.floors)) return;
    const now = nowIso();
    const item = {
      id: 'pd-' + tplId,
      legacyTplId: tplId,
      name: cleanName(tpl.name || (tpl.doc.meta && tpl.doc.meta.title), '长图'),
      revision: 1,
      createdAt: tpl.createdAt || now,
      updatedAt: tpl.updatedAt || now,
      updatedBy: '',
      category: String(tpl.category || '').slice(0, 30),
      tags: normalizeTags(tpl.tags),
      favorite: Boolean(tpl.favorite),
      useCount: Number(tpl.useCount) || 0,
      lastUsedAt: tpl.lastUsedAt || '',
      thumb: '',
      doc: normalizeDoc(tpl.doc),
      lock: null,
    };
    try {
      const src = path.join(TPL_THUMB_DIR, tplId + '.png');
      if (fs.existsSync(src)) {
        fs.writeFileSync(path.join(THUMB_DIR, item.id + '.png'), fs.readFileSync(src));
        blobs.pushFile(THUMB_DIR, THUMB_PREFIX, item.id + '.png');
        item.thumb = thumbUrl(item.id, item.updatedAt); item.thumbVer = THUMB_VER;
      }
    } catch (e) { /* 缩略图搬不过来就用画布首图兜底 */ }
    data.items.push(item);
    changed = true;
  });
  return changed;
}

function countOf(doc) {
  const floors = (doc && doc.floors) || [];
  let blocks = 0;
  floors.forEach((f) => { blocks += ((f && f.blocks) || []).length; });
  return { floors: floors.length, blocks };
}

function lockAlive(lock) {
  return !!(lock && lock.token && Number(lock.until) > Date.now());
}

// 历史数据里存过占位署名（每台机器都一样，没有信息量），展示时按「无署名」处理
const BY_PLACEHOLDER = ['', '本机用户', '同事', '匿名'];
function cleanBy(v) {
  const s = String(v || '').trim();
  return BY_PLACEHOLDER.indexOf(s) >= 0 ? '' : s;
}

function summary(item, withLock) {
  const c = countOf(item.doc);
  const imgSrc = firstImageOf(item.doc);
  const out = {
    id: item.id,
    name: item.name,
    title: (item.doc && item.doc.meta && item.doc.meta.title) || '',
    product: (item.doc && item.doc.meta && item.doc.meta.product) || '',
    revision: Number(item.revision) || 0,
    floors: c.floors,
    blocks: c.blocks,
    thumb: item.thumb || (thumbPath(item.id) ? thumbUrl(item.id, item.updatedAt) : ''),
    /* 封面优先用画布里的第一张图：它不是截出来的，不会白，也不会随渲染时机变。
       没有图的长图才退回之前截的缩略图。 */
    cover: (imgSrc ? coverOf(item) : '') || item.thumb || (thumbPath(item.id) ? thumbUrl(item.id, item.updatedAt) : ''),
    /* 这篇长图里到底有没有图：有图就不会再用截图当封面，前端也不用再补封面 */
    hasImage: !!imgSrc,
    /* 旧算法的封面（可能是白图）标记出来，前端会顺手补一张新的 */
    thumbStale: (Number(item.thumbVer) || 0) < THUMB_VER,
    category: item.category || '',
    tags: Array.isArray(item.tags) ? item.tags : [],
    favorite: Boolean(item.favorite),
    useCount: Number(item.useCount) || 0,
    lastUsedAt: item.lastUsedAt || '',
    legacyTplId: item.legacyTplId || '',
    module: NS,
    sourceModule: item.sourceModule || '',
    sourceDocId: item.sourceDocId || '',
    createdAt: item.createdAt || '',
    updatedAt: item.updatedAt || '',
    updatedBy: item.updatedBy || '',
    trashedAt: item.trashedAt || '',
    trashedBy: item.trashedBy || '',
    locked: lockAlive(item.lock) ? { by: item.lock.by || '同事', until: item.lock.until } : null,
  };
  if (withLock) out.lock = item.lock || null;
  return out;
}

function isLive(item) {
  return !!(item && !item.trashedAt && !item.purgedAt);
}

function byUpdatedDesc(a, b) {
  return String(b.updatedAt).localeCompare(String(a.updatedAt));
}

function list() {
  const data = migrate();
  return data.items
    .filter(isLive)
    .map((x) => summary(x))
    .sort(byUpdatedDesc);
}

// 回收站：只列被移入回收站的，按删除时间倒序
function listTrash() {
  const data = migrate();
  return data.items
    .filter((x) => x && x.trashedAt && !x.purgedAt)
    .map((x) => summary(x))
    .sort((a, b) => String(b.trashedAt).localeCompare(String(a.trashedAt)));
}

function get(id) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item || item.purgedAt) throw fail('not_found', '长图不存在或已被删除');
  if (item.trashedAt) throw fail('trashed', '这篇长图已在回收站，恢复后才能打开');
  return item;
}

function create(input) {
  const body = input || {};
  const data = migrate();
  const now = nowIso();
  const doc = normalizeDoc(body.doc);
  if (!doc.floors.length) {
    doc.floors = [];
  }
  try { ingestImages(doc, doc.meta); } catch (e) { /* 图片入库失败不挡新建 */ }
  const item = {
    id: newId(),
    name: cleanName(body.name, (doc.meta && doc.meta.title) || '未命名长图'),
    revision: 1,
    createdAt: now,
    updatedAt: now,
    updatedBy: String(body.by || ''),
    category: String(body.category || '').slice(0, 30),
    tags: normalizeTags(body.tags),
    favorite: Boolean(body.favorite),
    useCount: Number(body.useCount) || 0,
    lastUsedAt: body.lastUsedAt || '',
    doc,
    lock: null,
  };
  /* 跨模块引用：把来源模块与来源长图记下来，卡片上能清楚看到「引用自哪里」 */
  if (body.sourceModule) {
    item.sourceModule = String(body.sourceModule).slice(0, 20);
    item.sourceDocId = String(body.sourceDocId || '');
  }
  if (body.thumb && saveThumb(item.id, body.thumb)) { item.thumb = thumbUrl(item.id, now); item.thumbVer = THUMB_VER; }
  data.items.push(item);
  writeIndex(data);
  return item;
}

function rename(id, name, by) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw fail('not_found', '长图不存在');
  const next = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!next) throw new Error('名称不能为空');
  item.name = next;
  item.updatedAt = nowIso();
  item.updatedBy = String(by || item.updatedBy || '');
  writeIndex(data);
  return summary(item);
}

function duplicate(id, by) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw fail('not_found', '长图不存在');
  const now = nowIso();
  const copy = JSON.parse(JSON.stringify(item));
  copy.id = newId();
  copy.name = cleanName(item.name + ' 副本');
  copy.revision = 1;
  copy.createdAt = now;
  copy.updatedAt = now;
  copy.updatedBy = String(by || '');
  copy.lock = null;
  copy.thumb = '';
  copy.trashedAt = '';
  copy.trashedBy = '';
  copy.useCount = 0;
  copy.lastUsedAt = '';
  copy.legacyTplId = '';
  data.items.push(copy);
  writeIndex(data);
  try {
    const src = thumbPath(item.id);
    if (src) {
      fs.writeFileSync(path.join(THUMB_DIR, copy.id + '.png'), fs.readFileSync(src));
      copy.thumb = thumbUrl(copy.id, now);
      writeIndex(data);
    }
  } catch (e) { /* 缩略图复制失败不影响复制 */ }
  return summary(copy);
}

/* ---------------------------- 回收站 ---------------------------- */
// 全员共享的长图，误删是不可接受的：删除只打标记（trashedAt），
// 条目继续留在索引里照常同步，所以同事那边也会立刻从列表消失，
// 但缩略图和历史版本都保留着，随时可以恢复。

function remove(id, by) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item || item.purgedAt) throw fail('not_found', '长图不存在');
  if (item.trashedAt) return summary(item);
  item.trashedAt = nowIso();
  item.trashedBy = String(by || item.trashedBy || '');
  item.lock = null;
  writeIndex(data);
  return summary(item);
}

function restore(id, by) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item || item.purgedAt) throw fail('not_found', '长图不存在或已被彻底删除');
  item.trashedAt = '';
  item.trashedBy = '';
  item.lock = null;
  item.updatedAt = nowIso();
  item.updatedBy = String(by || item.updatedBy || '');
  writeIndex(data);
  return summary(item);
}

// 彻底删除：从索引里摘掉（数组集合会把缺失的 id 作为云端删除同步出去），
// 再清掉本机缩略图、云端缩略图和历史版本。
function purge(id) {
  const data = migrate();
  const idx = data.items.findIndex((x) => x.id === String(id));
  if (idx < 0) throw fail('not_found', '长图不存在');
  const item = data.items[idx];
  data.items.splice(idx, 1);
  writeIndex(data);
  dropAssets(item.id);
  return { ok: true, id: item.id };
}

function purgeAll() {
  const data = migrate();
  const dead = data.items.filter((x) => x && x.trashedAt);
  if (!dead.length) return { ok: true, purged: 0 };
  const ids = new Set(dead.map((x) => String(x.id)));
  data.items = data.items.filter((x) => !ids.has(String(x.id)));
  writeIndex(data);
  dead.forEach((item) => dropAssets(item.id));
  return { ok: true, purged: dead.length };
}

function dropAssets(id) {
  try { fs.unlinkSync(path.join(THUMB_DIR, id + '.png')); } catch (e) { /* 已不存在 */ }
  try { blobs.removeFile(THUMB_PREFIX, id + '.png'); } catch (e) { /* 云端删除失败下次再清 */ }
  try { fs.unlinkSync(versionFile(id)); } catch (e) { /* 无版本文件 */ }
}

function trashCount() {
  return migrate().items.filter((x) => x && x.trashedAt && !x.purgedAt).length;
}

/* ---------------------------- 名称 / 分类 / 标签 / 收藏 ---------------------------- */

function updateIn(data, id, apply) {
  const item = data.items.find((x) => x.id === String(id));
  if (!item || item.purgedAt) throw fail('not_found', '长图不存在');
  apply(item);
  writeIndex(data);
  return summary(item);
}

function setMeta(id, patch) {
  const data = migrate();
  const b = patch || {};
  return updateIn(data, id, (item) => {
    if (b.name != null) {
      const clean = String(b.name).replace(/\s+/g, ' ').trim().slice(0, 60);
      if (clean) item.name = clean;
    }
    if (b.category != null) item.category = String(b.category || '').slice(0, 30);
    if (b.tags != null) item.tags = normalizeTags(b.tags);
    if (b.favorite != null) item.favorite = Boolean(b.favorite);
  });
}

function markUsed(id) {
  const data = migrate();
  return updateIn(data, id, (item) => {
    item.useCount = (Number(item.useCount) || 0) + 1;
    item.lastUsedAt = nowIso();
  });
}

/* ---------------------------- 分类（全局共享，无默认分类） ---------------------------- */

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

  // 被删掉的分类，其下长图归到「未分类」（清空 category）
  const alive = new Set(out.map((c) => c.id));
  const data = migrate();
  let changed = false;
  data.items.forEach((item) => {
    if (item && item.category && !alive.has(String(item.category))) {
      item.category = '';
      changed = true;
    }
  });
  if (changed) writeIndex(data);
  return out;
}

/* ---------------------------- 编辑锁 ---------------------------- */

function acquireLock(id, opts) {
  const body = opts || {};
  const token = String(body.token || '').trim();
  if (!token) throw new Error('缺少编辑令牌');
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw fail('not_found', '长图不存在');
  const cur = item.lock;
  if (lockAlive(cur) && cur.token !== token && !body.force) {
    return { ok: false, locked: true, by: cur.by || '同事', until: cur.until, revision: item.revision };
  }
  item.lock = { token, by: String(body.by || '本机用户').slice(0, 40), until: Date.now() + LOCK_MS, at: Date.now() };
  writeIndex(data);
  return { ok: true, lock: item.lock, revision: item.revision, name: item.name };
}

function heartbeat(id, token, by) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw fail('not_found', '长图不存在');
  const tk = String(token || '');
  if (!lockAlive(item.lock) || item.lock.token !== tk) {
    return { ok: false, lost: true, by: (item.lock && item.lock.by) || '', revision: item.revision };
  }
  item.lock.until = Date.now() + LOCK_MS;
  if (by) item.lock.by = String(by).slice(0, 40);
  writeIndex(data);
  return { ok: true, lock: item.lock };
}

function releaseLock(id, token) {
  const data = readIndex();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) return { ok: true };
  if (item.lock && item.lock.token === String(token || '')) {
    item.lock = null;
    writeIndex(data);
  }
  return { ok: true };
}

/* ---------------------------- 保存（增量合并） ---------------------------- */

// body: { token, revision, name, meta, order, floors, removed, thumb, force, by }
// floors 只传「变化过的楼层」，order 传完整楼层 id 顺序，removed 传被删掉的 id
// 不做编辑锁校验：多人可同时编辑，不同楼层由增量合并保留，同一楼层以最后保存为准
function save(id, input) {
  const body = input || {};
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw fail('not_found', '长图不存在');

  const baseRev = Number(body.revision);
  if (!body.force && isFinite(baseRev) && baseRev !== Number(item.revision)) {
    throw fail('conflict', '这篇长图已被更新过', {
      revision: item.revision,
      current: summary(item, true),
    });
  }

  const cur = item.doc || { meta: {}, floors: [] };
  const oldFloors = Array.isArray(cur.floors) ? cur.floors : [];
  const byId = new Map(oldFloors.map((f) => [f.id, f]));
  (Array.isArray(body.floors) ? body.floors : []).forEach((f) => {
    if (f && f.id) byId.set(f.id, f);
  });
  (Array.isArray(body.removed) ? body.removed : []).forEach((fid) => byId.delete(String(fid)));

  let nextFloors;
  if (Array.isArray(body.order)) {
    nextFloors = body.order.map((fid) => byId.get(String(fid))).filter(Boolean);
    // order 里没有但 patch 里新增的楼层（极少见）追加到末尾
    byId.forEach((f) => { if (nextFloors.indexOf(f) < 0) nextFloors.push(f); });
  } else if (Array.isArray(body.floors) && body.floors.length) {
    nextFloors = Array.from(byId.values());
  } else {
    nextFloors = oldFloors;
  }

  const nextMeta = body.meta && typeof body.meta === 'object'
    ? Object.assign({}, cur.meta || {}, body.meta)
    : Object.assign({}, cur.meta || {});
  nextMeta.updatedAt = nowIso();

  item.doc = { meta: nextMeta, floors: nextFloors };
  if (body.name) item.name = cleanName(body.name, item.name);
  item.revision = (Number(item.revision) || 0) + 1;
  item.updatedAt = nextMeta.updatedAt;
  item.updatedBy = String(body.by || item.updatedBy || '');
  if (body.thumb && saveThumb(item.id, body.thumb)) { item.thumb = thumbUrl(item.id, item.updatedAt); item.thumbVer = THUMB_VER; }
  writeIndex(data);
  return { ok: true, revision: item.revision, updatedAt: item.updatedAt, name: item.name, summary: summary(item, true) };
}

// Wind 刷新后的整份覆盖（服务端内部调用）
function saveWind(id, doc, token, by) {
  const data = migrate();
  const item = data.items.find((x) => x.id === String(id));
  if (!item) throw fail('not_found', '长图不存在');
  item.doc = normalizeDoc(doc);
  try { ingestImages(item.doc, item.doc.meta); } catch (e) { /* 图片入库失败不挡保存 */ }
  item.doc.meta.updatedAt = nowIso();
  item.revision = (Number(item.revision) || 0) + 1;
  item.updatedAt = item.doc.meta.updatedAt;
  item.updatedBy = String(by || item.updatedBy || '');
  writeIndex(data);
  return item;
}

/* ---------------------------- 历史版本 ---------------------------- */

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

function saveVersion(id, name, by) {
  const item = get(id);
  ensure();
  const list = readVersions(id);
  list.unshift({
    at: nowIso(),
    name: cleanName(name || item.name || '版本'),
    revision: Number(item.revision) || 0,
    by: String(by || ''),
    doc: JSON.parse(JSON.stringify(item.doc || { meta: {}, floors: [] })),
  });
  const trimmed = list.slice(0, MAX_VERSIONS);
  try { fs.writeFileSync(versionFile(id), JSON.stringify({ items: trimmed }), 'utf8'); } catch (e) {
    throw new Error('版本写入失败：' + (e.message || e));
  }
  return listVersions(id);
}

function listVersions(id) {
  return readVersions(id).map((v) => ({
    at: v.at,
    name: v.name,
    revision: v.revision,
    by: v.by,
    floors: ((v.doc && v.doc.floors) || []).length,
  }));
}

function getVersion(id, at) {
  const hit = readVersions(id).find((v) => v.at === String(at));
  if (!hit) throw new Error('这个版本已经不在了');
  return hit;
}

/* ---------------------------- 模板转文档 ---------------------------- */

function createFromDoc(input) {
  return create(input);
}

module.exports = {
  NS,
  DIR,
  DOCS,
  LEGACY,
  ensure,
  migrate,
  list,
  listTrash,
  trashCount,
  get,
  create,
  createFromDoc,
  rename,
  duplicate,
  remove,
  restore,
  purge,
  purgeAll,
  setMeta,
  markUsed,
  readCategories,
  saveCategories,
  ingestImages,
  ensureImages,
  normalizeTags,
  coverOf,
  firstImageOf,
  save,
  saveWind,
  acquireLock,
  heartbeat,
  releaseLock,
  saveVersion,
  listVersions,
  getVersion,
  saveThumb,
  saveCover,
  thumbPath,
  ensureThumb,
  syncThumbs,
  thumbUrl,
  summary,
  normalizeDoc,
  legacyDoc,
  MAX_VERSIONS,
};
