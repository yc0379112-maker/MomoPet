/* 风格库：1) 套用复刻风格  2) 从参考长图 AI 复刻新风格  3) 输入文稿一键生成可编辑长图
   造风格只走 AI 复刻，旧的取色新建链路已删除。 */
(function () {
  'use strict';

  var root = document.getElementById('view-assets');
  if (!root) return;
  var pane = root.querySelector('.as-pane[data-pane="style"]');
  if (!pane) return;

  var T = window.PushTpl;
  var grid = pane.querySelector('#slGrid');
  var empty = pane.querySelector('#slEmpty');
  var tabs = pane.querySelector('#slTabs');
  var note = pane.querySelector('#slNote');
  var help = pane.querySelector('#slHelp');
  var newBtn = pane.querySelector('#slNewStyle');
  var genBtn = pane.querySelector('#slGenDoc');
  if (!T || !grid) return;

  var loaded = false;
  var filter = 'all';
  var current = '';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ---------------------------- 预览楼层 ---------------------------- */

  function heroFloor() {
    return '' +
      '<section class="push-floor push-pad-hero has-heroimg" data-fstype="hero">' +
        '<figure class="ps-heroimg">' +
          '<img src="/push/hero-default.jpg" alt="">' +
        '</figure>' +
      '</section>';
  }

  function hotFloor(style) {
    return '' +
      '<section class="push-floor push-pad-card" data-fstype="hot" data-fs-badge="' + esc(style.badge) + '">' +
        '<div class="ps-frame" aria-hidden="true"></div>' +
        '<i class="ps-fs-badge">' + esc(style.badge) + '</i>' +
        '<div class="ps-flow">' +
          '<div class="ps-block" style="width:100%"><div class="ps-block-inner">' +
            '<div class="ps-h-l">' +
              '<h2 class="ps-h2">增量资金加速入市 宽基配置价值提升</h2>' +
              '<i class="ps-h-rule"></i>' +
            '</div>' +
            '<div class="ps-body">' +
              '10月末，保险资金持有A股流通市值达<span class="ps-hl">1.71万亿元</span>，' +
              '环比增长<span class="ps-hlr">8.74%</span>；政策持续引导中长期资金入市，' +
              '增量资金正加速借道宽基指数布局。' +
            '</div>' +
            '<div class="ps-k3 is-n2">' +
              '<div class="ps-k3-card ps-k3-t1"><i class="ps-k3-wave"></i><div class="ps-k3-in">' +
                '<div class="ps-k3-num">1.71<i class="ps-k3-unit">万亿元</i></div>' +
                '<div class="ps-k3-label">险资持有A股流通市值</div>' +
              '</div></div>' +
              '<div class="ps-k3-card ps-k3-t2"><i class="ps-k3-wave"></i><div class="ps-k3-in">' +
                '<div class="ps-k3-num">8.74<i class="ps-k3-unit">%</i></div>' +
                '<div class="ps-k3-label">环比增长</div>' +
              '</div></div>' +
            '</div>' +
            '<div class="ps-src">数据来源：Wind，截至2024年10月末。本材料不构成投资建议。</div>' +
          '</div></div>' +
        '</div>' +
      '</section>';
  }

  function normalFloor() {
    return '' +
      '<section class="push-floor push-pad-card" data-fstype="normal">' +
        '<div class="ps-frame" aria-hidden="true"></div>' +
        '<div class="ps-flow">' +
          '<div class="ps-block" style="width:100%"><div class="ps-block-inner">' +
            '<div class="ps-h-l">' +
              '<h2 class="ps-h2">' +
                '<span class="ps-h2-l">' +
                  '<i class="ps-h2-lb">中盘代表</i>' +
                  '<i class="ps-h2-bolt" aria-hidden="true"></i>' +
                '</span>' +
                '<span class="ps-h2-r"><i class="ps-h2-rb">覆盖广 成长性强</i></span>' +
              '</h2>' +
            '</div>' +
            '<div class="ps-body">' +
              '中证500成分股市值中位数约<span class="ps-hl">260亿元</span>，' +
              '专精特新占比<span class="ps-hlr">35.4%</span>，' +
              '覆盖中信一级行业<span class="ps-hl">30个</span>，' +
              '是A股中盘成长风格的代表性宽基。' +
            '</div>' +
            '<div class="ps-k3 is-n3">' +
              '<div class="ps-k3-card ps-k3-t2"><i class="ps-k3-wave"></i><div class="ps-k3-in">' +
                '<div class="ps-k3-num">260<i class="ps-k3-unit">亿</i></div>' +
                '<div class="ps-k3-label">市值中位数</div>' +
              '</div></div>' +
              '<div class="ps-k3-card ps-k3-t1"><i class="ps-k3-wave"></i><div class="ps-k3-in">' +
                '<div class="ps-k3-num">35.4<i class="ps-k3-unit">%</i></div>' +
                '<div class="ps-k3-label">专精特新占比</div>' +
              '</div></div>' +
              '<div class="ps-k3-card ps-k3-t2"><i class="ps-k3-wave"></i><div class="ps-k3-in">' +
                '<div class="ps-k3-num">30<i class="ps-k3-unit">个</i></div>' +
                '<div class="ps-k3-label">中信一级行业全覆盖</div>' +
              '</div></div>' +
            '</div>' +
            '<div class="ps-src">数据来源：Wind，截至2024年10月末。本材料不构成投资建议。</div>' +
          '</div></div>' +
        '</div>' +
      '</section>';
  }

  /* 复刻风格的样板图：从 replica.analysis.comps 里挑每一种类型的代表图。
     这才是「风格长什么样」的真实答案 —— 之前的假数据 HTML 只是配色演示器。 */
  var TYPE_CN = {
    'hero-cover': '头图', 'title-block': '标题栏', 'text-block': '正文',
    'badge-tags': '标签组', 'kpi-strip': '数据横幅', 'bar-chart': '柱状图',
    'compare': '对比图', 'table': '表格', 'illustration': '插画',
    'photo': '实拍图', 'risk-note': '风险提示', 'source-note': '注释', 'other': '其他'
  };
  var TYPE_ORDER = ['hero-cover', 'title-block', 'kpi-strip', 'bar-chart', 'compare',
    'badge-tags', 'text-block', 'illustration', 'table', 'photo', 'risk-note', 'source-note', 'other'];

  function replicaSamples(style) {
    var an = style && style.replica && style.replica.analysis;
    var comps = (an && an.comps || []).filter(function (c) {
      return c && (c.assetUrl || c.asset) && c.keep !== false;
    });
    if (!comps.length) return null;
    var byType = {};
    comps.forEach(function (c) {
      var k = c.type || 'other';
      if (!byType[k]) byType[k] = c;
    });
    return TYPE_ORDER.filter(function (t) { return !!byType[t]; })
      .map(function (t) { return byType[t]; });
  }

  function sampleShots(style, samples) {
    var shown = samples.slice(0, 4);
    var html = '<div class="sl-samples">' + shown.map(function (c, i) {
      var src = c.assetUrl || ('/api/assets/file/' + c.asset);
      return '<div class="sl-sample">' +
        '<div class="sl-sample-stage"><img src="' + esc(src) + '" alt="' + esc(c.name) + '" loading="lazy">' +
        '<i class="sl-sample-tag">' + esc(TYPE_CN[c.type] || c.type || '组件') + '</i></div>' +
        '<div class="sl-sample-name">' + esc(c.name || '') + '</div>' +
        '</div>';
    }).join('') + '</div>';
    if (samples.length > shown.length) {
      html += '<div class="sl-samples-more">共 ' + samples.length + ' 种组件样板 · ' +
        '<button type="button" class="sl-samples-all" data-key="' + esc(style.key) + '">看全部样板</button></div>';
    }
    return html;
  }

  /* 自定义风格：皮肤挂 custom，颜色用内联 --fs-* 变量 */
  function shot(label, html, style) {
    var custom = !!(style && style.custom);
    var attr = custom ? 'custom' : ((style && style.key) || 'none');
    var vars = custom && T.styleVars ? T.styleVars(style) : '';
    return '' +
      '<div class="sl-shot">' +
        '<i class="sl-shot-tag">' + esc(label) + '</i>' +
        '<div class="sl-shot-stage">' +
          '<div class="sl-shot-canvas" data-fstyle="' + esc(attr) + '"' +
            (custom ? ' data-fshero="img"' : '') +
            (vars ? ' style="' + vars + '"' : '') + '>' +
            '<div class="push-page">' + html + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* v3：风格 = 头图 + 一张卡片皮 + 配色规则。卡片直接展示这两样，不再列组件样板。 */
  function skinKit(style) {
    var rp = style && style.replica;
    if (!rp || Number(rp.v) < 3 || !rp.hero) return null;
    var sk = rp.skin || {};
    return {
      heroUrl: rp.hero.assetUrl || '',
      heroW: Number(rp.hero.w) || 0,
      heroH: Number(rp.hero.h) || 0,
      skin: sk
    };
  }

  function kitShots(style, kit) {
    var S = window.StyleSkin;
    var sk = S && S.fromReplica ? S.fromReplica(style) : defaultSkinFallback();
    var html = '<div class="sl-kit">';
    html += '<div class="sl-kit-hero">' +
      (kit.heroUrl ? '<img src="' + esc(kit.heroUrl) + '" alt="复刻头图" loading="lazy">' : '<span>头图</span>') +
      '<i>头图</i></div>';
    html += '<div class="sl-kit-skin"><div class="sl-kit-pv">' +
      (S && S.previewCard ? S.previewCard(sk) : (S && S.previewHTML ? S.previewHTML(sk) : '')) +
      '</div><i>卡片皮</i></div>';
    html += '</div>';
    return html;
  }

  /* 极端情况：stylelib-skin.js 没加载时也不让整页崩 */
  function defaultSkinFallback() {
    return {
      page: '#F5F9FF', card: '#FFFFFF', ink: '#15203A', sub: '#46505F', line: '#E3E9F4',
      tone: '#1B5BE0', accent: '#2E7CF6', series: ['#1B5BE0', '#2E7CF6', '#4A6FA5', '#3F8FC4'],
      radius: 18, border: 1, shadow: 2, badge: 'pill', badgeBg: '', badgeInk: '',
      h2Size: 36, bodySize: 28, hotBg: '', normalBg: '', desc: ''
    };
  }

  function card(style) {
    var kit = skinKit(style);
    if (kit) {
      return '' +
        '<article class="sl-card sl-card-replica" data-key="' + esc(style.key) + '">' +
          '<div class="sl-card-head">' +
            '<div class="sl-card-title">' +
              '<b>' + esc(style.name) + ' · 复刻</b>' +
              '<span>' + esc(style.desc) + '</span>' +
            '</div>' +
            '<button type="button" class="sl-edit" data-key="' + esc(style.key) + '">查看 / 编辑</button>' +
            '<button type="button" class="sl-typo" data-key="' + esc(style.key) + '">调文字</button>' +
            '<button type="button" class="sl-del" data-key="' + esc(style.key) + '">删除</button>' +
            '<button type="button" class="as-btn as-btn-primary sl-apply" data-key="' + esc(style.key) + '">套用到长图</button>' +
          '</div>' +
          kitShots(style, kit) +
          '<div class="sl-card-foot">' +
            '<i class="sl-dot" style="background:' + esc(style.tone) + '"></i>' +
            '<span>复刻头图 + 热点 / 普通两张楼层皮 · 套用时外壳与已设文字样式一起套用' + typoMark(style) + '</span>' +
          '</div>' +
        '</article>';
    }

    var samples = style.replica ? replicaSamples(style) : null;
    if (samples) {
      return '' +
        '<article class="sl-card sl-card-replica" data-key="' + esc(style.key) + '">' +
          '<div class="sl-card-head">' +
            '<div class="sl-card-title">' +
              '<b>' + esc(style.name) + ' · 复刻</b>' +
              '<span>' + esc(style.desc) + '</span>' +
            '</div>' +
            (style.replica && style.replica.skins ? '<button type="button" class="sl-edit" data-key="' + esc(style.key) + '">查看 / 编辑</button>' : '') +
            '<button type="button" class="sl-typo" data-key="' + esc(style.key) + '">调文字</button>' +
            '<button type="button" class="sl-del" data-key="' + esc(style.key) + '">删除</button>' +
            '<button type="button" class="as-btn as-btn-primary sl-apply" data-key="' + esc(style.key) + '">套用到长图</button>' +
          '</div>' +
          sampleShots(style, samples) +
          '<div class="sl-card-foot">' +
            '<i class="sl-dot" style="background:' + esc(style.tone) + '"></i>' +
            '<span>从参考图复刻的 ' + samples.length + ' 种真实组件样板 · 套用时附带已设文字样式' + typoMark(style) + '</span>' +
          '</div>' +
        '</article>';
    }

    var shots = '';
    if (filter === 'all' || filter === 'hero') shots += shot('头图', heroFloor(), style);
    if (filter === 'all' || filter === 'hot') shots += shot('热点楼层', hotFloor(style), style);
    if (filter === 'all' || filter === 'normal') shots += shot('普通楼层', normalFloor(), style);

    return '' +
      '<article class="sl-card" data-key="' + esc(style.key) + '">' +
        '<div class="sl-card-head">' +
          '<div class="sl-card-title">' +
            '<b>' + esc(style.name) + (style.custom ? ' · 自定义' : '') + (style.replica ? ' · 复刻' : '') + '</b>' +
            '<span>' + esc(style.desc) + '</span>' +
          '</div>' +
          '<button type="button" class="sl-typo" data-key="' + esc(style.key) + '">调文字</button>' +
          (style.custom ? '<button type="button" class="sl-del" data-key="' + esc(style.key) + '">删除</button>' : '') +
          '<button type="button" class="as-btn as-btn-primary sl-apply" data-key="' + esc(style.key) + '">套用到长图</button>' +
        '</div>' +
        '<div class="sl-shots">' + shots + '</div>' +
        '<div class="sl-card-foot">' +
          '<i class="sl-dot" style="background:' + esc(style.tone) + '"></i>' +
          '<span>' + esc(style.types.hero) + ' · ' + esc(style.types.hot) + ' · ' + esc(style.types.normal) + typoMark(style) + '</span>' +
        '</div>' +
      '</article>';
  }

  /* 预览区按容器宽度等比缩放 1080 宽画布，并把高度收成缩放后的真实高度 */
  function fitShots(scope) {
    var box = scope || grid;
    var shots = box.querySelectorAll('.sl-shot');
    for (var i = 0; i < shots.length; i++) {
      var stage = shots[i].querySelector('.sl-shot-stage');
      var canvas = shots[i].querySelector('.sl-shot-canvas');
      var page = canvas && canvas.firstElementChild;
      if (!stage || !canvas || !page) continue;
      var w = stage.clientWidth || 420;
      var s = Math.max(0.1, Math.min(1, w / 1080));
      canvas.style.transform = 'scale(' + s + ')';
      var h = page.offsetHeight || 240;
      stage.style.height = Math.round(h * s) + 'px';
    }
  }

  function render() {
    var list = T.styles || [];
    grid.innerHTML = list.map(card).join('');
    if (empty) empty.hidden = list.length > 0;
    grid.querySelectorAll('.sl-apply').forEach(function (btn) {
      btn.addEventListener('click', function () { apply(btn.getAttribute('data-key')); });
    });
    grid.querySelectorAll('.sl-typo').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openTypo(btn.getAttribute('data-key'));
      });
    });
    grid.querySelectorAll('.sl-del').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        removeStyle(btn.getAttribute('data-key'));
      });
    });
    grid.querySelectorAll('.sl-edit').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openEditor(btn.getAttribute('data-key'));
      });
    });
    grid.querySelectorAll('.sl-samples-all').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openSamples(btn.getAttribute('data-key'));
      });
    });
    grid.querySelectorAll('.sl-card').forEach(function (el) {
      el.addEventListener('click', function (e) {
        if (e.target.closest('.sl-apply') || e.target.closest('.sl-del') || e.target.closest('.sl-edit') || e.target.closest('.sl-samples-all') || e.target.closest('.sl-typo')) return;
        var key = el.getAttribute('data-key');
        var st = (T.styles || []).filter(function (x) { return x.key === key; })[0];
        /* 复刻风格（v4 双皮）点进去是看详情 / 继续编辑；其它仍沿用点卡片套用 */
        if (st && st.replica && st.replica.skins) openEditor(key);
        else apply(key);
      });
    });
    fitShots();
  }

  /* 点进风格详情：加载已保存的风格到复刻向导，看到真实头图与两张皮，可继续编辑、保存修改 */
  function openEditor(key) {
    var style = (T.styles || []).filter(function (x) { return x.key === key; })[0];
    if (!style) return;
    var S = window.StyleSkin;
    if (S && typeof S.open === 'function') { S.open(style); return; }
    toast('复刻模块没有加载，请刷新页面重试');
  }

  function openSamples(key) {
    var style = (T.styles || []).filter(function (x) { return x.key === key; })[0];
    if (!style) return;
    var samples = replicaSamples(style);
    if (!samples) return;
    var m = openModal({ title: style.name + ' · 组件样板', desc: '从参考长图复刻的 ' + samples.length + ' 种组件画法', wide: true });
    m.body.innerHTML = '<div class="sl-sample-grid">' + samples.map(function (c) {
      var src = c.assetUrl || ('/api/assets/file/' + c.asset);
      return '<figure class="sl-sample-card">' +
        '<img src="' + esc(src) + '" alt="' + esc(c.name) + '" loading="lazy">' +
        '<figcaption><b>' + esc(TYPE_CN[c.type] || c.type || '组件') + '</b>' +
        '<span>' + esc(c.name || '') + '</span></figcaption>' +
        '</figure>';
    }).join('') + '</div>';
    m.foot.innerHTML = '<button type="button" class="as-btn as-btn-primary sl-samples-apply">用这套风格</button>';
    m.foot.querySelector('.sl-samples-apply').addEventListener('click', function () {
      m.close(); apply(key);
    });
  }

  /* 套用 = 整篇只换壳，和长图工具栏左侧「风格」下拉是同一套逻辑。
     不再弹 AI 精装套用面板：那套流程对复刻皮不稳定，入口已移除。 */
  function apply(key) {
    if (!key) return;
    current = key;
    var s = (T.styles || []).filter(function (x) { return x.key === key; })[0];
    if (window.PUSH && PUSH.setStyle) PUSH.setStyle(key);
    if (window.switchSystem) window.switchSystem('longmake');
    else if (window.switchView) window.switchView('longmake');
    if (note) {
      var hasTy = !!(s && s.typo && Object.keys(s.typo).length);
      note.textContent = '已套用「' + (s ? s.name : key) + '」的卡片外壳' +
        (hasTy ? '和已保存的文字样式' : '') +
        '。未设置文字样式的组件和图片仍是灰稿原样，需要的话再用组件复刻单独画。';
    }
  }

  /* ---------------------------- 风格文字样式（style.typo） ---------------------------- */
  /* 9 个基础文字组件按固定顺序展示；每个组件可保存「文字样式」(content) 与「文段设置」(para)。 */

  var TYPO_KEYS = ['heading-xl', 'heading-l', 'text-body', 'formula-3', 'source-s',
    'insight-quote', 'insight-list', 'bullet-list', 'quote-hero'];
  var TYPO_FIELD_KEYS = { size: 1, weight: 1, color: 1, accent: 1 };
  var TYPO_PARAS = [
    { k: 'mt', label: '段前距', min: 0, max: 80, step: 1, unit: 'px' },
    { k: 'mb', label: '段后距', min: 0, max: 80, step: 1, unit: 'px' },
    { k: 'indent', label: '首行缩进', min: 0, max: 96, step: 1, unit: 'px' },
    { k: 'pl', label: '左缩进', min: 0, max: 96, step: 1, unit: 'px' },
    { k: 'hind', label: '悬挂缩进', min: 0, max: 96, step: 1, unit: 'px' },
    { k: 'ls', label: '字距', min: -4, max: 12, step: 1, unit: 'px' }
  ];
  var TYPO_ALIGNS = [
    { v: 'left', label: '左' }, { v: 'center', label: '中' },
    { v: 'right', label: '右' }, { v: 'justify', label: '两端' }
  ];

  function typoClone(x) {
    try { return x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : {}; }
    catch (e) { return {}; }
  }

  function typoGet(work, comp, sec, k) {
    var r = work && work[comp];
    var o = r && r[sec];
    if (!o || typeof o !== 'object') return '';
    var v = o[k];
    return v == null ? '' : v;
  }

  function typoSet(work, comp, sec, k, v) {
    var r = work[comp];
    if (!r || typeof r !== 'object') r = work[comp] = {};
    var o = r[sec];
    if (!o || typeof o !== 'object') o = r[sec] = {};
    if (v === '' || v == null) delete o[k];
    else o[k] = v;
    if (!Object.keys(o).length) delete r[sec];
    if (!Object.keys(r).length) delete work[comp];
  }

  function typoRuleCount(r) {
    if (!r || typeof r !== 'object') return 0;
    var n = 0;
    ['content', 'para'].forEach(function (sec) {
      var o = r[sec];
      if (!o || typeof o !== 'object') return;
      Object.keys(o).forEach(function (k) {
        var v = o[k];
        if (v !== '' && v != null) n += 1;
      });
    });
    return n;
  }

  function typoCount(style) {
    var t = style && style.typo;
    if (!t || typeof t !== 'object') return 0;
    var n = 0;
    Object.keys(t).forEach(function (k) { n += typoRuleCount(t[k]); });
    return n;
  }

  function cleanTypo(work) {
    var out = {};
    Object.keys(work || {}).forEach(function (k) {
      var r = work[k];
      if (!r || typeof r !== 'object') return;
      var rule = {};
      ['content', 'para'].forEach(function (sec) {
        var o = r[sec];
        if (!o || typeof o !== 'object') return;
        var c = {};
        Object.keys(o).forEach(function (f) {
          var v = o[f];
          if (v !== '' && v != null) c[f] = v;
        });
        if (Object.keys(c).length) rule[sec] = c;
      });
      if (Object.keys(rule).length) out[k] = rule;
    });
    return Object.keys(out).length ? out : null;
  }

  function typoMark(style) {
    var n = typoCount(style);
    return n > 0 ? '<i class="sl-ty-mark">文字样式 ' + n + ' 项</i>' : '';
  }

  function numRowHTML(comp, sec, f) {
    var def = f.def != null ? f.def : ((Number(f.min) + Number(f.max)) / 2);
    return '' +
      '<div class="sl-ty-row" data-comp="' + esc(comp) + '" data-sec="' + sec + '" data-k="' + esc(f.k) +
        '" data-min="' + f.min + '" data-max="' + f.max + '" data-step="' + f.step + '" data-def="' + def + '"' +
        ' data-kind="' + (f.type === 'color' ? 'color' : (f.type === 'select' ? 'select' : 'num')) + '">' +
        '<label>' + esc(f.label || f.k) + '</label>' +
        '<div class="sl-ty-ctl">' +
          (f.type === 'color' ?
            '<input type="color" class="sl-ty-color" value="' + esc(f.def || '#1F2329') + '" data-def="' + esc(f.def || '#1F2329') + '">' +
            '<input type="text" class="sl-ty-hex" maxlength="9" placeholder="沿用灰稿" spellcheck="false">' :
            (f.type === 'select' ?
              '<select class="sl-ty-sel"><option value="">沿用灰稿</option>' +
                (f.options || []).map(function (o) {
                  return '<option value="' + esc(o.v) + '">' + esc(o.label || o.v) + '</option>';
                }).join('') +
              '</select>' :
              '<input type="range" class="sl-ty-range" min="' + f.min + '" max="' + f.max + '" step="' + f.step + '" value="' + def + '">' +
              '<input type="number" class="sl-ty-num" min="' + f.min + '" max="' + f.max + '" step="' + f.step + '" placeholder="沿用">' +
              (f.unit ? '<span class="sl-ty-unit">' + esc(String(f.unit).trim()) + '</span>' : ''))) +
          '<button type="button" class="sl-ty-clear" title="留空，沿用灰稿默认">沿用</button>' +
        '</div>' +
      '</div>';
  }

  function alignRowHTML(comp, sec, def) {
    return '' +
      '<div class="sl-ty-row sl-ty-row-align" data-comp="' + esc(comp) + '" data-sec="' + sec + '" data-k="align" data-kind="align">' +
        '<label>对齐</label>' +
        '<div class="sl-ty-ctl sl-ty-align">' +
          TYPO_ALIGNS.map(function (a) {
            return '<button type="button" class="sl-ty-ab" data-v="' + a.v + '">' + a.label + '</button>';
          }).join('') +
          '<button type="button" class="sl-ty-clear" title="留空，沿用灰稿默认">沿用</button>' +
        '</div>' +
      '</div>';
  }

  function typoPanelHTML(compKey) {
    var comp = T.compMap[compKey];
    if (!comp) return '';
    var fmap = {};
    (comp.fields || []).forEach(function (f) { if (f && f.k) fmap[f.k] = f; });
    var hasAlignF = !!(fmap.align && fmap.align.type === 'align');
    var html = '';
    var textFields = (comp.fields || []).filter(function (f) {
      return f && TYPO_FIELD_KEYS[f.k] && (f.type === 'range' || f.type === 'color' || f.type === 'select');
    });
    if (textFields.length) {
      html += '<div class="sl-ty-sec"><h4>文字样式<em>留空 = 沿用灰稿默认</em></h4>';
      textFields.forEach(function (f) { html += numRowHTML(compKey, 'content', f); });
      html += '</div>';
    }
    html += '<div class="sl-ty-sec"><h4>文段设置<em>留空 = 沿用灰稿默认</em></h4>';
    var alDef = fmap.align && fmap.align.def ? fmap.align.def : 'left';
    html += alignRowHTML(compKey, hasAlignF ? 'content' : 'para', alDef);
    if (fmap.lh) {
      html += numRowHTML(compKey, 'content', {
        k: 'lh', label: '行高', type: 'range', min: fmap.lh.min, max: fmap.lh.max, step: fmap.lh.step, def: fmap.lh.def
      });
    } else {
      html += numRowHTML(compKey, 'para', {
        k: 'line', label: '行距', type: 'range', min: 0.8, max: 3, step: 0.05, def: 1.6
      });
    }
    TYPO_PARAS.forEach(function (f) {
      html += numRowHTML(compKey, 'para', { k: f.k, label: f.label, type: 'range', min: f.min, max: f.max, step: f.step, def: 0, unit: f.unit });
    });
    html += '</div>';
    return html;
  }

  function openTypo(key) {
    var style = (T.styles || []).filter(function (x) { return x.key === key; })[0];
    if (!style) return;
    var comps = TYPO_KEYS.filter(function (k) { return !!T.compMap[k]; });
    if (!comps.length) { toast('文字组件没有加载，请刷新页面重试'); return; }
    var work = typoClone(style.typo);
    var active = comps[0];
    var m = openModal({
      title: style.name + ' · 文字样式',
      desc: '调整基础文字组件的字号/颜色/粗细与段落间距；保存后点「套用到长图」会直接套到对应的灰稿组件上。',
      wide: true
    });

    var tabsHtml = comps.map(function (k) {
      var c = T.compMap[k];
      return '<button type="button" class="sl-ty-tab' + (k === active ? ' is-on' : '') + '" data-comp="' + esc(k) + '">' +
        '<span>' + esc(c.name || k) + '</span><em class="sl-ty-cnt" data-cnt="' + esc(k) + '">' +
        (typoRuleCount(work[k]) || '') + '</em></button>';
    }).join('');
    var panelsHtml = comps.map(function (k) {
      return '<div class="sl-ty-panel' + (k === active ? ' is-on' : '') + '" data-comp="' + esc(k) + '">' +
        typoPanelHTML(k) + '</div>';
    }).join('');
    m.body.innerHTML = '<div class="sl-ty-wrap"><div class="sl-ty-tabs">' + tabsHtml + '</div>' +
      '<div class="sl-ty-panes">' + panelsHtml + '</div></div>';

    function rowVal(row) {
      return typoGet(work, row.getAttribute('data-comp'), row.getAttribute('data-sec'), row.getAttribute('data-k'));
    }
    function rowHas(row) {
      var v = rowVal(row);
      return v !== '' && v != null;
    }
    function syncRow(row, resetControls) {
      var v = rowVal(row);
      var has = v !== '' && v != null;
      row.classList.toggle('is-unset', !has);
      var kind = row.getAttribute('data-kind');
      if (kind === 'align') {
        row.querySelectorAll('.sl-ty-ab').forEach(function (b) {
          b.classList.toggle('is-on', has && b.getAttribute('data-v') === String(v));
        });
        return;
      }
      if (resetControls) {
        if (kind === 'num') {
          var rg = row.querySelector('.sl-ty-range');
          var nm = row.querySelector('.sl-ty-num');
          var def = Number(row.getAttribute('data-def'));
          if (rg) rg.value = has ? Number(v) : (isFinite(def) ? def : 0);
          if (nm) nm.value = has ? String(v) : '';
        } else if (kind === 'color') {
          var ci = row.querySelector('.sl-ty-color');
          var hx = row.querySelector('.sl-ty-hex');
          if (hx) hx.value = has ? String(v) : '';
          if (ci) ci.value = has ? String(v) : (row.querySelector('.sl-ty-color').getAttribute('data-def') || '#1F2329');
        } else if (kind === 'select') {
          var sel = row.querySelector('.sl-ty-sel');
          if (sel) sel.value = has ? String(v) : '';
        }
      }
    }
    function syncTabs() {
      comps.forEach(function (k) {
        var em = m.body.querySelector('[data-cnt="' + k + '"]');
        var n = typoRuleCount(work[k]);
        if (em) em.textContent = n ? String(n) : '';
      });
    }
    m.body.querySelectorAll('.sl-ty-row').forEach(function (row) { syncRow(row, true); });

    function onEdit(e) {
      var t = e.target;
      if (!t || !t.classList) return;
      var row = t.closest('.sl-ty-row');
      if (!row) return;
      var kind = row.getAttribute('data-kind');
      var comp = row.getAttribute('data-comp');
      var sec = row.getAttribute('data-sec');
      var k = row.getAttribute('data-k');
      if (t.classList.contains('sl-ty-range')) {
        var n = Number(t.value);
        if (isFinite(n)) typoSet(work, comp, sec, k, n);
        syncRow(row, true);
      } else if (t.classList.contains('sl-ty-num')) {
        var raw = t.value.trim();
        if (raw === '') typoSet(work, comp, sec, k, '');
        else {
          var n2 = Number(raw);
          if (isFinite(n2)) {
            var mn = Number(row.getAttribute('data-min'));
            var mx = Number(row.getAttribute('data-max'));
            if (isFinite(mn)) n2 = Math.max(mn, n2);
            if (isFinite(mx)) n2 = Math.min(mx, n2);
            typoSet(work, comp, sec, k, n2);
          }
        }
        row.classList.toggle('is-unset', !rowHas(row));
        var rg2 = row.querySelector('.sl-ty-range');
        if (rg2 && rowHas(row)) rg2.value = Number(rowVal(row));
      } else if (t.classList.contains('sl-ty-color')) {
        var cv = String(t.value || '').toUpperCase();
        if (/^#[0-9A-F]{6}$/.test(cv)) {
          typoSet(work, comp, sec, k, cv);
          var hx2 = row.querySelector('.sl-ty-hex');
          if (hx2) hx2.value = cv;
        }
        syncRow(row, false);
      } else if (t.classList.contains('sl-ty-hex')) {
        var hv = t.value.trim();
        if (hv === '') typoSet(work, comp, sec, k, '');
        else if (/^#[0-9a-fA-F]{3,8}$/.test(hv)) {
          typoSet(work, comp, sec, k, hv.toUpperCase());
          var ci2 = row.querySelector('.sl-ty-color');
          if (ci2 && /^#[0-9a-fA-F]{6}$/.test(hv)) ci2.value = hv.toUpperCase();
        }
        row.classList.toggle('is-unset', !rowHas(row));
      } else if (t.classList.contains('sl-ty-sel')) {
        typoSet(work, comp, sec, k, t.value);
        row.classList.toggle('is-unset', !rowHas(row));
      }
      syncTabs();
    }
    function onRowClick(e) {
      var t = e.target;
      if (!t || !t.classList) return;
      var row = t.closest('.sl-ty-row');
      if (!row) return;
      var comp = row.getAttribute('data-comp');
      var sec = row.getAttribute('data-sec');
      var k = row.getAttribute('data-k');
      if (t.classList.contains('sl-ty-ab')) {
        typoSet(work, comp, sec, k, t.getAttribute('data-v'));
        syncRow(row, false);
        syncTabs();
      } else if (t.classList.contains('sl-ty-clear')) {
        typoSet(work, comp, sec, k, '');
        syncRow(row, true);
        syncTabs();
      }
    }
    m.body.addEventListener('input', onEdit);
    m.body.addEventListener('change', onEdit);
    m.body.addEventListener('click', onRowClick);
    m.body.querySelectorAll('.sl-ty-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var k = btn.getAttribute('data-comp');
        m.body.querySelectorAll('.sl-ty-tab').forEach(function (b) { b.classList.toggle('is-on', b === btn); });
        m.body.querySelectorAll('.sl-ty-panel').forEach(function (p) {
          p.classList.toggle('is-on', p.getAttribute('data-comp') === k);
        });
      });
    });

    m.foot.innerHTML = '<button type="button" class="as-btn as-btn-ghost sl-ty-cancel">取消</button>' +
      '<button type="button" class="as-btn as-btn-primary sl-ty-save">保存文字样式</button>';
    m.foot.querySelector('.sl-ty-cancel').addEventListener('click', m.close);
    var saveBtn = m.foot.querySelector('.sl-ty-save');
    saveBtn.addEventListener('click', function () {
      var cur = (T.styles || []).filter(function (x) { return x.key === key; })[0];
      if (!cur) { toast('风格不存在，请刷新后重试'); return; }
      var payload;
      try { payload = JSON.parse(JSON.stringify(cur)); } catch (e) { payload = null; }
      if (!payload) { toast('风格数据异常，保存失败'); return; }
      var cleaned = cleanTypo(work);
      if (cleaned) payload.typo = cleaned;
      else delete payload.typo;
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      postJson('/api/push/styles', { style: payload }).then(function () {
        toast('文字样式已保存到风格「' + cur.name + '」');
        m.close();
        T.loadStyles(function () {
          render();
          if (window.PUSH && window.PUSH.reloadStyles) window.PUSH.reloadStyles();
        }, true);
      }).catch(function (e) {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存文字样式';
        toast('保存失败：' + (e.message || e));
      });
    });
  }

  function ensure() {
    if (loaded) return;
    loaded = true;
    render();
    T.loadStyles(function () { if (loaded) render(); }, true);
  }

  /* ---------------------------- 通用弹窗 ---------------------------- */

  function openModal(opt) {
    var mask = document.createElement('div');
    mask.className = 'sl-mask';
    mask.innerHTML = '' +
      '<div class="sl-modal' + (opt.wide ? ' is-wide' : '') + '">' +
        '<div class="sl-modal-head"><b></b><span></span><button class="sl-x" type="button" aria-label="关闭">×</button></div>' +
        '<div class="sl-modal-body"></div>' +
        '<div class="sl-modal-foot"></div>' +
      '</div>';
    mask.querySelector('.sl-modal-head b').textContent = opt.title || '';
    mask.querySelector('.sl-modal-head span').textContent = opt.desc || '';
    var body = mask.querySelector('.sl-modal-body');
    var foot = mask.querySelector('.sl-modal-foot');

    function close() {
      document.removeEventListener('keydown', onKey);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.body.appendChild(mask);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    mask.querySelector('.sl-x').addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    return { body: body, foot: foot, close: close };
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'cl-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () {
      t.classList.add('is-out');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 420);
    }, 1800);
  }

  function postJson(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('请求失败 ' + r.status));
        return j;
      });
    });
  }

  function removeStyle(key) {
    var s = (T.styles || []).filter(function (x) { return x.key === key; })[0];
    if (!s) return;
    if (!window.confirm('删除风格「' + s.name + '」？已套用它的长图会退回默认配色。')) return;
    postJson('/api/push/styles', { remove: true, key: key }).then(function () {
      toast('已删除');
      T.loadStyles(function () { render(); }, true);
      if (window.PUSH && PUSH.reloadStyles) PUSH.reloadStyles();
    }).catch(function (e) {
      toast('删除失败：' + (e.message || e));
    });
  }

  /* ---------------------------- 文稿 → 长图 ---------------------------- */

  function parseScript(raw) {
    var lines = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split('\n');
    var secs = [];
    var cur = null;
    function start(title) {
      cur = { title: String(title || '').trim(), lines: [] };
      secs.push(cur);
    }
    for (var i = 0; i < lines.length; i += 1) {
      var t = lines[i].trim();
      if (!t) { if (cur) cur.lines.push(''); continue; }
      var m;
      if ((m = t.match(/^#{1,6}\s*(.+)$/))) { start(m[1]); continue; }
      if ((m = t.match(/^第[一二三四五六七八九十百]+[章节部分篇]\s*[、.．:：]?\s*(.*)$/))) { start(m[1] || t); continue; }
      if ((m = t.match(/^[一二三四五六七八九十]+[、.．]\s*(.+)$/)) && t.length <= 42) { start(m[1]); continue; }
      if ((m = t.match(/^\d+[、.．)]\s*(.+)$/)) && t.length <= 46) { start(m[1]); continue; }
      if (!cur) start('');
      cur.lines.push(t);
    }
    return secs.filter(function (s) { return s.title || s.lines.join('').trim(); });
  }

  function isListLine(t) {
    return /^([-•·*]|（?\d+[)）]|[（(][一二三四五六七八九十]+[)）])\s*/.test(t) && t.length <= 140;
  }

  function sentenceSplit(s) {
    var parts = String(s == null ? '' : s).split(/([。！？；])/);
    var out = [];
    var cur = '';
    for (var i = 0; i < parts.length; i += 1) {
      cur += parts[i];
      if (/[。！？；]/.test(parts[i])) { out.push(cur); cur = ''; }
    }
    if (cur.trim()) out.push(cur);
    return out.map(function (x) { return x.trim(); }).filter(Boolean);
  }

  /* 纯段落文稿（没有 # / 一、这类标题）自动切层：先按空行，不够再按句子，每层不超过 320 字 */
  function autoSecs(raw) {
    var paras = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split(/\n+/)
      .map(function (x) { return x.trim(); }).filter(Boolean);
    if (paras.length < 2) {
      var chunks = [];
      var cur = '';
      sentenceSplit(paras[0] || '').forEach(function (s) {
        if (cur && (cur.length + s.length) > 140) { chunks.push(cur); cur = ''; }
        cur += s;
      });
      if (cur) chunks.push(cur);
      paras = chunks;
    }
    var merged = [];
    var buf = '';
    paras.forEach(function (p) {
      if (!buf) { buf = p; return; }
      if ((buf.length + p.length) > 320) { merged.push(buf); buf = p; return; }
      buf += p;
    });
    if (buf) merged.push(buf);
    return merged;
  }

  /* 组件默认内容里写死的颜色，生成时去掉，让组件回落到风格主题色 */
  var THEME_KEYS = {
    'heading-xl': ['color'],
    'text-body': ['color'],
    'insight-list': ['accent'],
    'source-s': ['color'],
    'divider': ['color']
  };

  function mk(tpl, patch) {
    var c = cloneDef(tpl);
    (THEME_KEYS[tpl] || []).forEach(function (k) { delete c[k]; });
    if (patch) for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) c[k] = patch[k];
    return T.makeBlock(tpl, 100, c);
  }

  function cloneDef(tpl) {
    var d = T.defContent(tpl) || {};
    return T.clone ? T.clone(d) : JSON.parse(JSON.stringify(d));
  }

  function textBlocks(lines) {
    var out = [];
    var para = [];
    var list = [];
    function flushPara() {
      var s = para.join('\n').trim();
      if (s) out.push(mk('text-body', { text: s }));
      para = [];
    }
    function flushList() {
      if (list.length) {
        out.push(mk('insight-list', { items: list.map(function (x) { return { t: x, d: '' }; }) }));
        list = [];
      }
    }
    lines.forEach(function (raw) {
      var t = String(raw == null ? '' : raw).trim();
      if (!t) { flushPara(); flushList(); return; }
      if (isListLine(t)) {
        flushPara();
        list.push(t.replace(/^([-•·*]|（?\d+[)）]|[（(][一二三四五六七八九十]+[)）])\s*/, ''));
        return;
      }
      flushList();
      para.push(t);
    });
    flushPara();
    flushList();
    return out;
  }

  function mkFloor(type, blocks) {
    var f = T.floorFromPreset(type === 'hero' ? 'hero' : 'hotspot');
    f.type = type;
    f.blocks = blocks;
    return f;
  }

  /* ---------------------------- 规则兜底：数字 → 指标卡 / 图表 ---------------------------- */

  var UNIT_RE = '(?:%|％|万亿元|亿元|万元|万亿|亿|万|个百分点|倍|个|家|只|元|点)';

  /* 「标签 数值单位」：近一年 18.6% / 规模：1.71万亿元 */
  function pickKpis(lines) {
    var out = [];
    var seen = {};
    lines.forEach(function (raw) {
      var t = String(raw == null ? '' : raw).trim();
      if (!t || isListLine(t)) return;
      var re = new RegExp('([^0-9，,。；;、：:（()）\\s]{2,12})\\s*[:：]?\\s*(-?\\d[\\d,]*\\.?\\d*)\\s*(' + UNIT_RE + ')', 'g');
      var m;
      while ((m = re.exec(t))) {
        var label = m[1].trim();
        var v = m[2].replace(/,/g, '');
        var u = m[3];
        var key = label + '|' + v + u;
        if (seen[key]) continue;
        seen[key] = 1;
        out.push({ v: v, u: u, l: label });
      }
    });
    return out;
  }

  /* 「医药 12.3%、电子 8.7%、计算机 5.1%」→ 柱状图 */
  function pickSeriesLine(t) {
    var parts = String(t || '').split(/[、，,;；]/);
    if (parts.length < 3) return null;
    var rows = [];
    var re = new RegExp('^\\s*([^0-9]{2,14}?)\\s*[:：]?\\s*(-?\\d[\\d,]*\\.?\\d*)\\s*(' + UNIT_RE + ')?\\s*$');
    parts.forEach(function (p) {
      var m = p.match(re);
      if (!m) return;
      var n = Number(m[2].replace(/,/g, ''));
      if (!isFinite(n)) return;
      rows.push({ name: m[1].trim(), values: [n] });
    });
    return rows.length >= 3 ? rows : null;
  }

  function ruleFloors(secs, images) {
    var floors = [];
    secs.forEach(function (sec, si) {
      var lines = (sec.lines || []).filter(function (x) { return String(x || '').trim(); });
      var blocks = [];
      if (sec.title) blocks.push(mk('heading-l', { kicker: '', text: sec.title, showRule: true }));

      var isRisk = /风险提示|免责|不构成投资建议/.test(sec.title || '');
      if (isRisk) {
        blocks.push(mk('text-body', { text: lines.join('\n') }));
        floors.push({ title: sec.title, blocks: blocks, image: 0 });
        return;
      }

      var kpis = pickKpis(lines);
      var seriesRows = null;
      lines.forEach(function (ln) {
        if (!seriesRows) seriesRows = pickSeriesLine(ln);
      });

      blocks = blocks.concat(textBlocks(lines));
      if (kpis.length >= 2) {
        blocks.splice(sec.title ? 1 : 0, 0, mk('kpi-circle-3', { items: kpis.slice(0, 3) }));
      } else if (kpis.length === 1) {
        blocks.splice(sec.title ? 1 : 0, 0, mk('kpi-stat-1', { v: kpis[0].v, u: kpis[0].u, l: kpis[0].l }));
      }
      if (seriesRows) {
        blocks.push(mk('chart-bar', { title: '', unit: '%', series: ['数值'], rows: seriesRows, h: 400 }));
      }
      if (!blocks.length) return;
      floors.push({ title: sec.title || '', blocks: blocks, image: 0, si: si });
    });
    return floors;
  }

  /* ---------------------------- AI 编排 ---------------------------- */

  var PLAN_SCHEMA = [
    '只输出 JSON，不要解释、不要代码块。结构：',
    '{"heroTitle":"头图主标题","heroBody":"头图副标题（1-2 句）",',
    ' "floors":[{"title":"楼层标题","kicker":"英文小标，可空字符串","image":配图序号或 0,',
    '   "blocks":[ ... ]}]}',
    'blocks 里每个对象的 tpl 必须是下面之一，字段名必须完全一致：',
    '{"tpl":"text-body","text":"正文"}',
    '{"tpl":"insight-list","items":[{"t":"观点","d":"说明"}]}',
    '{"tpl":"kpi-circle-3","items":[{"v":"18.6","u":"%","l":"近一年"}]}',
    '{"tpl":"kpi-stat-1","v":"18.6","u":"%","l":"说明"}',
    '{"tpl":"chart-bar","title":"图标题","unit":"%","series":["系列名"],"rows":[{"name":"分类","values":[12.3]}]}',
    '{"tpl":"chart-donut","title":"图标题","rows":[{"name":"分类","value":30}]}',
    '{"tpl":"source-s","text":"数据来源与风险提示"}',
    '规则：',
    '1. 所有文字和数字必须来自文稿，禁止编造；文稿里没有数据就不要输出图表或指标卡。',
    '2. 每个楼层 2-4 个 blocks；要点用 insight-list，段落用 text-body。',
    '3. 最后一个楼层放一个 source-s 写数据来源与风险提示。',
    '4. image 填配图序号（把该配图放进这一层），没有配图就填 0。'
  ].join('\n');

  function parseJsonLoose(s) {
    var t = String(s == null ? '' : s).trim();
    t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
    var a = t.indexOf('{');
    var b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('模型没有返回 JSON');
    return JSON.parse(t.slice(a, b + 1));
  }

  function aiReady() {
    var Api = window.Api;
    return !!(Api && Api.chat && Api.isTextReady && Api.isTextReady());
  }

  function planWithAI(text, title, images) {
    var Api = window.Api;
    var imgNote = '';
    if (images.length) {
      imgNote = '\n\n可用配图（用序号引用，每张最多用一次）：\n' +
        images.map(function (im, i) { return (i + 1) + '. ' + im.name; }).join('\n');
    }
    return Api.chat({
      temperature: 0.2,
      maxTokens: 4000,
      messages: [
        { role: 'system', content: '你是金融长图编排助手，只输出合法 JSON。' },
        { role: 'user', content: PLAN_SCHEMA + '\n\n长图标题：' + title + imgNote + '\n\n文稿：\n' + text }
      ]
    }).then(function (out) {
      var j = parseJsonLoose(out);
      if (!j || !Array.isArray(j.floors) || !j.floors.length) throw new Error('模型返回的楼层是空的');
      return j;
    });
  }

  /* 模型给的 block 规格 → 真实组件块；不认识的组件直接丢弃，绝不让坏数据进文档 */
  var ALLOWED_TPL = {
    'text-body': 1, 'insight-list': 1, 'kpi-circle-3': 1, 'kpi-stat-1': 1,
    'chart-bar': 1, 'chart-donut': 1, 'source-s': 1
  };

  function numList(arr, len) {
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var n = Number(arr[i]);
      out.push(isFinite(n) ? n : 0);
    }
    while (out.length < (len || 0)) out.push(0);
    return out;
  }

  function blockFromSpec(spec) {
    if (!spec || typeof spec !== 'object') return null;
    var tpl = String(spec.tpl || '');
    if (!ALLOWED_TPL[tpl]) return null;
    if (tpl === 'text-body') {
      var txt = String(spec.text == null ? '' : spec.text).trim();
      return txt ? mk('text-body', { text: txt }) : null;
    }
    if (tpl === 'source-s') {
      var src = String(spec.text == null ? '' : spec.text).trim();
      return src ? mk('source-s', { text: src }) : null;
    }
    if (tpl === 'insight-list') {
      var items = (Array.isArray(spec.items) ? spec.items : []).map(function (it) {
        return { t: String((it && it.t) || '').trim(), d: String((it && it.d) || '').trim() };
      }).filter(function (it) { return it.t; });
      return items.length ? mk('insight-list', { items: items }) : null;
    }
    if (tpl === 'kpi-circle-3') {
      var ks = (Array.isArray(spec.items) ? spec.items : []).map(function (it) {
        return { v: String((it && it.v) == null ? '' : it.v).trim(), u: String((it && it.u) || '').trim(), l: String((it && it.l) || '').trim() };
      }).filter(function (it) { return it.v; });
      return ks.length ? mk('kpi-circle-3', { items: ks.slice(0, 6) }) : null;
    }
    if (tpl === 'kpi-stat-1') {
      var v = String(spec.v == null ? '' : spec.v).trim();
      return v ? mk('kpi-stat-1', { v: v, u: String(spec.u || '').trim(), l: String(spec.l || '').trim() }) : null;
    }
    if (tpl === 'chart-bar') {
      var series = (Array.isArray(spec.series) ? spec.series : []).map(function (s) { return String(s || '').trim(); }).filter(Boolean);
      if (!series.length) series = ['数值'];
      var rows = (Array.isArray(spec.rows) ? spec.rows : []).map(function (r) {
        return { name: String((r && r.name) || '').trim(), values: numList((r && r.values) || [], series.length) };
      }).filter(function (r) { return r.name; });
      if (rows.length < 2) return null;
      return mk('chart-bar', {
        title: String(spec.title || '').trim(),
        unit: String(spec.unit || '').trim(),
        series: series,
        rows: rows,
        h: 400
      });
    }
    if (tpl === 'chart-donut') {
      var drows = (Array.isArray(spec.rows) ? spec.rows : []).map(function (r) {
        var n = Number(r && r.value);
        return { name: String((r && r.name) || '').trim(), value: isFinite(n) ? n : 0 };
      }).filter(function (r) { return r.name; });
      if (drows.length < 2) return null;
      return mk('chart-donut', { title: String(spec.title || '').trim(), rows: drows, h: 420 });
    }
    return null;
  }

  /* ---------------------------- 配图：原图嵌入 / 识图重绘 ---------------------------- */

  function readFiles(files) {
    var list = Array.prototype.slice.call(files || []);
    return Promise.all(list.map(function (f) {
      return new Promise(function (resolve) {
        var fr = new FileReader();
        fr.onload = function () { resolve({ name: f.name, dataUrl: String(fr.result || '') }); };
        fr.onerror = function () { resolve(null); };
        fr.readAsDataURL(f);
      });
    })).then(function (arr) {
      return arr.filter(function (x) { return x && x.dataUrl; });
    });
  }

  var CHART_PROMPT = '这是一张金融数据图表截图。请读出图中的数据，只输出 JSON：' +
    '{"kind":"bar|donut|line|kpi|none","title":"图标题","unit":"单位",' +
    '"series":["系列名"],"rows":[{"name":"分类","values":[数字]}],' +
    '"items":[{"v":"数值","u":"单位","l":"标签"}]}' +
    '。数字必须与图中完全一致；看不清或不是数据图就返回 kind=none。不要输出任何解释。';

  function extractChart(img) {
    var Api = window.Api;
    if (!Api || !Api.chat) return Promise.reject(new Error('当前没有可用的模型接口'));
    return Api.chat({
      temperature: 0,
      messages: [
        { role: 'system', content: '只输出合法 JSON。' },
        { role: 'user', content: [
          { type: 'text', text: CHART_PROMPT },
          { type: 'image_url', image_url: { url: img.dataUrl } }
        ] }
      ]
    }).then(parseJsonLoose);
  }

  /* 识图结果核对：数字必须由人确认后才允许进文档 */
  function openVerify(img, data) {
    return new Promise(function (resolve) {
      var d = openModal({
        title: '核对识图数据',
        desc: 'AI 读出的数字可能有误，请逐项核对后再用；不确定就点「改回原图」。',
        wide: true
      });
      var kind = String(data.kind || 'none');
      var body = document.createElement('div');
      var rows = Array.isArray(data.rows) ? data.rows : [];
      var items = Array.isArray(data.items) ? data.items : [];
      var series = Array.isArray(data.series) ? data.series : [];

      var html = '<div class="sl-verify">' +
        '<img class="sl-verify-img" src="' + esc(img.dataUrl) + '" alt="">' +
        '<div class="sl-verify-main">' +
        '<label class="sl-f"><span>图表类型</span><select id="slVk">' +
        '<option value="bar"' + (kind === 'bar' ? ' selected' : '') + '>柱状图</option>' +
        '<option value="donut"' + (kind === 'donut' ? ' selected' : '') + '>环形图</option>' +
        '<option value="line"' + (kind === 'line' ? ' selected' : '') + '>折线图</option>' +
        '<option value="kpi"' + (kind === 'kpi' ? ' selected' : '') + '>指标卡</option>' +
        '</select></label>' +
        '<label class="sl-f"><span>图标题</span><input type="text" id="slVt" value="' + esc(data.title || '') + '"></label>' +
        '<label class="sl-f"><span>单位</span><input type="text" id="slVu" value="' + esc(data.unit || '') + '"></label>' +
        '<div class="sl-tbl-wrap"><table class="sl-tbl" id="slVtbl"></table></div>' +
        '<p class="sl-tip">数字直接在这里改，改完点「确认数据」才会生成可编辑图表。</p>' +
        '</div></div>';
      body.innerHTML = html;
      d.body.appendChild(body);

      var tbl = body.querySelector('#slVtbl');
      var model = kind === 'kpi'
        ? { mode: 'kpi', items: items.map(function (it) { return { v: String(it.v || ''), u: String(it.u || ''), l: String(it.l || '') }; }) }
        : { mode: 'rows', series: series.length ? series.slice() : ['数值'], rows: rows.map(function (r) { return { name: String(r.name || ''), values: (r.values || []).map(function (x) { return x; }) }; }) };

      function draw() {
        if (model.mode === 'kpi') {
          tbl.innerHTML = '<thead><tr><th>数值</th><th>单位</th><th>标签</th></tr></thead><tbody>' +
            model.items.map(function (it, i) {
              return '<tr><td><input data-i="' + i + '" data-k="v" value="' + esc(it.v) + '"></td>' +
                '<td><input data-i="' + i + '" data-k="u" value="' + esc(it.u) + '"></td>' +
                '<td><input data-i="' + i + '" data-k="l" value="' + esc(it.l) + '"></td></tr>';
            }).join('') + '</tbody>';
          return;
        }
        tbl.innerHTML = '<thead><tr><th>分类</th>' +
          model.series.map(function (s, si) {
            return '<th><input data-ser="' + si + '" value="' + esc(s) + '"></th>';
          }).join('') + '</tr></thead><tbody>' +
          model.rows.map(function (r, i) {
            return '<tr><td><input data-i="' + i + '" data-k="name" value="' + esc(r.name) + '"></td>' +
              model.series.map(function (s, si) {
                return '<td><input data-i="' + i + '" data-k="v" data-si="' + si + '" value="' + esc(r.values[si] == null ? '' : r.values[si]) + '"></td>';
              }).join('') + '</tr>';
          }).join('') + '</tbody>';
      }
      draw();

      tbl.addEventListener('input', function (e) {
        var t = e.target;
        if (!t || t.tagName !== 'INPUT') return;
        if (t.hasAttribute('data-ser')) {
          model.series[Number(t.getAttribute('data-ser'))] = t.value;
          return;
        }
        var i = Number(t.getAttribute('data-i'));
        var k = t.getAttribute('data-k');
        if (model.mode === 'kpi') {
          if (model.items[i]) model.items[i][k] = t.value;
          return;
        }
        if (!model.rows[i]) return;
        if (k === 'name') model.rows[i].name = t.value;
        else {
          var si = Number(t.getAttribute('data-si')) || 0;
          var n = Number(t.value);
          model.rows[i].values[si] = isFinite(n) ? n : 0;
        }
      });

      body.querySelector('#slVk').addEventListener('change', function (e) {
        var v = e.target.value;
        if (v === 'kpi' && model.mode !== 'kpi') {
          model = { mode: 'kpi', items: model.rows.slice(0, 3).map(function (r) { return { v: String(r.values[0] == null ? '' : r.values[0]), u: '', l: r.name }; }) };
        } else if (v !== 'kpi' && model.mode === 'kpi') {
          model = { mode: 'rows', series: ['数值'], rows: model.items.map(function (it) { return { name: it.l || it.v, values: [Number(it.v) || 0] }; }) };
        }
        draw();
      });

      var back = document.createElement('button');
      back.className = 'as-btn as-btn-ghost';
      back.type = 'button';
      back.textContent = '改回原图';
      back.addEventListener('click', function () { d.close(); resolve(null); });

      var ok = document.createElement('button');
      ok.className = 'as-btn as-btn-primary';
      ok.type = 'button';
      ok.textContent = '确认数据';
      ok.addEventListener('click', function () {
        var k = body.querySelector('#slVk').value;
        var out = {
          kind: k,
          title: body.querySelector('#slVt').value.trim(),
          unit: body.querySelector('#slVu').value.trim()
        };
        if (model.mode === 'kpi') out.items = model.items;
        else { out.series = model.series; out.rows = model.rows; }
        d.close();
        resolve(out);
      });

      d.foot.appendChild(back);
      d.foot.appendChild(ok);
    });
  }

  function chartBlockFrom(data) {
    if (!data) return null;
    var kind = String(data.kind || 'none');
    if (kind === 'kpi') {
      var items = (data.items || []).filter(function (it) { return String(it.v || '').trim(); });
      return items.length ? mk('kpi-circle-3', { items: items.slice(0, 6) }) : null;
    }
    var rows = (data.rows || []).filter(function (r) { return String(r.name || '').trim(); });
    if (rows.length < 2) return null;
    if (kind === 'donut') {
      return mk('chart-donut', {
        title: data.title || '',
        rows: rows.map(function (r) { return { name: r.name, value: Number(r.values[0]) || 0 }; }),
        h: 420
      });
    }
    var series = (data.series && data.series.length) ? data.series : ['数值'];
    return mk(kind === 'line' ? 'chart-line' : 'chart-bar', {
      title: data.title || '',
      unit: data.unit || '',
      series: series,
      rows: rows.map(function (r) {
        return { name: r.name, values: series.map(function (s, si) { return Number(r.values[si]) || 0; }) };
      }),
      h: 400
    });
  }

  function imageBlock(img) {
    var alt = String(img.name || '配图').replace(/\.[a-z0-9]+$/i, '').slice(0, 20) || '配图';
    return mk('image-free', { src: img.dataUrl, alt: alt });
  }

  /* 逐张确认：默认原图嵌入保真；选「识图重绘」才调模型，并把读出的数字交给你核对 */
  function confirmImages(images) {
    return new Promise(function (resolve) {
      var d = openModal({
        title: '配图怎么处理',
        desc: '原图嵌入＝完全保真、不可改数字；识图重绘＝换成可编辑图表，数字需要你核对。',
        wide: true
      });
      var box = document.createElement('div');
      box.className = 'sl-imgs';
      box.innerHTML = images.map(function (im, i) {
        return '<div class="sl-img-row" data-i="' + i + '">' +
          '<img src="' + esc(im.dataUrl) + '" alt="">' +
          '<div class="sl-img-meta"><b>' + esc(im.name) + '</b>' +
          '<label><input type="radio" name="slm' + i + '" value="embed" checked> 原图嵌入（保真）</label>' +
          '<label><input type="radio" name="slm' + i + '" value="chart"> 识图重绘为可编辑图表</label>' +
          '</div></div>';
      }).join('');
      d.body.appendChild(box);

      var cancel = document.createElement('button');
      cancel.className = 'as-btn as-btn-ghost';
      cancel.type = 'button';
      cancel.textContent = '返回';
      cancel.addEventListener('click', function () { d.close(); resolve(null); });

      var go = document.createElement('button');
      go.className = 'as-btn as-btn-primary';
      go.type = 'button';
      go.textContent = '继续生成';
      go.addEventListener('click', function () {
        var out = images.map(function (im, i) {
          var pick = box.querySelector('input[name="slm' + i + '"]:checked');
          return { img: im, mode: pick ? pick.value : 'embed', chart: null };
        });
        d.close();
        resolve(out);
      });

      d.foot.appendChild(cancel);
      d.foot.appendChild(go);
    });
  }

  /* ---------------------------- 组装文档 ---------------------------- */

  function buildDoc(opts) {
    var floors = [];
    var heroTitle = String(opts.heroTitle || opts.title || '未命名长图').slice(0, 60);
    floors.push(mkFloor('hero', [
      mk('heading-xl', { text: heroTitle }),
      mk('text-body', { text: opts.heroBody || '把文稿粘贴进来，自动按段落生成可编辑长图。' })
    ]));

    var body = (opts.floors || []).filter(function (f) { return f && f.blocks && f.blocks.length; });
    var imgs = (opts.images || []).slice();
    var used = {};

    body.forEach(function (f) {
      var blocks = f.blocks.slice();
      /* 模型指定了这一层放哪张图 */
      var want = Number(f.image) || 0;
      if (want > 0 && imgs[want - 1] && !used[want - 1]) {
        used[want - 1] = 1;
        blocks.push(chartBlockFrom(imgs[want - 1].chart) || imageBlock(imgs[want - 1].img));
      }
      floors.push(mkFloor('normal', blocks));
    });

    /* 没被引用的图按顺序补到最后一层之后 */
    var left = [];
    imgs.forEach(function (im, i) { if (!used[i]) left.push(im); });
    if (left.length) {
      var blocks = [mk('heading-l', { kicker: '', text: '配图', showRule: true })];
      left.forEach(function (im) {
        blocks.push(chartBlockFrom(im.chart) || imageBlock(im.img));
      });
      floors.push(mkFloor('normal', blocks));
    }

    return {
      meta: {
        product: '',
        index: '',
        as_of: '',
        canvasW: 1080,
        outputW: 2160,
        title: opts.title || heroTitle,
        styleId: opts.styleKey || 'blue-classic',
        updatedAt: new Date().toISOString()
      },
      floors: floors
    };
  }

  function openGenDoc() {
    var d = openModal({
      title: '文稿生成长图',
      desc: '粘贴文稿、选风格、可选上传配图。生成后在「推产品」里继续改字、换风格、导出。',
      wide: true
    });

    var styleOpts = (T.styles || []).map(function (s) {
      return '<option value="' + esc(s.key) + '">' + esc(s.name) + '</option>';
    }).join('');
    if (!styleOpts) styleOpts = '<option value="blue-classic">蓝调经典</option>';

    var form = document.createElement('div');
    form.innerHTML = '' +
      '<label class="sl-f"><span>长图标题</span><input type="text" id="slDocName" maxlength="60" placeholder="默认取文稿第一个标题"></label>' +
      '<label class="sl-f"><span>套用风格</span><select id="slDocStyle">' + styleOpts + '</select></label>' +
      '<label class="sl-f sl-f-col"><span>文稿内容</span>' +
        '<textarea id="slDocText" placeholder="# 标题（也可写成 一、标题）&#10;正文段落直接粘贴，空行分段。&#10;- 以短横线 / 数字开头会识别成要点列表&#10;&#10;## 第二个小标题&#10;这里继续写正文……"></textarea>' +
      '</label>' +
      '<label class="sl-f"><span>配图（可选，可多选）</span><input type="file" accept="image/*" id="slDocImgs" multiple></label>' +
      '<div class="sl-imgs" id="slImgList"></div>' +
      '<p class="sl-tip">' +
        (aiReady()
          ? '已配置文本模型：会按文稿语义自动编排成<b>指标卡 / 图表 / 要点 / 段落</b>，数字只用文稿里写的。'
          : '未配置文本模型：按规则识别（标题 / 段落 / 要点 / 「标签 数值」→ 指标卡）。配置模型后可自动编排图表。') +
        '配图默认<b>原图嵌入保真</b>，需要转成可编辑图表时在下一步逐张确认。' +
      '</p>';
    d.body.appendChild(form);

    var nameEl = form.querySelector('#slDocName');
    var textEl = form.querySelector('#slDocText');
    var styleEl = form.querySelector('#slDocStyle');
    var imgEl = form.querySelector('#slDocImgs');
    var imgList = form.querySelector('#slImgList');
    var images = [];

    imgEl.addEventListener('change', function () {
      if (!imgEl.files || !imgEl.files.length) { images = []; imgList.innerHTML = ''; return; }
      readFiles(imgEl.files).then(function (list) {
        images = list;
        imgList.innerHTML = list.map(function (im) {
          return '<div class="sl-img-row"><img src="' + esc(im.dataUrl) + '" alt=""><div class="sl-img-meta"><b>' +
            esc(im.name) + '</b><span>生成时选择：原图嵌入 / 识图重绘</span></div></div>';
        }).join('');
      });
    });

    var cancel = document.createElement('button');
    cancel.className = 'as-btn as-btn-ghost';
    cancel.type = 'button';
    cancel.textContent = '取消';
    cancel.addEventListener('click', d.close);

    var go = document.createElement('button');
    go.className = 'as-btn as-btn-primary';
    go.type = 'button';
    go.textContent = '生成可编辑长图';

    function setBusy(on, label) {
      go.disabled = on;
      go.textContent = on ? (label || '生成中…') : '生成可编辑长图';
    }

    go.addEventListener('click', function () {
      var text = textEl.value || '';
      if (!text.trim()) { toast('先把文稿粘贴进来'); textEl.focus(); return; }
      var title = (nameEl.value || '').trim();
      var secs = parseScript(text);
      /* 整篇没有标题标记：按段落/句子自动切楼层，保证「粘一段文字」也能出多楼层长图 */
      var loose = !secs.length || (secs.length === 1 && !secs[0].title);
      var heroTitle = title;
      var heroBody = '';
      if (loose) {
        var chunks = autoSecs(text);
        var head = chunks.shift() || '';
        heroBody = head.slice(0, 200);
        var tail = head.slice(200).trim();
        if (tail) chunks.unshift(tail);
        if (!heroTitle) {
          heroTitle = (sentenceSplit(head)[0] || head).replace(/[。！？；，,]$/, '').slice(0, 30);
        }
        secs = chunks.map(function (c) { return { title: '', lines: [c] }; });
      }
      if (!heroTitle) heroTitle = (secs[0] && secs[0].title) || '文稿长图 ' + new Date().toLocaleDateString('zh-CN');
      if (!title) title = heroTitle;
      var styleKey = styleEl.value;

      setBusy(true, '准备中…');

      var picked = [];
      var decided = images.length ? confirmImages(images) : Promise.resolve([]);
      decided.then(function (list) {
        if (list === null) { setBusy(false); return null; }
        picked = list;
        /* 需要重绘的图逐张识图 + 人工核对 */
        var chain = Promise.resolve(list);
        list.forEach(function (one) {
          if (one.mode !== 'chart') return;
          chain = chain.then(function (acc) {
            setBusy(true, '识图中…');
            return extractChart(one.img)
              .then(function (data) {
                if (!data || String(data.kind || 'none') === 'none') {
                  toast('「' + one.img.name + '」没读出数据，按原图嵌入');
                  return acc;
                }
                return openVerify(one.img, data).then(function (ok) {
                  if (ok) one.chart = ok;
                  return acc;
                });
              })
              .catch(function (e) {
                toast('「' + one.img.name + '」识图失败，按原图嵌入：' + (e.message || e));
                return acc;
              });
          });
        });
        return chain;
      }).then(function (list) {
        if (!list) return null;
        setBusy(true, '编排中…');
        var fallback;
        if (loose) {
          fallback = {
            heroTitle: heroTitle.slice(0, 60),
            heroBody: (heroBody || heroTitle).slice(0, 320),
            floors: ruleFloors(secs, images)
          };
        } else {
          var first = secs[0] || { title: heroTitle, lines: [] };
          var paras = (first.lines || []).filter(function (x) { return String(x || '').trim(); });
          fallback = {
            heroTitle: (first.title || heroTitle).slice(0, 60),
            heroBody: paras.slice(0, 2).join('\n').slice(0, 320),
            floors: ruleFloors(secs.slice(1), images)
          };
        }
        if (!aiReady()) return fallback;
        return planWithAI(text, title, images).then(function (plan) {
          var out = [];
          (plan.floors || []).forEach(function (f) {
            var blocks = [];
            (f.blocks || []).forEach(function (spec) {
              var b = blockFromSpec(spec);
              if (b) blocks.push(b);
            });
            if (!blocks.length) return;
            out.push({
              title: String(f.title || '').trim(),
              blocks: blocks,
              image: Number(f.image) || 0
            });
          });
          if (!out.length) return fallback;
          return {
            heroTitle: String(plan.heroTitle || fallback.heroTitle).slice(0, 60),
            heroBody: String(plan.heroBody || fallback.heroBody).slice(0, 320),
            floors: out
          };
        }).catch(function (e) {
          toast('模型编排失败，已按规则生成：' + (e.message || e));
          return fallback;
        });
      }).then(function (plan) {
        if (!plan) return null;
        var doc = buildDoc({
          title: title,
          styleKey: styleKey,
          heroTitle: plan.heroTitle,
          heroBody: plan.heroBody,
          floors: plan.floors,
          images: picked
        });
        setBusy(true, '保存中…');
        return postJson('/api/push/docs/create', { name: title, doc: doc });
      }).then(function (j) {
        if (!j) return;
        d.close();
        toast('长图已生成，正在打开编辑器');
        if (window.switchSystem) window.switchSystem('push');
        setTimeout(function () {
          if (window.PUSH && PUSH.openDoc) PUSH.openDoc(j.id);
        }, 120);
      }).catch(function (e) {
        setBusy(false);
        toast('生成失败：' + (e.message || e));
      });
    });

    d.foot.appendChild(cancel);
    d.foot.appendChild(go);
    setTimeout(function () { textEl.focus(); }, 60);
  }

  /* ---------------------------- 事件 ---------------------------- */

  if (tabs) {
    tabs.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-type]');
      if (!b) return;
      filter = b.getAttribute('data-type');
      tabs.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
      if (loaded) render();
    });
  }

  /* 造风格只走轻量复刻：头图 + 热点 / 普通两张楼层卡片皮。不存组件样板，
     组件和图片的重绘交给用户在灰稿里用组件复刻单独做。 */
  if (newBtn) newBtn.addEventListener('click', function () {
    var S = window.StyleSkin;
    if (S && typeof S.open === 'function') { S.open(); return; }
    toast('复刻模块没有加载，请刷新页面重试');
  });
  if (genBtn) genBtn.addEventListener('click', openGenDoc);

  if (help) {
    help.addEventListener('click', function () {
      var msg = '风格库怎么用：\n\n' +
        '一、复刻风格\n' +
        '点「＋ 复刻风格」，上传一张你喜欢的头图，再分别上传一张热点楼层截图、一张普通楼层截图；AI 只保留两张卡片的壳（配色 / 圆角 / 描边 / 阴影 / 徽标）和楼层大标题、楼层小标题两个标题区。\n' +
        '正文段落、图片占位、风险提示这些内容都不进皮，文稿一键渲染时再往里填。图里没有小标题，AI 会按这张卡片的风格自己补一个。每张皮都能像组件复刻那样拖动、缩放、双击改字，确认后固定成风格。\n\n' +
        '二、套用风格\n' +
        '点风格卡「套用到长图」，整篇楼层换成同一张卡片皮、头图换成复刻头图；灰稿的文字、数据、组件结构一律不动。也可以到「推产品」工具栏的风格下拉里切换。\n\n' +
        '三、组件和图片怎么变成图片\n' +
        '套完风格后，灰稿里的组件仍是线框；但在风格卡上点「调文字」保存的文字样式（字号、颜色、粗细、对齐、行距、缩进、字距等）会随「套用到长图」一起套到对应的文字组件上。想把它画成符合当前风格的精美图片，就用你自己的「组件复刻」；或者在编辑器里选中那一块点「重新生成」。这是独立操作，跟套风格无关。\n\n' +
        '四、文稿生成长图\n' +
        '点「文稿生成长图」，粘贴文稿、选风格、可选上传配图。已配置文本模型时会按文稿语义自动编排成指标卡 / 图表 / 要点 / 段落；没配置时按规则识别。\n\n' +
        '五、配图怎么处理\n' +
        '配图默认「原图嵌入」完全保真；想让图表变成可编辑的，就选「识图重绘」，AI 读出的数字会先给你核对，确认后才生成图表。\n\n' +
        '生成后会在编辑器里打开，可直接改字换图，最后「一键长图」导出。';
      window.alert(msg);
    });
  }

  window.addEventListener('as:pane', function (e) {
    if (e.detail && e.detail.pane === 'style') {
      ensure();
      if (loaded) fitShots();
    }
  });

  var rzTimer = 0;
  window.addEventListener('resize', function () {
    if (!loaded || pane.hidden) return;
    clearTimeout(rzTimer);
    rzTimer = setTimeout(function () { fitShots(); }, 140);
  });

  if (!pane.hidden) ensure();

  window.StyleLib = {
    list: function () { return T.styles || []; },
    apply: apply,
    current: function () { return current; },
    refresh: function () { loaded = true; render(); }
  };
})();
