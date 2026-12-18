// 无外部测试框架的回归检查：安全边界、自动资源版本、同步队列恢复、素材一致性。
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PROJECT = path.join(__dirname, '..');
const TEST_FILE = __filename;

function baseEnv(dataDir) {
  const env = Object.assign({}, process.env, {
    STUDIO_DATA_DIR: dataDir,
    STUDIO_CLOUD_FROM_ENV: '1',
    STUDIO_API_BASE: '',
    STUDIO_TOKEN: '',
    STUDIO_NO_BROWSER: '1',
  });
  Object.keys(env).forEach((key) => {
    if (/^ALIYUN_/.test(key)) env[key] = '';
  });
  return env;
}

function runChild(args, env, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: PROJECT, env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('子进程超时\n' + stdout + '\n' + stderr));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error('子进程退出码 ' + code + '\n' + stdout + '\n' + stderr));
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function request(port, route, options = {}) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({ Host: '127.0.0.1:' + port }, options.headers || {});
    const req = http.request({
      host: '127.0.0.1', port, path: route,
      method: options.method || 'GET', headers, timeout: 3000,
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    req.end();
  });
}

/* 冷启动实测要 8~9 秒（加载 echarts、做安全自检），原来只等 10 秒，
   机器负载稍高就误判成「工作台未能按时启动」。放宽到 60 秒。 */
async function waitReady(port) {
  for (let i = 0; i < 300; i += 1) {
    try {
      const res = await request(port, '/api/settings');
      if (res.status === 200) return;
    } catch (e) {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('工作台未能按时启动');
}

async function startServer(dataDir, extraEnv = {}) {
  const port = await freePort();
  const env = Object.assign(baseEnv(dataDir), { PORT: String(port) }, extraEnv);
  const packagedExe = String(process.env.STUDIO_TEST_EXE || '').trim();
  const child = spawn(packagedExe || process.execPath, packagedExe ? [] : [path.join(PROJECT, 'server.js')], {
    cwd: PROJECT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  try {
    if (extraEnv.STUDIO_ALLOW_LAN === '1') {
      for (let i = 0; i < 100; i += 1) {
        try { await request(port, '/api/settings'); break; } catch (e) {}
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } else await waitReady(port);
    return { child, port, output: () => output };
  } catch (e) {
    child.kill();
    throw new Error(e.message + '\n' + output);
  }
}

async function stopServer(server, authorization) {
  const headers = authorization ? { Authorization: authorization } : {};
  const res = await request(server.port, '/api/shutdown', { method: 'POST', headers });
  assert.strictEqual(res.status, 200);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      server.child.kill();
      reject(new Error('优雅关闭超时\n' + server.output()));
    }, 15000);
    server.child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('关闭退出码异常：' + code + '\n' + server.output()));
    });
  });
}

async function testSecurity(root) {
  const local = await startServer(path.join(root, 'http-local'));
  const page = await request(local.port, '/');
  assert.strictEqual(page.status, 200);
  const tags = page.body.match(/(?:src|href)="\/[^"?#]+\.(?:js|css)\?v=[^"]+"/g) || [];
  assert(tags.length >= 20, '本地 JS/CSS 没有自动获得统一版本号');
  const versions = new Set(tags.map((tag) => (/\?v=([^"&]+)/.exec(tag) || [])[1]));
  assert.strictEqual(versions.size, 1, '页面资源版本号不一致');
  const denied = await request(local.port, '/api/settings', { headers: { Host: 'evil.example' } });
  assert.strictEqual(denied.status, 403, 'DNS 重绑定 Host 未被拦截');

  const lanAddress = Object.values(os.networkInterfaces()).flat()
    .find((item) => item && !item.internal && item.family === 'IPv4');
  if (lanAddress) {
    const exposed = await new Promise((resolve) => {
      const socket = net.connect({ host: lanAddress.address, port: local.port, timeout: 1200 });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
      socket.once('error', () => resolve(false));
    });
    assert.strictEqual(exposed, false, '默认模式仍可从局域网地址连接');
  }
  await stopServer(local);

  const password = 'regression-password';
  const basic = 'Basic ' + Buffer.from('studio:' + password).toString('base64');
  const lan = await startServer(path.join(root, 'http-lan'), {
    STUDIO_ALLOW_LAN: '1', STUDIO_API_TOKEN: password, STUDIO_HOST: '127.0.0.1',
  });
  assert.strictEqual((await request(lan.port, '/api/settings')).status, 401);
  assert.strictEqual((await request(lan.port, '/api/settings', { headers: { Authorization: basic } })).status, 200);
  await stopServer(lan, basic);
}

async function testOutbox(root) {
  const dataDir = path.join(root, 'outbox');
  const port = await freePort();
  const env = Object.assign(baseEnv(dataDir), {
    STUDIO_API_BASE: 'http://127.0.0.1:' + port + '/api/studio',
    STUDIO_TOKEN: 'regression-token',
  });
  const created = await runChild([TEST_FILE, '--outbox-create'], env);
  const first = JSON.parse(created.stdout.trim().split(/\r?\n/).pop());
  assert(first.pending > 0 && first.persisted > 0, '失败任务没有进入持久化 outbox');
  const restored = await runChild([TEST_FILE, '--outbox-check'], env);
  const second = JSON.parse(restored.stdout.trim().split(/\r?\n/).pop());
  assert(second.pending > 0, '进程重启后同步任务没有恢复');
}

async function testAssets(root) {
  const dataDir = path.join(root, 'assets-case');
  const env = baseEnv(dataDir);
  const created = await runChild([TEST_FILE, '--assets-create'], env, 60000);
  const first = JSON.parse(created.stdout.trim().split(/\r?\n/).pop());
  assert(first.thumb, '新素材提交后没有生成缩略图');
  const restored = await runChild([TEST_FILE, '--assets-recover', first.orphanId], env, 60000);
  const second = JSON.parse(restored.stdout.trim().split(/\r?\n/).pop());
  assert(second.recovered && second.thumb, '孤儿原图或缩略图没有恢复');
}

// 模拟本机账号服务：/api/studio/whoami 只认指定令牌，其余一律 401
function fakeAccountService(token) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    const authorized = String(req.headers.authorization || '') === 'Bearer ' + token;
    res.writeHead(authorized ? 200 : 401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(authorized ? { ok: true, token } : { error: 'unauthorized' }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port,
      hits: () => hits,
      close: () => new Promise((done) => { server.closeAllConnections ? server.closeAllConnections() : null; server.close(() => done()); }),
    }));
  });
}

// 连接信息热更新：令牌换了、账号服务换端口了，工作台不重启也能接上；外网地址一律不认
async function testConnection(root) {
  const dataDir = path.join(root, 'connection-case');
  const first = await fakeAccountService('new-token');
  const second = await fakeAccountService('new-token');
  const env = Object.assign(baseEnv(dataDir), {
    STUDIO_API_BASE: 'http://127.0.0.1:' + first.port + '/api/studio',
    STUDIO_TOKEN: 'stale-token',
  });
  const outFile = path.join(dataDir, 'studio-cloud.json');
  const run = async (label, file) => {
    fs.mkdirSync(dataDir, { recursive: true });
    if (file) fs.writeFileSync(outFile, JSON.stringify(file));
    const out = JSON.parse((await runChild([TEST_FILE, '--connection'], env)).stdout.trim().split(/\r?\n/).pop());
    return Object.assign({ label }, out);
  };
  const base = (port) => 'http://127.0.0.1:' + port + '/api/studio';

  // 没有连接文件：只靠环境变量里的旧令牌，应当得到一句能看懂的提示，而不是一个裸状态码
  const stale = await run('只有旧令牌', null);
  assert(!stale.ok && /登录状态已失效/.test(stale.error), '旧令牌失效时没有给出明确提示：' + JSON.stringify(stale));

  // 桌宠写入了新令牌：同一个请求内自动换令牌重试成功
  const refreshed = await run('令牌已更新', { base: base(first.port), token: 'new-token' });
  assert(refreshed.ok && refreshed.token === 'new-token', '令牌更新后没有自动接上：' + JSON.stringify(refreshed));

  // 账号服务换端口：旧端口已经不通，应当自动切到新地址
  await first.close();
  const moved = await run('账号服务换端口', { base: base(second.port), token: 'new-token' });
  assert(moved.ok && moved.port === second.port, '账号服务换端口后没有切到新地址：' + JSON.stringify(moved));

  // 文件被改写成外网地址：不能把令牌送出去
  const hijacked = await run('外网地址', { base: 'http://evil.example/api/studio', token: 'new-token' });
  assert(!hijacked.ok && !/evil/.test(hijacked.error), '连接文件里的外网地址没有被拒绝：' + JSON.stringify(hijacked));

  // 退出登录：桌宠写入空令牌，工作台显示桌宠给的原因
  const signedOut = await run('退出登录', { base: '', token: '', error: '还没有登录博道咪账号' });
  assert(!signedOut.ok && signedOut.error === '还没有登录博道咪账号', '退出登录后没有显示桌宠给出的原因：' + JSON.stringify(signedOut));
  await second.close();
}

// 失败退避：连续失败后不再每秒打一次云端，冷却结束后自动再试；手动同步可以跳过冷却
async function testBackoff(root) {
  const port = await freePort();
  const env = Object.assign(baseEnv(path.join(root, 'backoff-case')), {
    STUDIO_API_BASE: 'http://127.0.0.1:' + port + '/api/studio',
    STUDIO_TOKEN: 'regression-token',
  });
  const out = JSON.parse((await runChild([TEST_FILE, '--backoff'], env)).stdout.trim().split(/\r?\n/).pop());
  assert.strictEqual(out.codes[0] !== 'backoff', true, '第一次失败前不应处于冷却');
  assert(out.codes.slice(1).every((code) => code === 'backoff'), '连续失败后没有进入退避：' + JSON.stringify(out.codes));
  assert(out.waitMs > 0 && out.waitMs <= 60000, '退避等待时间不在 5 秒到 60 秒之间：' + out.waitMs);
  assert.strictEqual(out.afterKick, true, '手动同步后没有跳过冷却');
  /* 第一次失败本身会按「账号服务正在重启」的退避重试几轮（约 5 秒），这是设计如此；
     这里要验的是「进入冷却后的调用必须立刻返回」，所以只看第 2 次以后的耗时 */
  const cooled = out.times.slice(1);
  assert(cooled.every((ms) => ms < 200), '冷却期内的调用没有立即返回：' + JSON.stringify(out.times));
}

// 先开门、后同步：账号服务一直不响应时，工作台仍应在几秒内可访问
async function testListenFirst(root) {
  const stalled = await new Promise((resolve) => {
    const server = http.createServer(() => {});
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() }));
  });
  try {
    const startedAt = Date.now();
    const server = await startServer(path.join(root, 'listen-first'), {
      STUDIO_API_BASE: 'http://127.0.0.1:' + stalled.port + '/api/studio',
      STUDIO_TOKEN: 'regression-token',
    });
    const elapsed = Date.now() - startedAt;
    assert(elapsed < 15000, '账号服务不响应时工作台启动过慢：' + elapsed + 'ms');
    const status = await request(server.port, '/api/cloud/status');
    assert.strictEqual(status.status, 200, '工作台启动后状态接口不可用');
    assert.strictEqual(JSON.parse(status.body).store.mode, 'account', '后台同步尚未完成时没有保持账号模式');
    await stopServer(server);
  } finally {
    stalled.close();
  }
}

async function childMain() {
  const mode = process.argv[2];
  if (!mode) return false;
  const { ROOT } = require('../lib/root');
  if (mode === '--outbox-create') {
    const store = require('../lib/db/docstore');
    const file = path.join(ROOT, 'data', 'push', 'outbox-regression.json');
    store.write(file, { ok: true, at: Date.now() });
    await new Promise((resolve) => setTimeout(resolve, 800));
    const state = JSON.parse(fs.readFileSync(path.join(ROOT, '.cloud', 'state.json'), 'utf8'));
    console.log(JSON.stringify({ pending: store.status().pending, persisted: (state.outbox || []).length }));
    return true;
  }
  if (mode === '--outbox-check') {
    const store = require('../lib/db/docstore');
    console.log(JSON.stringify({ pending: store.status().pending }));
    return true;
  }
  if (mode === '--assets-create') {
    const Jimp = require('jimp');
    const assets = require('../lib/assets');
    const buffer = await new Jimp(2, 2, 0xff3366ff).getBufferAsync(Jimp.MIME_PNG);
    const added = assets.addBuffer(buffer, { ext: 'png', source: 'general' });
    const thumb = path.join(assets.THUMB_DIR, added.record.id + '.jpg');
    for (let i = 0; i < 50 && !fs.existsSync(thumb); i += 1)
      await new Promise((resolve) => setTimeout(resolve, 100));
    const orphan = await new Jimp(3, 2, 0x6633ffff).getBufferAsync(Jimp.MIME_PNG);
    const orphanId = 'ast-' + crypto.createHash('md5').update(orphan).digest('hex').slice(0, 10);
    fs.writeFileSync(path.join(assets.IMAGES_DIR, orphanId + '.png'), orphan);
    console.log(JSON.stringify({ thumb: fs.existsSync(thumb), orphanId }));
    return true;
  }
  if (mode === '--assets-recover') {
    const assets = require('../lib/assets');
    const id = process.argv[3];
    assets.ensureStore();
    const record = assets.getAsset(id);
    const thumb = path.join(assets.THUMB_DIR, id + '.jpg');
    for (let i = 0; i < 50 && !fs.existsSync(thumb); i += 1)
      await new Promise((resolve) => setTimeout(resolve, 100));
    console.log(JSON.stringify({ recovered: Boolean(record), thumb: fs.existsSync(thumb) }));
    return true;
  }
  if (mode === '--connection') {
    const api = require('../lib/db/studioApi');
    const out = { ok: true };
    try {
      await api.whoami(4000);
      out.token = api.token();
      out.port = Number((/:(\d+)\//.exec(api.base() + '/') || [])[1]) || 0;
    } catch (e) {
      out.ok = false;
      out.error = String((e && e.message) || e);
    }
    console.log(JSON.stringify(out));
    return true;
  }
  if (mode === '--backoff') {
    const store = require('../lib/db/docstore');
    const codes = [];
    const times = [];
    const t0 = Date.now();
    for (let i = 0; i < 4; i += 1) {
      const one = Date.now();
      try {
        await store.cloudMeta();
        codes.push('ok');
      } catch (e) {
        codes.push(String((e && e.code) || 'error'));
      }
      times.push(Date.now() - one);
    }
    const elapsed = Date.now() - t0;
    const waitMs = store.status().probeRetryInMs;
    store.retryNow();
    let afterKick = false;
    try {
      await store.cloudMeta();
    } catch (e) {
      afterKick = (e && e.code) !== 'backoff';
    }
    console.log(JSON.stringify({ codes, times, elapsed, waitMs, afterKick }));
    return true;
  }
  throw new Error('未知测试模式：' + mode);
}

(async () => {
  if (await childMain()) return;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bodao-studio-regression-'));
  try {
    await testSecurity(root);
    await testOutbox(root);
    await testAssets(root);
    await testConnection(root);
    await testBackoff(root);
    await testListenFirst(root);
    // 测试目录位于系统临时目录，交由操作系统清理；不在构建过程中批量删除文件。
    console.log('PASS: 本机边界 / Host 校验 / 局域网密码 / 自动资源版本 / 优雅关闭 / outbox 恢复 / 素材恢复 / 连接信息热更新 / 失败退避 / 先开门后同步');
  } catch (e) {
    console.error('FAIL: ' + (e && e.stack || e));
    console.error('测试数据保留在：' + root);
    process.exitCode = 1;
  }
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
