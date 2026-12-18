// 验证：留存底稿上传解析保留加粗/字体颜色，并在底稿详情和渲染底图(702px)中还原
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const Jimp = require('jimp');
const { Document, Packer, Paragraph, TextRun } = require('docx');
const ROOT = path.join(__dirname, '..');
const CY = require(path.join(ROOT, 'lib', 'chiying'));
const { EdgeBrowser } = require(path.join(ROOT, 'video-flow-lab', 'lib', 'cdp.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) {
  if (ok) console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）'));
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
function freePort() { return new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
function makePng(w, h, r, g, b) { const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } } const crc32 = (buf) => { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }; const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const t = Buffer.from(type, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0); return Buffer.concat([len, t, data, crc]); }; const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
function req(port, method, route, body) { return new Promise((resolve, reject) => { const d = body == null ? null : Buffer.from(JSON.stringify(body)); const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: d ? { 'Content-Type': 'application/json', 'Content-Length': d.length } : {}, timeout: 60000 }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch), headers: res.headers })); }); r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route))); if (d) r.write(d); r.end(); }); }
async function j(port, method, route, body) { const r = await req(port, method, route, body); let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {} return { status: r.status, json: x, text: r.buf.toString('utf8'), buf: r.buf }; }
function findBlock(sections, textPart) { for (const s of sections || []) for (const b of s.blocks || []) if (b.type === 'text' && String(b.text || '').indexOf(textPart) >= 0) return b; return null; }

(async () => {
  console.log('== 1. 解析单元测试：同一段落内普通/加粗/红色/红粗 ==');
  const doc = new Document({ sections: [{ children: [
    new Paragraph({ children: [new TextRun('留存配置底稿-测试')] }),
    new Paragraph({ children: [new TextRun('楼层一')] }),
    new Paragraph({ children: [new TextRun('近况分析 测试标题？')] }),
    new Paragraph({ children: [
      new TextRun('普通文字'),
      new TextRun({ text: '加粗文字', bold: true }),
      new TextRun({ text: '红色文字', color: 'C00000' }),
      new TextRun({ text: '红粗文字', bold: true, color: 'C00000' }),
    ] }),
  ] }] });
  const synthBuf = await Packer.toBuffer(doc);
  const synthParsed = await CY.parseDocxBuffer(synthBuf);
  const synthBlock = findBlock(synthParsed.sections, '普通文字加粗文字');
  check(!!synthBlock && synthBlock.text === '普通文字加粗文字红色文字红粗文字', '合成 docx 解析保留完整文本', synthBlock && synthBlock.text);
  const sv = (synthBlock && synthBlock.runs) || [];
  check(sv.length === 4, '同一段落拆成 4 个格式片段', sv);
  check(sv[0] && sv[0].text === '普通文字' && !sv[0].bold && !sv[0].color, '普通文字不带格式');
  check(sv[1] && sv[1].text === '加粗文字' && sv[1].bold === true && !sv[1].color, '加粗文字保留 bold', sv[1]);
  check(sv[2] && sv[2].text === '红色文字' && sv[2].color === '#C00000' && !sv[2].bold, '红色文字保留 color=#C00000', sv[2]);
  check(sv[3] && sv[3].text === '红粗文字' && sv[3].bold === true && sv[3].color === '#C00000', '红粗文字同时保留 bold+color', sv[3]);

  console.log('== 2. 真实样例底稿「留存配置底稿-中证1000.docx」解析格式 ==');
  const samplePath = path.join(ROOT, '留存配置底稿-中证1000.docx');
  const sampleBuf = fs.readFileSync(samplePath);
  const sampleParsed = await CY.parseDocxBuffer(sampleBuf);
  const boldBlock = findBlock(sampleParsed.sections, '1）小盘风格前期交易拥挤');
  check(!!boldBlock && Array.isArray(boldBlock.runs) && boldBlock.runs[0].bold === true && boldBlock.runs[0].color === '#1A1A1A', '样例：小标题保留加粗+深色 #1A1A1A', boldBlock && boldBlock.runs && boldBlock.runs[0]);
  const grayBlock = findBlock(sampleParsed.sections, '小盘风格短期超跌');
  check(!!grayBlock && grayBlock.runs && grayBlock.runs[0].color === '#333333', '样例：简要说明保留字体颜色 #333333', grayBlock && grayBlock.runs && grayBlock.runs[0]);

  console.log('== 3. 隔离服务：上传导入保存 runs + 页面详情/底图还原 ==');
  const DATA = path.join(ROOT, 'chiying-rich-it-' + Date.now());
  fs.mkdirSync(DATA, { recursive: true });
  const PORT = await freePort();
  let platformDebug = 9420;
  for (let p = 9420; p < 9440; p++) { const busy = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(true)); s.listen(p, '127.0.0.1', () => s.close(() => res(false))); }); if (!busy) { platformDebug = p; break; } }
  const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
  Object.keys(env).forEach((k) => { if (/^ALIYUN_/.test(k)) env[k] = ''; });
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout.on('data', (c) => { serverLog += c.toString('utf8'); });
  server.stderr.on('data', (c) => { serverLog += c.toString('utf8'); });
  let edge = null;
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : serverLog.slice(-300));
    if (!ready) throw new Error('server not ready');

    const imp = await j(PORT, 'POST', '/api/chiying/import', { filename: '留存配置底稿-中证1000.docx', dataBase64: 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,' + sampleBuf.toString('base64') });
    check(imp.status === 200 && imp.json && imp.json.ok && imp.json.draft, 'POST /api/chiying/import 上传样例底稿成功', imp.json && imp.json.draft && imp.json.draft.id);
    const uploaded = imp.json.draft;
    const savedFile = path.join(DATA, 'chiying', 'drafts', uploaded.id + '.json');
    const saved = JSON.parse(fs.readFileSync(savedFile, 'utf8'));
    const savedBold = findBlock(saved.sections, '1）小盘风格前期交易拥挤');
    check(!!savedBold && savedBold.runs && savedBold.runs[0].bold === true && savedBold.runs[0].color === '#1A1A1A', '导入后底稿 JSON 真实现保存加粗与颜色 runs', savedBold && savedBold.runs && savedBold.runs[0]);

    // 再放一份颜色更鲜艳的底稿用于验证底图真实像素
    const richId = 'rich-color-draft';
    const now = '2026-12-17 09:30';
    const richDraft = {
      id: richId, product: '科创', productName: '科创', date: '2026-12-17', dateKey: '2026-12-17', dateLabel: '12月17日', title: '富文本底图测试底稿', filename: 'rich.docx', importedAt: now, updatedAt: now,
      sections: [
        { key: 'summary', label: '简要说明', heading: '简要说明', blocks: [{ type: 'text', text: '普通文字加粗文字红色文字红粗文字', runs: [
          { text: '普通文字' }, { text: '加粗文字', bold: true }, { text: '红色文字', color: '#C00000' }, { text: '红粗文字', bold: true, color: '#C00000' }
        ] }] },
        { key: 'sec1', label: '近况分析', heading: '近况分析 富文本测试标题？', blocks: [{ type: 'text', text: '普通文字加粗文字红色文字红粗文字', runs: [
          { text: '普通文字' }, { text: '加粗文字', bold: true }, { text: '红色文字', color: '#C00000' }, { text: '红粗文字', bold: true, color: '#C00000' }
        ] }] },
      ],
      warnings: [],
    };
    fs.writeFileSync(path.join(DATA, 'chiying', 'drafts', richId + '.json'), JSON.stringify(richDraft, null, 2));
    const idx = JSON.parse(fs.readFileSync(path.join(DATA, 'chiying', 'index.json'), 'utf8'));
    idx.drafts.push({ id: richId, product: '科创', productName: '科创', date: '2026-12-17', dateLabel: '12月17日', title: richDraft.title, filename: 'rich.docx', sections: 2, images: 0, hasBaseImage: false, baseImageAt: '', importedAt: now, updatedAt: now });
    fs.writeFileSync(path.join(DATA, 'chiying', 'index.json'), JSON.stringify(idx, null, 2));

    process.env.VFLAB_DEBUG_PORT = String(platformDebug);
    edge = new EdgeBrowser({ profileDir: path.join(DATA, 'platform-edge') });
    await edge.start();
    await sleep(400);
    await edge.navigate('http://127.0.0.1:' + PORT + '/');
    let cardReady = false;
    for (let i = 0; i < 120; i++) { try { const ok = await edge.evaluate("!!document.querySelector('[data-cy=\"rich-color-draft\"]')"); if (ok) { cardReady = true; break; } } catch (e) {} await sleep(300); }
    check(cardReady, '首页留存底稿库显示富文本测试底稿');
    await edge.evaluate("document.querySelector('[data-cy=\"rich-color-draft\"]').click(); true");
    let detail = null;
    for (let i = 0; i < 80; i++) {
      try {
        detail = JSON.parse(await edge.evaluate("JSON.stringify((function(){var p=document.querySelector('#cyDetail .fb-txt');if(!p)return null;var spans=[...p.querySelectorAll('span')].map(function(s){var cs=getComputedStyle(s);return {t:s.textContent,color:cs.color,weight:cs.fontWeight,css:s.getAttribute('style')};});return {text:p.textContent,spans:spans,hasGen:!!document.getElementById('cyDetailBaseImage')};})())"));
        if (detail && detail.spans && detail.spans.length >= 3) break;
      } catch (e) {}
      await sleep(300);
    }
    check(!!detail && detail.text.indexOf('普通文字加粗文字红色文字红粗文字') >= 0, '底稿详情正文富文本挂载成功', detail && detail.text);
    const sp = (detail && detail.spans) || [];
    const sBold = sp.find((x) => x.t === '加粗文字');
    const sRed = sp.find((x) => x.t === '红色文字');
    const sRedBold = sp.find((x) => x.t === '红粗文字');
    check(!!sBold && sBold.weight === '700', '底稿详情：加粗文字为 700 粗体', sBold);
    check(!!sRed && sRed.color === 'rgb(192, 0, 0)' && sRed.weight !== '700', '底稿详情：红色文字颜色 #C00000 还原', sRed);
    check(!!sRedBold && sRedBold.color === 'rgb(192, 0, 0)' && sRedBold.weight === '700', '底稿详情：红粗文字同时还原颜色与加粗', sRedBold);

    // 拦截 html2canvas 读取底图渲染 DOM 的富文本样式，再继续正常渲染
    await edge.evaluate("(function(){if(window.__richHooked)return true;var orig=window.html2canvas;window.__richCapture=null;window.__richHooked=true;window.html2canvas=function(el,opts){try{window.__richCapture=[].slice.call(el.querySelectorAll('[data-baseimage-rich] span')).map(function(s){var cs=getComputedStyle(s);return {t:s.textContent,color:cs.color,weight:cs.fontWeight};});}catch(e){}return orig.call(window,el,opts);};return true;})()");
    await edge.evaluate("document.getElementById('cyDetailBaseImage').click(); true");
    let savedRich = null;
    for (let i = 0; i < 100; i++) { const r = await j(PORT, 'GET', '/api/chiying/' + encodeURIComponent(richId)); savedRich = r.json && r.json.draft; if (savedRich && savedRich.baseImage && savedRich.baseImage.file) break; await sleep(500); }
    check(!!(savedRich && savedRich.baseImage), '富文本底稿生成底图并保存', savedRich && savedRich.baseImage && { width: savedRich.baseImage.width, height: savedRich.baseImage.height });
    check(savedRich && savedRich.baseImage.width === 702, '底图宽度仍为 702px', savedRich && savedRich.baseImage.width);
    const cap = await edge.evaluate("JSON.stringify(window.__richCapture||[])").then(JSON.parse);
    const cBold = cap.find((x) => x.t === '加粗文字');
    const cRed = cap.find((x) => x.t === '红色文字');
    const cRedBold = cap.find((x) => x.t === '红粗文字');
    check(!!cBold && cBold.weight === '700', '底图渲染 DOM：加粗文字为 700 粗体', cBold);
    check(!!cRed && cRed.color === 'rgb(192, 0, 0)', '底图渲染 DOM：红色文字颜色 #C00000', cRed);
    check(!!cRedBold && cRedBold.color === 'rgb(192, 0, 0)' && cRedBold.weight === '700', '底图渲染 DOM：红粗文字同时保留颜色与加粗', cRedBold);
    const pngRes = await req(PORT, 'GET', '/api/chiying/' + encodeURIComponent(richId) + '/baseimage');
    const img = await Jimp.read(pngRes.buf);
    let redPixels = 0;
    for (let y = 0; y < img.bitmap.height; y++) for (let x = 0; x < img.bitmap.width; x++) {
      const c = Jimp.intToRGBA(img.getPixelColor(x, y));
      if (c.r > 140 && c.g < 90 && c.b < 90) redPixels += 1;
    }
    check(img.bitmap.width === 702 && redPixels > 50, '底图 PNG 中实际出现红色文字像素且宽 702px', { width: img.bitmap.width, height: img.bitmap.height, redPixels });
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
  } finally {
    try { if (edge) await edge.close(); } catch (e) {}
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(600);
    try { if (server.exitCode === null) server.kill(); } catch (e) {}
    await sleep(400);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
