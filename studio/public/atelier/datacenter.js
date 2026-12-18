(function () {
  'use strict';

  var root = document.getElementById('view-datacenter');
  if (!root) return;
  var $ = function (sel) { return root.querySelector(sel); };
  var $doc = function (sel) { return document.querySelector(sel); };

  var DEFAULTS = {
    cycle: '每周', amount: 1000, mode: '外部分位数定投',
    refWindow: 20, maxMult: 3,
    quantileWindow: 250, signal: 'PE(TTM)', quantileBasis: '成立以来'
  };
  var SIGNAL_ORDER = ['pe', 'pb', 'erp', 'div', 'sharpe'];
  var SIGNAL_KEY = { 'PE(TTM)': 'pe', 'PB': 'pb', '风险溢价ERP': 'erp', '股息率': 'div', '夏普比率': 'sharpe' };
  var BASIS_WIN = { '1年': 250, '3年': 750, '5年': 1250, '10年': 2500, '成立以来': 0 };
  var RANGE_LABEL = { '250': '近 1 年', '750': '近 3 年', '1250': '近 5 年', all: '全部区间' };
  var RANGE_DAYS = { '250': 365, '750': 1095, '1250': 1825 };
  var AXIS_LABEL = { fontSize: 10, color: '#8290a5' };
  var SPLIT_LINE = { lineStyle: { color: '#edf1f6' } };

  var state = {
    loaded: false, loading: false,
    data: null, result: null, defaultEnd: null,
    charts: {}, chartOptions: {}, chartSize: {}, tab: 'overview', indexCode: '', indexName: '', provider: 'ifind', dataProvider: 'ifind',
    overviewRange: 'all', analysisRange: 'all',
    page: 1, pageSize: 200, onlyBuy: false,
    detailStart: '', detailEnd: '', detailQuery: '', detailSort: 'desc',
    exportKey: ''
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

  function fmtMoney(x) {
    if (x == null || !isFinite(x)) return '—';
    return Number(x).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtPct(x, d) {
    if (x == null || !isFinite(x)) return '—';
    return (x * 100).toFixed(d == null ? 2 : d) + '%';
  }
  function fmtInt(x) {
    if (x == null || !isFinite(x)) return '—';
    return Number(x).toLocaleString('zh-CN');
  }
  function signedPct(x) {
    if (x == null || !isFinite(x)) return '—';
    return (x > 0 ? '+' : '') + fmtPct(x);
  }
  function tone(x) { return x >= 0 ? 'dc-pos' : 'dc-neg'; }
  function fillSelect(sel, arr, value) {
    if (!sel) return;
    sel.innerHTML = arr.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
    sel.value = value;
  }
  function setText(sel, text) {
    var el = $(sel);
    if (el) el.textContent = text;
  }

  function setDates() {
    var data = state.data;
    var s = $('#dcStart'), e = $('#dcEnd');
    if (!s || !e) return;
    var firstText = DCModel.serialToText(data.dates[0]);
    var lastText = DCModel.serialToText(state.defaultEnd);
    s.min = firstText; s.max = lastText;
    e.min = firstText; e.max = lastText;
    // 默认起点取该指数可用数据的首个交易日（成立以来）
    s.value = firstText;
    e.value = lastText;
    renderParamRange(null);
  }

  function syncDateBounds() {
    var data = state.data;
    var s = $('#dcStart'), e = $('#dcEnd');
    if (!data || !s || !e) return;
    var firstText = DCModel.serialToText(data.dates[0]);
    var lastText = DCModel.serialToText(state.defaultEnd);
    s.min = firstText; s.max = lastText;
    e.min = firstText; e.max = lastText;
    if (!s.value || DCModel.textToSerial(s.value) < data.dates[0]) s.value = firstText;
    if (!e.value || DCModel.textToSerial(e.value) > state.defaultEnd) e.value = lastText;
    renderParamRange(state.result);
  }

  function readParams() {
    return {
      cycle: $('#dcCycle').value,
      amount: Number($('#dcAmount').value) || 0,
      mode: $('#dcMode').value,
      startSerial: DCModel.textToSerial($('#dcStart').value),
      endSerial: DCModel.textToSerial($('#dcEnd').value),
      refWindow: Number($('#dcRefWindow').value) || 20,
      maxMult: Number($('#dcMaxMult').value) || 3,
      quantileWindow: Number($('#dcQuantWindow').value) || 250,
      signal: $('#dcSignal').value,
      quantileBasis: $('#dcBasis').value
    };
  }

  function resetForm() {
    $('#dcCycle').value = DEFAULTS.cycle;
    $('#dcAmount').value = DEFAULTS.amount;
    $('#dcMode').value = DEFAULTS.mode;
    $('#dcRefWindow').value = DEFAULTS.refWindow;
    $('#dcMaxMult').value = DEFAULTS.maxMult;
    $('#dcQuantWindow').value = DEFAULTS.quantileWindow;
    $('#dcSignal').value = DEFAULTS.signal;
    $('#dcBasis').value = DEFAULTS.quantileBasis;
    setDates();
  }

  function renderParamRange(r) {
    var el = $('#dcParamRange');
    var data = state.data;
    if (!el || !data) return;
    el.textContent = '可用数据 ' + DCModel.serialToText(data.dates[0]) + ' ~ ' +
      DCModel.serialToText(state.defaultEnd) + ' · ' + fmtInt(data.dates.length) + ' 个交易日';
    if (r) setText('#dcParamTip', '· 当前 ' + r.summary.startDateText + ' ~ ' + r.summary.endDateText + ' · 扣款 ' + fmtInt(r.summary.periods) + ' 期');
  }

  function renderParamSummary(r) {
    if (!r) return;
    var p = r.params;
    setText('#dcParamSummary', p.cycle + ' · 每期 ' + fmtMoney(p.amount) + ' 元 · ' + p.mode + ' · ' +
      r.summary.startDateText + ' 至 ' + r.summary.endDateText + ' · ' + p.signal + ' / ' + p.quantileBasis);
  }

  function renderRail() {
    if (!state.data) return;
    var dates = state.data.dates || [];
    var close = state.data.close || [];
    var last = dates.length - 1;
    while (last >= 0 && close[last] == null) last--;
    setText('#dcRailClose', last >= 0 ? fmtMoney(close[last]) : '—');
    setText('#dcRailMeta', last >= 0 ? DCModel.serialToText(dates[last]) + ' 收盘' : '暂无行情');
    setText('#dcRailRows', fmtInt(dates.length) + ' 行');
    setText('#dcRailIndex', state.indexCode || '—');
    setText('#dcIndexName', state.indexName || state.indexCode || '—');
    var railIndex = $('#dcRailIndex');
    if (railIndex) railIndex.title = state.indexName ? state.indexName + '（' + state.indexCode + '）' : state.indexCode;
    var dot = $('#dcRailDot');
    if (dot) {
      dot.classList.toggle('warn', last < 0);
      dot.title = last >= 0 ? '本地快照已载入' : '快照无行情';
    }
    var foot = $('#dcFootNote');
    if (foot) {
      var label = state.indexName ? state.indexName + '（' + state.indexCode + '）' : (state.indexCode || '—');
      foot.innerHTML = '数据来源：' + esc(sourceLabel()) + ' · ' + esc(label) + ' · 数据区间 ' +
        esc(dates.length ? DCModel.serialToText(dates[0]) : '—') + ' ~ ' +
        esc(last >= 0 ? DCModel.serialToText(dates[last]) : '—') +
        ' · 本版不计申购费率 · 测算结果仅供研究参考';
    }
  }

  function providerLabel() {
    return state.provider === 'wind' ? 'Wind MCP' : 'iFinD';
  }

  // 当前快照实际来自哪里（可能与右侧待保存的数据源选择不同）
  function sourceLabel() {
    if (state.dataProvider === 'excel') return 'Excel 导入';
    return state.dataProvider === 'wind' ? 'Wind MCP' : 'iFinD';
  }

  // 取数来源切换：只切界面，不落盘；保存配置时才写入 settings.json
  function applyProviderUI() {
    var buttons = root.querySelectorAll('#dcProvider button');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('is-active', buttons[i].getAttribute('data-provider') === state.provider);
    }
    var ip = $('#dcIfindPanel'), wp = $('#dcWindPanel');
    if (ip) ip.hidden = state.provider !== 'ifind';
    if (wp) wp.hidden = state.provider !== 'wind';
    var caption = $('#dcDsCaption');
    if (caption) caption.textContent = state.provider === 'wind' ? 'WIND MCP · STREAMABLE HTTP' : 'OFFICIAL DATA API';
    renderRail();
  }

  function bindProvider() {
    var box = $('#dcProvider');
    if (!box) return;
    box.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-provider]') : null;
      if (!btn) return;
      var next = btn.getAttribute('data-provider') === 'wind' ? 'wind' : 'ifind';
      if (next === state.provider) return;
      state.provider = next;
      applyProviderUI();
      toast(next === 'wind'
        ? '已切到 Wind MCP：保存配置并测试连接后，点「刷新行情」按全历史重建快照'
        : '已切到 iFinD：保存配置并测试连接后，点「刷新行情」增量补齐', 'info');
    });
  }

  function activateTab(name) {
    if (['overview', 'charts', 'detail', 'datasrc'].indexOf(name) < 0) name = 'overview';
    state.tab = name;
    var tabs = root.querySelectorAll('#dcTabs .dc-tab');
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i].getAttribute('data-dc-tab') === name;
      tabs[i].classList.toggle('is-active', active);
      tabs[i].setAttribute('aria-current', active ? 'page' : 'false');
    }
    var pages = root.querySelectorAll('.dc-page[data-dc-page]');
    for (var j = 0; j < pages.length; j++) {
      var on = pages[j].getAttribute('data-dc-page') === name;
      pages[j].hidden = !on;
      pages[j].classList.toggle('is-active', on);
    }
    if (state.result) {
      window.requestAnimationFrame(function () {
        renderCharts(state.result);
        resizeCharts();
      });
    }
  }

  function run() {
    if (!state.data || !window.DCModel) return;
    var result;
    try { result = DCModel.compute(state.data, readParams()); }
    catch (e) { toast('测算失败：' + e.message, 'error'); return; }
    state.result = result;
    state.page = 1;
    renderRail();
    renderParamSummary(result);
    renderParamRange(result);
    renderKpis(result);
    renderModeTable(result);
    syncDetailToolValues();
    renderDetail(result);
    renderAnalysisStats(result);
    renderCharts(result);
  }

  function renderKpis(r) {
    var s = r.summary, o = r.oneTime, c = r.compare;
    var profit = s.finalValue - s.cumInvest;
    var heroes = [
      { label: '期末持仓市值', value: '¥ ' + fmtMoney(s.finalValue), sub: '累计投入 ¥ ' + fmtMoney(s.cumInvest), cls: '' },
      { label: '定投累计收益率', value: signedPct(s.returnPct), sub: '累计收益 ' + (profit >= 0 ? '+' : '') + fmtMoney(profit) + ' 元', cls: tone(s.returnPct) },
      { label: '累计超额 · 定投 − 一次性', value: signedPct(c.excessCum), sub: '一次性投入累计收益 ' + fmtPct(o.returnPct), cls: tone(c.excessCum) }
    ];
    $('#dcHeroMetrics').innerHTML = heroes.map(function (m) {
      return '<div class="dc-hero-metric"><span>' + m.label + '</span><strong class="' + m.cls + '">' + m.value + '</strong><small>' + m.sub + '</small></div>';
    }).join('');

    var metrics = [
      ['定投扣款', fmtInt(s.periods) + ' 期', r.params.cycle],
      ['平均买入成本', fmtMoney(s.avgCost), '元 / 份额'],
      ['期末持有份额', fmtInt(Math.round(s.finalShares * 10000) / 10000), '份额'],
      ['区间指数涨幅', signedPct(s.indexReturnPct), '起止收盘价'],
      ['一次性投入收益', signedPct(o.returnPct), o.buyDateText + ' 买入'],
      ['一次性投入期末市值', fmtMoney(o.finalValue), '买入价 ' + fmtMoney(o.buyPrice)]
    ];
    $('#dcKpis').innerHTML = metrics.map(function (m, i) {
      var cls = i === 3 ? ' ' + tone(s.indexReturnPct)
        : (i === 4 ? ' ' + tone(o.returnPct)
        : (i === 5 ? ' ' + tone(o.finalValue - o.invest) : ''));
      return '<div class="dc-metric"><span>' + m[0] + '</span><b class="' + cls + '">' + m[1] + '</b><small>' + esc(m[2]) + '</small></div>';
    }).join('');

    var win = c.excessCum > 0;
    var conclusion = $('#dcConclusion');
    conclusion.innerHTML = '<span class="dc-result-note-label">INVESTMENT CONCLUSION</span>' +
      '<b class="' + (win ? 'dc-pos' : '') + '">' + esc(c.conclusion) + '</b>' +
      '<p>定投累计收益 ' + fmtPct(s.returnPct) + '，一次性投入累计收益 ' + fmtPct(o.returnPct) + '，累计超额 <strong class="' + tone(c.excessCum) + '">' + signedPct(c.excessCum) + '</strong>。</p>' +
      '<button class="dc-text-btn" type="button" data-dc-goto="charts">查看收益路径与区间诊断 →</button>';
  }

  function renderModeTable(r) {
    var rows = r.modes.map(function (m) {
      var cls = m.isCurrent ? ' class="is-selected"' : '';
      var tag = m.win ? '<span class="dc-tag win">跑赢</span>'
        : (Math.abs(m.excess) < 1e-9 ? '<span class="dc-tag flat">相当</span>' : '<span class="dc-tag lose">跑输</span>');
      return '<tr' + cls + '><td>' + esc(m.name) + (m.isCurrent ? ' <span class="dc-current-mark">当前</span>' : '') + '</td><td>' + fmtMoney(m.cumInvest) + '</td><td>' + fmtMoney(m.finalValue) +
        '</td><td class="' + tone(m.returnPct) + '">' + fmtPct(m.returnPct) +
        '</td><td>' + fmtPct(m.oneTimeReturn) + '</td><td class="' + tone(m.excess) + '">' + signedPct(m.excess) + '</td><td>' + tag + '</td></tr>';
    }).join('');
    $('#dcModeTable').innerHTML = '<table class="dc-table"><thead><tr>' +
      '<th>定投模式</th><th>累计投入（元）</th><th>期末市值（元）</th><th>累计收益率</th><th>一次性投入收益率</th><th>定投超额</th><th>结论</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
    var winCount = r.modes.filter(function (m) { return m.win; }).length;
    setText('#dcModeSub', '当前参数下 ' + r.modes.length + ' 种模式中有 ' + winCount + ' 种跑赢一次性投入；蓝色行为当前模式');
  }

  function baseDetailRows(r) {
    var out = [];
    for (var i = 0; i < r.detail.length; i++) {
      var row = r.detail[i];
      if (row.date < r.params.startSerial || row.close == null) continue;
      out.push(row);
    }
    return out;
  }

  function detailRows(r) {
    var start = state.detailStart ? DCModel.textToSerial(state.detailStart) : null;
    var end = state.detailEnd ? DCModel.textToSerial(state.detailEnd) : null;
    if (start && end && start > end) {
      var tmp = start; start = end; end = tmp;
    }
    var query = state.detailQuery.trim().toLowerCase();
    var out = [];
    var rows = baseDetailRows(r);
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (start && row.date < start) continue;
      if (end && row.date > end) continue;
      if (state.onlyBuy && !row.c) continue;
      if (query) {
        var dateText = DCModel.serialToText(row.date);
        var ret = row.cumInvest > 0 ? (row.value / row.cumInvest - 1) * 100 : 0;
        var haystack = [dateText, dateText.replace(/-/g, ''), row.close, row.amount, row.cumInvest,
          row.shares, row.cumShares, row.value, ret.toFixed(2), fmtMoney(row.value), row.c ? '是 扣款 定投' : '否 非扣款'].join(' ').toLowerCase();
        if (haystack.indexOf(query) < 0) continue;
      }
      out.push(row);
    }
    out.sort(function (a, b) { return state.detailSort === 'asc' ? a.date - b.date : b.date - a.date; });
    return out;
  }

  function renderDetail(r) {
    var rows = detailRows(r);
    var baseTotal = baseDetailRows(r).length;
    var total = rows.length;
    var size = state.pageSize === 'all' ? (total || 1) : Number(state.pageSize) || 200;
    var pages = Math.max(1, Math.ceil(total / size));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    var from = (state.page - 1) * size;
    var slice = rows.slice(from, from + size);

    var html = slice.map(function (d) {
      var profit = d.value - d.cumInvest;
      var ret = d.cumInvest > 0 ? d.value / d.cumInvest - 1 : 0;
      return '<tr class="' + (d.c ? 'is-buy' : '') + '"><td>' + DCModel.serialToText(d.date) + '</td><td>' + fmtMoney(d.close) +
        '</td><td>' + (d.c ? '<span class="dc-buy-mark">扣款</span>' : '—') + '</td><td>' + (d.amount ? fmtMoney(d.amount) : '—') +
        '</td><td>' + fmtInt(d.cumPeriods) + '</td><td>' + fmtMoney(d.cumInvest) +
        '</td><td>' + (d.shares ? d.shares.toFixed(4) : '—') + '</td><td>' + d.cumShares.toFixed(4) +
        '</td><td>' + fmtMoney(d.value) + '</td><td class="' + tone(profit) + '">' + (profit >= 0 ? '+' : '') + fmtMoney(profit) +
        '</td><td class="' + tone(ret) + '">' + fmtPct(ret) + '</td></tr>';
    }).join('');
    if (!slice.length) html = '<tr class="dc-empty-row"><td colspan="11">没有符合当前条件的记录，请调整日期或关键词。</td></tr>';
    $('#dcDetailTable').innerHTML = '<table class="dc-table dc-detail-table"><thead><tr>' +
      '<th>日期</th><th>收盘价</th><th>交易标记</th><th>本期投入（元）</th><th>累计期数</th><th>累计投入（元）</th><th>本期份额</th><th>累计份额</th><th>持仓市值（元）</th><th>持仓收益（元）</th><th>持仓收益率</th>' +
      '</tr></thead><tbody>' + html + '</tbody></table>';

    setText('#dcDetailSub', '筛选 ' + fmtInt(total) + ' / ' + fmtInt(baseTotal) + ' 行 · ' +
      r.summary.startDateText + ' ~ ' + r.summary.endDateText + ' · 日期' + (state.detailSort === 'asc' ? '升序' : '降序'));
    renderDetailStats(rows);

    var pager = $('#dcPager');
    if (pager) {
      var opts = [100, 200, 500, 1000].map(function (n) {
        var sel = String(state.pageSize) === String(n) ? ' selected' : '';
        return '<option value="' + n + '"' + sel + '>' + n + '</option>';
      }).join('');
      var allSel = state.pageSize === 'all' ? ' selected' : '';
      pager.innerHTML = '<span class="dc-pager-info">第 ' + state.page + ' / ' + pages + ' 页' +
        (total ? ' · 当前 ' + (from + 1) + '–' + (from + slice.length) + ' 行' : ' · 0 行') + '</span>' +
        '<span class="dc-pager-actions">' +
        '<button class="dc-page-btn" type="button" data-page="first"' + (state.page <= 1 ? ' disabled' : '') + '>首页</button>' +
        '<button class="dc-page-btn" type="button" data-page="prev"' + (state.page <= 1 ? ' disabled' : '') + '>上一页</button>' +
        '<button class="dc-page-btn" type="button" data-page="next"' + (state.page >= pages ? ' disabled' : '') + '>下一页</button>' +
        '<button class="dc-page-btn" type="button" data-page="last"' + (state.page >= pages ? ' disabled' : '') + '>末页</button></span>' +
        '<label class="dc-page-jump">跳至 <input id="dcPageJump" type="number" min="1" max="' + pages + '" value="' + state.page + '"' + (pages <= 1 ? ' disabled' : '') + '> 页</label>' +
        '<button class="dc-page-btn" type="button" data-page="jump"' + (pages <= 1 ? ' disabled' : '') + '>确定</button>' +
        '<label class="dc-pager-size">每页 <select id="dcPageSize"><option value="all"' + allSel + '>全部</option>' + opts + '</select> 行</label>';
    }
    $('#dcDetailTable').scrollTop = 0;
  }

  function renderDetailStats(rows) {
    var buyCount = 0, periodInvest = 0;
    var first = null, last = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].c) { buyCount++; periodInvest += rows[i].amount || 0; }
      if (!first || rows[i].date < first.date) first = rows[i];
      if (!last || rows[i].date > last.date) last = rows[i];
    }
    var chips = [
      ['筛选记录', fmtInt(rows.length) + ' 行'],
      ['其中扣款', fmtInt(buyCount) + ' 期'],
      ['筛选期投入', fmtMoney(periodInvest) + ' 元'],
      ['区间末日市值', last ? fmtMoney(last.value) + ' 元' : '—'],
      ['覆盖区间', first && last ? DCModel.serialToText(first.date) + ' ~ ' + DCModel.serialToText(last.date) : '—']
    ];
    $('#dcDetailStats').innerHTML = chips.map(function (c) {
      return '<span class="dc-stat-chip">' + c[0] + ' <b>' + c[1] + '</b></span>';
    }).join('');
  }

  function renderDetailTools() {
    var el = $('#dcDetailTools');
    if (!el) return;
    el.innerHTML = '<label class="dc-filter-field"><span>开始日期</span><input id="dcDetailStart" type="date"></label>' +
      '<label class="dc-filter-field"><span>结束日期</span><input id="dcDetailEnd" type="date"></label>' +
      '<label class="dc-filter-field dc-filter-search"><span>关键词定位</span><input id="dcDetailSearch" type="search" placeholder="如 2024-06、收盘价、金额" autocomplete="off"></label>' +
      '<label class="dc-filter-field"><span>日期排序</span><select id="dcDetailSort"><option value="desc">最新在前</option><option value="asc">最早在前</option></select></label>' +
      '<label class="dc-check"><input type="checkbox" id="dcOnlyBuy"> 只看扣款日</label>' +
      '<div class="dc-filter-actions"><button class="dc-btn" id="dcDetailReset" type="button">重置筛选</button><button class="dc-btn dc-btn-primary" id="dcDetailExport" type="button">导出全部筛选结果</button></div>';
  }

  function syncDetailToolValues() {
    if (!state.result) return;
    var first = state.result.summary.startDateText;
    var last = state.result.summary.endDateText;
    ['#dcDetailStart', '#dcDetailEnd'].forEach(function (sel) {
      var el = $(sel);
      if (el) { el.min = first; el.max = last; }
    });
    var mapping = {
      '#dcDetailStart': state.detailStart,
      '#dcDetailEnd': state.detailEnd,
      '#dcDetailSearch': state.detailQuery,
      '#dcDetailSort': state.detailSort
    };
    Object.keys(mapping).forEach(function (sel) {
      var el = $(sel);
      if (el && document.activeElement !== el) el.value = mapping[sel];
    });
    var only = $('#dcOnlyBuy');
    if (only) only.checked = state.onlyBuy;
  }

  function resetDetailFilters() {
    state.detailStart = '';
    state.detailEnd = '';
    state.detailQuery = '';
    state.detailSort = 'desc';
    state.onlyBuy = false;
    state.page = 1;
    syncDetailToolValues();
    if (state.result) renderDetail(state.result);
  }

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportDetail() {
    if (!state.result) return;
    var rows = detailRows(state.result);
    if (!rows.length) { toast('当前筛选条件下没有可导出的记录', 'warn'); return; }
    var lines = [['日期', '收盘价', '是否扣款', '本期投入(元)', '累计期数', '累计投入(元)', '本期份额', '累计份额', '持仓市值(元)', '持仓收益(元)', '持仓收益率(%)'].map(csvCell).join(',')];
    rows.forEach(function (d) {
      var profit = d.value - d.cumInvest;
      var ret = d.cumInvest > 0 ? (d.value / d.cumInvest - 1) * 100 : 0;
      lines.push([DCModel.serialToText(d.date), Number(d.close).toFixed(3), d.c ? '是' : '否',
        (d.amount || 0).toFixed(2), d.cumPeriods, d.cumInvest.toFixed(2), (d.shares || 0).toFixed(6),
        d.cumShares.toFixed(6), d.value.toFixed(2), profit.toFixed(2), ret.toFixed(4)].map(csvCell).join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '定投明细_' + state.result.summary.startDateText + '_' + state.result.summary.endDateText + '_' + rows.length + '行.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('已导出当前筛选条件下的全部 ' + fmtInt(rows.length) + ' 行', 'success');
  }

  var CHART_SEL = { c1: '#dcChart1', c2: '#dcChart2', c3: '#dcChart3', c4: '#dcChart4' };
  var CHART_SIZE_KEY = 'dc.chart.px.v2';
  var MIN_PX = 240;
  var MAX_PX = 4000;

  function readChartSizes() {
    try {
      var raw = window.localStorage.getItem(CHART_SIZE_KEY);
      var o = raw ? JSON.parse(raw) : null;
      if (o && typeof o === 'object') return o;
    } catch (e) { }
    return {};
  }

  var chartSizes = readChartSizes();

  function saveChartSizes() {
    try { window.localStorage.setItem(CHART_SIZE_KEY, JSON.stringify(chartSizes)); } catch (e) { }
  }

  function clampPx(v, fallback) {
    var n = Math.round(Number(v) || 0);
    if (!n) return fallback || 0;
    return Math.min(MAX_PX, Math.max(MIN_PX, n));
  }

  function applyChartSize(key, el) {
    el = el || $(CHART_SEL[key]);
    if (!el) return;
    var s = chartSizes[key];
    if (s && s.w && s.h) {
      el.style.width = s.w + 'px';
      el.style.height = s.h + 'px';
    } else {
      el.style.width = '';
      el.style.height = '';
    }
  }

  function syncSizeInput(key) {
    var wEl = $('[data-dc-size-w="' + key + '"]');
    var hEl = $('[data-dc-size-h="' + key + '"]');
    var s = chartSizes[key] || state.chartSize[key] || {};
    if (wEl && document.activeElement !== wEl) wEl.value = s.w || '';
    if (hEl && document.activeElement !== hEl) hEl.value = s.h || '';
  }

  function setChartSize(key, w, h) {
    var el = $(CHART_SEL[key]);
    chartSizes[key] = { w: w, h: h };
    saveChartSizes();
    if (!el) return;
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    var chart = state.charts[key];
    if (chart && !chart.isDisposed()) chart.resize();
    state.chartSize[key] = { w: el.clientWidth || w, h: el.clientHeight || h };
  }

  function clearChartSize(key) {
    delete chartSizes[key];
    saveChartSizes();
    var el = $(CHART_SEL[key]);
    if (el) { el.style.width = ''; el.style.height = ''; }
    var chart = state.charts[key];
    if (chart && !chart.isDisposed()) chart.resize();
    if (el) state.chartSize[key] = { w: el.clientWidth || 0, h: el.clientHeight || 0 };
    syncSizeInput(key);
  }

  function sizeInputs(key) {
    return {
      w: $('[data-dc-size-w="' + key + '"]'),
      h: $('[data-dc-size-h="' + key + '"]')
    };
  }

  function sizeNum(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(s)) return 0;
    var n = parseInt(s, 10);
    if (!n || n < MIN_PX || n > MAX_PX) return 0;
    return n;
  }

  function previewSize(key) {
    var els = sizeInputs(key);
    var rawW = String((els.w && els.w.value) || '').trim();
    var rawH = String((els.h && els.h.value) || '').trim();
    if ((rawW && !sizeNum(rawW)) || (rawH && !sizeNum(rawH))) return;
    if (!rawW && !rawH) return;
    var prev = chartSizes[key] || {};
    var base = state.chartSize[key] || {};
    var w = sizeNum(rawW) || prev.w || base.w;
    var h = sizeNum(rawH) || prev.h || base.h;
    if (!w || !h) return;
    setChartSize(key, w, h);
  }

  function commitSize(key, force) {
    var els = sizeInputs(key);
    var wEl = els.w, hEl = els.h;
    if (wEl && hEl && !String(wEl.value).trim() && !String(hEl.value).trim()) {
      clearChartSize(key);
      return;
    }
    var prev = chartSizes[key] || {};
    var base = state.chartSize[key] || {};
    var w = clampPx(wEl && wEl.value, prev.w || base.w);
    var h = clampPx(hEl && hEl.value, prev.h || base.h);
    if (!w || !h) return;
    setChartSize(key, w, h);
    if (wEl && (force || document.activeElement !== wEl)) wEl.value = w;
    if (hEl && (force || document.activeElement !== hEl)) hEl.value = h;
  }

  function putChart(key, sel, option) {
    if (!window.echarts) return;
    var el = $(sel);
    if (el) applyChartSize(key, el);
    if (!el || !el.clientWidth) return;
    var chart = state.charts[key];
    if (chart && chart.getDom() !== el) { chart.dispose(); chart = null; }
    if (!chart || chart.isDisposed()) chart = window.echarts.init(el);
    chart.setOption(option, true);
    chart.resize();
    state.charts[key] = chart;
    state.chartOptions[key] = option;
    state.chartSize[key] = { w: el.clientWidth || 0, h: el.clientHeight || 0 };
    syncSizeInput(key);
  }

  function resizeCharts() {
    Object.keys(state.charts).forEach(function (key) {
      var chart = state.charts[key];
      if (chart && !chart.isDisposed() && chart.getDom().clientWidth) {
        chart.resize();
        state.chartSize[key] = { w: chart.getDom().clientWidth || 0, h: chart.getDom().clientHeight || 0 };
        if (!chartSizes[key]) syncSizeInput(key);
      }
    });
  }

  var EXPORT_TITLE = { c1: '资产增长路径', c2: '模式收益对比', c3: '收益路径', c4: '外部信号与历史分位' };

  function cloneJSON(o) { return JSON.parse(JSON.stringify(o)); }

  function scaleAxisStyle(target, sf) {
    if (!target) return;
    if (typeof target.fontSize === 'number') target.fontSize = Math.max(8, Math.round(target.fontSize * sf));
    if (target.nameTextStyle && typeof target.nameTextStyle.fontSize === 'number') {
      target.nameTextStyle.fontSize = Math.max(8, Math.round(target.nameTextStyle.fontSize * sf));
    }
  }

  function buildExportOption(option, W, H, baseW, baseH) {
    var sx = W / Math.max(1, baseW);
    var sy = H / Math.max(1, baseH);
    var sf = Math.max(0.55, sx);
    var o = cloneJSON(option);
    var zoomReserve = 0;
    if (Array.isArray(o.dataZoom)) {
      o.dataZoom.forEach(function (z) {
        if (z && z.type === 'slider') zoomReserve = Math.max(zoomReserve, (z.height || 16) + (z.bottom || 0) + 2);
      });
    }
    if (o.grid) {
      var grids = Array.isArray(o.grid) ? o.grid : [o.grid];
      grids.forEach(function (g) {
        if (typeof g.left === 'number') g.left = Math.round(g.left * sf);
        if (typeof g.right === 'number') g.right = Math.round(g.right * sf);
        if (typeof g.top === 'number') g.top = Math.round(g.top * sf);
        if (typeof g.bottom === 'number') g.bottom = Math.round(Math.max(10, g.bottom - zoomReserve) * sf);
      });
    }
    o.dataZoom = [];
    if (o.legend) {
      var legends = Array.isArray(o.legend) ? o.legend : [o.legend];
      legends.forEach(function (lg) {
        if (typeof lg.itemWidth === 'number') lg.itemWidth = Math.max(8, Math.round(lg.itemWidth * sf));
        if (typeof lg.itemHeight === 'number') lg.itemHeight = Math.max(6, Math.round(lg.itemHeight * sf));
        if (typeof lg.itemGap === 'number') lg.itemGap = Math.round(lg.itemGap * sf);
        if (lg.textStyle) scaleAxisStyle(lg.textStyle, sf);
        scaleAxisStyle(lg, sf);
      });
    }
    if (o.title) {
      var titles = Array.isArray(o.title) ? o.title : [o.title];
      titles.forEach(function (t) {
        if (t.textStyle) scaleAxisStyle(t.textStyle, sf);
        if (t.subtextStyle) scaleAxisStyle(t.subtextStyle, sf);
      });
    }
    ['xAxis', 'yAxis'].forEach(function (k) {
      if (!o[k]) return;
      var axes = Array.isArray(o[k]) ? o[k] : [o[k]];
      axes.forEach(function (ax) {
        scaleAxisStyle(ax.axisLabel, sf);
        scaleAxisStyle(ax.nameTextStyle, sf);
        if (ax.nameTextStyle && typeof ax.nameGap === 'number') ax.nameGap = Math.round(ax.nameGap * sf);
      });
    });
    function scaleSeriesItem(s) {
      if (!s) return;
      scaleAxisStyle(s.label, sf);
      if (s.label && typeof s.label.distance === 'number') s.label.distance = Math.round(s.label.distance * sf);
      if (typeof s.symbolSize === 'number') s.symbolSize = Math.max(4, Math.round(s.symbolSize * sf));
      if (typeof s.barWidth === 'number') s.barWidth = Math.max(8, Math.round(s.barWidth * sy));
      if (s.markLine) {
        scaleAxisStyle(s.markLine.label, sf);
        if (typeof s.markLine.symbolSize === 'number') s.markLine.symbolSize = Math.max(10, Math.round(s.markLine.symbolSize * sf));
      }
      if (s.markArea) scaleAxisStyle(s.markArea.label, sf);
    }
    if (o.series) {
      var list = Array.isArray(o.series) ? o.series : [o.series];
      list.forEach(scaleSeriesItem);
    }
    return o;
  }

  function svgToPngBlob(svg, W, H, drawW, drawH, dx, dy) {
    return new Promise(function (resolve, reject) {
      var blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = W;
          canvas.height = H;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, W, H);
          ctx.drawImage(img, dx || 0, dy || 0, drawW || W, drawH || H);
          URL.revokeObjectURL(url);
          canvas.toBlob(function (out) {
            if (out) resolve(out); else reject(new Error('toBlob 失败'));
          }, 'image/png');
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('SVG 加载失败')); };
      img.src = url;
    });
  }

  function exportOptionPNG(opt, baseW, baseH, W, H, fit, name) {
    if (!opt) { toast('图表尚未渲染，请先完成测算', 'warn'); return; }
    if (!window.echarts || typeof window.echarts.init !== 'function') { toast('图表组件未就绪', 'error'); return; }
    var drawW = W, drawH = H, dx = 0, dy = 0;
    if (fit) {
      var k = Math.min(W / baseW, H / baseH);
      drawW = Math.max(1, Math.round(baseW * k));
      drawH = Math.max(1, Math.round(baseH * k));
      dx = Math.round((W - drawW) / 2);
      dy = Math.round((H - drawH) / 2);
    }
    var inst = null;
    try {
      inst = window.echarts.init(null, null, { renderer: 'svg', ssr: true, width: drawW, height: drawH });
      inst.setOption(buildExportOption(opt, drawW, drawH, baseW, baseH));
      var svg = inst.renderToSVGString();
      svgToPngBlob(svg, W, H, drawW, drawH, dx, dy).then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = (name || '图表') + '_' + W + 'x' + H + '.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        toast('已导出 ' + W + '×' + H + ' PNG' + (fit ? '（等比留白）' : ''), 'success');
      }).catch(function (e) {
        toast('导出失败：' + (e && e.message ? e.message : '未知错误'), 'error');
      }).then(function () {
        if (inst && !inst.isDisposed()) inst.dispose();
      });
    } catch (e) {
      if (inst && !inst.isDisposed()) inst.dispose();
      toast('导出失败：' + (e && e.message ? e.message : '未知错误'), 'error');
    }
  }

  function exportChartPNG(key, W, H, fit) {
    var base = state.chartSize[key] || {};
    exportOptionPNG(state.chartOptions[key], base.w || 662, base.h || 338, W, H, fit, EXPORT_TITLE[key]);
  }

  window.DCChartExport = exportOptionPNG;

  var EXPORT_SIZE_KEY = 'dc.export.size.v1';

  function rememberedExportSize() {
    try {
      var raw = window.localStorage.getItem(EXPORT_SIZE_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && o.w >= 240 && o.h >= 240) return { w: Math.round(o.w), h: Math.round(o.h), fit: !!o.fit };
      }
    } catch (e) { }
    return { w: 1080, h: 1350, fit: false };
  }

  function rememberExportSize(w, h, fit) {
    try { window.localStorage.setItem(EXPORT_SIZE_KEY, JSON.stringify({ w: w, h: h, fit: !!fit })); } catch (e) { }
  }

  function readExportSize() {
    var wEl = $doc('#dcExportW'), hEl = $doc('#dcExportH'), fitEl = $doc('#dcExportFit');
    var w = Math.round(Number(wEl && wEl.value) || 0);
    var h = Math.round(Number(hEl && hEl.value) || 0);
    return {
      w: Math.min(6000, Math.max(240, w || 1080)),
      h: Math.min(6000, Math.max(240, h || 1350)),
      fit: !!(fitEl && fitEl.checked)
    };
  }

  function syncExportPresets(w, h) {
    var group = $doc('#dcExportPresets');
    if (!group) return;
    var btns = group.querySelectorAll('button[data-dc-size]');
    var want = w + 'x' + h;
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('is-active', btns[i].getAttribute('data-dc-size') === want);
  }

  function downloadChart(key) {
    var s = chartSizes[key] || state.chartSize[key];
    if (!s || !s.w || !s.h) { toast('图表尚未渲染，请先完成测算', 'warn'); return; }
    exportChartPNG(key, Math.round(s.w), Math.round(s.h), false);
  }

  function openExport(key) {
    if (!state.chartOptions[key]) { toast('图表尚未渲染，请先完成测算', 'warn'); return; }
    var modal = $doc('#dcExportModal');
    if (!modal) return;
    state.exportKey = key;
    var title = $doc('#dcExportTitle');
    if (title) title.textContent = '导出「' + (EXPORT_TITLE[key] || '图表') + '」';
    var remembered = rememberedExportSize();
    var cur = chartSizes[key] || state.chartSize[key] || {};
    var w = Math.round(cur.w || remembered.w);
    var h = Math.round(cur.h || remembered.h);
    var wEl = $doc('#dcExportW'), hEl = $doc('#dcExportH'), fitEl = $doc('#dcExportFit');
    if (wEl) wEl.value = w;
    if (hEl) hEl.value = h;
    if (fitEl) fitEl.checked = remembered.fit;
    syncExportPresets(w, h);
    modal.classList.add('is-open');
    if (modal.getBoundingClientRect().height > 0) {
      document.body.classList.add('dc-export-lock');
    } else {
      modal.classList.remove('is-open');
      toast('导出面板未能显示，请刷新页面后重试', 'error');
    }
  }

  function closeExport() {
    var modal = $doc('#dcExportModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    document.body.classList.remove('dc-export-lock');
  }

  function confirmExport() {
    var key = state.exportKey;
    if (!key) return;
    var size = readExportSize();
    var wEl = $doc('#dcExportW'), hEl = $doc('#dcExportH');
    if (wEl) wEl.value = size.w;
    if (hEl) hEl.value = size.h;
    syncExportPresets(size.w, size.h);
    rememberExportSize(size.w, size.h, size.fit);
    closeExport();
    exportChartPNG(key, size.w, size.h, size.fit);
  }

  function bindExport() {
    var modal = $doc('#dcExportModal');
    if (!modal) return;
    modal.addEventListener('click', function (e) {
      var t = e.target;
      if (t.closest && t.closest('[data-dc-export-close]')) { closeExport(); return; }
      var preset = t.closest ? t.closest('button[data-dc-size]') : null;
      if (!preset) return;
      var parts = String(preset.getAttribute('data-dc-size')).split('x');
      var w = Math.round(Number(parts[0]) || 0), h = Math.round(Number(parts[1]) || 0);
      if (!w || !h) return;
      var wEl = $doc('#dcExportW'), hEl = $doc('#dcExportH');
      if (wEl) wEl.value = w;
      if (hEl) hEl.value = h;
      syncExportPresets(w, h);
    });
    var confirmBtn = $doc('#dcExportConfirm');
    if (confirmBtn) confirmBtn.addEventListener('click', confirmExport);
    ['#dcExportW', '#dcExportH'].forEach(function (sel) {
      var el = $doc(sel);
      if (!el) return;
      el.addEventListener('input', function () {
        var size = readExportSize();
        syncExportPresets(size.w, size.h);
      });
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); confirmExport(); }
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal.classList.contains('is-open')) closeExport();
    });
  }

  function renderCharts(r) {
    if (!window.echarts || !r) return;
    if (state.tab === 'overview') { drawChart1(r); drawChart2(r); }
    else if (state.tab === 'charts') { drawChart3(r); drawChart4(r); renderAnalysisStats(r); }
  }

  function startIndex(r) {
    var d = r.detail;
    for (var i = 0; i < d.length; i++) if (d[i].date >= r.params.startSerial) return i;
    return 0;
  }

  function rangeBounds(r, range) {
    var start = startIndex(r), end = r.detail.length - 1;
    if (end < 0) return { start: 0, end: 0 };
    if (range !== 'all') {
      var days = RANGE_DAYS[String(range)] || 365;
      var threshold = r.detail[end].date - days;
      while (start < end && r.detail[start].date < threshold) start++;
    }
    return { start: start, end: end };
  }

  function sampleIndexes(bounds, maxPoints) {
    var out = [];
    var span = Math.max(0, bounds.end - bounds.start + 1);
    var step = Math.max(1, Math.ceil(span / maxPoints));
    for (var i = bounds.start; i <= bounds.end; i += step) out.push(i);
    if (out[out.length - 1] !== bounds.end) out.push(bounds.end);
    return out;
  }

  function rangeText(r, bounds, range) {
    return (RANGE_LABEL[String(range)] || '全部区间') + ' · ' +
      DCModel.serialToText(r.detail[bounds.start].date) + ' ~ ' + DCModel.serialToText(r.detail[bounds.end].date);
  }

  function zoomComponents(height) {
    return [
      { type: 'inside', xAxisIndex: 0, filterMode: 'none', zoomOnMouseWheel: true, moveOnMouseMove: true, moveOnMouseWheel: false },
      { type: 'slider', xAxisIndex: 0, filterMode: 'none', height: height || 16, bottom: 7, borderColor: 'transparent', backgroundColor: '#f5f7fa', fillerColor: 'rgba(18,104,232,.12)', handleStyle: { color: '#8aa9d3' }, moveHandleStyle: { color: '#a7b8ce' }, textStyle: { fontSize: 9, color: '#8a97a9' }, brushSelect: false }
    ];
  }

  function drawChart1(r) {
    var bounds = rangeBounds(r, state.overviewRange);
    var indexes = sampleIndexes(bounds, 850);
    var xs = [], inv = [], val = [];
    indexes.forEach(function (i) {
      var row = r.detail[i];
      xs.push(DCModel.serialToText(row.date));
      inv.push(+row.cumInvest.toFixed(2));
      val.push(+row.value.toFixed(2));
    });
    setText('#dcChart1Sub', rangeText(r, bounds, state.overviewRange) + ' · 滚轮或底部滑块缩放');
    putChart('c1', '#dcChart1', {
      animationDuration: 280,
      grid: { left: 62, right: 22, top: 35, bottom: 59 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: '#b6c4d8' } }, valueFormatter: function (v) { return Number(v).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' 元'; } },
      legend: { data: ['累计投入', '持仓市值'], top: 0, left: 2, itemWidth: 15, itemHeight: 7, textStyle: { fontSize: 10, color: '#637189' } },
      dataZoom: zoomComponents(15),
      xAxis: { type: 'category', data: xs, boundaryGap: false, axisLabel: { fontSize: 10, color: '#8290a5', hideOverlap: true }, axisLine: { lineStyle: { color: '#dfe6ef' } }, axisTick: { show: false } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10, color: '#8290a5', formatter: function (v) { return Math.abs(v) >= 10000 ? (v / 10000).toFixed(v >= 100000 ? 0 : 1) + '万' : v; } }, splitLine: SPLIT_LINE },
      series: [
        { name: '累计投入', type: 'line', smooth: .15, showSymbol: false, data: inv, lineStyle: { width: 1.8, color: '#9aa8ba' }, itemStyle: { color: '#9aa8ba' }, areaStyle: { opacity: .045, color: '#9aa8ba' } },
        { name: '持仓市值', type: 'line', smooth: .15, showSymbol: false, data: val, lineStyle: { width: 2.4, color: '#1268e8' }, itemStyle: { color: '#1268e8' }, areaStyle: { opacity: .1, color: '#1268e8' } }
      ]
    });
  }

  function drawChart2(r) {
    var names = r.modes.map(function (m) { return m.name; });
    var base = +(r.oneTime.returnPct * 100).toFixed(2);
    var data = r.modes.map(function (m) {
      var v = +(m.returnPct * 100).toFixed(2);
      return { value: v, itemStyle: { color: v < 0 ? '#2f9e6f' : (m.isCurrent ? '#d75555' : '#e8a9a9'), borderRadius: [0, 4, 4, 0] } };
    });
    putChart('c2', '#dcChart2', {
      animationDuration: 280,
      grid: { left: 116, right: 58, top: 22, bottom: 39 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: function (items) { var p = items[0]; return p.name + '<br>累计收益率：<b>' + p.value + '%</b>'; } },
      xAxis: { type: 'value', axisLabel: { fontSize: 10, color: '#8290a5', formatter: '{value}%' }, splitLine: SPLIT_LINE },
      yAxis: { type: 'category', inverse: true, data: names, axisLabel: { fontSize: 10, color: '#536176', margin: 10 }, axisLine: { show: false }, axisTick: { show: false } },
      series: [{
        name: '累计收益率', type: 'bar', barWidth: 15, data: data,
        label: { show: true, position: 'right', fontSize: 9, color: '#44526a', formatter: '{c}%' },
        markLine: { silent: true, symbol: 'none', lineStyle: { color: '#b07a18', type: 'dashed', width: 1.3 }, label: { formatter: '一次性 ' + base.toFixed(2) + '%', position: 'insideEndTop', fontSize: 9, color: '#9a6700' }, data: [{ xAxis: base }] }
      }]
    });
  }

  function drawChart3(r) {
    var bounds = rangeBounds(r, state.analysisRange);
    var indexes = sampleIndexes(bounds, 950);
    var cs = r.summary.closeStart || 0;
    var xs = [], ret = [], one = [], px = [];
    indexes.forEach(function (i) {
      var row = r.detail[i];
      xs.push(DCModel.serialToText(row.date));
      ret.push(row.cumInvest > 0 ? +((row.value / row.cumInvest - 1) * 100).toFixed(2) : null);
      one.push(row.close != null && cs ? +((row.close / cs - 1) * 100).toFixed(2) : null);
      px.push(row.close != null ? +row.close.toFixed(3) : null);
    });
    setText('#dcChart3Sub', rangeText(r, bounds, state.analysisRange) + ' · 持仓成本口径，支持缩放');
    putChart('c3', '#dcChart3', {
      animationDuration: 280,
      grid: { left: 60, right: 66, top: 39, bottom: 61 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#c0ccdb' }, crossStyle: { color: '#c0ccdb' } }, valueFormatter: function (v) { return v == null ? '—' : Number(v).toFixed(2); } },
      legend: { data: ['定投累计收益率', '一次性投入收益率', '指数收盘价'], top: 0, left: 2, itemWidth: 16, itemHeight: 7, textStyle: { fontSize: 10, color: '#637189' } },
      dataZoom: zoomComponents(17),
      xAxis: { type: 'category', data: xs, boundaryGap: false, axisLabel: { fontSize: 10, color: '#8290a5', hideOverlap: true }, axisLine: { lineStyle: { color: '#dfe6ef' } }, axisTick: { show: false } },
      yAxis: [
        { type: 'value', name: '收益率', nameTextStyle: { fontSize: 10, color: '#8290a5' }, axisLabel: { fontSize: 10, color: '#8290a5', formatter: '{value}%' }, splitLine: SPLIT_LINE },
        { type: 'value', name: '指数点位', nameTextStyle: { fontSize: 10, color: '#a0acbd' }, axisLabel: { fontSize: 10, color: '#a0acbd' }, splitLine: { show: false }, scale: true }
      ],
      series: [
        { name: '定投累计收益率', type: 'line', smooth: .12, showSymbol: false, data: ret, connectNulls: true, lineStyle: { width: 2.4, color: '#1268e8' }, itemStyle: { color: '#1268e8' }, areaStyle: { opacity: .09, color: '#1268e8' }, markLine: { silent: true, symbol: 'none', lineStyle: { color: '#c8d1df', type: 'dashed' }, label: { show: false }, data: [{ yAxis: 0 }] } },
        { name: '一次性投入收益率', type: 'line', smooth: .12, showSymbol: false, data: one, connectNulls: true, lineStyle: { width: 1.6, color: '#b07a18', type: 'dashed' }, itemStyle: { color: '#b07a18' } },
        { name: '指数收盘价', type: 'line', smooth: .12, showSymbol: false, yAxisIndex: 1, data: px, lineStyle: { width: 1.1, color: '#a8b5c5' }, itemStyle: { color: '#a8b5c5' } }
      ]
    });
  }

  function fullSorted(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) if (arr[i] != null) out.push(arr[i]);
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function pctOfSorted(sorted, cur) {
    var lo = 0, hi = sorted.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (sorted[mid] <= cur) lo = mid + 1; else hi = mid; }
    return sorted.length ? lo / sorted.length : null;
  }

  function rollingPct(arr, i, win) {
    var cur = arr[i];
    if (cur == null) return null;
    var cnt = 0, le = 0;
    for (var j = Math.max(0, i - win + 1); j <= i; j++) {
      var v = arr[j];
      if (v == null) continue;
      cnt++;
      if (v <= cur) le++;
    }
    return cnt ? le / cnt : null;
  }

  function drawChart4(r) {
    var data = state.data;
    var key = SIGNAL_KEY[r.params.signal];
    var arr = (data.signals || {})[key];
    var title = r.params.signal + ' · 分位口径 ' + r.params.quantileBasis;
    var bounds = rangeBounds(r, state.analysisRange);
    if (!Array.isArray(arr)) {
      setText('#dcChart4Sub', title + ' · 暂无数据，请在数据源配置并刷新');
      putChart('c4', '#dcChart4', { title: { text: '暂无外部信号数据', left: 'center', top: 'middle', textStyle: { fontSize: 12, color: '#93a0b3', fontWeight: 400 } }, series: [] });
      return;
    }
    var indexes = sampleIndexes(bounds, 850);
    var win = BASIS_WIN[r.params.quantileBasis] || 0;
    var sorted = win ? null : fullSorted(arr);
    var xs = [], vals = [], pcts = [];
    indexes.forEach(function (i) {
      var v = arr[i];
      var q = v == null ? null : (win ? rollingPct(arr, i, win) : pctOfSorted(sorted, v));
      xs.push(DCModel.serialToText(data.dates[i]));
      vals.push(v == null ? null : +Number(v).toFixed(3));
      pcts.push(q == null ? null : +(q * 100).toFixed(1));
    });
    var lastVal = null, lastPct = null;
    for (var j = bounds.end; j >= bounds.start; j--) {
      if (arr[j] != null) {
        lastVal = arr[j];
        lastPct = win ? rollingPct(arr, j, win) : pctOfSorted(sorted, arr[j]);
        break;
      }
    }
    setText('#dcChart4Sub', rangeText(r, bounds, state.analysisRange) + ' · 最新 ' + (lastVal == null ? '—' : Number(lastVal).toFixed(2)) +
      ' / 分位 ' + (lastPct == null ? '—' : (lastPct * 100).toFixed(1) + '%') + (win ? ' · 滚动 ' + win + ' 日' : ' · 全样本'));
    putChart('c4', '#dcChart4', {
      animationDuration: 280,
      grid: { left: 55, right: 58, top: 38, bottom: 58 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: '#bdc9d8' } } },
      legend: { data: [r.params.signal, '历史分位'], top: 0, left: 2, itemWidth: 15, itemHeight: 7, textStyle: { fontSize: 10, color: '#637189' } },
      dataZoom: zoomComponents(15),
      xAxis: { type: 'category', data: xs, boundaryGap: false, axisLabel: { fontSize: 10, color: '#8290a5', hideOverlap: true }, axisLine: { lineStyle: { color: '#dfe6ef' } }, axisTick: { show: false } },
      yAxis: [
        { type: 'value', name: r.params.signal, nameTextStyle: { fontSize: 10, color: '#8290a5' }, axisLabel: AXIS_LABEL, splitLine: SPLIT_LINE, scale: true },
        { type: 'value', name: '分位', nameTextStyle: { fontSize: 10, color: '#a0acbd' }, min: 0, max: 100, axisLabel: { fontSize: 10, color: '#a0acbd', formatter: '{value}%' }, splitLine: { show: false } }
      ],
      series: [
        { name: r.params.signal, type: 'line', smooth: .12, showSymbol: false, data: vals, connectNulls: true, lineStyle: { width: 2.1, color: '#1268e8' }, itemStyle: { color: '#1268e8' }, areaStyle: { opacity: .07, color: '#1268e8' } },
        { name: '历史分位', type: 'line', smooth: .12, showSymbol: false, yAxisIndex: 1, data: pcts, connectNulls: true, lineStyle: { width: 1.3, color: '#8796aa', type: 'dashed' }, itemStyle: { color: '#8796aa' }, markLine: { silent: true, symbol: 'none', lineStyle: { color: '#d6a34a', type: 'dotted', width: 1.1 }, label: { fontSize: 9, color: '#9a6700' }, data: [{ yAxis: 20, label: { formatter: '低位 20%' } }, { yAxis: 80, label: { formatter: '高位 80%' } }] } }
      ]
    });
  }

  function renderAnalysisStats(r) {
    var bounds = rangeBounds(r, state.analysisRange);
    var rets = [], buyCount = 0, below = 0;
    for (var i = bounds.start; i <= bounds.end; i++) {
      var row = r.detail[i];
      if (!row || row.close == null) continue;
      if (row.c) buyCount++;
      if (row.cumInvest > 0) {
        var ret = row.value / row.cumInvest - 1;
        rets.push({ value: ret, date: row.date });
        if (ret < 0) below++;
      }
    }
    var latest = r.detail[bounds.end];
    var latestRet = latest && latest.cumInvest > 0 ? latest.value / latest.cumInvest - 1 : 0;
    var peak = null, trough = null;
    rets.forEach(function (d) {
      if (!peak || d.value > peak.value) peak = d;
      if (!trough || d.value < trough.value) trough = d;
    });
    var maxLoss = trough ? Math.min(0, trough.value) : 0;
    var stats = [
      ['期末持仓收益', signedPct(latestRet), tone(latestRet)],
      ['区间收益峰值', peak ? signedPct(peak.value) : '—', peak ? tone(peak.value) : ''],
      ['区间最大浮亏', fmtPct(maxLoss), maxLoss < 0 ? 'dc-neg' : 'dc-pos'],
      ['区间扣款次数', fmtInt(buyCount) + ' 期', '']
    ];
    $('#dcAnalysisStats').innerHTML = stats.map(function (s) {
      return '<div class="dc-analysis-stat"><span>' + s[0] + '</span><b class="' + s[2] + '">' + s[1] + '</b></div>';
    }).join('');
    var belowPct = rets.length ? below / rets.length : 0;
    var insight = '<p><b>收益路径：</b>当前区间期末持仓收益为 ' + fmtPct(latestRet) + '，持仓收益额为 ' + fmtMoney(latest ? latest.value - latest.cumInvest : 0) + ' 元。</p>';
    insight += '<p><b>波动观察：</b>' + (peak && trough ? '收益峰值出现在 ' + DCModel.serialToText(peak.date) + '（' + fmtPct(peak.value) + '），最低值出现在 ' + DCModel.serialToText(trough.date) + '（' + fmtPct(trough.value) + '）。' : '当前区间样本不足。') + '</p>';
    insight += '<p><b>成本口径：</b>区间内 ' + fmtPct(belowPct, 1) + ' 的交易日处于浮亏状态；“最大浮亏”是当前持仓成本口径的最低累计收益，并非专业组合净值最大回撤。</p>';
    $('#dcInsightText').innerHTML = insight;
    setText('#dcAnalysisLead', rangeText(r, bounds, state.analysisRange) + ' · 同一时间轴核验买入成本、市场行情与估值信号');
  }

  async function loadData() {
    var res = await fetch('/atelier/datacenter-data.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('数据加载失败 HTTP ' + res.status);
    state.data = await res.json();
    var last = state.data.dates.length - 1;
    while (last >= 0 && state.data.close[last] == null) last--;
    state.defaultEnd = state.data.dates[last];
    var meta = state.data.meta || {};
    state.indexCode = meta.index || state.indexCode || '';
    state.indexName = meta.indexName || '';
    state.dataProvider = meta.provider === 'wind' ? 'wind' : (meta.provider === 'excel' ? 'excel' : 'ifind');
    // Excel 导入的快照不代表在线取数来源，保留用户此前选的数据源按钮状态
    if (state.dataProvider !== 'excel') state.provider = state.dataProvider;
    applyProviderUI();
  }

  function bindEvents() {
    $('#dcRun').onclick = run;
    $('#dcRunTop').onclick = run;
    var deb = null;
    function auto() { clearTimeout(deb); deb = setTimeout(run, 180); }
    ['#dcCycle', '#dcAmount', '#dcMode', '#dcStart', '#dcEnd', '#dcRefWindow', '#dcMaxMult', '#dcQuantWindow', '#dcSignal', '#dcBasis'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.addEventListener('change', auto);
    });
    $('#dcReset').onclick = function () { resetForm(); run(); };
    $('#dcRefresh').onclick = refreshData;
    $('#dcDsSave').onclick = saveSettings;
    $('#dcDsTest').onclick = testConnection;
    var importBtn = $('#dcImportBtn');
    if (importBtn) importBtn.onclick = importExcel;
    var importFile = $('#dcImportFile');
    if (importFile) {
      importFile.addEventListener('change', function () {
        var pick = importFile.closest('.dc-import-pick');
        var tip = pick ? pick.querySelector('span') : null;
        var name = importFile.files && importFile.files.length ? importFile.files[0].name : '';
        if (tip) tip.textContent = name || '选择 .xlsx 文件';
        if (pick) pick.classList.toggle('has-file', Boolean(name));
      });
    }
    var pick = $('#dcIndexPick');
    if (pick) pick.addEventListener('change', function () { switchSnapshot(this.value); });
    var snapList = $('#dcSnapList');
    if (snapList) {
      snapList.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-snap-action]') : null;
        if (!btn) return;
        var item = btn.closest('.dc-snap-item');
        var code = item ? item.getAttribute('data-code') : '';
        if (btn.getAttribute('data-snap-action') === 'delete') removeSnapshot(code);
        else switchSnapshot(code);
      });
    }
    bindProvider();

    var tabs = root.querySelectorAll('#dcTabs .dc-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () { activateTab(this.getAttribute('data-dc-tab')); });
    }

    root.addEventListener('click', function (e) {
      var gotoBtn = e.target.closest ? e.target.closest('[data-dc-goto]') : null;
      if (gotoBtn) { activateTab(gotoBtn.getAttribute('data-dc-goto')); return; }
      var exportBtn = e.target.closest ? e.target.closest('[data-dc-export]') : null;
      if (exportBtn) { downloadChart(exportBtn.getAttribute('data-dc-export')); return; }
      var presetBtn = e.target.closest ? e.target.closest('[data-dc-preset]') : null;
      if (presetBtn) openExport(presetBtn.getAttribute('data-dc-preset'));
    });

    var sizeTimer = null;
    function sizeKey(el) {
      if (!el || !el.getAttribute) return '';
      return el.getAttribute('data-dc-size-w') || el.getAttribute('data-dc-size-h') || '';
    }
    root.addEventListener('input', function (e) {
      var key = sizeKey(e.target);
      if (!key) return;
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(function () { previewSize(key); }, 380);
    });
    root.addEventListener('change', function (e) {
      var key = sizeKey(e.target);
      if (!key) return;
      clearTimeout(sizeTimer);
      commitSize(key);
    });
    root.addEventListener('keydown', function (e) {
      var key = sizeKey(e.target);
      if (!key || e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(sizeTimer);
      commitSize(key, true);
    });
    root.addEventListener('focusin', function (e) {
      if (!sizeKey(e.target)) return;
      try { e.target.select(); } catch (err) { }
    });
    bindExport();

    var toggle = $('#dcParamToggle');
    toggle.addEventListener('click', function () {
      var panel = $('#dcParams');
      var collapsed = panel.classList.toggle('is-collapsed');
      setText('#dcParamToggleText', collapsed ? '展开' : '收起');
      toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      window.requestAnimationFrame(resizeCharts);
    });

    ['#dcOverviewRange', '#dcAnalysisRange'].forEach(function (sel) {
      var group = $(sel);
      group.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('button[data-dc-range]') : null;
        if (!btn || !state.result) return;
        var range = btn.getAttribute('data-dc-range');
        if (sel === '#dcOverviewRange') state.overviewRange = range;
        else state.analysisRange = range;
        var buttons = group.querySelectorAll('button[data-dc-range]');
        for (var i = 0; i < buttons.length; i++) buttons[i].classList.toggle('is-active', buttons[i] === btn);
        if (sel === '#dcOverviewRange') drawChart1(state.result);
        else { drawChart3(state.result); drawChart4(state.result); renderAnalysisStats(state.result); }
      });
    });

    var tools = $('#dcDetailTools');
    var searchTimer = null;
    tools.addEventListener('input', function (e) {
      if (e.target.id !== 'dcDetailSearch') return;
      state.detailQuery = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.page = 1;
        if (state.result) renderDetail(state.result);
      }, 130);
    });
    tools.addEventListener('change', function (e) {
      var id = e.target.id;
      if (id === 'dcDetailStart') state.detailStart = e.target.value;
      else if (id === 'dcDetailEnd') state.detailEnd = e.target.value;
      else if (id === 'dcDetailSort') state.detailSort = e.target.value;
      else if (id === 'dcOnlyBuy') state.onlyBuy = e.target.checked;
      else return;
      state.page = 1;
      if (state.result) renderDetail(state.result);
    });
    tools.addEventListener('click', function (e) {
      if (e.target.id === 'dcDetailReset') resetDetailFilters();
      else if (e.target.id === 'dcDetailExport') exportDetail();
    });

    var pager = $('#dcPager');
    function pageCount() {
      var rows = detailRows(state.result);
      var size = state.pageSize === 'all' ? (rows.length || 1) : Number(state.pageSize) || 200;
      return Math.max(1, Math.ceil(rows.length / size));
    }
    function jumpPage() {
      var input = $('#dcPageJump');
      if (!input) return;
      state.page = Math.max(1, Math.min(pageCount(), Number(input.value) || 1));
      renderDetail(state.result);
    }
    pager.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button[data-page]') : null;
      if (!btn || btn.disabled || !state.result) return;
      var pages = pageCount();
      var act = btn.getAttribute('data-page');
      if (act === 'first') state.page = 1;
      else if (act === 'prev') state.page -= 1;
      else if (act === 'next') state.page += 1;
      else if (act === 'last') state.page = pages;
      else if (act === 'jump') { jumpPage(); return; }
      state.page = Math.max(1, Math.min(pages, state.page));
      renderDetail(state.result);
    });
    pager.addEventListener('change', function (e) {
      if (e.target.id === 'dcPageSize') {
        var v = e.target.value;
        state.pageSize = v === 'all' ? 'all' : Number(v) || 200;
        state.page = 1;
        if (state.result) renderDetail(state.result);
      } else if (e.target.id === 'dcPageJump') jumpPage();
    });
    pager.addEventListener('keydown', function (e) {
      if (e.target.id === 'dcPageJump' && e.key === 'Enter') { e.preventDefault(); jumpPage(); }
    });

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeCharts, 80);
    });
  }

  function fromTag(from) {
    return ({ settings: '界面', env: '环境变量', skill: '技能包', cache: '缓存', default: '默认值' })[from] || '未配置';
  }

  function signalStatText(st) {
    var map = st.signalStats || {};
    var parts = SIGNAL_ORDER.map(function (k) {
      var s = map[k];
      if (!s) return '';
      return s.label + ' ' + (s.count ? fmtInt(s.count) : '未取到');
    }).filter(Boolean);
    return parts.length ? parts.join(' · ') : '尚未取到外部信号';
  }

  function renderSignalInfo(st) {
    var el = $('#dcSignalInfo');
    if (!el) return;
    var sup = st.signalSupport || {};
    var rows = SIGNAL_ORDER.map(function (k) {
      var s = sup[k];
      if (!s) return '';
      var badge = s.mode === '日期序列' ? 'ok' : (s.mode === '停用' ? 'off' : 'warn');
      var args = (s.params && s.params.length)
        ? 'indiparams = [' + s.params.map(function (p) { return '"' + p + '"'; }).join(', ') + ']（首位为日期槽）'
        : 'indiparams = []（无参数指标）';
      return '<div class="dc-sig-row"><div class="dc-sig-name">' + esc(s.label) + '</div>' +
        '<div class="dc-sig-code">' + esc(s.indicator || '（留空）') + '</div>' +
        '<div class="dc-sig-args">' + esc(args) + '</div><span class="dc-sig-badge ' + badge + '">' + esc(s.mode) + '</span>' +
        (s.note ? '<div class="dc-sig-note">' + esc(s.note) + '</div>' : '') + '</div>';
    }).join('');
    el.innerHTML = '<div class="dc-sig-head">取数方式（服务端实际请求的指标与参数）</div>' + rows;
  }

  function renderStatus(st) {
    var el = $('#dcDsState');
    if (!el || !st) return;
    // 侧栏与页脚展示快照里实际保存的指数，而不是待保存的配置值
    state.indexCode = st.dataIndexCode || st.indexCode || state.indexCode;
    state.indexName = st.dataIndexName || state.indexName;
    state.provider = st.provider === 'wind' ? 'wind' : 'ifind';
    state.dataProvider = st.dataProvider === 'wind' ? 'wind' : (st.dataProvider === 'excel' ? 'excel' : 'ifind');
    applyProviderUI();
    function fill(sel, value) {
      var input = $(sel);
      if (input && document.activeElement !== input) input.value = value == null ? '' : value;
    }
    fill('#dcDsBase', st.baseUrl);
    fill('#dcDsIndex', st.indexCode);
    fill('#dcDsClose', st.closeIndicator);
    fill('#dcWindUrl', st.windUrl);
    var ta = $('#dcDsSignalQueries');
    if (ta && document.activeElement !== ta && typeof st.signalText === 'string') ta.value = st.signalText;
    var access = $('#dcDsAccess');
    if (access) access.placeholder = st.accessTokenMasked ? '已保存 ' + st.accessTokenMasked + '（留空不修改）' : '未配置，请粘贴 access_token';
    var refresh = $('#dcDsRefresh');
    if (refresh) refresh.placeholder = st.refreshTokenMasked ? '已保存 ' + st.refreshTokenMasked + '（留空不修改）' : '未配置，请粘贴 refresh_token';
    var wkey = $('#dcWindKey');
    if (wkey) wkey.placeholder = st.windKeySet ? '已保存 ' + st.windKeyMasked + '（留空不修改）' : '未配置，请粘贴 Wind MCP 的 API Key';
    setText('#dcDsSignalStat', signalStatText(st));
    renderSignalInfo(st);
    var last = st.dataLastDate ? DCModel.serialToText(st.dataLastDate) + '（收盘 ' + fmtMoney(st.dataLastClose) + '，共 ' + fmtInt(st.rows) + ' 行）' : '暂无快照数据';
    if (st.dataProvider === 'excel') {
      el.className = 'dc-ds-state ok';
      el.textContent = '当前快照：Excel 导入' + (st.importFileName ? '（' + st.importFileName + '）' : '');
    } else {
      el.className = 'dc-ds-state ' + (st.canRefresh ? 'ok' : 'warn');
      el.textContent = st.canRefresh
        ? (st.providerLabel || 'iFinD') + ' 已配置 · 可一键刷新'
        : (st.providerLabel || 'iFinD') + ' 未配置';
    }
    var importTip = $('#dcImportTip');
    if (importTip) {
      importTip.textContent = st.dataProvider === 'excel'
        ? '当前快照来自 Excel 导入：' + (st.importFileName || '—') + ' ｜ 交易日历：' + (st.importCalendar || '—')
        : '当前快照来自 ' + (st.dataProviderLabel || 'iFinD') + '；上传 Excel 会按表内指数代码写入该指数自己的快照，不同指数互不覆盖。';
    }
    var windTip = $('#dcWindTip');
    if (windTip) {
      windTip.textContent = '服务地址：' + (st.windUrl || '—') +
        ' ｜ API Key：' + (st.windKeyMasked || '未配置') +
        ' ｜ 当前快照来源：' + (st.dataProviderLabel || 'iFinD') +
        ' ｜ 切换来源后点「刷新行情」会整段重建并自动备份旧快照；Wind 只提供收盘价，估值信号沿用上一份快照。';
    }
    var tip = $('#dcDsTip');
    if (tip) {
      var snap = st.dataIndexCode
        ? (st.dataIndexName ? st.dataIndexName + '（' + st.dataIndexCode + '）' : st.dataIndexCode) + '，末日：' + last
        : '暂无快照数据';
      var lines = ['Base URL：' + (st.baseUrl || '—') + '（来源 ' + fromTag(st.baseFrom) + '）',
        'access_token：' + (st.accessTokenMasked || '未配置') + (st.accessTokenMasked ? '（来源 ' + fromTag(st.accessFrom) + '）' : ''),
        'refresh_token：' + (st.refreshTokenMasked || '未配置') + (st.refreshTokenMasked ? '（来源 ' + fromTag(st.refreshFrom) + '）' : ''),
        '技能包：' + (st.skillDir || '未找到'), '快照指数：' + snap];
      var head = '按 iFinD 官方数据 API 规范配置：令牌只保存在本机 settings.json，页面与日志仅显示脱敏值；access_token 过期时自动用 refresh_token 换新。';
      if (st.needRebuild) head += '当前快照与所选取数来源或指数不一致，点「刷新行情」会尝试整段重建（账号权限不足时会保留原快照）。';
      if (st.partial) head += '当前快照受 iFinD 账号权限限制，只覆盖最近一段历史；更换有全历史权限的 access_token 后点「刷新行情」可补齐全历史。';
      tip.innerHTML = esc(head) + '<br>' + esc(lines.join(' ｜ '));
    }
  }

  async function loadStatus() {
    try {
      var res = await fetch('/api/datacenter/status', { cache: 'no-store' });
      var data = await res.json().catch(function () { return {}; });
      if (res.ok && data.status) renderStatus(data.status);
    } catch (e) {}
  }

  function snapshotLabel(s) {
    var name = s && (s.name || s.code) ? (s.name || s.code) : '—';
    return name + (s && s.code ? '（' + s.code + '）' : '');
  }

  function renderSnapshots(list) {
    var items = Array.isArray(list) ? list : [];
    var active = null;
    for (var i = 0; i < items.length; i++) { if (items[i].active) { active = items[i]; break; } }
    setText('#dcSnapCount', items.length
      ? items.length + ' 个指数 · 当前 ' + (active ? (active.name || active.code) : '—')
      : '暂无本地快照');

    var pick = $('#dcIndexPick');
    if (pick) {
      pick.innerHTML = items.map(function (s) {
        var text = snapshotLabel(s) + (s.lastDate ? ' · ' + s.lastDate : '');
        return '<option value="' + esc(s.code) + '"' + (s.active ? ' selected' : '') + '>' + esc(text) + '</option>';
      }).join('');
      pick.disabled = items.length === 0;
    }

    var box = $('#dcSnapList');
    if (!box) return;
    if (!items.length) {
      box.innerHTML = '<p class="dc-snap-empty">还没有任何指数快照，请先上传该指数的测算 Excel，或配置数据源后点「刷新行情」。</p>';
      return;
    }
    box.innerHTML = items.map(function (s) {
      var meta = [];
      if (s.rows) meta.push(fmtInt(s.rows) + ' 行');
      if (s.lastDate) meta.push('末日 ' + s.lastDate);
      if (s.lastClose != null) meta.push('收盘 ' + fmtMoney(s.lastClose));
      if (s.fileName) meta.push(s.fileName);
      var badge = s.provider === 'excel' ? 'Excel' : (s.provider === 'wind' ? 'Wind' : 'iFinD');
      return '<div class="dc-snap-item' + (s.active ? ' is-active' : '') + '" data-code="' + esc(s.code) + '">' +
        '<div class="dc-snap-main"><b>' + esc(s.name || s.code) + '</b><span class="dc-snap-code">' + esc(s.code) + '</span>' +
        (s.active ? '<span class="dc-snap-flag">当前</span>' : '') +
        '<span class="dc-snap-badge">' + esc(badge) + '</span></div>' +
        '<div class="dc-snap-meta">' + esc(meta.join(' ｜ ')) + '</div>' +
        '<div class="dc-snap-ops">' +
        (s.active
          ? '<span class="dc-snap-tip">正在测算</span>'
          : '<button class="dc-btn dc-btn-mini" type="button" data-snap-action="switch">切换测算</button>' +
            '<button class="dc-btn dc-btn-mini dc-btn-danger" type="button" data-snap-action="delete">删除</button>') +
        '</div></div>';
    }).join('');
  }

  async function loadSnapshots() {
    try {
      var res = await fetch('/api/datacenter/snapshots', { cache: 'no-store' });
      var data = await res.json().catch(function () { return {}; });
      if (res.ok && Array.isArray(data.snapshots)) renderSnapshots(data.snapshots);
    } catch (e) {}
  }

  async function switchSnapshot(code) {
    var target = String(code || '').trim();
    if (!target) return;
    try {
      toast('正在切换到 ' + target + ' …', 'info');
      var res = await fetch('/api/datacenter/snapshots/active', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: target })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
      if (data.status) renderStatus(data.status);
      if (Array.isArray(data.snapshots)) renderSnapshots(data.snapshots);
      await loadData();
      resetForm();
      run();
      loadSnapshots();
      toast(data.message || ('已切换到 ' + target), 'success');
    } catch (e) {
      toast('切换失败：' + e.message, 'error');
      loadSnapshots();
    }
  }

  async function removeSnapshot(code) {
    var target = String(code || '').trim();
    if (!target) return;
    if (!window.confirm('确定删除 ' + target + ' 的本地快照吗？删除后需要重新上传该指数的 Excel 才能恢复。')) return;
    try {
      var res = await fetch('/api/datacenter/snapshots/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: target })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
      if (Array.isArray(data.snapshots)) renderSnapshots(data.snapshots);
      toast(data.message || ('已删除 ' + target), 'success');
    } catch (e) { toast('删除失败：' + e.message, 'error'); }
  }

  async function saveSettings() {
    var payload = {
      dcProvider: state.provider,
      ifindApiBaseUrl: $('#dcDsBase').value.trim(),
      ifindIndexCode: $('#dcDsIndex').value.trim(),
      ifindCloseIndicator: $('#dcDsClose').value.trim(),
      ifindSignalIndicators: $('#dcDsSignalQueries').value
    };
    var at = $('#dcDsAccess'), rt = $('#dcDsRefresh'), wk = $('#dcWindKey');
    if (at.value.trim()) payload.ifindAccessToken = at.value.trim();
    if (rt.value.trim()) payload.ifindRefreshToken = rt.value.trim();
    if (state.provider === 'wind') {
      payload.windMcpUrl = ($('#dcWindUrl').value || '').trim();
      if (wk && wk.value.trim()) payload.windMcpKey = wk.value.trim();
    }
    try {
      var res = await fetch('/api/datacenter/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
      at.value = '';
      rt.value = '';
      if (wk) wk.value = '';
      renderStatus(data.status);
      if (data.status && data.status.needRebuild) {
        toast('配置已保存；点「刷新行情」将按 ' + ($('#dcDsIndex').value.trim() || '当前指数') + ' 用 ' + providerLabel() + ' 全历史重建快照', 'warn');
      } else {
        toast('数据源设置已保存', 'success');
      }
    } catch (e) { toast('保存失败：' + e.message, 'error'); }
  }

  async function testConnection() {
    var btn = $('#dcDsTest');
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '测试中…';
    try {
      var res = await fetch('/api/datacenter/test', { method: 'POST' });
      var data = await res.json().catch(function () { return {}; });
      if (data.status) renderStatus(data.status);
      if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
      var s = (data.test && data.test.sample) || {};
      if (data.test && data.test.provider === 'wind') {
        toast('Wind MCP 连接成功：' + (s.code || '') + ' 近三个月取到 ' + fmtInt(s.rows) + ' 条，最新 ' +
          (s.lastDate || '—') + ' 收盘 ' + fmtMoney(s.lastClose), 'success');
      } else {
        toast('连接成功：' + (s.code || '') + ' ' + (s.indicator || '') + ' 取到 ' + fmtInt(s.rows) + ' 条，最新 ' +
          (s.lastDate || '—') + ' 收盘 ' + fmtMoney(s.lastClose), 'success');
      }
    } catch (e) { toast('连接失败：' + e.message, 'error'); }
    finally { btn.disabled = false; btn.textContent = label || '测试连接'; }
  }

  async function refreshData() {
    var btn = $('#dcRefresh');
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '刷新中…';
    toast(state.provider === 'wind'
      ? '正在通过 Wind MCP 请求指数自成立以来的日线收盘价…'
      : '正在通过服务端请求 iFinD 收盘价与外部信号…', 'info');
    try {
      var res = await fetch('/api/datacenter/refresh', { method: 'POST' });
      var data = await res.json().catch(function () { return {}; });
      if (data.status) renderStatus(data.status);
      if (!res.ok || data.ok === false) {
        toast(data.error || ('刷新失败（HTTP ' + res.status + '）'), 'warn');
        return;
      }
      await loadData();
      // 切换指数/全量重建后，起点回到该指数首个交易日；日常增量刷新保留用户所选日期
      if (data.rebuilt) resetForm(); else syncDateBounds();
      run();
      loadSnapshots();
      toast(data.message || '数据已刷新', (data.skipped && data.skipped.length) || data.limited ? 'warn' : 'success');
    } catch (e) { toast('刷新失败：' + e.message, 'error'); }
    finally { btn.disabled = false; btn.textContent = label || '刷新行情'; }
  }

  function readBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '').replace(/^data:[^,]+,/, '')); };
      fr.onerror = function () { reject(new Error('读取文件失败')); };
      fr.readAsDataURL(file);
    });
  }

  // 上传定投测算模型 Excel：服务端解析两张表并按指数代码覆盖快照
  async function importExcel() {
    var input = $('#dcImportFile');
    var btn = $('#dcImportBtn');
    if (!input || !input.files || !input.files.length) { toast('请先选择定投测算模型 Excel 文件', 'warn'); return; }
    var file = input.files[0];
    if (!/\.xlsx$/i.test(file.name)) { toast('只支持 .xlsx；旧版 .xls 请先在 Excel 里另存为 .xlsx', 'warn'); return; }
    if (file.size > 25 * 1024 * 1024) { toast('文件超过 25MB，请确认上传的是测算模型文件', 'warn'); return; }
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '导入中…';
    try {
      var base64 = await readBase64(file);
      var res = await fetch('/api/datacenter/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, data: base64 })
      });
      var data = await res.json().catch(function () { return {}; });
      if (data.status) renderStatus(data.status);
      if (!res.ok || data.ok === false) {
        toast(data.error || ('导入失败（HTTP ' + res.status + '）'), 'error');
        return;
      }
      await loadData();
      resetForm();
      run();
      loadSnapshots();
      var msg = data.message || 'Excel 已导入';
      if (data.warnings && data.warnings.length) msg += '；注意：' + data.warnings.join('；');
      toast(msg, data.warnings && data.warnings.length ? 'warn' : 'success');
      input.value = '';
    } catch (e) {
      toast('导入失败：' + e.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = label || '导入并切换';
    }
  }

  async function load() {
    if (state.loaded || state.loading) return;
    state.loading = true;
    var box = $('#dcHeroMetrics');
    if (box) box.innerHTML = '<div class="dc-loading">正在加载定投测算数据…</div>';
    try {
      if (!window.DCModel) throw new Error('计算引擎 dc-model.js 未加载');
      if (!state.data) await loadData();
      fillSelect($('#dcMode'), DCModel.MODES, DEFAULTS.mode);
      fillSelect($('#dcSignal'), DCModel.SIGNALS, DEFAULTS.signal);
      fillSelect($('#dcBasis'), DCModel.BASES, DEFAULTS.quantileBasis);
      renderDetailTools();
      resetForm();
      bindEvents();
      loadStatus();
      loadSnapshots();
      state.loaded = true;
      run();
      activateTab('overview');
    } catch (e) {
      if (box) box.innerHTML = '<div class="dc-loading">加载失败：' + esc(e.message) + '</div>';
      toast('数据中心加载失败：' + e.message, 'error');
    } finally { state.loading = false; }
  }

  window.DC = { load: load, get loaded() { return state.loaded; } };
})();
