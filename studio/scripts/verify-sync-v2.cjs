#!/usr/bin/env node
// 云同步 v2 回归：一次性验证「注入产物 / 写侧协调者 / 客户端 v2 链路」三块。
//
//   A. 静态契约：部署版 momo-server.cjs 里写侧标记唯一、锚点唯一、关键函数齐全、无裸控制字符
//   B. 写侧纯逻辑：把注入后的写侧代码块抽出来，用假 syncRepo / 假 client 跑租约、扫描、去重、seq、head
//   C. 客户端端到端：mock-studio + 真实 lib/db 副本，mode=on 走快照→增量，mode=shadow 做影子比对
//
// 用法：node scripts/verify-sync-v2.cjs
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PROJECT = path.join(__dirname, '..');
const TARGET = path.resolve(PROJECT, '..', '桌面提醒', '本地部署', 'momo-server.cjs');
const ANCHOR = 'var studioRouter = (0, import_express3.Router)();';
const WRITER_BEGIN = '// ===== STUDIO_SYNC_V1_WRITER';

const results = [];
function check(name, ok, extra) {
  results.push({ name, ok: Boolean(ok) });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
}
function countOf(text, needle) {
  let n = 0;
  let at = text.indexOf(needle);
  while (at >= 0) {
    n += 1;
    at = text.indexOf(needle, at + needle.length);
  }
  return n;
}
const toNumber = (v) => {
  if (v && typeof v === 'object') return Number(v.value != null ? v.value : v) || 0;
  return Number(v) || 0;
};

/* ---------------------------------- A ---------------------------------- */
function partA() {
  const src = fs.readFileSync(TARGET, 'utf8');
  check('写侧标记唯一', countOf(src, 'STUDIO_SYNC_V1_WRITER') === 1, { n: countOf(src, 'STUDIO_SYNC_V1_WRITER') });
  check('读侧标记仍在', src.indexOf('STUDIO_SYNC_V1 云同步 v2 读侧') >= 0);
  check('路由锚点唯一', countOf(src, ANCHOR) === 1, { n: countOf(src, ANCHOR) });
  ['function syncWriterStart', 'function syncWriterSchedule', 'function syncWriterKick', 'function syncWriterLease',
    'function syncWriterProcessBatch', 'function syncWriterScan', 'function syncWriterEventId',
    'syncWriterStart();'].forEach((key) => {
    check('写侧函数存在：' + key, countOf(src, key) === 1, { n: countOf(src, key) });
  });
  const begin = src.indexOf(WRITER_BEGIN);
  const end = src.indexOf('\n' + ANCHOR, begin);
  const block = begin >= 0 && end > begin ? src.slice(begin, end) : '';
  check('写侧代码块可切片', block.length > 1000, { bytes: block.length });
  check('事件 id 分隔符保持源码转义写法', block.indexOf('join("\\u0001")') >= 0);
  check('写侧代码块不含裸控制字符', !/[\u0000\u0001]/.test(block));
  return block;
}

/* ---------------------------------- B ---------------------------------- */
function makeSdk() {
  class SingleColumnCondition {
    constructor(columnName, columnValue, comparator) {
      this.columnName = columnName;
      this.columnValue = columnValue;
      this.comparator = comparator;
    }
  }
  class Condition {
    constructor(rowExistence, columnCondition) {
      this.rowExistence = rowExistence;
      this.columnCondition = columnCondition || null;
    }
  }
  return {
    default: {
      SingleColumnCondition,
      Condition,
      ComparatorType: { EQUAL: 'EQUAL', NOT_EQUAL: 'NOT_EQUAL' },
      RowExistenceExpectation: { EXPECT_EXIST: 'EXPECT_EXIST', EXPECT_NOT_EXIST: 'EXPECT_NOT_EXIST' },
      Long: { fromNumber: (n) => ({ value: n }) },
    },
  };
}

function makeWriter(block, overrides) {
  const o = overrides || {};
  const sdk = makeSdk();
  const calls = { put: [], update: [] };
  const client = {
    putRow(opts, cb) {
      calls.put.push(opts);
      if (o.putError) cb(o.putError);
      else cb(null);
    },
    updateRow(opts, cb) {
      calls.update.push(opts);
      if (o.updateError) cb(o.updateError);
      else cb(null);
    },
  };
  const factory = new Function(
    'syncRepo', 'client', 'getRow', 'pk', 'attr', 'Condition', 'RowExistenceExpectation',
    'import_tablestore', 'import_node_crypto', 'syncWarn', 'syncToNumber', 'syncPkInt', 'syncAttrInt',
    'syncGetRangePage', 'syncDecodeCursor', 'syncEncodeCursor', 'SYNC_SOURCE_KEY', 'SYNC_TABLES', 'SYNC_SOURCE_TABLE',
    block + '\nreturn { syncWriterMode: syncWriterMode, syncWriterLease: syncWriterLease,' +
      ' syncWriterScan: syncWriterScan, syncWriterEventId: syncWriterEventId,' +
      ' syncWriterProcessBatch: syncWriterProcessBatch, syncWriterRound: syncWriterRound,' +
      ' syncWriterStatus: syncWriterStatus };'
  );
  const api = factory(
    o.repo || {},
    client,
    o.getRow || (async () => null),
    (name, value) => ({ [name]: value }),
    (name, value) => ({ [name]: value }),
    sdk.default.Condition,
    sdk.default.RowExistenceExpectation,
    sdk,
    crypto,
    () => {},
    toNumber,
    (name, value) => ({ [name]: value }),
    (name, value) => ({ [name]: value }),
    async () => {},
    (s) => (s ? String(s) : null),
    (v) => (v || null),
    'SRCKEY',
    { meta: 'meta', changes: 'changes', events: 'events' },
    'studio_items'
  );
  return { api, calls };
}

async function partB(block) {
  delete process.env.STUDIO_SYNC_V2;

  const w0 = makeWriter(block, {});
  check('开关默认 shadow', w0.api.syncWriterMode() === 'shadow');
  process.env.STUDIO_SYNC_V2 = 'shadow';
  check('开关识别 shadow', w0.api.syncWriterMode() === 'shadow');
  process.env.STUDIO_SYNC_V2 = ' ON ';
  check('开关大小写/空格容错', w0.api.syncWriterMode() === 'on');
  process.env.STUDIO_SYNC_V2 = 'garbage';
  check('非法开关回落 shadow', w0.api.syncWriterMode() === 'shadow');
  process.env.STUDIO_SYNC_V2 = 'off';
  check('开关识别 off', w0.api.syncWriterMode() === 'off');
  const wOff = makeWriter(block, { getRow: async () => null });
  const offLease = await wOff.api.syncWriterLease();
  check('off 模式不抢租约', offLease === false && wOff.calls.put.length === 0 && wOff.calls.update.length === 0);
  process.env.STUDIO_SYNC_V2 = 'shadow';

  // 租约 1：无行 → EXPECT_NOT_EXIST 抢占成功
  const w1 = makeWriter(block, { getRow: async () => null });
  const ok1 = await w1.api.syncWriterLease();
  check('租约-无行可抢占', ok1 === true && w1.calls.put.length === 1, { ok: ok1, put: w1.calls.put.length });
  check('租约-无行走 EXPECT_NOT_EXIST', Boolean(w1.calls.put[0]) && w1.calls.put[0].condition.rowExistence === 'EXPECT_NOT_EXIST');

  // 租约 2：别人持有且未过期 → 安静退出
  const w2 = makeWriter(block, { getRow: async () => ({ owner: 'w-other', expiresAt: Date.now() + 60000 }) });
  const ok2 = await w2.api.syncWriterLease();
  check('租约-他人持有不抢占', ok2 === false && w2.calls.put.length === 0 && w2.calls.update.length === 0);

  // 租约 3：别人持有但已过期 → CAS 抢过来，条件锁在原 owner 上
  const w3 = makeWriter(block, { getRow: async () => ({ owner: 'w-other', expiresAt: Date.now() - 1000 }) });
  const ok3 = await w3.api.syncWriterLease();
  check('租约-过期可接管', ok3 === true && w3.calls.update.length === 1);
  check('租约-接管条件锁原 owner', Boolean(w3.calls.update[0]) && Boolean(w3.calls.update[0].condition.columnCondition)
    && w3.calls.update[0].condition.columnCondition.columnValue === 'w-other');

  // 租约 4：CAS 失败（并发被抢）→ 不抛错
  const w4 = makeWriter(block, {
    getRow: async () => ({ owner: 'w-other', expiresAt: Date.now() - 1000 }),
    updateError: Object.assign(new Error('condition check fail'), { code: 'OTSConditionCheckFail' }),
  });
  const ok4 = await w4.api.syncWriterLease();
  check('租约-条件失败安静退出', ok4 === false);

  // 事件 id：确定性 + 敏感于正文/删除态
  const base = { scope: 's', id: 'i1', body: '{"a":1}', updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: '' };
  const idA = w0.api.syncWriterEventId(base);
  const idB = w0.api.syncWriterEventId(Object.assign({}, base));
  const idC = w0.api.syncWriterEventId(Object.assign({}, base, { body: '{"a":2}' }));
  const idD = w0.api.syncWriterEventId(Object.assign({}, base, { deletedAt: '2026-01-02T00:00:00.000Z' }));
  check('事件 id 确定性', idA === idB && idA.length === 40, { id: idA });
  check('事件 id 正文变化即变化', idA !== idC);
  check('事件 id 删除态即变化', idA !== idD);

  // 扫描：水位过滤 + 5 秒回看 + 水位推进
  const wm = new Date(1000000).toISOString();
  const pages = [
    {
      items: [
        { scope: 's', id: 'old', body: 'x', updatedAt: new Date(900000).toISOString(), deletedAt: '' },
        { scope: 's', id: 'edge', body: 'y', updatedAt: new Date(1000000).toISOString(), deletedAt: '' },
      ],
      nextCursor: 'c2',
    },
    {
      items: [
        { scope: 's', id: 'new', body: 'z', updatedAt: new Date(1200000).toISOString(), deletedAt: '' },
        { scope: 's', id: 'gone', body: '', updatedAt: new Date(1200000).toISOString(), deletedAt: new Date(1300000).toISOString() },
      ],
      nextCursor: '',
    },
  ];
  let pageIndex = 0;
  let scanOpts = null;
  const w5 = makeWriter(block, {
    repo: {
      listSourcePage: async (opts) => {
        scanOpts = opts;
        const p = pages[pageIndex];
        pageIndex += 1;
        return p || { items: [], nextCursor: '' };
      },
    },
  });
  const scan = await w5.api.syncWriterScan(wm);
  check('扫描-只取元数据不拉整表正文', Boolean(scanOpts) && scanOpts.metaOnly === true, scanOpts);
  check('扫描-越水位条目全部捞到', scan.records.map((r) => r.id).sort().join(',') === 'edge,gone,new', {
    ids: scan.records.map((r) => r.id),
  });
  check('扫描-水位推进到最大时间戳', Date.parse(scan.watermark) === 1300000, { watermark: scan.watermark });
  check('扫描-分页两页结束', scan.pages === 2, { pages: scan.pages });

  // 元数据页没有 body：只对真正变化的条目单取正文
  const fetched = [];
  const w5b = makeWriter(block, {
    repo: {
      listSourcePage: async () => ({
        items: [
          { scope: 's', id: 'need', updatedAt: new Date(1400000).toISOString(), deletedAt: '', size: 10 },
          { scope: 's', id: 'gone', updatedAt: new Date(1400000).toISOString(), deletedAt: new Date(1400000).toISOString(), size: 0 },
        ],
        nextCursor: '',
      }),
    },
    getRow: async (table, keys) => {
      fetched.push(keys.map((k) => Object.values(k)[0]).join(':'));
      return { body: '{"ok":1}' };
    },
  });
  const scan3 = await w5b.api.syncWriterScan(wm);
  check('扫描-变化条目按主键补正文', scan3.records.filter((r) => r.id === 'need')[0].body === '{"ok":1}', scan3.records);
  check('扫描-删除条目不取正文', fetched.length === 1 && fetched[0] === 's:need', fetched);

  // 扫描：游标不前进必须刹车（防 4MB 截断死循环）
  let stuck = 0;
  const w6 = makeWriter(block, {
    repo: {
      listSourcePage: async () => {
        stuck += 1;
        return { items: [{ scope: 's', id: 'same', body: 'b', updatedAt: new Date(2000000).toISOString(), deletedAt: '' }], nextCursor: 'same' };
      },
    },
  });
  const scan2 = await w6.api.syncWriterScan(new Date(1000000).toISOString());
  check('扫描-游标不前进即刹车', scan2.pages === 2 && stuck === 2, { pages: scan2.pages, calls: stuck });

  // 批处理：新事件 → allocateSeq → changes → events → advanceHead
  const log = [];
  const seenMap = new Map();
  const mkRepo = () => ({
    getProcessedSeq: async (g, e) => (seenMap.has(e) ? seenMap.get(e) : null),
    allocateSeq: async (g, n) => { log.push('alloc:' + n); return 10; },
    appendChange: async (row) => { log.push('change:' + row.seq); },
    markEventProcessed: async (g, e, seq) => { log.push('event:' + seq); seenMap.set(e, seq); },
    advanceHead: async (g, seq) => { log.push('head:' + seq); },
  });
  const w7 = makeWriter(block, { repo: mkRepo() });
  const recs = [
    { scope: 's', id: 'a', body: '1', updatedAt: 'u1', deletedAt: '' },
    { scope: 's', id: 'b', body: '2', updatedAt: 'u2', deletedAt: '' },
    { scope: 's', id: 'c', body: '3', updatedAt: 'u3', deletedAt: '' },
  ];
  const out1 = await w7.api.syncWriterProcessBatch('g1', recs);
  check('批处理-提交 3 条', out1.committed === 3 && out1.headSeq === 12, out1);
  check('批处理-顺序 alloc→change→event→head', log.join('|') === 'alloc:3|change:10|change:11|change:12|event:10|event:11|event:12|head:12', log);
  check('批处理-seq 连续', out1.headSeq === 12);

  // 批处理：整批已处理 → 只补推 head，不重复写
  log.length = 0;
  const out2 = await w7.api.syncWriterProcessBatch('g1', recs);
  check('批处理-重复批不重写', out2.committed === 0 && log.join('|') === 'head:12', { out: out2, log });

  // 批处理：半新半旧 → 只分配新条数的 seq
  log.length = 0;
  const out3 = await w7.api.syncWriterProcessBatch('g1', [recs[0], recs[1], Object.assign({}, recs[2], { body: '9' })]);
  check('批处理-混合批只提交新条', out3.committed === 1 && log[0] === 'alloc:1', { out: out3, log });

  // 整轮：租约 → 世代 → 扫描 → 提交 → 心跳 → ready
  const roundLog = [];
  let getRowCount = 0;
  const w8 = makeWriter(block, {
    getRow: async () => { getRowCount += 1; return getRowCount === 1 ? null : { watermark: '' }; },
    repo: {
      getCurrentGeneration: async () => 'g9',
      getGenerationMeta: async () => ({ status: 'building' }),
      listSourcePage: async () => ({
        items: [{ scope: 's', id: 'r1', body: 'b', updatedAt: new Date(Date.now() + 1000).toISOString(), deletedAt: '' }],
        nextCursor: '',
      }),
      getProcessedSeq: async () => null,
      allocateSeq: async () => 1,
      appendChange: async () => { roundLog.push('change'); },
      markEventProcessed: async () => { roundLog.push('event'); },
      advanceHead: async () => { roundLog.push('head'); },
      heartbeat: async () => { roundLog.push('heartbeat'); },
      setGenerationStatus: async (g, s) => { roundLog.push('status:' + s); },
    },
  });
  const round = await w8.api.syncWriterRound();
  check('整轮-提交 1 条', Boolean(round) && round.committed === 1, round);
  check('整轮-心跳与 ready 都执行', roundLog.indexOf('heartbeat') >= 0 && roundLog.indexOf('status:ready') >= 0, roundLog);
  check('整轮-水位刷到租约行', w8.calls.update.length === 1 && w8.calls.update[0].condition.rowExistence === 'EXPECT_EXIST');

  // 整轮：抢不到租约 → 直接跳过，不碰源表
  const w9 = makeWriter(block, {
    getRow: async () => ({ owner: 'w-other', expiresAt: Date.now() + 60000 }),
    repo: { listSourcePage: async () => { roundLog.push('scan-called'); return { items: [], nextCursor: '' }; } },
  });
  roundLog.length = 0;
  const round2 = await w9.api.syncWriterRound();
  check('整轮-无租约即跳过', Boolean(round2) && round2.skipped === 'lease' && roundLog.indexOf('scan-called') < 0, round2);

  // 空闲退避：有提交回落基础间隔；连续空跑逐轮翻倍，封顶 idleMaxMs
  const st8 = w8.api.syncWriterStatus();
  check('退避-有提交回落基础间隔', st8.delayMs === 30000 && st8.idleMaxMs === 60000, { delayMs: st8.delayMs, idleMaxMs: st8.idleMaxMs });
  const w10 = makeWriter(block, {
    getRow: async () => null,
    repo: {
      getCurrentGeneration: async () => 'g9',
      getGenerationMeta: async () => ({ status: 'ready' }),
      listSourcePage: async () => ({ items: [], nextCursor: '' }),
      heartbeat: async () => {},
      setGenerationStatus: async () => {},
    },
  });
  await w10.api.syncWriterRound();
  const d1 = w10.api.syncWriterStatus().delayMs;
  await w10.api.syncWriterRound();
  const d2 = w10.api.syncWriterStatus().delayMs;
  await w10.api.syncWriterRound();
  const d3 = w10.api.syncWriterStatus().delayMs;
  check('退避-空跑最多一分钟一轮', d1 === 60000 && d2 === 60000 && d3 === 60000, { d1, d2, d3 });
  await w10.api.syncWriterRound();
  check('退避-空跑封顶 idleMaxMs', w10.api.syncWriterStatus().delayMs === 60000, { d: w10.api.syncWriterStatus().delayMs });

  delete process.env.STUDIO_SYNC_V2;
}

/* ---------------------------------- C ---------------------------------- */
async function partC() {
  const PORT = Number(process.env.VERIFY_V2_PORT || 5251);
  const API = 'http://127.0.0.1:' + PORT + '/api/studio';
  const DIR_A = path.join(PROJECT, '.b5-test', 'V2-A');
  const DIR_B = path.join(PROJECT, '.b5-test', 'V2-B');
  const copyTree = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    fs.readdirSync(src, { withFileTypes: true }).forEach((ent) => {
      const from = path.join(src, ent.name);
      const to = path.join(dst, ent.name);
      if (ent.isDirectory()) copyTree(from, to);
      else if (ent.isFile()) fs.copyFileSync(from, to);
    });
  };
  const fresh = (dir) => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    // 某些 Windows 环境下 fs.cpSync 递归复制会被静默终止，这里逐文件复制更稳。
    copyTree(path.join(PROJECT, 'lib'), path.join(dir, 'lib'));
  };
  const getJson = (p) => new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: p, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  fresh(DIR_A);
  fresh(DIR_B);

  const server = spawn(process.execPath, [path.join(PROJECT, '.b5-test', 'mock-studio.cjs')], {
    cwd: PROJECT,
    env: Object.assign({}, process.env, { MOCK_PORT: String(PORT) }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => process.stderr.write(String(d)));
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('mock 启动超时')), 10000);
    server.stdout.on('data', (d) => {
      if (String(d).indexOf('listening') >= 0) { clearTimeout(t); resolve(); }
    });
  });
  try {
    await getJson('/__reset');

    process.env.STUDIO_API_BASE = API;
    process.env.STUDIO_TOKEN = 'tok-a';
    process.env.STUDIO_CLOUD_ENABLED = '';
    process.env.STUDIO_SYNC_V2 = 'on';

    const A = require(path.join(DIR_A, 'lib/db/docstore.js'));
    const B = require(path.join(DIR_B, 'lib/db/docstore.js'));
    const syncV2 = require(path.join(DIR_B, 'lib/db/syncV2.js'));

    delete process.env.STUDIO_SYNC_V2;
    check('客户端默认走增量同步', syncV2.status().syncConfiguredMode === 'on', syncV2.status().syncConfiguredMode);
    process.env.STUDIO_SYNC_V2 = 'on';

    const KEY = 'assets/index.json';
    const fileA = path.join(DIR_A, KEY.split('/').join(path.sep));
    const fileB = path.join(DIR_B, KEY.split('/').join(path.sep));

    await A.bootstrap();
    await B.bootstrap();

    // 1) A 写一条并等它推完 → 云端 headSeq=1
    A.write(fileA, { assets: [{ id: 'v1', title: '快照验证' }] });
    const t0 = Date.now();
    while (Date.now() - t0 < 5000 && A.status().pending) await sleep(20);
    check('push 完成（pending 归零）', !A.status().pending, { pending: A.status().pending });

    // 2) B 走 v2 快照
    const pull1 = await B.pull({ force: true });
    const viewB1 = B.read(fileB, {}) || {};
    const ids1 = (viewB1.assets || []).map((x) => String(x.id));
    check('v2 快照拉到条目', Boolean(pull1) && pull1.ok && ids1.indexOf('v1') >= 0, { ids: ids1, pull: pull1 });
    check('v2 世代已记录', syncV2.status().v2Generation === 'g-mock-1', syncV2.status().v2Generation);
    check('v2 快照标记完成', syncV2.status().v2SnapshotComplete === true);

    // 3) A 再写一条 → B 只走增量
    const seqBefore = syncV2.status().v2LastSeq;
    A.write(fileA, { assets: [{ id: 'v1', title: '快照验证' }, { id: 'v2', title: '增量验证' }] });
    const t1 = Date.now();
    while (Date.now() - t1 < 5000 && A.status().pending) await sleep(20);
    const pull2 = await B.pull({});
    const ids2 = ((B.read(fileB, {}) || {}).assets || []).map((x) => String(x.id));
    check('v2 增量拉到新条目', Boolean(pull2) && pull2.ok && ids2.indexOf('v2') >= 0, { ids: ids2 });
    check('v2 水位随增量前进', syncV2.status().v2LastSeq > seqBefore, {
      before: seqBefore, after: syncV2.status().v2LastSeq,
    });

    // 4) shadow 模式：旧路径照常，影子比对零差异
    process.env.STUDIO_SYNC_V2 = 'shadow';
    check('shadow 模式被识别', syncV2.status().syncConfiguredMode === 'shadow');
    const shadowPull = await B.pull({});
    check('shadow 拉取仍成功', Boolean(shadowPull && shadowPull.ok), shadowPull);
    const shadow = syncV2.status().v2Shadow;
    check('shadow 比对零差异', Boolean(shadow) && shadow.diffs === 0, shadow);

    // 5) 关掉新接口 → 应该静默回退旧路径（不抛错）
    await getJson('/__nosync?on=1');
    process.env.STUDIO_SYNC_V2 = 'on';
    const fallback = await B.pull({ force: true });
    check('新接口缺失时静默回退', Boolean(fallback && fallback.ok), fallback);
    check('回退原因已记录', Boolean(syncV2.status().v2LastFallbackReason), syncV2.status().v2LastFallbackReason);
  } finally {
    server.kill();
  }
}

/* --------------------------------- 入口 --------------------------------- */
(async () => {
  const block = partA();
  await partB(block);
  await partC();
  const failed = results.filter((r) => !r.ok);
  console.log('\n==== ' + (failed.length ? 'FAILED ' + failed.length + '/' + results.length : 'ALL ' + results.length + ' PASSED') + ' ====');
  setTimeout(() => process.exit(failed.length ? 1 : 0), 100);
})().catch((e) => {
  console.error('RUN ERROR', (e && e.stack) || e);
  process.exit(1);
});
