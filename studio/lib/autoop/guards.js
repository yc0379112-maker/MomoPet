// 硬约束：填写阶段禁止提交类操作、提交阶段只允许一次提交、主框架跨站跳转白名单
'use strict';

const SUBMIT_TEXT_RE = /(提交|发布|保存并发布|提报|确认提交|立即发布)/;
const SAFE_TEXT_RE = /(取消|返回|上一步|下一步|草稿|预览|查看|搜索|查询|筛选)/;
const STRICT_TEXT_RE = /(提交发布|提交提报|立即发布|保存并发布|确认提交)/;

function isSubmitLike(text) {
  const t = String(text === undefined || text === null ? '' : text).replace(/\s+/g, '');
  if (!t) return false;
  if (SAFE_TEXT_RE.test(t) && !STRICT_TEXT_RE.test(t)) return false;
  return SUBMIT_TEXT_RE.test(t);
}

// 通过 toString 注入页面执行：只保留这一份源码，避免多层字符串转义
function pageGuardInstaller(mode, reset) {
  var state = window.__autoopGuard;
  if (!state || !state.installed) {
    state = { installed: true, mode: mode, submitSeen: 0, justClicked: false, blocked: [], last: null };
    window.__autoopGuard = state;
    var RE = /(提交|发布|保存并发布|提报|确认提交|立即发布)/;
    var SAFE = /(取消|返回|上一步|下一步|草稿|预览|查看|搜索|查询|筛选)/;
    var STRICT = /(提交发布|提交提报|立即发布|保存并发布|确认提交)/;
    var textOf = function (el) {
      try {
        if (!el) return '';
        if (el.closest) {
          var c = el.closest('button,a,[role=button],input[type=submit],input[type=button],input[type=image]');
          if (c) el = c;
        }
        var t = (el.innerText !== undefined && el.innerText !== null ? el.innerText : '') || el.value || (el.getAttribute ? (el.getAttribute('aria-label') || el.getAttribute('title') || '') : '');
        return String(t || '').replace(/\s+/g, '');
      } catch (e) { return ''; }
    };
    var isSubmitish = function (target) {
      var c = null;
      try { c = target && target.closest ? target.closest('button,a,[role=button],input[type=submit],input[type=button],input[type=image]') : null; } catch (e) { c = null; }
      if (!c) return false;
      var t = textOf(c);
      if (!t) return false;
      if (SAFE.test(t) && !STRICT.test(t)) return false;
      return RE.test(t);
    };
    var markBlocked = function (kind, text) {
      state.blocked.push({ kind: kind, text: String(text || '').slice(0, 60), ts: Date.now() });
      if (state.blocked.length > 60) state.blocked.shift();
      state.last = { kind: kind, text: String(text || '').slice(0, 60) };
    };
    var deny = function (ev, kind, text) {
      try { ev.preventDefault(); ev.stopPropagation(); } catch (e) {}
      try { if (ev.stopImmediatePropagation) ev.stopImmediatePropagation(); } catch (e) {}
      markBlocked(kind, text);
    };
    document.addEventListener('click', function (ev) {
      if (state.mode !== 'fill' && state.mode !== 'submit') return;
      if (!isSubmitish(ev.target)) return;
      var t = textOf(ev.target);
      if (state.mode === 'fill') { deny(ev, 'click-submit', t); return; }
      if (state.submitSeen > 0) { deny(ev, 'duplicate-submit', t); return; }
      state.submitSeen = 1;
      state.justClicked = true;
    }, true);
    document.addEventListener('submit', function (ev) {
      if (state.mode !== 'fill' && state.mode !== 'submit') return;
      if (state.mode === 'fill') { deny(ev, 'form-submit', ''); return; }
      if (state.justClicked) { state.justClicked = false; return; }
      if (state.submitSeen > 0) { deny(ev, 'duplicate-form-submit', ''); return; }
      state.submitSeen = 1;
    }, true);
    try {
      var origSubmit = HTMLFormElement.prototype.submit;
      HTMLFormElement.prototype.submit = function () {
        var s = window.__autoopGuard;
        if (s && s.mode === 'fill') { markBlocked('form-submit-call', ''); return; }
        return origSubmit.apply(this, arguments);
      };
      var origReq = HTMLFormElement.prototype.requestSubmit;
      if (origReq) HTMLFormElement.prototype.requestSubmit = function () {
        var s = window.__autoopGuard;
        if (s && s.mode === 'fill') { markBlocked('form-requestSubmit', ''); return; }
        return origReq.apply(this, arguments);
      };
    } catch (e) {}
  }
  state.mode = mode || 'off';
  if (reset) { state.submitSeen = 0; state.justClicked = false; }
}

async function removeGuardDocumentScript(browser) {
  if (!browser) return;
  const id = browser._autoopGuardScriptId;
  browser._autoopGuardScriptId = '';
  if (!id) return;
  try { await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }, 3000); } catch (e) { /* ignore */ }
}

async function installPageGuard(browser, mode, opts) {
  if (!browser) return false;
  const reset = !opts || opts.reset !== false;
  const src = '(' + pageGuardInstaller.toString() + ')(' + JSON.stringify(mode || 'fill') + ',' + (reset ? 'true' : 'false') + ');';
  await removeGuardDocumentScript(browser);
  try {
    const r = await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: src }, 4000);
    browser._autoopGuardScriptId = r && r.identifier ? r.identifier : '';
  } catch (e) { browser._autoopGuardScriptId = ''; }
  try { await browser.evaluate(src, 5000); } catch (e) { /* 页面不可评估时不阻断运行 */ }
  return true;
}

async function clearPageGuard(browser) {
  if (!browser) return;
  await removeGuardDocumentScript(browser);
  try {
    await browser.evaluate('(function(){var s=window.__autoopGuard; if(s){s.mode="off"; s.submitSeen=0; s.justClicked=false;}})()', 3000);
  } catch (e) { /* ignore */ }
}

async function getGuardState(browser) {
  if (!browser) return null;
  try {
    const r = await browser.evaluate('(function(){var s=window.__autoopGuard||{}; return {mode:s.mode||"off", blocked:(s.blocked||[]).length, submitSeen:s.submitSeen||0, last:s.last||null};})()', 3000);
    return r && typeof r === 'object' ? r : null;
  } catch (e) { return null; }
}

function originOf(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch (e) { return ''; }
}

module.exports = { isSubmitLike, installPageGuard, clearPageGuard, getGuardState, originOf };
