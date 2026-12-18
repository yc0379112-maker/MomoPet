// 数据中心 · 反弹测算：单标的收盘价 Excel 导入 + 回撤区间识别
// 复用 portfolio 的导入逻辑（表头解析、清洗、落盘），但落盘到独立文件 rebound-data.json，
// 这样反弹测算和组合测算各自维护一份数据，互不污染。
const fs = require('fs');
const path = require('path');
const PF = require('./portfolio');

const DATA_FILE = path.join(require('./root').ROOT, 'public', 'atelier', 'rebound-data.json');

function readData() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

async function importWorkbook(buffer, fileName) {
  const r = await PF.importWorkbook(buffer, fileName, DATA_FILE);
  const pfData = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));

  const warnings = r.warnings.filter((w) => w.indexOf('组合测算至少') < 0);
  const reboundData = {
    dates: pfData.dates,
    series: pfData.series,
    meta: {
      ...pfData.meta,
      title: (pfData.series[0] && pfData.series[0].name) || '反弹测算',
      warnings,
      note: '数据来自用户上传的反弹测算 Excel；已剔除未来日期、周末与重复日期，缺价按前一交易日收盘价补齐，未做任何数值改写。默认对第一列收盘价做主分析。',
    },
  };

  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(reboundData), 'utf8');

  return {
    rows: r.rows,
    instruments: r.instruments,
    firstDate: r.firstDate,
    lastDate: r.lastDate,
    dropped: r.dropped,
    warnings,
    message: '反弹测算数据已导入（' + r.instruments.length + ' 个标的，默认对「' + (r.instruments[0] || '-') + '」做回撤分析）：' + r.message.replace(/^[^已]+已导入（[^）]+）：/, ''),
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
    firstDate: dates.length ? PF.dateOf(dates[0]) : null,
    lastDate: dates.length ? PF.dateOf(dates[last]) : null,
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
};
