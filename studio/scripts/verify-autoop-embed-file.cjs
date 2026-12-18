// 验证：内嵌浏览器网页点击上传按钮 → 平台页面弹出选文件提示 → 选本地文件 → 上传并注入网页 file input → 网页收到 change 并有预览。
const fs = require('fs');
const os = require('os');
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
function makePng(r, g, b) { const w = 96, h = 96, raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } } const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
function req(port, method, route, body, raw, ctype) { return new Promise((resolve, reject) => { const d = body == null ? null : (raw ? body : Buffer.from(JSON.stringify(body))); const headers = d ? { 'Content-Type': ctype || 'application/json', 'Content-Length': d.length } : {}; const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch) })); }); r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route))); if (d) r.write(d); r.end(); }); }
async function j(port, method, route, body, raw, ctype) { const r = await req(port, method, route, body, raw, ctype); let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {} return { status: r.status, json: x, text: r.buf.toString('utf8') }; }

(async () => {
  const DATA = path.join(ROOT, 'autoop-embed-file-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  const PORT = await freePort();
  let autoopDebug = 9366;
  for (let p = 9366; p < 9376; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { autoopDebug = p; break; } }
  const platformDebug = autoopDebug + 20;
  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), AUTOOP_DEBUG_PORT: String(autoopDebug), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  Object.keys(env).forEach((k) => { if (/^ALIYUN_/.test(k)) env[k] = ''; });
  let serverLog = '';
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (c) => { serverLog += c; });
  server.stderr.on('data', (c) => { serverLog += c; });
  let inspectEdge = null, platformEdge = null;
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-400));
    if (!ready) throw new Error('server not ready');

    const demoUrl = 'http://127.0.0.1:' + PORT + '/autoop/demo-shop.html';
    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: demoUrl });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开模拟上传页', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(250); }
    check(frameOk, '内嵌浏览器画面帧就绪');

    // 连接自动操作浏览器调试端口，用来查看内嵌页面 DOM 状态
    process.env.VFLAB_DEBUG_PORT = String(autoopDebug);
    inspectEdge = new EdgeBrowser({ profileDir: path.join(DATA, 'inspect-profile') });
    await inspectEdge.start();
    await sleep(600);
    const info1 = JSON.parse(await inspectEdge.evaluate("JSON.stringify((function(){var el=document.querySelector('#mainImage');var lb=document.querySelector('label[for=mainImage]');var r=lb?lb.getBoundingClientRect():{left:0,top:0,width:0,height:0};window.__fc={changes:0};if(el)el.addEventListener('change',function(){window.__fc.changes++;window.__fc.name=el.files&&el.files[0]?el.files[0].name:'';});return {hasInput:!!el,lb:!!lb,x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})())"));
    check(info1.hasInput && info1.lb, '模拟上传页存在 file input 与上传按钮', info1);

    // --- A. 纯接口闭环：点击上传按钮 → 状态出现 chooser → 上传文件 → 注入 ---
    await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'click', x: info1.x, y: info1.y });
    let st = null;
    for (let i = 0; i < 40; i++) { await sleep(200); const s = await j(PORT, 'GET', '/api/autoop/embed/status'); st = s.json || {}; if (st.chooser && st.chooser.pending) break; }
    check(st && st.chooser && st.chooser.pending === true && st.chooser.mode === 'selectSingle', '点击网页上传按钮后平台捕获到文件选择请求', st && st.chooser);
    const png = makePng(200, 90, 70);
    const up = await j(PORT, 'POST', '/api/autoop/uploads?name=' + encodeURIComponent('测试配图.png'), png, true, 'application/octet-stream');
    check(up.status === 200 && up.json && up.json.ok && up.json.upload && up.json.upload.path, '图片上传到平台上传目录', up.status + ' ' + (up.json && up.json.upload && up.json.upload.name));
    const setf = await j(PORT, 'POST', '/api/autoop/embed/file', { file: up.json.upload.path });
    check(setf.status === 200 && setf.json && setf.json.ok && setf.json.inputFileName.indexOf('测试配图.png') >= 0, '文件注入内嵌浏览器 file input', setf.json || setf.text.slice(0, 200));
    await sleep(900);
    const after1 = JSON.parse(await inspectEdge.evaluate("JSON.stringify({files:Array.prototype.map.call((document.querySelector('#mainImage')||{files:[]}).files,function(f){return f.name;}),changes:window.__fc&&window.__fc.changes,name:window.__fc&&window.__fc.name,previewName:(document.querySelector('#previewName')||{}).textContent||'',previewSrc:((document.querySelector('#previewImg')||{}).src||'').slice(0,30)})"));
    check(after1.files.length === 1 && after1.files[0].indexOf('测试配图.png') >= 0 && after1.changes >= 1 && after1.previewName.indexOf('测试配图.png') >= 0 && after1.previewSrc.indexOf('data:image/png') === 0, '网页收到 change 并显示图片预览', after1);
    const st2 = await j(PORT, 'GET', '/api/autoop/embed/status');
    check(st2.json && st2.json.chooser && st2.json.chooser.pending === false, '注入后 chooser 状态复位', st2.json && st2.json.chooser);

    // --- B. 平台页面 UI 全链路：SSE 提示条 + 选文件 + 自动上传注入 ---
    const nav2 = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: demoUrl + '?ui=1' });
    check(nav2.status === 200, '重置内嵌页面准备 UI 测试');
    await sleep(1000);
    process.env.VFLAB_DEBUG_PORT = String(platformDebug);
    platformEdge = new EdgeBrowser({ profileDir: path.join(DATA, 'platform-edge') });
    await platformEdge.start();
    await platformEdge.navigate('http://127.0.0.1:' + PORT + '/autoop/index.html?embed=1&draftId=300-10-23');
    let pageReady = false;
    for (let i = 0; i < 120; i++) {
      await sleep(300);
      try {
        const r = await platformEdge.evaluate("JSON.stringify({rs:document.readyState,health:(document.querySelector('#healthPills')||{}).innerText||'',chooser:!!document.getElementById('embedChooser'),nw:(document.getElementById('embedScreen')||{}).naturalWidth||0,fileInput:!!document.getElementById('embedFileInput')})");
        const o = JSON.parse(r);
        if (o.rs === 'complete' && o.health.indexOf('就绪') >= 0 && o.chooser && o.nw > 500) { pageReady = true; break; }
      } catch (e) {}
    }
    check(pageReady, '自动操作页面加载完成（含选文件提示条与隐藏 file input）');
    const chooserHidden0 = await platformEdge.evaluate("document.getElementById('embedChooser').classList.contains('hidden')");
    check(chooserHidden0 === true, '未请求上传时提示条隐藏');
    // install fresh change marker in inner page after reload + get rect
    const info2 = JSON.parse(await inspectEdge.evaluate("JSON.stringify((function(){var el=document.querySelector('#mainImage');var lb=document.querySelector('label[for=mainImage]');var r=lb?lb.getBoundingClientRect():{left:0,top:0,width:0,height:0};window.__fc2={changes:0};if(el)el.addEventListener('change',function(){window.__fc2.changes++;window.__fc2.name=el.files&&el.files[0]?el.files[0].name:'';});return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),has:!!el};})())"));
    await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'click', x: info2.x, y: info2.y });
    let chooserShown = false;
    for (let i = 0; i < 40; i++) {
      await sleep(200);
      const hidden = await platformEdge.evaluate("document.getElementById('embedChooser').classList.contains('hidden')");
      if (hidden === false) { chooserShown = true; break; }
    }
    check(chooserShown, '点击网页上传按钮后平台页面弹出选文件提示条');
    if (chooserShown) {
      const chooserText = await platformEdge.evaluate("document.getElementById('embedChooserText').textContent");
      check(/请求选择/.test(chooserText), '提示条文案正确', chooserText);
      // 把本地 PNG 注入平台页面的隐藏 input，浏览器会自动触发 change → 前端上传 → /embed/file 注入内嵌页面
      const localPngPath = path.join(DATA, '本地测试图.png');
      fs.writeFileSync(localPngPath, makePng(60, 150, 220));
      const obj = await platformEdge.send('Runtime.evaluate', { expression: "document.getElementById('embedFileInput')", returnByValue: false }, 6000);
      const objectId = obj && obj.result && obj.result.objectId;
      check(!!objectId, '找到平台页面隐藏的 file input');
      if (objectId) {
        await platformEdge.send('DOM.setFileInputFiles', { files: [localPngPath], objectId }, 8000);
        try { await platformEdge.send('Runtime.releaseObject', { objectId }, 3000); } catch (e) {}
      }
      let done = false, lastDiag = null;
      for (let i = 0; i < 80; i++) {
        await sleep(250);
        try {
          const hidden = await platformEdge.evaluate("document.getElementById('embedChooser').classList.contains('hidden')");
          const inner = JSON.parse(await inspectEdge.evaluate("JSON.stringify({files:Array.prototype.map.call((document.querySelector('#mainImage')||{files:[]}).files,function(f){return f.name;}),changes:window.__fc2&&window.__fc2.changes,name:window.__fc2&&window.__fc2.name,previewName:(document.querySelector('#previewName')||{}).textContent||'',previewSrc:((document.querySelector('#previewImg')||{}).src||'').slice(0,30)})"));
          lastDiag = { hidden, inner };
          if (hidden === true && inner.files.length === 1 && inner.files[0].indexOf('本地测试图.png') >= 0 && inner.changes >= 1 && inner.previewSrc.indexOf('data:image/png') === 0) { done = true; break; }
        } catch (e) {}
      }
      check(done, '平台页面选图后自动上传并注入网页（提示条收起 + 网页预览）', lastDiag);
      const st3 = await j(PORT, 'GET', '/api/autoop/embed/status');
      check(st3.json && st3.json.chooser && st3.json.chooser.pending === false, 'UI 流程结束后 chooser 状态为 false', st3.json && st3.json.chooser);
    }
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e));
  } finally {
    try { if (platformEdge) await platformEdge.close(); } catch (e) {}
    try { if (inspectEdge) await inspectEdge.close(); } catch (e) {}
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(700);
    try { if (server.exitCode === null) server.kill(); } catch (e) {}
    await sleep(500);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
