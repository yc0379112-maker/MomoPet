// 云端配置：读写 studio-data/cloud.json，同时兼容 .env。
// 优先级：cloud.json > .env > process.env（设 STUDIO_CLOUD_FROM_ENV=1 时 process.env 最高，
// 便于本机用环境变量临时验证而不改动用户配置）。

const fs = require('fs');
const path = require('path');

const { ROOT, SRC } = require('../root');
const conn = require('./connection');

const CONFIG_FILE = path.join(ROOT, 'cloud.json');

const FIELDS = [
  'ALIYUN_ACCESS_KEY_ID',
  'ALIYUN_ACCESS_KEY_SECRET',
  'ALIYUN_TS_ENDPOINT',
  'ALIYUN_TS_INSTANCE',
  'ALIYUN_TS_TABLE_PREFIX',
  'ALIYUN_OSS_REGION',
  'ALIYUN_OSS_BUCKET',
  'ALIYUN_OSS_PUBLIC_BASE',
];

// 同一套阿里云资源由团队共用，除 AccessKey 外的接入参数一律内置，使用者无需填写。
const DEFAULTS = {
  ALIYUN_TS_ENDPOINT: 'https://AI-study.cn-hangzhou.ots.aliyuncs.com',
  ALIYUN_TS_INSTANCE: 'AI-study',
  ALIYUN_TS_TABLE_PREFIX: 'cafe_',
  ALIYUN_OSS_REGION: 'oss-cn-shanghai',
  ALIYUN_OSS_BUCKET: 'broadfund-gemini',
};

// 桌宠拉起后端子进程时注入的是 ALIYUN_TS_* / ALIYUN_OSS_* 命名的变量，这里做别名兼容，
// 这样只要桌宠已经存好 AccessKey，工作台就能直接连上，不需要再让使用者手填。
const ENV_ALIASES = {
  ALIYUN_ACCESS_KEY_ID: ['ALIYUN_TS_ACCESS_KEY_ID', 'ALIYUN_OSS_ACCESS_KEY_ID'],
  ALIYUN_ACCESS_KEY_SECRET: ['ALIYUN_TS_ACCESS_KEY_SECRET', 'ALIYUN_OSS_ACCESS_KEY_SECRET'],
  ALIYUN_TS_INSTANCE: ['ALIYUN_TS_INSTANCE_NAME'],
};

// 只有 AccessKey 需要使用者提供，且只保存在本机。
const REQUIRED = [
  'ALIYUN_ACCESS_KEY_ID',
  'ALIYUN_ACCESS_KEY_SECRET',
];

function parseEnvText(text) {
  const out = {};
  String(text || '').split(/\r?\n/).forEach((line) => {
    const raw = line.trim();
    if (!raw || raw.charAt(0) === '#') return;
    const at = raw.indexOf('=');
    if (at <= 0) return;
    const key = raw.slice(0, at).trim();
    let val = raw.slice(at + 1).trim();
    if ((val.charAt(0) === '"' && val.charAt(val.length - 1) === '"') || (val.charAt(0) === "'" && val.charAt(val.length - 1) === "'")) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  });
  return out;
}

function readEnvFile() {
  const candidates = [
    path.join(ROOT, '.env'),
    path.join(SRC, '.env'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) return parseEnvText(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      // 单个文件读失败继续尝试下一个
    }
  }
  return {};
}

function readConfigFile() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return {};
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch (e) {
    return {};
  }
}

function raw() {
  const fromEnvFile = readEnvFile();
  const fromProcess = {};
  FIELDS.forEach((k) => {
    if (process.env[k] !== undefined && process.env[k] !== '') { fromProcess[k] = process.env[k]; return; }
    const aliases = ENV_ALIASES[k] || [];
    for (const alias of aliases) {
      if (process.env[alias] !== undefined && process.env[alias] !== '') { fromProcess[k] = process.env[alias]; break; }
    }
  });
  const base = Object.assign({}, DEFAULTS, fromEnvFile, readConfigFile());
  if (process.env.STUDIO_CLOUD_FROM_ENV === '1') Object.assign(base, fromProcess);
  else Object.keys(fromProcess).forEach((k) => { if (!base[k]) base[k] = fromProcess[k]; });
  const enabledFlag = base.STUDIO_CLOUD_ENABLED;
  base.STUDIO_CLOUD_ENABLED = enabledFlag === undefined || enabledFlag === null || enabledFlag === ''
    ? true
    : String(enabledFlag) !== '0' && String(enabledFlag).toLowerCase() !== 'false';
  return base;
}

function missing(cfg) {
  const list = REQUIRED.filter((k) => !cfg[k]);
  return list;
}

// 账号模式：桌宠拉起工作台时会注入 STUDIO_API_BASE + 登录令牌（之后经 studio-cloud.json 随时更新），
// 这时身份就是桌宠账号本身，本机不再需要保存任何 AccessKey。
// 这些值不写进 cloud.json。
function accountMode() {
  return conn.accountMode();
}

// 给前端看的配置（密钥脱敏）
function publicView() {
  const cfg = raw();
  const account = accountMode();
  const miss = account ? [] : missing(cfg);
  // 桌宠给出的连接失败原因（未登录 / 账号服务没起来 / 拿不到服务地址），没连上时透给前端显示
  const cloudError = conn.read().error || String(process.env.STUDIO_CLOUD_ERROR || '').trim();
  const mask = (v) => {
    const s = String(v || '');
    if (!s) return '';
    if (s.length <= 8) return '*'.repeat(s.length);
    return s.slice(0, 4) + '*'.repeat(Math.max(4, s.length - 8)) + s.slice(-4);
  };
  return {
    enabled: cfg.STUDIO_CLOUD_ENABLED,
    ready: cfg.STUDIO_CLOUD_ENABLED && miss.length === 0,
    missing: miss,
    cloudError: miss.length ? cloudError : '',
    mode: account ? 'account' : 'direct',
    accessKeyId: mask(cfg.ALIYUN_ACCESS_KEY_ID),
    hasSecret: !!cfg.ALIYUN_ACCESS_KEY_SECRET,
    tsEndpoint: cfg.ALIYUN_TS_ENDPOINT || '',
    tsInstance: cfg.ALIYUN_TS_INSTANCE || '',
    tablePrefix: cfg.ALIYUN_TS_TABLE_PREFIX || DEFAULTS.ALIYUN_TS_TABLE_PREFIX,
    ossRegion: cfg.ALIYUN_OSS_REGION || '',
    ossBucket: cfg.ALIYUN_OSS_BUCKET || '',
    ossPublicBase: cfg.ALIYUN_OSS_PUBLIC_BASE || '',
  };
}

function save(patch) {
  const cur = readConfigFile();
  const next = Object.assign({}, cur);
  Object.keys(patch || {}).forEach((k) => {
    if (FIELDS.indexOf(k) < 0 && k !== 'STUDIO_CLOUD_ENABLED') return;
    const v = patch[k];
    if (v === undefined) return;
    if (v === null || v === '') delete next[k];
    else next[k] = String(v).trim();
  });
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  const tmp = CONFIG_FILE + '.tmp-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_FILE);
  return publicView();
}

module.exports = {
  CONFIG_FILE,
  FIELDS,
  REQUIRED,
  DEFAULTS,
  raw,
  publicView,
  accountMode,
  save,
  parseEnvText,
  isEnabled() {
    const cfg = raw();
    if (!cfg.STUDIO_CLOUD_ENABLED) return false;
    if (accountMode()) return true;
    return missing(cfg).length === 0;
  },
};
