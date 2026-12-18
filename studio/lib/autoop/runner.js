// 流程回放引擎：优先接管用户已打开的页面；提交前/需要人工处理时在电脑屏幕弹窗；人工操作可写回流程
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { EdgeBrowser, describeTarget } = require('./cdp');
const desktopPopup = require('./desktop-popup');
const manualPatch = require('./manualpatch');
const vision = require('./vision');
const { DesktopDriver } = require('./desktop');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 提交后出现这些文字，说明页面在报错/提示未填完（仅在步骤未配置 waitFor/verify 时兜底检查）
const SUBMIT_ERROR_HINTS = [
  '请完善', '不能为空', '请先选择', '请选择商品', '提交失败', '发布失败', '保存失败',
  '操作失败', '格式不正确', '输入有误', '请检查后', '校验失败', '提交出错', '请填写完整',
];

let active = null; // { runId, run, stopRequested, pendingResolve, cfg, popupToken, popupCancel }
let browser = null;
let popupSeq = 0;

function iso() { return new Date().toISOString(); }
function isBusy() { return !!active; }

function activeInfo() {
  if (!active) return null;
  return { runId: active.runId, flowId: (active.run && active.run.flowId) || '' };
}

function resolveTemplate(value, values) {
  return String(value === undefined || value === null ? '' : value).replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (m, k) => {
    const v = values && values[k];
    return v === undefined || v === null ? '' : String(v);
  });
}

// 解析步骤中的全部 {{变量}}：target.text / selector / placeholder、value、waitFor、verify
function resolveStep(step, values) {
  const s = step && typeof step === 'object' ? step : {};
  const t = s.target && typeof s.target === 'object' ? s.target : {};
  return Object.assign({}, s, {
    target: Object.assign({}, t, {
      text: resolveTemplate(t.text, values),
      selector: resolveTemplate(t.selector, values),
      placeholder: resolveTemplate(t.placeholder, values),
    }),
    value: resolveTemplate(s.value, values),
    waitFor: resolveTemplate(s.waitFor, values),
    verify: resolveTemplate(s.verify, values),
  });
}

function resolveStartUrl(startUrl, baseUrl) {
  const raw = String(startUrl || '').trim();
  if (!raw) return baseUrl + '/autoop/demo-shop.html';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return baseUrl.replace(/\/+$/, '') + raw;
  return 'http://' + raw.replace(/^\/+/, '');
}

function pushLog(run, level, msg) {
  run.logs.push({ ts: iso(), level: level || 'info', msg: String(msg || '') });
  if (run.logs.length > 500) run.logs = run.logs.slice(-500);
}

async function ensureBrowser(cfg) {
  if (browser && browser.alive()) return browser;
  if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
  browser = new EdgeBrowser({ edgePath: cfg.edgePath, profileDir: cfg.profileDir, debugPort: cfg.debugPort });
  await browser.start();
  return browser;
}

async function closeBrowser() {
  const b = browser;
  browser = null;
  if (b) { try { await b.close(); } catch (e) { /* ignore */ } }
}

// 不主动打开浏览器，只报告当前工作浏览器里停在哪一页
async function browserStatus() {
  if (!browser || !browser.alive()) return { open: false, url: '', title: '' };
  const info = await browser.currentPageInfo();
  return { open: true, url: info.url, title: info.title };
}

// 打开工作浏览器（或复用已有窗口）；url 为空时只打开窗口，由用户自己导航/登录
async function openBrowser(cfg, url, baseUrl) {
  const b = await ensureBrowser(cfg);
  const raw = String(url || '').trim();
  if (raw) {
    const target = resolveStartUrl(raw, baseUrl);
    if (!/^about:/i.test(target)) await b.navigate(target);
  }
  const info = await b.currentPageInfo();
  return { open: true, url: info.url, title: info.title };
}

async function doStep(b, step, values, noResolve) {
  const target = step.target || {};
  const timeoutMs = Number(step.timeoutMs) || 15000;
  const action = step.action || 'click';
  const rawValue = noResolve
    ? String(step.value === undefined || step.value === null ? '' : step.value)
    : String(step.value === undefined || step.value === null ? '' : resolveTemplate(step.value, values));

  if (action === 'click' || action === 'submit') {
    await b.click(target, timeoutMs, action);
  } else if (action === 'type') {
    if (!rawValue) throw new Error('输入内容为空，请检查步骤的输入值或变量');
    await b.type(target, rawValue, timeoutMs);
  } else if (action === 'select') {
    if (!rawValue) throw new Error('下拉选项为空');
    await b.select(target, rawValue, timeoutMs);
  } else if (action === 'upload') {
    if (!rawValue) throw new Error('上传文件为空，请检查文件变量是否已选择文件');
    await b.upload(target, rawValue, timeoutMs);
  } else if (action === 'scroll') {
    await b.scroll(rawValue || '600', timeoutMs);
  } else if (action === 'wait') {
    if (step.waitFor) {
      const w = await b.waitFor(step.waitFor, timeoutMs);
      if (!w.ok) throw new Error('等待内容未出现：' + step.waitFor);
    } else {
      const ms = Math.min(60000, Math.max(100, Number(rawValue) || 1000));
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (b.shouldStop && b.shouldStop()) throw new Error('用户已停止');
        await sleep(Math.min(200, Math.max(10, until - Date.now())));
      }
    }
  } else {
    throw new Error('不支持的步骤动作：' + action);
  }

  if (step.waitFor && action !== 'wait') {
    const w = await b.waitFor(step.waitFor, timeoutMs);
    if (!w.ok) throw new Error('动作后等待内容未出现：' + step.waitFor);
  }
  if (step.verify) {
    const ok = await b.pageContains(step.verify);
    if (!ok) throw new Error('校验失败：页面未出现「' + step.verify + '」');
  }
  // 提交类动作没有配置任何成功校验时，检查页面是否出现常见的“未填写/提交失败”提示，避免假成功
  if (action === 'submit' && !step.waitFor && !step.verify) {
    const hint = await b.findTextHint(SUBMIT_ERROR_HINTS);
    if (hint) {
      const e = new Error('提交后页面出现校验/报错提示「' + hint + '」，提交可能未成功');
      e.fatal = true;
      throw e;
    }
  }
}

function waitConfirm() {
  return new Promise((resolve) => {
    if (!active) return resolve(false);
    if (active.pendingResolve) {
      const old = active.pendingResolve;
      active.pendingResolve = null;
      try { old(false); } catch (e) { /* ignore */ }
    }
    active.pendingResolve = resolve;
  });
}

// 在电脑屏幕上弹出原生窗口，用户点击后把结果交回给当前等待中的步骤
function showDesktopPopup(state, payload) {
  if (!desktopPopup.available()) return false;
  const token = ++popupSeq;
  state.popupToken = token;
  let p;
  try { p = desktopPopup.ask(payload); } catch (e) { return false; }
  state.popupCancel = p.cancel;
  p.then((choice) => {
    if (active !== state) return;
    if (state.popupToken !== token) return;
    state.popupToken = 0;
    state.popupCancel = null;
    if (state.pendingResolve) {
      const resolve = state.pendingResolve;
      state.pendingResolve = null;
      resolve(choice === 'ok');
    }
  }).catch(() => {});
  return true;
}

function clearDesktopPopup(state) {
  state.popupToken = 0;
  const cancel = state.popupCancel;
  state.popupCancel = null;
  if (cancel) { try { cancel(); } catch (e) { /* ignore */ } }
}

// 把人工处理期间记录到的操作写回流程文件：替换掉执行失败的那一步，下次运行按新路径执行
function applyManualPatch(run, flowId, stepIndex, events, failedLabel) {
  const learned = manualPatch.eventsToSteps(events);
  if (!learned.length) return false;
  const file = store.flowFile(flowId);
  const disk = store.readJson(file, null);
  if (!disk || !Array.isArray(disk.steps) || !disk.steps.length) {
    pushLog(run, 'warn', '流程文件不存在或为空，无法写回人工操作');
    return false;
  }
  const idx = Math.min(Math.max(0, stepIndex), disk.steps.length - 1);
  disk.steps = disk.steps.slice(0, idx).concat(learned, disk.steps.slice(idx + 1));
  disk.updatedAt = iso();
  store.writeJson(file, disk);
  run.patch = { stepIndex: idx, count: learned.length, replaced: failedLabel || '', labels: learned.map((s) => s.label) };
  pushLog(run, 'ok', '已记住你的 ' + learned.length + ' 个人工操作并更新流程（替换原第 ' + (idx + 1) + ' 步「' + (failedLabel || '') + '」），下次运行自动执行');
  return true;
}

async function execute(opts) {
  const { runId, flow, values, cfg, baseUrl, persist } = opts;
  const runDir = store.runDir(runId);
  fs.mkdirSync(runDir, { recursive: true });
  const state = active;
  const save = () => { try { persist(runId, state.run); } catch (e) { /* ignore */ } };
  const run = state.run;
  let b = null;

  try {
    const hadBrowser = !!(browser && browser.alive());
    b = await ensureBrowser(cfg);
    const reusingWindow = hadBrowser || b.adopted === true;
    b.shouldStop = () => state.stopRequested;
    const cur = await b.currentPageInfo();
    const curUrl = String(cur.url || '');
    const usable = /^https?:\/\//i.test(curUrl);
    const forceNavigateStart = !!opts.forceNavigateStart;
    if (reusingWindow && usable && !(forceNavigateStart && flow.startUrl)) {
      // 用户已经打开好页面：直接在当前页面开始，不再强制跳转
      pushLog(run, 'info', '接管已打开的页面：' + (cur.title ? '「' + cur.title + '」' : '') + curUrl);
    } else if (flow.startUrl) {
      const startUrl = resolveStartUrl(flow.startUrl, baseUrl);
      pushLog(run, 'info', '打开起始页面：' + startUrl);
      save();
      await b.navigate(startUrl);
    } else {
      const e = new Error('请先在浏览器中打开要操作的网页（可点「打开目标网页」），然后再点击开始运行');
      e.fatal = true;
      throw e;
    }
    if (state.stopRequested) throw new Error('用户已停止');

    for (let i = 0; i < flow.steps.length; i++) {
      if (state.stopRequested) throw new Error('用户已停止');
      const step = resolveStep(flow.steps[i], values);
      run.currentStepIndex = i;
      const st = run.steps[i];
      if (!st) continue;
      const label = step.label || step.action || ('步骤 ' + (i + 1));
      const isSubmit = step.action === 'submit';

      if (step.confirm || isSubmit) {
        st.status = 'waiting';
        st.message = '等待人工确认';
        run.status = 'waiting_confirm';
        run.pending = {
          type: 'confirm',
          stepIndex: i,
          stepLabel: label,
          message: '即将执行：' + label + '（提交/发布），确认继续？',
        };
        const okPopup = showDesktopPopup(state, {
          kind: 'confirm',
          title: '提交前确认 · 视频教学自动填写',
          head: '即将执行第 ' + (i + 1) + ' 步：' + label,
          message: '这一步是提交/确认类操作，需要你确认后才会执行。\n\n点【确认继续】立即执行；点【取消并停止】结束本次运行。',
          okText: '确认继续',
          cancelText: '取消并停止',
        });
        run.pending.desktop = okPopup;
        pushLog(run, 'warn', okPopup ? '已在电脑屏幕上弹出确认窗口：' + label : '等待人工确认：' + label);
        save();
        const approved = await waitConfirm();
        clearDesktopPopup(state);
        run.pending = null;
        if (!approved) {
          st.status = 'skipped';
          st.message = '用户取消';
          run.status = 'stopped';
          run.endedAt = iso();
          pushLog(run, 'info', '用户取消，运行已停止');
          save();
          return;
        }
        run.status = 'running';
        save();
      }

      st.status = 'running';
      st.message = '';
      pushLog(run, 'info', '第 ' + (i + 1) + ' 步：' + label);
      save();
      b.lastNewTab = false;

      let ok = false;
      let errMsg = '';
      for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
        if (state.stopRequested) throw new Error('用户已停止');
        try {
          await doStep(b, step, values);
          ok = true;
        } catch (e) {
          errMsg = String(e.message || e);
          if (state.stopRequested) throw new Error('用户已停止');
          pushLog(run, 'warn', '第 ' + (i + 1) + ' 步第 ' + attempt + ' 次尝试失败：' + errMsg);
          save();
          // 若页面已经到达该步期望的状态（例如上一步打开新标签/菜单已展开导致本步多余），按已完成处理，不误报人工处理
          if (step.waitFor || step.verify) {
            let reached = false;
            try {
              if (step.waitFor) reached = await b.pageContains(step.waitFor);
              if (!reached && step.verify) reached = await b.pageContains(step.verify);
            } catch (e2) { /* ignore */ }
            if (reached) {
              ok = true;
              errMsg = '';
              st.message = '页面已处于目标状态，自动跳过该步';
              pushLog(run, 'info', '第 ' + (i + 1) + ' 步：页面已出现「' + (step.waitFor || step.verify) + '」，无需重复操作，按完成处理');
              break;
            }
          }
          if (e && e.fatal) break; // 业务/校验类错误重试无益，直接进入人工处理
          if (attempt < 2) await sleep(250);
        }
      }

      const shotName = 'step-' + (i + 1) + '.png';
      try {
        await b.screenshot(path.join(runDir, shotName));
        st.screenshot = '/api/autoop/runs/' + runId + '/screenshot/' + shotName;
      } catch (e) { /* 截图失败不阻断 */ }

      if (ok) {
        st.status = 'ok';
        st.message = '';
        pushLog(run, 'ok', '第 ' + (i + 1) + ' 步完成：' + label + (b.lastNewTab ? '（点击后打开了新标签页，已自动切换过去）' : ''));
        save();
      } else {
        st.status = 'waiting';
        st.message = errMsg;
        run.status = 'waiting_user';
        run.pending = {
          type: 'manual',
          stepIndex: i,
          stepLabel: label,
          message: '第 ' + (i + 1) + ' 步「' + label + '」未找到目标或执行失败：' + errMsg
            + '。请在已打开的浏览器窗口中手动处理（如登录、验证码或手动操作），完成后点“继续”；或点“停止”。',
        };
        // 人工处理期间记录浏览器里的真实操作，完成后写回流程
        let captureOn = false;
        try { await b.startManualCapture(); captureOn = true; } catch (e) { pushLog(run, 'warn', '人工操作记录启动失败：' + String(e.message || e)); }
        const manualPopup = showDesktopPopup(state, {
          kind: 'manual',
          title: '需要人工处理 · 视频教学自动填写',
          head: '第 ' + (i + 1) + ' 步执行失败：' + label,
          message: '原因：' + errMsg + '\n\n请直接在上方「内嵌浏览器」画面里点击/输入来处理（如登录、验证码、补做漏掉的步骤）。完成后点【我已完成，继续】，系统会记住你的操作并更新流程；或点【停止运行】。',
          okText: '我已完成，继续',
          cancelText: '停止运行',
        });
        run.pending.desktop = manualPopup;
        pushLog(run, 'warn', '需要人工处理：第 ' + (i + 1) + ' 步 ' + errMsg + (manualPopup ? '（已在电脑屏幕上弹出处理窗口）' : ''));
        save();
        const cont = await waitConfirm();
        clearDesktopPopup(state);
        run.pending = null;
        let events = [];
        if (captureOn) { try { events = await b.stopManualCapture(); } catch (e) { events = []; } }
        if (cont) {
          if (events.length) applyManualPatch(run, flow.id, i, events, label);
          else pushLog(run, 'warn', '未捕获到可记录的人工操作（可能页面已跳转或操作在页面之外），流程未更新');
          st.status = 'skipped';
          st.message = '已人工确认继续';
          run.status = 'running';
          pushLog(run, 'info', '第 ' + (i + 1) + ' 步已人工确认继续');
          save();
        } else {
          run.status = 'stopped';
          run.endedAt = iso();
          pushLog(run, 'info', '用户停止运行（第 ' + (i + 1) + ' 步未完成：' + errMsg + '）');
          save();
          return;
        }
      }
    }

    run.status = 'done';
    run.endedAt = iso();
    pushLog(run, 'ok', '流程运行完成');
    save();
  } catch (e) {
    const msg = String(e.message || e);
    if (state.stopRequested) {
      run.status = 'stopped';
      run.endedAt = iso();
      pushLog(run, 'info', '运行已停止');
    } else {
      run.status = 'failed';
      run.error = msg;
      run.endedAt = iso();
      pushLog(run, 'err', '运行失败：' + msg);
    }
    save();
  } finally {
    if (active === state) active = null;
    if (!cfg.keepBrowserOpen) await closeBrowser();
    try { persist(runId, run); } catch (e) { /* ignore */ }
    if (!state.finishCalled) {
      state.finishCalled = true;
      if (typeof opts.onFinish === 'function') { try { opts.onFinish(run); } catch (e) { /* ignore */ } }
    }
  }
}

/* ===================== 桌面窗口模式（任意浏览器窗口：视觉定位 + 模拟鼠标键盘） ===================== */

async function waitTextWithVision(d, text, timeoutMs) {
  const deadline = Date.now() + Math.min(90000, Math.max(2000, Number(timeoutMs) || 15000));
  let attempts = 0;
  while (Date.now() < deadline && attempts < 60) {
    if (d.shouldStop && d.shouldStop()) throw new Error('用户已停止');
    attempts++;
    try { if (await d.textExists(text)) return true; } catch (e) { /* 单次失败继续重试 */ }
    await sleep(250);
  }
  return false;
}

async function doDesktopStep(d, step, values) {
  const action = step.action || 'click';
  const val = String(step.value === undefined || step.value === null ? '' : step.value);
  const timeoutMs = Number(step.timeoutMs) || 15000;
  const t = step.target || {};

  const locateOrThrow = async (actionLabel, fieldAction) => {
    let lastNote = '';
    for (let k = 0; k < 2; k++) {
      if (d.shouldStop && d.shouldStop()) throw new Error('用户已停止');
      const loc = await d.locate(step, actionLabel, fieldAction);
      if (loc.found) return loc;
      lastNote = loc.note;
      await sleep(200);
    }
    throw new Error('视觉识别未找到目标（' + actionLabel + '：' + (t.text || t.placeholder || step.label || '未指定') + '）' + (lastNote ? '：' + lastNote : ''));
  };

  if (action === 'click' || action === 'submit') {
    const loc = await locateOrThrow(action === 'submit' ? '点击提交/发布按钮' : '点击目标元素');
    await d.clickNorm(loc.x, loc.y);
    await sleep(action === 'submit' ? 900 : 450);
  } else if (action === 'type') {
    if (!val) throw new Error('输入内容为空，请检查步骤的输入值或变量');
    const loc = await locateOrThrow('找到要填写的输入框并点击它');
    await d.clickNorm(loc.x, loc.y);
    await sleep(200);
    await d.typeText(val);
    await sleep(250);
  } else if (action === 'select') {
    if (!val) throw new Error('下拉选项为空');
    const loc = await locateOrThrow('点击要操作的下拉选择框');
    await d.clickNorm(loc.x, loc.y);
    await sleep(600);
    const optStep = { action: 'click', label: '选择下拉选项「' + val + '」', target: { text: val, placeholder: '' }, value: val };
    const optLoc = await d.locate(optStep, '选择下拉选项', true);
    if (!optLoc.found) throw new Error('下拉展开后视觉未找到选项「' + val + '」' + (optLoc.note ? '：' + optLoc.note : ''));
    await d.clickNorm(optLoc.x, optLoc.y);
    await sleep(500);
  } else if (action === 'upload') {
    if (!val) throw new Error('上传文件为空，请检查文件变量是否已选择文件');
    const loc = await locateOrThrow('点击上传按钮或文件选择入口');
    await d.clickNorm(loc.x, loc.y);
    await sleep(800);
    await d.chooseFile(val);
    await sleep(600);
  } else if (action === 'scroll') {
    let px = 600;
    const raw = String(val || '600').trim().toLowerCase();
    if (raw === 'down') px = 600; else if (raw === 'up') px = -600; else px = Number(raw) || 600;
    await d.scrollPx(px);
    await sleep(400);
  } else if (action === 'wait') {
    if (step.waitFor) {
      const ok = await waitTextWithVision(d, step.waitFor, timeoutMs);
      if (!ok) throw new Error('等待内容未出现：' + step.waitFor);
    } else {
      const ms = Math.min(60000, Math.max(100, Number(val) || 1000));
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (d.shouldStop && d.shouldStop()) throw new Error('用户已停止');
        await sleep(Math.min(250, Math.max(10, until - Date.now())));
      }
    }
  } else {
    throw new Error('不支持的步骤动作：' + action);
  }

  if (step.waitFor && action !== 'wait') {
    const ok = await waitTextWithVision(d, step.waitFor, timeoutMs);
    if (!ok) throw new Error('动作后等待内容未出现：' + step.waitFor);
  }
  if (step.verify) {
    const ok = await d.textExists(step.verify);
    if (!ok) throw new Error('校验失败：页面未出现「' + step.verify + '」');
  }
  if (action === 'submit' && !step.waitFor && !step.verify) {
    const out = await d.checkSubmitOutcome();
    if (out.error) {
      const e = new Error('提交后页面出现校验/报错提示' + (out.text ? '「' + out.text + '」' : '') + '，提交可能未成功');
      e.fatal = true;
      throw e;
    }
  }
}

async function executeDesktop(opts) {
  const { runId, flow, values, persist, targetWindow } = opts;
  const runDir = store.runDir(runId);
  fs.mkdirSync(runDir, { recursive: true });
  const state = active;
  const save = () => { try { persist(runId, state.run); } catch (e) { /* ignore */ } };
  const run = state.run;
  const d = new DesktopDriver({
    hwnd: targetWindow.hwnd,
    title: targetWindow.title,
    proc: targetWindow.proc,
    labConfig: vision.getAiCredentials(store.getConfig()),
    screenshotDir: runDir,
    shouldStop: () => state.stopRequested,
  });
  try {
    pushLog(run, 'info', '桌面窗口模式：直接操作你的窗口「' + (targetWindow.title || '') + '」（' + (targetWindow.proc || '浏览器') + '），元素由视觉识别定位，不新开浏览器');
    await d.activate();
    if (state.stopRequested) throw new Error('用户已停止');

    for (let i = 0; i < flow.steps.length; i++) {
      if (state.stopRequested) throw new Error('用户已停止');
      const step = resolveStep(flow.steps[i], values);
      run.currentStepIndex = i;
      const st = run.steps[i];
      if (!st) continue;
      const label = step.label || step.action || ('步骤 ' + (i + 1));
      const isSubmit = step.action === 'submit';

      if (step.confirm || isSubmit) {
        st.status = 'waiting';
        st.message = '等待人工确认';
        run.status = 'waiting_confirm';
        run.pending = { type: 'confirm', stepIndex: i, stepLabel: label, message: '即将执行：' + label + '（提交/发布），确认继续？' };
        const okPopup = showDesktopPopup(state, {
          kind: 'confirm',
          title: '提交前确认 · 视频教学自动填写',
          head: '即将执行第 ' + (i + 1) + ' 步：' + label,
          message: '这一步是提交/确认类操作，需要你确认后才会执行。\n\n点【确认继续】立即执行；点【取消并停止】结束本次运行。',
          okText: '确认继续',
          cancelText: '取消并停止',
        });
        run.pending.desktop = okPopup;
        pushLog(run, 'warn', okPopup ? '已在电脑屏幕上弹出确认窗口：' + label : '等待人工确认：' + label);
        save();
        const approved = await waitConfirm();
        clearDesktopPopup(state);
        run.pending = null;
        if (!approved) {
          st.status = 'skipped';
          st.message = '用户取消';
          run.status = 'stopped';
          run.endedAt = iso();
          pushLog(run, 'info', '用户取消，运行已停止');
          save();
          return;
        }
        run.status = 'running';
        save();
      }

      st.status = 'running';
      st.message = '';
      pushLog(run, 'info', '第 ' + (i + 1) + ' 步：' + label + '（视觉定位 + 模拟操作）');
      save();

      let ok = false;
      let errMsg = '';
      for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
        if (state.stopRequested) throw new Error('用户已停止');
        try {
          await doDesktopStep(d, step, values);
          ok = true;
        } catch (e) {
          errMsg = String(e.message || e);
          if (state.stopRequested) throw new Error('用户已停止');
          pushLog(run, 'warn', '第 ' + (i + 1) + ' 步第 ' + attempt + ' 次尝试失败：' + errMsg);
          save();
          if (e && e.fatal) break;
          if (attempt < 2) await sleep(250);
        }
      }

      try {
        const sp = await d.shot('step' + (i + 1));
        st.screenshot = '/api/autoop/runs/' + runId + '/screenshot/' + path.basename(sp);
      } catch (e) { /* 截图失败不阻断 */ }

      if (ok) {
        st.status = 'ok';
        st.message = '';
        pushLog(run, 'ok', '第 ' + (i + 1) + ' 步完成：' + label);
        save();
      } else {
        st.status = 'waiting';
        st.message = errMsg;
        run.status = 'waiting_user';
        run.pending = {
          type: 'manual',
          stepIndex: i,
          stepLabel: label,
          message: '第 ' + (i + 1) + ' 步「' + label + '」未找到目标或执行失败：' + errMsg + '。请在浏览器窗口中手动处理，完成后点“继续”；或点“停止”。',
        };
        const manualPopup = showDesktopPopup(state, {
          kind: 'manual',
          title: '需要人工处理 · 视频教学自动填写',
          head: '第 ' + (i + 1) + ' 步执行失败：' + label,
          message: '原因：' + errMsg + '\n\n请到浏览器窗口手动处理（如登录、验证码、补做漏掉的步骤）。完成后点【我已完成，继续】；或点【停止运行】。\n（桌面窗口模式下不会自动记录手动操作，下次需要自动完成请手动编辑流程补充步骤。）',
          okText: '我已完成，继续',
          cancelText: '停止运行',
        });
        run.pending.desktop = manualPopup;
        pushLog(run, 'warn', '需要人工处理：第 ' + (i + 1) + ' 步 ' + errMsg + (manualPopup ? '（已在电脑屏幕上弹出处理窗口）' : ''));
        save();
        const cont = await waitConfirm();
        clearDesktopPopup(state);
        run.pending = null;
        if (cont) {
          st.status = 'skipped';
          st.message = '已人工确认继续';
          run.status = 'running';
          pushLog(run, 'info', '第 ' + (i + 1) + ' 步已人工确认继续（桌面窗口模式不自动写回流程）');
          save();
        } else {
          run.status = 'stopped';
          run.endedAt = iso();
          pushLog(run, 'info', '用户停止运行（第 ' + (i + 1) + ' 步未完成：' + errMsg + '）');
          save();
          return;
        }
      }
    }

    run.status = 'done';
    run.endedAt = iso();
    pushLog(run, 'ok', '流程运行完成');
    save();
  } catch (e) {
    const msg = String(e.message || e);
    if (state.stopRequested) {
      run.status = 'stopped';
      run.endedAt = iso();
      pushLog(run, 'info', '运行已停止');
    } else {
      run.status = 'failed';
      run.error = msg;
      run.endedAt = iso();
      pushLog(run, 'err', '运行失败：' + msg);
    }
    save();
  } finally {
    if (active === state) active = null;
    try { persist(runId, run); } catch (e) { /* ignore */ }
    if (!state.finishCalled) {
      state.finishCalled = true;
      if (typeof opts.onFinish === 'function') { try { opts.onFinish(run); } catch (e) { /* ignore */ } }
    }
  }
}

function startRun(opts) {
  if (active) throw new Error('已有流程正在运行，请先等待结束或停止');
  const run = opts.run;
  run.status = 'running';
  const state = {
    runId: opts.runId,
    run,
    stopRequested: false,
    pendingResolve: null,
    cfg: opts.cfg || {},
    popupToken: 0,
    popupCancel: null,
    finishCalled: false,
  };
  active = state;
  const runnerFn = opts.targetWindow ? executeDesktop : execute;
  runnerFn(opts).catch(() => {
    if (active === state) active = null;
    if (!state.finishCalled) {
      state.finishCalled = true;
      if (typeof opts.onFinish === 'function') { try { opts.onFinish(run); } catch (e) { /* ignore */ } }
    }
  });
}

function confirm(runId, approve) {
  if (!active || active.runId !== runId) return false;
  if (!active.run || !active.run.pending) return false;
  clearDesktopPopup(active);
  const resolve = active.pendingResolve;
  active.pendingResolve = null;
  if (resolve) resolve(!!approve);
  return true;
}

async function stop(runId) {
  if (!active || active.runId !== runId) return false;
  active.stopRequested = true;
  clearDesktopPopup(active);
  const resolve = active.pendingResolve;
  active.pendingResolve = null;
  if (resolve) resolve(false);
  // 保留浏览器窗口时只停止流程，不关闭用户已打开的页面
  if (!(active.cfg && active.cfg.keepBrowserOpen)) await closeBrowser();
  return true;
}

function describeStep(step) {
  const s = step || {};
  return (s.label || s.action || '') + ' → ' + describeTarget(s.target || {});
}

// 供 AI 混合回放复用：拿到当前已接管的内嵌浏览器（不主动新开、不关闭）
function currentBrowser() {
  return browser && browser.alive() ? browser : null;
}

module.exports = {
  startRun, confirm, stop, isBusy, activeInfo, resolveTemplate, resolveStep, resolveStartUrl, describeStep, closeBrowser,
  browserStatus, openBrowser, ensureBrowser, currentBrowser, doStep,
};
