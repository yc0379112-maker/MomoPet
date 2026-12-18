// 验证：社区文章 Word 导入保留样式/图片 + 自动操作选择社区文章（列表/详情/图片接口/启动校验/任务材料）
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { Document, Packer, Paragraph, TextRun, ImageRun } = require('docx');
const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'tmp-community-rich-it-' + Date.now());
fs.mkdirSync(DATA, { recursive: true });
process.env.STUDIO_DATA_DIR = DATA;
const CM = require(path.join(ROOT, 'lib', 'community.js'));
const agent = require(path.join(ROOT, 'lib', 'autoop', 'agent.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, label, detail) {
  if (ok) console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）'));
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
function freePort() { return new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
function req(port, method, route, body, raw, ctype) {
  return new Promise((resolve, reject) => {
    const d = body == null ? null : (raw ? body : Buffer.from(JSON.stringify(body)));
    const headers = d ? { 'Content-Type': ctype || 'application/json', 'Content-Length': d.length } : {};
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers, timeout: 30000 }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(ch) }));
    });
    r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route)));
    if (d) r.write(d); r.end();
  });
}
async function j(port, method, route, body, raw, ctype) {
  const r = await req(port, method, route, body, raw, ctype);
  let x = null; try { x = JSON.parse(r.buf.toString('utf8')); } catch (e) {}
  return { status: r.status, json: x, text: r.buf.toString('utf8'), buf: r.buf };
}
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const t = Buffer.from(type, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0); return Buffer.concat([len, t, data, crc]); }
function makePng(w, h, r, g, b) { const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } } const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }

(async () => {
  let server = null;
  try {
    console.log('== 1. 社区文章 docx 导入：保留样式与图片 ==');
    const png = makePng(120, 80, 200, 30, 30);
    const doc = new Document({ sections: [{ children: [
      new Paragraph({ children: [new TextRun('社区文章测试标题 12.17')] }),
      new Paragraph({ style: 'Normal', children: [
        new TextRun('普通文字'),
        new TextRun({ text: '加粗文字', bold: true }),
        new TextRun({ text: '红色文字', color: 'C00000' }),
        new TextRun({ text: '红粗文字', bold: true, color: 'C00000' }),
      ] }),
      new Paragraph({ children: [new TextRun('含图片段落：')] }),
      new Paragraph({ children: [new ImageRun({ type: 'png', data: png, transformation: { width: 120, height: 80 } })] }),
      new Paragraph({ children: [new TextRun('结尾段落')] }),
    ] }] });
    const buf = await Packer.toBuffer(doc);
    const col = CM.createColumn({ name: '社区测试栏目' });
    const imported = await CM.importArticle({ dataBase64: buf.toString('base64'), filename: '社区文章测试 12.17.docx', columnId: col.id, title: '' });
    const art = imported.article || {};
    check(/社区文章测试标题/.test(art.title || ''), '标题自动取正文首行', art.title);
    check(Array.isArray(art.blocks) && art.blocks.length >= 4, '保存结构化 blocks（段落/图片按顺序）', (art.blocks || []).length);
    const styledBlock = (art.blocks || []).find((b) => b && b.type !== 'image' && String(b.text || '').indexOf('普通文字加粗文字') >= 0);
    const runs = styledBlock && Array.isArray(styledBlock.runs) ? styledBlock.runs : [];
    check(runs.some((r) => r && r.bold && !r.color && String(r.text || '').indexOf('加粗') >= 0), '保留加粗 run', runs);
    check(runs.some((r) => r && !r.bold && String(r.color || '').toUpperCase() === '#C00000' && String(r.text || '').indexOf('红色') >= 0), '保留字体颜色 run', runs);
    check(runs.some((r) => r && r.bold && String(r.color || '').toUpperCase() === '#C00000'), '保留加粗+颜色 run', runs);
    check(Array.isArray(art.images) && art.images.length === 1, '保存 Word 里的图片', art.images);
    const imgFile = art.images && art.images[0] ? CM.articleImageFile(art.id, art.images[0].file) : '';
    check(imgFile && fs.existsSync(imgFile) && fs.statSync(imgFile).size > 100, '图片文件落盘', imgFile ? fs.statSync(imgFile).size : 0);
    check(String(art.html || '').indexOf('<img') >= 0 && /font-weight:700/.test(art.html || '') && /color:#C00000/i.test(art.html || ''), '生成含样式与图片的 HTML', String(art.html || '').slice(0, 180));
    const pub = CM.articlePublishContent(art);
    check(pub.title === art.title && pub.bodyText.indexOf('社区文章测试标题') < 0 && pub.bodyText.indexOf('结尾段落') >= 0, '发布正文剔除标题并保留正文', { title: pub.title, bodyText: pub.bodyText.slice(0, 80) });
    check(pub.imageCount === 1 && String(pub.bodyHtml || '').indexOf('<img') >= 0 && pub.styledParagraphCount >= 1, '发布正文 HTML 含样式与图片顺序', { imageCount: pub.imageCount, styled: pub.styledParagraphCount });
    const idx = CM.listArticles().find((a) => a.id === art.id);
    check(idx && idx.imageCount === 1 && idx.hasRich, '文章索引记录图片数与含样式标记', idx);

    console.log('== 2. 自动操作 AI 任务按社区文章生成材料与流程变量 ==');
    const flow = { name: '社区发布测试', variables: [{ key: 'title', label: '标题' }, { key: 'content', label: '正文' }], steps: [{ action: 'type', label: '填写标题', target: { text: '标题', selector: '#title' }, value: '{{title}}' }, { action: 'type', label: '填写正文', target: { text: '正文', selector: '#body' }, value: '{{content}}' }] };
    const run = { contentType: 'community', articleId: art.id, draftId: art.id, shareClass: '' };
    const vals = agent.flowVariableValues(flow, null, null, run);
    check(vals.title === pub.title && vals.content === pub.bodyText, '流程变量按社区文章标题/正文解析', { title: vals.title, content: String(vals.content || '').slice(0, 40) });
    const guide = agent.buildFlowGuide(flow, run, null, null);
    check(guide.indexOf(pub.title) >= 0 && guide.indexOf('结尾段落') >= 0, '流程指引使用社区文章内容', guide.match(/标题：[^\n]+/) && guide.match(/标题：[^\n]+/)[0]);

    const fakeA = { run: { contentType: 'community', articleId: art.id, draftId: art.id, shareClass: '', passIndex: 0 }, batch: { passes: [{}] }, runtime: { flow }, pageInfo: { url: 'https://example.com/community/new', title: '发布社区文章' }, startUrl: '', communityImages: [{ path: 'C:/ws/image_1.png', name: 'img-1.png' }] };
    const taskText = agent.buildTask(fakeA, 'fill', 'C:/ws', '', false);
    check(taskText.indexOf('【社区文章】') >= 0 && taskText.indexOf(pub.title) >= 0 && taskText.indexOf(pub.bodyText.split('\n')[0]) >= 0, 'AI 任务包含社区文章标题与正文', '');
    check(/font-weight:700/.test(taskText) && /color:#C00000/i.test(taskText) && /<img/.test(taskText), 'AI 任务包含富文本样式 HTML 与图片标签', '');
    check(taskText.indexOf('C:/ws/image_1.png') >= 0 && taskText.indexOf('【社区文章填写要求】') === -1, 'AI 任务给出工作区图片路径', '');
    check(taskText.indexOf('社区文章') >= 0 && taskText.indexOf('不要点击最终提交') >= 0, '社区文章任务保留不提交规则', '');
    console.log('== 3. 接口与启动校验（隔离服务） ==');
    const PORT = await freePort();
    const env = Object.assign({}, process.env, { STUDIO_DATA_DIR: DATA, PORT: String(PORT), STUDIO_NO_BROWSER: '1', STUDIO_CLOUD_FROM_ENV: '1', STUDIO_API_BASE: '', STUDIO_TOKEN: '' });
    let log = '';
    const SERVER_EXE = process.env.VERIFY_AUTOOP_SERVER_EXE || '';
    server = spawn(SERVER_EXE || process.execPath, SERVER_EXE ? [] : [path.join(ROOT, 'server.js')], { cwd: SERVER_EXE ? path.dirname(SERVER_EXE) : ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', (c) => { log += c.toString('utf8'); });
    server.stderr.on('data', (c) => { log += c.toString('utf8'); });
    let ready = false;
    for (let i = 0; i < 200; i++) { try { const r = await req(PORT, 'GET', '/api/settings'); if (r.status === 200) { ready = true; break; } } catch (e) {} await sleep(250); }
    check(ready, '隔离主服务启动', ready ? '' : log.slice(-300));
    if (ready) {
      const list = await j(PORT, 'GET', '/api/autoop/community');
      check(list.status === 200 && list.json && list.json.ok && (list.json.articles || []).some((a) => a.id === art.id && a.imageCount === 1), 'GET /api/autoop/community 返回社区文章与图片数', list.json && list.json.articles && list.json.articles.slice(0, 2));
      const det = await j(PORT, 'GET', '/api/autoop/community/' + encodeURIComponent(art.id));
      check(det.status === 200 && det.json && det.json.article && det.json.article.publish && det.json.article.publish.imageCount === 1 && /<img/.test(det.json.article.publish.bodyHtml || ''), 'GET /api/autoop/community/:id 返回发布正文与图片信息', det.json && det.json.article && det.json.article.publish && { imageCount: det.json.article.publish.imageCount, styled: det.json.article.publish.styledParagraphCount });
      const imgResp = await req(PORT, 'GET', '/api/community/articles/' + encodeURIComponent(art.id) + '/image/' + encodeURIComponent(art.images[0].file));
      check(imgResp.status === 200 && imgResp.buf.length > 100 && imgResp.buf[0] === 0x89 && imgResp.buf[1] === 0x50, '社区文章图片可通过接口访问', { status: imgResp.status, bytes: imgResp.buf.length });
      const bad = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { contentType: 'community', articleId: 'art-not-exist', flowId: '' });
      check(bad.status === 404 && bad.json && /社区文章不存在/.test(bad.json.error || ''), '不存在社区文章返回 404', bad.status + ' ' + (bad.json && bad.json.error));
      const noBrowser = await j(PORT, 'POST', '/api/autoop/runs/ai-from-draft', { contentType: 'community', articleId: art.id, flowId: '' });
      check(noBrowser.status === 400 && noBrowser.json && /内嵌浏览器/.test(noBrowser.json.error || ''), '社区文章通过校验后因未打开内嵌浏览器被拦截（不要求底图/产品）', noBrowser.status + ' ' + (noBrowser.json && noBrowser.json.error));
    }

    console.log('== 4. 前端入口静态检查 ==');
    const html = fs.readFileSync(path.join(ROOT, 'public', 'autoop', 'index.html'), 'utf8');
    const appjs = fs.readFileSync(path.join(ROOT, 'public', 'autoop', 'app.js'), 'utf8');
    check(html.includes('id="publishContentType"') && html.includes('value="community"') && html.includes('id="communityArticleSelect"'), '发布面板有「发布内容：留存底稿/社区文章」与社区文章下拉', '');
    check(appjs.includes("contentType: 'community'") && appjs.includes("api('/community')") && appjs.includes('社区文章已选'), '前端已接入社区文章加载与发布任务', '');
    const commFront = fs.readFileSync(path.join(ROOT, 'public', 'community.js'), 'utf8');
    check(commFront.includes('cm-rich-body') && commFront.includes('保留样式与图片'), '社区文章详情支持富文本+图片展示与上传说明', '');
  } catch (e) {
    check(false, 'FATAL', String(e && e.stack || e).slice(0, 1200));
  } finally {
    try { await req(PORT, 'POST', '/api/shutdown'); } catch (e) {}
    await sleep(600);
    try { if (server && server.exitCode === null) server.kill(); } catch (e) {}
    await sleep(300);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
    console.log(failed ? ('\nFAILED (' + failed + ')') : '\nALL CHECKS PASSED');
    process.exit(failed ? 1 : 0);
  }
})();
