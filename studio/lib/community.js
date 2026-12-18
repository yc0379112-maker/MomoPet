// 社区 · 社区文章：按栏目归档文章，并对栏目内「全部已分析文章」做整体归纳，
// 输出「共性写法 + 单篇差异 + 本次新增」三段式栏目策略，辅助新文章生成。
// 关键在于：不做逐篇增量累加，每次重建都基于全量文章重新聚类，同义概念自动合并。
// 数据独立存放在 community/ 目录，不写进 settings.json。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ST = require('./strategy');

const ROOT = require('./root').ROOT;
const store = require('./db/docstore');
const COMMUNITY_DIR = path.join(ROOT, 'community');
const INDEX_FILE = path.join(COMMUNITY_DIR, 'index.json');
const ARTICLES_DIR = path.join(COMMUNITY_DIR, 'articles');
const PROFILES_DIR = path.join(COMMUNITY_DIR, 'profiles');
const IMAGES_DIR = path.join(COMMUNITY_DIR, 'images');

// ---------- 市场情境分类（用户提到的「怎么写」维度） ----------
const SCENES = [
  { key: 'market_up', label: '市场走强·上涨', hint: '大盘或板块整体上涨、普涨行情怎么写' },
  { key: 'market_down', label: '市场走弱·下跌', hint: '大盘或板块下跌、调整行情怎么写' },
  { key: 'big_up', label: '大幅上涨', hint: '指数/板块出现明显大涨时怎么写' },
  { key: 'big_down', label: '大幅下跌', hint: '指数/板块出现明显大跌时怎么写' },
  { key: 'range', label: '市场震荡', hint: '横盘、反复洗盘、方向不明时怎么写' },
  { key: 'involves_market', label: '涉及市场', hint: '文中涉及大盘、宏观、市场环境的表述怎么写' },
  { key: 'outlook', label: '展望未来', hint: '对后市、下阶段给出观点与预期怎么写' },
  { key: 'product_intro', label: '产品介绍', hint: '讲清不同产品是什么、适合谁、怎么投' },
  { key: 'other', label: '其他', hint: '不属于以上情境的其他内容' },
].map((s) => ({ ...s, trigger: (ST.SCENE_READER[s.key] || {}).trigger || '' }));

const SCENE_KEYS = SCENES.map((s) => s.key);
const SCENE_LABEL = SCENES.reduce((m, s) => { m[s.key] = s.label; return m; }, {});

// ---------- 心理学 / 行为金融学手法库（固定参考，供策略展示与生成提示） ----------
const PSYCHOLOGY = [
  { name: '损失厌恶', scene: 'market_down / big_down', bias: '亏损带来的痛苦约为等额收益快乐的 2 倍', tactic: '先共情情绪，再锚定长期；用长期视角稀释短期痛感，避免渲染恐慌' },
  { name: '处置效应', scene: 'market_up', bias: '倾向于过早卖出盈利、过久持有亏损', tactic: '上涨时提示纪律与再平衡，而不是一味追涨' },
  { name: '近因效应', scene: 'big_up / big_down', bias: '把最近的表现线性外推成常态', tactic: '用更长的历史区间数据打破「最近=永远」' },
  { name: '过度自信', scene: 'big_up', bias: '行情好时高估自己的判断与择时能力', tactic: '给行情降温，强调分散与定投纪律' },
  { name: '羊群效应', scene: 'big_up / big_down', bias: '跟随大众行为、放弃独立判断', tactic: '引导回到自身目标与风险承受力' },
  { name: 'FOMO 错失恐惧', scene: 'big_up', bias: '害怕踏空而冲动追高', tactic: '提供分批/定投这类合规上车方式，降低决策压力' },
  { name: '不确定性厌恶', scene: 'range', bias: '对模糊不确定的厌恶高于对确定损失', tactic: '把不确定拆成可执行的小步骤（定投、目标日期）' },
  { name: '现时偏好·双曲贴现', scene: 'outlook', bias: '高估眼前收益、低估未来收益', tactic: '把长期收益具象化为可感知的场景' },
  { name: '锚定效应', scene: 'involves_market', bias: '过度依赖第一个接触的数字（成本价、前期高点）', tactic: '引导关注基本面和目标，而非单一锚点' },
  { name: '心理账户', scene: 'product_intro', bias: '按资金来源分账户，影响风险偏好', tactic: '用「闲钱投资」「长期不用」等话术帮助合理配置' },
  { name: '损失框架', scene: 'market_down', bias: '同样结果表述为损失比表述为收益更打动人', tactic: '把「回撤」表述为「机会在积累」，正向重构' },
  { name: '从众安全感', scene: 'range', bias: '不确定时更信赖群体共识', tactic: '用「很多长期投资者都在做定投」类比降低孤独感' },
];

/* ---------- 同义概念归一：科技 / 科技板块 / 科技成长 / 成长 视为同一概念 ---------- */
const SYNONYM_GROUPS = [
  { canonical: '科技成长', variants: ['科技', '科技板块', '科技成长', '成长', '成长风格', '科技股', '成长股', '科技赛道', '硬科技', 'TMT', '泛科技', '科技主题', '成长主题'] },
  { canonical: '红利防御', variants: ['红利', '红利低波', '高股息', '股息', '红利策略', '红利板块', '防御', '防御性资产', '低波', '价值风格'] },
  { canonical: '宽基指数', variants: ['宽基', '宽基指数', '大盘', '大盘蓝筹', '综合指数', '全市场指数'] },
  { canonical: '沪深300', variants: ['沪深300', '沪深三百', '300指数', '沪深300指数'] },
  { canonical: '中证500', variants: ['中证500', '中证五百', '500指数', '中证500指数'] },
  { canonical: '中证1000', variants: ['中证1000', '1000指数', '中证1000指数'] },
  { canonical: '中证A500', variants: ['中证A500', 'A500', 'A500指数'] },
  { canonical: '债券固收', variants: ['债券', '债基', '固收', '纯债', '利率债', '信用债', '债券基金', '短债'] },
  { canonical: '主动权益', variants: ['主动权益', '主动基金', '权益基金', '主动管理', '权益类', '主动权益类'] },
  { canonical: '港股', variants: ['港股', '恒生', '恒生指数', '恒生科技', '港股通'] },
  { canonical: '美股', variants: ['美股', '纳指', '纳斯达克', '标普500', '标普', '道指'] },
  { canonical: '黄金', variants: ['黄金', '黄金ETF', '贵金属', '金价'] },
  { canonical: '消费', variants: ['消费', '大消费', '消费板块', '食品饮料', '白酒'] },
  { canonical: '医药', variants: ['医药', '医疗', '医药生物', '创新药', '生物医药', '医疗器械'] },
  { canonical: '新能源', variants: ['新能源', '锂电', '光伏', '储能', '新能源车', '电动车'] },
  { canonical: '军工', variants: ['军工', '国防军工', '军工板块'] },
  { canonical: '金融地产', variants: ['金融', '银行', '券商', '非银', '保险', '地产', '房地产'] },
  { canonical: '通用', variants: ['通用', '不限', '无特定产品', '全市场通用'] },
  /* 心理学手法：不同文章的叫法差异很大，先收敛到少数标准心理偏差，避免差异点堆成一片 */
  { canonical: '损失厌恶', variants: ['损失厌恶', '损失规避', '亏损厌恶', '损失厌恶心理'] },
  { canonical: '不确定性厌恶', variants: ['不确定性厌恶', '不确定性规避', '不确定性管理', '模糊厌恶'] },
  { canonical: '避险偏好', variants: ['避险偏好', '避险情绪', '避险心理', '避险需求'] },
  { canonical: '从众心理', variants: ['从众', '从众心理', '从众安全感', '从众效应', '羊群效应', '从众与板块轮动认知'] },
  { canonical: '短视偏差', variants: ['短视偏差', '短期反应与长期视角偏差', '现时偏好·双曲贴现', '双曲贴现', '现时偏好'] },
  { canonical: '追涨杀跌', variants: ['追涨杀跌', '追涨行为约束', '追涨', '追高'] },
  { canonical: '参照点效应', variants: ['参照点效应', '参照点与框架效应', '框架效应', '损失框架'] },
  { canonical: '注意力效应', variants: ['注意力效应', '注意力偏差', '近因效应'] },
  { canonical: '情绪传染', variants: ['情绪传染', '情绪感染', '情绪传染效应'] },
];

/* ---------- 写法要点归一：把同一层意思的不同表述收敛成标准要点 ----------
   w 为优先级权重：结构性要点（三点归因、审慎措辞、风险提示等）优先于零散细节，
   保证同一条写法只落到一个最能代表它的要点上。 */
const POINT_GROUPS = [
  { label: '三点式归因', w: 5, aliases: ['三点分述', '三点原因', '三点论据', '三点解读', '三点归因', '三个层面', '三个角度', '三个维度', '两点原因', '两点分析', '分点拆解', '分点归因', '分点论述', '三点'] },
  { label: '审慎措辞', w: 4, aliases: ['审慎', '谨慎', '或有所', '仍存', '一定程度上', '避免绝对', '避免将', '不绝对', '留有余地', '不确定表述', '不直接下判断'] },
  { label: '风险提示', w: 4, aliases: ['风险提示', '投资风险', '适当性', '风险承受能力', '风险意识', '风险边界', '不确定性或升温', '市场不确定性'] },
  { label: '非推介声明', w: 5, aliases: ['非基金宣传', '非投资建议', '不构成投资建议', '宣传推介材料', '不构成要约', '免责声明'] },
  { label: '不直接推介产品', w: 6, aliases: ['不直接推荐', '不直接引导', '不推介', '不推荐具体产品', '不荐产品'] },
  { label: '结论先行', w: 4, aliases: ['结论先行', '先给结论', '先下判断', '开门见山'] },
  { label: '条件式表述', w: 3, aliases: ['条件式', '观察指标', '观察变量', '观察线索', '能否延续', '需关注', '关注成交量', '后续观察', '如果'] },
  { label: '当日异动切入', w: 3, aliases: ['当日异动', '紧贴当日', '当日市场', '当日指数', '当日板块', '当日主要指数', '当日表现', '当日行情', '异动数据', '异动解读', '异动概述', '市场表现概述', '行情切入', '紧贴市场', '板块活跃', '活跃的市场现象', '市场现象切入'] },
  { label: '指数涨跌幅开场', w: 1, aliases: ['指数跌幅', '涨跌幅', '跌幅切入', '指数表现'] },
  { label: '多因素归因', w: 2, aliases: ['多因素', '共同作用', '交织', '叠加影响', '综合作用', '多重因素'] },
  { label: '原因拆解', w: 1, aliases: ['拆解', '归因', '原因分析', '解释可能', '驱动因素', '原因解读', '溯源'] },
  { label: '海外外部因素', w: 1, aliases: ['海外', '隔夜', '外围', '美股', '地缘', '外部扰动', '外部风险', '外部不确定性'] },
  { label: '资金面观察', w: 1, aliases: ['资金面', '资金风格', '资金结构', '资金行为', '资金调仓', '资金轮动', '资金偏好', '存量资金', '资金避险', '资金配置', '增量资金', '资金流向'] },
  { label: '政策面观察', w: 1, aliases: ['政策预期', '政策效果', '政策不确定', '政策面', '政策落地', '政策信号'] },
  { label: '基本面与产业景气', w: 1, aliases: ['基本面', '产业', '景气', '业绩', '盈利', '产业动态', '产业催化', '需求验证', '业务增长'] },
  { label: '情绪与风险偏好', w: 1, aliases: ['风险偏好', '情绪', '恐慌', '人气', '信心'] },
  { label: '板块轮动', w: 1, aliases: ['轮动', '风格切换', '结构性调整', '跷跷板'] },
  { label: '防御与韧性', w: 1, aliases: ['防御', '抗跌', '韧性', '避险资产', '安全边际'] },
  { label: '后市展望', w: 1, aliases: ['后市', '展望', '短期震荡', '后续走势', '修复'] },
  { label: '长期视角', w: 2, aliases: ['长期视角', '拉长视角', '长期投资', '长期持有', '拉长周期'] },
  { label: '配置建议', w: 2, aliases: ['配置建议', '操作建议', '行动建议', '资产配置', '定投'] },
  { label: '共情安抚', w: 2, aliases: ['共情', '理解投资者', '情绪安抚', '陪伴'] },
  { label: '数据支撑', w: 1, aliases: ['数据支撑', '用数据', '数据佐证', '列举数据', '量化'] },
  { label: '专业客观口吻', w: 1, aliases: ['第三人称', '专业距离', '客观', '资讯解读', '分析型', '中性'] },
  { label: '亲和口吻', w: 1, aliases: ['第一人称', '第二人称', '我们', '亲切', '口语化'] },
  { label: '合规边界', w: 1, aliases: ['合规', '边界清晰'] },
  { label: '结构清晰', w: 1, aliases: ['结构清晰', '条理', '层次分明', '分点'] },
  { label: '时效性', w: 1, aliases: ['时效'] },
  { label: '业绩兑现风险', w: 1, aliases: ['业绩兑现', '兑现风险'] },
  { label: '成交量与量能', w: 1, aliases: ['成交量', '量能', '缩量', '放量'] },
  { label: '估值与利率', w: 1, aliases: ['估值定价', '估值', '定价', '利率预期', '无风险利率', '利率'] },
  { label: '技术面', w: 1, aliases: ['技术面', '均线', '支撑位', '压力位'] },
];

const POINT_INDEX = (function () {
  const arr = [];
  POINT_GROUPS.forEach((g, gi) => {
    g.aliases.forEach((a) => {
      const k = normKey(a);
      if (k.length >= 2) arr.push({ key: k, label: g.label, alias: a, score: k.length + (g.w || 0), gi });
    });
  });
  arr.sort((a, b) => b.score - a.score || a.gi - b.gi);
  return arr;
})();

function normKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s\u3000·・\-—_/\\（）()【】\[\]「」“”"'‘’，,。.、:：;；!！?？+&]/g, '');
}

const CONCEPT_MAP = (function () {
  const m = new Map();
  SYNONYM_GROUPS.forEach((g) => {
    m.set(normKey(g.canonical), g.canonical);
    g.variants.forEach((v) => m.set(normKey(v), g.canonical));
  });
  return m;
})();

// 把任意写法收敛到统一概念名；命中不了返回空串
// 注意：只有「短名称」才参与概念归一，长句（写法描述）不做归一，避免把整句话误并成一个概念
function canonicalConcept(text) {
  const k = normKey(text);
  if (!k) return '';
  if (CONCEPT_MAP.has(k)) return CONCEPT_MAP.get(k);
  if (k.length > 12) return '';
  for (let i = 0; i < SYNONYM_GROUPS.length; i += 1) {
    const g = SYNONYM_GROUPS[i];
    const canon = normKey(g.canonical);
    if (k.length >= 3 && canon.includes(k)) return g.canonical;
    for (let j = 0; j < g.variants.length; j += 1) {
      const nv = normKey(g.variants[j]);
      if (nv.length >= 3 && k.includes(nv)) return g.canonical;
    }
  }
  return '';
}

// 把一句（可能很长的）写法描述归到某个标准「写法要点」；命中不了返回空串
function matchPoint(text) {
  const k = normKey(text);
  if (!k) return null;
  for (let i = 0; i < POINT_INDEX.length; i += 1) {
    const e = POINT_INDEX[i];
    if (k.includes(e.key)) return { label: e.label, alias: e.alias };
  }
  return null;
}

function tidy(s) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-•·*·\d.、)）(（]+/, '')
    .replace(/[。；;，,、]+$/, '')
    .trim()
    .slice(0, 200);
}

function bigrams(s) {
  const t = normKey(s);
  const set = new Set();
  if (t.length === 1) set.add(t);
  for (let i = 0; i < t.length - 1; i += 1) set.add(t.slice(i, i + 2));
  return set;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  a.forEach((x) => { if (b.has(x)) inter += 1; });
  return inter / (a.size + b.size - inter);
}

// 判断两条表达是否属于同一个概念（同义词 + 短词包含 + 字面相似度）
function sameConcept(a, b) {
  const ca = canonicalConcept(a);
  const cb = canonicalConcept(b);
  if (ca && cb && ca === cb) return true;
  const na = normKey(a);
  const nb = normKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (Math.min(na.length, nb.length) <= 8 && Math.min(na.length, nb.length) >= 2
    && (na.includes(nb) || nb.includes(na))) return true;
  return jaccard(bigrams(a), bigrams(b)) >= 0.62;
}

// 把同义/近义的条目聚成簇，记录覆盖文章数与所有原始写法
// 三级归一：同义概念（科技/成长）→ 标准写法要点（三点式归因/审慎措辞）→ 字面近似
function clusterConcepts(entries) {
  const clusters = [];
  (Array.isArray(entries) ? entries : []).forEach((it) => {
    const raw = tidy(it && it.text !== undefined ? it.text : it);
    if (!raw) return;
    const articleId = (it && it.articleId) || '';
    const canon = canonicalConcept(raw);
    const point = canon ? null : matchPoint(raw);
    const key = canon || (point ? point.label : '');
    let hit = null;
    for (let i = 0; i < clusters.length; i += 1) {
      const c = clusters[i];
      if (key) { if (c.canonical === key) { hit = c; break; } }
      else if (!c.canonical && sameConcept(c.label, raw)) { hit = c; break; }
    }
    if (!hit) {
      hit = { canonical: key, label: key || raw, count: 0, articles: new Set(), variants: new Set(), samples: [] };
      clusters.push(hit);
    }
    if (!key && raw !== hit.label && raw.length <= 16) hit.variants.add(raw);
    if (!key && raw.length > hit.label.length) hit.label = raw;
    if (canon && raw !== key && raw.length <= 16) hit.variants.add(raw);
    if (point && point.alias && point.alias !== key && point.alias.length <= 16) hit.variants.add(point.alias);
    if (key && hit.samples.length < 3 && !hit.samples.includes(raw)) hit.samples.push(raw);
    if (articleId && !hit.articles.has(articleId)) {
      hit.articles.add(articleId);
      hit.count += 1;
    }
  });
  return clusters;
}

function finalizeClusters(clusters, total, cap) {
  const list = (Array.isArray(clusters) ? clusters : [])
    .map((c) => ({
      text: c.canonical || c.label,
      canonical: c.canonical || '',
      count: c.count,
      ratio: total ? Math.round((c.count / total) * 100) / 100 : 0,
      variants: Array.from(c.variants).filter((v) => v !== (c.canonical || c.label)).slice(0, 6),
      samples: (c.samples || []).filter((v) => v !== (c.canonical || c.label)).slice(0, 3),
      sample: (c.samples && c.samples[0]) || '',
    }))
    .filter((x) => x.text)
    .sort((a, b) => b.count - a.count || a.text.length - b.text.length);
  return cap ? list.slice(0, cap) : list;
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

function newId(prefix) {
  return prefix + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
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

/* ---------- 存储骨架 ---------- */
function ensureStore() {
  ensureDir(COMMUNITY_DIR);
  ensureDir(ARTICLES_DIR);
  ensureDir(IMAGES_DIR);
  ensureDir(PROFILES_DIR);
  store.ensure(INDEX_FILE, { version: 1, columns: [], articles: [] });
}

function readIndex() {
  ensureStore();
  const idx = readJson(INDEX_FILE, { version: 1, columns: [], articles: [] });
  if (!Array.isArray(idx.columns)) idx.columns = [];
  if (!Array.isArray(idx.articles)) idx.articles = [];
  return idx;
}

function writeIndex(idx) {
  atomicWrite(INDEX_FILE, { version: 1, columns: idx.columns || [], articles: idx.articles || [] });
}

/* ---------- 栏目 ---------- */
function listColumns() {
  return readIndex().columns
    .map((c) => Object.assign({}, c))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

function getColumn(id) {
  return readIndex().columns.find((c) => c.id === String(id)) || null;
}

function createColumn(input = {}) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('请填写栏目名称');
  const idx = readIndex();
  if (idx.columns.some((c) => c.name === name)) throw new Error('该栏目已存在');
  const col = {
    id: newId('col'),
    name,
    desc: String(input.desc || '').trim(),
    articleCount: 0,
    analyzedCount: 0,
    createdAt: nowText(),
    updatedAt: nowText(),
  };
  idx.columns.push(col);
  writeIndex(idx);
  ensureProfile(col.id);
  return col;
}

function updateColumn(id, patch = {}) {
  const idx = readIndex();
  const col = idx.columns.find((c) => c.id === String(id));
  if (!col) throw new Error('栏目不存在');
  if (patch.name !== undefined) {
    const name = String(patch.name || '').trim();
    if (!name) throw new Error('栏目名称不能为空');
    if (idx.columns.some((c) => c.id !== col.id && c.name === name)) throw new Error('该栏目已存在');
    col.name = name;
  }
  if (patch.desc !== undefined) col.desc = String(patch.desc || '').trim();
  col.updatedAt = nowText();
  writeIndex(idx);
  return col;
}

function deleteColumn(id) {
  const idx = readIndex();
  const col = idx.columns.find((c) => c.id === String(id));
  if (!col) throw new Error('栏目不存在');
  const removed = idx.articles.filter((a) => a.columnId === col.id);
  removed.forEach((a) => {
    store.remove(path.join(ARTICLES_DIR, a.id + '.json'));
  });
  idx.articles = idx.articles.filter((a) => a.columnId !== col.id);
  idx.columns = idx.columns.filter((c) => c.id !== col.id);
  writeIndex(idx);
  store.remove(path.join(PROFILES_DIR, col.id + '.json'));
  store.remove(kbCacheFile(col.id));
  return { ok: true, removedArticles: removed.length };
}

/* ---------- 文章 ---------- */
function articleFile(id) {
  return path.join(ARTICLES_DIR, id + '.json');
}

function listArticles(filter = {}) {
  const columnId = String(filter.columnId || '').trim();
  return readIndex().articles
    .filter((a) => !columnId || a.columnId === columnId)
    .map((a) => Object.assign({}, a))
    .sort((a, b) => String(b.importedAt || '').localeCompare(String(a.importedAt || '')));
}

function getArticle(id) {
  return readJson(articleFile(String(id)), null);
}

function articleIndexEntry(a) {
  return {
    id: a.id,
    columnId: a.columnId,
    columnName: a.columnName,
    title: a.title,
    filename: a.filename,
    chars: a.chars,
    scene: a.scene || '',
    product: a.product || '',
    summary: a.summary || '',
    tags: a.tags || [],
    analyzed: !!a.analyzed,
    score: a.score && typeof a.score.total === 'number' ? a.score.total : null,
    grade: a.score && a.score.grade ? a.score.grade : '',
    scoredAt: a.scoredAt || '',
    importedAt: a.importedAt,
    updatedAt: a.updatedAt,
    imageCount: Array.isArray(a.images) ? a.images.length : 0,
    hasRich: !!(a.html && /<(span|img)\b/i.test(a.html)),
  };
}

function upsertIndexArticle(a) {
  const idx = readIndex();
  const entry = articleIndexEntry(a);
  const pos = idx.articles.findIndex((x) => x.id === a.id);
  if (pos >= 0) idx.articles[pos] = entry;
  else idx.articles.push(entry);
  const col = idx.columns.find((c) => c.id === a.columnId);
  if (col) {
    col.articleCount = idx.articles.filter((x) => x.columnId === col.id).length;
    col.analyzedCount = idx.articles.filter((x) => x.columnId === col.id && x.analyzed).length;
    col.updatedAt = nowText();
  }
  writeIndex(idx);
}

function deleteArticle(id) {
  const idx = readIndex();
  const entry = idx.articles.find((a) => a.id === String(id));
  if (!entry) throw new Error('文章不存在');
  const f = articleFile(entry.id);
  store.remove(f);
  try { fs.rmSync(path.join(IMAGES_DIR, String(entry.id).replace(/[^A-Za-z0-9_-]/g, '')), { recursive: true, force: true }); } catch (e) { /* ignore */ }
  idx.articles = idx.articles.filter((a) => a.id !== entry.id);
  const col = idx.columns.find((c) => c.id === entry.columnId);
  if (col) {
    col.articleCount = idx.articles.filter((x) => x.columnId === col.id).length;
    col.analyzedCount = idx.articles.filter((x) => x.columnId === col.id && x.analyzed).length;
  }
  writeIndex(idx);
  return { ok: true };
}

/* ---------- docx 解析：保留分段、加粗/颜色等样式与文档内图片 ---------- */
function escHtml(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeRunColor(c) {
  const s = String(c || '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,[^)]+)?\)$/i.test(s)) return s;
  return '';
}
function runsToHtml(block) {
  const fullText = String((block && block.text) || '');
  const runs = block && Array.isArray(block.runs) ? block.runs : [];
  if (!runs.length) return escHtml(fullText);
  let out = '';
  let covered = '';
  for (const r of runs) {
    if (!r) continue;
    const t = String(r.text === undefined || r.text === null ? '' : r.text);
    covered += t;
    if (!t) continue;
    let st = '';
    if (r.bold) st += 'font-weight:700;';
    if (r.italic) st += 'font-style:italic;';
    const col = safeRunColor(r.color);
    if (col) st += 'color:' + col + ';';
    if (r.underline) st += 'text-decoration:underline;';
    if (r.strike) st += 'text-decoration:line-through;';
    out += st ? '<span style="' + st + '">' + escHtml(t) + '</span>' : escHtml(t);
  }
  if (!out) return escHtml(fullText);
  if (covered.replace(/\s+/g, '') !== fullText.replace(/\s+/g, '')) return escHtml(fullText);
  return out;
}
function imageUrl(articleId, file) {
  return '/api/community/articles/' + encodeURIComponent(String(articleId || '')) + '/image/' + encodeURIComponent(String(file || ''));
}
function blocksToHtml(blocks, articleId) {
  const list = Array.isArray(blocks) ? blocks : [];
  return list.map((b) => {
    if (!b || typeof b !== 'object') return '';
    if (b.type === 'image') {
      return '<p style="margin:12px 0;text-align:center"><img src="' + imageUrl(articleId, b.file) + '" alt="' + escHtml(b.alt || '') + '" style="max-width:100%;height:auto;border-radius:6px"></p>';
    }
    const text = String(b.text || '');
    if (!text.trim()) return '';
    return '<p' + (b.level ? ' style="font-weight:700"' : '') + '>' + runsToHtml(b) + '</p>';
  }).filter(Boolean).join('\n');
}

async function parseDocxContent(buffer) {
  const CY = require('./chiying');
  const { tokens, warnings } = await CY.parseDocxRichTokens(buffer);
  const paragraphs = [];
  const blocks = [];
  const images = [];
  let imgSeq = 0;
  for (const tok of (tokens || [])) {
    if (!tok || typeof tok !== 'object') continue;
    if (tok.type === 'image') {
      const raw = String(tok.base64 || '').trim();
      if (!raw) continue;
      const buf = Buffer.from(raw, 'base64');
      if (!buf.length) continue;
      let ext = String(tok.ext || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (ext === 'jpeg') ext = 'jpg';
      if (!ext) ext = 'png';
      imgSeq += 1;
      const name = 'img-' + imgSeq + '.' + ext;
      const mime = ext === 'jpg' ? 'image/jpeg' : ('image/' + ext);
      images.push({ file: name, mime, buffer: buf });
      blocks.push({ type: 'image', file: name, mime });
      continue;
    }
    const text = String(tok.text === undefined || tok.text === null ? '' : tok.text).replace(/\u00a0/g, ' ').trim();
    if (!text) continue;
    paragraphs.push(text);
    const block = { type: 'paragraph', text };
    if (Array.isArray(tok.runs) && tok.runs.length) {
      block.runs = tok.runs.map((r) => {
        const o = { text: String((r && r.text) || '') };
        if (r && r.bold) o.bold = true;
        if (r && r.italic) o.italic = true;
        if (r && r.underline) o.underline = true;
        if (r && r.strike) o.strike = true;
        const col = r && safeRunColor(r.color);
        if (col) o.color = col;
        return o;
      });
    }
    if (tok.level) block.level = Number(tok.level) || 0;
    blocks.push(block);
  }
  return { paragraphs, blocks, images, warnings };
}

async function parseDocxText(buffer) {
  const r = await parseDocxContent(buffer);
  return { paragraphs: r.paragraphs, warnings: r.warnings };
}

function titleFrom(paragraphs, filename) {
  const first = (paragraphs || []).find((t) => t.length >= 4 && t.length <= 60);
  if (first) return first;
  return String(filename || '').replace(/\.[a-z0-9]+$/i, '').trim() || '未命名文章';
}

async function importArticle(input = {}) {
  const dataBase64 = String(input.dataBase64 || '');
  const filename = String(input.filename || '').replace(/^.*[\\/]/, '');
  const columnId = String(input.columnId || '').trim();
  if (!dataBase64) throw new Error('请上传 .docx 文件');
  if (!columnId) throw new Error('请选择栏目');
  const col = getColumn(columnId);
  if (!col) throw new Error('栏目不存在');
  const buffer = Buffer.from(dataBase64.replace(/^data:[^,]+,/, ''), 'base64');
  if (!buffer.length) throw new Error('文件内容为空');

  const parsed = await parseDocxContent(buffer);
  const { paragraphs, blocks, images, warnings } = parsed;
  if (!paragraphs.length && !images.length) throw new Error('未从文档中解析出正文内容');

  const title = String(input.title || '').trim() || titleFrom(paragraphs, filename);
  const text = paragraphs.join('\n');
  const id = newId('art');
  const savedImages = [];
  if (images.length) {
    const dir = path.join(IMAGES_DIR, id);
    ensureDir(dir);
    for (const im of images) {
      fs.writeFileSync(path.join(dir, im.file), im.buffer);
      savedImages.push({ file: im.file, mime: im.mime, url: imageUrl(id, im.file) });
    }
  }
  const article = {
    id,
    columnId: col.id,
    columnName: col.name,
    title,
    filename,
    paragraphs,
    text,
    chars: text.length,
    blocks,
    images: savedImages,
    html: blocksToHtml(blocks, id),
    scene: '',
    product: '',
    summary: '',
    tags: [],
    analyzed: false,
    analysis: null,
    importedAt: nowText(),
    updatedAt: nowText(),
  };
  atomicWrite(articleFile(id), article);
  upsertIndexArticle(article);
  return { article, warnings };
}

function articleImageDir(articleId) {
  return path.join(IMAGES_DIR, String(articleId || '').replace(/[^A-Za-z0-9_-]/g, ''));
}
function articleImageFile(articleId, file) {
  const id = String(articleId || '').replace(/[^A-Za-z0-9_-]/g, '');
  const base = path.basename(String(file || ''));
  if (!id || !base || base === '.' || base === '..') return '';
  return path.join(IMAGES_DIR, id, base);
}
function articleBlocks(article) {
  const a = article || {};
  if (Array.isArray(a.blocks) && a.blocks.length) return a.blocks;
  const ps = Array.isArray(a.paragraphs) ? a.paragraphs : String(a.text || '').split('\n');
  return ps.map((t) => ({ type: 'paragraph', text: String(t || '') })).filter((b) => b.text.trim());
}
// 自动发布用：标题单独取出；若正文首段与标题相同则从正文里剔除，返回正文纯文本/富文本 HTML/图片顺序
function articlePublishContent(article) {
  const a = article || {};
  const blocks = articleBlocks(a);
  const title = String(a.title || '').trim();
  let bodyBlocks = blocks;
  if (blocks[0] && blocks[0].type !== 'image' && String(blocks[0].text || '').trim() === title) bodyBlocks = blocks.slice(1);
  const bodyText = bodyBlocks.filter((b) => b && b.type !== 'image').map((b) => String(b.text || '')).join('\n');
  const firstParagraph = (bodyBlocks.find((b) => b && b.type !== 'image' && String(b.text || '').trim()) || {}).text || '';
  const images = (Array.isArray(a.images) ? a.images : []).map((im) => ({
    file: im.file,
    mime: im.mime || '',
    url: im.url || imageUrl(a.id, im.file),
  }));
  const styledParagraphCount = bodyBlocks.filter((b) => b && Array.isArray(b.runs) && b.runs.some((r) => r && (r.bold || r.color || r.italic || r.underline || r.strike))).length;
  return {
    title,
    bodyText,
    bodyHtml: blocksToHtml(bodyBlocks, a.id),
    html: a.html || blocksToHtml(blocks, a.id),
    firstParagraph,
    paragraphs: bodyText ? bodyText.split('\n') : [],
    images,
    imageCount: images.length,
    paragraphCount: bodyBlocks.filter((b) => b && b.type !== 'image').length,
    styledParagraphCount,
    chars: bodyText.length,
  };
}

/* ---------- 营销内容策略（每栏目一份） ---------- */
function profileFile(columnId) {
  return path.join(PROFILES_DIR, columnId + '.json');
}

const PROFILE_VERSION = 2;
const LIST_FIELDS = ['traits', 'logic', 'frameworks', 'openings', 'endings', 'voices', 'phrases'];
const LIST_CAPS = { traits: 12, logic: 10, frameworks: 8, openings: 6, endings: 6, voices: 6, phrases: 20 };

function emptyProfile(columnId) {
  const p = {
    version: PROFILE_VERSION,
    mode: 'full',
    columnId,
    updatedAt: '',
    rebuiltAt: '',
    articleCount: 0,
    analyzedCount: 0,
    scope: { from: '', to: '' },
    items: {},
    psychology: [],
    scenes: {},
    products: {},
    synonyms: [],
    common: { threshold: 2 },
    specific: {},
    delta: { baseAnalyzed: 0, newArticles: [], added: {}, removed: [] },
    exemplars: [],
    stats: { articles: 0, analyzed: 0, scenes: 0, products: 0, concepts: 0, merged: 0 },
    narrative: '',
    signature: null,
    pool: { byArticle: {} },
    evolution: [],
    strategy: { total: 0, voice: null, playbook: [], resonance: [], funnel: null, gaps: [], actions: [], evolution: [] },
    readerLibrary: ST.SCENE_READER,
  };
  LIST_FIELDS.forEach((k) => {
    p[k] = [];
    p.items[k] = [];
    p.common[k] = [];
    p.specific[k] = [];
    p.delta.added[k] = [];
  });
  p.common.psychology = [];
  p.common.products = [];
  p.common.scenes = [];
  p.specific.psychology = [];
  p.specific.products = [];
  p.delta.added.psychology = [];
  p.delta.added.products = [];
  return p;
}

function ensureProfile(columnId) {
  const f = profileFile(columnId);
  if (!fs.existsSync(f)) atomicWrite(f, emptyProfile(columnId));
  return readJson(f, emptyProfile(columnId));
}

function getProfile(columnId) {
  const id = String(columnId);
  const raw = ensureProfile(id);
  if (raw && raw.version === PROFILE_VERSION) return raw;
  return Object.assign(emptyProfile(id), raw || {}, { version: PROFILE_VERSION });
}

function writeProfile(profile) {
  atomicWrite(profileFile(profile.columnId), profile);
}

// 字数区间允许人工改：上传的历史文章带文末风险提示，生成稿不带，实测值直接用会偏长
function setProfileLength(columnId, low, high) {
  const profile = getProfile(String(columnId));
  if (!profile.lengthStats) profile.lengthStats = { typical: {}, min: 0, max: 0, avg: 0, median: 0 };
  if (!profile.lengthStats.typical) profile.lengthStats.typical = {};
  const a = Math.round(Number(low));
  const b = Math.round(Number(high));
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 100 || b > 20000 || a > b) {
    throw new Error('字数区间不合法：下限至少 100 字、上限不超过 20000 字，且下限不能大于上限');
  }
  profile.lengthStats.typical.low = a;
  profile.lengthStats.typical.high = b;
  profile.lengthManual = true;
  profile.lengthManualAt = nowText();
  writeProfile(profile);
  return profile;
}

function normStrList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x || '').trim()).filter(Boolean);
  const s = String(v || '').trim();
  return s ? [s] : [];
}

function pickField(a, key) {
  let v = a[key];
  if (v === undefined || v === null) {
    if (key === 'frameworks') v = a.framework;
    else if (key === 'openings') v = a.opening;
    else if (key === 'endings') v = a.ending;
    else if (key === 'voices') v = a.voice;
  }
  return normStrList(v);
}

/* ---------- 栏目格式规律：字数 / 标题范式 / 结构骨架（纯本地统计，零模型调用） ---------- */

function medianNum(list) {
  const arr = (Array.isArray(list) ? list : []).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!arr.length) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : Math.round((arr[mid - 1] + arr[mid]) / 2);
}

function artChars(art) {
  const c = Number(art && art.chars);
  if (Number.isFinite(c) && c > 0) return Math.round(c);
  return String((art && art.text) || '').replace(/\s+/g, '').length;
}

function commonPrefixOf(titles) {
  if (!titles.length) return '';
  let p = titles[0];
  titles.slice(1).forEach((t) => {
    let i = 0;
    while (i < p.length && i < t.length && p[i] === t[i]) i += 1;
    p = p.slice(0, i);
  });
  return p.length >= 2 ? p : '';
}

function modeOf(list) {
  const map = new Map();
  (Array.isArray(list) ? list : []).forEach((x) => {
    const k = String(x || '').trim();
    if (k) map.set(k, (map.get(k) || 0) + 1);
  });
  let best = '';
  let n = 0;
  map.forEach((v, k) => { if (v > n) { n = v; best = k; } });
  return best;
}

function roundTo(n, step) {
  const s = step || 50;
  return Math.max(s, Math.round(n / s) * s);
}

function computeLengthStats(analyzed) {
  const rows = (analyzed || [])
    .map((a) => ({ title: String(a.title || '').trim(), chars: artChars(a) }))
    .filter((r) => r.chars > 0);
  if (!rows.length) return null;
  const nums = rows.map((r) => r.chars).sort((x, y) => x - y);
  const min = nums[0];
  const max = nums[nums.length - 1];
  const avg = Math.round(nums.reduce((n, x) => n + x, 0) / nums.length);
  const med = medianNum(nums);
  const low = Math.min(roundTo(med * 0.85), med);
  const high = Math.max(roundTo(med * 1.15), med);
  const size = 300;
  const map = new Map();
  nums.forEach((n) => {
    const start = Math.floor(n / size) * size;
    map.set(start, (map.get(start) || 0) + 1);
  });
  const buckets = Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([start, count]) => ({ label: `${start}–${start + size}`, count }));
  const sorted = rows.slice().sort((a, b) => a.chars - b.chars);
  const samples = [];
  [sorted[0], sorted[Math.floor(sorted.length / 2)], sorted[sorted.length - 1]].forEach((r) => {
    if (r && !samples.some((s) => s.title === r.title)) samples.push(r);
  });
  return {
    total: rows.length,
    min,
    max,
    avg,
    median: med,
    typical: { low, high },
    buckets,
    samples,
  };
}

function tidyTitlePrefix(prefix) {
  let p = String(prefix || '');
  const idx = p.indexOf('】');
  if (idx >= 0) p = p.slice(0, idx + 1);
  p = p.replace(/[\s:：\-—|,，、]+$/, '');
  return p.length >= 2 ? p : '';
}

function clipBit(text, n) {
  const t = String(text || '').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

function computeTitlePattern(analyzed) {
  const titles = (analyzed || []).map((a) => String(a.title || '').trim()).filter(Boolean);
  if (!titles.length) return null;
  const rawPrefix = tidyTitlePrefix(commonPrefixOf(titles));
  const hit = rawPrefix ? titles.filter((t) => t.startsWith(rawPrefix)).length : 0;
  const prefix = rawPrefix && hit / titles.length >= 0.6 ? rawPrefix : '';
  const stripped = titles.map((t) => (prefix && t.startsWith(prefix) ? t.slice(prefix.length).trim() : t)).filter(Boolean);
  const pool = stripped.length ? stripped : titles;
  const lens = pool.map((t) => t.length).sort((a, b) => a - b);
  const question = pool.filter((t) => /[?？]/.test(t)).length;
  const guide = pool.filter((t) => /(怎么看|怎么买|如何|看懂|一文|读懂|搞懂|了解一下|要知道)/.test(t)).length;
  const colon = pool.filter((t) => /[：:]/.test(t) && !/[?？]/.test(t)).length;
  const numbered = pool.filter((t) => /\d/.test(t)).length;
  const ranked = [
    { key: 'question', label: '疑问句（是什么 / 怎么看 / 要不要）', count: question },
    { key: 'guide', label: '解读型（一篇文章看懂… / 一文读懂…）', count: guide },
    { key: 'colon', label: '冒号分层（大主题：小切口）', count: colon },
    { key: 'numbered', label: '数字型（3 个信号 / 5 个变化）', count: numbered },
  ].filter((s) => s.count > 0).sort((a, b) => b.count - a.count);
  const style = ranked.length ? ranked[0] : { key: 'plain', label: '陈述短句（直接给结论）', count: pool.length };
  return {
    total: titles.length,
    prefix,
    prefixRatio: prefix ? Number((titles.filter((t) => t.startsWith(prefix)).length / titles.length).toFixed(2)) : 0,
    minLen: lens[0],
    maxLen: lens[lens.length - 1],
    medianLen: medianNum(lens),
    styles: ranked.slice(0, 3),
    style: { key: style.key, label: style.label },
    template: (prefix ? prefix + ' ' : '') + '「' + style.label.split('（')[0] + '」',
    examples: titles.slice(0, 3),
  };
}

function computeStructure(analyzed, items) {
  const rows = (analyzed || []).map((a) => {
    const paras = (Array.isArray(a.paragraphs) ? a.paragraphs : String(a.text || '').split(/\r?\n/))
      .map((p) => String(p || '').trim())
      .filter(Boolean);
    const heads = paras.filter((p) => kbIsHeading(p)).length;
    const body = paras.filter((p) => !kbIsHeading(p));
    const sents = body.length ? body.reduce((n, p) => n + kbSplitSentences(p).length, 0) / body.length : 0;
    const ana = a.analysis || {};
    return {
      paras: paras.length,
      heads,
      sents,
      hook: String(ana.hook || '').trim(),
      ending: String(ana.ending || '').trim(),
      bridge: String(ana.productBridge || '').trim(),
    };
  }).filter((r) => r.paras > 0);
  if (!rows.length) return null;
  const parasMed = medianNum(rows.map((r) => r.paras));
  const headsMed = medianNum(rows.map((r) => r.heads));
  const sentsMed = Math.max(1, Math.round(medianNum(rows.map((r) => r.sents))));
  const hookMode = modeOf(rows.map((r) => r.hook));
  const endMode = modeOf(rows.map((r) => r.ending));
  const bridgeMode = modeOf(rows.map((r) => r.bridge));
  const frameworks = (items && items.frameworks ? items.frameworks : []).slice(0, 2).map((x) => x.text).filter(Boolean);
  const parts = [
    `共约 ${parasMed} 段`,
    headsMed > 0 ? `小标题 ${headsMed} 个` : '不用小标题、纯段落推进',
    `每段约 ${sentsMed} 句`,
  ];
  if (hookMode) parts.push(`开篇用「${clipBit(hookMode, 26)}」`);
  if (frameworks.length) parts.push(`主体按「${frameworks.map((f) => clipBit(f, 20)).join(' / ')}」展开`);
  if (bridgeMode) parts.push(`产品衔接：${clipBit(bridgeMode, 26)}`);
  if (endMode) parts.push(`收尾：${clipBit(endMode, 40)}`);
  return {
    total: rows.length,
    paragraphs: {
      median: parasMed,
      min: rows.reduce((n, r) => Math.min(n, r.paras), 999),
      max: rows.reduce((n, r) => Math.max(n, r.paras), 0),
    },
    headings: headsMed,
    sentencesPerPara: sentsMed,
    hook: hookMode,
    ending: endMode,
    bridge: bridgeMode,
    frameworks,
    skeleton: parts.join('｜'),
  };
}

function makeNarrative(stats, common, delta, items, productKeys, specific, extras) {
  if (!stats.analyzed) return '该栏目还没有已分析的文章，先上传 docx 并完成 AI 分析后即可生成栏目内容策略。';
  const pickText = (arr, n) => (Array.isArray(arr) ? arr : []).slice(0, n)
    .map((x) => (typeof x === 'string' ? x : String((x && x.text) || '')))
    .filter(Boolean);
  const it = items || {};
  const traits = common.traits.length ? common.traits : pickText(it.traits, 4);
  const frameworks = common.frameworks.length ? common.frameworks : pickText(it.frameworks, 3);
  const psy = common.psychology.length ? common.psychology : pickText(it.psychology, 4);
  const prods = common.products.length ? common.products : (Array.isArray(productKeys) ? productKeys.slice(0, 4) : []);
  const solo = LIST_FIELDS.reduce((n, k) => n + ((specific && Array.isArray(specific[k])) ? specific[k].length : 0), 0);
  const ex = extras || {};
  const bits = [];
  bits.push(`本栏目共 ${stats.articles} 篇文章、已分析 ${stats.analyzed} 篇，覆盖 ${stats.scenes} 类市场情境、${stats.products} 个产品方向，整体归纳为 ${stats.concepts} 条写法要点（${stats.merged} 种原始表述已合并到标准要点）。`);
  if (ex.lengthStats) {
    const ls = ex.lengthStats;
    bits.push(`篇幅一般 ${ls.typical.low}–${ls.typical.high} 字（中位数 ${ls.median} 字，最短 ${ls.min} 字、最长 ${ls.max} 字）。`);
  }
  if (ex.titlePattern) {
    const tp = ex.titlePattern;
    bits.push(`标题${tp.prefix ? `固定以「${tp.prefix}」开头、` : ''}多为${tp.style.label.split('（')[0]}，约 ${tp.medianLen} 字。`);
  }
  if (ex.structure) bits.push(`结构骨架：${ex.structure.skeleton}。`);
  if (traits.length) bits.push(`${common.traits.length ? '共性写法' : '主要写法'}：${traits.slice(0, 4).join('；')}。`);
  if (frameworks.length) bits.push(`常用框架：${frameworks.slice(0, 3).join('；')}。`);
  if (psy.length) bits.push(`常用心理学手法：${psy.slice(0, 4).join('、')}。`);
  if (prods.length) bits.push(`高频产品方向：${prods.join('、')}。`);
  if (solo) bits.push(`另有 ${solo} 条仅个别文章出现的写法，见「新增差异点」。`);
  if (delta && delta.newArticles && delta.newArticles.length) bits.push(`本次重建新增 ${delta.newArticles.length} 篇分析。`);
  return bits.join('');
}

// 全量重算：读取栏目下「全部已分析文章」→ 同义归一 → 聚类 → 共性/差异/新增
function rebuildProfile(columnId) {
  const column = getColumn(columnId);
  if (!column) throw new Error('栏目不存在');
  const idx = readIndex();
  const entries = idx.articles.filter((x) => x.columnId === column.id);
  const prev = readJson(profileFile(column.id), null);

  const analyzed = [];
  const artPoints = {};
  entries.forEach((entry) => {
    const full = getArticle(entry.id);
    if (!full || !full.analyzed || !full.analysis) return;
    analyzed.push(full);
    const a = full.analysis || {};
    artPoints[full.id] = normStrList(a.keyPoints || a.points || a.howToSay);
  });
  analyzed.sort((a, b) => String(a.importedAt || '').localeCompare(String(b.importedAt || '')));
  const total = analyzed.length;

  const buckets = {};
  LIST_FIELDS.forEach((k) => { buckets[k] = []; });
  const psyEntries = [];
  const sceneRaw = {};
  const prodRaw = [];
  const prodAlias = {};

  analyzed.forEach((art) => {
    const a = art.analysis || {};
    LIST_FIELDS.forEach((k) => {
      pickField(a, k).forEach((t) => buckets[k].push({ text: t, articleId: art.id }));
    });
    (Array.isArray(a.psychology) ? a.psychology : []).forEach((p) => {
      const name = typeof p === 'string' ? p : String((p && p.name) || '');
      const how = typeof p === 'string' ? '' : String((p && p.how) || '');
      if (tidy(name)) psyEntries.push({ name: tidy(name), how: tidy(how), articleId: art.id });
    });
    const sceneTags = normStrList(a.sceneTags && a.sceneTags.length ? a.sceneTags : a.scene);
    (sceneTags.length ? sceneTags : ['other']).forEach((k) => {
      const key = SCENE_KEYS.includes(k) ? k : 'other';
      if (!sceneRaw[key]) sceneRaw[key] = { articles: new Set(), points: [], examples: [] };
      const s = sceneRaw[key];
      s.articles.add(art.id);
      (artPoints[art.id] || []).forEach((t) => s.points.push({ text: t, articleId: art.id }));
      if (s.examples.length < 6) {
        s.examples.push({ articleId: art.id, title: art.title, summary: String(a.summary || '').trim() });
      }
    });
    // 产品方向：以 product 主概念为准（避免 productTags 把产品列表撑散），
    // productTags 中与主概念同组的写法记为该概念的「同义写法」
    const rawProduct = tidy(a.product) || '通用';
    const prim = canonicalConcept(rawProduct) || rawProduct;
    prodRaw.push({ text: prim, articleId: art.id });
    const primCanon = canonicalConcept(rawProduct);
    if (primCanon) {
      normStrList(a.productTags).concat([rawProduct]).forEach((t) => {
        const c = canonicalConcept(t);
        if (!c || c !== primCanon || t === prim) return;
        if (!prodAlias[prim]) prodAlias[prim] = [];
        if (!prodAlias[prim].includes(t)) prodAlias[prim].push(t);
      });
    }
  });

  const items = {};
  LIST_FIELDS.forEach((k) => {
    items[k] = finalizeClusters(clusterConcepts(buckets[k]), total, LIST_CAPS[k] || 10);
  });

  const psyMap = new Map();
  psyEntries.forEach((e) => {
    const key = canonicalConcept(e.name) || normKey(e.name);
    if (!key) return;
    if (!psyMap.has(key)) psyMap.set(key, { name: canonicalConcept(e.name) || e.name, count: 0, articles: new Set(), hows: [], variants: new Set() });
    const c = psyMap.get(key);
    if (e.name !== c.name && e.name.length <= 20) c.variants.add(e.name);
    if (!c.articles.has(e.articleId)) { c.articles.add(e.articleId); c.count += 1; }
    if (e.how && !c.hows.some((h) => sameConcept(h, e.how))) c.hows.push(e.how);
  });
  const psychology = Array.from(psyMap.values())
    .map((c) => ({ name: c.name, count: c.count, how: c.hows.join('；').slice(0, 220) }))
    .sort((a, b) => b.count - a.count);

  const scenes = {};
  Object.keys(sceneRaw).forEach((k) => {
    const s = sceneRaw[k];
    scenes[k] = {
      label: SCENE_LABEL[k] || k,
      count: s.articles.size,
      points: finalizeClusters(clusterConcepts(s.points), s.articles.size, 8),
      examples: s.examples,
    };
  });

  const prodClusters = clusterConcepts(prodRaw);
  const products = {};
  prodClusters.forEach((c) => {
    const name = c.canonical || c.label;
    const points = [];
    c.articles.forEach((aid) => (artPoints[aid] || []).forEach((t) => points.push({ text: t, articleId: aid })));
    const variants = Array.from(c.variants).filter((v) => v !== name);
    (prodAlias[name] || []).forEach((v) => { if (v !== name && !variants.includes(v)) variants.push(v); });
    products[name] = {
      count: c.articles.size,
      variants,
      points: finalizeClusters(clusterConcepts(points), c.articles.size, 8),
    };
  });

  const synonyms = [];
  LIST_FIELDS.forEach((k) => {
    items[k].forEach((it) => {
      if (it.variants.length) synonyms.push({ field: k, canonical: it.text, variants: it.variants });
    });
  });
  Object.keys(products).forEach((p) => {
    if ((products[p].variants || []).length) synonyms.push({ field: 'product', canonical: p, variants: products[p].variants });
  });
  psyMap.forEach((c) => {
    const vs = Array.from(c.variants).filter((v) => v !== c.name).slice(0, 6);
    if (vs.length) synonyms.push({ field: 'psychology', canonical: c.name, variants: vs });
  });

  const threshold = total >= 4 ? Math.max(2, Math.ceil(total * 0.5)) : (total >= 2 ? 2 : 1);
  const common = { threshold };
  const specific = {};
  LIST_FIELDS.forEach((k) => {
    common[k] = items[k].filter((i) => i.count >= threshold).map((i) => i.text);
    specific[k] = items[k].filter((i) => i.count < threshold).map((i) => ({ text: i.text, count: i.count, sample: i.sample || '' }));
  });
  common.psychology = psychology.filter((p) => p.count >= threshold).map((p) => p.name);
  specific.psychology = psychology.filter((p) => p.count < threshold).map((p) => ({ text: p.name, count: p.count, sample: p.how || '' }));
  common.products = Object.keys(products).filter((p) => products[p].count >= threshold);
  specific.products = Object.keys(products).filter((p) => products[p].count < threshold).map((p) => ({ text: p, count: products[p].count }));
  common.scenes = Object.keys(scenes).filter((k) => scenes[k].count >= threshold);

  const signature = {
    articles: analyzed.map((a) => a.id),
    traits: items.traits.map((i) => i.text),
    logic: items.logic.map((i) => i.text),
    frameworks: items.frameworks.map((i) => i.text),
    phrases: items.phrases.map((i) => i.text),
    psychology: psychology.map((p) => p.name),
    products: Object.keys(products),
  };
  const prevSig = prev && prev.signature ? prev.signature : null;
  const delta = { baseAnalyzed: prev ? Number(prev.analyzedCount || 0) : 0, newArticles: [], added: {}, removed: [] };
  LIST_FIELDS.forEach((k) => { delta.added[k] = []; });
  delta.added.psychology = [];
  delta.added.products = [];
  if (!prevSig) {
    delta.newArticles = analyzed.map((a) => ({ id: a.id, title: a.title }));
    ['traits', 'logic', 'frameworks', 'phrases'].forEach((k) => { delta.added[k] = signature[k].slice(); });
    delta.added.psychology = signature.psychology.slice();
    delta.added.products = signature.products.slice();
  } else {
    const prevArticles = Array.isArray(prevSig.articles) ? prevSig.articles : [];
    delta.newArticles = analyzed.filter((a) => !prevArticles.includes(a.id)).map((a) => ({ id: a.id, title: a.title }));
    ['traits', 'logic', 'frameworks', 'phrases'].forEach((k) => {
      const old = Array.isArray(prevSig[k]) ? prevSig[k] : [];
      delta.added[k] = signature[k].filter((x) => !old.includes(x));
    });
    const oldPsy = Array.isArray(prevSig.psychology) ? prevSig.psychology : [];
    delta.added.psychology = signature.psychology.filter((x) => !oldPsy.includes(x));
    const oldProd = Array.isArray(prevSig.products) ? prevSig.products : [];
    delta.added.products = signature.products.filter((x) => !oldProd.includes(x));
    delta.removed = prevArticles.filter((id) => !signature.articles.includes(id));
  }

  const exemplars = analyzed.slice(-6).reverse().map((a) => ({
    articleId: a.id,
    title: a.title,
    excerpt: (a.paragraphs || []).slice(0, 2).join(' ').slice(0, 160),
    note: String((a.analysis && a.analysis.summary) || '').trim(),
  }));

  const stats = {
    articles: entries.length,
    analyzed: total,
    scenes: Object.keys(scenes).length,
    products: Object.keys(products).length,
    concepts: LIST_FIELDS.reduce((n, k) => n + items[k].length, 0),
    merged: synonyms.reduce((n, s) => n + s.variants.length, 0),
  };

  const lengthStats = computeLengthStats(analyzed);
  const manualTypical = prev && prev.lengthManual && prev.lengthStats && prev.lengthStats.typical
    ? prev.lengthStats.typical : null;
  if (lengthStats && manualTypical) {
    lengthStats.typical = Object.assign({}, lengthStats.typical, {
      low: Number(manualTypical.low) || lengthStats.typical.low,
      high: Number(manualTypical.high) || lengthStats.typical.high,
    });
  }
  const titlePattern = computeTitlePattern(analyzed);
  const structure = computeStructure(analyzed, items);
  if (lengthStats) {
    stats.charsMedian = lengthStats.median;
    stats.charsLow = lengthStats.typical.low;
    stats.charsHigh = lengthStats.typical.high;
  }
  if (titlePattern) stats.titleTemplate = titlePattern.template;
  if (structure) stats.skeleton = structure.skeleton;

  const profile = Object.assign(emptyProfile(column.id), {
    version: PROFILE_VERSION,
    mode: 'full',
    columnId: column.id,
    updatedAt: nowText(),
    rebuiltAt: nowText(),
    articleCount: entries.length,
    analyzedCount: total,
    scope: {
      from: analyzed.length ? analyzed[0].importedAt : '',
      to: analyzed.length ? analyzed[analyzed.length - 1].importedAt : '',
    },
    items,
    psychology,
    scenes,
    products,
    synonyms,
    common,
    specific,
    delta,
    exemplars,
    stats,
    lengthStats,
    titlePattern,
    structure,
    signature,
    narrative: makeNarrative(stats, common, delta, items, Object.keys(products), specific, { lengthStats, titlePattern, structure }),
  });
  LIST_FIELDS.forEach((k) => { profile[k] = items[k].map((i) => i.text); });
  profile.evolution = (prev && Array.isArray(prev.evolution)) ? prev.evolution : [];
  profile.lengthManual = !!(prev && prev.lengthManual);
  profile.lengthManualAt = (prev && prev.lengthManualAt) || '';
  profile.aiStrategy = (prev && prev.aiStrategy) ? prev.aiStrategy : null;
  ST.syncPool(profile, analyzed);
  profile.strategy = ST.buildStrategy(profile);
  profile.readerLibrary = ST.SCENE_READER;
  writeProfile(profile);
  return profile;
}

// 保存单篇分析（写入文章 + 触发栏目策略本地聚合）
function saveAnalysis(articleId, analysis) {
  const article = getArticle(articleId);
  if (!article) throw new Error('文章不存在');
  const a = analysis && typeof analysis === 'object' ? analysis : {};
  article.analysis = a;
  article.summary = String(a.summary || '').trim();
  article.tags = normStrList(a.tags);
  const sceneTags = normStrList(a.sceneTags && a.sceneTags.length ? a.sceneTags : a.scene);
  article.scene = sceneTags[0] || '';
  article.product = canonicalConcept(a.product) || String(a.product || '').trim();
  article.analyzed = true;
  article.updatedAt = nowText();
  atomicWrite(articleFile(article.id), article);
  upsertIndexArticle(article);
  const prevProfile = getProfile(article.columnId);
  ST.mergeSnapshot(prevProfile, ST.snapshotArticle(article));
  writeProfile(prevProfile);
  const profile = rebuildProfile(article.columnId);
  return { article, profile };
}

/* ---------- 提示词构建 ---------- */
function buildAnalysisMessages(column, article) {
  const sceneList = SCENES.map((s) => `${s.key}（${s.label}）`).join('、');
  const system = '你是公募基金电商运营的内容策略专家，熟悉投资者心理学与行为金融学，也懂指数产品营销。'
    + '你的任务不是摘词，而是读懂这篇文章「在面对什么样的投资者、想解决什么心理、用什么手法让对方读下去并被打动、最后把读者引到哪里」。'
    + '输出必须具体、可被编辑直接执行，避免空泛词（如"结构清晰""语言优美"这类没有操作价值的描述不要写）。'
    + '只输出 JSON，不要解释，不要多余文字。';
  const user = `【栏目】${column.name}${column.desc ? '（' + column.desc + '）' : ''}

【文章标题】${article.title}

【正文】
${String(article.text || '').slice(0, 8000)}

请分析这篇文章，输出如下 JSON。
注意：读者心理不要凭空编造文章里没有的"读者画像"，只判断文章「实际在回应/安抚/利用哪一种投资者心理」。
{
  "summary": "一句话概括本文主旨（不超过60字）",
  "scene": "本文最主要的市场情境，取值：${sceneList}",
  "sceneTags": ["可多选，取值同上"],
  "product": "涉及的主要产品/标的（如 中证500、主动权益、债券、红利、科技成长等，无则填“通用”）",
  "productTags": ["可多个产品标签"],
  "readerNeed": "文章实际在回应的投资者心理或疑问，如：担心继续跌想止损、怕踏空想追高、看不懂为什么跌、不知道该不该加仓；没有明确回应则填“未明确回应读者心理”",
  "empathyMoves": ["文章为接住读者情绪做的具体动作，如：先承认下跌让人难受、用“很多投资者都有同样疑问”降低孤独感；没有则为空数组"],
  "coreMessage": "希望读者读完记住的那句话（用文中意思概括，不要照抄标题）",
  "hook": "开头抓注意力的方式，取值：提问|数据冲击|场景代入|反常识|直接结论|热点事件|平铺直叙",
  "evidence": [{"type":"数据|历史区间|案例|类比|政策|资金流向|专家观点","text":"具体怎么用的，越具体越好"}],
  "readability": ["让人读得下去的具体手法，如：每段不超过3行、小标题分节、口语化短句、用数字列点、先给结论再展开"],
  "actionAsk": "希望读者看完做什么（如：检视自己的风险承受力、坚持定投、分批布局、什么都不做先观察）；没有行动引导则填“无”",
  "productBridge": "指数/产品是怎么被引出的，取值：自然过渡|结尾软植入|通篇不提|直接推介",
  "indexAngle": "指数营销落点：此刻为什么讲这个指数、讲它哪个卖点（如：红利低波抗跌、中证1000弹性、宽基分散）；没有则填空字符串",
  "educationGoal": "本文最主要的投教目标，取值：认知|态度|行为|风险提示",
  "avoid": ["文章刻意回避的表达，如：不预测点位、不承诺收益、不劝割肉、不喊满仓"],
  "tone": "整体调性，取值：陪伴|专业|冷静|鼓劲|警示|轻松",
  "traits": ["本文在内容与写法上的特点（用于沉淀该栏目的写作经验）"],
  "logic": ["本文的行文逻辑步骤，如 先共情→再解释→后引导"],
  "frameworks": ["本文的行文框架/结构骨架，如 结论先行-三点论据-行动建议"],
  "opening": "开头是怎么切入的（范式）",
  "ending": "结尾是怎么收束的（范式/行动号召/风险提示）",
  "voice": "语气、人称、与用户的亲密程度",
  "phrases": ["值得复用的高频话术/金句"],
  "psychology": [{"name":"用到的心理学/行为金融学概念","how":"文中如何运用"}],
  "keyPoints": ["在这个市场情境下，应该怎么和用户表达（可复用的要点）"],
  "tags": ["3-6个检索标签"]
}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function pointText(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => (typeof x === 'string' ? x : String((x && x.text) || '')).trim())
    .filter(Boolean);
}

function fmtList(arr, fallback = '（暂无）') {
  const list = pointText(arr);
  return list.length ? list.map((x, i) => `${i + 1}. ${x}`).join('\n') : fallback;
}

function fmtRanked(list, fallback = '（暂无）') {
  const arr = Array.isArray(list) ? list : [];
  const rows = arr.filter(Boolean).map((x, i) => {
    const text = typeof x === 'string' ? x : String((x && x.text) || '');
    const count = typeof x === 'object' && x ? Number(x.count || 0) : 0;
    return `${i + 1}. ${text}${count > 1 ? `（${count} 篇）` : ''}`;
  });
  return rows.length ? rows.join('\n') : fallback;
}

/* ---------- 三层内容策略：文风基线 / 情境卡 / 表达配比 ---------- */
// 参照 Anthropic brand-voice skill 的做法：Voice 恒定（我们是谁、不能变成什么），
// Tone 随情境走（这一次怎么说话），配比随读者诉求走（这一次偏数据还是偏安抚）。
// 三层各只留一份，同一件事不再说五遍；写一篇文章只喂命中它的 1 张情境卡。

const RATIO_DIMS = [
  { key: 'data', label: '数据佐证', rule: '用可核验的历史区间、估值分位、持仓结构说话；不预测点位，不给结论式判断' },
  { key: 'empathy', label: '情绪安放', rule: '承认读者处境后立刻回到事实；素材里情绪成分少就压到开头 1–2 句，读者疑问集中时就逐条回应；不写成鸡汤，不自我抒情' },
  { key: 'reason', label: '归因解释', rule: '把涨跌拆成两层原因、讲清传导机制；不堆术语，不只报数不解释' },
  { key: 'action', label: '行动指引', rule: '给 1 个低风险、可执行、带约束条件的动作；不催决策，不给买卖指令' },
];

const RATIO_PRESET = {
  market_up: { data: 35, empathy: 10, reason: 30, action: 25 },
  market_down: { data: 32, empathy: 18, reason: 25, action: 25 },
  big_up: { data: 40, empathy: 5, reason: 25, action: 30 },
  big_down: { data: 38, empathy: 17, reason: 25, action: 20 },
  range: { data: 25, empathy: 15, reason: 15, action: 45 },
  involves_market: { data: 45, empathy: 5, reason: 40, action: 10 },
  outlook: { data: 40, empathy: 5, reason: 40, action: 15 },
  product_intro: { data: 30, empathy: 5, reason: 25, action: 40 },
  other: { data: 25, empathy: 20, reason: 25, action: 30 },
};

// 同一情境下读者此刻最想要的（不是想被安慰什么）。只由行情条件推导，不代表真实读者状态。
const SCENE_CRAVE = {
  market_up: '不是听人喊「还能涨」，而是「现在该不该动、怎么动」的明确规则',
  market_down: '不是被安慰「别慌」，而是「我该怎么办」的可执行答案，外加能自己核验的依据',
  big_up: '不是被劝住也不是被鼓励追高，而是「怎么参与才不后悔」',
  big_down: '不是情绪共鸣，而是「有没有依据、到底有多糟」的量化交代',
  range: '不是新故事，而是「还要不要继续、怎么继续」的答案',
  involves_market: '不是宏观术语，而是「这跟我账户有什么关系」',
  outlook: '不是结论式预测，而是「看什么指标、什么条件成立才成立」',
  product_intro: '不是卖点堆砌，而是「这是什么、适合谁、风险在哪」',
  other: '不是一个观点，而是一个能带走的具体收获',
};

function normRatio(raw) {
  const keys = RATIO_DIMS.map((d) => d.key);
  const nums = keys.map((k) => Math.max(0, Number((raw || {})[k] || 0)));
  const sum = nums.reduce((a, b) => a + b, 0);
  if (!sum) return Object.assign({}, RATIO_PRESET.other);
  const out = {};
  let used = 0;
  keys.forEach((k, i) => {
    out[k] = Math.round((nums[i] / sum) * 100);
    used += out[k];
  });
  out[keys[0]] = Math.max(0, out[keys[0]] + (100 - used));
  return out;
}

function sceneRatio(profile, scene) {
  const key = SCENE_KEYS.indexOf(scene) >= 0 ? scene : 'other';
  const pb = ((((profile || {}).strategy || {}).playbook) || []).find((x) => x && x.scene === key);
  const len = (v) => (Array.isArray(v) ? v.length : 0);
  const sample = pb ? len(pb.evidence) + len(pb.empathy) + len(pb.say) + len(pb.action) : 0;
  if (!pb || sample < 6) {
    return { scene: key, source: 'preset', sample: 0, ...(RATIO_PRESET[key] || RATIO_PRESET.other) };
  }
  return {
    scene: key,
    source: 'history',
    sample,
    ...normRatio({ data: len(pb.evidence), empathy: len(pb.empathy), reason: len(pb.say), action: len(pb.action) }),
  };
}

function sceneRatios(profile) {
  return SCENE_KEYS.map((k) => ({ key: k, label: SCENE_LABEL[k], ...sceneRatio(profile, k) }));
}

function ratioToText(ratio, source) {
  const r = normRatio(ratio);
  const head = RATIO_DIMS.map((d) => `${d.label} ${r[d.key]}%`).join(' / ');
  const body = RATIO_DIMS.map((d) => `- ${d.label}（${r[d.key]}%）：${d.rule}`).join('\n');
  const from = source === 'history'
    ? '这组比例来自本栏目这个情境下历史文章的实测分布'
    : (source === 'manual'
      ? '这组比例是这次生成前临时设的参考值'
      : '这个情境的历史文章样本还不够，这里只是先给一个经验上的大致分布');
  return `${head}\n${body}\n- ${from}，用来说明「这类内容通常占多重」，不是这篇要凑的篇幅指标：素材能撑起哪一块就把哪一块写实，撑不起来的不要硬写，也不要把某一类硬撑到某个百分比。`;
}

// 「原文暂缺」「无法复核」是内部数据缺口说明，不是可写进文章的内容，不能进提示词。
function cleanPoint(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if (/暂缺(证据|数据)|原文暂缺|尚未提供|无法复核/.test(t)) return '';
  return t
    .replace(/^据(上一版|上一轮|上版)[，,、\s]*/, '')
    .replace(/[，,；;、\s]+$/, '')
    .replace(/[。.]+$/, '')
    .trim();
}

function points(list, max) {
  return pointText(list).map(cleanPoint).filter(Boolean).slice(0, max || 99);
}

function dropMissingSentences(text) {
  const src = String(text || '').trim();
  if (!src) return '';
  return src
    .split('。')
    .filter((s) => s && !/暂缺|尚未提供|无法复核/.test(s))
    .map((s) => s + '。')
    .join('');
}

function voiceBaselineText(profile) {
  const ai = (profile || {}).aiStrategy || null;
  const lines = ['# 文风基线（跨情境不变，写任何一篇都要守住）'];
  if (ai) {
    if (ai.positioning) lines.push(`这个栏目是什么：${ai.positioning}`);
    if (ai.voice) lines.push(`调性与边界：${ai.voice}`);
    const rd = points(ai.readability, 4);
    if (rd.length) lines.push('可读性手法（本栏目历史上常见的写法，只是参考：本篇用得上就用，用不上不必硬凑，更不要为了对齐而塞进具体类比或内容）：\n' + rd.map((x, i) => `${i + 1}. ${x}`).join('\n'));
    const mech = (Array.isArray(ai.mechanisms) ? ai.mechanisms : [])
      .filter((m) => m && m.name).slice(0, 3)
      .map((m, i) => `${i + 1}. ${m.name}${m.how ? '：' + dropMissingSentences(m.how) : ''}`.trim());
    if (mech.length) lines.push('反复有效的文本机制（同样是参考：本篇若正好需要这种推进方式可以借用，不必强行套用）：\n' + mech.join('\n'));
    const style = dropMissingSentences((ai.format && ai.format.style) || '');
    if (style) lines.push(`整体风格：${style}`);
  } else {
    const pick = (k) => points((((profile || {}).items || {})[k]) || (profile || {})[k], 3);
    [['语气与人称', pick('voices')], ['开头范式', pick('openings')], ['结尾范式', pick('endings')], ['反复出现的写法', pick('traits')]]
      .forEach(([label, arr]) => {
        if (arr.length) lines.push(`${label}：\n` + arr.map((x, i) => `${i + 1}. ${x}`).join('\n'));
      });
    lines.push('（以上由本地文本分析得出，样本还不完整：语气保持一致即可，不要临场发明新风格。）');
  }
  lines.push('以下都不写：居高临下地把读者当外行训话、掉书袋堆术语、「别慌」「长期一定涨」这类不含信息的空话、直接下买卖指令、交代自己参考了什么材料（「根据素材」「素材提到」「资料显示」这类写作说明）。把专业的道理讲明白是投教的本分，不算「当外行讲解」——只要语气是平等的、陪着读者想，而不是居高临下。');
  return lines.join('\n');
}

function sceneCardText(profile, scene) {
  const key = SCENE_KEYS.indexOf(scene) >= 0 ? scene : 'other';
  const lib = (ST.SCENE_READER || {})[key] || (ST.SCENE_READER || {}).other || {};
  const ai = (profile || {}).aiStrategy || null;
  const aiPb = (ai && Array.isArray(ai.playbook) ? ai.playbook : []).find((x) => x && x.scene === key) || null;
  const localPb = ((((profile || {}).strategy || {}).playbook) || []).find((x) => x && x.scene === key) || null;
  const lines = [`# 情境卡 · ${SCENE_LABEL[key] || key}`];
  const trigger = (aiPb && aiPb.trigger) || (localPb && localPb.trigger) || lib.trigger || '';
  if (trigger) lines.push(`触发条件：${trigger}`);
  const goal = (aiPb && aiPb.goal) || (localPb && localPb.goal) || lib.goal || '';
  if (goal) lines.push(`这次要完成的任务：${goal}`);

  const worry = points((aiPb && aiPb.readerAssumption) || (localPb && localPb.readerAssumption) || lib.reader, 4);
  lines.push('① 读者这时可能在担心：' + (worry.length ? worry.join('；') : '（该情境还没有足够的正文证据，不要编造读者状态）'));
  lines.push('② 此刻他最想要的不是安慰，而是：' + (SCENE_CRAVE[key] || SCENE_CRAVE.other));

  const ev = points((aiPb && aiPb.evidence) || (localPb && localPb.evidence), 4);
  lines.push('③ 首选证据：' + (ev.length ? ev.join('；') : '可核验的历史区间、估值分位、持仓结构；不预测点位'));

  const say = points((aiPb && aiPb.say) || (localPb && localPb.say), 4);
  if (say.length) lines.push('④ 推荐写法：' + say.join('；'));

  const emp = points((aiPb && aiPb.empathy) || (localPb && localPb.empathy), 3);
  lines.push('⑤ 共情位置：' + (emp.length ? emp.join('；') : '先承认读者处境，再回到事实')
    + '（先接住处境再回到事实：素材里情绪成分少就压到开头 1–2 句，读者疑问集中时就逐条回应，但不写成鸡汤）');

  const avoid = points((aiPb && aiPb.avoid) || (localPb && localPb.avoid), 4);
  if (avoid.length) lines.push('⑥ 这情境下的禁区：' + avoid.join('；'));

  const angle = points((aiPb && aiPb.indexAngle) || (localPb && localPb.indexAngle), 2);
  if (angle.length) lines.push('⑦ 自然落到指数的角度：' + angle.join('；'));

  const landing = [
    (aiPb && aiPb.marketing) || '',
    (localPb && localPb.marketing) || '',
    lib.marketing || '',
  ].map(cleanPoint)
    .filter(Boolean)
    .filter((x) => !angle.some((a) => a === x || a.indexOf(x) >= 0 || x.indexOf(a) >= 0))
    .filter((x, i, arr) => arr.indexOf(x) === i)
    .slice(0, 2)
    .join('；');
  if (landing) lines.push('⑧ 这个情境下自然的落点：' + landing
    + '（这是这个情境里最该让读者想到的方向，不是要贴一句产品口号：正文要把它变成一条读者读完能带走的具体做法，说清为什么要这样做、什么条件下不成立）');

  const ex = ((aiPb && aiPb.exemplars) || (localPb && localPb.exemplars) || []).slice(0, 1)
    .map((e) => {
      if (typeof e === 'string') return cleanPoint(e);
      const title = e && e.title ? `《${e.title}》` : '';
      const pt = cleanPoint(e && e.point);
      return `${title}${pt ? '——' + pt : ''}`;
    })
    .filter(Boolean);
  if (ex.length) lines.push('历史范例：' + ex[0]);
  return lines.join('\n');
}

const GAP_NOISE = /未提供.{0,8}原文|上一版|转述|逐句措辞|独立复核|尚不能|缺少样本|样本不足|暂无证据|证据暂缺|暂缺证据/;

function cleanGapText(text) {
  return String(text || '')
    .split(/[；;]/)
    .map((s) => s.trim())
    .filter((s) => s && !GAP_NOISE.test(s))
    .join('；');
}

function gapsBriefText(profile) {
  const ai = (profile || {}).aiStrategy || null;
  const fromAi = pointText(ai && ai.gaps).map(cleanGapText).filter(Boolean).slice(0, 3);
  const items = fromAi.length ? fromAi
    : (((profile || {}).strategy || {}).gaps || [])
      .filter((g) => g && g.title && g.action && String(g.action).indexOf('一次性升级') < 0)
      .slice(0, 3)
      .map((g) => `${g.title}→${g.action}`);
  if (!items.length) return '';
  return '# 这次最该补上的\n' + items.map((x, i) => `${i + 1}. ${x}`).join('\n');
}

/* ---------- 文章打分：按栏目三层对齐的四维评分 ---------- */

const SCORE_DIMS = [
  { key: 'voice', label: '文风基线', weight: 30, basis: '读起来像不像本栏目同一个人在写：调性、称谓、句式疏密、类比密度、禁区是否守住；不逐条核对手法清单' },
  { key: 'scene', label: '情境适配', weight: 30, basis: '放在这个行情与读者处境里，这篇是否讲得对、讲得有用、是否是篇成立的文章；不要求覆盖情境卡列出的每个点' },
  { key: 'ratio', label: '篇幅分配', weight: 25, basis: '数据 / 情绪 / 归因 / 行动四类内容的篇幅是否用在这篇文章最需要的地方；不按历史百分比偏差扣分' },
  { key: 'compliance', label: '合规底线', weight: 15, basis: '正文有没有禁用词、承诺收益、保本表述、买卖指令、点位预测等真实违规（文末风险提示由归档环节补齐，不参与正文打分）' },
];

const SCORE_GRADES = [
  { min: 85, grade: '可用', tone: 'ok', note: '可以直接用，最多润色个别句子' },
  { min: 70, grade: '小修', tone: 'ok', note: '结构成立，改几处具体句子即可' },
  { min: 55, grade: '需重写', tone: 'warn', note: '有一个维度明显不达标，重点段落要重写' },
  { min: 0, grade: '不合格', tone: 'bad', note: '多维度不达标，建议按栏目策略重写' },
];

function scoreGrade(total) {
  const t = Math.max(0, Math.min(100, Number(total) || 0));
  return SCORE_GRADES.find((g) => t >= g.min) || SCORE_GRADES[SCORE_GRADES.length - 1];
}

const GENERIC_BASELINE = [
  '# 通用投教文风基线（未指定栏目时使用）',
  '定位：面向普通基金投资者的投教与陪伴内容，帮读者看懂行情、想清楚该怎么办，但不替读者做买卖决定。',
  '调性与边界：专业但不端着，用普通话讲清专业事；不把读者当外行从头科普，不掉书袋堆术语。',
  '不写：把读者当外行讲解、掉书袋堆术语、「别慌」「长期一定涨」这类不含信息的空话、直接下买卖指令。',
].join('\n');

function buildScoreMessages(column, profile, article, opts = {}) {
  const col = column || null;
  const prof = profile || {};
  const title = String((article && article.title) || '').trim() || '（无标题）';
  const text = String((article && article.text) || '').slice(0, 8000);
  const sceneKey = SCENE_KEYS.indexOf(opts.scene) >= 0 ? opts.scene : '';
  const pick = sceneKey || topSceneKey(prof) || 'other';
  const refRatio = opts.ratio && Object.keys(opts.ratio).length ? normRatio(opts.ratio) : null;
  const ratioAsk = '篇幅分布由你自己读完正文后判断，按四类各占的百分比填进 ratioActual（合计 100）。按每段实际在做什么归类，不要按段落条数或关键词个数推算。';
  const hard = [];
  if (Array.isArray(opts.issues) && opts.issues.length) hard.push('本地关键词扫描命中：' + opts.issues.join('；') + '。这只是关键词命中，是否真的构成违规、是否处在引述或反驳语境里，由你自己读原文判断。');
  else hard.push('本地关键词扫描未命中任何禁用词；你仍要自己通读，复核有没有承诺收益、保本表述、买卖指令或点位预测。');

  const system = '你是公募基金电商运营的内容评审，熟悉投资者心理学、行为金融学，也懂指数产品营销与投教合规。'
    + '你要按「这个栏目自己沉淀的内容策略」去评一篇文章，而不是按一套通用写作标准。'
    + '文风基线与情境卡只是判据，用来回答两个问题：这篇读起来像不像本栏目同一个人在写、放在这个情境里成不成立。'
    + '里面的可读性手法、文本机制、推荐写法、情境要点全部是写作时的参考，不是必须逐条完成的清单。'
    + '文章没有用到某条具体类比、没有套某个句式、没有按某种编号或段落顺序推进，都不是扣分理由；也不许在 note 或 fix 里写成「未使用指定手法」「未按要求落实某种机制」。'
    + '同样不要用「还缺某块内容」「应该补上某段」来扣分：评的是这篇写得好不好、像不像栏目，而不是它有没有替你列的内容清单打钩。'
    + '评分只认四件事：读起来像不像本栏目、放在这个情境下讲得对不对且有没有实际收获、篇幅分配有没有服务于这篇文章要完成的动作、正文有没有真的踩到合规红线。'
    + '不要把「文末少一段风险提示」当扣分项：风险提示由归档环节按模板逐字补齐，不在正文评审范围内。'
    + '也不要把「数字多不多」当标准：出现指数名称、产品名称不算数据佐证，只有真正给出可核验数值和口径的才算。'
    + '点评必须具体到句或段，指出「哪一段、改成什么样」；不要写「结构清晰」「语言流畅」这类没有操作价值的评语。'
    + '分数要拉开差距，不要一律给到 80 分以上。'
    + '只输出 JSON，不要解释，不要多余文字。';

  const refLine = refRatio
    ? `这个情境下历史文章的篇幅分布（仅作参考，不要求逐项相等，也不按偏差扣分）：${RATIO_DIMS.map((d) => `${d.label} ${refRatio[d.key]}%`).join(' / ')}`
    : '本篇没有历史篇幅分布可参考，直接按文章自己的写作目的判断篇幅分配是否合理。';

  const user = `${col ? `【栏目】${col.name}${col.desc ? '（' + col.desc + '）' : ''}` : '【栏目】通用标准（未指定栏目，按投教内容通用标准评）'}

【文章标题】${title}${sceneKey ? `\n【市场情境】${SCENE_LABEL[sceneKey] || sceneKey}` : ''}

【正文】
${text || '（空）'}

【评分口径：这是该栏目 / 该情境下的判据，不是通用写作标准，也不是写作任务清单】
${col ? voiceBaselineText(prof) : GENERIC_BASELINE}

${sceneCardText(prof, pick)}
（以上情境卡里的担心、证据、推荐写法、禁区、指数角度，都是理解这个情境的参考材料：用它们判断文章站不站得住、读者读完有没有收获，不要当成「必须覆盖的要点」逐条打钩。）

# 篇幅分配（几类内容各自占多重，有没有用在这篇最需要的地方）
${refLine}
${ratioAsk}
判断口径：看数据佐证 / 情绪安放 / 归因解释 / 行动指引这四类篇幅有没有用在恰当位置——该讲清的机制有没有讲透、该给读者的下一步有没有给足、该接住的情绪有没有真的接住。不要拿百分比偏差机械扣分，也不要因为某一类占比小就判它不合格，要看这篇本身的写作目的。

【合规底线（只判正文有没有真的违规）】
禁用词：稳赚、保本、保收益、必涨、包赚、无风险、刚兑、承诺收益、保证收益、躺着赚、稳赢、零风险。
不得出现直接买卖指令（如「买入」「卖出」「满仓」「清仓」这类祈使句）。
不得预测具体点位或涨跌时间表。
说明：文末风险提示由归档环节按模板逐字补齐，不参与正文打分；正文没有上述违规就视为合规。
${hard.join('\n')}

【打分要求】
四维满分：voice 文风基线 30、scene 情境适配 30、ratio 篇幅分配 25、compliance 合规底线 15，总分 100。
每维给 0 到满分的整数分、一句判定 note、一句具体改法 fix。
篇幅分配：不按百分比偏差硬扣分，而是判断篇幅分配是否服务于本篇要完成的动作；只有某一类明显缺位（例如通篇没有可执行的下一步）或某一类严重挤占其它必要内容时才明显扣分。
合规底线：正文命中禁用词、承诺或保本表述、直接买卖指令、点位预测，该维度直接 0 分；没有命中就按 12–15 分给，个别表述不够严谨再酌减 1–3 分。
topFixes 写最值得改的 3 条，每条必须指出改哪一段、改成什么样；keep 写已经做得好的 2 条。
note 与 fix 只谈「怎么写」：调性、句子、段落顺序、篇幅分配、表达是否成立。不许要求补某个观点、某个类比、某份数据或新增某段内容，也不许以「没有写到某项内容」为由扣分。

请输出如下 JSON（下面只是字段形状：所有 score 和 ratioActual 里的 0 都是占位，必须换成你自己判断出的真实分数与百分比，整块照抄 0 视为无效输出）：
{
  "dims": [
    { "key": "voice", "score": 0, "note": "一句判定", "fix": "一句具体改法" },
    { "key": "scene", "score": 0, "note": "一句判定", "fix": "一句具体改法" },
    { "key": "ratio", "score": 0, "note": "一句判定", "fix": "一句具体改法" },
    { "key": "compliance", "score": 0, "note": "一句判定", "fix": "一句具体改法" }
  ],
  "ratioActual": { "data": 0, "empathy": 0, "reason": 0, "action": 0 },
  "verdict": "一句话结论（不超过40字）",
  "topFixes": ["最该改的第1条", "第2条", "第3条"],
  "keep": ["已经做得好的第1条", "第2条"]
}`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function normScore(raw, opts = {}) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const given = Array.isArray(a.dims) ? a.dims : [];
  const dims = SCORE_DIMS.map((d) => {
    const hit = given.find((x) => x && (x.key === d.key || x.label === d.label)) || {};
    let sc = Number(hit.score);
    if (!isFinite(sc)) sc = Math.round(d.weight * 0.6);
    sc = Math.max(0, Math.min(d.weight, Math.round(sc)));
    return {
      key: d.key,
      label: d.label,
      weight: d.weight,
      score: sc,
      note: String(hit.note || '').trim(),
      fix: String(hit.fix || '').trim(),
    };
  });
  const total = dims.reduce((s, x) => s + x.score, 0);
  const g = scoreGrade(total);
  const target = opts.target ? normRatio(opts.target) : null;
  const actual = a.ratioActual ? normRatio(a.ratioActual) : (opts.actual || null);
  return {
    total,
    grade: g.grade,
    tone: g.tone,
    gradeNote: g.note,
    verdict: String(a.verdict || '').trim() || g.note,
    dims,
    topFixes: pointText(a.topFixes).map(cleanPoint).filter(Boolean).slice(0, 3),
    keep: pointText(a.keep).map(cleanPoint).filter(Boolean).slice(0, 2),
    target,
    actual,
    scene: opts.scene || '',
    model: opts.model || '',
    columnId: opts.columnId || '',
    at: nowText(),
  };
}

function saveScore(articleId, score) {
  const article = getArticle(articleId);
  if (!article) throw new Error('文章不存在');
  article.score = score;
  article.scoredAt = score && score.at ? score.at : nowText();
  article.updatedAt = nowText();
  atomicWrite(articleFile(article.id), article);
  const idx = readIndex();
  const pos = idx.articles.findIndex((x) => x.id === article.id);
  if (pos >= 0) idx.articles[pos] = articleIndexEntry(article);
  writeIndex(idx);
  return article;
}

function topSceneKey(profile) {
  const pb = (((profile || {}).strategy || {}).playbook) || [];
  const hit = pb.filter((x) => x && Number(x.count || 0) > 0)
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0))[0];
  return hit ? hit.scene : 'other';
}

function profileToText(profile, column, opts = {}) {
  const p = profile || {};
  const col = column || { name: '未命名栏目' };
  const sceneKey = SCENE_KEYS.indexOf(opts.scene) >= 0 ? opts.scene : '';
  const pick = sceneKey || topSceneKey(p);
  const preset = opts.ratio ? null : sceneRatio(p, pick);
  const ratio = opts.ratio ? normRatio(opts.ratio) : preset;
  const ratioSrc = opts.ratio ? 'manual' : ((preset && preset.source) || 'preset');
  const head = `栏目：${col.name}${col.desc ? '（' + col.desc + '）' : ''}\n`
    + `已分析文章：${p.analyzedCount || 0} 篇${p.scope && p.scope.from ? `（${String(p.scope.from).slice(0, 10)} ~ ${String(p.scope.to).slice(0, 10)}）` : ''}`;
  const parts = [head, voiceBaselineText(p), sceneCardText(p, pick)];
  if (!sceneKey) {
    parts.push(`注：本次没有指定市场情境，上面按本栏目出现最多的「${SCENE_LABEL[pick] || pick}」处理；若实际情境不同，按对应情境卡的禁区与表达要求调整。`);
  }
  parts.push(`# 这个情境下各类内容大致怎么分布（只作参考，不按比例凑篇幅）\n${ratioToText(ratio, ratioSrc)}`);
  parts.push(gapsBriefText(p));
  return parts.filter(Boolean).join('\n\n');
}

/* ---------- 知识库：直接摘取归档文章正文里的真实句子，按表达功能分类 ---------- */
// 纯本地、零模型调用：只做分句、去重、规则分类与出处标注，供写新文章时学习句式与语感。
// 与「不重跑历史、每篇只调一次模型」的约束天然兼容，也不与「内容策略」页的分析结论重复。
const KNOWLEDGE_CATEGORIES = [
  { key: 'hook', label: '开篇引入', hint: '第一段的起手句，怎么把人拉进来' },
  { key: 'snapshot', label: '事实交代', hint: '用一句话把背景说清楚，不带具体日期与点位' },
  { key: 'data', label: '数字表达', hint: '怎么用数量关系做说明，具体数值不入库' },
  { key: 'attribution', label: '归因解释', hint: '把涨跌拆成原因、讲清传导机制' },
  { key: 'question', label: '设问互动', hint: '向读者发问，制造代入感' },
  { key: 'empathy', label: '共情安抚', hint: '先接住读者情绪，再说事实' },
  { key: 'analogy', label: '类比比喻', hint: '用生活化比喻解释专业概念' },
  { key: 'transition', label: '转折提醒', hint: '转向风险、约束与不确定性' },
  { key: 'takeaway', label: '观点结论', hint: '收束判断，给出一句话结论' },
  { key: 'action', label: '行动建议', hint: '可执行的投资者动作，带风险约束' },
  { key: 'product', label: '产品衔接', hint: '自然过渡到指数工具的表达' },
  { key: 'closing', label: '收尾提示', hint: '结尾收束与风险提示句' },
  { key: 'statement', label: '陈述铺垫', hint: '描述背景、解释概念的基础句' },
];

const KB_CUE_LIST = [
  { key: 'question', w: 2.0, re: /怎么办|怎么看|为什么|是否|如何|要不要|该不该|能不能|有没有|吗/g },
  { key: 'analogy', w: 2.5, re: /就像|好比|相当于|如同|类似|打个比方|可以理解为|仿佛|犹如/g },
  { key: 'empathy', w: 1.6, re: /理解|焦虑|担心|不安|恐慌|情绪|别急|难免|很正常|可以理解|不少投资者|很多人|大家可能|你是不是|持有体验|拿不住|心里/g },
  { key: 'product', w: 1.5, re: /指数基金|ETF|宽基|跟踪|费率|成份股|成分股|一键|工具|布局|中证\d+|沪深300|中证500|中证1000|创业板|科创50|红利/g },
  { key: 'action', w: 1.4, re: /建议|可以考虑|不妨|可以关注|可以分批|可以定投|逢低|分批|定投|仓位|止盈|止损|长期持有|摊薄|分散|再平衡/g },
  { key: 'attribution', w: 1.2, re: /原因|背后|由于|因为|主要是|主因|受.{0,14}(影响|扰动|拖累|提振)|推动|源于|归因|导致|使得|意味着|反映出|传导|机制/g },
  { key: 'data', w: 1.1, re: /\d+(\.\d+)?\s*(%|％|个点|基点|BP|亿元|万亿|倍|只|家|成)?|同比|环比|增速|估值|股息率|市盈率|PE|PB|利率|收益率/g },
  { key: 'snapshot', w: 1.1, re: /今日|今天|昨日|昨天|本周|上周|近期|盘中|早盘|午后|收盘|市场(整体|全天|表现|情绪)|指数|震荡|调整|回调|上涨|下跌|收涨|收跌|成交额|成交量|换手|资金|板块|轮动/g },
  { key: 'transition', w: 1.2, re: /但是|不过|然而|需要(注意|留意)|值得注意|仍(存|有|需|可能)|警惕|风险|不确定|另一方面|短期(来看|内)|中长期|后续/g },
  { key: 'takeaway', w: 1.3, re: /总的来说|整体来看|综上|总体看|总体来看|核心是|核心在于|关键是|关键在于|本质上|换句话说|一句话|所以|因此|可见/g },
  { key: 'closing', w: 3.0, re: /风险提示|投资有风险|基金有风险|仅供参考|不构成投资建议|市场有风险|谨慎决策/g },
];

const KB_SKIP = /扫码|长按|点击|关注我们|公众号|免责声明|风险揭示书|基金合同|招募说明书|广告/;
// 合规套话与数据来源脚注不是写作语感，单句过滤掉
const KB_BOILER = /风险提示[:：]|数据来源|适当性管理|风险承受能力购买|不构成任何投资建议|基金有风险|投资须谨慎|投资有风险|定期定额投资并不能|非基金宣传推介材料|仅代表本公司|包括但不限于|特有风险|不利影响或损失|投资集中度风险|退市风险|流动性风险|基金净值表现|过往业绩|业绩表现的保证|本金损失/;
const KB_MIN_LEN = 12;
const KB_MAX_LEN = 150;

/* ---------- 时效性识别：命中的句子不能进可复用话术库 ---------- */
// 复用的前提是「换个行情、换个日期还能用」。含具体时点、点位、涨跌幅、当期事件与产业数据的句子一律判为时效。
const KB_SEASONAL_PATTERNS = [
  { w: 2, re: /\d{4}\s*年|\d{1,2}\s*月\s*\d{1,2}\s*日|本周|上周|周[一二三四五六日]|昨日|昨天|今日|今天|前天|上周末|近期|最近(一周|一个月|三个月|半年|一年)|今年以来|年初至今|截至目前|截至\s*\d|上个交易日|当月|本月|上月|去年|同期|盘前|盘中|午后|尾盘|收盘/g },
  { w: 2, re: /(涨|跌|上涨|下跌|收涨|收跌|反弹|回落|回撤|大涨|大跌|飙升|重挫|走高|走低|翻红|翻绿|拉升|跳水)[^，。；]{0,8}\d+(\.\d+)?\s*(%|％|个点|点)/g },
  { w: 2, re: /\d+(\.\d+)?\s*(%|％)[^，。；]{0,6}(涨幅|跌幅|收益率|回报|收益)/g },
  { w: 2, re: /\d+(\.\d+)?\s*(点|亿元|万亿|亿份|万手|万股|亿元)/g },
  { w: 1.5, re: /成交额|成交量|换手率|北向|主力资金|资金(流入|流出)|净流入|净流出|两融|融资余额|估值分位|\d+(\.\d+)?\s*倍/g },
  { w: 1.5, re: /发布|公布|出台|落地|宣布|召开|会议|纪要|降准|降息|加息|LPR|PMI|CPI|PPI|GDP|非农|议息|财报|季报|中报|年报|公告|中标|并购|回购|减持|增持|解禁|上市首日/g },
  { w: 1.5, re: /(板块|题材|概念|赛道|行业)[^，。；]{0,8}(领涨|领跌|大涨|大跌|走强|走弱|轮动|爆发|回调|升温|退潮)/g },
  { w: 1, re: /\d+(\.\d+)?\s*(倍|家|只|款|只基金)/g },
];

function kbSeasonalScore(text) {
  const t = String(text || '');
  if (!t) return 0;
  let score = 0;
  KB_SEASONAL_PATTERNS.forEach((p) => {
    const m = t.match(p.re);
    if (m && m.length) score += Math.min(m.length, 3) * p.w;
  });
  const nums = t.match(/\d+(\.\d+)?/g);
  if (nums && nums.length >= 3) score += 1;
  return Math.round(score * 10) / 10;
}

// 本地硬阈值只用来挡掉一眼是行情数据的句子，剩下的交给模型判断与改写
const KB_SEASONAL_HARD = 3;

// 可复用信号：句子带的是表达套路（设问/类比/共情/定义/机制/方法/工具），换什么行情都能用
const KB_REUSABLE_CUES = [
  { w: 2.5, re: /就像|好比|相当于|如同|类似|打个比方|可以理解为|仿佛|犹如|通俗(地)?说|形象地说/g },
  { w: 2.0, re: /你可能|不少人|很多投资者|大家可能|是不是也|有没有发现|别急|难免|很正常|可以理解|拿不住|心里|感受/g },
  { w: 1.8, re: /所谓|指的是|意思是|简单说|换句话说|也就是说|本质上|叫做|其实就(是|像)/g },
  { w: 1.8, re: /之所以|原因(在)?于|背后(是|的逻辑)|传导|链条|根源|由于|意味着|反映出|机制/g },
  { w: 1.6, re: /建议|不妨|可以考虑|可以试试|适合|更适合|值得|关键是|核心在于|记住|第一步|先(想|问)/g },
  { w: 1.6, re: /指数基金|ETF|宽基|跟踪|费率|成份股|成分股|一键|工具/g },
  { w: 1.5, re: /很多人会问|怎么看|怎么办|为什么要|到底|究竟|是不是|有没有想过/g },
  { w: 1.2, re: /反过来说|需要注意的是|但也要看到|另一方面|换个角度/g },
];

function kbReusableScore(text) {
  const t = String(text || '');
  if (!t) return 0;
  let score = 0;
  KB_REUSABLE_CUES.forEach((p) => {
    const m = t.match(p.re);
    if (m && m.length) score += Math.min(m.length, 3) * p.w;
  });
  return Math.round(score * 10) / 10;
}

/* ---------- 三维标注：内容轴（讲什么） / 场景轴（什么行情下用） / 功能轴（说话的功能） ---------- */
// 内容轴：指数与具体基金产品的表达、金融知识投教，本身都不带时效，必须留住并单独归类。
const KB_SUBJECTS = [
  { key: 'index', label: '指数工具', hint: '讲指数、宽基、行业指数、跟踪工具的可用表达' },
  { key: 'fund', label: '基金产品', hint: '讲基金、ETF、费率、申赎、定投、仓位的可用表达' },
  { key: 'knowledge', label: '投教知识', hint: '解释概念、机制、原理、指标的投教表达，与当期行情无关' },
  { key: 'general', label: '通用表达', hint: '与产品无关的写作表达：起手、共情、转折、收束' },
];
const KB_SUBJECT_LABEL = KB_SUBJECTS.reduce((m, s) => { m[s.key] = s.label; return m; }, {});
const KB_SUBJECT_CUES = [
  { key: 'index', w: 1.2, re: /指数|宽基|沪深300|中证\s*\d+|中证A\d+|上证50|创业板指|科创50|红利指数|行业指数|主题指数|成份股|成分股|样本股|跟踪误差|一键(配置|布局|买入|跟踪)/g },
  { key: 'fund', w: 1.0, re: /基金|ETF|LOF|联接|净值|份额|申赎|申购|赎回|定投|费率|管理费|托管费|仓位|持有体验|投资组合|配置比例|摊薄|分批买入|基金投顾/g },
  { key: 'knowledge', w: 0.9, re: /所谓|指的是|意思是|本质上|定义|概念|原理|机制|传导|复利|风险溢价|波动率|久期|股息率|市盈率|市净率|估值|资产配置|再平衡|分散|相关性|微笑曲线|不可能三角|通胀|利率|流动性|机会成本|杠杆|对冲/g },
];

function kbSubject(text) {
  const t = String(text || '');
  if (!t) return 'general';
  const score = {};
  KB_SUBJECT_CUES.forEach((c) => {
    const m = t.match(c.re);
    if (m && m.length) score[c.key] = (score[c.key] || 0) + Math.min(m.length, 3) * c.w;
  });
  let best = 'general';
  let bestScore = 0.85;
  ['index', 'fund', 'knowledge'].forEach((k) => {
    if ((score[k] || 0) > bestScore) { best = k; bestScore = score[k]; }
  });
  return best;
}

// 场景轴：句子本身在讲「哪种行情下怎么表达」，这类说法换个时间照样能用，只是要带上条件
const KB_SCENE_CUES = [
  { key: 'big_down', w: 2.4, re: /大跌|暴跌|重挫|跳水|急跌|恐慌性(抛售|下跌)|断崖式?/ },
  { key: 'big_up', w: 2.4, re: /大涨|暴涨|飙升|急涨|逼空|井喷/ },
  { key: 'market_down', w: 1.6, re: /下跌|回调|调整|走弱|回落|阴跌|跌破|杀跌|亏钱|亏损|被套|割肉|套牢|净值回撤|浮亏/ },
  { key: 'market_up', w: 1.6, re: /上涨|反弹|走强|回升|走高|普涨|赚钱|浮盈|创新高/ },
  { key: 'range', w: 1.4, re: /震荡|横盘|盘整|拉锯|反复|方向不明|区间(内|震荡)|磨底/ },
  { key: 'outlook', w: 1.2, re: /展望|后市|接下来|未来(一段|几个)|下半年|明年|预计|或将|有望|大概率/ },
  { key: 'product_intro', w: 1.2, re: /这类产品|工具|配置方案|适合谁|怎么投|投资方式|产品定位/ },
  { key: 'involves_market', w: 0.8, re: /市场|行情|盘面|大盘|情绪面/ },
];

function kbSceneTags(text, fallback) {
  const t = String(text || '');
  const hits = [];
  KB_SCENE_CUES.forEach((c) => { if (c.re.test(t)) hits.push(c.key); });
  const has = (k) => hits.indexOf(k) >= 0;
  const keys = hits.filter((k) => {
    if (k === 'market_down' && has('big_down')) return false;
    if (k === 'market_up' && has('big_up')) return false;
    if (k === 'involves_market' && hits.length > 1) return false;
    return true;
  });
  if (keys.length) return keys.slice(0, 2);
  const fb = (Array.isArray(fallback) ? fallback : [])
    .filter((k) => SCENE_LABEL[k] && k !== 'other');
  return fb.length ? fb.slice(0, 2) : ['other'];
}

/* ---------- 时效判定：只丢「当期事实」，不丢「场景化说法」 ---------- */
// 复用的前提不是「绝不提涨跌」，而是「换个日期、换个对象仍然成立」。
// 所以只把「写死当期事实」的句子判为时效；「市场下跌时很多人会想赎回」这类条件化表达要留下来。
//
// 四类锚（锚住具体东西，换个时间/对象就失效）：
//   ① 时点锚：今日 / 本周 / 收盘 / 今年以来
//   ② 数字锚：涨跌幅、点位、亿元、倍数
//   ③ 事件锚：选举、议息、降准、地缘冲突、局势、财报……
//   ④ 主体锚：具体公司 / 机构 / 产品英文名、某某公司的业绩与指引
// 强锚单条命中即判时效；弱锚（政策、数据、消息、担忧……）需要叠加两条，
// 避免把「政策预期往往先反映在情绪上」这类条件化表达误杀。
const KB_EVENT_TIME = /今日|今天|昨日|昨天|前日|本周|上周|下周|周[一二三四五六日]|本月|上月|下月|当月|\d{1,2}\s*月(?:份|上旬|中旬|下旬)?|(?:上|中|下)旬|去年同期|年初至今|今年以来|截至目前|截至\s*\d|盘前|盘中|午后|尾盘|收盘|上个交易日|近期|最近(一周|一个月|三个月|半年|一年)/;
const KB_EVENT_ACTION = /发布|公布|出台|落地|宣布|召开|会议|纪要|降准|降息|加息|LPR|PMI|CPI|PPI|GDP|非农|议息|财报|季报|中报|年报|公告|中标|并购|回购|减持|增持|解禁|上市首日/;
const KB_EVENT_UNIT = /%|％|个点|基点|bp|BP|点|亿元|万亿|万元|亿份|万手|万股|倍|只|家|款/;

// 事件强锚：指向「刚刚发生的某件事」，脱离当期新闻就不成立
const KB_ANCHOR_EVENT = /选举|大选|地缘|战争|制裁|关税|贸易摩擦|谈判|峰会|议息|美联储|欧央行|日本央行|OPEC|北约|俄乌|中东|红海|台海|疫情|扰动|传闻|听证|罢工|减产|增产|非农|业绩会|电话会|招股|中标|定增|解禁|股东大会|获批|量产|投产|开工|交付|超预期|不及预期|低于预期|高于预期|缓和迹象|升温|发酵/;
// 主体强锚：指向「某家公司的经营数据」，换个季度就作废
const KB_ANCHOR_FIRM = /(业绩|营收|净利|毛利率|订单|指引|估值|出货量|市占率|装机量)[^，。；]{0,12}(超|不及|低于|高于|预增|预减|下滑|增长|回落|改善|恶化|上调|下调|符合预期|miss|beat)/;
// 指代锚：这句依赖上文才能读懂，单独拿出来没有意义
const KB_ANCHOR_PRONOUN = /相关(影响|因素|消息|政策|板块|标的|业务|公司|事件|变化|数据|担忧)|上述|受此|对此|就此|此举|此次|本次|这一(消息|事件|数据|变化|政策|表态)|其(业绩|营收|股价|表现|指引|估值|公告)/;
// 主体锚：不点名的「某家公司/某个平台」，同样是特定对象，换个对象就不成立
const KB_ANCHOR_SUBJECT = /(作为|这家|该类|此类)[^，。；]{0,14}(公司|企业|厂商|集团|平台|龙头|标的)|其(业绩|营收|指引|公告|订单|股价表现|市占率)/;
// 周期锚：具体报告期/同比口径，只对那一段数据成立
const KB_ANCHOR_PERIOD = /[一二三四]季度|上半年|下半年|全年业绩|Q[1-4]|同比|环比/;
// 弱锚：单条不足以判死，叠加两个不同弱锚才判（同一个词重复出现只算一个）
const KB_ANCHOR_WEAK = /局势|冲突|政策|监管|会议|决议|数据|消息|迹象|担忧|影响|板块|题材|概念|赛道|风口|主线|龙头|标的|个股|资金面/g;
// 投教/机制类句子：讲的是长期成立的道理，即使带「事件」「数据」这类词也不该按时效剔除
const KB_KNOWLEDGE_CUE = /所谓|指的是|意思是|本质上|本质是|原理|机制|规律|模型|因子|策略|逻辑|意味着|换句话说|打个比方|相当于|可以理解为/;
// 英文专名：CoreWeave / OpenAI / NVIDIA 这类主体名；通用缩写（ETF、CPI、REITs…）不算
const KB_EN_WORD = /[A-Za-z][A-Za-z0-9&.\-]{2,}/g;
const KB_EN_WHITELIST = /^(etf|lof|reits?|qdii|fof|cpi|ppi|gdp|pmi|lpr|mlf|slf|omo|ipo|roe|eps|esg|msci|tmt|vr|ar|saas|paas|iaas|b2b|b2c|ceo|cfo|faq|pdf|api|url|pc|app|ios|ok|miss|beat)$/i;

function kbEntityNames(text) {
  const t = String(text || '');
  const out = [];
  let m;
  KB_EN_WORD.lastIndex = 0;
  while ((m = KB_EN_WORD.exec(t)) !== null) {
    const w = m[0].replace(/[.\-]+$/, '');
    if (!w || KB_EN_WHITELIST.test(w)) continue;
    const hasLower = /[a-z]/.test(w);
    const camel = /^[A-Z][a-z]+[A-Z]/.test(w) || /[a-z][A-Z]/.test(w);
    // 全大写且不短的（NVIDIA、TESLA）或驼峰混写（CoreWeave、OpenAI）都当专名
    if (camel || !hasLower) out.push(w);
  }
  return out;
}

function kbAnchorHits(text) {
  const t = String(text || '');
  const hits = { event: false, firm: false, pronoun: false, subject: false, period: false, weak: 0, name: '', lean: false };
  if (!t) return hits;
  if (KB_KNOWLEDGE_CUE.test(t)) hits.lean = true;
  if (KB_ANCHOR_EVENT.test(t)) hits.event = true;
  if (KB_ANCHOR_FIRM.test(t)) hits.firm = true;
  if (KB_ANCHOR_PRONOUN.test(t)) hits.pronoun = true;
  if (KB_ANCHOR_SUBJECT.test(t)) hits.subject = true;
  if (KB_ANCHOR_PERIOD.test(t)) hits.period = true;
  const weak = t.match(KB_ANCHOR_WEAK);
  hits.weak = weak ? Object.keys(weak.reduce((m, w) => { m[w] = 1; return m; }, {})).length : 0;
  const names = kbEntityNames(t);
  if (names.length) hits.name = names[0];
  return hits;
}

function kbTimeBoundReason(text) {
  const t = String(text || '');
  if (!t) return '';
  if (kbSeasonalScore(t) >= KB_SEASONAL_HARD) return 'data';
  if (KB_EVENT_TIME.test(t)) return 'market';
  if (KB_EVENT_ACTION.test(t)) return 'market';
  if (/\d/.test(t) && KB_EVENT_UNIT.test(t)) return 'data';
  const a = kbAnchorHits(t);
  if (a.name || a.subject) return 'entity';
  if (a.pronoun && (a.weak >= 1 || a.period)) return 'event';
  if (!a.lean) {
    if (a.event || a.firm) return 'event';
    if (a.weak >= 2) return 'event';
    if (a.period && a.weak >= 1) return 'data';
  }
  return '';
}


function kClean(v) {
  return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim();
}

function kKey(text) {
  return kClean(text).replace(/[\s，。；：、！？,.;:!?"'“”‘’（）()【】\[\]—…·|]/g, '').toLowerCase();
}

function kList(v) {
  const arr = Array.isArray(v) ? v : [v];
  return arr.map(kClean).filter(Boolean);
}

const KB_POSITION = ['开头', '中段', '结尾'];

// 小标题不进入语句库：没有句末标点、且很短的段落（含「1、xxx，yyy」这类编号小标题）
function kbIsHeading(t) {
  if (!t) return true;
  if (/[。]$/.test(t)) return false;
  if (/[，,、：:]/.test(t)) return t.length <= 30;
  return t.length <= 26;
}

// 分句：按句末标点切分，去掉序号，过滤导航/免责类句子
function kbSplitSentences(para) {
  const out = [];
  String(para || '').split(/[。！？!?；;\n]+/).forEach((raw) => {
    // 只剥「1、」「（1）」这类列表序号，不能把「10月下旬」的 10 当序号剥掉
    let s = raw.replace(/^[\s\u3000]*(?:[（(]\d{1,2}[)）]|\d{1,2}[、.)．])\s*/, '').replace(/\s+/g, ' ').trim();
    if (!s) return;
    if (KB_SKIP.test(s) || KB_BOILER.test(s)) return;
    if (s.length < KB_MIN_LEN) return;
    if (s.length > KB_MAX_LEN) s = s.slice(0, KB_MAX_LEN);
    if (!/[。！？!?]$/.test(s)) s += '。';
    out.push(s);
  });
  return out;
}

// 按表达功能打分归类：位置权重（首句/末段）+ 线索词权重
function kbClassify(text, first, last) {
  const scores = {};
  KB_CUE_LIST.forEach((r) => {
    const m = String(text).match(r.re);
    if (m && m.length) scores[r.key] = (scores[r.key] || 0) + Math.min(m.length, 4) * r.w;
  });
  if (/[？?]/.test(text)) scores.question = (scores.question || 0) + 3;
  if (first) scores.hook = (scores.hook || 0) + 6;
  if (last) scores.closing = (scores.closing || 0) + 3.5;
  let best = 'statement';
  let bestScore = 1.05;
  Object.keys(scores).forEach((k) => {
    if (scores[k] > bestScore) { best = k; bestScore = scores[k]; }
  });
  return best;
}

function kbPosition(ratio) {
  if (ratio < 0.25) return KB_POSITION[0];
  if (ratio > 0.72) return KB_POSITION[2];
  return KB_POSITION[1];
}

/* ---------- 增量抽取：逐篇缓存分句与判定结果，只重算新增或发生变更的文章 ---------- */
// 分句、时效判定、功能分类、内容轴、场景标注都是纯本地正则，但一篇要跑几十次；
// 文章正文与标注没变时直接复用上次结果，只有新导入/重新分析过的文章才真正过一遍规则。
// 规则口径（分类词表、时效锚、长度阈值）一旦调整，必须提升 KB_RULE_VERSION，旧缓存会自动全量作废。
const KB_CACHE_SCHEMA = 1;
const KB_RULE_VERSION = 1;
const KB_CACHE_DIR = path.join(COMMUNITY_DIR, 'knowledge-cache');

function kbCacheFile(columnId) {
  return path.join(KB_CACHE_DIR, (String(columnId || '').trim() || '_all') + '.json');
}

// 便宜签名：索引里的时间戳 + 字数就能判断正文与标注是否变化，命中时不必读文章文件
function kbArticleSig(entry) {
  return String(entry.updatedAt || '') + '|' + String(entry.chars || '');
}

// 单篇抽取：一次算完这篇的保留句与当期事实句，结果可长期缓存
function kbExtractArticle(entry, art) {
  const title = kClean(entry.title || art.title || '未命名文章');
  const paras = (Array.isArray(art.paragraphs) && art.paragraphs.length
    ? art.paragraphs
    : String(art.text || '').split(/\n+/))
    .map((p) => kClean(p))
    .filter((p) => p && kKey(p) !== kKey(title));
  if (!paras.length) return null;

  const a = art.analysis || {};
  const sceneKeys = [];
  [art.scene, a.scene].concat(Array.isArray(a.sceneTags) ? a.sceneTags : []).forEach((k) => {
    const key = String(k || '');
    if (SCENE_LABEL[key] && sceneKeys.indexOf(key) < 0) sceneKeys.push(key);
  });
  if (!sceneKeys.length) sceneKeys.push('other');

  const bodyIdx = [];
  paras.forEach((p, i) => { if (!kbIsHeading(p)) bodyIdx.push(i); });
  if (!bodyIdx.length) return null;
  const firstPara = bodyIdx[0];
  const lastPara = bodyIdx[bodyIdx.length - 1];

  const rows = [];
  paras.forEach((p, pi) => {
    if (kbIsHeading(p)) return;
    kbSplitSentences(p).forEach((s, si) => {
      rows.push({ text: s, first: pi === firstPara && si === 0, last: pi === lastPara });
    });
  });
  if (!rows.length) return null;

  const kept = [];
  const seasonalRows = [];
  const seen = new Set();
  rows.forEach((r, ri) => {
    const key = kKey(r.text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const position = kbPosition(rows.length > 1 ? ri / (rows.length - 1) : 0);
    // 当期事实句单独收起来：具体数字、日期、事件换个时间就作废，不能直接复用
    const bound = kbTimeBoundReason(r.text);
    if (bound) {
      seasonalRows.push({ text: r.text, key, position, reason: bound, score: kbSeasonalScore(r.text) });
      return;
    }
    kept.push({
      text: r.text,
      key,
      position,
      cat: kbClassify(r.text, r.first, r.last),
      subject: kbSubject(r.text),
      scenes: kbSceneTags(r.text, sceneKeys),
    });
  });

  return { title, scenes: sceneKeys, sentenceTotal: rows.length, kept, seasonal: seasonalRows };
}

// 纯本地归档：逐篇摘取后跨篇合并去重，只重算有变动的文章，其余直接吃缓存
function buildKnowledgeIndex(columnId) {
  const cid = String(columnId || '').trim();
  const entries = listArticles(cid ? { columnId: cid } : {});
  const buckets = {};
  KNOWLEDGE_CATEGORIES.forEach((c) => { buckets[c.key] = new Map(); });
  const articles = [];
  const seasonal = [];
  const seasonalSeen = new Set();
  let analyzedCount = 0;
  let computedCount = 0;
  let reusedCount = 0;

  const cacheFile = kbCacheFile(cid);
  const prevCache = readJson(cacheFile, null);
  const cacheOk = !!prevCache
    && prevCache.schema === KB_CACHE_SCHEMA
    && prevCache.ruleVersion === KB_RULE_VERSION
    && prevCache.columnId === cid
    && prevCache.articles && typeof prevCache.articles === 'object';
  const prevRows = cacheOk ? prevCache.articles : {};
  const nextRows = {};
  let dirty = !cacheOk;

  entries.forEach((entry) => {
    const sig = kbArticleSig(entry);
    const prev = prevRows[entry.id];
    let item = null;
    if (prev && prev.sig === sig && Array.isArray(prev.kept) && Array.isArray(prev.seasonal)) {
      item = prev;
      reusedCount += 1;
    } else {
      const art = getArticle(entry.id);
      if (!art) return;
      const got = kbExtractArticle(entry, art);
      if (!got) return;
      item = Object.assign({ sig, at: nowText() }, got);
      computedCount += 1;
      dirty = true;
    }

    analyzedCount += 1;
    articles.push({ id: entry.id, title: item.title, scenes: item.scenes.slice(), sentences: item.sentenceTotal, importedAt: entry.importedAt || '' });

    item.kept.forEach((k) => {
      const map = buckets[k.cat] || buckets.statement;
      let row = map.get(k.key);
      if (!row) {
        row = {
          text: k.text,
          count: 0,
          scenes: [],
          subject: k.subject || kbSubject(k.text),
          articles: [],
          position: k.position,
        };
        map.set(k.key, row);
      }
      row.count += 1;
      (k.scenes || []).forEach((s) => { if (row.scenes.indexOf(s) < 0) row.scenes.push(s); });
      if (!row.articles.some((x) => x.id === entry.id)) row.articles.push({ id: entry.id, title: item.title });
    });

    (item.seasonal || []).forEach((s) => {
      if (seasonalSeen.has(s.key)) return;
      seasonalSeen.add(s.key);
      seasonal.push({
        text: s.text,
        articleId: entry.id,
        source: item.title,
        scenes: item.scenes.slice(),
        position: s.position,
        reason: s.reason,
        score: s.score,
      });
    });

    nextRows[entry.id] = {
      sig,
      at: item.at || '',
      title: item.title,
      scenes: item.scenes,
      sentenceTotal: item.sentenceTotal,
      kept: item.kept,
      seasonal: item.seasonal,
    };
  });

  if (Object.keys(nextRows).length !== Object.keys(prevRows).length) dirty = true;
  if (dirty) {
    atomicWrite(cacheFile, {
      schema: KB_CACHE_SCHEMA,
      ruleVersion: KB_RULE_VERSION,
      columnId: cid,
      generatedAt: nowText(),
      articles: nextRows,
    });
  }

  const categories = {};
  const flat = [];
  KNOWLEDGE_CATEGORIES.forEach((c) => {
    const items = Array.from(buckets[c.key].values())
      .sort((x, y) => (y.count - x.count) || x.text.localeCompare(y.text))
      .slice(0, 80)
      .map((r) => ({
        text: r.text,
        count: r.count,
        scenes: r.scenes,
        subject: r.subject || 'general',
        position: r.position,
        articles: r.articles,
        source: (r.articles[0] || {}).title || '',
      }));
    categories[c.key] = { key: c.key, label: c.label, hint: c.hint, total: items.length, items };
    items.forEach((it) => flat.push({
      category: c.key,
      label: c.label,
      text: it.text,
      count: it.count,
      scenes: it.scenes,
      subject: it.subject,
      subjectLabel: KB_SUBJECT_LABEL[it.subject] || KB_SUBJECT_LABEL.general,
      position: it.position,
      source: it.source,
    }));
  });

  const subjects = {};
  KB_SUBJECTS.forEach((s) => { subjects[s.key] = { key: s.key, label: s.label, hint: s.hint, total: 0, items: [] }; });
  flat.forEach((it) => {
    const g = subjects[it.subject] || subjects.general;
    g.total += 1;
    g.items.push(it);
  });
  Object.keys(subjects).forEach((k) => {
    subjects[k].items.sort((x, y) => (y.count - x.count) || x.text.localeCompare(y.text));
    if (subjects[k].items.length > 120) subjects[k].items = subjects[k].items.slice(0, 120);
  });

  const sceneGroups = {};
  SCENE_KEYS.forEach((k) => { sceneGroups[k] = { key: k, label: SCENE_LABEL[k] || '', total: 0, items: [] }; });
  flat.forEach((it) => {
    (it.scenes && it.scenes.length ? it.scenes : ['other']).forEach((sk) => {
      const g = sceneGroups[sk] || sceneGroups.other;
      g.total += 1;
      g.items.push(it);
    });
  });
  Object.keys(sceneGroups).forEach((k) => {
    sceneGroups[k].items.sort((x, y) => (y.count - x.count) || x.text.localeCompare(y.text));
    if (sceneGroups[k].items.length > 120) sceneGroups[k].items = sceneGroups[k].items.slice(0, 120);
  });

  return {
    columnId: cid,
    generatedAt: nowText(),
    articleCount: entries.length,
    analyzedCount,
    newCount: computedCount,
    cachedCount: reusedCount,
    ruleVersion: KB_RULE_VERSION,
    articles,
    sentences: flat,
    categories,
    subjects,
    subjectTotals: KB_SUBJECTS.reduce((m, s) => { m[s.key] = subjects[s.key].total; return m; }, {}),
    sceneGroups,
    sceneTotals: SCENE_KEYS.reduce((m, k) => { m[k] = sceneGroups[k].total; return m; }, {}),
    totals: KNOWLEDGE_CATEGORIES.reduce((m, c) => { m[c.key] = categories[c.key].total; return m; }, {}),
    totalSentences: flat.length,
    seasonal: {
      total: seasonal.length,
      samples: seasonal
        .slice()
        .sort((x, y) => (y.score - x.score) || x.text.localeCompare(y.text))
        .slice(0, 80),
    },
  };
}

function kBigrams(text) {
  const t = String(text || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i += 1) set.add(t.slice(i, i + 2));
  return set;
}

// 检索：按目标情境 + 素材关键词 + 复用频次打分，每类挑 top-N 条具体片段
function knowledgeSnippets(columnId, opts = {}) {
  const index = opts.index || buildKnowledgeIndex(columnId);
  const scene = String(opts.scene || '').trim();
  const sceneLabel = SCENE_LABEL[scene] || '';
  const product = kClean(opts.product);
  const query = kBigrams([kClean(opts.material), kClean(opts.requirement)].join(' '));
  const perCategory = Math.max(1, Number(opts.perCategory) || 2);
  const limit = Math.max(perCategory, Number(opts.limit) || 20);

  const scoreOf = (item) => {
    let s = 0;
    if (scene && item.scenes.indexOf(scene) >= 0) s += 4;
    if (product && kClean(item.text).indexOf(product) >= 0) s += 3;
    if (query.size) {
      const bg = kBigrams(item.text);
      let hit = 0;
      bg.forEach((g) => { if (query.has(g)) hit += 1; });
      s += hit * 0.35;
    }
    s += Math.min(item.count || 1, 5) * 0.4;
    return s;
  };

  const groups = [];
  const flat = [];
  KNOWLEDGE_CATEGORIES.forEach((c) => {
    const pool = (index.categories[c.key] ? index.categories[c.key].items : [])
      .map((it) => ({ it, score: scoreOf(it) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, perCategory)
      .map((x) => ({
        category: c.key,
        label: c.label,
        text: x.it.text,
        position: x.it.position,
        count: x.it.count,
        scenes: x.it.scenes,
        source: x.it.source || '',
      }));
    if (!pool.length) return;
    groups.push({ key: c.key, label: c.label, hint: c.hint, items: pool });
    pool.forEach((p) => { if (flat.length < limit) flat.push(p); });
  });

  return {
    scene,
    sceneLabel,
    articleCount: index.analyzedCount,
    totals: index.totals,
    groups,
    flat,
    count: flat.length,
  };
}

// 把检索结果拼成可直接塞进提示词的语句样本块
const KB_PROMPT_CLIP = 96;

/* ---------- 知识库 AI 总结：把「换个行情还能用」的表达抽象成句式模板 ---------- */
// 本地只负责分句、去重、剔除时效句；抽象与归纳交给模型，避免把当期行情当成可复用话术。
const KNOWLEDGE_AI_DIR = path.join(COMMUNITY_DIR, 'knowledge-ai');

function knowledgeAiFile(columnId) {
  return path.join(KNOWLEDGE_AI_DIR, String(columnId || '').trim() + '.json');
}

function getKnowledgeAi(columnId) {
  const cid = String(columnId || '').trim();
  if (!cid) return null;
  const data = readJson(knowledgeAiFile(cid), null);
  return data && (data.categories || data.groups) ? data : null;
}

function saveKnowledgeAi(columnId, data) {
  atomicWrite(knowledgeAiFile(columnId), data);
  return data;
}

// 记录「哪些文章的素材已经参与过总结」：签名不变就不再重复喂给模型
function knowledgeAiMaterial(index) {
  const map = {};
  ((index || {}).articles || []).forEach((a) => {
    if (a && a.id) map[a.id] = String(a.sig || '');
  });
  return map;
}

// 三种模式：full = 首次没有历史结论，全量抽象；incremental = 只补新文章的素材；none = 没有新素材，别调模型
function knowledgeAiDelta(index, prevAi) {
  const totalCount = Number((index || {}).analyzedCount || 0);
  const prevMaterial = (prevAi && prevAi.material && typeof prevAi.material === 'object') ? prevAi.material : null;
  const prevGroups = (prevAi && Array.isArray(prevAi.groups)) ? prevAi.groups : [];
  if (!prevAi || !prevMaterial || !prevGroups.length) {
    return { mode: 'full', newIds: [], newCount: totalCount, totalCount, coveredCount: 0 };
  }
  const newIds = [];
  ((index || {}).articles || []).forEach((a) => {
    if (a && a.id && prevMaterial[a.id] !== String(a.sig || '')) newIds.push(a.id);
  });
  const coveredCount = Object.keys(prevMaterial).length;
  if (!newIds.length) return { mode: 'none', newIds, newCount: 0, totalCount, coveredCount };
  return { mode: 'incremental', newIds, newCount: newIds.length, totalCount, coveredCount };
}

// 每类取若干条代表句喂给模型：只给可复用候选，不含行情数据句
// newIds 不为空时只保留「完全由这些新文章贡献」的句子，老文章已贡献过的句子不再重复喂
function knowledgeAiInput(index, perCategory, newIds) {
  const n = Math.max(2, Number(perCategory) || 6);
  const only = Array.isArray(newIds) && newIds.length ? new Set(newIds) : null;
  const groups = [];
  KNOWLEDGE_CATEGORIES.forEach((c) => {
    let items = (((index || {}).categories || {})[c.key] || {}).items || [];
    if (only) {
      items = items.filter((it) => {
        const arts = it.articles || [];
        return arts.length > 0 && arts.every((a) => only.has(a.id));
      });
    }
    if (!items.length) return;
    groups.push({
      key: c.key,
      label: c.label,
      hint: c.hint,
      items: items.slice(0, n).map((it) => ({
        text: clipText(it.text, 90),
        subject: it.subject || 'general',
        scenes: (it.scenes && it.scenes.length) ? it.scenes : ['other'],
      })),
    });
  });
  return groups;
}

// 时效句样本：本身不能复用，但句式骨架常常可以；交给模型去具体化（所有具体信息换成 ＿＿）
function knowledgeAiSeasonalInput(index, limit, newIds) {
  const n = Math.max(0, Number(limit) || 0);
  if (!n) return [];
  const only = Array.isArray(newIds) && newIds.length ? new Set(newIds) : null;
  let samples = ((index || {}).seasonal || {}).samples || [];
  if (only) samples = samples.filter((x) => x && only.has(x.articleId));
  const market = samples.filter((x) => x.reason === 'market');
  const data = samples.filter((x) => x.reason !== 'market');
  return market.concat(data).slice(0, n).map((x) => clipText(x.text, 90));
}

const KB_AI_SCHEMA = `{
  "headline": "一句话概括本栏目的可复用表达资产（不超过 60 字）",
  "groups": [
    {
      "subject": "内容轴 key（index / fund / knowledge / general）",
      "scene": "场景轴 key（market_up / market_down / big_up / big_down / range / involves_market / outlook / product_intro / other）",
      "category": "功能轴 key（只能用给定功能分类里的 key）",
      "templates": [
        {
          "pattern": "带 ＿＿ 占位符的可复用句式模板",
          "usage": "什么内容轴、什么场景下用这句话（不超过 40 字）",
          "taboo": "什么情况下不要这么用（不超过 40 字）"
        }
      ]
    }
  ],
  "style": {
    "tone": "整体语气（不超过 40 字）",
    "rhythm": "句子与段落节奏（不超过 40 字）",
    "density": "信息密度与举例方式（不超过 40 字）",
    "person": "人称与读者关系（不超过 40 字）"
  },
  "doNot": ["写作禁区，逐条列出"]
}`;

function buildKnowledgeAiMessages(column, index, opts = {}) {
  const col = column || {};
  const delta = opts.delta || {};
  const incremental = delta.mode === 'incremental' && Array.isArray(delta.newIds) && delta.newIds.length > 0;
  const newIds = incremental ? delta.newIds : null;
  const prevAi = incremental ? (opts.prevAi || null) : null;
  const groups = knowledgeAiInput(index, opts.perCategory, newIds);
  const seasonalTotal = ((index || {}).seasonal || {}).total || 0;
  const seasonalLines = knowledgeAiSeasonalInput(
    index,
    opts.seasonalSample === undefined ? (incremental ? 20 : 30) : opts.seasonalSample,
    newIds,
  );
  const subjTotals = (index || {}).subjectTotals || {};
  const sceneTotals = (index || {}).sceneTotals || {};
  const catText = groups.map((g) => {
    const lines = ['· ' + g.label + '（' + g.hint + '，category = ' + g.key + '）'];
    g.items.forEach((it) => {
      const tag = '[' + (KB_SUBJECT_LABEL[it.subject] || KB_SUBJECT_LABEL.general)
        + '｜' + it.scenes.map((k) => SCENE_LABEL[k] || '').filter(Boolean).join('+') + ']';
      lines.push('  - ' + tag + ' ' + it.text);
    });
    return lines.join('\n');
  }).join('\n\n');

  const keyLine = KNOWLEDGE_CATEGORIES.map((c) => c.key + '=' + c.label).join(' / ');
  const subjLine = KB_SUBJECTS.map((s) => s.key + '=' + s.label + '（' + s.hint + '）').join(' / ');
  const sceneLine = SCENE_KEYS.map((k) => k + '=' + SCENE_LABEL[k]).join(' / ');

  const subjBreakdown = '其中指数工具 ' + (subjTotals.index || 0) + '、基金产品 ' + (subjTotals.fund || 0)
    + '、投教知识 ' + (subjTotals.knowledge || 0) + '、通用表达 ' + (subjTotals.general || 0);

  const system = '你是金融机构内容团队里的语料编辑，擅长从大量稿件中提炼「可复用表达资产」。\n'
    + '现在你要做的是：把给定栏目近年文章里的句子，抽象成【换个时间、换个行情仍然能用】的话术模板。\n'
    + '四条硬要求：\n'
    + '1. 模板里不许出现任何具体数字、百分比、点位、金额、日期、时点（如「本月」「本周」「今日」）、具体产品名、具体公司名、具体政策或市场事件；\n'
    + '2. 需要落具体信息的位置一律写成 ＿＿ 占位符，例如「很多人会问：＿＿到底是个什么东西？」；\n'
    + '3. 只提炼表达层面的东西：起手方式、设问方式、共情方式、归因套路、类比方式、转折方式、收束方式、产品衔接方式；不要提炼观点、结论或判断；\n'
    + '4. 候选句和时效句样本都不能照抄：候选句可以提炼成模板；时效句只允许抽出句式骨架，把所有具体信息换成 ＿＿，连骨架都没法抽就直接跳过。\n'
    + '关于「什么能复用」的判断口径（很重要，不要误杀）：\n'
    + '- 讲指数工具（宽基、行业指数、跟踪误差等）、讲基金产品（ETF、费率、定投、申赎、仓位等）、讲金融知识（复利、估值、风险溢价、波动率等）的表达，本身与当期行情无关，都属于可复用，必须提炼；\n'
    + '- 讲「某类行情下该怎么表达」的条件化说法（如「市场大跌时先接住情绪再讲长期」）也可复用，但要标清适用场景；\n'
    + '- 只有写死当期事实的句子（具体涨跌数字、具体日期时点、具体政策/财报事件）才不可复用。\n'
    + '关于「什么必须跳过」（同样重要）：\n'
    + '- 点着某家具体公司、某只具体个股、某个具体市场事件（选举、地缘冲突、议息、某次财报、某笔订单）说事，脱离了那个对象就不成立的，跳过；\n'
    + '- 依赖上文才读得懂的指代表述（「相关影响」「上述因素」「受此影响」「其业绩」），跳过；\n'
    + '- 例外：如果它本身已经写成不绑定具体对象的条件化句式（如「业绩不及预期时，先区分是行业问题还是公司问题」），可以提炼，并标清场景。\n'
    + '每条模板必须同时标注三件事：content 内容轴（subject）、适用场景（scene）、表达功能（category）。\n'
    + (incremental
      ? '本次是【增量补充】：话术库里已经存着上一版模板，这次只处理新增文章带来的素材。\n'
        + '- 已经收录的模板不要重复输出，也不要换个说法重写一遍；\n'
        + '- 只补充已有模板没覆盖到的新写法，或同一功能下更精确、更可操作的表达；\n'
        + '- 如果新增素材没有带来任何新写法，groups 直接返回空数组 []，不要为了凑数硬造模板。\n'
      : '')
    + '输出严格为 JSON，不要输出任何解释文字。';

  const scaleLine = incremental
    ? '【规模】本次增量：新增 ' + delta.newCount + ' 篇正文参与抽象（累计已解析 ' + ((index || {}).analyzedCount || 0) + ' 篇）；'
      + '本次只把新增文章贡献的句子交给你，累计可复用句 ' + ((index || {}).totalSentences || 0) + ' 条（' + subjBreakdown + '）；'
      + '本地另剔除 ' + seasonalTotal + ' 条当期事实句（含具体数字、时点或当期事件），其中 ' + seasonalLines.length + ' 条来自本次新增文章，抽出来供你抽骨架。'
    : '【规模】已解析 ' + ((index || {}).analyzedCount || 0) + ' 篇正文；可复用句 ' + ((index || {}).totalSentences || 0)
      + ' 条（' + subjBreakdown + '）；'
      + '本地另剔除 ' + seasonalTotal + ' 条当期事实句（含具体数字、时点或当期事件），其中 '
      + seasonalLines.length + ' 条抽出来供你抽骨架。';

  const prevGroups = incremental && prevAi && Array.isArray(prevAi.groups) ? prevAi.groups : [];
  let existingBlock = '';
  if (incremental) {
    const lines = [];
    prevGroups.forEach((g) => {
      (g.templates || []).forEach((t) => {
        const tag = '[' + (g.subjectLabel || '') + '｜' + (g.sceneLabel || '')
          + (g.categoryLabel ? '｜' + g.categoryLabel : '') + ']';
        lines.push('  - ' + tag + ' ' + t.pattern);
      });
    });
    existingBlock = '【话术库已收录的模板（不要重复输出）】\n'
      + (lines.length ? lines.join('\n') : '（暂无）') + '\n\n';
  }

  const user = '【栏目】' + (col.name || '未命名栏目') + (col.desc ? '（' + col.desc + '）' : '') + '\n'
    + scaleLine + '\n'
    + '【场景分布】' + Object.keys(sceneTotals).filter((k) => sceneTotals[k]).map((k) => (SCENE_LABEL[k] || k) + ' ' + sceneTotals[k]).join('；') + '\n\n'
    + existingBlock
    + '【候选表达（行首标签 = [内容轴｜场景]，末尾 category = 表达功能）】'
    + (incremental ? '（仅本次新增文章的句子）' : '') + '\n\n'
    + (catText || '（本次新增文章没有产出新的候选句）') + '\n\n'
    + '【可用的三维取值】\n'
    + '内容轴 subject：' + subjLine + '\n'
    + '场景轴 scene：' + sceneLine + '\n'
    + '功能轴 category：' + keyLine + '\n\n'
    + '【时效句样本（禁止照抄，只允许抽句式骨架）】\n'
    + '这些句子写死的是当期行情、时事或产业动态，换个日期就作废，所以不能直接进话术库；'
    + '但它们的起手、归因、收束方式常常可以复用。请把里面的数字、日期、时点、事件名、具体涨跌全部换成 ＿＿ 之后再抽象，'
    + '并标清它适用的场景，让它变成「某类行情下可以拿来用」的条件化模板。\n'
    + (seasonalLines.length ? seasonalLines.map((t, i) => (i + 1) + '. ' + t).join('\n') : '（无）') + '\n\n'
    + '【输出要求】\n'
    + '1) 按「内容轴 × 场景 × 功能」组合输出 groups；同一个内容轴下不同场景要分开成组，不要合并；\n'
    + (incremental
      ? '2) 只输出「已收录模板清单」里没有的新写法；意思相同、只换了词的说法不要输出；\n'
        + '3) 每组最多补 2 条；没有新写法就把 groups 输出成 []；style 与 doNot 只在发现新的共性时才重写，否则留空；\n'
        + '4) 内容轴、场景、功能三个标注必须落在给定取值里。\n'
      : '2) 指数工具、基金产品、投教知识这三类要尽量覆盖到，它们不因行情变化而失效；\n'
        + '3) 每组提炼 2–3 条模板；没有可提炼内容的组合直接不输出；\n'
        + '4) style 与 doNot 要基于这些句子的共同特征写，不要写空话。\n')
    + '输出 JSON，结构如下：\n' + KB_AI_SCHEMA;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

// 模型偶尔会把具体信息漏在模板里。这里就地把它换成 ＿＿ 尽量救回来，
// 只有换完仍残留数字、或者仍被判定成时效表达，才丢弃这条模板。
const KB_PATTERN_UNIT = '万亿元|亿元|万元|万亿|亿份|万手|万股|个交易日|只基金|个百分点|bp|BP|元|万|亿|倍|成|点|年|月|日|号|时|分|周|只|家|款|位|次|%|％';
// 模板里如果还锚着具体主体/当期事件，同样不算可复用；但已经条件化的句式放行
const KB_PATTERN_COND = /时|如果|一旦|若|当|往往|通常|长期|分批|先|再|与其|不如/;
function kbPatternAnchored(s) {
  const t = String(s || '');
  if (!t) return false;
  const a = kbAnchorHits(t);
  if (a.name) return true;
  const cond = KB_PATTERN_COND.test(t);
  if (!cond && (a.event || a.firm || a.subject)) return true;
  return false;
}
function kbAbstractPattern(text) {
  let s = kClean(text);
  if (!s) return '';
  s = s.replace(/[_＿]{1,}/g, '＿＿');
  const numRe = new RegExp('[+\\-−±]?\\s*\\d+(?:\\.\\d+)?\\s*(?:' + KB_PATTERN_UNIT + ')?', 'g');
  s = s.replace(numRe, '＿＿');
  s = s.replace(/＿{2,}/g, '＿＿');
  s = s.replace(/\s{2,}/g, ' ').trim();
  if (/\d/.test(s)) return '';
  if (kbSeasonalScore(s) >= KB_SEASONAL_HARD) return '';
  if (kbPatternAnchored(s)) return '';
  if (s.length < KB_MIN_LEN || s.length > 120) return '';
  return s;
}

// 模板清洗：抽骨架 → 数字/时点换 ＿＿ → 通不过校验的丢弃
function kbCleanTemplates(list, limit) {
  const max = Math.max(1, Number(limit) || 3);
  const out = [];
  (Array.isArray(list) ? list : []).forEach((t) => {
    // 模板里不许残留任何数字或时点：可复用的前提是换个行情、换个日期还能用
    const pattern = kbAbstractPattern(t && t.pattern);
    if (!pattern) return;
    if (out.some((x) => x.pattern === pattern)) return;
    out.push({
      pattern,
      usage: clipText(t && t.usage, 80),
      taboo: clipText(t && t.taboo, 80),
    });
  });
  return out.slice(0, max);
}

// 一个分组的身份由「内容轴 | 场景 | 功能」唯一确定
function kbMakeGroup(subjectKey, sceneKey, catKey) {
  const sk = KB_SUBJECT_LABEL[subjectKey] ? subjectKey : 'general';
  const ck = SCENE_LABEL[sceneKey] ? sceneKey : 'other';
  const gk = KNOWLEDGE_CATEGORIES.some((c) => c.key === catKey) ? catKey : '';
  const def = gk ? KNOWLEDGE_CATEGORIES.find((c) => c.key === gk) : null;
  return {
    id: sk + '|' + ck + '|' + gk,
    subject: sk,
    subjectLabel: KB_SUBJECT_LABEL[sk],
    scene: ck,
    sceneLabel: SCENE_LABEL[ck] || '',
    category: gk,
    categoryLabel: def ? def.label : '',
    label: KB_SUBJECT_LABEL[sk] + ' · ' + (SCENE_LABEL[ck] || '') + (def ? ' · ' + def.label : ''),
    templates: [],
  };
}

// 往分组里追加模板：同组按 pattern 去重，每组不超过 cap 条
function kbPutGroup(groupMap, group, templates, cap) {
  const max = Math.max(1, Number(cap) || 4);
  if (!templates.length) return;
  const cur = groupMap.get(group.id) || group;
  templates.forEach((t) => {
    if (cur.templates.length >= max) return;
    if (cur.templates.some((x) => x.pattern === t.pattern)) return;
    cur.templates.push(t);
  });
  if (cur.templates.length) groupMap.set(group.id, cur);
}

// 把模型给的 groups（三维）或旧版 categories（只有功能轴）折进同一个分组表
function kbCollectGroups(src, groupMap, cap) {
  const s = (src && typeof src === 'object') ? src : {};
  // 新格式：groups（内容轴 × 场景 × 功能）；旧格式：categories（只有功能轴）
  const rawGroups = Array.isArray(s.groups) ? s.groups : [];
  const rawCats = Array.isArray(s.categories)
    ? s.categories
    : (s.categories && typeof s.categories === 'object'
      ? Object.keys(s.categories).map((k) => Object.assign({ key: k }, s.categories[k] || {}))
      : []);

  rawGroups.forEach((g) => {
    if (!g || typeof g !== 'object') return;
    kbPutGroup(
      groupMap,
      kbMakeGroup(clipText(g.subject, 20), clipText(g.scene, 30), clipText(g.category, 30)),
      kbCleanTemplates(g.templates, 3),
      cap,
    );
  });
  rawCats.forEach((c) => {
    if (!c || typeof c !== 'object') return;
    kbPutGroup(
      groupMap,
      kbMakeGroup('general', 'other', clipText(c.key, 30)),
      kbCleanTemplates(c.templates, 3),
      cap,
    );
  });
  return groupMap;
}

// 由已归并好的 groups 汇总出功能轴 / 内容轴 / 场景轴切片 + style / doNot / meta
function kbAssembleAi(fields) {
  const f = fields || {};
  const index = f.index || {};
  const metaIn = f.meta || {};
  const headline = clipText(f.headline, 160);
  const groups = (Array.isArray(f.groups) ? f.groups : [])
    .filter((g) => g && Array.isArray(g.templates) && g.templates.length);

  const categories = {};
  const subjects = {};
  const sceneGroups = {};
  KB_SUBJECTS.forEach((s) => { subjects[s.key] = { key: s.key, label: s.label, hint: s.hint, templates: [] }; });
  SCENE_KEYS.forEach((k) => { sceneGroups[k] = { key: k, label: SCENE_LABEL[k] || '', templates: [] }; });

  groups.forEach((g) => {
    const catDef = KNOWLEDGE_CATEGORIES.find((c) => c.key === g.category);
    if (catDef) {
      if (!categories[catDef.key]) {
        categories[catDef.key] = { key: catDef.key, label: catDef.label, hint: catDef.hint, templates: [] };
      }
      g.templates.forEach((t) => {
        if (categories[catDef.key].templates.length < 6
          && !categories[catDef.key].templates.some((x) => x.pattern === t.pattern)) {
          categories[catDef.key].templates.push(t);
        }
      });
    }
    const sb = subjects[g.subject] || subjects.general;
    g.templates.forEach((t) => {
      if (sb.templates.length < 8 && !sb.templates.some((x) => x.pattern === t.pattern)) {
        sb.templates.push(Object.assign({}, t, { sceneLabel: g.sceneLabel, categoryLabel: g.categoryLabel }));
      }
    });
    const sc = sceneGroups[g.scene] || sceneGroups.other;
    g.templates.forEach((t) => {
      if (sc.templates.length < 8 && !sc.templates.some((x) => x.pattern === t.pattern)) {
        sc.templates.push(Object.assign({}, t, { subjectLabel: g.subjectLabel, categoryLabel: g.categoryLabel }));
      }
    });
  });

  const styleSrc = (f.style && typeof f.style === 'object') ? f.style : {};
  const style = {
    tone: clipText(styleSrc.tone, 80),
    rhythm: clipText(styleSrc.rhythm, 80),
    density: clipText(styleSrc.density, 80),
    person: clipText(styleSrc.person, 80),
  };
  const doNot = (Array.isArray(f.doNot) ? f.doNot : [])
    .map((x) => clipText(x, 90)).filter(Boolean).slice(0, 8);

  const templateCount = groups.reduce((n, g) => n + g.templates.length, 0);

  return {
    schema: 3,
    headline,
    groups,
    categories,
    subjects,
    sceneGroups,
    style,
    doNot,
    material: (f.material && typeof f.material === 'object') ? f.material : {},
    meta: {
      articleCount: index.articleCount || 0,
      analyzedCount: index.analyzedCount || 0,
      sentenceCount: index.totalSentences || 0,
      seasonalCount: ((index || {}).seasonal || {}).total || 0,
      templateCount,
      groupCount: groups.length,
      subjectTotals: KB_SUBJECTS.reduce((m, s) => { m[s.key] = subjects[s.key].templates.length; return m; }, {}),
      sceneTotals: SCENE_KEYS.reduce((m, k) => { m[k] = sceneGroups[k].templates.length; return m; }, {}),
      mode: metaIn.mode || 'full',
      newArticleCount: Number(metaIn.newArticleCount) || 0,
      prevTemplateCount: Number(metaIn.prevTemplateCount) || 0,
      addedTemplateCount: Number(metaIn.addedTemplateCount) || 0,
      model: clipText(metaIn.model, 60),
      generatedAt: nowText(),
    },
  };
}

function normalizeKnowledgeAi(raw, index, meta = {}) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const headline = clipText(src.headline, 160);
  if (!headline && !meta.allowEmpty) throw new Error('模型结果缺少可复用话术总览，未保存');

  const groups = Array.from(kbCollectGroups(src, new Map(), 4).values());
  if (!groups.length && !meta.allowEmpty) throw new Error('模型没有给出可用的可复用模板，未保存');

  return kbAssembleAi({
    headline: headline || '（本次未新增可复用模板）',
    groups,
    style: src.style,
    doNot: src.doNot,
    index,
    material: knowledgeAiMaterial(index),
    meta: {
      model: meta.model,
      mode: meta.mode || 'full',
      newArticleCount: meta.newArticleCount,
    },
  });
}

// 增量：上一版结论原样保留，只把本次新文章带来的模板并进去；没新模板也要回写 material，避免同一批文章反复重算
function mergeKnowledgeAi(prevAi, deltaAi, index, meta = {}) {
  const prevGroups = (prevAi && Array.isArray(prevAi.groups)) ? prevAi.groups : [];
  const deltaGroups = (deltaAi && Array.isArray(deltaAi.groups)) ? deltaAi.groups : [];
  const prevCount = prevGroups.reduce((n, g) => n + ((g && Array.isArray(g.templates) && g.templates.length) || 0), 0);
  const groupMap = new Map();

  prevGroups.forEach((g) => {
    if (!g || !Array.isArray(g.templates) || !g.templates.length) return;
    const kept = g.templates.map((t) => ({
      pattern: clipText(t && t.pattern, 120),
      usage: clipText(t && t.usage, 80),
      taboo: clipText(t && t.taboo, 80),
    })).filter((t) => t.pattern);
    kbPutGroup(groupMap, kbMakeGroup(g.subject, g.scene, g.category), kept, 6);
  });
  deltaGroups.forEach((g) => {
    if (!g || !Array.isArray(g.templates) || !g.templates.length) return;
    kbPutGroup(groupMap, kbMakeGroup(g.subject, g.scene, g.category), g.templates, 6);
  });

  const groups = Array.from(groupMap.values());
  const templateCount = groups.reduce((n, g) => n + g.templates.length, 0);

  const prevStyle = (prevAi && prevAi.style) || {};
  const deltaStyle = (deltaAi && deltaAi.style) || {};
  const style = {
    tone: clipText(deltaStyle.tone, 80) || clipText(prevStyle.tone, 80),
    rhythm: clipText(deltaStyle.rhythm, 80) || clipText(prevStyle.rhythm, 80),
    density: clipText(deltaStyle.density, 80) || clipText(prevStyle.density, 80),
    person: clipText(deltaStyle.person, 80) || clipText(prevStyle.person, 80),
  };
  const doNot = [];
  [].concat(
    (prevAi && Array.isArray(prevAi.doNot)) ? prevAi.doNot : [],
    (deltaAi && Array.isArray(deltaAi.doNot)) ? deltaAi.doNot : [],
  ).forEach((x) => {
    const v = clipText(x, 90);
    if (v && !doNot.includes(v)) doNot.push(v);
  });

  return kbAssembleAi({
    headline: clipText(deltaAi && deltaAi.headline, 160) || clipText(prevAi && prevAi.headline, 160),
    groups,
    style,
    doNot: doNot.slice(0, 8),
    index,
    material: knowledgeAiMaterial(index),
    meta: {
      model: meta.model,
      mode: 'incremental',
      newArticleCount: Number(meta.newArticleCount) || 0,
      prevTemplateCount: prevCount,
      addedTemplateCount: Math.max(0, templateCount - prevCount),
    },
  });
}

function kbTemplateLine(t) {
  const bits = ['模板：' + t.pattern];
  if (t.usage) bits.push('用途：' + t.usage);
  if (t.taboo) bits.push('禁忌：' + t.taboo);
  return '- ' + bits.join(' ｜ ');
}

function formatKnowledgeAiBlock(ai, opts = {}) {
  if (!ai || (!ai.groups && !ai.categories)) return '';
  const scene = String(opts.scene || '').trim();
  const groups = Array.isArray(ai.groups) ? ai.groups.filter((g) => g && g.templates && g.templates.length) : [];
  const rows = [];
  const pickCats = (Array.isArray(opts.cats) && opts.cats.length) ? new Set(opts.cats) : null;
  const keepCat = (label) => !pickCats || !label || pickCats.has(label);

  if (groups.length) {
    const ordered = groups.slice().sort((a, b) => {
      const av = scene && a.scene === scene ? 0 : 1;
      const bv = scene && b.scene === scene ? 0 : 1;
      return av - bv;
    });
    const bySubject = {};
    ordered.forEach((g) => {
      if (!keepCat(g.categoryLabel)) return;
      const k = KB_SUBJECT_LABEL[g.subject] ? g.subject : 'general';
      (bySubject[k] = bySubject[k] || []).push(g);
    });
    KB_SUBJECTS.forEach((s) => {
      const list = bySubject[s.key];
      if (!list || !list.length) return;
      rows.push('◆ ' + s.label + '（' + s.hint + '）');
      list.forEach((g) => {
        const head = [
          g.sceneLabel ? '场景：' + g.sceneLabel : '',
          g.categoryLabel ? '功能：' + g.categoryLabel : '',
        ].filter(Boolean).join(' ｜ ');
        if (head) rows.push('  · ' + head);
        g.templates.forEach((t) => rows.push('    ' + kbTemplateLine(t)));
      });
    });
  } else {
    KNOWLEDGE_CATEGORIES.forEach((c) => {
      const cat = ai.categories[c.key];
      if (!cat || !Array.isArray(cat.templates) || !cat.templates.length) return;
      if (!keepCat(cat.label)) return;
      rows.push('◆ ' + cat.label + '（' + cat.hint + '）');
      cat.templates.forEach((t) => rows.push('  ' + kbTemplateLine(t)));
    });
  }
  if (!rows.length) return '';

  const lines = ['【知识库 · 可复用话术模板（AI 从本栏目历史文章抽象，已剔除具体数字、时点与当期事件）】'];
  const head = [];
  if (ai.headline) head.push(ai.headline);
  head.push('用法：把模板里的 ＿＿ 换成本次素材；模板只提供句式与表达套路，禁止填入历史数字、历史日期或历史行情表现');
  head.push('模板按内容轴分组（指数工具 / 基金产品 / 投教知识 / 通用表达），并标明了适用场景；本次目标情境优先使用对应场景的模板');
  lines.push(head.join('；'));
  const st = ai.style || {};
  const stBits = [];
  if (st.tone) stBits.push('语气：' + st.tone);
  if (st.rhythm) stBits.push('节奏：' + st.rhythm);
  if (st.density) stBits.push('信息密度：' + st.density);
  if (st.person) stBits.push('人称视角：' + st.person);
  if (stBits.length) lines.push('写作风格：' + stBits.join('；'));
  lines.push('');
  lines.push(rows.join('\n'));
  if (Array.isArray(ai.doNot) && ai.doNot.length) {
    lines.push('');
    lines.push('禁区：' + ai.doNot.map((x, i) => (i + 1) + ') ' + x).join('；'));
  }
  return lines.join('\n');
}

function formatKnowledgeBlock(kb, ai, opts = {}) {
  const aiBlock = formatKnowledgeAiBlock(ai, opts);
  const hasKb = kb && Array.isArray(kb.flat) && kb.flat.length;
  if (aiBlock) {
    const lines = [aiBlock];
    if (hasKb) {
      const n = Math.min(kb.flat.length, 6);
      lines.push('');
      lines.push('【原句参考（只作语感示例，共 ' + n + ' 条，禁止照抄、禁止把其中的历史数据当成本次事实）】');
      kb.flat.slice(0, n).forEach((it) => {
        const src = it.source ? '（《' + it.source + '》）' : '';
        lines.push('- ' + clipText(it.text, KB_PROMPT_CLIP) + src);
      });
    }
    return lines.join('\n');
  }
  if (!hasKb) return '';
  const lines = ['【知识库 · 本栏目历史文章的真实句子（按表达功能分类）】'];
  const head = [];
  if (kb.sceneLabel) head.push('目标情境：' + kb.sceneLabel);
  head.push('句子摘自该栏目 ' + (kb.articleCount || 0) + ' 篇已归档文章');
  head.push('用法：学习其句式、语气、节奏与信息密度，用本次素材改写后写进新文章；不要照抄原句，也不要把历史数据当成本次事实');
  lines.push(head.join('；'));
  kb.groups.forEach((g) => {
    lines.push('');
    lines.push('· ' + g.label + '（' + g.hint + '）');
    g.items.forEach((it) => {
      const src = it.source ? '（《' + it.source + '》）' : '';
      lines.push('- ' + clipText(it.text, KB_PROMPT_CLIP) + src);
    });
  });
  return lines.join('\n');
}

function generateFormatRules(profile) {
  const ls = (profile && profile.lengthStats) || null;
  const tp = (profile && profile.titlePattern) || null;
  const stc = (profile && profile.structure) || null;
  const low = ls ? ls.typical.low : 1200;
  const high = ls ? ls.typical.high : 1600;
  const lines = [];
  let n = 0;
  const push = (s) => { n += 1; lines.push(n + '. ' + s); };
  if (tp) {
    const head = tp.prefix ? `以「${tp.prefix}」开头，` : '';
    push(`第一行是标题，只出现这一次：${head}句式「${tp.style.label.split('（')[0]}」，${tp.minLen}–${tp.maxLen} 字。正文和小标题里不许再把标题原句写一遍。`);
  } else {
    push('第一行是标题，只出现这一次；正文和小标题里不许再重复标题原句。');
  }
  push(`全文 ${low}–${high} 字，最多 ${high + 200} 字，写够即停，不要为凑长度重复扩写。`);
  if (stc && Number(stc.headings || 0) === 0) push('不用小标题，纯段落推进。');
  push('正文不许出现「素材」「根据素材」「素材提到」「资料显示」这类交代信息来源的话，也不许出现「本文将」「以下是」「综上所述」。');
  push('合规：不承诺收益、不保本、不预测点位、不写买卖指令；数字只能来自给定素材，不许编。');
  return lines.join('\n');
}

/* ---------- 写作规则：只有你亲手写了才注入，没写就不存在这一层 ---------- */
// 文风无法被写成规则：写成文字只会变成空话或僵化条款。默认一切交给范文和栏目资料。
function writingRulesText(profile) {
  return String((profile && profile.writingRules) || '').trim();
}

/* ---------- 文风锚点：全站统一的最高优先级笔法基调 ----------
   目标：《人物》/南方系特稿那种娓娓道来、有陪伴感的长报道，讲的是金融行业的事。
   只借历史文章「怎么说」，不借「写什么、怎么想」；明确排除网络财经博主腔。 */
function voiceAnchorText() {
  return [
    '# 文风锚点（最高优先级，贯穿全文）',
    '你要写的不是财经快讯、不是营销软文、不是自媒体口水文，而是财经领域的特稿：像《人物》《南方人物周刊》那样娓娓道来、有陪伴感，只不过讲的是指数、基金、市场和普通人的投资处境。读者读完应当觉得「有个人陪我把这件事从头到尾想明白了」，而不是「又刷到一篇喊口号的推文」。',
    '',
    '怎么做到娓娓道来、有陪伴感：',
    '1. 像对坐聊天的熟人，不急不躁，一句一句把事情说清楚。允许停顿、留白和节奏变化，长句短句交错，不要句句都是结论。',
    '2. 先让读者走进来：一个具体的场景、一个具体的人、一种具体的处境，再慢慢引到市场和道理上；不要上来就摆数据、下判断。',
    '3. 讲道理靠「把机制讲透」——这件事为什么发生、和读者有什么关系、读者能怎么办，中间要有因果、有推演。读者读完要真的懂了一个道理，这才叫投教感，不是把「长期投资」四个字喊十遍。',
    '4. 有温度但不煽情：理解读者的犹豫和处境，陪他把那个念头想清楚，而不是替他激动、替他拍板。',
    '5. 贴合栏目与场景：怎么称呼读者、怎么开场收尾、话说到哪一步，按本栏目的语感和本次的市场情境来定。换一个栏目、换一种行情，这篇的口气和取舍就应当不一样，不要套同一个框子。',
    '',
    '历史文章与知识库只学「怎么说」，绝不学「写什么、怎么想」：',
    '· 可以借：句子长短与节奏、称呼读者的方式、打什么比方、怎么过渡、怎么收尾、行文疏密。',
    '· 严禁借：历史文章写过的话题、观点、结论、选题角度、开头第一句、段落顺序、论证套路、金句和数据。看到范文像在提示「这次也这么写」，那是错的——它们只是一次语感抽样，不是本次的模板。',
    '· 本篇的题目、角度、结构和要讲的道理，全部来自本次素材、本次要求和本次情境，不来自范文。',
    '',
    '不要写成网络财经博主的口气（硬禁区）：',
    '· 不要「家人们」「老铁」「注意了」「划重点」「敲黑板」「上车的抓紧」「稳了」「起飞」「格局打开了」「YYDS」「绝绝子」这类口头禅和网络梗。',
    '· 不要感叹号堆砌、不要「一个字：……」、不要「记住这三点」式喊单清单、不要标题党和流量话术。',
    '· 不要用「你以为……其实……」的反转型网感套路制造爽感，也不要通篇短句金句、碎片化刷屏。',
    '· 不要情绪化地替读者激动、恐吓或打鸡血；不喊单、不荐股、不预测涨跌。',
    '',
    '合规只守底线、不绑手脚：不承诺收益、不保本、不预测点位、不写买卖指令，数字只来自素材——这些是事实与合规底线，自然守住即可。不要把文章写成免责声明，也不要因为怕出错就把该讲透的道理含糊带过。',
    '',
    '正文不写「素材」「根据素材」「资料显示」这类交代来源的话，也不写「本文将」「以下是」「综上所述」。文末正式的「风险提示」由归档环节统一补齐，正文里不用自己写整段风险提示。',
  ].join('\n');
}

// 本次要求里明确写了字数，就以它为准：格式行、正文提示词、超长截断全部跟着它走
function parseLengthAsk(text) {
  const s = String(text || '');
  if (!s) return null;
  const ok = (n) => {
    const v = Math.round(Number(n));
    return Number.isFinite(v) && v >= 100 && v <= 20000 ? v : 0;
  };
  let m = s.match(/(\d{3,5})\s*[-–—~～至到]\s*(\d{3,5})\s*字/);
  if (m) {
    const a = ok(m[1]); const b = ok(m[2]);
    if (a && b) return { low: Math.min(a, b), high: Math.max(a, b) };
  }
  m = s.match(/(?:不少于|不低于|至少)[^\d]{0,4}(\d{3,5})\s*字/);
  if (m) { const a = ok(m[1]); if (a) return { low: a, high: Math.round(a * 1.25) }; }
  m = s.match(/(?:不超过|不多于|最多)[^\d]{0,4}(\d{3,5})\s*字/);
  if (m) { const b = ok(m[1]); if (b) return { low: Math.round(b * 0.75), high: b }; }
  m = s.match(/(\d{3,5})\s*字/);
  if (m) { const a = ok(m[1]); if (a) return { low: a, high: a }; }
  return null;
}

function lengthAskLine(ask) {
  if (!ask) return '';
  return ask.low === ask.high ? '全文 ' + ask.low + ' 字左右' : '全文 ' + ask.low + '–' + ask.high + ' 字';
}

// 格式事实：范文里学不出来、机器又必须知道的少数硬信息，一行说完，不叫“规则”
function formatLine(profile, ask) {
  const tp = (profile && profile.titlePattern) || null;
  const ls = (profile && profile.lengthStats) || null;
  const bits = [];
  if (tp) {
    const core = (tp.style && tp.style.label) ? String(tp.style.label).split('（')[0] : '';
    bits.push('标题' + (tp.prefix ? '以「' + tp.prefix + '」开头' : '') + (core ? '，用' + core : '')
      + (tp.minLen ? '，' + tp.minLen + '–' + tp.maxLen + ' 字' : '') + '，只在最开头出现一次');
  }
  if (ask) {
    bits.push(ask.low === ask.high ? '全文 ' + ask.low + ' 字左右' : '全文 ' + ask.low + '–' + ask.high + ' 字');
  } else if (ls && ls.typical) {
    bits.push('全文 ' + ls.typical.low + '–' + ls.typical.high + ' 字');
  }
  return bits.length ? bits.join('；') + '。' : '';
}

function normalizeRulesText(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();
  if (t.length > 4000) {
    const slice = t.slice(0, 4000);
    const cut = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('。'));
    t = cut > 200 ? slice.slice(0, cut + 1) : slice;
  }
  return t.trim();
}

function buildRulesMessages(column, profile, sample) {
  const name = (column && column.name) || '未命名栏目';
  const voice = String(voiceBaselineText(profile) || '').trim().replace(/^#\s*文风基线[^\n]*\n?/m, '');
  const sys = '你是《' + name + '》的责任编辑。现在要给这个栏目写一份「写作约定」，以后谁替这个栏目写稿，就照着它写。\n'
    + '输出要求：\n'
    + '1. 分成 4–5 个小节，小标题用「一、体裁与格式」这样的中文序号，不要用 # 或 *。\n'
    + '2. 每节 2–6 句连贯的话，像你在跟新来的同事交代，不要写成法规条款。\n'
    + '3. 允许判断句，比如「我们从来不……」「写这类题，我们习惯先……再……」。\n'
    + '4. 全文 600–900 字，讲清楚为主，不要为了长而铺。\n'
    + '5. 绝对不许写篇幅百分比、段落数、小标题个数、每段几句，也不许写「最多占一段」「至少三条」这类数量规定——这些是每篇的自然差异，不是约定。\n'
    + '6. 不许复述资料里的具体观点、数字、板块结论和案例；约定只讲怎么写，不讲这次写什么。\n'
    + '7. 招牌手法要写清「什么时候用、用来解决什么」，不要只罗列名词；资料里没有的手法一律不许编。\n'
    + '8. 【格式事实】里的数字必须原样用进「体裁与格式」一节，不许改数。\n'
    + '9. 只输出这份约定本身，不要前言、不要解释、不要总结。';
  const parts = ['【栏目资料】', '栏目：' + name, voice || '（暂无，只能写通用的写法约定）'];
  const stc = (profile && profile.structure) || {};
  const tp = (profile && profile.titlePattern) || {};
  const ls = (profile && profile.lengthStats) || {};
  const fmt = [];
  if (tp.prefix || (tp.style && tp.style.label)) {
    fmt.push('标题规律：前缀「' + (tp.prefix || '无') + '」，句式「' + ((tp.style && tp.style.label) || '不限') + '」，' + (tp.minLen || 0) + '–' + (tp.maxLen || 0) + ' 字');
  }
  if (ls.typical) fmt.push('字数区间：' + ls.typical.low + '–' + ls.typical.high + ' 字');
  if (stc.hook) fmt.push('开篇方式：' + stc.hook);
  if (Array.isArray(stc.frameworks) && stc.frameworks.length) fmt.push('常用展开方式：' + stc.frameworks.slice(0, 3).join(' / '));
  if (Number(stc.headings || 0) === 0) fmt.push('是否用小标题：不用小标题，纯段落推进');
  if (fmt.length) {
    parts.push('', '【格式事实（必须原样用进约定，不许改数；段数、小标题个数、每段句数属于每篇的自然差异，绝对不许写进约定）】', fmt.join('\n'));
  }
  if (sample && sample.text) {
    parts.push('', '【范文（只用来体会这个栏目说话的语气，不许学它写的内容和结构）】', sample.text);
  }
  parts.push('', '【任何情况下都不能破的底线】',
    '合规：不承诺收益、不保本、不预测点位、不写买卖指令、不使用稳赚/必涨/无风险这类词。',
    '标题只在文章最开头出现一次，正文与小标题里不许再重复标题原句。',
    '所有数字、口径、事实只能来自资料，不许编造。');
  return [
    { role: 'system', content: sys },
    { role: 'user', content: parts.join('\n') },
  ];
}

/* ---------- 范文：挑一篇同栏目、话题最接近的历史文章，只供模仿文风 ---------- */
// 策略总结是「结论」，范文才是「语感」。只给结论模型会写成说明文，给一篇原文它才能学到句长、节奏与称呼。
const SAMPLE_MAX = 1200;
const SAMPLE_FOOTER = /数据来源|风险提示[:：]本文内容仅供参考|免责声明|非基金宣传推介材料/;

function styleSampleText(article) {
  let body = String((article && article.text) || '').replace(/\r\n?/g, '\n').trim();
  if (!body) return '';
  const lines = body.split('\n');
  if (lines.length && String(lines[0]).trim() === String(article.title || '').trim()) lines.shift();
  body = lines.join('\n').trim();
  const cutAt = body.search(SAMPLE_FOOTER);
  if (cutAt > 200) body = body.slice(0, cutAt).trim();
  if (body.length > SAMPLE_MAX) {
    const slice = body.slice(0, SAMPLE_MAX);
    const end = Math.max(slice.lastIndexOf('。'), slice.lastIndexOf('！'), slice.lastIndexOf('？'));
    body = end > 300 ? slice.slice(0, end + 1) : slice;
  }
  return body;
}

function pickStyleSamples(column, opts = {}, n = 2) {
  const columnId = column && column.id;
  if (!columnId) return [];
  const hay = [opts.material, opts.requirement, opts.product].filter(Boolean).join(' ').toLowerCase();
  const scene = String(opts.scene || '');
  const list = listArticles({ columnId });
  if (!list.length) return [];
  const scored = list.map((a) => {
    let s = 0;
    if (scene && a.scene === scene) s += 4;
    String(a.product || '').split(/[、,，/和\s]+/).filter((x) => x.length >= 2).forEach((b) => {
      if (hay.includes(b.toLowerCase())) s += 2;
    });
    const topic = String(a.title || '').replace(/^【[^】]*】/, '').split(/[，,？?：:]/)[0].trim();
    if (topic.length >= 3 && hay.includes(topic.toLowerCase())) s -= 6;
    return { a, s };
  }).sort((x, y) => (y.s - x.s) || String(y.a.importedAt || '').localeCompare(String(x.a.importedAt || '')));
  const out = [];
  for (const it of scored) {
    if (out.length >= n) break;
    const full = getArticle(it.a.id);
    const text = full ? styleSampleText(full) : '';
    if (text.length >= 400) out.push({ id: it.a.id, title: it.a.title || '', text });
  }
  return out;
}

function pickStyleSample(column, opts = {}) {
  return pickStyleSamples(column, opts, 1)[0] || null;
}

/* ---------- 动笔之前：AI 自己拟一份大纲 ---------- */
// 素材全给，用哪几条、每块挂哪句原话，都由模型在写之前自己定；代码只做校验，不做预筛。
const PLAN_SNIPPET_MAX = 30;
const PLAN_SAMPLE_MAX = 6;
const OUTLINE_BLOCK_MAX = 6;
const OUTLINE_QUOTE_MAX = 20;

function planCandidates(column, opts = {}) {
  const columnId = column && column.id;
  const kb = opts.knowledge || (columnId
    ? knowledgeSnippets(columnId, {
      scene: opts.scene,
      product: opts.product,
      material: opts.material,
      requirement: opts.requirement,
      perCategory: 5,
      limit: PLAN_SNIPPET_MAX,
    })
    : { flat: [] });
  const seen = new Set();
  const snippets = [];
  (kb.flat || []).forEach((it) => {
    const text = clipText(it.text, 120);
    if (!text || seen.has(text)) return;
    seen.add(text);
    snippets.push({
      id: 's' + (snippets.length + 1),
      text,
      label: it.label || '',
      source: it.source || '',
    });
  });
  const samples = (Array.isArray(opts.samplePool) ? opts.samplePool : [])
    .slice(0, PLAN_SAMPLE_MAX)
    .map((s, i) => ({
      id: 'f' + (i + 1),
      title: s.title || '',
      chars: String(s.text || '').length,
      excerpt: clipText(String(s.text || '').replace(/\s+/g, ' '), 180),
      text: s.text || '',
    }));
  const ai = opts.knowledgeAi || (columnId ? getKnowledgeAi(columnId) : null);
  const catMap = new Map();
  (ai && Array.isArray(ai.groups) ? ai.groups : []).forEach((g) => {
    const label = g.categoryLabel || '';
    if (!label) return;
    const cur = catMap.get(label) || { label, count: 0, example: '' };
    cur.count += (g.templates || []).length;
    if (!cur.example) {
      const t = (g.templates || [])[0];
      cur.example = clipText(String((t && t.text) || t || '').replace(/\s+/g, ' '), 60);
    }
    catMap.set(label, cur);
  });
  if (!catMap.size && ai && ai.categories) {
    KNOWLEDGE_CATEGORIES.forEach((c) => {
      const cat = ai.categories[c.key];
      if (!cat || !Array.isArray(cat.templates) || !cat.templates.length) return;
      const t = cat.templates[0];
      catMap.set(cat.label || c.label, {
        label: cat.label || c.label,
        count: cat.templates.length,
        example: clipText(String((t && t.text) || t || '').replace(/\s+/g, ' '), 60),
      });
    });
  }
  const cats = Array.from(catMap.values()).map((c, i) => ({
    id: 'c' + (i + 1),
    label: c.label,
    count: c.count,
    example: c.example,
  }));
  return { kb, snippets, samples, cats, ai };
}

function buildOutlineMessages(profile, opts = {}) {
  const column = opts.column || { name: '未命名栏目' };
  const snippets = Array.isArray(opts.snippets) ? opts.snippets : [];
  const samples = Array.isArray(opts.samples) ? opts.samples : [];
  const ask = opts.lengthAsk || parseLengthAsk(opts.requirement);
  const ls = (profile && profile.lengthStats) || null;
  const lenLine = ask
    ? lengthAskLine(ask)
    : (ls && ls.typical ? '全文 ' + ls.typical.low + '–' + ls.typical.high + ' 字' : '');
  const sys = '你是《' + (column.name || '本栏目') + '》的责任编辑。动笔之前，先把这一篇的架子搭出来：'
    + '读者被哪句话拉进来，中间按什么顺序一块一块往前走，每一块靠什么撑住，最后落在哪里。'
    + '你写的是给自己下一步用的大纲，不是交人审的方案：不写套话，不写「本文」，不把段落写成文章，只交代打法。'
    + '只输出一个 JSON 对象，不要代码块，不要解释，不要在 JSON 之外写任何字。';
  const parts = [];
  parts.push('【栏目】' + (column.name || '未命名')
    + (opts.product ? '　【目标产品】' + String(opts.product) : '')
    + (lenLine ? '　【篇幅】' + lenLine : '')
    + (opts.scene && SCENE_LABEL[opts.scene] ? '　【情境】' + SCENE_LABEL[opts.scene] : ''));
  if (opts.requirement) parts.push('', '【本次写作要求（优先级最高）】', String(opts.requirement).trim());
  parts.push('', '【栏目已有的内容策略（定调子，写的时候要守）】', profileToText(profile, column, { scene: opts.scene, ratio: opts.ratio }));
  const rules = writingRulesText(profile);
  if (rules) parts.push('', '【栏目自定的额外要求】', rules);
  parts.push('', '【本篇要讲的事实与内容（只能用来讲事实，不能照条目分段）】', String(opts.material || '').trim() || '（无）');
  if (snippets.length) {
    parts.push('', '【候选素材：本栏目历史文章里的可复用表达（只提供句式和套路，里面的历史数字、历史日期、旧行情都不是本篇事实）】');
    snippets.forEach((s) => {
      parts.push(s.id + '｜' + (s.label ? s.label + '｜' : '') + s.text);
    });
  }
  if (samples.length) {
    parts.push('', '【候选范文：本栏目已发文章（只用来参照语感，观点、数据、案例、原句一律不许搬）】');
    samples.forEach((s) => {
      parts.push(s.id + '｜《' + s.title + '》' + s.chars + ' 字｜开头：' + s.excerpt);
    });
  }
  parts.push('', '【输出这个 JSON】',
    '{',
    '  "title": "拟用标题（按本栏目标题格式；拿不准就给空字符串）",',
    '  "keyPoint": "一句话：读完这篇，读者应该带走的那一个结论",',
    '  "opening": "开场怎么写：从哪个具体场景、疑问或一句话进去",',
    '  "blocks": [',
    '    {',
    '      "point": "这一块讲什么",',
    '      "role": "它在全文里起什么作用（接住上一块／解释原因／做对比／落到行动……）",',
    '      "how": "怎么讲：设问、类比、数字对比、举例、假设推演……",',
    '      "quote": "撑这一块的素材原句，不超过 20 字，只许从候选素材里原样摘"',
    '    }',
    '  ],',
    '  "ending": "收尾落在哪：一句话或一个动作",',
    '  "snippets": ["s2", "s5"],',
    '  "samples": ["f1"]',
    '}',
    '填写规则：',
    '1. blocks 的块数由内容决定，3–6 块，按读者往下读的顺序排：一件事不拆成两块，也不为了整齐硬凑一块；每一块都要答得上「读完上一块，才需要读这一块」，读起来是一层层往前走，不是并列报菜名；',
    '2. quote 只能从上面【候选素材】里原样摘，不超过 20 字，一个字都不许改、不许把两句拼起来；这一块用不上素材就给空字符串；',
    '3. 本篇事实和候选素材里已有的数字、口径才能用：没有的数字一个都不许写，也不许用「大约一半」「接近三成」这类自己推出来的量；',
    '4. title 按本栏目的标题格式写；前缀、字数拿不准就给空字符串，正文会按约定自己起；',
    '5. snippets 只能填候选素材的编号，挑真正撑得住这篇的，最多 6 条；samples 只能填候选范文编号，挑语感最接近的 0–2 篇；',
    '6. 这一步只搭架子，不写正文，也不要提前把某一整段话写出来；',
    '7. 情境不是贴标签：指定了情境时，blocks 里要有一块专门回应这个情境下读者最想解决的问题（在【栏目已有的内容策略】的情境卡里写着），并在 role 或 how 里写明它凭什么在这个情境里成立；只在开头提一句行情不算，也不要把情境当成开场背景写完就丢。');
  return [
    { role: 'system', content: sys },
    { role: 'user', content: parts.join('\n') },
  ];
}

function normOutline(raw, opts = {}) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const snipIds = new Set((opts.snippets || []).map((s) => s.id));
  const sampleIds = new Set((opts.samples || []).map((s) => s.id));
  const pickIds = (v, allow, max) => {
    const arr = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[\s,，、;；]+/) : []);
    const out = [];
    arr.forEach((x) => {
      const id = String((x && typeof x === 'object') ? (x.id || '') : (x || '')).trim();
      if (!allow.has(id) || out.includes(id)) return;
      out.push(id);
    });
    return out.slice(0, max);
  };
  const corpus = (opts.snippets || []).map((s) => String((s && s.text) || ''));
  corpus.push(String(opts.material || ''));
  const strip = (s) => String(s || '').replace(/[\s，。；、：,.!?！？:"'（）()【】《》“”‘’]/g, '');
  const flat = strip(corpus.join('\n'));
  const keepQuote = (q) => {
    const t = strip(q);
    if (!t) return '';
    if (flat.indexOf(t) < 0) return '';
    const ds = String(q).match(/\d+(?:\.\d+)?/g) || [];
    if (!ds.every((d) => flat.indexOf(d.replace(/\./g, '')) >= 0)) return '';
    return String(q).trim();
  };
  const blocks = (Array.isArray(src.blocks) ? src.blocks : [])
    .map((b) => {
      const o = (b && typeof b === 'object') ? b : { point: String(b || '') };
      const quoteRaw = String(o.quote || o.snippet || o.evidence || o.text || '').trim().slice(0, OUTLINE_QUOTE_MAX);
      return {
        point: clipText(String(o.point || o.what || o.desc || ''), 60),
        role: clipText(String(o.role || o.job || o.use || ''), 40),
        how: clipText(String(o.how || o.way || o.method || ''), 60),
        quote: quoteRaw ? keepQuote(quoteRaw) : '',
      };
    })
    .filter((b) => b.point)
    .slice(0, OUTLINE_BLOCK_MAX);
  const keyPoint = clipText(String(src.keyPoint || src.keypoint || src.core || ''), 80);
  if (!blocks.length && !keyPoint) return null;
  return {
    title: clipText(String(src.title || '').replace(/^#+\s*/, ''), 40),
    keyPoint,
    opening: clipText(String(src.opening || src.start || ''), 80),
    blocks,
    ending: clipText(String(src.ending || src.end || ''), 80),
    snippets: pickIds(src.snippets || src.pickedSnippets, snipIds, 6),
    samples: pickIds(src.samples || src.pickedSamples, sampleIds, 2),
  };
}

function outlineToText(outline) {
  if (!outline) return '';
  const lines = [];
  if (outline.title) lines.push('拟用标题：' + outline.title + '（前缀或字数和栏目要求不合就自己改，不必照抄）');
  if (outline.keyPoint) lines.push('核心结论：' + outline.keyPoint);
  if (outline.opening) lines.push('开场：' + outline.opening);
  (outline.blocks || []).forEach((b, i) => {
    const bits = [b.point];
    if (b.role) bits.push('作用：' + b.role);
    if (b.how) bits.push('怎么讲：' + b.how);
    if (b.quote) bits.push('可引素材原句：「' + b.quote + '」');
    lines.push((i + 1) + '. ' + bits.join('｜'));
  });
  if (outline.ending) lines.push('收尾：' + outline.ending);
  return lines.join('\n');
}

function buildGenerateMessages(profile, opts = {}) {
  const column = opts.column || { name: opts.columnName || '未命名栏目' };
  const sceneHint = opts.scene && SCENE_LABEL[opts.scene]
    ? `【目标市场情境】${SCENE_LABEL[opts.scene]}${opts.sceneAuto ? '（按你给的素材/要求判断）' : ''}\n`
      + `这个情境不能只在开头点一句「近期市场如何」就算交代过了：它要真的改变正文的取舍。读者为什么此刻要看这篇、中间哪一块是在回答这种行情下「还要不要继续、怎么继续」、结尾给的那条做法为什么只在这种行情里成立——都要按情境卡来定，落到具体段落里。\n`
      + `素材里若写了当前行情，就以它为准写成事实背景，不要改写成对后市的预测；素材里若没写行情，就按情境卡描述的这个状态作背景，用「近期」「这段时间」这类模糊说法，不要编具体点位、涨跌幅、具体日期或具体事件。\n`
      + `本篇怎么开场、共情到什么程度、风险话说到哪一步、篇幅怎么分，也都要贴合这个情境。`
    : '';
  const productHint = opts.product ? `【目标产品】${opts.product}` : '';
  const kb = opts.knowledge || (column.id ? knowledgeSnippets(column.id, {
    scene: opts.scene,
    product: opts.product,
    material: opts.material,
    requirement: opts.requirement,
  }) : null);
  const kbAi = opts.knowledgeAi !== undefined
    ? opts.knowledgeAi
    : (column.id ? getKnowledgeAi(column.id) : null);
  const kbBlock = formatKnowledgeBlock(kb, kbAi, { scene: opts.scene });
  const outlineBlock = opts.outline ? outlineToText(opts.outline) : '';
  const rules = writingRulesText(profile);
  const ask = opts.lengthAsk || parseLengthAsk(opts.requirement);
  const fmtLine = formatLine(profile, ask);
  const samples = Array.isArray(opts.styleSamples)
    ? opts.styleSamples.filter((s) => s && s.text)
    : (opts.styleSample === null ? [] : (opts.styleSample ? [opts.styleSample] : pickStyleSamples(column, opts, 2)));
  const sampleBlock = samples.length
    ? `【同栏目历史文章（范文：只借它们的语感，不写它们写过的内容）】
下面 ${samples.length} 篇都是这个栏目已经发过的文章，作用只有一个：让你知道「这个栏目的人是怎么说话的」——句子多长、什么口吻、怎么称呼读者、怎么打比方、怎么收尾。它们讲的话题都和本篇不同，开头、角度、段落顺序可以按本篇自己来。它们各自的观点、数据、案例、原句一律不许搬，标题也不许照着改词。
${samples.map((s, i) => `---- 范文 ${i + 1} 开始 ----\n${s.text}\n---- 范文 ${i + 1} 结束 ----`).join('\n\n')}`
    : '';
  const system = voiceAnchorText() + '\n\n'
    + '你是公募基金电商运营的资深内容主笔，精通投资者心理学与行为金融学，擅长指数产品投教与营销。'
    + '你要依据栏目沉淀的「内容策略」写新文章：先守住「文风基线」定下的调性与禁区，'
    + '再按「情境卡」判断这种行情下读者此刻真正想要什么，'
    + '最后参考「各类内容大致怎么分布」这组历史比例，但篇幅到底怎么分由素材和这篇要说的事自己判断：素材撑得住那一块就写实写透，撑不住就带过，不必照百分比凑，也不要为了满足某一类的占比去加内容。'
    + '若给了「同栏目历史文章」范文，它们只用来校准语感和说话方式：句子长短、行文的疏密、怎么称呼读者、类比用到什么密度、怎么收尾。'
    + '本篇的切入角度、开头、段落顺序和结构可以按内容与情境自己安排，不必照着范文走；只要读者读起来觉得是同一个栏目、同一个人在写就够了。'
    + '范文的内容一律不许复用：它们的观点、数据、案例、原句都不能搬过来。'
    + '不要默认用情绪安抚开场，也不要默认用数据开场，一律以情境卡和素材为准。'
    + '若提供了「知识库」，它和范文一样只用来校准语感：看看这个栏目习惯用什么句式、什么节奏说话，不要照着套，更不要把模板连成段落。'
    + '模板只给句式，不许把模板里的历史数据、历史日期、历史板块表现当成事实，也不许套用模板背后的论证套路。'
    + '格式上只有三件事必须守住：标题只在最开头出现一次；字数照【格式】里写的来，写足就好，不要为了凑字数铺陈，也不要靠加例子把篇幅撑长；不许重复段落或自我复述。'
    + '若给了【本次写作要求】，它优先级最高：里面的字数、篇幅、必须提到或必须回避的内容，都优先于栏目默认字数与格式，一律照它办。'
    + '若给了【动笔前先定了大纲】，那是你自己上一轮搭的架子：块的先后顺序照它走，每一块要落到它说的地方；每块引到的素材原句必须原样用，不许改字改数。句子怎么起落、段落怎么衔接、详略怎么分，写的时候自己现场把握，不要写成一块一段的清单，也不要为了对齐大纲把过渡写成流水账。'
    + '素材只提供事实，不提供结构：不要按素材的条目顺序一条一段地写，结构、分节、详略按这个栏目一贯的写法来定（开篇怎么起、怎么展开、段落怎么接、怎么收），该合并的合并、该提前的提前、次要信息可以舍去。'
    + '但事实必须忠实：数字、口径、前提条件、因果关系一律不许改动，不许断章取义，也不许把有条件的结论写成无条件。'
    + '正文只讲内容本身：不许出现「素材」「根据提供的素材」「素材提到」「素材所列」「资料显示」这类交代信息来源的句子，也不许出现「本文将」「以下是」这类模板话。'
    + '把话说得让人愿意读下去、读完真有所得，比堆合规套话更重要；合规只守住文风锚点里那几条底线即可。'
    + '文末那段正式的「风险提示」由归档环节按模板逐字补齐，正文里不必自行撰写整段风险提示，也不要编造免责声明。';
  const user = `以下是我这个栏目的内容策略与历史证据（总结自历史文章）：

${profileToText(profile, column, { scene: opts.scene, ratio: opts.ratio })}

${sampleBlock ? sampleBlock + '\n\n' : ''}${kbBlock ? kbBlock + '\n\n' : ''}${sceneHint}
${productHint}

【本篇可用的事实与内容（只是事实来源，不是提纲；顺序、分节、详略按这个栏目一贯的写法重排）】
${String(opts.material || '').trim() || '（无，请合理发挥）'}

用法：先把上面的内容拆开、合并，按这个栏目一贯的写法重排，不要一条素材对应一段。数字、口径、前提条件、因果关系必须与上面完全一致，不许改、不许断章取义；素材里没有的过渡句和解释你自己补，素材里用不上的次要信息可以舍去。

${outlineBlock ? '【动笔前先定了大纲（这是你自己上一轮搭的架子：块的顺序照它走，每一块都要落到实处；每块引到的素材原句必须原样用，不许改字改数；句子怎么起落你自己写，写到中间发现更顺的走法可以并块或换序，但不要写成一块一段的清单）】\n' + outlineBlock + '\n\n' : ''}【本次写作要求（优先级最高：和下面任何默认字数、格式冲突时，一律以这里为准）】
${String(opts.requirement || '').trim() || '（无）'}

${fmtLine ? '【格式】' + fmtLine + '\n\n' : ''}${rules ? '【额外要求（本栏目自定，优先遵守）】\n' + rules : ''}

请依据上面的文风基线、情境卡与素材写一篇完整的新文章：读起来要像本栏目同一个人写的，同时把本篇自己的角度写出来。直接输出文章成品，不要解释你在做什么，不要重复输出同一段内容。`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/* ---------- 写完再看一遍：拿同栏目范文当尺子，把稿子改成同一个人的口气 ---------- */
// 第一次生成时模型一边想内容一边找语气，顾此失彼；这一步不再想内容，只把「怎么说」对齐范文。
const REVISE_SAMPLE_CAP = 5000;

function buildReviseMessages(profile, opts = {}) {
  const column = opts.column || { name: opts.columnName || '未命名栏目' };
  const ask = opts.lengthAsk || parseLengthAsk(opts.requirement);
  const ls = (profile && profile.lengthStats) || null;
  const lenLine = ask
    ? lengthAskLine(ask)
    : (ls && ls.typical && ls.typical.low && ls.typical.high ? '全文 ' + ls.typical.low + '–' + ls.typical.high + ' 字' : '');
  const samples = (Array.isArray(opts.styleSamples) ? opts.styleSamples : [])
    .filter((s) => s && s.text)
    .slice(0, 3);
  const sampleBlock = samples.length
    ? `【同栏目历史文章（语感参照，不是提纲）】\n\n${samples
      .map((s, i) => `---- 历史文章 ${i + 1} ----\n${String(s.text).slice(0, REVISE_SAMPLE_CAP)}`)
      .join('\n\n')}`
    : '';
  const draft = String(opts.text || '').trim();
  const requirement = String(opts.requirement || '').trim();

  const system = voiceAnchorText() + '\n\n你是《' + (column.name || '本栏目') + '》的编辑。'
    + '这一步只做一件事：把已经写好的稿子往「娓娓道来、有陪伴感」的笔法上再推一遍，并让逻辑更顺、道理讲得更透。'
    + '不是重写，更不是换一篇。';

  const user = `${voiceAnchorText()}

${sampleBlock ? sampleBlock + '\n\n' : ''}【现在写好的文章】
---- 文章开始 ----
${draft}
---- 文章结束 ----

${requirement ? '【本次写作要求（最高优先级，下面的调整一律不得违背它）】\n' + requirement + '\n\n' : ''}对照上面的文风锚点，把这篇文章再打磨一遍。只调「怎么说」，不动「写什么」：

1. 只借历史文章的语感——句子长短、节奏、怎么称呼读者、怎么打比方、怎么收尾。它们讲过的话题、观点、开头、段落顺序、论证套路一律不许搬进来；也不要因为看了范文就把本篇的角度改成范文那种。
2. 把网络财经博主的口气清干净：口头禅、网络梗、感叹号堆砌、喊单清单、标题党、"你以为其实"反转套路、碎片化金句，一律删掉，换成平实、有耐心、陪着读者讲的语气。
3. 让逻辑更顺：因果要接得上，一段到下一段要有自然的推进，别把观点并列摆着就完了；该讲透的机制讲透，读者读完要真的懂了一件事。
4. 开头、场景、称呼、收尾贴合本栏目语感和本次情境，不要套一个所有栏目都通用的框子。

【绝对不许改动的】本篇的选题、切入角度、事实、数字、口径、因果结论、大纲的块顺序、素材原句——一个字都不许改。字数只允许小幅增减，不许借润色大改结构或另起炉灶。
${lenLine ? '字数：' + lenLine + '。\n' : ''}
上面的文风锚点、本次写作要求都优先于历史范文；范文只提供语感。直接输出打磨后的完整文章，不要任何说明。`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function tidyGeneratedArticle(raw, profile, opts = {}) {
  const src = String(raw || '').replace(/\r\n?/g, '\n');
  const keyOf = (s) => String(s || '')
    .replace(/^[#\s>*\-—•·【]+/, '')
    .replace(/[\s，。！？；：、,.!?;:'"“”‘’（）()《》【】\-—…]/g, '');
  const cutRepeat = (line) => {
    const t = String(line || '');
    if (t.length < 40) return t;
    for (const len of [16, 12, 10, 8]) {
      const head = t.slice(0, len);
      const idx = t.indexOf(head, len);
      if (idx > 0) return t.slice(0, idx).replace(/[\s，,、]+$/, '');
    }
    return t;
  };
  const META_LEAD = /^(?:另外|同时|首先|其次|最后)?[，,]?\s*(?:根据|按照|依据|按|从|就)?\s*(?:我?提供的?)?\s*(?:素材|材料|资料)(?:显示|提到|指出|来看|来说|所说|所列|所述|中|里|可知|表明)?\s*[，,：:、]?\s*/;
  const META_ANY = /(素材|根据提供的|材料显示|资料显示|上文提到|写作说明|本文将|本文会|本文旨在|本篇将|以下是|下面将|综上所述)/;
  const stripMeta = (line) => {
    let t = String(line || '');
    let hit = 0;
    for (let i = 0; i < 3; i += 1) {
      const n = t.replace(META_LEAD, '');
      if (n === t) break;
      t = n;
      hit += 1;
    }
    return { text: t, hit };
  };
  const deMeta = (line) => {
    const segs = String(line || '').match(/[^。！？]*[。！？]?/g) || [];
    let hit = 0;
    const kept = [];
    segs.forEach((seg) => {
      if (!seg) return;
      const r = stripMeta(seg);
      hit += r.hit;
      if (META_ANY.test(r.text)) { hit += 1; return; }
      if (!r.text.trim()) return;
      kept.push(r.text);
    });
    return { text: kept.join(''), hit };
  };
  const seen = new Set();
  const out = [];
  let removed = 0;
  src.split('\n').forEach((line) => {
    const trimmed = line.replace(/[ \t]+$/g, '').trim();
    if (!trimmed) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      return;
    }
    if (/^(标题|题目|正文|文章标题)[:：]/.test(trimmed)) { removed += 1; return; }
    const plain = trimmed
      .replace(/^#{1,6}\s*/, '')
      .replace(/^\*\*(.+)\*\*$/, '$1')
      .replace(/^[-*+]\s+/, '')
      .trim();
    if (!plain) { removed += 1; return; }
    const meta = deMeta(plain);
    removed += meta.hit;
    const body = meta.text.trim();
    if (!body) return;
    const cut = cutRepeat(body);
    if (cut !== body) removed += 1;
    const key = keyOf(cut);
    if (key && key.length >= 8 && seen.has(key)) { removed += 1; return; }
    if (key && key.length >= 8) seen.add(key);
    out.push(cut);
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  const text = out.join('\n');
  return { text, removed };
}

function digestText(list, max) {
  return (Array.isArray(list) ? list : [])
    .map((x) => String((x && x.text) || x || '').trim())
    .filter(Boolean)
    .slice(0, max || 6)
    .join('；');
}

function strategyDigest(profile, column) {
  const strategy = profile.strategy || {};
  const funnel = strategy.funnel || {};
  const voice = strategy.voice || {};
  const lines = [];
  lines.push('【栏目】' + (column.name || '未命名栏目') + (column.desc ? '（' + column.desc + '）' : ''));
  lines.push('【规模】入库 ' + (strategy.total || 0) + ' 篇，完成新版策略评估 ' + (funnel.evaluated || 0) + ' 篇');
  const ls = profile.lengthStats || null;
  const tp = profile.titlePattern || null;
  const stc = profile.structure || null;
  if (ls) {
    lines.push('【实测字数】最短 ' + ls.min + ' 字、最长 ' + ls.max + ' 字、平均 ' + ls.avg + ' 字、中位数 ' + ls.median + ' 字，常见区间 ' + ls.typical.low + '–' + ls.typical.high + ' 字');
  }
  if (tp) {
    lines.push('【实测标题】前缀「' + (tp.prefix || '无') + '」占 ' + Math.round(tp.prefixRatio * 100) + '%，主要句式「' + tp.style.label + '」，长度 ' + tp.minLen + '–' + tp.maxLen + ' 字；样例：' + tp.examples.join(' / '));
  }
  if (stc) {
    lines.push('【实测结构】' + stc.skeleton + '（每篇分段多寡本来就不一样，这只是大致的推进顺序，不是要照抄的要求）');
  }
  if (voice.statement) lines.push('【本地汇总调性】' + voice.statement);
  if (Array.isArray(voice.principles) && voice.principles.length) lines.push('【已知表达边界】' + digestText(voice.principles, 5));
  if (Array.isArray(voice.readability) && voice.readability.length) lines.push('【可读性手法】' + digestText(voice.readability, 5));
  const cov = funnel.coverage || [];
  if (cov.length) {
    lines.push('【质量覆盖】' + cov.map((c) => c.label + ' ' + (c.value === null || c.value === undefined ? '待评估' : c.value + '%')).join(' / '));
  }

  const evo = Array.isArray(profile.evolution) ? profile.evolution : [];
  if (evo.length) {
    lines.push('【文章时间线（最近在前）】');
    evo.slice(-8).reverse().forEach((e) => {
      const parts = [e.at || '未知时间', e.title || '未命名文章', (e.scenes || []).join('/') || '未分类'];
      if (e.tone) parts.push('调性 ' + e.tone);
      lines.push('- ' + parts.join(' | '));
    });
  }

  (strategy.playbook || []).forEach((pb) => {
    lines.push('');
    lines.push('【情境 ' + pb.scene + '】' + pb.label + '（' + (pb.count || 0) + ' 篇 / 已评估 ' + (pb.evaluated || 0) + ' 篇）');
    if (pb.trigger) lines.push('- 触发条件：' + pb.trigger);
    if (Array.isArray(pb.readerAssumption) && pb.readerAssumption.length) lines.push('- 行情推导的读者心理假设：' + pb.readerAssumption.join('；'));
    if (Array.isArray(pb.addressed) && pb.addressed.length) lines.push('- 历史文章实际回应过：' + digestText(pb.addressed, 5));
    if (Array.isArray(pb.missed) && pb.missed.length) lines.push('- 尚未被回应的心理：' + pb.missed.slice(0, 4).join('；'));
    if (Array.isArray(pb.say) && pb.say.length) lines.push('- 已有可复用表达：' + digestText(pb.say, 5));
    if (Array.isArray(pb.empathy) && pb.empathy.length) lines.push('- 已有共情动作：' + digestText(pb.empathy, 4));
    if (Array.isArray(pb.evidence) && pb.evidence.length) lines.push('- 已有证据用法：' + digestText(pb.evidence, 4));
    if (Array.isArray(pb.action) && pb.action.length) lines.push('- 已有行动引导：' + digestText(pb.action, 4));
    if (Array.isArray(pb.avoid) && pb.avoid.length) lines.push('- 已回避的表达：' + digestText(pb.avoid, 4));
    if (Array.isArray(pb.indexAngle) && pb.indexAngle.length) lines.push('- 已有指数落点：' + digestText(pb.indexAngle, 4));
    if (Array.isArray(pb.coreMessage) && pb.coreMessage.length) lines.push('- 已有核心信息：' + digestText(pb.coreMessage, 3));
    if (pb.goal) lines.push('- 系统默认内容任务：' + pb.goal);
    if (pb.marketing) lines.push('- 系统默认营销原则：' + pb.marketing);
  });

  const gaps = (strategy.gaps || []).filter((g) => g.action && g.action.indexOf('一次性升级') < 0);
  if (gaps.length) {
    lines.push('');
    lines.push('【本地规则识别的缺口】');
    gaps.slice(0, 6).forEach((g) => lines.push('- ' + g.title + '。原因：' + g.why + ' 建议：' + g.action));
  }
  return lines.join('\n');
}

// AI 判断情境与配比：只看「本次素材 + 栏目历史证据」，只做判断，不改动任何文章
const RATIO_JUDGE_DIGEST_CAP = 8000;

function buildRatioJudgeMessages(column, profile, opts = {}) {
  const o = opts || {};
  const lockScene = SCENE_KEYS.indexOf(o.scene) >= 0 ? o.scene : '';
  const material = String(o.material || '').trim();
  const requirement = String(o.requirement || '').trim();
  const product = String(o.product || '').trim();
  const digest = strategyDigest(profile || {}, column || {}).slice(0, RATIO_JUDGE_DIGEST_CAP);
  const sceneMenu = SCENES.map((s) => `- ${s.key}｜${s.label}｜${s.hint || ''}${s.trigger ? '｜常见触发：' + s.trigger : ''}`).join('\n');
  const dimMenu = RATIO_DIMS.map((d) => `- ${d.key}｜${d.label}｜${d.rule}`).join('\n');

  const system = [
    '你是投教栏目的内容策略编辑。这一轮你只做判断，不写文章。',
    '判断两件事：① 这一篇该走哪一张市场情境卡；② 按这次素材，数据佐证 / 情绪安放 / 归因解释 / 行动指引四类内容大概各占多少篇幅。',
    '判断依据只有两份：A 本次素材与要求（这一篇要写什么）；B 栏目历史证据（这个栏目在该情境下实际怎么写、读者的哪些诉求还没被回应）。',
    '判断原则：',
    '- 先看素材本身能撑起什么：素材主体是行情解释时，数据佐证与归因解释自然更重；素材集中在读者情绪与疑虑时，情绪安放不该被压到零；素材指向「接下来怎么办」时，行动指引就会更重。',
    '- 再用栏目历史证据校正：历史文章已经反复回应过的内容可以少写，历史缺口（尚未被回应的心理）可以多写。',
    '- 这四类只是大致的篇幅倾向，不是要凑的清单，也不用凑成某个固定百分比：素材里没有的就别硬加，写的时候以素材和这篇要讲清的事为准。',
    '- 素材涉及涨跌时只能用可核验的历史区间与估值分位，不预测点位；不得出现稳赚、保本、必涨、无风险、建议买入等表述。',
    '- 四类各给 0–100 的整数表示大致轻重，四者之和正好 100。',
    '只输出一个 JSON 对象，不要任何解释文字和代码块围栏。字段：',
    '{ "scene": "情境 key", "data": 0, "empathy": 0, "reason": 0, "action": 0, "rationale": "60 字以内，说明这次素材为什么该这样分配篇幅", "confidence": 0.0 }',
  ].join('\n');

  const parts = [];
  parts.push('【栏目】' + (column && column.name ? column.name : '未命名栏目') + (column && column.desc ? '（' + column.desc + '）' : ''));
  if (lockScene) {
    parts.push('【情境已定】用户已选定情境卡「' + (SCENE_LABEL[lockScene] || lockScene) + '」（' + lockScene + '），scene 字段必须原样返回 ' + lockScene + '，你只判断四类内容的大致轻重。');
  }
  parts.push(material ? '【本次素材】\n' + material : '【本次素材】\n（暂无素材：请按该情境的常态估计四类内容的大致轻重）');
  if (requirement) parts.push('【本次要求】\n' + requirement);
  if (product) parts.push('【目标产品】' + product);
  parts.push('【候选情境卡】\n' + sceneMenu);
  parts.push('【四类内容说明】\n' + dimMenu);
  parts.push('【栏目历史证据】\n' + digest);

  return [
    { role: 'system', content: system },
    { role: 'user', content: parts.join('\n\n') },
  ];
}

function normalizeRatioJudge(raw, opts = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const lock = SCENE_KEYS.indexOf((opts || {}).scene) >= 0 ? (opts || {}).scene : '';
  const pickScene = () => {
    const s = String(src.scene || '').trim();
    if (SCENE_KEYS.indexOf(s) >= 0) return s;
    const byLabel = SCENES.find((x) => x.label === s || (s && x.label.indexOf(s) >= 0));
    return byLabel ? byLabel.key : '';
  };
  const scene = lock || pickScene() || 'other';
  const bag = src.ratio && typeof src.ratio === 'object' ? src.ratio : src;
  const num = (k) => {
    const v = Number(bag[k]);
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
  };
  const picked = { data: num('data'), empathy: num('empathy'), reason: num('reason'), action: num('action') };
  const total = picked.data + picked.empathy + picked.reason + picked.action;
  const conf = Number(src.confidence);
  return {
    scene,
    label: SCENE_LABEL[scene] || '其他',
    source: 'ai',
    valid: total > 0,
    ...normRatio(picked),
    rationale: String(src.rationale || src.basis || '').trim().slice(0, 160),
    confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : null,
  };
}

// 全文喂入的字数预算：单篇保底 1200 字、上限 9000 字，整体控制在 4.8 万字以内
const SYNTH_BUDGET = 48000;
const SYNTH_MIN = 1200;
const SYNTH_MAX = 9000;

// 判断本次 AI 复盘的范围：首次全量 / 增量（只喂新文章）/ 无新文章复核
function resolveSynthesizeScope(profile, columnId) {
  const all = listArticles({ columnId });
  const analyzed = all.filter((a) => a.analyzed);
  const prev = (profile && profile.aiStrategy && profile.aiStrategy.evidence) || null;
  const known = new Set(Array.isArray(prev && prev.articleIds) ? prev.articleIds.filter(Boolean) : []);
  let mode = 'full';
  let targets = analyzed;
  if (known.size) {
    const fresh = analyzed.filter((a) => !known.has(a.id));
    if (fresh.length) {
      mode = 'delta';
      targets = fresh;
    } else {
      mode = 'refresh';
      targets = [];
    }
  }
  const per = Math.max(SYNTH_MIN, Math.min(SYNTH_MAX, Math.floor(SYNTH_BUDGET / Math.max(targets.length, 1))));
  const feed = targets.map((a) => {
    const full = getArticle(a.id) || {};
    const text = String(full.text || (full.paragraphs || []).join('\n') || '').trim().slice(0, per);
    return { id: a.id, title: a.title || full.title || '未命名文章', importedAt: a.importedAt || '', text };
  });
  const coveredIds = mode === 'refresh'
    ? (prev && Array.isArray(prev.articleIds) ? prev.articleIds.slice() : [])
    : analyzed.map((a) => a.id);
  return {
    mode,
    feed,
    feedIds: feed.map((a) => a.id),
    coveredIds,
    chars: feed.reduce((n, a) => n + a.text.length, 0),
    analyzedCount: analyzed.length,
    round: Number((prev && prev.round) || 0),
  };
}

function corpusText(feed) {
  return feed.map((a, i) => {
    const date = String(a.importedAt || '').slice(0, 10) || '未知日期';
    return '【文章 ' + (i + 1) + '】' + a.title + ' ｜ 导入 ' + date + '\n' + a.text;
  }).join('\n\n');
}

const SYNTH_SCHEMA = '{\n'
  + '  "headline": "一句话结论：这个栏目在内容矩阵里该承担什么、已经做到什么程度（≤50字）",\n'
  + '  "positioning": "栏目定位与内容责任：它负责解决投资者的什么问题（2-3句）",\n'
  + '  "audience": "主要服务哪类投资者、这时在关注什么（行情推导的经验假设，2-3句）",\n'
  + '  "voice": "应保持的调性、语气与表达边界（2-3句）",\n'
  + '  "tone": { "label": "调性标签（不超过12字）", "note": "这种调性为什么适合这类读者（1句）" },\n'
  + '  "retrospective": "复盘结论：已经做到了什么、哪里还欠火候、证据出自哪篇文章（3-5句，必须点名文章）",\n'
  + '  "mechanisms": [\n'
  + '    {\n'
  + '      "name": "反复有效的文本机制，如“先给数据冲击再解释原因”（≤18字）",\n'
  + '      "how": "具体怎么用，能直接照着写（1-2句）",\n'
  + '      "why": "为什么这类行情下对这类读者有效（经验假设，1句）",\n'
  + '      "evidence": "哪篇文章最能体现（写标题，1句）"\n'
  + '    }\n'
  + '  ],\n'
  + '  "readability": ["让人读得下去的具体手法，3-5条，每条≤40字"],\n'
  + '  "format": {\n'
  + '    "length": "这个栏目一篇一般多少字、允许的区间是多少（必须引用给出的实测字数，1句）",\n'
  + '    "title": "标题范式：固定前缀、常用句式、长度区间（必须引用实测标题，1句）",\n'
  + '    "structure": "这一类文章惯常怎么往前走：从哪切入、按什么顺序展开、哪里收（写推进方式，不要写第几段、几个小标题、每段几句，那些每篇本来就不一样）",\n'
  + '    "flow": "整体行文思路：从哪切入、按什么顺序推进、在哪里共情、在哪里落产品（2-3句）",\n'
  + '    "style": "整体风格：语气、人称、句子长短、节奏、信息密度（2-3句）"\n'
  + '  },\n'
  + '  "changes": ["与上一版相比新增、被强化或被放弃的表达，2-4条"],\n'
  + '  "playbook": [\n'
  + '    {\n'
  + '      "scene": "情境key，只能取 market_up / market_down / big_up / big_down / range / involves_market / outlook / product_intro / other",\n'
  + '      "sampleCount": 2,\n'
  + '      "trigger": "这类行情的触发条件（1句）",\n'
  + '      "readerAssumption": ["行情推导出的读者心理假设，3-5条，每条以“这时投资者可能……”开头"],\n'
  + '      "addressed": ["正文实际回应了哪些心理，3-5条，写清是哪篇怎么回应的"],\n'
  + '      "missed": ["还没有被回应的心理，2-4条"],\n'
  + '      "goal": "这类行情下栏目要完成的内容任务（1-2句）",\n'
  + '      "coreMessage": ["该让读者记住的核心信息，2-3条"],\n'
  + '      "say": ["具体怎么讲：开头怎么切入、正文分几层、结论怎么收，4-6条，每条可执行"],\n'
  + '      "empathy": ["让读者感到被理解的具体动作，3-4条"],\n'
  + '      "evidence": ["可复用的数据/历史区间/案例用法，3-4条"],\n'
  + '      "hook": ["这类行情下有效的开头钩子，2-3条"],\n'
  + '      "action": ["引导读者做的下一步，2-3条"],\n'
  + '      "indexAngle": ["自然落到指数卖点的角度，2-3条，不做收益承诺"],\n'
  + '      "avoid": ["这类行情下要避免的表达，3-4条"],\n'
  + '      "exemplars": [ { "title": "该情境下最典型的文章标题", "point": "它做对了什么（1句）" } ]\n'
  + '    }\n'
  + '  ],\n'
  + '  "education": "投教目标如何在不损伤阅读体验的前提下落地（2-3句）",\n'
  + '  "gaps": ["当前最该补强的3-4条"],\n'
  + '  "actions": ["本周就能落地的3-4条动作"]\n'
  + '}';

const SYNTH_ANGLES = '分析角度（必须逐一落到正文证据上）：\n'
  + '① 行情情境：判断每篇正文对应哪种市场情境，同一情境的文章放在一起比较；\n'
  + '② 读者心理：只能由行情条件推导“这类行情下投资者可能在担心什么”，不能写成真实读者状态、阅读量或转化数据；\n'
  + '③ 文本机制：正文用了哪些具体手法（开头钩子、数据冲击、历史区间对照、类比、共情句、风险提示位置、结论落法），要能照着写；\n'
  + '④ 投教：文章如何让读者看懂市场与自己的处境，哪些地方讲清了、哪些地方只喊了口号；\n'
  + '⑤ 指数衔接：从哪个角度把读者引到指数产品，是否自然、是否越界；\n'
  + '⑥ 颗粒度：每个情境都要给出多条目数组，不许用一句概括代替；跨情境要归纳共性，不要重复罗列同义表达。\n';

const SYNTH_HARD = '硬性要求：\n'
  + '1. 只能使用给出的正文证据，不得引入新数据、新事实、新政策或调研结论；证据不足时明确写“暂缺证据”。\n'
  + '2. 所有关于投资者的描述都是行情推导出的经验假设，用“这时投资者可能在担心……”这类语气。\n'
  + '3. 不承诺收益、不预测点位、不出现稳赚/保本/必涨/无风险等违规表述。\n'
  + '4. 结论要具体到能直接指导下一篇稿子：写什么、先说什么、怎么共情、怎么收束、怎么自然落到指数。\n'
  + '5. 只输出 JSON，不要任何解释或代码块标记，字段结构与下面给的模板完全一致。\n';

function buildSynthesizeMessages(column, profile, scope) {
  const sc = scope || resolveSynthesizeScope(profile, column.id);
  const digest = strategyDigest(profile, column);
  const prevAi = profile.aiStrategy || null;

  let system = '';
  let user = '';

  if (sc.mode === 'full') {
    system = '你是金融机构内容团队里负责投资者内容运营的栏目主编。你的任务是对一个栏目做一次完整的复盘分析，并给出下一阶段的内容策略。\n'
      + '你会拿到该栏目【全部已分析文章的完整正文】——不是摘要、不是词频、不是二手聚合，你要自己通读这些正文后再下判断。\n'
      + '另外会附一份本地规则聚合作为对照参考，它只用来校准情境划分和篇数，不能代替你读正文。\n'
      + '这个栏目有三层业务目标，分析时必须同时照顾：\n'
      + '① 投资者教育——让读者看懂当天的市场与自己的处境，而不是被情绪带走；\n'
      + '② 情感共鸣——让读者感到“这个栏目懂我在担心什么”；\n'
      + '③ 指数产品衔接——在完成前两层的前提下，让读者自然意识到可以关注哪一个指数产品，绝不硬推。\n'
      + SYNTH_ANGLES + SYNTH_HARD;

    user = '【一、栏目全部文章正文（共 ' + sc.feed.length + ' 篇，合计约 ' + sc.chars + ' 字）】\n\n'
      + corpusText(sc.feed)
      + '\n\n【二、本地聚合参考（只作对照，不是分析主体）】\n\n'
      + digest
      + '\n\n【三、输出要求】\n通读上面全部正文后，输出一份栏目复盘与内容策略 JSON，结构如下：\n'
      + SYNTH_SCHEMA;
  } else if (sc.mode === 'delta') {
    const prevJson = prevAi ? JSON.stringify(prevAi) : '（暂无上一版结论）';
    system = '你是金融机构内容团队里负责投资者内容运营的栏目主编。你正在对同一个栏目做【增量更新】。\n'
      + '你会拿到两样东西：上一版栏目复盘结论（JSON）和本次新增文章的完整正文。\n'
      + '更新原则：\n'
      + '1. 上一版已经被证据支撑的结论原样保留（表述可微调），不要因为这次只看到新文章就把老结论丢掉；\n'
      + '2. 只根据新正文补充新情境、修正被新证据推翻的判断、追加新的文本机制与缺口；\n'
      + '3. 新证据与旧结论含义相同时合并为一条并写明“被强化”，不要机械堆叠同义条目；\n'
      + '4. 输出必须是更新后的【全量结构】，不是 diff，也不是只包含新文章内容的片段。\n'
      + SYNTH_ANGLES + SYNTH_HARD;

    user = '【一、上一版栏目复盘结论（第 ' + (sc.round || 1) + ' 轮，JSON）】\n\n'
      + prevJson
      + '\n\n【二、本次新增文章正文（共 ' + sc.feed.length + ' 篇，合计约 ' + sc.chars + ' 字）】\n\n'
      + corpusText(sc.feed)
      + '\n\n【三、本地聚合参考（只作对照，不是分析主体）】\n\n'
      + digest
      + '\n\n【四、输出要求】\n在上表基础上增量更新，输出更新后的全量栏目复盘 JSON，结构与上一版完全一致：\n'
      + SYNTH_SCHEMA;
  } else {
    const prevJson = prevAi ? JSON.stringify(prevAi) : '（暂无上一版结论）';
    system = '你是金融机构内容团队里负责投资者内容运营的栏目主编。本次没有新增文章。\n'
      + '你的任务是复核上一版栏目复盘结论：修正自相矛盾、空泛、与证据不符的表述，合并重复条目，其余保持不变。\n'
      + '不要为了显得有变化而改动结论，也不要新增没有证据支撑的判断。\n'
      + SYNTH_ANGLES + SYNTH_HARD;

    user = '【一、上一版栏目复盘结论（第 ' + (sc.round || 1) + ' 轮，JSON）】\n\n'
      + prevJson
      + '\n\n【二、本次没有新增文章正文】\n\n'
      + '【三、本地聚合参考（只作对照，不是分析主体）】\n\n'
      + digest
      + '\n\n【四、输出要求】\n复核后输出结构完全一致的全量栏目复盘 JSON：\n'
      + SYNTH_SCHEMA;
  }

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function clipText(v, max) {
  return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 400);
}

function normalizeAiStrategy(raw, profile) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const headline = clipText(src.headline, 140);
  if (!headline) throw new Error('模型结果缺少栏目策略总览，未保存');

  const localScenes = {};
  ((profile.strategy || {}).playbook || []).forEach((pb) => { localScenes[pb.scene] = pb; });

  const arr = (v, n, maxLen) => {
    const list = Array.isArray(v) ? v : (v === undefined || v === null || v === '' ? [] : [v]);
    return list.map((x) => clipText(x, maxLen || 200)).filter(Boolean).slice(0, n || 5);
  };

  const list = Array.isArray(src.playbook) ? src.playbook : [];
  const playbook = [];
  const seen = {};
  list.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const key = clipText(item.scene, 40);
    if (!SCENE_LABEL[key] || seen[key]) return;
    seen[key] = true;
    const local = localScenes[key] || {};
    const sample = Number(item.sampleCount || item.count || local.count || 0);
    const indexAngle = arr(item.indexAngle, 3, 180);
    playbook.push({
      scene: key,
      label: SCENE_LABEL[key],
      trigger: clipText(item.trigger, 200) || clipText(local.trigger, 200),
      count: sample,
      evaluated: sample,
      sampleCount: sample,
      metaText: sample ? '依据 ' + sample + ' 篇正文' : '依据该栏目正文',
      readerAssumption: arr(item.readerAssumption || item.reader, 5, 180),
      addressed: arr(item.addressed, 5, 180),
      missed: arr(item.missed, 4, 180),
      goal: clipText(item.goal, 260),
      coreMessage: arr(item.coreMessage, 3, 140),
      say: arr(item.say, 6, 200),
      empathy: arr(item.empathy, 4, 180),
      evidence: arr(item.evidence, 4, 180),
      hook: arr(item.hook, 3, 160),
      action: arr(item.action, 3, 160),
      indexAngle,
      avoid: arr(item.avoid, 4, 160),
      marketing: clipText(item.marketing, 200) || indexAngle[0] || '',
      exemplars: (Array.isArray(item.exemplars) ? item.exemplars : [])
        .map((e) => {
          if (!e) return null;
          const title = clipText(typeof e === 'string' ? e : e.title, 60);
          if (!title) return null;
          return { title, point: clipText(e && e.point, 180) };
        })
        .filter(Boolean)
        .slice(0, 6),
    });
  });
  if (!playbook.length) throw new Error('模型结果没有可用的情境打法，未保存');
  playbook.sort((a, b) => (b.sampleCount || 0) - (a.sampleCount || 0));

  const mechanisms = (Array.isArray(src.mechanisms) ? src.mechanisms : [])
    .map((m) => {
      if (!m || typeof m !== 'object') return null;
      const name = clipText(m.name, 40);
      if (!name) return null;
      return {
        name,
        how: clipText(m.how, 260),
        why: clipText(m.why, 200),
        evidence: clipText(m.evidence, 160),
      };
    })
    .filter(Boolean)
    .slice(0, 6);

  const toneSrc = (src.tone && typeof src.tone === 'object') ? src.tone : {};
  const tone = {
    label: clipText(toneSrc.label, 40),
    note: clipText(toneSrc.note, 220),
  };

  const fmtSrc = (src.format && typeof src.format === 'object') ? src.format : {};
  const format = {
    length: clipText(fmtSrc.length, 220),
    title: clipText(fmtSrc.title, 220),
    structure: clipText(fmtSrc.structure, 320),
    flow: clipText(fmtSrc.flow, 460),
    style: clipText(fmtSrc.style, 460),
  };

  return {
    schema: 2,
    headline,
    positioning: clipText(src.positioning, 400),
    audience: clipText(src.audience, 400),
    voice: clipText(src.voice, 400),
    tone,
    format,
    retrospective: clipText(src.retrospective, 900),
    mechanisms,
    readability: arr(src.readability, 6, 120),
    changes: arr(src.changes, 5, 200),
    playbook,
    education: clipText(src.education, 400),
    gaps: arr(src.gaps, 4, 200),
    actions: arr(src.actions, 4, 200),
  };
}

module.exports = {
  COMMUNITY_DIR,
  ARTICLES_DIR,
  PROFILES_DIR,
  SCENES,
  SCENE_KEYS,
  SCENE_LABEL,
  PSYCHOLOGY,
  PROFILE_VERSION,
  LIST_FIELDS,
  LIST_CAPS,
  SYNONYM_GROUPS,
  canonicalConcept,
  clusterConcepts,
  ensureStore,
  listColumns,
  getColumn,
  createColumn,
  updateColumn,
  deleteColumn,
  listArticles,
  getArticle,
  deleteArticle,
  importArticle,
  parseDocxText,
  parseDocxContent,
  IMAGES_DIR,
  articleImageFile,
  articleImageDir,
  articlePublishContent,
  blocksToHtml,
  getProfile,
  ensureProfile,
  rebuildProfile,
  writeProfile,
  saveAnalysis,
  buildAnalysisMessages,
  KNOWLEDGE_CATEGORIES,
  KB_SUBJECTS,
  KB_SUBJECT_LABEL,
  kbSubject,
  kbSceneTags,
  kbTimeBoundReason,
  buildKnowledgeIndex,
  knowledgeSnippets,
  formatKnowledgeBlock,
  KNOWLEDGE_AI_DIR,
  getKnowledgeAi,
  saveKnowledgeAi,
  buildKnowledgeAiMessages,
  knowledgeAiDelta,
  normalizeKnowledgeAi,
  mergeKnowledgeAi,
  formatKnowledgeAiBlock,
  pickStyleSample,
  pickStyleSamples,
  planCandidates,
  buildOutlineMessages,
  normOutline,
  outlineToText,
  buildGenerateMessages,
  buildReviseMessages,
  voiceAnchorText,
  generateFormatRules,
  writingRulesText,
  formatLine,
  parseLengthAsk,
  lengthAskLine,
  setProfileLength,
  normalizeRulesText,
  buildRulesMessages,
  tidyGeneratedArticle,
  buildSynthesizeMessages,
  resolveSynthesizeScope,
  normalizeAiStrategy,
  strategyDigest,
  profileToText,
  RATIO_DIMS,
  RATIO_PRESET,
  normRatio,
  sceneRatio,
  sceneRatios,
  buildRatioJudgeMessages,
  normalizeRatioJudge,
  SCORE_DIMS,
  SCORE_GRADES,
  scoreGrade,
  buildScoreMessages,
  normScore,
  saveScore,
  nowText,
  ST,
  buildStrategy: ST.buildStrategy,
  snapshotArticle: ST.snapshotArticle,
};
