// 「文字被 scaleX 横向压扁」校验。
//
// 为什么需要它：
//   AI 复刻时为了把一行数字「塞进」某个宽度，会写 transform: matrix(0.89, 0, 0, 1, 0, 0)
//   这种非等比缩放。字形被压扁是肉眼可见的失真，而且它解决的是个假问题：
//   实测 Arial Narrow Bold 下 74px 的 "26.83%" 只有 216.5px 宽，而盒宽 306px、底板 311px，
//   根本装得下 —— AI 白压了 11%。
//   已在 cmp-mx8jjhy01034「图片复刻组件 1204-1326」上真实出现过（两处，scaleX 均为 0.89）。
//
//   这个脚本守两件事：
//   1. 生成 / 修正提示词里必须带着「禁止非等比缩放压字」的硬约束（否则下次还会犯）；
//   2. 检测器本身要准：认得出压扁，但绝不能误伤「旋转」和「纯平移」——
//      旋转的矩阵是 matrix(cos, sin, -sin, cos)，sx 也不等于 1，按 sx≠1 一刀切会全判错。
//
// 跑法：node scripts/verify-no-squash.cjs
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const STUDIO_SRC = path.join(ROOT, 'public', 'complib-studio.js');
const studioSrc = fs.readFileSync(STUDIO_SRC, 'utf8');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
};

/* ---------- 检测器：什么算「压扁」 ---------- */
const DECL = /transform\s*:\s*([^;}]+)/i;

function parseMatrix(v) {
  const m = v.match(/matrix\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/i);
  if (!m) return null;
  return { a: +m[1], b: +m[2], c: +m[3], d: +m[4], e: +m[5], f: +m[6] };
}

/* 纯非等比缩放 = 对角矩阵（b、c 都为 0）且 a ≠ d。
   旋转 / 斜切会让 b、c 非零，那不是压扁，不能动。 */
function isSquash(transformValue) {
  const v = String(transformValue || '').trim();
  if (!v || /^none$/i.test(v)) return false;
  const mm = parseMatrix(v);
  if (mm) {
    if (Math.abs(mm.b) > 0.001 || Math.abs(mm.c) > 0.001) return false; // 有旋转/斜切
    return Math.abs(Math.abs(mm.a) - Math.abs(mm.d)) > 0.001;           // 纯缩放且不等比
  }
  const sx = v.match(/scaleX\(\s*([-\d.]+)\s*\)/i);
  const sy = v.match(/scaleY\(\s*([-\d.]+)\s*\)/i);
  if (sx || sy) {
    const a = sx ? +sx[1] : 1;
    const d = sy ? +sy[1] : 1;
    return Math.abs(Math.abs(a) - Math.abs(d)) > 0.001;
  }
  if (/skew/i.test(v)) return true;
  const s = v.match(/scale\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/i);
  if (s) return Math.abs(Math.abs(+s[1]) - Math.abs(+s[2])) > 0.001;
  return false;
}

function findSquash(html) {
  const out = [];
  const tagRe = /<([a-z]+)\b([^>]*)>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    const st = (m[2].match(/style="([^"]*)"/) || [])[1] || '';
    const tf = (st.match(DECL) || [])[1];
    if (!tf) continue;
    if (!isSquash(tf)) continue;
    out.push({
      k: (m[2].match(/data-k="([^"]*)"/) || [])[1] || '',
      role: (m[2].match(/data-role="([^"]*)"/) || [])[1] || '',
      tf: tf.trim()
    });
  }
  return out;
}

/* ---------- 修复器：只删声明，不能粘连分号 ---------- */
const DECL_ALL = /transform\s*:\s*([^;}"']+)\s*;?/gi;
function unsquash(html) {
  return html.replace(DECL_ALL, (full, val) => (isSquash(val) ? '' : full));
}

console.log('\n=== A. 提示词硬约束 ===');
const code = studioSrc.slice(studioSrc.indexOf('function frCodePrompt'), studioSrc.indexOf('function frFixPrompt'));
const fix = studioSrc.slice(studioSrc.indexOf('function frFixPrompt'), studioSrc.indexOf('async function frRevise'));

check('生成提示词有规则 10', /'10\.\s*文字\*\*绝对禁止\*\*用 transform 做非等比缩放/.test(code));
check('点名 scaleX / matrix / skew', /scaleX/.test(code) && /matrix\(sx, 0, 0, sy/.test(code) && /skew/.test(code));
check('给出三种合法替代（字号 / 加宽 / 换行）',
  /调小 font-size/.test(code) && /width 写宽/.test(code) && /white-space:nowrap/.test(code));
check('明确允许旋转与等比缩放', /rotate/.test(code) && /等比缩放/.test(code));
check('禁止用 translate 定位', /不要用 translate/.test(code));
check('修正提示词也带这条', /文字校对规则/.test(fix) && /非等比缩放/.test(fix));
check('修正提示词要求删掉已有压扁', /必须把这个 transform 删掉/.test(fix));

console.log('\n=== B. 检测器：认得出压扁 ===');
check('matrix(0.89,0,0,1,0,0) 是压扁', isSquash('matrix(0.89, 0, 0, 1, 0, 0)'));
check('matrix(1,0,0,0.8,0,0) 是压扁', isSquash('matrix(1, 0, 0, 0.8, 0, 0)'));
check('scaleX(0.89) 是压扁', isSquash('scaleX(0.89)'));
check('scaleY(0.7) 是压扁', isSquash('scaleY(0.7)'));
check('scale(0.9, 1) 是压扁', isSquash('scale(0.9, 1)'));
check('skewX(8deg) 是压扁', isSquash('skewX(8deg)'));

console.log('\n=== C. 检测器：不误伤旋转 / 平移 / 等比 ===');
check('纯平移 matrix(1,0,0,1,12,8) 不算', !isSquash('matrix(1, 0, 0, 1, 12, 8)'));
check('等比缩放 matrix(0.9,0,0,0.9,0,0) 不算', !isSquash('matrix(0.9, 0, 0, 0.9, 0, 0)'));
check('scale(0.9) 不算', !isSquash('scale(0.9)'));
check('rotate(30deg) 不算', !isSquash('rotate(30deg)'));
check('rotate(30deg) 展开成矩阵后不算', !isSquash('matrix(0.866, 0.5, -0.5, 0.866, 0, 0)'));
check('translate(10px,20px) 不算', !isSquash('translate(10px, 20px)'));
check('none 不算', !isSquash('none'));
check('空值不算', !isSquash(''));

console.log('\n=== D. 修复器：只删声明，不粘连分号 ===');
const sample = '<div data-k="v" data-role="text" style="position: absolute; left: 10px; white-space: nowrap; transform: matrix(0.89, 0, 0, 1, 0, 0); font-family: Arial; font-size: 74px">26.83%</div>';
const fixed = unsquash(sample);
check('压扁被删掉', !/matrix\(0\.89/.test(fixed));
check('white-space 后面仍有分号', /white-space:\s*nowrap\s*;/.test(fixed));
check('font-family 前面仍有分号', /;\s*font-family/.test(fixed));
check('其它属性一个没丢',
  /position:\s*absolute/.test(fixed) && /left:\s*10px/.test(fixed) &&
  /font-size:\s*74px/.test(fixed) && /26\.83%/.test(fixed));
check('标签结构完好', /^<div [^>]*>26\.83%<\/div>$/.test(fixed.trim()));

const withRot = '<div style="transform: rotate(30deg); color: red">x</div>';
check('旋转的 transform 被保留', /rotate\(30deg\)/.test(unsquash(withRot)));
const withMove = '<div style="transform: matrix(1, 0, 0, 1, 12, 8); color: red">x</div>';
check('纯平移的 transform 被保留', /matrix\(1, 0, 0, 1, 12, 8\)/.test(unsquash(withMove)));

console.log('\n=== E. 两处压扁都处理（多条同时命中） ===');
const two = '<div style="white-space: nowrap; transform: matrix(0.89, 0, 0, 1, 0, 0); font-size: 74px">26.83%</div>'
  + '<div style="white-space: nowrap; transform: matrix(0.89, 0, 0, 1, 0, 0); font-size: 74px">1.44%</div>';
check('检测到 2 处', findSquash(two).length === 2, String(findSquash(two).length));
const twoFixed = unsquash(two);
check('两处都删掉', findSquash(twoFixed).length === 0);
check('没有把分号吃掉', (twoFixed.match(/nowrap\s*;/g) || []).length === 2);
check('两个 font-size 都还在', (twoFixed.match(/font-size:\s*74px/g) || []).length === 2);

console.log('\n=== F. 真实产物回归（若能读到运行中的实例） ===');
(async () => {
  const url = process.env.COMPLIB_URL || 'http://localhost:5178/api/complib';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const j = await res.json();
    const items = j.items || [];
    let bad = [];
    items.forEach((it) => {
      const h = (it.content && it.content.html) || '';
      const hits = findSquash(h);
      if (hits.length) bad.push(it.id + ' ' + it.name + ' ×' + hits.length);
    });
    check('组件库 ' + items.length + ' 个组件里没有压扁文字', bad.length === 0, bad.join(' | '));
  } catch (e) {
    console.log('  · 跳过（运行中的实例没起来）：' + (e && e.message ? e.message : e));
  }

  console.log('\n==== ' + pass + ' 通过 / ' + fail + ' 失败 ====');
  process.exit(fail ? 1 : 0);
})();
