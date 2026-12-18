// 运营总览 · 联网热点源（不消耗 Wind 积分）
// · 东方财富站内搜索：按关键词 + 时间排序，拿标题 / 摘要 / 发布时间 / 原文链接 / 媒体
// · 新浪财经 7x24 快讯：补实时性
// · 东财正文页：给重点热点补全文，供首页「展开全文」
// 指数与估值仍然走 Wind MCP（lib/wind.js），这里只负责热点。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const TIMEOUT = 15000;
const EM_REFERER = 'https://so.eastmoney.com/';
const SINA_REFERER = 'https://finance.sina.com.cn/7x24/';

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function getText(url, headers, encoding) {
  const res = await fetch(url, {
    headers: Object.assign({ 'User-Agent': UA, Accept: '*/*' }, headers || {}),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  if (encoding) {
    const buf = await res.arrayBuffer();
    try { return new TextDecoder(encoding).decode(buf); } catch (e) { return Buffer.from(buf).toString('utf8'); }
  }
  return res.text();
}

/** 东方财富站内搜索：关键词 + 按时间排序 */
async function searchEastmoney(keyword, pageSize) {
  const param = {
    uid: '',
    keyword: String(keyword || '').trim(),
    type: ['cmsArticleWebOld'],
    client: 'web',
    clientType: 'web',
    clientVersion: 'curr',
    param: {
      cmsArticleWebOld: {
        searchScope: 'default',
        sort: 'time',
        pageIndex: 1,
        pageSize: pageSize || 10,
        preTag: '',
        postTag: '',
      },
    },
  };
  const url = 'https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=' + encodeURIComponent(JSON.stringify(param));
  const text = await getText(url, { Referer: EM_REFERER });
  const json = JSON.parse(text.replace(/^cb\(/, '').replace(/\)$/, ''));
  const list = (json && json.result && json.result.cmsArticleWebOld) || [];
  return list.map((it) => ({
    title: stripHtml(it.title),
    date: String(it.date || '').trim(),
    content: stripHtml(it.content),
    url: String(it.url || '').trim(),
    source: String(it.mediaName || '东方财富').trim(),
  })).filter((it) => it.title && it.date);
}

/* ---------------- 东方财富财富号 · 基金公司自发布 ----------------
   各家基金公司在东财财富号上发的观点、策略、投教与直播预告，质量明显高于转载快讯，
   更适合直接改写成客户陪伴内容。两个公开接口互为兜底：
   · Article/GetAuthorArticleList：作者主页的最新文章列表（标题 / 摘要 / 时间 / ArtCode）；
   · Article/GetAuthorClickHotList：作者点击热榜，支持分页，覆盖所有公司账号。
   部分公司账号的「最新文章列表」会返回「程序内部异常」（服务端问题，内容本身公开），
   此时改用热榜接口分页取回，再按发布时间倒序截取。
   只列主流公募基金公司官方账号，避免混入个人自媒体。 */
const FUND_AUTHORS = [
  { id: 125612, name: '天弘基金' },
  { id: 125965, name: '建信基金' },
  { id: 126876, name: '华宝基金' },
  { id: 126472, name: '摩根资产管理' },
  { id: 108459, name: '华商基金' },
  { id: 125830, name: '宏利基金' },
  { id: 139624, name: '招商基金' },
  { id: 133308, name: '南方基金' },
  { id: 126054, name: '嘉实基金' },
  { id: 153817, name: '长城基金' },
  { id: 125942, name: '工银瑞信基金' },
  { id: 108678, name: '摩根士丹利基金' },
  { id: 126301, name: '汇添富基金' },
];
const CFA_API = 'https://caifuhaoapi.eastmoney.com/api/v1/webchannel/';
const CFA_REFERER = 'https://caifuhao.eastmoney.com/';
async function fetchFundAuthorArticles(perAuthor) {
  const size = Math.max(1, Math.min(30, Number(perAuthor) || 20));
  const out = [];
  for (const a of FUND_AUTHORS) {
    const seen = new Set();
    const take = (list) => {
      let n = 0;
      (list || []).forEach((it) => {
        const code = String(it.ArtCode || '').trim();
        const title = stripHtml(it.Title);
        if (!code || !title || seen.has(code)) return;
        seen.add(code);
        out.push({
          title: title,
          date: String(it.Showtime || it.Ordertime || '').replace('T', ' ').slice(0, 19),
          content: stripHtml(it.Digest || it.Summary || ''),
          url: 'https://caifuhao.eastmoney.com/news/' + code,
          source: a.name,
        });
        n += 1;
      });
      return n;
    };
    try {
      const url = CFA_API + 'Article/GetAuthorArticleList?authorid=' + a.id +
        '&pageindex=1&pagesize=' + size;
      const json = JSON.parse(await getText(url, { Referer: CFA_REFERER }));
      if (json && json.Message === '成功' && take(json.Result) > 0) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
    } catch (e) { /* 下面走热榜兜底 */ }
    try {
      const picked = [];
      for (let page = 1; page <= 2; page += 1) {
        const url = CFA_API + 'Article/GetAuthorClickHotList?authorid=' + a.id +
          '&pageindex=' + page + '&pagesize=30';
        const json = JSON.parse(await getText(url, { Referer: CFA_REFERER }));
        const list = (json && json.Message === '成功' && json.Result) || [];
        if (!list.length) break;
        list.forEach((it) => {
          if (it.ArtCode && !picked.some((x) => x.ArtCode === it.ArtCode)) picked.push(it);
        });
        await new Promise((r) => setTimeout(r, 200));
      }
      picked.sort((x, y) => String(y.Showtime || y.Ordertime || '')
        .localeCompare(String(x.Showtime || x.Ordertime || '')));
      take(picked.slice(0, size));
    } catch (e) { /* 单个账号失败不影响其它账号 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return out.filter((it) => it.title && it.date);
}

/** 新浪财经 7x24 快讯：正文在 rich_text，标题取【】里的那句 */
async function fetchSinaFlash(limit) {
  const size = Math.max(1, Math.min(50, Number(limit) || 20));
  const url = 'https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=' + size + '&zhibo_id=152&tag_id=0&dire=f&dpc=1';
  const text = await getText(url, { Referer: SINA_REFERER });
  const json = JSON.parse(text);
  const list = (json && json.result && json.result.data && json.result.data.feed && json.result.data.feed.list) || [];
  return list.map((it) => {
    const rich = stripHtml(it.rich_text);
    const m = rich.match(/^【([^】]{4,80})】/);
    return {
      title: m ? m[1].trim() : rich.slice(0, 40),
      date: String(it.create_time || '').trim(),
      content: rich,
      url: String(it.docurl || '').trim(),
      source: '新浪财经',
    };
  }).filter((it) => it.title && it.date);
}

/** 东财正文页：抓正文段落，抓不到就退到 meta description */
async function fetchFullText(url) {
  const link = String(url || '').trim();
  if (!/^https?:\/\//i.test(link)) return '';
  let html = '';
  try {
    html = await getText(link, { Referer: EM_REFERER });
  } catch (e) {
    return '';
  }
  const at = html.search(/class="[^"]*txtinfos[^"]*"|id="ContentBody"/i);
  if (at >= 0) {
    // 从开标签结束处开始取，避免把标签属性当正文
    const gt = html.indexOf('>', at);
    const from = gt > 0 ? gt + 1 : at;
    const body = stripHtml(html.slice(from, from + 16000));
    const cut = ['责任编辑', '免责声明', '风险提示', '（来源：', '东方财富网'].reduce((min, kw) => {
      const i = body.indexOf(kw);
      return i > 0 && i < min ? i : min;
    }, body.length);
    const text = body.slice(0, cut).trim();
    if (text.length > 40) return text.slice(0, 3000);
  }
  const desc = html.match(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i);
  return desc ? stripHtml(desc[1]).slice(0, 600) : '';
}

/* ---------------- 指数行情（腾讯行情，不消耗 Wind 积分） ----------------
   · 实时快照：最新价 / 涨跌幅 / 成交额
   · 日 K 线：算 20 日、60 日、年初至今涨跌幅
   指数没有可用的 PE/PB 口径，所以估值列不再展示。 */
const TX_REFERER = 'https://gu.qq.com/';

function num(v) {
  if (v === null || v === undefined || v === '' || v === '-') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// v_sh000001="1~上证指数~000001~最新~昨收~今开~成交量~...~涨跌额~涨跌幅~最高~最低~价/量/额~成交量~成交额(万元)~..."
async function fetchIndexQuotes(syms) {
  const text = await getText('https://qt.gtimg.cn/q=' + syms.join(','), { Referer: TX_REFERER }, 'gbk');
  const out = {};
  const re = /v_([a-z]{2}\d{6})="([^"]*)"/g;
  let m;
  while ((m = re.exec(text))) {
    const f = m[2].split('~');
    if (f.length < 38) continue;
    const amountWan = num(f[37]);
    out[m[1]] = {
      last: num(f[3]),
      pct: num(f[32]),
      amount: amountWan === null ? null : amountWan * 10000,
    };
  }
  return out;
}

async function fetchIndexKline(sym, limit) {
  const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + sym + ',day,,,' + (limit || 300) + ',qfq';
  const json = JSON.parse(await getText(url, { Referer: TX_REFERER }));
  const node = json && json.data && json.data[sym];
  const rows = (node && (node.day || node.qfqday)) || [];
  // [日期, 开, 收, 高, 低, 成交量]
  return rows.map((r) => ({ date: String(r[0]), close: num(r[2]) }))
    .filter((k) => k.date && k.close !== null);
}

function pctFrom(closes, baseIndex, last) {
  if (baseIndex < 0 || baseIndex >= closes.length || !last) return null;
  const base = closes[baseIndex];
  if (!base) return null;
  return Math.round(((last / base) - 1) * 10000) / 100;
}

/**
 * list: [{ code, name, sym }]，sym 形如 sh000001 / sz399006
 * 返回 [{ code, name, last, pct, d20, d60, ytd, amount, error }]
 */
async function fetchIndexBoard(list) {
  const items = Array.isArray(list) ? list : [];
  if (!items.length) return [];
  let quotes = {};
  try {
    quotes = await fetchIndexQuotes(items.map((it) => it.sym));
  } catch (e) { /* 快照失败时用 K 线收盘兜底 */ }

  const out = [];
  for (const it of items) {
    const q = quotes[it.sym] || null;
    let kline = [];
    let error = '';
    try {
      kline = await fetchIndexKline(it.sym, 300);
    } catch (e) {
      error = String((e && e.message) || e).slice(0, 120);
    }
    const closes = kline.map((k) => k.close);
    const lastClose = closes.length ? closes[closes.length - 1] : null;
    const last = q && q.last !== null ? q.last : lastClose;
    if (!q && lastClose === null) {
      out.push({ code: it.code, name: it.name, error: error || '行情接口无返回' });
      continue;
    }
    // 年初至今：以上年最后一个交易日收盘为基准
    const year = String(new Date().getFullYear());
    const firstThisYear = kline.findIndex((k) => k.date.slice(0, 4) === year);
    const ytdBase = firstThisYear > 0 ? firstThisYear - 1 : 0;
    out.push({
      code: it.code,
      name: it.name,
      last: last,
      pct: q ? q.pct : null,
      d20: pctFrom(closes, closes.length - 1 - 20, last),
      d60: pctFrom(closes, closes.length - 1 - 60, last),
      ytd: closes.length ? pctFrom(closes, ytdBase, last) : null,
      amount: q ? q.amount : null,
      error: '',
    });
  }
  return out;
}

module.exports = { searchEastmoney, fetchSinaFlash, fetchFullText, fetchIndexBoard, fetchFundAuthorArticles };
