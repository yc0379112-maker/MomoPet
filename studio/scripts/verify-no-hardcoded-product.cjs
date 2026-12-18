/* 校验：中证500 不再被写死成默认产品 / 默认标题 / 默认导出名。 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  ✓ ' + msg); } else { fail += 1; console.log('  ✗ ' + msg); }
}
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

/* 抽出某个函数体，避免注释里的字样造成误判 */
function bodyOf(src, name) {
  const at = src.indexOf('function ' + name + '(');
  if (at < 0) return null;
  const open = src.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(open, i + 1); }
  }
  return null;
}
/* 去掉注释后再判断 */
function stripComments(s) {
  return String(s || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

console.log('\n[1] blankDoc 不再写死产品与标题');
const push = read('public/push/push.js');
const blank = stripComments(bodyOf(push, 'blankDoc'));
ok(blank !== null, '找到 blankDoc 函数体');
ok(!/中证500/.test(blank), 'blankDoc 里没有中证500');
ok(!/000905/.test(blank), 'blankDoc 里没有 000905.SH');
ok(/product:\s*''/.test(blank), "product 置空字符串");
ok(/title:\s*''/.test(blank), "title 置空字符串");
ok(/canvasW:\s*1080/.test(blank), 'canvasW 1080 保留');
ok(/outputW:\s*2160/.test(blank), 'outputW 2160 保留');
ok(/styleId:\s*'blue-classic'/.test(blank), 'styleId 保留');
ok(/floors:\s*\[\]/.test(blank), 'floors 仍是空数组');

console.log('\n[2] seed500 的 meta 不再写死产品与标题');
const tpl = read('public/push/tpl.js');
const seed = stripComments(bodyOf(tpl, 'seed500'));
ok(seed !== null, '找到 seed500 函数体');
/* 注意：seed500 是「中证500 模板」的构造函数，函数体里出现中证500 是**合法内容**
   （楼层文案、图表 series、雷达分值）。要守的只是它返回的 meta 字面量不能把
   产品写死 —— 否则用这个模板新建的长图会顶着中证500 的标签。 */
const metaAt = seed.lastIndexOf('meta:');
const metaBlock = metaAt >= 0 ? seed.slice(metaAt) : '';
ok(metaBlock.length > 0, '定位到 seed500 返回的 meta 字面量');
ok(!/中证500/.test(metaBlock), 'meta 里没有中证500');
ok(!/000905/.test(metaBlock), 'meta 里没有 000905.SH');
ok(/product:\s*''/.test(metaBlock), "meta.product 置空字符串");
ok(/title:\s*''/.test(metaBlock), "meta.title 置空字符串");
ok(/as_of:\s*asOf/.test(metaBlock), 'as_of 仍取 asOf（数据日期不丢）');
ok(/floors:\s*floors/.test(metaBlock), 'floors 仍返回 floors');
/* 反证：函数体里确实还有中证500 的合法内容，校验不能把它误判成违规 */
ok(/中证500/.test(seed), '函数体内仍有中证500 的合法模板内容（未被误删）');

console.log('\n[3] safeName 兜底不再是中证500');
const exp = read('public/push/exporter.js');
const safe = stripComments(bodyOf(exp, 'safeName'));
ok(safe !== null, '找到 safeName 函数体');
ok(!/中证500/.test(safe), 'safeName 里没有中证500');
ok(/未命名长图/.test(safe), "兜底改为「未命名长图」");
ok(/\.replace\(\/\[\/\\\\:\*\?"<>|\]\/g/.test(safe) || /replace\/.{0,20}\/g/.test(safe), '非法文件名字符过滤保留');
ok(/\.slice\(0,\s*60\)/.test(safe), '长度截断 60 保留');

console.log('\n[4] 兜底链路安全：title 留空后不会产出空名');
const docs = read('lib/push/docs.js');
ok(/cleanName\(\(old\.meta && old\.meta\.title\) \|\| '我的长图'\)/.test(docs), "旧文档迁移兜底「我的长图」");
ok(/cleanName\(body\.name, \(doc\.meta && doc\.meta\.title\) \|\| '未命名长图'\)/.test(docs), "新建文档兜底「未命名长图」");
ok(/cleanName\(tpl\.name \|\| \(tpl\.doc\.meta && tpl\.doc\.meta\.title\), '长图'\)/.test(docs), "模板转文档兜底「长图」");
const tplLib = read('lib/push/templates.js');
ok(/fallback \|\| '长图模板'/.test(tplLib), "模板名兜底「长图模板」");

console.log('\n[5] 合法用途的中证500 不能被误删');
const bind = read('public/push/bind.js');
ok(/中证500/.test(bind), 'bind.js 的 Wind 查询示例仍保留（这是合法示例）');
ok(/中证500/.test(read('public/complib.js')), 'complib.js 的标签占位符仍保留');
ok(/中证500/.test(read('public/assets.js')), 'assets.js 提示词里的图例举例仍保留');

console.log('\n[6] 长图 product 仍是自由文本（不引入白名单）');
ok(/product:\s*String\(m\.product \|\| ''\)\.trim\(\)/.test(docs), '服务端仍只做 trim，不校验取值');

console.log('\n[7] 真实数据：7 篇已全部为未分类');
(async () => {
  try {
    const r = await fetch('http://localhost:5178/api/push/docs');
    const j = await r.json();
    const list = j.list || [];
    ok(list.length === 7, '文档数仍为 7（实际 ' + list.length + '）');
    const allProd = list.every((d) => d.product === '未分类');
    const allTitle = list.every((d) => d.title === '未分类');
    ok(allProd, '全部 product 为「未分类」');
    ok(allTitle, '全部 title 为「未分类」');
    ok(list.every((d) => (d.floors || 0) > 0), '每篇楼层数都 > 0（内容没丢）');
    const floors = list.map((d) => d.floors).sort((a, b) => a - b).join(',');
    ok(floors === '3,5,6,7,7,7,8', '楼层分布与订正前一致（' + floors + '）');
  } catch (e) {
    console.log('  (跳过线上数据校验：' + e.message + ')');
  }
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
