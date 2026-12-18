(function () {
  'use strict';

  var root = document.getElementById('view-datacenter');
  if (!root) return;
  var $ = function (sel) { return root.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); };

  var SPLIT_LINE = { lineStyle: { color: '#eef2f6' } };
  var TAB_KEYS = ['overview', 'charts', 'detail', 'datasrc'];

  var RB_C = {
    ink: '#0f2438', muted: '#8a9aae', grid: '#eef2f6',
    lose: '#2f9e6f', gain: '#c94a4a', fix: '#1c5f80', accent: '#d9932b'
  };
  var RB_SERIES_COLORS = ['#0f2438', '#1c5f80', '#2f8f97', '#7a8fa6'];
  var RB_TEXT = { fontFamily: "'Alibaba PuHuiTi', 'PingFang SC', 'Microsoft YaHei', 'Hiragino Sans GB', sans-serif" };
  var RB_STAGE_TONES = ['#a9bccb', '#7e9cb4', '#417f9b', '#1c5f80'];
  var RB_LINE = '#2f7fd0';

  var RB_CHART_SEL = { main: '#rbChart1', depth: '#rbChart2', ladder: '#rbChart3', dumbbell: '#rbChart4' };
  var RB_CHART_TITLE = {
    main: '收盘价与回撤周期',
    depth: '深潜深度·历次回撤下探幅度',
    ladder: '修复路径·收复失地进度',
    dumbbell: '回撤与反弹·失地与收复'
  };
  var RB_SIZE_KEY = 'dc.rb.chart.px.v3';
  var RB_MIN_PX = 240;
  var RB_MAX_PX = 4000;

  var state = {
    loaded: false, loading: false, bound: false, importing: false,
    data: null, status: null, result: null, index: 0, tab: 'overview',
    charts: {}, chartOptions: {}, chartSize: {}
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
    var o = { fontSize: 11, color: RB_C.muted, fontFamily: RB_TEXT.fontFamily };
    if (formatter) o.formatter = formatter;
    return o;
  }
  function dateText(s) {
    return window.RBModel ? window.RBModel.serialToText(s) : '';
  }
  function stageTip(p) {
    var i = p.data && p.data.info;
    if (!i) return '';
    return '<b>' + esc(i.seg) + '</b><br>' + esc(i.stage) + '：' + esc(i.date) +
      '<br>距底部 ' + fmtInt(i.days) + ' 个交易日';
  }
  function activeSeries() {
    if (!state.data || !state.data.series || !state.data.series.length) return null;
    return state.data.series[state.index] || state.data.series[0];
  }
  function lastDate() {
    var dates = state.data && state.data.dates;
    return dates && dates.length ? dates[dates.length - 1] : null;
  }

  /* ---------------- 图表尺寸（自由输入 + 持久化） ---------------- */

  function readRbSizes() {
    try {
      var raw = window.localStorage.getItem(RB_SIZE_KEY);
      var o = raw ? JSON.parse(raw) : null;
      if (o && typeof o === 'object') return o;
    } catch (e) { }
    return {};
  }

  var rbSizes = readRbSizes();

  function saveRbSizes() {
    try { window.localStorage.setItem(RB_SIZE_KEY, JSON.stringify(rbSizes)); } catch (e) { }
  }

  function clampRbPx(v, fallback) {
    var n = Math.round(Number(v) || 0);
    if (!n) return fallback || 0;
    return Math.min(RB_MAX_PX, Math.max(RB_MIN_PX, n));
  }

  function applyRbSize(key, el) {
    el = el || $(RB_CHART_SEL[key]);
    if (!el) return;
    var s = rbSizes[key];
    if (s && s.w && s.h) {
      el.style.width = s.w + 'px';
      el.style.height = s.h + 'px';
    } else {
      el.style.width = '';
      el.style.height = '';
    }
  }

  function syncRbSizeInput(key) {
    var wEl = $('[data-rb-size-w="' + key + '"]');
    var hEl = $('[data-rb-size-h="' + key + '"]');
    var s = rbSizes[key] || state.chartSize[key] || {};
    if (wEl && document.activeElement !== wEl) wEl.value = s.w || '';
    if (hEl && document.activeElement !== hEl) hEl.value = s.h || '';
  }

  function setRbSize(key, w, h) {
    rbSizes[key] = { w: w, h: h };
    saveRbSizes();
    var el = $(RB_CHART_SEL[key]);
    if (!el) return;
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    var chart = state.charts[key];
    if (chart && !chart.isDisposed()) chart.resize();
    state.chartSize[key] = { w: el.clientWidth || w, h: el.clientHeight || h };
  }

  function clearRbSize(key) {
    delete rbSizes[key];
    saveRbSizes();
    var el = $(RB_CHART_SEL[key]);
    if (el) { el.style.width = ''; el.style.height = ''; }
    var chart = state.charts[key];
    if (chart && !chart.isDisposed()) {
      chart.resize();
      var dom = chart.getDom();
      if (dom) state.chartSize[key] = { w: dom.clientWidth || 0, h: dom.clientHeight || 0 };
    }
    syncRbSizeInput(key);
  }

  function rbInputs(key) {
    return {
      w: $('[data-rb-size-w="' + key + '"]'),
      h: $('[data-rb-size-h="' + key + '"]')
    };
  }

  function rbNum(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(s)) return 0;
    var n = parseInt(s, 10);
    if (!n || n < RB_MIN_PX || n > RB_MAX_PX) return 0;
    return n;
  }

  function previewRbSize(key) {
    var els = rbInputs(key);
    var rawW = String((els.w && els.w.value) || '').trim();
    var rawH = String((els.h && els.h.value) || '').trim();
    if ((rawW && !rbNum(rawW)) || (rawH && !rbNum(rawH))) return;
    if (!rawW && !rawH) return;
    var prev = rbSizes[key] || {};
    var base = state.chartSize[key] || {};
    var w = rbNum(rawW) || prev.w || base.w;
    var h = rbNum(rawH) || prev.h || base.h;
    if (!w || !h) return;
    setRbSize(key, w, h);
  }

  function commitRbSize(key, force) {
    var els = rbInputs(key);
    var wEl = els.w, hEl = els.h;
    if (wEl && hEl && !String(wEl.value).trim() && !String(hEl.value).trim()) {
      clearRbSize(key);
      return;
    }
    var prev = rbSizes[key] || {};
    var base = state.chartSize[key] || {};
    var w = clampRbPx(wEl && wEl.value, prev.w || base.w);
    var h = clampRbPx(hEl && hEl.value, prev.h || base.h);
    if (!w || !h) return;
    setRbSize(key, w, h);
    if (wEl && (force || document.activeElement !== wEl)) wEl.value = w;
    if (hEl && (force || document.activeElement !== hEl)) hEl.value = h;
  }

  function downloadRbChart(key) {
    var opt = state.chartOptions[key];
    var s = rbSizes[key] || state.chartSize[key];
    if (!opt || !s || !s.w || !s.h) { toast('图表尚未渲染，请先完成测算', 'warn'); return; }
    if (typeof window.DCChartExport !== 'function') { toast('导出组件未就绪，请刷新页面', 'error'); return; }
    var w = Math.round(s.w), h = Math.round(s.h);
    window.DCChartExport(opt, w, h, w, h, false, RB_CHART_TITLE[key]);
  }

  function putChart(key, sel, option) {
    if (!window.echarts) return;
    var el = $(sel);
    if (el) applyRbSize(key, el);
    if (!el || !el.clientWidth) return;
    var chart = state.charts[key];
    if (chart && chart.getDom() !== el) { chart.dispose(); chart = null; }
    if (!chart || chart.isDisposed()) chart = window.echarts.init(el);
    chart.setOption(option, true);
    chart.resize();
    state.charts[key] = chart;
    state.chartOptions[key] = option;
    state.chartSize[key] = { w: el.clientWidth || 0, h: el.clientHeight || 0 };
    syncRbSizeInput(key);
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
        if (!rbSizes[k]) syncRbSizeInput(k);
      }
    });
  }

  function zoomComponents() {
    return [
      { type: 'inside', throttle: 60 },
      {
        type: 'slider', height: 15, bottom: 8, borderColor: 'transparent',
        backgroundColor: '#f5f8fb', fillerColor: 'rgba(28,95,128,.10)',
        handleStyle: { color: '#1c5f80' }, textStyle: { fontSize: 9, color: '#8a9aae' }
      }
    ];
  }

  /* ---------------- 参数 ---------------- */

  function readParams() {
    var modeEl = $('#rbThresholdMode');
    var thEl = $('#rbThreshold');
    var winEl = $('#rbWindow');
    var mode = modeEl && modeEl.value === 'manual' ? 'manual' : 'auto';
    var th = Number(thEl && thEl.value);
    var win = parseInt(winEl && winEl.value, 10);
    if (!(win >= 5 && win <= 250)) win = 60;
    return {
      mode: mode,
      threshold: mode === 'manual' && isFinite(th) && th > 0 ? Math.min(0.9, Math.max(0.001, th / 100)) : null,
      window: win
    };
  }

  function applyModeUi() {
    var modeEl = $('#rbThresholdMode');
    var thEl = $('#rbThreshold');
    if (!modeEl || !thEl) return;
    var manual = modeEl.value === 'manual';
    thEl.disabled = !manual;
    if (!manual && state.result && state.result.thresholdAuto) {
      thEl.value = (state.result.threshold * 100).toFixed(2);
    }
  }

  function resetForm() {
    var modeEl = $('#rbThresholdMode');
    var thEl = $('#rbThreshold');
    var winEl = $('#rbWindow');
    if (modeEl) modeEl.value = 'auto';
    if (thEl) thEl.value = '10';
    if (winEl) winEl.value = '60';
    applyModeUi();
  }

  function renderParamSummary(r) {
    var thText = r.thresholdAuto ? fmtPct(r.threshold, 2) + '（自适应）' : fmtPct(r.threshold, 2) + '（手动）';
    setText('#rbParamSummary', '回撤阈值 ' + thText + ' · 反弹窗口 ' + r.reboundWindow + ' 个交易日 · ' + fmtInt(state.data.dates.length) + ' 个交易日');
    var first = dateText(state.data.dates[0]);
    var last = dateText(lastDate());
    setText('#rbParamRange', '数据区间 ' + first + ' → ' + last + ' · 共 ' + fmtInt(state.data.dates.length) + ' 个交易日');
    setText('#rbTopTip', '· ' + fmtInt(state.data.dates.length) + ' 个交易日');
  }

  /* ---------------- 渲染：概览 ---------------- */

  function renderHero(r) {
    var sm = r.summary;
    var heroes = [
      {
        label: '识别到的回撤次数',
        value: fmtInt(sm.count) + ' 次',
        sub: '阈值 ' + fmtPct(r.threshold, 2) + (r.thresholdAuto ? ' · 自适应' : ' · 手动'),
        cls: ''
      },
      {
        label: '平均修复用时',
        value: sm.avgFixDays == null ? '—' : fmtNum(sm.avgFixDays, 0) + ' 日',
        sub: sm.maxFixDays == null ? '尚未出现完成修复的回撤' : '最长 ' + fmtInt(sm.maxFixDays) + ' 日 / 最短 ' + fmtInt(sm.minFixDays) + ' 日',
        cls: ''
      },
      {
        label: '最大单次反弹',
        value: fmtPct(sm.maxRebound),
        sub: '自底部起 ' + r.reboundWindow + ' 个交易日内',
        cls: 'dc-pos'
      }
    ];
    var box = $('#rbHeroMetrics');
    if (box) {
      box.innerHTML = heroes.map(function (h) {
        return '<div class="dc-hero-metric"><span>' + esc(h.label) + '</span><strong class="' + h.cls + '">' + h.value + '</strong><small>' + esc(h.sub) + '</small></div>';
      }).join('');
    }

    var stats = [
      ['平均最大回撤', fmtPct(sm.avgMaxDD), '按识别到的 ' + fmtInt(sm.count) + ' 次回撤平均'],
      ['最深回撤', fmtPct(sm.maxDD), '区间内单次最大跌幅'],
      ['已修复回撤', fmtInt(sm.finished) + ' 次', '共识别 ' + fmtInt(sm.count) + ' 次'],
      ['未修复回撤', fmtInt(sm.unfinished) + ' 次', '尚未回到前高'],
      ['平均反弹幅度', fmtPct(sm.avgRebound), '底部后 ' + r.reboundWindow + ' 个交易日'],
      ['分析区间', fmtInt(state.data.dates.length) + ' 日', dateText(state.data.dates[0]) + ' → ' + dateText(lastDate())]
    ];
    var kpis = $('#rbKpis');
    if (kpis) {
      kpis.innerHTML = stats.map(function (s, i) {
        var cls = (i === 1) ? ' dc-neg' : '';
        return '<div class="dc-metric"><span>' + esc(s[0]) + '</span><b class="' + cls + '">' + s[1] + '</b><small>' + esc(s[2]) + '</small></div>';
      }).join('');
    }

    var concl = $('#rbConclusion');
    if (concl) {
      var last = r.segments.length ? r.segments[r.segments.length - 1] : null;
      if (!last) {
        concl.innerHTML = '<span class="dc-result-note-label">REBOUND CONCLUSION</span>' +
          '<b>当前阈值下未识别到显著回撤</b>' +
          '<p>可以展开「测算参数」把阈值改为手动并调低，再看更小的回撤事件；波动较小的产品适合 3%–8% 的阈值，波动较大的指数可放到 10%–20%。</p>';
      } else {
        var fixedText = last.fixIdx >= 0
          ? '并在 ' + last.fixDate + ' 回到前高，用时 <strong>' + fmtInt(last.fixDays) + ' 个交易日</strong>'
          : '目前仍未回到前高，已下跌 ' + fmtInt(last.drawdownDays) + ' 个交易日';
        concl.innerHTML = '<span class="dc-result-note-label">REBOUND CONCLUSION</span>' +
          '<b class="' + (last.fixIdx >= 0 ? '' : 'dc-neg') + '">最近一次：' + esc(last.label) + (last.fixIdx >= 0 ? '已修复' : '仍在回撤中') + '</b>' +
          '<p>自 ' + esc(last.peakDate) + ' 高点 ' + fmtNum(last.peakValue, 2) + ' 回撤 <strong class="dc-neg">' + fmtPct(last.maxDD) + '</strong>，' +
          '底部出现在 ' + esc(last.troughDate) + '（' + fmtNum(last.troughValue, 2) + '），' + fixedText + '；' +
          '底部后 ' + r.reboundWindow + ' 个交易日内最高反弹 <strong class="dc-pos">' + fmtPct(last.reboundPct) + '</strong>' +
          (last.reboundDays != null ? '（用时 ' + fmtInt(last.reboundDays) + ' 日）' : '') +
          (last.reboundComplete ? '。' : '，观测窗口尚不足 ' + r.reboundWindow + ' 日。') + '</p>' +
          stageStripHtml(last, sm.stageAvgDays) +
          '<button class="dc-text-btn" type="button" data-rb-goto="charts">查看回撤与反弹图表 →</button>';
      }
    }
  }

  function stageDaysText(s) {
    if (!s.stages || !s.stages.length) return '—';
    return s.stages.map(function (st) {
      return st.reached ? esc(st.label) + ' ' + fmtInt(st.days) + ' 日' : esc(st.label) + ' 未达';
    }).join(' · ');
  }

  function stageDatesText(s) {
    if (!s.stages || !s.stages.length) return '—';
    return s.stages.map(function (st) {
      return st.reached ? esc(st.label) + ' ' + esc(st.date) : esc(st.label) + ' —';
    }).join(' · ');
  }

  function stagePaceTag(s) {
    return s.stagePace
      ? '<span class="dc-table-badge">' + esc(s.stagePace) + '</span>'
      : '—';
  }

  function stageStripHtml(s, avgDays) {
    if (!s.stages || !s.stages.length) return '';
    var items = s.stages.map(function (st, i) {
      var avg = avgDays && avgDays[i] != null
        ? '历次均值 ' + fmtNum(avgDays[i], 0) + ' 日'
        : '尚无历次均值';
      var sub = st.reached
        ? esc(st.date) + ' · ' + esc(avg)
        : '该档未达 · ' + esc(avg);
      return '<div class="rb-stage-item' + (st.reached ? ' is-done' : ' is-miss') + '">' +
        '<span>' + esc(st.label) + '</span>' +
        '<b>' + (st.reached ? fmtInt(st.days) + ' 日' : '未达') + '</b>' +
        '<small>' + sub + '</small>' +
        '</div>';
    }).join('');
    var progress = s.fixIdx >= 0
      ? '已回到前高 <strong>100%</strong>'
      : '已收复失地 <strong>' + fmtPct(s.recoverProgress) + '</strong>';
    return '<div class="rb-stage-strip">' + items +
      '<div class="rb-stage-progress">' + progress + '</div>' +
      '</div>';
  }

  function statusTag(s) {
    return s.fixIdx >= 0
      ? '<span class="dc-tag win">已修复</span>'
      : '<span class="dc-tag lose">未修复</span>';
  }

  function windowTag(s, win) {
    if (s.reboundPct == null) return '<span class="dc-tag flat">—</span>';
    return s.reboundComplete
      ? '<span class="dc-tag win">完整</span>'
      : '<span class="dc-tag flat">' + fmtInt(s.reboundObservedDays) + '/' + win + '</span>';
  }

  function renderSegmentTable(r) {
    var el = $('#rbSegmentTable');
    if (!el) return;
    if (!r.segments.length) {
      el.innerHTML = '<div class="dc-loading">当前阈值下没有识别到回撤事件</div>';
      return;
    }
    var rows = r.segments.map(function (s) {
      return '<tr>' +
        '<td>' + esc(s.label) + '</td>' +
        '<td>' + esc(s.peakDate) + '</td>' +
        '<td>' + esc(s.troughDate) + '</td>' +
        '<td class="dc-neg">' + fmtPct(s.maxDD) + '</td>' +
        '<td>' + (s.fixIdx >= 0 ? fmtInt(s.fixDays) + ' 日' : '—') + '</td>' +
        '<td class="dc-stage-cell">' + stageDaysText(s) + '</td>' +
        '<td>' + stagePaceTag(s) + '</td>' +
        '<td class="' + (s.reboundPct == null ? '' : 'dc-pos') + '">' + fmtPct(s.reboundPct) + '</td>' +
        '<td>' + (s.reboundDays == null ? '—' : fmtInt(s.reboundDays) + ' 日') + '</td>' +
        '<td>' + statusTag(s) + '</td>' +
        '</tr>';
    }).join('');
    el.innerHTML = '<table class="dc-table"><thead><tr>' +
      '<th>次序</th><th>高点</th><th>底部</th><th>最大回撤</th><th>修复用时</th>' +
      '<th>阶段修复用时</th><th>修复节奏</th>' +
      '<th>底部后最高反弹</th><th>反弹用时</th><th>状态</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
  }

  /* ---------------- 渲染：明细 ---------------- */

  function renderDetailTable(r) {
    var el = $('#rbDetailTable');
    if (!el) return;
    if (!r.segments.length) {
      el.innerHTML = '<div class="dc-loading">当前阈值下没有识别到回撤事件</div>';
      return;
    }
    var rows = r.segments.map(function (s) {
      return '<tr>' +
        '<td>' + esc(s.label) + '</td>' +
        '<td>' + esc(s.peakDate) + '</td>' +
        '<td>' + fmtNum(s.peakValue, 2) + '</td>' +
        '<td>' + esc(s.troughDate) + '</td>' +
        '<td>' + fmtNum(s.troughValue, 2) + '</td>' +
        '<td class="dc-neg">' + fmtPct(s.maxDD) + '</td>' +
        '<td>' + fmtInt(s.drawdownDays) + ' 日</td>' +
        '<td>' + (s.fixIdx >= 0 ? esc(s.fixDate) : '—') + '</td>' +
        '<td>' + (s.fixIdx >= 0 ? fmtInt(s.fixDays) + ' 日' : '—') + '</td>' +
        '<td>' + (s.totalFixDays == null ? '—' : fmtInt(s.totalFixDays) + ' 日') + '</td>' +
        '<td class="dc-stage-cell">' + stageDatesText(s) + '</td>' +
        '<td class="dc-stage-cell">' + stageDaysText(s) + '</td>' +
        '<td>' + stagePaceTag(s) + '</td>' +
        '<td>' + (s.reboundDate ? esc(s.reboundDate) : '—') + '</td>' +
        '<td class="' + (s.reboundPct == null ? '' : 'dc-pos') + '">' + fmtPct(s.reboundPct) + '</td>' +
        '<td>' + (s.reboundDays == null ? '—' : fmtInt(s.reboundDays) + ' 日') + '</td>' +
        '<td>' + windowTag(s, r.reboundWindow) + '</td>' +
        '<td>' + statusTag(s) + '</td>' +
        '</tr>';
    }).join('');
    el.innerHTML = '<table class="dc-table dc-detail-table"><thead><tr>' +
      '<th>次序</th><th>高点日期</th><th>高点点位</th><th>底部日期</th><th>底部点位</th><th>最大回撤</th>' +
      '<th>下跌用时</th><th>修复日期</th><th>修复用时</th><th>自高点总用时</th>' +
      '<th>阶段到达日</th><th>阶段用时</th><th>修复节奏</th>' +
      '<th>反弹高点</th><th>最高反弹</th><th>反弹用时</th><th>反弹窗口</th><th>修复状态</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
    setText('#rbDetailSub', '共 ' + fmtInt(r.segments.length) + ' 次回撤 · 阈值 ' + fmtPct(r.threshold, 2) + ' · 反弹窗口 ' + r.reboundWindow + ' 个交易日');
  }

  /* ---------------- 图表 ---------------- */

  function drawMain(r) {
    var cats = r.dates.map(dateText);
    var lastIdx = r.values.length - 1;
    var endDate = cats[lastIdx];
    var vMax = -Infinity;
    var vMin = Infinity;
    r.values.forEach(function (v) {
      if (v > vMax) vMax = v;
      if (v < vMin) vMin = v;
    });
    var vSpan = (vMax - vMin) || 1;

    var areaData = r.segments.map(function (s) {
      var done = s.fixIdx >= 0;
      return [
        {
          name: s.label,
          xAxis: s.peakDate,
          itemStyle: {
            color: {
              type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
              colorStops: done
                ? [{ offset: 0, color: 'rgba(250,205,158,.22)' }, { offset: 1, color: 'rgba(250,205,158,.015)' }]
                : [{ offset: 0, color: 'rgba(246,178,152,.20)' }, { offset: 1, color: 'rgba(246,178,152,.015)' }]
            },
            borderColor: done ? 'rgba(236,180,128,.26)' : 'rgba(230,165,145,.24)',
            borderWidth: 1
          }
        },
        { xAxis: done ? s.fixDate : endDate }
      ];
    });
    var troughPoints = r.segments.map(function (s) {
      return {
        name: s.label,
        coord: [s.troughDate, s.troughValue],
        itemStyle: { color: '#eb9673', borderColor: '#fff', borderWidth: 1.8 },
        label: {
          show: true, position: 'bottom', distance: 7,
          fontSize: 10.5, color: '#cd7a5d', fontWeight: 'bold',
          formatter: fmtPct(s.maxDD)
        }
      };
    });
    var fixPoints = [];
    r.segments.forEach(function (s) {
      if (s.fixIdx < 0) return;
      fixPoints.push({
        name: s.label,
        value: [s.fixDate, r.values[s.fixIdx]],
        symbolSize: 9,
        itemStyle: { color: '#f7c184', borderColor: '#fff', borderWidth: 2 },
        info: { seg: s.label, stage: '收复区间起点', days: s.fixDays, date: s.fixDate }
      });
    });
    var pointSeries = [{
      name: '修复点',
      type: 'scatter',
      z: 6,
      data: fixPoints,
      tooltip: { trigger: 'item', formatter: stageTip }
    }];
    putChart('main', RB_CHART_SEL.main, {
      animationDuration: 420,
      textStyle: RB_TEXT,
      grid: { left: 58, right: 24, top: 24, bottom: 48 },
      tooltip: {
        trigger: 'axis',
        valueFormatter: function (v) { return v == null ? '—' : Number(v).toFixed(2); }
      },
      xAxis: {
        type: 'category', data: cats, boundaryGap: false,
        axisLabel: axisLabel(), axisTick: { show: false },
        axisLine: { lineStyle: { color: '#e6e1d9' } }
      },
      yAxis: {
        type: 'value',
        min: vMin - vSpan * 0.10,
        max: vMax + vSpan * 0.12,
        splitLine: { lineStyle: { color: '#f2f4f6' } },
        axisLabel: axisLabel('{value}')
      },
      dataZoom: zoomComponents(),
      series: [{
        name: r.name || '收盘价',
        type: 'line', showSymbol: false, sampling: 'lttb', z: 3,
        lineStyle: { width: 1.9, color: RB_LINE },
        itemStyle: { color: RB_LINE },
        data: r.values,
        markArea: { silent: true, data: areaData },
        markPoint: { symbolSize: 7.5, data: troughPoints }
      }].concat(pointSeries)
    });
  }

  function drawDepth(r) {
    if (!r.segments.length) { clearChart('depth'); return; }
    var segs = r.segments;
    var deepest = 0;
    var avgMag = 0;
    segs.forEach(function (s, i) {
      if (s.maxDD < segs[deepest].maxDD) deepest = i;
      avgMag += Math.abs(s.maxDD);
    });
    avgMag = Math.round(avgMag / segs.length * 10000) / 100;
    var thMag = Math.round(r.threshold * 10000) / 100;
    var cats = segs.map(function (s) { return s.label; });
    var data = segs.map(function (s, i) {
      var mag = Math.round(Math.abs(s.maxDD) * 10000) / 100;
      var done = s.fixIdx >= 0;
      var alpha = 0.34 + 0.62 * (mag / Math.max(avgMag, 0.01));
      return {
        value: mag,
        itemStyle: {
          color: done
            ? 'rgba(47,158,111,' + Math.min(1, alpha).toFixed(2) + ')'
            : 'rgba(217,147,43,.55)',
          borderRadius: [0, 3, 3, 0]
        },
        label: {
          show: true, position: 'right', fontSize: 10,
          fontWeight: i === deepest ? 'bold' : 'normal',
          color: i === deepest ? '#1a7f5d' : RB_C.muted,
          formatter: mag.toFixed(2) + '%'
        }
      };
    });
    putChart('depth', RB_CHART_SEL.depth, {
      animationDuration: 380,
      textStyle: RB_TEXT,
      grid: { left: 56, right: 74, top: 16, bottom: 30 },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: function (ps) {
          var p = ps && ps[0];
          if (!p) return '';
          var s = segs[p.dataIndex];
          return '<b>' + esc(s.label) + '</b><br>高点 ' + esc(s.peakDate) + ' ' + fmtNum(s.peakValue) +
            '<br>底部 ' + esc(s.troughDate) + ' ' + fmtNum(s.troughValue) +
            '<br>最大回撤 ' + fmtPct(s.maxDD) +
            '<br>' + (s.fixIdx >= 0 ? '已修复，用时 ' + fmtInt(s.fixDays) + ' 日' : '尚未修复，已收复 ' + fmtPct(s.recoverProgress, 1));
        }
      },
      xAxis: {
        type: 'value', splitLine: SPLIT_LINE,
        axisLabel: axisLabel('{value}%')
      },
      yAxis: {
        type: 'category', data: cats, inverse: true,
        axisLabel: axisLabel(), axisTick: { show: false },
        axisLine: { lineStyle: { color: '#dfe6ef' } }
      },
      series: [{
        type: 'bar', barWidth: 12, data: data,
        markLine: {
          silent: true, symbol: 'none',
          data: [
            {
              xAxis: thMag,
              lineStyle: { color: 'rgba(217,147,43,.8)', type: 'dotted', width: 1 },
              label: {
                fontSize: 10.5, color: '#a06a12', position: 'end',
                formatter: '阈值 ' + fmtPct(r.threshold, 2)
              }
            },
            {
              xAxis: avgMag,
              lineStyle: { color: '#c3cdd8', type: 'dashed', width: 1 },
              label: { fontSize: 10.5, color: RB_C.muted, position: 'insideEndTop', formatter: '均值 ' + avgMag.toFixed(2) + '%' }
            }
          ]
        }
      }]
    });
  }

  function drawLadder(r) {
    if (!r.segments.length) { clearChart('ladder'); return; }
    var levels = (window.RBModel && window.RBModel.STAGE_LEVELS) || [1 / 3, 1 / 2, 2 / 3, 1];
    var levelLabels = (window.RBModel && window.RBModel.STAGE_LABELS) || ['1/3', '1/2', '2/3', '前高'];
    var lastIdx = r.values.length - 1;
    var guides = levels.map(function (lv, li) {
      return {
        yAxis: Math.round(lv * 1000) / 10,
        lineStyle: {
          color: li === 3 ? 'rgba(28,95,128,.30)' : 'rgba(28,95,128,.14)',
          type: li === 3 ? 'solid' : 'dashed',
          width: 1
        },
        label: {
          fontSize: 9, color: RB_C.muted, position: 'insideEndTop',
          formatter: levelLabels[li]
        }
      };
    });
    var series = r.segments.map(function (s, i) {
      var unfinished = s.fixIdx < 0;
      var color = unfinished ? RB_C.accent : RB_SERIES_COLORS[i % RB_SERIES_COLORS.length];
      var pts = [{ value: [0, 0] }];
      s.stages.forEach(function (st, si) {
        if (!st.reached) return;
        pts.push({
          value: [st.days, Math.round(st.level * 1000) / 10],
          itemStyle: { color: unfinished ? color : RB_STAGE_TONES[si] }
        });
      });
      if (unfinished) {
        pts.push({
          value: [lastIdx - s.troughIdx, Math.round(s.recoverProgress * 1000) / 10],
          symbol: 'diamond',
          symbolSize: 10,
          itemStyle: { color: RB_C.accent, borderColor: '#fff', borderWidth: 1.5 },
          label: {
            show: true, position: 'right', fontSize: 10, color: '#a06a12',
            formatter: '未收复 ' + fmtPct(s.recoverProgress, 1)
          }
        });
      } else if (pts.length > 1) {
        var last = pts[pts.length - 1];
        last.symbolSize = 9;
        last.itemStyle = { color: color, borderColor: '#fff', borderWidth: 1.5 };
        last.label = {
          show: true, position: 'right', fontSize: 11, color: color,
          formatter: fmtInt(s.fixDays) + ' 日'
        };
      }
      return {
        name: s.label,
        type: 'line',
        step: 'end',
        showSymbol: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: {
          width: unfinished ? 1.6 : 2,
          color: color,
          type: unfinished ? 'dashed' : 'solid'
        },
        itemStyle: { color: color },
        label: { show: false },
        data: pts,
        z: unfinished ? 5 : 3
      };
    });
    if (series[0]) series[0].markLine = { silent: true, symbol: 'none', data: guides };
    putChart('ladder', RB_CHART_SEL.ladder, {
      animationDuration: 420,
      textStyle: RB_TEXT,
      grid: { left: 46, right: 96, top: 34, bottom: 44 },
      legend: {
        top: 0, right: 0, itemWidth: 14, itemHeight: 3, itemGap: 12,
        textStyle: { fontSize: 10, color: RB_C.muted, fontFamily: RB_TEXT.fontFamily }
      },
      tooltip: {
        trigger: 'item',
        formatter: function (p) {
          var s = r.segments[p.seriesIndex];
          if (!s) return '';
          var lines = ['<b>' + esc(s.label) + '</b>', '底部 ' + esc(s.troughDate) + '（' + fmtPct(s.maxDD) + '）'];
          s.stages.forEach(function (st, si) {
            lines.push(levelLabels[si] + '：' + (st.reached ? fmtInt(st.days) + ' 日 · ' + esc(st.date) : '未到达'));
          });
          lines.push('修复节奏 ' + (s.stagePace || '—'));
          return lines.join('<br>');
        }
      },
      xAxis: {
        type: 'value', name: '底部后交易日', nameLocation: 'end', nameGap: 8,
        nameTextStyle: { fontSize: 9, color: RB_C.muted, fontFamily: RB_TEXT.fontFamily },
        min: 0, splitLine: { show: false },
        axisLabel: axisLabel('{value}'), axisTick: { show: false },
        axisLine: { lineStyle: { color: '#dfe6ef' } }
      },
      yAxis: {
        type: 'value', min: 0, max: 100, interval: 25,
        splitLine: SPLIT_LINE, axisLabel: axisLabel('{value}%')
      },
      series: series
    });
  }

  function drawDumbbell(r) {
    if (!r.segments.length) { clearChart('dumbbell'); return; }
    var segs = r.segments;
    var cats = segs.map(function (s) { return s.label; });
    var losePts = [];
    var gainPts = [];
    var links = [];
    segs.forEach(function (s, i) {
      var dd = Math.round(s.maxDD * 10000) / 100;
      var rb = s.reboundPct == null ? 0 : Math.round(s.reboundPct * 10000) / 100;
      losePts.push({
        name: s.label,
        value: [dd, i],
        label: {
          show: true, position: 'left', fontSize: 9, color: RB_C.lose,
          formatter: dd.toFixed(2) + '%'
        }
      });
      gainPts.push({
        name: s.label,
        value: [rb, i],
        itemStyle: { color: s.reboundComplete ? RB_C.gain : RB_C.accent },
        label: {
          show: true, position: 'right', fontSize: 10.5,
          color: s.reboundComplete ? RB_C.gain : '#a06a12',
          formatter: '+' + rb.toFixed(2) + '%' + (s.reboundComplete ? '' : '*')
        }
      });
      links.push([{ coord: [dd, i] }, { coord: [rb, i] }]);
    });
    putChart('dumbbell', RB_CHART_SEL.dumbbell, {
      animationDuration: 380,
      textStyle: RB_TEXT,
      grid: { left: 62, right: 78, top: 32, bottom: 34 },
      legend: {
        top: 0, right: 0, itemWidth: 9, itemHeight: 9, itemGap: 14,
        textStyle: { fontSize: 11, color: RB_C.muted, fontFamily: RB_TEXT.fontFamily }
      },
      tooltip: {
        trigger: 'item',
        formatter: function (p) {
          var s = segs[p.value[1]];
          if (!s) return '';
          return '<b>' + esc(s.label) + '</b><br>失地 ' + fmtPct(s.maxDD) +
            '<br>收复 ' + fmtPct(s.reboundPct) + (s.reboundComplete ? '（窗口完整）' : '（窗口不足）') +
            '<br>修复用时 ' + (s.fixIdx >= 0 ? fmtInt(s.fixDays) + ' 日' : '未修复');
        }
      },
      xAxis: {
        type: 'value', splitLine: SPLIT_LINE,
        axisLabel: axisLabel('{value}%'), axisTick: { show: false },
        axisLine: { show: false }
      },
      yAxis: {
        type: 'category', data: cats, inverse: true,
        axisLabel: axisLabel(), axisTick: { show: false },
        axisLine: { lineStyle: { color: '#dfe6ef' } },
        splitLine: { show: true, lineStyle: { color: '#f6f8fb' } }
      },
      series: [{
        name: '失地', type: 'scatter', symbolSize: 9, z: 4,
        itemStyle: { color: RB_C.lose },
        data: losePts,
        markLine: {
          silent: true, symbol: 'none',
          label: { show: false },
          lineStyle: { color: 'rgba(28,95,128,.22)', width: 2 },
          data: links
        }
      }, {
        name: '收复', type: 'scatter', symbolSize: 9, z: 4,
        itemStyle: { color: RB_C.gain },
        data: gainPts
      }]
    });
  }

  function renderCharts() {
    var r = state.result;
    if (!r) return;
    if (state.tab === 'overview') drawMain(r);
    else if (state.tab === 'charts') { drawDepth(r); drawLadder(r); drawDumbbell(r); }
  }

  /* ---------------- 测算主流程 ---------------- */

  function run() {
    if (!window.RBModel) { toast('反弹测算引擎未加载，请刷新页面', 'error'); return; }
    if (!state.data || !state.data.dates || !state.data.dates.length) { renderNoData(); return; }
    var series = activeSeries();
    if (!series || !series.values || !series.values.length) { renderNoData(); return; }
    var params = readParams();
    var res;
    try {
      res = window.RBModel.compute(state.data.dates, series.values, {
        threshold: params.threshold,
        reboundWindow: params.window
      });
    } catch (e) {
      toast('测算失败：' + e.message, 'error');
      return;
    }
    if (!res || !res.ok) { toast((res && res.error) || '测算失败', 'error'); return; }
    res.name = series.name;
    res.code = series.code || '';
    res.dates = state.data.dates;
    res.values = series.values;
    state.result = res;
    applyModeUi();
    renderHero(res);
    renderSegmentTable(res);
    renderDetailTable(res);
    renderParamSummary(res);
    renderCharts();
    window.requestAnimationFrame(function () { resizeCharts(); });
  }

  function renderAll() {
    if (!state.result) { renderNoData(); return; }
    applyModeUi();
    renderHero(state.result);
    renderSegmentTable(state.result);
    renderDetailTable(state.result);
    renderParamSummary(state.result);
  }

  /* ---------------- 数据源 ---------------- */

  function renderIndexPick() {
    var sel = $('#rbIndexPick');
    if (!sel) return;
    if (!state.data || !state.data.series || !state.data.series.length) {
      sel.innerHTML = '<option>等待数据</option>';
      setText('#rbIndexName', '等待数据');
      return;
    }
    sel.innerHTML = state.data.series.map(function (s, i) {
      return '<option value="' + i + '">' + esc(s.name) + '</option>';
    }).join('');
    sel.value = String(state.index);
    setText('#rbIndexName', state.data.series[state.index].name);
  }

  function renderDataSource() {
    var st = state.status || {};
    var meta0 = (state.data && state.data.meta) || {};
    var list = $('#rbHoldList');
    if (list) {
      var items = (st.instruments || []).map(function (it, i) {
        return '<div class="dc-snap-item' + (i === state.index ? ' is-active' : '') + '"><div class="dc-snap-main"><b>' + esc(it.name) + '</b>' +
          (it.code ? '<span class="dc-snap-code">' + esc(it.code) + '</span>' : '') + '</div>' +
          '<div class="dc-snap-meta">' + (it.first == null ? '—' : fmtNum(it.first, 2)) + ' → ' + (it.last == null ? '—' : fmtNum(it.last, 2)) +
          ' · 区间 <span class="' + tone(it.change) + '">' + signedPct(it.change) + '</span></div></div>';
      }).join('');
      list.innerHTML = items || '<div class="dc-snap-empty">还没有导入数据，上传一份含「日期 + 收盘价」的 Excel 即可开始测算。</div>';
    }

    var meta = $('#rbMeta');
    if (meta) {
      var dropped = meta0.dropped || {};
      var rows = [
        ['数据文件', st.fileName || '—'],
        ['工作表', st.sheet || '—'],
        ['导入时间', st.importedAt ? String(st.importedAt).replace('T', ' ').slice(0, 19) : '—'],
        ['交易日数', st.rows ? fmtInt(st.rows) : '—'],
        ['区间', st.firstDate && st.lastDate ? st.firstDate + ' → ' + st.lastDate : '—'],
        ['分析标的', activeSeries() ? activeSeries().name : '—'],
        ['剔除未来日期', fmtInt(dropped.future || 0) + ' 行'],
        ['剔除周末', fmtInt(dropped.weekend || 0) + ' 行'],
        ['剔除休市补齐', fmtInt(dropped.flat || 0) + ' 行']
      ];
      meta.innerHTML = rows.map(function (r) {
        return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
      }).join('');
    }

    var warnBox = $('#rbWarnBox');
    if (warnBox) {
      var warns = st.warnings || [];
      warnBox.innerHTML = warns.length
        ? '<b>导入提示</b><ul>' + warns.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>'
        : '<b>导入提示</b><p>本次导入没有需要提示的异常行。</p>';
    }

    setText('#rbImportTip', st.loaded
      ? '已载入 ' + fmtInt(st.rows) + ' 个交易日、' + fmtInt((st.instruments || []).length) + ' 个标的。重新上传会整体替换当前反弹测算数据，不影响组合测算。'
      : '上传后会读取日期列与收盘价列，自动剔除未来日期、周末与休市补齐行，数值原样保存；默认对第一列收盘价做主分析。');

    setText('#rbRailRows', st.loaded ? fmtInt(st.rows) + ' 日' : '—');
    setText('#rbRailName', (st.instruments || []).map(function (i) { return i.name; }).join(' · ') || '等待数据');
    setText('#rbRailSpan', st.firstDate && st.lastDate ? st.firstDate + ' → ' + st.lastDate : '—');
    var dot = $('#rbRailDot');
    if (dot) dot.className = st.loaded ? 'is-ok' : '';
    var closeEl = $('#rbRailClose');
    if (closeEl) closeEl.textContent = activeSeries() ? fmtNum(activeSeries().last, 2) : '—';
  }

  function renderNoData() {
    var hero = $('#rbHeroMetrics');
    if (hero) hero.innerHTML = '<div class="dc-loading">还没有反弹测算数据，请先到「数据源」上传 Excel</div>';
    ['#rbKpis', '#rbSegmentTable', '#rbDetailTable'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.innerHTML = '';
    });
    var kpis = $('#rbKpis');
    if (kpis) kpis.innerHTML = '<div class="dc-loading">等待导入数据</div>';
    var concl = $('#rbConclusion');
    if (concl) concl.innerHTML = '';
    setText('#rbParamSummary', '等待数据');
    setText('#rbParamRange', '');
    setText('#rbTopTip', '');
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
    var input = $('#rbImportFile');
    var btn = $('#rbImportBtn');
    var file = input && input.files && input.files[0];
    if (!file) { toast('请先选择一个 .xlsx 文件', 'warn'); return; }
    if (!/\.xlsx$/i.test(file.name)) { toast('只支持 .xlsx 文件，请先另存为 xlsx 格式', 'error'); return; }
    if (file.size > 25 * 1024 * 1024) { toast('文件超过 25MB，请精简后再上传', 'error'); return; }
    state.importing = true;
    var oldText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '导入中…'; }
    try {
      var data = await readBase64(file);
      var res = await fetch('/api/rebound/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, data: data })
      });
      var out = await res.json();
      if (!out || !out.ok) throw new Error((out && out.error) || '导入失败');
      toast('导入成功：' + out.instruments + ' 个标的、' + out.rows + ' 个交易日', 'success');
      if (input) {
        input.value = '';
        var pick = input.closest('.dc-import-pick');
        if (pick) {
          pick.classList.remove('has-file');
          var span = pick.querySelector('span');
          if (span) span.textContent = '选择 .xlsx 文件';
        }
      }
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
    var res = await fetch('/api/rebound/data', { cache: 'no-store' });
    var out = await res.json();
    if (!out || !out.ok) throw new Error((out && out.error) || '反弹测算数据读取失败');
    return out;
  }

  async function reload() {
    state.result = null;
    state.loaded = false;
    await load(true);
  }

  async function load(force) {
    if (state.loading) return;
    if (state.loaded && !force) return;
    if (!window.RBModel) { toast('反弹测算引擎未加载，请刷新页面', 'error'); return; }
    state.loading = true;
    try {
      var out = await fetchData();
      state.status = out.status || {};
      state.data = out.data || null;
      bindEvents();
      state.loaded = true;
      if (!state.data || !state.data.dates || !state.data.dates.length) {
        state.index = 0;
        renderNoData();
        renderIndexPick();
        renderDataSource();
        activateTab('datasrc');
        return;
      }
      if (state.index >= state.data.series.length) state.index = 0;
      renderIndexPick();
      renderDataSource();
      run();
      activateTab(state.tab === 'datasrc' && !state.result ? 'overview' : state.tab);
    } catch (e) {
      toast('读取失败：' + e.message, 'error');
      renderNoData();
    } finally {
      state.loading = false;
    }
  }

  /* ---------------- 标签切换 ---------------- */

  function activateTab(name) {
    if (TAB_KEYS.indexOf(name) < 0) name = 'overview';
    state.tab = name;
    $$('#rbTabs .rb-tab').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-rb-tab') === name);
    });
    $$('.rb-page[data-rb-page]').forEach(function (page) {
      var on = page.getAttribute('data-rb-page') === name;
      page.hidden = !on;
      page.classList.toggle('is-active', on);
    });
    if (state.result) {
      window.requestAnimationFrame(function () { renderCharts(); resizeCharts(); });
    }
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindEvents() {
    if (state.bound) return;
    state.bound = true;

    $$('#rbTabs .rb-tab').forEach(function (btn) {
      btn.addEventListener('click', function () { activateTab(btn.getAttribute('data-rb-tab')); });
    });

    var toggle = $('#rbParamToggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var panel = $('#rbParams');
        if (!panel) return;
        var collapsed = panel.classList.toggle('is-collapsed');
        toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        setText('#rbParamToggleText', collapsed ? '展开' : '收起');
      });
    }

    var modeEl = $('#rbThresholdMode');
    if (modeEl) modeEl.addEventListener('change', applyModeUi);
    var runBtn = $('#rbRun');
    if (runBtn) runBtn.addEventListener('click', run);
    var runTop = $('#rbRunTop');
    if (runTop) runTop.addEventListener('click', run);
    var reset = $('#rbReset');
    if (reset) reset.addEventListener('click', function () { resetForm(); run(); });

    var pick = $('#rbIndexPick');
    if (pick) {
      pick.addEventListener('change', function () {
        var idx = parseInt(pick.value, 10);
        state.index = isFinite(idx) && idx >= 0 ? idx : 0;
        renderIndexPick();
        renderDataSource();
        run();
      });
    }

    root.addEventListener('click', function (e) {
      var goto = e.target.closest ? e.target.closest('[data-rb-goto]') : null;
      if (goto) { activateTab(goto.getAttribute('data-rb-goto')); return; }
      var dl = e.target.closest ? e.target.closest('[data-rb-export]') : null;
      if (dl) { downloadRbChart(dl.getAttribute('data-rb-export')); return; }
    });

    var sizeTimer = null;
    function sizeKeyOf(el) {
      if (!el || !el.getAttribute) return '';
      return el.getAttribute('data-rb-size-w') || el.getAttribute('data-rb-size-h') || '';
    }
    root.addEventListener('input', function (e) {
      var key = sizeKeyOf(e.target);
      if (!key) return;
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(function () { previewRbSize(key); }, 380);
    });
    root.addEventListener('change', function (e) {
      var key = sizeKeyOf(e.target);
      if (!key) return;
      clearTimeout(sizeTimer);
      commitRbSize(key);
    });
    root.addEventListener('keydown', function (e) {
      var key = sizeKeyOf(e.target);
      if (!key || e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(sizeTimer);
      commitRbSize(key, true);
    });
    root.addEventListener('focusin', function (e) {
      if (!sizeKeyOf(e.target)) return;
      try { e.target.select(); } catch (err) { }
    });

    var file = $('#rbImportFile');
    if (file) {
      file.addEventListener('change', function () {
        var box = file.closest('.dc-import-pick');
        if (box) box.classList.toggle('has-file', !!(file.files && file.files.length));
        var span = box ? box.querySelector('span') : null;
        if (span && file.files && file.files[0]) span.textContent = file.files[0].name;
      });
    }
    var importBtn = $('#rbImportBtn');
    if (importBtn) importBtn.addEventListener('click', importExcel);

    window.addEventListener('resize', function () { resizeCharts(); });
  }

  /* ---------------- 对外接口 ---------------- */

  window.RB = {
    load: function () { return load(); },
    reload: function () { return reload(); },
    activate: function () {
      var p = load();
      if (p && p.then) {
        p.then(function () {
          window.requestAnimationFrame(function () {
            renderAll();
            renderCharts();
            resizeCharts();
          });
        });
      } else {
        window.requestAnimationFrame(function () {
          renderAll();
          renderCharts();
          resizeCharts();
        });
      }
    },
    renderCharts: function () { renderCharts(); },
    resizeCharts: function () { resizeCharts(); },
    get loaded() { return state.loaded; }
  };

  applyModeUi();
})();
