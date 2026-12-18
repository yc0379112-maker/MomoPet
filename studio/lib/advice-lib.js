'use strict';

/* ============================================================
   陪伴体系 · 运营建议规则引擎
   依据《博道基金陪伴体系梳理》：
     · 八种市场环境（指数行情判定 → 客户心理 → 共情话术 → 产品落地）
     · 五类持仓状态（同一环境下客户是冷还是热）
     · 共情四步（接情绪 → 说清原因 → 给自查事实 → 给两个选择）
     · 产品转换 / 交叉（升阶、退阶、跨资产）
   文本模型按这套体系做市场定性、客户心理与话术，并输出逐步剖析的分析链；
   这里的规则只提供体系框架与兜底，模型不可用时运营人员也能直接看到今天该怎么做。
   ============================================================ */

const ENV_ORDER = [
  'down_trend', 'bottom_grind', 'rebound', 'range_chop',
  'range_up', 'trend_up', 'overheat', 'high_fall',
];

const ENV_LIBRARY = {
  down_trend: {
    name: '单边下行',
    tags: ['连续下跌', '无企稳信号', '情绪最冷'],
    stance: '防守',
    judge: '指数连续多日下跌、累计跌幅较大，看不到明确止跌信号；客户开始频繁问「要不要割肉」。',
    psychology: [
      '是不是买错了，我是不是不该买基金',
      '再跌本金都要没了，先跑吧',
      '现在卖太亏，不卖又怕继续跌',
    ],
    questions: ['还要跌多久', '我是不是该现在止损'],
    avoid: ['别说「别怕，会涨回来的」', '别上来就讲估值便宜', '别一开口就推加仓或转换'],
    empathy: [
      '我知道这种时候很难受，账户一波动，人就会怀疑自己当初的决定。先别急着做任何操作，我陪你一起把情况捋清楚。',
      '这波跌主要是资金面和情绪，指数里那些公司还在正常经营，盈利没有跟着跌。',
      '现在估值在历史偏低的位置，比过去大部分时间都便宜；这种级别的回撤，之后修复是常态，只是没人能说准哪天。',
      '两条路都行：继续拿着用定投摊低成本，或者把一部分换成红利这类波动小的。不用今天就决定。',
    ],
    states: {
      just_bought_up: '刚买就涨反而要收着讲：先帮他把浮盈和回撤空间看清楚，别急着让他加。',
      just_bought_down: '先承认买点不好，再把下跌归因到市场和情绪，别让他觉得是产品坏了。',
      deep_rebound: '还差一点回本的人最怕再坐一趟，先给回本路径，不承诺反弹时点。',
      profit_grow: '浮盈还在的人怕利润回吐，讲保住利润，不引导继续加弹性。',
      long_stuck: '情绪已经麻木，别讲大道理，先给一个他自己能核对的事实。',
    },
    landing: {
      base: '讲估值分位与成分股盈利没变，持有或用定投摊成本，不承诺反弹时点。',
      growth: '坦承波动大是特征不是缺陷，定投控仓，不引导止损、也不加弹性。',
    },
    transfers: [
      { action: '退阶转换', from: '科创综指 / 中证1000 / 成长智航', to: '沪深300 / 中证A500', why: '把浮盈换成更稳的载体，讲法是落袋不是看空。' },
      { action: '跨资产', from: '任何权益产品', to: '和盈', why: '客户明确要退出权益时才提，纯债零股票仓位，必须重新测评。' },
    ],
  },

  bottom_grind: {
    name: '缩量磨底',
    tags: ['跌不动也涨不动', '成交萎缩', '情绪麻木'],
    stance: '均衡',
    judge: '指数在窄区间反复拉锯、量能萎缩到近期低位，利好利空都不敏感；客户从「会不会涨」转向「要不要换一只」。',
    psychology: [
      '钱是不是白放了，三个月一点动静都没有',
      '隔壁那只涨得挺好，我这只怎么不动',
      '算了，不看了',
    ],
    questions: ['这行情还要磨多久', '拿着到底有没有意义'],
    avoid: ['别说「再等等就好了」', '别在客户已经冷淡时发长文', '别顺着他的话推荐「更猛的产品」'],
    empathy: [
      '最折磨人的是看不到头的横盘，你已经扛了这么久，这种疲惫我完全理解。',
      '成交缩到这么低，说明想卖的人基本卖完了。这是筹码在换手，不是市场不行了。',
      '现在是估值偏低区间，也是定投成本最低的窗口；这种磨底通常以月计，具体多久没人能说准。',
      '两个做法：趁便宜继续定投摊成本，或者把一部分挪到红利这类有股息的地方，让等待有现金流。',
    ],
    states: {
      just_bought_up: '小幅浮盈别放大成趋势，先讲清楚磨底阶段的正常波动。',
      just_bought_down: '刚买就遇到磨底，重点解释「没动静」不等于「没价值」。',
      deep_rebound: '反弹幅度有限时，别用回本当承诺，讲清还需要时间。',
      profit_grow: '有浮盈的可以谈结构优化，但不引导追更猛的品种。',
      long_stuck: '最容易在这个阶段赎回的人，给他一个继续持有的期限感，而不是空安慰。',
    },
    landing: {
      base: '把磨底讲成定投窗口，红利讲股息累积，让等待有回报。',
      growth: '控仓定投，明确不在磨底阶段追弹性。',
    },
    transfers: [
      { action: '定投 / 交叉', from: '沪深300', to: '中证A500 / 中证500', why: '震荡阶段做结构交叉，讲优化不讲风险升降。' },
      { action: '风格交叉', from: '红利智航', to: '沪深300', why: '两端波动接近，无需重新测评。' },
    ],
  },

  rebound: {
    name: '跌后反弹',
    tags: ['跌后修复', '情绪回暖', '仍不稳'],
    stance: '均衡偏进攻',
    judge: '前期累计下跌后当日明显反弹，但 20 日仍为负、量能未持续放大，属于修复而非反转。',
    psychology: [
      '是不是要反攻了，要不要补回来',
      '反弹能持续吗，现在加还来得及吗',
      '是不是又要坐回去',
    ],
    questions: ['这波反弹能走多远', '现在是不是上车机会'],
    avoid: ['别一涨就喊反转', '别让客户追高补仓', '别承诺回到前高'],
    empathy: [
      '终于看到一点起色，既想赶紧回本、又怕再坐一次过山车，这种心情很正常。',
      '今天是修复，不是反转。前面跌的是情绪和资金，现在回来的也是这部分，基本面没变。',
      '这类修复行情历史上常见，但持续性要看量能能不能跟上，现在还看不到连续放量。',
      '两个选择：有余力的分批定投摊成本，稳妥的就先看几天，等量能确认再动。',
    ],
    states: {
      just_bought_up: '刚买就赶上反弹，先讲清这只是修复，不是趋势确认。',
      just_bought_down: '刚买就跌又反弹，帮他算清成本线，别急着让他补。',
      deep_rebound: '深套后反弹最想一把回本，明确说清反弹不等于解套。',
      profit_grow: '有浮盈的可以谈升阶，但先讲弹性是双向的。',
      long_stuck: '长期被套的人看到反弹会想走，先讲清走与留的两种结果。',
    },
    landing: {
      base: '定投或交叉为主，不追单日涨幅，等量能确认。',
      growth: '有浮盈再谈升阶，先讲清波动会同步放大。',
    },
    transfers: [
      { action: '升阶转换', from: '沪深300 / 中证500', to: '中证1000 → 科创综指', why: '只在跌后反弹、趋势上行两种环境用，前提是已有浮盈且承受力匹配。' },
      { action: '定投 / 交叉', from: '沪深300', to: '中证500（大小盘交叉）', why: '修复期做结构分散，不押单一风格。' },
    ],
  },

  range_chop: {
    name: '震荡轮动',
    tags: ['指数震荡', '板块轮动快', '赚钱效应分散'],
    stance: '均衡',
    judge: '指数日内涨跌交替、20 日涨跌接近零，热点在板块间快速切换，单一主线难以持续。',
    psychology: [
      '怎么又换热点了，我这只怎么不涨',
      '是不是选错了方向',
      '要不要追一下今天最强的',
    ],
    questions: ['该不该追热点', '要不要换到强势板块'],
    avoid: ['别追当天最热的板块', '别用单日涨跌判断产品好坏', '别频繁建议换仓'],
    empathy: [
      '看着别人涨、自己的不动，最容易怀疑自己。先别急着否定自己的选择。',
      '震荡市里轮动快是常态，今天强的明天可能就歇，追热点的成本往往比拿住更高。',
      '你的产品跟踪的是宽基/风格指数，不押单一板块，短期不涨不代表它失效。',
      '两个选择：保持定投不动，或者把仓位在沪深300、A500、500 之间做结构交叉，别追单一热点。',
    ],
    states: {
      just_bought_up: '刚买就涨别当成选对了方向，讲清轮动里涨跌会反复。',
      just_bought_down: '刚买就跌多是节奏问题，别让他把轮动当成产品问题。',
      deep_rebound: '反弹到成本附近最容易走，讲清轮动中的解套节奏。',
      profit_grow: '浮盈时做结构交叉，不追当天最强板块。',
      long_stuck: '麻木期不要用热点刺激他，用定投和分散讲长期。',
    },
    landing: {
      base: '均衡配置 + 结构交叉，讲分散不讲押注。',
      growth: '定投为主，不在单一主题上继续加码。',
    },
    transfers: [
      { action: '定投 / 交叉', from: '沪深300', to: '中证A500（结构交叉）', why: '行业分布更均衡，降低单一板块拖累。' },
      { action: '大小盘交叉', from: '沪深300', to: '中证500', why: '震荡期用大小盘分散节奏。' },
    ],
  },

  range_up: {
    name: '震荡上行',
    tags: ['重心抬升', '进二退一', '情绪回暖'],
    stance: '均衡偏进攻',
    judge: '20 日涨幅为正但整体温和，日内仍有回撤，量能温和放大，属于进二退一的抬升。',
    psychology: [
      '是不是要起来了',
      '回撤是不是给机会',
      '现在上会不会追高',
    ],
    questions: ['还能拿多久', '回调要不要加'],
    avoid: ['别把正常回撤讲成见顶', '别让客户满仓追', '别只讲机会不讲仓位'],
    empathy: [
      '行情一好，就会后悔当时没多买；这种心情每个人都有，先别被它推着走。',
      '这波是重心在抬，但不是直线上涨，进二退一是这类行情的常态。',
      '回撤幅度还在正常范围，量能是温和放大而不是暴增，说明还没到情绪过热。',
      '两个选择：回调分批加，或者维持定投不动。别一次性把仓位打满。',
    ],
    states: {
      just_bought_up: '刚买就涨，先讲清回撤是常态，别让他满仓。',
      just_bought_down: '刚买遇到小回撤，讲清这是上行中的正常波动。',
      deep_rebound: '接近回本时给分批方案，不让他一次赌回本。',
      profit_grow: '浮盈扩大可以谈升阶，但要留出仓位余地。',
      long_stuck: '长期被套看到抬升容易冲动加仓，先讲仓位控制。',
    },
    landing: {
      base: '定投或交叉，回撤分批加，不追涨。',
      growth: '趋势内定投，有浮盈再谈升阶。',
    },
    transfers: [
      { action: '定投 / 交叉', from: '沪深300', to: '中证500 / 中证A500', why: '震荡上行做结构优化，不押单一风格。' },
      { action: '升阶转换', from: '底仓品', to: '成长智航 / 消费智航', why: '有浮盈且承受力匹配时，跨品类需重新测评。' },
    ],
  },

  trend_up: {
    name: '趋势上行',
    tags: ['连续上涨', '量能配合', '风险偏好抬升'],
    stance: '进攻',
    judge: '主要指数 20 日涨幅明显、当日继续走强，多个指数同步上涨，量能配合。',
    psychology: [
      '早该多买点',
      '现在还能不能上',
      '要不要先止盈',
    ],
    questions: ['还能涨多久', '要不要加仓'],
    avoid: ['别劝客户「见好就收」扫兴', '别只讲涨不提仓位', '别用涨幅证明产品能力'],
    empathy: [
      '涨起来的时候，既高兴又怕踏空，还想再加一点——这种心态出现很正常。',
      '这波是多个指数一起走强、量能配合，说明不只是情绪反弹。',
      '趋势里也会有急跌，20 日涨幅已经不小，继续加要留出仓位余地。',
      '两个选择：维持定投不追高，或者用已有浮盈做一次升阶。别把仓位一次打满。',
    ],
    states: {
      just_bought_up: '刚买就涨，提醒他别把第一笔的运气当成能力。',
      just_bought_down: '趋势里也有回撤，刚买就跌先讲清节奏。',
      deep_rebound: '深套回本的人最容易一把清仓，讲清分批。',
      profit_grow: '浮盈扩大是升阶的合适窗口，讲清弹性双向。',
      long_stuck: '长期被套终于回本，先帮他决定留多少。',
    },
    landing: {
      base: '持有为主，回撤再补，不追单日大涨。',
      growth: '浮盈可谈升阶，讲清波动同步放大、仓位可控。',
    },
    transfers: [
      { action: '升阶转换', from: '中证500 / 中证1000', to: '科创综指', why: '趋势上行是升阶允许的两种环境之一，前提是有浮盈。' },
      { action: '加仓', from: '当前持有产品', to: '同一只', why: '利好点显著、连续上涨时加当前持仓，不引导跨产品。' },
    ],
  },

  overheat: {
    name: '过热冲高',
    tags: ['短期涨幅过大', '情绪亢奋', '波动放大'],
    stance: '防守',
    judge: '20 日涨幅显著偏高、当日再度冲高，热点高度集中、换手明显放大，情绪指标偏热。',
    psychology: [
      '再不买就来不及了',
      '这次不一样',
      '要不要一把梭',
    ],
    questions: ['还能追吗', '什么时候该走'],
    avoid: ['别火上浇油喊冲', '别用「这次不一样」解释', '别忽视仓位和止盈提示'],
    empathy: [
      '节奏一快，最怕的是错过，其次才是风险，这种紧迫感很真实。',
      '短期涨得快，是因为资金集中涌进来，情绪推着走，不代表基本面同步变好了。',
      '20 日涨幅已经明显偏高，历史上这种斜率之后，波动放大的概率更高。',
      '两个选择：已有浮盈的分批落袋一部分，没上车的等回撤再说。别在这个位置一把加满。',
    ],
    states: {
      just_bought_up: '刚买就大涨，先帮他把止盈线想清楚，别让他加码。',
      just_bought_down: '高位买入遇到回撤，先安抚，不劝补仓摊成本。',
      deep_rebound: '深套终于回本，这是最该分批落袋的时点。',
      profit_grow: '浮盈扩大到期，分批止盈比继续加弹性更稳。',
      long_stuck: '长期被套回本在望，先讲清落袋与继续持有的两种结果。',
    },
    landing: {
      base: '持有不追高，分批止盈，把赚到的留住。',
      growth: '退阶为主，把浮盈换成更稳的载体，不唱空原产品。',
    },
    transfers: [
      { action: '退阶转换', from: '科创综指 / 中证1000 / 成长智航', to: '沪深300 / 中证A500', why: '落点是「把赚到的留住」，不是看空原产品。' },
      { action: '成长内部降波动', from: '成长智航', to: '盛彦', why: 'A+H 双市场分散、混合型仓位灵活，换的是市场不是弹性。' },
    ],
  },

  high_fall: {
    name: '高位回落',
    tags: ['冲高后转弱', '获利了结', '情绪转谨慎'],
    stance: '防守偏均衡',
    judge: '前期涨幅较大后当日明显回落，量能放大、热点开始分化，属于高位转弱而非普通回撤。',
    psychology: [
      '是不是见顶了',
      '早知道该卖',
      '要不要先跑',
    ],
    questions: ['是不是行情结束了', '现在卖还来得及吗'],
    avoid: ['别断言「只是回调」', '别劝客户死扛', '别把回落全说成洗盘'],
    empathy: [
      '心里刚有点盼头又落空，最容易冒出「早知道就卖了」的懊恼，这很正常。',
      '这波回落主要是获利盘了结，量能放大说明分歧在加大，不是单边下跌的开始。',
      '前期涨幅大的品种回撤本来就更明显，这是它的特征，不代表产品出了问题。',
      '两个选择：把一部分浮盈换成波动更小的品种，或者保持不动、把仓位降到自己能承受。',
    ],
    states: {
      just_bought_up: '刚买就涨又回落，先讲清回撤是前期涨幅的回吐。',
      just_bought_down: '高位刚买就跌，最需要安抚，别讲长期大道理。',
      deep_rebound: '反弹后回落，最容易二次受伤，给分批方案。',
      profit_grow: '浮盈回吐，重点讲把利润留住，而不是等它涨回来。',
      long_stuck: '长期被套的人会再次失望，先给可核对的事实，别承诺。',
    },
    landing: {
      base: '不恐慌、分批降波动，讲清是获利回吐。',
      growth: '退阶到宽基或红利，讲「把赚到的留住」，不唱空。',
    },
    transfers: [
      { action: '退阶转换', from: '成长品', to: '沪深300 / 中证A500 / 红利智航', why: '高位转弱时降低波动，落袋不是看空。' },
      { action: '成长内部降波动', from: '成长智航 / 消费智航', to: '盛彦', why: '同一成长仓内换更稳的载体。' },
    ],
  },
};

/* ---------------- 行为金融视角 ----------------
   同一环境下，客户不是「不讲道理」，而是被几个稳定的心理偏差带走了。
   话术要顺着偏差设计：先承认它，再给能对冲它的事实和选择，而不是硬讲道理。
   参考：Kahneman & Tversky 前景理论（损失厌恶）、Thaler 心理账户与处置效应、
   Barberis & Thaler 行为金融综述、Shefrin & Statman 处置效应，以及 Vanguard /
   Morningstar 面向个人投资者的行为辅导实践（先共情再给事实与选项）。 */
const ENV_BIASES = {
  down_trend: [
    { name: '损失厌恶', note: '亏一万的痛，要赚两万才补得回来，所以会本能想「先卖掉止疼」', handle: '卖出与持有两个选项都摆出来，不逼他当场决定' },
    { name: '近因偏差', note: '把最近几天的下跌当成长期趋势，觉得会一直跌下去', handle: '用 20 日和长期估值分位把时间拉长，只给事实不做预测' },
    { name: '后悔厌恶', note: '怕今天不卖明天更后悔，宁可用「止损」换一个心理确定', handle: '承认后悔真实，也让他看到「卖了之后反弹」同样会后悔' },
  ],
  bottom_grind: [
    { name: '处置效应', note: '横盘里最容易卖掉不动的、去追涨过的那只', handle: '讲清换仓是两次决策、成本更高，先别急着一换一' },
    { name: '心理账户', note: '把「三个月没动」单独算一笔账，觉得这笔钱白放了', handle: '把这段横盘放回完整持有周期里看，讲清它在周期中的位置' },
    { name: '代表性偏差', note: '用「最近没涨」推断「这只产品不行」', handle: '把短期表现和跟踪指数、产品定位分开讲' },
  ],
  rebound: [
    { name: '近因偏差', note: '一天反弹就当成反转，想立刻把亏损补回来', handle: '明确这是修复不是反转，等量能确认' },
    { name: '锚定效应', note: '死死盯着买入成本，只关心「什么时候回本」', handle: '把注意力从成本价挪到产品本身还值不值得拿' },
    { name: '过度自信', note: '觉得看准了底部，想一把梭补仓', handle: '给分批方案，把「一次性」改成「分几次」' },
  ],
  range_chop: [
    { name: '羊群效应', note: '看哪个板块当天最强就想追进去', handle: '讲清轮动快、追热点的成本，建议结构分散' },
    { name: '近因偏差', note: '用单日涨跌判断产品好坏', handle: '拉长到 20 日和跟踪指数去比较' },
    { name: '行动偏差', note: '总觉得「必须做点什么」，频繁换仓', handle: '把「不动」也当成一个明确选项摆出来' },
  ],
  range_up: [
    { name: '后悔厌恶', note: '后悔当时没多买，容易在回撤时一次性打满', handle: '承认后悔，用分批加仓替代一次性' },
    { name: '过度自信', note: '连涨几天就觉得自己看懂了节奏', handle: '提醒回撤是常态，留出仓位余地' },
    { name: '处置效应', note: '赚一点就想落袋，拿不住趋势', handle: '区分「止盈纪律」和「手痒卖出」' },
  ],
  trend_up: [
    { name: '错失恐惧（FOMO）', note: '怕踏空，越涨越想加，越加越重', handle: '给仓位上限和分批节奏，不劝空仓也不劝满仓' },
    { name: '代表性偏差', note: '把近期连续上涨外推成「会一直涨」', handle: '用历史波动区间说明趋势里也有急跌' },
    { name: '心理账户', note: '把浮盈当成「白赚的钱」，敢拿它去冒险', handle: '浮盈也是本金，按同一套风险标准管理' },
  ],
  overheat: [
    { name: '错失恐惧（FOMO）', note: '「再不买就来不及了」，风险被排到第二位', handle: '先讲仓位与止盈，再谈机会' },
    { name: '过度自信', note: '「这次不一样」，觉得能精准逃顶', handle: '用 20 日涨幅和历史回撤概率对冲这种自信' },
    { name: '羊群效应', note: '看到身边人都在赚，跟着冲进去', handle: '把决策拉回到自己的目标和承受力上' },
  ],
  high_fall: [
    { name: '后悔厌恶', note: '「早知道就卖了」，懊恼会推着他立刻清仓', handle: '承认懊恼，把「全卖」拆成分批处理' },
    { name: '锚定效应', note: '锚在前高，觉得跌下来就是「便宜」', handle: '讲清回落原因是获利了结，不是打折' },
    { name: '损失厌恶', note: '浮盈回吐比没赚过更难受，容易情绪化操作', handle: '先讲把利润留住的动作，不讲「再等等」' },
  ],
};

const STATE_META = [
  { key: 'just_bought_up', name: '刚买就涨', feel: '我是不是买对了，还能不能再加点', fear: '怕加在高点', action: '定投 / 交叉，不追高' },
  { key: 'just_bought_down', name: '刚买就跌', feel: '我是不是买错了', fear: '怕一买就套', action: '安抚 + 定投，不劝止损' },
  { key: 'deep_rebound', name: '深套后反弹', feel: '终于回本了，要不要赶紧走', fear: '怕再坐一趟', action: '分批处理，不赌一把回本' },
  { key: 'profit_grow', name: '浮盈扩大', feel: '要不要先落袋', fear: '怕利润回吐', action: '分批止盈或升阶，留余地' },
  { key: 'long_stuck', name: '长期被套 · 情绪麻木', feel: '算了，不想看了', fear: '怕这钱白放', action: '给事实，不给承诺' },
];

const BASE_PRODUCTS = ['沪深300', '中证A500', '中证500', '红利智航', '和盈'];

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function pickIndex(indices, name) {
  return (indices || []).find((m) => m && !m.error && String(m.name || '').indexOf(name) >= 0) || null;
}

function mean(arr) {
  const list = arr.filter((n) => n != null);
  if (!list.length) return null;
  return list.reduce((a, b) => a + b, 0) / list.length;
}

function round1(n) { return Math.round(n * 10) / 10; }

function signed(n) { return (n >= 0 ? '+' : '') + round1(n) + '%'; }

/* 用指数行情判定当前处于八种环境中的哪一种 */
function classifyMarket(indices) {
  const list = (indices || []).filter((m) => m && !m.error);
  const main = pickIndex(list, '沪深300') || list[0] || null;
  const pct = main ? num(main.pct) : null;
  const d20 = main ? num(main.d20) : null;
  const avg20 = mean(list.map((m) => num(m.d20)));
  const upCount = list.filter((m) => (num(m.pct) || 0) > 0).length;

  let key = 'range_chop';
  let confidence = '中';
  if (d20 == null && pct == null) {
    key = 'range_chop';
    confidence = '低';
  } else {
    const d = d20 == null ? 0 : d20;
    const p = pct == null ? 0 : pct;
    if (d >= 8 && p >= 1.5) key = 'overheat';
    else if (d >= 5 && p <= -1.2) key = 'high_fall';
    else if (d >= 4.5) key = 'trend_up';
    else if (d <= -1 && p >= 1.2) key = 'rebound';
    else if (d <= -6) key = 'down_trend';
    else if (d <= -1.5) key = 'bottom_grind';
    else if (Math.abs(d) < 1.5 && Math.abs(p) <= 1.2) key = 'range_chop';
    else key = 'range_up';

    if (d >= 10 || d <= -10) confidence = '高';
    else if (Math.abs(p) <= 0.3 && Math.abs(d) < 2) confidence = '低';
    else if ((key === 'rebound' || key === 'high_fall') && Math.abs(p) < 1.5) confidence = '低';
    else confidence = '中';
  }

  const lib = ENV_LIBRARY[key];
  const signals = list.slice(0, 6).map((m) => ({
    name: m.name,
    pct: num(m.pct),
    d20: num(m.d20),
    ytd: num(m.ytd),
    tone: (num(m.pct) || 0) >= 0 ? 'up' : 'down',
  }));

  const basis = [];
  if (main) {
    const parts = [];
    if (pct != null) parts.push('当日 ' + signed(pct));
    if (d20 != null) parts.push('20 日 ' + signed(d20));
    if (main.ytd != null) parts.push('年初至今 ' + signed(num(main.ytd)));
    basis.push(main.name + '：' + (parts.join('，') || '暂无数据'));
  }
  if (avg20 != null) basis.push('主要宽基 20 日平均 ' + signed(avg20));
  if (list.length) basis.push(list.length + ' 个指数中 ' + upCount + ' 个上涨');
  if (!basis.length) basis.push('暂无指数行情数据，按震荡轮动处理');

  return {
    key: key,
    name: lib.name,
    tags: lib.tags,
    stance: lib.stance,
    confidence: confidence,
    judge: lib.judge,
    psychology: lib.psychology,
    questions: lib.questions,
    avoid: lib.avoid,
    basis: basis,
    signals: signals,
  };
}

/* 热点分层取样：不管重点产品选了几只，都要能回答「今天为什么涨/跌」。
   顺序：大盘综述 → 宏观驱动 → 海外传导 → 行业个股，最多 9 条。 */
function buildHotspots(hot) {
  const list = (hot || []).filter((h) => h && h.title);
  const picked = [];
  const used = new Set();
  const add = (item) => {
    if (!item || used.has(item) || picked.length >= 10) return;
    used.add(item);
    picked.push(item);
  };
  list.filter((h) => h.industry === '市场综述').slice(0, 2).forEach(add);
  list.filter((h) => h.dimension === '宏观' && h.industry !== '市场综述' && h.industry !== '基金观点').slice(0, 2).forEach(add);
  list.filter((h) => h.dimension === '海外').slice(0, 2).forEach(add);
  list.filter((h) => h.industry === '基金观点').slice(0, 2).forEach(add);
  list.slice(0, 24).forEach(add);
  list.forEach(add);
  return picked.map((h, i) => ({
    title: h.title || '',
    dimension: h.dimension || '中观',
    industry: h.industry || '',
    sectors: Array.isArray(h.sectors) ? h.sectors.slice(0, 3) : [],
    score: h.score,
    role: i === 0 ? '主线' : (i <= 2 ? '轮动' : '观察'),
    products: (h.products || []).map((p) => p.name + '(' + p.code + ')'),
  }));
}

function pctText(v) {
  const n = num(v);
  return n == null ? '—' : signed(n);
}

/* 体系分析链：把「行情 → 热点 → 环境 → 心理 → 禁忌 → 共情 → 持仓 → 产品 → 模块」
   串成一条可读的因果链，规则兜底时也能看到完整推导。 */
function buildChain(env, hotspots, empathy, states, landing, transfers, biases) {
  const sig = env.signals || [];
  const main = sig[0] || null;
  const up = sig.filter((s) => (num(s.pct) || 0) > 0).length;
  const chain = [];
  chain.push({
    key: 'facts',
    phase: 'fact',
    title: '看行情 · 今天市场在发生什么',
    conclusion: main
      ? main.name + ' 当日 ' + pctText(main.pct) + '，20 日 ' + pctText(main.d20) + '；' + sig.length + ' 个指数中 ' + up + ' 个上涨'
      : '本轮没有取到指数行情，按震荡轮动处理',
    detail: (env.basis || []).join('；'),
    tags: ['事实依据'],
  });
  if (hotspots.length) {
    const top = hotspots[0];
    const groups = [
      { label: '大盘综述', list: hotspots.filter((h) => h.industry === '市场综述') },
      { label: '宏观驱动', list: hotspots.filter((h) => h.dimension === '宏观' && h.industry !== '市场综述' && h.industry !== '基金观点') },
      { label: '海外传导', list: hotspots.filter((h) => h.dimension === '海外') },
      { label: '基金观点', list: hotspots.filter((h) => h.industry === '基金观点') },
      { label: '行业个股', list: hotspots.filter((h) => h.dimension === '中观' || h.dimension === '微观') },
    ];
    const detail = groups.filter((g) => g.list.length)
      .map((g) => g.label + '：' + g.list.slice(0, 2).map((h) => h.title).join(' / ')).join('；')
      + '。合起来看，今天的涨跌主要是「' + top.title + '」这类因素在起作用，先把这条因果讲清楚，再落到客户手上的产品。';
    chain.push({
      key: 'hotspots',
      phase: 'fact',
      title: '看热点 · 今天为什么涨/跌、钱往哪走',
      conclusion: '今日主线在「' + top.title + '」，共 ' + hotspots.length + ' 条线索',
      detail: detail,
      tags: ['归因证据'],
    });
  }
  chain.push({
    key: 'env',
    phase: 'judge',
    title: '定环境 · 属于八种环境里的哪一种',
    conclusion: env.name + '｜' + env.stance + '｜置信度 ' + env.confidence,
    detail: '判定依据：' + env.judge + '。数值印证：' + (env.basis || []).join('；'),
    tags: env.tags || [],
  });
  const biasText = (Array.isArray(biases) ? biases : [])
    .map((b) => b.name + '：' + b.note + '（应对：' + b.handle + '）').join('；');
  chain.push({
    key: 'mind',
    phase: 'emotion',
    title: '看心理 · 客户此刻在想什么',
    conclusion: env.psychology[0] || '',
    detail: (env.psychology || []).join('；')
      + ((env.questions || []).length ? '；大概率会问：' + env.questions.join('、') : '')
      + (biasText ? '。行为金融视角 —— ' + biasText : ''),
    tags: ['客户心理'],
  });
  chain.push({
    key: 'avoid',
    phase: 'talk',
    title: '划红线 · 今天不能说的话',
    conclusion: '先避开这 ' + ((env.avoid || []).length) + ' 句',
    detail: (env.avoid || []).join('；'),
    tags: ['沟通红线'],
  });
  chain.push({
    key: 'empathy',
    phase: 'talk',
    title: '共情四步 · 按顺序把话说到位上',
    conclusion: '接住情绪 → 说清原因 → 给自查事实 → 给两个选择',
    detail: empathy.map((s) => '第 ' + s.n + ' 步 ' + s.title + '：' + s.text).join('；'),
    tags: ['话术顺序'],
  });
  chain.push({
    key: 'states',
    phase: 'hold',
    title: '分持仓 · 同一行情按成本位置分开说',
    conclusion: '五类持仓状态各有一句话，不搞一套话术打天下',
    detail: states.map((s) => s.name + '（' + s.action + '）：' + s.say).join('；'),
    tags: ['分层沟通'],
  });
  chain.push({
    key: 'landing',
    phase: 'act',
    title: '落产品 · 讲什么、给什么动作',
    conclusion: landing.length
      ? landing.map((p) => p.kind + ' ' + p.name).join('、')
      : '本轮没有可推荐产品',
    detail: landing.map((p) => p.name + '（' + p.kind + '）：' + p.say + '，动作 ' + p.action).join('；')
      + ((transfers || []).length
        ? '；需要转换时：' + transfers.map((t) => t.action + ' ' + t.from + ' → ' + t.to + '（' + t.why + '）').join('；')
        : ''),
    tags: ['产品落地'],
  });
  return chain;
}

/* 第九步：把六个模块的执行抓手接进链里 */
function moduleStep(modules) {
  const list = (Array.isArray(modules) ? modules : []).filter((m) => m && m.name);
  if (!list.length) return null;
  const detail = list.map((m) => {
    const first = Array.isArray(m.items) && m.items[0] ? m.items[0] : null;
    const idea = first ? (first.idea || first.hotspot || '按清单推进') : '本轮不强行安排';
    return m.name + '：' + idea;
  }).join('；');
  return {
    key: 'modules',
    phase: 'act',
    title: '到模块 · 六条执行抓手怎么排',
    conclusion: '六个模块的动作已按当前环境排好顺序',
    detail: detail,
    tags: ['执行清单'],
  };
}

/* 组装规则建议：市场环境 + 客户心理 + 共情四步 + 五类持仓状态 + 产品转换 */
function buildAdviceBase(opt) {
  const o = opt || {};
  const env = classifyMarket(o.indices);
  const lib = ENV_LIBRARY[env.key];
  const hotspots = buildHotspots(o.hot);
  const focus = Array.isArray(o.focusCodes) && o.focusCodes.length ? new Set(o.focusCodes) : null;
  const pool = Array.isArray(o.products) ? o.products : [];
  const landingAll = pool.filter((p) => !focus || focus.has(p.code)).map((p) => {
    const kind = BASE_PRODUCTS.some((n) => String(p.name).indexOf(n) >= 0) ? '底仓' : '成长';
    return {
      name: p.name,
      kind: kind,
      say: kind === '底仓' ? lib.landing.base : lib.landing.growth,
      action: kind === '底仓' ? '持有 / 定投' : '定投控仓',
    };
  });
  const landing = landingAll.filter((p) => p.kind === '底仓').slice(0, 3)
    .concat(landingAll.filter((p) => p.kind === '成长').slice(0, 3));

  const states = STATE_META.map((s) => ({
    key: s.key,
    name: s.name,
    feel: s.feel,
    fear: s.fear,
    say: lib.states[s.key] || '',
    action: s.action,
  }));

  const empathy = [
    { n: 1, title: '接住情绪', text: lib.empathy[0] },
    { n: 2, title: '说清发生了什么', text: lib.empathy[1] },
    { n: 3, title: '给一个能自查的事实', text: lib.empathy[2] },
    { n: 4, title: '给两个选择', text: lib.empathy[3] },
  ];
  const transfers = lib.transfers || [];
  const biases = ENV_BIASES[env.key] || [];
  const chain = buildChain(env, hotspots, empathy, states, landing, transfers, biases);

  const top = hotspots[0];
  const summary = env.name + '，' + env.stance + '为主。'
    + (top ? '今日主线在「' + top.title + '」。' : '暂无明显主线。')
    + '先接情绪，再讲依据，最后给两个选择，不替客户做决定。';

  return {
    status: 'ok',
    updatedAt: new Date().toISOString(),
    model: '规则引擎',
    summary: summary,
    note: '',
    modules: [],
    chain: chain,
    market: {
      key: env.key,
      name: env.name,
      tags: env.tags,
      stance: env.stance,
      confidence: env.confidence,
      judge: env.judge,
      psychology: env.psychology,
      questions: env.questions,
      avoid: env.avoid,
      basis: env.basis,
      signals: env.signals,
      biases: biases,
      hotspots: hotspots,
      landing: landing,
    },
    empathy: empathy,
    states: states,
    transfers: transfers,
  };
}

function envBrief(key) {
  const lib = ENV_LIBRARY[key] || ENV_LIBRARY.range_chop;
  return {
    name: lib.name,
    stance: lib.stance,
    tags: lib.tags,
    judge: lib.judge,
    psychology: lib.psychology,
    avoid: lib.avoid,
  };
}

/** 八种市场环境的精简目录，供文本模型选型 */
function envCatalog() {
  return ENV_ORDER.map((key) => {
    const lib = ENV_LIBRARY[key];
    return { key: key, name: lib.name, tags: lib.tags, stance: lib.stance, judge: lib.judge };
  });
}

/** 文本模型改了环境判定后，把定调、话术、落地与转换换成新环境的一套 */
function applyEnvShift(market, landing, key) {
  const lib = ENV_LIBRARY[key] || ENV_LIBRARY.range_chop;
  const next = Object.assign({}, market, {
    key: key,
    name: lib.name,
    tags: lib.tags.slice(),
    stance: lib.stance,
    psychology: lib.psychology.slice(),
    questions: lib.questions.slice(),
    avoid: lib.avoid.slice(),
  });
  const land = (Array.isArray(landing) ? landing : []).map((p) => Object.assign({}, p, {
    say: p.kind === '底仓' ? lib.landing.base : lib.landing.growth,
  }));
  return { market: next, landing: land, transfers: (lib.transfers || []).slice() };
}

module.exports = {
  ENV_ORDER,
  ENV_LIBRARY,
  ENV_BIASES,
  STATE_META,
  classifyMarket,
  buildAdviceBase,
  buildChain,
  moduleStep,
  buildHotspots,
  envBrief,
  envCatalog,
  applyEnvShift,
};
