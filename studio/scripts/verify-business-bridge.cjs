'use strict';
/*
 * 模拟验证业务桥接（不启动正式服务、不读写真实数据、不打包）：
 * 1) AutoOp.openDraft/openArticle 同源 POST /api/autoop/v2/host 及返回格式
 * 2) 社区已保存文章详情的「去自动发布」按钮
 * 3) 留存底稿「自动发布（去自动提报）」入口保留且适配新返回格式
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
// 本机 canvas 原生绑定不可用：仅屏蔽 jsdom 的可选依赖，不影响 DOM 模拟
const Module = require('module');
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'canvas') return {};
  return origLoad.apply(this, arguments);
};
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (v) => JSON.parse(JSON.stringify(v));
async function waitFor(fn, label, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const v = fn();
    if (v) return v;
    await sleep(20);
  }
  throw new Error('等待超时：' + label);
}
function jsonResponse(data, status = 200) {
  const text = data === undefined ? '' : JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (text ? JSON.parse(text) : {}),
    text: async () => text,
  };
}

const autoopBoot = read('public/autoop-boot.js');
const communitySrc = read('public/community.js');
const chiyingSrc = read('public/chiying.js');

(async () => {
  /* ---------- 1. 源码约定检查 ---------- */
  assert(autoopBoot.includes('/api/autoop/v2/host'), 'autoop-boot 应请求 /api/autoop/v2/host');
  assert(autoopBoot.includes('draftId') && autoopBoot.includes('articleId'), '应携带 draftId/articleId');
  assert(communitySrc.includes('去自动发布') && communitySrc.includes('cmArticleAutoPublish'), '社区详情应有去自动发布按钮');
  assert(chiyingSrc.includes('cyDetailAutoPublish') && chiyingSrc.includes('AutoOp.openDraft'), '应保留留存去自动提报入口');

  /* ---------- 2. AutoOp 单元模拟（最小 DOM） ---------- */
  {
    const dom = new JSDOM('<!doctype html><html><body><iframe id="autoopFrame"></iframe></body></html>', { url: 'http://127.0.0.1:12345/index.html', runScripts: 'outside-only' });
    const win = dom.window;
    const frame = win.document.getElementById('autoopFrame');
    win.fetch = async () => jsonResponse({ ok: true });
    win.eval(autoopBoot);

    let launches=0;win.fetch=async (url,init)=>{assert.equal(url,'/api/autoop/v2/host');assert.deepEqual(JSON.parse(init.body),{});launches++;return jsonResponse({ok:true})};
    win.AutoOp.enter();win.AutoOp.enter();await sleep(20);
    assert.equal(launches,1);assert.equal(frame.getAttribute('src'),'/autoop/workspace.html');frame.removeAttribute('src');
    // 旧行为：ensureFrame 仍懒加载 autoopFrame
    assert.equal(win.AutoOp.ensureFrame(), frame, 'ensureFrame 应返回 autoopFrame');
    assert.equal(frame.getAttribute('src'), '/autoop/center.html?embed=1', 'ensureFrame 应保留旧地址');
    frame.setAttribute('src', 'about:blank');
    win.AutoOp.ensureFrame();
    assert.equal(frame.getAttribute('src'), '/autoop/center.html?embed=1', 'about:blank 时应恢复旧地址');

    const calls = [];
    let reply = { status: 200, body: { ok: true } };
    let throwErr = null;
    win.fetch = async (url, init) => {
      calls.push({ url, init });
      if (throwErr) throw throwErr;
      return jsonResponse(reply.body, reply.status);
    };

    // openDraft 成功
    let result = await win.AutoOp.openDraft(' draft-1 ');
    assert.deepEqual(plain(result), { ok: true }, 'openDraft 成功应返回 {ok:true}');
    assert.equal(calls.length, 1, 'openDraft 只发一次请求');
    assert.equal(calls[0].url, '/api/autoop/v2/host', '必须同源相对路径');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.credentials, 'same-origin');
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(calls[0].init.body), { draftId: 'draft-1' }, 'openDraft 只携带 draftId');
    assert.equal(frame.getAttribute('src'), '/autoop/center.html?embed=1', '原生打开不应篡改 autoopFrame 地址');

    // openArticle 成功
    calls.length = 0;
    result = await win.AutoOp.openArticle('art-1');
    assert.deepEqual(plain(result), { ok: true }, 'openArticle 成功应返回 {ok:true}');
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].init.body), { articleId: 'art-1' }, 'openArticle 只携带 articleId');

    // 业务失败：保留后端错误并显式返回
    calls.length = 0;
    reply = { status: 400, body: { ok: false, error: '原生窗口已在运行，请切换到该窗口' } };
    result = await win.AutoOp.openDraft('draft-2');
    assert.deepEqual(plain(result), { ok: false, error: '原生窗口已在运行，请切换到该窗口' }, '后端失败应返回 {ok:false,error}');
    assert.equal(calls.length, 1);

    // HTTP 200 但 ok:false 也视为失败
    reply = { status: 200, body: { ok: false, error: '缺少材料' } };
    result = await win.AutoOp.openArticle('art-2');
    assert.deepEqual(plain(result), { ok: false, error: '缺少材料' });

    // 网络失败
    throwErr = new Error('ECONNREFUSED');
    result = await win.AutoOp.openDraft('draft-3');
    assert.equal(result.ok, false);
    assert(result.error.includes('ECONNREFUSED'), '网络失败应显式返回原因');
    throwErr = null;

    // 缺失 id 不发请求
    calls.length = 0;
    result = await win.AutoOp.openDraft('');
    assert.equal(result.ok, false);
    result = await win.AutoOp.openArticle(null);
    assert.equal(result.ok, false);
    assert.equal(calls.length, 0, '缺少 id 时不得发请求');
    dom.window.close();
  }

  /* ---------- 3. 页面级模拟（真实 index.html DOM + 模拟 fetch） ---------- */
  const html = read('public/index.html');
  const dom = new JSDOM(html, { url: 'http://127.0.0.1:12345/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  const doc = win.document;
  const alerts = [];
  const calls = [];
  let hostReply = { status: 200, body: { ok: true } };

  const articleFixture = {
    id: 'art-1', title: '已保存测试文章', columnId: 'col-1', columnName: '测试栏目',
    scene: '', product: '', tags: [], chars: 4, analyzed: true,
    analysis: { summary: '测试摘要' }, text: '测试正文内容',
  };
  const draftFixture = {
    id: 'draft-1', title: '测试留存底稿', product: '测试产品', date: '2026-12-18',
    updatedAt: '2026-12-18', sections: [{ label: '近况分析', blocks: [{ type: 'text', text: '测试文段' }] }],
  };

  win.alert = (m) => { alerts.push(String(m)); };
  win.confirm = () => true;
  win.scrollTo = () => {};
  win.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url: u, method, body: init.body ? String(init.body) : '', init });
    if (u === '/api/autoop/v2/host' && method === 'POST') {
      return jsonResponse(hostReply.body, hostReply.status);
    }
    if (u === '/api/community') {
      return jsonResponse({
        ok: true,
        columns: [{ id: 'col-1', name: '测试栏目', desc: '', articleCount: 1, analyzedCount: 1 }],
        articles: [{ id: 'art-1', title: articleFixture.title, columnId: 'col-1', columnName: '测试栏目', analyzed: true, summary: '摘要', tags: [] }],
        scenes: [], psychology: [],
      });
    }
    if (u === '/api/community/articles/art-1') return jsonResponse({ ok: true, article: articleFixture });
    if (u === '/api/chiying') return jsonResponse({ ok: true, drafts: [draftFixture], images: [], sections: [] });
    if (u === '/api/chiying/draft-1') return jsonResponse({ ok: true, draft: draftFixture, vector: null });
    throw new Error('模拟测试未预期的请求：' + method + ' ' + u);
  };

  win.eval(autoopBoot);
  win.eval(chiyingSrc);
  win.eval(communitySrc);

  // 社区：加载 -> 点开已保存文章详情 -> 出现去自动发布按钮
  await win.CM.load();
  const card = await waitFor(() => doc.querySelector('#cmArtList .cm-art-card'), '社区文章卡片');
  card.click();
  const autoBtn = await waitFor(() => doc.querySelector('#cmArticleAutoPublish'), '去自动发布按钮');
  assert.equal(autoBtn.textContent, '去自动发布', '按钮文案应为「去自动发布」');
  assert.equal(doc.querySelector('#cmArticleModal').hidden, false, '文章详情弹层应打开');

  // 点击成功：只 POST host，不自动执行
  alerts.length = 0;
  const beforeCalls = calls.length;
  autoBtn.click();
  await waitFor(() => calls.slice(beforeCalls).some((c) => c.url === '/api/autoop/v2/host'), '社区 host 请求');
  await waitFor(() => autoBtn.disabled === false && autoBtn.textContent === '去自动发布', '按钮恢复');
  const artCalls = calls.slice(beforeCalls);
  assert.equal(artCalls.length, 1, '点击仅发一次 host 请求，不自动执行其他接口');
  assert.equal(artCalls[0].url, '/api/autoop/v2/host');
  assert.equal(artCalls[0].method, 'POST');
  assert.deepEqual(JSON.parse(artCalls[0].body), { articleId: 'art-1' }, '只传已保存文章 articleId');
  assert.equal(alerts.length, 0, '成功时不应报错');

  // 点击失败：显式提示，不误选材料、不自动执行
  hostReply = { status: 400, body: { ok: false, error: '文章不存在' } };
  const beforeFail = calls.length;
  autoBtn.click();
  await waitFor(() => alerts.length === 1, '失败提示');
  assert(alerts[0].includes('打开自动发布失败') && alerts[0].includes('文章不存在'), '失败应显式提示后端错误');
  assert.equal(calls.slice(beforeFail).length, 1, '失败时也只发一次 host 请求');
  assert.equal(autoBtn.disabled, false, '失败后按钮恢复可点');

  // 留存：加载 -> 打开底稿详情 -> 保留去自动提报入口
  win.BaseImage = { generateAndSave: async (d) => ({ draft: d }) };
  await waitFor(() => win.CY && win.CY.loaded, '底稿列表加载');
  const draftCard = await waitFor(() => doc.querySelector('.tpl-card[data-cy="draft-1"]'), '底稿卡片');
  draftCard.click();
  const cyBtn = await waitFor(() => doc.getElementById('cyDetailAutoPublish'), '留存自动提报按钮');
  assert.equal(cyBtn.textContent, '自动发布', '留存原入口保留');

  // 留存成功（重新渲染会重建按钮，每次取当前节点）
  const curCyBtn = () => doc.getElementById('cyDetailAutoPublish');
  hostReply = { status: 200, body: { ok: true } };
  alerts.length = 0;
  const beforeCy = calls.length;
  curCyBtn().click();
  await waitFor(() => calls.slice(beforeCy).some((c) => c.url === '/api/autoop/v2/host'), '留存 host 请求');
  await waitFor(() => curCyBtn() && curCyBtn().disabled === false && curCyBtn().textContent === '自动发布', '留存按钮恢复');
  const cyCalls = calls.slice(beforeCy).filter((c) => c.url === '/api/autoop/v2/host');
  assert.equal(cyCalls.length, 1, '留存点击只发一次 host 请求');
  assert.deepEqual(JSON.parse(cyCalls[0].body), { draftId: 'draft-1' }, '只传底稿 draftId');
  assert.equal(alerts.length, 0, '留存成功不报错');
  const cyAll = calls.slice(beforeCy).map((c) => c.url);
  assert(!cyAll.some((u) => /\/run|preview|blob|upload/.test(u)), '不得自动执行任务');

  // 留存失败
  hostReply = { status: 400, body: { ok: false, error: '底稿不存在' } };
  const beforeCyFail = calls.length;
  curCyBtn().click();
  await waitFor(() => alerts.length === 1, '留存失败提示');
  assert(alerts[0].includes('进入自动提报失败') && alerts[0].includes('底稿不存在'), '留存失败应显式提示');
  assert.equal(calls.slice(beforeCyFail).filter((c) => c.url === '/api/autoop/v2/host').length, 1);
  assert.equal(curCyBtn().disabled, false, '留存失败后按钮恢复');

  dom.window.close();
  console.log('BUSINESS_BRIDGE_OK');
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
