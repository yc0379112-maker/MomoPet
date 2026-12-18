/* 数据中心 · 定投测算计算引擎
 * 纯函数实现，忠实还原 Excel 模型（中证500定投测算模型_v4）的计算链路。
 * 浏览器挂载 window.DCModel；Node 下 module.exports。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DCModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MS = 86400000;
  var EPOCH = Date.UTC(1899, 11, 30); // Excel 1900 日期系统（序列号≥61 精确）

  var MODES = ['定额定投', '均线偏离加倍', '回撤加倍', '价值平均', '估值分位定投', '波动率加权定投', '外部分位数定投', '外部指标顺势定投'];
  var SIGNALS = ['PE(TTM)', 'PB', '风险溢价ERP', '股息率', '夏普比率'];
  var CYCLES = ['每日', '每周', '每双周', '每月'];
  var BASES = ['1年', '3年', '5年', '10年', '成立以来'];

  var SIGNAL_KEY = { 'PE(TTM)': 'pe', 'PB': 'pb', '风险溢价ERP': 'erp', '股息率': 'div', '夏普比率': 'sharpe' };
  var BASIS_WIN = { '1年': 250, '3年': 750, '5年': 1250, '10年': 2500 };

  function num(v, d) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : d;
  }
  function toDate(s) { return new Date(EPOCH + Math.round(s) * MS); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function serialToText(s) {
    var d = toDate(s);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function textToSerial(t) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(t || '').trim());
    if (!m) return null;
    return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH) / MS);
  }
  function weekdayMon1(s) { return ((toDate(s).getUTCDay() + 6) % 7) + 1; } // 周一=1 … 周日=7
  function isDay1(s) { return toDate(s).getUTCDate() === 1; }
  function excelWeekNum(s) {
    var d = toDate(s);
    var jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    var off = (jan1.getUTCDay() + 6) % 7; // 周一为 0
    var start = jan1.getTime() - off * MS;
    return Math.floor((d.getTime() - start) / MS / 7) + 1;
  }
  // MEDIAN of exactly 3 numeric args
  function median3(a, b, c) {
    return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  }
  function cycleMatch(cycle, s) {
    if (cycle === '每日') return true;
    if (cycle === '每周') return weekdayMon1(s) === 1;
    if (cycle === '每双周') return weekdayMon1(s) === 1 && (excelWeekNum(s) % 2 === 1);
    if (cycle === '每月') return isDay1(s);
    return false;
  }

  // 参考窗口内的 均线 / 滚动最高 / 波动幅度
  function buildAux(close, W) {
    var n = close.length;
    var K = new Float64Array(n), L = new Float64Array(n), M = new Float64Array(n);
    var has = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      if (i < W - 1) continue;
      var mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
      for (var j = i - W + 1; j <= i; j++) {
        var v = close[j];
        if (v == null) continue;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        sum += v; cnt++;
      }
      if (!cnt || close[i] == null) continue;
      var avg = sum / cnt;
      has[i] = 1; K[i] = avg; L[i] = mx; M[i] = avg ? (mx - mn) / avg : 0;
    }
    return { K: K, L: L, M: M, has: has };
  }

  // COUNTIF(滚动窗口,"<=cur") / COUNT(滚动窗口)
  function rollingQuantile(arr, i, win) {
    if (i < win - 1) return 0.5; // OFFSET 越界 → IFERROR → 0.5
    var cur = arr[i];
    if (cur == null) return 0.5;
    var cnt = 0, le = 0, start = i - win + 1;
    for (var j = start; j <= i; j++) {
      var v = arr[j];
      if (v == null) continue;
      cnt++;
      if (v <= cur) le++;
    }
    return cnt ? le / cnt : 0.5;
  }

  // 外部分位：成立以来=全序列，其余=回看窗口，越界回退全序列
  function makeExtQuant(arr) {
    var sorted = [];
    for (var i = 0; i < arr.length; i++) if (arr[i] != null) sorted.push(arr[i]);
    var total = sorted.length;
    sorted.sort(function (a, b) { return a - b; });
    function fullLE(cur) {
      var lo = 0, hi = sorted.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (sorted[mid] <= cur) lo = mid + 1; else hi = mid; }
      return lo;
    }
    return function (i, basis) {
      var cur = arr[i];
      if (cur == null) return null;
      var win = BASIS_WIN[basis] || 0;
      if (!win || i < win - 1) return total ? fullLE(cur) / total : 0;
      var cnt = 0, le = 0;
      for (var j = i - win + 1; j <= i; j++) {
        var v = arr[j];
        if (v == null) continue;
        cnt++;
        if (v <= cur) le++;
      }
      return cnt ? le / cnt : 0;
    };
  }

  function amountFor(mode, ctx, i, B, cumPeriods, cumShares) {
    var amount = ctx.amount, maxMult = ctx.maxMult, aux = ctx.aux;
    switch (mode) {
      case '定额定投':
        return amount;
      case '均线偏离加倍':
        if (!aux.has[i]) return amount;
        return amount * median3(0.5, 2 - B / aux.K[i], maxMult);
      case '回撤加倍':
        if (!aux.has[i]) return amount;
        return amount * median3(0.5, 1 - (B / aux.L[i] - 1) * 5, maxMult);
      case '价值平均':
        return median3(0, (cumPeriods + 1) * amount - cumShares * B, amount * maxMult);
      case '估值分位定投': {
        var q1 = rollingQuantile(ctx.close, i, ctx.qWin);
        return amount * median3(0.5, 2 - 2 * q1, maxMult);
      }
      case '波动率加权定投': {
        if (!aux.has[i]) return amount; // M 为空 → 回退基准
        var qv = rollingQuantile(aux.M, i, ctx.qWin);
        return amount * median3(0.5, 2 * qv, maxMult);
      }
      case '外部分位数定投': {
        if (ctx.sig[i] == null) return amount;
        var qe = ctx.extQuant(i, ctx.basis);
        if (qe == null) return amount;
        return amount * median3(0.5, 2 - 2 * qe, maxMult);
      }
      case '外部指标顺势定投': {
        if (ctx.sig[i] == null) return amount;
        var qt = ctx.extQuant(i, ctx.basis);
        if (qt == null) return amount;
        return amount * median3(0.5, 2 * qt, maxMult);
      }
    }
    return amount;
  }

  function endRowIndex(close, dates, endSerial) {
    for (var i = dates.length - 1; i >= 0; i--) {
      if (dates[i] <= endSerial && close[i] != null) return i;
    }
    return -1;
  }

  function simulate(ctx, mode, wantDetail) {
    var dates = ctx.dates, close = ctx.close, n = dates.length;
    var lastRow = endRowIndex(close, dates, ctx.endSerial);
    var last = lastRow >= 0 ? lastRow : 0;
    var cumPeriods = 0, cumInvest = 0, cumShares = 0;
    var rows = wantDetail ? [] : null;
    var cf = wantDetail ? [] : null;
    for (var i = 0; i <= last; i++) {
      var B = close[i];
      var c = 0;
      if (B != null && dates[i] >= ctx.startSerial && dates[i] <= ctx.endSerial && cycleMatch(ctx.cycle, dates[i])) c = 1;
      var D = 0;
      if (c === 1 && B != null) {
        D = amountFor(mode, ctx, i, B, cumPeriods, cumShares);
        if (!isFinite(D)) D = ctx.amount;
      }
      cumPeriods += c;
      cumInvest += D;
      var sh = (D === 0 || B == null) ? 0 : D / B;
      cumShares += sh;
      var val = (B == null) ? 0 : cumShares * B;
      if (wantDetail) {
        cf.push({ date: dates[i], amount: -D + (i === last ? val : 0) });
        rows.push({
          date: dates[i], close: B, c: c, amount: D, cumPeriods: cumPeriods,
          cumInvest: cumInvest, shares: sh, cumShares: cumShares, value: val
        });
      }
    }
    var endIdx = lastRow;
    var finalValue = cumShares * (endIdx >= 0 ? close[endIdx] : 0);
    return { rows: rows, cashflows: cf, cumPeriods: cumPeriods, cumInvest: cumInvest, cumShares: cumShares, finalValue: finalValue };
  }

  function xnpv(rate, flows) {
    if (rate <= -1) return NaN;
    var t0 = flows[0].date, sum = 0;
    for (var k = 0; k < flows.length; k++) {
      sum += flows[k].amount / Math.pow(1 + rate, (flows[k].date - t0) / 365);
    }
    return sum;
  }
  function xirr(flows, guess) {
    var hasPos = false, hasNeg = false, i;
    for (i = 0; i < flows.length; i++) { if (flows[i].amount > 0) hasPos = true; if (flows[i].amount < 0) hasNeg = true; }
    if (!hasPos || !hasNeg) return 0;
    var lo = -0.999999, hi = 10;
    var flo = xnpv(lo, flows), fhi = xnpv(hi, flows);
    var tries = 0;
    while (flo * fhi > 0 && tries < 80) { hi = hi * 2 + 1; fhi = xnpv(hi, flows); tries++; }
    if (flo * fhi > 0) return 0;
    for (var it = 0; it < 200; it++) {
      var mid = (lo + hi) / 2, fm = xnpv(mid, flows);
      if (fm === 0 || (hi - lo) / 2 < 1e-12) return mid;
      if (flo * fm <= 0) { hi = mid; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }

  function pickSignal(signals, name) {
    var key = SIGNAL_KEY[name];
    var arr = signals && key ? signals[key] : null;
    return arr || [];
  }

  function normalizeParams(params, data) {
    params = params || {};
    var dates = data.dates, close = data.close;
    var lastSerial = dates[dates.length - 1];
    var startSerial = params.startSerial != null ? params.startSerial : (params.startDate ? textToSerial(params.startDate) : dates[0]);
    var endSerial = params.endSerial != null ? params.endSerial : (params.endDate ? textToSerial(params.endDate) : lastSerial);
    if (startSerial == null || !isFinite(startSerial)) startSerial = dates[0];
    if (endSerial == null || !isFinite(endSerial)) endSerial = lastSerial;
    startSerial = Math.max(dates[0], Math.min(startSerial, lastSerial));
    endSerial = Math.max(dates[0], Math.min(endSerial, lastSerial));
    if (startSerial > endSerial) { var t = startSerial; startSerial = endSerial; endSerial = t; }
    return {
      cycle: CYCLES.indexOf(params.cycle) >= 0 ? params.cycle : '每周',
      amount: Math.max(0, num(params.amount, 1000)),
      mode: MODES.indexOf(params.mode) >= 0 ? params.mode : '外部分位数定投',
      startSerial: startSerial,
      endSerial: endSerial,
      refWindow: Math.max(2, Math.round(num(params.refWindow, 20))),
      maxMult: Math.max(0.5, num(params.maxMult, 3)),
      quantileWindow: Math.max(2, Math.round(num(params.quantileWindow, 250))),
      signal: SIGNALS.indexOf(params.signal) >= 0 ? params.signal : 'PE(TTM)',
      quantileBasis: BASES.indexOf(params.quantileBasis) >= 0 ? params.quantileBasis : '成立以来'
    };
  }

  function compute(data, params) {
    var p = normalizeParams(params, data);
    var dates = data.dates, close = data.close;
    var aux = buildAux(close, p.refWindow);
    var sig = pickSignal(data.signals, p.signal);
    var ctx = {
      dates: dates, close: close, amount: p.amount, maxMult: p.maxMult,
      qWin: p.quantileWindow, basis: p.quantileBasis, cycle: p.cycle,
      startSerial: p.startSerial, endSerial: p.endSerial,
      aux: aux, sig: sig, extQuant: makeExtQuant(sig)
    };

    var sel = simulate(ctx, p.mode, true);
    var endIdx = endRowIndex(close, dates, p.endSerial);
    var closeEnd = endIdx >= 0 ? close[endIdx] : 0;

    var periods = sel.cumPeriods;
    var cumInvest = sel.cumInvest;
    var finalShares = sel.cumShares;
    var finalValue = sel.finalValue;
    var returnPct = cumInvest > 0 ? finalValue / cumInvest - 1 : 0;
    var xirrVal = xirr(sel.cashflows, 0.02);
    var avgCost = finalShares > 0 ? cumInvest / finalShares : 0;

    // 起始日收盘价（取不晚于起始日的最新一个交易日）
    var startIdx = -1;
    for (var i = 0; i < dates.length; i++) { if (dates[i] <= p.startSerial) startIdx = i; else break; }
    var closeStart = startIdx >= 0 ? close[startIdx] : 0;
    var indexReturn = closeStart > 0 ? closeEnd / closeStart - 1 : 0;

    // 首次扣款日 = 第一个本期是否定投=1 的行
    var buyIdx = -1;
    for (i = 0; i < sel.rows.length; i++) { if (sel.rows[i].c === 1) { buyIdx = i; break; } }
    var buySerial = buyIdx >= 0 ? dates[buyIdx] : p.startSerial;
    var buyPrice = buyIdx >= 0 ? close[buyIdx] : 0;

    var oneTimeFinal = buyPrice > 0 ? cumInvest / buyPrice * closeEnd : 0;
    var oneTimeReturn = buyPrice > 0 ? closeEnd / buyPrice - 1 : 0;
    var oneTimeAnnual = (buyPrice > 0 && buySerial > 0 && p.endSerial > buySerial)
      ? Math.pow(closeEnd / buyPrice, 365 / (p.endSerial - buySerial)) - 1 : 0;

    var excessCum = returnPct - oneTimeReturn;
    var excessAnnual = xirrVal - oneTimeAnnual;
    var conclusion = excessCum > 1e-9 ? '定投更优 ✔（跑赢一次性投入）'
      : (excessCum < -1e-9 ? '一次性投入更优' : '两者相当');

    // 8 种模式对比（同一买入基准：首次扣款日收盘价）
    var modes = MODES.map(function (m) {
      var r = simulate(ctx, m, false);
      var ret = r.cumInvest > 0 ? r.finalValue / r.cumInvest - 1 : 0;
      return {
        name: m, cumInvest: r.cumInvest, finalValue: r.finalValue,
        returnPct: ret, oneTimeReturn: oneTimeReturn,
        excess: ret - oneTimeReturn, win: ret > oneTimeReturn, isCurrent: m === p.mode
      };
    });

    return {
      params: p,
      summary: {
        periods: periods, cumInvest: cumInvest, finalShares: finalShares, finalValue: finalValue,
        returnPct: returnPct, xirr: xirrVal, avgCost: avgCost, indexReturnPct: indexReturn,
        closeStart: closeStart, closeEnd: closeEnd,
        startDateText: serialToText(p.startSerial), endDateText: serialToText(p.endSerial)
      },
      oneTime: {
        invest: cumInvest, buySerial: buySerial, buyDateText: serialToText(buySerial),
        buyPrice: buyPrice, finalValue: oneTimeFinal, returnPct: oneTimeReturn, annualPct: oneTimeAnnual
      },
      compare: { excessCum: excessCum, excessAnnual: excessAnnual, conclusion: conclusion },
      modes: modes,
      detail: sel.rows,
      aux: aux
    };
  }

  return {
    MODES: MODES, SIGNALS: SIGNALS, CYCLES: CYCLES, BASES: BASES,
    compute: compute,
    normalizeParams: normalizeParams,
    serialToText: serialToText,
    textToSerial: textToSerial,
    weekdayMon1: weekdayMon1,
    excelWeekNum: excelWeekNum
  };
});
