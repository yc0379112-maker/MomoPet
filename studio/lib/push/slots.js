/* 推产品 · 空白楼层槽位表（按母本自然楼层切分）
 *
 * 一个槽位 = 一整层楼，不是一个零碎组件。
 * 楼层内部按母本的自然结构摆好若干块：版块标题 → 正文 → 图表 → 来源 / 风险提示。
 * 母本第 5 节就是「一层两图两来源」，第 6、7 节是「固定原图」，所以每层的块数不一样，
 * 这也是为什么槽位里用 blocks 数组描述，而不是单一 tpl。
 *
 * 字段：
 *   id        槽位唯一 id
 *   name      给人看的楼层名
 *   section   对应母本第几节（1~8），只用于语义提示和排序
 *   freq      high 短期热点 / mid 中期数据 / fixed 长期固定
 *   fixed     true 表示整层内容固定，AI 只许原样照抄
 *   preset    对应 tpl.js 的版式预设 key，插入画布时用它生成楼层外壳与块骨架
 *   want      给 AI 的检索指令：这一层楼整体要装什么
 *   blocks    这一层由哪些块组成，按渲染顺序
 *     k         块 key，AI 输出时原样照抄，用来定位灌哪一块
 *     tpl       tpl.js 里的组件 key
 *     fixed     true 表示这一块必须逐字照抄
 *     want      这一块要什么内容
 *     schemaHint 这一块的 JSON 形状
 *   dataHint  这类数据一般从哪个 Wind 接口来（给人工核对用）
 */
(function () {
  'use strict';

  var SLOTS = [
    /* ---------- 1 头图 ---------- */
    {
      id: 'f1-hero',
      name: '头图',
      section: 1,
      freq: 'high',
      preset: 'hero',
      want: '整张长图的开头：一个主标题 + 一句副标题。主标题 10~20 字，紧扣母本开篇讲的主线；副标题一句话说清这期为什么值得看',
      blocks: [
        {
          k: 'title',
          tpl: 'heading-xl',
          want: '当期主标题，10~20 字，紧扣母本开篇主线（不是固定品牌标语）',
          schemaHint: '{"text":"主标题"}'
        },
        {
          k: 'lead',
          tpl: 'text-body',
          want: '副标题或开篇导语，1~2 句',
          schemaHint: '{"text":"副标题"}'
        }
      ]
    },

    /* ---------- 2 热点速递 ---------- */
    {
      id: 'f2-hotspot',
      name: '热点速递',
      section: 2,
      freq: 'high',
      preset: 'hotspot',
      want: '一层标准的「标题 + 正文 + 图 + 来源」的热点层：版块标题、成段正文、一张当期数据图、一行数据来源',
      blocks: [
        {
          k: 'head',
          tpl: 'heading-l',
          want: '这一层的版块标题文字。只写这一层真正想说的那句话，不要写「第X楼层」「热点速递」「版块标题」这类编号或类型名',
          schemaHint: '{"kicker":"英文小标签，可空","text":"版块标题"}'
        },
        {
          k: 'body',
          tpl: 'text-body',
          want: '这一层的成段正文说明，原样保留，不许压缩改写',
          schemaHint: '{"text":"正文（按原文顺序，可换行分段）"}'
        },
        {
          k: 'chart',
          tpl: 'chart-bar',
          want: '母本这一层的图标题与图表数据。分组柱就按母本的分组写 rows：一个分组一条 row，values 依次对应 series；单系列柱就一个 series',
          schemaHint: '{"title":"图标题（写竖线可做双色：竖线前红、后面墨黑）","unit":"单位，可空","series":["系列一"],"rows":[{"name":"分类/分组名","values":[纯数字],"note":"柱下小字，可空"}]}；values 个数必须等于 series 个数，一律纯数字',
          dataHint: 'index_data / stock_data 对应序列'
        },
        {
          k: 'src',
          tpl: 'source-s',
          fixed: true,
          want: '这一层的数据来源与口径说明行，母本写什么就照抄什么，一个字都不许改',
          schemaHint: '{"text":"数据来源：…"}'
        }
      ]
    },

    /* ---------- 3 第一楼层：核心三指标 ---------- */
    {
      id: 'f3-kpi',
      name: '第一楼层 · 核心三指标',
      section: 3,
      freq: 'mid',
      preset: 'circle3',
      want: '一层「标题 + 正文 + 三圆卡 + 来源」的指标层：三个带单位的核心数值、一段解读、一行来源',
      blocks: [
        {
          k: 'head',
          tpl: 'heading-l',
          want: '这一层的版块标题，点出这一层的卖点。不要写「第X楼层」「热点速递」这类编号或类型名',
          schemaHint: '{"kicker":"英文小标签，可空","text":"版块标题"}'
        },
        {
          k: 'body',
          tpl: 'text-body',
          want: '这一层对三个指标的解读正文，原样保留',
          schemaHint: '{"text":"正文（按原文顺序，可换行分段）"}'
        },
        {
          k: 'kpi',
          tpl: 'kpi-circle-3',
          want: '三个成分股层面的核心指标，每个都要带单位。典型组合：成分股市值中位数（亿元）、专精特新占比（%）、成分股数量（个）；母本不足 3 个就整块不填',
          schemaHint: '{"items":[{"v":"数值","u":"单位","l":"标签"}]}，固定 3 项，v 只写数字本体，单位一律拆到 u',
          dataHint: 'index_data/get_index_fundamentals（市值中位数）、成分股名单统计（专精特新占比、数量）'
        },
        {
          k: 'src',
          tpl: 'source-s',
          fixed: true,
          want: '这一层的数据来源与口径说明行，照抄母本',
          schemaHint: '{"text":"数据来源：…"}'
        }
      ]
    },

    /* ---------- 4 盈利轨迹 ---------- */
    {
      id: 'f4-growth',
      name: '盈利轨迹 · 多年柱',
      section: 4,
      freq: 'mid',
      preset: 'growth',
      want: '一层「标题 + 正文 + 多年柱状图 + 来源」的盈利层：按年份排的净利润序列，柱顶标数值、柱下标同比，多指数对比就做分组柱',
      blocks: [
        {
          k: 'head',
          tpl: 'heading-l',
          want: '这一层的版块标题。不要写「第X楼层」「热点速递」这类编号或类型名',
          schemaHint: '{"kicker":"英文小标签，可空","text":"版块标题"}'
        },
        {
          k: 'body',
          tpl: 'text-body',
          want: '这一层的解读正文，原样保留',
          schemaHint: '{"text":"正文（按原文顺序，可换行分段）"}'
        },
        {
          k: 'chart',
          tpl: 'chart-bar',
          want: '按年份排列的净利润 / 归母净利润序列；母本给了几个年份就画几根柱；同一分类下有多家指数对比时，把指数名放进 series 做分组柱',
          schemaHint: '{"title":"图标题，写竖线可做双色","unit":"亿元","series":["中证500"],"rows":[{"name":"2023","values":[5303],"note":"-"}],"colors":["#4A90E2"]}；name 是分类（年份 / 季度＋报告期），note 是柱下小字，values 个数必须等于 series 个数；colors 逐系列配色（不写则自动），正增长蓝 / 由负转正绿 / 预测红',
          dataHint: 'index_data 或 stock_data 的净利润与同比序列'
        },
        {
          k: 'src',
          tpl: 'source-s',
          fixed: true,
          want: '这一层的数据来源与口径说明行，照抄母本',
          schemaHint: '{"text":"数据来源：…"}'
        }
      ]
    },

    /* ---------- 5 第二楼层：结构 + 贡献（一层两图两来源） ---------- */
    {
      id: 'f5-dual',
      name: '第二楼层 · 结构 + 贡献',
      section: 5,
      freq: 'mid',
      preset: 'dual',
      want: '一层含两张图的楼层：标题、正文、环形图（结构占比）＋环形图来源、柱状图（行业贡献排行）＋柱状图来源。两段来源各自独立',
      blocks: [
        {
          k: 'head',
          tpl: 'heading-l',
          want: '这一层的版块标题。不要写「第X楼层」「热点速递」这类编号或类型名',
          schemaHint: '{"kicker":"英文小标签，可空","text":"版块标题"}'
        },
        {
          k: 'body',
          tpl: 'text-body',
          want: '这一层的解读正文，原样保留',
          schemaHint: '{"text":"正文（按原文顺序，可换行分段）"}'
        },
        {
          k: 'donut',
          tpl: 'chart-donut',
          want: '板块 / 行业 / 市值段的权重结构占比，各段之和为 100；母本若给了行业归类提示（如「新质生产力行业」对「顺周期行业」），一并带上做左右标注卡',
          schemaHint: '{"title":"中证500|行业分布","rows":[{"name":"分段名","value":数值}],"callouts":[{"side":"left","t":"标题","s":"副标题","d":"举例"}]}；合计不足 100 的差额补一个 name 含「其他」的分段，会自动置灰；callouts 最多左右各一张，side 写 left / right',
          dataHint: 'index_data 行业权重接口'
        },
        {
          k: 'donutSrc',
          tpl: 'source-s',
          fixed: true,
          want: '环形图这一段的数据来源与口径说明行，照抄母本',
          schemaHint: '{"text":"数据来源：…"}'
        },
        {
          k: 'top10',
          tpl: 'chart-bar',
          want: '行业贡献度排行前 10，按贡献点从大到小；竖向柱状图，图上不标具体数值；少于 10 个行业就用母本给的个数',
          schemaHint: '{"title":"行业贡献排行TOP10","unit":"贡献点","horizontal":0,"tri":1,"style":"grid","series":["贡献点"],"rows":[{"name":"行业名","values":[数值]}]}',
          dataHint: 'index_data 行业贡献度接口'
        },
        {
          k: 'top10Src',
          tpl: 'source-s',
          fixed: true,
          want: '柱状图这一段的数据来源、统计区间与口径说明行，照抄母本',
          schemaHint: '{"text":"数据来源：…"}'
        }
      ]
    },

    /* ---------- 6 第三楼层：固定原图 ---------- */
    {
      id: 'f6-fixed',
      name: '第三楼层 · 固定原图',
      section: 6,
      freq: 'fixed',
      fixed: true,
      preset: 'fixedimg',
      want: '一层「标题 + 正文 + 固定原图」的楼层：母本明确写了「固定素材 / 不重绘」时，只能放原图，不能重新画图',
      blocks: [
        {
          k: 'head',
          tpl: 'heading-l',
          fixed: true,
          want: '这一层的版块标题，逐字照抄；母本若写成「第三楼层：…」这种编号前缀，把编号前缀去掉，只留冒号后面的标题',
          schemaHint: '{"kicker":"英文小标签，可空","text":"版块标题"}'
        },
        {
          k: 'body',
          tpl: 'text-body',
          fixed: true,
          want: '这一层的正文，逐字照抄',
          schemaHint: '{"text":"正文（按原文顺序，可换行分段）"}'
        },
        {
          k: 'img',
          tpl: 'image-free',
          fixed: true,
          want: '母本标注「固定素材 / 不重绘」的原图，只能放原图地址，不能重绘',
          schemaHint: '{"src":"图片地址，照抄母本括号里的路径","alt":"图片中文描述"}'
        }
      ]
    },

    /* ---------- 7 「指」在超额 ---------- */
    {
      id: 'f7-alpha',
      name: '「指」在超额',
      section: 7,
      freq: 'fixed',
      fixed: true,
      preset: 'alpha',
      want: '一层「版块标题 + 固定信息图」的楼层：母本里是整版原图，图内文字只用来核对，渲染时以原图为准',
      blocks: [
        {
          k: 'head',
          tpl: 'heading-l',
          fixed: true,
          want: '这一层的版块标题，逐字照抄；母本若写成「第三楼层：…」这种编号前缀，把编号前缀去掉，只留冒号后面的标题',
          schemaHint: '{"kicker":"英文小标签，可空","text":"版块标题"}'
        },
        {
          k: 'img',
          tpl: 'image-free',
          fixed: true,
          want: '整版信息图原图地址，照抄母本括号里的路径',
          schemaHint: '{"src":"图片地址","alt":"图片中文描述"}'
        }
      ]
    },

    /* ---------- 8 风险提示 ---------- */
    {
      id: 'f8-risk',
      name: '风险提示',
      section: 8,
      freq: 'fixed',
      fixed: true,
      preset: 'risk',
      want: '一层合规声明：标题 + 风险提示 / 免责声明原文',
      blocks: [
        {
          k: 'head',
          tpl: 'heading-l',
          fixed: true,
          want: '风险提示段的标题，通常就是「风险提示」四个字',
          schemaHint: '{"kicker":"","text":"风险提示"}'
        },
        {
          k: 'body',
          tpl: 'text-body',
          fixed: true,
          want: '风险提示 / 免责声明原文，必须逐字照抄，一个字都不许改、不许删、不许合并',
          schemaHint: '{"text":"风险提示原文"}'
        }
      ]
    }
  ];

  var SECTION_NAME = {
    1: '头图',
    2: '热点速递',
    3: '第一楼层',
    4: '盈利轨迹',
    5: '第二楼层',
    6: '第三楼层',
    7: '「指」在超额',
    8: '风险提示'
  };

  var FREQ_NAME = { high: '短期', mid: '中期', fixed: '长期' };

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function blockCount(s) {
    return (s.blocks || []).length;
  }

  function list() {
    return SLOTS.map(function (s) { return clone(s); });
  }

  function byId(id) {
    for (var i = 0; i < SLOTS.length; i++) {
      if (SLOTS[i].id === id) return clone(SLOTS[i]);
    }
    return null;
  }

  /* 传给模型的最小清单：不带 dataHint，省 token */
  function brief(ids) {
    var want = Array.isArray(ids) && ids.length ? ids : null;
    return SLOTS.filter(function (s) {
      return !want || want.indexOf(s.id) >= 0;
    }).map(function (s) {
      return {
        id: s.id,
        name: s.name,
        section: SECTION_NAME[s.section] || '',
        freq: s.freq,
        preset: s.preset,
        fixed: !!s.fixed,
        want: s.want,
        blocks: (s.blocks || []).map(function (b) {
          return {
            k: b.k,
            tpl: b.tpl,
            fixed: !!b.fixed,
            want: b.want,
            schemaHint: b.schemaHint
          };
        })
      };
    });
  }

  module.exports = {
    SLOTS: SLOTS,
    SECTION_NAME: SECTION_NAME,
    FREQ_NAME: FREQ_NAME,
    list: list,
    byId: byId,
    brief: brief,
    blockCount: blockCount
  };
})();
