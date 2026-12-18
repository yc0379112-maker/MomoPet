// 二进制文件（图片）与云端存储的双向同步。
// 本地保留一份缓存（出图仍走本地 sendFile），云端负责跨机器共享。
// 结构化 JSON 走 docstore/Tablestore，本模块只处理图片等二进制。

const fs = require('fs');
const path = require('path');

const { ROOT } = require('../root');
const cfg = require('./config');
const oss = require('./oss');
const studioApi = require('./studioApi');

// 账号模式：工作台本身不持有 AccessKey，图片经本机账号服务中转，
// 由服务端用自己的凭证写进共享存储，跨机器的所有人看到同一份。
// 直连模式：保留给本机调试（本机直接填 AccessKey）。
function accountMode() {
  try {
    return studioApi.configured();
  } catch (e) {
    return false;
  }
}

// 云端目录里的相对路径（如 assets/images/a.png），两种模式口径一致
async function cloudList(prefix) {
  if (accountMode()) {
    const objects = await studioApi.listBlobs(oss.BLOB_ROOT + prefix);
    return objects
      .map((o) => String((o && o.key) || '').replace(/\\/g, '/'))
      .filter((key) => key.indexOf(oss.BLOB_ROOT) === 0)
      .map((key) => key.slice(oss.BLOB_ROOT.length))
      .filter((rel) => rel.indexOf(prefix) === 0);
  }
  return (await oss.list(prefix)).map((o) => oss.relOf(o.key));
}

async function cloudPut(rel, buffer) {
  if (accountMode()) return studioApi.putBlob(oss.BLOB_ROOT + rel, buffer, oss.guessMime(rel));
  return oss.put(rel, buffer);
}

async function cloudGet(rel) {
  if (accountMode()) return studioApi.getBlob(oss.BLOB_ROOT + rel);
  return oss.get(rel);
}

async function cloudRemove(rel) {
  if (accountMode()) return studioApi.removeBlob(oss.BLOB_ROOT + rel);
  return oss.remove(rel);
}

// 记录「上一次同步完成后云端确实存在的对象」，用来分辨本地文件的两种状态：
// 1. 从没上过云 = 本机新增，应该推上去
// 2. 上次在云端、现在云端没有了 = 别的机器删掉了，本机也要删（否则会被重新推回去）
const STATE_FILE = path.join(ROOT, '.cloud', 'blobs.json');
let known = null;

function enabled() {
  try {
    return cfg.isEnabled();
  } catch (e) {
    return false;
  }
}

function loadKnown() {
  if (known) return known;
  known = { prefixes: {} };
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (raw && raw.prefixes && typeof raw.prefixes === 'object') known = raw;
    }
  } catch (e) {
    known = { prefixes: {} };
  }
  return known;
}

function saveKnown() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const tmp = STATE_FILE + '.tmp-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(known, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) {
    // 状态写不进去只影响删除传播的判断，下次全量对齐
  }
}

// 把本地目录里云端还没有的文件推上去
async function pushDir(localDir, prefix) {
  if (!enabled()) return { pushed: 0, skipped: 0, failed: [] };
  let existing = new Set();
  try {
    (await cloudList(prefix)).forEach((rel) => existing.add(rel));
  } catch (e) {
    // 列不出来就全推，云端覆盖写是幂等的
  }
  let names = [];
  try {
    names = fs.readdirSync(localDir);
  } catch (e) {
    return { pushed: 0, skipped: 0, failed: [] };
  }
  let pushed = 0;
  let skipped = 0;
  const failed = [];
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i];
    const full = path.join(localDir, name);
    let st = null;
    try {
      st = fs.statSync(full);
    } catch (e) {
      continue;
    }
    if (!st.isFile()) continue;
    if (existing.has(prefix + name)) {
      skipped += 1;
      continue;
    }
    try {
      await cloudPut(prefix + name, fs.readFileSync(full));
      pushed += 1;
    } catch (e) {
      // 单文件失败不阻断整体同步，但要记下来，免得接下来的严格对齐把它当「云端已删」删掉
      failed.push(name);
    }
  }
  return { pushed, skipped, failed };
}

// 把云端有、本地没有的文件拉下来；strict 模式下云端已删的文件本机也删掉
async function pullDir(localDir, prefix, opts) {
  const o = opts || {};
  const strict = o.strict !== false;
  if (!enabled()) return { pulled: 0, removed: 0 };
  let list = [];
  try {
    list = await cloudList(prefix);
  } catch (e) {
    return { pulled: 0, removed: 0 };
  }
  try {
    fs.mkdirSync(localDir, { recursive: true });
  } catch (e) {
    return { pulled: 0, removed: 0 };
  }
  const keep = new Set(Array.isArray(o.keep) ? o.keep : []);
  const cloudNames = new Set();
  let pulled = 0;
  for (let i = 0; i < list.length; i += 1) {
    const rel = list[i];
    const name = rel.slice(prefix.length);
    if (!name || name.indexOf('/') >= 0) continue;
    cloudNames.add(name);
    const dest = path.join(localDir, name);
    if (fs.existsSync(dest)) continue;
    try {
      const buf = await cloudGet(rel);
      if (!buf) continue;
      fs.writeFileSync(dest, buf);
      pulled += 1;
    } catch (e) {
      // 单文件失败不阻断
    }
  }

  let removed = 0;
  // 严格镜像：云端已经不存在的图片，本机一并删掉。
  // 云端一份都没有时不动本地，避免 bucket/前缀配错导致整目录被清空。
  if (strict && cloudNames.size > 0) {
    let names = [];
    try {
      names = fs.readdirSync(localDir);
    } catch (e) {
      names = [];
    }
    names.forEach((name) => {
      if (cloudNames.has(name) || keep.has(name)) return;
      if (/\.tmp-\d+$/.test(name)) return;
      const full = path.join(localDir, name);
      let st = null;
      try {
        st = fs.statSync(full);
      } catch (e) {
        return;
      }
      if (!st.isFile()) return;
      try {
        fs.unlinkSync(full);
        removed += 1;
      } catch (e) {
        // 删不掉就留着，下次同步再对齐
      }
    });
  }
  return { pulled, removed };
}

async function pushFile(localDir, prefix, name) {
  if (!enabled()) return false;
  try {
    await cloudPut(prefix + name, fs.readFileSync(path.join(localDir, name)));
    return true;
  } catch (e) {
    return false;
  }
}

// 按需从云端补单个文件（打开共享模板等场景，不等整目录同步）
async function pullFile(localDir, prefix, name) {
  if (!enabled()) return false;
  try {
    const buf = await cloudGet(prefix + name);
    if (!buf || !buf.length) return false;
    fs.mkdirSync(localDir, { recursive: true });
    fs.writeFileSync(path.join(localDir, name), buf);
    return true;
  } catch (e) {
    return false;
  }
}

async function removeFile(prefix, name) {
  if (!enabled()) return false;
  try {
    await cloudRemove(prefix + name);
    return true;
  } catch (e) {
    return false;
  }
}

// 双向同步：云端为准，本机是云端镜像
// 1. 上次在云端、现在云端已经没有的文件 = 别的机器删了，本机一并删掉（否则会被重新推回去）
// 2. 本机新增（从没上过云）的文件推上去
// 3. 云端有本机没有的拉下来，云端已经没有的本机也删掉
async function syncDir(localDir, prefix) {
  if (!enabled()) return { pushed: 0, skipped: 0, pulled: 0, removed: 0, pruned: 0 };
  const st = loadKnown();
  const prev = new Set((Array.isArray(st.prefixes[prefix]) ? st.prefixes[prefix] : []).map((n) => prefix + n));
  let cloud = new Set();
  try {
    (await cloudList(prefix)).forEach((rel) => cloud.add(rel));
  } catch (e) {
    cloud = new Set();
  }

  let pruned = 0;
  // 云端一份都没有时不动本地，避免 bucket / 前缀配错导致整目录被清空
  if (cloud.size > 0 && prev.size > 0) {
    let names = [];
    try {
      names = fs.readdirSync(localDir);
    } catch (e) {
      names = [];
    }
    names.forEach((name) => {
      const key = prefix + name;
      if (cloud.has(key) || !prev.has(key)) return;
      const full = path.join(localDir, name);
      let info = null;
      try {
        info = fs.statSync(full);
      } catch (e) {
        return;
      }
      if (!info.isFile()) return;
      try {
        fs.unlinkSync(full);
        pruned += 1;
      } catch (e) {
        // 删不掉就留着，下次同步再对齐
      }
    });
  }

  const up = await pushDir(localDir, prefix);
  const down = await pullDir(localDir, prefix, { strict: true, keep: up.failed });

  try {
    const after = await cloudList(prefix);
    st.prefixes[prefix] = after
      .map((rel) => rel.slice(prefix.length))
      .filter((n) => n && n.indexOf('/') < 0);
    saveKnown();
  } catch (e) {
    // 列不出来就保留上次的快照，下次再校准
  }

  return { pushed: up.pushed, skipped: up.skipped, pulled: down.pulled, removed: down.removed + pruned, pruned };
}

module.exports = {
  enabled,
  accountMode,
  pushDir,
  pullDir,
  pushFile,
  pullFile,
  removeFile,
  syncDir,
};
