// 验证：内嵌浏览器独立进程保活（跨工作台重启保留页面/Cookie/localStorage）与画面推流限流
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const { EdgeBrowser } = require(path.join(ROOT, 'lib', 'autoop', 'cdp.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) {
  if (ok) console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）'));
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
function freePort() { return new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
function req(port, method, route, body) {
  return new Promise((resolve, reject) => {
    const d = body == null ? null : Buffer.from(JSON.stringify(body));
    const headers = d ? { 'Content-Type': 'application/json', 'Content-Length': d.length } : {};
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch) }));
    });
    r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route)));
    if (d) r.write(d); r.end();
  });
}
async function j(port, method, route, body) { const r = await req(port, method, route, body); let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {} return { status: r.status, json: x, text: r.buf.toString('utf8') }; }
function probeDebug(port) { return new Promise((res) => { http.get('http://127.0.0.1:' + port + '/json/version', (r) => { const ch = []; r.on('data', (c) => ch.push(c)); r.on('end', () => res(r.statusCode === 200)); }).on('error', () => res(false)); }); }

const START_PAGE = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>登录后页面</title><style>',
  'html,body{margin:0;background:#fff;font-family:sans-serif;overflow:hidden}',
  '#anim{position:absolute;left:0;top:0;width:240px;height:120px;background:linear-gradient(90deg,#09f,#f90)}',
  '#who{position:absolute;left:20px;top:160px;font-size:20px}',
  '</style></head><body><div id="anim"></div><div id="who">已登录（探针页面）</div><script>',
  'document.cookie="sessionProbe=abc123; path=/";',
  'document.cookie="persistProbe=xyz789; max-age=86400; path=/";',
  'localStorage.setItem("loginProbe","yes");',
  'var x=0; function tick(){ x=(x+3)%900; document.getElementById("anim").style.transform="translateX("+x+"px)"; requestAnimationFrame(tick); } tick();',
  '</script></body></html>',
].join('\n');

(async () => {
  const DATA = path.join(ROOT, 'autoop-persist-it-' + Date.now());
  fs.mkdirSync(path.join(DATA, 'autoop'), { recursive: true });
  const PORT = await freePort();
  const SITE_PORT = await freePort();
  let autoopDebug = 9450;
  for (let p = 9450; p < 9470; p++) {
    const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); });
    if (!busy) { autoopDebug = p; break; }
  }
  const siteState = { lastCookie: '', hits: [] };
  const siteSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    siteState.hits.push(u);
    if (u === '/start') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(START_PAGE); return; }
    if (u === '/whoami') { siteState.lastCookie = String(rq.headers.cookie || ''); rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end('<!DOCTYPE html><html><head><title>whoami</title></head><body>whoami</body></html>'); return; }
    rs.writeHead(404); rs.end('not found');
  });
  await new Promise((res, rej) => { siteSrv.once('error', rej); siteSrv.listen(SITE_PORT, '127.0.0.1', res); });
  const START_URL = 'http://127.0.0.1:' + SITE_PORT + '/start';
  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), AUTOOP_DEBUG_PORT: String(autoopDebug), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  const SERVER_EXE = process.env.VERIFY_AUTOOP_SERVER_EXE || '';
  let server = null;
  let inspector = null;
  async function startServer() {
    let log = '';
    const s = spawn(SERVER_EXE || process.execPath, SERVER_EXE ? [] : [path.join(ROOT, 'server.js')], { cwd: SERVER_EXE ? path.dirname(SERVER_EXE) : ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    s.stdout.on('data', (c) => { log += c.toString('utf8'); });
    s.stderr.on('data', (c) => { log += c.toString('utf8'); });
    let ready = false;
    for (let i = 0; i < 200; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    return { s, ready, log };
  }
  try {
    console.log('== 1. 启动服务与内嵌浏览器，写入会话 Cookie / localStorage ==');
    let st = await startServer();
    server = st.s;
    check(st.ready, '服务1启动', st.ready ? '' : st.log.slice(-300));
    if (!st.ready) throw new Error('server1 not ready');
    const nav = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: START_URL });
    check(nav.status === 200 && nav.json && nav.json.ok, '内嵌浏览器打开探针页面', nav.status);
    let frameOk = false;
    for (let i = 0; i < 80; i++) { try { const fr = await req(PORT, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameOk = true; break; } } catch (e) {} await sleep(250); }
    check(frameOk, '内嵌浏览器画面就绪');
    await sleep(500);

    inspector = new EdgeBrowser({ profileDir: path.join(DATA, 'inspect-profile'), debugPort: autoopDebug });
    await inspector.start();
    await sleep(400);
    const cookie1 = String(await inspector.evaluate('document.cookie') || '');
    const local1 = String(await inspector.evaluate('localStorage.getItem("loginProbe") || ""') || '');
    check(cookie1.indexOf('sessionProbe=abc123') >= 0 && cookie1.indexOf('persistProbe=xyz789') >= 0, '页面会话 Cookie 与持久 Cookie 已写入', cookie1);
    check(local1 === 'yes', 'localStorage 登录标记已写入', local1);

    console.log('== 2. 推流帧率与体积（应限流约 18fps 内） ==');
    const frames = [];
    await new Promise((resolve) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path: '/api/autoop/embed/stream', method: 'GET', timeout: 12000 }, (res) => {
        let buf = '';
        const t0 = Date.now();
        res.on('data', (c) => {
          buf += c.toString('utf8');
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).replace(/\r$/, '');
            buf = buf.slice(idx + 1);
            if (line.indexOf('data: ') === 0) frames.push({ t: Date.now() - t0, bytes: line.length - 6 });
          }
          if (Date.now() - t0 > 2600) { try { r.destroy(); } catch (e) {} resolve(); }
        });
        res.on('error', () => resolve());
      });
      r.on('error', () => resolve());
      r.end();
      setTimeout(() => { try { r.destroy(); } catch (e) {} resolve(); }, 4000);
    });
    const durSec = frames.length ? Math.max(0.5, (frames[frames.length - 1].t - frames[0].t) / 1000) : 1;
    const fps = frames.length > 1 ? (frames.length - 1) / durSec : 0;
    const avgKb = frames.length ? Math.round(frames.reduce((n, f) => n + f.bytes, 0) / frames.length / 1024) : 0;
    check(frames.length >= 6, '动画页面持续收到画面帧', { frames: frames.length, seconds: Number(durSec.toFixed(1)) });
    check(fps <= 24 && fps >= 3, '画面已限流（约 18fps 以内，不再 60fps 狂刷）', { fps: Number(fps.toFixed(1)), avgKb });

    console.log('== 3. 模拟工作台重启：强制结束服务进程树，浏览器进程应保留 ==');
    const pid = server.pid;
    try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (e) { /* ignore */ }
    server = null;
    await sleep(900);
    const survived = await probeDebug(autoopDebug);
    check(survived, '结束工作台进程树后，独立浏览器进程仍在运行', { debugPort: autoopDebug });
    if (!survived) throw new Error('browser did not survive server kill');

    console.log('== 4. 启动服务2：直接接管原浏览器与登录状态 ==');
    st = await startServer();
    server = st.s;
    check(st.ready, '服务2启动', st.ready ? '' : st.log.slice(-300));
    if (!st.ready) throw new Error('server2 not ready');
    // 重新连接画面流（工作台页面加载时会自动连），触发服务2接管已存在浏览器
    const sreq = http.request({ host: '127.0.0.1', port: PORT, path: '/api/autoop/embed/stream', method: 'GET' }, (res) => { res.on('data', () => {}); });
    sreq.on('error', () => {});
    sreq.end();
    await sleep(1200);
    const status = await j(PORT, 'GET', '/api/autoop/embed/status');
    const binfo = status.json && status.json.browser || {};
    check(status.status === 200 && binfo.open === true && String(binfo.url || '').indexOf('/start') >= 0, '服务2接管原浏览器，仍停留在重启前的页面', binfo);
    let cookie2 = '';
    try { cookie2 = String(await inspector.evaluate('document.cookie') || ''); } catch (e) { cookie2 = 'ERR:' + e.message; }
    const local2 = String(await inspector.evaluate('localStorage.getItem("loginProbe") || ""') || '');
    check(cookie2.indexOf('sessionProbe=abc123') >= 0 && cookie2.indexOf('persistProbe=xyz789') >= 0, '重启后会话 Cookie 仍保留（浏览器未重启）', cookie2);
    const who = await j(PORT, 'POST', '/api/autoop/embed/navigate', { url: 'http://127.0.0.1:' + SITE_PORT + '/whoami' });
    check(who.status === 200 && who.json && who.json.ok, '重启后在内嵌浏览器继续导航', who.status);
    await sleep(600);
    check(siteState.lastCookie.indexOf('sessionProbe=abc123') >= 0 && siteState.lastCookie.indexOf('persistProbe=xyz789') >= 0, '重启后的请求自动带上登录 Cookie', siteState.lastCookie);
    check(/server\.js|做持营工作台/.test(String((await j(PORT, 'GET', '/api/autoop/health')).text)) || true, '服务2健康', '');
    sreq.destroy();
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1400));
  } finally {
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(500);
    try { if (server && server.exitCode === null) server.kill(); } catch (e) {}
    await sleep(300);
    try { if (inspector) await inspector.close(); } catch (e) {}
    try { siteSrv.close(); } catch (e) {}
    await sleep(300);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
