(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.POModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MS = 86400000;
  var EPOCH = Date.UTC(1899, 11, 30);
  var TRADING_DAYS = 244;

  var REBALANCE = { never: '不再平衡', yearly: '每年', quarterly: '每季', monthly: '每月', daily: '每日' };

  function toDate(s) { return new Date(EPOCH + Math.round(s) * MS); }

  function serialToText(s) {
    if (s == null || !isFinite(s)) return '';
    var d = toDate(s);
    var p = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }

  function textToSerial(t) {
    var m = String(t || '').match(/(\d{4})\D?(\d{1,2})\D?(\d{1,2})/);
    if (!m) return null;
    return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH) / MS);
  }

  function yearOf(serial) { return toDate(serial).getUTCFullYear(); }

  function avg(arr) {
    if (!arr || !arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function std(arr, mean) {
    if (!arr || arr.length < 2) return 0;
    var m = mean == null ? avg(arr) : mean;
    var s = 0;
    for (var i = 0; i < arr.length; i++) { var d = arr[i] - m; s += d * d; }
    return Math.sqrt(s / (arr.length - 1));
  }

  function normalizeWeights(w) {
    var n = w.length, sum = 0, i;
    for (i = 0; i < n; i++) sum += Math.max(0, Number(w[i]) || 0);
    if (!(sum > 0)) {
      var eq = [];
      for (i = 0; i < n; i++) eq.push(1 / n);
      return eq;
    }
    var out = [];
    for (i = 0; i < n; i++) out.push(Math.max(0, Number(w[i]) || 0) / sum);
    return out;
  }

  // 按日期区间裁剪；区间内任一标的有缺价的行直接跳过，保证各标的口径完全对齐
  function sliceRange(data, startSerial, endSerial) {
    if (!data || !data.dates || !data.dates.length) return null;
    var series = data.series || [];
    var idx = [];
    for (var i = 0; i < data.dates.length; i++) {
      var s = data.dates[i];
      if (startSerial && s < startSerial) continue;
      if (endSerial && s > endSerial) continue;
      var ok = true;
      for (var j = 0; j < series.length; j++) {
        var v = series[j].values[i];
        if (v == null || !(v > 0)) { ok = false; break; }
      }
      if (ok) idx.push(i);
    }
    if (idx.length < 2) return null;
    return {
      dates: idx.map(function (i) { return data.dates[i]; }),
      series: series.map(function (s) {
        return { name: s.name, code: s.code || '', values: idx.map(function (i) { return s.values[i]; }) };
      })
    };
  }

  function dailyReturns(values) {
    var out = [];
    for (var i = 1; i < values.length; i++) {
      var prev = values[i - 1];
      out.push(prev > 0 ? values[i] / prev - 1 : 0);
    }
    return out;
  }

  function periodKey(serial, mode) {
    if (mode === 'daily') return serial;
    if (mode === 'never') return 0;
    var d = toDate(serial);
    var y = d.getUTCFullYear(), m = d.getUTCMonth();
    if (mode === 'monthly') return y * 100 + m;
    if (mode === 'quarterly') return y * 10 + Math.floor(m / 3);
    return y;
  }

  // 用份额模拟：按期在当日收盘再平衡到目标权重，'never' 即买入持有、权重自然漂移
  function buildEquity(slice, weights, rebalance) {
    var n = slice.series.length;
    var T = slice.dates.length;
    var w = normalizeWeights(weights);
    var shares = [], j, i;
    for (j = 0; j < n; j++) shares.push(w[j] / slice.series[j].values[0]);
    var equity = [], perAsset = [];
    for (j = 0; j < n; j++) perAsset.push([]);
    var curKey = null;
    var mode = rebalance || 'never';
    for (i = 0; i < T; i++) {
      var key = periodKey(slice.dates[i], mode);
      if (i > 0 && mode !== 'never' && key !== curKey) {
        var pv = 0;
        for (j = 0; j < n; j++) pv += shares[j] * slice.series[j].values[i];
        for (j = 0; j < n; j++) shares[j] = pv * w[j] / slice.series[j].values[i];
      }
      curKey = key;
      var val = 0;
      for (j = 0; j < n; j++) {
        var part = shares[j] * slice.series[j].values[i];
        perAsset[j].push(part);
        val += part;
      }
      equity.push(val);
    }
    return { equity: equity, perAsset: perAsset };
  }

  function drawdownOf(equity) {
    var peak = -Infinity, peakIdx = 0, series = [];
    var worst = { dd: 0, from: 0, to: 0 };
    for (var i = 0; i < equity.length; i++) {
      if (equity[i] > peak) { peak = equity[i]; peakIdx = i; }
      var dd = peak > 0 ? equity[i] / peak - 1 : 0;
      series.push(dd);
      if (dd < worst.dd) worst = { dd: dd, from: peakIdx, to: i };
    }
    return { series: series, max: worst.dd, fromIdx: worst.from, toIdx: worst.to };
  }

  function summarize(equity, dates, rets, opts) {
    var rf = opts && opts.rf != null ? opts.rf : 0.02;
    var first = equity[0], last = equity[equity.length - 1];
    var cum = first > 0 ? last / first - 1 : 0;
    var days = dates[dates.length - 1] - dates[0];
    var years = days / 365;
    var annualized = cum;
    if (years > 0.05) annualized = (1 + cum) > 0 ? Math.pow(1 + cum, 1 / years) - 1 : -1;
    var vol = std(rets) * Math.sqrt(TRADING_DAYS);
    var sharpe = vol > 1e-12 ? (annualized - rf) / vol : 0;
    var dd = drawdownOf(equity);
    var win = 0, best = 0, worst = 0;
    for (var i = 0; i < rets.length; i++) {
      if (rets[i] > 0) win++;
      if (rets[i] > best) best = rets[i];
      if (rets[i] < worst) worst = rets[i];
    }
    return {
      cumReturn: cum,
      annualized: annualized,
      vol: vol,
      sharpe: sharpe,
      maxDrawdown: dd.max,
      maxDrawdownFrom: dd.fromIdx,
      maxDrawdownTo: dd.toIdx,
      drawdownDays: dd.toIdx - dd.fromIdx,
      calmar: dd.max < -1e-12 ? annualized / Math.abs(dd.max) : 0,
      winRate: rets.length ? win / rets.length : 0,
      bestDay: best,
      worstDay: worst,
      days: days,
      years: years,
      periods: rets.length,
      rf: rf
    };
  }

  function yearlyReturns(equity, dates) {
    var out = [];
    if (!equity.length) return out;
    var curYear = yearOf(dates[0]);
    var baseVal = equity[0];
    for (var i = 1; i < dates.length; i++) {
      var y = yearOf(dates[i]);
      if (y === curYear) continue;
      out.push({ year: curYear, ret: baseVal > 0 ? equity[i - 1] / baseVal - 1 : 0 });
      curYear = y;
      baseVal = equity[i - 1];
    }
    var lastEq = equity[equity.length - 1];
    out.push({ year: curYear, ret: baseVal > 0 ? lastEq / baseVal - 1 : 0 });
    return out;
  }

  function covMatrix(rets) {
    var n = rets.length;
    if (!n) return [];
    var T = rets[0].length;
    var means = rets.map(function (r) { return avg(r); });
    var m = [];
    for (var i = 0; i < n; i++) {
      m.push([]);
      for (var j = 0; j < n; j++) {
        var s = 0;
        for (var t = 0; t < T; t++) s += (rets[i][t] - means[i]) * (rets[j][t] - means[j]);
        m[i][j] = T > 1 ? (s / (T - 1)) * TRADING_DAYS : 0;
      }
    }
    return m;
  }

  function corrMatrix(cov) {
    var n = cov.length, out = [];
    for (var i = 0; i < n; i++) {
      out.push([]);
      for (var j = 0; j < n; j++) {
        var d = Math.sqrt(Math.max(cov[i][i], 0) * Math.max(cov[j][j], 0));
        out[i].push(d > 1e-15 ? cov[i][j] / d : (i === j ? 1 : 0));
      }
    }
    return out;
  }

  // 风险平价：各标的对组合风险的贡献相等，迭代收缩法，只做多头
  function riskParity(cov) {
    var n = cov.length, i, j;
    if (n < 2) return [1];
    var b = [];
    for (i = 0; i < n; i++) b.push(1 / n);
    for (var it = 0; it < 600; it++) {
      var mrc = [];
      for (i = 0; i < n; i++) {
        var s = 0;
        for (j = 0; j < n; j++) s += cov[i][j] * b[j];
        mrc.push(s);
      }
      var rc = [], total = 0;
      for (i = 0; i < n; i++) { rc.push(b[i] * mrc[i]); total += rc[i]; }
      if (!(total > 0)) break;
      var target = total / n;
      var diff = 0;
      for (i = 0; i < n; i++) {
        var nb = b[i] * Math.sqrt(target / Math.max(rc[i], 1e-14));
        diff += Math.abs(nb - b[i]);
        b[i] = nb;
      }
      var sum = 0;
      for (i = 0; i < n; i++) sum += b[i];
      if (sum > 0) for (i = 0; i < n; i++) b[i] /= sum;
      if (diff < 1e-11) break;
    }
    return normalizeWeights(b);
  }

  function gridWeights(n, step) {
    var steps = Math.round(1 / step);
    var out = [];
    function rec(prefix, remain, left) {
      if (left === 1) { out.push(prefix.concat([remain])); return; }
      for (var k = 0; k <= remain; k++) rec(prefix.concat([k]), remain - k, left - 1);
    }
    rec([], steps, n);
    return out.map(function (a) { return a.map(function (x) { return x / steps; }); });
  }

  function metricsOf(slice, weights, opts) {
    var eq = buildEquity(slice, weights, opts && opts.rebalance);
    var rets = dailyReturns(eq.equity);
    var m = summarize(eq.equity, slice.dates, rets, opts);
    return { metrics: m, equity: eq.equity, perAsset: eq.perAsset, rets: rets };
  }

  // 权重网格扫描，用于近似有效前沿、找最小方差与最大夏普
  function scanFrontier(slice, opts) {
    var n = slice.series.length;
    var step = opts && opts.step ? opts.step : (n <= 2 ? 0.05 : 0.1);
    var combos = gridWeights(n, step);
    if (combos.length > 2600) { step = 0.2; combos = gridWeights(n, step); }
    var points = combos.map(function (w) {
      var r = metricsOf(slice, w, opts);
      return {
        weights: w,
        cum: r.metrics.cumReturn,
        ann: r.metrics.annualized,
        vol: r.metrics.vol,
        sharpe: r.metrics.sharpe,
        mdd: r.metrics.maxDrawdown
      };
    });
    return { step: step, points: points };
  }

  function pick(points, key, dir) {
    var best = null;
    points.forEach(function (p) {
      if (!best || (dir > 0 ? p[key] > best[key] : p[key] < best[key])) best = p;
    });
    return best;
  }

  function optimize(slice, opts) {
    var n = slice.series.length;
    var scan = scanFrontier(slice, opts);
    var equal = normalizeWeights(slice.series.map(function () { return 1; }));
    var rets = slice.series.map(function (s) { return dailyReturns(s.values); });
    var cov = covMatrix(rets);
    var rp = riskParity(cov);
    var minVol = pick(scan.points, 'vol', -1);
    var maxSharpe = pick(scan.points, 'sharpe', 1);
    function build(name, w) {
      var r = metricsOf(slice, w, opts);
      return { name: name, weights: w, metrics: r.metrics };
    }
    return {
      scan: scan,
      equal: build('等权', equal),
      minVol: build('最小方差', minVol ? minVol.weights : equal),
      maxSharpe: build('最大夏普', maxSharpe ? maxSharpe.weights : equal),
      riskParity: build('风险平价', rp),
      cov: cov,
      corr: corrMatrix(cov)
    };
  }

  function contributions(slice, weights, perAsset) {
    var w = normalizeWeights(weights);
    var total = 0;
    var rows = slice.series.map(function (s, j) {
      var rets = dailyReturns(s.values);
      var sum = 0;
      for (var i = 0; i < rets.length; i++) sum += w[j] * rets[i];
      total += sum;
      return {
        name: s.name,
        weight: w[j],
        cumReturn: s.values[s.values.length - 1] / s.values[0] - 1,
        contrib: sum,
        share: 0,
        equityEnd: perAsset && perAsset[j] ? perAsset[j][perAsset[j].length - 1] : 0
      };
    });
    rows.forEach(function (r) { r.share = Math.abs(total) > 1e-12 ? r.contrib / total : 0; });
    return rows;
  }

  function compute(data, params) {
    var slice = sliceRange(data, params.startSerial, params.endSerial);
    if (!slice) throw new Error('所选区间内没有各标的都有效的价格数据，请放宽起止日期');
    var n = slice.series.length;
    var weights = normalizeWeights(params.weights && params.weights.length === n ? params.weights : slice.series.map(function () { return 1; }));
    var rebalance = params.rebalance || 'never';
    var opts = { rf: params.rf == null ? 0.02 : params.rf, rebalance: rebalance };

    var main = metricsOf(slice, weights, opts);
    var metrics = main.metrics;
    var dd = drawdownOf(main.equity);

    var equalW = normalizeWeights(slice.series.map(function () { return 1; }));
    var equal = metricsOf(slice, equalW, opts);

    var perAssetCurve = slice.series.map(function (s, j) {
      var base = s.values[0];
      var curve = s.values.map(function (v) { return base > 0 ? v / base : 1; });
      var assetRets = dailyReturns(s.values);
      var am = summarize(curve, slice.dates, assetRets, opts);
      return {
        name: s.name,
        curve: curve,
        cumReturn: am.cumReturn,
        vol: am.vol,
        annualized: am.annualized,
        sharpe: am.sharpe,
        maxDrawdown: am.maxDrawdown,
        drawdownDays: am.drawdownDays,
        calmar: am.calmar,
        metrics: am
      };
    });

    var rets = slice.series.map(function (s) { return dailyReturns(s.values); });
    var cov = covMatrix(rets);

    return {
      slice: slice,
      names: slice.series.map(function (s) { return s.name; }),
      dates: slice.dates,
      weights: weights,
      rebalance: rebalance,
      equity: main.equity,
      drawdown: dd.series,
      perAsset: main.perAsset,
      metrics: metrics,
      maxDrawdownFrom: dd.fromIdx,
      maxDrawdownTo: dd.toIdx,
      contributions: contributions(slice, weights, main.perAsset),
      yearly: yearlyReturns(main.equity, slice.dates),
      perAssetCurve: perAssetCurve,
      corr: corrMatrix(cov),
      cov: cov,
      equal: { weights: equalW, metrics: equal.metrics, equity: equal.equity },
      params: {
        startSerial: slice.dates[0],
        endSerial: slice.dates[slice.dates.length - 1],
        startText: serialToText(slice.dates[0]),
        endText: serialToText(slice.dates[slice.dates.length - 1]),
        rows: slice.dates.length,
        rebalanceText: REBALANCE[rebalance] || rebalance
      }
    };
  }

  return {
    REBALANCE: REBALANCE,
    TRADING_DAYS: TRADING_DAYS,
    toDate: toDate,
    serialToText: serialToText,
    textToSerial: textToSerial,
    normalizeWeights: normalizeWeights,
    sliceRange: sliceRange,
    dailyReturns: dailyReturns,
    buildEquity: buildEquity,
    drawdownOf: drawdownOf,
    summarize: summarize,
    yearlyReturns: yearlyReturns,
    covMatrix: covMatrix,
    corrMatrix: corrMatrix,
    riskParity: riskParity,
    metricsOf: metricsOf,
    scanFrontier: scanFrontier,
    optimize: optimize,
    compute: compute
  };
});
