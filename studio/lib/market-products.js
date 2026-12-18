// 博道在售产品（营销口径）+ 板块词表 + 匹配原则
// 产品代码以博道基金工作室知识库 fundData.ts 为准（2026/7/6），卖点沿用营销口径。

const SECTORS = [
  { name: '半导体/芯片', keywords: ['半导体', '芯片', '集成电路', '光刻机', '晶圆', '存储', '国产替代', '中芯国际', '长鑫科技', '先进封装'] },
  { name: 'AI/人工智能', keywords: ['AI', '人工智能', '大模型', '算力', '光通信', 'CPO', '英伟达', 'deepseek', 'ChatGPT', 'AI应用', '智能体'] },
  { name: '新能源/光伏', keywords: ['新能源', '光伏', '风电', '储能', '锂电', '宁德时代', '比亚迪', '电池', '充电桩', '固态电池'] },
  { name: '消费/白酒', keywords: ['消费', '白酒', '食品饮料', '家电', '茅台', '五粮液', '消费复苏', '以旧换新', '内需'] },
  { name: '消费电子', keywords: ['消费电子', '手机', '立讯精密', '苹果', '华为', '折叠屏', '智能穿戴'] },
  { name: '金融/银行', keywords: ['银行', '券商', '保险', '金融', '中国太保', '降准', '降息', 'LPR', '券商合并'] },
  { name: '医药/生物', keywords: ['医药', '生物医药', '创新药', '医疗器械', 'CXO', '药明康德', '恒瑞医药', '集采'] },
  { name: '红利/高股息', keywords: ['红利', '高股息', '分红', '公用事业', '煤炭', '电力', '央国企', '市值管理'] },
  { name: '科创板', keywords: ['科创板', '科创50', '硬科技', '专精特新', '小巨人'] },
  { name: '互联网/港股', keywords: ['互联网', '港股', '腾讯', '阿里巴巴', '美团', '恒生科技', '中概股'] },
  { name: '机器人/智能制造', keywords: ['机器人', '智能制造', '工业母机', '自动化', '人形机器人'] },
  { name: '稀土/有色金属', keywords: ['稀土', '有色金属', '北方稀土', '紫金矿业', '黄金', '铜', '涨价'] },
  // 仅用于识别并剔除与产品无关联的资讯，不映射任何产品
  { name: '房地产/地产链', keywords: ['房地产', '地产', '房企', '楼市', '房贷', '住建部', '土地出让', '保交楼'] },
];

// name 营销常用名；code 主推份额；codes 全部份额；tracking 跟踪指数/方向；pitch 一句话卖点；
// sectors 对应上面的板块名；keys 额外匹配词（指数名、风格、宏观词）
const PRODUCTS = [
  { name: '博道沪深300指数增强', code: '007044', codes: '007044/007045', tracking: '沪深300', pitch: '大盘蓝筹，金融消费底仓', sectors: ['金融/银行', '消费/白酒'], keys: ['沪深300', '大盘', '蓝筹', '宏观', '政策', '降准', '降息'] },
  { name: '博道中证500指数增强', code: '006593', codes: '006593/006594', tracking: '中证500', pitch: '中盘成长，行业均衡', sectors: ['半导体/芯片', '新能源/光伏', '医药/生物', '稀土/有色金属'], keys: ['中证500', '中盘', '周期', '资源', '涨价'] },
  { name: '博道中证1000指数增强', code: '017644', codes: '017644/017645', tracking: '中证1000', pitch: '小盘成长，专精特新', sectors: ['科创板', '机器人/智能制造'], keys: ['中证1000', '小盘', '专精特新', '小巨人'] },
  { name: '博道中证A500指数增强', code: '022745', codes: '022745/022746', tracking: '中证A500', pitch: '新宽基，行业中性', sectors: [], keys: ['A500', '宽基', '宏观', '政策', '均衡'] },
  { name: '博道中证800指数增强', code: '023499', codes: '023499/023500', tracking: '中证800', pitch: '大中盘全覆盖', sectors: [], keys: ['中证800', '宽基'] },
  { name: '博道上证科创板综合指数增强', code: '023901', codes: '023901/023902', tracking: '科创综指', pitch: '科创板，硬科技', sectors: ['科创板', '半导体/芯片', 'AI/人工智能'], keys: ['科创', '硬科技'] },
  { name: '博道沪深300指数量化增强', code: '022867', codes: '022866/022867', tracking: '沪深300', pitch: '量化增强大盘', sectors: ['金融/银行'], keys: ['沪深300', '大盘', '量化'] },
  { name: '博道叁佰智航', code: '007470', codes: '007470/007471', tracking: '沪深300', pitch: '沪深300量化精选', sectors: ['金融/银行', '消费/白酒'], keys: ['沪深300', '大盘'] },
  { name: '博道伍佰智航', code: '007831', codes: '007831/007832', tracking: '中证500', pitch: '中证500量化精选', sectors: ['半导体/芯片', '新能源/光伏', '医药/生物'], keys: ['中证500', '中盘'] },
  { name: '博道远航混合', code: '007126', codes: '007126/007127', tracking: '全市场', pitch: '全市场量化，灵活配置', sectors: ['互联网/港股'], keys: ['海外', '美股', '港股', '全市场'] },
  { name: '博道久航混合', code: '008318', codes: '008318/008319', tracking: '全市场', pitch: '全市场量化，稳健成长', sectors: [], keys: ['海外', '全市场'] },
  { name: '博道启航混合', code: '006160', codes: '006160/006161', tracking: '全市场', pitch: '全市场量化，均衡配置', sectors: [], keys: ['全市场', '均衡'] },
  { name: '博道消费智航', code: '010998', codes: '010998/018695', tracking: '消费', pitch: '消费升级 + 内需复苏', sectors: ['消费/白酒', '消费电子'], keys: ['消费', '白酒', '家电', '内需', '以旧换新'] },
  { name: '博道成长智航', code: '013641', codes: '013641/013642', tracking: '成长', pitch: '成长风格，科技 + TMT', sectors: ['AI/人工智能', '半导体/芯片', '消费电子'], keys: ['成长', '科技', 'TMT'] },
  { name: '博道红利智航', code: '019124', codes: '019124/019125', tracking: '红利', pitch: '高股息 + 红利防御', sectors: ['红利/高股息'], keys: ['红利', '高股息', '分红', '央国企', '防御'] },
  { name: '博道大盘价值', code: '021915', codes: '021915/021916', tracking: '大盘价值', pitch: '大盘价值，低估值蓝筹', sectors: ['金融/银行', '红利/高股息'], keys: ['价值', '低估值', '蓝筹'] },
  { name: '博道大盘成长', code: '022003', codes: '022003/022004', tracking: '大盘成长', pitch: '大盘成长，龙头白马', sectors: ['新能源/光伏', 'AI/人工智能', '消费电子'], keys: ['成长', '龙头', '白马'] },
  { name: '博道嘉泰回报混合', code: '008208', codes: '008208', tracking: '灵活配置', pitch: '灵活配置，价值成长兼顾', sectors: ['AI/人工智能', '消费/白酒', '互联网/港股'], keys: ['港股', '宏观', '政策'] },
  { name: '博道嘉瑞混合', code: '008467', codes: '008467/008468', tracking: '灵活配置', pitch: '灵活配置，精选个股', sectors: ['新能源/光伏', '半导体/芯片', '消费/白酒', '医药/生物'], keys: ['消费', '医药'] },
  { name: '博道盛彦混合', code: '012124', codes: '012124/012125', tracking: '科技创新', pitch: '偏股混合，科技创新', sectors: ['半导体/芯片', '新能源/光伏', 'AI/人工智能'], keys: ['科技', '半导体'] },
  { name: '博道惠泰优选混合', code: '016840', codes: '016840/016841', tracking: '精选龙头', pitch: '偏股混合，精选龙头', sectors: ['新能源/光伏'], keys: ['龙头'] },
  { name: '博道卓远混合', code: '006511', codes: '006511/006512', tracking: '稳健价值', pitch: '灵活配置，稳健价值', sectors: ['稀土/有色金属'], keys: ['周期', '资源'] },
  { name: '博道嘉丰混合', code: '010967', codes: '010967/010968', tracking: '行业轮动', pitch: '偏股混合，行业轮动', sectors: ['新能源/光伏', '消费/白酒', '互联网/港股'], keys: ['轮动'] },
  { name: '博道安远6个月持有期混合', code: '008547', codes: '008547', tracking: '偏债', pitch: '偏债混合，稳健防御', sectors: [], keys: ['防御', '避险', '降息', '债券'] },
  { name: '博道和瑞多元稳健6个月持有混合', code: '016637', codes: '016637/016638', tracking: '偏债', pitch: '偏债混合，多元配置', sectors: [], keys: ['防御', '避险'] },
  { name: '博道和祥多元稳健债券', code: '017134', codes: '017134/017135', tracking: '二级债基', pitch: '固收+，债券为主', sectors: [], keys: ['防御', '债券', '降息'] },
  { name: '博道和裕多元稳健30天持有债券', code: '021323', codes: '021323/021324', tracking: '短债', pitch: '短期债券，低波动', sectors: [], keys: ['防御', '货币', '流动性'] },
  { name: '博道和盈利率债', code: '023356', codes: '023356/023357', tracking: '利率债', pitch: '利率债，纯债配置', sectors: [], keys: ['降息', '降准', '利率', '债券', '国债'] },
  { name: '博道中证同业存单AAA指数7天持有', code: '019037', codes: '019037', tracking: '货币增强', pitch: '货币增强，流动性管理', sectors: [], keys: ['流动性', '货币', '存单'] },
];

// 营销匹配原则：标题命中 when 里的词时，按顺序给这些产品加权
const RULES = [
  { when: ['AI', '算力', '半导体', '芯片', '大模型'], products: ['博道上证科创板综合指数增强', '博道成长智航', '博道盛彦混合'] },
  { when: ['新能源', '光伏', '储能', '锂电', '电力设备'], products: ['博道中证500指数增强', '博道伍佰智航', '博道惠泰优选混合'] },
  { when: ['白酒'], products: ['博道消费智航', '博道嘉瑞混合'] },
  { when: ['医药', '创新药'], products: ['博道嘉瑞混合'] },
  { when: ['高股息', '红利指数'], products: ['博道红利智航', '博道大盘价值'] },
  { when: ['稀土', '有色金属'], products: ['博道中证500指数增强', '博道卓远混合'] },
];

// 排除不能单独证明板块或产品关联的宽泛词；海外央行黄金消息不等于国内货币政策或有色板块。
const GENERIC_WORDS = new Set(['存储', '国产替代', '消费', '金融', '降准', '降息', '分红', '电力', '央国企', '市值管理', '苹果', '华为', '铜', '涨价', '宏观', '政策', '财政', '科技', '海外', '美股', '特朗普', '周期', '资源', '避险', '防御', '波动', '回调', '风险', '大盘', '中盘', '小盘', '宽基', '均衡', '量化', '全市场', '成长', '价值', '龙头', '白马', '轮动', '货币', '流动性', '利率']);
function matches(text, word) {
  if (word === 'AI') return /(?:^|[^a-zA-Z])AI(?:$|[^a-zA-Z])/i.test(text);
  if (GENERIC_WORDS.has(word)) return false;
  if (word === '黄金' && /央行|美联储|海外|全球|国际|外国|各国/.test(text)) return false;
  return text.indexOf(word) >= 0;
}

/** 板块识别：标题命中权重 2，正文命中权重 1，取前 2 个板块 */
function detectSectors(title, content) {
  const t = String(title || '');
  const c = String(content || '').slice(0, 800);
  const combined = t + ' ' + c;
  const hits = [];
  SECTORS.forEach((s) => {
    let n = 0;
    s.keywords.forEach((k) => {
      if (k === '黄金' && !matches(combined, k)) return;
      if (matches(t, k)) n += 2;
      else if (matches(c, k)) n += 1;
    });
    if (n > 0) hits.push({ name: s.name, score: n });
  });
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, 2).map((h) => h.name);
}

/** 产品匹配：板块重合 + 关键词 + 营销原则，取前 2 只 */
function matchProducts(title, content, sectors) {
  const t = String(title || '');
  const text = t + ' ' + String(content || '').slice(0, 500);
  const scored = PRODUCTS.map((p) => {
    let s = 0;
    (sectors || []).forEach((sec) => { if (p.sectors.indexOf(sec) >= 0) s += 3; });
    p.keys.forEach((k) => {
      if (matches(t, k)) s += 2;
      else if (matches(text, k)) s += 1;
    });
    return { p: p, s: s };
  });
  RULES.forEach((r) => {
    if (!r.when.some((w) => matches(t, w))) return;
    r.products.forEach((name, i) => {
      const hit = scored.find((x) => x.p.name === name);
      if (hit && hit.s > 0) hit.s += 3 - i * 0.5;
    });
  });
  return scored
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 2)
    .map((x) => ({ name: x.p.name, code: x.p.code, codes: x.p.codes, tracking: x.p.tracking, pitch: x.p.pitch }));
}

module.exports = { SECTORS, PRODUCTS, RULES, detectSectors, matchProducts };
