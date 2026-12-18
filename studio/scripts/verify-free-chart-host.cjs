// 自由版式图表「楼层空白 / 停在一张旧快照上」校验。
//
// 为什么需要它：这两件事都是「看起来没报错，但画布就是不对」的坑，页面上看不出来。
//   1. 楼层补画 repaintCharts 以前把「容器存在」当成「已经画过」直接跳过。
//      可存下来的 HTML 里就带着上一版烘进去的引擎容器（toHtml / 修正轮底稿都不摘），
//      那种容器里没有活实例 —— 一跳过，楼层上就是一块白。
//   2. 实测 echarts.init 不会清空容器：它把自己的根 append 在已有内容之后。
//      宿主是定高 + overflow:hidden 的块，旧快照占满可视区，活引擎被挤到下面裁掉，
//      于是画布永远停在那张改不了数据的旧图上（改数字「没有任何反应」）。
//
// 跑法：node scripts/verify-free-chart-host.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const KERNEL_SRC = path.join(ROOT, 'public', 'free-replica.js');
const STUDIO_SRC = path.join(ROOT, 'public', 'complib-studio.js');
const ECHARTS = path.join(ROOT, 'public', 'vendor', 'echarts.min.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass += 1; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); }
  else { fail += 1; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
};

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

function boot() {
  win.echarts = require(ECHARTS);
  delete win.FreeReplica;
  vm.runInThisContext(fs.readFileSync(KERNEL_SRC, 'utf8'), { filename: 'free-replica.js' });
  return win.FreeReplica;
}

/* 一块「存下来」的图表：数据齐全，但容器里躺着上一版烘进去的静态快照 */
const BAKED = '<div data-k="industry-doughnut" data-role="chart" data-chart-type="doughnut" data-chart-pct="raw"' +
  ' data-chart-cats=\'["电子","机械"]\'' +
  ' data-chart-series=\'[{"name":"权重","values":[17.66,9.9],"color":"#2F66F5"}]\'' +
  ' data-chart-unit="%"' +
  ' style="position:absolute;left:0;top:0;width:560px;height:340px">' +
  '<div data-fr-echarts="1" style="display:block;width:560px;height:340px;overflow:hidden">' +
  '<svg data-stale="1" width="560" height="340"><rect width="10" height="10" fill="red"></rect></svg>' +
  '</div></div>';

function mount(html, FR) {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  let n = 0;
  let err = null;
  try { n = FR.repaintCharts(host); } catch (e) { err = e; }
  return { host, u: host.querySelector('[data-role="chart"]'), n, err };
}

console.log('=== A. 楼层补画：容器存在但没有活实例，必须重画（否则楼层就是一块白） ===');
{
  const FR = boot();
  const { u, n, err } = mount(BAKED, FR);
  check('不抛异常', !err, err ? err.message : '');
  check('补画成功（没有被「已有容器」跳过）', n === 1, 'n=' + n);
  const host = u.querySelector('[data-fr-echarts]');
  check('容器还在', !!host);
  check('旧快照被清掉', !u.querySelector('[data-stale]'), '残留=' + u.querySelectorAll('[data-stale]').length);
  check('容器里只剩 1 个引擎根', host.children.length === 1, 'children=' + host.children.length);
  check('画出了真扇区', u.querySelectorAll('[data-fr-echarts] svg path').length > 0,
    'path 数=' + u.querySelectorAll('[data-fr-echarts] svg path').length);
  check('标签是数据里的值', /17\.66/.test(u.textContent), u.textContent.slice(0, 80));
}

console.log('\n=== B. 有活实例才跳过（不能重复 setOption 把标签偏移叠两次） ===');
{
  const FR = boot();
  const { u, host } = mount(BAKED, FR);
  const realInit = win.echarts.init;
  let inits = 0;
  win.echarts.init = function () { inits += 1; return realInit.apply(this, arguments); };
  let n2 = 0;
  try { n2 = FR.repaintCharts(host); } catch (e) { n2 = -1; }
  win.echarts.init = realInit;
  check('第二次不重复建实例', inits === 0, 'init 次数=' + inits);
  check('第二次不重画', n2 === 0, 'n=' + n2);
  check('图还在', u.querySelectorAll('[data-fr-echarts] svg path').length > 0);
}

console.log('\n=== C. 改了数据再补画：画布上的数字必须跟着变 ===');
{
  const FR = boot();
  const { u, host } = mount(BAKED, FR);
  u.setAttribute('data-chart-series', '[{"name":"权重","values":[20.66,9.9],"color":"#2F66F5"}]');
  u.setAttribute('data-fr-dirty', '1');
  let n = 0;
  let err = null;
  try { n = FR.repaintCharts(host); } catch (e) { err = e; }
  check('不抛异常', !err, err ? err.message : '');
  check('重画成功', n === 1, 'n=' + n);
  check('标签变成新值', /20\.66/.test(u.textContent), u.textContent.slice(0, 80));
  check('旧值不再出现', !/17\.66/.test(u.textContent));
  check('旧快照仍不在', !u.querySelector('[data-stale]'));
  check('没有堆出第二个引擎根', u.querySelector('[data-fr-echarts]').children.length === 1,
    'children=' + u.querySelector('[data-fr-echarts]').children.length);
}

console.log('\n=== D. 源码层面：保存产物与修正轮底稿都不许烘图表本体 ===');
{
  const kernel = fs.readFileSync(KERNEL_SRC, 'utf8');
  const studio = fs.readFileSync(STUDIO_SRC, 'utf8');
  const toHtml = kernel.slice(kernel.indexOf('Ctl.prototype.toHtml'), kernel.indexOf('function bakeOne'));
  check('toHtml 摘掉引擎容器', /querySelectorAll\('\[data-fr-echarts\]'\)/.test(toHtml));
  const frCur = studio.slice(studio.indexOf('function frCurrentHtml'), studio.indexOf('function eachNode'));
  check('修正轮底稿摘掉引擎容器', /\[data-fr-echarts\]/.test(frCur));
  const repaint = kernel.slice(kernel.indexOf('function repaintCharts'), kernel.lastIndexOf('window.FreeReplica ='));
  check('楼层补画按「活实例」判跳过', /chartInstOf\(host0\)/.test(repaint) && !/!dirty && el\.querySelector\('\[data-fr-echarts\]'\)\) continue/.test(repaint));
}

console.log('\n==== ' + pass + ' 通过 / ' + fail + ' 失败 ====');
process.exit(fail ? 1 : 0);
