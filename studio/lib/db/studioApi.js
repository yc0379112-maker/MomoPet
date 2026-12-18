// 共享平台客户端：/api/studio/*
// 由桌宠拉起工作台时注入 STUDIO_API_BASE（例如 http://127.0.0.1:5180/api/studio）与 STUDIO_TOKEN。
// 身份就是桌宠账号本身，写进去的条目归属于该账号；本机不再需要保存任何 AccessKey。
// 地址与令牌经 connection.js 读取：桌宠会随时更新（账号服务换端口、退出重登），请求前现取，不再固化。

const conn = require('./connection');

const DEFAULT_TIMEOUT = 30000;
const MAX_PAYLOAD = 6 * 1024 * 1024;

const TIMEOUT_TEXT = '同步读取超时，将自动重试；本地修改仍保留';

// 本地账号服务（博道咪进程内的 127.0.0.1:5180）重启/换端口的那几秒里，连接会被直接拒绝。
// 按下面的节奏等一等基本都能等到服务回来（累计约 5.1 秒，远小于各接口自己的超时）。
const CONN_RETRY_DELAYS = [600, 1500, 3000];

// 轻量计数：只记录次数与响应字节，不改动任何接口的返回形状。
// 有了按路由的字节数，就能直接看出「钱花在探测还是快照」：探测每次几百字节，快照每次几 MB。
const counters = { requests: 0, timeouts: 0, bytes: 0, byRoute: {} };

function stats() {
  return {
    requests: counters.requests,
    timeouts: counters.timeouts,
    bytes: counters.bytes,
    byRoute: Object.assign({}, counters.byRoute),
  };
}

function noteBytes(route, size) {
  const key = String(route || '').split('?')[0] || 'unknown';
  counters.bytes += size;
  const bucket = counters.byRoute[key] || (counters.byRoute[key] = { requests: 0, bytes: 0 });
  bucket.requests += 1;
  bucket.bytes += size;
}

function base() {
  return conn.read().base;
}

function token() {
  return conn.read().token;
}

function configured() {
  return Boolean(base() && token());
}

// 取网络错误码：fetch 失败时真正的 code 可能在 cause 上，也可能在 cause.errors[]（多地址聚合）
function errorCode(error) {
  const seen = new Set();
  function walk(e, depth) {
    if (!e || typeof e !== 'object' || depth > 3 || seen.has(e)) return '';
    seen.add(e);
    if (e.code) return String(e.code);
    if (Array.isArray(e.errors)) {
      for (let i = 0; i < e.errors.length; i += 1) {
        const hit = walk(e.errors[i], depth + 1);
        if (hit) return hit;
      }
    }
    return walk(e.cause, depth + 1);
  }
  return walk(error, 0);
}

function friendly(error, timeoutText) {
  const status = Number((error && error.status) || 0);
  if (status === 401) return new Error('登录状态已失效：请在博道咪里重新登录，登录后云同步会自动恢复');
  // 我们自己的超时中止：不是网络断了，也不是登录失效，单独给一句人话
  if (error && error.aborted) {
    const err = new Error(timeoutText || TIMEOUT_TEXT);
    err.aborted = true;
    err.code = 'ETIMEDOUT';
    return err;
  }
  if (error && error.status) return error;
  const code = errorCode(error);
  if (code === 'ECONNREFUSED') return new Error('本机账号服务没有响应（可能正在更新），稍后会自动重连');
  if (code === 'ECONNRESET' || code === 'EPIPE') return new Error('与本机账号服务的连接被中断，稍后会自动重连');
  return error;
}

// 地址换了 / 令牌换了才值得重试；连接信息没变就说明重试也没用，直接把原因报出去
function retryable(error) {
  if (!error) return false;
  if (error.aborted) return false; // 自己的超时中止：连接信息没变，立刻重试只会再超时一次
  const status = Number(error.status || 0);
  if (status === 401) return true;
  return !status && Boolean(error.cause || error.code); // 网络层失败（连接被拒、连接中断等）
}

// 本地连接类错误：账号服务暂时不在，等一会儿它自己会回来
function connectionLost(error) {
  if (!error || error.aborted) return false;
  const code = errorCode(error);
  return code === 'ECONNREFUSED'
    || code === 'ECONNRESET'
    || code === 'EPIPE'
    || code === 'ECONNABORTED'
    || code === 'ENOTFOUND'
    || code === 'EAI_AGAIN'
    || code === 'EHOSTUNREACH'
    || code === 'ENETUNREACH';
}

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

async function attempt(method, route, body, timeoutMs) {
  const controller = new AbortController();
  const limit = timeoutMs || DEFAULT_TIMEOUT;
  const timer = setTimeout(() => controller.abort(), limit);
  counters.requests += 1;
  try {
    const headers = { Authorization: 'Bearer ' + token() };
    const opts = { method, headers, signal: controller.signal };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(base() + route, opts);
    const text = await res.text();
    // 记账放在解析之前：失败响应（4xx/5xx）同样计入，因为云端同样按外网下行计费
    noteBytes(route, Buffer.byteLength(text, 'utf8'));
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('云端接口返回 ' + res.status));
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data || {};
  } catch (e) {
    // 超时是我们自己 abort 的：打标记，让重试判定与文案都能区分「慢」和「断」
    if (controller.signal.aborted) {
      const err = e && typeof e === 'object' ? e : new Error('同步读取超时');
      err.aborted = true;
      err.timeoutMs = limit;
      if (!err.code) err.code = 'ETIMEDOUT';
      counters.timeouts += 1;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function request(method, route, body, timeoutMs) {
  if (!configured()) throw new Error(conn.read().error || '尚未登录云端账号');
  let connRetries = 0;
  let rounds = 0;
  for (;;) {
    rounds += 1;
    const before = conn.read();
    try {
      return await attempt(method, route, body, timeoutMs);
    } catch (e) {
      if (!retryable(e)) throw friendly(e);
      // 失败后强制刷新一次连接信息：账号服务可能刚换了端口，或者刚重新登录换了令牌
      const fresh = conn.read(true);
      if (!fresh.base || !fresh.token) throw new Error(fresh.error || '尚未登录云端账号');
      if (fresh.base !== before.base || fresh.token !== before.token) {
        // 连接信息变了：立刻换新地址再来一次（最多跟退避次数一样多轮，防止文件反复抖动时死循环）
        if (rounds <= CONN_RETRY_DELAYS.length + 1) continue;
        throw friendly(e);
      }
      // 连接信息没变，但属于本地连接类错误：账号服务正在重启/更新，退避等一下再试
      if (connectionLost(e) && connRetries < CONN_RETRY_DELAYS.length) {
        await sleep(CONN_RETRY_DELAYS[connRetries]);
        connRetries += 1;
        continue;
      }
      throw friendly(e);
    }
  }
}

function query(params) {
  const parts = [];
  Object.keys(params || {}).forEach((k) => {
    const v = params[k];
    if (v === undefined || v === null || v === '') return;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
  });
  return parts.length ? '?' + parts.join('&') : '';
}

async function whoami(timeoutMs) {
  return request('GET', '/whoami', undefined, timeoutMs);
}

// scopes 为空表示所有集合；since 为空表示全量
async function list(scopes, since) {
  const out = await request('GET', '/items' + query({ scope: (scopes || []).join(','), since: since || '' }), undefined, 60000);
  return { items: Array.isArray(out.items) ? out.items : [], serverTime: String(out.serverTime || '') };
}

async function getOne(scope, id) {
  const out = await request('GET', '/items/one' + query({ scope, id }));
  return out.item || null;
}

// 只取元信息（不含正文），给实时同步的指纹探测用。
// since 非空时只要这段之后有变化的，服务端只回 updatedAt / deletedAt 两列。
async function meta(scopes, since) {
  const out = await request('GET', '/meta' + query({ scope: (scopes || []).join(','), since: since || '' }), undefined, 20000);
  return { items: Array.isArray(out.items) ? out.items : [], serverTime: String(out.serverTime || '') };
}

function emptySaveResult() {
  return { saved: [], failed: [] };
}

async function save(items) {
  const result = emptySaveResult();
  const list = Array.isArray(items) ? items : [];
  let chunk = [];
  let size = 0;
  const flushChunk = async () => {
    if (!chunk.length) return;
    const out = await request('POST', '/items', { items: chunk }, 60000);
    if (Array.isArray(out.saved)) result.saved = result.saved.concat(out.saved);
    if (Array.isArray(out.failed)) result.failed = result.failed.concat(out.failed);
    chunk = [];
    size = 0;
  };
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const cost = String((item && item.body) || '').length + 200;
    if (chunk.length && size + cost > MAX_PAYLOAD) await flushChunk();
    chunk.push(item);
    size += cost;
  }
  await flushChunk();
  return result;
}

async function softDelete(items) {
  const result = { deleted: [], failed: [] };
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return result;
  let out = null;
  try {
    out = await request('DELETE', '/items', { items: list }, 60000);
  } catch (e) {
    // 同上：整批被拒时 body 里的逐条结果才是真相（例如全是别人创建的条目）
    if (e && e.payload && Array.isArray(e.payload.failed)) out = e.payload;
    else throw e;
  }
  if (Array.isArray(out.deleted)) result.deleted = out.deleted;
  if (Array.isArray(out.failed)) result.failed = out.failed;
  return result;
}

// ===== 图片等二进制中转 =====
// 工作台本机不持有 AccessKey，图片由服务端用自有凭证落 OSS，跨机器共享同一份。

const BLOB_TIMEOUT = 120000;

async function listBlobs(prefix) {
  const out = await request('GET', '/blobs' + query({ prefix }), undefined, 60000);
  return Array.isArray(out.objects) ? out.objects : [];
}

async function getBlob(key) {
  if (!configured()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BLOB_TIMEOUT);
  try {
    const res = await fetch(base() + '/blobs/one' + query({ key }), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token() },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length ? buf : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function putBlob(key, buffer, mime, timeoutMs) {
  if (!configured()) throw new Error('尚未登录云端账号');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || BLOB_TIMEOUT);
  try {
    const res = await fetch(base() + '/blobs' + query({ key }), {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token(),
        'Content-Type': mime || 'application/octet-stream',
      },
      body: buffer,
      signal: controller.signal,
    });
    if (!res.ok) {
      let data = null;
      try {
        data = await res.json();
      } catch (e) {
        data = null;
      }
      const err = new Error((data && data.error) || ('云端接口返回 ' + res.status));
      err.status = res.status;
      err.code = data && data.code;
      err.limit = data && data.limit;
      throw err;
    }
    return (await res.json().catch(() => ({}))) || {};
  } catch (e) {
    if (controller.signal.aborted && !(e && e.status)) {
      if (e && typeof e === 'object') e.aborted = true;
      counters.timeouts += 1;
      throw friendly(e, '图片上传超时，稍后会自动重试；本地文件仍保留');
    }
    throw friendly(e);
  } finally {
    clearTimeout(timer);
  }
}

async function removeBlob(key) {
  const out = await request('DELETE', '/blobs' + query({ key }), undefined, 60000);
  return Boolean(out && out.ok);
}

// 同步 v2 客户端契约（方案 §7.1）：只读协调者提供的世代与水位，不改变旧 list/meta/save/softDelete
async function syncState() {
  const out = await request('GET', '/sync/state', undefined, 20000);
  return {
    generation: String(out.generation || ''),
    headSeq: Math.max(0, Number(out.headSeq || 0) || 0),
    serverTime: String(out.serverTime || ''),
  };
}

async function syncChanges(params) {
  const p = params || {};
  const out = await request('GET', '/sync/changes' + query({
    generation: p.generation,
    after: p.after,
    limit: p.limit,
    metaOnly: p.metaOnly ? 1 : '',
  }), undefined, 60000);
  return {
    generation: String(out.generation || ''),
    items: Array.isArray(out.items) ? out.items : [],
    nextSeq: Math.max(0, Number(out.nextSeq || 0) || 0),
    headSeq: Math.max(0, Number(out.headSeq || 0) || 0),
    hasMore: Boolean(out.hasMore),
  };
}

async function syncSnapshot(params) {
  const p = params || {};
  const out = await request('GET', '/sync/snapshot' + query({
    generation: p.generation,
    cursor: p.cursor,
    limit: p.limit,
  }), undefined, 60000);
  return {
    generation: String(out.generation || ''),
    items: Array.isArray(out.items) ? out.items : [],
    cursor: String(out.cursor || ''),
    done: Boolean(out.done),
  };
}

module.exports = {
  configured,
  base,
  token,
  stats,
  whoami,
  list,
  getOne,
  meta,
  save,
  softDelete,
  listBlobs,
  getBlob,
  putBlob,
  removeBlob,
  syncState,
  syncChanges,
  syncSnapshot,
};
