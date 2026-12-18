// 验证：自动操作页面（UI）默认 AI 实时操作模式完整流程（隔离数据目录/端口）
// 打开隔离自动操作页（带 draftId）→ 自动选中底稿/产品/份额 → 点「开始 AI 自动发布」→ 进度框实时步骤/日志
// → 弹出提交前确认（未提交）→ 点确认 → 发布成功、批次完成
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
function freeDebugPort(start) { return new Promise(async (resolve) => { for (let p = start; p < start + 40; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { resolve(p); return; } } resolve(start); }); }
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const t = Buffer.from(type, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0); return Buffer.concat([len, t, data, crc]); }
function makePng(w, h, r, g, b) { const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } } const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
function req(port, method, route, body, raw, ctype) { return new Promise((resolve, reject) => { const d = body == null ? null : (raw ? body : Buffer.from(JSON.stringify(body))); const headers = d ? { 'Content-Type': ctype || 'application/json', 'Content-Length': d.length } : {}; const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch) })); }); r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route))); if (d) r.write(d); r.end(); }); }
async function j(port, method, route, body) { const r = await req(port, method, route, body); let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {} return { status: r.status, json: x, text: r.buf.toString('utf8') }; }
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
  const DATA = path.join(ROOT, 'autoop-bu-ui-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  const PORT = await freePort();
  const MOCK_PORT = await freePort();
  const autoopDebug = await freeDebugPort(9370);
  const platformDebug = await freeDebugPort(autoopDebug + 1);
  const mockState = { attempts: [], publishes: [] };
  const mockSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (rq.method === 'GET' && u === '/publish') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(MOCK_HTML); return; }
    if (rq.method === 'GET' && u === '/api/state') { rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(mockState)); return; }
    if (rq.method === 'POST' && u === '/api/publish') {
      const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
        let body = {}; try { body = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) {}
        mockState.attempts.push({ ts: new Date().toISOString(), shareClass: body.shareClass });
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

  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), AUTOOP_DEBUG_PORT: String(autoopDebug), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  Object.keys(env).forEach((k) => { if (/^ALIYUN_/.test(k)) env[k] = ''; });
  let serverLog = '';
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (c) => { serverLog += c.toString('utf8'); });
  server.stderr.on('data', (c) => { serverLog += c.toString('utf8'); });
  let platformEdge = null;
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-400));
    if (!ready) throw new Error('server not ready');

    // 隔离底稿 + 索引 + 底图
    const DRAFT_ID = 'ai-ui-draft01';
    const draftDir = path.join(DATA, 'chiying', 'drafts');
    const baseDir = path.join(DATA, 'chiying', 'baseimages');
    fs.mkdirSync(draftDir, { recursive: true }); fs.mkdirSync(baseDir, { recursive: true });
    const nowIso = new Date().toISOString();
    const basePng = makePng(180, 720, 20, 90, 180);
    fs.writeFileSync(path.join(baseDir, DRAFT_ID + '.png'), basePng);
    const draft = {
      id: DRAFT_ID, product: '博道久航混合', productName: '博道久航混合', date: '2026-12-16', dateKey: '2026-12-16', dateLabel: '12月16日',
      title: 'AI实时操作UI测试底稿', filename: 'AI实时操作UI测试底稿.docx', importedAt: nowIso, updatedAt: nowIso,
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
    fs.writeFileSync(path.join(DATA, 'chiying', 'index.json'), JSON.stringify({ version: 1, drafts: [{
      id: DRAFT_ID, product: draft.product, productName: draft.productName, date: draft.date, dateLabel: draft.dateLabel,
      title: draft.title, filename: draft.filename, sections: draft.sections.length, images: 0, hasBaseImage: true, baseImageAt: nowIso, importedAt: nowIso, updatedAt: nowIso,
    }] }, null, 2));

    // 打开发布页（内嵌浏览器）
    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: MOCK_URL });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开发布页', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(250); }
    check(frameOk, '内嵌浏览器画面帧就绪');

    // 平台页面
    process.env.VFLAB_DEBUG_PORT = String(platformDebug);
    platformEdge = new EdgeBrowser({ profileDir: path.join(DATA, 'platform-edge') });
    await platformEdge.start();
    await sleep(500);
    await platformEdge.navigate('http://127.0.0.1:' + PORT + '/autoop/index.html?embed=1&draftId=' + DRAFT_ID);
    let uiReady = false;
    for (let i = 0; i < 120; i++) {
      try {
        const st = await platformEdge.evaluate("JSON.stringify({ready:document.readyState,btn:!!document.getElementById('btnDraftPublish'),checked:!!(document.getElementById('publishModeAi')&&document.getElementById('publishModeAi').checked),draft:document.getElementById('draftId')&&document.getElementById('draftId').value})");
        const o = JSON.parse(st);
        if (o.ready === 'complete' && o.btn) { uiReady = true; break; }
      } catch (e) {}
      await sleep(300);
    }
    check(uiReady, '自动操作页面加载完成');
    if (!uiReady) throw new Error('autoop ui not ready');

    // 等待底稿/产品加载；必要时手动选择产品与份额（A类）
    let selected = false;
    for (let i = 0; i < 100; i++) {
      try {
        const info = JSON.parse(await platformEdge.evaluate("JSON.stringify({draftId:document.getElementById('draftSelect')?document.getElementById('draftSelect').value:'',prodOpts:(document.getElementById('publishProductSelect')||{options:[]}).options.length,prodVal:document.getElementById('publishProductSelect')?document.getElementById('publishProductSelect').value:'',shareVal:document.getElementById('publishShareSelect')?document.getElementById('publishShareSelect').value:'',disabled:document.getElementById('btnDraftPublish').disabled,materials:(document.getElementById('aiMaterialsPreview')||{}).textContent||'',hint:(document.getElementById('publishModeHint')||{}).textContent||'',pills:(document.getElementById('healthPills')||{}).textContent||''})"));
        if (info.draftId === DRAFT_ID && info.prodOpts > 1) {
          await platformEdge.evaluate("(function(){var p=document.getElementById('publishProductSelect'); if(p.value!=='008318'){p.value='008318'; p.dispatchEvent(new Event('change',{bubbles:true}));} var s=document.getElementById('publishShareSelect'); if(s.value!=='A'){s.value='A'; s.dispatchEvent(new Event('change',{bubbles:true}));} return true;})()");
          await sleep(700);
          const chk = JSON.parse(await platformEdge.evaluate("JSON.stringify({disabled:document.getElementById('btnDraftPublish').disabled,prodVal:document.getElementById('publishProductSelect').value,shareVal:document.getElementById('publishShareSelect').value,checked:!!(document.getElementById('publishModeAi')&&document.getElementById('publishModeAi').checked),pills:(document.getElementById('healthPills')||{}).textContent||''})"));
          if (!chk.disabled && chk.checked && chk.prodVal === '008318' && chk.shareVal === 'A') { selected = true; break; }
        }
      } catch (e) {}
      await sleep(300);
    }
    check(selected, 'UI 已选中隔离底稿、产品 008318、A 类份额，AI 模式按钮可用');
    const uiInfo = JSON.parse(await platformEdge.evaluate("JSON.stringify({checked:!!(document.getElementById('publishModeAi')&&document.getElementById('publishModeAi').checked),materials:(document.getElementById('aiMaterialsPreview')||{}).textContent||'',note:(document.getElementById('publishFromNote')||{}).textContent||'',pills:(document.getElementById('healthPills')||{}).textContent||'',btn:document.getElementById('btnDraftPublish').textContent})"));
    check(uiInfo.checked === true, '默认发布方式为 AI 实时操作');
    check(uiInfo.materials.indexOf('博道久航混合 12 月投资观察') >= 0 && uiInfo.materials.indexOf('将作为 baseImage 上传材料') >= 0, 'AI 材料摘要显示主标题与底图', uiInfo.materials.replace(/\s+/g, ' ').slice(0, 140));
    check(uiInfo.pills.indexOf('AI 实时操作就绪') >= 0, '健康栏显示 AI 实时操作就绪', uiInfo.pills.replace(/\s+/g, ' ').slice(0, 120));
    check(uiInfo.btn.indexOf('开始 AI 自动发布') >= 0, '按钮文案为「开始 AI 自动发布」', uiInfo.btn);

    // 点击开始
    await platformEdge.evaluate("document.getElementById('btnDraftPublish').click(); true");
    let confirmShown = false;
    let uiWait = null;
    for (let i = 0; i < 220; i++) {
      try {
        const s = JSON.parse(await platformEdge.evaluate("JSON.stringify({boxHidden:document.getElementById('aiRunBox').classList.contains('hidden'),badge:(document.getElementById('aiRunBadgeText')||{}).textContent||'',steps:document.querySelectorAll('#aiRunSteps .ai-step').length,logLines:document.querySelectorAll('#aiRunLogs .log-line').length,modalOk:!!document.getElementById('btnPendingOk'),pendingBox:!document.getElementById('aiPendingBox').classList.contains('hidden'),note:(document.getElementById('publishRunNote')||{}).textContent||'',buttons:document.querySelectorAll('#aiPendingActions [data-ai-act]').length,state:(document.getElementById('draftPublishState')||{}).textContent||''})"));
        uiWait = s;
        if (s.modalOk || (s.pendingBox && s.buttons > 0 && /等待|确认/.test(s.note + s.badge))) { confirmShown = true; break; }
        const mockNow = await j(MOCK_PORT, 'GET', '/api/state');
        if (mockNow.json && mockNow.json.attempts && mockNow.json.attempts.length > 0) break;
      } catch (e) {}
      await sleep(700);
    }
    check(confirmShown, 'UI 显示提交前确认（进度框/弹窗）', uiWait);
    const mockPre = await j(MOCK_PORT, 'GET', '/api/state');
    check(mockPre.json.publishes.length === 0 && mockPre.json.attempts.length === 0, '确认前没有提交（UI 确认拦截生效）', { attempts: mockPre.json.attempts.length, publishes: mockPre.json.publishes.length });
    check(uiWait && !uiWait.boxHidden && uiWait.steps >= 1 && uiWait.logLines >= 1, 'AI 进度框显示实时步骤与日志', uiWait && { steps: uiWait.steps, logLines: uiWait.logLines, badge: uiWait.badge });
    try { fs.mkdirSync(path.join(ROOT, '.tmp'), { recursive: true }); await platformEdge.screenshot(path.join(ROOT, '.tmp', 'bu-ui-waiting-confirm.png')); } catch (e) {}

    // 点确认弹窗（优先网页确认弹窗，否则进度框确认按钮）
    const clickRes = await platformEdge.evaluate("(function(){var ok=document.getElementById('btnPendingOk'); if(ok){ok.click(); return 'modal';} var b=document.querySelector('#aiPendingActions [data-ai-act=\"approve\"]'); if(b){b.click(); return 'box';} return 'none';})()");
    check(clickRes === 'modal' || clickRes === 'box', '点击「确认继续」提交按钮', clickRes);

    let doneShown = false; let uiDone = null;
    for (let i = 0; i < 180; i++) {
      try {
        const s = JSON.parse(await platformEdge.evaluate("JSON.stringify({badge:(document.getElementById('aiRunBadgeText')||{}).textContent||'',note:(document.getElementById('publishRunNote')||{}).textContent||'',modalOk:!!document.getElementById('btnPendingOk'),steps:document.querySelectorAll('#aiRunSteps .ai-step').length,logLines:document.querySelectorAll('#aiRunLogs .log-line').length})"));
        uiDone = s;
        if (s.badge === '运行完成' || s.note.indexOf('AI 实时操作完成') >= 0) { doneShown = true; break; }
      } catch (e) {}
      await sleep(800);
    }
    check(doneShown, 'UI 显示 AI 实时操作完成', uiDone);
    check(uiDone && uiDone.modalOk === false, '完成后确认弹窗已关闭');
    const mockPost = await j(MOCK_PORT, 'GET', '/api/state');
    check(mockPost.json.publishes.length === 1 && mockPost.json.publishes[0].shareClass === 'A' && mockPost.json.publishes[0].product === '博道久航混合' && String(mockPost.json.publishes[0].title).indexOf('博道久航混合') >= 0 && Number(mockPost.json.publishes[0].coverSize) > 0, 'UI 流程完成后平台收到 A 类发布且材料/底图正确', mockPost.json.publishes.map((p) => ({ shareClass: p.shareClass, product: p.product, title: p.title, cover: p.coverName })));
    try { await platformEdge.screenshot(path.join(ROOT, '.tmp', 'bu-ui-done.png')); } catch (e) {}
    const runs = await j(PORT, 'GET', '/api/autoop/runs');
    const aiRuns = (runs.json.runs || []).filter((r) => r.mode === 'ai');
    const batches = await j(PORT, 'GET', '/api/autoop/batches');
    const aiBatch = (batches.json.batches || []).find((b) => b.mode === 'ai');
    check(aiRuns.length === 1 && aiRuns[0].status === 'done' && aiRuns[0].shareClass === 'A', '后端落盘一条完成的 A 类 AI 运行记录', aiRuns.map((r) => ({ id: r.id, status: r.status, shareClass: r.shareClass })));
    check(!!aiBatch && aiBatch.status === 'done', '后端落盘完成的 AI 批次', aiBatch && { status: aiBatch.status });
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
  } finally {
    try { if (platformEdge) await platformEdge.close(); } catch (e) {}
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
