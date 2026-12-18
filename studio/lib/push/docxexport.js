// 推产品 · 长图 → Word 文段（.docx）
//
// 长图的画布是「楼层 → 组件」，这里不重排版式，只按组件顺序把可读内容抽成文段：
//   主标题 / 版块标题 / 正文 / 引用 / 数据表 / 图片 / 数据来源
// 组件的字段元信息由前端随文档一起送来（含 label / type / cols / heads），
// 因此新增组件类型不用改这里，按字段类型就能自动落到对应文段。
const {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  AlignmentType,
  BorderStyle,
  Table,
  TableRow,
  TableCell,
  WidthType,
  ShadingType,
} = require('docx');

const FONT = '微软雅黑';
const MAX_IMG_W = 560;
const MAX_IMG_BYTES = 8 * 1024 * 1024;
// 楼层截图按页面可用宽度（A4 去掉左右边距约 660px）排版
const MAX_SHOT_W = 620;

/* ---------------------------- 文案归一 ---------------------------- */

function text(v) {
  if (v == null) return '';
  return String(v).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

// 标题里常写「中证500|行业分布」做双色，导出时竖线去掉
function plainTitle(v) {
  return text(v).replace(/\s*\|\s*/g, ' ');
}

function paragraphsOf(v) {
  return String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') return text(JSON.stringify(v));
  return text(v);
}

/* ---------------------------- 结构提取 ---------------------------- */

const SKIP_KEYS = new Set([
  'src', 'spec', 'colors', 'elements', 'itemsRaw',
  'size', 'size2', 'lh', 'ls', 'weight', 'align', 'color', 'bg', 'fg', 'accent',
  'bar', 'kColor', 'vColor', 'line', 'radius', 'pad', 'h', 'w', 'width',
  'horizontal', 'style', 'tri', 'showRule', 'fit', 'ratio', 'cap', 'dashed', 'thick', 'gap',
]);

const TPL_TITLE = { 'heading-xl': 1 };
const TPL_H2 = { 'heading-l': 1 };
const TPL_BODY = { 'text-body': 1, 'style-text': 1 };
const TPL_NOTE = { 'source-s': 1 };
const TPL_IMAGE = { 'image-free': 1, 'image-slot': 1, 'style-img-round': 1 };
const TPL_QUOTE = { 'insight-quote': 1, 'quote-hero': 1 };
const TPL_SKIP = { divider: 1, spacer: 1, 'free-canvas': 1 };
// 列表类组件：按 items 顺序输出条目，不做成表格
const TPL_LIST = {
  'bullet-list': 1, 'icon-list': 1, 'insight-list': 1,
  'steps-flow': 1, 'timeline-v': 1, 'timeline-cards': 1, 'pyramid-3': 1,
};

function fieldMap(comp) {
  const out = {};
  (comp && Array.isArray(comp.fields) ? comp.fields : []).forEach((f) => {
    if (f && f.k) out[f.k] = f;
  });
  return out;
}

// chartrows 字段 → {cols, rows}
function chartRows(f, c) {
  const list = Array.isArray(c[f.k]) ? c[f.k] : [];
  if (!list.length) return null;
  const shapeValue = f.shape === 'value';
  if (shapeValue) {
    const rows = list
      .map((r) => [cellText(r && r.name), cellText(r && (r.value != null ? r.value : (r.values || [])[0]))])
      .filter((r) => r[0] || r[1]);
    if (!rows.length) return null;
    return { cols: ['名称', f.valueLabel || '数值'], rows };
  }
  const series = Array.isArray(c.series) ? c.series.map((s) => text(s)).filter(Boolean) : [];
  let width = series.length;
  if (!width) {
    list.forEach((r) => {
      const n = Array.isArray(r && r.values) ? r.values.length : 0;
      if (n > width) width = n;
    });
  }
  if (!width) width = 1;
  const cols = ['名称'].concat(series.length ? series : (width === 1 ? ['数值'] : series.map(function (_, i) { return '数值' + (i + 1); })));
  const hasNote = list.some((r) => r && text(r.note));
  if (hasNote) cols.push('注释');
  const rows = list.map((r) => {
    const line = [cellText(r && r.name)];
    for (let i = 0; i < width; i++) {
      const v = r && Array.isArray(r.values) ? r.values[i] : (r && i === 0 ? r.value : '');
      line.push(cellText(v));
    }
    if (hasNote) line.push(cellText(r && r.note));
    return line;
  }).filter((r) => r.some((x) => x !== ''));
  if (!rows.length) return null;
  return { cols, rows };
}

function linesTable(f, c) {
  const list = Array.isArray(c[f.k]) ? c[f.k] : [];
  if (!list.length) return null;
  const cols = Array.isArray(f.cols) && f.cols.length ? f.cols : Object.keys(list[0] || {});
  if (!cols.length) return null;
  const heads = Array.isArray(f.heads) && f.heads.length ? f.heads : cols.slice();
  const rows = list.map((o) => cols.map((k) => cellText(o && o[k]))).filter((r) => r.some((x) => x !== ''));
  if (!rows.length) return null;
  return { cols: heads, rows };
}

// 数据卡里有些列是画图用的（条宽 / 分值 / 颜色 / 正负号），文段里不要
const LAYOUT_COLS = new Set(['p', 'n', 'c', 'i', 'sign', 'ln', 'rn', 'pv', 'size', 'color']);

function cardTable(c, key, cols, heads) {
  const list = Array.isArray(c[key]) ? c[key] : [];
  if (!list.length) return null;
  const use = cols || Object.keys(list[0] || {}).filter((k) => !LAYOUT_COLS.has(k));
  if (!use.length) return null;
  const rows = list.map((o) => use.map((k) => cellText(o && o[k]))).filter((r) => r.some((x) => x !== ''));
  if (!rows.length) return null;
  return { cols: heads || use, rows };
}

function joinLine(parts) {
  return parts.map(text).filter(Boolean).join('');
}

// 单值卡：标签：数值单位（补充说明）
function valueLine(label, value, unit, extra) {
  const head = text(label);
  const num = text(value);
  const u = text(unit);
  const tail = text(extra);
  if (!num && !head) return '';
  return (head ? head + '：' : '') + num + u + (tail ? '（' + tail + '）' : '');
}

// 数据卡专用抽取：避免把「数值 / 单位 / 条宽」拆成一行行碎文字
function cardItems(tpl, c, fm) {
  const out = [];
  const t = (k) => fm[k];
  const tbl = (key, cols, heads) => {
    const f = fm[key] || { k: key };
    const table = cardTable(c, key, cols || (Array.isArray(f.cols) ? f.cols.filter((x) => !LAYOUT_COLS.has(x)) : null),
      heads || (Array.isArray(f.heads) ? f.heads : null));
    if (table) out.push({ k: 'table', cols: table.cols, rows: table.rows });
    return Boolean(table);
  };

  if (tpl === 'kpi-stat-1') {
    const s = valueLine(c.l, c.v, c.u);
    if (s) out.push({ k: 'p', text: s });
    return out;
  }
  if (tpl === 'corner-ribbon') {
    const s = valueLine(c.label, c.value, c.unit);
    if (s) out.push({ k: 'p', text: s });
    if (text(c.desc)) out.push({ k: 'note', text: text(c.desc) });
    return out;
  }
  if (tpl === 'metric-hero') {
    const s = valueLine(c.label, c.value, c.unit, c.delta);
    if (s) out.push({ k: 'p', text: s });
    if (text(c.note)) out.push({ k: 'note', text: text(c.note) });
    return out;
  }
  if (tpl === 'kpi-hero-card') {
    const s = valueLine(c.label, c.v, c.unit, c.trend);
    if (s) out.push({ k: 'p', text: s });
    if (tbl('foot')) return out;
    return out;
  }
  if (tpl === 'gauge-arc') {
    const s = valueLine(c.l, c.v);
    if (s) out.push({ k: 'p', text: s });
    return out;
  }
  if (tpl === 'star-rating') {
    const s = joinLine([text(c.title) ? text(c.title) + '：' : '', text(c.score), ' 分',
      text(c.desc) ? '（' + text(c.desc) + '）' : '']);
    if (s) out.push({ k: 'p', text: s });
    return out;
  }
  if (tpl === 'donut-legend') {
    const s = valueLine(c.cl, c.cv);
    if (s) out.push({ k: 'p', text: s });
    tbl('items', ['l', 'v'], ['名称', '占比']);
    return out;
  }
  if (tpl === 'table-ck') {
    const head = String(c.head || '').split('|').map((s) => s.trim()).filter(Boolean);
    const list = Array.isArray(c.rows) ? c.rows : [];
    const rows = list.map((r) => [cellText(r && r.k)].concat((Array.isArray(r && r.vals) ? r.vals : []).map(cellText)))
      .filter((r) => r.some((x) => x !== ''));
    if (rows.length) {
      const cols = head.length === rows[0].length ? head : ['项目'].concat(rows[0].slice(1).map(function (_, i) { return '列' + (i + 1); }));
      out.push({ k: 'table', cols, rows });
    }
    if (text(c.note)) out.push({ k: 'note', text: text(c.note) });
    return out;
  }
  if (tpl === 'compare-arrow-bars') {
    const table = cardTable(c, 'items', ['name', 'lv', 'rv'], ['名称', text(c.legL) || '左侧', text(c.legR) || '右侧']);
    if (table) out.push({ k: 'table', cols: table.cols, rows: table.rows });
    return out;
  }
  if (tpl === 'stat-tabs-axis') {
    tbl('top', ['v', 'l'], ['数值', '标签']);
    if (text(c.mid)) out.push({ k: 'p', text: text(c.mid) });
    tbl('bottom', ['t', 'd'], ['阶段', '范围']);
    return out;
  }
  if (tpl === 'formula-3') {
    if (text(c.formula)) out.push({ k: 'p', text: text(c.formula) });
    tbl('items', ['k', 't', 'd'], ['项', '名称', '说明']);
    return out;
  }
  if (tpl === 'legend-table') {
    if (text(c.head)) out.push({ k: 'h2', text: text(c.head) });
    tbl('items', ['name', 'v'], ['名称', '数值']);
    return out;
  }
  if (tpl === 'heat-matrix') {
    const list = Array.isArray(c.items) ? c.items : [];
    const n = list.reduce((m, o) => Math.max(m, Object.keys(o || {}).filter((k) => /^c\d+$/.test(k)).length), 0);
    const cols = ['名称'].concat(Array.from({ length: n }, (_, i) => '列' + (i + 1)));
    const rows = list.map((o) => [cellText(o && o.label)].concat(
      Array.from({ length: n }, (_, i) => cellText(o && o['c' + (i + 1)]))
    )).filter((r) => r.some((x) => x !== ''));
    if (rows.length) out.push({ k: 'table', cols, rows });
    return out;
  }
  if (tpl === 'funnel-h') {
    tbl('items', ['l', 'v'], ['环节', '数值']);
    return out;
  }
  if (tpl === 'bar-waterfall') {
    tbl('items', ['name', 'v'], ['项目', '数值']);
    return out;
  }
  if (tpl === 'bar-stack-percent' || tpl === 'segmented-ring') {
    tbl('items', ['l', 'v'], ['项目', '数值']);
    return out;
  }
  if (tpl === 'progress-ladder' || tpl === 'ring-progress') {
    tbl('items', ['l', 'v'], ['指标', '数值']);
    return out;
  }
  if (tpl === 'score-dots') {
    tbl('items', ['l', 'v'], ['维度', '评价']);
    return out;
  }
  if (tpl === 'badge-wall') {
    tbl('items', ['t', 's'], ['徽章', '说明']);
    return out;
  }
  if (tpl === 'cmp-two') {
    const left = paragraphsOf(c.left);
    const right = paragraphsOf(c.right);
    if (text(c.leftTitle) && left.length) {
      out.push({ k: 'h2', text: text(c.leftTitle) });
      out.push({ k: 'bullets', items: left });
    }
    if (text(c.rightTitle) && right.length) {
      out.push({ k: 'h2', text: text(c.rightTitle) });
      out.push({ k: 'bullets', items: right });
    }
    return out;
  }
  if (tpl === 'kpi-circle-3' || tpl === 'kpi-bar-3' || tpl === 'stat-strip') {
    tbl('items', ['l', 'v', 'u'], ['指标', '数值', '单位']);
    return out;
  }
  if (tpl === 'panel-3d') {
    if (text(c.title)) out.push({ k: 'h2', text: text(c.title) });
    if (text(c.sub)) out.push({ k: 'p', text: text(c.sub) });
    paragraphsOf(c.desc).forEach((s) => out.push({ k: 'p', text: s }));
    return out;
  }
  return null;
}

// 一个组件 → 若干文段
function blockItems(block, comps) {
  const out = [];
  const tpl = String((block && block.tpl) || '');
  const c = (block && block.content) || {};
  const comp = (comps && comps[tpl]) || {};
  if (TPL_SKIP[tpl]) return out;
  const name = text(comp.name || tpl);

  if (TPL_TITLE[tpl]) {
    const t = plainTitle(c.text);
    if (t) out.push({ k: 'title', text: t });
    return out;
  }
  if (TPL_H2[tpl]) {
    const kicker = text(c.kicker);
    const t = plainTitle(c.text);
    if (kicker || t) out.push({ k: 'h2', text: [kicker, t].filter(Boolean).join(' · ') });
    return out;
  }
  if (TPL_BODY[tpl]) {
    paragraphsOf(c.text).forEach((t) => out.push({ k: 'p', text: t }));
    return out;
  }
  if (TPL_NOTE[tpl]) {
    const t = text(c.text);
    if (t) out.push({ k: 'note', text: t });
    return out;
  }
  if (TPL_QUOTE[tpl]) {
    const t = text(c.text || c.quote || c.title);
    const by = text(c.by || c.author || c.sub);
    if (t) out.push({ k: 'quote', text: t, by });
    return out;
  }
  if (TPL_IMAGE[tpl]) {
    const alt = text(c.alt);
    if (c.src) out.push({ k: 'image', caption: alt, src: text(c.src) });
    else if (alt) out.push({ k: 'note', text: '［图片：' + alt + '］' });
    return out;
  }

  const fm = fieldMap(comp);

  // 列表类：items 逐条输出
  if (TPL_LIST[tpl]) {
    const f = fm.items || fm.rows || fm.steps;
    const list = f && Array.isArray(c[f.k]) ? c[f.k] : [];
    const items = list.map((o) => {
      if (o == null) return '';
      if (typeof o !== 'object') return text(o);
      const cols = (f && Array.isArray(f.cols) && f.cols) || Object.keys(o);
      const body = cols.map((k) => text(o[k])).filter(Boolean).join('，');
      return body;
    }).filter(Boolean);
    if (items.length) {
      const numbered = tpl === 'steps-flow' || tpl === 'timeline-v' || tpl === 'timeline-cards' || tpl === 'pyramid-3';
      out.push({ k: numbered ? 'steps' : 'bullets', items });
    }
    return out;
  }

  // 图表：标题 + 数据表
  const chartField = ['rows', 'segments', 'dims'].map((k) => fm[k]).find((f) => f && f.type === 'chartrows');
  if (chartField) {
    const title = plainTitle(c.title) || name;
    if (title) out.push({ k: 'h2', text: title });
    const unit = text(c.unit);
    const table = chartRows(chartField, c);
    if (table) out.push({ k: 'table', cols: table.cols, rows: table.rows, caption: unit ? '单位：' + unit : '' });
  } else {
    // 数据卡：单值卡拼一行，多值卡出表，避免把「数值 / 单位 / 条宽」拆成碎文字
    const card = cardItems(tpl, c, fm);
    if (card) {
      if (tpl !== 'panel-3d' && fm.title && text(c.title)) out.push({ k: 'h2', text: plainTitle(c.title) });
      card.forEach((it) => out.push(it));
      return out;
    }
  }

  // 通用：按字段顺序抽文本与表格
  const used = new Set(chartField ? [chartField.k] : []);
  (Array.isArray(comp.fields) ? comp.fields : []).forEach((f) => {
    if (!f || !f.k || used.has(f.k) || SKIP_KEYS.has(f.k)) return;
    const v = c[f.k];
    if (f.type === 'text' || f.type === 'area') {
      // 图表标题已单独输出，这里只跳过图表块自己的标题字段
      if (chartField && (f.k === 'title' || f.k === 'unit')) return;
      if (f.k === 'kicker') return;
      const list = paragraphsOf(v);
      if (!list.length) return;
      if (f.k === 'title') {
        list.forEach((t) => out.push({ k: 'h2', text: plainTitle(t) }));
        return;
      }
      list.forEach((t) => out.push({ k: 'p', text: t }));
      return;
    }
    if (f.type === 'lines') {
      const t = linesTable(f, c);
      if (t) out.push({ k: 'table', cols: t.cols, rows: t.rows });
      return;
    }
    if (f.type === 'tags') {
      const tags = (Array.isArray(v) ? v : []).map(text).filter(Boolean);
      if (tags.length) out.push({ k: 'p', text: tags.join('　') });
    }
  });

  return out;
}

// blockImages：{ 组件id: { data, w, h } }
//   按楼层顺序依次输出，不再写「热点楼层 / 第几楼层」这类小标题；
//   所有楼层（含首层）统一逐组件输出：文段按段落输出，非文本组件按 blockImages 各自嵌图。
function outlineOf(doc, comps, blockImages) {
  const outline = [];
  const shots = blockImages || {};
  const floors = (doc && Array.isArray(doc.floors)) ? doc.floors : [];
  floors.forEach((floor) => {
    const blocks = (Array.isArray(floor && floor.blocks) ? floor.blocks : []);
    if (!blocks.length) return;
    blocks.forEach((b) => {
      const shot = b && shots[b.id];
      if (shot && shot.data) {
        outline.push({ k: 'image', data: shot.data, w: Number(shot.w) || 0, h: Number(shot.h) || 0 });
        return;
      }
      blockItems(b, comps).forEach((it) => outline.push(it));
    });
  });
  return outline;
}

/* ---------------------------- 文档生成 ---------------------------- */

function p(textValue, opts) {
  const o = opts || {};
  return new Paragraph({
    alignment: o.align,
    spacing: { before: o.before || 0, after: o.after == null ? 120 : o.after, line: o.line || 320 },
    indent: o.indent,
    children: [new TextRun({
      text: textValue,
      bold: !!o.bold,
      italics: !!o.italics,
      size: o.size || 21,
      color: o.color || '333333',
      font: FONT,
    })],
  });
}

function divider() {
  const border = { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D8E2F0' } };
  return new Paragraph({ spacing: { before: 60, after: 160 }, border, children: [new TextRun({ text: '', size: 4 })] });
}

function tableOf(cols, rows) {
  const cell = (value, isHead) => new TableCell({
    shading: isHead ? { type: ShadingType.CLEAR, fill: 'EEF4FF' } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({
      spacing: { before: 0, after: 0, line: 260 },
      children: [new TextRun({
        text: value == null ? '' : String(value),
        bold: isHead,
        size: 19,
        color: isHead ? '1F5AA6' : '333333',
        font: FONT,
      })],
    })],
  });
  const body = [new TableRow({ tableHeader: true, children: cols.map((h) => cell(h, true)) })];
  rows.forEach((r) => {
    body.push(new TableRow({ children: cols.map((_, i) => cell(r[i], false)) }));
  });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 2, color: 'D8E2F0' },
      bottom: { style: BorderStyle.SINGLE, size: 2, color: 'D8E2F0' },
      left: { style: BorderStyle.SINGLE, size: 2, color: 'D8E2F0' },
      right: { style: BorderStyle.SINGLE, size: 2, color: 'D8E2F0' },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: 'E6EDF7' },
      insideVertical: { style: BorderStyle.SINGLE, size: 2, color: 'E6EDF7' },
    },
    rows: body,
  });
}

function imageParagraph(item, images) {
  const map = images || {};
  const src = String(item.src || '');
  const raw = String(item.data || map[src] || '');
  const m = raw.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
  if (!m) return null;
  let type = String(m[1]).toLowerCase();
  if (type === 'jpg') type = 'jpeg';
  if (['png', 'jpeg', 'gif', 'bmp'].indexOf(type) < 0) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_IMG_BYTES) return null;
  let w = 0;
  let h = 0;
  try {
    if (type === 'png' && buf.length > 24) { w = buf.readUInt32BE(16); h = buf.readUInt32BE(20); }
    else if (type === 'jpeg') {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          h = buf.readUInt16BE(i + 5);
          w = buf.readUInt16BE(i + 7);
          break;
        }
        i += 2 + len;
      }
    }
  } catch (e) { /* 尺寸读不到就按 4:3 处理 */ }
  if (!w || !h) { w = MAX_IMG_W; h = Math.round(MAX_IMG_W * 0.62); }
  const scale = Math.min(1, MAX_IMG_W / w);
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 100, after: 160 },
    children: [new ImageRun({
      type,
      data: buf,
      transformation: { width: Math.round(w * scale), height: Math.round(h * scale) },
    })],
  });
}

function buildParagraphs(outline, head, images) {
  const out = [];
  const hasTitle = outline.some((it) => it && it.k === 'title');
  if (head && !hasTitle) {
    out.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 100 },
      children: [new TextRun({ text: head.title, bold: true, size: 36, color: '1A1A1A', font: FONT })],
    }));
    if (head.sub) {
      out.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 240 },
        children: [new TextRun({ text: head.sub, size: 18, color: '8A93A3', font: FONT })],
      }));
    }
  }

  outline.forEach((it) => {
    if (!it) return;
    if (it.k === 'title') {
      out.push(p(it.text, { bold: true, size: 32, color: '1A1A1A', before: 120, after: 200 }));
      return;
    }
    if (it.k === 'h2') {
      out.push(new Paragraph({
        spacing: { before: 240, after: 120 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '1F5AA6' } },
        children: [new TextRun({ text: it.text, bold: true, size: 24, color: '1F5AA6', font: FONT })],
      }));
      return;
    }
    if (it.k === 'p') {
      out.push(p(it.text, { size: 21, after: 120 }));
      return;
    }
    if (it.k === 'note') {
      out.push(p(it.text, { size: 16, color: '8A93A3', after: 140 }));
      return;
    }
    if (it.k === 'quote') {
      out.push(new Paragraph({
        spacing: { before: 120, after: 120, line: 320 },
        indent: { left: 360 },
        border: { left: { style: BorderStyle.SINGLE, size: 12, color: '1F5AA6' } },
        children: [
          new TextRun({ text: it.text, size: 21, color: '1F2329', font: FONT }),
          new TextRun({ text: it.by ? '　—— ' + it.by : '', size: 17, color: '8A93A3', font: FONT }),
        ],
      }));
      return;
    }
    if (it.k === 'bullets') {
      it.items.forEach((t) => out.push(new Paragraph({
        bullet: { level: 0 },
        spacing: { after: 80, line: 320 },
        children: [new TextRun({ text: t, size: 21, color: '333333', font: FONT })],
      })));
      return;
    }
    if (it.k === 'steps') {
      it.items.forEach((t, i) => out.push(p((i + 1) + '）' + t, { size: 21, after: 80 })));
      return;
    }
    if (it.k === 'table') {
      if (it.caption) out.push(p(it.caption, { size: 17, color: '8A93A3', after: 60 }));
      out.push(tableOf(it.cols || [], it.rows || []));
      out.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: '', size: 4 })] }));
      return;
    }
    if (it.k === 'image') {
      const img = imageParagraph(it, images);
      if (img) {
        out.push(img);
        if (it.caption) out.push(p(it.caption, { size: 16, color: '8A93A3', align: AlignmentType.CENTER, after: 160 }));
      } else if (it.caption) {
        out.push(p('［图片：' + it.caption + '］', { size: 16, color: '8A93A3', after: 140 }));
      }
    }
  });
  return out;
}

/* ------------------------- 楼层截图模式 ------------------------- */

// 一张楼层截图 → 居中图片段落（尺寸按画布逻辑宽等比缩到页面宽度）
function shotParagraph(shot) {
  const m = String((shot && shot.data) || '').match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
  if (!m) return null;
  let type = String(m[1]).toLowerCase();
  if (type === 'jpg') type = 'jpeg';
  if (['png', 'jpeg', 'gif', 'bmp'].indexOf(type) < 0) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return null;
  if (buf.length > MAX_IMG_BYTES) {
    throw new Error('楼层截图过大（' + Math.round(buf.length / 1024 / 1024) + 'MB），请减少楼层后重试');
  }
  let w = Number(shot.w) || 0;
  let h = Number(shot.h) || 0;
  if (!w || !h) {
    try {
      if (type === 'png' && buf.length > 24) { w = buf.readUInt32BE(16); h = buf.readUInt32BE(20); }
    } catch (e) { /* 尺寸读不到就按 3:2 处理 */ }
  }
  if (!w || !h) { w = MAX_SHOT_W; h = Math.round(MAX_SHOT_W * 0.66); }
  const scale = Math.min(1, MAX_SHOT_W / w);
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 120, after: 120 },
    children: [new ImageRun({
      type,
      data: buf,
      transformation: { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) },
    })],
  });
}

// shots：前端逐层截好的图 [{ id, data, w, h }]
function buildShotParagraphs(shots, head) {
  const out = [];
  if (head && head.title) {
    out.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 100 },
      children: [new TextRun({ text: head.title, bold: true, size: 36, color: '1A1A1A', font: FONT })],
    }));
    if (head.sub) {
      out.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: [new TextRun({ text: head.sub, size: 18, color: '8A93A3', font: FONT })],
      }));
    }
  }
  (shots || []).forEach((shot) => {
    const pgh = shotParagraph(shot);
    if (pgh) out.push(pgh);
  });
  return out;
}

// doc：长图文档；comps：组件元信息；images：{ 图片地址: dataURL }；head：{title, sub}
// mode=mixed：文字按真实文段输出，blockImages 命中的图表 / 图片整块按图嵌入，楼层写「第 N 楼层」
function buildDocx(payload) {
  const b = payload || {};
  const hasShots = Array.isArray(b.shots) && b.shots.length > 0;
  const mixed = String(b.mode || '') === 'mixed' || Boolean(b.blockImages && Object.keys(b.blockImages).length);
  const children = mixed
    ? buildParagraphs(outlineOf(b.doc, b.comps, b.blockImages), b.head, b.images)
    : (hasShots
      ? buildShotParagraphs(b.shots, b.head)
      : buildParagraphs(outlineOf(b.doc, b.comps), b.head, b.images));
  if (!children.length) throw new Error('这张长图里还没有可导出的内容');
  const document = new Document({
    styles: { default: { document: { run: { font: FONT, size: 21 } } } },
    sections: [{
      properties: { page: { margin: { top: 900, bottom: 900, left: 1000, right: 1000 } } },
      children,
    }],
  });
  return Packer.toBuffer(document);
}

module.exports = { buildDocx, outlineOf };
