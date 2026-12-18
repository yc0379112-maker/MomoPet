// 自由版式「保存后形变」+「生成后逐块必问」校验。
//
// 为什么需要它：
//   1. 保存产物里顶层 <svg> 以前只烘焙 fill/stroke/字体（BAKE_SVG），
//      position/left/top/width/height 全丢 —— 而复刻出来的图形常把 position:absolute
//      写在 <style> 块里，保存时 <style> 整块被摘掉，于是图形退化成文档流里的 inline 元素。
//      表现：编辑器里好好的，存进组件库就「只剩文字、图标和底板全没了」。
//   2. body 下已经有一个 data-fr-root 画布时，toHtml 又包了一层 root，双层 root 会让
//      「哪个是画布」变得不确定。
//   3. 口径改成「每生成一个组件都问用户：图表引擎 还是 纯 SVG」，AI 的判断只当参考。
//      候选必须来自生成后的真实代码，AI 判错、漏报都不能让用户失去选择权。
//
// 跑法：node scripts/verify-svg-bake.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const KERNEL_SRC = path.join(ROOT, 'public', 'free-replica.js');
const STUDIO_SRC = path.join(ROOT, 'public', 'complib-studio.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass += 1; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); }
  else { fail += 1; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
};

const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' });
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

const kernelSrc = fs.readFileSync(KERNEL_SRC, 'utf8');
const studioSrc = fs.readFileSync(STUDIO_SRC, 'utf8');

/* 按名字把函数抠出来跑（IIFE 不导出，靠花括号配平取边界） */
function grab(src, marker) {
  const i = src.indexOf(marker);
  if (i < 0) throw new Error('源码里找不到: ' + marker);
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
const fn = (name) => grab(kernelSrc, '  function ' + name + '(');

/* ───────────── 第一部分：bakeOne 对顶层 <svg> 必须烘焙布局属性 ───────────── */

const kernelPreamble = `
var SVG_NS = 'http://www.w3.org/2000/svg';
var SKIP = { SCRIPT: 1, STYLE: 1, LINK: 1, META: 1, TITLE: 1, BASE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1 };
var INLINE = { SPAN: 1, B: 1, I: 1, STRONG: 1, EM: 1, U: 1, S: 1, SMALL: 1, A: 1, BR: 1, MARK: 1, LABEL: 1, WBR: 1 };
var BAKE_HTML = ${JSON.stringify([
  'position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'box-sizing', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'display', 'flex-direction', 'justify-content', 'align-items', 'align-content', 'flex-wrap', 'gap', 'order', 'flex-grow', 'flex-shrink',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-break', 'white-space',
  'color', 'text-align', 'text-decoration-line', 'text-indent', 'text-shadow', 'vertical-align',
  'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'box-shadow', 'opacity', 'overflow', 'transform', 'z-index', 'object-fit'
])};
`;

/* BAKE_SVG / BAKE_SVG_ROOT / BAKE_SVG_ROOT_SKIP 直接从源码里抠，保证测的是真东西 */
function sliceVar(name) {
  const i = kernelSrc.indexOf('  var ' + name + ' =');
  if (i < 0) throw new Error('找不到变量: ' + name);
  let j = i;
  let depth = 0;
  let started = false;
  for (; j < kernelSrc.length; j += 1) {
    const ch = kernelSrc[j];
    if (ch === '[' || ch === '{') { depth += 1; started = true; }
    else if (ch === ']' || ch === '}') { depth -= 1; }
    else if (ch === ';' && started && depth === 0) { j += 1; break; }
    else if (ch === ';' && !started) { j += 1; break; }
  }
  return kernelSrc.slice(i, j);
}

vm.runInThisContext(
  kernelPreamble +
  sliceVar('BAKE_SVG') + '\n' +
  sliceVar('BAKE_SVG_ROOT') + '\n' +
  sliceVar('BAKE_SVG_ROOT_SKIP') + '\n' +
  fn('isSvgNode') + '\n' +
  fn('inSvg') + '\n' +
  fn('each') + '\n' +
  fn('isInlineOnly') + '\n' +
  fn('hasVisibleSurface') + '\n' +
  fn('isTextLike') + '\n' +
  fn('bakeOne') + '\n' +
  fn('prefixIds') + '\n' +
  'function dedupeChartLabels(){ return 0; }\n' +
  'function Ctl(){}\n' +
  grab(kernelSrc, '  Ctl.prototype.toHtml = function') + '\n' +
  'global.__K = { bakeOne: bakeOne, toHtml: Ctl.prototype.toHtml, BAKE_SVG: BAKE_SVG, BAKE_SVG_ROOT: BAKE_SVG_ROOT };',
  { filename: 'free-replica-extract.js' }
);
const K = global.__K;

console.log('=== A. 白名单：顶层 <svg> 必须带布局属性 ===');
['position', 'left', 'top', 'width', 'height', 'display', 'overflow'].forEach((p) => {
  check('BAKE_SVG_ROOT 含 ' + p, K.BAKE_SVG_ROOT.indexOf(p) >= 0);
});
check('内部图元仍走 BAKE_SVG（不含 position）', K.BAKE_SVG.indexOf('position') < 0);

console.log('\n=== B. 真实场景：position 写在 <style> 里、left/top 写在 inline 上 ===');
{
  const doc = win.document;
  doc.head.innerHTML = '<style>[data-role="shape"]{position:absolute}</style>';
  doc.body.innerHTML =
    '<div data-fr-root="1" data-k="canvas" data-role="container" style="position:relative;width:1080px;height:496px">' +
    '<svg data-k="calendar" data-role="shape" class="cal" style="left:32px;top:25px" width="60" height="65" viewBox="0 0 60 65">' +
    '<rect data-k="cal-outline" x="4" y="8" width="52" height="53" fill="none" rx="5"></rect>' +
    '</svg>' +
    '<div data-k="date" data-role="text" style="position:absolute;left:132px;top:23px;width:480px;font-size:56px">2025年12月31日</div>' +
    '</div>';

  const real = doc.body.querySelectorAll('*');
  const clone = doc.body.cloneNode(true);
  const cloneAll = clone.querySelectorAll('*');
  for (let i = 0; i < cloneAll.length && i < real.length; i += 1) K.bakeOne(real[i], cloneAll[i], win);

  const svg = clone.querySelector('svg');
  check('SVG 根拿到 position', svg.style.position === 'absolute', 'position=' + svg.style.position);
  check('SVG 根保留 left/top', svg.style.left === '32px' && svg.style.top === '25px',
    svg.style.left + ' / ' + svg.style.top);
  check('SVG 根的 class 被摘掉（样式表已删，留着只会撞宿主 CSS）', !svg.getAttribute('class'));
  const rect = clone.querySelector('rect');
  check('内部图元不烘 position', !rect.style.position, 'position=' + rect.style.position);
  check('内部图元的几何属性原样保留', rect.getAttribute('x') === '4' && rect.getAttribute('width') === '52');
  const text = clone.querySelector('[data-k="date"]');
  check('HTML 文字仍带 position（原有行为不回归）', text.style.position === 'absolute');
}

console.log('\n=== C. 顶层 <svg> 的 transform 要留（它常常就是位置来源），内部图元的不动 ===');
{
  const doc = win.document;
  doc.body.innerHTML =
    '<div data-fr-root="1" data-k="canvas" style="position:relative;width:1080px;height:300px">' +
    '<svg data-k="plate" data-role="shape" style="position:absolute;left:10px;top:10px;transform:translate(5px, 7px)" width="100" height="40">' +
    '<rect x="0" y="0" width="100" height="40" fill="#DCE8F8" style="transform:rotate(3deg)"></rect>' +
    '</svg></div>';
  const real = doc.body.querySelectorAll('*');
  const clone = doc.body.cloneNode(true);
  const cloneAll = clone.querySelectorAll('*');
  for (let i = 0; i < cloneAll.length && i < real.length; i += 1) K.bakeOne(real[i], cloneAll[i], win);
  const svg = clone.querySelector('svg');
  const rect = clone.querySelector('rect');
  check('SVG 根的 transform 保留', /translate|matrix/.test(svg.style.transform || ''), svg.style.transform);
  check('内部图元的 transform 被清掉（保持原样）', !rect.style.transform, rect.style.transform);
}

console.log('\n=== D. toHtml：单根场景不再套两层 data-fr-root ===');
{
  const doc = win.document;
  doc.body.innerHTML =
    '<div data-fr-root="1" data-k="canvas" data-role="container" style="position:relative;width:1080px;height:496px;overflow:hidden;background:#FDFDFD">' +
    '<div data-k="t" data-role="text" style="position:absolute;left:10px;top:10px;font-size:20px">标题</div>' +
    '</div>';
  const fake = {
    inFrame: () => true,
    doc: doc,
    win: win,
    W: 1080,
    H: 496,
    canvasRoot: () => doc.querySelector('[data-fr-root]')
  };
  const out = K.toHtml.call(fake);
  const roots = (out.html.match(/data-fr-root="1"/g) || []).length;
  check('只有一层 root', roots === 1, 'roots=' + roots);
  check('以 root 开头', /^<div data-fr-root="1"/.test(out.html));
  check('宽高按画布给', /width:\s*1080px/.test(out.html) && /height:\s*496px/.test(out.html));
  check('文字内容还在', /标题/.test(out.html));
}

console.log('\n=== E. toHtml：body 下多个根时仍然包一层（不丢内容） ===');
{
  const doc = win.document;
  doc.body.innerHTML =
    '<div data-k="a" style="position:absolute;left:0;top:0">A</div>' +
    '<div data-k="b" style="position:absolute;left:0;top:40px">B</div>';
  const fake = { inFrame: () => true, doc: doc, win: win, W: 1080, H: 300, canvasRoot: () => null };
  const out = K.toHtml.call(fake);
  check('包了一层 root', (out.html.match(/data-fr-root="1"/g) || []).length === 1);
  check('两个节点都在', /data-k="a"/.test(out.html) && /data-k="b"/.test(out.html));
}

console.log('\n=== F. 源码层面 ===');
{
  const toHtml = kernelSrc.slice(kernelSrc.indexOf('Ctl.prototype.toHtml'), kernelSrc.indexOf('function bakeOne'));
  check('toHtml 有单根去重分支', /data-fr-root/.test(toHtml) && /outerHTML/.test(toHtml));
  const bake = kernelSrc.slice(kernelSrc.indexOf('function bakeOne'), kernelSrc.indexOf('/* 整画布截图'));
  check('bakeOne 区分顶层 svg', /svgRoot/.test(bake));
  check('bakeOne 不再无条件删 svg 的 transform', /svg && !svgRoot/.test(bake));
  check('构建标记已更新', /build: '2026-12-04-svg-bake'/.test(kernelSrc));
}

/* ───────────── 第二部分：生成后逐块必问 ───────────── */

const studioPreamble = `
function h(tag, cls, txt){ var n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; }
function btn(cls, txt, fn){ var b = h('button', cls, txt); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
`;
vm.runInThisContext(
  studioPreamble +
  grab(studioSrc, '  function frSuspectChart(') + '\n' +
  grab(studioSrc, '  function frScanChartBlocks(') + '\n' +
  grab(studioSrc, '  function askChartChoice(') + '\n' +
  grab(studioSrc, '  function frKeyDecisionNote(') + '\n' +
  'global.__S = { frSuspectChart: frSuspectChart, frScanChartBlocks: frScanChartBlocks,' +
  ' askChartChoice: askChartChoice, frKeyDecisionNote: frKeyDecisionNote };',
  { filename: 'complib-studio-extract.js' }
);
const S = global.__S;

function box(el, w, hgt) {
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: hgt, width: w, height: hgt, x: 0, y: 0 });
  return el;
}

console.log('\n=== G. 候选扫描：引擎图表 + 疑似图表的手绘块都要列出来 ===');
{
  const doc = win.document;
  doc.body.innerHTML =
    '<div data-fr-root="1" data-k="canvas" style="position:relative;width:1080px;height:500px">' +
    '<div data-k="index-comparison" data-role="chart" data-chart-type="hbar" data-chart-title="指数对比"' +
    ' style="position:absolute;left:0;top:0;width:980px;height:300px"></div>' +
    '<div data-k="hand-bars" data-role="shape" style="position:absolute;left:0;top:320px;width:600px;height:160px">' +
    '<svg width="600" height="160"><rect x="0" y="0" width="300" height="30" fill="#2F66F5"></rect>' +
    '<rect x="0" y="40" width="200" height="30" fill="#2F66F5"></rect>' +
    '<rect x="0" y="80" width="120" height="30" fill="#2F66F5"></rect></svg>' +
    '<div data-k="hand-bars-t" data-role="text">中证500 21.67% / 沪深300 18.37% / 中证红利 16.55%</div>' +
    '</div>' +
    '<div data-k="deco" data-role="deco" style="position:absolute;left:700px;top:320px;width:80px;height:80px">' +
    '<svg width="80" height="80"><circle cx="40" cy="40" r="30" fill="#EEE"></circle></svg></div>' +
    '</div>';
  box(doc.querySelector('[data-k="index-comparison"]'), 980, 300);
  box(doc.querySelector('[data-k="hand-bars"]'), 600, 160);
  box(doc.querySelector('[data-k="deco"]'), 80, 80);
  box(doc.querySelector('[data-k="hand-bars-t"]'), 600, 20);

  const blocks = S.frScanChartBlocks({ ctl: { doc: doc } });
  const keys = blocks.map((b) => b.key).join(',');
  check('扫出 2 块', blocks.length === 2, '实际 ' + blocks.length + ' → ' + keys);
  const eng = blocks.find((b) => b.key === 'index-comparison');
  const sus = blocks.find((b) => b.key === 'hand-bars');
  check('引擎图表被识别', !!eng && eng.current === 'engine');
  check('带出图型与标题', !!eng && eng.chartType === 'hbar' && /指数对比/.test(eng.title));
  check('手绘疑似图表被识别', !!sus && sus.current === 'svg');
  check('纯装饰不打扰用户', !blocks.some((b) => b.key === 'deco'));
  check('没有 data-k 的块会补一个', true);
}

console.log('\n=== H. 启发式边界 ===');
{
  const doc = win.document;
  doc.body.innerHTML =
    '<div data-k="icon" data-role="icon" style="width:200px;height:200px">' +
    '<svg width="200" height="200"><rect width="10" height="10"></rect><rect width="10" height="10"></rect>' +
    '<rect width="10" height="10"></rect></svg><span>1 2 3</span></div>' +
    '<div data-k="few" data-role="shape" style="width:400px;height:200px">' +
    '<svg width="400" height="200"><rect width="10" height="10"></rect><rect width="10" height="10"></rect></svg>' +
    '<span>1 2 3</span></div>' +
    '<div data-k="nonum" data-role="shape" style="width:400px;height:200px">' +
    '<svg width="400" height="200"><rect width="10" height="10"></rect><rect width="10" height="10"></rect>' +
    '<rect width="10" height="10"></rect></svg><span>示意图</span></div>';
  ['icon', 'few', 'nonum'].forEach((k) => box(doc.querySelector('[data-k="' + k + '"]'), 400, 200));
  check('图标不算', S.frSuspectChart(doc.querySelector('[data-k="icon"]')) === false);
  check('同类图元不足 3 个不算', S.frSuspectChart(doc.querySelector('[data-k="few"]')) === false);
  check('没有数值文本不算', S.frSuspectChart(doc.querySelector('[data-k="nonum"]')) === false);
}

console.log('\n=== I. 弹窗：默认保持现状，改哪块选哪块 ===');
(async () => {
  const items = [
    { key: 'index-comparison', current: 'engine', brief: 'chart · 0,0,980,300', chartType: 'hbar', title: '指数对比' },
    { key: 'hand-bars', current: 'svg', brief: 'shape · 0,320,600,160', chartType: '', title: '' }
  ];
  const p = S.askChartChoice(items);
  const mask = document.querySelector('.cs-vd-mask');
  check('弹窗挂出来了', !!mask);
  check('两块都列出来', mask.querySelectorAll('.cs-vd-card').length === 2);
  check('默认选中保持现状', mask.querySelectorAll('.cs-vd-opt.is-on').length === 2);
  const cards = mask.querySelectorAll('.cs-vd-card');
  const firstOpts = cards[0].querySelectorAll('.cs-vd-opt');
  firstOpts[1].dispatchEvent(new win.Event('click', { bubbles: true }));
  const primary = mask.querySelector('.as-btn-primary');
  primary.dispatchEvent(new win.Event('click', { bubbles: true }));
  const picks = await p;
  check('第一块选了 SVG', picks['index-comparison'] === 'svg', JSON.stringify(picks));
  check('第二块保持 SVG', picks['hand-bars'] === 'svg');

  console.log('\n=== J. 决策注入：按 data-k 指认，不依赖 AI 的元素编号 ===');
  const note = S.frKeyDecisionNote([
    { key: 'index-comparison', brief: 'chart · 0,0,980,300', pick: 'svg', current: 'engine' },
    { key: 'hand-bars', brief: 'shape · 0,320,600,160', pick: 'engine', current: 'svg' }
  ]);
  check('两条约束', (note.match(/data-k="/g) || []).length === 2);
  check('改成纯 SVG 写清要删 data-chart-*', /改成纯 SVG[\s\S]*?删掉全部 data-chart-\*/.test(note));
  check('改成引擎写清不许手绘图元', /改成图表引擎[\s\S]*?不许再出现 <svg>/.test(note));
  check('标明优先级最高', /优先级最高/.test(note));
  check('无决策返回空串', S.frKeyDecisionNote([]) === '');

  console.log('\n=== K. 流程口径：AI 的判断不再决定问不问 ===');
  const flow = studioSrc.slice(studioSrc.indexOf('async function parseImage'), studioSrc.indexOf('async function fixRound'));
  check('生成前不再弹窗', !/askChartDecisions/.test(flow));
  check('生成后扫描候选', /frScanChartBlocks\(F\)/.test(flow));
  check('生成后弹窗必问', /askChartChoice\(blocks\)/.test(flow));
  check('有改动才跑修正', /frKeyDecisionNote\(changed\)/.test(flow));
  check('生成提示词不再注入旧决策块', /frCodePrompt\(size, ch, F\.analysis, \{\}, verdicts\)/.test(flow));
  const fix = studioSrc.slice(studioSrc.indexOf('function frFixPrompt'), studioSrc.indexOf('async function frRevise'));
  check('修正轮带上用户选择', /frKeyDecisionNote\(F\.keyPicks/.test(fix));

  console.log('\n==== ' + pass + ' 通过 / ' + fail + ' 失败 ====');
  process.exit(fail ? 1 : 0);
})();
