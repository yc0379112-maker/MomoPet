// 推产品就地编辑体验校验：属性面板 + 楼层点图表进编辑器 + 标签双栏排版。
//
// 为什么需要它：这三件事都是「看起来有、实际没有」的坑，代码在、路径不通：
//   1. free-edit.js 的侧栏以前只有「图表数据」面板，选中文字时代码直接走
//      renderIdle()，所以文字只能拖、不能改字号 / 字重 / 颜色 / 对齐。
//   2. 楼层里点自由版式块的内容以前什么都不会发生，只有右上角「编辑」按钮能进。
//   3. 饼图标签交给引擎的 alignTo:'labelLine' 排，实测会把标签压进环里
//      （「电力设备及新能源」离圆心 61px 而环外半径 99px）。
// 所以这里验的是真实内核源码 + 真实 ECharts 5.5.1，不是拿文档想当然。
//
// 跑法：node scripts/verify-free-edit-ux.cjs
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const KERNEL = path.join(ROOT, 'public', 'free-replica.js');
const EDIT = path.join(ROOT, 'public', 'push', 'free-edit.js');
const PUSH_EDITOR = path.join(ROOT, 'public', 'push', 'editor.js');
const CSS = path.join(ROOT, 'public', 'push', 'push.css');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); }
  else { fail += 1; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
}

const kernelSrc = fs.readFileSync(KERNEL, 'utf8');
const editSrc = fs.readFileSync(EDIT, 'utf8');
const pushEditorSrc = fs.readFileSync(PUSH_EDITOR, 'utf8');
const cssSrc = fs.readFileSync(CSS, 'utf8');

/* ---------- A. 推产品编辑器：选中文字要有属性面板 ---------- */
console.log('=== A. 属性面板（文字 / 图形 / 位置尺寸 / 颜色 / 层级）===');
{
  const body = editSrc.slice(
    editSrc.indexOf('function render(id)'),
    editSrc.indexOf('function normHex(')
  );
  check('render 不再「没图表就 renderIdle」',
    !/if \(!got\) \{ renderIdle\(\); return; \}/.test(body),
    '旧写法会让选中文字时整栏只剩一句提示');
  check('render 先取 getProps 再取 getChart',
    /st\.ctl\.getProps\(sel\)/.test(body) && /st\.ctl\.getChart\(sel\)/.test(body));
  check('有 renderProps 函数', /function renderProps\(p\)/.test(editSrc));

  const props = editSrc.slice(
    editSrc.indexOf('function renderProps(p)'),
    editSrc.indexOf('function normHex(')
  );
  ['fontSize', 'fontWeight', 'fontFamily', 'align', 'color', 'bg', 'radius', 'strokeWidth']
    .forEach(function (k) {
      check('属性面板可改 ' + k, props.indexOf("'" + k + "'") >= 0 || props.indexOf('patch({ ' + k) >= 0);
    });
  check('文字内容可改（textarea）', /patch\(\{ text: ta\.value \}\)/.test(props));
  check('位置尺寸可改（X / Y / 宽 / 高）',
    /numCell\('X', 'x'\)/.test(props) && /numCell\('Y', 'y'\)/.test(props) &&
    /numCell\('宽', 'w'/.test(props) && /numCell\('高', 'h'/.test(props));
  check('有复制 / 上移 / 下移 / 删除',
    /st\.ctl\.duplicate\(p\.id\)/.test(props) && /st\.ctl\.order\(p\.id, -1\)/.test(props) &&
    /st\.ctl\.order\(p\.id, 1\)/.test(props) && /st\.ctl\.remove\(p\.id\)/.test(props));
  check('颜色输入框带 #RRGGBB 文本框（不只取色器）',
    /type = 'color'/.test(props) && /tx\.placeholder = '#RRGGBB'/.test(props));
  check('normHex 认 #rgb / #rrggbb / rgb()',
    /\[0-9a-f\]\{6\}/.test(editSrc) && /\[0-9a-f\]\{3\}/.test(editSrc) && /rgba\?\\\(/.test(editSrc));

  /* renderChart 不能再清空 box —— 否则属性面板会被抹掉 */
  const chartFn = editSrc.slice(
    editSrc.indexOf('function renderChart(id, src)'),
    editSrc.indexOf('/* 类型 */')
  );
  check('renderChart 不清空 box（属性面板要留着）',
    !/box\.innerHTML = ''/.test(chartFn),
    '清空会把刚渲染的属性面板抹掉');
  check('renderChart 内部自调一律走 render(id)',
    !/renderChart\(id, st\.ctl\.getChart\(id\) \|\| d\)/.test(editSrc),
    '自调 renderChart 会丢掉属性面板');

  check('侧栏样式已补（psfe-grid / psfe-color / psfe-ta）',
    /\.psfe-grid/.test(cssSrc) && /\.psfe-color/.test(cssSrc) && /\.psfe-ta/.test(cssSrc));
}

/* ---------- B. 楼层：点自由版式块直接进编辑器 ---------- */
console.log('\n=== B. 楼层点击自由版式块进编辑器 ===');
{
  const clickFn = pushEditorSrc.slice(
    pushEditorSrc.indexOf("page.addEventListener('click'"),
    pushEditorSrc.indexOf("page.addEventListener('dblclick'")
  );
  check('click 里认 .ps-free 并调 PushFreeEdit.open',
    /e\.target\.closest\('\.ps-free'\)/.test(clickFn) && /window\.PushFreeEdit\.open/.test(clickFn));
  check('只对 tpl === free-html 的块进编辑器',
    /fLoc\.block\.tpl === 'free-html'/.test(clickFn));
  check('空白占位块不进编辑器',
    /!e\.target\.closest\('\.ps-free-blank'\)/.test(clickFn));
  check('保存后写回这一块并重绘',
    /fLoc\.block\.content = content/.test(clickFn) && /emit\('freeedit'\)/.test(clickFn));
  check('工具条上的「编辑」按钮仍然保留',
    /data-act="freeedit"/.test(pushEditorSrc));
}

/* ---------- C. 标签双栏排版：真实引擎 + 真实数据 ---------- */
console.log('\n=== C. 饼图标签双栏排版（真实 ECharts 5.5.1）===');

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' });
const win = dom.window;
global.window = win; global.document = win.document; global.navigator = win.navigator;
global.requestAnimationFrame = win.requestAnimationFrame || ((f) => setTimeout(f, 16));
global.SVGElement = win.SVGElement; global.HTMLElement = win.HTMLElement;
global.Element = win.Element; global.Node = win.Node;
global.getComputedStyle = win.getComputedStyle; global.DOMParser = win.DOMParser;
global.XMLSerializer = win.XMLSerializer; global.Image = win.Image;
win.HTMLCanvasElement.prototype.getContext = function () {
  const noop = () => {};
  return {
    measureText(t) {
      const s = String(t == null ? '' : t);
      let x = 0;
      for (let i = 0; i < s.length; i += 1) x += s.charCodeAt(i) > 255 ? 12 : 7;
      return { width: x };
    },
    save: noop, restore: noop, beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
    fill: noop, stroke: noop, fillRect: noop, clearRect: noop, rect: noop, translate: noop,
    scale: noop, setTransform: noop, drawImage: noop, fillText: noop, strokeText: noop,
    arc: noop, clip: noop, setLineDash: noop, bezierCurveTo: noop, quadraticCurveTo: noop,
    createLinearGradient() { return { addColorStop: noop }; },
    getImageData() { return { data: new Uint8ClampedArray(4) }; },
    putImageData: noop
  };
};
const echarts = require(path.join(ROOT, 'public', 'vendor', 'echarts.min.js'));
win.echarts = echarts;

/* 从内核源码里抽出图表相关的纯函数（边界靠正则定位，不写死行号） */
function loadChartModule() {
  const L = kernelSrc.split('\n');
  const find = (re) => {
    for (let i = 0; i < L.length; i += 1) if (re.test(L[i])) return i + 1;
    throw new Error('free-replica.js 里找不到: ' + re);
  };
  const take = (a, b) => L.slice(a - 1, b).join('\n');
  const iIsPie = find(/^  function isPieLike\(/);
  const iSlice = find(/^  function sliceColors\(/);
  const iStyleDef = find(/^  var STYLE_DEFAULTS = \{/);
  const iWriteStyle = find(/^  function writeChartStyle\(/);
  const iNiceMax = find(/^  function niceMax\(/);
  const iTruncTx = find(/^  function truncTx\(/);
  const iEcAxis = find(/^  var EC_AXIS = /);
  const iChartMarkup = find(/^  function chartMarkup\(/);
  const iPieLayout = find(/^  function estTextW\(/);
  const iDropLegacy = find(/^  function dropLegacyPieLabels\(/);
  const parts = [
    'var CHART_PALETTE=' + JSON.stringify(['#2F66F5', '#E4473B', '#F0A02A', '#3FA97A', '#8A6BD9', '#12A5B8', '#C24D9B', '#7A8AA3']) + ';',
    'var CHART_FONT=' + JSON.stringify('"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif') + ';',
    'var CHART_TYPES=' + JSON.stringify(['bar', 'line', 'area', 'hbar', 'pie', 'doughnut', 'rose', 'treemap', 'funnel', 'radar', 'gauge']) + ';',
    'var EC_AXIS="#6B7A90"; var EC_GRID="#EDF1F7";',
    take(iIsPie, iSlice + 13),
    take(iStyleDef, iWriteStyle - 1),
    'function fmtVal(v){return String(v);}',
    take(iNiceMax, iTruncTx - 1),
    'function ecLib(){return (typeof window!=="undefined"&&window.echarts)||null;}',
    take(iEcAxis, iChartMarkup - 1),
    take(iPieLayout, iDropLegacy - 1),
    'module.exports={buildChartOption,pieLabelPlan,pieLayout,STYLE_DEFAULTS};'
  ];
  const tmp = path.join(ROOT, '.tmp-ux-mod.cjs');
  fs.writeFileSync(tmp, parts.join('\n') + '\n');
  try { return require(tmp); } finally { try { fs.unlinkSync(tmp); } catch (e) { /* 删不掉不影响结论 */ } }
}
const M = loadChartModule();
const PAL = ['#1B2F7A', '#2F66F5', '#12A5B8', '#F0A02A', '#F5C542', '#E4473B', '#C24D9B', '#8A6BD9'];
const EPS = 1.5;

function mkData(cats, vals, style) {
  return {
    chartType: 'doughnut', title: '', unit: '%', rawPct: true, categories: cats,
    series: [{ name: '权重', values: vals, color: '#2F66F5', colors: cats.map((_, i) => PAL[i % 8]) }],
    noTitle: true, empty: false,
    style: Object.assign({}, M.STYLE_DEFAULTS, style || {}), labelOffsets: {}
  };
}

/* 渲染并量出每个标签的真实落点 + 压环 / 重叠 / 出框 */
function render(d, W, H) {
  const opt = M.buildChartOption(d, { w: W, h: H }, {});
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const inst = echarts.init(host, null, { renderer: 'svg', width: W, height: H });
  inst.setOption(opt, true);
  const geo = M.pieLayout(d, { w: W, h: H });
  const data = inst.getModel().getSeriesByIndex(0).getData();
  const boxes = [];
  for (let i = 0; i < data.count(); i += 1) {
    const g = data.getItemGraphicEl(i);
    const t = g && g.getTextContent && g.getTextContent();
    if (!t || t.ignore) continue;
    const r = t.getBoundingRect();
    boxes.push({ i: i, name: d.categories[i], x: (t.x || 0) + r.x, y: (t.y || 0) + r.y, w: r.width, h: r.height });
  }
  let ov = 0, onRing = 0, oob = 0;
  for (let a = 0; a < boxes.length; a += 1) {
    const A = boxes[a];
    if (A.x < -EPS || A.y < -EPS || A.x + A.w > W + EPS || A.y + A.h > H + EPS) oob += 1;
    const nx = Math.max(A.x, Math.min(A.x + A.w, geo.cx));
    const ny = Math.max(A.y, Math.min(A.y + A.h, geo.cy));
    if (Math.hypot(nx - geo.cx, ny - geo.cy) < geo.outerPx - EPS) onRing += 1;
    for (let b = a + 1; b < boxes.length; b += 1) {
      const B = boxes[b];
      if (!(A.x + A.w <= B.x + EPS || B.x + B.w <= A.x + EPS ||
            A.y + A.h <= B.y + EPS || B.y + B.h <= A.y + EPS)) ov += 1;
    }
  }
  inst.dispose();
  return { boxes: boxes, ov: ov, onRing: onRing, oob: oob, geo: geo, total: d.categories.length };
}

/* 截图里那组数据：电子 63.51% + 7 个长尾 */
const SHOT_CATS = ['电子', '机械', '医药', '计算机', '基础化工', '电力设备及新能源', '国防军工', '通信'];
const SHOT_VALS = [63.51, 11.00, 8.66, 4.96, 4.41, 3.33, 2.18, 1.22];
const C10 = ['医药生物', '电子', '食品饮料', '银行', '房地产', '非银金融', '计算机', '机械设备', '汽车', '电力设备'];
const V10 = [63.5, 11, 7.2, 4.1, 2.3, 1.8, 1.2, 0.7, 0.4, 0.3];
const C20 = Array.from({ length: 20 }, (_, i) => '行业' + (i + 1));
const V20 = [70, 5, 4, 3, 2, 2, 1.5, 1.2, 1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.5, 0.4, 0.4, 0.3, 0.2, 0.2];

[
  ['截图数据 560x340', SHOT_CATS, SHOT_VALS, 560, 340, {}],
  ['截图数据 1080x400', SHOT_CATS, SHOT_VALS, 1080, 400, {}],
  ['截图数据 400x340', SHOT_CATS, SHOT_VALS, 400, 340, {}],
  ['截图数据 300x300（窄方块）', SHOT_CATS, SHOT_VALS, 300, 300, {}],
  ['截图数据 labelSize=29（AI 读原图的大字号）', SHOT_CATS, SHOT_VALS, 560, 340, { labelSize: 29 }],
  ['10 个长尾 560x340', C10, V10, 560, 340, {}],
  ['极端：1 大 + 19 极小 560x340', C20, V20, 560, 340, {}],
  ['极端：1 大 + 19 极小 300x260', C20, V20, 300, 260, {}],
  ['均匀 5 段', ['A', 'B', 'C', 'D', 'E'], [20, 20, 20, 20, 20], 520, 300, {}],
  ['两段', ['是', '否'], [63.5, 36.5], 520, 300, {}],
  ['超长名 3 段', ['电力设备及新能源行业', '电子', '医药生物'], [40, 35, 25], 560, 340, {}]
].forEach(function (c) {
  const R = render(mkData(c[1], c[2], c[5]), c[3], c[4]);
  check(c[0], R.ov === 0 && R.onRing === 0 && R.oob === 0,
    '可见=' + R.boxes.length + '/' + R.total + ' 重叠=' + R.ov + ' 压环=' + R.onRing + ' 出框=' + R.oob +
    ' 环外半径=' + R.geo.outerPx.toFixed(0));
});

/* 环内标签：交回引擎避让，仍然不能重叠 */
console.log('\n=== D. 环内标签（labelPos:inside）交回引擎避让 ===');
[['环内 10 长尾', C10, V10, 560, 340], ['环内 极端 20', C20, V20, 560, 340]].forEach(function (c) {
  const R = render(mkData(c[1], c[2], { labelPos: 'inside' }), c[3], c[4]);
  check(c[0], R.ov === 0 && R.oob === 0,
    '可见=' + R.boxes.length + '/' + R.total + ' 重叠=' + R.ov + ' 出框=' + R.oob);
});

/* 双栏：左右两栏的标签必须真的分在环的两侧 */
console.log('\n=== E. 双栏结构（标签真的分在环两侧，不堆在一侧）===');
{
  const d = mkData(SHOT_CATS, SHOT_VALS, {});
  const R = render(d, 560, 340);
  const left = R.boxes.filter((b) => b.x + b.w / 2 < R.geo.cx).length;
  const right = R.boxes.filter((b) => b.x + b.w / 2 >= R.geo.cx).length;
  check('左右两栏都有标签', left > 0 && right > 0, '左=' + left + ' 右=' + right);
  check('没有标签横跨圆心竖线',
    R.boxes.every((b) => b.x + b.w <= R.geo.cx + EPS || b.x >= R.geo.cx - EPS));
}

/* 源码层面：不再用会压环的 alignTo:'labelLine' */
console.log('\n=== F. 源码口径 ===');
{
  const pieOpt = kernelSrc.slice(
    kernelSrc.indexOf('if (isPie) {'),
    kernelSrc.indexOf("if (type === 'funnel')")
  );
  /* 只查实际配置项，注释里提到 alignTo:'labelLine' 不算 */
  const pieOptCode = pieOpt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  check('饼图 series 不再设 alignTo', !/alignTo\s*:/.test(pieOptCode),
    "alignTo:'labelLine' 实测会把标签压进环里");
  check('饼图 series 不再设 edgeDistance / bleedMargin',
    !/edgeDistance\s*:/.test(pieOptCode) && !/bleedMargin\s*:/.test(pieOptCode));
  check('环外标签关掉引擎二次避让', /avoidLabelOverlap:\s*!!geo\.inside/.test(pieOpt));
  check('放不下的标签显式关掉 label / labelLine',
    /one\.label = \{ show: false \}/.test(pieOpt) && /one\.labelLine = \{ show: false \}/.test(pieOpt));
  check('有 pieLabelPlan 双栏排布函数', /function pieLabelPlan\(d, box\)/.test(kernelSrc));
  check('labelLayout 用真实 labelRect 宽高算锚点',
    /params\.labelRect/.test(kernelSrc.slice(kernelSrc.indexOf('function pieLabelLayout('), kernelSrc.indexOf('function readLabelOffsets('))));
  check('环内标签走引擎避让分支', /hideOverlap: true, moveOverlap: 'shiftY'/.test(kernelSrc));
}

console.log('\n==== ' + pass + ' 通过 / ' + fail + ' 失败 ====');
process.exit(fail ? 1 : 0);
