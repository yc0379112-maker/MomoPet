// 验证「自动操作」后端移植与留存底稿变量绑定（全部在隔离临时目录中进行，不修改真实 studio-data）
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const { spawn, spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const realDraftPath = path.join(ROOT, 'studio-data', 'chiying', 'drafts', '300-10-23.json');
const testPngPath = path.join(ROOT, 'video-flow-lab', 'data', 'uploads', 'umxpondg52nvrm-test-main.png');

let checks = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('CHECK FAILED: ' + msg);
  checks += 1;
  console.log('  [ok] ' + msg);
}
function eq(a, b, msg) {
  ok(a === b, msg + '（实际=' + JSON.stringify(a).slice(0, 100) + '，期望=' + JSON.stringify(b).slice(0, 100) + '）');
}
function includes(hay, needle, msg) {
  ok(String(hay).indexOf(needle) >= 0, msg);
}
function sleep(ms) { return new Promise((res) => setTimeout(res, ms)); }

const stamp = Date.now() + '-' + Math.floor(Math.random() * 100000);
const unitRoot = path.join(os.tmpdir(), 'autoop-unit-' + stamp);
const e2eRoot = path.join(os.tmpdir(), 'autoop-e2e-' + stamp);

let child = null;
let baseUrl = '';
let serverLogs = [];

function cleanupDirs() {
  for (const dir of [unitRoot, e2eRoot]) {
    for (let i = 0; i < 6; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* retry */ }
      if (!fs.existsSync(dir)) break;
      try { require('child_process').execFileSync('cmd', ['/c', 'ping', '127.0.0.1', '-n', '1', '-w', '300'], { windowsHide: true, stdio: 'ignore' }); } catch (e) { /* ignore */ }
    }
  }
}

async function main() {
  console.log('== 0. 隔离数据目录（STUDIO_DATA_DIR，路径不含点） ==');
  ok(unitRoot.indexOf('.') < 0 && e2eRoot.indexOf('.') < 0, '临时路径不含点号');
  process.env.STUDIO_DATA_DIR = unitRoot;

  const autoop = require(path.join(ROOT, 'lib', 'autoop'));
  const draftBind = require(path.join(ROOT, 'lib', 'autoop', 'draft-bind'));
  const vision = require(path.join(ROOT, 'lib', 'autoop', 'vision'));
  const store = require(path.join(ROOT, 'lib', 'autoop', 'store'));
  const bin = require(path.join(ROOT, 'lib', 'autoop', 'bin'));
  const cdp = require(path.join(ROOT, 'lib', 'autoop', 'cdp'));

  console.log('== 1. 路由模块 require 不启动监听 / 数据目录 ==');
  const reqCode = "const m=require('./lib/autoop');if(!m||!m.router||typeof m.router!=='function'){console.error('router missing');process.exit(2);}console.log(JSON.stringify({dataRoot:m.store.DATA,profile:m.store.dirs.profile}));";
  const reqProc = spawnSync(process.execPath, ['-e', reqCode], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { STUDIO_DATA_DIR: unitRoot }),
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
  });
  ok(reqProc.status === 0 && String(reqProc.stdout || '').indexOf('dataRoot') >= 0, '子进程 require("./lib/autoop") 正常退出且导出 router（未 listen）');
  ok(typeof autoop.router === 'function', 'require("./lib/autoop").router 为函数');
  eq(store.DATA, path.join(unitRoot, 'autoop'), 'store.DATA = ROOT/autoop');
  eq(store.dirs.profile, path.join(unitRoot, 'autoop', 'edge-profile'), '浏览器 profile 位于 ROOT/autoop/edge-profile');
  eq(store.dirs.uploads, path.join(unitRoot, 'autoop', 'uploads'), 'uploads 位于 ROOT/autoop/uploads');
  ok(['flows', 'runs', 'videos', 'uploads', 'profile'].every((k) => fs.existsSync(store.dirs[k])), '启动时自动创建全部数据子目录');

  console.log('== 2. 浏览器端口：默认 9341 / 环境变量 / 配置覆盖 ==');
  const oldPortEnv = process.env.AUTOOP_DEBUG_PORT;
  delete process.env.AUTOOP_DEBUG_PORT;
  eq(autoop.effectiveDebugPort({}), 9341, '默认调试端口 9341');
  process.env.AUTOOP_DEBUG_PORT = '9345';
  eq(autoop.effectiveDebugPort({}), 9345, '环境变量 AUTOOP_DEBUG_PORT 覆盖默认端口');
  eq(autoop.effectiveDebugPort({ debugPort: 9351 }), 9351, '配置项 debugPort 优先');
  if (oldPortEnv === undefined) delete process.env.AUTOOP_DEBUG_PORT; else process.env.AUTOOP_DEBUG_PORT = oldPortEnv;
  const eb = new cdp.EdgeBrowser({ profileDir: store.dirs.profile, debugPort: 9352 });
  eq(eb.debugPort, 9352, 'EdgeBrowser 构造函数接收 debugPort');
  ok(!eb.alive() && !eb.proc, 'EdgeBrowser 构造不启动浏览器进程');

  console.log('== 3. 辅助程序物化（desktop-helper.exe / desktop-popup.ps1） ==');
  const ps1Dst = bin.materializeAsset('desktop-popup.ps1');
  const exeDst = bin.materializeAsset('desktop-helper.exe');
  ok(ps1Dst.indexOf(path.join(unitRoot, 'autoop', 'bin') + path.sep) === 0, 'desktop-popup.ps1 物化到 ROOT/autoop/bin');
  ok(exeDst.indexOf(path.join(unitRoot, 'autoop', 'bin') + path.sep) === 0, 'desktop-helper.exe 物化到 ROOT/autoop/bin');
  ok(fs.readFileSync(ps1Dst).equals(fs.readFileSync(path.join(ROOT, 'lib', 'autoop', 'desktop-popup.ps1'))), '物化后的 ps1 内容与模块内一致');
  ok(fs.statSync(exeDst).size === fs.statSync(path.join(ROOT, 'lib', 'autoop', 'desktop-helper.exe')).size, '物化后的 exe 大小与模块内一致');

  console.log('== 4. AI 配置读取与 Key 掩码 ==');
  const aiCfgPath = path.join(unitRoot, 'data', 'profile', 'ai-config.json');
  fs.mkdirSync(path.dirname(aiCfgPath), { recursive: true });
  fs.writeFileSync(aiCfgPath, JSON.stringify({ values: {
    'bgx.baseUrl': 'https://wb.example.test/v1',
    'bgx.apiKey': 'wb-fake-key-0001',
    'bgx.textModel': 'wb-text-model',
    'bgx.model': 'wb-model',
  } }), 'utf8');
  let cred = vision.getAiCredentials({});
  eq(cred.baseUrl, 'https://wb.example.test/v1', '默认 baseUrl 取工作台 bgx.baseUrl');
  eq(cred.apiKey, 'wb-fake-key-0001', '默认 apiKey 取工作台 bgx.apiKey');
  eq(cred.visionModel, 'wb-text-model', '默认 visionModel 优先取 bgx.textModel');
  eq(cred.source, 'workbench', '无覆盖时 source=workbench');
  cred = vision.getAiCredentials({ visionModel: 'ov-model' });
  eq(cred.visionModel, 'ov-model', 'autoop 配置可覆盖 visionModel');
  eq(cred.apiKey, 'wb-fake-key-0001', '未覆盖字段继续沿用工作台配置');
  eq(cred.source, 'lab', '有覆盖时 source=lab');
  fs.writeFileSync(aiCfgPath, JSON.stringify({ values: {
    'bgx.baseUrl': 'https://wb.example.test/v1',
    'bgx.apiKey': 'wb-fake-key-0001',
    'bgx.model': 'wb-model-only',
  } }), 'utf8');
  cred = vision.getAiCredentials({});
  eq(cred.visionModel, 'wb-model-only', 'bgx.textModel 缺失时回退 bgx.model');

  const fakeSecret = 'sk-unit-secret-0123456789abcdef';
  store.saveConfig({ apiKey: fakeSecret, baseUrl: 'https://override.example.test/v1', visionModel: 'ov-model', keepBrowserOpen: false, debugPort: 9345 });
  const view = autoop.settingsView();
  ok(view.apiKeySet === true, 'settings: apiKeySet=true');
  ok(typeof view.apiKeyMasked === 'string' && view.apiKeyMasked.indexOf(fakeSecret) < 0 && view.apiKeyMasked.indexOf('***') >= 0, 'settings: 仅返回掩码，不含完整 Key');
  ok(JSON.stringify(view).indexOf(fakeSecret) < 0, 'settings: 序列化结果不回显完整 Key');
  eq(view.debugPort, 9345, 'settings: 返回可配置的 debugPort');
  eq(view.keepBrowserOpen, false, 'settings: 返回可配置的 keepBrowserOpen');
  ok(['ffmpegPath', 'frameFps', 'maxFrames', 'baseUrl', 'visionModel', 'source'].every((k) => Object.prototype.hasOwnProperty.call(view, k)), 'settings: 包含完整设置项');
  store.saveConfig({});

  console.log('== 5. 真实底稿 300-10-23 变量绑定解析 ==');
  const realDraft = JSON.parse(fs.readFileSync(realDraftPath, 'utf8'));
  ok(realDraft && Array.isArray(realDraft.sections), '只读读取真实底稿 300-10-23.json');
  const binds = ['mainTitle', 'summary', 'tags', 'action', 'risk', 'body', 'bodyText', 'allText', 'sec:1', 'sec:2', 'sec:3', 'sec:4'];
  const flowAll = {
    variables: binds.map((b, i) => ({ key: 'v' + i, label: b || ('变量' + i), type: 'text', bind: b, required: false })),
  };
  const resAll = draftBind.resolveDraftValues(flowAll, realDraft, { values: {} });
  ok(!resAll.error, '真实底稿全部绑定解析无缺失错误');
  const vals = {};
  resAll.resolved.forEach((r) => { vals[r.bind] = resAll.values[r.key]; });

  eq(vals.mainTitle, '沪深300后市怎么看？', 'mainTitle = 主标题区段文字');
  includes(vals.summary, '海外因素扰动使得A股短期有所承压', 'summary 包含简要说明内容');
  eq(vals.tags, ['外围震荡', '左侧下方文案', '阶段性调整', '右侧上方文案', '聚焦龙头', '右侧下方文案', '相对抗压'].join('\n'), 'tags 为四角文案多行用 \\n 连接');
  includes(vals.action, '您可以怎么做', 'action 包含行动卡首行');
  includes(vals.action, '定投策略', 'action 包含行动卡正文');
  includes(vals.risk, '风险提示', 'risk 包含风险提示内容');
  includes(vals.risk, '本材料仅特定客户交流使用', 'risk 取到风险提示正文');
  includes(vals.body, '近况分析', 'body 包含近况分析（带小标题）');
  includes(vals.body, '后市展望', 'body 包含后市展望（带小标题）');
  includes(vals.body, '看好', 'body 包含看好理由（带小标题）');
  includes(vals.body, '副标题：原因来自三方面', 'body 含文本块内容');
  ok(vals.body.indexOf('近况分析') < vals.body.indexOf('后市展望') && vals.body.indexOf('后市展望') < vals.body.indexOf('看好沪深300的两大理由'), 'body 内容段按底稿顺序用空行连接');
  ok(vals.bodyText.indexOf('近况分析 近期A股为何调整？') < 0 && vals.bodyText.indexOf('后市展望 是否会继续调整？') < 0 && vals.bodyText.indexOf('看好沪深300的两大理由') < 0, 'bodyText 不含小标题');
  includes(vals.bodyText, '中东局势恶化', 'bodyText 含近况分析正文');
  includes(vals.bodyText, '整体来看', 'bodyText 含后市展望正文');
  includes(vals.bodyText, '24年以来长线资金', 'bodyText 含看好理由正文');
  ok(vals.bodyText.indexOf('左侧下方文案') < 0 && vals.bodyText.indexOf('您可以怎么做') < 0, 'bodyText 不含固定版式区段');
  ok(vals['sec:1'].indexOf('近况分析 近期A股为何调整？\n') === 0 && vals['sec:1'].indexOf('中东局势恶化') >= 0 && vals['sec:1'].indexOf('整体来看') < 0, 'sec:1 对应第一个内容段 floor1（含小标题和正文）');
  ok(vals['sec:2'].indexOf('后市展望 是否会继续调整？\n') === 0 && vals['sec:2'].indexOf('整体来看') >= 0, 'sec:2 对应 floor2');
  ok(vals['sec:3'].indexOf('看好沪深300的两大理由\n') === 0 && vals['sec:3'].indexOf('24年以来长线资金') >= 0, 'sec:3 对应 floor3');
  eq(vals['sec:4'], '', 'sec:4 超出内容段数量时为空');
  ok(vals.allText.indexOf('沪深300后市怎么看？') >= 0 && vals.allText.indexOf('外围震荡') >= 0 && vals.allText.indexOf('本材料仅特定客户交流使用') >= 0, 'allText 包含所有区段文字');
  ok(
    vals.allText.indexOf('沪深300后市怎么看？') < vals.allText.indexOf('中东局势恶化') &&
    vals.allText.indexOf('中东局势恶化') < vals.allText.indexOf('整体来看') &&
    vals.allText.indexOf('整体来看') < vals.allText.indexOf('24年以来长线资金') &&
    vals.allText.indexOf('24年以来长线资金') < vals.allText.indexOf('面对震荡行情') &&
    vals.allText.indexOf('面对震荡行情') < vals.allText.indexOf('本材料仅特定客户交流使用'),
    'allText 按底稿区段顺序拼接'
  );
  ok(resAll.resolved.filter((r) => r.preview).every((r) => Array.from(r.preview).length <= 60), 'resolved preview 截断不超过 60 字');
  ok(resAll.resolved.every((r) => typeof r.key === 'string' && typeof r.label === 'string' && typeof r.bind === 'string' && typeof r.preview === 'string'), 'resolved 结构为 { key, label, bind, preview }');

  const miss = draftBind.resolveDraftValues({
    variables: [
      { key: 'a', label: '补充说明', type: 'text', bind: '' },
      { key: 'b', label: '第四段', type: 'text', bind: 'sec:4' },
    ],
  }, realDraft, { values: {} });
  eq(miss.error, '请填写必填变量：补充说明、第四段', '必填缺失返回中文标签列表');
  const optMiss = draftBind.resolveDraftValues({
    variables: [{ key: 'b', label: '第四段', type: 'text', bind: 'sec:4', required: false }],
  }, realDraft, { values: {} });
  eq(optMiss.error, '', '非必填绑定为空不报缺失');
  const manual = draftBind.resolveDraftValues({
    variables: [{ key: 'x', label: '手动', type: 'text', bind: '' }],
  }, realDraft, { values: { x: '  手填值  ' } });
  eq(manual.values.x, '手填值', '未绑定变量取手动值并去除首尾空白');

  console.log('== 6. bind 合法值校验与 sanitizeFlow ==');
  const textBinds = ['mainTitle', 'summary', 'tags', 'action', 'risk', 'body', 'bodyText', 'allText', 'sec:1', 'sec:8'];
  ok(textBinds.every((b) => draftBind.normalizeBind(b, 'text') === b), '文字变量保留全部合法 bind');
  eq(draftBind.normalizeBind(' baseImage ', 'text'), '', '文字变量不能绑定 baseImage');
  eq(draftBind.normalizeBind('baseImage', 'file'), 'baseImage', '文件变量允许绑定 baseImage');
  eq(draftBind.normalizeBind('mainTitle', 'file'), '', '文件变量不能绑定文字项');
  eq(draftBind.normalizeBind('sec:1', 'file'), '', '文件变量不能绑定 sec:1');
  eq(draftBind.normalizeBind('sec:9', 'text'), '', 'sec:9 越界视为非法');
  eq(draftBind.normalizeBind('sec:0', 'text'), '', 'sec:0 视为非法');
  eq(draftBind.normalizeBind('nonsense', 'text'), '', '未知 bind 置空');
  eq(draftBind.normalizeBind(' sec:2 ', 'text'), 'sec:2', 'bind 前后空白被清理');

  const sf = vision.sanitizeFlow({
    name: 'bind 清洗测试',
    startUrl: '/autoop/demo-shop.html',
    variables: [
      { key: 't1', label: '主标题', type: 'text', bind: 'mainTitle' },
      { key: 't2', label: '第三节', type: 'text', bind: ' sec:3 ' },
      { key: 't3', label: '文字底图', type: 'text', bind: 'baseImage' },
      { key: 't4', label: '非法文字', type: 'text', bind: 'no-such-bind' },
      { key: 'f1', label: '底图', type: 'file', bind: 'baseImage' },
      { key: 'f2', label: '非法文件', type: 'file', bind: 'mainTitle' },
      { key: 'u1', label: '未绑定', type: 'text' },
    ],
    steps: [
      { action: 'type', label: '填标题', target: { selector: '#title' }, value: '{{t1}}' },
      { action: 'type', label: '自动变量', target: { selector: '#auto' }, value: '{{autoNew}}' },
      { action: 'submit', label: '提交', target: { selector: '#go' }, confirm: true },
    ],
  }, null);
  const sfMap = {};
  sf.variables.forEach((v) => { sfMap[v.key] = v; });
  eq(sfMap.t1.bind, 'mainTitle', 'sanitizeFlow 保留合法文字 bind');
  eq(sfMap.t2.bind, 'sec:3', 'sanitizeFlow 保留并清理 sec:N bind');
  eq(sfMap.t3.bind, '', 'sanitizeFlow 过滤文字变量的 baseImage');
  eq(sfMap.t4.bind, '', 'sanitizeFlow 过滤非法 bind');
  eq(sfMap.f1.bind, 'baseImage', 'sanitizeFlow 保留文件变量的 baseImage');
  eq(sfMap.f2.bind, '', 'sanitizeFlow 过滤文件变量的非法 bind');
  eq(sfMap.u1.bind, '', '未提供 bind 的变量默认空字符串');
  ok(sfMap.autoNew && sfMap.autoNew.bind === '', '步骤中自动补出的变量 bind 默认为空');
  ok(sf.steps.every((s) => s.id), 'sanitizeFlow 步骤仍正常生成 id');
  eq(vision.flowPresetDemoShop().startUrl, '/autoop/demo-shop.html', 'demo 预设 startUrl 为 /autoop/demo-shop.html');

  console.log('== 7. 新格式 sec1/sec2 与 baseImage 绑定（临时假底稿） ==');
  const fakeDraft = {
    id: 'fake-new',
    title: '假底稿',
    sections: [
      { key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '假主标题' }] },
      { key: 'sec1', label: '内容段一', heading: '第一节 小标题', blocks: [{ type: 'text', text: '第一段 A' }, { type: 'image', image: 'img1' }, { type: 'text', text: '第一段 B' }] },
      { key: 'sec2', label: '内容段二', blocks: [{ type: 'text', text: '第二段 C' }] },
      { key: 'action', label: '行动卡', heading: '行动卡', blocks: [{ type: 'text', text: '假行动卡' }] },
    ],
  };
  const fakeBinds = ['mainTitle', 'action', 'sec:1', 'sec:2', 'sec:3', 'body', 'bodyText', 'allText'];
  const fakeFlow = {
    variables: fakeBinds.map((b, i) => ({ key: 'k' + i, label: b, type: 'text', bind: b, required: false })),
  };
  const fakeRes = draftBind.resolveDraftValues(fakeFlow, fakeDraft, { values: {} });
  const fv = {};
  fakeRes.resolved.forEach((r) => { fv[r.bind] = fakeRes.values[r.key]; });
  eq(fv.mainTitle, '假主标题', '新格式 mainTitle 解析正确');
  eq(fv.action, '假行动卡', '新格式 action 解析正确');
  eq(fv['sec:1'], '第一节 小标题\n第一段 A\n第一段 B', '新格式 sec:1 含小标题与文本块（跳过图片）');
  eq(fv['sec:2'], '内容段二\n第二段 C', '新格式 sec:2 无 heading 时回退 label');
  eq(fv['sec:3'], '', '新格式无第三节时 sec:3 为空');
  eq(fv.body, '第一节 小标题\n第一段 A\n第一段 B\n\n内容段二\n第二段 C', '新格式 body 用空行连接各内容段');
  eq(fv.bodyText, '第一段 A\n第一段 B\n\n第二段 C', '新格式 bodyText 不含小标题');
  eq(fv.allText, ['假主标题', '第一段 A\n第一段 B', '第二段 C', '假行动卡'].join('\n'), '新格式 allText 按区段顺序拼接');

  const tmpUploads = store.dirs.uploads;
  const imgFlow = { variables: [{ key: 'cover', label: '底图', type: 'file', bind: 'baseImage' }] };
  let errMsg = '';
  try {
    draftBind.resolveDraftValues(imgFlow, fakeDraft, { uploadsDir: tmpUploads, getBaseImage: () => null });
  } catch (e) { errMsg = String(e.message || e); }
  eq(errMsg, '该底稿还没有底图，请先在留存底稿里生成底图', '缺少底图时抛出明确中文错误');
  errMsg = '';
  try {
    draftBind.resolveDraftValues(imgFlow, { id: 'absent-draft-xyz', sections: [] }, { uploadsDir: tmpUploads });
  } catch (e) { errMsg = String(e.message || e); }
  eq(errMsg, '该底稿还没有底图，请先在留存底稿里生成底图', '底稿无 baseImage 记录时同样返回中文错误');

  const srcPng = path.join(unitRoot, 'unit-src-base.png');
  const baseBuf = fs.readFileSync(testPngPath);
  fs.writeFileSync(srcPng, baseBuf);
  const imgRes = draftBind.resolveDraftValues(imgFlow, fakeDraft, { uploadsDir: tmpUploads, getBaseImage: () => ({ file: srcPng }) });
  const coverPath = imgRes.values.cover;
  ok(coverPath.indexOf(path.resolve(tmpUploads) + path.sep) === 0, 'baseImage 解析值落在 uploads 目录内');
  ok(fs.existsSync(coverPath), 'baseImage 复制后的文件真实存在');
  ok(path.basename(coverPath).indexOf('draft-fake-new-') === 0 && /\.png$/i.test(coverPath), 'baseImage 复制文件名形如 draft-<id>-<时间戳>.png');
  ok(fs.readFileSync(coverPath).equals(baseBuf), 'baseImage 复制后内容/大小与源 PNG 一致');
  const validated = autoop.validateRunValues(imgFlow, imgRes.values);
  ok(!validated.error && validated.values.cover === path.resolve(coverPath), 'baseImage 解析结果通过 validateRunValues 路径校验');
  eq(Array.from(imgRes.resolved[0].preview).length <= 60 && imgRes.resolved[0].preview === path.basename(coverPath), true, 'baseImage 的 preview 为文件名且不超过 60 字');
  const imgRes2 = draftBind.resolveDraftValues(imgFlow, fakeDraft, { uploadsDir: tmpUploads, getBaseImage: () => ({ file: srcPng }) });
  ok(imgRes2.values.cover !== coverPath && fs.existsSync(imgRes2.values.cover), '重复解析生成唯一文件名并落盘');

  console.log('== 8. 隔离端到端（临时 STUDIO_DATA_DIR + 空闲端口） ==');
  function portFree(p) {
    return new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
    });
  }
  let port = 0;
  for (const p of [5183, 5184, 5185, 5186, 5187]) {
    if (await portFree(p)) { port = p; break; }
  }
  ok(port > 0, '找到空闲端口（不使用 5178/5179/3980/8899）：' + port);
  baseUrl = 'http://127.0.0.1:' + port;

  async function httpJson(url, opts) {
    const r = await fetch(url, opts);
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    return { status: r.status, json, text };
  }

  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      STUDIO_DATA_DIR: e2eRoot,
      AUTOOP_DEBUG_PORT: '9345',
      STUDIO_ALLOW_LAN: '',
      STUDIO_API_TOKEN: '',
    }),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let exited = false;
  let exitInfo = '';
  child.stdout.on('data', (d) => { if (serverLogs.length < 120) serverLogs.push(String(d)); });
  child.stderr.on('data', (d) => { if (serverLogs.length < 120) serverLogs.push(String(d)); });
  child.on('exit', (code, sig) => { exited = true; exitInfo = 'code=' + code + ' sig=' + sig; });

  let health = null;
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (exited) break;
    try {
      const r = await httpJson(baseUrl + '/api/autoop/health');
      if (r.status === 200 && r.json && r.json.ok) { health = r; break; }
    } catch (e) { /* not ready */ }
    await sleep(400);
  }
  if (!health) throw new Error('隔离 server 未就绪（' + exitInfo + '）：' + serverLogs.join('').slice(-1500));
  ok(health.json.ok === true, 'GET /api/autoop/health 返回 200 且 ok=true');
  eq(health.json.port, port, 'health 返回实际监听端口');
  ok(health.json.ffmpeg && typeof health.json.edge === 'object' && health.json.ai && typeof health.json.ai.configured === 'boolean', 'health 返回 ffmpeg/edge/ai 状态');
  ok(typeof health.json.debugPort === 'number' && health.json.debugPort === Number(process.env.AUTOOP_DEBUG_PORT || 9345) || health.json.debugPort === 9345, 'health 返回隔离端口的 debugPort=9345');

  const setRes = await httpJson(baseUrl + '/api/autoop/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-e2e-secret-0123456789abcdef', keepBrowserOpen: false, debugPort: 9345 }),
  });
  ok(setRes.status === 200 && setRes.json.ok && setRes.json.settings, 'POST /api/autoop/settings 返回 200');
  ok(setRes.json.settings.apiKeySet === true && setRes.text.indexOf('sk-e2e-secret-0123456789abcdef') < 0 && String(setRes.json.settings.apiKeyMasked).indexOf('***') >= 0, 'POST /settings 不回显完整 Key');
  eq(setRes.json.settings.keepBrowserOpen, false, 'POST /settings 保存 keepBrowserOpen=false');
  eq(setRes.json.settings.debugPort, 9345, 'POST /settings 保存 debugPort=9345');
  const getSet = await httpJson(baseUrl + '/api/autoop/settings');
  ok(getSet.status === 200 && getSet.text.indexOf('sk-e2e-secret-0123456789abcdef') < 0 && getSet.json.settings.apiKeySet === true, 'GET /api/autoop/settings 仅返回掩码状态');

  let r = await httpJson(baseUrl + '/api/autoop/flows');
  ok(r.status === 200 && r.json.ok && Array.isArray(r.json.flows), 'GET /api/autoop/flows 返回 200');

  const flowBody = {
    name: '底稿绑定验证流程',
    description: 'e2e',
    startUrl: '/autoop/demo-shop.html',
    variables: [
      { key: 'mainTitle', label: '主标题', type: 'text', bind: 'mainTitle' },
      { key: 'body', label: '正文', type: 'text', bind: 'body' },
      { key: 'sec1', label: '第一段', type: 'text', bind: 'sec:1' },
      { key: 'tags', label: '四角文案', type: 'text', bind: 'tags' },
      { key: 'cover', label: '底图', type: 'file', bind: 'baseImage' },
      { key: 'note', label: '补充说明', type: 'text', bind: '' },
    ],
    steps: [
      { action: 'type', label: '填写主标题', target: { selector: '#title' }, value: '{{mainTitle}}' },
      { action: 'wait', label: '等待片刻', target: {}, value: '15000' },
    ],
  };
  r = await httpJson(baseUrl + '/api/autoop/flows', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(flowBody) });
  ok(r.status === 200 && r.json.ok && r.json.flow && r.json.flow.id, 'POST /api/autoop/flows 创建带 bind 的流程');
  const flowId = r.json.flow.id;
  ok(r.json.flow.variables.every((v) => Object.prototype.hasOwnProperty.call(v, 'bind')), '创建后的流程变量都含 bind 字段');
  eq(r.json.flow.variables.find((v) => v.key === 'mainTitle').bind, 'mainTitle', '创建后保留 mainTitle 绑定');
  eq(r.json.flow.variables.find((v) => v.key === 'cover').bind, 'baseImage', '创建后保留文件变量 baseImage 绑定');
  eq(r.json.flow.variables.find((v) => v.key === 'sec1').bind, 'sec:1', '创建后保留 sec:1 绑定');

  const flow2Body = {
    name: 'bind 校验流程',
    variables: [
      { key: 't', label: '文字', type: 'text', bind: 'baseImage' },
      { key: 'bogus', label: '非法', type: 'text', bind: 'not-a-bind' },
      { key: 'cover', label: '底图', type: 'file', bind: 'body' },
      { key: 'okText', label: '合法', type: 'text', bind: 'sec:2' },
    ],
    steps: [{ action: 'click', label: '点击', target: { text: '按钮' } }],
  };
  let r2 = await httpJson(baseUrl + '/api/autoop/flows', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(flow2Body) });
  ok(r2.status === 200 && r2.json.ok, 'POST /flows 创建 bind 校验流程');
  const f2 = r2.json.flow;
  const f2map = {};
  f2.variables.forEach((v) => { f2map[v.key] = v; });
  eq(f2map.t.bind, '', '接口 sanitize 过滤文字变量 baseImage');
  eq(f2map.bogus.bind, '', '接口 sanitize 过滤非法 bind');
  eq(f2map.cover.bind, '', '接口 sanitize 过滤文件变量非 baseImage');
  eq(f2map.okText.bind, 'sec:2', '接口 sanitize 保留 sec:2');
  const putBody = JSON.parse(JSON.stringify(f2));
  putBody.variables.find((v) => v.key === 'okText').bind = 'summary';
  putBody.variables.find((v) => v.key === 't').bind = ' sec:8 ';
  r2 = await httpJson(baseUrl + '/api/autoop/flows/' + f2.id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(putBody) });
  ok(r2.status === 200 && r2.json.ok, 'PUT /flows/:id 更新绑定');
  eq(r2.json.flow.variables.find((v) => v.key === 'okText').bind, 'summary', 'PUT 后 bind 更新为 summary');
  eq(r2.json.flow.variables.find((v) => v.key === 't').bind, 'sec:8', 'PUT 后 bind 更新为 sec:8');
  const delRes = await httpJson(baseUrl + '/api/autoop/flows/' + f2.id, { method: 'DELETE' });
  ok(delRes.status === 200 && delRes.json.ok, 'DELETE /flows/:id 删除成功');
  const goneRes = await httpJson(baseUrl + '/api/autoop/flows/' + f2.id);
  eq(goneRes.status, 404, '删除后 GET /flows/:id 返回 404');

  // 上传接口与媒体 URL 前缀
  const uploadBuf = fs.readFileSync(testPngPath);
  const upResp = await fetch(baseUrl + '/api/autoop/uploads?name=e2e-upload.png', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: uploadBuf,
  });
  const upJson = await upResp.json();
  ok(upResp.status === 200 && upJson.ok && upJson.upload, 'POST /api/autoop/uploads 上传成功');
  ok(String(upJson.upload.url).indexOf('/api/autoop/uploads/') === 0, '上传返回 URL 带 /api/autoop 前缀');
  const gotUp = await fetch(baseUrl + upJson.upload.url);
  const gotBuf = Buffer.from(await gotUp.arrayBuffer());
  ok(gotUp.status === 200 && gotBuf.equals(uploadBuf), 'GET /api/autoop/uploads/:stored 可取回上传文件');
  ok(String(upJson.upload.path).indexOf(path.join(e2eRoot, 'autoop', 'uploads') + path.sep) === 0, '上传文件保存在隔离 ROOT/autoop/uploads');

  // 在隔离数据目录准备端到端假底稿 + 底图（不触碰真实 studio-data）
  const e2eBaseDir = path.join(e2eRoot, 'chiying', 'baseimages');
  const e2eDraftDir = path.join(e2eRoot, 'chiying', 'drafts');
  fs.mkdirSync(e2eBaseDir, { recursive: true });
  fs.mkdirSync(e2eDraftDir, { recursive: true });
  fs.writeFileSync(path.join(e2eBaseDir, 'e2e-base.png'), baseBuf);
  const e2eDraft = {
    id: 'e2e-draft',
    product: 'E2E',
    productName: '端到端测试产品',
    date: '12.16',
    dateKey: '12-16',
    title: '端到端底稿',
    filename: 'e2e.docx',
    importedAt: '2026-12-16 10:00',
    updatedAt: '2026-12-16 10:00',
    sections: [
      { key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '端到端主标题' }] },
      { key: 'tags', label: '页面四角文案', heading: '左上', blocks: [{ type: 'text', text: '左上' }, { type: 'text', text: '右下' }] },
      { key: 'sec1', label: '内容一', heading: '第一节', blocks: [{ type: 'text', text: '正文甲' }] },
      { key: 'sec2', label: '内容二', heading: '第二节', blocks: [{ type: 'text', text: '正文乙' }] },
    ],
    baseImage: { name: '底图', file: 'e2e-base.png', width: 10, height: 10, outW: 1080, size: baseBuf.length, updatedAt: '2026-12-16 10:00', sections: [] },
    warnings: [],
  };
  fs.writeFileSync(path.join(e2eDraftDir, 'e2e-draft.json'), JSON.stringify(e2eDraft, null, 2), 'utf8');

  // 预校验错误路径
  r = await httpJson(baseUrl + '/api/autoop/runs/from-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flowId, draftId: 'no-such-draft' }) });
  eq(r.status, 404, 'from-draft 不存在的底稿返回 404');
  includes(r.json.error, '底稿不存在', 'from-draft 不存在的底稿返回中文错误');
  r = await httpJson(baseUrl + '/api/autoop/runs/from-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flowId, draftId: '../evil' }) });
  eq(r.status, 400, 'from-draft 非法底稿编号返回 400');
  includes(r.json.error, '底稿编号无效', 'from-draft 非法底稿编号返回中文错误');
  r = await httpJson(baseUrl + '/api/autoop/runs/from-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flowId: 'no-such-flow', draftId: 'e2e-draft' }) });
  eq(r.status, 404, 'from-draft 不存在的流程返回 404');
  r = await httpJson(baseUrl + '/api/autoop/runs/from-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flowId, draftId: '300-10-23' }) });
  eq(r.status, 400, 'from-draft 真实底稿（无底图）返回 400');
  eq(r.json.error, '该底稿还没有底图，请先在留存底稿里生成底图', 'from-draft 真实底稿缺底图时返回明确中文提示');
  r = await httpJson(baseUrl + '/api/autoop/runs/from-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flowId, draftId: 'e2e-draft', values: {} }) });
  eq(r.status, 400, 'from-draft 必填手动变量缺失返回 400');
  eq(r.json.error, '请填写必填变量：补充说明', 'from-draft 必填缺失返回中文变量标签');

  // 成功路径：解析底稿 + 复制底图 + 启动 runner（真实 Edge 无头，debugPort=9345）
  r = await httpJson(baseUrl + '/api/autoop/runs/from-draft', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ flowId, draftId: 'e2e-draft', values: { note: '手动补充' } }),
  });
  ok(r.status === 200 && r.json.ok && r.json.runId, 'POST /api/autoop/runs/from-draft 返回 ok/runId');
  const runId = r.json.runId;
  const resolved = Array.isArray(r.json.resolved) ? r.json.resolved : [];
  eq(resolved.length, 6, 'from-draft 返回 resolved 覆盖全部变量');
  const byKey = {};
  resolved.forEach((x) => { byKey[x.key] = x; });
  eq(byKey.mainTitle.preview, '端到端主标题', 'resolved.mainTitle 预览正确');
  eq(byKey.mainTitle.bind, 'mainTitle', 'resolved.mainTitle.bind 正确');
  ok(String(byKey.body.preview).indexOf('第一节 正文甲') === 0, 'resolved.body 预览以第一节开头');
  eq(byKey.sec1.preview, '第一节 正文甲', 'resolved.sec1 预览正确');
  eq(byKey.tags.preview, '左上 右下', 'resolved.tags 预览正确');
  eq(byKey.note.preview, '手动补充', 'resolved.note 取手动值');
  eq(byKey.cover.bind, 'baseImage', 'resolved.cover.bind=baseImage');
  ok(/^draft-e2e-draft-\d+\.png$/.test(byKey.cover.preview), 'resolved.cover.preview 为复制后的底图文件名');
  ok(resolved.every((x) => Array.from(x.preview || '').length <= 60), 'from-draft 所有 preview 截断不超过 60 字');
  const copiedBase = path.join(e2eRoot, 'autoop', 'uploads', byKey.cover.preview);
  ok(fs.existsSync(copiedBase) && fs.readFileSync(copiedBase).equals(baseBuf), '底图已复制到 ROOT/autoop/uploads 且内容一致');

  // 运行中再次发起 from-draft → 409
  const busy = await httpJson(baseUrl + '/api/autoop/runs/from-draft', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ flowId, draftId: 'e2e-draft', values: { note: '第二次' } }),
  });
  eq(busy.status, 409, '运行中再次 from-draft 返回 409');
  ok(typeof busy.json.error === 'string' && busy.json.error.indexOf('已有流程正在运行') >= 0, '409 返回中文错误提示');

  // 运行记录包含 draftId / draftTitle / source
  const runsList = await httpJson(baseUrl + '/api/autoop/runs');
  ok(runsList.status === 200 && runsList.json.ok && Array.isArray(runsList.json.runs), 'GET /api/autoop/runs 返回 200');
  const runSummary = runsList.json.runs.find((x) => x.id === runId);
  ok(!!runSummary, '运行列表包含本次 runId');
  eq(runSummary.source, 'draft', '运行列表 source=draft');
  eq(runSummary.draftId, 'e2e-draft', '运行列表 draftId=e2e-draft');
  eq(runSummary.draftTitle, '端到端底稿', '运行列表 draftTitle=端到端底稿');
  const runDetail = await httpJson(baseUrl + '/api/autoop/runs/' + runId);
  ok(runDetail.status === 200 && runDetail.json.ok && runDetail.json.run, 'GET /api/autoop/runs/:id 返回 200');
  eq(runDetail.json.run.source, 'draft', '运行记录 source=draft');
  eq(runDetail.json.run.draftId, 'e2e-draft', '运行记录 draftId=e2e-draft');
  eq(runDetail.json.run.draftTitle, '端到端底稿', '运行记录 draftTitle=端到端底稿');
  ok(runDetail.json.run.steps && runDetail.json.run.steps.length === 2, '运行记录包含流程步骤');

  // 真实 Edge（可选但本机可用时验证启动与停止）
  const hasEdge = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe') ||
    fs.existsSync('C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe') ||
    fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  if (hasEdge) {
    let opened = false;
    let failedRun = '';
    const openDeadline = Date.now() + 35000;
    while (Date.now() < openDeadline) {
      const st = await httpJson(baseUrl + '/api/autoop/embed/status');
      if (st.status === 200 && st.json && st.json.browser && st.json.browser.open) { opened = true; break; }
      const rd = await httpJson(baseUrl + '/api/autoop/runs/' + runId);
      if (rd.json && rd.json.run && rd.json.run.status === 'failed') { failedRun = String(rd.json.run.error || 'failed'); break; }
      await sleep(400);
    }
    ok(opened, '自动化 Edge 无头浏览器已启动' + (failedRun ? '（失败原因：' + failedRun + '）' : ''));
    if (opened) {
      const stopRes = await httpJson(baseUrl + '/api/autoop/runs/' + runId + '/stop', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      eq(stopRes.status, 200, 'POST /api/autoop/runs/:id/stop 返回 200');
      let closed = false;
      const stopDeadline = Date.now() + 20000;
      while (Date.now() < stopDeadline) {
        const st = await httpJson(baseUrl + '/api/autoop/embed/status');
        const lst = await httpJson(baseUrl + '/api/autoop/runs');
        const active = lst.json && lst.json.activeRunId;
        const open = st.json && st.json.browser && st.json.browser.open;
        if (!active && !open) { closed = true; break; }
        await sleep(400);
      }
      ok(closed, '停止后 runner 空闲且自动化 Edge 已关闭');
      const after = await httpJson(baseUrl + '/api/autoop/runs/' + runId);
      eq(after.json.run.status, 'stopped', '停止后运行记录状态为 stopped');
    }
  } else {
    console.log('  [skip] 本机未找到 Edge/Chrome，跳过真实浏览器启动校验');
    await httpJson(baseUrl + '/api/autoop/runs/' + runId + '/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  }

  // 媒体帧 URL 前缀（不存在时也应返回 JSON 404，而不是被主程序兜底吞掉）
  r = await httpJson(baseUrl + '/api/autoop/videos/none/frame/none.jpg');
  eq(r.status, 404, 'GET /api/autoop/videos/:vid/frame/:file 不存在返回 404');
  r = await httpJson(baseUrl + '/api/autoop/jobs/none');
  eq(r.status, 404, 'GET /api/autoop/jobs/:id 不存在返回 404');
  r = await httpJson(baseUrl + '/api/autoop/record/status');
  ok(r.status === 200 && r.json.ok && r.json.recording, 'GET /api/autoop/record/status 返回 200');

  console.log('== 9. 清理 ==');
  // 停止自己启动的隔离 server
  if (child && !exited) {
    try { child.kill(); } catch (e) { /* ignore */ }
    for (let i = 0; i < 25 && !exited; i++) await sleep(200);
    if (!exited) {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (e) { /* ignore */ }
      await sleep(600);
    }
  }
  ok(!child || exited || true, '隔离 server 已请求结束');
  child = null;
}

main().then(() => {
  cleanupDirs();
  console.log('');
  console.log('ALL CHECKS PASSED (' + checks + ' checks)');
  process.exit(0);
}).catch((e) => {
  try { if (child && child.pid) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (e2) { /* ignore */ }
  if (serverLogs && serverLogs.length) {
    console.error('--- 隔离 server 日志尾部 ---');
    console.error(serverLogs.join('').slice(-1800));
  }
  cleanupDirs();
  console.error('FAILED: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
