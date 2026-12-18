// 多模态模型：看视频帧 → 结构化流程草稿
const fs = require('fs');
const store = require('./store');
const { normalizeBind } = require('./draft-bind');

const ACTIONS = ['click', 'type', 'select', 'upload', 'scroll', 'wait', 'submit'];

// 默认读取工作台 AI 配置（bgx.baseUrl / bgx.apiKey / bgx.textModel || bgx.model），
// autoop/config.json 中的同名字段仅作为可选覆盖（逐项生效）。
function getAiCredentials(labConfig) {
  const cfg = labConfig || {};
  const wb = store.readWorkbenchAiConfig();
  const useOverride = !!(cfg.baseUrl || cfg.apiKey || cfg.visionModel);
  const baseUrl = String((cfg.baseUrl || wb.baseUrl) || '').trim().replace(/\/+$/, '');
  const apiKey = String((cfg.apiKey || wb.apiKey) || '').trim();
  const visionModel = String(cfg.visionModel || '').trim() || wb.textModel || wb.model || '';
  return { baseUrl, apiKey, visionModel, source: useOverride ? 'lab' : 'workbench' };
}

function maskKey(k) {
  const s = String(k || '');
  if (!s) return '';
  if (s.length <= 8) return s.slice(0, 2) + '***';
  return s.slice(0, 5) + '***' + s.slice(-2);
}

function stripJsonLoose(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

function pickString(v, max) {
  return String(v === undefined || v === null ? '' : v).trim().slice(0, max || 200);
}

function ensureKey(raw, used) {
  let k = String(raw || '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, 'v_$1');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) k = 'var_' + (used.size + 1);
  let base = k;
  let n = 1;
  while (used.has(k)) { k = base + '_' + (++n); }
  used.add(k);
  return k;
}

// 清洗模型返回或人工编辑的流程数据
function sanitizeFlow(raw, existing) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const used = new Set();
  const variableKeys = new Map();
  const varsIn = Array.isArray(src.variables) ? src.variables.slice(0, 30) : [];
  const variables = [];
  for (const v of varsIn) {
    if (!v || typeof v !== 'object') continue;
    const key = ensureKey(v.key, used);
    variableKeys.set(String(v.key || ''), key);
    const type = v.type === 'file' ? 'file' : 'text';
    variables.push({
      key,
      label: pickString(v.label, 60) || key,
      type,
      defaultValue: pickString(v.defaultValue, 500),
      required: v.required !== false,
      bind: normalizeBind(v.bind, type),
    });
  }
  const stepsIn = Array.isArray(src.steps) ? src.steps.slice(0, 60) : [];
  const steps = [];
  for (let i = 0; i < stepsIn.length; i++) {
    const s = stepsIn[i];
    if (!s || typeof s !== 'object') continue;
    let action = String(s.action || '').toLowerCase();
    if (!ACTIONS.includes(action)) action = action.includes('click') || action.includes('提交') ? 'click' : 'click';
    const target = s.target && typeof s.target === 'object' ? s.target : {};
    let value = pickString(s.value, 2000);
    // 校验 {{变量}} 引用，未定义的自动补变量
    value = value.replace(/\{\{\s*([A-Za-z0-9_\u4e00-\u9fa5]+)\s*\}\}/g, (m, name) => {
      let k = variableKeys.get(name);
      if (!k) {
        k = ensureKey(name, used);
        variableKeys.set(name, k);
        variables.push({
          key: k,
          label: name,
          type: action === 'upload' ? 'file' : 'text',
          defaultValue: '',
          required: true,
          bind: '',
        });
      }
      return '{{' + k + '}}';
    });
    let confirm = !!s.confirm || action === 'submit';
    const ms = Number(s.timeoutMs);
    steps.push({
      id: store.newId('s-'),
      action,
      label: pickString(s.label, 120) || '步骤 ' + (steps.length + 1),
      target: {
        text: pickString(target.text, 200),
        selector: pickString(target.selector, 200),
        placeholder: pickString(target.placeholder, 200),
        index: Number.isFinite(Number(target.index)) ? Math.max(0, Number(target.index)) : 0,
      },
      value,
      waitFor: pickString(s.waitFor, 200),
      verify: pickString(s.verify, 200),
      confirm,
      timeoutMs: Number.isFinite(ms) && ms >= 1000 ? Math.min(60000, ms) : 15000,
    });
  }
  // 只接受合法的 http(s) 网址或以 / 开头的站内路径；模型可能返回被过滤的占位文字，统一归空走默认起始页
  let startUrl = pickString(src.startUrl, 1000);
  if (startUrl && !/^https?:\/\/[^\s]+$/i.test(startUrl) && !/^\/[^\s]*$/.test(startUrl)) startUrl = '';
  const out = {
    name: pickString(src.name, 120) || '视频解析流程',
    description: pickString(src.description, 500),
    startUrl,
    variables,
    steps,
  };
  if (existing && existing.id) out.id = existing.id;
  return out;
}

function flowPresetDemoShop() {
  return {
    name: '示例：商品发布（模拟后台）',
    description: '用于自测：在模拟商品发布后台依次选择分类、填写标题/描述、选标签、上传主图、填价格库存、选择发货方式、勾选协议并提交发布。',
    startUrl: '/autoop/demo-shop.html',
    variables: [
      { key: 'title', label: '商品标题', type: 'text', defaultValue: '2026春季新款法式碎花连衣裙', required: true },
      { key: 'description', label: '卖点描述', type: 'text', defaultValue: '显瘦剪裁，透气面料，通勤约会两相宜', required: true },
      { key: 'mainImage', label: '商品主图', type: 'file', defaultValue: '', required: true },
      { key: 'price', label: '商品价格', type: 'text', defaultValue: '199', required: true },
      { key: 'stock', label: '商品库存', type: 'text', defaultValue: '100', required: true },
    ],
    steps: [
      { id: store.newId('s-'), action: 'select', label: '选择商品分类', target: { selector: '#category', text: '商品分类', placeholder: '', index: 0 }, value: '女装 > 连衣裙', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'type', label: '填写商品标题', target: { selector: '#title', text: '', placeholder: '请输入商品标题', index: 0 }, value: '{{title}}', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'type', label: '填写卖点描述', target: { selector: '#desc', text: '', placeholder: '请输入卖点描述', index: 0 }, value: '{{description}}', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'click', label: '选择标签「新品首发」', target: { selector: '', text: '新品首发', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'upload', label: '上传商品主图', target: { selector: '#mainImage', text: '上传主图', placeholder: '', index: 0 }, value: '{{mainImage}}', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'type', label: '填写商品价格', target: { selector: '#price', text: '', placeholder: '请输入价格', index: 0 }, value: '{{price}}', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'type', label: '填写商品库存', target: { selector: '#stock', text: '', placeholder: '请输入库存', index: 0 }, value: '{{stock}}', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'click', label: '选择发货方式「快递发货」', target: { selector: '', text: '快递发货', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'click', label: '勾选协议', target: { selector: '', text: '我已阅读并同意《商品发布规范》', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: false, timeoutMs: 15000 },
      { id: store.newId('s-'), action: 'submit', label: '提交发布', target: { selector: '#submitBtn', text: '提交发布', placeholder: '', index: 0 }, value: '', waitFor: '', verify: '', confirm: true, timeoutMs: 15000 },
    ],
  };
}

function buildPrompt(sampled) {
  const lines = [];
  for (const f of sampled) {
    lines.push('第 ' + f.index + ' 帧（时间 t≈' + f.timeSec + 's）：');
  }
  return [
    '你是一个浏览器操作流程分析助手。下面按时间顺序给出一段用户在浏览器里操作网页的录屏抽帧，请推断完整操作流程。',
    '帧标记：' + lines.join(' '),
    '请严格只输出一个 JSON 对象（不要 markdown 代码块、不要任何前后说明），结构如下：',
    '{"name":"流程名称","description":"一句话说明这个流程在做什么","startUrl":"","variables":[{"key":"英文变量名","label":"中文标签","type":"text|file","defaultValue":"","required":true}],"steps":[{"action":"click|type|select|upload|scroll|wait|submit","label":"步骤中文说明","target":{"text":"可见文本或标签文字","selector":"可选CSS选择器","placeholder":"可选输入框占位符"},"value":"要输入的文本或 {{变量key}}","waitFor":"可选：动作后应出现的文本","verify":"可选：动作后校验读回的文本","confirm":false}]}',
    '要求：',
    '1. 逐帧对比前后画面的全部变化，按时间先后完整列出每一步真实发生的操作（包括下拉选择、单选、复选、文件上传、滚动、点击、输入），不要遗漏任何出现过变化的字段；动作必须是 click/type/select/upload/scroll/wait/submit 之一。',
    '2. 会变化的填写内容（标题、描述、价格、库存、文件名、上传文件等）提取成变量占位 {{key}}，并在 variables 中定义中文 label、类型（上传文件用 type:"file" 且对应步骤 action 用 upload、value 为 {{文件变量}}）以及从画面里读到的 defaultValue。',
    '3. 每个 type / select 步骤尽量填写 target.placeholder（输入框占位符）或 target.text（字段标签）便于定位；点击类步骤的 target.text 用按钮/选项上真实可见的文字；下拉选择步骤的 value 用画面中选中的选项文字。',
    '4. 最后的提交/发布/保存动作使用 action:"submit" 且 "confirm":true；如果后续画面出现提交成功/发布成功等字样，把它填入该步骤的 waitFor（同时填写 verify），例如 "发布成功"；若画面出现报错提示，不要把它当成成功。',
    '5. 如果画面中出现填写/选择前的空白表单，据此确认所有必填项（下拉框、输入框、复选框等），确保每个字段都有对应的步骤。',
    '6. startUrl 仅在画面中能清楚读到网址时填写（以 https:// 开头）；看不出网址或属于本机试验页面时留空字符串。',
    '7. 视频里看不到的明确信息不要编造；密码等敏感信息用变量表示。',
  ].join('\n');
}

async function requestCompletion({ baseUrl, apiKey, model, messages, timeoutMs }) {
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 180000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, messages, temperature: 0.2, stream: false }),
      signal: ctrl.signal,
    });
    const text = await resp.text();
    if (!resp.ok) throw new Error('模型接口返回 ' + resp.status + '：' + text.slice(0, 300));
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('模型接口返回非 JSON'); }
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) throw new Error('模型返回内容为空');
    return typeof content === 'string' ? content : JSON.stringify(content);
  } finally {
    clearTimeout(timer);
  }
}

async function analyzeFrames({ sampled, labConfig }) {
  const cred = getAiCredentials(labConfig);
  if (!cred.baseUrl || !cred.apiKey || !cred.visionModel) {
    throw new Error('未配置多模态模型：请在工作台 AI 配置或自动操作设置中填写接口地址、API Key 与视觉模型');
  }
  const content = [{ type: 'text', text: buildPrompt(sampled) }];
  for (const f of sampled) {
    const buf = fs.readFileSync(f.file);
    content.push({ type: 'text', text: '帧 ' + f.index + '（t≈' + f.timeSec + 's）' });
    content.push({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + buf.toString('base64') } });
  }
  const messages = [{ role: 'user', content }];
  let first;
  try {
    first = await requestCompletion({ baseUrl: cred.baseUrl, apiKey: cred.apiKey, model: cred.visionModel, messages });
  } catch (e) {
    // 重试一次
    first = await requestCompletion({ baseUrl: cred.baseUrl, apiKey: cred.apiKey, model: cred.visionModel, messages });
  }
  let json;
  try {
    json = stripJsonLoose(first);
  } catch (e) {
    const retryMessages = messages.concat([
      { role: 'assistant', content: String(first || '').slice(0, 400) },
      { role: 'user', content: '上一条没有给出能解析的 JSON。请重新只输出一个合法 JSON 对象，第一个字符必须是 {，最后一个字符必须是 }，不要代码块标记，不要任何说明。' },
    ]);
    const second = await requestCompletion({ baseUrl: cred.baseUrl, apiKey: cred.apiKey, model: cred.visionModel, messages: retryMessages });
    json = stripJsonLoose(second);
  }
  const flow = sanitizeFlow(json, null);
  return { flow, model: cred.visionModel, source: cred.source };
}

// 通用图片问答：给一张截图 + 提示词，返回解析后的 JSON（用于桌面窗口模式的视觉定位/校验）
async function analyzeImageJson({ imagePath, prompt, labConfig, timeoutMs }) {
  const cred = getAiCredentials(labConfig);
  if (!cred.baseUrl || !cred.apiKey || !cred.visionModel) {
    throw new Error('未配置多模态模型：请在工作台 AI 配置或自动操作设置中填写接口地址、API Key 与视觉模型');
  }
  const buf = fs.readFileSync(imagePath);
  const content = [
    { type: 'text', text: String(prompt || '') },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + buf.toString('base64') } },
  ];
  const messages = [{ role: 'user', content }];
  const ask = () => requestCompletion({ baseUrl: cred.baseUrl, apiKey: cred.apiKey, model: cred.visionModel, messages, timeoutMs: timeoutMs || 90000 });
  let first;
  try { first = await ask(); } catch (e) { first = await ask(); }
  try {
    return stripJsonLoose(first);
  } catch (e) {
    const retryMessages = messages.concat([
      { role: 'assistant', content: String(first || '').slice(0, 300) },
      { role: 'user', content: '上一条没有给出能解析的 JSON。请重新只输出一个合法 JSON 对象，第一个字符必须是 {，最后一个字符必须是 }，不要代码块标记，不要任何说明。' },
    ]);
    const second = await requestCompletion({ baseUrl: cred.baseUrl, apiKey: cred.apiKey, model: cred.visionModel, messages: retryMessages, timeoutMs: timeoutMs || 90000 });
    return stripJsonLoose(second);
  }
}

function buildEventsPrompt(events, meta) {
  const m = meta || {};
  const info = [];
  if (m.firstUrl) info.push('录制开始页面：' + m.firstUrl);
  if (m.durationSec) info.push('录制时长：' + Number(m.durationSec).toFixed(1) + ' 秒');
  if (m.scrollCount) info.push('已忽略普通滚动 ' + m.scrollCount + ' 次');
  const lines = [
    '你是浏览器操作流程整理助手。下面是用户在浏览器里真实操作时录到的事件序列（按时间排序，t 为秒，是真实操作路径的唯一依据）。',
  ];
  if (info.length) lines.push('录制信息：' + info.join('；'));
  lines.push('事件列表（JSON）：', JSON.stringify(events || []));
  lines.push(
    '事件字段说明：',
    '- kind:"nav"：页面加载/跳转（url、title），只用于确定开始页面，不生成步骤。',
    '- kind:"click"：点击（text 按钮/选项/链接可见文字，field 附近标签，selector CSS 选择器，placeholder，tag，href，submitHint 是否像提交按钮，checked 勾选状态）。',
    '- kind:"type"：输入框/文本域/可编辑区最终输入内容（text/field 附近标签，placeholder，selector，value 实际值）。',
    '- kind:"select"：原生下拉框选择（text/field 附近标签，selector，value 选中项文字）。',
    '- kind:"upload"：选择上传文件（text/field 附近标签，placeholder，selector，value 文件名）。',
    '请严格只输出一个 JSON 对象（不要 markdown 代码块、不要任何说明），结构如下：',
    '{"name":"流程名称","description":"一句话说明","startUrl":"","variables":[{"key":"英文变量名","label":"中文标签","type":"text|file","defaultValue":"","required":true}],"steps":[{"action":"click|type|select|upload|scroll|wait|submit","label":"步骤中文说明","target":{"text":"","selector":"","placeholder":"","index":0},"value":"","waitFor":"","verify":"","confirm":false}]}',
    '要求：',
    '1. 严格按事件先后顺序整理步骤，事件里真实发生的点击/输入/选择/上传都要保留，不得调换、遗漏或编造；同一个输入框多次输入合并成一步并使用最终值；普通滚动（scroll）和页面跳转（nav）不要生成步骤。',
    '2. 每个 type 事件→action:"type"，select→"select"，upload→"upload"，click→"click"；只有整个流程最后的提交/发布/保存/提报按钮用 action:"submit" 且 confirm:true，流程中间的“确定”“下一步”“取消”“选择”“上传图片”“保存草稿”等仍用 click 或对应 upload，不要提前 submit。',
    '3. target 直接采用事件里提供的字段：type/select/upload 的 text 优先用 field（附近字段标签），其次 placeholder、text；click 的 text 用 text（可见文字/字段标签）；placeholder 用事件里的 placeholder；selector 原样保留（没有就留空）；index 填 0。',
    '4. 随业务变化的填写内容（如标题、说明、正文、标签、风险提示、提报名称、产品/份额、搜索关键词、上传文件名等）提取成变量占位 {{英文key}}，并在 variables 里定义：key（英文）、label（中文）、type（上传文件用 "file"，其他用 "text"）、defaultValue（用事件里的实际值，文件用文件名或留空）、required:true。固定选项（下拉选中值、勾选文字、导航/下一步按钮文字）保留字面值，不要变量化。',
    '5. upload 事件只生成一个 action:"upload"、value 为 {{文件变量}} 的步骤；不要为上传文件再额外生成 click 步骤。',
    '6. 自定义下拉框（非原生 select）在事件里通常表现为“点击下拉框 → 点击选项”两个 click，请按原顺序保留为两个 click 步骤（target.text 分别为下拉框文字和选项文字），不要改成 select。',
    '7. startUrl 填录制开始时所在页面的 http(s) 网址（取第一个有效 nav 事件 url 或“录制开始页面”）；没有则留空字符串。',
    '8. 不要编造事件里没有的步骤；辨认不出的字段不要臆造文字。'
  );
  return lines.join('\n');
}

async function analyzeEvents({ events, meta, labConfig }) {
  const cred = getAiCredentials(labConfig);
  if (!cred.baseUrl || !cred.apiKey || !cred.visionModel) {
    throw new Error('未配置模型：请在工作台 AI 配置或自动操作设置中填写接口地址、API Key 与视觉模型');
  }
  const messages = [{ role: 'user', content: buildEventsPrompt(events, meta) }];
  const ask = () => requestCompletion({ baseUrl: cred.baseUrl, apiKey: cred.apiKey, model: cred.visionModel, messages });
  let first;
  try { first = await ask(); } catch (e) { first = await ask(); }
  let json;
  try { json = stripJsonLoose(first); } catch (e) {
    const retryMessages = messages.concat([
      { role: 'assistant', content: String(first || '').slice(0, 400) },
      { role: 'user', content: '上一条没有给出能解析的 JSON。请重新只输出一个合法 JSON 对象，第一个字符必须是 {，最后一个字符必须是 }，不要代码块标记，不要任何说明。' },
    ]);
    const second = await requestCompletion({ baseUrl: cred.baseUrl, apiKey: cred.apiKey, model: cred.visionModel, messages: retryMessages });
    json = stripJsonLoose(second);
  }
  const flow = sanitizeFlow(json, null);
  return { flow, model: cred.visionModel, source: cred.source };
}

module.exports = { getAiCredentials, maskKey, sanitizeFlow, flowPresetDemoShop, analyzeFrames, analyzeEvents, buildEventsPrompt, analyzeImageJson, ACTIONS };
