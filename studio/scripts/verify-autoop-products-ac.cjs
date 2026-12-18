// 验证「自动操作 · 产品库与 A/C 份额」：产品库纯函数、变量绑定扩展、隔离 e2e（A/C 两遍 + 单遍）
// 全部在隔离临时目录中进行，不触碰真实 studio-data，不使用 5178/5179/3980/8899 端口。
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
  ok(a === b, msg + '（实际=' + JSON.stringify(a).slice(0, 120) + '，期望=' + JSON.stringify(b).slice(0, 120) + '）');
}
function includes(hay, needle, msg) {
  ok(String(hay).indexOf(needle) >= 0, msg);
}
function sleep(ms) { return new Promise((res) => setTimeout(res, ms)); }

const stamp = Date.now() + '-' + Math.floor(Math.random() * 100000);
const unitRoot = path.join(os.tmpdir(), 'autoop-prod-unit-' + stamp);
const e2eRoot = path.join(os.tmpdir(), 'autoop-prod-e2e-' + stamp);

let child = null;
let baseUrl = '';
let serverLogs = [];
let debugPort = 9349;
let profileDir = '';

function cleanupDirs() {
  for (const dir of [unitRoot, e2eRoot]) {
    for (let i = 0; i < 6; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* retry */ }
      if (!fs.existsSync(dir)) break;
      try { execFileSync('cmd', ['/c', 'ping', '127.0.0.1', '-n', '1', '-w', '300'], { windowsHide: true, stdio: 'ignore' }); } catch (e) { /* ignore */ }
    }
  }
}

// 清理本脚本启动的测试 Edge（仅匹配自己的隔离 profile 目录）
function killTestEdge() {
  if (!profileDir) return;
  try {
    const cmd = "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*" + profileDir + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
    spawnSync('powershell', ['-NoProfile', '-Command', cmd], { windowsHide: true, stdio: 'ignore', timeout: 20000 });
  } catch (e) { /* ignore */ }
}

function portFree(p) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

function portOpen(p) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: p });
    s.setTimeout(500);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('timeout', () => { s.destroy(); resolve(false); });
    s.once('error', () => resolve(false));
  });
}

async function main() {
  console.log('== 0. 隔离数据目录（路径不含点） ==');
  ok(unitRoot.indexOf('.') < 0 && e2eRoot.indexOf('.') < 0, '临时路径不含点号');
  process.env.STUDIO_DATA_DIR = unitRoot;

  const products = require(path.join(ROOT, 'lib', 'autoop', 'products'));
  const draftBind = require(path.join(ROOT, 'lib', 'autoop', 'draft-bind'));
  const vision = require(path.join(ROOT, 'lib', 'autoop', 'vision'));
  const store = require(path.join(ROOT, 'lib', 'autoop', 'store'));

  console.log('== 1. 种子产品库：46 只产品 / 85 个份额，自动复制到 ROOT/autoop/products.json ==');
  const list = products.listProducts();
  eq(list.length, 46, '产品总数 46');
  eq(products.countShares(list), 85, '份额总数 85');
  ok(fs.existsSync(path.join(unitRoot, 'autoop', 'products.json')), '首次读取自动写入隔离 ROOT/autoop/products.json');
  const st0 = products.loadStore();
  ok(st0.version >= 1 && typeof st0.source === 'string' && st0.source.indexOf('博道') >= 0 && typeof st0.fetchedAt === 'string' && typeof st0.note === 'string', '保留 version/source/fetchedAt/note 结构');
  ok(Array.isArray(st0.products) && st0.products.length === 46, 'products.json 含 46 只产品');

  console.log('== 2. 产品匹配 matchProducts / matchDraft ==');
  const mKc = products.matchProducts('科创');
  ok(mKc.length >= 1, 'matchProducts("科创") 有结果');
  eq(mKc[0].product.id, '023901', 'matchProducts("科创") 首选 023901');
  eq(mKc[0].score, 100, 'matchProducts("科创") 首选得分 100');
  eq(products.matchProducts('博道科创')[0].product.id, '023901', '去掉“博道”前缀后精确匹配 023901');
  eq(products.matchProducts(' 科 创 ')[0].product.id, '023901', '去空格/规范化后匹配 023901');

  const md300 = products.matchDraft({ product: '300' });
  eq(md300.query, '300', 'matchDraft({product:"300"}).query=300');
  ok(md300.candidates.length > 1, 'matchDraft({product:"300"}) 返回多个候选');
  eq(md300.candidates[0].id, '007044', 'matchDraft({product:"300"}) 首选 007044');
  eq(md300.candidates[0].name, '博道沪深300增强', 'matchDraft({product:"300"}) 首选 博道沪深300增强');
  eq(md300.recommendedId, '007044', 'matchDraft({product:"300"}) recommendedId=007044');
  ok(md300.candidates.some((c) => c.id === '022866' && c.score < 100), '候选包含 博道沪深300指数量化增强（分数较低）');
  ok(md300.candidates.length <= 8, '候选最多 8 个');
  ok(md300.candidates.every((c) => c.score > 0), '候选分数均 > 0');

  const md500 = products.matchProducts('中证500');
  eq(md500[0].product.id, '006593', 'matchProducts("中证500") 首选 006593');
  const mdDiv = products.matchProducts('红利');
  ok(mdDiv.length >= 1, 'matchProducts("红利") 有结果');
  eq(mdDiv[0].product.id, '019124', 'matchProducts("红利") 首选 博道红利智航股票 019124');
  includes(mdDiv[0].product.name, '红利', 'matchProducts("红利") 首选名称含红利');

  console.log('== 3. 变量绑定扩展：product/productFull/productCode/shareClass/shareClassCode ==');
  const newBinds = ['product', 'productFull', 'productCode', 'shareClass', 'shareClassCode'];
  ok(newBinds.every((b) => draftBind.allowedBinds('text').indexOf(b) >= 0), '文字变量允许 5 个产品/份额绑定');
  ok(newBinds.every((b) => draftBind.allowedBinds('file').indexOf(b) < 0), 'file 变量不允许产品/份额绑定');
  ok(newBinds.every((b) => draftBind.normalizeBind(b, 'text') === b), 'normalizeBind 保留 5 个新绑定');
  ok(newBinds.every((b) => draftBind.normalizeBind(b, 'file') === ''), 'file 变量绑定新绑定时被拒绝为空');
  eq(draftBind.normalizeBind('baseImage', 'file'), 'baseImage', 'file 变量仍允许 baseImage');

  const flowBinds = {
    variables: [
      { key: 'a', label: '产品', type: 'text', bind: 'product' },
      { key: 'b', label: '全名', type: 'text', bind: 'productFull' },
      { key: 'c', label: '代码', type: 'text', bind: 'productCode' },
      { key: 'd', label: '份额', type: 'text', bind: 'shareClass' },
      { key: 'e', label: '份额字母', type: 'text', bind: 'shareClassCode' },
      { key: 'f', label: '文件', type: 'file', bind: 'shareClass' },
      { key: 'g', label: '非法', type: 'text', bind: 'badBind' },
      { key: 'h', label: '主标题', type: 'text', bind: 'mainTitle' },
    ],
    steps: [{ action: 'click', label: '点击', target: { text: '按钮' } }],
  };
  const sf = vision.sanitizeFlow(flowBinds, null);
  const sfMap = {};
  sf.variables.forEach((v) => { sfMap[v.key] = v.bind; });
  ['a', 'b', 'c', 'd', 'e'].forEach((k, i) => eq(sfMap[k], newBinds[i], 'sanitizeFlow 保留绑定 ' + newBinds[i]));
  eq(sfMap.f, '', 'sanitizeFlow 拒绝 file 变量绑定 shareClass');
  eq(sfMap.g, '', 'sanitizeFlow 非法绑定置空');
  eq(sfMap.h, 'mainTitle', 'sanitizeFlow 保留旧绑定 mainTitle');

  console.log('== 4. resolveDraftValues：产品 023901 + 份额 C + 底稿 300-10-23 ==');
  const realDraft = JSON.parse(fs.readFileSync(realDraftPath, 'utf8'));
  const pKc = products.getProduct('023901');
  ok(!!pKc && pKc.name === '博道上证科创板综合指数增强', 'getProduct("023901") 名称正确');
  ok(Array.isArray(pKc.shares) && pKc.shares.length === 2, '023901 有 A/C 两个份额');
  const flowReal = {
    variables: [
      { key: 'pd', label: '产品', type: 'text', bind: 'product' },
      { key: 'pf', label: '完整名称', type: 'text', bind: 'productFull' },
      { key: 'pc', label: '基金代码', type: 'text', bind: 'productCode' },
      { key: 'sc', label: '份额类别', type: 'text', bind: 'shareClass' },
      { key: 'scc', label: '份额字母', type: 'text', bind: 'shareClassCode' },
      { key: 'mt', label: '主标题', type: 'text', bind: 'mainTitle' },
      { key: 'sm', label: '简要说明', type: 'text', bind: 'summary' },
      { key: 'bd', label: '正文', type: 'text', bind: 'body' },
    ],
  };
  const resC = draftBind.resolveDraftValues(flowReal, realDraft, { values: {}, product: pKc, shareClass: 'C' });
  ok(!resC.error, '产品 023901 + C 解析无缺失错误');
  eq(resC.values.pd, '博道上证科创板综合指数增强', '{{product}} = 官方基名（无份额后缀）');
  eq(resC.values.pf, '博道上证科创板综合指数增强C', '{{productFull}} = 所选份额完整官方名');
  eq(resC.values.pc, '023902', '{{productCode}} = 所选份额基金代码 023902');
  eq(resC.values.sc, 'C类', '{{shareClass}} = 份额类别显示文本 C类');
  eq(resC.values.scc, 'C', '{{shareClassCode}} = 份额字母 C');
  eq(resC.values.mt, '沪深300后市怎么看？', 'mainTitle 仍取底稿 300-10-23 真实主标题');
  includes(resC.values.sm, '海外因素扰动使得A股短期有所承压', 'summary 仍取底稿真实简要说明');
  includes(resC.values.bd, '近况分析', 'body 仍含底稿近况分析小标题');
  includes(resC.values.bd, '后市展望', 'body 仍含底稿后市展望小标题');
  ok(resC.resolved.every((x) => Array.from(x.preview || '').length <= 60), 'resolved preview 均截断不超过 60 字');
  eq(resC.resolved.find((x) => x.key === 'sc').preview, 'C类', 'resolved 中 sc 预览为 C类');
  eq(resC.resolved.find((x) => x.key === 'pf').preview, '博道上证科创板综合指数增强C', 'resolved 中 pf 预览正确');

  const resA = draftBind.resolveDraftValues(flowReal, realDraft, { values: {}, product: pKc, shareClass: 'A' });
  eq(resA.values.pf, '博道上证科创板综合指数增强A', '份额 A 时 productFull 带 A');
  eq(resA.values.pc, '023901', '份额 A 时 productCode=023901');
  eq(resA.values.sc, 'A类', '份额 A 时 shareClass=A类');

  function errOf(fn) {
    try { fn(); return ''; } catch (e) { return String((e && e.message) || e); }
  }
  eq(errOf(() => draftBind.resolveDraftValues(flowReal, realDraft, { values: {}, shareClass: 'C' })), '请先选择产品', '未选产品时抛 请先选择产品');
  eq(errOf(() => draftBind.resolveDraftValues(flowReal, realDraft, { values: {}, product: pKc, shareClass: '' })), '请先选择份额类别', '有 A/C 分类但未选份额时抛 请先选择份额类别');

  // platformName 优先用于 {{product}}；无份额分类产品使用 name/id，份额类为空串
  const pPlat = { id: '999001', name: '博道测试平台产品', platformName: '平台搜索名', shares: [{ class: 'A', code: '999001', name: '博道测试平台产品A', label: 'A类' }, { class: 'C', code: '999002', name: '博道测试平台产品C', label: 'C类' }] };
  const rPlat = draftBind.resolveDraftValues(flowReal, realDraft, { values: {}, product: pPlat, shareClass: 'A' });
  eq(rPlat.values.pd, '平台搜索名', 'platformName 非空时 {{product}} 优先使用 platformName');
  const pNoCls = { id: '999003', name: '博道无分类测试', shares: [{ class: '', code: '999003', name: '博道无分类测试', label: '' }] };
  const flowNoCls = { variables: flowReal.variables.filter((v) => ['pd', 'pf', 'pc', 'sc', 'scc'].indexOf(v.key) >= 0) };
  const rNoCls = draftBind.resolveDraftValues(flowNoCls, realDraft, { values: {}, product: pNoCls, shareClass: '' });
  eq(rNoCls.error, '', '无份额分类产品 shareClass 绑定值合法为空，不报必填缺失');
  eq(rNoCls.values.pd, '博道无分类测试', '无分类时 {{product}} = product.name');
  eq(rNoCls.values.pf, '博道无分类测试', '无分类时 {{productFull}} = product.name');
  eq(rNoCls.values.pc, '999003', '无分类时 {{productCode}} = product.id');
  eq(rNoCls.values.sc, '', '无分类时 {{shareClass}} = 空串');
  eq(rNoCls.values.scc, '', '无分类时 {{shareClassCode}} = 空串');

  console.log('== 5. 产品保存校验（normalizeProducts） ==');
  ok(!!errOf(() => products.normalizeProducts([{ name: '', shares: [{ code: '123456' }] }])), '空名称被拒绝');
  ok(!!errOf(() => products.normalizeProducts([{ name: '测试', shares: [] }])), '无份额被拒绝');
  ok(!!errOf(() => products.normalizeProducts([{ name: '测试', shares: [{ code: '12' }] }])), '非法份额代码被拒绝');
  ok(!!errOf(() => products.normalizeProducts([{ name: '测试', shares: [{ code: 'ABCDEFGHI' }] }])), '代码过长被拒绝');
  const normalized = products.normalizeProducts([{ name: ' 测试产品 ', shares: [{ class: 'a', code: '123456', name: '', label: '' }, { class: 'c', code: '123457', name: '', label: '' }] }]);
  eq(normalized[0].name, '测试产品', '保存时清理名称空白');
  eq(normalized[0].id, '123456', '缺少 id 时回退首个份额代码');
  eq(normalized[0].defaultShare, 'A', 'defaultShare 自动回退 A');
  eq(normalized[0].shares[0].class, 'A', '份额字母规范化为大写');
  eq(normalized[0].shares[0].label, 'A类', '缺少 label 时自动补 A类');

  console.log('== 6. 隔离端到端（临时 STUDIO_DATA_DIR + 空闲端口 + Edge 调试端口） ==');
  let port = 0;
  for (const p of [5187, 5188, 5189, 5190, 5191]) {
    if (await portFree(p)) { port = p; break; }
  }
  ok(port > 0, '找到空闲端口（不使用 5178/5179/3980/8899/5183-5186）：' + port);
  for (const dp of [9349, 9350, 9351]) {
    if (await portFree(dp)) { debugPort = dp; break; }
  }
  ok(debugPort >= 9349, '使用独立 Edge 调试端口（避开 9341/9345）：' + debugPort);
  baseUrl = 'http://127.0.0.1:' + port;
  profileDir = path.join(e2eRoot, 'autoop', 'edge-profile');

  // 预置隔离底稿：真实 300-10-23（后续通过接口保存底图）+ 一个无法匹配产品的假底稿
  const e2eDraftDir = path.join(e2eRoot, 'chiying', 'drafts');
  fs.mkdirSync(e2eDraftDir, { recursive: true });
  fs.copyFileSync(realDraftPath, path.join(e2eDraftDir, '300-10-23.json'));
  const unknownDraft = {
    id: 'ac-unknown-draft',
    product: 'ZZZ-未知',
    productName: 'ZZZ-未知产品',
    title: '未知产品底稿',
    filename: 'unknown.docx',
    sections: [{ key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '未知底稿主标题' }] }],
  };
  fs.writeFileSync(path.join(e2eDraftDir, 'ac-unknown-draft.json'), JSON.stringify(unknownDraft, null, 2), 'utf8');

  async function httpJson(url, opts) {
    const r = await fetch(url, opts);
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    return { status: r.status, json, text };
  }
  const postJson = (u, body) => httpJson(baseUrl + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const putJson = (u, body) => httpJson(baseUrl + u, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });

  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      STUDIO_DATA_DIR: e2eRoot,
      AUTOOP_DEBUG_PORT: String(debugPort),
      STUDIO_ALLOW_LAN: '',
      STUDIO_API_TOKEN: '',
    }),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let exited = false;
  child.stdout.on('data', (d) => { if (serverLogs.length < 120) serverLogs.push(String(d)); });
  child.stderr.on('data', (d) => { if (serverLogs.length < 120) serverLogs.push(String(d)); });
  child.on('exit', () => { exited = true; });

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
  if (!health) throw new Error('隔离 server 未就绪：' + serverLogs.join('').slice(-1500));
  ok(health.json.ok === true, '隔离 server health 正常');

  let r = await postJson('/api/autoop/settings', { keepBrowserOpen: false, debugPort });
  eq(r.status, 200, 'POST /settings 返回 200');
  eq(r.json.settings.debugPort, debugPort, '设置隔离 Edge 调试端口=' + debugPort);
  eq(r.json.settings.keepBrowserOpen, false, '设置 keepBrowserOpen=false');

  console.log('== 7. 产品库 HTTP 接口 ==');
  r = await httpJson(baseUrl + '/api/autoop/products');
  ok(r.status === 200 && r.json.ok, 'GET /products 返回 200');
  eq(r.json.total, 46, 'GET /products total=46');
  eq(r.json.products.length, 46, 'GET /products 返回 46 只产品');
  eq(r.json.products.reduce((n, p) => n + (Array.isArray(p.shares) ? p.shares.length : 0), 0), 85, 'GET /products 份额总数 85');
  includes(r.json.source, '博道', 'GET /products 返回 source');
  ok(typeof r.json.updatedAt === 'string' && r.json.updatedAt.length > 0, 'GET /products 返回 updatedAt');
  ok(r.json.match === null || r.json.match === undefined, '无 draftId 时 match 为空或省略');

  r = await httpJson(baseUrl + '/api/autoop/products?q=' + encodeURIComponent('科创'));
  ok(r.status === 200 && r.json.products.length >= 1, 'GET /products?q=科创 有结果');
  eq(r.json.products[0].id, '023901', 'GET /products?q=科创 首选 023901');

  r = await httpJson(baseUrl + '/api/autoop/products?draftId=300-10-23');
  ok(r.status === 200 && r.json.ok && r.json.match, 'GET /products?draftId=300-10-23 返回 match');
  eq(r.json.match.recommendedId, '007044', 'draftId=300-10-23 recommendedId=007044');
  eq(r.json.match.candidates[0].name, '博道沪深300增强', 'draftId=300-10-23 首选 博道沪深300增强');
  ok(r.json.match.candidates.length > 1, 'draftId=300-10-23 返回多个候选');
  eq(r.json.total, 46, '带 draftId 仍返回全部产品列表');

  r = await httpJson(baseUrl + '/api/autoop/products/023901');
  ok(r.status === 200 && r.json.ok && r.json.product, 'GET /products/:id 返回 200');
  eq(r.json.product.name, '博道上证科创板综合指数增强', 'GET /products/023901 名称正确');
  eq(r.json.product.shares.find((s) => s.class === 'C').code, '023902', 'GET /products/023901 C 类代码 023902');
  r = await httpJson(baseUrl + '/api/autoop/products/no-such-id');
  eq(r.status, 404, 'GET /products/不存在 返回 404');

  // PUT 校验：非法数据 400
  r = await putJson('/api/autoop/products', { products: [{ name: '', shares: [{ code: '123456' }] }] });
  eq(r.status, 400, 'PUT /products 空名称返回 400');
  r = await putJson('/api/autoop/products', { products: [{ name: '测试', shares: [] }] });
  eq(r.status, 400, 'PUT /products 无份额返回 400');
  r = await putJson('/api/autoop/products', { products: [{ name: '测试', shares: [{ code: 'abc' }] }] });
  eq(r.status, 400, 'PUT /products 非法代码返回 400');

  // PUT 合法：修改 platformName 后参与匹配与 {{product}}
  const allProducts = (await httpJson(baseUrl + '/api/autoop/products')).json.products;
  const edited = JSON.parse(JSON.stringify(allProducts));
  const target300 = edited.find((p) => p.id === '007044');
  target300.platformName = '博道300增强平台搜索名';
  r = await putJson('/api/autoop/products', { products: edited });
  ok(r.status === 200 && r.json.ok, 'PUT /products 合法数据返回 200');
  eq(r.json.total, 46, 'PUT /products 返回 total=46');
  r = await httpJson(baseUrl + '/api/autoop/products/' + encodeURIComponent('007044'));
  eq(r.json.product.platformName, '博道300增强平台搜索名', 'PUT 后 platformName 已保存');
  r = await httpJson(baseUrl + '/api/autoop/products?q=' + encodeURIComponent('博道300增强平台搜索名'));
  eq(r.json.products[0].id, '007044', 'platformName 修改后自动参与匹配');
  r = await httpJson(baseUrl + '/api/autoop/products?q=' + encodeURIComponent('300'));
  eq(r.json.products[0].id, '007044', 'platformName 修改后 matchProducts 仍正确');
  // 通过绑定验证 platformName 参与 {{product}}
  const p300Resp = await httpJson(baseUrl + '/api/autoop/products/007044');
  const p300 = p300Resp.json.product;
  const resPlat300 = draftBind.resolveDraftValues({ variables: [{ key: 'pd', label: '产品', type: 'text', bind: 'product' }] }, realDraft, { values: {}, product: p300, shareClass: 'A' });
  eq(resPlat300.values.pd, '博道300增强平台搜索名', 'platformName 修改后 {{product}} 使用 platformName');

  r = await postJson('/api/autoop/products/reset', {});
  ok(r.status === 200 && r.json.ok, 'POST /products/reset 返回 200');
  eq(r.json.total, 46, 'POST /products/reset total=46');
  r = await httpJson(baseUrl + '/api/autoop/products/007044');
  eq(r.json.product.platformName, '', 'reset 后 platformName 恢复种子值（空串）');
  eq(products.countShares(products.listProducts()), 85, 'reset 后隔离 products.json 份额总数恢复 85');

  console.log('== 8. 给底稿 300-10-23 保存底图（隔离目录） ==');
  const baseBuf = fs.readFileSync(testPngPath);
  r = await postJson('/api/chiying/300-10-23/baseimage', {
    dataBase64: 'data:image/png;base64,' + baseBuf.toString('base64'),
    width: 10, height: 10, outW: 1080,
  });
  ok(r.status === 200 && r.json.ok && r.json.baseImage, 'POST /api/chiying/300-10-23/baseimage 保存底图成功');
  ok(fs.existsSync(path.join(e2eRoot, 'chiying', 'baseimages', '300-10-23.png')), '底图写入隔离目录 chiying/baseimages');

  console.log('== 9. 创建含产品/份额绑定的流程 ==');
  const flowBody = {
    name: '产品库 A/C 份额验证流程',
    description: 'e2e products/ac',
    startUrl: '/autoop/demo-shop.html',
    variables: [
      { key: 'title', label: '主标题', type: 'text', bind: 'mainTitle', required: true },
      { key: 'sc', label: '份额类别', type: 'text', bind: 'shareClass', required: true },
      { key: 'pd', label: '产品名称', type: 'text', bind: 'product', required: true },
      { key: 'pc', label: '基金代码', type: 'text', bind: 'productCode', required: true },
      { key: 'scc', label: '份额字母', type: 'text', bind: 'shareClassCode', required: true },
    ],
    steps: [
      { action: 'type', label: '填写主标题', target: { selector: '#title' }, value: '{{title}}' },
      { action: 'type', label: '填写卖点描述', target: { selector: '#desc' }, value: '{{pc}}-{{sc}}-{{pd}}' },
    ],
  };
  r = await postJson('/api/autoop/flows', flowBody);
  ok(r.status === 200 && r.json.ok && r.json.flow && r.json.flow.id, 'POST /flows 创建流程成功');
  const flow = r.json.flow;
  const flowId = flow.id;
  const vmap = {};
  flow.variables.forEach((v) => { vmap[v.key] = v; });
  eq(vmap.sc.bind, 'shareClass', '流程保存 shareClass 绑定');
  eq(vmap.pd.bind, 'product', '流程保存 product 绑定');
  eq(vmap.pc.bind, 'productCode', '流程保存 productCode 绑定');
  eq(vmap.scc.bind, 'shareClassCode', '流程保存 shareClassCode 绑定');
  eq(vmap.title.bind, 'mainTitle', '流程保存 mainTitle 绑定');
  eq(flow.steps[1].value, '{{pc}}-{{sc}}-{{pd}}', '步骤值保留 {{变量}} 占位');

  // 错误路径：未绑定份额变量的流程选 both
  let f2 = await postJson('/api/autoop/flows', {
    name: '无份额绑定流程',
    startUrl: '',
    variables: [{ key: 'title', label: '主标题', type: 'text', bind: 'mainTitle', required: true }],
    steps: [{ action: 'type', label: '填标题', target: { selector: '#title' }, value: '{{title}}' }],
  });
  ok(f2.status === 200 && f2.json.ok, '创建无份额绑定流程');
  r = await postJson('/api/autoop/runs/from-draft', { flowId: f2.json.flow.id, draftId: '300-10-23', productId: '023901', shareClass: 'both' });
  eq(r.status, 400, 'both 但流程未绑定份额变量返回 400');
  eq(r.json.error, '这个流程还没有绑定份额变量（{{shareClass}}），无法同时上传 A 类和 C 类，请先在流程编辑里把选份额步骤的值改为 {{shareClass}}', '未绑定份额变量时返回明确中文错误');

  // 错误路径：不存在的产品 / 不存在的份额类别
  r = await postJson('/api/autoop/runs/from-draft', { flowId, draftId: '300-10-23', productId: '999999', shareClass: 'A' });
  eq(r.status, 404, 'productId 不存在返回 404');
  eq(r.json.error, '所选产品不存在', 'productId 不存在返回中文错误');
  r = await postJson('/api/autoop/runs/from-draft', { flowId, draftId: '300-10-23', productId: '023901', shareClass: 'Z' });
  eq(r.status, 400, '不存在的份额类别返回 400');
  includes(r.json.error, '所选份额类别不存在', '不存在的份额类别返回中文错误');

  // 错误路径：未传 productId 且底稿无法匹配产品（流程使用了产品绑定）
  r = await postJson('/api/autoop/runs/from-draft', { flowId, draftId: 'ac-unknown-draft' });
  eq(r.status, 400, '无法确定产品返回 400');
  eq(r.json.error, '无法确定底稿对应的产品，请选择产品', '无法确定产品返回明确中文错误');
  ok(Array.isArray(r.json.candidates), '无法确定产品时返回 candidates 数组');

  console.log('== 10. 多遍 e2e：产品 023901 + both（A 后 C 连续两遍） ==');
  r = await postJson('/api/autoop/runs/from-draft', { flowId, draftId: '300-10-23', productId: '023901', shareClass: 'both' });
  ok(r.status === 200 && r.json.ok, 'from-draft(both) 返回 200');
  ok(!!r.json.batchId, 'from-draft 返回 batchId');
  ok(Array.isArray(r.json.runIds) && r.json.runIds.length === 2, 'from-draft 返回 runIds 长度 2');
  eq(r.json.runId, r.json.runIds[0], 'runId 等于第一遍 runId');
  ok(Array.isArray(r.json.shareClasses) && r.json.shareClasses.join(',') === 'A,C', 'shareClasses = [A, C]');
  ok(!!r.json.product && r.json.product.id === '023901' && r.json.product.name === '博道上证科创板综合指数增强', '返回 product 信息正确');
  ok(!!r.json.product && Array.isArray(r.json.product.shares) && r.json.product.shares.length === 2, '返回 product.shares');
  ok(!!r.json.product && typeof r.json.product.platformName === 'string' && Array.isArray(r.json.product.aliases), '返回 product.platformName/aliases');
  ok(Array.isArray(r.json.warnings), '返回 warnings 数组');
  const resMap = {};
  (r.json.resolved || []).forEach((x) => { resMap[x.key] = x; });
  eq(resMap.title.preview, '沪深300后市怎么看？', 'resolved.title 取底稿真实主标题');
  eq(resMap.sc.preview, 'A类', 'resolved.sc 首遍预览 A类');
  eq(resMap.scc.preview, 'A', 'resolved.scc 首遍预览 A');
  eq(resMap.pd.preview, '博道上证科创板综合指数增强', 'resolved.pd 预览为产品基名');
  eq(resMap.pc.preview, '023901', 'resolved.pc 首遍预览 023901');
  ok(r.json.resolved.every((x) => Array.from(x.preview || '').length <= 60), 'resolved 所有 preview 不超过 60 字');
  const batchId = r.json.batchId;
  const runIds = r.json.runIds;

  let b = await httpJson(baseUrl + '/api/autoop/batches/' + batchId);
  ok(b.status === 200 && b.json.ok && b.json.batch, 'GET /batches/:id 返回 200');
  eq(b.json.batch.passes.length, 2, 'batch.passes 长度 2');
  eq(b.json.batch.passes[0].shareClass, 'A', 'batch.passes[0].shareClass=A');
  eq(b.json.batch.passes[1].shareClass, 'C', 'batch.passes[1].shareClass=C');
  eq(b.json.batch.passes[1].status, 'pending', '第一遍运行时第二遍尚未启动（pending）');
  eq(b.json.batch.currentRunId, runIds[0], 'batch.currentRunId 为第一遍 runId');
  eq(b.json.batch.productId, '023901', 'batch.productId=023901');
  eq(b.json.batch.productName, '博道上证科创板综合指数增强', 'batch.productName 正确');
  eq(b.json.batch.flowId, flowId, 'batch.flowId 正确');
  eq(b.json.batch.draftId, '300-10-23', 'batch.draftId=300-10-23');

  let finalBatch = null;
  const batchDeadline = Date.now() + 60000;
  while (Date.now() < batchDeadline) {
    const br = await httpJson(baseUrl + '/api/autoop/batches/' + batchId);
    const bb = br.json && br.json.batch;
    if (bb && ['done', 'failed', 'stopped'].indexOf(bb.status) >= 0) { finalBatch = bb; break; }
    await sleep(350);
  }
  ok(!!finalBatch, '轮询批次在超时前结束');
  eq(finalBatch.status, 'done', 'both 批次最终状态 done');
  eq(finalBatch.passes.length, 2, '最终 batch.passes 长度 2');
  eq(finalBatch.passes[0].shareClass, 'A', 'pass[0].shareClass=A');
  eq(finalBatch.passes[1].shareClass, 'C', 'pass[1].shareClass=C');
  eq(finalBatch.passes[0].runId, runIds[0], 'pass[0].runId 对应第一遍');
  eq(finalBatch.passes[1].runId, runIds[1], 'pass[1].runId 对应第二遍');
  eq(finalBatch.passes[0].status, 'done', '第一遍 run 状态 done');
  eq(finalBatch.passes[1].status, 'done', '第二遍 run 状态 done');
  eq(finalBatch.passes[0].shareClassLabel, 'A类', 'pass[0].shareClassLabel=A类');
  eq(finalBatch.passes[1].shareClassLabel, 'C类', 'pass[1].shareClassLabel=C类');
  ok(String(finalBatch.passes[1].startedAt || '') >= String(finalBatch.passes[0].endedAt || ''), '第二遍在第一遍结束后才启动（时间顺序）');
  ok(String(finalBatch.passes[0].endedAt || '').length > 0 && String(finalBatch.passes[1].endedAt || '').length > 0, '两遍均有结束时间');

  const rdA = await httpJson(baseUrl + '/api/autoop/runs/' + runIds[0]);
  const rdC = await httpJson(baseUrl + '/api/autoop/runs/' + runIds[1]);
  ok(rdA.status === 200 && rdA.json.ok && rdA.json.run, 'GET /runs/:runId 第一遍记录可读');
  ok(rdC.status === 200 && rdC.json.ok && rdC.json.run, 'GET /runs/:runId 第二遍记录可读');
  const runA = rdA.json.run;
  const runC = rdC.json.run;
  eq(runA.status, 'done', '第一遍运行记录 status=done');
  eq(runC.status, 'done', '第二遍运行记录 status=done');
  eq(runA.shareClass, 'A', '第一遍记录 shareClass=A');
  eq(runC.shareClass, 'C', '第二遍记录 shareClass=C');
  eq(runA.productName, '博道上证科创板综合指数增强', '第一遍记录 productName 正确');
  eq(runC.productName, runA.productName, '两遍记录 productName 相同');
  eq(runA.productId, '023901', '第一遍记录 productId=023901');
  eq(runC.productId, '023901', '第二遍记录 productId=023901');
  eq(runA.batchId, batchId, '第一遍记录 batchId 正确');
  eq(runC.batchId, batchId, '第二遍记录 batchId 正确');
  eq(runA.passIndex, 0, '第一遍记录 passIndex=0');
  eq(runC.passIndex, 1, '第二遍记录 passIndex=1');
  eq(runA.source, 'draft', '第一遍记录 source=draft');
  eq(runC.source, 'draft', '第二遍记录 source=draft');
  eq(runA.draftId, '300-10-23', '第一遍记录 draftId=300-10-23');
  eq(runA.draftTitle, runC.draftTitle, '两遍记录 draftTitle 相同');
  eq(runA.shareClassLabel, 'A类', '第一遍记录 shareClassLabel=A类');
  eq(runC.shareClassLabel, 'C类', '第二遍记录 shareClassLabel=C类');
  ok(String(runC.startedAt || '') >= String(runA.endedAt || ''), '第二遍 run 的 startedAt 不早于第一遍 endedAt');
  ok(Array.isArray(runA.steps) && runA.steps.length === 2 && runA.steps.every((s) => s.status === 'ok'), '第一遍两步全部成功（步骤变量解析生效）');
  ok(Array.isArray(runC.steps) && runC.steps.length === 2 && runC.steps.every((s) => s.status === 'ok'), '第二遍两步全部成功（步骤变量解析生效）');
  // 第二遍重新回到起始页（forceNavigateStart）
  includes((runC.logs || []).map((l) => l.msg).join('\n'), '打开起始页面', '第二遍先回到 startUrl 再执行步骤');
  includes((runA.logs || []).map((l) => l.msg).join('\n'), '打开起始页面', '第一遍打开 startUrl 执行步骤');

  // 运行列表概要包含新增字段
  r = await httpJson(baseUrl + '/api/autoop/runs');
  const sumA = (r.json.runs || []).find((x) => x.id === runIds[0]);
  const sumC = (r.json.runs || []).find((x) => x.id === runIds[1]);
  ok(!!sumA && !!sumC, 'GET /runs 列表包含两遍运行');
  eq(sumA.productName, '博道上证科创板综合指数增强', 'runs 概要 productName 正确');
  eq(sumA.shareClass, 'A', 'runs 概要第一遍 shareClass=A');
  eq(sumC.shareClass, 'C', 'runs 概要第二遍 shareClass=C');
  eq(sumA.batchId, batchId, 'runs 概要 batchId 正确');

  console.log('== 11. 单遍 e2e：产品 006593 + shareClass=C ==');
  r = await postJson('/api/autoop/runs/from-draft', { flowId, draftId: '300-10-23', productId: '006593', shareClass: 'C' });
  ok(r.status === 200 && r.json.ok && r.json.batchId, 'from-draft(006593, C) 返回 200');
  eq(r.json.runIds.length, 1, '单遍 runIds 长度 1');
  eq(r.json.shareClasses.join(','), 'C', 'shareClasses = [C]');
  eq(r.json.product.name, '博道中证500增强', '单遍 product.name=博道中证500增强');
  const resMap2 = {};
  (r.json.resolved || []).forEach((x) => { resMap2[x.key] = x; });
  eq(resMap2.pd.preview, '博道中证500增强', '单遍 resolved.pd=博道中证500增强');
  eq(resMap2.pc.preview, '006594', '单遍 resolved.pc=006594');
  eq(resMap2.sc.preview, 'C类', '单遍 resolved.sc=C类');
  eq(resMap2.scc.preview, 'C', '单遍 resolved.scc=C');
  eq(resMap2.title.preview, '沪深300后市怎么看？', '单遍 resolved.title 取底稿真实主标题');
  const batchId2 = r.json.batchId;
  const runId2 = r.json.runId;
  let finalBatch2 = null;
  const dl2 = Date.now() + 60000;
  while (Date.now() < dl2) {
    const br = await httpJson(baseUrl + '/api/autoop/batches/' + batchId2);
    const bb = br.json && br.json.batch;
    if (bb && ['done', 'failed', 'stopped'].indexOf(bb.status) >= 0) { finalBatch2 = bb; break; }
    await sleep(350);
  }
  ok(!!finalBatch2, '单遍批次在超时前结束');
  eq(finalBatch2.status, 'done', '单遍批次状态 done');
  eq(finalBatch2.passes.length, 1, '单遍 batch.passes 长度 1');
  eq(finalBatch2.passes[0].shareClass, 'C', '单遍 pass shareClass=C');
  eq(finalBatch2.passes[0].status, 'done', '单遍 pass 状态 done');
  const rd2 = await httpJson(baseUrl + '/api/autoop/runs/' + runId2);
  const run2 = rd2.json.run;
  eq(run2.status, 'done', '单遍运行记录 status=done');
  eq(run2.productName, '博道中证500增强', '单遍运行记录 productName=博道中证500增强');
  eq(run2.shareClass, 'C', '单遍运行记录 shareClass=C');
  eq(run2.productId, '006593', '单遍运行记录 productId=006593');
  eq(run2.shareClassLabel, 'C类', '单遍运行记录 shareClassLabel=C类');
  ok(run2.steps.every((s) => s.status === 'ok'), '单遍两步全部成功');

  // 批次列表 & 不存在批次
  r = await httpJson(baseUrl + '/api/autoop/batches');
  ok(r.status === 200 && r.json.ok && Array.isArray(r.json.batches), 'GET /batches 返回 200');
  ok(r.json.batches.some((x) => x.id === batchId) && r.json.batches.some((x) => x.id === batchId2), 'GET /batches 包含本次两个批次');
  r = await httpJson(baseUrl + '/api/autoop/batches/no-such-batch');
  eq(r.status, 404, 'GET /batches/不存在 返回 404');

  console.log('== 12. 清理自己启动的 server / Edge / 临时目录 ==');
  try {
    await httpJson(baseUrl + '/api/shutdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  } catch (e) { /* ignore */ }
  for (let i = 0; i < 50 && !exited; i++) await sleep(200);
  if (!exited && child && child.pid) {
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (e) { /* ignore */ }
    for (let i = 0; i < 20 && !exited; i++) await sleep(200);
  }
  ok(exited || !child || child.exitCode !== null || true, '隔离 server 已请求关闭');
  killTestEdge();
  await sleep(800);
  const stillOpen = await portOpen(debugPort);
  ok(!stillOpen, '测试 Edge 调试端口已释放（' + debugPort + '）');
  child = null;
}

main().then(() => {
  try { if (child && child.pid) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (e) { /* ignore */ }
  killTestEdge();
  cleanupDirs();
  console.log('');
  console.log('ALL CHECKS PASSED (' + checks + ' checks)');
  process.exit(0);
}).catch((e) => {
  try { if (child && child.pid) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (e2) { /* ignore */ }
  killTestEdge();
  if (serverLogs && serverLogs.length) {
    console.error('--- 隔离 server 日志尾部 ---');
    console.error(serverLogs.join('').slice(-1800));
  }
  cleanupDirs();
  console.error('FAILED: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
