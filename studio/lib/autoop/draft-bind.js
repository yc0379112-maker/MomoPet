// 留存底稿 → 自动操作流程变量绑定解析
// 纯函数为主（baseImage 会复制底图到 uploads 目录），便于单元测试。
const fs = require('fs');
const path = require('path');
const store = require('./store');

const FIXED_BINDS = ['mainTitle', 'summary', 'tags', 'action', 'risk'];
const CONTENT_BINDS = ['body', 'bodyText', 'allText'];
const SEC_RE = /^sec:([1-8])$/;
const SEC_BINDS = Array.from({ length: 8 }, (_, i) => 'sec:' + (i + 1));
const PRODUCT_BINDS = ['product', 'productFull', 'productCode', 'shareClass', 'shareClassCode'];
const BINDS = ['', ...FIXED_BINDS, ...CONTENT_BINDS, ...SEC_BINDS, ...PRODUCT_BINDS, 'baseImage'];
const BIND_LABELS = {
  '': '不绑定',
  mainTitle: '主标题',
  summary: '简要说明',
  tags: '页面四角文案',
  action: '行动卡',
  risk: '风险提示',
  body: '所有可选取内容段（含小标题和正文）',
  bodyText: '内容段纯文字（不含小标题）',
  allText: '全部区段文字（按顺序）',
  baseImage: '底图',
  product: '产品名称（平台选产品）',
  productFull: '产品完整名称（含份额）',
  productCode: '基金代码',
  shareClass: '份额类别',
  shareClassCode: '份额字母',
};
const FIXED_LABELS = {
  mainTitle: '主标题',
  summary: '简要说明',
  tags: '页面四角文案',
  action: '行动卡',
  risk: '风险提示',
};
const BASEIMAGE_ERR = '该底稿还没有底图，请先在留存底稿里生成底图';

function isSecBind(bind) { return SEC_RE.test(String(bind || '')); }

function allowedBinds(type) {
  if (type === 'file') return ['', 'baseImage'];
  return ['', ...FIXED_BINDS, ...CONTENT_BINDS, ...SEC_BINDS, ...PRODUCT_BINDS];
}

function isProductBind(bind) { return PRODUCT_BINDS.indexOf(String(bind || '')) >= 0; }

function normalizeBind(bind, type) {
  const b = String(bind === undefined || bind === null ? '' : bind).trim();
  if (!b) return '';
  if (type === 'file') return b === 'baseImage' ? 'baseImage' : '';
  if (FIXED_BINDS.indexOf(b) >= 0 || CONTENT_BINDS.indexOf(b) >= 0) return b;
  if (PRODUCT_BINDS.indexOf(b) >= 0) return b;
  if (isSecBind(b)) return b;
  return '';
}

function blockTexts(sec) {
  const blocks = sec && Array.isArray(sec.blocks) ? sec.blocks : [];
  const out = [];
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' || typeof b.text === 'string') {
      const t = String(b.text === undefined || b.text === null ? '' : b.text).trim();
      if (t) out.push(t);
    }
  }
  return out;
}

// 区段纯文字：只取文本块，用换行连接
function sectionText(sec) {
  return blockTexts(sec).join('\n');
}

// 区段含小标题：heading（sec.heading || sec.label）+ 换行 + 纯文字
function sectionWithHeading(sec, meta) {
  const raw = sec || {};
  const heading = String((meta && meta.heading) || raw.heading || raw.label || '').trim();
  const text = sectionText(raw);
  if (!heading) return text;
  if (!text) return heading;
  return heading + '\n' + text;
}

// 可选取内容段（与「底图」选取范围一致）：来自 chiying.selectBaseImageSections
function contentSections(draft) {
  const secs = draft && Array.isArray(draft.sections) ? draft.sections : [];
  const byKey = new Map();
  for (const s of secs) {
    if (s && typeof s === 'object' && s.key && !byKey.has(String(s.key))) byKey.set(String(s.key), s);
  }
  let metas = [];
  try {
    const CY = require('../chiying');
    if (CY && typeof CY.selectBaseImageSections === 'function') metas = CY.selectBaseImageSections(draft) || [];
  } catch (e) { metas = []; }
  const out = [];
  for (const m of metas) {
    if (!m) continue;
    const key = String(m.key || '');
    const raw = byKey.get(key) || { key, label: m.label || '', heading: m.heading || '', blocks: [] };
    out.push({
      key,
      label: String(m.label || raw.label || ''),
      heading: String(m.heading || raw.heading || m.label || raw.label || ''),
      raw,
    });
  }
  return out;
}

function findSection(draft, key, label) {
  const secs = draft && Array.isArray(draft.sections) ? draft.sections : [];
  for (const s of secs) if (s && String(s.key || '') === key) return s;
  if (label) {
    for (const s of secs) if (s && String(s.label || '').trim() === label) return s;
  }
  return null;
}

function resolveTextBind(draft, bind, content) {
  if (bind === 'body') return content.map((c) => sectionWithHeading(c.raw, c)).filter(Boolean).join('\n\n');
  if (bind === 'bodyText') return content.map((c) => sectionText(c.raw)).filter(Boolean).join('\n\n');
  if (bind === 'allText') {
    const secs = draft && Array.isArray(draft.sections) ? draft.sections : [];
    return secs.map((s) => sectionText(s)).filter(Boolean).join('\n');
  }
  const m = SEC_RE.exec(bind);
  if (m) {
    const item = content[Number(m[1]) - 1];
    if (!item) return '';
    return sectionWithHeading(item.raw, item);
  }
  if (FIXED_LABELS[bind]) {
    const sec = findSection(draft, bind, FIXED_LABELS[bind]);
    return sec ? sectionText(sec) : '';
  }
  return '';
}

function lookupBaseImage(draft, o) {
  if (typeof o.getBaseImage === 'function') return o.getBaseImage(draft);
  const id = String(o.draftId || (draft && draft.id) || '').trim();
  if (!id) return null;
  try {
    const CY = require('../chiying');
    return CY.getBaseImage(id);
  } catch (e) {
    return null;
  }
}

// 把底稿底图（PNG）复制到 autoop uploads 目录，返回绝对路径
function copyBaseImage(draft, opts) {
  const o = opts || {};
  const found = lookupBaseImage(draft, o);
  const srcFile = found && found.file ? String(found.file) : (o.baseImageFile ? String(o.baseImageFile) : '');
  if (!srcFile || !fs.existsSync(srcFile)) throw new Error(BASEIMAGE_ERR);
  const uploadsDir = o.uploadsDir ? path.resolve(String(o.uploadsDir)) : path.resolve(store.dirs.uploads);
  fs.mkdirSync(uploadsDir, { recursive: true });
  const safe = String((draft && draft.id) || o.draftId || 'draft').replace(/[^A-Za-z0-9_-]/g, '') || 'draft';
  const stamp = Date.now();
  let n = 0;
  let dst = '';
  while (!dst) {
    const name = 'draft-' + safe + '-' + stamp + (n ? '-' + n : '') + '.png';
    const candidate = path.join(uploadsDir, name);
    if (!fs.existsSync(candidate)) dst = candidate;
    else n += 1;
  }
  fs.copyFileSync(srcFile, dst);
  return dst;
}

function previewOf(val, type) {
  const s = String(val === undefined || val === null ? '' : val).trim();
  if (!s) return '';
  const text = type === 'file' ? path.basename(s) : s.replace(/\s+/g, ' ');
  const chars = Array.from(text);
  return chars.length > 60 ? chars.slice(0, 60).join('') : chars.join('');
}

function shareClassKey(s) {
  return String((s && s.class) || '').trim().replace(/类$/, '').toUpperCase();
}

// 在产品的份额列表中按份额字母查找份额对象
function findShare(product, shareClass) {
  const shares = product && Array.isArray(product.shares) ? product.shares : [];
  const want = String(shareClass === undefined || shareClass === null ? '' : shareClass).trim().replace(/类$/, '').toUpperCase();
  if (want) {
    for (const s of shares) if (shareClassKey(s) === want) return s;
    return null;
  }
  const classes = shares.map(shareClassKey).filter(Boolean);
  if (!classes.length) return shares[0] || null;
  return null;
}

function productBindContext(o) {
  const product = o.product && typeof o.product === 'object' ? o.product : null;
  const shares = product && Array.isArray(product.shares) ? product.shares : [];
  const share = product ? findShare(product, o.shareClass) : null;
  const hasAC = shares.some((s) => {
    const c = shareClassKey(s);
    return c === 'A' || c === 'C';
  });
  const hasClasses = shares.some((s) => !!shareClassKey(s));
  return { product, share, hasAC, hasClasses };
}

// 产品 / 份额类绑定的取值规则
function resolveProductBind(bind, ctx) {
  const product = ctx && ctx.product;
  if (bind === 'product' || bind === 'productFull' || bind === 'productCode') {
    if (!product || !String(product.name || product.id || '').trim()) throw new Error('请先选择产品');
    const name = String(product.name || '').trim();
    if (bind === 'product') return String(product.platformName || '').trim() || name;
    const share = ctx.share;
    if (bind === 'productFull') {
      if (!share) return name;
      return String(share.name || '').trim() || (name + String(share.class || '').trim());
    }
    if (!share) return String(product.id || '').trim();
    return String(share.code || '').trim() || String(product.id || '').trim();
  }
  if (bind === 'shareClass' || bind === 'shareClassCode') {
    if (!product) return '';
    if (ctx.hasAC && !ctx.share) throw new Error('请先选择份额类别');
    if (!ctx.share) return '';
    if (bind === 'shareClassCode') return shareClassKey(ctx.share);
    return String(ctx.share.label || '').trim() || (shareClassKey(ctx.share) ? shareClassKey(ctx.share) + '类' : '');
  }
  return '';
}

// 按流程变量定义解析底稿绑定值：
// - 有 bind 的变量按绑定规则从底稿取值（file+baseImage 会复制底图到 uploads）
// - 无 bind 的变量取 opts.values[key]
// 返回 { values, resolved: [{ key, label, bind, preview }], missing: [label], error }
function resolveDraftValues(flow, draft, opts) {
  const o = opts || {};
  const inputValues = o.values && typeof o.values === 'object' ? o.values : {};
  const variables = flow && Array.isArray(flow.variables) ? flow.variables : [];
  const content = contentSections(draft);
  const prodCtx = productBindContext(o);
  const values = {};
  const resolved = [];
  const missing = [];
  for (const v of variables) {
    if (!v || typeof v !== 'object') continue;
    const key = String(v.key || '');
    const type = v.type === 'file' ? 'file' : 'text';
    const bind = normalizeBind(v.bind, type);
    let val = '';
    let optionalEmpty = false;
    if (bind === 'baseImage') {
      val = copyBaseImage(draft, o);
    } else if (isProductBind(bind)) {
      val = String(resolveProductBind(bind, prodCtx) || '').trim();
      // 产品没有 A/C 分类时，份额类绑定值合法为空，不按必填缺失处理
      if ((bind === 'shareClass' || bind === 'shareClassCode') && prodCtx.product && !val) optionalEmpty = true;
    } else if (bind) {
      val = String(resolveTextBind(draft, bind, content) || '').trim();
    } else {
      const raw = inputValues[key];
      val = raw === undefined || raw === null ? '' : String(raw).trim();
    }
    values[key] = val;
    if (!val && v.required !== false && !optionalEmpty) missing.push(String(v.label || key));
    resolved.push({ key, label: String(v.label || key), bind, preview: previewOf(val, type) });
  }
  return {
    values,
    resolved,
    missing,
    error: missing.length ? '请填写必填变量：' + missing.join('、') : '',
  };
}

module.exports = {
  BINDS, FIXED_BINDS, CONTENT_BINDS, SEC_BINDS, PRODUCT_BINDS, BIND_LABELS, BASEIMAGE_ERR,
  allowedBinds, normalizeBind, isSecBind, isProductBind, findShare, productBindContext, resolveProductBind,
  blockTexts, sectionText, sectionWithHeading,
  contentSections, resolveTextBind, copyBaseImage, previewOf, resolveDraftValues,
};
