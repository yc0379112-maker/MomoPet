// 推产品 · 母本语义解析（模型版）
// 模型只做三件事：把段落拆成楼层组件、判定短期/中期/长期、写清判定理由。
// 红线：不得新增或改写任何数字；风险提示必须原文逐字保留；不认识的段落一律退回规则解析。
const MDM = require('./md-import');

const COMPONENT_MENU = [
  { key: 'heading-xl', name: '主标题' },
  { key: 'heading-l', name: '版块标题' },
  { key: 'text-body', name: '正文段落' },
  { key: 'list-kv', name: '键值列表' },
  { key: 'formula-3', name: '三段式' },
  { key: 'source-s', name: '数据来源' },
  { key: 'kpi-stat-1', name: '大数字' },
  { key: 'kpi-circle-3', name: '三圆卡' },
  { key: 'kpi-bar-3', name: '三横条' },
  { key: 'chart-bar', name: '柱状图' },
  { key: 'chart-line', name: '折线图' },
  { key: 'chart-donut', name: '环形图' },
  { key: 'chart-radar', name: '雷达图' },
  { key: 'table-ck', name: '备查表' },
  { key: 'image-free', name: '图片' }
];

const COMPONENT_KEYS = COMPONENT_MENU.map((c) => c.key);
const FREQS = ['high', 'mid', 'fixed'];
const FREQ_NAME = { high: '短期（热点相关、时效性强）', mid: '中期（带数据、需定期更新）', fixed: '长期（不改动的固定内容）' };
const MAX_REPAIR = 2;

function normalizeText(s) {
  return String(s || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s+/g, '');
}

// 母本里常见「版块标题：」「正文：」「图标题：」「来源：」这类标签行，
// 模型输出只会保留标签后面的内容，比对前先把标签前缀剥掉，避免误判「非逐字」。
function stripLabels(s) {
  return String(s || '').replace(/^[ \t　]*(?:版块标题|版块名|主标题|副标题|正文|图标题|图表标题|标题|来源|数据来源|注释|说明|口径)[ \t　]*[：:][ \t　]*/gm, '');
}

function digitsOf(s) {
  return String(s || '').match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) || [];
}

// 只保留汉字/字母/数字，去掉标点与空白，用来做「内容有没有落到组件里」的软比对。
function clauseCore(s) {
  return String(s || '').replace(/[\s\u00a0]/g, '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
}

// 母本里混着大量「生产/渲染说明」行（成图、原图、配图说明、刻度、柱高、核对备注、数据来源…），
// 这些不是文案，模型跳过它们是对的，不能算漏内容。
const PROD_HEAD = /^(?:成图|原图|底图|备查|配图说明|图内文字|图例|内层标题|外层标题|图表|数据核对备注|核对备注|备注|说明|刻度|柱高|口径|标签|轴标签|对比序列|来源|数据来源|渲染|图片|素材|像素|导出|切图|圆卡数据|第[一二三四五六七八九十0-9]+(?:组|根))/;
const PROD_TAIL = /不进渲染|不进主图|仅供渲染|不上图|不标数值|不重绘|固定素材|原稿|备查/;

function isProdLine(raw) {
  const t = String(raw || '').replace(/^[\s　>*+\-·#]+/, '');
  return PROD_HEAD.test(t) || PROD_TAIL.test(t);
}

// 母本里的块引用（`>`）全是「不进渲染」的数据核对备注，整行都不算正文。
function isQuoteLine(raw) {
  return /^[\s　]*>/.test(String(raw || ''));
}

// 图片引用行、表格行不是文案。
function isNonProse(raw) {
  const t = String(raw || '');
  if (/^[\s　>*+\-·#]*!\[/.test(t)) return true;
  if (/\]\((?:\.{0,2}\/)?assets\//.test(t)) return true;
  return /^[\s　]*\|/.test(t);
}

// 一行是不是「不该被算进正文覆盖」的源行。
function isSrcLine(raw) {
  return isQuoteLine(raw) || isNonProse(raw) || isProdLine(raw);
}

// 「图内文字（供核对…）」下面那一整块是原图上已经印好的字，整版直接插原图即可，
// 不能被要求再拆成 text-body，所以比对覆盖前把这一块整体去掉。
const IMG_TEXT_HEAD = /^[\s　>*]*图内文字/;
const REGION_END = /^[\s　>*+\-·#]*(?:原图|成图|备查|来源|数据来源|图表|图例|刻度|备注|说明|配图说明)/;

function dropImageText(src) {
  const out = [];
  let inside = false;
  String(src || '').split('\n').forEach((line) => {
    const t = String(line).trim();
    if (IMG_TEXT_HEAD.test(t)) { inside = true; return; }
    if (inside) {
      if (!t) return;
      if (REGION_END.test(t) || /^#{1,6}\s/.test(t)) inside = false;
      else return;
    }
    out.push(line);
  });
  return out.join('\n');
}

function coverageLoss(src, joined) {
  const pool = clauseCore(joined);
  let total = 0;
  let lostChars = 0;
  const lost = [];
  String(src || '').split('\n').forEach((line) => {
    if (!String(line).trim()) return;
    if (isSrcLine(line)) return;
    String(line).split(/[，。；！？、,.;!?]+/).forEach((c) => {
      const raw = c.trim();
      if (!raw || isProdLine(raw)) return;
      const k = clauseCore(raw);
      if (k.length < 10) return;
      total += k.length;
      if (pool.indexOf(k) < 0) { lostChars += k.length; lost.push(raw); }
    });
  });
  return { ratio: total ? lostChars / total : 0, lost, total };
}

// 只数「成段的正文」：够长、带句末标点、且不是说明行。标签行、数据行、图注行都不算。
function paraCount(src) {
  return String(src || '').split('\n').filter((line) => {
    const raw = String(line).trim();
    if (!raw || isSrcLine(raw)) return false;
    if (/^#{1,6}\s/.test(raw)) return false;
    if (!/[。！？]/.test(raw)) return false;
    return clauseCore(raw).length >= 40;
  }).length;
}

function walkNumbers(v, out) {
  if (v == null) return out;
  if (typeof v === 'number') { if (isFinite(v)) out.push(String(v)); return out; }
  if (typeof v === 'string') { digitsOf(v).forEach((d) => out.push(d)); return out; }
  if (Array.isArray(v)) { v.forEach((x) => walkNumbers(x, out)); return out; }
  if (typeof v === 'object') { Object.keys(v).forEach((k) => walkNumbers(v[k], out)); return out; }
  return out;
}

function numbersCovered(text, source) {
  const pool = digitsOf(source).map((d) => d.replace(/,/g, ''));
  const bag = new Set(pool);
  const missing = [];
  digitsOf(text).forEach((d) => {
    const v = d.replace(/,/g, '');
    if (!bag.has(v)) missing.push(v);
  });
  return missing;
}

function numbersMissing(nums, source) {
  const bag = new Set(digitsOf(source).map((d) => d.replace(/,/g, '')));
  const missing = [];
  nums.forEach((d) => {
    const v = String(d).replace(/,/g, '');
    if (!bag.has(v)) missing.push(v);
  });
  return missing;
}

function isNoteSection(sec) {
  const no = String(sec.no || '').replace(/[^\d]/g, '');
  return /^0$/.test(no) || /^附/.test(String(sec.no || '') + String(sec.name || ''));
}

function isRiskSection(sec) {
  return /风险|免责|声明/.test(String(sec.name || ''));
}

function menuText() {
  return COMPONENT_MENU.map((c) => `- ${c.key}：${c.name}`).join('\n');
}

function buildMessages(rawSections, title) {
  const system = [
    '你是投教长图的排版编辑，负责把一份 Markdown 母本拆成「楼层组件级」素材。',
    '',
    '【可以做】',
    '1. 把每段的正文拆成若干块，每块对应一个组件，粒度到「一句话 / 一个数据条目 / 一个标题」。',
    '2. 给每一块指定一个组件 key（只能从下面的菜单里选）。',
    '3. 判定这一段属于短期 / 中期 / 长期，并给出理由。',
    '',
    '【绝对不可以做】',
    '1. 不得新增、修改、四舍五入任何数字或百分比，文字里的数字必须原样出现在原文里。',
    '2. 不得改写措辞、不得润色、不得补充原文没有的信息；只允许合并被硬换行拆开的同一句话。',
    '3. 风险提示 / 免责声明段（段落名含「风险」「免责」「声明」）必须原文逐字保留，且必判为 fixed。',
    '4. 不得把表格、代码块、HTML 标签塞进正文；遇到就跳过并在 warns 里说明。',
    '5. 不得把图片 Markdown 语法（![说明](路径)）写进 text，图片一律用 image-free 且 text 只留说明文字。',
    '6. 不得整段吞掉正文：原文里成段的话必须落到 text-body 里（允许拆成多块，但不许一句不留）；image-free 只能承载图片说明，不能用图片块代替该段的文字内容。',
    '7. 不要输出 markdown 代码块，不要解释，只输出 JSON。',
    '',
    '【组件粒度（重要）】一个组件就是长图上的一个视觉块，同一个视觉块绝不许拆成多块：',
    '- heading-xl：整张长图只有 1 块，头图主标题；',
    '- heading-l：一枚版块标题 / 小标题，一行文字一块；',
    '- text-body：一段完整的话一块；原文分成几个自然段就输出几块，既不要把一句话拆成多块，也不要把多个自然段并成一块；',
    '- list-kv：一个键值条目一块，仅用于成组的列表项（如「通信 602.4」），每项一块；',
    '- kpi-circle-3：三张圆卡合并成 1 块，数据放进 data，text 写一句这张卡的说明；',
    '- kpi-stat-1：一张大数字卡 1 块，数值与标签写在同一条 text 里；',
    '- kpi-bar-3：三条横条合并成 1 块，数据放进 data；',
    '- formula-3：三段式只输出 1 块；',
    '- source-s：一段数据来源 1 块；',
    '- chart-bar / chart-line / chart-donut / chart-radar：一张图只输出 1 块，该图的全部数据必须放进 data，text 写一句这张图画的是什么；严禁把同一张图的数据拆成多块；',
    '- 母本只要给了可重绘的数据（图表数据分组、圆卡数据、柱高参考、排行条目），就必须输出对应的 chart-* / kpi-* 组件，不要跳过；',
    '- 原文用「第一组｜…」「第二组｜…」+「名称：数值」这种分组写法给了数值的图，必须输出 chart-*，不许降级成 image-free；只有原文确实没给数值（固定雷达图、说明性信息图）才用 image-free；',
    '- 图表配套的逐条数据标注（柱下标的同比、柱子颜色、图例旁的小字）属于图内标注，不要一条一块地拆成 text-body；母本里成段的正文说明才用 text-body 原样保留；',
    '- 只有当整行以「柱高参考」「刻度」「口径复核」「备查」「数据核对备注」「图内文字」这些字样开头时，才算渲染备注、才可以省略；其余正文不许省略；',
    '- image-free 只用于「固定素材 / 不重绘 / 整版直接用原图」的图（例如固定雷达图、说明性信息图）；有数据可重绘的图不要再输出 image-free，否则长图里同一张图会出两次；',
    '- 标注「备查」「不进主图渲染」的图不要输出任何组件。',
    '- 图内文字（轴标签、图例、刻度说明、分栏小字、箭头旁标注、信息图里的短句）属于原图本身，不要拆成 text-body 输出；这类图统一用 image-free 或对应 chart-*，渲染时长图看原图/图表本身；',
    '- 取数备注与核对说明（例如「柱高参考…归一化」「左侧刻度 0/200/400」「对比序列：…」「口径复核」「备查表」）不进长图，不要输出任何组件，需要说明就写进 warns；',
    '- 同一段里标题只输出 1 块 heading-l，不要重复输出内容相同或相近的标题块；',
    '- 版块标题只写这一层真正想表达的那句话：母本里的「第X楼层」「热点速递」「版块标题：」这类楼层编号、楼层类型名属于版面标注，不是标题内容，必须去掉；',
    '',
    '【数据结构】chart-* / kpi-* 必须带 data，形状严格照下面写，数字原样照抄母本，不许补、不许算、不许四舍五入：',
    '- chart-bar / chart-line：{"title":"图标题","unit":"%","series":["系列一"],"rows":[{"name":"分类","values":[数值]}]}；多个系列就都列进 series，values 的长度和 series 一致；横向柱另加 "horizontal":1；',
    '- values 一律写纯数字，单位只写在顶层 unit 里：写成 [4.91, 5.44, 26.39]，绝不许写成 "4.91%/5.44%/26.39%" 这种把几个数串成一段的字符串；',
    '- 分组柱状图的对应关系：series 取原文图例里的顺序（如 ["中证1000","沪深300","中证500"]），rows 每一行对应原文的一个「第X组」，name 取组的短标签（如「2026年一季度」），values 按 series 顺序把该组下的数值逐个填进去；',
    '- chart-donut：{"title":"图标题","rows":[{"name":"分段名","value":数值}]}；',
    '- chart-radar：{"title":"图标题","dims":"维度一/维度二/维度三","rows":[{"name":"序列名","value":"80/70/90"}]}；value 用 / 分隔，个数与 dims 一致；',
    '- kpi-circle-3：{"items":[{"v":"数值","u":"单位","l":"标签"}]}，固定 3 项；v 只写数值本体，单位一律拆到 u（写成 {"v":"260","u":"亿","l":"市值中位数"}、{"v":"35.4","u":"%"}，不要写成 {"v":"260亿","u":""}）；',
    '- kpi-bar-3：{"items":[{"l":"名称","v":"数值","u":"单位"}]}，固定 3 项；v 与 u 的分法同上；',
    '- data 里的每个数字都必须能在原文找到；原文根本没给数值的图，就不要输出这个组件。',
    '',
    '【分档口径】',
    '- high：跟着当天热点走、隔天就过期的内容，比如当日行情、当日突发热点；头图 / 开篇主副标题跟着当期主题文案走，也判 high（只有固定品牌标语才判 fixed）；段落名含「热点」「速递」「今日」「本周」的，一律判 high，即使里面带当季财报数据。',
    '- mid：带 Wind 数据、需要按季/按周刷新的内容，比如估值分位、行业权重、贡献度、当期财报（季报/中报）盈利增速。',
    '- fixed：长期不变的内容，比如产品定位、指数编制规则、超额原理、风险提示。',
    '- 拿不准时往 mid 判，并把判断依据写进 reason。',
    '',
    '【组件菜单】',
    menuText(),
    '',
    '【输出 JSON】',
    '{"title":"母本标题","sections":[{"no":"2","name":"热点速递","freq":"high","reason":"一句话说清为什么这么判",',
    '"blocks":[{"tpl":"heading-l","text":"原文里的标题文字"},{"tpl":"text-body","text":"原文里的正文"},',
    '{"tpl":"chart-bar","text":"一句话说明这张图画的是什么","data":{"title":"图标题","unit":"%","series":["系列一"],"rows":[{"name":"分类","values":[数值]}]}}]}],"warns":["需要人工处理的问题"]}',
    'sections 的顺序、no、name 必须和输入完全一致，不许新增段落，不许漏掉有正文的段落。'
  ].join('\n');

  const body = rawSections.map((sec) => {
    const text = sec.lines.join('\n').trim();
    return `## ${sec.no} ${sec.name}\n${text}`;
  }).join('\n\n');

  const user = `【母本标题】${title || '未命名母本'}\n\n【母本正文（按二级标题切好，共 ${rawSections.length} 段）】\n${body}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ];
}

function repairMessages(prev, issues, rawSections, title) {
  const base = buildMessages(rawSections, title);
  return base.concat([
    { role: 'assistant', content: JSON.stringify(prev) },
    {
      role: 'user',
      content: `上面这份 JSON 有 ${issues.length} 处不合格，请只修正这些问题后重新输出完整 JSON：\n` +
        issues.map((s, i) => `${i + 1}. ${s}`).join('\n')
    }
  ]);
}

function validate(plan, rawSections, fullText) {
  const issues = [];
  if (!plan || typeof plan !== 'object') { issues.push('输出不是一个 JSON 对象'); return issues; }
  if (!Array.isArray(plan.sections) || !plan.sections.length) { issues.push('缺少 sections 数组'); return issues; }

  const pool = new Map();
  rawSections.forEach((sec) => {
    const key = String(sec.no || '').trim() + '|' + String(sec.name || '').trim();
    pool.set(key, sec);
    if (String(sec.no || '').trim()) pool.set('no:' + String(sec.no).trim(), sec);
  });

  plan.sections.forEach((s, i) => {
    const no = String(s.no || '').trim();
    const name = String(s.name || '').trim();
    const sec = pool.get(no + '|' + name) || (no ? pool.get('no:' + no) : null);
    if (!sec) { issues.push(`第 ${i + 1} 段的 no/name（${no} ${name}）在母本里找不到，请照抄输入的段落`) ; return; }
    if (FREQS.indexOf(s.freq) < 0) issues.push(`「${name}」的 freq 必须是 high / mid / fixed 之一`);
    const src = sec.lines.join('\n');
    const blocks = Array.isArray(s.blocks) ? s.blocks : [];
    if (!blocks.length && src.trim()) issues.push(`「${name}」有正文但 blocks 是空的，请拆出组件`);
    blocks.forEach((b, j) => {
      if (COMPONENT_KEYS.indexOf(String(b.tpl || '')) < 0) issues.push(`「${name}」第 ${j + 1} 块的 tpl「${b.tpl}」不在组件菜单里`);
      const hasD = hasData(b);
      if (!String(b.text || '').trim() && !hasD) issues.push(`「${name}」第 ${j + 1} 块的 text 和 data 都是空的`);
      const nums = digitsOf(String(b.text || ''));
      if (hasD) walkNumbers(b.data, nums);
      const missing = numbersMissing(nums, src + '\n' + fullText);
      if (missing.length) issues.push(`「${name}」第 ${j + 1} 块出现了原文没有的数字：${missing.slice(0, 4).join('、')}`);
    });
    if (isRiskSection(sec)) {
      if (s.freq !== 'fixed') issues.push(`「${name}」是风险/免责段，freq 必须是 fixed`);
      const joined = normalizeText(blocks.map((b) => b.text).join(''));
      const srcNorm = normalizeText(src);
      const srcLoose = normalizeText(stripLabels(src));
      if (joined && srcNorm.indexOf(joined) < 0 && srcLoose.indexOf(joined) < 0) {
        const lost = blocks.filter((b) => srcLoose.indexOf(normalizeText(b.text)) < 0);
        const hint = lost.length
          ? `（这几块在原文里找不到：「${String(lost[0].text).slice(0, 24)}…」）`
          : '（顺序或拼接方式与原文不一致，请按原文顺序原样拆块）';
        issues.push(`「${name}」是风险段，文字必须与原文逐字一致${hint}`);
      }
    } else {
      const covSrc = stripLabels(dropImageText(src));
      const cov = coverageLoss(covSrc, blocks.map((b) => b.text).join(''));
      if (cov.ratio > 0.2) {
        issues.push(`「${name}」有 ${Math.round(cov.ratio * 100)}% 的原文没有落到组件里，例如「${String(cov.lost[0]).slice(0, 26)}…」，请把成段正文补回 text-body`);
      }
      const srcParas = paraCount(covSrc);
      const bodies = blocks.filter((b) => String(b.tpl) === 'text-body').length;
      if (srcParas >= 1 && bodies === 0) {
        issues.push(`「${name}」有 ${srcParas} 段成段正文，却一块 text-body 都没有，请把成段正文放进 text-body（图片说明不能代替正文）`);
      }
    }
  });

  const covered = new Set(plan.sections.map((s) => String(s.no || '').trim()));
  rawSections.forEach((sec) => {
    if (!String(sec.lines.join('').trim())) return;
    if (!covered.has(String(sec.no || '').trim())) issues.push(`漏掉了「${sec.no} ${sec.name}」，请补上`);
  });

  return issues;
}

function kindOf(tpl) {
  return /^heading/.test(tpl) ? 'h' : 'p';
}

function rebuildBuckets(sections) {
  const buckets = { high: [], mid: [], fixed: [] };
  sections.forEach((sec) => {
    (sec.blocks || []).forEach((b) => {
      const freq = FREQS.indexOf(sec.freq) >= 0 ? sec.freq : 'mid';
      buckets[freq].push({
        no: sec.no,
        section: sec.name,
        freq,
        reason: sec.reason || '',
        kind: b.kind || 'p',
        tpl: b.tpl || '',
        text: b.text,
        data: b.data || null
      });
    });
  });
  return buckets;
}

function hasData(b) {
  return !!b && !!b.data && typeof b.data === 'object' && !Array.isArray(b.data);
}

function normHead(s) {
  return String(s || '').replace(/[\s，,。.：:；;、\-—–~“”"'「」『』【】()（）·]/g, '');
}

function dedupeHeadings(blocks, secName) {
  const titles = blocks
    .filter((b) => b.data && b.data.title)
    .map((b) => normHead(b.data.title))
    .filter(Boolean);
  const secN = normHead(secName);
  const keptHeads = [];
  let kept = 0;
  const out = [];
  blocks.forEach((b) => {
    if (b.kind === 'h') {
      const n = normHead(b.text);
      if (!n) return;
      const dupTitle = titles.some((t) => t === n || t.indexOf(n) >= 0 || n.indexOf(t) >= 0);
      const dupSec = !!secN && (secN === n || secN.indexOf(n) >= 0);
      const dupPrev = keptHeads.some((h) => h === n || h.indexOf(n) >= 0 || n.indexOf(h) >= 0);
      if ((dupTitle || dupSec || dupPrev) && kept > 0) return;
      keptHeads.push(n);
      kept++;
    }
    out.push(b);
  });
  return out.length ? out : blocks;
}

function merge(base, plan) {
  const aiMap = new Map();
  (plan.sections || []).forEach((s) => {
    const no = String(s.no || '').trim();
    if (!no) return;
    aiMap.set(no, s);
  });

  const sections = base.sections.map((sec) => {
    const ai = aiMap.get(String(sec.no || '').trim());
    if (!ai) return sec;
    const blocks = dedupeHeadings((ai.blocks || [])
      .filter((b) => String(b.text || '').trim() || hasData(b))
      .map((b) => {
        const one = { kind: kindOf(b.tpl), tpl: b.tpl, text: String(b.text || '').trim() };
        if (hasData(b)) one.data = b.data;
        return one;
      }), sec.name);
    if (!blocks.length) return sec;
    return {
      no: sec.no,
      name: sec.name,
      freq: FREQS.indexOf(ai.freq) >= 0 ? ai.freq : sec.freq,
      reason: String(ai.reason || '').trim(),
      blocks
    };
  });

  const buckets = rebuildBuckets(sections);
  const count = (k) => buckets[k].length;
  return {
    ok: true,
    mode: 'ai',
    fileName: base.fileName,
    title: String(plan.title || base.title || '未命名母本'),
    sections,
    skipped: base.skipped,
    buckets,
    counts: { high: count('high'), mid: count('mid'), fixed: count('fixed') },
    warns: (base.warns || []).concat(Array.isArray(plan.warns) ? plan.warns.map(String) : [])
  };
}

function nonJsonMessages(raw, rawSections, title) {
  const base = buildMessages(rawSections, title);
  return base.concat([
    { role: 'assistant', content: String(raw || '').slice(0, 800) },
    { role: 'user', content: '上面这段不是合法 JSON。请重新输出：只输出一个 JSON 对象，不要任何解释、不要 markdown 代码块。' }
  ]);
}

async function parseWithAi({ text, fileName, call, slots }) {
  if (Array.isArray(slots) && slots.length) {
    return matchSlots({ text, fileName, call, slots });
  }
  const base = MDM.parse(text, fileName);
  const split = MDM.splitSections(text);
  const rawSections = split.sections.filter((sec) => !isNoteSection(sec) && String(sec.lines.join('').trim()));
  if (!rawSections.length) {
    base.mode = 'rule';
    base.warns = (base.warns || []).concat('母本里没有可解析的正文段落');
    return base;
  }

  let messages = buildMessages(rawSections, split.title);
  let plan = null;
  let issues = [];
  let repairs = 0;
  let lastRaw = '';

  while (repairs <= MAX_REPAIR) {
    const content = await call(messages, repairs === 0 ? 0.2 : 0.1);
    lastRaw = String(content || '');
    let parsed = null;
    try {
      parsed = JSON.parse(stripFence(lastRaw));
    } catch (e) {
      parsed = null;
    }
    if (!parsed) {
      issues = ['输出不是合法 JSON'];
      if (repairs === MAX_REPAIR) break;
      repairs++;
      messages = nonJsonMessages(lastRaw, rawSections, split.title);
      continue;
    }
    plan = parsed;
    issues = validate(plan, rawSections, text);
    if (!issues.length) break;
    console.warn('[push/md-ai] 第 ' + (repairs + 1) + ' 次校验未过：' + issues.slice(0, 5).join('；'));
    if (repairs === MAX_REPAIR) break;
    repairs++;
    messages = repairMessages(plan, issues, rawSections, split.title);
  }

  if (!plan || issues.length) {
    const why = issues.slice(0, 3).join('；') || '模型没有返回可用的 JSON';
    throw new Error('模型输出连续 ' + (repairs + 1) + ' 次未通过校验：' + why + '｜原始输出片段：' + lastRaw.slice(0, 120));
  }

  const merged = merge(base, plan);
  merged.ai = { model: '', repairs, issues: [] };
  return merged;
}

/* ============================ 槽位驱动匹配 ============================
 * 方向与「拆分素材」相反：槽位是主人，母本是被检索的内容池。
 * 逐个槽位判断「我要的东西母本里有没有」，命中就填，没命中就标未匹配。
 * 同一条母本内容可以同时命中多个槽位，不做互斥分配。
 */

function slotSystemPrompt(slots) {
  return [
    '你是投教长图的楼层编排器。任务不是把母本拆成素材，而是「拿着右侧给定的空白楼层槽位，逐个去母本里找能装进这层楼的内容」。',
    '',
    '【楼层与块】',
    '1. 每个槽位是一整层楼，不是零碎组件。槽位里的 blocks 数组，就是这层楼从上到下排的块；k 是块的定位键，必须原样照抄。',
    '2. 先按这一层的 want 判断整层母本里有没有；命中就按 blocks 顺序逐块填，每块只放这一块该有的内容。',
    '3. 某一层里个别块母本确实没给（例如图有、来源行没写），就少输出这一块，其余块照填；一块都填不出来，整层标 matched:false。',
    '4. 同一层里可能出现两个同类块（例如两个 source-s、两个图表），必须按各自 want 分别判断分别填，不许把同一段内容抄进两个块。',
    '5. 不同楼层之间不做互斥分配：同一条母本内容可以同时命中多个楼层的块（例如「归母净利润 5303 亿元」既能进三圆卡也能进柱状图）。',
    '6. 不许为了「让楼层有点东西」而硬凑：母本没写的、没给的，一律不填。',
    '',
    '【绝对不可以做】',
    '1. 不得新增、修改、换算、四舍五入任何数字；content 里出现的每个数字都必须能在母本原文里原样找到。',
    '2. 不得改写措辞、不得润色、不得补充原文没有的信息；只允许合并被硬换行拆开的同一句话。',
    '3. 标了 fixed 的楼层或块（数据来源行、风险提示、固定原图）必须逐字照抄原文，不许删字、不许合并两段。',
    '4. 不得把表格、代码块、HTML、图片 Markdown 语法塞进 text；图片地址只能写在 image-free 块的 src。',
    '5. 不要输出 markdown 代码块，不要解释，只输出 JSON。',
    '',
    '【块的 JSON 形状】',
    '- heading-xl / heading-l / text-body / source-s：{"text":"…"}，heading-l 另可带 "kicker"；',
    '- kpi-circle-3：{"items":[{"v":"数值","u":"单位","l":"标签"}]}，固定 3 项，v 只写数字本体；',
    '- kpi-bar-3：{"items":[{"l":"名称","v":"数值","u":"单位"}]}，固定 3 项；',
    '- kpi-stat-1：{"v":"数值","u":"单位","l":"说明"}；',
    '- list-kv：{"rows":[{"k":"名称","v":"数值"}]}；',
    '- formula-3：{"formula":"公式行","items":[{"k":"标记","t":"标题","d":"说明"}]}；',
    '- chart-bar / chart-line：{"title":"图标题","unit":"单位","series":["系列名"],"rows":[{"name":"分类","values":[纯数字],"note":"柱下小字，可空"}],"horizontal":0}；values 一律纯数字，单位只写在顶层 unit；',
    '- chart-donut：{"title":"中证500|行业分布","rows":[{"name":"分段名","value":纯数字}],"callouts":[{"side":"left","t":"标题","s":"副标题","d":"举例"}]}；title 可写竖线做双色；callouts 可空，最多左右各一张；',
    '- chart-radar：{"title":"图标题","dims":"维度一/维度二/维度三","rows":[{"name":"序列名","value":"80/70/90"}]}；',
    '- table-ck：{"title":"表标题，可空","head":"指标|列一|列二","rows":[{"k":"行名","vals":["值1","值2"]}],"note":"口径说明，每行一条"}；head 首段是行名列，vals 个数必须等于 head 里去点首列后的列数，逐格照抄母本文字，不许编数字；',
    '- image-free：{"src":"图片地址","alt":"图片描述"}，母本没给图片地址就少输出这一块。',
    '',
    '【楼层清单】每层的 blocks 里都写了该块的 k、tpl 与形状提示：',
    JSON.stringify(slots),
    '',
    '【输出 JSON】只输出一个对象：',
    '{"title":"母本标题","slots":[{"id":"原样照抄楼层 id","matched":true,"blocks":[{"k":"原样照抄块 k","content":{}}],"sourceQuote":"母本里对应的原文片段","reason":"命中理由；未命中时写清母本缺什么"}],"warns":["需要人工处理的问题"]}',
    'slots 必须覆盖清单里每一个 id，一个都不能少；未命中的写 {"id":"…","matched":false,"reason":"母本无…"}，不要带 blocks。blocks 里只放真正填上的块，k 必须原样照抄清单里的 k。'
  ].join('\n');
}

function buildSlotMessages(text, title, slots) {
  return [
    { role: 'system', content: slotSystemPrompt(slots) },
    { role: 'user', content: `【母本标题】${title || '未命名母本'}\n\n【母本全文】\n${text}` }
  ];
}

function collectStrings(v, out) {
  if (v == null) return out;
  if (typeof v === 'string') { if (v.trim()) out.push(v); return out; }
  if (typeof v === 'number') { out.push(String(v)); return out; }
  if (Array.isArray(v)) { v.forEach((x) => collectStrings(x, out)); return out; }
  if (typeof v === 'object') { Object.keys(v).forEach((k) => collectStrings(v[k], out)); return out; }
  return out;
}

function toNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const n = parseFloat(String(v == null ? '' : v).replace(/,/g, ''));
  return isFinite(n) ? n : null;
}

function slotShapeIssue(tpl, c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return 'content 必须是对象';
  const txt = (x) => String(x == null ? '' : x).trim();

  if (tpl === 'heading-xl' || tpl === 'heading-l' || tpl === 'text-body' || tpl === 'source-s') {
    return txt(c.text) ? '' : 'text 不能为空';
  }
  if (tpl === 'kpi-stat-1') {
    if (!txt(c.v)) return 'v 不能为空';
    return '';
  }
  if (tpl === 'kpi-circle-3' || tpl === 'kpi-bar-3') {
    if (!Array.isArray(c.items) || c.items.length !== 3) return 'items 必须正好 3 项';
    for (let i = 0; i < 3; i++) {
      const it = c.items[i] || {};
      if (!txt(it.v)) return `items[${i}].v 不能为空`;
      if (!txt(it.l)) return `items[${i}].l 不能为空`;
    }
    return '';
  }
  if (tpl === 'list-kv') {
    if (!Array.isArray(c.rows) || !c.rows.length) return 'rows 必须是非空数组';
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i] || {};
      if (!txt(r.k)) return `rows[${i}].k 不能为空`;
      if (!txt(r.v)) return `rows[${i}].v 不能为空`;
    }
    return '';
  }
  if (tpl === 'formula-3') {
    if (!txt(c.formula)) return 'formula 不能为空';
    if (!Array.isArray(c.items) || !c.items.length) return 'items 必须是非空数组';
    for (let i = 0; i < c.items.length; i++) {
      const it = c.items[i] || {};
      if (!txt(it.t)) return `items[${i}].t 不能为空`;
    }
    return '';
  }
  if (tpl === 'chart-bar' || tpl === 'chart-line') {
    if (!Array.isArray(c.series) || !c.series.length) return 'series 必须是非空数组';
    if (!Array.isArray(c.rows) || !c.rows.length) return 'rows 必须是非空数组';
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i] || {};
      if (!txt(r.name)) return `rows[${i}].name 不能为空`;
      if (!Array.isArray(r.values) || !r.values.length) return `rows[${i}].values 必须是非空数组`;
      if (r.values.length !== c.series.length) return `rows[${i}].values 个数应等于 series 的 ${c.series.length} 个`;
      for (const v of r.values) if (toNum(v) === null) return `rows[${i}].values 必须是纯数字，不许带单位或百分号`;
    }
    return '';
  }
  if (tpl === 'chart-donut') {
    if (!Array.isArray(c.rows) || !c.rows.length) return 'rows 必须是非空数组';
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i] || {};
      if (!txt(r.name)) return `rows[${i}].name 不能为空`;
      if (toNum(r.value) === null) return `rows[${i}].value 必须是纯数字`;
    }
    return '';
  }
  if (tpl === 'chart-radar') {
    if (!txt(c.dims)) return 'dims 不能为空';
    if (!Array.isArray(c.rows) || !c.rows.length) return 'rows 必须是非空数组';
    const n = txt(c.dims).split('/').length;
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i] || {};
      if (!txt(r.name)) return `rows[${i}].name 不能为空`;
      if (!txt(r.value)) return `rows[${i}].value 不能为空`;
      if (txt(r.value).split('/').length !== n) return `rows[${i}].value 的分段数应等于 dims 的 ${n} 个`;
    }
    return '';
  }
  if (tpl === 'table-ck') {
    const head = txt(c.head).split('|').map((s) => s.trim()).filter(Boolean);
    if (head.length < 2) return 'head 至少要有「行名|列1」两段，用竖线分隔';
    if (!Array.isArray(c.rows) || !c.rows.length) return 'rows 必须是非空数组';
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i] || {};
      if (!txt(r.k)) return `rows[${i}].k 不能为空`;
      if (!Array.isArray(r.vals) || r.vals.length !== head.length - 1) {
        return `rows[${i}].vals 个数应等于 head 的 ${head.length - 1} 个数据列`;
      }
      if (r.vals.some((v) => !txt(v))) return `rows[${i}].vals 不能有空值`;
    }
    return '';
  }
  if (tpl === 'image-free') {
    if (!txt(c.src)) return 'src 不能为空（母本没给图片地址就标 matched:false）';
    return '';
  }
  return '';
}

function slotBlocksIssue(def, blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return 'matched:true 时必须给出非空的 blocks 数组';
  const spec = {};
  (def.blocks || []).forEach((b) => { spec[b.k] = b; });
  const used = new Set();
  for (let i = 0; i < blocks.length; i++) {
    const it = blocks[i] || {};
    const k = String(it.k == null ? '' : it.k).trim();
    if (!k) return `blocks[${i}] 缺少 k`;
    if (!spec[k]) return `blocks[${i}].k「${k}」不在这层楼的块清单里，请原样照抄`;
    if (used.has(k)) return `块「${k}」出现了两次，每块只能填一次`;
    used.add(k);
    const shape = slotShapeIssue(spec[k].tpl, it.content);
    if (shape) return `块「${k}」的 content 不合格：${shape}`;
  }
  return '';
}

function normalizeSlotBlocks(def, blocks) {
  const spec = {};
  (def.blocks || []).forEach((b) => { spec[b.k] = b; });
  return (Array.isArray(blocks) ? blocks : [])
    .filter((it) => it && spec[String(it.k == null ? '' : it.k).trim()])
    .map((it) => {
      const k = String(it.k).trim();
      return { k: k, tpl: spec[k].tpl, content: normalizeSlotContent(spec[k].tpl, it.content) };
    });
}

function normalizeSlotContent(tpl, c) {
  const o = JSON.parse(JSON.stringify(c || {}));
  if (tpl === 'chart-bar' || tpl === 'chart-line') {
    if (!Array.isArray(o.series) || !o.series.length) o.series = ['系列一'];
    o.rows = (Array.isArray(o.rows) ? o.rows : []).map((r) => {
      const one = Object.assign({}, r);
      one.values = (Array.isArray(r && r.values) ? r.values : []).map((v) => {
        const n = toNum(v);
        return n === null ? 0 : n;
      });
      return one;
    });
    o.h = Number(o.h) || (tpl === 'chart-line' ? 420 : ((Array.isArray(o.series) && o.series.length > 1) ? 560 : (o.horizontal ? 520 : 440)));
  } else if (tpl === 'chart-donut') {
    o.rows = (Array.isArray(o.rows) ? o.rows : []).map((r) => {
      const n = toNum(r && r.value);
      return { name: String((r && r.name) || ''), value: n === null ? 0 : n };
    });
    o.callouts = (Array.isArray(o.callouts) ? o.callouts : [])
      .map((x) => ({
        side: /^r/i.test(String((x && x.side) || '')) ? 'right' : 'left',
        t: String((x && x.t) || '').trim(),
        s: String((x && x.s) || '').trim(),
        d: String((x && x.d) || '').trim()
      }))
      .filter((x) => x.t || x.s || x.d)
      .slice(0, 2);
    o.h = Number(o.h) || 520;
  } else if (tpl === 'chart-radar') {
    o.h = Number(o.h) || 560;
  } else if (tpl === 'table-ck') {
    const head = String(o.head || '').split('|').map((s) => s.trim()).filter(Boolean);
    o.head = (head.length >= 2 ? head : ['指标', '数值']).join('|');
    const need = (head.length >= 2 ? head.length : 2) - 1;
    o.rows = (Array.isArray(o.rows) ? o.rows : []).map((r) => {
      const vals = (Array.isArray(r && r.vals) ? r.vals : []).map((v) => String(v == null ? '' : v).trim());
      while (vals.length < need) vals.push('—');
      return { k: String((r && r.k) || ''), vals: vals.slice(0, need) };
    });
    o.note = String(o.note || '');
  }
  return o;
}

function validateSlots(plan, fullText, slotList) {
  if (!plan || typeof plan !== 'object') return ['输出不是一个 JSON 对象'];
  if (!Array.isArray(plan.slots)) return ['缺少 slots 数组'];

  const issues = [];
  const byId = new Map();
  slotList.forEach((s) => byId.set(s.id, s));
  const seen = new Set();
  const normSrc = normalizeText(stripLabels(fullText));
  const looseSrc = clauseCore(fullText);

  plan.slots.forEach((s, i) => {
    const id = String((s && s.id) || '').trim();
    if (!id) { issues.push(`第 ${i + 1} 条结果没有 id`); return; }
    if (!byId.has(id)) { issues.push(`槽位 id「${id}」不在清单里，请原样照抄清单 id`); return; }
    if (seen.has(id)) { issues.push(`槽位「${id}」出现了两次，每个槽位只能有一条结果`); return; }
    seen.add(id);

    const def = byId.get(id);
    const label = def.name || id;

    if (s.matched === true) {
      const shape = slotBlocksIssue(def, s.blocks);
      if (shape) { issues.push(`「${label}」标了已匹配，但 blocks 不合格：${shape}`); return; }
      const nums = [];
      s.blocks.forEach((it) => walkNumbers(it.content, nums));
      const missing = numbersMissing(nums, fullText);
      if (missing.length) {
        issues.push(`「${label}」的 content 出现了母本里没有的数字：${missing.slice(0, 4).join('、')}，请照抄原文`);
      }
      const spec = {};
      (def.blocks || []).forEach((b) => { spec[b.k] = b; });
      const bad = [];
      s.blocks.forEach((it) => {
        const sp = spec[String(it.k == null ? '' : it.k).trim()];
        if (!def.fixed && !(sp && sp.fixed)) return;
        collectStrings(it.content, []).forEach((str) => {
          if (normSrc.indexOf(normalizeText(stripLabels(str))) >= 0) return;
          const core = clauseCore(str);
          if (core && looseSrc.indexOf(core) >= 0) return;
          bad.push(str);
        });
      });
      if (bad.length) {
        issues.push(`「${label}」是固定内容，必须逐字照抄，这句母本里找不到：「${String(bad[0]).slice(0, 24)}…」`);
      }
    } else if (s.matched === false) {
      if (!String(s.reason || '').trim()) issues.push(`「${label}」标了未匹配，必须写清 reason（母本缺什么），不许留空`);
    } else {
      issues.push(`「${label}」的 matched 必须是 true 或 false`);
    }
  });

  slotList.forEach((s) => {
    if (!seen.has(s.id)) issues.push(`漏掉了槽位「${s.name || s.id}」，每个槽位都要给一条结果（没内容就标 matched:false）`);
  });

  return issues;
}

async function matchSlots({ text, fileName, call, slots, maxRepair }) {
  const MAXR = Number(maxRepair) >= 0 ? Number(maxRepair) : MAX_REPAIR;
  const slotList = slots.map((s) => ({
    id: String(s.id),
    name: String(s.name || s.id),
    section: s.section == null ? '' : s.section,
    freq: FREQS.indexOf(s.freq) >= 0 ? s.freq : 'mid',
    preset: String(s.preset || 'blank'),
    fixed: !!s.fixed,
    want: String(s.want || ''),
    blocks: (Array.isArray(s.blocks) ? s.blocks : []).map((b) => ({
      k: String(b.k || ''),
      tpl: String(b.tpl || 'text-body'),
      fixed: !!b.fixed,
      want: String(b.want || ''),
      schemaHint: String(b.schemaHint || '')
    }))
  }));

  const split = MDM.splitSections(text);
  const title = String(split.title || '');

  let messages = buildSlotMessages(text, title, slotList);
  let plan = null;
  let issues = [];
  let repairs = 0;
  let lastRaw = '';

  while (repairs <= MAXR) {
    const content = await call(messages, repairs === 0 ? 0.2 : 0.1);
    lastRaw = String(content || '');
    let parsed = null;
    try { parsed = JSON.parse(stripFence(lastRaw)); } catch (e) { parsed = null; }

    if (!parsed) {
      issues = ['输出不是合法 JSON'];
      if (repairs === MAXR) break;
      repairs++;
      messages = buildSlotMessages(text, title, slotList).concat([
        { role: 'assistant', content: lastRaw.slice(0, 800) },
        { role: 'user', content: '上面这段不是合法 JSON。请重新输出：只输出一个 JSON 对象，不要任何解释、不要 markdown 代码块。' }
      ]);
      continue;
    }

    plan = parsed;
    issues = validateSlots(plan, text, slotList);
    if (!issues.length) break;
    console.warn('[push/md-ai] 槽位校验第 ' + (repairs + 1) + ' 次未过：' + issues.slice(0, 5).join('；'));
    if (repairs === MAXR) break;
    repairs++;
    messages = buildSlotMessages(text, title, slotList).concat([
      { role: 'assistant', content: JSON.stringify(plan) },
      {
        role: 'user',
        content: `上面这份 JSON 有 ${issues.length} 处不合格，请只修正这些问题后重新输出完整 JSON：\n` +
          issues.map((s, i) => `${i + 1}. ${s}`).join('\n')
      }
    ]);
  }

  if (!plan || issues.length) {
    const why = issues.slice(0, 3).join('；') || '模型没有返回可用的 JSON';
    throw new Error('模型输出连续 ' + (repairs + 1) + ' 次未通过校验：' + why + '｜原始输出片段：' + lastRaw.slice(0, 120));
  }

  const got = new Map();
  (plan.slots || []).forEach((s) => {
    const id = String((s && s.id) || '').trim();
    if (!got.has(id)) got.set(id, s);
  });

  const out = slotList.map((def) => {
    const r = got.get(def.id) || {};
    const blocks = normalizeSlotBlocks(def, r.blocks);
    const matched = r.matched === true && blocks.length > 0 && !slotBlocksIssue(def, r.blocks);
    return {
      id: def.id,
      name: def.name,
      section: def.section,
      freq: def.freq,
      preset: def.preset,
      fixed: def.fixed,
      matched,
      total: def.blocks.length,
      filled: matched ? blocks.length : 0,
      blocks: matched ? blocks : [],
      reason: String(r.reason || '').trim(),
      sourceQuote: String(r.sourceQuote || '').trim()
    };
  });

  const matchedCount = out.filter((s) => s.matched).length;
  return {
    ok: true,
    mode: 'ai',
    fileName: fileName || '',
    title: String(plan.title || title || '未命名母本'),
    slotted: true,
    slots: out,
    counts: { matched: matchedCount, unmatched: out.length - matchedCount, total: out.length },
    skipped: [],
    ai: { model: '', repairs, issues: [] },
    warns: Array.isArray(plan.warns) ? plan.warns.map(String) : []
  };
}

function stripFence(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return t;
}

module.exports = { parseWithAi, matchSlots, validate, validateSlots, COMPONENT_MENU, COMPONENT_KEYS, FREQ_NAME };
