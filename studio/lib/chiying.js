// 留存底稿归档库：按文段归档每份底稿，并按产品/时间归类；图片按 md5 去重单独存为「图片素材区」。
// 数据独立存放在 chiying/ 目录，与首购 (firstbuy/) 相互独立，不写进代码，也不写进 settings.json。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = require('./root').ROOT;
const store = require('./db/docstore');
const blobs = require('./db/blobs');
const CHIYING_DIR = path.join(ROOT, 'chiying');
const INDEX_FILE = path.join(CHIYING_DIR, 'index.json');
const DRAFTS_DIR = path.join(CHIYING_DIR, 'drafts');
const IMAGES_DIR = path.join(CHIYING_DIR, 'images');
const IMAGES_INDEX = path.join(IMAGES_DIR, 'index.json');
const IMAGE_PREFIX = 'chiying/images/';
// 留存底稿「底图」：由近况分析/后市展望/看好理由等文段自动选取后渲染成长图，按底稿存放
const BASEIMAGES_DIR = path.join(CHIYING_DIR, 'baseimages');
const BASEIMAGE_PREFIX = 'chiying/baseimages/';
// 底图不包含的固定版式区段（这些是对外发布时单独填写/展示的字段，如截图所示的主标题、简要说明、四角文案、行动卡、风险提示等）
// 注意：「底图」只是版式边界标记（key=bg、label=底图），不再按 key/label 排除；其下若确有内容会被选进底图，空段自然跳过
const BASEIMAGE_EXCLUDE_KEYS = ['title', 'mainTitle', 'summary', 'tags', 'action', 'risk'];
const BASEIMAGE_EXCLUDE_LABEL = /^(标题|主标题|简要说明|页面四角文案|左侧上方文案|左侧下方文案|右侧上方文案|右侧下方文案|行动卡|风险提示)$/;
// 底稿 id 允许中文等 Unicode 字母/数字/下划线/短横线（既有产品 slug 可能是中文，如「科创-12-11」），但禁止点号与路径分隔符
const SAFE_ID_RE = /^[\p{L}\p{N}_-]{1,80}$/u;

// 锚点按留存底稿正文的固定版式（可来自导出 docx，也可来自手写底稿）。
// 真实版式：标题 / 主标题 / 简要说明 / 四角文案(左侧上、左下、右上、右下) / 底图 /
//          楼层一~三（楼层标题以「主标题：」引出） / 行动卡 / 风险提示。
const SECTION_DEFS = [
  { key: 'title', label: '标题', match: (t) => /^留存配置底稿/.test(t) },
  { key: 'mainTitle', label: '主标题', match: (t) => /^主标题(?:\s*[（(][^（）()]{0,24}[）)])?\s*(?:[：:].*)?$/.test(t) },
  {
    key: 'summary',
    label: '简要说明',
    match: (t) => /^简要说明(?:\s*[（(][^（）()]{0,30}[）)])?\s*(?:[：:].*)?$/.test(t),
  },
  {
    key: 'tags',
    label: '页面四角文案',
    match: (t) =>
      /^(?:页面四角文案|(?:左侧|右侧)(?:上方|下方)文案)(?:\s*[（(][^（）()]{0,24}[）)])?\s*(?:[：:].*)?$/.test(t),
  },
  { key: 'bg', label: '底图', match: (t) => /^底图(?:\s*[（(][^（）()]{0,24}[）)])?\s*[：:]?$/.test(t) },
  { key: 'floor1', label: '近况分析', match: (t) => isFloorLine(t, /^近况分析/) },
  { key: 'floor2', label: '后市展望', match: (t) => isFloorLine(t, /^后市展望/) },
  { key: 'floor3', label: '看好理由', match: (t) => isFloorLine(t, /^看好.{0,30}理由/) },
  {
    key: 'action',
    label: '行动卡',
    match: (t) => /^(?:行动卡(?:\s*[（(][^（）()]{0,24}[）)])?|您可以怎么做[？?]?)\s*(?:[：:]\s*.*)?$/.test(t),
  },
  { key: 'risk', label: '风险提示', match: (t) => /^风险提示(?:\s*[（(][^（）()]{0,24}[）)])?\s*[：:]?$/.test(t) },
];

// 结构标记行：只用于分隔楼层，不进入正文
const MARKER_LINES = [/^楼层\s*[一二三四五六1-6]\s*$/];
// 固定版式区段的值（主标题/简要说明/四角文案/行动卡/风险提示）里出现问句也不能被当作新标题切开
const VALUE_FIXED_KEYS = ['mainTitle', 'summary', 'tags', 'action', 'risk'];
// 普通段落里的「短问句」标题：长度不超过 30 字、以问号结尾、句中不含句号/感叹号/分号
const QUESTION_HEADING_MAX = 30;

function isFloorLine(t, re) {
  const s = String(t == null ? '' : t).trim();
  return s.length > 0 && s.length <= 60 && !/[。；;]$/.test(s) && re.test(s);
}

function isQuestionHeading(t) {
  const s = String(t == null ? '' : t).trim();
  if (!s || s.length < 2 || s.length > QUESTION_HEADING_MAX) return false;
  if (!/[？?]$/.test(s)) return false;
  if (/[。！!；;]/.test(s)) return false;
  if (/^[？?]/.test(s)) return false;
  return true;
}

// 宽松识别固定版式锚点：允许「（限56字）」等括号后缀、冒号及同行值
function parseAnchor(t) {
  const s = String(t == null ? '' : t).trim();
  if (!s) return null;
  const def = SECTION_DEFS.find((d) => d.match(s));
  if (!def) return null;
  let heading = s;
  let value = '';
  const isFloor = def.key === 'floor1' || def.key === 'floor2' || def.key === 'floor3';
  if (!isFloor && def.key !== 'title' && def.key !== 'bg' && def.key !== 'risk') {
    const m = /^(.*?)[：:]\s*(.*)$/.exec(s);
    if (m) {
      heading = m[1].trim();
      value = m[2].trim();
    }
  } else if (def.key === 'bg' || def.key === 'risk') {
    heading = s.replace(/[：:]$/, '').trim();
  }
  return { def, heading, value };
}

function contentLabel(t) {
  const raw = String(t == null ? '' : t).trim();
  const base = raw.replace(/[？?]+\s*$/g, '').trim() || raw;
  return Array.from(base).slice(0, 20).join('');
}

// 楼层/主标题行常带「主标题：」前缀，展示时去掉
function cleanHeading(t) {
  return String(t == null ? '' : t)
    .replace(/^(?:主标题|副标题)[：:]\s*/, '')
    .trim();
}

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

/* ---------- 底图（留存流程第一步：自动选取文段 → 渲染长图 → 存回底稿） ---------- */

// 自动选取要渲染进「底图」的文段：排除主标题、简要说明、页面四角文案、行动卡、风险提示、底图占位等固定区段
function selectBaseImageSections(draft) {
  const out = [];
  const secs = draft && Array.isArray(draft.sections) ? draft.sections : [];
  secs.forEach((sec) => {
    if (!sec || typeof sec !== 'object') return;
    const key = String(sec.key || '');
    const label = String(sec.label || '').trim();
    if (BASEIMAGE_EXCLUDE_KEYS.indexOf(key) >= 0) return;
    if (label && BASEIMAGE_EXCLUDE_LABEL.test(label)) return;
    const blocks = Array.isArray(sec.blocks) ? sec.blocks : [];
    const hasContent = blocks.some((b) => b && ((b.type === 'text' && String(b.text || '').trim()) || (b.type === 'image' && b.image)));
    if (!hasContent) return;
    out.push({ key, label, heading: String(sec.heading || label || '') });
  });
  return out;
}

function baseImageFile(id) {
  return path.join(BASEIMAGES_DIR, id + '.png');
}

function baseImageView(draft) {
  const bi = draft && draft.baseImage;
  if (!bi || !bi.file) return null;
  return {
    name: '底图',
    url: '/api/chiying/' + encodeURIComponent(draft.id) + '/baseimage',
    file: bi.file,
    width: Number(bi.width) || 0,
    height: Number(bi.height) || 0,
    outW: Number(bi.outW) || 0,
    size: Number(bi.size) || 0,
    updatedAt: bi.updatedAt || '',
    sections: Array.isArray(bi.sections) ? bi.sections : [],
  };
}

// 保存前端渲染好的 PNG 底图，并写入底稿 JSON（字段名 baseImage，界面名「底图」）
function saveBaseImage(id, input) {
  const sid = String(id || '');
  if (!SAFE_ID_RE.test(sid)) throw new Error('底稿编号无效');
  const b = input || {};
  let raw = String(b.dataBase64 || '').trim();
  const m = /^data:image\/png;base64,([\s\S]+)$/i.exec(raw);
  if (m) raw = m[1];
  raw = raw.replace(/\s+/g, '');
  if (!raw || !/^[A-Za-z0-9+/]+=*$/.test(raw)) throw new Error('底图必须是 PNG 图片数据');
  if (raw.length > 28 * 1024 * 1024) throw new Error('底图文件过大（超过约 21MB）');
  const data = Buffer.from(raw, 'base64');
  if (data.length < 200) throw new Error('底图内容为空');
  if (!(data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4E && data[3] === 0x47)) throw new Error('底图不是有效的 PNG 图片');
  const draft = getDraft(sid);
  if (!draft) throw new Error('底稿不存在');
  ensureDir(BASEIMAGES_DIR);
  const name = sid + '.png';
  const file = path.join(BASEIMAGES_DIR, name);
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) { /* ignore */ }
  fs.writeFileSync(file, data);
  try { blobs.pushFile(BASEIMAGES_DIR, BASEIMAGE_PREFIX, name); } catch (e) { /* 云端同步失败不影响本地保存 */ }
  const sections = selectBaseImageSections(draft).map((s) => ({ key: s.key, label: s.label, heading: s.heading }));
  const pngW = data.length >= 24 ? data.readUInt32BE(16) : 0;
  const pngH = data.length >= 24 ? data.readUInt32BE(20) : 0;
  const now = nowText();
  draft.baseImage = {
    name: '底图',
    file: name,
    width: pngW || Math.round(Number(b.width) || 0),
    height: pngH || Math.round(Number(b.height) || 0),
    outW: 702,
    size: data.length,
    updatedAt: now,
    sections,
  };
  draft.updatedAt = now;
  atomicWrite(draftFile(sid), draft);
  upsertIndex(draft);
  return { draft, baseImage: baseImageView(draft) };
}

function getBaseImage(id) {
  const sid = String(id || '');
  if (!SAFE_ID_RE.test(sid)) throw new Error('底稿编号无效');
  const draft = getDraft(sid);
  if (!draft) throw new Error('底稿不存在');
  const bi = draft.baseImage;
  if (!bi || !bi.file) return null;
  const file = path.join(BASEIMAGES_DIR, path.basename(String(bi.file)));
  if (!fs.existsSync(file)) return null;
  return { record: bi, file, draft };
}


/* ---------- 产品矢量图素材（每个产品可更换；科创默认使用内置矢量图） ---------- */
const VECTORS_DIR = path.join(CHIYING_DIR, 'vectors');
const VECTORS_INDEX = path.join(VECTORS_DIR, 'index.json');
const DEFAULT_VECTOR_PRODUCT_ID = '023901';
const DEFAULT_VECTOR_KEY = 'p_' + DEFAULT_VECTOR_PRODUCT_ID;
const DEFAULT_VECTOR_SRC = path.join(__dirname, '..', 'assets', 'chiying-vectors', 'kechuang.png');

function vectorContentType(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === 'svg') return 'image/svg+xml';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'webp') return 'image/webp';
  return 'image/png';
}

function vectorFileName(key, ext) {
  return String(key) + '.' + String(ext || 'png').toLowerCase();
}

function readVectorIndex() {
  const idx = readJson(VECTORS_INDEX, { vectors: {} });
  if (!idx || typeof idx !== 'object') return { vectors: {} };
  if (!idx.vectors || typeof idx.vectors !== 'object' || Array.isArray(idx.vectors)) idx.vectors = {};
  return idx;
}

function writeVectorIndex(idx) {
  ensureDir(VECTORS_DIR);
  atomicWrite(VECTORS_INDEX, { vectors: (idx && idx.vectors) || {} });
}

function vectorView(meta) {
  if (!meta || !meta.file) return null;
  return {
    key: meta.key,
    productId: meta.productId || '',
    productName: meta.productName || '',
    fileName: meta.file,
    ext: meta.ext || '',
    size: Number(meta.size) || 0,
    updatedAt: meta.updatedAt || '',
    builtin: !!meta.builtin,
    url: '/api/chiying/vector/' + encodeURIComponent(meta.key) + '/image?v=' + encodeURIComponent(String(meta.updatedAt || meta.file || '')),
  };
}

function ensureDefaultVector() {
  ensureDir(VECTORS_DIR);
  const idx = readVectorIndex();
  const meta = idx.vectors[DEFAULT_VECTOR_KEY];
  const filePath = meta && meta.file ? path.join(VECTORS_DIR, path.basename(String(meta.file))) : '';
  if (meta && filePath && fs.existsSync(filePath)) return idx;
  try {
    const data = fs.readFileSync(DEFAULT_VECTOR_SRC);
    if (!data || data.length < 50) return idx;
    const fileName = vectorFileName(DEFAULT_VECTOR_KEY, 'png');
    fs.writeFileSync(path.join(VECTORS_DIR, fileName), data);
    idx.vectors[DEFAULT_VECTOR_KEY] = {
      key: DEFAULT_VECTOR_KEY,
      productId: DEFAULT_VECTOR_PRODUCT_ID,
      productName: '博道上证科创板综合指数增强',
      file: fileName,
      ext: 'png',
      size: data.length,
      updatedAt: nowText(),
      builtin: true,
    };
    writeVectorIndex(idx);
  } catch (e) { /* 内置矢量图缺失不阻断底稿 */ }
  return idx;
}

// 决议产品或底稿对应的矢量图 key：优先生成产品库匹配 id（如 科创→p_023901），否则按产品名哈希（d_xxxx）
function resolveVectorProduct(input) {
  const o = input || {};
  const draft = o.draft || null;
  if (draft) {
    try {
      const products = require('./autoop/products');
      const m = products.matchDraft(draft);
      let pid = m && m.recommendedId ? String(m.recommendedId) : '';
      if (!pid && m && Array.isArray(m.candidates) && m.candidates.length === 1) pid = String(m.candidates[0].id || '');
      if (pid) {
        const p = products.getProduct ? products.getProduct(pid) : null;
        return {
          key: 'p_' + pid.replace(/[^A-Za-z0-9_-]/g, ''),
          productId: pid,
          productName: String((p && (p.name || p.platformName)) || draft.productName || draft.product || pid),
        };
      }
    } catch (e) { /* 产品库不可用时走名称兜底 */ }
    const raw = String(draft.product || draft.productName || draft.title || draft.id || '').trim();
    if (raw && raw.indexOf('科创') >= 0) {
      return { key: DEFAULT_VECTOR_KEY, productId: DEFAULT_VECTOR_PRODUCT_ID, productName: '博道上证科创板综合指数增强' };
    }
    const base = String(draft.product || draft.productName || draft.id || 'unknown').trim();
    return { key: 'd_' + crypto.createHash('md5').update(base).digest('hex').slice(0, 12), productId: '', productName: base };
  }
  const pidIn = String(o.productId || '').trim();
  if (pidIn) {
    try {
      const products = require('./autoop/products');
      const p = products.getProduct ? products.getProduct(pidIn) : null;
      return {
        key: 'p_' + pidIn.replace(/[^A-Za-z0-9_-]/g, ''),
        productId: pidIn,
        productName: String((p && (p.name || p.platformName)) || pidIn),
      };
    } catch (e) {
      return { key: 'p_' + pidIn.replace(/[^A-Za-z0-9_-]/g, ''), productId: pidIn, productName: pidIn };
    }
  }
  return { key: '', productId: '', productName: '' };
}

function getDraftVectorInfo(draft, productIdIn) {
  let prod = resolveVectorProduct({ draft: draft || null });
  if ((!prod || !prod.key || String(prod.key).indexOf('d_') === 0) && productIdIn) {
    const byId = resolveVectorProduct({ productId: productIdIn });
    if (byId && byId.key) prod = byId;
  }
  if (!prod || !prod.key) return { key: '', productId: '', productName: '', vector: null };
  const idx = ensureDefaultVector();
  const meta = idx.vectors[prod.key];
  return {
    key: prod.key,
    productId: prod.productId || (meta && meta.productId) || '',
    productName: prod.productName || (meta && meta.productName) || '',
    vector: meta ? vectorView(meta) : null,
  };
}

function getVectorFile(key) {
  const k = String(key || '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(k)) throw new Error('矢量图编号无效');
  const idx = ensureDefaultVector();
  const meta = idx.vectors[k];
  if (!meta || !meta.file) return null;
  const file = path.join(VECTORS_DIR, path.basename(String(meta.file)));
  if (!fs.existsSync(file)) return null;
  return { meta, file, contentType: vectorContentType(meta.ext) };
}

function saveVector(input) {
  const b = input || {};
  let prod;
  if (b.draftId) {
    const draft = getDraft(String(b.draftId));
    if (!draft) throw new Error('底稿不存在');
    prod = resolveVectorProduct({ draft });
  } else if (b.productId) {
    prod = resolveVectorProduct({ productId: b.productId });
  } else throw new Error('缺少底稿或产品参数');
  if (!prod || !prod.key) throw new Error('无法确定产品，不能保存矢量图');
  const rawIn = String(b.dataBase64 || '').trim();
  const mimeM = /^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/i.exec(rawIn);
  let raw = mimeM ? mimeM[2] : rawIn;
  raw = raw.replace(/\s+/g, '');
  if (!raw || !/^[A-Za-z0-9+/]+=*$/.test(raw)) throw new Error('请上传有效的矢量图/图片文件');
  const data = Buffer.from(raw, 'base64');
  if (data.length < 30) throw new Error('仅支持 PNG / JPG / WEBP / SVG 图片');
  if (data.length > 8 * 1024 * 1024) throw new Error('矢量图文件过大（超过 8MB）');
  let detected = '';
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) detected = 'png';
  else if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) detected = 'jpg';
  else if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') detected = 'webp';
  else {
    const head = data.slice(0, 4096).toString('utf8').trim();
    if (/^<\?xml[\s\S]*<svg\b/i.test(head) || /^<svg\b/i.test(head)) detected = 'svg';
  }
  if (!detected) throw new Error('仅支持 PNG / JPG / WEBP / SVG 图片');
  ensureDir(VECTORS_DIR);
  const idx = ensureDefaultVector();
  const oldMeta = idx.vectors[prod.key];
  const fileName = vectorFileName(prod.key, detected);
  fs.writeFileSync(path.join(VECTORS_DIR, fileName), data);
  if (oldMeta && oldMeta.file && oldMeta.file !== fileName) {
    try {
      const oldPath = path.join(VECTORS_DIR, path.basename(String(oldMeta.file)));
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch (e) { /* ignore */ }
  }
  const meta = {
    key: prod.key,
    productId: prod.productId || (oldMeta && oldMeta.productId) || '',
    productName: prod.productName || (oldMeta && oldMeta.productName) || '',
    file: fileName,
    ext: detected,
    size: data.length,
    updatedAt: nowText(),
    builtin: false,
  };
  idx.vectors[prod.key] = meta;
  writeVectorIndex(idx);
  return { vector: vectorView(meta), productKey: prod.key, productId: meta.productId, productName: meta.productName };
}

function resetVector(input) {
  const b = input || {};
  let prod;
  if (b.draftId) {
    const draft = getDraft(String(b.draftId));
    if (!draft) throw new Error('底稿不存在');
    prod = resolveVectorProduct({ draft });
  } else if (b.productId) {
    prod = resolveVectorProduct({ productId: b.productId });
  } else throw new Error('缺少底稿或产品参数');
  const idx = ensureDefaultVector();
  const oldMeta = idx.vectors[prod.key];
  if (oldMeta) {
    try {
      const oldPath = path.join(VECTORS_DIR, path.basename(String(oldMeta.file)));
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch (e) { /* ignore */ }
    delete idx.vectors[prod.key];
    writeVectorIndex(idx);
  }
  const next = ensureDefaultVector();
  const meta = next.vectors[prod.key];
  return { vector: meta ? vectorView(meta) : null, productKey: prod.key, productId: prod.productId || '', productName: prod.productName || '' };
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

/* ---------- docx 字符级格式（加粗 / 字体颜色等）：解析并绑定到正文 token，供底稿详情和底图还原 ---------- */
function normalizeRichColor(val) {
  const s = String(val == null ? '' : val).trim().replace(/^#/, '');
  if (/^[0-9A-Fa-f]{6}$/.test(s)) return '#' + s.toUpperCase();
  if (/^[0-9A-Fa-f]{3}$/.test(s)) return '#' + s.split('').map((c) => c + c).join('').toUpperCase();
  return '';
}

function parseThemeColors(xml) {
  const out = {};
  if (!xml) return out;
  const schemeM = /<a:clrScheme\b[^>]*>([\s\S]*?)<\/a:clrScheme>/.exec(xml);
  if (!schemeM) return out;
  const re = /<a:(dk1|lt1|dk2|lt2|accent[1-6]|hlink|folHlink)>([\s\S]*?)<\/a:\1>/g;
  let m;
  while ((m = re.exec(schemeM[1])) !== null) {
    const body = m[2];
    const srgb = /<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/.exec(body);
    const sys = /<a:sysClr\b[^>]*lastClr="([0-9A-Fa-f]{6})"/.exec(body);
    const hex = srgb ? srgb[1] : (sys ? sys[1] : '');
    if (hex) out[m[1]] = normalizeRichColor(hex);
  }
  return out;
}

function richToggle(el) {
  if (!el) return null;
  const val = el.attributes ? String(el.attributes['w:val'] == null ? '' : el.attributes['w:val']).trim().toLowerCase() : '';
  if (val === '0' || val === 'false' || val === 'off' || val === 'none') return false;
  return true;
}

function richColorFromEl(el, theme) {
  if (!el || !el.attributes) return null;
  const val = String(el.attributes['w:val'] == null ? '' : el.attributes['w:val']).trim();
  if (val && val.toLowerCase() !== 'auto') {
    const hex = normalizeRichColor(val);
    if (hex) return hex;
  }
  const tc = String(el.attributes['w:themeColor'] == null ? '' : el.attributes['w:themeColor']).trim();
  if (tc) {
    const map = { text1: 'dk1', background1: 'lt1', text2: 'dk2', background2: 'lt2', dk1: 'dk1', lt1: 'lt1', dk2: 'dk2', lt2: 'lt2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hyperlink: 'hlink', followedHyperlink: 'folHlink' };
    const key = map[tc] || tc;
    if (theme && theme[key]) return theme[key];
  }
  return null;
}

function richRunPropsFromEl(rPr, theme) {
  const out = { bold: null, color: null, italic: null, underline: null, strike: null };
  if (!rPr || rPr.type !== 'element') return out;
  const b = rPr.first ? rPr.first('w:b') : null;
  if (b) out.bold = richToggle(b);
  else {
    const bcs = rPr.first ? rPr.first('w:bCs') : null;
    if (bcs) out.bold = richToggle(bcs);
  }
  const i = rPr.first ? rPr.first('w:i') : null;
  if (i) out.italic = richToggle(i);
  else {
    const ics = rPr.first ? rPr.first('w:iCs') : null;
    if (ics) out.italic = richToggle(ics);
  }
  const u = rPr.first ? rPr.first('w:u') : null;
  if (u) {
    const uv = String((u.attributes && u.attributes['w:val']) || '').toLowerCase();
    out.underline = !(uv === 'none' || uv === '0' || uv === 'false');
  }
  const s = rPr.first ? (rPr.first('w:strike') || rPr.first('w:dstrike')) : null;
  if (s) out.strike = richToggle(s);
  const c = rPr.first ? rPr.first('w:color') : null;
  if (c) out.color = richColorFromEl(c, theme);
  return out;
}

function mergeRichProps(list) {
  const out = { bold: null, color: null, italic: null, underline: null, strike: null };
  for (const p of list) {
    if (!p) continue;
    for (const k of Object.keys(out)) {
      if (p[k] !== null && p[k] !== undefined) out[k] = p[k];
    }
  }
  return out;
}

function buildDocxStyles(stylesRoot, theme) {
  const styles = new Map();
  let defaultParaId = '';
  let defaultCharId = '';
  let docDefaults = { bold: null, color: null, italic: null, underline: null, strike: null };
  if (!stylesRoot) return { styles, defaultParaId, defaultCharId, docDefaults };
  let ddEl = stylesRoot.first ? stylesRoot.first('w:docDefaults') : null;
  let rprDef = ddEl && ddEl.first ? ddEl.first('w:rPrDefault') : null;
  let rpr = rprDef && rprDef.first ? rprDef.first('w:rPr') : null;
  docDefaults = mergeRichProps([richRunPropsFromEl(rpr, theme)]);
  const list = (stylesRoot.children || []).filter((c) => c && c.name === 'w:style');
  for (const st of list) {
    const attrs = st.attributes || {};
    const type = String(attrs['w:type'] || '');
    const id = String(attrs['w:styleId'] || '');
    if (!id) continue;
    if (type === 'paragraph' && (String(attrs['w:default']) === '1' || String(attrs['w:default']) === 'true')) defaultParaId = id;
    if (type === 'character' && (String(attrs['w:default']) === '1' || String(attrs['w:default']) === 'true')) defaultCharId = id;
    const basedOnEl = st.first ? st.first('w:basedOn') : null;
    const basedOn = basedOnEl && basedOnEl.attributes ? String(basedOnEl.attributes['w:val'] || '') : '';
    const rPrEl = st.first ? st.first('w:rPr') : null;
    const props = richRunPropsFromEl(rPrEl, theme);
    styles.set(type + ':' + id, { type, id, basedOn, props });
  }
  return { styles, defaultParaId, defaultCharId, docDefaults };
}

function richStyleChain(styles, type, id) {
  const out = [];
  let curId = id;
  let n = 0;
  while (curId && n++ < 12) {
    const st = styles.get(type + ':' + curId);
    if (!st) break;
    out.unshift(st);
    if (st.basedOn === curId) break;
    curId = st.basedOn;
  }
  return out;
}

function extractDocxRichPieces(docRoot, styleCtx, theme) {
  const pieces = [];
  function effectiveProps(pStyleId, rStyleId, directRPr) {
    const plist = [styleCtx.docDefaults];
    for (const st of richStyleChain(styleCtx.styles, 'paragraph', pStyleId || styleCtx.defaultParaId)) plist.push(st.props);
    for (const st of richStyleChain(styleCtx.styles, 'character', rStyleId || styleCtx.defaultCharId)) plist.push(st.props);
    plist.push(richRunPropsFromEl(directRPr, theme));
    return mergeRichProps(plist);
  }
  function readRunText(run) {
    let text = '';
    for (const ch of run.children || []) {
      if (!ch || ch.type !== 'element') continue;
      if (ch.name === 'w:t') {
        for (const t of ch.children || []) if (t && t.type === 'text') text += t.value;
      } else if (ch.name === 'w:tab') {
        text += '\t';
      } else if (ch.name === 'w:br' || ch.name === 'w:cr') {
        text += '\n';
      }
    }
    return text;
  }
  function walk(node, pStyleId) {
    if (!node || node.type !== 'element') return;
    let nextStyle = pStyleId;
    if (node.name === 'w:p') {
      const pPr = node.first ? node.first('w:pPr') : null;
      const pStyleEl = pPr ? pPr.first('w:pStyle') : null;
      nextStyle = pStyleEl && pStyleEl.attributes ? String(pStyleEl.attributes['w:val'] || '') : '';
    }
    if (node.name === 'w:r') {
      const rPrEl = node.first ? node.first('w:rPr') : null;
      const rStyleEl = rPrEl ? rPrEl.first('w:rStyle') : null;
      const rStyleId = rStyleEl && rStyleEl.attributes ? String(rStyleEl.attributes['w:val'] || '') : '';
      const text = readRunText(node);
      if (text) {
        const fmt = effectiveProps(nextStyle, rStyleId, rPrEl);
        pieces.push({ text, bold: !!fmt.bold, color: fmt.color || '', italic: !!fmt.italic, underline: !!fmt.underline, strike: !!fmt.strike });
      }
      return;
    }
    for (const ch of node.children || []) walk(ch, nextStyle);
  }
  if (docRoot) walk(docRoot, '');
  return pieces;
}

async function extractDocxRichFormatting(buffer) {
  try {
    const JSZip = require('jszip');
    const officeXml = require('mammoth/lib/docx/office-xml-reader');
    const zip = await JSZip.loadAsync(buffer);
    const docFile = zip.file('word/document.xml');
    if (!docFile) return null;
    const docXml = await docFile.async('string');
    const stylesFile = zip.file('word/styles.xml');
    const themeFile = zip.file('word/theme/theme1.xml');
    const stylesXml = stylesFile ? await stylesFile.async('string') : '';
    const themeXml = themeFile ? await themeFile.async('string') : '';
    const docRoot = await officeXml.read(docXml.replace(/^\uFEFF/, ''));
    const stylesRoot = stylesXml ? await officeXml.read(stylesXml.replace(/^\uFEFF/, '')) : null;
    const theme = parseThemeColors(themeXml);
    const styleCtx = buildDocxStyles(stylesRoot, theme);
    return { pieces: extractDocxRichPieces(docRoot, styleCtx, theme) };
  } catch (e) {
    return null; // 格式解析失败时保持原有纯文本解析
  }
}

function attachRichRuns(tokens, rich) {
  if (!rich || !Array.isArray(rich.pieces) || !rich.pieces.length) return tokens;
  const rawChars = [];
  const rawFmts = [];
  for (const p of rich.pieces) {
    if (!p || typeof p.text !== 'string' || !p.text) continue;
    const fmt = { bold: !!p.bold, color: p.color || '', italic: !!p.italic, underline: !!p.underline, strike: !!p.strike };
    for (const ch of Array.from(p.text)) {
      if (/\s/.test(ch)) continue;
      rawChars.push(ch);
      rawFmts.push(fmt);
    }
  }
  const textTokens = tokens.filter((t) => t && t.type === 'text');
  let tokChars = '';
  for (const t of textTokens) for (const ch of Array.from(String(t.text || ''))) if (!/\s/.test(ch)) tokChars += ch;
  if (tokChars !== rawChars.join('')) return tokens; // 文本序列对不上（如文本框等）时不做错误绑定
  const emptyFmt = { bold: false, color: '', italic: false, underline: false, strike: false };
  const normFmt = (f) => f || emptyFmt;
  const keyOf = (f) => (f.bold ? 1 : 0) + '|' + (f.color || '') + '|' + (f.italic ? 1 : 0) + '|' + (f.underline ? 1 : 0) + '|' + (f.strike ? 1 : 0);
  let cursor = 0;
  for (const tok of textTokens) {
    const text = String(tok.text || '');
    const runs = [];
    let pendingWs = '';
    for (const ch of Array.from(text)) {
      if (/\s/.test(ch)) {
        if (runs.length) runs[runs.length - 1].text += ch;
        else pendingWs += ch;
        continue;
      }
      const fmt = normFmt(rawFmts[cursor]);
      cursor += 1;
      if (pendingWs) {
        runs.push({ _fmt: fmt, text: pendingWs + ch });
        pendingWs = '';
        continue;
      }
      const last = runs.length ? runs[runs.length - 1] : null;
      if (last && keyOf(last._fmt) === keyOf(fmt)) last.text += ch;
      else runs.push({ _fmt: fmt, text: ch });
    }
    const hasFmt = runs.some((r) => r._fmt && (r._fmt.bold || r._fmt.color || r._fmt.italic || r._fmt.underline || r._fmt.strike));
    if (hasFmt) {
      tok.runs = runs.map((r) => {
        const out = { text: r.text };
        const f = r._fmt || emptyFmt;
        if (f.bold) out.bold = true;
        if (f.color) out.color = f.color;
        if (f.italic) out.italic = true;
        if (f.underline) out.underline = true;
        if (f.strike) out.strike = true;
        return out;
      });
    }
  }
  return tokens;
}

/* ---------- docx → 有序 token 流（文本 + 图片按文档顺序） ---------- */
function tokenizeHtml(html, rich) {
  const tokens = [];
  let s = String(html || '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  // 用不可见标记保留 h1-h6 标题级别（mammoth 输出 <h1>..<h6>），普通段落级别为 0
  s = s.replace(/<h([1-6])\b[^>]*>/gi, (m, lv) => '\n\u0001H' + lv + '\u0001');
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
      let level = 0;
      let t = line;
      if (t.indexOf('\u0001H') >= 0) {
        t = t.replace(/\u0001H([1-6])\u0001/g, (mm, lv) => {
          if (!level) level = Number(lv) || 0;
          return '';
        });
      }
      t = t.replace(/\u00a0/g, ' ').trim();
      if (t) tokens.push({ type: 'text', text: t, level });
    });
  });
  return attachRichRuns(tokens, rich);
}

/* ---------- 按文段锚点切分（样式 id 各文件不同，只能按文本） ---------- */
function splitSections(tokens) {
  const sections = [];
  const usedKeys = new Set();
  let cur = null;
  let marker = '';
  let seq = 0;

  const start = (key, label, heading) => {
    cur = { key, label, heading: heading || '', blocks: [] };
    sections.push(cur);
    usedKeys.add(key);
    return cur;
  };
  const nextContentKey = () => {
    let k;
    do {
      seq += 1;
      k = 'sec' + seq;
    } while (usedKeys.has(k));
    return k;
  };
  const openContent = (label, heading) => start(nextContentKey(), label, heading);
  // 出现在任何已识别段之前（或紧随「标题」之后）的正文，统一落进通用 intro 段，避免随「标题」位一起被滤掉而丢内容
  const openIntro = () => {
    const existed = sections.find((s) => s.key === 'intro');
    if (existed) {
      cur = existed;
      return cur;
    }
    return start('intro', '导语', '');
  };
  const target = () => {
    if (!cur || cur.key === 'title') return openIntro();
    return cur;
  };
  const addBlock = (tok) => {
    const sec = target();
    if (tok.type === 'image') {
      sec.blocks.push({ type: 'image', ext: tok.ext, base64: tok.base64 });
      return;
    }
    const text = String(tok.text == null ? '' : tok.text).trim();
    if (!text) return;
    const block = { type: 'text', text };
    if (Array.isArray(tok.runs) && tok.runs.length) block.runs = tok.runs;
    sec.blocks.push(block);
  };

  tokens.forEach((tok) => {
    if (tok.type === 'image') {
      addBlock(tok);
      return;
    }
    const t = String(tok.text == null ? '' : tok.text).trim();
    if (!t) return;
    const level = Number(tok.level) || 0;

    if (!level && MARKER_LINES.some((re) => re.test(t))) {
      marker = t;
      return;
    }

    // 1) 固定版式锚点（宽松匹配，兼容 h1-h6 标题与普通段落）
    const hit = parseAnchor(t);
    if (hit) {
      if (!usedKeys.has(hit.def.key)) {
        const def = hit.def;
        const isFloor = def.key === 'floor1' || def.key === 'floor2' || def.key === 'floor3';
        const label = isFloor && marker ? marker : def.label;
        start(def.key, label, cleanHeading(hit.heading || t));
        if (hit.value) cur.blocks.push({ type: 'text', text: hit.value });
        marker = '';
        return;
      }
      // 已出现过的固定标签（如后续四角文案的「左侧下方文案」等）：作为当前区段内容保留，不新开段、不丢失
      addBlock(tok);
      return;
    }

    // 2) h1-h6 标题（非固定用途）：各开一个内容段
    if (level > 0) {
      openContent(contentLabel(t), t);
      marker = '';
      return;
    }

    const inFixedValue = !!(cur && VALUE_FIXED_KEYS.indexOf(cur.key) >= 0);
    // 旧版「近况分析」单独成行、问句标题紧随其后时，合并为旧版一整行标题
    if (
      !inFixedValue &&
      cur &&
      (cur.key === 'floor1' || cur.key === 'floor2' || cur.key === 'floor3') &&
      cur.blocks.length === 0 &&
      /^(近况分析|后市展望|看好.{0,30}理由)$/.test(cur.heading) &&
      isQuestionHeading(t)
    ) {
      cur.heading = cur.heading + ' ' + t;
      return;
    }

    // 3) 普通段落里的短问句标题：各开一个内容段（固定版式区段的值里不切分）
    if (!inFixedValue && isQuestionHeading(t)) {
      openContent(contentLabel(t), t);
      return;
    }

    // 4) 其余正文/图片：归入当前区段
    addBlock(tok);
  });

  return sections;
}

function extractProduct(title, filename) {
  const t = String(title || '').replace(/^留存配置底稿[-—–\s]*/, '').trim();
  if (t) return t;
  const f = String(filename || '').replace(/\.[a-z0-9]+$/i, '');
  const m = /^([^\d]+?)(?:留存)?底稿/.exec(f);
  return (m && m[1] ? m[1] : f).trim();
}

function extractDate(filename, title) {
  const src = String(filename || '') + ' ' + String(title || '');
  const re = /(?:^|[^\d])(\d{1,2})[.\-/](\d{1,2})(?:[^\d]|$)/g;
  let m;
  let best = null;
  while ((m = re.exec(src)) !== null) {
    const mm = Number(m[1]);
    const dd = Number(m[2]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) best = { mm, dd };
  }
  if (!best) return { key: '', label: '' };
  return { key: best.mm + '-' + best.dd, label: best.mm + '.' + best.dd };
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
  ensureDir(CHIYING_DIR);
  ensureDir(DRAFTS_DIR);
  ensureDir(BASEIMAGES_DIR);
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
  const bi = draft.baseImage || null;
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
    hasBaseImage: !!(bi && bi.file),
    baseImageAt: (bi && bi.updatedAt) || '',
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
  // 一并清理该底稿的「底图」文件
  if (draft.baseImage && draft.baseImage.file) {
    try {
      const bf = path.join(BASEIMAGES_DIR, path.basename(String(draft.baseImage.file)));
      if (fs.existsSync(bf)) fs.unlinkSync(bf);
      blobs.removeFile(BASEIMAGE_PREFIX, String(draft.baseImage.file)).catch(() => {});
    } catch (e) { /* 清理失败不阻塞底稿删除 */ }
  }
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
// 通用 docx 富文本解析：按文档顺序返回文本段落（带 runs 样式）与图片 token（base64），供社区文章等模块复用
async function parseDocxRichTokens(buffer) {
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
  let rich = null;
  try { rich = await extractDocxRichFormatting(buffer); } catch (e) { rich = null; }
  const tokens = tokenizeHtml(result.value, rich);
  return { tokens, warnings };
}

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
  let rich = null;
  try { rich = await extractDocxRichFormatting(buffer); } catch (e) { rich = null; }
  const tokens = tokenizeHtml(result.value, rich);
  const all = splitSections(tokens);
  const titleTok = all.find((s) => s.key === 'title');
  const title = titleTok ? titleTok.heading : '';
  // 「标题」只用于取文档标题，不作为归档文段；「底图」是版式边界标记，空段滤除，若其下确有内容则保留（避免丢内容）
  const sections = all.filter((s) => s.key !== 'title' && !(s.key === 'bg' && !s.blocks.length));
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
        const nb = { type: 'text', text: b.text };
        if (Array.isArray(b.runs) && b.runs.length) nb.runs = b.runs;
        blocks.push(nb);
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
    title: title || '留存配置底稿-' + product,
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
  CHIYING_DIR,
  DRAFTS_DIR,
  IMAGES_DIR,
  IMAGE_PREFIX,
  BASEIMAGES_DIR,
  BASEIMAGE_PREFIX,
  VECTORS_DIR,
  selectBaseImageSections,
  saveBaseImage,
  getBaseImage,
  baseImageView,
  getDraftVectorInfo,
  getVectorFile,
  saveVector,
  resetVector,
  SECTION_DEFS,
  ensureStore,
  listDrafts,
  getDraft,
  deleteDraft,
  listImages,
  getImage,
  deleteImage,
  parseDocxBuffer,
  parseDocxRichTokens,
  importDraft,
  slug,
  syncImages,
};
