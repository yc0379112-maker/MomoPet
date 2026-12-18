/* 正式校验：单标签编辑 / 标签拖拽不被吞 / 楼层长图不空白 / 画面不跳动。
   运行：node scripts/verify-label-edit.cjs   （npm run test:label-edit）

   覆盖的四件事（都是本轮真实修的）：
   1. 楼层 / 长图空白：保存产物里残留的 _echarts_instance_ 会让 echarts.init
      返回「绑在另一棵 DOM 上的旧实例」，图就画到别处去了 —— init 前必须摘掉。
   2. 标签可单独编辑：data-chart-lbstyle 逐项覆盖字号 / 颜色 / 字重，
      且真的落到引擎画出来的 SVG 文本上，不影响其它标签。
   3. 标签可拖动：_down 不能对引擎容器内的元素 preventDefault + stopPropagation，
      否则引擎自己的拖拽和点击全被掐断（标签拖不动、环心文字拖不动的根因）。
   4. 画面不跳动：fit 缩放比没变就不写样式（掐断 resize→fit→滚动条→resize 回路），
      面板自己发起的改动不触发整面板重画（否则输入框失焦、光标跳走）。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, cond, why) {
  if (cond) { pass += 1; console.log('  ok   ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (why ? '  — ' + why : '')); }
}

/* ---------- 环境：jsdom + 真实 ECharts 5.5.1 ---------- */
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' });
const win = dom.window;
global.window = win; global.document = win.document; global.navigator = win.navigator;
global.requestAnimationFrame = win.requestAnimationFrame || ((f) => setTimeout(f, 16));
global.SVGElement = win.SVGElement; global.HTMLElement = win.HTMLElement;
global.Element = win.Element; global.Node = win.Node;
global.getComputedStyle = win.getComputedStyle; global.DOMParser = win.DOMParser;
global.XMLSerializer = win.XMLSerializer; global.Image = win.Image;
win.HTMLCanvasElement.prototype.getContext = function () {
  const n = () => {};
  return {
    measureText(t) { const s = String(t == null ? '' : t); let x = 0; for (let i = 0; i < s.length; i++) x += s.charCodeAt(i) > 255 ? 12 : 7; return { width: x }; },
    save: n, restore: n, beginPath: n, closePath: n, moveTo: n, lineTo: n, fill: n, stroke: n, fillRect: n,
    clearRect: n, rect: n, translate: n, scale: n, setTransform: n, drawImage: n, fillText: n, strokeText: n,
    arc: n, clip: n, setLineDash: n, bezierCurveTo: n, quadraticCurveTo: n,
    createLinearGradient() { return { addColorStop: n }; },
    getImageData() { return { data: new Uint8ClampedArray(4) }; }, putImageData: n
  };
};
const echarts = require(path.join(ROOT, 'public', 'vendor', 'echarts.min.js'));
win.echarts = echarts;

const KERNEL = fs.readFileSync(path.join(ROOT, 'public', 'free-replica.js'), 'utf8');
vm.runInThisContext(KERNEL, { filename: 'free-replica.js' });
const FR = win.FreeReplica;

/* 一块真实的环形图：数据挂在 data-chart-* 上，和保存产物同构 */
const BLOCK = '<div data-fr-root="1" data-k="canvas" data-role="container" ' +
  'style="position:relative;overflow:hidden;width:1080px;height:400px;box-sizing:border-box;">' +
  '<div data-k="chart-1" data-role="chart" data-chart-type="doughnut" data-chart-title="行业分布" ' +
  'data-chart-unit="%" data-chart-cats=\'["电子","汽车","医药","化工","机械"]\' ' +
  'data-chart-series=\'[{"name":"权重","values":[16.83,24.5,12.1,30.2,16.37]}]\' ' +
  'style="position:absolute;left:60px;top:60px;width:560px;height:340px;box-sizing:border-box;"></div>' +
  '<div data-k="note-1" data-role="text" ' +
  'style="position:absolute;left:660px;top:120px;width:340px;font-size:20px;">权重</div>' +
  '</div>';

function freshDoc(html) {
  win.document.body.innerHTML = html || BLOCK;
  return win.document;
}

/* =====================================================================
   1. 楼层 / 长图空白：残留的 _echarts_instance_ 必须被摘掉再 init
   ===================================================================== */
console.log('\n[1] 楼层 / 长图不再空白');

/* 先在引擎里复现「不摘属性会怎样」，确认这条修复确实必要 */
(function () {
  const live = win.document.createElement('div');
  win.document.body.appendChild(live);
  const i1 = echarts.init(live, null, { renderer: 'svg', width: 300, height: 200 });
  i1.setOption({ animation: false, series: [{ type: 'pie', radius: ['40%', '60%'], data: [{ name: 'a', value: 1 }, { name: 'b', value: 2 }] }] }, true);
  const clone = live.cloneNode(true);
  win.document.body.appendChild(clone);
  const stale = echarts.init(clone, null, { renderer: 'svg', width: 300, height: 200 });
  check('复现：不摘属性时 init 会复用绑在别的 DOM 上的旧实例',
    stale === i1 && stale.getDom() !== clone,
    '这正是楼层空白的原因：setOption 画到旧容器上，新容器什么都没有');
  clone.removeAttribute('_echarts_instance_');
  const fresh = echarts.init(clone, null, { renderer: 'svg', width: 300, height: 200 });
  check('复现：摘掉属性后 init 才会绑在当前容器上',
    fresh !== i1 && fresh.getDom() === clone);
  try { i1.dispose(); } catch (e) { /* 忽略 */ }
  try { fresh.dispose(); } catch (e) { /* 忽略 */ }
  win.document.body.innerHTML = '';
})();

check('paintChartEl 在 init 前摘掉 _echarts_instance_',
  /host\.removeAttribute\('_echarts_instance_'\)/.test(KERNEL),
  '没有这一句，楼层 / 长图里的图表会画到别处去');

/* 构造一份「带着残留属性 + 烘进去的旧快照」的保存产物，模拟旧资料 */
(function () {
  const doc = freshDoc();
  const chart = doc.querySelector('[data-k="chart-1"]');
  const host = doc.createElement('div');
  host.setAttribute('data-fr-echarts', '1');
  host.setAttribute('style', 'display:block;width:560px;height:340px;overflow:hidden;');
  host.setAttribute('_echarts_instance_', 'ec_deadbeef');
  /* 烘进去的旧快照：占满可视区，活引擎会被挤到下面裁掉 */
  host.innerHTML = '<svg width="560" height="340"><rect x="0" y="0" width="560" height="340" fill="#EEE"></rect></svg>';
  chart.appendChild(host);

  const n = FR.repaintCharts(doc);
  const h2 = doc.querySelector('[data-fr-echarts]');
  const svg = h2 && h2.querySelector('svg');
  const texts = svg ? svg.querySelectorAll('text').length : 0;
  /* 引擎自己会画一个 fill=none 的透明背景 rect，那是它的一部分，不算旧快照。
     旧快照的特征是「有实际填充色」—— 那种必须被清掉，否则会和活引擎叠在一起。 */
  const staleRects = svg ? Array.prototype.filter.call(svg.querySelectorAll('rect'), function (r) {
    const f = r.getAttribute('fill');
    return f && f !== 'none' && !/^rgba\(0,\s*0,\s*0,\s*0\)$/.test(f);
  }).length : 0;
  check('带残留属性 + 旧快照的块也能补画出来', n === 1 && !!svg && texts > 0,
    'n=' + n + ' text=' + texts);
  check('旧快照被清掉，不会和活引擎叠在一起', staleRects === 0,
    '还剩 ' + staleRects + ' 个带填充色的快照 rect');
})();

check('repaintCharts 的跳过判据是「有活实例」而不是「有容器」',
  /var inst0 = host0 \? chartInstOf\(host0\) : null;/.test(KERNEL) &&
  /if \(!dirty && alive\) continue;/.test(KERNEL),
  '按「容器存在」跳过的话，楼层永远是一块白');

check('toHtml 保存时摘掉引擎容器，不把渲染结果烘进产物',
  /querySelectorAll\('\[data-fr-echarts\]'\)/.test(KERNEL) &&
  /图表本体不进保存产物/.test(KERNEL));

/* =====================================================================
   2. 标签可单独编辑：逐项字号 / 颜色 / 字重
   ===================================================================== */
console.log('\n[2] 单个标签可单独改字号 / 颜色 / 字重');

check('内核读出 data-chart-lbstyle', /function readLabelStyles\(/.test(KERNEL));
check('内核写出 data-chart-lbstyle', /function writeLabelStyles\(/.test(KERNEL));
check('排版估算用每个标签自己的字号',
  /var fs = labelFontSizeOf\(d, i, lfs\);/.test(KERNEL),
  '否则放大后的标签会压到邻居或出框');
check('option 里按 data[i].label 逐项覆盖',
  /one\.label = lo;/.test(KERNEL) && /labelStyles/.test(KERNEL));
check('提供 listLabels / setLabelStyle / resetLabelStyles',
  /Ctl\.prototype\.listLabels = function/.test(KERNEL) &&
  /Ctl\.prototype\.setLabelStyle = function/.test(KERNEL) &&
  /Ctl\.prototype\.resetLabelStyles = function/.test(KERNEL));

/* 真实渲染：改一个标签，看引擎画出来的 SVG 文本 */
(function () {
  const doc = freshDoc();
  const chart = doc.querySelector('[data-k="chart-1"]');
  chart.setAttribute('data-chart-lbstyle', JSON.stringify({ '0': { size: 22, color: '#E4473B', weight: '700' } }));
  FR.repaintCharts(doc);
  const host = doc.querySelector('[data-fr-echarts]');
  const texts = Array.prototype.slice.call(host.querySelectorAll('text'));
  const reFs = /font-size:\s*([\d.]+)px/;
  const reFw = /font-weight:\s*([\d.]+)/;
  const big = texts.filter(function (t) { return (t.getAttribute('style') || '').match(reFs)[1] === '22'; });
  const small = texts.filter(function (t) { return (t.getAttribute('style') || '').match(reFs)[1] === '11'; });
  check('被改的标签真的按 22px 画出来', big.length === 2,
    '命中 ' + big.length + ' 个（名称 + 百分比两行）');
  check('被改的标签真的加粗', big.length > 0 && big.every(function (t) {
    return (t.getAttribute('style') || '').match(reFw)[1] === '700';
  }));
  check('其它标签保持默认 11px，不受影响', small.length === 8,
    '默认标签剩 ' + small.length + ' 个，应为 8');
  check('标签文字是「名称 + 百分比」两行，不是纯数字',
    texts.some(function (t) { return (t.textContent || '').indexOf('电子') >= 0; }) &&
    texts.some(function (t) { return (t.textContent || '').indexOf('%') >= 0; }));
})();

/* 排版不能因为放大而重叠 / 压环 / 出框。
   注意：引擎的 SVG 文本用 transform 定位，x/y 属性只是行内相对偏移，
   判出框必须读 transform 里的 translate。 */
(function () {
  const doc = freshDoc();
  const chart = doc.querySelector('[data-k="chart-1"]');
  /* 把两个标签放大，模拟用户真的去调了字号 */
  chart.setAttribute('data-chart-lbstyle', JSON.stringify({
    '0': { size: 20 }, '1': { size: 18 }
  }));
  FR.repaintCharts(doc);
  const host = doc.querySelector('[data-fr-echarts]');
  const svg = host && host.querySelector('svg');
  const texts = svg ? Array.prototype.slice.call(svg.querySelectorAll('text')) : [];
  const reTr = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/;
  let oob = 0;
  texts.forEach(function (t) {
    const tr = t.getAttribute('transform') || '';
    const tm = tr.match(reTr);
    const x = tm ? parseFloat(tm[1]) : parseFloat(t.getAttribute('x') || '0');
    const y = tm ? parseFloat(tm[2]) : parseFloat(t.getAttribute('y') || '0');
    if (x < -2 || y < -2 || x > 562 || y > 342) oob += 1;
  });
  check('放大字号后排版仍然不出框', oob === 0 && texts.length > 0, '出框 ' + oob + ' 个');

  /* 极端放大也不出框：字号封顶 + 排版按真实字号占位 */
  const doc2 = freshDoc();
  const chart2 = doc2.querySelector('[data-k="chart-1"]');
  chart2.setAttribute('data-chart-lbstyle', JSON.stringify({ '0': { size: 40 } }));
  FR.repaintCharts(doc2);
  const svg2 = doc2.querySelector('[data-fr-echarts]').querySelector('svg');
  const texts2 = Array.prototype.slice.call(svg2.querySelectorAll('text'));
  let oob2 = 0;
  texts2.forEach(function (t) {
    const tr = t.getAttribute('transform') || '';
    const tm = tr.match(reTr);
    const x = tm ? parseFloat(tm[1]) : parseFloat(t.getAttribute('x') || '0');
    const y = tm ? parseFloat(tm[2]) : parseFloat(t.getAttribute('y') || '0');
    if (x < -2 || y < -2 || x > 562 || y > 342) oob2 += 1;
  });
  check('极端放大（40px）也不出框', oob2 === 0, '出框 ' + oob2 + ' 个');
})();

/* 样式要能存进产物、也能清掉 */
(function () {
  const doc = freshDoc();
  const chart = doc.querySelector('[data-k="chart-1"]');
  chart.setAttribute('data-chart-lbstyle', JSON.stringify({ '2': { size: 16, color: '#12A5B8' } }));
  FR.repaintCharts(doc);
  check('样式挂在图表节点上，随数据一起保存',
    chart.getAttribute('data-chart-lbstyle') === JSON.stringify({ '2': { size: 16, color: '#12A5B8' } }));
  const host = doc.querySelector('[data-fr-echarts]');
  const svg = host.querySelector('svg');
  const texts = Array.prototype.slice.call(svg.querySelectorAll('text'));
  const hit = texts.filter(function (t) {
    return /font-size:\s*16px/.test(t.getAttribute('style') || '');
  });
  check('第 3 个标签按 16px 画出来', hit.length === 2, '命中 ' + hit.length);
})();

/* =====================================================================
   3. 标签可拖动：_down 不能吞掉引擎容器内的事件
   ===================================================================== */
console.log('\n[3] 标签可拖动 / 环心文字可移动');

const downSrc = (function () {
  const a = KERNEL.indexOf('Ctl.prototype._down = function');
  const b = KERNEL.indexOf('Ctl.prototype._dbl = function');
  return KERNEL.slice(a, b);
})();

check('_down 对引擎容器内的元素不再 preventDefault',
  /closest\('\[data-fr-echarts\]'\)/.test(downSrc) &&
  /this\.select\(u\.getAttribute\('data-fr-id'\)\);\s*return;/.test(downSrc),
  '吞掉事件的话，引擎自己的拖拽和点击全被掐断 —— 标签和环心文字都拖不动');
check('_down 在该分支之前就 return，不会走到 _beginMove',
  /if \(t\.nodeType === 1 && t\.closest && t\.closest\('\[data-fr-echarts\]'\)\) \{[\s\S]{0,160}?return;\s*\}/.test(downSrc));

check('内核订阅引擎 click，点标签即选中',
  /zr\.on\('click'/.test(KERNEL) && /ctl\.labelSel = \{ id: id, index: idx \};/.test(KERNEL));
check('内核订阅 dragend，拖完仍保持选中',
  /zr\.on\('dragend'/.test(KERNEL) &&
  /ctl\.labelSel = \{ id: u\.getAttribute\('data-fr-id'\) \|\| null, index: idx \};/.test(KERNEL));
check('点扇区 / 空白会取消标签选中',
  /ctl\.labelSel = null;/.test(KERNEL) && /ctl\.emit\('labelselect', null\);/.test(KERNEL));
check('标签选中态有可见的框',
  /Ctl\.prototype\._placeLabelSel = function/.test(KERNEL) &&
  /\.fr-lbsel\{/.test(KERNEL));
check('labelLayout 返回 draggable，引擎才允许拖',
  /draggable: true/.test(KERNEL));

/* 环心 / 图表外的文字不能被引擎容器盖住 */
(function () {
  const doc = freshDoc();
  FR.repaintCharts(doc);
  const note = doc.querySelector('[data-k="note-1"]');
  check('图表外的独立文字（权重）仍在，且在图表之后（不被容器盖住）',
    !!note && note.textContent === '权重');
  const host = doc.querySelector('[data-fr-echarts]');
  check('引擎容器关在图表块内部，不会溢出盖住邻居',
    !!host && host.closest('[data-k="chart-1"]') !== null);
})();

/* =====================================================================
   4. 画面不跳动
   ===================================================================== */
console.log('\n[4] 画面不跳动');

const fitSrc = (function () {
  const a = KERNEL.indexOf('Ctl.prototype.fit = function');
  return KERNEL.slice(a, a + 1400);
})();
check('fit 在缩放比没变时不写样式（掐断 resize→fit→滚动条→resize 回路）',
  /this\._fitS != null && Math\.abs\(this\._fitS - s\) < 0\.0005/.test(fitSrc) &&
  /if \(this\._fitS != null[\s\S]{0,120}?return;/.test(fitSrc),
  '否则拖窗口时画布来回跳、选框乱闪');
check('resize 做了防抖',
  /self\._fitTimer = setTimeout/.test(KERNEL) && /clearTimeout\(self\._fitTimer\)/.test(KERNEL));

const SIDE = fs.readFileSync(path.join(ROOT, 'public', 'push', 'free-edit.js'), 'utf8');
check('面板自己发起的改动不触发整面板重画（输入框不失焦）',
  /st\.selfChange = true;/.test(SIDE) && /if \(st\.selfChange\) return;/.test(SIDE),
  '不标记的话，改一个数字整块面板重建，正在输入的框失焦、光标跳走');
check('属性面板的 patch 走 selfChange',
  /function patch\(obj\) \{\s*st\.selfChange = true;/.test(SIDE));
check('图表数据面板的 apply 走 selfChange',
  /function apply\(silent\) \{[\s\S]{0,200}?st\.selfChange = true;/.test(SIDE));
check('标签面板的 patchLabel 走 selfChange',
  /function patchLabel\(o\) \{\s*st\.selfChange = true;/.test(SIDE));
check('编辑器订阅 labelselect，点标签右栏跟着切',
  /ctl\.on\('labelselect'/.test(SIDE));
check('切到别的元素时清掉标签选中态',
  /ctl\.labelSel = null;/.test(SIDE) && /if \(!id \|\| \(ctl\.labelSel && ctl\.labelSel\.id !== id\)\) ctl\.labelSel = null;/.test(SIDE));
check('推产品侧栏有「标签」面板',
  /function renderLabels\(id\)/.test(SIDE) &&
  /标签（点画布上的标签选中，可拖动）/.test(SIDE));
check('标签面板只在饼 / 环形 / 玫瑰上出现',
  /if \(chart && isPieLike\(chart\.chartType\)\) renderLabels\(chartId\);/.test(SIDE));
check('标签面板提供字号 / 字重 / 颜色 / 恢复默认',
  /patchLabel\(\{ size:/.test(SIDE) &&
  /patchLabel\(\{ weight: ws\.value \}\)/.test(SIDE) &&
  /patchLabel\(\{ color: hh \}\)/.test(SIDE) &&
  /这个标签恢复默认/.test(SIDE));
check('标签清单点一行等于选中那个标签',
  /st\.ctl\.labelSel = \{ id: id, index: L\.index \};/.test(SIDE));

const CSS = fs.readFileSync(path.join(ROOT, 'public', 'push', 'push.css'), 'utf8');
check('选中行有高亮样式', /\.psfe-chart-item\.is-on/.test(CSS));

/* ===================================================================== */
console.log('\n==== 通过 ' + pass + ' / 失败 ' + fail + ' ====');
process.exit(fail ? 1 : 0);
