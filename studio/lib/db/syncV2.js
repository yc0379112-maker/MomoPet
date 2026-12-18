// 云同步 v2 客户端契约（方案 §7.1–§7.7）：新状态文件、开关、快照 + 增量拉取、熔断与指标。
//
// 默认 on：增量同步直接接管真实拉取，只拉 headSeq 之后变化的条目，空闲时不再反复读整表正文。
// 影子模式只留给升级验收：显式设置 STUDIO_SYNC_V2=shadow 才会在旧路径旁边额外做全量比对。
// 设 STUDIO_SYNC_V2=off 可完全停用；新接口不可用时仍会静默回退旧路径。
// 硬约束：
//   1) v2 水位只写 .cloud/sync-v2.json；旧 .cloud/state.json 的 schema 与 since 含义不动
//      （state.json 里仍可能写 items 指纹索引，那是「已应用过哪些条目」的记账，不是水位）；
//   2) 每页先把业务条目落到本地，再持久化 v2 水位：崩溃后按 lastSeq 重放，宁可重复应用，不可跳过；
//   3) 任一阶段失败都不推进水位，由调用方立即回退旧路径，回退后 60 秒内不再试新路径；
//   4) 快照开始前不清空本地业务文件，也不删 outbox。

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { ROOT } = require('../root');
const api = require('./studioApi');

const STATE_DIR = path.join(ROOT, '.cloud');
const STATE_FILE = path.join(STATE_DIR, 'sync-v2.json');

const MODES = ['off', 'shadow', 'on'];
// 日常一律走增量；shadow 会额外全表拉两遍，只能手动用于验收，不能再作为默认值。
const DEFAULT_MODE = 'on';
const PAGE_LIMIT = 200;
const MAX_PAGES = 200;
// 一次失败后 60 秒内不再尝试新路径：避免每个拉取周期都去撞一次 404/超时，把日志和等待都拉长（§7.6）
const FALLBACK_GAP_MS = 60000;

let cached = null;
let effectiveMode = 'legacy';
let fallbackReason = '';
let fallbackAt = 0;
// 最近一次回退对应的 HTTP 状态：用来区分「接口不存在（旧账号服务，必须走旧路径）」
// 与「超时/断连（抖动，先用降级顶住，不要整表重下）」
let fallbackStatus = 0;
let headSeq = 0;
let lastOkAt = 0;
let shadowStat = null;
// watch 用独立水位：只用来唤醒前端，不能与 pull 的 lastSeq 互相推进（§7.5）
let watchGeneration = '';
let watchSeq = 0;

function pushUnique(list, value) {
  if (list.indexOf(value) < 0) list.push(value);
}

function mode() {
  const raw = String(process.env.STUDIO_SYNC_V2 || '').trim().toLowerCase();
  return MODES.indexOf(raw) >= 0 ? raw : DEFAULT_MODE;
}

// 流量护栏（默认开）。只影响「要不要重下整表」，不影响任何一条数据能否同步：
//   1) force 不再无脑触发快照：世代没变、快照已完整时，增量本来就能补齐增删改；
//   2) 云端世代回退（headSeq 变小）时仍强制快照，避免本地水位超前导致永久不同步。
// 需要恢复旧语义（force 必快照）时设 STUDIO_SYNC_FORCE_SNAPSHOT=1。
function guard() {
  return String(process.env.STUDIO_SYNC_FORCE_SNAPSHOT || '') !== '1';
}

function emptyState() {
  return { generation: '', lastSeq: 0, snapshotComplete: false, cursor: '', updatedAt: '' };
}

function normalizeState(raw) {
  const out = emptyState();
  if (!raw || typeof raw !== 'object') return out;
  out.generation = String(raw.generation || '');
  out.lastSeq = Math.max(0, Number(raw.lastSeq || 0) || 0);
  out.snapshotComplete = Boolean(raw.snapshotComplete);
  out.cursor = String(raw.cursor || '');
  out.updatedAt = String(raw.updatedAt || '');
  return out;
}

function load() {
  if (cached) return cached;
  try {
    cached = normalizeState(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
  } catch (e) {
    cached = emptyState();
  }
  return cached;
}

// 原子写：临时文件 + rename；写失败不影响本轮已经落盘的业务内容，下一轮按 lastSeq 重放
function save(next) {
  cached = normalizeState(next);
  cached.updatedAt = new Date().toISOString();
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = STATE_FILE + '.tmp-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(cached, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) {
    // 状态文件写不了就靠下一轮重放，不抛给业务层
  }
  return cached;
}

// 熔断窗口：一次失败后 60 秒内不要再试；force（手动全量）也遵守，避免用户连点时反复撞失败
function canTry() {
  return !fallbackAt || Date.now() - fallbackAt >= FALLBACK_GAP_MS;
}

// 最近一次回退的 HTTP 状态（0 表示网络层失败/超时）
function lastFallbackStatus() {
  return fallbackStatus;
}

function noteFallback(e) {
  const status = Number((e && e.status) || 0);
  fallbackStatus = status;
  if (status === 401) {
    fallbackReason = '登录状态已失效：请在博道咪里重新登录，登录后云同步会自动恢复';
  } else if (status === 404 || status === 501) {
    fallbackReason = '云端账号服务尚未提供新同步接口（' + status + '），继续走旧路径';
  } else {
    fallbackReason = String((e && e.message) || e);
  }
  fallbackAt = Date.now();
  effectiveMode = 'legacy';
}

async function runPull(o, h) {
  const head = await api.syncState();
  const gen = String(head.generation || '');
  if (!gen) throw new Error('云端没有返回同步世代');
  headSeq = Math.max(0, Number(head.headSeq || 0) || 0);

  const changed = [];
  const removed = [];
  let scanned = 0;
  let cloudDocs = 0;
  let snapshot = false;

  // 应用一页：业务条目先落盘，再记指纹索引。applyCloudItems 是旧路径同一份实现，不另写规则。
  const absorb = (items, countDocs) => {
    if (!items || !items.length) return;
    const applied = h.apply(items, h.loadState());
    (applied.changed || []).forEach((k) => pushUnique(changed, k));
    (applied.removed || []).forEach((k) => pushUnique(removed, k));
    if (countDocs) cloudDocs += items.filter((it) => !it.deletedAt).length;
    scanned += items.length;
    if (typeof h.saveState === 'function') h.saveState();
  };

  const v2 = load();
  const sameGen = v2.generation === gen;
  // 云端世代回退：headSeq 比本地水位还小，说明服务端被重置过，必须重新快照才能对齐
  const rewound = sameGen && v2.snapshotComplete && headSeq < v2.lastSeq;
  // force 只表示「用户点了同步 / 页面需要补数据」，不等于要重下整表：
  // 世代没变且快照已完整时，增量本身就能补齐增删改，再拉一遍快照就是纯重复传输。
  const forceFull = Boolean(o.force) && !guard();
  const needSnapshot = forceFull || !v2.snapshotComplete || !sameGen || rewound;
  let after = sameGen && !rewound ? v2.lastSeq : 0;

  if (needSnapshot) {
    let cursor = '';
    let done = false;
    for (let i = 0; i < MAX_PAGES; i += 1) {
      const page = await api.syncSnapshot({ generation: gen, cursor, limit: PAGE_LIMIT });
      if (page.generation && page.generation !== gen) throw new Error('快照期间同步世代发生变化');
      if (!Array.isArray(page.items)) throw new Error('快照返回格式不正确');
      absorb(page.items, true);
      if (page.done) {
        done = true;
        break;
      }
      if (!page.cursor || page.cursor === cursor) throw new Error('快照游标没有前进，已停止重试');
      cursor = page.cursor;
    }
    if (!done) throw new Error('快照分页超过上限仍未完成');
    snapshot = true;
    // 快照的边界就是开始时看到的 headSeq：之后新增的条目由下面的增量补齐
    after = headSeq;
    save({ generation: gen, lastSeq: after, snapshotComplete: true, cursor: '' });
  }

  let caughtUp = false;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const page = await api.syncChanges({ generation: gen, after, limit: PAGE_LIMIT });
    if (page.generation && page.generation !== gen) throw new Error('增量期间同步世代发生变化');
    if (!Array.isArray(page.items)) throw new Error('增量返回格式不正确');
    absorb(page.items, false);
    const pageHead = Math.max(0, Number(page.headSeq || 0) || 0);
    if (pageHead > headSeq) headSeq = pageHead;
    let next = Math.max(0, Number(page.nextSeq || 0) || 0);
    if (next < after) next = after;
    const moved = next > after;
    after = next;
    // 先应用后水位：这一页已经落盘，才允许把 lastSeq 推上去
    save({ generation: gen, lastSeq: after, snapshotComplete: true, cursor: '' });
    if (!page.hasMore && !moved) {
      caughtUp = true;
      break;
    }
    if (!page.hasMore && after >= headSeq) {
      caughtUp = true;
      break;
    }
  }
  if (!caughtUp) throw new Error('增量分页超过上限仍未追上云端');

  return { changed, removed, scanned, cloudDocs, snapshot, generation: gen, lastSeq: after, headSeq };
}

// 对外的唯一入口：成功才把 effectiveMode 切成 v2；失败记一次回退并把原因抛给调用方
async function pull(opts, hooks) {
  const h = hooks || {};
  if (typeof h.apply !== 'function' || typeof h.loadState !== 'function') {
    throw new Error('syncV2 缺少业务应用钩子');
  }
  let out;
  try {
    out = await runPull(opts || {}, h);
  } catch (e) {
    noteFallback(e);
    throw e;
  }
  effectiveMode = 'v2';
  fallbackReason = '';
  fallbackAt = 0;
  fallbackStatus = 0;
  lastOkAt = Date.now();
  return out;
}

/* ------------------------------ 实时探测（§7.5） ------------------------------ */

function resetWatch() {
  watchGeneration = '';
  watchSeq = 0;
}

// 只取元信息判断「哪些条目变了」：baseline=true 表示这一轮只对齐基线，不产生事件
async function watch() {
  const head = await api.syncState();
  const gen = String(head.generation || '');
  if (!gen) throw new Error('云端没有返回同步世代');
  const hs = Math.max(0, Number(head.headSeq || 0) || 0);
  if (!watchGeneration || watchGeneration !== gen) {
    watchGeneration = gen;
    watchSeq = hs;
    return { baseline: true, items: [], generation: gen, headSeq: hs };
  }
  if (hs <= watchSeq) return { baseline: false, items: [], generation: gen, headSeq: hs };

  const items = [];
  let after = watchSeq;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const page = await api.syncChanges({ generation: gen, after, limit: PAGE_LIMIT, metaOnly: true });
    if (page.generation && page.generation !== gen) {
      resetWatch();
      throw new Error('增量期间同步世代发生变化');
    }
    (page.items || []).forEach((it) => items.push(it));
    let next = Math.max(0, Number(page.nextSeq || 0) || 0);
    if (next < after) next = after;
    after = next;
    if (!page.hasMore) break;
  }
  watchSeq = Math.max(after, watchSeq);
  return { baseline: false, items, generation: gen, headSeq: hs };
}

/* ------------------------------ 影子比对（§8） ------------------------------ */

function hashOf(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex');
}

function normalizeBody(text) {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch (e) {
    return String(text);
  }
}

function sigOf(it) {
  const deleted = Boolean(it && it.deletedAt);
  return {
    deleted,
    h: deleted ? '' : hashOf(normalizeBody(String((it && it.body) || ''))),
    updatedAt: String((it && it.updatedAt) || ''),
  };
}

function diffItems(oldItems, v2Items, skip) {
  const keyOf = (it) => String((it && it.scope) || '') + '\n' + String((it && it.id) || '');
  const sides = new Map();
  const want = (list, side) => {
    (list || []).forEach((it) => {
      if (!it || !it.scope || !it.id) return;
      if (skip && skip(it.scope, it.id)) return;
      const k = keyOf(it);
      let rec = sides.get(k);
      if (!rec) {
        rec = { scope: it.scope, id: it.id };
        sides.set(k, rec);
      }
      rec[side] = sigOf(it);
    });
  };
  want(oldItems, 'legacy');
  want(v2Items, 'v2');
  const diffs = [];
  sides.forEach((rec) => {
    const a = rec.legacy;
    const b = rec.v2;
    if (!a || !b) {
      diffs.push({ scope: rec.scope, id: rec.id, reason: a ? 'v2 缺这条' : 'v2 多这条' });
      return;
    }
    if (a.deleted !== b.deleted) {
      diffs.push({ scope: rec.scope, id: rec.id, reason: a.deleted ? '旧接口说已删、新接口说未删' : '新接口说已删、旧接口说未删' });
      return;
    }
    if (a.h !== b.h) {
      diffs.push({ scope: rec.scope, id: rec.id, reason: '正文不一致' });
      return;
    }
    if (a.updatedAt !== b.updatedAt) {
      diffs.push({ scope: rec.scope, id: rec.id, reason: 'updatedAt 不一致', legacy: a.updatedAt, v2: b.updatedAt });
    }
  });
  return diffs;
}

// 只读比对：不写业务文件、不动 outbox、不推进任何水位（§8.1）。本机有 pending 的条目由调用方 skip 掉。
async function compare(opts) {
  const o = opts || {};
  const skip = typeof o.skip === 'function' ? o.skip : null;
  const oldRes = await api.list([], '');
  const head = await api.syncState();
  const gen = String(head.generation || '');
  if (!gen) throw new Error('云端没有返回同步世代');
  const all = [];
  let cursor = '';
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const page = await api.syncSnapshot({ generation: gen, cursor, limit: PAGE_LIMIT });
    if (page.generation && page.generation !== gen) throw new Error('比对期间同步世代发生变化');
    (page.items || []).forEach((it) => all.push(it));
    if (page.done) break;
    if (!page.cursor || page.cursor === cursor) throw new Error('快照游标没有前进，已停止比对');
    cursor = page.cursor;
  }
  const diffs = diffItems(oldRes.items, all, skip);
  shadowStat = {
    at: Date.now(),
    legacy: oldRes.items.length,
    v2: all.length,
    diffs: diffs.length,
    samples: diffs.slice(0, 5),
  };
  return shadowStat;
}

function status() {
  const v2 = load();
  return {
    syncConfiguredMode: mode(),
    syncEffectiveMode: effectiveMode,
    v2Generation: v2.generation,
    v2LastSeq: v2.lastSeq,
    v2SnapshotComplete: v2.snapshotComplete,
    v2HeadSeq: headSeq,
    v2CoordinatorLagMs: lastOkAt ? Math.max(0, Date.now() - lastOkAt) : 0,
    v2LastFallbackReason: fallbackReason,
    v2LastFallbackAt: fallbackAt,
    v2Shadow: shadowStat,
  };
}

module.exports = {
  STATE_FILE,
  mode,
  guard,
  canTry,
  lastFallbackStatus,
  load,
  save,
  pull,
  compare,
  watch,
  resetWatch,
  status,
};
