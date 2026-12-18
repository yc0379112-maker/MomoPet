const fs = require('fs');
const path = require('path');
const {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  AlignmentType,
  BorderStyle,
} = require('docx');

const CN_FONT = '微软雅黑';

function p(text, opts = {}) {
  return new Paragraph({
    alignment: opts.align,
    spacing: { before: opts.before || 0, after: opts.after == null ? 120 : opts.after, line: opts.line || 320 },
    border: opts.border,
    children: [
      new TextRun({
        text: text || '',
        bold: !!opts.bold,
        size: opts.size || 21,
        color: opts.color || '333333',
        font: CN_FONT,
      }),
    ],
  });
}

function label(text) {
  return new Paragraph({
    spacing: { before: 180, after: 60 },
    children: [new TextRun({ text, bold: true, size: 20, color: '1F5AA6', font: CN_FONT })],
  });
}

function imageMeta(buf) {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), type: 'png' };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7), type: 'jpg' };
        }
        i += 2 + len;
      }
    }
  } catch (e) {
    // ignore
  }
  return null;
}

async function buildDocx(doc, publicRoot) {
  const children = [];
  const W = 600;

  children.push(
    p(doc.title || '留存配置底稿', { bold: true, size: 30, align: AlignmentType.CENTER, after: 240, color: '1A1A1A' })
  );

  children.push(label('主标题'));
  children.push(p(doc.mainTitle, { bold: true, size: 26, after: 120, color: '1A1A1A' }));

  children.push(label('简要说明（限56字）'));
  children.push(p(doc.summary, { size: 21 }));

  children.push(label('页面四角文案'));
  const tags = doc.tags || {};
  children.push(
    new Paragraph({
      spacing: { after: 120, line: 320 },
      children: [
        new TextRun({ text: '左侧上方：' + (tags.lt || '-') + '    左侧下方：' + (tags.lb || '-'), size: 20, font: CN_FONT }),
        new TextRun({ text: '\n右侧上方：' + (tags.rt || '-') + '    右侧下方：' + (tags.rb || '-'), size: 20, font: CN_FONT }),
      ],
    })
  );

  if (doc.imagePath) {
    const abs = path.join(publicRoot, String(doc.imagePath).replace(/^\//, ''));
    if (fs.existsSync(abs)) {
      const buf = fs.readFileSync(abs);
      const meta = imageMeta(buf) || { w: W, h: Math.round(W * 0.56), type: 'png' };
      const scale = W / meta.w;
      children.push(label('底图'));
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 200 },
          children: [
            new ImageRun({
              data: buf,
              type: meta.type,
              transformation: { width: W, height: Math.round(meta.h * scale) },
            }),
          ],
        })
      );
    }
  }

  const floor = (title) => {
    children.push(
      new Paragraph({
        spacing: { before: 240, after: 120 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '1F5AA6' } },
        children: [new TextRun({ text: title, bold: true, size: 24, color: '1F5AA6', font: CN_FONT })],
      })
    );
  };

  const f1 = doc.floor1 || {};
  floor(f1.heading || '');
  if (f1.subheading) children.push(p(f1.subheading, { size: 21, color: '666666', after: 120 }));
  (f1.items || []).forEach((it, i) => {
    children.push(p((i + 1) + '）' + (it.label || ''), { bold: true, size: 22, after: 60, color: '1A1A1A' }));
    children.push(p(it.text, { size: 21, after: 140 }));
  });

  const f2 = doc.floor2 || {};
  floor(f2.heading || '');
  (f2.items || []).forEach((it, i) => {
    if (it.label) children.push(p((i + 1) + '）' + it.label, { bold: true, size: 22, after: 60, color: '1A1A1A' }));
    children.push(p(it.text, { size: 21, after: 140 }));
  });

  const f3 = doc.floor3 || {};
  floor(f3.heading || '');
  (f3.items || []).forEach((it, i) => {
    children.push(p((i + 1) + '）' + (it.label ? it.label + '：' : ''), { bold: true, size: 21, after: 40, color: '1A1A1A' }));
    children.push(p(it.text, { size: 21, after: 60 }));
    if (it.source) children.push(p(it.source, { size: 16, color: '888888', after: 140 }));
  });

  floor(doc.actionTitle || '您可以怎么做？');
  children.push(p(doc.actionText, { size: 21, after: 200 }));

  children.push(
    new Paragraph({
      spacing: { before: 240, after: 80 },
      children: [new TextRun({ text: '风险提示', bold: true, size: 20, color: '1A1A1A', font: CN_FONT })],
    })
  );
  children.push(p(doc.riskText, { size: 16, color: '666666' }));

  const document = new Document({
    styles: { default: { document: { run: { font: CN_FONT, size: 21 } } } },
    sections: [{ properties: { page: { margin: { top: 800, bottom: 800, left: 900, right: 900 } } }, children }],
  });

  return Packer.toBuffer(document);
}

module.exports = { buildDocx };
