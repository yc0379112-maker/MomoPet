// 推产品 · 长图文档与样例素材的存取（写入统一落在可写的 ROOT/data/push）
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../root');
const store = require('../db/docstore');
const PNS = require('./ns');

const DIR = path.join(ROOT, 'data', 'push');
const DOC_FILE = path.join(DIR, 'push-data.json');
const STYLE_FILE = path.join(DIR, 'styles.json');
const SAMPLE_DIR = path.join(DIR, 'samples');

/* 风格库跟着模块走：推产品沿用 data/push/styles.json，
   其余模块各存一份 data/<模块>/styles.json。新模块第一次读取时
   以推产品的风格为起点，避免打开编辑器却一个风格都选不了。 */
function styleFile() {
  const ns = PNS.current();
  return ns === 'push' ? STYLE_FILE : path.join(ROOT, 'data', ns, 'styles.json');
}

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function readDoc() {
  const doc = store.read(DOC_FILE, null);
  if (!doc || !Array.isArray(doc.floors)) return null;
  return doc;
}

function saveDoc(doc) {
  if (!doc || !Array.isArray(doc.floors)) throw new Error('文档结构不合法：缺少 floors');
  ensure();
  const next = Object.assign({}, doc);
  next.meta = Object.assign({}, doc.meta || {});
  next.meta.updatedAt = new Date().toISOString();
  store.write(DOC_FILE, next);
  return next;
}

function status() {
  const doc = readDoc();
  if (!doc) return { loaded: false, floors: 0, blocks: 0, title: '', updatedAt: '' };
  const blocks = doc.floors.reduce((n, f) => n + ((f.blocks || []).length), 0);
  return {
    loaded: true,
    floors: doc.floors.length,
    blocks,
    title: (doc.meta && doc.meta.title) || '',
    updatedAt: (doc.meta && doc.meta.updatedAt) || ''
  };
}

function listSamples() {
  try {
    return fs.readdirSync(SAMPLE_DIR)
      .filter((n) => /\.(json|md)$/i.test(n))
      .map((n) => {
        const st = fs.statSync(path.join(SAMPLE_DIR, n));
        return { name: n, size: st.size };
      });
  } catch (e) {
    return [];
  }
}

function samplePath(name) {
  const base = path.basename(String(name || ''));
  if (!base || !/\.(json|md)$/i.test(base)) throw new Error('样例文件名不合法');
  const p = path.join(SAMPLE_DIR, base);
  if (!fs.existsSync(p)) throw new Error('样例不存在：' + base);
  return p;
}

function readSampleText(name) {
  return fs.readFileSync(samplePath(name), 'utf8');
}

function readSampleJson(name) {
  return JSON.parse(readSampleText(name));
}

/* ---------------------------- 自定义风格（皮肤） ---------------------------- */

const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;

function pickColor(v, def) {
  const s = String(v == null ? '' : v).trim();
  return HEX_RE.test(s) ? s.toUpperCase() : def;
}

/* 图表序列色：最多 8 个，坏值丢弃、重复去掉；返回 0 个表示「没指定，由前端按主色派生」 */
function pickSeries(v) {
  const arr = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(',') : []);
  const out = [];
  arr.forEach((it) => {
    const s = String(it == null ? '' : it).trim();
    if (!HEX_RE.test(s)) return;
    const up = s.toUpperCase();
    if (out.indexOf(up) < 0) out.push(up);
  });
  return out.slice(0, 8);
}

function pickEnum(v, allow, def) {
  const s = String(v == null ? '' : v).trim();
  return allow.indexOf(s) >= 0 ? s : def;
}

function pickNum(v, min, max, def) {
  const n = Number(v);
  if (!isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.round(n)));
}

const FONT_SETS = ['sans', 'song', 'kai', 'mono'];
const SKINS = ['outline', 'shadow', 'flat'];
const CATEGORIES = ['通用', '品牌', '研报', '投教', '路演'];

/* 复刻风格：递归清洗 + 体积上限。坏数据一律降级为 null，绝不抛错。
   楼层样板现在是完整 HTML 文档（<!DOCTYPE html>…，含内联 SVG 与 data-chart-*），
   单层就可能 5~12 万字符，所以单串上限放到 160000、整体放到 1200000。 */
function cleanReplicaValue(v, depth) {
  if (depth > 6) return null;
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.slice(0, 160000);
  if (Array.isArray(v)) {
    return v.slice(0, 200).map(function (x) { return cleanReplicaValue(x, depth + 1); });
  }
  if (typeof v === 'object') {
    var o = {};
    Object.keys(v).slice(0, 60).forEach(function (k) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,23}$/.test(k)) return;
      o[k] = cleanReplicaValue(v[k], depth + 1);
    });
    return o;
  }
  return null;
}

function sanitizeReplica(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  var out = cleanReplicaValue(v, 0);
  if (!out || typeof out !== 'object') return null;
  if (JSON.stringify(out).length > 1200000) return null;
  return out;
}

/* 风格文字样式（灰稿套用时写入基础文字组件）：
   typo: { [tplKey]: { content: {size?,weight?,color?,accent?,align?,lh?}, para: {align?,line?,mt?,mb?,indent?,pl?,hind?,ls?} } }
   只保留白名单组件/字段；数值做范围 clamp，颜色仅 #hex，非法内容静默丢弃返回 null。 */
const TYPO_COMPS = ['heading-xl', 'heading-l', 'text-body', 'formula-3', 'source-s', 'insight-quote', 'insight-list', 'bullet-list', 'quote-hero'];
const TYPO_ALIGNS = ['left', 'center', 'right', 'justify'];
const TYPO_WEIGHTS = ['400', '500', '600', '700', '800', '900'];

function typoNum(v, min, max, round) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!isFinite(n)) return null;
  const c = Math.max(min, Math.min(max, n));
  const p = Math.pow(10, round || 0);
  return Math.round(c * p) / p;
}

function sanitizeTypo(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  TYPO_COMPS.forEach((k) => {
    const r = raw[k];
    if (!r || typeof r !== 'object' || Array.isArray(r)) return;
    const rc = r.content && typeof r.content === 'object' && !Array.isArray(r.content) ? r.content : {};
    const rp = r.para && typeof r.para === 'object' && !Array.isArray(r.para) ? r.para : {};
    const content = {};
    const para = {};
    const sz = typoNum(rc.size, 8, 120, 1);
    if (sz != null) content.size = sz;
    const wt = pickEnum(rc.weight, TYPO_WEIGHTS, '');
    if (wt) content.weight = wt;
    const col = pickColor(rc.color, '');
    if (col) content.color = col;
    const acc = pickColor(rc.accent, '');
    if (acc) content.accent = acc;
    const ca = pickEnum(rc.align, TYPO_ALIGNS, '');
    if (ca) content.align = ca;
    const lh = typoNum(rc.lh, 0.8, 3, 2);
    if (lh != null) content.lh = lh;
    const pa = pickEnum(rp.align, TYPO_ALIGNS, '');
    if (pa) para.align = pa;
    const line = typoNum(rp.line, 0.8, 3, 2);
    if (line != null) para.line = line;
    const mt = typoNum(rp.mt, 0, 80, 0);
    if (mt != null) para.mt = mt;
    const mb = typoNum(rp.mb, 0, 80, 0);
    if (mb != null) para.mb = mb;
    const ind = typoNum(rp.indent, 0, 96, 0);
    if (ind != null) para.indent = ind;
    const pl = typoNum(rp.pl, 0, 96, 0);
    if (pl != null) para.pl = pl;
    const hind = typoNum(rp.hind, 0, 96, 0);
    if (hind != null) para.hind = hind;
    const ls = typoNum(rp.ls, -4, 12, 1);
    if (ls != null) para.ls = ls;
    const rule = {};
    if (Object.keys(content).length) rule.content = content;
    if (Object.keys(para).length) rule.para = para;
    if (Object.keys(rule).length) out[k] = rule;
  });
  return Object.keys(out).length ? out : null;
}

function normalizeStyle(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const key = String(o.key || '').trim();
  if (!/^c[a-z0-9]{3,20}$/i.test(key)) throw new Error('风格 id 不合法');
  const tokens = o.tokens && typeof o.tokens === 'object' ? o.tokens : {};
  const name = String(o.name || '').trim().slice(0, 24) || '自定义风格';
  const types = o.types && typeof o.types === 'object' ? o.types : {};
  const series = pickSeries(tokens.series != null ? tokens.series : o.series);
  let replica = null;
  try { replica = sanitizeReplica(o.replica); } catch (e) { replica = null; }
  /* 风格包：头图模式 / 楼层卡片与标题样式 / 风险提示文本框 / 复杂组件处理方式。
     与 replica 共用同一套清洗与体积上限，坏数据一律降级为 null。 */
  let pack = null;
  try { pack = sanitizeReplica(o.pack); } catch (e) { pack = null; }
  return {
    key,
    name,
    desc: String(o.desc || '').trim().slice(0, 80) || '从参考图取色生成的自定义风格',
    custom: true,
    tone: pickColor(o.tone || tokens.tone, '#1B5BE0'),
    accent: pickColor(o.accent || tokens.accent, '#2E7CF6'),
    surface: pickColor(o.surface || tokens.page, '#F5F9FF'),
    badge: String(o.badge || '').trim().slice(0, 12) || '热点直击',
    /* 风格不止是颜色：卡片圆角 / 字体组合 / 卡片样式 / 业务分类都参与渲染，
       以前这些字段会被白名单静默丢掉，导致「建了风格但换肤不彻底」 */
    radius: pickNum(o.radius != null ? o.radius : tokens.radius, 0, 40, 18),
    fontSet: pickEnum(o.fontSet != null ? o.fontSet : tokens.fontSet, FONT_SETS, 'sans'),
    skin: pickEnum(o.skin != null ? o.skin : tokens.skin, SKINS, 'outline'),
    category: String(o.category || '').trim().slice(0, 8) || '通用',
    tokens: {
      page: pickColor(tokens.page, '#F5F9FF'),
      card: pickColor(tokens.card, '#FFFFFF'),
      ink: pickColor(tokens.ink, '#15203A'),
      sub: pickColor(tokens.sub, '#46505F'),
      line: pickColor(tokens.line, '#E3E9F4'),
      tone: pickColor(tokens.tone || o.tone, '#1B5BE0'),
      accent: pickColor(tokens.accent || o.accent, '#2E7CF6'),
      series
    },
    types: {
      hero: String(types.hero || '').trim().slice(0, 30) || '参考图配色 · 渐变头图',
      hot: String(types.hot || '').trim().slice(0, 30) || '主色徽标 · 描边白卡',
      normal: String(types.normal || '').trim().slice(0, 30) || '主色标题 · 强调数字'
    },
    replica: replica,
    pack: pack,
    typo: sanitizeTypo(o.typo),
    updatedAt: new Date().toISOString()
  };
}

function readStyles() {
  const file = styleFile();
  let obj = store.read(file, null);
  if (!obj && file !== STYLE_FILE) obj = store.read(STYLE_FILE, null);

  const list = obj && Array.isArray(obj.list) ? obj.list : [];
  const out = [];
  const seen = new Set();
  list.forEach((it) => {
    try {
      const one = normalizeStyle(it);
      if (seen.has(one.key)) return;
      seen.add(one.key);
      out.push(one);
    } catch (e) {
      // 坏数据跳过，不影响其它风格
    }
  });
  return out;
}

/* 风格（楼层皮）是全局资产，不跟着模块隔离：
   长图编辑器的承接 / 主动服务入口各有命名空间，读的时候把「当前模块 + 主库 +
   其它模块（takeover 等历史库）」全部合并去重，否则换个入口就选不到、或者
   选得到却删不掉。 */
function readStylesAll() {
  const files = allStyleFiles();
  const out = [];
  const seen = new Set();
  files.forEach((file) => {
    const obj = store.read(file, null);
    const list = obj && Array.isArray(obj.list) ? obj.list : [];
    list.forEach((it) => {
      try {
        const one = normalizeStyle(it);
        if (seen.has(one.key)) return;
        seen.add(one.key);
        out.push(one);
      } catch (e) {
        // 坏数据跳过，不影响其它风格
      }
    });
  });
  return out;
}

/* 所有可能存风格的库：当前模块、推产品主库、以及历史模块（takeover 等）。
   风格库页面固定在 push 命名空间下，若只查 push 就会「看得到旧模块的风格、删不掉它」。 */
function allStyleFiles() {
  const files = [styleFile()];
  if (files[0] !== STYLE_FILE) files.push(STYLE_FILE);
  let names = [];
  try {
    names = fs.readdirSync(path.join(ROOT, 'data'), { withFileTypes: true });
  } catch (e) {
    names = [];
  }
  names.forEach((d) => {
    if (!d || !d.isDirectory || !d.isDirectory()) return;
    const f = path.join(ROOT, 'data', d.name, 'styles.json');
    if (files.indexOf(f) < 0) files.push(f);
  });
  return files;
}

/* 某条风格实际存在哪个文件里：改 / 删要写回它自己的库，不能串库 */
function fileOfStyle(key) {
  const k = String(key || '').trim();
  const files = allStyleFiles();
  for (let i = 0; i < files.length; i++) {
    const obj = store.read(files[i], null);
    const list = obj && Array.isArray(obj.list) ? obj.list : [];
    if (list.some((it) => it && String(it.key) === k)) return files[i];
  }
  return styleFile();
}

function listOf(file) {
  const obj = store.read(file, null);
  return obj && Array.isArray(obj.list) ? obj.list : [];
}

function writeList(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  store.write(file, { version: 1, list: Array.isArray(list) ? list : [] });
  return list;
}

function saveStyles(list) {
  ensure();
  const file = styleFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = { version: 1, list: Array.isArray(list) ? list : [] };
  store.write(file, payload);
  return payload.list;
}

function upsertStyle(raw) {
  const one = normalizeStyle(raw);
  /* 写路径不许静默丢：传了 replica 但被清洗成 null（超限 / 格式不对）就明确报错，
     否则前端会看到「保存成功」而复刻数据已经没了。读路径仍保持宽容。 */
  const sentReplica = raw && typeof raw === 'object' && raw.replica != null;
  if (sentReplica && one.replica == null) {
    throw new Error('风格复刻数据超限或格式不对，未保存');
  }
  const file = fileOfStyle(one.key);
  const list = listOf(file);
  const at = list.findIndex((it) => it.key === one.key);
  if (at >= 0) list[at] = one;
  else list.push(one);
  writeList(file, list);
  return one;
}

function removeStyle(key) {
  const k = String(key || '').trim();
  const file = fileOfStyle(k);
  const list = listOf(file).filter((it) => it.key !== k);
  writeList(file, list);
  return true;
}

module.exports = {
  DIR,
  DOC_FILE,
  STYLE_FILE,
  SAMPLE_DIR,
  FONT_SETS,
  SKINS,
  CATEGORIES,
  readDoc,
  saveDoc,
  status,
  listSamples,
  readSampleText,
  readSampleJson,
  readStyles,
  readStylesAll,
  saveStyles,
  upsertStyle,
  removeStyle,
  /* 仅供离线自测：验证新结构（如 replica.analysis）能不能通过服务端清洗 */
  sanitizeReplica
};
