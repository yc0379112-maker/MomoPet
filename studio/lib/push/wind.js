// 推产品 · Wind 取数与回写
//
// 楼层分三档，取数规则不一样：
//   high 短期热点层 —— 内容完全由 AI 解析母本/新素材生成，不取 Wind
//   mid  中期数据层 —— Wind 抓最新数 + AI 更新文案，必须打 Wind 标记
//   fixed 固定层    —— 原图与合规文案，本身没有 Wind 指标
//
// 一次 refresh 做三件事：抓数 → 按楼层版式回写 → 把 Wind 参与过的楼层/图表打标。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const vm = require('vm');
const store = require('./store');
const fnlib = require('./fnlib');
const config = require('../config');
const windmcp = require('../windmcp');

const execFileP = promisify(execFile);

const IS_PACKAGED = Boolean(process.pkg);
const EXE_DIR = IS_PACKAGED ? path.dirname(process.execPath) : '';

// Node 运行器：打包后 exe 本身就是 Node 应用，不能再拿它当 node 去跑外部 .mjs
// 分发目录里随包带了 node.exe，优先用它；其次环境变量；源码运行才用 process.execPath
function nodeBin() {
  const fromEnv = String(process.env.BG_NODE_BIN || '').trim();
  if (fromEnv) return fromEnv;
  if (IS_PACKAGED) {
    const local = path.join(EXE_DIR, 'node.exe');
    if (fs.existsSync(local)) return local;
    return 'node';
  }
  return process.execPath;
}

// Skill 目录：配置（界面可改）> 环境变量 > 打包目录 > ~/.agents > 插件目录扫描
// 每次调用时实时解析，避免改了配置必须重启进程
function normalizeSkillDir(raw) {
  const p = String(raw || '').trim().replace(/^["']|["']$/g, '');
  if (!p) return '';
  const base = path.resolve(p);
  const cands = [base, path.dirname(base), path.join(base, 'skills', 'wind-mcp-skill')];
  for (const c of cands) {
    if (fs.existsSync(path.join(c, 'scripts', 'cli.mjs'))) return c;
  }
  return '';
}

function scanSkill(dir, depth) {
  if (depth < 0) return '';
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return ''; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    if (e.name === 'wind-mcp-skill' && fs.existsSync(path.join(p, 'scripts', 'cli.mjs'))) return p;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const hit = scanSkill(path.join(dir, e.name), depth - 1);
    if (hit) return hit;
  }
  return '';
}

function skillDir() {
  let fromCfg = '';
  try { fromCfg = normalizeSkillDir(config.load().windSkillDir); } catch (e) { fromCfg = ''; }
  if (fromCfg) return fromCfg;
  const fromEnv = normalizeSkillDir(
    process.env.WIND_SKILL_DIR || process.env.WIND_MCP_SKILL_DIR || process.env.BG_WIND_SKILL_DIR
  );
  if (fromEnv) return fromEnv;
  // 打包版：分发目录里就带着 .agents/skills/wind-mcp-skill，不再依赖开发机的绝对路径
  if (EXE_DIR) {
    const packed = normalizeSkillDir(path.join(EXE_DIR, '.agents', 'skills', 'wind-mcp-skill'));
    if (packed) return packed;
  }
  const homeSkill = normalizeSkillDir(path.join(os.homedir(), '.agents', 'skills', 'wind-mcp-skill'));
  if (homeSkill) return homeSkill;
  const roots = [
    path.join(os.homedir(), '.trae-cn', 'plugins'),
    path.join(os.homedir(), '.trae', 'plugins'),
  ];
  for (const r of roots) {
    const hit = scanSkill(r, 5);
    if (hit) return hit;
  }
  return '';
}

// Wind API Key：settings.json 为唯一真源，其次进程环境变量
function windKey() {
  let fromCfg = '';
  try { fromCfg = String(config.load().windMcpKey || '').trim(); } catch (e) { fromCfg = ''; }
  return fromCfg || String(process.env.WIND_API_KEY || '').trim();
}

const GROUPS = {
  '新质生产力': ['电子', '电力设备及新能源', '通信', '计算机', '国防军工', '机械'],
  '顺周期': ['基础化工', '有色金属', '石油石化', '煤炭', '钢铁', '建材']
};

// 版式 → 取哪几组数
const FLOOR_MODE = {
  circle3: { groups: ['G1', 'G2', 'G3'], label: '核心三指标' },
  growth: { groups: ['G5'], label: '盈利轨迹' },
  dual: { groups: ['G3', 'G4'], label: '结构 + 贡献' }
};

const FREQ_LABEL = { high: '短期', mid: '中期', fixed: '长期' };

let cache = null;

/* ---------------------------- Wind 调用 ---------------------------- */

// 只有这两类错误允许原样重试；其余按 Wind 规则必须先修再试
const RETRYABLE = { TEMPORARILY_UNAVAILABLE: 1, NETWORK_ERROR: 1 };

function fail(msg, code, action) {
  const e = new Error(msg);
  e.code = code || '';
  e.action = action || '';
  return e;
}

function envelopeOf(stdout) {
  if (!stdout) return null;
  try {
    const o = JSON.parse(stdout);
    return (o && o.ok === false && o.error) ? o : null;
  } catch (e) {
    return null;
  }
}

// Wind 工具返回 → blocks。两种结构：inner.data = {columns,rows}（单表）/ inner.data.data = [{columns,rows}]（多表）
function blocksOfInner(inner) {
  const d = inner && inner.data;
  let blocks = [];
  if (Array.isArray(d)) blocks = d;
  else if (d && Array.isArray(d.blocks)) blocks = d.blocks;
  else if (d && Array.isArray(d.columns)) blocks = [d];
  else if (d && d.data) {
    if (Array.isArray(d.data)) blocks = d.data;
    else if (d.data && Array.isArray(d.data.columns)) blocks = [d.data];
  }
  if (!blocks.length && inner && Array.isArray(inner.rows)) blocks = [inner];
  return blocks.filter((b) => b && Array.isArray(b.rows));
}

// 新一版 Wind 工具返回的不一定是 columns/rows 表：还有 {list:[{...}]}、嵌套对象、markdown 文本。
// 这里统一拍平成一张表，后面的 pick / 计算步骤就不用关心服务端换了什么结构。
function flattenObject(obj, prefix, out, depth) {
  if (!obj || typeof obj !== 'object' || depth > 6) return;
  Object.keys(obj).forEach((k) => {
    const v = obj[k];
    const key = prefix ? prefix + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenObject(v, key, out, depth + 1);
    } else if (Array.isArray(v)) {
      out[key] = v.map((x) => (x && typeof x === 'object' ? JSON.stringify(x) : x)).join('、');
    } else {
      out[key] = v == null ? '' : v;
    }
  });
}

function parseMarkdownTable(text) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim().startsWith('|'));
  if (lines.length < 2) return null;
  const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
  const header = cells(lines[0]);
  const rows = [];
  lines.slice(1).forEach((line) => {
    const c = cells(line);
    if (!c.length) return;
    if (c.every((x) => /^:?-{2,}:?$/.test(x) || x === '')) return;
    rows.push(c);
  });
  if (!header.length || !rows.length) return null;
  return { columns: header.map((name) => ({ name })), rows };
}

function synthBlocks(payload) {
  if (!payload || typeof payload !== 'object') return [];
  const body = (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data) && !Array.isArray(payload.data.rows))
    ? payload.data
    : payload;
  // 1) {list:[{...}]} 这类对象数组：按 key 并集建表
  const keys = ['list', 'items', 'result', 'rows', 'data'];
  for (const k of keys) {
    const list = body[k];
    if (!Array.isArray(list) || !list.length) continue;
    if (typeof list[0] !== 'object' || Array.isArray(list[0])) continue;
    const cols = [];
    list.forEach((o) => Object.keys(o || {}).forEach((kk) => { if (cols.indexOf(kk) < 0) cols.push(kk); }));
    if (!cols.length) continue;
    return [{
      columns: cols.map((name) => ({ name })),
      rows: list.map((o) => cols.map((c) => {
        const v = o ? o[c] : '';
        return v && typeof v === 'object' ? JSON.stringify(v) : (v == null ? '' : v);
      })),
    }];
  }
  // 2) markdown 文本表
  const md = parseMarkdownTable(body.raw || body.text || payload.raw || payload.text);
  if (md) return [md];
  // 3) 嵌套对象：拍平成一行
  const flat = {};
  flattenObject(body.tool ? body : body, '', flat, 0);
  const cols = Object.keys(flat);
  if (!cols.length) return [];
  if (cols.length === 1 && cols[0] === 'raw') return [];
  return [{ columns: cols.map((name) => ({ name })), rows: [cols.map((c) => flat[c])] }];
}

// 取数返回 → 表：优先原生的 columns/rows，其次按新结构拍平
function blocksOf(payload) {
  const blocks = blocksOfInner(payload);
  if (blocks.length) return blocks;
  return synthBlocks(payload);
}

// HTTP MCP 取数：换机器只要填了 Wind MCP 地址 + Key 就能直接用
async function askHttp(tool, params) {
  let inner;
  try {
    inner = await windmcp.callTool(tool, params);
  } catch (e) {
    throw fail('Wind 调用失败（' + tool + '）：' + ((e && e.message) || e), 'HTTP_FAILED', '检查 Wind MCP 地址 / API Key 与网络后重试');
  }
  if (inner && inner.raw && !inner.data) {
    throw fail('Wind 无数据：' + String(inner.raw).slice(0, 120), 'NO_RESULTS', '换更明确的标的名称或指标，再试一次');
  }
  if (inner && inner.error) {
    const e2 = inner.error;
    const code = String(e2.code || e2.CODE || 'TOOL_RUNTIME_ERROR');
    const action = String(e2.agent_action || e2.message || '');
    throw fail('Wind ' + code + '：' + JSON.stringify(e2).slice(0, 200), code, action);
  }
  const blocks = blocksOf(inner);
  if (!blocks.length) {
    throw fail('Wind 返回为空（' + tool + '）', 'EMPTY_RESULT', '接口没返回内容：缩小 indexes、换成领域 NL 工具；analytics 场景可去掉多余条件后重试一次');
  }
  return { blocks, requestId: '' };
}

async function ask(server, tool, params) {
  // 有 API Key 就走 HTTP MCP（跨机器零配置）；没配 Key 才回落到本地 CLI
  if (windKey()) return askHttp(tool, params);

  let stdout = '';
  let lastErr = null;
  const cwd = skillDir();
  if (!cwd) {
    throw fail(
      '找不到 Wind CLI（缺少 wind-mcp-skill/scripts/cli.mjs）',
      'NO_SKILL_DIR',
      '打包版请把 .agents/skills/wind-mcp-skill 放到工作台 exe 同目录，或在「数据源设置」里填写该目录'
    );
  }
  const bin = nodeBin();
  const key = windKey();
  const env = { ...process.env, ...(key ? { WIND_API_KEY: key } : {}) };
  // 串行 + 重试：并发起多个 Wind CLI 会踩 Windows 上 libuv 的断言崩溃，也会被服务端限流
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await execFileP(
        bin,
        ['scripts/cli.mjs', 'call', server, tool, JSON.stringify(params)],
        { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000, windowsHide: true }
      );
      stdout = r.stdout || '';
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      stdout = (e && e.stdout) || '';
      const envErr = envelopeOf(stdout);
      if (envErr && !RETRYABLE[String(envErr.error.code || '')]) break;
      // 连进程都没起来（找不到 node / 目录不可用），不重试，直接抛出可读原因
      if (!stdout && e && e.code === 'ENOENT') break;
      await new Promise((ok) => setTimeout(ok, 1200));
    }
  }
  if (!stdout) {
    const raw = (lastErr && (lastErr.message || lastErr)) || '没有输出';
    const noRunner = Boolean(lastErr && lastErr.code === 'ENOENT');
    throw fail(
      'Wind 调用失败（' + server + '/' + tool + '）：' + (noRunner ? '找不到 Node 运行器（' + bin + '）' : raw),
      noRunner ? 'NO_NODE_RUNNER' : 'NO_OUTPUT',
      noRunner
        ? '打包版请把 node.exe 放在工作台 exe 同目录，或用环境变量 BG_NODE_BIN 指定 node 路径'
        : '检查 Wind API Key 与网络是否连通，再重试'
    );
  }

  let outer;
  try {
    outer = JSON.parse(stdout);
  } catch (e) {
    throw fail('Wind 返回不是 JSON：' + String(stdout).slice(0, 160), 'NON_JSON_OUTPUT', '接口没有按约定返回，稍后重试或改用专项工具');
  }

  if (outer && outer.ok === false && outer.error) {
    const code = String(outer.error.code || 'UNKNOWN');
    const action = String(outer.error.agent_action || '');
    throw fail('Wind ' + code + '（' + server + '/' + tool + '）：' + (action || '没有给出 agent_action'), code, action);
  }

  const text = outer && outer.content && outer.content[0] && outer.content[0].text;
  if (!text || !String(text).trim()) {
    throw fail(
      'Wind 返回为空（' + server + '/' + tool + '）',
      'EMPTY_RESULT',
      '接口没返回内容：缩小 indexes、换成领域 NL 工具；analytics 场景可去掉多余条件后重试一次'
    );
  }

  let inner;
  try {
    inner = JSON.parse(text);
  } catch (e) {
    // 接口没命中时会直接回一段中文，比如「没找到数据」
    throw fail('Wind 无数据：' + String(text).slice(0, 120), 'NO_RESULTS', '换更明确的标的名称或指标，再试一次');
  }
  if (inner && inner.error) {
    const e2 = inner.error;
    const code = String(e2.code || e2.CODE || 'TOOL_RUNTIME_ERROR');
    const action = String(e2.agent_action || e2.message || '');
    throw fail('Wind ' + code + '：' + JSON.stringify(e2).slice(0, 200), code, action);
  }

  // 返回结构有两种：inner.data = {columns,rows}（单表），或 inner.data.data = [ {columns,rows}, ... ]（多表）
  const blocks = blocksOf(inner);

  return {
    blocks,
    requestId: (outer._meta && outer._meta.requestId) || ''
  };
}

/* ---------------------- 口径占位符 / 多步链 ---------------------- */

// 中间步骤结果缓存（默认 1 天），让日常刷新只重跑最后一步
const stepCache = new Map();

function pad2(n) { return (n < 10 ? '0' : '') + n; }

function ymd(d) { return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()); }
function ymdDash(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }

// 截至最新已披露报告期：4/30 一季报、8/31 半年报、10/31 三季报、次年 4/30 年报
function latestReportDate(now) {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const after = (mm, dd) => m > mm || (m === mm && d >= dd);
  if (after(10, 31)) return new Date(y, 8, 30);
  if (after(8, 31)) return new Date(y, 5, 30);
  if (after(4, 30)) return new Date(y, 2, 31);
  return new Date(y - 1, 8, 30);
}

function caliberValues(raw) {
  let cfg = raw;
  if (!cfg) { try { cfg = config.load().windCaliber; } catch (e) { cfg = null; } }
  const cal = config.normalizeCaliber(cfg);
  const now = new Date();
  let target = now;
  let endDate = now;
  let reportDate = latestReportDate(now);
  let year = now.getFullYear();
  let anchor = cal.anchor;

  if (cal.mode === 'latestQuarter') {
    target = reportDate;
  } else if (cal.mode === 'annual') {
    const [am, ad] = anchor.split('-').map(Number);
    const thisYear = new Date(now.getFullYear(), am - 1, ad);
    target = now.getTime() >= thisYear.getTime() ? thisYear : new Date(now.getFullYear() - 1, am - 1, ad);
    year = target.getFullYear();
    reportDate = target;
  } else if (cal.mode === 'fixed' && cal.date) {
    const parts = cal.date.split('-').map(Number);
    target = new Date(parts[0], parts[1] - 1, parts[2]);
    year = parts[0];
    reportDate = target;
  } else {
    target = now;
  }

  const modeLabel = {
    latest: '截至最新日期',
    latestQuarter: '截至最新季度',
    annual: '截至每年 ' + anchor,
    fixed: '截至指定日期',
  }[cal.mode] || '截至最新日期';

  return {
    mode: cal.mode,
    anchor,
    year,
    endDate: ymd(endDate),
    endDateDash: ymdDash(endDate),
    reportDate: ymd(reportDate),
    reportDateDash: ymdDash(reportDate),
    anchorDate: ymd(target),
    anchorDateDash: ymdDash(target),
    date: ymd(target),
    dateDash: ymdDash(target),
    yearStart: String(year) + '0101',
    yearStartDash: String(year) + '-01-01',
    label: modeLabel + '（' + ymdDash(target) + '）',
  };
}

const CAL_RE = /\{\{\s*caliber\.([A-Za-z]+)(\.dash)?\s*\}\}/g;

function fillCaliber(v, cal) {
  if (typeof v === 'string') {
    return v.replace(CAL_RE, (m, key, dash) => {
      const k = dash ? key + 'Dash' : key;
      return cal[k] != null ? String(cal[k]) : m;
    });
  }
  if (Array.isArray(v)) return v.map((x) => fillCaliber(x, cal));
  if (v && typeof v === 'object') {
    const out = {};
    Object.keys(v).forEach((k) => { out[k] = fillCaliber(v[k], cal); });
    return out;
  }
  return v;
}

// 裸 6 位代码补交易所后缀：6→SH，0/3→SZ，4/8→BJ
function ensureWindCode(v) {
  const s = String(v == null ? '' : v).trim();
  if (!/^\d{6}$/.test(s)) return s;
  const d = s[0];
  if (d === '6') return s + '.SH';
  if (d === '0' || d === '3') return s + '.SZ';
  if (d === '4' || d === '8') return s + '.BJ';
  return s;
}

const CODE_KEY_RE = /windcode|stockcode|^code$|^codes$/i;

function fillSteps(steps, carried, cal) {
  const out = [];
  steps.forEach((st) => {
    const v = fillCaliber(st.params || {}, cal);
    const walk = (node) => {
      if (Array.isArray(node)) return node.map(walk);
      if (node && typeof node === 'object') {
        const o = {};
        Object.keys(node).forEach((k) => {
          let val = node[k];
          if (typeof val === 'string') {
            val = val.replace(/\{\{\s*step(\d+)\s*\}\}/gi, (m, n) => {
              const idx = Number(n) - 1;
              return carried[idx] != null ? String(carried[idx]) : m;
            });
            if (CODE_KEY_RE.test(k) && /^\d{6}$/.test(String(val).trim())) val = ensureWindCode(val);
          } else {
            val = walk(val);
          }
          o[k] = val;
        });
        return o;
      }
      return node;
    };
    const next = Object.assign({}, st, { params: walk(v) });
    if (typeof st.code === 'string' && st.code) {
      next.code = fillCaliber(st.code, cal).replace(/\{\{\s*step(\d+)\s*\}\}/gi, (m, n) => {
        const idx = Number(n) - 1;
        return carried[idx] != null ? String(carried[idx]) : m;
      });
    }
    out.push(next);
  });
  return out;
}

// pick 归一：字符串当列名关键字，缺失当首行取数
function normPick(pick) {
  if (typeof pick === 'string' && pick.trim()) return { col: pick.trim(), row: 0, num: true };
  if (pick && typeof pick === 'object' && !Array.isArray(pick)) return pick;
  return { row: 0, num: true };
}

// 把 spec 归一成 steps[]（单步老规格自动兼容）
// 两种步骤：
//   kind:'wind'  调 Wind 接口取数（server/tool/params/pick）
//   kind:'calc'  AI 自己写的计算代码，对上一步的表做任意运算（不只汇总）
function normStep(st, i) {
  const kind = String((st && st.kind) || '').toLowerCase();
  if (kind === 'calc' || (!st.tool && (st.code || st.js))) {
    return {
      kind: 'calc',
      code: String(st.code || st.js || '').trim(),
      from: st.from == null ? null : st.from,
      server: '',
      tool: '',
      params: {},
      pick: {},
      as: String(st.as || ('calc' + (i + 1))),
      why: String(st.why || ''),
    };
  }
  return {
    kind: 'wind',
    server: String(st.server || '').trim(),
    tool: String(st.tool || '').trim(),
    params: (st.params && typeof st.params === 'object') ? st.params : {},
    pick: normPick(st.pick),
    as: String(st.as || ('step' + (i + 1))),
    why: String(st.why || ''),
  };
}

function stepsOf(spec) {
  const s = spec || {};
  if (Array.isArray(s.steps) && s.steps.length) {
    return s.steps.map((st, i) => normStep(st, i));
  }
  if (s.server || s.tool) {
    return [normStep({
      server: s.server,
      tool: s.tool,
      params: s.params,
      pick: s.pick,
    }, 0)];
  }
  return [];
}

function cacheTtl() {
  try {
    const t = Number(config.load().windCacheTtl);
    return Number.isFinite(t) ? t : 86400000;
  } catch (e) {
    return 86400000;
  }
}

/* ---------------------- 计算步骤：AI 自己写的代码 ---------------------- */

// 把 Wind 返回的 blocks 拍平成 [{cols, rows}]，交给计算代码
function calcTables(blocks) {
  const tabs = [];
  (blocks || []).forEach((b) => {
    if (!b) return;
    tabs.push({
      cols: (b.columns || []).map((c) => String((c && c.name) || '')),
      rows: (b.rows || []).map((r) => (Array.isArray(r) ? r.slice() : r)),
    });
  });
  return tabs;
}

// 计算步骤的上下文：AI 的代码里可以直接用这些名字
function calcCtx(tabs, prev) {
  const list = Array.isArray(tabs) ? tabs : [];
  const t0 = list[0] || { cols: [], rows: [] };
  const rows = t0.rows || [];
  const cols = t0.cols || [];

  const findCol = (kw, k) => {
    const t = list[k == null ? 0 : Number(k)] || { cols: [] };
    let re = null;
    try { re = new RegExp(String(kw)); } catch (e) { re = null; }
    if (!re) return -1;
    for (let i = 0; i < (t.cols || []).length; i++) {
      if (re.test(String(t.cols[i] || ''))) return i;
    }
    return -1;
  };
  const numbers = (arr) => (arr || []).map((v) => num(v)).filter((v) => v != null);

  return {
    tables: list,
    rows,
    cols,
    value: prev == null ? null : prev,
    num,
    str: (v) => (v == null ? '' : String(v).trim()),
    has: (v) => v != null && String(v).trim() !== '',
    uniq: (arr) => Array.from(new Set((arr || []).map((v) => (v == null ? '' : String(v).trim())))),
    sum: (arr) => numbers(arr).reduce((a, b) => a + b, 0),
    avg: (arr) => { const a = numbers(arr); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; },
    max: (arr) => { const a = numbers(arr); return a.length ? Math.max.apply(null, a) : null; },
    min: (arr) => { const a = numbers(arr); return a.length ? Math.min.apply(null, a) : null; },
    col: (kw, k) => findCol(kw, k),
    cell: (ri, ci) => (rows[ri] || [])[ci],
    get: (r, kw, k) => { const i = findCol(kw, k); return i < 0 ? null : (r || [])[i]; }
  };
}

// 在隔离上下文里跑 AI 写的代码（没有 require / process，2 秒超时）
function runCalc(code, ctx) {
  const src = String(code || '').trim();
  if (!src) throw fail('计算步骤没有代码', 'CALC_EMPTY', '让 AI 重新生成路径，或手工补一句计算代码');

  const box = vm.createContext({ __ctx: ctx });
  const evalIn = (script) => {
    box.__out = undefined;
    vm.runInContext(script, box, { timeout: 2000 });
    return box.__out;
  };

  let out;
  let exprVal;
  let exprOk = false;
  try { exprVal = evalIn('__out = (' + src + ');'); exprOk = true; } catch (e) { exprOk = false; }
  if (exprOk && typeof exprVal === 'function') {
    box.__fn = exprVal;
    out = evalIn('__out = __fn(__ctx.rows, __ctx.cols, __ctx.tables, __ctx.value);');
  } else if (exprOk) {
    out = exprVal;
  } else {
    const body = /\breturn\b/.test(src) ? src : ('return (' + src + ');');
    box.__src = '(function (ctx) { with (ctx) {\n' + body + '\n} })';
    out = evalIn('__fn2 = eval(__src); __out = __fn2(__ctx);');
  }

  if (out == null) return null;
  if (typeof out === 'number') return isFinite(out) ? Math.round(out * 1e6) / 1e6 : null;
  if (typeof out === 'string') return out.trim();
  if (typeof out === 'boolean') return out ? 1 : 0;
  if (Array.isArray(out)) return out.map((v) => String(v)).join('、');
  if (typeof out === 'object') {
    try { return JSON.stringify(out); } catch (e) { return String(out); }
  }
  return String(out);
}


async function askChain(spec, opts) {
  const o = opts || {};
  const steps = stepsOf(spec);
  if (!steps.length) throw fail('没有可执行的取数步骤', 'NO_STEPS', '先让 AI 生成取数路径');
  const MAX = 5;
  if (steps.length > MAX) {
    throw fail('取数路径超过 ' + MAX + ' 步（共 ' + steps.length + ' 步）', 'TOO_MANY_STEPS', '请把任务拆成两次绑定，或改用 analytics_data 兜底');
  }

  const cal = o.caliber || caliberValues(opts && opts.caliberCfg);
  const filled = fillSteps(steps, [], cal);
  const carried = [];
  const trace = [];
  const stepBlocks = [];
  const ttl = o.useCache === false ? 0 : cacheTtl();
  const now = Date.now();

  for (let i = 0; i < filled.length; i++) {
    const st = filled[i];
    // 后续步骤的占位符要用前一步的值，所以在执行前重新填一次
    const stepFilled = fillSteps([st], carried, cal)[0];
    const isLast = i === filled.length - 1;

    // 计算步骤：不调 Wind，直接拿前面步骤的真实返回表跑 AI 写的代码
    if (st.kind === 'calc') {
      let picked = [];
      if (st.from == null) {
        for (let k = stepBlocks.length - 1; k >= 0; k--) {
          if (stepBlocks[k] && stepBlocks[k].length) { picked = stepBlocks[k]; break; }
        }
      } else if (Array.isArray(st.from)) {
        st.from.forEach((n) => { const b = stepBlocks[Number(n) - 1]; if (b) picked = picked.concat(b); });
      } else {
        const b = stepBlocks[Number(st.from) - 1];
        if (b) picked = b;
      }
      if (!picked.length) {
        const e0 = fail('第 ' + (i + 1) + ' 步（计算）前面没有可用的返回表', 'CALC_NO_INPUT', '计算步骤必须放在至少一个 Wind 取数步骤之后');
        e0.step = i + 1;
        e0.stepCount = filled.length;
        throw e0;
      }
      const tabs = calcTables(picked);
      const ctx = calcCtx(tabs, carried.length ? carried[carried.length - 1] : null);
      let cv;
      try {
        cv = runCalc(st.code, ctx);
      } catch (e) {
        const msg = '第 ' + (i + 1) + '/' + filled.length + ' 步（计算）执行失败：' + (e && e.message ? e.message : e);
        const err = fail(msg, (e && e.code) || 'CALC_FAILED', (e && e.action) || '让 AI 换一句更稳的计算代码，或改回普通取值');
        err.step = i + 1;
        err.stepCount = filled.length;
        throw err;
      }
      carried.push(cv == null ? '' : String(cv).trim());
      stepBlocks.push([]);
      trace.push({
        index: i + 1,
        kind: 'calc',
        server: 'calc',
        tool: 'calc',
        params: {},
        pick: {},
        why: st.why || '',
        code: st.code,
        value: cv,
        col: '计算结果',
        row: 0,
        colHit: null,
        reduce: '',
        rowCount: tabs.length ? (tabs[0].rows || []).length : 0,
        tables: tabs.slice(0, 3).map((t) => ({ columns: t.cols, rows: t.rows.slice(0, 6) })),
        requestId: '',
        cached: false,
      });
      continue;
    }

    const ckey = i + '|' + st.server + '|' + st.tool + '|' + JSON.stringify(stepFilled.params);

    let r = (!isLast && ttl > 0) ? stepCache.get(ckey) : null;
    let fromCache = Boolean(r);
    if (r && now - r.at > ttl) { stepCache.delete(ckey); r = null; fromCache = false; }
    if (!r) {
      try {
        const raw = await ask(st.server, st.tool, stepFilled.params);
        r = { at: now, blocks: raw.blocks, requestId: raw.requestId };
      } catch (e) {
        const msg = '第 ' + (i + 1) + '/' + filled.length + ' 步（' + st.server + '/' + st.tool + '）失败：' + (e && e.message ? e.message : e);
        const err = fail(msg, (e && e.code) || 'STEP_FAILED', (e && e.action) || '按提示修复后重试；不要换工具绕过');
        err.step = i + 1;
        err.stepCount = filled.length;
        err.server = st.server;
        err.tool = st.tool;
        throw err;
      }
      if (!isLast && ttl > 0) {
        if (stepCache.size > 200) stepCache.clear();
        stepCache.set(ckey, r);
      }
    }

    const ex = extractValue(r.blocks, stepFilled.pick);
    const rawVal = ex.value;
    carried.push(rawVal == null ? '' : String(rawVal).trim());
    trace.push({
      index: i + 1,
      server: st.server,
      tool: st.tool,
      params: stepFilled.params,
      pick: stepFilled.pick,
      why: st.why || '',
      value: rawVal,
      col: ex.col,
      row: ex.row,
      colHit: ex.colHit,
      reduce: ex.reduce || '',
      detail: ex.detail || null,
      rowCount: (ex.rows || []).length,
      tables: (r.blocks || []).slice(0, 3).map((b) => ({
        columns: (b.columns || []).map((c) => String((c && c.name) || '')),
        rows: (b.rows || []).slice(0, 6),
      })),
      requestId: r.requestId,
      cached: fromCache,
    });
    stepBlocks.push(r.blocks || []);
  }

  const last = trace[trace.length - 1];
  const finalVal = last ? last.value : null;
  const display = (finalVal == null || finalVal === '') ? '' : formatValue(finalVal, spec || {});
  // 整表绑定需要完整数据：默认出口只给裁到 6 行的 tables，这里按需附带原始 blocks
  let fullBlocks;
  if (o.retain === 'blocks') {
    fullBlocks = [];
    for (let k = stepBlocks.length - 1; k >= 0; k--) {
      if (stepBlocks[k] && stepBlocks[k].length) { fullBlocks = stepBlocks[k]; break; }
    }
  }
  return {
    ok: display !== '',
    value: finalVal,
    text: display,
    kind: last && last.kind === 'calc' ? 'calc' : 'wind',
    col: last ? last.col : '',
    row: last ? last.row : 0,
    colHit: last ? last.colHit : null,
    reduce: last ? last.reduce : '',
    detail: last ? (last.detail || null) : null,
    rowCount: last ? last.rowCount : 0,
    tables: last ? last.tables : [],
    requestId: last ? last.requestId : '',
    steps: trace,
    stepCount: filled.length,
    caliber: cal,
    server: last ? last.server : '',
    tool: last ? last.tool : '',
    params: last ? last.params : {},
    pick: last ? last.pick : {},
    fullBlocks: o.retain === 'blocks' ? fullBlocks : undefined
  };
}

/* ---------------------------- 解析小工具 ---------------------------- */

function num(v) {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/[^\d.\-]/g, ''));
  return isFinite(n) ? n : null;
}

function colIndex(block, re) {
  const cols = (block && block.columns) || [];
  for (let i = 0; i < cols.length; i++) {
    if (re.test(String((cols[i] && cols[i].name) || ''))) return i;
  }
  return -1;
}

function pickNum(blocks, re) {
  for (const b of blocks) {
    const ci = colIndex(b, re);
    if (ci < 0) continue;
    const rows = b.rows || [];
    for (const row of rows) {
      const n = num(row[ci]);
      if (n != null) return n;
    }
  }
  return null;
}

function blockByTpl(floor, tpl) {
  return (floor.blocks || []).find((b) => b && b.tpl === tpl) || null;
}

function blocksByTpl(floor, tpl) {
  return (floor.blocks || []).filter((b) => b && b.tpl === tpl);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/* ---------------------------- 五组取数 ---------------------------- */

// G1 成分股市值：最大 / 最小 / 中位数（亿元）
async function fetchMarketCap() {
  const r = await ask('index_data', 'get_index_fundamentals', {
    question: '中证500成分股总市值最大值、最小值、中位数'
  });
  const max = pickNum(r.blocks, /最大/);
  const min = pickNum(r.blocks, /最小/);
  const median = pickNum(r.blocks, /中位/);
  if (max == null || min == null || median == null) throw new Error('G1 市值：没解析到最大值/最小值/中位数');
  return { max, min, median, requestId: r.requestId };
}

// G2 专精特新企业数量（口径：成分股口径，占比自己除 500）
async function fetchSrdi(constituents) {
  const r = await ask('stock_data', 'get_stock_fundamentals', {
    question: '中证500成分股中专精特新企业数量'
  });
  let count = null;
  for (const b of r.blocks) {
    const ci = colIndex(b, /数量/);
    if (ci < 0) continue;
    for (const row of (b.rows || [])) {
      const n = num(row[ci]);
      if (n != null && n > 0 && n <= constituents) { count = n; break; }
    }
    if (count != null) break;
  }
  if (count == null) throw new Error('G2 专精特新：没解析到数量');
  return {
    count,
    constituents,
    ratio: round1((count / constituents) * 100),
    requestId: r.requestId
  };
}

// G3 中信一级行业权重（%）
async function fetchWeights() {
  const r = await ask('index_data', 'get_index_fundamentals', {
    question: '中证500指数按中信一级行业分类的行业权重占比'
  });
  const weights = {};
  for (const b of r.blocks) {
    const rows = b.rows || [];
    if (rows.length < 10) continue;
    for (const row of rows) {
      const k = String(row[0] == null ? '' : row[0]).trim();
      if (!k || /代码/.test(k)) continue;
      let v = null;
      for (let i = 1; i < row.length; i++) {
        const n = num(row[i]);
        if (n != null) { v = n; break; }
      }
      if (v != null && !(k in weights)) weights[k] = v;
    }
    if (Object.keys(weights).length >= 10) break;
  }
  const industryCount = Object.keys(weights).length;
  if (industryCount < 10) throw new Error('G3 行业权重：只取到 ' + industryCount + ' 个行业');
  return { weights, industryCount, requestId: r.requestId };
}

// G4 中信一级行业指数区间涨跌幅（%），区间与母本一致：2021-09-01 至今
async function fetchReturns(asOfCn) {
  const r = await ask('index_data', 'get_index_fundamentals', {
    question: '中信一级行业指数2021年9月1日至' + asOfCn + '区间涨跌幅'
  });
  const returns = {};
  for (const b of r.blocks) {
    const vi = colIndex(b, /涨跌幅/);
    if (vi < 0) continue;
    const ni = colIndex(b, /简称/);
    for (const row of (b.rows || [])) {
      const raw = String(row[ni >= 0 ? ni : 0] == null ? '' : row[ni >= 0 ? ni : 0]).trim();
      // G4 的简称带「(中信)」后缀，去掉后才能和 G3 的行业名对齐
      const k = raw.replace(/[（(]\s*中信\s*[）)]\s*$/, '').trim();
      const v = num(row[vi]);
      if (k && v != null && !(k in returns)) returns[k] = v;
    }
    if (Object.keys(returns).length >= 10) break;
  }
  if (Object.keys(returns).length < 10) throw new Error('G4 区间涨跌幅：只取到 ' + Object.keys(returns).length + ' 个行业');
  return { returns, requestId: r.requestId };
}

// G5 归母净利润（亿元），按年逐次查；合并问会只回一个合计
async function fetchProfit(year) {
  const r = await ask('index_data', 'get_index_fundamentals', {
    question: '中证500指数' + year + '年归属于母公司股东的净利润'
  });
  const n = pickNum(r.blocks, /净利润/);
  if (n == null || Math.abs(n) < 10) throw new Error('G5 ' + year + ' 年归母净利润：没解析到数值');
  return { value: n, requestId: r.requestId };
}

/* ---------------------------- 取数总入口（带 10 分钟缓存） ---------------------------- */

async function getRef() {
  if (cache && Date.now() - cache.at < 10 * 60 * 1000) return cache.ref;

  const now = new Date();
  const p = (n) => (n < 10 ? '0' : '') + n;
  const asOf = now.getFullYear() + '-' + p(now.getMonth() + 1) + '-' + p(now.getDate());
  const asOfDot = asOf.replace(/-/g, '.');
  const asOfCn = now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日';
  const constituents = 500;

  // 串行取数（7 次），并发会踩 Windows/libuv 崩溃 + Wind 限流
  const g1 = await fetchMarketCap();
  const g2 = await fetchSrdi(constituents);
  const g3 = await fetchWeights();
  const g4 = await fetchReturns(asOfCn);
  const y23 = await fetchProfit(2023);
  const y24 = await fetchProfit(2024);
  const y25 = await fetchProfit(2025);

  const ref = {
    asOf,
    asOfDot,
    constituents,
    g1,
    g2,
    g3,
    g4,
    g5: { 2023: y23.value, 2024: y24.value, 2025: y25.value },
    requestIds: {
      G1: g1.requestId, G2: g2.requestId, G3: g3.requestId, G4: g4.requestId,
      G5_2023: y23.requestId, G5_2024: y24.requestId, G5_2025: y25.requestId
    }
  };
  cache = { at: Date.now(), ref };
  return ref;
}

/* ---------------------------- 回写 ---------------------------- */

function planOf(floor) {
  if (floor.freq === 'high') {
    return { mode: 'ai', reason: '短期热点层：内容由 AI 解析素材生成，不取 Wind', groups: [] };
  }
  const def = FLOOR_MODE[floor.preset];
  if (def) return { mode: 'wind', reason: '', groups: def.groups.slice() };
  if (floor.freq === 'fixed' || floor.lock === 'fixed') {
    return { mode: 'static', reason: '固定层：没有可自动更新的 Wind 指标（原图 / 合规文案 / 券商一致预期），保持原样', groups: [] };
  }
  return { mode: 'none', reason: '该版式还没有配置 Wind 取数项', groups: [] };
}

function pushChange(list, block, label, before, after) {
  if (String(before) === String(after)) return false;
  list.push({ blockId: block.id, tpl: block.tpl, label, before: String(before), after: String(after) });
  return true;
}

function stampFloor(floor, ref, groups) {
  floor.wind = { at: ref.asOf, groups: groups.slice(), source: 'wind' };
}

function stampBlock(block, ref, groups) {
  block.wind = { at: ref.asOf, groups: groups.slice(), source: 'wind' };
}

function bumpSrc(block, ref, changes, label) {
  const t0 = String((block.content && block.content.text) || '');
  if (!t0) return false;
  let t = t0;
  t = t.replace(/数据截至\s*\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}/g, '数据截至' + ref.asOfDot);
  t = t.replace(/数据统计区间\s*(\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2})\s*[-~－至]\s*\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}/g,
    '数据统计区间$1-' + ref.asOfDot);
  if (t === t0) return false;
  changes.push({ blockId: block.id, tpl: block.tpl, label, before: t0, after: t });
  block.content.text = t;
  return true;
}

/* 楼层 3：核心三指标 —— 市值中位数 / 专精特新占比 / 行业覆盖数 */
function updCircle3(floor, ref, changes) {
  const groups = ['G1', 'G2', 'G3'];
  const median = String(Math.round(ref.g1.median));
  const max = String(Math.round(ref.g1.max));
  const min = String(Math.round(ref.g1.min));
  const ratio = String(ref.g2.ratio);
  const indN = String(ref.g3.industryCount);

  const kpi = blockByTpl(floor, 'kpi-circle-3');
  if (kpi && kpi.content && Array.isArray(kpi.content.items)) {
    kpi.content.items.forEach((it, i) => {
      const l = String(it.l || '');
      let nv = null;
      if (/市值|中位/.test(l)) nv = median;
      else if (/专精|特新/.test(l)) nv = ratio;
      else if (/行业/.test(l)) nv = indN;
      else if (i === 0) nv = median;
      else if (i === 1) nv = ratio;
      else if (i === 2) nv = indN;
      if (nv != null) pushChange(changes, kpi, '三圆卡 · ' + (it.l || '第 ' + (i + 1) + ' 项'), it.v, nv);
      if (nv != null) it.v = nv;
    });
    stampBlock(kpi, ref, groups);
  }

  const body = blockByTpl(floor, 'text-body');
  if (body && body.content) {
    const t0 = String(body.content.text || '');
    const re = /样本市值从[\d.]+亿到[\d.]+亿，中位数在[\d.]+亿/;
    const hit = t0.match(re);
    if (hit) {
      const nt = '样本市值从' + max + '亿到' + min + '亿，中位数在' + median + '亿';
      if (pushChange(changes, body, '正文 · 市值区间与中位数', hit[0], nt)) {
        body.content.text = t0.replace(re, nt);
      }
      stampBlock(body, ref, groups);
    }
  }

  blocksByTpl(floor, 'source-s').forEach((b) => {
    bumpSrc(b, ref, changes, '来源行 · 数据截至日期');
    stampBlock(b, ref, groups);
  });
}

/* 楼层 4：盈利轨迹 —— 2023/2024/2025 实际值（2026E/2027E 是一致预期，不动） */
function updGrowth(floor, ref, changes) {
  const groups = ['G5'];
  const chart = blockByTpl(floor, 'chart-bar');
  if (chart && chart.content) {
    const rows = chart.content.rows || [];
    const actual = ref.g5;
    const vals = {};
    rows.forEach((row) => {
      const m = String(row.name || '').match(/^(\d{4})/);
      if (!m) return;
      const year = Number(m[1]);
      const v = actual[year];
      if (v == null) return;
      const nv = Math.round(v);
      const before = (row.values && row.values[0] != null) ? row.values[0] : '';
      if (pushChange(changes, chart, '柱状图 · ' + year + ' 年归母净利润（亿元）', before, nv)) {
        if (!Array.isArray(row.values) || !row.values.length) row.values = [nv];
        else row.values[0] = nv;
      }
      vals[year] = nv;
    });
    // 同比小字跟着重算，保留原来的括号备注
    rows.forEach((row) => {
      const m = String(row.name || '').match(/^(\d{4})/);
      if (!m) return;
      const year = Number(m[1]);
      const prev = vals[year - 1];
      if (vals[year] == null || prev == null || !prev) return;
      const yoy = ((vals[year] / prev) - 1) * 100;
      const tail = /（[^）]*）\s*$/.exec(String(row.note || ''));
      const nt = (yoy >= 0 ? '+' : '') + yoy.toFixed(1) + '%' + (tail ? tail[0] : '');
      if (pushChange(changes, chart, '柱状图 · ' + year + ' 年同比', row.note || '', nt)) row.note = nt;
    });
    stampBlock(chart, ref, groups);
  }

  blocksByTpl(floor, 'source-s').forEach((b) => {
    const t0 = String((b.content && b.content.text) || '');
    const re = /分别为[\d.]+亿元、[\d.]+亿元、[\d.]+亿元/;
    const hit = t0.match(re);
    if (hit) {
      const nt = '分别为' + Math.round(ref.g5[2023]) + '亿元、' + Math.round(ref.g5[2024]) +
        '亿元、' + Math.round(ref.g5[2025]) + '亿元';
      if (pushChange(changes, b, '来源行 · 三年归母净利润', hit[0], nt)) {
        b.content.text = t0.replace(re, nt);
      }
    }
    bumpSrc(b, ref, changes, '来源行 · 数据截至日期');
    stampBlock(b, ref, groups);
  });
}

/* 楼层 5：结构 + 贡献 —— 环形图重算分组权重，TOP10 用「区间涨跌幅 × 权重」重排 */
function updDual(floor, ref, changes) {
  const groups = ['G3', 'G4'];
  const w = ref.g3.weights;

  const donut = blockByTpl(floor, 'chart-donut');
  if (donut && donut.content) {
    const sum = {};
    Object.keys(GROUPS).forEach((g) => {
      sum[g] = GROUPS[g].reduce((a, k) => a + (w[k] || 0), 0);
    });
    const rounded = {};
    Object.keys(sum).forEach((g) => { rounded[g] = Math.round(sum[g]); });
    const rest = 100 - Object.keys(rounded).reduce((a, g) => a + rounded[g], 0);

    (donut.content.rows || []).forEach((row) => {
      const name = String(row.name || '');
      let nv = null;
      if (/新质/.test(name)) nv = rounded['新质生产力'];
      else if (/顺周期/.test(name)) nv = rounded['顺周期'];
      else if (/其他/.test(name)) nv = rest;
      if (nv == null) return;
      if (pushChange(changes, donut, '环形图 · ' + name, row.value, nv)) row.value = nv;
    });
    stampBlock(donut, ref, groups);
  }

  const top = blockByTpl(floor, 'chart-bar');
  if (top && top.content) {
    const list = Object.keys(w).map((k) => {
      const r = ref.g4.returns[k];
      if (r == null) return null;
      return { name: k, value: round1(w[k] * r) };
    }).filter(Boolean).sort((a, b) => b.value - a.value).slice(0, 10);

    if (list.length) {
      const before = (top.content.rows || []).map((r) => r.name + (r.values && r.values[0] != null ? ' ' + r.values[0] : '')).join(' / ');
      const after = list.map((x) => x.name + ' ' + x.value).join(' / ');
      if (pushChange(changes, top, '柱状图 · 行业贡献 TOP10', before, after)) {
        top.content.rows = list.map((x) => ({ name: x.name, values: [x.value], note: '' }));
      }
      stampBlock(top, ref, groups);
    }
  }

  blocksByTpl(floor, 'source-s').forEach((b) => {
    bumpSrc(b, ref, changes, '来源行 · 数据截至日期');
    stampBlock(b, ref, groups);
  });
}

const UPDATERS = { circle3: updCircle3, growth: updGrowth, dual: updDual };

/* ---------------------------- 字段级绑定 ---------------------------- */

// 前端 tpl.js 的 getPath / setPath 在服务端没有，这里给一份等价实现
function getPath(obj, path) {
  if (!path) return obj;
  const parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.');
  let cur = obj;
  for (let i = 0; i < parts.length; i++) {
    if (cur == null) return undefined;
    cur = cur[parts[i]];
  }
  return cur;
}

function setPath(obj, path, val) {
  const parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] == null) cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = val;
  return obj;
}

/* 自由版式（图片复刻产物）的文字在 content.html 里，不是对象路径，
   所以单独用 @html:<data-k> 这套写法：按 data-k 找到元素，只换它的文字。
   只替换文本、绝不重建标签，避免把烘焙好的绝对定位样式弄丢。 */
function escapeHtmlText(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function replaceFreeHtmlText(html, key, text) {
  const src = String(html || '');
  const k = String(key || '');
  if (!src || !k) return null;
  const safe = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const open = new RegExp('<([a-zA-Z][\\w:-]*)([^>]*?\\sdata-k="' + safe + '"[^>]*?)>', 'i');
  const m = open.exec(src);
  if (!m) return null;
  if (/\/\s*>$/.test(m[0])) return null;
  const tag = m[1];
  const bodyStart = m.index + m[0].length;
  const scan = new RegExp('<\\/?' + tag + '\\b', 'gi');
  scan.lastIndex = bodyStart;
  let depth = 1;
  let mm;
  while ((mm = scan.exec(src))) {
    const closing = src.slice(mm.index, mm.index + 2) === '</';
    depth += closing ? -1 : 1;
    if (depth === 0) {
      const inner = src.slice(bodyStart, mm.index);
      const need = escapeHtmlText(text);
      /* 只替换「第一段真正的文字」，标签和嵌套结构原样保留：
         否则会把子元素一起删掉，或者把新文字插到最前面挤乱版式 */
      let i = 0;
      let buf = '';
      let done = false;
      while (i < inner.length) {
        if (inner[i] === '<') {
          const e = inner.indexOf('>', i);
          if (e < 0) { buf += inner.slice(i); break; }
          buf += inner.slice(i, e + 1);
          i = e + 1;
          continue;
        }
        const nxt = inner.indexOf('<', i);
        const seg = inner.slice(i, nxt < 0 ? inner.length : nxt);
        if (!done && seg.trim()) { buf += need; done = true; } else buf += seg;
        i = nxt < 0 ? inner.length : nxt;
      }
      return src.slice(0, bodyStart) + (done ? buf : need + inner) + src.slice(mm.index);
    }
  }
  return null;
}

/* ---------- 自由版式里的图表数值 ----------------------------------------
   图表数据挂在 data-chart-series 这个属性里（JSON），是 HTML 属性写法，
   引号被序列化成了 &quot;。读写都要先还原、再转义，否则会把属性写坏。
   改完还要给图表打一个 data-fr-dirty，前端渲染后据此把图重画一遍——
   推产品存的是烘焙好的 SVG，只改数据不重画，画面还停在旧数上。 */
function attrDecode(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function attrEncode(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function chartAttr(tag, name) {
  const re = new RegExp('\\s' + name + '=(?:"([^"]*)"|\'([^\']*)\')', 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return m[1] != null ? m[1] : m[2];
}

function setChartAttr(tag, name, value) {
  const val = String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const re = new RegExp('\\s' + name + '=(?:"[^"]*"|\'[^\']*\')', 'i');
  if (re.test(tag)) return tag.replace(re, ' ' + name + '="' + val + '"');
  return tag.replace(/\s*\/?>$/, (tail) => ' ' + name + '="' + val + '"' + tail);
}

/* 按稳定键找自由版式里的图表标签。
   优先 data-k，其次新版本补的 data-chart-key；旧资料两个都没有时，
   绑定面板用 __chart<序号> 临时定位，第一次写回时把 data-chart-key 补进 HTML，
   以后即使重新排序、重新保存也还能找到。 */
function findFreeChartTag(src, key) {
  const html = String(src || '');
  const k = String(key || '');
  if (!html || !k) return null;
  const safe = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const attr of ['data-k', 'data-chart-key']) {
    const re = new RegExp('<([a-zA-Z][\\w:-]*)([^>]*?\\s' + attr + '="' + safe + '"[^>]*?)>', 'i');
    const m = re.exec(html);
    if (m) return { index: m.index, tag: m[0], name: m[1], auto: '' };
  }
  const auto = /^__chart(\d+)$/.exec(k);
  if (!auto) return null;
  const want = Number(auto[1]) || 0;
  const re = /<([a-zA-Z][\w:-]*)([^>]*(?:\sdata-chart-type=|\sdata-chart-series=|\sdata-chart(?:=|\s|>)|\sdata-role=["']chart["'])[^>]*)>/gi;
  let m;
  let i = 0;
  while ((m = re.exec(html))) {
    if (i === want) return { index: m.index, tag: m[0], name: m[1], auto: k };
    i += 1;
  }
  return null;
}

function tagWithStableKey(tag, key) {
  if (!/^__chart\d+$/.test(String(key || ''))) return tag;
  if (/\sdata-chart-key=/i.test(tag)) return tag;
  return setChartAttr(tag, 'data-chart-key', key);
}

function readFreeChartData(src, key) {
  const hit = findFreeChartTag(src, key);
  if (!hit) return null;
  const tag = hit.tag;
  let cats = [];
  let series = [];
  try { cats = JSON.parse(attrDecode(chartAttr(tag, 'data-chart-cats') || '[]')); } catch (e) { cats = []; }
  try { series = JSON.parse(attrDecode(chartAttr(tag, 'data-chart-series') || '[]')); } catch (e) { series = []; }
  if (!Array.isArray(cats)) cats = [];
  if (!Array.isArray(series)) series = [];
  const unit = attrDecode(chartAttr(tag, 'data-chart-unit') || '');
  const pctAttr = String(attrDecode(chartAttr(tag, 'data-chart-pct') || '')).toLowerCase();
  return {
    tag: tag,
    type: String(attrDecode(chartAttr(tag, 'data-chart-type') || '')).toLowerCase(),
    cats: cats,
    series: series,
    unit: unit,
    rawPct: pctAttr === 'raw' || /%|百分/.test(unit)
  };
}

/* 整表写回：分类和所有系列一次换掉，保留图表类型、单位、配色和手调后的
   标题 / 图例 / 标签位置。只改 data-* 与标签文字，不碰烘焙好的版式结构。 */
function setFreeChartData(src, key, categories, series, opts) {
  const html = String(src || '');
  const hit = findFreeChartTag(html, key);
  if (!hit) return null;
  const o = opts || {};
  const cats = (Array.isArray(categories) ? categories : []).map((v) => String(v == null ? '' : v));
  const incoming = (Array.isArray(series) ? series : []).map((s, i) => {
    const one = s && typeof s === 'object' ? s : {};
    const vals = Array.isArray(one.values) ? one.values : [];
    return { name: String(one.name == null ? '系列' + (i + 1) : one.name), values: vals.slice(), color: String(one.color || '') };
  });
  if (!cats.length || !incoming.length) return null;
  const old = readFreeChartData(html, key);
  const oldCats = (old && old.cats) || [];
  const oldSeries = (old && old.series) || [];
  const oldByName = new Map();
  const oldByIndex = [];
  oldSeries.forEach((s, i) => {
    if (!s || typeof s !== 'object') return;
    const name = String(s.name == null ? '' : s.name);
    if (name) oldByName.set(name, s);
    oldByIndex[i] = s;
  });
  const oldPie = oldSeries[0] && typeof oldSeries[0] === 'object' ? oldSeries[0] : {};
  const oldColors = Array.isArray(oldPie.colors) ? oldPie.colors : [];
  const colorByName = new Map();
  oldCats.forEach((c, i) => {
    const color = oldColors[i] || '';
    if (c != null && String(c) && color) colorByName.set(String(c), color);
  });
  const chartType = String((old && old.type) || o.type
    || (o.shape === 'donut' ? 'doughnut' : (o.shape === 'line' ? 'line' : 'bar')));
  /* 饼 / 环形 / 玫瑰都是单系列 + 逐段配色；漏斗 / 树图 / 仪表盘同样是单系列 */
  const pie = /pie|doughnut|donut|ring|rose|玫瑰/.test(chartType);
  const nextSeries = incoming.map((s, i) => {
    const prev = oldByName.get(s.name) || oldByIndex[i] || {};
    const one = {
      name: s.name,
      values: s.values.map((v) => Number(v)),
      color: s.color || String(prev.color || '')
    };
    if (pie && i === 0) {
      const colors = cats.map((c) => colorByName.get(String(c)) || '');
      if (colors.some(Boolean)) one.colors = colors;
    } else if (Array.isArray(prev.colors) && prev.colors.length) {
      one.colors = prev.colors.slice();
    }
    return one;
  });
  let nextTag = hit.tag;
  if (!old || !old.type) nextTag = setChartAttr(nextTag, 'data-chart-type', chartType);
  nextTag = setChartAttr(nextTag, 'data-chart-cats', JSON.stringify(cats));
  nextTag = setChartAttr(nextTag, 'data-chart-series', JSON.stringify(nextSeries));
  if (o.unit != null) nextTag = setChartAttr(nextTag, 'data-chart-unit', String(o.unit));
  if (pie && (o.rawPct != null ? !!o.rawPct : (old ? old.rawPct : true))) {
    nextTag = setChartAttr(nextTag, 'data-chart-pct', 'raw');
  } else if (pie && o.rawPct === false) {
    nextTag = nextTag.replace(/\sdata-chart-pct=(?:"[^"]*"|'[^']*')/i, '');
  }
  nextTag = tagWithStableKey(nextTag, key);
  if (!/\sdata-fr-dirty=/i.test(nextTag)) nextTag = setChartAttr(nextTag, 'data-fr-dirty', '1');
  const next = html.slice(0, hit.index) + nextTag + html.slice(hit.index + hit.tag.length);
  return {
    html: next,
    type: chartType,
    cats: cats,
    series: nextSeries,
    changed: next !== html,
    unit: o.unit != null ? String(o.unit) : ((old && old.unit) || ''),
    rawPct: pie && (o.rawPct != null ? !!o.rawPct : (old ? old.rawPct : true))
  };
}

/* 把 @chart:<data-k>:<系列序号>:<分类序号> 这一格改成 val。
   返回 { html, changed, type, cats, series } ；找不到位子返回 null。 */
function setFreeChartValue(html, key, si, ci, val) {
  const src = String(html || '');
  const k = String(key || '');
  if (!src || !k) return null;
  const hit = findFreeChartTag(src, k);
  if (!hit) return null;
  const tag = hit.tag;
  const rawSeries = chartAttr(tag, 'data-chart-series');
  if (rawSeries == null) return null;
  let series = null;
  try { series = JSON.parse(attrDecode(rawSeries)); } catch (e) { return null; }
  if (!Array.isArray(series) || !series[si]) return null;
  const s = series[si];
  const isData = !Array.isArray(s.values) && Array.isArray(s.data);
  const vals = Array.isArray(s.values) ? s.values : (isData ? s.data : null);
  if (!vals) return null;
  if (ci < 0 || ci >= vals.length) return null;
  const before = vals[ci];
  let cats = null;
  try { cats = JSON.parse(attrDecode(chartAttr(tag, 'data-chart-cats') || '[]')); } catch (e2) { cats = null; }
  const type = String(attrDecode(chartAttr(tag, 'data-chart-type') || '')).toLowerCase();
  const unit = attrDecode(chartAttr(tag, 'data-chart-unit') || '');
  const pctAttr = String(attrDecode(chartAttr(tag, 'data-chart-pct') || '')).toLowerCase();
  const rawPct = pctAttr === 'raw' || /%|百分/.test(unit);
  if (String(before) === String(val)) {
    return { html: src, changed: false, type: type, cats: Array.isArray(cats) ? cats : [], series: series, unit: unit, rawPct: rawPct };
  }
  vals[ci] = val;
  if (isData) s.data = vals;
  let nextTag = tag.replace(/(\sdata-chart-series=)(?:"[^"]*"|'[^']*')/i,
    '$1"' + attrEncode(JSON.stringify(series)) + '"');
  nextTag = tagWithStableKey(nextTag, k);
  if (!/\sdata-fr-dirty=/i.test(nextTag)) nextTag = setChartAttr(nextTag, 'data-fr-dirty', '1');
  const next = src.slice(0, hit.index) + nextTag + src.slice(hit.index + tag.length);
  return { html: next, changed: true, type: type, cats: Array.isArray(cats) ? cats : [], series: series, unit: unit, rawPct: rawPct };
}

/* 旧版饼 / 环形图的标签是手写 DOM 图层，百分比要在这里跟着数据重算。
   现在标签交回 ECharts 排布（avoidLabelOverlap + labelLine），引擎自己按
   data-chart-series 重画标签，这里已经没有可改的节点 —— 保留函数是为了兼容
   还存着旧手写标签的资料：找不到对应节点时 replaceFreeHtmlText 返回 null，
   html 原样返回，不会破坏新结构。 */
function refreshPieLabels(html, key, type, cats, series, opts) {
  if (!html) return html;
  if (!/pie|doughnut|donut|ring|rose|饼|环|玫瑰/.test(String(type || ''))) return html;
  const s0 = (series && series[0]) || null;
  const vals = s0 && Array.isArray(s0.values) ? s0.values : null;
  if (!vals || !Array.isArray(cats) || !cats.length) return html;
  const o = opts || {};
  /* raw：Wind 给的就是占比。前十合计 70% 时标签仍写 9.31%，不重算成 13.x%；
     其它图（金额、数量）才按当前扇区总和换算。 */
  const raw = o.rawPct != null ? !!o.rawPct : /%|百分/.test(String(o.unit || ''));
  let total = 0;
  for (let i = 0; i < vals.length; i += 1) total += Math.abs(Number(vals[i]) || 0);
  if (!total && !raw) return html;
  let out = html;
  for (let i = 0; i < cats.length; i += 1) {
    const v = Number(vals[i]) || 0;
    /* raw：Wind 给的就是占比，固定两位小数（11 也写成 11.00），
       不按扇区总和再折算。 */
    const pct = raw ? v.toFixed(2) : Math.round((Math.abs(v) / total) * 10000) / 100;
    const text = String(cats[i] == null ? '' : cats[i]) + '\n' + pct + '%';
    const nt = replaceFreeHtmlText(out, String(key) + '-lb-' + i, text);
    if (nt != null) out = nt;
  }
  return out;
}

/* 绑定的值是行情接口给的，可能是数字，也可能带千分位 / 百分号；
   其它写法（"1.2万亿" 这种）宁可报错，也不要按字面截断成一个错误的数。 */
function toChartNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const raw = String(v == null ? '' : v).trim();
  if (!raw) return NaN;
  const s = raw.replace(/[,，\s]/g, '').replace(/%$/, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return NaN;
  return Number(s);
}

// Wind 返回 blocks: [{ columns:[{name}], rows:[[...]] }]
// pick = { col: '列名' | 列序号, row: 行号（默认 0）, num: true 取数字 / false 取原文,
//          reduce: 'count'|'countDistinct'|'sum'|'max'|'min'|'avg', where: {col, eq} }
// colHit 说明 pick.col 的正则是否真命中了一列（false = 没命中、回落到了别的列，需要复核）
// reduce 用于「整张表汇总成一个数」，如按行业去重计数 = 30
function extractValue(blocks, pick) {
  const p = pick || {};
  const list = Array.isArray(blocks) ? blocks : [];
  const rowWant = p.row == null ? 0 : Number(p.row) || 0;

  let ci = -1;
  let srcBlock = null;
  let colHit = null;
  if (p.col != null && p.col !== '') {
    if (typeof p.col === 'number') {
      srcBlock = list[0] || null;
      ci = p.col;
      colHit = true;
    } else {
      let re = null;
      try { re = new RegExp(String(p.col)); } catch (e) { re = null; }
      if (re) {
        for (const b of list) {
          const i = colIndex(b, re);
          if (i >= 0) { ci = i; srcBlock = b; break; }
        }
      }
      colHit = !!srcBlock;
    }
  }

  if (!srcBlock) {
    for (const b of list) {
      if (b && Array.isArray(b.rows) && b.rows.length) { srcBlock = b; break; }
    }
  }
  if (!srcBlock) return { value: null, cell: '', col: '', row: -1, cols: [], rows: [], colHit };

  const cols = (srcBlock.columns || []).map((c) => String((c && c.name) || ''));
  let rows = srcBlock.rows || [];

  // where：先按列过滤，再做汇总/取数
  const w = p.where;
  if (w && rows.length) {
    let wi = -1;
    if (typeof w.col === 'number') wi = w.col;
    else if (w.col != null) {
      try { wi = cols.findIndex((c) => new RegExp(String(w.col)).test(c)); } catch (e) { wi = -1; }
    }
    if (wi >= 0 && w.eq != null) {
      const ev = String(w.eq);
      rows = rows.filter((r) => r && String(r[wi] == null ? '' : r[wi]).trim() === ev);
    }
  }

  const reduce = String(p.reduce || '').trim();
  if (reduce) {
    const rci = ci < 0 ? 0 : ci;
    let val = null;
    let detail = null;
    if (reduce === 'count') {
      val = rows.length;
      detail = { kind: 'count', scanned: rows.length };
    } else if (reduce === 'countDistinct') {
      const seen = new Set();
      rows.forEach((r) => { if (r) { const v = String(r[rci] == null ? '' : r[rci]).trim(); if (v !== '') seen.add(v); } });
      val = seen.size;
      detail = { kind: 'countDistinct', scanned: rows.length, distinctCount: val, distinct: Array.from(seen) };
    } else if (reduce === 'sum' || reduce === 'max' || reduce === 'min' || reduce === 'avg') {
      const nums = [];
      rows.forEach((r) => { if (r) { const n = num(r[rci]); if (n != null) nums.push(n); } });
      if (nums.length) {
        if (reduce === 'sum') val = nums.reduce((a, b) => a + b, 0);
        else if (reduce === 'max') val = Math.max.apply(null, nums);
        else if (reduce === 'min') val = Math.min.apply(null, nums);
        else val = nums.reduce((a, b) => a + b, 0) / nums.length;
      }
      detail = { kind: reduce, scanned: rows.length, used: nums.length };
    }
    if (val == null) return { value: null, cell: '', col: cols[rci] || String(rci), row: -1, cols, rows, colHit, reduce, detail };
    const cell2 = String(Math.round(val * 1e6) / 1e6);
    const value2 = p.num === false ? cell2 : Number(cell2);
    return { value: value2, cell: cell2, col: cols[rci] || String(rci), row: 0, cols, rows, colHit, reduce, detail };
  }

  let ri = rowWant;
  if (ri < 0) ri = Math.max(0, rows.length + ri);
  const row = rows[ri] || rows[0] || [];
  if (ci < 0) {
    ci = row.findIndex((v) => v != null && String(v).trim() !== '');
    if (ci < 0) ci = 0;
  }
  const cell = row[ci] == null ? '' : String(row[ci]).trim();
  const numeric = num(cell);
  const value = p.num === false ? cell : (numeric == null ? cell : numeric);
  return { value, cell, col: cols[ci] || String(ci), row: ri, cols, rows, colHit };
}

// 按 spec 格式化：只换文本，不动组件样式
function formatValue(v, spec) {
  const s = spec || {};
  let out;
  if (typeof v === 'number') {
    let n = v;
    if (s.scale != null && isFinite(Number(s.scale))) n = n * Number(s.scale);
    if (s.fmt != null && isFinite(Number(s.fmt))) {
      out = n.toFixed(Math.max(0, Math.min(6, Number(s.fmt))));
    } else if (s.round != null && isFinite(Number(s.round))) {
      const p = Math.pow(10, Number(s.round));
      out = String(Math.round(n * p) / p);
    } else {
      out = String(Math.round(n * 1e6) / 1e6);
    }
  } else {
    out = String(v == null ? '' : v);
  }
  if (s.prefix) out = s.prefix + out;
  if (s.suffix) out = out + s.suffix;
  return out;
}

// 段内绑定：在一整段文字里定位「当初选中的那几个字」。
// 用「原文片段 + 第 nth 次出现」当锚点，找不到就返回 null（宁可报错也不乱改别处）。
function locateSpan(text, span) {
  const t = String(text == null ? '' : text);
  const anchor = String((span && span.text) || '');
  if (!anchor) return null;
  const all = [];
  let at = 0;
  let i = -1;
  while ((i = t.indexOf(anchor, at)) >= 0) {
    all.push(i);
    at = i + anchor.length;
  }
  if (!all.length) return null;
  const nth = span.nth == null ? 0 : Number(span.nth) || 0;
  if (all[nth] != null) return { pos: all[nth], nth };
  const hint = span.start == null ? -1 : Number(span.start);
  let best = 0;
  if (hint >= 0) {
    let bd = Math.abs(all[0] - hint);
    for (let k = 1; k < all.length; k++) {
      const d = Math.abs(all[k] - hint);
      if (d < bd) { bd = d; best = k; }
    }
  }
  return { pos: all[best], nth: best };
}

function runsTextOf(runs) {
  return (runs || []).map((r) => String((r && r.t) == null ? '' : r.t)).join('');
}

// 段内替换时把 colors.runs 一起平移，保证选中的那截字颜色不错位
function spliceRuns(runs, start, len, next) {
  if (!Array.isArray(runs) || !runs.length) return null;
  const end = start + len;
  const out = [];
  let pos = 0;
  let placed = false;
  for (const r of runs) {
    const t = String((r && r.t) == null ? '' : r.t);
    const a = pos;
    const b = pos + t.length;
    pos = b;
    const c = (r && r.c) || '';
    if (b <= start || a >= end) { out.push({ t, c }); continue; }
    const head = t.slice(0, Math.max(0, start - a));
    const tail = t.slice(Math.min(t.length, end - a));
    if (head) out.push({ t: head, c });
    if (!placed) { out.push({ t: next, c }); placed = true; }
    if (tail) out.push({ t: tail, c });
  }
  if (!placed) return null;
  const merged = [];
  out.forEach((s) => {
    if (!s.t) return;
    const p = merged[merged.length - 1];
    if (p && p.c === s.c) p.t += s.t;
    else merged.push({ t: s.t, c: s.c });
  });
  return merged;
}

// 函数绑定不覆盖已有的 Wind 标记：同一组件两边都绑时以 Wind 为准
function stampFnBlock(block, at, label) {
  if (!block) return;
  if (block.wind && block.wind.source === 'wind') return;
  block.wind = { at, groups: label ? [String(label)] : [], source: 'fn' };
}

// 执行文档里所有字段级绑定（同一 server/tool/params 只抓一次）
async function runBinds(doc, opts) {
  const only = opts && opts.blockIds ? new Set(opts.blockIds) : null;
  const jobs = [];
  (doc.floors || []).forEach((f) => {
    (f.blocks || []).forEach((b) => {
      if (!b || !b.bind) return;
      if (only && !only.has(b.id)) return;
      Object.keys(b.bind).forEach((path) => {
        const spec = b.bind[path];
        const hasSteps = spec && Array.isArray(spec.steps) && spec.steps.length;
        if (!spec || typeof spec === 'string' || (!spec.tool && !hasSteps && !spec.fn)) return;
        // 段内绑定：key 是合成的 @span:xxx，真正要写的仍然是 spec.span.path
        if (spec.span && spec.span.path) {
          jobs.push({ fid: f.id, floor: f, block: b, path: spec.span.path, key: path, spec, span: spec.span });
          return;
        }
        if (String(path).charAt(0) === '@' && String(path).indexOf('@html:') !== 0 &&
          String(path).indexOf('@chart:') !== 0) return;
        jobs.push({ fid: f.id, floor: f, block: b, path, key: path, spec });
      });
    });
  });
  if (!jobs.length) return { total: 0, ok: 0, failed: 0, changed: 0, changes: [], results: [] };

  const memo = new Map();
  const results = [];
  const changes = [];
  for (const j of jobs) {
    // kind:'fn' —— 本地函数（算日期这类确定性内容），不查行情
    const isFn = !!(j.spec && j.spec.fn);
    const steps = isFn ? [] : stepsOf(j.spec);
    const key = isFn
      ? 'fn|' + String(j.spec.fn) + '|' + JSON.stringify(j.spec.args || {})
      : steps.map((st) => (st.kind === 'calc'
        ? 'calc|' + String(st.from) + '|' + String(st.code)
        : st.server + '|' + st.tool + '|' + JSON.stringify(st.params))).join('>>')
        + '|' + JSON.stringify(j.spec.caliber || {});
    let got = memo.get(key);
    if (!got) {
      if (isFn) {
        const r = fnlib.run(j.spec.fn, j.spec.args || {});
        // 函数给的是字符串，只吃前缀/后缀，不走数值缩放
        const text = r.ok ? formatValue(r.text, j.spec) : '';
        got = {
          ok: r.ok,
          value: r.text,
          text,
          label: r.label,
          steps: [],
          caliber: null,
          error: r.ok ? '' : (r.error || '函数没取到值')
        };
      } else {
        try {
          const r = await askChain(j.spec, { caliberCfg: j.spec.caliber });
          got = {
            ok: r.ok,
            value: r.value,
            text: r.text,
            col: r.col,
            row: r.row,
            rowCount: r.rowCount,
            steps: r.steps,
            caliber: r.caliber,
            requestId: r.requestId,
            error: r.ok ? '' : 'Wind 没返回可用值'
          };
        } catch (e) {
          got = { ok: false, error: String((e && e.message) || e) };
        }
      }
      memo.set(key, got);
    }
    if (!got.ok) {
      results.push({ blockId: j.block.id, fid: j.fid, path: j.path, ok: false, error: got.error });
      continue;
    }
    const ex = { value: got.value };
    if (ex.value == null || ex.value === '') {
      results.push({ blockId: j.block.id, fid: j.fid, path: j.path, ok: false, error: got.error || '没取到可用值' });
      continue;
    }
    const next = got.text;
    if (!j.block.content) j.block.content = {};
    /* 自由版式：文字在 html 字符串里，走 @html:<data-k> 单独处理 */
    if (String(j.path).indexOf('@html:') === 0) {
      const htmlKey = String(j.path).slice('@html:'.length);
      const cur = String(j.block.content.html || '');
      const nt = replaceFreeHtmlText(cur, htmlKey, next);
      if (nt == null) {
        results.push({ blockId: j.block.id, fid: j.fid, path: j.path, key: j.key, ok: false,
          error: '版式里找不到这个文字位了（可能已在编辑器里删掉）' });
        continue;
      }
      const changed = nt !== cur;
      if (changed) {
        j.block.content.html = nt;
        changes.push({ blockId: j.block.id, fid: j.fid, tpl: j.block.tpl, path: j.path,
          label: '版式文字 · ' + htmlKey, before: '原文字', after: next });
      }
      j.spec.at = new Date().toISOString().slice(0, 10);
      if (isFn) stampFnBlock(j.block, j.spec.at, got.label || j.spec.fn);
      results.push({ blockId: j.block.id, fid: j.fid, path: j.path, key: j.key, ok: true,
        value: ex.value, text: next, changed, steps: got.steps, caliber: got.caliber });
      continue;
    }
    /* 自由版式的图表数值：改 data-chart-series 里的一格，重算百分比标签，并标脏等前端重画 */
    if (String(j.path).indexOf('@chart:') === 0) {
      const bits = String(j.path).slice('@chart:'.length).split(':');
      const cKey = bits[0] || '';
      const si = Number(bits[1]) || 0;
      const ci = Number(bits[2]) || 0;
      const num = toChartNumber(ex.value);
      if (!isFinite(num)) {
        results.push({ blockId: j.block.id, fid: j.fid, path: j.path, key: j.key, ok: false,
          error: '取回来的不是数值（' + String(ex.value).slice(0, 20) + '），换个指标再绑' });
        continue;
      }
      const cCur = String(j.block.content.html || '');
      let hitC = setFreeChartValue(cCur, cKey, si, ci, num);
      if (!hitC) {
        results.push({ blockId: j.block.id, fid: j.fid, path: j.path, key: j.key, ok: false,
          error: '版式里找不到这个图表位了（可能已在编辑器里删掉）' });
        continue;
      }
      let ntC = hitC.html;
      if (hitC.changed) ntC = refreshPieLabels(ntC, cKey, hitC.type, hitC.cats, hitC.series,
        { unit: hitC.unit, rawPct: hitC.rawPct });
      const changedC = ntC !== cCur;
      if (changedC) {
        j.block.content.html = ntC;
        changes.push({ blockId: j.block.id, fid: j.fid, tpl: j.block.tpl, path: j.path,
          label: '图表数值 · ' + (hitC.cats && hitC.cats[ci] != null ? String(hitC.cats[ci]) : (cKey + ' 第' + (ci + 1) + ' 项')),
          before: '原数值', after: String(num) });
      }
      j.spec.at = new Date().toISOString().slice(0, 10);
      if (isFn) stampFnBlock(j.block, j.spec.at, got.label || j.spec.fn);
      results.push({ blockId: j.block.id, fid: j.fid, path: j.path, key: j.key, ok: true,
        value: num, text: String(num), changed: changedC, steps: got.steps, caliber: got.caliber });
      continue;
    }
    if (j.span) {
      const cur = String(getPath(j.block.content, j.path) == null ? '' : getPath(j.block.content, j.path));
      const hit = locateSpan(cur, j.span);
      if (!hit) {
        results.push({ blockId: j.block.id, fid: j.fid, path: j.path, key: j.key, ok: false,
          error: '原文里已经找不到「' + String(j.span.text || '') + '」了，重新选一次字再绑' });
        continue;
      }
      const anchor = String(j.span.text || '');
      const nt = cur.slice(0, hit.pos) + next + cur.slice(hit.pos + anchor.length);
      const changed = nt !== cur;
      if (changed) {
        setPath(j.block.content, j.path, nt);
        changes.push({ blockId: j.block.id, fid: j.fid, tpl: j.block.tpl, path: j.path,
          label: '段内绑定 · 「' + anchor + '」→「' + next + '」', before: cur, after: nt });
      }
      if (j.block.style && j.block.style.runs && j.block.style.runs[j.path]) {
        const rs = j.block.style.runs[j.path];
        if (runsTextOf(rs) === cur) {
          const nr = spliceRuns(rs, hit.pos, anchor.length, next);
          if (nr && nr.length) j.block.style.runs[j.path] = nr;
          else delete j.block.style.runs[j.path];
        } else {
          delete j.block.style.runs[j.path];
        }
      }
      j.span.text = next;
      j.span.start = hit.pos;
      j.span.len = next.length;
      j.span.nth = hit.nth;
      j.spec.at = new Date().toISOString().slice(0, 10);
      if (isFn) stampFnBlock(j.block, j.spec.at, got.label || j.spec.fn);
      results.push({ blockId: j.block.id, fid: j.fid, path: j.path, key: j.key, ok: true,
        value: ex.value, text: next, changed, steps: got.steps, caliber: got.caliber });
      continue;
    }
    const prev = getPath(j.block.content, j.path);
    const before = String(prev == null ? '' : prev);
    if (before !== next) {
      setPath(j.block.content, j.path, next);
      changes.push({ blockId: j.block.id, fid: j.fid, tpl: j.block.tpl, path: j.path,
        label: '字段绑定 · ' + j.path, before, after: next });
    }
    // 只记最近一次成功抓取日期，不改任何视觉样式
    j.spec.at = new Date().toISOString().slice(0, 10);
    if (isFn) stampFnBlock(j.block, j.spec.at, got.label || j.spec.fn);
    results.push({ blockId: j.block.id, fid: j.fid, path: j.path, ok: true,
      value: ex.value, text: next, changed: before !== next, steps: got.steps, caliber: got.caliber });
  }
  return {
    total: results.length,
    ok: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    changed: changes.length,
    changes,
    results
  };
}

/* ---------------------------- 整表绑定（bind['@rows']） ---------------------------- */
//
// 单值绑定一次只回写一个格子；图表要的是「一次抓整张表 → 本地确定性变换 → 整块写回」。
// 表级 spec 只序列化取数计划，重放时不依赖 AI，顺序稳定可复现：
//   { server, tool, params, caliber, table:{index}, columns:{name, value}, transform:[...], apply:{shape,unit} }

// 表头匹配：支持「列名正则，用 | 写多个候选」，先全等再正则
function headerIndex(cols, pat) {
  const p = String(pat == null ? '' : pat).trim();
  if (!p || p === '*') return -1;
  const list = p.split('|').map((s) => s.trim()).filter(Boolean);
  for (const s of list) {
    for (let i = 0; i < cols.length; i++) if (String(cols[i] || '').trim() === s) return i;
  }
  for (const s of list) {
    let re = null;
    try { re = new RegExp(s, 'i'); } catch (e) { re = null; }
    for (let i = 0; i < cols.length; i++) {
      const h = String(cols[i] || '');
      if (re ? re.test(h) : h.indexOf(s) >= 0) return i;
    }
  }
  return -1;
}

function tableCols(block) {
  return ((block && block.columns) || []).map((c) => String((c && c.name) || ''));
}
function tableRows(block) {
  return ((block && block.rows) || []).map((r) => (Array.isArray(r) ? r.slice() : []));
}

// 从 Wind blocks 里选一张表：默认选列数最多的那张（行业大类表通常列更全）
function pickTableBlock(blocks, cfg) {
  const list = (blocks || []).filter((b) => b && Array.isArray(b.rows) && b.rows.length);
  if (!list.length) return null;
  const idx = cfg && cfg.index != null ? Number(cfg.index) : null;
  if (idx != null && list[idx]) return list[idx];
  let best = list[0];
  for (const b of list) if (tableCols(b).length > tableCols(best).length) best = b;
  return best;
}

function extractTable(blocks, cfg) {
  const b = pickTableBlock(blocks, cfg);
  if (!b) return { ok: false, cols: [], rows: [], total: 0, error: 'Wind 没有返回可用的表格数据' };
  return { ok: true, cols: tableCols(b), rows: tableRows(b), total: (b.rows || []).length };
}

// 列角色映射：name 一列，value 可一列或多列（多列 = 多系列）
function resolveRoles(cols, rows, cfg) {
  const c = cfg || {};
  const nameIdx = headerIndex(cols, c.name != null && c.name !== ''
    ? c.name : '名称|行业|板块|分类|指标|日期|name');
  const pats = Array.isArray(c.value) ? c.value : (c.value != null && c.value !== '' ? [c.value] : []);
  const valueIdx = [];
  for (const p of pats) {
    const i = headerIndex(cols, p);
    if (i >= 0 && i !== nameIdx && valueIdx.indexOf(i) < 0) valueIdx.push(i);
  }
  if (!valueIdx.length) {
    const rs = rows || [];
    for (let i = 0; i < cols.length; i++) {
      if (i === nameIdx) continue;
      let hit = 0;
      for (const r of rs) if (num(r[i]) != null) hit++;
      if (rs.length) { if (hit / rs.length >= 0.5) valueIdx.push(i); }
      else if (/占比|比例|权重|数量|金额|收益|涨跌|数|率|值|%/.test(String(cols[i] || ''))) valueIdx.push(i);
    }
  }
  if (!valueIdx.length) {
    for (let i = 0; i < cols.length; i++) if (i !== nameIdx) { valueIdx.push(i); break; }
  }
  return { name: nameIdx, value: valueIdx, seriesNames: valueIdx.map((i) => cols[i]) };
}

function toRecords(table, roles) {
  const nameIdx = roles.name;
  const vIdx = roles.value || [];
  return (table.rows || []).map((r) => ({
    name: nameIdx >= 0 ? String(r[nameIdx] == null ? '' : r[nameIdx]).trim() : String(r[0] == null ? '' : r[0]).trim(),
    values: vIdx.map((ci) => num(r[ci])),
    raw: r.slice()
  }));
}

// 变换里的列引用：name / value / value2 / 数字下标 / 系列名正则
function seriesGetter(ref, seriesNames) {
  const r = String(ref == null ? '' : ref).trim();
  if (r === '' || r === 'value' || r === 'v' || r === '值') return (rec) => rec.values[0];
  if (r === 'name' || r === 'label' || r === '名称') return (rec) => rec.name;
  const mv = /^(?:value|v)(\d+)$/i.exec(r);
  if (mv) { const i = Math.max(0, Number(mv[1]) - 1); return (rec) => rec.values[i]; }
  if (/^\d+$/.test(r)) { const i = Number(r); return (rec) => rec.values[i]; }
  let idx = -1;
  try { const re = new RegExp(r, 'i'); idx = (seriesNames || []).findIndex((s) => re.test(String(s || ''))); } catch (e) { idx = -1; }
  if (idx < 0) idx = 0;
  return (rec) => rec.values[idx];
}

function valueIndexes(ref, seriesNames) {
  const r = String(ref == null ? '' : ref).trim();
  const all = (seriesNames || []).map((_, i) => i);
  if (r === '' || r === '*' || r === 'all') return all.length ? all : [0];
  if (r === 'value' || r === 'v') return [0];
  const mv = /^(?:value|v)(\d+)$/i.exec(r);
  if (mv) return [Math.max(0, Number(mv[1]) - 1)];
  if (/^\d+$/.test(r)) return [Number(r)];
  try {
    const re = new RegExp(r, 'i');
    const i = (seriesNames || []).findIndex((s) => re.test(String(s || '')));
    if (i >= 0) return [i];
  } catch (e) { /* 无效正则按默认列处理 */ }
  return [0];
}

// 确定性变换白名单：dropRows / keepRows / sort / limit / percent / round / rename / derive / code
function applyTableOps(table, ops, roles) {
  const r0 = roles || { name: 0, value: [1], seriesNames: [] };
  const seriesNames = (r0.seriesNames || []).slice();
  let recs = toRecords(table, r0);
  const warnings = [];
  const list = Array.isArray(ops) ? ops : [];
  const clampN = (v, lo, hi, dft) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dft;
  };

  list.forEach((op, oi) => {
    const kind = String((op && op.op) || '').trim();
    if (!kind) return;

    if (kind === 'dropRows' || kind === 'keepRows') {
      const pat = String(op.match != null ? op.match : (op.pattern != null ? op.pattern : ''));
      let re = null;
      try { re = pat ? new RegExp(pat, 'i') : null; } catch (e) { re = null; }
      if (!re) { warnings.push('第 ' + (oi + 1) + ' 个变换 ' + kind + ' 缺少有效的 match'); return; }
      const get = seriesGetter(op.col || 'name', seriesNames);
      const keep = kind === 'keepRows';
      recs = recs.filter((rec) => {
        const v = get(rec);
        const hit = re.test(String(v == null ? '' : v));
        return keep ? hit : !hit;
      });
      return;
    }

    if (kind === 'sort') {
      const get = seriesGetter(op.by || 'value', seriesNames);
      const asc = String(op.order || 'desc').toLowerCase() === 'asc';
      recs = recs.slice().sort((a, b) => {
        const va = get(a);
        const vb = get(b);
        const na = num(va);
        const nb = num(vb);
        const d = (na != null && nb != null)
          ? na - nb
          : String(va == null ? '' : va).localeCompare(String(vb == null ? '' : vb), 'zh');
        return asc ? d : -d;
      });
      return;
    }

    if (kind === 'limit') {
      const n = clampN(op.n, 0, 200, 10);
      const from = op.from != null ? clampN(op.from, 0, 500, 0) : 0;
      recs = op.from != null ? recs.slice(from, from + n) : recs.slice(0, n);
      return;
    }

    if (kind === 'percent') {
      const idxs = valueIndexes(op.col, seriesNames);
      const p = Math.pow(10, clampN(op.round, 0, 6, 2));
      const sums = idxs.map((ci) => (op.total != null
        ? Number(op.total)
        : recs.reduce((s, x) => s + (x.values[ci] == null ? 0 : x.values[ci]), 0)));
      recs = recs.map((rec) => {
        const v = rec.values.slice();
        idxs.forEach((ci, k) => {
          if (sums[k]) v[ci] = Math.round((v[ci] || 0) / sums[k] * 100 * p) / p;
        });
        return { name: rec.name, values: v, raw: rec.raw };
      });
      return;
    }

    if (kind === 'round') {
      const idxs = valueIndexes(op.col, seriesNames);
      const p = Math.pow(10, clampN(op.to, 0, 6, 2));
      recs = recs.map((rec) => {
        const v = rec.values.slice();
        idxs.forEach((ci) => { if (v[ci] != null) v[ci] = Math.round(v[ci] * p) / p; });
        return { name: rec.name, values: v, raw: rec.raw };
      });
      return;
    }

    if (kind === 'rename') {
      const idxs = valueIndexes(op.col, seriesNames);
      const to = String(op.to != null ? op.to : (op.name != null ? op.name : '')).trim();
      if (to) idxs.forEach((ci) => { if (ci < seriesNames.length) seriesNames[ci] = to; });
      return;
    }

    if (kind === 'derive') {
      const to = String(op.name || op.as || '衍生').trim();
      const code = String(op.expr || op.code || '').trim();
      if (!code) { warnings.push('第 ' + (oi + 1) + ' 个变换 derive 缺少 expr'); return; }
      const box = vm.createContext({ value: null, values: [], name: '', i: 0 });
      recs = recs.map((rec, ri) => {
        let val = null;
        try {
          box.value = rec.values[0];
          box.values = rec.values.slice();
          box.name = rec.name;
          box.i = ri;
          box.__out = undefined;
          vm.runInContext('__out = (' + code + ');', box, { timeout: 1000 });
          const n = Number(box.__out);
          val = Number.isFinite(n) ? n : null;
        } catch (e) { val = null; }
        return { name: rec.name, values: rec.values.concat([val]), raw: rec.raw };
      });
      seriesNames.push(to);
      return;
    }

    if (kind === 'code') {
      const code = String(op.code || op.expr || '').trim();
      if (!code) { warnings.push('第 ' + (oi + 1) + ' 个变换 code 为空'); return; }
      const tabs = [{ cols: ['name'].concat(seriesNames), rows: recs.map((r) => [r.name].concat(r.values)) }];
      const ctx = calcCtx(tabs, null);
      const box = vm.createContext({ __ctx: ctx });
      let out;
      try {
        box.__out = undefined;
        if (/\breturn\b/.test(code)) {
          const fn = vm.runInContext('(function(ctx){ with(ctx){\n' + code + '\n} })', box, { timeout: 2000 });
          out = fn(ctx);
        } else {
          vm.runInContext('__out = (' + code + ');', box, { timeout: 2000 });
          out = box.__out;
        }
      } catch (e) {
        warnings.push('第 ' + (oi + 1) + ' 个变换 code 执行失败：' + (e && e.message ? e.message : e));
        return;
      }
      if (Array.isArray(out) && out.length) {
        if (typeof out[0] === 'object' && !Array.isArray(out[0]) && out[0].name != null) {
          recs = out.map((r) => ({
            name: String(r.name),
            values: (Array.isArray(r.values) ? r.values.map((v) => num(v)) : [num(r.value)]),
            raw: []
          }));
        } else if (Array.isArray(out[0])) {
          recs = out.map((r) => ({
            name: String(r[0] == null ? '' : r[0]),
            values: r.slice(1).map((v) => num(v)),
            raw: []
          }));
        }
      }
      return;
    }

    warnings.push('未知变换 ' + kind + '（已忽略）');
  });

  return { rows: recs, seriesNames, warnings };
}

// 按目标组件形状适配：
//   bar/line -> rows:[{name,values[]}] + series
//   donut    -> rows:[{name,value}]
//   radar    -> dims + rows:[{name,value:'80/80/80'}]
//   ps-tb    -> rows:[{k,vals[]}] + head
//   studio   -> spec:{type,columns,rows,series}
function detectShape(block) {
  const t = String((block && (block.tpl || block.type)) || '');
  if (/chart-donut|donut|pie/i.test(t)) return 'donut';
  if (/chart-radar|radar/i.test(t)) return 'radar';
  if (/chart-line|line/i.test(t)) return 'line';
  if (/chart-studio/i.test(t)) return 'studio';
  if (/ps-tb|table/i.test(t)) return 'ps-tb';
  return 'bar';
}

function shapeRows(res, apply, block) {
  const a = apply || {};
  const shape = String(a.shape || '').toLowerCase() || detectShape(block);
  const recs = (res && res.rows) || [];
  let series = (a.seriesNames && a.seriesNames.length)
    ? a.seriesNames.slice()
    : ((res && res.seriesNames) || []).slice();
  if (!series.length) series = ['数值'];
  const n = Math.max(1, series.length);
  const clean = recs.map((r) => ({
    name: String(r.name == null ? '' : r.name),
    values: (r.values || []).map((v) => (v == null ? '' : v))
  }));

  if (shape === 'donut' || shape === 'pie' || shape === 'value') {
    const rows = clean.map((r) => ({ name: r.name, value: r.values[0] }));
    /* 前十行业合计通常不到 100%。勾了「补其他」才补差额；
       默认保留 Wind 原始占比，标签不归一，饼的几何仍按现有项铺满一圈。 */
    if (a.pieOther && /%|百分/.test(String(a.unit || ''))) {
      let sum = 0;
      let seenOther = false;
      rows.forEach((r) => {
        const v = num(r.value);
        if (v != null) sum += Math.abs(v);
        if (/^其他|其它/.test(String(r.name || ''))) seenOther = true;
      });
      sum = Math.round(sum * 100) / 100;
      if (!seenOther && sum > 0 && sum < 99.99) {
        rows.push({ name: '其他', value: Math.round((100 - sum) * 100) / 100 });
      }
    }
    return { shape: 'donut', series: [], patch: { rows } };
  }
  if (shape === 'radar') {
    // 雷达图：一个分类＝一个轴，一个数值列＝一条序列；表里多行就是多个轴，不能反着放
    const dims = clean.map((r) => r.name).join('/');
    const rows = series.map((s, i) => ({
      name: String(s),
      value: clean.map((r) => String(r.values[i] == null ? '' : r.values[i])).join('/')
    }));
    return { shape: 'radar', series, patch: { dims, rows } };
  }
  if (shape === 'ps-tb' || shape === 'table') {
    return {
      shape: 'ps-tb',
      series,
      patch: { head: ['指标'].concat(series).join('|'), rows: clean.map((r) => ({ k: r.name, vals: r.values })) }
    };
  }
  if (shape === 'studio') {
    // 图表工坊的 spec 是 charts.js 的组件模型：columns 必须是 [{key,label,type}]，rows 必须是 [{c0:…,c1:…}]
    const prev = (block && block.content && block.content.spec) || {};
    const keys = series.map((s, i) => 'c' + (i + 1));
    const columns = [{ key: 'c0', label: '名称', type: 'string' }]
      .concat(series.map((s, i) => ({ key: keys[i], label: String(s), type: 'number' })));
    const rows = clean.map((r) => {
      const o = { c0: String(r.name == null ? '' : r.name) };
      keys.forEach((k, i) => { o[k] = r.values[i] == null ? '' : String(r.values[i]); });
      return o;
    });
    const spec = Object.assign({}, prev, {
      type: prev.type && prev.type !== 'studio' ? prev.type : 'bar',
      columns,
      rows,
      xKey: 'c0',
      series: keys
    });
    return { shape: 'studio', series, patch: { spec } };
  }

  const rows = clean.map((r) => {
    const values = r.values.slice();
    while (values.length < n) values.push('');
    return { name: r.name, values: values.slice(0, n) };
  });
  return { shape: shape === 'line' ? 'line' : 'bar', series, patch: { rows, series } };
}

// 落地前校验：致命项不过就不写，保留上次成功的数据
function validateTable(res, spec) {
  const warnings = ((res && res.warnings) || []).slice();
  const rows = (res && res.rows) || [];
  let fatal = '';
  if (!rows.length) fatal = '解析后没有数据行';
  if (rows.length > 60) {
    warnings.push('数据共 ' + rows.length + ' 行，已截断到 60 行');
    res.rows = rows.slice(0, 60);
  }
  const sample = (res && res.rows) || [];
  let cell = 0;
  let hit = 0;
  sample.forEach((r) => (r.values || []).forEach((v) => { cell++; if (num(v) != null) hit++; }));
  const numericRate = cell ? hit / cell : 0;
  if (cell && numericRate < 0.8) {
    warnings.push('数值列命中率仅 ' + Math.round(numericRate * 100) + '%，请检查列映射');
  }
  const a = (spec && spec.apply) || {};
  const asPct = /%|百分|占比|比例/.test(String(a.unit || '') + ' ' + String(a.valueLabel || ''));
  if (asPct && sample.length) {
    res.sumCheck = Math.round(sample.reduce((s, r) => s + (num(r.values[0]) || 0), 0) * 100) / 100;
    const diff = Math.abs((res.sumCheck || 0) - 100);
    if (diff > 1) {
      if (a.partialPct) {
        warnings.push('当前选取项合计 ' + res.sumCheck + '%，标签将按 Wind 原始占比显示'
          + (a.pieOther ? '，不足 100% 的部分已补「其他」' : '（不强制凑成 100%）'));
      } else {
        warnings.push('占比合计 ' + res.sumCheck + '%，不等于 100%，请复核');
      }
    }
  }
  return { ok: !fatal, fatal, warnings, numericRate };
}

function numericSum(obj) {
  let s = 0;
  let n = 0;
  const walk = (x) => {
    if (x == null) return;
    if (typeof x === 'number') { if (isFinite(x)) { s += x; n++; } return; }
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x === 'object') { Object.keys(x).forEach((k) => walk(x[k])); return; }
    if (String(x).trim() === '') return;
    const v = num(x);
    if (v != null) { s += v; n++; }
  };
  walk(obj);
  return n ? Math.round(s * 100) / 100 : null;
}

// 执行一条整表绑定：一次抓整表 → 变换 → 形状适配 → 校验，产出待合并的 content 片段
async function runOneTable(block, spec, opts) {
  const r = await askChain(spec, { caliberCfg: spec.caliber, retain: 'blocks', useCache: opts && opts.useCache });
  const tab = extractTable(r.fullBlocks || [], spec.table);
  if (!tab.ok) return { ok: false, error: tab.error };
  const roles = resolveRoles(tab.cols, tab.rows, spec.columns);
  const applied = applyTableOps(tab, spec.transform, roles);
  const check = validateTable(applied, spec);
  if (!check.ok) return { ok: false, error: check.fatal, warnings: check.warnings };
  const shaped = shapeRows(applied, spec.apply, block);
  return {
    ok: true,
    patch: shaped.patch,
    shape: shaped.shape,
    series: shaped.series,
    rows: applied.rows,
    cols: tab.cols,
    total: tab.total,
    warnings: check.warnings,
    numericRate: check.numericRate,
    sumCheck: applied.sumCheck,
    steps: r.steps,
    requestId: r.requestId
  };
}

/* 一张自由版式图表执行一整表：抓表 → 变换 → 一次换掉分类和数值。
   写回前先验数：只要有一格不是数字，就整次失败、保留旧图，
   绝不把空值 / “1.2万亿”写进 data-chart-series 污染原数据。 */
async function runOneFreeTable(block, spec, chartKey, opts) {
  const got = await runOneTable(block, spec, opts);
  if (!got.ok) return got;
  const html = String((block.content && block.content.html) || '');
  const meta = readFreeChartData(html, chartKey);
  if (!meta) return { ok: false, error: '版式里找不到这张图（可能已在编辑器里删掉）' };
  const rows = (got.rows || []).slice();
  let seriesNames = (got.series || []).slice();
  if (!seriesNames.length) seriesNames = ['数值'];
  const a = spec.apply || {};
  const pie = /pie|doughnut|donut|ring/.test(String(meta.type || a.shape || ''));
  if (pie) seriesNames = seriesNames.slice(0, 1);

  const cats = [];
  const values = seriesNames.map(() => []);
  /* 变换前 num() 会把「1.2万亿」宽容地截成 1.2。图表写回必须用原始单元格
     再做一次严格数字校验，宁可整次失败，也不能把半截数写进图里。 */
  const valueCols = (resolveRoles(got.cols || [], rows, spec.columns || {}).value) || [];
  for (const r of rows) {
    const name = String(r && r.name != null ? r.name : '');
    const vals = (r && r.values) || [];
    cats.push(name);
    for (let si = 0; si < seriesNames.length; si += 1) {
      const ci = valueCols[si] == null ? -1 : valueCols[si];
      const source = (ci >= 0 && r && Array.isArray(r.raw) && r.raw.length > ci) ? r.raw[ci] : vals[si];
      const n = toChartNumber(source);
      if (!isFinite(n)) {
        return { ok: false, error: '「' + name + '」的数值不是有效数字（' + String(source == null ? '' : source) + '），未写入图表' };
      }
      values[si].push(n);
    }
  }
  if (!cats.length) return { ok: false, error: '整表变换后没有数据行' };

  /* 饼图可选补「其他」：只补到 100%，标签与几何才对得上；不勾时保留原始权重。 */
  if (pie && a.pieOther && /%|百分/.test(String(a.unit || meta.unit || ''))) {
    let sum = 0;
    values[0].forEach((v) => { sum += Math.abs(v); });
    sum = Math.round(sum * 100) / 100;
    const hasOther = cats.some((c) => /^其他|其它/.test(String(c)));
    if (!hasOther && sum > 0 && sum < 99.99) {
      cats.push('其他');
      values[0].push(Math.round((100 - sum) * 100) / 100);
      for (let si = 1; si < values.length; si += 1) values[si].push(0);
    }
  }

  const nextSeries = seriesNames.map((name, si) => ({ name: name, values: values[si] }));
  const unit = a.unit != null ? String(a.unit) : meta.unit;
  const rawPct = a.rawPct != null ? !!a.rawPct : /%|百分/.test(unit);
  const hit = setFreeChartData(html, chartKey, cats, nextSeries, {
    unit: unit, rawPct: rawPct, type: meta.type, shape: a.shape
  });
  if (!hit) return { ok: false, error: '图表数据写回失败（结构不可识别）' };
  let nextHtml = hit.html;
  nextHtml = refreshPieLabels(nextHtml, chartKey, hit.type, cats, hit.series, { unit: unit, rawPct: rawPct });
  const changed = nextHtml !== html;
  if (changed) {
    block.content.html = nextHtml;
    const title = String(attrDecode(chartAttr(meta.tag, 'data-chart-title') || ''));
    const at = new Date().toISOString().slice(0, 10);
    spec.at = at;
    block.wind = { at: at, groups: ['整表取数'], source: 'wind' };
    return {
      ok: true,
      changed: true,
      rows: rows,
      cats: cats,
      series: hit.series,
      warnings: got.warnings || [],
      sumCheck: got.sumCheck,
      steps: got.steps,
      requestId: got.requestId,
      change: {
        blockId: block.id, fid: '', tpl: block.tpl, path: '@rows:' + chartKey,
        label: '整表取数 · ' + (title || chartKey) + ' · ' + rows.length + ' 行',
        before: '原图表数据', after: cats.join(' / ')
      }
    };
  }
  const at = new Date().toISOString().slice(0, 10);
  spec.at = at;
  return {
    ok: true, changed: false, rows: rows, cats: cats, series: hit.series,
    warnings: got.warnings || [], sumCheck: got.sumCheck, steps: got.steps, requestId: got.requestId
  };
}

// 执行文档里所有整表绑定，失败保留旧数据
async function runTableBinds(doc, opts) {
  const o = opts || {};
  const only = o.blockIds ? new Set(o.blockIds) : null;
  const jobs = [];
  (doc.floors || []).forEach((f) => {
    (f.blocks || []).forEach((b) => {
      if (!b || !b.bind) return;
      if (only && !only.has(b.id)) return;
      Object.keys(b.bind).forEach((key) => {
        const spec = b.bind[key];
        if (!spec || typeof spec === 'string') return;
        const isFree = String(b.tpl || '') === 'free-html';
        if (key === '@rows') {
          if (!isFree) jobs.push({ fid: f.id, floor: f, block: b, spec, key: key, chartKey: '' });
          return;
        }
        if (String(key).indexOf('@rows:') !== 0) return;
        if (!isFree) return;
        jobs.push({
          fid: f.id, floor: f, block: b, spec, key: key,
          chartKey: String(key).slice('@rows:'.length)
        });
      });
    });
  });
  if (!jobs.length) return { total: 0, ok: 0, failed: 0, changed: 0, changes: [], results: [] };

  const results = [];
  const changes = [];
  for (const j of jobs) {
    let got;
    try {
      got = j.chartKey
        ? await runOneFreeTable(j.block, j.spec, j.chartKey, o)
        : await runOneTable(j.block, j.spec, o);
    } catch (e) {
      got = { ok: false, error: String((e && e.message) || e) };
    }
    if (!got.ok) {
      results.push({ blockId: j.block.id, fid: j.fid, key: j.key, ok: false, error: got.error });
      continue;
    }
    if (j.chartKey) {
      if (got.change) {
        got.change.fid = j.fid;
        changes.push(got.change);
      }
      results.push({
        blockId: j.block.id, fid: j.fid, key: j.key, ok: true, changed: got.changed,
        shape: 'free-chart', rows: got.rows, cats: got.cats, series: got.series,
        warnings: got.warnings, sumCheck: got.sumCheck, steps: got.steps, requestId: got.requestId
      });
      continue;
    }
    if (!j.block.content) j.block.content = {};
    const beforeObj = j.block.content.rows == null ? null : j.block.content.rows;
    const before = JSON.stringify(beforeObj);
    const after = JSON.stringify(got.patch.rows);
    Object.keys(got.patch).forEach((k) => { j.block.content[k] = got.patch[k]; });
    const at = new Date().toISOString().slice(0, 10);
    j.spec.at = at;
    j.block.wind = { at, groups: ['整表取数'], source: 'wind' };

    const changed = before !== after;
    if (changed) {
      changes.push({
        blockId: j.block.id, fid: j.fid, tpl: j.block.tpl, path: '@rows',
        label: '整表取数 · ' + got.rows.length + ' 行',
        before, after
      });
    }

    const out = {
      blockId: j.block.id, fid: j.fid, key: '@rows', ok: true, changed,
      shape: got.shape, series: got.series, rows: got.rows, cols: got.cols,
      total: got.total, warnings: got.warnings, numericRate: got.numericRate,
      sumCheck: got.sumCheck, steps: got.steps, requestId: got.requestId
    };

    // 与上次的合计做差异告警（>5 倍或 <20%）
    const prevSum = numericSum(beforeObj);
    const nextSum = numericSum(got.patch.rows);
    if (prevSum && nextSum) {
      const ratio = nextSum / prevSum;
      if (ratio > 5 || ratio < 0.2) {
        out.warnings = (out.warnings || []).concat(['与上次相比合计变化 ' + Math.round(ratio * 100) + '%，请注意复核']);
      }
    }
    results.push(out);
  }

  return {
    total: results.length,
    ok: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    changed: changes.length,
    changes,
    results
  };
}

/* ---------------------------- 对外：刷新 ---------------------------- */

async function refresh(opts) {
  const apply = !!(opts && opts.apply);
  const doc = (opts && opts.doc) || store.readDoc();
  if (!doc) throw new Error('画布还没有文档，先搭几层楼再取数');

  const work = JSON.parse(JSON.stringify(doc));
  work.meta = Object.assign({}, work.meta || {});

  // 版式级（中证500 那套指标）只在真的有对应楼层时才抓基准，
  // 否则一篇只做了字段绑定 / 公式绑定的长图不该被无关的 Wind 取数拖住甚至整单失败。
  const plans = new Map();
  (work.floors || []).forEach((f) => plans.set(f.id, planOf(f)));
  const needRef = (work.floors || []).some((f) => {
    const plan = plans.get(f.id);
    return plan.mode === 'wind' && !!UPDATERS[f.preset];
  });

  let ref = null;
  if (needRef) {
    try {
      ref = await getRef();
    } catch (e) {
      // 基准没取到不阻断整单：字段级 / 整表 / 本地函数绑定照常按各自规则刷新
      ref = null;
    }
  }

  const now = new Date();
  const p2 = (n) => (n < 10 ? '0' : '') + n;
  const today = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
  const asOf = String((ref && ref.asOf) || (needRef && work.meta && work.meta.as_of) || today);
  const asOfDot = asOf.replace(/-/g, '.');
  if (ref) {
    work.meta.as_of = asOfDot;
    work.meta.wind = { at: ref.asOf, requestIds: ref.requestIds };
  }

  const floors = (work.floors || []).map((floor) => {
    const plan = plans.get(floor.id) || planOf(floor);
    const changes = [];
    let note = plan.reason;
    if (plan.mode === 'wind') {
      const fn = UPDATERS[floor.preset];
      if (fn) {
        if (!ref) {
          note = 'Wind 基准没取到，本层沿用原数据（其它楼层的绑定仍已刷新）';
        } else {
          try {
            fn(floor, ref, changes);
            stampFloor(floor, ref, plan.groups);
          } catch (e) {
            note = '本层 Wind 取数失败，沿用原数据：' + String((e && e.message) || e);
          }
        }
      }
    }
    return {
      fid: floor.id,
      preset: floor.preset,
      name: (FLOOR_MODE[floor.preset] && FLOOR_MODE[floor.preset].label) || floor.preset,
      freq: floor.freq,
      freqLabel: FREQ_LABEL[floor.freq] || '中期',
      mode: plan.mode,
      reason: note,
      groups: plan.groups,
      changes
    };
  });

  // 字段级绑定放在版式回写之后跑：用户亲手绑的字段优先，不被版式规则覆盖
  const bindRun = await runBinds(work);
  bindRun.changes.forEach((c) => {
    const fl = floors.find((x) => x.fid === c.fid);
    if (fl) fl.changes.push(c);
  });

  // 整表绑定同样在版式回写之后跑，失败时保留上次成功的数据
  const tableRun = await runTableBinds(work);
  tableRun.changes.forEach((c) => {
    const fl = floors.find((x) => x.fid === c.fid);
    if (fl) fl.changes.push(c);
  });

  const changed = floors.reduce((n, f) => n + f.changes.length, 0);

  // 全图口径：有多少层挂了 Wind / 公式绑定、有多少层这次真的有变化
  const boundFloors = new Set();
  (work.floors || []).forEach((f) => {
    ((f && f.blocks) || []).forEach((b) => {
      if (b && b.bind && Object.keys(b.bind).length) boundFloors.add(f.id);
    });
  });
  const changedFloors = new Set();
  floors.forEach((f) => { if (f.changes.length) changedFloors.add(f.fid); });

  return {
    asOf,
    asOfDot,
    requestIds: (ref && ref.requestIds) || {},
    applied: apply,
    summary: {
      floors: floors.length,
      windFloors: floors.filter((f) => f.mode === 'wind').length,
      aiFloors: floors.filter((f) => f.mode === 'ai').length,
      bindFields: bindRun.total,
      bindFailed: bindRun.failed,
      tableBinds: tableRun.total,
      tableFailed: tableRun.failed,
      boundFloors: boundFloors.size,
      changedFloors: changedFloors.size,
      changed
    },
    floors,
    binds: bindRun.results,
    tableBinds: tableRun.results,
    // 调用方负责落盘：预览与落盘都返回同一份计算后的文档
    doc: work
  };
}

module.exports = {
  replaceFreeHtmlText, escapeHtmlText, setFreeChartValue, setFreeChartData, readFreeChartData, refreshPieLabels, toChartNumber, refresh, getRef, FLOOR_MODE, GROUPS, ask, askChain, caliberValues, stepsOf, ensureWindCode, runBinds, runTableBinds, extractTable, applyTableOps, shapeRows, validateTable, resolveRoles, headerIndex, extractValue, formatValue, runCalc, calcCtx, calcTables, getPath, setPath, skillDir, windKey };
