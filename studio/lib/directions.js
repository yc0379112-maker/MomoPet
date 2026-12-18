// 6 个「写作角度」：先由前置决策收敛，再按角度分工，避免互相撞车
const ANGLES = [
  {
    key: 'pullback',
    label: '回调幅度 · 跌了多少',
    thesis: '先回答跌幅，再判断这个跌幅是否已经反映悲观预期',
    boundary: '本方向只负责回答「跌了多少、跌到什么位置」。不得展开资金流向、成分结构、政策解读。',
    extra: `楼层一必须用输入中的 20日/60日/年初至今涨跌幅说明回调幅度，并解释成因。
楼层三的两条理由优先使用估值（市盈率TTM、市净率LF）与回调后的性价比。
行动卡给出"分批/定投"类建议，措辞克制。`,
  },
  {
    key: 'flow',
    label: '资金面 · 谁在买',
    thesis: '回答资金是在撤还是在进，以及这对持有意味着什么',
    boundary: '本方向只负责回答「资金在进还是在出」。不得展开具体跌幅数字、成分行业结构、政策条文。',
    extra: `楼层一围绕成交额与近期资金行为展开；楼层三优先使用长线资金、ETF、外资增持等新闻事实（只能引用输入中出现的）。
若输入中没有资金相关事实，楼层三改为"估值与盈利匹配度"，禁止编造资金数据。
行动卡给出"跟随长线资金节奏、不追涨杀跌"类建议。`,
  },
  {
    key: 'structure',
    label: '结构 · 指数里装了什么',
    thesis: '解释成分结构为什么决定了这只指数的抗压能力',
    boundary: '本方向只负责回答「里面装了什么、结构意味着什么」。不得展开跌幅排名、资金数据、政策预期。',
    extra: `楼层一讲调整的外部原因，一句带过；楼层三讲结构优势（行业分布、新经济占比、龙头集中度），只能用输入中已有的事实，没有就做定性描述。
行动卡强调"结构均衡本身就是一种风控"。`,
  },
  {
    key: 'policy',
    label: '政策与事件 · 现在发生了什么',
    thesis: '以近期政策或事件为主线，说明对持有人的实际影响',
    boundary: '本方向只负责回答「最近发生了哪些事、传导路径是什么」。不得展开估值分位、资金进出、同类对比。',
    extra: `楼层一用输入中的新闻事件作为归因；楼层二判断这些事件的持续性与传导路径。
楼层三引用长线资金或政策落地的公开事实；没有数据支撑时只给定性判断，source 留空。
行动卡给出"不因短期事件改变长期配置"类建议。`,
  },
  {
    key: 'earnings',
    label: '盈利与估值 · 贵不贵',
    thesis: '用「盈利能否消化估值」回答用户对价格的焦虑',
    boundary: '本方向只负责回答「贵不贵、盈利能不能接住」。不得展开新闻事件、资金流向、成分行业故事。',
    extra: `楼层一讲调整成因；楼层二判断估值与盈利的匹配；楼层三优先使用市盈率、市净率与盈利增速数据。
只允许使用输入中给出的数值，禁止推算或引用未提供的分位数。
行动卡给出"以估值分位为锚、逢低分批"类建议。`,
  },
  {
    key: 'compare',
    label: '横向对比 · 为什么是它',
    thesis: '在同类宽基里说清这只的相对位置',
    boundary: '本方向只负责回答「同类里为什么选它」。不得展开绝对跌幅、单一政策解读、资金面细节。',
    extra: `楼层一只做简要归因；楼层二、三重点讲相对优势（结构、估值、资金偏好）。
所有对比只能用输入中的事实，不得虚构另一只指数的数据。
行动卡给出"同类型里选一只长期拿着"类建议。`,
  },
];

const LOCKED_FIELDS = [
  { key: 'circle', label: '覆盖圈层' },
  { key: 'sector', label: '板块类型' },
  { key: 'ask', label: '主诉求' },
];

function lockedText(base) {
  const lines = LOCKED_FIELDS.map((f) => `${f.label}：${(base && base[f.key]) || '（未填）'}`);
  return `前置决策（已锁定，全篇不得改变或发挥）：\n${lines.join('\n')}`;
}

function buildDirectionInput(base, angle, facts, newsText, plan, forbidden) {
  const locked = lockedText(base);
  const planText = plan
    ? `分配给你的主标题：${plan.mainTitle || '（未分配，自行拟定）'}\n分配给你的论点：${plan.thesis || angle.thesis}`
    : `论点方向：${angle.thesis}`;
  const avoid = forbidden && forbidden.length
    ? `\n【角度互斥】以下主题已被其它方向占用，不得作为本篇主线，也不得写成近似标题：\n- ${forbidden.join('\n- ')}`
    : '';
  return Object.assign({}, base, {
    drivers: newsText ? newsText : facts,
    snapshot: facts,
    extra: `${locked}\n\n${angle.boundary}\n\n${planText}${avoid}\n\n${angle.extra}`,
  });
}

// 第一步：一次性规划 6 个方向的标题与论点，作为互斥契约
function buildDirectionPlanMessages(base, facts, count) {
  const angles = ANGLES.slice(0, count);
  const system = '你是博道基金留存内容的选题编辑。你只做选题规划，不写正文。必须让每个方向回答不同的问题。';
  const user = `${lockedText(base)}

标的：${base.target || ''}
产品：${base.product || ''}

【可用素材】
${facts || '（无）'}

【角度清单】
${angles.map((a, i) => `${i + 1}. ${a.key}｜${a.label}｜${a.boundary}`).join('\n')}

为每个角度给出一个主标题和一句论点。要求：
1. 主标题是问句，不超过 15 字，6 个标题彼此不能近似。
2. 论点必须落在该角度的边界内，不能跨角度。
3. 只能使用素材中的事实，不写数字。

输出 JSON：{"directions":[{"key":"pullback","mainTitle":"...","thesis":"..."}]}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

module.exports = { ANGLES, LOCKED_FIELDS, lockedText, buildDirectionInput, buildDirectionPlanMessages };
