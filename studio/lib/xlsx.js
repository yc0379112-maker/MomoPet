'use strict';

// 最小 xlsx 读取器：只做本工具需要的事——按 sheet 名读出单元格的缓存值与公式文本。
// 不计算公式，也不解析样式；数值/日期都按 Excel 序列号原样返回，由调用方决定怎么解释。
const JSZip = require('jszip');

function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&');
}

// 'AB12' -> 27（0 基列号）
function colIndex(ref) {
  const m = /^([A-Z]+)/i.exec(String(ref || ''));
  if (!m) return -1;
  let n = 0;
  const s = m[1].toUpperCase();
  for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
  return n - 1;
}

function readSheet(xml, shared) {
  const rows = [];
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const rAttr = /\br="(\d+)"/.exec(rm[1]);
    const rowIdx = rAttr ? Number(rAttr[1]) - 1 : rows.length;
    const cells = {};
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    let seq = 0;
    while ((cm = cellRe.exec(rm[2]))) {
      const attrs = cm[1] || '';
      const inner = cm[2] || '';
      const refM = /\br="([A-Z]+\d+)"/.exec(attrs);
      const ci = refM ? colIndex(refM[1]) : seq;
      if (ci < 0) continue;
      seq = ci + 1;
      const tM = /\bt="([^"]+)"/.exec(attrs);
      const type = tM ? tM[1] : '';
      const vM = /<v>([\s\S]*?)<\/v>/.exec(inner);
      const fM = /<f\b([^>]*)>([\s\S]*?)<\/f>/.exec(inner) || /<f\b([^>]*)\/>/.exec(inner);
      let value = vM ? decodeEntities(vM[1]) : null;
      if (type === 's' && value != null) {
        value = shared[Number(value)];
        if (value == null) value = '';
      } else if (type === 'inlineStr') {
        const isM = /<is>([\s\S]*?)<\/is>/.exec(inner);
        if (isM) {
          const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
          let tm;
          let acc = '';
          while ((tm = tRe.exec(isM[1]))) acc += decodeEntities(tm[1]);
          value = acc;
        }
      }
      const formula = fM && fM[2] != null ? decodeEntities(fM[2]) : null;
      cells[ci] = { v: value, f: formula, t: type };
    }
    rows[rowIdx] = cells;
  }
  return rows;
}

async function open(buffer) {
  const zip = await JSZip.loadAsync(buffer);

  const shared = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const xml = await ssFile.async('string');
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(xml))) {
      const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
      let tm;
      let acc = '';
      while ((tm = tRe.exec(m[1]))) acc += decodeEntities(tm[1]);
      shared.push(acc);
    }
  }

  const wbFile = zip.file('xl/workbook.xml');
  const relFile = zip.file('xl/_rels/workbook.xml.rels');
  if (!wbFile || !relFile) throw new Error('不是有效的 xlsx 文件（缺少 workbook 结构）');
  const wbXml = await wbFile.async('string');
  const relXml = await relFile.async('string');

  const relMap = {};
  const relRe = /<Relationship\b([^>]*?)\/>/g;
  let rl;
  while ((rl = relRe.exec(relXml))) {
    const id = /\bId="([^"]+)"/.exec(rl[1]);
    const tg = /\bTarget="([^"]+)"/.exec(rl[1]);
    if (id && tg) relMap[id[1]] = decodeEntities(tg[1]);
  }

  const sheets = {};
  const shRe = /<sheet\b([^>]*?)\/>/g;
  let sm;
  while ((sm = shRe.exec(wbXml))) {
    const nm = /\bname="([^"]*)"/.exec(sm[1]);
    const rid = /\br:id="([^"]+)"/.exec(sm[1]);
    if (!nm || !rid) continue;
    let target = relMap[rid[1]] || '';
    if (!target) continue;
    if (target.charAt(0) === '/') target = target.slice(1);
    else if (target.indexOf('xl/') !== 0) target = 'xl/' + target;
    sheets[decodeEntities(nm[1])] = target;
  }

  return {
    sheets,
    names: Object.keys(sheets),
    async rows(name) {
      const target = sheets[name];
      if (!target) return null;
      const file = zip.file(target);
      if (!file) return null;
      return readSheet(await file.async('string'), shared);
    },
  };
}

module.exports = { open, colIndex };
