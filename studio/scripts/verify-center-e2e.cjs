// 隔离端到端验证：/api/autoop/v2（center router + planner-v2 + engine-v2 + actions-v2）
// 真实无头 Edge + 本地随机端口 mock 站；不触碰真实服务/数据/生产调试端口/模型/发布。
// 运行：node scripts/verify-center-e2e.cjs
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
function check(ok, label, detail) {
  if (ok) { passed += 1; console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}

/* ---------- 最小 PNG / xlsx 生成 ---------- */
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function makePng(w, h, r, g, b) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
async function makeXlsx(rows) {
  const JSZip = require('jszip');
  const zip = new JSZip();
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const col = (i) => String.fromCharCode(65 + i);
  const sheetRows = rows.map((row, ri) => '<row r="' + (ri + 1) + '">' + row.map((v, ci) =>
    '<c r="' + col(ci) + (ri + 1) + '" t="inlineStr"><is><t>' + esc(v) + '</t></is></c>').join('') + '</row>').join('');
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    + '</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>');
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
    + '</Relationships>');
  zip.file('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + sheetRows + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

/* ---------- 隔离数据目录与端口（必须在 require center 之前） ---------- */
const DATA = fs.mkdtempSync(path.join(ROOT, 'test-center-e2e-'));
process.env.STUDIO_DATA_DIR = DATA;

const PNG_BUF = makePng(16, 16, 30, 140, 220);
const LOOKUP = { A100: '稳健成长A|1.2345', B200: '优选价值B|2.3456', C300: '均衡配置C|3.4567' };

function localIso(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/* ---------- mock 站页面 ---------- */
const FORM_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>表单提交测试</title>
<style>body{margin:0;padding:16px 20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;color:#16202e;width:900px}
label{display:block;margin:8px 0}input,select,textarea{height:32px;border:1px solid #bbb;border-radius:6px;padding:0 8px;font-size:14px;box-sizing:border-box;width:320px}
button{height:32px;padding:0 16px;border:1px solid #bbb;border-radius:6px;background:#f5f5f5;cursor:pointer;font-size:14px}#receipt{margin-top:10px;color:#1a7f37}</style></head><body>
<h1>基金观点提交</h1>
<label>标题 <input id="title" type="text" placeholder="请输入标题"></label>
<label>备注 <textarea id="note" placeholder="请输入备注"></textarea></label>
<label>份额 <select id="share"><option value="">请选择</option><option>A类</option><option>C类</option></select></label>
<button id="submitBtn" type="button">提交发布</button>
<div id="receipt"></div>
<script>
document.getElementById('submitBtn').addEventListener('click', function(){
  var payload = { title: document.getElementById('title').value, note: document.getElementById('note').value, share: document.getElementById('share').value };
  fetch('/api/form', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(payload) })
    .then(function(r){ return r.json(); })
    .then(function(res){ document.getElementById('receipt').textContent = res.ok ? '提交成功' : '提交失败'; });
});
</script></body></html>`;

const ARTICLE_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>社区文章发布测试</title>
<style>body{margin:0;padding:16px 20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;color:#16202e;width:980px}
input{height:32px;border:1px solid #bbb;border-radius:6px;padding:0 8px;font-size:14px;box-sizing:border-box;width:560px}
#editor{min-height:130px;width:600px;border:1px solid #bbb;border-radius:6px;padding:8px;margin-top:6px}
ul#topics{list-style:none;margin:8px 0;padding:4px;border:1px solid #ccc;width:260px;border-radius:6px}
ul#topics li{padding:5px 8px;cursor:pointer;border-radius:4px}ul#topics li[aria-selected="true"]{background:#e6f0ff}
button{height:32px;padding:0 16px;border:1px solid #bbb;border-radius:6px;background:#f5f5f5;cursor:pointer;font-size:14px}#articleReceipt{margin-top:10px;color:#1a7f37}</style></head><body>
<h1>社区文章发布</h1>
<label>文章标题 <input id="articleTitle" type="text" placeholder="请输入文章标题"></label>
<div id="editor" contenteditable="true" aria-label="正文"></div>
<div>关联话题</div>
<ul id="topics"><li role="option">市场解读</li><li role="option">基金定投</li><li role="option">投资策略</li><li role="option">风险提示</li></ul>
<div id="chosen">未选择</div>
<button id="publishBtn" type="button">提交发布</button>
<div id="articleReceipt"></div>
<script>
document.querySelectorAll('#topics li').forEach(function(li){
  li.addEventListener('click', function(){
    document.querySelectorAll('#topics li').forEach(function(x){ x.setAttribute('aria-selected','false'); });
    li.setAttribute('aria-selected','true');
    document.getElementById('chosen').textContent = '已选择：' + li.textContent.trim();
  });
});
document.getElementById('publishBtn').addEventListener('click', function(){
  var payload = {
    title: document.getElementById('articleTitle').value,
    html: document.getElementById('editor').innerHTML,
    text: document.getElementById('editor').innerText,
    topic: document.getElementById('chosen').textContent
  };
  fetch('/api/article', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(payload) })
    .then(function(r){ return r.json(); })
    .then(function(res){ document.getElementById('articleReceipt').textContent = res.ok ? '文章发布成功' : '发布失败'; });
});
</script></body></html>`;

const REPORT_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>日期报表测试</title>
<style>body{margin:0;padding:16px 20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;color:#16202e;width:900px}
input{height:32px;border:1px solid #bbb;border-radius:6px;padding:0 8px;font-size:14px;box-sizing:border-box;width:180px}
button{height:32px;padding:0 16px;border:1px solid #bbb;border-radius:6px;background:#f5f5f5;cursor:pointer;font-size:14px}
a.btn{display:inline-block;height:32px;line-height:32px;padding:0 14px;border:1px solid #bbb;border-radius:6px;background:#eef4ff;color:#16202e;text-decoration:none}</style></head><body>
<h1>日期报表</h1>
<label>报表日期 <input id="reportDate" type="text" placeholder="YYYY-MM-DD"></label>
<button id="queryBtn" type="button">查询</button>
<span id="queryState"></span>
<p><a id="dlLink" class="btn" href="#">下载报表</a></p>
<div id="reportRows"></div>
<script>
document.getElementById('queryBtn').addEventListener('click', function(){
  var d = document.getElementById('reportDate').value.trim();
  document.getElementById('queryState').textContent = '查询完成';
  document.getElementById('dlLink').setAttribute('href', '/download/report?date=' + encodeURIComponent(d));
  document.getElementById('reportRows').textContent = '报表日期：' + d;
});
</script></body></html>`;

const LOOKUP_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>Excel逐行查询测试</title>
<style>body{margin:0;padding:16px 20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;color:#16202e;width:900px}
input{height:32px;border:1px solid #bbb;border-radius:6px;padding:0 8px;font-size:14px;box-sizing:border-box;width:320px}
button{height:32px;padding:0 16px;border:1px solid #bbb;border-radius:6px;background:#f5f5f5;cursor:pointer;font-size:14px}
#answer{margin-top:8px;padding:6px;border:1px solid #eee;min-height:20px}#status{margin-top:6px;color:#555}</style></head><body>
<h1>Excel 逐行查询</h1>
<label>代码 <input id="code" type="text" placeholder="请输入代码"></label>
<button id="queryBtn" type="button">查询</button>
<div id="status"></div>
<div id="answer"></div>
<label>备忘 <input id="memo" type="text" placeholder="备忘"></label>
<script>
document.getElementById('queryBtn').addEventListener('click', function(){
  var code = document.getElementById('code').value.trim();
  document.getElementById('status').textContent = '查询中';
  fetch('/api/lookup?code=' + encodeURIComponent(code))
    .then(function(r){ return r.json(); })
    .then(function(d){
      document.getElementById('answer').textContent = d.ok ? d.value : '未找到';
      document.getElementById('status').textContent = '查询完成';
    })
    .catch(function(){ document.getElementById('status').textContent = '查询失败'; });
});
</script></body></html>`;

/* ---------- 主流程 ---------- */
(async () => {
  const DEBUG_PORT = await freePort();
  if (DEBUG_PORT === 9341) throw new Error('拒绝使用默认调试端口 9341');
  process.env.AUTOOP_DEBUG_PORT = String(DEBUG_PORT);
  const PROFILE = path.join(DATA, 'edge-profile');
  let centerMount = null;
  let runner = null;
  let server = null;
  let mockSrv = null;
  let mainBase = '';

  // mock 站状态
  const state = { forms: [], articles: [], downloads: [], lookups: [] };

  try {
    console.log('== 0. 隔离环境（STUDIO_DATA_DIR 工作区临时目录 + 随机端口 + 随机调试端口） ==');
    check(path.resolve(DATA).startsWith(path.resolve(ROOT) + path.sep) && !path.basename(DATA).startsWith('.'), 'STUDIO_DATA_DIR 位于工作区内且非点开头', path.basename(DATA));
    check(Number.isInteger(DEBUG_PORT) && DEBUG_PORT >= 1024 && DEBUG_PORT !== 9341, 'AUTOOP_DEBUG_PORT 为随机独占端口', DEBUG_PORT);

    // ---- 本地 mock 站 ----
    const MOCK_PORT = await freePort();
    const MOCK_ORIGIN = 'http://127.0.0.1:' + MOCK_PORT;
    const csvFor = (d) => '日期,新增,规模\n' + d + ',12,345\n';
    mockSrv = http.createServer((rq, rs) => {
      const u = new URL(rq.url || '/', MOCK_ORIGIN);
      const send = (code, type, body) => { rs.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); rs.end(body); };
      if (rq.method === 'GET') {
        if (u.pathname === '/form') return send(200, 'text/html; charset=utf-8', FORM_HTML);
        if (u.pathname === '/article') return send(200, 'text/html; charset=utf-8', ARTICLE_HTML);
        if (u.pathname === '/report') return send(200, 'text/html; charset=utf-8', REPORT_HTML);
        if (u.pathname === '/lookup') return send(200, 'text/html; charset=utf-8', LOOKUP_HTML);
        if (u.pathname === '/asset.png') {
          rs.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_BUF.length, 'Cache-Control': 'no-store' });
          return rs.end(PNG_BUF);
        }
        if (u.pathname === '/download/report') {
          const date = u.searchParams.get('date') || '';
          state.downloads.push({ date });
          const body = Buffer.from(csvFor(date), 'utf8');
          rs.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="report.csv"',
            'Content-Length': body.length,
            'Cache-Control': 'no-store',
          });
          return rs.end(body);
        }
        if (u.pathname === '/api/lookup') {
          const code = u.searchParams.get('code') || '';
          state.lookups.push(code);
          const value = LOOKUP[code];
          return send(200, 'application/json; charset=utf-8', JSON.stringify(value ? { ok: true, value } : { ok: false }));
        }
        return send(404, 'text/plain; charset=utf-8', 'not found');
      }
      if (rq.method === 'POST' && (u.pathname === '/api/form' || u.pathname === '/api/article')) {
        const chunks = [];
        rq.on('data', (c) => chunks.push(c));
        rq.on('end', () => {
          let body = {};
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { body = {}; }
          if (u.pathname === '/api/form') {
            state.forms.push(body);
            return send(200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, id: state.forms.length }));
          }
          state.articles.push(body);
          return send(200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, id: state.articles.length }));
        });
        return;
      }
      return send(404, 'text/plain; charset=utf-8', 'not found');
    });
    await new Promise((res, rej) => { mockSrv.once('error', rej); mockSrv.listen(MOCK_PORT, '127.0.0.1', res); });

    // ---- 隔离主服务：现有 Express center router 挂到 /api/autoop/v2 ----
    const express = require(path.join(ROOT, 'node_modules', 'express'));
    centerMount = require(path.join(ROOT, 'lib', 'autoop', 'center'));
    runner = require(path.join(ROOT, 'lib', 'autoop', 'runner'));
    const runtimeConfig = () => ({ profileDir: PROFILE, debugPort: DEBUG_PORT });
    const mounted = centerMount(runtimeConfig, () => false);
    const app = express();
    app.use(express.json({ limit: '32mb' }));
    app.use('/api/autoop/v2', mounted.router);
    const MAIN_PORT = await freePort();
    mainBase = 'http://127.0.0.1:' + MAIN_PORT;
    server = http.createServer(app);
    await new Promise((res, rej) => { server.once('error', rej); server.listen(MAIN_PORT, '127.0.0.1', res); });

    const req = (method, route, body) => new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {};
      const r = http.request({ host: '127.0.0.1', port: MAIN_PORT, path: route, method, headers, timeout: 60000 }, (res) => {
        const ch = [];
        res.on('data', (c) => ch.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(ch);
          let json = null;
          try { json = JSON.parse(buf.toString('utf8')); } catch (e) { json = null; }
          resolve({ status: res.statusCode, headers: res.headers, buf, json, text: buf.toString('utf8') });
        });
      });
      r.on('error', reject);
      r.on('timeout', () => r.destroy(new Error('timeout ' + method + ' ' + route)));
      if (payload) r.write(payload);
      r.end();
    });
    const post = (action, body) => req('POST', '/api/autoop/v2/' + action, body);

    async function saveTask(task) {
      const r = await post('save', { task });
      if (!r.json || !r.json.ok) throw new Error('保存任务失败：' + r.text.slice(0, 300));
      return r.json.task;
    }
    async function runAndApprove(taskId, opts, conf) {
      const body = Object.assign({ id: taskId, mode: 'background' }, opts || {});
      const started = await post('run', body);
      if (!started.json || !started.json.ok) throw new Error('run 启动失败：' + started.text.slice(0, 300));
      const runId = started.json.run.id;
      const approvals = [];
      const deadline = Date.now() + ((conf && conf.timeoutMs) || 120000);
      for (;;) {
        const st = await post('status', { id: runId });
        if (!st.json || !st.json.ok) throw new Error('status 失败：' + st.text.slice(0, 300));
        const run = st.json.run;
        if (run.status === 'confirm') {
          if (conf && typeof conf.onApprove === 'function') await conf.onApprove(run, approvals.length+1);
          const ctrl = await post('control', { id: runId, action: 'approve', nonce: run.nonce });
          if (!ctrl.json || !ctrl.json.ok) throw new Error('approve 失败：' + ctrl.text.slice(0, 300));
          approvals.push({ stepIndex: run.index, label: run.message, nonce: run.nonce });

          await sleep(250);
          continue;
        }
        if (run.status === 'paused') {
          // 暂停的运行仍占用执行引擎：显式 stop 释放浏览器锁，便于后续场景继续验证
          const stopped = await post('control', { id: runId, action: 'stop' });
          const finalRun = stopped.json && stopped.json.ok ? stopped.json.run : run;
          return { id: runId, run: Object.assign({}, run, { stoppedAfterPause: finalRun.status === 'stopped' }), approvals };
        }
        if (run.status === 'done' || run.status === 'stopped' || run.status === 'error') {
          return { id: runId, run, approvals };
        }
        if (Date.now() > deadline) {
          try { await post('control', { id: runId, action: 'stop' }); } catch (e) { /* ignore */ }
          return { id: runId, run, approvals, timeout: true };
        }
        await sleep(250);
      }
    }
    const resultValue = (run, row, field) => {
      const hit = (run.results || []).find((x) => Number(x.row) === Number(row) && x.field === field);
      return hit ? hit.value : undefined;
    };

    /* ============ A. A+C 两轮不同输入（含表单填写、A+C 预览展开、提交确认门禁） ============ */
    console.log('== A. A+C 两轮不同输入 ==');
    const formTask = await saveTask({
      name: '表单提交 A+C 两轮',
      description: '填写标题、备注、份额并提交',
      url: MOCK_ORIGIN + '/form',
      params: [
        { key: 'title', label: '标题', source: 'input', required: true },
        { key: 'note', label: '备注', source: 'input', required: true },

      ],
      steps: [
        { action: 'type', label: '填写标题', selector: '#title', value: '{{title}}' },
        { action: 'type', label: '填写备注', selector: '#note', value: '{{note}}' },
        { action: 'select', label: '选择份额', selector: '#share', value: '{{currentShare}}类' },
        { action: 'submit', label: '提交发布', selector: '#submitBtn', verify: '提交成功' },
      ],
    });
    check(!!formTask.id && formTask.version === 1, '任务 A 通过 POST /save 保存', formTask.id);

    const valuesA = { title: 'A类份额周报-第一轮', note: '第一轮备注', share: 'A类' };
    const valuesC = { title: 'C类份额周报-第二轮', note: '第二轮备注', share: 'C类' };
    const pv = await post('preview', { id: formTask.id, values: valuesA, shareClass: 'A+C' });
    check(pv.json && pv.json.ok, 'preview(shareClass=A+C) 返回计划', pv.json ? pv.json.plan && pv.json.plan.summary : pv.text.slice(0, 200));
    const pvSteps = (pv.json && pv.json.plan && pv.json.plan.steps) || [];
    check(pvSteps.length === 8 && pvSteps.slice(0, 4).every((s) => s.shareClass === 'A') && pvSteps.slice(4).every((s) => s.shareClass === 'C'),
      'A+C 预览展开为 A、C 两轮各 4 步（先 A 后 C）', pvSteps.map((s) => s.shareClass + ':' + s.action));

    const stale=await post('run',{id:formTask.id,values:valuesC,shareClass:'A+C',digest:pv.json.plan.digest});
    check(!stale.json.ok&&stale.json.error.includes('重新预览'),'预览后换材料拒绝使用旧计划');
    let formsAtConfirm1 = -1;
    const r1 = await runAndApprove(formTask.id, { values: valuesA, shareClass: 'A' }, {
      onApprove: async () => { formsAtConfirm1 = state.forms.length; },
    });
    check(r1.run.status === 'done' && r1.run.index === 4, '第一轮（A）执行完成 4 步', { status: r1.run.status, index: r1.run.index, message: r1.run.message });
    check(r1.approvals.length === 1 && r1.approvals[0].stepIndex === 3, '第一轮 submit 前暂停确认且批准 1 次', r1.approvals);
    check(formsAtConfirm1 === 0, '确认前未发出提交请求（门禁生效）', { formsBeforeApprove: formsAtConfirm1 });
    check(state.forms.length === 1 && state.forms[0].title === valuesA.title && state.forms[0].note === valuesA.note && state.forms[0].share === valuesA.share,
      '第一轮页面提交内容与输入一致', state.forms[0]);

    let formsAtConfirm2 = -1;
    const r2 = await runAndApprove(formTask.id, { values: valuesC, shareClass: 'C' }, {
      onApprove: async () => { formsAtConfirm2 = state.forms.length; },
    });
    check(r2.run.status === 'done' && r2.run.index === 4, '第二轮（C）执行完成 4 步', { status: r2.run.status, index: r2.run.index, message: r2.run.message });
    check(r2.approvals.length === 1 && formsAtConfirm2 === 1, '第二轮提交前确认门禁生效（未重复提交第一轮）', { approvals: r2.approvals.length, formsBeforeApprove: formsAtConfirm2 });
    check(state.forms.length === 2 && state.forms[1].title === valuesC.title && state.forms[1].note === valuesC.note && state.forms[1].share === valuesC.share,
      '第二轮页面提交内容与第一轮不同', state.forms[1]);
    check(r1.id !== r2.id, '两轮运行记录互相独立', [r1.id, r2.id]);
    const joined=await runAndApprove(formTask.id,{values:{title:'双份额联测',note:'不复用旧值'},shareClass:'A+C'});
    check(joined.run.status==='done'&&joined.approvals.length===2&&state.forms.length===4&&state.forms[2].share==='A类'&&state.forms[3].share==='C类','同一任务 A+C 连跑，分别确认、分别提交',joined.run.message);
    const duplicate=await saveTask({...formTask,id:undefined,steps:formTask.steps.filter(s=>s.action!=='select')});
    const denied=await post('preview',{id:duplicate.id,values:valuesA,shareClass:'A+C'});
    check(!denied.json.ok&&denied.json.error.includes('重复提交'),'没有份额差异时拦截 A+C 重复提交');

    /* ============ B. 文章标题 + 富文本加粗/图片 + 关联选择 + 提交 ============ */
    console.log('== B. 文章标题 / 富文本加粗与图片 / 关联选择 ==');
    const articleTask = await saveTask({
      name: '社区文章发布',
      description: '填写文章标题、富文本正文（加粗+图片）、选择关联话题并提交',
      url: MOCK_ORIGIN + '/article',
      params: [
        { key: 'title', label: '文章标题', source: 'input', required: true },
        { key: 'boldText', label: '加粗文字', source: 'input', required: true },
        { key: 'imgUrl', label: '配图地址', source: 'input', required: true },
        { key: 'topic', label: '关联话题', source: 'input', required: true },
      ],
      steps: [
        { action: 'type', label: '填写文章标题', selector: '#articleTitle', value: '{{title}}' },
        { action: 'richtext', label: '填写正文富文本', selector: '#editor', value: '<p>本周市场<strong>{{boldText}}</strong>，坚持长期投资。</p><p><img src="{{imgUrl}}" alt="配图"></p>' },
        { action: 'read', label: '读取正文文本', selector: '#editor', field: '正文' },
        { action: 'choose', label: '选择关联话题', optionsSelector: '#topics li', value: '{{topic}}', field: '话题' },
        { action: 'submit', label: '提交发布文章', selector: '#publishBtn', verify: '文章发布成功' },
      ],
    });
    const valuesB = {
      title: '震荡市里的长期主义：12月投资观察',
      boldText: '重点关注',
      imgUrl: MOCK_ORIGIN + '/asset.png',
      topic: '基金定投',
    };
    const rb = await runAndApprove(articleTask.id, { values: valuesB });
    check(rb.run.status === 'done' && rb.run.index === 5, '文章任务执行完成 5 步', { status: rb.run.status, index: rb.run.index, message: rb.run.message });
    check(rb.approvals.length === 1 && rb.approvals[0].stepIndex === 4, '文章提交前经人工确认门禁', rb.approvals);
    check(resultValue(rb.run, 0, '话题') === '基金定投', 'choose 选择结果写入运行结果', resultValue(rb.run, 0, '话题'));
    const richReadBack = String(resultValue(rb.run, 0, '正文') || '');
    check(richReadBack.includes('本周市场重点关注，坚持长期投资。'), '回读正文文本包含完整富文本内容', richReadBack);
    const art = state.articles[0] || {};
    check(state.articles.length === 1 && art.title === valuesB.title, '页面收到的文章标题正确', art.title);
    check(/<strong>重点关注<\/strong>/.test(art.html || ''), '富文本加粗已写入编辑器', art.html);
    check(new RegExp('<img[^>]+src="' + MOCK_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/asset.png"').test(art.html || ''), '富文本图片已写入编辑器', art.html);
    check(/已选择：基金定投/.test(art.topic || ''), '关联选择已生效且随文章提交', art.topic);

    /* ============ C. 日期报表下载 ============ */
    console.log('== C. 日期报表下载（yesterday 来源） ==');
    const reportTask = await saveTask({
      name: '日期报表查询下载',
      description: '按昨天日期查询并下载 CSV 报表',
      url: MOCK_ORIGIN + '/report',
      params: [{ key: 'date', label: '报表日期', source: 'yesterday', required: true }],
      steps: [
        { action: 'type', label: '填写报表日期', selector: '#reportDate', value: '{{date}}' },
        { action: 'click', label: '点击查询', selector: '#queryBtn', identity: '查询', verify: '查询完成' },
        { action: 'download', label: '下载报表', selector: '#dlLink', identity: '下载报表', value: '报表-{{date}}.csv', field: '报表文件' },
      ],
    });
    const rc = await runAndApprove(reportTask.id, {});
    const now = new Date();
    const yesterday = localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    const expectFile = '报表-' + yesterday + '.csv';
    check(rc.run.status === 'done' && rc.run.index === 3, '报表任务执行完成 3 步', { status: rc.run.status, index: rc.run.index, message: rc.run.message });
    check(rc.approvals.length === 0, '报表任务无提交动作、无需确认', rc.approvals.length);
    check(state.downloads.length === 1 && state.downloads[0].date === yesterday, '页面按 yesterday 来源日期查询', state.downloads);
    const fileNames = (rc.run.files || []).map((f) => f.name);
    check(fileNames.includes(expectFile), '运行文件列表登记下载的报表', fileNames);
    const fileEntry = (rc.run.files || []).find((f) => f.name === expectFile);
    if (fileEntry) {
      const dl = await req('GET', fileEntry.url);
      const bodyText = dl.buf.toString('utf8');
      check(dl.status === 200 && bodyText === '日期,新增,规模\n' + yesterday + ',12,345\n', 'GET /api/autoop/v2/files 下载文件内容正确', { status: dl.status, bytes: dl.buf.length });
      check(/attachment/i.test(String(dl.headers['content-disposition'] || '')), '下载响应带 attachment 头', dl.headers['content-disposition']);
    } else {
      check(false, 'GET /api/autoop/v2/files 下载文件内容正确', '未登记报表文件');
    }
    const reportPathValue = resultValue(rc.run, 0, '报表文件');
    check(typeof reportPathValue === 'string' && path.basename(reportPathValue) === expectFile, 'download 步骤结果返回已下载文件路径', reportPathValue);

    /* ============ D. Excel 导入逐行查询并读取 ============ */
    console.log('== D. Excel 导入逐行查询并读取 ==');
    const xlsxRows = [['code', 'name'], ['A100', '稳健成长A'], ['B200', '优选价值B'], ['C300', '均衡配置C']];
    const xlsxBuf = await makeXlsx(xlsxRows);
    const sheetRes = await post('sheet', { base64: xlsxBuf.toString('base64') });
    check(sheetRes.json && sheetRes.json.ok && Array.isArray(sheetRes.json.rows), 'POST /sheet 解析 Excel 成功', sheetRes.json ? sheetRes.json.rows : sheetRes.text.slice(0, 200));
    const rows = (sheetRes.json && sheetRes.json.rows) || [];
    check(rows.length === 3 && rows[0].code === 'A100' && rows[2].name === '均衡配置C', 'Excel 表头转字段、3 行数据就绪', rows);
    const lookupTask = await saveTask({
      name: 'Excel 逐行查询',
      description: '按 Excel 每行代码查询并读取结果',
      url: MOCK_ORIGIN + '/lookup',
      params: [
        { key: 'code', label: '基金代码', source: 'row', required: true },
        { key: 'answer', label: '查询结果', source: 'output', required: true },
      ],
      steps: [
        { action: 'type', label: '填写代码', selector: '#code', value: '{{code}}' },
        { action: 'click', label: '点击查询', selector: '#queryBtn', identity: '查询', verify: '查询完成' },
        { action: 'read', label: '读取查询结果', selector: '#answer', field: 'answer' },
        { action: 'type', label: '写入备忘', selector: '#memo', value: '结果：{{answer}}' },
        { action: 'read', label: '回读备忘', selector: '#memo', field: 'memo' },
      ],
    });
    const rd = await runAndApprove(lookupTask.id, { rows });
    check(rd.run.status === 'done' && rd.run.index === 15, '逐行任务执行完成 3 行 × 5 步', { status: rd.run.status, index: rd.run.index, total: rd.run.total, message: rd.run.message });
    check(rd.approvals.length === 0, '逐行任务无提交动作、无需确认', rd.approvals.length);
    check(JSON.stringify(state.lookups) === JSON.stringify(['A100', 'B200', 'C300']), '按 Excel 行顺序逐行查询', state.lookups);
    const expects = ['稳健成长A|1.2345', '优选价值B|2.3456', '均衡配置C|3.4567'];
    let readOk = true;
    let memoOk = true;
    for (let i = 0; i < expects.length; i++) {
      if (resultValue(rd.run, i, 'answer') !== expects[i]) readOk = false;
      if (resultValue(rd.run, i, 'memo') !== '结果：' + expects[i]) memoOk = false;
    }
    check(readOk, '逐行 read 输出与 mock 查询结果一致', expects.map((e, i) => resultValue(rd.run, i, 'answer')));
    check(memoOk, '后续步骤通过 {{answer}} 引用本行读取结果并回读', { memo: expects.map((e, i) => resultValue(rd.run, i, 'memo')) });
  } catch (e) {
    failed += 1;
    console.log('  [FAIL] 未捕获异常：' + (e && e.stack ? e.stack : e));
  } finally {
    try { if (runner) await runner.closeBrowser(); } catch (e) { /* ignore */ }
    await sleep(800);
    let alive = false;
    try {
      const resp = await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/version');
      alive = resp.ok;
    } catch (e) { alive = false; }
    if (alive) {
      console.log('  [warn] 调试端口仍存活，按隔离 profile 清理本次启动的浏览器进程');
      spawnSync('powershell.exe', ['-NoProfile', '-Command',
        '$p=$env:E2E_PROFILE; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($p) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }'
      ], { env: Object.assign({}, process.env, { E2E_PROFILE: PROFILE }), windowsHide: true, timeout: 15000 });
      await sleep(500);
      try { const resp2 = await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/version'); alive = resp2.ok; } catch (e) { alive = false; }
    }
    check(!alive, '本次启动的无头 Edge 已关闭（调试端口释放）', 'port ' + DEBUG_PORT);
    try { if (server) await new Promise((res) => server.close(res)); } catch (e) { /* ignore */ }
    try { if (mockSrv) await new Promise((res) => mockSrv.close(res)); } catch (e) { /* ignore */ }
    try {
      if (process.env.KEEP_E2E === '1') console.log('  [info] 保留临时目录：' + DATA);
      else fs.rmSync(DATA, { recursive: true, force: true });
    } catch (e) { /* ignore */ }
  }
  console.log('\n结果：通过 ' + passed + ' 项，失败 ' + failed + ' 项');
  if (failed > 0) process.exitCode = 1;
})();
