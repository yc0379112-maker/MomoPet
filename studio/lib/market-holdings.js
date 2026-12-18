// 博道在售产品 · 季报前十大重仓 → 行业分布（只用于热点分类与匹配，不构成实时持仓）
// · 天天基金 F10：fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc 取最新报告期前十大重仓
// · 东方财富行情列表 clist：f100 为个股所属东财行业，全 A 约 5600 只，分页抓取后只保留持仓股
// · 结果按周缓存到 data/market-holdings.json；季报更新后 7 天内自动重建
//
// 口径说明：这里的「行业权重」是季报披露的前十大重仓股占净值比例之和，不是完整持仓权重，
// 也不是实时持仓。对外展示与 AI 建议都必须说明这一点。
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./root');
const { PRODUCTS } = require('./market-products');

const CACHE_TTL = 7 * 86400000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const EM_REFERER = 'https://fundf10.eastmoney.com/';
const DC_REFERER = 'https://data.eastmoney.com/';
// 天天基金季报接口有反爬限流：并发 4 时约 2/3 的请求返回 HTTP 514 空页。
// 实测只能串行 + 请求间隔，遇到 514 退避重试。
const CONCURRENCY = 1;
const REQ_GAP = 350;
const BOARD_BATCH = 30;
const TIMEOUT = 20000;

/* 申万一级行业，仅用于在「一级 vs 二级」同时命中时优先选更细的二级 */
const LEVEL1 = new Set(['食品饮料', '银行', '非银金融', '医药生物', '电子', '计算机', '通信', '传媒',
  '电力设备', '机械设备', '汽车', '家用电器', '有色金属', '煤炭', '石油石化', '公用事业', '基础化工',
  '钢铁', '建筑材料', '建筑装饰', '房地产', '交通运输', '农林牧渔', '商贸零售', '社会服务',
  '纺织服饰', '轻工制造', '美容护理', '环保', '国防军工', '综合']);

/* 东财行业（申万二级口径，部分带 Ⅱ/Ⅲ 后缀）→ 首页板块。
   查表前会去掉 Ⅱ/Ⅲ，未知行业直接以行业名作为板块，避免丢信息。 */
const INDUSTRY_SECTOR = {
  '半导体': '半导体/芯片', '元件': '半导体/芯片', '光学光电子': '半导体/芯片', '电子化学品': '半导体/芯片',
  '其他电子': '半导体/芯片', '电子元件': '半导体/芯片',
  '消费电子': '消费电子',
  '软件开发': 'AI/人工智能', '互联网服务': 'AI/人工智能', '计算机设备': 'AI/人工智能',
  '通信设备': 'AI/人工智能', '通信服务': 'AI/人工智能', 'IT服务': 'AI/人工智能',
  '游戏': '互联网/港股', '文化传媒': '互联网/港股', '传媒': '互联网/港股',
  '电池': '新能源/光伏', '光伏设备': '新能源/光伏', '风电设备': '新能源/光伏',
  '电网设备': '新能源/光伏', '电源设备': '新能源/光伏', '其他电源设备': '新能源/光伏',
  '电机': '机器人/智能制造',
  '能源金属': '稀土/有色金属', '小金属': '稀土/有色金属', '贵金属': '稀土/有色金属',
  '有色金属': '稀土/有色金属', '工业金属': '稀土/有色金属',
  '白酒': '消费/白酒', '食品饮料': '消费/白酒', '饮料乳品': '消费/白酒', '商业百货': '消费/白酒',
  '旅游酒店': '消费/白酒', '美容护理': '消费/白酒', '农牧饲渔': '消费/白酒', '纺织服装': '消费/白酒',
  '家电行业': '消费/白酒', '家用电器': '消费/白酒', '白色家电': '消费/白酒', '小家电': '消费/白酒',
  '休闲食品': '消费/白酒', '调味发酵品': '消费/白酒', '食品加工': '消费/白酒', '农产品加工': '消费/白酒',
  '银行': '金融/银行', '证券': '金融/银行', '保险': '金融/银行', '多元金融': '金融/银行',
  '化学制药': '医药/生物', '生物制品': '医药/生物', '医疗器械': '医药/生物',
  '医疗服务': '医药/生物', '中药': '医药/生物', '医药商业': '医药/生物',
  '煤炭行业': '红利/高股息', '煤炭开采': '红利/高股息', '电力行业': '红利/高股息', '燃气': '红利/高股息',
  '公用事业': '红利/高股息', '石油行业': '红利/高股息', '炼化及贸易': '红利/高股息',
  '通用设备': '机器人/智能制造', '专用设备': '机器人/智能制造', '自动化设备': '机器人/智能制造',
  '仪器仪表': '机器人/智能制造', '工程机械': '机器人/智能制造', '轨交设备': '机器人/智能制造',
  '房地产开发': '房地产/地产链', '房地产服务': '房地产/地产链',
  '装修建材': '房地产/地产链', '工程建设': '房地产/地产链', '水泥建材': '房地产/地产链',
  '汽车整车': '汽车/出行', '汽车零部件': '汽车/出行', '摩托车及其他': '汽车/出行', '汽车服务': '汽车/出行',
  '航天航空': '军工/航天', '船舶制造': '军工/航天', '国防军工': '军工/航天', '航空机场': '军工/航天',
  '物流行业': '交运/公用', '航运港口': '交运/公用', '铁路公路': '交运/公用',
  '化学原料': '化工/材料', '化学制品': '化工/材料', '化纤行业': '化工/材料', '化纤': '化工/材料',
  '农药兽药': '化工/材料', '化肥行业': '化工/材料', '造纸': '化工/材料', '包装材料': '化工/材料',
  '玻璃玻纤': '化工/材料', '橡胶制品': '化工/材料', '塑料制品': '化工/材料',
  '钢铁行业': '钢铁/建材', '冶钢原料': '钢铁/建材', '水泥': '钢铁/建材',
  '环保行业': '交运/公用', '专业服务': '其他',
};

/* 行业检索词：东财行业名直接搜容易命中流水稿，补一个更贴近新闻语境的别名 */
const INDUSTRY_QUERY = {
  '半导体': '半导体 芯片', '电子元件': '电子元件 PCB', '光学光电子': '面板 光模块',
  '电子化学品': '半导体材料 电子化学品', '消费电子': '消费电子 折叠屏',
  '软件开发': '软件 大模型', '互联网服务': '互联网 算力', '计算机设备': '算力 服务器',
  '通信设备': '通信设备 光模块', '通信服务': '运营商 通信', 'IT服务': '信创 数据中心',
  '游戏': '游戏 版号', '文化传媒': '传媒 短剧',
  '电池': '锂电池 固态电池', '光伏设备': '光伏 组件', '风电设备': '风电 海风',
  '电网设备': '电网 特高压', '电源设备': '储能 电源', '电机': '电机 机器人',
  '能源金属': '锂矿 锂价', '小金属': '稀土 小金属', '贵金属': '黄金 白银',
  '有色金属': '有色金属 铜价', '工业金属': '铜 铝 工业金属',
  '白酒': '白酒 酒企 黄酒 啤酒 酒股', '食品饮料': '食品饮料 乳制品', '饮料乳品': '乳制品 饮料',
  '商业百货': '零售 百货', '旅游酒店': '旅游 酒店', '美容护理': '化妆品 医美',
  '农牧饲渔': '养殖 猪价', '纺织服装': '纺织服装', '家电行业': '家电 以旧换新',
  '白色家电': '家电 以旧换新', '小家电': '小家电 家电',
  '休闲食品': '休闲食品 零食', '调味发酵品': '调味品 发酵', '食品加工': '食品加工',
  '农产品加工': '农产品 农业',
  '银行': '银行 净息差', '证券': '券商 并购重组', '保险': '保险 保费', '多元金融': '金融 信托',
  '化学制药': '创新药 化学制药', '生物制品': '疫苗 生物医药', '医疗器械': '医疗器械 集采',
  '医疗服务': '医疗服务 CXO', '中药': '中药 中药材', '医药商业': '医药商业 药店',
  '煤炭行业': '煤炭 煤价', '煤炭开采': '煤炭 煤价', '电力行业': '电力 电价', '燃气': '燃气 天然气',
  '公用事业': '公用事业 水务', '石油行业': '石油 油价', '炼化及贸易': '石化 炼化',
  '通用设备': '通用设备 机床', '专用设备': '专用设备 锂电设备', '自动化设备': '机器人 自动化',
  '仪器仪表': '仪器仪表', '工程机械': '工程机械 挖掘机', '轨交设备': '轨交 动车组',
  '元件': 'PCB 被动元件', '其他电子': '电子元件 电子',
  '房地产开发': '房地产 地产', '房地产服务': '物业 地产服务',
  '装修建材': '建材 装修', '工程建设': '基建 工程建设', '水泥建材': '水泥 建材',
  '汽车整车': '汽车 整车', '汽车零部件': '汽车零部件 智驾', '摩托车及其他': '摩托车 两轮车',
  '汽车服务': '汽车服务 经销', '航天航空': '航天 航空', '船舶制造': '船舶 造船',
  '国防军工': '军工 国防', '航空机场': '航空 机场',
  '物流行业': '物流 快递', '航运港口': '航运 港口', '铁路公路': '铁路 公路',
  '化学原料': '化工 化学原料', '化学制品': '化工 化学制品', '化纤行业': '化纤 涤纶', '化纤': '化纤 涤纶',
  '农药兽药': '农药 兽药', '化肥行业': '化肥 磷肥', '钢铁行业': '钢铁 钢价', '冶钢原料': '钢铁 铁矿',
  '环保行业': '环保 固废', '包装材料': '包装 造纸', '造纸': '造纸 纸价',
  '玻璃玻纤': '玻璃 玻纤', '其他电源设备': '储能 电源', '专业服务': '专业服务',
};

function errText(e) { return String((e && e.message) || e).slice(0, 160); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function round2(n) { return Math.round(n * 100) / 100; }

async function getText(url, referer) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*', Referer: referer || EM_REFERER },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

async function withRetry(fn) {
  let last = null;
  for (let i = 0; i < 2; i++) {
    try { return await fn(); } catch (e) { last = e; if (i === 0) await sleep(500); }
  }
  throw last;
}

function stripCell(html) {
  return String(html || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 解析天天基金季报前十大重仓表：只取最新一期 */
function parseJjcc(html) {
  const text = String(html || '');
  const first = text.indexOf('股票投资明细');
  const second = first >= 0 ? text.indexOf('股票投资明细', first + 1) : -1;
  const seg = first >= 0 ? text.slice(0, second > 0 ? second : text.length) : text;
  const dm = seg.match(/(\d{4})年(\d)季度/);
  const reportLabel = dm ? dm[1] + '年' + dm[2] + '季度' : '';
  const end = seg.match(/截止至[：:]\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/);
  const holdings = [];
  const rows = seg.match(/<tr>[\s\S]*?<\/tr>/gi) || [];
  rows.forEach((row) => {
    const cells = (row.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || []).map(stripCell);
    let ci = -1;
    for (let i = 0; i < cells.length; i++) {
      if (/^\d{6}$/.test(cells[i])) { ci = i; break; }
    }
    if (ci < 0) return;
    const name = cells[ci + 1] || '';
    if (!name || /股票名称/.test(name)) return;
    let weight = 0;
    for (let i = ci + 1; i < cells.length; i++) {
      const m = cells[i].match(/^(\d+(?:\.\d+)?)%$/);
      if (m) { weight = Number(m[1]); break; }
    }
    if (!(weight > 0)) return;
    holdings.push({ code: cells[ci], name: name, weight: round2(weight) });
  });
  return { reportLabel: reportLabel, reportEnd: end ? end[1] : '', holdings: holdings };
}

async function fetchProductHoldings(product) {
  const base = 'https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc&code=' + encodeURIComponent(product.code)
    + '&topline=10&year=&month=';
  await sleep(REQ_GAP);
  let parsed = null;
  // 514 是限流空页，必须退避重试；页面正常但无股票表（债券/货币基金）则不再重试
  for (let i = 0; i < 6; i++) {
    if (i) await sleep(1200 + i * 900);
    let html = '';
    try {
      html = await getText(base + '&rt=' + Math.random().toFixed(6), EM_REFERER);
    } catch (e) {
      continue;
    }
    parsed = parseJjcc(html);
    if (parsed.holdings.length) break;
    // 页面正常（有报告期或明确无数据）说明确实没有股票重仓，停止重试
    if (parsed.reportLabel || /暂无数据|没有相关数据|无数据/.test(html)) break;
  }
  return {
    name: product.name,
    code: product.code,
    codes: product.codes,
    tracking: product.tracking,
    pitch: product.pitch,
    reportLabel: parsed ? parsed.reportLabel : '',
    reportEnd: parsed ? parsed.reportEnd : '',
    holdings: parsed ? parsed.holdings : [],
  };
}

async function pool(list, size, worker) {
  const out = new Array(list.length);
  let cursor = 0;
  const run = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= list.length) return;
      out[i] = await worker(list[i], i);
    }
  };
  const runners = [];
  for (let i = 0; i < Math.min(size, list.length); i++) runners.push(run());
  await Promise.all(runners);
  return out;
}

/** 从个股所属板块里挑行业：优先三级/二级，其次非一级的行业名，最后才用一级行业 */
function pickIndustry(names) {
  let best = '';
  let bestScore = -1;
  (names || []).forEach((raw) => {
    const key = normIndustry(raw);
    if (!key || !INDUSTRY_SECTOR[key]) return;
    let score = 0;
    if (/Ⅲ$/.test(raw)) score = 30;
    else if (/Ⅱ$/.test(raw)) score = 20;
    else if (!LEVEL1.has(key)) score = 10;
    if (score > bestScore) { bestScore = score; best = key; }
  });
  return best;
}

/** 一批股票的所属板块（东财 F10 核心题材），只取板块名 */
async function fetchBoardBatch(codes) {
  const filter = '(SECURITY_CODE in (' + codes.map((c) => '"' + c + '"').join(',') + '))';
  const base = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_CORETHEME_BOARDTYPE'
    + '&columns=SECUCODE,SECURITY_CODE,BOARD_CODE,BOARD_NAME&filter=' + encodeURIComponent(filter)
    + '&pageSize=1000&source=HSF10&client=PC&pageNumber=';
  const out = {};
  for (let pn = 1; pn <= 3; pn++) {
    const json = JSON.parse(await withRetry(() => getText(base + pn, DC_REFERER)));
    const result = (json && json.result) || {};
    const rows = result.data || [];
    rows.forEach((r) => {
      const code = String(r.SECURITY_CODE || '');
      if (!code) return;
      (out[code] = out[code] || []).push(String(r.BOARD_NAME || ''));
    });
    if (!result.pages || pn >= result.pages) break;
  }
  return out;
}

/** 股票 → 申万二级行业（持仓用得到的股票才需要） */
async function fetchStockIndustries(codes) {
  const list = Array.from(new Set(codes));
  const batches = [];
  for (let i = 0; i < list.length; i += BOARD_BATCH) batches.push(list.slice(i, i + BOARD_BATCH));
  const results = await pool(batches, 2, async (batch) => {
    try { return await fetchBoardBatch(batch); } catch (e) { return {}; }
  });
  const map = {};
  results.forEach((boards) => {
    Object.keys(boards).forEach((code) => {
      const industry = pickIndustry(boards[code]);
      if (industry) map[code] = { name: '', industry: industry };
    });
  });
  return map;
}

function normIndustry(name) {
  return String(name || '').replace(/[ⅡⅢ]+$/, '').trim();
}

function sectorOf(name) {
  const key = normIndustry(name);
  return INDUSTRY_SECTOR[key] || INDUSTRY_SECTOR[name] || key || '其他';
}

/** 把产品持仓聚合成行业视图 */
function aggregate(products, stockMap) {
  const productStats = products.map((p) => {
    const holdings = [];
    const industries = {};
    p.holdings.forEach((h) => {
      const info = stockMap[h.code];
      if (!info || !info.industry) return;
      const row = { code: h.code, name: h.name || info.name, weight: h.weight, industry: info.industry };
      holdings.push(row);
      industries[info.industry] = round2((industries[info.industry] || 0) + h.weight);
    });
    return {
      name: p.name, code: p.code, codes: p.codes, tracking: p.tracking, pitch: p.pitch,
      reportLabel: p.reportLabel, holdings: holdings, industries: industries,
    };
  });

  const group = new Map();
  productStats.forEach((p) => {
    Object.keys(p.industries).forEach((ind) => {
      const w = p.industries[ind];
      const e = group.get(ind) || { name: ind, sector: sectorOf(ind), weight: 0, productCount: 0, products: [], stocks: new Map() };
      e.weight = round2(e.weight + w);
      e.productCount += 1;
      e.products.push({ name: p.name, code: p.code, weight: w });
      p.holdings.forEach((h) => {
        if (h.industry !== ind) return;
        const s = e.stocks.get(h.code) || { code: h.code, name: h.name, weight: 0, productCount: 0 };
        s.weight = round2(s.weight + h.weight);
        s.productCount += 1;
        e.stocks.set(h.code, s);
      });
      group.set(ind, e);
    });
  });

  const industries = Array.from(group.values()).map((e) => {
    e.products.sort((a, b) => b.weight - a.weight);
    e.stocks = Array.from(e.stocks.values()).sort((a, b) => b.weight - a.weight).slice(0, 5);
    return e;
  }).sort((a, b) => b.weight - a.weight || b.productCount - a.productCount);

  // 个股索引：只收进被产品持有的个股，供新闻标题精确命中
  const stockIndex = {};
  productStats.forEach((p) => {
    p.holdings.forEach((h) => {
      const e = stockIndex[h.name] || { code: h.code, name: h.name, industry: h.industry, weight: 0, products: [] };
      e.weight = round2(e.weight + h.weight);
      if (e.products.indexOf(p.name) < 0) e.products.push(p.name);
      stockIndex[h.name] = e;
    });
  });

  const reports = productStats.map((p) => p.reportLabel).filter(Boolean).sort();
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    reportLabel: reports.length ? reports[reports.length - 1] : '',
    products: productStats,
    industries: industries,
    stockIndex: stockIndex,
  };
}

function cacheFile() { return path.join(ROOT, 'data', 'market-holdings.json'); }

function readCache() {
  try {
    const data = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    if (!data || data.version !== 1 || !Array.isArray(data.industries) || !data.industries.length) return null;
    return data;
  } catch (e) { return null; }
}

function writeCache(data) {
  try {
    const file = cacheFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data), 'utf8');
  } catch (e) { /* 落盘失败不影响本次使用 */ }
}

function fresh(data) {
  const ts = data && data.generatedAt ? new Date(data.generatedAt).getTime() : 0;
  return ts && Date.now() - ts < CACHE_TTL;
}

let building = null;

async function build() {
  const jobs = PRODUCTS.map((p) => ({ p: p }));
  const products = await pool(jobs, CONCURRENCY, async (job) => {
    try {
      return await fetchProductHoldings(job.p);
    } catch (e) {
      return { name: job.p.name, code: job.p.code, codes: job.p.codes, tracking: job.p.tracking, pitch: job.p.pitch, reportLabel: '', holdings: [], error: errText(e) };
    }
  });
  const codes = new Set();
  products.forEach((p) => p.holdings.forEach((h) => codes.add(h.code)));
  let stockMap = {};
  try {
    stockMap = await fetchStockIndustries(codes);
  } catch (e) {
    return { error: '行业映射失败：' + errText(e) };
  }
  const data = aggregate(products, stockMap);
  if (!data.industries.length) return { error: '季报重仓没有解析到可用行业' };
  const total = products.reduce((n, p) => n + p.holdings.length, 0);
  const mapped = products.reduce((n, p) => n + p.holdings.filter((h) => stockMap[h.code]).length, 0);
  data.stockCoverage = { mapped: mapped, total: total };
  const noData = products.filter((p) => !p.holdings.length).map((p) => p.name);
  if (noData.length) data.noDataProducts = noData;
  writeCache(data);
  return data;
}

/**
 * 读取持仓行业上下文（7 天缓存）。
 * 返回 { ok, reportLabel, generatedAt, products, industries, stockIndex } 或 null。
 * 任何一步失败都返回 null，让上层退回静态规则，不影响首页出数。
 */
async function load(force) {
  if (!force) {
    const cached = readCache();
    if (cached && fresh(cached)) return Object.assign({ ok: true, cached: true }, cached);
  }
  if (!building) {
    building = build().finally(() => { building = null; });
  }
  try {
    const data = await building;
    if (!data || data.error) return null;
    return Object.assign({ ok: true, cached: false }, data);
  } catch (e) {
    return null;
  }
}

function isFresh() {
  const cached = readCache();
  return !!(cached && fresh(cached));
}

/** 行业检索词：用新闻语境的别名，避免东财行业名直接搜出一堆流水稿 */
function queryOf(industry) {
  const key = normIndustry(industry);
  return INDUSTRY_QUERY[key] || INDUSTRY_QUERY[industry] || key;
}

/** 行业别名词表：用于判断新闻标题/正文属于哪个行业 */
function aliasesOf(industry) {
  const key = normIndustry(industry);
  const q = INDUSTRY_QUERY[key] || '';
  const set = [key].concat(q.split(/\s+/)).filter((x) => x && x.length >= 2);
  return Array.from(new Set(set));
}

module.exports = { load, isFresh, readCache, parseJjcc, sectorOf, normIndustry, queryOf, aliasesOf, CACHE_TTL };
