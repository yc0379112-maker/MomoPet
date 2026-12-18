// 推产品 · 母本 .md 解析：按二级标题切段，按时效性归入 短期 / 中期 / 长期 三档素材
const fs = require('fs');

const SECTION_FREQ = {
  '1': 'mid',
  '2': 'high',
  '3': 'mid',
  '4': 'mid',
  '5': 'mid',
  '6': 'fixed',
  '7': 'fixed',
  '8': 'fixed'
};

function cleanLine(s) {
  return String(s || '').replace(/\u00a0/g, ' ').replace(/\s+$/, '');
}

function splitSections(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let title = '';
  let cur = null;
  lines.forEach((line) => {
    if (/^#\s+/.test(line) && !title) {
      title = line.replace(/^#\s+/, '').trim();
      return;
    }
    const m = line.match(/^##\s+(\S+)?\s*(.*)$/);
    if (m) {
      const no = (m[1] || '').trim();
      cur = { no, name: (m[2] || '').trim(), lines: [] };
      out.push(cur);
      return;
    }
    if (cur) cur.lines.push(line);
  });
  return { title, sections: out };
}

function toBlocks(bodyLines) {
  const blocks = [];
  const warns = [];
  let buf = [];

  function flush() {
    if (!buf.length) return;
    const text = buf.join('\n').trim();
    buf = [];
    if (!text) return;
    if (/^\|/.test(text)) {
      warns.push('表格语法会被渲染器误判成图表：' + text.slice(0, 24));
      return;
    }
    blocks.push({ kind: 'p', text });
  }

  bodyLines.forEach((raw) => {
    const line = cleanLine(raw);
    if (!line.trim()) { flush(); return; }
    if (/^!\[/.test(line.trim())) { flush(); return; }
    if (/^\s*\|/.test(line)) {
      flush();
      warns.push('表格语法会被渲染器误判成图表：' + line.trim().slice(0, 24));
      return;
    }
    if (/```/.test(line)) {
      flush();
      warns.push('母本里有代码块，请删掉');
      return;
    }
    if (/<\/?[a-zA-Z][^>]*>/.test(line)) {
      flush();
      warns.push('母本里有 HTML 标签，请改成纯文字');
      return;
    }
    if (/^#{3,}\s+/.test(line)) { flush(); return; }
    if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) { flush(); return; }
    if (/^[-*+]\s+/.test(line.trim()) || /^\d+[.、)]\s+/.test(line.trim())) {
      flush();
      blocks.push({ kind: 'li', text: line.trim().replace(/^[-*+]\s+/, '').replace(/^\d+[.、)]\s+/, '') });
      return;
    }
    if (/^>/.test(line.trim())) { flush(); return; }
    buf.push(line);
  });
  flush();
  return { blocks, warns };
}

function parse(text, fileName) {
  const { title, sections } = splitSections(text);
  const kept = [];
  const skipped = [];
  const warns = [];
  const buckets = { high: [], mid: [], fixed: [] };

  sections.forEach((sec) => {
    const no = sec.no.replace(/[^\d]/g, '');
    const isNote = /^0$/.test(no) || /^附/.test(sec.no + sec.name);
    if (isNote) {
      skipped.push({ no: sec.no, name: sec.name, reason: '使用说明 / 附录，不进渲染' });
      return;
    }
    const r = toBlocks(sec.lines);
    r.warns.forEach((w) => warns.push(sec.no + ' ' + sec.name + '：' + w));
    const freq = SECTION_FREQ[no] || 'mid';
    const item = {
      no: sec.no,
      name: sec.name,
      freq,
      blocks: r.blocks
    };
    kept.push(item);
    r.blocks.forEach((b) => {
      buckets[freq].push({ no: sec.no, section: sec.name, freq, kind: b.kind, text: b.text });
    });
  });

  const count = (k) => buckets[k].length;
  return {
    ok: true,
    fileName: fileName || '',
    title: title || '未命名母本',
    sections: kept,
    skipped,
    buckets,
    counts: { high: count('high'), mid: count('mid'), fixed: count('fixed') },
    warns
  };
}

function parseFile(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  return parse(text, require('path').basename(filePath));
}

module.exports = { parse, parseFile, splitSections, SECTION_FREQ };
