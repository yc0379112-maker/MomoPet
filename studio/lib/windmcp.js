// 数据中心 · Wind MCP 客户端（Streamable HTTP，stateless）
// 三件事：market_call_tool 取数、market_search_tools 发现真实工具名、把发现结果按 TTL 落盘缓存
// Wind 服务端升级会改名/换 serverId，本地不再写死工具清单，每次先从服务端目录取真实名字
const fs = require('fs');
const path = require('path');
const config = require('./config');

const MS = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
const DEFAULT_URL = 'https://mcp.wind.com.cn/vserver_wind_tools/mcp/';
const TIMEOUT = 90000;

// 工具目录缓存：TTL 到期自动全量重扫，期间命中磁盘缓存不再请求服务端
const CATALOG_FILE = path.join(require('./root').ROOT, 'data', 'push', 'wind-catalog.json');
const CATALOG_TTL = 12 * 60 * 60 * 1000;

// 全量扫描用的语义问题：覆盖推产品/数据中心会用到的全部域。
// 服务端升级新增域时，检索结果里带出来的新工具会自动进入下一轮缓存。
const CATALOG_QUESTIONS = [
  'A股选股筛选',
  '个股实时行情快照 最新价 涨跌幅 总市值',
  '个股财务报表 营业收入 净利润 每股收益',
  '个股股东结构 十大股东',
  '个股估值 PE PB 股息率',
  '个股技术指标 KDJ MACD 均线',
  '个股资金流 融资融券 龙虎榜',
  '个股公司事件 公告 新闻 研报',
  '个股公司简介 基本档案',
  '基金净值 业绩 持仓 基金经理',
  '基金筛选 规模排名 ETF',
  '指数实时点位与历史K线',
  '指数估值 市盈率 股息率',
  '行业板块 涨跌幅 资金流向',
  '债券估值与基本信息',
  '宏观经济指标 GDP CPI 查询',
  '上市公司公告 新闻',
  '股权质押 解禁 经营异常 风险',
];

function resolve() {
  const cfg = config.load();
  return {
    url: String(cfg.windMcpUrl || '').trim() || String(process.env.WIND_MCP_URL || '').trim() || DEFAULT_URL,
    key: String(cfg.windMcpKey || '').trim() || String(process.env.WIND_MCP_KEY || '').trim(),
  };
}

function mask(token) {
  const s = String(token || '');
  if (!s) return '';
  if (s.length <= 8) return '****';
  return s.slice(0, 5) + '****' + s.slice(-4);
}

// MCP 响应可能是 application/json，也可能是 text/event-stream（按 data: 行取最后一个 JSON）
function parseBody(text) {
  const raw = String(text || '');
  if (!raw.trim()) return null;
  try { return JSON.parse(raw); } catch (e) { /* 继续按 SSE 解析 */ }
  const lines = raw.split(/\r?\n/).filter((l) => l.startsWith('data:'));
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i].replace(/^data:\s*/, '').trim();
    if (!s || s === '[DONE]') continue;
    try { return JSON.parse(s); } catch (e) { /* 继续向前找 */ }
  }
  return null;
}

async function rpc(payload) {
  const src = resolve();
  if (!src.key) {
    throw new Error('Wind MCP 未配置 API Key：请在数据中心「数据源」里填写 API Key 并保存');
  }
  let res;
  try {
    res = await fetch(src.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + src.key,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/timeout|abort/i.test(msg)) throw new Error('Wind MCP 请求超时，请检查网络或服务地址');
    throw new Error('无法连接 Wind MCP：' + msg);
  }
  const text = await res.text();
  if (!res.ok) throw new Error('Wind MCP HTTP ' + res.status + '：' + text.slice(0, 180));
  const body = parseBody(text);
  if (!body) throw new Error('Wind MCP 返回无法解析：' + text.slice(0, 160));
  if (body.error) {
    const msg = body.error.message || JSON.stringify(body.error);
    if (/401|unauthor|invalid.*token|apikey/i.test(String(msg))) {
      throw new Error('Wind MCP API Key 无效或已失效：请重新填写 API Key');
    }
    throw new Error('Wind MCP 错误：' + String(msg).slice(0, 180));
  }
  return body.result;
}

function textOf(result) {
  const content = result && result.content;
  const text = Array.isArray(content)
    ? content.map((x) => (x && x.text) || '').join('')
    : '';
  if (result && result.isError) throw new Error('Wind 工具调用失败：' + text.slice(0, 180));
  if (!text) return null;
  try { return JSON.parse(text); } catch (e) { return { raw: text }; }
}

// 实际取数：所有 Wind 数据工具都通过 market_call_tool 转发
async function callTool(toolName, args) {
  const result = await rpc({
    jsonrpc: '2.0',
    id: Math.floor(Date.now() % 1000000),
    method: 'tools/call',
    params: { name: 'market_call_tool', arguments: { toolName, arguments: args || {} } },
  });
  return textOf(result);
}

/* --------------------- 工具目录：跟随服务端升级自动同步 --------------------- */

// 语义检索真实工具：market_search_tools 按问题返回 toolName / serverId / 描述 / 参数 schema
async function searchTools(question) {
  const q = String(question || '').replace(/\s+/g, ' ').trim();
  if (!q) return [];
  const result = await rpc({
    jsonrpc: '2.0',
    id: Math.floor(Date.now() % 1000000),
    method: 'tools/call',
    params: { name: 'market_search_tools', arguments: { question: q } },
  });
  const data = textOf(result);
  const rows = data && Array.isArray(data.rows) ? data.rows : [];
  const cols = data && Array.isArray(data.columnNames) ? data.columnNames : [];
  const at = (name) => cols.indexOf(name);
  const iTool = at('toolName');
  const iServer = at('serverId');
  const iScore = at('score');
  const iDesc = at('description');
  const iParams = at('params');
  const out = [];
  rows.forEach((row) => {
    const tool = String((iTool >= 0 ? row[iTool] : '') || '').trim();
    if (!tool) return;
    let schema = iParams >= 0 ? row[iParams] : null;
    if (typeof schema === 'string') {
      try { schema = JSON.parse(schema); } catch (e) { schema = { text: schema }; }
    }
    out.push({
      tool,
      server: String((iServer >= 0 ? row[iServer] : '') || '').trim(),
      score: Number(iScore >= 0 ? row[iScore] : 0) || 0,
      description: String((iDesc >= 0 ? row[iDesc] : '') || '').trim(),
      params: schema || null,
    });
  });
  return out;
}

let CATALOG = null;
let CATALOG_MTIME = 0;

function emptyCatalog() {
  return { updatedAt: 0, tools: {} };
}

// 同步读磁盘缓存：调用链（白名单校验/提示词组装）都是同步的，不能等网络
function loadCatalog() {
  let st = null;
  try { st = fs.statSync(CATALOG_FILE); } catch (e) { st = null; }
  if (!st) { CATALOG = emptyCatalog(); CATALOG_MTIME = 0; return CATALOG; }
  if (CATALOG && CATALOG_MTIME === st.mtimeMs) return CATALOG;
  try {
    const raw = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
    const tools = raw && raw.tools && typeof raw.tools === 'object' ? raw.tools : {};
    CATALOG = {
      updatedAt: Number(raw && raw.updatedAt) || 0,
      pending: Array.isArray(raw && raw.pending) ? raw.pending : [],
      tools,
    };
  } catch (e) {
    CATALOG = emptyCatalog();
  }
  CATALOG_MTIME = st.mtimeMs;
  return CATALOG;
}

function saveCatalog(cat) {
  try {
    fs.mkdirSync(path.dirname(CATALOG_FILE), { recursive: true });
    fs.writeFileSync(CATALOG_FILE, JSON.stringify(cat, null, 2), 'utf8');
    const st = fs.statSync(CATALOG_FILE);
    CATALOG = cat;
    CATALOG_MTIME = st.mtimeMs;
  } catch (e) {
    CATALOG = cat;
  }
  return cat;
}

// 把一批检索结果合并进目录（同一 tool 以服务端最新返回为准）
function mergeTools(cat, list) {
  (list || []).forEach((t) => {
    if (!t || !t.tool) return;
    const server = t.server || 'wind';
    const bucket = Array.isArray(cat.tools[server]) ? cat.tools[server] : [];
    const hit = bucket.find((x) => x.tool === t.tool);
    const item = {
      tool: t.tool,
      description: t.description || (hit ? hit.description : ''),
      params: t.params || (hit ? hit.params : null),
    };
    if (hit) Object.assign(hit, item);
    else bucket.push(item);
    cat.tools[server] = bucket;
  });
  return cat;
}

// 刷新目录：force 全量重扫；extra 是本次业务描述，补检目录里没有的域
// 服务端检索有并发限制，逐条串行 + 失败重试一次，失败的问题记进 pending 等下次补
async function discoverCatalog(opts) {
  const o = opts || {};
  let cat = loadCatalog();
  const fresh = cat.updatedAt && (Date.now() - cat.updatedAt < CATALOG_TTL);
  const needScan = o.force || !fresh || (cat.pending && cat.pending.length);

  if (needScan) {
    const next = {
      updatedAt: cat.updatedAt || 0,
      pending: [],
      tools: JSON.parse(JSON.stringify(cat.tools || {})),
    };
    const todo = (o.force || !fresh) ? CATALOG_QUESTIONS.slice() : [];
    (cat.pending || []).forEach((q) => { if (todo.indexOf(q) < 0) todo.push(q); });
    const failed = [];
    for (const q of todo) {
      let list = null;
      for (let attempt = 0; attempt < 2 && list === null; attempt++) {
        try { list = await searchTools(q); } catch (e) { list = null; }
      }
      if (list === null) { failed.push(q); continue; }
      mergeTools(next, list);
    }
    next.pending = failed;
    next.updatedAt = Date.now();
    cat = saveCatalog(next);
  }

  // 本次业务描述单独检索一次，确保这块域的工具一定在目录里（服务端改版也能自动补上）
  const extra = String(o.extra || '').trim();
  if (extra) {
    try {
      const list = await searchTools(extra);
      if (list.length) {
        const next = {
          updatedAt: cat.updatedAt,
          pending: cat.pending || [],
          tools: JSON.parse(JSON.stringify(cat.tools || {})),
        };
        mergeTools(next, list);
        cat = saveCatalog(next);
      }
    } catch (e) { /* 补充检索失败不影响主流程 */ }
  }
  return cat;
}

function catalogToolNames() {
  return Object.keys(loadCatalog().tools).map((k) => k + ' → ' + loadCatalog().tools[k].map((t) => t.tool).join(', ')).join('\n');
}


// 取回结果有两种结构：{data:{columns,rows}} 或 {data:{data:[{columns,rows}]}} / {data:[{columns,rows}]}
function pickTable(payload) {
  const body = payload && payload.data ? payload.data : payload;
  if (body && Array.isArray(body.rows)) return body;
  if (body && Array.isArray(body.data) && body.data.length) {
    const first = body.data[0];
    if (first && Array.isArray(first.rows)) return first;
  }
  if (Array.isArray(body) && body.length && body[0] && Array.isArray(body[0].rows)) return body[0];
  return null;
}

function nameOf(col) {
  return String((col && col.name) || col || '').trim().toUpperCase();
}

function findColumn(columns, names) {
  const list = columns || [];
  for (let i = 0; i < list.length; i++) {
    if (names.indexOf(nameOf(list[i])) >= 0) return i;
  }
  return -1;
}

function serialOfDate(text) {
  const m = String(text || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return 0;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH) / MS);
}

// 指数日线：MATCH 列为收盘价，TIME 为带时区的 ISO 字符串（取日期部分即可）
async function indexKline(code, beginDate, endDate) {
  const windcode = String(code || '').trim();
  if (!windcode) throw new Error('未配置指数代码');
  const raw = await callTool('get_index_kline', {
    windcode,
    begin_date: beginDate || '1990-01-01',
    end_date: endDate || '',
    period: '10',
    count: 0,
  });
  if (raw && raw.error) throw new Error('Wind 返回错误：' + String(raw.error.message || raw.error).slice(0, 180));
  const table = pickTable(raw);
  if (!table) throw new Error('Wind 未返回 K 线数据：请检查指数代码（如 000905.SH）');
  const columns = table.columns || [];
  const iTime = findColumn(columns, ['TIME', 'DATE', 'TRADE_DATE', 'TRADEDATE']);
  const iClose = findColumn(columns, ['MATCH', 'CLOSE', 'CLOSEPRICE', 'CLOSE_PRICE']);
  if (iTime < 0 || iClose < 0) {
    throw new Error('Wind K 线缺少日期或收盘价列：' + columns.map(nameOf).join(','));
  }
  const byDate = new Map();
  (table.rows || []).forEach((row) => {
    const serial = serialOfDate(row[iTime]);
    const close = Number(row[iClose]);
    if (!serial || !isFinite(close) || close <= 0) return;
    byDate.set(serial, close);
  });
  return Array.from(byDate.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([serial, close]) => ({ serial, close }));
}

function dateText(serial) {
  const d = new Date(EPOCH + Number(serial) * MS);
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}

// 连接测试只取最近 90 天，避免每次测试都拉全历史
async function test(code) {
  const src = resolve();
  const end = Date.now();
  const begin = end - 90 * MS;
  const rows = await indexKline(code, dateText(Math.round((begin - EPOCH) / MS)), dateText(Math.round((end - EPOCH) / MS)));
  const last = rows.length ? rows[rows.length - 1] : null;
  return {
    url: src.url,
    keyMasked: mask(src.key),
    code,
    rows: rows.length,
    firstDate: rows.length ? dateText(rows[0].serial) : null,
    lastDate: last ? dateText(last.serial) : null,
    lastClose: last ? last.close : null,
  };
}

module.exports = {
  resolve, mask, indexKline, test, callTool, pickTable, DEFAULT_URL,
  searchTools, discoverCatalog, loadCatalog, catalogToolNames,
  CATALOG_FILE, CATALOG_TTL
};
