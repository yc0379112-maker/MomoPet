// 产品模板库：盘点、导入解析、保存、版本、体检。
// 模板独立存放在 templates/ 目录，不写进代码，也不写进 settings.json。

const fs = require('fs');
const path = require('path');

const ROOT = require('./root').ROOT;
const store = require('./db/docstore');
const TEMPLATES_DIR = path.join(ROOT, 'templates');
const INDEX_FILE = path.join(TEMPLATES_DIR, 'index.json');

const CIRCLES = [
  { id: 'common', label: '通用留存', desc: '不区分圈层的通用口径' },
  { id: 'short', label: '短期赎回（<3月，高危未卖）', desc: '先稳情绪，再给不急着卖的依据' },
  { id: 'midBreakeven', label: '中期回本（3-12月，微亏转盈）', desc: '强调成本已被摊薄，避免刚回本就卖' },
  { id: 'midProfit', label: '中期兑现（3-12月，正收益扩大）', desc: '给继续持有与分批兑现的边界' },
  { id: 'long', label: '长期解套（>12月，盈利回暖）', desc: '强调长期逻辑与解套后的持有价值' },
  { id: 'sellClick', label: '点击卖出（7天内点过卖出）', desc: '低阻力动作，先降低一次性卖出冲动' },
];

const DEFAULT_LIMITS = { mainTitle: 15, summary: 56, tag: 4 };
const DEFAULT_COUNTS = { floor1Min: 2, floor2Min: 1, floor3: 2 };

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function atomicWrite(file, data) {
  store.write(file, data);
}

function readJson(file, fallback) {
  return store.read(file, fallback);
}

function safeId(input) {
  const s = String(input || '').trim().toLowerCase();
  const id = s.replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return id || 'tpl-' + Date.now().toString(36);
}

function nowText() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function circleLabels() {
  return CIRCLES.reduce((acc, c) => {
    acc[c.id] = c.label;
    return acc;
  }, {});
}

function emptyCircles() {
  const out = {};
  CIRCLES.forEach((c) => {
    out[c.id] = { label: c.label, tone: c.desc, actionTitle: '您可以怎么做？', actionTemplate: '' };
  });
  return out;
}

function normalizeTemplate(input, base) {
  const tpl = Object.assign({}, base || {}, input || {});
  tpl.id = safeId(tpl.id || tpl.name || 'template');
  tpl.name = String(tpl.name || '').trim();
  tpl.target = String(tpl.target || '').trim();
  tpl.product = String(tpl.product || '').trim();
  tpl.windcode = String(tpl.windcode || '').trim();
  tpl.sector = String(tpl.sector || '').trim();
  tpl.status = ['ready', 'draft', 'missing'].includes(tpl.status) ? tpl.status : 'draft';
  tpl.version = Number(tpl.version) || 0;
  tpl.limits = Object.assign({}, DEFAULT_LIMITS, tpl.limits || {});
  tpl.counts = Object.assign({}, DEFAULT_COUNTS, tpl.counts || {});
  tpl.floors = Object.assign(
    {
      floor1Pattern: '近况分析 近期{标的}为何调整？',
      floor2Pattern: '后市展望 是否会继续调整？',
      floor3Pattern: '看好{标的}的两大理由',
    },
    tpl.floors || {}
  );
  tpl.riskPreset = tpl.riskPreset || 'index';
  tpl.riskText = String(tpl.riskText || '');
  tpl.sourceSuffix = tpl.sourceSuffix || '数据来源：wind，统计区间…';
  const labels = circleLabels();
  const circles = Object.assign({}, emptyCircles(), tpl.circles || {});
  Object.keys(circles).forEach((k) => {
    circles[k] = Object.assign({ label: labels[k] || k, tone: '', actionTitle: '您可以怎么做？', actionTemplate: '' }, circles[k]);
  });
  tpl.circles = circles;
  tpl.note = String(tpl.note || '');
  tpl.sourceFile = String(tpl.sourceFile || '');
  tpl.createdAt = tpl.createdAt || nowText();
  tpl.updatedAt = tpl.updatedAt || tpl.createdAt;
  return tpl;
}

function ensureStore() {
  ensureDir(TEMPLATES_DIR);
  store.ensure(INDEX_FILE, { version: 1, templates: [] });
}

function readIndex() {
  ensureStore();
  const idx = readJson(INDEX_FILE, { version: 1, templates: [] });
  if (!Array.isArray(idx.templates)) idx.templates = [];
  return idx;
}

function writeIndex(index) {
  atomicWrite(INDEX_FILE, { version: 1, templates: index.templates || [] });
}

function templateDir(id) {
  return path.join(TEMPLATES_DIR, safeId(id));
}

function indexPath(id) {
  return path.join(templateDir(id), 'template.json');
}

function listTemplates() {
  return readIndex()
    .templates.map((t) => Object.assign({}, t))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function listExamples(id) {
  const dir = path.join(templateDir(id), 'examples');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const item = readJson(path.join(dir, f), null);
      if (!item) return null;
      return Object.assign({ file: f }, item);
    })
    .filter(Boolean);
}

function getTemplate(id, opts = {}) {
  const file = indexPath(id);
  if (!fs.existsSync(file)) return null;
  const tpl = normalizeTemplate(readJson(file, {}), null);
  if (opts.withExamples) tpl.examples = listExamples(id);
  return tpl;
}

function indexEntry(tpl) {
  return {
    id: tpl.id,
    name: tpl.name,
    target: tpl.target,
    product: tpl.product,
    sector: tpl.sector,
    status: tpl.status,
    version: tpl.version,
    updatedAt: tpl.updatedAt,
    circles: Object.keys(tpl.circles || {}).filter((k) => (tpl.circles[k].actionTemplate || '').trim()).length,
  };
}

function upsertIndex(tpl) {
  const index = readIndex();
  const entry = indexEntry(tpl);
  const pos = index.templates.findIndex((t) => t.id === tpl.id);
  if (pos >= 0) index.templates[pos] = entry;
  else index.templates.push(entry);
  writeIndex(index);
}

function saveTemplate(id, input, opts = {}) {
  const existing = getTemplate(id);
  if (existing && opts.version != null && Number(opts.version) !== existing.version && !opts.force) {
    const err = new Error('模板已被更新（当前 v' + existing.version + '），请刷新后再保存');
    err.code = 'VERSION_CONFLICT';
    throw err;
  }
  const base = existing || {};
  const tpl = normalizeTemplate(Object.assign({}, input, { id: existing ? existing.id : id }), base);
  tpl.version = (existing ? existing.version : 0) + 1;
  tpl.updatedAt = nowText();
  if (!existing) tpl.createdAt = tpl.updatedAt;

  ensureDir(templateDir(tpl.id));
  ensureDir(path.join(templateDir(tpl.id), 'versions'));
  atomicWrite(indexPath(tpl.id), tpl);
  atomicWrite(path.join(templateDir(tpl.id), 'versions', 'v' + tpl.version + '.json'), tpl);
  upsertIndex(tpl);
  return tpl;
}

function archiveTemplate(id) {
  const idx = readIndex();
  const tpl = getTemplate(id);
  if (!tpl) throw new Error('模板不存在');
  tpl.status = 'missing';
  tpl.updatedAt = nowText();
  atomicWrite(indexPath(id), tpl);
  const entry = idx.templates.find((t) => t.id === tpl.id);
  if (entry) entry.status = 'missing';
  writeIndex(idx);
  return tpl;
}

function listVersions(id) {
  const dir = path.join(templateDir(id), 'versions');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^v\d+\.json$/.test(f))
    .map((f) => Number(f.replace(/\D/g, '')))
    .sort((a, b) => b - a);
}

function rollbackTemplate(id, version) {
  const v = Number(version);
  const file = path.join(templateDir(id), 'versions', 'v' + v + '.json');
  if (!fs.existsSync(file)) throw new Error('版本不存在：v' + v);
  const snapshot = readJson(file, null);
  return saveTemplate(id, snapshot, { force: true });
}

function addExample(id, example) {
  const tpl = getTemplate(id);
  if (!tpl) throw new Error('模板不存在');
  const circle = String(example.circle || 'common');
  const doc = example.doc || null;
  if (!doc || !doc.mainTitle) throw new Error('few-shot 缺少完整底稿（doc.mainTitle）');
  const dir = path.join(templateDir(id), 'examples');
  ensureDir(dir);
  const name = circle + '-' + Date.now().toString(36);
  atomicWrite(path.join(dir, name + '.json'), {
    circle,
    name: String(example.name || doc.mainTitle || name),
    addedAt: nowText(),
    doc,
  });
  return { file: name + '.json', circle };
}

/* ---------- 导入解析 ---------- */
const SECTION_RES = {
  title: /^留存配置底稿/,
  mainTitle: /^主标题$/,
  summary: /^简要说明/,
  tags: /^页面四角文案$/,
  action: /^您可以怎么做/,
  risk: /^风险提示$/,
};

function parseTags(lines) {
  const out = { lt: '', lb: '', rt: '', rb: '' };
  const re = /左侧上方[：:]\s*(.*?)(?:\s{2,}|$)|\s*左侧下方[：:]\s*(.*?)(?:\s{2,}|$)|\s*右侧上方[：:]\s*(.*?)(?:\s{2,}|$)|\s*右侧下方[：:]\s*(.*?)(?:\s{2,}|$)/g;
  String(lines || '').split(/\r?\n/).forEach((line) => {
    const reLine = new RegExp(re.source, 'g');
    let m;
    while ((m = reLine.exec(line))) {
      if (m[1] != null) out.lt = m[1].trim();
      if (m[2] != null) out.lb = m[2].trim();
      if (m[3] != null) out.rt = m[3].trim();
      if (m[4] != null) out.rb = m[4].trim();
    }
  });
  return out;
}

// 解析用：判断一行是否是某个栏目的标题（遇到即切换区块）
function isSectionStart(line) {
  return (
    /^留存配置底稿/.test(line) ||
    /^主标题$/.test(line) ||
    /^简要说明/.test(line) ||
    /^页面四角文案$/.test(line) ||
    /^近况分析/.test(line) ||
    /^后市展望/.test(line) ||
    /^看好.*(两大理由|理由)/.test(line) ||
    /^您可以怎么做[？?]?\s*$/.test(line) ||
    /^风险提示\s*$/.test(line)
  );
}

function sectionLines(lines, startIdx) {
  const out = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (isSectionStart(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

function joinText(a, b) {
  const x = String(a || '').trim();
  const y = String(b || '').trim();
  if (!x) return y;
  if (!y) return x;
  return x + y;
}

function parseFloor1(block, heading) {
  const subMatch = block.find((l) => /^原因来自/.test(l)) || '';
  const items = [];
  let cur = null;
  block.forEach((line) => {
    if (/^原因来自/.test(line)) return;
    const num = /^\d+[）).、]\s*(.*)$/.exec(line);
    if (num) {
      cur = { label: num[1].trim(), text: '' };
      items.push(cur);
      return;
    }
    if (cur) cur.text = joinText(cur.text, line);
  });
  return {
    heading,
    subheading: subMatch,
    items: items.filter((it) => it.text),
  };
}

function parseFloor2(block, heading) {
  return {
    heading,
    items: block
      .filter((l) => !isSectionStart(l))
      .map((l) => ({ label: '', text: l })),
  };
}

function parseFloor3(block, heading) {
  const items = [];
  let cur = null;
  block.forEach((line) => {
    if (/^\d+[）).、]\s*$/.test(line)) {
      cur = { label: '', text: '', source: '' };
      items.push(cur);
      return;
    }
    if (/^数据来源/.test(line)) {
      if (cur) cur.source = joinText(cur.source, line);
      return;
    }
    const num = /^\d+[）).、]\s*(.*)$/.exec(line);
    if (num) {
      cur = { label: '', text: num[1].trim(), source: '' };
      items.push(cur);
      return;
    }
    if (cur) cur.text = joinText(cur.text, line);
  });
  return { heading, items: items.filter((it) => it.text) };
}

// 把导入文本还原成一篇可用于 few-shot 的底稿（尽量完整，缺失项留空）
function draftToDoc(draft, lines) {
  const mainTitle = String(draft.mainTitle || '').trim();
  const floor1Idx = lines.findIndex((l) => /^近况分析/.test(l) || /近期.*为何调整/.test(l));
  const floor2Idx = lines.findIndex((l) => /^后市展望/.test(l));
  const floor3Idx = lines.findIndex((l) => /^看好.*(两大理由|理由)/.test(l));
  if (!mainTitle || floor1Idx < 0) return null;

  const floor1 = parseFloor1(sectionLines(lines, floor1Idx), lines[floor1Idx]);
  const floor2 = floor2Idx >= 0 ? parseFloor2(sectionLines(lines, floor2Idx), lines[floor2Idx]) : { heading: '', items: [] };
  const floor3 = floor3Idx >= 0 ? parseFloor3(sectionLines(lines, floor3Idx), lines[floor3Idx]) : { heading: '', items: [] };
  if (!floor1.items.length) return null;

  return {
    title: draft.name || '',
    mainTitle,
    summary: String(draft.summary || '').trim(),
    tags: draft.tags || { lt: '', lb: '', rt: '', rb: '' },
    floor1,
    floor2,
    floor3,
    actionTitle: draft.actionTitle || '您可以怎么做？',
    actionText: String(draft.actionText || '').trim(),
    riskText: String(draft.riskText || '').trim(),
  };
}

function parseSource(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);

  const warnings = [];
  const draft = {
    name: '',
    target: '',
    product: '',
    windcode: '',
    sector: '',
    status: 'draft',
    floors: {},
    riskPreset: 'index',
    riskText: '',
    sourceSuffix: '',
    circles: {},
    note: '',
    sourceFile: '',
    raw: lines.join('\n'),
  };

  const after = (i) => (i + 1 < lines.length ? lines[i + 1] : '');

  lines.forEach((line, i) => {
    if (SECTION_RES.mainTitle.test(line)) draft.mainTitle = after(i);
    if (SECTION_RES.summary.test(line)) draft.summary = after(i);
    if (SECTION_RES.tags.test(line)) {
      const tagLines = [];
      for (let j = i + 1; j < lines.length && !isSectionStart(lines[j]); j++) tagLines.push(lines[j]);
      draft.tags = parseTags(tagLines.join('\n'));
    }
    if (/^(近况分析|后市展望)/.test(line)) {
      if (/近况分析/.test(line)) draft.floors.floor1Pattern = line;
      else draft.floors.floor2Pattern = line;
    }
    if (/^看好.*(两大理由|理由)/.test(line)) draft.floors.floor3Pattern = line;
    if (/近期.*为何调整/.test(line)) draft.floors.floor1Pattern = line;
    if (/^您可以怎么做[？?]?$/.test(line)) {
      draft.actionTitle = line;
      const next = after(i);
      if (next && !SECTION_RES.risk.test(next)) draft.actionText = next;
      const idx = lines.findIndex((l) => SECTION_RES.risk.test(l));
      if (idx > i && !draft.actionText) draft.actionText = lines.slice(i + 1, idx).join('');
    }
    if (SECTION_RES.risk.test(line)) {
      draft.riskText = lines.slice(i + 1).join('\n');
    }
    if (/^(标的|指数)[：:]\s*/.test(line)) draft.target = line.replace(/^(标的|指数)[：:]\s*/, '').trim();
    if (/^(产品|产品名称)[：:]\s*/.test(line)) draft.product = line.replace(/^(产品|产品名称)[：:]\s*/, '').trim();
  });

  const first = lines[0] || '';
  if (first.startsWith('留存配置底稿')) {
    const short = first.replace('留存配置底稿-', '').trim();
    draft.name = short || '';
    if (!draft.product) draft.product = short || '';
  }

  draft.floors = Object.assign(
    {
      floor1Pattern: '近况分析 近期{标的}为何调整？',
      floor2Pattern: '后市展望 是否会继续调整？',
      floor3Pattern: '看好{标的}的两大理由',
    },
    draft.floors
  );

  if (!draft.target) {
    const m1 = String(draft.floors.floor1Pattern || '').match(/近期(.+?)为何/);
    const m3 = String(draft.floors.floor3Pattern || '').match(/看好(.+?)的?两大理由/);
    const mt = String(draft.mainTitle || '').match(/^(.+?)(?:为何|为什么)/);
    draft.target = (m1 && m1[1].trim()) || (m3 && m3[1].trim()) || (mt && mt[1].trim()) || '';
  }

  if (!draft.mainTitle) warnings.push('未识别到主标题，需手工填写');
  if (!draft.target) warnings.push('未识别到标的，需手工填写');
  if (!draft.riskText) warnings.push('未识别到风险提示，需手工粘贴');
  if (!draft.floors.floor1Pattern) warnings.push('未识别到楼层一句式，已用默认句式');

  draft.limits = Object.assign({}, DEFAULT_LIMITS);
  draft.counts = Object.assign({}, DEFAULT_COUNTS);

  const doc = draftToDoc(draft, lines);
  if (!doc) warnings.push('未还原出完整底稿，保存后请在「文案」页把样稿存为示例');
  else if (!doc.floor3.items.length) warnings.push('楼层三未解析出条目，请校对');
  else if (doc.floor3.items.some((it) => !it.source)) warnings.push('楼层三有条目缺数据来源，请校对');

  return { draft, warnings, raw: lines.join('\n'), doc };
}

async function parseDocxBuffer(buffer) {
  const mammoth = require('mammoth');
  const result = await mammoth.extractRawText({ buffer });
  return String(result.value || '');
}

/* ---------- 模板体检 ---------- */
function validateTemplate(tpl) {
  const t = normalizeTemplate(tpl, null);
  const rows = [];
  const add = (id, pass, note) => rows.push({ id, pass: !!pass, note });

  add('T-1', !!(t.name && t.target), `产品名「${t.name || '空'}」，标的「${t.target || '空'}」`);
  const f1 = /近况分析/.test(t.floors.floor1Pattern);
  const f2 = /后市展望/.test(t.floors.floor2Pattern);
  const f3 = /(两大理由|理由)/.test(t.floors.floor3Pattern);
  add('T-2', f1 && f2 && f3, `楼层句式 一${f1 ? '有' : '缺'} 二${f2 ? '有' : '缺'} 三${f3 ? '有' : '缺'}`);
  add('T-3', t.riskText.length >= 150 && /风险提示/.test(t.riskText) && /不构成/.test(t.riskText),
    `风险提示 ${t.riskText.length} 字，${/风险提示/.test(t.riskText) ? '含' : '缺'}「风险提示」，${/不构成/.test(t.riskText) ? '含' : '缺'}「不构成」`);
  add('T-4', t.limits.mainTitle > 0 && t.limits.summary > 0 && t.limits.tag > 0,
    `字数上限 主标题${t.limits.mainTitle} 摘要${t.limits.summary} 四角${t.limits.tag}`);
  const filled = CIRCLES.filter((c) => (t.circles[c.id].actionTemplate || '').trim()).length;
  add('T-5', filled >= 1, `${filled}/${CIRCLES.length} 个圈层已配置行动卡口径`);
  const examples = listExamples(t.id);
  add('T-6', examples.length >= 1, `few-shot ${examples.length} 篇`);

  const failures = rows.filter((r) => !r.pass);
  return {
    ok: failures.length === 0,
    rows,
    failures,
    text: rows.map((r) => `EVIDENCE ${r.id} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.note}`).join('\n'),
  };
}

/* ---------- 迁入内置示例 ---------- */
function migrateExamples(EXAMPLES, RISK_PRESETS) {
  ensureStore();
  const index = readIndex();
  if (index.templates.length) return { migrated: 0 };
  const defs = [
    { id: 'hs300', key: '300', name: '沪深300留存模板', target: '沪深300', sector: '宽基底仓', riskPreset: 'index' },
    { id: 'zz500', key: '500', name: '中证500留存模板', target: '中证500', sector: '宽基底仓', riskPreset: 'enhanced500' },
    { id: 'zz1000', key: '1000', name: '中证1000留存模板', target: '中证1000', sector: '宽基底仓', riskPreset: 'index' },
    { id: 'kc', key: '科创', name: '科创综指留存模板', target: '科创综指', sector: '科创成长', riskPreset: 'star' },
  ];
  let migrated = 0;
  defs.forEach((d) => {
    const ex = EXAMPLES[d.key];
    if (!ex) return;
    const circles = emptyCircles();
    circles.common.actionTemplate = ex.actionText || '';
    const tpl = normalizeTemplate({
      id: d.id,
      name: d.name,
      target: d.target,
      sector: d.sector,
      status: 'ready',
      riskPreset: d.riskPreset,
      riskText: ex.riskText || RISK_PRESETS[d.riskPreset] || '',
      floors: {
        floor1Pattern: (ex.floor1 || {}).heading || '近况分析 近期{标的}为何调整？',
        floor2Pattern: (ex.floor2 || {}).heading || '后市展望 是否会继续调整？',
        floor3Pattern: (ex.floor3 || {}).heading || '看好{标的}的两大理由',
      },
      circles,
      note: '由内置示例迁入，可继续补充各圈层口径',
      sourceFile: '内置示例',
    }, null);
    tpl.version = 1;
    atomicWrite(indexPath(tpl.id), tpl);
    atomicWrite(path.join(templateDir(tpl.id), 'versions', 'v1.json'), tpl);
    ensureDir(path.join(templateDir(tpl.id), 'examples'));
    atomicWrite(path.join(templateDir(tpl.id), 'examples', 'common.json'), {
      circle: 'common',
      name: ex.mainTitle || d.name,
      addedAt: nowText(),
      doc: ex,
    });
    upsertIndex(tpl);
    migrated++;
  });
  return { migrated };
}

/* ---------- 提示词片段 ---------- */
function circleLabelById(id) {
  const c = CIRCLES.find((x) => x.id === id || x.label === id);
  return c ? c.label : id;
}

function buildTemplateGuide(tpl, circle) {
  if (!tpl) return '';
  const c = Object.keys(tpl.circles || {}).find(
    (k) => tpl.circles[k].label === circle || k === circle || tpl.circles[k].label === circleLabelById(circle)
  ) || 'common';
  const cc = (tpl.circles || {})[c] || {};
  return `【产品模板固定件（不得改写）】
产品：${tpl.name || '（未命名）'}
标的：${tpl.target || '（未填）'}
板块：${tpl.sector || '（未填）'}
楼层一标题句式：${tpl.floors.floor1Pattern}
楼层二标题句式：${tpl.floors.floor2Pattern}
楼层三标题句式：${tpl.floors.floor3Pattern}
数据来源后缀：${tpl.sourceSuffix}
【圈层口径（${circle || cc.label || '通用留存'}）】
语气：${cc.tone || '按圈层特征撰写'}
行动卡标题：${cc.actionTitle || '您可以怎么做？'}
行动卡模板：${cc.actionTemplate || '按圈层给出一个可执行的下一步'}
【风险提示（逐字使用，不得增删改）】
${tpl.riskText || '（模板未配置，使用系统预设）'}`;
}

module.exports = {
  TEMPLATES_DIR,
  CIRCLES,
  DEFAULT_LIMITS,
  DEFAULT_COUNTS,
  ensureStore,
  listTemplates,
  getTemplate,
  saveTemplate,
  archiveTemplate,
  listVersions,
  rollbackTemplate,
  addExample,
  listExamples,
  parseSource,
  parseDocxBuffer,
  validateTemplate,
  migrateExamples,
  buildTemplateGuide,
  circleLabelById,
  safeId,
};
