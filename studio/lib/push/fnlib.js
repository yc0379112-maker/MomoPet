// 推产品 · 本地函数取数
//
// 为什么要有这一层：
//   「把字段里的日期推到最新」这类需求不需要真实行情，也不该让模型自由写代码。
//   模型现写的代码今天能跑、明天未必能复现，所以固化成「函数名 + 参数」的白名单，
//   服务端只认注册表里的名字，前端只能选名字、填参数，杜绝注入与漂移。
//
// 约定：
//   每个函数 run(args, now) 返回字符串；
//   返回的字符串直接进 wind.js 的 formatValue（只吃 prefix / suffix，不走数值分支）；
//   参数只支持 int / enum / text 三种，全部带默认值，坏值一律回落到默认值而不是报错。

const pad2 = (n) => (n < 10 ? '0' + n : String(n));

function fmtDate(d, fmt) {
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const dd = d.getDate();
  switch (String(fmt || 'dot')) {
    case 'dash': return `${y}-${pad2(m)}-${pad2(dd)}`;
    case 'slash': return `${y}/${pad2(m)}/${pad2(dd)}`;
    case 'cn': return `${y}年${m}月${dd}日`;
    case 'md': return `${pad2(m)}-${pad2(dd)}`;
    default: return `${y}.${pad2(m)}.${pad2(dd)}`;
  }
}

function fmtPeriod(y, m, d, fmt) {
  const q = Math.ceil(m / 3);
  switch (String(fmt || 'dot')) {
    case 'quarter': return `${y}Q${q}`;
    case 'cnQuarter': return `${y}年${['一', '二', '三', '四'][q - 1]}季度`;
    case 'ym': return `${y}年${m}月`;
    case 'dash': return `${y}-${pad2(m)}-${pad2(d)}`;
    case 'cn': return `${y}年${m}月${d}日`;
    default: return `${y}.${pad2(m)}.${pad2(d)}`;
  }
}

function dayOf(now) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

// 仅跳周末：节假日表留到后续版本
function lastTrade(now) {
  const d = dayOf(now);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d;
}

// 最新已披露报告期：按法定披露截止日判断，可再往后延迟 lag 天求稳
function latestPeriod(now, lag) {
  const t = dayOf(now);
  const limit = new Date(t.getFullYear(), t.getMonth(), t.getDate() - (Number(lag) || 0));
  const y0 = t.getFullYear();
  const cands = [];
  for (let y = y0 - 1; y <= y0 + 1; y++) {
    cands.push({ y: y - 1, m: 12, d: 31, due: new Date(y, 3, 30) });
    cands.push({ y, m: 3, d: 31, due: new Date(y, 3, 30) });
    cands.push({ y, m: 6, d: 30, due: new Date(y, 7, 31) });
    cands.push({ y, m: 9, d: 30, due: new Date(y, 9, 31) });
  }
  let best = null;
  for (const c of cands) {
    if (c.due > limit) continue;
    const key = c.y * 10000 + c.m * 100 + c.d;
    if (!best || key > best.key) {
      best = { key, y: c.y, m: c.m, d: c.d };
    }
  }
  if (!best) {
    const py = y0 - 1;
    return { y: py, m: 12, d: 31 };
  }
  return best;
}

const FMT_DATE = [
  { v: 'dot', t: '2024.11.24' },
  { v: 'dash', t: '2024-11-24' },
  { v: 'slash', t: '2024/11/24' },
  { v: 'cn', t: '2024年11月24日' },
  { v: 'md', t: '11-24' }
];

const FMT_PERIOD = [
  { v: 'dot', t: '2024.09.30' },
  { v: 'dash', t: '2024-09-30' },
  { v: 'cn', t: '2024年9月30日' },
  { v: 'quarter', t: '2024Q3' },
  { v: 'cnQuarter', t: '2024年三季度' },
  { v: 'ym', t: '2024年9月' }
];

const BASE_OPTS = [
  { v: 'this', t: '本期' },
  { v: 'last', t: '上一期' }
];

const SEP_OPTS = [
  { v: '~', t: '~' },
  { v: '-', t: '-' },
  { v: '至', t: '至' }
];

const FNS = {
  today: {
    label: '今天日期',
    desc: '当前日期，可整体前后偏移若干天',
    params: [
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE },
      { key: 'addDays', label: '偏移天数', type: 'int', default: 0, min: -3650, max: 3650 }
    ],
    run(a, now) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + a.addDays);
      return fmtDate(d, a.fmt);
    }
  },

  latestTradeDate: {
    label: '最近交易日',
    desc: '往前找最近的工作日（只跳周末，暂不含节假日）',
    params: [
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      return fmtDate(lastTrade(now), a.fmt);
    }
  },

  latestReportPeriod: {
    label: '最新报告期',
    desc: '按法定披露截止日推算最新已披露的报告期末',
    params: [
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_PERIOD },
      { key: 'lagDays', label: '披露后再等（天）', type: 'int', default: 0, min: 0, max: 180 }
    ],
    run(a, now) {
      const p = latestPeriod(now, a.lagDays);
      return fmtPeriod(p.y, p.m, p.d, a.fmt);
    }
  },

  monthStart: {
    label: '月初',
    desc: '本期或上一期的第一天',
    params: [
      { key: 'base', label: '取哪期', type: 'enum', default: 'this', options: BASE_OPTS },
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      const off = a.base === 'last' ? -1 : 0;
      return fmtDate(new Date(now.getFullYear(), now.getMonth() + off, 1), a.fmt);
    }
  },

  monthEnd: {
    label: '月末',
    desc: '本期或上一期的最后一天',
    params: [
      { key: 'base', label: '取哪期', type: 'enum', default: 'this', options: BASE_OPTS },
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      const off = a.base === 'last' ? -1 : 0;
      return fmtDate(new Date(now.getFullYear(), now.getMonth() + off + 1, 0), a.fmt);
    }
  },

  quarterStart: {
    label: '季初',
    desc: '本期或上一季度的第一天',
    params: [
      { key: 'base', label: '取哪期', type: 'enum', default: 'this', options: BASE_OPTS },
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      const off = a.base === 'last' ? -3 : 0;
      const q = Math.floor(now.getMonth() / 3) * 3;
      return fmtDate(new Date(now.getFullYear(), q + off, 1), a.fmt);
    }
  },

  quarterEnd: {
    label: '季末',
    desc: '本期或上一季度的最后一天',
    params: [
      { key: 'base', label: '取哪期', type: 'enum', default: 'this', options: BASE_OPTS },
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      const off = a.base === 'last' ? -3 : 0;
      const q = Math.floor(now.getMonth() / 3) * 3;
      return fmtDate(new Date(now.getFullYear(), q + off + 3, 0), a.fmt);
    }
  },

  yearStart: {
    label: '年初',
    desc: '本年或上一年的第一天',
    params: [
      { key: 'base', label: '取哪年', type: 'enum', default: 'this', options: BASE_OPTS },
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      const off = a.base === 'last' ? -1 : 0;
      return fmtDate(new Date(now.getFullYear() + off, 0, 1), a.fmt);
    }
  },

  yearEnd: {
    label: '年末',
    desc: '本年或上一年的最后一天',
    params: [
      { key: 'base', label: '取哪年', type: 'enum', default: 'this', options: BASE_OPTS },
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      const off = a.base === 'last' ? -1 : 0;
      return fmtDate(new Date(now.getFullYear() + off + 1, 0, 0), a.fmt);
    }
  },

  dateRange: {
    label: '日期区间',
    desc: '以今天或最近交易日为终点，往前推 N 天/月/年',
    params: [
      { key: 'n', label: '跨度', type: 'int', default: 3, min: 1, max: 50 },
      { key: 'unit', label: '单位', type: 'enum', default: 'month', options: [{ v: 'day', t: '天' }, { v: 'month', t: '个月' }, { v: 'year', t: '年' }] },
      { key: 'mode', label: '终点', type: 'enum', default: 'today', options: [{ v: 'today', t: '今天' }, { v: 'trade', t: '最近交易日' }] },
      { key: 'sep', label: '连接符', type: 'enum', default: '~', options: SEP_OPTS },
      { key: 'fmt', label: '格式', type: 'enum', default: 'dot', options: FMT_DATE }
    ],
    run(a, now) {
      const end = a.mode === 'trade' ? lastTrade(now) : dayOf(now);
      const st = new Date(end.getFullYear(), end.getMonth(), end.getDate());
      if (a.unit === 'year') {
        st.setFullYear(st.getFullYear() - a.n);
      } else if (a.unit === 'month') {
        const day = st.getDate();
        st.setDate(1);
        st.setMonth(st.getMonth() - a.n);
        const lastDay = new Date(st.getFullYear(), st.getMonth() + 1, 0).getDate();
        st.setDate(Math.min(day, lastDay));
      } else {
        st.setDate(st.getDate() - a.n);
      }
      return fmtDate(st, a.fmt) + a.sep + fmtDate(end, a.fmt);
    }
  }
};

function coerce(meta, raw) {
  const v = raw == null || raw === '' ? meta.default : raw;
  if (meta.type === 'int') {
    let n = Math.round(Number(v));
    if (!isFinite(n)) n = Number(meta.default) || 0;
    if (meta.min != null && n < meta.min) n = meta.min;
    if (meta.max != null && n > meta.max) n = meta.max;
    return n;
  }
  if (meta.type === 'enum') {
    const ok = (meta.options || []).some((o) => o.v === v);
    return ok ? v : meta.default;
  }
  const s = String(v == null ? '' : v);
  return meta.maxLen ? s.slice(0, meta.maxLen) : s;
}

function meta(fn) {
  const d = FNS[fn];
  if (!d) return null;
  return { fn, label: d.label, desc: d.desc, params: d.params || [] };
}

function list() {
  return Object.keys(FNS).map((fn) => {
    const d = FNS[fn];
    const r = run(fn, {});
    return { fn, label: d.label, desc: d.desc, params: d.params || [], sample: r.ok ? r.text : '' };
  });
}

function run(fn, rawArgs) {
  const d = FNS[fn];
  if (!d) return { ok: false, fn, error: '不支持的函数：' + String(fn) };
  const args = {};
  (d.params || []).forEach((p) => { args[p.key] = coerce(p, rawArgs && rawArgs[p.key]); });
  try {
    const text = d.run(args, new Date());
    if (text == null || text === '') return { ok: false, fn, error: '函数没有取到值' };
    return { ok: true, fn, label: d.label, args, text: String(text) };
  } catch (e) {
    return { ok: false, fn, error: String((e && e.message) || e) };
  }
}

module.exports = { FNS, list, meta, run };
