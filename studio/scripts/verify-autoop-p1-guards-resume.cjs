// 离线验证 P1：页面/网络硬约束 + 断点续跑（不调用任何付费模型）
// 1. 页面层守卫：填写阶段拦截提交类点击/表单提交，提交阶段只允许一次点击
// 2. 网络层白名单：主框架站外跳转被拦截，同站/白名单允许
// 3. 回放阶段停止后从断点续跑：跳过已完成步骤，不调用模型，最终只提交一次
// 4. 提交前等待确认时停止：续跑只恢复等待确认状态，不自动提交；确认后提交成功
// 5. AI 阶段停止后从断点续跑：跳过回放，改由 AI 从当前页面继续（本地假模型端点计数）
// 6. 非法续跑拦截：已完成/非 AI 记录/无断点记录/不存在
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const { EdgeBrowser } = require(path.join(ROOT, 'lib', 'autoop', 'cdp.js'));
const guards = require(path.join(ROOT, 'lib', 'autoop', 'guards.js'));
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
function req(port, method, route, body) { return new Promise((resolve, reject) => { const d = body == null ? null : Buffer.from(JSON.stringify(body)); const headers = d ? { 'Content-Type': 'application/json', 'Content-Length': d.length } : {}; const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch) })); }); r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route))); if (d) r.write(d); r.end(); }); }
async function j(port, method, route, body) { const r = await req(port, method, route, body); let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {} return { status: r.status, json: x, text: r.buf.toString('utf8') }; }
function logsOf(run) { return ((run && run.logs) || []).map((l) => String(l && l.msg || '')); }
function logsAfter(run, marker) { const arr = logsOf(run); let idx = -1; for (let i = arr.length - 1; i >= 0; i--) { if (arr[i].indexOf(marker) >= 0) { idx = i; break; } } return idx < 0 ? [] : arr.slice(idx); }

const MOCK_HTML = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>P1 硬约束与断点续跑模拟发布页</title>',
  '<style>body{margin:0;background:#f2f5f9;font-family:"Microsoft YaHei",sans-serif;color:#16202e}.card{max-width:760px;margin:22px auto;background:#fff;border:1px solid #d6dee9;border-radius:12px;padding:22px 26px}h1{font-size:18px;margin:0 0 14px}.field{display:flex;flex-direction:column;gap:5px;margin-bottom:12px;font-size:13px;color:#44526a}input[type=text],textarea{height:34px;border:1px solid #d6dee9;border-radius:8px;padding:0 10px;font-size:14px;font-family:inherit}textarea{height:110px;padding:8px 10px}.btn{height:36px;padding:0 22px;border:none;border-radius:8px;background:#0969da;color:#fff;font-size:14px;font-weight:600;cursor:pointer;margin-top:8px}.success{text-align:center;color:#1a7f37}.hidden{display:none !important}</style></head><body>',
  '<div class="card" id="formCard"><h1>发布文章</h1>',
  '<label class="field">主标题<input id="title" type="text" placeholder="请输入主标题"></label>',
  '<label class="field">简要说明<input id="summary" type="text" placeholder="请输入简要说明"></label>',
  '<label class="field">正文<textarea id="body" placeholder="请输入正文"></textarea></label>',
  '<label class="field">标签<input id="tags" type="text" placeholder="请输入标签"></label>',
  '<label class="field">风险提示<input id="risk" type="text" placeholder="请输入风险提示"></label>',
  '<label class="field">底图<input id="cover" type="file" accept="image/*"></label><div id="coverName">未上传</div>',
  '<button type="button" class="btn" id="submitBtn">提交发布</button></div>',
  '<div class="card success hidden" id="successCard"><h2>发布成功</h2><div id="successText"></div></div>',
  '<script>(function(){var q=function(id){return document.getElementById(id);};',
  'q("cover").addEventListener("change",function(){var f=this.files&&this.files[0];q("coverName").textContent=f?("已选择："+f.name):"未上传";});',
  'q("submitBtn").addEventListener("click",function(){var f=q("cover").files&&q("cover").files[0];var payload={title:q("title").value,summary:q("summary").value,body:q("body").value,tags:q("tags").value,risk:q("risk").value,coverName:f?f.name:"",coverSize:f?f.size:0};',
  'fetch("/api/publish",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(function(r){return r.json();}).then(function(res){if(!res.ok)return;q("formCard").classList.add("hidden");q("successCard").classList.remove("hidden");q("successText").textContent="标题："+payload.title;q("successCard").setAttribute("data-done","1");});});',
  '})();<\/script></body></html>'
].join('\n');

const DRAFT_ID = 'p1-draft01';
const FLOW_FULL = {
  id: 'flow-p1-full-01', name: 'P1 断点续跑全流程测试', description: '覆盖全部材料字段并包含提交步骤', startUrl: '',
  variables: [
    { key: 'vTitle', label: '主标题', type: 'text', defaultValue: '旧标题', required: false, bind: 'mainTitle' },
    { key: 'vSummary', label: '简要说明', type: 'text', defaultValue: '旧简要', required: false, bind: 'summary' },
    { key: 'vBody', label: '正文', type: 'text', defaultValue: '旧正文', required: false, bind: 'body' },
    { key: 'vTags', label: '标签', type: 'text', defaultValue: '旧标签', required: false, bind: 'tags' },
    { key: 'vRisk', label: '风险提示', type: 'text', defaultValue: '旧风险', required: false, bind: 'risk' },
    { key: 'vCover', label: '底图', type: 'file', defaultValue: '', required: false, bind: 'baseImage' },
  ],
  steps: [
    { id: 's1', action: 'type', label: '填写主标题', target: { text: '主标题', selector: '#title', placeholder: '请输入主标题', index: 0 }, value: '{{vTitle}}', waitFor: '', verify: '', confirm: false },
    { id: 's2', action: 'type', label: '填写简要说明', target: { text: '简要说明', selector: '#summary', placeholder: '请输入简要说明', index: 0 }, value: '{{vSummary}}', waitFor: '', verify: '', confirm: false },
    { id: 's3', action: 'type', label: '填写正文', target: { text: '正文', selector: '#body', placeholder: '请输入正文', index: 0 }, value: '{{vBody}}', waitFor: '', verify: '', confirm: false },
    { id: 's4', action: 'type', label: '填写标签', target: { text: '标签', selector: '#tags', placeholder: '请输入标签', index: 0 }, value: '{{vTags}}', waitFor: '', verify: '', confirm: false },
    { id: 's5', action: 'type', label: '填写风险提示', target: { text: '风险提示', selector: '#risk', placeholder: '请输入风险提示', index: 0 }, value: '{{vRisk}}', waitFor: '', verify: '', confirm: false },
    { id: 's6', action: 'upload', label: '上传底图', target: { text: '底图', selector: '#cover', placeholder: '', index: 0 }, value: '{{vCover}}', waitFor: '', verify: '', confirm: false },
    { id: 's7', action: 'submit', label: '提交发布', target: { text: '提交发布', selector: '#submitBtn', placeholder: '', index: 0 }, value: '', waitFor: '发布成功', verify: '', confirm: true },
  ],
};
const FLOW_PARTIAL = {
  id: 'flow-p1-partial-01', name: 'P1 AI 断点续跑测试', description: '第 3 步不存在，回放前 2 步后交给 AI 兜底', startUrl: '',
  variables: [
    { key: 'vTitle', label: '主标题', type: 'text', defaultValue: '旧标题', required: false, bind: 'mainTitle' },
    { key: 'vSummary', label: '简要说明', type: 'text', defaultValue: '旧简要', required: false, bind: 'summary' },
  ],
  steps: [
    { id: 'p1', action: 'type', label: '填写主标题', target: { text: '主标题', selector: '#title', placeholder: '请输入主标题', index: 0 }, value: '{{vTitle}}', waitFor: '', verify: '', confirm: false },
    { id: 'p2', action: 'type', label: '填写简要说明', target: { text: '简要说明', selector: '#summary', placeholder: '请输入简要说明', index: 0 }, value: '{{vSummary}}', waitFor: '', verify: '', confirm: false },
    { id: 'p3', action: 'click', label: '点击页面不存在的按钮', target: { text: '流程里不存在的按钮XYZ', selector: '', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false },
    { id: 'p4', action: 'submit', label: '提交发布', target: { text: '提交发布', selector: '#submitBtn', placeholder: '', index: 0 }, value: '', waitFor: '发布成功', verify: '', confirm: true },
  ],
};

(async () => {
  const DATA = path.join(ROOT, 'autoop-p1-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  const PORT = await freePort();
  const MOCK_PORT = await freePort();
  const FAKE_AI_PORT = await freePort();
  let autoopDebug = 9440;
  for (let p = 9440; p < 9480; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { autoopDebug = p; break; } }

  const mockState = { attempts: [], publishes: [], formHits: 0 };
  function resetMock() { mockState.attempts.length = 0; mockState.publishes.length = 0; mockState.formHits = 0; }
  const mockSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (rq.method === 'GET' && u === '/publish') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(MOCK_HTML); return; }
    if (rq.method === 'POST' && u === '/api/formpost') { mockState.formHits += 1; rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end('{"ok":true}'); return; }
    if (rq.method === 'GET' && u === '/api/state') { rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(mockState)); return; }
    if (rq.method === 'POST' && u === '/api/publish') {
      const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
        let body = {}; try { body = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) {}
        mockState.attempts.push(Object.assign({ ts: new Date().toISOString() }, body));
        const errors = [];
        if (!String(body.title || '').trim()) errors.push('主标题');
        if (!String(body.summary || '').trim()) errors.push('简要说明');
        if (!String(body.body || '').trim()) errors.push('正文');
        if (!String(body.tags || '').trim()) errors.push('标签');
        if (!String(body.risk || '').trim()) errors.push('风险提示');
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
  const MOCK_ORIGIN = 'http://127.0.0.1:' + MOCK_PORT;

  const fakeAi = { hits: 0 };
  const fakeAiSrv = http.createServer((rq, rs) => {
    fakeAi.hits += 1;
    const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
      rs.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      rs.end(JSON.stringify({ error: { message: 'offline test fake endpoint' } }));
    });
  });
  await new Promise((res, rej) => { fakeAiSrv.once('error', rej); fakeAiSrv.listen(FAKE_AI_PORT, '127.0.0.1', res); });

  fs.mkdirSync(path.join(DATA, 'autoop', 'flows'), { recursive: true });
  fs.mkdirSync(path.join(DATA, 'autoop', 'batches'), { recursive: true });
  fs.mkdirSync(path.join(DATA, 'autoop', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'autoop', 'config.json'), JSON.stringify({ baseUrl: 'http://127.0.0.1:' + FAKE_AI_PORT + '/v1', apiKey: 'test-key', visionModel: 'test-model' }, null, 2));
  fs.writeFileSync(path.join(DATA, 'autoop', 'flows', FLOW_FULL.id + '.json'), JSON.stringify(FLOW_FULL, null, 2));
  fs.writeFileSync(path.join(DATA, 'autoop', 'flows', FLOW_PARTIAL.id + '.json'), JSON.stringify(FLOW_PARTIAL, null, 2));

  fs.mkdirSync(path.join(DATA, 'chiying', 'drafts'), { recursive: true });
  fs.mkdirSync(path.join(DATA, 'chiying', 'baseimages'), { recursive: true });
  const nowIso = new Date().toISOString();
  const basePng = makePng(120, 480, 20, 90, 180);
  fs.writeFileSync(path.join(DATA, 'chiying', 'baseimages', DRAFT_ID + '.png'), basePng);
  const draft = {
    id: DRAFT_ID, product: '科创', productName: '科创', date: '2026-12-17', dateKey: '2026-12-17', dateLabel: '12月17日',
    title: 'P1 测试底稿', filename: 'P1测试底稿.docx', importedAt: nowIso, updatedAt: nowIso,
    sections: [
      { key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '科创 12 月投资观察' }] },
      { key: 'summary', label: '简要说明', heading: '简要说明', blocks: [{ type: 'text', text: '震荡市里如何布局科创？' }] },
      { key: 'floor1', label: '楼层一', heading: '近况分析', blocks: [{ type: 'text', text: '近期科创板块波动加大，长期机会仍在。' }] },
      { key: 'floor2', label: '楼层二', heading: '后市展望', blocks: [{ type: 'text', text: '从估值角度看，配置价值逐步显现。' }] },
      { key: 'tags', label: '页面四角文案', heading: '左侧上方文案', blocks: [{ type: 'text', text: '长期投资、科技成长' }] },
      { key: 'risk', label: '风险提示', heading: '风险提示', blocks: [{ type: 'text', text: '基金有风险，投资须谨慎。' }] },
    ],
    baseImage: { name: '底图', file: DRAFT_ID + '.png', width: 120, height: 480, outW: 1080, size: basePng.length, updatedAt: nowIso, sections: [] },
    warnings: [],
  };
  fs.writeFileSync(path.join(DATA, 'chiying', 'drafts', DRAFT_ID + '.json'), JSON.stringify(draft, null, 2));
  fs.writeFileSync(path.join(DATA, 'chiying', 'index.json'), JSON.stringify({ version: 1, drafts: [{ id: DRAFT_ID, product: '科创', productName: '科创', date: '2026-12-17', dateLabel: '12月17日', title: draft.title, filename: draft.filename, sections: draft.sections.length, images: 0, hasBaseImage: true, baseImageAt: nowIso, importedAt: nowIso, updatedAt: nowIso }] }, null, 2));

  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), AUTOOP_DEBUG_PORT: String(autoopDebug), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  Object.keys(env).forEach((k) => { if (/^ALIYUN_/.test(k)) env[k] = ''; });
  let serverLog = '';
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (c) => { serverLog += c.toString('utf8'); });
  server.stderr.on('data', (c) => { serverLog += c.toString('utf8'); });
  let inspectEdge = null;
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-400));
    if (!ready) throw new Error('server not ready');

    async function openMock() {
      const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: MOCK_URL });
      if (!(nav.status === 200 && nav.json && nav.json.ok)) throw new Error('mock navigate failed: ' + nav.status + ' ' + nav.text.slice(0, 200));
      await sleep(600);
    }
    async function waitFrameReady() {
      let frameOk = false;
      for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(200); }
      return frameOk;
    }
    async function waitRun(runId, statuses, timeoutMs) {
      const t0 = Date.now(); let run = null;
      while (Date.now() - t0 < timeoutMs) {
        try { const rr = await j(PORT, 'GET', '/api/autoop/runs/' + runId); run = rr.json && rr.json.run; } catch (e) {}
        if (run && statuses.indexOf(run.status) >= 0) return run;
        if (run && ['failed', 'stopped', 'done', 'waiting_confirm', 'waiting_user'].indexOf(run.status) >= 0 && statuses.indexOf(run.status) < 0) return run;
        await sleep(200);
      }
      return run;
    }
    async function getRun(runId) { try { const rr = await j(PORT, 'GET', '/api/autoop/runs/' + runId); return rr.json && rr.json.run; } catch (e) { return null; } }
    async function ensureInspect() {
      process.env.AUTOOP_DEBUG_PORT = String(autoopDebug);
      if (!inspectEdge) { inspectEdge = new EdgeBrowser({ debugPort: autoopDebug, profileDir: path.join(DATA, 'inspect-profile') }); await inspectEdge.start(); await sleep(300); }
      return inspectEdge;
    }
    async function inspectEval(expr) {
      const b = await ensureInspect();
      return b.evaluate(expr);
    }
    async function inspectPage() {
      const raw = await inspectEval("JSON.stringify((function(){var q=function(id){return document.getElementById(id);};return {title:q('title').value,summary:q('summary').value,body:q('body').value,tags:q('tags').value,risk:q('risk').value,coverName:q('coverName').textContent,formHidden:q('formCard').classList.contains('hidden'),successVisible:!q('successCard').classList.contains('hidden')};})())");
      return JSON.parse(raw);
    }
    async function inspectGuard() {
      const raw = await inspectEval("JSON.stringify((function(){var s=window.__autoopGuard||null;return s?{mode:s.mode,blocked:(s.blocked||[]).length,kinds:(s.blocked||[]).map(function(b){return b.kind;}),submitSeen:s.submitSeen||0,last:s.last||null}:null;})())");
      return JSON.parse(raw);
    }

    await openMock();
    check(await waitFrameReady(), '内嵌浏览器打开模拟发布页并输出画面帧');

    // ===== 场景 1：硬约束（页面层 + 网络层） =====
    console.log('== 场景 1：页面层与网络层硬约束 ==');
    // 1a. 页面层守卫（直接用 guards 模块在当前页验证）
    await ensureInspect();
    resetMock();
    await guards.installPageGuard(inspectEdge, 'fill', { reset: true });
    await inspectEdge.evaluate("document.getElementById('submitBtn').click(); var f=document.createElement('form'); f.method='POST'; f.action='/api/formpost'; f.innerHTML='<input name=\"x\" value=\"1\">'; document.body.appendChild(f); f.requestSubmit(); f.submit();");
    await sleep(350);
    const gFill = await inspectGuard();
    check(mockState.attempts.length === 0 && mockState.formHits === 0, '填写阶段页面守卫拦截提交类点击与表单提交', { attempts: mockState.attempts.length, formHits: mockState.formHits, guard: gFill });
    check(gFill && gFill.mode === 'fill' && gFill.kinds.indexOf('click-submit') >= 0, '拦截记录包含 click-submit', gFill && gFill.kinds);
    // 1b. 提交阶段只允许一次点击
    await guards.installPageGuard(inspectEdge, 'submit', { reset: true });
    await inspectEdge.evaluate("var b=document.getElementById('submitBtn'); b.click(); b.click(); b.click();");
    await sleep(500);
    const gSubmit = await inspectGuard();
    check(mockState.attempts.length === 1 && mockState.publishes.length === 0, '提交阶段守卫只放行第一次提交点击（重复点击被拦截）', { attempts: mockState.attempts.length, guard: gSubmit });
    check(gSubmit && gSubmit.submitSeen === 1 && gSubmit.kinds.indexOf('duplicate-submit') >= 0, '重复提交被记录为 duplicate-submit', gSubmit && gSubmit.kinds);
    await guards.clearPageGuard(inspectEdge);
    await sleep(200);

    // 1c. 网络层白名单（主框架站外被拦截，白名单站点允许）
    await inspectEdge.setNetworkGuard([MOCK_ORIGIN]);
    check(inspectEdge._guardAllowsUrl(MOCK_URL) === true && inspectEdge._guardAllowsUrl('http://localhost:' + MOCK_PORT + '/publish') === false, '网络白名单：同主机允许、站外主机不允许');
    try { await inspectEdge.send('Page.navigate', { url: 'http://localhost:' + MOCK_PORT + '/publish' }, 5000); } catch (e) {}
    await sleep(700);
    check(String(inspectEdge.lastBlockedNav || '').indexOf('localhost:' + MOCK_PORT) >= 0, '主框架站外跳转被 Fetch 拦截并记录', inspectEdge.lastBlockedNav);
    let allowedOk = false;
    inspectEdge.lastBlockedNav = '';
    try { await inspectEdge.navigate(MOCK_URL + '?allowed=1'); allowedOk = true; } catch (e) { allowedOk = false; }
    await sleep(400);
    const hrefAllowed = await inspectEdge.evaluate('String(location.href || "")');
    check(allowedOk && hrefAllowed.indexOf('allowed=1') >= 0 && !inspectEdge.lastBlockedNav, '同主机白名单页面正常放行', hrefAllowed);
    await inspectEdge.clearNetworkGuard();
    await openMock();

    // 1d. 运行中硬约束启用 + 填写阶段页面点击被拦截
    resetMock();
    fakeAi.hits = 0;
    const start1 = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '023901', shareClass: 'A', flowId: FLOW_FULL.id });
    check(start1.status === 200 && start1.json && start1.json.ok, '启动硬约束验证运行', start1.status);
    if (!start1.json || !start1.json.ok) throw new Error('start run 1 failed');
    const run1Fill = await waitRun(start1.json.runId, ['waiting_confirm'], 40000);
    check(run1Fill && run1Fill.status === 'waiting_confirm', '运行进入等待确认状态', run1Fill && { status: run1Fill.status, error: run1Fill.error });
    const logs1 = logsOf(run1Fill);
    check(logs1.some((m) => m.indexOf('硬约束已启用') >= 0 && m.indexOf('禁止站外跳转') >= 0 && m.indexOf('禁止提交类点击') >= 0), '日志显示已启用页面层与网络层硬约束', logs1.filter((m) => m.indexOf('硬约束') >= 0));
    check(run1Fill && run1Fill.checkpoint && run1Fill.checkpoint.guardMode === 'fill' && Array.isArray(run1Fill.checkpoint.allowedOrigins) && run1Fill.checkpoint.allowedOrigins.indexOf(MOCK_ORIGIN) >= 0, '检查点记录守卫模式与站点白名单', run1Fill && run1Fill.checkpoint && { guardMode: run1Fill.checkpoint.guardMode, allowedOrigins: run1Fill.checkpoint.allowedOrigins });
    const gf0 = await inspectGuard();
    await inspectEval("document.getElementById('submitBtn').click()");
    await sleep(400);
    const gf1 = await inspectGuard();
    check(gf0 && gf0.mode === 'fill' && gf1 && gf1.blocked > gf0.blocked && mockState.attempts.length === 0, '填写阶段运行中直接点击提交按钮被页面守卫拦截', { before: gf0 && gf0.blocked, after: gf1 && gf1.blocked, attempts: mockState.attempts.length });
    // 确认提交：提交阶段只允许一次
    const c1 = await j(PORT, 'POST', '/api/autoop/runs/' + run1Fill.id + '/confirm', { approve: true });
    check(c1.status === 200 && c1.json && c1.json.ok, '确认提交接口成功', c1.status);
    const done1 = await waitRun(run1Fill.id, ['done'], 25000);
    check(done1 && done1.status === 'done' && mockState.publishes.length === 1 && mockState.attempts.length === 1, '运行完成且平台只收到 1 次提交', done1 && { status: done1.status, attempts: mockState.attempts.length, publishes: mockState.publishes.length });
    let gCleared = null;
    for (let i = 0; i < 20; i++) { await sleep(150); gCleared = await inspectGuard(); if (!gCleared || gCleared.mode === 'off') break; }
    check(!gCleared || gCleared.mode === 'off', '运行结束后页面守卫已解除', gCleared && gCleared.mode);
    const doneRunId = done1 ? done1.id : run1Fill.id;

    // ===== 场景 2：回放阶段停止 → 断点续跑 =====
    console.log('== 场景 2：回放阶段停止后从断点续跑（跳过已完成步骤） ==');
    await openMock();
    resetMock();
    fakeAi.hits = 0;
    const start2 = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '023901', shareClass: 'A', flowId: FLOW_FULL.id });
    check(start2.status === 200 && start2.json && start2.json.ok, '启动回放断点续跑运行', start2.status);
    if (!start2.json || !start2.json.ok) throw new Error('start run 2 failed');
    const runId2 = start2.json.runId;
    let stopTriggered = false;
    const tStop = Date.now();
    while (Date.now() - tStop < 15000) {
      const rr = await getRun(runId2);
      const cp = rr && rr.checkpoint;
      if (rr && rr.status === 'running' && cp && cp.kind === 'replay' && (Number(cp.replayDone) || 0) >= 1 && (Number(cp.replayDone) || 0) < 5) {
        await j(PORT, 'POST', '/api/autoop/runs/' + runId2 + '/stop', {});
        stopTriggered = true;
        break;
      }
      if (rr && ['waiting_confirm', 'done', 'failed', 'stopped'].indexOf(rr.status) >= 0) break;
      await sleep(50);
    }
    check(stopTriggered, '在回放前几步完成后触发停止');
    const stopped2 = await waitRun(runId2, ['stopped'], 8000);
    await sleep(1000);
    const run2Stopped = await getRun(runId2);
    const cp2 = run2Stopped && run2Stopped.checkpoint;
    const replayBefore = cp2 ? Number(cp2.replayDone) || 0 : 0;
    check(run2Stopped && run2Stopped.status === 'stopped', '停止后状态为 stopped', run2Stopped && { status: run2Stopped.status });
    check(cp2 && cp2.canResume === true && cp2.kind === 'replay' && cp2.phase === 'fill' && replayBefore >= 1 && replayBefore < 6, '断点记录了回放进度且可续跑', cp2 && { kind: cp2.kind, phase: cp2.phase, replayDone: cp2.replayDone, total: cp2.total, canResume: cp2.canResume });
    check(cp2 && cp2.flowId === FLOW_FULL.id && Array.isArray(cp2.allowedOrigins) && cp2.allowedOrigins.indexOf(MOCK_ORIGIN) >= 0, '断点记录了流程编号与站点白名单', cp2 && { flowId: cp2.flowId, allowedOrigins: cp2.allowedOrigins });
    check(mockState.attempts.length === 0, '停止前未触发提交', mockState.attempts.length);

    const res2 = await j(PORT, 'POST', '/api/autoop/runs/' + runId2 + '/resume', {});
    check(res2.status === 200 && res2.json && res2.json.ok, '断点续跑接口返回成功', res2.json || res2.text.slice(0, 200));
    const replayFrom2 = res2.json ? Number(res2.json.replayFrom) : -1;
    check(replayFrom2 === replayBefore && res2.json && res2.json.phase === 'fill' && res2.json.kind === 'replay', '续跑从断点 replayDone 继续回放', res2.json);

    const run2Fill = await waitRun(runId2, ['waiting_confirm'], 35000);
    check(run2Fill && run2Fill.status === 'waiting_confirm', '续跑后完成剩余回放并进入等待确认', run2Fill && { status: run2Fill.status, error: run2Fill.error });
    const logs2After = logsAfter(run2Fill, '用户从断点继续运行');
    const firstReplayLog = logs2After.find((m) => m.indexOf('回放第 ') === 0) || '';
    check(firstReplayLog.indexOf('回放第 ' + (replayFrom2 + 1) + ' 步') === 0, '续跑后第一条回放日志从断点下一步开始（不重复已完成步骤）', firstReplayLog);
    const cp2After = run2Fill && run2Fill.checkpoint;
    check(cp2After && cp2After.replayDone === 6 && cp2After.phase === 'submit' && cp2After.fillComplete === true && !cp2After.approved && cp2After.canResume === true, '续跑完成后的检查点正确（提交前等待确认）', cp2After && { replayDone: cp2After.replayDone, phase: cp2After.phase, fillComplete: cp2After.fillComplete, approved: cp2After.approved });
    check(logsOf(run2Fill).some((m) => m.indexOf('本次未调用 AI 模型') >= 0) && fakeAi.hits === 0, '续跑回放全程没有调用模型', { hits: fakeAi.hits });
    const pg2 = await inspectPage();
    check(pg2.title === '科创 12 月投资观察' && pg2.summary === '震荡市里如何布局科创？' && pg2.body.indexOf('近期科创板块波动加大') >= 0 && pg2.tags.indexOf('长期投资') >= 0 && pg2.risk.indexOf('基金有风险') >= 0 && (pg2.coverName.indexOf('draft-') >= 0 || pg2.coverName.indexOf('baseImage') >= 0), '续跑后页面字段与底图完整（断点前已填内容保留）', { title: pg2.title, cover: pg2.coverName });
    check(!pg2.successVisible && mockState.attempts.length === 0, '续跑填写阶段没有触发提交', { attempts: mockState.attempts.length });
    const c2 = await j(PORT, 'POST', '/api/autoop/runs/' + runId2 + '/confirm', { approve: true });
    check(c2.status === 200 && c2.json && c2.json.ok, '续跑后确认提交成功', c2.status);
    const done2 = await waitRun(runId2, ['done'], 25000);
    check(done2 && done2.status === 'done' && mockState.publishes.length === 1 && mockState.attempts.length === 1, '续跑后提交成功且平台只收到 1 次提交', { status: done2 && done2.status, attempts: mockState.attempts.length, publishes: mockState.publishes.length });
    const pub2 = mockState.publishes[0] || {};
    check(pub2.title === '科创 12 月投资观察' && pub2.summary === '震荡市里如何布局科创？' && String(pub2.body).indexOf('近期科创板块波动加大') >= 0 && Number(pub2.coverSize) > 0, '续跑提交内容完整正确', { title: pub2.title, cover: pub2.coverName });
    check(fakeAi.hits === 0, '场景 2 全程未调用模型', fakeAi.hits);

    // ===== 场景 3：提交前停止 → 恢复等待确认，不自动提交 =====
    console.log('== 场景 3：提交前停止后恢复确认状态（不自动提交） ==');
    await openMock();
    resetMock();
    fakeAi.hits = 0;
    const start3 = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '023901', shareClass: 'A', flowId: FLOW_FULL.id });
    if (!start3.json || !start3.json.ok) throw new Error('start run 3 failed');
    const runId3 = start3.json.runId;
    const run3Wait = await waitRun(runId3, ['waiting_confirm'], 35000);
    check(run3Wait && run3Wait.status === 'waiting_confirm', '运行到达提交前等待确认', run3Wait && run3Wait.status);
    await j(PORT, 'POST', '/api/autoop/runs/' + runId3 + '/stop', {});
    const stopped3 = await waitRun(runId3, ['stopped'], 8000);
    await sleep(300);
    const run3Stopped = await getRun(runId3);
    const cp3 = run3Stopped && run3Stopped.checkpoint;
    check(stopped3 && stopped3.status === 'stopped' && cp3 && cp3.phase === 'submit' && cp3.fillComplete === true && !cp3.approved && !cp3.submitClicked && cp3.canResume === true, '提交前停止后断点记录为“已填写待确认”', cp3 && { phase: cp3.phase, fillComplete: cp3.fillComplete, approved: cp3.approved, submitClicked: cp3.submitClicked, canResume: cp3.canResume });

    const res3 = await j(PORT, 'POST', '/api/autoop/runs/' + runId3 + '/resume', {});
    check(res3.status === 200 && res3.json && res3.json.ok && res3.json.phase === 'waiting_confirm', '续跑只恢复等待确认状态', res3.json || res3.text.slice(0, 200));
    await sleep(500);
    const run3Resumed = await getRun(runId3);
    check(run3Resumed && run3Resumed.status === 'waiting_confirm' && run3Resumed.pending && run3Resumed.pending.type === 'confirm', '恢复后处于等待确认并带确认提示', run3Resumed && { status: run3Resumed.status, pending: run3Resumed.pending && run3Resumed.pending.type });
    check(logsOf(run3Resumed).some((m) => m.indexOf('已恢复现场') >= 0), '日志显示已恢复现场', logsOf(run3Resumed).slice(-4));
    check(mockState.attempts.length === 0 && mockState.publishes.length === 0, '恢复等待确认不会自动提交', { attempts: mockState.attempts.length, publishes: mockState.publishes.length });
    const c3 = await j(PORT, 'POST', '/api/autoop/runs/' + runId3 + '/confirm', { approve: true });
    check(c3.status === 200 && c3.json && c3.json.ok, '恢复后确认提交接口成功', c3.status);
    const done3 = await waitRun(runId3, ['done'], 25000);
    check(done3 && done3.status === 'done' && mockState.publishes.length === 1 && mockState.attempts.length === 1, '恢复确认后提交成功且只提交一次', { status: done3 && done3.status, attempts: mockState.attempts.length, publishes: mockState.publishes.length });

    // ===== 场景 4：AI 阶段停止 → 断点续跑跳过回放 =====
    console.log('== 场景 4：AI 阶段停止后从断点续跑（跳过回放，改由 AI 继续） ==');
    await openMock();
    resetMock();
    const hits4 = fakeAi.hits;
    const start4 = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '023901', shareClass: 'A', flowId: FLOW_PARTIAL.id, maxSteps: 12, timeoutSec: 60 });
    if (!start4.json || !start4.json.ok) throw new Error('start run 4 failed');
    const runId4 = start4.json.runId;
    let run4State = null;
    const t4 = Date.now();
    while (Date.now() - t4 < 45000) {
      run4State = await getRun(runId4);
      const cp = run4State && run4State.checkpoint;
      if (run4State && cp && cp.kind === 'ai' && cp.phase === 'fill') {
        if (run4State.status === 'running') { await j(PORT, 'POST', '/api/autoop/runs/' + runId4 + '/stop', {}); }
        break;
      }
      if (run4State && ['failed', 'waiting_confirm', 'done', 'stopped'].indexOf(run4State.status) >= 0) break;
      await sleep(150);
    }
    await sleep(900);
    const run4Stopped = await waitRun(runId4, ['failed', 'stopped'], 10000);
    const cp4 = run4Stopped && run4Stopped.checkpoint;
    check(run4Stopped && ['failed', 'stopped'].indexOf(run4Stopped.status) >= 0 && cp4 && cp4.kind === 'ai' && cp4.canResume === true && cp4.phase === 'fill', 'AI 兜底阶段停止/失败后断点记录可续跑', cp4 && { kind: cp4.kind, phase: cp4.phase, canResume: cp4.canResume, status: run4Stopped.status });
    const hitsBefore = fakeAi.hits;
    const res4 = await j(PORT, 'POST', '/api/autoop/runs/' + runId4 + '/resume', {});
    check(res4.status === 200 && res4.json && res4.json.ok && res4.json.kind === 'ai' && res4.json.replayFrom === null && res4.json.phase === 'fill', 'AI 阶段续跑跳过回放、走 AI 继续', res4.json || res4.text.slice(0, 200));
    let hitsAfter = hitsBefore;
    const t4b = Date.now();
    while (Date.now() - t4b < 35000) {
      if (fakeAi.hits > hitsBefore) { hitsAfter = fakeAi.hits; break; }
      const rr = await getRun(runId4);
      if (rr && ['failed', 'stopped'].indexOf(rr.status) >= 0) { hitsAfter = fakeAi.hits; break; }
      await sleep(250);
    }
    const run4After = await getRun(runId4);
    const logs4After = logsAfter(run4After, '用户从断点继续运行');
    check(logs4After.some((m) => m.indexOf('将从当前页面继续由 AI 完成剩余操作') >= 0), '续跑日志说明由 AI 从当前页面继续', logs4After.slice(0, 5));
    check(!logs4After.some((m) => m.indexOf('开始按录制流程直接回放') >= 0), '续跑 AI 阶段不再重复回放录制流程');
    check(hitsAfter > hitsBefore, '续跑后重新启动 AI（假模型端点计数增加）', { before: hitsBefore, after: hitsAfter });
    try { await j(PORT, 'POST', '/api/autoop/runs/' + runId4 + '/stop', {}); } catch (e) {}
    await sleep(400);

    // ===== 场景 5：非法续跑拦截 =====
    console.log('== 场景 5：非法续跑拦截 ==');
    const badDone = await j(PORT, 'POST', '/api/autoop/runs/' + doneRunId + '/resume', {});
    check(badDone.status === 400 && badDone.json && badDone.json.ok === false && String(badDone.json.error || '').indexOf('已完成') >= 0, '已完成记录不能续跑', badDone.json || badDone.status);
    fs.writeFileSync(path.join(DATA, 'autoop', 'runs', 'legacy-run-01.json'), JSON.stringify({ id: 'legacy-run-01', mode: 'flow', source: 'runner', status: 'failed', flowId: 'x', steps: [], logs: [] }, null, 2));
    const badLegacy = await j(PORT, 'POST', '/api/autoop/runs/legacy-run-01/resume', {});
    check(badLegacy.status === 400 && badLegacy.json && String(badLegacy.json.error || '').indexOf('AI 实时操作') >= 0, '非 AI 运行记录不能续跑', badLegacy.json || badLegacy.status);
    fs.writeFileSync(path.join(DATA, 'autoop', 'runs', 'nockpt-run-01.json'), JSON.stringify({ id: 'nockpt-run-01', mode: 'ai', source: 'ai', status: 'failed', checkpoint: null, steps: [], logs: [] }, null, 2));
    const badNoCp = await j(PORT, 'POST', '/api/autoop/runs/nockpt-run-01/resume', {});
    check(badNoCp.status === 400 && badNoCp.json && String(badNoCp.json.error || '').indexOf('断点记录') >= 0, '没有断点记录不能续跑', badNoCp.json || badNoCp.status);
    const bad404 = await j(PORT, 'POST', '/api/autoop/runs/r-not-exist-999/resume', {});
    check(bad404.status === 404, '不存在的运行记录返回 404', bad404.status);

    // ===== 场景 6：前端入口静态检查 =====
    console.log('== 场景 6：前端续跑入口检查 ==');
    const appSrc = fs.readFileSync(path.join(ROOT, 'public', 'autoop', 'app.js'), 'utf8');
    check(appSrc.indexOf('data-ai-act="resume"') >= 0 && appSrc.indexOf('从断点继续') >= 0 && appSrc.indexOf('/resume') >= 0, '前端包含“从断点继续”按钮与续跑接口调用');
    check(appSrc.indexOf('cp.canResume') >= 0 || appSrc.indexOf('checkpoint.canResume') >= 0, '前端仅在存在可续跑断点时展示入口');
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1400));
  } finally {
    try { if (inspectEdge) await inspectEdge.close(); } catch (e) {}
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(700);
    try { if (server.exitCode === null) server.kill(); } catch (e) {}
    try { mockSrv.close(); } catch (e) {}
    try { fakeAiSrv.close(); } catch (e) {}
    await sleep(400);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
