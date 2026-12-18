// 隔离验证：business choose 暂停/人工选择（engine-v2 + actions-v2）
// 仅在本机 127.0.0.1 随机端口 + 工作区 .tmp 临时目录 + 独立 Edge profile + 独立 STUDIO_DATA_DIR 下运行。
// 不读取生产数据、不联网调用模型、不打包。
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(ROOT, '.tmp', 'verify-business-choice-' + Date.now());
fs.mkdirSync(TMP, { recursive: true });
process.env.STUDIO_DATA_DIR = path.join(TMP, 'studio-data');

const { EdgeBrowser } = require(path.join(ROOT, 'lib', 'autoop', 'cdp.js'));
const engine = require(path.join(ROOT, 'lib', 'autoop', 'engine-v2.js'));
const actions = require(path.join(ROOT, 'lib', 'autoop', 'actions-v2.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(ok, label, detail) {
  if (ok) { passed += 1; console.log('  [ok] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
  else { failed += 1; console.log('  [FAIL] ' + label + (detail === undefined ? '' : '（' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + '）')); }
}
async function expectReject(promise, re, label) {
  let err = null;
  try { await promise; } catch (e) { err = e; }
  check(!!err && re.test(String((err && err.message) || '')), label, err ? err.message : '未抛错');
  return err;
}
function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }

const LONG_TEXT = '超长候选'.repeat(25); // 100 字，超过 80 字上限
const MANY_ITEMS = Array.from({ length: 45 }, (_, i) => '选项' + String(i + 1).padStart(2, '0')).concat([LONG_TEXT]);

function pageHtml(title, withLists) {
  const opts = [['A', 'A类份额', ''], ['B', 'B类份额', ''], ['C', 'C类份额', ''], ['', '禁用项', 'disabled aria-disabled="true"'], ['', '隐藏项', 'class="hidden"'], ['D1', '重复项', ''], ['D2', '重复项', ''], ['', '确认发布', 'class="sensitive"'], ['L', LONG_TEXT, '']]
    .map(([v, t, a]) => '<li role="option"' + (v ? ' data-v="' + v + '"' : '') + (a ? ' ' + a : '') + '>' + esc(t) + '</li>').join('');
  const many = MANY_ITEMS.map((t) => '<li role="option">' + esc(t) + '</li>').join('');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${esc(title)}</title>
<style>
body{margin:0;padding:16px 20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;color:#16202e;background:#fff;width:1000px}
ul{list-style:none;margin:4px 0;padding:4px;border:1px solid #ccc;width:320px;border-radius:6px}
li{padding:5px 8px;cursor:pointer;border-radius:4px}
li:hover{background:#eef}
.hidden{display:none}
button{height:32px;padding:0 14px;border:1px solid #bbb;border-radius:6px;background:#f5f5f5;cursor:pointer;font-size:14px}
</style></head><body>
<h1 id="title">${esc(title)}</h1>
${withLists ? '<ul id="opts">' + opts + '</ul><ul id="many">' + many + '</ul>' : '<div id="plain">当前页面：' + esc(title) + '</div>'}
<div id="chooseState">未选择</div>
<div class="row"><button id="submitBtn" type="button">提交发布</button></div>
<div id="receipt"></div>
<script>
window.__clicks = { choose: 0 };
window.__bad = 0;
window.__chosen = [];
window.__submitted = 0;
function bindList(sel){
  document.querySelectorAll(sel).forEach(function(li){
    li.addEventListener('click', function(){
      window.__clicks.choose++;
      if(li.classList.contains('sensitive')) window.__bad++;
      var t = (li.innerText || li.textContent || '').trim();
      window.__chosen.push(t);
      document.getElementById('chooseState').textContent = '已选择：' + t;
    });
  });
}
bindList('#opts li');
bindList('#many li');
document.getElementById('submitBtn').addEventListener('click', function(){
  window.__submitted++;
  document.getElementById('receipt').textContent = '提交成功';
});
</script>
</body></html>`;
}

function runPageHtml(withLists) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>业务选择回归</title>
<style>
body{margin:0;padding:16px 20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;color:#16202e;background:#fff;width:1000px}
ul{list-style:none;margin:4px 0;padding:4px;border:1px solid #ccc;width:320px;border-radius:6px}
li{padding:5px 8px;cursor:pointer;border-radius:4px}
.hidden{display:none}
button{height:32px;padding:0 14px;border:1px solid #bbb;border-radius:6px;background:#f5f5f5;cursor:pointer;font-size:14px}
</style></head><body>
<h1>业务选择回归页</h1>
${withLists ? pageLists() : '<div id="plain">无选项占位</div>'}
<div id="chooseState">未选择</div>
<div class="row"><button id="submitBtn" type="button">提交发布</button></div>
<div id="receipt"></div>
<script>
window.__clicks = { choose: 0 };
window.__bad = 0;
window.__chosen = [];
window.__submitted = 0;
document.querySelectorAll('#opts li').forEach(function(li){
  li.addEventListener('click', function(){
    window.__clicks.choose++;
    if(li.classList.contains('sensitive')) window.__bad++;
    var t = (li.innerText || li.textContent || '').trim();
    window.__chosen.push(t);
    document.getElementById('chooseState').textContent = '已选择：' + t;
  });
});
document.getElementById('submitBtn').addEventListener('click', function(){
  window.__submitted++;
  document.getElementById('receipt').textContent = '提交成功';
});
</script>
</body></html>`;
}
function pageLists() {
  const opts = [['A', 'A类份额', ''], ['B', 'B类份额', ''], ['C', 'C类份额', ''], ['', '禁用项', 'disabled aria-disabled="true"'], ['', '隐藏项', 'class="hidden"'], ['D1', '重复项', ''], ['D2', '重复项', ''], ['', '确认发布', 'class="sensitive"'], ['L', LONG_TEXT, '']]
    .map(([v, t, a]) => '<li role="option"' + (v ? ' data-v="' + v + '"' : '') + (a ? ' ' + a : '') + '>' + esc(t) + '</li>').join('');
  const many = MANY_ITEMS.map((t) => '<li role="option">' + esc(t) + '</li>').join('');
  return '<ul id="opts">' + opts + '</ul><ul id="many">' + many + '</ul>';
}

(async () => {
  const PROFILE = path.join(TMP, 'edge-profile');
  fs.mkdirSync(PROFILE, { recursive: true });
  const SITE_PORT = await freePort();
  const DEBUG_PORT = await freePort();
  const server = http.createServer((rq, rs) => {
    const u = (rq.url || '').split('?')[0];
    if (u === '/form') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); rs.end(runPageHtml(true)); return; }
    if (u === '/other') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); rs.end(pageHtml('其他页面', false)); return; }
    rs.writeHead(404); rs.end('not found');
  });
  await new Promise((res, rej) => { server.once('error', rej); server.listen(SITE_PORT, '127.0.0.1', res); });
  const URL = 'http://127.0.0.1:' + SITE_PORT + '/form';
  const OTHER_URL = 'http://127.0.0.1:' + SITE_PORT + '/other';

  let browser = null;
  let decideCalls = [];
  let decideImpl = async () => { throw new Error('产品或身份字段禁止推测，请提供精确值'); };
  try {
    browser = new EdgeBrowser({ profileDir: PROFILE, debugPort: DEBUG_PORT });
    await browser.start();
    await browser.navigate(URL);
    await sleep(300);

    let navCount = 0;
    const origNavigate = browser.navigate.bind(browser);
    browser.navigate = async (target) => { navCount += 1; return origNavigate(target); };

    const deps = {
      browser: async () => browser,
      locked: () => false,
      actions,
      decide: async (list, step, run) => {
        decideCalls.push({ list: list.slice(), label: step.label, action: step.action, value: step.value });
        return decideImpl(list, step, run);
      },
    };
    const e = engine.create(deps);
    const task = { id: 'biz-choose', name: '业务选择回归', url: URL, version: 1 };
    const mkStep = (o) => Object.assign({ entry: URL, action: 'choose' }, o);
    const startRun = (steps, extra) => e.start(async () => Object.assign({ task, steps, mode: 'native' }, extra || {}));
    async function settle(id, ms) {
      const end = Date.now() + (ms || 8000);
      for (;;) {
        const r = e.status(id);
        if (r.status !== 'running') return r;
        if (Date.now() > end) throw new Error('等待运行暂停/结束超时：' + r.status + ' ' + r.message);
        await sleep(40);
      }
    }
    async function stopIfOpen(id) {
      try {
        const r = e.status(id);
        if (!['done', 'stopped', 'error'].includes(r.status)) e.control({ id, action: 'stop' });
      } catch (err) { /* ignore */ }
    }
    const pageState = () => browser.evaluate('({clicks:window.__clicks.choose,bad:window.__bad,chosen:window.__chosen.slice(),submitted:window.__submitted,receipt:(document.getElementById("receipt")||{}).textContent||""})');
    const resetPage = async () => { await origNavigate(URL); await sleep(200); };

    console.log('== 1. 匹配失败：发送动作前暂停并暴露安全候选 / publicRun 字段 ==');
    let st = await pageState();
    let run = await startRun([
      mkStep({ label: '选择份额', optionsSelector: '#opts li', value: '不存在的份额', field: '份额', rowIndex: 0, shareClass: 'A' }),
      mkStep({ label: '选择第二项', optionsSelector: '#opts li', value: 'B类份额', field: '第二项', rowIndex: 1, shareClass: 'C' }),
    ]);
    let r = await settle(run.id);
    check(r.status === 'paused' && r.index === 0, '匹配失败进入 paused 且停在第 1 步', { status: r.status, index: r.index });
    check(Array.isArray(r.choices) && JSON.stringify(r.choices) === JSON.stringify(['A类份额', 'B类份额', 'C类份额']),
      'choices 仅含精确唯一、非敏感、长度受限的可见候选（排除重复/禁用/隐藏/敏感/超长）', r.choices);
    check(/没有与「不存在的份额」精确匹配/.test(r.message), '暂停消息说明未精确匹配', r.message);
    st = await pageState();
    check(st.clicks === 0 && st.chosen.length === 0, '暂停前未发送实际选择动作', st);
    check(r.steps[0].action === 'choose' && r.steps[0].rowIndex === 0 && r.steps[0].shareClass === 'A' && r.steps[0].status === 'paused',
      'publicRun.steps 补充 action/rowIndex/shareClass', r.steps[0]);
    check(r.steps[1].action === 'choose' && r.steps[1].rowIndex === 1 && r.steps[1].shareClass === 'C' && r.steps[1].status === 'pending',
      '待执行步骤同样带 action/rowIndex/shareClass', r.steps[1]);
    await stopIfOpen(run.id);

    console.log('== 2. 候选数量与长度限制 ==');
    await resetPage();
    run = await startRun([mkStep({ label: '选择大量项', optionsSelector: '#many li', manualChoice: true, field: '大列表' })]);
    r = await settle(run.id);
    check(r.status === 'paused' && r.choices.length === actions.MAX_CHOICES && actions.MAX_CHOICES === 40, '候选数量限制为 ' + actions.MAX_CHOICES, r.choices.length);
    check(r.choices.every((x) => typeof x === 'string' && x.length <= actions.CHOICE_TEXT_MAX), '候选文本长度不超过 ' + actions.CHOICE_TEXT_MAX, r.choices[0]);
    check(r.choices[0] === '选项01' && r.choices[r.choices.length - 1] === '选项40' && !r.choices.includes(LONG_TEXT), '超长候选项被排除且按页面顺序截取', [r.choices[0], r.choices[r.choices.length - 1]]);
    st = await pageState();
    check(st.clicks === 0, '大量候选暂停时无点击', st.clicks);
    await stopIfOpen(run.id);

    console.log('== 3. AI 无法判断（含产品/份额禁止猜测）：暂停后人工 pick 精确选择 ==');
    await resetPage();
    decideCalls = [];
    decideImpl = async () => { throw new Error('产品或身份字段禁止推测，请提供精确值'); };
    run = await startRun([mkStep({ label: '选择产品份额', optionsSelector: '#opts li', field: '份额', rowIndex: 0, shareClass: 'A' })]);
    r = await settle(run.id);
    check(r.status === 'paused' && r.index === 0, 'AI 拒绝/无法判断时暂停等待人工选择', { status: r.status, index: r.index });
    check(decideCalls.length === 1 && decideCalls[0].list.includes('A类份额') && !decideCalls[0].list.includes('隐藏项'), 'AI 仅收到可见可选项', decideCalls[0] && decideCalls[0].list);
    check(JSON.stringify(r.choices) === JSON.stringify(['A类份额', 'B类份额', 'C类份额']), 'AI 无法判断时同样暴露安全候选', r.choices);
    check(/无法自动判断/.test(r.message), '暂停消息说明无法自动判断', r.message);
    st = await pageState();
    check(st.clicks === 0, '未猜测、未自动点击', st.clicks);
    e.control({ id: run.id, action: 'pick', choice: 'C类份额' });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 1, 'pick 后精确选择并完成该步', { status: r.status, index: r.index, message: r.message });
    check(st.clicks === 1 && JSON.stringify(st.chosen) === JSON.stringify(['C类份额']), '页面实际只选择用户所选 C类份额', st);
    check(r.results.some((x) => x.field === '份额' && x.value === 'C类份额'), 'choose 结果记录所选文本', r.results);
    check(Array.isArray(r.choices) && r.choices.length === 0, '完成后不再暴露旧候选', r.choices);

    console.log('== 4. manualChoice=true 且无 value：不调用 AI，直接候选暂停；非法/重放 pick 被拒绝 ==');
    await resetPage();
    decideCalls = [];
    decideImpl = async () => { throw new Error('manualChoice 不应调用 AI'); };
    run = await startRun([mkStep({ label: '选择关联话题', optionsSelector: '#opts li', manualChoice: true, field: '话题' })]);
    r = await settle(run.id);
    check(r.status === 'paused' && decideCalls.length === 0, 'manualChoice 无 value 直接暂停且不调用 AI', { status: r.status, decideCalls: decideCalls.length });
    check(JSON.stringify(r.choices) === JSON.stringify(['A类份额', 'B类份额', 'C类份额']), 'manualChoice 暂停暴露安全候选', r.choices);
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'pick', choice: '确认发布' })), /请从当前可见候选中选择/, 'pick 敏感按钮被拒绝');
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'pick', choice: '重复项' })), /请从当前可见候选中选择/, 'pick 非唯一候选被拒绝');
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'pick', choice: 'A类' })), /请从当前可见候选中选择/, 'pick 模糊/猜测文本被拒绝');
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'pick', choice: '隐藏项' })), /请从当前可见候选中选择/, 'pick 不可见候选被拒绝');
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'pick', choice: '' })), /请从当前可见候选中选择/, 'pick 空选择被拒绝');
    st = await pageState();
    check(e.status(run.id).status === 'paused' && st.clicks === 0, '非法 pick 后仍保持暂停且无点击', { status: e.status(run.id).status, clicks: st.clicks });
    e.control({ id: run.id, action: 'pick', choice: 'A类份额' });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 1 && st.clicks === 1 && st.chosen[0] === 'A类份额', '合法 pick 精确选择 A类份额', { status: r.status, clicks: st.clicks, chosen: st.chosen });
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'pick', choice: 'B类份额' })), /该任务已结束/, '已完成任务禁止再次 pick（禁止重放）');

    console.log('== 5. pick 恢复时重新校验同页同组选项 ==');
    await resetPage();
    run = await startRun([mkStep({ label: '选择关联话题', optionsSelector: '#opts li', manualChoice: true, field: '话题' })]);
    r = await settle(run.id);
    check(r.status === 'paused' && r.choices.includes('C类份额'), '暂停并给出候选', r.choices);
    await browser.evaluate('document.querySelector("#opts li[data-v=\\"C\\"]").remove(); true');
    e.control({ id: run.id, action: 'pick', choice: 'C类份额' });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'paused' && r.index === 0 && /已变化或无法唯一确认/.test(r.message), '所选选项消失时拒绝执行并再次暂停', { status: r.status, message: r.message });
    check(JSON.stringify(r.choices) === JSON.stringify(['A类份额', 'B类份额']), '再次暂停暴露最新候选', r.choices);
    check(st.clicks === 0, '重新校验失败时无点击', st.clicks);
    e.control({ id: run.id, action: 'pick', choice: 'A类份额' });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 1 && st.clicks === 1 && st.chosen[0] === 'A类份额', '按最新候选 pick 成功', { status: r.status, chosen: st.chosen });

    console.log('== 6. 暂停期间离开原页面：pick 拒绝并需回原页重新确认 ==');
    await resetPage();
    run = await startRun([mkStep({ label: '选择关联话题', optionsSelector: '#opts li', manualChoice: true, field: '话题' })]);
    r = await settle(run.id);
    check(r.status === 'paused' && r.choices.length === 3, '暂停给出候选', r.choices);
    await origNavigate(OTHER_URL);
    await sleep(200);
    e.control({ id: run.id, action: 'pick', choice: 'A类份额' });
    r = await settle(run.id);
    check(r.status === 'paused' && r.index === 0 && /当前页面已变化，请回到原页面后再恢复选择/.test(r.message), '页面变化时 pick 被拒绝', { status: r.status, message: r.message });
    st = await pageState();
    check(st.clicks === 0 && r.results.length === 0, '页面变化时未在其它页面执行动作', { clicks: st.clicks, results: r.results.length });
    await origNavigate(URL);
    await sleep(200);
    e.control({ id: run.id, action: 'resume' });
    r = await settle(run.id);
    check(r.status === 'paused' && JSON.stringify(r.choices) === JSON.stringify(['A类份额', 'B类份额', 'C类份额']), '回到原页 resume 后重新给出候选', r.choices);
    e.control({ id: run.id, action: 'pick', choice: 'B类份额' });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && st.clicks === 1 && st.chosen[0] === 'B类份额', '回原页后 pick 成功且只执行一次', { status: r.status, chosen: st.chosen });

    console.log('== 7. pick 不绕过审批：后续 submit 仍需人工确认，确认不可被 pick 代替 ==');
    await resetPage();
    run = await startRun([
      mkStep({ label: '选择份额', optionsSelector: '#opts li', manualChoice: true, field: '份额', rowIndex: 0, shareClass: 'A' }),
      { action: 'submit', label: '提交发布', selector: '#submitBtn', verify: '提交成功', entry: URL, rowIndex: 0, shareClass: 'A' },
    ]);
    r = await settle(run.id);
    check(r.status === 'paused' && r.index === 0, '先停在第 1 步人工选择', { status: r.status, index: r.index });
    e.control({ id: run.id, action: 'pick', choice: 'B类份额' });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'confirm' && r.index === 1 && !!r.nonce, 'pick 后 submit 仍进入 confirm 待审批', { status: r.status, index: r.index, nonce: !!r.nonce });
    check(st.chosen[0] === 'B类份额' && st.submitted === 0 && st.receipt === '', '确认前未提交（门禁未被 pick 绕过）', { submitted: st.submitted, chosen: st.chosen });
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'pick', choice: 'A类份额' })), /当前没有等待选择的步骤/, 'confirm 状态禁止用 pick 代替审批');
    await expectReject(Promise.resolve().then(() => e.control({ id: run.id, action: 'approve', nonce: 'bad' })), /授权已失效/, '错误 nonce 授权被拒绝');
    st = await pageState();
    check(e.status(run.id).status === 'confirm' && st.submitted === 0, '无效审批后仍未提交', { status: e.status(run.id).status, submitted: st.submitted });
    const nonce = r.nonce;
    e.control({ id: run.id, action: 'approve', nonce });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 2 && st.submitted === 1 && st.receipt === '提交成功', '正确批准后提交恰好一次并完成', { status: r.status, submitted: st.submitted, receipt: st.receipt });
    check(r.steps[0].status === 'done' && r.steps[1].status === 'done', '步骤状态均完成', r.steps.map((x) => x.status));

    console.log('== 8. 正常 AI 判定与无效判定 ==');
    await resetPage();
    decideCalls = [];
    decideImpl = async () => 'B类份额';
    run = await startRun([mkStep({ label: '选择关联话题', optionsSelector: '#opts li', field: '话题' })]);
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 1 && st.clicks === 1 && st.chosen[0] === 'B类份额' && r.results.some((x) => x.field === '话题' && x.value === 'B类份额'),
      'AI 返回有效候选时正常精确选择', { status: r.status, chosen: st.chosen });
    await resetPage();
    decideImpl = async () => '不存在的选项';
    run = await startRun([mkStep({ label: '选择关联话题', optionsSelector: '#opts li', field: '话题' })]);
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'paused' && r.index === 0 && /没有与「不存在的选项」精确匹配/.test(r.message) && st.clicks === 0, 'AI 返回无效选项时暂停而非错误中止或乱点', { status: r.status, message: r.message, clicks: st.clicks });
    check(JSON.stringify(r.choices) === JSON.stringify(['A类份额', 'B类份额', 'C类份额']), '无效判定暂停也暴露安全候选', r.choices);
    await stopIfOpen(run.id);

    console.log('== 9. currentPage 单页模式与 pageStamp ==');
    await resetPage();
    check(typeof engine.fingerprint === 'function', 'engine.fingerprint 已导出');
    const stamp = await engine.fingerprint(browser);
    check(typeof stamp === 'string' && /^[a-f0-9]{64}$/.test(stamp), 'fingerprint 生成页面指纹', stamp.slice(0, 10));
    check((await engine.fingerprint(browser)) === stamp, '同页指纹稳定');
    // 9a. currentPage + 正确 pageStamp：首步不导航/不重载
    let navBefore = navCount;
    run = await startRun([mkStep({ label: '选择份额', optionsSelector: '#opts li', value: 'B类份额', field: '份额' })], { currentPage: true, pageStamp: stamp });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 1 && navCount === navBefore, 'currentPage+正确 pageStamp：首步不重载且直接执行', { status: r.status, nav: navCount - navBefore, message: r.message });
    check(st.clicks === 1 && st.chosen[0] === 'B类份额', 'currentPage 首步在原页面执行生效', st.chosen);
    // 9b. pageStamp 不一致：首步执行前拒绝
    await resetPage();
    const stamp2 = await engine.fingerprint(browser);
    await browser.evaluate('document.title += " changed"');
    await sleep(200);
    navBefore = navCount;
    run = await startRun([mkStep({ label: '选择份额', optionsSelector: '#opts li', value: 'B类份额', field: '份额' })], { currentPage: true, pageStamp: stamp2 });
    r = await settle(run.id);
    check(r.status === 'paused' && r.index === 0 && /当前页面与生成临时计划时不一致/.test(r.message), 'pageStamp 不一致时首步执行前拒绝', { status: r.status, message: r.message });
    check(navCount === navBefore && r.results.length === 0, 'pageStamp 不一致时未导航、未执行动作', { nav: navCount - navBefore, results: r.results.length });
    await stopIfOpen(run.id);
    // 9c. currentPage 但未传 pageStamp：不重载
    await resetPage();
    navBefore = navCount;
    run = await startRun([mkStep({ label: '选择份额', optionsSelector: '#opts li', value: 'A类份额', field: '份额' })], { currentPage: true });
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 1 && navCount === navBefore && st.chosen[0] === 'A类份额', 'currentPage 未传 pageStamp：首步不重载并执行', { status: r.status, nav: navCount - navBefore, chosen: st.chosen });
    // 9d. 未传 currentPage：维持原样，先导航到入口
    await origNavigate(OTHER_URL);
    await sleep(200);
    navBefore = navCount;
    run = await startRun([mkStep({ label: '选择份额', optionsSelector: '#opts li', value: 'B类份额', field: '份额' })], {});
    r = await settle(run.id);
    st = await pageState();
    check(r.status === 'done' && r.index === 1 && navCount === navBefore + 1 && st.chosen[0] === 'B类份额', '未传 currentPage：首步照常导航到入口后执行', { status: r.status, nav: navCount - navBefore, chosen: st.chosen });
    // 9e. 非法 pageStamp 类型
    await expectReject(startRun([mkStep({ label: '选择份额', optionsSelector: '#opts li', value: 'B类份额' })], { currentPage: true, pageStamp: 123 }), /临时计划页面校验信息无效/, 'currentPage 下非法 pageStamp 被拒绝');

    console.log('\n结果：通过 ' + passed + ' 项，失败 ' + failed + ' 项');
  } catch (err) {
    failed += 1;
    console.log('  [FAIL] 未捕获异常：' + (err && err.stack ? err.stack : err));
  } finally {
    try { if (browser) await browser.close(); } catch (err) { /* ignore */ }
    try { await new Promise((res) => server.close(res)); } catch (err) { /* ignore */ }
    for (let i = 0; i < 8; i++) {
      try { fs.rmSync(TMP, { recursive: true, force: true }); if (!fs.existsSync(TMP)) break; } catch (err) { /* ignore */ }
      await sleep(350);
    }
  }
  if (failed > 0) process.exitCode = 1;
})();
