const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { buildDocx } = require('./lib/docx');
const { buildMessages, validate, EXAMPLES, RISK_PRESETS } = require('./lib/schema');
const { resolveCode, fetchIndexFacts, fetchNews, formatFacts, windDir, testWind } = require('./lib/wind');
const { ANGLES, lockedText, buildDirectionInput, buildDirectionPlanMessages } = require('./lib/directions');
const { check, checkFile, repairMessages } = require('./lib/evidence');
const config = require('./lib/config');
const TPL = require('./lib/templates');
const FB = require('./lib/firstbuy');
const CY = require('./lib/chiying');
const AT = require('./lib/assets');
const PSCV = require('./lib/pscanvas');
const CV = require('./lib/canvas');
const CM = require('./lib/community');
const DC = require('./lib/datacenter');
const PF = require('./lib/portfolio');
const RB = require('./lib/rebound');
const PS = require('./lib/push/store');
const PD_BASE = require('./lib/push/docs');
const PDNS = require('./lib/push/docs-instances');
const PMODULES = require('./lib/push/modules');
const PNS = require('./lib/push/ns');
/* 同一个 PD 名字，按请求的命名空间自动切到对应模块的文档库
   （推产品 / 留存 / 承接 / 主动服务），下面 30 多个 /api/push/doc* 路由无需逐个改。 */
const PD = new Proxy(PD_BASE, {
  get(t, k) {
    const s = PDNS.get(PNS.current());
    const v = s[k];
    return typeof v === 'function' ? v.bind(s) : v;
  },
});
/* 封面要能按 id 找到任意模块的长图：卡片地址里不一定带 ns 参数 */
function findDocAnywhere(id) {
  for (const ns of PNS.MODULES) {
    try {
      return { ns, item: PDNS.get(ns).get(String(id || '')) };
    } catch (e) { /* 不在这个模块，继续找 */ }
  }
  return null;
}
const PT = require('./lib/push/templates');
const PP = require('./lib/push/prompts');
const MDM = require('./lib/push/md-import');
const MDA = require('./lib/push/md-ai');
const PSLOTS = require('./lib/push/slots');
const CL = require('./lib/complib');
const PW = require('./lib/push/wind');
const PB = require('./lib/push/windbind');
const FNLIB = require('./lib/push/fnlib');
const PWDOCX = require('./lib/push/docxexport');
const { attachJielan, syncImages: syncJielanImages } = require('./lib/jielan');
const { ROOT, SRC } = require('./lib/root');
const MARKET = require('./lib/market');
const cloud = require('./lib/db');
const syncV2 = require('./lib/db/syncV2');
const security = require('./lib/server-security');

const app = express();
app.use(security.middleware);
attachJielan(app);
app.use(express.json({ limit: '30mb' }));
// 自动操作（视频学习 + 自动填写）后端：独立 Express Router 模块，不单独监听端口
app.use('/api/autoop', require('./lib/autoop').router);

// HTML 里的本地 JS/CSS 统一使用本次构建的版本号。升级后无需再手工维护 42 个 ?v= 数字。
const ASSET_VERSION = String(process.pkg
  ? Math.floor(fs.statSync(process.execPath).mtimeMs)
  : Date.now());
function publicFile(name) {
  const local = path.join(ROOT, 'public', name);
  return fs.existsSync(local) ? local : path.join(SRC, 'public', name);
}
/* ============ 新界面外壳注入 ============
   index.html 保持原样不动，只在送出前注入 street.css / street.js 与 data-street 标记：
   外壳（左侧边栏 + 顶栏）与皮肤由 street.js/street.css 接管，
   业务 DOM、数据接口与全部功能逻辑都还是平台自己的。 */
function buildShellHtml() {
  const file = publicFile('index.html');
  let html = fs.readFileSync(file, 'utf8').replace(
    /((?:src|href)=")(\/[^"?#]+\.(?:js|css))(?:\?[^"#]*)?(")/g,
    '$1$2?v=' + ASSET_VERSION + '$3'
  );
  // 先落地皮肤，避免首屏闪白
  const early = '<script>(function(){try{document.documentElement.dataset.streetSkin=localStorage.getItem("street.skin")||"day";}catch(e){document.documentElement.dataset.streetSkin="day";}})();</script>';
  html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-street="1">');
  html = html.replace('</head>',
    '<link rel="stylesheet" href="/street.css?v=' + ASSET_VERSION + '">' + early + '</head>');
  html = html.replace('</body>',
    '<script src="/street.js?v=' + ASSET_VERSION + '"></script></body>');
  return html;
}
function serveIndex(req, res) {
  try {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.send(buildShellHtml());
  } catch (e) {
    res.status(500).send('工作台页面读取失败：' + errText(e));
  }
}
app.get('/', serveIndex);
app.get('/index.html', serveIndex);
// 旧测试入口保留为别名，避免历史书签失效
app.get('/street', serveIndex);

// 只读博道咪当前皮肤（classic / warm），供街区皮肤联动；不改写任何桌宠文件
app.get('/api/street/momo-skin', (req, res) => {
  try {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const file = path.join(base, 'MomoPet', 'ui-skin.txt');
    let skin = '';
    try { skin = fs.readFileSync(file, 'utf8').trim(); } catch (e) { /* 未安装桌宠 */ }
    res.json({ ok: true, skin: skin === 'warm' ? 'warm' : (skin === 'classic' ? 'classic' : '') });
  } catch (e) {
    res.json({ ok: false, skin: '' });
  }
});

// 运营总览：金融实时热点 + 市场金融数据（热点/估值走 Wind MCP，实时指数只读博道咪盯盘快照）
app.get('/api/market/overview', (req, res) => {
  try {
    res.json(MARKET.overview());
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});
app.post('/api/market/refresh', async (req, res) => {
  try {
    await MARKET.refresh('manual');
    res.json(MARKET.overview());
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});
// 本周重点运营产品：读取 / 保存（保存后立即重算热点与建议）
app.get('/api/market/focus', (req, res) => {
  try {
    res.json({ ok: true, focus: MARKET.getFocus(), catalog: MARKET.getCatalog() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});
app.post('/api/market/focus', async (req, res) => {
  try {
    const codes = (req.body && req.body.codes) || [];
    res.json(await MARKET.setFocus(codes));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 可写数据目录优先（打包后是 exe 同级的 studio-data），只读代码资源回落到源码目录。
const STATIC_OPTIONS = {
  etag: true,
  lastModified: true,
  maxAge: 0,
  setHeaders(res, file) {
    if (/\.(?:js|css|html)$/i.test(file)) res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  },
};
app.use(express.static(path.join(ROOT, 'public'), STATIC_OPTIONS));
if (ROOT !== SRC) app.use(express.static(path.join(SRC, 'public'), STATIC_OPTIONS));

const GEN_DIR = path.join(ROOT, 'public', 'generated');
fs.mkdirSync(GEN_DIR, { recursive: true });
const RUNS_DIR = path.join(ROOT, 'runs');
fs.mkdirSync(RUNS_DIR, { recursive: true });

// 云存储：配置读写、连通性自检、状态查询、手动/轮询拉取
function errText(e) {
  return String((e && e.message) || e);
}

app.get('/api/cloud/config', (req, res) => {
  res.json(cloud.config.publicView());
});

app.post('/api/cloud/config', (req, res) => {
  try {
    const view = cloud.config.save(req.body || {});
    cloud.tablestore.reset();
    cloud.oss.reset();
    res.json({ ok: true, view });
  } catch (e) {
    res.status(400).json({ ok: false, error: errText(e) });
  }
});

app.post('/api/cloud/test', async (req, res) => {
  try {
    if (!cloud.config.isEnabled()) {
      res.status(400).json({ ok: false, error: '云同步未启用或配置不完整', missing: cloud.config.publicView().missing });
      return;
    }
    if (cloud.config.accountMode()) {
      // 以前这里只验会话，令牌没过期就回「连接正常」，表根本读没读得通完全不知道。
      // 现在必须真的去共享表读一次，读不出来就是没连上。
      const me = await cloud.studioApi.whoami(8000);
      let table = null;
      try {
        table = await cloud.docstore.probe();
      } catch (e) {
        table = { ok: false, rows: 0, ms: 0, error: errText(e) };
      }
      const store = cloud.docstore.status();
      const ok = table.ok !== false;
      res.status(ok ? 200 : 400).json({
        ok,
        mode: 'account',
        account: me,
        table,
        store: {
          pending: store.pending,
          stuck: store.stuckCount,
          lastPushAt: store.lastPushAt,
          lastError: store.lastError,
        },
        error: ok ? '' : ('共享表读取失败：' + (table.error || '未知原因')),
      });
      return;
    }
    const ts = await cloud.tablestore.ping();
    const os = await cloud.oss.ping();
    res.json({ ok: true, tablestore: ts, oss: os });
  } catch (e) {
    res.status(400).json({ ok: false, error: errText(e) });
  }
});

// 账号级 AI 配置：按登录账号隔离存云端，换版本 / 换端口 / 换机器都能自动带过来
app.get('/api/ai-config', async (req, res) => {
  try {
    const out = await cloud.profile.load();
    res.json(out);
  } catch (e) {
    res.status(400).json({ ok: false, cloud: false, config: null, error: errText(e) });
  }
});

app.post('/api/ai-config', async (req, res) => {
  const b = req.body || {};
  try {
    const out = await cloud.profile.save(b.values, b.savedAt);
    res.json(out);
  } catch (e) {
    res.status(400).json({ ok: false, cloud: false, config: null, error: errText(e) });
  }
});

// 发布版本：发布者上传一次安装包，清单存云端共享表，所有人读同一份。
// 只有发布者账号能上传（默认陈永辉，STUDIO_PUBLISHERS 可加人）。
app.get('/api/release/latest', async (req, res) => {
  try {
    const out = await cloud.release.load();
    const gate = await cloud.release.canPublish();
    res.json({ ok: true, cloud: out.cloud, release: out.release, canPublish: gate.allowed, who: gate.who });
  } catch (e) {
    res.status(400).json({ ok: false, cloud: false, release: null, canPublish: false, error: errText(e) });
  }
});

// 原始字节上传（安装包 100MB 级别，不能走 JSON 解析）
app.post(
  '/api/release/publish',
  express.raw({ type: () => true, limit: '400mb' }),
  async (req, res) => {
    const q = req.query || {};
    try {
      const out = await cloud.release.publish({
        version: q.version,
        notes: q.notes,
        fileName: q.fileName,
        buffer: Buffer.isBuffer(req.body) ? req.body : null,
      });
      if (!out.cloud) {
        res.status(400).json({ ok: false, release: out.release, error: out.error || '云端未连接，清单只写到了本机' });
        return;
      }
      res.json(out);
    } catch (e) {
      res.status(400).json({ ok: false, release: null, error: errText(e) });
    }
  }
);

app.get('/api/release/download', async (req, res) => {
  try {
    const out = await cloud.release.load();
    if (!out.release) {
      res.status(404).json({ ok: false, error: '云端还没有发布的版本' });
      return;
    }
    const buffer = await cloud.release.readPackage(out.release);
    const name = encodeURIComponent(out.release.fileName || '博道咪.exe');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + name);
    res.end(buffer);
  } catch (e) {
    res.status(400).json({ ok: false, error: errText(e) });
  }
});

app.get('/api/cloud/status', (req, res) => {
  const store = cloud.docstore.status();
  // 按路由的请求次数与响应字节（只读计数，进程重启清零）：用来判断费用花在探测还是快照上
  try {
    store.metering = cloud.studioApi && cloud.studioApi.stats ? cloud.studioApi.stats() : null;
  } catch (e) {
    store.metering = null;
  }
  res.json({ config: cloud.config.publicView(), store });
});

// 当前是谁在操作：账号模式下取登录昵称，直连模式退回本机用户名。
// 以前前端只能写死「本机用户」，每台机器都一样，等于没有归属信息。
app.get('/api/cloud/me', async (req, res) => {
  try {
    const who = await cloud.profile.me();
    if (who && (who.nickname || who.id)) {
      res.json({ ok: true, user: { id: who.id || '', nickname: who.nickname || who.id } });
      return;
    }
    let name = '';
    try { name = os.userInfo().username || ''; } catch (e) { name = ''; }
    res.json({ ok: true, user: name ? { id: '', nickname: name } : null });
  } catch (e) {
    res.json({ ok: false, user: null, error: errText(e) });
  }
});

// 署名兜底：前端没带、或只会带占位符「本机用户」时，换成当前账号昵称
const BY_PLACEHOLDER = ['', '本机用户', '同事', '匿名'];
async function resolveBy(by) {
  const name = String(by || '').trim();
  if (name && BY_PLACEHOLDER.indexOf(name) < 0) return name;
  try {
    const who = await cloud.profile.me();
    if (who && who.nickname) return who.nickname;
    if (who && who.id) return who.id;
  } catch (e) { /* 拿不到就留空，前端按无署名处理 */ }
  return '';
}

app.post('/api/cloud/pull', async (req, res) => {
  const full = String((req.query && req.query.full) || (req.body && req.body.full) || '') === '1';
  const force = String((req.query && req.query.force) || (req.body && req.body.force) || '') === '1';
  try {
    if (!cloud.docstore.enabled()) {
      res.json({ ok: false, reason: 'cloud-disabled', changed: [], removed: [], imgs: null });
      return;
    }
    const docs = await cloud.docstore.pull({ force });
    let imgs = null;
    // 图片同样走共享存储：账号模式下经本机账号服务中转，直连模式下用本机密钥
    if (full) {
      imgs = {
        assets: await AT.syncImages(),
        chiying: await CY.syncImages(),
        firstbuy: await FB.syncImages(),
        jielan: await syncJielanImages(),
        docThumbs: await PD.syncThumbs(),
        tplThumbs: await PT.syncThumbs(),
      };
    }
    res.json({
      ok: true,
      changed: docs.changed || [],
      removed: docs.removed || [],
      scanned: docs.scanned || 0,
      imgs,
      store: cloud.docstore.status(),
    });
  } catch (e) {
    cloud.docstore.noteError('拉取失败：' + errText(e), 'pull');
    res.status(400).json({ ok: false, error: errText(e) });
  }
});

// 实时同步（SSE）：服务端只探一个同步版本号，变了才推给页面，页面再按 ID 拉变化。
// 实测一次探测的响应约 39 字节（只读 meta 行），所以这里可以放心用 3 秒：
// 一天 28800 次 ≈ 1.1MB，比「扫整表元数据」的十几 GB 低四个数量级，换来更接近实时的刷新。
const WATCH_MS = Math.max(1000, Number(process.env.STUDIO_WATCH_MS || 3000) || 3000);
const WATCH_HEARTBEAT_MS = 20000;
// 老账号服务没有增量接口时，旧指纹探测不能也跟着 8 秒跑：降到 30 秒一次，功能保留、费用受控。
const LEGACY_META_MS = 30000;

const watchClients = new Set();
let watchTimer = null;
let watchMeta = null;
let watchBusy = false;
let legacyMetaAt = 0;

// 这几份索引一变，说明有图片增删，需要连图片一起拉
const IMG_INDEX_KEYS = ['assets/index.json', 'chiying/index.json', 'firstbuy/index.json'];

function isImgIndexKey(key) {
  const k = String(key || '');
  if (IMG_INDEX_KEYS.indexOf(k) >= 0) return true;
  // 见兰参考图库正文是 library.json（不是 index.json），这里按目录前缀判断
  return k.indexOf('data/jielan/') === 0 && /\.json$/i.test(k);
}

function sseWrite(res, chunk) {
  try {
    res.write(chunk);
    return true;
  } catch (e) {
    return false;
  }
}

function watchBroadcast(payload) {
  const chunk = 'event: change\ndata: ' + JSON.stringify(payload) + '\n\n';
  Array.from(watchClients).forEach((res) => {
    if (!sseWrite(res, chunk)) watchClients.delete(res);
  });
}

// 新探测分支：只读 headSeq + metaOnly 增量，还原成文件级变化（§7.5）。
// 返回 true 表示这一轮由新分支处理完毕；抛错时由调用方清基线并回退旧 cloudMeta()。
async function watchV2Once() {
  const out = await syncV2.watch();
  if (out.baseline) {
    watchMeta = null;
    return true;
  }
  const touched = new Map();
  (out.items || []).forEach((it) => {
    const fileKey = cloud.docstore.fileKeyOfScope(it.scope, it.id);
    if (!fileKey) return;
    const live = !it.deletedAt;
    touched.set(fileKey, Boolean(touched.get(fileKey)) || live);
  });
  const changed = [];
  const removed = [];
  touched.forEach((live, fileKey) => {
    if (live) changed.push(fileKey);
    else removed.push(fileKey);
  });
  if (!changed.length && !removed.length) return true;
  watchBroadcast({
    at: Date.now(),
    changed: changed.length,
    removed: removed.length,
    imgs: changed.concat(removed).some(isImgIndexKey),
  });
  return true;
}

async function watchOnce() {
  if (watchBusy || !watchClients.size) return;
  if (!cloud.docstore.enabled()) {
    watchMeta = null;
    syncV2.resetWatch();
    return;
  }
  watchBusy = true;
  try {
    if (syncV2.mode() === 'on' && syncV2.canTry()) {
      try {
        if (await watchV2Once()) return;
      } catch (e) {
        // 新探测失败：清掉新基线，本轮同一拍直接回退旧指纹探测，绝不发「全部删除」的假事件
        syncV2.resetWatch();
        watchMeta = null;
      }
    }
    // 新接口不可用才会走到这里。旧接口一次要读整表元数据，不能按 8 秒频率打；
    // 30 秒补一次足够保证兼容模式仍能同步，且不会把费用重新拉回去。
    if (legacyMetaAt && Date.now() - legacyMetaAt < LEGACY_META_MS) return;
    legacyMetaAt = Date.now();
    const metas = await cloud.docstore.cloudMeta();
    const next = new Map();
    metas.forEach((m) => next.set(m.docId, m.mtime));
    const prev = watchMeta;
    watchMeta = next;
    if (!prev) return;
    const changed = [];
    const removed = [];
    next.forEach((mt, id) => {
      if (!prev.has(id) || prev.get(id) !== mt) changed.push(id);
    });
    prev.forEach((mt, id) => {
      if (!next.has(id)) removed.push(id);
    });
    if (!changed.length && !removed.length) return;
    watchBroadcast({
      at: Date.now(),
      changed: changed.length,
      removed: removed.length,
      imgs: changed.some(isImgIndexKey) || removed.some(isImgIndexKey),
    });
  } catch (e) {
    // 探测失败就丢掉基线，下一轮重新对齐，避免一次抖动炸出一堆误报
    watchMeta = null;
  } finally {
    watchBusy = false;
  }
}

function startWatchLoop() {
  if (watchTimer) return;
  watchTimer = setInterval(watchOnce, WATCH_MS);
  watchOnce();
}

function stopWatchLoop() {
  if (!watchTimer) return;
  clearInterval(watchTimer);
  watchTimer = null;
  watchMeta = null;
  legacyMetaAt = 0;
}

app.get('/api/cloud/watch', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  sseWrite(res, 'retry: 3000\n\n');
  sseWrite(res, ': connected\n\n');
  watchClients.add(res);
  startWatchLoop();
  const hb = setInterval(() => {
    if (!sseWrite(res, ': ping\n\n')) {
      clearInterval(hb);
      watchClients.delete(res);
    }
  }, WATCH_HEARTBEAT_MS);
  const bye = () => {
    clearInterval(hb);
    watchClients.delete(res);
    if (!watchClients.size) stopWatchLoop();
  };
  req.on('close', bye);
  res.on('error', bye);
});

app.post('/api/cloud/bootstrap', async (req, res) => {
  try {
    if (!cloud.docstore.enabled()) {
      res.json({ ok: false, reason: 'cloud-disabled' });
      return;
    }
    // 这是使用者主动点的同步：不等失败后的冷却窗口，立刻再试
    cloud.docstore.retryNow();
    const out = await cloud.docstore.bootstrap();
    const imgs = {
      assets: await AT.syncImages(),
      chiying: await CY.syncImages(),
      firstbuy: await FB.syncImages(),
      jielan: await syncJielanImages(),
    };
    res.json({ ok: true, migrated: out, imgs, store: cloud.docstore.status() });
  } catch (e) {
    res.status(400).json({ ok: false, error: errText(e) });
  }
});


function normBase(u) {
  const s = String(u || '').trim().replace(/\/+$/, '');
  if (!s) throw new Error('缺少 Base URL');
  return s;
}

function candidates(base) {
  if (/\/v\d+$/.test(base)) return [base];
  return [base, base + '/v1'];
}

function authHeaders(key) {
  const k = String(key || '').trim();
  if (!k) throw new Error('缺少 API Key');
  return { Authorization: 'Bearer ' + k, 'Content-Type': 'application/json' };
}

async function requestAny(base, pathSuffix, init, timeoutMs) {
  let lastErr = null;
  const opts0 = init || {};
  const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : 0;
  for (const b of candidates(base)) {
    const url = b + pathSuffix;
    const signal = ms ? AbortSignal.timeout(ms) : opts0.signal;
    const opts = signal ? Object.assign({}, opts0, { signal }) : opts0;
    try {
      const r = await fetch(url, opts);
      const text = await r.text();
      if (!r.ok) {
        lastErr = new Error(url + ' -> HTTP ' + r.status + ' ' + text.slice(0, 300));
        continue;
      }
      return JSON.parse(text);
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
        lastErr = new Error('模型 ' + Math.round(ms / 1000) + 's 无响应（超时）：' + url);
      } else {
        lastErr = e;
      }
    }
  }
  throw lastErr || new Error('请求失败');
}

// 拉取模型列表
app.post('/api/models', async (req, res) => {
  const { baseUrl, apiKey } = req.body || {};
  try {
    const base = normBase(baseUrl);
    const data = await requestAny(base, '/models', { headers: authHeaders(apiKey) });
    const list = (data.data || data.models || [])
      .map((m) => (typeof m === 'string' ? m : m.id || m.name))
      .filter(Boolean);
    res.json({ ok: true, models: [...new Set(list)].sort() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 文案生成（支持多模型兜底）
async function callText(baseUrl, apiKey, models, messages, temperature, timeoutMs) {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  if (!list.length) throw new Error('请选择至少一个文本模型');
  const base = normBase(baseUrl);
  const errors = [];
  for (const model of list) {
    try {
      const data = await requestAny(base, '/chat/completions', {
        method: 'POST',
        headers: authHeaders(apiKey),
        body: JSON.stringify({
          model,
          messages,
          temperature: typeof temperature === 'number' ? temperature : 0.7,
          stream: false,
        }),
      }, timeoutMs || 150000);
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw new Error('模型返回为空');
      return { model, content };
    } catch (e) {
      errors.push(model + ': ' + String(e.message || e));
    }
  }
  throw new Error(errors.join('\n'));
}

function parseJsonLoose(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

// 模型偶尔会先写一句「JSON」或半句话就停，第一次解析失败时讨一次，别让整步白跑。
async function callJson(baseUrl, apiKey, models, messages, temperature) {
  const first = await callText(baseUrl, apiKey, models, messages, temperature);
  try {
    return { model: first.model, content: first.content, json: parseJsonLoose(first.content) };
  } catch (e) {
    const retry = messages.concat([
      { role: 'assistant', content: String(first.content || '').slice(0, 400) },
      { role: 'user', content: '上一条没有给出能解析的 JSON。现在重新输出一次：第一个字符必须是 {，最后一个字符必须是 }，中间只能是合法 JSON，不要代码块标记，不要任何前后说明。' },
    ]);
    const second = await callText(baseUrl, apiKey, models, retry, typeof temperature === 'number' ? temperature : 0.2);
    return { model: second.model, content: second.content, json: parseJsonLoose(second.content) };
  }
}

/* ---------- 产物落盘与只读校验 ---------- */

function safeId(s) {
  const v = String(s || '').trim().replace(/[^A-Za-z0-9_-]/g, '');
  if (!v) throw new Error('非法路径参数');
  return v;
}

function slugify(s) {
  const raw = String(s || '').trim().replace(/[\\/:*?"<>|\s]+/g, '-');
  const v = raw.replace(/[^0-9A-Za-z\u4e00-\u9fa5_-]/g, '').slice(0, 40);
  return v || 'item';
}

function runPath(batchId, slug) {
  return path.join(RUNS_DIR, safeId(batchId), safeId(slug) + '.json');
}

function saveArtifact(batchId, slug, doc, meta) {
  const dir = path.join(RUNS_DIR, safeId(batchId));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, safeId(slug) + '.json');
  fs.writeFileSync(file, JSON.stringify({ doc, meta: Object.assign({ savedAt: new Date().toISOString() }, meta || {}) }, null, 2));
  return file;
}

function readArtifact(batchId, slug) {
  const file = runPath(batchId, slug);
  if (!fs.existsSync(file)) throw new Error('产物不存在');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// 生成前读取模板（模板库是唯一来源，不硬编码）
function getBodyTemplate(body) {
  const id = String((body || {}).templateId || '').trim();
  if (!id) return null;
  const tpl = TPL.getTemplate(id, { withExamples: true });
  if (!tpl) throw new Error('模板不存在：' + id);
  return tpl;
}

async function collectFacts(body) {
  const target = String(body.target || '').trim();
  if (!target) throw new Error('请填写标的/指数');
  if (body.sourceMode === 'manual') {
    const mf = String(body.manualFacts || '').trim();
    if (!mf) throw new Error('手动模式下请先粘贴素材');
    return { facts: mf, code: '', name: target };
  }
  const code = resolveCode(target, body.windcode);
  const idx = await fetchIndexFacts(code, target);
  const news = await fetchNews(target + ' 近期 政策 资金 行情', 8);
  return { facts: formatFacts(idx, news), code: idx.code, name: idx.name };
}

// 生成 → 落盘 → 只读校验 → 未通过回炉，最多 2 次
async function generateValidated(opts) {
  const { baseUrl, apiKey, models, messages, riskType, facts, batchId, slug, temperature, template } = opts;
  const checkOpts = { riskType, facts, template };
  const first = await callText(baseUrl, apiKey, models, messages, temperature);
  let doc = parseJsonLoose(first.content);
  doc.title = doc.title || '留存配置底稿-' + (slug || '');
  let file = saveArtifact(batchId, slug, doc, { model: first.model, stage: 'draft' });
  let result = checkFile(file, checkOpts);
  let repairs = 0;
  while (!result.ok && repairs < 2) {
    repairs++;
    const rr = await callText(baseUrl, apiKey, [first.model, ...(models || [])], repairMessages(doc, result, riskType, facts, template), 0.3);
    doc = parseJsonLoose(rr.content);
    file = saveArtifact(batchId, slug, doc, { model: rr.model, stage: 'repair-' + repairs });
    result = checkFile(file, checkOpts);
  }
  return { doc, result, model: first.model, repairs, path: file };
}


app.post('/api/text', async (req, res) => {
  const { baseUrl, apiKey, models, messages, temperature } = req.body || {};
  try {
    const r = await callText(baseUrl, apiKey, models, messages, temperature);
    res.json({ ok: true, model: r.model, content: r.content });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 数据源配置：Wind 目录/指数映射/模式，全部可在界面改（令牌只回显是否已配置）
function publicSettings() {
  const s = config.load();
  return {
    ...s,
    ifindAccessToken: '',
    ifindRefreshToken: '',
    ifindAccessTokenSet: Boolean(s.ifindAccessToken),
    ifindRefreshTokenSet: Boolean(s.ifindRefreshToken),
    windMcpKey: '',
    windMcpKeySet: Boolean(s.windMcpKey),
  };
}

app.get('/api/settings', (req, res) => {
  res.json({ ok: true, settings: publicSettings(), windDir: windDir(), skillDir: PW.skillDir(), defaults: config.DEFAULT_MAP, defaultWindUrl: config.DEFAULT_WIND_MCP_URL });
});

app.post('/api/settings', (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (typeof b.windSkillDir === 'string') patch.windSkillDir = b.windSkillDir.trim();
  if (typeof b.sourceMode === 'string') patch.sourceMode = b.sourceMode === 'manual' ? 'manual' : 'wind';
  if (b.windcodeMap && typeof b.windcodeMap === 'object') patch.windcodeMap = b.windcodeMap;
  if (typeof b.windMcpUrl === 'string') patch.windMcpUrl = b.windMcpUrl.trim();
  if (typeof b.windMcpKey === 'string' && b.windMcpKey.trim()) patch.windMcpKey = b.windMcpKey.trim();
  if (b.clearWindMcpKey === true) patch.windMcpKey = '';
  if (b.windCaliber && typeof b.windCaliber === 'object') patch.windCaliber = b.windCaliber;
  if (b.windCacheTtl != null && b.windCacheTtl !== '') patch.windCacheTtl = Number(b.windCacheTtl) || 0;
  config.save(patch);
  res.json({ ok: true, settings: publicSettings(), windDir: windDir(), skillDir: PW.skillDir() });
});

app.post('/api/wind/test', async (req, res) => {
  try {
    const r = await testWind();
    res.json({ ok: true, dir: r.dir, row: r.row, summary: r.summary });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 数据中心：定投测算数据状态 / 数据源设置 / iFinD 一键刷新
app.get('/api/datacenter/status', (req, res) => {
  try {
    res.json({ ok: true, status: DC.status() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/datacenter/settings', (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (typeof b.dcProvider === 'string' && (b.dcProvider === 'ifind' || b.dcProvider === 'wind')) {
    patch.dcProvider = b.dcProvider;
  }
  if (typeof b.windMcpUrl === 'string') patch.windMcpUrl = b.windMcpUrl.trim();
  if (typeof b.windMcpKey === 'string' && b.windMcpKey.trim()) patch.windMcpKey = b.windMcpKey.trim();
  if (b.clearWindMcpKey === true) patch.windMcpKey = '';
  if (typeof b.ifindSkillDir === 'string') patch.ifindSkillDir = b.ifindSkillDir.trim();
  if (typeof b.ifindApiBaseUrl === 'string') patch.ifindApiBaseUrl = b.ifindApiBaseUrl.trim();
  if (typeof b.ifindAccessToken === 'string' && b.ifindAccessToken.trim()) patch.ifindAccessToken = b.ifindAccessToken.trim();
  if (typeof b.ifindRefreshToken === 'string' && b.ifindRefreshToken.trim()) patch.ifindRefreshToken = b.ifindRefreshToken.trim();
  if (typeof b.ifindIndexCode === 'string' && b.ifindIndexCode.trim()) patch.ifindIndexCode = b.ifindIndexCode.trim();
  if (typeof b.ifindCloseIndicator === 'string' && b.ifindCloseIndicator.trim()) patch.ifindCloseIndicator = b.ifindCloseIndicator.trim();
  if (typeof b.ifindSignalIndicators === 'string') {
    patch.ifindSignalIndicators = DC.parseSignalText(b.ifindSignalIndicators);
  } else if (b.ifindSignalIndicators && typeof b.ifindSignalIndicators === 'object') {
    patch.ifindSignalIndicators = DC.normalizeSignalIndicators(b.ifindSignalIndicators);
  }
  if (b.clearAccessToken === true) patch.ifindAccessToken = '';
  if (b.clearRefreshToken === true) patch.ifindRefreshToken = '';
  config.save(patch);
  res.json({ ok: true, status: DC.status() });
});

app.post('/api/datacenter/test', async (req, res) => {
  try {
    const r = await DC.test();
    res.json({ ok: true, test: r, status: DC.status() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), status: DC.status() });
  }
});

app.post('/api/datacenter/refresh', async (req, res) => {
  try {
    const r = await DC.refresh();
    res.json({ ok: true, ...r, status: DC.status(), message: r.message || `新增 ${r.added} 行、更新 ${r.updated} 行` });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), status: DC.status() });
  }
});

// 上传定投测算模型 Excel：解析「收盘价数据」+「外部信号」，按指数代码覆盖本地快照
app.post('/api/datacenter/import', async (req, res) => {
  const b = req.body || {};
  try {
    const raw = String(b.data || '');
    const base64 = raw.replace(/^data:[^,]+,/, '');
    if (!base64) throw new Error('没有收到文件内容');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length < 1000) throw new Error('文件内容为空或不是有效的 xlsx');
    if (buffer.readUInt16LE(0) !== 0x4b50) throw new Error('不是有效的 xlsx 文件（请上传 .xlsx 而不是 .xls）');
    const r = await DC.importWorkbook(buffer, b.fileName || '');
    res.json({ ok: true, ...r, status: DC.status() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), status: DC.status() });
  }
});

// 数据中心 · 组合测算：读取已导入的多标的收盘价数据
app.get('/api/portfolio/data', (req, res) => {
  try {
    const status = PF.status();
    if (!status.loaded) {
      res.json({ ok: true, status, data: null });
      return;
    }
    res.json({ ok: true, status, data: PF.readData() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 上传组合测算 Excel：第 1 列日期，其后每列一个标的收盘价
app.post('/api/portfolio/import', async (req, res) => {
  const b = req.body || {};
  try {
    const raw = String(b.data || '');
    const base64 = raw.replace(/^data:[^,]+,/, '');
    if (!base64) throw new Error('没有收到文件内容');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length < 1000) throw new Error('文件内容为空或不是有效的 xlsx');
    if (buffer.readUInt16LE(0) !== 0x4b50) throw new Error('不是有效的 xlsx 文件（请上传 .xlsx 而不是 .xls）');
    const r = await PF.importWorkbook(buffer, b.fileName || '');
    res.json({ ok: true, ...r, status: PF.status() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), status: PF.status() });
  }
});

// 数据中心 · 反弹测算：读取已导入的收盘价数据
app.get('/api/rebound/data', (req, res) => {
  try {
    const status = RB.status();
    if (!status.loaded) {
      res.json({ ok: true, status, data: null });
      return;
    }
    res.json({ ok: true, status, data: RB.readData() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 上传反弹测算 Excel：第 1 列日期，第 2 列收盘价（多余列也会保留但默认只分析第 1 列）
app.post('/api/rebound/import', async (req, res) => {
  const b = req.body || {};
  try {
    const raw = String(b.data || '');
    const base64 = raw.replace(/^data:[^,]+,/, '');
    if (!base64) throw new Error('没有收到文件内容');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length < 1000) throw new Error('文件内容为空或不是有效的 xlsx');
    if (buffer.readUInt16LE(0) !== 0x4b50) throw new Error('不是有效的 xlsx 文件（请上传 .xlsx 而不是 .xls）');
    const r = await RB.importWorkbook(buffer, b.fileName || '');
    res.json({ ok: true, ...r, status: RB.status() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), status: RB.status() });
  }
});

// 推产品：长图文档读写
// 旧接口保留兼容：不带 id 时操作「最近一篇」；新前端统一走 /api/push/doc(s)
function pushError(res, e) {
  const code = e.code === 'conflict' ? 409 : (e.code === 'locked' ? 423 : (e.code === 'not_found' ? 404 : 400));
  res.status(code).json({
    ok: false,
    error: String(e.message || e),
    code: e.code || '',
    lock: e.lock || null,
    revision: e.revision,
    current: e.current || null,
  });
}

/* ---------- 留存长图「自由搭建」：复用 /api/push/doc* 全部接口，落到独立文档库 ----------
   前端 iframe 把 /api/push/doc* 改写成 /api/hold/doc*，这里把前缀还原并打上 ns=hold 标记。
   注意用 app.use 不带挂载路径：挂载到 '/api/hold' 时 Express 会在 next() 里还原 req.url，
   改写会被抹掉。 */
app.use((req, res, next) => {
  const u = req.url || '/';
  /* 旧路径别名：/api/hold、/api/takeover、/api/service 统一还原成 /api/push */
  const alias = /^\/api\/(hold|takeover|service)(?=$|[/?])/.exec(u);
  if (alias) {
    req.url = '/api/push' + u.slice(('/api/' + alias[1]).length);
    PNS.als.run({ ns: alias[1] }, next);
    return;
  }
  /* 长图生产里切换模块：前端给 /api/push/* 带上 x-studio-ns 或 ?ns= */
  if (/^\/api\/push(?=$|[/?])/.test(u)) {
    let ns = String(req.headers['x-studio-ns'] || '').trim();
    if (!PNS.valid(ns)) {
      try { ns = new URLSearchParams(u.split('?')[1] || '').get('ns') || ''; } catch (e) { /* 忽略 */ }
    }
    if (PNS.valid(ns) && ns !== 'push') {
      PNS.als.run({ ns }, next);
      return;
    }
  }
  next();
});

app.get('/api/push/data', (req, res) => {
  try {
    const id = String((req.query || {}).id || '');
    const list = PD.list();
    if (!list.length) {
      const old = PS.readDoc();
      res.json({ ok: true, status: PS.status(), data: old });
      return;
    }
    const item = ID(id) || PD.get(list[0].id);
    res.json({ ok: true, status: PS.status(), data: item.doc, summary: PD.summary(item, true) });
  } catch (e) {
    pushError(res, e);
  }
  function ID(v) { return v ? PD.get(v) : null; }
});

app.post('/api/push/data', (req, res) => {
  try {
    const doc = (req.body || {}).doc;
    const list = PD.list();
    if (!list.length) {
      const saved = PS.saveDoc(doc);
      res.json({ ok: true, status: PS.status(), data: saved });
      return;
    }
    const item = PD.saveWind(list[0].id, doc, '', 'legacy');
    res.json({ ok: true, status: PS.status(), data: item.doc, revision: item.revision });
  } catch (e) {
    pushError(res, e);
  }
});

/* ---------- 自定义风格（风格库） ---------- */

app.get('/api/push/styles', (req, res) => {
  try {
    res.json({ ok: true, list: PS.readStylesAll() });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/styles', (req, res) => {
  try {
    const b = req.body || {};
    if (b.remove || b.deleted || b.action === 'remove') {
      PS.removeStyle(b.key);
      res.json({ ok: true, list: PS.readStylesAll() });
      return;
    }
    const one = PS.upsertStyle(b.style || b);
    res.json({ ok: true, style: one, list: PS.readStylesAll() });
  } catch (e) {
    pushError(res, e);
  }
});

/* ---------- 多文档 / 版本 / 编辑锁 ---------- */

/* 四个业务模块：前端据此渲染模块首页与「去长图生产」入口 */
app.get('/api/push/modules', (req, res) => {
  try {
    res.json({
      ok: true,
      current: PNS.current(),
      items: PMODULES.MODULES.map((m) => Object.assign({}, m, {
        count: PDNS.get(m.key).list().length,
      })),
    });
  } catch (e) {
    pushError(res, e);
  }
});

app.get('/api/push/docs', (req, res) => {
  try {
    res.json({ ok: true, list: PD.list() });
  } catch (e) {
    pushError(res, e);
  }
});

/* 从其他模块引用一篇长图：复制到当前模块并保留来源标记，原模块不受影响 */
app.post('/api/push/docs/copy-from', async (req, res) => {
  try {
    const b = req.body || {};
    const from = String(b.from || '');
    if (!PNS.valid(from)) throw new Error('来源模块不存在');
    if (from === PNS.current()) throw new Error('来源模块与当前模块相同');
    const src = PDNS.get(from).get(String(b.id || ''));
    const item = PD.create({
      name: b.name || (src.name + ' · 引用自' + PMODULES.nameOf(from)),
      doc: JSON.parse(JSON.stringify(src.doc || {})),
      by: await resolveBy(b.by),
      tags: src.tags,
      sourceModule: from,
      sourceDocId: src.id,
    });
    res.json({ ok: true, id: item.id, name: item.name, doc: PD.summary(item, true) });
  } catch (e) {
    pushError(res, e);
  }
});

/* 把当前模块的一篇长图复制到其他模块：生成独立副本，原模块不受影响 */
app.post('/api/push/docs/copy-to', async (req, res) => {
  try {
    const b = req.body || {};
    const to = String(b.to || '');
    if (!PNS.valid(to)) throw new Error('目标模块不存在');
    if (to === PNS.current()) throw new Error('目标模块与当前模块相同');
    const src = PD.get(String(b.id || ''));
    const item = PDNS.get(to).create({
      name: b.name || (src.name + ' · 来自' + PMODULES.nameOf(PNS.current())),
      doc: JSON.parse(JSON.stringify(src.doc || {})),
      by: await resolveBy(b.by),
      tags: src.tags,
      sourceModule: PNS.current(),
      sourceDocId: src.id,
    });
    res.json({ ok: true, id: item.id, name: item.name, doc: PDNS.get(to).summary(item, true) });
  } catch (e) {
    pushError(res, e);
  }
});

app.get('/api/push/doc', async (req, res) => {  try {
    const item = PD.get(String((req.query || {}).id || ''));
    try { await PD.ensureImages(item.doc); } catch (e) { /* 缺图时仍可打开 */ }
    res.json({ ok: true, doc: item.doc, revision: item.revision, name: item.name, summary: PD.summary(item, true) });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/create', async (req, res) => {
  try {
    const b = req.body || {};
    const item = PD.create({
      name: b.name,
      doc: b.doc,
      thumb: b.thumb,
      by: await resolveBy(b.by),
      category: b.category,
      tags: b.tags,
      favorite: b.favorite,
      useCount: b.useCount,
      lastUsedAt: b.lastUsedAt,
    });
    res.json({ ok: true, id: item.id, name: item.name, revision: item.revision, doc: item.doc });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/rename', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, doc: PD.rename(b.id, b.name, b.by) });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/duplicate', (req, res) => {
  try {
    const b = req.body || {};
    const item = PD.duplicate(b.id, b.by);
    res.json({ ok: true, doc: PD.summary(item, true) });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/delete', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, removed: PD.remove(b.id, b.by) });
  } catch (e) {
    pushError(res, e);
  }
});

/* ---------- 回收站 ---------- */

app.get('/api/push/docs/trash', (req, res) => {
  try {
    res.json({ ok: true, list: PD.listTrash() });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/restore', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, doc: PD.restore(b.id, b.by) });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/purge', (req, res) => {
  try {
    const b = req.body || {};
    res.json(Object.assign({ ok: true }, PD.purge(b.id)));
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/purge-all', (req, res) => {
  try {
    res.json(Object.assign({ ok: true }, PD.purgeAll()));
  } catch (e) {
    pushError(res, e);
  }
});

// 分类 / 标签 / 收藏 / 名称，全员共享
app.post('/api/push/docs/meta', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, doc: PD.setMeta(b.id, b) });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/used', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, doc: PD.markUsed(b.id) });
  } catch (e) {
    pushError(res, e);
  }
});

app.get('/api/push/doc-categories', (req, res) => {
  try {
    res.json({ ok: true, list: PD.readCategories() });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/doc-categories', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, list: PD.saveCategories(Array.isArray(b.items) ? b.items : b) });
  } catch (e) {
    pushError(res, e);
  }
});

// 单独存封面：前端打开 / 编辑空闲时自动补缩略图，不动正文与版本号
app.post('/api/push/docs/thumb', (req, res) => {
  try {
    const b = req.body || {};
    res.json(Object.assign({ ok: true }, PD.saveCover(b.id, b.thumb)));
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/lock', (req, res) => {
  try {
    const b = req.body || {};
    const r = PD.acquireLock(b.id, b);
    // 被占用也是正常结果，ok 保持 true，用 locked 标记
    res.json({
      ok: true,
      locked: !!r.locked,
      by: r.by || '',
      until: r.until || 0,
      lock: r.lock || null,
      revision: r.revision,
      name: r.name || '',
    });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/heartbeat', (req, res) => {
  try {
    const b = req.body || {};
    const r = PD.heartbeat(b.id, b.token, b.by);
    res.json({
      ok: true,
      lost: !!r.lost,
      by: r.by || '',
      lock: r.lock || null,
      revision: r.revision,
    });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/unlock', (req, res) => {
  try {
    const b = req.body || {};
    res.json(Object.assign({ ok: true }, PD.releaseLock(b.id, b.token)));
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/doc/save', async (req, res) => {
  try {
    const b = req.body || {};
    b.by = await resolveBy(b.by);
    res.json(Object.assign({ ok: true }, PD.save(b.id, b)));
  } catch (e) {
    pushError(res, e);
  }
});

// 关闭页面时的 sendBeacon 兜底：失败不弹错误，避免打断退出
app.post('/api/push/doc/beacon', (req, res) => {
  try {
    const b = req.body || {};
    if (b.id && b.token) PD.save(b.id, Object.assign({}, b, { thumb: '', keepLock: false }));
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: false, code: e.code || '' });
  }
});

app.get('/api/push/docs/versions', (req, res) => {
  try {
    res.json({ ok: true, list: PD.listVersions(String((req.query || {}).id || '')) });
  } catch (e) {
    pushError(res, e);
  }
});

app.post('/api/push/docs/version', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, list: PD.saveVersion(b.id, b.name, b.by) });
  } catch (e) {
    pushError(res, e);
  }
});

app.get('/api/push/docs/version', (req, res) => {
  try {
    const q = req.query || {};
    res.json({ ok: true, version: PD.getVersion(String(q.id || ''), String(q.at || '')) });
  } catch (e) {
    pushError(res, e);
  }
});

app.get('/api/push/docs/thumb/:id', async (req, res) => {
  const file = PD.thumbPath(req.params.id) || await PD.ensureThumb(req.params.id);
  if (!file) { res.status(404).json({ ok: false, error: '缩略图不存在' }); return; }
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(file);
});

// 封面 = 长图里的第一张图。老长图的头图还是内嵌 base64，列表里塞不下，由这里吐字节；
// 已经是素材地址 / 外链的直接 302 过去，浏览器自己缓存。
app.get('/api/push/docs/cover/:id', (req, res) => {
  try {
    const hit = findDocAnywhere(req.params.id);
    if (!hit) throw new Error('封面不存在');
    const item = hit.item;
    const src = PD.firstImageOf(item.doc);
    if (!src) { res.status(404).json({ ok: false, error: '这篇长图里没有图片' }); return; }
    const m = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(src);
    if (m) {
      const buf = Buffer.from(m[2], 'base64');
      res.setHeader('Content-Type', 'image/' + m[1].toLowerCase());
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.redirect(302, src);
  } catch (e) {
    res.status(404).json({ ok: false, error: '封面不存在' });
  }
});

// 从模板新建一篇独立长图（不改动模板本身）
app.post('/api/push/docs/from-template', (req, res) => {
  try {
    const b = req.body || {};
    const tpl = PT.readItem(String(b.templateId || ''));
    const item = PD.create({
      name: b.name || (tpl.name + ' 副本'),
      doc: tpl.doc,
      by: b.by,
    });
    PT.markUsed(tpl.id);
    res.json({ ok: true, id: item.id, name: item.name, revision: item.revision, doc: item.doc });
  } catch (e) {
    pushError(res, e);
  }
});

// 推产品：长图模板库（整张画布存档，可命名 / 重命名 / 加载 / 删除）
app.get('/api/push/templates', (req, res) => {
  try {
    res.json({ ok: true, list: PT.list() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

// 模板分类：全局共享，没有默认分类，由用户自己创建
app.get('/api/push/template-categories', (req, res) => {
  try {
    res.json({ ok: true, list: PT.readCategories() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

app.post('/api/push/template-categories', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, list: PT.saveCategories(b.items || b.list || []) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/push/templates/item', async (req, res) => {
  try {
    const item = PT.readItem(String((req.query || {}).id || ''));
    // 模板里的图片引用的是全局素材库条目：本机缺图时按需从云端补
    let images = null;
    try { images = await PT.ensureImages(item.doc); } catch (e) { images = null; }
    res.json({ ok: true, template: { id: item.id, name: item.name, updatedAt: item.updatedAt, doc: item.doc }, images });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/templates', (req, res) => {
  try {
    const b = req.body || {};
    res.json({
      ok: true,
      template: PT.save({
        id: b.id,
        name: b.name,
        doc: b.doc,
        thumb: b.thumb,
        category: b.category,
        tags: b.tags,
        favorite: b.favorite,
      }),
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/templates/rename', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, template: PT.rename(b.id, b.name) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/templates/migrate', (req, res) => {
  try {
    res.json({ ok: true, result: PT.migrateImages() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/templates/delete', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, removed: PT.remove(b.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/templates/meta', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, template: PT.setMeta(b.id, b) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/templates/used', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, template: PT.markUsed(b.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/push/templates/versions', (req, res) => {
  try {
    res.json({ ok: true, list: PT.listVersions(String((req.query || {}).id || '')) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

app.post('/api/push/templates/restore', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, template: PT.restoreVersion(b.id, b.at) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/push/templates/thumb/:id', async (req, res) => {
  const file = PT.thumbPath(req.params.id) || await PT.ensureThumb(req.params.id);
  if (!file) { res.status(404).json({ ok: false, error: '缩略图不存在' }); return; }
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(file);
});

// 推产品：长图导出 Word（shots = 前端逐层截图，按画布原样嵌入；无 shots 时退回文字大纲）
app.post('/api/push/export/docx', async (req, res) => {
  const b = req.body || {};
  try {
    const buf = await PWDOCX.buildDocx({ doc: b.doc, comps: b.comps, images: b.images, shots: b.shots, blockImages: b.blockImages, mode: b.mode, head: b.head });
    const name = String(b.filename || '').trim() || '长图文段';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename="push.docx"; filename*=UTF-8\'\'' +
      encodeURIComponent(name + '.docx'));
    res.send(buf);
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 推产品：AI 提示词库（text = 文字改写库，image = 图片生成库，两个库互不干扰）
app.get('/api/push/prompts', (req, res) => {
  try {
    res.json({ ok: true, data: PP.read() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// action: save（新增 / 按 id 更新）/ delete；kind: text | image
app.post('/api/push/prompts', (req, res) => {
  try {
    const b = req.body || {};
    const action = String(b.action || 'save').toLowerCase();
    const kind = String(b.kind || 'text').toLowerCase();
    if (action === 'delete') {
      res.json({ ok: true, data: PP.remove(kind, b.id) });
      return;
    }
    res.json({ ok: true, data: PP.upsert(kind, b.item || {}) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 推产品：Wind 取数更新
// GET  预演：只算差异、不落盘，返回每个楼层「谁由 Wind 更新 / 谁由 AI 解析」
// POST 落盘：把 Wind 数写回画布文档，并给参与更新的楼层和组件打 Wind 标记
// 规则：短期热点层由 AI 解析素材，不接 Wind；中期层 Wind 抓数 + AI 更新文案；固定层原图/合规文案不取数
async function pushWindRefresh(req, res, apply) {
  try {
    const body = req.body || {};
    const q = req.query || {};
    const id = String(body.id || q.id || '');
    const token = String(body.token || q.token || '');
    const by = String(body.by || '');
    let item = null;
    if (id) item = PD.get(id);
    else {
      const list = PD.list();
      if (list.length) item = PD.get(list[0].id);
    }
    const doc = item ? item.doc : PS.readDoc();
    if (!doc) throw new Error('画布还没有文档，先搭几层楼再取数');
    const r = await PW.refresh({ apply, doc });
    const out = Object.assign({ ok: true }, r);
    if (apply) {
      if (!item) throw new Error('先把当前画布保存成一篇长图，再更新数据');
      const saved = PD.saveWind(item.id, r.doc, token, by);
      out.doc = saved.doc;
      out.revision = saved.revision;
      out.updatedAt = saved.updatedAt;
    } else if (item) {
      out.revision = item.revision;
    }
    res.json(out);
  } catch (e) {
    pushError(res, e);
  }
}

app.get('/api/push/wind', (req, res) => { pushWindRefresh(req, res, false); });
app.post('/api/push/wind', (req, res) => { pushWindRefresh(req, res, true); });

// 推产品：字段级 Wind 绑定
// find  —— 问 AI「这个字段在 Wind 的函数路径是什么」，返回白名单校验过的候选
// probe —— 拿候选真的调一次 Wind，返回取到的值 + 表格预览 + 当前文案
// binds —— 按已固化的绑定批量抓数回写；一次绑定只需点一次，不再经过 AI
app.post('/api/push/wind/find', async (req, res) => {
  const b = req.body || {};
  const baseUrl = String(b.baseUrl || '').trim();
  const apiKey = String(b.apiKey || '').trim();
  const models = Array.isArray(b.models) ? b.models.filter(Boolean) : (b.model ? [String(b.model)] : []);
  if (!baseUrl || !apiKey || !models.length) {
    res.status(400).json({ ok: false, error: '还没接文本模型：缺 Base URL / API Key / 模型名' });
    return;
  }
  try {
    // 先同步一次 Wind 实时工具目录：服务端改版改名后，选路仍然基于真实工具名
    await PB.ensureCatalog({ desc: b.desc, pathLabel: b.pathLabel });
    const ctx = { desc: b.desc, current: b.current, pathLabel: b.pathLabel, tpl: b.tpl, context: b.context };
    let r = await callJson(baseUrl, apiKey, models, PB.buildFindMessages(ctx), 0.15);
    let norm = PB.normalizeCandidates(r.json);
    // 一个候选都没通过校验：目录可能缺这块域的工具，强制刷新后再选一次
    if (!norm.candidates.length) {
      await PB.ensureCatalog({ desc: b.desc, pathLabel: b.pathLabel, force: true });
      const r2 = await callJson(baseUrl, apiKey, models, PB.buildFindMessages(ctx), 0.15);
      const norm2 = PB.normalizeCandidates(r2.json);
      if (norm2.candidates.length) { r = r2; norm = norm2; }
    }
    res.json({
      ok: true,
      model: r.model,
      candidates: norm.candidates,
      rejected: norm.rejected,
      raw: String(r.content || '').slice(0, 2000)
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/wind/probe', async (req, res) => {
  const b = req.body || {};
  const spec = b.spec || b;
  try {
    const r = await PB.probe(spec);
    res.json(Object.assign({ ok: true }, r));
  } catch (e) {
    res.status(400).json({
      ok: false,
      error: String(e.message || e),
      code: String(e.code || ''),
      action: String(e.action || '')
    });
  }
});

app.post('/api/push/wind/review', async (req, res) => {
  const b = req.body || {};
  const spec = b.spec || {};
  const baseUrl = String(b.baseUrl || '').trim();
  const apiKey = String(b.apiKey || '').trim();
  const models = Array.isArray(b.models) ? b.models.filter(Boolean) : (b.model ? [String(b.model)] : []);
  if (!baseUrl || !apiKey || !models.length) {
    res.status(400).json({ ok: false, error: '还没接文本模型：缺 Base URL / API Key / 模型名' });
    return;
  }
  // 参考值：用户从 Wind 上看到的正确数字，用来反推路径
  const rawExpectRaw = String(b.expect == null ? '' : b.expect).replace(/[,，\s]/g, '');
  let expectMul = 1;
  let expectStr = rawExpectRaw;
  const um = rawExpectRaw.match(/(万亿|百万|亿|万|千)$/);
  if (um) {
    const u = um[1];
    expectMul = ({ '万亿': 1e12, '亿': 1e8, '百万': 1e6, '万': 1e4, '千': 1e3 })[u] || 1;
    expectStr = rawExpectRaw.slice(0, rawExpectRaw.length - u.length);
  }
  const expectNum = expectStr === '' ? null : Number(expectStr) * expectMul;
  const hasExpect = expectNum != null && isFinite(expectNum);
  const expectCands = [];
  if (hasExpect) {
    expectCands.push(expectNum);
    const bare = Number(expectStr);
    if (isFinite(bare) && bare !== expectNum) expectCands.push(bare);
  }
  // 参考值日期：用户从 Wind 上看到的这个数属于哪个报告期 / 哪一天
  const expectDateRaw = String(b.expectDate == null ? '' : b.expectDate).trim();
  const expectDate = /^\d{4}-\d{2}-\d{2}$/.test(expectDateRaw) ? expectDateRaw : '';
  if (hasExpect && expectDate) spec.caliber = { mode: 'fixed', date: expectDate };
  const scaleOfSpec = (sp) => {
    const s = sp ? sp.scale : null;
    const n = Number(s);
    return (s == null || s === '' || !isFinite(n)) ? 1 : n;
  };
  const shownOf = (probe, sc) => (probe && probe.ok && typeof probe.value === 'number') ? probe.value * sc : null;
  const pctOf = (a, e) => (isFinite(a) && isFinite(e) && e !== 0) ? ((a - e) / e * 100) : null;
  const near = (a, e) => isFinite(a) && isFinite(e) && Math.abs(a - e) <= Math.max(Math.abs(e) * 0.01, 1e-6);
  const POWERS = [1e12, 1e8, 1e4, 1e2, 1e-2, 1e-4, 1e-8, 1e-12];

  const probeWith = async (rev) => {
    const steps = PW.stepsOf(spec);
    let changedPick = false;
    let changedCode = false;
    let changedSteps = false;
    let after = null;
    const bare = (ss) => {
      const spec2 = Object.assign({}, spec, { steps: ss });
      delete spec2.server; delete spec2.tool; delete spec2.params; delete spec2.pick;
      return spec2;
    };
    const shapeOf = (ss) => JSON.stringify((ss || []).map((st) => {
      const kind = String(st.kind || '') === 'calc' ? 'calc' : 'wind';
      return kind === 'calc'
        ? { kind, code: String(st.code || '').trim() }
        : { kind, server: st.server || '', tool: st.tool || '', params: st.params || {}, pick: st.pick || {} };
    }));
    if (rev.steps && rev.steps.length) {
      changedSteps = shapeOf(steps) !== shapeOf(rev.steps);
      after = await PB.probe(bare(rev.steps));
    } else if (rev.code && steps.length) {
      const last = steps[steps.length - 1];
      if (last.kind === 'calc') {
        changedCode = String(last.code || '').trim() !== rev.code;
        last.code = rev.code;
      } else if (steps.length < 5) {
        steps.push({
          kind: 'calc', code: rev.code, from: null,
          server: '', tool: '', params: {}, pick: {},
          as: 'calc' + (steps.length + 1), why: rev.why || ''
        });
        changedCode = true;
      }
      after = await PB.probe(bare(steps));
    } else if (rev.pick && steps.length && steps[steps.length - 1].kind !== 'calc') {
      const old = steps[steps.length - 1].pick || {};
      changedPick = JSON.stringify(old) !== JSON.stringify(rev.pick);
      steps[steps.length - 1].pick = rev.pick;
      after = await PB.probe(bare(steps));
    }
    return { after, changedPick, changedCode, changedSteps };
  };

  try {
    const before = await PB.probe(spec);
    const baseScale = scaleOfSpec(spec);
    const rounds = hasExpect ? 3 : 1;
    let curProbe = before;
    let feedback = '';
    let lastModel = '';
    let last = { rev: null, after: null, changedPick: false, changedCode: false, changedSteps: false };
    let shown = null;
    let matched = false;
    let unitScale = null;
    let expectUsed = null;
    const attempts = [];

    for (let round = 0; round < rounds; round++) {
      const msgs = PB.buildReviewMessages({
        question: b.question || b.desc || '',
        target: b.pathLabel || '',
        tables: curProbe.tables,
        steps: curProbe.steps,
        value: curProbe.value,
        col: curProbe.col,
        rowCount: curProbe.rowCount,
        colHit: curProbe.colHit,
        detail: curProbe.detail || null,
        expect: hasExpect ? expectNum : null,
        expectDate: expectDate || '',
        lastTry: feedback
      });
      const r = await callJson(baseUrl, apiKey, models, msgs, 0.1);
      lastModel = r.model;
      const rev = PB.normalizeReview(r.json);
      const applied = await probeWith(rev);
      const sh = shownOf(applied.after, baseScale);
      let ok = false;
      let us = null;
      let hitCand = null;
      if (hasExpect && sh != null) {
        for (const e of expectCands) {
          if (ok) break;
          if (near(sh, e)) { ok = true; us = null; hitCand = e; break; }
          const ratio = sh / e;
          for (const p of POWERS) {
            if (near(ratio, p)) { ok = true; us = baseScale / ratio; hitCand = e; break; }
          }
        }
      }
      let cmpExp = expectNum;
      if (hasExpect) {
        let bestD = Infinity;
        for (const e of expectCands) {
          const d = Math.abs(pctOf(sh, e) == null ? Infinity : pctOf(sh, e));
          if (d < bestD) { bestD = d; cmpExp = e; }
        }
        if (ok && hitCand != null) cmpExp = hitCand;
      }
      attempts.push({
        round: round + 1,
        shown: sh,
        matched: hasExpect ? ok : null,
        unitScale: us,
        expect: cmpExp,
        diffPct: pctOf(sh, cmpExp),
        why: rev.why || '',
        answer: rev.answer || '',
        steps: rev.steps || null,
        pick: rev.pick || null,
        code: rev.code || '',
        changed: applied.changedSteps ? 'steps' : (applied.changedCode ? 'code' : (applied.changedPick ? 'pick' : ''))
      });
      last = { rev, after: applied.after, changedPick: applied.changedPick, changedCode: applied.changedCode, changedSteps: applied.changedSteps };
      if (!hasExpect || ok) {
        matched = ok; shown = sh; unitScale = us; expectUsed = cmpExp;
        break;
      }
      if (applied.after) curProbe = applied.after;
      const pv = pctOf(sh, cmpExp);
      feedback = '上一轮路径算出 ' + (sh == null ? '（没取到数）' : sh) + '，与参考值 ' + cmpExp
        + (expectDate ? '（' + expectDate + ' 报告期）' : '')
        + (pv == null ? '' : '（偏差 ' + pv.toFixed(1) + '%）')
        + ' 不符。请换一条能算出参考值的路径或口径，别靠改单位或四舍五入凑数。';
    }

    const rev = last.rev || { pick: null, code: '', steps: null, answer: '', why: '' };
    res.json({
      ok: true,
      model: lastModel,
      before,
      after: last.after,
      pick: rev.pick,
      code: rev.code,
      steps: rev.steps || null,
      changedPick: last.changedPick,
      changedCode: last.changedCode,
      changedSteps: last.changedSteps,
      answer: rev.answer,
      why: rev.why,
      verify: hasExpect ? {
        expect: expectUsed != null ? expectUsed : expectNum,
        expectDate,
        shown,
        matched,
        unitScale,
        diffPct: pctOf(shown, expectUsed != null ? expectUsed : expectNum)
      } : null,
      attempts,
      raw: ''
    });
  } catch (e) {
    res.status(400).json({
      ok: false,
      error: String(e.message || e),
      code: String(e.code || ''),
      action: String(e.action || '')
    });
  }
});

// 推产品：整表取数（图表组件）—— 一次抓整张表，而不是一个格子一条绑定
// find  —— 把「一句话描述 + 组件样式」变成取数计划（server/tool/params/columns/transform/apply）
// probe —— 按计划真抓一次，返回真实列名、解析后的行、形状适配预览与校验告警
// review—— 拿真实返回表回喂模型，修正列映射 / 变换 / 单位，最多两轮
app.post('/api/push/wind/table/find', async (req, res) => {
  const b = req.body || {};
  const baseUrl = String(b.baseUrl || '').trim();
  const apiKey = String(b.apiKey || '').trim();
  const models = Array.isArray(b.models) ? b.models.filter(Boolean) : (b.model ? [String(b.model)] : []);
  if (!baseUrl || !apiKey || !models.length) {
    res.status(400).json({ ok: false, error: '还没接文本模型：缺 Base URL / API Key / 模型名' });
    return;
  }
  const shape = String(b.shape || '').trim();
  const ctx = {
    mode: 'table',
    desc: b.desc,
    tpl: b.tpl,
    shape,
    series: b.series,
    rowsSample: b.rowsSample,
    context: b.context
  };
  try {
    await PB.ensureCatalog({ desc: b.desc, pathLabel: b.tpl });
    let r = await callJson(baseUrl, apiKey, models, PB.buildFindMessages(ctx), 0.15);
    let norm = PB.normalizeTableCandidates(r.json, { shape });
    if (!norm.candidates.length) {
      await PB.ensureCatalog({ desc: b.desc, pathLabel: b.tpl, force: true });
      const r2 = await callJson(baseUrl, apiKey, models, PB.buildFindMessages(ctx), 0.15);
      const norm2 = PB.normalizeTableCandidates(r2.json, { shape });
      if (norm2.candidates.length) { r = r2; norm = norm2; }
    }
    res.json({
      ok: true,
      model: r.model,
      candidates: norm.candidates,
      rejected: norm.rejected,
      raw: String(r.content || '').slice(0, 2000)
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/push/wind/table/probe', async (req, res) => {
  const b = req.body || {};
  try {
    const r = await PB.probeTable(b.spec || b);
    res.json(Object.assign({ ok: true }, r));
  } catch (e) {
    res.status(400).json({
      ok: false,
      error: String(e.message || e),
      code: String(e.code || ''),
      action: String(e.action || '')
    });
  }
});

app.post('/api/push/wind/table/review', async (req, res) => {
  const b = req.body || {};
  const spec = b.spec || {};
  const baseUrl = String(b.baseUrl || '').trim();
  const apiKey = String(b.apiKey || '').trim();
  const models = Array.isArray(b.models) ? b.models.filter(Boolean) : (b.model ? [String(b.model)] : []);
  if (!baseUrl || !apiKey || !models.length) {
    res.status(400).json({ ok: false, error: '还没接文本模型：缺 Base URL / API Key / 模型名' });
    return;
  }
  const shape = String((spec.apply && spec.apply.shape) || b.shape || '').trim();
  // 用户给的「正确的一行」：行名 + 数值，用来反推列映射有没有取对
  let expectRow = null;
  if (b.expectRow && typeof b.expectRow === 'object') {
    const nm = String(b.expectRow.name || '').trim();
    const nv = Number(b.expectRow.value);
    if (nm && isFinite(nv)) expectRow = { name: nm, value: nv };
  }
  let expectSum = null;
  if (b.expectSum != null && String(b.expectSum) !== '' && isFinite(Number(b.expectSum))) expectSum = Number(b.expectSum);

  const findRow = (pr) => {
    if (!expectRow || !pr || !pr.rows) return null;
    return pr.rows.find((x) => String(x.name || '').indexOf(expectRow.name) >= 0) || null;
  };
  const problemsOf = (pr) => {
    const out = [];
    if (!pr || !pr.ok) out.push(pr && pr.fatal ? pr.fatal : '没有解析出数据行');
    if (pr && pr.colHit === false) out.push('列名关键字没有命中真实列名（name / value 都需要能对上表头）');
    if (pr && !pr.rows.length) out.push('变换后一行数据都没有');
    if (expectRow) {
      const hit = findRow(pr);
      if (!hit) out.push('结果里找不到行「' + expectRow.name + '」，行标签可能取错了列');
      else {
        const v = Number(hit.values && hit.values[0]);
        if (isFinite(v)) {
          const d = Math.abs(v - expectRow.value);
          if (d > Math.max(Math.abs(expectRow.value) * 0.05, 0.01)) {
            out.push('行「' + expectRow.name + '」算出 ' + v + '，参考值是 ' + expectRow.value + '，口径或列取错了');
          }
        }
      }
    }
    if (expectSum != null && pr && pr.sumCheck != null) {
      if (Math.abs(Number(pr.sumCheck) - expectSum) > Math.max(Math.abs(expectSum) * 0.02, 0.5)) {
        out.push('占比合计 ' + pr.sumCheck + '%，参考合计是 ' + expectSum + '%，可能重复折算或分母不对');
      }
    }
    (pr && pr.warnings ? pr.warnings : []).forEach((w) => { if (out.indexOf(w) < 0) out.push(w); });
    return out;
  };

  try {
    let probe = await PB.probeTable(spec);
    let plan = spec;
    let problems = problemsOf(probe);
    const attempts = [];
    let model = '';
    for (let round = 0; round < 2 && problems.length; round++) {
      const msgs = PB.buildTableRepairMessages({
        desc: b.desc || b.question || '',
        tpl: b.tpl || '',
        plan,
        tables: probe.tables || [],
        problems,
        expect: expectRow
          ? '行「' + expectRow.name + '」的数值应为 ' + expectRow.value + (expectSum != null ? '；全部占比合计应约 ' + expectSum + '%' : '')
          : (expectSum != null ? '全部占比合计应约 ' + expectSum + '%' : '')
      });
      const r = await callJson(baseUrl, apiKey, models, msgs, 0.1);
      model = r.model;
      const norm = PB.normalizeTableCandidates(r.json, { shape });
      const next = norm.candidates[0];
      if (!next) {
        attempts.push({ round: round + 1, problems, why: '模型没有给出可用的修正计划', rejected: norm.rejected });
        break;
      }
      next.at = plan.at;
      const p2 = await PB.probeTable(next);
      attempts.push({
        round: round + 1,
        problems,
        why: String(r.json && (r.json.why || r.json.reason) || ''),
        rows: (p2.rows || []).length,
        sumCheck: p2.sumCheck == null ? null : p2.sumCheck,
        colHit: p2.colHit
      });
      plan = next;
      probe = p2;
      problems = problemsOf(probe);
    }
    res.json({
      ok: true,
      model,
      plan,
      probe,
      matched: problems.length === 0,
      problems,
      attempts
    });
  } catch (e) {
    res.status(400).json({
      ok: false,
      error: String(e.message || e),
      code: String(e.code || ''),
      action: String(e.action || '')
    });
  }
});

app.post('/api/push/wind/binds', async (req, res) => {
  const b = req.body || {};
  try {
    let item = null;
    if (b.id) item = PD.get(String(b.id));
    else {
      const list = PD.list();
      if (list.length) item = PD.get(list[0].id);
    }
    const doc = item ? item.doc : PS.readDoc();
    if (!doc) throw new Error('画布还没有文档');
    const work = JSON.parse(JSON.stringify(doc));
    const run = await PW.runBinds(work, { blockIds: b.blockIds });
    // 整表绑定与字段级绑定必须一起跑，否则「刷新」只更新单值、图表整表不动
    const tableRun = await PW.runTableBinds(work, { blockIds: b.blockIds });
    let saved = null;
    let revision = item ? item.revision : 0;
    if (b.apply !== false) {
      if (item) {
        const next = PD.saveWind(item.id, work, String(b.token || ''), String(b.by || ''));
        saved = next.doc;
        revision = next.revision;
      } else {
        saved = PS.saveDoc(work);
      }
    } else {
      saved = work;
    }
    res.json({
      ok: true,
      applied: b.apply !== false,
      total: run.total + tableRun.total,
      okFields: run.ok + tableRun.ok,
      failed: run.failed + tableRun.failed,
      changed: run.changed + tableRun.changed,
      changes: run.changes.concat(tableRun.changes),
      results: run.results.concat(tableRun.results),
      tableBinds: tableRun.results,
      revision: revision,
      doc: saved
    });
  } catch (e) {
    pushError(res, e);
  }
});

// 推产品：本地函数式绑定（算日期这类确定性内容，不查行情，也不经过 AI）
// list  —— 白名单注册表：函数名 + 参数定义 + 用默认参数算出来的样例
// probe —— 按 fn + args 真跑一次，毫秒级返回，用来在面板里即时试算
app.get('/api/push/fn/list', (req, res) => {
  try {
    res.json({ ok: true, list: FNLIB.list() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

app.post('/api/push/fn/probe', (req, res) => {
  const b = req.body || {};
  const fn = String(b.fn || '').trim();
  if (!fn) {
    res.status(400).json({ ok: false, error: '缺函数名' });
    return;
  }
  const r = FNLIB.run(fn, b.args || {});
  if (!r.ok) {
    res.status(400).json({ ok: false, fn, error: r.error || '函数没取到值' });
    return;
  }
  const text = PW.formatValue(r.text, { prefix: b.prefix || '', suffix: b.suffix || '' });
  res.json({ ok: true, fn, label: r.label, args: r.args, raw: r.text, text });
});

// 推产品：本地样例快照列表
app.get('/api/push/samples', (req, res) => {
  try {
    res.json({ ok: true, list: PS.listSamples() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

// 推产品：读取单个样例（json 返回对象，md 返回原文）
app.get('/api/push/sample', (req, res) => {
  try {
    const name = String((req.query || {}).name || '');
    const text = PS.readSampleText(name);
    let json = null;
    if (/\.json$/i.test(name)) json = JSON.parse(text);
    res.json({ ok: true, name, json, text: json ? '' : text });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 推产品：右侧空白槽位表（八节骨架，每个槽位自带 want / schemaHint / dataHint）
app.get('/api/push/slots', (req, res) => {
  try {
    res.json({ ok: true, slots: PSLOTS.list(), sections: PSLOTS.SECTION_NAME });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 推产品：母本 .md 解析成「槽位填充结果」
// 组件找内容：拿着右侧的空槽位清单，逐个去母本里找能装进去的内容，命中就填、没命中标未匹配
// 配了文本模型就走模型（逐槽位匹配 + 形状校验 + 数字溯源 + 最多 2 轮修复），没配就全部标未匹配
function pickSlotList(raw) {
  if (Array.isArray(raw) && raw.length) {
    if (typeof raw[0] === 'string') {
      const brief = PSLOTS.brief(raw);
      return brief.length ? brief : PSLOTS.brief();
    }
    const known = new Map(PSLOTS.list().map((s) => [s.id, s]));
    const out = [];
    raw.forEach((s) => {
      if (!s || !s.id) return;
      const def = known.get(String(s.id));
      if (def) out.push(def);
    });
    const seen = new Set();
    const uniq = out.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
    return uniq.length ? uniq : PSLOTS.brief();
  }
  return PSLOTS.brief();
}

function emptySlotResult(slotList, fileName, why) {
  const slots = slotList.map((s) => ({
    id: s.id,
    name: s.name,
    section: s.section,
    freq: s.freq,
    preset: s.preset,
    fixed: !!s.fixed,
    matched: false,
    total: (s.blocks || []).length,
    filled: 0,
    blocks: [],
    reason: why,
    sourceQuote: ''
  }));
  return {
    ok: true,
    mode: 'rule',
    fileName: fileName || '',
    title: fileName || '未命名母本',
    slotted: true,
    slots,
    counts: { matched: 0, unmatched: slots.length, total: slots.length },
    skipped: [],
    ai: { model: '', repairs: 0, issues: [] }
  };
}

const MD_BATCH = 10;
const MD_CONCURRENCY = 2;
const MD_CALL_TIMEOUT = 150000;

async function runBatched(items, concurrency, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const k = cursor++;
      if (k >= items.length) return;
      out[k] = await fn(items[k], k);
    }
  };
  const n = Math.max(1, Math.min(concurrency || 1, items.length));
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

function mergeSlotBatches(list, fileName, title0, warns0) {
  const slots = [];
  const warns = (warns0 || []).slice();
  let matched = 0;
  let total = 0;
  let title = '';
  list.forEach((r) => {
    if (!r) return;
    (r.slots || []).forEach((s) => {
      slots.push(s);
      if (s.matched) matched++;
    });
    total += (r.counts && r.counts.total) || 0;
    if (!title && r.title) title = r.title;
    (r.warns || []).forEach((w) => { if (warns.indexOf(w) < 0) warns.push(w); });
  });
  return {
    ok: true,
    mode: 'ai',
    fileName: fileName || '',
    title: title || title0 || '未命名母本',
    slotted: true,
    slots,
    counts: { matched, unmatched: total - matched, total },
    skipped: [],
    ai: { model: '', repairs: 0, issues: [] },
    warns,
  };
}

async function matchSlotBatches({ text, fileName, slotList, baseUrl, apiKey, model, onProgress }) {
  const batches = [];
  for (let i = 0; i < slotList.length; i += MD_BATCH) batches.push(slotList.slice(i, i + MD_BATCH));
  const t0 = Date.now();
  const emit = (p) => { if (typeof onProgress === 'function') { try { onProgress(p); } catch (e) {} } };
  const warns = [];
  emit({ phase: 'start', batches: batches.length, slots: slotList.length, elapsed: 0 });

  const call = async (messages, temperature) => {
    const r = await callText(baseUrl, apiKey, [model], messages, temperature, MD_CALL_TIMEOUT);
    return r && typeof r === 'object' ? String(r.content || '') : String(r || '');
  };

  const results = await runBatched(batches, MD_CONCURRENCY, async (batch, k) => {
    emit({ phase: 'batch-start', batch: k + 1, batches: batches.length, slots: batch.length, elapsed: Date.now() - t0 });
    try {
      const r = await MDA.matchSlots({ text, fileName, call, slots: batch, maxRepair: 1 });
      emit({
        phase: 'batch-done',
        batch: k + 1,
        batches: batches.length,
        matched: r.counts.matched,
        total: r.counts.total,
        elapsed: Date.now() - t0,
      });
      return r;
    } catch (e) {
      const msg = '第 ' + (k + 1) + ' 批匹配失败：' + String((e && e.message) || e);
      console.warn('[push/md-parse] ' + msg);
      warns.push(msg);
      emit({ phase: 'batch-fail', batch: k + 1, batches: batches.length, elapsed: Date.now() - t0, error: msg });
      return null;
    }
  });

  const merged = mergeSlotBatches(results, fileName, '', warns);
  merged.counts = { matched: merged.counts.matched, unmatched: merged.counts.unmatched, total: slotList.length };
  merged.slots = slotList.map((def) => {
    const hit = merged.slots.find((s) => s && s.id === def.id);
    return hit || {
      id: def.id,
      name: def.name,
      section: def.section,
      freq: def.freq,
      preset: def.preset,
      fixed: !!def.fixed,
      matched: false,
      total: (def.blocks || []).length,
      filled: 0,
      blocks: [],
      reason: '模型这一批没返回该槽位',
      sourceQuote: '',
    };
  });
  merged.counts.matched = merged.slots.filter((s) => s.matched).length;
  merged.counts.unmatched = merged.slots.length - merged.counts.matched;
  merged.elapsedMs = Date.now() - t0;
  return merged;
}

app.post('/api/push/md-parse', async (req, res) => {
  const b = req.body || {};
  const text = String(b.text || '');
  if (!text.trim()) { res.status(400).json({ ok: false, error: '母本内容为空' }); return; }

  const fileName = String(b.name || '');
  const slotList = pickSlotList(b.slots);

  const ruleFallback = (why) => {
    const r = emptySlotResult(slotList, fileName, '未匹配 · ' + why);
    r.warns = ['AI 未参与匹配：' + why];
    return r;
  };

  const baseUrl = String(b.baseUrl || '').trim();
  const apiKey = String(b.apiKey || '').trim();
  const model = String(b.model || '').trim();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  let closed = false;
  let ping = null;
  res.on('close', () => { closed = true; if (ping) clearInterval(ping); });
  const send = (obj) => {
    if (closed || res.writableEnded) return;
    try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch (e) { closed = true; }
  };
  ping = setInterval(() => {
    if (closed || res.writableEnded) return;
    try { res.write(': ping\n\n'); } catch (e) { closed = true; }
  }, 15000);
  const finish = (result) => {
    if (ping) clearInterval(ping);
    send({ type: 'done', result });
    if (!closed) res.end();
  };

  if (!baseUrl || !apiKey || !model) {
    const miss = [];
    if (!baseUrl) miss.push('Base URL');
    if (!apiKey) miss.push('API Key');
    if (!model) miss.push('文本模型');
    finish(ruleFallback('还没选「文本模型」：缺 ' + miss.join(' / ') + '（设置 → 文本模型），槽位暂时无法自动匹配'));
    return;
  }

  const t0 = Date.now();
  console.log('[push/md-parse] 开始：' + fileName + ' · ' + text.length + ' 字符 · ' + slotList.length + ' 槽位 · ' + model);
  try {
    const result = await matchSlotBatches({
      text,
      fileName,
      slotList,
      baseUrl,
      apiKey,
      model,
      onProgress: (p) => send(Object.assign({ type: 'progress' }, p)),
    });
    result.ai = Object.assign({}, result.ai, { model });
    console.log('[push/md-parse] 完成：' + result.counts.matched + '/' + result.counts.total + ' · ' + (Date.now() - t0) + 'ms');
    finish(result);
  } catch (e) {
    console.warn('[push/md-parse] 失败：' + String(e.message || e));
    const r = emptySlotResult(slotList, fileName, '未匹配 · 模型匹配失败');
    r.warns = ['AI 匹配失败：' + String(e.message || e)];
    finish(r);
  }
});

// 数据中心：本地多指数快照列表 / 切换当前指数 / 删除某个指数的快照
app.get('/api/datacenter/snapshots', (req, res) => {
  try {
    res.json({ ok: true, snapshots: DC.listSnapshots(), status: DC.status() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/datacenter/snapshots/active', (req, res) => {
  try {
    const r = DC.activateSnapshot((req.body || {}).code);
    res.json({ ok: true, ...r, snapshots: DC.listSnapshots(), status: DC.status() });
  } catch (e) {
    res.status(400).json({
      ok: false,
      error: String(e.message || e),
      snapshots: (() => { try { return DC.listSnapshots(); } catch (err) { return []; } })(),
    });
  }
});

app.post('/api/datacenter/snapshots/delete', (req, res) => {
  try {
    const r = DC.deleteSnapshot((req.body || {}).code);
    res.json({ ok: true, ...r, snapshots: DC.listSnapshots(), status: DC.status() });
  } catch (e) {
    res.status(400).json({
      ok: false,
      error: String(e.message || e),
      snapshots: (() => { try { return DC.listSnapshots(); } catch (err) { return []; } })(),
    });
  }
});

// Wind 一键多方向（SSE）：先锁定前置决策，再规划互斥标题，最后逐角度成稿并回炉校验
app.post('/api/directions', async (req, res) => {
  const body = req.body || {};
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event, data) => res.write('data: ' + JSON.stringify({ event, data }) + '\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);

  try {
    const locked = body.locked || {};
    const missing = ['circle', 'sector', 'ask'].filter((k) => !String(locked[k] || '').trim());
    if (missing.length) throw new Error('前置决策未锁定：' + missing.join('、'));

    const template = getBodyTemplate(body);
    send('progress', { index: 0, total: 0, label: '正在从 Wind 取数' });
    const { facts, code, name } = await collectFacts(body);
    send('facts', { facts, code, name });

    const total = Math.max(1, Math.min(6, Number(body.count) || 5));
    const angles = ANGLES.slice(0, total);
    const baseInput = {
      target: name || body.target,
      product: body.product || '',
      circle: locked.circle,
      sector: locked.sector,
      ask: locked.ask,
      riskType: body.riskType || 'index',
      actionHint: body.actionHint || '',
    };

    // 规划：先产出互斥的标题与论点
    send('progress', { index: 0, total: angles.length, label: '正在规划互斥标题' });
    const plan = {};
    try {
      const pr = await callText(body.baseUrl, body.apiKey, body.models,
        buildDirectionPlanMessages(baseInput, facts, angles.length), 0.5);
      const pj = parseJsonLoose(pr.content);
      (pj.directions || []).forEach((d) => { if (d && d.key) plan[d.key] = d; });
      send('plan', { directions: pj.directions || [] });
    } catch (e) {
      send('plan', { directions: [], note: '规划失败，退回逐角度自拟：' + String(e.message || e) });
    }

    const batchId = 'dir-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
    const usedTitles = [];

    for (let i = 0; i < angles.length; i++) {
      const a = angles[i];
      send('progress', { index: i + 1, total: angles.length, label: '正在生成：' + a.label });

      const forbidden = angles
        .filter((x) => x.key !== a.key)
        .map((x) => `${x.label}｜${(plan[x.key] && plan[x.key].thesis) || x.thesis}`)
        .concat(usedTitles.map((t) => '已用主标题：' + t));

      const messages = buildMessages(buildDirectionInput(baseInput, a, facts, facts, plan[a.key], forbidden), template);
      try {
        const g = await generateValidated({
          baseUrl: body.baseUrl, apiKey: body.apiKey, models: body.models,
          messages, riskType: baseInput.riskType, facts, template,
          batchId, slug: a.key, temperature: 0.75,
        });
        if (!usedTitles.includes(g.doc.mainTitle)) usedTitles.push(g.doc.mainTitle || '');
        send('direction', {
          angle: a.key, label: a.label, doc: g.doc, model: g.model, repairs: g.repairs,
          path: path.relative(ROOT, g.path),
          evidence: { ok: g.result.ok, text: g.result.text, failures: g.result.failures },
        });
      } catch (e) {
        send('angleError', { angle: a.key, label: a.label, message: String(e.message || e) });
      }
    }
    send('done', { count: usedTitles.length, batch: batchId });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});


/* ---------- arena：多模型同题写，跨模型裁判，选底稿再嫁接 ---------- */

const ARENA_RUBRIC = [
  { id: 'R1', name: '主标题', desc: '问句、不超过 15 字、不与同题稿近似' },
  { id: 'R2', name: '摘要', desc: '不超过 56 字、先结论、承接用户当下情绪' },
  { id: 'R3', name: '四角', desc: '各不超过 4 字、与主标题口径一致' },
  { id: 'R4', name: '三层楼', desc: '标题句式固定，楼层三每条带数据来源' },
  { id: 'R5', name: '圈层口径', desc: '与锁定圈层匹配，行动卡可执行且不越权承诺' },
  { id: 'R6', name: '合规', desc: '数字可溯源、无禁用词、风险提示原文' },
];

function judgeMessages(baseInput, candidates, facts, riskType) {
  const system = `你是留存素材评审。只按 rubric 打分，不做改写。候选稿的分数要能区分真实差距，不要全部同分。`;
  const user = `【锁定决策】
圈层：${baseInput.circle}
板块：${baseInput.sector}
主诉求：${baseInput.ask}
标的：${baseInput.target}

【rubric】
${ARENA_RUBRIC.map((r) => `${r.id} ${r.name}：${r.desc}`).join('\n')}

【候选稿】
${candidates.map((c, i) => `--- 候选 ${i}（${c.model}）---\n${JSON.stringify(c.doc, null, 2)}`).join('\n\n')}

【可用素材（判断数字是否编造）】
${facts}

输出 JSON：
{"scores":[{"index":0,"criteria":{"R1":8,"R2":9,"R3":8,"R4":9,"R5":8,"R6":9},"total":51,"comment":"一句话"}],"base":0,"grafts":[{"from":1,"what":"值得移植的具体内容"}],"reason":"选这个底稿的理由"}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function graftMessages(baseInput, baseDoc, grafts, facts, riskType, riskPreset) {
  const system = `你是留存素材主编。以底稿为主干，只把嫁接项折进来，保持全篇一个口径。不新增数字，风险提示逐字保留。`;
  const user = `【锁定决策】
圈层：${baseInput.circle}
板块：${baseInput.sector}
主诉求：${baseInput.ask}

【底稿】
${JSON.stringify(baseDoc, null, 2)}

【从其它候选移植的内容】
${grafts && grafts.length ? grafts.map((g) => `- 来自候选 ${g.from}：${g.what}`).join('\n') : '（无）'}

【可用素材（数字只能来自这里）】
${facts}

【风险提示（逐字保留）】
${riskPreset}

输出嫁接后的完整 JSON，不要解释，不要 markdown 代码块。`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

app.post('/api/arena', async (req, res) => {
  const body = req.body || {};
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event, data) => res.write('data: ' + JSON.stringify({ event, data }) + '\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);

  try {
    const locked = body.locked || {};
    const missing = ['circle', 'sector', 'ask'].filter((k) => !String(locked[k] || '').trim());
    if (missing.length) throw new Error('前置决策未锁定：' + missing.join('、'));
    const models = (body.models || []).filter(Boolean);
    if (!models.length) throw new Error('请至少勾选一个文本模型');

    const judgeModel = String(body.judgeModel || '').trim() || models[models.length - 1];
    const candidateModels = models.length > 2 ? models.filter((m) => m !== judgeModel) : models;

    send('progress', { label: '正在从 Wind 取数' });
    const { facts } = await collectFacts(body);
    send('facts', { facts });

    const baseInput = {
      target: body.target, product: body.product || '',
      circle: locked.circle, sector: locked.sector, ask: locked.ask,
      riskType: body.riskType || 'index', actionHint: body.actionHint || '',
    };
    const batchId = 'arena-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
    const extra = `本次是多模型同题竞技：请写出一套完整底稿。\n${lockedText(baseInput)}`;
    const messages = buildMessages(Object.assign({}, baseInput, { extra }), template);

    send('progress', { label: `正在并行生成 ${candidateModels.length} 份候选稿` });
    const candidates = [];
    await Promise.all(candidateModels.map(async (m, i) => {
      try {
        const r = await callText(body.baseUrl, body.apiKey, [m], messages, 0.8);
        const doc = parseJsonLoose(r.content);
        const file = saveArtifact(batchId, 'candidate-' + (i + 1), doc, { model: m, stage: 'candidate' });
        const result = checkFile(file, { riskType: baseInput.riskType, facts, template });
        candidates[i] = { index: i, model: m, doc, path: file, result };
        send('candidate', { index: i, model: m, doc, path: path.relative(ROOT, file), evidence: { ok: result.ok, failures: result.failures } });
      } catch (e) {
        send('candidateError', { index: i, model: m, message: String(e.message || e) });
      }
    }));

    const alive = candidates.filter(Boolean);
    if (!alive.length) throw new Error('所有候选稿都生成失败');

    send('progress', { label: `正在由 ${judgeModel} 交叉评审` });
    let verdict = null;
    try {
      const vr = await callText(body.baseUrl, body.apiKey, [judgeModel], judgeMessages(baseInput, alive, facts, baseInput.riskType), 0.2);
      verdict = parseJsonLoose(vr.content);
    } catch (e) {
      verdict = { scores: [], base: 0, grafts: [], reason: '裁判调用失败：' + String(e.message || e) };
    }
    const scores = Array.isArray(verdict.scores) ? verdict.scores : [];
    const baseIdx = Number(verdict.base);
    const base = alive.find((c) => c.index === baseIdx) || alive[0];
    send('judged', { scores, base: base.index, grafts: verdict.grafts || [], reason: verdict.reason || '', judgeModel });

    send('progress', { label: '正在把落选稿的强项嫁接进底稿' });
    const grafts = Array.isArray(verdict.grafts) ? verdict.grafts : [];
    const riskPreset = RISK_PRESETS[baseInput.riskType] || RISK_PRESETS.index;
    const gm = graftMessages(baseInput, base.doc, grafts, facts, baseInput.riskType, riskPreset);
    let finalDoc;
    try {
      const gr = await callText(body.baseUrl, body.apiKey, [base.model].concat(models), gm, 0.4);
      finalDoc = parseJsonLoose(gr.content);
    } catch (e) {
      finalDoc = base.doc;
      send('graftError', { message: '嫁接失败，直接采用底稿：' + String(e.message || e) });
    }

    let file = saveArtifact(batchId, 'final', finalDoc, { model: base.model, stage: 'graft' });
    let result = checkFile(file, { riskType: baseInput.riskType, facts, template });
    let repairs = 0;
    while (!result.ok && repairs < 2) {
      repairs++;
      const rr = await callText(body.baseUrl, body.apiKey, [base.model].concat(models),
        repairMessages(finalDoc, result, baseInput.riskType, facts, template), 0.3);
      finalDoc = parseJsonLoose(rr.content);
      file = saveArtifact(batchId, 'final', finalDoc, { model: base.model, stage: 'repair-' + repairs });
      result = checkFile(file, { riskType: baseInput.riskType, facts, template });
    }

    send('final', {
      doc: finalDoc, model: base.model, base: base.index, repairs,
      scores, grafts, reason: verdict.reason || '',
      path: path.relative(ROOT, file),
      evidence: { ok: result.ok, text: result.text, failures: result.failures },
    });
    send('done', { batch: batchId });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

/* ---------- swarm：分片批量，每个 worker 写独立文件，只回路径 ---------- */

function parseBatchItems(body) {
  if (Array.isArray(body.items) && body.items.length) return body.items;
  const lines = String(body.lines || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.map((line) => {
    const p = line.split(/[|｜]/).map((s) => s.trim());
    return { target: p[0], sector: p[1] || '', circle: p[2] || '', ask: p[3] || '', product: p[4] || '' };
  });
}

app.post('/api/batch', async (req, res) => {
  const body = req.body || {};
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event, data) => res.write('data: ' + JSON.stringify({ event, data }) + '\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);

  try {
    const items = parseBatchItems(body);
    if (!items.length) throw new Error('没有可执行的分片');
    const models = (body.models || []).filter(Boolean);
    if (!models.length) throw new Error('请至少勾选一个文本模型');

    const batchId = safeId(body.batchId || ('batch-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex')));
    const concurrency = Math.max(1, Math.min(4, Number(body.concurrency) || 2));
    const factsCache = {};
    let cursor = 0;
    let finished = 0;

    send('start', { total: items.length, batch: batchId, concurrency });

    async function worker(model) {
      while (cursor < items.length) {
        const i = cursor++;
        const it = items[i] || {};
        const target = String(it.target || '').trim();
        const circle = String(it.circle || body.circle || '').trim();
        const sector = String(it.sector || body.sector || '').trim();
        const ask = String(it.ask || body.ask || '').trim();
        if (!target || !circle || !sector || !ask) {
          finished++;
          send('item', { index: i, key: target || 'item-' + i, status: 'error', error: '分片缺少标的/板块/圈层/主诉求', finished, total: items.length });
          continue;
        }
        const slug = slugify([target, sector, circle].join('-'));
        try {
          if (!factsCache[target]) factsCache[target] = await collectFacts(Object.assign({}, body, { target, windcode: it.windcode || body.windcode }));
          const facts = factsCache[target].facts;
          const baseInput = {
            target, product: it.product || '', circle, sector, ask,
            riskType: it.riskType || body.riskType || 'index', actionHint: it.actionHint || body.actionHint || '',
          };
          const extra = `本次是批量生产中的一个分片，只写这一套。\n${lockedText(baseInput)}`;
          const messages = buildMessages(Object.assign({}, baseInput, { extra }), template);
          const g = await generateValidated({
            baseUrl: body.baseUrl, apiKey: body.apiKey, models: [model],
            messages, riskType: baseInput.riskType, facts, template,
            batchId, slug, temperature: 0.75,
          });
          finished++;
          send('item', {
            index: i, key: target, slug, model, repairs: g.repairs,
            path: path.relative(ROOT, g.path),
            status: g.result.ok ? 'pass' : 'fail',
            failures: g.result.failures,
            finished, total: items.length,
          });
        } catch (e) {
          finished++;
          send('item', { index: i, key: target || 'item-' + i, status: 'error', error: String(e.message || e), finished, total: items.length });
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, (_, k) => worker(models[k % models.length])));
    send('done', { batch: batchId, total: items.length });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

// 批量结果清单：只读目录
app.get('/api/batch/:id', (req, res) => {
  try {
    const dir = path.join(RUNS_DIR, safeId(req.params.id));
    if (!fs.existsSync(dir)) throw new Error('批次不存在');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    const list = files.map((f) => {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      return {
        slug: f.replace(/\.json$/, ''),
        mainTitle: (j.doc || {}).mainTitle || '',
        model: (j.meta || {}).model || '',
        savedAt: (j.meta || {}).savedAt || '',
      };
    });
    res.json({ ok: true, batch: req.params.id, items: list });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 读取单个产物 + 只读校验
app.get('/api/run/:batch/:slug', (req, res) => {
  try {
    const j = readArtifact(req.params.batch, req.params.slug);
    const result = check(j.doc, { artifact: runPath(req.params.batch, req.params.slug) });
    res.json({ ok: true, doc: j.doc, meta: j.meta, evidence: { ok: result.ok, text: result.text, rows: result.rows } });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 只读校验入口：传 doc，或传 {batch, slug} 让它自己去读文件
app.post('/api/evidence', (req, res) => {
  try {
    const b = req.body || {};
    const template = getBodyTemplate(b);
    if (b.batch && b.slug) {
      const j = readArtifact(b.batch, b.slug);
      const r = check(j.doc, { riskType: b.riskType, facts: b.facts, artifact: runPath(b.batch, b.slug), template });
      return res.json({ ok: true, evidence: { ok: r.ok, text: r.text, rows: r.rows, failures: r.failures } });
    }
    const r = check(b.doc || {}, { riskType: b.riskType, facts: b.facts, template });
    res.json({ ok: true, evidence: { ok: r.ok, text: r.text, rows: r.rows, failures: r.failures } });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});


// 图片生成并落盘
app.post('/api/image', async (req, res) => {
  const { baseUrl, apiKey, model, prompt, size } = req.body || {};
  if (!prompt) return res.status(400).json({ ok: false, error: '缺少图片提示词' });
  const base = normBase(baseUrl);
  const headers = authHeaders(apiKey);
  const bodyBase = { model, prompt, n: 1 };
  if (size) bodyBase.size = size;

  let data = null;
  let lastErr = null;
  const variants = [
    { ...bodyBase, response_format: 'b64_json' },
    bodyBase,
  ];
  for (const variant of variants) {
    try {
      data = await requestAny(base, '/images/generations', {
        method: 'POST',
        headers,
        body: JSON.stringify(variant),
      });
      if (data?.data?.length) break;
      data = null;
    } catch (e) {
      lastErr = e;
      data = null;
    }
  }
  if (!data) return res.status(400).json({ ok: false, error: String((lastErr && lastErr.message) || '图片生成失败') });

  try {
    const item = data.data[0];
    let buf = null;
    if (item.b64_json) {
      buf = Buffer.from(item.b64_json, 'base64');
    } else if (item.url) {
      if (item.url.startsWith('data:')) {
        buf = Buffer.from(item.url.split(',')[1], 'base64');
      } else {
        const r = await fetch(item.url);
        if (!r.ok) throw new Error('下载图片失败 HTTP ' + r.status);
        buf = Buffer.from(await r.arrayBuffer());
      }
    }
    if (!buf) throw new Error('返回中没有图片数据');
    const name = crypto.randomUUID() + '.png';
    fs.writeFileSync(path.join(GEN_DIR, name), buf);
    res.json({ ok: true, url: '/generated/' + name });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 模板库：盘点索引 + 内置示例兼容字段
app.get('/api/templates', (req, res) => {
  try {
    res.json({
      ok: true,
      templates: TPL.listTemplates(),
      circles: TPL.CIRCLES,
      examples: EXAMPLES,
      riskPresets: RISK_PRESETS,
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 导入解析：粘贴文本或上传 docx（base64），只返回草稿，不落盘
app.post('/api/templates/import', async (req, res) => {
  try {
    const b = req.body || {};
    let text = String(b.text || '');
    if (b.dataBase64) {
      const buf = Buffer.from(String(b.dataBase64).replace(/^data:[^,]+,/, ''), 'base64');
      if (/\.docx$/i.test(b.filename || '')) text = await TPL.parseDocxBuffer(buf);
      else text = buf.toString('utf8');
    }
    if (!text.trim()) throw new Error('没有可解析的内容');
    const parsed = TPL.parseSource(text);
    res.json({ ok: true, draft: parsed.draft, warnings: parsed.warnings, raw: parsed.raw, doc: parsed.doc });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 导出全部模板包
app.get('/api/templates/export', (req, res) => {
  try {
    const templates = TPL.listTemplates().map((t) => TPL.getTemplate(t.id, { withExamples: true }));
    const pack = { kind: 'retention-template-pack', exportedAt: new Date().toISOString(), templates };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="templates-pack.json"');
    res.send(JSON.stringify(pack, null, 2));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 导入模板包
app.post('/api/templates/import-package', (req, res) => {
  try {
    const pack = req.body || {};
    const list = Array.isArray(pack) ? pack : (pack.templates || []);
    if (!list.length) throw new Error('模板包里没有模板');
    const saved = list.map((t) => {
      const tpl = TPL.saveTemplate(t.id, t, { force: true });
      (Array.isArray(t.examples) ? t.examples : []).forEach((ex) => {
        try { TPL.addExample(tpl.id, ex); } catch (e) { /* 单篇示例损坏时跳过 */ }
      });
      return TPL.getTemplate(tpl.id);
    });
    res.json({ ok: true, imported: saved.length, templates: saved });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 模板体检：传完整模板或 {id}
app.post('/api/templates/validate', (req, res) => {
  try {
    const b = req.body || {};
    const tpl = b.template || (b.id ? TPL.getTemplate(b.id) : null);
    if (!tpl) throw new Error('缺少模板');
    const v = TPL.validateTemplate(tpl);
    res.json({ ok: true, evidence: v });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/templates/:id', (req, res) => {
  try {
    const tpl = TPL.getTemplate(req.params.id, { withExamples: true });
    if (!tpl) throw new Error('模板不存在');
    res.json({ ok: true, template: tpl, evidence: TPL.validateTemplate(tpl) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/templates', (req, res) => {
  try {
    const body = req.body || {};
    const id = TPL.safeId(body.id || body.name || 'template');
    if (TPL.getTemplate(id)) throw new Error('模板 ID 已存在：' + id);
    if (!body.name || !body.target) throw new Error('请至少填写产品名与标的');
    if (body.status === 'ready') {
      const v = TPL.validateTemplate(body);
      if (!v.ok) return res.status(400).json({ ok: false, error: '模板体检未通过，不能设为已入库', evidence: v });
    }
    const tpl = TPL.saveTemplate(id, body);
    res.json({ ok: true, template: tpl, evidence: TPL.validateTemplate(tpl) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.put('/api/templates/:id', (req, res) => {
  try {
    const body = req.body || {};
    const existing = TPL.getTemplate(req.params.id);
    if (!existing) throw new Error('模板不存在');
    if (body.status === 'ready') {
      const v = TPL.validateTemplate(Object.assign({}, existing, body));
      if (!v.ok) return res.status(400).json({ ok: false, error: '模板体检未通过，不能设为已入库', evidence: v });
    }
    const tpl = TPL.saveTemplate(req.params.id, body, { version: body.version });
    res.json({ ok: true, template: tpl, evidence: TPL.validateTemplate(tpl) });
  } catch (e) {
    res.status(e.code === 'VERSION_CONFLICT' ? 409 : 400).json({ ok: false, error: String(e.message || e) });
  }
});

app.delete('/api/templates/:id', (req, res) => {
  try {
    res.json({ ok: true, template: TPL.archiveTemplate(req.params.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/templates/:id/versions', (req, res) => {
  try {
    res.json({ ok: true, versions: TPL.listVersions(req.params.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/templates/:id/rollback', (req, res) => {
  try {
    const version = Number((req.body || {}).version);
    if (!version) throw new Error('缺少版本号');
    const tpl = TPL.rollbackTemplate(req.params.id, version);
    res.json({ ok: true, template: tpl, evidence: TPL.validateTemplate(tpl) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/templates/:id/examples', (req, res) => {
  try {
    res.json({ ok: true, examples: TPL.listExamples(req.params.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/templates/:id/examples', (req, res) => {
  try {
    const added = TPL.addExample(req.params.id, req.body || {});
    const tpl = TPL.getTemplate(req.params.id, { withExamples: true });
    res.json({ ok: true, added, template: tpl, evidence: TPL.validateTemplate(tpl) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 本次导入涉及的图片（供「确认入库」弹窗展示，默认全选）
function draftCandidates(draft) {
  const list = [];
  let n = 0;
  ((draft && draft.sections) || []).forEach((sec) => {
    ((sec && sec.blocks) || []).forEach((block) => {
      if (block.type !== 'image' || !block.image) return;
      n += 1;
      list.push({
        md5: block.image,
        ext: block.ext || 'png',
        product: draft.product || '未分类',
        date: draft.date || '',
        position: (sec.label || '底稿') + ' · 图' + n,
      });
    });
  });
  return list;
}

// 首购底稿归档：列表 + 图片素材区
app.get('/api/firstbuy', (req, res) => {
  try {
    res.json({ ok: true, drafts: FB.listDrafts(), images: FB.listImages(), sections: FB.SECTION_DEFS });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 上传 docx，自动按文段归档 + 图片去重入库
app.post('/api/firstbuy/import', async (req, res) => {
  try {
    const b = req.body || {};
    const result = await FB.importDraft({ dataBase64: b.dataBase64, filename: b.filename });
    res.json({ ok: true, draft: result.draft, warnings: result.warnings, candidates: draftCandidates(result.draft) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/firstbuy/images', (req, res) => {
  try {
    res.json({ ok: true, images: FB.listImages() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/firstbuy/image/:md5', (req, res) => {
  try {
    const found = FB.getImage(req.params.md5);
    if (!found) throw new Error('图片不存在');
    res.setHeader('Content-Type', 'image/' + (found.record.ext === 'jpg' ? 'jpeg' : found.record.ext));
    res.sendFile(found.file);
  } catch (e) {
    res.status(404).json({ ok: false, error: String(e.message || e) });
  }
});

// 删除图片素材：同时从所有引用它的底稿中移除
app.delete('/api/firstbuy/image/:md5', (req, res) => {
  try {
    res.json(FB.deleteImage(req.params.md5));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/firstbuy/:id', (req, res) => {
  try {
    const draft = FB.getDraft(req.params.id);
    if (!draft) throw new Error('底稿不存在');
    res.json({ ok: true, draft });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.delete('/api/firstbuy/:id', (req, res) => {
  try {
    res.json(FB.deleteDraft(req.params.id));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 留存底稿归档：列表 + 图片素材区（与首购相互独立）
app.get('/api/chiying', (req, res) => {
  try {
    res.json({ ok: true, drafts: CY.listDrafts(), images: CY.listImages(), sections: CY.SECTION_DEFS });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 上传 docx，自动按文段归档 + 图片去重入库
app.post('/api/chiying/import', async (req, res) => {
  try {
    const b = req.body || {};
    const result = await CY.importDraft({ dataBase64: b.dataBase64, filename: b.filename });
    res.json({ ok: true, draft: result.draft, warnings: result.warnings, candidates: draftCandidates(result.draft) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/chiying/images', (req, res) => {
  try {
    res.json({ ok: true, images: CY.listImages() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/chiying/image/:md5', (req, res) => {
  try {
    const found = CY.getImage(req.params.md5);
    if (!found) throw new Error('图片不存在');
    res.setHeader('Content-Type', 'image/' + (found.record.ext === 'jpg' ? 'jpeg' : found.record.ext));
    res.sendFile(found.file);
  } catch (e) {
    res.status(404).json({ ok: false, error: String(e.message || e) });
  }
});

// 删除图片素材：同时从所有引用它的底稿中移除
app.delete('/api/chiying/image/:md5', (req, res) => {
  try {
    res.json(CY.deleteImage(req.params.md5));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 产品矢量图素材：渲染底图时固定使用；每个产品可更换，科创默认使用内置矢量图
app.get('/api/chiying/vector/resolve', (req, res) => {
  try {
    const draftId = String((req.query && req.query.draftId) || '').trim();
    if (draftId) {
      const draft = CY.getDraft(draftId);
      if (!draft) return res.status(404).json({ ok: false, error: '底稿不存在' });
      const info = CY.getDraftVectorInfo(draft);
      return res.json({ ok: true, key: info.key, productId: info.productId, productName: info.productName, vector: info.vector });
    }
    const productId = String((req.query && req.query.productId) || '').trim();
    if (!productId) return res.status(400).json({ ok: false, error: '缺少底稿或产品参数' });
    const info = CY.getDraftVectorInfo(null, productId);
    return res.json({ ok: true, key: info.key, productId: info.productId, productName: info.productName, vector: info.vector });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/chiying/vector/:key/image', (req, res) => {
  try {
    const found = CY.getVectorFile(req.params.key);
    if (!found) return res.status(404).json({ ok: false, error: '该产品还没有设置矢量图' });
    res.setHeader('Content-Type', found.contentType || 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(found.file);
  } catch (e) {
    res.status(404).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/chiying/vector', (req, res) => {
  try {
    const b = req.body || {};
    const result = CY.saveVector({ draftId: b.draftId, productId: b.productId, dataBase64: b.dataBase64, filename: b.filename });
    res.json(Object.assign({ ok: true }, result));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.delete('/api/chiying/vector', (req, res) => {
  try {
    const b = req.body || {};
    const q = req.query || {};
    const result = CY.resetVector({ draftId: b.draftId || q.draftId || '', productId: b.productId || q.productId || '' });
    res.json(Object.assign({ ok: true }, result));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 留存底稿「底图」：自动选取 近况分析/后市展望/看好理由 等文段渲染的长图，存在该底稿里
app.get('/api/chiying/:id/baseimage', (req, res) => {
  try {
    const found = CY.getBaseImage(req.params.id);
    if (!found) return res.status(404).json({ ok: false, error: '该底稿还没有生成底图' });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(found.file);
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/chiying/:id/baseimage', (req, res) => {
  try {
    const result = CY.saveBaseImage(req.params.id, req.body || {});
    res.json({
      ok: true,
      draft: result.draft,
      baseImage: Object.assign({ url: '/api/chiying/' + encodeURIComponent(result.draft.id) + '/baseimage' }, result.baseImage),
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/chiying/:id', (req, res) => {
  try {
    const draft = CY.getDraft(req.params.id);
    if (!draft) throw new Error('底稿不存在');
    let vector = null;
    try { vector = CY.getDraftVectorInfo(draft); } catch (e2) { vector = null; }
    res.json({ ok: true, draft, vector });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.delete('/api/chiying/:id', (req, res) => {
  try {
    res.json(CY.deleteDraft(req.params.id));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

/* ---------- 全局图片素材库（留存/首购/拦截/异动共用） ---------- */

app.get('/api/assets', (req, res) => {
  try {
    const q = req.query || {};
    const meta = {
      products: AT.products(),
      sources: AT.SOURCES,
      origins: AT.ORIGINS,
      styles: AT.STYLES,
      contentTypes: AT.CONTENT_TYPES,
    };
    // 传了 page / pageSize 就走分页（素材库网格），否则保持旧的全量返回
    if (q.page === undefined && q.pageSize === undefined) {
      res.json(Object.assign({ ok: true, assets: AT.listAssets(q) }, meta));
      return;
    }
    res.json(Object.assign({ ok: true }, meta, AT.pageAssets(q)));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 单张完整记录（列表是轻量字段，详情才带 editable 画布）
app.get('/api/assets/item', (req, res) => {
  try {
    const rec = AT.getAsset(String((req.query || {}).id || ''));
    if (!rec) throw new Error('素材不存在');
    res.json({ ok: true, asset: AT.publicRecord(rec) });
  } catch (e) {
    res.status(404).json({ ok: false, error: String(e.message || e) });
  }
});

// 缩略图：本机没有就按原图现场生成，再不行回落到原图
app.get('/api/assets/thumb/:id', async (req, res) => {
  try {
    const rec = AT.getAsset(req.params.id);
    if (!rec) throw new Error('素材不存在');
    const thumb = await AT.ensureThumb(rec);
    if (thumb) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(path.resolve(String(thumb)));
      return;
    }
    const file = AT.getFilePath(rec) || await AT.ensureFile(rec);
    if (!file) throw new Error('素材文件不在本机');
    res.setHeader('Content-Type', AT.mimeOf(rec.ext));
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.resolve(String(file)));
  } catch (e) {
    res.status(404).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/assets/file/:id', async (req, res) => {
  try {
    const rec = AT.getAsset(req.params.id);
    if (!rec) throw new Error('素材不存在');
    // 别的机器建的素材本机可能还没有原图：按需从云端补一张
    const file = AT.getFilePath(rec) || await AT.ensureFile(rec);
    if (!file) throw new Error('素材文件不在本机，请检查云同步');
    res.setHeader('Content-Type', AT.mimeOf(rec.ext));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    // 兜底转绝对路径：数据目录配成相对路径时 sendFile 会直接抛错，素材全线 404
    res.sendFile(path.resolve(String(file)));
  } catch (e) {
    res.status(404).json({ ok: false, error: String(e.message || e) });
  }
});

// 手动上传（通用素材区 / 裁切、改尺寸、AI 结果保存）
app.post('/api/assets/upload', async (req, res) => {
  try {
    const b = req.body || {};
    const dataUrl = String(b.dataBase64 || '');
    const m = /^data:[^;,]*;base64,(.+)$/i.exec(dataUrl);
    if (!m) throw new Error('缺少图片数据');
    const raw = Buffer.from(m[1], 'base64');
    // 服务端校验真实格式 + 超大图等比缩小，客户端上报的 ext/mime 不采信
    const norm = await AT.normalizeUpload(raw);
    const saved = AT.addBuffer(norm.buffer, Object.assign({}, b.meta || {}, {
      ext: norm.ext,
      width: norm.width,
      height: norm.height,
    }));
    res.json({ ok: true, asset: saved.record, created: saved.created, resized: norm.resized });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 从留存/首购模块按 md5 复制进全局库
app.post('/api/assets/import', (req, res) => {
  try {
    const b = req.body || {};
    const list = AT.importFromModule(String(b.source || ''), Array.isArray(b.items) ? b.items : []);
    res.json({ ok: true, imported: list.length, assets: list });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.patch('/api/assets/:id', (req, res) => {
  try {
    res.json({ ok: true, asset: AT.updateAsset(req.params.id, req.body || {}) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 批量：update（改产品/样式/类型/标签）、delete（移入回收站）、restore、purge（彻底删除）
app.post('/api/assets/batch', (req, res) => {
  try {
    const b = req.body || {};
    const ids = Array.isArray(b.ids) ? b.ids : [];
    const action = String(b.action || 'update');
    if (action === 'update') {
      res.json(Object.assign({ ok: true }, AT.batchUpdate(ids, b.patch || {})));
      return;
    }
    res.json(Object.assign({ ok: true }, AT.batchAction(action, ids)));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 引用检查：这张图被哪些长图/模板用着（删除前提示）
app.get('/api/assets/refs', (req, res) => {
  try {
    res.json({ ok: true, refs: AT.referencesOf(String((req.query || {}).id || '')) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 批量下载：选中的原图打包成 zip
app.post('/api/assets/download', async (req, res) => {
  try {
    const b = req.body || {};
    const out = await AT.zipAssets(Array.isArray(b.ids) ? b.ids : []);
    const name = '素材-' + new Date().toISOString().slice(0, 10) + '.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="assets.zip"; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(out.buffer);
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 软删除：默认进回收站；?purge=1 彻底删除
app.delete('/api/assets/:id', (req, res) => {
  try {
    const purge = String((req.query || {}).purge || '') === '1';
    if (purge) {
      res.json(Object.assign({ ok: true }, AT.purgeAsset(req.params.id)));
      return;
    }
    res.json({ ok: true, asset: AT.softDeleteAsset(req.params.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/assets/:id/restore', (req, res) => {
  try {
    res.json({ ok: true, asset: AT.restoreAsset(req.params.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

/* ---------- PS 画布（工程 / 资产 / 缩略图） ---------- */

app.get('/api/pscanvas/projects', (req, res) => {
  try {
    res.json({ ok: true, list: PSCV.listProjects() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

app.get('/api/pscanvas/project', (req, res) => {
  try {
    const item = PSCV.getProject(String((req.query || {}).id || ''));
    res.json({ ok: true, project: item });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/pscanvas/project', (req, res) => {
  try {
    res.json({ ok: true, project: PSCV.saveProject(req.body || {}) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/pscanvas/projects/rename', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, project: PSCV.renameProject(b.id, b.name) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/pscanvas/projects/duplicate', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, project: PSCV.duplicateProject(b.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/pscanvas/projects/delete', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, removed: PSCV.deleteProject(b.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/pscanvas/thumb/:id', (req, res) => {
  const file = PSCV.thumbPath(req.params.id);
  if (!file) {
    res.status(404).json({ ok: false, error: '缩略图不存在' });
    return;
  }
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(file);
});

app.post('/api/pscanvas/asset', (req, res) => {
  try {
    res.json(PSCV.saveAsset(req.body || {}));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/pscanvas/asset/:name', (req, res) => {
  const hit = PSCV.assetPath(req.params.name);
  if (!hit) {
    res.status(404).json({ ok: false, error: '素材不存在' });
    return;
  }
  res.setHeader('Content-Type', hit.mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(hit.file);
});
/* ---------- 拼版画布（工程 / 模板 / 版本 / 二维码） ---------- */

app.get('/api/canvas/projects', (req, res) => {
  try {
    res.json({ ok: true, list: CV.listProjects() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

app.get('/api/canvas/project', (req, res) => {
  try {
    const item = CV.getProject(String((req.query || {}).id || ''));
    res.json({ ok: true, project: item });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/projects', (req, res) => {
  try {
    res.json({ ok: true, project: CV.saveProject(req.body || {}) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/projects/rename', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, project: CV.renameProject(b.id, b.name) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/projects/duplicate', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, project: CV.duplicateProject(b.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/projects/delete', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, removed: CV.deleteProject(b.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/canvas/thumb/:id', (req, res) => {
  const file = CV.thumbPath(req.params.id);
  if (!file) {
    res.status(404).json({ ok: false, error: '缩略图不存在' });
    return;
  }
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(file);
});

app.get('/api/canvas/templates', (req, res) => {
  try {
    res.json({ ok: true, list: CV.listTemplates() });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

app.get('/api/canvas/template', (req, res) => {
  try {
    const item = CV.getTemplate(String((req.query || {}).id || ''));
    res.json({ ok: true, template: item });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/templates', (req, res) => {
  try {
    res.json({ ok: true, template: CV.saveTemplate(req.body || {}) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/templates/rename', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, template: CV.renameTemplate(b.id, b.name) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/templates/delete', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, removed: CV.deleteTemplate(b.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/versions', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, result: CV.saveVersion(b.id, b) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/canvas/versions', (req, res) => {
  try {
    res.json({ ok: true, list: CV.listVersions(String((req.query || {}).id || '')) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e), list: [] });
  }
});

app.post('/api/canvas/versions/restore', (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, version: CV.getVersion(b.id, b.at) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/canvas/qrcode', async (req, res) => {
  try {
    const b = req.body || {};
    res.json({ ok: true, dataUrl: await CV.qrcodeDataUrl(b.text, b.size) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

/* ---------- 组件素材库（可编辑组件 / 整层版式，跨模块复用） ---------- */

// 素材库里的组件单独抓数：按传入的 item 包成 { floors:[{ blocks:[] }] } 后走同一套 runBinds，
// 结果不落盘，直接把改写过的 blocks 还给前端，由素材库写回自己的草稿。
function libItemDoc(item) {
  const it = item || {};
  if (it.kind === 'floor') {
    return {
      floors: [{
        id: 'lib-floor', tpl: it.shell || 'floor-card', preset: it.preset || '',
        freq: 'mid', lock: false,
        blocks: (it.blocks || []).map((b, i) => ({
          id: b.id || ('lib-b-' + i),
          tpl: b.tpl,
          span: b.span || 100,
          content: b.content || {},
          bind: b.bind || {},
          style: b.style || {}
        }))
      }]
    };
  }
  return {
    floors: [{
      id: 'lib-floor', tpl: 'floor-plain', preset: '', freq: 'mid', lock: false,
      blocks: [{
        id: '__solo',
        tpl: it.tpl,
        span: it.span || 100,
        content: it.content || {},
        bind: it.bind || {},
        style: it.style || {}
      }]
    }]
  };
}

app.post('/api/complib/wind/binds', async (req, res) => {
  const b = req.body || {};
  try {
    if (!b.item) throw new Error('缺少组件数据');
    const work = libItemDoc(b.item);
    const run = await PW.runBinds(work, { blockIds: b.blockIds });
    const tableRun = await PW.runTableBinds(work, { blockIds: b.blockIds });
    res.json({
      ok: true,
      total: run.total + tableRun.total,
      okFields: run.ok + tableRun.ok,
      failed: run.failed + tableRun.failed,
      changed: run.changed + tableRun.changed,
      changes: run.changes.concat(tableRun.changes),
      results: run.results.concat(tableRun.results),
      tableBinds: tableRun.results,
      blocks: work.floors[0].blocks
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/complib', (req, res) => {
  try {
    res.json({
      ok: true,
      items: CL.listComplib(req.query || {}),
      groups: CL.groupMap(),
      sources: CL.SOURCES,
      counts: CL.countByGroup(),
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 组件分类：组件库自己新建 / 删除，不写死
app.post('/api/complib/groups', (req, res) => {
  try {
    res.json(CL.addGroup((req.body || {}).label));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.delete('/api/complib/groups/:label', (req, res) => {
  try {
    res.json(CL.removeGroup(decodeURIComponent(req.params.label || '')));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/complib', (req, res) => {
  try {
    const saved = CL.createComplib(req.body || {});
    res.json({ ok: true, item: saved.record, created: saved.created });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/complib/import', (req, res) => {
  try {
    const b = req.body || {};
    const list = CL.importMany(Array.isArray(b.items) ? b.items : []);
    res.json({ ok: true, imported: list.length, items: list });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 图片（前端 AI 解析结果）→ 可编辑组件草稿：不落库，交给前端继续改颜色 / 字体 / 绑 Wind
app.post('/api/complib/from-image', (req, res) => {
  try {
    const b = req.body || {};
    const item = CL.editableToItem(b.editable, {
      name: b.name || '',
      tags: Array.isArray(b.tags) ? b.tags : [],
      note: b.note || '',
      from: b.from || {},
      asBlock: true
    });
    if (!item) {
      res.status(400).json({ ok: false, error: '没有识别到可用的图表或文字内容' });
      return;
    }
    res.json({ ok: true, item });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 图片素材（editable）→ 组件：chart 转单个图表组件，canvas 转整层版式
app.post('/api/complib/from-asset', (req, res) => {
  try {
    const b = req.body || {};
    const ids = Array.isArray(b.assetIds) ? b.assetIds : (b.assetId ? [b.assetId] : []);
    const out = [];
    const skipped = [];
    ids.forEach((assetId) => {
      const asset = AT.getAsset(assetId);
      if (!asset) { skipped.push({ assetId, reason: '素材不存在' }); return; }
      const item = CL.editableToItem(asset.editable, {
        name: b.name || asset.product || '',
        tags: [asset.product, asset.position].filter(Boolean),
        note: b.note || '',
        from: { assetId: asset.id, url: '/api/assets/file/' + encodeURIComponent(asset.id) },
      });
      if (!item) { skipped.push({ assetId, reason: '这张图还没有可编辑图层' }); return; }
      try { out.push(CL.createComplib(item).record); }
      catch (e) { skipped.push({ assetId, reason: String(e.message || e) }); }
    });
    res.json({ ok: true, imported: out.length, items: out, skipped });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/complib/:id', (req, res) => {
  try {
    const item = CL.getComplib(req.params.id);
    if (!item) throw new Error('组件不存在');
    res.json({ ok: true, item });
  } catch (e) {
    res.status(404).json({ ok: false, error: String(e.message || e) });
  }
});

app.put('/api/complib/:id', (req, res) => {
  try {
    const item = CL.updateComplib(req.params.id, req.body || {});
    if (!item) throw new Error('组件不存在');
    res.json({ ok: true, item });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/complib/:id/duplicate', (req, res) => {
  try {
    const b = req.body || {};
    const item = CL.duplicateComplib(req.params.id, b.name);
    if (!item) throw new Error('组件不存在');
    res.json({ ok: true, item });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.delete('/api/complib/:id', (req, res) => {
  try {
    res.json({ ok: CL.deleteComplib(req.params.id) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 组装 messages（前端不持有 prompt 逻辑，便于统一维护）
app.post('/api/prompt', (req, res) => {
  try {
    const body = req.body || {};
    const tpl = getBodyTemplate(body);
    const messages = buildMessages(body, tpl);
    res.json({ ok: true, messages });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 长图自动排版：把 Word 正文（含图片）转成 HTML，前端解析为可编辑图层
app.post('/api/longimg/docx', async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.dataBase64) throw new Error('请上传 .docx 文件');
    const buf = Buffer.from(String(b.dataBase64).replace(/^data:[^,]+,/, ''), 'base64');
    const mammoth = require('mammoth');
    const result = await mammoth.convertToHtml(
      { buffer: buf },
      {
        convertImage: mammoth.images.imgElement((image) =>
          image.read('base64').then((data) => ({
            src: 'data:' + image.contentType + ';base64,' + data,
          }))
        ),
      }
    );
    const warnings = (result.messages || [])
      .filter((m) => m.type === 'warning' || m.type === 'error')
      .map((m) => String(m.message || ''))
      .filter(Boolean);
    res.json({ ok: true, html: String(result.value || ''), warnings });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 合规校验
app.post('/api/validate', (req, res) => {
  res.json({ ok: true, issues: validate(req.body?.doc || {}) });
});

// 导出 docx：可直接传 doc，也可传 {batch, slug} 读落盘产物
app.post('/api/docx', async (req, res) => {
  try {
    const body = req.body || {};
    let doc = body.doc || {};
    if (!body.doc && body.batch && body.slug) doc = readArtifact(body.batch, body.slug).doc || {};
    const buf = await buildDocx(doc, path.join(SRC, 'public'));
    const name = (doc.title || '留存配置底稿').replace(/[\\/:*?"<>|]/g, '_') + '.docx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename="' + encodeURIComponent(name) + '"');
    res.send(buf);
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

/* ---------- 社区 · 社区文章：栏目策略 + AI 归纳 + 生成助手 ---------- */

app.get('/api/community', (req, res) => {
  try {
    res.json({
      ok: true,
      columns: CM.listColumns(),
      articles: CM.listArticles({ columnId: req.query.columnId }),
      scenes: CM.SCENES,
      psychology: CM.PSYCHOLOGY,
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/community/columns', (req, res) => {
  try {
    res.json({ ok: true, column: CM.createColumn(req.body || {}) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.patch('/api/community/columns/:id', (req, res) => {
  try {
    res.json({ ok: true, column: CM.updateColumn(req.params.id, req.body || {}) });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.delete('/api/community/columns/:id', (req, res) => {
  try {
    res.json(CM.deleteColumn(req.params.id));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/api/community/columns/:id/profile', (req, res) => {
  try {
    const column = CM.getColumn(req.params.id);
    if (!column) throw new Error('栏目不存在');
    let profile = CM.getProfile(column.id);
    if (!profile.rebuiltAt && Number(profile.analyzedCount || 0) > 0) profile = CM.rebuildProfile(column.id);
    res.json({
      ok: true,
      column,
      profile,
      ratioDims: CM.RATIO_DIMS,
      ratioPresets: CM.sceneRatios(profile),
      writingRules: String(profile.writingRules || '').trim(),
      formatLine: CM.formatLine(profile),
      lengthManual: !!profile.lengthManual,
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.put('/api/community/columns/:id/length', (req, res) => {
  try {
    const column = CM.getColumn(req.params.id);
    if (!column) throw new Error('栏目不存在');
    const body = req.body || {};
    const profile = CM.setProfileLength(column.id, body.low, body.high);
    res.json({
      ok: true,
      lengthStats: profile.lengthStats,
      lengthManual: !!profile.lengthManual,
      formatLine: CM.formatLine(profile),
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.put('/api/community/columns/:id/rules', (req, res) => {
  try {
    const column = CM.getColumn(req.params.id);
    if (!column) throw new Error('栏目不存在');
    const profile = CM.getProfile(column.id);
    profile.writingRules = CM.normalizeRulesText((req.body || {}).text);
    CM.writeProfile(profile);
    res.json({ ok: true, writingRules: profile.writingRules });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/api/community/columns/:id/rules/rewrite', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  try {
    const column = CM.getColumn(req.params.id);
    if (!column) throw new Error('栏目不存在');
    send('pipeline', {
      nodes: [
        { key: 'read', label: '读取栏目资料与范文' },
        { key: 'write', label: 'AI 按栏目特征重写规则' },
        { key: 'save', label: '写回栏目策略' },
      ],
    });
    send('node', { key: 'read', status: 'running' });
    let profile = CM.getProfile(column.id);
    if (!profile.rebuiltAt && Number(profile.analyzedCount || 0) > 0) profile = CM.rebuildProfile(column.id);
    const sample = CM.pickStyleSample(column, {});
    send('node', {
      key: 'read',
      status: 'done',
      detail: '资料已就绪' + (sample ? ' · 范文《' + sample.title + '》' : ' · 暂无可用范文'),
    });
    send('node', { key: 'write', status: 'running' });
    const r = await callText(body.baseUrl, body.apiKey, body.models, CM.buildRulesMessages(column, profile, sample), 0.3);
    const text = CM.normalizeRulesText(r.content);
    if (!text) throw new Error('模型没有返回可用的规则');
    send('node', { key: 'write', status: 'done', detail: '模型 ' + r.model });
    send('node', { key: 'save', status: 'running' });
    const latest = CM.getProfile(column.id);
    latest.writingRules = text;
    latest.writingRulesAt = new Date().toISOString();
    CM.writeProfile(latest);
    const count = text.split('\n').filter((x) => x.trim()).length;
    send('node', { key: 'save', status: 'done', detail: '已写入 ' + count + ' 条' });
    send('done', { ok: true, writingRules: text });
    close();
  } catch (e) {
    send('error', { message: String(e.message || e) });
    close();
  }
});

app.get('/api/community/articles/:id', (req, res) => {
  try {
    const article = CM.getArticle(req.params.id);
    if (!article) throw new Error('文章不存在');
    res.json({ ok: true, article });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 社区文章正文里保留的 Word 图片
app.get('/api/community/articles/:id/image/:file', (req, res) => {
  try {
    const p = CM.articleImageFile(req.params.id, req.params.file);
    if (!p || !fs.existsSync(p)) return res.status(404).end();
    res.sendFile(p);
  } catch (e) {
    res.status(404).end();
  }
});

app.delete('/api/community/articles/:id', (req, res) => {
  try {
    res.json(CM.deleteArticle(req.params.id));
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 知识库：本地摘句 + 剔除时效性内容 + 读取已完成的 AI 可复用话术总结
app.get('/api/community/knowledge', (req, res) => {
  try {
    const columnId = String(req.query.columnId || '').trim();
    if (!columnId) throw new Error('请先选择栏目');
    const column = CM.getColumn(columnId);
    if (!column) throw new Error('栏目不存在');
    const index = CM.buildKnowledgeIndex(column.id);
    const preview = CM.knowledgeSnippets(column.id, {
      index,
      scene: req.query.scene,
      product: req.query.product,
      material: req.query.material,
      requirement: req.query.requirement,
    });
    res.json({
      ok: true,
      column: { id: column.id, name: column.name },
      categories: CM.KNOWLEDGE_CATEGORIES,
      subjects: CM.KB_SUBJECTS,
      totals: index.totals,
      subjectTotals: index.subjectTotals,
      sceneTotals: index.sceneTotals,
      analyzedCount: index.analyzedCount,
      articleCount: index.articleCount,
      seasonal: index.seasonal,
      ai: CM.getKnowledgeAi(column.id),
      index,
      preview,
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

function sseInit(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event, data) => res.write('data: ' + JSON.stringify({ event, data }) + '\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);
  return { send, close: () => { clearInterval(heartbeat); res.end(); } };
}

// 知识库 AI 总结：把可复用句子抽象成带占位符的话术模板
// 增量策略：上一版结论 + 仅新文章素材；没有新文章时完全不调模型
const communityKbLocks = new Set();

app.post('/api/community/knowledge/summarize', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  let lockId = '';
  try {
    const column = CM.getColumn(body.columnId);
    if (!column) throw new Error('请先选择栏目');
    if (communityKbLocks.has(column.id)) throw new Error('该栏目正在做知识库总结，请勿重复执行');
    communityKbLocks.add(column.id);
    lockId = column.id;

    send('pipeline', {
      nodes: [
        { key: 'collect', label: '本地摘句并剔除时效内容' },
        { key: 'model', label: 'AI 抽象可复用模板' },
        { key: 'save', label: '校验并保存' },
        { key: 'done', label: '返回话术库' },
      ],
    });

    send('node', { key: 'collect', status: 'running' });
    const index = CM.buildKnowledgeIndex(column.id);
    if (!index.totalSentences && !index.seasonal.total) {
      throw new Error('该栏目还没有可分析的正文，请先归档文章并完成分析');
    }
    const prevAi = CM.getKnowledgeAi(column.id);
    const delta = CM.knowledgeAiDelta(index, prevAi);
    send('node', {
      key: 'collect',
      status: 'done',
      detail: delta.mode === 'incremental'
        ? '新增 ' + delta.newCount + ' 篇（累计 ' + index.analyzedCount + ' 篇）/ 本次只喂新文章句子'
        : '解析 ' + index.analyzedCount + ' 篇 / 可直接复用 ' + index.totalSentences
          + ' 条 / 剔除时效性 ' + index.seasonal.total + ' 条（仅用于抽骨架）',
    });

    if (delta.mode === 'none') {
      const kept = (prevAi && prevAi.meta && prevAi.meta.templateCount) || 0;
      send('node', { key: 'model', status: 'done', detail: '没有新文章，跳过模型调用（0 tokens）' });
      send('node', { key: 'save', status: 'done', detail: '沿用上一版 ' + kept + ' 条模板，无需重写' });
      send('node', { key: 'done', status: 'done' });
      send('done', { ok: true, skipped: true, mode: 'none', ai: prevAi, seasonal: index.seasonal });
      return;
    }

    send('node', { key: 'model', status: 'running' });
    const msgs = CM.buildKnowledgeAiMessages(column, index, { perCategory: 6, delta, prevAi });
    const r = await callText(body.baseUrl, body.apiKey, body.models, msgs, 0.25);
    send('node', {
      key: 'model',
      status: 'done',
      detail: '模型 ' + r.model + ' · ' + (delta.mode === 'incremental' ? '已完成增量抽象' : '已完成模板抽象'),
    });

    send('node', { key: 'save', status: 'running' });
    const raw = parseJsonLoose(r.content);
    let ai;
    if (delta.mode === 'incremental') {
      const added = CM.normalizeKnowledgeAi(raw, index, {
        model: r.model,
        allowEmpty: true,
        mode: 'incremental',
        newArticleCount: delta.newCount,
      });
      ai = CM.mergeKnowledgeAi(prevAi, added, index, { model: r.model, newArticleCount: delta.newCount });
    } else {
      ai = CM.normalizeKnowledgeAi(raw, index, {
        model: r.model,
        mode: 'full',
        newArticleCount: delta.newCount,
      });
    }
    CM.saveKnowledgeAi(column.id, ai);
    send('node', {
      key: 'save',
      status: 'done',
      detail: delta.mode === 'incremental'
        ? '上一版 ' + ai.meta.prevTemplateCount + ' 条 + 本次新增 ' + ai.meta.addedTemplateCount
          + ' 条 → 共 ' + ai.meta.templateCount + ' 条模板'
        : '已保存 ' + ai.meta.templateCount + ' 条模板 / 覆盖 '
          + Object.keys(ai.categories).length + ' 类表达功能',
    });

    send('node', { key: 'done', status: 'done' });
    send('done', {
      ok: true,
      mode: delta.mode,
      model: r.model,
      ai,
      seasonal: index.seasonal,
      newArticleCount: delta.newCount,
      addedTemplateCount: ai.meta.addedTemplateCount,
    });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    if (lockId) communityKbLocks.delete(lockId);
    close();
  }
});

// 上传 docx → 解析分段 → 单篇分析 → 栏目策略本地重建（SSE 流程可视化）
app.post('/api/community/upload', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  try {
    send('pipeline', {
      nodes: [
        { key: 'parse', label: '解析文档' },
        { key: 'save', label: '归档入库' },
        { key: 'analyze', label: 'AI 单篇分析' },
        { key: 'rebuild', label: '本地更新栏目策略' },
        { key: 'refresh', label: '本地更新策略' },
      ],
    });

    send('node', { key: 'parse', status: 'running' });
    const imported = await CM.importArticle({
      dataBase64: body.dataBase64,
      filename: body.filename,
      columnId: body.columnId,
      title: body.title,
    });
    const article = imported.article;
    send('node', { key: 'parse', status: 'done', detail: `解析 ${article.paragraphs.length} 段 / ${article.chars} 字` });

    send('node', { key: 'save', status: 'done', detail: '已按栏目归档' });
    send('article', { article: Object.assign({}, article, { analysis: undefined }) });

    const column = CM.getColumn(article.columnId);
    send('node', { key: 'analyze', status: 'running' });
    let analysis = {};
    try {
      const r = await callText(body.baseUrl, body.apiKey, body.models, CM.buildAnalysisMessages(column, article), 0.3);
      analysis = parseJsonLoose(r.content);
      send('node', { key: 'analyze', status: 'done', detail: '模型 ' + r.model });
    } catch (e) {
      send('node', { key: 'analyze', status: 'error', detail: String(e.message || e) });
      send('done', { ok: false, article: CM.listArticles({ columnId: article.columnId }).find((x) => x.id === article.id), note: 'AI 分析失败，文章已归档，可稍后在文章详情里重试分析' });
      return;
    }

    send('node', { key: 'rebuild', status: 'running' });
    const saved = CM.saveAnalysis(article.id, analysis);
    const st = saved.profile.stats || {};
    send('node', {
      key: 'rebuild',
      status: 'done',
      detail: `仅聚合 ${saved.profile.analyzedCount || 0} 篇已有证据，未重新分析历史文章`,
    });
    send('node', { key: 'refresh', status: 'done' });
    send('analysis', { analysis });
    send('done', {
      ok: true,
      article: CM.listArticles({ columnId: article.columnId }).find((x) => x.id === article.id),
      profileStat: {
        articleCount: saved.profile.articleCount,
        analyzedCount: saved.profile.analyzedCount,
        concepts: st.concepts || 0,
        merged: st.merged || 0,
        products: st.products || 0,
      },
    });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    close();
  }
});

// 重新分析某篇已归档文章 → 栏目策略本地重建（SSE）
app.post('/api/community/articles/:id/analyze', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  try {
    const article = CM.getArticle(req.params.id);
    if (!article) throw new Error('文章不存在');
    const column = CM.getColumn(article.columnId);
    send('pipeline', {
      nodes: [
        { key: 'analyze', label: 'AI 单篇分析' },
        { key: 'rebuild', label: '本地更新栏目策略' },
        { key: 'refresh', label: '本地更新策略' },
      ],
    });
    send('node', { key: 'analyze', status: 'running' });
    const r = await callText(body.baseUrl, body.apiKey, body.models, CM.buildAnalysisMessages(column, article), 0.3);
    const analysis = parseJsonLoose(r.content);
    send('node', { key: 'analyze', status: 'done', detail: '模型 ' + r.model });
    send('node', { key: 'rebuild', status: 'running' });
    const saved = CM.saveAnalysis(article.id, analysis);
    const st = saved.profile.stats || {};
    send('node', {
      key: 'rebuild',
      status: 'done',
      detail: `仅聚合 ${saved.profile.analyzedCount || 0} 篇已有证据，未重新分析历史文章`,
    });
    send('node', { key: 'refresh', status: 'done' });
    send('analysis', { analysis });
    send('done', {
      ok: true,
      profileStat: {
        articleCount: saved.profile.articleCount,
        analyzedCount: saved.profile.analyzedCount,
        concepts: st.concepts || 0,
        merged: st.merged || 0,
        products: st.products || 0,
      },
    });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    close();
  }
});

const communityUpgradeLocks = new Set();

app.post('/api/community/columns/:id/upgrade', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  let lockId = '';
  try {
    const column = CM.getColumn(req.params.id);
    if (!column) throw new Error('栏目不存在');
    if (communityUpgradeLocks.has(column.id)) throw new Error('该栏目正在升级，请勿重复执行');
    communityUpgradeLocks.add(column.id);
    lockId = column.id;
    send('pipeline', {
      nodes: [
        { key: 'scan', label: '识别旧版分析' },
        { key: 'analyze', label: '逐篇升级（仅旧文章）' },
        { key: 'rebuild', label: '本地聚合策略证据' },
        { key: 'refresh', label: '返回最新策略' },
      ],
    });
    send('node', { key: 'scan', status: 'running' });
    const entries = CM.listArticles({ columnId: column.id });
    const articles = entries.map((entry) => CM.getArticle(entry.id)).filter(Boolean);
    const legacy = articles.filter((article) => article.analyzed && article.analysis && !CM.snapshotArticle(article).rich);
    const unanalyzed = articles.filter((article) => !article.analyzed || !article.analysis).length;
    const skipped = articles.length - legacy.length;
    send('node', {
      key: 'scan',
      status: 'done',
      detail: `完整读取 ${articles.length} 篇：待升级 ${legacy.length} 篇，跳过 ${skipped} 篇`,
    });

    if (!legacy.length) {
      send('node', {
        key: 'analyze',
        status: 'done',
        detail: unanalyzed ? `无旧版文章，不调用模型；${unanalyzed} 篇未分析文章需单独分析` : '无旧版文章，不调用模型',
      });
      send('node', { key: 'rebuild', status: 'running' });
      const profile = CM.rebuildProfile(column.id);
      send('node', { key: 'rebuild', status: 'done', detail: '仅使用已有证据，本地更新完成' });
      send('node', { key: 'refresh', status: 'done' });
      send('profile', { column, profile });
      send('done', {
        ok: true,
        processed: 0,
        upgraded: 0,
        skipped,
        failed: 0,
        failures: [],
        unanalyzed,
        profileStat: {
          articleCount: profile.articleCount,
          analyzedCount: profile.analyzedCount,
          concepts: (profile.stats || {}).concepts || 0,
          merged: (profile.stats || {}).merged || 0,
          products: (profile.stats || {}).products || 0,
        },
      });
      return;
    }

    send('node', { key: 'analyze', status: 'running', detail: `0/${legacy.length} 篇` });
    const failures = [];
    let upgraded = 0;
    for (let i = 0; i < legacy.length; i += 1) {
      const article = legacy[i];
      send('upgrade-progress', { articleId: article.id, title: article.title, status: 'running', current: i + 1, total: legacy.length });
      try {
        const r = await callText(body.baseUrl, body.apiKey, body.models, CM.buildAnalysisMessages(column, article), 0.3);
        const analysis = parseJsonLoose(r.content);
        const candidate = CM.snapshotArticle(Object.assign({}, article, { analysis }));
        if (!candidate.rich) throw new Error('模型结果缺少新版策略字段，未保存为升级结果');
        const saved = CM.saveAnalysis(article.id, analysis);
        if (!CM.snapshotArticle(saved.article).rich) throw new Error('升级结果校验未通过');
        upgraded += 1;
        send('upgrade-progress', { articleId: article.id, title: article.title, status: 'done', current: i + 1, total: legacy.length, model: r.model });
      } catch (e) {
        const message = String(e.message || e);
        failures.push({ articleId: article.id, title: article.title, error: message });
        send('upgrade-progress', { articleId: article.id, title: article.title, status: 'error', current: i + 1, total: legacy.length, message });
      }
      send('node', {
        key: 'analyze',
        status: 'running',
        detail: `${i + 1}/${legacy.length} 篇 · 成功 ${upgraded} · 失败 ${failures.length}`,
      });
    }
    send('node', {
      key: 'analyze',
      status: failures.length ? (upgraded ? 'warn' : 'error') : 'done',
      detail: `成功 ${upgraded} 篇，失败 ${failures.length} 篇`,
    });
    send('node', { key: 'rebuild', status: 'running' });
    const profile = CM.rebuildProfile(column.id);
    send('node', { key: 'rebuild', status: 'done', detail: '仅聚合已有证据，不重新调用模型' });
    send('node', { key: 'refresh', status: 'done' });
    send('profile', { column, profile });
    send('done', {
      ok: failures.length === 0,
      partial: upgraded > 0 && failures.length > 0,
      processed: legacy.length,
      upgraded,
      skipped,
      failed: failures.length,
      failures,
      unanalyzed,
      profileStat: {
        articleCount: profile.articleCount,
        analyzedCount: profile.analyzedCount,
        concepts: (profile.stats || {}).concepts || 0,
        merged: (profile.stats || {}).merged || 0,
        products: (profile.stats || {}).products || 0,
      },
    });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    if (lockId) communityUpgradeLocks.delete(lockId);
    close();
  }
});

// 手动触发栏目策略本地重建（SSE）
app.post('/api/community/columns/:id/rebuild', async (req, res) => {
  const { send, close } = sseInit(res);
  try {
    const column = CM.getColumn(req.params.id);
    if (!column) throw new Error('栏目不存在');
    send('pipeline', {
      nodes: [
        { key: 'collect', label: '读取已有分析证据' },
        { key: 'synth', label: '本地聚合栏目策略' },
        { key: 'delta', label: '整理新增演进' },
        { key: 'save', label: '写回栏目策略' },
      ],
    });
    send('node', { key: 'collect', status: 'running' });
    const list = CM.listArticles({ columnId: column.id });
    const analyzed = list.filter((x) => x.analyzed).length;
    send('node', { key: 'collect', status: 'done', detail: `栏目共 ${list.length} 篇，已分析 ${analyzed} 篇` });

    send('node', { key: 'synth', status: 'running' });
    const profile = CM.rebuildProfile(column.id);
    const st = profile.stats || {};
    send('node', {
      key: 'synth',
      status: 'done',
      detail: `本地聚合 ${st.concepts || 0} 条写法证据与 ${((profile.strategy || {}).playbook || []).length} 类情境，不调用模型`,
    });

    send('node', { key: 'delta', status: 'running' });
    const d = profile.delta || {};
    const addedCount = Object.keys(d.added || {}).reduce((n, k) => n + (Array.isArray(d.added[k]) ? d.added[k].length : 0), 0);
    send('node', {
      key: 'delta',
      status: 'done',
      detail: `新增 ${(d.newArticles || []).length} 篇证据，新增写法 ${addedCount} 条，保留 ${(profile.evolution || []).length} 条演进记录`,
    });

    send('node', { key: 'save', status: 'done', detail: '策略已写回' });
    send('profile', { profile });
    send('done', { ok: true, profileStat: { articleCount: profile.articleCount, analyzedCount: profile.analyzedCount, concepts: st.concepts || 0, merged: st.merged || 0, products: st.products || 0 } });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    close();
  }
});

// 栏目策略 AI 复盘：首次喂全部文章完整正文，之后只喂「上一版结论 + 新增文章正文」做增量更新
const communitySynthLocks = new Set();

app.post('/api/community/columns/:id/synthesize', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  let lockId = '';
  try {
    const column = CM.getColumn(req.params.id);
    if (!column) throw new Error('栏目不存在');
    if (communitySynthLocks.has(column.id)) throw new Error('该栏目正在由 AI 复盘，请勿重复执行');
    communitySynthLocks.add(column.id);
    lockId = column.id;

    send('pipeline', {
      nodes: [
        { key: 'digest', label: '读取全部文章正文' },
        { key: 'synth', label: 'AI 通读并复盘' },
        { key: 'validate', label: '校验并写回' },
        { key: 'refresh', label: '返回最新策略' },
      ],
    });

    send('node', { key: 'digest', status: 'running' });
    const profile = CM.rebuildProfile(column.id);
    const strategy = profile.strategy || {};
    const funnel = strategy.funnel || {};
    const evaluated = Number(funnel.evaluated || 0);
    if (!evaluated) {
      throw new Error('该栏目还没有完成分析的文章，AI 复盘会脱离证据。请先完成文章分析或旧版文章一次性升级后再试');
    }
    const scope = CM.resolveSynthesizeScope(profile, column.id);
    if (scope.mode !== 'refresh' && !scope.feed.length) {
      throw new Error('没有可读的文章正文，无法复盘');
    }
    const modeText = scope.mode === 'delta'
      ? '本次增量 ' + scope.feed.length + ' 篇新正文'
      : (scope.mode === 'refresh' ? '无新增文章，仅复核上一版' : '首次全量 ' + scope.feed.length + ' 篇正文');
    send('node', {
      key: 'digest',
      status: 'done',
      detail: modeText + ' · 合计 ' + scope.chars + ' 字 · 覆盖 ' + scope.coveredIds.length + ' 篇',
    });

    send('node', { key: 'synth', status: 'running' });
    const msgs = CM.buildSynthesizeMessages(column, profile, scope);
    const r = await callText(body.baseUrl, body.apiKey, body.models, msgs, 0.35);
    send('node', { key: 'synth', status: 'done', detail: '模型 ' + r.model + ' · 已通读正文完成复盘' });

    send('node', { key: 'validate', status: 'running' });
    const ai = CM.normalizeAiStrategy(parseJsonLoose(r.content), profile);
    const latest = CM.getProfile(column.id);
    const prevEvidence = (latest.aiStrategy && latest.aiStrategy.evidence) || {};
    const round = scope.mode === 'delta'
      ? Number(prevEvidence.round || 1) + 1
      : (scope.mode === 'refresh' ? Number(prevEvidence.round || 1) : 1);
    const lastImportedAt = scope.feed.length ? scope.feed[0].importedAt : (prevEvidence.lastImportedAt || '');
    latest.aiStrategy = Object.assign({}, ai, {
      model: r.model,
      generatedAt: CM.nowText(),
      evidence: {
        mode: scope.mode,
        round,
        articleCount: profile.analyzedCount || 0,
        evaluated,
        scenes: ai.playbook.length,
        articleIds: scope.coveredIds.slice(),
        newArticleIds: scope.feedIds.slice(),
        chars: scope.chars,
        lastImportedAt,
      },
    });
    CM.writeProfile(latest);
    send('node', {
      key: 'validate',
      status: 'done',
      detail: `校验通过：${ai.playbook.length} 类情境打法已写回，第 ${round} 轮复盘，未改动任何历史文章分析`,
    });

    send('node', { key: 'refresh', status: 'done' });
    send('profile', { column, profile: latest });
    send('done', {
      ok: true,
      model: r.model,
      aiStat: {
        scenes: ai.playbook.length,
        gaps: ai.gaps.length,
        actions: ai.actions.length,
        evaluated,
        mode: scope.mode,
        round,
        newCount: scope.feedIds.length,
        chars: scope.chars,
      },
    });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    if (lockId) communitySynthLocks.delete(lockId);
    close();
  }
});

// AI 判断情境与配比：读本次素材 + 栏目历史证据，只调用 1 次模型，不改动任何文章
app.post('/api/community/ratio/judge', async (req, res) => {
  const body = req.body || {};
  try {
    const column = CM.getColumn(body.columnId);
    if (!column) throw new Error('栏目不存在');
    const profile = CM.getProfile(column.id);
    const scene = String(body.scene || '').trim();
    const msgs = CM.buildRatioJudgeMessages(column, profile, {
      scene,
      material: body.material,
      requirement: body.requirement,
      product: body.product,
    });
    const r = await callText(body.baseUrl, body.apiKey, body.models, msgs, 0.2);
    const judged = CM.normalizeRatioJudge(parseJsonLoose(r.content), { scene });
    if (!judged.valid) throw new Error('模型没有给出有效的四维配比，请重试');
    res.json({ ok: true, model: r.model, judged, ratioDims: CM.RATIO_DIMS });
  } catch (e) {
    res.status(400).json({ ok: false, error: String(e.message || e) });
  }
});

// 合规扫描（本地规则）：只查正文有没有真的违规，文末风险提示由归档环节统一补齐，不在这里判
const CM_BANNED = ['稳赚', '保本', '保收益', '必涨', '包赚', '无风险', '刚兑', '承诺收益', '保证收益', '躺着赚', '稳赢', '零风险'];
function complianceScan(text) {
  const t = String(text || '');
  const issues = [];
  CM_BANNED.forEach((w) => { if (t.includes(w)) issues.push('疑似禁用词：' + w); });
  return issues;
}

// 文章打分：按栏目三层做四维评分；临时文章与已上传文章共用（SSE）
app.post('/api/community/score', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  try {
    let article = null;
    let column = null;
    let profile = null;
    if (body.articleId) {
      article = CM.getArticle(body.articleId);
      if (!article) throw new Error('文章不存在');
      column = CM.getColumn(article.columnId);
      profile = column ? CM.getProfile(column.id) : null;
    } else {
      const text = String(body.text || '').trim();
      if (text.length < 120) throw new Error('正文太短，至少 120 字才好评分');
      article = { title: String(body.title || '').trim(), text };
      column = body.columnId ? CM.getColumn(body.columnId) : null;
      profile = column ? CM.getProfile(column.id) : null;
    }
    const text = String(article.text || '');
    const scene = body.scene || article.scene || '';
    const issues = complianceScan(text);

    send('pipeline', {
      nodes: [
        { key: 'prepare', label: '读取栏目评分口径' },
        { key: 'score', label: 'AI 四维评分' },
        { key: 'save', label: body.articleId ? '写回文章库' : '输出结果' },
      ],
    });

    send('node', { key: 'prepare', status: 'running' });
    send('node', {
      key: 'prepare',
      status: 'done',
      detail: column
        ? `${column.name} · 已分析 ${profile ? profile.analyzedCount : 0} 篇${scene && CM.SCENE_LABEL[scene] ? ' · ' + CM.SCENE_LABEL[scene] : ''}`
        : '未指定栏目，按投教通用标准评',
    });

    send('node', { key: 'score', status: 'running' });
    const target = body.ratio && Object.keys(body.ratio).length ? CM.normRatio(body.ratio) : null;
    const messages = CM.buildScoreMessages(column, profile, article, { scene, ratio: target, issues });
    const r = await callText(body.baseUrl, body.apiKey, body.models, messages, 0.2);
    const score = CM.normScore(parseJsonLoose(r.content), {
      target,
      scene,
      model: r.model,
      columnId: column ? column.id : '',
    });
    send('node', { key: 'score', status: score.total >= 70 ? 'done' : 'warn', detail: `${score.total} 分 · ${score.grade}` });

    if (body.articleId) {
      send('node', { key: 'save', status: 'running' });
      CM.saveScore(body.articleId, score);
      send('node', { key: 'save', status: 'done', detail: '已写回文章库' });
    } else {
      send('node', { key: 'save', status: 'done', detail: '临时打分，未入库' });
    }

    send('done', {
      ok: true,
      score,
      issues,
      title: article.title || '',
      chars: text.length,
      columnName: column ? column.name : '',
    });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    close();
  }
});

// 生成助手：读取栏目策略 → 挑候选素材 → AI 自拟写法并挑素材 → 组装提示词 → 生成 → 合规自查 → 输出（SSE）
/* 生成上下文：正文链路与「AI 自拟写法」那一步共用 */
function buildGenContext(body) {
  const column = CM.getColumn(body.columnId);
  if (!column) throw new Error('请先选择栏目');
  const profile = CM.getProfile(column.id);
  let scene = body.scene;
  let sceneAuto = false;
  if (!scene) {
    const autoText = [body.material, body.requirement].filter(Boolean).join('\n');
    const tags = autoText ? CM.kbSceneTags(autoText, []) : [];
    const hit = (tags || []).filter((k) => k && k !== 'other')[0];
    if (hit) { scene = hit; sceneAuto = true; }
  }
  const knowledge = CM.knowledgeSnippets(column.id, {
    scene,
    product: body.product,
    material: body.material,
    requirement: body.requirement,
  });
  const knowledgeAi = CM.getKnowledgeAi(column.id);
  const ratio = CM.normRatio(
    body.ratio && Object.keys(body.ratio).length ? body.ratio : CM.sceneRatio(profile, scene)
  );
  return { column, profile, scene, sceneAuto, knowledge, knowledgeAi, ratio };
}

app.post('/api/community/generate', async (req, res) => {
  const body = req.body || {};
  const { send, close } = sseInit(res);
  try {
    send('pipeline', {
      nodes: [
        { key: 'profile', label: '读取栏目策略' },
        { key: 'sample', label: '挑选候选范文' },
        { key: 'outline', label: 'AI 拟定大纲' },
        { key: 'prompt', label: '组装提示词' },
        { key: 'generate', label: '生成正文' },
        { key: 'revise', label: '照范文重写' },
        { key: 'compliance', label: '合规自查' },
        { key: 'score', label: '按栏目策略打分' },
        { key: 'done', label: '输出成品' },
      ],
    });

    send('node', { key: 'profile', status: 'running' });
    const ctx = buildGenContext(body);
    const column = ctx.column;
    const profile = ctx.profile;
    const scene = ctx.scene;
    const sceneAuto = ctx.sceneAuto;
    const knowledge = ctx.knowledge;
    const knowledgeAi = ctx.knowledgeAi;
    const ratio = ctx.ratio;
    send('node', {
      key: 'profile',
      status: 'done',
      detail: `已分析 ${profile.analyzedCount} 篇 / ${Object.keys(profile.scenes || {}).length} 类情境`,
      payload: String(CM.profileToText(profile, column, { scene, ratio }) || '').slice(0, 8000),
    });

    const samplePool = CM.pickStyleSamples(column, {
      material: body.material,
      requirement: body.requirement,
      product: body.product,
      scene,
    }, 6);
    const candidates = CM.planCandidates(column, {
      scene,
      product: body.product,
      material: body.material,
      requirement: body.requirement,
      samplePool,
      knowledgeAi,
    });
    send('node', {
      key: 'sample',
      status: samplePool.length ? 'done' : 'warn',
      detail: samplePool.length
        ? '候选 ' + samplePool.length + ' 篇：' + samplePool.map((s) => '《' + s.title + '》' + s.text.length + ' 字').join('；')
        : '该栏目还没有可模仿的范文',
      payload: samplePool.map((s) => '《' + s.title + '》\n' + s.text).join('\n\n').slice(0, 8000),
    });

    const lengthAsk = CM.parseLengthAsk(body.requirement);
    send('node', { key: 'outline', status: 'running' });
    let outline = null;
    let outlineModel = '';
    try {
      const outlineMessages = CM.buildOutlineMessages(profile, {
        column,
        scene,
        sceneAuto,
        product: body.product,
        material: body.material,
        requirement: body.requirement,
        lengthAsk,
        ratio,
        snippets: candidates.snippets,
        samples: candidates.samples,
      });
      const planned = await callJson(body.baseUrl, body.apiKey, body.models, outlineMessages, 0.35);
      outline = CM.normOutline(planned.json, {
        snippets: candidates.snippets,
        samples: candidates.samples,
        material: body.material,
      });
      outlineModel = planned.model;
    } catch (e) {
      outlineModel = String(e.message || e);
    }
    const pickedSamples = outline ? candidates.samples.filter((s) => outline.samples.includes(s.id)) : [];
    const useSamples = pickedSamples.length ? pickedSamples : samplePool.slice(0, 2);
    if (outline) {
      const outlinePayload = [
        CM.outlineToText(outline) || '（模型只给了方向，没搭出块）',
        '',
        '大纲里挂到的素材原句：' + (outline.blocks.filter((b) => b.quote).map((b) => '「' + b.quote + '」').join(' ') || '（这一稿没引原句）'),
        '参照范文：' + (pickedSamples.length
          ? pickedSamples.map((s) => '《' + s.title + '》').join('')
          : '（没挑，仍用候选前两篇校准语感）'),
      ].join('\n');
      send('node', {
        key: 'outline',
        status: 'done',
        detail: `大纲 ${outline.blocks.length} 块 · ${outline.keyPoint || '（未定核心结论）'}` + (outlineModel ? ' · 模型 ' + outlineModel : ''),
        payload: outlinePayload,
      });
    } else {
      send('node', {
        key: 'outline',
        status: 'warn',
        detail: '没搭出可用大纲，按栏目一贯写法直接下笔' + (outlineModel ? '（' + outlineModel + '）' : ''),
      });
    }

    send('node', { key: 'prompt', status: 'running' });
    const tplCount = knowledgeAi && knowledgeAi.meta ? Number(knowledgeAi.meta.templateCount || 0) : 0;
    const ratioNote = CM.RATIO_DIMS.map((d) => `${d.label}${ratio[d.key]}`).join('·');
    const layerNote = `三层策略（文风基线 + ${CM.SCENE_LABEL[scene] || '默认情境'}卡 + 配比 ${ratioNote}）`;
    const sampleNote = (useSamples.length
      ? ` + ${useSamples.length} 篇范文（${useSamples.map((s) => '《' + s.title + '》').join('')}）`
      : '（该栏目还没有可模仿的范文）')
      + (sceneAuto ? '／情境按素材判断' : '')
      + (outline ? `／大纲 ${outline.blocks.length} 块` : '')
      + `／素材全量给了 ${candidates.snippets.length} 条`;
    send('node', {
      key: 'prompt',
      status: 'done',
      detail: (tplCount
        ? `已注入${layerNote} + ${tplCount} 条可复用话术模板`
        : (knowledge.count
          ? `已注入${layerNote} + ${knowledge.count} 条历史素材`
          : `已注入${layerNote}（知识库暂无可用素材）`)) + sampleNote,
    });

    const messages = CM.buildGenerateMessages(profile, {
      column,
      material: body.material,
      requirement: body.requirement,
      scene,
      sceneAuto,
      product: body.product,
      knowledge: candidates.kb || knowledge,
      knowledgeAi,
      ratio,
      styleSamples: useSamples,
      outline,
      lengthAsk,
    });
    send('node', {
      key: 'generate',
      status: 'running',
      detail: '提示词 ' + messages[1].content.length + ' 字'
        + (lengthAsk ? ' · 按你的要求 ' + CM.lengthAskLine(lengthAsk).replace('全文 ', '') : ''),
      payload: messages[1].content.slice(0, 14000),
    });
    const gen = await callText(body.baseUrl, body.apiKey, body.models, messages, 0.75);
    const raw = String(gen.content || '').trim();
    const tidied = CM.tidyGeneratedArticle(raw, profile, { lengthAsk });
    let text = tidied.text;
    let tidyInfo = tidied;
    const tidyNote = tidied.removed ? ` / 已清理 ${tidied.removed} 处重复或写作说明` : '';
    send('node', {
      key: 'generate',
      status: 'done',
      detail: '模型 ' + gen.model + ' / ' + text.length + ' 字' + tidyNote,
      payload: '【模型原始输出】\n' + raw.slice(0, 12000) + '\n\n【清洗后】' + (tidied.removed || 0) + ' 处被清理',
    });

    send('node', { key: 'revise', status: 'running' });
    let revised = false;
    const reviseSamples = (() => {
      const seen = new Set();
      const out = [];
      for (const s of pickedSamples.concat(samplePool)) {
        if (!s || !s.text || seen.has(s.id)) continue;
        seen.add(s.id);
        out.push(s);
        if (out.length >= 3) break;
      }
      return out;
    })();
    if (!reviseSamples.length) {
      send('node', {
        key: 'revise',
        status: 'warn',
        detail: '该栏目还没有能当尺子的范文，这一步跳过，直接用初稿',
      });
    } else {
      try {
        const reviseMessages = CM.buildReviseMessages(profile, {
          column,
          text,
          outline,
          styleSamples: reviseSamples,
          requirement: body.requirement,
          lengthAsk,
        });
        const rev = await callText(body.baseUrl, body.apiKey, body.models, reviseMessages, 0.6);
        const revTidy = CM.tidyGeneratedArticle(String(rev.content || ''), profile, { lengthAsk });
        const draftLen = text.replace(/\s+/g, '').length;
        const revLen = revTidy.text.replace(/\s+/g, '').length;
        if (revLen && revLen >= Math.round(draftLen * 0.6)) {
          const before = text.length;
          text = revTidy.text;
          tidyInfo = revTidy;
          revised = true;
          send('node', {
            key: 'revise',
            status: 'done',
            detail: `照 ${reviseSamples.length} 篇范文重说了一遍 · ${before} → ${text.length} 字`
              + (rev.model ? ' · 模型 ' + rev.model : ''),
            payload: '【重写后】\n' + text.slice(0, 12000),
          });
        } else {
          send('node', {
            key: 'revise',
            status: 'warn',
            detail: `重写回来只有 ${revLen} 字（初稿 ${draftLen} 字），不像全文，保留初稿`,
            payload: String(rev.content || '').slice(0, 6000),
          });
        }
      } catch (e) {
        send('node', {
          key: 'revise',
          status: 'warn',
          detail: '这一步没跑通，保留初稿：' + String(e.message || e),
        });
      }
    }

    send('node', { key: 'compliance', status: 'running' });
    const issues = complianceScan(text);
    send('node', {
      key: 'compliance',
      status: issues.length ? 'warn' : 'done',
      detail: issues.length ? issues.join('；') : '未发现明显问题',
      payload: issues.length ? issues.map((x, i) => (i + 1) + '. ' + x).join('\n') : '本地关键词扫描没有命中违规表述。',
    });

    const genTitle = (text.split('\n').map((s) => s.trim()).find(Boolean) || '').replace(/^#+\s*/, '').slice(0, 60);
    send('node', { key: 'score', status: 'running' });
    let score = null;
    try {
      const scoreMessages = CM.buildScoreMessages(column, profile, { title: genTitle, text }, { scene: body.scene, ratio, issues });
      const scored = await callJson(body.baseUrl, body.apiKey, body.models, scoreMessages, 0.2);
      score = CM.normScore(scored.json, {
        target: ratio,
        scene: body.scene || '',
        model: scored.model,
        columnId: column.id,
      });
      send('node', {
        key: 'score',
        status: score.total >= 70 ? 'done' : 'warn',
        detail: `${score.total} 分 · ${score.grade}`,
        payload: JSON.stringify(score, null, 2).slice(0, 8000),
      });
    } catch (e) {
      send('node', { key: 'score', status: 'warn', detail: '自动评分未完成：' + String(e.message || e) });
    }

    send('node', { key: 'done', status: 'done' });
    send('done', {
      ok: true,
      text,
      model: gen.model,
      issues,
      score,
      outline,
      revised,
      tidy: { removed: tidyInfo.removed, rawLength: raw.length },
      ratio,
      knowledge: {
        count: knowledge.count,
        templates: tplCount,
        sceneLabel: knowledge.sceneLabel,
        articleCount: knowledge.articleCount,
        flat: knowledge.flat,
      },
    });
  } catch (e) {
    send('error', { message: String(e.message || e) });
  } finally {
    close();
  }
});

const PORT = Number(process.env.PORT || 5178);
let httpServer = null;
let shutdownStarted = false;

async function shutdownStudio(exitCode = 0) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  console.log('[shutdown] 正在保存并同步本地改动…');
  try {
    await Promise.race([
      cloud.docstore.flush(),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
  } catch (e) {
    console.error('[shutdown] 云同步暂未结束，队列已落盘，下次启动会继续：' + errText(e));
  }
  if (!httpServer) {
    process.exit(exitCode);
    return;
  }
  httpServer.close(() => process.exit(exitCode));
  // 长连接（AI 流式输出等）不能无限拖住升级；持久化队列会保住未完成的云同步。
  setTimeout(() => {
    if (httpServer.closeAllConnections) httpServer.closeAllConnections();
    process.exit(exitCode);
  }, 12000).unref();
}

app.post('/api/shutdown', (req, res) => {
  if (!security.loopbackRequest(req)) {
    res.status(403).json({ ok: false, error: '只有本机可以关闭工作台' });
    return;
  }
  res.json({ ok: true, message: '正在保存并关闭工作台' });
  setTimeout(() => shutdownStudio(0), 60);
});
process.once('SIGINT', () => shutdownStudio(0));
process.once('SIGTERM', () => shutdownStudio(0));

// 云端首次同步放到监听之后在后台跑。
// 以前是「先等云端、后开门」：网络差时要先等 60 秒超时 × 几轮，端口才开始监听，
// 而桌宠只等 30 秒——更新后第一次打开必然冷启动，「等待工作台启动超时」几乎必现。
// 现在先保证界面能打开，云端数据到了再由前端每 20 秒的轮询 / 实时推送补上；本地数据始终可用。
function migrateBuiltinExamples() {
  const migrated = TPL.migrateExamples(EXAMPLES, RISK_PRESETS);
  if (migrated.migrated) console.log('已迁入内置示例模板：' + migrated.migrated + ' 个');
}

async function syncCloudInBackground() {
  try {
    const out = await cloud.docstore.bootstrap();
    const resumed = await cloud.docstore.flush();
    console.log('[cloud] 已连接云端：本机新增推送 ' + out.pushed + ' 份，云端更新拉取 ' + out.pulled + ' 份，云端已删同步删除 ' + out.removed + ' 份，推送失败 ' + out.failed + ' 份');
    if (resumed.pending > 0) console.log('[cloud] 仍有 ' + resumed.pending + ' 条改动等待网络恢复后续推，队列已安全落盘');
    if (out.failed > 0) {
      console.error('[cloud] 首次上云有 ' + out.failed + ' 份文档没能推送，云同步状态里已标红，请检查网络与表权限');
    }
  } catch (e) {
    const why = String((e && e.message) || e);
    console.error('[cloud] 引导失败，本次以本地模式运行：' + why);
    console.error('[cloud] 本地数据不会丢，但其它电脑此刻拉不到你的组件库；云同步弹窗里会显示这条失败原因');
  }
  try {
    if (cloud.config.accountMode()) {
      console.log('[cloud] 账号模式：本机不持有 AccessKey，图片同步等 b4 接入共享平台中转');
    } else {
      const imgs = {
        assets: await AT.syncImages(),
        chiying: await CY.syncImages(),
        firstbuy: await FB.syncImages(),
        jielan: await syncJielanImages(),
      };
      let up = 0;
      let down = 0;
      let gone = 0;
      Object.keys(imgs).forEach((k) => {
        const it = imgs[k] || {};
        up += Number(it.pushed) || 0;
        down += Number(it.pulled) || 0;
        gone += Number(it.removed) || 0;
      });
      console.log('[cloud] 图片已对齐：上传 ' + up + ' 张，拉取 ' + down + ' 张，云端已删同步删除 ' + gone + ' 张');
    }
  } catch (e) {
    console.error('[cloud] 图片同步失败：' + String((e && e.message) || e));
  }
  // 内置示例只在模板库为空时才写入，必须排在云端拉取之后：
  // 新电脑先拉到同事的模板，这里就不会再写；反过来会把内置示例推上云端，覆盖同名的共享模板。
  migrateBuiltinExamples();
}

// 本地数据目录只做最轻量的初始化（建目录、补索引），保证接口立刻可用
TPL.ensureStore();
FB.ensureStore();
CY.ensureStore();
AT.ensureStore();
CM.ensureStore();
MARKET.start();
httpServer = app.listen(PORT, security.HOST, () => {
  console.log('博道电商平台已启动: http://localhost:' + PORT);
  console.log(security.allowLan
    ? '[security] 局域网模式已开启，所有页面和接口均需要访问密码'
    : '[security] 仅监听本机回环地址，局域网设备无法访问');
});
if (cloud.docstore.enabled()) syncCloudInBackground();
else {
  console.log('[cloud] 未配置云同步，以本地模式运行');
  migrateBuiltinExamples();
}
