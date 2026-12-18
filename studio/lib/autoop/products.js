// 产品主数据（博道基金官网产品库，含 A/C/Y/T 份额分类）
// 数据文件：ROOT/autoop/products.json；首次读取/启动时若不存在则从 products-seed.json 复制写入。
// 纯数据与匹配逻辑，便于单元测试。
const fs = require('fs');
const path = require('path');

const { ROOT } = require('../root');
const store = require('./store');

const DATA_DIR = path.join(ROOT, 'autoop');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const SEED_FILE = path.join(__dirname, 'products-seed.json');

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback === undefined ? null : fallback;
  }
}

function readSeed() {
  const seed = readJsonFile(SEED_FILE, null);
  if (!seed || typeof seed !== 'object' || !Array.isArray(seed.products)) {
    return { version: 1, source: '', fetchedAt: '', note: '', products: [] };
  }
  return {
    version: seed.version || 1,
    source: String(seed.source || ''),
    fetchedAt: String(seed.fetchedAt || ''),
    note: String(seed.note || ''),
    products: Array.isArray(seed.products) ? seed.products : [],
  };
}

function writeStoreFile(storeObj) {
  const out = Object.assign({}, storeObj);
  out.version = out.version || 1;
  out.source = String(out.source || '');
  out.fetchedAt = String(out.fetchedAt || '');
  out.note = String(out.note || '');
  out.products = Array.isArray(out.products) ? out.products : [];
  store.writeJson(PRODUCTS_FILE, out);
  return out;
}

function resetProducts() {
  return writeStoreFile(readSeed());
}

// 读取产品库；文件不存在时自动从种子复制写入
function loadStore() {
  if (!fs.existsSync(PRODUCTS_FILE)) {
    return resetProducts();
  }
  const data = readJsonFile(PRODUCTS_FILE, null);
  if (!data || typeof data !== 'object' || !Array.isArray(data.products)) {
    return resetProducts();
  }
  return {
    version: data.version || 1,
    source: String(data.source || ''),
    fetchedAt: String(data.fetchedAt || ''),
    note: String(data.note || ''),
    updatedAt: String(data.updatedAt || ''),
    products: data.products,
  };
}

function saveStore(storeObj) {
  const cur = loadStore();
  const merged = Object.assign({}, cur, storeObj && typeof storeObj === 'object' ? storeObj : {});
  merged.version = merged.version || cur.version || 1;
  merged.source = cur.source || merged.source || '';
  merged.fetchedAt = cur.fetchedAt || merged.fetchedAt || '';
  merged.note = cur.note || merged.note || '';
  merged.products = Array.isArray(merged.products) ? merged.products : cur.products;
  merged.updatedAt = new Date().toISOString();
  return writeStoreFile(merged);
}

function listProducts() {
  return loadStore().products;
}

function normId(v) {
  return String(v === undefined || v === null ? '' : v).trim();
}

function getProduct(id) {
  const key = normId(id);
  if (!key) return null;
  const list = listProducts();
  for (const p of list) if (p && normId(p.id) === key) return p;
  return null;
}

/* ---------- 查询 / 匹配 ---------- */

function normText(v) {
  return String(v === undefined || v === null ? '' : v).toLowerCase().replace(/\s+/g, '');
}

function stripBodao(s) {
  return s.indexOf('博道') === 0 ? s.slice(2) : s;
}

function productFields(product) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const raw = String(v === undefined || v === null ? '' : v).trim();
    if (!raw) return;
    const n = normText(raw);
    if (!n || seen.has(n)) return;
    seen.add(n);
    out.push(n);
  };
  push(product.name);
  push(product.shortName);
  if (Array.isArray(product.aliases)) for (const a of product.aliases) push(a);
  push(product.platformName);
  return out;
}

// 对单个产品与规范化后的 query 打分：精确 100；包含 70~90（按长度比例）
function scoreProduct(product, qn, qs) {
  if (!product || (!qn && !qs)) return 0;
  const fields = productFields(product);
  let best = 0;
  const variants = [qn];
  if (qs && qs !== qn) variants.push(qs);
  for (const f of fields) {
    const fStrip = stripBodao(f);
    for (const q of variants) {
      if (!q) continue;
      if (f === q || fStrip === q) return 100;
      if (q.length <= f.length && f.indexOf(q) >= 0) {
        const s = 70 + 20 * (q.length / f.length);
        if (s > best) best = s;
      }
      if (q.length <= fStrip.length && fStrip.indexOf(q) >= 0) {
        const s = 70 + 20 * (q.length / fStrip.length);
        if (s > best) best = s;
      }
    }
  }
  return Math.round(best * 100) / 100;
}

function sortMatches(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  return String(a.product.name || '').localeCompare(String(b.product.name || ''), 'zh-CN');
}

function matchProducts(query) {
  const raw = String(query === undefined || query === null ? '' : query).trim();
  if (!raw) return [];
  const qn = normText(raw);
  if (!qn) return [];
  const qs = stripBodao(qn);
  const list = listProducts();
  const out = [];
  for (const product of list) {
    if (!product) continue;
    const score = scoreProduct(product, qn, qs);
    if (score > 0) out.push({ product, score });
  }
  out.sort(sortMatches);
  return out;
}

// 根据留存底稿推断产品：依次用 draft.product / draft.productName / 标题与文件名中出现的别名（长度>=2）
function matchDraft(draft) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const queries = [];
  const addQuery = (q) => {
    const s = String(q === undefined || q === null ? '' : q).trim();
    if (!s) return;
    if (queries.indexOf(s) < 0) queries.push(s);
  };
  addQuery(d.product);
  addQuery(d.productName);
  const texts = [String(d.title || ''), String(d.filename || '')].map((x) => x.toLowerCase()).filter(Boolean);
  if (texts.length) {
    const list = listProducts();
    const aliasSet = new Set();
    for (const p of list) {
      if (!p || !Array.isArray(p.aliases)) continue;
      for (const a of p.aliases) {
        const s = String(a || '').trim();
        if (Array.from(s).length < 2) continue;
        aliasSet.add(s);
      }
    }
    // 长别名优先，避免短别名先命中造成噪声
    const aliases = Array.from(aliasSet).sort((a, b) => b.length - a.length);
    for (const a of aliases) {
      const lower = a.toLowerCase();
      if (texts.some((t) => t.indexOf(lower) >= 0)) addQuery(a);
    }
  }
  const scoreById = new Map();
  const productById = new Map();
  for (const q of queries) {
    const ms = matchProducts(q);
    for (const m of ms) {
      const id = normId(m.product.id);
      if (!id) continue;
      if (!scoreById.has(id) || m.score > scoreById.get(id)) {
        scoreById.set(id, m.score);
        productById.set(id, m.product);
      }
    }
  }
  const all = [];
  for (const [id, score] of scoreById.entries()) {
    const p = productById.get(id);
    if (p) all.push({ id, name: String(p.name || ''), score });
  }
  all.sort((a, b) => (b.score !== a.score ? b.score - a.score : String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN')));
  const candidates = all.slice(0, 8);
  let recommendedId = '';
  if (candidates.length && (candidates.length === 1 || candidates[0].score > candidates[1].score)) {
    recommendedId = candidates[0].id;
  }
  const query = String(d.product || d.productName || (queries[0] || '')).trim();
  return { query, recommendedId, candidates };
}

/* ---------- 份额辅助 ---------- */

function sharesOf(product) {
  return product && Array.isArray(product.shares) ? product.shares : [];
}

function classOf(share) {
  return String((share && share.class) || '').trim().toUpperCase();
}

// 规范化份额类别输入：接受 'A'/'a'/'A类'/份额代码；匹配不到返回 ''
function normalizeShareClass(product, input) {
  const shares = sharesOf(product);
  let raw = String(input === undefined || input === null ? '' : input).trim();
  if (!raw) return '';
  raw = raw.replace(/类$/, '').trim().toUpperCase();
  if (!shares.length) return '';
  for (const s of shares) {
    const c = classOf(s);
    if (c && c === raw) return c;
  }
  // 也允许直接传份额代码
  const rawCode = String(input).trim();
  for (const s of shares) {
    if (normId(s && s.code) === rawCode) {
      const c = classOf(s);
      if (c) return c;
    }
  }
  return '';
}

// 份额字母 → 份额对象；cls 为空且产品只有无分类份额时返回该份额
function shareOf(product, cls) {
  const shares = sharesOf(product);
  const want = String(cls === undefined || cls === null ? '' : cls).trim().toUpperCase();
  if (!shares.length) return null;
  if (want) {
    for (const s of shares) if (classOf(s) === want) return s;
    return null;
  }
  const classes = shares.map(classOf).filter(Boolean);
  if (!classes.length) return shares[0];
  return null;
}

function shareLabel(product, cls) {
  const share = shareOf(product, cls);
  if (!share) return '';
  return String(share.label || (classOf(share) ? classOf(share) + '类' : ''));
}

function hasShareClasses(product) {
  return sharesOf(product).some((s) => !!classOf(s));
}

function hasAcClasses(product) {
  return sharesOf(product).some((s) => {
    const c = classOf(s);
    return c === 'A' || c === 'C';
  });
}

function productPlatformName(product) {
  if (!product) return '';
  return String(product.platformName || product.name || '').trim();
}

/* ---------- 保存校验 ---------- */

const CODE_RE = /^[A-Za-z0-9]{4,8}$/;

function cleanShare(raw, productName, idx) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const cls = String(s.class === undefined || s.class === null ? '' : s.class).trim().toUpperCase().slice(0, 2);
  const code = String(s.code === undefined || s.code === null ? '' : s.code).trim();
  if (!CODE_RE.test(code)) {
    throw new Error('产品「' + productName + '」第 ' + (idx + 1) + ' 个份额代码不合法（需 4-8 位数字或字母数字）：' + code);
  }
  const out = Object.assign({}, s, {});
  out.class = cls;
  out.code = code;
  out.name = String(s.name || '').trim() || (productName + cls);
  out.label = String(s.label || '').trim() || (cls ? cls + '类' : '');
  return out;
}

// 校验并清洗待保存的产品数组；不合法时抛出中文错误
function normalizeProducts(list) {
  if (!Array.isArray(list)) throw new Error('products 必须是数组');
  const out = [];
  const usedIds = new Set();
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') throw new Error('第 ' + (i + 1) + ' 个产品数据格式不正确');
    const name = String(raw.name === undefined || raw.name === null ? '' : raw.name).trim();
    if (!name) throw new Error('第 ' + (i + 1) + ' 个产品缺少名称');
    if (!Array.isArray(raw.shares) || !raw.shares.length) {
      throw new Error('产品「' + name + '」至少需要一个份额');
    }
    const shares = raw.shares.map((s, si) => cleanShare(s, name, si));
    let id = String(raw.id === undefined || raw.id === null ? '' : raw.id).trim();
    if (!id) id = shares[0].code;
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new Error('产品「' + name + '」的编号不合法：' + id);
    if (usedIds.has(id)) throw new Error('产品编号重复：' + id);
    usedIds.add(id);
    const aliases = [];
    const seen = new Set();
    if (Array.isArray(raw.aliases)) {
      for (const a of raw.aliases) {
        const s = String(a === undefined || a === null ? '' : a).trim();
        if (!s || seen.has(s)) continue;
        seen.add(s);
        aliases.push(s);
      }
    }
    let defaultShare = String(raw.defaultShare === undefined || raw.defaultShare === null ? '' : raw.defaultShare).trim().toUpperCase().replace(/类$/, '');
    if (defaultShare && !shares.some((s) => s.class === defaultShare)) defaultShare = '';
    if (!defaultShare) {
      const ac = shares.find((s) => s.class === 'A' || s.class === 'C');
      defaultShare = ac ? ac.class : (shares[0].class || '');
    }
    const outItem = Object.assign({}, raw, {
      id,
      name,
      shortName: String(raw.shortName === undefined || raw.shortName === null ? '' : raw.shortName).trim(),
      aliases,
      defaultShare,
      shares,
      platformName: String(raw.platformName === undefined || raw.platformName === null ? '' : raw.platformName).trim(),
      note: String(raw.note === undefined || raw.note === null ? '' : raw.note).trim(),
    });
    out.push(outItem);
  }
  return out;
}

function countShares(products) {
  let n = 0;
  for (const p of (Array.isArray(products) ? products : [])) n += Array.isArray(p.shares) ? p.shares.length : 0;
  return n;
}

module.exports = {
  DATA_DIR, PRODUCTS_FILE, SEED_FILE,
  readSeed, loadStore, saveStore, listProducts, getProduct, resetProducts,
  matchProducts, matchDraft, normalizeShareClass, shareOf, shareLabel, sharesOf,
  hasShareClasses, hasAcClasses, productPlatformName, normalizeProducts, countShares,
  normText, stripBodao,
};
