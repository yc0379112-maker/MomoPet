// 首购底稿归档库：按文段归档每份底稿，并按产品/时间归类；图片按 md5 去重单独存为「图片素材区」。
// 数据独立存放在 firstbuy/ 目录，不写进代码，也不写进 settings.json。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = require('./root').ROOT;
const store = require('./db/docstore');
const blobs = require('./db/blobs');
const FIRSTBUY_DIR = path.join(ROOT, 'firstbuy');
const INDEX_FILE = path.join(FIRSTBUY_DIR, 'index.json');
const DRAFTS_DIR = path.join(FIRSTBUY_DIR, 'drafts');
const IMAGES_DIR = path.join(FIRSTBUY_DIR, 'images');
const IMAGES_INDEX = path.join(IMAGES_DIR, 'index.json');
const IMAGE_PREFIX = 'firstbuy/images/';

const SECTION_DEFS = [
  { key: 'title', label: '标题', match: (t) => /^首购配置底稿/.test(t) },
  { key: 'intro', label: '认识你的基金', match: (t) => t === '认识你的基金' },
  { key: 'holders', label: '持有人表现', match: (t) => t === '持有人表现' },
  { key: 'years', label: '历年表现', match: (t) => t === '历年表现' },
  { key: 'action', label: '行动卡', match: (t) => t === '行动卡' },
  { key: 'holding', label: '持仓展位素材', match: (t) => t === '持仓展位素材' },
  { key: 'risk', label: '风险提示', match: (t) => t === '风险提示' },
];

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

function slug(input) {
  const s = String(input || '').trim();
  const id = s
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return id;
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function normalizeExt(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === 'jpeg') return 'jpg';
  if (e === 'svg+xml') return 'svg';
  return e || 'png';
}

/* ---------- docx → 有序 token 流（文本 + 图片按文档顺序） ---------- */
function tokenizeHtml(html) {
  const tokens = [];
  let s = String(html || '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(?:p|h[1-6]|li|div|tr|td)>/gi, '\n');
  const parts = s.split(/(<img\b[^>]*>)/i);
  parts.forEach((part) => {
    const m = /^<img\b[^>]*\bsrc="data:image\/([^;"]+);base64,([^"]*)"/i.exec(part);
    if (m) {
      const base64 = String(m[2] || '').trim();
      if (base64) tokens.push({ type: 'image', ext: normalizeExt(m[1]), base64 });
      return;
    }
    const text = decodeEntities(part.replace(/<[^>]+>/g, ''));
    text.split('\n').forEach((line) => {
      const t = line.replace(/\u00a0/g, ' ').trim();
      if (t) tokens.push({ type: 'text', text: t });
    });
  });
  return tokens;
}

/* ---------- 按文段锚点切分（样式 id 各文件不同，只能按文本） ---------- */
function splitSections(tokens) {
  const sections = [];
  const usedKeys = new Set();
  let cur = null;

  const start = (def, heading) => {
    cur = { key: def.key, label: def.label, heading: heading || '', blocks: [] };
    sections.push(cur);
    usedKeys.add(def.key);
  };

  tokens.forEach((tok) => {
    if (tok.type === 'text') {
      const t = tok.text.trim();
      if (!t) return;
      const def = SECTION_DEFS.find((d) => d.match(t));
      if (def && !usedKeys.has(def.key)) {
        start(def, t);
        return;
      }
      if (!cur) start({ key: 'title', label: '标题' }, '');
      cur.blocks.push({ type: 'text', text: t });
      return;
    }
    if (!cur) start({ key: 'title', label: '标题' }, '');
    cur.blocks.push({ type: 'image', ext: tok.ext, base64: tok.base64 });
  });

  return sections;
}

function extractProduct(title, filename) {
  const t = String(title || '').replace(/^首购配置底稿[-—–\s]*/, '').trim();
  if (t) return t;
  const f = String(filename || '').replace(/\.[a-z0-9]+$/i, '');
  const m = /^([^\d]+?)(?:首购)?底稿/.exec(f);
  return (m && m[1] ? m[1] : f).trim();
}

function extractDate(filename, title) {
  const src = String(filename || '') + ' ' + String(title || '');
  const m = /(?:^|[^\d])(\d{1,2})[.\-/](\d{1,2})(?:[^\d]|$)/.exec(src);
  if (!m) return { key: '', label: '' };
  const mm = String(Number(m[1]));
  const dd = String(Number(m[2]));
  return { key: mm + '-' + dd, label: mm + '.' + dd };
}

/* ---------- 图片素材区（按 md5 去重） ---------- */
function ensureImagesStore() {
  ensureDir(IMAGES_DIR);
  store.ensure(IMAGES_INDEX, { version: 1, images: [] });
}

function readImagesIndex() {
  ensureImagesStore();
  const idx = readJson(IMAGES_INDEX, { version: 1, images: [] });
  if (!Array.isArray(idx.images)) idx.images = [];
  return idx;
}

function writeImagesIndex(idx) {
  atomicWrite(IMAGES_INDEX, { version: 1, images: idx.images || [] });
}

function listImages() {
  return readImagesIndex()
    .images.map((x) => Object.assign({}, x))
    .sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')));
}

function getImage(md5) {
  const rec = readImagesIndex().images.find((x) => x.md5 === md5);
  if (!rec) return null;
  const file = path.join(IMAGES_DIR, rec.file);
  if (!fs.existsSync(file)) return null;
  return { record: rec, file };
}

/* ---------- 底稿索引 ---------- */
function ensureStore() {
  ensureDir(FIRSTBUY_DIR);
  ensureDir(DRAFTS_DIR);
  ensureImagesStore();
  store.ensure(INDEX_FILE, { version: 1, drafts: [] });
}

function readIndex() {
  ensureStore();
  const idx = readJson(INDEX_FILE, { version: 1, drafts: [] });
  if (!Array.isArray(idx.drafts)) idx.drafts = [];
  return idx;
}

function writeIndex(index) {
  atomicWrite(INDEX_FILE, { version: 1, drafts: index.drafts || [] });
}

function draftDir(id) {
  return DRAFTS_DIR;
}

function draftFile(id) {
  return path.join(DRAFTS_DIR, id + '.json');
}

function listDrafts() {
  return readIndex()
    .drafts.map((d) => Object.assign({}, d))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function getDraft(id) {
  const file = draftFile(id);
  if (!fs.existsSync(file)) return null;
  return readJson(file, null);
}

function indexEntry(draft) {
  return {
    id: draft.id,
    product: draft.product,
    productName: draft.productName,
    date: draft.date,
    dateLabel: draft.dateLabel,
    title: draft.title,
    filename: draft.filename,
    sections: (draft.sections || []).length,
    images: (draft.sections || []).reduce(
      (n, s) => n + (s.blocks || []).filter((b) => b.type === 'image').length,
      0
    ),
    importedAt: draft.importedAt,
    updatedAt: draft.updatedAt,
  };
}

function upsertIndex(draft) {
  const index = readIndex();
  const entry = indexEntry(draft);
  const pos = index.drafts.findIndex((d) => d.id === draft.id);
  if (pos >= 0) index.drafts[pos] = entry;
  else index.drafts.push(entry);
  writeIndex(index);
}

function deleteDraft(id) {
  const draft = getDraft(id);
  if (!draft) throw new Error('底稿不存在');
  const file = draftFile(id);
  store.remove(file);
  const index = readIndex();
  index.drafts = index.drafts.filter((d) => d.id !== id);
  writeIndex(index);
  // 清掉该底稿在各图片上的引用，若某图再无引用则一并删除
  const iidx = readImagesIndex();
  let changed = false;
  iidx.images = iidx.images.filter((img) => {
    const before = (img.usedBy || []).length;
    img.usedBy = (img.usedBy || []).filter((u) => u.draftId !== id);
    if (img.usedBy.length !== before) changed = true;
    if (img.usedBy.length === 0) {
      const f = path.join(IMAGES_DIR, img.file);
      if (fs.existsSync(f)) fs.unlinkSync(f);
      blobs.removeFile(IMAGE_PREFIX, img.file);
      return false;
    }
    return true;
  });
  if (changed) writeImagesIndex(iidx);
  return { ok: true };
}

function deleteImage(md5) {
  const iidx = readImagesIndex();
  const rec = iidx.images.find((x) => x.md5 === md5);
  if (!rec) throw new Error('图片不存在');
  const file = path.join(IMAGES_DIR, rec.file);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  blobs.removeFile(IMAGE_PREFIX, rec.file);
  iidx.images = iidx.images.filter((x) => x.md5 !== md5);
  writeImagesIndex(iidx);
  // 一并从所有引用该图的底稿中移除对应图片块
  const affected = [];
  readIndex().drafts.forEach((entry) => {
    const draft = getDraft(entry.id);
    if (!draft || !Array.isArray(draft.sections)) return;
    let hit = false;
    draft.sections.forEach((sec) => {
      const before = (sec.blocks || []).length;
      sec.blocks = (sec.blocks || []).filter((b) => !(b.type === 'image' && b.image === md5));
      if (sec.blocks.length !== before) hit = true;
    });
    if (hit) {
      draft.updatedAt = nowText();
      atomicWrite(draftFile(entry.id), draft);
      upsertIndex(draft);
      affected.push(entry.id);
    }
  });
  return { ok: true, affected };
}

/* ---------- 导入解析 ---------- */
async function parseDocxBuffer(buffer) {
  const mammoth = require('mammoth');
  const result = await mammoth.convertToHtml(
    { buffer },
    {
      convertImage: mammoth.images.imgElement((image) =>
        image.read('base64').then((data) => ({ src: 'data:' + image.contentType + ';base64,' + data }))
      ),
    }
  );
  const warnings = (result.messages || [])
    .filter((m) => m.type === 'warning' || m.type === 'error')
    .map((m) => String(m.message || ''))
    .filter(Boolean)
    .filter((m) => !/Unrecognised paragraph style/i.test(m));
  const tokens = tokenizeHtml(result.value);
  const sections = splitSections(tokens);
  const titleTok = sections.find((s) => s.key === 'title');
  const title = titleTok ? titleTok.heading : '';
  return { sections, title, warnings };
}

async function importDraft(input) {
  const dataBase64 = String((input && input.dataBase64) || '');
  const filename = String((input && input.filename) || '').replace(/^.*[\\/]/, '');
  if (!dataBase64) throw new Error('请上传 .docx 文件');
  const buffer = Buffer.from(dataBase64.replace(/^data:[^,]+,/, ''), 'base64');
  if (!buffer.length) throw new Error('文件内容为空');

  const { sections, title, warnings } = await parseDocxBuffer(buffer);
  if (!sections.length) warnings.push('未解析出任何文段，请确认底稿格式');

  const product = extractProduct(title, filename);
  const dateInfo = extractDate(filename, title);
  const productSlug = slug(product) || 'unknown';
  const id = productSlug + (dateInfo.key ? '-' + dateInfo.key : '-' + Date.now().toString(36));

  const draftRef = { draftId: id, product, date: dateInfo.label, filename };

  const iidx = readImagesIndex();
  // 重新导入时先清掉本底稿的旧引用
  iidx.images.forEach((img) => {
    img.usedBy = (img.usedBy || []).filter((u) => u.draftId !== id);
  });

  const storedSections = sections.map((sec) => {
    const blocks = [];
    let imgCount = 0;
    sec.blocks.forEach((b) => {
      if (b.type === 'text') {
        blocks.push({ type: 'text', text: b.text });
        return;
      }
      const data = Buffer.from(b.base64, 'base64');
      if (!data.length) return;
      const md5 = crypto.createHash('md5').update(data).digest('hex');
      let rec = iidx.images.find((x) => x.md5 === md5);
      if (!rec) {
        const file = md5 + '.' + b.ext;
        ensureDir(IMAGES_DIR);
        fs.writeFileSync(path.join(IMAGES_DIR, file), data);
        blobs.pushFile(IMAGES_DIR, IMAGE_PREFIX, file);
        rec = { md5, ext: b.ext, file, size: data.length, addedAt: nowText(), usedBy: [] };
        iidx.images.push(rec);
      }
      imgCount += 1;
      const ref = Object.assign({}, draftRef, { section: sec.label, index: imgCount });
      const dupKey = ref.draftId + '|' + ref.section + '|' + ref.index;
      if (!rec.usedBy.some((u) => u.draftId + '|' + u.section + '|' + u.index === dupKey)) {
        rec.usedBy.push(ref);
      }
      blocks.push({ type: 'image', image: md5, ext: rec.ext });
    });
    return { key: sec.key, label: sec.label, heading: sec.heading, blocks };
  });

  // 丢弃已无任何引用的图片
  iidx.images = iidx.images.filter((img) => (img.usedBy || []).length > 0);
  writeImagesIndex(iidx);

  const existing = getDraft(id);
  const draft = {
    id,
    product,
    productName: product,
    date: dateInfo.label,
    dateKey: dateInfo.key,
    title: title || '首购配置底稿-' + product,
    filename,
    importedAt: existing ? existing.importedAt : nowText(),
    updatedAt: nowText(),
    sections: storedSections,
    warnings,
  };

  atomicWrite(draftFile(id), draft);
  upsertIndex(draft);
  return { draft, images: listImages(), warnings };
}

async function syncImages() {
  return blobs.syncDir(IMAGES_DIR, IMAGE_PREFIX);
}

module.exports = {
  FIRSTBUY_DIR,
  DRAFTS_DIR,
  IMAGES_DIR,
  IMAGE_PREFIX,
  SECTION_DEFS,
  ensureStore,
  listDrafts,
  getDraft,
  deleteDraft,
  listImages,
  getImage,
  deleteImage,
  parseDocxBuffer,
  importDraft,
  slug,
  syncImages,
};
