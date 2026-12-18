// 数据中心 · 定投测算数据（iFinD 官方数据 API 取数，Base URL / 令牌来自界面配置）
const fs = require('fs');
const path = require('path');
const config = require('./config');
const ifind = require('./ifind');
const wind = require('./windmcp');
const xlsx = require('./xlsx');

const DATA_FILE = path.join(require('./root').ROOT, 'public', 'atelier', 'datacenter-data.json');
const DATA_DIR = path.dirname(DATA_FILE);
const MS = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
// 全历史取数起点：早于国内指数最早成立日，由接口按实际上市日期返回
const HISTORY_START = '1990-01-01';

// 外部信号：与 dc-model.js 的 SIGNAL_KEY 一一对应，数值区间用于校验取回的指标值
const SIGNAL_SPEC = {
  pe: { label: 'PE(TTM)', min: 0.1, max: 300 },
  pb: { label: 'PB', min: 0.01, max: 100 },
  erp: { label: '风险溢价ERP', min: -50, max: 200 },
  div: { label: '股息率', min: 0.01, max: 50 },
  sharpe: { label: '夏普比率', min: -50, max: 50 },
};
const SIGNAL_ORDER = ['pe', 'pb', 'erp', 'div', 'sharpe'];

const SIGNAL_ALIAS = {
  'PE(TTM)': 'pe', PE: 'pe', 市盈率: 'pe', pe: 'pe',
  PB: 'pb', 市净率: 'pb', pb: 'pb',
  '风险溢价ERP': 'erp', 风险溢价: 'erp', ERP: 'erp', erp: 'erp',
  股息率: 'div', div: 'div',
  夏普比率: 'sharpe', 夏普: 'sharpe', sharpe: 'sharpe',
};

function readData() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

// 每个指数一份独立快照文件；datacenter-data.json 只是「当前选中」的那一份
function backupPath(code) {
  const safe = String(code || '').replace(/[^0-9A-Za-z._-]/g, '_') || 'prev';
  return path.join(DATA_DIR, 'datacenter-data.' + safe + '.json');
}

const SNAPSHOT_RE = /^datacenter-data\.([0-9A-Za-z._-]+)\.json$/;

// 把一份完整快照按自己的指数代码落盘，多个指数可以同时存在
function saveSnapshot(data) {
  const code = data && data.meta ? String(data.meta.index || '').trim() : '';
  if (!code) return '';
  fs.writeFileSync(backupPath(code), JSON.stringify(data), 'utf8');
  return code;
}

function activeCode() {
  try {
    const d = readData();
    return String((d.meta && d.meta.index) || '').trim();
  } catch (e) {
    return '';
  }
}

// 列出本地所有指数快照（含当前选中标记），供界面切换
function listSnapshots() {
  let activeData = null;
  try { activeData = readData(); } catch (e) { activeData = null; }
  // 活动快照与它自己的指数文件可能因历史版本而不一致，这里先对齐，避免列表显示旧数据
  if (activeData && activeData.meta && activeData.meta.index) {
    try { saveSnapshot(activeData); } catch (e) { /* 对齐失败不影响列表读取 */ }
  }
  const active = activeCode().toUpperCase();
  let files = [];
  try { files = fs.readdirSync(DATA_DIR); } catch (e) { return []; }
  const out = [];
  files.forEach((f) => {
    const m = SNAPSHOT_RE.exec(f);
    if (!m) return;
    let data = null;
    try { data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); } catch (e) { return; }
    if (!data || !Array.isArray(data.dates) || !data.dates.length) return;
    const meta = data.meta || {};
    const code = String(meta.index || m[1]).trim();
    const isActive = code.toUpperCase() === active;
    const view = isActive && activeData ? activeData : data;
    const vmeta = view.meta || {};
    const last = lastValid(view);
    out.push({
      code,
      name: String(vmeta.indexName || meta.indexName || indexNameOf(code)),
      rows: view.dates.length,
      firstDate: dateOf(view.dates[0]),
      lastDate: last ? dateOf(last.date) : '',
      lastClose: last ? last.close : null,
      source: String(vmeta.source || meta.source || ''),
      provider: String(vmeta.provider || meta.provider || ''),
      fileName: String(vmeta.fileName || meta.fileName || ''),
      importedAt: String(vmeta.importedAt || vmeta.updatedAt || meta.importedAt || meta.updatedAt || ''),
      active: isActive,
    });
  });
  out.sort((a, b) => (a.active === b.active ? a.code.localeCompare(b.code) : (a.active ? -1 : 1)));
  return out;
}

// 切换当前使用的指数：把指定快照复制成活动快照，并同步配置里的取数指数代码
function activateSnapshot(code) {
  const target = String(code || '').trim();
  if (!target) throw new Error('请指定要切换的指数代码');
  const file = backupPath(target);
  if (!fs.existsSync(file)) {
    throw new Error('没有找到 ' + target + ' 的本地快照，请先上传该指数的测算 Excel 或刷新行情');
  }
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('快照文件已损坏：' + target); }
  if (!data || !Array.isArray(data.dates) || !data.dates.length) throw new Error('快照里没有可用数据：' + target);

  const prev = (() => { try { return readData(); } catch (e) { return null; } })();
  const prevCode = prev && prev.meta ? String(prev.meta.index || '').trim() : '';
  if (prev && prevCode && prevCode.toUpperCase() !== target.toUpperCase()) {
    try { fs.writeFileSync(backupPath(prevCode), JSON.stringify(prev), 'utf8'); } catch (e) { /* 备份失败不阻断切换 */ }
  }

  fs.writeFileSync(DATA_FILE, JSON.stringify(data), 'utf8');
  try { config.save({ ifindIndexCode: String((data.meta && data.meta.index) || target) }); } catch (e) { /* 配置写入失败不影响切换 */ }

  const meta = data.meta || {};
  const last = lastValid(data);
  return {
    indexCode: String(meta.index || target),
    indexName: String(meta.indexName || indexNameOf(target)),
    rows: data.dates.length,
    lastDate: last ? dateOf(last.date) : '',
    lastClose: last ? last.close : null,
    message: '已切换到 ' + String(meta.indexName || target) + '（' + String(meta.index || target) + '）',
  };
}

function deleteSnapshot(code) {
  const target = String(code || '').trim();
  if (!target) throw new Error('请指定要删除的指数代码');
  const active = activeCode();
  if (active && active.toUpperCase() === target.toUpperCase()) {
    throw new Error('当前正在使用该指数的快照，请先切换到其他指数再删除');
  }
  const file = backupPath(target);
  if (!fs.existsSync(file)) throw new Error('没有找到 ' + target + ' 的本地快照');
  fs.unlinkSync(file);
  return { indexCode: target, message: '已删除 ' + target + ' 的本地快照' };
}

function indexNameOf(code) {
  const target = String(code || '').trim().toUpperCase();
  const map = config.DEFAULT_MAP || {};
  const hit = Object.keys(map).find((name) => String(map[name]).toUpperCase() === target);
  return hit || String(code || '').trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function lastValid(data) {
  let i = data.dates.length - 1;
  while (i >= 0 && data.close[i] == null) i--;
  return i >= 0 ? { index: i, date: data.dates[i], close: data.close[i] } : null;
}

function today() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function aliasKey(label) {
  const raw = String(label || '').trim();
  if (!raw) return '';
  if (SIGNAL_ALIAS[raw]) return SIGNAL_ALIAS[raw];
  const low = raw.toLowerCase();
  for (const k of Object.keys(SIGNAL_ALIAS)) {
    if (k.toLowerCase() === low) return SIGNAL_ALIAS[k];
  }
  return '';
}

function normalizeSignalIndicators(obj) {
  return config.normalizeIndicators(obj);
}

// 「名称 = 指标代码 | 指标参数(逗号分隔)」逐行解析；指标代码留空即停用该项
function parseSignalText(text) {
  const out = {};
  String(text || '').split(/\r?\n/).forEach((line) => {
    const t = line.trim();
    if (!t || t.charAt(0) === '#') return;
    const m = t.match(/^([^=:：]+)[=:：](.*)$/);
    if (!m) return;
    const key = aliasKey(m[1]);
    if (!key) return;
    const seg = m[2].split('|');
    const indicator = String(seg[0] || '').trim();
    const params = String(seg[1] || '')
      .split(/[,，]/)
      .map((p) => p.trim())
      .filter(Boolean);
    out[key] = { indicator, params };
  });
  return normalizeSignalIndicators(out);
}

function describeSignalText(indicators) {
  const src = normalizeSignalIndicators(indicators);
  return SIGNAL_ORDER.map((key) => {
    const it = src[key] || { indicator: '', params: [] };
    const line = it.indicator + (it.params && it.params.length ? ' | ' + it.params.join(',') : '');
    return SIGNAL_SPEC[key].label + ' = ' + line;
  }).join('\n');
}

function signalItems() {
  const cfg = config.load();
  const src = normalizeSignalIndicators(cfg.ifindSignalIndicators);
  const out = [];
  SIGNAL_ORDER.forEach((key) => {
    if (src[key] && src[key].indicator) {
      out.push({ key, label: SIGNAL_SPEC[key].label, indicator: src[key].indicator, params: src[key].params || [] });
    }
  });
  return out;
}

function signalStats(data) {
  const stats = {};
  SIGNAL_ORDER.forEach((key) => {
    const arr = (data.signals || {})[key];
    const spec = SIGNAL_SPEC[key];
    if (!Array.isArray(arr)) {
      stats[key] = { label: spec.label, count: 0, lastDate: null, lastValue: null };
      return;
    }
    let count = 0;
    let last = -1;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] != null) { count++; last = i; }
    }
    stats[key] = {
      label: spec.label,
      count,
      lastDate: last >= 0 ? data.dates[last] : null,
      lastValue: last >= 0 ? arr[last] : null,
    };
  });
  return stats;
}

// 每项信号的取数方式，供界面提示：ths_* 走日期序列，其余先试历史行情
const SIGNAL_NOTE = {
  sharpe: '指数夏普比率不支持日期序列模式，需基础函数逐日取，默认停用',
};

function signalSupport(indicators) {
  const src = normalizeSignalIndicators(indicators);
  const out = {};
  SIGNAL_ORDER.forEach((key) => {
    const it = src[key] || { indicator: '', params: [] };
    const indiparams = buildIndiParams(it.params);
    let mode = '停用';
    if (it.indicator) mode = isThsIndicator(it.indicator) ? '日期序列' : '历史行情优先';
    out[key] = {
      label: SIGNAL_SPEC[key].label,
      indicator: it.indicator,
      params: indiparams,
      mode,
      note: it.indicator ? '' : SIGNAL_NOTE[key] || '未配置指标代码，刷新时跳过',
    };
  });
  return out;
}

function providerOf(cfg) {
  return cfg.dcProvider === 'wind' ? 'wind' : 'ifind';
}

function status() {
  const cfg = config.load();
  const src = ifind.resolve();
  const provider = providerOf(cfg);
  const windSrc = wind.resolve();
  let data = null;
  try { data = readData(); } catch (e) { /* ignore */ }
  const last = data ? lastValid(data) : null;
  const dataIndexCode = data && data.meta ? String(data.meta.index || '') : '';
  const dataIndexName = data && data.meta ? String(data.meta.indexName || '') : '';
  const metaProvider = data && data.meta ? String(data.meta.provider || '') : '';
  const dataProvider = metaProvider === 'wind' ? 'wind' : (metaProvider === 'excel' ? 'excel' : 'ifind');
  const sameIndex = Boolean(dataIndexCode)
    && dataIndexCode.toUpperCase() === String(cfg.ifindIndexCode || '').toUpperCase();
  // Excel 导入的快照不依赖在线数据源，不需要按 provider 变化提示重建
  const needRebuild = !data || !dataIndexCode || !data.meta || !data.meta.historyFrom
    || (dataProvider !== 'excel' && (!sameIndex || dataProvider !== provider));
  const partial = Boolean(data && data.meta && data.meta.historyFrom === 'limited');
  return {
    baseUrl: src.baseUrl,
    baseFrom: src.baseFrom,
    accessTokenMasked: ifind.mask(src.accessToken),
    accessFrom: src.accessFrom,
    refreshTokenMasked: ifind.mask(src.refreshToken),
    refreshFrom: src.refreshFrom,
    skillDir: src.skillDir,
    dirFrom: src.skillFrom,
    tokenSet: Boolean(src.accessToken),
    provider,
    providerLabel: provider === 'wind' ? 'Wind MCP' : 'iFinD',
    dataProvider,
    dataProviderLabel: dataProvider === 'excel' ? 'Excel 导入' : (dataProvider === 'wind' ? 'Wind MCP' : 'iFinD'),
    importFileName: data && data.meta ? String(data.meta.fileName || '') : '',
    importCalendar: data && data.meta ? String(data.meta.calendar || '') : '',
    windUrl: windSrc.url,
    windKeyMasked: wind.mask(windSrc.key),
    windKeySet: Boolean(windSrc.key),
    canRefresh: provider === 'wind' ? Boolean(windSrc.key) : Boolean(src.accessToken || src.refreshToken),
    indexCode: cfg.ifindIndexCode,
    dataIndexCode,
    dataIndexName,
    historyFrom: data && data.meta ? data.meta.historyFrom : '',
    needRebuild,
    partial,
    closeIndicator: cfg.ifindCloseIndicator,
    signalIndicators: normalizeSignalIndicators(cfg.ifindSignalIndicators),
    signalText: describeSignalText(cfg.ifindSignalIndicators),
    signalSupport: signalSupport(cfg.ifindSignalIndicators),
    signalStats: data ? signalStats(data) : {},
    dataLastDate: last ? last.date : null,
    dataLastClose: last ? last.close : null,
    rows: data ? data.dates.length : 0,
  };
}

function serialOf(y, m, d) {
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / MS);
}

function parseDate(s) {
  const m = String(s || '').match(/(\d{4})\D?(\d{1,2})\D?(\d{1,2})/);
  if (!m) return 0;
  return serialOf(+m[1], +m[2], +m[3]);
}

// 序列号 → 'YYYY-MM-DD'（取数接口只接受日期字符串，不能直接传快照里的序列号）
function dateOf(serial) {
  const d = new Date(EPOCH + Number(serial) * MS);
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}

// 把 tables 转成 [{serial, value}]，数值超出区间或空值的忽略
function toRows(res, indicator, min, max) {
  const t = ifind.readTable(res, indicator);
  const out = [];
  for (let i = 0; i < t.dates.length; i++) {
    const serial = parseDate(t.dates[i]);
    if (!serial) continue;
    const raw = t.values[i];
    if (raw == null || raw === '' || raw === '--') continue;
    const v = Number(String(raw).replace(/,/g, ''));
    if (!isFinite(v) || v < min || v > max) continue;
    out.push({ serial, value: v });
  }
  return { code: t.code, rows: out };
}

function mergeClose(data, rows) {
  const index = new Map();
  data.dates.forEach((s, i) => index.set(s, i));
  let updated = 0;
  let appended = 0;
  rows.forEach((r) => {
    const i = index.get(r.serial);
    if (i == null) {
      data.dates.push(r.serial);
      data.close.push(r.close);
      index.set(r.serial, data.dates.length - 1);
      appended++;
    } else if (data.close[i] !== r.close) {
      data.close[i] = r.close;
      updated++;
    }
  });
  return { appended, updated };
}

// 若取回数值与快照量级差约 100 倍（百分数 vs 小数口径），按 100 倍对齐，避免新旧值混用
function alignScale(key, rows, data) {
  const arr = (data.signals || {})[key];
  if (!Array.isArray(arr) || !rows.length) return rows;
  const oldVals = [];
  for (let i = arr.length - 1; i >= 0 && oldVals.length < 250; i--) {
    if (arr[i] != null) oldVals.push(Math.abs(arr[i]));
  }
  if (!oldVals.length) return rows;
  const median = (list) => {
    const s = list.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] || 0;
  };
  const mo = median(oldVals);
  const mn = median(rows.map((r) => Math.abs(r.value)));
  if (!mo || !mn) return rows;
  const ratio = mn / mo;
  if (ratio > 50 && ratio < 200) {
    return rows.map((r) => ({ serial: r.serial, value: r.value / 100 }));
  }
  if (ratio > 0.005 && ratio < 0.02) {
    return rows.map((r) => ({ serial: r.serial, value: r.value * 100 }));
  }
  return rows;
}

// 信号只更新已存在的交易日，不新增行（避免出现无收盘价的空行）
function mergeSignal(data, key, rows) {
  if (!data.signals) data.signals = {};
  let arr = data.signals[key];
  if (!Array.isArray(arr)) arr = [];
  while (arr.length < data.dates.length) arr.push(null);
  const index = new Map();
  data.dates.forEach((s, i) => index.set(s, i));
  let updated = 0;
  rows.forEach((r) => {
    const i = index.get(r.serial);
    if (i == null) return;
    if (arr[i] !== r.value) { arr[i] = r.value; updated++; }
  });
  data.signals[key] = arr;
  return updated;
}

// 末尾连续无收盘价的行（Excel 里预置的未来日期）直接裁掉，保证明细与信号行数一致
function trimTail(data) {
  let i = data.dates.length - 1;
  while (i >= 0 && data.close[i] == null) i--;
  const keep = i + 1;
  if (keep >= data.dates.length) return 0;
  const drop = data.dates.length - keep;
  data.dates = data.dates.slice(0, keep);
  data.close = data.close.slice(0, keep);
  Object.keys(data.signals || {}).forEach((k) => {
    const arr = data.signals[k];
    if (Array.isArray(arr)) data.signals[k] = arr.slice(0, keep);
  });
  return drop;
}

function describe(added, updated, signals, skipped) {
  const parts = [`新增 ${added} 行、更新 ${updated} 行`];
  const done = Object.keys(signals || {});
  if (done.length) parts.push(`外部信号更新 ${done.length} 项`);
  if (skipped.length) parts.push(`跳过 ${skipped.join('、')}`);
  return parts.join('；');
}

// 同花顺 THS_DS 指标（指数估值/风险口径）只能走日期序列，不能先试历史行情
function isThsIndicator(indicator) {
  return /^ths_/i.test(String(indicator || '').trim());
}

// THS_DS 的 indiparams 第一位是日期槽（FD0），必须用空串占位，业务参数按模板顺序后置；
// 无参指标直接传空数组，否则参数会整体左移导致 -4210 / 全 null
function buildIndiParams(params) {
  const list = Array.isArray(params) ? params.map((p) => String(p)) : [];
  return list.length ? [''].concat(list) : [];
}

function friendlyError(indicator, indiparams, err) {
  const msg = String((err && err.message) || err || '');
  if (/-4210/.test(msg)) {
    return indicator + ' 的日期序列参数不匹配：请用 get_indicator_params --func-name 日期序列 核对，当前参数为 [' + indiparams.join(',') + ']';
  }
  if (/-1302|-1305|鉴权失败/.test(msg)) {
    return 'iFinD 令牌无效或已过期：请在「数据源」重新保存 access_token，或用 refresh_token 换新';
  }
  if (/不支持日期序列/.test(msg)) {
    return indicator + ' 不支持日期序列模式，请改用基础函数口径或留空停用该项';
  }
  return msg.slice(0, 160);
}

// 单个指标取数：ths_* 指数指标走日期序列；行情类指标优先历史行情，失败再退日期序列
async function fetchRows(code, indicator, params, startdate, enddate, min, max, opts) {
  if (!isThsIndicator(indicator)) {
    try {
      const res = await ifind.historyData({
        codes: code,
        indicators: indicator,
        startdate,
        enddate,
      });
      const parsed = toRows(res, indicator, min, max);
      if (parsed.rows.length) return parsed.rows;
      // 收盘价这类行情指标没有日期序列口径，空结果就是区间内无交易日，不能退到日期序列
      if (opts && opts.seriesFallback === false) return [];
    } catch (e) {
      if (/鉴权失败|无法连接/.test(String(e.message || '')) || isAuthorityLimit(e.message)) throw e;
    }
  }
  const indiparams = buildIndiParams(params);
  try {
    const res = await ifind.dateSequence({
      codes: code,
      startdate,
      enddate,
      functionpara: { Interval: 'D', Days: 'Tradedays', Fill: 'Previous' },
      indipara: [{ indicator, indiparams }],
    });
    return toRows(res, indicator, min, max).rows;
  } catch (e) {
    if (/鉴权失败|无法连接/.test(String(e.message || ''))) throw e;
    throw new Error(friendlyError(indicator, indiparams, e));
  }
}

// iFinD 单次请求最多返回约 1212 个交易日，长区间需按日期向前分段续取
const MAX_CHUNKS = 80;

// 试用账号/权限不足时 iFinD 返回 -4309：只能取最近一段，不能继续向前补
function isAuthorityLimit(msg) {
  return /-4309|authority limited|trial account/i.test(String(msg || ''));
}

async function fetchAll(code, indicator, params, startdate, enddate, min, max, opts) {
  const startSerial = parseDate(startdate);
  const all = new Map();
  let cursorEnd = enddate;
  let earliestSeen = Infinity;
  let limited = false;
  for (let i = 0; i < MAX_CHUNKS; i++) {
    let rows;
    try {
      rows = await fetchRows(code, indicator, params, startdate, cursorEnd, min, max, opts);
    } catch (e) {
      // 已取到最近一段后，再往前被权限拦截：保留已取到的数据并标记为部分区间
      if (i > 0 && isAuthorityLimit(e.message)) { limited = true; break; }
      throw e;
    }
    if (!rows.length) {
      if (i === 0 || !isFinite(earliestSeen)) break;
      // 边界确认：再往前探一年，能取到就继续补，权限拦截则标记为部分区间，空则视为已到最早数据
      const probeEnd = dateOf(earliestSeen - 1);
      const probeStart = dateOf(Math.max(startSerial, earliestSeen - 366));
      let probe;
      try {
        probe = await fetchRows(code, indicator, params, probeStart, probeEnd, min, max, opts);
      } catch (e) {
        if (isAuthorityLimit(e.message)) { limited = true; break; }
        throw e;
      }
      if (!probe.length) break;
      probe.forEach((r) => {
        if (r.serial < earliestSeen) earliestSeen = r.serial;
        all.set(r.serial, r.value);
      });
      const nextEnd = dateOf(earliestSeen - 1);
      if (nextEnd >= cursorEnd) break;
      cursorEnd = nextEnd;
      await sleep(300);
      continue;
    }
    let earliest = Infinity;
    rows.forEach((r) => {
      if (r.serial < earliest) earliest = r.serial;
      all.set(r.serial, r.value);
    });
    if (!isFinite(earliest)) break;
    if (earliest < earliestSeen) earliestSeen = earliest;
    if (earliest <= startSerial) break;
    const nextEnd = dateOf(earliest - 1);
    if (nextEnd >= cursorEnd) break;
    cursorEnd = nextEnd;
    await sleep(300);
  }
  return {
    limited,
    rows: Array.from(all.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([serial, value]) => ({ serial, value })),
  };
}

function sortByDate(data) {
  const order = data.dates.map((s, i) => i).sort((a, b) => data.dates[a] - data.dates[b]);
  data.dates = order.map((i) => data.dates[i]);
  data.close = order.map((i) => data.close[i]);
  Object.keys(data.signals || {}).forEach((k) => {
    const arr = data.signals[k];
    if (Array.isArray(arr)) data.signals[k] = order.map((i) => (arr[i] == null ? null : arr[i]));
  });
}

// Wind 没有日频估值序列：同指数重建时把旧快照里的信号按日期搬过来，避免历史估值丢失
function carrySignals(prev, data) {
  const moved = [];
  if (!prev || !Array.isArray(prev.dates) || !prev.signals) return moved;
  const index = new Map();
  data.dates.forEach((s, i) => index.set(s, i));
  SIGNAL_ORDER.forEach((key) => {
    const old = prev.signals[key];
    if (!Array.isArray(old)) return;
    const arr = new Array(data.dates.length).fill(null);
    let count = 0;
    prev.dates.forEach((s, i) => {
      const j = index.get(s);
      if (j != null && old[i] != null) { arr[j] = old[i]; count++; }
    });
    if (count) { data.signals[key] = arr; moved.push(SIGNAL_SPEC[key].label + ' ' + count + ' 点'); }
  });
  return moved;
}

async function refreshIfind() {
  const src = ifind.resolve();
  if (!src.accessToken && !src.refreshToken) {
    throw new Error('iFinD 未配置令牌：请在数据中心「数据源」里填写 access_token 或 refresh_token 并保存');
  }
  const cfg = config.load();
  const indexCode = String(cfg.ifindIndexCode || '').trim() || config.DEFAULT_IFIND_INDEX;
  const closeIndicator = String(cfg.ifindCloseIndicator || '').trim() || config.DEFAULT_IFIND_CLOSE_INDICATOR;

  const prev = readData();
  const prevMeta = prev.meta || {};
  const prevCode = String(prevMeta.index || '').trim();
  const sameIndex = !prevCode || prevCode.toUpperCase() === indexCode.toUpperCase();
  const hasRows = Array.isArray(prev.dates) && prev.dates.length > 0;
  // 换指数、切换取数来源、旧快照不是全历史、或快照为空时整份重建；否则只按末日增量补齐
  const rebuild = !sameIndex || prevMeta.provider === 'wind' || prevMeta.historyFrom !== 'inception' || !hasRows;

  if (rebuild && hasRows) {
    try { fs.writeFileSync(backupPath(prevCode || indexCode), JSON.stringify(prev), 'utf8'); } catch (e) { /* 备份失败不阻断取数 */ }
  }

  const data = rebuild
    ? { dates: [], close: [], signals: {}, meta: { source: 'iFinD', index: indexCode, indexName: indexNameOf(indexCode), historyFrom: 'inception' } }
    : prev;

  const last = rebuild ? null : lastValid(data);
  const startdate = rebuild ? HISTORY_START : (last ? dateOf(last.date) : HISTORY_START);
  const enddate = today();

  const closeRes = await fetchAll(indexCode, closeIndicator, [], startdate, enddate, 1, 1000000, { seriesFallback: false });
  const closeRows = closeRes.rows.map((r) => ({ serial: r.serial, close: r.value }));
  if (!closeRows.length) {
    throw new Error('iFinD 已返回，但未取到 ' + indexCode + ' 的 ' + closeIndicator + ' 数据：请检查指数代码与指标代码');
  }
  let limited = closeRes.limited;

  // 账号权限只覆盖最近一段时，不要用更短的区间覆盖原快照
  if (rebuild && hasRows && sameIndex && closeRows[0].serial > prev.dates[0]) {
    throw new Error('iFinD 当前账号权限仅返回 ' + dateOf(closeRows[0].serial) + ' 之后的数据，未覆盖原快照起始日 ' +
      dateOf(prev.dates[0]) + '；为避免缩短历史区间，本次未覆盖原快照。请更换有全历史权限的 access_token 后重试。');
  }

  const { appended, updated } = mergeClose(data, closeRows);

  // 日期保持升序，信号按日期对齐
  sortByDate(data);

  // 外部信号逐项取数：单项失败只跳过，不影响收盘价与其余信号
  const signals = {};
  const skipped = [];
  const list = signalItems();
  for (let k = 0; k < list.length; k++) {
    const item = list[k];
    const spec = SIGNAL_SPEC[item.key];
    try {
      const res = await fetchAll(indexCode, item.indicator, item.params, startdate, enddate, spec.min, spec.max);
      if (res.limited) limited = true;
      const srows = alignScale(item.key, res.rows, data);
      if (!srows.length) {
        skipped.push(item.label + '（未取到数值）');
        continue;
      }
      signals[item.key] = mergeSignal(data, item.key, srows);
    } catch (e) {
      skipped.push(item.label + '（' + String(e.message || e).slice(0, 100) + '）');
    }
    if (k < list.length - 1) await sleep(550);
  }

  trimTail(data);
  const tail = lastValid(data);
  const firstSerial = data.dates.length ? data.dates[0] : null;
  const name = indexNameOf(indexCode);
  data.meta = Object.assign({}, data.meta, {
    title: name + ' 定投测算模型',
    index: indexCode,
    indexName: name,
    source: 'iFinD',
    provider: 'ifind',
    historyFrom: limited ? 'limited' : 'inception',
    startSerial: firstSerial,
    endSerial: tail ? tail.date : null,
    rows: data.dates.length,
    updatedAt: new Date().toISOString(),
    lastDate: tail ? tail.date : null,
    lastClose: tail ? tail.close : null,
    note: '收盘价与外部信号由 iFinD 官方 API 取数并保存为本地快照；无令牌或接口失败时可离线测算。',
  });
  fs.writeFileSync(DATA_FILE, JSON.stringify(data), 'utf8');
  saveSnapshot(data);
  return {
    added: appended,
    updated,
    signals,
    skipped,
    rebuilt: rebuild,
    limited,
    indexCode,
    indexName: name,
    firstDate: firstSerial ? dateOf(firstSerial) : null,
    lastDate: tail ? dateOf(tail.date) : null,
    lastClose: tail ? tail.close : null,
    rows: data.dates.length,
    message: (rebuild ? '已按 ' + name + '（' + indexCode + '）' +
      (limited ? '重建：iFinD 账号权限仅返回最近一段，未覆盖成立以来' : '全历史重建') + '；' : '') +
      describe(appended, updated, signals, skipped),
  };
}

// Wind MCP 取数：一次调用即可拿到指数自基日以来的全部日线收盘价
async function refreshWind() {
  const src = wind.resolve();
  if (!src.key) {
    throw new Error('Wind MCP 未配置 API Key：请在数据中心「数据源」里填写 API Key 并保存');
  }
  const cfg = config.load();
  const indexCode = String(cfg.ifindIndexCode || '').trim() || config.DEFAULT_IFIND_INDEX;

  const prev = readData();
  const prevMeta = prev.meta || {};
  const prevCode = String(prevMeta.index || '').trim();
  const sameIndex = !prevCode || prevCode.toUpperCase() === indexCode.toUpperCase();
  const hasRows = Array.isArray(prev.dates) && prev.dates.length > 0;
  // 换指数、从 iFinD 切换到 Wind、旧快照非全历史或为空时整份重建
  const rebuild = !sameIndex || prevMeta.provider !== 'wind' || prevMeta.historyFrom !== 'inception' || !hasRows;

  if (rebuild && hasRows) {
    try { fs.writeFileSync(backupPath(prevCode || indexCode), JSON.stringify(prev), 'utf8'); } catch (e) { /* 备份失败不阻断取数 */ }
  }

  const data = rebuild ? { dates: [], close: [], signals: {}, meta: {} } : prev;
  const last = rebuild ? null : lastValid(data);
  const beginDate = rebuild ? HISTORY_START : (last ? dateOf(last.date) : HISTORY_START);
  const rows = await wind.indexKline(indexCode, beginDate, today());
  if (!rows.length) {
    throw new Error('Wind MCP 已返回，但未取到 ' + indexCode + ' 的日线收盘价：请检查指数代码（如 000905.SH）');
  }
  // 新数据比原快照更短时不覆盖，避免历史区间被意外缩短
  if (rebuild && hasRows && sameIndex && rows[0].serial > prev.dates[0]) {
    throw new Error('Wind 返回的最早日期为 ' + dateOf(rows[0].serial) + '，未覆盖原快照起始日 ' +
      dateOf(prev.dates[0]) + '；为避免缩短历史区间，本次未覆盖原快照。');
  }

  const { appended, updated } = mergeClose(data, rows);
  sortByDate(data);
  // 估值等信号 Wind 没有日频口径：同指数重建时沿用旧快照
  const carried = rebuild && sameIndex ? carrySignals(prev, data) : [];
  trimTail(data);

  const tail = lastValid(data);
  const name = indexNameOf(indexCode);
  data.meta = Object.assign({}, data.meta, {
    title: name + ' 定投测算模型',
    index: indexCode,
    indexName: name,
    source: 'Wind MCP',
    provider: 'wind',
    historyFrom: 'inception',
    signalsFrom: carried.length ? '上一份快照' : '',
    startSerial: data.dates.length ? data.dates[0] : null,
    endSerial: tail ? tail.date : null,
    rows: data.dates.length,
    updatedAt: new Date().toISOString(),
    lastDate: tail ? tail.date : null,
    lastClose: tail ? tail.close : null,
    note: '收盘价由 Wind MCP 取数并保存为本地快照；Wind 不提供指数日频估值序列，估值信号沿用上一份快照，需要更新估值请在数据源切到 iFinD 刷新。',
  });
  fs.writeFileSync(DATA_FILE, JSON.stringify(data), 'utf8');
  saveSnapshot(data);

  const parts = ['新增 ' + appended + ' 行、更新 ' + updated + ' 行'];
  if (carried.length) parts.push('估值信号沿用上一份快照（' + carried.join('、') + '）');
  else parts.push('Wind 不提供日频估值，估值信号需切到 iFinD 刷新');
  return {
    added: appended,
    updated,
    signals: carried.length,
    skipped: [],
    rebuilt: rebuild,
    limited: false,
    indexCode,
    indexName: name,
    firstDate: data.dates.length ? dateOf(data.dates[0]) : null,
    lastDate: tail ? dateOf(tail.date) : null,
    lastClose: tail ? tail.close : null,
    rows: data.dates.length,
    message: (rebuild ? '已按 ' + name + '（' + indexCode + '）用 Wind MCP 全历史重建；' : '') + parts.join('；'),
  };
}

async function refresh() {
  const cfg = config.load();
  return providerOf(cfg) === 'wind' ? refreshWind() : refreshIfind();
}

/* ---------- 从用户上传的 Excel 测算表导入 ---------- */

function isWeekend(serial) {
  const w = new Date(EPOCH + Number(serial) * MS).getUTCDay();
  return w === 0 || w === 6;
}

function cellNumber(cell) {
  if (!cell || cell.v == null || cell.v === '') return null;
  const n = Number(String(cell.v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

// 日期列存的是 Excel 序列号，落在合理区间才当作日期
function cellSerial(cell) {
  const n = cellNumber(cell);
  if (n == null || n < 20000 || n > 80000) return null;
  return Math.round(n);
}

function headerOf(rows) {
  const head = (rows && rows[0]) || {};
  const out = {};
  Object.keys(head).forEach((ci) => {
    const text = String(head[ci] && head[ci].v != null ? head[ci].v : '').trim();
    if (text) out[Number(ci)] = text;
  });
  return out;
}

function pickCol(headers, re, fallback) {
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (re.test(headers[keys[i]])) return Number(keys[i]);
  }
  return fallback;
}

// 「收盘价数据」：日期列 + 收盘价列（优先 iFinD 自动更新列，空值用静态快照列兜底）
function readPriceSheet(rows) {
  const headers = headerOf(rows);
  const dateCol = pickCol(headers, /日期/, 1);
  let closeCol = pickCol(headers, /自动更新/, -1);
  if (closeCol < 0) closeCol = pickCol(headers, /收盘价/, 0);
  const staticCol = pickCol(headers, /静态|快照/, -1);
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const serial = cellSerial(row[dateCol]);
    if (!serial) continue;
    let close = cellNumber(row[closeCol]);
    if (close == null && staticCol >= 0) close = cellNumber(row[staticCol]);
    if (close == null || close <= 0) continue;
    out.push({ serial, close });
  }
  return out;
}

// Excel 里已是 iFinD 算好的成品值，这里只用宽区间防串列，不能像在线取数那样卡死小值（如股息率低于 1%）
const IMPORT_RANGE = {
  pe: [0.01, 10000],
  pb: [0.001, 1000],
  erp: [-100, 1000],
  div: [0, 100],
  sharpe: [-100, 100],
};

// 「外部信号」：按表头把各列映射到 pe/pb/erp/div/sharpe，返回 日期 -> 信号
function readSignalSheet(rows) {
  const headers = headerOf(rows);
  const dateCol = pickCol(headers, /日期/, 0);
  const cols = {};
  Object.keys(headers).forEach((ci) => {
    const key = aliasKey(headers[ci]);
    if (key) cols[Number(ci)] = key;
  });
  const map = new Map();
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const serial = cellSerial(row[dateCol]);
    if (!serial) continue;
    const rec = {};
    let any = false;
    Object.keys(cols).forEach((ci) => {
      const key = cols[ci];
      const v = cellNumber(row[Number(ci)]);
      const range = IMPORT_RANGE[key];
      if (v == null || v < range[0] || v > range[1]) return;
      rec[key] = v;
      any = true;
    });
    if (any) map.set(serial, rec);
  }
  return map;
}

// 指数代码优先从公式里取（最可靠），名称从「参数与结果」表头取，文件名兜底
const CODE_IN_FORMULA = /["']([0-9]{6}\.[A-Z]{2})["']/i;

function codeFromSheet(rows) {
  if (!rows) return '';
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const keys = Object.keys(row);
    for (let j = 0; j < keys.length; j++) {
      const f = row[keys[j]] && row[keys[j]].f;
      if (!f) continue;
      const m = CODE_IN_FORMULA.exec(f);
      if (m) return m[1].toUpperCase();
    }
  }
  return '';
}

function nameFromBook(parRows, fileName) {
  if (parRows) {
    const a2 = parRows[1] && parRows[1][0] ? String(parRows[1][0].v || '') : '';
    const m = /标的[:：]\s*([^（(｜|]+)/.exec(a2);
    if (m && m[1].trim()) return m[1].trim();
    const a1 = parRows[0] && parRows[0][0] ? String(parRows[0][0].v || '') : '';
    const n = a1.replace(/指数.*$/, '').trim();
    if (n) return n;
  }
  return String(fileName || '')
    .replace(/\.xlsx?$/i, '')
    .replace(/定投测算模型.*$/, '')
    .replace(/[-_\s]+$/, '')
    .trim();
}

// 交易日历：Wind 最独立可靠，优先用它；拿不到才退回旧快照（Excel 来源的快照不能自证日历）
async function resolveCalendar(code, prev) {
  const src = wind.resolve();
  if (src.key) {
    try {
      const rows = await wind.indexKline(code, HISTORY_START, today());
      if (rows.length > 250) {
        const serials = rows.map((r) => r.serial);
        return { set: new Set(serials), max: Math.max.apply(null, serials), from: 'Wind MCP 交易日历（' + rows.length + ' 个交易日）' };
      }
    } catch (e) { /* 日历失败不阻断导入，继续尝试旧快照 */ }
  }
  const prevCode = prev && prev.meta ? String(prev.meta.index || '').trim() : '';
  const prevProvider = prev && prev.meta ? String(prev.meta.provider || '') : '';
  if (prevProvider !== 'excel' && prevCode && prevCode.toUpperCase() === code.toUpperCase()
    && prev && Array.isArray(prev.dates) && prev.dates.length) {
    return { set: new Set(prev.dates), max: Math.max.apply(null, prev.dates), from: '现有快照（' + prev.dates.length + ' 个交易日）' };
  }
  return null;
}

async function importWorkbook(buffer, fileName) {
  const wb = await xlsx.open(buffer);
  const priceRows = await wb.rows('收盘价数据');
  if (!priceRows) throw new Error('未找到「收盘价数据」工作表：请确认上传的是定投测算模型文件');
  const sigRows = await wb.rows('外部信号');
  const parRows = await wb.rows('参数与结果');

  const prices = readPriceSheet(priceRows);
  if (!prices.length) throw new Error('「收盘价数据」里没有读到任何收盘价，请先在 Excel 里刷新后再上传');

  const sigMap = sigRows ? readSignalSheet(sigRows) : new Map();

  let code = codeFromSheet(sigRows) || codeFromSheet(priceRows);
  if (!code && parRows) {
    const a2 = parRows[1] && parRows[1][0] ? String(parRows[1][0].v || '') : '';
    const m = /(\d{6}\.[A-Z]{2})/i.exec(a2);
    if (m) code = m[1].toUpperCase();
  }
  if (!code) throw new Error('没能识别出指数代码：「外部信号」表的公式里应含 000905.SH 这类代码');
  const name = nameFromBook(parRows, fileName) || indexNameOf(code);

  const prev = readData();
  const cal = await resolveCalendar(code, prev);
  const todaySerial = parseDate(today());

  prices.sort((a, b) => a.serial - b.serial);
  const seen = new Set();
  const dates = [];
  const close = [];
  const dropped = { future: 0, weekend: 0, offCalendar: 0, duplicate: 0 };
  prices.forEach((p) => {
    if (p.serial > todaySerial) { dropped.future++; return; }
    if (seen.has(p.serial)) { dropped.duplicate++; return; }
    if (isWeekend(p.serial)) { dropped.weekend++; return; }
    // 快照覆盖区间内的非周末行若不在交易日历里，视为节假日休市
    if (cal && p.serial <= cal.max && !cal.set.has(p.serial)) { dropped.offCalendar++; return; }
    seen.add(p.serial);
    dates.push(p.serial);
    close.push(p.close);
  });
  if (dates.length < 30) {
    throw new Error('剔除未来日期与非交易日后只剩 ' + dates.length + ' 行，数据不足，请检查 Excel 日期列');
  }

  const signals = {};
  const signalCount = {};
  SIGNAL_ORDER.forEach((key) => {
    const arr = new Array(dates.length).fill(null);
    let count = 0;
    for (let i = 0; i < dates.length; i++) {
      const rec = sigMap.get(dates[i]);
      if (rec && rec[key] != null) { arr[i] = rec[key]; count++; }
    }
    // 夏普：Excel 起步样本不足会返回 0，把开头连续的 0 当作无值
    if (key === 'sharpe') {
      let i = 0;
      while (i < arr.length && (arr[i] == null || Math.abs(arr[i]) < 1e-12)) { arr[i] = null; i++; }
      count = 0;
      for (let j = 0; j < arr.length; j++) if (arr[j] != null) count++;
    }
    signals[key] = arr;
    signalCount[key] = count;
  });

  const last = dates.length - 1;
  const data = {
    dates,
    close,
    signals,
    meta: {
      title: name + ' 定投测算模型',
      index: code,
      indexName: name,
      source: 'Excel 导入',
      provider: 'excel',
      historyFrom: 'inception',
      fileName: String(fileName || ''),
      calendar: cal ? cal.from : '仅剔除周末（未校验节假日）',
      importedAt: new Date().toISOString(),
      startSerial: dates[0],
      endSerial: dates[last],
      rows: dates.length,
      lastDate: dates[last],
      lastClose: close[last],
      note: '数据来自用户上传的定投测算模型 Excel；已剔除未来日期、周末与非交易日，未做任何数值改写。',
    },
  };

  if (prev && Array.isArray(prev.dates) && prev.dates.length) {
    try {
      const prevCode = prev.meta && prev.meta.index ? String(prev.meta.index) : code;
      fs.writeFileSync(backupPath(prevCode), JSON.stringify(prev), 'utf8');
    } catch (e) { /* 备份失败不阻断导入 */ }
  }
  fs.writeFileSync(DATA_FILE, JSON.stringify(data), 'utf8');
  saveSnapshot(data);
  // 导入的是哪个指数，就把它记为当前指数，避免之后点「刷新行情」抓错标的
  try { config.save({ ifindIndexCode: code }); } catch (e) { /* 配置写入失败不影响导入结果 */ }

  const warnings = [];
  if (!cal) warnings.push('未取到交易日历，本次只剔除了周末，节假日休市行可能仍在表里');
  if (!signalCount.pe) warnings.push('没有读到 PE(TTM) 列，估值分位定投会退化为定额定投');
  if (!signalCount.sharpe) warnings.push('没有读到有效的夏普比率，夏普信号不可用');

  const detail = [
    '保留 ' + dates.length + ' 个交易日',
    dropped.future ? '忽略未来日期 ' + dropped.future + ' 行' : '',
    dropped.weekend ? '剔除周末 ' + dropped.weekend + ' 行' : '',
    dropped.offCalendar ? '剔除节假日 ' + dropped.offCalendar + ' 行' : '',
  ].filter(Boolean).join('、');

  return {
    indexCode: code,
    indexName: name,
    rows: dates.length,
    firstDate: dateOf(dates[0]),
    lastDate: dateOf(dates[last]),
    lastClose: close[last],
    dropped,
    signalCount,
    calendar: cal ? cal.from : '',
    warnings,
    message: name + '（' + code + '）已导入：' + detail,
  };
}

async function test() {
  const cfg = config.load();
  if (providerOf(cfg) === 'wind') {
    const indexCode = String(cfg.ifindIndexCode || '').trim() || config.DEFAULT_IFIND_INDEX;
    const r = await wind.test(indexCode);
    return {
      provider: 'wind',
      url: r.url,
      sample: {
        code: r.code,
        indicator: 'Wind get_index_kline',
        rows: r.rows,
        firstDate: r.firstDate,
        lastDate: r.lastDate,
        lastClose: r.lastClose,
      },
    };
  }
  const r = await ifind.test();
  return Object.assign({ provider: 'ifind' }, r);
}

module.exports = {
  status,
  refresh,
  test,
  importWorkbook,
  listSnapshots,
  activateSnapshot,
  deleteSnapshot,
  saveSnapshot,
  parseSignalText,
  describeSignalText,
  normalizeSignalIndicators,
  DATA_FILE,
};
