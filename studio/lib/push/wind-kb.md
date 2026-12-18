# Wind MCP 取数知识库（推产品内置）

> 用途：给「问 AI 查路径」提供 Wind MCP 的完整取数规则。选路、参数、指标、重试都以本文件为准。
> 来源：wind-mcp-skill 的 SKILL.md / tool-contracts.md / indicators.md / error-codes.json 提炼。

## 0. 总纲

- **工具名以「实时工具目录」为准**：系统会在每次选路前用 `market_search_tools` 从 Wind 服务端检索真实工具名，服务端升级改名后自动跟随。本文件里的工具名只是当前快照，与实时目录冲突时一律以实时目录为准。
- 旧版工具名（`search_stocks`、`get_stock_price_indicators`、`get_stock_basicinfo`、`search_funds`、`natural_language_get_edb_data`、`get_index_basicinfo` 等）已下线，禁止输出。
- `params` 的 key 必须逐字来自实时目录里该工具的参数说明（以及第 4 节的通用形态），禁止写成 `code` / `ticker` / `symbol` / `sec_code` / `stock_code`。
- `indexes` 的值必须逐字来自第 5、6 节，禁止猜拼写、翻译、用英文缩写或 API 字段名。
- 只取用户这次要的那一个数；不要为了「更完整」追加用户没提到的指标。
- 需要先确认证券/指数代码时，用目录里的证券检索工具（`keyword` 查候选）；行情类工具一次只查一个标的，多只时用 `windCodes` 数组。

## 1. 数据服务分组（当前快照，可能随服务端升级变化）

| server_type | 覆盖范围 | 典型取数 |
| --- | --- | --- |
| `vserver_stock_research` | A股/港股/美股个股研究 | 选股、实时行情、财务、估值、资金流、技术、公司动态、板块表现 |
| `vserver_global_securities` | 全品种证券 | 行情快照、基础资料、财务、代码检索 |
| `vserver_index_data` | 指数 | 行情快照、K 线、估值（基本面） |
| `vserver_fund_research` | 基金 / ETF / LOF | 选基、净值、基础档案、技术指标 |
| `vserver_company_data` | 企业信息 | 股东、股权出质、经营异常、破产重整 |
| `vserver_financial_docs` | 公告 / 财经新闻 | 年报、季报、公告、新闻 |
| `vserver_edb_data` | 宏观 / 行业指标 | GDP、CPI、PPI、PMI、社融、M2、利率 |

不用于：台股、日股、韩股、欧股、汇率、期货盘口、加密货币、非金融数据。

## 2. 路由决策表（先定语义，再到实时目录选工具）

1. 公告 / 年报 / 季报 / 招股书 / 监管披露 → 目录里的公告检索工具（现为 `get_company_announcements`）
2. 新闻 / 媒体 / 快讯 / 报道 / 评论 / 消息 → 目录里的新闻检索工具（现为 `get_financial_news`）
3. 宏观或行业 EDB 指标 → 目录里的 EDB 工具（现为 `economic_query_indicator_series`，需 `question` + `observation` 或 `startDate/endDate`）
4. 选股 / 筛选股票，且用户没指定具体股票 → 目录里的选股工具（现为 `stock_screener`）
5. 选基 / 筛选基金，且用户没指定具体基金 → 目录里的选基工具（现为 `fund_screener`，参数 `query`）
6. 最新价 / 涨跌幅 / 成交量 / 成交额 / 换手率 / 市值 / 估值 / K 线 / 分钟线 / 「最近 N 天」「区间」「走势」→ 目录里的行情与 K 线工具（`get_index_price_indicators` / `get_index_kline` / `securities_get_price` / `stock_get_realtime_analysis`）
7. 财务 / 股本 / 股东 / 事件 / 技术 / 资金 / 估值 / 档案 / 成分 / 指数基本面 → 目录里对应的个股研究 / 指数 / 企业信息工具
8. 以上专项都不覆盖的结构化取数 → 目录里若有通用兜底工具才用

### 2.1 通用兜底只作最后手段

- 凡能映射到目录里专项工具的，必须用专项工具；标的再多也拆成多次调用后合并。
- 走势 / 区间历史一律走 K 线工具。
- 兜底工具首次调用：把用户原句**去掉所有空格后原样传入**，不得改写、概括、翻译或补用户没给的条件。
- 只有首次调用失败、返空或明显不匹配之后，才可改写或拆分 `question`。
- 一个问题只聚焦一个取数动作；需要先发现范围再对范围内成员二次取数时，必须显式分步。
- 不得因认证、额度、网络、后端不可用、命令传递、路由错误而改用兜底工具。

### 2.2 多步取数链（steps，最多 5 步）

需要「先查 A，再用 A 的返回值查 B」时必须输出多步，不能把两步塞进一条 params：

- 输出 `steps` 数组，每步 `{server, tool, params, pick, as, why}`。
- 后一步 params 用 `{{step1}}` / `{{step2}}` 引用前面步骤 `pick` 到的值。
- 每一步只做一个取数动作，`pick` 要能取到该步唯一的标量（成分股数量、代码、名称等）。
- 最多 5 步；超过就给「分段方案」：只输出第一段，并在 `reason` 说明后一段依赖哪个字段。
- 非末步结果会被缓存（默认 1 天），日常刷新只重跑末步，所以把「稳定的范围发现」放前面、把「易变的数」放最后。
- 禁止用 `analytics_data` 硬凑多步。

多步范例：

1. 先确认指数代码，再用代码取点位（当前工具名，实际以实时目录为准）：

```json
{"candidates":[{"steps":[
 {"server":"vserver_global_securities","tool":"securities_entities_lookup","params":{"keyword":"中证500","maxCount":5},"pick":{"col":"windCode","row":0,"num":false},"as":"step1","why":"先确认指数代码"},
 {"server":"vserver_index_data","tool":"get_index_price_indicators","params":{"windcode":"{{step1}}","indexes":"最新成交价"},"pick":{"col":"最新成交价","row":0,"num":true},"as":"step2","why":"用代码取最新点位"}
],"fmt":2,"reason":"先拿代码再取点位"}]}
```

2. 先筛规模最大的 ETF，再取它的净值（当前工具名，实际以实时目录为准）：

```json
{"candidates":[{"steps":[
 {"server":"vserver_fund_research","tool":"fund_screener","params":{"query":"跟踪中证500的规模最大的ETF"},"pick":{"col":"基金代码","row":0,"num":false},"as":"step1","why":"先选出规模最大的ETF"},
 {"server":"vserver_fund_research","tool":"fund_get_nav","params":{"windCodes":["{{step1}}"]},"pick":{"col":"单位净值","row":0,"num":true},"as":"step2","why":"用代码取单位净值"}
],"reason":"先筛后取"}]}
```

3. 时序数据取最新一根：

```json
{"candidates":[{"steps":[
 {"server":"vserver_index_data","tool":"get_index_kline","params":{"windcode":"000905.SH","begin_date":"{{caliber.yearStart.dash}}","end_date":"{{caliber.endDate.dash}}"},"pick":{"col":"MATCH","row":-1,"num":true},"as":"step1","why":"取今年以来最后一根日线的收盘价"}
],"fmt":2,"reason":"时序数据永远用 row:-1 取最新一行"}]}
```

### 2.3 刷新口径占位符（不要写死日期）

绑定会在每次抓取时实时求值口径。需要日期的地方用占位符，不要写死具体日期：

| 占位符 | 含义 | 示例值 |
| --- | --- | --- |
| `{{caliber.endDate}}` | 口径截止日 `yyyyMMdd` | `20251124` |
| `{{caliber.endDate.dash}}` | 同上，带横线 | `2025-11-24` |
| `{{caliber.reportDate}}` | 最近已披露报告期 `yyyyMMdd` | `20250930` |
| `{{caliber.year}}` | 口径年份 | `2025` |
| `{{caliber.anchor}}` | 每年固定日的月日 | `12-31` |

- 「最新 / 当前 / 截至现在」的日期一律用 `{{caliber.endDate}}`。
- 「最新财报 / 最近一期」用 `{{caliber.reportDate}}`。
- K 线的 `end_date`、宏观 EDB 的 `endDate` 都应绑口径占位符。
- 只有用户明确说「截至 2024 年末」这类固定日期时，才写死日期。

## 3. 工具总表（当前快照，实际以实时工具目录为准）

> 服务端会升级改名。选路时 tool_name 必须取自【实时工具目录】；下表只用于理解每个工具干什么。

| server_type | tool_name | 入参 |
| --- | --- | --- |
| `vserver_stock_research` | `stock_screener` | `question` |
| `vserver_stock_research` | `stock_get_realtime_analysis` | `windCode` |
| `vserver_stock_research` | `stock_get_company_finance_analysis` | `windCode` |
| `vserver_stock_research` | `stock_get_company_valuation` | `windCode` |
| `vserver_stock_research` | `stock_get_company_profile` | `windCode` |
| `vserver_stock_research` | `stock_get_company_updates` | `windCode` |
| `vserver_stock_research` | `stock_get_money_flow_analysis` | `windCode` |
| `vserver_stock_research` | `stock_get_technical_analysis` | `windCode` |
| `vserver_stock_research` | `stock_get_sector_realtime_analysis` | 板块 / 行业 / 主题名称或万得代码（见参数说明） |
| `vserver_stock_research` | `stock_get_market_realtime_analysis` | 市场名称（见参数说明） |
| `vserver_global_securities` | `securities_entities_lookup` | `keyword`（+`maxCount`） |
| `vserver_global_securities` | `securities_get_price` | `windCodes` 数组 |
| `vserver_global_securities` | `securities_get_profile` | 见参数说明 |
| `vserver_global_securities` | `securities_get_financials` | `windCode` |
| `vserver_index_data` | `get_index_price_indicators` | `windcode` + `indexes` |
| `vserver_index_data` | `get_index_kline` | `windcode` + `begin_date` + `end_date`（+`period` / `count`） |
| `vserver_index_data` | `get_index_fundamentals` | 见参数说明（指数代码） |
| `vserver_fund_research` | `fund_screener` | `query` |
| `vserver_fund_research` | `fund_get_nav` | `windCodes` 数组（+`asOfDate` / `includeFields`） |
| `vserver_fund_research` | `fund_get_basic_info` | `windCodes` 数组（见参数说明） |
| `vserver_fund_research` | `fund_get_listed_technical_indicators` | 基金代码 + 交易日（见参数说明） |
| `vserver_company_data` | `company_search_entity` | 企业名称 / 简称 / 曾用名 |
| `vserver_company_data` | `company_list_shareholder` | 企业名称 |
| `vserver_company_data` | `company_get_equity_pledged` | 企业名称 |
| `vserver_company_data` | `company_get_abnormal_operation` | 企业名称 |
| `vserver_company_data` | `company_get_bankruptcy_reorg` | 企业名称 |
| `vserver_financial_docs` | `get_company_announcements` | `query`（+`top_k`） |
| `vserver_financial_docs` | `get_financial_news` | `query`（+`top_k`） |
| `vserver_edb_data` | `economic_search_indicator` | `question` |
| `vserver_edb_data` | `economic_query_indicator_series` | `question` +（`observation` 或 `startDate`+`endDate`） |
| `vserver_edb_data` | `economic_get_indicator_series` | 已确认的 EDB 指标代码 |

## 4. 参数签名与 windcode 规则

| 工具组 | 入参 |
| --- | --- |
| 指数行情快照 | `{windcode, indexes}` |
| 单只标的 | `{windCode}` |
| 多只标的 | `{windCodes: ["510300.SH", "000001.OF"]}` |
| K 线 | `{windcode, begin_date, end_date, period?, count?}` |
| 选股 | `{question}` |
| 选基 | `{query}` |
| 证券检索 | `{keyword, maxCount?}` |
| 文档 RAG | `{query, top_k?}` |
| 宏观 EDB | `{question, observation}` 或 `{question, startDate, endDate}` |
| 企业信息 | 企业名称关键字（见参数说明） |

- 日期格式以工具参数说明为准：指数 K 线是 `yyyy-MM-dd`，宏观 EDB 是 `yyyy-MM-dd`。
- NL 字段（`question` / `query` / `keyword`）调用前去掉空白字符，不得为空或全空白。
- `windcode` 优先传用户给出的名称 / 简称 / 裸 6 位代码，让 Wind 做标的识别；**没有确定映射时不要瞎补后缀**。
- 只有用户明确给出标准代码和市场时才用带后缀代码：A股 `600519.SH`、`8XXXXX.BJ`；港股 `0700.HK`；美股 `AAPL.O`；场外基金 `005827.OF`；ETF/LOF `588200.SH`；指数 `000300.SH` / `000905.SH` / `HSI.HI`。
- 裸美股 ticker 只有在提示 `MARKET_TARGET_NOT_FOUND` 且语境明确是美股时，才可补 `.O` 重试一次；其它市场禁止套用。
- 带 `.HK` 的 5 位以 0 开头的代码由 CLI 自动只去一个前导 0。

## 5. 行情快照 indexes 归一与常用字段

### 5.1 CLI 归一部分高频别名（传原词也能过，但建议直接写规范名）

| 用户写法 | 归一后 |
| --- | --- |
| `最新价` / `收盘价` / `close` | `最新成交价` |
| `昨收` | `前收盘价` |
| `开盘价` / `open` | `今日开盘价` |
| `市盈率TTM` / `pe_ttm` | `市盈率(TTM)` |
| `总市值`（⚠ 会被归一成 `总市值2`，务必别裸写，见下方口径说明） | `总市值2` |
| `近一年收益率` | `近一年净值增长率` |

**市值口径（最容易取错的地方，必看）**：

- `总市值1` = 常规总市值。**Wind 客户端里显示的「总市值」就是它**（A+H 公司按总股本 × A 股价计）。
- `总市值2` = 含限售股口径。部分 A+H 公司会明显大于 `总市值1`（实测百济神州：`总市值1` ≈ 3332 亿，`总市值2` ≈ 4220 亿，差 27%）。
- `流通市值` = 实际流通股本口径，跟上面两个都可能差很远（百济神州仅约 315 亿）。

**默认规则**：用户只说「总市值 / 市值」时，`indexes` 必须显式写 `总市值1`（与 Wind 客户端、与用户看到的数字一致）。**绝对不能写裸「总市值」**——CLI 会把它归一到 `总市值2`，算出来的数会跟用户对不上。只有用户明确说「含限售股 / 含限售总市值」才传 `总市值2`；明确说「流通市值 / 自由流通市值」才传 `流通市值`。

### 5.2 常用候选（先定位，再逐字核对；这些不是默认字段集）

- 通用：`中文简称`、`最新成交价`、`前收盘价`、`今日开盘价`、`今日最高价`、`今日最低价`、`成交量`、`成交额`、`涨跌`、`涨跌幅`
- 股票：`换手率`、`量比`、`委比`、`涨停价`、`跌停价`、`52周最高`、`52周最低`、`总市值1`、`总市值2`、`流通市值`、`市盈率(TTM)`、`市盈率(LYR)`、`市盈率(预测)`、`市净率`、`市净率(LF)`、`股息率`
- 多周期：`5日涨跌幅`、`10日涨跌幅`、`20日涨跌幅`、`60日涨跌幅`、`120日涨跌幅`、`250日涨跌幅`、`年初至今涨跌幅`
- 基金：`IOPV`、`贴水率`、`基金最新份额`、`基金规模`、`最新净值`、`累计净值`、`七日年化收益率`、`近一年净值增长率`
- 指数：`成分股贡献点数`、`上涨家数`、`下跌家数`、`平盘家数`、`成交额`
- 盘口：`买一价`…`买五价`、`卖一价`…`卖五价`、`买一量`…、`卖一量`…

### 5.3 字段陷阱

1. 必须照抄字面：括号、全角、阿拉伯数字一字不差（`市盈率(TTM)`、`市净率(LF)`、`52周最高`、`5分钟涨跌幅`）。
2. `涨跌`（元）≠ `涨跌幅`（%）≠ `涨跌BP`（bp，债券专用）。
3. 品种专属字段传错品种会返空：净值 / IOPV / 基金规模 / 七日年化只适用于基金；成分股贡献点数 / 涨跌家数只适用于指数。
4. 词典列了不代表当前品种有数据；返空或报错时不要在快照工具里反复试拼写，直接切 NL 工具（`get_stock_technicals` / `get_index_technicals` / `get_stock_fundamentals` / `analytics_data`）。

### 5.4 NL 工具（`question` 类）有行数上限

`get_stock_basicinfo` / `get_index_basicinfo` / `get_fund_info` 这类「自然语言取数」工具，返回的是**样例表，单次最多约 100 行**（例如问「中证500成分股及所属中信一级行业」，只回前 100 支）。

因此：

1. 这类工具只能用来取**单点标量**（一条记录里的某个字段），例如某只股票的行业、某个指数的名称。
2. **禁止**拿它做「全量横截面统计」：成分股数量、去重后的行业个数、全市场加总、覆盖家数等。表被截断后统计出来的数字会偏小（实测中证500 只回 100 行，按行业去重得 24，而全量约 30），且不会报错，属于隐性错误。
3. 遇到「成分股覆盖多少个行业 / 多少只股票 / 全市场加总」这类需求，改用 `analytics_data`（兜底口径，覆盖全市场），或在 `why` 里明确写出「本结果仅基于接口返回的前 N 行」。

## 6. K 线与分钟行情

| 字段 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- |
| `windcode` | 是 | | 单个标的，禁止多代码 |
| `begin_date` | 是 | | `yyyyMMdd` |
| `end_date` | 是 | | `yyyyMMdd` |
| `count` | | | 正数从 begin_date 往后取 N 条；负数从 end_date 往前取 N 条 |
| `period` | | `"10"` | 见下表，必须是字符串数字 |
| `aftime` | | `"0"` | `"0"` 前复权，`"1"` 后复权 |
| `issusp` | | `"1"` | `"0"` 不含停牌，`"1"` 含停牌 |
| `afdate` | | | 复权基准日 `yyyyMMdd` |

`period` 枚举：`1`=1分、`3`=5分、`4`=10分、`5`=15分、`6`=30分、`7`=60分、`8`=120分、`9`=240分、`10`=日K、`11`=周K、`12`=月K、`13`=年K、`14`=季K、`15`=半年K。
`day` / `D` / `daily` / `日线` 会被归一为 `"10"`，`week` / `周线` → `"11"`，`month` / `月线` → `"12"`；其它字符串会被本地校验拦截，所以直接写数字。

分钟行情（`*_quote`）字段：`windcode`（必填）、`begin` / `end`（`yyyyMMdd`，可选）。

## 7. 领域 NL 工具（参数都是 `question`，写法「标的 + 业务问题」）

| 工具 | 取什么 |
| --- | --- |
| `stock_data.get_stock_basicinfo` | 公司档案、主营、行业、IPO、上市板 |
| `stock_data.get_stock_fundamentals` | 盈利、资产负债、利润、现金流、增长率、银行专项 |
| `stock_data.get_stock_equity_holders` | 股本、流通、前十大股东、实控人、限售 |
| `stock_data.get_stock_events` | 增发、配股、并购、ST、分红 |
| `stock_data.get_stock_technicals` | MACD、KDJ、RSI、BOLL、融资融券、龙虎榜 |
| `stock_data.get_risk_metrics` | Beta、Alpha、波动率、Sharpe、VaR |
| `fund_data.get_fund_info` / `get_fund_financials` / `get_fund_holdings` / `get_fund_performance` / `get_fund_holders` / `get_fund_company_info` | 基金档案 / 财务 / 重仓 / 业绩 / 持有人 / 管理公司 |
| `index_data.get_index_basicinfo` / `get_index_fundamentals` / `get_index_technicals` | 指数档案 / PE-PB 与分位 / 技术形态 |
| `bond_data.get_bond_basicinfo` / `get_bond_issuer_info` / `get_bond_market_data` / `get_bond_financial_data` | 债券档案 / 发债主体 / 估值久期 / 主体财务 |

## 8. 文档与宏观

- `financial_docs`：`{"query":"关键词","top_k":3}`；`query` 去空格。
- `economic_data.natural_language_get_edb_data`：`executionMode` 取 `search` / `fetch` / `searchFetch`（或中文 `仅搜索` / `仅提数` / `搜索并提数`）。
- 提数类（`fetch` / `searchFetch`）必须显式给 `beginDate` + `endDate`（`yyyyMMdd`）或 `observation`（近 N 期填 `"10"`，全量填 `"all"`）；两者互斥，不能只把时间范围写进 `question`。
- 示例：`{"executionMode":"searchFetch","question":"中国CPI同比","beginDate":"20240101","endDate":"20261231"}`

## 9. 错误码 → 修什么 / 能不能重试

| code | 处理 | 重试 |
| --- | --- | --- |
| `TEMPORARILY_UNAVAILABLE` | 保持工具与参数不变 | 原样重试一次 |
| `NETWORK_ERROR` | 参数没问题就稍后 | 原样重试一次 |
| `QUOTA_ERROR` | 额度/余额等待或换 Key；QPS 限流等 3-5 秒 | 仅 QPS 可原样重试一次 |
| `INVALID_PARAM_NAME` | 按工具总表修正字段名或补必填 | 改后一次 |
| `INVALID_PARAM_VALUE` | 核对日期 / 枚举 / windcode；`indexes` 回查词典 | 改后一次 |
| `PARAM_TYPE_ERROR` | `windcode` 只留单个字符串；`indexes` 用英文逗号拼接 | 改后一次 |
| `PARAM_VALIDATION_ERROR` | 核对字段名、必填、日期、单标的、枚举 | 改后一次 |
| `PERIOD_PARSE_ERROR` | 只修 `period`：日 `"10"`、周 `"11"`、月 `"12"` | 改后一次 |
| `ROUTE_ERROR` | 按路由决策表重选合法 server/tool | 改后一次 |
| `USAGE_ERROR` / `INVALID_PARAMS_JSON` | 只修命令形态或 JSON 转义，不动业务字段 | 改后一次 |
| `MARKET_TARGET_NOT_FOUND` | 换更明确的单个名称；仅美股语境裸 ticker 可补 `.O` | 改后一次 |
| `EDB_INDICATOR_NOT_FOUND` | 只把 `question` 改短、改成单个标准指标名（补地区/口径/来源） | 改后一次 |
| `NO_RESULTS` | 保持工具，只调一个关键词 / 时间范围 / 粒度 | 改后一次 |
| `TOOL_RUNTIME_ERROR` | 按 detail 定位（请求过大 / 字段不支持 / 数据未覆盖），只修该项 | 改后一次 |
| `AUTH_ERROR` | 配 Key，不要换工具绕过 | Key 修好后一次 |
| `SETUP_ERROR` / `UNKNOWN` | 保留 detail 原文，不猜参数、不换工具 | 定位到明确项后一次 |

通用纪律：**除 `TEMPORARILY_UNAVAILABLE` / `NETWORK_ERROR` / QPS 限流外，一律禁止原样重试**；只改当前错误域内的那一项；重试最多一次。

## 10. 本项目 pick 约定

- `pick.col` 写返回列名的**关键字**（如 `"总市值"`、`"最新成交价"`），不要猜完整列名或带单位的长名。
- `pick.row` 默认 0（第一行）；多行数据要取某一行时按 0 起算。
- `pick.num`：要数字时 `true`；要取文字（如简称、状态、报告期）时 `false`。
- 单位换算交给 `scale` / `prefix` / `suffix` / `fmt`，不要写进 `params`。

## 11. 整表取数（图表一次抓多行，不要逐格取）

图表组件（柱状 / 折线 / 环形 / 雷达 / 表格 / 自定义图）接 Wind 时，走的是**整表绑定**，不是逐格绑定。
一次工具调用返回整张表 → 按列角色拆出「名称列 + 一个或多个数值列」→ 确定性变换 → 适配成图表行结构 → 整体写回。
**禁止**把它拆成「一个行业一次调用」；一个问句就要一次拿到前十大行业。

### 11.1 绑定形态（`block.bind['@rows']`）

```json
{
  "kind": "table", "source": "wind",
  "server": "vserver_stock_research", "tool": "stock_screener",
  "params": { "question": "中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量和权重占比" },
  "caliber": { "mode": "latest" },
  "table": { "index": 0 },
  "columns": { "name": "行业|中信一级|名称", "value": ["占比|权重|市值占比"] },
  "transform": [
    { "op": "dropRows", "col": "name", "match": "^(合计|总计|全部)$" },
    { "op": "sort", "by": "value", "order": "desc" },
    { "op": "limit", "n": 10 },
    { "op": "round", "col": "value", "to": 2 }
  ],
  "apply": { "shape": "bar", "unit": "%", "seriesNames": ["权重占比"] }
}
```

- `server` / `tool` / `params` 的写法与单点取数完全一致（见第 2、3 节），只是**允许返回多行**。
- `table.index`：一个问句可能回多张表，取第几张（0 起）。
- `columns.name`：名称列的**关键字**，用 `a|b|c` 表示「命中任一即算」。`columns.value` 是字符串数组，数组长度＝多系列个数。
- `apply.shape`：目标图形，必须是该组件支持的形状；`unit` 写单位（`%` / `亿` / `只`），`seriesNames` 给多系列命名。

### 11.2 transform 算子白名单（只认这些，别自造）

| op | 参数 | 作用 |
| --- | --- | --- |
| `dropRows` | `col` + `match`（正则） | 删掉合计 / 总计行 |
| `keepRows` | `col` + `match` | 只保留命中行 |
| `sort` | `by`（默认取首个数值列）+ `order: desc/asc` | 排序，数字优先、中文按拼音兜底 |
| `limit` | `n`（默认 10，上限 200） | 只留前 N 行 |
| `percent` | `col` / `by` | 归一成百分比 |
| `round` | `col` + `to` | 保留小数位 |
| `rename` | `col` + `to` | 改名称列显示 |
| `derive` | `col` + `expr` | 派生列（四则运算） |
| `code` | `col` | 去掉代码后缀等 |

### 11.3 各形状落盘结构（shapeRows）

| shape | 写入 content |
| --- | --- |
| `bar` / `line` | `{ rows: [{ name, values: [...] }], series: [...] }`（多系列时 values 补齐到列数） |
| `donut` | `{ rows: [{ name, value }] }` |
| `radar` | `{ dims: '维度1/维度2/…', rows: [{ name: 系列名, value: 'v1/v2/…' }] }`（**行名做轴、数值列做序列**） |
| `ps-tb` | `{ head: '指标|A|B', rows: [{ k, vals: [...] }] }` |
| `chart-studio` | `{ spec: { type, columns, series, rows } }` |

### 11.4 校验铁律（validateTable）

- 取不到任何数据行 ＝ **致命**：不落盘、保留旧数据、提示原因。
- 行数 > 60 截断并告警；数值命中率 < 80% 告警。
- 占比类合计不在 100±1 告警（多系列、只取前十时合计本就不等于 100，属正常提示）。
- 与上次抓取的数值合计相差 > 5 倍或 < 20% 告警（防口径突变）。
- 失败一律保留旧数据，不把图表清空。

### 11.5 stock_screener 一次出表的实测口径

问句：`中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量、总市值和权重占比`
返回列（实测）：`中信一级行业名称 | 该行业中证500成份股数量 | 该行业中证500成份股总市值2 | 该行业中证500成份股权重合计`
→ 所以 `columns.name` 用 `行业|中信一级|名称`，`columns.value` 用 `占比|权重|市值占比` 或 `总市值` / `数量|成分股数`。
排序 + `limit:10` 即「前十大行业」。这是「一次调用 → 一张表 → 直接填图表」的标准模板。

