// 离线验证：录制流程「确定性回放优先 + AI 兜底」（不调用任何付费模型）
// 场景 A：流程覆盖全部材料字段 + 提交步骤 → 填写与提交都由系统直接回放，模型请求数为 0，耗时在秒级
// 场景 B：流程中间某一步页面不存在 → 系统回放前几步后停止，日志显示改由 AI 兜底（本地假模型端点收到请求）
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const { EdgeBrowser } = require(path.join(ROOT, 'lib', 'autoop', 'cdp.js'));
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

const MOCK_HTML = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>混合回放模拟发布页</title>',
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

const DRAFT_ID = 'hybrid-draft01';
const FLOW_FULL = {
  id: 'flow-hybrid-full-01', name: '混合回放全流程测试', description: '覆盖全部材料字段并包含提交步骤', startUrl: '',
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
  id: 'flow-hybrid-partial-01', name: '混合回放部分失败测试', description: '第 3 步在当前页面不存在，用于验证 AI 兜底', startUrl: '',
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
  const DATA = path.join(ROOT, 'autoop-hybrid-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  const PORT = await freePort();
  const MOCK_PORT = await freePort();
  const FAKE_AI_PORT = await freePort();
  let autoopDebug = 9410;
  for (let p = 9410; p < 9440; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { autoopDebug = p; break; } }

  const mockState = { attempts: [], publishes: [] };
  const mockSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (rq.method === 'GET' && u === '/publish') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(MOCK_HTML); return; }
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

  // 本地假模型端点：只计数，返回 500，确保付费模型永不被调用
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
    title: '混合回放测试底稿', filename: '混合回放测试底稿.docx', importedAt: nowIso, updatedAt: nowIso,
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

    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: MOCK_URL });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开模拟发布页', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(200); }
    check(frameOk, '内嵌浏览器画面帧就绪');

    async function waitRun(port, runId, statuses, timeoutMs) {
      const t0 = Date.now(); let run = null;
      while (Date.now() - t0 < timeoutMs) {
        try { const rr = await j(port, 'GET', '/api/autoop/runs/' + runId); run = rr.json && rr.json.run; } catch (e) {}
        if (run && statuses.indexOf(run.status) >= 0) return run;
        if (run && ['failed', 'stopped', 'done', 'waiting_confirm', 'waiting_user'].indexOf(run.status) >= 0 && statuses.indexOf(run.status) < 0) return run;
        await sleep(300);
      }
      return run;
    }
    async function inspectPage() {
      process.env.AUTOOP_DEBUG_PORT = String(autoopDebug);
      if (!inspectEdge) { inspectEdge = new EdgeBrowser({ debugPort: autoopDebug, profileDir: path.join(DATA, 'inspect-profile') }); await inspectEdge.start(); await sleep(300); }
      const raw = await inspectEdge.evaluate("JSON.stringify((function(){var q=function(id){return document.getElementById(id);};return {title:q('title').value,summary:q('summary').value,body:q('body').value,tags:q('tags').value,risk:q('risk').value,coverName:q('coverName').textContent,formHidden:q('formCard').classList.contains('hidden'),successVisible:!q('successCard').classList.contains('hidden')};})())");
      return JSON.parse(raw);
    }

    // ===== 场景 A：全流程确定性回放 =====
    console.log('== 场景 A：录制流程覆盖全部字段 + 提交，应完全由系统回放（不调用模型） ==');
    const tA = Date.now();
    const start = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '023901', shareClass: 'A', flowId: FLOW_FULL.id });
    check(start.status === 200 && start.json && start.json.ok && start.json.runId, '启动 A 类运行（全流程回放流程）', start.json ? { runId: start.json.runId, flow: start.json.flow } : start.text.slice(0, 300));
    if (!start.json || !start.json.ok) throw new Error('start run A failed');
    const runA = await waitRun(PORT, start.json.runId, ['waiting_confirm'], 40000);
    const fillMs = Date.now() - tA;
    check(runA && runA.status === 'waiting_confirm', 'A 快速进入等待确认（waiting_confirm）', runA ? { status: runA.status, error: runA.error, fillMs } : null);
    if (!runA || runA.status !== 'waiting_confirm') {
      console.log('runA diagnostics:', JSON.stringify(runA ? { status: runA.status, error: runA.error, logs: (runA.logs || []).slice(-12) } : null).slice(0, 2000));
      throw new Error('run A did not reach waiting_confirm');
    }
    check(fillMs < 25000, '填写阶段耗时在秒级（<25s，无模型调用）', fillMs + 'ms');
    check(fakeAi.hits === 0, '填写阶段没有调用任何模型接口（fakeAi.hits=0）', fakeAi.hits);
    const logsA = (runA.logs || []).map((l) => String(l.msg || ''));
    check(logsA.some((m) => m.indexOf('本次未调用 AI 模型') >= 0), '日志明确标注未调用 AI 模型', logsA.slice(-4));
    check(!logsA.some((m) => m.indexOf('本次 AI 操作模型') >= 0), '日志中没有启动 AI 模型记录');
    check((runA.steps || []).length === 6 && runA.steps.every((s) => s.status === 'ok'), '6 个填写步骤全部由系统回放完成并记录', (runA.steps || []).map((s) => ({ label: s.label, status: s.status })));
    check((runA.steps || []).every((s) => !!s.screenshot), '每个回放步骤都保存了截图（进度可见）', (runA.steps || []).filter((s) => s.screenshot).length);
    const pgA = await inspectPage();
    check(pgA.title === '科创 12 月投资观察' && pgA.summary === '震荡市里如何布局科创？', '主标题/简要说明已按本次材料回放填写', { title: pgA.title, summary: pgA.summary });
    check(pgA.body.indexOf('近期科创板块波动加大') >= 0 && pgA.tags.indexOf('长期投资') >= 0 && pgA.risk.indexOf('基金有风险') >= 0, '正文/标签/风险提示已按本次材料回放填写', { body: String(pgA.body).slice(0, 40), tags: pgA.tags, risk: pgA.risk });
    check(pgA.coverName.indexOf('draft-') >= 0 || pgA.coverName.indexOf('baseImage') >= 0, '底图已通过回放上传（文件选择生效）', pgA.coverName);
    check(!pgA.successVisible && mockState.attempts.length === 0 && mockState.publishes.length === 0, '确认前没有触发提交', { attempts: mockState.attempts.length, publishes: mockState.publishes.length });
    check(runA.pending && runA.pending.type === 'confirm', '等待确认状态正确', runA.pending && runA.pending.type);

    const tS = Date.now();
    const c = await j(PORT, 'POST', '/api/autoop/runs/' + runA.id + '/confirm', { approve: true });
    check(c.status === 200 && c.json && c.json.ok, '确认提交接口返回成功', c.status);
    const doneA = await waitRun(PORT, runA.id, ['done'], 25000);
    const submitMs = Date.now() - tS;
    check(doneA && doneA.status === 'done', '提交阶段由系统回放提交成功（done）', doneA ? { status: doneA.status, error: doneA.error, summary: doneA.summary, submitMs } : null);
    if (doneA && doneA.status === 'done') {
      check(submitMs < 15000, '提交阶段耗时在秒级（<15s，无模型调用）', submitMs + 'ms');
      check(String(doneA.summary || '').indexOf('系统按录制流程点击') >= 0, '提交摘要说明为系统回放提交', doneA.summary);
      check(Array.isArray(doneA.steps) && doneA.steps.length === 7 && doneA.steps[6].status === 'ok' && doneA.steps[6].action === 'submit', '提交步骤记录在步骤列表中', (doneA.steps || []).map((s) => ({ label: s.label, status: s.status })));
    }
    check(mockState.publishes.length === 1 && mockState.attempts.length === 1, '模拟平台只收到 1 次提交请求', { attempts: mockState.attempts.length, publishes: mockState.publishes.length });
    const pub = mockState.publishes[0] || {};
    check(pub.title === '科创 12 月投资观察' && pub.summary === '震荡市里如何布局科创？' && String(pub.body).indexOf('近期科创板块波动加大') >= 0 && String(pub.tags).indexOf('长期投资') >= 0 && String(pub.risk).indexOf('基金有风险') >= 0 && Number(pub.coverSize) > 0, '提交内容为本次材料且底图有效', { title: pub.title, cover: pub.coverName });
    check(fakeAi.hits === 0, '整个场景 A 没有调用任何模型接口', fakeAi.hits);

    // ===== 场景 B：回放中途失败 → AI 兜底 =====
    console.log('== 场景 B：流程第 3 步页面不存在 → 回放前 2 步后改由 AI 兜底 ==');
    await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: MOCK_URL });
    await sleep(800);
    const startB = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { draftId: DRAFT_ID, productId: '023901', shareClass: 'A', flowId: FLOW_PARTIAL.id, maxSteps: 12, timeoutSec: 60 });
    check(startB.status === 200 && startB.json && startB.json.ok, '启动场景 B 运行', startB.status);
    if (startB.json && startB.json.ok) {
      const runIdB = startB.json.runId;
      let seenFallback = false;
      let runB = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 45000) {
        try { const rr = await j(PORT, 'GET', '/api/autoop/runs/' + runIdB); runB = rr.json && rr.json.run; } catch (e) {}
        const logs = ((runB && runB.logs) || []).map((l) => String(l.msg || ''));
        if (logs.some((m) => m.indexOf('改由 AI') >= 0)) { seenFallback = true; if (fakeAi.hits > 0) break; }
        if (runB && ['failed', 'done', 'stopped', 'waiting_confirm'].indexOf(runB.status) >= 0) break;
        await sleep(300);
      }
      const logsB = ((runB && runB.logs) || []).map((l) => String(l.msg || ''));
      check(seenFallback, '日志显示回放失败后改由 AI 继续', logsB.filter((m) => m.indexOf('回放') >= 0).slice(-4));
      check((runB && runB.steps || []).filter((s) => s.status === 'ok').length === 2, '失败前已完成 2 步回放', ((runB && runB.steps) || []).map((s) => ({ label: s.label, status: s.status })));
      const tAi = Date.now();
      while (Date.now() - tAi < 40000 && fakeAi.hits === 0 && runB && runB.status === 'running') {
        await sleep(400);
        try { const rr = await j(PORT, 'GET', '/api/autoop/runs/' + runIdB); runB = rr.json && rr.json.run; } catch (e) {}
      }
      check(fakeAi.hits > 0 || (runB && runB.status === 'failed'), 'AI 兜底确实被启动（本地假模型端点收到请求或运行因模型不可用失败）', { hits: fakeAi.hits, status: runB && runB.status, error: runB && runB.error });
      try { await j(PORT, 'POST', '/api/autoop/runs/' + runIdB + '/stop', {}); } catch (e) {}
      await sleep(400);
    }
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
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
