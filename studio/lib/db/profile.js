// 账号级个人配置（AI 接口地址 / Key / 模型等）：按登录账号隔离存云端。
//
// 为什么需要：这些配置以前只写在浏览器 localStorage 里，localStorage 按 origin
// （含端口）隔离，换一个版本、端口顺延一次、换一台电脑就全空，用户每次都要重填。
//
// 存储位置：共享平台表里 scope = profile/<memberId>/ai-config，id = ai-config。
//   * SCOPE_RE 允许 "/"，所以按人分集合是合法的；
//   * list() 按 scope 精确查，天然只在本人集合里读写，别人看不到；
//   * upsert() 还有 ownerId 二次守卫，别人覆盖不了。
//
// 本机 data/profile/ai-config.json 只是兜底镜像：离线、拉取失败、或直连模式时用。

const fs = require('fs');
const path = require('path');
const { ROOT } = require('../root');
const api = require('./studioApi');

const DIR = path.join(ROOT, 'data', 'profile');
const FILE = path.join(DIR, 'ai-config.json');
const ITEM_ID = 'ai-config';
const KEY_RE = /^bgx\.[A-Za-z0-9._-]{1,60}$/;
const MAX_VALUE = 4096;
const ME_TTL = 30000;

let meCache = { at: 0, value: null };

function cleanId(value) {
  return String(value || '').replace(/[^A-Za-z0-9._-]/g, '');
}

function scopeOf(memberId) {
  return 'profile/' + cleanId(memberId) + '/ai-config';
}

// 当前账号：拿不到（未登录 / 直连模式）时返回 null，调用方降级到本机镜像
async function me() {
  if (!api.configured()) return null;
  if (meCache.value && Date.now() - meCache.at < ME_TTL) return meCache.value;
  try {
    const who = await api.whoami();
    const id = cleanId(who && (who.id || who.memberId));
    meCache = { at: Date.now(), value: id ? { id, nickname: String((who && who.nickname) || '') } : null };
  } catch (e) {
    meCache = { at: Date.now(), value: null };
  }
  return meCache.value;
}

function sanitize(values) {
  const out = {};
  if (!values || typeof values !== 'object') return out;
  Object.keys(values).forEach((key) => {
    if (!KEY_RE.test(key)) return;
    const value = values[key];
    if (typeof value !== 'string' || value.length > MAX_VALUE) return;
    out[key] = value;
  });
  return out;
}

function normalize(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    memberId: cleanId(src.memberId),
    savedAt: String(src.savedAt || ''),
    values: sanitize(src.values),
  };
}

function readLocal() {
  try {
    if (!fs.existsSync(FILE)) return null;
    const cfg = normalize(JSON.parse(fs.readFileSync(FILE, 'utf8')));
    return Object.keys(cfg.values).length ? cfg : null;
  } catch (e) {
    return null;
  }
}

function writeLocal(cfg) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = FILE + '.tmp-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch (e) {
    // 镜像写不进去不影响云端，下次再写
  }
}

async function load() {
  const who = await me();
  const local = readLocal();
  if (!who) return { ok: true, cloud: false, config: local };
  try {
    const item = await api.getOne(scopeOf(who.id), ITEM_ID);
    const body = (item && item.body) || '';
    if (body) {
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch (e) {
        parsed = null;
      }
      const cfg = normalize(parsed);
      if (Object.keys(cfg.values).length) {
        cfg.memberId = cfg.memberId || who.id;
        writeLocal(cfg);
        return { ok: true, cloud: true, config: cfg };
      }
    }
    return { ok: true, cloud: true, config: local };
  } catch (e) {
    // 404 表示云端还没存过，属于正常首启；其它错误保留本机镜像
    return { ok: true, cloud: false, config: local, error: String((e && e.message) || e) };
  }
}

async function save(values, savedAt) {
  const who = await me();
  const cfg = {
    memberId: who ? who.id : '',
    savedAt: String(savedAt || new Date().toISOString()),
    values: sanitize(values),
  };
  writeLocal(cfg);
  if (!who) return { ok: true, cloud: false, config: cfg };
  try {
    await api.save([{ scope: scopeOf(who.id), id: ITEM_ID, body: JSON.stringify(cfg) }]);
    return { ok: true, cloud: true, config: cfg };
  } catch (e) {
    return { ok: true, cloud: false, config: cfg, error: String((e && e.message) || e) };
  }
}

module.exports = { load, save, me, scopeOf, FILE };
