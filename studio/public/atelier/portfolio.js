(function () {
  'use strict';

  var root = document.getElementById('view-datacenter');
  if (!root) return;
  var $ = function (sel) { return root.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); };

  var PALETTE = ['#1268e8', '#d98a1e', '#2f9e6f', '#8e6bd6', '#d75555', '#3b8fa8'];
  var AXIS_LABEL = { fontSize: 10, color: '#8290a5' };
  var SPLIT_LINE = { lineStyle: { color: '#edf1f6' } };
  var TAB_KEYS = ['overview', 'risk', 'optimize', 'datasrc'];

  var state = {
    loaded: false, loading: false, bound: false, importing: false,
    data: null, status: null, result: null, opt: null,
    charts: {}, chartOptions: {}, chartSize: {}, tab: 'overview',
    weights: [], rebalance: 'quarterly', rf: 0.02
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var toastEl = null;
  function toast(msg, type) {
    if (typeof window.__toast === 'function') { window.__toast(msg, type || ''); return; }
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:9999;max-width:340px;padding:12px 16px;border-radius:12px;background:#16202e;color:#fff;font-size:13px;line-height:1.6;box-shadow:0 12px 30px -12px rgba(0,0,0,.5);opacity:0;transition:.25s;';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.style.background = type === 'error' ? '#c0392b' : (type === 'warn' ? '#9a6700' : (type === 'success' ? '#1a7f37' : '#16202e'));
    toastEl.style.opacity = '1';
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(function () { toastEl.style.opacity = '0'; }, 4200);
  }

  function fmtPct(x, d) {
    if (x == null || !isFinite(x)) return '—';
    return (x * 100).toFixed(d == null ? 2 : d) + '%';
  }
  function signedPct(x, d) {
    if (x == null || !isFinite(x)) return '—';
    return (x > 0 ? '+' : '') + fmtPct(x, d);
  }
  function fmtNum(x, d) {
    if (x == null || !isFinite(x)) return '—';
    return Number(x).toFixed(d == null ? 2 : d);
  }
  function fmtInt(x) {
    if (x == null || !isFinite(x)) return '—';
    return Number(x).toLocaleString('zh-CN');
  }
  function tone(x) { return x >= 0 ? 'dc-pos' : 'dc-neg'; }
  function setText(sel, text) {
    var el = $(sel);
    if (el) el.textContent = text;
  }
  function axisLabel(formatter) {
    var o = { fontSize: 10, color: '#8290a5' };
    if (formatter) o.formatter = formatter;
    return o;
  }

  var PF_CHART_SEL = {
    net: '#pfChart1', compare: '#pfChart2', dd: '#pfChart3',
    corr: '#pfChart4', scan: '#pfChart5', riskcmp: '#pfChart6'
  };
  var PF_CHART_TITLE = {
    net: '组合净值路径', compare: '累计收益对比', dd: '组合回撤曲线',
    corr: '相关系数矩阵', scan: '风险收益扫描', riskcmp: '组合与单标的波动回撤对比'
  };
  var PF_SIZE_KEY = 'dc.pf.chart.px.v2';
  var PF_MIN_PX = 240;
  var PF_MAX_PX = 4000;

  function readPfSizes() {
    try {
      var raw = window.localStorage.getItem(PF_SIZE_KEY);
      var o = raw ? JSON.parse(raw) : null;
      if (o && typeof o === 'object') return o;
    } catch (e) { }
    return {};
  }

  var pfSizes = readPfSizes();

  function savePfSizes() {
    try { window.localStorage.setItem(PF_SIZE_KEY, JSON.stringify(pfSizes)); } catch (e) { }
  }

  function clampPfPx(v, fallback) {
    var n = Math.round(Number(v) || 0);
    if (!n) return fallback || 0;
    return Math.min(PF_MAX_PX, Math.max(PF_MIN_PX, n));
  }

  function applyPfSize(key, el) {
    el = el || $(PF_CHART_SEL[key]);
    if (!el) return;
    var s = pfSizes[key];
    if (s && s.w && s.h) {
      el.style.width = s.w + 'px';
      el.style.height = s.h + 'px';
    } else {
      el.style.width = '';
      el.style.height = '';
    }
  }

  function syncPfSizeInput(key) {
    var wEl = $('[data-pf-size-w="' + key + '"]');
    var hEl = $('[data-pf-size-h="' + key + '"]');
    var s = pfSizes[key] || state.chartSize[key] || {};
    if (wEl && document.activeElement !== wEl) wEl.value = s.w || '';
    if (hEl && document.activeElement !== hEl) hEl.value = s.h || '';
  }

  function setPfSize(key, w, h) {
    pfSizes[key] = { w: w, h: h };
    savePfSizes();
    var el = $(PF_CHART_SEL[key]);
    if (!el) return;
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    var chart = state.charts[key];
    if (chart && !chart.isDisposed()) chart.resize();
    state.chartSize[key] = { w: el.clientWidth || w, h: el.clientHeight || h };
  }

  function clearPfSize(key) {
    delete pfSizes[key];
    savePfSizes();
    var el = $(PF_CHART_SEL[key]);
    if (el) { el.style.width = ''; el.style.height = ''; }
    var chart = state.charts[key];
    if (chart && !chart.isDisposed()) chart.resize();
    if (el) state.chartSize[key] = { w: el.clientWidth || 0, h: el.clientHeight || 0 };
    syncPfSizeInput(key);
  }

  function pfInputs(key) {
    return {
      w: $('[data-pf-size-w="' + key + '"]'),
      h: $('[data-pf-size-h="' + key + '"]')
    };
  }

  function pfNum(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(s)) return 0;
    var n = parseInt(s, 10);
    if (!n || n < PF_MIN_PX || n > PF_MAX_PX) return 0;
    return n;
  }

  function previewPfSize(key) {
    var els = pfInputs(key);
    var rawW = String((els.w && els.w.value) || '').trim();
    var rawH = String((els.h && els.h.value) || '').trim();
    if ((rawW && !pfNum(rawW)) || (rawH && !pfNum(rawH))) return;
    if (!rawW && !rawH) return;
    var prev = pfSizes[key] || {};
    var base = state.chartSize[key] || {};
    var w = pfNum(rawW) || prev.w || base.w;
    var h = pfNum(rawH) || prev.h || base.h;
    if (!w || !h) return;
    setPfSize(key, w, h);
  }

  function commitPfSize(key, force) {
    var els = pfInputs(key);
    var wEl = els.w, hEl = els.h;
    if (wEl && hEl && !String(wEl.value).trim() && !String(hEl.value).trim()) {
      clearPfSize(key);
      return;
    }
    var prev = pfSizes[key] || {};
    var base = state.chartSize[key] || {};
    var w = clampPfPx(wEl && wEl.value, prev.w || base.w);
    var h = clampPfPx(hEl && hEl.value, prev.h || base.h);
    if (!w || !h) return;
    setPfSize(key, w, h);
    if (wEl && (force || document.activeElement !== wEl)) wEl.value = w;
    if (hEl && (force || document.activeElement !== hEl)) hEl.value = h;
  }

  function downloadPfChart(key) {
    var opt = state.chartOptions[key];
    var s = pfSizes[key] || state.chartSize[key];
    if (!opt || !s || !s.w || !s.h) { toast('图表尚未渲染，请先完成测算', 'warn'); return; }
    if (typeof window.DCChartExport !== 'function') { toast('导出组件未就绪，请刷新页面', 'error'); return; }
    var w = Math.round(s.w), h = Math.round(s.h);
    window.DCChartExport(opt, w, h, w, h, false, PF_CHART_TITLE[key]);
  }

  function putChart(key, sel, option) {
    if (!window.echarts) return;
    var el = $(sel);
    if (el) applyPfSize(key, el);
    if (!el || !el.clientWidth) return;
    var chart = state.charts[key];
    if (chart && chart.getDom() !== el) { chart.dispose(); chart = null; }
    if (!chart || chart.isDisposed()) chart = window.echarts.init(el);
    chart.setOption(option, true);
    chart.resize();
    state.charts[key] = chart;
    state.chartOptions[key] = option;
    state.chartSize[key] = { w: el.clientWidth || 0, h: el.clientHeight || 0 };
    syncPfSizeInput(key);
  }

  function clearChart(key) {
    var chart = state.charts[key];
    if (chart && !chart.isDisposed()) chart.dispose();
    state.charts[key] = null;
  }

  function resizeCharts() {
    Object.keys(state.charts).forEach(function (k) {
      var c = state.charts[k];
      if (c && !c.isDisposed()) {
        c.resize();
        var dom = c.getDom();
        if (dom) state.chartSize[k] = { w: dom.clientWidth || 0, h: dom.clientHeight || 0 };
        if (!pfSizes[k]) syncPfSizeInput(k);
      }
    });
  }

  function zoomComponents() {
    return [
      { type: 'inside', throttle: 60 },
      {
        type: 'slider', height: 15, bottom: 8, borderColor: 'transparent',
        backgroundColor: '#f4f7fb', fillerColor: 'rgba(18,104,232,.08)',
        handleStyle: { color: '#1268e8' }, textStyle: { fontSize: 9, color: '#8290a5' }
      }
    ];
  }

  function sampleIdx(len, max) {
    var out = [];
    if (len <= max) {
      for (var i = 0; i < len; i++) out.push(i);
      return out;
    }
    var step = Math.ceil(len / max);
    for (var j = 0; j < len; j += step) out.push(j);
    if (out[out.length - 1] !== len - 1) out.push(len - 1);
    return out;
  }

  function weightText(w, names) {
    return names.map(function (n, i) {
      var pct = Math.round((w[i] || 0) * 1000) / 10;
      return n + ' ' + pct + '%';
    }).join(' · ');
  }

  function weightSummary(w) {
    return w.map(function (x) { return Math.round(x * 100); }).join('/');
  }

  /* ---------------- 参数区 ---------------- */

  function syncDates() {
    var data = state.data, s = $('#pfStart'), e = $('#pfEnd');
    if (!data || !s || !e || !data.dates.length) return;
    var firstText = window.POModel.serialToText(data.dates[0]);
    var lastText = window.POModel.serialToText(data.dates[data.dates.length - 1]);
    s.min = firstText; s.max = lastText;
    e.min = firstText; e.max = lastText;
    if (!s.value || window.POModel.textToSerial(s.value) < data.dates[0]) s.value = firstText;
    if (!e.value || window.POModel.textToSerial(e.value) > data.dates[data.dates.length - 1]) e.value = lastText;
  }

  function renderWeights(weights) {
    var box = $('#pfWeights');
    var data = state.data;
    if (!box || !data) return;
    var names = data.series.map(function (s) { return s.name; });
    box.innerHTML = names.map(function (n, i) {
      var v = weights && weights[i] != null ? Math.round(weights[i] * 100) : Math.round(100 / names.length);
      return '<label class="dc-field pf-weight-field"><span>' + esc(n) + '</span>' +
        '<input type="number" min="0" max="100" step="1" value="' + v + '" data-pf-weight="' + i + '" aria-label="' + esc(n) + '权重（%）"><em>%</em></label>';
    }).join('');
    updateWeightTip();
  }

  function readWeights() {
    var raw = $$('#pfWeights input[data-pf-weight]').map(function (el) {
      var v = Number(el.value);
      return isFinite(v) && v > 0 ? v : 0;
    });
    return raw;
  }

  function updateWeightTip() {
    var tip = $('#pfWeightTip');
    if (!tip) return;
    var raw = readWeights();
    var sum = raw.reduce(function (a, b) { return a + b; }, 0);
    if (!sum) {
      tip.textContent = '权重均为 0，将按等权测算';
      tip.className = 'pf-weight-tip is-warn';
      return;
    }
    var norm = raw.map(function (x) { return Math.round(x / sum * 100)}).join(' / ');
    tip.textContent = sum === 100 ? '合计 100%' : '合计 ' + Math.round(sum) + '%，按 ' + norm + ' 归一化';
    tip.className = 'pf-weight-tip' + (sum === 100 ? '' : ' is-warn');
  }

  function readParams() {
    var raw = readWeights();
    var sum = raw.reduce(function (a, b) { return a + b; }, 0);
    var rf = Number(($('#pfRf') || {}).value);
    return {
      startSerial: window.POModel.textToSerial(($('#pfStart') || {}).value),
      endSerial: window.POModel.textToSerial(($('#pfEnd') || {}).value),
      weights: sum > 0 ? raw.map(function (x) { return x / sum; }) : raw,
      rebalance: ($('#pfRebalance') || {}).value || 'quarterly',
      rf: isFinite(rf) ? rf / 100 : 0.02
    };
  }

  function resetForm() {
    var s = $('#pfStart'), e = $('#pfEnd');
    if (state.data && state.data.dates.length) {
      s.value = window.POModel.serialToText(state.data.dates[0]);
      e.value = window.POModel.serialToText(state.data.dates[state.data.dates.length - 1]);
    }
    $('#pfRebalance').value = 'quarterly';
    $('#pfRf').value = '2';
    var n = state.data ? state.data.series.length : 0;
    renderWeights(n ? new Array(n).fill(1 / n) : []);
  }

  function renderParamSummary(r) {
    var p = r.params;
    setText('#pfParamSummary', p.startText + ' → ' + p.endText + ' · ' + weightSummary(r.weights) + ' · ' + p.rebalanceText);
    setText('#pfParamRange', '区间 ' + fmtInt(p.rows) + ' 个交易日 · 起点归一为 1.00');
    setText('#pfTopTip', '· ' + fmtInt(p.rows) + ' 个交易日');
  }

  /* ---------------- 渲染：概览 ---------------- */

  function renderHero(r) {
    var m = r.metrics;
    var gap = m.cumReturn - r.equal.metrics.cumReturn;
    var heroes = [
      { label: '组合累计收益率', value: signedPct(m.cumReturn), sub: m.days + ' 个交易日 · ' + r.params.rebalanceText, cls: tone(m.cumReturn) },
      { label: '相对等权超额', value: signedPct(gap), sub: '等权累计 ' + fmtPct(r.equal.metrics.cumReturn), cls: tone(gap) },
      { label: '最大回撤', value: fmtPct(m.maxDrawdown), sub: '回撤 ' + fmtInt(m.drawdownDays) + ' 个交易日', cls: m.maxDrawdown >= 0 ? '' : 'dc-neg' }
    ];
    $('#pfHeroMetrics').innerHTML = heroes.map(function (h) {
      return '<div class="dc-hero-metric"><span>' + esc(h.label) + '</span><strong class="' + h.cls + '">' + h.value + '</strong><small>' + esc(h.sub) + '</small></div>';
    }).join('');

    var stats = [
      ['区间年化收益', signedPct(m.annualized), '按 ' + fmtNum(m.years, 2) + ' 年折算'],
      ['年化波动率', fmtPct(m.vol), '日收益标准差 × √244'],
      ['夏普比率', fmtNum(m.sharpe), '无风险利率 ' + fmtPct(m.rf, 1)],
      ['Calmar', fmtNum(m.calmar), '年化收益 / 最大回撤'],
      ['上涨交易日占比', fmtPct(m.winRate, 1), '共 ' + fmtInt(m.periods) + ' 个交易日'],
      ['单日极值', signedPct(m.bestDay) + ' / ' + signedPct(m.worstDay), '最好 / 最差']
    ];
    $('#pfKpis').innerHTML = stats.map(function (s, i) {
      var cls = (i === 0 || i === 2) ? ' ' + tone(i === 0 ? m.annualized : m.sharpe) : '';
      return '<div class="dc-metric"><span>' + esc(s[0]) + '</span><b class="' + cls + '">' + s[1] + '</b><small>' + esc(s[2]) + '</small></div>';
    }).join('');

    var win = gap > 0;
    var concl = $('#pfConclusion');
    if (concl) {
      var ddFrom = r.dates[r.maxDrawdownFrom] != null ? window.POModel.serialToText(r.dates[r.maxDrawdownFrom]) : '—';
      var ddTo = r.dates[r.maxDrawdownTo] != null ? window.POModel.serialToText(r.dates[r.maxDrawdownTo]) : '—';
      concl.innerHTML = '<span class="dc-result-note-label">PORTFOLIO CONCLUSION</span>' +
        '<b class="' + (win ? 'dc-pos' : '') + '">' + esc(win ? '当前配比在所选区间跑赢等权' : '当前配比在所选区间未跑赢等权') + '</b>' +
        '<p>组合累计收益 <strong class="' + tone(m.cumReturn) + '">' + signedPct(m.cumReturn) + '</strong>，等权累计收益 ' + fmtPct(r.equal.metrics.cumReturn) +
        '，累计超额 <strong class="' + tone(gap) + '">' + signedPct(gap) + '</strong>；最大回撤 ' + fmtPct(m.maxDrawdown) + '（' + ddFrom + ' → ' + ddTo + '）。</p>' +
        '<button class="dc-text-btn" type="button" data-pf-goto="risk">查看回撤与相关性分析 →</button>';
    }
  }

  function renderYearTable(r) {
    var el = $('#pfYearTable');
    if (!el) return;
    if (!r.yearly || !r.yearly.length) {
      el.innerHTML = '<div class="dc-loading">区间不足一年，暂无年度收益拆分</div>';
      return;
    }
    var maxAbs = 0.01;
    r.yearly.forEach(function (y) { maxAbs = Math.max(maxAbs, Math.abs(y.ret)); });
    var rows = r.yearly.map(function (y) {
      var w = Math.max(2, Math.round(Math.abs(y.ret) / maxAbs * 100));
      var color = y.ret >= 0 ? '#d75555' : '#2f9e6f';
      return '<tr><td>' + y.year + '</td><td class="' + tone(y.ret) + '">' + signedPct(y.ret) + '</td>' +
        '<td><span class="pf-bar-track"><span class="pf-bar" style="width:' + w + '%;background:' + color + '"></span></span></td></tr>';
    }).join('');
    el.innerHTML = '<table class="dc-table"><thead><tr><th>年份</th><th>组合收益率</th><th>收益强度</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  /* ---------------- 渲染：风险 ---------------- */

  function renderRiskPanel(r) {
    var stats = $('#pfRiskStats');
    if (stats) {
      var m = r.metrics;
      var ddFrom = r.dates[r.maxDrawdownFrom] != null ? window.POModel.serialToText(r.dates[r.maxDrawdownFrom]) : '—';
      var ddTo = r.dates[r.maxDrawdownTo] != null ? window.POModel.serialToText(r.dates[r.maxDrawdownTo]) : '—';
      var items = [
        ['最大回撤', fmtPct(m.maxDrawdown)],
        ['回撤修复天数', fmtInt(m.drawdownDays)],
        ['回撤区间', ddFrom + ' → ' + ddTo],
        ['年化波动', fmtPct(m.vol)]
      ];
      stats.innerHTML = items.map(function (it) {
        return '<div class="dc-analysis-stat"><span>' + esc(it[0]) + '</span><b>' + esc(it[1]) + '</b></div>';
      }).join('');
    }

    var pairs = [];
    for (var i = 0; i < r.names.length; i++) {
      for (var j = i + 1; j < r.names.length; j++) {
        pairs.push({ a: r.names[i], b: r.names[j], v: r.corr[i][j] });
      }
    }
    var text = $('#pfRiskText');
    if (text) {
      var lines = [];
      if (!pairs.length) {
        lines.push('当前只有 1 个标的，尚不构成组合，分散效果无从谈起。');
      } else {
        var sorted = pairs.slice().sort(function (x, y) { return x.v - y.v; });
        var low = sorted[0], high = sorted[sorted.length - 1];
        lines.push('两两相关系数区间为 ' + fmtNum(low.v, 2) + '（' + esc(low.a) + ' 与 ' + esc(low.b) + '）至 ' + fmtNum(high.v, 2) + '（' + esc(high.a) + ' 与 ' + esc(high.b) + '）。');
        lines.push(high.v < 0.3 ? '标的间相关性偏低，组合分散效果较为明显：同涨同跌的概率不高，波动被相互抵消的空间较大。'
          : (high.v < 0.7 ? '标的间相关性处于中等水平，分散效果有限，但组合波动仍低于单一标的。'
            : '标的间相关性较高，分散效果偏弱，组合波动接近单一标的，配比调整对回撤的改善空间有限。'));
        lines.push('组合最大回撤 ' + fmtPct(m.maxDrawdown) + '，发生在 ' + ddFrom + ' 至 ' + ddTo + ' 之间，期间需要 ' + fmtInt(m.drawdownDays) + ' 个交易日完成修复。');
      }
      text.innerHTML = lines.map(function (t) { return '<p>' + t + '</p>'; }).join('');
    }

    var con = $('#pfContribTable');
    if (con) {
      var rows = r.contributions.map(function (c) {
        var w = Math.max(2, Math.round(Math.abs(c.share) * 100));
        var color = c.contrib >= 0 ? '#d75555' : '#2f9e6f';
        return '<tr><td>' + esc(c.name) + '</td><td>' + fmtPct(c.weight, 1) + '</td><td class="' + tone(c.cumReturn) + '">' + signedPct(c.cumReturn) +
          '</td><td class="' + tone(c.contrib) + '">' + signedPct(c.contrib) + '</td>' +
          '<td><span class="pf-bar-track"><span class="pf-bar" style="width:' + w + '%;background:' + color + '"></span></span> ' + fmtPct(c.share, 1) + '</td></tr>';
      }).join('');
      con.innerHTML = '<table class="dc-table"><thead><tr><th>标的</th><th>初始权重</th><th>区间收益率</th><th>收益贡献</th><th>贡献占比</th></tr></thead><tbody>' + rows + '</tbody></table>';
    }
  }

  /* ---------------- 渲染：组合 vs 单标的 ---------------- */

  function assetMetrics(a) {
    return a.metrics || a;
  }

  function renderRiskCompare(r) {
    var el = $('#pfVsTable');
    if (!el) return;
    var m = r.metrics;
    var rows = ['<tr class="is-selected"><td>组合<span class="dc-current-mark">当前</span></td>' +
      '<td class="' + tone(m.annualized) + '">' + signedPct(m.annualized) + '</td>' +
      '<td>' + fmtPct(m.vol) + '</td>' +
      '<td class="dc-neg">' + fmtPct(m.maxDrawdown) + '</td>' +
      '<td>' + fmtNum(m.sharpe) + '</td><td class="dc-neutral">—</td><td class="dc-neutral">—</td></tr>'];
    r.perAssetCurve.forEach(function (a) {
      var am = assetMetrics(a);
      var volGain = am.vol - m.vol;
      var ddGain = m.maxDrawdown - am.maxDrawdown;
      rows.push('<tr><td>' + esc(a.name) + '</td>' +
        '<td class="' + tone(am.annualized) + '">' + signedPct(am.annualized) + '</td>' +
        '<td>' + fmtPct(am.vol) + '</td>' +
        '<td class="dc-neg">' + fmtPct(am.maxDrawdown) + '</td>' +
        '<td>' + fmtNum(am.sharpe) + '</td>' +
        '<td class="' + tone(volGain) + '">' + signedPct(volGain) + '</td>' +
        '<td class="' + tone(ddGain) + '">' + signedPct(ddGain) + '</td></tr>');
    });
    el.innerHTML = '<table class="dc-table"><thead><tr><th>标的</th><th>年化收益</th><th>年化波动</th><th>最大回撤</th><th>夏普</th><th>降波幅</th><th>减回撤</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>';
    setText('#pfVsNote', '降波幅 = 该标的年化波动 − 组合年化波动；减回撤 = 组合最大回撤幅度 − 该标的回撤幅度（均按幅度绝对值比较）。两者为正表示组合比单持该标的更稳，为负表示该标的本身更稳。改权重或改区间后会实时重算。');
  }

  function drawRiskCompare(r) {
    var cats = ['组合'].concat(r.perAssetCurve.map(function (a) { return a.name; }));
    var volData = [r.metrics.vol].concat(r.perAssetCurve.map(function (a) { return assetMetrics(a).vol; }));
    var ddData = [Math.abs(r.metrics.maxDrawdown)].concat(r.perAssetCurve.map(function (a) { return Math.abs(assetMetrics(a).maxDrawdown); }));
    putChart('riskcmp', '#pfChart6', {
      animationDuration: 420,
      grid: { left: 12, right: 16, top: 36, bottom: 10, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: function (v) { return fmtPct(v); } },
      legend: { top: 0, left: 2, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 10, color: '#5b6b82' } },
      xAxis: { type: 'category', data: cats, axisLabel: axisLabel(), axisTick: { show: false }, axisLine: { lineStyle: { color: '#dfe6ef' } } },
      yAxis: { type: 'value', axisLabel: axisLabel(function (v) { return Math.round(v * 100) + '%'; }), splitLine: SPLIT_LINE },
      series: [
        {
          name: '年化波动率', type: 'bar', barMaxWidth: 26, itemStyle: { color: '#1268e8', borderRadius: [3, 3, 0, 0] }, data: volData,
          label: { show: true, position: 'top', fontSize: 9, color: '#5b6b82', formatter: function (p) { return fmtPct(p.value, 1); } }
        },
        {
          name: '最大回撤幅度', type: 'bar', barMaxWidth: 26, itemStyle: { color: '#9ed4b8', borderRadius: [3, 3, 0, 0] }, data: ddData,
          label: { show: true, position: 'top', fontSize: 9, color: '#1a7f37', formatter: function (p) { return fmtPct(p.value, 1); } }
        }
      ]
    });
  }

  /* ---------------- 渲染：权重优化 ---------------- */

  function renderOptTable(r, opt) {
    var el = $('#pfOptTable');
    if (!el) return;
    if (!opt) {
      el.innerHTML = '<div class="dc-loading">权重优化计算未完成</div>';
      return;
    }
    var list = [
      { key: 'current', name: '当前配比', weights: r.weights, metrics: r.metrics, current: true },
      { key: 'equal', name: opt.equal.name, weights: opt.equal.weights, metrics: opt.equal.metrics },
      { key: 'minVol', name: opt.minVol.name, weights: opt.minVol.weights, metrics: opt.minVol.metrics },
      { key: 'maxSharpe', name: opt.maxSharpe.name, weights: opt.maxSharpe.weights, metrics: opt.maxSharpe.metrics },
      { key: 'riskParity', name: opt.riskParity.name, weights: opt.riskParity.weights, metrics: opt.riskParity.metrics }
    ];
    var rows = list.map(function (s) {
      var cls = s.current ? ' class="is-selected"' : '';
      var op = s.current ? '<span class="dc-current-mark">当前</span>' : '<button class="dc-btn-mini" type="button" data-pf-apply="' + s.key + '">应用</button>';
      return '<tr' + cls + '><td>' + esc(s.name) + '</td><td class="pf-weight-cell">' + esc(weightText(s.weights, r.names)) + '</td>' +
        '<td class="' + tone(s.metrics.cumReturn) + '">' + signedPct(s.metrics.cumReturn) + '</td>' +
        '<td>' + fmtPct(s.metrics.vol) + '</td><td>' + fmtNum(s.metrics.sharpe) + '</td>' +
        '<td class="' + (s.metrics.maxDrawdown >= 0 ? '' : 'dc-neg') + '">' + fmtPct(s.metrics.maxDrawdown) + '</td><td>' + op + '</td></tr>';
    }).join('');
    el.innerHTML = '<table class="dc-table"><thead><tr><th>方案</th><th>权重分布</th><th>累计收益</th><th>年化波动</th><th>夏普</th><th>最大回撤</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
    var note = $('#pfOptNote');
    if (note) {
      note.textContent = '扫描步长 ' + (opt.scan.step * 100).toFixed(0) + '%，共 ' + opt.scan.points.length + ' 个权重组合；最优解在样本内取得，仅作配比参考。';
    }
  }

  /* ---------------- 图表 ---------------- */

  function drawNet(r) {
    var idx = sampleIdx(r.dates.length, 900);
    var cats = idx.map(function (i) { return window.POModel.serialToText(r.dates[i]); });
    var series = [{
      name: '组合净值', type: 'line', showSymbol: false,
      lineStyle: { width: 2.4, color: PALETTE[0] }, itemStyle: { color: PALETTE[0] },
      data: idx.map(function (i) { return Math.round(r.equity[i] * 10000) / 10000; })
    }];
    r.perAssetCurve.forEach(function (a, j) {
      var color = PALETTE[(j + 1) % PALETTE.length];
      series.push({
        name: a.name, type: 'line', showSymbol: false,
        lineStyle: { width: 1.3, type: 'dashed', color: color }, itemStyle: { color: color },
        data: idx.map(function (i) { return Math.round(a.curve[i] * 10000) / 10000; })
      });
    });
    putChart('net', '#pfChart1', {
      animationDuration: 420,
      grid: { left: 52, right: 18, top: 34, bottom: 52 },
      tooltip: {
        trigger: 'axis',
        valueFormatter: function (v) { return v == null ? '—' : Number(v).toFixed(3); }
      },
      legend: { top: 0, left: 2, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 10, color: '#5b6b82' } },
      xAxis: {
        type: 'category', data: cats, boundaryGap: false,
        axisLabel: AXIS_LABEL, axisTick: { show: false }, axisLine: { lineStyle: { color: '#dfe6ef' } }
      },
      yAxis: { type: 'value', scale: true, axisLabel: axisLabel(function (v) { return Number(v).toFixed(2); }), splitLine: SPLIT_LINE },
      dataZoom: zoomComponents(),
      series: series
    });
  }

  function drawCompare(r) {
    var names = ['组合'].concat(r.perAssetCurve.map(function (a) { return a.name; }));
    var vals = [r.metrics.cumReturn].concat(r.perAssetCurve.map(function (a) { return a.cumReturn; }));
    var cats = names.slice().reverse();
    var data = vals.slice().reverse().map(function (v, i) {
      var isPortfolio = i === vals.length - 1;
      return { value: v, itemStyle: { color: isPortfolio ? '#1268e8' : '#9dbbdf' } };
    });
    putChart('compare', '#pfChart2', {
      animationDuration: 420,
      grid: { left: 8, right: 58, top: 14, bottom: 24, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: function (v) { return fmtPct(v); } },
      xAxis: { type: 'value', axisLabel: axisLabel(function (v) { return Math.round(v * 100) + '%'; }), splitLine: SPLIT_LINE },
      yAxis: { type: 'category', data: cats, axisLabel: axisLabel(), axisTick: { show: false }, axisLine: { lineStyle: { color: '#dfe6ef' } } },
      series: [{
        type: 'bar', barWidth: 15, data: data,
        label: { show: true, position: 'right', fontSize: 9, color: '#5b6b82', formatter: function (p) { return fmtPct(p.value); } }
      }]
    });
  }

  function drawDrawdown(r) {
    var idx = sampleIdx(r.dates.length, 900);
    var cats = idx.map(function (i) { return window.POModel.serialToText(r.dates[i]); });
    var minIdx = 0;
    r.drawdown.forEach(function (v, i) { if (v < r.drawdown[minIdx]) minIdx = i; });
    var series = [{
      name: '回撤', type: 'line', showSymbol: false,
      lineStyle: { width: 1.6, color: '#2f9e6f' }, itemStyle: { color: '#2f9e6f' },
      areaStyle: { color: 'rgba(47,158,111,.13)' },
      data: idx.map(function (i) { return Math.round(r.drawdown[i] * 10000) / 10000; })
    }];
    if (r.drawdown[minIdx] != null) {
      series[0].markPoint = {
        symbolSize: 7,
        data: [{
          coord: [window.POModel.serialToText(r.dates[minIdx]), Math.round(r.drawdown[minIdx] * 10000) / 10000],
          value: fmtPct(r.drawdown[minIdx]),
          itemStyle: { color: '#2f9e6f' }
        }],
        label: { fontSize: 9, color: '#1a7f37' }
      };
    }
    putChart('dd', '#pfChart3', {
      animationDuration: 420,
      grid: { left: 52, right: 18, top: 24, bottom: 52 },
      tooltip: { trigger: 'axis', valueFormatter: function (v) { return fmtPct(v); } },
      xAxis: {
        type: 'category', data: cats, boundaryGap: false,
        axisLabel: AXIS_LABEL, axisTick: { show: false }, axisLine: { lineStyle: { color: '#dfe6ef' } }
      },
      yAxis: { type: 'value', max: 0, axisLabel: axisLabel(function (v) { return Math.round(v * 100) + '%'; }), splitLine: SPLIT_LINE },
      dataZoom: zoomComponents(),
      series: series
    });
  }

  function drawCorr(r) {
    var el = $('#pfChart4');
    if (!el) return;
    if (r.names.length < 2) {
      clearChart('corr');
      el.innerHTML = '<div class="dc-loading">至少需要 2 个标的才能计算相关性</div>';
      return;
    }
    if (el.querySelector('.dc-loading')) el.innerHTML = '';
    var data = [];
    for (var i = 0; i < r.names.length; i++) {
      for (var j = 0; j < r.names.length; j++) {
        data.push([j, i, Math.round(r.corr[i][j] * 1000) / 1000]);
      }
    }
    putChart('corr', '#pfChart4', {
      animationDuration: 380,
      grid: { left: 78, right: 18, top: 14, bottom: 52 },
      tooltip: {
        formatter: function (p) {
          return esc(r.names[p.value[1]]) + ' × ' + esc(r.names[p.value[0]]) + '：<b>' + Number(p.value[2]).toFixed(2) + '</b>';
        }
      },
      xAxis: { type: 'category', data: r.names, axisLabel: axisLabel(), axisTick: { show: false }, splitArea: { show: true } },
      yAxis: { type: 'category', data: r.names, axisLabel: axisLabel(), axisTick: { show: false }, splitArea: { show: true } },
      visualMap: {
        min: -1, max: 1, calculable: false, orient: 'horizontal', left: 'center', bottom: 0,
        itemWidth: 10, itemHeight: 70, textStyle: { fontSize: 9, color: '#8290a5' },
        inRange: { color: ['#2f9e6f', '#f2f6fb', '#d75555'] }
      },
      series: [{
        type: 'heatmap', data: data,
        label: { show: true, fontSize: 9, formatter: function (p) { return Number(p.value[2]).toFixed(2); } },
        itemStyle: { borderColor: '#fff', borderWidth: 2 }
      }]
    });
  }

  function drawScan(r, opt) {
    if (!opt || !opt.scan) return;
    var pts = opt.scan.points.map(function (p) {
      return { value: [p.vol, p.ann, p.cum, p.mdd], weights: p.weights };
    });
    var series = [{
      name: '权重扫描', type: 'scatter', symbolSize: 5,
      itemStyle: { color: 'rgba(18,104,232,.35)' }, data: pts
    }];
    function mark(name, weights, metrics, color, symbol, size) {
      series.push({
        name: name, type: 'scatter', symbol: symbol || 'circle', symbolSize: size || 9,
        itemStyle: { color: color },
        label: { show: true, position: 'right', fontSize: 9, color: color, formatter: name },
        data: [{ value: [metrics.vol, metrics.annualized, metrics.cumReturn, metrics.maxDrawdown], weights: weights }]
      });
    }
    mark('当前配比', r.weights, r.metrics, '#1268e8', 'diamond', 12);
    if (opt.minVol) mark('最小方差', opt.minVol.weights, opt.minVol.metrics, '#2f9e6f');
    if (opt.maxSharpe) mark('最大夏普', opt.maxSharpe.weights, opt.maxSharpe.metrics, '#d98a1e');
    if (opt.riskParity) mark('风险平价', opt.riskParity.weights, opt.riskParity.metrics, '#8e6bd6');

    putChart('scan', '#pfChart5', {
      animationDuration: 420,
      grid: { left: 56, right: 58, top: 22, bottom: 44 },
      tooltip: {
        formatter: function (p) {
          var w = p.data && p.data.weights;
          return '<b>' + esc(p.seriesName) + '</b>' + (w ? '<br>' + esc(weightText(w, r.names)) : '') +
            '<br>年化波动 ' + fmtPct(p.value[0]) + '<br>年化收益 ' + fmtPct(p.value[1]) +
            '<br>累计收益 ' + fmtPct(p.value[2]) + '<br>最大回撤 ' + fmtPct(p.value[3]);
        }
      },
      xAxis: {
        type: 'value', name: '年化波动', nameGap: 22, nameTextStyle: { fontSize: 9, color: '#8290a5' },
        axisLabel: axisLabel(function (v) { return Math.round(v * 100) + '%'; }), splitLine: SPLIT_LINE
      },
      yAxis: {
        type: 'value', name: '年化收益', nameGap: 16, nameTextStyle: { fontSize: 9, color: '#8290a5' },
        axisLabel: axisLabel(function (v) { return Math.round(v * 100) + '%'; }), splitLine: SPLIT_LINE
      },
      series: series
    });
  }

  function renderCharts(r) {
    if (!r) return;
    if (state.tab === 'overview') { drawNet(r); drawCompare(r); }
    else if (state.tab === 'risk') { drawDrawdown(r); drawCorr(r); drawRiskCompare(r); }
    else if (state.tab === 'optimize') { drawScan(r, state.opt); }
  }

  /* ---------------- 测算主流程 ---------------- */

  function run() {
    if (!window.POModel) { toast('组合计算引擎未加载，请刷新页面', 'error'); return; }
    if (!state.data || !state.data.dates || !state.data.dates.length) { renderNoData(); return; }
    var params = readParams();
    var res;
    try {
      res = window.POModel.compute(state.data, params);
    } catch (e) {
      toast('测算失败：' + e.message, 'error');
      return;
    }
    state.result = res;
    state.weights = res.weights.slice();
    var opt = null;
    try {
      opt = window.POModel.optimize(res.slice, { rf: params.rf, rebalance: params.rebalance });
    } catch (e2) {
      opt = null;
    }
    state.opt = opt;

    renderParamSummary(res);
    renderHero(res);
    renderYearTable(res);
    renderRiskPanel(res);
    renderRiskCompare(res);
    renderOptTable(res, opt);
    renderCharts(res);
  }

  /* ---------------- 数据源 ---------------- */

  function renderDataSource() {
    var st = state.status || {};
    var list = $('#pfHoldList');
    if (list) {
      var items = (st.instruments || []).map(function (it) {
        return '<div class="dc-snap-item is-active"><div class="dc-snap-main"><b>' + esc(it.name) + '</b>' +
          (it.code ? '<span class="dc-snap-code">' + esc(it.code) + '</span>' : '') + '</div>' +
          '<div class="dc-snap-meta">' + (it.first == null ? '—' : fmtNum(it.first, 2)) + ' → ' + (it.last == null ? '—' : fmtNum(it.last, 2)) +
          ' · 区间 <span class="' + tone(it.change) + '">' + signedPct(it.change) + '</span></div></div>';
      }).join('');
      list.innerHTML = items || '<div class="dc-snap-empty">还没有导入数据，上传一份包含「日期 + 各标的收盘价」的 Excel 即可开始测算。</div>';
    }

    var meta = $('#pfMeta');
    if (meta) {
      var dropped = st.dropped || {};
      var rows = [
        ['数据文件', st.fileName || '—'],
        ['工作表', st.sheet || '—'],
        ['导入时间', st.importedAt ? String(st.importedAt).replace('T', ' ').slice(0, 19) : '—'],
        ['交易日数', st.rows ? fmtInt(st.rows) : '—'],
        ['区间', st.firstDate && st.lastDate ? st.firstDate + ' → ' + st.lastDate : '—'],
        ['标的数量', st.instruments ? fmtInt(st.instruments.length) : '—'],
        ['剔除未来日期', fmtInt(dropped.future || 0) + ' 行'],
        ['剔除周末', fmtInt(dropped.weekend || 0) + ' 行'],
        ['剔除休市补齐', fmtInt(dropped.flat || 0) + ' 行']
      ];
      meta.innerHTML = rows.map(function (r) {
        return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
      }).join('');
    }

    var warnBox = $('#pfWarnBox');
    if (warnBox) {
      var warns = st.warnings || [];
      warnBox.innerHTML = warns.length
        ? '<b>导入提示</b><ul>' + warns.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>'
        : '<b>导入提示</b><p>本次导入没有需要提示的异常行。</p>';
    }

    setText('#pfImportTip', st.loaded
      ? '已载入 ' + fmtInt(st.rows) + ' 个交易日、' + fmtInt((st.instruments || []).length) + ' 个标的。重新上传会整体替换当前组合数据。'
      : '上传后会读取日期列与各标的收盘价列，自动剔除未来日期、周末与休市补齐行，数值原样保存。');

    if (st.loaded) {
      setText('#pfRailRows', fmtInt(st.rows));
      setText('#pfRailNames', (st.instruments || []).map(function (i) { return i.name; }).join(' · ') || '—');
      setText('#pfRailSpan', st.firstDate && st.lastDate ? st.firstDate + ' → ' + st.lastDate : '—');
      var dot = $('#pfRailDot');
      if (dot) dot.className = 'is-ok';
    }
  }

  function renderNoData() {
    var hero = $('#pfHeroMetrics');
    if (hero) hero.innerHTML = '<div class="dc-loading">还没有组合数据，请先到「数据源」上传 Excel</div>';
    ['#pfKpis', '#pfYearTable', '#pfContribTable', '#pfOptTable', '#pfRiskStats', '#pfVsTable'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.innerHTML = '';
    });
    var kpis = $('#pfKpis');
    if (kpis) kpis.innerHTML = '<div class="dc-loading">等待导入数据</div>';
    setText('#pfParamSummary', '等待数据');
    setText('#pfParamRange', '');
    setText('#pfTopTip', '');
  }

  function readBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '').replace(/^data:[^,]+,/, '')); };
      fr.onerror = function () { reject(new Error('读取文件失败')); };
      fr.readAsDataURL(file);
    });
  }

  async function importExcel() {
    if (state.importing) return;
    var input = $('#pfImportFile');
    var btn = $('#pfImportBtn');
    var file = input && input.files && input.files[0];
    if (!file) { toast('请先选择一个 .xlsx 文件', 'warn'); return; }
    if (!/\.xlsx$/i.test(file.name)) { toast('只支持 .xlsx 文件，请先另存为 xlsx 格式', 'error'); return; }
    if (file.size > 25 * 1024 * 1024) { toast('文件超过 25MB，请精简后再上传', 'error'); return; }
    state.importing = true;
    var oldText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '导入中…'; }
    try {
      var data = await readBase64(file);
      var res = await fetch('/api/portfolio/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, data: data })
      });
      var out = await res.json();
      if (!out || !out.ok) throw new Error((out && out.error) || '导入失败');
      var msg = '导入成功：' + out.instruments + ' 个标的、' + out.rows + ' 个交易日';
      if (out.warnings && out.warnings.length) msg += '（' + out.warnings.length + ' 条提示）';
      toast(msg, 'success');
      if (input) input.value = '';
      state.status = out.status || state.status;
      await reload();
    } catch (e) {
      toast('导入失败：' + e.message, 'error');
    } finally {
      state.importing = false;
      if (btn) { btn.disabled = false; btn.textContent = oldText || '导入并测算'; }
    }
  }

  /* ---------------- 加载 ---------------- */

  async function fetchData() {
    var res = await fetch('/api/portfolio/data', { cache: 'no-store' });
    var out = await res.json();
    if (!out || !out.ok) throw new Error((out && out.error) || '组合数据读取失败');
    return out;
  }

  async function reload() {
    state.data = null; state.result = null; state.opt = null; state.loaded = false;
    await load(true);
  }

  async function load(force) {
    if (state.loading) return;
    if (state.loaded && !force) return;
    if (!window.POModel) { toast('组合计算引擎未加载，请刷新页面', 'error'); return; }
    state.loading = true;
    var hero = $('#pfHeroMetrics');
    if (hero && !state.result) hero.innerHTML = '<div class="dc-loading">组合测算数据读取中…</div>';
    try {
      var out = await fetchData();
      state.status = out.status || {};
      state.data = out.data || null;
      bindEvents();
      state.loaded = true;
      renderDataSource();
      if (!state.data || !state.data.dates || !state.data.dates.length) {
        renderNoData();
        activateTab('datasrc');
        return;
      }
      currentRows = state.data.dates.length;
      syncDates();
      renderWeights(null);
      run();
      activateTab('overview');
    } catch (e) {
      toast('读取失败：' + e.message, 'error');
      renderNoData();
    } finally {
      state.loading = false;
    }
  }

  var currentRows = 0;

  /* ---------------- 标签切换 ---------------- */

  function activateTab(name) {
    if (TAB_KEYS.indexOf(name) < 0) name = 'overview';
    state.tab = name;
    $$('#pfTabs .pf-tab').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-pf-tab') === name);
    });
    $$('.pf-page[data-pf-page]').forEach(function (page) {
      var on = page.getAttribute('data-pf-page') === name;
      page.hidden = !on;
      page.classList.toggle('is-active', on);
    });
    if (state.result) {
      window.requestAnimationFrame(function () { renderCharts(state.result); resizeCharts(); });
    }
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindEvents() {
    if (state.bound) return;
    state.bound = true;

    $$('#pfTabs .pf-tab').forEach(function (btn) {
      btn.addEventListener('click', function () { activateTab(btn.getAttribute('data-pf-tab')); });
    });

    var toggle = $('#pfParamToggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var panel = $('#pfParams');
        if (!panel) return;
        var collapsed = panel.classList.toggle('is-collapsed');
        toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        setText('#pfParamToggleText', collapsed ? '展开' : '收起');
      });
    }

    var runBtn = $('#pfRun');
    if (runBtn) runBtn.addEventListener('click', run);
    var runTop = $('#pfRunTop');
    if (runTop) runTop.addEventListener('click', run);
    var reset = $('#pfReset');
    if (reset) reset.addEventListener('click', function () { resetForm(); run(); });

    var weightBox = $('#pfWeights');
    if (weightBox) weightBox.addEventListener('input', updateWeightTip);

    var presets = $('#pfWeightPresets');
    if (presets) {
      presets.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-pf-preset]') : null;
        if (!btn) return;
        var n = state.data ? state.data.series.length : 0;
        renderWeights(n ? new Array(n).fill(1 / n) : []);
        run();
        toast('已切换为等权配比', 'success');
      });
    }

    root.addEventListener('click', function (e) {
      var goto = e.target.closest ? e.target.closest('[data-pf-goto]') : null;
      if (goto) { activateTab(goto.getAttribute('data-pf-goto')); return; }
      var dl = e.target.closest ? e.target.closest('[data-pf-export]') : null;
      if (dl) { downloadPfChart(dl.getAttribute('data-pf-export')); return; }
      var apply = e.target.closest ? e.target.closest('[data-pf-apply]') : null;
      if (apply) {
        var key = apply.getAttribute('data-pf-apply');
        if (key === 'current' || !state.opt || !state.opt[key]) return;
        var w = state.opt[key].weights;
        var inputs = $$('#pfWeights input[data-pf-weight]');
        inputs.forEach(function (el, i) {
          el.value = Math.round((w[i] || 0) * 100);
        });
        updateWeightTip();
        run();
        activateTab('overview');
        toast('已应用「' + state.opt[key].name + '」权重', 'success');
      }
    });

    var sizeTimer = null;
    function sizeKeyOf(el) {
      if (!el || !el.getAttribute) return '';
      return el.getAttribute('data-pf-size-w') || el.getAttribute('data-pf-size-h') || '';
    }
    root.addEventListener('input', function (e) {
      var key = sizeKeyOf(e.target);
      if (!key) return;
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(function () { previewPfSize(key); }, 380);
    });
    root.addEventListener('change', function (e) {
      var key = sizeKeyOf(e.target);
      if (!key) return;
      clearTimeout(sizeTimer);
      commitPfSize(key);
    });
    root.addEventListener('keydown', function (e) {
      var key = sizeKeyOf(e.target);
      if (!key || e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(sizeTimer);
      commitPfSize(key, true);
    });
    root.addEventListener('focusin', function (e) {
      if (!sizeKeyOf(e.target)) return;
      try { e.target.select(); } catch (err) { }
    });

    var file = $('#pfImportFile');
    if (file) {
      file.addEventListener('change', function () {
        var pick = file.closest('.dc-import-pick');
        if (pick) pick.classList.toggle('has-file', !!(file.files && file.files.length));
        var span = pick ? pick.querySelector('span') : null;
        if (span && file.files && file.files[0]) span.textContent = file.files[0].name;
      });
    }
    var importBtn = $('#pfImportBtn');
    if (importBtn) importBtn.addEventListener('click', importExcel);

    window.addEventListener('resize', function () { resizeCharts(); });
  }

  /* ---------------- 模块切换 ---------------- */

  function setModule(name) {
    var stip = $('#dcModuleStip');
    var pf = $('#dcModulePortfolio');
    var rb = $('#dcModuleRebound');
    if (!stip || !pf) return;
    var isPf = name === 'portfolio';
    var isRb = name === 'rebound';
    stip.hidden = isPf || isRb;
    pf.hidden = !isPf;
    if (rb) rb.hidden = !isRb;
    $$('#dcModuleSwitch [data-dc-module]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-dc-module') === name);
    });
    if (isPf) {
      load();
      window.requestAnimationFrame(function () {
        renderCharts(state.result);
        resizeCharts();
      });
    } else if (isRb) {
      if (window.RB && typeof window.RB.activate === 'function') window.RB.activate();
    } else {
      window.requestAnimationFrame(function () {
        window.dispatchEvent(new Event('resize'));
      });
    }
  }

  function bindModuleSwitch() {
    var bar = $('#dcModuleSwitch');
    if (!bar) return;
    bar.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-dc-module]') : null;
      if (!btn) return;
      setModule(btn.getAttribute('data-dc-module'));
    });
  }

  bindModuleSwitch();

  window.PF = {
    load: function () { return load(); },
    reload: function () { return reload(); },
    get loaded() { return state.loaded; }
  };
})();
