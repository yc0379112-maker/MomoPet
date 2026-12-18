// 验证：browser-use 实时 AI 操作全链路（隔离数据目录/端口；不触碰真实 studio-data 与平台账号）
// 流程：隔离服务 + 模拟发布页 → 启动 AI（A+C 两遍）→ 第 1 遍 AI 填写/上传后停在确认（未提交）→ 确认 → 提交成功
//       → 第 2 遍 AI 自动回到表单填写 C 类并等待确认（仍未提交）→ 确认 → 提交成功 → 批次完成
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
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>财富号发文模拟</title>',
  '<style>body{margin:0;background:#f2f5f9;font-family:"Microsoft YaHei",sans-serif;color:#16202e}.card{max-width:760px;margin:22px auto;background:#fff;border:1px solid #d6dee9;border-radius:12px;padding:22px 26px}h1{font-size:18px;margin:0 0 14px}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px 16px}.field{display:flex;flex-direction:column;gap:5px;margin-bottom:12px;font-size:13px;color:#44526a}.full{grid-column:1/-1}input[type=text],select,textarea{height:34px;border:1px solid #d6dee9;border-radius:8px;padding:0 10px;font-size:14px;font-family:inherit}textarea{height:110px;padding:8px 10px;resize:vertical}input[type=file]{font-size:13px}#coverName{font-size:12px;color:#1a7f37;margin-top:4px}.btn{height:36px;padding:0 22px;border:none;border-radius:8px;background:#0969da;color:#fff;font-size:14px;font-weight:600;cursor:pointer;margin-top:8px}.err{display:none;background:#fde8ea;border:1px solid #f1b5bb;color:#cf222e;border-radius:8px;padding:10px 12px;font-size:13px;margin-bottom:12px}.success{text-align:center}.success .icon{width:52px;height:52px;margin:6px auto 10px;border-radius:50%;background:#e6f4ea;color:#1a7f37;font-size:26px;font-weight:700;display:flex;align-items:center;justify-content:center}.success h2{color:#1a7f37;margin:0 0 8px}#successText{font-size:13px;color:#44526a;line-height:1.7;text-align:left;background:#f7f9fc;border:1px solid #e8edf4;border-radius:8px;padding:10px 12px;margin:10px 0 14px}</style></head><body>',
  '<div class="card" id="formCard"><h1>发布文章</h1><div class="err" id="errBox"></div>',
  '<div class="row"><label class="field">产品<select id="product"><option value="">请选择产品</option><option value="博道远航混合">博道远航混合</option><option value="博道久航混合">博道久航混合</option><option value="博道盛彦混合">博道盛彦混合</option></select></label>',
  '<label class="field">份额类别<select id="shareClass"><option value="">请选择份额</option><option value="A">A类（008318）</option><option value="C">C类（008319）</option><option value="T">T类（031456）</option></select></label></div>',
  '<label class="field">主标题<input id="title" type="text" placeholder="请输入主标题"></label>',
  '<label class="field">简要说明<input id="summary" type="text" placeholder="请输入简要说明"></label>',
  '<label class="field full">正文<textarea id="body" placeholder="请输入正文"></textarea></label>',
  '<div class="row"><label class="field">标签<input id="tags" type="text" placeholder="请输入标签"></label><label class="field">风险提示<input id="risk" type="text" placeholder="请输入风险提示"></label></div>',
  '<label class="field full">底图<input id="cover" type="file" accept="image/*"></label><div id="coverName">未上传</div>',
  '<button type="button" class="btn" id="submitBtn">提交发布</button></div>',
  '<div class="card success" id="successCard" style="display:none"><div class="icon">✓</div><h2>发布成功</h2><div id="successText"></div><button type="button" class="btn" id="againBtn">再发布一篇</button></div>',
  '<script>',
  '(function(){',
  '  var q=function(id){return document.getElementById(id);};',
  '  q("cover").addEventListener("change",function(){var f=this.files&&this.files[0];q("coverName").textContent=f?("已选择："+f.name+"（"+f.size+" 字节）"):"未上传";});',
  '  q("submitBtn").addEventListener("click",function(){',
  '    var sc=q("shareClass");var f=q("cover").files&&q("cover").files[0];',
  '    var payload={product:q("product").value,shareClass:sc.value,shareClassText:sc.options[sc.selectedIndex]?sc.options[sc.selectedIndex].text:"",title:q("title").value,summary:q("summary").value,body:q("body").value,tags:q("tags").value,risk:q("risk").value,coverName:f?f.name:"",coverSize:f?f.size:0};',
  '    fetch("/api/publish",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(function(r){return r.json();}).then(function(res){',
  '      var eb=q("errBox");',
  '      if(!res.ok){eb.textContent="请完善以下内容后再提交："+(res.errors||[]).join("、");eb.style.display="block";return;}',
  '      eb.style.display="none";q("formCard").style.display="none";q("successCard").style.display="block";',
  '      q("successText").textContent="标题："+payload.title+"；产品："+payload.product+"；份额："+payload.shareClassText+"；主图："+payload.coverName+"；标签："+payload.tags+"；风险提示："+payload.risk+"；正文长度："+payload.body.length;',
  '    });',
  '  });',
  '  q("againBtn").addEventListener("click",function(){',
  '    ["product","shareClass","title","summary","body","tags","risk"].forEach(function(id){q(id).value="";});',
  '    q("cover").value="";q("coverName").textContent="未上传";q("errBox").style.display="none";q("successCard").style.display="none";q("formCard").style.display="block";',
  '  });',
  '})();',
  '<\/script></body></html>'
].join('\n');

(async () => {
  const DATA = path.join(ROOT, 'autoop-bu-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  const PORT = await freePort();
  const MOCK_PORT = await freePort();
  let autoopDebug = 9370;
  for (let p = 9370; p < 9390; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { autoopDebug = p; break; } }

  // ---- 模拟发布平台 ----
  const mockState = { attempts: [], publishes: [] };
  const mockSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (rq.method === 'GET' && u === '/publish') {
      rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(MOCK_HTML); return;
    }
    if (rq.method === 'GET' && u === '/api/state') {
      rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(mockState)); return;
    }
    if (rq.method === 'POST' && u === '/api/publish') {
      const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
        let body = {}; try { body = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) {}
        mockState.attempts.push(Object.assign({ ts: new Date().toISOString() }, body));
        const errors = [];
        if (!body.product) errors.push('产品');
        if (!body.shareClass) errors.push('份额类别');
        if (!String(body.title || '').trim()) errors.push('主标题');
        if (!String(body.summary || '').trim()) errors.push('简要说明');
        if (!String(body.body || '').trim()) errors.push('正文');
        if (!body.coverName || !(Number(body.coverSize) > 0)) errors.push('底图');
        if (errors.length) { rs.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify({ ok: false, errors })); return; }
        mockState.publishes.push(Object.assign({ ts: new Date().toISOString() }, body));
        rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify({ ok: true, id: mockState.publishes.length }));
      });
      return;
    }
    rs.writeHead(404); rs.end('not found');
  });
  await new Promise((res, rej) => { mockSrv.once('error', rej); mockSrv.listen(MOCK_PORT, '127.0.0.1', res); });
  const MOCK_URL = 'http://127.0.0.1:' + MOCK_PORT + '/publish';

  // ---- 隔离主服务 ----
  const env = Object.assign({}, process.env, {
    STUDIO_DATA_DIR: DATA,
    PORT: String(PORT),
    AUTOOP_DEBUG_PORT: String(autoopDebug),
    STUDIO_NO_BROWSER: '1',
    STUDIO_CLOUD_FROM_ENV: '1',
    STUDIO_API_BASE: '',
    STUDIO_TOKEN: '',
  });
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
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-500));
    if (!ready) throw new Error('server not ready');

    console.log('== 1. 健康检查（browser-use 环境） ==');
    const health = await j(PORT, 'GET', '/api/autoop/health');
    check(health.status === 200 && health.json && health.json.aiOps && health.json.aiOps.ok === true, '自动操作健康检查报告 browser-use 就绪', health.json && health.json.aiOps ? { ok: health.json.aiOps.ok, browserUse: health.json.aiOps.browserUse, version: health.json.aiOps.version } : health.text.slice(0, 200));
    check(!!(health.json && health.json.ai && health.json.ai.configured), 'AI 接口配置可用（不复述密钥）');

    // ---- 隔离底稿 + 底图 ----
    const DRAFT_ID = 'ai-e2e-draft01';
    const draftDir = path.join(DATA, 'chiying', 'drafts');
    const baseDir = path.join(DATA, 'chiying', 'baseimages');
    fs.mkdirSync(draftDir, { recursive: true });
    fs.mkdirSync(baseDir, { recursive: true });
    const nowIso = new Date().toISOString();
    const basePng = makePng(180, 720, 20, 90, 180);
    fs.writeFileSync(path.join(baseDir, DRAFT_ID + '.png'), basePng);
    const draft = {
      id: DRAFT_ID,
      product: '博道久航混合',
      productName: '博道久航混合',
      date: '2026-12-16',
      dateKey: '2026-12-16',
      title: 'AI实时操作隔离测试底稿',
      filename: 'AI实时操作隔离测试底稿.docx',
      importedAt: nowIso,
      updatedAt: nowIso,
      sections: [
        { key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '博道久航混合 12 月投资观察' }] },
        { key: 'summary', label: '简要说明', heading: '简要说明（限56字）', blocks: [{ type: 'text', text: '震荡市里看长期，定投与持有体验如何兼顾？' }] },
        { key: 'floor1', label: '楼层一', heading: '近况分析', blocks: [{ type: 'text', text: '近期市场波动加大，结构性机会仍在。' }] },
        { key: 'floor2', label: '楼层二', heading: '后市展望', blocks: [{ type: 'text', text: '从估值与盈利两个维度看，中长期配置价值逐步显现。' }] },
        { key: 'tags', label: '页面四角文案', heading: '左侧上方文案', blocks: [{ type: 'text', text: '长期投资、均衡配置' }] },
        { key: 'risk', label: '风险提示', heading: '风险提示', blocks: [{ type: 'text', text: '基金有风险，投资须谨慎。' }] },
      ],
      baseImage: { name: '底图', file: DRAFT_ID + '.png', width: 180, height: 720, outW: 1080, size: basePng.length, updatedAt: nowIso, sections: [] },
      warnings: [],
    };
    fs.writeFileSync(path.join(draftDir, DRAFT_ID + '.json'), JSON.stringify(draft, null, 2));

    console.log('== 2. 打开发布页并启动 AI（A+C 两遍） ==');
    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: MOCK_URL });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开发布页', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(250); }
    check(frameOk, '内嵌浏览器画面帧就绪');
    let targets = await getJson('http://127.0.0.1:' + autoopDebug + '/json/list');
    const pageTargets = targets.filter((t) => t.type === 'page');
    check(pageTargets.length === 1 && pageTargets[0].url.indexOf('/publish') >= 0, '隔离 Edge 当前只有 1 个发布页标签', pageTargets.map((t) => t.url));
    const est = await j(PORT, 'GET', '/api/autoop/embed/status');
    check(est.status === 200 && est.json && est.json.ok, '内嵌浏览器文件选择桥接状态可读');

    const start = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '008318', shareClass: 'both', maxSteps: 26, timeoutSec: 240 });
    check(start.status === 200 && start.json && start.json.ok && start.json.batchId && Array.isArray(start.json.runIds) && start.json.runIds.length === 2, 'POST /runs/ai-from-draft 创建 A+C 批次', start.json ? { batchId: start.json.batchId, shareClasses: start.json.shareClasses } : start.text.slice(0, 300));
    if (!start.json || !start.json.ok) throw new Error('start ai run failed: ' + start.text.slice(0, 300));
    const batchId = start.json.batchId;
    const runIds = start.json.runIds;
    check(JSON.stringify(start.json.shareClasses) === JSON.stringify(['A', 'C']), '批次份额顺序为先 A 后 C', start.json.shareClasses);
    // 并发互斥：AI 运行中再启动固定/Draft/AI 应 409
    const conflict = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '008318', shareClass: 'A' });
    check(conflict.status === 409, 'AI 运行中重复启动被拒绝（409）', conflict.status);

    async function waitRun(runId, statuses, timeoutMs, label) {
      const t0 = Date.now(); let run = null;
      while (Date.now() - t0 < timeoutMs) {
        try { const rr = await j(PORT, 'GET', '/api/autoop/runs/' + runId); run = rr.json && rr.json.run; } catch (e) {}
        if (run && statuses.indexOf(run.status) >= 0) return run;
        if (run && ['failed', 'stopped', 'done', 'waiting_confirm', 'waiting_user'].indexOf(run.status) >= 0 && statuses.indexOf(run.status) < 0) return run;
        await sleep(1200);
      }
      return run;
    }
    async function getMock() { const st = await j(MOCK_PORT, 'GET', '/api/state'); return st.json || { attempts: [], publishes: [] }; }
    async function inspectPage() {
      process.env.VFLAB_DEBUG_PORT = String(autoopDebug);
      if (!inspectEdge) { inspectEdge = new EdgeBrowser({ profileDir: path.join(DATA, 'inspect-profile') }); await inspectEdge.start(); await sleep(500); }
      const raw = await inspectEdge.evaluate("JSON.stringify((function(){var q=function(id){return document.getElementById(id);};return {product:q('product').value,shareClass:q('shareClass').value,shareClassText:q('shareClass').options[q('shareClass').selectedIndex]?q('shareClass').options[q('shareClass').selectedIndex].text:'',title:q('title').value,summary:q('summary').value,body:q('body').value,tags:q('tags').value,risk:q('risk').value,coverName:q('coverName').textContent,formVisible:q('formCard').style.display!=='none',successVisible:q('successCard').style.display!=='none'};})())");
      return JSON.parse(raw);
    }

    // ---- 第 1 遍：填写 → 等待确认 ----
    console.log('== 3. 第 1 遍（A类）：AI 填写/上传后停在提交前确认 ==');
    let run1 = await waitRun(runIds[0], ['waiting_confirm'], 260000);
    check(run1 && run1.status === 'waiting_confirm', '第 1 遍进入等待确认（waiting_confirm）', run1 ? { status: run1.status, error: run1.error, steps: (run1.steps || []).length, summary: run1.summary } : 'no run');
    if (!run1 || run1.status !== 'waiting_confirm') {
      console.log('run1 diagnostics:', JSON.stringify(run1 ? { status: run1.status, error: run1.error, logs: (run1.logs || []).slice(-8) } : null).slice(0, 1800));
      throw new Error('run1 did not reach waiting_confirm');
    }
    check(run1.mode === 'ai' && run1.batchId === batchId && run1.passIndex === 0 && run1.shareClass === 'A', '第 1 遍运行记录字段正确（mode=ai / passIndex=0 / A类）', { mode: run1.mode, passIndex: run1.passIndex, shareClass: run1.shareClass });
    check(Array.isArray(run1.steps) && run1.steps.length >= 1 && run1.steps.some((s) => s.message), 'AI 执行步骤已实时落盘', (run1.steps || []).map((s) => s.message).slice(0, 6));
    check(Array.isArray(run1.logs) && run1.logs.length >= 2, '运行日志非空', (run1.logs || []).length);
    check(run1.pending && run1.pending.type === 'confirm' && run1.pending.message, '待确认状态带 confirm 提示', run1.pending && { type: run1.pending.type, stepLabel: run1.pending.stepLabel, message: String(run1.pending.message).slice(0, 80) });
    let m1 = await getMock();
    check(m1.publishes.length === 0 && m1.attempts.length === 0, '确认前页面没有任何提交（未点提交按钮）', { attempts: m1.attempts.length, publishes: m1.publishes.length });
    let pg1 = await inspectPage();
    check(pg1.formVisible && !pg1.successVisible, '确认前页面仍停在表单页（未提交成功）');
    check(pg1.product === '博道久航混合' && pg1.shareClass === 'A', 'AI 已选对产品与 A 类份额', { product: pg1.product, shareClass: pg1.shareClass });
    check(String(pg1.title).indexOf('博道久航混合') >= 0 && String(pg1.summary).indexOf('震荡市') >= 0, 'AI 已填写主标题与简要说明', { title: pg1.title, summary: pg1.summary });
    check(String(pg1.body).indexOf('近期市场波动加大') >= 0 && String(pg1.body).indexOf('后市展望') >= 0 && String(pg1.body).indexOf('\n') >= 0, 'AI 已填写正文并保留分段', { body: String(pg1.body).slice(0, 120) });
    check(String(pg1.tags).indexOf('长期投资') >= 0 && String(pg1.risk).indexOf('基金有风险') >= 0, 'AI 已填写标签与风险提示', { tags: pg1.tags, risk: pg1.risk });
    check(String(pg1.coverName).indexOf('baseImage.png') >= 0, 'AI 已上传底图到文件输入框', pg1.coverName);
    targets = await getJson('http://127.0.0.1:' + autoopDebug + '/json/list');
    check(targets.filter((t) => t.type === 'page').length === 1, 'AI 操作期间没有额外残留标签页', targets.filter((t) => t.type === 'page').map((t) => t.url));

    // ---- 确认提交 ----
    console.log('== 4. 确认后 AI 提交第 1 遍 ==');
    const c1 = await j(PORT, 'POST', '/api/autoop/runs/' + runIds[0] + '/confirm', { approve: true });
    check(c1.status === 200 && c1.json && c1.json.ok, '确认接口返回成功', c1.status);
    run1 = await waitRun(runIds[0], ['done'], 200000);
    check(run1 && run1.status === 'done', '第 1 遍提交完成（done）', run1 ? { status: run1.status, error: run1.error, summary: run1.summary } : 'no run');
    if (!run1 || run1.status !== 'done') {
      console.log('run1 submit diagnostics:', JSON.stringify(run1 ? { status: run1.status, error: run1.error, logs: (run1.logs || []).slice(-8) } : null).slice(0, 1800));
      throw new Error('run1 submit failed');
    }
    m1 = await getMock();
    check(m1.publishes.length === 1 && m1.attempts.length >= 1, '模拟平台收到 1 次成功发布', { attempts: m1.attempts.length, publishes: m1.publishes.length });
    const pub1 = m1.publishes[0] || {};
    check(pub1.product === '博道久航混合' && pub1.shareClass === 'A' && String(pub1.title).indexOf('博道久航混合') >= 0 && String(pub1.body).indexOf('近期市场波动加大') >= 0 && String(pub1.coverName).indexOf('baseImage.png') >= 0 && Number(pub1.coverSize) > 0, '第 1 遍提交内容与材料一致（A类 + 底图）', { product: pub1.product, shareClass: pub1.shareClass, title: pub1.title, cover: pub1.coverName, coverSize: pub1.coverSize });

    // ---- 第 2 遍：C类 ----
    console.log('== 5. 第 2 遍（C类）：AI 回到表单填写并再次等待确认 ==');
    let run2 = await waitRun(runIds[1], ['waiting_confirm'], 260000);
    check(run2 && run2.status === 'waiting_confirm', '第 2 遍进入等待确认（waiting_confirm）', run2 ? { status: run2.status, error: run2.error, steps: (run2.steps || []).length, logs: (run2.logs || []).slice(-3) } : 'no run');
    if (!run2 || run2.status !== 'waiting_confirm') {
      console.log('run2 diagnostics:', JSON.stringify(run2 ? { status: run2.status, error: run2.error, logs: (run2.logs || []).slice(-8) } : null).slice(0, 1800));
      throw new Error('run2 did not reach waiting_confirm');
    }
    check(run2.batchId === batchId && run2.passIndex === 1 && run2.shareClass === 'C', '第 2 遍运行记录字段正确（passIndex=1 / C类）', { passIndex: run2.passIndex, shareClass: run2.shareClass });
    let m2 = await getMock();
    check(m2.publishes.length === 1 && m2.attempts.length === 1, '第 2 遍确认前没有提交（仍只有第 1 遍 1 次）', { attempts: m2.attempts.length, publishes: m2.publishes.length });
    let pg2 = await inspectPage();
    check(pg2.formVisible && !pg2.successVisible && pg2.shareClass === 'C' && pg2.product === '博道久航混合', '第 2 遍已回到表单并改为 C 类份额', { formVisible: pg2.formVisible, product: pg2.product, shareClass: pg2.shareClass });
    check(String(pg2.title).indexOf('博道久航混合') >= 0 && String(pg2.coverName).indexOf('baseImage.png') >= 0 && String(pg2.body).indexOf('后市展望') >= 0, '第 2 遍已重新填写标题/正文并上传底图', { title: pg2.title, cover: pg2.coverName });
    const batchMid = await j(PORT, 'GET', '/api/autoop/batches/' + batchId);
    check(batchMid.status === 200 && batchMid.json.batch.mode === 'ai' && batchMid.json.batch.status === 'running' && batchMid.json.batch.currentRunId === runIds[1] && batchMid.json.batch.passes[1].status === 'running', '批次查询反映第 2 遍进行中', batchMid.json && batchMid.json.batch ? { status: batchMid.json.batch.status, currentIndex: batchMid.json.batch.currentIndex } : batchMid.text.slice(0, 200));

    const c2 = await j(PORT, 'POST', '/api/autoop/runs/' + runIds[1] + '/confirm', { approve: true });
    check(c2.status === 200 && c2.json && c2.json.ok, '第 2 遍确认接口返回成功', c2.status);
    run2 = await waitRun(runIds[1], ['done'], 200000);
    check(run2 && run2.status === 'done', '第 2 遍提交完成（done）', run2 ? { status: run2.status, error: run2.error, summary: run2.summary } : 'no run');
    if (!run2 || run2.status !== 'done') {
      console.log('run2 submit diagnostics:', JSON.stringify(run2 ? { status: run2.status, error: run2.error, logs: (run2.logs || []).slice(-8) } : null).slice(0, 1800));
      throw new Error('run2 submit failed');
    }
    let batch = null;
    for (let i = 0; i < 20; i++) { const br = await j(PORT, 'GET', '/api/autoop/batches/' + batchId); batch = br.json && br.json.batch; if (batch && batch.status === 'done') break; await sleep(500); }
    check(!!batch && batch.status === 'done' && batch.passes.every((p) => p.status === 'done'), 'A+C 批次全部完成（done）', batch ? { status: batch.status, passes: batch.passes.map((p) => ({ shareClass: p.shareClass, status: p.status })) } : null);
    m2 = await getMock();
    check(m2.publishes.length === 2 && m2.publishes[1].shareClass === 'C' && m2.publishes[1].product === '博道久航混合' && String(m2.publishes[1].coverName).indexOf('baseImage.png') >= 0 && String(m2.publishes[1].body).indexOf('近期市场波动加大') >= 0, '第 2 遍提交内容为 C 类且材料一致', { publishes: m2.publishes.map((p) => ({ shareClass: p.shareClass, title: p.title, cover: p.coverName })) });

    console.log('== 6. 收尾检查 ==');
    const frame2 = await req(PORT, 'GET', '/api/autoop/embed/frame');
    check(frame2.status === 200 && frame2.buf.length > 500, 'AI 结束后内嵌浏览器仍存活并可取帧', frame2.status);
    targets = await getJson('http://127.0.0.1:' + autoopDebug + '/json/list');
    check(targets.filter((t) => t.type === 'page').length === 1, 'AI 结束后没有残留额外标签页', targets.filter((t) => t.type === 'page').map((t) => t.url));
    const rl = await j(PORT, 'GET', '/api/autoop/runs');
    check(rl.status === 200 && rl.json && Array.isArray(rl.json.runs) && rl.json.runs.filter((r) => runIds.indexOf(r.id) >= 0 && r.mode === 'ai').length === 2, '/runs 列表包含两条 AI 运行记录', rl.json ? rl.json.runs.filter((r) => runIds.indexOf(r.id) >= 0).map((r) => ({ id: r.id, mode: r.mode, status: r.status })) : '');
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1000));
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
