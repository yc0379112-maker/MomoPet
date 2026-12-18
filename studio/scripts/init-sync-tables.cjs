#!/usr/bin/env node
// 云同步 v2 派生表建表脚本（默认只打印，不落库）。
// 用法（凭据由 scripts\init-sync-tables.ps1 解密本机凭证后注入环境变量）：
//   powershell -ExecutionPolicy Bypass -File scripts\init-sync-tables.ps1
//   powershell -ExecutionPolicy Bypass -File scripts\init-sync-tables.ps1 --apply
//   powershell -ExecutionPolicy Bypass -File scripts\init-sync-tables.ps1 --verify
//   powershell -ExecutionPolicy Bypass -File scripts\init-sync-tables.ps1 --apply --with-source
// 约束（方案 §4.2/§4.3/§4.4）：
//   meta    primaryKey = sourceKey(STRING) + rowKey(STRING)
//   changes primaryKey = streamKey(STRING) + seq(INTEGER)
//   events  primaryKey = streamKey(STRING) + eventId(STRING)
// 所有表都为存量型实例，reservedThroughput 必须全 0；Stream 一旦开启不可修改。
// 权威数据仍在 studio_items，派生表最坏可删重建，本脚本不会读写源表任何一行。

const crypto = require('crypto');
const TableStore = require('tablestore');
const cloud = require('../lib/db');

const PK = TableStore.PrimaryKeyType;

const TABLE_PREFIX = String(process.env.ALIYUN_TS_TABLE_PREFIX || 'cafe_');
const SYNC_PREFIX = String(process.env.SYNC_TABLE_PREFIX || TABLE_PREFIX);

const SYNC_TABLES = {
  meta: SYNC_PREFIX + 'studio_sync_meta_v1',
  changes: SYNC_PREFIX + 'studio_sync_changes_v1',
  events: SYNC_PREFIX + 'studio_sync_events_v1',
};

const SYNC_SOURCE_TABLE = process.env.SYNC_SOURCE_TABLE || TABLE_PREFIX + 'studio_items';

const SOURCE_KEY = crypto
  .createHash('sha256')
  .update(SYNC_SOURCE_TABLE)
  .digest('hex')
  .slice(0, 16);

const DEFS = [
  {
    tableName: SYNC_TABLES.meta,
    primaryKey: [
      { name: 'sourceKey', type: PK.STRING },
      { name: 'rowKey', type: PK.STRING },
    ],
    note: '代际状态/headSeq/nextSeq/心跳，单行固定读',
  },
  {
    tableName: SYNC_TABLES.changes,
    primaryKey: [
      { name: 'streamKey', type: PK.STRING },
      { name: 'seq', type: PK.INTEGER },
    ],
    note: '按 seq 递增的完整变化，允许空洞',
  },
  {
    tableName: SYNC_TABLES.events,
    primaryKey: [
      { name: 'streamKey', type: PK.STRING },
      { name: 'eventId', type: PK.STRING },
    ],
    note: '确定性 eventId 去重表',
  },
];

const SOURCE_DEF = {
  tableName: SYNC_SOURCE_TABLE,
  primaryKey: [
    { name: 'scope', type: PK.STRING },
    { name: 'id', type: PK.STRING },
  ],
  streamSpec: { enableStream: true, expirationTime: 168 },
  note: '隔离测试源表（与正式 studio_items 同结构，7 天 Stream）',
};

function line(text) {
  process.stdout.write(text + '\n');
}

function reason(error) {
  if (!error) return '未知错误';
  const code = error.code || error.name || '';
  const message = error.message || String(error);
  return code ? code + ' ' + message : message;
}

function listTables(client) {
  return new Promise((resolve, reject) => {
    client.listTable({}, (error, data) => {
      if (error) {
        reject(error);
        return;
      }
      resolve((data && data.tableNames) || []);
    });
  });
}

function exists(client, tableName) {
  return new Promise((resolve) => {
    client.describeTable({ tableName }, (error) => resolve(!error));
  });
}

function pkTypeName(value) {
  const keys = Object.keys(PK);
  for (let i = 0; i < keys.length; i += 1) {
    if (PK[keys[i]] === value) return keys[i];
  }
  return String(value);
}

function describe(client, tableName) {
  return new Promise((resolve, reject) => {
    client.describeTable({ tableName }, (error, data) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(data);
    });
  });
}

async function verifyTables(client, defs) {
  let bad = 0;
  for (let i = 0; i < defs.length; i += 1) {
    const def = defs[i];
    let data;
    try {
      data = await describe(client, def.tableName);
    } catch (e) {
      line('[FAIL] ' + def.tableName + ' 读取失败：' + reason(e));
      bad += 1;
      continue;
    }
    const meta = (data && data.tableMeta) || {};
    const pks = (meta.primaryKey || []).map((item) => item.name + ':' + pkTypeName(item.type));
    const opts = data.tableOptions || {};
    const tputWrap = data.reservedThroughputDetails || data.reservedThroughput || null;
    const tput = (tputWrap && tputWrap.capacityUnit) || null;
    const pksWant = def.primaryKey.map((item) => item.name + ':' + pkTypeName(item.type));
    const pkOk = pks.join(',') === pksWant.join(',');
    const ttlOk = String(opts.timeToLive) === '-1';
    const mvOk = String(opts.maxVersions) === '1';
    const tpOk = !tput || (String(tput.read) === '0' && String(tput.write) === '0');
    if (!pkOk || !ttlOk || !mvOk || !tpOk) bad += 1;
    line((pkOk && ttlOk && mvOk && tpOk ? '[OK]  ' : '[BAD] ') + def.tableName);
    line('      主键：' + pks.join(', ') + (pkOk ? '  （与预期一致）' : '  （预期 ' + pksWant.join(', ') + '）'));
    line(
      '      TTL=' + opts.timeToLive +
      ' maxVersions=' + opts.maxVersions +
      ' 预留CU r/w=' + (tput ? tput.read + '/' + tput.write : '（未返回，存量型实例正常）')
    );
    if (data.streamSpec) {
      line('      Stream: enableStream=' + data.streamSpec.enableStream + ' expirationTime=' + data.streamSpec.expirationTime + 'h');
    }
  }
  line('');
  if (bad) {
    line('[FAIL] ' + bad + ' 张表结构不符合预期');
    process.exit(1);
  }
  line('[OK] 三张派生表结构与方案 §4.2/§4.3/§4.4 完全一致');
}

async function inspectSource(client, tableName) {
  let data;
  try {
    data = await describe(client, tableName);
  } catch (e) {
    line('[FAIL] 源表 ' + tableName + ' 读取失败：' + reason(e));
    process.exit(1);
  }
  const meta = (data && data.tableMeta) || {};
  const opts = data.tableOptions || {};
  line('源表：' + tableName);
  line('  主键：' + (meta.primaryKey || []).map((i) => i.name + ':' + pkTypeName(i.type)).join(', '));
  line('  表属性：TTL=' + opts.timeToLive + ' maxVersions=' + opts.maxVersions);
  line('  Stream：' + (data.streamSpec
    ? 'enableStream=' + data.streamSpec.enableStream + ' expirationTime=' + data.streamSpec.expirationTime + 'h'
    : '未开启'));

  let infos = [];
  try {
    const res = await new Promise((resolve, reject) => {
      client.listSearchIndex({ tableName }, (error, out) => (error ? reject(error) : resolve(out)));
    });
    infos = (res && res.indexInfos) || [];
  } catch (e) {
    line('  SearchIndex：列出失败 ' + reason(e));
    infos = [];
  }
  if (!infos.length) {
    line('  SearchIndex：无');
  } else {
    line('  SearchIndex：' + infos.length + ' 个');
    for (let i = 0; i < infos.length; i += 1) {
      const name = infos[i].indexName || '';
      let detail = null;
      try {
        detail = await new Promise((resolve, reject) => {
          client.describeSearchIndex({ tableName, indexName: name }, (error, out) => (error ? reject(error) : resolve(out)));
        });
      } catch (e) {
        detail = null;
      }
      const schemas = (detail && detail.fieldSchemas) || [];
      line('    - ' + name + '  字段：' + (schemas.map((f) => f.fieldName + ':' + f.fieldType).join(', ') || '（读取失败）'));
    }
  }

  try {
    const res = await new Promise((resolve, reject) => {
      client.getRange(
        {
          tableName,
          direction: TableStore.Direction.FORWARD,
          inclusiveStartPrimaryKey: [
            { scope: TableStore.INF_MIN },
            { id: TableStore.INF_MIN },
          ],
          exclusiveEndPrimaryKey: [
            { scope: TableStore.INF_MAX },
            { id: TableStore.INF_MAX },
          ],
          maxVersions: 1,
          limit: 3,
        },
        (error, out) => (error ? reject(error) : resolve(out))
      );
    });
    const rows = (res && res.rows) || [];
    const cols = new Set();
    rows.forEach((row) => {
      (row.attributes || []).forEach((a) => cols.add(a.columnName));
    });
    line('  抽样 ' + rows.length + ' 行，出现过的属性列：' + (Array.from(cols).join(', ') || '（无）'));
  } catch (e) {
    line('  抽样失败：' + reason(e));
  }
}

function create(client, def) {
  return new Promise((resolve, reject) => {
    const params = {
      tableMeta: {
        tableName: def.tableName,
        primaryKey: def.primaryKey,
      },
      reservedThroughput: { capacityUnit: { read: 0, write: 0 } },
      tableOptions: { timeToLive: -1, maxVersions: 1 },
    };
    if (def.streamSpec) params.streamSpec = def.streamSpec;
    client.createTable(params, (error) => {
      if (!error) {
        resolve();
        return;
      }
      const code = String((error && (error.name || error.code)) || '') + ' ' + String((error && error.message) || '');
      if (/AlreadyExist/i.test(code)) {
        resolve();
        return;
      }
      reject(error);
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const withSource = argv.includes('--with-source');
  const defs = withSource ? DEFS.concat([SOURCE_DEF]) : DEFS.slice();

  const view = cloud.config.publicView();
  line('配置文件：' + cloud.config.CONFIG_FILE + '（本次凭据由环境变量注入，不回写该文件）');
  line('AccessKey ID：' + (view.accessKeyId || '（未填写）'));
  line('AccessKey Secret：' + (view.hasSecret ? '（已保存）' : '（未填写）'));
  line('Tablestore：' + (view.tsEndpoint || '（未填写）') + ' / 实例 ' + (view.tsInstance || '（未填写）'));
  line('源表：' + SYNC_SOURCE_TABLE + '    SOURCE_KEY = ' + SOURCE_KEY);
  line('模式：' + (apply ? 'APPLY（会建表）' : 'DRY-RUN（只打印，不写入）'));
  line('');

  if (view.mode === 'account') {
    line('当前处于账号模式（桌宠注入 STUDIO_API_BASE + 令牌），无法直接建表。');
    line('请在一个干净的终端里运行 scripts\\init-sync-tables.ps1，它会用本机凭证直连 Tablestore。');
    process.exit(1);
  }

  if (!view.accessKeyId || !view.hasSecret) {
    line('凭据不完整，缺少 AccessKey。');
    line('请先运行 scripts\\init-sync-tables.ps1，它会从本机凭证里取出 AccessKey 并注入环境变量。');
    process.exit(1);
  }

  const client = cloud.tablestore.client();

  let existing = [];
  try {
    existing = await listTables(client);
    line('[OK] 连接 Tablestore 成功，实例内现有 ' + existing.length + ' 张表');
  } catch (e) {
    line('[FAIL] 连接 Tablestore 失败：' + reason(e));
    line('  排查：AccessKey 是否已在阿里云被删除或轮换；实例名/接入地址是否正确；RAM 子账号是否授予 AliyunOTSFullAccess。');
    process.exit(1);
  }

  if (existing.indexOf(SYNC_SOURCE_TABLE) < 0) {
    line('[warn] 实例内没有源表 ' + SYNC_SOURCE_TABLE + '，v2 上线前请先确认源表存在');
  }
  line('');

  for (let i = 0; i < defs.length; i += 1) {
    const def = defs[i];
    const pkText = def.primaryKey.map((item) => item.name + ':' + item.type).join(', ');
    const state = existing.indexOf(def.tableName) >= 0 ? '[已存在]' : '[待创建]';
    line('  ' + state + ' ' + def.tableName + '  [' + pkText + ']  ' + def.note);
    if (def.streamSpec) {
      line('      streamSpec: enableStream=' + def.streamSpec.enableStream + ' expirationTime=' + def.streamSpec.expirationTime + 'h');
    }
  }
  line('');

  if (argv.includes('--inspect-source')) {
    line('源表探测：只读 describeTable / listSearchIndex / getRange(3 行)，不写任何数据。');
    line('');
    await inspectSource(client, SYNC_SOURCE_TABLE);
    return;
  }

  if (argv.includes('--verify')) {
    line('校验模式：只读 describeTable，不建表、不写任何数据。');
    line('');
    await verifyTables(client, defs);
    return;
  }

  if (!apply) {
    line('DRY-RUN 结束，未做任何写入。加 --apply 才会真正建表。');
    return;
  }

  for (let i = 0; i < defs.length; i += 1) {
    const def = defs[i];
    if (await exists(client, def.tableName)) {
      line('[skip] ' + def.tableName + ' 已存在');
      continue;
    }
    await create(client, def);
    line('[created] ' + def.tableName);
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }

  const after = await listTables(client);
  const missing = defs.map((def) => def.tableName).filter((name) => after.indexOf(name) < 0);
  line('');
  if (missing.length) {
    line('[FAIL] 建表后仍缺少：' + missing.join('、'));
    process.exit(1);
  }
  line('[OK] 三张派生表全部就绪：' + defs.map((def) => def.tableName).join('、'));
}

main().catch((error) => {
  line('[FAIL] 执行失败：' + reason(error));
  if (error && error.stack) line(String(error.stack));
  process.exit(1);
});
