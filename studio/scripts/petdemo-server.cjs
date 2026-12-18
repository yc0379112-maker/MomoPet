// 小猫演示页（/petdemo/）的独立静态服务。
//
// 为什么要单独一个：工作台的 server.js 会拉起完整的数据层与云同步，
// 而这一步只是「看效果」，不该碰任何业务。这个服务只做三件事：
//   1) 只暴露 public/petdemo 一个目录（路径穿越直接 403）；
//   2) 给 .js 正确的 MIME —— ES module 的 strict MIME 检查会拒绝 octet-stream，
//      用错的类型页面会白屏且控制台只报一句 "Failed to load module script"；
//   3) 关缓存，改完刷新就能看到。
//
// 运行：node scripts/petdemo-server.cjs [port]

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'public', 'petdemo');
const PORT = Number(process.argv[2] || 5391);
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(String(req.url || '/').split('?')[0]);
  } catch (_) {
    res.writeHead(400); return res.end('bad request');
  }
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

  const file = path.resolve(ROOT, '.' + urlPath);
  const rootWithSep = ROOT.endsWith(path.sep) ? ROOT : ROOT + path.sep;

  /* 只允许读 ROOT 里的文件 */
  if (!file.startsWith(rootWithSep)) {
    res.writeHead(403); return res.end('forbidden');
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 ' + urlPath);
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log('petdemo serving ' + ROOT);
  console.log('http://' + HOST + ':' + PORT + '/');
});
