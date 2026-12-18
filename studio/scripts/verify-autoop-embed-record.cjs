// 验证：自动操作录制只抓内嵌浏览器画面帧（不依赖 ffmpeg/整屏录制），停止后能经 AI 解析生成流程。
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) {
  if (ok) console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + detail + '）'));
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + detail + '）')); }
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function rawReq(port, method, route, body) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {};
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => {
      const ch = [];
      res.on('data', (c) => ch.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(ch) }));
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route)));
    if (data) r.write(data);
    r.end();
  });
}
async function json(port, method, route, body) {
  const r = await rawReq(port, method, route, body);
  let j = null;
  try { j = JSON.parse(r.buf.toString('utf8')); } catch (e) {}
  return { status: r.status, json: j, text: r.buf.toString('utf8') };
}

(async () => {
  const dataDir = path.join(os.tmpdir(), 'autoop-embed-rec-' + Date.now());
  fs.mkdirSync(dataDir, { recursive: true });
  const port = await freePort();
  let debugPort = 9351;
  for (let p = 9351; p <= 9360; p++) {
    const busy = await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(true));
      s.listen(p, '127.0.0.1', () => s.close(() => resolve(false)));
    });
    if (!busy) { debugPort = p; break; }
  }
  const flowJson = {
    name: '内嵌浏览器录制测试',
    description: '由内嵌浏览器录制画面解析生成',
    startUrl: '',
    variables: [{ key: 'title', label: '文章标题', type: 'text', defaultValue: '示例标题', required: true }],
    steps: [{
      action: 'click', label: '点击标题输入框',
      target: { text: '标题', selector: '#title', placeholder: '请输入商品标题', index: 0 },
      value: '', waitFor: '', verify: '', confirm: false,
    }],
  };
  let aiCalls = 0;
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      aiCalls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(flowJson) } }] }));
    });
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const mockPort = mock.address().port;

  const env = Object.assign({}, process.env, {
    STUDIO_DATA_DIR: dataDir, PORT: String(port), AUTOOP_DEBUG_PORT: String(debugPort),
    STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '',
  });
  Object.keys(env).forEach((k) => { if (/^ALIYUN_/.test(k)) env[k] = ''; });
  const log = [];
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (c) => log.push(String(c)));
  server.stderr.on('data', (c) => log.push(String(c)));
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) {
      try { const r = await rawReq(port, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {}
      await sleep(250);
    }
    check(ready, '隔离主服务启动');
    if (!ready) throw new Error('server not ready: ' + log.join('').slice(-500));

    let r = await json(port, 'POST', '/api/autoop/settings', { baseUrl: 'http://127.0.0.1:' + mockPort, apiKey: 'mock-key', visionModel: 'mock-vision', frameFps: 2, maxFrames: 24 });
    check(r.status === 200 && r.json && r.json.ok, '设置指向本地 mock 多模态模型');
    r = await json(port, 'GET', '/api/autoop/health');
    check(r.json && r.json.ai && r.json.ai.configured && r.json.ai.visionModel === 'mock-vision', 'health 显示 mock 模型已配置', r.json && r.json.ai && r.json.ai.visionModel);

    const demoUrl = 'http://127.0.0.1:' + port + '/autoop/demo-shop.html';
    r = await json(port, 'POST', '/api/autoop/embed/navigate', { url: demoUrl });
    check(r.status === 200 && r.json && r.json.ok && r.json.browser && r.json.browser.open, '内嵌浏览器打开目标页');
    let frameReady = false;
    for (let i = 0; i < 100; i++) {
      try { const fr = await rawReq(port, 'GET', '/api/autoop/embed/frame'); if (fr.status === 200 && fr.buf.length > 500) { frameReady = true; break; } } catch (e) {}
      await sleep(250);
    }
    check(frameReady, '内嵌浏览器 screencast 首帧就绪');

    r = await json(port, 'POST', '/api/autoop/record/start', {});
    check(r.status === 200 && r.json && r.json.ok && r.json.recording && r.json.recording.recording === true, 'record/start 开始录制', r.text.slice(0, 200));
    check(r.json && r.json.recording && r.json.recording.mode === 'embed' && r.json.recording.fps >= 1, '录制状态标记为内嵌浏览器模式 embed', r.json && JSON.stringify({ mode: r.json.recording && r.json.recording.mode, fps: r.json.recording && r.json.recording.fps }));

    await sleep(1000);
    // 在“录制期间”切换内嵌浏览器页面（模拟用户在内嵌浏览器里操作；桌面切窗不会进入画面帧）
    await json(port, 'POST', '/api/autoop/embed/navigate', { url: 'http://127.0.0.1:' + port + '/autoop/index.html?embed=1' });
    await sleep(1600);
    await json(port, 'POST', '/api/autoop/embed/navigate', { url: demoUrl });
    await sleep(1300);

    r = await json(port, 'GET', '/api/autoop/record/status');
    check(r.status === 200 && r.json && r.json.recording && r.json.recording.recording === true && r.json.recording.mode === 'embed' && r.json.recording.frames >= 1, '录制中 status 返回 embed 且已捕获帧', r.json && JSON.stringify(r.json.recording));

    r = await json(port, 'POST', '/api/autoop/record/stop', {});
    check(r.status === 200 && r.json && r.json.ok && r.json.jobId, 'record/stop 停止并返回 jobId', r.text.slice(0, 260));
    check(r.json && r.json.recording && r.json.recording.mode === 'embed' && r.json.recording.frames >= 2, '录制结束统计：多帧且 mode=embed', r.json && JSON.stringify({ frames: r.json.recording && r.json.recording.frames, fps: r.json.recording && r.json.recording.fps, durationMs: r.json.recording && r.json.recording.durationMs }));
    const jobId = r.json && r.json.jobId;

    r = await json(port, 'GET', '/api/autoop/record/status');
    check(r.status === 200 && r.json && r.json.recording && r.json.recording.recording === false, '停止后 status 为非录制状态');

    let job = null;
    for (let i = 0; i < 120; i++) {
      const jr = await json(port, 'GET', '/api/autoop/jobs/' + encodeURIComponent(jobId));
      job = jr.json && jr.json.job;
      if (job && ['done', 'error'].includes(job.status)) break;
      await sleep(250);
    }
    check(job && job.status === 'done', 'AI 解析任务完成', job && (job.status + ' ' + (job.error || job.message || '')));
    check(job && job.video && Array.isArray(job.video.frames) && job.video.frameCount >= 2, '任务带出录制帧列表', job && job.video && (job.video.frameCount + ' 帧'));
    check(job && job.video && job.video.frames.every((f) => String(f.url || '').startsWith('/api/autoop/videos/')), '帧 URL 带 /api/autoop 前缀', job && job.video && job.video.frames[0] && job.video.frames[0].url);
    const frameUrl = job && job.video && job.video.frames && job.video.frames[0] && job.video.frames[0].url;
    if (frameUrl) {
      const fr = await rawReq(port, 'GET', frameUrl);
      check(fr.status === 200 && fr.buf[0] === 0xff && fr.buf[1] === 0xd8, '录制帧可通过静态路由读取且为 JPEG', fr.status + ' ' + fr.buf.length + 'B');
    } else check(false, '录制帧可通过静态路由读取且为 JPEG', 'no frameUrl');

    check(job && !!job.flowId, '解析后保存流程草稿', job && job.flowId);
    if (job && job.flowId) {
      r = await json(port, 'GET', '/api/autoop/flows/' + encodeURIComponent(job.flowId));
      const flow = r.json && r.json.flow;
      check(r.status === 200 && flow && flow.name === flowJson.name && flow.videoId === job.video.id, '流程草稿内容与 videoId 正确', flow && (flow.name + ' / ' + flow.videoId));
      check(flow && flow.variables && flow.variables[0] && flow.variables[0].bind === '', '新流程变量带默认 bind 字段', flow && flow.variables && flow.variables[0] && flow.variables[0].bind);
    }
    check(aiCalls >= 1, '调用 mock 多模态模型 1 次解析', aiCalls);

    // 验证录制目录下没有整屏 avi 文件（老实现会生成 videos/<id>.avi）
    const videosDir = path.join(dataDir, 'autoop', 'videos');
    const rootFiles = fs.existsSync(videosDir) ? fs.readdirSync(videosDir).filter((f) => f.endsWith('.avi')) : [];
    check(rootFiles.length === 0, '未生成整屏录制的 .avi 文件');
  } catch (e) {
    failed += 1;
    console.log('  [FAIL] FATAL ' + (e && e.stack || e));
  } finally {
    try { await rawReq(port, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(600);
    try { if (server.exitCode === null) server.kill(); } catch (e) {}
    try { mock.close(); } catch (e) {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ') port=' + port + ' debugPort=' + debugPort) : '\nALL CHECKS PASSED port=' + port + ' debugPort=' + debugPort);
    process.exit(failed ? 1 : 0);
  }
})();
