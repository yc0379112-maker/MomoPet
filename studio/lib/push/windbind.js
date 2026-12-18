// 推产品 · 字段级 Wind 绑定
//
// 三件事：
//   1. 把 Wind skill 的工具白名单 / 参数契约喂给模型，让它给出「函数据路径」（server + tool + params）
//   2. 真的去调一次 Wind，把返回值和当前文案比对，判定抓取是否成功
//   3. 校验模型给的路径，白名单外的名字一律拒绝，绝不带着错路径落盘
const fs = require('fs');
const path = require('path');
const { ask, askChain, stepsOf } = require('./wind');
const windMod = require('./wind');
const windmcp = require('../windmcp');

// skill 目录实时解析（跟随界面配置，改了不用重启）
// 换机器 / 未装插件时返回空字符串，由内置白名单与内置知识库兜底，不再回落到开发机绝对路径
function skillPath() {
  try { return windMod.skillDir(); } catch (e) { return ''; }
}

// 服务端工具目录取不到（没网 / 没配 Key）时的兜底清单。
// 注意：Wind 服务端升级会改名，这份清单只保证流程不崩，真正可用性靠实时目录。
const FALLBACK = {
  stock_data: ['search_stocks', 'get_stock_price_indicators', 'get_stock_kline', 'get_stock_quote',
    'get_stock_basicinfo', 'get_stock_fundamentals', 'get_stock_equity_holders',
    'get_stock_events', 'get_stock_technicals', 'get_risk_metrics'],
  fund_data: ['search_funds', 'get_fund_price_indicators', 'get_fund_kline', 'get_fund_quote',
    'get_fund_info', 'get_fund_financials', 'get_fund_holdings', 'get_fund_performance',
    'get_fund_holders', 'get_fund_company_info'],
  index_data: ['get_index_price_indicators', 'get_index_kline', 'get_index_quote',
    'get_index_basicinfo', 'get_index_fundamentals', 'get_index_technicals'],
  bond_data: ['get_bond_basicinfo', 'get_bond_issuer_info', 'get_bond_market_data', 'get_bond_financial_data'],
  financial_docs: ['get_company_announcements', 'get_financial_news'],
  economic_data: ['natural_language_get_edb_data'],
  analytics_data: ['get_financial_data']
};

const PARAM_SHAPE = [
  '行情快照（指数）：{"windcode":"000300.SH","indexes":"中文简称,最新成交价,涨跌幅"}',
  '单只标的：{"windCode":"600519.SH"}；多只标的：{"windCodes":["510300.SH","000001.OF"]}',
  'K 线/区间类：{"windcode":"000300.SH","begin_date":"2026-01-01","end_date":"2026-11-20","period":"10"}',
  '筛选类（选股/选基）：{"question":"筛选沪深市值超500亿的股票"} 或 {"query":"近一年收益前20的偏股混合基金"}',
  '证券识别：{"keyword":"茅台","maxCount":5}',
  '新闻公告类：{"query":"关键词","top_k":5}',
  '宏观指标类：{"question":"中国GDP","observation":10} 或 {"question":"中国GDP","startDate":"2023-01-01","endDate":"2025-12-31"}',
  '参数名以实时目录里每个工具的参数说明为准：单只标的 windCode、多只 windCodes、自然语言 question / query、检索 keyword；不要凭记忆改参数名。'
].join('\n');

// 内置知识库：本项目自带的 Wind MCP 取数规则（路由顺序 / 参数 / 指标 / 错误码）
// 不再依赖插件目录是否存在，也不做截断
const KB_FILE = path.join(__dirname, 'wind-kb.md');

let KB = '';

// 实时目录：由 lib/windmcp 按 TTL 从服务端检索并缓存（服务端改名后自动跟随，无需改代码）
function catalogManifest() {
  const cat = windmcp.loadCatalog();
  const out = {};
  Object.keys(cat.tools || {}).forEach((server) => {
    out[server] = (cat.tools[server] || []).map((t) => t.tool);
  });
  return out;
}

function manifest() {
  const live = catalogManifest();
  if (Object.keys(live).length) return live;
  return FALLBACK;
}

// 把目录里的真实工具（含参数提示）拼成提示词，模型只能从这里选
function paramHint(schema) {
  if (!schema || typeof schema !== 'object') return '';
  const props = schema.properties && typeof schema.properties === 'object' ? Object.keys(schema.properties) : [];
  if (!props.length) {
    const req = Array.isArray(schema.required) ? schema.required : [];
    return req.length ? '必填 ' + req.join(',') : '';
  }
  const req = (Array.isArray(schema.required) ? schema.required : []).filter((k) => props.indexOf(k) >= 0);
  const opt = props.filter((k) => req.indexOf(k) < 0);
  const parts = [];
  if (req.length) parts.push('必填 ' + req.join(','));
  if (opt.length) parts.push('可选 ' + opt.slice(0, 8).join(',') + (opt.length > 8 ? '…' : ''));
  return parts.join('；');
}

function catalogPrompt() {
  const cat = windmcp.loadCatalog();
  const servers = Object.keys(cat.tools || {});
  return servers.map((server) => {
    const lines = (cat.tools[server] || []).map((t) => {
      const hint = paramHint(t.params);
      const desc = String(t.description || '').replace(/\s+/g, ' ').slice(0, 100);
      return '  - ' + t.tool + (hint ? '（' + hint + '）' : '') + '：' + desc;
    });
    return server + '：\n' + lines.join('\n');
  }).join('\n');
}

// 刷新实时目录：extra 是本次要取的字段，服务端会按语义补检出这块域的工具
async function ensureCatalog(ctx) {
  const c = ctx || {};
  const extra = [c.desc, c.pathLabel].filter(Boolean).join(' ').slice(0, 120);
  try {
    return await windmcp.discoverCatalog({ extra, force: !!c.force });
  } catch (e) {
    return windmcp.loadCatalog();
  }
}

// 工具名 → 真实 server：模型偶尔写旧 server 名，只要工具在目录里就纠正过来
function resolveStep(server, tool) {
  const m = manifest();
  if (!tool) return null;
  if (m[server] && m[server].indexOf(tool) >= 0) return { server, tool };
  const hit = Object.keys(m).find((k) => m[k].indexOf(tool) >= 0);
  return hit ? { server: hit, tool } : null;
}

function kb() {
  if (KB) return KB;
  try {
    KB = fs.readFileSync(KB_FILE, 'utf8').trim();
  } catch (e) {
    KB = '';
  }
  if (KB) return KB;
  const dir = skillPath();
  if (!dir) return KB;
  try {
    const p = path.join(dir, 'references', 'tool-contracts.md');
    KB = fs.readFileSync(p, 'utf8').trim();
  } catch (e) {
    KB = '';
  }
  return KB;
}

function contracts() {
  return kb();
}

function toolsOf(server) {
  const m = manifest();
  return m[server] || [];
}

function buildFindMessages(ctx) {
  const c = ctx || {};
  if (String(c.mode || '').toLowerCase() === 'table') return buildTableFindMessages(c);
  const m = manifest();
  const allowed = Object.keys(m).map((k) => k + ' → ' + m[k].join(', ')).join('\n');
  const live = catalogPrompt();
  const sys = [
    '你是 Wind 金融数据接口选路器。任务：把用户描述的一个数据字段，映射成 1-5 步的 Wind MCP 取数链（steps）。',
    '',
    '【实时工具目录】下面是刚从 Wind 服务端检索到的真实工具（server_type：tool_name（参数）：说明）。tool 必须逐字取自这里：',
    live || allowed,
    '',
    '【取数规则知识库】下面是 Wind MCP 的取数规则（路由顺序 / 指标 / 错误码 / 口径），选路与参数以它为准；但知识库与示例里出现的旧工具名（search_stocks、get_stock_price_indicators、get_stock_basicinfo、search_funds、natural_language_get_edb_data、get_index_basicinfo 等）已随服务端升级改名或下线，一律禁止输出，必须替换成【实时工具目录】中语义相同的工具：',
    kb(),
    '',
    '【参数形态速查】',
    PARAM_SHAPE,
    '',
    '【选路铁律】',
    '1. 先按知识库第 2 节路由决策表确定「要取什么数据」，再到【实时工具目录】里选语义最接近的工具；目录里没有的工具一律视为不存在，禁止自造、拼凑或照抄旧名。',
    '2. 只用目录里真实存在的工具：公告→目录里的公告工具；新闻→目录里的新闻工具；选股/选基→目录里的 screener；行情/K 线→行情与 K 线工具；财务/股东/事件/技术/资金/估值/档案→目录里对应的个股研究工具；宏观→目录里的 EDB 工具；都覆盖不到才考虑目录里的通用兜底工具。',
    '3. 通用兜底（若目录里有）必须把用户原句去掉所有空格后原样传入，不得改写、概括、翻译或补条件；只有首次失败或返空后才可在 reason 里说明需要改写。',
    '4. 宏观 EDB 提数必须显式给时间范围：要么 startDate + endDate（yyyy-MM-dd），要么 observation（如 10 / 20），二选一不可同时给，也不能都不给；只把时间范围写进 question 无效。',
    '5. indexes 只填用户明确要的指标，且逐字来自目录里该工具的参数说明（或知识库第 5 节）。市值口径是最容易错的地方：用户只说「总市值 / 市值」时，指数行情接口的 indexes 必须显式写 总市值1（这就是 Wind 客户端里显示的「总市值」，与用户核对得上）；绝对禁止裸写「总市值」——会被归一到含限售股的 总市值2，结果会对不上（A+H 公司能差 20%~100%）。只有用户明确说「含限售股」才传 总市值2，明确说「流通市值 / 自由流通市值」才传 流通市值。筛选类工具的自然语言问句里也不要自己加「含限售股」字样——用户说的是「总市值」就照写「按总市值降序排列」。',
    '6. K 线 period 用字符串数字："10" 日 / "11" 周 / "12" 月；日期格式以该工具的参数说明为准（指数 K 线是 yyyy-MM-dd）。',
    '7. 一次只查一个标的：单只标的用 windCode（或 windcode），多只用 windCodes 数组；名称与裸代码可直接传，没有确定映射不要瞎补后缀。需要先确认证券代码时，用目录里的证券检索工具（keyword 出候选）。',
    '8. 需要「先查 A、再拿 A 的返回值去查 B」时必须输出多步：把每步分别写进 steps 数组，后一步 params 里用 {{step1}} 引用第一步 pick 到的值（第 2 步用 {{step2}}，以此类推）；绝对禁止把两步塞进一条 params，也禁止用兜底工具硬凑。',
    '9. steps 最多 5 步。超过 5 步就先给「分段方案」：只输出能独立完成的第一段，并在 reason 里说明后一段依赖哪个字段。',
    '10. 所有「截至某日 / 最新日期 / 最新季度 / 每年某日」的时间参数，一律写成占位符：{{caliber.endDate}}（最近日，yyyyMMdd）、{{caliber.endDate.dash}}（yyyy-mm-dd）、{{caliber.reportDate}}（最新已披露报告期 yyyyMMdd）、{{caliber.year}}、{{caliber.anchor}}。不要写死具体日期，这样以后刷新会自动跟着口径走。',
    '',
    '【候选与取值】',
    '- 给 1-3 个候选，按可信度从高到低；能走专项工具时不要给 analytics_data 候选。',
    '- 每一步都要带 pick：{"col":"列名关键字","row":0,"num":true}。col 写返回列名的关键字（如 "总市值"、"最新成交价"），它是正则、要能唯一命中一列；row 从 0 起，取序列最后一行（最新一根）用 row:-1；num=false 表示取文字。',
    '- 当用户要的是「一个数字」而接口返回的是一张明细表（一类一行 / 一支一行）时，必须用汇总取值，绝不能随便挑一格：',
    '  · 数「多少个 / 多少家 / 覆盖多少个」且要按某一列去重 → pick 加 "reduce":"countDistinct"（如「中证500覆盖了中信一级多少个行业」→ {"col":"所属中信一级行业名称","reduce":"countDistinct","num":true}）。但要注意 NL 工具单次只回约 100 行（见知识库 5.4），成分股这种全量横截面统计会被截断、数字偏小，这类需求优先用 analytics_data，或在 why 里写明「仅基于返回的前 N 行」；',
    '  · 数明细行数（不区分内容）→ "reduce":"count"；',
    '  · 把某一数值列加总 / 取最大 / 最小 / 平均 → "reduce":"sum"|"max"|"min"|"avg"，此时 col 指向那个数值列；',
    '  · 只想统计表中某一类（如只算某板块）→ 先加 "where":{"col":"列名关键字","eq":"精确值"} 过滤，再配 reduce。',
    '- 反例（严禁）：把「行业覆盖数|覆盖行业数」这类表头不存在于返回列的正则塞进 col，期望它冒出个数字——返回表里没有这一列，col 会命中失败并回落，结果就是错的。写 reduce 时 col 一定要指向**真实存在的列**（行业名列 / 数值列）。',
    '- 每个候选最后必须在 reason 里用一句话说明「取的是哪张表的哪一列、做了什么汇总」，让用户能核对。',
    '- 【更一般的需求：自己写计算步】reduce / where 只是常用捷径。凡是用它们表达不了的（按条件过滤后再去重、两列组合去重、算占比 / 增速 / 差额、取某列最大值那一行的另一列、多行文字拼接、只算前 N 名合计……），直接在 steps 最后追加一个计算步骤，自己写代码，不要硬凑 pick：',
    '  · 形态：{"kind":"calc","code":"<函数体，必须 return 一个值>","why":"这一步在算什么"}，放在 steps 数组最后；',
    '  · code 里可用：rows（上一步第一张表的二维数组）、cols（列名数组）、tables（前面被引用表的 [{cols,rows}]）、value（上一步取到的值）；',
    '  · 可用函数：num(v) 转数字、str(v) 转字符串并去空格、has(v) 判空、uniq(arr) 去重、sum/avg/max/min(arr) 数值统计、col("列名关键字") 返回列下标、get(row,"列名关键字") 取某行某列、cell(行号,列号)；',
    '  · 示例（覆盖多少个行业）：{"kind":"calc","code":"return uniq(rows.map(function(r){ return str(r[0]); })).length","why":"按行业名列去重计数"}；',
    '  · 示例（总市值最大那支的简称）：{"kind":"calc","code":"var i = col(\\"总市值\\"), j = col(\\"简称\\"); var best = null, bv = -Infinity; rows.forEach(function(r){ var v = num(r[i]); if (v != null && v > bv) { bv = v; best = r[j]; } }); return best;","why":"按总市值取最大一行的简称"}；',
    '  · 计算步不消耗 Wind 调用，但要放在 Wind 取数步骤之后；(Wind 步 + 计算步) 合计仍最多 5 步。',
    '  · code 里可以写 {{stepN}}（第 N 步取到的值）和 {{caliber.endDate}} / {{caliber.reportDate}} / {{caliber.year}} 这类口径占位符，执行前会自动替换成真实值。',
    '- K 线 / 净值这类时序接口的列名是英文：TIME（时间）、OPEN、MATCH（收盘）、HIGH、LOW、VOLUME、TURNOVER、AVPRICE。取最新值就用 row:-1 + col:"MATCH"。',
    '- 用 question 的 NL 工具，question 只写标的简称或短语（如 "中证500"、"跟踪中证500的规模最大的ETF"），不要加"指数代码""数量"这类修饰词；取数粒度放到 pick.col 里控制。',
    '- 单位换算放 scale / prefix / suffix / fmt，不要写进 params；作用于最后一步的结果。',
    '- 金额类指标（总市值、流通市值、成交额、营业收入、净利润等）Wind 返回的单位是「元」。用户要「亿元」时给 scale:0.00000001、suffix:"亿元"；要「万元」时给 scale:0.0001、suffix:"万元"；fmt 一般 2。用户没提单位就保持 scale:1 不要臆测。',
    '',
    '【输出格式】',
    '只输出 JSON，第一个字符是 {，最后一个字符是 }，不要代码块标记，不要任何说明文字。',
    '多步示例：{"candidates":[{"steps":[{"server":"vserver_global_securities","tool":"securities_entities_lookup","params":{"keyword":"中证500","maxCount":5},"pick":{"col":"windCode","row":0,"num":false},"as":"step1","why":"先确认指数代码"},{"server":"vserver_index_data","tool":"get_index_price_indicators","params":{"windcode":"{{step1}}","indexes":"最新成交价"},"pick":{"col":"最新成交价","row":0,"num":true},"as":"step2","why":"再用上一步代码取截至最新日期的点位"}],"fmt":2,"prefix":"","suffix":"","scale":1,"reason":"两步：先拿代码，再取点位"}]}',
    '单步示例：{"candidates":[{"steps":[{"server":"vserver_stock_research","tool":"stock_get_realtime_analysis","params":{"windCode":"600519.SH"},"pick":{"col":"last","row":0,"num":true},"as":"step1","why":"直接查行情快照最新价"}],"fmt":2,"prefix":"","suffix":"元","scale":1,"reason":"一句话说明"}]}',
    '注意：新工具返回的不一定是明细表，可能是嵌套对象（列名形如 基础行情.last）、对象数组（列名取对象 key）、或一段 markdown 表（列名取表头）。col 先按参数说明和常识写关键字即可，系统会在复核阶段拿到真实列名后自动修正。'
  ].join('\n');

  const lines = [];
  if (c.desc) lines.push('要取的数据：' + String(c.desc).trim());
  if (c.pathLabel) lines.push('这个字段在组件里的位置：' + String(c.pathLabel));
  if (c.tpl) lines.push('所在组件类型：' + String(c.tpl));
  if (c.current) lines.push('字段当前文案：「' + String(c.current).slice(0, 120) + '」（这是要被抓取替换的值，可从中推断口径与单位）');
  if (c.context) lines.push('组件上下文（供判断口径）：\n' + String(c.context).slice(0, 1200));

  return [
    { role: 'system', content: sys },
    { role: 'user', content: lines.join('\n') || '请给出一个 Wind 取数路径。' }
  ];
}

// ---------------------------------------------------------------------------
// 整表取数（mode:'table'）：一次抓一张表 → 本地白名单算子变换 → 整块填进图表
// 与单值选路的关键差异：不要 pick、不要多步引用，只输出「取数计划」
// ---------------------------------------------------------------------------

const TABLE_OPS = ['dropRows', 'keepRows', 'sort', 'limit', 'percent', 'round', 'rename', 'derive', 'code'];
const TABLE_SHAPES = ['bar', 'line', 'donut', 'pie', 'value', 'radar', 'ps-tb', 'table', 'studio'];
const TABLE_MAX_ROWS = 60;

function buildTableFindMessages(ctx) {
  const c = ctx || {};
  const m = manifest();
  const allowed = Object.keys(m).map((k) => k + ' → ' + m[k].join(', ')).join('\n');
  const live = catalogPrompt();
  const sys = [
    '你是 Wind 整表取数规划器。任务：把用户描述的一组数据，映射成一条「整表取数计划」——一次 Wind 调用抓回整张表，再由系统在本地按声明的白名单算子做确定性变换，最后整块填进图表组件。',
    '',
    '【和单值取数的区别（最容易错的地方）】',
    '- 单值取数回答「一个数字」，用 pick 挑一格；整表取数要的是「多行 × 多列」，pick 一律不要写。',
    '- 整表模式只允许 1 步 Wind 调用：禁止多步链，禁止 {{stepN}} 相互引用。',
    '- 不要把「前十大 / 前 20」写进问句：先取全量，再用 transform 的 limit 截取，排名变化后刷新能自动跟随。',
    '',
    '【实时工具目录】下面是刚从 Wind 服务端检索到的真实工具（server_type：tool_name（参数）：说明）。server 与 tool 必须逐字取自这里：',
    live || allowed,
    '',
    '【取数规则知识库】取数口径、指标名称、错误码以它为准；但知识库里出现的旧工具名（search_stocks、get_stock_price_indicators、get_stock_basicinfo、natural_language_get_edb_data 等）已随服务端升级改名或下线，一律禁止输出，必须替换成【实时工具目录】中语义相同的工具：',
    kb(),
    '',
    '【参数形态速查】',
    PARAM_SHAPE,
    '',
    '【整表取数铁律】',
    '1. 优先选「一次能返回多行明细 / 多行汇总」的工具：全市场或跨标的的分布类问题用目录里的聚合问句工具（现为 analytics_data 的 get_financial_data），参数只放一个自然语言 question。',
    '2. question 要显式要求「按维度分组、给出维度名称和数值、包含所有分组」，例如：「中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量、总市值和权重占比」。不要自己加「前十大」。',
    '3. columns.name 写「行标签」列的列名关键字（如 行业、名称、板块、日期）；columns.value 写数值列的列名关键字，可以是数组（多系列）。还没看到真实列名时按常识写关键字即可，系统会在预览阶段拿到真实列名后提示修正。',
    '4. transform 只能从白名单里选，按数组顺序依次执行：' + TABLE_OPS.join(' / ') + '。常用组合：先 dropRows 去掉合计行 → sort 降序 → limit 取前 N → round 保留两位。',
    '5. 占比类数据要给出「合计约 100%」的列：接口若给的是市值或数量，用 percent 折算成占比；接口已给占比就只做 round，不要重复折算。',
    '6. apply.unit 写结果单位（% / 亿元 / 家），apply.seriesNames 写图例名（与 value 列一一对应），apply.valueLabel 写占比标签（如 占比）。apply.shape 一般不用写，系统按组件类型自动决定；需要覆盖时才写：' + TABLE_SHAPES.join(' / ') + '。',
    '7. 时间口径：「最新」用 caliber {"mode":"latest"}；固定报告期用 {"mode":"report","date":"2025-09-30"}。不要写死具体日期。',
    '8. 接口一次拿不到全部行（NL 工具常截断在 100 行）时，改用聚合问句工具，这类问题一次就能出「维度 + 数值」的汇总表；不要靠加参数翻页（没有翻页参数）。',
    '9. limit 的 n 不要超过 ' + TABLE_MAX_ROWS + '：最终落地最多 ' + TABLE_MAX_ROWS + ' 行。',
    '10. 不要自己乘除换算单位后当原始值；单位交给 apply.unit + transform.percent / round 处理。',
    '',
    '【变换算子写法】',
    '- {"op":"dropRows","col":"name","match":"^(合计|总计|全部|小计)$"}（keepRows 同理，保留命中行）',
    '- {"op":"sort","by":"value","order":"desc"}（by 可写 value / value2 / 数字下标 / 系列名关键字）',
    '- {"op":"limit","n":10}（可选 "from":0）',
    '- {"op":"percent","col":"value","round":2}（按全部行合计折算；需要指定分母时给 "total"）',
    '- {"op":"round","col":"value","to":2}',
    '- {"op":"rename","col":"value","to":"权重占比"}',
    '- {"op":"derive","name":"新列","expr":"value*100"}（逐行计算，可用 value / values / name / i）',
    '- {"op":"code","code":"return rows.map(function(r){ return [r[0], r[1]]; })"}（整表重写，可用 rows / cols / num / str / uniq / sum / avg / max / min / col / get / cell）',
    '',
    '【输出格式】',
    '只输出 JSON，第一个字符是 {，最后一个字符是 }，不要代码块标记，不要任何说明文字。',
    '{"candidates":[{"server":"analytics_data","tool":"get_financial_data","params":{"question":"中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量、总市值和权重占比"},"caliber":{"mode":"latest"},"table":{"index":0},"columns":{"name":"行业","value":["占比|权重"]},"transform":[{"op":"dropRows","col":"name","match":"^(合计|总计)$"},{"op":"sort","by":"value","order":"desc"},{"op":"limit","n":10},{"op":"round","col":"value","to":2}],"apply":{"shape":"bar","unit":"%","seriesNames":["权重占比"]},"reason":"一句话说明取的是哪张表、哪些列、做了什么变换"}]}',
    '- candidates 给 1-3 个，按可信度从高到低；reason 必须让用户能核对「取的是哪张表、哪几列、做了什么变换」。'
  ].join('\n');

  const lines = [];
  if (c.desc) lines.push('要取的数据：' + String(c.desc).trim());
  if (c.tpl) lines.push('目标组件类型：' + String(c.tpl));
  if (c.shape) lines.push('期望图形形状：' + String(c.shape));
  if (c.series) lines.push('组件当前的系列名：' + String(c.series).slice(0, 200));
  if (c.rowsSample) lines.push('组件现在的数据（供参考行名口径与单位）：\n' + String(c.rowsSample).slice(0, 800));
  if (c.context) lines.push('组件上下文（供判断口径）：\n' + String(c.context).slice(0, 1200));

  return [
    { role: 'system', content: sys },
    { role: 'user', content: lines.join('\n') || '请给出一个整表取数计划。' }
  ];
}

// 复核整表计划：拿到真实列名和样例行后，修 columns / transform / apply
function buildTableRepairMessages(ctx) {
  const c = ctx || {};
  const sys = [
    '你是 Wind 整表取数复核器。系统已按给定计划抓到一张真实数据表，但列映射或变换可能不对。你的任务是看一眼真实列名与样例行，给出修正后的计划。',
    '',
    '【复核要点】',
    '1. columns.name / columns.value 的关键字必须能命中真实列名；写不中就会取错列，这是最常见的错误。',
    '2. 行名是否混进了「合计 / 总计 / 小计 / 全部」这类汇总行 → 用 transform 的 dropRows 去掉。',
    '3. 行数是否被接口截断（正好 100 / 200 行基本就是撞上限）→ 换聚合问句工具，或接受截断但在 reason 里写明。',
    '4. 记录数是否对得上：要前 10 名就 sort + limit 10；要全部就删掉 limit。',
    '5. 占比类数据合计是否约 100%：接口给的是原始市值/数量就用 percent 折算；已给占比就只 round，避免重复折算。',
    '6. 单位是否合理（wind 返回的金额类是「元」）：apply.unit 写清最终单位。',
    '',
    '【约束（与首轮相同）】',
    '- 整表模式只允许 1 步 Wind 调用：不要输出多步链，不要写 pick。',
    '- transform 只能用：' + TABLE_OPS.join(' / ') + '；apply.shape 只能取：' + TABLE_SHAPES.join(' / ') + '。',
    '- 单次落地最多 ' + TABLE_MAX_ROWS + ' 行，limit.n 不要超过它。',
    '- 用户的需求本身不能改，只修列映射、变换与单位。',
    '',
    '【输出格式】只输出 JSON，第一个字符 {，最后一个字符 }，不要代码块标记：',
    '{"candidates":[<与首轮完全同结构的计划对象>],"why":"一句话说明改了什么、为什么"}'
  ].join('\n');

  const lines = [];
  if (c.desc) lines.push('用户要的数据：' + String(c.desc).trim());
  if (c.tpl) lines.push('目标组件类型：' + String(c.tpl));
  if (c.plan) lines.push('当前计划：' + JSON.stringify(c.plan).slice(0, 1600));
  const tables = Array.isArray(c.tables) ? c.tables : [];
  tables.forEach((t, i) => {
    const cols = ((t && t.columns) || []).join(' | ');
    lines.push('【真实返回表 ' + (i + 1) + '】列：' + (cols || '(空)') + (t && t.total ? '（共 ' + t.total + ' 行）' : ''));
    ((t && t.rows) || []).slice(0, 12).forEach((r) => lines.push('  ' + (Array.isArray(r) ? r.join(' | ') : String(r))));
    if (t && t.rows && t.rows.length > 12) lines.push('  ...（仅显示前 12 行）');
  });
  if (!tables.length) lines.push('【真实返回表】没拿到表格结构。');
  const problems = Array.isArray(c.problems) ? c.problems.filter(Boolean) : [];
  if (problems.length) lines.push('【当前问题】\n- ' + problems.join('\n- '));
  if (c.expect) lines.push('【目标】' + String(c.expect));

  return [
    { role: 'system', content: sys },
    { role: 'user', content: lines.join('\n') || '请复核整表取数计划。' }
  ];
}

function tableNum(v, lo, hi, dft) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dft;
  return Math.max(lo, Math.min(hi, n));
}

function tableStrList(v) {
  if (v == null) return [];
  const arr = Array.isArray(v) ? v : [v];
  return arr.map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
}

function normalizeTableOps(raw, rejected, label) {
  const out = [];
  (Array.isArray(raw) ? raw : []).forEach((o) => {
    if (!o || typeof o !== 'object') return;
    const op = String(o.op || o.type || '').trim();
    if (TABLE_OPS.indexOf(op) < 0) {
      rejected.push({ why: label + '：未知变换 ' + (op || '(空)') + '，白名单只有 ' + TABLE_OPS.join('/') });
      return;
    }
    const one = { op };
    if (op === 'dropRows' || op === 'keepRows') {
      const match = String(o.match != null ? o.match : (o.pattern != null ? o.pattern : '')).trim();
      if (!match) { rejected.push({ why: label + '：' + op + ' 缺少 match 正则' }); return; }
      one.match = match;
      one.col = String(o.col || 'name');
    } else if (op === 'sort') {
      one.by = String(o.by || 'value');
      one.order = String(o.order || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';
    } else if (op === 'limit') {
      one.n = tableNum(o.n, 1, TABLE_MAX_ROWS, 10);
      if (o.from != null) one.from = tableNum(o.from, 0, 500, 0);
    } else if (op === 'percent') {
      one.col = String(o.col || 'value');
      one.round = tableNum(o.round, 0, 6, 2);
      if (o.total != null && Number.isFinite(Number(o.total))) one.total = Number(o.total);
    } else if (op === 'round') {
      one.col = String(o.col || 'value');
      one.to = tableNum(o.to, 0, 6, 2);
    } else if (op === 'rename') {
      one.col = String(o.col || 'value');
      one.to = String(o.to != null ? o.to : (o.name || '')).trim();
      if (!one.to) { rejected.push({ why: label + '：rename 缺少 to' }); return; }
    } else if (op === 'derive') {
      one.name = String(o.name || o.as || '衍生').trim();
      one.expr = String(o.expr || o.code || '').trim();
      if (!one.expr) { rejected.push({ why: label + '：derive 缺少 expr' }); return; }
    } else if (op === 'code') {
      one.code = String(o.code || o.expr || '').trim();
      if (!one.code) { rejected.push({ why: label + '：code 缺少代码' }); return; }
    }
    out.push(one);
  });
  return out;
}

function normalizeTableCandidates(json, ctx) {
  const c = ctx || {};
  let raw = (json && (json.candidates || json.plans || json.list || json.items)) || [];
  if (!Array.isArray(raw) && json && json.plan) raw = [json.plan];
  if (!Array.isArray(raw) && json && (json.server || json.tool)) raw = [json];
  if (!Array.isArray(raw)) raw = [];
  const candidates = [];
  const rejected = [];

  raw.forEach((p, i) => {
    if (!p || typeof p !== 'object') return;
    const label = '候选 ' + (i + 1);
    const hit = resolveStep(String(p.server || p.server_type || '').trim(), String(p.tool || p.tool_name || '').trim());
    if (!hit) {
      rejected.push({ server: p.server, tool: p.tool, why: label + '：工具 ' + (p.tool || '(空)') + ' 不在 Wind 实时工具目录里' });
      return;
    }
    if (!p.params || typeof p.params !== 'object' || Array.isArray(p.params)) {
      rejected.push({ server: hit.server, tool: hit.tool, why: label + '：缺少 params' });
      return;
    }
    const cols = p.columns && typeof p.columns === 'object' && !Array.isArray(p.columns) ? p.columns : {};
    const values = tableStrList(cols.value);
    if (!values.length) {
      rejected.push({ server: hit.server, tool: hit.tool, why: label + '：缺少数值列 columns.value' });
      return;
    }
    const transform = normalizeTableOps(p.transform, rejected, label);
    const applyRaw = p.apply && typeof p.apply === 'object' && !Array.isArray(p.apply) ? p.apply : {};
    let shape = String(applyRaw.shape || '').toLowerCase();
    if (shape && TABLE_SHAPES.indexOf(shape) < 0) shape = '';
    if (!shape) shape = String(c.shape || '').toLowerCase();
    if (shape && TABLE_SHAPES.indexOf(shape) < 0) shape = '';
    let seriesNames = tableStrList(applyRaw.seriesNames);
    if (!seriesNames.length) {
      // AI 没给图例名时，用数值列模式里最具体的那一段兜底（「占比|权重|市值占比」→「市值占比」），避免图例里出现源表超长列名
      seriesNames = values.map((v) => {
        const parts = String(v).split('|').map((s) => s.trim()).filter(Boolean);
        return parts.length ? parts[parts.length - 1] : String(v);
      });
    }
    const caliber = p.caliber && typeof p.caliber === 'object' && !Array.isArray(p.caliber) ? p.caliber : { mode: 'latest' };
    const table = p.table && typeof p.table === 'object' && !Array.isArray(p.table) ? p.table : { index: 0 };

    candidates.push({
      kind: 'table',
      source: 'wind',
      server: hit.server,
      tool: hit.tool,
      params: p.params,
      caliber,
      table: { index: table.index == null ? 0 : tableNum(table.index, 0, 50, 0) },
      columns: { name: String(cols.name == null ? '' : cols.name).trim(), value: values },
      transform,
      apply: {
        shape,
        unit: applyRaw.unit == null ? '' : String(applyRaw.unit),
        valueLabel: applyRaw.valueLabel == null ? '' : String(applyRaw.valueLabel),
        seriesNames
      },
      reason: String(p.reason || p.why || '')
    });
  });

  return { candidates, rejected };
}

// 跑一遍整表计划：抓表 → 解析列角色 → 变换 → 校验 → 适配形状
async function probeTable(spec, opts) {
  const raw = spec || {};
  const prepared = withResolvedSteps(raw);
  const missing = firstUnresolved(prepared);
  if (missing) await windmcp.discoverCatalog({ force: true }).catch(() => {});
  const ready = withResolvedSteps(raw);
  const still = firstUnresolved(ready);
  if (still) {
    throw new Error(
      '第 ' + (still.index + 1) + ' 步：工具 ' + (still.tool || '(空)') +
      ' 不在 Wind 实时工具目录里（已自动刷新目录仍未找到），它可能已被服务端改名，请重新让 AI 选一次路径'
    );
  }

  const run = async () => askChain(ready, { caliberCfg: ready.caliber, retain: 'blocks', useCache: !!(opts && opts.useCache) });
  let r;
  try {
    r = await run();
  } catch (e) {
    if (!UNKNOWN_TOOL_RE.test(String((e && e.message) || e))) throw e;
    await windmcp.discoverCatalog({ force: true }).catch(() => {});
    const retry = withResolvedSteps(raw);
    r = await askChain(retry, { caliberCfg: retry.caliber, retain: 'blocks', useCache: false });
  }

  const blocks = r.fullBlocks || [];
  const tables = blocks.map((b) => ({
    columns: ((b && b.columns) || []).map((x) => String((x && x.name) || '')),
    rows: ((b && b.rows) || []).slice(0, 12),
    total: ((b && b.rows) || []).length
  }));
  const tab = windMod.extractTable(blocks, ready.table);
  if (!tab.ok) {
    return { ok: false, fatal: tab.error, cols: [], roles: null, colHit: false, total: 0, rows: [], series: [], shape: '', patch: null, warnings: [], tables, steps: r.steps, requestId: r.requestId };
  }

  const roles = windMod.resolveRoles(tab.cols, tab.rows, ready.columns);
  const applied = windMod.applyTableOps(tab, ready.transform, roles);
  const check = windMod.validateTable(applied, ready);
  const shaped = windMod.shapeRows(applied, ready.apply, null);

  const pats = tableStrList(ready.columns && ready.columns.value);
  const valueHits = pats.map((p) => windMod.headerIndex(tab.cols, p));
  const nameHit = windMod.headerIndex(tab.cols, (ready.columns && ready.columns.name) || '名称|行业|板块|分类|指标|日期');
  const colHit = (pats.length ? valueHits.every((i) => i >= 0) : roles.value.length > 0) && nameHit >= 0;

  return {
    ok: check.ok,
    fatal: check.fatal || '',
    warnings: check.warnings,
    numericRate: check.numericRate,
    sumCheck: applied.sumCheck == null ? null : applied.sumCheck,
    cols: tab.cols,
    roles: {
      name: roles.name,
      nameCol: roles.name >= 0 ? tab.cols[roles.name] : '',
      value: roles.value,
      valueCols: roles.seriesNames
    },
    colHit,
    total: tab.total,
    rows: (applied.rows || []).map((x) => ({ name: x.name, values: x.values })),
    series: shaped.series,
    shape: shaped.shape,
    patch: shaped.patch,
    unit: (ready.apply && ready.apply.unit) || '',
    tables,
    steps: r.steps,
    requestId: r.requestId
  };
}

const MAX_STEPS = 5;

// 复核：把「用户需求 + 真实返回表 + 当前 pick + 当前取到的值」交给模型，
// 让它看一眼真实数据后修正取值规则，并直接回答用户要的数据。
function buildReviewMessages(ctx) {
  const c = ctx || {};
  const m = manifest();
  const allowed2 = Object.keys(m).map((k) => k + ' → ' + m[k].join(', ')).join('\n');
  const live = catalogPrompt();
  const sys = [
    '你是 Wind 取数结果复核器。系统已经按某个取值规则（pick）从 Wind 取回了真实数据，但结果可能是错的。你的任务是看一眼真实返回表，把取值规则修好，并直接给出用户想要的答案。',
    '',
    '【pick 语法】',
    '{"col":"列名关键字(正则)","row":0,"num":true,"reduce":"count|countDistinct|sum|max|min|avg","where":{"col":"列名关键字","eq":"精确值"}}',
    '- col 必须命中真实存在的列名（正则，能唯一命中一列）；row 从 0 起，-1 表示最后一行；num=false 表示取文字。',
    '- 用户要「一个数字」而返回的是明细表时，必须用 reduce：按某列去重计数 countDistinct、数行数 count、加总 sum、最大 max、最小 min、平均 avg；需要先筛选某类就配 where。',
    '- 示例：用户问「中证500覆盖了中信一级多少个行业」，返回表两列（所属中信一级行业名称 / 覆盖公司数量）→ finalPick = {"col":"所属中信一级行业名称","reduce":"countDistinct","num":true}。',
    '- ⚠ 截断判断：question 类 NL 工具单次最多回约 100 行（知识库 5.4）。表的行数正好是 100 / 200 这种整百，基本就是撞上了接口上限——你手上的是样例表，不是全量。',
    '- 如果当前 pick 已经取对了，就把 finalPick 原样返回。',
    '',
    '【口径核对：数字差得离谱先查口径，别怀疑数据】',
    '- 市值有三个口径，数值可能差一倍以上，最容易混：`总市值1` = 常规总市值（Wind 客户端显示的「总市值」就是它）；`总市值2` = 含限售股口径（A+H 公司常明显偏大）；`流通市值` = 实际流通股本口径（通常更小）。',
    '- 如果用户问的是「总市值」，而当前路径取的是 `总市值2` 或 `流通市值`，就认为口径错了：用 finalSteps 重给一条路径，把 indexes 换成 `总市值1`（其余步骤照原样）。',
    '- 同理，用户明确说「含限售股」才该是 `总市值2`，说「流通市值 / 自由流通市值」才该是 `流通市值`。',
    '- 单位换算由系统的 scale / suffix 处理，不要因为数字位数多就改口径；只在「同口径下数值本身不对」时才动 pick / code。',
    '',
    '【用参考值反推：用户给了他在 Wind 上看到的正确数字】',
    '- 一旦给出参考值，它就是你唯一的判据：必须找到一条路径，算出来的数等于它。不要凭经验直接猜一条就交差。',
    '- 做法：先列出所有能算出「总市值」这类指标的可能——口径（总市值1 / 总市值2 / 流通市值；总股本 / 流通股本；A股 / A+H）、接口（行情快照 / 财务指标 / 技术指标 / analytics_data）、列与汇总方式——逐一在心里核算哪个能落在参考值附近，再把那条路径写进 finalSteps。',
    '- 当前路径算出来和参考值明显不符时，说明口径、列或算法错了，必须换一条；不要靠改单位或四舍五入去凑，单位由系统统一处理。',
    '- why 里写清：你排除了哪些口径 / 路径、为什么最后选这条、按它算出来大约是多少。',
    '- 参考值可能带日期：用户给了「参考值日期」时，这个数是那一天 / 那个报告期的值，不是最新值。此时路径里的日期参数、报告期参数必须对齐这个日期，或直接用 {{caliber.reportDate}} / {{caliber.date}} 这类占位符（系统会把它们填成该日期）；日期不对，数值一定对不上。',
    '- 如果所有可能都算不出参考值，就在 answer 里直说「按现有接口/口径都算不出 X」，不要硬报一个对不上的数。',
    '',
    '【拿不到全量怎么办：由你自己判断，不必迁就当前接口】',
    '当前路径取不到用户要的数据（表被截断、接口没有这类明细、字段不存在）时，你有权换一条路：用 finalSteps 返回一条完整的新路径。换不换、换成什么，你自己根据下面的实时工具目录决定，没人限制你只能用现有工具：',
    '- 只能从下面这个实时工具目录里选工具，目录外的名字（含旧版 search_stocks / get_stock_price_indicators / get_fund_info 之类）已下线，禁止输出；',
    live || allowed2,
    '- 全市场 / 跨标的汇总（「有多少家 / 覆盖多少个 / 分布如何」）：优先用目录里语义最接近的聚合/筛选工具，params 只放一个自然语言字段，把用户问句原样传入；',
    '- 按条件筛标的：目录里的选股 / 选基工具（现为 stock_screener / fund_screener），只回代码列表、不回字段值；',
    '- 指数档案与成份数量：目录里的指数类工具；',
    '- 单标的行情 / 财务 / 技术：目录里对应市场的行情 / 财务 / 技术工具；参数名以目录里标注的「必填 / 可选」为准；',
    '- 注意：现有接口没有「指数成分股全量明细」，也没有 page / limit 之类的翻页参数，不要试图靠加参数翻页；',
    '- 取舍原则：一个聚合问句能直接问到目标值，就不要拆成多步；拆多步时，后一步只能用 {{stepN}} 引用前一步的单个值；',
    '- 如果所有接口都做不到（例如必须拿到 500 支成分股逐支统计），不要硬报一个截断后的数字：answer 直接说清「Wind 现有接口只能拿到前 N 行，做不到全量」，why 里写明限制和可行的替代做法。',
    '',
    '【更一般的做法：自己写一段计算代码】只要 reduce / where 表达不了（按条件过滤后再去重、两列组合去重、算占比 / 增速 / 差额、取某列最大值那一行的另一列、多行文字拼接、只算前 N 名合计……），就不要硬凑 pick，直接给 finalCode（一段 JS 代码，必须 return 一个值）。系统会把它作为「计算步」加在路径里，之后自动更新都按这段代码算。',
    '- code 里可用：rows（上一步第一张表的二维数组）、cols（列名数组）、tables（前面被引用表的 [{cols,rows}]）、value（上一步取到的值）；',
    '- 可用函数：num(v) 转数字、str(v) 转字符串并去空格、has(v) 判空、uniq(arr) 去重、sum/avg/max/min(arr) 数值统计、col("列名关键字") 返回列下标、get(row,"列名关键字") 取某行某列、cell(行号,列号)；',
    '- 示例（覆盖多少个行业）：finalCode = "return uniq(rows.map(function(r){ return str(r[0]); })).length"；',
    '- 示例（总市值最大那支的简称）：finalCode = "var i=col(\\"总市值\\"), j=col(\\"简称\\"), best=null, bv=-Infinity; rows.forEach(function(r){ var v=num(r[i]); if (v!=null && v>bv){ bv=v; best=r[j]; } }); return best;"。',
    '- 如果路径最后一步本来就是计算步，就只重写它的 code（用 finalCode 返回新的完整代码）。',
    '',
    '【铁律】用户的需求本身不能改。修取值只改 finalPick，修算法只改 finalCode；只有当前路径根本取不到数据时才用 finalSteps 换路径，并在 why 里说明原因。',
    '',
    '【输出格式】只输出 JSON，第一个字符 {，最后一个字符 }，不要代码块标记，不要任何说明：',
    '{"finalPick":{...},"finalCode":"","finalSteps":[],"answer":"直接回答用户想要的那个数据（要数字就只写数字；做不到就说清限制）","why":"一句话说明取的是哪张表哪一列、这段代码在算什么，或为什么要换路径"}',
    '- finalPick 与 finalCode 二选一：能用 pick 表达的就给 finalPick（finalCode 留空），表达不了就给 finalCode。',
    '- finalSteps 只在换路径时给：元素是 {"server":"...","tool":"...","params":{...},"pick":{...}} 或 {"kind":"calc","code":"..."}，最多 ' + MAX_STEPS + ' 步；不换路径就留空数组 []。'
  ].join('\n');

  const lines = [];
  if (c.question) lines.push('用户的需求：' + String(c.question).trim());
  if (c.target) lines.push('数据要填进这个字段：' + String(c.target));
  if (c.expect != null && String(c.expect) !== '') {
    lines.push('参考值（用户从 Wind 上看到、必须对上的数）：' + String(c.expect)
      + (c.expectDate ? '\n参考值日期：' + String(c.expectDate) + '（这个数就是该报告期 / 该日的值，不是最新值；系统已把本次取数口径锁定为「指定日期 ' + String(c.expectDate) + '」）' : '')
      + '\n↑ 请找出能算出这个数的口径与路径；算不出来的路径一律不要交。');
  }
  if (c.lastTry) lines.push('上一轮结果：' + String(c.lastTry));
  const tables = Array.isArray(c.tables) ? c.tables : [];
  tables.forEach((t, i) => {
    const cols = ((t && t.columns) || []).join(' | ');
    lines.push('【真实返回表 ' + (i + 1) + '】列：' + (cols || '(空)'));
    const rows = ((t && t.rows) || []);
    rows.slice(0, 12).forEach((r) => lines.push('  ' + (Array.isArray(r) ? r.join(' | ') : String(r))));
    if (rows.length > 12) lines.push('  ...（共 ' + rows.length + ' 行）');
  });
  if (!tables.length) lines.push('【真实返回表】没拿到表格结构。');
  const steps = Array.isArray(c.steps) ? c.steps : [];
  steps.forEach((st, i) => {
    if (String(st.kind || '').toLowerCase() === 'calc') {
      lines.push('第 ' + (i + 1) + ' 步（计算步，不调 Wind）当前 code：' + String(st.code || ''));
      return;
    }
    lines.push('第 ' + (i + 1) + ' 步：' + st.server + '/' + st.tool + ' · 当前 pick=' + JSON.stringify(st.pick || {}));
  });
  if (c.value != null) {
    lines.push('当前取到的值：' + JSON.stringify(c.value) + (c.col ? '（来自列「' + c.col + '」）' : '')
      + (c.rowCount ? '，该表共 ' + c.rowCount + ' 行' : ''));
  }
  const dt = c.detail;
  if (dt) {
    const ap = [];
    if (dt.scanned != null) ap.push('实际扫描 ' + dt.scanned + ' 行');
    if (dt.used != null) ap.push('其中有效数值 ' + dt.used + ' 个');
    if (dt.distinct) ap.push('去重得到 ' + dt.distinct.length + ' 个值：' + dt.distinct.slice(0, 40).join('、') + (dt.distinct.length > 40 ? '…' : ''));
    if (ap.length) lines.push('当前汇总过程：' + ap.join('；'));
  }
  if (c.colHit === false) lines.push('⚠ 当前 pick.col 的正则一列都没命中，取值已回落到别的列，几乎肯定是错的，必须修正。');

  return [
    { role: 'system', content: sys },
    { role: 'user', content: lines.join('\n') || '请复核取值规则。' }
  ];
}

function normalizeReview(json) {
  const j = (json && typeof json === 'object') ? json : {};
  let pick = j.finalPick || j.pick || null;
  if (typeof pick === 'string' && pick.trim()) pick = { col: pick.trim(), row: 0, num: true };
  if (pick && (typeof pick !== 'object' || Array.isArray(pick))) pick = null;
  let code = j.finalCode || j.code || '';
  code = (typeof code === 'string') ? code.trim() : '';
  let steps = null;
  const raw = Array.isArray(j.finalSteps) ? j.finalSteps : (Array.isArray(j.steps) ? j.steps : null);
  if (raw && raw.length) {
    const out = [];
    raw.slice(0, MAX_STEPS).forEach((st, i) => {
      const one = normalizeOneStep(st, i);
      if (one && one.step) out.push(one.step);
    });
    if (out.length && out.some((s) => s.kind !== 'calc')) steps = out;
  }
  return {
    pick,
    code: code || '',
    steps,
    answer: j.answer == null ? '' : String(j.answer),
    why: j.why == null ? '' : String(j.why)
  };
}

function normalizeOneStep(st, idx) {
  // 计算步骤：AI 自己写的代码，不调 Wind
  if (st && (String(st.kind || '').toLowerCase() === 'calc' || (!st.tool && (st.code || st.js)))) {
    const code = String(st.code || st.js || '').trim();
    if (!code) return { error: { why: '第 ' + (idx + 1) + ' 步：计算步骤缺少 code' } };
    return {
      step: {
        kind: 'calc',
        code,
        from: st.from == null ? null : st.from,
        server: '',
        tool: '',
        params: {},
        pick: {},
        as: String(st.as || ('calc' + (idx + 1))),
        why: String(st.why || '')
      }
    };
  }
  const server = String((st && (st.server || st.server_type)) || '').trim();
  const tool = String((st && (st.tool || st.tool_name)) || '').trim();
  const hit = resolveStep(server, tool);
  if (!hit) {
    return {
      error: {
        server,
        tool,
        why: '第 ' + (idx + 1) + ' 步：工具 ' + (tool || '(空)') + ' 不在 Wind 实时工具目录里（可能已被服务端改名），请改选目录中语义相同的工具'
      }
    };
  }
  if (!st.params || typeof st.params !== 'object' || Array.isArray(st.params)) {
    return { error: { server, tool, why: '第 ' + (idx + 1) + ' 步：缺少 params' } };
  }
  const pick = (typeof st.pick === 'string' && st.pick.trim())
    ? { col: st.pick.trim(), row: 0, num: true }
    : ((st.pick && typeof st.pick === 'object' && !Array.isArray(st.pick)) ? st.pick : { row: 0, num: true });
  return {
    step: {
      server: hit.server,
      tool: hit.tool,
      params: st.params,
      pick,
      as: String(st.as || ('step' + (idx + 1))),
      why: String(st.why || '')
    }
  };
}

function normalizeCandidates(json) {
  const raw = (json && (json.candidates || json.list || json.result || json.items)) || [];
  const arr = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
  const candidates = [];
  const rejected = [];
  arr.forEach((c) => {
    if (!c || typeof c !== 'object') return;

    // 多步：steps 数组优先；单步老格式自动归一
    const rawSteps = Array.isArray(c.steps) && c.steps.length ? c.steps : [c];
    if (rawSteps.length > MAX_STEPS) {
      rejected.push({ why: '路径超过 ' + MAX_STEPS + ' 步（共 ' + rawSteps.length + ' 步），请拆成分段方案' });
      return;
    }
    const steps = [];
    for (let i = 0; i < rawSteps.length; i++) {
      const r = normalizeOneStep(rawSteps[i], i);
      if (r.error) { rejected.push(r.error); return; }
      steps.push(r.step);
    }

    const windSteps = steps.filter((s) => s.kind !== 'calc');
    if (!windSteps.length) {
      rejected.push({ why: '第 ' + (candidates.length + 1) + ' 个候选只有计算步骤、没有 Wind 取数步骤' });
      return;
    }
    const server = windSteps[0].server;
    const tool = windSteps[0].tool;
    const fallback = windSteps.every((s) => s.server === 'analytics_data');
    candidates.push({
      steps,
      // 兼容旧字段：单步等价于老结构
      server,
      tool,
      params: windSteps[0].params,
      pick: windSteps[0].pick,
      fmt: c.fmt == null ? null : Number(c.fmt),
      round: c.round == null ? null : Number(c.round),
      scale: c.scale == null ? null : Number(c.scale),
      prefix: c.prefix == null ? '' : String(c.prefix),
      suffix: c.suffix == null ? '' : String(c.suffix),
      reason: String(c.reason || ''),
      fallback
    });
  });

  // analytics_data 只是最后兜底：本次已有专项候选时，一律剔除
  let kept = candidates;
  if (candidates.some((c) => !c.fallback)) {
    kept = candidates.filter((c) => {
      if (!c.fallback) return true;
      rejected.push({ server: c.server, tool: c.tool, why: 'analytics_data 仅兜底：本次已有专项候选，按路由铁律剔除' });
      return false;
    });
  }

  return { candidates: kept, rejected };
}

// Wind 服务端改名/下线工具时的可识别错误
const UNKNOWN_TOOL_RE = /未知工具|未注册|不在白名单|未知的数据服务|tool not found|not registered/i;

// 把规格里的每一步按实时目录纠正 server（模型偶尔写旧 server 名，工具名对就认）
function withResolvedSteps(spec) {
  const s = Object.assign({}, spec);
  const steps = stepsOf(s).map((st) => {
    if (st.kind === 'calc') return st;
    const hit = resolveStep(String(st.server || '').trim(), String(st.tool || '').trim());
    if (!hit) return st;
    return Object.assign({}, st, { server: hit.server, tool: hit.tool });
  });
  s.steps = steps;
  return s;
}

function firstUnresolved(spec) {
  const steps = stepsOf(spec);
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (st.kind === 'calc') continue;
    if (!resolveStep(String(st.server || '').trim(), String(st.tool || '').trim())) {
      return { index: i, server: st.server, tool: st.tool };
    }
  }
  return null;
}

// 把一个绑定规格真的跑一遍，返回取到的值和逐步结果
async function probe(spec) {
  const raw = spec || {};
  const prepared = withResolvedSteps(raw);
  const missing = firstUnresolved(prepared);
  if (missing) {
    // 目录可能刚好过期：强制刷新后再认一次，仍然没有才报错
    await windmcp.discoverCatalog({ force: true }).catch(() => {});
  }
  const ready = withResolvedSteps(raw);
  const still = firstUnresolved(ready);
  if (still) {
    throw new Error(
      '第 ' + (still.index + 1) + ' 步：工具 ' + (still.tool || '(空)') +
      ' 不在 Wind 实时工具目录里（已自动刷新目录仍未找到），它可能已被服务端改名，请重新让 AI 选一次路径'
    );
  }

  const run = async () => askChain(ready, { caliberCfg: ready.caliber, useCache: false });
  let r;
  try {
    r = await run();
  } catch (e) {
    if (!UNKNOWN_TOOL_RE.test(String((e && e.message) || e))) throw e;
    // 服务端刚升级：刷新目录后重试一次
    await windmcp.discoverCatalog({ force: true }).catch(() => {});
    const retry = withResolvedSteps(raw);
    r = await askChain(retry, { caliberCfg: retry.caliber, useCache: false });
  }
  return {
    ok: r.ok,
    server: r.server,
    tool: r.tool,
    params: r.params,
    pick: r.pick || {},
    value: r.value,
    text: r.text,
    kind: r.kind || 'wind',
    col: r.col,
    row: r.row,
    colHit: r.colHit,
    reduce: r.reduce || '',
    detail: r.detail || null,
    rowCount: r.rowCount,
    tables: r.tables,
    requestId: r.requestId,
    steps: r.steps,
    stepCount: r.stepCount,
    caliber: r.caliber
  };
}

module.exports = {
  manifest, kb, contracts, toolsOf, catalogPrompt, ensureCatalog, resolveStep,
  buildFindMessages, buildReviewMessages, normalizeCandidates, normalizeReview, probe,
  buildTableFindMessages, buildTableRepairMessages, normalizeTableCandidates, probeTable,
  TABLE_OPS, TABLE_SHAPES, TABLE_MAX_ROWS,
  SKILL: skillPath()
};
