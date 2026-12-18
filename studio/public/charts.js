/* ============================================================
   图表工作区 ChartWorkspace（ECharts 引擎）
   流程：先选择图表类型 → 生成一个独立组件 → 在组件自己的数据表里录入数据
   每个组件持有独立的数据表与样式配置，互不影响。
   持久化在 localStorage：bgx.charts.workspace
   ============================================================ */
const ChartWorkspace = (() => {
  const STORAGE_KEY = 'bgx.charts.workspace';
  const FONT = 'Microsoft YaHei, "PingFang SC", "Hiragino Sans GB", sans-serif';

  const TYPES = [
    { v: 'bar', t: '柱状图', d: '对比各类别的数值大小' },
    { v: 'line', t: '折线图', d: '展示指标随时间的趋势' },
    { v: 'area', t: '面积图', d: '强调累积量与趋势变化' },
    { v: 'hbar', t: '条形图', d: '横向对比，适合排名' },
    { v: 'pie', t: '饼图', d: '展示各项占比构成' },
    { v: 'doughnut', t: '环形图', d: '占比构成并显示占比' },
  ];
  const PALETTES = {
    vivid: { t: '活力', c: ['#2f66f5', '#f5a623', '#2fb344', '#e5484d', '#8e4ec6', '#12a594', '#f2637a', '#5b8cff'] },
    blue: { t: '商务蓝', c: ['#1f3fb8', '#2f66f5', '#5b8cff', '#82b0fd', '#a9c8ff', '#d2e4fe', '#0f2a7a', '#6ea8fe'] },
    fresh: { t: '清新', c: ['#12a594', '#2fb344', '#5b8cff', '#f5a623', '#8e4ec6', '#e5484d', '#0ea5e9', '#84cc16'] },
    warm: { t: '暖阳', c: ['#f5a623', '#e5484d', '#f2637a', '#8e4ec6', '#2f66f5', '#2fb344', '#fb923c', '#0ea5e9'] },
    ink: { t: '墨青', c: ['#12203a', '#2f66f5', '#12a594', '#8a97ad', '#8e4ec6', '#e5484d', '#5b8cff', '#f5a623'] },
  };
  const TYPE_ICON = {
    bar: '<svg viewBox="0 0 40 40"><rect x="6" y="20" width="6.5" height="13" rx="2" fill="#9dbcff"/><rect x="16.8" y="12" width="6.5" height="21" rx="2" fill="#5b8cff"/><rect x="27.6" y="16" width="6.5" height="17" rx="2" fill="#2f66f5"/></svg>',
    line: '<svg viewBox="0 0 40 40"><path d="M7 27 L16 18 L24 22 L33 11" fill="none" stroke="#2f66f5" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="27" r="2.6" fill="#2f66f5"/><circle cx="16" cy="18" r="2.6" fill="#fff" stroke="#2f66f5" stroke-width="2"/><circle cx="24" cy="22" r="2.6" fill="#fff" stroke="#2f66f5" stroke-width="2"/><circle cx="33" cy="11" r="2.6" fill="#fff" stroke="#2f66f5" stroke-width="2"/></svg>',
    area: '<svg viewBox="0 0 40 40"><path d="M7 27 L16 18 L24 22 L33 11 L33 33 L7 33 Z" fill="#c9dbff"/><path d="M7 27 L16 18 L24 22 L33 11" fill="none" stroke="#2f66f5" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    hbar: '<svg viewBox="0 0 40 40"><rect x="8" y="9" width="24" height="5.6" rx="2.8" fill="#2f66f5"/><rect x="8" y="17.2" width="18" height="5.6" rx="2.8" fill="#5b8cff"/><rect x="8" y="25.4" width="12" height="5.6" rx="2.8" fill="#9dbcff"/></svg>',
    pie: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="13" fill="#9dbcff"/><path d="M20 20 L20 7 A13 13 0 0 1 31.3 26.5 Z" fill="#2f66f5"/><path d="M20 20 L31.3 26.5 A13 13 0 0 1 20 33 Z" fill="#5b8cff"/></svg>',
    doughnut: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="12.5" fill="none" stroke="#c9dbff" stroke-width="7"/><path d="M20 7.5 A12.5 12.5 0 0 1 31.5 25" fill="none" stroke="#2f66f5" stroke-width="7" stroke-linecap="round"/><path d="M20 7.5 A12.5 12.5 0 0 0 8.5 25.5" fill="none" stroke="#5b8cff" stroke-width="7" stroke-linecap="round"/></svg>',
  };

  const DEFAULT_STYLE = {
    titleShow: true, titleSize: 18, titleColor: '#12203a', titleAlign: 'center', titleBold: true, titleStyle: 'plain',
    legendPos: 'top', legendSize: 12, legendColor: '#5b6b86',
    axisLabelSize: 12, axisLabelColor: '#8a97ad', gridColor: '#e8eefb',
    barRadius: 3, lineWidth: 3, areaOpacity: 0.18,
    valueSize: 11, valueColor: '#5b6b86',
    bgColor: '#ffffff',
    percent: false,
    colors: {},
    itemColors: [],
    marks: [],
    yAxisName: '', xAxisName: '', catBox: false,
  };

  const TITLE_PRESETS = [
    { v: 'plain', t: '简约' },
    { v: 'block', t: '色块' },
    { v: 'pill', t: '胶囊' },
    { v: 'gradient', t: '渐变' },
    { v: 'outline', t: '描边' },
    { v: 'shadow', t: '投影' },
  ];

  let view, stackEl, pickerEl, pickerGrid, toastBox;
  let state = null;
  let loadedOnce = false;
  let saveTimer = null;
  const charts = new Map();
  let ro = null;

  /* ---------- 通用小工具 ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function num(v) {
    if (v === '' || v === null || v === undefined) return NaN;
    const n = Number(String(v).replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : NaN;
  }
  function fmt(v) {
    const a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(2) + '亿';
    if (a >= 1e4) return (v / 1e4).toFixed(2) + '万';
    if (Number.isInteger(v)) return v.toLocaleString('zh-CN');
    return Number(v.toFixed(2)).toLocaleString('zh-CN');
  }
  function clampNum(v, min, max, dflt) {
    const n = Number(v);
    if (!Number.isFinite(n)) return dflt;
    return Math.max(min, Math.min(max, n));
  }
  function clamp01(v, dflt) {
    const n = Number(v);
    if (!Number.isFinite(n)) return dflt;
    return Math.max(0, Math.min(1, n));
  }
  function toHex(c) {
    if (typeof c !== 'string') return '#ffffff';
    const s = c.trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
    const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
    if (m) { const h = (n) => { const t = (+n).toString(16); return t.length === 1 ? '0' + t : t; }; return '#' + h(m[1]) + h(m[2]) + h(m[3]); }
    return '#ffffff';
  }
  function hexA(hex, a) {
    const h = toHex(hex);
    const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }
  function toast(msg, type) {
    if (typeof window.__toast === 'function') { window.__toast(msg, type || ''); return; }
    if (!toastBox) return;
    const el = document.createElement('div');
    el.className = 'cw-toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    toastBox.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }
  function mkBtn(text, cls, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.onclick = fn;
    return b;
  }
  const SVGI = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
  const ICONS = {
    gear: SVGI + '<circle cx="12" cy="12" r="3.1"/><path d="M12 2.6v2.2M12 19.2v2.2M4.3 7l1.9 1.1M17.8 15.9l1.9 1.1M4.3 17l1.9-1.1M17.8 8.1l1.9-1.1"/></svg>',
    copy: SVGI + '<rect x="9" y="9" width="11" height="11" rx="2.2"/><path d="M5.5 15V5.6A1.6 1.6 0 0 1 7.1 4H16"/></svg>',
    download: SVGI + '<path d="M12 3.5v10.5"/><path d="M8 10l4 4 4-4"/><path d="M4.5 19.5h15"/></svg>',
    trash: SVGI + '<path d="M4 7h16"/><path d="M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7"/><path d="M6.5 7l.9 12a2 2 0 0 0 2 1.9h5.2a2 2 0 0 0 2-1.9l.9-12"/></svg>',
    sticker: SVGI + '<path d="M12 3.4l2.5 5.1 5.6.8-4.1 4 1 5.6-5-2.6-5 2.6 1-5.6-4.1-4 5.6-.8z"/></svg>',
  };

  /* ---------- 可拖动贴纸库（图表上的小图标） ---------- */
  const MARK_FILL = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">';
  const MARK_LINE = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const MARK_DEFS = {
    thumbUp: { t: '点赞', line: false, s: '<path d="M2 10.5h3.4v10H2z"/><path d="M7 20.2h8.4c.9 0 1.7-.58 2-1.44l2.4-6.45c.36-.97-.36-2-1.4-2h-4.6l.8-3.6c.14-.75-.4-1.42-1.14-1.42-.5 0-.96.27-1.2.72L9.2 10.5H7z"/>' },
    thumbDown: { t: '点踩', line: false, s: '<path d="M22 13.5h-3.4v-10H22z"/><path d="M17 3.8H8.6c-.9 0-1.7.58-2 1.44l-2.4 6.45c-.36.97.36 2 1.4 2h4.6l-.8 3.6c-.14.75.4 1.42 1.14 1.42.5 0 .96-.27 1.2-.72l3.06-4.3H17z"/>' },
    crown: { t: '皇冠', line: false, s: '<path d="M3 7.2l4.4 3.5L12 4.2l4.6 6.5L21 7.2l-1.7 10.1H4.7z"/>' },
    star: { t: '星标', line: false, s: '<path d="M12 2.8l2.8 5.7 6.3.9-4.5 4.4 1.06 6.3L12 17.2l-5.66 2.9L7.4 13.8 2.9 9.4l6.3-.9z"/>' },
    heart: { t: '喜欢', line: false, s: '<path d="M12 20.6l-1.3-1.2C6.1 15.4 3.2 12.8 3.2 9.6 3.2 7 5.2 5 7.8 5c1.5 0 2.9.68 3.8 1.8C12.5 5.68 13.9 5 15.4 5c2.6 0 4.6 2 4.6 4.6 0 3.2-2.9 5.8-7.5 9.8z"/>' },
    fire: { t: '热门', line: false, s: '<path d="M13.5 2.2s.7 2.5.7 4.5c0 1.9-1.3 3.4-3.2 3.4-1.9 0-3.4-1.5-3.4-3.4l.03-.33C5.2 8.3 4 11.1 4 14c0 3.87 3.13 7 7 7s7-3.13 7-7c0-4.5-2.4-8.2-6.5-11.8zM11.7 18c-1.6 0-2.9-1.24-2.9-2.8 0-1.45.94-2.47 2.52-2.8 1.6-.32 3.23-1.08 4.14-2.3.35 1.15.53 2.37.53 3.6 0 2.33-1.9 4.3-4.3 4.3z"/>' },
    bolt: { t: '爆发', line: false, s: '<path d="M13.3 2L4.5 13.4h6.1L9.7 22l9.3-11.7h-6.2z"/>' },
    rocket: { t: '增长', line: false, s: '<path d="M12 2.2c-2.9 1.9-4.6 5-4.6 8.4 0 1.7.5 3.3 1.4 4.7h6.4c.9-1.4 1.4-3 1.4-4.7 0-3.4-1.7-6.5-4.6-8.4z"/><path d="M8.2 16.6l-1.7 3.2 3.2-1zM15.8 16.6l1.7 3.2-3.2-1zM10.5 19h3l-1.5 2.8z"/>' },
    target: { t: '目标', line: false, s: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="5.2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.9"/>' },
    flag: { t: '里程碑', line: false, s: '<path d="M6 2.6h2v18.8H6z"/><path d="M8 3.6h9.4l-2.6 4.1 2.6 4.1H8z"/>' },
    check: { t: '达标', line: false, s: '<path d="M9.2 16.4L4.8 12 3.4 13.4 9.2 19.2 20.6 7.8 19.2 6.4z"/>' },
    warn: { t: '预警', line: false, s: '<path d="M12 2.4L1.8 20.2h20.4zM11 9h2v6h-2zm0 8h2v2h-2z"/>' },
    arrowUp: { t: '上升', line: false, s: '<path d="M12 3.2l7.4 7.4h-4.3v10.2H9v-10.2H4.7z"/>' },
    arrowDown: { t: '下降', line: false, s: '<path d="M12 20.8l-7.4-7.4h4.3V3.2h5.9v10.2h4.3z"/>' },
    trendUp: { t: '上升趋势', line: true, s: '<path d="M3 16.5l5.5-5.5 4 4L20 7.5"/><path d="M15.5 7.5H20V12"/>' },
    trendDown: { t: '下降趋势', line: true, s: '<path d="M3 7.5l5.5 5.5 4-4L20 16.5"/><path d="M15.5 16.5H20V12"/>' },
    gem: { t: '精品', line: false, s: '<path d="M7.2 3h9.6l4.2 6.1-9 11.9-9-11.9z"/>' },
    pin: { t: '标记点', line: false, s: '<path d="M12 2a7 7 0 00-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 00-7-7zm0 9.6a2.6 2.6 0 110-5.2 2.6 2.6 0 010 5.2z"/>' },
  };
  const markDefaults = { color: '#e5484d', size: 34 };
  function markIcon(name) {
    const m = MARK_DEFS[name];
    if (!m) return '';
    return (m.line ? MARK_LINE : MARK_FILL) + m.s + '</svg>';
  }

  function iconBtn(html, title, onclick, danger) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cw-icon' + (danger ? ' cw-icon-danger' : '');
    b.title = title;
    b.innerHTML = html;
    b.onclick = onclick;
    return b;
  }

  /* ---------- 数据模型 ---------- */
  function typeTitle(type) { const t = TYPES.find((x) => x.v === type); return t ? t.t : '图表'; }
  function normalizeStyle(s) {
    const out = Object.assign({}, DEFAULT_STYLE, { colors: {} });
    if (s && typeof s === 'object') {
      ['titleShow', 'titleBold'].forEach((k) => { if (typeof s[k] === 'boolean') out[k] = s[k]; });
      out.titleSize = clampNum(s.titleSize, 10, 40, DEFAULT_STYLE.titleSize);
      out.legendSize = clampNum(s.legendSize, 9, 24, DEFAULT_STYLE.legendSize);
      out.axisLabelSize = clampNum(s.axisLabelSize, 9, 24, DEFAULT_STYLE.axisLabelSize);
      out.barRadius = clampNum(s.barRadius, 0, 18, DEFAULT_STYLE.barRadius);
      out.lineWidth = clampNum(s.lineWidth, 1, 8, DEFAULT_STYLE.lineWidth);
      out.valueSize = clampNum(s.valueSize, 8, 24, DEFAULT_STYLE.valueSize);
      out.areaOpacity = clamp01(s.areaOpacity, DEFAULT_STYLE.areaOpacity);
      ['titleColor', 'legendColor', 'axisLabelColor', 'gridColor', 'valueColor', 'bgColor'].forEach((k) => {
        if (typeof s[k] === 'string' && s[k]) out[k] = s[k];
      });
      if (['left', 'center', 'right'].includes(s.titleAlign)) out.titleAlign = s.titleAlign;
      if (TITLE_PRESETS.some((p) => p.v === s.titleStyle)) out.titleStyle = s.titleStyle;
      if (Array.isArray(s.marks)) {
        out.marks = s.marks
          .filter((m) => m && typeof m === 'object' && MARK_DEFS[m.icon])
          .slice(0, 40)
          .map((m) => ({
            icon: m.icon,
            x: clamp01(m.x, 0.5),
            y: clamp01(m.y, 0.5),
            size: clampNum(m.size, 12, 90, markDefaults.size),
            color: (typeof m.color === 'string' && m.color) ? m.color : markDefaults.color,
          }));
      }
      if (['top', 'bottom', 'left', 'right'].includes(s.legendPos)) out.legendPos = s.legendPos;
      ['titleX', 'titleY', 'legendX', 'legendY'].forEach((k) => {
        const n = Number(s[k]);
        if (Number.isFinite(n)) out[k] = Math.max(0, Math.min(1, n));
      });
      if (s.colors && typeof s.colors === 'object') {
        Object.keys(s.colors).forEach((k) => { if (typeof s.colors[k] === 'string') out.colors[k] = s.colors[k]; });
      }
      if (typeof s.percent === 'boolean') out.percent = s.percent;
      if (typeof s.catBox === 'boolean') out.catBox = s.catBox;
      ['yAxisName', 'xAxisName'].forEach((k) => { if (typeof s[k] === 'string') out[k] = s[k]; });
      if (Array.isArray(s.itemColors)) {
        out.itemColors = s.itemColors.slice(0, 80).map((c) => (typeof c === 'string' && c ? c : ''));
      }
    }
    return out;
  }
  function normalizeSize(s) {
    const out = { w: 0, h: 400 };
    if (s && typeof s === 'object') {
      const w = Number(s.w), h = Number(s.h);
      out.w = Number.isFinite(w) ? Math.max(0, Math.min(2000, Math.round(w))) : 0;
      out.h = Number.isFinite(h) ? Math.max(120, Math.min(2000, Math.round(h))) : 400;
    }
    return out;
  }
  function makeComp(type, opts) {
    const o = opts || {};
    const columns = o.columns || [
      { key: 'c0', label: '分类', type: 'string' },
      { key: 'c1', label: '数值', type: 'number' },
    ];
    const rows = o.rows || [{ c0: '', c1: '' }, { c0: '', c1: '' }, { c0: '', c1: '' }, { c0: '', c1: '' }, { c0: '', c1: '' }];
    const comp = {
      id: uid(),
      type: TYPES.some((t) => t.v === type) ? type : 'bar',
      title: (o.title != null) ? String(o.title) : ('新建' + typeTitle(type)),
      palette: PALETTES[o.palette] ? o.palette : 'vivid',
      showValues: o.showValues != null ? !!o.showValues : (type === 'pie' || type === 'doughnut'),
      showLegend: o.showLegend != null ? !!o.showLegend : true,
      xKey: o.xKey || (columns[0] ? columns[0].key : 'c0'),
      series: o.series || [],
      columns,
      rows,
      style: normalizeStyle(o.style),
      size: normalizeSize(o.size),
    };
    if (!comp.series.length) comp.series = suggestedSeries(comp);
    return comp;
  }
  function defaultState() {
    return {
      components: [
        makeComp('bar', {
          title: '新增 / 活跃用户',
          palette: 'vivid',
          columns: [
            { key: 'c0', label: '月份', type: 'string' },
            { key: 'c1', label: '新增用户', type: 'number' },
            { key: 'c2', label: '活跃用户', type: 'number' },
          ],
          rows: [
            { c0: '1月', c1: '120', c2: '860' },
            { c0: '2月', c1: '168', c2: '910' },
            { c0: '3月', c1: '205', c2: '1080' },
            { c0: '4月', c1: '262', c2: '1240' },
            { c0: '5月', c1: '318', c2: '1390' },
            { c0: '6月', c1: '376', c2: '1520' },
          ],
          xKey: 'c0', series: ['c1', 'c2'],
        }),
        makeComp('line', {
          title: '三项指标走势',
          palette: 'blue',
          columns: [
            { key: 'c0', label: '月份', type: 'string' },
            { key: 'c1', label: '新增用户', type: 'number' },
            { key: 'c2', label: '活跃用户', type: 'number' },
            { key: 'c3', label: '留存率', type: 'number' },
          ],
          rows: [
            { c0: '1月', c1: '120', c2: '860', c3: '32' },
            { c0: '2月', c1: '168', c2: '910', c3: '35' },
            { c0: '3月', c1: '205', c2: '1080', c3: '38' },
            { c0: '4月', c1: '262', c2: '1240', c3: '41' },
            { c0: '5月', c1: '318', c2: '1390', c3: '44' },
            { c0: '6月', c1: '376', c2: '1520', c3: '46' },
          ],
          xKey: 'c0', series: ['c1', 'c2', 'c3'],
        }),
        makeComp('pie', {
          title: '新增渠道占比',
          palette: 'fresh',
          showValues: true,
          columns: [
            { key: 'c0', label: '渠道', type: 'string' },
            { key: 'c1', label: '新增用户', type: 'number' },
          ],
          rows: [
            { c0: '自然流量', c1: '420' },
            { c0: '广告投放', c1: '310' },
            { c0: '社交媒体', c1: '260' },
            { c0: '合作渠道', c1: '150' },
            { c0: '其他', c1: '90' },
          ],
          xKey: 'c0', series: ['c1'],
        }),
      ],
    };
  }
  function emptyState() { return { components: [] }; }
  function normalizeComp(c) {
    if (!c) return null;
    const columns = (Array.isArray(c.columns) ? c.columns : []).filter((x) => x && x.key).map((x) => ({
      key: String(x.key), label: String(x.label == null ? x.key : x.label),
      type: x.type === 'number' ? 'number' : 'string',
    }));
    if (!columns.length) return null;
    const keys = columns.map((x) => x.key);
    const rows = (Array.isArray(c.rows) ? c.rows : []).map((r) => {
      const o = {};
      keys.forEach((k) => { o[k] = r && r[k] != null ? String(r[k]) : ''; });
      return o;
    });
    const out = {
      id: String(c.id),
      type: TYPES.some((t) => t.v === c.type) ? c.type : 'bar',
      title: String(c.title == null ? '' : c.title),
      palette: PALETTES[c.palette] ? c.palette : 'vivid',
      showValues: !!c.showValues,
      showLegend: c.showLegend !== false,
      xKey: keys.includes(c.xKey) ? c.xKey : keys[0],
      series: (Array.isArray(c.series) ? c.series : []).filter((k) => keys.includes(k)),
      columns, rows,
      style: normalizeStyle(c.style),
      size: normalizeSize(c.size),
    };
    if (c._cmplib && c._cmplib.id) {
      out._cmplib = { id: String(c._cmplib.id), snap: String(c._cmplib.snap || '') };
    }
    return out;
  }
  function normalize(obj) {
    if (!obj || !Array.isArray(obj.components)) return null;
    const components = obj.components.map(normalizeComp).filter(Boolean);
    return { components };
  }
  /* ---------- 组件库持久化：图表直接存进「素材库 · 组件库」，跨机器可见 ---------- */
  let loadedRecIds = [];
  let persistBusy = false;

  function apiSend(url, method, body) {
    return fetch(url, {
      method: method || 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then((res) => res.text().then((text) => {
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
      if (!res.ok) throw new Error((json && json.error) || String(text).slice(0, 160) || ('HTTP ' + res.status));
      return json;
    }));
  }

  function specOf(comp) {
    const out = {};
    Object.keys(comp).forEach((k) => { if (k !== '_cmplib') out[k] = comp[k]; });
    return out;
  }

  function payloadOf(comp, spec, isNew) {
    const body = {
      kind: 'block',
      name: String(comp.title || '未命名图表').slice(0, 60),
      group: 'chart',
      tpl: 'chart-studio',
      content: { spec },
      note: '来自图表工坊',
      span: 100,
    };
    if (isNew) body.tags = ['图表', typeTitle(comp.type)];
    return body;
  }

  async function persistNow() {
    if (persistBusy) { clearTimeout(saveTimer); saveTimer = setTimeout(persistNow, 500); return; }
    persistBusy = true;
    try {
      const alive = new Set();
      for (let i = 0; i < state.components.length; i += 1) {
        const comp = state.components[i];
        const spec = specOf(comp);
        const raw = JSON.stringify(spec);
        const rec = comp._cmplib;
        if (rec && rec.id) {
          alive.add(rec.id);
          if (rec.snap === raw) continue;
          await apiSend('/api/complib/' + rec.id, 'PUT', payloadOf(comp, spec, false));
          rec.snap = raw;
        } else {
          const res = await apiSend('/api/complib', 'POST', payloadOf(comp, spec, true));
          if (res && res.item && res.item.id) {
            comp._cmplib = { id: res.item.id, snap: raw };
            alive.add(res.item.id);
          }
        }
      }
      for (let i = 0; i < loadedRecIds.length; i += 1) {
        const id = loadedRecIds[i];
        if (!alive.has(id)) await apiSend('/api/complib/' + id, 'DELETE');
      }
      loadedRecIds = Array.from(alive);
    } catch (e) {
      toast('同步到组件库失败：' + ((e && e.message) || e), 'error');
    } finally {
      persistBusy = false;
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ components: state.components.map(specOf) }));
    } catch (e) { /* 忽略容量异常 */ }
    persistNow();
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  }

  /* ---------- 单个组件的数据查询 ---------- */
  function colLabelOf(comp, key) { const c = comp.columns.find((x) => x.key === key); return c ? c.label : key; }
  function numericColumnsOf(comp) {
    return comp.columns.filter((c) => c.type === 'number' || comp.rows.some((r) => Number.isFinite(num(r[c.key]))));
  }
  function firstCategoryKey(comp) {
    const cat = comp.columns.find((c) => c.type !== 'number');
    return cat ? cat.key : (comp.columns[0] ? comp.columns[0].key : 'c0');
  }
  function suggestedSeries(comp) {
    const nums = comp.columns.filter((c) => c.type === 'number');
    if (nums.length) return nums.slice(0, comp.type === 'pie' || comp.type === 'doughnut' ? 1 : 4).map((c) => c.key);
    return comp.columns[0] ? [comp.columns[0].key] : [];
  }
  function inferTypes(comp) {
    comp.columns.forEach((col) => {
      let seen = false, allNum = true;
      comp.rows.forEach((r) => {
        const raw = r[col.key];
        if (raw === '' || raw == null) return;
        seen = true;
        if (!Number.isFinite(num(raw))) allNum = false;
      });
      col.type = seen && allNum ? 'number' : 'string';
    });
  }

  /* ---------- ECharts 渲染 ---------- */
  function paletteColors(comp) { return (PALETTES[comp.palette] || PALETTES.vivid).c; }
  function resolveSeries(comp) {
    return (comp.series || [])
      .filter((k) => comp.columns.some((c) => c.key === k))
      .map((k) => ({ key: k, label: colLabelOf(comp, k) }));
  }
  function colorOf(comp, key, i) {
    const ov = comp.style && comp.style.colors && comp.style.colors[key];
    if (ov) return ov;
    const base = paletteColors(comp);
    return base[i % base.length];
  }
  function titleOption(comp, st, mini) {
    const c = st.titleColor;
    const freeX = Number.isFinite(st.titleX);
    const freeY = Number.isFinite(st.titleY);
    const obj = {
      text: comp.title,
      top: freeY ? (st.titleY * 100) + '%' : (mini ? 6 : 10),
      left: freeX ? (st.titleX * 100) + '%' : (st.titleAlign === 'left' ? 14 : (st.titleAlign === 'center' ? 'center' : undefined)),
      right: (freeX || st.titleAlign !== 'right') ? undefined : 14,
      textStyle: {
        fontSize: mini ? Math.min(st.titleSize, 13) : st.titleSize,
        color: c,
        fontFamily: FONT,
        fontWeight: st.titleBold ? 'bold' : 'normal',
      },
    };
    const ts = obj.textStyle;
    if (st.titleStyle === 'block') {
      obj.backgroundColor = hexA(c, 0.12);
      obj.padding = mini ? [3, 8, 3, 8] : [6, 14, 6, 14];
      obj.borderRadius = 8;
    } else if (st.titleStyle === 'pill') {
      obj.backgroundColor = c;
      obj.padding = mini ? [3, 10, 3, 10] : [6, 16, 6, 16];
      obj.borderRadius = 999;
      ts.color = '#ffffff';
    } else if (st.titleStyle === 'gradient') {
      ts.color = {
        type: 'linear', x: 0, y: 0, x2: 1, y2: 0,
        colorStops: [{ offset: 0, color: hexA(c, 0.45) }, { offset: 1, color: c }],
      };
    } else if (st.titleStyle === 'outline') {
      ts.color = '#ffffff';
      ts.textBorderColor = c;
      ts.textBorderWidth = mini ? 2 : 3;
    } else if (st.titleStyle === 'shadow') {
      ts.textShadowColor = hexA(c, 0.5);
      ts.textShadowBlur = mini ? 6 : 12;
      ts.textShadowOffsetY = mini ? 2 : 4;
    }
    return obj;
  }
  function buildOption(comp, mini) {
    const st = normalizeStyle(comp.style);
    const isPie = comp.type === 'pie' || comp.type === 'doughnut';
    const isH = comp.type === 'hbar';
    const isLine = comp.type === 'line' || comp.type === 'area';
    const isArea = comp.type === 'area';
    const sers = resolveSeries(comp);
    const hasTitle = !!(comp.title && st.titleShow);
    const titleBoxed = st.titleStyle === 'block' || st.titleStyle === 'pill';
    const numFmt = (v) => (v == null || v === '' ? '' : (st.percent ? fmt(v) + '%' : fmt(v)));

    const opt = {
      backgroundColor: st.bgColor || '#ffffff',
      color: paletteColors(comp),
      textStyle: { fontFamily: FONT },
      animationDuration: 480,
      tooltip: {
        trigger: isPie ? 'item' : 'axis',
        axisPointer: { type: isLine ? 'line' : 'shadow' },
        valueFormatter: (v) => numFmt(v),
      },
      title: hasTitle ? titleOption(comp, st, mini) : { show: false },
    };

    const showLegend = !mini && comp.showLegend && (isPie || sers.length > 1 || sers.length === 1);
    const legendFree = Number.isFinite(st.legendX) || Number.isFinite(st.legendY);
    if (showLegend) {
      let pos;
      if (legendFree) {
        pos = {
          left: Number.isFinite(st.legendX) ? (st.legendX * 100) + '%' : 'center',
          top: Number.isFinite(st.legendY) ? (st.legendY * 100) + '%' : 'middle',
          orient: 'horizontal',
        };
      } else {
        const posMap = {
          top: { top: hasTitle ? (titleBoxed ? 56 : 40) : 10, left: 'center', orient: 'horizontal' },
          bottom: { bottom: 6, left: 'center', orient: 'horizontal' },
          left: { left: 8, top: 'middle', orient: 'vertical' },
          right: { right: 8, top: 'middle', orient: 'vertical' },
        };
        pos = posMap[st.legendPos] || posMap.top;
      }
      opt.legend = Object.assign(
        { textStyle: { fontSize: st.legendSize, color: st.legendColor, fontFamily: FONT }, itemWidth: 14, itemHeight: 9, itemGap: 14 },
        pos,
      );
    } else {
      opt.legend = { show: false };
    }

    const noData = !sers.length || !comp.rows.length;
    if (noData) {
      opt.xAxis = undefined;
      opt.yAxis = undefined;
      opt.legend = { show: false };
      opt.series = [];
      opt.graphic = [{ type: 'text', left: 'center', top: 'middle', style: { text: '在下方数据表中输入数据即可生成图表', fill: '#9aa7bd', fontSize: 14, fontFamily: FONT } }];
      return opt;
    }

    if (isPie) {
      const s = sers[0];
      const data = comp.rows
        .map((r) => ({ name: String(r[comp.xKey] == null ? '' : r[comp.xKey]), value: num(r[s.key]) }))
        .filter((d) => Number.isFinite(d.value));
      const sideLegend = showLegend && !legendFree && (st.legendPos === 'left' || st.legendPos === 'right');
      const center = sideLegend ? [st.legendPos === 'left' ? '58%' : '42%', '52%'] : ['50%', '52%'];
      opt.series = [{
        type: 'pie',
        radius: comp.type === 'doughnut' ? ['46%', '68%'] : '62%',
        center,
        avoidLabelOverlap: true,
        data,
        label: { show: !mini && comp.showValues, formatter: '{b}\n{d}%', fontSize: st.valueSize, color: st.valueColor, fontFamily: FONT },
        labelLine: { show: !mini && comp.showValues },
        itemStyle: { borderColor: '#ffffff', borderWidth: 2 },
        emphasis: { scale: true, scaleSize: 6 },
      }];
      return opt;
    }

    const cats = comp.rows.map((r) => String(r[comp.xKey] == null ? '' : r[comp.xKey]));
    const maxCatLen = cats.reduce((m, c) => Math.max(m, c.length), 0);
    const hasBreak = cats.some((c) => c.indexOf('\n') >= 0);
    const catCrowded = !mini && !isH && !hasBreak && cats.length > 0 && cats.length * Math.max(2, maxCatLen) > 34;
    const catLabelBase = {
      fontSize: mini ? 10 : st.axisLabelSize, color: st.axisLabelColor, fontFamily: FONT,
      interval: 0, hideOverlap: false, lineHeight: mini ? 12 : (st.axisLabelSize + 5),
    };
    if (st.catBox && !mini) {
      Object.assign(catLabelBase, {
        backgroundColor: '#f0f4fa', borderColor: '#c9d7ee', borderWidth: 1, borderRadius: 4,
        padding: [5, 9], align: 'center', verticalAlign: 'middle',
      });
    }
    const catAxis = {
      type: 'category',
      data: cats,
      name: (!isH && !mini && st.xAxisName) ? st.xAxisName : undefined,
      nameLocation: 'middle', nameGap: 30,
      nameTextStyle: { color: st.axisLabelColor, fontFamily: FONT, fontSize: st.axisLabelSize },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: st.gridColor } },
      axisLabel: catCrowded
        ? Object.assign({}, catLabelBase, { rotate: 30, align: 'right', verticalAlign: 'top', margin: 12 })
        : catLabelBase,
    };
    const valAxis = {
      type: 'value',
      name: (st.yAxisName ? st.yAxisName : undefined),
      nameLocation: 'end',
      nameGap: 14,
      nameTextStyle: { color: st.axisLabelColor, fontFamily: FONT, fontSize: st.axisLabelSize, align: 'left' },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { fontSize: mini ? 10 : st.axisLabelSize, color: st.axisLabelColor, fontFamily: FONT, formatter: (v) => numFmt(v) },
      splitLine: { lineStyle: { color: st.gridColor } },
    };
    if (isH) { opt.yAxis = Object.assign({}, catAxis, { inverse: true }); opt.xAxis = valAxis; }
    else { opt.xAxis = catAxis; opt.yAxis = valAxis; }

    const topBase = hasTitle ? (titleBoxed ? 60 : 44) : 14;
    const legendTopExtra = (showLegend && st.legendPos === 'top') ? 28 : 0;
    const catExtra = (hasBreak || st.catBox) ? 24 : 0;
    const bottomExtra = ((showLegend && st.legendPos === 'bottom') ? 34 : 8) + catExtra;
    const nameExtra = st.yAxisName ? 16 : 0;
    opt.grid = mini
      ? { left: 4, right: 10, top: hasTitle ? (titleBoxed ? 40 : 30) : 8, bottom: 4, containLabel: true }
      : { left: 12, right: 20, top: topBase + legendTopExtra + nameExtra, bottom: bottomExtra + 30, containLabel: true };

    opt.series = sers.map((s, si) => {
      let data = comp.rows.map((r) => { const v = num(r[s.key]); return Number.isFinite(v) ? v : null; });
      const base = { name: s.label, type: isLine ? 'line' : 'bar', emphasis: { focus: 'series' } };
      const ov = st.colors && st.colors[s.key];
      if (ov) base.itemStyle = Object.assign({}, base.itemStyle, { color: ov });
      if (!isLine && si === 0 && st.itemColors && st.itemColors.length) {
        data = data.map((v, idx) => (st.itemColors[idx] ? { value: v, itemStyle: { color: st.itemColors[idx] } } : v));
      }
      base.data = data;
      if (isLine) {
        base.smooth = true;
        base.symbolSize = 6;
        base.lineStyle = { width: st.lineWidth };
        base.label = { show: !mini && comp.showValues, position: 'top', fontSize: st.valueSize, color: st.valueColor, fontFamily: FONT, formatter: (p) => numFmt(p.value) };
        if (isArea) base.areaStyle = { opacity: st.areaOpacity };
      } else {
        const slot = 640 / Math.max(1, cats.length * Math.max(1, sers.length));
        base.barMaxWidth = Math.max(12, Math.min(46, Math.round(slot * 0.82)));
        if (sers.length > 1) { base.barGap = '12%'; base.barCategoryGap = '32%'; }
        base.itemStyle = Object.assign({}, base.itemStyle, { borderRadius: isH ? [0, st.barRadius, st.barRadius, 0] : [st.barRadius, st.barRadius, 0, 0] });
        base.label = { show: !mini && comp.showValues, position: isH ? 'right' : 'top', fontSize: st.valueSize, color: st.valueColor, fontFamily: FONT, formatter: (p) => numFmt(p.value) };
      }
      return base;
    });
    return opt;
  }
  function ensureResizeObserver() {
    if (ro || typeof ResizeObserver === 'undefined') return;
    ro = new ResizeObserver((entries) => {
      entries.forEach((en) => {
        const id = en.target.getAttribute('data-chart-id');
        const inst = charts.get(id);
        if (inst) inst.resize();
      });
    });
  }
  function mountChart(comp) {
    if (!stackEl || typeof echarts === 'undefined') return;
    const el = stackEl.querySelector('.cw-chart[data-chart-id="' + comp.id + '"]');
    if (!el) return;
    const mini = el.classList.contains('cw-thumb-chart');
    let inst = charts.get(comp.id);
    if (inst) {
      let dom = null;
      try { dom = inst.getDom(); } catch (e) { dom = null; }
      if (!dom || dom !== el || inst.isDisposed && inst.isDisposed()) { try { inst.dispose(); } catch (e) { /* 忽略 */ } inst = null; }
    }
    if (!inst) {
      inst = echarts.init(el);
      charts.set(comp.id, inst);
      ensureResizeObserver();
      if (ro) ro.observe(el);
    }
    inst.setOption(buildOption(comp, mini), true);
  }
  function disposeCharts() {
    charts.forEach((inst) => { try { inst.dispose(); } catch (e) { /* 忽略 */ } });
    charts.clear();
  }

  /* ---------- 组件的数据表 ---------- */
  function updateTypeTags(comp, table) {
    const ths = table.tHead.rows[0].querySelectorAll('th');
    comp.columns.forEach((col, i) => {
      const tag = ths[i + 1] && ths[i + 1].querySelector('.cw-type-tag');
      if (tag) tag.textContent = col.type === 'number' ? '数值' : '文本';
    });
  }
  function buildTable(comp, wrap) {
    const table = document.createElement('table');
    table.className = 'cw-table';
    const thead = table.createTHead();
    const hr = thead.insertRow();
    const idxHead = document.createElement('th');
    idxHead.className = 'cw-row-no';
    idxHead.textContent = '#';
    hr.appendChild(idxHead);

    comp.columns.forEach((col) => {
      const th = document.createElement('th');
      const box = document.createElement('div');
      box.className = 'cw-th';
      const sp = document.createElement('span');
      sp.className = 'cw-th-label';
      sp.contentEditable = 'plaintext-only';
      sp.textContent = col.label;
      sp.oninput = () => { col.label = sp.innerText.trim() || col.key; saveSoon(); mountChart(comp); refreshAxisOptions(comp); };
      sp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); sp.blur(); } };
      const tag = document.createElement('em');
      tag.className = 'cw-type-tag';
      tag.textContent = col.type === 'number' ? '数值' : '文本';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'cw-col-del';
      del.title = '删除该列';
      del.textContent = '×';
      del.onclick = () => deleteColumn(comp, col.key);
      box.append(sp, tag, del);
      th.appendChild(box);
      hr.appendChild(th);
    });
    const tail = document.createElement('th');
    tail.className = 'cw-row-del';
    hr.appendChild(tail);

    const tbody = table.createTBody();
    comp.rows.forEach((row, ri) => {
      const tr = tbody.insertRow();
      const noCell = tr.insertCell();
      noCell.className = 'cw-row-no';
      noCell.textContent = String(ri + 1);
      comp.columns.forEach((col) => {
        const td = tr.insertCell();
        const sp = document.createElement('span');
        sp.contentEditable = 'plaintext-only';
        sp.textContent = row[col.key] ?? '';
        sp.oninput = () => {
          row[col.key] = sp.innerText;
          inferTypes(comp);
          updateTypeTags(comp, table);
          saveSoon();
          mountChart(comp);
        };
        td.appendChild(sp);
      });
      const delCell = tr.insertCell();
      delCell.className = 'cw-row-del';
      const del = document.createElement('button');
      del.type = 'button';
      del.title = '删除该行';
      del.textContent = '×';
      del.onclick = () => deleteRow(comp, ri);
      delCell.appendChild(del);
    });
    wrap.appendChild(table);
  }
  function addRow(comp) {
    const row = {};
    comp.columns.forEach((c) => { row[c.key] = ''; });
    comp.rows.push(row);
    refreshCard(comp); saveSoon();
  }
  function addColumn(comp) {
    const key = 'n' + uid();
    comp.columns.push({ key, label: '列' + (comp.columns.length + 1), type: 'number' });
    comp.rows.forEach((r) => { r[key] = ''; });
    if (!comp.series.length) comp.series = [key];
    refreshCard(comp); saveSoon();
  }
  function deleteColumn(comp, key) {
    if (comp.columns.length <= 1) { toast('至少保留一列', 'error'); return; }
    comp.columns = comp.columns.filter((c) => c.key !== key);
    comp.rows.forEach((r) => { delete r[key]; });
    if (comp.xKey === key) comp.xKey = firstCategoryKey(comp);
    comp.series = comp.series.filter((k) => k !== key);
    if (!comp.series.length) comp.series = suggestedSeries(comp);
    refreshCard(comp); saveSoon();
  }
  function deleteRow(comp, index) {
    comp.rows.splice(index, 1);
    refreshCard(comp); saveSoon();
  }
  function refreshAxisOptions(comp) {
    if (!stackEl) return;
    const detail = stackEl.querySelector('.cw-detail[data-id="' + comp.id + '"]');
    const xSel = detail && detail.querySelector('#cwFX');
    if (!xSel) return;
    xSel.replaceChildren(...comp.columns.map((c) => new Option(c.label, c.key)));
    xSel.value = comp.columns.some((c) => c.key === comp.xKey) ? comp.xKey : comp.columns[0].key;
    comp.xKey = xSel.value;
  }

  /* ---------- 列表（缩略图相册）与详情编辑空间 ---------- */
  let activeId = null;

  function buildThumb(comp) {
    const card = document.createElement('div');
    card.className = 'cw-thumb';
    card.dataset.id = comp.id;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.onclick = () => openDetail(comp.id);
    card.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(comp.id); } };

    const canvas = document.createElement('div');
    canvas.className = 'cw-thumb-canvas';
    const hold = document.createElement('div');
    hold.className = 'cw-canvas-hold';
    const chartDiv = document.createElement('div');
    chartDiv.className = 'cw-chart cw-thumb-chart';
    chartDiv.dataset.chartId = comp.id;
    const markLayer = document.createElement('div');
    markLayer.className = 'cw-marks';
    hold.append(chartDiv, markLayer);
    canvas.appendChild(hold);

    const foot = document.createElement('div');
    foot.className = 'cw-thumb-foot';

    const info = document.createElement('div');
    info.className = 'cw-thumb-info';
    const ic = document.createElement('span');
    ic.className = 'cw-thumb-ic';
    ic.innerHTML = TYPE_ICON[comp.type] || '';
    const txt = document.createElement('div');
    txt.className = 'cw-thumb-txt';
    const t = document.createElement('b');
    t.className = 'cw-thumb-title';
    t.textContent = comp.title || '未命名图表';
    t.title = comp.title || '未命名图表';
    const s = document.createElement('span');
    s.className = 'cw-thumb-type';
    s.textContent = typeTitle(comp.type);
    txt.append(t, s);
    info.append(ic, txt);

    const acts = document.createElement('div');
    acts.className = 'cw-thumb-acts';
    acts.append(
      iconBtn(ICONS.copy, '复制图表', (e) => { if (e) e.stopPropagation(); duplicateComp(comp.id); }),
      iconBtn(ICONS.trash, '删除图表', (e) => { if (e) e.stopPropagation(); removeComp(comp.id); }, true),
    );

    foot.append(info, acts);
    card.append(canvas, foot);
    renderMarks(comp, markLayer, false);
    return card;
  }

  function buildDataPanel(comp) {
    const dataBox = document.createElement('div');
    dataBox.className = 'cw-comp-data';
    const dhead = document.createElement('div');
    dhead.className = 'cw-data-head';
    const dtitle = document.createElement('b');
    dtitle.textContent = '数据表';
    const dacts = document.createElement('div');
    dacts.className = 'cw-data-acts';
    dacts.append(
      mkBtn('+ 行', 'cw-mini-btn', () => addRow(comp)),
      mkBtn('+ 列', 'cw-mini-btn', () => addColumn(comp)),
    );
    dhead.append(dtitle, dacts);

    const tWrap = document.createElement('div');
    tWrap.className = 'cw-table-wrap';
    buildTable(comp, tWrap);
    tWrap.addEventListener('paste', (e) => {
      const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      if (text && (text.includes('\t') || text.includes('\n'))) {
        e.preventDefault();
        importInto(comp, text);
      }
    });
    const dHint = document.createElement('div');
    dHint.className = 'cw-data-hint';
    dHint.innerHTML = '直接在单元格里编辑；从 Excel 复制后可在表内 <b>Ctrl+V</b> 整块导入。修改会实时反映到上方图表。';
    dataBox.append(dhead, tWrap, dHint);
    return dataBox;
  }

  /* ---------- 贴纸（可拖到图表上的小图标） ---------- */
  function makeMarkEl(m) {
    const el = document.createElement('div');
    el.className = 'cw-mark';
    el.style.left = (m.x * 100) + '%';
    el.style.top = (m.y * 100) + '%';
    el.style.width = m.size + 'px';
    el.style.height = m.size + 'px';
    el.style.color = m.color;
    el.innerHTML = markIcon(m.icon);
    return el;
  }
  function renderMarks(comp, layer, draggable, onChange) {
    if (!layer) return;
    layer.innerHTML = '';
    const marks = (comp.style && comp.style.marks) || [];
    marks.forEach((m, i) => {
      if (!MARK_DEFS[m.icon]) return;
      const el = makeMarkEl(m);
      el.title = MARK_DEFS[m.icon].t + (draggable ? '（拖动移动，点右上角 × 删除）' : '');
      if (draggable) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'cw-mark-del';
        del.textContent = '×';
        del.title = '删除这个贴纸';
        del.onclick = (e) => {
          e.stopPropagation();
          comp.style.marks.splice(i, 1);
          renderMarks(comp, layer, true, onChange);
          if (typeof onChange === 'function') onChange();
          else saveSoon();
        };
        el.appendChild(del);
        bindMarkDrag(el, layer, comp, i, onChange);
      } else {
        el.classList.add('cw-mark-static');
      }
      layer.appendChild(el);
    });
  }
  function bindMarkDrag(el, layer, comp, index, onChange) {
    let dragging = false, moved = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.cw-mark-del')) return;
      e.preventDefault();
      dragging = true; moved = false;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* 忽略 */ }
      el.classList.add('dragging');
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const r = layer.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = Math.max(0.01, Math.min(0.99, (e.clientX - r.left) / r.width));
      const ny = Math.max(0.01, Math.min(0.99, (e.clientY - r.top) / r.height));
      el.style.left = (nx * 100) + '%';
      el.style.top = (ny * 100) + '%';
      const m = comp.style.marks[index];
      if (m) { m.x = nx; m.y = ny; }
      moved = true;
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('dragging');
      try { el.releasePointerCapture(e.pointerId); } catch (_) { /* 忽略 */ }
      if (moved) { if (typeof onChange === 'function') onChange(); else saveSoon(); }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  function refreshDetailMarks(comp) {
    if (!stackEl) return;
    const detail = stackEl.querySelector('.cw-detail[data-id="' + comp.id + '"]');
    const layer = detail && detail.querySelector('.cw-marks');
    if (layer) renderMarks(comp, layer, true);
  }

  function buildDetail(comp) {
    const wrap = document.createElement('div');
    wrap.className = 'cw-detail';
    wrap.dataset.id = comp.id;

    const bar = document.createElement('div');
    bar.className = 'cw-detail-bar';

    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'cw-btn cw-btn-ghost cw-back-btn';
    back.innerHTML = '‹ 返回图表库';
    back.onclick = () => { activeId = null; render(); };

    const dot = document.createElement('span');
    dot.className = 'cw-type-ic';
    dot.innerHTML = TYPE_ICON[comp.type] || '';

    const title = document.createElement('input');
    title.className = 'cw-comp-title';
    title.value = comp.title;
    title.placeholder = '给这个图表起个名字';
    title.oninput = () => { comp.title = title.value; mountChart(comp); saveSoon(); };

    const typeSel = document.createElement('select');
    typeSel.className = 'cw-type-select';
    TYPES.forEach((t) => typeSel.appendChild(new Option(t.t, t.v)));
    typeSel.value = comp.type;
    typeSel.onchange = () => {
      comp.type = typeSel.value;
      if (comp.type === 'pie' || comp.type === 'doughnut') comp.showValues = true;
      dot.innerHTML = TYPE_ICON[comp.type] || '';
      mountChart(comp);
      saveSoon();
    };

    const tools = document.createElement('div');
    tools.className = 'cw-comp-tools';
    tools.append(
      iconBtn(ICONS.copy, '复制图表', () => duplicateComp(comp.id)),
      iconBtn(ICONS.download, '下载 PNG', () => downloadComp(comp)),
      iconBtn(ICONS.trash, '删除图表', () => removeComp(comp.id), true),
    );

    const sizeCtl = document.createElement('div');
    sizeCtl.className = 'cw-size-ctl';
    const wLbl = document.createElement('span');
    wLbl.className = 'cw-size-label';
    wLbl.textContent = '宽';
    const wIn = document.createElement('input');
    wIn.type = 'number';
    wIn.className = 'cw-size-in';
    wIn.min = '0';
    wIn.step = '20';
    wIn.placeholder = '自适应';
    wIn.title = '图表宽度（px），留空或 0 表示自适应';
    const wUnit = document.createElement('span');
    wUnit.className = 'cw-size-unit';
    wUnit.textContent = 'px';
    const hLbl = document.createElement('span');
    hLbl.className = 'cw-size-label';
    hLbl.textContent = '高';
    const hIn = document.createElement('input');
    hIn.type = 'number';
    hIn.className = 'cw-size-in';
    hIn.min = '120';
    hIn.step = '20';
    hIn.title = '图表高度（px）';
    const hUnit = document.createElement('span');
    hUnit.className = 'cw-size-unit';
    hUnit.textContent = 'px';
    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'cw-reset-size';
    autoBtn.textContent = '自适应宽度';
    autoBtn.title = '宽度恢复为自适应';
    sizeCtl.append(wLbl, wIn, wUnit, hLbl, hIn, hUnit, autoBtn);

    bar.append(back, dot, title, typeSel, sizeCtl, tools);

    const body = document.createElement('div');
    body.className = 'cw-detail-body';

    const chartWrap = document.createElement('div');
    chartWrap.className = 'cw-detail-chart';
    const hold = document.createElement('div');
    hold.className = 'cw-canvas-hold';
    const chartDiv = document.createElement('div');
    chartDiv.className = 'cw-chart';
    chartDiv.dataset.chartId = comp.id;
    const markLayer = document.createElement('div');
    markLayer.className = 'cw-marks';
    const resizer = document.createElement('div');
    resizer.className = 'cw-chart-resizer';
    resizer.title = '拖动调整图表尺寸';
    hold.append(chartDiv, markLayer, resizer);
    chartWrap.appendChild(hold);

    body.append(buildStylePanel(comp), chartWrap, buildDataPanel(comp));

    comp.size = normalizeSize(comp.size);

    function applySize() {
      const w = comp.size.w > 0 ? Math.round(comp.size.w) : 0;
      const h = comp.size.h || 400;
      chartDiv.style.height = h + 'px';
      if (w > 0) { hold.style.width = w + 'px'; chartDiv.style.width = w + 'px'; }
      else { hold.style.width = '100%'; chartDiv.style.width = ''; }
      wIn.value = w > 0 ? String(w) : '';
      hIn.value = String(h);
      const inst = charts.get(comp.id);
      if (inst) { try { inst.resize(); } catch (e) { /* 忽略 */ } }
    }
    wIn.onchange = () => {
      const v = Math.round(Number(wIn.value));
      comp.size.w = (Number.isFinite(v) && v > 0) ? Math.max(240, Math.min(2000, v)) : 0;
      applySize(); saveSoon();
    };
    hIn.onchange = () => {
      const v = Math.round(Number(hIn.value));
      comp.size.h = (Number.isFinite(v) && v >= 120) ? Math.min(2000, v) : 400;
      applySize(); saveSoon();
    };
    autoBtn.onclick = () => { comp.size.w = 0; applySize(); saveSoon(); };
    bindChartResize(resizer, chartWrap, hold, comp, applySize);

    wrap.append(bar, body);
    renderMarks(comp, markLayer, true);
    applySize();
    return wrap;
  }

  function bindChartResize(resizer, chartWrap, hold, comp, applySize) {
    let dragging = false, startX = 0, startY = 0, startW = 0, startH = 0, maxW = 1600;
    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      resizer.classList.add('dragging');
      document.body.classList.add('cw-resizing-chart');
      try { resizer.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      startX = e.clientX;
      startY = e.clientY;
      startW = hold.getBoundingClientRect().width;
      startH = comp.size.h || 400;
      maxW = Math.max(240, chartWrap.clientWidth - 40);
    });
    resizer.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const w = Math.round(Math.max(240, Math.min(maxW, startW + (e.clientX - startX))));
      const h = Math.round(Math.max(120, Math.min(2000, startH + (e.clientY - startY))));
      comp.size = comp.size || {};
      comp.size.w = w;
      comp.size.h = h;
      applySize();
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      document.body.classList.remove('cw-resizing-chart');
      try { resizer.releasePointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      saveSoon();
    };
    resizer.addEventListener('pointerup', end);
    resizer.addEventListener('pointercancel', end);
  }

  function renderGallery() {
    const grid = document.createElement('div');
    grid.className = 'cw-gal';
    state.components.forEach((c) => grid.appendChild(buildThumb(c)));
    stackEl.appendChild(grid);
  }
  function renderDetail(comp) { stackEl.appendChild(buildDetail(comp)); }
  function render() {
    disposeCharts();
    stackEl.innerHTML = '';
    if (!state.components.length) {
      activeId = null;
      stackEl.appendChild(buildEmptyPrompt());
      return;
    }
    if (activeId) {
      const comp = state.components.find((c) => c.id === activeId);
      if (comp) renderDetail(comp); else { activeId = null; renderGallery(); }
    } else {
      renderGallery();
    }
    state.components.forEach((c) => mountChart(c));
  }
  function openDetail(id) {
    activeId = id;
    render();
    if (stackEl.scrollIntoView) stackEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function refreshCard(comp) {
    if (activeId === comp.id) {
      const inst = charts.get(comp.id);
      if (inst) { try { inst.dispose(); } catch (e) { /* 忽略 */ } charts.delete(comp.id); }
      stackEl.innerHTML = '';
      renderDetail(comp);
      mountChart(comp);
    } else {
      const old = stackEl.querySelector(`.cw-thumb[data-id="${comp.id}"]`);
      const el = buildThumb(comp);
      if (old) old.replaceWith(el); else stackEl.appendChild(el);
      mountChart(comp);
    }
  }
  function typeTile(type) {
    const t = TYPES.find((x) => x.v === type);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cw-tile';
    b.dataset.type = type;
    b.innerHTML = `<span class="cw-tile-ic">${TYPE_ICON[type] || ''}</span><b>${esc(t.t)}</b><span class="cw-tile-d">${esc(t.d)}</span>`;
    b.onclick = () => createFromType(type);
    return b;
  }
  function buildEmptyPrompt() {
    const box = document.createElement('div');
    box.className = 'cw-empty';
    const hd = document.createElement('div');
    hd.className = 'cw-empty-hd';
    hd.innerHTML = '<b>开始创建你的第一个图表</b><span>先选择一种图表类型，随后会生成一个独立组件，你在它自己的数据表里录入数据即可出图，还可灵活调整样式。</span>';
    const tiles = document.createElement('div');
    tiles.className = 'cw-tiles';
    TYPES.forEach((t) => tiles.appendChild(typeTile(t.v)));
    box.append(hd, tiles);
    return box;
  }
  function duplicateComp(id) {
    const src = state.components.find((c) => c.id === id);
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = uid();
    copy.title = (src.title || '图表') + ' 副本';
    state.components.push(copy);
    render(); saveSoon();
    toast('已复制图表', 'ok');
  }
  function removeComp(id) {
    const comp = state.components.find((c) => c.id === id);
    if (!comp) return;
    if (!window.confirm(`确定删除组件「${comp.title || '未命名'}」吗？`)) return;
    state.components = state.components.filter((c) => c.id !== id);
    render(); saveSoon();
    toast('已删除图表', 'ok');
  }
  function downloadComp(comp) {
    const inst = charts.get(comp.id);
    if (!inst) { toast('图表尚未渲染完成', 'error'); return; }
    let url = '';
    try { url = inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: (comp.style && comp.style.bgColor) || '#ffffff' }); } catch (e) { url = ''; }
    if (!url) { toast('导出失败，请稍后重试', 'error'); return; }
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(comp.title || 'chart').replace(/[\\/:*?"<>|]/g, '_')}-${Date.now()}.png`;
    a.click();
  }

  /* ---------- 类型选择弹窗 ---------- */
  function openPicker() {
    pickerGrid.innerHTML = '';
    TYPES.forEach((t) => pickerGrid.appendChild(typeTile(t.v)));
    pickerEl.hidden = false;
  }
  function closePicker() { pickerEl.hidden = true; }
  function createFromType(type) {
    closePicker();
    const comp = makeComp(type);
    state.components.push(comp);
    saveSoon();
    openDetail(comp.id);
    toast('已创建图表，在数据表里录入数据', 'ok');
  }

  /* ---------- 样式面板（详情页左侧常驻，改动即时生效） ---------- */
  function buildStylePanel(comp) {
    comp.style = normalizeStyle(comp.style);
    const panel = document.createElement('div');
    panel.className = 'cw-style-panel';
    panel.innerHTML = `
      <div class="cw-style-panel-head">样式设置</div>
      <div class="cw-style-form" id="cwStyleForm">
        <div class="cw-group">
          <div class="cw-group-title">数据</div>
          <div class="cw-field"><label>分类轴（X）</label><select id="cwFX"></select></div>
          <div class="cw-field"><label>数值系列（勾选后可在其左侧取色）</label><div class="cw-series" id="cwFSeries"></div></div>
          <div class="cw-field"><label>配色方案</label><select id="cwFPalette"></select></div>
        </div>

        <div class="cw-group">
          <div class="cw-group-title">标题</div>
          <div class="cw-field"><label>标题样式</label><select id="cwFTitleStyle"></select></div>
          <div class="cw-inline">
            <div class="cw-field"><label>对齐</label>
              <select id="cwFTitleAlign">
                <option value="left">居左</option>
                <option value="center">居中</option>
                <option value="right">居右</option>
              </select>
            </div>
            <div class="cw-field cw-field-num"><label>字号</label><input type="number" id="cwFTitleSize" min="10" max="40"></div>
            <div class="cw-field cw-field-color"><label>颜色</label><input type="color" id="cwFTitleColor"></div>
          </div>
          <div class="cw-checks">
            <label class="cw-check"><input type="checkbox" id="cwFTitleShow"> 显示标题</label>
            <label class="cw-check"><input type="checkbox" id="cwFTitleBold"> 加粗</label>
          </div>
        </div>

        <div class="cw-group">
          <div class="cw-group-title">图例</div>
          <div class="cw-inline">
            <div class="cw-field"><label>位置</label>
              <select id="cwFLegendPos">
                <option value="top">顶部</option>
                <option value="bottom">底部</option>
                <option value="left">左侧</option>
                <option value="right">右侧</option>
              </select>
            </div>
            <div class="cw-field cw-field-num"><label>字号</label><input type="number" id="cwFLegendSize" min="9" max="24"></div>
            <div class="cw-field cw-field-color"><label>颜色</label><input type="color" id="cwFLegendColor"></div>
          </div>
          <div class="cw-checks">
            <label class="cw-check"><input type="checkbox" id="cwFLegend"> 显示图例</label>
          </div>
        </div>

        <div class="cw-group">
          <div class="cw-group-title">坐标轴文字</div>
          <div class="cw-inline">
            <div class="cw-field cw-field-num"><label>字号</label><input type="number" id="cwFAxisSize" min="9" max="24"></div>
            <div class="cw-field cw-field-color"><label>文字颜色</label><input type="color" id="cwFAxisColor"></div>
          </div>
          <div class="cw-inline">
            <div class="cw-field cw-field-color"><label>网格线颜色</label><input type="color" id="cwFGridColor"></div>
          </div>
        </div>

        <div class="cw-group">
          <div class="cw-group-title">系列样式</div>
          <div class="cw-inline">
            <div class="cw-field cw-field-num"><label>柱形圆角</label><input type="number" id="cwFBarRadius" min="0" max="18"></div>
            <div class="cw-field cw-field-num"><label>折线粗细</label><input type="number" id="cwFLineWidth" min="1" max="8" step="0.5"></div>
            <div class="cw-field cw-field-num"><label>面积透明度</label><input type="number" id="cwFAreaOpacity" min="0" max="1" step="0.05"></div>
          </div>
          <div class="cw-checks">
            <label class="cw-check"><input type="checkbox" id="cwFValues"> 显示数值标签</label>
          </div>
          <div class="cw-inline">
            <div class="cw-field cw-field-num"><label>数值字号</label><input type="number" id="cwFValueSize" min="8" max="24"></div>
            <div class="cw-field cw-field-color"><label>数值颜色</label><input type="color" id="cwFValueColor"></div>
          </div>
        </div>

        <div class="cw-group">
          <div class="cw-group-title">画布</div>
          <div class="cw-inline">
            <div class="cw-field cw-field-color"><label>背景色</label><input type="color" id="cwFBgColor"></div>
          </div>
        </div>

        <div class="cw-group">
          <div class="cw-group-title">贴纸（拖动到图表上自由摆放）</div>
          <div class="cw-mark-grid" id="cwFMarkPick"></div>
          <div class="cw-field"><label>已添加的贴纸（可改颜色 / 大小 / 删除）</label><div class="cw-mark-list" id="cwFMarkList"></div></div>
        </div>
      </div>`;

    const q = (i) => panel.querySelector('#' + i);
    q('cwFPalette').replaceChildren(...Object.entries(PALETTES).map(([k, p]) => new Option(p.t, k)));
    q('cwFTitleStyle').replaceChildren(...TITLE_PRESETS.map((p) => new Option(p.t, p.v)));

    const xSel = q('cwFX');
    xSel.replaceChildren(...comp.columns.map((c) => new Option(c.label, c.key)));
    xSel.value = comp.columns.some((c) => c.key === comp.xKey) ? comp.xKey : comp.columns[0].key;
    comp.xKey = xSel.value;

    buildSeries(comp, panel);
    buildMarkPicker(comp, panel);
    renderMarkList(comp, panel);
    fillStyleForm(comp, panel);

    const form = panel.querySelector('#cwStyleForm');
    const onEdit = (e) => {
      syncStyleForm(comp, form);
      applyStyle(comp);
      if (e.target && e.target.id === 'cwFPalette') refreshSeriesSwatches(comp, panel);
    };
    form.addEventListener('input', onEdit);
    form.addEventListener('change', onEdit);
    return panel;
  }

  function fillStyleForm(comp, root) {
    const q = (i) => root.querySelector('#' + i);
    const st = comp.style;
    q('cwFPalette').value = comp.palette;
    q('cwFLegend').checked = comp.showLegend;
    q('cwFValues').checked = comp.showValues;
    q('cwFTitleShow').checked = st.titleShow;
    q('cwFTitleStyle').value = st.titleStyle;
    q('cwFTitleAlign').value = st.titleAlign;
    q('cwFTitleSize').value = st.titleSize;
    q('cwFTitleColor').value = toHex(st.titleColor);
    q('cwFTitleBold').checked = st.titleBold;
    q('cwFLegendPos').value = st.legendPos;
    q('cwFLegendSize').value = st.legendSize;
    q('cwFLegendColor').value = toHex(st.legendColor);
    q('cwFAxisSize').value = st.axisLabelSize;
    q('cwFAxisColor').value = toHex(st.axisLabelColor);
    q('cwFGridColor').value = toHex(st.gridColor);
    q('cwFBarRadius').value = st.barRadius;
    q('cwFLineWidth').value = st.lineWidth;
    q('cwFAreaOpacity').value = st.areaOpacity;
    q('cwFValueSize').value = st.valueSize;
    q('cwFValueColor').value = toHex(st.valueColor);
    q('cwFBgColor').value = toHex(st.bgColor);
  }

  function syncStyleForm(comp, form) {
    const q = (i) => form.querySelector('#' + i);
    comp.xKey = q('cwFX').value;
    const picked = [...q('cwFSeries').querySelectorAll('input[type=checkbox]:checked')].map((el) => el.value);
    if (picked.length) comp.series = picked;
    comp.palette = q('cwFPalette').value;
    comp.showLegend = q('cwFLegend').checked;
    comp.showValues = q('cwFValues').checked;
    const st = comp.style;
    st.titleShow = q('cwFTitleShow').checked;
    st.titleStyle = q('cwFTitleStyle').value;
    st.titleAlign = q('cwFTitleAlign').value;
    st.titleSize = clampNum(q('cwFTitleSize').value, 10, 40, 18);
    st.titleColor = q('cwFTitleColor').value;
    st.titleBold = q('cwFTitleBold').checked;
    st.legendPos = q('cwFLegendPos').value;
    st.legendSize = clampNum(q('cwFLegendSize').value, 9, 24, 12);
    st.legendColor = q('cwFLegendColor').value;
    st.axisLabelSize = clampNum(q('cwFAxisSize').value, 9, 24, 12);
    st.axisLabelColor = q('cwFAxisColor').value;
    st.gridColor = q('cwFGridColor').value;
    st.barRadius = clampNum(q('cwFBarRadius').value, 0, 18, 3);
    st.lineWidth = clampNum(q('cwFLineWidth').value, 1, 8, 3);
    st.areaOpacity = clamp01(q('cwFAreaOpacity').value, 0.18);
    st.valueSize = clampNum(q('cwFValueSize').value, 8, 24, 11);
    st.valueColor = q('cwFValueColor').value;
    st.bgColor = q('cwFBgColor').value;
  }

  function applyStyle(comp) {
    mountChart(comp);
    refreshDetailMarks(comp);
    saveSoon();
  }

  function buildSeries(comp, root) {
    const box = root.querySelector('#cwFSeries');
    if (!box) return;
    box.innerHTML = '';
    const nums = numericColumnsOf(comp).length ? numericColumnsOf(comp) : comp.columns;
    const chosen = new Set(comp.series);
    nums.forEach((c, i) => {
      const item = document.createElement('label');
      item.className = 'cw-series-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = c.key;
      cb.checked = chosen.has(c.key);
      cb.onchange = () => item.classList.toggle('on', cb.checked);
      if (cb.checked) item.classList.add('on');
      const sw = document.createElement('input');
      sw.type = 'color';
      sw.className = 'cw-series-color';
      sw.title = '该系列颜色';
      sw.value = (comp.style.colors && comp.style.colors[c.key]) || colorOf(comp, c.key, i);
      sw.oninput = () => { comp.style.colors[c.key] = sw.value; applyStyle(comp); };
      const txt = document.createElement('span');
      txt.className = 'cw-series-name';
      txt.textContent = c.label;
      item.append(cb, sw, txt);
      box.appendChild(item);
    });
    if (!comp.series.length && nums[0]) {
      const first = box.querySelector('input[type=checkbox]');
      if (first) { first.checked = true; first.parentElement.classList.add('on'); comp.series = [first.value]; }
    }
  }

  function refreshSeriesSwatches(comp, root) {
    const box = root.querySelector('#cwFSeries');
    if (!box) return;
    const nums = numericColumnsOf(comp).length ? numericColumnsOf(comp) : comp.columns;
    box.querySelectorAll('.cw-series-item').forEach((item) => {
      const cb = item.querySelector('input[type=checkbox]');
      if (!cb) return;
      const idx = nums.findIndex((c) => c.key === cb.value);
      if (idx < 0) return;
      const sw = item.querySelector('.cw-series-color');
      if (sw) sw.value = (comp.style.colors && comp.style.colors[cb.value]) || colorOf(comp, cb.value, idx);
    });
  }

  function buildMarkPicker(comp, root) {
    const box = root.querySelector('#cwFMarkPick');
    if (!box) return;
    box.innerHTML = '';
    Object.keys(MARK_DEFS).forEach((key) => {
      const def = MARK_DEFS[key];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cw-mark-pick';
      btn.title = '添加贴纸：' + def.t;
      btn.innerHTML = markIcon(key) + '<span>' + def.t + '</span>';
      btn.onclick = () => {
        comp.style.marks.push({ icon: key, x: 0.5, y: 0.5, size: markDefaults.size, color: markDefaults.color });
        renderMarkList(comp, root);
        applyStyle(comp);
      };
      box.appendChild(btn);
    });
  }

  function renderMarkList(comp, root) {
    const box = root.querySelector('#cwFMarkList');
    if (!box) return;
    const marks = (comp.style && comp.style.marks) || [];
    box.innerHTML = '';
    if (!marks.length) {
      const empty = document.createElement('div');
      empty.className = 'cw-mark-empty';
      empty.textContent = '还没有贴纸，点上面的图标添加，然后在图表里拖动摆位';
      box.appendChild(empty);
      return;
    }
    marks.forEach((m, i) => {
      const row = document.createElement('div');
      row.className = 'cw-mark-row';
      const ic = document.createElement('span');
      ic.className = 'cw-mark-row-ic';
      ic.style.color = m.color;
      ic.innerHTML = markIcon(m.icon);
      const color = document.createElement('input');
      color.type = 'color';
      color.value = toHex(m.color);
      color.title = '贴纸颜色';
      color.oninput = () => { m.color = color.value; ic.style.color = color.value; applyStyle(comp); };
      const size = document.createElement('input');
      size.type = 'number';
      size.min = 12; size.max = 90;
      size.value = m.size;
      size.title = '贴纸大小（像素）';
      size.oninput = () => { m.size = clampNum(size.value, 12, 90, markDefaults.size); applyStyle(comp); };
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'cw-mark-row-del';
      del.textContent = '×';
      del.title = '删除这个贴纸';
      del.onclick = () => { marks.splice(i, 1); renderMarkList(comp, root); applyStyle(comp); };
      row.append(ic, color, size, del);
      box.appendChild(row);
    });
  }

  /* ---------- 导入 ---------- */
  function parseGrid(text) {
    const lines = String(text).replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
    if (!lines.length) return null;
    const hasTab = lines.some((l) => l.includes('\t'));
    const delim = hasTab ? '\t' : ',';
    const grid = lines.map((l) => l.split(delim).map((c) => c.trim()));
    const width = Math.max(...grid.map((r) => r.length));
    if (width < 1) return null;
    grid.forEach((r) => { while (r.length < width) r.push(''); });
    const firstRowNumeric = grid[0].every((c) => c === '' || Number.isFinite(num(c)));
    const header = firstRowNumeric ? grid[0].map((_, i) => '列' + (i + 1)) : grid[0];
    const body = firstRowNumeric ? grid : grid.slice(1);
    const columns = header.map((h, i) => ({ key: 'c' + i, label: String(h || ('列' + (i + 1))), type: 'string' }));
    const rows = body.map((r) => {
      const o = {};
      columns.forEach((c, i) => { o[c.key] = r[i] == null ? '' : String(r[i]); });
      return o;
    });
    return { columns, rows };
  }
  function importInto(comp, text) {
    const parsed = parseGrid(text);
    if (!parsed) { toast('数据格式无法识别', 'error'); return; }
    comp.columns = parsed.columns;
    comp.rows = parsed.rows;
    inferTypes(comp);
    comp.xKey = firstCategoryKey(comp);
    comp.series = suggestedSeries(comp);
    refreshCard(comp); saveSoon();
    toast(`已导入 ${comp.rows.length} 行 × ${comp.columns.length} 列`, 'ok');
  }

  /* ---------- 示例 / 清空 ---------- */
  function loadSample() {
    if (!window.confirm('加载示例组件会覆盖当前所有内容，继续吗？')) return;
    state = defaultState();
    render(); save();
    toast('已载入示例组件', 'ok');
  }
  function clearAll() {
    if (!window.confirm('清空会移除所有图表组件，继续吗？')) return;
    state = emptyState();
    render(); save();
    toast('已清空', 'ok');
  }

  /* ---------- 初始化 ---------- */
  function buildDom() {
    view.innerHTML = `
      <div class="cw-wrap">
        <section class="cw-hero">
          <div class="cw-hero-txt">
            <b>图表工作区</b>
            <span>先选择你要做的图表类型，系统会生成一个独立组件；再在它自己的数据表里录入数据（也可从 Excel 复制后粘贴）。标题、图例、坐标轴文字、系列颜色与样式都能随时调整，还能下载 PNG。</span>
          </div>
          <div class="cw-hero-actions">
            <button class="cw-btn cw-btn-ghost" id="cwSample" type="button">示例组件</button>
            <button class="cw-btn cw-btn-ghost cw-btn-danger" id="cwClear" type="button">清空</button>
            <button class="cw-btn cw-btn-primary" id="cwAddChart" type="button">+ 新建图表</button>
          </div>
        </section>

        <div class="cw-stack" id="cwStack"></div>
      </div>

      <div class="cw-picker-mask" id="cwPicker" hidden>
        <div class="cw-picker">
          <div class="cw-picker-head">
            <div>
              <h3>选择图表类型</h3>
              <span>选择后会在下方生成一个独立组件，并为它准备一张数据表</span>
            </div>
            <button class="cw-x" id="cwPickerClose" type="button" aria-label="关闭">×</button>
          </div>
          <div class="cw-tiles" id="cwPickerGrid"></div>
        </div>
      </div>

      <div class="cw-toast-box" id="cwToastBox"></div>
    `;
  }
  function bind() {
    stackEl = view.querySelector('#cwStack');
    countEl_assign(view);
    pickerEl = view.querySelector('#cwPicker');
    pickerGrid = view.querySelector('#cwPickerGrid');
    toastBox = view.querySelector('#cwToastBox');

    view.querySelector('#cwAddChart').onclick = openPicker;
    view.querySelector('#cwSample').onclick = loadSample;
    view.querySelector('#cwClear').onclick = clearAll;
    view.querySelector('#cwPickerClose').onclick = closePicker;

    pickerEl.addEventListener('mousedown', (e) => { if (e.target === pickerEl) closePicker(); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!pickerEl.hidden) closePicker();
    });
  }
  let countEl = null;
  function countEl_assign(v) { countEl = { set textContent(x) { /* 占位，无对应元素 */ this._t = x; } }; }

  /* 图表以「素材库 · 组件库」为唯一数据源：启动先读本地缓存即时出图，再异步对齐组件库 */
  let hydratePromise = null;
  function hydrate() {
    return apiSend('/api/complib?group=chart')
      .then((res) => {
        const items = (res && Array.isArray(res.items) ? res.items : [])
          .filter((it) => it && it.tpl === 'chart-studio' && it.content && it.content.spec);
        if (items.length) {
          const comps = items.map((it) => {
            const comp = normalizeComp(it.content.spec);
            if (!comp) return null;
            comp._cmplib = { id: String(it.id), snap: JSON.stringify(specOf(comp)) };
            return comp;
          }).filter(Boolean);
          loadedRecIds = comps.map((c) => c._cmplib.id);
          state = { components: comps };
          activeId = null;
          render();
          return true;
        }
        // 组件库里还没有图表组件：把本地历史缓存一次性迁移入库
        if (state && state.components.length) persistNow();
        return false;
      })
      .catch(() => false);
  }

  function load() {
    if (loadedOnce) return hydratePromise || Promise.resolve();
    view = document.getElementById('view-charts');
    if (!view) return Promise.resolve();
    buildDom();
    bind();
    let stored = null;
    try { stored = normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')); } catch (e) { stored = null; }
    state = stored || emptyState();
    render();
    loadedOnce = true;
    hydratePromise = hydrate();
    return hydratePromise;
  }

  /* ---------- 图表工坊：全屏弹层（组件库入口） ---------- */
  let studioEl = null;
  let viewHome = null;

  function studioMask() {
    if (studioEl) return studioEl;
    studioEl = document.createElement('div');
    studioEl.className = 'cw-studio-mask';
    studioEl.innerHTML = ''
      + '<div class="cw-studio-card" role="dialog" aria-label="图表工坊">'
      + '  <div class="cw-studio-head">'
      + '    <div class="cw-studio-title"><b>图表工坊</b><span>选类型 → 录数据 → 调样式，图表会自动存进「素材库 · 组件库」，可直接插入推产品画布</span></div>'
      + '    <button type="button" class="cw-studio-x" aria-label="关闭">×</button>'
      + '  </div>'
      + '  <div class="cw-studio-body"></div>'
      + '</div>';
    document.body.appendChild(studioEl);
    studioEl.addEventListener('mousedown', (e) => { if (e.target === studioEl) closeStudio(); });
    studioEl.querySelector('.cw-studio-x').onclick = closeStudio;
    return studioEl;
  }

  function ensureCompOfItem(item) {
    const id = String(item.id);
    let comp = state.components.find((c) => c._cmplib && c._cmplib.id === id);
    if (comp) return comp;
    const spec = (item.content && item.content.spec) || null;
    if (!spec) return null;
    comp = normalizeComp(spec);
    if (!comp) return null;
    comp._cmplib = { id: id, snap: JSON.stringify(specOf(comp)) };
    state.components.push(comp);
    if (loadedRecIds.indexOf(id) < 0) loadedRecIds.push(id);
    return comp;
  }

  function openStudio(opts) {
    const o = opts || {};
    load();
    if (!view) return false;
    if (!viewHome) viewHome = view.parentNode;
    const el = studioMask();
    el.querySelector('.cw-studio-body').appendChild(view);
    document.body.classList.add('cw-studio-open');
    if (o.item && o.item.id) {
      const comp = ensureCompOfItem(o.item);
      activeId = comp ? comp.id : null;
    } else if (o.id) {
      activeId = state.components.some((c) => c.id === o.id) ? o.id : null;
    }
    render();
    requestAnimationFrame(() => { charts.forEach((inst) => { try { inst.resize(); } catch (e) { /* 忽略 */ } }); });
    return true;
  }

  function closeStudio() {
    if (!studioEl) return;
    const body = studioEl.querySelector('.cw-studio-body');
    if (body && view && body.contains(view)) {
      if (viewHome && viewHome.isConnected) viewHome.appendChild(view);
      else document.body.appendChild(view);
    }
    studioEl.remove();
    studioEl = null;
    document.body.classList.remove('cw-studio-open');
    disposeCharts();
    try { window.dispatchEvent(new CustomEvent('complib:changed')); } catch (e) { /* 忽略 */ }
  }

  /* ---------- 外部注入：把素材库转换好的图表组件塞进图表区 ---------- */
  function ensureLoaded() { if (!loadedOnce) load(); }
  function upsertComp(spec) {
    const src = spec && typeof spec === 'object' ? spec : {};
    const comp = makeComp(src.type, src);
    if (src.id) comp.id = String(src.id);
    const idx = src.id ? state.components.findIndex((c) => c.id === comp.id) : -1;
    if (idx >= 0) state.components[idx] = comp;
    else state.components.push(comp);
    return comp;
  }
  function addComponents(list) {
    ensureLoaded();
    if (!view || !stackEl) return [];
    const arr = Array.isArray(list) ? list : [list];
    const created = arr.filter(Boolean).map((spec) => upsertComp(spec));
    render(); save();
    return created;
  }
  function importComp(spec) {
    const created = addComponents([spec]);
    return created[0] || null;
  }

  /* ---------- 外部注入：把 style.marks 渲染为贴纸层（素材库左侧舞台复用图表区逻辑） ---------- */
  function renderMarksInto(layer, comp, opts) {
    if (!layer) return;
    const o = opts || {};
    if (!comp.style || typeof comp.style !== 'object') comp.style = {};
    if (!Array.isArray(comp.style.marks)) comp.style.marks = [];
    renderMarks(comp, layer, !!o.draggable, o.draggable ? o.onChange : null);
  }

  /* ---------- 外部注入：返回全部可用贴纸定义（供素材库面板构建选择器） ---------- */
  function markDefs() {
    return Object.keys(MARK_DEFS).map((key) => ({ key, title: MARK_DEFS[key].t, icon: markIcon(key) }));
  }

  /* ---------- 外部注入：把组件规格渲染成实时图表到任意容器（素材库「一键变为可编辑」用） ---------- */
  function renderInto(container, spec) {
    if (!container || typeof echarts === 'undefined') return null;
    const src = spec && typeof spec === 'object' ? spec : {};
    const comp = makeComp(src.type, src);
    if (src.id) comp.id = String(src.id);
    let inst = echarts.getInstanceByDom(container);
    if (!inst) inst = echarts.init(container);
    inst.setOption(buildOption(comp, false), true);
    return inst;
  }

  function applyOption(inst, spec, opts) {
    if (!inst || typeof inst.setOption !== 'function') return;
    const o = opts || {};
    const src = spec && typeof spec === 'object' ? spec : {};
    const comp = makeComp(src.type, src);
    if (src.id) comp.id = String(src.id);
    const option = buildOption(comp, false);
    if (o.instant) option.animation = false;
    inst.setOption(option, true);
  }

  /* ---------- 供推产品渲染：规格 → ECharts option ---------- */
  function optionOf(spec) {
    const src = spec && typeof spec === 'object' ? spec : {};
    const comp = makeComp(src.type, src);
    if (src.id) comp.id = String(src.id);
    return buildOption(comp, false);
  }

  function reload() {
    if (!loadedOnce) return load();
    return hydrate();
  }

  return {
    load,
    reload,
    addComponents,
    importComp,
    renderInto,
    renderMarksInto,
    applyOption,
    optionOf,
    markDefs,
    openStudio,
    closeStudio,
    get loaded() { return loadedOnce; },
  };
})();

window.CW = ChartWorkspace;
