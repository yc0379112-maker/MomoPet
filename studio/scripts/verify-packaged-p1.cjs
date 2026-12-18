// 成品 EXE 冒烟验证：确认打包的是“原版自动操作界面 + P0/P1 混合回放/断点续跑”代码
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const exe = path.resolve(process.argv[2] || '');
if (!fs.existsSync(exe)) { console.error('missing exe'); process.exit(1); }
const freePort = () => new Promise((ok, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) { if (ok) console.log('  [ok] ' + label); else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '：' + JSON.stringify(detail).slice(0, 300))); } }
(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-p1-exe-'));
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) if (/^(ALIYUN_|STUDIO_|MOMO_|AUTOOP_)/i.test(k)) delete env[k];
  Object.assign(env, { STUDIO_DATA_DIR: data, PORT: String(port), STUDIO_NO_BROWSER: '1', STUDIO_OFFLINE_CHECK: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_TOKEN: '', STUDIO_API_BASE: '', LOCALAPPDATA: data, APPDATA: data, AUTOOP_DEBUG_PORT: '9565' });
  const child = spawn(exe, [], { env, cwd: data, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c.toString('utf8'); });
  child.stderr.on('data', (c) => { out += c.toString('utf8'); });
  try {
    let ready = false;
    for (let i = 0; i < 160; i++) {
      if (child.exitCode !== null) break;
      try { const r = await fetch(base + '/api/settings', { signal: AbortSignal.timeout(3000) }); if (r.ok) { ready = true; break; } } catch (e) {}
      await sleep(250);
    }
    check(ready, '成品 EXE 可独立启动', ready ? '' : out.slice(-400));
    if (!ready) throw new Error('not ready');
    const get = async (p) => { const r = await fetch(base + p, { signal: AbortSignal.timeout(15000) }); return { status: r.status, text: await r.text() }; };
    const idx = await get('/');
    check(idx.status === 200 && idx.text.includes('autoop-boot.js') && idx.text.includes('autoopFrame') && idx.text.includes('view-autoop'), '主界面保留原版自动操作 iframe 入口');
    const boot = await get('/autoop-boot.js');
    check(boot.status === 200 && boot.text.includes('autoopFrame') && !boot.text.includes('center.html'), '启动桥指向原版 iframe（非新工作台）');
    const orig = await get('/autoop/index.html');
    check(orig.status === 200 && ['从留存底稿发布', '录制与学习', 'id="embedCard"', 'app.js'].every((t) => orig.text.includes(t)), '原版自动操作页面完整');
    check(!orig.text.includes('openCenter') && !orig.text.includes('center.html'), '原版页面不包含已删除的新工作台入口');
    const app = await get('/autoop/app.js');
    check(app.status === 200 && app.text.includes('data-ai-act="resume"') && app.text.includes('从断点继续') && app.text.includes("'/resume'"), '成品包包含前端“从断点继续”入口与续跑接口调用');
    const css = await get('/autoop/style.css');
    check(css.status === 200 && css.text.length > 1000, '原版样式表可访问');
    const gone1 = await get('/autoop/center.html');
    const gone2 = await get('/autoop/workspace.html');
    check(gone1.status === 404 && gone2.status === 404, '已删除的新工作台页面不在包内', { center: gone1.status, workspace: gone2.status });
    const rr = await fetch(base + '/api/autoop/runs/r-not-exist-999/resume', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}', signal: AbortSignal.timeout(15000) });
    let jr = null; try { jr = await rr.json(); } catch (e) {}
    check(rr.status === 404 && jr && jr.ok === false && String(jr.error || '').includes('运行记录不存在'), '成品包包含 POST /runs/:id/resume 路由与中文错误', jr || rr.status);
    const xs = await fetch(base + '/api/autoop/runs/legacy-x/resume', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}', signal: AbortSignal.timeout(15000) });
    let jx = null; try { jx = await rr.clone; } catch (e) {}
    check(xs.status === 404, '不存在的运行记录续跑返回 404', xs.status);
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 800));
  } finally {
    try { child.kill(); } catch (e) {}
    await sleep(500);
    try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('FAILED (' + failed + ')') : 'PACKAGED_P1_OK');
    process.exit(failed ? 1 : 0);
  }
})();