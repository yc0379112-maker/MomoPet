// 验证：留存底稿底图固定 702px 宽 + 产品矢量图素材（科创默认内置，可按产品更换/恢复，且真实参与渲染）
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const Jimp = require('jimp');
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
function makePng(w, h, r, g, b) { const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } } const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
function req(port, method, route, body, raw, ctype) { return new Promise((resolve, reject) => { const d = body == null ? null : (raw ? body : Buffer.from(JSON.stringify(body))); const headers = d ? { 'Content-Type': ctype || 'application/json', 'Content-Length': d.length } : {}; const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 60000 }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch), headers: res.headers })); }); r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route))); if (d) r.write(d); r.end(); }); }
async function j(port, method, route, body) { const r = await req(port, method, route, body); let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {} return { status: r.status, json: x, text: r.buf.toString('utf8'), buf: r.buf, headers: r.headers }; }

(async () => {
  const DATA = path.join(ROOT, 'chiying-vector-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  const PORT = await freePort();
  let platformDebug = 9400;
  for (let p = 9400; p < 9420; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { platformDebug = p; break; } }
  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  Object.keys(env).forEach((k) => { if (/^ALIYUN_/.test(k)) env[k] = ''; });
  let serverLog = '';
  const SERVER_EXE = process.env.VERIFY_AUTOOP_SERVER_EXE || '';
  const server = spawn(SERVER_EXE || process.execPath, SERVER_EXE ? [] : [path.join(ROOT, 'server.js')], { cwd: SERVER_EXE ? path.dirname(SERVER_EXE) : ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (c) => { serverLog += c.toString('utf8'); });
  server.stderr.on('data', (c) => { serverLog += c.toString('utf8'); });
  let edge = null;
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-400));
    if (!ready) throw new Error('server not ready');

    // 准备两个产品的隔离底稿与索引
    const D1 = '科创-12-11', D2 = '博道久航-12-17';
    fs.mkdirSync(path.join(DATA, 'chiying', 'drafts'), { recursive: true });
    const now = '2026-12-17 01:00';
    const d1 = { id: D1, product: '科创', productName: '科创', date: '2026-12-11', dateKey: '2026-12-11', dateLabel: '12月11日', title: '留存配置底稿-科创', filename: '科创底稿.docx', importedAt: now, updatedAt: now, sections: [
      { key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '科创 12 月投资观察' }] },
      { key: 'summary', label: '简要说明', heading: '简要说明', blocks: [{ type: 'text', text: '震荡市里如何布局科创？' }] },
      { key: 'floor1', label: '楼层一', heading: '近况分析', blocks: [{ type: 'text', text: '近期科创板块波动加大，长期机会仍在。' }] },
      { key: 'floor2', label: '楼层二', heading: '后市展望', blocks: [{ type: 'text', text: '从估值角度看，配置价值逐步显现。' }] },
      { key: 'tags', label: '页面四角文案', heading: '左侧上方文案', blocks: [{ type: 'text', text: '长期投资、科技成长' }] },
      { key: 'risk', label: '风险提示', heading: '风险提示', blocks: [{ type: 'text', text: '基金有风险，投资须谨慎。' }] },
    ], warnings: [] };
    const d2 = { id: D2, product: '博道久航混合', productName: '博道久航混合', date: '2026-12-17', dateKey: '2026-12-17', dateLabel: '12月17日', title: '留存配置底稿-久航', filename: '久航底稿.docx', importedAt: now, updatedAt: now, sections: [
      { key: 'floor1', label: '楼层一', heading: '近况分析', blocks: [{ type: 'text', text: '博道久航混合近况分析内容。' }] },
    ], warnings: [] };
    fs.writeFileSync(path.join(DATA, 'chiying', 'drafts', D1 + '.json'), JSON.stringify(d1, null, 2));
    fs.writeFileSync(path.join(DATA, 'chiying', 'drafts', D2 + '.json'), JSON.stringify(d2, null, 2));
    const idx = { version: 1, drafts: [d1, d2].map((d) => ({ id: d.id, product: d.product, productName: d.productName, date: d.date, dateLabel: d.dateLabel, title: d.title, filename: d.filename, sections: d.sections.length, images: 0, hasBaseImage: false, baseImageAt: '', importedAt: now, updatedAt: now })) };
    fs.writeFileSync(path.join(DATA, 'chiying', 'index.json'), JSON.stringify(idx, null, 2));

    // 打开主页面（做持营 > 留存底稿库）
    process.env.VFLAB_DEBUG_PORT = String(platformDebug);
    edge = new EdgeBrowser({ profileDir: path.join(DATA, 'platform-edge') });
    await edge.start();
    await sleep(400);
    await edge.navigate('http://127.0.0.1:' + PORT + '/');
    let cardReady = false;
    for (let i = 0; i < 120; i++) {
      try { const ok = await edge.evaluate("!!document.querySelector('[data-cy=\"科创-12-11\"]')"); if (ok) { cardReady = true; break; } } catch (e) {}
      await sleep(300);
    }
    check(cardReady, '首页留存底稿库加载并显示科创底稿卡片');
    if (!cardReady) throw new Error('chiying UI not ready');
    await edge.evaluate("document.querySelector('[data-cy=\"科创-12-11\"]').click(); true");
    let detailReady = false, vecUi = null;
    for (let i = 0; i < 80; i++) {
      try {
        vecUi = JSON.parse(await edge.evaluate("JSON.stringify((function(){var q=function(id){return document.getElementById(id);};var box=q('cyVectorBox');return {hasBox:!!box,text:box?box.textContent.replace(/\\s+/g,' ').trim():'',thumb:(box&&box.querySelector('.cy-vec-thumb')?box.querySelector('.cy-vec-thumb').getAttribute('src'):''),uploadLabel:(box&&box.querySelector('.cy-vec-upload')?box.querySelector('.cy-vec-upload').textContent:''),hasReset:!!q('cyVectorReset'),hasGen:!!q('cyDetailBaseImage')};})())"));
        if (vecUi && vecUi.hasBox && vecUi.hasGen && vecUi.thumb) { detailReady = true; break; }
      } catch (e) {}
      await sleep(300);
    }
    check(detailReady, '底稿详情显示产品矢量图区域', vecUi);
    check(vecUi && String(vecUi.text).indexOf('科创') >= 0 && String(vecUi.text).indexOf('科创默认') >= 0 && String(vecUi.text).indexOf('p_023901.png') >= 0, '科创底稿默认使用内置矢量图（p_023901.png · 科创默认）', vecUi && vecUi.text);
    check(vecUi && String(vecUi.thumb).indexOf('/api/chiying/vector/p_023901/image') >= 0 && String(vecUi.uploadLabel).indexOf('更换矢量图') >= 0, '矢量图缩略图与「更换矢量图」按钮正常', vecUi && { thumb: vecUi.thumb, upload: vecUi.uploadLabel });

    const builtinAsset = fs.readFileSync(path.join(ROOT, 'assets', 'chiying-vectors', 'kechuang.png'));
    const vi1 = await j(PORT, 'GET', '/api/chiying/vector/resolve?draftId=' + encodeURIComponent(D1));
    check(vi1.status === 200 && vi1.json.ok && vi1.json.key === 'p_023901' && vi1.json.vector && vi1.json.vector.builtin === true, '取得科创产品矢量图信息', vi1.json);
    const img1 = await req(PORT, 'GET', vi1.json.vector.url);
    check(img1.status === 200 && String(img1.headers['content-type']).indexOf('image/png') === 0 && img1.buf.equals(builtinAsset), '内置矢量图文件字节与附件一致', { bytes: img1.buf.length, asset: builtinAsset.length });

    console.log('== 生成底图（固定 702px + 默认矢量图） ==');
    await edge.evaluate("document.getElementById('cyDetailBaseImage').click(); true");
    let draftAfter = null;
    for (let i = 0; i < 100; i++) {
      const r = await j(PORT, 'GET', '/api/chiying/' + encodeURIComponent(D1));
      draftAfter = r.json && r.json.draft;
      if (draftAfter && draftAfter.baseImage && draftAfter.baseImage.file) break;
      await sleep(500);
    }
    check(!!(draftAfter && draftAfter.baseImage), '点击「生成底图」后底图已保存', draftAfter && draftAfter.baseImage && { width: draftAfter.baseImage.width, height: draftAfter.baseImage.height, outW: draftAfter.baseImage.outW });
    check(draftAfter && draftAfter.baseImage.width === 702 && draftAfter.baseImage.outW === 702, '底图宽度固定为 702px（元数据）', draftAfter && { width: draftAfter.baseImage.width, outW: draftAfter.baseImage.outW });
    const pngRes = await req(PORT, 'GET', '/api/chiying/' + encodeURIComponent(D1) + '/baseimage');
    const pngW = pngRes.buf.readUInt32BE(16), pngH = pngRes.buf.readUInt32BE(20);
    check(pngRes.status === 200 && pngW === 702 && pngH > 200, '底图 PNG 实际像素宽度为 702px', { width: pngW, height: pngH, bytes: pngRes.buf.length });
    const img = await Jimp.read(pngRes.buf);
    let nonWhite = 0, blueish = 0;
    const topH = Math.min(78, img.bitmap.height);
    for (let y = 0; y < topH; y++) for (let x = 0; x < img.bitmap.width; x++) {
      const c = Jimp.intToRGBA(img.getPixelColor(x, y));
      if (c.r < 245 || c.g < 245 || c.b < 245) nonWhite += 1;
      if (c.b > c.r + 20) blueish += 1;
    }
    check(nonWhite > 500 && blueish > 100, '底图顶部已绘制默认矢量图（非空白且含蓝色图形像素）', { nonWhite, blueish, topH });
    const uiAfter = await edge.evaluate("JSON.stringify((function(){var p=document.getElementById('cyBaseImgPreview');var t=document.querySelector('#cyBaseImgBox .cy-baseimg-head span');return {hasImg:!!p,text:t?t.textContent:''};})())").then(JSON.parse);
    check(uiAfter.hasImg && String(uiAfter.text).indexOf('702') >= 0, '底稿详情预览显示 702px 尺寸', uiAfter.text.slice(0, 100));

    console.log('== 更换产品矢量图并验证参与渲染 ==');
    const redPng = makePng(60, 40, 220, 30, 30);
    const up = await j(PORT, 'POST', '/api/chiying/vector', { draftId: D1, filename: 'red.png', dataBase64: 'data:image/png;base64,' + redPng.toString('base64') });
    check(up.status === 200 && up.json.ok && up.json.vector && up.json.vector.builtin === false && up.json.vector.key === 'p_023901', '上传更换科创产品矢量图成功', up.json && up.json.vector);
    const gen2 = await edge.evaluate("(async()=>{const r=await fetch('/api/chiying/'+encodeURIComponent('科创-12-11'));const d=await r.json();const out=await window.BaseImage.generateAndSave(d.draft);return JSON.stringify({w:out.render.width,h:out.render.height,outW:out.render.outW,vector:out.render.vector,width2:out.baseImage.width,outW2:out.baseImage.outW});})()");
    const g2 = JSON.parse(gen2);
    check(g2.w === 702 && g2.outW === 702 && g2.width2 === 702 && g2.outW2 === 702, '更换矢量图后重新渲染底图仍为 702px', g2);
    check(g2.vector && g2.vector.key === 'p_023901' && g2.vector.fileName === 'p_023901.png', '渲染结果携带已更换的矢量图信息', g2.vector);
    const png2 = await req(PORT, 'GET', '/api/chiying/' + encodeURIComponent(D1) + '/baseimage');
    const img2 = await Jimp.read(png2.buf);
    let redish = 0;
    for (let y = 0; y < Math.min(80, img2.bitmap.height); y++) for (let x = 0; x < img2.bitmap.width; x++) {
      const c = Jimp.intToRGBA(img2.getPixelColor(x, y));
      if (c.r > 160 && c.g < 100 && c.b < 100) redish += 1;
    }
    check(img2.bitmap.width === 702 && redish > 500, '更换后的红色矢量图实际绘制到底图顶部', { width: img2.bitmap.width, redish });

    const D2Info = await j(PORT, 'GET', '/api/chiying/' + encodeURIComponent(D2));
    check(D2Info.status === 200 && D2Info.json.vector && D2Info.json.vector.key && D2Info.json.vector.vector === null, '其他产品（博道久航混合）默认没有矢量图，互不影响', D2Info.json.vector);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#00aa00"/></svg>';
    const up2 = await j(PORT, 'POST', '/api/chiying/vector', { draftId: D2, filename: 'custom.svg', dataBase64: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') });
    check(up2.status === 200 && up2.json.ok && up2.json.vector && up2.json.vector.ext === 'svg', '其他产品可上传自己的 SVG 矢量图', up2.json && up2.json.vector);
    const svgImg = await req(PORT, 'GET', up2.json.vector.url);
    check(svgImg.status === 200 && String(svgImg.headers['content-type']).indexOf('image/svg+xml') === 0 && svgImg.buf.toString('utf8').indexOf('<svg') >= 0, 'SVG 矢量图接口按 image/svg+xml 返回');
    const viAfter2 = await j(PORT, 'GET', '/api/chiying/vector/resolve?draftId=' + encodeURIComponent(D1));
    check(viAfter2.json && viAfter2.json.vector && viAfter2.json.vector.builtin === false && viAfter2.json.vector.ext === 'png', '给其他产品上传矢量图不影响科创产品', viAfter2.json && viAfter2.json.vector);
    const d2Gen = await edge.evaluate("(async()=>{const r=await fetch('/api/chiying/'+encodeURIComponent('博道久航-12-17'));const d=await r.json();const out=await window.BaseImage.generate(d.draft);return JSON.stringify({w:out.width,outW:out.outW,vector:out.vector});})()");
    const g3 = JSON.parse(d2Gen);
    check(g3.w === 702 && g3.vector && g3.vector.fileName === 'p_008318.svg', '其他产品底图同样 702px 且使用其自己的 SVG 矢量图', g3);

    console.log('== 恢复科创默认矢量图与非法上传 ==');
    const reset = await j(PORT, 'DELETE', '/api/chiying/vector', { draftId: D1 });
    check(reset.status === 200 && reset.json.ok && reset.json.vector && reset.json.vector.builtin === true, '删除自定义后科创自动恢复内置默认矢量图', reset.json && reset.json.vector);
    const img3 = await req(PORT, 'GET', reset.json.vector.url);
    check(img3.status === 200 && img3.buf.equals(builtinAsset), '恢复后的内置矢量图与附件字节一致');
    const bad = await j(PORT, 'POST', '/api/chiying/vector', { draftId: D1, filename: 'x.txt', dataBase64: Buffer.from('not an image').toString('base64') });
    check(bad.status === 400 && bad.json && String(bad.json.error).indexOf('仅支持') >= 0, '非图片文件被拒绝', bad.json);
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
  } finally {
    try { if (edge) await edge.close(); } catch (e) {}
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(700);
    try { if (server.exitCode === null) server.kill(); } catch (e) {}
    await sleep(500);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
