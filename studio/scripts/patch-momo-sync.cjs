#!/usr/bin/env node
// 把「云同步 v2 读侧」注入博道咪账号服务包（momo-server.cjs）。
//
// 只上读侧：/api/studio/sync/state | /sync/changes | /sync/snapshot
// 不写任何业务数据、不改 studio_items、不动旧 /items /meta 轮询与 SSE。
// 写侧（协调者 pull / processBatch / 心跳）留到下一 PR，届时 /sync/state 才会返回
// available:true；在那之前客户端读到 available:false 会静默回退旧路径。
//
// 用法：
//   node scripts/patch-momo-sync.cjs            # 打补丁（先备份，node --check 通过才落盘）
//   node scripts/patch-momo-sync.cjs --dry-run  # 只报告命中情况，不写文件
//   node scripts/patch-momo-sync.cjs --revert   # 用最近的 .sync-bak 备份还原
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PROJECT = path.join(__dirname, '..');
const TARGET = path.resolve(PROJECT, '..', '桌面提醒', '本地部署', 'momo-server.cjs');
const DRY_RUN = process.argv.includes('--dry-run');
const REVERT = process.argv.includes('--revert');

const MARKER = 'STUDIO_SYNC_V1';

// 锚点必须唯一：studioRouter 在这里创建，紧接着注册下面三个只读路由。
// 注意此处 STUDIO_TABLE / ensureTable / isPrivateScope / studioRepo 都已在上方定义，
// 而 requireActor / fail 是函数声明（提升），可在注册时直接引用。
const ANCHOR = 'var studioRouter = (0, import_express3.Router)();';

const DATA_LAYER = `
// ===== STUDIO_SYNC_V1 云同步 v2 读侧（只读派生表；写侧协调者留待下一 PR） =====
// 派生表：meta / changes / events，由 scripts/init-sync-tables.cjs 创建。
// 权威数据仍在源表，派生表最坏可删重建，禁止反向写源表。
var SYNC_TABLE_PREFIX = process.env.SYNC_TABLE_PREFIX || TABLE_PREFIX;
var SYNC_TABLES = {
  meta: SYNC_TABLE_PREFIX + "studio_sync_meta_v1",
  changes: SYNC_TABLE_PREFIX + "studio_sync_changes_v1",
  events: SYNC_TABLE_PREFIX + "studio_sync_events_v1"
};
var SYNC_SOURCE_TABLE = process.env.SYNC_SOURCE_TABLE || STUDIO_TABLE;
var SYNC_SOURCE_KEY = import_node_crypto.createHash("sha256").update(SYNC_SOURCE_TABLE).digest("hex").slice(0, 16);
var SYNC_HEARTBEAT_STALE_MS = 60000;
var SYNC_SNAPSHOT_MAX_BYTES = 4 * 1024 * 1024;
var SYNC_SNAPSHOT_COLUMNS = ["body", "ownerId", "ownerName", "updatedAt", "deletedAt", "size"];
// 写侧平时只扫元数据；确认条目越过水位后才单独取正文，避免每轮把整表正文读回来。
var SYNC_SOURCE_META_COLUMNS = ["ownerId", "ownerName", "updatedAt", "deletedAt", "size"];
var SYNC_MAX_LIMIT = 500;
var SYNC_DEFAULT_LIMIT = 200;
var syncWarnKey = "";

function syncWarn(error) {
  const key = String((error && (error.code || error.message)) || error || "");
  if (key === syncWarnKey) return;
  syncWarnKey = key;
  console.warn("[sync-v2] 派生表暂不可用，读侧按未就绪处理：" + key);
}

function syncToNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value == null) return 0;
  if (typeof value.toNumber === "function") {
    const parsed = value.toNumber();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const fallback = Number(value);
  return Number.isFinite(fallback) ? fallback : 0;
}

// 整型主键 / 整型列必须走 Long（Int64LE），走 attr() 会被写成 DOUBLE 或字符串。
function syncPkInt(name, value) {
  return { [name]: import_tablestore.default.Long.fromNumber(Math.floor(syncToNumber(value))) };
}

function syncAttrInt(name, value) {
  return { [name]: import_tablestore.default.Long.fromNumber(Math.floor(syncToNumber(value))) };
}

function syncStreamKey(generation) {
  return SYNC_SOURCE_KEY + ":" + String(generation || "");
}

function syncMetaKeys(generation) {
  return [pk("sourceKey", SYNC_SOURCE_KEY), pk("rowKey", "generation:" + String(generation || ""))];
}

function syncCurrentKeys() {
  return [pk("sourceKey", SYNC_SOURCE_KEY), pk("rowKey", "current")];
}

// 单页扫描：宿主 getRange 会把所有分页吃光，这里需要自己保留 nextStartPrimaryKey。
async function syncGetRangePage(tableName, startPK, endPK, options) {
  const opts = options || {};
  const params = {
    tableName,
    direction: "FORWARD",
    inclusiveStartPrimaryKey: startPK,
    exclusiveEndPrimaryKey: endPK,
    maxVersions: 1
  };
  if (opts.limit) params.limit = opts.limit;
  if (opts.columnsToGet && opts.columnsToGet.length > 0) params.columnsToGet = opts.columnsToGet;
  const data = await new Promise((resolve2, reject) => {
    client.getRange(params, (err, result) => {
      if (err) reject(err);
      else resolve2(result);
    });
  });
  const rows = [];
  if (data && Array.isArray(data.rows)) {
    for (const row of data.rows) rows.push(parseRow(row));
  }
  let nextStartPrimaryKey = null;
  const rawNext = data && data.nextStartPrimaryKey;
  if (Array.isArray(rawNext) && rawNext.length > 0) {
    const normalized = [];
    let ended = false;
    for (const item of rawNext) {
      const name = item && typeof item === "object" ? item.name : void 0;
      const value = item && typeof item === "object" ? item.value : void 0;
      if (!name) {
        ended = true;
        break;
      }
      if (value === client.INF_MIN || value === client.INF_MAX) {
        ended = true;
        break;
      }
      if (value && typeof value === "object" && !Buffer.isBuffer(value) && !(value instanceof Date) && Object.keys(value).length === 0) {
        ended = true;
        break;
      }
      normalized.push({ [name]: value });
    }
    if (!ended && normalized.length > 0) nextStartPrimaryKey = normalized;
  }
  return { rows, nextStartPrimaryKey };
}

// 原子自增（计数器）+ 可选回传列。宿主 updateRow 只支持 PUT，没有 INCREMENT / returnContent。
async function syncUpdateRowIncrement(tableName, primaryKey, puts, increments, options) {
  const opts = options || {};
  const items = [];
  if (puts && puts.length > 0) items.push({ PUT: puts });
  if (increments && increments.length > 0) items.push({ INCREMENT: increments });
  const params = {
    tableName,
    condition: new Condition(RowExistenceExpectation.IGNORE, null),
    primaryKey,
    updateOfAttributeColumns: items
  };
  if (opts.returnColumns && opts.returnColumns.length > 0) {
    // returnType 2 = RT_AFTER_MODIFY，直接带回自增后的值，省一次 getRow
    params.returnContent = { returnType: 2, returnColumns: opts.returnColumns };
  }
  const data = await new Promise((resolve2, reject) => {
    client.updateRow(params, (err, result) => {
      if (err) reject(err);
      else resolve2(result);
    });
  });
  return parseRow((data && data.row) || {});
}

function syncEncodeCursor(cursor) {
  return Buffer.from(JSON.stringify(cursor), "utf8")
    .toString("base64")
    .replace(/\\+/g, "-")
    .replace(/\\//g, "_")
    .replace(/=+$/, "");
}

function syncDecodeCursor(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  try {
    const raw = Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== 1) return null;
    if (typeof parsed.g !== "string" || !parsed.g) return null;
    if (!Number.isFinite(parsed.h)) return null;
    if (!Array.isArray(parsed.next) || parsed.next.length === 0) return null;
    return parsed;
  } catch (error) {
    return null;
  }
}

function syncRowSize(row) {
  const value = Number(row && row.size);
  if (Number.isFinite(value) && value > 0) return value;
  return typeof (row && row.body) === "string" ? row.body.length : 0;
}

function syncRowKeys(row) {
  return [pk("scope", String((row && row.scope) || "")), pk("id", String((row && row.id) || ""))];
}

function syncIsHeartbeatFresh(value, nowMs) {
  if (!value) return false;
  const parsed = Date.parse(String(value));
  if (!Number.isFinite(parsed)) return false;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  return now - parsed <= SYNC_HEARTBEAT_STALE_MS;
}

function syncCanReadScope(actor, scope, owner) {
  if (!isPrivateScope(scope)) return true;
  if (String((actor && actor.role) || "") === "admin") return true;
  const ownerId = String(owner || "");
  return !ownerId || ownerId === String((actor && actor.id) || "");
}

var syncRepo = {
  async getCurrentGeneration() {
    const row = await getRow(SYNC_TABLES.meta, syncCurrentKeys(), ["generation"]);
    return String((row && row.generation) || "");
  },

  async setCurrentGeneration(generation) {
    await putRow(SYNC_TABLES.meta, syncCurrentKeys(), [
      attr("generation", String(generation || "")),
      attr("updatedAt", new Date().toISOString())
    ]);
  },

  async getGenerationMeta(generation) {
    const row = await getRow(SYNC_TABLES.meta, syncMetaKeys(generation), [
      "status",
      "headSeq",
      "nextSeq",
      "tunnelId",
      "heartbeatAt",
      "lastError",
      "createdAt"
    ]);
    if (!row) return null;
    return {
      generation: String(generation || ""),
      status: String(row.status || "building"),
      headSeq: syncToNumber(row.headSeq),
      nextSeq: syncToNumber(row.nextSeq),
      tunnelId: String(row.tunnelId || ""),
      heartbeatAt: String(row.heartbeatAt || ""),
      lastError: String(row.lastError || ""),
      createdAt: String(row.createdAt || "")
    };
  },

  async createGeneration(generation, tunnelId) {
    const now = new Date().toISOString();
    await putRow(SYNC_TABLES.meta, syncMetaKeys(generation), [
      attr("status", "building"),
      syncAttrInt("headSeq", 0),
      syncAttrInt("nextSeq", 0),
      attr("tunnelId", String(tunnelId || "")),
      attr("heartbeatAt", ""),
      attr("lastError", ""),
      attr("createdAt", now)
    ]);
  },

  async setGenerationStatus(generation, status, lastError) {
    await updateRow(SYNC_TABLES.meta, syncMetaKeys(generation), [
      attr("status", String(status || "")),
      attr("lastError", String(lastError || ""))
    ]);
  },

  async allocateSeq(generation, count) {
    const size = Math.floor(syncToNumber(count));
    if (size <= 0) return 0;
    const row = await syncUpdateRowIncrement(
      SYNC_TABLES.meta,
      syncMetaKeys(generation),
      [],
      [syncAttrInt("nextSeq", size)],
      { returnColumns: ["nextSeq"] }
    );
    const allocated = syncToNumber(row && row.nextSeq);
    if (allocated < size) throw new Error("seq 计数器异常：分配结果小于本批数量");
    return allocated - size + 1;
  },

  async advanceHead(generation, visibleSeq) {
    const meta = await syncRepo.getGenerationMeta(generation);
    if (!meta) throw new Error("代际不存在：" + String(generation || ""));
    const next = Math.floor(syncToNumber(visibleSeq));
    if (next <= meta.headSeq) return;
    await updateRow(SYNC_TABLES.meta, syncMetaKeys(generation), [syncAttrInt("headSeq", next)]);
  },

  async heartbeat(generation, patch) {
    const attributes = [attr("heartbeatAt", new Date().toISOString())];
    if (patch && patch.lastError !== void 0) attributes.push(attr("lastError", String(patch.lastError || "")));
    await updateRow(SYNC_TABLES.meta, syncMetaKeys(generation), attributes);
  },

  async appendChange(record) {
    await putRow(
      SYNC_TABLES.changes,
      [pk("streamKey", syncStreamKey(record.generation)), syncPkInt("seq", record.seq)],
      [
        attr("eventId", String(record.eventId || "")),
        attr("scope", String(record.scope || "")),
        attr("id", String(record.id || "")),
        attr("body", String(record.body || "")),
        attr("updatedAt", String(record.updatedAt || "")),
        attr("deletedAt", String(record.deletedAt || "")),
        attr("owner", String(record.owner || "")),
        attr("receivedAt", String(record.receivedAt || "")),
        attr("generation", String(record.generation || ""))
      ]
    );
  },

  async getProcessedSeq(generation, eventId) {
    const row = await getRow(
      SYNC_TABLES.events,
      [pk("streamKey", syncStreamKey(generation)), pk("eventId", String(eventId || ""))],
      ["seq"]
    );
    if (!row) return null;
    return syncToNumber(row.seq);
  },

  async markEventProcessed(generation, eventId, seq) {
    await putRow(
      SYNC_TABLES.events,
      [pk("streamKey", syncStreamKey(generation)), pk("eventId", String(eventId || ""))],
      [syncAttrInt("seq", seq), attr("processedAt", new Date().toISOString())]
    );
  },

  async listChanges(generation, options) {
    const opts = options || {};
    const since = Math.max(0, Math.floor(syncToNumber(opts.since)));
    const headSeq = Math.max(0, Math.floor(syncToNumber(opts.headSeq)));
    if (headSeq <= since) return { items: [], hasMore: false };
    const streamKey = syncStreamKey(generation);
    const limit = Math.max(1, Math.floor(syncToNumber(opts.limit)) || 1);
    const columns = opts.metaOnly
      ? ["eventId", "scope", "id", "updatedAt", "deletedAt", "owner", "receivedAt", "generation"]
      : ["eventId", "scope", "id", "body", "updatedAt", "deletedAt", "owner", "receivedAt", "generation"];
    const page = await syncGetRangePage(
      SYNC_TABLES.changes,
      [pk("streamKey", streamKey), syncPkInt("seq", since + 1)],
      [pk("streamKey", streamKey), syncPkInt("seq", headSeq + 1)],
      { limit: limit + 1, columnsToGet: columns }
    );
    const hasMore = page.rows.length > limit;
    const rows = hasMore ? page.rows.slice(0, limit) : page.rows;
    const items = rows.map((row) => ({
      seq: syncToNumber(row.seq),
      eventId: String(row.eventId || ""),
      scope: String(row.scope || ""),
      id: String(row.id || ""),
      body: opts.metaOnly ? "" : String(row.body || ""),
      updatedAt: String(row.updatedAt || ""),
      deletedAt: String(row.deletedAt || ""),
      owner: String(row.owner || ""),
      receivedAt: String(row.receivedAt || ""),
      generation: String(row.generation || generation || "")
    }));
    return { items, hasMore };
  },

  async listSourcePage(options) {
    const opts = options || {};
    await ensureTable();
    const startPK = opts.cursor && opts.cursor.next ? opts.cursor.next : [pk("scope", INF_MIN), pk("id", INF_MIN)];
    const endPK = [pk("scope", INF_MAX), pk("id", INF_MAX)];
    const limit = Math.max(1, Math.floor(syncToNumber(opts.limit)) || 1);
    const page = await syncGetRangePage(SYNC_SOURCE_TABLE, startPK, endPK, {
      limit,
      columnsToGet: opts.metaOnly ? SYNC_SOURCE_META_COLUMNS : SYNC_SNAPSHOT_COLUMNS
    });
    const items = [];
    let bytes = 0;
    let next = page.nextStartPrimaryKey;
    for (let index = 0; index < page.rows.length; index += 1) {
      const row = page.rows[index];
      const size = syncRowSize(row);
      if (bytes + size > SYNC_SNAPSHOT_MAX_BYTES && items.length > 0) {
        // 单页同时受 4MB 限制：这一行留到下一页，游标指向它本身（inclusive）
        next = syncRowKeys(row);
        break;
      }
      bytes += size;
      items.push(row);
    }
    const nextCursor = next
      ? syncEncodeCursor({ v: 1, g: String(opts.generation || ""), h: Math.floor(syncToNumber(opts.headSeq)), next })
      : "";
    return { items, nextCursor };
  }
};

function syncReadLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return SYNC_DEFAULT_LIMIT;
  return Math.min(SYNC_MAX_LIMIT, Math.floor(parsed));
}

function syncReadSeq(value) {
  if (value === void 0 || value === null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

// 只探固定的 meta 行，不扫业务表。派生表缺失时按未就绪处理，让客户端静默回退。
async function syncReadAvailability() {
  let generation = "";
  try {
    generation = await syncRepo.getCurrentGeneration();
  } catch (error) {
    syncWarn(error);
    return { available: false, generation: "", headSeq: 0, heartbeatAt: "", reason: "unavailable" };
  }
  if (!generation) {
    return { available: false, generation: "", headSeq: 0, heartbeatAt: "", reason: "unavailable" };
  }
  let meta = null;
  try {
    meta = await syncRepo.getGenerationMeta(generation);
  } catch (error) {
    syncWarn(error);
    return { available: false, generation, headSeq: 0, heartbeatAt: "", reason: "coordinator_offline" };
  }
  if (!meta || meta.status !== "ready") {
    return {
      available: false,
      generation,
      headSeq: meta ? meta.headSeq : 0,
      heartbeatAt: meta ? meta.heartbeatAt : "",
      reason: "coordinator_offline"
    };
  }
  if (!syncIsHeartbeatFresh(meta.heartbeatAt)) {
    return { available: false, generation, headSeq: meta.headSeq, heartbeatAt: meta.heartbeatAt, reason: "coordinator_offline" };
  }
  return { available: true, generation, headSeq: meta.headSeq, heartbeatAt: meta.heartbeatAt, reason: "" };
}
`;

const ROUTES = `
// ===== STUDIO_SYNC_V1 三个只读路由（挂在 /api/studio 下，不需要新增 app.use） =====
studioRouter.get("/sync/state", requireActor, async (req, res) => {
  const serverTime = new Date().toISOString();
  try {
    const state = await syncReadAvailability();
    if (!state.available) {
      // 关键：未就绪时不返回 generation，客户端据此静默回退旧同步路径
      res.json({ ok: true, available: false, reason: state.reason, serverTime });
      return;
    }
    res.json({
      ok: true,
      available: true,
      generation: state.generation,
      headSeq: state.headSeq,
      serverTime,
      coordinatorHeartbeat: state.heartbeatAt
    });
  } catch (error) {
    fail(res, error);
  }
});

studioRouter.get("/sync/changes", requireActor, async (req, res) => {
  const serverTime = new Date().toISOString();
  try {
    const actor = res.locals.actor || { id: "", role: "" };
    const since = syncReadSeq(req.query.since);
    const after = syncReadSeq(req.query.after);
    const from = since !== null ? since : after !== null ? after : 0;
    const limit = syncReadLimit(req.query.limit);
    const metaOnly = String(req.query.metaOnly || "") === "1";
    const clientGeneration = String(req.query.generation || "").trim();

    const state = await syncReadAvailability();
    if (clientGeneration && state.generation && clientGeneration !== state.generation) {
      res.json({ ok: true, resetRequired: true, generation: state.generation, serverTime });
      return;
    }
    if (!state.available) {
      res.json({
        ok: true,
        available: false,
        reason: state.reason,
        generation: state.generation,
        serverTime
      });
      return;
    }

    const page = await syncRepo.listChanges(state.generation, {
      since: from,
      headSeq: state.headSeq,
      limit,
      metaOnly
    });
    const raw = page.items;
    const items = raw
      .filter((item) => syncCanReadScope(actor, item.scope, item.owner))
      .map((item) => ({
        seq: item.seq,
        scope: item.scope,
        id: item.id,
        body: metaOnly ? "" : item.body,
        updatedAt: item.updatedAt,
        deletedAt: item.deletedAt,
        owner: item.owner
      }));
    const lastFetchedSeq = raw.length > 0 ? raw[raw.length - 1].seq : from;
    const nextSeq = page.hasMore ? lastFetchedSeq : state.headSeq;
    res.json({
      ok: true,
      available: true,
      generation: state.generation,
      headSeq: state.headSeq,
      since: from,
      nextSeq,
      hasMore: page.hasMore,
      items,
      serverTime
    });
  } catch (error) {
    fail(res, error);
  }
});

studioRouter.get("/sync/snapshot", requireActor, async (req, res) => {
  const serverTime = new Date().toISOString();
  try {
    const actor = res.locals.actor || { id: "", role: "" };
    const limit = syncReadLimit(req.query.limit);
    const rawCursor = String(req.query.cursor || "").trim();
    const cursor = rawCursor ? syncDecodeCursor(rawCursor) : null;
    if (rawCursor && !cursor) {
      res.status(400).json({ ok: false, error: "invalidData", serverTime });
      return;
    }

    const generation = cursor ? cursor.g : await syncRepo.getCurrentGeneration();
    if (!generation) {
      res.json({
        ok: true,
        available: false,
        reason: "unavailable",
        generation: "",
        headSeq: 0,
        items: [],
        nextCursor: "",
        cursor: "",
        done: true,
        serverTime
      });
      return;
    }

    let headSeq = 0;
    if (cursor) {
      headSeq = cursor.h;
    } else {
      const meta = await syncRepo.getGenerationMeta(generation);
      headSeq = meta ? meta.headSeq : 0;
    }

    const page = await syncRepo.listSourcePage({ generation, headSeq, cursor, limit });
    const items = page.items
      .filter((row) => syncCanReadScope(actor, String(row.scope || ""), String(row.ownerId || "")))
      .map((row) => ({
        scope: String(row.scope || ""),
        id: String(row.id || ""),
        body: String(row.body || ""),
        updatedAt: String(row.updatedAt || ""),
        deletedAt: String(row.deletedAt || ""),
        owner: String(row.ownerId || ""),
        ownerName: String(row.ownerName || ""),
        size: Number(row.size) || 0
      }));

    res.json({
      ok: true,
      available: true,
      generation,
      headSeq,
      items,
      nextCursor: page.nextCursor,
      cursor: page.nextCursor,
      done: !page.nextCursor,
      serverTime
    });
  } catch (error) {
    fail(res, error);
  }
});
`;

const patches = [
  {
    name: 'studio-sync-v1',
    from: ANCHOR,
    to: DATA_LAYER + '\n' + ANCHOR + '\n' + ROUTES
  }
];

function count(text, needle) {
  let total = 0;
  let at = -1;
  while ((at = text.indexOf(needle, at + 1)) >= 0) total += 1;
  return total;
}

function apply(source) {
  let text = source;
  const report = [];
  patches.forEach((patch) => {
    if (text.indexOf(MARKER) >= 0) {
      report.push(patch.name + '：已有注入标记 ' + MARKER + '，跳过');
      return;
    }
    const hits = count(text, patch.from);
    if (hits !== 1) {
      throw new Error(
        patch.name + '：锚点期望命中 1 处，实际 ' + hits + ' 处，账号服务包的结构可能变了，已停止'
      );
    }
    text = text.replace(patch.from, () => patch.to);
    report.push(patch.name + '：已注入 ' + (pendingLines(patch.to)) + ' 行');
  });
  return { text, report };
}

function pendingLines(block) {
  return block.split('\n').length;
}

function die(message) {
  console.error(message);
  process.exit(1);
}

if (!fs.existsSync(TARGET)) die('找不到账号服务包：' + TARGET);
const source = fs.readFileSync(TARGET, 'utf8');

if (REVERT) {
  const dir = path.dirname(TARGET);
  const backups = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('momo-server.cjs.sync-bak-'))
    .sort();
  if (backups.length === 0) die('没有找到 .sync-bak 备份，无法回退');
  const latest = path.join(dir, backups[backups.length - 1]);
  fs.copyFileSync(latest, TARGET);
  console.log('已回退：' + latest + ' -> ' + TARGET);
  process.exit(0);
}

const { text, report } = apply(source);
report.forEach((line) => console.log(line));

if (DRY_RUN) {
  console.log('dry-run：未写入文件');
  process.exit(0);
}

if (text === source) {
  console.log('文件未被修改');
  process.exit(0);
}

const tmp = path.join(path.dirname(TARGET), 'momo-server.patch-tmp-' + process.pid + '.cjs');
fs.writeFileSync(tmp, text, 'utf8');
const check = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
if (check.status !== 0) {
  fs.rmSync(tmp, { force: true });
  die('补丁后的账号服务包语法检查未通过：\n' + (check.stderr || check.stdout));
}

const stamp = new Date()
  .toISOString()
  .replace(/[-:T]/g, '')
  .slice(0, 14);
const backup = TARGET + '.sync-bak-' + stamp;
fs.copyFileSync(TARGET, backup);
fs.renameSync(tmp, TARGET);

console.log('备份：' + backup);
console.log('已写入：' + TARGET + '（' + Buffer.byteLength(text, 'utf8') + ' 字节）');
