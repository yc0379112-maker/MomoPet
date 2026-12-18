/* 推产品里就地编辑「自由版式」组件。
   一块自由版式插进楼层之后就是它自己的一份，改这里只影响这一块，
   不会动组件库里的母版，也不动别的楼层里的同名块。
   编辑器复用 free-replica.js 的同一套内核，所见即所得。
   右侧是真正的「图表数据」面板：改数字调 setChart 重画扇区 / 柱子 / 标签，
   不是只改标签上的字。 */
(function () {
  var openState = null;

  function el(tag, cls) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    return n;
  }

  function btn(label, cls, fn) {
    var b = el('button', 'psfe-btn' + (cls ? ' ' + cls : ''));
    b.type = 'button';
    b.textContent = label;
    if (fn) b.addEventListener('click', fn);
    return b;
  }

  function close() {
    var st = openState;
    if (!st) return;
    openState = null;
    try { if (st.ctl && !st.ctl.dead) st.ctl.destroy(); } catch (e) { /* 已销毁 */ }
    if (st.mask && st.mask.parentNode) st.mask.parentNode.removeChild(st.mask);
    document.removeEventListener('keydown', st.onKey, true);
  }

  function toast(msg) {
    if (window.UI && UI.toast) return UI.toast(msg);
    var b = el('div', 'psfe-toast');
    b.textContent = msg;
    document.body.appendChild(b);
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 2200);
  }

  var TYPES = [
    ['bar', '柱状图'],
    ['line', '折线图'],
    ['area', '面积图'],
    ['hbar', '条形图（横向）'],
    ['pie', '饼图'],
    ['doughnut', '环形图'],
    ['rose', '玫瑰图'],
    ['treemap', '矩形树图'],
    ['funnel', '漏斗图'],
    ['radar', '雷达图'],
    ['gauge', '仪表盘']
  ];

  /* 饼 / 环形 / 玫瑰共用饼图 series；漏斗 / 树图 / 仪表盘也只有一个系列 */
  function isPieLike(t) { return t === 'pie' || t === 'doughnut' || t === 'rose'; }
  function isSingleSeries(t) { return isPieLike(t) || t === 'funnel' || t === 'treemap' || t === 'gauge'; }

  function typeName(t) {
    for (var i = 0; i < TYPES.length; i += 1) if (TYPES[i][0] === t) return TYPES[i][1];
    return '图表';
  }

  /* ------------- 右侧面板：选中图表时出现真正的数据表 ------------- */

  function buildSide(panel, st) {
    var box = el('div', 'psfe-side-in');
    panel.appendChild(box);

    function chartsOf() {
      var out = [];
      var list = st.ctl.list ? st.ctl.list() : [];
      list.forEach(function (it) {
        if (!it.chart) return;
        var d = st.ctl.getChart(it.id);
        if (d) out.push({ id: it.id, d: d });
      });
      return out;
    }

    function head(txt, sub) {
      var h = el('div', 'psfe-side-head');
      h.appendChild(el('b', null, txt));
      if (sub) h.appendChild(el('span', 'psfe-side-sub', sub));
      box.appendChild(h);
      return h;
    }

    /* 没有选中图表：列出本版式的图表 + 操作提示 */
    function renderIdle() {
      box.innerHTML = '';
      head('图表数据', '选中画布上的图表，或点下面的条目');
      var cs = chartsOf();
      if (!cs.length) {
        box.appendChild(el('div', 'psfe-side-hint',
          '这一块里没有可编辑的数据图表。画布上的文字和元素可以直接拖动、双击改字；要加减元素请回「组件创造 → 图片复刻」。'));
        return;
      }
      var list = el('div', 'psfe-chart-list');
      cs.forEach(function (c, i) {
        var row = el('button', 'psfe-chart-item');
        row.type = 'button';
        var nm = c.d.title || (typeName(c.d.chartType) + ' ' + (i + 1));
        row.appendChild(el('b', null, nm));
        row.appendChild(el('span', null, c.d.categories.length + ' 项 · ' + typeName(c.d.chartType)));
        row.addEventListener('click', function () {
          st.ctl.select(c.id);
          render(c.id);
        });
        list.appendChild(row);
      });
      box.appendChild(list);
      box.appendChild(el('div', 'psfe-side-hint',
        '提示：直接改标签上的百分比只是改字，图和数会对不上。要改数点这里，扇区、百分比、引导线会一起重算。'));
    }

    /* 选中任何元素都先给「属性」面板 —— 文字能改字号 / 字重 / 颜色 / 对齐 / 字体，
       图形能改填充 / 圆角 / 描边，所有元素都能改位置尺寸、复制、删除、调层级。
       选中的是图表时，再在下面接「图表数据」面板。
       以前这里只有图表数据面板，选中文字时代码直接走 renderIdle()，
       所以「文字只能拖、不能改字体」—— 这是推产品编辑器最大的缺口。 */
    function render(id) {
      var sel = id || st.ctl.sel || null;
      var p = null;
      try { p = sel ? st.ctl.getProps(sel) : null; } catch (e) { p = null; }
      var chart = null;
      var chartId = null;
      if (sel) {
        try { chart = st.ctl.getChart(sel); } catch (e2) { chart = null; }
        if (chart) chartId = sel;
      }
      if (!p && !chart) { renderIdle(); return; }
      if (p) renderProps(p);
      /* 饼 / 环形 / 玫瑰才有可单独编辑的标签 */
      if (chart && isPieLike(chart.chartType)) renderLabels(chartId);
      if (chart) renderChart(chartId, chart);
    }

    /* ---------- 属性面板：位置尺寸 + 文字样式 + 填充描边 + 复制删除 ---------- */
    function renderProps(p) {
      box.innerHTML = '';
      var kind = p.textNode ? '文字' : (p.chart ? '图表' : (p.svg ? '图形' : '色块 / 容器'));
      head('属性', kind + (p.key ? ' · ' + p.key : ''));

      function stopKey(e) { e.stopPropagation(); }
      /* 面板自己发起的改动：标记一下，别让 change 监听把面板整体重画 ——
         那样正在输入的框会失焦、光标跳走（就是「画面一跳一跳」的来源）。 */
      function patch(obj) {
        st.selfChange = true;
        try { st.ctl.setProps(p.id, obj); } catch (e) { /* 元素已被删掉 */ }
        st.selfChange = false;
      }

      /* 位置尺寸 */
      var grid = el('div', 'psfe-grid');
      function numCell(label, key, min, max, step) {
        var wrap = el('label', 'psfe-cell');
        wrap.appendChild(el('span', null, label));
        var inp = document.createElement('input');
        inp.type = 'number';
        if (min != null) inp.min = String(min);
        if (max != null) inp.max = String(max);
        inp.step = String(step || 1);
        var raw = p[key];
        inp.value = isFinite(raw) ? String(Math.round(raw * 100) / 100) : '';
        inp.addEventListener('change', function () {
          var v = parseFloat(inp.value);
          if (!isFinite(v)) { inp.value = isFinite(raw) ? String(Math.round(raw * 100) / 100) : ''; return; }
          var o = {};
          o[key] = v;
          patch(o);
        });
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') inp.blur(); stopKey(e); });
        wrap.appendChild(inp);
        grid.appendChild(wrap);
      }
      numCell('X', 'x');
      numCell('Y', 'y');
      numCell('宽', 'w', 8);
      if (!p.textNode) numCell('高', 'h', 8);
      box.appendChild(grid);

      /* 文字内容 + 样式 */
      if (p.textNode) {
        var ta = document.createElement('textarea');
        ta.className = 'psfe-ta';
        ta.rows = 2;
        ta.value = p.text || '';
        ta.addEventListener('change', function () { patch({ text: ta.value }); });
        ta.addEventListener('keydown', stopKey);
        var tr = el('label', 'psfe-row psfe-row-ta');
        tr.appendChild(el('span', null, '文字'));
        tr.appendChild(ta);
        box.appendChild(tr);

        var fs = document.createElement('input');
        fs.type = 'number';
        fs.min = '6';
        fs.max = '600';
        fs.value = String(Math.round(p.fontSize) || 16);
        fs.addEventListener('change', function () {
          var v = parseFloat(fs.value);
          if (isFinite(v)) patch({ fontSize: v });
        });
        fs.addEventListener('keydown', function (e) { if (e.key === 'Enter') fs.blur(); stopKey(e); });
        var fsRow = el('label', 'psfe-row');
        fsRow.appendChild(el('span', null, '字号'));
        fsRow.appendChild(fs);
        box.appendChild(fsRow);

        function selRow(label, key, opts) {
          var row = el('label', 'psfe-row');
          row.appendChild(el('span', null, label));
          var s2 = document.createElement('select');
          opts.forEach(function (t) {
            var o = document.createElement('option');
            o.value = t[0];
            o.textContent = t[1];
            if (String(p[key] || '') === t[0] ||
                (t[0] === 'left' && String(p[key] || '') === 'start')) o.selected = true;
            s2.appendChild(o);
          });
          s2.addEventListener('change', function () {
            var o = {};
            o[key] = s2.value;
            patch(o);
          });
          s2.addEventListener('keydown', stopKey);
          row.appendChild(s2);
          box.appendChild(row);
        }
        selRow('字重', 'fontWeight', [
          ['300', '细 300'], ['400', '常规 400'], ['500', '中等 500'],
          ['600', '半粗 600'], ['700', '粗 700'], ['800', '特粗 800']
        ]);
        selRow('对齐', 'align', [['left', '左对齐'], ['center', '居中'], ['right', '右对齐']]);
        selRow('字体', 'fontFamily', [
          ['"PingFang SC","Microsoft YaHei",sans-serif', '苹方 / 微软雅黑'],
          ['"DIN Alternate","Arial Narrow",Arial,sans-serif', 'DIN（数字）'],
          ['Georgia,"Songti SC","SimSun",serif', '衬线']
        ]);
      }

      /* 颜色：文字色 / 填充色 / 描边 */
      function colorRow(label, key, value) {
        var row = el('label', 'psfe-row');
        row.appendChild(el('span', null, label));
        var wrap = el('div', 'psfe-color');
        var ip = document.createElement('input');
        ip.type = 'color';
        var hex = normHex(value);
        ip.value = hex || '#000000';
        var tx = document.createElement('input');
        tx.type = 'text';
        tx.value = hex || '';
        tx.placeholder = '#RRGGBB';
        function apply(v) {
          var h = normHex(v);
          if (!h) { tx.value = hex || ''; return; }
          ip.value = h;
          tx.value = h;
          var o = {};
          o[key] = h;
          patch(o);
        }
        ip.addEventListener('change', function () { apply(ip.value); });
        tx.addEventListener('change', function () { apply(tx.value); });
        ip.addEventListener('keydown', stopKey);
        tx.addEventListener('keydown', function (e) { if (e.key === 'Enter') tx.blur(); stopKey(e); });
        wrap.appendChild(ip);
        wrap.appendChild(tx);
        row.appendChild(wrap);
        box.appendChild(row);
      }
      if (p.textNode) colorRow('文字色', 'color', p.color);
      colorRow(p.svg || p.fillInShape ? '填充色' : '底色', 'bg', p.bg);
      if (p.svg && !p.textNode) colorRow('描边', 'stroke', p.stroke);

      /* 圆角 / 描边宽 */
      function pxRow(label, key, raw, min, max) {
        var row = el('label', 'psfe-row');
        row.appendChild(el('span', null, label));
        var inp = document.createElement('input');
        inp.type = 'number';
        inp.min = String(min);
        inp.max = String(max);
        inp.step = '0.5';
        inp.value = String(parseFloat(raw) || 0);
        inp.addEventListener('change', function () {
          var v = parseFloat(inp.value) || 0;
          var o = {};
          o[key] = v + 'px';
          patch(o);
        });
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') inp.blur(); stopKey(e); });
        row.appendChild(inp);
        box.appendChild(row);
      }
      if (!p.svg && !p.textNode) pxRow('圆角', 'radius', p.radius, 0, 200);
      if (p.svg && !p.textNode) pxRow('描边宽', 'strokeWidth', p.strokeWidth, 0, 40);

      /* 复制 / 层级 / 删除 */
      var ops = el('div', 'psfe-table-acts');
      ops.appendChild(btn('复制', 'psfe-mini', function () {
        var nid = null;
        try { nid = st.ctl.duplicate(p.id); } catch (e) { nid = null; }
        if (nid) st.ctl.select(nid);
      }));
      ops.appendChild(btn('上移一层', 'psfe-mini', function () {
        try { st.ctl.order(p.id, -1); } catch (e) { /* 忽略 */ }
      }));
      ops.appendChild(btn('下移一层', 'psfe-mini', function () {
        try { st.ctl.order(p.id, 1); } catch (e) { /* 忽略 */ }
      }));
      ops.appendChild(btn('删除', 'psfe-mini danger', function () {
        try { st.ctl.remove(p.id); } catch (e) { /* 忽略 */ }
        render(null);
      }));
      box.appendChild(ops);

      if (!p.chart) {
        box.appendChild(el('div', 'psfe-side-hint',
          '画布上可以直接拖动、双击改字；这里改的是样式。位置尺寸填数字更精确。'));
      }
    }

    /* 把任意颜色写法归一成 #RRGGBB；认不出来返回 null */
    function normHex(v) {
      var s = String(v == null ? '' : v).trim();
      if (!s) return null;
      var m6 = /^#?([0-9a-f]{6})$/i.exec(s);
      if (m6) return '#' + m6[1].toLowerCase();
      var m3 = /^#?([0-9a-f]{3})$/i.exec(s);
      if (m3) return '#' + m3[1].split('').map(function (c) { return c + c; }).join('').toLowerCase();
      var rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
      if (rgb) {
        return '#' + [rgb[1], rgb[2], rgb[3]].map(function (n) {
          return ('0' + Math.max(0, Math.min(255, parseInt(n, 10))).toString(16)).slice(-2);
        }).join('');
      }
      return null;
    }

    /* ---------- 标签面板：点中一个标签，只改这一个（Excel 式） ----------
       标签是引擎画在 SVG 里的，不是 DOM 单元，所以没有「属性」面板可走。
       内核按「图表 id + 数据项序号」定位一个标签，样式存在 data-chart-lbstyle。 */
    function renderLabels(id) {
      var labels = [];
      try { labels = st.ctl.listLabels(id) || []; } catch (e) { labels = []; }
      if (!labels.length) return;

      var sep = el('div', 'psfe-style');
      sep.appendChild(el('div', 'psfe-style-head', '标签（点画布上的标签选中，可拖动）'));
      box.appendChild(sep);

      var sel = st.ctl.labelSel && st.ctl.labelSel.id === id ? st.ctl.labelSel.index : -1;

      /* 标签清单：点一行等于在画布上点中那个标签 */
      var list = el('div', 'psfe-chart-list');
      labels.forEach(function (L) {
        var row = el('button', 'psfe-chart-item' + (L.index === sel ? ' is-on' : ''));
        row.type = 'button';
        row.appendChild(el('b', null, L.name || ('标签 ' + (L.index + 1))));
        var tag = L.custom ? ' · 已单独调过' : '';
        row.appendChild(el('span', null, L.text.pct + ' · ' + L.size + 'px' + tag));
        row.addEventListener('click', function () {
          st.ctl.labelSel = { id: id, index: L.index };
          render(id);
        });
        list.appendChild(row);
      });
      box.appendChild(list);

      if (sel < 0) {
        box.appendChild(el('div', 'psfe-side-hint',
          '点上面一行（或直接点画布上的标签）选中一个标签，就能单独改它的字号 / 颜色 / 加粗；选中后也可以直接拖动它的位置。'));
        return;
      }

      var cur = labels[sel];
      if (!cur) return;

      function patchLabel(o) {
        st.selfChange = true;
        try { st.ctl.setLabelStyle(id, cur.index, o); } catch (e) { /* 图表已被删掉 */ }
        st.selfChange = false;
      }

      var head2 = el('div', 'psfe-side-sub');
      head2.textContent = '正在编辑：' + (cur.name || ('标签 ' + (cur.index + 1)));
      box.appendChild(head2);

      /* 字号 */
      var fsRow = el('label', 'psfe-row');
      fsRow.appendChild(el('span', null, '字号'));
      var fs = document.createElement('input');
      fs.type = 'number';
      fs.min = '6';
      fs.max = '72';
      fs.value = String(Math.round(cur.size) || 11);
      fs.addEventListener('change', function () {
        var v = parseFloat(fs.value);
        if (isFinite(v)) patchLabel({ size: Math.max(6, Math.min(72, v)) });
      });
      fs.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') fs.blur();
        e.stopPropagation();
      });
      fsRow.appendChild(fs);
      box.appendChild(fsRow);

      /* 字重 */
      var wRow = el('label', 'psfe-row');
      wRow.appendChild(el('span', null, '字重'));
      var ws = document.createElement('select');
      [['400', '常规'], ['500', '中等'], ['600', '半粗'], ['700', '粗']].forEach(function (t) {
        var o = document.createElement('option');
        o.value = t[0];
        o.textContent = t[1];
        if (String(cur.weight || '400') === t[0]) o.selected = true;
        ws.appendChild(o);
      });
      ws.addEventListener('change', function () { patchLabel({ weight: ws.value }); });
      ws.addEventListener('keydown', function (e) { e.stopPropagation(); });
      wRow.appendChild(ws);
      box.appendChild(wRow);

      /* 颜色 */
      var cRow = el('label', 'psfe-row');
      cRow.appendChild(el('span', null, '颜色'));
      var cwrap = el('div', 'psfe-color');
      var cip = document.createElement('input');
      cip.type = 'color';
      var hex = normHex(cur.color) || '#44506a';
      cip.value = hex;
      var ctx = document.createElement('input');
      ctx.type = 'text';
      ctx.value = hex;
      ctx.placeholder = '#RRGGBB';
      function applyColor(v) {
        var hh = normHex(v);
        if (!hh) { ctx.value = hex; return; }
        cip.value = hh;
        ctx.value = hh;
        patchLabel({ color: hh });
      }
      cip.addEventListener('input', function () { applyColor(cip.value); });
      ctx.addEventListener('change', function () { applyColor(ctx.value); });
      ctx.addEventListener('keydown', function (e) { e.stopPropagation(); });
      cwrap.appendChild(cip);
      cwrap.appendChild(ctx);
      cRow.appendChild(cwrap);
      box.appendChild(cRow);

      var acts = el('div', 'psfe-table-acts');
      acts.appendChild(btn('这个标签恢复默认', 'psfe-mini', function () {
        patchLabel({ size: null, color: null, weight: null });
        render(id);
      }));
      box.appendChild(acts);

      box.appendChild(el('div', 'psfe-side-hint',
        '在画布上直接拖这个标签可以改位置；拖完的位置会记住，改数据后标签仍跟着自己的扇区。'));
    }

    function renderChart(id, src) {
      /* 属性面板已经在上面渲染过了：这里往同一个 box 追加「图表数据」段，
         靠一个分隔块把两段隔开（不再清空 box，否则属性面板会被抹掉）。 */
      var sep = el('div', 'psfe-style');
      sep.appendChild(el('div', 'psfe-style-head', '图表数据（改数字即时重画）'));
      box.appendChild(sep);
      var d = {
        chartType: src.chartType,
        title: src.title,
        unit: src.unit,
        categories: src.categories.slice(),
        series: src.series.map(function (s) {
          var one = { name: s.name, values: s.values.slice(), color: s.color };
          if (s.colors && s.colors.length) one.colors = s.colors.slice();
          return one;
        })
      };
      if (!d.categories.length) d.categories = ['分类 1', '分类 2'];
      if (!d.series.length) d.series = [{ name: '数值', values: [0, 0], color: '' }];
      d.series.forEach(function (s) {
        while (s.values.length < d.categories.length) s.values.push(0);
        if (s.values.length > d.categories.length) s.values.length = d.categories.length;
      });

      /* 「完成」只收掉图表数据段，属性面板留着 —— 用户可能只想取消改数、继续调样式 */
      var doneRow = el('div', 'psfe-table-acts');
      doneRow.appendChild(btn('收起图表数据', 'psfe-mini', function () {
        st.ctl.select(null);
        render(null);
      }));
      box.appendChild(doneRow);

      /* 类型 */
      var typeRow = el('label', 'psfe-row');
      typeRow.appendChild(el('span', null, '类型'));
      var sel = document.createElement('select');
      TYPES.forEach(function (t) {
        var o = document.createElement('option');
        o.value = t[0];
        o.textContent = t[1];
        if (d.chartType === t[0]) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        d.chartType = sel.value;
        apply();
        render(id);
      });
      typeRow.appendChild(sel);
      box.appendChild(typeRow);

      /* 标题 */
      var titleRow = el('label', 'psfe-row');
      titleRow.appendChild(el('span', null, '标题'));
      var tin = document.createElement('input');
      tin.type = 'text';
      tin.value = d.title || '';
      tin.placeholder = '可留空';
      tin.addEventListener('input', function () { d.title = tin.value; apply(true); });
      tin.addEventListener('change', function () { apply(); });
      titleRow.appendChild(tin);
      box.appendChild(titleRow);

      /* 单位 */
      var unitRow = el('label', 'psfe-row');
      unitRow.appendChild(el('span', null, '单位'));
      var uin = document.createElement('input');
      uin.type = 'text';
      uin.value = d.unit || '';
      uin.placeholder = '亿元 / %';
      uin.addEventListener('input', function () { d.unit = uin.value; apply(true); });
      uin.addEventListener('change', function () { apply(); });
      unitRow.appendChild(uin);
      box.appendChild(unitRow);

      /* 数据表：分类 + 各系列数值 */
      var pie = isSingleSeries(d.chartType);
      var cols = pie ? 1 : d.series.length;
      var tmpl = 'minmax(0,1.4fr) ' + (pie ? 'minmax(0,1fr)' : new Array(cols).fill('minmax(0,1fr)').join(' ')) + ' 26px';
      var table = el('div', 'psfe-table');
      var headRow = el('div', 'psfe-tr psfe-th');
      headRow.style.gridTemplateColumns = tmpl;
      headRow.appendChild(el('span', null, '分类'));
      for (var ci = 0; ci < cols; ci += 1) {
        var nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.value = d.series[ci].name || ('系列 ' + (ci + 1));
        nameInp.title = '系列名';
        nameInp.addEventListener('input', function (k, inp) {
          return function () { d.series[k].name = inp.value; apply(true); };
        }(ci, nameInp));
        nameInp.addEventListener('change', function () { apply(); });
        headRow.appendChild(nameInp);
      }
      headRow.appendChild(el('span', null, ''));
      table.appendChild(headRow);

      d.categories.forEach(function (cat, ri) {
        var tr = el('div', 'psfe-tr');
        tr.style.gridTemplateColumns = tmpl;
        var catIn = document.createElement('input');
        catIn.type = 'text';
        catIn.value = cat;
        catIn.addEventListener('input', function () { d.categories[ri] = catIn.value; apply(true); });
        catIn.addEventListener('change', function () { apply(); });
        tr.appendChild(catIn);
        for (var si = 0; si < cols; si += 1) {
          var vin = document.createElement('input');
          vin.type = 'text';
          vin.inputMode = 'decimal';
          vin.value = String(d.series[si].values[ri] == null ? '' : d.series[si].values[ri]);
          vin.addEventListener('input', function (r2, s2) {
            return function () {
              var v = parseFloat(String(vin.value).replace(/[,%\s]/g, ''));
              d.series[s2].values[r2] = isFinite(v) ? v : 0;
              apply(true);
            };
          }(ri, si));
          vin.addEventListener('change', function () { apply(); });
          tr.appendChild(vin);
        }
        var del = el('button', 'psfe-del', '×');
        del.type = 'button';
        del.title = '删掉这一行';
        del.hidden = d.categories.length <= 2;
        del.addEventListener('click', function () {
          if (d.categories.length <= 2) { toast('至少留两行'); return; }
          d.categories.splice(ri, 1);
          d.series.forEach(function (s) { s.values.splice(ri, 1); });
          apply();
          render(id);
        });
        tr.appendChild(del);
        table.appendChild(tr);
      });
      box.appendChild(table);

      var acts = el('div', 'psfe-table-acts');
      acts.appendChild(btn('加一行', 'psfe-mini', function () {
        d.categories.push('分类 ' + (d.categories.length + 1));
        d.series.forEach(function (s) { s.values.push(0); });
        apply();
        render(id);
      }));
      if (!pie && d.series.length < 3) {
        acts.appendChild(btn('加一个系列', 'psfe-mini', function () {
          d.series.push({
            name: '系列 ' + (d.series.length + 1),
            values: d.categories.map(function () { return 0; }),
            color: ''
          });
          apply();
          render(id);
        }));
      }
      if (!pie && d.series.length > 1) {
        acts.appendChild(btn('删掉最后一个系列', 'psfe-mini', function () {
          d.series.pop();
          apply();
          render(id);
        }));
      }
      box.appendChild(acts);

      /* 样式：让复刻出来的图表能贴近原图（圆角 / 缝宽 / 渐变 / 投影 / 标签位置） */
      var sty = src.style || {};
      var styBox = el('div', 'psfe-style');
      styBox.appendChild(el('div', 'psfe-style-head', '样式（贴近原图用）'));
      function numRow(label, key, ph, min, max) {
        var row = el('label', 'psfe-row');
        row.appendChild(el('span', null, label));
        var inp = document.createElement('input');
        inp.type = 'number';
        inp.value = sty[key] == null ? '' : sty[key];
        inp.placeholder = ph;
        if (min != null) inp.min = String(min);
        if (max != null) inp.max = String(max);
        inp.addEventListener('input', function () {
          var v = inp.value.trim();
          sty[key] = v === '' ? null : Number(v);
          apply(true);
        });
        inp.addEventListener('change', function () { apply(); });
        row.appendChild(inp);
        styBox.appendChild(row);
      }
      function selRow(label, key, opts) {
        var row = el('label', 'psfe-row');
        row.appendChild(el('span', null, label));
        var s2 = document.createElement('select');
        opts.forEach(function (t) {
          var o = document.createElement('option');
          o.value = t[0];
          o.textContent = t[1];
          if (String(sty[key] || '') === t[0]) o.selected = true;
          s2.appendChild(o);
        });
        s2.addEventListener('change', function () {
          sty[key] = s2.value;
          apply();
          render(id);
        });
        row.appendChild(s2);
        styBox.appendChild(row);
      }
      if (isPieLike(d.chartType)) {
        numRow('扇段圆角', 'radius', '默认 6', 0, 40);
        numRow('扇段缝宽', 'gap', '默认 2', 0, 20);
        selRow('渐变', 'grad', [['', '无'], ['linear', '线性'], ['radial', '径向']]);
        numRow('投影模糊', 'shadow', '0 = 关', 0, 40);
        selRow('标签位置', 'labelPos', [['', '环外（默认）'], ['inside', '环内']]);
        numRow('标签字号', 'labelSize', '自动', 6, 40);
        if (d.chartType === 'doughnut') numRow('内径占比', 'inner', '默认 0.68', 0.1, 0.9);
      } else {
        numRow('圆角', 'radius', '默认 4', 0, 40);
        numRow('投影模糊', 'shadow', '0 = 关', 0, 40);
      }
      box.appendChild(styBox);
      d.style = sty;

      var moved = 0;
      try { moved = st.ctl.countMovedLabels(id); } catch (e) { moved = 0; }
      if (moved) {
        box.appendChild(btn('恢复自动排布（' + moved + ' 个已手调）', 'psfe-mini wide', function () {
          st.ctl.resetChartLabels(id);
          render(id);
        }));
      }
      box.appendChild(el('div', 'psfe-side-hint', isPieLike(d.chartType)
        ? '饼 / 环形 / 玫瑰的百分比由数值自动算，改数就换图；标签由引擎自动避让，拖过的会记住相对位置。'
        : '柱高按数值重算；图例和坐标轴会跟着变。'));

      function apply(silent) {
        /* 面板自己发起的改动：标记一下，别让 change 监听把面板整体重画，
           否则正在输入的数字框会失焦、光标跳走。 */
        st.selfChange = true;
        try {
          st.ctl.setChart(id, d, silent ? { silent: true, noUndo: true } : undefined);
        } catch (e) { /* 图表已被删掉 */ }
        st.selfChange = false;
      }
    }

    st.renderSide = function (id) { render(id); };
    st.sideBox = box;
    render(null);
  }

  /* block: 推产品文档里的块对象；done(content) 由调用方写回并重绘 */
  function open(block, done) {
    if (!block || block.tpl !== 'free-html') return false;
    if (!window.FreeReplica || typeof window.FreeReplica.mount !== 'function') {
      toast('编辑器还没加载完，稍等一下再点');
      return false;
    }
    if (openState) close();

    var content = block.content || {};
    var html = String(content.html || '');
    if (!html) { toast('这个组件还没有内容'); return false; }

    var mask = el('div', 'psfe-mask');
    var panel = el('div', 'psfe-panel');

    var head = el('div', 'psfe-head');
    var title = el('div', 'psfe-title');
    title.textContent = '编辑这个组件';
    head.appendChild(title);
    var sub = el('span', 'psfe-sub');
    sub.textContent = '只改这一块 · 不会影响组件库里的母版，也不影响别处';
    head.appendChild(sub);

    var tools = el('div', 'psfe-tools');
    var undoBtn = btn('撤销', '', function () { if (openState) openState.ctl.undo(); });
    var redoBtn = btn('重做', '', function () { if (openState) openState.ctl.redo(); });
    var resetBtn = btn('标签归位', '', function () {
      var st = openState;
      if (!st) return;
      var n = 0;
      try {
        var ids = Object.keys(st.ctl.byId || {});
        ids.forEach(function (id) {
          if (st.ctl.byId[id] && st.ctl.byId[id].getAttribute('data-chart-type')) {
            n += st.ctl.resetChartLabels(id) || 0;
          }
        });
      } catch (e) { n = 0; }
      if (st.renderSide) st.renderSide(st.ctl.sel);
      toast(n ? ('已把 ' + n + ' 个标签放回自动位置') : '没有手动摆过的标签');
    });
    tools.appendChild(undoBtn);
    tools.appendChild(redoBtn);
    tools.appendChild(resetBtn);
    head.appendChild(tools);

    var tail = el('div', 'psfe-tail');
    tail.appendChild(btn('取消', '', function () { close(); }));
    var saveBtn = btn('保存', 'primary', function () {
      var st = openState;
      if (!st) return;
      var out = null;
      try { out = st.ctl.toHtml(); } catch (e) { out = null; }
      if (!out || !out.html) { toast('保存失败：拿不到编辑结果'); return; }
      var next = {};
      next.html = out.html;
      next.w = out.w || content.w || 1080;
      next.h = out.h || content.h || 240;
      if (content.compId) next.compId = content.compId;
      if (content.name) next.name = content.name;
      try { if (typeof done === 'function') done(next); } catch (e2) { /* 由调用方兜底 */ }
      toast('已更新这个组件');
      close();
    });
    tail.appendChild(saveBtn);
    head.appendChild(tail);
    panel.appendChild(head);

    var body = el('div', 'psfe-body');
    var host = el('div', 'psfe-host');
    var side = el('aside', 'psfe-side');
    body.appendChild(host);
    body.appendChild(side);
    panel.appendChild(body);
    mask.appendChild(panel);
    document.body.appendChild(mask);

    var st = { mask: mask, ctl: null, onKey: null, renderSide: null, sideBox: null };
    openState = st;
    st.onKey = function (e) {
      if (!openState) return;
      /* Ctrl/⌘+Z 交给内核自己的撤销栈，别让浏览器撤销把整个页面退回去 */
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) openState.ctl.redo(); else openState.ctl.undo();
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
        e.preventDefault();
        saveBtn.click();
      }
    };
    document.addEventListener('keydown', st.onKey, true);

    var maxW = Math.max(360, Math.min(1120, (host.clientWidth || 900) - 32));
    var ctl = window.FreeReplica.mount(host, html, { width: Number(content.w) || 1080, maxWidth: maxW });
    st.ctl = ctl;
    buildSide(side, st);
    ctl.on('select', function (id) {
      if (!openState || openState.ctl !== ctl) return;
      /* 选中别的东西时，标签选中态要清掉，否则右栏还停在上一块的标签上 */
      if (!id || (ctl.labelSel && ctl.labelSel.id !== id)) ctl.labelSel = null;
      if (st.renderSide) st.renderSide(id || null);
    });
    /* 点中 / 拖完一个标签：右栏切到「标签」段，可以接着改它的字号 */
    ctl.on('labelselect', function (info) {
      if (!openState || openState.ctl !== ctl) return;
      if (!st.renderSide) return;
      st.renderSide(info ? info.id : (ctl.sel || null));
    });
    ctl.on('chartfocus', function (id) {
      if (!openState || openState.ctl !== ctl) return;
      if (st.renderSide) st.renderSide(id || null);
    });
    /* 撤销 / 重做 / 改完数据后，右栏要跟着回到真实数值，否则面板显示的是旧数。
       注意：改数 / 改样式时面板会整体重画，正在输入的框会失焦 —— 这就是
       「输入时画面一跳一跳」的来源。这里跳过「面板自己发起的改动」，
       只有撤销 / 重做 / 画布上直接操作造成的变更才重画面板。 */
    ctl.on('change', function (ev) {
      if (!openState || openState.ctl !== ctl) return;
      if (ev && ev.type === 'start') return;
      if (st.selfChange) return;
      var id = ctl.sel;
      if (!id || !st.renderSide) return;
      if (!ctl.getChart(id)) return;
      st.renderSide(id);
    });
    ctl.ready.then(function () {
      if (!openState || openState.ctl !== ctl) return;
      ctl.startEdit();
      try { ctl.fit(); } catch (e) { /* 尺寸测量失败不影响编辑 */ }
      if (st.renderSide) st.renderSide(ctl.sel || null);
    });
    return true;
  }

  window.PushFreeEdit = {
    open: open,
    close: close,
    /* 供外部（测试 / 其他面板）拿到当前正在编辑的内核实例 */
    active: function () { return openState ? openState.ctl : null; }
  };
})();
