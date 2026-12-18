'use strict';
/*
 * 离线验证受控跨页逐页引导（不联网、不调用真实模型、不读写生产数据、不启动服务）：
 * 1) 后端 lib/autoop/page-guide.js：只识别可见普通下一步/继续/下一页按钮；模型仅白名单选一项；
 *    签名单次点击；页面变化/重放/登录验证/外部 selector/网址/代码一律拒绝。
 * 2) 前端 public/autoop/page-guide.js：侧栏展示建议、人工选中具体按钮并确认后调用
 *    api('guideInspect'/'guideAdvance')，页面变化后重新识别，onScan 返回保留材料的业务面板。
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const Module = require('module');
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'canvas') return {};
  return origLoad.apply(this, arguments);
};
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, '.tmp', 'verify-page-guide-' + Date.now());
fs.mkdirSync(TMP, { recursive: true });
process.env.STUDIO_DATA_DIR = TMP;

const guide = require(path.join(ROOT, 'lib', 'autoop', 'page-guide.js'));
const vision = require(path.join(ROOT, 'lib', 'autoop', 'vision.js'));
const backendSrc = fs.readFileSync(path.join(ROOT, 'lib', 'autoop', 'page-guide.js'), 'utf8');
const frontendSrc = fs.readFileSync(path.join(ROOT, 'public', 'autoop', 'page-guide.js'), 'utf8');

let passed = 0;
function ok(cond, label, detail) {
  if (!cond) throw new Error('检查失败：' + label + (detail === undefined ? '' : '（' + JSON.stringify(detail) + '）'));
  passed += 1;
  console.log('  [ok] ' + label);
}
async function reject(promiseOrFn, re, label) {
  let err = null;
  try { await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn); } catch (e) { err = e; }
  ok(err && re.test(String((err && err.message) || err)), label, err ? err.message : '未抛错');
  return err;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout) {
  const deadline = Date.now() + (timeout || 2500);
  while (Date.now() < deadline) {
    const v = fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error('等待超时：' + label);
}
const clone = (v) => JSON.parse(JSON.stringify(v));

class FakeBrowser {
  constructor(html, url) {
    this.dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
    this.win = this.dom.window;
    const proto = this.win.HTMLElement.prototype;
    proto.getBoundingClientRect = function () {
      return { width: 120, height: 32, top: 0, left: 0, right: 120, bottom: 32, x: 0, y: 0 };
    };
  }
  async currentPageInfo() { return { url: this.win.location.href, title: this.win.document.title }; }
  async evaluate(expression) { return this.win.eval(expression); }
  close() { try { this.win.close(); } catch (e) { /* ignore */ } }
}
const BASE = 'http://127.0.0.1:12345';
function page(url, title, bodyHtml) {
  return new FakeBrowser('<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title></head><body>' + bodyHtml + '</body></html>', url);
}
function twoButtons(url, title) {
  return page(url || (BASE + '/apply/step1'), title || '步骤一', '<h1>' + (title || '步骤一') + '</h1><button id="a">下一步</button><button id="b">继续</button>');
}

function createFrontend(aiReady, handler) {
  const dom = new JSDOM('<!doctype html><html><body><aside id="easyMode"></aside></body></html>', { url: BASE + '/autoop/center.html?embed=1', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, doc = win.document, box = doc.getElementById('easyMode');
  let busy = false;
  const warnings = [];
  function el(tag, text, cls, parent) {
    const n = doc.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    (parent || box).append(n);
    return n;
  }
  function warn(e) { warnings.push(e && e.message ? e.message : String(e)); }
  function btn(name, fn, cls) {
    const b = el('button', name, cls || '');
    b.type = 'button';
    b.onclick = async () => {
      if (busy) return;
      busy = true;
      b.disabled = true;
      try { await fn(); } catch (e) { warn(e); } finally { busy = false; b.disabled = false; }
    };
    return b;
  }
  function field(title, tag) {
    const l = el('label', title);
    const n = el(tag || 'input', null, '', l);
    n.autocomplete = 'off';
    return n;
  }
  function menu(label, pairs) {
    const n = field(label, 'select');
    for (const pair of pairs) { const o = el('option', pair[1], '', n); o.value = pair[0]; }
    return n;
  }
  function pageView(i, title, desc) {
    box.replaceChildren();
    const header = el('header');
    el('h2', title, '', header);
    if (desc) el('p', desc, '', header);
    win.scrollTo = () => {};
  }
  async function home() {}
  win.eval(frontendSrc);
  const calls = [];
  async function api(name, body) {
    calls.push({ name, body: clone(body) });
    return handler(name, body, calls);
  }
  return { dom, win, doc, box, el, btn, field, menu, page: pageView, home, warn, warnings, api, calls, getBusy: () => busy };
}
function findButton(box, text) {
  return Array.from(box.querySelectorAll('button')).find((b) => b.textContent.includes(text));
}
function uiOf(f) {
  return { api: f.api, box: f.box, el: f.el, btn: f.btn, field: f.field, menu: f.menu, page: f.page, home: f.home, warn: f.warn };
}

(async () => {
  const origCreds = vision.getAiCredentials;
  const realFetch = global.fetch;
  let creds = { apiKey: '', visionModel: '', baseUrl: '' };
  vision.getAiCredentials = () => creds;
  const restore = () => {
    vision.getAiCredentials = origCreds;
    global.fetch = realFetch;
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  };
  try {
    console.log('1. 接口与静态约束');
    ok(typeof guide.inspect === 'function' && typeof guide.advance === 'function', '后端导出 async inspect / advance');
    ok(!/new Function|eval\(/.test(backendSrc), '后端不执行动态代码');
    ok(!/selector\s*:/.test(frontendSrc), '前端不构造 selector 字段');

    console.log('2. 按钮识别白名单与含混/敏感排除');
    {
      const b = page(BASE + '/apply/step1', '表单页', [
        '<button id="next">下一步</button>',
        '<a id="cont" href="/apply/step2">继续</a>',
        '<button id="arrow">下一页 &gt;</button>',
        '<input id="inpnext" type="button" value="Next">',
        '<button id="f1">提交发布</button>',
        '<button id="f2">保存草稿</button>',
        '<button id="f3">确认</button>',
        '<button id="f4">立即付款</button>',
        '<button id="f5">删除</button>',
        '<button id="f6">登录</button>',
        '<button id="amb1">下一步并发布</button>',
        '<button id="amb2">继续设置</button>',
        '<button id="hidden" style="display:none">下一步</button>',
        '<button id="dis" disabled>下一步</button>',
        '<button id="dis2" aria-disabled="true">下一步</button>',
        '<button id="aria" aria-label="提交">下一步</button>',
        '<a id="js" href="javascript:void(0)">下一步</a>',
        '<a id="ext" href="https://evil.example/next">下一步</a>',
        '<a id="blank" href="/next" target="_blank">下一页</a>',
        '<button id="pop" aria-haspopup="menu">下一步</button>',
        '<button id="fa" formaction="/other">下一步</button>',
        '<div hidden><button id="hanc">下一步</button></div>',
      ].join(''));
      const g = await guide.inspect(b, {});
      ok(Array.isArray(g.buttons) && g.buttons.length === 4, '只保留 4 个明确的普通下一步类按钮', g.buttons);
      ok(JSON.stringify(g.buttons) === JSON.stringify([
        { key: 'b0', label: '下一步' },
        { key: 'b1', label: '继续' },
        { key: 'b2', label: '下一页' },
        { key: 'b3', label: 'Next' },
      ]), '按钮 key 与文案精确匹配白名单', g.buttons);
      ok(!JSON.stringify(g).includes('#next') && !JSON.stringify(g).includes('selector'), 'inspect 结果不暴露 selector');
      ok(/^[a-f0-9]{64}$/.test(g.signature), '返回 64 位签名');
      ok(g.recommended === '' && g.recommendSource === '', '多候选且未授权模型时不擅自推荐');
      ok(g.blocked === false && /\/apply\/step1$/.test(g.entry), '返回当前页地址与未阻塞状态');
      b.close();
    }
    {
      const b = page(BASE + '/apply/step1', '单候选', '<button id="only">下一步</button>');
      const g = await guide.inspect(b, {});
      ok(g.buttons.length === 1 && g.recommended === 'b0' && g.recommendSource === 'only', '单一候选本地建议来源为 only');
      b.close();
    }
    {
      const b = page(BASE + '/apply/step1', '表单控件', [
        '<form id="f">',
        '<button id="s1" type="submit">下一步</button>',
        '<button id="s2">下一步</button>',
        '<button id="s3" type="reset">下一步</button>',
        '<button id="ok" type="button">下一步</button>',
        '<div id="roleInForm" role="button">继续</div>',
        '<input id="inpSubmit" type="submit" value="下一步">',
        '</form>',
        '<button id="formAttr" form="f">下一页</button>',
        '<div id="roleFormAttr" role="button" form="f">继续</div>',
        '<div id="roleFree" role="button">继续</div>',
        '<a id="link" href="/next">下一页</a>',
        '<input id="inpReset" type="reset" value="下一步">',
      ].join(''));
      const g = await guide.inspect(b, {});
      ok(JSON.stringify(g.buttons) === JSON.stringify([
        { key: 'b0', label: '下一步' },
        { key: 'b1', label: '继续' },
        { key: 'b2', label: '下一页' },
      ]), '排除 submit/reset、未声明类型且关联 form 的按钮、form 内角色控件', g.buttons);
      b.close();
    }

    console.log('3. 模型仅从白名单选一项（离线假 fetch）');
    {
      const b = twoButtons();
      let fetchCalls = [];
      creds = { apiKey: 'fake-key', visionModel: 'fake-model', baseUrl: 'https://model.invalid/v1' };
      const setFetch = (impl) => { fetchCalls = []; global.fetch = async (url, init) => { fetchCalls.push({ url, init, body: JSON.parse(init.body) }); return impl(url, init); }; };
      const reply = (content, okFlag) => setFetch(async () => ({ ok: okFlag !== false, status: okFlag === false ? 500 : 200, json: async () => ({ choices: [{ message: { content } }] }) }));

      reply('{"key":"b1"}');
      let g = await guide.inspect(b, { allowAI: true, instruction: '先继续填写' });
      ok(fetchCalls.length === 1 && fetchCalls[0].url === 'https://model.invalid/v1/chat/completions', '明确授权后调用一次模型');
      ok(fetchCalls[0].body.model === 'fake-model' && fetchCalls[0].body.stream === false, '模型请求使用配置中的模型');
      const sent = JSON.parse(fetchCalls[0].body.messages[1].content);
      ok(JSON.stringify(sent.candidates) === JSON.stringify([{ key: 'b0', label: '下一步' }, { key: 'b1', label: '继续' }]), '只把白名单候选发给模型');
      ok(sent.instruction === '先继续填写' && !JSON.stringify(fetchCalls[0].body).includes('#a'), '发送说明但不发送 selector');
      ok(g.recommended === 'b1' && g.recommendSource === 'model', '模型建议在白名单内时采用');

      reply('{"key":"b99"}');
      g = await guide.inspect(b, { allowAI: true });
      ok(g.recommended === '' && g.recommendSource === '' && g.notes.some((n) => n.includes('不在当前候选内')), '模型返回白名单外的 key 被忽略');

      reply('{"key":"b1","selector":"#forbid","url":"https://evil.example/x","code":"alert(1)"}');
      g = await guide.inspect(b, { allowAI: true });
      ok(g.recommended === 'b1' && g.recommendSource === 'model', '模型额外字段不影响白名单 key');
      const gText = JSON.stringify(g);
      ok(!gText.includes('forbid') && !gText.includes('evil') && !gText.includes('alert') && !gText.includes('selector'), '模型生成的 selector/url/code 被丢弃');

      reply('not json at all');
      g = await guide.inspect(b, { allowAI: true });
      ok(g.recommended === '' && g.notes.some((n) => n.includes('忽略')), '模型非 JSON 输出被忽略');

      reply('{"key":"b0"}', false);
      g = await guide.inspect(b, { allowAI: true });
      ok(g.recommended === '' && g.notes.some((n) => n.includes('不可用')), '模型 HTTP 失败时降级为人工选择');

      global.fetch = async () => { throw new Error('network down'); };
      g = await guide.inspect(b, { allowAI: true });
      ok(g.recommended === '' && g.notes.some((n) => n.includes('不可用')), '模型网络异常时降级为人工选择');

      fetchCalls = [];
      global.fetch = async () => { fetchCalls.push(1); throw new Error('不应调用'); };
      g = await guide.inspect(b, {});
      ok(fetchCalls.length === 0 && g.recommended === '', '未授权（allowAI 非 true）不调用模型');
      g = await guide.inspect(b, { allowAI: 'yes' });
      ok(fetchCalls.length === 0, 'allowAI 仅接受布尔 true');

      creds = { apiKey: '', visionModel: '', baseUrl: '' };
      g = await guide.inspect(b, { allowAI: true });
      ok(fetchCalls.length === 0 && g.notes.some((n) => n.includes('未配置模型')), '未配置模型时不发请求');
      b.close();

      const one = page(BASE + '/apply/step1', '单候选', '<button id="only">下一步</button>');
      creds = { apiKey: 'fake-key', visionModel: 'fake-model', baseUrl: 'https://model.invalid/v1' };
      fetchCalls = [];
      global.fetch = async () => { fetchCalls.push(1); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"key":"b0"}' } }] }) }; };
      g = await guide.inspect(one, { allowAI: true });
      ok(fetchCalls.length === 0 && g.recommendSource === 'only', '单一候选不消耗模型调用');
      one.close();
    }

    console.log('4. 签名精确点击一次与跨页重新识别');
    {
      const b = twoButtons(BASE + '/apply/step1', '步骤一');
      b.win.eval('window.__clicks=0; document.getElementById("a").addEventListener("click", function(){ window.__clicks++; history.pushState({}, "", "/apply/step2"); document.body.innerHTML = \'<h1>步骤二</h1><button id="finish">下一页</button><button id="save">保存</button>\'; }); document.getElementById("b").addEventListener("click", function(){ window.__clicks += 100; });');
      const g1 = await guide.inspect(b, {});
      ok(g1.buttons.length === 2 && /\/apply\/step1$/.test(g1.entry), '第一步识别到两个候选');
      const adv = await guide.advance(b, { signature: g1.signature, key: 'b0' });
      ok(adv.clicked === true && adv.changed === true, '点击下一步后检测到页面变化', adv);
      ok(adv.target.key === 'b0' && adv.target.label === '下一步', '返回精确点击的候选');
      ok(b.win.__clicks === 1, '事件处理只执行一次');
      ok(b.win.location.pathname === '/apply/step2', '跨页后地址已更新');
      await reject(() => guide.advance(b, { signature: g1.signature, key: 'b0' }), /已执行|失效|重新识别/, '同一签名重放被拒绝');
      ok(b.win.__clicks === 1, '重放不触发第二次点击');
      const g2 = await guide.inspect(b, {});
      ok(/\/apply\/step2$/.test(g2.entry) && g2.signature !== g1.signature, '新页面生成新签名');
      ok(g2.buttons.length === 1 && g2.buttons[0].label === '下一页', '新页面只列出普通下一页并忽略保存', g2.buttons);
      ok(g2.recommended === 'b0' && g2.recommendSource === 'only', '新页面单一候选本地建议');
      b.close();
    }
    {
      const b = twoButtons(BASE + '/apply/step1', '步骤一');
      b.win.eval('window.__clicks=0; document.getElementById("a").addEventListener("click", function(){ window.__clicks++; });');
      const g = await guide.inspect(b, {});
      const extra = b.win.document.createElement('button');
      extra.id = 'newbtn'; extra.textContent = '下一页';
      b.win.document.body.append(extra);
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b0' }), /页面已经变化|重新识别/, '识别后页面变化时拒绝点击');
      ok(b.win.__clicks === 0, '页面变化时一次都不点击');
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b0' }), /已执行|失效|重新识别/, '失效签名不可再次使用');
      b.close();
    }
    {
      const b = page(BASE + '/apply/step1', '步骤一', '<button id="a">下一步</button><button id="b">继续</button>');
      b.win.eval('window.__clicks=0; document.getElementById("a").addEventListener("click", function(){ window.__clicks++; });');
      const g = await guide.inspect(b, {});
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b9' }), /不在已核对|重新识别/, '未在候选内的 key 被拒绝');
      ok(b.win.__clicks === 0, '非法 key 不触发点击');
      b.close();
    }
    {
      const b = page(BASE + '/apply/step1', '链接页', '<a id="nextLink" href="/apply/step2">下一页</a>');
      const g = await guide.inspect(b, {});
      ok(g.buttons.length === 1 && g.buttons[0].label === '下一页', 'anchor 候选被识别');
      b.win.document.getElementById('nextLink').setAttribute('href', '/apply/step3');
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b0' }), /页面已经变化|重新识别/, 'anchor href 改变使签名失效并拒绝点击');
      ok(b.win.location.pathname === '/apply/step1', 'href 改变时不会触发跳转');
      const g2 = await guide.inspect(b, {});
      ok(g2.signature !== g.signature, 'anchor href 纳入页面签名');
      ok(g2.buttons.length === 1 && g2.buttons[0].label === '下一页', '改后的 anchor 仍可重新识别');
      b.close();
    }
    {
      const b = page(BASE + '/apply/step1', '同名候选', '<button id="n1">下一步</button><button id="n2">下一步</button>');
      b.win.eval('window.__c1=0; window.__c2=0; document.getElementById("n1").addEventListener("click", function(){ window.__c1++; }); document.getElementById("n2").addEventListener("click", function(){ window.__c2++; history.pushState({}, "", "/apply/step2"); document.body.innerHTML = \'<button id="n3">继续</button>\'; });');
      const g = await guide.inspect(b, {});
      ok(g.buttons.length === 2 && g.buttons[0].key !== g.buttons[1].key && g.buttons[0].label === g.buttons[1].label, '同名候选分别保留独立 key');
      ok(g.recommended === '' && g.recommendSource === '', '同名多候选不做猜测推荐');
      const adv = await guide.advance(b, { signature: g.signature, key: 'b1' });
      ok(adv.clicked === true && b.win.__c1 === 0 && b.win.__c2 === 1, '按 key 精确点击第二个同名候选');
      b.close();
    }

    console.log('5. 登录/验证页面与非法参数拒绝');
    {
      const blockedCases = [
        ['可见密码框', '<input type="password"><button>下一步</button>', '/apply/step1'],
        ['验证码 iframe', '<iframe src="/captcha.png"></iframe><button>下一步</button>', '/apply/step1'],
        ['验证码容器', '<div class="captcha">请输入验证码</div><button>下一步</button>', '/apply/step1'],
        ['一次性验证码', '<input autocomplete="one-time-code"><button>下一步</button>', '/apply/step1'],
        ['登录地址', '<button>下一步</button>', '/user/login?next=/apply'],
        ['注册地址', '<button>下一步</button>', '/account/register'],
        ['验证地址', '<button>下一步</button>', '/apply/verify'],
      ];
      for (const item of blockedCases) {
        const b = page(BASE + item[2], '验证页', item[1]);
        await reject(() => guide.inspect(b, {}), /登录或验证/, '登录/验证拒绝：' + item[0]);
        b.close();
      }
    }
    {
      const b = page(BASE + '/apply/step1', '步骤一', '<button id="a">下一步</button><button id="b">继续</button>');
      b.win.eval('window.__clicks=0; document.getElementById("a").addEventListener("click", function(){ window.__clicks++; });');
      const g = await guide.inspect(b, {});
      const pw = b.win.document.createElement('input');
      pw.type = 'password';
      b.win.document.body.append(pw);
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b0' }), /登录或验证/, '点击前出现登录/验证时拒绝');
      ok(b.win.__clicks === 0, '登录/验证状态不触发点击');
      b.close();
    }
    {
      const b = twoButtons();
      await reject(() => guide.inspect(b, { selector: '#a' }), /不允许传入选择器、网址或代码/, 'inspect 拒绝外部 selector');
      await reject(() => guide.inspect(b, { url: 'https://evil.example' }), /不允许传入选择器、网址或代码/, 'inspect 拒绝外部网址');
      await reject(() => guide.inspect(b, { code: 'alert(1)' }), /不允许传入选择器、网址或代码/, 'inspect 拒绝代码');
      const g = await guide.inspect(b, {});
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b0', selector: '#a' }), /不允许传入选择器、网址或代码/, 'advance 拒绝外部 selector');
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b0', url: 'https://evil.example' }), /不允许传入选择器、网址或代码/, 'advance 拒绝外部网址');
      await reject(() => guide.advance(b, { signature: g.signature, key: 'b0', code: '1' }), /不允许传入选择器、网址或代码/, 'advance 拒绝代码');
      await reject(() => guide.advance(b, { key: 'b0' }), /先重新识别/, '缺少签名被拒绝');
      await reject(() => guide.advance(b, { signature: 'abc', key: 'b0' }), /先重新识别/, '非法签名被拒绝');
      await reject(() => guide.advance(b, { signature: g.signature, key: '#a' }), /当前页候选/, '非法 key 格式被拒绝');
      await reject(() => guide.advance(b, { signature: 'f'.repeat(64), key: 'b0' }), /已执行|失效|重新识别/, '未签发的签名被拒绝');
      b.close();
    }
    {
      const b = page(BASE + '/apply/step1', '步骤一', '<button id="a">下一步</button>');
      b.win.eval('window.__clicks=0; document.getElementById("a").addEventListener("click", function(){ window.__clicks++; });');
      const g = await guide.inspect(b, {});
      const t0 = Date.now();
      const adv = await guide.advance(b, { signature: g.signature, key: 'b0' });
      ok(adv.clicked === true && adv.changed === false && adv.note.includes('暂未变化'), '页面未变化时仍如实返回已点击一次', adv);
      ok(b.win.__clicks === 1, '无变化场景也只点击一次');
      ok(Date.now() - t0 >= 800, '点击后等待变化窗口生效');
      b.close();
    }

    console.log('6. 前端侧栏交互');
    {
      const sig1 = 'a'.repeat(64), sig2 = 'c'.repeat(64);
      const inspectReplies = [
        { entry: 'https://example.test/apply/step1', title: '第一步', signature: sig1, buttons: [{ key: 'b0', label: '下一步' }, { key: 'b1', label: '继续' }], recommended: 'b0', recommendSource: 'model', notes: ['模型建议仅供参考'] },
        { entry: 'https://example.test/apply/step1', title: '第一步', signature: sig2, buttons: [{ key: 'b0', label: '下一步' }, { key: 'b1', label: '继续' }], recommended: 'b1', recommendSource: 'model', notes: [] },
        { entry: 'https://example.test/apply/step2', title: '第二步', signature: 'b'.repeat(64), buttons: [{ key: 'b0', label: '下一页' }], recommended: 'b0', recommendSource: 'only', notes: [] },
      ];
      const advanceReplies = [
        { clicked: true, changed: true, target: { key: 'b1', label: '继续' }, entry: 'https://example.test/apply/step2', blocked: false, note: '已点击一次，页面已变化，请重新识别后再继续。' },
        new Error('页面已经变化，请重新识别当前页'),
      ];
      const f = createFrontend(true, async (name) => {
        if (name === 'guideInspect') { const next = inspectReplies.shift(); if (next instanceof Error) throw next; return { ok: true, guide: next }; }
        if (name === 'guideAdvance') { const next = advanceReplies.shift(); if (next instanceof Error) throw next; return { ok: true, guide: next }; }
        throw new Error('未预期接口：' + name);
      });
      ok(typeof f.win.pageGuide === 'function', '前端暴露 window.pageGuide');
      let scanCalls = 0;
      const keptPanel = { panel: 'materials-kept' };
      const onScan = () => { scanCalls += 1; return keptPanel; };
      const ctrl = f.win.pageGuide(uiOf(f), onScan, true);
      ok(ctrl && typeof ctrl.open === 'function' && typeof ctrl.scan === 'function' && typeof ctrl.back === 'function', '控制器提供 open/scan/back');

      const g1 = await ctrl.open();
      ok(g1 && g1.signature === sig1, 'open 调用 guideInspect 并保存结果');
      ok(f.calls.length === 1 && f.calls[0].name === 'guideInspect' && f.calls[0].body.allowAI === false && f.calls[0].body.instruction === '', '首次识别默认不授权模型');
      ok(f.box.textContent.includes('第一步') && f.box.textContent.includes('下一步') && f.box.textContent.includes('继续'), '侧栏展示当前页与候选');
      ok(f.box.textContent.includes('建议：下一步') && !f.calls.some((c) => c.name === 'guideAdvance'), '建议只展示，不自动点击');

      const select = f.box.querySelector('select');
      ok(!!select, 'aiReady 时显示模型授权选项');
      select.value = 'yes';
      select.dispatchEvent(new f.win.Event('change', { bubbles: true }));
      const noteInput = Array.from(f.box.querySelectorAll('input')).find((i) => i.type !== 'file');
      ok(!!noteInput && noteInput.disabled === false, '明确授权后说明输入可用');
      noteInput.value = '核对后点下一步';
      noteInput.dispatchEvent(new f.win.Event('input', { bubbles: true }));
      findButton(f.box, '重新识别当前页').click();
      await waitFor(() => f.calls.filter((c) => c.name === 'guideInspect').length === 2, '第二次识别');
      ok(f.calls[1].body.allowAI === true && f.calls[1].body.instruction === '核对后点下一步', '明确授权后携带 allowAI 与说明', f.calls[1].body);
      await waitFor(() => !f.getBusy(), '第二次识别按钮空闲');

      findButton(f.box, '继续').click();
      await waitFor(() => findButton(f.box, '确认点击「继续」一次'), '选中候选后出现确认按钮');
      ok(!f.calls.some((c) => c.name === 'guideAdvance'), '只选中候选不会调用 guideAdvance');
      findButton(f.box, '确认点击「继续」一次').click();
      await waitFor(() => f.box.textContent.includes('第二步') && f.box.textContent.includes('下一页'), '自动重新识别新页面');

      const advCalls = f.calls.filter((c) => c.name === 'guideAdvance');
      ok(advCalls.length === 1, 'guideAdvance 只调用一次');
      ok(JSON.stringify(advCalls[0].body) === JSON.stringify({ signature: sig2, key: 'b1' }), 'advance 只提交签名与候选 key', advCalls[0].body);
      const inspectCalls = f.calls.filter((c) => c.name === 'guideInspect');
      ok(inspectCalls.length === 3 && inspectCalls[2].body.allowAI === true, '点击后重新识别新页面并沿用本次授权');
      ok(!findButton(f.box, '确认点击') && f.box.textContent.includes('下一页'), '新页面不自动进入确认状态');
      ok(!f.calls.some((c) => c.body && (Object.prototype.hasOwnProperty.call(c.body, 'selector') || Object.prototype.hasOwnProperty.call(c.body, 'url') || Object.prototype.hasOwnProperty.call(c.body, 'code'))), '前端请求体不含 selector/url/code');

      await waitFor(() => !f.getBusy(), '新页面按钮空闲');
      findButton(f.box, '下一页').click();
      await waitFor(() => findButton(f.box, '确认点击「下一页」一次'), '第二页确认按钮');
      findButton(f.box, '确认点击「下一页」一次').click();
      await waitFor(() => f.box.textContent.includes('页面已经变化，请重新识别当前页'), '显示后端拒绝原因');
      ok(f.warnings.length === 0, '引导错误在侧栏展示而非未处理异常', f.warnings);
      ok(!!findButton(f.box, '返回材料与业务'), '拒绝后提供返回业务面板入口');
      await waitFor(() => !f.getBusy(), '错误页按钮空闲');
      const beforeScan = scanCalls;
      findButton(f.box, '返回材料与业务').click();
      await waitFor(() => scanCalls === beforeScan + 1, 'onScan 被调用');
      ok((await ctrl.back()) === keptPanel, 'onScan 返回保留材料的业务面板');
      ok(scanCalls === beforeScan + 2, 'back 再次调用 onScan');
      ok(ctrl.snapshot().guide === null, '拒绝后清空失效的当前页签名状态');
      f.win.close();
    }
    {
      const f = createFrontend(false, async (name) => {
        if (name === 'guideInspect') return { ok: true, guide: { entry: 'https://example.test/step1', title: '无模型页', signature: 'd'.repeat(64), buttons: [{ key: 'b0', label: '下一步' }], recommended: 'b0', recommendSource: 'only', notes: [] } };
        throw new Error('未预期接口：' + name);
      });
      const ctrl = f.win.pageGuide(uiOf(f), null, false);
      await ctrl.open();
      ok(f.box.querySelector('select') === null && f.box.textContent.includes('未配置模型'), '未配置模型时不显示 AI 授权选项');
      ok(f.calls.length === 1 && f.calls[0].body.allowAI === false, '未配置模型时仍正常本地识别');
      ok(ctrl.back() === null, '未提供 onScan 时 back 安全返回 null');
      f.win.close();
    }
    {
      const f = createFrontend(true, async (name) => {
        if (name === 'guideInspect') return { ok: true, guide: { entry: 'https://example.test/step1', title: '包装页', signature: 'e'.repeat(64), token: 'one-time-token-1', pageStamp: 'fp-abc', buttons: [{ key: 'b0', label: '下一步' }], recommended: 'b0', recommendSource: 'only', notes: [] } };
        if (name === 'guideAdvance') return { ok: true, guide: { clicked: true, changed: false, target: { key: 'b0', label: '下一步' }, entry: 'https://example.test/step1', blocked: false, note: '已点击一次，页面暂未变化，请查看右侧页面后重新识别。' } };
        throw new Error('未预期接口：' + name);
      });
      const ctrl = f.win.pageGuide(uiOf(f), null, true);
      await ctrl.open();
      findButton(f.box, '下一步').click();
      await waitFor(() => findButton(f.box, '确认点击「下一步」一次'), '包装页确认按钮');
      findButton(f.box, '确认点击「下一步」一次').click();
      await waitFor(() => f.calls.some((c) => c.name === 'guideAdvance'), '包装页 advance 请求');
      const body = f.calls.find((c) => c.name === 'guideAdvance').body;
      ok(JSON.stringify(body) === JSON.stringify({ signature: 'e'.repeat(64), key: 'b0', token: 'one-time-token-1', pageStamp: 'fp-abc' }), 'advance 回传中心包装的 token 与页面指纹', body);
      await waitFor(() => f.box.textContent.includes('页面暂未变化'), '无变化提示');
      ok(f.calls.filter((c) => c.name === 'guideAdvance').length === 1, '未变化时不自动重复点击');
      f.win.close();
    }
    {
      const f = createFrontend(true, async () => { throw new Error('请先在右侧完成登录或验证'); });
      const ctrl = f.win.pageGuide(uiOf(f), null, true);
      const r = await ctrl.open();
      ok(r === null && f.box.textContent.includes('请先在右侧完成登录或验证'), '识别失败（登录/验证）时侧栏显示原因');
      ok(!!findButton(f.box, '重新识别当前页'), '识别失败后提供重试入口');
      f.win.close();
    }

    console.log('PAGE_GUIDE_OK (' + passed + ' checks)');
  } finally {
    restore();
  }
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
