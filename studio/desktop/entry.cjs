// 桌面启动器：双击 exe 后的入口。
// 1) 先看同一份数据目录里是否已有实例在跑，有就直接打开浏览器，不再起第二个服务；
// 2) 否则从 5178 开始找一个空闲端口，写进环境变量后启动 server.js；
// 3) 等服务可访问了再自动打开默认浏览器。
const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const { ROOT } = require('../lib/root');

const HOST = '127.0.0.1';
const PREFERRED = Number(process.env.PORT || 5178);
const LOCK_FILE = path.join(ROOT, 'studio.lock.json');

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, HOST);
  });
}

function reachable(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: HOST, port, path: '/api/settings', timeout: 1200 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function readLock() {
  try {
    const v = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    return v && v.port ? v : null;
  } catch (e) {
    return null;
  }
}

function writeLock(port) {
  try {
    fs.writeFileSync(LOCK_FILE, JSON.stringify({ port, pid: process.pid, at: Date.now() }, null, 2), 'utf8');
  } catch (e) {
    // 锁文件写不进去不影响启动
  }
}

function clearLock(port) {
  const cur = readLock();
  if (cur && cur.port !== port) return;
  try {
    fs.unlinkSync(LOCK_FILE);
  } catch (e) {
    // 已被删除
  }
}

function openBrowser(url) {
  if (process.env.STUDIO_NO_BROWSER === '1') {
    console.log('已跳过自动打开浏览器，请手动访问：' + url);
    return;
  }
  const opts = { detached: true, stdio: 'ignore', windowsHide: true };
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], opts).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], opts).unref();
    } else {
      spawn('xdg-open', [url], opts).unref();
    }
  } catch (e) {
    // 打不开浏览器时把地址留给用户手动复制
  }
}

function waitReady(port, deadline, done) {
  const url = 'http://' + HOST + ':' + port + '/';
  reachable(port).then((ok) => {
    if (ok) return done(url);
    if (Date.now() > deadline) return done(url);
    setTimeout(() => waitReady(port, deadline, done), 300);
  });
}

async function main() {
  const lock = readLock();
  if (lock && lock.port) {
    const alive = await reachable(lock.port);
    if (alive) {
      const url = 'http://' + HOST + ':' + lock.port + '/';
      console.log('工作台已在运行，正在打开浏览器：' + url);
      openBrowser(url);
      return;
    }
  }

  let port = PREFERRED;
  while (!(await portFree(port))) {
    port += 1;
    if (port > PREFERRED + 50) throw new Error('从 ' + PREFERRED + ' 起连续 50 个端口都被占用，无法启动');
  }

  process.env.PORT = String(port);
  writeLock(port);
  process.on('exit', () => clearLock(port));
  // SIGINT / SIGTERM 由 server.js 统一处理：先冲刷持久化同步队列，再关闭监听。

  require('../server.js');

  waitReady(port, Date.now() + 15000, (url) => {
    const shown = 'http://localhost:' + port + '/';
    console.log('工作台已启动：' + shown);
    console.log('关闭本窗口即可停止服务。');
    openBrowser(url);
  });
}

main().catch((e) => {
  console.error('启动失败：' + (e && e.message ? e.message : e));
  console.error('可把本窗口截图发给技术支持。');
  process.exitCode = 1;
});
