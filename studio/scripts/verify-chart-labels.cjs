// 图表标签布局校验：11 种图型出图 + 标签不重叠/不出框 + 手动拖拽偏移闭环 + 引导线跟随。
//
// 为什么需要它：饼 / 环形 / 玫瑰的标签交给 ECharts 排（avoidLabelOverlap + labelLine +
// minShowLabelAngle + labelLayout），但引擎有几个反直觉的行为，一旦写错标签就会
// 叠成一列清单或偏移失灵，而且肉眼看单张图发现不了：
//   1. labelLayout 只要是函数，引擎就不再自己跑 avoidLabelOverlap，
//      避让必须由返回值里的 hideOverlap / moveOverlap 重新打开（挂在函数对象上无效）。
//   2. dx / dy 在 ECharts 5.5.1 里完全不生效，只有绝对 x / y 有用，
//      而且 x / y 是「锚点」不是左上角（right = +宽，center = +宽/2，left = +0）。
// 所以这里跑的是真实引擎 + 真实数据形状（含极端长尾），不是拿文档想当然。
//
// 跑法：node scripts/verify-chart-labels.cjs
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'public', 'free-replica.js');

/* ---- 从 free-replica.js 抽出图表相关的纯函数（边界靠正则定位，不写死行号）---- */
function loadChartModule() {
  const L = fs.readFileSync(SRC, 'utf8').split('\n');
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
    'function fmtVal(v){var n=chartNum(v);var a=Math.abs(n);if(a>=100000000)return (n/100000000).toFixed(1).replace(/\\.0$/,"")+"亿";if(a>=10000)return (n/10000).toFixed(1).replace(/\\.0$/,"")+"万";return String(Math.round(n*100)/100);}',
    take(iNiceMax, iTruncTx - 1),
    'function ecLib(){return (typeof window!=="undefined"&&window.echarts)||null;}',
    take(iEcAxis, iChartMarkup - 1),
    take(iPieLayout, iDropLegacy - 1),
    'module.exports={buildChartOption,pieLabelLayout,captureLabelOffset,STYLE_DEFAULTS,CHART_TYPES};'
  ];
  const tmp = path.join(ROOT, '.tmp-chart-mod.cjs');
  fs.writeFileSync(tmp, parts.join('\n') + '\n');
  try {
    return require(tmp);
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { /* 删不掉不影响结论 */ }
  }
}

/* ---- jsdom 环境：没有 canvas，stub 一个按字符宽度估算的 measureText ---- */
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' });
const win = dom.window;
global.window = win; global.document = win.document; global.navigator = win.navigator;
global.requestAnimationFrame = win.requestAnimationFrame || ((f) => setTimeout(f, 16));
global.SVGElement = win.SVGElement; global.HTMLElement = win.HTMLElement;
global.Element = win.Element; global.Node = win.Node;
global.getComputedStyle = win.getComputedStyle;
global.DOMParser = win.DOMParser; global.XMLSerializer = win.XMLSerializer; global.Image = win.Image;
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

const echarts = require(path.join(ROOT, "public", "vendor", "echarts.min.js"));
win.echarts = echarts;
const M = loadChartModule();

const W = 520, H = 300;
const EPS = 1.5; /* 亚像素贴边不算重叠 */
const mkStyle = (o) => Object.assign({}, M.STYLE_DEFAULTS, o || {});

function render(d) {
  const opt = M.buildChartOption(d, { w: W, h: H }, {});
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const inst = echarts.init(host, null, { renderer: 'svg', width: W, height: H });
  inst.setOption(opt, true);
  const out = { labels: [], paths: [] };
  const svg = host.querySelector('svg');
  if (svg) {
    Array.prototype.forEach.call(svg.querySelectorAll('path'), (p) => {
      const dd = p.getAttribute('d');
      if (dd) out.paths.push(dd);
    });
  }
  const model = inst.getModel();
  for (let si = 0; si < model.getSeries().length; si += 1) {
    const data = model.getSeriesByIndex(si).getData();
    for (let i = 0; i < data.count(); i += 1) {
      const g = data.getItemGraphicEl(i);
      if (!g) continue;
      const t = g.getTextContent && g.getTextContent();
      if (!t || t.ignore) continue;
      const r = t.getBoundingRect();
      out.labels.push({
        idx: i, text: String((t.style && t.style.text) || ''),
        x: (t.x || 0) + r.x, y: (t.y || 0) + r.y, w: r.width, h: r.height
      });
    }
  }
  out.count = out.paths.length;
  inst.dispose();
  return out;
}
function overlap(a, b) {
  return !(a.x + a.w <= b.x + EPS || b.x + b.w <= a.x + EPS ||
           a.y + a.h <= b.y + EPS || b.y + b.h <= a.y + EPS);
}
function stat(L) {
  let ov = 0;
  const pairs = [];
  for (let i = 0; i < L.length; i += 1) {
    for (let j = i + 1; j < L.length; j += 1) {
      if (overlap(L[i], L[j])) { ov += 1; pairs.push(L[i].idx + 'x' + L[j].idx); }
    }
  }
  const oob = L.filter((b) => b.x < -EPS || b.y < -EPS || b.x + b.w > W + EPS || b.y + b.h > H + EPS).length;
  return { ov, oob, pairs };
}
function pieData(cats, vals, style, offs) {
  const pal = ['#7C5CD6', '#5B8FF9', '#F0A02A', '#3FA97A', '#E4473B', '#12A5B8', '#C24D9B', '#7A8AA3'];
  return {
    chartType: 'doughnut', title: '', unit: '%', rawPct: true, categories: cats,
    series: [{ name: '权重', values: vals, color: '#2F66F5', colors: cats.map((_, i) => pal[i % 8]) }],
    noTitle: true, empty: false, style: style, labelOffsets: offs || {}
  };
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); }
  else { fail += 1; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
}

const C10 = ['医药生物', '电子', '食品饮料', '银行', '房地产', '非银金融', '计算机', '机械设备', '汽车', '电力设备'];
const V10 = [63.5, 11, 7.2, 4.1, 2.3, 1.8, 1.2, 0.7, 0.4, 0.3];
const C20 = Array.from({ length: 20 }, (_, i) => '行业' + (i + 1));
const V20 = [70, 5, 4, 3, 2, 2, 1.5, 1.2, 1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.5, 0.4, 0.4, 0.3, 0.2, 0.2];

console.log('=== A. 标签不重叠 / 不出框 ===');
[
  ['63.5% + 10 个长尾（Wind 前十行业权重）', C10, V10, mkStyle()],
  ['极端：1 大 + 19 极小', C20, V20, mkStyle()],
  ['均匀 5 段', ['A', 'B', 'C', 'D', 'E'], [20, 20, 20, 20, 20], mkStyle()],
  ['两段', ['是', '否'], [63.5, 36.5], mkStyle()],
  ['环内标签（labelPos:inside）', C10, V10, mkStyle({ labelPos: 'inside' })],
  ['环内 + 极端长尾', C20, V20, mkStyle({ labelPos: 'inside' })]
].forEach(([name, cats, vals, style]) => {
  const R = render(pieData(cats, vals, style));
  const s = stat(R.labels);
  check(name, R.labels.length > 0 && s.ov === 0 && s.oob === 0,
    '可见标签=' + R.labels.length + '/' + cats.length + ' 重叠=' + s.ov +
    (s.pairs.length ? '[' + s.pairs.join(',') + ']' : '') + ' 出框=' + s.oob);
});

console.log('\n=== B. 手动拖拽偏移闭环（反算偏移 → 重绘落点一致）===');
// 验的是「拖完重绘后落点 == 拖的时候落点」，不是「相对自动位置的位移」——
// 自动标签还会被 moveOverlap 二次挪动，拿它当基准会误判。
[[1, -50, -40], [2, 60, -30], [3, -30, 20], [0, 30, 25], [6, -40, 30]].forEach(([idx, dx, dy]) => {
  const name = idx + ' 号偏移 (' + dx + ',' + dy + ')';
  const R0 = render(pieData(C10, V10, mkStyle(), {}));
  const b0 = R0.labels.find((b) => b.idx === idx);
  if (!b0) { check(name, false, '基线不可见'); return; }
  const target = { x: b0.x + dx, y: b0.y + dy };
  const auto = {};
  const opt = M.buildChartOption(pieData(C10, V10, mkStyle(), {}), { w: W, h: H }, auto);
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const inst = echarts.init(host, null, { renderer: 'svg', width: W, height: H });
  inst.setOption(opt, true);
  const t = inst.getModel().getSeriesByIndex(0).getData().getItemGraphicEl(idx).getTextContent();
  const r = t.getBoundingRect();
  t.x = target.x - r.x; t.y = target.y - r.y;   /* 模拟拖拽结束时的现场 */
  const off = M.captureLabelOffset(t, auto, idx);
  inst.dispose();
  if (!off) { check(name, false, '反算失败'); return; }
  const R1 = render(pieData(C10, V10, mkStyle(), { [String(idx)]: off }));
  const b1 = R1.labels.find((b) => b.idx === idx);
  if (!b1) { check(name, false, '重绘后被隐藏'); return; }
  const ex = b1.x - target.x, ey = b1.y - target.y;
  const s = stat(R1.labels);
  check(name, Math.abs(ex) < 1.5 && Math.abs(ey) < 1.5 && s.oob === 0,
    '拖到(' + Math.round(target.x) + ',' + Math.round(target.y) + ') 重绘落点(' +
    Math.round(b1.x) + ',' + Math.round(b1.y) + ') 偏差(' + ex.toFixed(1) + ',' + ey.toFixed(1) +
    ') 存偏移[' + off + '] 出框=' + s.oob);
});

console.log('\n=== C. 引导线末端跟随偏移 ===');
{
  const base = render(pieData(C10, V10, mkStyle(), {}));
  const got = render(pieData(C10, V10, mkStyle(), { 1: [-50, -40] }));
  const lineOf = (R) => R.paths.filter((d) => /L.*L/.test(d) || /^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/.test(d));
  const b = lineOf(base), g = lineOf(got);
  const diff = b.filter((d, i) => d !== g[i]).length;
  check('1 号引导线末端跟随', diff >= 1 && b.length === g.length, '基线折线=' + b.length + ' 变化=' + diff);
}

console.log('\n=== D. 手动标签不被引擎挪走 / 隐藏 ===');
{
  const R = render(pieData(C10, V10, mkStyle(), { 1: [-50, -40] }));
  const b = R.labels.find((q) => q.idx === 1);
  check('1 号偏移后仍可见', !!b, b ? '@' + Math.round(b.x) + ',' + Math.round(b.y) : '被隐藏');
}

console.log('\n=== E. 全部 11 种图型出图 ===');
[
  ['bar', ['A', 'B', 'C'], [5, 8, 3]], ['line', ['A', 'B', 'C'], [5, 8, 3]],
  ['area', ['A', 'B', 'C'], [5, 8, 3]], ['hbar', ['A', 'B', 'C'], [5, 8, 3]],
  ['pie', ['A', 'B', 'C'], [50, 30, 20]], ['doughnut', ['A', 'B', 'C'], [50, 30, 20]],
  ['rose', ['A', 'B', 'C'], [50, 30, 20]], ['treemap', ['A', 'B', 'C'], [50, 30, 20]],
  ['funnel', ['A', 'B', 'C'], [50, 30, 20]], ['radar', ['A', 'B', 'C'], [5, 8, 3]],
  ['gauge', ['完成率'], [72]]
].forEach(([t, cats, vals]) => {
  const d = {
    chartType: t, title: '', unit: '', rawPct: false, categories: cats,
    series: [{ name: 'S', values: vals, color: '#2F66F5' }],
    noTitle: true, empty: false, style: mkStyle(), labelOffsets: {}
  };
  const R = render(d);
  check(t, R.count > 0, '图元=' + R.count);
});

/* ===== F. 推产品静态场景：保存下来的 HTML 里没有图表本体，必须补画 =====
   编辑保存走 bodyHtmlFor（撤销栈不塞引擎 SVG），存进组件库的 HTML 里图表是空的；
   推产品卡片 / 导出预览只能靠 repaintCharts 按 data-chart-* 补画。
   这里盯的就是「别再出现卡片上一块白」。 */
console.log('\n=== F. 推产品静态场景补画 ===');
if (typeof window.FreeReplica === 'undefined' || !win.FreeReplica) {
  /* 完整内核要用 vm 加载（它是自己挂 window.FreeReplica 的 IIFE） */
  const vm = require('vm');
  vm.runInThisContext(fs.readFileSync(SRC, 'utf8'), { filename: 'free-replica.js' });
}
const FR = win.FreeReplica;
if (!FR || !FR.repaintCharts) {
  check('FreeReplica.repaintCharts 可用', false, '内核没加载上');
} else {
  const saved = '<div data-fr-root="1" data-k="canvas" data-role="container" style="position:relative;width:1080px;height:600px">' +
    '<div data-k="chart-1" data-role="chart" data-chart-type="doughnut" data-chart-pct="raw"' +
    ' data-chart-cats=\'["医药生物","电子","食品饮料","银行"]\'' +
    ' data-chart-series=\'[{"name":"权重","values":[63.5,11,7.2,4.1],"color":"#2F66F5"}]\'' +
    ' data-chart-title="行业分布" data-chart-ellipse="1"' +
    ' style="position:absolute;left:40px;top:40px;width:520px;height:300px"></div>' +
    '<div data-k="chart-1-center" data-role="text" style="position:absolute;left:260px;top:180px;width:120px;text-align:center">权重</div>' +
    '</div>';
  const box = win.document.createElement('div');
  box.innerHTML = saved;
  win.document.body.appendChild(box);
  const n1 = FR.repaintCharts(box);
  const cu = box.querySelector('[data-role="chart"]');
  check('无 dirty 标记也补画', n1 >= 1, 'n=' + n1);
  check('补画后有扇区图元', cu.querySelectorAll('svg path').length > 0, 'path 数=' + cu.querySelectorAll('svg path').length);
  check('不挂椭圆角标', !cu.querySelector('[data-fr-ellipse]'));
  check('环心文字保留', !!box.querySelector('[data-k="chart-1-center"]'));
  check('标题拆层正常', !!cu.querySelector('[data-fr-title]'));

  const n2 = FR.repaintCharts(box);
  check('已画过的不重复画（防标签偏移叠加）', n2 === 0, 'n=' + n2);

  cu.setAttribute('data-fr-dirty', '1');
  const n3 = FR.repaintCharts(box);
  check('Wind 标脏仍触发重画', n3 >= 1, 'n=' + n3);
  check('重画后清掉 dirty', !cu.hasAttribute('data-fr-dirty'));
  check('重画后仍有图', cu.querySelectorAll('svg path').length > 0);

  /* 旧资料里遗留的椭圆角标要清掉 */
  const box2 = win.document.createElement('div');
  box2.innerHTML = '<div data-fr-id="c2" data-role="chart" data-chart-type="pie"' +
    ' data-chart-cats=\'["A","B"]\' data-chart-series=\'[{"name":"S","values":[60,40],"color":"#2F66F5"}]\'' +
    ' data-chart-ellipse="1" style="position:absolute;left:0;top:0;width:400px;height:300px">' +
    '<div data-fr-ellipse="1">旧角标</div></div>';
  win.document.body.appendChild(box2);
  FR.repaintCharts(box2);
  check('清掉旧资料遗留的椭圆角标', !box2.querySelector('[data-fr-ellipse]'));
  check('旧资料图表照常画出来', box2.querySelectorAll('svg path').length > 0);
}

console.log('\n==== ' + pass + ' 通过 / ' + fail + ' 失败 ====');
process.exit(fail ? 1 : 0);
