// 验证：真实可见专用 Edge 模式（独立 profile/端口、标签页管理、原生输入/文件选择、不推流、
// 新标签绑定与清理、工作台重启复用、旧无头默认回归）。全部使用工作区临时目录 + 随机端口 + 本地临时站点。
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const { EdgeBrowser, findEdge, isDedicatedProfileSafe, assertDedicatedProfileDir } = require(path.join(ROOT, 'lib', 'autoop', 'cdp.js'));
const native = require(path.join(ROOT, 'lib', 'autoop', 'native.js'));
const runner = require(path.join(ROOT, 'lib', 'autoop', 'runner.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) {
  if (ok) console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）'));
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
async function uniquePort(used) {
  for (let i = 0; i < 20; i++) {
    const p = await freePort();
    if (p === 9341 || p === 9352 || used.has(p)) continue;
    used.add(p);
    return p;
  }
  throw new Error('无法分配独立随机端口');
}
async function probe(port) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 900);
    const resp = await fetch('http://127.0.0.1:' + port + '/json/version', { signal: ctrl.signal });
    clearTimeout(t);
    return resp.ok;
  } catch (e) { return false; }
}
async function waitDown(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await probe(port))) return true;
    await sleep(150);
  }
  return !(await probe(port));
}
function expectReject(label, fn, pattern) {
  return Promise.resolve().then(fn).then(
    (v) => check(false, label, '未抛出异常：' + JSON.stringify(v)),
    (e) => check(pattern.test(String((e && e.message) || e)), label, String((e && e.message) || e))
  );
}
function runPS(script) {
  const full = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; ' + script;
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', full], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  } catch (e) { return String((e && e.stdout) || ''); }
}
function edgeCmdLines(port) {
  const ps = 'Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains("--remote-debugging-port=' + port + '") -and -not $_.CommandLine.Contains("--type=") } | ForEach-Object { $_.CommandLine }';
  return String(runPS(ps) || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}
function killEdgeByProfile(marker) {
  const lit = String(marker).replace(/'/g, "''");
  const ps = "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('" + lit + "') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
  runPS(ps);
}

const PAGE_A = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>原生页面A</title></head><body>',
  '<h1>页面A</h1>',
  '<input id="name" placeholder="姓名">',
  '<button id="btn" onclick="document.getElementById(\'cnt\').textContent=String(Number(document.getElementById(\'cnt\').textContent)+1)">计数</button>',
  '<span id="cnt">0</span>',
  '<input id="file" type="file">',
  '<a id="open-b" href="/b" target="_blank">打开B</a>',
  '<script>localStorage.setItem("probe","native-kept"); document.cookie="natprobe=ok; path=/";</script>',
  '</body></html>',
].join('\n');
const PAGE_B = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>原生页面B</title></head><body>',
  '<h1>页面B</h1><input id="b-input" placeholder="B输入">',
  '<button id="b-btn" onclick="document.getElementById(\'bcnt\').textContent=String(Number(document.getElementById(\'bcnt\').textContent)+1)">B按钮</button><span id="bcnt">0</span>',
  '</body></html>',
].join('\n');
const PAGE_C = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>原生页面C</title></head><body><h1>页面C</h1></body></html>';

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(ROOT, 'autoop-native-it-'));
  const nativeProfileDir = path.join(tmpDir, 'edge-profile-native');
  const headlessProfileDir = path.join(tmpDir, 'edge-profile');
  const uploadFile = path.join(tmpDir, '上传样本.txt');
  fs.writeFileSync(uploadFile, 'native-upload-content-中文', 'utf8');
  const used = new Set();
  const nativePort = await uniquePort(used);
  const headlessPort = await uniquePort(used);
  const sitePort = await uniquePort(used);
  let cfg = {
    edgePath: findEdge(null),
    profileDir: headlessProfileDir,
    debugPort: headlessPort,
    nativeProfileDir,
    nativeDebugPort: nativePort,
    keepBrowserOpen: true,
    native: true,
  };
  const siteBase = 'http://127.0.0.1:' + sitePort;
  const hits = [];
  const siteSrv = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    hits.push(u);
    if (u === '/a') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(PAGE_A); return; }
    if (u === '/b') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(PAGE_B); return; }
    if (u === '/c') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end(PAGE_C); return; }
    if (u === '/favicon.ico') { rs.writeHead(204); rs.end(); return; }
    rs.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); rs.end('not found');
  });
  await new Promise((res, rej) => { siteSrv.once('error', rej); siteSrv.listen(sitePort, '127.0.0.1', res); });
  let headlessBrowser = null;
  console.log('隔离目录：' + tmpDir);
  console.log('随机端口：native=' + nativePort + ' headless=' + headlessPort + ' site=' + sitePort);

  try {
    /* ---------- 1. 配置守卫与 status 不启动 ---------- */
    console.log('\n[1] 配置守卫 / 仅 http(s) / id 严查 / status 不启动');
    const localAppData = process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local');
    const realEdgeData = path.join(localAppData, 'Microsoft', 'Edge', 'User Data');
    check(findEdge(null) ? true : false, '找到本机 Edge', findEdge(null) || '');
    check(isDedicatedProfileSafe(nativeProfileDir) === true, '临时独立 profile 允许使用');
    check(isDedicatedProfileSafe(realEdgeData) === false, '普通 Edge 用户配置目录被拒绝', realEdgeData);
    check(isDedicatedProfileSafe(path.join(realEdgeData, 'Default')) === false, '普通 Edge 配置子目录被拒绝');
    try { assertDedicatedProfileDir(realEdgeData); check(false, 'assertDedicatedProfileDir 拒绝普通用户目录'); }
    catch (e) { check(true, 'assertDedicatedProfileDir 拒绝普通用户目录', e.message); }

    await expectReject('拒绝使用 9341 端口', () => native.command(Object.assign({}, cfg, { nativeDebugPort: 9341 }), { action: 'status' }), /9341/);
    await expectReject('拒绝与旧无头端口相同的 native 端口', () => native.resolveConfig(Object.assign({}, cfg, { debugPort: nativePort })), /不能与旧无头模式端口相同/);
    await expectReject('拒绝普通用户 Edge profile', () => native.resolveConfig(Object.assign({}, cfg, { nativeProfileDir: realEdgeData })), /独立持久目录|普通用户/);
    await expectReject('拒绝普通用户 Edge profile 子目录', () => native.resolveConfig(Object.assign({}, cfg, { nativeProfileDir: path.join(realEdgeData, 'Default') })), /独立持久目录|普通用户/);

    const st0 = await native.command(cfg, { action: 'status' });
    check(st0.open === false && Array.isArray(st0.tabs) && st0.tabs.length === 0 && st0.activeId === '', 'status 未启动时返回关闭状态', st0);
    check(Object.keys(st0).sort().join(',') === 'activeId,open,tabs', 'status 返回字段严格为 {open,tabs,activeId}');
    check((await probe(nativePort)) === false, 'status 后调试端口仍未监听');
    check(!fs.existsSync(nativeProfileDir), 'status 不创建 profile 目录');

    await expectReject('拒绝 javascript: 网址', () => native.command(cfg, { action: 'open', url: 'javascript:alert(1)' }), /http\/https/);
    await expectReject('拒绝 file: 网址', () => native.command(cfg, { action: 'new', url: 'file:///C:/Windows/win.ini' }), /http\/https/);
    await expectReject('拒绝 edge: 网址', () => native.command(cfg, { action: 'open', url: 'edge://settings' }), /http\/https/);
    await expectReject('拒绝 data: 网址', () => native.command(cfg, { action: 'open', url: 'data:text/html,<h1>x</h1>' }), /http\/https/);
    await expectReject('拒绝空白/畸形网址', () => native.command(cfg, { action: 'open', url: 'http://' }), /格式无效/);
    await expectReject('switch 拒绝非法 id 格式', () => native.command(cfg, { action: 'switch', id: 'bad id!' }), /编号无效/);
    await expectReject('switch 拒绝路径穿越 id', () => native.command(cfg, { action: 'switch', id: '../../etc/passwd' }), /编号无效/);
    await expectReject('focus 拒绝非法 id', () => native.command(cfg, { action: 'focus', id: '<script>' }), /编号无效/);
    await expectReject('close 拒绝路径穿越 id', () => native.command(cfg, { action: 'close', id: '../../x' }), /编号无效/);
    await expectReject('switch 缺少 id 报错', () => native.command(cfg, { action: 'switch' }), /缺少编号/);
    await expectReject('未知操作报错', () => native.command(cfg, { action: 'explode' }), /不支持/);
    check((await probe(nativePort)) === false && !fs.existsSync(nativeProfileDir), '被拒绝的命令均未启动浏览器或创建 profile');

    /* ---------- 2. 打开真实可见窗口 ---------- */
    console.log('\n[2] open 启动真实可见专用 Edge 窗口');
    const stA = await native.command(cfg, { action: 'open', url: siteBase + '/a' });
    let tab = stA.tabs.find((t) => t.id === stA.activeId);
    check(stA.open === true && stA.tabs.length === 1, 'open 后窗口内有 1 个标签页', { open: stA.open, count: stA.tabs.length });
    check(tab && tab.url === siteBase + '/a' && tab.title === '原生页面A', '活动标签页为本地测试页 A', tab);
    check(Object.keys(stA).sort().join(',') === 'activeId,open,tabs', 'command 返回字段严格为 {open,tabs,activeId}');
    check(stA.tabs.every((t) => Object.keys(t).sort().join(',') === 'id,title,url'), 'tabs 每项字段严格为 {id,title,url}');
    const tabAId = stA.activeId;
    const b = await native.browser(cfg);
    check(b.native === true && b.port === nativePort && b.port !== 9341, '返回可见 EdgeBrowser 实例（native/独立端口）', { native: b.native, port: b.port });
    check(b.profileDir === nativeProfileDir && b.profileDir !== headlessProfileDir, '使用独立持久 native profile');
    const cmdA = edgeCmdLines(nativePort);
    check(cmdA.length === 1, '仅 1 个浏览器进程占用独立端口', cmdA.length);
    const cmdLine = cmdA[0] || '';
    check(cmdLine.length > 0 && !/--headless/i.test(cmdLine), '进程未使用 --headless（真实可见窗口）', cmdLine.slice(0, 160));
    check(cmdLine.includes('--user-data-dir=' + nativeProfileDir), '进程使用独立 native profile 启动');
    check(!cmdLine.includes('Microsoft\\Edge\\User Data'), '进程未使用普通 Edge 用户配置');
    check((await b.evaluate('document.visibilityState')) === 'visible', '可见窗口页面处于 visible 状态');
    const vp = b._viewport || {};
    check(Number(vp.w) > 0 && Number(vp.h) > 0, '已读取真实窗口视口尺寸', vp);

    /* ---------- 3. 原生输入 / 文件选择 / 不推流 ---------- */
    console.log('\n[3] 原生输入、原生文件选择与不启用图片推流');
    const scRes = await b.startScreencast({ quality: 50 });
    check(scRes === false && !b._screencastOn, 'native 模式 startScreencast 被禁用（不推流）', { scRes, on: !!b._screencastOn });
    await b.type({ selector: '#name' }, '原生输入测试abc');
    const typed = await b.evaluate('document.getElementById("name").value');
    check(typed === '原生输入测试abc', 'CDP 原生输入写入输入框并读回一致', typed);
    await b.click({ selector: '#btn' });
    const cnt = await b.evaluate('document.getElementById("cnt").textContent');
    check(cnt === '1', 'CDP 原生鼠标点击生效', cnt);
    await b.upload({ selector: '#file' }, uploadFile);
    const picked = await b.evaluate('new Promise(function(res){var f=document.getElementById("file").files[0]; if(!f){res(null);return;} var r=new FileReader(); r.onload=function(){res({name:f.name,text:String(r.result)});}; r.onerror=function(){res({name:f.name,text:""});}; r.readAsText(f);})', 8000);
    check(picked && picked.name === path.basename(uploadFile) && picked.text === 'native-upload-content-中文', '原生文件选择上传成功且内容一致', picked);

    /* ---------- 4. 新标签绑定 / 标签页操作 ---------- */
    console.log('\n[4] 新标签页绑定与录制、标签页列举/新建/切换/聚焦/关闭');
    await b.startManualCapture({ maxEvents: 200 });
    await b.type({ selector: '#name' }, '切换前输入');
    const beforeId = b.targetId;
    const clickRes = await b.click({ selector: '#open-b' });
    check(clickRes && clickRes.newTab === true && b.targetId !== beforeId, '点击 target=_blank 打开新标签并自动接管', { beforeId, afterId: b.targetId });
    const pathB = await b.evaluate('location.pathname');
    check(pathB === '/b', '新标签已切到 /b', pathB);
    await sleep(400);
    const stB = await native.command(cfg, { action: 'status' });
    check(stB.open === true && stB.tabs.length === 2, '列举到 2 个标签页', stB.tabs.map((t) => t.url));
    check(stB.activeId === b.targetId && stB.activeId !== tabAId, 'activeId 指向新标签页', stB.activeId);
    check(stB.tabs.some((t) => t.id === tabAId && t.url === siteBase + '/a'), '原标签页仍在列表中');
    const bTabId = stB.activeId;
    await b.type({ selector: '#b-input' }, '新标签输入XYZ');
    await b.click({ selector: '#b-btn' });
    await sleep(350);
    const events = await b.stopManualCapture();
    check(Array.isArray(events) && events.some((e) => JSON.stringify(e).includes('新标签输入XYZ')), '新标签页绑定录制通道并回传人工操作', { count: events.length });
    check(b._manualScriptId === null, 'stopManualCapture 清理新标签页注入脚本标识');

    const stC = await native.command(cfg, { action: 'new', url: siteBase + '/c' });
    const tabC = stC.tabs.find((t) => t.id === stC.activeId);
    check(stC.open === true && stC.tabs.length === 3, 'new 新建标签页成功（共 3 个）', stC.tabs.length);
    check(tabC && tabC.url === siteBase + '/c' && tabC.title === '原生页面C', 'new 后活动标签为新的 /c 页面', tabC);
    const cTabId = stC.activeId;

    await expectReject('switch 拒绝不存在的合法格式 id', () => native.command(cfg, { action: 'switch', id: 'A'.repeat(32) }), /不存在或已关闭/);
    const stStill = await native.command(cfg, { action: 'status' });
    check(stStill.activeId === cTabId && stStill.tabs.length === 3, '非法/不存在 id 被拒后状态不变');

    const stSwitch = await native.command(cfg, { action: 'switch', id: bTabId });
    check(stSwitch.activeId === bTabId && (stSwitch.tabs.find((t) => t.id === bTabId) || {}).url === siteBase + '/b', 'switch 切换活动标签页到 /b', stSwitch.activeId);
    const stFocus = await native.command(cfg, { action: 'focus', id: tabAId });
    check(stFocus.activeId === tabAId && (stFocus.tabs.find((t) => t.id === tabAId) || {}).url === siteBase + '/a', 'focus 指定 id 切到 /a 并聚焦', stFocus.activeId);
    const visAfter = await b.evaluate('document.visibilityState');
    check(visAfter === 'visible', 'focus 后 /a 页面可见', visAfter);
    const stFocus2 = await native.command(cfg, { action: 'focus' });
    check(stFocus2.open === true && stFocus2.activeId === tabAId, 'focus 无 id 聚焦当前活动标签');

    const stCloseC = await native.command(cfg, { action: 'close', id: cTabId });
    check(stCloseC.open === true && stCloseC.tabs.length === 2 && !stCloseC.tabs.some((t) => t.id === cTabId), 'close 关闭指定标签页 /c', stCloseC.tabs.map((t) => t.url));
    check(stCloseC.activeId === tabAId, '关闭非活动标签后 activeId 不变');
    await expectReject('close 拒绝不存在的标签页 id', () => native.command(cfg, { action: 'close', id: 'B'.repeat(32) }), /不存在或已关闭/);

    /* ---------- 5. 持久化 / 工作台重启复用 / runner 集成 ---------- */
    console.log('\n[5] 持久 profile、工作台重启复用与 runner 集成');
    const persisted = await b.evaluate('({ ls: localStorage.getItem("probe"), ck: document.cookie, href: location.pathname })');
    check(persisted.href === '/a' && persisted.ls === 'native-kept' && String(persisted.ck).includes('natprobe=ok'), '页面写入 localStorage/Cookie 成功', persisted);
    await b.disconnect();
    check(b.alive() === false, 'disconnect 后工作台连接断开');
    check((await probe(nativePort)) === true, 'disconnect 不关闭可见浏览器进程/窗口');
    const b2 = await native.browser(cfg);
    check(b2 !== b && b2.alive() === true && b2.adopted === true, '重新 browser(cfg) 接管已存在的可见窗口（工作台重启复用）', { adopted: b2.adopted, port: b2.port });
    check(b2.port === nativePort && b2.profileDir === nativeProfileDir, '复用同一独立端口与 profile');
    check(b2.targetId === tabAId, '重启复用后仍停在原活动标签页', { before: tabAId, after: b2.targetId });
    const persisted2 = await b2.evaluate('({ ls: localStorage.getItem("probe"), ck: document.cookie })');
    check(persisted2.ls === 'native-kept' && String(persisted2.ck).includes('natprobe=ok'), '重启复用后 localStorage/Cookie 保持', persisted2);
    const cmdAfter = edgeCmdLines(nativePort);
    check(cmdAfter.length === 1, '重启复用未重复拉起第二个浏览器进程', cmdAfter.length);
    const stAfter = await native.command(cfg, { action: 'status' });
    check(stAfter.open === true && stAfter.tabs.length === 2 && stAfter.activeId === tabAId, '复用后 status 列出原有 2 个标签页', stAfter.tabs.map((t) => t.url));

    cfg = Object.assign({}, cfg, { native: true });
    const rb = await runner.ensureBrowser(cfg);
    check(rb && rb.native === true && rb.port === nativePort, 'runner.ensureBrowser(cfg.native) 返回可见专用实例');
    const rstatus = await runner.browserStatus(cfg);
    check(rstatus.open === true && String(rstatus.url).endsWith('/a') && rstatus.title === '原生页面A', 'runner.browserStatus 读取可见窗口当前页', rstatus);
    await runner.closeBrowser();
    check((await probe(nativePort)) === true, 'runner.closeBrowser 在 native 模式只断开连接，不关闭可见窗口');
    const stAfterClose = await native.command(cfg, { action: 'status' });
    check(stAfterClose.open === true && stAfterClose.tabs.length === 2, 'runner.closeBrowser 后仍可 status 复用', stAfterClose.tabs.length);

    /* ---------- 6. 关闭活动标签回退、关闭最后标签与整体关闭 ---------- */
    console.log('\n[6] 关闭活动标签自动回退、关闭最后标签、整体关闭');
    const stCloseA = await native.command(cfg, { action: 'close', id: tabAId });
    check(stCloseA.open === true && stCloseA.tabs.length === 1 && stCloseA.tabs[0].id === bTabId, 'close 关闭活动标签 /a 后自动回退到剩余标签 /b', stCloseA);
    check(stCloseA.activeId === bTabId, '回退后 activeId 指向剩余标签页', stCloseA.activeId);
    const stCloseLast = await native.command(cfg, { action: 'close', id: bTabId });
    check(stCloseLast.open === false && stCloseLast.tabs.length === 0 && stCloseLast.activeId === '', 'close 关闭最后一个标签后浏览器退出', stCloseLast);
    check(await waitDown(nativePort, 3000), '关闭最后标签后调试端口关闭');
    check((await native.command(cfg, { action: 'status' })).open === false, '关闭后 status 不重启浏览器且返回关闭状态');
    check((await probe(nativePort)) === false, 'status 之后端口仍未监听');

    const stReopen = await native.command(cfg, { action: 'open', url: siteBase + '/c' });
    check(stReopen.open === true && (stReopen.tabs.find((t) => t.id === stReopen.activeId) || {}).url === siteBase + '/c', '再次 open 可重新拉起可见窗口', stReopen.tabs.map((t) => t.url));
    const stCloseAll = await native.command(cfg, { action: 'close' });
    check(stCloseAll.open === false && stCloseAll.tabs.length === 0 && stCloseAll.activeId === '', 'close 无 id 关闭整个专用浏览器实例', stCloseAll);
    check(await waitDown(nativePort, 3000), '整体关闭后调试端口关闭');

    /* ---------- 7. 旧无头默认回归 ---------- */
    console.log('\n[7] 旧无头模式默认行为回归（独立临时 profile + 随机端口）');
    headlessBrowser = new EdgeBrowser({ edgePath: findEdge(null), profileDir: headlessProfileDir, debugPort: headlessPort });
    await headlessBrowser.start();
    check(headlessBrowser.native === false && headlessBrowser.port === headlessPort && headlessBrowser.port !== 9341, '旧模式未启用 native，端口保持配置值');
    const headlessCmd = edgeCmdLines(headlessPort);
    check(headlessCmd.length === 1 && /--headless=new/.test(headlessCmd[0] || ''), '旧模式仍使用 --headless=new', (headlessCmd[0] || '').slice(0, 120));
    check(!!(await headlessBrowser.currentPageInfo()), '旧模式页面信息接口可用');
    await headlessBrowser.close();
    headlessBrowser = null;
    check(await waitDown(headlessPort, 2500), '旧模式浏览器正常关闭');
  } catch (e) {
    failed += 1;
    console.log('  [FAIL] 测试过程异常：' + String((e && e.stack) || e));
  } finally {
    try { await native.command(cfg, { action: 'close' }); } catch (e) { /* ignore */ }
    if (headlessBrowser) { try { await headlessBrowser.close(); } catch (e) { /* ignore */ } }
    try { await runner.closeBrowser(); } catch (e) { /* ignore */ }
    try { await new Promise((r) => siteSrv.close(r)); } catch (e) { /* ignore */ }
    killEdgeByProfile(tmpDir);
    await sleep(600);
    try { killEdgeByProfile(tmpDir); } catch (e) { /* ignore */ }
    for (let i = 0; i < 8; i++) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); break; } catch (e) { await sleep(400); }
    }
    console.log('\n' + (failed ? ('失败 ' + failed + ' 项') : '全部通过'));
    process.exitCode = failed ? 1 : 0;
  }
})();
