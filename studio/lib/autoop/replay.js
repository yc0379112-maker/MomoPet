// 录制流程的确定性回放辅助：负责把录制步骤里的变量/旧值替换成本次值，并驱动 CDP 直接执行。
// 只做纯函数与执行循环；是否回放、何时回退给 AI 由 agent.js 决定。
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function applyReplacements(text, replacements) {
  let out = String(text === undefined || text === null ? '' : text);
  for (const rep of replacements || []) {
    if (rep && rep.from && rep.from !== rep.to) out = out.split(rep.from).join(rep.to);
  }
  return out;
}

function substText(raw, plan) {
  const values = (plan && plan.values) || {};
  let s = String(raw === undefined || raw === null ? '' : raw);
  s = s.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (m, k) => (values[k] !== undefined && values[k] !== null ? String(values[k]) : m));
  return applyReplacements(s, plan && plan.replacements);
}

function hasUnresolved(s) {
  return /\{\{\s*[A-Za-z0-9_]+\s*\}\}/.test(String(s || ''));
}

// 解析单个录制步骤：模板替换 + 录制旧值→本次新值替换；变量未解析时抛出带 unresolved 标记的错误
function resolveStep(step, plan) {
  const s = step && typeof step === 'object' ? step : {};
  const t = s.target && typeof s.target === 'object' ? s.target : {};
  const out = Object.assign({}, s, {
    target: Object.assign({}, t, {
      text: substText(t.text, plan),
      placeholder: substText(t.placeholder, plan),
      selector: String(t.selector === undefined || t.selector === null ? '' : t.selector),
    }),
    label: substText(s.label, plan),
    value: substText(s.value, plan),
    waitFor: substText(s.waitFor, plan),
    verify: substText(s.verify, plan),
  });
  const fields = [out.target.text, out.target.placeholder, out.value, out.waitFor, out.verify, out.label];
  for (const f of fields) {
    if (hasUnresolved(f)) {
      const e = new Error('流程变量尚未解析：' + String(f).slice(0, 60));
      e.unresolved = true;
      throw e;
    }
  }
  return out;
}

// 在 CDP 上直接执行一批已解析的步骤；遇到失败立即返回（由调用方决定是否交给 AI 兜底）
async function runSteps(opts) {
  const o = opts || {};
  const browser = o.browser;
  const steps = Array.isArray(o.steps) ? o.steps : [];
  const from = Math.max(0, Number(o.from) || 0);
  const to = Math.min(steps.length, Number(o.to) === undefined ? steps.length : Number(o.to));
  const shouldStop = typeof o.shouldStop === 'function' ? o.shouldStop : () => false;
  const results = [];
  for (let i = from; i < to; i++) {
    if (shouldStop()) {
      const e = new Error('用户已停止');
      e.stopped = true;
      throw e;
    }
    const step = steps[i];
    const label = (step && step.label) || (step && step.action) || ('步骤 ' + (i + 1));
    if (typeof o.onBefore === 'function') await o.onBefore(i, step);
    let ok = false;
    let err = '';
    try {
      await o.doStep(browser, step, null, true);
      ok = true;
    } catch (e) {
      err = String((e && e.message) || e);
      if (e && e.stopped) throw e;
      if (step && (step.waitFor || step.verify)) {
        try {
          let reached = false;
          if (step.waitFor) reached = await browser.pageContains(step.waitFor);
          if (!reached && step.verify) reached = await browser.pageContains(step.verify);
          if (reached) { ok = true; err = ''; }
        } catch (e2) { /* 单次校验失败按未完成处理 */ }
      }
    }
    let afterRet = null;
    if (typeof o.onAfter === 'function') afterRet = await o.onAfter(i, step, ok, err, label);
    if (afterRet && afterRet.forceFail) { ok = false; err = afterRet.error || err || '硬约束拦截'; }
    results.push({ index: i, label: label, ok: ok, error: err });
    if (!ok) return { ok: false, results: results, failedIndex: i, error: err };
    if (o.stepDelayMs) await sleep(o.stepDelayMs);
  }
  return { ok: true, results: results };
}

module.exports = { applyReplacements, substText, hasUnresolved, resolveStep, runSteps };
