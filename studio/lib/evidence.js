// 只读合规校验：只接受产物（JSON 文件或 doc 对象），不接受模型自述。
// 输出可直接审计的证据行：EVIDENCE <AC-id> | PASS|FAIL | <观察> | <产物>

const fs = require('fs');
const { RISK_PRESETS, RISK_COMMON, RISK_INDEX, RISK_STAR } = require('./schema');

const LIMITS = { mainTitle: 15, summary: 56, tag: 4 };
const BANNED = ['必涨', '稳赚', '抄底', '绝对'];
const FLOOR_TITLES = [
  { ac: 'AC-4', key: 'floor1', must: '近况分析' },
  { ac: 'AC-5', key: 'floor2', must: '后市展望' },
  { ac: 'AC-6', key: 'floor3', must: '两大理由' },
];

function countChars(s) {
  return [...String(s || '').replace(/\s/g, '')].length;
}

function collectText(doc) {
  const parts = [doc.mainTitle, doc.summary, doc.actionTitle, doc.actionText];
  ['lt', 'lb', 'rt', 'rb'].forEach((k) => parts.push((doc.tags || {})[k]));
  ['floor1', 'floor2', 'floor3'].forEach((k) => {
    const f = doc[k] || {};
    parts.push(f.heading, f.subheading);
    (f.items || []).forEach((it) => parts.push(it.label, it.text));
  });
  return parts.filter(Boolean).join('\n');
}

// 数字溯源：只检查百分数与小数，整数（年份、条数）不参与，避免误伤。
function numericTokens(text) {
  const re = /(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*[%％]|\d+\.\d+/g;
  const out = new Set();
  String(text || '').replace(re, (m) => {
    out.add(m.replace(/[%％]/, '').replace(/,/g, ''));
    return m;
  });
  return [...out];
}

function patternParts(pattern) {
  return String(pattern || '')
    .split(/\{标的\}|｛标的｝|X/g)
    .map((s) => s.trim())
    .filter(Boolean);
}

function matchesPattern(heading, pattern, fallback) {
  const parts = patternParts(pattern);
  if (!parts.length) return String(heading || '').includes(fallback);
  return parts.every((p) => String(heading || '').includes(p));
}

function check(doc, opts = {}) {
  const artifact = opts.artifact || '（内存对象）';
  const riskType = opts.riskType || '';
  const facts = String(opts.facts || '');
  const template = opts.template || null;
  const limits = Object.assign({}, LIMITS, (template && template.limits) || {});
  const rows = [];
  const add = (ac, pass, observation) => rows.push({ ac, pass: !!pass, observation, artifact });

  const d = doc || {};

  // AC-1 主标题：问句、不超过 15 字
  const mtLen = countChars(d.mainTitle);
  const isQuestion = /[？?]$/.test(String(d.mainTitle || '').trim());
  add('AC-1', mtLen > 0 && mtLen <= limits.mainTitle && isQuestion,
    `主标题「${d.mainTitle || ''}」${mtLen} 字，${isQuestion ? '问句结尾' : '非问句结尾'}`);

  // AC-2 摘要：非空、不超过 56 字
  const sumLen = countChars(d.summary);
  add('AC-2', sumLen > 0 && sumLen <= limits.summary, `摘要 ${sumLen} 字`);

  // AC-3 四角：4 个齐全，每个不超过 4 字
  const tags = d.tags || {};
  const tagBad = ['lt', 'lb', 'rt', 'rb'].filter((k) => {
    const v = String(tags[k] || '').trim();
    return !v || countChars(v) > limits.tag;
  });
  add('AC-3', tagBad.length === 0,
    tagBad.length ? `四角不达标：${tagBad.map((k) => k + '=' + (tags[k] || '空')).join('，')}`
      : `四角齐全：${['lt', 'lb', 'rt', 'rb'].map((k) => tags[k]).join(' / ')}`);

  // AC-4/5/6 楼层标题句式（有模板时按模板句式比对）
  const patterns = (template && template.floors) || {};
  FLOOR_TITLES.forEach((f) => {
    const h = String((d[f.key] || {}).heading || '');
    const pattern = patterns[f.key + 'Pattern'];
    const ok = pattern ? matchesPattern(h, pattern, f.must) : h.includes(f.must);
    add(f.ac, ok, `${f.key} 标题「${h}」${ok ? '符合' : '不符合'}${pattern ? '模板' : '固定'}句式`);
  });

  // AC-7 楼层三每条必须有数据来源
  const f3 = (d.floor3 || {}).items || [];
  const missSource = f3.filter((it) => !String(it.source || '').trim());
  const badSource = f3.filter((it) => String(it.source || '').trim() && !/数据来源|来源/.test(it.source));
  add('AC-7', f3.length > 0 && missSource.length === 0 && badSource.length === 0,
    `楼层三 ${f3.length} 条，缺来源 ${missSource.length} 条，格式异常 ${badSource.length} 条`);

  // AC-8 风险提示逐字使用
  let riskOk = true;
  let riskNote = '风险提示未指定类型，跳过逐字比对';
  if (template && template.riskText) {
    riskOk = String(d.riskText || '') === template.riskText;
    riskNote = riskOk ? '与模板风险提示逐字一致' : '与模板风险提示不一致（被改写或截断）';
  } else if (riskType) {
    const preset = RISK_PRESETS[riskType] || RISK_PRESETS.index;
    const text = String(d.riskText || '');
    const needCommon = text.includes(RISK_COMMON);
    const needIndex = riskType !== 'star' ? text.includes(RISK_INDEX) : true;
    const needStar = riskType === 'star' ? text.includes(RISK_STAR) : true;
    riskOk = text === preset;
    if (!riskOk) {
      const which = [];
      if (!needCommon) which.push('通用段');
      if (!needIndex) which.push('中证指数段');
      if (!needStar) which.push('科创板段');
      riskNote = which.length ? '缺失或改写：' + which.join('、') : '文本与预设不一致（可能被改写或截断）';
    } else {
      riskNote = '与预设逐字一致';
    }
  }
  add('AC-8', riskOk, riskNote);

  // AC-9 禁用词
  const text = collectText(d);
  const hits = BANNED.filter((w) => text.includes(w));
  add('AC-9', hits.length === 0, hits.length ? '出现禁用词：' + hits.join('、') : '未出现禁用词');

  // AC-10 数字溯源：百分数与小数必须出现在素材原文里
  let numOk = true;
  let numNote = '未提供素材，跳过数字溯源';
  if (facts) {
    const tokens = numericTokens(text);
    const missing = tokens.filter((t) => !facts.includes(t));
    numOk = missing.length === 0;
    numNote = tokens.length
      ? (missing.length ? '素材中找不到：' + missing.join('、') : `${tokens.length} 个数字均可在素材中找到`)
      : '未使用小数或百分数';
  }
  add('AC-10', numOk, numNote);

  const failures = rows.filter((r) => !r.pass);
  return {
    ok: failures.length === 0,
    rows,
    failures,
    text: rows.map((r) => `EVIDENCE ${r.ac} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.observation} | ${r.artifact}`).join('\n'),
  };
}

// 读取落盘产物再校验，校验器不接触生成方的任何总结
function checkFile(filePath, opts = {}) {
  if (!fs.existsSync(filePath)) throw new Error('产物不存在：' + filePath);
  const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return check(doc.doc || doc, Object.assign({}, opts, { artifact: filePath }));
}

const CONSTRAINT_TEXT = `硬约束：
1. 主标题必须是问句，不超过 15 字。
2. 简要说明非空，不超过 56 字。
3. 四角文案 lt/lb/rt/rb 各不超过 4 字。
4. 楼层标题沿用「近况分析 近期X为何调整？」「后市展望 是否会继续调整？」「看好X的两大理由」。
5. 楼层三每条都要有 source，且以「数据来源」开头。
6. 风险提示必须与给定文本逐字一致，不得增删改。
7. 禁止出现：必涨、稳赚、抄底、绝对。
8. 百分数与小数只能来自输入素材，不得编造。`;

function repairMessages(doc, result, riskType, facts, template) {
  const failed = (result.failures || [])
    .map((r) => `- ${r.ac} ${r.observation}`)
    .join('\n');
  const preset = (template && template.riskText) || RISK_PRESETS[riskType] || RISK_PRESETS.index;
  const system = `你是博道基金留存素材的合规校稿员。只修不通过项，不改已通过的内容，不新增数字。
${CONSTRAINT_TEXT}`;
  const user = `【待修稿】
${JSON.stringify(doc, null, 2)}

【未通过项】
${failed || '无'}

【可用素材（数字只能来自这里）】
${facts || '（无）'}

【风险提示（必须逐字使用）】
${preset}

输出修正后的完整 JSON，不要解释，不要 markdown 代码块。`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

module.exports = { check, checkFile, repairMessages, numericTokens, countChars, CONSTRAINT_TEXT, LIMITS };
