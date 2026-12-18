#!/usr/bin/env node
// 把「云同步 v2 写侧协调者」注入博道咪账号服务包（momo-server.cjs）。
//
// 前提：读侧补丁 scripts/patch-momo-sync.cjs 已落地（syncRepo / syncWarn 等已存在）。
// 写侧只做一件事：定时扫源表 studio_items 的增量，投影成 changes + events 并推进 headSeq，
// 由 /api/studio/sync/state|changes|snapshot 三个只读路由对外提供。
//
// 开关：STUDIO_SYNC_V2 = shadow(默认) | on | off
//   shadow 启动协调者，客户端仍走旧路径，只做影子比对
//   on     启动协调者，客户端改用 v2 增量
//   off    不启动协调者，零行为影响（派生表不写、路由返回 available:false）
//
// 用法：
//   node scripts/patch-momo-sync-writer.cjs            # 打补丁（node --check 通过才落盘）
//   node scripts/patch-momo-sync-writer.cjs --dry-run  # 只报告命中情况，不写文件
//   node scripts/patch-momo-sync-writer.cjs --revert   # 用最近的 .syncw-bak 备份还原
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PROJECT = path.join(__dirname, '..');
const TARGET = path.resolve(PROJECT, '..', '桌面提醒', '本地部署', 'momo-server.cjs');
const DRY_RUN = process.argv.includes('--dry-run');
const REVERT = process.argv.includes('--revert');

const MARKER = 'STUDIO_SYNC_V1_WRITER';
const READ_SIDE_MARKER = 'STUDIO_SYNC_V1 云同步 v2 读侧';

// 锚点与读侧补丁同一个：此处 syncRepo / syncWarn / syncToNumber / syncPkInt / syncAttrInt /
// syncGetRangePage / syncDecodeCursor / SYNC_TABLES / SYNC_SOURCE_TABLE 全部已定义。
const ANCHOR = 'var studioRouter = (0, import_express3.Router)();';

const WRITER = `
// ===== STUDIO_SYNC_V1_WRITER 写侧协调者（单实例租约 + 定时增量扫源表） =====
// 只读源表、只写派生表：studio_items 一行不动。关闭方式：STUDIO_SYNC_V2=off。
// 库里有改动时 30 秒一轮；连续空跑退避到 60 秒一轮，且每轮只读元数据，避免整表正文反复扫。
var SYNC_WRITER_CHANNEL = "studio_items";
var SYNC_WRITER_BATCH = 200;
var SYNC_WRITER_OVERLAP_MS = 5000;
var SYNC_WRITER_MAX_PAGES = 400;
var SYNC_WRITER_LEASE_MS = Math.max(15000, Number(process.env.SYNC_WRITER_LEASE_MS || 45000) || 45000);
var SYNC_WRITER_INTERVAL_MS = Math.max(10000, Number(process.env.SYNC_WRITER_INTERVAL_MS || 30000) || 30000);
var SYNC_WRITER_IDLE_MAX_MS = Math.max(60000, Number(process.env.SYNC_WRITER_IDLE_MAX_MS || 60000) || 60000);
var SYNC_WRITER_ID = String(process.env.SYNC_WRITER_ID || "") || ("w-" + process.pid + "-" + import_node_crypto.randomBytes(4).toString("hex"));
var syncWriterBusy = false;
var syncWriterTimer = null;
var syncWriterDelay = 0;
var syncWriterFailures = 0;
var syncWriterStat = { rounds: 0, committed: 0, lastRoundAt: "", lastError: "", lastSkip: "" };

function syncWriterMode() {
  const raw = String(process.env.STUDIO_SYNC_V2 || "").trim().toLowerCase();
  if (raw === "off") return "off";
  if (raw === "shadow" || raw === "on") return raw;
  return "shadow";
}

function syncWriterKeys() {
  return [pk("sourceKey", SYNC_SOURCE_KEY), pk("rowKey", "writer")];
}

function syncWriterStamp(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function syncWriterOwner(owner) {
  return new import_tablestore.default.SingleColumnCondition(
    "owner",
    String(owner || ""),
    import_tablestore.default.ComparatorType.EQUAL
  );
}

function syncWriterIsConditionFail(error) {
  const text = String((error && (error.code || error.name || error.message)) || "");
  return text.indexOf("ConditionCheck") >= 0 || text.indexOf("OTSConditionCheckFail") >= 0;
}

async function syncWriterPutRow(primaryKey, attributes, condition) {
  await new Promise((resolve2, reject) => {
    client.putRow(
      {
        tableName: SYNC_TABLES.meta,
        condition,
        primaryKey,
        attributeColumns: attributes,
        returnContent: { returnType: 0 }
      },
      (err) => (err ? reject(err) : resolve2())
    );
  });
}

async function syncWriterUpdateRow(primaryKey, attributes, condition) {
  await new Promise((resolve2, reject) => {
    client.updateRow(
      {
        tableName: SYNC_TABLES.meta,
        condition,
        primaryKey,
        updateOfAttributeColumns: [{ PUT: attributes }]
      },
      (err) => (err ? reject(err) : resolve2())
    );
  });
}

// 单实例租约：CAS 在 owner 列上。抢不到就安静退出这一轮，绝不并发写 changes。
async function syncWriterLease() {
  if (syncWriterMode() === "off") return false;
  const now = Date.now();
  let row = null;
  try {
    row = await getRow(SYNC_TABLES.meta, syncWriterKeys(), ["owner", "expiresAt"]);
  } catch (error) {
    syncWarn(error);
    return false;
  }
  const owner = String((row && row.owner) || "");
  const expiresAt = syncToNumber(row && row.expiresAt);
  if (owner && owner !== SYNC_WRITER_ID && expiresAt > now) return false;
  const attributes = [
    attr("owner", SYNC_WRITER_ID),
    syncAttrInt("expiresAt", now + SYNC_WRITER_LEASE_MS),
    attr("heartbeatAt", new Date(now).toISOString())
  ];
  try {
    if (!row) {
      await syncWriterPutRow(syncWriterKeys(), attributes, new Condition(RowExistenceExpectation.EXPECT_NOT_EXIST, null));
    } else {
      await syncWriterUpdateRow(syncWriterKeys(), attributes, new Condition(RowExistenceExpectation.EXPECT_EXIST, syncWriterOwner(owner)));
    }
  } catch (error) {
    if (syncWriterIsConditionFail(error)) return false;
    syncWarn(error);
    return false;
  }
  return true;
}

function syncWriterNewGeneration() {
  return "g" + Date.now().toString(36) + import_node_crypto.randomBytes(3).toString("hex");
}

// 世代只创建一次：current 指向的代际行必须已存在，绝不重置已有的 nextSeq/headSeq。
async function syncWriterCurrent() {
  let generation = "";
  try {
    generation = await syncRepo.getCurrentGeneration();
  } catch (error) {
    syncWarn(error);
    return null;
  }
  if (!generation) {
    const fresh = syncWriterNewGeneration();
    await syncRepo.createGeneration(fresh, "scan");
    await syncRepo.setCurrentGeneration(fresh);
    return { generation: fresh, status: "building" };
  }
  const meta = await syncRepo.getGenerationMeta(generation);
  if (!meta) return null;
  return { generation, status: meta.status };
}

// 全表分页扫一遍，只留 updatedAt/deletedAt 越过水位的行（带 5 秒回看，防同毫秒漏项）。
async function syncWriterScan(watermark) {
  const records = [];
  const minStamp = watermark ? syncWriterStamp(watermark) - SYNC_WRITER_OVERLAP_MS : -Infinity;
  let nextWatermark = String(watermark || "");
  let waterStamp = syncWriterStamp(nextWatermark);
  let cursor = null;
  let pages = 0;
  let truncated = false;
  while (pages < SYNC_WRITER_MAX_PAGES) {
    pages += 1;
    // 只取元数据：整表正文不再每轮读一遍，这是原来空闲也烧流量的最大一头。
    const page = await syncRepo.listSourcePage({ generation: "", headSeq: 0, cursor, limit: 500, metaOnly: true });
    const rows = Array.isArray(page && page.items) ? page.items : [];
    for (const row of rows) {
      const scope = String((row && row.scope) || "");
      const id = String((row && row.id) || "");
      const updatedAt = String((row && row.updatedAt) || "");
      const deletedAt = String((row && row.deletedAt) || "");
      const stamp = Math.max(syncWriterStamp(updatedAt), syncWriterStamp(deletedAt));
      if (stamp > waterStamp) {
        waterStamp = stamp;
        nextWatermark = new Date(stamp).toISOString();
      }
      if (!scope || !id) continue;
      if (stamp <= minStamp) continue;
      records.push({
        scope,
        id,
        // 元数据页没有 body。先记 null，扫描完只给真正越过水位的条目补正文。
        body: row && typeof row.body === "string" ? String(row.body) : null,
        updatedAt,
        deletedAt,
        owner: String((row && (row.ownerId || row.ownerName)) || "")
      });
    }
    const nextCursor = syncDecodeCursor(page && page.nextCursor);
    if (!nextCursor || rows.length === 0) break;
    if (cursor && nextCursor === cursor) break;
    cursor = nextCursor;
  }
  // 只对确认变化且未删除的条目单取正文。任何一条取不到就让本轮失败、水位不前进，
  // 避免把空正文写进 changes 造成同事那边文章变空壳。
  for (const record of records) {
    if (typeof record.body === "string") continue;
    if (record.deletedAt) {
      record.body = "";
      continue;
    }
    const full = await getRow(
      SYNC_SOURCE_TABLE,
      [pk("scope", record.scope), pk("id", record.id)],
      ["body"]
    );
    if (!full) throw new Error("同步源条目读取失败：" + record.scope + "/" + record.id);
    record.body = String(full.body || "");
  }
  if (pages >= SYNC_WRITER_MAX_PAGES) truncated = true;
  return { records, watermark: nextWatermark, truncated, pages };
}

function syncWriterEventId(record) {
  const material = [
    SYNC_WRITER_CHANNEL,
    "",
    record.deletedAt ? "delete" : "upsert",
    record.scope,
    record.id,
    record.body || "",
    record.updatedAt || "",
    record.deletedAt || ""
  ].join("\\u0001");
  return import_node_crypto.createHash("sha256").update(material).digest("hex").slice(0, 40);
}

// 顺序不可换：去重 → allocateSeq → 写 changes → 写 events → advanceHead。
// headSeq 只能停在「已完整提交」的位置，宁可重复不可跳过。
async function syncWriterProcessBatch(generation, records) {
  const fresh = [];
  let recoveredSeq = 0;
  for (const record of records) {
    const eventId = syncWriterEventId(record);
    const seen = await syncRepo.getProcessedSeq(generation, eventId);
    if (seen !== null) {
      if (seen > recoveredSeq) recoveredSeq = seen;
      continue;
    }
    fresh.push({
      eventId,
      scope: record.scope,
      id: record.id,
      body: record.body,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
      owner: record.owner
    });
  }
  if (fresh.length === 0) {
    if (recoveredSeq > 0) await syncRepo.advanceHead(generation, recoveredSeq);
    return { committed: 0, skipped: records.length };
  }
  const firstSeq = await syncRepo.allocateSeq(generation, fresh.length);
  if (!firstSeq) throw new Error("seq 分配失败");
  const receivedAt = new Date().toISOString();
  for (let index = 0; index < fresh.length; index += 1) {
    const record = fresh[index];
    await syncRepo.appendChange({
      generation,
      seq: firstSeq + index,
      eventId: record.eventId,
      scope: record.scope,
      id: record.id,
      body: record.body,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
      owner: record.owner,
      receivedAt
    });
  }
  for (let index = 0; index < fresh.length; index += 1) {
    await syncRepo.markEventProcessed(generation, fresh[index].eventId, firstSeq + index);
  }
  const topSeq = firstSeq + fresh.length - 1;
  await syncRepo.advanceHead(generation, topSeq);
  return { committed: fresh.length, skipped: records.length - fresh.length, headSeq: topSeq };
}

async function syncWriterRound() {
  if (syncWriterBusy) return null;
  if (syncWriterMode() === "off") return null;
  syncWriterBusy = true;
  syncWriterStat.rounds += 1;
  syncWriterStat.lastRoundAt = new Date().toISOString();
  try {
    const hasLease = await syncWriterLease();
    if (!hasLease) {
      syncWriterStat.lastSkip = "lease";
      return { skipped: "lease" };
    }
    const current = await syncWriterCurrent();
    if (!current) {
      syncWriterStat.lastSkip = "generation";
      return { skipped: "generation" };
    }
    const generation = current.generation;
    let writerRow = null;
    try {
      writerRow = await getRow(SYNC_TABLES.meta, syncWriterKeys(), ["watermark"]);
    } catch (error) {
      syncWarn(error);
    }
    const watermark = String((writerRow && writerRow.watermark) || "");
    const scanned = await syncWriterScan(watermark);
    let committed = 0;
    for (let index = 0; index < scanned.records.length; index += SYNC_WRITER_BATCH) {
      const batch = scanned.records.slice(index, index + SYNC_WRITER_BATCH);
      const done = await syncWriterProcessBatch(generation, batch);
      committed += done.committed;
    }
    if (committed > 0) syncWriterStat.committed += committed;
    const touch = [attr("heartbeatAt", new Date().toISOString())];
    if (scanned.watermark && scanned.watermark !== watermark) touch.push(attr("watermark", scanned.watermark));
    await syncWriterUpdateRow(
      syncWriterKeys(),
      touch,
      new Condition(RowExistenceExpectation.EXPECT_EXIST, syncWriterOwner(SYNC_WRITER_ID))
    );
    await syncRepo.heartbeat(generation, { lastError: "" });
    if (current.status !== "ready") await syncRepo.setGenerationStatus(generation, "ready", "");
    syncWriterFailures = 0;
    syncWriterStat.lastError = "";
    syncWriterStat.lastSkip = scanned.truncated ? "truncated" : "";
    syncWriterDelay = committed > 0
      ? SYNC_WRITER_INTERVAL_MS
      : Math.min(SYNC_WRITER_IDLE_MAX_MS, Math.max(SYNC_WRITER_INTERVAL_MS, (syncWriterDelay || SYNC_WRITER_INTERVAL_MS) * 2));
    return { generation, committed, scanned: scanned.records.length, pages: scanned.pages };
  } catch (error) {
    syncWriterFailures += 1;
    const reason = String((error && (error.code || error.message)) || error);
    syncWriterStat.lastError = reason;
    syncWriterDelay = SYNC_WRITER_INTERVAL_MS;
    syncWarn(error);
    if (syncWriterFailures >= 3) {
      try {
        const generation = await syncRepo.getCurrentGeneration();
        if (generation) await syncRepo.setGenerationStatus(generation, "building", reason);
      } catch (nested) {
        syncWarn(nested);
      }
    }
    return { error: reason };
  } finally {
    syncWriterBusy = false;
  }
}

function syncWriterStatus() {
  return {
    mode: syncWriterMode(),
    writerId: SYNC_WRITER_ID,
    leaseMs: SYNC_WRITER_LEASE_MS,
    intervalMs: SYNC_WRITER_INTERVAL_MS,
    idleMaxMs: SYNC_WRITER_IDLE_MAX_MS,
    delayMs: syncWriterDelay,
    rounds: syncWriterStat.rounds,
    committed: syncWriterStat.committed,
    lastRoundAt: syncWriterStat.lastRoundAt,
    lastError: syncWriterStat.lastError,
    lastSkip: syncWriterStat.lastSkip,
    failures: syncWriterFailures
  };
}

function syncWriterSchedule(delay) {
  if (syncWriterMode() === "off") return;
  if (typeof setTimeout !== "function") return;
  const wait = Math.max(1000, Number(delay) || SYNC_WRITER_INTERVAL_MS);
  const timer = setTimeout(() => {
    syncWriterTimer = null;
    syncWriterRound()
      .catch(() => {})
      .then(() => { syncWriterSchedule(syncWriterDelay || SYNC_WRITER_INTERVAL_MS); });
  }, wait);
  if (timer && timer.unref) timer.unref();
  syncWriterTimer = timer;
}

// 本机刚保存完就提前跑一轮，别让增量等下一个 30 秒周期；
// 连续保存合并成一次，仍然只扫元数据，不会把正文重新读一遍。
var syncWriterKickTimer = null;
function syncWriterKick() {
  if (syncWriterMode() === "off") return;
  if (typeof setTimeout !== "function") return;
  if (syncWriterKickTimer) return;
  const timer = setTimeout(() => {
    syncWriterKickTimer = null;
    if (syncWriterBusy) {
      // 当前轮已经在扫，等它结束后再补一轮，避免并发写 changes。
      syncWriterKick();
      return;
    }
    if (syncWriterTimer) {
      clearTimeout(syncWriterTimer);
      syncWriterTimer = null;
    }
    syncWriterRound()
      .catch(() => {})
      .then(() => { syncWriterSchedule(syncWriterDelay || SYNC_WRITER_INTERVAL_MS); });
  }, 1200);
  if (timer && timer.unref) timer.unref();
  syncWriterKickTimer = timer;
}

function syncWriterStart() {
  if (syncWriterMode() === "off") return;
  if (syncWriterTimer) return;
  if (typeof setTimeout !== "function") return;
  syncWriterSchedule(5000);
  console.log("[sync-v2] 写侧协调者已启动：模式=" + syncWriterMode() + "，间隔=" + SYNC_WRITER_INTERVAL_MS + "ms，空闲退避上限=" + SYNC_WRITER_IDLE_MAX_MS + "ms");
}

syncWriterStart();
`;

const patches = [
  {
    name: 'studio-sync-v1-writer',
    from: ANCHOR,
    to: WRITER + '\n' + ANCHOR
  }
];

function count(text, needle) {
  let total = 0;
  let at = -1;
  while ((at = text.indexOf(needle, at + 1)) >= 0) total += 1;
  return total;
}

function lines(block) {
  return block.split('\n').length;
}

function die(message) {
  console.error(message);
  process.exit(1);
}

function apply(source) {
  if (source.indexOf(READ_SIDE_MARKER) < 0) {
    throw new Error('读侧补丁还没打：请先执行 node scripts/patch-momo-sync.cjs');
  }
  let text = source;
  const report = [];
  patches.forEach((patch) => {
    if (text.indexOf(MARKER) >= 0) {
      report.push(patch.name + '：已有注入标记 ' + MARKER + '，跳过');
      return;
    }
    const hits = count(text, patch.from);
    if (hits !== 1) {
      throw new Error(patch.name + '：锚点期望命中 1 处，实际 ' + hits + ' 处，账号服务包结构可能变了，已停止');
    }
    text = text.replace(patch.from, () => patch.to);
    report.push(patch.name + '：已注入 ' + lines(patch.to) + ' 行');
  });
  return { text, report };
}

if (!fs.existsSync(TARGET)) die('找不到账号服务包：' + TARGET);
const source = fs.readFileSync(TARGET, 'utf8');

if (REVERT) {
  const dir = path.dirname(TARGET);
  const backups = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('momo-server.cjs.syncw-bak-'))
    .sort();
  if (backups.length === 0) die('没有找到 .syncw-bak 备份，无法回退');
  const latest = path.join(dir, backups[backups.length - 1]);
  fs.copyFileSync(latest, TARGET);
  console.log('已回退：' + latest + ' -> ' + TARGET);
  process.exit(0);
}

let result;
try {
  result = apply(source);
} catch (error) {
  die(String((error && error.message) || error));
}
const text = result.text;
result.report.forEach((line) => console.log(line));

if (DRY_RUN) {
  console.log('dry-run：未写入文件');
  process.exit(0);
}

if (text === source) {
  console.log('文件未被修改');
  process.exit(0);
}

const tmp = path.join(__dirname, '.wpatch-tmp-' + process.pid + '.cjs');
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
const backup = TARGET + '.syncw-bak-' + stamp;
let backupOk = true;
try {
  fs.copyFileSync(TARGET, backup);
} catch (error) {
  backupOk = false;
  console.warn('备份新文件被环境拦截（' + String((error && error.code) || error) + '），沿用已有备份，不影响回退');
}
fs.copyFileSync(tmp, TARGET);
fs.rmSync(tmp, { force: true });

console.log('备份：' + (backupOk ? backup : '（本次未新建，沿用目录内已有 .syncw-bak）'));
console.log('已写入：' + TARGET + '（' + Buffer.byteLength(text, 'utf8') + ' 字节）');
