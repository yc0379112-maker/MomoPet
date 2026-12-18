// 隔离自测：planner-v2 的 learn / plan / materials。只写系统临时目录，不读取/修改真实数据、不启动服务、不调用模型。
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-v2-verify-'));
process.env.STUDIO_DATA_DIR = TMP;

let checks = 0;
const failures = [];
function ok(cond, msg) {
  checks += 1;
  if (cond) { console.log('  [ok] ' + msg); return; }
  failures.push(msg);
  console.log('  [FAIL] ' + msg);
}
function eq(actual, expected, msg) {
  const a = String(JSON.stringify(actual)), b = String(JSON.stringify(expected));
  ok(actual === expected, msg + '（实际=' + a.slice(0, 120) + '，期望=' + b.slice(0, 120) + '）');
}
function includes(hay, needle, msg) { ok(String(hay).indexOf(needle) >= 0, msg); }
function notIncludes(hay, needle, msg) { ok(String(hay).indexOf(needle) < 0, msg); }
async function rejects(promise, re, msg) {
  let err = null;
  try { await promise; } catch (e) { err = e; }
  ok(!!err && re.test(String(err.message || err)), msg + (err ? '（错误：' + String(err.message || err).slice(0, 140) + '）' : '（未抛错）'));
}
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
}
function writeFile(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

/* ---------- 隔离材料 ---------- */
const basePng = path.join(TMP, 'chiying', 'baseimages', 'draft-1.png');
writeFile(basePng, Buffer.from('fake-png-base-image'));
const draftImg = path.join(TMP, 'chiying', 'images', 'imgmd5.png');
writeFile(draftImg, Buffer.from('fake-png-draft-content'));
writeJson(path.join(TMP, 'chiying', 'images', 'index.json'), { version: 1, images: [{ md5: 'imgmd5', ext: 'png', file: 'imgmd5.png' }] });

const draft = {
  id: 'draft-1', product: '科创', productName: '科创', date: '12.17', dateKey: '12-17',
  title: '留存配置底稿-科创', filename: '科创底稿 12.17.docx',
  baseImage: { file: 'draft-1.png', width: 100, height: 200 },
  sections: [
    { key: 'mainTitle', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: '本次科创主标题' }] },
    { key: 'summary', label: '简要说明', heading: '简要说明', blocks: [{ type: 'text', text: '本次科创简要说明' }] },
    { key: 'risk', label: '风险提示', heading: '风险提示', blocks: [{ type: 'text', text: '基金有风险，投资须谨慎' }] },
    { key: 'floor1', label: '楼层一', heading: '近况分析 近期走势？', blocks: [
      { type: 'text', text: '第一段', runs: [{ text: '第一', bold: true }, { text: '段', color: '#C00000' }] },
      { type: 'image', image: 'imgmd5', ext: 'png' },
      { type: 'text', text: '第二段正文' },
    ] },
  ],
};
writeJson(path.join(TMP, 'chiying', 'drafts', 'draft-1.json'), draft);
writeJson(path.join(TMP, 'chiying', 'index.json'), { version: 1, drafts: [{
  id: 'draft-1', product: '科创', productName: '科创', date: '12.17', title: '留存配置底稿-科创',
  filename: '科创底稿 12.17.docx', importedAt: '2026-12-17 09:00', updatedAt: '2026-12-17 09:00',
}] });

const articleImg = path.join(TMP, 'community', 'images', 'article-1', 'img-1.png');
writeFile(articleImg, Buffer.from('fake-png-article-image'));
const article = {
  id: 'article-1', columnId: 'col-1', columnName: '测试栏目', title: '社区测试文章', filename: '社区测试文章.docx',
  paragraphs: ['社区测试文章', '第一段正文', '结尾段落'], text: '社区测试文章\n第一段正文\n结尾段落',
  blocks: [
    { type: 'paragraph', text: '社区测试文章' },
    { type: 'paragraph', text: '第一段正文', runs: [{ text: '第一段', bold: true }, { text: '正文', color: '#C00000' }] },
    { type: 'image', file: 'img-1.png', mime: 'image/png' },
    { type: 'paragraph', text: '结尾段落' },
  ],
  images: [{ file: 'img-1.png', mime: 'image/png', url: '/api/community/articles/article-1/image/img-1.png' }],
  tags: ['市场异动', '震荡市配置'], importedAt: '2026-12-17 09:00', updatedAt: '2026-12-17 09:00',
};
writeJson(path.join(TMP, 'community', 'articles', 'article-1.json'), article);
writeJson(path.join(TMP, 'community', 'index.json'), { version: 1, columns: [], articles: [
  { id: 'article-1', title: '社区测试文章', filename: '社区测试文章.docx', columnId: 'col-1', importedAt: '2026-12-17 09:00', updatedAt: '2026-12-17 09:00' },
] });

const products = {
  version: 1,
  products: [
    {
      id: 'P001', name: '博道测试成长混合', shortName: '测试成长', aliases: ['博道测试成长混合', '测试成长'],
      defaultShare: 'A', platformName: '测试成长平台',
      shares: [
        { class: 'A', code: '900001', name: '博道测试成长混合A', label: 'A类' },
        { class: 'C', code: '900002', name: '博道测试成长混合C', label: 'C类' },
      ],
    },
    {
      id: 'P002', name: '博道单份额混合', shortName: '单份额', aliases: [], defaultShare: '', platformName: '',
      shares: [{ class: '', code: '900003', name: '博道单份额混合', label: '' }],
    },
  ],
};
writeJson(path.join(TMP, 'autoop', 'products.json'), products);

const planner = require(path.join(ROOT, 'lib', 'autoop', 'planner-v2.js'));

async function main() {
  console.log('== 1. 导出与隔离材料 ==');
  eq(typeof planner.learn, 'function', '导出 learn');
  eq(typeof planner.plan, 'function', '导出 plan');
  eq(typeof planner.materials, 'function', '导出 materials');
  const mats = await planner.materials();
  eq(mats.drafts.length, 1, 'materials.drafts 数量');
  eq(mats.drafts[0].id, 'draft-1', 'drafts id');
  eq(mats.drafts[0].name, '留存配置底稿-科创', 'drafts name 取底稿标题');
  eq(mats.articles.length, 1, 'materials.articles 数量');
  eq(mats.articles[0].name, '社区测试文章', 'articles name 取文章标题');
  eq(mats.products.length, 2, 'materials.products 数量');
  eq(mats.products[0].name, '博道测试成长混合', 'products name 取产品名称');
  ok(Object.keys(mats.drafts[0]).sort().join(',') === 'id,name', 'drafts 项仅 {id,name}');
  ok(Object.keys(mats.articles[0]).sort().join(',') === 'id,name', 'articles 项仅 {id,name}');
  ok(Object.keys(mats.products[0]).sort().join(',') === 'id,name', 'products 项仅 {id,name}');

  console.log('== 2. learn：旧 flow 纯规则转换，禁止旧值回填 ==');
  const oldFlow = {
    id: 'flow-legacy-1', name: '旧录制流程', description: '填写提报名称、主标题、简要说明、配置产品、底图后提交发布。',
    startUrl: 'https://example.test/report',
    variables: [
      { key: 'reportName', label: '提报名称', type: 'text', defaultValue: '科创C留存12.16', required: true },
      { key: 'mainTitle', label: '主标题', type: 'text', defaultValue: '旧录制主标题不应出现', required: true },
      { key: 'pageSummary', label: '简要说明', type: 'text', defaultValue: '旧简要说明不应出现', required: false },
      { key: 'productName', label: '配置产品', type: 'text', defaultValue: '博道测试成长混合C(900002)', required: true },
      { key: 'baseImage', label: '底图', type: 'file', defaultValue: 'very-old-cover.png', required: true },
      { key: 'v1', label: '变量1', type: 'text', defaultValue: '旧泛化值', required: true },
      { key: 'unused', label: '未使用变量', type: 'text', defaultValue: 'OLD_UNUSED_999', required: false },
    ],
    steps: [
      { action: 'type', target: { text: '提报名称', selector: '#reportName', placeholder: '' }, value: '{{reportName}}', verify: '科创C留存12.16' },
      { action: 'select', target: { text: '配置产品', selector: '#product', placeholder: '' }, value: '{{productName}}' },
      { action: 'type', target: { text: '主标题', selector: '#mainTitle', placeholder: '' }, value: '{{mainTitle}}' },
      { action: 'type', target: { text: '简要说明', selector: '#summary', placeholder: '' }, value: '{{pageSummary}}' },
      { action: 'type', target: { text: '自定义字段', selector: '#v1', placeholder: '' }, value: '{{v1}}' },
      { action: 'upload', target: { text: '底图', selector: '#cover', placeholder: '' }, value: '{{baseImage}}' },
      { action: 'click', target: { text: '下一步', selector: '', placeholder: '' }, label: '点击下一步' },
      { action: 'click', target: { text: '提交发布', selector: '#submit', placeholder: '' }, label: '提交发布' },
      { action: 'scroll', target: { text: '', selector: '', placeholder: '' }, label: '滚动到底' },
      { action: 'drag', target: { text: '拖拽项', selector: '#drag', placeholder: '' }, label: '拖拽排序' },
      { action: 'type', target: { text: '城市', selector: '#city', placeholder: '' }, value: '旧城市值' },
      { action: 'select', target: { text: '分类', selector: '#cat', placeholder: '' }, value: '旧分类' },
      { action: 'wait', target: { text: '配置产品', selector: '', placeholder: '' }, waitFor: '配置产品' },
      { action: 'read', target: { text: '提报状态', selector: '#status', placeholder: '' }, field: 'statusOut', label: '读取提报状态' },
    ],
  };
  const learnedFlow = planner.learn({ flow: oldFlow });
  eq(learnedFlow.version, 2, 'learn(flow).version = 2');
  ok(/^task-/.test(learnedFlow.id), 'learn(flow) 生成确定性 task.id');
  eq(learnedFlow.url, 'https://example.test/report', 'url 取旧 flow.startUrl');
  ok(Array.isArray(learnedFlow.params) && learnedFlow.params.every((p) => Object.keys(p).sort().join(',') === 'key,label,required,source'), 'params 仅含 key,label,source,required');
  ok(Array.isArray(learnedFlow.steps) && learnedFlow.steps.every((s) => Object.keys(s).sort().join(',') === 'action,field,identity,label,optionsSelector,selector,value,verify,when'), 'steps 字段严格符合约定');
  const flowJson = JSON.stringify(learnedFlow);
  ['旧录制主标题不应出现', '旧简要说明不应出现', '博道测试成长混合C(900002)', 'very-old-cover.png', '旧泛化值', 'OLD_UNUSED_999', '旧城市值', '旧分类', '科创C留存12.16'].forEach((v) => notIncludes(flowJson, v, 'learn(flow) 不包含旧值：' + v));
  const fp = (k) => learnedFlow.params.find((p) => p.key === k);
  eq(fp('reportName').source, 'draft', 'reportName → draft');
  eq(fp('mainTitle').source, 'draft', 'mainTitle → draft');
  eq(fp('pageSummary').source, 'draft', 'pageSummary → draft（按 label 推断）');
  eq(fp('productName').source, 'product', 'productName → product');
  eq(fp('baseImage').source, 'file', 'baseImage → file');
  eq(fp('v1').source, 'input', '泛化变量保留 input');
  eq(fp('reportName').required, true, 'required 保留');
  eq(fp('pageSummary').required, false, 'required=false 保留');
  const sf = (label) => learnedFlow.steps.find((s) => s.label.indexOf(label) >= 0);
  const stReport = sf('提报名称');
  eq(stReport.value, '{{reportName}}', 'type value 仍绑定 {{reportName}}');
  eq(stReport.verify, '{{reportName}}', '旧 verify 样本值被替换为 {{reportName}}，不保留旧值');
  eq(stReport.identity, '提报名称', 'type identity = 目标控件预期标签，不是 selector');
  eq(sf('提交发布').action, 'submit', '提交发布识别为敏感 submit');
  eq(sf('点击「下一步」').action, 'click', '下一步不误判 submit');
  eq(sf('滚动').action, 'manual', '旧 scroll 动作 → manual');
  eq(learnedFlow.steps.find((s) => s.selector === '#drag').action, 'manual', '未知动作 drag → manual');
  eq(sf('选择「分类」').value, '{{' + sf('选择「分类」').value.replace(/[{}\s]/g, '') + '}}', '旧下拉值转为参数占位符');
  eq(sf('等待').action, 'wait', 'wait 动作保留');
  eq(sf('等待').verify, '配置产品', 'wait 的静态 waitFor 保留为 verify');
  const stRead = learnedFlow.steps.find((s) => s.action === 'read');
  eq(stRead.field, 'statusOut', 'read 的输出名取 field');
  eq(stRead.identity, '提报状态', 'read 的 identity 是目标控件预期标签');
  eq(learnedFlow.params.some((p) => p.key === 'statusOut'), false, 'read output 不被当作输入参数');

  console.log('== 3. learn：人工录制原始 events（合并输入 / 低可信 manual / 中文昨天） ==');
  const t0 = 1765900000000;
  const rawEvents = [
    { kind: 'nav', ts: t0, url: 'https://example.test/publish', title: '发布页' },
    { kind: 'type', ts: t0 + 1000, text: '提报名称', field: '提报名称', selector: '#reportName', placeholder: '请输入提报名称', value: '科创' },
    { kind: 'type', ts: t0 + 1400, text: '提报名称', field: '提报名称', selector: '#reportName', placeholder: '请输入提报名称', value: '科创C留存12.16' },
    { kind: 'type', ts: t0 + 1500, text: '日期', field: '日期', selector: '#date', placeholder: '请选择日期', value: '昨天' },
    { kind: 'select', ts: t0 + 1600, text: '配置产品', field: '配置产品', selector: '#product', placeholder: '', value: '博道测试成长混合C(900002)' },
    { kind: 'click', ts: t0 + 1700, text: '上传底图', field: '上传底图', selector: '#uploadBtn', placeholder: '' },
    { kind: 'upload', ts: t0 + 1800, text: '底图', field: '底图', selector: '#cover', placeholder: '', value: 'very-old-cover.png' },
    { kind: 'select', ts: t0 + 1900, text: '分类', field: '分类', selector: '#cat', placeholder: '', value: '旧分类' },
    { kind: 'click', ts: t0 + 2000, text: '提交发布', field: '提交发布', selector: '#submitBtn', placeholder: '', tag: 'button', submitHint: true },
    { kind: 'submit', ts: t0 + 2100, text: '支付', field: '支付', selector: '#pay', placeholder: '', tag: 'button' },
    { kind: 'read', ts: t0 + 2150, outputName: 'readOut', text: '状态标签', selector: '#status', placeholder: '', value: '' },
    { kind: 'unknown', ts: t0 + 2200, text: '神秘动作', field: '神秘动作', selector: '#mystery', placeholder: '', value: '旧未知值' },
    { kind: 'click', ts: t0 + 2300, text: '', field: '', selector: '', placeholder: '' },
  ];
  const learnedEvents = planner.learn({ events: rawEvents, description: '人工处理页面：日期使用昨天', name: '录制任务' });
  eq(learnedEvents.version, 2, 'learn(events).version = 2');
  eq(learnedEvents.url, 'https://example.test/publish', 'url 取首个 nav 事件');
  const optionTask=planner.learn({url:'https://example.test/',events:[{kind:'click',role:'option',text:'旧主题',selector:'#oldOption'},{kind:'click',text:'博道科创C',selector:'#choice'}]});
  eq(optionTask.steps[0].action,'choose','录制候选改为精确关联');
  eq(optionTask.steps[1].action,'manual','缺乏候选范围不点击旧产品');
  notIncludes(JSON.stringify(optionTask),'旧主题','不保留录制选项');
  eq((await planner.plan(optionTask,{values:{option:'新主题'}})).steps[0].value,'新主题','关联只取本次值');
  const evJson = JSON.stringify(learnedEvents);
  ['博道测试成长混合C(900002)', 'very-old-cover.png', '旧分类', '旧未知值', '科创C留存12.16'].forEach((v) => notIncludes(evJson, v, 'learn(events) 不包含旧值：' + v));
  const reportSteps = learnedEvents.steps.filter((s) => s.action === 'type' && s.field === '提报名称');
  eq(reportSteps.length, 1, '同一输入框连续 type 合并为一步');
  const evDate = learnedEvents.steps.find((s) => s.field === '日期');
  ok(!!evDate && /^\{\{/.test(evDate.value), '日期输入值不保留旧值，改为占位符');
  const evDateParam = learnedEvents.params.find((p) => evDate && evDate.value.indexOf(p.key) >= 0);
  eq(evDateParam && evDateParam.source, 'yesterday', '“昨天”映射 source=yesterday');
  eq(learnedEvents.steps.some((s) => s.value.indexOf('昨天') >= 0), false, '步骤 value 不保留字面量“昨天”');
  const evProduct = learnedEvents.steps.find((s) => s.action === 'select' && s.field === '配置产品');
  ok(!!evProduct && /^\{\{/.test(evProduct.value), '配置产品 select 绑定占位符');
  const evProductParam = learnedEvents.params.find((p) => evProduct && evProduct.value.indexOf(p.key) >= 0);
  eq(evProductParam && evProductParam.source, 'product', '配置产品映射 source=product');
  const evUploads = learnedEvents.steps.filter((s) => s.action === 'upload');
  eq(evUploads.length, 1, '上传前导点击被合并，只保留一个 upload 步骤');
  eq(learnedEvents.steps.some((s) => s.action === 'click' && s.field.indexOf('上传底图') >= 0), false, '上传按钮 click 不再单独成步');
  const evUploadParam = learnedEvents.params.find((p) => evUploads[0] && evUploads[0].value.indexOf(p.key) >= 0);
  eq(evUploadParam && evUploadParam.source, 'file', '上传步骤绑定 source=file 参数');
  ok(!!learnedEvents.params.find((p) => p.source === 'input' && p.label === '分类'), '普通下拉转为 input 参数，不回填旧选中值');
  eq(learnedEvents.steps.filter((s) => s.action === 'submit').length, 2, '提交发布 + submit 支付均识别为敏感 submit');
  eq(learnedEvents.steps.filter((s) => s.action === 'manual').length, 2, '未知 kind 与无定位点击 → manual');
  eq(reportSteps[0].identity, '提报名称', '事件 type 的 identity 是控件预期标签而非 selector');
  const evRead = learnedEvents.steps.find((s) => s.action === 'read');
  eq(evRead && evRead.field, 'readOut', '事件 read 的输出名来自 field/outputName');
  eq(evRead && evRead.identity, '状态标签', '事件 read 的 identity 是目标控件预期标签');

  console.log('== 4. plan：底稿/产品/底图/富文本/提报名称/份额代码准确 ==');
  const now = new Date(2026, 11, 17, 10, 0, 0);
  const taskDraft = {
    id: 't-draft', name: '底稿发布', version: 2,
    params: [
      { key: 'reportName', label: '提报名称', source: 'draft', required: true },
      { key: 'mainTitle', label: '主标题', source: 'draft', required: true },
      { key: 'summary', label: '简要说明', source: 'draft', required: true },
      { key: 'body', label: '正文', source: 'draft', required: true },
      { key: 'productDisplay', label: '配置产品', source: 'product', required: true },
      { key: 'productFull', label: '产品完整名称', source: 'product', required: true },
      { key: 'productCode', label: '产品代码', source: 'product', required: true },
      { key: 'shareClass', label: '份额类别', source: 'product', required: true },
      { key: 'shareClassCode', label: '份额字母', source: 'product', required: true },
      { key: 'baseImage', label: '底图', source: 'file', required: true },
      { key: 'unused', label: '可选备注', source: 'input', required: false },
    ],
    steps: [
      { action: 'type', selector: '#reportName', label: '填写提报名称', value: '{{reportName}}', verify: '{{reportName}}' },
      { action: 'select', selector: '#product', label: '选择配置产品', value: '{{productDisplay}}' },
      { action: 'type', selector: '#mainTitle', label: '填写主标题', value: '{{mainTitle}}' },
      { action: 'type', selector: '#summary', label: '填写简要说明', value: '{{summary}}' },
      { action: 'type', selector: '#body', label: '填写正文', value: '{{body}}' },
      { action: 'richtext', selector: '#editor', label: '填写富文本正文', value: '{{body}}' },
      { action: 'type', selector: '#productMeta', label: '填写产品信息', value: '{{productFull}}|{{productCode}}|{{shareClass}}|{{shareClassCode}}' },
      { action: 'upload', selector: '#cover', label: '上传底图', value: '{{baseImage}}' },
      { action: 'type', selector: '#unused', label: '填写备注', value: '{{unused}}', when: 'unused' },
      { action: 'click', selector: '#next', label: '下一步', value: '' },
    ],
  };
  const tokens = [];
  const planDraft = await planner.plan(taskDraft, {
    draftId: 'draft-1', productId: 'P001', shareClass: 'A', now,
    resolveFile: (token) => { tokens.push(token); return 'C:/fake/uploads/base.png'; },
  });
  const sd = (sel) => planDraft.steps.find((s) => s.selector === sel);
  eq(sd('#reportName').value, '科创A留存12.17', '提报名称 = 短产品名 + 份额 + 留存 + 底稿日期');
  eq(sd('#reportName').verify, '科创A留存12.17', 'verify 模板按当前材料解析');
  eq(sd('#product').value, '博道测试成长混合A(900001)', '配置产品取当前 A 类完整名称+代码');
  eq(sd('#mainTitle').value, '本次科创主标题', '主标题取底稿');
  eq(sd('#summary').value, '本次科创简要说明', '简要说明取底稿');
  includes(sd('#body').value, '近况分析 近期走势？', '普通正文含楼层标题');
  includes(sd('#body').value, '第二段正文', '普通正文含段落');
  const rich = sd('#editor').value;
  includes(rich, '<img', '富文本正文包含图片标签');
  includes(rich, 'font-weight:700', '富文本保留加粗 run');
  includes(rich, 'color:#C00000', '富文本保留颜色 run');
  includes(rich, 'imgmd5.png', '富文本图片指向底稿图片文件');
  notIncludes(rich, '{{', '富文本中不残留未解析模板');
  eq(sd('#productMeta').value, '博道测试成长混合A|900001|A类|A', '产品全称/代码/份额类别/份额字母准确');
  eq(sd('#cover').value, 'C:/fake/uploads/base.png', 'file 未上传时优先使用 resolveFile 返回路径');
  ok(tokens.length === 1 && tokens[0] === 'baseImage', 'file 未上传时 resolveFile 收到 baseImage token');
  eq(sd('#unused'), undefined, 'when 参数不存在/为空时跳过该步');
  eq(planDraft.count, 9, 'count = 展开后扁平 steps 数');
  eq(planDraft.steps.length, planDraft.count, 'steps.length === count');
  includes(planDraft.summary, '共 9 步', 'summary 包含步数');
  const firstStep = planDraft.steps[0];
  ok(['action','selector','label','value','verify','field','identity','optionsSelector','when','rowIndex','shareClass'].every((k) => Object.prototype.hasOwnProperty.call(firstStep, k)), 'plan 步骤包含约定字段 + rowIndex/shareClass');
  eq(firstStep.rowIndex, 0, 'rowIndex 从 0 起');
  eq(firstStep.shareClass, 'A', '单份额时每步带 shareClass');

  console.log('== 5. file：用户上传 token / 内置材料回退 / 上传源只允许 file ==');
  const fileTask = {
    id: 't-file', name: '文件测试', params: [
      { key: 'baseImage', label: '底图', source: 'file', required: true },
      { key: 'articleImage', label: '文章图片', source: 'file', required: true },
    ],
    steps: [
      { action: 'upload', selector: '#cover', label: '上传底图', value: '{{baseImage}}' },
      { action: 'upload', selector: '#articleImg', label: '上传文章图', value: '{{articleImage}}' },
    ],
  };
  // 5.1 未上传：baseImage 走内置底稿底图，文章图走内置文章图片；即使 resolver 一律返回空也不能误拦
  let resolverCalls = [];
  const builtinPlan = await planner.plan(fileTask, {
    draftId: 'draft-1', articleId: 'article-1',
    resolveFile: (token) => { resolverCalls.push(token); return ''; },
  });
  eq(builtinPlan.steps[0].value, basePng, '未上传 baseImage 时内置查找底稿底图（不被空 resolver 误拦）');
  eq(builtinPlan.steps[1].value, articleImg, '未上传文章图时内置查找社区文章图片（不被空 resolver 误拦）');
  ok(resolverCalls.length === 2 && resolverCalls[0] === 'baseImage' && resolverCalls[1] === 'articleImage', '空 resolver 被调用但不拦截内置材料兜底');
  // 5.1b resolver 因“未上传”抛错时同样不得拦截内置材料
  const throwPlan = await planner.plan(fileTask, {
    draftId: 'draft-1', articleId: 'article-1',
    resolveFile: () => { throw new Error('token not uploaded'); },
  });
  eq(throwPlan.steps[0].value, basePng, 'resolver 抛错时 baseImage 仍走内置底稿底图');
  eq(throwPlan.steps[1].value, articleImg, 'resolver 抛错时文章图仍走内置文章图片');
  // 5.2 无 resolver 也能内置查找
  const noResolverPlan = await planner.plan(fileTask, { draftId: 'draft-1', articleId: 'article-1' });
  eq(noResolverPlan.steps[0].value, basePng, '无 resolveFile 时底图仍可内置查找');
  eq(noResolverPlan.steps[1].value, articleImg, '无 resolveFile 时文章图仍可内置查找');
  // 5.3 用户上传 token：values[param.key] → resolveFile(token)
  const userCalls = [];
  const userPlan = await planner.plan(fileTask, {
    draftId: 'draft-1', articleId: 'article-1',
    values: { baseImage: 'upload-token-user-1', articleImage: 'upload-token-user-2' },
    resolveFile: (token) => { userCalls.push(token); return 'C:/fake/user/' + token + '.png'; },
  });
  ok(userCalls.length === 2 && userCalls[0] === 'upload-token-user-1' && userCalls[1] === 'upload-token-user-2', '用户上传 token 来自 opts.values[param.key] 并交给 resolveFile');
  eq(userPlan.steps[0].value, 'C:/fake/user/upload-token-user-1.png', 'upload 使用用户上传 token 解析结果而非内置底图');
  eq(userPlan.steps[1].value, 'C:/fake/user/upload-token-user-2.png', '文章图用户上传优先');
  // 5.4 用户 token 但 resolver 返回空 → 必须报错
  await rejects(planner.plan(fileTask, {
    draftId: 'draft-1', articleId: 'article-1', values: { baseImage: 'bad-token', articleImage: 'ok-token' },
    resolveFile: () => '',
  }), /未返回路径|缺少必要参数/, '用户上传 token 未被 resolveFile 解析时必须报错');
  // 5.5 非 file 参数的任意路径不能作为上传源
  let pathResolverCalls = 0;
  const badUploadTask = {
    id: 't-bad-upload', name: '非法上传源', params: [{ key: 'uploadPath', label: '任意路径', source: 'input', required: true }],
    steps: [{ action: 'upload', selector: '#cover', label: '上传', value: '{{uploadPath}}' }],
  };
  await rejects(planner.plan(badUploadTask, {
    values: { uploadPath: 'C:/Windows/win.ini' },
    resolveFile: () => { pathResolverCalls += 1; return 'C:/Windows/win.ini'; },
  }), /只能绑定 source=file/, 'input 参数路径不得作为 upload 上传源');
  eq(pathResolverCalls, 0, '非 file 来源不会调用 resolveFile');
  await rejects(planner.plan({
    id: 't-bad-upload-2', name: '字面量路径上传', params: [],
    steps: [{ action: 'upload', selector: '#cover', label: '上传', value: 'C:/Windows/win.ini' }],
  }, { resolveFile: () => 'C:/Windows/win.ini' }), /只能绑定 source=file/, '字面量路径不得作为 upload 上传源');
  // 5.6 未上传且语义不是底图/文章图的 file 参数，必须走 resolver，空则报错
  await rejects(planner.plan({
    id: 't-file-generic', name: '普通附件', params: [{ key: 'attachment', label: '附件', source: 'file', required: true }],
    steps: [{ action: 'upload', selector: '#file', label: '上传附件', value: '{{attachment}}' }],
  }, { resolveFile: () => '' }), /未上传文件|缺少必要参数/, '普通 file 附件无法内置解析时必须报错');

  console.log('== 6. source=fixed 且 detail 为空：按 key/label 合理取值 ==');
  const fixedTask = {
    id: 't-fixed', name: '固定值', params: [
      { key: '已保存', label: '固定状态', source: 'fixed', required: true },
      { key: 'fixedText', label: '固定文案', source: 'fixed', required: true },
      { key: 'explicit', label: '显式', source: 'fixed:显式固定值', required: true },
      { key: 'withValue', label: '带value', source: 'fixed', required: true, value: '来自value字段' },
    ],
    steps: [
      { action: 'type', selector: '#a', label: 'A', value: '{{已保存}}' },
      { action: 'type', selector: '#b', label: 'B', value: '{{fixedText}}' },
      { action: 'type', selector: '#c', label: 'C', value: '{{explicit}}' },
      { action: 'type', selector: '#d', label: 'D', value: '{{withValue}}' },
    ],
  };
  const fixedPlan = await planner.plan(fixedTask, {});
  eq(fixedPlan.steps[0].value, '已保存', 'fixed 空 detail：字面量 key 作为固定值');
  eq(fixedPlan.steps[1].value, '固定文案', 'fixed 空 detail：标识符 key 时取 label 作为固定值');
  eq(fixedPlan.steps[2].value, '显式固定值', 'fixed:detail 显式固定值优先');
  eq(fixedPlan.steps[3].value, '来自value字段', 'fixed 空 detail 且带 value 字段时使用 value');

  console.log('== 7. rows × A+C 展开、份额/日期、when 与输出引用 ==');
  const taskRows = {
    id: 't-rows', name: '多行多份额', version: 2,
    params: [
      { key: 'title', label: '标题', source: 'row', required: true },
      { key: 'productCode', label: '产品代码', source: 'product', required: true },
      { key: 'productFull', label: '产品完整名称', source: 'product', required: true },
      { key: 'shareClass', label: '份额类别', source: 'product', required: true },
      { key: 'shareClassCode', label: '份额字母', source: 'product', required: true },
      { key: 'today', label: '今天', source: 'today', required: true },
      { key: 'yesterday', label: '昨天', source: 'yesterday', required: true },
      { key: 'note', label: '备注', source: 'input', required: false },
      { key: 'out', label: '上步输出', source: 'output', required: false },
    ],
    steps: [
      { action: 'type', selector: '#title', label: '填写标题', value: '{{title}}' },
      { action: 'select', selector: '#product', label: '选择产品', value: '{{productCode}}|{{productFull}}|{{shareClass}}|{{shareClassCode}}' },
      { action: 'type', selector: '#date', label: '填写日期', value: '{{today}}/{{yesterday}}' },
      { action: 'type', selector: '#out', label: '写入输出', value: '{{out}}' },
      { action: 'type', selector: '#note', label: '填写备注', value: '{{note}}', when: 'note' },
      { action: 'submit', selector: '#submit', label: '提交', value: '' },
    ],
  };
  const prows = await planner.plan(taskRows, {
    rows: [{ title: '第一行' }, { title: '第二行' }], productId: 'P001', shareClass: 'A+C', now, values: { note: '有备注' },
  });
  eq(prows.count, 2 * 2 * 6, '2 行 × A/C × 6 步 = 24 步');
  const meta = prows.steps.map((s) => s.rowIndex + ':' + s.shareClass);
  ok(meta[0] === '0:A' && meta[6] === '0:C' && meta[12] === '1:A' && meta[18] === '1:C', '展开顺序 rowIndex 0(A,C) → 1(A,C)');
  eq(prows.steps[0].value, '第一行', '第 0 行标题');
  eq(prows.steps[12].value, '第二行', '第 1 行标题');
  eq(prows.steps[1].value, '900001|博道测试成长混合A|A类|A', 'A 类代码/全称/份额类别/份额字母准确');
  eq(prows.steps[7].value, '900002|博道测试成长混合C|C类|C', 'C 类代码/全称/份额类别/份额字母准确');
  eq(prows.steps[2].value, '2026-12-17/2026-12-16', 'today/yesterday 按本地日期解析');
  eq(prows.steps[3].value, '{{out}}', 'output 引用保留至执行时');
  includes(prows.summary, '敏感 submit', 'summary 提示敏感 submit');
  const pnoNote = await planner.plan(taskRows, {
    rows: [{ title: '第一行' }, { title: '第二行' }], productId: 'P001', shareClass: 'A+C', now,
  });
  eq(pnoNote.count, 2 * 2 * 5, 'note 为空时 when 跳过备注步（20 步）');
  eq(pnoNote.steps.some((s) => s.selector === '#note'), false, 'when 为假的步骤不进入扁平 steps');
  await rejects(planner.plan(taskRows, { rows: [{ title: '第一行' }, { title: '' }], productId: 'P001', shareClass: 'A', now }), /缺少必要参数.*title|第 2 行缺少字段/, '行必填字段缺失必须报错');
  await rejects(planner.plan(taskRows, { productId: 'P001', shareClass: 'A', now }), /缺少行数据 rows/, '有 row 参数但未提供 rows 必须报错');
  await rejects(planner.plan(taskRows, { rows: [{ title: 'x' }], productId: 'P001', shareClass: 'B', now }), /不支持的份额类别/, '非法 shareClass 必须报错');
  await rejects(planner.plan(taskRows, { rows: [{ title: 'x' }], productId: 'P002', shareClass: 'A+C', now }), /没有 A 类份额|没有 C 类份额/, '产品无对应份额必须报错，不回退');
  // 默认份额：未传 shareClass 时使用产品 defaultShare（A）
  const pdefault = await planner.plan(taskRows, { rows: [{ title: 'x' }], productId: 'P001', now });
  eq(pdefault.steps[1].value, '900001|博道测试成长混合A|A类|A', '未传 shareClass 时使用产品 defaultShare=A');

  console.log('== 8. 社区文章：富文本/图片/摘要/标题 ==');
  const taskArticle = {
    id: 't-article', name: '文章发布', version: 2,
    params: [
      { key: 'articleTitle', label: '文章标题', source: 'article', required: true },
      { key: 'summary', label: '摘要', source: 'article', required: true },
      { key: 'body', label: '正文', source: 'article', required: true },
      { key: 'articleImage', label: '文章配图', source: 'file', required: true },
    ],
    steps: [
      { action: 'type', selector: '#title', label: '填写标题', value: '{{articleTitle}}' },
      { action: 'type', selector: '#summary', label: '填写摘要', value: '{{summary}}' },
      { action: 'type', selector: '#body', label: '填写纯文本正文', value: '{{body}}' },
      { action: 'richtext', selector: '#editor', label: '填入富文本正文', value: '{{body}}' },
      { action: 'upload', selector: '#img', label: '上传文章配图', value: '{{articleImage}}' },
    ],
  };
  const articleTokens = [];
  const pArticle = await planner.plan(taskArticle, {
    articleId: 'article-1',
    resolveFile: (token) => { articleTokens.push(token); return 'C:/fake/article-img.png'; },
  });
  eq(pArticle.steps[0].value, '社区测试文章', '文章标题取 articlePublishContent.title');
  eq(pArticle.steps[1].value, '第一段正文', '文章摘要取首段');
  eq(pArticle.steps[2].value, '第一段正文\n结尾段落', '文章纯文本正文剔除标题并保留段落');
  includes(pArticle.steps[3].value, '<span style="font-weight:700;">', '文章富文本保留加粗样式');
  includes(pArticle.steps[3].value, 'color:#C00000', '文章富文本保留字体颜色');
  includes(pArticle.steps[3].value, '<img', '文章富文本保留图片标签');
  eq(pArticle.steps[4].value, 'C:/fake/article-img.png', '文章配图未上传时优先使用 resolveFile 返回路径');
  ok(articleTokens.length === 1 && articleTokens[0] === 'articleImage', '文章配图未上传时 resolveFile 收到推断 token');
  eq(pArticle.steps[0].shareClass, '', '无产品时 shareClass 为空串');
  eq(pArticle.steps[0].rowIndex, 0, '无 rows 时 rowIndex=0');

  console.log('== 9. 输出引用：read/table/download 只认 step.field，不认 identity ==');
  const taskOutput = {
    id: 't-output', name: '输出引用', version: 2, params: [],
    steps: [
      { action: 'read', selector: '#status', label: '读取状态', field: 'result', identity: '状态标签', value: '' },
      { action: 'table', selector: '#table', label: '读取表格', field: 'tableOut', identity: '表格区域', value: '' },
      { action: 'download', selector: '#dl', label: '下载文件', field: 'fileOut', identity: '下载按钮', value: '' },
      { action: 'type', selector: '#a', label: '使用输出1', value: '{{result}}' },
      { action: 'type', selector: '#b', label: '使用输出2', value: '{{tableOut}}/{{fileOut}}' },
      { action: 'type', selector: '#c', label: '使用输出3', value: '{{result.output}}' },
    ],
  };
  const pOut = await planner.plan(taskOutput, {});
  eq(pOut.steps[0].field, 'result', 'read 的 field 保持输出名');
  eq(pOut.steps[0].identity, '状态标签', 'read 的 identity 保持目标标签');
  eq(pOut.steps[3].value, '{{result}}', 'read.field 作为输出名被保留');
  eq(pOut.steps[4].value, '{{tableOut}}/{{fileOut}}', 'table/download.field 作为输出名被保留');
  eq(pOut.steps[5].value, '{{result.output}}', 'field.output 形式输出引用保留');
  await rejects(planner.plan({
    id: 't-output-bad', name: 'identity 非输出名', params: [],
    steps: [
      { action: 'read', selector: '#s', field: 'result', identity: '状态标签', value: '' },
      { action: 'type', selector: '#a', label: '误用 identity', value: '{{状态标签}}' },
    ],
  }, {}), /未绑定参数.*状态标签/, 'identity 不能作为输出名；未绑定 identity 占位符必须报错');
  await rejects(planner.plan({ id: 't-unbound', name: '未绑定', params: [], steps: [{ action: 'type', selector: '#a', value: '{{nope}}' }] }, {}), /未绑定参数.*nope/, '未声明且非输出占位符必须报错，不回退旧示例');

  console.log('== 10. 中文自然语言日期与缺少必要材料 ==');
  const pDate = await planner.plan({
    id: 't-date', name: '中文日期', params: [],
    steps: [
      { action: 'type', selector: '#a', value: '昨天' },
      { action: 'type', selector: '#b', value: '今天' },
      { action: 'type', selector: '#c', value: '日期：昨日' },
      { action: 'type', selector: '#d', value: '{{yesterday}}' },
      { action: 'type', selector: '#e', value: '{{today}}' },
    ],
  }, { now });
  eq(pDate.steps[0].value, '2026-12-16', '字面量“昨天”解析为本地昨天');
  eq(pDate.steps[1].value, '2026-12-17', '字面量“今天”解析为本地今天');
  eq(pDate.steps[2].value, '日期：2026-12-16', '“日期：昨日”解析为昨天');
  eq(pDate.steps[3].value, '2026-12-16', '内置 {{yesterday}} 保留支持');
  eq(pDate.steps[4].value, '2026-12-17', '内置 {{today}} 保留支持');
  // source today/yesterday 格式
  const pDateFmt = await planner.plan({
    id: 't-date-fmt', name: '日期格式', params: [{ key: 'd1', label: '日期（MM.DD）', source: 'yesterday', required: true }, { key: 'd2', label: '日期（YYYYMMDD）', source: 'today', required: true }],
    steps: [{ action: 'type', selector: '#x', value: '{{d1}}/{{d2}}' }],
  }, { now });
  eq(pDateFmt.steps[0].value, '12.16/20261217', 'today/yesterday 支持 label 日期格式');

  const baseTask = { id: 't-missing', name: '缺失材料', version: 2, params: [{ key: 'title', label: '输入标题', source: 'input', required: true }], steps: [{ action: 'type', selector: '#a', value: '{{title}}' }] };
  await rejects(planner.plan(baseTask, { values: {} }), /缺少必要参数.*输入标题/, '必填 input 缺失必须报错');
  await rejects(planner.plan({ id: 't-md', name: '缺底稿', params: [{ key: 'mainTitle', label: '主标题', source: 'draft', required: true }], steps: [{ action: 'type', selector: '#a', value: '{{mainTitle}}' }] }, {}), /缺少底稿 draftId/, '缺 draftId 必须报错');
  await rejects(planner.plan({ id: 't-ma', name: '缺文章', params: [{ key: 'articleTitle', label: '文章标题', source: 'article', required: true }], steps: [{ action: 'type', selector: '#a', value: '{{articleTitle}}' }] }, {}), /缺少社区文章 articleId/, '缺 articleId 必须报错');
  await rejects(planner.plan({ id: 't-mp', name: '缺产品', params: [{ key: 'productCode', label: '产品代码', source: 'product', required: true }], steps: [{ action: 'type', selector: '#a', value: '{{productCode}}' }] }, {}), /缺少产品 productId/, '缺 productId 必须报错');
  await rejects(planner.plan({ id: 't-mp2', name: '产品不存在', params: [{ key: 'productCode', label: '产品代码', source: 'product', required: true }], steps: [{ action: 'type', selector: '#a', value: '{{productCode}}' }] }, { productId: 'NOPE' }), /产品不存在/, 'productId 不存在必须报错');
  // 未绑定的旧示例式字面量：未声明占位符拒绝，不回退任何示例值
  await rejects(planner.plan({ id: 't-no-fallback', name: '无回退', params: [{ key: 'title', label: '标题', source: 'input', required: true }], steps: [{ action: 'type', selector: '#a', value: '{{title}}' }] }, { values: {} }), /缺少必要参数/, '未提供输入时不得使用任何旧示例值回退');
  // 未知动作在 plan 中降级为 manual
  const pUnknown = await planner.plan({ id: 't-unknown', name: '未知动作', params: [], steps: [{ action: 'drag', selector: '#x', label: '拖拽', value: 'x' }] }, {});
  eq(pUnknown.steps[0].action, 'manual', 'plan 遇到未知 action 降级为 manual');
  eq(pUnknown.steps[0].value, '', '未知 action 不携带任意值执行');

  console.log('== 11. 其他动作与 when 条件 ==');
  const pMisc = await planner.plan({
    id: 't-misc', name: '动作集', params: [{ key: 'flag', label: '开关', source: 'input', required: false }],
    steps: [
      { action: 'click', selector: '#c', label: '点击', value: '' },
      { action: 'wait', selector: '#w', label: '等待', value: '', verify: '加载完成' },
      { action: 'read', selector: '#r', label: '读取', value: '', field: 'rOut', identity: '状态' },
      { action: 'table', selector: '#t', label: '表格', value: '', field: 'tOut', identity: '表格' },
      { action: 'download', selector: '#d', label: '下载', value: '', field: 'dOut', identity: '下载' },
      { action: 'choose', selector: '#ch', label: '选择', value: '固定选项', optionsSelector: '#opts' },
      { action: 'manual', selector: '#m', label: '人工确认', value: '', verify: '' },
      { action: 'type', selector: '#opt', label: '条件步', value: '开', when: 'flag' },
    ],
  }, { values: { flag: '1' } });
  eq(pMisc.count, 8, '其余动作均可用，when 为真时执行条件步');
  eq(pMisc.steps.find((s) => s.selector === '#ch').optionsSelector, '#opts', 'choose 保留 optionsSelector');
  const pMisc2 = await planner.plan({ id: 't-misc2', name: '动作集2', params: [{ key: 'flag', label: '开关', source: 'input', required: false }], steps: [{ action: 'type', selector: '#opt', label: '条件步', value: '开', when: 'flag' }] }, { values: { flag: '' } });
  eq(pMisc2.count, 0, 'when 参数存在但为空串时跳过');
}

main().then(() => {
  console.log('\n结果：' + (failures.length ? failures.length + ' 项失败' : '全部通过') + '，共 ' + checks + ' 项检查');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
  process.exit(failures.length ? 1 : 0);
}).catch((e) => {
  console.error('FATAL: ' + (e && e.stack ? e.stack : e));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e2) {}
  process.exit(1);
});
