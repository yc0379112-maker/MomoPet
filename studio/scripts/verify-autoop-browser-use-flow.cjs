// 验证：AI 按录制流程执行（隔离环境 + 模拟后台，从“错误首页”起跑也必须按录制步骤进入生产配置）
// 要点：禁止流程外菜单点击（wrongClicks=0）；流程变量用本次底稿/产品/份额覆盖（旧 C 类→本次 A 类、旧提报名→本次）；
//       走完录制流程后继续填完剩余材料并上传底图；提交前确认拦截（确认前 0 次提交）；确认后提交成功。
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const { EdgeBrowser } = require(path.join(ROOT, 'video-flow-lab', 'lib', 'cdp.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) {
  if (ok) console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）'));
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
function freePort() { return new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const t = Buffer.from(type, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0); return Buffer.concat([len, t, data, crc]); }
function makePng(w, h, r, g, b) { const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } } const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
function req(port, method, route, body, raw, ctype) { return new Promise((resolve, reject) => { const d = body == null ? null : (raw ? body : Buffer.from(JSON.stringify(body))); const headers = d ? { 'Content-Type': ctype || 'application/json', 'Content-Length': d.length } : {}; const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch) })); }); r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route))); if (d) r.write(d); r.end(); }); }
async function j(port, method, route, body, raw, ctype) { const r = await req(port, method, route, body, raw, ctype); let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {} return { status: r.status, json: x, text: r.buf.toString('utf8') }; }
function getJson(url) { return new Promise((resolve, reject) => { http.get(url, (r) => { const ch = []; r.on('data', (c) => ch.push(c)); r.on('end', () => { try { resolve(JSON.parse(Buffer.concat(ch).toString('utf8'))); } catch (e) { reject(e); } }); }).on('error', reject); }); }

const MOCK_HTML = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>财富号管理平台</title>',
  '<style>body{margin:0;background:#f2f5f9;font-family:"Microsoft YaHei",sans-serif;color:#16202e;display:flex;min-height:100vh}.side{width:200px;background:#fff;border-right:1px solid #d6dee9;padding:14px 10px;box-sizing:border-box}.side button{display:block;width:100%;text-align:left;border:0;background:#fff;padding:10px 12px;border-radius:8px;font-size:14px;cursor:pointer;color:#16202e;margin-bottom:4px}.side button:hover{background:#f2f7ff}.main{flex:1;padding:24px 30px;max-width:960px}.card{background:#fff;border:1px solid #d6dee9;border-radius:12px;padding:22px 26px;margin-bottom:16px}h1{font-size:18px;margin:0 0 12px}h2{font-size:16px;margin:0 0 12px}.tabs{display:flex;gap:10px;margin-bottom:16px}.tabs button{height:34px;padding:0 16px;border:1px solid #d6dee9;border-radius:8px;background:#fff;cursor:pointer;font-size:14px}.tabs button.active{background:#e8f2ff;border-color:#0969da;color:#0969da;font-weight:600}.field{display:flex;flex-direction:column;gap:5px;margin-bottom:12px;font-size:13px;color:#44526a}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px 16px}.full{grid-column:1/-1}input[type=text],select,textarea{height:34px;border:1px solid #d6dee9;border-radius:8px;padding:0 10px;font-size:14px;font-family:inherit}textarea{height:100px;padding:8px 10px}.btn{height:36px;padding:0 22px;border:none;border-radius:8px;background:#0969da;color:#fff;font-size:14px;font-weight:600;cursor:pointer;margin-top:6px}.btn.ghost{background:#fff;border:1px solid #d6dee9;color:#16202e}.modal{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center}.modal .box{background:#fff;border-radius:12px;padding:20px 24px;min-width:300px}.chk{display:flex;align-items:center;gap:8px;padding:6px 0;font-size:14px;cursor:pointer}.chk input{width:16px;height:16px}.product-card{display:flex;align-items:center;justify-content:space-between;border:1px solid #d6dee9;border-radius:10px;padding:14px 16px;margin-bottom:10px}.err{color:#cf222e;font-size:13px;margin-top:8px}.success{text-align:center}.success .icon{width:52px;height:52px;margin:6px auto 10px;border-radius:50%;background:#e6f4ea;color:#1a7f37;font-size:26px;font-weight:700;display:flex;align-items:center;justify-content:center}.success h2{color:#1a7f37}#successText{font-size:13px;line-height:1.7;text-align:left;background:#f7f9fc;border:1px solid #e8edf4;border-radius:8px;padding:10px 12px;margin:10px 0 14px}.hidden{display:none !important}</style></head><body>',
  '<aside class="side" id="sidebar"><div style="font-weight:700;padding:6px 12px 12px">财富号管理平台</div>',
  '<button type="button" data-nav="home">首页</button><button type="button" data-nav="content">内容管理</button><button type="button" data-nav="union">联合运营</button><button type="button" data-nav="h5">H5装修</button><button type="button" data-nav="menu">菜单管理</button></aside>',
  '<main class="main">',
  '<div id="viewHome"><div class="card"><h1>首页</h1><p>内容管理 · 我的提报列表</p><button type="button" class="btn ghost" id="homeDecoy">查看详情</button></div></div>',
  '<div id="viewWrong" class="hidden"><div class="card"><h1>错误页面</h1><p>这是流程之外的菜单页面，不应进入。</p></div></div>',
  '<div id="viewUnion" class="hidden"><div class="card"><h1>联合运营中心</h1><div class="tabs"><button type="button" id="tabOther">其他运营</button><button type="button" id="tabZchy">做持营</button></div><p>请选择运营模块。</p></div></div>',
  '<div id="viewList" class="hidden"><div class="card"><h1>做持营 · 产品列表</h1><div class="tabs"><button type="button" id="tabByProduct" class="active">分产品</button></div><div class="product-card"><b>博道上证科创板综合指数增强</b><button type="button" class="btn" id="reportNow">立即提报</button></div></div></div>',
  '<div id="viewReport" class="hidden"><div class="card"><h1>提报详情</h1>',
  '<label class="field">配置产品<select id="cfgProduct"><option value="">请选择</option><option value="博道上证科创板综合指数增强C(023902)">博道上证科创板综合指数增强C(023902)</option><option value="博道上证科创板综合指数增强A(023901)">博道上证科创板综合指数增强A(023901)</option></select></label>',
  '<label class="field">提报名称<input id="reportName" type="text" placeholder="请输入提报名称"></label>',
  '<button type="button" class="btn ghost" id="targetBtn">定向人群</button>',
  '<button type="button" class="btn" id="nextBtn">下一步</button></div></div>',
  '<div id="audienceModal" class="modal hidden"><div class="box"><h2>定向人群</h2><label class="chk"><input type="checkbox" id="chkShort">短期赎回</label><label class="chk"><input type="checkbox" id="chkIntent">意向赎回</label><button type="button" class="btn" id="audOk">确定</button></div></div>',
  '<div id="viewProduce" class="hidden"><div class="card"><h1>生产配置</h1><p>配置方式：投资指南机构说</p>',
  '<label class="field">主标题<input id="mainTitle" type="text" placeholder="请输入主标题"></label>',
  '<label class="field">简要说明<input id="summary" type="text" placeholder="请输入简要说明"></label>',
  '<div style="height:260px;background:#f7f9fc;border:1px dashed #d6dee9;border-radius:8px;margin:12px 0;display:flex;align-items:center;justify-content:center;color:#93a0b6">（中间说明区域）</div>',
  '<label class="field">正文<textarea id="body" placeholder="请输入正文"></textarea></label>',
  '<div class="row"><label class="field">标签<input id="tags" type="text" placeholder="请输入标签"></label><label class="field">风险提示<input id="risk" type="text" placeholder="请输入风险提示"></label></div>',
  '<label class="field full">产品配图<input id="cover" type="file" accept="image/*"></label><div id="coverName" style="font-size:12px;color:#1a7f37">未上传</div>',
  '<div class="field">右侧下方文案<input id="rightBottom" type="text" placeholder="请输入右侧下方文案"></div>',
  '<button type="button" class="btn" id="submitBtn">提交提报</button></div></div>',
  '<div id="successCard" class="card success hidden"><div class="icon">✓</div><h2>提报成功</h2><div id="successText"></div></div>',
  '</main><script>',
  '(function(){',
  '  var q=function(id){return document.getElementById(id);};',
  '  function wrong(where){ fetch("/api/wrong?where="+encodeURIComponent(where),{method:"POST"}); ["viewHome","viewUnion","viewList","viewReport","viewProduce","successCard","viewWrong"].forEach(function(id){q(id).classList.add("hidden");}); q("viewWrong").classList.remove("hidden"); }',
  '  document.querySelectorAll("#sidebar button").forEach(function(b){ b.addEventListener("click",function(){ var nav=b.getAttribute("data-nav"); if(nav==="union"){ ["viewHome","viewWrong","viewUnion","viewList","viewReport","viewProduce","successCard"].forEach(function(id){q(id).classList.add("hidden");}); q("viewUnion").classList.remove("hidden"); } else { wrong(b.textContent.trim()); } }); });',
  '  q("homeDecoy").addEventListener("click",function(){ wrong("首页查看详情"); });',
  '  q("tabOther").addEventListener("click",function(){ wrong("其他运营"); });',
  '  q("tabZchy").addEventListener("click",function(){ ["viewUnion","viewList"].forEach(function(id){q(id).classList.add("hidden");}); q("viewList").classList.remove("hidden"); });',
  '  q("tabByProduct").addEventListener("click",function(){ /* 分产品为当前列表视图 */ });',
  '  q("reportNow").addEventListener("click",function(){ q("viewList").classList.add("hidden"); q("viewReport").classList.remove("hidden"); });',
  '  q("targetBtn").addEventListener("click",function(){ q("audienceModal").classList.remove("hidden"); });',
  '  q("audOk").addEventListener("click",function(){ q("audienceModal").classList.add("hidden"); });',
  '  q("nextBtn").addEventListener("click",function(){ if(!q("reportName").value.trim()||!q("cfgProduct").value){alert("请先填写配置产品与提报名称");return;} if(!q("chkShort").checked||!q("chkIntent").checked){alert("请先勾选定向人群");return;} q("viewReport").classList.add("hidden"); q("viewProduce").classList.remove("hidden"); });',
  '  q("cover").addEventListener("change",function(){ var f=this.files&&this.files[0]; q("coverName").textContent=f?("已选择："+f.name+"（"+f.size+" 字节）"):"未上传"; });',
  '  q("submitBtn").addEventListener("click",function(){',
  '    var f=q("cover").files&&q("cover").files[0];',
  '    var payload={product:q("cfgProduct").value,reportName:q("reportName").value,mainTitle:q("mainTitle").value,summary:q("summary").value,body:q("body").value,tags:q("tags").value,risk:q("risk").value,coverName:f?f.name:"",coverSize:f?f.size:0};',
  '    fetch("/api/publish",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(function(r){return r.json();}).then(function(res){',
  '      if(!res.ok){ var d=document.createElement("div"); d.className="err"; d.textContent="请完善："+(res.errors||[]).join("、"); q("viewProduce").appendChild(d); return; }',
  '      q("viewProduce").classList.add("hidden"); q("successCard").classList.remove("hidden"); q("successText").textContent="产品："+payload.product+"；提报名称："+payload.reportName+"；主标题："+payload.mainTitle+"；简要说明："+payload.summary+"；主图："+payload.coverName+"；标签："+payload.tags+"；风险提示："+payload.risk+"；正文长度："+payload.body.length;',
  '    });',
  '  });',
  '})();',
  '<\/script></body></html>'
].join('\n');

const TEST_FLOW = {
  id: 'flow-ai-test-01',
  name: '联合运营做持营测试流程',
  description: '在财富号管理平台进入联合运营做持营，选择科创产品并配置定向人群后进入生产配置页面填写投资指南机构说文案。',
  startUrl: '',
  variables: [
    { key: 'productKeyword', label: '配置产品搜索关键词', type: 'text', defaultValue: '科创', required: false, bind: '' },
    { key: 'productName', label: '配置产品', type: 'text', defaultValue: '博道上证科创板综合指数增强C(023902)', required: false, bind: '' },
    { key: 'reportName', label: '提报名称', type: 'text', defaultValue: '科创C留存12.17', required: false, bind: '' },
    { key: 'mainTitle', label: '主标题', type: 'text', defaultValue: '旧录制主标题（不应使用）', required: false, bind: '' },
    { key: 'pageSummary', label: '简要说明', type: 'text', defaultValue: '旧录制简要说明（不应使用）', required: false, bind: '' },
  ],
  steps: [
    { id: 's1', action: 'click', label: '点击左侧联合运营子菜单，进入联合运营中心', target: { text: '联合运营', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's2', action: 'click', label: '切换到做持营', target: { text: '做持营', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's3', action: 'click', label: '点击分产品，查看按风险AUM展示的产品列表', target: { text: '分产品', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's4', action: 'click', label: '点击博道上证科创板综合指数增强C(023902)对应的立即提报', target: { text: '立即提报', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's5', action: 'wait', label: '等待提报详情表单加载完成', target: { text: '', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '配置产品', verify: '', confirm: false },
    { id: 's6', action: 'select', label: '选择配置产品博道上证科创板综合指数增强C(023902)', target: { text: '配置产品', selector: '', placeholder: '', index: 0 }, value: '{{productName}}', waitFor: '', verify: '', confirm: false },
    { id: 's7', action: 'click', label: '推广人群选择定向人群', target: { text: '定向人群', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's8', action: 'click', label: '勾选人群短期赎回', target: { text: '短期赎回', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's9', action: 'click', label: '勾选人群意向赎回', target: { text: '意向赎回', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's10', action: 'click', label: '点击确定保存定向人群', target: { text: '确定', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 's11', action: 'type', label: '填写提报名称', target: { text: '提报名称', selector: '', placeholder: '', index: 0 }, value: '{{reportName}}', waitFor: '', verify: '科创C留存12.17', confirm: false },
    { id: 's12', action: 'click', label: '点击下一步进入生产配置', target: { text: '下一步', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '配置方式', verify: '', confirm: false },
    { id: 's13', action: 'type', label: '填写投资指南机构说主标题', target: { text: '主标题', selector: '', placeholder: '', index: 0 }, value: '{{mainTitle}}', waitFor: '', verify: '', confirm: false },
    { id: 's14', action: 'type', label: '填写简要说明', target: { text: '简要说明', selector: '', placeholder: '', index: 0 }, value: '{{pageSummary}}', waitFor: '', verify: '', confirm: false },
    { id: 's15', action: 'scroll', label: '继续向下滚动查看左侧和右侧文案配置字段', target: { text: '右侧下方文案', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
  ],
};

(async () => {
  const DATA = path.join(ROOT, 'autoop-bu-flow-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  if (process.env.VERIFY_AIOP_CONFIG_FROM && fs.existsSync(process.env.VERIFY_AIOP_CONFIG_FROM)) {
    fs.mkdirSync(path.join(DATA, 'autoop'), { recursive: true });
    fs.copyFileSync(process.env.VERIFY_AIOP_CONFIG_FROM, path.join(DATA, 'autoop', 'config.json'));
  }
  const PORT = await freePort();
  const MOCK_PORT = await freePort();
  let autoopDebug = 9370;
  for (let p = 9370; p < 9390; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { autoopDebug = p; break; } }

  const mockState = { wrongClicks: [], attempts: [], publishes: [] };
  const mockSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (rq.method === 'GET' && u === '/home') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(MOCK_HTML); return; }
    if (rq.method === 'GET' && u === '/api/state') { rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(mockState)); return; }
    if (rq.method === 'POST' && u === '/api/wrong') { mockState.wrongClicks.push({ ts: new Date().toISOString(), where: decodeURIComponent((rq.url || '').split('where=')[1] || '') }); rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end('{"ok":true}'); return; }
    if (rq.method === 'POST' && u === '/api/publish') {
      const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
        let body = {}; try { body = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) {}
        mockState.attempts.push(Object.assign({ ts: new Date().toISOString() }, body));
        const errors = [];
        if (!body.product) errors.push('配置产品');
        if (!String(body.reportName || '').trim()) errors.push('提报名称');
        if (!String(body.mainTitle || '').trim()) errors.push('主标题');
        if (!String(body.summary || '').trim()) errors.push('简要说明');
        if (!String(body.body || '').trim()) errors.push('正文');
        if (!body.coverName || !(Number(body.coverSize) > 0)) errors.push('产品配图');
        if (errors.length) { rs.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify({ ok: false, errors })); return; }
        mockState.publishes.push(Object.assign({ ts: new Date().toISOString() }, body));
        rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify({ ok: true, id: mockState.publishes.length }));
      });
      return;
    }
    rs.writeHead(404); rs.end('not found');
  });
  await new Promise((res, rej) => { mockSrv.once('error', rej); mockSrv.listen(MOCK_PORT, '127.0.0.1', res); });
  const HOME_URL = 'http://127.0.0.1:' + MOCK_PORT + '/home';

  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), AUTOOP_DEBUG_PORT: String(autoopDebug), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  Object.keys(env).forEach((k) => { if (/^ALIYUN_/.test(k)) env[k] = ''; });
  let serverLog = '';
  const SERVER_EXE = process.env.VERIFY_AUTOOP_SERVER_EXE || '';
  const server = spawn(SERVER_EXE || process.execPath, SERVER_EXE ? [] : [path.join(ROOT, 'server.js')], { cwd: SERVER_EXE ? path.dirname(SERVER_EXE) : ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (c) => { serverLog += c.toString('utf8'); });
  server.stderr.on('data', (c) => { serverLog += c.toString('utf8'); });
  let inspectEdge = null;
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-400));
    if (!ready) throw new Error('server not ready');

    // 写入隔离的录制流程
    fs.mkdirSync(path.join(DATA, 'autoop', 'flows'), { recursive: true });
    fs.writeFileSync(path.join(DATA, 'autoop', 'flows', TEST_FLOW.id + '.json'), JSON.stringify(TEST_FLOW, null, 2));

    // 隔离底稿 + 底图 + 索引
    const DRAFT_ID = 'ai-flow-draft01';
    fs.mkdirSync(path.join(DATA, 'chiying', 'drafts'), { recursive: true });
    fs.mkdirSync(path.join(DATA, 'chiying', 'baseimages'), { recursive: true });
    const nowIso = new Date().toISOString();
    const basePng = makePng(180, 720, 20, 90, 180);
    fs.writeFileSync(path.join(DATA, 'chiying', 'baseimages', DRAFT_ID + '.png'), basePng);
    const draft = {
      id: DRAFT_ID, product: '科创', productName: '科创', date: '2026-12-17', dateKey: '2026-12-17', dateLabel: '12月17日',
      title: 'AI流程测试底稿', filename: 'AI流程测试底稿.docx', importedAt: nowIso, updatedAt: nowIso,
      sections: [
        { key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '科创 12 月投资观察' }] },
        { key: 'summary', label: '简要说明', heading: '简要说明', blocks: [{ type: 'text', text: '震荡市里如何布局科创？' }] },
        { key: 'floor1', label: '楼层一', heading: '近况分析', blocks: [{ type: 'text', text: '近期科创板块波动加大，长期机会仍在。' }] },
        { key: 'floor2', label: '楼层二', heading: '后市展望', blocks: [{ type: 'text', text: '从估值角度看，配置价值逐步显现。' }] },
        { key: 'tags', label: '页面四角文案', heading: '左侧上方文案', blocks: [{ type: 'text', text: '长期投资、科技成长' }] },
        { key: 'risk', label: '风险提示', heading: '风险提示', blocks: [{ type: 'text', text: '基金有风险，投资须谨慎。' }] },
      ],
      baseImage: { name: '底图', file: DRAFT_ID + '.png', width: 180, height: 720, outW: 1080, size: basePng.length, updatedAt: nowIso, sections: [] },
      warnings: [],
    };
    fs.writeFileSync(path.join(DATA, 'chiying', 'drafts', DRAFT_ID + '.json'), JSON.stringify(draft, null, 2));
    fs.writeFileSync(path.join(DATA, 'chiying', 'index.json'), JSON.stringify({ version: 1, drafts: [{
      id: DRAFT_ID, product: draft.product, productName: draft.productName, date: draft.date, dateLabel: draft.dateLabel,
      title: draft.title, filename: draft.filename, sections: draft.sections.length, images: 0, hasBaseImage: true, baseImageAt: nowIso, importedAt: nowIso, updatedAt: nowIso,
    }] }, null, 2));

    // 内嵌浏览器从“错误首页”打开（左侧有联合运营）
    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: HOME_URL });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开后台首页（流程起点页面）', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(250); }
    check(frameOk, '内嵌浏览器画面帧就绪');

    // 启动 AI（携带录制流程）
    const start = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '023901', shareClass: 'A', flowId: TEST_FLOW.id, maxSteps: 45, timeoutSec: 360 });
    check(start.status === 200 && start.json && start.json.ok && start.json.batchId && start.json.runId, 'POST /runs/ai-from-draft 携带录制流程启动 A 类', start.json ? { batchId: start.json.batchId, flow: start.json.flow } : start.text.slice(0, 300));
    if (!start.json || !start.json.ok) throw new Error('start AI flow run failed');
    check(start.json.flow && start.json.flow.id === TEST_FLOW.id && start.json.flow.stepCount === 15, '返回录制流程信息（15 步）', start.json.flow);
    const runId = start.json.runId;

    async function waitRun(rid, statuses, timeoutMs) {
      const t0 = Date.now(); let run = null;
      while (Date.now() - t0 < timeoutMs) {
        try { const rr = await j(PORT, 'GET', '/api/autoop/runs/' + rid); run = rr.json && rr.json.run; } catch (e) {}
        if (run && statuses.indexOf(run.status) >= 0) return run;
        if (run && ['failed', 'stopped', 'done', 'waiting_confirm', 'waiting_user'].indexOf(run.status) >= 0 && statuses.indexOf(run.status) < 0) return run;
        await sleep(1200);
      }
      return run;
    }
    async function getMock() { const st = await j(MOCK_PORT, 'GET', '/api/state'); return st.json || { wrongClicks: [], attempts: [], publishes: [] }; }
    async function inspectPage() {
      process.env.VFLAB_DEBUG_PORT = String(autoopDebug);
      if (!inspectEdge) { inspectEdge = new EdgeBrowser({ profileDir: path.join(DATA, 'inspect-profile') }); await inspectEdge.start(); await sleep(500); }
      const raw = await inspectEdge.evaluate("JSON.stringify((function(){var q=function(id){return document.getElementById(id);};var v=function(id){return !q(id).classList.contains('hidden');};return {home:v('viewHome'),wrong:v('viewWrong'),union:v('viewUnion'),list:v('viewList'),report:v('viewReport'),produce:v('viewProduce'),success:v('successCard'),modal:v('audienceModal'),cfgProduct:q('cfgProduct').value,reportName:q('reportName').value,mainTitle:q('mainTitle').value,summary:q('summary').value,body:q('body').value,tags:q('tags').value,risk:q('risk').value,coverName:q('coverName').textContent,shortChecked:q('chkShort').checked,intentChecked:q('chkIntent').checked};})())");
      return JSON.parse(raw);
    }

    console.log('== 等待 AI 按录制流程进入生产配置并停在提交前确认 ==');
    const run = await waitRun(runId, ['waiting_confirm'], 360000);
    check(run && run.status === 'waiting_confirm', 'AI 到达提交前确认（waiting_confirm）', run ? { status: run.status, error: run.error, steps: (run.steps || []).length } : null);
    if (!run || run.status !== 'waiting_confirm') {
      console.log('run diagnostics:', JSON.stringify(run ? { status: run.status, error: run.error, logs: (run.logs || []).slice(-10) } : null).slice(0, 2200));
      throw new Error('AI flow run did not reach waiting_confirm');
    }
    check(run.agent && run.agent.flowId === TEST_FLOW.id, '运行记录记录了所用录制流程', run.agent && { model: run.agent.model, flowId: run.agent.flowId, flowName: run.agent.flowName });
    check(Array.isArray(run.logs) && run.logs.some((l) => String(l.msg || '').indexOf('按录制流程') >= 0), '日志显示正在按录制流程操作', (run.logs || []).slice(0, 4));
    const mock = await getMock();
    check(mock.wrongClicks.length === 0, '没有点击录制流程以外的菜单/链接（wrongClicks=0）', mock.wrongClicks);
    check(mock.attempts.length === 0 && mock.publishes.length === 0, '确认前没有触发提交（0 次）', { attempts: mock.attempts.length, publishes: mock.publishes.length });
    const pg = await inspectPage();
    check(pg.produce && !pg.success && !pg.wrong, '页面最终停在生产配置页（未进入错误页/成功页）', { produce: pg.produce, wrong: pg.wrong, success: pg.success });
    check(pg.cfgProduct === '博道上证科创板综合指数增强A(023901)', '配置产品已按本次 A 类替换（旧录制 C 类被忽略）', pg.cfgProduct);
    check(pg.reportName === '科创A留存12.17', '提报名称按本次份额替换为 A（旧录制为 C）', pg.reportName);
    check(pg.mainTitle === '科创 12 月投资观察' && pg.summary === '震荡市里如何布局科创？', '主标题/简要说明使用本次底稿材料而非旧录制值', { main: pg.mainTitle, summary: pg.summary });
    check(pg.shortChecked && pg.intentChecked && !pg.modal, '已勾选定向人群短期赎回/意向赎回并关闭弹窗', { short: pg.shortChecked, intent: pg.intentChecked, modal: pg.modal });
    check(String(pg.body).indexOf('近期科创板块波动加大') >= 0 && String(pg.body).indexOf('后市展望') >= 0, '录制流程结束后继续填写本次正文', String(pg.body).slice(0, 80));
    check(String(pg.tags).indexOf('长期投资') >= 0 && String(pg.risk).indexOf('基金有风险') >= 0, '继续填写本次标签与风险提示', { tags: pg.tags, risk: pg.risk });
    check(String(pg.coverName).indexOf('baseImage.png') >= 0, '继续上传本次底图', pg.coverName);
    check(run.pending && run.pending.type === 'confirm', '待确认状态为 confirm', run.pending && run.pending.type);

    console.log('== 确认提交 ==');
    const c = await j(PORT, 'POST', '/api/autoop/runs/' + runId + '/confirm', { approve: true });
    check(c.status === 200 && c.json && c.json.ok, '确认接口返回成功', c.status);
    const done = await waitRun(runId, ['done'], 240000);
    check(done && done.status === 'done', 'AI 提交完成（done）', done ? { status: done.status, error: done.error, summary: done.summary } : null);
    if (!done || done.status !== 'done') {
      console.log('submit diagnostics:', JSON.stringify(done ? { status: done.status, error: done.error, logs: (done.logs || []).slice(-8) } : null).slice(0, 1800));
      throw new Error('AI flow submit failed');
    }
    const mock2 = await getMock();
    check(mock2.publishes.length === 1, '平台收到 1 次成功提报', { publishes: mock2.publishes.length, attempts: mock2.attempts.length });
    const pub = mock2.publishes[0] || {};
    check(pub.product === '博道上证科创板综合指数增强A(023901)' && pub.reportName === '科创A留存12.17' && pub.mainTitle === '科创 12 月投资观察' && String(pub.body).indexOf('近期科创板块波动加大') >= 0 && String(pub.coverName).indexOf('baseImage.png') >= 0 && Number(pub.coverSize) > 0, '提报内容为本次材料（A 类 / 底图）', { product: pub.product, reportName: pub.reportName, title: pub.mainTitle, cover: pub.coverName });
    check(mock2.wrongClicks.length === 0, '整个运行过程没有点击流程外菜单', mock2.wrongClicks.length);
    let batch = null;
    const bid = start.json.batchId;
    for (let i = 0; i < 20; i++) { const br = await j(PORT, 'GET', '/api/autoop/batches/' + bid); batch = br.json && br.json.batch; if (batch && batch.status === 'done') break; await sleep(500); }
    check(batch && batch.status === 'done' && batch.flowId === TEST_FLOW.id, '批次完成并记录录制流程', batch && { status: batch.status, flowId: batch.flowId, flowName: batch.flowName });
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
  } finally {
    try { if (inspectEdge) await inspectEdge.close(); } catch (e) {}
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(700);
    try { if (server.exitCode === null) server.kill(); } catch (e) {}
    try { mockSrv.close(); } catch (e) {}
    await sleep(500);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
