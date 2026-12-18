// 留存底稿 docx 解析回归：
// 1) 目标「科创留存底稿 12.11-clean.docx」解析结构、不丢内容校验、选进底图的 section
// 2) 旧版 300 格式（纯段落锚点 + 楼层一/二/三 + 近况分析/后市展望/看好…理由）回归
// 3) 新格式：h1-h6 未知标题、行内冒号值、前置正文落 intro
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const mammoth = require('mammoth');
const { Document, Packer, Paragraph, TextRun, HeadingLevel } = require('docx');
const CY = require('../lib/chiying');

const TARGET = 'C:/Users/lenovo/.minimax/v2/assets/2026/12/16/14-42-06-267-asset_20261216-144206-267_f569ca7f9e2a_920c6cc8-科创留存底稿 12.11-clean.docx';

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// 独立于 lib/chiying.js 直接读 mammoth HTML，列出源段落文本与图片数
async function sourceLines(buffer) {
  const r = await mammoth.convertToHtml(
    { buffer },
    {
      convertImage: mammoth.images.imgElement((image) =>
        image.read('base64').then((data) => ({ src: 'data:' + image.contentType + ';base64,' + data }))
      ),
    }
  );
  const html = r.value;
  const out = [];
  const re = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>|<p[^>]*>([\s\S]*?)<\/p>|<li[^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const level = m[1] ? Number(m[1]) : 0;
    const inner = m[2] || m[3] || m[4] || '';
    const text = decodeEntities(inner.replace(/<[^>]+>/g, '')).replace(/\u00a0/g, ' ').trim();
    if (text) out.push({ text, level });
  }
  const imgCount = (html.match(/<img\b/gi) || []).length;
  return { lines: out, imgCount, messages: r.messages || [] };
}

function allBlocks(sections) {
  return sections.reduce((n, s) => n + (s.blocks || []).length, 0);
}

function sectionTexts(sections) {
  const arr = [];
  sections.forEach((s) => (s.blocks || []).forEach((b) => { if (b.type === 'text') arr.push(String(b.text).trim()); }));
  return arr;
}

const ANCHOR_RE = [
  /^留存配置底稿/,
  /^主标题(?:\s*[（(][^（）()]*[）)])?$/,
  /^简要说明(?:\s*[（(][^（）()]*[）)])?$/,
  /^页面四角文案$/,
  /^(?:左侧|右侧)(?:上方|下方)文案$/,
  /^底图$/,
  /^行动卡$/,
  /^风险提示$/,
  /^楼层\s*[一二三四五六半1-6]\s*$/,
  /^近况分析(?:\s|$)/,
  /^后市展望(?:\s|$)/,
  /^看好.{0,30}理由$/,
];

function isAnchorLike(line) {
  return ANCHOR_RE.some((re) => re.test(line.text));
}

function printSections(title, sections) {
  console.log('\n=== ' + title + ' ===');
  sections.forEach((s, i) => {
    const t = (s.blocks || []).filter((b) => b.type === 'text').length;
    const img = (s.blocks || []).filter((b) => b.type === 'image').length;
    console.log(
      String(i + 1).padStart(2) + '. key=' + s.key + ' | label=' + s.label + ' | heading=' + s.heading +
      ' | blocks=' + (s.blocks || []).length + ' (text ' + t + ', image ' + img + ')'
    );
  });
}

async function testTarget() {
  const buffer = fs.readFileSync(TARGET);
  const parsed = await CY.parseDocxBuffer(buffer);
  const { sections, title, warnings } = parsed;
  console.log('\n########## 目标：科创留存底稿 12.11-clean.docx ##########');
  console.log('title =', title, '| warnings =', warnings.length);
  printSections('解析 sections', sections);

  // 结构断言
  const keys = sections.map((s) => s.key);
  assert.strictEqual(title, '留存配置底稿-科创');
  assert.deepStrictEqual(keys, ['mainTitle', 'summary', 'tags', 'sec1', 'sec2', 'sec3', 'action', 'risk'], 'keys 顺序/数量');
  const byKey = Object.fromEntries(sections.map((s) => [s.key, s]));
  assert.deepStrictEqual(byKey.mainTitle.blocks.map((b) => b.text), ['近期科创为何波动较大？'], '主标题问句值不应被切段');
  assert.ok(byKey.action.blocks.some((b) => b.type === 'text' && b.text === '您可以怎么做？'), '行动卡内问句应留在 blocks');
  assert.ok(!byKey.action.blocks.some((b) => b.text === '行动卡'), '行动卡锚点不应进正文');
  assert.ok(!byKey.risk.blocks.some((b) => b.text === '风险提示'), '风险提示锚点不应进正文');
  assert.ok(byKey.action.blocks.some((b) => b.type === 'text' && /^风险提示：上图内容仅供参考/.test(b.text)), '行动卡内「风险提示：…」正文不得被误识别为风险提示锚点');
  assert.deepStrictEqual(byKey.tags.heading, '左侧上方文案');
  assert.deepStrictEqual(byKey.tags.blocks.filter((b) => b.type === 'text').map((b) => b.text), ['历史分位', '左侧下方文案', '12.80%', '右侧上方文案', '估值低位', '右侧下方文案', '性价比凸显']);
  assert.strictEqual(byKey.sec1.heading, '近期市场为何反复震荡？');
  assert.strictEqual(byKey.sec1.label, '近期市场为何反复震荡');
  assert.strictEqual(byKey.sec2.heading, '为什么看好？后市还有机会吗？');
  assert.strictEqual(byKey.sec2.label, '为什么看好？后市还有机会吗');
  assert.strictEqual(byKey.sec3.heading, '担心波动太大，可以尝试的配置思路是什么？');
  assert.strictEqual(byKey.sec3.label, '担心波动太大，可以尝试的配置思路是什么');
  sections.forEach((s) => assert.ok(Array.from(String(s.label)).length <= 20, 'label ≤ 20 字: ' + s.label));
  assert.strictEqual(warnings.length, 0, 'Unrecognised paragraph style 警告应被过滤');

  // 不丢内容校验：源段落文本逐行与 sections 的 blocks 文本 / heading 比对（锚点/版面标记除外）
  const src = await sourceLines(buffer);
  const blocksText = sectionTexts(sections);
  const headings = sections.map((s) => String(s.heading || '').trim()).filter(Boolean);
  const blockSet = new Set(blocksText);
  const headingSet = new Set(headings);
  const skippedAnchors = [];
  const contentLines = [];
  src.lines.forEach((l) => {
    if (isAnchorLike(l)) skippedAnchors.push(l.text);
    else contentLines.push(l);
  });
  const inBlocks = [];
  const inHeadings = [];
  const missing = [];
  contentLines.forEach((l) => {
    if (blockSet.has(l.text)) inBlocks.push(l.text);
    else if (headingSet.has(l.text)) inHeadings.push(l.text);
    else missing.push(l.text);
  });
  const parsedImgs = sections.reduce((n, s) => n + (s.blocks || []).filter((b) => b.type === 'image').length, 0);
  console.log('\n--- 不丢内容校验 ---');
  console.log('源段落总数(非空) =', src.lines.length, '| 锚点/版面标记(跳过) =', skippedAnchors.length, '| 正文行 =', contentLines.length);
  console.log('落在 blocks 文本 =', inBlocks.length, '| 作为分段标题 heading =', inHeadings.length, '| 缺失 =', missing.length);
  console.log('正文保留率 =', contentLines.length ? (((inBlocks.length + inHeadings.length) / contentLines.length) * 100).toFixed(1) + '%' : 'n/a');
  console.log('图片：源 =', src.imgCount, '| 解析 =', parsedImgs);
  console.log('跳过的锚点/标记：', skippedAnchors.join(' / '));
  if (missing.length) console.log('缺失文本：', missing);
  assert.strictEqual(missing.length, 0, '存在未保留的正文内容');
  assert.strictEqual(parsedImgs, src.imgCount, '图片数量应一致');
  assert.strictEqual(inHeadings.length, 3, '3 个问句标题进入 heading');
  assert.strictEqual(inBlocks.length, contentLines.length - 3, '除 3 个问句标题外的正文全部在 blocks');

  // 选进底图的 section
  const picked = CY.selectBaseImageSections({ sections });
  console.log('\n--- 选进底图的 sections ---');
  console.log(picked.map((s) => s.key + '(' + s.label + ')').join('、'));
  assert.deepStrictEqual(picked.map((s) => s.key), ['sec1', 'sec2', 'sec3']);
  return { sections, parsed, picked };
}

async function buildDocx(children) {
  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}
function P(text, opts) {
  return new Paragraph({ children: [new TextRun({ text, ...(opts || {}) })], ...(opts && opts.para ? opts.para : {}) });
}
function H(text, level) {
  return new Paragraph({ heading: level, children: [new TextRun(text)] });
}

async function testOldFormat() {
  console.log('\n########## 回归：旧版 300-10-23 格式（纯 <p> 锚点 + 楼层标记） ##########');
  const lines = [
    '留存配置底稿-300',
    '主标题',
    '沪深300后市怎么看？',
    '简要说明（限56字）',
    '海外因素扰动使得A股短期有所承压。但长期来看，“耐心资本”首次写入五年规划。',
    '左侧上方文案',
    '外围震荡',
    '左侧下方文案',
    '阶段性调整',
    '右侧上方文案',
    '聚焦龙头',
    '右侧下方文案',
    '相对抗压',
    '楼层一',
    '近况分析 近期A股为何调整？',
    '副标题：原因来自三方面',
    '1）中东局势恶化，油价上涨催生通胀担忧',
    '中东冲突持续升级，受地缘风险刺激，国际油价持续走高。',
    '楼层二',
    '后市展望 是否会继续调整？',
    '1）整体来看，国内基本面和政策环境未发生根本变化。',
    '楼层三',
    '看好沪深300的两大理由',
    '1）24年以来长线资金多次在市场关键节点借道ETF增持A股。',
    '数据来源：Wind，统计区间2024/1/25-2024/2/8。',
    '行动卡',
    '您可以怎么做？',
    '面对震荡行情，依托沪深300本身覆盖大盘蓝筹与新兴产业的均衡结构，进一步采取定投策略。',
    '风险提示',
    '数据来源：wind，截至2026年10月22日，本页面由博道基金提供解读。',
  ];
  const buf = await buildDocx(lines.map((t) => P(t)));
  const parsed = await CY.parseDocxBuffer(buf);
  printSections('旧格式解析 sections', parsed.sections);
  const keys = parsed.sections.map((s) => s.key);
  assert.deepStrictEqual(keys, ['mainTitle', 'summary', 'tags', 'floor1', 'floor2', 'floor3', 'action', 'risk']);
  const byKey = Object.fromEntries(parsed.sections.map((s) => [s.key, s]));
  assert.deepStrictEqual(parsed.title, '留存配置底稿-300');
  assert.strictEqual(byKey.mainTitle.label, '主标题');
  assert.deepStrictEqual(byKey.mainTitle.blocks.map((b) => b.text), ['沪深300后市怎么看？']);
  assert.strictEqual(byKey.summary.heading, '简要说明（限56字）');
  assert.strictEqual(byKey.tags.heading, '左侧上方文案');
  assert.deepStrictEqual(byKey.tags.blocks.filter((b) => b.type === 'text').map((b) => b.text), ['外围震荡', '左侧下方文案', '阶段性调整', '右侧上方文案', '聚焦龙头', '右侧下方文案', '相对抗压']);
  assert.strictEqual(byKey.floor1.label, '楼层一');
  assert.strictEqual(byKey.floor1.heading, '近况分析 近期A股为何调整？');
  assert.strictEqual(byKey.floor1.blocks[0].text, '副标题：原因来自三方面');
  assert.strictEqual(byKey.floor2.label, '楼层二');
  assert.strictEqual(byKey.floor2.heading, '后市展望 是否会继续调整？');
  assert.strictEqual(byKey.floor3.label, '楼层三');
  assert.strictEqual(byKey.floor3.heading, '看好沪深300的两大理由');
  assert.strictEqual(byKey.action.heading, '行动卡');
  assert.strictEqual(byKey.action.blocks[0].text, '您可以怎么做？');
  assert.strictEqual(byKey.risk.blocks.length, 1);

  const picked = CY.selectBaseImageSections(parsed);
  console.log('旧格式选进底图：', picked.map((s) => s.key + '(' + s.label + ')').join('、'));
  assert.deepStrictEqual(picked.map((s) => s.key), ['floor1', 'floor2', 'floor3']);

  // 无楼层标记的旧格式：label 回落为短名 近况分析/后市展望/看好理由
  const lines2 = ['留存配置底稿-300', '近况分析 近期A股为何调整？', '正文一。', '后市展望 是否会继续调整？', '正文二。', '看好沪深300的两大理由', '正文三。'];
  const p2 = await CY.parseDocxBuffer(await buildDocx(lines2.map((t) => P(t))));
  console.log('无楼层标记旧格式：', p2.sections.map((s) => s.key + '/' + s.label + '/' + s.heading).join(' | '));
  assert.deepStrictEqual(p2.sections.map((s) => s.key), ['floor1', 'floor2', 'floor3']);
  assert.deepStrictEqual(p2.sections.map((s) => s.label), ['近况分析', '后市展望', '看好理由']);
  console.log('旧格式回归：通过');
}

async function testNewFormatVariants() {
  console.log('\n########## 新格式补充：前置正文 / 行内冒号值 / h2 未知标题 / 底图有正文 ##########');
  const buf = await buildDocx([
    P('这是一段出现在所有版式锚点之前的说明文字。'),
    P('主标题：带冒号的行内主标题？'),
    P('简要说明（限56字）：这是一段行内简要说明。'),
    P('底图'),
    P('底图区先出现的一段普通正文，没有问句标题。'),
    P('通用问句标题一？'),
    P('正文第一段。'),
    H('二级小标题', HeadingLevel.HEADING_2),
    P('正文第二段。'),
    P('风险提示'),
    P('风险正文。'),
  ]);
  const parsed = await CY.parseDocxBuffer(buf);
  printSections('新格式补充 sections', parsed.sections);
  const byKey = Object.fromEntries(parsed.sections.map((s) => [s.key, s]));
  assert.ok(byKey.intro, '前置正文应落入 intro 段');
  assert.deepStrictEqual(byKey.intro.blocks.map((b) => b.text), ['这是一段出现在所有版式锚点之前的说明文字。']);
  assert.deepStrictEqual(byKey.mainTitle.blocks.map((b) => b.text), ['带冒号的行内主标题？']);
  assert.strictEqual(byKey.mainTitle.heading, '主标题');
  assert.strictEqual(byKey.summary.heading, '简要说明（限56字）');
  assert.deepStrictEqual(byKey.summary.blocks.map((b) => b.text), ['这是一段行内简要说明。']);
  assert.deepStrictEqual(byKey.bg.blocks.map((b) => b.text), ['底图区先出现的一段普通正文，没有问句标题。']);
  assert.strictEqual(byKey.sec1.heading, '通用问句标题一？');
  assert.strictEqual(byKey.sec1.label, '通用问句标题一');
  assert.strictEqual(byKey.sec2.heading, '二级小标题');
  assert.strictEqual(byKey.sec2.label, '二级小标题');
  assert.deepStrictEqual(byKey.risk.blocks.map((b) => b.text), ['风险正文。']);
  const picked = CY.selectBaseImageSections(parsed);
  console.log('补充新格式选进底图：', picked.map((s) => s.key + '(' + s.label + ')').join('、'));
  assert.deepStrictEqual(picked.map((s) => s.key), ['intro', 'bg', 'sec1', 'sec2']);
  // 固定版式 label 仍被排除（构造 draft 校验）
  const fixedPicked = CY.selectBaseImageSections({
    sections: [
      { key: 'x1', label: '主标题', heading: '主标题', blocks: [{ type: 'text', text: 'a' }] },
      { key: 'x2', label: '风险提示', heading: '风险提示', blocks: [{ type: 'text', text: 'b' }] },
      { key: 'bg', label: '底图', heading: '底图', blocks: [{ type: 'text', text: 'c' }] },
      { key: 'x3', label: '通用内容', heading: '通用内容', blocks: [{ type: 'text', text: 'd' }] },
    ],
  });
  assert.deepStrictEqual(fixedPicked.map((s) => s.key), ['bg', 'x3']);
  console.log('新格式补充回归：通过');
}

(async () => {
  await testTarget();
  await testOldFormat();
  await testNewFormatVariants();
  console.log('\nALL CHECKS PASSED');
})().catch((e) => {
  console.error('\nVERIFY FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
