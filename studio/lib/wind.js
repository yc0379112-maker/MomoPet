// Wind MCP CLI 适配：通过插件自带的 cli.mjs 取数
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');
const windmcp = require('./windmcp');

function resolveCode(target, manual) {
  if (manual && manual.trim()) return manual.trim();
  const t = String(target || '').trim();
  const map = config.load().windcodeMap || {};
  if (map[t]) return map[t];
  const m = t.match(/\d{6}\.(SH|SZ|CSI)/i);
  if (m) return t;
  return map['沪深300'] || '000300.SH';
}

function normalizeDir(p) {
  const raw = String(p || '').trim().replace(/^["']|["']$/g, '');
  if (!raw) return '';
  const base = path.resolve(raw);
  const candidates = [
    base,
    path.dirname(base),
    path.join(base, 'skills', 'wind-mcp-skill'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'scripts', 'cli.mjs'))) return c;
  }
  return '';
}

function scan(dir, depth) {
  if (depth < 0) return '';
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return ''; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    if (fs.existsSync(path.join(p, 'scripts', 'cli.mjs')) && e.name === 'wind-mcp-skill') return p;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const hit = scan(path.join(dir, e.name), depth - 1);
    if (hit) return hit;
  }
  return '';
}

const IS_PACKAGED = Boolean(process.pkg);
const EXE_DIR = IS_PACKAGED ? path.dirname(process.execPath) : '';

// 打包后 exe 本身不能当 node 用；分发目录随包带了 node.exe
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

function findSkillDir() {
  const cfg = config.load();
  const fromCfg = normalizeDir(cfg.windSkillDir);
  if (fromCfg) return fromCfg;
  const fromEnv = normalizeDir(process.env.WIND_MCP_SKILL_DIR || process.env.BG_WIND_SKILL_DIR);
  if (fromEnv) return fromEnv;
  if (EXE_DIR) {
    const packed = normalizeDir(path.join(EXE_DIR, '.agents', 'skills', 'wind-mcp-skill'));
    if (packed) return packed;
  }
  const homeSkill = normalizeDir(path.join(os.homedir(), '.agents', 'skills', 'wind-mcp-skill'));
  if (homeSkill) return homeSkill;
  const roots = [
    path.join(os.homedir(), '.trae-cn', 'plugins'),
    path.join(os.homedir(), '.trae', 'plugins'),
  ];
  for (const r of roots) {
    const hit = scan(r, 5);
    if (hit) return hit;
  }
  throw new Error('未找到 Wind CLI：请在「数据源设置」里填写 wind-mcp-skill 目录，或改用“手动粘贴素材”');
}

function windKey() {
  return String(config.load().windMcpKey || '').trim() || String(process.env.WIND_MCP_KEY || process.env.WIND_API_KEY || '').trim();
}

// 有 API Key 时走 HTTP MCP：换一台电脑只需在界面填地址 + Key，不需要 node.exe / 本地 CLI
function callWindHttp(toolName, params) {
  return windmcp.callTool(toolName, params).then((inner) => {
    if (!inner) return {};
    if (inner.error) throw new Error('[WIND] ' + JSON.stringify(inner.error).slice(0, 300));
    const table = windmcp.pickTable(inner);
    if (table) return table;
    return inner.data || inner;
  });
}

function callWind(serverType, toolName, params, timeout = 90000) {
  if (windKey()) return callWindHttp(toolName, params);
  let cwd = '';
  try { cwd = findSkillDir(); } catch (e) { return Promise.reject(e); }
  const key = windKey();
  const env = { ...process.env, ...(key ? { WIND_API_KEY: key } : {}) };
  return new Promise((resolve, reject) => {
    execFile(
      nodeBin(),
      ['scripts/cli.mjs', 'call', serverType, toolName, JSON.stringify(params)],
      { cwd, env, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) {
          return reject(new Error('无法启动 Node 运行器（' + nodeBin() + '）：打包版请把 node.exe 放在工作台 exe 同目录，或用环境变量 BG_NODE_BIN 指定 node 路径'));
        }
        let parsed = null;
        try { parsed = JSON.parse(stdout); } catch (e) { /* fallthrough */ }
        if (!parsed) return reject(new Error('Wind CLI 返回无法解析：' + String(stdout).slice(0, 200)));
        if (parsed.ok === false) {
          const e = parsed.error || {};
          return reject(new Error(`[${e.code || 'ERROR'}] ${String(e.agent_action || '').slice(0, 300)}`));
        }
        const text = parsed.content && parsed.content[0] && parsed.content[0].text;
        if (typeof text !== 'string') return resolve({ raw: parsed });
        let inner = null;
        try { inner = JSON.parse(text); } catch (e) { /* not json */ }
        if (inner) {
          if (inner.error) return reject(new Error('[WIND] ' + JSON.stringify(inner.error).slice(0, 300)));
          return resolve(inner.data || inner);
        }
        resolve({ raw: text });
      }
    );
  });
}

function toRows(data) {
  const cols = (data.columns || []).map((c) => c.name || c);
  const row = (data.rows || [])[0] || [];
  const out = {};
  cols.forEach((c, i) => { out[c] = row[i]; });
  return out;
}

async function fetchIndexFacts(code, name) {
  const indexes = [
    '中文简称', '最新成交价', '涨跌幅', '20日涨跌幅', '60日涨跌幅', '250日涨跌幅',
    '年初至今涨跌幅', '市盈率(TTM)', '市净率(LF)', '成交额',
  ].join(',');
  const data = await callWind('index_data', 'get_index_price_indicators', { windcode: code, indexes });
  const row = toRows(data);
  const unit = (data.unit && data.unit['成交额']) || '';
  return { code, name: name || row['中文简称'] || code, row, unit };
}

async function fetchNews(keyword, topK = 8) {
  try {
    const q = String(keyword || '').replace(/\s+/g, '');
    const data = await callWind('financial_docs', 'get_financial_news', { query: q, top_k: topK });
    let list = [];
    if (Array.isArray(data.items)) {
      list = data.items.map((it) => ({
        title: it.title || '',
        date: it.date || '',
        content: it.content || '',
      }));
    } else if (Array.isArray(data.rows)) {
      const cols = (data.columns || []).map((c) => c.name || c);
      list = data.rows.map((r) => {
        const o = {};
        cols.forEach((c, i) => { o[c] = r[i]; });
        return { title: o['标题'] || o['新闻标题'] || '', date: o['发布时间'] || o['时间'] || '', content: o['内容'] || o['摘要'] || '' };
      });
    }
    const cutoff = Date.now() - 120 * 86400000;
    const recent = list.filter((it) => it.date && new Date(it.date).getTime() >= cutoff);
    const use = recent.length >= 2 ? recent : list;
    use.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return use.slice(0, topK).map((it) => ({
      标题: it.title,
      时间: it.date,
      摘要: String(it.content || '').replace(/\s+/g, '').slice(0, 60),
    }));
  } catch (e) {
    return [{ 标题: '（新闻接口未返回：' + String(e.message || e).slice(0, 80) + '）' }];
  }
}

function formatFacts(index, news) {
  const r = index.row;
  const lines = [];
  lines.push(`标的：${index.name}（${index.code}）`);
  const pick = (k, suffix) => { if (r[k] != null && r[k] !== '') lines.push(`${k}：${r[k]}${suffix || ''}`); };
  pick('最新成交价');
  pick('涨跌幅', '%');
  pick('20日涨跌幅', '%');
  pick('60日涨跌幅', '%');
  pick('250日涨跌幅', '%');
  pick('年初至今涨跌幅', '%');
  pick('市盈率(TTM)', ' 倍');
  pick('市净率(LF)', ' 倍');
  if (r['成交额']) {
    const v = Number(r['成交额']);
    lines.push(`成交额：${(v / 1e8).toFixed(0)} 亿元`);
  }
  if (news && news.length) {
    lines.push('近期新闻/事件（供撰写归因时引用，不得改写为数据）：');
    news.slice(0, 8).forEach((n, i) => {
      const title = n['标题'] || n['新闻标题'] || n.title || n['内容'] || n['摘要'] || '';
      const time = n['发布时间'] || n['时间'] || n.date || '';
      const digest = n['摘要'] ? '：' + String(n['摘要']).slice(0, 45) : '';
      if (title) lines.push(`${i + 1}. ${String(title).slice(0, 80)}${digest}${time ? '（' + time + '）' : ''}`);
    });
  }
  return lines.join('\n');
}

function windDir() {
  try { return findSkillDir(); } catch (e) { return ''; }
}

async function testWind() {
  const data = await callWind('index_data', 'get_index_price_indicators', {
    windcode: '000300.SH', indexes: '中文简称,最新成交价',
  });
  const row = toRows(data);
  const pair = [row['中文简称'], row['最新成交价']].filter((v) => v !== undefined && v !== '').join(' · ');
  const summary = pair || (windKey() ? 'Wind MCP HTTP 已连通' : 'Wind CLI 已连通');
  return { dir: windDir(), row, summary };
}

module.exports = { resolveCode, fetchIndexFacts, fetchNews, formatFacts, callWind, windDir, testWind };
