const SCENE_READER = {
  market_up: {
    label: '市场走强·上涨',
    trigger: '指数阶段性走强，账户由亏转盈或收益扩大',
    reader: ['账户回血后想落袋为安，又怕卖飞', '开始关心还能不能涨、要不要加仓', '容易把近期上涨当成自己的能力'],
    goal: '让投资者把上涨和自己的长期目标挂钩，而不是和情绪挂钩',
    marketing: '用宽基/行业指数的分散与纪律承接加仓需求，避免单一热点追高',
  },
  market_down: {
    label: '市场走弱·下跌',
    trigger: '指数阶段性走弱，账户浮亏扩大',
    reader: ['焦虑，想知道为什么跌、还会不会跌', '浮亏带来的止损冲动', '怀疑自己当初的买入逻辑', '需要有人告诉他现在该做什么'],
    goal: '先接住情绪，再解释原因，最后给一个可执行的应对动作',
    marketing: '用指数的分散、估值分位、定投摊薄成本承接「不知道怎么办」的需求',
  },
  big_up: {
    label: '大幅上涨',
    trigger: '指数单日或连续大幅上涨，涨幅显著放大',
    reader: ['怕踏空，想追高', '后悔之前买少了', '容易被涨幅数字刺激而忽视风险'],
    goal: '既不泼冷水，也不起哄，把冲动转化为有纪律的参与方式',
    marketing: '强调分批、定投、宽基打底，避免把弹性指数包装成短期暴富工具',
  },
  big_down: {
    label: '大幅下跌',
    trigger: '指数单日或连续大幅下跌，跌幅显著放大',
    reader: ['恐慌，想立刻割肉', '到处找原因和安抚', '对后续判断极度敏感，容易被绝对化表述误导'],
    goal: '第一时间共情与降噪，用可验证的事实替代情绪，明确不预测点位',
    marketing: '用历史回撤修复区间、估值位置、定投机制做理性承接，绝不暗示抄底必赚',
  },
  range: {
    label: '市场震荡',
    trigger: '指数区间来回波动，方向不明，板块轮动加快',
    reader: ['疲惫，觉得投了也没用', '频繁操作却赚不到钱', '不知道该不该继续投'],
    goal: '把震荡解释为常态，把注意力从短期涨跌移到纪律与目标',
    marketing: '定投、网格化的分批思路、低波与宽基组合是天然落点',
  },
  involves_market: {
    label: '涉及市场',
    trigger: '出现影响市场的宏观、政策或行业事件，指数间接受牵动',
    reader: ['信息过载，需要有人帮他筛选重点', '想知道自己持有的东西受不受影响'],
    goal: '把宏观信息翻译成和投资者账户有关的语言',
    marketing: '落到具体指数受哪些因素影响，而不是泛泛谈宏观',
  },
  outlook: {
    label: '展望未来',
    trigger: '面向下一阶段做判断，需要给出前瞻观点',
    reader: ['想要一个明确判断，但又怕被误导', '关心接下来怎么操作'],
    goal: '给条件式判断和观察指标，而不是给结论式预测',
    marketing: '用不同情景下的配置方案带出指数工具，而非押注单一方向',
  },
  product_intro: {
    label: '产品介绍',
    trigger: '产品新发、要素变更，或投资者首次接触该指数',
    reader: ['不知道这个指数和自己有什么关系', '担心买错、买贵', '看不懂编制规则和术语'],
    goal: '让投资者看懂「这是什么、适合谁、怎么用、风险在哪」',
    marketing: '用场景化的资金用途引出指数，把收益特征与风险一起讲清楚',
  },
  other: {
    label: '其他',
    trigger: '不属于以上行情的其他内容场景',
    reader: ['带着具体问题来，希望快速得到有用信息'],
    goal: '让读者带着一个明确收获离开',
    marketing: '自然关联到对应指数工具，不生硬植入',
  },
};

const TONE_WORD = {
  陪伴: '站在投资者一边，先接住情绪再讲道理',
  专业: '用数据和逻辑建立可信度，不靠情绪动员',
  冷静: '克制、不渲染，把事实和不确定性同时摆出来',
  鼓劲: '给信心但不给承诺，把希望落在长期与纪律上',
  警示: '优先提示风险与边界，避免投资者做出冲动决策',
  轻松: '用口语化表达降低理解门槛',
};

function norm(s) {
  return String(s || '').toLowerCase().replace(/[\s　·・\-—_/\\（）()【】\[\]「」“”"'‘’，,。.、:：;；!！?？+&|]/g, '');
}

function clean(s) {
  return String(s || '').replace(/\s+/g, ' ').replace(/^[0-9]+[.、)）]\s*/, '').trim();
}

function listOf(v) {
  if (Array.isArray(v)) return v.map((x) => clean(typeof x === 'string' ? x : (x && x.text) || '')).filter(Boolean);
  const s = clean(v);
  return s ? [s] : [];
}

function groupTexts(items, cap) {
  const groups = [];
  (Array.isArray(items) ? items : []).forEach((it) => {
    const text = clean(it && it.text !== undefined ? it.text : it);
    if (!text || text === '无') return;
    const key = norm(text);
    if (!key) return;
    let hit = null;
    for (let i = 0; i < groups.length; i += 1) {
      const g = groups[i];
      if (g.key === key) { hit = g; break; }
      if (key.length >= 6 && g.key.length >= 6 && (key.includes(g.key) || g.key.includes(key))) { hit = g; break; }
    }
    if (!hit) {
      hit = { key, text, count: 0, articles: [], samples: [] };
      groups.push(hit);
    }
    if (text.length > hit.text.length && key.length >= hit.key.length) {
      if (hit.samples.indexOf(hit.text) < 0 && hit.text !== text) hit.samples.push(hit.text);
      hit.text = text;
    } else if (text !== hit.text && hit.samples.length < 2 && hit.samples.indexOf(text) < 0) {
      hit.samples.push(text);
    }
    const aid = (it && it.articleId) || '';
    if (aid && hit.articles.indexOf(aid) < 0) hit.articles.push(aid);
    hit.count = hit.articles.length || hit.count + 1;
  });
  groups.sort((a, b) => b.count - a.count || a.text.length - b.text.length);
  return groups.slice(0, cap || 8).map((g) => ({ text: g.text, count: g.count, samples: g.samples.slice(0, 2), articles: g.articles }));
}

function enumCount(items, allowed) {
  const m = {};
  (Array.isArray(items) ? items : []).forEach((it) => {
    const v = clean(it && it.text !== undefined ? it.text : it);
    if (!v) return;
    let key = v;
    if (allowed && allowed.length) {
      key = allowed.find((a) => v.indexOf(a) >= 0) || '';
      if (!key) return;
    }
    if (!m[key]) m[key] = { name: key, count: 0, articles: [] };
    m[key].count += 1;
    const aid = (it && it.articleId) || '';
    if (aid && m[key].articles.indexOf(aid) < 0) m[key].articles.push(aid);
  });
  return Object.keys(m).map((k) => m[k]).sort((a, b) => b.count - a.count);
}

const HOOKS = ['提问', '数据冲击', '场景代入', '反常识', '直接结论', '热点事件', '平铺直叙'];
const BRIDGES = ['自然过渡', '结尾软植入', '通篇不提', '直接推介'];
const GOALS = ['认知', '态度', '行为', '风险提示'];
const TONES = ['陪伴', '专业', '冷静', '鼓劲', '警示', '轻松'];

function snapshotArticle(article) {
  const a = (article && article.analysis) || {};
  const sceneTags = listOf(a.sceneTags && a.sceneTags.length ? a.sceneTags : a.scene);
  const evidence = (Array.isArray(a.evidence) ? a.evidence : []).map((e) => ({
    type: clean(typeof e === 'string' ? '' : (e && e.type) || ''),
    text: clean(typeof e === 'string' ? e : (e && e.text) || ''),
  })).filter((e) => e.text);
  return {
    articleId: article.id,
    title: article.title,
    at: article.updatedAt || article.importedAt || '',
    rich: !!(a.readerNeed || a.empathyMoves || a.actionAsk || a.indexAngle || a.educationGoal || a.coreMessage || a.evidence),
    scenes: sceneTags.length ? sceneTags : ['other'],
    product: clean(a.product) || '通用',
    tone: clean(a.tone),
    readerNeed: clean(a.readerNeed),
    empathy: listOf(a.empathyMoves),
    coreMessage: clean(a.coreMessage),
    hook: clean(a.hook),
    evidence,
    readability: listOf(a.readability),
    actionAsk: clean(a.actionAsk),
    productBridge: clean(a.productBridge),
    indexAngle: clean(a.indexAngle),
    educationGoal: clean(a.educationGoal),
    avoid: listOf(a.avoid),
    voice: clean(a.voice),
    keyPoints: listOf(a.keyPoints || a.points || a.howToSay),
    traits: listOf(a.traits),
    psychology: (Array.isArray(a.psychology) ? a.psychology : []).map((p) => ({
      name: clean(typeof p === 'string' ? p : (p && p.name) || ''),
      how: clean(typeof p === 'string' ? '' : (p && p.how) || ''),
    })).filter((p) => p.name),
    summary: clean(a.summary),
  };
}

function sameSnapshot(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeSnapshot(profile, snap) {
  if (!profile.pool) profile.pool = { byArticle: {} };
  if (!profile.pool.byArticle) profile.pool.byArticle = {};
  if (!Array.isArray(profile.evolution)) profile.evolution = [];
  const prev = profile.pool.byArticle[snap.articleId] || null;
  profile.pool.byArticle[snap.articleId] = snap;
  const changes = [];
  if (prev) {
    ['tone', 'readerNeed', 'actionAsk', 'productBridge', 'indexAngle', 'educationGoal', 'hook'].forEach((f) => {
      if (prev[f] !== snap[f] && (prev[f] || snap[f])) {
        changes.push({ field: f, from: prev[f] || '', to: snap[f] || '' });
      }
    });
  }
  profile.evolution.unshift({
    at: snap.at || new Date().toISOString().slice(0, 16).replace('T', ' '),
    articleId: snap.articleId,
    title: snap.title,
    type: prev ? (sameSnapshot(prev, snap) ? 'unchanged' : 'updated') : 'added',
    scenes: snap.scenes,
    product: snap.product,
    tone: snap.tone,
    changes: changes.slice(0, 8),
  });
  profile.evolution = profile.evolution.slice(0, 40);
  return profile;
}

function removeFromPool(profile, articleId) {
  if (profile && profile.pool && profile.pool.byArticle) delete profile.pool.byArticle[articleId];
}

function syncPool(profile, articles) {
  const keep = {};
  (Array.isArray(articles) ? articles : []).forEach((a) => {
    if (!a || !a.analyzed || !a.analysis) return;
    const snap = snapshotArticle(a);
    keep[a.id] = snap;
  });
  profile.pool = { byArticle: keep };
  return profile;
}

function collect(snaps, picker) {
  const out = [];
  snaps.forEach((s) => {
    const v = picker(s);
    (Array.isArray(v) ? v : [v]).forEach((x) => {
      if (x === undefined || x === null) return;
      if (typeof x === 'object' && x.text !== undefined) out.push({ text: x.text, type: x.type || '', articleId: s.articleId });
      else out.push({ text: x, articleId: s.articleId });
    });
  });
  return out;
}

function buildStrategy(profile, options = {}) {
  const pool = (profile.pool && profile.pool.byArticle) || {};
  const snaps = Object.keys(pool).map((k) => pool[k]).filter(Boolean);
  const total = snaps.length;
  const readerLib = Object.assign({}, SCENE_READER, options.sceneReader || {});
  if (!total) {
    return { total: 0, voice: null, playbook: [], resonance: [], funnel: null, gaps: [], actions: [], evolution: profile.evolution || [] };
  }

  const richSnaps = snaps.filter((s) => s.rich);
  const richTotal = richSnaps.length;
  const toneRank = enumCount(collect(snaps, (s) => s.tone), TONES);
  const hookRank = enumCount(collect(snaps, (s) => s.hook), HOOKS);
  const bridgeRank = enumCount(collect(snaps, (s) => s.productBridge), BRIDGES);
  const goalRank = enumCount(collect(snaps, (s) => s.educationGoal), GOALS);

  const withEmpathy = richSnaps.filter((s) => s.empathy.length).length;
  const withAction = richSnaps.filter((s) => s.actionAsk && s.actionAsk !== '无').length;
  const withEvidence = richSnaps.filter((s) => s.evidence.length).length;
  const withIndex = richSnaps.filter((s) => s.indexAngle).length;
  const withNeed = richSnaps.filter((s) => s.readerNeed && s.readerNeed.indexOf('未明确') < 0).length;
  const flatHook = richSnaps.filter((s) => s.hook.indexOf('平铺直叙') >= 0).length;
  const pct = (n) => (richTotal ? Math.round((n / richTotal) * 100) : null);

  const toneTop = toneRank.length ? toneRank[0].name : '';
  const voice = {
    tone: toneTop,
    toneRank,
    statement: !richTotal
      ? `已沉淀 ${total} 篇文章的写法经验，但这些文章还是旧版分析，尚未评估读者心理、共情、行动与指数落点。`
      : (toneTop
        ? `栏目整体偏「${toneTop}」：${TONE_WORD[toneTop] || ''}。已评估的 ${richTotal} 篇中，${pct(withEmpathy)}% 有明确共情动作，${pct(withEvidence)}% 用了数据或案例支撑，${pct(withAction)}% 给了读者下一步动作。`
        : `已评估 ${richTotal} 篇：共情覆盖 ${pct(withEmpathy)}%，证据支撑 ${pct(withEvidence)}%，行动引导 ${pct(withAction)}%。`),
    principles: groupTexts(collect(snaps, (s) => s.avoid), 6),
    readability: groupTexts(collect(snaps, (s) => s.readability), 8),
  };

  const sceneMap = {};
  snaps.forEach((s) => {
    s.scenes.forEach((k) => {
      const key = readerLib[k] ? k : 'other';
      if (!sceneMap[key]) sceneMap[key] = [];
      if (sceneMap[key].indexOf(s) < 0) sceneMap[key].push(s);
    });
  });

  const playbook = Object.keys(sceneMap).map((k) => {
    const list = sceneMap[k];
    const richList = list.filter((s) => s.rich);
    const lib = readerLib[k] || readerLib.other;
    const needs = groupTexts(collect(richList, (s) => s.readerNeed), 6);
    const addressedText = needs.map((n) => norm(n.text)).join('|');
    const missed = !richList.length ? [] : (lib.reader || []).filter((r) => {
      const words = r.split(/[，,、；;]/).map((w) => norm(w)).filter((w) => w.length >= 4);
      return !words.some((w) => addressedText.indexOf(w.slice(0, 6)) >= 0);
    });
    return {
      scene: k,
      label: lib.label || k,
      trigger: lib.trigger || '',
      count: list.length,
      evaluated: richList.length,
      readerAssumption: lib.reader || [],
      goal: lib.goal || '',
      marketing: lib.marketing || '',
      addressed: needs,
      missed,
      say: groupTexts(collect(list, (s) => s.keyPoints), 8),
      empathy: groupTexts(collect(list, (s) => s.empathy), 5),
      evidence: groupTexts(collect(list, (s) => s.evidence), 6),
      hook: enumCount(collect(list, (s) => s.hook), HOOKS),
      action: groupTexts(collect(list, (s) => s.actionAsk), 5),
      avoid: groupTexts(collect(list, (s) => s.avoid), 5),
      indexAngle: groupTexts(collect(list, (s) => s.indexAngle), 5),
      coreMessage: groupTexts(collect(list, (s) => s.coreMessage), 4),
      exemplars: list.slice(0, 4).map((s) => ({ articleId: s.articleId, title: s.title, summary: s.summary })),
    };
  }).sort((a, b) => b.count - a.count);

  const resonance = groupTexts(collect(snaps, (s) => s.empathy), 8);
  const psy = groupTexts(collect(snaps, (s) => s.psychology.map((p) => (p.how ? `${p.name}：${p.how}` : p.name))), 8);

  const funnel = {
    total,
    evaluated: richTotal,
    goalRank,
    bridgeRank,
    hookRank,
    coverage: [
      { key: 'need', label: '回应了读者具体心理', value: pct(withNeed), count: withNeed },
      { key: 'empathy', label: '有共情动作', value: pct(withEmpathy), count: withEmpathy },
      { key: 'evidence', label: '有数据/案例支撑', value: pct(withEvidence), count: withEvidence },
      { key: 'action', label: '给了下一步行动', value: pct(withAction), count: withAction },
      { key: 'index', label: '落到指数卖点', value: pct(withIndex), count: withIndex },
    ],
  };

  const gaps = [];
  const addGap = (level, title, why, action) => gaps.push({ level, title, why, action });
  if (!richTotal) {
    addGap('high', `${total} 篇文章还是旧版分析，暂时无法判断表达是否打动人`,
      '旧版分析只提取了写法要点，没有读者心理、共情动作、行动落点和指数卖点这些字段。',
      '在本栏目点一次「一次性升级 ' + total + ' 篇」：只对这些旧文章各调用一次模型，之后新文章都会自动增量沉淀，不需要再重跑。');
  }
  if (richTotal && withNeed < richTotal * 0.6) {
    addGap('high', '文章没有明确回应读者心里那个问题', `${richTotal - withNeed}/${richTotal} 篇未识别出在回应哪种投资者心理。`,
      '动笔前先写一句「读者现在最担心的是……」，正文第一段就要回应它。');
  }
  if (richTotal && withEmpathy < richTotal * 0.5) {
    addGap('high', '共情不足，容易变成单向行情播报', `只有 ${withEmpathy}/${richTotal} 篇有共情动作。`,
      '在解释原因之前，先用一句话承认读者的处境或情绪，再进入分析。');
  }
  if (richTotal && withAction < richTotal * 0.5) {
    addGap('high', '读完不知道该怎么办', `${richTotal - withAction}/${richTotal} 篇没有行动落点。`,
      '每篇结尾给一个低风险、可执行的动作（检视仓位、定投计划、观察指标），并说明不做什么。');
  }
  if (richTotal && withIndex < richTotal * 0.5) {
    addGap('mid', '投教内容和指数产品之间断开', `只有 ${withIndex}/${richTotal} 篇落到具体指数卖点。`,
      '在投教结论后补一句「如果要用工具表达这个观点，可以看哪类指数、看它哪个特征」，不做收益承诺。');
  }
  if (richTotal && withEvidence < richTotal * 0.6) {
    addGap('mid', '缺数据和历史区间支撑，说服力依赖措辞', `${richTotal - withEvidence}/${richTotal} 篇没有可核验证据。`,
      '每个核心判断至少配一个可核验依据：指数区间表现、估值分位、资金流向或历史同类情形。');
  }
  if (richTotal && flatHook > richTotal * 0.4) {
    addGap('mid', '开头缺钩子，读者容易划走', `${flatHook}/${richTotal} 篇开头为平铺直叙。`,
      '首句改用提问、具体数据或投资者当天的真实场景代入。');
  }
  ['market_down', 'big_down', 'market_up', 'range'].forEach((k) => {
    if (!sceneMap[k]) {
      addGap('mid', `「${readerLib[k].label}」还没有内容沉淀`, '这类行情正是投资者最需要陪伴与指导的时刻。',
        `补一篇该情境的内容：${readerLib[k].goal}。`);
    }
  });
  playbook.forEach((pb) => {
    if (pb.evaluated && pb.missed.length) {
      addGap('mid', `${pb.label}：读者还有心理没被接住`, `未被回应：${pb.missed.slice(0, 2).join('；')}。`,
        `该情境下补一段针对性回应，并配套动作：${pb.goal}`);
    }
  });

  const actions = gaps.slice(0, 8).map((g, i) => ({ no: i + 1, level: g.level, text: g.action, why: g.title }));

  const headline = (toneTop ? `栏目以「${toneTop}」为主调，` : '栏目')
    + `已沉淀 ${total} 篇、覆盖 ${playbook.length} 类行情。`
    + (!richTotal ? '旧版文章一次性升级后，即可看到「读者心理是否被接住、有没有行动与指数落点」。'
      : (gaps.length ? `当前最该补强：${gaps[0].title}。` : '共情、证据、行动与指数落点都比较完整，可以开始沉淀固定栏目模板。'));

  return { total, headline, voice, playbook, resonance, psychology: psy, funnel, gaps, actions, evolution: profile.evolution || [] };
}

function strategyToText(strategy) {
  if (!strategy || !strategy.total) return '';
  const lines = [];
  if (strategy.voice) {
    lines.push('【栏目调性】' + (strategy.voice.statement || ''));
    if (strategy.voice.principles.length) {
      lines.push('需要保持的边界：' + strategy.voice.principles.map((x) => x.text).join('；'));
    }
    if (strategy.voice.readability.length) {
      lines.push('可读性手法：' + strategy.voice.readability.slice(0, 5).map((x) => x.text).join('；'));
    }
  }
  (strategy.playbook || []).forEach((pb) => {
    lines.push(`\n【${pb.label}】（${pb.count} 篇）`);
    lines.push('这种行情下读者通常在想：' + pb.readerAssumption.join('；'));
    lines.push('内容任务：' + pb.goal);
    if (pb.addressed.length) lines.push('历史文章实际回应过：' + pb.addressed.map((x) => x.text).join('；'));
    if (pb.missed.length) lines.push('还没被回应的心理：' + pb.missed.join('；'));
    if (pb.say.length) lines.push('该怎么讲：' + pb.say.map((x) => x.text).join('；'));
    if (pb.empathy.length) lines.push('共情动作：' + pb.empathy.map((x) => x.text).join('；'));
    if (pb.evidence.length) lines.push('可用证据：' + pb.evidence.map((x) => x.text).join('；'));
    if (pb.action.length) lines.push('引导动作：' + pb.action.map((x) => x.text).join('；'));
    if (pb.avoid.length) lines.push('避免：' + pb.avoid.map((x) => x.text).join('；'));
    if (pb.indexAngle.length) lines.push('指数落点：' + pb.indexAngle.map((x) => x.text).join('；'));
    lines.push('营销原则：' + pb.marketing);
  });
  const writingGaps = (strategy.gaps || []).filter((g) => g.action && g.action.indexOf('一次性升级') < 0);
  if (writingGaps.length) {
    lines.push('\n【当前最需要补强的】' + writingGaps.slice(0, 4).map((g) => g.title + '→' + g.action).join('；'));
  }
  if (!(strategy.funnel || {}).evaluated) {
    lines.push('\n【说明】本栏目还没有完成新版策略评估，读者心理、共情动作、行动与指数落点没有可靠证据，只能按上面的写法经验与情境经验动笔，不要编造读者状态。');
  }
  return lines.join('\n');
}

module.exports = {
  SCENE_READER,
  HOOKS,
  BRIDGES,
  GOALS,
  TONES,
  snapshotArticle,
  mergeSnapshot,
  removeFromPool,
  syncPool,
  buildStrategy,
  strategyToText,
  groupTexts,
};
