// 验证：事件级录制（点击/输入/原生下拉/上传/跳转）生成流程；密码框不记录；上传视频帧路径不受影响
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const { EdgeBrowser } = require(path.join(ROOT, 'lib', 'autoop', 'cdp.js'));
const recordEvents = require(path.join(ROOT, 'lib', 'autoop', 'record-events.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) {
  if (ok) console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）'));
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
function freePort() { return new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
function req(port, method, route, body, raw, ctype) {
  return new Promise((resolve, reject) => {
    const d = body == null ? null : (raw ? body : Buffer.from(JSON.stringify(body)));
    const headers = d ? { 'Content-Type': ctype || 'application/json', 'Content-Length': d.length } : {};
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch) }));
    });
    r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route)));
    if (d) r.write(d); r.end();
  });
}
async function j(port, method, route, body, raw, ctype) {
  const r = await req(port, method, route, body, raw, ctype);
  let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {}
  return { status: r.status, json: x, text: r.buf.toString('utf8') };
}

const START_HTML = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>事件录制测试 · 第一步</title><style>',
  'html,body{margin:0;padding:0;font-family:sans-serif;background:#fff;color:#111}',
  '.abs{position:absolute;left:40px;width:320px;height:36px;font-size:16px;box-sizing:border-box}',
  '#reportName{top:40px;border:1px solid #999;padding:0 8px}',
  '#pwd{top:100px;border:1px solid #999;padding:0 8px}',
  '#cfgProduct{top:160px;height:36px;font-size:16px}',
  '.chklab{position:absolute;left:40px;top:200px;height:32px;line-height:32px;width:320px;font-size:16px}',
  '.chklab input{width:18px;height:18px;vertical-align:middle;margin-right:6px}',
  '#nextBtn{position:absolute;left:40px;top:260px;width:140px;height:42px;font-size:16px}',
  '#toStep2{position:absolute;left:220px;top:260px;width:160px;height:42px;line-height:42px;text-align:center;background:#eee;display:block;font-size:16px;text-decoration:none;color:#000}',
  '</style></head><body>',
  '<label style="position:absolute;left:370px;top:50px;font-size:13px;color:#555">提报名称</label>',
  '<input id="reportName" class="abs" placeholder="请输入提报名称">',
  '<input id="pwd" class="abs" type="password" placeholder="密码">',
  '<label class="field" style="position:absolute;left:40px;top:130px;font-size:13px;color:#555">配置产品<select id="cfgProduct" style="position:absolute;left:0;top:22px;width:320px"><option value="">请选择</option><option value="博道科创A(023901)">博道科创A(023901)</option><option value="博道科创C(023902)">博道科创C(023902)</option></select></label>',
  '<label class="chklab"><input type="checkbox" id="chkAgree">我已阅读并同意</label>',
  '<button id="nextBtn" type="button">下一步</button>',
  '<a id="toStep2" href="/step2">进入第二步</a>',
  '<script>document.getElementById("nextBtn").addEventListener("click",function(){fetch("/api/next",{method:"POST"});});</script>',
  '</body></html>',
].join('\n');

const STEP2_HTML = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>事件录制测试 · 第二步</title><style>',
  'html,body{margin:0;padding:0;font-family:sans-serif;background:#fff;color:#111}',
  '.abs{position:absolute;left:40px;width:360px;height:36px;font-size:16px;box-sizing:border-box}',
  '#mainTitle{top:40px;border:1px solid #999;padding:0 8px}',
  '.upload{position:absolute;left:40px;top:100px;width:200px;height:36px;line-height:36px;background:#eef3ff;border:1px solid #88a;font-size:16px;text-align:center;display:block;cursor:pointer}',
  '.upload input{display:none}',
  '#uploadInfo{position:absolute;left:250px;top:106px;font-size:13px;color:#1a7f37}',
  '#submitBtn{position:absolute;left:40px;top:180px;width:140px;height:42px;font-size:16px}',
  '#ok{position:absolute;left:40px;top:240px;font-size:16px;color:#1a7f37}',
  '</style></head><body>',
  '<label style="position:absolute;left:270px;top:50px;font-size:13px;color:#555">主标题</label>',
  '<input id="mainTitle" class="abs" placeholder="请输入主标题">',
  '<label class="upload">产品配图<input id="cover" type="file" accept="image/*"></label>',
  '<div id="uploadInfo">未上传</div>',
  '<button id="submitBtn" type="button">提交发布</button>',
  '<div id="ok"></div>',
  '<script>',
  'document.getElementById("cover").addEventListener("change",function(){var f=this.files&&this.files[0];document.getElementById("uploadInfo").textContent=f?("已选择："+f.name):"未上传";});',
  'document.getElementById("submitBtn").addEventListener("click",function(){fetch("/api/published",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:document.getElementById("mainTitle").value,file:(document.getElementById("uploadInfo").textContent||"")})}).then(function(r){return r.json();}).then(function(r){document.getElementById("ok").textContent=r.ok?"发布成功":"提交失败";});});',
  '</script>',
  '</body></html>',
].join('\n');

(async () => {
  console.log('== 0. 事件整理单元测试 ==');
  const t0 = 1790000000000;
  const raw = [
    { kind: 'nav', ts: t0, url: 'http://x/start', title: '开始' },
    { kind: 'scroll', ts: t0 + 200, value: '400' },
    { kind: 'type', ts: t0 + 400, text: '提报名称', field: '提报名称', selector: '#reportName', placeholder: '请输入提报名称', value: '科创' },
    { kind: 'type', ts: t0 + 900, text: '提报名称', field: '提报名称', selector: '#reportName', placeholder: '请输入提报名称', value: '科创A留存12.17' },
    { kind: 'click', ts: t0 + 1200, text: '产品配图', tag: 'label', selector: '.upload' },
    { kind: 'upload', ts: t0 + 1700, text: '产品配图', field: '产品配图', selector: '#cover', value: 'cover.png' },
    { kind: 'click', ts: t0 + 2400, text: '提交发布', selector: '#submitBtn', submitHint: true },
  ];
  const nev = recordEvents.normalizeEvents(raw, t0);
  check(nev.filter((e) => e.kind === 'type').length === 1 && nev.filter((e) => e.kind === 'type')[0].value === '科创A留存12.17', '同一输入框多次输入合并为最终值', nev.filter((e) => e.kind === 'type'));
  check(nev.filter((e) => e.kind === 'upload').length === 1 && nev.filter((e) => e.kind === 'click').every((e) => e.text !== '产品配图'), '上传按钮点击合并进 upload 步骤', nev.map((e) => e.kind + ':' + (e.text || e.value || '')));
  const ai = recordEvents.eventsForAi(nev);
  check(ai.events.every((e) => e.kind !== 'scroll') && ai.scrollCount === 1, 'AI 事件列表去掉滚动并统计数量', { scrollCount: ai.scrollCount, n: ai.events.length });

  const DATA = path.join(ROOT, 'autoop-event-rec-it-' + Date.now());
  fs.mkdirSync(path.join(DATA, 'autoop'), { recursive: true });
  const PORT = await freePort();
  const AI_PORT = await freePort();
  const SITE_PORT = await freePort();
  let autoopDebug = 9390;
  for (let p = 9390; p < 9410; p++) {
    const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); });
    if (!busy) { autoopDebug = p; break; }
  }
  const START_URL = 'http://127.0.0.1:' + SITE_PORT + '/start';
  const STEP2_URL = 'http://127.0.0.1:' + SITE_PORT + '/step2';
  const siteState = { next: 0, published: [] };
  const siteSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (rq.method === 'GET' && u === '/start') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(START_HTML); return; }
    if (rq.method === 'GET' && u === '/step2') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(STEP2_HTML); return; }
    if (rq.method === 'GET' && u === '/api/state') { rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(siteState)); return; }
    if (rq.method === 'POST' && u === '/api/next') { siteState.next += 1; rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end('{"ok":true}'); return; }
    if (rq.method === 'POST' && u === '/api/published') {
      const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
        let body = {}; try { body = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) {}
        siteState.published.push(body);
        rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end('{"ok":true}');
      });
      return;
    }
    rs.writeHead(404); rs.end('not found');
  });
  await new Promise((res, rej) => { siteSrv.once('error', rej); siteSrv.listen(SITE_PORT, '127.0.0.1', res); });

  const MOCK_FLOW = {
    name: '事件录制测试流程',
    description: '填写提报名称与产品、勾选同意、进入第二步填写主标题并上传产品配图后提交发布。',
    startUrl: START_URL,
    variables: [
      { key: 'reportName', label: '提报名称', type: 'text', defaultValue: '科创A留存12.17', required: true },
      { key: 'product', label: '配置产品', type: 'text', defaultValue: '博道科创A(023901)', required: true },
      { key: 'mainTitle', label: '主标题', type: 'text', defaultValue: '科创A留存12.17 主标题', required: true },
      { key: 'coverFile', label: '产品配图', type: 'file', defaultValue: 'cover.png', required: true },
    ],
    steps: [
      { action: 'type', label: '填写提报名称', target: { text: '提报名称', selector: '#reportName', placeholder: '请输入提报名称' }, value: '{{reportName}}' },
      { action: 'select', label: '选择配置产品', target: { text: '配置产品', selector: '#cfgProduct', placeholder: '' }, value: '{{product}}' },
      { action: 'click', label: '勾选我已阅读并同意', target: { text: '我已阅读并同意', selector: '', placeholder: '' }, value: '' },
      { action: 'click', label: '点击下一步', target: { text: '下一步', selector: '#nextBtn', placeholder: '' }, value: '' },
      { action: 'click', label: '进入第二步', target: { text: '进入第二步', selector: '#toStep2', placeholder: '' }, value: '' },
      { action: 'type', label: '填写主标题', target: { text: '主标题', selector: '#mainTitle', placeholder: '请输入主标题' }, value: '{{mainTitle}}' },
      { action: 'upload', label: '上传产品配图', target: { text: '产品配图', selector: '#cover', placeholder: '' }, value: '{{coverFile}}' },
      { action: 'submit', label: '提交发布', target: { text: '提交发布', selector: '#submitBtn', placeholder: '' }, value: '', confirm: true },
    ],
  };
  const aiRequests = [];
  const aiSrv = http.createServer((rq, rs) => {
    const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
      if (rq.method === 'POST' && (rq.url || '').indexOf('/chat/completions') >= 0) {
        let body = null; try { body = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) {}
        aiRequests.push(body);
        const content = JSON.stringify(MOCK_FLOW);
        rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        rs.end(JSON.stringify({ id: 'mock', choices: [{ index: 0, message: { role: 'assistant', content: content }, finish_reason: 'stop' }] }));
        return;
      }
      rs.writeHead(404); rs.end('not found');
    });
  });
  await new Promise((res, rej) => { aiSrv.once('error', rej); aiSrv.listen(AI_PORT, '127.0.0.1', res); });

  fs.writeFileSync(path.join(DATA, 'autoop', 'config.json'), JSON.stringify({
    baseUrl: 'http://127.0.0.1:' + AI_PORT, apiKey: 'sk-mock', visionModel: 'deepseek-flash',
    frameFps: 0.5, maxFrames: 24, keepBrowserOpen: false,
  }, null, 2));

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

    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: START_URL });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开测试页（第一步）', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(250); }
    check(frameOk, '内嵌浏览器画面帧就绪');

    process.env.AUTOOP_DEBUG_PORT = String(autoopDebug);
    inspectEdge = new EdgeBrowser({ profileDir: path.join(DATA, 'inspect-profile'), debugPort: autoopDebug });
    await inspectEdge.start();
    await sleep(500);
    async function pageUrl() { try { return String(await inspectEdge.evaluate('location.href') || ''); } catch (e) { return ''; } }
    async function waitUrl(part, timeoutMs) { const t = Date.now(); while (Date.now() - t < (timeoutMs || 8000)) { const u = await pageUrl(); if (u.indexOf(part) >= 0) { await sleep(350); return true; } await sleep(180); } return false; }

    const started = await j(PORT, 'POST', '/api/autoop/record/start', {});
    check(started.status === 200 && started.json && started.json.ok && started.json.recording && started.json.recording.recording, 'POST /record/start 开始录制', started.json || started.text.slice(0, 200));
    await sleep(450);

    async function clickAt(x, y) { const r = await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'click', x, y }); await sleep(160); return r; }
    async function typeText(t) { const r = await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'text', text: t }); await sleep(160); return r; }

    // 第一步：填写提报名称（含先打一半再补齐，验证合并）、密码框（不应记录）、原生下拉、勾选、下一步、进入第二步
    await clickAt(150, 58);
    await typeText('科创');
    await typeText('A留存12.17');
    await clickAt(150, 118);
    await typeText('SuperSecret123');
    const selOk = await inspectEdge.evaluate('(function(){var el=document.getElementById("cfgProduct"); el.focus(); el.value="博道科创A(023901)"; el.dispatchEvent(new Event("change",{bubbles:true})); return el.value;})()');
    check(selOk === '博道科创A(023901)', '测试页原生下拉选中产品', selOk);
    await sleep(200);
    await clickAt(200, 215);
    await clickAt(80, 281);
    await sleep(350);
    const st1 = await j(SITE_PORT, 'GET', '/api/state');
    check(st1.json && st1.json.next === 1, '测试页“下一步”被点击 1 次', st1.json);
    await clickAt(280, 281);
    const onStep2 = await waitUrl('/step2', 10000);
    check(onStep2, '点击链接跳转到第二步（跨页面导航）', await pageUrl());
    await sleep(700);
    // 第二步：填写主标题、点击上传配图并注入文件、提交发布
    await clickAt(160, 58);
    await typeText('科创A留存12.17 主标题');
    await sleep(850);
    await clickAt(120, 118);
    await sleep(500);
    const upRes = await j(PORT, 'POST', '/api/autoop/uploads?name=cover.png', Buffer.from('fake-png-bytes-for-test'), true, 'application/octet-stream');
    check(upRes.status === 200 && upRes.json && upRes.json.upload && upRes.json.upload.path, '上传测试文件到隔离目录', upRes.json || upRes.text.slice(0, 200));
    if (!upRes.json || !upRes.json.upload) throw new Error('upload failed');
    const fileRes = await j(PORT, 'POST', '/api/autoop/embed/file', { file: upRes.json.upload.path });
    check(fileRes.status === 200 && fileRes.json && fileRes.json.ok, '把测试文件注入内嵌浏览器文件框', fileRes.json || fileRes.text.slice(0, 200));
    await sleep(650);
    await clickAt(90, 200);
    await sleep(500);
    const st2 = await j(SITE_PORT, 'GET', '/api/state');
    check(st2.json && st2.json.published && st2.json.published.length === 1 && st2.json.published[0].title === '科创A留存12.17 主标题', '测试页收到 1 次提交（主标题正确）', st2.json);

    const recStatus = await j(PORT, 'GET', '/api/autoop/record/status');
    check(recStatus.json && recStatus.json.recording && recStatus.json.recording.recording && Number(recStatus.json.recording.events) >= 7, '录制状态显示已捕获事件数', recStatus.json && recStatus.json.recording);
    const stopped = await j(PORT, 'POST', '/api/autoop/record/stop', {});
    const rec = stopped.json && stopped.json.recording || {};
    check(stopped.status === 200 && stopped.json && stopped.json.ok && stopped.json.jobId, 'POST /record/stop 结束录制并创建解析任务', stopped.json ? { jobId: stopped.json.jobId, recording: rec } : stopped.text.slice(0, 300));
    check(Number(rec.actions) >= 7 && Number(rec.events) >= 7 && rec.mode === 'events', '录制结果包含真实操作事件（>=7 条）', rec);
    if (!stopped.json || !stopped.json.jobId) throw new Error('stop failed');

    let job = null;
    const tStart = Date.now();
    while (Date.now() - tStart < 20000) {
      const jr = await j(PORT, 'GET', '/api/autoop/jobs/' + stopped.json.jobId);
      job = jr.json && jr.json.job;
      if (job && job.status !== 'running') break;
      await sleep(300);
    }
    check(job && job.status === 'done', '解析任务完成', job ? { status: job.status, message: job.message, error: job.error } : null);
    if (!job || job.status !== 'done') throw new Error('job failed: ' + (job && job.error));
    check(job.analysis && job.analysis.mode === 'events' && job.analysis.model === 'deepseek-flash', '走事件路径并使用自动操作设置的模型', job.analysis);
    check(job.video && job.video.mode === 'events' && Number(job.video.eventCount) >= 7, '任务记录事件数量与模式', job.video && { mode: job.video.mode, eventCount: job.video.eventCount, frameCount: job.video.frameCount });
    check(String(job.message || '').indexOf('真实操作事件') >= 0, '任务完成文案说明按真实事件生成', job.message);

    // AI 请求内容检查
    check(aiRequests.length === 1, '模拟模型被调用 1 次', aiRequests.length);
    const aiReq = aiRequests[0] || {};
    const msg = aiReq.messages && aiReq.messages[0] || {};
    check(aiReq.model === 'deepseek-flash', '模型来自自动操作配置（deepseek-flash）', aiReq.model);
    check(typeof msg.content === 'string' && JSON.stringify(aiReq).indexOf('image_url') < 0, '事件路径只发送文字事件（不带图片）', typeof msg.content);
    const prompt = String(msg.content || '');
    check(prompt.indexOf('SuperSecret123') < 0, '密码框内容未进入模型输入', '');
    const lines = prompt.split('\n');
    const idxLine = lines.indexOf('事件列表（JSON）：');
    let evList = [];
    try { evList = JSON.parse(lines[idxLine + 1] || '[]'); } catch (e) { evList = []; }
    check(evList.length >= 8, '模型收到按时间排列的事件 JSON', evList.length);
    const seq = evList.filter((e) => e.kind !== 'nav').map((e) => e.kind + ':' + (e.text || e.field || e.value || ''));
    console.log('  事件序列：' + JSON.stringify(seq));
    const expectSeq = ['type:提报名称', 'select:配置产品', 'click:我已阅读并同意', 'click:下一步', 'click:进入第二步', 'type:主标题', 'upload:产品配图', 'click:提交发布'];
    check(JSON.stringify(seq) === JSON.stringify(expectSeq), '事件顺序与真实操作完全一致（含跨页面之后的事件）', seq);
    const navs = evList.filter((e) => e.kind === 'nav').map((e) => e.url);
    check(navs.indexOf(START_URL) >= 0 && navs.indexOf(STEP2_URL) >= 0, '导航事件包含开始页与第二步 URL', navs);
    const typeEv = evList.filter((e) => e.kind === 'type');
    check(typeEv.length === 2 && typeEv[0].selector === '#reportName' && typeEv[0].value === '科创A留存12.17' && typeEv[0].text === '提报名称' && typeEv[1].selector === '#mainTitle' && typeEv[1].value === '科创A留存12.17 主标题' && typeEv[1].text === '主标题', '输入事件带标签/选择器/合并后的最终值', typeEv);
    check(typeEv[0].t >= 0.5 && typeEv[1].t > typeEv[0].t + 5, '事件时间戳按录制开始时间正确递增（未二次归一化）', typeEv.map((e) => e.t));
    const upEv = evList.filter((e) => e.kind === 'upload')[0] || {};
    check(String(upEv.value || '').endsWith('cover.png') && upEv.selector === '#cover' && upEv.text === '产品配图', '上传事件带文件名与文件框目标', upEv);
    check(prompt.indexOf('录制开始页面：' + START_URL) >= 0, '提示词包含录制开始页面（用于 startUrl）', '');
    check(prompt.indexOf('已忽略普通滚动') >= 0 || evList.every((e) => e.kind !== 'scroll'), 'notice: 滚动已被过滤', '');

    // 落盘检查
    const flowFile = path.join(DATA, 'autoop', 'flows', job.flowId + '.json');
    const flow = fs.existsSync(flowFile) ? JSON.parse(fs.readFileSync(flowFile, 'utf8')) : null;
    check(flow && flow.name === MOCK_FLOW.name && Array.isArray(flow.steps) && flow.steps.length === MOCK_FLOW.steps.length, '流程草稿按模型整理结果保存', flow && { name: flow.name, steps: (flow.steps || []).length });
    check(flow && flow.startUrl === START_URL && flow.steps[0].target.selector === '#reportName' && flow.steps[1].action === 'select' && flow.steps[1].value === '{{product}}' && flow.steps[flow.steps.length - 1].action === 'submit', '流程步骤/变量/起始页符合事件路径', flow && { startUrl: flow.startUrl, first: flow.steps[0], last: flow.steps[flow.steps.length - 1] });
    const evFile = path.join(DATA, 'autoop', 'videos', job.video.id, 'events.json');
    const evSaved = fs.existsSync(evFile) ? JSON.parse(fs.readFileSync(evFile, 'utf8')) : null;
    check(evSaved && Array.isArray(evSaved.events) && evSaved.events.some((e) => e.kind === 'select') && evSaved.events.some((e) => e.kind === 'upload'), '原始事件序列保存到 videos/<vid>/events.json', evSaved && evSaved.summary);
    check(evSaved && JSON.stringify(evSaved).indexOf('SuperSecret123') < 0, 'events.json 不含密码内容', '');
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
    if (serverLog) console.log('server log tail:', serverLog.slice(-1500));
  } finally {
    try { if (inspectEdge) await inspectEdge.close(); } catch (e) {}
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(700);
    try { if (server.exitCode === null) server.kill(); } catch (e) {}
    try { siteSrv.close(); } catch (e) {}
    try { aiSrv.close(); } catch (e) {}
    await sleep(500);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
