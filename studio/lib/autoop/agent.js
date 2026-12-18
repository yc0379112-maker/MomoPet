// AI 实时操作引擎：由开源 browser-use（Python 1.0.x）Agent 直接在当前内嵌浏览器页面看页面并逐步点击/输入/上传。
// Node 只负责：任务材料组织、启动/停止子进程、两阶段（填写→人工确认→提交）、进度与批次落盘；不做自研 Agent 循环。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const store = require('./store');
const vision = require('./vision');
const draftBind = require('./draft-bind');
const products = require('./products');
const runner = require('./runner');
const replay = require('./replay');
const guards = require('./guards');

const iso = () => new Date().toISOString();
const clip = (s, n) => {
  const arr = Array.from(String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim());
  const max = Number(n) || 160;
  return arr.length > max ? arr.slice(0, max).join('') + '…' : arr.join('');
};

let active = null; // { runId, run, batch, passIndex, phase, stopRequested, proc, finished, runtime, pageInfo, startUrl, maxSteps, timeoutSec }
let batchHooks = null; // 由 index.js 注入，保证 /batches 内存缓存与落盘一致
const runtimes = new Map(); // batchId -> { draftId, draftTitle, productId, productName, startUrl, maxSteps, timeoutSec }
let healthCache = { key: '', at: 0, val: null };

function setBatchHooks(hooks) {
  batchHooks = hooks && typeof hooks === 'object' ? hooks : null;
}

function saveBatch(batch) {
  if (!batch || !batch.id) return;
  if (batchHooks && typeof batchHooks.saveBatch === 'function') {
    try { batchHooks.saveBatch(batch); return; } catch (e) { /* fall through */ }
  }
  try { store.writeJson(path.join(store.dirs.batches, store.safeId(batch.id) + '.json'), batch); } catch (e) { /* ignore */ }
}

function loadBatch(id) {
  const sid = store.safeId(id);
  if (!sid) return null;
  if (batchHooks && typeof batchHooks.loadBatch === 'function') {
    try { const b = batchHooks.loadBatch(sid); if (b) return b; } catch (e) { /* ignore */ }
  }
  return store.readJson(path.join(store.dirs.batches, sid + '.json'), null);
}

/* ---------- Python / browser-use 运行环境 ---------- */

function localAppData() {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

function pythonCandidates() {
  const out = [];
  if (process.env.AUTOOP_PYTHON) out.push(String(process.env.AUTOOP_PYTHON).trim());
  out.push(path.join(localAppData(), 'MomoPet', 'autoop-py', 'venv', 'Scripts', 'python.exe'));
  try {
    const { ROOT } = require('../root');
    out.push(path.join(ROOT, 'autoop-py', 'venv', 'Scripts', 'python.exe'));
  } catch (e) { /* ignore */ }
  return out.filter(Boolean);
}

function findPython() {
  for (const p of pythonCandidates()) {
    try { if (p && fs.existsSync(p)) return p; } catch (e) { /* ignore */ }
  }
  return '';
}

function health(force) {
  const py = findPython();
  const key = py || '(none)';
  const now = Date.now();
  if (!force && healthCache.val && healthCache.key === key && now - healthCache.at < 30000) return healthCache.val;
  let val;
  if (!py) {
    val = { ok: false, python: '', version: '', browserUse: '', error: '未找到 browser-use 的 Python 环境（预期位于 %LOCALAPPDATA%\\MomoPet\\autoop-py\\venv）' };
  } else {
    const probe = "import sys, importlib.metadata as m; print(sys.version.split()[0]); print(m.version('browser-use'))";
    const r = spawnSync(py, ['-c', probe], {
      windowsHide: true,
      timeout: 15000,
      encoding: 'utf8',
      env: Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }),
    });
    if (r && r.status === 0 && !r.error) {
      const lines = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
      val = { ok: true, python: py, version: lines[0] || '', browserUse: lines[1] || '', error: '' };
    } else {
      const raw = String((r && (r.stderr || r.stdout)) || (r && r.error && r.error.message) || '').trim();
      const lines = raw.split(/\r?\n/).filter(Boolean);
      const last = lines.length ? lines[lines.length - 1] : 'browser-use 导入失败';
      val = { ok: false, python: py, version: '', browserUse: '', error: ('browser-use 不可用：' + last).slice(0, 260) };
    }
  }
  healthCache = { key, at: now, val };
  return val;
}

// 打包后 lib/ 在只读快照里，外部 Python 读不到；把 worker 释放到可写数据目录再运行
function workerPath() {
  const src = path.join(__dirname, 'bu-worker.py');
  const dir = path.join(store.DATA, 'bu');
  fs.mkdirSync(dir, { recursive: true });
  const dst = path.join(dir, 'bu_worker.py');
  const codeText = fs.readFileSync(src, 'utf8');
  let cur = '';
  try { cur = fs.readFileSync(dst, 'utf8'); } catch (e) { /* ignore */ }
  if (cur !== codeText) fs.writeFileSync(dst, codeText, 'utf8');
  return dst;
}

/* ---------- 运行记录辅助 ---------- */

function persistRun(run) {
  try { store.writeJson(store.runFile(run.id), run); } catch (e) { /* ignore */ }
}

function pushLog(run, level, msg) {
  if (!run) return;
  if (!Array.isArray(run.logs)) run.logs = [];
  run.logs.push({ ts: iso(), level: level || 'info', msg: String(msg === undefined || msg === null ? '' : msg).slice(0, 1000) });
  if (run.logs.length > 400) run.logs = run.logs.slice(-400);
}

function isBusy() { return !!active; }
function activeInfo() { return active ? { runId: active.runId, flowId: '' } : null; }

function markRunningSteps(run, status) {
  for (const s of (run && run.steps) || []) if (s && s.status === 'running') s.status = status || 'ok';
}

/* ---------- 任务材料与提示词 ---------- */

function buildMaterials(run, draft, product) {
  const content = draftBind.contentSections(draft);
  const pick = (bind, fallback) => {
    let v = '';
    try { v = String(draftBind.resolveTextBind(draft, bind, content) || '').trim(); } catch (e) { v = ''; }
    return v || String(fallback || '').trim();
  };
  const share = product ? draftBind.findShare(product, run.shareClass) : null;
  const body = pick('body', '') || pick('allText', '');
  return {
    mainTitle: pick('mainTitle', draft.title || ''),
    summary: pick('summary', ''),
    body: body.slice(0, 8000),
    tags: pick('tags', ''),
    action: pick('action', ''),
    risk: pick('risk', ''),
    productName: (product && product.name) || run.productName || '',
    platformName: (product && product.platformName) || '',
    productCode: (product && product.id) || run.productId || '',
    shareClass: run.shareClass || '',
    shareLabel: (share && (share.label || share.name)) || run.shareClassLabel || '',
    shareName: (share && share.name) || '',
    shareCode: (share && share.code) || '',
  };
}


function isCommunityRun(run) {
  return String((run && run.contentType) || '') === 'community';
}

function loadCommunityArticle(run) {
  const id = String((run && (run.articleId || run.draftId)) || '').trim();
  if (!id) return null;
  try { return require('../community').getArticle(id); } catch (e) { return null; }
}

function communityMaterials(run, article) {
  const CM = require('../community');
  const pub = CM.articlePublishContent(article || {});
  return {
    contentType: 'community',
    title: pub.title,
    mainTitle: pub.title,
    summary: pub.firstParagraph || '',
    body: pub.bodyText,
    bodyHtml: pub.bodyHtml,
    html: pub.html,
    images: pub.images,
    imageCount: pub.imageCount,
    tags: '', action: '', risk: '',
    productName: '', platformName: '', productCode: '',
    shareClass: '', shareLabel: '', shareName: '', shareCode: '',
    _community: pub,
  };
}

function materialsBlock(m, opts) {
  const o = opts || {};
  if (m && m.contentType === 'community') {
    const lines = [];
    lines.push('【社区文章】');
    lines.push('文章标题：' + (m.title || '（未提供）'));
    const bodyText = String(m.body || '');
    lines.push('正文纯文本（按段落，保留换行）：');
    lines.push(bodyText.slice(0, 12000) || '（未提供）');
    const html = String(m.bodyHtml || '');
    if (/<(span|img)\b/i.test(html)) {
      lines.push('');
      lines.push('正文富文本 HTML（含加粗/字体颜色/图片位置，可直接写入支持 HTML 的正文编辑器；不要原样输出给用户）：');
      lines.push(html.slice(0, 20000));
    }
    const imgs = Array.isArray(o.communityImages) && o.communityImages.length ? o.communityImages : [];
    if (imgs.length) {
      lines.push('');
      lines.push('正文图片（按正文出现顺序，共 ' + imgs.length + ' 张，可用 upload_file 或编辑器图片上传按钮插入）：');
      imgs.forEach((im, i) => lines.push('图 ' + (i + 1) + '：' + (im.name ? (im.name + ' → ') : '') + im.path));
    } else if (m.imageCount) {
      lines.push('');
      lines.push('正文图片：共 ' + m.imageCount + ' 张（图片文件未就绪，如页面需要图片请停下说明）');
    } else {
      lines.push('');
      lines.push('正文图片：无');
    }
    if (imgs.length) lines.push('说明：正文纯文本不含图片占位，图片请按 HTML 中 <img> 的顺序或段落之间的对应位置插入。');
    return lines.join('\n');
  }
  const lines = [];
  lines.push('产品名称：' + (m.productName || '（未提供）'));
  if (m.platformName && m.platformName !== m.productName) lines.push('产品在平台上的显示名称：' + m.platformName);
  lines.push('产品代码：' + (m.productCode || '（未提供）'));
  lines.push('份额类别：' + (m.shareClass ? m.shareClass + '类' : '按页面默认'));
  if (m.shareName) lines.push('份额名称：' + m.shareName);
  if (m.shareCode) lines.push('份额代码：' + m.shareCode);
  lines.push('主标题：' + (m.mainTitle || '（未提供，保持页面默认或留空）'));
  lines.push('简要说明：' + (m.summary || '（未提供）'));
  lines.push('正文（按段落填写，保留原有分段）：');
  lines.push(m.body || '（未提供）');
  if (m.tags) lines.push('页面四角文案/标签：' + m.tags);
  if (m.action) lines.push('行动卡/引导语：' + m.action);
  if (m.risk) lines.push('风险提示：' + m.risk);
  lines.push('底图文件：' + (o.baseImagePath || 'workspace/baseImage.png'));
  return lines.join('\n');
}

const FLOW_ACTION_LABELS = {
  click: '点击',
  type: '输入',
  select: '选择',
  upload: '上传文件',
  scroll: '滚动',
  wait: '等待',
  submit: '提交（暂不执行）',
};

// 底稿日期 → 提报名称里的紧凑日期（MMDD，如 "11.26" → "1126"；"11.5" → "1105"）
function compactDraftDate(draft) {
  const d = draft || {};
  const raws = [d.date, d.dateLabel, d.dateKey];
  for (let i = 0; i < raws.length; i++) {
    const s = String(raws[i] === undefined || raws[i] === null ? '' : raws[i]).trim();
    if (!s) continue;
    const m = /(?:^|[^0-9])(\d{1,2})\s*[.\-\/月]\s*(\d{1,2})(?![0-9])/.exec(s);
    if (m) {
      const mm = Number(m[1]);
      const dd = Number(m[2]);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) return String(mm).padStart(2, '0') + String(dd).padStart(2, '0');
    }
  }
  return '';
}

// 把录制流程里的变量换成当前底稿/产品/份额对应的值；同时记录“录制旧值→本次新值”用于替换步骤标题里的旧产品/旧文案
function flowVariablePlan(flow, draft, product, run) {
  const isCommunity = isCommunityRun(run);
  const article = isCommunity ? loadCommunityArticle(run) : null;
  const m = isCommunity ? communityMaterials(run, article || {}) : buildMaterials(run, draft || {}, product || null);
  const vars = flow && Array.isArray(flow.variables) ? flow.variables : [];
  const resolved = {};
  if (!isCommunity) {
    try {
      const res = draftBind.resolveDraftValues(flow, draft || {}, {
        product: product || null,
        shareClass: run.shareClass || '',
        values: {},
      });
      if (res && res.values) Object.assign(resolved, res.values);
    } catch (e) { /* 录制流程可能未绑定变量，按默认值与材料覆盖 */ }
  }
  const shareDisplay = m.shareName && m.shareCode
    ? (m.shareName + '(' + m.shareCode + ')')
    : (m.shareName || m.shareCode || m.productName || '');
  const sc = String(run.shareClass || '').trim().toUpperCase();
  const productTexts = [m.productName, product && product.name]
    .concat(product && Array.isArray(product.aliases) ? product.aliases : [])
    .filter(Boolean)
    .join(' ');
  const out = {};
  const replacements = [];
  for (const v of vars) {
    if (!v || typeof v !== 'object') continue;
    const key = String(v.key || '').trim();
    if (!key) continue;
    const label = String(v.label || key).trim();
    const hay = (key + ' ' + label).toLowerCase();
    const oldVal = resolved[key] !== undefined && resolved[key] !== null && String(resolved[key]).trim() !== ''
      ? String(resolved[key]).trim()
      : String(v.defaultValue === undefined || v.defaultValue === null ? '' : v.defaultValue).trim();
    let val = oldVal;
    if (isCommunity) {
      const pub = m._community || {};
      if (/summary|摘要|简要说明/.test(hay)) { if (pub.firstParagraph) val = pub.firstParagraph; }
      else if (/body|content|正文|内容/.test(hay)) { if (pub.bodyText) val = pub.bodyText; }
      else if (/report\s*name|plan\s*name|提报名称/.test(hay)) { if (pub.title) val = pub.title; }
      else if (/title|标题|主题/.test(hay)) { if (pub.title) val = pub.title; }
    } else if (/main\s*title|主标题/.test(hay)) {
      if (m.mainTitle) val = m.mainTitle;
    } else if (/summary|简要说明|摘要/.test(hay)) {
      if (m.summary) val = m.summary;
    } else if (/product\s*keyword|搜索关键词|关键词/.test(hay)) {
      const def = String(val || '').trim();
      val = (def && productTexts.indexOf(def) >= 0) ? def : (m.productName || def);
    } else if (/product\s*name|配置产品|产品名称|选择产品/.test(hay)) {
      if (shareDisplay) val = shareDisplay;
    } else if (/report\s*name|plan\s*name|提报名称/.test(hay)) {
      if (sc && val) val = String(val).replace(/([A-Za-z])(类?\s*留存)/, function (m0, letter, tail) { return sc + tail; });
      const dateToken = compactDraftDate(draft);
      if (val && dateToken) {
        const sv = String(val);
        if (/留存\s*\d{1,2}[.\-\/]\d{1,2}/.test(sv)) {
          val = sv.replace(/(留存\s*)(\d{1,2})([.\-\/])(\d{1,2})/, function (m0, pre, mm, sep, dd) { return pre + dateToken.slice(0, 2) + sep + dateToken.slice(2); });
        } else if (/留存\s*\d{1,2}月\d{1,2}日?/.test(sv)) {
          val = sv.replace(/(留存\s*)\d{1,2}月\d{1,2}日?/, function (m0, pre) { return pre + Number(dateToken.slice(0, 2)) + '月' + Number(dateToken.slice(2)) + '日'; });
        } else if (/留存\s*\d{2,4}/.test(sv)) {
          val = sv.replace(/(留存\s*)\d{2,4}/, function (m0, pre) { return pre + dateToken; });
        } else if (/留存\s*$/.test(sv)) {
          val = sv + dateToken;
        }
      }
    }
    out[key] = val;
    if (oldVal && val && oldVal !== val && oldVal.length >= 2) replacements.push({ from: oldVal, to: val });
  }
  replacements.sort((a, b) => b.from.length - a.from.length);
  return { values: out, replacements };
}

function flowVariableValues(flow, draft, product, run) {
  return flowVariablePlan(flow, draft, product, run).values;
}

function buildFlowGuide(flow, run, draft, product) {
  const steps = flow && Array.isArray(flow.steps) ? flow.steps : [];
  if (!steps.length) return '';
  const plan = flowVariablePlan(flow, draft, product, run);
  const varMap = plan.values;
  const subst = (text) => {
    let s = String(text === undefined || text === null ? '' : text)
      .replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (m, k) => (varMap[k] !== undefined ? String(varMap[k]) : m));
    for (const rep of plan.replacements) {
      if (rep && rep.from && rep.from !== rep.to) s = s.split(rep.from).join(rep.to);
    }
    return s;
  };
  const lines = [];
  lines.push('【已录制的操作流程（必须严格按顺序执行，禁止跳过或自行找入口）】');
  lines.push('流程名称：' + String(flow.name || '未命名流程') + (flow.description ? '（' + String(flow.description) + '）' : ''));
  if (flow.startUrl) lines.push('录制起始网址：' + String(flow.startUrl));
  const vars = flow.variables && Array.isArray(flow.variables) ? flow.variables : [];
  const varTexts = [];
  for (const v of vars) {
    if (!v || typeof v !== 'object') continue;
    const key = String(v.key || '').trim();
    if (!key) continue;
    const val = subst('{{' + key + '}}');
    if (!val || val === '{{' + key + '}}') continue;
    varTexts.push(String(v.label || key) + '：' + String(val).replace(/\s+/g, ' ').slice(0, 200));
  }
  if (varTexts.length) lines.push('本次已按材料替换的流程变量：' + varTexts.join('；'));
  lines.push('录制的操作步骤（共 ' + steps.length + ' 步）：');
  steps.forEach((s, i) => {
    if (!s || typeof s !== 'object') return;
    const action = String(s.action || 'click').toLowerCase();
    const al = FLOW_ACTION_LABELS[action] || action;
    const target = s.target && typeof s.target === 'object' ? s.target : {};
    const bits = [];
    if (target.text) bits.push('目标文字：' + target.text);
    if (target.placeholder) bits.push('占位符：' + target.placeholder);
    if (target.selector) bits.push('选择器：' + target.selector);
    const val = subst(s.value);
    if (val) bits.push((action === 'type' || action === 'select' ? '输入/选择值：' : '值：') + String(val).replace(/\s+/g, ' ').slice(0, 300));
    if (s.waitFor) bits.push('等待出现：' + String(subst(s.waitFor)).slice(0, 120));
    if (s.verify) bits.push('完成后核对：' + String(subst(s.verify)).slice(0, 120));
    lines.push((i + 1) + '. [' + al + '] ' + subst(s.label || ('步骤 ' + (i + 1))) + (bits.length ? '（' + bits.join('；') + '）' : ''));
  });
  lines.push('流程执行规则：');
  lines.push('- 从第 1 步开始按顺序执行；每一步操作后都要确认页面已经响应（出现下一步的目标控件）再继续。');
  lines.push('- 流程里的输入值如与【本次材料】不一致，一律以【本次材料】为准（上面列出的变量已尽量替换成本次产品/份额/主标题/简要说明；如果步骤标题或录制值里仍出现旧产品、旧份额或旧文案，忽略旧值）。');
  lines.push('- 禁止点击录制流程以外的左侧导航、菜单、页签、链接、首页/返回等任何导航控件，以及流程步骤之外的“下一步”“上一步”“继续”“返回”“取消”“提交”“发布”“保存”“确认”等按钮；不要自己寻找发布入口或探索其他页面。');
  lines.push('- 如果当前页面缺少流程第 1 步的目标（例如没有“联合运营”），或某一步的按钮/字段找不到、页面状态与流程不符、或弹出与流程无关的页面，立即停止并调用 finish(result="NEED_USER: 卡在第N步……", success=False)，不要尝试其他路径或乱点。');
  lines.push('- 走完录制流程后，只允许停留在当前页面（不离开当前页、不点流程外按钮），在当前页内继续填写本次材料里尚缺的字段（正文、四角文案、风险提示、底图上传等）或展开下拉/富文本。严禁点击流程步骤之外的“下一步”“上一步”“继续”“返回”“取消”“提交”“发布”“保存”“确认”等按钮，即使点击后能看到更多待填字段也不要点击。如果剩余材料字段不在当前页面、必须点“下一步”或跳转才能填写，立即调用 finish(result="NEED_USER: 录制流程已走完，当前页缺少<缺少的字段>；流程未包含点击“下一步”，已停在这里，请确认是否继续", success=False) 停止并告知用户。');
  lines.push('- 如果录制流程最后包含点击最终提交/发布/保存并发布的步骤，现在不要执行该步骤：停在提交前，等用户确认后的下一阶段再提交。');
  return lines.join('\n');
}

function buildTask(a, phase, workspace, baseImagePath, resumed) {
  const run = a.run;
  const batch = a.batch;
  const isCommunity = isCommunityRun(run);
  let draft = null;
  let article = null;
  let m;
  const product = isCommunity ? null : products.getProduct(run.productId);
  if (isCommunity) {
    article = loadCommunityArticle(run);
    if (!article) throw new Error('社区文章不存在或已被删除');
    m = communityMaterials(run, article);
  } else {
    draft = require('../chiying').getDraft(run.draftId);
    m = buildMaterials(run, draft || {}, product);
  }
  const flow = a.runtime && a.runtime.flow ? a.runtime.flow : null;
  const ri = a.replayInfo || null;
  const replayDone = !!(ri && ri.mode === 'complete');
  const replayPartial = !!(ri && ri.mode === 'partial');
  let flowGuide = '';
  // 录制流程已由系统确定性回放完成时，不再把流程步骤喂给模型，只让它补齐剩余材料字段
  if (phase !== 'submit' && flow && !replayDone) {
    try { flowGuide = buildFlowGuide(flow, run, draft || {}, product); } catch (e) { flowGuide = ''; }
  }
  const wsFwd = String(workspace || '').replace(/\\/g, '/');
  const imgFwd = String(baseImagePath || '').replace(/\\/g, '/');
  const info = a.pageInfo || {};
  const pageLine = info.url
    ? ('当前内嵌浏览器页面：' + (info.title ? '「' + info.title + '」 ' : '') + info.url)
    : '当前内嵌浏览器页面：请用 page_info() 查看当前页。';
  const parts = [];
  const isSubmit = phase === 'submit';
  const totalPasses = batch && Array.isArray(batch.passes) ? batch.passes.length : 1;
  const passNo = Number(run.passIndex) + 1;
  if (resumed) {
    parts.push('用户已在内嵌浏览器中手动处理了页面上的阻碍（例如登录、验证或页面问题）。请从当前页面继续，不要从头重复已经成功完成的操作。');
    parts.push('');
  }
  if (isSubmit) {
    parts.push('请继续在内嵌浏览器当前页面上完成最终提交，只操作当前页面，不要新建标签页或访问无关网站。');
  } else if (flowGuide) {
    parts.push('请严格按下方【已录制的操作流程】从第 1 步开始顺序操作；流程走完后只允许在当前页面内完成本次发布内容的填写与上传，绝对不要点击流程步骤之外的“下一步”“上一步”“继续”“提交”“发布”“保存”“确认”“返回”“取消”等按钮，也不要离开当前页面。只能操作当前标签页，不要新建标签页，不要访问无关网站，不要输入或猜测账号密码，不要尝试处理验证码。');
  } else {
    parts.push('请在已打开的内嵌浏览器页面中完成本次发布内容的填写与上传。只操作当前页面，不要访问无关网站，不要输入或猜测账号密码，不要尝试处理验证码。');
  }
  if (isCommunity && !isSubmit) {
    parts.push('本任务是发布一篇社区文章：标题、正文（保留加粗/颜色/分段）与正文图片均以【本次材料】为准；只操作当前页面，不要自行改写正文内容。');
  }
  parts.push('');
  parts.push('【当前页面】');
  parts.push(pageLine);
  if (a.startUrl && a.startUrl !== info.url) parts.push('本任务的发布页地址：' + a.startUrl);
  if (!isSubmit && passNo > 1) {
    if (flowGuide) {
      parts.push('注意：这是第 ' + passNo + '/' + totalPasses + ' 遍发布（本遍只处理 ' + (run.shareClass ? run.shareClass + '类 份额' : '本遍份额') + '）。请从下方录制流程第 1 步开始重新按流程进入，并选择本遍对应的产品/份额（' + (run.shareClass ? run.shareClass + '类' : '本遍份额') + '），不要沿用上一遍的份额。');
    } else {
      parts.push('注意：这是第 ' + passNo + '/' + totalPasses + ' 遍发布（本遍只处理 ' + (run.shareClass ? run.shareClass + '类 份额' : '本遍份额') + '）。如果当前页面停留在上一遍的成功页或详情页，请先点击“再发布一篇/继续发布/新建发布”等按钮回到发布/编辑表单（没有该按钮时打开上面的发布页地址），再按本遍材料填写；不要沿用上一遍的份额。');
    }
  }
  if (!isSubmit && replayPartial && Number(ri.done) > 0) {
    parts.push('注意：系统已按录制流程自动完成前 ' + Number(ri.done) + ' 步（不需要重复），请直接从当前页面继续后续流程步骤' + (Number.isInteger(ri.failIndex) ? ('（从第 ' + (Number(ri.failIndex) + 1) + ' 步起）') : '') + '；如果当前页面已经处于后续步骤的状态，直接继续对应步骤即可。');
    parts.push('');
  }
  if (!isSubmit && replayDone) {
    parts.push('【录制流程已由系统自动执行完成】前 ' + Number(ri.done || 0) + ' 步已按录制流程在本机执行完毕，不需要你重复走流程，也不要再点击左侧导航、菜单、页签、链接或“下一步”“上一步”“继续”“返回”“取消”“提交”“发布”“保存”“确认”等按钮。');
    parts.push('你只需在当前页面把尚未填写的这些材料补齐：' + ((ri.missing && ri.missing.length) ? ri.missing.join('、') : '（按材料逐项核对）') + '；同样严禁点击提交/发布/保存按钮。');
    parts.push('');
  }
  if (flowGuide) {
    parts.push('');
    parts.push(flowGuide);
  }
  parts.push('');
  parts.push(isSubmit ? '【本次发布的材料（用于核对页面）】' : '【本次材料】');
  parts.push(materialsBlock(m, { baseImagePath: imgFwd || 'workspace/baseImage.png', communityImages: a.communityImages || [] }));
  parts.push('工作区目录：' + (wsFwd || workspace));
  parts.push('');
  parts.push('【可用工具】');
  parts.push('用 page_info()/list_tabs()/switch_tab() 定位页面；用 js()/cdp() 读取与填写 DOM；用 click_at_xy()/type_text()/press_key() 做真实交互；用 upload_file(selector, path) 给 file input 设文件；用 screenshot() 观察视觉布局。浏览器助手都是同步函数，直接调用，不要 await。');
  if (!isSubmit) {
    parts.push('');
    parts.push('【填写要求】');
    if (replayDone) {
      parts.push('1. 录制流程已由系统执行完成，你不需要再找入口或重走流程。先确认当前页面；如果页面要求登录、扫码、验证码、身份验证，或页面不是可填写的表单，立即调用 finish(result="NEED_USER: 简述原因", success=False)。');
      parts.push('1.1 只补齐上面列出的缺失材料字段：优先用 js()/cdp() 按字段标签/占位符定位并填写/上传，完成后读回确认；不要为了找字段而点击“下一步/上一步/继续/返回/取消/提交/发布/保存/确认”等按钮。');
    } else if (flowGuide) {
      parts.push('1. 你不是自己找入口：严格按上方【已录制的操作流程】执行。先确认当前页面；如果页面要求登录、扫码、验证码、身份验证，立即调用 finish(result="NEED_USER: 简述原因", success=False)。如果某一步的目标在当前页找不到、或页面状态与流程不符，不要尝试其他入口或乱点，立即调用 finish(result="NEED_USER: 卡在第N步……", success=False) 结束。');
    } else {
      parts.push('1. 先查看页面，确认是发布/编辑表单且已登录。如果页面要求登录、扫码、验证码、身份验证，或不是可填写的发布页面且找不到发布入口，不要反复尝试，立即调用 finish(result="NEED_USER: 简述原因", success=False) 结束。');
    }
    parts.push('2. 按页面字段填写材料：标题/主题→主标题；摘要/描述/导语→简要说明；正文/内容/详情→正文（保留分段）；标签/话题→标签；行动卡/引导语、风险提示按对应字段填写。产品/基金选择必须匹配产品名称与份额类别（有份额代码时优先按代码选）；本遍只选 ' + (run.shareClass ? run.shareClass + '类 份额' : '页面默认份额') + '，不要选成其他份额。页面没有对应字段的内容可以跳过，不要写到无关字段。');
    if (isCommunity) {
      parts.push('3. 社区文章正文中的图片按【本次材料】图片列表顺序上传/插入到正文对应位置（工作区路径已在材料中给出），每张上传后确认页面预览或文件名；标题填文章标题，正文保留加粗、字体颜色与分段。');
      parts.push('3.1 正文富文本：如果页面编辑器支持粘贴或写入 HTML，优先用材料中的正文富文本 HTML；否则逐段输入并按文本里的样式（加粗/颜色）设置，不要整段纯文本丢失样式。');
    } else {
      parts.push('3. 页面有主图/封面/图片上传控件时，用 upload_file(selector, "' + (imgFwd || 'baseImage.png') + '") 上传底图（工作区里已有 baseImage.png），并确认页面显示预览或文件名，不要只点上传按钮就结束。');
    }
    parts.push('4. 富文本编辑器要先聚焦编辑区，再输入或用 js 写入正文并触发 input 事件，最后读取页面确认文字确实已写入、分段正确。');
    parts.push('5. 如果页面字段校验报错（例如必填未填、格式不对），根据提示修正后重试；材料中确实没有的必填项如果无法确定，调用 finish(result="NEED_USER: 缺少……", success=False)，不要编造。');
    parts.push('6. 非常重要：所有内容填写并上传完成后，绝对不要点击最终提交/发布/保存并发布等按钮，也不要触发任何提交' + (flowGuide ? '（即使录制流程里有提交步骤，现在也不要执行，提交由用户确认后的下一阶段完成）' : '') + '。请检查一遍页面后调用 finish(result="' + (isCommunity ? 'READY: 已填写社区文章标题、正文及图片' : 'READY: 已填写<列出已填项与底图上传结果>') + '", success=True)。');
    parts.push('7. 特别重要：录制流程里没有出现的按钮/链接一律不要点，尤其是“下一步”“上一步”“继续”“返回”“取消”“提交”“发布”“保存”“确认”（即使点击后能看到更多待填字段）。如果当前页可填的内容已填完，但材料里还有主标题/正文/标签/风险提示/底图等没有填，说明它们在别的页面，立即调用 finish(result="NEED_USER: 录制流程已走完，当前页缺少<缺少的字段>；流程未包含点击“下一步”，已停止，请确认是否继续", success=False)。');
    parts.push('8. 完成后只返回简短结果，不要输出大段 HTML 或整页文字。');
  } else {
    parts.push('');
    parts.push('【提交要求】');
    parts.push(isCommunity ? '1. 先核对当前页面已填写的标题、正文文字/样式与正文图片是否与上面的材料一致；如果有遗漏或错误，先修正。' : '1. 先核对当前页面已填写的标题、摘要、正文、产品/份额、底图是否与上面的材料一致；如果有遗漏或错误，先修正。');
    parts.push('2. 确认无误后点击最终提交/发布按钮（如“发布”“提交”“立即发布”“保存并发布”等）；如果出现二次确认弹窗，选择确认提交。');
    parts.push('3. 等待页面反馈，确认出现成功提示（如“发布成功”“提交成功”）或跳转到成功页/列表页。如果页面提示校验错误，根据提示修正后重试。');
    parts.push('4. 如果出现登录/验证码/身份验证或无法继续，调用 finish(result="NEED_USER: 原因", success=False)。');
    parts.push('5. 提交成功后调用 finish(result="已发布：<简述页面成功提示，并列出标题、产品、份额等关键信息>", success=True)。重试后仍失败则调用 finish(result="FAILED: 原因", success=False)。');
    parts.push('6. 只提交一次，不要重复点击提交按钮。');
  }
  return parts.join('\n');
}

/* ---------- 子进程事件处理 ---------- */

function killProc(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
    } else {
      try { proc.kill('SIGKILL'); } catch (e) { /* ignore */ }
    }
  } catch (e) { /* ignore */ }
}

function finalizeActive(a, status, opts) {
  if (!a || a.finished) return;
  a.finished = true;
  a.proc = null;
  const run = a.run;
  const batch = a.batch;
  const now = iso();
  const o = opts || {};
  markRunningSteps(run, status === 'failed' ? 'failed' : 'ok');
  run.pending = null;
  if (status === 'done') {
    run.status = 'done';
    run.summary = String(o.summary || run.summary || 'AI 已提交发布').slice(0, 600);
    run.error = null;
    run.endedAt = now;
    pushLog(run, 'ok', 'AI 实时操作完成：' + clip(run.summary, 200));
  } else if (status === 'failed') {
    run.status = 'failed';
    run.error = String(o.error || 'AI 实时操作失败').slice(0, 500);
    run.endedAt = now;
    pushLog(run, 'err', 'AI 实时操作失败：' + run.error);
  } else {
    run.status = 'stopped';
    run.error = null;
    run.endedAt = now;
    pushLog(run, 'warn', 'AI 实时操作已停止');
  }
  run.currentStepIndex = Math.max(-1, (run.steps || []).length - 1);
  stopGuardWatch(a);
  setCheckpoint(run, {
    canResume: status !== 'done',
    status: run.status,
    phase: status === 'done' ? 'done' : ((run.checkpoint && run.checkpoint.phase) || a.phase || 'fill'),
    submitClicked: !!a.submitClicked,
    pending: status === 'done' ? null : (run.pending ? run.pending.type : null),
  });
  clearRunGuards().catch(() => {});
  persistRun(run);
  if (active === a) active = null;
  if (!batch) return;
  const pass = batch.passes && batch.passes[a.passIndex];
  if (pass) {
    pass.status = run.status;
    pass.error = run.error || '';
    pass.endedAt = now;
  }
  const hasNext = status === 'done' && a.passIndex + 1 < ((batch.passes && batch.passes.length) || 0);
  if (hasNext) {
    batch.status = 'running';
    batch.error = null;
    batch.currentRunId = '';
    saveBatch(batch);
    const rt = runtimes.get(batch.id) || a.runtime || {};
    setTimeout(() => {
      const cur = loadBatch(batch.id) || batch;
      launchPass(cur, a.passIndex + 1, rt);
    }, 700);
    return;
  }
  if (Array.isArray(batch.passes)) {
    for (let i = a.passIndex + 1; i < batch.passes.length; i++) {
      const p = batch.passes[i];
      if (p && p.status === 'pending') { p.status = 'skipped'; p.error = status === 'failed' ? '前一遍失败，未执行' : (status === 'stopped' ? '前一遍已停止' : ''); }
    }
  }
  batch.status = status === 'done' ? 'done' : (status === 'failed' ? 'failed' : 'stopped');
  batch.error = status === 'failed' ? (run.error || '运行失败') : (status === 'stopped' ? '运行已停止' : null);
  batch.endedAt = now;
  batch.currentRunId = run.id;
  batch.currentIndex = a.passIndex;
  saveBatch(batch);
  runtimes.delete(batch.id);
}

function handleResult(a, ev) {
  const phase = a.phase || 'fill';
  const text = String(ev.text || '').trim();
  const status = String(ev.status || 'error');
  if (a.stopRequested || a.finished) return;
  if (status !== 'completed') {
    finalizeActive(a, 'failed', { error: text || ev.error || ('AI 未完成操作（' + status + '）') });
    return;
  }
  const needUser = /NEED_USER\s*[:：]?/i.test(text) || /^(?:需要用户|需要人工)/.test(text);
  const failTag = /^(?:FAILED|失败)\s*[:：]/i.test(text);
  if (needUser) {
    markRunningSteps(a.run, 'ok');
    const msg = text.replace(/^.*?NEED_USER\s*[:：]?\s*/i, '').trim().slice(0, 500) || 'AI 需要你在内嵌浏览器中手动处理后继续。';
    a.run.status = 'waiting_user';
    a.run.pending = {
      type: 'manual', phase,
      message: msg,
      stepLabel: phase === 'submit' ? '提交阶段需要人工处理' : '填写阶段需要人工处理',
      stepIndex: Math.max(0, (a.run.steps || []).length - 1),
      createdAt: iso(),
    };
    a.run.currentStepIndex = Math.max(-1, (a.run.steps || []).length - 1);
    pushLog(a.run, 'warn', 'AI 需要人工处理：' + msg);
    setCheckpoint(a.run, { phase: phase, kind: 'ai', pending: 'manual', canResume: true });
    persistRun(a.run);
    a.proc = null;
    return;
  }
  if (ev.success === false || failTag) {
    const err = text.replace(/^(?:FAILED|失败)\s*[:：]?\s*/i, '').trim().slice(0, 500) || 'AI 报告操作失败';
    finalizeActive(a, 'failed', { error: err });
    return;
  }
  if (phase === 'fill') {
    markRunningSteps(a.run, 'ok');
    const brief = text.replace(/^READY\s*[:：]?\s*/i, '').trim().slice(0, 220);
    a.run.status = 'waiting_confirm';
    a.run.pending = {
      type: 'confirm', phase: 'fill',
      message: 'AI 已完成填写与上传，等待你确认后提交发布。' + (brief ? '（' + brief + '）' : ''),
      stepLabel: '提交前确认',
      stepIndex: Math.max(0, (a.run.steps || []).length - 1),
      createdAt: iso(),
    };
    a.run.currentStepIndex = Math.max(-1, (a.run.steps || []).length - 1);
    pushLog(a.run, 'warn', 'AI 已填写完成，等待你确认提交…');
    setCheckpoint(a.run, { phase: 'submit', fillComplete: true, submitClicked: false, canResume: true, pending: 'confirm', approved: false });
    persistRun(a.run);
    a.proc = null;
    return;
  }
  finalizeActive(a, 'done', { summary: text.replace(/^已发布\s*[:：]?\s*/, '').trim().slice(0, 500) || 'AI 已提交发布' });
}

function handleWorkerEvent(a, child, ev, state) {
  if (!a || a.finished || a.proc !== child) return;
  const run = a.run;
  if (ev.kind === 'log') {
    const msg = String(ev.msg === undefined || ev.msg === null ? '' : ev.msg);
    const m = /^step (\d+): ([\s\S]*)$/.exec(msg);
    if (m) {
      markRunningSteps(run, 'ok');
      const first = String(m[2] || '').split(/\r?\n/)[0].trim().slice(0, 180);
      const idx = (run.steps || []).length;
      if (!Array.isArray(run.steps)) run.steps = [];
      run.steps.push({
        index: idx,
        label: 'AI 操作第 ' + (idx + 1) + ' 步',
        action: 'AI',
        status: 'running',
        message: first || '执行页面操作',
        thought: '',
        screenshot: null,
      });
      run.currentStepIndex = idx;
      pushLog(run, 'info', 'AI 操作步骤 ' + (idx + 1) + '：' + (first || '执行页面操作'));
      persistRun(run);
      return;
    }
    if (/^Task:/.test(msg)) return;
    const lv = String(ev.level || 'INFO').toUpperCase();
    if (lv === 'ERROR') {
      pushLog(run, 'err', clip(msg, 300));
      persistRun(run);
    } else if (lv === 'WARNING') {
      pushLog(run, 'warn', clip(msg, 300));
      persistRun(run);
    } else if (/completed in|Judge:/.test(msg)) {
      pushLog(run, 'info', clip(msg, 300));
      persistRun(run);
    }
    return;
  }
  if (ev.kind === 'result') {
    state.handledResult = true;
    handleResult(a, ev);
    return;
  }
  if (ev.kind === 'error') {
    state.handledResult = true;
    finalizeActive(a, 'failed', { error: 'AI 子进程异常：' + String(ev.message || '未知错误').slice(0, 400) });
  }
}

/* ---------- 确定性回放优先：录制流程能直接执行的步骤不再交给大模型 ---------- */

const SUBMIT_ERROR_HINTS = [
  '请完善', '不能为空', '请先选择', '请选择商品', '提交失败', '发布失败', '保存失败',
  '操作失败', '格式不正确', '输入有误', '请检查后', '校验失败', '提交出错', '请填写完整',
];

function flowTerminators(flow) {
  const steps = flow && Array.isArray(flow.steps) ? flow.steps : [];
  const out = [];
  steps.forEach((s, i) => {
    if (!s || typeof s !== 'object') return;
    if (String(s.action || '').toLowerCase() === 'submit' || s.confirm === true) out.push(i);
  });
  return out;
}

// 步数预算：用户显式指定时优先；否则按流程长度 / 剩余字段数量自动计算（比写死 40 更贴合实际）
function computeBudget(a, phase, flow, replayInfo) {
  const isSubmit = phase === 'submit';
  const user = Number(a && a.maxSteps) || 0;
  if (user > 0) return isSubmit ? Math.max(8, Math.min(50, user)) : Math.max(12, Math.min(80, user));
  if (isSubmit) return 16;
  if (!flow) return 40;
  if (replayInfo && replayInfo.mode === 'complete') {
    const miss = Array.isArray(replayInfo.missing) ? replayInfo.missing.length : 0;
    return Math.max(12, Math.min(40, miss * 3 + 8));
  }
  if (replayInfo && replayInfo.mode === 'partial') {
    const remain = Math.max(1, Number(replayInfo.total || 0) - Number(replayInfo.done || 0));
    return Math.max(16, Math.min(80, remain * 3 + 12));
  }
  return Math.max(20, Math.min(80, (Array.isArray(flow.steps) ? flow.steps.length : 0) * 3 + 12));
}

function buildExtraSystem(flow, ri) {
  if (!flow) return '';
  const base = '本任务必须严格依照用户录制的操作流程执行：只按任务中列出的流程步骤顺序操作当前页面，禁止点击流程以外的左侧导航、菜单、页签、链接或自行寻找入口；流程走完后只在当前页面补齐材料，严禁点击流程步骤之外的“下一步”“上一步”“继续”“返回”“取消”“提交”“发布”“保存”“确认”等按钮，剩余字段不在当前页时必须调用 finish(result="NEED_USER: 原因", success=False) 停下，不得自行进入下一页；流程中涉及产品、份额、标题、文案等值一律以本次材料为准；任何一步找不到目标或页面不符，立即调用 finish(result="NEED_USER: 原因", success=False) 停止，不要尝试其他路径或乱点。';
  if (ri && ri.mode === 'complete') {
    return '系统已按用户录制的操作流程自动完成前面的流程步骤。你只允许在当前页面补齐任务中列出的缺失材料字段；禁止重新走流程，禁止点击左侧导航、菜单、页签、链接，严禁点击“下一步”“上一步”“继续”“返回”“取消”“提交”“发布”“保存”“确认”等按钮；找不到缺失字段对应的控件时立即调用 finish(result="NEED_USER: 原因", success=False) 停止。';
  }
  if (ri && ri.mode === 'partial' && Number(ri.done) > 0) {
    return '系统已按录制流程自动完成前 ' + Number(ri.done) + ' 步，请从后续步骤继续（不要重复已完成步骤）。' + base;
  }
  return base;
}

function materialNorm(s) { return String(s === undefined || s === null ? '' : s).replace(/\s+/g, ''); }

function stepsStepTexts(steps) {
  return (steps || []).map((s) => {
    const t = (s && s.target) || {};
    return materialNorm([s && s.value, t.text, t.placeholder, s && s.waitFor, s && s.verify].join(' '));
  });
}

// 只有某一步的输入/校验值完整包含该字段（长文本同时核对开头与结尾）才算流程已覆盖，
// 避免“录制时只输入了正文前半段”被误判为已填写而跳过 AI 补齐
function textCoveredBy(stepTexts, text) {
  const full = materialNorm(text);
  if (!full) return true;
  if (full.length <= 48) return stepTexts.some((v) => v.indexOf(full) >= 0);
  const head = full.slice(0, 24);
  const tail = full.slice(-24);
  return stepTexts.some((v) => v.indexOf(full) >= 0 || (v.indexOf(head) >= 0 && v.indexOf(tail) >= 0));
}

// 对比本次材料与回放步骤：哪些字段录制流程里根本没有，需要 AI 在当前页补齐
function missingMaterialFields(run, draft, product, steps) {
  const missing = [];
  const stepTexts = stepsStepTexts(steps);
  const uploadCount = (steps || []).filter((s) => s && String(s.action || '').toLowerCase() === 'upload').length;
  if (isCommunityRun(run)) {
    const art = loadCommunityArticle(run);
    if (!art) return ['社区文章'];
    const m = communityMaterials(run, art);
    if (m.title && !textCoveredBy(stepTexts, m.title)) missing.push('文章标题');
    if (m.body && !textCoveredBy(stepTexts, m.body)) missing.push('正文');
    const imageCount = Array.isArray(m.images) ? m.images.length : (Number(m.imageCount) || 0);
    if (imageCount > 0 && uploadCount < imageCount) missing.push('正文图片');
    return missing;
  }
  const m = buildMaterials(run, draft || {}, product || null);
  if (m.mainTitle && !textCoveredBy(stepTexts, m.mainTitle)) missing.push('主标题');
  if (m.summary && !textCoveredBy(stepTexts, m.summary)) missing.push('简要说明');
  if (m.body && !textCoveredBy(stepTexts, m.body)) missing.push('正文');
  if (m.tags && !textCoveredBy(stepTexts, m.tags)) missing.push('标签/四角文案');
  if (m.action && !textCoveredBy(stepTexts, m.action)) missing.push('行动卡/引导语');
  if (m.risk && !textCoveredBy(stepTexts, m.risk)) missing.push('风险提示');
  if (uploadCount < 1) missing.push('底图');
  return missing;
}

function setCheckpoint(run, patch) {
  if (!run) return;
  const prev = run.checkpoint && typeof run.checkpoint === 'object' ? run.checkpoint : {};
  run.checkpoint = Object.assign({}, prev, patch || {}, { at: iso() });
}

// 本次运行允许访问的站点来源：当前页、起始页、流程录制起始页
function guardOrigins(a, flow) {
  const out = [];
  const add = (u) => {
    const s = String(u || '').trim();
    if (!/^https?:\/\//i.test(s)) return;
    try {
      const uo = new URL(s);
      if (out.indexOf(uo.origin) < 0) out.push(uo.origin);
    } catch (e) { /* ignore */ }
  };
  if (a && Array.isArray(a.resumeOrigins) && a.resumeOrigins.length) {
    // 续跑时沿用上次断点记录的站点白名单，不把当前页（可能是异常跳转页）自动加入白名单
    a.resumeOrigins.forEach(add);
    add(a && a.startUrl);
    add(a && a.runtime && a.runtime.startUrl);
  } else {
    add(a && a.startUrl);
    if (a && a.pageInfo && a.pageInfo.url) add(a.pageInfo.url);
    add(a && a.runtime && a.runtime.startUrl);
  }
  if (flow && flow.startUrl) {
    const raw = String(flow.startUrl).trim();
    if (/^https?:\/\//i.test(raw)) add(raw);
    else if (raw) add('http://' + raw.replace(/^\/+/, ''));
  }
  return out;
}

async function setupRunGuards(a, flow, phase) {
  const browser = runner.currentBrowser();
  if (!browser) return null;
  const run = a.run;
  const origins = guardOrigins(a, flow);
  try { await browser.setNetworkGuard(origins); } catch (e) { /* ignore */ }
  const mode = phase === 'submit' ? 'submit' : 'fill';
  try { await guards.installPageGuard(browser, mode, { reset: true }); } catch (e) { /* ignore */ }
  setCheckpoint(run, { guardMode: mode, allowedOrigins: origins });
  const notes = [];
  if (origins.length) notes.push('禁止站外跳转（' + origins.join('、') + '）');
  notes.push(phase === 'submit' ? '提交阶段只允许一次提交，重复点击会被拦截' : '填写阶段禁止提交类点击/表单提交');
  pushLog(run, 'info', '硬约束已启用：' + notes.join('；'));
  persistRun(run);
  startGuardWatch(a, browser);
  return browser;
}

function startGuardWatch(a, browser) {
  stopGuardWatch(a);
  if (!browser) return;
  a._guardBlockedCount = -1;
  a._guardTimer = setInterval(async () => {
    if (!a || a.finished || a.stopRequested) { stopGuardWatch(a); return; }
    try {
      const st = await guards.getGuardState(browser);
      if (st && typeof st.blocked === 'number') {
        if (a._guardBlockedCount < 0) a._guardBlockedCount = st.blocked;
        else if (st.blocked > a._guardBlockedCount) {
          a._guardBlockedCount = st.blocked;
          const last = st.last || {};
          pushLog(a.run, 'warn', '硬约束已拦截：' + (last.kind || '提交类操作') + (last.text ? '「' + last.text + '」' : ''));
          persistRun(a.run);
        }
      }
      if (browser.lastBlockedNav && browser.lastBlockedNav !== a._lastBlockedNav) {
        a._lastBlockedNav = browser.lastBlockedNav;
        pushLog(a.run, 'warn', '硬约束已拦截站外跳转：' + String(browser.lastBlockedNav).slice(0, 180));
        persistRun(a.run);
      }
    } catch (e) { /* ignore */ }
  }, 500);
  try { if (a._guardTimer.unref) a._guardTimer.unref(); } catch (e) { /* ignore */ }
}

function stopGuardWatch(a) {
  if (a && a._guardTimer) {
    try { clearInterval(a._guardTimer); } catch (e) { /* ignore */ }
    a._guardTimer = null;
  }
}

async function clearRunGuards() {
  const browser = runner.currentBrowser();
  if (!browser) return;
  try { await guards.clearPageGuard(browser); } catch (e) { /* ignore */ }
  try { await browser.clearNetworkGuard(); } catch (e) { /* ignore */ }
}

async function runDeterministicFill(a, flow, resolved, preCount, opts) {
  const run = a.run;
  const browser = runner.currentBrowser();
  if (!browser) return null;
  const o = opts || {};
  const fromIndex = Math.max(0, Number(o.fromIndex) || 0);
  const runDir = store.runDir(run.id);
  fs.mkdirSync(runDir, { recursive: true });
  const t0 = Date.now();
  const fullSteps = [];
  let effectiveTo = preCount;
  let unresolvedAt = -1;
  let unresolvedErr = '';
  for (let i = 0; i < preCount; i++) {
    const item = resolved[i];
    if (!item || !item.ok) {
      effectiveTo = i;
      unresolvedAt = i;
      unresolvedErr = (item && item.error) || '流程变量未解析';
      break;
    }
    fullSteps.push(item.step);
  }
  const startAt = Math.min(fromIndex, effectiveTo);
  if (startAt > 0) pushLog(run, 'info', '从断点第 ' + (startAt + 1) + ' 步继续回放（前 ' + startAt + ' 步已完成，跳过）…');
  else pushLog(run, 'info', '开始按录制流程直接回放前 ' + effectiveTo + ' 步（不再逐步调用模型）…');
  setCheckpoint(run, {
    phase: 'fill', kind: 'replay', replayDone: startAt, total: preCount,
    failIndex: null, failStep: '', flowId: String((flow && flow.id) || ''),
    startUrl: a.startUrl || '', canResume: true, submitClicked: false, fillComplete: false,
  });
  persistRun(run);
  const prevShouldStop = browser.shouldStop;
  browser.shouldStop = () => a.stopRequested;
  let result = { ok: true, results: [] };
  try {
    const execSteps = fullSteps.slice(startAt, effectiveTo);
    if (execSteps.length > 0) {
      result = await replay.runSteps({
        browser: browser,
        steps: execSteps,
        from: 0,
        to: execSteps.length,
        shouldStop: () => a.stopRequested,
        doStep: runner.doStep,
        onBefore: async (i, step) => {
          if (a.finished || a.stopRequested) { const e = new Error('用户已停止'); e.stopped = true; throw e; }
          const orig = startAt + i;
          const label = step.label || step.action || ('步骤 ' + (orig + 1));
          if (!Array.isArray(run.steps)) run.steps = [];
          const idx = run.steps.length;
          run.steps.push({ index: idx, label: label, action: step.action || 'click', status: 'running', message: '系统回放（无需模型）', thought: '', screenshot: null });
          run.currentStepIndex = idx;
          pushLog(run, 'info', '回放第 ' + (orig + 1) + ' 步：' + label);
          persistRun(run);
        },
        onAfter: async (i, step, ok, err, label) => {
          // 运行已被停止/收尾：不再写回旧记录，避免覆盖后续续跑的新状态
          if (a.finished || a.stopRequested) { const e = new Error('用户已停止'); e.stopped = true; throw e; }
          const orig = startAt + i;
          const st = (run.steps || [])[run.steps.length - 1];
          let stepOk = ok;
          let stepErr = err;
          // 硬约束 1：填写阶段回放步骤不得是提交类操作（提交只在用户确认后的提交阶段执行）
          if (stepOk) {
            const tgtText = (step && step.target && step.target.text) || '';
            const checkText = tgtText || label;
            if (guards.isSubmitLike(checkText)) {
              stepOk = false;
              stepErr = '硬约束拦截：回放步骤疑似提交类操作，已停止回放';
            }
          }
          // 硬约束 2：回放后页面不得跳到站外地址
          if (stepOk && typeof browser._guardAllowsUrl === 'function') {
            try {
              const cur = await browser.currentPageInfo();
              const url = cur && cur.url ? String(cur.url) : '';
              if (url && /^https?:/i.test(url) && !browser._guardAllowsUrl(url)) {
                stepOk = false;
                stepErr = '硬约束拦截：页面跳转到站外地址 ' + url;
              }
            } catch (e) { /* 读取当前地址失败不误判 */ }
          }
          if (st) {
            st.status = stepOk ? 'ok' : 'failed';
            st.message = stepOk ? '系统回放完成' : stepErr;
            try {
              const shotName = 'replay-' + (orig + 1) + '.png';
              await browser.screenshot(path.join(runDir, shotName));
              st.screenshot = '/api/autoop/runs/' + run.id + '/screenshot/' + shotName;
            } catch (e) { /* 截图失败不阻断 */ }
          }
          if (a.finished || a.stopRequested) { const e = new Error('用户已停止'); e.stopped = true; throw e; }
          if (stepOk) {
            pushLog(run, 'ok', '回放第 ' + (orig + 1) + ' 步完成：' + label);
            setCheckpoint(run, { replayDone: orig + 1, failIndex: null, failStep: '' });
          } else {
            pushLog(run, 'warn', '回放第 ' + (orig + 1) + ' 步未成功：' + label + '（' + stepErr + '），改由 AI 继续');
            setCheckpoint(run, { replayDone: orig, failIndex: orig, failStep: label, error: stepErr });
          }
          persistRun(run);
          if (!stepOk && ok) return { forceFail: true, error: stepErr };
          return null;
        },
      });
    }
  } finally {
    browser.shouldStop = prevShouldStop;
  }
  if (a.finished || a.stopRequested) {
    const e = new Error('用户已停止');
    e.stopped = true;
    throw e;
  }
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  const okCount = (result.results || []).filter((r) => r.ok).length;
  const done = startAt + okCount;
  const relFail = Number.isInteger(result.failedIndex) ? result.failedIndex : -1;
  const absFail = relFail >= 0 ? (startAt + relFail) : -1;
  const isComm = isCommunityRun(run);
  let draftObj = null;
  let productObj = null;
  if (!isComm) {
    try { draftObj = require('../chiying').getDraft(run.draftId); } catch (e) { draftObj = null; }
    try { productObj = products.getProduct(run.productId); } catch (e) { productObj = null; }
  }
  if (result.ok && unresolvedAt < 0 && done === preCount) {
    const missing = missingMaterialFields(run, draftObj, productObj, fullSteps);
    pushLog(run, 'ok', '录制流程回放完成：' + done + ' 步，用时 ' + elapsed + ' 秒' + (missing.length ? ('；仍需补齐：' + missing.join('、')) : '；材料字段已全部覆盖'));
    const info = { mode: 'complete', done: done, total: preCount, missing: missing };
    a.replayInfo = info;
    setCheckpoint(run, {
      phase: 'fill', kind: 'replay', replayDone: done, total: preCount, missing: missing,
      fillComplete: missing.length === 0, failIndex: null, failStep: '', canResume: true,
      submitClicked: false, startUrl: a.startUrl || '', replayInfo: info,
    });
    persistRun(run);
    return info;
  }
  const failIdx = unresolvedAt >= 0 ? unresolvedAt : (absFail >= 0 ? absFail : done);
  const failStep = unresolvedAt >= 0
    ? ('步骤 ' + (unresolvedAt + 1))
    : (((fullSteps[failIdx] && fullSteps[failIdx].label) || (result.results[relFail] && result.results[relFail].label) || ('步骤 ' + (failIdx + 1))));
  const failErr = unresolvedAt >= 0 ? unresolvedErr : (result.error || '回放未完成');
  pushLog(run, 'warn', '系统回放停在 ' + done + '/' + preCount + ' 步：' + failStep + '（' + failErr + '），改由 AI 从当前页面继续');
  const info = { mode: 'partial', done: done, total: preCount, failIndex: failIdx, failStep: failStep, error: failErr, missing: [] };
  a.replayInfo = info;
  setCheckpoint(run, {
    phase: 'fill', kind: 'replay', replayDone: done, total: preCount, failIndex: failIdx, failStep: failStep,
    error: failErr, fillComplete: false, canResume: true, submitClicked: false, replayInfo: info,
  });
  persistRun(run);
  return info;
}

// 返回 true 表示提交阶段已处理（成功 / 等待人工确认）；返回 false 表示未点到按钮或无法回放，交给 AI 兜底
async function runDeterministicSubmit(a, step, submitIndex) {
  const run = a.run;
  const browser = runner.currentBrowser();
  if (!browser) return false;
  const runDir = store.runDir(run.id);
  fs.mkdirSync(runDir, { recursive: true });
  const label = step.label || '提交发布';
  const timeoutMs = Math.max(3000, Number(step.timeoutMs) || 15000);
  if (!Array.isArray(run.steps)) run.steps = [];
  const idx = run.steps.length;
  const st = { index: idx, label: label, action: 'submit', status: 'running', message: '系统回放提交（无需模型）', thought: '', screenshot: null };
  run.steps.push(st);
  run.currentStepIndex = idx;
  pushLog(run, 'info', '系统回放提交步骤：' + label);
  setCheckpoint(run, { phase: 'submit', fillComplete: true, kind: 'replay', submitClicked: false, canResume: true, approved: true });
  persistRun(run);
  const prevShouldStop = browser.shouldStop;
  browser.shouldStop = () => a.stopRequested;
  let clicked = false;
  let verifyErr = '';
  let beforeUrl = '';
  try {
    beforeUrl = String(((await browser.currentPageInfo()) || {}).url || '');
    await browser.click(step.target || {}, timeoutMs, 'submit');
    clicked = true;
    pushLog(run, 'info', '已点击提交按钮，等待页面反馈…');
    if (step.waitFor) {
      const w = await browser.waitFor(step.waitFor, timeoutMs);
      if (!w || !w.ok) verifyErr = '等待「' + step.waitFor + '」出现超时';
    }
    if (!verifyErr && step.verify) {
      const ok = await browser.pageContains(step.verify);
      if (!ok) verifyErr = '页面未出现「' + step.verify + '」';
    }
    if (!verifyErr && !step.waitFor && !step.verify) {
      const hint = await browser.findTextHint(SUBMIT_ERROR_HINTS);
      if (hint) {
        verifyErr = '页面出现报错提示「' + hint + '」';
      } else {
        const successHints = ['发布成功', '提交成功', '提报成功', '保存成功', '操作成功', '已发布', '提交完成'];
        const deadline = Date.now() + 4000;
        let ok = false;
        while (Date.now() < deadline && !ok) {
          const hit = await browser.findTextHint(successHints);
          if (hit) { ok = true; break; }
          let nowUrl = beforeUrl;
          try { nowUrl = String(((await browser.currentPageInfo()) || {}).url || ''); } catch (e) { nowUrl = beforeUrl; }
          if (nowUrl && beforeUrl && nowUrl !== beforeUrl) { ok = true; break; }
          await new Promise((r) => setTimeout(r, 150));
        }
        if (!ok) verifyErr = '点击后未检测到成功提示或页面跳转';
      }
    }
  } catch (e) {
    if (e && e.stopped) throw e;
    if (!clicked) {
      if (a.finished || a.stopRequested) return true;
      st.status = 'skipped';
      st.message = '系统回放未找到提交按钮，改由 AI 提交';
      pushLog(run, 'warn', '系统回放提交未点到按钮：' + String((e && e.message) || e) + '，改由 AI 提交…');
      persistRun(run);
      return false;
    }
    verifyErr = String((e && e.message) || e);
  } finally {
    browser.shouldStop = prevShouldStop;
  }
  if (a.finished || a.stopRequested) return true;
  try {
    const shotName = 'submit.png';
    await browser.screenshot(path.join(runDir, shotName));
    st.screenshot = '/api/autoop/runs/' + run.id + '/screenshot/' + shotName;
  } catch (e) { /* ignore */ }
  if (!verifyErr) {
    st.status = 'ok';
    st.message = '系统回放提交成功';
    pushLog(run, 'ok', '系统回放提交成功：' + label + (step.waitFor ? '（已检测到「' + step.waitFor + '」）' : ''));
    finalizeActive(a, 'done', { summary: '已发布：系统按录制流程点击「' + label + '」并检测到成功反馈' });
    return true;
  }
  // 已点击提交但没看到成功反馈：不再自动重复点击，交给人工确认
  a.submitClicked = true;
  setCheckpoint(run, { phase: 'submit', fillComplete: true, kind: 'replay', submitClicked: true, canResume: true, pending: 'manual' });
  st.status = 'waiting';
  st.message = verifyErr;
  run.status = 'waiting_user';
  run.pending = {
    type: 'manual', phase: 'submit', stepIndex: submitIndex, stepLabel: label,
    message: '系统已点击提交按钮，但还没有看到成功提示（' + verifyErr + '）。请在内嵌浏览器里确认是否已经提交成功（不要重复点击提交）；确认成功后点「我已完成，继续」。',
    createdAt: iso(),
  };
  pushLog(run, 'warn', '系统已点击提交但未检测到成功反馈：' + verifyErr + '，等待人工确认（不会自动重复提交）');
  persistRun(run);
  return true;
}

function runPhase(a, phase, resumed) {
  if (!a || a.finished || a.stopRequested) return;
  runPhaseAsync(a, phase, resumed).catch((e) => {
    if (!a || a.finished) return;
    if (a.stopRequested) { finalizeActive(a, 'stopped', {}); return; }
    finalizeActive(a, 'failed', { error: '操作准备失败：' + String((e && e.message) || e).slice(0, 400) });
  });
}

async function runPhaseAsync(a, phase, resumed) {
  if (!a || a.finished || a.stopRequested) return;
  const run = a.run;
  let baseImagePath = '';
  const communityImages = [];
  const ws = path.join(store.runDir(run.id), 'ai-workspace');
  if (isCommunityRun(run)) {
    try {
      const CM = require('../community');
      const art = loadCommunityArticle(run);
      if (!art) throw new Error('社区文章不存在');
      fs.mkdirSync(ws, { recursive: true });
      const imgs = Array.isArray(art.images) ? art.images : [];
      imgs.forEach((im, idx) => {
        const src = CM.articleImageFile(art.id, im.file);
        if (!src || !fs.existsSync(src)) return;
        const ext = path.extname(im.file || '') || '.png';
        const dst = path.join(ws, 'image_' + (idx + 1) + ext);
        fs.copyFileSync(src, dst);
        communityImages.push({ path: dst, name: im.file || '' });
      });
    } catch (e) {
      finalizeActive(a, 'failed', { error: '读取社区文章失败：' + (e && e.message ? e.message : e) });
      return;
    }
  } else {
    try {
      const CY = require('../chiying');
      const bi = CY.getBaseImage(run.draftId);
      if (bi && bi.file && fs.existsSync(bi.file)) {
        fs.mkdirSync(ws, { recursive: true });
        baseImagePath = path.join(ws, 'baseImage.png');
        fs.copyFileSync(bi.file, baseImagePath);
      }
    } catch (e) { baseImagePath = ''; }
    if (!baseImagePath) {
      finalizeActive(a, 'failed', { error: '底稿底图文件不存在，请先回到留存底稿库生成底图' });
      return;
    }
  }
  a.communityImages = communityImages;
  a.phase = phase;

  const isSubmit = phase === 'submit';
  const flowAll = a.runtime && a.runtime.flow && Array.isArray(a.runtime.flow.steps) && a.runtime.flow.steps.length ? a.runtime.flow : null;
  let plan = null;
  let resolved = null;
  let terms = [];
  if (flowAll) {
    try {
      const isComm = isCommunityRun(run);
      const draftObj = isComm ? null : require('../chiying').getDraft(run.draftId);
      const productObj = isComm ? null : products.getProduct(run.productId);
      plan = flowVariablePlan(flowAll, draftObj || {}, productObj || null, run);
      if (plan) {
        resolved = flowAll.steps.map((s) => {
          try { return { ok: true, step: replay.resolveStep(s, plan) }; }
          catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
        });
        terms = flowTerminators(flowAll);
      }
    } catch (e) { plan = null; resolved = null; terms = []; }
  }
  // 只有一个提交/确认步骤的录制流程才能直接确定性回放（多个确认步骤的交回 AI 处理）
  const replayUsable = !!(flowAll && plan && resolved && terms.length <= 1);
  const submitIndex = (replayUsable && terms.length === 1) ? terms[0] : -1;
  const preCount = replayUsable ? (submitIndex >= 0 ? submitIndex : flowAll.steps.length) : 0;
  let guardsReady = false;
  const ensureGuards = async (phaseName) => {
    if (guardsReady) return;
    guardsReady = true;
    try { await setupRunGuards(a, flowAll, phaseName); } catch (e) { /* 硬约束安装失败不阻断主流程 */ }
  };

  if (isSubmit) {
    if (a.submitClicked && resumed) {
      finalizeActive(a, 'done', { summary: '已发布：提交按钮已点击，经人工确认完成' });
      return;
    }
    await ensureGuards('submit');
    setCheckpoint(run, { phase: 'submit', fillComplete: true, approved: true, canResume: true });
    if (replayUsable && submitIndex >= 0 && resolved[submitIndex] && resolved[submitIndex].ok) {
      const handled = await runDeterministicSubmit(a, resolved[submitIndex].step, submitIndex);
      if (handled || a.finished) return;
    }
    const envInfo = health(false);
    if (!envInfo.ok) {
      finalizeActive(a, 'failed', { error: 'AI 运行环境未就绪：' + envInfo.error });
      return;
    }
    const cred = vision.getAiCredentials(store.getConfig());
    if (!cred.baseUrl || !cred.apiKey || !cred.visionModel) {
      finalizeActive(a, 'failed', { error: 'AI 接口未配置：请先在设置中填写 API 地址、密钥和文本模型' });
      return;
    }
    let taskText;
    try { taskText = buildTask(a, phase, ws, baseImagePath, !!resumed); }
    catch (e) { finalizeActive(a, 'failed', { error: '生成 AI 任务失败：' + (e && e.message ? e.message : e) }); return; }
    spawnWorker(a, {
      envInfo: envInfo,
      cred: cred,
      ws: ws,
      taskText: taskText,
      maxSteps: computeBudget(a, 'submit', flowAll, a.replayInfo || null),
      timeout: Math.max(60, Math.min(900, Number(a.timeoutSec || 240))),
      flow: flowAll,
      isSubmit: true,
      budgetNote: '提交阶段',
      extraSystem: '',
      startLog: resumed ? '已继续核对并提交发布…' : '开始核对页面并提交发布…',
    });
    return;
  }

  let replayInfo = a.replayInfo || null;
  const forceReplay = !!a.forceReplay;
  const resumeReplayFrom = Number(a.resumeReplayFrom) || 0;
  const skipReplay = !!a.skipReplay;
  const doReplay = replayUsable && preCount > 0 && ((!resumed && !skipReplay) || forceReplay);
  if (doReplay) {
    a.forceReplay = false;
    a.resumeReplayFrom = 0;
    await ensureGuards('fill');
    replayInfo = await runDeterministicFill(a, flowAll, resolved, preCount, { fromIndex: forceReplay ? resumeReplayFrom : 0 });
    if (a.finished) return;
    if (a.stopRequested) { finalizeActive(a, 'stopped', {}); return; }
    a.replayInfo = replayInfo;
    if (replayInfo && replayInfo.mode === 'complete' && (!replayInfo.missing || replayInfo.missing.length === 0)) {
      markRunningSteps(run, 'ok');
      run.status = 'waiting_confirm';
      run.pending = {
        type: 'confirm', phase: 'fill',
        message: '系统已按录制流程自动填写完成，等待你确认后提交发布。',
        stepLabel: '提交前确认',
        stepIndex: Math.max(0, (run.steps || []).length - 1),
        createdAt: iso(),
      };
      run.currentStepIndex = Math.max(-1, (run.steps || []).length - 1);
      pushLog(run, 'ok', '流程回放已完成且材料字段齐全，本次未调用 AI 模型');
      pushLog(run, 'warn', '已填写完成，等待你确认提交…');
      setCheckpoint(run, { phase: 'submit', fillComplete: true, submitClicked: false, canResume: true, pending: 'confirm', replayInfo: replayInfo });
      persistRun(run);
      a.proc = null;
      return;
    }
  }
  a.replayInfo = replayInfo;
  await ensureGuards('fill');
  setCheckpoint(run, {
    phase: 'fill', kind: 'ai', canResume: true, submitClicked: false, fillComplete: false,
    flowId: flowAll ? String(flowAll.id || '') : '', startUrl: a.startUrl || '', replayInfo: replayInfo || null,
  });
  const envInfo = health(false);
  if (!envInfo.ok) {
    finalizeActive(a, 'failed', { error: 'AI 运行环境未就绪：' + envInfo.error });
    return;
  }
  const cred = vision.getAiCredentials(store.getConfig());
  if (!cred.baseUrl || !cred.apiKey || !cred.visionModel) {
    finalizeActive(a, 'failed', { error: 'AI 接口未配置：请先在设置中填写 API 地址、密钥和文本模型' });
    return;
  }
  let taskText;
  try { taskText = buildTask(a, phase, ws, baseImagePath, !!resumed); }
  catch (e) { finalizeActive(a, 'failed', { error: '生成 AI 任务失败：' + (e && e.message ? e.message : e) }); return; }
  const maxSteps = computeBudget(a, 'fill', flowAll, replayInfo);
  const extraSystem = buildExtraSystem(flowAll, replayInfo);
  let startLog;
  if (resumed) startLog = flowAll ? '已继续按录制流程操作…' : '已继续填写与上传…';
  else if (replayInfo && replayInfo.mode === 'complete') startLog = '流程已由系统回放完成，AI 只补齐剩余字段：' + ((replayInfo.missing || []).join('、') || '检查页面') + '…';
  else if (replayInfo && replayInfo.mode === 'partial') startLog = '系统回放完成 ' + Number(replayInfo.done || 0) + ' 步，AI 从当前页面继续剩余步骤…';
  else startLog = flowAll ? ('正在按录制流程逐步操作：' + String(flowAll.name || '') + '（' + flowAll.steps.length + ' 步）…') : '正在查看页面并逐步填写/上传…';
  spawnWorker(a, {
    envInfo: envInfo,
    cred: cred,
    ws: ws,
    taskText: taskText,
    maxSteps: maxSteps,
    timeout: Math.max(60, Math.min(1200, Number(a.timeoutSec || 480))),
    flow: flowAll,
    isSubmit: false,
    budgetNote: replayInfo && replayInfo.mode === 'complete' ? '按剩余字段自动计算' : (replayInfo && replayInfo.mode === 'partial' ? '按剩余流程步数自动计算' : (flowAll ? '按流程步数自动计算' : '默认预算')),
    extraSystem: extraSystem,
    startLog: startLog,
    replayInfo: replayInfo,
  });
}

function spawnWorker(a, o) {
  const run = a.run;
  const envInfo = o.envInfo;
  const cred = o.cred;
  const ws = o.ws;
  const taskText = o.taskText;
  const maxSteps = o.maxSteps;
  const timeout = o.timeout;
  const flowForRun = o.flow || null;
  const extraSystem = o.extraSystem || '';
  const isSubmit = !!o.isSubmit;
  if (!isSubmit) run.agent = Object.assign({}, run.agent || {}, { model: cred.visionModel, maxSteps: maxSteps, flowId: flowForRun ? String(flowForRun.id || '') : '', flowName: flowForRun ? String(flowForRun.name || '') : '' });
  setCheckpoint(run, Object.assign({
    kind: 'ai', canResume: true, startUrl: a.startUrl || '',
    flowId: flowForRun ? String(flowForRun.id || '') : '',
  }, isSubmit ? { phase: 'submit', fillComplete: true, submitClicked: false } : { phase: 'fill', replayInfo: o.replayInfo || null }));
  pushLog(run, 'info', '本次 AI 操作模型：' + cred.visionModel + (cred.source === 'lab' ? '（自动操作设置）' : '（工作台 AI 配置）') + '；步数上限 ' + maxSteps + '（' + (o.budgetNote || '自动') + '）');
  pushLog(run, 'info', o.startLog || (isSubmit ? '开始核对页面并提交发布…' : '正在查看页面并逐步填写/上传…'));
  persistRun(run);

  let child;
  try {
    const py = envInfo.python;
    const worker = workerPath();
    const env = Object.assign({}, process.env, {
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      ANONYMIZED_TELEMETRY: 'false',
      BROWSER_USE_NO_UPDATE_CHECK: '1',
      BROWSER_USE_LOGGING_LEVEL: 'info',
    });
    child = spawn(py, ['-u', worker], {
      cwd: ws,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    finalizeActive(a, 'failed', { error: '启动 AI 子进程失败：' + (e && e.message ? e.message : e) });
    return;
  }
  a.proc = child;
  const state = { handledResult: false };
  let buf = '';
  let stderrTail = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (!line.startsWith('@@BU@@')) continue;
      let ev = null;
      try { ev = JSON.parse(line.slice(6)); } catch (e) { continue; }
      if (!ev || typeof ev !== 'object') continue;
      try { handleWorkerEvent(a, child, ev, state); } catch (e) { /* 单条事件解析失败不影响运行 */ }
    }
  });
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
  });
  child.on('error', (err) => {
    if (!a || a.finished || a.proc !== child) return;
    a.proc = null;
    finalizeActive(a, 'failed', { error: 'AI 子进程启动失败：' + (err && err.message ? err.message : err) });
  });
  child.on('close', (code) => {
    if (!a || a.finished || a.proc !== child) return;
    a.proc = null;
    if (state.handledResult) return;
    if (a.stopRequested) return;
    const tail = String(stderrTail || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 240);
    finalizeActive(a, 'failed', { error: 'AI 子进程异常退出（code ' + code + '）' + (tail ? '：' + tail : '') });
  });
  child.stdin.on('error', () => { /* 子进程提前退出时忽略 EPIPE */ });
  const cdpUrl = 'http://127.0.0.1:' + (Number(a.debugPort) || 9341);
  const payload = {
    task: taskText,
    baseUrl: cred.baseUrl,
    apiKey: cred.apiKey,
    model: cred.visionModel,
    cdpUrl,
    workspace: ws,
    maxSteps,
    timeout,
    extraSystem: extraSystem,
  };
  try {
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  } catch (e) {
    finalizeActive(a, 'failed', { error: '向 AI 子进程发送任务失败：' + (e && e.message ? e.message : e) });
  }
}

/* ---------- 批次与启动 ---------- */

function createRunRecord(batch, pass, index) {
  return {
    id: pass.runId,
    mode: 'ai',
    source: 'ai',
    flowId: batch.flowId || '',
    flowName: batch.flowName || 'AI 实时操作',
    draftId: batch.draftId,
    draftTitle: batch.draftTitle,
    contentType: batch.contentType || 'draft',
    articleId: batch.articleId || '',
    productId: batch.productId,
    productName: batch.productName,
    shareClass: pass.shareClass || '',
    shareClassLabel: pass.shareClassLabel || '',
    batchId: batch.id,
    passIndex: index,
    passTotal: Array.isArray(batch.passes) ? batch.passes.length : 1,
    status: 'running',
    startedAt: iso(),
    endedAt: null,
    currentStepIndex: -1,
    pending: null,
    summary: '',
    error: null,
    logs: [],
    steps: [],
    checkpoint: null,
    agent: { goal: 'AI 实时操作', maxSteps: 40, useImage: true, engine: 'browser-use', model: '' },
  };
}

function launchPass(batch, index, rt) {
  if (!batch || !Array.isArray(batch.passes)) return;
  const pass = batch.passes[index];
  if (!pass) return;
  if (active || runner.isBusy()) {
    batch.status = 'failed';
    batch.error = '已有任务正在运行，无法开始下一遍';
    batch.endedAt = iso();
    saveBatch(batch);
    runtimes.delete(batch.id);
    return;
  }
  const runId = pass.runId || store.newId('r');
  pass.runId = runId;
  pass.status = 'running';
  pass.error = '';
  pass.startedAt = iso();
  pass.endedAt = null;
  batch.status = 'running';
  batch.currentIndex = index;
  batch.currentRunId = runId;
  batch.error = null;
  saveBatch(batch);

  const run = createRunRecord(batch, pass, index);
  store.writeJson(store.runFile(runId), run);
  const runtime = rt && typeof rt === 'object' ? rt : {};
  const a = {
    runId,
    run,
    batch,
    passIndex: index,
    phase: 'fill',
    stopRequested: false,
    proc: null,
    finished: false,
    runtime,
    pageInfo: null,
    startUrl: runtime.startUrl || '',
    maxSteps: runtime.maxSteps,
    timeoutSec: runtime.timeoutSec,
    debugPort: runtime.debugPort,
  };
  active = a;
  runtimes.set(batch.id, runtime);
  const flow = runtime.flow && Array.isArray(runtime.flow.steps) && runtime.flow.steps.length ? runtime.flow : null;
  pushLog(run, 'info', '开始第 ' + (index + 1) + '/' + batch.passes.length + ' 遍（' + (pass.shareClassLabel || pass.shareClass || '默认份额') + '）· AI 实时操作（browser-use）' + (flow ? ' · 按录制流程：' + String(flow.name || '') + '（' + flow.steps.length + ' 步）' : ''));
  persistRun(run);

  (async () => {
    let info = null;
    try { info = await runner.browserStatus(); } catch (e) { info = null; }
    if (!a || a.finished || active !== a || a.stopRequested) return;
    if (!info || !info.open) {
      finalizeActive(a, 'failed', { error: '内嵌浏览器尚未打开，请先在右侧内嵌浏览器打开目标网页并登录后再开始' });
      return;
    }
    a.pageInfo = info;
    if (info.url && !/^about:/i.test(info.url)) {
      runtime.startUrl = runtime.startUrl || info.url;
      a.startUrl = runtime.startUrl;
      batch.startUrl = runtime.startUrl;
      saveBatch(batch);
    }
    runPhase(a, 'fill', false);
  })();
}

/**
 * 启动 AI 实时操作批次（按份额列表依次执行，如 A类+C类）
 * opts: { draft, product, shareClasses, debugPort, maxSteps, timeoutSec }
 */
function startAiBatch(opts) {
  const o = opts || {};
  const contentType = o.contentType === 'community' ? 'community' : 'draft';
  const isCommunity = contentType === 'community';
  const article = isCommunity ? (o.article || null) : null;
  const draft = isCommunity ? article : o.draft;
  const product = o.product || null;
  if (!draft) return { ok: false, error: isCommunity ? '缺少社区文章' : '缺少底稿或产品' };
  if (!isCommunity && !product) return { ok: false, error: '缺少底稿或产品' };
  if (isBusy() || runner.isBusy()) return { ok: false, status: 409, error: '已有任务正在运行，请等待结束或先停止' };
  const envInfo = health(false);
  if (!envInfo.ok) return { ok: false, status: 503, error: 'AI 运行环境未就绪：' + envInfo.error };
  const cred = vision.getAiCredentials(store.getConfig());
  if (!cred.baseUrl || !cred.apiKey || !cred.visionModel) return { ok: false, status: 503, error: 'AI 接口未配置：请先在设置中填写 API 地址、密钥和文本模型' };

  const shares = isCommunity ? [''] : (o.shareClasses && o.shareClasses.length ? o.shareClasses : ['']);
  const batchId = store.newId('b');
  const flow = o.flow && Array.isArray(o.flow.steps) && o.flow.steps.length ? o.flow : null;
  const passes = shares.map((cls, i) => ({
    index: i,
    shareClass: cls || '',
    shareClassLabel: (cls && product) ? products.shareLabel(product, cls) : '',
    runId: store.newId('r'),
    status: 'pending',
    error: '',
    startedAt: null,
    endedAt: null,
  }));
  const batch = {
    id: batchId,
    mode: 'ai',
    contentType,
    articleId: isCommunity ? String(article.id || '') : '',
    status: 'running',
    currentIndex: 0,
    currentRunId: '',
    flowId: flow ? String(flow.id || '') : '',
    flowName: flow ? String(flow.name || '') : 'AI 实时操作',
    draftId: String(draft.id || ''),
    draftTitle: String(draft.title || draft.filename || draft.id || ''),
    productId: product ? String(product.id || '') : '',
    productName: product ? String(product.name || '') : '',
    passes,
    startedAt: iso(),
    endedAt: null,
    error: null,
  };
  const runtime = {
    contentType,
    articleId: batch.articleId,
    draftId: batch.draftId,
    productId: batch.productId,
    startUrl: '',
    debugPort: o.debugPort,
    maxSteps: o.maxSteps,
    timeoutSec: o.timeoutSec,
    flow,
  };
  runtimes.set(batchId, runtime);
  saveBatch(batch);
  launchPass(batch, 0, runtime);
  return {
    ok: true,
    batchId,
    batch,
    runId: passes[0].runId,
    runIds: passes.map((p) => p.runId),
    shareClasses: passes.map((p) => p.shareClass),
    contentType,
    articleId: batch.articleId,
    product: product ? {
      id: product.id,
      name: product.name,
      shares: Array.isArray(product.shares) ? product.shares : [],
      platformName: product.platformName || '',
      aliases: Array.isArray(product.aliases) ? product.aliases : [],
    } : null,
  };
}

function confirm(runId, approve) {
  if (!active || active.runId !== runId || active.finished) return false;
  const a = active;
  const run = a.run;
  if (!run || !run.pending) return false;
  const pending = run.pending;
  run.pending = null;
  persistRun(run);
  if (!approve) {
    a.stopRequested = true;
    killProc(a.proc);
    pushLog(run, 'warn', '用户取消并停止运行');
    finalizeActive(a, 'stopped', {});
    return true;
  }
  if (pending.type === 'confirm') {
    run.status = 'running';
    setCheckpoint(run, { approved: true, phase: 'submit', fillComplete: true, canResume: true });
    pushLog(run, 'info', '已收到提交确认，开始提交发布…');
    persistRun(run);
    setImmediate(() => { if (active === a && !a.finished && !a.stopRequested) runPhase(a, 'submit', false); });
    return true;
  }
  // manual：用户已手动处理，按原阶段继续
  run.status = 'running';
  const phase = pending.phase === 'submit' ? 'submit' : (a.phase === 'submit' ? 'submit' : 'fill');
  pushLog(run, 'info', '已收到「我已完成，继续」，AI 从当前页面继续操作…');
  persistRun(run);
  setImmediate(() => { if (active === a && !a.finished && !a.stopRequested) runPhase(a, phase, true); });
  return true;
}

async function stop(runId) {
  if (!active || active.runId !== runId) return false;
  const a = active;
  a.stopRequested = true;
  const proc = a.proc;
  a.proc = null;
  killProc(proc);
  if (a.run && a.run.pending) a.run.pending = null;
  if (!a.finished) finalizeActive(a, 'stopped', {});
  return true;
}

/* ---------- 断点续跑 ---------- */

async function resumeRun(runId) {
  const sid = store.safeId(runId);
  if (!sid) return { ok: false, status: 400, error: '运行编号无效' };
  if (isBusy() || runner.isBusy()) return { ok: false, status: 409, error: '已有任务正在运行，请等待结束或先停止' };
  const run = store.readJson(store.runFile(sid), null);
  if (!run) return { ok: false, status: 404, error: '运行记录不存在' };
  if (run.mode !== 'ai') return { ok: false, status: 400, error: '只有 AI 实时操作记录支持断点续跑' };
  if (run.status === 'done') return { ok: false, status: 400, error: '该运行已完成，无需续跑' };
  if (['running', 'waiting_confirm', 'waiting_user'].indexOf(run.status) >= 0) {
    return { ok: false, status: 400, error: '该运行当前仍在运行或等待处理，请先停止后再从断点继续' };
  }
  const cp = run.checkpoint && typeof run.checkpoint === 'object' ? run.checkpoint : null;
  if (!cp || !cp.canResume) return { ok: false, status: 400, error: '该运行没有可用的断点记录，无法续跑' };

  let binfo = null;
  try { binfo = await runner.browserStatus(); } catch (e) { binfo = null; }
  if (isBusy() || runner.isBusy()) return { ok: false, status: 409, error: '已有任务正在运行，请等待结束或先停止' };
  if (!binfo || !binfo.open) return { ok: false, status: 400, error: '内嵌浏览器尚未打开，请先在右侧内嵌浏览器打开断点所在页面后再继续' };

  const flowId = String(cp.flowId || run.flowId || '').trim();
  let flow = null;
  if (flowId) {
    const f = store.readJson(store.flowFile(flowId), null);
    if (f && Array.isArray(f.steps) && f.steps.length) flow = f;
  }
  const cpPhase = cp.phase === 'submit' ? 'submit' : 'fill';
  const cpKind = String(cp.kind || (cp.phase === 'submit' ? 'replay' : 'ai'));
  if (cpPhase === 'fill' && cpKind === 'replay' && !flow) {
    return { ok: false, status: 400, error: '断点对应的录制流程不存在或已被删除，无法继续回放' };
  }

  const batch = run.batchId ? loadBatch(run.batchId) : null;
  let passIndex = Number.isInteger(run.passIndex) ? run.passIndex : 0;
  if (batch && Array.isArray(batch.passes)) {
    const found = batch.passes.findIndex((p) => p && p.runId === sid);
    if (found >= 0) passIndex = found;
  }
  const startUrl = String(cp.startUrl || (batch && batch.startUrl) || binfo.url || '').trim();
  const runtime = {
    contentType: run.contentType || 'draft',
    articleId: run.articleId || '',
    draftId: run.draftId || '',
    productId: run.productId || '',
    startUrl,
    debugPort: Number((store.getConfig() || {}).debugPort) || Number(process.env.AUTOOP_DEBUG_PORT) || 9341,
    flow,
  };

  markRunningSteps(run, 'failed');
  run.status = 'running';
  run.error = null;
  run.endedAt = null;
  run.pending = null;
  setCheckpoint(run, { canResume: true, status: 'running', pending: null });
  pushLog(run, 'info', '用户从断点继续运行：' + (cpPhase === 'submit'
    ? (cp.submitClicked ? '提交已点击待人工确认' : (cp.fillComplete && !cp.approved ? '填写已完成，等待确认提交' : '提交阶段'))
    : (cpKind === 'replay' ? '录制流程回放到第 ' + (Number(cp.replayDone) || 0) + '/' + (Number(cp.total) || 0) + ' 步' : 'AI 填写阶段')));
  persistRun(run);

  const a = {
    runId: sid,
    run,
    batch,
    passIndex,
    phase: cpPhase,
    stopRequested: false,
    proc: null,
    finished: false,
    runtime,
    pageInfo: binfo,
    startUrl,
    debugPort: runtime.debugPort,
    submitClicked: !!cp.submitClicked,
    replayInfo: cp.replayInfo || null,
    resumeOrigins: Array.isArray(cp.allowedOrigins) ? cp.allowedOrigins.slice() : [],
  };
  active = a;
  if (batch) {
    runtimes.set(batch.id, runtime);
    batch.status = 'running';
    batch.error = null;
    batch.endedAt = null;
    batch.currentIndex = passIndex;
    batch.currentRunId = sid;
    if (Array.isArray(batch.passes)) {
      const pass = batch.passes[passIndex];
      if (pass) {
        pass.status = 'running';
        pass.error = '';
        pass.endedAt = null;
        pass.startedAt = pass.startedAt || iso();
      }
      for (let i = passIndex + 1; i < batch.passes.length; i++) {
        const p = batch.passes[i];
        if (p && p.status === 'skipped') { p.status = 'pending'; p.error = ''; p.endedAt = null; }
      }
    }
    saveBatch(batch);
  }
  const batchIdOut = batch && batch.id ? String(batch.id) : String(run.batchId || '');

  if (cpPhase === 'submit') {
    a.phase = 'submit';
    if (cp.submitClicked) {
      a.submitClicked = true;
      run.status = 'waiting_user';
      run.pending = {
        type: 'manual', phase: 'submit',
        message: '系统之前已点击提交按钮，但没有看到成功反馈。请在内嵌浏览器里确认是否已经提交成功（不要重复点击提交）；确认成功后点「我已完成，继续」。',
        stepLabel: '提交阶段人工确认',
        stepIndex: Math.max(0, (run.steps || []).length - 1),
        createdAt: iso(),
      };
      setCheckpoint(run, { phase: 'submit', fillComplete: true, approved: true, submitClicked: true, canResume: true, pending: 'manual' });
      pushLog(run, 'warn', '已恢复现场：提交按钮此前已点击，等待人工确认（不会重复点击提交）');
      persistRun(run);
      try { await setupRunGuards(a, flow, 'submit'); } catch (e) { /* 守卫安装失败不阻断 */ }
      return { ok: true, runId: sid, phase: 'waiting_user', replayFrom: null, kind: cpKind, batchId: batchIdOut };
    }
    if (cp.fillComplete && !cp.approved) {
      run.status = 'waiting_confirm';
      run.pending = {
        type: 'confirm', phase: 'fill',
        message: '已恢复现场：内容已填写完成，等待你确认后提交发布。',
        stepLabel: '提交前确认',
        stepIndex: Math.max(0, (run.steps || []).length - 1),
        createdAt: iso(),
      };
      setCheckpoint(run, { phase: 'submit', fillComplete: true, approved: false, submitClicked: false, canResume: true, pending: 'confirm' });
      pushLog(run, 'ok', '已恢复现场：内容已填写完成，等待你确认后提交发布（不会自动提交）');
      persistRun(run);
      try { await setupRunGuards(a, flow, 'fill'); } catch (e) { /* 守卫安装失败不阻断 */ }
      return { ok: true, runId: sid, phase: 'waiting_confirm', replayFrom: null, kind: cpKind, batchId: batchIdOut };
    }
    setCheckpoint(run, { phase: 'submit', fillComplete: true, approved: true, submitClicked: false, canResume: true, pending: null });
    persistRun(run);
    setImmediate(() => { if (active === a && !a.finished && !a.stopRequested) runPhase(a, 'submit', false); });
    return { ok: true, runId: sid, phase: 'submit', replayFrom: null, kind: cpKind, batchId: batchIdOut };
  }

  let replayFrom = null;
  if (cpKind === 'replay') {
    replayFrom = Math.max(0, Number(cp.replayDone) || 0);
    a.forceReplay = true;
    a.resumeReplayFrom = replayFrom;
    setCheckpoint(run, { phase: 'fill', kind: 'replay', pending: null, canResume: true, submitClicked: false });
    pushLog(run, 'info', '将从断点第 ' + (replayFrom + 1) + ' 步继续回放录制流程…');
  } else {
    a.skipReplay = true;
    setCheckpoint(run, { phase: 'fill', kind: 'ai', pending: null, canResume: true, submitClicked: false });
    pushLog(run, 'info', '将从当前页面继续由 AI 完成剩余操作…');
  }
  persistRun(run);
  setImmediate(() => { if (active === a && !a.finished && !a.stopRequested) runPhase(a, 'fill', false); });
  return { ok: true, runId: sid, phase: 'fill', replayFrom, kind: cpKind, batchId: batchIdOut };
}

module.exports = {
  setBatchHooks,
  health,
  findPython,
  isBusy,
  activeInfo,
  startAiBatch,
  confirm,
  stop,
  resumeRun,
  buildFlowGuide,
  flowVariableValues,
  buildTask,
};
