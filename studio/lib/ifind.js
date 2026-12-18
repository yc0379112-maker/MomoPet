// iFinD 官方数据 API 客户端（按 SKILL_INSTALL_GUIDE：Base URL + access_token / refresh_token，全部来自界面配置）
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const http = require('http');
const config = require('./config');

const DEFAULT_BASE_URL = config.DEFAULT_IFIND_API_BASE_URL;
const SKILL_DIR_NAME = 'ifind-data-api';

const cache = { baseUrl: '', refreshToken: '', accessToken: '', at: 0 };

function cleanToken(v) {
  const s = String(v == null ? '' : v).trim().replace(/^["']|["']$/g, '');
  if (!s) return '';
  if (/^your\b/i.test(s)) return '';
  if (s.indexOf('${') >= 0) return '';
  return s;
}

function trimUrl(u) {
  const s = String(u || '').trim().replace(/^["']|["']$/g, '');
  return s ? s.replace(/\/+$/, '') : '';
}

function isSkillDir(p) {
  return Boolean(p)
    && fs.existsSync(path.join(p, 'SKILL.md'))
    && fs.existsSync(path.join(p, 'scripts', '_api_client.py'));
}

function normalizeDir(p) {
  const raw = String(p || '').trim().replace(/^["']|["']$/g, '');
  if (!raw) return '';
  const base = path.resolve(raw);
  const candidates = [base, path.join(base, 'skills', SKILL_DIR_NAME), path.join(base, SKILL_DIR_NAME)];
  for (const c of candidates) {
    if (isSkillDir(c)) return c;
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
    if ((e.name === SKILL_DIR_NAME || e.name === 'ifind-data-api-main') && isSkillDir(p)) return p;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const hit = scan(path.join(dir, e.name), depth - 1);
    if (hit) return hit;
  }
  return '';
}

// 技能包目录只用于兜底读取 config/token_config.json（以及给 Python 自检脚本复用令牌）
function findSkillDir() {
  const cfg = config.load();
  const fromCfg = normalizeDir(cfg.ifindSkillDir);
  if (fromCfg) return { dir: fromCfg, from: 'settings' };
  const fromEnv = normalizeDir(process.env.IFIND_SKILL_DIR);
  if (fromEnv) return { dir: fromEnv, from: 'env' };
  const roots = [
    path.join(os.homedir(), '.trae-cn', 'skills'),
    path.join(os.homedir(), '.trae', 'skills'),
    path.join(os.homedir(), '.trae-cn', 'plugins'),
    path.join(os.homedir(), '.trae', 'plugins'),
  ];
  for (const r of roots) {
    const hit = scan(r, 6);
    if (hit) return { dir: hit, from: 'auto' };
  }
  return { dir: '', from: '' };
}

function skillTokenFile(dir) {
  return dir ? path.join(dir, 'config', 'token_config.json') : '';
}

function readSkillTokens(dir) {
  if (!dir) return { accessToken: '', refreshToken: '' };
  try {
    const raw = JSON.parse(fs.readFileSync(skillTokenFile(dir), 'utf8'));
    return {
      accessToken: cleanToken(raw.access_token),
      refreshToken: cleanToken(raw.refresh_token),
    };
  } catch (e) {
    return { accessToken: '', refreshToken: '' };
  }
}

// 令牌落盘到技能包配置（与安装指南第 5 步一致），便于 Python 脚本与网页共用
function persistTokens(dir) {
  const file = skillTokenFile(dir);
  if (!file) return false;
  const cur = readSkillTokens(dir);
  const next = {
    refresh_token: cleanToken(config.load().ifindRefreshToken) || cur.refreshToken || 'your refresh_token',
    access_token: cache.accessToken || cur.accessToken || 'your access_token',
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
    return true;
  } catch (e) {
    return false;
  }
}

// 优先级：界面设置 → 环境变量（ifind_api_*） → 技能包 token_config.json → 本次会话缓存
function resolve() {
  const cfg = config.load();
  const skill = findSkillDir();
  const skillTok = readSkillTokens(skill.dir);

  let baseUrl = trimUrl(cfg.ifindApiBaseUrl);
  let baseFrom = baseUrl ? 'settings' : '';
  if (!baseUrl) {
    baseUrl = trimUrl(process.env.IFIND_DATA_API_BASE_URL || process.env.IFIND_BASE_URL);
    baseFrom = baseUrl ? 'env' : '';
  }
  if (!baseUrl) {
    baseUrl = DEFAULT_BASE_URL;
    baseFrom = 'default';
  }

  let accessToken = cleanToken(cfg.ifindAccessToken);
  let accessFrom = accessToken ? 'settings' : '';
  if (!accessToken) {
    accessToken = cleanToken(process.env.ifind_api_access_token || process.env.IFIND_API_ACCESS_TOKEN);
    accessFrom = accessToken ? 'env' : '';
  }
  if (!accessToken) {
    accessToken = skillTok.accessToken;
    accessFrom = accessToken ? 'skill' : '';
  }
  if (!accessToken && cache.accessToken && cache.baseUrl === baseUrl) {
    accessToken = cache.accessToken;
    accessFrom = 'cache';
  }

  let refreshToken = cleanToken(cfg.ifindRefreshToken);
  let refreshFrom = refreshToken ? 'settings' : '';
  if (!refreshToken) {
    refreshToken = cleanToken(process.env.ifind_api_refresh_token || process.env.IFIND_API_REFRESH_TOKEN);
    refreshFrom = refreshToken ? 'env' : '';
  }
  if (!refreshToken) {
    refreshToken = skillTok.refreshToken;
    refreshFrom = refreshToken ? 'skill' : '';
  }

  return {
    baseUrl,
    baseFrom,
    accessToken,
    accessFrom,
    refreshToken,
    refreshFrom,
    skillDir: skill.dir,
    skillFrom: skill.from,
  };
}

function mask(token) {
  const s = String(token || '');
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return s.slice(0, 4) + '••••' + s.slice(-4);
}

function request(urlStr, method, body, headers, timeout) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (e) {
      return reject(new Error('Base URL 不合法：' + urlStr));
    }
    const h = Object.assign({ Accept: 'application/json' }, headers || {});
    if (body) h['Content-Length'] = Buffer.byteLength(body);
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: method || 'GET',
        headers: h,
        timeout: (timeout || 30) * 1000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', (e) => reject(new Error('无法连接 iFinD（' + url.hostname + '）：' + e.message)));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('iFinD 请求超时（' + (timeout || 30) + ' 秒）'));
    });
    if (body) req.write(body);
    req.end();
  });
}

function snippet(text) {
  return String(text || '').replace(/\s+/g, ' ').slice(0, 200);
}

function decode(r, action) {
  const where = action ? '（' + action + '）' : '';
  if (r.status === 401 || r.status === 403) {
    throw new Error('iFinD 鉴权失败' + where + '（HTTP ' + r.status + '）：access_token 无效或已过期，请重新获取');
  }
  let data = null;
  try { data = JSON.parse(r.body); } catch (e) { /* 非 JSON */ }
  if (!data || typeof data !== 'object') {
    if (r.status === 404) {
      throw new Error('iFinD 接口不存在' + where + '（404）：请检查 Base URL 是否为 ' + DEFAULT_BASE_URL);
    }
    throw new Error('iFinD 返回无法解析' + where + '（HTTP ' + r.status + '）：' + snippet(r.body));
  }
  if (r.status >= 400) {
    throw new Error('iFinD 请求失败' + where + '（HTTP ' + r.status + '）：' + snippet(data.errmsg || data.msg || data.message || r.body));
  }
  const code = data.errorcode;
  if (code != null && Number(code) !== 0) {
    throw new Error('iFinD 返回错误' + where + '（' + code + '）：' + snippet(data.errmsg || data.msg || '未知错误'));
  }
  return data;
}

// 用 refresh_token 换取 access_token（POST /get_access_token，令牌放在请求头）
async function getAccessToken() {
  const cfg = resolve();
  if (!cfg.refreshToken) {
    throw new Error('未配置 Refresh Token：请在数据中心「数据源」里填写 refresh_token 并保存');
  }
  const r = await request(
    cfg.baseUrl + '/get_access_token',
    'POST',
    '',
    { 'Content-Type': 'application/json', refresh_token: cfg.refreshToken },
    30
  );
  const data = decode(r, '获取 access_token');
  const token = data && data.data && data.data.access_token;
  if (!token) throw new Error('iFinD 未返回 access_token：请检查 Refresh Token 是否正确、是否已过期');
  cache.baseUrl = cfg.baseUrl;
  cache.refreshToken = cfg.refreshToken;
  cache.accessToken = String(token);
  cache.at = Date.now();
  if (cfg.skillDir) persistTokens(cfg.skillDir);
  return cache.accessToken;
}

async function ensureToken() {
  const cfg = resolve();
  if (cfg.accessToken) return cfg.accessToken;
  return getAccessToken();
}

async function callDataApi(cfg, token, endpoint, payload, action) {
  const r = await request(
    cfg.baseUrl + '/' + endpoint,
    'POST',
    JSON.stringify(payload),
    { 'Content-Type': 'application/json', access_token: token },
    60
  );
  return decode(r, action);
}

// 历史行情（THS_HQ）：请求体必须整体包在 reqBody 内，否则返回 -4210
async function historyData(reqBody) {
  const cfg = resolve();
  const token = await ensureToken();
  try {
    return await callDataApi(cfg, token, 'history_data', { reqBody }, '历史行情');
  } catch (e) {
    if (!/鉴权失败/.test(String(e.message || '')) || !cfg.refreshToken) throw e;
    const fresh = await getAccessToken();
    return callDataApi(cfg, fresh, 'history_data', { reqBody }, '历史行情');
  }
}

// 日期序列（THS_DS）：扁平请求体 + indipara
async function dateSequence(payload) {
  const cfg = resolve();
  const token = await ensureToken();
  try {
    return await callDataApi(cfg, token, 'date_sequence', payload, '日期序列');
  } catch (e) {
    if (!/鉴权失败/.test(String(e.message || '')) || !cfg.refreshToken) throw e;
    const fresh = await getAccessToken();
    return callDataApi(cfg, fresh, 'date_sequence', payload, '日期序列');
  }
}

function today() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// 取表：tables[0].time 是日期轴，tables[0].table 里是指标列（兼容 time 内嵌的返回形态）
function readTable(res, indicator) {
  const tables = (res && res.tables) || [];
  const t0 = tables[0] || {};
  const table = t0.table || {};
  const rawDates = Array.isArray(t0.time) ? t0.time : Array.isArray(table.time) ? table.time : [];
  const dates = rawDates.map(String);
  const key = Object.keys(table).find((k) => k !== 'time' && k !== 'thscode');
  let values = key ? table[key] : [];
  if (!Array.isArray(values)) values = [];
  return { code: t0.thscode || '', dates, values, indicator: key || indicator || '' };
}

// 探活：成功换到令牌并取到几条收盘价即视为连通
async function test() {
  const cfg = resolve();
  if (!cfg.refreshToken && !cfg.accessToken) {
    throw new Error('未配置令牌：请填写 access_token 或 refresh_token 后再测试');
  }
  const info = {
    baseUrl: cfg.baseUrl,
    baseFrom: cfg.baseFrom,
    accessTokenMasked: mask(cfg.accessToken),
    accessFrom: cfg.accessFrom,
    refreshTokenMasked: mask(cfg.refreshToken),
    refreshFrom: cfg.refreshFrom,
    skillDir: cfg.skillDir,
    refreshed: false,
  };
  if (!cfg.accessToken) {
    info.accessTokenMasked = mask(await getAccessToken());
    info.accessFrom = 'refresh';
    info.refreshed = true;
  }
  const end = today();
  const start = end.slice(0, 4) + '-01-01';
  let t;
  try {
    t = readTable(await historyData({ codes: '000300.SH', indicators: 'close', startdate: start, enddate: end }), 'close');
  } catch (e) {
    if (!cfg.refreshToken || info.refreshed) throw e;
    info.accessTokenMasked = mask(await getAccessToken());
    info.accessFrom = 'refresh';
    info.refreshed = true;
    t = readTable(await historyData({ codes: '000300.SH', indicators: 'close', startdate: start, enddate: end }), 'close');
  }
  const i = t.values.length - 1;
  return {
    ...info,
    sample: {
      code: t.code || '000300.SH',
      indicator: t.indicator,
      rows: t.values.length,
      lastDate: i >= 0 ? t.dates[i] || null : null,
      lastClose: i >= 0 ? Number(t.values[i]) : null,
    },
  };
}

module.exports = {
  DEFAULT_BASE_URL,
  resolve,
  mask,
  findSkillDir,
  getAccessToken,
  ensureToken,
  historyData,
  dateSequence,
  readTable,
  test,
};
