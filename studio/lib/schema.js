// 留存素材模板：句式库、示例底稿、提示词构造、合规校验

const RISK_COMMON =
  '本页面由博道基金提供解读。风险提示：本材料仅特定客户交流使用，非基金宣传推介材料，并不构成广告或销售要约，或买入任何证券、基金或其它投资工具的建议或承诺，亦不构成任何法律文件。本材料包含机密信息、版权专有信息或私人信息，未经授权，请勿对资料内容进行任何更改或以任何方式传播、复制或派发。本基金管理人承诺以诚实信用、勤勉尽责的原则管理和运用基金财产，但不保证基金一定盈利，也不保证最低收益。基金的过往业绩并不代表其将来表现，本基金管理人管理的其他基金的业绩亦不构成对本基金业绩表现的保证，基金收益存在波动风险。投资有风险，敬请投资者认真阅读基金的基金合同、招募说明书、基金产品资料概要等相关法律文件，了解产品风险等级，做好风险测评，并选择适合自身风险承受能力的投资品种进行投资。';

const RISK_INDEX =
  '中证系列指数由中证指数有限公司编制和计算，其所有权归属中证。定期定额投资并不能规避基金投资所固有的风险，不是替代储蓄的等效理财方式。';

const RISK_STAR =
  '如果您购买的产品投资于科创板股票，将面临包括但不限于流动性风险、退市风险、投资集中度风险等投资科创板上市股票的特有风险，由此可能给基金净值带来不利影响或损失。';

const RISK_500_PERF =
  '业绩数据来源于博道基金并经托管人复核，指数数据来源于wind，博道中证500指数增强成立于2019年1月3日。统计区间2019/1/3-2025/12/31，业绩比较基准：中证500指数收益率×95%+同期银行活期存款利率（税后）×5%。';

const RISK_PRESETS = {
  index: RISK_COMMON + RISK_INDEX,
  star: RISK_COMMON + RISK_STAR,
  enhanced500: RISK_500_PERF + RISK_COMMON + RISK_INDEX,
};

// 楼层标题句式（常量，不交给模型自由发挥）
const FLOOR_PATTERNS = {
  floor1: (t) => '近况分析 近期' + t + '为何调整？',
  floor2: () => '后市展望 是否会继续调整？',
  floor3: (t) => '看好' + t + '的两大理由',
};

const EXAMPLES = {
  '300': {
    title: '留存配置底稿-300',
    mainTitle: '沪深300后市怎么看？',
    summary: '海外因素扰动使得A股短期有所承压。但长期来看，“耐心资本”首次写入五年规划，沪深300或成为核心承载工具。',
    tags: { lt: '外围震荡', lb: '阶段性调整', rt: '聚焦龙头', rb: '相对抗压' },
    floor1: {
      heading: '近况分析 近期A股为何调整？',
      subheading: '原因来自三方面',
      items: [
        { label: '中东局势恶化，油价上涨催生通胀担忧', text: '中东冲突持续升级，受地缘风险刺激，国际油价持续走高，全球通胀预期再度抬头，压制全球风险资产走势。' },
        { label: '全球加息预期升温，外资回流美国', text: '通胀预期反弹，直接带动海外加息预期重新升温。全球资金天然避险回流美元资产，对沪深300中的科技股形成直接压制。' },
        { label: '市场进入三季报披露期，资金转向业绩验证', text: '资金或从关注盈利预期转向关注业绩验证，入场或因观望因素而更为谨慎。' },
      ],
    },
    floor2: {
      heading: '后市展望 是否会继续调整？',
      items: [
        { label: '', text: '整体来看，国内基本面和政策环境未发生根本变化，部分三季报预喜公司仍受资金关注，9月出口表现远超预期，企业盈利改善逻辑未破坏；短期情绪冲击难免反复，但恐慌性下跌或也酝酿着中期布局机会。' },
        { label: '', text: '政策持续出台，四季度财政加快发力，监管鼓励回购分红，沪深300中现金流充裕的央企国企和高股息板块或持续受中长期资金关注。' },
      ],
    },
    floor3: {
      heading: '看好沪深300的两大理由',
      items: [
        { label: '', text: '24年以来长线资金多次在市场关键节点借道ETF增持A股，汇金、国新、诚通等长线资金均及时现身，聚焦大金融、大消费，沪深300是长线资金增持的主要载体之一。', source: '数据来源：Wind，统计区间分别为2024/1/25-2024/2/8、2024/9/16-2024/9/30、2025/4/7-2025/4/21、2026/7/16-2026/7/30，我国股市运作时间较短，不能反映证券市场发展的所有阶段，股市有风险，投资须谨慎。' },
        { label: '', text: '沪深300指数持续进化，“新经济”占比显著提升，电子超越银行板块成为沪深300第一大权重行业，紧跟经济发展走势，更精准地映射“新质生产力”发展方向。', source: '数据来源：wind，数据截至2026年10月22日，行业分类：中信一级行业。历史业绩并不预示其未来表现，我国股市运作时间较短，不能反映证券市场发展的所有阶段。' },
      ],
    },
    actionTitle: '您可以怎么做？',
    actionText: '面对震荡行情，依托沪深300本身覆盖大盘蓝筹与新兴产业的均衡结构，进一步采取定投策略，长期分批布局，有望摊薄持仓成本。',
    riskText: RISK_COMMON + RISK_INDEX,
  },
  '500': {
    title: '留存配置底稿-500',
    mainTitle: '中证500后市怎么看？',
    summary: '近期A股市场连续调整，但长期来看，中证500覆盖复苏核心行业，随着国内经济修复政策陆续推出，有望有所表现。',
    tags: { lt: '海外扰动', lb: '阶段性调整', rt: '政策发力', rb: '估值或修复' },
    floor1: {
      heading: '近况分析 近期A股为何调整？',
      subheading: '原因来自三方面',
      items: [
        { label: '中东局势恶化，油价上涨催生通胀担忧', text: '中东冲突持续升级，受地缘风险刺激，国际油价持续走高，全球通胀预期再度抬头，压制全球风险资产走势。' },
        { label: '全球加息预期升温，外资回流美国', text: '通胀预期反弹，直接带动海外加息预期重新升温。全球资金天然避险回流美元资产，对中证500中的科技股形成直接压制。' },
        { label: '市场进入三季报披露期，资金转向业绩验证', text: '资金或从关注盈利预期转向关注业绩验证，入场或因观望因素而更为谨慎。' },
      ],
    },
    floor2: {
      heading: '后市展望 是否会继续调整？',
      items: [
        { label: '', text: '整体来看，国内基本面和政策环境未发生根本变化，部分三季报预喜公司仍受资金关注，9月出口表现远超预期，企业盈利改善逻辑未破坏；短期情绪冲击难免反复，但恐慌性下跌或也酝酿着中期布局机会。' },
        { label: '', text: '政策持续出台，四季度财政加快发力，中证500作为中盘代表，覆盖广，成长性强，后续或随着成分股业绩改善，中长期有望受益于成分股净利润增长与结构性机会扩散。' },
      ],
    },
    floor3: {
      heading: '看好中证500的两大理由',
      items: [
        { label: '', text: '2026年二季度披露的业绩表现中，中证500增速相对领先，随着成分股业绩改善，中证500有望受益于盈利增速领先与结构性机会扩散。', source: '数据来源：wind，统计指数规模净利润（同比增长率）。2026年一季度净利增速统计区间2026.1.1-2026.3.31，2026年二季度净利增速统计区间2026.4.1-2026.6.30。我国股市运作时间较短，不能反映证券市场发展的所有阶段。市场有风险，投资需谨慎。' },
        { label: '', text: '均衡多面，把握复苏核心行业。将市场活跃主线编织在一起，中证500进可关联科技成长，退有制造业底色，也留着有色与化工那扇门，均衡宽基把握“传统”与“科技”。', source: '数据来源：wind，数据截至2026.10.23。我国股市运作时间较短，不能反映证券市场发展的所有阶段。市场有风险，投资需谨慎。' },
      ],
    },
    actionTitle: '您可以怎么做？',
    actionText: '面对震荡行情，中证500行业均衡，能够避免单一行业波动带来风险，有望平滑组合波动；此外，该产品连续七年跑赢中证500，长期跑赢指数能力强。',
    riskText: RISK_PRESETS.enhanced500,
  },
  '科创': {
    title: '留存配置底稿-科创',
    mainTitle: '科技板块调整，后续还会反弹吗？',
    summary: '近期科技成长板块有所承压，但总的来看，产业趋势并未发生根本性变化，中长期景气度有望延续。',
    tags: { lt: '海外扰动', lb: '阶段性调整', rt: '成长承压', rb: '可逢低布局' },
    floor1: {
      heading: '近况分析 近期科创为什么调整？',
      subheading: '原因来自两方面',
      items: [
        { label: '全球利率高位运行，成长股估值承压', text: '当前全球无风险利率仍处于高位，美债长端收益率持续运行在高位，资金机会成本上升。科创板以成长股为主，对利率变化更加敏感，当海外利率维持高位时，就会在一定程度上面临估值的压力。' },
        { label: '地缘冲突反复，加息预期升温', text: '美国9月CPI超出市场预期，叠加中东局势反复，油价和通胀预期再次受到扰动，推动市场加息预期升温，全球科技股随之承压，也同时在一定程度上影响到了A股成长板块。' },
      ],
    },
    floor2: {
      heading: '后市展望 是否会继续调整？',
      items: [
        { label: '', text: '整体来看，国内基本面和政策环境并没有发生根本变化，部分三季报预喜公司仍受资金关注，企业盈利改善逻辑未破坏；短期情绪冲击难免反复，但恐慌性下跌或也酝酿着中期布局机会。' },
        { label: '', text: '当前科技板块的阶段性回调，或仍属于交易层面的正常调整，从AI产业链的产业趋势来看，技术持续快速迭代、下游应用场景扩张以及政策环境的改善，有望支撑行业景气延续。' },
      ],
    },
    floor3: {
      heading: '看好科创综指的两大理由',
      items: [
        { label: '', text: '26年7月，中国国新、中国诚通首次明确把“科技企业股票及ETF”与“国资央企”并列纳入增持重点，持续增持半导体、AI等科技板块。', source: '' },
        { label: '', text: '物理AI正从模型训练走向实体部署，算力、仿真、本体制造与场景应用各环节的协作较前期更清晰。机器人、智驾、AI终端等方向持续获得全球科技巨头与产业资本投入，或将带动芯片、光模块等底层环节同步受益。', source: '' },
      ],
    },
    actionTitle: '您可以怎么做？',
    actionText: '近期科技主线震荡反复，单押赛道节奏较难把握，震荡行情下，投资者可采取“红利+科技”哑铃策略，有望更好地平衡组合波动。',
    riskText: RISK_COMMON + RISK_STAR,
  },
  // 由 Wind 实测快照生成后固化的第 4 个示例：中证1000
  '1000': {
    title: '留存配置底稿-中证1000',
    mainTitle: '中证1000还能拿住吗？',
    summary: '近20个交易日中证1000回调13.23%，估值仍偏高。短期情绪扰动未消，小盘成长的中期逻辑未被破坏。',
    tags: { lt: '外围扰动', lb: '阶段回调', rt: '估值偏高', rb: '分批布局' },
    floor1: {
      heading: '近况分析 近期中证1000为何调整？',
      subheading: '原因来自三方面',
      items: [
        { label: '外部扰动压制风险偏好', text: '海外利率与地缘因素反复，全球风险偏好回落。中证1000以中小市值公司为主，对流动性和情绪变化更敏感，在本轮调整中弹性更大。' },
        { label: '估值仍在偏高区间', text: '截至统计日，中证1000市盈率（TTM）37.72倍、市净率（LF）1.98倍。风险偏好回落时，高估值成分更容易被先卖出。' },
        { label: '三季报披露期，资金转向业绩验证', text: '资金从关注盈利预期转向关注业绩兑现，入场节奏更为谨慎，短期波动被放大。' },
      ],
    },
    floor2: {
      heading: '后市展望 是否会继续调整？',
      items: [
        { label: '', text: '国内基本面和政策环境未发生根本变化。中证1000成分股以中小市值成长公司为主，盈利修复的方向没有改变，短期情绪冲击不改中期逻辑。' },
        { label: '', text: '年初至今中证1000回调16.67%，近20个交易日回调13.23%，调整已释放部分估值压力。若后续成交回暖、盈利兑现，指数有望逐步修复。' },
      ],
    },
    floor3: {
      heading: '看好中证1000的两大理由',
      items: [
        { label: '', text: '中证1000覆盖1000只中小市值公司，行业分布分散，单一行业波动对指数的冲击相对有限。', source: '数据来源：wind，数据截至2026年11月3日。我国股市运作时间较短，不能反映证券市场发展的所有阶段。市场有风险，投资需谨慎。' },
        { label: '', text: '经过本轮调整，中证1000市盈率（TTM）37.72倍、市净率（LF）1.98倍，近20个交易日回调13.23%，估值压力有所释放，中小盘成长的性价比抬升。', source: '数据来源：wind，统计区间为近20个交易日（截至2026年11月3日），估值指标为市盈率TTM与市净率LF。我国股市运作时间较短，不能反映证券市场发展的所有阶段。市场有风险，投资需谨慎。' },
      ],
    },
    actionTitle: '您可以怎么做？',
    actionText: '中证1000波动大于宽基平均，单笔重仓的择时难度较高。更稳妥的做法是用定投分批参与，把成本摊在不同位置，避免在情绪最热或最冷时一次性决策。',
    riskText: RISK_COMMON + RISK_INDEX,
    imagePrompt: '用于基金投顾留存页面的顶部底图：中小盘成长与城市天际线结合，蓝色科技金融质感，留白充足，无文字。',
  },
};

const SCHEMA_HINT = `严格输出如下 JSON（不要任何多余文字、不要 markdown 代码块）：
{
  "title": "留存配置底稿-<标的简称>",
  "mainTitle": "问句形式主标题",
  "summary": "限 56 字以内",
  "tags": {"lt":"4字","lb":"4字","rt":"4字","rb":"4字"},
  "floor1": {"heading":"近况分析 近期X为何调整？","subheading":"原因来自N方面","items":[{"label":"小标题","text":"解释"}]},
  "floor2": {"heading":"后市展望 是否会继续调整？","items":[{"label":"","text":"论述"}]},
  "floor3": {"heading":"看好X的两大理由","items":[{"label":"","text":"论述","source":"数据来源：..."}]},
  "actionTitle": "您可以怎么做？",
  "actionText": "行动建议，1段",
  "riskText": "风险提示全文",
  "imagePrompt": "底图画面描述，中文"
}`;

function buildMessages(input, template) {
  const {
    target = '',
    product = '',
    circle = '',
    drivers = '',
    snapshot = '',
    actionHint = '',
    riskType = 'index',
    extra = '',
    exampleKey = '300',
  } = input;

  const presetRisk =
    riskType === 'star' ? RISK_PRESETS.star : riskType === 'enhanced500' ? RISK_PRESETS.enhanced500 : RISK_PRESETS.index;
  const riskText = template && template.riskText ? template.riskText : presetRisk;
  const guide = template ? require('./templates').buildTemplateGuide(template, circle) : '';
  const floorHint = template
    ? '\n8. 楼层标题必须严格按照模板固定句式，不得改写。\n9. 行动卡必须匹配模板圈层口径。'
    : '';

  const system = `你是博道基金互联网金融运营的素材撰写专家，负责「做持营——留存服务」页面素材。
写作必须遵守平台「好服务」标准：对的人、对的时点、可信的判断、清晰的行动。
硬性规则：
1. 先结论后解释，开头直击用户当下的问题，不铺垫宏观背景。
2. 判断必须有依据（数据、估值分位、运作事实），禁止情绪安抚式空话。
3. 不得编造任何数字、日期、统计区间。只能用「输入材料」中给出的数据；没有数据就不写数字。
4. 风险提示必须原样使用提供的文本，逐字不改。
5. 语言克制专业，不使用"必涨、稳赚、抄底、绝对"等表述。
6. 简要说明不超过 56 字；四角标签各不超过 4 字。
7. 楼层标题沿用模板句式，不要自创新句式。${floorHint}
${SCHEMA_HINT}`;

  // 有模板时不回退到内置示例，避免把别家产品样稿当成风格参照
  const ex = template
    ? (template.examples && template.examples[0] && template.examples[0].doc) || null
    : (EXAMPLES[exampleKey] || EXAMPLES['300']);
  const styleRef = ex
    ? `\n【风格参照（同口径示例，不要抄内容，只学结构与语气）】\n${JSON.stringify(ex, null, 2)}\n`
    : '';
  const user = `【本次要写的底稿】
标的：${target || '（未填）'}
产品：${product || '（未填，可为空）'}
覆盖圈层：${circle || '通用留存'}
行动方向：${actionHint || '（未指定，按标的特性给出一个可执行的下一步）'}

【当期归因素材（事实来源，必须基于此写楼层一）】
${drivers || '（未提供，请只做定性描述，不写具体数字）'}

【数据快照（楼层三引用数据的唯一来源）】
${snapshot || '（未提供，则楼层三不写具体数字，source 留空字符串）'}

【额外要求】
${extra || '无'}

${guide ? guide + '\n\n' : ''}【风险提示（原样使用）】
${riskText}
${styleRef}
只输出 JSON。`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function countChars(s) {
  return [...String(s || '').replace(/\s/g, '')].length;
}

function validate(doc) {
  const issues = [];
  const push = (level, field, msg) => issues.push({ level, field, msg });

  if (!doc.mainTitle) push('error', 'mainTitle', '主标题不能为空');
  if (countChars(doc.summary) > 56) push('error', 'summary', `简要说明 ${countChars(doc.summary)} 字，超过 56 字上限`);
  if (countChars(doc.summary) === 0) push('error', 'summary', '简要说明不能为空');

  const tags = doc.tags || {};
  ['lt', 'lb', 'rt', 'rb'].forEach((k) => {
    if (!tags[k]) push('warn', 'tags.' + k, '四角文案缺失');
    else if (countChars(tags[k]) > 5) push('warn', 'tags.' + k, `建议不超过 5 字（当前 ${countChars(tags[k])}）`);
  });

  const f1 = doc.floor1 || {};
  const f2 = doc.floor2 || {};
  const f3 = doc.floor3 || {};
  if (!f1.heading || !countChars(f1.heading)) push('error', 'floor1.heading', '楼层一标题缺失');
  if (!f1.items || !f1.items.length) push('error', 'floor1.items', '楼层一至少 1 条归因');
  if (!f2.items || !f2.items.length) push('error', 'floor2.items', '楼层二至少 1 条');
  if (!f3.items || !f3.items.length) push('error', 'floor3.items', '楼层三至少 1 条');

  (f3.items || []).forEach((it, i) => {
    if (!it.source) push('warn', 'floor3.items[' + i + '].source', '该条缺数据来源，合规需补');
    else if (!/数据来源|来源/.test(it.source)) push('warn', 'floor3.items[' + i + '].source', '数据来源格式建议以「数据来源：」开头');
  });

  if (!doc.actionText) push('error', 'actionText', '行动卡内容缺失');
  if (!doc.riskText || countChars(doc.riskText) < 150) push('error', 'riskText', '风险提示疑似不完整');
  else {
    if (!/风险提示/.test(doc.riskText)) push('warn', 'riskText', '缺少「风险提示」字样');
    if (!/不构成/.test(doc.riskText)) push('warn', 'riskText', '缺少「不构成」免责表述');
  }

  if (doc.riskText && /科创板/.test(doc.product || doc.title || '') && !/科创板/.test(doc.riskText)) {
    push('warn', 'riskText', '产品涉及科创板，建议补充科创板特有风险提示');
  }

  return issues;
}

module.exports = { buildMessages, validate, EXAMPLES, RISK_PRESETS, RISK_COMMON, RISK_INDEX, RISK_STAR, FLOOR_PATTERNS };
