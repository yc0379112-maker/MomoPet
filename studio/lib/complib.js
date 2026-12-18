// 组件素材库：把「可编辑组件」与「整层版式」沉淀成跨业务模块（做持营 / 推产品 …）复用的素材。
// 与 lib/assets.js（图片素材库）并列：图片库存位图，这里存 PushTpl 数据模型。
//
// 数据模型
//   kind = 'block'  → { tpl, content }        单个原子组件（PushTpl.components[*]）
//   kind = 'floor'  → { preset, shell, blocks[] } 整层版式（PushTpl.presets[*] + SHELLS）
// 组件库产出的东西必须能直接被 PushTpl.makeBlock / PushRender 消费，不另造 DSL。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = require('./root').ROOT;
const store = require('./db/docstore');

const COMPLIB_DIR = path.join(ROOT, 'data', 'complib');
const INDEX_FILE = path.join(COMPLIB_DIR, 'index.json');
const GROUPS_FILE = path.join(COMPLIB_DIR, 'groups.json');

/* 分类不再写死：组件库自己新建 / 删除，落盘在 data/complib/groups.json。
   key 与名称统一用分类名本身，前端下拉和推产品素材库 chips 直接复用。 */
const GROUP_LIMIT = 60;
const GROUP_NAME_MAX = 20;

function readGroupLabels() {
  ensureDir(COMPLIB_DIR);
  const raw = readJson(GROUPS_FILE, { version: 1, items: [] });
  const list = Array.isArray(raw && raw.items) ? raw.items : [];
  const out = [];
  list.forEach(function (x) {
    const label = String(x == null ? '' : x).trim().slice(0, GROUP_NAME_MAX);
    if (label && out.indexOf(label) < 0) out.push(label);
  });
  return out.slice(0, GROUP_LIMIT);
}

function writeGroupLabels(labels) {
  ensureDir(COMPLIB_DIR);
  atomicWrite(GROUPS_FILE, { version: 1, items: labels });
}

function groupMap() {
  const out = {};
  readGroupLabels().forEach(function (label) { out[label] = label; });
  return out;
}

function addGroup(label) {
  const key = String(label == null ? '' : label).trim().slice(0, GROUP_NAME_MAX);
  if (!key) throw new Error('分类名称不能为空');
  if (/^(?:__proto__|constructor|prototype)$/.test(key)) throw new Error('这个分类名不能用');
  const list = readGroupLabels();
  if (list.indexOf(key) < 0) {
    if (list.length >= GROUP_LIMIT) throw new Error('分类数量已达上限（' + GROUP_LIMIT + '）');
    list.push(key);
    writeGroupLabels(list);
  }
  return { groups: groupMap() };
}

function removeGroup(label) {
  const key = String(label == null ? '' : label).trim();
  const list = readGroupLabels().filter(function (x) { return x !== key; });
  writeGroupLabels(list);
  /* 分类删掉后，组件回到「未分类」，不连带删组件 */
  const idx = readIndex();
  let touched = false;
  idx.items.forEach(function (r) {
    if (r.group === key) { r.group = ''; touched = true; }
  });
  if (touched) writeIndex(idx);
  return { groups: groupMap() };
}

const SOURCES = {
  manual: '手工新建',
  asset: '图片素材转化',
  slot: '推产品导入',
  preset: '预置版式',
  seed: '内置示例',
  /* 推产品存整层时发的是 source:'push'（public/push/push.js），以前不在白名单里，
     被 normalizeRecord 静默落成 manual，来源永远显示「手工新建」。 */
  push: '推产品'
};

const STYLE_KEYS = ['bg', 'border', 'radius', 'pad', 'alpha', 'fs'];
const PART_STYLE_KEYS = ['size', 'weight', 'color', 'font'];

/* ------------------------------- 基础读写 ------------------------------- */

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function atomicWrite(file, data) {
  store.write(file, data);
}

function readJson(file, fallback) {
  return store.read(file, fallback);
}

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function nowText() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function ensureStore() {
  ensureDir(COMPLIB_DIR);
  store.ensure(INDEX_FILE, { version: 1, items: [] });
}

function readIndex() {
  ensureStore();
  const idx = readJson(INDEX_FILE, { version: 1, items: [] });
  if (!Array.isArray(idx.items)) idx.items = [];
  return idx;
}

function writeIndex(idx) {
  atomicWrite(INDEX_FILE, { version: 1, items: idx.items || [] });
}

/* ------------------------------ 内容清洗 ------------------------------ */

const MAX_TEXT = 20000;
const MAX_ARRAY = 300;
const MAX_DEPTH = 8;
/* 图片复刻生成的「自由版式」是一整页烘焙过的 HTML，远超普通文本字段的上限，单独放宽 */
const FREE_HTML_MAX = 400000;

/* 自由版式源码的服务端净化：前端已净化过一次，这里是最后一道闸。
   去掉可执行 / 可嵌页的标签、事件属性与脚本协议，其余原样保留。 */
function sanitizeFreeHtml(input) {
  let s = String(input == null ? '' : input);
  if (s.length > FREE_HTML_MAX) s = s.slice(0, FREE_HTML_MAX);
  s = s.replace(/<\s*(script|iframe|object|embed|frame|frameset|applet|base|link|meta|form)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  s = s.replace(/<\s*(script|iframe|object|embed|frame|frameset|applet|base|link|meta|form|input|button|textarea|select)\b[^>]*\/?\s*>/gi, '');
  s = s.replace(/\s+on[a-z]+\s*=\s*"(?:[^"]*)"/gi, '').replace(/\s+on[a-z]+\s*=\s*'(?:[^']*)'/gi, '').replace(/\s+on[a-z]+\s*=\s*[^\s>]+/gi, '');
  s = s.replace(/\s+(href|src|srcdoc|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html)[^"']*\2/gi, '');
  s = s.replace(/\s+srcdoc\s*=\s*(["'])[^"']*\2/gi, '');
  return s.trim();
}

function normalizeFreeContent(content, prev) {
  const src = content && typeof content === 'object' ? content : (prev && typeof prev === 'object' ? prev : {});
  const html = sanitizeFreeHtml(src.html);
  const w = Math.max(240, Math.min(4000, Number(src.w) || 1080));
  const h = Math.max(120, Math.min(12000, Number(src.h) || 600));
  return { html: html, w: Math.round(w), h: Math.round(h) };
}

function sanitizeValue(v, depth) {
  if (v == null) return v;
  if (depth > MAX_DEPTH) return null;
  if (typeof v === 'string') return v.length > MAX_TEXT ? v.slice(0, MAX_TEXT) : v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v;
  if (Array.isArray(v)) {
    return v.slice(0, MAX_ARRAY).map(function (x) { return sanitizeValue(x, depth + 1); });
  }
  if (typeof v === 'object') {
    const out = {};
    const keys = Object.keys(v).slice(0, 80);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (k.charAt(0) === '_') continue;
      const val = v[k];
      if (typeof val === 'function') continue;
      out[k] = sanitizeValue(val, depth + 1);
    }
    return out;
  }
  return null;
}

function sanitizeContent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const v = sanitizeValue(input, 0);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function sanitizePartStyles(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  Object.keys(input).slice(0, 200).forEach(function (rawKey) {
    const path = String(rawKey || '').slice(0, 60);
    if (!/^[A-Za-z0-9_.]+$/.test(path)) return;
    const v = input[rawKey];
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    const one = {};
    PART_STYLE_KEYS.forEach(function (k) {
      const pv = v[k];
      if (pv == null || pv === '') return;
      if (k === 'size') {
        const n = Number(pv);
        if (!Number.isFinite(n) || n <= 0) return;
        one.size = Math.max(4, Math.min(240, Math.round(n)));
        return;
      }
      if (typeof pv === 'string') one[k] = pv.slice(0, 40);
      else if (typeof pv === 'number' && Number.isFinite(pv)) one[k] = String(pv);
    });
    if (Object.keys(one).length) out[path] = one;
  });
  return out;
}

function sanitizeStyle(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  STYLE_KEYS.forEach(function (k) {
    const v = input[k];
    if (v == null || v === '') return;
    if (typeof v === 'number' && Number.isFinite(v)) { out[k] = v; return; }
    if (typeof v === 'string') out[k] = v.slice(0, 40);
  });
  const parts = sanitizePartStyles(input.parts);
  if (Object.keys(parts).length) out.parts = parts;
  return out;
}

function sanitizeBlocks(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 40).map(function (b) {
    if (!b || typeof b !== 'object') return null;
    const tpl = String(b.tpl || '').trim();
    if (!tpl) return null;
    const span = Math.max(10, Math.min(100, Number(b.span) || 100));
    return {
      id: String(b.id || '').trim() || ('b' + crypto.randomBytes(3).toString('hex')),
      tpl: tpl,
      span: span,
      content: sanitizeContent(b.content),
      bind: b.bind && typeof b.bind === 'object' ? sanitizeContent(b.bind) : {},
      style: sanitizeStyle(b.style)
    };
  }).filter(Boolean);
}

function sanitizeTags(input) {
  if (!Array.isArray(input)) return [];
  return input.map(function (t) { return String(t || '').trim(); })
    .filter(Boolean).slice(0, 20);
}

/* 多层版式：一组楼层打包成一个组件，插入时按顺序还原多楼层 */
function sanitizeFloors(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 20).map(function (f) {
    if (!f || typeof f !== 'object') return null;
    return {
      shell: String(f.shell || 'floor-card').trim() || 'floor-card',
      preset: String(f.preset || '').trim(),
      name: String(f.name || '').slice(0, 60),
      blocks: sanitizeBlocks(f.blocks)
    };
  }).filter(Boolean);
}

function groupKeyOf(input) {
  return String(input == null ? '' : input).trim().slice(0, GROUP_NAME_MAX);
}

function groupLabel(key) {
  const k = String(key == null ? '' : key).trim();
  if (!k) return '未分类';
  const map = groupMap();
  return map[k] || k;
}

function naturalGroup(rec) {
  if (!rec) return '';
  return String(rec.group || '').trim();
}

/* ------------------------------ 记录规范化 ------------------------------ */

function normalizeId(raw) {
  const s = String(raw || '').trim();
  return /^cmp-[A-Za-z0-9]+$/.test(s) ? s : '';
}

function newId() {
  return 'cmp-' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex').slice(0, 4);
}

function uniqueId(idx, seed) {
  let id = seed || newId();
  while (idx.items.some(function (x) { return x.id === id; })) {
    id = newId();
  }
  return id;
}

function normalizeRecord(input, base) {
  const src = input && typeof input === 'object' ? input : {};
  const prev = base && typeof base === 'object' ? base : null;
  const kind = src.kind === 'floor' ? 'floor' : (src.kind === 'block' ? 'block' : (prev ? prev.kind : 'block'));
  const name = String(src.name != null ? src.name : (prev ? prev.name : '')).trim() ||
    (kind === 'floor' ? '未命名版式' : '未命名组件');
  const rec = {
    kind: kind,
    name: name.slice(0, 60),
    group: groupKeyOf(src.group != null ? src.group : (prev ? prev.group : '')),
    tpl: kind === 'block' ? String(src.tpl != null ? src.tpl : (prev ? prev.tpl : '')).trim() : '',
    preset: kind === 'floor' ? String(src.preset != null ? src.preset : (prev ? prev.preset : '')).trim() : '',
    shell: kind === 'floor' ? String(src.shell != null ? src.shell : (prev ? prev.shell : 'floor-card')).trim() || 'floor-card' : '',
    content: kind === 'block' ? sanitizeContent(src.content != null ? src.content : (prev ? prev.content : {})) : {},
    bind: kind === 'block' ? (src.bind && typeof src.bind === 'object' ? sanitizeContent(src.bind) : (prev ? sanitizeContent(prev.bind || {}) : {})) : {},
    blocks: kind === 'floor' ? sanitizeBlocks(src.blocks != null ? src.blocks : (prev ? prev.blocks : [])) : [],
    floors: kind === 'floor' ? sanitizeFloors(src.floors != null ? src.floors : (prev ? prev.floors : [])) : [],
    style: kind === 'block' ? sanitizeStyle(src.style != null ? src.style : (prev ? prev.style : {})) : {},
    span: kind === 'block' ? Math.max(10, Math.min(100, Number(src.span != null ? src.span : (prev ? prev.span : 100)) || 100)) : 100,
    tags: sanitizeTags(src.tags != null ? src.tags : (prev ? prev.tags : [])),
    note: String(src.note != null ? src.note : (prev ? prev.note : '')).slice(0, 400),
    source: SOURCES[src.source] ? src.source : (prev ? prev.source : 'manual'),
    from: src.from && typeof src.from === 'object' ? sanitizeContent(src.from) : (prev ? prev.from : {}),
    createdAt: (prev && prev.createdAt) || nowText(),
    updatedAt: nowText(),
    version: Math.max(1, Number(prev && prev.version) || 1)
  };
  rec.group = naturalGroup(rec);
  if (rec.kind === 'block' && rec.tpl === 'free-html') {
    rec.content = normalizeFreeContent(src.content != null ? src.content : (prev ? prev.content : {}));
    rec.span = 100;
  }
  return rec;
}

/* ------------------------------ 对外读接口 ------------------------------ */

function publicRecord(rec) {
  const group = naturalGroup(rec);
  return {
    id: rec.id,
    kind: rec.kind,
    name: rec.name,
    group: group,
    groupLabel: groupLabel(group),
    tpl: rec.tpl || '',
    preset: rec.preset || '',
    shell: rec.shell || '',
    content: rec.content || {},
    bind: rec.bind || {},
    blocks: rec.blocks || [],
    floors: rec.floors || [],
    style: rec.style || {},
    span: rec.span || 100,
    tags: rec.tags || [],
    note: rec.note || '',
    source: rec.source || 'manual',
    sourceLabel: SOURCES[rec.source] || rec.source || '手工新建',
    from: rec.from || {},
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    version: rec.version || 1
  };
}

function metaPayload() {
  return { groups: groupMap(), sources: SOURCES };
}

function listComplib(filter) {
  const f = filter && typeof filter === 'object' ? filter : {};
  const group = String(f.group || '').trim();
  const kind = String(f.kind || '').trim();
  const q = String(f.q || '').trim().toLowerCase();
  const tag = String(f.tag || '').trim();
  let items = readIndex().items.slice();

  if (group && group !== 'all') items = items.filter(function (r) { return naturalGroup(r) === group; });
  if (kind && kind !== 'all') items = items.filter(function (r) { return r.kind === kind; });
  if (tag) items = items.filter(function (r) { return (r.tags || []).indexOf(tag) >= 0; });
  if (q) {
    items = items.filter(function (r) {
      const g = naturalGroup(r);
      const hay = [
        r.name, g, groupLabel(g), r.tpl, r.preset, r.note,
        (r.tags || []).join(' '), SOURCES[r.source]
      ].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  items.sort(function (a, b) {
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
  return items.map(publicRecord);
}

function getComplib(id) {
  const key = String(id || '').trim();
  const rec = readIndex().items.find(function (x) { return x.id === key; });
  return rec ? publicRecord(rec) : null;
}

function countByGroup() {
  const items = readIndex().items;
  const out = {};
  readGroupLabels().forEach(function (k) { out[k] = 0; });
  items.forEach(function (r) { const g = naturalGroup(r); out[g] = (out[g] || 0) + 1; });
  return out;
}

/* ------------------------------ 对外写接口 ------------------------------ */

function createComplib(input) {
  const idx = readIndex();
  if (idx.items.length >= 500) {
    const err = new Error('组件库条目已达上限（500），请先清理不用的组件');
    err.code = 'LIMIT';
    throw err;
  }
  const rec = normalizeRecord(input, null);
  if (rec.group) addGroup(rec.group);
  rec.id = uniqueId(idx);
  idx.items.push(rec);
  writeIndex(idx);
  return { record: publicRecord(rec), created: true };
}

function updateComplib(id, patch) {
  const key = normalizeId(id) || String(id || '').trim();
  const idx = readIndex();
  const i = idx.items.findIndex(function (x) { return x.id === key; });
  if (i < 0) return null;
  const prev = idx.items[i];
  const next = normalizeRecord(Object.assign({}, prev, patch || {}), prev);
  if (next.group) addGroup(next.group);
  next.id = prev.id;
  next.version = Math.max(1, Number(prev.version) || 1) + 1;
  idx.items[i] = next;
  writeIndex(idx);
  return publicRecord(next);
}

function deleteComplib(id) {
  const key = String(id || '').trim();
  const idx = readIndex();
  const i = idx.items.findIndex(function (x) { return x.id === key; });
  if (i < 0) return false;
  idx.items.splice(i, 1);
  writeIndex(idx);
  return true;
}

function duplicateComplib(id, name) {
  const key = String(id || '').trim();
  const idx = readIndex();
  const src = idx.items.find(function (x) { return x.id === key; });
  if (!src) return null;
  const rec = normalizeRecord({
    kind: src.kind,
    name: String(name || '').trim() || (src.name + ' 副本'),
    group: src.group,
    tpl: src.tpl,
    preset: src.preset,
    shell: src.shell,
    content: src.content,
    bind: src.bind,
    style: src.style,
    blocks: src.blocks,
    floors: src.floors,
    span: src.span,
    tags: src.tags,
    note: src.note,
    source: 'manual',
    from: { copiedFrom: src.id }
  }, null);
  rec.id = uniqueId(idx);
  idx.items.push(rec);
  writeIndex(idx);
  return publicRecord(rec);
}

function importMany(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(function (item) {
    try { out.push(createComplib(item).record); } catch (e) { /* 单条失败不阻断 */ }
  });
  return out;
}

/* --------------------------- 图片素材 → 组件 --------------------------- */

function numOf(v) {
  const n = parseFloat(String(v == null ? '' : v).replace(/[%,，\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function toBench(value, unit) {
  return String(value == null ? '' : value) + (unit || '');
}

// 历史图表 comp → PushTpl 组件（bar/hbar/line/area/pie/doughnut）
function compToBlock(comp, fallbackTitle) {
  const c = comp && typeof comp === 'object' ? comp : {};
  const type = String(c.type || 'bar');
  const rowsIn = Array.isArray(c.rows) ? c.rows : [];
  const cols = Array.isArray(c.columns) && c.columns.length ? c.columns : [{ key: 'c0', label: '分类' }, { key: 'c1', label: '数值' }];
  const xKey = String(c.xKey || cols[0].key);
  const seriesKeys = Array.isArray(c.series) && c.series.length ? c.series : [cols[1] ? cols[1].key : 'c1'];
  const title = String(c.title || fallbackTitle || '').trim();
  const style = c.style && typeof c.style === 'object' ? c.style : {};
  const unit = String(style.unit || (style.percent ? '%' : '') || '').trim();

  if (type === 'pie' || type === 'doughnut') {
    const sk = seriesKeys[0];
    return {
      tpl: 'chart-donut',
      content: {
        title: title,
        rows: rowsIn.slice(0, 12).map(function (r) {
          return { name: String(r[xKey] == null ? '' : r[xKey]), value: numOf(r[sk]) };
        }),
        callouts: [],
        h: 520
      }
    };
  }

  const isLine = type === 'line' || type === 'area';
  const isHoriz = type === 'hbar';
  const labels = seriesKeys.map(function (k) {
    const col = cols.find(function (x) { return x.key === k; });
    return col && col.label ? String(col.label) : String(k);
  });
  const rows = rowsIn.slice(0, 24).map(function (r) {
    return {
      name: String(r[xKey] == null ? '' : r[xKey]),
      values: seriesKeys.map(function (k) { return numOf(r[k]); }),
      note: ''
    };
  });
  return {
    tpl: isLine ? 'chart-line' : 'chart-bar',
    content: isLine
      ? { title: title, unit: unit, series: labels, rows: rows, h: 420 }
      : { title: title, unit: unit || '%', series: labels, rows: rows, cols_note: '',
          horizontal: isHoriz ? 1 : 0, style: 'label', tri: '',
          colors: Array.isArray(style.colors) ? style.colors : [], h: 440 }
  };
}

function textToBlock(b) {
  const text = String(b && b.text != null ? b.text : '').trim();
  if (!text) return null;
  const fs2 = Number(b && b.fontSize) || 0;
  if (fs2 >= 30) return { tpl: 'heading-xl', content: { text: text } };
  if (fs2 >= 22) return { tpl: 'heading-l', content: { kicker: '', text: text } };
  return { tpl: 'text-body', content: { text: text } };
}

/* ---------------- 图片 AI 解析 → 自由画布元素（可改字/色/样式，且天然可绑 Wind） ---------------- */

const EL_TYPES = ['text', 'num', 'tag', 'bar', 'line', 'img'];
const EL_FONTS = ['yahei', 'pingfang', 'song', 'kai', 'mono'];
const EL_WEIGHTS = [400, 500, 600, 700, 800];
const EL_ALIGNS = ['left', 'center', 'right'];

function numClamp(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function hexPick(v, def) {
  const s = String(v == null ? '' : v).trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : def;
}

function sanitizeElements(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  input.slice(0, 40).forEach(function (raw) {
    if (!raw || typeof raw !== 'object') return;
    const t = EL_TYPES.indexOf(String(raw.t || '')) >= 0 ? String(raw.t) : 'text';
    const e = { t: t };
    if (raw.v != null) e.v = String(raw.v).slice(0, 800);
    if (t === 'img') {
      e.src = String(raw.src || '').slice(0, 2000);
      e.alt = String(raw.alt || '').slice(0, 200);
      e.radius = numClamp(raw.radius, 0, 40, 12);
    }
    if (t === 'bar') {
      e.n = numClamp(raw.n, 0, 100, 60);
      e.color = hexPick(raw.color, '#4A90E2');
    }
    if (t === 'line') {
      e.thick = numClamp(raw.thick, 1, 12, 2);
      e.color = hexPick(raw.color, '#E4E8EF');
      if (raw.dashed) e.dashed = true;
    }
    if (t === 'text' || t === 'num' || t === 'tag') {
      e.size = numClamp(raw.size, 10, 180, t === 'num' ? 64 : (t === 'tag' ? 17 : 30));
      const wt = Number(raw.weight);
      e.weight = EL_WEIGHTS.indexOf(wt) >= 0 ? wt : (t === 'num' ? 800 : 600);
      const f = String(raw.font || '');
      if (EL_FONTS.indexOf(f) >= 0) e.font = f;
      e.color = hexPick(raw.color, t === 'num' ? '#E8453C' : (t === 'tag' ? '#3C6FB0' : '#1F2329'));
      if (t === 'text') {
        e.lh = numClamp(raw.lh, 1, 3, 1.55);
        if (raw.pad != null) e.pad = numClamp(raw.pad, 0, 64, 0);
        if (raw.radius != null) e.radius = numClamp(raw.radius, 0, 40, 0);
      }
      if (t === 'tag') e.radius = numClamp(raw.radius, 0, 999, 999);
    }
    const bg = hexPick(raw.bg, '');
    if (bg && t !== 'num' && t !== 'line') e.bg = bg;
    e.align = EL_ALIGNS.indexOf(String(raw.align || '')) >= 0 ? String(raw.align) : 'left';
    e.w = numClamp(raw.w, 10, 100, 100);
    if (t !== 'line' && t !== 'img' && !String(e.v || '').trim()) return;
    out.push(e);
  });
  return out;
}

function elementsToBlock(b) {
  const els = sanitizeElements(b && b.elements);
  if (!els.length) return null;
  return {
    tpl: 'free-canvas',
    span: 100,
    content: {
      pad: numClamp(b.pad, 0, 64, 24),
      gap: numClamp(b.gap, 0, 48, 12),
      bg: hexPick(b.bg, ''),
      radius: numClamp(b.radius, 0, 40, 16),
      elements: els
    }
  };
}

// editable（canvas / chart / text）→ 组件库条目
function editableToItem(editable, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const name = String(o.name || '').trim();
  const ed = editable && typeof editable === 'object' ? editable : null;
  if (!ed) return null;

  if (ed.kind === 'chart' && ed.comp) {
    const block = compToBlock(ed.comp, name);
    return {
      kind: 'block',
      name: name || block.tpl,
      group: '',
      tpl: block.tpl,
      content: block.content,
      span: 100,
      tags: o.tags || [],
      note: o.note || '',
      source: 'asset',
      from: o.from || {}
    };
  }

  if (ed.kind === 'text' && ed.layer) {
    const items = Array.isArray(ed.layer.items) ? ed.layer.items : [];
    const text = items.map(function (x) { return String(x.text || ''); }).filter(Boolean).join('\n');
    const block = textToBlock({ text: text, fontSize: items.length ? items[0].fontSize : 16 });
    if (!block) return null;
    return {
      kind: 'block',
      name: name || block.tpl,
      group: '',
      tpl: block.tpl,
      content: block.content,
      span: 100,
      tags: o.tags || [],
      note: o.note || '',
      source: 'asset',
      from: o.from || {}
    };
  }

  if (ed.kind === 'canvas') {
    const src = Array.isArray(ed.blocks) ? ed.blocks : [];
    const blocks = [];
    src.forEach(function (b) {
      if (!b || typeof b !== 'object') return;
      if (b.type === 'chart' && b.comp) {
        const conv = compToBlock(b.comp, '');
        blocks.push({ tpl: conv.tpl, span: 100, content: conv.content });
      } else if (b.type === 'elements') {
        const conv = elementsToBlock(b);
        if (conv) blocks.push(conv);
      } else if (b.type === 'text') {
        const conv = textToBlock(b);
        if (conv) blocks.push({ tpl: conv.tpl, span: 100, content: conv.content });
      } else if (b.type === 'icon' && (b.src || b.dataUrl)) {
        blocks.push({ tpl: 'image-free', span: 100, content: { src: String(b.src || b.dataUrl), alt: String(b.alt || '配图') } });
      }
    });
    if (!blocks.length) return null;
    if (o.asBlock && blocks.length === 1) {
      const one = blocks[0];
      return {
        kind: 'block',
        name: name || 'AI 组件',
        group: '',
        tpl: one.tpl,
        content: one.content,
        span: one.span || 100,
        tags: o.tags || [],
        note: o.note || '',
        source: 'asset',
        from: o.from || {}
      };
    }
    return {
      kind: 'floor',
      name: name || '图片转版式',
      group: '',
      preset: 'blank',
      shell: 'floor-card',
      blocks: blocks,
      tags: o.tags || [],
      note: o.note || '',
      source: 'asset',
      from: o.from || {}
    };
  }

  return null;
}

module.exports = {
  COMPLIB_DIR,
  INDEX_FILE,
  GROUPS_FILE,
  SOURCES,
  groupMap,
  addGroup,
  removeGroup,
  groupLabel,
  ensureStore,
  metaPayload,
  listComplib,
  getComplib,
  countByGroup,
  createComplib,
  updateComplib,
  deleteComplib,
  duplicateComplib,
  importMany,
  editableToItem,
  compToBlock,
  elementsToBlock,
  sanitizeElements
};
