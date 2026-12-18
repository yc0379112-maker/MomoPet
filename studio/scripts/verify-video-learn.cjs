'use strict';
// 验证 public/autoop/video-learn.js（录屏学习侧栏）：
// 只用内存中的 mock DOM / mock fetch / mock api 与假定时器；不启动服务、不调用模型、不读写真实数据。
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const MODULE = path.join(ROOT, 'public', 'autoop', 'video-learn.js');
const settle = () => new Promise((r) => setImmediate(r));

let failed = 0;
let passed = 0;
function check(ok, label, detail) {
  if (ok) { passed += 1; console.log('  [ok] ' + label); }
  else {
    failed += 1;
    console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）'));
  }
}
function section(title) { console.log('\n== ' + title + ' =='); }

/* ---------- 极简假 DOM（只实现 video-learn.js 与 mock 助手实际用到的接口） ---------- */
function matchesSelector(el, sel) {
  sel = String(sel || '').trim();
  if (sel === '*') return true;
  const parts = sel.split('.');
  const tag = parts[0];
  const classes = parts.slice(1).filter(Boolean);
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  const have = String(el.className || '').split(/\s+/).filter(Boolean);
  return classes.every((c) => have.includes(c));
}
class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.className = '';
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this.attributes = {};
    this.dataset = {};
    this.value = '';
    this.files = null;
    this.onclick = null;
    this.onchange = null;
    this.src = '';
    this.alt = '';
    this.title = '';
    this.type = '';
    this.accept = '';
    this.placeholder = '';
    this.autocomplete = '';
  }
  get textContent() {
    let s = this._text;
    for (const c of this.children) s += c.textContent;
    return s;
  }
  set textContent(v) {
    this._text = String(v == null ? '' : v);
    for (const c of this.children) c.parentNode = null;
    this.children = [];
  }
  append(...nodes) {
    for (const n of nodes) {
      if (!n) continue;
      if (n.parentNode) n.parentNode.removeChild(n);
      n.parentNode = this;
      this.children.push(n);
    }
  }
  removeChild(n) {
    const i = this.children.indexOf(n);
    if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; }
    return n;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceChildren(...nodes) { this.textContent = ''; this.append(...nodes); }
  contains(node) {
    if (node === this) return true;
    for (const c of this.children) { if (c.contains && c.contains(node)) return true; }
    return false;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  scrollIntoView() { this.scrolled = true; }
  focus() { this.focused = true; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (matchesSelector(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

/* ---------- mock 数据 ---------- */
function mockFile(name, size, type) {
  return { name, size, type: type === undefined ? 'video/mp4' : type };
}
function defaultTask(overrides) {
  return Object.assign({
    name: '录屏识别任务',
    description: 'mock 任务',
    url: 'https://example.test/publish',
    params: [{ key: 'title', label: '标题', source: 'input', required: true }],
    steps: [
      { action: 'type', label: '填写标题', selector: '#title', value: '{{title}}' },
      { action: 'click', label: '点击查询', selector: '#query', value: '' },
      { action: 'submit', label: '提交发布', selector: '#submit', value: '' }
    ]
  }, overrides || {});
}
function jobResp(job) { return { status: 200, body: { ok: true, job } }; }
const FRAMES = [
  { index: 0, timeSec: 0, url: '/api/autoop/videos/v-mock/frame/frame-1.jpg' },
  { index: 1, timeSec: 5, url: '/api/autoop/videos/v-mock/frame/frame-2.jpg' }
];
const JOB_RUNNING_1 = { status: 'running', stage: 'extracting', message: '正在抽取视频帧…', video: { frames: FRAMES } };
const JOB_RUNNING_2 = { status: 'running', stage: 'analyzing', message: '正在请多模态模型识别操作步骤…', video: { frames: FRAMES, frameCount: 2, durationSec: 12.5 } };
const JOB_DONE = {
  status: 'done', message: '解析完成，已生成流程草稿', flowId: 'f-mock-1',
  video: { frames: FRAMES, frameCount: 2, durationSec: 12.5 },
  analysis: { model: 'mock-vision', mode: 'frames', source: 'frames', summary: 'mock' }
};

/* ---------- harness：mock easy.js 助手 + fake fetch + 假定时器 + mock api ---------- */
function createHarness(options) {
  const scenario = Object.assign({
    health: { status: 200, body: { ok: true, ffmpeg: { ok: true }, ai: { configured: true, visionModel: 'mock-vision' } } },
    upload: { status: 200, body: { ok: true, jobId: 'j-mock-1' } },
    jobs: { 'j-mock-1': [jobResp(JOB_DONE)] },
    learn: { task: defaultTask() }
  }, options || {});

  const box = new El('div');
  box.id = 'easyMode';
  const records = { pages: [], warns: [], homes: 0, reviews: [], apiCalls: [], fetches: [], busy: false };
  const jobCalls = {};
  const timers = new Map();
  let timerSeq = 1;
  let busy = false;

  function setTimeoutMock(fn, ms) {
    const id = timerSeq++;
    timers.set(id, { fn, ms });
    return id;
  }
  function clearTimeoutMock(id) { timers.delete(id); }
  async function fireTimer() {
    const keys = Array.from(timers.keys());
    if (!keys.length) return false;
    const id = keys[0];
    const t = timers.get(id);
    timers.delete(id);
    t.fn();
    await settle();
    return true;
  }

  function el(tag, text, cls, parent) {
    const n = new El(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    (parent || box).append(n);
    return n;
  }
  function warn(e) {
    const msg = e && e.message ? e.message : String(e);
    records.warns.push(msg);
    box.querySelectorAll('.warn.error').forEach((n) => n.remove());
    const d = el('div', msg, 'warn error');
    d.scrollIntoView();
  }
  function page(i, title, desc) {
    records.pages.push({ i, title, desc: desc || '' });
    box.replaceChildren();
    const h = el('header');
    el('i', '咪', '', h);
    el('span', '博道咪', '', h);
    el('small', '内置浏览器 · 测试版', '', h);
    const road = el('div', null, 'road');
    ['打开网页', '示范一次', '换内容做'].forEach((x, j) => el('span', x, j === i ? 'on' : '', road));
    el('h2', title);
    if (desc) el('p', desc, '', box);
  }
  function btn(name, fn, cls) {
    const b = el('button', name, cls || '');
    b.onclick = async () => {
      if (busy || b.disabled) return undefined;
      busy = true;
      records.busy = true;
      b.disabled = true;
      try { return await fn(); }
      catch (e) { warn(e); return undefined; }
      finally { busy = false; records.busy = false; b.disabled = false; }
    };
    return b;
  }
  function field(title, tag) {
    const l = el('label', title);
    const n = el(tag || 'input', null, '', l);
    n.autocomplete = 'off';
    return n;
  }
  function menu(label, pairs) {
    const n = field(label, 'select');
    for (const p of pairs || []) el('option', p[1], '', n).value = p[0];
    return n;
  }
  function home() {
    records.homes += 1;
    page(0, '今天要做什么？', '工作台首页');
    return Promise.resolve();
  }
  function review(t, kind) {
    records.reviews.push({ task: t, kind: kind, argc: arguments.length });
    page(1, '我记住了 ' + (Array.isArray(t.steps) ? t.steps.length : 0) + ' 步', '看一下步骤是否正确。');
  }
  async function api(name, body) {
    records.apiCalls.push({ name: name, body: body });
    if (name === 'learn') {
      const spec = typeof scenario.learn === 'function' ? scenario.learn(body) : scenario.learn;
      if (spec && spec.error) throw new Error(spec.error);
      if (!spec || !spec.task) throw new Error('mock learn 未配置任务');
      return { ok: true, task: JSON.parse(JSON.stringify(spec.task)) };
    }
    throw new Error('mock api 未实现: ' + name);
  }

  function responseFrom(desc) {
    if (desc && desc.network) return Promise.reject(new Error(desc.network === true ? '模拟网络中断' : String(desc.network)));
    const status = (desc && typeof desc.status === 'number') ? desc.status : 200;
    const body = (desc && Object.prototype.hasOwnProperty.call(desc, 'body')) ? desc.body : desc;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      json: async () => JSON.parse(JSON.stringify(body === undefined ? null : body))
    });
  }
  function fetchMock(url, opts) {
    const o = opts || {};
    const method = String(o.method || 'GET').toUpperCase();
    records.fetches.push({ url: url, method: method, headers: o.headers || null, body: o.body });
    let spec;
    if (url === '/api/autoop/health') spec = scenario.health;
    else if (method === 'POST' && url.indexOf('/api/autoop/videos/analyze?name=') === 0) spec = scenario.upload;
    else if (method === 'GET' && url.indexOf('/api/autoop/jobs/') === 0) {
      const jobId = decodeURIComponent(url.slice('/api/autoop/jobs/'.length));
      const n = jobCalls[jobId] || 0;
      jobCalls[jobId] = n + 1;
      const s = scenario.jobs ? scenario.jobs[jobId] : null;
      if (typeof s === 'function') spec = s(jobId, n);
      else if (Array.isArray(s)) spec = s[Math.min(n, s.length - 1)];
      else spec = s || { status: 404, body: { ok: false, error: '任务不存在或已过期' } };
    } else {
      return Promise.reject(new Error('mock 未预期的请求: ' + method + ' ' + url));
    }
    if (typeof spec === 'function') {
      try { return responseFrom(spec(url, o)); }
      catch (e) { return Promise.reject(e); }
    }
    return responseFrom(spec);
  }

  const sandbox = {
    console: console,
    Date: Date,
    setTimeout: setTimeoutMock,
    clearTimeout: clearTimeoutMock,
    fetch: fetchMock,
    encodeURIComponent: encodeURIComponent,
    decodeURIComponent: decodeURIComponent
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(MODULE, 'utf8'), sandbox, { filename: 'video-learn.js' });

  const ui = { api: api, box: box, el: el, btn: btn, field: field, menu: menu, page: page, home: home, review: review, warn: warn };

  function buttons() { return box.querySelectorAll('button'); }
  function buttonByText(part) { return buttons().find((b) => b.textContent.indexOf(part) >= 0) || null; }
  function bizCards() { return buttons().filter((b) => String(b.className).indexOf('bizCard') >= 0); }
  function bizCard(part) { return bizCards().find((b) => b.textContent.indexOf(part) >= 0) || null; }
  function fileInput() { return box.querySelectorAll('input').find((i) => i.type === 'file') || null; }
  function textInput() { return box.querySelectorAll('input').find((i) => i.type === 'text') || null; }
  function selectFile(file) {
    const input = fileInput();
    if (!input) throw new Error('未找到文件选择框');
    input.files = [file];
    input.onchange();
  }
  function lastTitle() {
    const p = records.pages[records.pages.length - 1];
    return p ? p.title : '';
  }
  function jobGets() { return records.fetches.filter((f) => f.method === 'GET' && f.url.indexOf('/api/autoop/jobs/') === 0); }
  function uploadPosts() { return records.fetches.filter((f) => f.method === 'POST' && f.url.indexOf('/api/autoop/videos/analyze?name=') === 0); }

  async function open() {
    sandbox.openVideoLearn(ui);
    await settle();
  }

  return {
    sandbox: sandbox, ui: ui, box: box, scenario: scenario, records: records, timers: timers,
    el: el, btn: btn, page: page, open: open, settle: settle, fireTimer: fireTimer,
    buttons: buttons, buttonByText: buttonByText, bizCards: bizCards, bizCard: bizCard,
    fileInput: fileInput, textInput: textInput, selectFile: selectFile, lastTitle: lastTitle,
    jobGets: jobGets, uploadPosts: uploadPosts
  };
}

(async () => {
  /* ================= 1. 模块与旧接口兼容性 ================= */
  section('模块与旧接口兼容性');
  const source = fs.readFileSync(MODULE, 'utf8');
  check(/global\.openVideoLearn\s*=\s*openVideoLearn/.test(source), '导出 window.openVideoLearn');
  const idxSrc = fs.readFileSync(path.join(ROOT, 'lib', 'autoop', 'index.js'), 'utf8');
  check(idxSrc.includes("router.get('/health'") && idxSrc.includes("router.post('/videos/analyze'") &&
    idxSrc.includes("router.get('/jobs/:id'") && idxSrc.includes("router.get('/videos/:vid/frame/:file'"),
    '旧版视频接口仍存在于 lib/autoop/index.js（无需新建后端路由）');
  const centerSrc = fs.readFileSync(path.join(ROOT, 'lib', 'autoop', 'center.js'), 'utf8');
  check(/async learn\(b\)\{/.test(centerSrc) && centerSrc.includes('planner.learn') && centerSrc.includes("router.post('/:action'"),
    '新版 v2 learn 与 /api/autoop/v2/:action 已存在');
  check(source.includes("'/api/autoop/health'") && source.includes("'/api/autoop/videos/analyze?name='") && source.includes("'/api/autoop/jobs/'"),
    '前端只调用旧版三个接口 + 传入的 api(learn)');

  let threw = false;
  try { createHarness().sandbox.openVideoLearn({}); } catch (e) { threw = true; }
  check(threw, 'openVideoLearn 缺少助手时明确报错');

  /* ================= 2. 选视频、费用提示、明确点击 ================= */
  section('侧栏选视频 / 费用与画面提示 / 明确点击后才学习');
  {
    const h = createHarness();
    await h.open();
    check(h.lastTitle() === '录屏学习', '打开后显示录屏学习页', h.lastTitle());
    const txt = h.box.textContent;
    check(txt.includes('模型调用费用'), '说明可能产生模型调用费用');
    check(txt.includes('画面会发送给模型服务'), '说明录屏画面会发送给模型');
    check(txt.includes('不会自动保存或自动运行'), '说明不会自动保存或运行');
    check(h.fileInput() && h.fileInput().accept === 'video/*', '有视频文件选择框');
    let learnBtn = h.buttonByText('开始学习');
    check(!!learnBtn && learnBtn.disabled === true, '未选视频时「开始学习」禁用');
    check(learnBtn.textContent.includes('上传录屏并把画面发给模型'), '学习按钮文字明确说明会上传并发送画面');
    check(h.records.fetches.some((f) => f.url === '/api/autoop/health' && f.method === 'GET'), '打开时 GET /api/autoop/health 检查环境');
    check(txt.includes('抽帧环境（ffmpeg）：可用') && txt.includes('多模态模型：已配置（mock-vision）'), '显示环境与模型就绪状态');

    const file = mockFile('操作 录屏.mp4', 2 * 1024 * 1024);
    h.selectFile(file);
    learnBtn = h.buttonByText('开始学习');
    check(!!learnBtn && !learnBtn.disabled, '选视频后「开始学习」可点击');
    check(h.uploadPosts().length === 0, '仅选择文件不会自动上传/学习');
    check(h.records.apiCalls.length === 0, '仅选择文件不会调用模型转换接口');
    check(h.box.textContent.includes('操作 录屏.mp4'), '侧栏显示已选文件名');
  }

  /* ================= 3. 文件校验 ================= */
  section('文件校验');
  {
    const h = createHarness();
    await h.open();
    h.selectFile(mockFile('说明.txt', 100, 'text/plain'));
    check(h.buttonByText('开始学习').disabled === true, '非视频文件禁用学习按钮');
    check(h.records.warns.some((w) => w.includes('请选择视频文件')), '非视频文件给出明确提示');
    h.selectFile(mockFile('超大.mp4', 801 * 1024 * 1024));
    check(h.buttonByText('开始学习').disabled === true, '超过 800MB 禁用学习按钮');
    check(h.records.warns.some((w) => w.includes('800MB')), '超过 800MB 给出明确提示');
    h.selectFile(mockFile('空.mp4', 0));
    check(h.buttonByText('开始学习').disabled === true, '空文件禁用学习按钮');
    check(h.records.warns.some((w) => w.includes('空的')), '空文件给出明确提示');
    h.selectFile(mockFile('正常.webm', 1024 * 1024, 'video/webm'));
    check(h.buttonByText('开始学习').disabled === false, '改选有效视频后恢复可点击');
    check(h.box.querySelectorAll('.warn.error').length === 0, '改选有效视频后清掉旧错误提示');
    check(h.uploadPosts().length === 0, '校验失败不会发起上传');
  }

  /* ================= 4. 环境/模型未就绪 ================= */
  section('环境与模型预检');
  {
    const h = createHarness({ health: { status: 200, body: { ok: true, ffmpeg: { ok: true }, ai: { configured: false } } } });
    await h.open();
    h.selectFile(mockFile('ok.mp4', 1024 * 1024));
    check(h.buttonByText('开始学习').disabled === true, '模型未配置时禁用学习按钮');
    check(h.box.textContent.includes('尚未配置多模态模型'), '提示尚未配置多模态模型');
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.uploadPosts().length === 0, '模型未配置时点击不会上传');
    // 重新检查：配置好后允许学习
    h.scenario.health = { status: 200, body: { ok: true, ffmpeg: { ok: true }, ai: { configured: true, visionModel: 'mock-vision-2' } } };
    await h.buttonByText('重新检查模型与抽帧环境').onclick();
    await h.settle();
    check(h.buttonByText('开始学习').disabled === false, '重新检查通过后可开始学习');
    check(h.box.textContent.includes('已配置（mock-vision-2）'), '重新检查后刷新模型名称');
  }
  {
    const h = createHarness({ health: { status: 200, body: { ok: true, ffmpeg: { ok: false }, ai: { configured: true, visionModel: 'm' } } } });
    await h.open();
    h.selectFile(mockFile('ok.mp4', 1024 * 1024));
    check(h.buttonByText('开始学习').disabled === true, '缺少 ffmpeg 时禁用学习按钮');
    check(h.box.textContent.includes('未检测到 ffmpeg'), '提示未检测到 ffmpeg');
  }
  {
    const h = createHarness({ health: { network: '状态服务超时' } });
    await h.open();
    h.selectFile(mockFile('ok.mp4', 1024 * 1024));
    check(h.buttonByText('开始学习').disabled === false, '读取状态失败时仍允许尝试学习');
    check(h.box.textContent.includes('无法读取本机服务状态'), '读取状态失败时给出提示');
  }

  /* ================= 5. 正常流程：上传 → 轮询 → 转换 → 选业务 → review ================= */
  section('正常学习流程与业务转换');
  {
    const h = createHarness({
      jobs: { 'j-mock-1': [jobResp(JOB_RUNNING_1), jobResp(JOB_RUNNING_2), jobResp(JOB_DONE)] }
    });
    await h.open();
    const file = mockFile('操作 录屏.mp4', 3 * 1024 * 1024);
    h.selectFile(file);
    await h.buttonByText('开始学习').onclick();
    await h.settle();

    const posts = h.uploadPosts();
    check(posts.length === 1, '点击后只上传一次');
    check(posts[0].url === '/api/autoop/videos/analyze?name=' + encodeURIComponent('操作 录屏.mp4'), '上传路径与文件名编码正确', posts[0].url);
    check(posts[0].headers && posts[0].headers['Content-Type'] === 'application/octet-stream', '上传使用二进制流 Content-Type');
    check(posts[0].body === file, '上传 body 就是所选视频文件');
    check(h.lastTitle() === '正在学习录屏', '上传后进入进度页');
    check(h.jobGets().length === 1, '上传后立即开始第一次轮询');
    check(h.box.textContent.includes('正在抽取视频帧…'), '进度页显示服务端阶段消息');
    check(h.box.textContent.includes('正在整理录制内容'), '进度页显示阶段明细');
    const imgs1 = h.box.querySelectorAll('img');
    check(imgs1.length === 2 && imgs1[0].src === FRAMES[0].url, '进度页渲染视频帧预览');
    check(h.timers.size === 1, '运行中安排下一次轮询');
    check(h.records.apiCalls.length === 0, '尚未识别完成不调用 learn');

    check(await h.fireTimer(), '执行下一次轮询');
    check(h.jobGets().length === 2, '轮询间隔后再次查询任务');
    check(h.box.textContent.includes('正在请多模态模型识别操作步骤…'), '显示模型识别阶段消息');
    check(h.box.textContent.includes('时长 12.5s') && h.box.textContent.includes('画面 2 帧'), '显示时长与抽帧明细');
    check(h.box.textContent.includes('1.0s') || /\d+\.\ds/.test(h.box.textContent), '显示已用时间');

    check(await h.fireTimer(), '执行识别完成的轮询');
    check(h.jobGets().length === 3, '完成后不再轮询');
    check(h.timers.size === 0, '完成状态没有残留定时器');
    check(h.records.apiCalls.length === 1 && h.records.apiCalls[0].name === 'learn', '识别完成后调用 api(learn) 转换任务');
    check(h.records.apiCalls[0].body && h.records.apiCalls[0].body.flowId === 'f-mock-1', 'learn 传入识别生成的 flowId');
    check(h.lastTitle() === '我识别到 3 个步骤', '转换后显示可编辑步骤预览', h.lastTitle());
    const t = h.box.textContent;
    check(t.includes('模型 mock-vision') && t.includes('按画面识别'), '显示识别模型与来源说明');
    check(t.includes('填写标题') && t.includes('点击查询') && t.includes('提交发布'), '预览识别到的步骤');
    check(h.box.querySelectorAll('details').length === 1 && h.box.querySelectorAll('img').length === 2, '结果页可展开查看画面帧');
    check(t.includes('起始网址：https://example.test/publish'), '显示可用的起始网址');
    check(t.includes('不会保存，也不会自动运行'), '明确说明不会自动保存或运行');
    check(h.bizCards().length === 4, '提供 4 个业务选择');
    check(['社区文章发布', '留存内容提报', '数据查询与下载', '自定义操作'].every((x) => t.includes(x)), '业务选项名称齐全');
    check(h.records.reviews.length === 0, '未选择业务前不进入 review');
    check(h.records.apiCalls.every((c) => c.name === 'learn'), '识别完成后未自动保存或运行任何任务');

    const draft = h.bizCard('留存内容提报');
    check(!!draft, '存在留存内容提报卡片');
    await draft.onclick();
    check(h.records.reviews.length === 1, '点击业务后调用一次 review');
    check(h.records.reviews[0].argc === 2, '按 review(task, kind) 两个参数调用');
    check(h.records.reviews[0].kind === 'draft', '传入所选业务 kind=draft');
    const rt = h.records.reviews[0].task;
    check(rt.url === 'https://example.test/publish', 'review 收到任务保留起始网址');
    check(rt.steps.length === 3 && rt.params.length === 1, 'review 收到完整步骤与参数');
    check(rt.name === '录屏识别任务', 'review 收到任务名称');
    check(h.records.apiCalls.length === 1 && h.records.apiCalls.every((c) => c.name === 'learn'), '选择业务没有自动保存或运行任务');
    check(h.uploadPosts().length === 1 && h.jobGets().length === 3, '选择业务没有重复上传或轮询');
  }

  /* ================= 6. 四种业务 kind 都正确传给 review ================= */
  section('四种业务选择都转换为 review(task, kind)');
  for (const pair of [['article', '社区文章发布'], ['draft', '留存内容提报'], ['query', '数据查询与下载'], ['custom', '自定义操作']]) {
    const h = createHarness();
    await h.open();
    h.selectFile(mockFile('录屏.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    const card = h.bizCard(pair[1]);
    check(!!card, pair[1] + ' 卡片存在');
    if (card) await card.onclick();
    const r = h.records.reviews[0];
    check(h.records.reviews.length === 1 && r.kind === pair[0] && r.argc === 2, pair[1] + ' → review(task, "' + pair[0] + '")');
    check(h.records.apiCalls.every((c) => c.name === 'learn'), pair[1] + ' 没有触发保存或运行');
  }

  /* ================= 7. 缺少起始网址时要求补填 ================= */
  section('录屏未识别出起始网址时补填');
  {
    const h = createHarness({ learn: { task: defaultTask({ url: '' }) } });
    await h.open();
    h.selectFile(mockFile('录屏.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.lastTitle() === '我识别到 3 个步骤', '仍进入步骤预览');
    check(h.box.textContent.includes('补填起始网址'), '提示补填起始网址');
    const urlInput = h.textInput();
    check(!!urlInput && urlInput.placeholder === 'https://…', '提供起始网址输入框');
    const draft = h.bizCard('留存内容提报');
    await draft.onclick();
    check(h.records.reviews.length === 0, '未填起始网址不进入 review');
    check(h.records.warns.some((w) => w.includes('起始网址')), '提示需要填写起始网址');
    check(urlInput && urlInput.focused === true, '校验失败聚焦网址输入框');
    urlInput.value = 'ftp://example.test/publish';
    await h.bizCard('留存内容提报').onclick();
    check(h.records.reviews.length === 0, '非 http(s) 网址不进入 review');
    check(h.records.warns.filter((w) => w.includes('http://')).length >= 1, '提示需 http(s) 开头');
    urlInput.value = ' https://example.test/start ';
    await h.bizCard('留存内容提报').onclick();
    check(h.records.reviews.length === 1, '填写有效起始网址后进入 review');
    check(h.records.reviews[0].argc === 2, '仍按两个参数调用 review');
    check(h.records.reviews[0].task.url === 'https://example.test/start', '起始网址已写入任务');
    check(h.records.reviews[0].kind === 'draft', '业务 kind 正确');
    check(h.records.apiCalls.every((c) => c.name === 'learn'), '仍没有任何保存或运行调用');
  }

  /* ================= 8. 上传失败 ================= */
  section('上传失败提示与重试');
  {
    const h = createHarness({ upload: { status: 500, body: { ok: false, error: '磁盘写满' } } });
    await h.open();
    const file = mockFile('a.mp4', 1024 * 1024);
    h.selectFile(file);
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.lastTitle() === '上传视频失败', '进入上传失败提示页', h.lastTitle());
    check(h.records.warns.some((w) => w.includes('磁盘写满')), '显示服务端错误原因');
    check(h.jobGets().length === 0, '上传失败不开始轮询');
    check(h.timers.size === 0, '上传失败没有定时器');
    check(h.records.apiCalls.length === 0, '上传失败不调用 learn');
    check(!!h.buttonByText('返回选择视频') && !!h.buttonByText('返回工作台'), '提供返回选择视频与返回工作台');
    await h.buttonByText('返回选择视频').onclick();
    await h.settle();
    check(h.lastTitle() === '录屏学习', '返回选择视频页');
    check(h.box.textContent.includes('a.mp4') && h.buttonByText('开始学习').disabled === false, '返回后保留已选文件可直接重试');
    // 服务恢复后重试成功
    h.scenario.upload = { status: 200, body: { ok: true, jobId: 'j-mock-1' } };
    h.scenario.jobs = { 'j-mock-1': [jobResp(JOB_DONE)] };
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.uploadPosts().length === 2, '重试时重新上传一次');
    check(h.lastTitle() === '我识别到 3 个步骤', '重试后正常进入步骤预览');
  }
  {
    const h = createHarness({ upload: { network: '连接被重置' } });
    await h.open();
    h.selectFile(mockFile('b.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.lastTitle() === '上传视频失败', '上传网络异常进入失败页');
    check(h.records.warns.some((w) => w.includes('连接被重置')), '显示网络异常原因');
    check(h.jobGets().length === 0 && h.timers.size === 0, '网络异常不轮询');
  }

  /* ================= 9. 模型/服务端解析失败 ================= */
  section('服务端解析失败');
  {
    const h = createHarness({
      jobs: {
        'j-mock-1': [
          jobResp(JOB_RUNNING_1),
          jobResp({ status: 'error', stage: 'analyzing', message: '解析失败', error: '未配置多模态模型：请先填写配置' })
        ]
      }
    });
    await h.open();
    h.selectFile(mockFile('c.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.timers.size === 1, '运行中安排下一次轮询');
    await h.fireTimer();
    check(h.lastTitle() === '模型没有识别成功', '解析失败进入失败提示页', h.lastTitle());
    check(h.records.warns.some((w) => w.includes('未配置多模态模型')), '显示服务端失败原因');
    check(h.timers.size === 0, '失败后停止轮询');
    check(h.jobGets().length === 2, '失败后不再查询任务');
    check(h.records.apiCalls.length === 0, '解析失败不调用 learn');
    check(!!h.buttonByText('返回选择视频') && !h.buttonByText('重新查询学习进度'), '失败后提供返回选择视频且不误导重试已失败任务');
    await h.fireTimer();
    check(h.jobGets().length === 2, '没有定时器时不会继续轮询');
  }

  /* ================= 10. 轮询请求失败 → 重新查询 ================= */
  section('轮询请求失败与重试查询');
  {
    const h = createHarness({
      jobs: {
        'j-mock-1': [{ network: '临时断开' }, jobResp(JOB_RUNNING_2), jobResp(JOB_DONE)]
      }
    });
    await h.open();
    h.selectFile(mockFile('d.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.lastTitle() === '查询学习进度失败', '轮询请求失败进入失败提示页', h.lastTitle());
    check(h.records.warns.some((w) => w.includes('临时断开')), '显示轮询失败原因');
    check(!!h.buttonByText('重新查询学习进度'), '提供重新查询学习进度');
    check(h.uploadPosts().length === 1 && h.jobGets().length === 1 && h.timers.size === 0, '失败后不自动重复轮询');
    await h.buttonByText('重新查询学习进度').onclick();
    await h.settle();
    check(h.lastTitle() === '正在学习录屏', '重新查询回到进度页');
    check(h.box.textContent.includes('正在请多模态模型识别操作步骤…'), '重新查询显示最新进度');
    check(h.jobGets().length === 2 && h.uploadPosts().length === 1, '重新查询不重复上传');
    check(h.timers.size === 1, '重新查询后继续安排轮询');
    await h.fireTimer();
    check(h.lastTitle() === '我识别到 3 个步骤', '重新查询后正常完成转换');
    check(h.records.apiCalls.length === 1 && h.records.apiCalls[0].name === 'learn', '完成后调用一次 learn');
    check(h.timers.size === 0, '完成后不再轮询');
    await h.bizCard('数据查询与下载').onclick();
    check(h.records.reviews.length === 1 && h.records.reviews[0].kind === 'query', '重试成功后仍可转换为 review 任务');
  }

  /* ================= 11. 任务过期/不存在 ================= */
  section('学习任务不存在或过期');
  {
    const h = createHarness({ jobs: { 'j-mock-1': [{ status: 404, body: { ok: false, error: '任务不存在或已过期' } }] } });
    await h.open();
    h.selectFile(mockFile('e.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.lastTitle() === '查询学习进度失败', '任务过期进入失败页');
    check(h.records.warns.some((w) => w.includes('任务不存在或已过期')), '显示任务过期原因');
    check(!h.buttonByText('重新查询学习进度'), '任务过期不提供无效的重新查询');
    check(!!h.buttonByText('返回选择视频'), '提供返回选择视频');
    check(h.timers.size === 0, '任务过期没有残留定时器');
  }

  /* ================= 12. 识别完成但无 flowId ================= */
  section('识别完成但未返回流程编号');
  {
    const h = createHarness({ jobs: { 'j-mock-1': [jobResp({ status: 'done', message: '解析完成', video: { frames: [], frameCount: 0, durationSec: 3 } })] } });
    await h.open();
    h.selectFile(mockFile('f.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.lastTitle() === '识别完成但没有生成草稿', '提示没有生成流程草稿', h.lastTitle());
    check(h.records.warns.some((w) => w.includes('流程编号')), '失败原因包含流程编号缺失');
    check(h.records.apiCalls.length === 0, '无 flowId 不调用 learn');
    check(h.bizCards().length === 0, '不显示业务选择');
    check(h.timers.size === 0, '没有残留定时器');
  }

  /* ================= 13. learn 转换失败与重试 ================= */
  section('learn 转换失败与重试');
  {
    const h = createHarness({ learn: { error: '旧流程不存在' } });
    await h.open();
    h.selectFile(mockFile('g.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.lastTitle() === '无法生成可编辑任务', 'learn 失败进入失败页', h.lastTitle());
    check(h.records.warns.some((w) => w.includes('旧流程不存在')), '显示 learn 失败原因');
    check(!!h.buttonByText('重新整理成可编辑任务'), '提供重新整理按钮');
    check(h.records.reviews.length === 0 && h.timers.size === 0, '失败后不进入 review 且无定时器');
    h.scenario.learn = { task: defaultTask() };
    await h.buttonByText('重新整理成可编辑任务').onclick();
    await h.settle();
    check(h.lastTitle() === '我识别到 3 个步骤', '重试转换成功进入步骤预览');
    check(h.records.apiCalls.length === 2 && h.records.apiCalls[1].name === 'learn', '重试再次调用 learn');
    check(h.records.apiCalls[1].body.flowId === 'f-mock-1', '重试沿用同一 flowId');
    check(h.jobGets().length === 1 && h.uploadPosts().length === 1, '重试转换不重新上传或轮询');
    await h.bizCard('自定义操作').onclick();
    check(h.records.reviews.length === 1 && h.records.reviews[0].kind === 'custom', '重试后可进入 review');
  }

  /* ================= 14. 离开页面与重新打开会停止旧轮询 ================= */
  section('离开页面 / 重新打开时停止轮询');
  {
    const h = createHarness({
      jobs: { 'j-mock-1': [jobResp(JOB_RUNNING_1), jobResp(JOB_DONE)] }
    });
    await h.open();
    h.selectFile(mockFile('h.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.timers.size === 1 && h.jobGets().length === 1, '运行中已安排下一次轮询');
    const fetchesBefore = h.records.fetches.length;
    h.page(0, '今天要做什么？', '模拟工作台首页重新渲染');
    await h.fireTimer();
    check(h.records.fetches.length === fetchesBefore && h.jobGets().length === 1, '离开学习页后旧轮询不再发请求');
  }
  {
    const h = createHarness({
      jobs: { 'j-mock-1': [jobResp(JOB_RUNNING_1), jobResp(JOB_DONE)] }
    });
    await h.open();
    h.selectFile(mockFile('i.mp4', 1024 * 1024));
    await h.buttonByText('开始学习').onclick();
    await h.settle();
    check(h.timers.size === 1, '首个实例安排了轮询');
    await h.open();
    const fetchesAfterReopen = h.records.fetches.length;
    const fired = await h.fireTimer();
    check(!fired && h.records.fetches.length === fetchesAfterReopen, '重新打开录屏学习会清掉旧实例的轮询定时器');
    check(h.lastTitle() === '录屏学习', '重新打开显示新的选择页');
  }

  /* ================= 15. 返回工作台 ================= */
  section('返回工作台');
  {
    const h = createHarness();
    await h.open();
    await h.buttonByText('‹ 工作台').onclick();
    await h.settle();
    check(h.records.homes === 1, '点击工作台返回会调用 home()');
  }

  console.log('\n通过 ' + passed + ' 项，失败 ' + failed + ' 项');
  if (failed) process.exit(1);
})().catch((e) => {
  console.error('测试运行异常：', e);
  process.exit(1);
});
