// 共享内容存储（方案 B）：云端按「集合 + 条目」存放，一条一个主键，多人新增互不覆盖。
//
// 两种工作模式，按是否注入了登录会话自动选择：
//   1) 账号模式（studioApi）：桌宠拉起工作台时注入 STUDIO_API_BASE + STUDIO_TOKEN，
//      所有共享内容拆成条目逐条推拉，写入归属当前账号，删除写墓碑（其它机器能拉到）。
//   2) 直连模式（旧的 AccessKey 直连 Tablestore）：没有会话时保持原样，整份文档覆盖，
//      仅供本地调试或尚未接入桌宠的老环境使用。
//
// 对上层（9 个业务模块 + lib/push/store.js）保持原有读写方式：
//   read / write / ensure / noteRead / localWrite / remove / pull / bootstrap / flush / status

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { ROOT } = require('../root');
const cfg = require('./config');
const ts = require('./tablestore');
const api = require('./studioApi');
const syncV2 = require('./syncV2');

const STATE_DIR = path.join(ROOT, '.cloud');
const STATE_FILE = path.join(STATE_DIR, 'state.json');

// 只有这些前缀下的 JSON 才上云；settings.json / runs / 行情快照等设备级数据留在本机
const SHARED_PREFIXES = [
  'assets/',
  'chiying/',
  'firstbuy/',
  'community/',
  'templates/',
  'data/complib/',
  'data/push/',
  'data/canvas/',
  'data/jielan/',
];

// 文件里的数组集合：一个索引文件可以拆出多个集合（例如 community 的栏目与文章）
const ARRAY_FILES = [
  { key: 'assets/index.json', sets: [{ field: 'assets', scope: 'assets', id: 'id' }] },
  { key: 'chiying/index.json', sets: [{ field: 'drafts', scope: 'chiying/drafts', id: 'id' }] },
  { key: 'chiying/images/index.json', sets: [{ field: 'images', scope: 'chiying/images', id: 'md5' }] },
  { key: 'firstbuy/index.json', sets: [{ field: 'drafts', scope: 'firstbuy/drafts', id: 'id' }] },
  { key: 'firstbuy/images/index.json', sets: [{ field: 'images', scope: 'firstbuy/images', id: 'md5' }] },
  {
    key: 'community/index.json',
    sets: [
      { field: 'columns', scope: 'community/columns', id: 'id' },
      { field: 'articles', scope: 'community/articles', id: 'id' },
    ],
  },
  { key: 'templates/index.json', sets: [{ field: 'templates', scope: 'templates', id: 'id' }] },
  { key: 'data/complib/index.json', sets: [{ field: 'items', scope: 'data/complib/items', id: 'id' }] },
  {
    key: 'data/jielan/reference-library/library.json',
    sets: [
      { field: 'categories', scope: 'data/jielan/categories', id: 'id' },
      { field: 'images', scope: 'data/jielan/images', id: 'id' },
    ],
  },
  { key: 'data/push/push-data.json', sets: [{ field: 'floors', scope: 'data/push/floors', id: 'id' }] },
  { key: 'data/push/docs.json', sets: [{ field: 'items', scope: 'data/push/docs', id: 'id' }] },
  { key: 'data/canvas/projects.json', sets: [{ field: 'items', scope: 'data/canvas/projects', id: 'id' }] },
  { key: 'data/canvas/templates.json', sets: [{ field: 'items', scope: 'data/canvas/templates', id: 'id' }] },
];

// 目录下的整份 JSON 文件（正文文件、样例、模板块等）统一用这个前缀做集合名，
// 和上面索引文件里拆出的集合隔开，避免同名冲突
const FILE_SCOPE_PREFIX = 'files:';

let state = null;
const baseCache = new Map();
const pending = new Map();
// 正在网络请求中的任务也进入持久化 outbox；进程被杀后按幂等 put/del 重放。
const inFlight = new Map();
// 本机没有该文档、读出来是兜底值时记一笔：这种写属于「没有基线」，
// 推送时用「不存在才创建」，避免把云端已有内容当成「全被删了」而覆盖掉
const noBase = new Set();
let running = null;
let lastError = '';
let lastErrorAt = 0;
let lastErrorScope = '';
let lastPushAt = 0;
let lastPullAt = 0;
// 失败退避：以前推失败会把任务直接放回待推队列，flush 的 20 轮循环会立刻重试 20 次，
// 一次 403 就能打出二十个请求。这里给一个冷却窗口，冷却期内不再发起推送。
const RETRY_GAP_MS = 15000;
const RETRY_GAP_MAX_MS = 5 * 60 * 1000;
let retryAt = 0;
// 冷却窗口随连续失败次数加长（15 秒 → 30 → 60 → 120 → 240 → 5 分钟封顶），成功一次就恢复。
// 以前固定 15 秒：密钥被禁用的那两分钟里系统打了上百次请求，既没用，又把日志刷满。
let pushFailures = 0;
function pushGapMs() {
  return Math.min(RETRY_GAP_MS * Math.pow(2, Math.min(pushFailures - 1, 5)), RETRY_GAP_MAX_MS);
}

// 探测（每秒一次的云端指纹、20 秒一次的拉取）失败后同样退避：5 秒 → 10 → 30 → 60 秒封顶。
// 网络一抖就每秒失败一次、每次干等到超时，顶部的「同步中 / 连不上」就会反复闪，这里让它知难而退，
// 但冷却结束后自动再试，网络恢复最迟一分钟内接上。
const PROBE_STEPS_MS = [5000, 10000, 30000, 60000];
let probeFailures = 0;
let probeRetryAt = 0;
let probeError = '';

function probeWaiting() {
  if (!probeRetryAt || Date.now() >= probeRetryAt) return null;
  const err = new Error(probeError);
  err.code = 'backoff';
  return err;
}

function noteProbeError(e) {
  probeFailures += 1;
  const status = Number((e && e.status) || 0);
  probeError = status === 401
    ? '登录状态已失效：请在博道咪里重新登录，登录后云同步会自动恢复'
    : String((e && e.message) || e);
  probeRetryAt = Date.now() + PROBE_STEPS_MS[Math.min(probeFailures - 1, PROBE_STEPS_MS.length - 1)];
  if (probeFailures === 1 || status === 401) {
    console.error('[cloud] 连接失败，' + Math.round((probeRetryAt - Date.now()) / 1000) + ' 秒后重试：' + probeError);
  }
}

function clearProbeError() {
  if (probeFailures >= 2) console.log('[cloud] 连接已恢复');
  probeFailures = 0;
  probeRetryAt = 0;
  probeError = '';
}

async function guarded(fn) {
  const waiting = probeWaiting();
  if (waiting) throw waiting;
  try {
    const out = await fn();
    clearProbeError();
    return out;
  } catch (e) {
    if (e && e.code === 'backoff') throw e;
    noteProbeError(e);
    throw e;
  }
}

// 使用者手动点了「立即同步」：不等冷却，立刻再试一次
function retryNow() {
  retryAt = 0;
  pushFailures = 0;
  clearProbeError();
}
// 冷却结束必须有人接着推，否则改动会永远躺在队列里没人管（这就是「我改了同事看不到」的主因）
const WATCHDOG_MS = 3000;
let watchdog = null;
// 推不上去的条目：一直卡着的必须能被界面看到，而不是被下一轮的成功悄悄抹平
const stuck = new Map();
// 云端实际行数（status 用，别再拿本地指纹数冒充云端）
let lastCloudDocs = 0;
let lastCloudDocsAt = 0;
// 启动引导的结果要能被前端看到：以前这里的异常只在控制台打一行就被吞掉，
// 使用者完全不知道云端其实一份数据都没有。
let lastBoot = { at: 0, ok: null, error: '', pushed: 0, failed: 0 };

// 增量拉取的水位（since）必须往回退一点再存。云端返回的 serverTime 是「整批扫描完成之后」
// 才取的，而一篇文章的正文文件和它的索引条目是分两次推上去的（实测能差 1 秒多）。如果同事那边
// 的 since 正好卡在这两次之间，服务端就会按 updatedAt<=since 把正文那一行永久过滤掉——于是同事那边
// 只剩索引（标题）、正文永远是空壳，而且因为 since 只往前挪，重启之前永远补不回来。
// 这里留一个重叠窗口，让「刚好漏掉」的行在下一轮还能被重新拉下来（本地按指纹去重，不会重复写）。
const SINCE_OVERLAP_MS = Math.max(5000, Number(process.env.STUDIO_SINCE_OVERLAP_MS || 60000) || 60000);
// 同步逻辑版本号：升级到新版本后第一次拉取强制走全量，把历史上已经错位的水位、漏掉的正文一次性补齐。
const SYNC_SCHEMA = 2;

function noteError(msg, scope) {
  lastError = String(msg || '');
  lastErrorScope = lastError ? String(scope || '') : '';
  if (lastError) lastErrorAt = Date.now();
}

// 只清除指定来源的错误；不传来源时等价于「无条件清除」。
// scope 为空的旧错误（历史数据/启动期）允许被任意一次成功覆盖掉。
function clearError(scope) {
  if (!lastError) return;
  if (scope && lastErrorScope && lastErrorScope !== scope) return;
  lastError = '';
  lastErrorAt = 0;
  lastErrorScope = '';
}

function markStuck(scope, id, error) {
  const k = itemKey(scope, id);
  const prev = stuck.get(k);
  stuck.set(k, {
    scope,
    id,
    error: String(error || ''),
    at: Date.now(),
    tries: (prev && prev.tries ? prev.tries : 0) + 1,
  });
}

function clearStuck(scope, id) {
  stuck.delete(itemKey(scope, id));
}

// 只要队列里还有没用完的改动，就至少每 3 秒看一次：冷却过了自动接着推。
function ensureWatchdog() {
  if (watchdog) return;
  watchdog = setInterval(() => {
    if (running) return;
    if (!pending.size) return;
    if (retryAt && Date.now() < retryAt) return;
    retryAt = 0;
    drain().catch(() => {});
  }, WATCHDOG_MS);
  if (watchdog.unref) watchdog.unref();
}

function isShared(key) {
  const k = String(key || '');
  for (let i = 0; i < SHARED_PREFIXES.length; i += 1) {
    if (k.indexOf(SHARED_PREFIXES[i]) === 0) return true;
  }
  return false;
}

function keyOf(file) {
  const abs = path.resolve(String(file));
  const root = path.resolve(ROOT);
  let rel = abs.indexOf(root) === 0 ? abs.slice(root.length) : abs;
  rel = rel.replace(/^[\\/]+/, '').replace(/\\/g, '/');
  return rel;
}

function fileOf(key) {
  return path.join(ROOT, String(key).split('/').join(path.sep));
}

function enabled() {
  try {
    return cfg.isEnabled();
  } catch (e) {
    return false;
  }
}

function useApi() {
  try {
    return api.configured();
  } catch (e) {
    return false;
  }
}

/* --------------------------------- 本地状态 --------------------------------- */

function emptyState() {
  return { docs: {}, items: {}, since: '', schema: 0 };
}

function loadState() {
  if (state) return state;
  state = emptyState();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (raw && typeof raw === 'object') {
        state = {
          docs: raw.docs && typeof raw.docs === 'object' ? raw.docs : {},
          items: raw.items && typeof raw.items === 'object' ? raw.items : {},
          since: typeof raw.since === 'string' ? raw.since : '',
          schema: typeof raw.schema === 'number' ? raw.schema : 0,
        };
        if (Array.isArray(raw.outbox)) {
          raw.outbox.forEach((pair) => {
            if (!Array.isArray(pair) || pair.length !== 2) return;
            const key = String(pair[0] || '');
            const job = pair[1];
            if (key && job && typeof job === 'object') pending.set(key, job);
          });
        }
      }
    }
  } catch (e) {
    state = emptyState();
  }
  return state;
}

function saveState() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = STATE_FILE + '.tmp-' + Date.now();
    const outbox = new Map(inFlight);
    pending.forEach((job, key) => outbox.set(key, job));
    const payload = Object.assign({}, state, { outbox: Array.from(outbox.entries()) });
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) {
    // 状态文件写不进去只影响增量判断，下次会全量比对
  }
}

function dropState(key) {
  const st = loadState();
  if (st.docs[key]) {
    delete st.docs[key];
    saveState();
  }
}

/* --------------------------------- 本地读写 --------------------------------- */

function localWriteRaw(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + Date.now();
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function localWrite(file, value) {
  localWriteRaw(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

function walkJson(dir, out) {
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return;
  }
  names.forEach((ent) => {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === '.cloud' || ent.name === 'node_modules') return;
      walkJson(full, out);
      return;
    }
    if (/\.json$/i.test(ent.name) && !/\.tmp-\d+$/.test(ent.name)) out.push(full);
  });
}

/* ------------------------------ 条目模型：工具 ------------------------------ */

const ITEM_SEP = '\n';

function itemKey(scope, id) {
  return String(scope) + ITEM_SEP + String(id);
}

function hashText(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex');
}

// 只用于算指纹，抹掉缩进与键外空白的差异
function normalizeBody(text) {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch (e) {
    return String(text);
  }
}

function arrayEntryOf(key) {
  const k = String(key || '');
  for (let i = 0; i < ARRAY_FILES.length; i += 1) {
    if (ARRAY_FILES[i].key === k) return ARRAY_FILES[i];
  }
  return null;
}

// 只读地导出集合定义，供回归测试逐一覆盖；同步逻辑本身不依赖它
function arrayFiles() {
  return ARRAY_FILES.map((entry) => ({
    key: entry.key,
    sets: entry.sets.map((set) => ({ field: set.field, scope: set.scope, id: set.id })),
  }));
}

// 目录下的整份 JSON 文件 → 集合名 + 条目 id
function fileScopeOf(key) {
  const k = String(key || '');
  if (!isShared(k)) return null;
  if (!/\.json$/i.test(k)) return null;
  if (arrayEntryOf(k)) return null;
  const at = k.lastIndexOf('/');
  if (at < 0) return null;
  const dir = k.slice(0, at);
  const name = k.slice(at + 1).replace(/\.json$/i, '');
  if (!dir || !name) return null;
  return { scope: FILE_SCOPE_PREFIX + dir, id: name };
}

// 集合 + 条目 → 它落在哪个本机文件里（实时同步的指纹要用这个还原成文件级变化）
function fileKeyOfScope(scope, id) {
  const s = String(scope || '');
  if (s.indexOf(FILE_SCOPE_PREFIX) === 0) {
    return s.slice(FILE_SCOPE_PREFIX.length) + '/' + String(id || '') + '.json';
  }
  for (let i = 0; i < ARRAY_FILES.length; i += 1) {
    const entry = ARRAY_FILES[i];
    for (let j = 0; j < entry.sets.length; j += 1) {
      if (entry.sets[j].scope === s) return entry.key;
    }
  }
  return '';
}

function scopeRecordKeys(scope) {
  const st = loadState();
  const out = [];
  Object.keys(st.items).forEach((k) => {
    if (st.items[k] && st.items[k].scope === scope) out.push(k);
  });
  return out;
}

/* ------------------------------ 条目模型：推送 ------------------------------ */

function rememberItem(scope, id, h) {
  loadState().items[itemKey(scope, id)] = { scope, id, h };
  lastPushAt = Date.now();
}

function forgetItem(scope, id) {
  delete loadState().items[itemKey(scope, id)];
  lastPushAt = Date.now();
}

function planArrayWrite(entry, value, allowDelete) {
  const st = loadState();
  const ops = [];
  entry.sets.forEach((set) => {
    const arr = value && Array.isArray(value[set.field]) ? value[set.field] : [];
    const seen = new Set();
    arr.forEach((el) => {
      if (!el || typeof el !== 'object') return;
      const id = String(el[set.id] === undefined || el[set.id] === null ? '' : el[set.id]).trim();
      if (!id) return;
      seen.add(id);
      const body = JSON.stringify(el);
      const h = hashText(body);
      const prev = st.items[itemKey(set.scope, id)];
      if (prev && prev.h === h) return;
      ops.push({ op: 'put', scope: set.scope, id, body, h });
    });
    if (!allowDelete) return;
    scopeRecordKeys(set.scope).forEach((k) => {
      const rec = st.items[k];
      if (!rec || seen.has(rec.id)) return;
      ops.push({ op: 'del', scope: set.scope, id: rec.id });
    });
  });
  return ops;
}

function planFileWrite(key, value) {
  const loc = fileScopeOf(key);
  if (!loc) return [];
  const body = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const h = hashText(normalizeBody(body));
  const prev = loadState().items[itemKey(loc.scope, loc.id)];
  if (prev && prev.h === h) return [];
  return [{ op: 'put', scope: loc.scope, id: loc.id, body, h }];
}

function enqueueItems(ops) {
  if (!ops || !ops.length) return;
  ops.forEach((op) => {
    pending.set(itemKey(op.scope, op.id), op);
  });
  saveState();
  ensureWatchdog();
  drain();
}

function jobOf(ops, scope, id) {
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i].scope === scope && ops[i].id === id) return ops[i];
  }
  return null;
}

async function drain() {
  // 冷启动时 pending 还是空的，先读一次状态文件，把上次没推完的 outbox 接回来，
  // 否则「进程刚起来就 flush」会以为队列是空的，本地改动要等到下一次写入才被推走。
  loadState();
  if (running) return running;
  if (retryAt && Date.now() < retryAt) return { pending: pending.size };
  ensureWatchdog();
  // 这里必须让函数体延后一个微任务才开始跑。以前直接 (async () => {})() 的话，
  // 队列为空时函数体会同步跑完、finally 把 running 置空，紧接着又被赋值成「已完成的 promise」，
  // 从此 running 永远非空，后面每次 drain() 都直接返回那个旧 promise，
  // 队列里的改动再也没人推——这才是「我改了什么同事那边一点反应都没有」的真正原因。
  running = Promise.resolve().then(async () => {
    try {
      for (let guard = 0; guard < 200; guard += 1) {
        if (!pending.size) break;
        const jobs = Array.from(pending.values());
        pending.clear();
        inFlight.clear();
        jobs.forEach((job) => inFlight.set(itemKey(job.scope, job.id), job));
        saveState();
        const puts = jobs.filter((j) => j.op === 'put');
        const dels = jobs.filter((j) => j.op === 'del');
        const retry = [];
        let failure = '';

        if (puts.length) {
          try {
            const out = await api.save(puts.map((j) => ({ scope: j.scope, id: j.id, body: j.body })));
            (out.saved || []).forEach((it) => {
              const job = jobOf(puts, it.scope, it.id);
              rememberItem(it.scope, it.id, job ? job.h : hashText(normalizeBody(it.body || '')));
              clearStuck(it.scope, it.id);
            });
            (out.failed || []).forEach((f) => {
              const status = Number(f.status) || 0;
              const msg = f.error || ('状态 ' + status);
              const job = jobOf(puts, f.scope, f.id);
              markStuck(f.scope, f.id, msg);
              if (status >= 500 || status === 429 || status === 0) {
                if (job) retry.push(job);
                failure = failure || (f.scope + '/' + f.id + '：' + msg);
                return;
              }
              // 400 / 413：内容本身不合法（空内容 / 超过 8MB），重试也不会变，
              // 只能记成「处理过」放过，但必须报到界面上，不能让人以为写进去了
              if (status === 400 || status === 413) {
                rememberItem(f.scope, f.id, job ? job.h : hashText(''));
                failure = failure || (f.scope + '/' + f.id + '：' + msg);
                return;
              }
              // 401 / 403 等授权类失败：以前这里把条目记成「已同步」再悄悄丢掉，
              // 结果本地改动既没上云、又会在下一轮拉取时被云端旧版本覆盖回去。
              // 现在一律保留待重推，并且把原因报到界面上。
              if (job) retry.push(job);
              failure = failure || (f.scope + '/' + f.id + '：' + msg);
            });
          } catch (e) {
            failure = String((e && e.message) || e);
            puts.forEach((j) => {
              markStuck(j.scope, j.id, failure);
              retry.push(j);
            });
          }
        }

        if (dels.length) {
          try {
            const out = await api.softDelete(dels.map((j) => ({ scope: j.scope, id: j.id })));
            (out.deleted || []).forEach((it) => {
              forgetItem(it.scope, it.id);
              clearStuck(it.scope, it.id);
            });
            (out.failed || []).forEach((f) => {
              const status = Number(f.status) || 0;
              if (status >= 500 || status === 429 || status === 0) {
                const job = jobOf(dels, f.scope, f.id);
                markStuck(f.scope, f.id, f.error || '服务端暂时不可用');
                if (job) retry.push(job);
                failure = failure || (f.scope + '/' + f.id + '：' + (f.error || '服务端暂时不可用'));
                return;
              }
              // 4xx：八成是别人创建的条目，删不了是正常结果，等下一轮拉取把它补回本地。
              // 这属于预期内结果，不能当成同步异常报出去，否则界面会永远挂着一条假故障。
              forgetItem(f.scope, f.id);
              clearStuck(f.scope, f.id);
            });
          } catch (e) {
            failure = String((e && e.message) || e);
            dels.forEach((j) => {
              markStuck(j.scope, j.id, failure);
              retry.push(j);
            });
          }
        }

        inFlight.clear();
        // 只有真出错才覆盖错误信息。以前这里每轮无条件赋值，一次成功就把错误抹成空，
        // 界面上永远「一切正常」，实际上改动正躺在队列里推不出去。
        if (failure) noteError(failure, 'push');
        else if (!pending.size && !stuck.size) clearError('push');
        if (retry.length) {
          retry.forEach((j) => pending.set(itemKey(j.scope, j.id), j));
          pushFailures += 1;
          retryAt = Date.now() + pushGapMs();
        } else {
          retryAt = 0;
          pushFailures = 0;
        }
        saveState();
        if (retry.length) break;
      }
      if (!pending.size && !stuck.size) clearError('push');
    } finally {
      running = null;
    }
  });
  return running;
}

async function flush() {
  for (let i = 0; i < 20; i += 1) {
    await drain();
    if (running) await running;
    if (!pending.size) break;
    // 上一轮推送被拒后会进入冷却，这里别空转 20 次
    if (retryAt && Date.now() < retryAt) break;
  }
  return { pending: pending.size, error: lastError };
}

async function pushOps(ops) {
  const out = { pushed: 0, failed: 0, firstErr: '' };
  if (!ops.length) return out;
  const puts = ops.filter((o) => o.op === 'put');
  const dels = ops.filter((o) => o.op === 'del');
  if (puts.length) {
    const res = await api.save(puts.map((j) => ({ scope: j.scope, id: j.id, body: j.body })));
    (res.saved || []).forEach((it) => {
      const job = jobOf(puts, it.scope, it.id);
      rememberItem(it.scope, it.id, job ? job.h : hashText(normalizeBody(it.body || '')));
      out.pushed += 1;
    });
    (res.failed || []).forEach((f) => {
      out.failed += 1;
      if (!out.firstErr) out.firstErr = f.scope + '/' + f.id + '：' + (f.error || ('状态 ' + f.status));
    });
  }
  if (dels.length) {
    const res = await api.softDelete(dels.map((j) => ({ scope: j.scope, id: j.id })));
    (res.deleted || []).forEach((it) => {
      forgetItem(it.scope, it.id);
    });
    (res.failed || []).forEach((f) => {
      out.failed += 1;
      if (!out.firstErr) out.firstErr = f.scope + '/' + f.id + '：' + (f.error || ('状态 ' + f.status));
    });
  }
  saveState();
  return out;
}

/* ------------------------------ 条目模型：拉取 ------------------------------ */

function pushUnique(list, value) {
  if (list.indexOf(value) < 0) list.push(value);
}

// 把一批条目变化合并回索引文件：保留原有顺序，新的追加在末尾，被删的移除
function applyArrayOps(fileKey, entry, ops) {
  if (!ops.length) return;
  const file = fileOf(fileKey);
  let before = '';
  let base = null;
  try {
    before = fs.readFileSync(file, 'utf8');
    base = JSON.parse(before);
  } catch (e) {
    base = null;
  }
  if (!base || typeof base !== 'object') base = { version: 1 };

  entry.sets.forEach((set) => {
    const myOps = ops.filter((op) => op.set.scope === set.scope);
    if (!myOps.length) return;
    const prevArr = Array.isArray(base[set.field]) ? base[set.field] : [];
    const byId = new Map();
    prevArr.forEach((el) => {
      if (!el || typeof el !== 'object') return;
      const id = String(el[set.id] === undefined || el[set.id] === null ? '' : el[set.id]).trim();
      if (id) byId.set(id, el);
    });
    const appended = [];
    myOps.forEach((op) => {
      if (op.op === 'del') {
        byId.delete(op.id);
        return;
      }
      const el = safeParse(op.body);
      if (!el || typeof el !== 'object') return;
      if (!byId.has(op.id)) appended.push(op.id);
      byId.set(op.id, el);
    });
    const order = [];
    const seen = new Set();
    prevArr.forEach((el) => {
      if (!el || typeof el !== 'object') return;
      const id = String(el[set.id] === undefined || el[set.id] === null ? '' : el[set.id]).trim();
      if (!id || !byId.has(id) || seen.has(id)) return;
      order.push(id);
      seen.add(id);
    });
    appended.forEach((id) => {
      if (!byId.has(id) || seen.has(id)) return;
      order.push(id);
      seen.add(id);
    });
    byId.forEach((_el, id) => {
      if (seen.has(id)) return;
      order.push(id);
      seen.add(id);
    });
    base[set.field] = order.map((id) => byId.get(id));
  });

  const text = JSON.stringify(base, null, 2);
  if (text === before) return;
  localWriteRaw(file, text);
}

// 把一批云端条目应用到本地业务文件。旧 pull 与后续新路径共用这一处业务规则，
// 不允许另写一份：本机待推保护、正文哈希判断、数组集合的顺序合并与墓碑、整文件原子写入都在这里。
// 副作用只落在 st.items 和业务文件上；网络请求、水位推进、错误记录仍由调用方负责。
function applyCloudItems(items, st) {
  const groups = new Map();
  const changed = [];
  const removed = [];
  const groupOf = (fileKey, entry) => {
    let g = groups.get(fileKey);
    if (!g) {
      g = { entry, ops: [] };
      groups.set(fileKey, g);
    }
    return g;
  };

  (items || []).forEach((it) => {
    const scope = String(it.scope || '');
    const id = String(it.id || '');
    if (!scope || !id) return;
    const fileKey = fileKeyOfScope(scope, id);
    if (!fileKey) return;
    const deleted = Boolean(it.deletedAt);
    const entry = arrayEntryOf(fileKey);

    if (entry) {
      const set = entry.sets.filter((s) => s.scope === scope)[0];
      if (!set) return;
      const k = itemKey(scope, id);
      const prev = st.items[k];
      // 本机还有没推上去的改动：先别用云端旧版本盖掉它
      if (pending.has(k) || inFlight.has(k)) return;
      if (deleted) {
        delete st.items[k];
        groupOf(fileKey, entry).ops.push({ set, op: 'del', id });
        pushUnique(changed, fileKey);
        return;
      }
      const body = String(it.body || '');
      if (!body) return;
      const h = hashText(normalizeBody(body));
      if (prev && prev.h === h) return;
      st.items[k] = { scope, id, h };
      groupOf(fileKey, entry).ops.push({ set, op: 'put', id, body });
      pushUnique(changed, fileKey);
      return;
    }

    const file = fileOf(fileKey);
    const k = itemKey(scope, id);
    // 本机还有没推上去的改动：先别用云端旧版本盖掉它
    if (pending.has(k)) return;
    if (deleted) {
      delete st.items[k];
      if (fs.existsSync(file)) {
        try {
          fs.unlinkSync(file);
        } catch (e) {
          // 删不掉就下一轮再试
        }
        pushUnique(removed, fileKey);
      }
      return;
    }
    const body = String(it.body || '');
    if (!body) return;
    const h = hashText(normalizeBody(body));
    const prev = st.items[k];
    if (prev && prev.h === h && fs.existsSync(file)) return;
    localWriteRaw(file, body);
    st.items[k] = { scope, id, h };
    pushUnique(changed, fileKey);
  });

  groups.forEach((g, fileKey) => applyArrayOps(fileKey, g.entry, g.ops));
  return { changed, removed };
}

// 增量拉正文时的并发上限：既不想串行等太久，也不想把本机连接打满。
const FETCH_CONCURRENCY = Math.max(1, Number(process.env.STUDIO_FETCH_CONCURRENCY || 6) || 6);

// 有上限的并发映射。
async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  const n = Math.max(1, Math.min(limit || 1, list.length));
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next;
      next += 1;
      out[i] = await fn(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

// 增量拉取：先只拿「哪几条变了」的指纹（服务端只回 updatedAt / deletedAt 两列），再按 id 逐条取正文。
// 没变过的正文一个字节都不搬——这是账单里最大的一笔。
async function pullChanged(since) {
  const metas = await api.meta([], since);
  const items = [];
  const targets = [];
  metas.items.forEach((m) => {
    const scope = String(m.scope || '');
    const id = String(m.id || '');
    if (!scope || !id) return;
    if (m.deletedAt) {
      // 墓碑只带删除标记，正文早就没了，不用再取
      items.push({ scope, id, deletedAt: m.deletedAt });
      return;
    }
    targets.push({ scope, id });
  });
  let failed = 0;
  const fetched = await mapLimit(targets, FETCH_CONCURRENCY, async (t) => {
    try {
      return await api.getOne(t.scope, t.id);
    } catch (e) {
      // 单条取失败不拖垮整轮，但要记下来：这一轮水位不前进，下一轮还会把它带回来
      failed += 1;
      return null;
    }
  });
  fetched.forEach((it) => { if (it) items.push(it); });
  return { items, serverTime: metas.serverTime, scanned: metas.items.length, incomplete: failed > 0 };
}

async function itemPull(opts) {
  const o = opts || {};
  // 冷却期内不发起网络请求，直接告诉调用方「稍后自动重试」；手动全量同步（force）不受此限
  const waiting = probeWaiting();
  if (waiting && !o.force) return { ok: false, reason: 'backoff', error: probeError, changed: [], removed: [] };
  const fl = await flush();
  const st = loadState();
  // 升级后第一次拉取走全量：把历史上因为水位错位而永久漏掉的正文一次性补回来
  const needFull = Boolean(o.force) || st.schema !== SYNC_SCHEMA;
  const since = needFull ? '' : st.since || '';
  let res;
  try {
    // 全量（首次 / schema 升级 / 手动强制）仍一次拉全：1 次请求最省，也保证不漏。
    // 增量改走指纹 + 按需取正文，没变的正文不搬。
    res = (since && useApi()) ? await pullChanged(since) : await api.list([], since);
    clearProbeError();
  } catch (e) {
    noteProbeError(e);
    throw e;
  }
  // 只有全量拉取时返回的才是「云端总行数」，增量那批只是变化的部分
  if (!since) {
    lastCloudDocs = res.items.filter((it) => !it.deletedAt).length;
    lastCloudDocsAt = Date.now();
  }

  const applied = applyCloudItems(res.items, st);
  const changed = applied.changed;
  const removed = applied.removed;

  // 水位往回退一个重叠窗口再存：serverTime 是扫描结束后才取的，正文/索引又是分两次推的，
  // 不退这一步的话，落在两次写入之间的那批行会被 updatedAt<=since 永久过滤（同事只剩标题空壳）。
  // 这一轮有正文没取到（incomplete）时水位原地不动，下一轮会把它们重新带回来，不会漏。
  if (res.serverTime && !res.incomplete) {
    const t = Date.parse(res.serverTime);
    const base = isNaN(t) ? Date.now() : t;
    st.since = new Date(base - SINCE_OVERLAP_MS).toISOString();
  }
  st.schema = SYNC_SCHEMA;
  saveState();
  lastPullAt = Date.now();
  clearError('pull');
  return {
    ok: true,
    changed,
    removed,
    scanned: res.scanned || res.items.length,
    pending: fl.pending,
  };
}

async function itemBootstrap() {
  // 增量模式已经记过快照水位时，启动只补最后一段变化，不再每次开机把整表正文重拉一遍。
  // 第一次使用或世代变化时，v2 自己会走快照，数据仍然完整。
  const first = (syncV2.mode() === 'on' && syncV2.canTry())
    ? await v2Pull({})
    : await itemPull({ force: true });

  const locals = [];
  SHARED_PREFIXES.forEach((p) => walkJson(fileOf(p.replace(/\/$/, '')), locals));
  const ops = [];
  locals.forEach((file) => {
    const key = keyOf(file);
    let value = null;
    try {
      value = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      return;
    }
    const entry = arrayEntryOf(key);
    if (entry) {
      planArrayWrite(entry, value, false).forEach((op) => ops.push(op));
      return;
    }
    planFileWrite(key, value).forEach((op) => ops.push(op));
  });

  const res = await pushOps(ops);
  const out = {
    ok: true,
    pushed: res.pushed,
    failed: res.failed,
    pulled: first.changed ? first.changed.length : 0,
    removed: first.removed ? first.removed.length : 0,
    cloudDocs: Object.keys(loadState().items).length,
  };
  lastBoot = {
    at: Date.now(),
    ok: true,
    error: res.failed ? ('首次上云有 ' + res.failed + ' 条推送失败（' + res.firstErr + '）') : '',
    pushed: res.pushed,
    failed: res.failed,
  };
  if (lastBoot.error) noteError(lastBoot.error);
  return out;
}

/* ------------------- 直连模式（旧的 AccessKey 直连 Tablestore） ------------------- */

function legacyRememberPut(key, value, res) {
  const st = loadState();
  st.docs[key] = { mtime: res.mtime, size: res.size };
  saveState();
  baseCache.set(key, value);
  noBase.delete(key);
  lastPushAt = Date.now();
}

async function legacyPushOne(key, job) {
  const value = job.value;
  if (job.hasBase) {
    const res = await ts.putRow(key, value, {});
    legacyRememberPut(key, value, res);
    return;
  }
  try {
    const res = await ts.putRow(key, value, { createOnly: true });
    legacyRememberPut(key, value, res);
  } catch (e) {
    if (!ts.isConflict(e)) throw e;
    const row = await ts.getRow(key);
    const body = row ? safeParse(row.body) : null;
    if (body === null) return;
    localWrite(job.file, body);
    const st = loadState();
    st.docs[key] = { mtime: row.mtime, size: row.size };
    saveState();
    baseCache.set(key, body);
  }
}

async function legacyDeleteOne(key) {
  await ts.removeRow(key);
  dropState(key);
  lastPushAt = Date.now();
}

async function legacyDrain() {
  if (running) return running;
  running = Promise.resolve().then(async () => {
    try {
      for (let guard = 0; guard < 500; guard += 1) {
        const first = pending.keys().next();
        if (first.done) break;
        const key = first.value;
        const job = pending.get(key);
        pending.delete(key);
        inFlight.set(key, job);
        saveState();
        try {
          if (job && job.op === 'del') await legacyDeleteOne(key);
          else if (job) await legacyPushOne(key, job);
          inFlight.delete(key);
          saveState();
          clearError('push');
        } catch (e) {
          inFlight.delete(key);
          pending.set(key, job);
          saveState();
          noteError(String((e && e.message) || e), 'push');
          break;
        }
      }
    } finally {
      running = null;
    }
  });
  return running;
}

function legacyEnqueue(key, file, value, hasBase) {
  pending.set(key, { file, value, hasBase });
  saveState();
  legacyDrain();
}

async function legacyFlush() {
  for (let i = 0; i < 20; i += 1) {
    await legacyDrain();
    if (running) await running;
    if (!pending.size) break;
  }
  return { pending: pending.size, error: lastError };
}

async function legacyPull(opts) {
  const o = opts || {};
  const fl = await legacyFlush();
  await ts.ensureTable();
  const metas = await ts.listMeta('');
  const st = loadState();

  const cloudMap = new Map();
  metas.forEach((m) => {
    if (isShared(m.docId)) cloudMap.set(m.docId, m.mtime);
  });

  const changed = [];
  const keys = Array.from(cloudMap.keys());
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const file = fileOf(key);
    const prev = st.docs[key];
    const hasLocal = fs.existsSync(file);
    if (hasLocal && prev && prev.mtime === cloudMap.get(key) && !o.force) continue;
    const row = await ts.getRow(key);
    if (!row) continue;
    const body = safeParse(row.body);
    if (body === null) continue;
    localWrite(file, body);
    st.docs[key] = { mtime: row.mtime, size: row.size };
    baseCache.set(key, body);
    noBase.delete(key);
    changed.push(key);
  }

  const removed = [];
  if (!fl.pending && cloudMap.size > 0) {
    const locals = [];
    SHARED_PREFIXES.forEach((p) => walkJson(fileOf(p.replace(/\/$/, '')), locals));
    locals.forEach((file) => {
      const key = keyOf(file);
      if (!isShared(key) || cloudMap.has(key)) return;
      if (pending.has(key) || noBase.has(key)) return;
      try {
        fs.unlinkSync(file);
      } catch (e) {
        return;
      }
      delete st.docs[key];
      baseCache.delete(key);
      removed.push(key);
    });
  }

  saveState();
  lastPullAt = Date.now();
  clearError('pull');
  return { ok: true, changed, removed, scanned: metas.length };
}

async function legacyBootstrap() {
  try {
    await ts.ensureTable();
    const metas = await ts.listMeta('');
    const cloudMap = new Map();
    metas.forEach((m) => cloudMap.set(m.docId, m.mtime));

    const locals = [];
    SHARED_PREFIXES.forEach((p) => walkJson(fileOf(p.replace(/\/$/, '')), locals));

    const st = loadState();
    const toPush = [];
    locals.forEach((file) => {
      const key = keyOf(file);
      if (!cloudMap.has(key)) toPush.push(file);
    });

    let pushed = 0;
    let failed = 0;
    let firstErr = '';
    for (let i = 0; i < toPush.length; i += 1) {
      const file = toPush[i];
      const key = keyOf(file);
      let value = null;
      try {
        value = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        continue;
      }
      try {
        const res = await ts.putRow(key, value, { createOnly: true });
        st.docs[key] = { mtime: res.mtime, size: res.size };
        baseCache.set(key, value);
        pushed += 1;
      } catch (e) {
        failed += 1;
        if (!firstErr) firstErr = key + '：' + String((e && e.message) || e);
      }
    }
    saveState();

    const res = await legacyPull();
    const out = {
      ok: true,
      pushed,
      failed,
      pulled: res.changed ? res.changed.length : 0,
      removed: res.removed ? res.removed.length : 0,
      cloudDocs: cloudMap.size + pushed,
    };
    lastBoot = {
      at: Date.now(),
      ok: true,
      error: failed ? ('首次上云有 ' + failed + ' 份文档推送失败（' + firstErr + '）') : '',
      pushed,
      failed,
    };
    if (lastBoot.error) noteError(lastBoot.error, 'boot');
    else clearError('boot');
    return out;
  } catch (e) {
    const msg = String((e && e.message) || e);
    noteError(msg, 'boot');
    lastBoot = { at: Date.now(), ok: false, error: msg, pushed: 0, failed: 0 };
    throw e;
  }
}

/* -------------------------------- 对外统一接口 -------------------------------- */

function noteRead(file, value) {
  const key = keyOf(file);
  if (!isShared(key)) return;
  baseCache.set(key, value);
  noBase.delete(key);
}

function write(file, value) {
  const key = keyOf(file);
  const existed = fs.existsSync(file);
  localWrite(file, value);
  const shared = isShared(key);
  baseCache.set(key, value);
  if (!enabled() || !shared) return;

  if (useApi()) {
    // 本机还没拉到这份文件的真实内容时（读出来是兜底值），只允许新增，不允许删条目，
    // 否则一次「基于空数组的写」会把云端整集合删光
    const allowDelete = existed && !noBase.has(key);
    const entry = arrayEntryOf(key);
    const ops = entry ? planArrayWrite(entry, value, allowDelete) : planFileWrite(key, value);
    enqueueItems(ops);
    return;
  }

  const hasBase = !noBase.has(key);
  legacyEnqueue(key, file, value, hasBase);
}

function read(file, fallback) {
  const key = keyOf(file);
  let value = fallback;
  let exists = false;
  try {
    if (fs.existsSync(file)) {
      value = JSON.parse(fs.readFileSync(file, 'utf8'));
      exists = true;
    }
  } catch (e) {
    value = fallback;
  }
  if (!isShared(key)) return value;
  if (exists) {
    baseCache.set(key, value);
    noBase.delete(key);
  } else if (enabled()) {
    // 本机没有这份文档：记下「无基线」，避免接下来的写把云端整份覆盖成空
    noBase.add(key);
  }
  return value;
}

// 开启云同步后不能凭空造空文件，否则会把云端已有数据当成「被我删光了」。缺文件时交给 pull 补齐。
function ensure(file, emptyValue) {
  if (fs.existsSync(file)) return;
  if (enabled() && isShared(keyOf(file))) return;
  localWrite(file, emptyValue);
}

function remove(file) {
  const key = keyOf(file);
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch (e) {
    // 本地已经没有了也继续走云端删除
  }
  baseCache.delete(key);
  noBase.delete(key);
  if (!enabled() || !isShared(key)) {
    dropState(key);
    return;
  }

  if (useApi()) {
    const entry = arrayEntryOf(key);
    if (entry) {
      const ops = [];
      entry.sets.forEach((set) => {
        scopeRecordKeys(set.scope).forEach((k) => {
          ops.push({ op: 'del', scope: set.scope, id: loadState().items[k].id });
        });
      });
      enqueueItems(ops);
      return;
    }
    const loc = fileScopeOf(key);
    if (!loc) return;
    enqueueItems([{ op: 'del', scope: loc.scope, id: loc.id }]);
    return;
  }

  pending.set(key, { op: 'del', file });
  saveState();
  legacyDrain();
}

// 连续「走新接口失败但先不整表重下」的轮数，只用于状态展示。
let degradeStreak = 0;

// 上一次「整表对齐」的时间：增量同步成功也算（此刻本地已与云端一致），
// 或退到旧路径整表拉取也算（整表本身就是一次对齐）。
// 窗口内再来一次整表没有意义，只会白白多传一份全量。
let lastFullFallbackAt = 0;

// 整表兜底的最小间隔：旧路径一次就是全表正文（实测 266 份约 4MB），
// 不能每轮失败都重下一遍。
// 关键：计时基准是「上次整表兜底」而不是「上次成功同步」——
// 账号服务持续不可用几小时时，上一次成功早就超窗了，按「上次成功」算等于护栏失效，
// 每次轮询都整表重下（60 秒一次、一天 1400+ 次）。改成按上次整表算，长故障下也只在窗口处补一次。
// 计时不清零：成功后也不重置，避免连接反复抖动时每次失败都整表重下；
// 增量同步本身会补齐，闪断只会晚几十秒，不需要用整表去顶。
// STUDIO_SYNC_DEGRADE_MS 可覆盖（0 = 立即允许回退，仅用于测试）。
function degradeWindowMs() {
  const n = Number(process.env.STUDIO_SYNC_DEGRADE_MS || 300000);
  return Number.isFinite(n) && n >= 0 ? n : 300000;
}

function guardOn() {
  return typeof syncV2.guard === 'function' ? syncV2.guard() : false;
}

// 还没有整表兜底记录，或距上次整表兜底已超过窗口：这一轮可以退一次整表
function fullFallbackDue() {
  return !lastFullFallbackAt || Date.now() - lastFullFallbackAt >= degradeWindowMs();
}

// 还在窗口内：不发请求，也不改本地内容，等下一轮或熔断结束后再补
function degradeHold() {
  return guardOn() && !fullFallbackDue();
}

// 记下这次整表兜底的时间，用于给下一次兜底限速
function markFullFallback() {
  lastFullFallbackAt = Date.now();
}

// 降级返回：这一轮不发请求，也不改本地任何内容，等熔断结束后再补。
// 对上层形状不变（ok/changed/removed/scanned/pending 都在），只多一个 degraded 标记。
function degradedResult(reason) {
  degradeStreak += 1;
  return {
    ok: true,
    changed: [],
    removed: [],
    scanned: 0,
    pending: 0,
    degraded: true,
    reason: String(reason || ''),
  };
}

// 「接口不存在」不是抖动：旧账号服务只有旧接口，必须走旧路径，否则永远同步不了
function fallbackUnsupported() {
  const status = Number((typeof syncV2.lastFallbackStatus === 'function' ? syncV2.lastFallbackStatus() : 0) || 0);
  return status === 404 || status === 501;
}

// 同步 v2 成功后的收尾：清掉探活冷却与旧错误，只按快照的结果更新云端行数
async function v2Pull(opts) {
  const o = opts || {};
  // 熔断窗口内不再撞新接口（§7.6）。但不能因此每一轮都拿旧路径整表重下：
  // 抖动（超时/断连、账号服务重启）期间只降级，窗口处才补一次整表，保证不会永久不同步。
  if (!syncV2.canTry()) {
    if (!fallbackUnsupported() && degradeHold()) return degradedResult('fallback-window');
    degradeStreak = 0;
    markFullFallback();
    return itemPull(opts);
  }
  // 探活冷却与手动全量的判定沿用旧路径语义，避免两套冷却互相打架
  if (probeWaiting() && !o.force) {
    if (degradeHold()) return degradedResult('probe-cooldown');
    markFullFallback();
    return itemPull(opts);
  }
  const fl = await flush();
  try {
    const out = await syncV2.pull(o, { apply: applyCloudItems, loadState, saveState });
    degradeStreak = 0;
    markFullFallback();
    clearProbeError();
    clearError('pull');
    lastPullAt = Date.now();
    if (out.snapshot) {
      lastCloudDocs = out.cloudDocs;
      lastCloudDocsAt = Date.now();
    }
    return {
      ok: true,
      changed: out.changed,
      removed: out.removed,
      scanned: out.scanned,
      pending: fl.pending,
    };
  } catch (e) {
    // 静默回退：新接口不可用不该让用户看到红字（§7.6）。
    // 但「接口不存在」之外的抖动（超时、断连、账号服务重启）不该立刻拿旧路径整表重下去顶：
    // 旧路径一次就是全表正文（十几 MB），抖一下的代价远大于晚几十秒同步。
    const status = Number((e && e.status) || 0);
    const unsupported = status === 404 || status === 501;
    // 用户主动点了同步：这一次值得等，不受整表限速约束
    if (!unsupported && !o.force && degradeHold()) return degradedResult((e && e.message) || e);
    degradeStreak = 0;
    markFullFallback();
    return itemPull(opts);
  }
}

// 影子模式：业务仍完全走旧路径，只是额外做一次只读比对，不写业务文件、不动 outbox、不推任何水位（§8.1）
async function shadowPull(opts) {
  const out = await itemPull(opts);
  try {
    await syncV2.compare({
      skip: (scope, id) => {
        const k = itemKey(scope, id);
        return pending.has(k) || inFlight.has(k);
      },
    });
  } catch (e) {
    // 比对失败只说明影子样本没采到，不影响旧路径结果
  }
  return out;
}

async function pull(opts) {
  if (!enabled()) return { ok: false, reason: 'cloud-disabled', changed: [], removed: [] };
  if (!useApi()) return legacyPull(opts);
  const m = syncV2.mode();
  if (m === 'on') return v2Pull(opts);
  if (m === 'shadow') return shadowPull(opts);
  return itemPull(opts);
}

async function bootstrap() {
  if (!enabled()) return { ok: false, reason: 'cloud-disabled' };
  try {
    if (useApi()) return await itemBootstrap();
    return await legacyBootstrap();
  } catch (e) {
    const msg = String((e && e.message) || e);
    noteError(msg, 'boot');
    lastBoot = { at: Date.now(), ok: false, error: msg, pushed: 0, failed: 0 };
    throw e;
  }
}

// 给实时同步用：返回「文件级」指纹，形状与旧的 tablestore.listMeta 一致
async function cloudMeta() {
  return guarded(async () => {
    if (!useApi()) {
      const metas = await ts.listMeta('');
      return metas.map((m) => ({ docId: m.docId, mtime: m.mtime }));
    }
    const res = await api.meta([]);
    lastCloudDocs = res.items.filter((it) => !it.deletedAt).length;
    lastCloudDocsAt = Date.now();
    const best = new Map();
    res.items.forEach((it) => {
      const fileKey = fileKeyOfScope(it.scope, it.id);
      if (!fileKey) return;
      const stamp = Date.parse(it.updatedAt || '') || 0;
      const prev = best.get(fileKey);
      if (prev === undefined || stamp > prev) best.set(fileKey, stamp);
    });
    return Array.from(best.keys()).map((k) => ({ docId: k, mtime: best.get(k) }));
  });
}

// 真探活：真的去共享表读一次，而不是只验登录会话。
// 只读不写，不往共享表里塞测试数据；返回云端真实行数和耗时。
async function probe() {
  if (!enabled()) throw new Error('云同步未启用或配置不完整');
  const t0 = Date.now();
  return guarded(async () => {
    if (!useApi()) {
      const metas = await ts.listMeta('');
      lastCloudDocs = metas.length;
      lastCloudDocsAt = Date.now();
      return { mode: 'direct', rows: metas.length, ms: Date.now() - t0 };
    }
    const res = await api.meta([]);
    lastCloudDocs = res.items.filter((it) => !it.deletedAt).length;
    lastCloudDocsAt = Date.now();
    return { mode: 'account', rows: res.items.length, ms: Date.now() - t0 };
  });
}

function status() {
  const st = loadState();
  const localDocs = useApi() ? Object.keys(st.items).length : Object.keys(st.docs).length;
  const stuckList = Array.from(stuck.values())
    .sort((a, b) => b.at - a.at)
    .slice(0, 10);
  const base = {
    enabled: enabled(),
    mode: useApi() ? 'account' : 'direct',
    docs: localDocs,
    localDocs,
    cloudDocs: lastCloudDocs,
    cloudDocsAt: lastCloudDocsAt,
    pending: pending.size + inFlight.size,
    pendingItems: Array.from(inFlight.values()).concat(Array.from(pending.values()))
      .slice(0, 10)
      .map((j) => ({ scope: j.scope, id: j.id, op: j.op })),
    stuck: stuckList,
    stuckCount: stuck.size,
    retryInMs: retryAt ? Math.max(0, retryAt - Date.now()) : 0,
    lastError,
    lastErrorAt,
    lastErrorScope,
    lastPushAt,
    lastPushAgoMs: lastPushAt ? Date.now() - lastPushAt : 0,
    lastPullAt,
    lastBoot,
    probeRetryInMs: probeRetryAt ? Math.max(0, probeRetryAt - Date.now()) : 0,
    probeError,
  };
  // 只增不删：新增的 v2 字段挂在旧字段之外，旧调用方读到的形状不变（§7.7）
  base.syncGuard = typeof syncV2.guard === 'function' ? syncV2.guard() : false;
  base.degradeStreak = degradeStreak;
  // 供页面/排查观察「整表兜底」的节奏：0 表示最近没有整表兜底
  base.lastFullFallbackAt = lastFullFallbackAt;
  base.fullFallbackGapMs = degradeWindowMs();
  return Object.assign(base, syncV2.status());
}

module.exports = {
  SHARED_PREFIXES,
  arrayFiles,
  applyCloudItems,
  isShared,
  keyOf,
  fileOf,
  fileKeyOfScope,
  enabled,
  read,
  write,
  ensure,
  noteRead,
  localWrite,
  remove,
  pull,
  bootstrap,
  flush,
  retryNow,
  status,
  noteError,
  cloudMeta,
  probe,
};
