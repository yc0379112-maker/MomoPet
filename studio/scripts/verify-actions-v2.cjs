// 隔离验证：lib/autoop/actions-v2.js 通用自动操作引擎
// 仅在本机 127.0.0.1 随机端口 + 工作区临时目录 + 独立 Edge profile 下运行，不接触真实服务/数据。
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const { EdgeBrowser } = require(path.join(ROOT, 'lib', 'autoop', 'cdp.js'));
const { execute, inspect } = require(path.join(ROOT, 'lib', 'autoop', 'actions-v2.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let passed = 0;
function check(ok, label, detail) {
  if (ok) { passed += 1; console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const t = Buffer.from(type, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0); return Buffer.concat([len, t, data, crc]); }
function makePng(w, h, r, g, b) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const TINY_PNG_B64 = makePng(4, 4, 20, 120, 220).toString('base64');

const PAGE = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>actions-v2 隔离测试页</title>
<style>
body{margin:0;padding:16px 20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;color:#16202e;background:#fff;width:1000px}
h1{font-size:18px;margin:0 0 10px}
.row{margin:6px 0;display:flex;align-items:center;gap:8px}
input[type=text],select,textarea{height:32px;border:1px solid #bbb;border-radius:6px;padding:0 8px;font-size:14px;box-sizing:border-box}
input[type=file]{height:30px;border:1px solid #bbb;padding:2px;box-sizing:border-box}
button,.btn{height:32px;padding:0 14px;border:1px solid #bbb;border-radius:6px;background:#f5f5f5;cursor:pointer;font-size:14px}
button.sensitive{background:#d93025;color:#fff;border-color:#d93025}
ul#opts{list-style:none;margin:4px 0;padding:4px;border:1px solid #ccc;width:260px;border-radius:6px}
ul#opts li{padding:5px 8px;cursor:pointer;border-radius:4px}
ul#opts li:hover{background:#eef}
.hidden{display:none}
#editor{min-height:110px;border:1px solid #bbb;border-radius:6px;padding:8px;width:560px}
table{border-collapse:collapse;margin-top:6px}
td,th{border:1px solid #ccc;padding:4px 10px}
</style></head><body>
<h1 id="title">自动操作引擎隔离测试页</h1>
<div class="row"><span>名称</span><input id="name" type="text" value="" placeholder="请输入名称"></div>
<div class="row"><span>编码</span><textarea id="code"></textarea></div>
<div class="row"><span>城市</span><select id="city"><option value="">请选择</option><option value="bj">北京</option><option value="sh">上海</option><option value="gz">广州</option></select></div>
<div class="row"><span>重复</span><select id="dupSel"><option value="1">重复项</option><option value="2">重复项</option><option value="3">唯一项</option></select></div>
<div class="row"><span>文件</span><input id="file" type="file"></div>
<div class="row"><button id="nextBtn" type="button">下一步</button><button id="plainBtn" type="button">普通按钮</button><button id="sensitiveBtn" type="button" class="sensitive">发布</button><button id="saveBtn" type="button">保存草稿</button></div>
<form id="f" action="/never" method="get" onsubmit="window.__submitted=(window.__submitted||0)+1;return false;">
  <div class="row"><button id="implicitBtn">隐式提交按钮</button><input id="implicitInput" type="submit" value="提交表单"><button id="inFormPlain" type="button">普通按钮二</button></div>
</form>
<div id="fakeDiv" style="padding:6px;background:#fafafa;display:inline-block">不可点击的普通文本块</div>
<div class="row"><button id="submitBtn" type="button" class="sensitive">确认发布</button></div>
<div id="multiBox" class="row"><span class="multi-item">多选一</span><span class="multi-item">多选一</span></div>
<div id="hidden" class="hidden">隐藏元素文本</div>
<div id="tabState">尚未操作</div>
<div class="row"><span>密码</span><input id="pwd" type="password" value="old-secret"><span>验证码</span><input id="smsCode" type="text" placeholder="请输入短信验证码" value="123456"></div>
<div class="row"><button id="hookBtn" type="button">触发钩子</button><button id="hookBtn2" type="button">钩子失败按钮</button><button id="emptyIdBtn" type="button">空身份按钮</button><div id="hookState">未触发</div></div>
<div class="row"><input id="file2" type="file"><input id="file3" type="file"></div>
<div id="resultBox">结果区：空</div>
<div class="row"><button id="waitBtn" type="button">稍后出现</button><div id="waitSlot"></div></div>
<div class="row"><span>阅读文本</span><span id="readText">阅读内容 123</span><input id="readInput" type="text" value="已有输入值"></div>
<ul id="opts">
  <li role="option" data-v="A">A类份额</li>
  <li role="option" data-v="B">B类份额</li>
  <li role="option" data-v="C">C类份额</li>
  <li role="option" disabled aria-disabled="true">禁用项</li>
  <li role="option" class="hidden">隐藏项</li>
  <li role="option" data-v="D1">重复项</li>
  <li role="option" data-v="D2">重复项</li>
</ul>
<div id="chooseState">未选择</div>
<table id="tbl"><thead><tr><th>姓名</th><th>份额</th></tr></thead><tbody><tr><td>张三</td><td>A类</td></tr><tr><td>李四</td><td>C类</td></tr></tbody></table>
<div id="editor" contenteditable="true"></div>
<a id="dlBtn" class="btn" href="/download" style="display:inline-block;line-height:32px;text-decoration:none;color:#16202e">下载文件</a>
<script>
window.__clicks = { next:0, save:0, plain:0, submit:0, choose:0, wait:0 };
window.__submitted = 0;
window.__released = 0;
function byId(id){ return document.getElementById(id); }
byId('nextBtn').addEventListener('click', function(){ window.__clicks.next++; byId('tabState').textContent = '已进入下一步'; });
byId('hookBtn').addEventListener('click', function(){ byId('hookState').textContent = '钩子按钮已触发'; });
byId('hookBtn2').addEventListener('click', function(){ byId('hookState').textContent = '不应触发'; });
byId('emptyIdBtn').addEventListener('click', function(){ byId('hookState').textContent = '空身份按钮已触发'; });
byId('plainBtn').addEventListener('click', function(){ window.__clicks.plain++; byId('tabState').textContent = '普通按钮已点击'; });
byId('inFormPlain').addEventListener('click', function(){ window.__clicks.plain++; byId('tabState').textContent = '表单内普通按钮已点击'; });
byId('sensitiveBtn').addEventListener('click', function(){ window.__released++; byId('resultBox').textContent = '结果区：发布已触发'; });
byId('saveBtn').addEventListener('click', function(){ window.__released++; byId('resultBox').textContent = '结果区：草稿已保存'; });
byId('submitBtn').addEventListener('click', function(){ window.__released++; byId('resultBox').textContent = '结果区：发布成功'; });
byId('waitBtn').addEventListener('click', function(){ window.__clicks.wait++; setTimeout(function(){ byId('waitSlot').textContent = '等待出现文本'; }, 350); });
document.querySelectorAll('#opts li').forEach(function(li){
  li.addEventListener('click', function(){
    if(li.getAttribute('aria-disabled') === 'true') return;
    window.__clicks.choose++;
    document.querySelectorAll('#opts li').forEach(function(x){ x.setAttribute('aria-selected','false'); x.classList.remove('selected'); });
    li.setAttribute('aria-selected','true'); li.classList.add('selected');
    byId('chooseState').textContent = '已选择：' + li.textContent.trim();
  });
});
</script>
</body></html>`;

(async () => {
  const TMP = path.join(ROOT, '.tmp', 'verify-actions-v2-' + Date.now());
  const PROFILE = path.join(TMP, 'edge-profile');
  const DOWNLOAD = path.join(TMP, 'downloads');
  const UPLOAD_FILE = path.join(TMP, '上传 素材.png');
  fs.mkdirSync(PROFILE, { recursive: true });
  fs.mkdirSync(DOWNLOAD, { recursive: true });
  fs.writeFileSync(UPLOAD_FILE, makePng(8, 8, 200, 30, 30));

  const SITE_PORT = await freePort();
  const DEBUG_PORT = await freePort();
  const server = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (u === '/page') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); rs.end(PAGE); return; }
    if (u === '/download') {
      rs.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="report name.txt"', 'Content-Length': Buffer.byteLength('hello-download-content') });
      rs.end('hello-download-content'); return;
    }
    rs.writeHead(404); rs.end('not found');
  });
  await new Promise((res, rej) => { server.once('error', rej); server.listen(SITE_PORT, '127.0.0.1', res); });
  const URL = 'http://127.0.0.1:' + SITE_PORT + '/page';

  let browser = null;
  const checks = { count: 0, throwAt: -1 };
  const ctx = {
    approved: false,
    dir: DOWNLOAD,
    locateTimeoutMs: 500,
    verifyTimeoutMs: 900,
    timeoutMs: 1500,
    check() { checks.count += 1; if (checks.throwAt > 0 && checks.count >= checks.throwAt) throw new Error('用户已取消'); },
  };
  const resetCounters = async () => {
    await browser.evaluate('window.__submitted=0; window.__released=0; window.__clicks={next:0,save:0,plain:0,submit:0,choose:0,wait:0}; window.__xss=undefined; true');
  };
  const pageState = () => browser.evaluate('({submitted:window.__submitted,released:window.__released,clicks:window.__clicks,xss:window.__xss===undefined?null:window.__xss,tab:document.getElementById("tabState").textContent,result:document.getElementById("resultBox").textContent,choose:document.getElementById("chooseState").textContent,wait:document.getElementById("waitSlot").textContent,next:window.__clicks.next})');
  async function expectReject(promise, re, label) {
    let err = null;
    try { await promise; } catch (e) { err = e; }
    check(!!err && re.test(String(err && err.message || '')), label, err ? err.message : '未抛错');
    return err;
  }

  try {
    browser = new EdgeBrowser({ profileDir: PROFILE, debugPort: DEBUG_PORT });
    await browser.start();
    await browser.navigate(URL);
    await sleep(300);

    console.log('== 1. type / read：严格定位、身份校验、回读与 verify ==');
    let err = await expectReject(execute(browser, { action: 'type', selector: '.multi-item', value: 'x' }, ctx), /不唯一/, '非唯一选择器被拒绝');
    check(err && err.code === 'not-unique', '错误码 not-unique', err && err.code);
    await expectReject(execute(browser, { action: 'type', selector: '#hidden', value: 'x' }, ctx), /不可见/, '隐藏元素被拒绝');
    await expectReject(execute(browser, { action: 'type', selector: '#name', value: '草稿名称', identity: '错误身份' }, ctx), /文本与预期不一致/, 'identity 不匹配被拒绝');
    check((await browser.evaluate('document.getElementById("name").value')) === '', 'identity 拒绝后未写入');

    checks.throwAt = checks.count + 1;
    await expectReject(execute(browser, { action: 'type', selector: '#name', value: '不应写入' }, ctx), /用户已取消/, 'ctx.check 抛错时中止');
    checks.throwAt = -1;
    check((await browser.evaluate('document.getElementById("name").value')) === '', 'ctx.check 抛错后未产生副作用');

    check((await inspect(browser, { action: 'type', selector: '#name', value: '基金名称A' }, ctx)) === false, 'inspect 初始 type 为 false');
    const typeStep = { action: 'type', selector: '#name', value: '基金名称A', verify: '基金名称A', field: '产品名称' };
    let r = await execute(browser, typeStep, ctx);
    check(r.verified === true && r.value === '基金名称A', 'type 写入成功并返回 value/verified', r);
    check((await browser.evaluate('document.getElementById("name").value')) === '基金名称A', 'type 回读值正确');
    check((await inspect(browser, typeStep, ctx)) === true, 'inspect 完成后 type 为 true');
    r = await execute(browser, { action: 'read', selector: '#readText' }, ctx);
    check(r.value === '阅读内容 123', 'read 读取可见文本', r.value);
    r = await execute(browser, { action: 'read', selector: '#readInput' }, ctx);
    check(r.value === '已有输入值', 'read 读取输入框值', r.value);
    check((await inspect(browser, { action: 'read', selector: '#readText' }, ctx)) === true, 'inspect read 为 true');

    console.log('== 2. select / upload ==');
    r = await execute(browser, { action: 'select', selector: '#city', value: '上海' }, ctx);
    check(r.value === '上海' && (await browser.evaluate('document.getElementById("city").value')) === 'sh', 'select 精确选择上海', r.value);
    check((await inspect(browser, { action: 'select', selector: '#city', value: '上海' }, ctx)) === true, 'inspect select 为 true');
    await expectReject(execute(browser, { action: 'select', selector: '#city', value: '上' }, ctx), /没有精确匹配项/, 'select 禁止模糊匹配');
    await expectReject(execute(browser, { action: 'select', selector: '#dupSel', value: '重复项' }, ctx), /多个匹配/, 'select 重名选项被拒绝');
    check((await browser.evaluate('document.getElementById("dupSel").value')) === '1', 'select 歧义拒绝后值未变');

    r = await execute(browser, { action: 'upload', selector: '#file', value: UPLOAD_FILE }, ctx);
    check(r.value === path.resolve(UPLOAD_FILE), 'upload 返回绝对路径', r.value);
    check((await browser.evaluate('document.getElementById("file").files[0].name')) === path.basename(UPLOAD_FILE), 'upload 文件选择生效');
    check((await inspect(browser, { action: 'upload', selector: '#file', value: UPLOAD_FILE }, ctx)) === true, 'inspect upload 为 true');
    await expectReject(execute(browser, { action: 'upload', selector: '#file', value: path.join(TMP, '不存在.png') }, ctx), /不存在/, 'upload 不存在的文件被拒绝');

    console.log('== 3. click / submit：禁止随意点击、隐式提交与敏感门禁 ==');
    await resetCounters();
    await expectReject(execute(browser, { action: 'click', selector: '#fakeDiv' }, ctx), /不是可点击控件/, '普通文本块被拒绝点击');
    await expectReject(execute(browser, { action: 'click', selector: '#sensitiveBtn' }, ctx), /敏感按钮/, 'click 命中“发布”被拒绝');
    await expectReject(execute(browser, { action: 'click', selector: '#saveBtn' }, ctx), /敏感按钮/, 'click 命中“保存”被拒绝');
    await expectReject(execute(browser, { action: 'click', selector: '#implicitBtn' }, ctx), /表单提交|隐式提交/, 'click 命中表单内默认提交按钮被拒绝');
    await expectReject(execute(browser, { action: 'click', selector: '#implicitInput' }, ctx), /表单提交|隐式提交/, 'click 命中 input[type=submit] 被拒绝');
    await expectReject(execute(browser, { action: 'click', selector: '#nextBtn', identity: '错误文本' }, ctx), /文本与预期不一致/, 'click identity 不匹配被拒绝');
    let st = await pageState();
    check(st.released === 0 && st.submitted === 0 && st.next === 0, '全部拒绝后无任何点击/提交副作用', { released: st.released, submitted: st.submitted, next: st.next });

    r = await execute(browser, { action: 'click', selector: '#nextBtn', identity: '下一步', verify: '已进入下一步' }, ctx);
    check(r.value === '下一步', 'click 非敏感按钮成功', r);
    st = await pageState();
    check(st.next === 1 && st.tab === '已进入下一步', 'click 实际生效一次且 verify 通过', { next: st.next, tab: st.tab });
    check((await inspect(browser, { action: 'click', selector: '#nextBtn', verify: '已进入下一步' }, ctx)) === true, 'inspect click(带 verify) 为 true');
    check((await inspect(browser, { action: 'click', selector: '#nextBtn' }, ctx)) === false, 'inspect click(无 verify) 为 false');

    r = await execute(browser, { action: 'click', selector: '#inFormPlain', verify: '表单内普通按钮已点击' }, ctx);
    st = await pageState();
    check(st.clicks.plain === 1 && st.submitted === 0, '表单内 type=button 可点击且不触发提交', { plain: st.clicks.plain, submitted: st.submitted });

    await expectReject(execute(browser, { action: 'submit', selector: '#submitBtn', verify: '发布成功' }, ctx), /未获人工批准/, 'submit 未批准被拒绝');
    await resetCounters();
    ctx.approved = true;
    const submitStep = { action: 'submit', selector: '#submitBtn', identity: '确认发布', verify: '发布成功', label: '确认发布' };
    r = await execute(browser, submitStep, ctx);
    check(r.verified === true && r.value === '确认发布', 'submit 批准后成功', r);
    st = await pageState();
    check(st.released === 1 && st.result.indexOf('发布成功') >= 0, 'submit 实际生效一次', { released: st.released, result: st.result });
    check((await inspect(browser, submitStep, ctx)) === true, 'inspect submit 为 true');
    r = await execute(browser, submitStep, ctx);
    st = await pageState();
    check(r.verified === true && st.released === 1, 'submit 防重复：二次执行返回已验证结果且未再次点击', { released: st.released });

    const uncertainStep = { action: 'click', selector: '#plainBtn', label: '无校验点击' };
    await resetCounters();
    await expectReject(execute(browser, { action: 'click', selector: '#plainBtn', verify: '不可能出现的文本', label: '错误校验点击' }, ctx), /未出现预期文本/, 'verify 不满足时报错');
    await expectReject(execute(browser, { action: 'click', selector: '#plainBtn', verify: '不可能出现的文本', label: '错误校验点击' }, ctx), /重复执行风险|上次执行结果不确定/, '结果不确定后禁止自动重试');
    st = await pageState();
    check(st.clicks.plain === 1, '不确定步骤二次执行未再次点击', { plain: st.clicks.plain });
    ctx.approved = false;

    console.log('== 4. choose ==');
    await resetCounters();
    r = await execute(browser, { action: 'choose', optionsSelector: '#opts li', value: 'B类份额' }, ctx);
    st = await pageState();
    check(r.value === 'B类份额' && st.choose === '已选择：B类份额' && st.clicks.choose === 1, 'choose 精确选择 B类份额', { value: r.value, choose: st.choose });
    await expectReject(execute(browser, { action: 'choose', optionsSelector: '#opts li', value: 'B' }, ctx), /没有与「B」精确匹配/, 'choose 禁止模糊匹配');
    await expectReject(execute(browser, { action: 'choose', optionsSelector: '#opts li', value: '隐藏项' }, ctx), /没有与「隐藏项」精确匹配/, 'choose 忽略不可见选项');
    await expectReject(execute(browser, { action: 'choose', optionsSelector: '#opts li', value: '重复项' }, ctx), /多个同名/, 'choose 重名选项被拒绝');
    await expectReject(execute(browser, { action: 'choose', optionsSelector: '#opts li', value: '禁用项' }, ctx), /没有与「禁用项」精确匹配/, 'choose 忽略禁用选项');
    st = await pageState();
    check(st.clicks.choose === 1, 'choose 失败时没有乱点', { choose: st.clicks.choose });
    let decideArgs = null;
    ctx.decide = async (cands, step) => { decideArgs = { cands: cands.slice(), action: step.action }; return 'A类份额'; };
    r = await execute(browser, { action: 'choose', optionsSelector: '#opts li', label: '选择份额' }, ctx);
    st = await pageState();
    check(r.value === 'A类份额' && st.choose === '已选择：A类份额', 'choose 使用 ctx.decide 返回值', { value: r.value, choose: st.choose });
    check(decideArgs && decideArgs.cands.indexOf('A类份额') >= 0 && decideArgs.cands.indexOf('隐藏项') < 0, 'ctx.decide 仅收到实际可见可选项', decideArgs && decideArgs.cands);
    ctx.decide = async () => '不存在的选项';
    await expectReject(execute(browser, { action: 'choose', optionsSelector: '#opts li', label: '决定无效' }, ctx), /没有与「不存在的选项」精确匹配/, 'ctx.decide 返回无效文本被拒绝');
    ctx.decide = null;

    console.log('== 5. table / wait ==');
    r = await execute(browser, { action: 'table', selector: '#tbl' }, ctx);
    check(JSON.stringify(r.value.headers) === JSON.stringify(['姓名', '份额']) && JSON.stringify(r.value.rows) === JSON.stringify([['张三', 'A类'], ['李四', 'C类']]), 'table 提取表头与行', r.value);
    check((await inspect(browser, { action: 'table', selector: '#tbl' }, ctx)) === true, 'inspect table 为 true');
    await expectReject(execute(browser, { action: 'table', selector: '#readText' }, ctx), /不是表格/, 'table 作用于非表格被拒绝');

    await expectReject(execute(browser, { action: 'wait', selector: '#waitSlot span', timeoutMs: 400 }, ctx), /等待超时/, 'wait 未出现时超时');
    await execute(browser, { action: 'click', selector: '#waitBtn' }, ctx);
    r = await execute(browser, { action: 'wait', verify: '等待出现文本', timeoutMs: 1500 }, ctx);
    check(r.value === '等待出现文本', 'wait 等待 verify 文本出现', r);
    check((await inspect(browser, { action: 'wait', verify: '等待出现文本' }, ctx)) === true, 'inspect wait 为 true');
    r = await execute(browser, { action: 'wait', value: 120 }, ctx);
    check(r.value === 120, 'wait 毫秒等待', r);

    console.log('== 6. richtext：安全正文/加粗/颜色/图片与暂停 ==');
    const richStep = {
      action: 'richtext', selector: '#editor', field: '正文',
      value: '<p>稳健<strong>加粗</strong><span style="color: rgb(255, 0, 0); background:url(x)">红色</span><script>window.__xss=1<\/script><iframe src="javascript:alert(1)"></iframe></p><img src="data:image/png;base64,' + TINY_PNG_B64 + '" onerror="window.__xss=2">'
    };
    r = await execute(browser, richStep, ctx);
    const richState = await browser.evaluate('({xss: window.__xss===undefined?null:window.__xss, html: document.getElementById("editor").innerHTML, text: document.getElementById("editor").innerText, scripts: document.getElementById("editor").querySelectorAll("script,iframe,object,embed").length, bold: document.getElementById("editor").querySelectorAll("strong,b").length, img: document.getElementById("editor").querySelectorAll("img").length})');
    check(r.verified === true && r.value === '稳健加粗红色', 'richtext 写入成功并返回安全正文', { value: r.value, verified: r.verified });
    check(richState.xss === null && richState.scripts === 0, 'richtext 已移除 script/iframe 与事件属性', { xss: richState.xss, scripts: richState.scripts });
    check(richState.bold >= 1 && richState.img === 1, 'richtext 保留加粗与图片', { bold: richState.bold, img: richState.img });
    check(richState.html.indexOf('background') < 0, 'richtext 仅保留安全颜色样式', richState.html.slice(0, 120));
    check((await inspect(browser, richStep, ctx)) === true, 'inspect richtext 为 true');
    let pausedErr = await expectReject(execute(browser, { action: 'richtext', selector: '#editor', value: { text: '图片测试', images: ['C:/Windows/System32/not-allowed.png'] } }, ctx), /已暂停/, 'richtext 本地图片路径明确暂停');
    check(pausedErr && pausedErr.paused === true, '暂停错误带 paused=true', pausedErr && { code: pausedErr.code, paused: pausedErr.paused });
    await browser.evaluate('window.__origExec = document.execCommand; document.execCommand = undefined; true');
    pausedErr = await expectReject(execute(browser, { action: 'richtext', selector: '#editor', value: { text: '能力不足正文' } }, ctx), /已暂停/, 'execCommand 不可用时明确暂停');
    check(pausedErr && pausedErr.paused === true, '能力不足暂停带 paused=true');
    await browser.evaluate('document.execCommand = window.__origExec; true');
    await expectReject(execute(browser, { action: 'richtext', selector: '#editor', value: { text: '坏颜色', color: { text: '坏颜色', color: 'red; background:url(x)' } } }, ctx), /颜色/, 'richtext 拒绝不安全颜色');
    r = await execute(browser, { action: 'richtext', selector: '#editor2', value: 'x' }, ctx).catch((e) => ({ err: e }));
    check(r && r.err && /未找到目标元素/.test(r.err.message), 'richtext 目标不存在时报错', r && r.err && r.err.message);

    console.log('== 7. download：只写 ctx.dir、文件名安全、完成校验 ==');
    await expectReject(execute(browser, { action: 'download', selector: '#dlBtn' }, Object.assign({}, ctx, { dir: '' })), /缺少 ctx.dir/, 'download 缺少 ctx.dir 被拒绝');
    const dlStep = { action: 'download', selector: '#dlBtn', identity: '下载文件', value: '../../evil name?.txt' };
    r = await execute(browser, dlStep, ctx);
    const dlPath = r.value;
    check(path.dirname(dlPath) === path.resolve(DOWNLOAD), 'download 只写入 ctx.dir', dlPath);
    check(path.basename(dlPath) === 'evil name_.txt', 'download 文件名已安全净化', path.basename(dlPath));
    check(fs.existsSync(dlPath) && fs.readFileSync(dlPath, 'utf8') === 'hello-download-content', 'download 文件内容完整');
    check((await inspect(browser, dlStep, ctx)) === true, 'inspect download 为 true');
    const outside = path.join(TMP, 'evil name_.txt');
    check(!fs.existsSync(outside), 'download 未写到 ctx.dir 之外');
    const dlStep2 = { action: 'download', selector: '#dlBtn', value: '报告.txt' };
    r = await execute(browser, dlStep2, ctx);
    check(path.basename(r.value) === '报告.txt' && fs.readFileSync(r.value, 'utf8') === 'hello-download-content', 'download 使用指定安全文件名', path.basename(r.value));

    console.log('== 8. beforeEffect 钩子 / 空 identity / 密码与验证码拦截 ==');
    const hooks = [];
    ctx.beforeEffect = () => { hooks.push({ at: checks.count, state: 'hook' }); };
    r = await execute(browser, { action: 'click', selector: '#hookBtn', identity: '', verify: '钩子按钮已触发' }, ctx);
    check(r.verified === true && hooks.length === 1, 'click 成功前调用 beforeEffect 且空 identity 不严格匹配', { hooks: hooks.length });
    check((await browser.evaluate('document.getElementById("hookState").textContent')) === '钩子按钮已触发', '空 identity 按钮实际已点击');
    hooks.length = 0;
    r = await execute(browser, { action: 'upload', selector: '#file2', value: UPLOAD_FILE }, ctx);
    check(r.verified === true && hooks.length === 1, 'upload 发送文件前调用 beforeEffect', { hooks: hooks.length });
    check((await browser.evaluate('document.getElementById("file2").files[0].name')) === path.basename(UPLOAD_FILE), 'upload 钩子调用后文件已写入');
    hooks.length = 0;
    ctx.beforeEffect = () => { throw new Error('落盘失败'); };
    await expectReject(execute(browser, { action: 'click', selector: '#hookBtn2' }, ctx), /落盘失败/, 'beforeEffect 抛错时 click 中止');
    await expectReject(execute(browser, { action: 'upload', selector: '#file3', value: UPLOAD_FILE }, ctx), /落盘失败/, 'beforeEffect 抛错时 upload 中止');
    check((await browser.evaluate('document.getElementById("hookState").textContent')) === '钩子按钮已触发', 'beforeEffect 抛错后 click 无副作用');
    check((await browser.evaluate('document.getElementById("file3").files.length')) === 0, 'beforeEffect 抛错后 upload 未发送文件');
    ctx.beforeEffect = null;
    check((await inspect(browser, { action: 'read', selector: '#readText', identity: '' }, ctx)) === true, 'read 空 identity 不严格匹配');

    await expectReject(execute(browser, { action: 'type', selector: '#pwd', value: '新密码' }, ctx), /禁止读取或写入密码字段/, 'type 写入密码框被拒绝');
    await expectReject(execute(browser, { action: 'type', selector: '#smsCode', value: '654321' }, ctx), /禁止读取或写入验证码字段/, 'type 写入验证码框被拒绝');
    await expectReject(execute(browser, { action: 'read', selector: '#pwd' }, ctx), /禁止读取或写入密码字段/, 'read 读取密码框被拒绝');
    await expectReject(execute(browser, { action: 'read', selector: '#smsCode' }, ctx), /禁止读取或写入验证码字段/, 'read 读取验证码框被拒绝');
    check((await browser.evaluate('document.getElementById("pwd").value')) === 'old-secret' && (await browser.evaluate('document.getElementById("smsCode").value')) === '123456', '密码与验证码值未被改写');
    check((await inspect(browser, { action: 'type', selector: '#pwd', value: 'old-secret' }, ctx)) === false, 'inspect 密码框为 false');
    check((await inspect(browser, { action: 'read', selector: '#smsCode' }, ctx)) === false, 'inspect 验证码框为 false');

    console.log('== 9. inspect 只读性与契约边界 ==');
    const beforeHtml = await browser.evaluate('document.getElementById("editor").innerHTML');
    await inspect(browser, { action: 'richtext', selector: '#editor', value: '任意不匹配内容' }, ctx);
    const afterHtml = await browser.evaluate('document.getElementById("editor").innerHTML');
    check(beforeHtml === afterHtml, 'inspect richtext 不修改页面内容');
    check((await inspect(browser, { action: 'submit', selector: '#submitBtn' }, ctx)) === false, 'inspect submit(无 verify) 为 false');
    check((await inspect(browser, { action: 'unknown', selector: '#x' }, ctx)) === false, 'inspect 未知动作返回 false 不抛错');
    await expectReject(execute(browser, { action: 'scroll', selector: '#name' }, ctx), /不支持的步骤动作/, '不支持的 action 被拒绝');
    await expectReject(execute(browser, { action: 'type', selector: '#name', value: 'x' }, {}), /缺少上下文安全检查/, '缺少 ctx.check 被拒绝');
  } catch (e) {
    failed += 1;
    console.log('  [FAIL] 未捕获异常：' + (e && e.stack ? e.stack : e));
  } finally {
    try { if (browser) await browser.close(); } catch (e) { /* ignore */ }
    try { await new Promise((res) => server.close(res)); } catch (e) { /* ignore */ }
    for (let i = 0; i < 8; i++) {
      try { fs.rmSync(TMP, { recursive: true, force: true }); if (!fs.existsSync(TMP)) break; } catch (e) { /* ignore */ }
      await sleep(350);
    }
  }
  console.log('\n结果：通过 ' + passed + ' 项，失败 ' + failed + ' 项');
  if (failed > 0) process.exitCode = 1;
})();
