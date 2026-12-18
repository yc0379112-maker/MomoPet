// 运行时配置（web 界面可改，不写死）
const fs = require('fs');
const path = require('path');

const FILE = path.join(require('./root').ROOT, 'settings.json');

const DEFAULT_MAP = {
  沪深300: '000300.SH',
  中证500: '000905.SH',
  中证1000: '000852.SH',
  上证50: '000016.SH',
  创业板指: '399006.SZ',
  科创50: '000688.SH',
  科创综指: '000680.SH',
  中证A500: '000510.SH',
  红利指数: '000015.SH',
};

// iFinD 官方数据 API（SKILL_INSTALL_GUIDE）：Base URL 与令牌全部在界面配置
const DEFAULT_IFIND_API_BASE_URL = 'https://quantapi.51ifind.com/api/v1';
const DEFAULT_IFIND_INDEX = '000905.SH';
const DEFAULT_IFIND_CLOSE_INDICATOR = 'close';

// 估值类信号：指标代码可在界面改，留空表示暂不取该项
// 指标代码为同花顺指数口径（THS_DS 日期序列），params 只填 get_indicator_params
// 返回模板里的业务参数；日期槽由 lib/datacenter.js 统一前置空串，这里不要写日期
const DEFAULT_SIGNAL_INDICATORS = {
  pe: { indicator: 'ths_pe_ttm_sr_index', params: ['1', '100'] },
  pb: { indicator: 'ths_pb_index', params: ['10', '1'] },
  erp: { indicator: 'ths_risk_premium_new_index', params: [] },
  div: { indicator: 'ths_dividend_rate_index', params: [] },
  sharpe: { indicator: '', params: [] },
};

// 旧版写法（个股 / 已废弃代码）→ 现行指数口径代码，用于平滑迁移
const LEGACY_INDICATORS = {
  pe_ttm: DEFAULT_SIGNAL_INDICATORS.pe,
  pb: DEFAULT_SIGNAL_INDICATORS.pb,
  dividendyield: DEFAULT_SIGNAL_INDICATORS.div,
  pe: DEFAULT_SIGNAL_INDICATORS.pe,
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeIndicators(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  Object.keys(DEFAULT_SIGNAL_INDICATORS).forEach((key) => {
    const item = src[key];
    let indicator = '';
    let params = [];
    if (item && typeof item === 'object') {
      indicator = String(item.indicator || '').trim();
      params = Array.isArray(item.params) ? item.params.map((p) => String(p)) : [];
    } else if (typeof item === 'string') {
      indicator = item.trim();
    }
    const legacy = LEGACY_INDICATORS[indicator];
    if (legacy) {
      indicator = legacy.indicator;
      if (!params.length) params = legacy.params.slice();
    }
    const absent = item === undefined || item === null;
    out[key] = absent
      ? { indicator: DEFAULT_SIGNAL_INDICATORS[key].indicator, params: DEFAULT_SIGNAL_INDICATORS[key].params.slice() }
      : { indicator, params };
  });
  return out;
}

// 数据中心取数来源：iFinD 官方 API / Wind MCP（可切换）
const DEFAULT_DC_PROVIDER = 'ifind';
const DEFAULT_WIND_MCP_URL = 'https://mcp.wind.com.cn/vserver_wind_tools/mcp/';

// 刷新口径（caliber）：决定「截至哪天」的占位符在运行时怎么求值
//   latest        截至最新日期（最近交易日）
//   latestQuarter 截至最新已披露报告期（如 20250930）
//   annual        截至每年固定锚点（12-31 / 06-30 / 09-30）
//   fixed         用户指定日期，原样使用
const DEFAULT_CALIBER = { mode: 'latest', anchor: '12-31', date: '' };

const EMPTY = {
  windSkillDir: '',
  windcodeMap: { ...DEFAULT_MAP },
  sourceMode: 'wind',
  dcProvider: DEFAULT_DC_PROVIDER,
  windMcpUrl: '',
  windMcpKey: '',
  windCaliber: { ...DEFAULT_CALIBER },
  windCacheTtl: 86400000,
  ifindSkillDir: '',
  ifindApiBaseUrl: '',
  ifindAccessToken: '',
  ifindRefreshToken: '',
  ifindIndexCode: DEFAULT_IFIND_INDEX,
  ifindCloseIndicator: DEFAULT_IFIND_CLOSE_INDICATOR,
  ifindSignalIndicators: clone(DEFAULT_SIGNAL_INDICATORS),
};

function normalizeCaliber(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const modes = { latest: 1, latestQuarter: 1, annual: 1, fixed: 1 };
  const anchors = { '12-31': 1, '06-30': 1, '09-30': 1 };
  return {
    mode: modes[src.mode] ? src.mode : DEFAULT_CALIBER.mode,
    anchor: anchors[src.anchor] ? src.anchor : DEFAULT_CALIBER.anchor,
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(src.date || '')) ? src.date : '',
  };
}

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const hasWindKey = Boolean(String(raw.windMcpKey || '').trim());
    const hasIfindToken = Boolean(String(raw.ifindAccessToken || '').trim());
    // 未显式选过数据源时：只有 Wind Key → 直接用 Wind，避免新电脑填完 Key 还要再手动切一次
    const dcProvider = (raw.dcProvider === 'wind' || raw.dcProvider === 'ifind')
      ? raw.dcProvider
      : ((hasWindKey && !hasIfindToken) ? 'wind' : DEFAULT_DC_PROVIDER);
    return {
      windSkillDir: raw.windSkillDir || '',
      windcodeMap: Object.assign({}, DEFAULT_MAP, raw.windcodeMap || {}),
      sourceMode: raw.sourceMode === 'manual' ? 'manual' : 'wind',
      dcProvider: dcProvider,
      windMcpUrl: raw.windMcpUrl || '',
      windMcpKey: raw.windMcpKey || '',
      windCaliber: normalizeCaliber(raw.windCaliber),
      windCacheTtl: Number.isFinite(Number(raw.windCacheTtl)) ? Number(raw.windCacheTtl) : 86400000,
      ifindSkillDir: raw.ifindSkillDir || '',
      ifindApiBaseUrl: raw.ifindApiBaseUrl || '',
      ifindAccessToken: raw.ifindAccessToken || '',
      ifindRefreshToken: raw.ifindRefreshToken || '',
      ifindIndexCode: raw.ifindIndexCode || DEFAULT_IFIND_INDEX,
      ifindCloseIndicator: raw.ifindCloseIndicator || DEFAULT_IFIND_CLOSE_INDICATOR,
      ifindSignalIndicators: normalizeIndicators(raw.ifindSignalIndicators),
    };
  } catch (e) {
    return {
      ...EMPTY,
      windcodeMap: { ...DEFAULT_MAP },
      windCaliber: { ...DEFAULT_CALIBER },
      ifindSignalIndicators: clone(DEFAULT_SIGNAL_INDICATORS),
    };
  }
}

function save(patch) {
  const cur = load();
  const next = { ...cur, ...patch };
  if (next.windcodeMap && typeof next.windcodeMap === 'object') {
    next.windcodeMap = Object.assign({}, DEFAULT_MAP, next.windcodeMap);
  }
  next.windCaliber = normalizeCaliber(next.windCaliber);
  next.ifindSignalIndicators = normalizeIndicators(next.ifindSignalIndicators);
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function parseMap(text) {
  const out = {};
  String(text || '').split(/\r?\n/).forEach((line) => {
    const m = line.split(/[=:：,]/);
    if (m.length >= 2 && m[0].trim()) out[m[0].trim()] = m[1].trim();
  });
  return out;
}

module.exports = {
  load,
  save,
  parseMap,
  DEFAULT_MAP,
  DEFAULT_IFIND_API_BASE_URL,
  DEFAULT_IFIND_INDEX,
  DEFAULT_IFIND_CLOSE_INDICATOR,
  DEFAULT_DC_PROVIDER,
  DEFAULT_WIND_MCP_URL,
  DEFAULT_CALIBER,
  DEFAULT_SIGNAL_INDICATORS,
  normalizeIndicators,
  normalizeCaliber,
  FILE,
};
