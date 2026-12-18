// 给随桌宠发布的账号服务包（momo-server.cjs，打包产物）打五处小补丁。可重复执行，已打过就跳过。
//   1) 健康检查里报告自己的进程号和代码指纹，桌宠据此判断「端口上的服务能不能直接复用」；
//   2) 只监听本机回环地址：这个服务拿着使用者的阿里云密钥，没有理由让局域网连得进来，
//      也和桌宠的端口探测（127.0.0.1）保持一致；
//   3) 端口被占时立刻退出并报明原因，而不是留着一只不服务的僵尸进程让桌宠干等 25 秒；
//   4) 安装包上传上限从 100MB 提到 512MB：博道咪本体约 127MB，旧上限让它永远传不上去；
//   5) body-parser 拒收时返回明确的 413 与中文原因，而不是被统一包成 500「Internal Server Error」。
// 每一处都要求「恰好命中一次」，命中数不对就直接失败，绝不静默跳过。
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PROJECT = path.join(__dirname, '..');
const TARGET = path.resolve(PROJECT, '..', '桌面提醒', '本地部署', 'momo-server.cjs');

const patches = [
  {
    name: '健康检查报告进程号与代码指纹',
    marker: 'bundle: String(process.env.MOMO_BUNDLE_STAMP',
    from: 'service: "cafe-desktop",',
    to: 'service: "cafe-desktop",\n      pid: process.pid,\n      bundle: String(process.env.MOMO_BUNDLE_STAMP || ""),',
  },
  {
    name: '仅监听本机回环地址',
    marker: '__momoServer',
    from: '  app.listen(port, () => {',
    to: '  const __momoServer = app.listen(port, "127.0.0.1", () => {',
  },
  {
    name: '端口被占用时立即退出',
    marker: '__momoServer.on("error"',
    from: '\n  });\n}\n__name(startServer, "startServer");',
    to: '\n  });\n  __momoServer.on("error", (error) => {\n    console.error("[momo] 账号服务无法监听端口 " + port + "：" + ((error && error.code) || error));\n    process.exit(2);\n  });\n}\n__name(startServer, "startServer");',
  },
  {
    // 安装包上限：博道咪成品 127MB 左右，原来的 100MB 会让「发布新版本」必然 413。
    // 512MB 足够再翻两番；需要临时调整时用环境变量 MOMO_BLOB_LIMIT 覆盖，不必重新打包。
    name: '安装包上传上限提到 512MB',
    marker: 'MOMO_BLOB_LIMIT',
    from: '(0, import_express3.raw)({ type: "*/*", limit: "100mb" })',
    to: '(0, import_express3.raw)({ type: "*/*", limit: process.env.MOMO_BLOB_LIMIT || "512mb" })',
  },
  {
    // body-parser 超限时抛的是 413 entity.too.large，原代码统一包成 500，
    // 界面上只剩「Internal Server Error」，看不出是文件太大。这里原样报 413 并说明上限。
    name: '上传超限返回明确的 413',
    marker: 'BLOB_TOO_LARGE',
    from: '  app.use((err, _req, res, _next) => {\n    console.error("[ERROR]", err.message);\n    res.status(500).json({ error: "Internal Server Error", message: err.message });\n  });',
    to: '  app.use((err, _req, res, _next) => {\n    console.error("[ERROR]", err.message);\n    const code = String((err && err.type) || "");\n    const status = Number((err && (err.status || err.statusCode)) || 0);\n    if (code === "entity.too.large" || status === 413) {\n      const limit = process.env.MOMO_BLOB_LIMIT || "512mb";\n      res.status(413).json({ error: "文件太大：" + limit + " 是账号服务当前的接收上限", code: "BLOB_TOO_LARGE", limit });\n      return;\n    }\n    res.status(status >= 400 && status < 600 ? status : 500).json({ error: "Internal Server Error", message: err.message });\n  });',
  },
];

function count(text, needle) {
  let total = 0;
  let at = -1;
  while ((at = text.indexOf(needle, at + 1)) >= 0) total += 1;
  return total;
}

function apply(source) {
  let text = source;
  const report = [];
  patches.forEach((patch) => {
    if (text.indexOf(patch.marker) >= 0) {
      report.push(patch.name + '：已有，跳过');
      return;
    }
    const hits = count(text, patch.from);
    if (hits !== 1) throw new Error(patch.name + '：期望命中 1 处，实际 ' + hits + ' 处，账号服务包的结构可能变了，已停止');
    text = text.replace(patch.from, () => patch.to);
    report.push(patch.name + '：已打入');
  });
  return { text, report };
}

if (!fs.existsSync(TARGET)) throw new Error('未找到账号服务包：' + TARGET);
const original = fs.readFileSync(TARGET, 'utf8');
const { text, report } = apply(original);
report.forEach((line) => console.log('[patch] ' + line));
if (text === original) {
  console.log('[patch] 账号服务包已是最新，无需改动：' + TARGET);
  process.exit(0);
}

const tmp = path.join(path.dirname(TARGET), 'momo-server.patch-tmp-' + process.pid + '.cjs');
fs.writeFileSync(tmp, text, 'utf8');
const check = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
if (check.status !== 0) {
  fs.rmSync(tmp, { force: true });
  throw new Error('补丁后的账号服务包语法检查未通过：\n' + (check.stderr || check.stdout));
}
fs.renameSync(tmp, TARGET);
console.log('[patch] 已写入：' + TARGET + '（' + Buffer.byteLength(text) + ' 字节）');
