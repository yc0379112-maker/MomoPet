// 自动操作（视频学习 + 自动填写）后端路由模块
// 由主项目 server.js 挂载到 /api/autoop；require 本模块不会启动监听。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const store = require('./store');
const ffmpeg = require('./ffmpeg');
const vision = require('./vision');
const recordEvents = require('./record-events');
const runner = require('./runner');
const agent = require('./agent');
const desktop = require('./desktop');
const draftBind = require('./draft-bind');
const products = require('./products');
const { findEdge } = require('./cdp');

const router = express.Router();
const jobs = new Map();
const batches = new Map(); // 多遍运行批次（A/C 份额连续执行），同时持久化到 ROOT/autoop/batches
const DRAFT_ID_RE = /^[\p{L}\p{N}_-]{1,80}$/u;

store.ensureDirs();

// 拒绝跨站写操作：只允许同源页面调用（防其他网页对 127.0.0.1 发起请求）
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site') return fail(res, 403, '拒绝跨站请求');
  const origin = req.headers.origin;
  if (origin) {
    let originHost = '';
    try { originHost = new URL(origin).host; } catch (e) { originHost = ''; }
    if (!originHost || originHost !== req.headers.host) return fail(res, 403, '拒绝跨站请求');
  }
  return next();
});

function fail(res, code, error) {
  return res.status(code || 400).json({ ok: false, error: String(error || '请求失败') });
}

function asyncRoute(fn) {
  return (req, res) => {
    Promise.resolve(fn(req, res)).catch((e) => fail(res, 500, e && e.message ? e.message : e));
  };
}

// 当前请求对应的本机服务基址（用于解析站内相对路径 /autoop/...）
function requestBaseUrl(req) {
  const host = String((req && req.get && req.get('host')) || '').trim();
  if (host) return (req.protocol || 'http') + '://' + host;
  const port = (req && req.socket && req.socket.localPort) || Number(process.env.PORT) || 5178;
  return 'http://127.0.0.1:' + port;
}

function effectiveDebugPort(cfg) {
  return Number(cfg && cfg.debugPort) || Number(process.env.AUTOOP_DEBUG_PORT) || 9341;
}

function settingsView() {
  const cfg = store.getConfig();
  const cred = vision.getAiCredentials(cfg);
  return {
    baseUrl: cred.baseUrl,
    apiKeySet: !!cred.apiKey,
    apiKeyMasked: vision.maskKey(cred.apiKey),
    visionModel: cred.visionModel,
    ffmpegPath: String(cfg.ffmpegPath || ''),
    frameFps: Number(cfg.frameFps) || 0.5,
    maxFrames: Number(cfg.maxFrames) || 24,
    keepBrowserOpen: cfg.keepBrowserOpen !== false,
    debugPort: effectiveDebugPort(cfg),
    source: cred.source,
  };
}

function runtimeConfig() {
  const cfg = store.getConfig();
  return {
    edgePath: findEdge(cfg.edgePath),
    profileDir: store.dirs.profile,
    debugPort: effectiveDebugPort(cfg),
    keepBrowserOpen: cfg.keepBrowserOpen !== false,
    ffmpegPath: cfg.ffmpegPath || '',
    frameFps: Number(cfg.frameFps) || 0.5,
    maxFrames: Number(cfg.maxFrames) || 24,
    recordFps: Number(cfg.recordFps) || 2,
    recordLimitSec: Number(cfg.recordLimitSec) || 600,
  };
}

// 流式保存上传内容到文件，带大小限制
function streamToFile(req, targetPath, maxBytes) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const out = fs.createWriteStream(targetPath);
    let size = 0;
    let aborted = false;
    const done = (err) => {
      if (aborted) return;
      aborted = true;
      try { out.destroy(); } catch (e) { /* ignore */ }
      if (err) { try { fs.unlinkSync(targetPath); } catch (e) { /* ignore */ } reject(err); }
      else resolve(size);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('文件过大，超出大小限制');
        err.code = 'TOO_LARGE';
        try { req.unpipe(out); } catch (e) { /* ignore */ }
        try { req.resume(); } catch (e) { /* ignore */ }
        done(err);
        return;
      }
      out.write(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      out.end(() => { if (!aborted) { aborted = true; resolve(size); } });
    });
    req.on('error', (e) => done(new Error('上传中断：' + String(e.message || e))));
    out.on('error', (e) => done(new Error('写入文件失败：' + String(e.message || e))));
  });
}

/* ---------- 健康检查与设置 ---------- */

router.get('/health', (req, res) => {
  const cfg = store.getConfig();
  const ff = ffmpeg.findFfmpeg(cfg.ffmpegPath);
  const edge = findEdge(cfg.edgePath);
  const cred = vision.getAiCredentials(cfg);
  res.json({
    ok: true,
    port: (req.socket && req.socket.localPort) || Number(process.env.PORT) || 0,
    ffmpeg: { ok: !!ff, path: ff || '' },
    edge: { ok: !!edge, path: edge || '' },
    ai: { configured: !!(cred.baseUrl && cred.apiKey && cred.visionModel), baseUrl: cred.baseUrl, visionModel: cred.visionModel },
    aiOps: agent.health(),
    debugPort: effectiveDebugPort(cfg),
  });
});

router.get('/settings', (req, res) => {
  res.json({ ok: true, settings: settingsView() });
});

router.post('/settings', (req, res) => {
  const body = req.body || {};
  const cfg = store.getConfig();
  const next = Object.assign({}, cfg);
  if (typeof body.baseUrl === 'string') next.baseUrl = body.baseUrl.trim();
  if (typeof body.apiKey === 'string' && body.apiKey.trim()) next.apiKey = body.apiKey.trim();
  if (typeof body.visionModel === 'string') next.visionModel = body.visionModel.trim();
  if (typeof body.ffmpegPath === 'string') next.ffmpegPath = body.ffmpegPath.trim();
  if (body.frameFps !== undefined && Number.isFinite(Number(body.frameFps))) {
    next.frameFps = Math.min(2, Math.max(0.1, Number(body.frameFps)));
  }
  if (body.maxFrames !== undefined && Number.isFinite(Number(body.maxFrames))) {
    next.maxFrames = Math.min(60, Math.max(4, Math.round(Number(body.maxFrames))));
  }
  if (body.keepBrowserOpen !== undefined) next.keepBrowserOpen = !!body.keepBrowserOpen;
  if (body.debugPort !== undefined && Number.isFinite(Number(body.debugPort))) {
    const p = Math.round(Number(body.debugPort));
    if (p >= 1024 && p <= 65535) next.debugPort = p;
  }
  store.saveConfig(next);
  res.json({ ok: true, settings: settingsView() });
});

/* ---------- 产品库（博道基金官网产品主数据，含 A/C 份额） ---------- */

router.get('/products', (req, res) => {
  const st = products.loadStore();
  let list = Array.isArray(st.products) ? st.products.slice() : [];
  const q = String(req.query.q || '').trim();
  if (q) list = products.matchProducts(q).map((m) => m.product);
  let match = null;
  let matchError = '';
  const draftId = String(req.query.draftId || '').trim();
  if (draftId) {
    if (!DRAFT_ID_RE.test(draftId)) return fail(res, 400, '底稿编号无效');
    let draft = null;
    try {
      const CY = require('../chiying');
      draft = CY.getDraft(draftId);
    } catch (e) { draft = null; }
    if (draft) match = products.matchDraft(draft);
    else matchError = '所选留存底稿不存在，可能已被删除';
  }
  const out = {
    ok: true,
    products: list,
    total: list.length,
    source: st.source || '',
    updatedAt: st.updatedAt || st.fetchedAt || '',
    match,
  };
  if (matchError) out.matchError = matchError;
  res.json(out);
});

router.post('/products/reset', (req, res) => {
  try {
    const st = products.resetProducts();
    res.json({ ok: true, total: st.products.length });
  } catch (e) {
    fail(res, 500, String((e && e.message) || e) || '恢复产品种子失败');
  }
});

router.put('/products', (req, res) => {
  const body = req.body || {};
  let cleaned;
  try {
    cleaned = products.normalizeProducts(body.products);
  } catch (e) {
    return fail(res, 400, String((e && e.message) || e));
  }
  try {
    products.saveStore({ products: cleaned });
  } catch (e) {
    return fail(res, 500, String((e && e.message) || e) || '保存产品库失败');
  }
  res.json({ ok: true, total: cleaned.length });
});

router.get('/products/:id', (req, res) => {
  const product = products.getProduct(req.params.id);
  if (!product) return fail(res, 404, '产品不存在');
  res.json({ ok: true, product });
});

/* ---------- 社区文章（供「从留存底稿发布」选择社区文章作为发布内容） ---------- */

router.get('/community', (req, res) => {
  try {
    const CM = require('../community');
    const list = (CM.listArticles() || []).map((a) => ({
      id: a.id,
      title: a.title || a.filename || a.id,
      columnId: a.columnId || '',
      columnName: a.columnName || '',
      chars: Number(a.chars) || 0,
      imageCount: Number(a.imageCount) || 0,
      hasRich: !!a.hasRich,
      importedAt: a.importedAt || '',
      updatedAt: a.updatedAt || '',
    }));
    res.json({ ok: true, articles: list });
  } catch (e) {
    fail(res, 500, String((e && e.message) || e));
  }
});

router.get('/community/:id', (req, res) => {
  try {
    const CM = require('../community');
    const sid = store.safeId(req.params.id);
    if (!sid) return fail(res, 400, '文章编号无效');
    const article = CM.getArticle(sid);
    if (!article) return fail(res, 404, '社区文章不存在，可能已被删除');
    const pub = CM.articlePublishContent(article);
    return res.json({
      ok: true,
      article: {
        id: article.id,
        title: article.title || '',
        columnId: article.columnId || '',
        columnName: article.columnName || '',
        filename: article.filename || '',
        chars: Number(article.chars) || 0,
        importedAt: article.importedAt || '',
        updatedAt: article.updatedAt || '',
        images: pub.images,
        publish: {
          title: pub.title,
          bodyText: pub.bodyText,
          bodyHtml: pub.bodyHtml,
          html: pub.html,
          imageCount: pub.imageCount,
          paragraphCount: pub.paragraphCount,
          styledParagraphCount: pub.styledParagraphCount,
          chars: pub.chars,
        },
      },
    });
  } catch (e) {
    return fail(res, 500, String((e && e.message) || e));
  }
});

/* ---------- 流程 CRUD ---------- */

function flowSummary(flow) {
  return {
    id: flow.id,
    name: flow.name,
    description: flow.description || '',
    updatedAt: flow.updatedAt || flow.createdAt || '',
    stepCount: Array.isArray(flow.steps) ? flow.steps.length : 0,
    variableCount: Array.isArray(flow.variables) ? flow.variables.length : 0,
  };
}

function loadFlow(id) {
  const sid = store.safeId(id);
  if (!sid) return null;
  return store.readJson(store.flowFile(sid), null);
}

router.get('/flows', (req, res) => {
  let files = [];
  try { files = fs.readdirSync(store.dirs.flows).filter((f) => f.endsWith('.json')); } catch (e) { files = []; }
  const flows = [];
  for (const f of files) {
    const flow = store.readJson(path.join(store.dirs.flows, f), null);
    if (flow && flow.id && Array.isArray(flow.steps)) flows.push(flowSummary(flow));
  }
  flows.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  res.json({ ok: true, flows });
});

router.post('/flows', (req, res) => {
  const body = req.body || {};
  let data;
  if (body.preset === 'demo-shop') {
    data = vision.flowPresetDemoShop();
    if (typeof body.name === 'string' && body.name.trim()) data.name = body.name.trim();
    data.variables = (data.variables || []).map((v) => Object.assign({ bind: '' }, v));
  } else {
    data = vision.sanitizeFlow(body, null);
  }
  const flow = Object.assign({}, data, {
    id: store.newId('f'),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  store.writeJson(store.flowFile(flow.id), flow);
  res.json({ ok: true, flow });
});

router.get('/flows/:id', (req, res) => {
  const flow = loadFlow(req.params.id);
  if (!flow) return fail(res, 404, '流程不存在');
  res.json({ ok: true, flow });
});

router.put('/flows/:id', (req, res) => {
  const existing = loadFlow(req.params.id);
  if (!existing) return fail(res, 404, '流程不存在');
  const data = vision.sanitizeFlow(req.body || {}, existing);
  // 保留已有步骤 id 对应关系：按顺序沿用原 id
  const oldIds = (existing.steps || []).map((s) => s.id).filter(Boolean);
  data.steps.forEach((s, i) => { if (oldIds[i]) s.id = oldIds[i]; });
  const flow = Object.assign({}, existing, data, {
    id: existing.id,
    createdAt: existing.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  store.writeJson(store.flowFile(flow.id), flow);
  res.json({ ok: true, flow });
});

router.delete('/flows/:id', (req, res) => {
  const sid = store.safeId(req.params.id);
  if (!sid) return fail(res, 400, '流程编号无效');
  const info = runner.activeInfo();
  if (info && info.flowId === sid) return fail(res, 409, '该流程正在运行，请先停止运行后再删除');
  const file = store.flowFile(sid);
  if (!fs.existsSync(file)) return fail(res, 404, '流程不存在');
  try { fs.unlinkSync(file); } catch (e) { return fail(res, 500, '删除失败'); }
  res.json({ ok: true });
});

/* ---------- 视频学习（上传 → 抽帧 → AI 解析） ---------- */

function sampleFrameList(frames, cap) {
  const list = Array.isArray(frames) ? frames.slice() : [];
  const limit = Math.max(4, Math.min(60, Number(cap) || 24));
  if (list.length <= limit) return list;
  const out = [];
  for (let i = 0; i < limit; i++) {
    out.push(list[Math.round((i * (list.length - 1)) / (limit - 1))]);
  }
  return out;
}

async function runAnalyzeJob(job, { vid, videoPath, frames, durationSec, fps, events, startedAt }) {
  const cfg = runtimeConfig();
  const outDir = path.join(store.videoDir(vid), 'frames');
  const rawList = Array.isArray(events) ? events : [];
  const alreadyNormalized = rawList.length > 0 && rawList.every((e) => e && e.ts === undefined && typeof e.t === 'number');
  const normalizedEvents = alreadyNormalized ? rawList : recordEvents.normalizeEvents(rawList, startedAt);
  const evSummary = recordEvents.summarizeEvents(normalizedEvents);
  const useEvents = evSummary.actionable > 0;
  let ex;
  if (Array.isArray(frames) && frames.length) {
    // 内嵌浏览器录制：画面帧已在录制时写入磁盘，直接抽样（事件路径下帧只作预览与兜底）
    job.stage = 'extracting';
    job.message = '正在整理内嵌浏览器画面（共 ' + frames.length + ' 帧）…';
    const ordered = frames.slice().sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
    ex = {
      durationSec: Number(durationSec) || 0,
      fps: Number(fps) || 0,
      frames: ordered,
      sampled: sampleFrameList(ordered, cfg.maxFrames),
    };
  } else {
    job.stage = 'extracting';
    job.message = '正在抽取视频帧…';
    ex = await ffmpeg.extractFrames({
      ffmpegPath: cfg.ffmpegPath,
      videoPath,
      outDir,
      fps: cfg.frameFps,
      maxFrames: cfg.maxFrames,
    });
  }
  job.video = {
    id: vid,
    durationSec: ex.durationSec,
    fps: ex.fps,
    frameCount: ex.frames.length,
    mode: useEvents ? 'events' : 'frames',
    eventCount: evSummary.actionable,
    frames: ex.frames.map((f) => ({
      index: f.index,
      timeSec: f.timeSec,
      url: '/api/autoop/videos/' + vid + '/frame/' + f.name,
    })),
  };
  if (normalizedEvents.length) {
    try {
      store.writeJson(path.join(store.videoDir(vid), 'events.json'), {
        vid,
        capturedAt: new Date().toISOString(),
        durationSec: ex.durationSec,
        startUrl: recordEvents.firstPageUrl(normalizedEvents),
        summary: evSummary,
        events: normalizedEvents,
      });
    } catch (e) { /* 事件文件保存失败不影响解析 */ }
    job.events = evSummary;
  }
  const labConfig = Object.assign({}, store.getConfig(), { frameFps: cfg.frameFps, maxFrames: cfg.maxFrames });
  let analysis;
  if (useEvents) {
    const prepared = recordEvents.eventsForAi(normalizedEvents, { maxEvents: 180 });
    job.stage = 'analyzing';
    job.message = '正在 AI 按真实操作事件整理流程（' + evSummary.actionable + ' 个操作）…';
    analysis = await vision.analyzeEvents({
      events: prepared.events,
      meta: { firstUrl: recordEvents.firstPageUrl(normalizedEvents), durationSec: ex.durationSec, scrollCount: prepared.scrollCount },
      labConfig,
    });
  } else {
    job.stage = 'analyzing';
    job.message = '正在 AI 解析操作流程（共 ' + ex.sampled.length + ' 帧）…';
    analysis = await vision.analyzeFrames({ sampled: ex.sampled, labConfig });
  }
  job.stage = 'saving';
  job.message = '正在保存流程草稿…';
  const flow = Object.assign({}, analysis.flow, {
    id: store.newId('f'),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  flow.videoId = vid;
  flow.variables = (flow.variables || []).map((v) => Object.assign({ bind: '' }, v));
  store.writeJson(store.flowFile(flow.id), flow);
  job.flowId = flow.id;
  job.analysis = { model: analysis.model, source: analysis.source, summary: flow.description || '', mode: useEvents ? 'events' : 'frames' };
  job.status = 'done';
  job.message = useEvents ? '解析完成，已按真实操作事件生成流程草稿' : '解析完成，已生成流程草稿';
  job.finishedAt = new Date().toISOString();
}

// 创建一个“抽帧 → AI 解析 → 保存草稿”后台任务；上传视频与结束录屏共用
function enqueueAnalyzeJob({ vid, videoPath, frames, durationSec, fps, events, startedAt, initialMessage }) {
  const job = {
    id: store.newId('j'),
    status: 'running',
    stage: 'extracting',
    message: initialMessage || '已收到视频，准备抽帧…',
    createdAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  // 控制内存中的任务数量
  if (jobs.size > 80) {
    const old = Array.from(jobs.keys()).slice(0, jobs.size - 80);
    for (const k of old) jobs.delete(k);
  }
  runAnalyzeJob(job, { vid, videoPath, frames, durationSec, fps, events, startedAt }).catch((e) => {
    job.status = 'error';
    job.message = '解析失败';
    job.error = String(e && e.message ? e.message : e);
    job.finishedAt = new Date().toISOString();
  });
  return job;
}

/* ---------- 内嵌浏览器：无头 Edge 实时画面（SSE）+ 平台页面内输入转发 ---------- */

const embed = { latestFrame: '', subscribers: new Set(), startedFor: null, chooser: null, pendingFrame: '', frameTimer: null, lastFrameSentAt: 0 };

function embedWriteAll(payload) {
  for (const sub of embed.subscribers) {
    try {
      // 慢客户端/切到后台的页面不堆积：缓冲过多就跳帧
      if (Number(sub.writableLength) > 1024 * 1024) continue;
      sub.write(payload);
    } catch (e) { /* ignore */ }
  }
}

function embedBroadcast(event, obj) {
  embedWriteAll('event: ' + event + '\ndata: ' + JSON.stringify(obj || {}) + '\n\n');
}

// 画面帧合并限流：浏览器合成帧率可能 60fps，这里最多约 18fps 发给页面，始终补发最新一帧
function flushEmbedFrame() {
  embed.frameTimer = null;
  const data = embed.pendingFrame;
  embed.pendingFrame = '';
  if (!data) return;
  embed.lastFrameSentAt = Date.now();
  embedWriteAll('data: ' + data + '\n\n');
}

function pushEmbedFrame(data) {
  if (!data) return;
  embed.pendingFrame = data;
  if (!embed.subscribers.size) { embed.pendingFrame = ''; return; }
  const gap = 55;
  const wait = gap - (Date.now() - (embed.lastFrameSentAt || 0));
  if (wait <= 0) {
    if (embed.frameTimer) { clearTimeout(embed.frameTimer); embed.frameTimer = null; }
    flushEmbedFrame();
  } else if (!embed.frameTimer) {
    embed.frameTimer = setTimeout(flushEmbedFrame, wait);
  }
}

async function embedBrowser() {
  const b = await runner.ensureBrowser(runtimeConfig());
  embed.browser = b;
  if (!b._embedHooked) {
    b._embedHooked = true;
    b.onScreencastFrame = (frame) => {
      if (!frame || !frame.data) return;
      embed.latestFrame = frame.data;
      pushEmbedFrame(frame.data);
    };
  }
  if (embed.startedFor !== b) {
    embed.startedFor = b;
    try { await b.startScreencast({ quality: 55 }); } catch (e) { embed.startedFor = null; }
  }
  if (!b._fileChooserHooked) {
    b._fileChooserHooked = true;
    b.onFileChooserOpened = (params) => {
      embed.chooser = {
        backendNodeId: params && params.backendNodeId ? params.backendNodeId : null,
        mode: (params && params.mode) || 'selectSingle',
        ts: Date.now(),
      };
      embedBroadcast('chooser', { pending: true, mode: embed.chooser.mode, ts: embed.chooser.ts });
    };
    // 拦截网页弹出的系统文件选择框（无头浏览器里用户看不到原生文件对话框），改由平台页面弹出选文件提示
    try { await b.send('Page.setInterceptFileChooserDialog', { enabled: true }, 5000); } catch (e) { /* 旧版浏览器不支持时退回按页面上的上传框 */ }
  }
  return b;
}

router.get('/embed/frame', (req, res) => {
  if (!embed.latestFrame) return fail(res, 404, '暂无画面');
  res.setHeader('Content-Type', 'image/jpeg');
  res.send(Buffer.from(embed.latestFrame, 'base64'));
});

router.get('/embed/stream', asyncRoute(async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  try { await embedBrowser(); } catch (e) { /* 浏览器启动失败时等待下次重连 */ }
  res.write('retry: 1500\n\n');
  if (embed.chooser) res.write('event: chooser\ndata: ' + JSON.stringify({ pending: true, mode: embed.chooser.mode, ts: embed.chooser.ts }) + '\n\n');
  if (embed.latestFrame) res.write('data: ' + embed.latestFrame + '\n\n');
  embed.subscribers.add(res);
  const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (e) { /* ignore */ } }, 15000);
  req.on('close', () => { clearInterval(hb); embed.subscribers.delete(res); });
}));

router.get('/embed/status', asyncRoute(async (req, res) => {
  const info = await runner.browserStatus();
  res.json({
    ok: true,
    browser: info,
    chooser: { pending: !!embed.chooser, mode: embed.chooser ? embed.chooser.mode : '' },
  });
}));

router.post('/embed/open', asyncRoute(async (req, res) => {
  const raw = String((req.body || {}).url || '').trim();
  if (!raw) return fail(res, 400, '缺少网址');
  let target = raw;
  if (/^https?:\/\//i.test(target)) { /* keep */ }
  else if (target.startsWith('/')) target = requestBaseUrl(req) + target;
  else target = 'http://' + target;
  if (embed.chooser) { embed.chooser = null; embedBroadcast('chooser', { pending: false }); }
  const b = await embedBrowser();
  await b.navigate(target);
  const info = await b.currentPageInfo();
  res.json({ ok: true, browser: { open: true, url: info.url, title: info.title } });
}));

router.post('/embed/navigate', asyncRoute(async (req, res) => {
  const raw = String((req.body || {}).url || '').trim();
  if (!raw) return fail(res, 400, '请输入网址');
  let target = raw;
  if (/^https?:\/\//i.test(target) || target.startsWith('/')) {
    if (target.startsWith('/')) target = requestBaseUrl(req) + target;
  } else if (/^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/i.test(target)) {
    target = 'http://' + target;
  } else {
    target = 'https://' + target;
  }
  if (embed.chooser) { embed.chooser = null; embedBroadcast('chooser', { pending: false }); }
  const b = await embedBrowser();
  await b.navigate(target);
  const info = await b.currentPageInfo();
  res.json({ ok: true, browser: { open: true, url: info.url, title: info.title } });
}));

router.post('/embed/action', asyncRoute(async (req, res) => {
  const act = String((req.body || {}).action || '');
  const b = await embedBrowser();
  if (act === 'back') { try { await b.evaluate('history.back()'); } catch (e) { /* ignore */ } }
  else if (act === 'forward') { try { await b.evaluate('history.forward()'); } catch (e) { /* ignore */ } }
  else if (act === 'reload') { try { await b.send('Page.reload', { ignoreCache: false }, 8000); } catch (e) { /* ignore */ } }
  await new Promise((r) => setTimeout(r, 350));
  const info = await b.currentPageInfo();
  res.json({ ok: true, browser: { open: true, url: info.url, title: info.title } });
}));

router.post('/embed/input', asyncRoute(async (req, res) => {
  const body = req.body || {};
  const kind = String(body.kind || '');
  const b = await embedBrowser();
  if (kind === 'click') {
    const x = Math.max(0, Math.min(1365, Number(body.x) || 0));
    const y = Math.max(0, Math.min(859, Number(body.y) || 0));
    await b.dispatchClick(x, y, 'left');
  } else if (kind === 'text') {
    const t = String(body.text === undefined || body.text === null ? '' : body.text).slice(0, 20000);
    if (t) await b.insertTextAt(t);
  } else if (kind === 'key') {
    await b.pressKey(String(body.key || ''));
  } else if (kind === 'wheel') {
    const x = Math.max(0, Math.min(1365, Number(body.x) || 0));
    const y = Math.max(0, Math.min(859, Number(body.y) || 0));
    await b.dispatchWheel(x, y, 0, Math.max(-1200, Math.min(1200, Number(body.dy) || 0)));
  } else if (kind === 'drag') {
    const x1 = Math.max(0, Math.min(1365, Number(body.x1 !== undefined ? body.x1 : body.x) || 0));
    const y1 = Math.max(0, Math.min(859, Number(body.y1 !== undefined ? body.y1 : body.y) || 0));
    const x2 = Math.max(0, Math.min(1365, Number(body.x2) || 0));
    const y2 = Math.max(0, Math.min(859, Number(body.y2) || 0));
    const ms = Math.max(120, Math.min(3000, Number(body.ms) || 0));
    const steps = Number(body.steps) || 0;
    await b.dispatchDrag(x1, y1, x2, y2, { durationMs: ms, steps });
  } else {
    return fail(res, 400, '未知输入类型');
  }
  res.json({ ok: true });
}));

// 把平台页面上选的本地文件注入内嵌浏览器的 file input（fileChooser 被拦截后由此闭环）
router.post('/embed/file', asyncRoute(async (req, res) => {
  const raw = String((req.body || {}).file || '').trim();
  if (!raw) return fail(res, 400, '请先选择要上传的文件');
  const abs = path.resolve(raw);
  const uploadsRoot = path.resolve(store.dirs.uploads) + path.sep;
  if (!abs.startsWith(uploadsRoot)) return fail(res, 400, '只能使用本页面选择上传的文件');
  if (!fs.existsSync(abs)) return fail(res, 404, '上传的文件不存在，请重新选择');
  const b = await embedBrowser();
  const chooser = embed.chooser;
  let method = '';
  let lastErr = null;
  if (chooser && chooser.backendNodeId) {
    try {
      await b.send('DOM.setFileInputFiles', { files: [abs], backendNodeId: chooser.backendNodeId }, 8000);
      method = 'backendNodeId';
    } catch (e) { lastErr = e; }
  }
  if (!method) {
    try {
      const rr = await b.send('Runtime.evaluate', {
        expression: "(function(){var a=Array.prototype.slice.call(document.querySelectorAll('input[type=file]')); if(!a.length) return null; var el=a.filter(function(e){return e.offsetParent!==null;})[0]||a[0]; return el;})()",
        returnByValue: false,
      }, 6000);
      const objectId = rr && rr.result && rr.result.objectId;
      if (!objectId) {
        return fail(res, 400, '内嵌浏览器页面上没找到文件上传框，请先点击网页里的「上传图片」按钮' + (lastErr ? '（' + (lastErr.message || lastErr) + '）' : ''));
      }
      await b.send('DOM.setFileInputFiles', { files: [abs], objectId }, 8000);
      method = 'objectId';
      try { await b.send('Runtime.releaseObject', { objectId }, 3000); } catch (e) { /* ignore */ }
    } catch (e) {
      return fail(res, 500, '把文件交给内嵌浏览器失败：' + (e && e.message ? e.message : e));
    }
  }
  embed.chooser = null;
  embedBroadcast('chooser', { pending: false });
  await new Promise((r) => setTimeout(r, 350));
  let inputFileName = '';
  try {
    inputFileName = String(await b.evaluate("(function(){var a=Array.prototype.slice.call(document.querySelectorAll('input[type=file]')); for(var i=0;i<a.length;i++){ if(a[i].files && a[i].files.length){ return a[i].files[0].name; } } return '';})()") || '');
  } catch (e) { /* ignore */ }
  // 录制期间：若 change 事件没被页面回传，这里补记一条 upload 事件（保证上传步骤有目标）
  if (embedRec.active && inputFileName) {
    try {
      const has = (b.manualEvents || []).some((e) => e && e.kind === 'upload' && String(e.value || '') === inputFileName);
      if (!has) {
        let up = null;
        try {
          const raw = await b.evaluate("JSON.stringify((function(){var fn=" + JSON.stringify(inputFileName) + ";var a=Array.prototype.slice.call(document.querySelectorAll('input[type=file]'));for(var i=0;i<a.length;i++){var el=a[i];try{if(el.files&&el.files[0]&&el.files[0].name===fn){var lb='';if(el.labels&&el.labels[0])lb=(el.labels[0].innerText||'').trim();else{var p=el.closest('label');if(p)lb=(p.innerText||'').trim();}if(!lb)lb=String(el.getAttribute('aria-label')||'');return{text:String(lb).replace(/\\s+/g,' ').slice(0,60),placeholder:String(el.getAttribute('placeholder')||'').slice(0,60),selector:el.id?'#'+el.id:'input[type=file]'};}}catch(e){}}return null;})())");
          up = raw ? JSON.parse(raw) : null;
        } catch (e2) { up = null; }
        b.pushManualEvent({
          kind: 'upload', tag: 'input',
          text: up && up.text ? up.text : '',
          field: up && up.text ? up.text : '',
          selector: (up && up.selector) || 'input[type=file]',
          placeholder: (up && up.placeholder) || '',
          value: inputFileName,
        });
      }
    } catch (e3) { /* ignore */ }
  }
  res.json({ ok: true, file: path.basename(abs), inputFileName, method });
}));

// 用户取消这次选择文件：清掉待选状态并通知页面隐藏提示
router.post('/embed/chooser-cancel', (req, res) => {
  embed.chooser = null;
  embedBroadcast('chooser', { pending: false });
  res.json({ ok: true });
});

/* ---------- 桌面窗口：列出用户桌面上的浏览器/任意窗口，运行时直接操作所选窗口 ---------- */

router.get('/windows', asyncRoute(async (req, res) => {
  const windows = await desktop.listWindows();
  res.json({ ok: true, windows });
}));

router.post('/windows/open-url', asyncRoute(async (req, res) => {
  const body = req.body || {};
  const hwnd = String(body.hwnd || '').trim();
  if (!/^\d+$/.test(hwnd)) return fail(res, 400, '窗口编号无效');
  const raw = String(body.url || '').trim();
  if (!raw) return fail(res, 400, '没有起始网址');
  let target = raw;
  if (/^https?:\/\//i.test(raw)) target = raw;
  else if (raw.startsWith('/')) target = requestBaseUrl(req) + raw;
  else target = 'http://' + raw;
  const r = await desktop.runHelper(['openurl', hwnd, target], 20000);
  if (!r || !r.ok) return fail(res, 500, (r && r.error) || '在目标窗口打开网址失败');
  res.json({ ok: true, url: target });
}));

/* ---------- 工作浏览器：先由用户打开目标网页，运行时就地接管 ---------- */

router.get('/browser/status', asyncRoute(async (req, res) => {
  const info = await runner.browserStatus();
  res.json({ ok: true, browser: info });
}));

router.post('/browser/open', asyncRoute(async (req, res) => {
  const url = String((req.body || {}).url || '').trim();
  const info = await runner.openBrowser(runtimeConfig(), url, requestBaseUrl(req));
  res.json({ ok: true, browser: info });
}));

/* ---------- 内嵌浏览器录制：只录内嵌浏览器画面，不录桌面 ---------- */
// 录制期间只从 CDP screencast 画面取样，桌面上切窗口、去电商平台复制内容都不会被录进去；
// 画面帧直接写进 videos/<vid>/frames，停止后交给 AI 解析（不需要 ffmpeg）。
const EMBED_REC_MAX_FRAMES = 480;
const embedRec = {
  active: false, vid: '', dir: '', startedAt: 0, limitSec: 600, fps: 2,
  frames: [], timer: null, lastHash: '', capturing: false, size: 0,
};

function embedRecStatus() {
  if (!embedRec.active) return { recording: false };
  const b = embed.browser;
  const events = b && Array.isArray(b.manualEvents) ? b.manualEvents.length : 0;
  return {
    recording: true,
    mode: 'embed',
    startedAt: new Date(embedRec.startedAt).toISOString(),
    elapsedMs: Math.max(0, Date.now() - embedRec.startedAt),
    limitSec: embedRec.limitSec,
    fps: embedRec.fps,
    frames: embedRec.frames.length,
    events,
  };
}

async function grabEmbedFrame(b) {
  if (embed.latestFrame) return embed.latestFrame;
  try {
    const shot = await b.send('Page.captureScreenshot', { format: 'jpeg', quality: 72 }, 6000);
    if (shot && shot.data) { embed.latestFrame = shot.data; return shot.data; }
  } catch (e) { /* ignore */ }
  return '';
}

async function captureEmbedFrame(force) {
  if (!embedRec.active || embedRec.capturing) return;
  const elapsed = Date.now() - embedRec.startedAt;
  if (!force && elapsed > embedRec.limitSec * 1000) return;
  if (embedRec.frames.length >= EMBED_REC_MAX_FRAMES) return;
  embedRec.capturing = true;
  try {
    const b = await embedBrowser();
    if (!embedRec.active) return;
    const data = await grabEmbedFrame(b);
    if (!data) return;
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) return;
    const hash = crypto.createHash('md5').update(buf).digest('hex');
    if (hash === embedRec.lastHash) return;
    embedRec.lastHash = hash;
    const idx = embedRec.frames.length + 1;
    const name = 'frame_' + String(idx).padStart(4, '0') + '.jpg';
    const file = path.join(embedRec.dir, name);
    fs.writeFileSync(file, buf);
    embedRec.size += buf.length;
    embedRec.frames.push({ index: idx, timeSec: Number((elapsed / 1000).toFixed(2)), file, name });
  } catch (e) { /* 单帧失败不影响录制 */ }
  finally { embedRec.capturing = false; }
}

router.get('/record/status', (req, res) => {
  res.json({ ok: true, recording: embedRecStatus() });
});

router.post('/record/start', asyncRoute(async (req, res) => {
  if (embedRec.active) return fail(res, 409, '当前已有录制正在进行，请先停止');
  const cfg = runtimeConfig();
  let b;
  try { b = await embedBrowser(); } catch (e) { return fail(res, 500, '内嵌浏览器启动失败：' + (e && e.message ? e.message : e)); }
  // 等首帧（启动 screencast 后一般很快就有；没有时用 CDP 主动截一张）
  const deadline = Date.now() + 6000;
  while (!embed.latestFrame && Date.now() < deadline) await new Promise((r) => setTimeout(r, 120));
  if (!embed.latestFrame) {
    try { await grabEmbedFrame(b); } catch (e) { /* ignore */ }
  }
  const useFps = Math.min(4, Math.max(1, Number(cfg.recordFps) || 2));
  const limitSec = Math.min(1800, Math.max(10, Number(cfg.recordLimitSec) || 600));
  const vid = store.newId('v');
  const dir = path.join(store.videoDir(vid), 'frames');
  fs.mkdirSync(dir, { recursive: true });
  embedRec.active = true;
  embedRec.vid = vid;
  embedRec.dir = dir;
  embedRec.startedAt = Date.now();
  embedRec.limitSec = limitSec;
  embedRec.fps = useFps;
  embedRec.frames = [];
  embedRec.lastHash = '';
  embedRec.capturing = false;
  embedRec.size = 0;
  // 同时开始记录真实操作事件（点击/输入/下拉/上传/跳转），解析时以事件为准
  try { await b.startManualCapture({ maxEvents: 1000 }); } catch (e) { /* 事件录制启动失败时仍保留画面录制 */ }
  await captureEmbedFrame(true);
  embedRec.timer = setInterval(() => { captureEmbedFrame(false).catch(() => {}); }, Math.max(250, Math.round(1000 / useFps)));
  res.json({ ok: true, recording: embedRecStatus() });
}));

router.post('/record/stop', asyncRoute(async (req, res) => {
  if (!embedRec.active) return fail(res, 400, '当前没有正在进行的录制');
  if (embedRec.timer) { clearInterval(embedRec.timer); embedRec.timer = null; }
  let rawEvents = [];
  try {
    const b = embed.browser || await embedBrowser();
    rawEvents = await b.stopManualCapture();
  } catch (e) { rawEvents = []; }
  await captureEmbedFrame(true);
  const rec = embedRec;
  embedRec.active = false;
  const durationMs = Math.max(0, Date.now() - rec.startedAt);
  const events = recordEvents.normalizeEvents(rawEvents, rec.startedAt);
  const evSummary = recordEvents.summarizeEvents(events);
  if (!rec.frames.length && !evSummary.actionable) {
    return fail(res, 400, '没有捕捉到内嵌浏览器里的操作，请先在上方内嵌浏览器打开网页并操作后再试');
  }
  const job = enqueueAnalyzeJob({
    vid: rec.vid,
    frames: rec.frames.slice(),
    durationSec: durationMs / 1000,
    fps: rec.fps,
    events,
    startedAt: rec.startedAt,
    initialMessage: '录制结束（时长 ' + (durationMs / 1000).toFixed(1) + ' 秒，操作事件 ' + evSummary.actionable + ' 条，画面 ' + rec.frames.length + ' 帧），准备 AI 整理流程…',
  });
  res.json({
    ok: true,
    jobId: job.id,
    recording: {
      mode: evSummary.actionable ? 'events' : 'embed',
      durationMs,
      size: rec.size,
      fps: rec.fps,
      frames: rec.frames.length,
      events: events.length,
      actions: evSummary.actionable,
      startedAt: new Date(rec.startedAt).toISOString(),
    },
  });
}));

/* ---------- 视频上传与任务查询 ---------- */

router.post('/videos/analyze', (req, res) => {
  const rawName = String(req.query.name || 'video.mp4');
  const ext = (path.extname(store.safeFile(rawName)).toLowerCase().replace(/[^.a-z0-9]/g, '')) || '.mp4';
  const vid = store.newId('v');
  const videoPath = path.join(store.dirs.videos, vid + ext);
  streamToFile(req, videoPath, 800 * 1024 * 1024).then((size) => {
    if (!size) return fail(res, 400, '未收到视频内容');
    const job = enqueueAnalyzeJob({ vid, videoPath, initialMessage: '已上传视频，准备抽帧…' });
    res.json({ ok: true, jobId: job.id });
  }).catch((e) => {
    if (e && e.code === 'TOO_LARGE') return fail(res, 413, '视频过大，最大支持 800MB');
    fail(res, 500, e && e.message ? e.message : '上传失败');
  });
});

router.get('/jobs/:id', (req, res) => {
  const job = jobs.get(store.safeId(req.params.id));
  if (!job) return fail(res, 404, '任务不存在或已过期');
  res.json({ ok: true, job });
});

router.get('/videos/:vid/frame/:file', (req, res) => {
  const vid = store.safeId(req.params.vid);
  const file = String(req.params.file || '');
  if (!vid || !/^[A-Za-z0-9_.-]+$/.test(file)) return fail(res, 400, '参数无效');
  const p = path.join(store.videoDir(vid), 'frames', file);
  if (!fs.existsSync(p)) return fail(res, 404, '帧不存在');
  res.sendFile(p);
});

router.post('/uploads', (req, res) => {
  const name = store.safeFile(req.query.name || 'file');
  const stored = store.newId('u') + '-' + name;
  const abs = path.join(store.dirs.uploads, stored);
  streamToFile(req, abs, 200 * 1024 * 1024).then((size) => {
    if (!size) return fail(res, 400, '未收到文件内容');
    res.json({ ok: true, upload: { name, path: abs, size, url: '/api/autoop/uploads/' + stored } });
  }).catch((e) => {
    if (e && e.code === 'TOO_LARGE') return fail(res, 413, '文件过大，最大支持 200MB');
    fail(res, 500, e && e.message ? e.message : '上传失败');
  });
});

router.get('/uploads/:stored', (req, res) => {
  const stored = String(req.params.stored || '');
  if (!/^[A-Za-z0-9_.-]+$/.test(stored)) return fail(res, 400, '参数无效');
  const p = path.join(store.dirs.uploads, stored);
  if (!fs.existsSync(p)) return fail(res, 404, '文件不存在');
  res.sendFile(p);
});

/* ---------- 多遍运行批次（同一流程按 A / C 份额连续执行） ---------- */

function batchFile(id) {
  return path.join(store.dirs.batches, store.safeId(id) + '.json');
}

function saveBatch(batch) {
  batches.set(batch.id, batch);
  try { store.writeJson(batchFile(batch.id), batch); } catch (e) { /* 持久化失败不影响内存状态 */ }
}

function loadBatch(id) {
  const sid = store.safeId(id);
  if (!sid) return null;
  if (batches.has(sid)) return batches.get(sid);
  const b = store.readJson(batchFile(sid), null);
  if (b && b.id) batches.set(sid, b);
  return b;
}

// AI 实时操作批次与固定流程共用 /batches 缓存，避免读到旧状态
agent.setBatchHooks({ saveBatch, loadBatch });

function launchBatchPass(batch, index, runtime) {
  const pass = batch.passes && batch.passes[index];
  if (!pass) return { ok: false, status: 500, error: '批次遍数无效' };
  const flow = runtime.flow;
  const runId = pass.runId || store.newId('r');
  pass.runId = runId;
  pass.status = 'running';
  pass.startedAt = new Date().toISOString();
  pass.endedAt = null;
  pass.error = '';
  batch.currentIndex = index;
  batch.currentRunId = runId;
  saveBatch(batch);

  const run = buildRunRecord(flow, runId, {
    source: 'draft',
    draftId: runtime.draftId,
    draftTitle: runtime.draftTitle,
    productId: runtime.productId,
    productName: runtime.productName,
    shareClass: pass.shareClass || '',
    shareClassLabel: pass.shareClassLabel || '',
    batchId: batch.id,
    passIndex: index,
  });
  store.writeJson(store.runFile(runId), run);
  const cfg = runtimeConfig();
  try {
    runner.startRun({
      runId,
      flow,
      values: runtime.passValues[index] || {},
      cfg,
      baseUrl: runtime.baseUrl,
      run,
      targetWindow: runtime.targetWindow,
      persist: (id, data) => store.writeJson(store.runFile(id), data),
      forceNavigateStart: !!flow.startUrl,
      onFinish: (finishedRun) => onBatchPassFinish(batch, index, finishedRun),
    });
  } catch (e) {
    const msg = String((e && e.message) || e) || '启动运行失败';
    try { fs.unlinkSync(store.runFile(runId)); } catch (e2) { /* ignore */ }
    pass.status = 'failed';
    pass.error = msg;
    batch.status = 'failed';
    batch.error = msg;
    batch.endedAt = new Date().toISOString();
    saveBatch(batch);
    return { ok: false, status: 409, error: msg };
  }
  return { ok: true, runId };
}

// 每一遍运行最终结束时触发（runner 已清空 active，可立即/延时启动下一遍）
function onBatchPassFinish(batch, index, run) {
  const status = String((run && run.status) || 'failed');
  const pass = batch.passes && batch.passes[index];
  if (pass) {
    pass.status = status;
    pass.error = (run && run.error) || '';
    pass.endedAt = (run && run.endedAt) || new Date().toISOString();
  }
  const runtime = batchRuntime.get(batch.id);
  const hasNext = status === 'done' && Array.isArray(batch.passes) && index + 1 < batch.passes.length;
  if (hasNext) {
    batch.status = 'running';
    batch.error = null;
    batch.currentRunId = '';
    saveBatch(batch);
    if (!runtime) {
      batch.status = 'failed';
      batch.error = '批次上下文已丢失，无法继续下一遍';
      batch.endedAt = new Date().toISOString();
      saveBatch(batch);
      return;
    }
    setTimeout(() => {
      if (batch.status !== 'running') return;
      launchBatchPass(batch, index + 1, runtime);
    }, 300);
    return;
  }
  batch.status = status === 'done' ? 'done' : (status === 'stopped' ? 'stopped' : 'failed');
  batch.error = status === 'failed' ? ((run && run.error) || '运行失败') : (status === 'stopped' ? '运行已停止' : null);
  batch.endedAt = new Date().toISOString();
  batch.currentRunId = (run && run.id) || batch.currentRunId || '';
  saveBatch(batch);
  batchRuntime.delete(batch.id);
}

const batchRuntime = new Map(); // batchId -> { flow, draftId, draftTitle, productId, productName, baseUrl, targetWindow, passValues }

router.get('/batches', (req, res) => {
  let files = [];
  try { files = fs.readdirSync(store.dirs.batches).filter((f) => f.endsWith('.json')); } catch (e) { files = []; }
  const list = [];
  for (const file of files) {
    const sid = store.safeId(file.replace(/\.json$/i, ''));
    const b = (sid && batches.get(sid)) || store.readJson(path.join(store.dirs.batches, file), null);
    if (b && b.id) list.push(b);
  }
  list.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
  res.json({ ok: true, batches: list.slice(0, 20) });
});

router.get('/batches/:id', (req, res) => {
  const sid = store.safeId(req.params.id);
  if (!sid) return fail(res, 400, '批次编号无效');
  const batch = loadBatch(sid);
  if (!batch) return fail(res, 404, '批次不存在');
  res.json({ ok: true, batch });
});

/* ---------- 运行流程 ---------- */

function validateRunValues(flow, values) {
  const out = {};
  const missing = [];
  for (const v of flow.variables || []) {
    const raw = values && values[v.key];
    const val = raw === undefined || raw === null ? '' : String(raw).trim();
    if (v.type === 'file') {
      if (!val) {
        if (v.required !== false) missing.push(v.label || v.key);
        out[v.key] = '';
      } else {
        // 只允许使用通过本页面上传的文件，避免把本机任意路径交给外部网页
        const abs = path.resolve(val);
        const uploadsRoot = path.resolve(store.dirs.uploads) + path.sep;
        if (!abs.startsWith(uploadsRoot)) {
          return { error: '文件变量「' + (v.label || v.key) + '」只能使用通过本页面上传的文件，请重新选择' };
        }
        if (!fs.existsSync(abs)) {
          return { error: '文件变量「' + (v.label || v.key) + '」对应的文件不存在，请重新选择' };
        }
        out[v.key] = abs;
      }
    } else {
      if (!val && v.required !== false) missing.push(v.label || v.key);
      out[v.key] = val || String(v.defaultValue || '');
    }
  }
  if (missing.length) return { error: '请填写必填变量：' + missing.join('、') };
  return { values: out };
}

function parseTargetWindow(tw) {
  if (tw && /^\d+$/.test(String(tw.hwnd || ''))) {
    return { hwnd: String(tw.hwnd), title: String(tw.title || '').slice(0, 200), proc: String(tw.proc || '').slice(0, 60) };
  }
  return null;
}

function buildRunRecord(flow, runId, extra) {
  return Object.assign({
    id: runId,
    flowId: flow.id,
    flowName: flow.name,
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    currentStepIndex: -1,
    pending: null,
    logs: [],
    steps: flow.steps.map((s, i) => ({
      index: i,
      label: s.label || s.action || ('步骤 ' + (i + 1)),
      action: s.action,
      status: 'pending',
      message: '',
      screenshot: null,
    })),
    error: null,
  }, extra || {});
}

function startRunAndRespond(req, res, { flow, run, runId, values, body, extraRes }) {
  const cfg = runtimeConfig();
  const targetWindow = parseTargetWindow(body && body.targetWindow);
  try {
    runner.startRun({
      runId,
      flow,
      values,
      cfg,
      baseUrl: requestBaseUrl(req),
      run,
      targetWindow,
      persist: (id, data) => store.writeJson(store.runFile(id), data),
    });
  } catch (e) {
    try { fs.unlinkSync(store.runFile(runId)); } catch (e2) { /* ignore */ }
    return fail(res, 409, String((e && e.message) || e) || '已有流程正在运行，请等待结束或先停止');
  }
  return res.json(Object.assign({ ok: true, runId }, extraRes || {}));
}

router.post('/flows/:id/runs', asyncRoute(async (req, res) => {
  const flow = loadFlow(req.params.id);
  if (!flow) return fail(res, 404, '流程不存在');
  if (!Array.isArray(flow.steps) || !flow.steps.length) return fail(res, 400, '流程还没有步骤，请先添加步骤');
  if (runner.isBusy() || agent.isBusy()) return fail(res, 409, '已有流程正在运行，请等待结束或先停止');
  const checked = validateRunValues(flow, (req.body || {}).values);
  if (checked.error) return fail(res, 400, checked.error);

  const runId = store.newId('r');
  const run = buildRunRecord(flow, runId);
  store.writeJson(store.runFile(runId), run);
  return startRunAndRespond(req, res, { flow, run, runId, values: checked.values, body: req.body || {} });
}));

function flowUsesProductBinds(flow) {
  const vars = flow && Array.isArray(flow.variables) ? flow.variables : [];
  return vars.some((v) => {
    if (!v || typeof v !== 'object') return false;
    const type = v.type === 'file' ? 'file' : 'text';
    const b = draftBind.normalizeBind(v.bind, type);
    return b === 'product' || b === 'productFull' || b === 'productCode' || b === 'shareClass' || b === 'shareClassCode';
  });
}

function flowHasShareBind(flow) {
  const vars = flow && Array.isArray(flow.variables) ? flow.variables : [];
  return vars.some((v) => {
    if (!v || typeof v !== 'object') return false;
    const type = v.type === 'file' ? 'file' : 'text';
    const b = draftBind.normalizeBind(v.bind, type);
    return b === 'shareClass' || b === 'shareClassCode';
  });
}

// 计算本次要执行的份额列表：''/未传/字母/both
function resolveShareClasses(product, shareInput) {
  if (!product) return { list: [''] };
  const shares = products.sharesOf(product);
  const classes = [];
  for (const s of shares) {
    const c = String((s && s.class) || '').trim().toUpperCase();
    if (c && classes.indexOf(c) < 0) classes.push(c);
  }
  const ac = classes.filter((c) => c === 'A' || c === 'C');
  if (ac.length > 1) ac.sort((a, b) => (a === 'A' ? -1 : (b === 'A' ? 1 : 0)));
  const passed = !(shareInput === undefined || shareInput === null);
  const raw = passed ? String(shareInput).trim() : '';
  if (!passed) {
    const def = products.normalizeShareClass(product, product.defaultShare) || ac[0] || classes[0] || '';
    return { list: [def] };
  }
  if (raw === '') return { list: [''] };
  if (raw.toLowerCase() === 'both') {
    if (ac.length) return { list: ac };
    if (classes.length) return { list: classes };
    return { list: [''] };
  }
  const cls = products.normalizeShareClass(product, raw);
  if (!cls) return { error: '所选份额类别不存在：' + raw };
  return { list: [cls] };
}

// AI 实时操作（browser-use）：从留存底稿/社区文章 + 产品/份额生成任务，先填写/上传 → 人工确认 → 提交；A/C 多遍连续执行
router.post('/runs/ai-from-draft', asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (runner.isBusy() || agent.isBusy()) return fail(res, 409, '已有任务正在运行，请等待结束或先停止');

  const contentType = String(body.contentType || 'draft') === 'community' ? 'community' : 'draft';
  const isCommunity = contentType === 'community';
  const CM = isCommunity ? require('../community') : null;
  const CY = isCommunity ? null : require('../chiying');
  let draft = null;
  let article = null;
  let articlePub = null;
  let baseInfo = null;
  let draftTitle = '';
  if (isCommunity) {
    const articleId = String(body.articleId || body.draftId || '').trim();
    if (!articleId) return fail(res, 400, '请先选择社区文章');
    if (!DRAFT_ID_RE.test(articleId)) return fail(res, 400, '文章编号无效');
    try { article = CM.getArticle(articleId); } catch (e) { article = null; }
    if (!article) return fail(res, 404, '所选社区文章不存在，可能已被删除');
    articlePub = CM.articlePublishContent(article);
    if (!articlePub.bodyText && !articlePub.imageCount) return fail(res, 400, '所选社区文章没有正文内容，请重新上传 Word');
    draftTitle = String(article.title || article.filename || article.id || articleId);
  } else {
    const draftId = String(body.draftId || '').trim();
    if (!draftId) return fail(res, 400, '请先选择留存底稿');
    if (!DRAFT_ID_RE.test(draftId)) return fail(res, 400, '底稿编号无效');
    try { draft = CY.getDraft(draftId); } catch (e) { draft = null; }
    if (!draft) return fail(res, 404, '所选留存底稿不存在，可能已被删除');
    try { baseInfo = CY.getBaseImage(draftId); } catch (e) { baseInfo = null; }
    if (!baseInfo || !baseInfo.file || !fs.existsSync(baseInfo.file)) {
      return fail(res, 400, '该底稿还没有底图，请先回到留存底稿库点「自动发布」或先生成底图');
    }
    draftTitle = String(draft.title || draft.filename || draft.id || draftId);
  }

  const productIdIn = String(body.productId || '').trim();
  let product = null;
  let draftMatch = null;
  if (productIdIn) {
    product = products.getProduct(productIdIn);
    if (!product) return fail(res, 404, '所选产品不存在');
  } else if (!isCommunity) {
    draftMatch = products.matchDraft(draft);
    if (draftMatch.recommendedId) product = products.getProduct(draftMatch.recommendedId);
  }
  if (!isCommunity && !product) {
    return res.status(400).json({
      ok: false,
      error: '无法确定底稿对应的产品，请选择产品',
      candidates: draftMatch ? draftMatch.candidates : [],
    });
  }
  let shareClasses = [''];
  if (product) {
    const scInfo = resolveShareClasses(product, body.shareClass);
    if (scInfo.error) return fail(res, 400, scInfo.error);
    shareClasses = scInfo.list;
  }

  // 录制视频生成的流程作为 AI 必须遵循的操作路径；未传 flowId 时若仅有一个流程则自动采用
  const flowIdIn = String(body.flowId || '').trim();
  let flow = null;
  if (flowIdIn) {
    flow = loadFlow(flowIdIn);
    if (!flow) return fail(res, 404, '所选录制流程不存在');
    if (!Array.isArray(flow.steps) || !flow.steps.length) return fail(res, 400, '所选录制流程还没有步骤，无法作为 AI 操作路径');
  } else {
    let flowFiles = [];
    try { flowFiles = fs.readdirSync(store.dirs.flows).filter((f) => f.endsWith('.json')); } catch (e) { flowFiles = []; }
    if (flowFiles.length === 1) {
      const only = loadFlow(flowFiles[0].replace(/\.json$/i, ''));
      if (only && Array.isArray(only.steps) && only.steps.length) flow = only;
    }
  }

  const envInfo = agent.health();
  if (!envInfo.ok) return fail(res, 503, 'AI 运行环境未就绪：' + envInfo.error);
  let browserOpen = false;
  try { const binfo = await runner.browserStatus(); browserOpen = !!(binfo && binfo.open); } catch (e) { browserOpen = false; }
  if (!browserOpen) return fail(res, 400, '请先在右侧内嵌浏览器打开目标网页并登录，再开始 AI 自动发布');

  const opts = {
    contentType,
    draft: isCommunity ? article : draft,
    article: isCommunity ? article : null,
    product: product || null,
    shareClasses,
    flow,
    debugPort: effectiveDebugPort(store.getConfig()),
  };
  const ms = Number(body.maxSteps);
  if (Number.isFinite(ms) && ms >= 8) opts.maxSteps = Math.min(80, Math.round(ms));
  const ts = Number(body.timeoutSec);
  if (Number.isFinite(ts) && ts >= 60) opts.timeoutSec = Math.min(900, Math.round(ts));
  const r = agent.startAiBatch(opts);
  if (!r || !r.ok) return fail(res, (r && r.status) || 500, (r && r.error) || '启动 AI 实时操作失败');

  const materialsSummary = isCommunity
    ? {
        contentType: 'community',
        title: article.title || '',
        hasBaseImage: false,
        imageCount: articlePub.imageCount,
        bodyChars: articlePub.chars,
        paragraphCount: articlePub.paragraphCount,
        styledParagraphCount: articlePub.styledParagraphCount,
        flowName: flow ? String(flow.name || '') : '',
        flowStepCount: flow && Array.isArray(flow.steps) ? flow.steps.length : 0,
        shareClasses: r.shareClasses,
        shareLabels: (r.batch.passes || []).map((p) => p.shareClassLabel || p.shareClass || ''),
        productName: product ? product.name || '' : '',
      }
    : {
        title: draftTitle,
        hasBaseImage: true,
        flowName: flow ? String(flow.name || '') : '',
        flowStepCount: flow && Array.isArray(flow.steps) ? flow.steps.length : 0,
        baseImageName: baseInfo && baseInfo.record && baseInfo.record.file ? String(baseInfo.record.file) : '',
        shareClasses: r.shareClasses,
        shareLabels: (r.batch.passes || []).map((p) => p.shareClassLabel || p.shareClass || ''),
        productName: product ? product.name || '' : '',
        productPlatformName: product ? product.platformName || '' : '',
      };
  return res.json({
    ok: true,
    contentType,
    batchId: r.batchId,
    runId: r.runId,
    runIds: r.runIds,
    shareClasses: r.shareClasses,
    product: r.product,
    flow: flow ? { id: String(flow.id || ''), name: String(flow.name || ''), stepCount: Array.isArray(flow.steps) ? flow.steps.length : 0 } : null,
    materialsSummary,
    resolved: [],
    warnings: [],
  });
}));

// 从留存底稿解析变量并启动运行：流程固定，变量值来自所选底稿 + 手动补充值 + 所选产品/份额
router.post('/runs/from-draft', asyncRoute(async (req, res) => {
  const body = req.body || {};
  const flow = loadFlow(body.flowId);
  if (!flow) return fail(res, 404, '流程不存在');
  if (!Array.isArray(flow.steps) || !flow.steps.length) return fail(res, 400, '流程还没有步骤，请先添加步骤');
  if (runner.isBusy() || agent.isBusy()) return fail(res, 409, '已有流程正在运行，请等待结束或先停止');

  const draftId = String(body.draftId || '').trim();
  if (!draftId) return fail(res, 400, '请先选择留存底稿');
  if (!DRAFT_ID_RE.test(draftId)) return fail(res, 400, '底稿编号无效');

  const CY = require('../chiying');
  let draft = null;
  try { draft = CY.getDraft(draftId); } catch (e) { draft = null; }
  if (!draft) return fail(res, 404, '所选留存底稿不存在，可能已被删除');

  const warnings = [];
  const productIdIn = String(body.productId || '').trim();
  let product = null;
  let draftMatch = null;
  if (productIdIn) {
    product = products.getProduct(productIdIn);
    if (!product) return fail(res, 404, '所选产品不存在');
  } else {
    draftMatch = products.matchDraft(draft);
    if (draftMatch.recommendedId) product = products.getProduct(draftMatch.recommendedId);
  }
  if (!product) {
    if (flowUsesProductBinds(flow)) {
      return res.status(400).json({
        ok: false,
        error: '无法确定底稿对应的产品，请选择产品',
        candidates: draftMatch ? draftMatch.candidates : [],
      });
    }
    // 兼容未使用产品/份额变量的旧流程：保持原有行为，不强制产品
  } else if (!productIdIn) {
    warnings.push('已根据底稿自动匹配产品：' + product.name);
  }

  const scInfo = resolveShareClasses(product, body.shareClass);
  if (scInfo.error) return fail(res, 400, scInfo.error);
  const shareClasses = scInfo.list;
  if (shareClasses.length > 1 && !flowHasShareBind(flow)) {
    return fail(res, 400, '这个流程还没有绑定份额变量（{{shareClass}}），无法同时上传 A 类和 C 类，请先在流程编辑里把选份额步骤的值改为 {{shareClass}}');
  }
  if (product && Array.isArray(draftMatch && draftMatch.candidates) && draftMatch.candidates.length > 1 && !productIdIn) {
    const others = draftMatch.candidates.slice(1).filter((c) => c.score === draftMatch.candidates[0].score);
    if (others.length) warnings.push('底稿匹配到多个同分产品，已默认选择「' + product.name + '」，如有误请手动切换产品');
  }

  const draftIdFull = String(draft.id || draftId);
  const draftTitle = String(draft.title || draft.filename || draft.id || draftId);
  const passesData = [];
  for (const cls of shareClasses) {
    let resolvedOut;
    try {
      resolvedOut = draftBind.resolveDraftValues(flow, draft, {
        values: body.values || {},
        product: product || undefined,
        shareClass: cls || '',
      });
    } catch (e) {
      return fail(res, 400, String((e && e.message) || e));
    }
    if (resolvedOut.error) return fail(res, 400, resolvedOut.error);
    const checked = validateRunValues(flow, resolvedOut.values);
    if (checked.error) return fail(res, 400, checked.error);
    passesData.push({ shareClass: cls, resolvedOut, values: checked.values });
  }

  const varTypes = new Map();
  for (const v of flow.variables || []) varTypes.set(String(v.key || ''), v.type === 'file' ? 'file' : 'text');
  const mapResolved = (pd) => pd.resolvedOut.resolved.map((item) => ({
    key: item.key,
    label: item.label,
    bind: item.bind,
    preview: draftBind.previewOf(pd.values[item.key] || '', varTypes.get(item.key) || 'text'),
  }));
  const resolved = mapResolved(passesData[0]);

  const batchId = store.newId('b');
  const batch = {
    id: batchId,
    status: 'running',
    currentIndex: 0,
    currentRunId: '',
    flowId: flow.id,
    flowName: flow.name || '',
    draftId: draftIdFull,
    draftTitle,
    productId: product ? String(product.id || '') : '',
    productName: product ? String(product.name || '') : '',
    passes: passesData.map((pd, i) => ({
      index: i,
      shareClass: pd.shareClass || '',
      shareClassLabel: product ? products.shareLabel(product, pd.shareClass) : '',
      runId: store.newId('r'),
      status: 'pending',
      error: '',
      startedAt: null,
      endedAt: null,
    })),
    startedAt: new Date().toISOString(),
    endedAt: null,
    error: null,
  };
  const runtime = {
    flow,
    draftId: draftIdFull,
    draftTitle,
    productId: batch.productId,
    productName: batch.productName,
    baseUrl: requestBaseUrl(req),
    targetWindow: parseTargetWindow(body.targetWindow),
    passValues: passesData.map((pd) => pd.values),
  };
  saveBatch(batch);
  batchRuntime.set(batchId, runtime);
  const launched = launchBatchPass(batch, 0, runtime);
  if (!launched.ok) {
    batchRuntime.delete(batchId);
    return fail(res, launched.status || 500, launched.error || '启动运行失败');
  }

  const runIds = batch.passes.map((p) => p.runId);
  const productView = product ? {
    id: product.id,
    name: product.name,
    shares: Array.isArray(product.shares) ? product.shares : [],
    platformName: product.platformName || '',
    aliases: Array.isArray(product.aliases) ? product.aliases : [],
  } : null;
  return res.json({
    ok: true,
    batchId,
    runId: runIds[0],
    runIds,
    resolved,
    product: productView,
    shareClasses: batch.passes.map((p) => p.shareClass),
    warnings,
  });
}));

router.get('/runs', (req, res) => {
  let files = [];
  try { files = fs.readdirSync(store.dirs.runs).filter((f) => f.endsWith('.json')); } catch (e) { files = []; }
  const filterFlow = store.safeId(req.query.flowId || '');
  const runs = [];
  for (const f of files) {
    const run = store.readJson(path.join(store.dirs.runs, f), null);
    if (!run || !run.id) continue;
    if (filterFlow && run.flowId !== filterFlow) continue;
    runs.push({
      id: run.id,
      flowId: run.flowId,
      flowName: run.flowName,
      status: run.status,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      currentStepIndex: run.currentStepIndex,
      stepCount: Array.isArray(run.steps) ? run.steps.length : 0,
      source: run.source || '',
      mode: run.mode || '',
      draftId: run.draftId || '',
      draftTitle: run.draftTitle || '',
      productName: run.productName || '',
      shareClass: run.shareClass || '',
      batchId: run.batchId || '',
    });
  }
  runs.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
  const info = runner.activeInfo() || agent.activeInfo();
  res.json({ ok: true, runs: runs.slice(0, 50), activeRunId: (info && info.runId) || '' });
});

router.get('/runs/:id', (req, res) => {
  const sid = store.safeId(req.params.id);
  if (!sid) return fail(res, 400, '运行编号无效');
  const run = store.readJson(store.runFile(sid), null);
  if (!run) return fail(res, 404, '运行记录不存在');
  res.json({ ok: true, run });
});

router.post('/runs/:id/confirm', (req, res) => {
  const approve = !!(req.body && req.body.approve);
  const sid = store.safeId(req.params.id);
  const ok = runner.confirm(sid, approve) || agent.confirm(sid, approve);
  if (!ok) return fail(res, 400, '当前没有等待确认的步骤');
  res.json({ ok: true });
});

router.post('/runs/:id/resume', asyncRoute(async (req, res) => {
  const sid = store.safeId(req.params.id);
  if (!sid) return fail(res, 400, '运行编号无效');
  const r = await agent.resumeRun(sid);
  if (!r || !r.ok) return fail(res, (r && r.status) || 400, (r && r.error) || '从断点继续失败');
  res.json({
    ok: true,
    runId: r.runId || sid,
    phase: r.phase || '',
    replayFrom: r.replayFrom === undefined ? null : r.replayFrom,
    kind: r.kind || '',
    batchId: r.batchId || '',
  });
}));

router.post('/runs/:id/stop', asyncRoute(async (req, res) => {
  const sidStop = store.safeId(req.params.id);
  let stopped = await runner.stop(sidStop);
  if (!stopped) stopped = await agent.stop(sidStop);
  if (!stopped) {
    // 非运行中的记录也允许直接标记停止（防前端状态残留）
    const sid = store.safeId(req.params.id);
    const run = sid ? store.readJson(store.runFile(sid), null) : null;
    if (run && ['running', 'waiting_confirm', 'waiting_user'].includes(run.status)) {
      run.status = 'stopped';
      run.endedAt = new Date().toISOString();
      run.logs = (run.logs || []).concat([{ ts: run.endedAt, level: 'info', msg: '运行已停止' }]);
      store.writeJson(store.runFile(sid), run);
    }
  }
  res.json({ ok: true });
}));

router.get('/runs/:id/screenshot/:file', (req, res) => {
  const sid = store.safeId(req.params.id);
  const file = String(req.params.file || '');
  if (!sid || !/^[A-Za-z0-9_.-]+\.png$/i.test(file)) return fail(res, 400, '参数无效');
  const p = path.join(store.runDir(sid), file);
  if (!fs.existsSync(p)) return fail(res, 404, '截图不存在');
  res.sendFile(p);
});

module.exports = {
  router,
  validateRunValues,
  settingsView,
  runtimeConfig,
  flowSummary,
  loadFlow,
  requestBaseUrl,
  parseTargetWindow,
  effectiveDebugPort,
  jobs,
  store,
  draftBind,
  products,
  batches,
};
