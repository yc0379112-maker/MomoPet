// 隔离回归：business-material 的 inspect/importWord 与 planner reportDate 覆盖。
// 仅在系统临时目录创建 STUDIO_DATA_DIR 与虚构 docx，不读取真实数据、不联网、不打包。
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'business-material-verify-'));
process.env.STUDIO_DATA_DIR = TMP;

const ROOT = path.join(__dirname, '..');
const { Document, Packer, Paragraph, TextRun, ImageRun } = require(path.join(ROOT, 'node_modules', 'docx'));

// root.js 首次加载会把仓库种子目录复制进临时数据目录；先触发它，再清空副本，确保后续只读虚构夹具
require(path.join(ROOT, 'lib', 'root'));
for (const dir of ['community', 'chiying', 'autoop']) {
  fs.rmSync(path.join(TMP, dir), { recursive: true, force: true });
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
}
function writeFile(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}
function check(cond, msg) {
  assert.ok(cond, msg);
  console.log('  [ok] ' + msg);
}
function equal(actual, expected, msg) {
  assert.strictEqual(actual, expected, msg + '（实际=' + JSON.stringify(actual) + '，期望=' + JSON.stringify(expected) + '）');
  console.log('  [ok] ' + msg);
}

// 1x1 透明 PNG（虚构测试图）
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64');

async function buildArticleDocx() {
  const children = [
    new Paragraph({ children: [new TextRun('测试社区文章标题')] }),
    new Paragraph({ children: [new TextRun('这是文章第一段正文，用于摘要预览。')] }),
    new Paragraph({ children: [new ImageRun({ type: 'png', data: TINY_PNG, transformation: { width: 8, height: 8 } })] }),
    new Paragraph({ children: [new TextRun('这是文章结尾段。')] }),
  ];
  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}

async function buildDraftDocx() {
  const children = [
    new Paragraph({ children: [new TextRun('留存配置底稿-测试成长')] }),
    new Paragraph({ children: [new TextRun('主标题：测试成长主标题')] }),
    new Paragraph({ children: [new TextRun('简要说明：测试成长简要说明')] }),
    new Paragraph({ children: [new TextRun('近况分析 近期走势？')] }),
    new Paragraph({ children: [new TextRun('底稿正文第一段，包含虚构内容。')] }),
    new Paragraph({ children: [new ImageRun({ type: 'png', data: TINY_PNG, transformation: { width: 8, height: 8 } })] }),
    new Paragraph({ children: [new TextRun('风险提示')] }),
    new Paragraph({ children: [new TextRun('基金有风险，投资须谨慎。')] }),
  ];
  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}

async function main() {
  // 虚构产品库（写入临时 STUDIO_DATA_DIR，不读真实产品）
  writeJson(path.join(TMP, 'autoop', 'products.json'), {
    version: 1,
    products: [{
      id: 'P001',
      name: '博道测试成长混合',
      shortName: '测试成长',
      aliases: ['测试成长'],
      defaultShare: 'A',
      platformName: '测试成长平台',
      shares: [
        { class: 'A', code: '900001', name: '博道测试成长混合A', label: 'A类' },
        { class: 'C', code: '900002', name: '博道测试成长混合C', label: 'C类' },
      ],
    }],
  });

  const BM = require(path.join(ROOT, 'lib', 'autoop', 'business-material'));
  const PL = require(path.join(ROOT, 'lib', 'autoop', 'planner-v2'));
  const CM = require(path.join(ROOT, 'lib', 'community'));
  const CY = require(path.join(ROOT, 'lib', 'chiying'));

  const col = CM.createColumn({ name: '虚构测试栏目' });

  console.log('== 1. importWord(article) + inspect(article) ==');
  const articleDoc = await buildArticleDocx();
  const articleRes = await BM.importWord({
    kind: 'article',
    filename: '虚构社区文章.docx',
    dataBase64: articleDoc.toString('base64'),
  });
  check(articleRes && typeof articleRes.id === 'string' && articleRes.id.length > 0, 'importWord(article) 返回 {id}');
  const savedArticle = CM.getArticle(articleRes.id);
  check(!!savedArticle, '使用已有社区导入并已落盘');
  equal(savedArticle.columnId, col.id, '导入复用已有栏目');

  const art = BM.inspect({ kind: 'article', articleId: articleRes.id });
  equal(art.title, '测试社区文章标题', 'article title');
  check(art.summary.indexOf('第一段正文') >= 0, 'article summary 取正文首段');
  check(art.text.indexOf('这是文章结尾段') >= 0, 'article text 含完整正文');
  equal(art.imageCount, 1, 'article imageCount');
  equal(art.images.length, 1, 'article images 数量');
  check(/^data:image\/png;base64,/.test(art.images[0]), 'article 图片以 data URI 返回');
  check(Array.isArray(art.reports) && art.reports.length === 0, 'article reports 为空数组');
  check(Array.isArray(art.warnings), 'article warnings 为数组');

  console.log('== 2. importWord(draft) + inspect(draft) 未选产品先预览 ==');
  const draftDoc = await buildDraftDocx();
  const draftRes = await BM.importWord({
    kind: 'draft',
    filename: '测试成长底稿-12.18.docx',
    dataBase64: draftDoc.toString('base64'),
  });
  check(draftRes && typeof draftRes.id === 'string' && draftRes.id.length > 0, 'importWord(draft) 返回 {id}');
  check(!!CY.getDraft(draftRes.id), '使用已有留存导入并已落盘');

  const pre = BM.inspect({ kind: 'draft', draftId: draftRes.id });
  equal(pre.title, '测试成长主标题', 'draft title 取主标题');
  equal(pre.summary, '测试成长简要说明', 'draft summary 取简要说明');
  check(pre.text.indexOf('底稿正文第一段') >= 0, 'draft text 含正文');
  equal(pre.imageCount, 1, 'draft imageCount');
  equal(pre.images.length, 1, 'draft images 数量');
  check(/^data:image\/png;base64,/.test(pre.images[0]), 'draft 图片以 data URI 返回');
  equal(pre.reports.length, 1, '未选产品也返回报告名预览');
  equal(pre.reports[0].shareClass, '', '未选产品未指定份额时 shareClass 为空');
  equal(pre.reports[0].reportName, '测试成长留存12.18', '未选产品报告名取底稿日期');
  equal(pre.reports[0].shareName, '', '未选产品 shareName 为空字符串');
  equal(pre.reports[0].shareCode, '', '未选产品 shareCode 为空字符串');

  console.log('== 3. 已选产品 A+C + reportDate 覆盖 ==');
  const picked = BM.inspect({ kind: 'draft', draftId: draftRes.id, productId: 'P001', shareClass: 'A+C' });
  equal(picked.reports.length, 2, 'A+C 返回两条报告');
  equal(picked.reports[0].shareClass, 'A', '第一条为 A');
  equal(picked.reports[0].reportName, '测试成长A留存12.18', 'A 报告名使用底稿日期（兼容以前）');
  equal(picked.reports[0].shareName, '博道测试成长混合A', 'A shareName');
  equal(picked.reports[0].shareCode, '900001', 'A shareCode');
  equal(picked.reports[1].shareClass, 'C', '第二条为 C');
  equal(picked.reports[1].reportName, '测试成长C留存12.18', 'C 报告名使用底稿日期');
  equal(picked.reports[1].shareName, '博道测试成长混合C', 'C shareName');
  equal(picked.reports[1].shareCode, '900002', 'C shareCode');

  const dated = BM.inspect({ kind: 'draft', draftId: draftRes.id, productId: 'P001', shareClass: 'A+C', reportDate: '2027-01-05' });
  equal(dated.reports[0].reportName, '测试成长A留存1.5', 'inspect reportDate 覆盖 A 报告名日期');
  equal(dated.reports[1].reportName, '测试成长C留存1.5', 'inspect reportDate 覆盖 C 报告名日期');

  console.log('== 4. planner.plan reportDate 与 inspect 一致、默认兼容 ==');
  const reportTask = {
    id: 't-report',
    name: '提报名称测试',
    params: [
      { key: 'reportName', label: '提报名称', source: 'draft', required: true },
      { key: 'shareClass', label: '份额类别', source: 'product', required: true },
    ],
    steps: [
      { action: 'type', selector: '#reportName', label: '填写提报名称', value: '{{reportName}}', verify: '{{reportName}}' },
      { action: 'type', selector: '#shareClass', label: '填写份额类别', value: '{{shareClass}}' },
    ],
  };
  const planCompat = await PL.plan(reportTask, { draftId: draftRes.id, productId: 'P001', shareClass: 'A+C', now: new Date(2026, 11, 18) });
  equal(planCompat.steps[0].value, '测试成长A留存12.18', '未传 reportDate 时 planner 保持原逻辑');
  equal(planCompat.steps[2].value, '测试成长C留存12.18', '未传 reportDate 时 C 与 inspect 一致');
  equal(planCompat.steps[0].value, picked.reports[0].reportName, '默认报告名与 inspect 完全一致（A）');
  equal(planCompat.steps[2].value, picked.reports[1].reportName, '默认报告名与 inspect 完全一致（C）');

  const planDated = await PL.plan(reportTask, { draftId: draftRes.id, productId: 'P001', shareClass: 'A+C', now: new Date(2026, 11, 18), reportDate: '2027-01-05' });
  equal(planDated.steps[0].value, dated.reports[0].reportName, 'planner reportDate 覆盖后与 inspect 一致（A）');
  equal(planDated.steps[2].value, dated.reports[1].reportName, 'planner reportDate 覆盖后与 inspect 一致（C）');
  equal(planDated.steps[0].verify, '测试成长A留存1.5', 'verify 同步使用覆盖日期');

  let badErr = null;
  try { BM.inspect({ kind: 'draft', draftId: draftRes.id, reportDate: '2027/01/05' }); } catch (e) { badErr = e; }
  check(!!badErr && /YYYY-MM-DD/.test(badErr.message), 'inspect 拒绝非法 reportDate 格式');
  let badPlanErr = null;
  try { await PL.plan(reportTask, { draftId: draftRes.id, productId: 'P001', shareClass: 'A', reportDate: '2027-02-30' }); } catch (e) { badPlanErr = e; }
  check(!!badPlanErr && /有效日期/.test(badPlanErr.message), 'planner 拒绝不存在的 reportDate 日期');

  console.log('== 5. 图片总长度限制与不暴露文件路径 ==');
  const beforeJson = JSON.stringify(dated);
  check(beforeJson.indexOf(TMP) < 0 && beforeJson.indexOf('chiying') < 0 && beforeJson.indexOf('draftFile') < 0, 'inspect 结果不含本地文件路径/目录名');
  check(!/[A-Za-z]:\\/.test(beforeJson), 'inspect 结果不含盘符路径');

  const draftFile = path.join(TMP, 'chiying', 'drafts', draftRes.id + '.json');
  const draftObj = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
  const big = Buffer.concat([TINY_PNG, Buffer.alloc(900 * 1024, 0x41)]);
  writeFile(path.join(TMP, 'chiying', 'images', 'bigimg.png'), big);
  writeFile(path.join(TMP, 'chiying', 'images', 'tiny2.png'), TINY_PNG);
  const idxFile = path.join(TMP, 'chiying', 'images', 'index.json');
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  idx.images.push({ md5: 'bigimg', ext: 'png', file: 'bigimg.png' });
  idx.images.push({ md5: 'tiny2', ext: 'png', file: 'tiny2.png' });
  writeJson(idxFile, idx);
  const target = draftObj.sections.find((s) => s.key === 'floor1') || draftObj.sections[draftObj.sections.length - 1];
  target.blocks.push({ type: 'image', image: 'bigimg', ext: 'png' });
  target.blocks.push({ type: 'image', image: 'tiny2', ext: 'png' });
  writeJson(draftFile, draftObj);

  const capped = BM.inspect({ kind: 'draft', draftId: draftRes.id });
  const totalLen = capped.images.reduce((n, s) => n + s.length, 0);
  check(totalLen <= 1000 * 1000, '返回图片 data URI 总长度受限（<= 1,000,000 字符）');
  equal(capped.imageCount, 3, 'imageCount 仍反映原始图片总数');
  equal(capped.images.length, 2, '超大图片被省略，其余小图保留');
  check(capped.warnings.some((w) => /省略/.test(w)), '图片超限时给出 warning');
  const cappedJson = JSON.stringify(capped);
  check(cappedJson.indexOf(TMP) < 0, '超限预览同样不暴露文件路径');

  console.log('== 6. 错误输入边界 ==');
  let kindErr = null;
  try { BM.inspect({ kind: 'other' }); } catch (e) { kindErr = e; }
  check(!!kindErr && /article.*draft/.test(kindErr.message), 'inspect 拒绝非法 kind');
  let missingErr = null;
  try { BM.inspect({ kind: 'draft', draftId: 'no-such-draft' }); } catch (e) { missingErr = e; }
  check(!!missingErr && !/business-material-verify/.test(missingErr.message), '底稿不存在时报错且不泄露路径');

  console.log('\n全部通过：' + 'business-material + planner reportDate 回归');
}

main().catch((e) => {
  console.error('\n[FAIL]', e && e.stack ? e.stack : e);
  process.exitCode = 1;
}).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});
