// 发布版本（博道咪客户端安装包）：发布者上传一次，所有人从云端读取最新版本。
//
// 为什么需要：以前发新版本只能把 exe 一个个发出去，大家重新下载、重新打开；
// 现在把「最新版本」记在云端共享表里（scope = releases, id = latest），
// 安装包本体放共享存储（blobs/releases/），桌宠定时读清单即可判断要不要更新。
//
// 权限：只有发布者账号能写。默认发布者是「陈永辉」，需要加人时用环境变量
// STUDIO_PUBLISHERS 配（逗号分隔，可写 memberId 或昵称）。
//
// 本机 data/release/latest.json 只是兜底镜像：离线或拉取失败时给界面用。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT } = require('../root');
const api = require('./studioApi');
const oss = require('./oss');

const SCOPE = 'releases';
const ITEM_ID = 'latest';
const BLOB_DIR = 'blobs/releases/';
const DIR = path.join(ROOT, 'data', 'release');
const FILE = path.join(DIR, 'latest.json');
const VER_RE = /^[A-Za-z0-9._-]{1,40}$/;
const MAX_NOTES = 2000;
const MAX_HISTORY = 10;
const ME_TTL = 30000;
const UPLOAD_TIMEOUT = 600000;
const DOWNLOAD_TIMEOUT = 600000;
const DEFAULT_PUBLISHERS = ['陈永辉'];

let meCache = { at: 0, value: null };

function cleanId(value) {
  return String(value || '').replace(/[^A-Za-z0-9._-]/g, '');
}

async function me() {
  if (!api.configured()) return null;
  if (meCache.value && Date.now() - meCache.at < ME_TTL) return meCache.value;
  try {
    const who = await api.whoami();
    const id = cleanId(who && (who.id || who.memberId));
    meCache = {
      at: Date.now(),
      value: id ? { id, nickname: String((who && who.nickname) || '') } : null,
    };
  } catch (e) {
    meCache = { at: Date.now(), value: null };
  }
  return meCache.value;
}

function publishers() {
  const extra = String(process.env.STUDIO_PUBLISHERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return DEFAULT_PUBLISHERS.concat(extra);
}

function isPublisher(who) {
  if (!who) return false;
  const list = publishers();
  const id = cleanId(who.id);
  const nickname = String(who.nickname || '').trim();
  return list.some((item) => item === id || (nickname && item === nickname));
}

async function canPublish() {
  const who = await me();
  return { ok: true, allowed: isPublisher(who), who };
}

function blobKeyOf(version) {
  return BLOB_DIR + 'momopet-' + cleanId(version) + '.exe';
}

function normalize(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const version = String(src.version || '').trim();
  if (!VER_RE.test(version)) return null;
  const history = Array.isArray(src.history)
    ? src.history
        .map((h) => normalize(h))
        .filter(Boolean)
        .slice(0, MAX_HISTORY)
    : [];
  return {
    version,
    publishedAt: String(src.publishedAt || ''),
    notes: String(src.notes || '').slice(0, MAX_NOTES),
    size: Number(src.size) || 0,
    sha256: String(src.sha256 || ''),
    blobKey: String(src.blobKey || blobKeyOf(version)),
    fileName: String(src.fileName || '博道咪.exe'),
    publishedBy: String(src.publishedBy || ''),
    history,
  };
}

function readLocal() {
  try {
    if (!fs.existsSync(FILE)) return null;
    return normalize(JSON.parse(fs.readFileSync(FILE, 'utf8')));
  } catch (e) {
    return null;
  }
}

function writeLocal(release) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = FILE + '.tmp-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(release, null, 2), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch (e) {
    // 镜像写不进去不影响云端，下次发布再写
  }
}

async function load() {
  const local = readLocal();
  if (!api.configured()) return { ok: true, cloud: false, release: local };
  try {
    const item = await api.getOne(SCOPE, ITEM_ID);
    const body = (item && item.body) || '';
    if (body) {
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch (e) {
        parsed = null;
      }
      const release = normalize(parsed);
      if (release) {
        writeLocal(release);
        return { ok: true, cloud: true, release };
      }
    }
    return { ok: true, cloud: true, release: local };
  } catch (e) {
    // 云端还没发布过任何版本时，接口返回 404「条目不存在」。
    // 这不是故障——是「还没有版本」，云是通的，不能误报成「云端未连接」。
    if (e && e.status === 404) return { ok: true, cloud: true, release: local || null };
    return { ok: true, cloud: false, release: local, error: String((e && e.message) || e) };
  }
}

async function putBlob(key, buffer, mime, timeoutMs) {
  if (api.configured()) return api.putBlob(key, buffer, mime, timeoutMs);
  await oss.put(oss.relOf(key), buffer, mime);
  return { key };
}

// 安装包有一百多兆，传到阿里云要几分钟，中途抖一下就整包白传。
// 这里对「网络类失败」自动再来一次（4xx 是明确的拒绝，重试没意义，直接报出去）。
async function putBlobRetry(key, buffer, mime, timeoutMs) {
  const attempts = 2;
  let last = null;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await putBlob(key, buffer, mime, timeoutMs);
    } catch (e) {
      last = e;
      const status = Number((e && e.status) || 0);
      if (status >= 400 && status < 500) throw e;
      if (i < attempts) await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw last;
}

async function getBlob(key, timeoutMs) {
  if (api.configured()) return api.getBlob(key, timeoutMs);
  return oss.get(oss.relOf(key));
}

async function publish(input) {
  const opts = input || {};
  const version = String(opts.version || '').trim();
  if (!VER_RE.test(version)) throw new Error('版本号只能用字母、数字、点、下划线、短横线（1-40 位）');
  const buffer = Buffer.isBuffer(opts.buffer) ? opts.buffer : null;
  if (!buffer || !buffer.length) throw new Error('安装包内容为空');

  const who = await me();
  if (!who) throw new Error('尚未登录云端账号，无法发布');
  if (!isPublisher(who)) throw new Error('当前账号没有发布权限，只有发布者可以上传新版本');

  const prevOut = await load();
  const prev = prevOut.release;
  if (prev && prev.version === version) {
    throw new Error('版本号 ' + version + ' 云端已经发布过了（就是当前这一版）。如果内容有改动，请换一个新版本号，比如把最后一位加一');
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  if (prev && prev.sha256 && prev.sha256.toLowerCase() === sha256) {
    return {
      ok: true,
      cloud: api.configured(),
      skipped: true,
      release: prev,
      message: '这份安装包和云端当前的 ' + prev.version + ' 完全一样（sha256 一致），已经发布过了，不用再传一次；如果确实有新改动，请重新打包出新的 exe。',
    };
  }
  const blobKey = blobKeyOf(version);
  try {
    await putBlobRetry(blobKey, buffer, 'application/octet-stream', UPLOAD_TIMEOUT);
  } catch (e) {
    const mb = (buffer.length / 1024 / 1024).toFixed(0);
    if (e && (e.code === 'BLOB_TOO_LARGE' || e.status === 413)) {
      throw new Error('安装包 ' + mb + 'MB，超过账号服务当前的接收上限（' +
        String((e && e.limit) || '见账号服务日志') + '）。请先更新博道咪到支持大包的新版本，再发布');
    }
    throw new Error('安装包上传失败（' + mb + 'MB）：' + String((e && e.message) || e) +
      '。网络恢复后重新点一次发布即可，已传的内容不会重复占用');
  }

  const history = prev
    ? [{ ...prev, history: [] }].concat(prev.history || []).slice(0, MAX_HISTORY)
    : [];
  const release = {
    version,
    publishedAt: new Date().toISOString(),
    notes: String(opts.notes || '').slice(0, MAX_NOTES),
    size: buffer.length,
    sha256,
    blobKey,
    fileName: String(opts.fileName || '博道咪.exe'),
    publishedBy: who.nickname || who.id,
    history,
  };

  writeLocal(release);
  if (api.configured()) {
    try {
      await api.save([{ scope: SCOPE, id: ITEM_ID, body: JSON.stringify(release) }]);
    } catch (e) {
      return { ok: true, cloud: false, release, error: String((e && e.message) || e) };
    }
  }
  return { ok: true, cloud: api.configured(), release };
}

async function readPackage(release) {
  const target = release || (await load()).release;
  if (!target || !target.blobKey) throw new Error('云端还没有发布的版本');
  const buffer = await getBlob(target.blobKey, DOWNLOAD_TIMEOUT);
  if (!buffer || !buffer.length) throw new Error('云端安装包读取失败，请稍后重试');
  if (target.sha256) {
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    if (sha256 !== target.sha256) throw new Error('安装包校验失败（可能上传未完成），请重新发布');
  }
  return buffer;
}

module.exports = {
  load,
  publish,
  canPublish,
  readPackage,
  isPublisher,
  publishers,
  blobKeyOf,
  FILE,
};
