// 图表判定链路校验：AI 上报 → 用户定夺 → 注入提示词，以及引擎缺失时「不画假图」。
//
// 为什么需要它：用户定的口径是「图表本体永远优先走图表引擎，画不出来就停下来问，
// 不许自己画一张改不了数据的假图」。这条链路有三处容易悄悄走偏：
//   1. AI 上报的 VERDICT 行解析 —— 格式稍有偏差就全丢，丢了下游就变成 AI 自己决定。
//   2. 该问的块（downgrade / unsupported / nodata / unsure）漏问，或不该问的（engine / svg）乱问。
//   3. 内核的 paintChartElLegacy 以前会在引擎缺失时自动手绘一张假饼图 ——
//      那张图看着像，但数据改不了、绑不了 Wind，标签排版 / 避让 / 拖拽一条都不生效。
//
// 跑法：node scripts/verify-chart-verdicts.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const STUDIO_SRC = path.join(ROOT, 'public', 'complib-studio.js');
const KERNEL_SRC = path.join(ROOT, 'public', 'free-replica.js');
const ECHARTS = path.join(ROOT, 'public', 'vendor', 'echarts.min.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass += 1; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); }
  else { fail += 1; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
};

/* ───────────── 第一部分：VERDICT 解析与决策注入 ───────────── */

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' });
const win = dom.window;
global.window = win;
global.document = win.document;
global.navigator = win.navigator;
global.SVGElement = win.SVGElement;
global.HTMLElement = win.HTMLElement;
global.Element = win.Element;
global.Node = win.Node;
global.getComputedStyle = win.getComputedStyle;
global.DOMParser = win.DOMParser;
global.XMLSerializer = win.XMLSerializer;
global.Image = win.Image;
global.requestAnimationFrame = win.requestAnimationFrame || ((f) => setTimeout(f, 16));
win.HTMLCanvasElement.prototype.getContext = function () {
  const n = () => {};
  return {
    measureText(t) {
      const s = String(t == null ? '' : t);
      let x = 0;
      for (let i = 0; i < s.length; i += 1) x += s.charCodeAt(i) > 255 ? 12 : 7;
      return { width: x };
    },
    save: n, restore: n, beginPath: n, closePath: n, moveTo: n, lineTo: n, fill: n, stroke: n,
    fillRect: n, clearRect: n, rect: n, translate: n, scale: n, setTransform: n, drawImage: n,
    fillText: n, strokeText: n, arc: n, clip: n, setLineDash: n, bezierCurveTo: n, quadraticCurveTo: n,
    createLinearGradient() { return { addColorStop: n }; },
    getImageData() { return { data: new Uint8ClampedArray(4) }; },
    putImageData: n
  };
};

/* complib-studio.js 是 IIFE，函数不导出；按名字把需要的几个抠出来跑（边界靠花括号配平） */
function grab(src, name) {
  const i = src.indexOf('  function ' + name + '(');
  if (i < 0) throw new Error('complib-studio.js 里找不到: ' + name);
  let d = 0;
  let started = false;
  let j = i;
  for (; j < src.length; j += 1) {
    const ch = src[j];
    if (ch === '{') { d += 1; started = true; } else if (ch === '}') { d -= 1; }
    if (started && d === 0) { j += 1; break; }
  }
  return src.slice(i, j);
}

const studioSrc = fs.readFileSync(STUDIO_SRC, 'utf8');
const preamble = `
var FR_VERDICTS = ${JSON.stringify(['engine', 'downgrade', 'unsupported', 'nodata', 'unsure', 'svg'])};
var FR_ASK = ${JSON.stringify({ downgrade: 1, unsupported: 1, nodata: 1, unsure: 1 })};
var FR_VERDICT_LABEL = ${JSON.stringify({
  engine: '引擎能做', downgrade: '需要降维', unsupported: '引擎做不了',
  nodata: '读不出数据', unsure: 'AI 拿不准', svg: '非图表'
})};
function h(tag, cls, txt){ var n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; }
function btn(cls, txt, fn){ var b = h('button', cls, txt); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
`;
vm.runInThisContext(
  preamble +
  grab(studioSrc, 'frElementBrief') + '\n' +
  grab(studioSrc, 'parseChartVerdicts') + '\n' +
  grab(studioSrc, 'frDecisionBlock') + '\n' +
  'global.__T = { parseChartVerdicts: parseChartVerdicts, frDecisionBlock: frDecisionBlock };',
  { filename: 'complib-studio-extract.js' }
);
const T = global.__T;

console.log('=== A. 解析 AI 上报的 VERDICT 行 ===');
const analysis = [
  '一、版式：上下两个区块。',
  '二、元素清单：',
  '  [1] 容器｜上部｜0,0,1080,300｜#FFFFFF｜',
  '  [2] 图表｜上部｜60,40,560,340｜#7C5CD6｜',
  '  [3] 文字｜上部｜700,60,300,40｜#1F2329｜权重分布',
  '  [4] 图表｜下部｜60,380,520,300｜#E4473B｜',
  '  [5] 形状｜下部｜620,380,400,300｜#F0A02A｜',
  '  [6] 图表｜下部｜60,700,520,300｜#3FA97A｜',
  '  [7] 图表｜下部｜620,700,400,300｜#12A5B8｜',
  '三、配色与字体：主色 #2F66F5。',
  '五、图表判定：',
  'VERDICT|2|engine|标准环形图，引擎直接画',
  'VERDICT|4|downgrade|原图是 3D 饼图带厚度，可退化成 2D 饼图',
  'VERDICT|5|svg|流程图示意，不是统计图表',
  'VERDICT|6|unsupported|原图是带插画的定制图形，引擎没有对应图型',
  'VERDICT|7|nodata|原图只有形状没有标注数值，读不出数据',
  'VERDICT|8|unsure|看着像漏斗但没有数值标注，也可能是示意图'
].join('\n');

const V = T.parseChartVerdicts(analysis);
check('解析出 6 条', V.length === 6, '实际 ' + V.length);
check('编号顺序保持', V.map((x) => x.no).join(',') === '2,4,5,6,7,8', V.map((x) => x.no).join(','));
check('engine 不问', V.find((x) => x.no === '2').ask === false);
check('svg 不问', V.find((x) => x.no === '5').ask === false);
check('downgrade 要问', V.find((x) => x.no === '4').ask === true);
check('unsupported 要问', V.find((x) => x.no === '6').ask === true);
check('nodata 要问', V.find((x) => x.no === '7').ask === true);
check('unsure 要问', V.find((x) => x.no === '8').ask === true);
check('说明文字保留', /3D 饼图/.test(V.find((x) => x.no === '4').why), V.find((x) => x.no === '4').why);
check('元素摘要带类型', /图表/.test(V.find((x) => x.no === '4').brief), V.find((x) => x.no === '4').brief);
check('元素摘要带位置', /60,380/.test(V.find((x) => x.no === '4').brief), V.find((x) => x.no === '4').brief);

console.log('\n=== B. 该问的有哪几块 ===');
const toAsk = V.filter((x) => x.ask);
check('4 块要问', toAsk.length === 4, '实际 ' + toAsk.length);
check('编号为 4,6,7,8', toAsk.map((x) => x.no).join(',') === '4,6,7,8', toAsk.map((x) => x.no).join(','));

console.log('\n=== C. 用户决策注入生成提示词 ===');
const decisions = { 4: 'engine', 6: 'svg', 7: 'svg', 8: 'engine' };
const blk = T.frDecisionBlock(decisions, V);
check('生成 4 条约束', (blk.match(/元素 #/g) || []).length === 4, '实际 ' + (blk.match(/元素 #/g) || []).length);
check('4 号选了强制引擎', /元素 #4[\s\S]*?强制用引擎/.test(blk));
check('4 号禁止手绘', /元素 #4[\s\S]*?绝不许手绘/.test(blk));
check('6 号选了 SVG', /元素 #6[\s\S]*?改成 SVG/.test(blk));
check('6 号禁止写 data-chart', /元素 #6[\s\S]*?不要写 data-chart/.test(blk));
check('8 号拿不准也照选', /元素 #8[\s\S]*?强制用引擎/.test(blk));
check('标明优先级最高', /优先级最高/.test(blk));
check('其余一律数据化', /其余图形一律按 \(a\) 数据化/.test(blk));

console.log('\n=== D. 解析边界 ===');
check('无判定返回空数组', T.parseChartVerdicts('什么判定都没有').length === 0);
check('无决策返回空串', T.frDecisionBlock({}, []) === '');
check('未知结论被丢弃', T.parseChartVerdicts('VERDICT|2|whatever|说明').length === 0);
check('重复编号只留一条', T.parseChartVerdicts('VERDICT|2|engine|a\nVERDICT|2|svg|b').length === 1);
check('带列表符号也能解析', T.parseChartVerdicts('- VERDICT|9|unsure|带符号').length === 1);
check('说明里含竖线不丢', /a\|b/.test(T.parseChartVerdicts('VERDICT|9|unsure|a|b')[0].why));
check('缺字段被丢弃', T.parseChartVerdicts('VERDICT|9|engine').length === 0);
check('大小写不敏感', T.parseChartVerdicts('verdict|9|ENGINE|x')[0].kind === 'engine');
check('编号找不到摘要不报错', T.parseChartVerdicts('VERDICT|99|engine|x')[0].brief === '');

/* ───────────── 第二部分：引擎缺失时不画假图 ───────────── */

const CHART = '<div data-fr-id="c1" data-role="chart" data-chart-type="doughnut" data-chart-pct="raw"' +
  ' data-chart-cats=\'["医药生物","电子","食品饮料","银行"]\'' +
  ' data-chart-series=\'[{"name":"权重","values":[63.5,11,7.2,4.1],"color":"#2F66F5"}]\'' +
  ' style="position:absolute;left:0;top:0;width:520px;height:300px"></div>';

function boot(withEngine) {
  win.echarts = withEngine ? require(ECHARTS) : undefined;
  delete win.FreeReplica;
  vm.runInThisContext(fs.readFileSync(KERNEL_SRC, 'utf8'), { filename: 'free-replica.js' });
  return win.FreeReplica;
}

function mount(html, FR) {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  let n = 0;
  let err = null;
  try { n = FR.repaintCharts(host); } catch (e) { err = e; }
  return { host, u: host.querySelector('[data-role="chart"]'), n, err };
}

console.log('\n=== E. 引擎缺失：只出提示，不画假图 ===');
{
  const FR = boot(false);
  const { u, n, err } = mount(CHART, FR);
  check('不抛异常', !err, err ? err.message : '');
  check('画不出图表', n === 0, 'n=' + n);
  check('没有任何 svg', u.querySelectorAll('svg').length === 0, 'svg 数=' + u.querySelectorAll('svg').length);
  check('没有 path 图元', u.querySelectorAll('path').length === 0, 'path 数=' + u.querySelectorAll('path').length);
  check('挂了提示层', !!u.querySelector('[data-fr-noengine]'));
  const note = u.querySelector('[data-fr-noengine]');
  check('提示写明原因', /引擎未加载/.test(note.textContent), note.textContent);
  check('提示是虚线框不是图', /dashed/.test(note.getAttribute('style')));
}

console.log('\n=== F. 用户明确要 SVG 才走手绘老路 ===');
{
  const FR = boot(false);
  const { u, err } = mount(CHART.replace('data-role="chart"', 'data-role="chart" data-chart-fallback="svg"'), FR);
  check('不抛异常', !err, err ? err.message : '');
  check('画出了手绘 svg', u.querySelectorAll('svg').length > 0, 'svg 数=' + u.querySelectorAll('svg').length);
  check('有 path 图元', u.querySelectorAll('path').length > 0, 'path 数=' + u.querySelectorAll('path').length);
  check('不挂提示层', !u.querySelector('[data-fr-noengine]'));
}

console.log('\n=== G. 引擎正常：照常画真图 ===');
{
  const FR = boot(true);
  const { u, n, err } = mount(CHART, FR);
  check('不抛异常', !err, err ? err.message : '');
  check('补画成功', n === 1, 'n=' + n);
  check('有引擎容器', !!u.querySelector('[data-fr-echarts]'));
  check('有 svg', !!u.querySelector('svg'));
  check('有扇区图元', u.querySelectorAll('svg path').length > 0, 'path 数=' + u.querySelectorAll('svg path').length);
  check('不挂提示层', !u.querySelector('[data-fr-noengine]'));
}

console.log('\n=== H. 提示层不叠加、不覆盖用户节点 ===');
{
  const FR = boot(false);
  const { u, host } = mount(CHART, FR);
  FR.repaintCharts(host);
  FR.repaintCharts(host);
  check('提示层只有 1 个', u.querySelectorAll('[data-fr-noengine]').length === 1, '实际 ' + u.querySelectorAll('[data-fr-noengine]').length);

  const FR2 = boot(false);
  const withKid = CHART.replace('</div>',
    '<div data-k="c1-center" data-role="text" style="position:absolute;left:200px;top:130px;width:120px;text-align:center">权重</div></div>');
  const r = mount(withKid, FR2);
  check('环心文字保留', !!r.u.querySelector('[data-k="c1-center"]'));
  check('提示层照挂', !!r.u.querySelector('[data-fr-noengine]'));
}

console.log('\n=== I. 引擎恢复后提示层必须撤掉（复用已有容器的场景） ===');
{
  const FR = boot(true);
  const realInit = win.echarts.init;
  let calls = 0;
  win.echarts.init = function () {
    calls += 1;
    if (calls === 1) throw new Error('首次 init 故意失败');
    return realInit.apply(this, arguments);
  };
  const host = document.createElement('div');
  host.innerHTML = CHART;
  document.body.appendChild(host);
  FR.repaintCharts(host);
  const u = host.querySelector('[data-role="chart"]');
  check('首次失败后挂了提示', !!u.querySelector('[data-fr-noengine]'));
  check('首次失败后已有容器', !!u.querySelector('[data-fr-echarts]'));
  u.setAttribute('data-fr-dirty', '1');
  FR.repaintCharts(host);
  check('恢复后提示撤掉', !u.querySelector('[data-fr-noengine]'), '残留=' + u.querySelectorAll('[data-fr-noengine]').length);
  check('恢复后画出了真图', u.querySelectorAll('[data-fr-echarts] svg path').length > 0,
    'path 数=' + u.querySelectorAll('[data-fr-echarts] svg path').length);
  win.echarts.init = realInit;
}

console.log('\n==== ' + pass + ' 通过 / ' + fail + ' 失败 ====');
process.exit(fail ? 1 : 0);
