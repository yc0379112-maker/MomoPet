// 数据中心 · 组合测算数据（多标的收盘价 Excel 导入，第 1 列日期、其余列各一个标的）
const fs = require('fs');
const path = require('path');
const xlsx = require('./xlsx');

const DATA_FILE = path.join(require('./root').ROOT, 'public', 'atelier', 'portfolio-data.json');
const MS = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);

const DATE_RE = /日期|时间|交易日|date|DATE/;
const NAME_SUFFIX = /(收盘价|收盘点位|收盘|close|price|价格|净值)$/i;
const CODE_RE = /([0-9]{6}\.[A-Za-z]{2})/;

function serialOf(y, m, d) {
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / MS);
}

function parseDate(s) {
  const m = String(s || '').match(/(\d{4})\D?(\d{1,2})\D?(\d{1,2})/);
  if (!m) return 0;
  return serialOf(+m[1], +m[2], +m[3]);
}

function dateOf(serial) {
  const d = new Date(EPOCH + Number(serial) * MS);
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}

function today() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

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

// 「科创综指收盘价」→「科创综指」；带代码的「沪深300(000300.SH)」保留原名
function cleanName(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  return raw.replace(NAME_SUFFIX, '').replace(/[（(]\s*[)）]\s*$/, '').trim() || raw;
}

function codeOf(text) {
  const m = CODE_RE.exec(String(text || ''));
  return m ? m[1].toUpperCase() : '';
}

// 逐表探测：表头里要有日期列、且至少还有一列数值列
async function pickSheet(wb) {
  const names = (wb && wb.names) || [];
  const preferred = ['收盘价数据', 'Sheet1'];
  const order = names
    .filter((n) => preferred.indexOf(n) >= 0)
    .sort((a, b) => preferred.indexOf(a) - preferred.indexOf(b))
    .concat(names.filter((n) => preferred.indexOf(n) < 0));
  for (let k = 0; k < order.length; k++) {
    const rows = await wb.rows(order[k]);
    if (!rows || rows.length < 5) continue;
    const headers = headerOf(rows);
    const dateCol = pickCol(headers, DATE_RE, -1);
    if (dateCol < 0) continue;
    const cols = Object.keys(headers).map(Number).filter((ci) => ci !== dateCol);
    if (!cols.length) continue;
    return { name: order[k], rows, headers, dateCol, cols };
  }
  return null;
}

function readData() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

async function importWorkbook(buffer, fileName, targetFile) {
  const wb = await xlsx.open(buffer);
  const sheet = await pickSheet(wb);
  if (!sheet) {
    throw new Error('没找到可用的工作表：请在表格第一行写上「日期」和至少一个标的的收盘价列名');
  }

  const used = [];
  sheet.cols.forEach((ci) => {
    const label = sheet.headers[ci];
    if (DATE_RE.test(label)) return;
    const map = new Map();
    for (let i = 1; i < sheet.rows.length; i++) {
      const row = sheet.rows[i];
      if (!row) continue;
      const serial = cellSerial(row[sheet.dateCol]);
      if (!serial) continue;
      const v = cellNumber(row[ci]);
      if (v == null || !(v > 0) || v > 1e8) continue;
      if (!map.has(serial)) map.set(serial, v);
    }
    if (map.size < 30) return;
    used.push({ name: cleanName(label) || ('标的' + (used.length + 1)), code: codeOf(label), map });
  });
  if (!used.length) throw new Error('除日期列外没有读到有效的收盘价：请检查各标的列是否为数值');
  if (used.length > 20) throw new Error('识别到 ' + used.length + ' 个标的列，超过 20 个，请精简后再上传');

  const serials = new Set();
  used.forEach((u) => u.map.forEach((v, s) => serials.add(s)));
  const all = Array.from(serials).sort((a, b) => a - b);

  const todaySerial = parseDate(today());
  const dropped = { future: 0, weekend: 0, duplicate: 0, flat: 0, empty: 0, leading: 0 };
  const rows = [];
  const prev = [];
  all.forEach((serial) => {
    if (serial > todaySerial) { dropped.future++; return; }
    if (isWeekend(serial)) { dropped.weekend++; return; }
    const vals = used.map((u) => (u.map.has(serial) ? u.map.get(serial) : null));
    if (vals.every((v) => v == null)) { dropped.empty++; return; }
    // 日历表里非交易日常按前一交易日收盘价补齐：所有标的都不动时视为休市行
    if (prev.length && vals.every((v, i) => v == null || prev[i] === v)) { dropped.flat++; return; }
    rows.push({ serial, vals });
    for (let i = 0; i < vals.length; i++) if (vals[i] != null) prev[i] = vals[i];
  });

  // 个别标的当日停牌/缺价时沿用上一有效收盘价
  const filled = used.map(() => new Array(rows.length).fill(null));
  const carry = used.map(() => null);
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < used.length; j++) {
      const v = rows[i].vals[j];
      if (v != null) carry[j] = v;
      filled[j][i] = carry[j];
    }
  }
  let start = 0;
  while (start < rows.length && filled.some((arr) => arr[start] == null)) start++;
  dropped.leading = start;

  const dates = rows.slice(start).map((r) => r.serial);
  if (dates.length < 30) {
    throw new Error('清洗后只剩 ' + dates.length + ' 行有效数据，至少要 30 行才能测算，请检查日期列与收盘价列');
  }

  const series = used.map((u, j) => {
    const values = filled[j].slice(start);
    const first = values[0];
    const last = values[values.length - 1];
    return {
      name: u.name,
      code: u.code,
      values,
      first,
      last,
      change: first > 0 ? last / first - 1 : 0,
    };
  });

  const warnings = [];
  if (dropped.flat) warnings.push('识别出 ' + dropped.flat + ' 行所有标的收盘价都与前一交易日相同，按休市补齐处理，已剔除');
  if (dropped.leading) warnings.push('开头有 ' + dropped.leading + ' 行部分标的缺价，已截掉');
  if (used.length < 2) warnings.push('只识别到 1 个标的，组合测算至少要 2 个标的才有配比意义');

  const last = dates.length - 1;
  const title = series.map((s) => s.name).join(' + ') + ' 组合';
  const data = {
    dates,
    series,
    meta: {
      title,
      fileName: String(fileName || ''),
      sheet: sheet.name,
      source: 'Excel 导入',
      importedAt: new Date().toISOString(),
      startSerial: dates[0],
      endSerial: dates[last],
      rows: dates.length,
      instruments: series.map((s) => s.name),
      dropped,
      warnings,
      note: '数据来自用户上传的组合测算 Excel；已剔除未来日期、周末与重复日期，缺价按前一交易日收盘价补齐，未做任何数值改写。',
    },
  };

  const outputFile = targetFile || DATA_FILE;
  try { fs.mkdirSync(path.dirname(outputFile), { recursive: true }); } catch (e) { /* 目录已存在 */ }
  fs.writeFileSync(outputFile, JSON.stringify(data), 'utf8');

  const detail = [
    '保留 ' + dates.length + ' 个交易日',
    dropped.future ? '忽略未来日期 ' + dropped.future + ' 行' : '',
    dropped.weekend ? '剔除周末 ' + dropped.weekend + ' 行' : '',
    dropped.flat ? '剔除休市补齐 ' + dropped.flat + ' 行' : '',
  ].filter(Boolean).join('、');

  return {
    rows: dates.length,
    instruments: series.map((s) => s.name),
    firstDate: dateOf(dates[0]),
    lastDate: dateOf(dates[last]),
    dropped,
    warnings,
    message: title + ' 已导入（' + series.length + ' 个标的）：' + detail,
  };
}

function status() {
  let data = null;
  try { data = readData(); } catch (e) { return { loaded: false, rows: 0, instruments: [] }; }
  const dates = Array.isArray(data.dates) ? data.dates : [];
  const series = Array.isArray(data.series) ? data.series : [];
  const last = dates.length - 1;
  return {
    loaded: dates.length > 0,
    rows: dates.length,
    sheet: (data.meta && data.meta.sheet) || '',
    fileName: (data.meta && data.meta.fileName) || '',
    importedAt: (data.meta && data.meta.importedAt) || '',
    firstDate: dates.length ? dateOf(dates[0]) : null,
    lastDate: dates.length ? dateOf(dates[last]) : null,
    instruments: series.map((s) => ({
      name: s.name,
      code: s.code || '',
      first: s.first,
      last: s.last,
      change: s.change,
    })),
    warnings: (data.meta && data.meta.warnings) || [],
  };
}

module.exports = {
  status,
  readData,
  importWorkbook,
  DATA_FILE,
  dateOf,
};
