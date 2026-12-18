// 反弹测算 · 算法模型
// 输入：dates（Excel 序列号数组，升序）、values（收盘价数组）
// 输出：回撤区间列表（峰值/底部/修复/反弹），回撤序列，自适应阈值
//
// 核心算法：
// 1) 先扫一遍所有「局部高点 → 局部低点」候选回撤事件，得到幅度集合
// 2) 自适应阈值：取「候选幅度中位数」与「月波动率（日波动率 × √20）」的较大者，下限 0.1%；
//    不同标的波动差异大，避免小波动产品被切得过碎、大波动产品漏掉深回撤；用户也可手动指定固定阈值
// 3) 主循环：滚动最大值创新高就重置；一旦跌破 (runningMax * (1 - 阈值)) 进入下跌段，
//    段内跟踪最低点（底部）；收盘价 ≥ 前高即视为出坑，记录修复天数 = 出坑日 - 底部日
// 4) 反弹观察：底部后 REBOUND_WINDOW 个交易日内的最大涨幅
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RBModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MS = 86400000;
  var EPOCH = Date.UTC(1899, 11, 30);
  var DEFAULT_REBOUND_WINDOW = 60;

  // 阶段性修复：把「底部 → 前高」这段路程切成四档里程碑
  // 修复不是一步到位的，1/3、1/2、2/3、前高 各档用时能看出节奏是均匀爬升还是先急后缓
  var STAGE_LEVELS = [1 / 3, 1 / 2, 2 / 3, 1];
  var STAGE_LABELS = ['1/3', '1/2', '2/3', '前高'];

  function toDate(s) { return new Date(EPOCH + Math.round(s) * MS); }

  function serialToText(s) {
    if (s == null || !isFinite(s)) return '';
    var d = toDate(s);
    var p = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }

  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // 扫描所有候选回撤事件（局部高点 → 局部低点），用于自适应阈值
  function scanCandidateDrawdowns(values) {
    var out = [];
    var peakV = values[0];
    var peakI = 0;
    var troughV = values[0];
    var troughI = 0;
    for (var k = 1; k < values.length; k++) {
      if (values[k] > peakV) {
        if (troughI > peakI) {
          out.push({ peak: peakI, trough: troughI, dd: troughV / peakV - 1 });
        }
        peakV = values[k];
        peakI = k;
        troughV = values[k];
        troughI = k;
      } else if (values[k] < troughV) {
        troughV = values[k];
        troughI = k;
      }
    }
    if (troughI > peakI) out.push({ peak: peakI, trough: troughI, dd: troughV / peakV - 1 });
    return out;
  }

  function dailyVolatility(values) {
    if (!values || values.length < 3) return 0;
    var returns = [];
    for (var i = 1; i < values.length; i++) {
      if (values[i - 1] > 0 && values[i] > 0) returns.push(values[i] / values[i - 1] - 1);
    }
    if (returns.length < 2) return 0;
    var mean = returns.reduce(function (a, b) { return a + b; }, 0) / returns.length;
    var variance = returns.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (returns.length - 1);
    return Math.sqrt(variance);
  }

  function suggestThreshold(values) {
    var cands = scanCandidateDrawdowns(values);
    var abs = cands.map(function (c) { return Math.abs(c.dd); });
    var typicalDD = abs.length ? median(abs) : 0;
    var monthlyVol = dailyVolatility(values) * Math.sqrt(20);
    return Math.max(0.001, typicalDD, monthlyVol);
  }

  // 主循环：按阈值切出下跌段
  // threshold 取值 0~1（例如 0.10 = 10%）；reboundWindow 为交易日数
  function detectSegments(dates, values, threshold, reboundWindow) {
    var N = values.length;
    var win = reboundWindow || DEFAULT_REBOUND_WINDOW;
    var segments = [];
    var runningMax = -Infinity;
    var runningMaxIdx = -1;
    var inDD = false;
    var cur = null;

    for (var k = 0; k < N; k++) {
      var v = values[k];
      if (v >= runningMax) {
        if (inDD && cur) {
          cur.fixIdx = k;
          cur.fixDate = serialToText(dates[k]);
          cur.fixDays = k - cur.troughIdx;
          segments.push(cur);
          cur = null;
          inDD = false;
        }
        runningMax = v;
        runningMaxIdx = k;
      } else {
        var dd = v / runningMax - 1;
        if (!inDD && dd <= -threshold) {
          inDD = true;
          cur = {
            peakIdx: runningMaxIdx,
            peakDate: serialToText(dates[runningMaxIdx]),
            peakValue: runningMax,
            troughIdx: k,
            troughDate: serialToText(dates[k]),
            troughValue: v,
            maxDD: dd,
            fixIdx: -1,
            fixDate: null,
            fixDays: null,
            reboundIdx: -1,
            reboundDate: null,
            reboundPct: 0,
          };
        }
        if (inDD && cur) {
          if (v < cur.troughValue) {
            cur.troughValue = v;
            cur.troughIdx = k;
            cur.troughDate = serialToText(dates[k]);
            cur.maxDD = dd;
          }
        }
      }
    }
    if (cur) segments.push(cur);
    segments.forEach(function (s) {
      var end = Math.min(N - 1, s.troughIdx + win);
      var best = -Infinity;
      s.reboundPct = null;
      s.reboundObservedDays = Math.max(0, end - s.troughIdx);
      s.reboundComplete = s.troughIdx + win <= N - 1;
      s.reboundDays = null;
      s.drawdownDays = s.troughIdx - s.peakIdx;
      s.totalFixDays = s.fixIdx >= 0 ? s.fixIdx - s.peakIdx : null;
      for (var j = s.troughIdx + 1; j <= end; j++) {
        var rb = values[j] / s.troughValue - 1;
        if (rb > best) {
          best = rb;
          s.reboundPct = rb;
          s.reboundIdx = j;
          s.reboundDate = serialToText(dates[j]);
          s.reboundDays = j - s.troughIdx;
        }
      }
      // 阶段性修复：底部 → 前高 的整段路程按 1/3、1/2、2/3、前高 四档标记
      // 每档记录目标点位、首次达标日、距底部的交易日数；未达标则 reached=false
      var span = s.peakValue - s.troughValue;
      s.stages = STAGE_LEVELS.map(function (level, li) {
        var target = s.troughValue + span * level;
        var hit = -1;
        for (var j2 = s.troughIdx + 1; j2 < N; j2++) {
          if (values[j2] >= target) { hit = j2; break; }
        }
        return {
          level: level,
          label: STAGE_LABELS[li],
          target: target,
          idx: hit,
          date: hit >= 0 ? serialToText(dates[hit]) : null,
          days: hit >= 0 ? hit - s.troughIdx : null,
          reached: hit >= 0,
        };
      });
      // 未修复段：显示已经收复了多少失地（0~1），前端用进度条表达
      s.recoverProgress = span > 0
        ? Math.max(0, Math.min(1, (values[N - 1] - s.troughValue) / span))
        : 0;
      s.stagePace = classifyPace(s.stages);
    });
    return segments;
  }

  // 修复节奏：比较「到一半」和「一半到前高」两段耗时，判断先急后缓还是先慢后急
  function classifyPace(stages) {
    if (!stages || stages.length < 4) return null;
    var half = stages[1];
    var full = stages[3];
    if (!half.reached || !full.reached) return null;
    var firstLeg = half.days;
    var secondLeg = full.days - half.days;
    if (firstLeg <= 0 || secondLeg <= 0) return '单向连续';
    if (firstLeg > secondLeg * 1.25) return '先慢后急';
    if (secondLeg > firstLeg * 1.25) return '先急后慢';
    return '节奏均衡';
  }

  // 回撤序列：每个交易日相对于「截至当日为止的历史最高收盘价」的回撤幅度
  // 用于回撤曲线图
  function drawdownSeries(values) {
    var out = new Array(values.length);
    var peak = -Infinity;
    for (var k = 0; k < values.length; k++) {
      if (values[k] > peak) peak = values[k];
      out[k] = values[k] / peak - 1;
    }
    return out;
  }

  // 汇总统计
  function summarize(segments) {
    if (!segments.length) {
      return {
        count: 0, finished: 0, unfinished: 0,
        avgMaxDD: 0, maxDD: 0,
        avgFixDays: null, maxFixDays: null, minFixDays: null,
        avgRebound: 0, maxRebound: 0, minRebound: 0,
        stageReach: STAGE_LEVELS.map(function () { return 0; }),
        stageAvgDays: STAGE_LEVELS.map(function () { return null; }),
      };
    }
    var finished = segments.filter(function (s) { return s.fixIdx >= 0; });
    var fixDaysArr = finished.map(function (s) { return s.fixDays; });
    var ddArr = segments.map(function (s) { return s.maxDD; });
    var rbArr = segments.map(function (s) { return s.reboundPct; });
    var sum = function (arr) { return arr.reduce(function (a, b) { return a + b; }, 0); };
    var stageReach = STAGE_LEVELS.map(function (level, li) {
      return segments.filter(function (s) {
        return s.stages && s.stages[li] && s.stages[li].reached;
      }).length;
    });
    var stageAvgDays = STAGE_LEVELS.map(function (level, li) {
      var arr = segments
        .filter(function (s) { return s.stages && s.stages[li] && s.stages[li].reached; })
        .map(function (s) { return s.stages[li].days; });
      return arr.length ? sum(arr) / arr.length : null;
    });
    return {
      count: segments.length,
      finished: finished.length,
      unfinished: segments.length - finished.length,
      avgMaxDD: sum(ddArr) / ddArr.length,
      maxDD: Math.min.apply(null, ddArr),
      avgFixDays: fixDaysArr.length ? sum(fixDaysArr) / fixDaysArr.length : null,
      maxFixDays: fixDaysArr.length ? Math.max.apply(null, fixDaysArr) : null,
      minFixDays: fixDaysArr.length ? Math.min.apply(null, fixDaysArr) : null,
      avgRebound: sum(rbArr) / rbArr.length,
      maxRebound: Math.max.apply(null, rbArr),
      minRebound: Math.min.apply(null, rbArr),
      stageReach: stageReach,
      stageAvgDays: stageAvgDays,
    };
  }

  // 一键入口
  function compute(dates, values, opts) {
    opts = opts || {};
    if (!Array.isArray(dates) || !Array.isArray(values) || values.length < 30) {
      return { ok: false, error: '有效数据不足 30 个交易日，无法测算' };
    }
    var threshold = typeof opts.threshold === 'number' && opts.threshold > 0 && opts.threshold < 1
      ? opts.threshold
      : suggestThreshold(values);
    var window = typeof opts.reboundWindow === 'number' && opts.reboundWindow >= 5
      ? Math.round(opts.reboundWindow)
      : DEFAULT_REBOUND_WINDOW;

    var segments = detectSegments(dates, values, threshold, window);
    var ddSeries = drawdownSeries(values);
    var summary = summarize(segments);

    // 给每段补上标签（第一次、第二次…）
    var CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十'];
    segments.forEach(function (s, i) {
      s.label = '第' + (CN[i] || String(i + 1)) + '次';
    });

    return {
      ok: true,
      threshold: threshold,
      thresholdAuto: !(typeof opts.threshold === 'number' && opts.threshold > 0 && opts.threshold < 1),
      reboundWindow: window,
      segments: segments,
      drawdowns: ddSeries,
      summary: summary,
    };
  }

  return {
    serialToText: serialToText,
    median: median,
    scanCandidateDrawdowns: scanCandidateDrawdowns,
    suggestThreshold: suggestThreshold,
    detectSegments: detectSegments,
    drawdownSeries: drawdownSeries,
    summarize: summarize,
    compute: compute,
    DEFAULT_REBOUND_WINDOW: DEFAULT_REBOUND_WINDOW,
    STAGE_LEVELS: STAGE_LEVELS,
    STAGE_LABELS: STAGE_LABELS,
  };
});
