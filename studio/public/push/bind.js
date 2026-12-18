// 推产品 · 字段级 Wind 绑定面板
//
// 用法：选中组件 → 工具条「Wind」或右侧检查器「数据绑定」
// 流程：选字段 → 问 AI 查路径 → 测试抓取 → 保存固化 → 之后一键抓取，不再经过 AI
(function () {
  var API = '/api/push';
  var current = null;   // { bid, block, modal, host }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function E() { return window.PushEditor; }

  /* ---------------- 编辑器适配层 ----------------
     不传 host 时接推产品画布（window.PushEditor）。
     传 host 时同一套面板可挂到组件素材库等其它编辑器：
       host.editing()            是否处于可编辑状态（缺省 true）
       host.getBlock(bid)        按 id 取组件对象
       host.getBlockEl(bid)      取组件的 DOM 节点（用于枚举可编辑文本位）
       host.idOf(block)          组件在当前编辑器里的标识
       host.save()               保存当前内容（返回 Promise）
       host.refresh(block)       抓数后重绘画布/属性面板
       host.runBinds(ids)        批量抓数（返回 Promise<{changed,failed,results}>）
       host.toast(msg)           提示                                              */

  function hEditing(H) {
    if (H) return H.editing ? !!H.editing() : true;
    var ed = E();
    return !!(ed && ed.state && ed.state.editing);
  }

  function hBlock(H, bid) {
    if (H && H.getBlock) return H.getBlock(bid);
    var doc = E() && E().getDoc();
    if (!doc) return null;
    var hit = null;
    (doc.floors || []).forEach(function (f) {
      (f.blocks || []).forEach(function (b) { if (b && b.id === bid) hit = b; });
    });
    return hit;
  }

  function hBlockEl(H, bid) {
    if (H && H.getBlockEl) return H.getBlockEl(bid);
    var ed = E();
    return ed && ed.state && ed.state.page ? ed.state.page.querySelector('[data-block="' + bid + '"]') : null;
  }

  function hIdOf(H, block) {
    if (H && H.idOf) return H.idOf(block);
    return block && block.id;
  }

  function hSave(H) {
    if (H && H.save) return H.save();
    // 走推产品自己的多文档保存链路（带锁与增量），不再写旧的单文档接口
    if (window.PUSH && window.PUSH.saveNow) return window.PUSH.saveNow();
    return post('/data', { doc: E().getDoc() });
  }

  function hRefresh(H, block, j) {
    if (H && H.refresh) return H.refresh(block);
    var ed = E();
    if (!ed) return;
    if (j && j.doc) return;   // 已在 hRunBinds 里 setDoc + render
    if (ed.refreshBlock) ed.refreshBlock(block);
    if (ed.render) ed.render();
  }

  function hRunBinds(H, ids) {
    if (H && H.runBinds) return H.runBinds(ids);
    var auth = (window.PUSH && window.PUSH.auth) ? window.PUSH.auth() : {};
    // 先把当前画布存到服务端，服务端再基于最新内容跑绑定并回写，避免覆盖掉未保存改动
    var pre = (window.PUSH && window.PUSH.saveNow) ? window.PUSH.saveNow() : Promise.resolve(true);
    return Promise.resolve(pre).catch(function () { return false; }).then(function () {
      return post('/wind/binds', Object.assign({ blockIds: ids }, auth));
    }).then(function (j) {
      if (j.doc) {
        var ed = E();
        if (ed && ed.setDoc) ed.setDoc(j.doc);
        if (ed && ed.render) ed.render();
        if (window.PUSH && window.PUSH.syncRevision && j.revision) window.PUSH.syncRevision(j.revision, j.doc);
      }
      return j;
    });
  }

  function textConfig() {
    if (window.Api && typeof Api.getTextConfig === 'function') {
      try { return Api.getTextConfig() || {}; } catch (e) { return {}; }
    }
    return {};
  }

  function post(url, body) {
    return fetch(API + url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j || j.ok === false) {
          var err = new Error((j && j.error) || ('HTTP ' + r.status));
          if (j && j.code) err.code = j.code;
          if (j && j.action) err.action = j.action;
          throw err;
        }
        return j;
      });
    });
  }

  function get(url) {
    return fetch(API + url, { method: 'GET' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j || j.ok === false) {
          throw new Error((j && j.error) || ('HTTP ' + r.status));
        }
        return j;
      });
    });
  }

  function toast(msg, H) {
    if (H && H.toast) return H.toast(msg);
    var ed = E();
    if (ed && ed.toast) ed.toast(msg);
  }

  /* ---------------------- 枚举组件里所有可编辑文本位 ---------------------- */

  var CHART_TPLS = { 'chart-bar': 1, 'chart-line': 1, 'chart-donut': 1, 'chart-radar': 1 };
  var TABLE_TPLS = { 'chart-bar': 1, 'chart-line': 1, 'chart-donut': 1, 'chart-radar': 1, 'chart-studio': 1, 'ps-tb': 1 };
  var TABLE_KEY = '@rows';
  var SHAPE_LABEL = { bar: '柱状图', line: '折线图', donut: '环形图', radar: '雷达图', 'ps-tb': '表格', studio: '自定义图' };

  /* 取数配方：新建长图后一键套用，不用再问 AI */
  var TABLE_RECIPES = [
    {
      key: 'csi500-ind-w',
      name: '中证500 · 前十大行业占比',
      desc: '中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量和权重占比',
      plan: function (shape) {
        return {
          kind: 'table', source: 'wind',
          server: 'vserver_stock_research', tool: 'stock_screener',
          params: { question: '中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量和权重占比' },
          caliber: { mode: 'latest' }, table: { index: 0 },
          columns: { name: '行业|中信一级|名称', value: ['占比|权重|市值占比'] },
          transform: [
            { op: 'dropRows', col: 'name', match: '^(合计|总计|全部)$' },
            { op: 'sort', by: 'value', order: 'desc' },
            { op: 'limit', n: 10 },
            { op: 'round', col: 'value', to: 2 }
          ],
          apply: { shape: shape, unit: '%', seriesNames: ['权重占比'] }
        };
      }
    },
    {
      key: 'csi500-ind-mv',
      name: '中证500 · 前十大行业总市值',
      desc: '中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量和总市值',
      plan: function (shape) {
        return {
          kind: 'table', source: 'wind',
          server: 'vserver_stock_research', tool: 'stock_screener',
          params: { question: '中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量和总市值' },
          caliber: { mode: 'latest' }, table: { index: 0 },
          columns: { name: '行业|中信一级|名称', value: ['市值'] },
          transform: [
            { op: 'dropRows', col: 'name', match: '^(合计|总计|全部)$' },
            { op: 'sort', by: 'value', order: 'desc' },
            { op: 'limit', n: 10 },
            { op: 'round', col: 'value', to: 0 }
          ],
          apply: { shape: shape, unit: '亿', seriesNames: ['总市值'] }
        };
      }
    },
    {
      key: 'csi500-ind-n',
      name: '中证500 · 前十大行业成分股数',
      desc: '中证500成分股按中信一级行业分类，列出每个行业的名称和成分股数量',
      plan: function (shape) {
        return {
          kind: 'table', source: 'wind',
          server: 'vserver_stock_research', tool: 'stock_screener',
          params: { question: '中证500成分股按中信一级行业分类，列出每个行业的名称和成分股数量' },
          caliber: { mode: 'latest' }, table: { index: 0 },
          columns: { name: '行业|中信一级|名称', value: ['数量|成分股数'] },
          transform: [
            { op: 'dropRows', col: 'name', match: '^(合计|总计|全部)$' },
            { op: 'sort', by: 'value', order: 'desc' },
            { op: 'limit', n: 10 }
          ],
          apply: { shape: shape, unit: '只', seriesNames: ['成分股数量'] }
        };
      }
    }
  ];

  function seriesOf(c) {
    if (c && c.series && c.series.length) return c.series;
    var len = 1;
    (c && c.rows || []).forEach(function (r) {
      if (r && r.values && r.values.length > len) len = r.values.length;
    });
    var a = [];
    for (var i = 0; i < len; i++) a.push('系列' + (i + 1));
    return a;
  }

  function chartFields(block) {
    var out = [];
    if (!block || !CHART_TPLS[block.tpl]) return out;
    var c = block.content || {};
    var rows = (c.rows || []).filter(function (r) { return r && typeof r === 'object'; });
    if (block.tpl === 'chart-bar' || block.tpl === 'chart-line') {
      var series = seriesOf(c);
      rows.forEach(function (r, ri) {
        var vals = r.values || [];
        vals.forEach(function (v, si) {
          if (v === '' || v == null) return;
          out.push({
            path: 'rows.' + ri + '.values.' + si,
            value: String(v),
            label: (r.name || ('第' + (ri + 1) + '项')) + ' · ' + (series[si] || ('系列' + (si + 1))),
            chart: 1
          });
        });
      });
      return out;
    }
    rows.forEach(function (r, ri) {
      if (r.value === '' || r.value == null) return;
      var rowName = r.name || (block.tpl === 'chart-donut' ? ('分段' + (ri + 1)) : ('序列' + (ri + 1)));
      out.push({
        path: 'rows.' + ri + '.value',
        value: String(r.value),
        label: rowName + (block.tpl === 'chart-donut' ? ' · 数值' : ' · 各维度分值（/ 分隔）'),
        chart: 1
      });
    });
    return out;
  }

  function fieldsOf(blockEl, block, H) {
    var out = [];
    var seen = {};
    var nodes = blockEl ? blockEl.querySelectorAll('.ps-e[data-edit]') : [];
    Array.prototype.forEach.call(nodes, function (n) {
      var path = n.getAttribute('data-edit');
      if (!path) return;
      if (seen[path]) return;
      var val;
      if (n.hasAttribute('data-h2seg')) {
        var hw = n.closest('.ps-h2');
        val = String(hw ? hw.innerText : n.innerText || '');
      } else {
        val = String(n.innerText || '');
      }
      val = val.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      var label = '';
      var p = n.parentElement;
      if (p) {
        var whole = String(p.innerText || '').replace(/\s+/g, ' ').trim();
        label = whole.replace(val, '').replace(/^[\s:：·|\-—]+|[\s:：·|\-—]+$/g, '').slice(0, 24);
      }
      seen[path] = 1;
      out.push({ path: path, value: val, label: label || path });
    });
    chartFields(block).forEach(function (f) {
      if (seen[f.path]) return;
      seen[f.path] = 1;
      out.push(f);
    });
    /* 自由版式：文字在烘焙好的 html 里，没有 .ps-e[data-edit]，
       按 data-k 逐个列出来，否则面板只会显示「没有可编辑文本位」。 */
    freeHtmlFields(block).forEach(function (f) {
      if (seen[f.path]) return;
      seen[f.path] = 1;
      out.push(f);
    });
    /* 宿主扩展：没有渲染 DOM 的场景（如 PS 画布文字图层）由 host.fields 提供字段 */
    if (H && typeof H.fields === 'function') {
      try {
        (H.fields(block) || []).forEach(function (f) {
          if (!f || !f.path || seen[f.path]) return;
          seen[f.path] = 1;
          out.push(f);
        });
      } catch (e) { /* ignore host fields error */ }
    }
    return out;
  }

  /* 自由版式里的每一张数据图表。key 的优先级：
       data-k（模型写的语义名）→ data-chart-key（新版补的长期键）→ __chart<序号>（旧资料兜底）。
     最后一个会在第一次写回时补成 data-chart-key，之后路径就固定了。 */
  function freeHtmlChartList(block) {
    if (!block || block.tpl !== 'free-html') return [];
    var html = String((block.content || {}).html || '');
    if (!html) return [];
    var doc = null;
    try { doc = new DOMParser().parseFromString(html, 'text/html'); } catch (e) { return []; }
    if (!doc) return [];
    var out = [];
    var nodes = doc.querySelectorAll('[data-chart-type],[data-chart-series],[data-chart],[data-role="chart"]');
    Array.prototype.forEach.call(nodes, function (cn, index) {
      if (cn.parentElement && cn.parentElement.closest &&
        cn.parentElement.closest('[data-chart-type],[data-chart-series],[data-chart],[data-role="chart"]')) return;
      var key = String(cn.getAttribute('data-k') || cn.getAttribute('data-chart-key') || ('__chart' + index));
      var cats = jsonAttrOf(cn, 'data-chart-cats');
      if (!(cats instanceof Array)) cats = [];
      var ser = jsonAttrOf(cn, 'data-chart-series');
      if (!(ser instanceof Array) || !ser.length) {
        var one = jsonAttrOf(cn, 'data-chart');
        if (one && typeof one === 'object') {
          if (!ser && one.series instanceof Array) ser = one.series;
          if (!cats.length && one.categories instanceof Array) cats = one.categories;
        }
      }
      var declared = cn.hasAttribute('data-chart-type') || cn.hasAttribute('data-chart-series') || cn.hasAttribute('data-chart');
      var legacy = !(ser instanceof Array) || !ser.length;
      /* 老资料里只有 data-role="chart" 的手绘图：单格数值没有结构化数据可列，
         但整表是「第一次灌数」，可以按现有图形接管。用户不点它就不会动原图。 */
      if (legacy && !declared) {
        if (!cn.querySelector('svg, path, rect, polyline')) return;
      }
      if (!(ser instanceof Array)) ser = [];
      var title = String(cn.getAttribute('data-chart-title') || '').trim();
      if (!title) title = guessChartTitle(doc, cn);
      var declaredType = String(cn.getAttribute('data-chart-type') || (jsonAttrOf(cn, 'data-chart') || {}).chartType || '').toLowerCase();
      var t = declaredType || (legacy ? legacyChartShape(cn) : 'bar');
      var shape = /pie|doughnut|donut|ring|饼|环/.test(t) ? 'donut'
        : /line|area|折线|面积/.test(t) ? 'line'
        : /hbar|条形|横向/.test(t) ? 'bar' : 'bar';
      out.push({
        key: key,
        title: title || ('图表 ' + (out.length + 1)),
        chartType: t,
        shape: shape,
        legacy: legacy,
        categories: cats.map(function (v) { return String(v == null ? '' : v); }),
        series: ser,
        count: cats.length
      });
    });
    return out;
  }

  function legacyChartShape(node) {
    if (!node || !node.querySelector) return 'bar';
    if (node.querySelectorAll('path').length >= 2 && node.querySelectorAll('rect').length < 2) return 'donut';
    if (node.querySelectorAll('polyline').length >= 2) return 'line';
    return 'bar';
  }

  /* 老图没有 data-chart-title：往前找最近一个像标题 / 说明的版式文字，
     只用作面板里的可读名字，不会写回 HTML，也不影响绑定路径。 */
  function guessChartTitle(doc, cn) {
    if (!doc || !cn) return '';
    var label = '';
    var nodes = doc.querySelectorAll('[data-k]');
    for (var i = 0; i < nodes.length; i += 1) {
      var n = nodes[i];
      if (n === cn) break;
      if (cn.compareDocumentPosition(n) & 2) {
        var k = String(n.getAttribute('data-k') || '');
        if (!/title|caption|head|name|label/i.test(k)) continue;
        if (n.querySelector && n.querySelector('[data-k]')) continue;
        var t = String(n.textContent || '').replace(/\s+/g, ' ').trim();
        if (t && t.length <= 30) label = t;
      }
    }
    return label;
  }

  /* 从版式源码里读出可绑定的文字位：只取最内层、带 data-k 的真实文字节点。
     图表本体、引导线、数据标签不在这里列（它们的文字由图表数据决定）。 */
  function freeHtmlFields(block) {
    if (!block || block.tpl !== 'free-html') return [];
    var html = String((block.content || {}).html || '');
    if (!html) return [];
    var doc = null;
    try { doc = new DOMParser().parseFromString(html, 'text/html'); } catch (e) { return []; }
    if (!doc) return [];
    var out = [];
    var nodes = doc.querySelectorAll('[data-k]');
    Array.prototype.forEach.call(nodes, function (n) {
      var k = n.getAttribute('data-k');
      if (!k) return;
      if (n.hasAttribute('data-chart-type') || n.hasAttribute('data-fr-leaders')) return;
      if (n.hasAttribute('data-role') && /chart/i.test(String(n.getAttribute('data-role')))) return;
      if (n.hasAttribute('data-fr-label') || n.hasAttribute('data-fr-legend')) return;
      if (n.querySelector('[data-k]')) return;
      var t = String(n.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      if (!t) return;
      out.push({
        path: '@html:' + k,
        value: t,
        label: '版式文字 · ' + t.slice(0, 16),
        freehtml: 1
      });
    });
    /* 图表数值位：图表里的每个分类 × 系列都单独列出来。
       绑的是「原始数值」，不是图上的百分比——百分比是按数据算出来的，
       直接改字只会让文字和图对不上。写回走 @chart:<data-k>:<系列>:<分类>，
       由服务端改 data-chart-series，前端再把图表重画一遍。 */
    freeHtmlChartList(block).forEach(function (chart) {
      chart.series.forEach(function (s, si) {
        var vals = s && (s.values instanceof Array ? s.values : (s.data instanceof Array ? s.data : null));
        if (!vals) return;
        var sname = String((s && s.name) || ('系列' + (si + 1)));
        vals.forEach(function (v, ci) {
          if (v === '' || v == null) return;
          var cat = String(chart.categories[ci] == null ? '' : chart.categories[ci]);
          out.push({
            path: '@chart:' + chart.key + ':' + si + ':' + ci,
            value: String(v),
            label: chart.title + ' · ' + (cat || ('第' + (ci + 1) + '项')) +
              (chart.series.length > 1 ? ' · ' + sname : ''),
            chart: 1,
            chartKey: chart.key,
            freehtml: 1
          });
        });
      });
    });
    return out;
  }

  /* 图表属性里的 JSON（data-chart-series / data-chart-cats / data-chart） */
  function jsonAttrOf(node, name) {
    var raw = node && node.getAttribute ? node.getAttribute(name) : null;
    if (raw == null || raw === '') return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  /* 段内绑定：bind 的 key 用 @span:<路径>:<第几处>，和真实 content 路径分开 */
  function spanKey(span) {
    return '@span:' + String((span && span.path) || '') + ':' + ((span && span.nth) == null ? 0 : Number(span.nth) || 0);
  }

  function spanField(span) {
    var t = String((span && span.text) || '');
    return {
      path: spanKey(span),
      value: t,
      label: '段内 · 选中的「' + t + '」',
      span: {
        path: String((span && span.path) || ''),
        text: t,
        start: (span && span.start) == null ? 0 : Number(span.start),
        len: (span && span.len) == null ? t.length : Number(span.len),
        nth: (span && span.nth) == null ? 0 : Number(span.nth) || 0
      },
      spansel: 1
    };
  }

  function spanFields(block) {
    var bind = (block && block.bind) || {};
    var out = [];
    Object.keys(bind).forEach(function (k) {
      var s = bind[k];
      if (!s || typeof s !== 'object' || !s.span || !s.span.path) return;
      out.push({
        path: k,
        value: String(s.span.text || ''),
        label: '段内 · 选中的「' + String(s.span.text || '') + '」',
        span: s.span,
        spansel: 1
      });
    });
    return out;
  }

  function pathTagOf(f) {
    if (f.span) return f.span.path + ' · 第 ' + ((f.span.nth || 0) + 1) + ' 处';
    if (String(f.path).indexOf('@html:') === 0) return '版式图层 ' + String(f.path).slice(6);
    if (String(f.path).indexOf('@chart:') === 0) {
      var bits = String(f.path).slice(7).split(':');
      return '图表数据 · ' + (bits[0] || '');
    }
    if (String(f.path).indexOf('@rows:') === 0) return '整表取数 · ' + String(f.path).slice(6);
    return f.path;
  }

  function blockContext(blockEl, path, block) {
    var parts = [];
    if (blockEl) {
      var t = String(blockEl.innerText || '').replace(/\s+/g, ' ').trim();
      if (t) parts.push(t.slice(0, 900));
    } else if (block && block.content && block.content.text) {
      var bt = String(block.content.text).replace(/\s+/g, ' ').trim();
      if (bt) parts.push(bt.slice(0, 900));
    }
    if (block && CHART_TPLS[block.tpl]) {
      var c = block.content || {};
      var bits = [];
      if (c.title) bits.push('图表标题：' + c.title);
      if (c.unit) bits.push('单位：' + c.unit);
      if (c.series && c.series.length) bits.push('系列：' + c.series.join('、'));
      if (c.dims) bits.push('维度：' + c.dims);
      (c.rows || []).forEach(function (r) {
        if (!r) return;
        bits.push((r.name || '') + '：' + (r.values != null ? [].concat(r.values).join('、') : r.value));
      });
      parts.push('【图表数据位 ' + (path || '') + '】' + bits.join('；'));
    }
    if (block && block.tpl === 'free-html') {
      var fk = String(path || '');
      var ck = fk.indexOf('@rows:') === 0 ? fk.slice(6) : '';
      freeHtmlChartList(block).forEach(function (chart) {
        if (ck && chart.key !== ck) return;
        var bits = [];
        if (chart.title) bits.push('图表标题：' + chart.title);
        chart.categories.forEach(function (name, i) {
          var vals = chart.series.map(function (s) {
            var arr = s && (s.values || s.data) || [];
            return arr[i] == null ? '' : arr[i];
          });
          bits.push(name + '：' + vals.join('、'));
        });
        parts.push('【自由版式图表 ' + chart.key + '】' + bits.join('；'));
      });
    }
    return parts.join('\n').slice(0, 1600);
  }

  /* ---------------------- 绑定规格展示 ---------------------- */

  function specOf(block, path) {
    var bind = (block && block.bind) || {};
    var s = bind[path];
    if (!s) return null;
    if (typeof s === 'string') return { from: s };
    return s;
  }

  function specLine(spec) {
    if (!spec) return '';
    var steps = (spec.steps && spec.steps.length) ? spec.steps : null;
    var base;
    if (spec.fn) {
      var keys = Object.keys(spec.args || {});
      var brief = keys.length
        ? ' · ' + keys.slice(0, 3).map(function (k) { return k + '=' + String(spec.args[k]); }).join(' ')
        : '';
      base = 'ƒ ' + spec.fn + brief;
    } else if (steps && steps.length > 1) {
      var first = steps[0];
      var last = steps[steps.length - 1];
      var lastTag = String(last.kind || '') === 'calc' ? '计算' : ((last.server || '?') + '/' + (last.tool || '?'));
      base = steps.length + ' 步 · ' + (first.server || '?') + '/' + (first.tool || '?') + ' → ' + lastTag;
    } else if (steps) {
      base = (steps[0].server || '?') + ' / ' + (steps[0].tool || '?');
    } else if (!spec.tool) {
      base = '快照字段 ' + (spec.from || '');
    } else {
      base = (spec.server || '?') + ' / ' + spec.tool;
    }
    return spec.span ? ('段内 · ' + base) : base;
  }

  function isBoundSpec(spec) {
    return !!(spec && (spec.tool || spec.fn || (spec.steps && spec.steps.length) || String(spec.kind || '') === 'table'));
  }

  function tableKeyOf(chartKey) {
    return chartKey ? ('@rows:' + chartKey) : TABLE_KEY;
  }

  function tableEntriesOf(block) {
    if (!block) return [];
    if (block.tpl === 'free-html') {
      return freeHtmlChartList(block).map(function (chart) {
        return { key: tableKeyOf(chart.key), chart: chart };
      });
    }
    if (!TABLE_TPLS[block.tpl]) return [];
    return [{ key: TABLE_KEY, chart: null }];
  }

  function tableSpecOf(block, key) {
    if (!block) return null;
    if (block.tpl === 'free-html') {
      if (!key || String(key).indexOf('@rows:') !== 0) return null;
    } else if (!TABLE_TPLS[block.tpl]) return null;
    var s = specOf(block, key || TABLE_KEY);
    return isBoundSpec(s) ? s : null;
  }

  function tableRowCount(block, key, chart) {
    if (block && block.tpl === 'free-html') {
      if (chart) return (chart.categories || []).length;
      var hit = null;
      tableEntriesOf(block).some(function (e) {
        if (e.key === key) { hit = e.chart; return true; }
        return false;
      });
      return hit ? (hit.categories || []).length : 0;
    }
    var c = (block && block.content) || {};
    if (block && block.tpl === 'chart-studio') return (((c.spec || {}).rows) || []).length;
    return (c.rows || []).length;
  }

  function shapesFor(tpl, chart) {
    if (tpl === 'free-html') {
      if (chart && chart.legacy) return ['donut', 'bar', 'line'];
      return [chart && chart.shape ? chart.shape : 'bar'];
    }
    if (tpl === 'chart-studio') return ['studio'];
    if (tpl === 'ps-tb') return ['ps-tb'];
    if (tpl === 'chart-donut') return ['donut'];
    if (tpl === 'chart-radar') return ['radar'];
    if (tpl === 'chart-line') return ['line', 'bar'];
    if (tpl === 'chart-bar') return ['bar', 'line'];
    return ['bar'];
  }

  function pretty(obj) {
    try { return JSON.stringify(obj, null, 1); } catch (e) { return String(obj); }
  }

  /* ---------------------- 主面板 ---------------------- */

  function open(bid, H, span) {
    H = H || null;
    if (!bid) return;
    if (!hEditing(H)) { toast('先进入编辑状态再绑数据', H); return; }
    var block = hBlock(H, bid);
    if (!block) { toast('找不到这个组件', H); return; }
    close();
    var blockEl = hBlockEl(H, bid);

    var mask = el('div', 'psb-mask');
    var panel = el('div', 'psb-panel');

    var head = el('div', 'psb-head');
    head.appendChild(el('b', null, '数据绑定'));
    var comp = window.PushTpl && PushTpl.compMap ? PushTpl.compMap[block.tpl] : null;
    var subName = (comp && comp.name) || (window.PushTpl ? block.tpl : (block.name || block.title || '文字图层'));
    head.appendChild(el('span', 'psb-sub', subName || '文字图层'));
    var runAll = el('button', 'psb-mini', '抓取本组件全部绑定');
    runAll.type = 'button';
    head.appendChild(runAll);
    var x = el('button', 'psb-x', '×');
    x.type = 'button';
    x.title = '关闭';
    head.appendChild(x);
    panel.appendChild(head);

    var hint = el('div', 'psb-hint',
      '只替换数字/文字（含图表里的数值），不动字号、颜色、图例和组件结构。可以接 Wind 接口，也可以接本地函数（算日期这类）。保存后点「抓取」即可，不再经过 AI。');
    panel.appendChild(hint);

    var list = el('div', 'psb-list');
    panel.appendChild(list);

    var fields = fieldsOf(blockEl, block, H);
    var seenKey = {};
    fields.forEach(function (f) { seenKey[f.path] = 1; });
    spanFields(block).forEach(function (f) {
      if (seenKey[f.path]) return;
      seenKey[f.path] = 1;
      fields.push(f);
    });
    if (span && span.path) {
      var sf = spanField(span);
      var hitIdx = -1;
      fields.forEach(function (f, i) { if (f.path === sf.path) hitIdx = i; });
      if (hitIdx >= 0) fields[hitIdx] = sf;
      else { seenKey[sf.path] = 1; fields.unshift(sf); }
    }
    var tableEntries = tableEntriesOf(block);
    var boundCharts = {};
    var hasTable = false;
    tableEntries.forEach(function (entry) {
      if (tableSpecOf(block, entry.key)) {
        hasTable = true;
        if (entry.chart) boundCharts[entry.chart.key] = 1;
      }
    });
    if (block.tpl === 'free-html') {
      fields = fields.filter(function (f) {
        return !(f.chart && f.chartKey && boundCharts[f.chartKey]);
      });
    } else if (hasTable) {
      fields = fields.filter(function (f) { return !f.chart; });
    }

    tableEntries.forEach(function (entry) {
      list.appendChild(tableRow(block, blockEl, H, entry));
    });
    if (block.tpl === 'free-html' && !tableEntries.length) {
      list.appendChild(el('div', 'psb-hint',
        '这块版式里没有识别到可重绘的数据图表（只有图片 / 手绘图形）。文字仍可逐格绑定；图表需先在「图片复刻」里做成数据图表。'));
    }

    if (!fields.length && (TABLE_TPLS[block.tpl] || tableEntries.length)) {
      list.appendChild(el('div', 'psb-hint', hasTable
        ? '图表数值位已由「整表取数」接管，不必再逐格绑定。'
        : '上面是整表入口；这个组件其余文字位也可以逐格绑定。'));
    } else if (!fields.length && !tableEntries.length) {
      list.appendChild(el('div', 'psb-empty', '这个组件没有可编辑文本位。'));
    }

    var rowMap = {};
    fields.forEach(function (f) {
      var r = rowOf(block, blockEl, f, H);
      rowMap[f.path] = r;
      list.appendChild(r);
    });

    mask.appendChild(panel);
    document.body.appendChild(mask);
    panel.addEventListener('click', function (e) { e.stopPropagation(); });
    mask.addEventListener('click', close);
    x.addEventListener('click', close);

    document.addEventListener('keydown', onKey);

    current = { bid: bid, block: block, modal: mask, host: H, span: span || null };

    if (span && span.path) {
      var target = rowMap[spanKey(span)];
      if (target) {
        var openBtn0 = target.querySelector('.psb-row-acts .psb-btn');
        if (openBtn0) openBtn0.click();
        if (target.scrollIntoView) { try { target.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
      }
    }

    runAll.addEventListener('click', function () {
      var has = Object.keys(block.bind || {}).filter(function (k) {
        var s = (block.bind || {})[k];
        return isBoundSpec(s);
      });
      if (!has.length) { toast('这个组件还没有保存过绑定', H); return; }
      runAll.disabled = true;
      runAll.textContent = '抓取中…';
      hRunBinds(H, [hIdOf(H, block) || bid])
        .then(function (j) {
          hRefresh(H, block, j);
          toast('已更新 ' + (j.changed || 0) + ' 处' + (j.failed ? '，' + j.failed + ' 个失败' : ''), H);
          refreshRows();
        })
        .catch(function (e) { toast('抓取失败：' + (e.message || e), H); })
        .then(function () { runAll.disabled = false; runAll.textContent = '抓取本组件全部绑定'; });
    });
  }

  function onKey(e) {
    if (e.key === 'Escape') close();
  }

  function close() {
    if (current && current.modal && current.modal.parentNode) {
      current.modal.parentNode.removeChild(current.modal);
    }
    document.removeEventListener('keydown', onKey);
    current = null;
  }

  function refreshRows() {
    if (!current) return;
    var bid = current.bid;
    var H = current.host;
    var sp = current.span;
    close();
    open(bid, H, sp);
  }

  function rowOf(block, blockEl, f, H) {
    var spec = specOf(block, f.path);
    var row = el('div', 'psb-row' + (isBoundSpec(spec) ? ' is-bound' : ''));
    row.setAttribute('data-path', f.path);

    var main = el('div', 'psb-row-main');
    if (f.chart) main.appendChild(el('span', 'psb-badge is-chart', '图表数值'));
    if (f.spansel) main.appendChild(el('span', 'psb-badge is-snap', '段内文字'));
    main.appendChild(el('span', 'psb-row-label', f.label));
    main.appendChild(el('span', 'psb-row-val', f.value || '（空）'));
    main.appendChild(el('span', 'psb-row-path', pathTagOf(f)));
    row.appendChild(main);

    var acts = el('div', 'psb-row-acts');
    if (isBoundSpec(spec)) {
      var badge = el('span', 'psb-badge' + (spec.fn ? ' is-fn' : ''), specLine(spec) + (spec.at ? ' · ' + spec.at : ''));
      badge.title = pretty(spec);
      acts.appendChild(badge);
    } else if (spec && spec.from) {
      acts.appendChild(el('span', 'psb-badge is-snap', '快照 ' + spec.from));
    } else {
      acts.appendChild(el('span', 'psb-badge is-none', '未绑定'));
    }

    var bOpen = el('button', 'psb-btn', isBoundSpec(spec) ? '改路径' : '绑定');
    bOpen.type = 'button';
    acts.appendChild(bOpen);

    if (isBoundSpec(spec)) {
      var bRun = el('button', 'psb-btn is-primary', '抓取');
      bRun.type = 'button';
      acts.appendChild(bRun);
      bRun.addEventListener('click', function () {
        bRun.disabled = true;
        bRun.textContent = '抓取中…';
        hRunBinds(H, [hIdOf(H, block) || block.id])
          .then(function (j) {
            hRefresh(H, block, j);
            var ok = (j.okFields != null ? j.okFields : (j.results || []).filter(function (r) { return r.ok; }).length) || 0;
            toast(ok ? ('已更新：' + ok + ' 个字段') : '这组绑定没抓到值', H);
            setTimeout(refreshRows, 30);
          })
          .catch(function (e) { toast('抓取失败：' + (e.message || e), H); })
          .then(function () { bRun.disabled = false; bRun.textContent = '抓取'; });
      });

      var bUn = el('button', 'psb-btn is-ghost', '解绑');
      bUn.type = 'button';
      acts.appendChild(bUn);
      bUn.addEventListener('click', function () {
        if (!block.bind) block.bind = {};
        delete block.bind[f.path];
        if (!Object.keys(block.bind).length) delete block.bind;
        hSave(H).then(function () {
          hRefresh(H, block);
          setTimeout(refreshRows, 30);
          toast('已解绑 ' + (f.spansel ? ('段内「' + f.value + '」') : f.path), H);
        }).catch(function (e) { toast('保存失败：' + (e.message || e), H); });
      });
    }

    row.appendChild(acts);

    var detail = el('div', 'psb-detail');
    detail.hidden = true;
    row.appendChild(detail);

    bOpen.addEventListener('click', function () {
      detail.hidden = !detail.hidden;
      if (!detail.hidden && !detail.getAttribute('data-built')) buildDetail(detail, block, blockEl, f, H);
    });

    return row;
  }

  function buildDetail(detail, block, blockEl, f, H) {
    detail.setAttribute('data-built', '1');

    var cfg = textConfig();
    var aiOk = !!(cfg.baseUrl && cfg.apiKey && cfg.textModel);

    var tip = el('div', 'psb-tip');
    tip.appendChild(el('b', null, '这个字段是什么数据？'));
    tip.appendChild(el('span', null, aiOk
      ? '用一句话描述，AI 会给出 Wind 的函数路径并当场测一次。'
      : '还没接文本模型，可以手填路径直接测试。'));
    detail.appendChild(tip);

    var ta = el('textarea', 'psb-ta');
    ta.placeholder = f.span
      ? ('「' + f.value + '」这几个字是什么数？例如：中证500成分股总市值的中位数（亿元）')
      : '例如：中证500成分股总市值的中位数（亿元）';
    ta.value = '';
    ta.rows = 2;
    detail.appendChild(ta);

    var bar = el('div', 'psb-bar');
    var bFind = el('button', 'psb-btn is-primary', aiOk ? '问 AI 查路径' : '去接 AI');
    bFind.type = 'button';
    bar.appendChild(bFind);

    var bManual = el('button', 'psb-btn', '手填路径');
    bManual.type = 'button';
    bar.appendChild(bManual);

    var bFn = el('button', 'psb-btn', '本地函数');
    bFn.type = 'button';
    bar.appendChild(bFn);
    detail.appendChild(bar);

    /* 刷新口径：留空跟随全局设置，其余覆盖到本次绑定的 spec.caliber */
    var calState = { mode: '', anchor: '12-31', date: '' };
    var calBox = el('div', 'psb-caliber');
    calBox.appendChild(el('span', 'psb-cal-k', '刷新口径'));
    var calMode = document.createElement('select');
    [['', '跟随全局'], ['latest', '截至最新日期'], ['latestQuarter', '截至最新季度'], ['annual', '每年固定日'], ['fixed', '指定日期']]
      .forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; calMode.appendChild(op); });
    var calAnchor = document.createElement('select');
    [['12-31', '12-31 年末'], ['06-30', '06-30 中报'], ['09-30', '09-30 三季报']]
      .forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; calAnchor.appendChild(op); });
    var calDate = document.createElement('input');
    calDate.type = 'date';
    function syncCal() {
      calState.mode = calMode.value;
      calState.anchor = calAnchor.value;
      calState.date = calDate.value;
      calAnchor.hidden = calState.mode !== 'annual';
      calDate.hidden = calState.mode !== 'fixed';
    }
    var existCal = (specOf(block, f.path) || {}).caliber;
    if (existCal && existCal.mode) {
      calMode.value = existCal.mode;
      calAnchor.value = existCal.anchor || '12-31';
      calDate.value = existCal.date || '';
    }
    calMode.addEventListener('change', syncCal);
    calAnchor.addEventListener('change', syncCal);
    calDate.addEventListener('change', syncCal);
    calBox.appendChild(calMode);
    calBox.appendChild(calAnchor);
    calBox.appendChild(calDate);
    detail.appendChild(calBox);
    syncCal();

    function calGet() {
      if (!calState.mode) return null;
      return { mode: calState.mode, anchor: calState.anchor, date: calState.date };
    }
    calGet.set = function (c) {
      c = c || {};
      calMode.value = c.mode || '';
      calAnchor.value = c.anchor || '12-31';
      calDate.value = c.date || '';
      syncCal();
    };

    var status = el('div', 'psb-status');
    detail.appendChild(status);

    var cands = el('div', 'psb-cands');
    detail.appendChild(cands);

    var manualBox = el('div', 'psb-manual');
    manualBox.hidden = true;
    detail.appendChild(manualBox);

    var fnBox = el('div', 'psb-fn');
    fnBox.hidden = true;
    detail.appendChild(fnBox);

    bFind.addEventListener('click', function () {
      if (!aiOk) {
        if (window.AISettings && typeof AISettings.open === 'function') AISettings.open();
        else toast('请到设置里选一个「文本模型」', H);
        return;
      }
      var desc = String(ta.value || '').trim();
      if (!desc) { toast('先写一句这个数是什么', H); ta.focus(); return; }
      bFind.disabled = true;
      bFind.textContent = 'AI 检索中…';
      status.className = 'psb-status is-run';
      status.textContent = '正在检索 Wind 接口并校验路径…';
      cands.innerHTML = '';
      post('/wind/find', {
        desc: desc,
        current: f.value,
        pathLabel: f.label + '（' + pathTagOf(f) + '）',
        tpl: block.tpl,
        context: blockContext(blockEl, f.span ? f.span.path : f.path, block),
        baseUrl: cfg.baseUrl || '',
        apiKey: cfg.apiKey || '',
        model: cfg.textModel || ''
      }).then(function (j) {
        var list = j.candidates || [];
        if (!list.length) {
          status.className = 'psb-status is-err';
          status.textContent = 'AI 给的路径都不在白名单里，换个说法或手填。';
          if ((j.rejected || []).length) {
            status.textContent += ' 被拒：' + j.rejected.map(function (r) {
              return (r.server || '?') + '/' + (r.tool || '?');
            }).join('、');
          }
          return;
        }
        status.className = 'psb-status is-ok';
        status.textContent = 'AI 给了 ' + list.length + ' 个候选，先测试再保存。';
        list.forEach(function (c) { cands.appendChild(candOf(c, block, blockEl, f, detail, H, calGet, ta)); });
      }).catch(function (e) {
        status.className = 'psb-status is-err';
        status.textContent = 'AI 检索失败：' + (e.message || e);
      }).then(function () {
        bFind.disabled = false;
        bFind.textContent = '问 AI 查路径';
      });
    });

    bManual.addEventListener('click', function () {
      manualBox.hidden = !manualBox.hidden;
      if (!manualBox.hidden && !manualBox.getAttribute('data-built')) buildManual(manualBox, block, blockEl, f, detail, H, calGet);
    });

    bFn.addEventListener('click', function () {
      fnBox.hidden = !fnBox.hidden;
      if (!fnBox.hidden && !fnBox.getAttribute('data-built')) buildFn(fnBox, block, f, H);
    });
  }

  /* ---------------------- 候选卡 ---------------------- */

  function candOf(spec, block, blockEl, f, detail, H, calGet, ta) {
    var card = el('div', 'psb-cand');
    card.appendChild(el('div', 'psb-cand-path', specLine(spec) + (spec.fallback ? '（兜底路径）' : '')));
    var stepList = (spec.steps && spec.steps.length) ? spec.steps : null;
    if (stepList && stepList.length > 1) {
      var sBox = el('div', 'psb-steps');
      stepList.forEach(function (st, i) {
        var r = el('div', 'psb-step');
        r.appendChild(el('span', 'psb-step-k', '第 ' + (i + 1) + ' 步'));
        var body = el('div', 'psb-step-b');
        if (String(st.kind || '') === 'calc') {
          body.appendChild(el('div', 'psb-step-t', '计算步 · AI 写的代码'));
          body.appendChild(el('div', 'psb-step-code', String(st.code || '')));
          if (st.why) body.appendChild(el('div', 'psb-step-w', st.why));
          r.appendChild(body);
          sBox.appendChild(r);
          return;
        }
        body.appendChild(el('div', 'psb-step-t', (st.server || '?') + ' / ' + (st.tool || '?')));
        body.appendChild(el('div', 'psb-step-p', pretty(st.params)));
        if (st.pick) body.appendChild(el('div', 'psb-step-p', '取值：' + pretty(st.pick)));
        if (st.why) body.appendChild(el('div', 'psb-step-w', st.why));
        r.appendChild(body);
        sBox.appendChild(r);
      });
      card.appendChild(sBox);
    } else {
      var meta = el('div', 'psb-cand-meta');
      meta.appendChild(el('span', null, pretty(spec.params)));
      card.appendChild(meta);
      if (spec.pick) card.appendChild(el('div', 'psb-cand-pick', '取值：' + pretty(spec.pick)));
    }
    if (spec.reason) card.appendChild(el('div', 'psb-cand-reason', spec.reason));

    var acts = el('div', 'psb-cand-acts');
    var bProbe = el('button', 'psb-btn', '测试抓取');
    bProbe.type = 'button';
    acts.appendChild(bProbe);
    var bReview = el('button', 'psb-btn', 'AI 复核/改算法');
    bReview.type = 'button';
    bReview.disabled = true;
    acts.appendChild(bReview);
    var bSave = el('button', 'psb-btn is-primary', '保存为固定路径');
    bSave.type = 'button';
    bSave.disabled = true;
    acts.appendChild(bSave);
    card.appendChild(acts);

    var out = el('div', 'psb-cand-out');
    card.appendChild(out);

    var tuned = Object.assign({}, spec);
    var got = null;
    var ui = null;

    var SCALES = [
      { v: '', t: '不换算' },
      { v: '1e-4', t: '元 → 万元' },
      { v: '1e-8', t: '元 → 亿元' },
      { v: '1e4', t: '万元 → 元' },
      { v: '1e8', t: '亿元 → 元' },
      { v: 'custom', t: '自定义倍率' }
    ];
    var UNIT_OF = { '1e-4': '万元', '1e-8': '亿元' };
    var autoSuffix = '';

    function numText(n) {
      if (!isFinite(n)) return String(n);
      return String(Math.round(n * 1e6) / 1e6);
    }

    function scaleOf() {
      var s = tuned.scale;
      if (s == null || s === '' || !isFinite(Number(s))) return 1;
      return Number(s);
    }

    function preview() {
      if (!got) return '';
      var v = got.value;
      var txt;
      if (typeof v === 'number') {
        var n = v * scaleOf();
        if (tuned.fmt != null && tuned.fmt !== '' && isFinite(Number(tuned.fmt))) {
          txt = n.toFixed(Math.max(0, Math.min(6, Number(tuned.fmt))));
        } else if (tuned.round != null && tuned.round !== '' && isFinite(Number(tuned.round))) {
          var p = Math.pow(10, Number(tuned.round));
          txt = numText(Math.round(n * p) / p);
        } else txt = numText(n);
      } else txt = String(v == null ? '' : v);
      if (tuned.prefix) txt = tuned.prefix + txt;
      if (tuned.suffix) txt = txt + tuned.suffix;
      return txt;
    }

    function tableNode(t) {
      var tbl = el('div', 'psb-table');
      var hd = el('div', 'psb-tr is-hd');
      (t.columns || []).forEach(function (c) { hd.appendChild(el('span', null, String(c))); });
      tbl.appendChild(hd);
      (t.rows || []).forEach(function (r) {
        var tr = el('div', 'psb-tr');
        (r || []).forEach(function (c) { tr.appendChild(el('span', null, String(c == null ? '' : c))); });
        tbl.appendChild(tr);
      });
      return tbl;
    }

    function detailText(st) {
      var d = st && st.detail;
      if (!d) return '';
      var parts = [];
      if (d.scanned != null) parts.push('实际扫了 ' + d.scanned + ' 行');
      if (d.kind === 'countDistinct') {
        var k = d.distinctCount != null ? d.distinctCount : (d.distinct || []).length;
        parts.push('按「' + (st.col || '目标列') + '」去重 → ' + k + ' 个');
        if (d.distinct && d.distinct.length) parts.push('就是：' + d.distinct.join('、'));
      } else if (d.kind === 'count') {
        parts.push('计数 → ' + (st.value == null ? '（空）' : st.value));
      } else if (d.used != null) {
        parts.push('参与计算的数值 ' + d.used + ' 个 → ' + (st.value == null ? '（空）' : st.value));
      }
      return parts.join(' · ');
    }

    function truncHint(st) {
      var n = st && st.rowCount;
      if (!n || n % 100 !== 0) return '';
      return '注意：这次只拿到 ' + n + ' 行（接口单次最多返回 ' + n + ' 行）；如果实际总数更多，这个结果就只代表这 ' + n + ' 行。';
    }

    function stepCard(st, i, isLast) {
      var card2 = el('div', 'psb-step' + (st.cached ? ' is-cached' : '') + (isLast ? ' is-last' : ''));
      card2.appendChild(el('span', 'psb-step-k', '第 ' + (i + 1) + ' 步'));
      var body = el('div', 'psb-step-b');
      if (String(st.kind || '') === 'calc') {
        body.appendChild(el('div', 'psb-step-t', '计算步 · AI 写的代码' + (isLast ? ' · 出值' : '')));
        var vc = st.value == null || st.value === '' ? '（空）' : String(st.value);
        body.appendChild(el('div', 'psb-step-p', '算得：' + vc));
        body.appendChild(el('div', 'psb-step-code', String(st.code || '')));
        if (st.why) body.appendChild(el('div', 'psb-step-w', st.why));
        card2.appendChild(body);
        return card2;
      }
      body.appendChild(el('div', 'psb-step-t',
        (st.server || '?') + ' / ' + (st.tool || '?') + (isLast ? ' · 出值' : '') + (st.cached ? ' · 缓存' : '')));
      var vtxt = st.value == null || st.value === '' ? '（空）' : String(st.value);
      var colTxt = st.colHit === false ? ' · 列没命中(已回落)' : (st.col ? (' · 命中列 ' + st.col) : ' · 没命中列');
      body.appendChild(el('div', 'psb-step-p', '取到：' + vtxt + colTxt));
      var sub = [];
      if (st.rowCount) sub.push('行 ' + ((st.row || 0) + 1) + ' / 共 ' + st.rowCount + ' 行');
      if (st.pick && st.pick.col) sub.push('目标列 /' + st.pick.col + '/');
      if (st.pick && st.pick.row < 0) sub.push('取末行');
      if (st.reduce) sub.push('汇总 ' + st.reduce);
      if (sub.length) body.appendChild(el('div', 'psb-step-p', sub.join(' · ')));
      var dtxt = detailText(st);
      if (dtxt) body.appendChild(el('div', 'psb-step-p psb-step-d', dtxt));
      if (st.why) body.appendChild(el('div', 'psb-step-w', st.why));
      var th = truncHint(st);
      if (th) body.appendChild(el('div', 'psb-step-w', th));
      if (st.tables && st.tables.length) {
        var det = document.createElement('details');
        det.className = 'psb-det';
        if (isLast) det.open = true;
        det.appendChild(el('summary', 'psb-sum', '该步原始返回 ' + st.tables.length + ' 组（点开核对）'));
        st.tables.forEach(function (t, k) {
          if (st.tables.length > 1) det.appendChild(el('div', 'psb-det-k', '返回 ' + (k + 1)));
          det.appendChild(tableNode(t));
        });
        body.appendChild(det);
      }
      card2.appendChild(body);
      return card2;
    }

    function buildFmt() {
      var row = el('div', 'psb-fmt');

      var uw = el('label', 'psb-fi');
      uw.appendChild(el('span', null, '单位'));
      var sel = document.createElement('select');
      SCALES.forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o.v;
        opt.textContent = o.t;
        sel.appendChild(opt);
      });
      var cur = tuned.scale == null || tuned.scale === '' ? '' : String(tuned.scale);
      var known = SCALES.some(function (o) { return o.v === cur; });
      sel.value = known ? cur : 'custom';
      uw.appendChild(sel);

      var ci = document.createElement('input');
      ci.type = 'text';
      ci.placeholder = '倍率';
      ci.value = cur;
      ci.hidden = sel.value !== 'custom';
      uw.appendChild(ci);
      row.appendChild(uw);

      row.appendChild(labInput('小数位', tuned.fmt, function (v) {
        tuned.fmt = v === '' ? null : Number(v);
        render();
      }));

      var sfx = labInput('后缀', tuned.suffix, function (v) {
        tuned.suffix = v;
        autoSuffix = '';
        render();
      });
      row.appendChild(sfx);
      var sfxIn = sfx.querySelector('input');

      row.appendChild(labInput('前缀', tuned.prefix, function (v) {
        tuned.prefix = v;
        render();
      }));

      sel.addEventListener('change', function () {
        var v = sel.value;
        var prevAuto = autoSuffix;
        ci.hidden = v !== 'custom';
        if (v === 'custom') {
          autoSuffix = '';
          ci.value = '';
          tuned.scale = null;
          ci.focus();
        } else {
          ci.value = v;
          tuned.scale = v === '' ? null : Number(v);
          var unit = UNIT_OF[v];
          if (unit) {
            if (!tuned.suffix || tuned.suffix === prevAuto) {
              autoSuffix = unit;
              tuned.suffix = unit;
              sfxIn.value = unit;
            } else autoSuffix = '';
          } else if (prevAuto && tuned.suffix === prevAuto) {
            autoSuffix = '';
            tuned.suffix = '';
            sfxIn.value = '';
          } else autoSuffix = '';
        }
        render();
      });

      ci.addEventListener('input', function () {
        var cv = String(ci.value).trim();
        tuned.scale = cv === '' ? null : Number(cv);
        render();
      });

      return row;
    }

    function buildOut() {
      out.innerHTML = '';
      var u = {};
      ui = u;

      var l1 = el('div', 'psb-out-line');
      l1.appendChild(el('span', 'psb-out-k', '当前'));
      u.cur = el('span', 'psb-out-v', '（空）');
      l1.appendChild(u.cur);
      out.appendChild(l1);

      var l2 = el('div', 'psb-out-line');
      l2.appendChild(el('span', 'psb-out-k', 'Wind'));
      u.wind = el('span', 'psb-out-v is-strong', '');
      l2.appendChild(u.wind);
      out.appendChild(l2);

      u.raw = el('div', 'psb-out-col');
      u.raw.hidden = true;
      out.appendChild(u.raw);

      u.meta = el('div', 'psb-out-col', '');
      out.appendChild(u.meta);

      var l3 = el('div', 'psb-caliber');
      l3.appendChild(el('span', 'psb-cal-k', '参考值'));
      var inpExp = document.createElement('input');
      inpExp.type = 'text';
      inpExp.placeholder = '你在 Wind 上看到的数';
      inpExp.title = '填你在 Wind 客户端里看到的正确数字，AI 会据此反推口径与路径并校验';
      inpExp.value = tuned.expect != null ? String(tuned.expect) : '';
      inpExp.addEventListener('input', function () {
        var ev = String(inpExp.value || '').trim();
        tuned.expect = ev === '' ? null : ev;
      });
      l3.appendChild(inpExp);
      var inpExpDate = document.createElement('input');
      inpExpDate.type = 'date';
      inpExpDate.title = '这个参考值是哪天的 / 哪个报告期的，AI 会按这个日期反推口径并实跑校验';
      inpExpDate.value = tuned.expectDate || '';
      inpExpDate.addEventListener('change', function () {
        var dv = String(inpExpDate.value || '').trim();
        tuned.expectDate = dv === '' ? null : dv;
      });
      l3.appendChild(inpExpDate);
      var bCal = el('button', 'psb-btn', '按参考值校准');
      bCal.type = 'button';
      bCal.disabled = !(got && got.ok);
      bCal.addEventListener('click', function () { doReviewCal(); });
      l3.appendChild(bCal);
      out.appendChild(l3);
      u.exp = inpExp;
      u.expDate = inpExpDate;
      u.bCal = bCal;

      u.rev = el('div', 'psb-out-col');
      u.rev.hidden = true;
      out.appendChild(u.rev);

      u.cal = el('div', 'psb-out-col', '');
      u.cal.hidden = true;
      out.appendChild(u.cal);

      var list = (got && got.steps && got.steps.length) ? got.steps : [];
      if (list.length) {
        out.appendChild(el('div', 'psb-out-col', '取数过程（每一步取到什么都在这里）：'));
        var box2 = el('div', 'psb-steps');
        list.forEach(function (st, i) { box2.appendChild(stepCard(st, i, i === list.length - 1)); });
        out.appendChild(box2);
      }

      out.appendChild(buildFmt());
    }

    function render() {
      if (!ui || !got) return;
      ui.cur.textContent = f.value || '（空）';
      ui.wind.textContent = preview() || '（没取到值）';

      var sc = scaleOf();
      if (sc !== 1 && typeof got.value === 'number') {
        ui.raw.hidden = false;
        ui.raw.textContent = '原始值 ' + numText(got.value) + ' × ' + sc + (tuned.suffix ? ' → ' + preview() : '');
      } else ui.raw.hidden = true;

      ui.meta.textContent = got.kind === 'calc'
        ? '计算步：对上一步 ' + (got.rowCount || 0) + ' 行数据做运算'
        : ('命中列：' + (got.col || '—') + ' · 行 ' + ((got.row || 0) + 1) + ' / 共 ' + (got.rowCount || 0) + ' 行'
          + (got.reduce ? (' · 汇总 ' + got.reduce) : '')
          + (got.detail && got.detail.kind === 'countDistinct'
            ? (' · 去重后 ' + (got.detail.distinctCount != null ? got.detail.distinctCount : (got.detail.distinct || []).length) + ' 个')
            : ''));
      if (got.caliber && got.caliber.label) {
        ui.cal.hidden = false;
        ui.cal.textContent = '本次口径：' + got.caliber.label;
      } else ui.cal.hidden = true;
    }

    function paint() {
      if (!got) return;
      if (!ui) buildOut();
      render();
    }

    function reviewNote(j) {
      if (!ui || !ui.rev) return;
      if (j && j._err) {
        ui.rev.hidden = false;
        ui.rev.className = 'psb-out-col is-err';
        ui.rev.textContent = 'AI 复核失败：' + j._err;
        return;
      }
      var parts = [];
      if (j && j.verify) {
        var v = j.verify;
        var expDisp = (tuned.expect != null && String(tuned.expect).trim() !== '')
          ? String(tuned.expect) : (v.expect != null ? numText(v.expect) : '—');
        var dDisp = v.expectDate || tuned.expectDate || '';
        var vl = '参考值校验：参考值 ' + expDisp
          + (dDisp ? '@' + dDisp : '')
          + '（≈' + (v.expect != null ? numText(v.expect) : '—') + '）'
          + ' → 本路径算出 ' + (v.shown != null ? numText(v.shown) : '（没取到数）');
        if (v.diffPct != null && !v.matched) vl += '（偏差 ' + v.diffPct.toFixed(1) + '%）';
        vl += v.matched ? '  ✓ 对上' : '  ✗ 没对上';
        if (v.matched && v.unitScale != null) vl += '，已自动换单位 ×' + v.unitScale;
        parts.push(vl);
      }
      if (j && j.verify && !j.verify.matched && j.attempts && j.attempts.length) {
        var al = j.attempts.map(function (a) {
          return '  第' + a.round + '轮：' + (a.shown != null ? numText(a.shown) : '（没取到数）')
            + (a.changed ? '（改 ' + a.changed + '）' : '')
            + (a.why ? ' — ' + a.why : '');
        });
        parts.push('AI 试过的路径：\n' + al.join('\n'));
      }
      if (j && j.answer) parts.push('AI 结论：' + j.answer);
      if (j && j.why) parts.push('依据：' + j.why);
      if (j && j.pick) parts.push('取值规则：' + JSON.stringify(j.pick));
      if (j && j.code) parts.push('计算代码：' + j.code);
      if (j && j.changedSteps && j.steps && j.steps.length) {
        var lines = j.steps.map(function (s, i) {
          if (String(s.kind || '') === 'calc') return '  ' + (i + 1) + '. 计算：' + String(s.code || '');
          return '  ' + (i + 1) + '. ' + s.server + ' / ' + s.tool + '  ' + JSON.stringify(s.params || {});
        });
        parts.push('AI 换的新路径：\n' + lines.join('\n'));
      }
      if (!parts.length) { ui.rev.hidden = true; return; }
      ui.rev.hidden = false;
      ui.rev.className = 'psb-out-col is-rev';
      ui.rev.textContent = parts.join('\n');
    }

    function applyReview(j, unitScale) {
      if (j.steps && j.changedSteps && j.steps.length) {
        tuned.steps = j.steps;
        var s0 = j.steps[0] || {};
        if (s0.server || s0.tool) {
          tuned.server = s0.server;
          tuned.tool = s0.tool;
          tuned.params = s0.params || {};
          tuned.pick = s0.pick || { row: 0, num: true };
        } else {
          delete tuned.server;
          delete tuned.tool;
          delete tuned.params;
          delete tuned.pick;
        }
      }
      if (j.pick && j.changedPick) {
        if (tuned.steps && tuned.steps.length) tuned.steps[tuned.steps.length - 1].pick = j.pick;
        tuned.pick = j.pick;
      }
      if (j.code && j.changedCode) {
        if (!tuned.steps || !tuned.steps.length) {
          tuned.steps = [{
            server: tuned.server, tool: tuned.tool, params: tuned.params || {},
            pick: tuned.pick || { row: 0, num: true }, why: ''
          }];
        }
        var lastStep = tuned.steps[tuned.steps.length - 1];
        if (String(lastStep.kind || '') === 'calc') lastStep.code = j.code;
        else tuned.steps.push({ kind: 'calc', code: j.code, from: null, why: j.why || '' });
      }
      if (unitScale != null) tuned.scale = unitScale;
      if (j.after) {
        got = j.after;
        if (j.changedPick || j.changedCode || j.changedSteps || unitScale != null) { ui = null; out.innerHTML = ''; paint(); }
        else render();
        bSave.disabled = !got.ok;
      }
      reviewNote(j);
    }

    var reviewing = false;
    function doReview(auto) {
      if (reviewing || !got) return;
      reviewing = true;
      bReview.disabled = true;
      bReview.textContent = 'AI 复核中…';
      var body = {
        spec: Object.assign({}, tuned, { expect: undefined, expectDate: undefined }),
        question: String(ta.value || '').trim(),
        pathLabel: f.label + '（' + pathTagOf(f) + '）',
        baseUrl: cfg.baseUrl || '',
        apiKey: cfg.apiKey || '',
        model: cfg.textModel || ''
      };
      if (calGet) { var cl = calGet(); if (cl) body.spec.caliber = cl; }
      post('/wind/review', body)
        .then(function (j) {
          applyReview(j, null);
          if ((j.changedPick || j.changedCode || j.changedSteps) && auto) {
            toast('AI 复核后已改成：' + (got.text || got.value || '（空）'), H);
          }
        })
        .catch(function (e) { reviewNote({ _err: String(e.message || e) }); })
        .then(function () {
          reviewing = false;
          bReview.disabled = false;
          bReview.textContent = 'AI 复核/改算法';
        });
    }

    var reviewingCal = false;
    function doReviewCal() {
      if (reviewingCal || !got) return;
      var exp = (ui && ui.exp) ? String(ui.exp.value || '').trim() : (tuned.expect != null ? String(tuned.expect) : '');
      if (!exp) { toast('先在「参考值」里填你在 Wind 上看到的数', H); return; }
      var expDate = (ui && ui.expDate) ? String(ui.expDate.value || '').trim() : String(tuned.expectDate || '');
      tuned.expect = exp;
      tuned.expectDate = expDate || null;
      reviewingCal = true;
      if (ui && ui.bCal) { ui.bCal.disabled = true; ui.bCal.textContent = '校验中…'; }
      var body = {
        spec: Object.assign({}, tuned, { expect: undefined, expectDate: undefined }),
        expect: exp,
        expectDate: expDate || '',
        question: String(ta.value || '').trim(),
        pathLabel: f.label + '（' + pathTagOf(f) + '）',
        baseUrl: cfg.baseUrl || '',
        apiKey: cfg.apiKey || '',
        model: cfg.textModel || ''
      };
      if (calGet) { var cl = calGet(); if (cl) body.spec.caliber = cl; }
      post('/wind/review', body)
        .then(function (j) {
          var us = (j.verify && j.verify.matched && j.verify.unitScale != null) ? j.verify.unitScale : null;
          applyReview(j, us);
          if (j.verify) {
            if (j.verify.matched) {
              if (j.verify.expectDate && calGet && typeof calGet.set === 'function') {
                calGet.set({ mode: 'fixed', date: j.verify.expectDate });
              }
              toast('已对上参考值：' + (j.verify.shown != null ? numText(j.verify.shown) : ''), H);
            } else toast('还没对上参考值，看下面的逐轮尝试', H);
          }
        })
        .catch(function (e) { reviewNote({ _err: String(e.message || e) }); })
        .then(function () {
          reviewingCal = false;
          if (ui && ui.bCal) { ui.bCal.disabled = !(got && got.ok); ui.bCal.textContent = '按参考值校准'; }
        });
    }

    bReview.addEventListener('click', function () { doReview(false); });

    bProbe.addEventListener('click', function () {
      bProbe.disabled = true;
      bProbe.textContent = '测试中…';
      out.innerHTML = '';
      ui = null;
      var body = { spec: Object.assign({}, tuned) };
      if (calGet) { var cl = calGet(); if (cl) body.spec.caliber = cl; }
      post('/wind/probe', body)
        .then(function (j) {
          got = j;
          if (!j.ok) {
            out.appendChild(el('div', 'psb-out-err', '没取到值，检查 windcode / 列关键字'));
            if (j.error) out.appendChild(el('div', 'psb-out-hint', j.error));
            return;
          }
          bSave.disabled = false;
          bReview.disabled = false;
          paint();
          var q = String(ta.value || '');
          var lastIsCalc = !!(j.steps && j.steps.length && String(j.steps[j.steps.length - 1].kind || '') === 'calc');
          var wantNumber = /多少|几[个家只支条]|数量|个数|总数|覆盖|合计|总和|一共|共有|总共/.test(q);
          var needReview = !lastIsCalc && ((j.colHit === false) || (wantNumber && !j.reduce && (j.rowCount || 0) > 1));
          if (needReview) {
            if (ui && ui.rev) {
              ui.rev.hidden = false;
              ui.rev.className = 'psb-out-col is-warn';
              ui.rev.textContent = j.colHit === false
                ? '取值列没命中，已回落到别的列，结果很可能不是你要的。正在让 AI 看真实返回表修正…'
                : '你要的是一个数字，但当前只从表里取了一格。正在让 AI 看真实返回表做汇总…';
            }
            doReview(true);
          }
        })
        .catch(function (e) {
          out.appendChild(el('div', 'psb-out-err', '测试失败：' + (e.message || e)));
          if (e.action) out.appendChild(el('div', 'psb-out-hint', 'Wind 建议：' + e.action));
        })
        .then(function () {
          bProbe.disabled = false;
          bProbe.textContent = '重新测试';
        });
    });

    bSave.addEventListener('click', function () {
      if (!got || !got.ok) return;
      if (!block.bind) block.bind = {};
      var spec2 = {
        server: tuned.server,
        tool: tuned.tool,
        params: tuned.params,
        pick: tuned.pick || { row: 0, num: true },
        fmt: tuned.fmt == null ? null : Number(tuned.fmt),
        round: tuned.round == null ? null : Number(tuned.round),
        scale: tuned.scale == null ? null : Number(tuned.scale),
        prefix: tuned.prefix || '',
        suffix: tuned.suffix || '',
        at: new Date().toISOString().slice(0, 10),
        source: 'wind'
      };
      if (tuned.steps && tuned.steps.length) spec2.steps = tuned.steps;
      var cl = calGet ? calGet() : null;
      if (cl) spec2.caliber = cl;
      if (tuned.expect != null && String(tuned.expect).trim() !== '') spec2.expect = String(tuned.expect).trim();
      if (tuned.expectDate) spec2.expectDate = String(tuned.expectDate);
      if (f.span) {
        spec2.span = { path: f.span.path, text: f.span.text, start: f.span.start, len: f.span.len, nth: f.span.nth };
      }
      block.bind[f.path] = spec2;
      bSave.disabled = true;
      hSave(H)
        .then(function () { return hRunBinds(H, [hIdOf(H, block) || block.id]); })
        .then(function (j) {
          hRefresh(H, block, j);
          toast('已固化：' + specLine(spec2) + '，以后点「抓取」即可', H);
          setTimeout(refreshRows, 30);
        })
        .catch(function (e) { bSave.disabled = false; toast('保存失败：' + (e.message || e), H); });
    });

    return card;
  }

  function labInput(label, val, onChange) {
    var w = el('label', 'psb-fi');
    w.appendChild(el('span', null, label));
    var i = document.createElement('input');
    i.type = 'text';
    i.value = val == null ? '' : String(val);
    i.addEventListener('input', function () { onChange(String(i.value).trim()); });
    w.appendChild(i);
    return w;
  }

  /* ---------------------- 手填路径 ---------------------- */

  function buildManual(box, block, blockEl, f, detail, H, calGet) {
    box.setAttribute('data-built', '1');
    box.appendChild(el('div', 'psb-tip', '知道路径就直连。params 必须是合法 JSON。'));

    var row = el('div', 'psb-manual-row');
    // server_type 留空即可：后端会按 tool_name 去实时工具目录里自动认
    var sv = document.createElement('input');
    sv.type = 'text';
    sv.placeholder = 'server_type（可留空，自动识别）';
    row.appendChild(sv);

    var ti = document.createElement('input');
    ti.type = 'text';
    ti.placeholder = 'tool_name，例如 get_index_price_indicators';
    row.appendChild(ti);
    box.appendChild(row);

    var pj = document.createElement('textarea');
    pj.rows = 3;
    pj.placeholder = '{"question":"中证500指数2025年归母净利润"}';
    box.appendChild(pj);

    var pk = document.createElement('input');
    pk.type = 'text';
    pk.placeholder = 'pick，可留空：{"col":"净利润","row":0,"num":true}';
    box.appendChild(pk);

    var bar = el('div', 'psb-bar');
    var go = el('button', 'psb-btn is-primary', '测试并保存');
    go.type = 'button';
    bar.appendChild(go);
    box.appendChild(bar);

    var out = el('div', 'psb-cand-out');
    box.appendChild(out);

    go.addEventListener('click', function () {
      var spec;
      try {
        spec = {
          server: sv.value,
          tool: String(ti.value || '').trim(),
          params: pj.value.trim() ? JSON.parse(pj.value) : {},
          pick: pk.value.trim() ? JSON.parse(pk.value) : { row: 0, num: true }
        };
      } catch (e) { toast('JSON 写错了：' + e.message, H); return; }
      if (!spec.tool) { toast('填一下 tool_name', H); return; }
      if (calGet) { var cl0 = calGet(); if (cl0) spec.caliber = cl0; }
      out.innerHTML = '<div class="psb-out-line"><span class="psb-out-k">测试中…</span></div>';
      post('/wind/probe', { spec: spec })
        .then(function (j) {
          out.innerHTML = '';
          if (!j.ok) { out.appendChild(el('div', 'psb-out-err', '没取到值')); return; }
          var line = el('div', 'psb-out-line');
          line.appendChild(el('span', 'psb-out-k', 'Wind'));
          line.appendChild(el('span', 'psb-out-v is-strong', j.text));
          out.appendChild(line);
          if (!block.bind) block.bind = {};
          spec.at = new Date().toISOString().slice(0, 10);
          spec.source = 'wind';
          if (f.span) spec.span = { path: f.span.path, text: f.span.text, start: f.span.start, len: f.span.len, nth: f.span.nth };
          block.bind[f.path] = spec;
          return hSave(H)
            .then(function () { return hRunBinds(H, [hIdOf(H, block) || block.id]); })
            .then(function (jr) {
              hRefresh(H, block, jr);
              toast('已保存并写入：' + j.text, H);
              setTimeout(refreshRows, 30);
            });
        })
        .catch(function (e) { out.innerHTML = ''; out.appendChild(el('div', 'psb-out-err', '失败：' + (e.message || e))); });
    });
  }

  /* ---------------------- 本地函数 ---------------------- */

  function buildFn(box, block, f, H) {
    box.setAttribute('data-built', '1');
    box.appendChild(el('div', 'psb-tip', '本地函数按当天重算，不查行情、不经过 AI。适合「数据截至最新报告期」这类日期。'));

    var state = { fn: '', args: {}, prefix: '', suffix: '' };
    var byName = {};

    var sv = document.createElement('select');
    sv.className = 'psb-fn-sel';
    box.appendChild(sv);

    var desc = el('div', 'psb-fn-desc', '');
    box.appendChild(desc);

    var form = el('div', 'psb-fn-form');
    box.appendChild(form);

    var fmtRow = el('div', 'psb-fn-fmt');

    var preW = el('label', 'psb-fi');
    preW.appendChild(el('span', null, '前缀'));
    var preIn = document.createElement('input');
    preIn.type = 'text';
    preIn.placeholder = '例如：数据截至';
    preW.appendChild(preIn);
    fmtRow.appendChild(preW);

    var sufW = el('label', 'psb-fi');
    sufW.appendChild(el('span', null, '后缀'));
    var sufIn = document.createElement('input');
    sufIn.type = 'text';
    sufIn.placeholder = '例如：…（可留空）';
    sufW.appendChild(sufIn);
    fmtRow.appendChild(sufW);
    box.appendChild(fmtRow);

    preIn.addEventListener('input', function () { state.prefix = String(preIn.value); });
    sufIn.addEventListener('input', function () { state.suffix = String(sufIn.value); });

    var bar = el('div', 'psb-bar');
    var bTry = el('button', 'psb-btn', '立即试算');
    bTry.type = 'button';
    bar.appendChild(bTry);
    var bSaveFn = el('button', 'psb-btn is-primary', '保存并写入');
    bSaveFn.type = 'button';
    bar.appendChild(bSaveFn);
    box.appendChild(bar);

    var out = el('div', 'psb-cand-out');
    box.appendChild(out);

    function msg(cls, text) {
      out.innerHTML = '';
      out.appendChild(el('div', cls, text));
    }

    function showDesc() {
      var d = byName[state.fn];
      desc.textContent = d ? (d.desc || '') : '';
    }

    function renderForm() {
      form.innerHTML = '';
      var d = byName[state.fn];
      if (!d) { form.appendChild(el('div', 'psb-fn-empty', '先选一个函数')); return; }
      var old = specOf(block, f.path) || {};
      var carry = (old.fn === state.fn && old.args) ? old.args : {};
      state.args = {};
      var params = d.params || [];
      if (!params.length) {
        form.appendChild(el('div', 'psb-fn-empty', '这个函数没有参数'));
        return;
      }
      params.forEach(function (p) {
        var val = carry[p.key] !== undefined ? carry[p.key] : p.default;
        var w = el('label', 'psb-fi');
        w.appendChild(el('span', null, p.label || p.key));
        var ctl;
        if (p.type === 'enum') {
          ctl = document.createElement('select');
          (p.options || []).forEach(function (o) {
            var op = document.createElement('option');
            op.value = o.v;
            op.textContent = o.t;
            ctl.appendChild(op);
          });
          ctl.value = val;
          ctl.addEventListener('change', function () { state.args[p.key] = ctl.value; });
        } else if (p.type === 'int') {
          ctl = document.createElement('input');
          ctl.type = 'number';
          if (p.min != null) ctl.min = p.min;
          if (p.max != null) ctl.max = p.max;
          ctl.value = val;
          ctl.addEventListener('input', function () {
            var n = Number(ctl.value);
            state.args[p.key] = isFinite(n) ? n : p.default;
          });
        } else {
          ctl = document.createElement('input');
          ctl.type = 'text';
          ctl.value = val == null ? '' : val;
          ctl.addEventListener('input', function () { state.args[p.key] = ctl.value; });
        }
        state.args[p.key] = val;
        w.appendChild(ctl);
        form.appendChild(w);
      });
    }

    get('/fn/list').then(function (j) {
      var list = j.list || [];
      if (!list.length) { msg('psb-out-err', '服务端没有可用函数'); return; }
      sv.innerHTML = '';
      list.forEach(function (d) {
        byName[d.fn] = d;
        var op = document.createElement('option');
        op.value = d.fn;
        op.textContent = d.label + (d.sample ? '（' + d.sample + '）' : '');
        sv.appendChild(op);
      });
      var old = specOf(block, f.path) || {};
      var want = (old.fn && byName[old.fn]) ? old.fn : list[0].fn;
      sv.value = want;
      state.fn = want;
      if (old.fn === want) {
        state.prefix = old.prefix || '';
        state.suffix = old.suffix || '';
        preIn.value = state.prefix;
        sufIn.value = state.suffix;
      }
      showDesc();
      renderForm();
    }).catch(function (e) {
      msg('psb-out-err', '函数列表加载失败：' + (e.message || e));
    });

    sv.addEventListener('change', function () {
      state.fn = sv.value;
      showDesc();
      renderForm();
    });

    bTry.addEventListener('click', function () {
      if (!state.fn) { toast('先选一个函数', H); return; }
      bTry.disabled = true;
      bTry.textContent = '试算中…';
      msg('psb-out-line', '正在按当前参数试算…');
      post('/fn/probe', { fn: state.fn, args: state.args, prefix: state.prefix, suffix: state.suffix })
        .then(function (j) {
          out.innerHTML = '';
          var l1 = el('div', 'psb-out-line');
          l1.appendChild(el('span', 'psb-out-k', '结果'));
          l1.appendChild(el('span', 'psb-out-v is-strong', j.text));
          out.appendChild(l1);
          var l2 = el('div', 'psb-out-line');
          l2.appendChild(el('span', 'psb-out-k', '原始值'));
          l2.appendChild(el('span', 'psb-out-v', j.raw));
          out.appendChild(l2);
        })
        .catch(function (e) { msg('psb-out-err', '试算失败：' + (e.message || e)); })
        .then(function () { bTry.disabled = false; bTry.textContent = '立即试算'; });
    });

    bSaveFn.addEventListener('click', function () {
      if (!state.fn) { toast('先选一个函数', H); return; }
      bSaveFn.disabled = true;
      bSaveFn.textContent = '保存中…';
      var spec = {
        kind: 'fn',
        fn: state.fn,
        args: state.args,
        prefix: state.prefix,
        suffix: state.suffix,
        at: new Date().toISOString().slice(0, 10),
        source: 'fn'
      };
      if (f.span) spec.span = { path: f.span.path, text: f.span.text, start: f.span.start, len: f.span.len, nth: f.span.nth };
      if (!block.bind) block.bind = {};
      block.bind[f.path] = spec;
      hSave(H)
        .then(function () { return hRunBinds(H, [hIdOf(H, block) || block.id]); })
        .then(function (jr) {
          hRefresh(H, block, jr);
          toast('已保存并写入', H);
          setTimeout(refreshRows, 30);
        })
        .catch(function (e) { toast('保存失败：' + (e.message || e), H); })
        .then(function () { bSaveFn.disabled = false; bSaveFn.textContent = '保存并写入'; });
    });
  }

  /* ---------------------- 整表取数（一次抓整张表） ---------------------- */

  function rowsSampleOf(block, chart) {
    var c = block.content || {};
    var rows = [];
    if (block.tpl === 'free-html' && chart) {
      chart.categories.slice(0, 5).forEach(function (name, i) {
        var vals = chart.series.map(function (s) {
          var arr = s && (s.values || s.data) || [];
          return arr[i] == null ? '' : arr[i];
        });
        rows.push(name + ' | ' + vals.join(' | '));
      });
      return rows.join('\n');
    }
    if (block.tpl === 'chart-studio') {
      var sp = c.spec || {};
      (sp.rows || []).slice(0, 5).forEach(function (r) { rows.push([].concat(r).join(' | ')); });
      return rows.join('\n');
    }
    (c.rows || []).slice(0, 5).forEach(function (r) {
      if (!r) return;
      rows.push(String(r.name || '') + ' | ' + (r.values != null ? [].concat(r.values).join(' | ') : r.value));
    });
    return rows.join('\n');
  }

  function tableRow(block, blockEl, H, entry) {
    var ent = entry || { key: TABLE_KEY, chart: null };
    var key = ent.key;
    var chart = ent.chart;
    var spec = tableSpecOf(block, key);
    var row = el('div', 'psb-row' + (spec ? ' is-bound' : ''));
    row.setAttribute('data-path', key);

    var main = el('div', 'psb-row-main');
    main.appendChild(el('span', 'psb-badge is-chart', '整表取数'));
    main.appendChild(el('span', 'psb-row-label', chart
      ? ('「' + chart.title + '」一次抓取并重排')
      : '从 Wind 一次抓整个表格'));
    main.appendChild(el('span', 'psb-row-val', spec
      ? ((tableRowCount(block, key, chart) || 0) + ' 行')
      : (chart ? (chart.legacy ? '待灌数' : ((chart.count || 0) + ' 项')) : '多行一次抓')));
    main.appendChild(el('span', 'psb-row-path', chart ? key : TABLE_KEY));
    row.appendChild(main);

    var acts = el('div', 'psb-row-acts');
    if (spec) {
      var badge = el('span', 'psb-badge', specLine(spec) + (spec.at ? ' · ' + spec.at : ''));
      badge.title = pretty(spec);
      acts.appendChild(badge);
    } else {
      acts.appendChild(el('span', 'psb-badge is-none', '未接入'));
    }

    var bOpen = el('button', 'psb-btn' + (spec ? '' : ' is-primary'), spec ? '改计划' : '从 Wind 取整表');
    bOpen.type = 'button';
    acts.appendChild(bOpen);

    if (spec) {
      var bRun = el('button', 'psb-btn is-primary', '抓取');
      bRun.type = 'button';
      acts.appendChild(bRun);
      bRun.addEventListener('click', function () {
        bRun.disabled = true;
        bRun.textContent = '抓取中…';
        hRunBinds(H, [hIdOf(H, block) || block.id])
          .then(function (j) {
            hRefresh(H, block, j);
            var tb = (j.tableBinds || []).filter(function (r) { return r.key === key; })[0];
            if (tb) toast(tb.ok ? ('整表已更新：' + (tb.rows || []).length + ' 行，图表已重排') : ('整表抓取失败，已保留旧数据：' + (tb.error || '')), H);
            else toast('已抓取', H);
            setTimeout(refreshRows, 30);
          })
          .catch(function (e) { toast('抓取失败：' + (e.message || e), H); })
          .then(function () { bRun.disabled = false; bRun.textContent = '抓取'; });
      });

      var bUn = el('button', 'psb-btn is-ghost', '解绑');
      bUn.type = 'button';
      acts.appendChild(bUn);
      bUn.addEventListener('click', function () {
        if (!block.bind) block.bind = {};
        delete block.bind[key];
        if (!Object.keys(block.bind).length) delete block.bind;
        hSave(H).then(function () {
          hRefresh(H, block);
          setTimeout(refreshRows, 30);
          toast('已解绑整表取数，图表数据保持原样', H);
        }).catch(function (e) { toast('保存失败：' + (e.message || e), H); });
      });
    }

    row.appendChild(acts);

    var detail = el('div', 'psb-detail');
    detail.hidden = true;
    row.appendChild(detail);
    bOpen.addEventListener('click', function () {
      detail.hidden = !detail.hidden;
      if (!detail.hidden && !detail.getAttribute('data-built')) buildTableFlow(detail, block, blockEl, H, ent);
    });
    return row;
  }

  function openTable(bid, H, key) {
    var want = key || TABLE_KEY;
    open(bid, H);
    var rows = document.querySelectorAll('.psb-row[data-path]');
    var row = null;
    for (var i = 0; i < rows.length; i += 1) {
      if (rows[i].getAttribute('data-path') === want) { row = rows[i]; break; }
    }
    if (!row) return;
    var btn = row.querySelector('.psb-row-acts .psb-btn');
    if (btn) btn.click();
    if (row.scrollIntoView) { try { row.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }

  function buildTableFlow(box, block, blockEl, H, entry) {
    box.setAttribute('data-built', '1');
    var ent = entry || { key: TABLE_KEY, chart: null };
    var bindKey = ent.key;
    var chart = ent.chart;
    var cfg = textConfig();
    var aiOk = !!(cfg.baseUrl && cfg.apiKey && cfg.textModel);
    var cur = tableSpecOf(block, bindKey);
    var state = { plan: null, probe: null };

    var tip = el('div', 'psb-tip');
    tip.appendChild(el('b', null, '一句话说清要哪张表'));
    tip.appendChild(el('span', null, aiOk
      ? 'AI 给出整表取数计划（接口 + 问句 + 列映射 + 变换），测一次，确认后固化；以后点「抓取」按计划重跑，不再经过 AI。'
      : '还没接文本模型，可以手填计划 JSON 直接测试。'));
    if (chart && chart.legacy) {
      tip.appendChild(el('span', null, ' 这张图目前只有手绘图形，没有结构化数据；第一次固化会按上面选定的图形接管并重画。'));
    }
    box.appendChild(tip);

    var ta = el('textarea', 'psb-ta');
    ta.rows = 2;
    ta.placeholder = '例如：中证500成分股按中信一级行业分类，列出前十大行业的名称和权重占比';
    ta.value = String((cur && cur.desc) || '');
    box.appendChild(ta);

    var bar = el('div', 'psb-bar');
    var bFind = el('button', 'psb-btn is-primary', aiOk ? (cur ? '重新问 AI' : '问 AI 出取数计划') : '去接 AI');
    bFind.type = 'button';
    bar.appendChild(bFind);
    var bManual = el('button', 'psb-btn', '手填计划');
    bManual.type = 'button';
    bar.appendChild(bManual);

    var recSel = document.createElement('select');
    recSel.className = 'psb-rec';
    recSel.title = '一键套用常用取数配方';
    var recPh = document.createElement('option');
    recPh.value = '';
    recPh.textContent = '套用配方…';
    recSel.appendChild(recPh);
    TABLE_RECIPES.forEach(function (r) {
      var o = document.createElement('option');
      o.value = r.key;
      o.textContent = r.name;
      recSel.appendChild(o);
    });
    bar.appendChild(recSel);
    recSel.addEventListener('change', function () {
      var r = TABLE_RECIPES.filter(function (x) { return x.key === recSel.value; })[0];
      if (!r) return;
      var shape = shapesFor(block.tpl, chart)[0];
      var p = r.plan(shape);
      p.desc = r.desc;
      ta.value = r.desc;
      setPlan(p);
      status.className = 'psb-status is-run';
      status.textContent = '已套用配方「' + r.name + '」，正在按默认问句测一次…';
      doProbe().then(function () { recSel.value = ''; });
    });
    box.appendChild(bar);

    var status = el('div', 'psb-status');
    box.appendChild(status);

    var planWrap = el('div', 'psb-plan');
    planWrap.hidden = true;
    box.appendChild(planWrap);

    var shapeRow = el('label', 'psb-fi');
    shapeRow.appendChild(el('span', null, '图形'));
    var shapeSel = document.createElement('select');
    shapesFor(block.tpl, chart).forEach(function (s) {
      var o = document.createElement('option');
      o.value = s;
      o.textContent = SHAPE_LABEL[s] || s;
      shapeSel.appendChild(o);
    });
    shapeRow.appendChild(shapeSel);
    planWrap.appendChild(shapeRow);

    /* 占比口径。默认「原始占比」：前十合计 70% 就显示 70% 的总和，
       绝不把 9.31% 按饼内占比改写成 13.x%。需要整饼时才补「其他」。 */
    var pieOpt = el('div', 'psb-pie-opt');
    var rawWrap = el('label', 'psb-check');
    var rawCb = document.createElement('input');
    rawCb.type = 'checkbox';
    rawCb.checked = true;
    rawWrap.appendChild(rawCb);
    rawWrap.appendChild(el('span', null, '标签保留 Wind 原始占比（不归一成 100%）'));
    pieOpt.appendChild(rawWrap);
    var otherWrap = el('label', 'psb-check');
    var otherCb = document.createElement('input');
    otherCb.type = 'checkbox';
    otherCb.checked = false;
    otherWrap.appendChild(otherCb);
    otherWrap.appendChild(el('span', null, '前十合计不足 100% 时自动补「其他」'));
    pieOpt.appendChild(otherWrap);
    if (block.tpl === 'free-html' && chart && (chart.shape === 'donut' || chart.shape === 'pie')) {
      planWrap.appendChild(pieOpt);
    }

    var planTa = el('textarea', 'psb-ta');
    planTa.rows = 12;
    planTa.spellcheck = false;
    planWrap.appendChild(planTa);

    var refBox = el('div', 'psb-manual');
    var refRow = el('div', 'psb-manual-row');
    var nmIn = document.createElement('input');
    nmIn.type = 'text';
    nmIn.placeholder = '参考行名（如 电子）';
    refRow.appendChild(nmIn);
    var valIn = document.createElement('input');
    valIn.type = 'text';
    valIn.placeholder = '参考数值（如 12.84）';
    refRow.appendChild(valIn);
    var sumIn = document.createElement('input');
    sumIn.type = 'text';
    sumIn.placeholder = '占比合计（可空）';
    refRow.appendChild(sumIn);
    refBox.appendChild(refRow);
    planWrap.appendChild(refBox);

    var act = el('div', 'psb-bar');
    var bProbe = el('button', 'psb-btn is-primary', '测试并预览');
    bProbe.type = 'button';
    act.appendChild(bProbe);
    var bRev = el('button', 'psb-btn', '按参考行让 AI 复核');
    bRev.type = 'button';
    act.appendChild(bRev);
    planWrap.appendChild(act);

    var out = el('div');
    planWrap.appendChild(out);

    var foot = el('div', 'psb-bar');
    var bSave = el('button', 'psb-btn is-primary', '固化并写入图表');
    bSave.type = 'button';
    bSave.disabled = true;
    foot.appendChild(bSave);
    planWrap.appendChild(foot);

    function setPlan(p) {
      state.plan = p || null;
      if (!p) { planWrap.hidden = true; return; }
      planWrap.hidden = false;
      var opts = shapesFor(block.tpl, chart);
      var shape = String((p.apply && p.apply.shape) || opts[0]);
      if (opts.indexOf(shape) < 0) shape = opts[0];
      shapeSel.value = shape;
      var shown = JSON.parse(JSON.stringify(p));
      shown.apply = Object.assign({}, shown.apply || {});
      shown.apply.shape = shape;
      if (block.tpl === 'free-html' && shown.apply.rawPct == null) shown.apply.rawPct = true;
      if (block.tpl === 'free-html' && shown.apply.pieOther == null) shown.apply.pieOther = false;
      rawCb.checked = shown.apply.rawPct !== false;
      otherCb.checked = !!shown.apply.pieOther;
      planTa.value = JSON.stringify(shown, null, 1);
      bSave.disabled = true;
    }

    function readPlan() {
      var j;
      try { j = JSON.parse(String(planTa.value || '')); }
      catch (e) { throw new Error('计划不是合法 JSON：' + (e.message || e)); }
      if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('计划必须是一个 JSON 对象');
      if (!j.server || !j.tool) throw new Error('计划里缺 server / tool');
      if (!j.params || typeof j.params !== 'object') throw new Error('计划里缺 params');
      var cv = [].concat((j.columns && j.columns.value) || []).join('');
      if (!cv.trim()) throw new Error('计划里缺 columns.value（数值列关键字）');
      j.kind = 'table';
      j.source = 'wind';
      j.apply = Object.assign({}, j.apply || {});
      j.apply.shape = shapeSel.value;
      if (block.tpl === 'free-html') {
        j.apply.rawPct = rawCb.checked;
        j.apply.pieOther = otherCb.checked;
        j.apply.partialPct = true;
      }
      return j;
    }

    function paintProbe(pr) {
      out.innerHTML = '';
      state.probe = pr || null;
      if (!pr) { bSave.disabled = true; return; }
      if (!pr.ok) {
        out.appendChild(el('div', 'psb-out-err', '没取到整表：' + (pr.fatal || pr.error || '未知原因')));
        bSave.disabled = true;
        return;
      }
      var line = el('div', 'psb-out-line');
      line.appendChild(el('span', 'psb-out-k', '结果'));
      line.appendChild(el('span', 'psb-out-v is-strong', (pr.rows || []).length + ' 行'
        + (pr.total && pr.total !== (pr.rows || []).length ? '（原表 ' + pr.total + ' 行）' : '')));
      out.appendChild(line);

      if (pr.cols && pr.cols.length) out.appendChild(el('div', 'psb-out-col', '原表列：' + pr.cols.join(' | ')));
      if (pr.sumCheck != null) {
        var unit = String((state.plan && state.plan.apply && state.plan.apply.unit) || '');
        var sl = el('div', 'psb-out-line');
        sl.appendChild(el('span', 'psb-out-k', '合计'));
        sl.appendChild(el('span', 'psb-out-v is-strong', String(pr.sumCheck) + (unit.indexOf('%') >= 0 ? '%' : '')));
        out.appendChild(sl);
      }

      var tbl = el('div', 'psb-table');
      var hd = el('div', 'psb-tr is-hd');
      hd.appendChild(el('span', null, '名称'));
      hd.appendChild(el('span', null, '数值'));
      tbl.appendChild(hd);
      (pr.rows || []).slice(0, 12).forEach(function (r) {
        var tr = el('div', 'psb-tr');
        tr.appendChild(el('span', null, String(r.name == null ? '' : r.name)));
        tr.appendChild(el('span', null, (r.values || []).map(function (v) { return v == null ? '' : String(v); }).join(' / ')));
        tbl.appendChild(tr);
      });
      out.appendChild(tbl);
      if ((pr.rows || []).length > 12) {
        out.appendChild(el('div', 'psb-out-hint', '只列前 12 行；固化后图表会用全部 ' + (pr.rows || []).length + ' 行。'));
      }
      if ((pr.warnings || []).length) {
        var wb = el('div', 'psb-out-col is-warn');
        wb.textContent = pr.warnings.join('\n');
        out.appendChild(wb);
      }
      bSave.disabled = false;
    }

    var probing = false;
    function doProbe() {
      if (probing) return Promise.resolve(null);
      var plan;
      try { plan = readPlan(); }
      catch (e) { status.className = 'psb-status is-err'; status.textContent = e.message; return Promise.resolve(null); }
      state.plan = plan;
      probing = true;
      bProbe.disabled = true;
      bProbe.textContent = '测试中…';
      status.className = 'psb-status is-run';
      status.textContent = '正在按计划抓一次 Wind…';
      return post('/wind/table/probe', { spec: plan })
        .then(function (pr) {
          paintProbe(pr);
          if (!pr.ok) {
            status.className = 'psb-status is-err';
            status.textContent = '没取到整表：' + (pr.fatal || '检查列关键字是否和真实表头一致');
          } else if ((pr.warnings || []).length) {
            status.className = 'psb-status is-run';
            status.textContent = '取到 ' + pr.rows.length + ' 行，有 ' + pr.warnings.length + ' 条提示，确认无误就固化。';
          } else {
            status.className = 'psb-status is-ok';
            status.textContent = '取到 ' + pr.rows.length + ' 行，可以直接固化。';
          }
          return pr;
        })
        .catch(function (e) {
          out.innerHTML = '';
          out.appendChild(el('div', 'psb-out-err', '测试失败：' + (e.message || e)));
          if (e.action) out.appendChild(el('div', 'psb-out-hint', 'Wind 建议：' + e.action));
          status.className = 'psb-status is-err';
          status.textContent = '测试失败';
          bSave.disabled = true;
          return null;
        })
        .then(function (r) {
          probing = false;
          bProbe.disabled = false;
          bProbe.textContent = '重新测试';
          return r;
        });
    }

    bFind.addEventListener('click', function () {
      if (!aiOk) {
        if (window.AISettings && typeof AISettings.open === 'function') AISettings.open();
        else toast('请到设置里选一个「文本模型」', H);
        return;
      }
      var desc = String(ta.value || '').trim();
      if (!desc) { toast('先写一句你要哪张表', H); ta.focus(); return; }
      bFind.disabled = true;
      bFind.textContent = 'AI 规划中…';
      status.className = 'psb-status is-run';
      status.textContent = '正在让 AI 给出整表取数计划…';
      out.innerHTML = '';
      post('/wind/table/find', {
        desc: desc,
        tpl: block.tpl,
        shape: shapeSel.value || shapesFor(block.tpl, chart)[0],
        series: (block.content && block.content.series) || null,
        rowsSample: rowsSampleOf(block, chart),
        context: blockContext(blockEl, bindKey, block),
        baseUrl: cfg.baseUrl || '',
        apiKey: cfg.apiKey || '',
        model: cfg.textModel || ''
      }).then(function (j) {
        var list = j.candidates || [];
        if (!list.length) {
          status.className = 'psb-status is-err';
          status.textContent = 'AI 没给出可用计划'
            + ((j.rejected || []).length
              ? '：' + j.rejected.map(function (r) { return r.why || ((r.server || '?') + '/' + (r.tool || '?')); }).join('；')
              : '，换个说法或点「手填计划」。');
          return;
        }
        var p = list[0];
        p.desc = desc;
        setPlan(p);
        status.className = 'psb-status is-run';
        status.textContent = '计划已生成' + (p.reason ? '：' + p.reason : '') + '，先自动测一次…';
        if (planWrap.scrollIntoView) { try { planWrap.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
        return doProbe();
      }).catch(function (e) {
        status.className = 'psb-status is-err';
        status.textContent = 'AI 规划失败：' + (e.message || e);
      }).then(function () {
        bFind.disabled = false;
        bFind.textContent = '重新问 AI';
      });
    });

    bManual.addEventListener('click', function () {
      if (!state.plan) {
        setPlan({
          kind: 'table',
          source: 'wind',
          server: 'vserver_stock_research',
          tool: 'stock_screener',
          params: { question: String(ta.value || '').trim() || '中证500成分股按中信一级行业分类，列出每个行业的名称、成分股数量、总市值和权重占比' },
          caliber: { mode: 'latest' },
          table: { index: 0 },
          columns: { name: '行业|中信一级|名称', value: ['占比|权重|市值占比'] },
          transform: [
            { op: 'dropRows', col: 'name', match: '^(合计|总计|全部)$' },
            { op: 'sort', by: 'value', order: 'desc' },
            { op: 'limit', n: 10 },
            { op: 'round', col: 'value', to: 2 }
          ],
          apply: Object.assign({
            shape: shapesFor(block.tpl, chart)[0],
            unit: chart && chart.shape === 'donut' ? '%' : ''
          }, block.tpl === 'free-html' ? { rawPct: true, pieOther: false, partialPct: true } : {})
        });
        status.className = 'psb-status is-run';
        status.textContent = '这是一份能直接跑通的示例计划（stock_screener 一次出表），照着真实表头改 columns 和 transform，再点「测试并预览」。';
      } else {
        planWrap.hidden = false;
      }
      planTa.focus();
    });

    bProbe.addEventListener('click', function () { doProbe(); });

    bRev.addEventListener('click', function () {
      if (!aiOk) {
        if (window.AISettings && typeof AISettings.open === 'function') AISettings.open();
        else toast('请到设置里选一个「文本模型」', H);
        return;
      }
      var plan;
      try { plan = readPlan(); }
      catch (e) { status.className = 'psb-status is-err'; status.textContent = e.message; return; }
      var nm = String(nmIn.value || '').trim();
      var nv = String(valIn.value || '').trim();
      var expectRow = (nm && nv !== '' && isFinite(Number(nv))) ? { name: nm, value: Number(nv) } : null;
      var sumTxt = String(sumIn.value || '').trim();
      var expectSum = (sumTxt !== '' && isFinite(Number(sumTxt))) ? Number(sumTxt) : null;
      if (!expectRow && expectSum == null) { toast('先填一行参考数据或合计，AI 才知道往哪修', H); return; }
      bRev.disabled = true;
      bRev.textContent = 'AI 复核中…';
      status.className = 'psb-status is-run';
      status.textContent = '正在对照参考值重排计划…';
      post('/wind/table/review', {
        spec: plan,
        desc: String(ta.value || '').trim(),
        tpl: block.tpl,
        expectRow: expectRow,
        expectSum: expectSum,
        baseUrl: cfg.baseUrl || '',
        apiKey: cfg.apiKey || '',
        model: cfg.textModel || ''
      }).then(function (j) {
        setPlan(j.plan);
        paintProbe(j.probe);
        if (j.matched) {
          status.className = 'psb-status is-ok';
          status.textContent = '已对上参考值，可以固化。';
        } else {
          status.className = 'psb-status is-run';
          status.textContent = '还有问题：' + (j.problems || []).join('；');
        }
      }).catch(function (e) {
        status.className = 'psb-status is-err';
        status.textContent = 'AI 复核失败：' + (e.message || e);
      }).then(function () {
        bRev.disabled = false;
        bRev.textContent = '按参考行让 AI 复核';
      });
    });

    bSave.addEventListener('click', function () {
      var plan;
      try { plan = readPlan(); }
      catch (e) { status.className = 'psb-status is-err'; status.textContent = e.message; return; }
      plan.desc = String(ta.value || '').trim();
      bSave.disabled = true;
      bSave.textContent = '写入中…';
      if (!block.bind) block.bind = {};
      block.bind[bindKey] = plan;
      if (bindKey === TABLE_KEY) {
        Object.keys(block.bind).forEach(function (k) {
          if (k !== TABLE_KEY && /^rows\./.test(k)) delete block.bind[k];
        });
      }
      hSave(H)
        .then(function () { return hRunBinds(H, [hIdOf(H, block) || block.id]); })
        .then(function (j) {
          hRefresh(H, block, j);
          var tb = (j.tableBinds || []).filter(function (r) { return r.key === bindKey; })[0];
          if (tb && !tb.ok) toast('已固化，但这次抓取失败，图表保留原数据：' + (tb.error || ''), H);
          else toast('已固化整表取数：' + ((tb && tb.rows ? tb.rows.length : tableRowCount(block, bindKey, chart)) || 0) + ' 行，以后点「抓取」即可', H);
          setTimeout(refreshRows, 60);
        })
        .catch(function (e) {
          bSave.disabled = false;
          bSave.textContent = '固化并写入图表';
          toast('保存失败：' + (e.message || e), H);
        });
    });

    if (cur) {
      setPlan(cur);
      if (cur.desc) ta.value = String(cur.desc);
    }
  }

  /* ---------------------- 右侧检查器区块 ---------------------- */

  function renderPanel(right, block, H) {
    H = H || null;
    var wrap = el('div', 'psb-sec');
    var hd = el('div', 'psb-sec-head');
    hd.appendChild(el('b', null, '数据绑定'));
    wrap.appendChild(hd);

    var keys = Object.keys(block.bind || {}).filter(function (k) {
      var s = (block.bind || {})[k];
      return isBoundSpec(s);
    });
    var fieldKeys = keys.filter(function (k) { return String(k).indexOf('@rows') !== 0; });
    var tableEntries = tableEntriesOf(block);
    var boundTables = tableEntries.filter(function (ent) {
      return !!tableSpecOf(block, ent.key);
    });
    var hasTable = boundTables.length > 0;

    if (!keys.length && !hasTable) {
      wrap.appendChild(el('div', 'cl-hint', '还没绑数据。点下面按钮，给每个数字/文字单独接一个 Wind 接口或本地函数；也可以先在正文里选中几个字，再点「接入数据」。'));
    } else {
      boundTables.forEach(function (ent) {
        var spec = tableSpecOf(block, ent.key);
        var trow = el('div', 'psb-sec-row');
        trow.appendChild(el('span', 'psb-sec-path', ent.chart
          ? ('整表 · ' + ent.chart.title)
          : '整表取数'));
        var ttag = el('span', 'psb-sec-spec', specLine(spec) + (spec.at ? ' · ' + spec.at : ''));
        ttag.title = pretty(spec);
        trow.appendChild(ttag);
        var tun = el('button', 'psb-mini is-ghost', '解绑');
        tun.type = 'button';
        trow.appendChild(tun);
        tun.addEventListener('click', function () {
          delete block.bind[ent.key];
          if (!Object.keys(block.bind).length) delete block.bind;
          hSave(H).then(function () {
            hRefresh(H, block);
            toast('已解绑整表取数', H);
          }).catch(function (e) { toast('保存失败：' + (e.message || e), H); });
        });
        wrap.appendChild(trow);
      });
      fieldKeys.forEach(function (k) {
        var s = block.bind[k];
        var row = el('div', 'psb-sec-row');
        row.appendChild(el('span', 'psb-sec-path', s.span ? ('段内 · 「' + String(s.span.text || '') + '」') : k));
        var tag = el('span', 'psb-sec-spec' + (s.fn ? ' is-fn' : ''), specLine(s) + (s.at ? ' · ' + s.at : ''));
        tag.title = pretty(s);
        row.appendChild(tag);
        var un = el('button', 'psb-mini is-ghost', '解绑');
        un.type = 'button';
        row.appendChild(un);
        un.addEventListener('click', function () {
          delete block.bind[k];
          if (!Object.keys(block.bind).length) delete block.bind;
          hSave(H).then(function () {
            hRefresh(H, block);
            toast('已解绑 ' + (s.span ? ('段内「' + String(s.span.text || '') + '」') : k), H);
          }).catch(function (e) { toast('保存失败：' + (e.message || e), H); });
        });
        wrap.appendChild(row);
      });
    }

    var bar = el('div', 'psb-sec-bar');
    var openBtn = el('button', 'psb-btn is-primary', keys.length ? '打开绑定面板' : '接入数据');
    openBtn.type = 'button';
    bar.appendChild(openBtn);

    var tableBtn = null;
    if (tableEntries.length) {
      tableBtn = el('button', 'psb-btn' + (hasTable ? '' : ' is-primary'), hasTable ? '改整表取数' : '从 Wind 取整表');
      tableBtn.type = 'button';
      bar.appendChild(tableBtn);
    }

    var canRun = keys.length > 0 || hasTable;
    var runBtn = el('button', 'psb-btn', '抓取');
    runBtn.type = 'button';
    runBtn.disabled = !canRun;
    bar.appendChild(runBtn);
    wrap.appendChild(bar);

    openBtn.addEventListener('click', function () { open(block.id, H); });
    if (tableBtn) tableBtn.addEventListener('click', function () {
      openTable(block.id, H, boundTables[0] ? boundTables[0].key : tableEntries[0].key);
    });
    runBtn.addEventListener('click', function () {
      runBtn.disabled = true;
      runBtn.textContent = '抓取中…';
      hRunBinds(H, [hIdOf(H, block) || block.id])
        .then(function (j) {
          hRefresh(H, block, j);
          var bad = (j.tableBinds || []).filter(function (r) { return !r.ok; })[0];
          if (bad) toast('整表抓取失败，已保留旧数据：' + (bad.error || ''), H);
          else toast('已更新 ' + (j.changed || 0) + ' 处' + (j.failed ? '，' + j.failed + ' 个失败' : ''), H);
        })
        .catch(function (e) { toast('抓取失败：' + (e.message || e), H); })
        .then(function () { runBtn.disabled = !canRun; runBtn.textContent = '抓取'; });
    });

    right.appendChild(wrap);
  }

  /* ---------------------- 正文里选中「几个字」的浮层 ---------------------- */

  var selbar = null;
  var docHooked = false;

  function hideSelbar() {
    if (selbar && selbar.parentNode) selbar.parentNode.removeChild(selbar);
    selbar = null;
    hideWindBar();
    /* 工具栏下拉面板挂在 body 上，收起时一起清掉 */
    var pops = document.querySelectorAll('.ps-sb-pop');
    for (var i = 0; i < pops.length; i++) {
      if (pops[i].parentNode) pops[i].parentNode.removeChild(pops[i]);
    }
    var dock = document.getElementById('pushDockText');
    if (dock) { dock.hidden = true; dock.innerHTML = ''; }
  }

  /* 输入法组词时只是别去读选区，不需要把已经停靠好的排版条拆掉；
     拆了再建会让左栏每拼一个字就重排一次，看起来就是「一跳一跳」 */
  function softHideSelbar() {
    hideWindBar();
    if (selbar && selbar.classList.contains('is-docked')) return;
    hideSelbar();
  }

  function hookDoc() {
    if (docHooked) return;
    docHooked = true;
    document.addEventListener('mousedown', function (ev) {
      if (!selbar) return;
      if (selbar.contains(ev.target)) return;
      /* 工具栏下拉面板、左侧工具区、Wind 浮条、顶部工具栏都是排版条的家，点它们不收起 */
      if (ev.target && ev.target.closest && ev.target.closest('.ps-sb-pop')) return;
      if (ev.target && ev.target.closest && ev.target.closest('.ps-wind-bar')) return;
      if (ev.target && ev.target.closest && ev.target.closest('.push-left')) return;
      if (ev.target && ev.target.closest && ev.target.closest('.push-toolbar')) return;
      hideSelbar();
    }, true);
    document.addEventListener('scroll', function (ev) {
      hideWindBar();
      var t = ev && ev.target;
      /* 左栏 / 画布自己滚动不该把停靠的排版条拆掉，只有整页滚动才收 */
      if (t && t.closest && (t.closest('.push-left') || t.closest('.push-stage'))) return;
      if (selbar && selbar.classList.contains('is-docked')) return;
      hideSelbar();
    }, true);
    window.addEventListener('resize', hideWindBar);
  }

  function readSpanIn(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    if (range.collapsed) return null;
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
    var path = el.getAttribute('data-edit');
    if (!path) return null;
    var picked = String(range.toString() || '').replace(/\u00a0/g, ' ');
    var trimmed = picked.replace(/^\s+/, '').replace(/\s+$/, '');
    if (!trimmed) return null;
    var full = String(el.innerText || '').replace(/\u00a0/g, ' ');
    if (!full || !full.trim()) return null;
    if (trimmed === full.trim()) return null;
    var hint = -1;
    try {
      var pre = document.createRange();
      pre.selectNodeContents(el);
      pre.setEnd(range.startContainer, range.startOffset);
      hint = String(pre.toString() || '').replace(/\u00a0/g, ' ').length;
    } catch (e) { hint = -1; }
    var idxs = [];
    var at = 0;
    var i = -1;
    while ((i = full.indexOf(trimmed, at)) >= 0) { idxs.push(i); at = i + trimmed.length; }
    if (!idxs.length) return null;
    var best = 0;
    if (hint >= 0) {
      var bd = Math.abs(idxs[0] - hint);
      for (var k = 1; k < idxs.length; k++) {
        var d = Math.abs(idxs[k] - hint);
        if (d < bd) { bd = d; best = k; }
      }
    }
    return { path: path, text: trimmed, start: idxs[best], len: trimmed.length, nth: best };
  }

  /* 选区必须完整落在当前可编辑文字里 */
  function selIn(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var r = sel.getRangeAt(0);
    if (!r || r.collapsed) return null;
    if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
    return r;
  }

  /* 光标（不选字）也落在当前可编辑文字里，就允许调格式：与 Word 一致，作用于光标所在整词/整段 */
  function caretIn(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var r = sel.getRangeAt(0);
    if (!r) return null;
    if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
    return r;
  }

  /* 选区起点所在的元素（用来读当前字号 / 字重 / 颜色 / 字体） */
  function selPointEl(r) {
    if (!r) return null;
    var n = r.startContainer;
    return n && n.nodeType === 3 ? n.parentElement : (n && n.nodeType === 1 ? n : null);
  }

  var SIZE_PRESETS = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 120];
  var COLOR_SWATCH = ['#1F2329', '#46505F', '#8A93A3', '#E8453C', '#4A90E2', '#B98A2E', '#2FA37C', '#7B61C4'];

  /* 文字排版条停靠在左侧编辑栏，选中文字时出现，不再悬浮在画布上 */
  function showSelbar(node, span, H) {
    /* 光标或选区落在可编辑文字里就出现：有选区作用于选区，没选字就作用于光标所在整段 */
    if (!caretIn(node)) return;
    /* 同一个文字块里换选区 / 连续输入都复用现有排版条，只同步状态：
       每敲一个字、每划一次选就重建一次，左栏会跟着闪 */
    var spanKey = span ? (span.start + ':' + span.len) : '';
    if (selbar && selbar.__host === node) {
      selbar.__span = spanKey;
      if (selbar.__sync) selbar.__sync();
      return;
    }
    hideSelbar();
    var bar = el('div', 'ps-selbar');
    var scopeTag = el('span', 'ps-sb-scope');
    bar.appendChild(scopeTag);
    var savedRange = null;
    bar.addEventListener('mousedown', function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest('input')) {
        /* 点字号输入框会夺走可编辑区焦点，先把当前选区存下来 */
        try {
          var s0 = window.getSelection();
          if (s0 && s0.rangeCount && node.contains(s0.getRangeAt(0).startContainer)) {
            savedRange = s0.getRangeAt(0).cloneRange();
          }
        } catch (e) { savedRange = null; }
        return;
      }
      ev.preventDefault();
    });
    var pop = null;
    var T = window.PushTpl || null;

    function closePop() {
      if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
      pop = null;
    }

    function place() {
      if (bar.classList.contains('is-docked')) return;
      var r = selIn(node);
      var rc = null;
      if (r) {
        try { rc = r.getBoundingClientRect(); } catch (e) { rc = null; }
        if (rc && !rc.width && !rc.height) rc = null;
      }
      /* 没有选区（只是鼠标移上来）就贴着组件本身放 */
      var hasSel = !!rc;
      if (!rc) {
        try { rc = node.getBoundingClientRect(); } catch (e) { rc = null; }
      }
      if (!rc) return;
      var w = bar.offsetWidth || 220;
      var h = bar.offsetHeight || 32;
      var left = hasSel ? (rc.left + rc.width / 2 - w / 2) : rc.left;
      left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
      var top = rc.top - h - 8;
      bar.classList.toggle('is-below', top < 8);
      if (top < 8) top = Math.min(window.innerHeight - h - 8, rc.top + 8);
      bar.style.left = Math.round(left) + 'px';
      bar.style.top = Math.round(top) + 'px';
    }

    function curStyle() {
      var r = selIn(node) || caretIn(node);
      var host = selPointEl(r) || node;
      var st = { size: 16, weight: '400', color: '', font: '' };
      try {
        var cs = window.getComputedStyle(host);
        st.size = Math.round(parseFloat(cs.fontSize) || 16) || 16;
        st.weight = String(cs.fontWeight || '400');
        st.color = cs.color || '';
        st.font = cs.fontFamily || '';
      } catch (e) { /* 读不到就用默认值 */ }
      return st;
    }

    /* 光标所在的段落：多段正文里是当前 <p>，单段文字就是字段自身 */
    function paraScope() {
      var r = caretIn(node);
      if (!r) return null;
      var n = r.startContainer;
      if (n && n.nodeType === 3) n = n.parentNode;
      while (n && n !== node) {
        if (n.nodeType === 1 && /^(P|LI|DIV)$/.test(String(n.tagName || ''))) return n;
        n = n.parentNode;
      }
      return node;
    }

    /* 要处理的区间：有选区就用选区；只有光标就扩到光标所在的那一段 */
    function targetRange() {
      var r = selIn(node) || caretIn(node);
      if (!r) return null;
      if (!r.collapsed) return r;
      var pr = paraScope();
      if (pr) {
        var prr = document.createRange();
        prr.selectNodeContents(pr);
        if (!prr.collapsed) return prr;
      }
      var n = r.startContainer;
      var off = r.startOffset;
      if (n && n.nodeType === 3) {
        var s = String(n.nodeValue == null ? '' : n.nodeValue);
        var a = off;
        var b = off;
        while (a > 0 && /\S/.test(s.charAt(a - 1))) a--;
        while (b < s.length && /\S/.test(s.charAt(b))) b++;
        if (b > a) {
          var wr = document.createRange();
          wr.setStart(n, a);
          wr.setEnd(n, b);
          return wr;
        }
      }
      var fr = document.createRange();
      fr.selectNodeContents(node);
      return fr.collapsed ? null : fr;
    }

    function caretOffsetWithin(caret, target) {
      try {
        var pre = document.createRange();
        pre.setStart(target.startContainer, target.startOffset);
        pre.setEnd(caret.startContainer, caret.startOffset);
        return String(pre.toString() || '').length;
      } catch (e) { return 0; }
    }

    function caretRangeAt(root, want) {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
      var left = Math.max(0, want | 0);
      var n = null;
      var last = null;
      while ((n = walker.nextNode())) {
        var len = String(n.nodeValue || '').length;
        if (left <= len) {
          var rg = document.createRange();
          rg.setStart(n, left);
          rg.collapse(true);
          return rg;
        }
        left -= len;
        last = n;
      }
      var rg2 = document.createRange();
      if (last) rg2.setStart(last, String(last.nodeValue || '').length);
      else rg2.selectNodeContents(root);
      rg2.collapse(true);
      return rg2;
    }

    /* 把样式原地包一层 span，并把选区 / 光标落回新 span 里，
       于是连续点「+ / B / 颜色」可以叠加调整同一段文字 */
    function applyCss(css, stripProps) {
      var r0 = selIn(node) || caretIn(node);
      if (!r0 && savedRange) {
        try {
          var s0 = window.getSelection();
          s0.removeAllRanges();
          s0.addRange(savedRange);
          r0 = savedRange;
        } catch (e) { r0 = null; }
      }
      var r = r0 ? targetRange() : null;
      if (!r || r.collapsed) { toast('先把光标放进要改的文字里', H); return false; }
      if (!css) return false;
      var wasCollapsed = !!r0 && r0.collapsed;
      var off = wasCollapsed ? caretOffsetWithin(r0, r) : 0;
      var wantTxt = '';
      try { wantTxt = String(r.toString() || '').replace(/\u00a0/g, ' '); } catch (eW) { wantTxt = ''; }
      var wrap = document.createElement('span');
      wrap.setAttribute('style', css);
      var ok = false;
      try { r.surroundContents(wrap); ok = true; } catch (e0) { ok = false; }
      if (!ok) {
        try {
          var frag = r.extractContents();
          wrap.appendChild(frag);
          r.insertNode(wrap);
          ok = true;
        } catch (e1) { ok = false; }
      }
      if (!ok) { toast('这个选区不支持，试着少选一点', H); return false; }
      var props = stripProps || [String(css).split(';')[0].split(':')[0].trim()];
      /* 新 span 内部的旧同名样式清掉，外层 span 若被整段选中也要清掉（否则上下标这类属性撤不掉） */
      var anc = r0 ? r0.startContainer : null;
      while (anc && anc !== node) {
        if (anc.nodeType === 1 && anc !== wrap) {
          var covered = String(anc.textContent || '').replace(/\u00a0/g, '') === wantTxt.replace(/\u00a0/g, '');
          if (covered) {
            props.forEach(function (p) { if (p) { try { anc.style.removeProperty(p); } catch (eA) { /* ignore */ } } });
          }
        }
        anc = anc.parentNode;
      }
      props.forEach(function (prop) {
        if (!prop) return;
        try {
          var ds = wrap.querySelectorAll('[style]');
          for (var di = 0; di < ds.length; di++) ds[di].style.removeProperty(prop);
        } catch (e3) { /* 清理失败也不影响本次设置 */ }
      });
      try {
        var s = window.getSelection();
        s.removeAllRanges();
        if (wasCollapsed) s.addRange(caretRangeAt(wrap, off));
        else {
          var r2 = document.createRange();
          r2.selectNodeContents(wrap);
          s.addRange(r2);
        }
      } catch (e2) { /* 选区回填失败不影响样式 */ }
      requestAnimationFrame(place);
      return true;
    }

    function baseCss(prop) {
      try { return window.getComputedStyle(node)[prop] || ''; } catch (e) { return ''; }
    }

    function setSize(n) {
      var v = Math.max(4, Math.min(240, Math.round(Number(n) || 0)));
      if (!v) return;
      if (applyCss('font-size:' + v + 'px')) sizeNum.value = String(v);
    }

    function stepSize(d) {
      setSize((curStyle().size || 16) + d);
    }

    function toggleBold() {
      var w = curStyle().weight;
      var n = parseInt(w, 10);
      if (!isFinite(n)) n = /bold/i.test(w) ? 700 : 400;
      applyCss('font-weight:' + (n >= 600 ? '400' : '700'));
      syncState();
    }

    function setColor(hex) {
      if (hex) applyCss('color:' + hex);
      else {
        var base = baseCss('color');
        if (base) applyCss('color:' + base);
      }
      syncState();
    }

    function setFont(famCss) {
      if (famCss) applyCss('font-family:' + famCss);
      else {
        var base = baseCss('fontFamily');
        if (base) applyCss('font-family:' + base);
      }
      syncState();
    }

    /* 斜体 / 下划线 / 删除线开关：读当前选区的计算样式，按需叠加 */
    function toggleItalic() {
      var host = selPointEl(selIn(node) || caretIn(node)) || node;
      var cur = '';
      try { cur = window.getComputedStyle(host).fontStyle || ''; } catch (e) { cur = ''; }
      var on = /italic|oblique/i.test(cur);
      applyCss('font-style:' + (on ? 'normal' : 'italic'));
      syncState();
    }

    function toggleDeco(token) {
      var host = selPointEl(selIn(node) || caretIn(node)) || node;
      var cur = '';
      try { cur = window.getComputedStyle(host).textDecorationLine || ''; } catch (e) { cur = ''; }
      var has = cur.indexOf(token) >= 0;
      var set = [];
      if (cur.indexOf('underline') >= 0) set.push('underline');
      if (cur.indexOf('line-through') >= 0) set.push('line-through');
      if (has) set = set.filter(function (x) { return x !== token; });
      else set.push(token);
      applyCss('text-decoration:' + (set.length ? set.join(' ') : 'none'));
      syncState();
    }

    function setHighlight(hex) {
      if (hex) applyCss('background-color:' + hex);
      else applyCss('background-color:transparent');
      syncState();
    }

    /* 清除格式：把区间里的 span 拆掉，只留文字与换行 */
    function clearFormat() {
      var r0 = selIn(node) || caretIn(node);
      var r = r0 ? targetRange() : null;
      if (!r || r.collapsed) { toast('先把光标放进要清理的文字里', H); return; }
      try {
        var frag = r.extractContents();
        var div = document.createElement('div');
        div.appendChild(frag);
        var spans = [];
        Array.prototype.forEach.call(div.querySelectorAll('span'), function (sp) { spans.push(sp); });
        spans.forEach(function (sp) {
          var p = sp.parentNode;
          if (!p) return;
          while (sp.firstChild) p.insertBefore(sp.firstChild, sp);
          p.removeChild(sp);
        });
        var f2 = document.createDocumentFragment();
        while (div.firstChild) f2.appendChild(div.firstChild);
        r.insertNode(f2);
        var r2 = document.createRange();
        r2.selectNodeContents(f2.parentNode || node);
        var s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r2);
        syncState();
      } catch (e) { toast('这个选区不支持，试着少选一点', H); }
    }

    function mkBtn(label, title, fn, cls) {
      var b = el('button', cls || null, label);
      b.type = 'button';
      if (title) b.title = title;
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        fn(b, ev);
      });
      return b;
    }

    /* 下拉面板统一挂在 body 上按按钮定位，不挤占左栏高度、也不会被面板裁剪 */
    function popAt(btn, content, cls) {
      closePop();
      var box = el('div', 'ps-sb-pop' + (cls ? ' ' + cls : ''));
      box.appendChild(content);
      /* 弹层在 body 上，按住时别让可编辑区失焦（否则会立刻提交并收起工具栏） */
      box.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
      box.style.visibility = 'hidden';
      document.body.appendChild(box);
      var rc = btn.getBoundingClientRect();
      var w = box.offsetWidth || 200;
      var h = box.offsetHeight || 120;
      var left = rc.left;
      if (left + w > window.innerWidth - 8) left = Math.max(8, rc.right - w);
      var top = rc.bottom + 6;
      if (top + h > window.innerHeight - 8) top = Math.max(8, rc.top - h - 6);
      box.style.left = Math.round(left) + 'px';
      box.style.top = Math.round(top) + 'px';
      box.style.visibility = '';
      pop = box;
    }

    function openList(btn, items, opts) {
      if (pop) { closePop(); return; }
      var box = el('div', opts && opts.list ? 'ps-sb-pcol' : 'ps-sb-prow');
      items.forEach(function (it) {
        var b = el('button', 'ps-sb-val' + (it.cls ? ' ' + it.cls : ''), it.label);
        b.type = 'button';
        b.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          closePop();
          if (it.run) it.run();
        });
        box.appendChild(b);
      });
      popAt(btn, box);
    }

    function sizeLabel(px) {
      return px + 'px';
    }

    var btnMinus = mkBtn('A−', '字号 −1（未选字时作用于整段）', function () { stepSize(-1); });
    var sizeNum = document.createElement('input');
    sizeNum.type = 'number';
    sizeNum.className = 'ps-sb-num';
    sizeNum.min = '4';
    sizeNum.max = '240';
    sizeNum.value = String(curStyle().size);
    sizeNum.title = '字号 px：直接输入回车生效；未选字时作用于整段';
    sizeNum.addEventListener('keydown', function (ev) {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); setSize(sizeNum.value); }
    });
    sizeNum.addEventListener('change', function () { setSize(sizeNum.value); });
    var btnPlus = mkBtn('A+', '字号 +1（未选字时作用于整段）', function () { stepSize(1); });
    var btnSize = mkBtn('▾', '常用字号', function (b) {
      var cur = curStyle().size;
      var items = SIZE_PRESETS.map(function (n) {
        return { label: sizeLabel(n), cls: n === cur ? 'is-on' : '', run: function () { setSize(n); } };
      });
      openList(b, items);
    }, 'ps-sb-drop');
    var boldBtn = mkBtn('B', '加粗 / 取消加粗', function () { toggleBold(); }, 'ps-sb-b');
    var italicBtn = mkBtn('I', '斜体 / 取消斜体', function () { toggleItalic(); }, 'ps-sb-i');
    var underBtn = mkBtn('U', '下划线 / 取消下划线', function () { toggleDeco('underline'); }, 'ps-sb-u');
    var strikeBtn = mkBtn('S', '删除线 / 取消删除线', function () { toggleDeco('line-through'); }, 'ps-sb-s');
    var supBtn = mkBtn('x²', '上标 / 取消上标', function () { toggleVert('super'); }, 'ps-sb-sup');
    var subBtn = mkBtn('x₂', '下标 / 取消下标', function () { toggleVert('sub'); }, 'ps-sb-sub');
    var SPACE_PRESETS = [-2, -1, 0, 1, 2, 3, 4, 6, 8];
    var btnSpace = mkBtn('字距 ▾', '字符间距（字距）', function (b) {
      var host = selPointEl(selIn(node) || caretIn(node)) || node;
      var cur = 0;
      try { cur = Math.round(parseFloat(window.getComputedStyle(host).letterSpacing) || 0); } catch (e) { cur = 0; }
      openList(b, SPACE_PRESETS.map(function (v) {
        return {
          label: (v > 0 ? '+' : '') + v + 'px',
          cls: v === cur ? 'is-on' : '',
          run: function () { applyCss('letter-spacing:' + v + 'px'); syncState(); }
        };
      }));
    }, 'ps-sb-drop');

    /* 上标 / 下标：同一时刻只能有一个，再点一次还原 */
    function toggleVert(kind) {
      var host = selPointEl(selIn(node) || caretIn(node)) || node;
      var cur = '';
      try { cur = String(window.getComputedStyle(host).verticalAlign || ''); } catch (e) { cur = ''; }
      if (cur === kind) applyCss('vertical-align:baseline;font-size:inherit', ['vertical-align', 'font-size']);
      else applyCss('vertical-align:' + kind + ';font-size:.72em', ['vertical-align']);
      syncState();
    }
    var btnColor = mkBtn('颜色', '选中文字颜色', function (b) {
      if (pop) { closePop(); return; }
      var grid = el('div', 'ps-selbar-colors');
      var def = el('button', 'ps-sb-sw is-def', '默认');
      def.type = 'button';
      def.title = '恢复这一段原本的颜色';
      def.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        closePop();
        setColor('');
      });
      grid.appendChild(def);
      COLOR_SWATCH.forEach(function (hex) {
        var sw = el('button', 'ps-sb-sw');
        sw.type = 'button';
        sw.title = hex;
        sw.style.background = hex;
        sw.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          closePop();
          setColor(hex);
        });
        grid.appendChild(sw);
      });
      popAt(b, grid, 'ps-sb-pop-sw');
    }, 'ps-sb-color');
    var HL_SWATCH = ['#FFF3B0', '#FFE0E0', '#DDEBFF', '#DDF5E6', '#F0E6FF', '#FFE8CC'];
    var hlBtn = mkBtn('高亮', '给选中文字加底色', function (b) {
      if (pop) { closePop(); return; }
      var grid = el('div', 'ps-selbar-colors');
      var none = el('button', 'ps-sb-sw is-def', '无底色');
      none.type = 'button';
      none.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        closePop();
        setHighlight('');
      });
      grid.appendChild(none);
      HL_SWATCH.forEach(function (hex) {
        var sw = el('button', 'ps-sb-sw');
        sw.type = 'button';
        sw.title = hex;
        sw.style.background = hex;
        sw.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          closePop();
          setHighlight(hex);
        });
        grid.appendChild(sw);
      });
      popAt(b, grid, 'ps-sb-pop-sw');
    }, 'ps-sb-hl');
    var btnFont = mkBtn('字体 ▾', '选中文字字体', function (b) {
      var opts = (T && T.FONT_OPTS) || [];
      openList(b, opts.map(function (o) {
        return {
          label: o.label,
          run: function () { setFont(o.v && T ? T.fontCss(o.v) : ''); }
        };
      }), { list: true });
    }, 'ps-sb-drop');

    /* 紧凑三行工具栏：字体/字号 · 字形/字距/颜色 · 清除格式 */
    function line() {
      var ln = el('div', 'ps-sb-line');
      bar.appendChild(ln);
      return ln;
    }
    function divider() { return el('span', 'ps-sb-div'); }

    /* 行 1：字体 + 字号 */
    var l1 = line();
    l1.appendChild(btnFont);
    l1.appendChild(divider());
    l1.appendChild(btnMinus);
    l1.appendChild(sizeNum);
    l1.appendChild(btnPlus);
    l1.appendChild(btnSize);

    /* 行 2：字形 + 字距 + 颜色 / 高亮 */
    var l2 = line();
    [boldBtn, italicBtn, underBtn, strikeBtn].forEach(function (n) { l2.appendChild(n); });
    l2.appendChild(divider());
    l2.appendChild(supBtn);
    l2.appendChild(subBtn);
    l2.appendChild(divider());
    l2.appendChild(btnSpace);
    l2.appendChild(btnColor);
    l2.appendChild(hlBtn);

    /* 行 3：其它（对齐 / 行距 / 段距 / 缩进是整块属性，统一在左侧「排版」面板里改，这里不再开第二套） */
    var l4 = line();
    l4.appendChild(mkBtn('清除格式', '清掉选中文字的字体样式', function () { clearFormat(); }));

    if (span) {
      var windBtn = mkBtn('接入数据', '只把这个词接到 Wind 或本地函数，抓取后段落其它文字不动', function () {
        var hostEl = node.closest('[data-block]');
        var bid = hostEl ? hostEl.getAttribute('data-block') : null;
        hideSelbar();
        if (!bid) { toast('找不到这个组件', H); return; }
        open(bid, H, span);
      }, 'ps-sb-wind');
      l4.appendChild(windBtn);
    }

    /* 按钮选中态：跟随光标/选区当前样式，和 Word 一样一眼能看出加粗、斜体、上下标等状态 */
    function syncState() {
      var r = selIn(node) || caretIn(node);
      var host = selPointEl(r) || node;
      var cs = null;
      try { cs = window.getComputedStyle(host); } catch (e) { cs = null; }
      if (cs) {
        var wt = String(cs.fontWeight || '');
        var wn = parseInt(wt, 10);
        if (!isFinite(wn)) wn = /bold/i.test(wt) ? 700 : 400;
        boldBtn.classList.toggle('is-on', wn >= 600);
        italicBtn.classList.toggle('is-on', /italic|oblique/i.test(String(cs.fontStyle || '')));
        var deco = String(cs.textDecorationLine || cs.textDecoration || '');
        underBtn.classList.toggle('is-on', deco.indexOf('underline') >= 0);
        strikeBtn.classList.toggle('is-on', deco.indexOf('line-through') >= 0);
        var va = String(cs.verticalAlign || '');
        supBtn.classList.toggle('is-on', va === 'super');
        subBtn.classList.toggle('is-on', va === 'sub');
        var sz = Math.round(parseFloat(cs.fontSize) || 0);
        if (va === 'super' || va === 'sub') sz = Math.round(sz / 0.72);
        if (sz) sizeNum.value = String(sz);
      }
      var picked = '';
      try {
        var sr = selIn(node);
        picked = sr ? String(sr.toString() || '').replace(/\s+/g, ' ').trim() : '';
      } catch (eP) { picked = ''; }
      scopeTag.textContent = picked ? ('已选 ' + picked.length + ' 字') : '未选字 · 整段生效';
      scopeTag.title = picked ? '当前改动只作用在这几个字上' : '没有选中文字，改动作用在光标所在整段';
    }
    syncState();
    bar.__host = node;
    bar.__span = spanKey;
    bar.__sync = syncState;

    /* 排版条停靠到左侧编辑栏；容器缺失时退回悬浮兜底。
       停靠动作统一走 PushEditor.dockNode（搬进槽位 + 打 is-docked），不再自己 append */
    var dock = document.getElementById('pushDockText');
    if (dock && window.PushEditor && window.PushEditor.dockNode && window.PushEditor.dockNode(bar, dock)) {
      var dockWrap = document.getElementById('pushLeftDock');
      if (dockWrap) dockWrap.hidden = false;
      selbar = bar;
      return;
    }
    document.body.appendChild(bar);
    place();
    selbar = bar;
  }

  /* ------------------ 选中文字后浮出的 Wind 快捷条 ------------------ */

  var windBar = null;

  function hideWindBar() {
    if (windBar && windBar.parentNode) windBar.parentNode.removeChild(windBar);
    windBar = null;
  }

  function placeWindBar(bar, node) {
    var rc = null;
    var r = selIn(node);
    if (r) { try { rc = r.getBoundingClientRect(); } catch (e) { rc = null; } }
    if (!rc || (!rc.width && !rc.height)) {
      try { rc = node.getBoundingClientRect(); } catch (e2) { rc = null; }
    }
    if (!rc) return;
    var w = bar.offsetWidth || 240;
    var h = bar.offsetHeight || 30;
    var left = rc.left + rc.width / 2 - w / 2;
    left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
    var top = rc.top - h - 8;
    if (top < 8) top = Math.min(window.innerHeight - h - 8, rc.bottom + 8);
    bar.style.left = Math.round(left) + 'px';
    bar.style.top = Math.round(top) + 'px';
  }

  function showWindBar(node, span, H) {
    if (!span) { hideWindBar(); return; }
    var hostEl = node.closest('[data-block]');
    var bid = hostEl ? hostEl.getAttribute('data-block') : null;
    if (!bid) { hideWindBar(); return; }
    hideWindBar();

    var block = hBlock(H, bid);
    var spec = block && block.bind ? block.bind[spanKey(span)] : null;
    var bound = isBoundSpec(spec);

    var bar = el('div', 'ps-wind-bar');
    /* 点浮条不能夺走正文焦点，否则选区一丢就没法只绑这段字 */
    bar.addEventListener('mousedown', function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest('input')) return;
      ev.preventDefault();
    });
    bar.appendChild(el('span', 'ps-wind-tag', 'Wind'));
    bar.appendChild(el('span', 'ps-wind-text', String(span.text || '').slice(0, 14)));

    if (bound) {
      var line = specLine(spec);
      if (line) bar.appendChild(el('span', 'ps-wind-path', line));
    }

    var mainBtn = el('button', 'primary', bound ? '抓取' : '接入数据');
    mainBtn.type = 'button';
    mainBtn.title = bound ? '只抓这段文字绑定的数据' : '只把这段文字接到 Wind 接口或本地函数';
    mainBtn.addEventListener('click', function () {
      if (!bound) {
        hideSelbar();
        open(bid, H, span);
        return;
      }
      mainBtn.disabled = true;
      mainBtn.textContent = '抓取中…';
      hideWindBar();
      hRunBinds(H, [bid])
        .then(function (j) {
          toast('已更新 ' + (j.changed || 0) + ' 处' + (j.failed ? '，' + j.failed + ' 个失败' : ''), H);
        })
        .catch(function (e) { toast('抓取失败：' + (e.message || e), H); });
    });
    bar.appendChild(mainBtn);

    if (bound) {
      var swapBtn = el('button', null, '换接口');
      swapBtn.type = 'button';
      swapBtn.addEventListener('click', function () {
        hideSelbar();
        open(bid, H, span);
      });
      bar.appendChild(swapBtn);
    }

    document.body.appendChild(bar);
    placeWindBar(bar, node);
    windBar = bar;
  }

  function attachSpanPicker(el, H) {
    if (!el || el.__spanPick) return;
    el.__spanPick = 1;
    hookDoc();
    /* 输入法组词期间绝对不能去读 innerText / 选区：会把正在拼的字打断，表现为“前面的字消失” */
    var composing = false;
    el.addEventListener('compositionstart', function () { composing = true; softHideSelbar(); });
    el.addEventListener('compositionend', function () {
      setTimeout(function () { composing = false; }, 0);
    });
    function onSel(ev) {
      if (composing || (ev && ev.isComposing)) { softHideSelbar(); return; }
      setTimeout(function () {
        if (composing) { softHideSelbar(); return; }
        if (!el.isConnected) { hideSelbar(); return; }
        if (!caretIn(el)) { hideSelbar(); return; }
        var sp = readSpanIn(el);
        showSelbar(el, sp, H);
        showWindBar(el, sp, H);
      }, 0);
    }
    el.addEventListener('mouseup', onSel);
    el.addEventListener('keyup', onSel);
    el.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') hideSelbar(); });
  }

  /* 整层 / 整文档 Wind 刷新入口：ids 为空就说明没有可刷新的绑定 */
  function refresh(ids, H) {
    var list = (ids || []).filter(Boolean);
    if (!list.length) { toast('这一层没有可刷新的 Wind 绑定', H); return Promise.resolve(null); }
    toast('正在刷新 ' + list.length + ' 个 Wind 绑定…', H);
    return hRunBinds(H, list).then(function (j) {
      var bad = (j.tableBinds || []).filter(function (r) { return !r.ok; });
      if (bad.length) {
        toast('已刷新 ' + (j.changed || 0) + ' 处，但 ' + bad.length + ' 个整表失败已保留旧数据：' + (bad[0].error || ''), H);
      } else {
        toast('已刷新 ' + (j.changed || 0) + ' 处 Wind 数据', H);
      }
      return j;
    }).catch(function (e) {
      toast('刷新失败：' + ((e && e.message) || e), H);
      return null;
    });
  }

  window.PushBind = {
    open: open,
    openTable: openTable,
    close: close,
    renderPanel: renderPanel,
    attachSpanPicker: attachSpanPicker,
    hideSelbar: hideSelbar,
    refresh: refresh
  };
})();
