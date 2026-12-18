// Tablestore：结构化数据（各模块的 index.json / 文档 / 配置类 JSON）的权威存储。
// 一行一个 JSON 文档：主键 doc_id（相对路径），属性 body / mtime / by / size。

const TableStore = require('tablestore');
const os = require('os');

const cfg = require('./config');

const DOC_TABLE_SUFFIX = 'docs';

let cached = null;
let tableReady = false;

function tableName() {
  const c = cfg.raw();
  return String(c.ALIYUN_TS_TABLE_PREFIX || 'studio_') + DOC_TABLE_SUFFIX;
}

function client() {
  if (cached) return cached;
  const c = cfg.raw();
  const need = ['ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET', 'ALIYUN_TS_ENDPOINT', 'ALIYUN_TS_INSTANCE'];
  const miss = need.filter((k) => !c[k]);
  if (miss.length) throw new Error('Tablestore 配置不完整，缺少：' + miss.join(', '));
  cached = new TableStore.Client({
    accessKeyId: c.ALIYUN_ACCESS_KEY_ID,
    secretAccessKey: c.ALIYUN_ACCESS_KEY_SECRET,
    endpoint: c.ALIYUN_TS_ENDPOINT,
    instancename: c.ALIYUN_TS_INSTANCE,
    maxRetries: 6,
  });
  return cached;
}

function reset() {
  cached = null;
  tableReady = false;
}

function call(method, params) {
  return new Promise((resolve, reject) => {
    client()[method](params, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

function isMissingTable(err) {
  const code = String((err && (err.code || err.name)) || '');
  const msg = String((err && err.message) || '');
  return /OTSObjectNotExist|ObjectNotExist|TableNotFound/i.test(code + ' ' + msg);
}

function isConflict(err) {
  const code = String((err && (err.code || err.name)) || '');
  return /OTSDataConflict|OTSConditionCheckFail|ConditionCheckFail/i.test(code);
}

async function ensureTable() {
  if (tableReady) return true;
  const name = tableName();
  try {
    await call('describeTable', { tableName: name });
    tableReady = true;
    return true;
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
  try {
    await call('createTable', {
      tableMeta: {
        tableName: name,
        primaryKey: [{ name: 'doc_id', type: TableStore.PrimaryKeyType.STRING }],
      },
      reservedThroughput: { capacityUnit: { read: 0, write: 0 } },
      tableOptions: { maxVersions: 1, timeToLive: -1 },
    });
  } catch (e) {
    if (!isConflict(e) && !isMissingTable(e)) throw e;
  }
  tableReady = true;
  return true;
}

// 读取返回的反序列化形状是 {primaryKey:[{name,value}], attributes:[{columnName,columnValue,timestamp}]}，
// 写入时我们传的是 [{列名: 值}]。这里两种形状都兼容，避免再因为形状不对而「读回来是空」。
function pkValue(primaryKey, name) {
  if (!Array.isArray(primaryKey)) return undefined;
  for (let i = 0; i < primaryKey.length; i += 1) {
    const one = primaryKey[i];
    if (!one || typeof one !== 'object') continue;
    if (Object.prototype.hasOwnProperty.call(one, name)) {
      const v = one[name];
      return Array.isArray(v) ? (v.length ? v[v.length - 1] : undefined) : v;
    }
    if (one.name === name && Object.prototype.hasOwnProperty.call(one, 'value')) return one.value;
  }
  return undefined;
}

function attrValue(attrs, name) {
  if (!Array.isArray(attrs)) return undefined;
  for (let i = 0; i < attrs.length; i += 1) {
    const one = attrs[i];
    if (!one || typeof one !== 'object') continue;
    if (Object.prototype.hasOwnProperty.call(one, name)) {
      const v = one[name];
      return Array.isArray(v) ? (v.length ? v[v.length - 1] : undefined) : v;
    }
    if (one.columnName === name && Object.prototype.hasOwnProperty.call(one, 'columnValue')) {
      const v = one.columnValue;
      return Array.isArray(v) ? (v.length ? v[v.length - 1] : undefined) : v;
    }
  }
  return undefined;
}

function rowAttrs(row) {
  if (!row) return [];
  return row.attributes || row.attributeColumns || [];
}

function hostTag() {
  try {
    return String(os.hostname() || '').slice(0, 64);
  } catch (e) {
    return '';
  }
}

async function getRow(docId) {
  const data = await call('getRow', {
    tableName: tableName(),
    primaryKey: [{ doc_id: String(docId) }],
    columnsToGet: ['body', 'mtime', 'by', 'size'],
  });
  if (!data || !data.row) return null;
  const attrs = rowAttrs(data.row);
  const body = attrValue(attrs, 'body');
  if (body === undefined || body === null) return null;
  return {
    body: String(body),
    mtime: Number(attrValue(attrs, 'mtime')) || 0,
    by: String(attrValue(attrs, 'by') || ''),
    size: Number(attrValue(attrs, 'size')) || 0,
  };
}

// 这个版本的 SDK 在 encodePutRow/encodeDeleteRow 里把 properties.condtion 拼错了，
// 于是「params.condition 为空就自动兜底 IGNORE」的分支根本不生效，随后
// _makeCondition(properties.condition, params.condition) 直接读 undefined 抛 TypeError。
// 所以调用方必须始终传 condition，这里统一用真正的 Condition 实例构造。
function makeCondition(o) {
  const opt = o || {};
  if (opt.createOnly) {
    return new TableStore.Condition(TableStore.RowExistenceExpectation.EXPECT_NOT_EXIST, null);
  }
  if (opt.keepExisting) {
    return new TableStore.Condition(TableStore.RowExistenceExpectation.EXPECT_EXIST, null);
  }
  return new TableStore.Condition(TableStore.RowExistenceExpectation.IGNORE, null);
}

async function putRow(docId, body, opts) {
  const o = opts || {};
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const mtime = Number(o.mtime) || Date.now();
  const params = {
    tableName: tableName(),
    primaryKey: [{ doc_id: String(docId) }],
    attributeColumns: [
      { body: text },
      { mtime },
      { by: hostTag() },
      { size: Buffer.byteLength(text, 'utf8') },
    ],
    condition: makeCondition(o),
  };
  await call('putRow', params);
  return { mtime, size: params.attributeColumns[3].size };
}

async function removeRow(docId) {
  await call('deleteRow', {
    tableName: tableName(),
    primaryKey: [{ doc_id: String(docId) }],
    condition: makeCondition({}),
  });
}

// 只列出 doc_id + mtime，用于增量同步比对（不拉 body，省流量）
async function listMeta(prefix) {
  await ensureTable();
  const out = [];
  // 分页扫描的起止哨兵必须是 SDK 的 INF_MIN / INF_MAX（PrimaryKeyOption 只有 AUTO_INCREMENT，
  // 早前误用 PrimaryKeyOption.MIN/MAX 会得到 undefined，SDK 直接报 Unsupported primary key type:undefined）
  let start = prefix
    ? [{ doc_id: String(prefix) }]
    : [{ doc_id: TableStore.INF_MIN }];
  for (let guard = 0; guard < 200; guard += 1) {
    const data = await call('getRange', {
      tableName: tableName(),
      direction: TableStore.Direction.FORWARD,
      columnsToGet: ['mtime'],
      inclusiveStartPrimaryKey: start,
      exclusiveEndPrimaryKey: prefix
        ? [{ doc_id: String(prefix) + '\uffff' }]
        : [{ doc_id: TableStore.INF_MAX }],
      limit: 500,
    });
    (data && data.rows ? data.rows : []).forEach((row) => {
      const id = pkValue(row.primaryKey, 'doc_id');
      if (id === undefined) return;
      out.push({ docId: String(id), mtime: Number(attrValue(rowAttrs(row), 'mtime')) || 0 });
    });
    const next = data && (data.nextStartPrimaryKey || data.nextPrimaryKey);
    if (!next || !next.length) break;
    const nextId = pkValue(next, 'doc_id');
    if (nextId === undefined) break;
    start = [{ doc_id: String(nextId) }];
  }
  return out;
}

async function ping() {
  await ensureTable();
  await listMeta('');
  return { table: tableName() };
}

module.exports = {
  tableName,
  client,
  reset,
  ensureTable,
  getRow,
  putRow,
  removeRow,
  listMeta,
  ping,
  isMissingTable,
  isConflict,
};
