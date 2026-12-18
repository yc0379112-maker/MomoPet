// 验证：内嵌浏览器按住拖动（滑块验证/拼图）能用，普通点击不受影响
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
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
async function j(port, method, route, body) {
  const r = await req(port, method, route, body);
  let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {}
  return { status: r.status, json: x, text: r.buf.toString('utf8') };
}
const PAGE = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>滑块验证测试</title><style>',
  'html,body{margin:0;padding:0;background:#eef2f7;font-family:sans-serif}',
  '#msg{position:absolute;left:60px;top:120px;font-size:24px;color:#111}',
  '#track{position:absolute;left:60px;top:200px;width:520px;height:48px;background:#d8e2ee;border-radius:24px}',
  '#handle{position:absolute;left:0;top:0;width:48px;height:48px;border-radius:50%;background:#1677ff;cursor:grab;user-select:none}',
  '#btn{position:absolute;left:60px;top:300px;width:120px;height:40px;font-size:16px}',
  '</style></head><body>',
  '<div id="msg">请按住蓝色滑块向右拖动</div>',
  '<div id="track"><div id="handle"></div></div>',
  '<button id="btn" type="button">普通点击</button>',
  '<script>',
  'var h=document.getElementById("handle"), msg=document.getElementById("msg"), down=false, sx=0, moves=0, maxDx=0;',
  'h.addEventListener("mousedown", function(e){ if(e.button!==0) return; down=true; sx=e.clientX; moves=0; maxDx=0; e.preventDefault(); });',
  'window.addEventListener("mousemove", function(e){ if(!down) return; var dx=e.clientX-sx; moves++; if(dx>maxDx) maxDx=dx; var x=Math.max(0,Math.min(472,dx)); h.style.transform="translateX("+x+"px)"; fetch("/api/progress",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({dx:dx})}); });',
  'window.addEventListener("mouseup", function(e){ if(!down) return; down=false; var dx=e.clientX-sx; var ok=(dx>=240 && dx<=310); msg.textContent=ok?"验证成功":"验证失败"; fetch("/api/result",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ok:ok,dx:dx,moves:moves,maxDx:maxDx})}); });',
  'document.getElementById("btn").addEventListener("click", function(){ fetch("/api/click",{method:"POST"}); });',
  '</script></body></html>',
].join('\n');
(async () => {
  const DATA = path.join(ROOT, 'autoop-embed-drag-it-' + Date.now());
  fs.mkdirSync(path.join(DATA, 'autoop'), { recursive: true });
  const PORT = await freePort();
  const SITE_PORT = await freePort();
  let autoopDebug = 9420;
  for (let p = 9420; p < 9440; p++) {
    const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); });
    if (!busy) { autoopDebug = p; break; }
  }
  const siteState = { result: null, clicks: 0, bound: [], live: -1, progressCount: 0 };
  const siteSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (rq.method === 'GET' && u === '/slider') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(PAGE); return; }
    if (rq.method === 'GET' && u === '/api/state') { rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(siteState)); return; }
    if (rq.method === 'POST' && u === '/api/progress') {
      const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
        try { const b = JSON.parse(Buffer.concat(ch).toString('utf8')); siteState.live = b.dx; siteState.progressCount = (siteState.progressCount || 0) + 1; } catch (e) {}
        rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end('{"ok":true}');
      });
      return;
    }
    if (rq.method === 'POST' && (u === '/api/result' || u === '/api/click')) {
      const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => {
        if (u === '/api/click') siteState.clicks += 1;
        else { try { siteState.result = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) { siteState.result = { bad: true }; } }
        rs.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); rs.end('{"ok":true}');
      });
      return;
    }
    rs.writeHead(404); rs.end('not found');
  });
  await new Promise((res, rej) => { siteSrv.once('error', rej); siteSrv.listen(SITE_PORT, '127.0.0.1', res); });
  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), AUTOOP_DEBUG_PORT: String(autoopDebug), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  let serverLog = '';
  const SERVER_EXE = process.env.VERIFY_AUTOOP_SERVER_EXE || '';
  let server = null;
  let closer = null;
  try {
    server = spawn(SERVER_EXE || process.execPath, SERVER_EXE ? [] : [path.join(ROOT, 'server.js')], { cwd: SERVER_EXE ? path.dirname(SERVER_EXE) : ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', (c) => { serverLog += c.toString('utf8'); });
    server.stderr.on('data', (c) => { serverLog += c.toString('utf8'); });
    let ready = false;
    for (let i = 0; i < 200; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-300));
    if (!ready) throw new Error('server not ready');
    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: 'http://127.0.0.1:' + SITE_PORT + '/slider' });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开滑块验证测试页', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(250); }
    check(frameOk, '内嵌浏览器画面帧就绪');
    await sleep(500);

    console.log('== 拖动滑块 ==');
    // 滑块中心 (60+24, 200+24) = (84,224)；向右拖 264px 到 (348,224)
    const t0 = Date.now();
    const dragResp = await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'drag', x1: 84, y1: 224, x2: 348, y2: 224, ms: 650 });
    const dragMs = Date.now() - t0;
    check(dragResp.status === 200 && dragResp.json && dragResp.json.ok, 'POST /embed/input kind=drag 执行成功', { status: dragResp.status, tookMs: dragMs });
    check(dragMs >= 500, '拖动不是瞬间跳变（按住有真实移动时长）', dragMs);
    let st = null;
    for (let i = 0; i < 30; i++) { const r = await j(SITE_PORT, 'GET', '/api/state'); st = r.json; if (st && st.result) break; await sleep(150); }
    check(st && st.result && st.result.ok === true, '页面收到 mousedown→mousemove→mouseup 并判定拖动成功', st && st.result);
    check(st && st.result && st.result.moves >= 8 && st.result.dx >= 250 && st.result.dx <= 280, '拖动过程包含多步移动且终点正确', st && st.result);

    console.log('== 普通点击不受影响 ==');
    const clickResp = await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'click', x: 120, y: 320 });
    check(clickResp.status === 200 && clickResp.json && clickResp.json.ok, 'POST /embed/input kind=click 正常', clickResp.status);
    await sleep(600);
    const st2 = (await j(SITE_PORT, 'GET', '/api/state')).json || {};
    check(st2.clicks === 1, '普通按钮收到 1 次点击', st2.clicks);

    console.log('== 实时流式拖动（按住即发，页面实时跟随，不再等松手重放） ==');
    siteState.result = null; siteState.live = -1; siteState.progressCount = 0; siteState.clicks = 0;
    // 上一步拖动把滑块移到了右侧，先刷新页面复位滑块位置，再从头拖
    await j(PORT, 'POST', '/api/autoop/embed/action', { action: 'reload' });
    await sleep(900);
    const DX0 = 84, DY0 = 224;
    const downResp = await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'mousedown', x: DX0, y: DY0 });
    check(downResp.status === 200 && downResp.json && downResp.json.ok, 'POST /embed/input kind=mousedown 成功', downResp.status);
    for (let i = 1; i <= 6; i++) {
      await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'mousemove', x: DX0 + i * 25, y: DY0 });
      await sleep(30);
    }
    await sleep(180);
    const mid = (await j(SITE_PORT, 'GET', '/api/state')).json || {};
    check(mid.result == null, '还没松开鼠标时，页面尚未收到 mouseup', mid.result);
    check(Number(mid.live) >= 120 && Number(mid.live) <= 160, '拖动过程中页面已实时跟随移动（松手前就收到 mousemove）', { live: mid.live, progressCount: mid.progressCount });
    await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'mousemove', x: DX0 + 200, y: DY0 });
    await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'mousemove', x: DX0 + 240, y: DY0 });
    const tUp = Date.now();
    const upResp = await j(PORT, 'POST', '/api/autoop/embed/input', { kind: 'mouseup', x: DX0 + 264, y: DY0 });
    check(upResp.status === 200 && upResp.json && upResp.json.ok, 'POST /embed/input kind=mouseup 成功', upResp.status);
    let fin = null;
    for (let i = 0; i < 40; i++) { const r = await j(SITE_PORT, 'GET', '/api/state'); fin = r.json || {}; if (fin.result) break; await sleep(25); }
    const upToResultMs = Date.now() - tUp;
    check(fin && fin.result && fin.result.ok === true && fin.result.dx >= 250 && fin.result.dx <= 280, '流式拖动松手后页面判定验证成功', fin && fin.result);
    check(upToResultMs < 600, '松手到页面完成校验的延迟低于 600ms（实时拖动，不再重放整段轨迹）', upToResultMs);
    check(Number(fin.clicks) === 0, '流式拖动不会误触发普通点击', fin.clicks);

    console.log('== 前端拖动绑定检查 ==');
    const app = fs.readFileSync(path.join(ROOT, 'public', 'autoop', 'app.js'), 'utf8');
    check(app.includes("kind: 'mousedown'") && app.includes("kind: 'mousemove'") && app.includes("kind: 'mouseup'"), '前端拖动时实时发送 mousedown / mousemove / mouseup', '');
    check(app.includes("addEventListener('mousedown'") && app.includes("addEventListener('mouseup'") && app.includes('queueDragEvent'), '前端按住监听、实时队列与松开监听就绪', '');
    check(!app.includes("img.addEventListener('click'"), '旧的仅点击监听已替换，避免拖动时重复点击', '');
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
  } finally {
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(600);
    try { if (server && server.exitCode === null) server.kill(); } catch (e) {}
    await sleep(300);
    try {
      closer = new EdgeBrowser({ profileDir: path.join(DATA, 'inspect-profile'), debugPort: autoopDebug });
      await closer.start();
      await closer.close();
    } catch (e) { /* ignore */ }
    try { siteSrv.close(); } catch (e) {}
    await sleep(300);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
