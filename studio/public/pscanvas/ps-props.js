/* ps-props.js — 属性面板 / 图层操作 / AI 回调桥接 */
(function () {
  const C = window.PSCore;
  const R = window.PSRender;
  const Ap = window.PSApp;
  const S = Ap.S;
  const $ = Ap.$;
  const esc = Ap.escapeHtml;

  function row(label, inner) {
    return '<div class="ps-row"><label>' + label + '</label>' + inner + '</div>';
  }
  function opts(list, cur) {
    return list.map(function (it) {
      return '<option value="' + esc(it[0]) + '"' + (String(cur) === String(it[0]) ? ' selected' : '') + '>' + esc(it[1]) + '</option>';
    }).join('');
  }
  function nIn(prop, val, extra) {
    return '<input type="number" data-prop="' + prop + '" data-kind="num" value="' + numOut(val) + '"' + (extra ? ' ' + extra : '') + '>';
  }
  function numOut(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 1000) / 1000;
  }
  function getPath(o, path) {
    const parts = String(path).split('.');
    let t = o;
    for (let i = 0; i < parts.length; i++) {
      if (t == null) return undefined;
      t = t[parts[i]];
    }
    return t;
  }
  function setPath(o, path, v) {
    const parts = String(path).split('.');
    let t = o;
    for (let i = 0; i < parts.length - 1; i++) {
      if (t[parts[i]] == null || typeof t[parts[i]] !== 'object') t[parts[i]] = {};
      t = t[parts[i]];
    }
    t[parts[parts.length - 1]] = v;
  }

  /* ---------------- 平台缺字体提醒（PSFontWarn） ---------------- */
  function FW() { return window.PSFontWarn || null; }
  function fwMissing(l) {
    const F = FW();
    return (F && l && l.type === 'text') ? F.missingForLive(l) : [];
  }
  function fwNeedProp(prop) {
    if (prop === 'w' || prop === 'h' || prop === 'size' || prop === 'text') return true;
    return /^(align|color|bold|italic|letterSpacing|lineHeight|paragraphSpacing|vertical|autoFit|stroke\.|shadow\.|gradient\.)/.test(prop);
  }
  function fwBarHtml(items, kind) {
    if (!items || !items.length) return '';
    const names = items.map(function (it) { return '「' + (it.label || it.raw) + '」'; }).join('');
    const subs = [];
    items.forEach(function (it) {
      const sf = it.suggest || 'AlibabaPuHuiTi';
      const lbl = C.fontLabel ? C.fontLabel(sf) : sf;
      if (subs.indexOf(lbl) < 0) subs.push(lbl);
    });
    const tip = '缺失字体：' + items.map(function (it) {
      return (it.label || it.raw) + (it.raw && it.raw !== it.label ? ' (' + it.raw + ')' : '');
    }).join('、');
    return '<div class="ps-fw-bar" title="' + esc(tip) + '">' +
      '<div class="ps-fw-bar-txt"><span class="ps-fw-bar-ico" aria-hidden="true">!</span>' +
      '<span>平台缺少字体' + esc(names) + '，当前以「' + esc(subs.join(' / ')) + '」近似显示</span></div>' +
      '<button type="button" class="ps-btn sm" data-fw-act="convert" data-fw-kind="' + kind + '">转换字体…</button></div>';
  }
  function fwRestoreControl(el, l, prop) {
    try {
      const cur = prop.indexOf('.') > 0 ? getPath(l, prop) : l[prop];
      if (el.type === 'checkbox') el.checked = !!cur;
      else if (prop === 'w' || prop === 'h' || prop === 'size') el.value = numOut(cur);
      else if (el.type === 'color') el.value = cur || '#111827';
      else el.value = cur == null ? '' : cur;
    } catch (e) { /* ignore */ }
  }
  let fwPromptBusy = null;
  function fwConvertLive(l, choice) {
    const F = FW();
    if (!F) return;
    F.convertLayer(l, choice);
    if (l.psdSrc) releasePsdText(l);
  }
  function fwGuardProp(el, l, prop, miss, commit) {
    const F = FW();
    if (!F) return;
    if (fwPromptBusy && fwPromptBusy.layerId === l.id) {
      fwPromptBusy.commit = fwPromptBusy.commit || !!commit;
      return;
    }
    const token = { layerId: l.id, commit: !!commit };
    fwPromptBusy = token;
    F.prompt({ items: miss }).then(function (res) {
      if (fwPromptBusy === token) fwPromptBusy = null;
      if (!res || !res.ok) {
        fwRestoreControl(el, l, prop);
        el.__fwSkipChange = true;
        return;
      }
      F.convertLayer(l, res.choice);
      if (el && el.isConnected !== false) applyProp(el, !!token.commit);
      else { Ap.pushHistory(); Ap.rebuildProps(); Ap.scheduleRender(); Ap.markDirty(); return; }
      if (token.commit) {
        if (Ap.getSelected() === l && fwMissing(l).length === 0) Ap.rebuildProps();
      }
    });
  }

  const TYPE_LABEL = { text: '文字', shape: '形状', image: '图片', adjustment: '调整', group: '图层组' };
  const SHAPES = [
    ['rect', '矩形'], ['square', '正方形'], ['ellipse', '椭圆'], ['line', '直线'],
    ['arrow', '箭头'], ['triangle', '三角形'], ['diamond', '菱形'], ['star', '星形'],
  ];
  const ALIGNS = [['left', '左对齐'], ['center', '居中'], ['right', '右对齐'], ['justify', '两端对齐']];

  /* ---------------- 属性 HTML ---------------- */
  function docSection() {
    const doc = S.doc;
    const isTransparent = !doc.bg || doc.bg === 'transparent';
    let html = '<div class="ps-sec"><h4>画布</h4>' +
      '<div class="ps-grid2">' +
      '<div class="ps-field-row"><label>宽度</label><input type="number" data-scope="doc" data-prop="width" data-kind="num" value="' + doc.width + '"></div>' +
      '<div class="ps-field-row"><label>高度</label><input type="number" data-scope="doc" data-prop="height" data-kind="num" value="' + doc.height + '"></div>' +
      '</div>' +
      row('背景', '<input type="color" data-scope="doc" data-prop="bg" value="' + (isTransparent ? '#ffffff' : esc(doc.bg)) + '"' + (isTransparent ? ' disabled' : '') + '>' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px;margin-left:6px"><input type="checkbox" data-act="toggle-transparent"' + (isTransparent ? ' checked' : '') + '>透明</label>') +
      (doc.fidelity ? '<div class="ps-muted" style="margin-top:4px">PSD 保真底图：' + (doc.fidelity.enabled === false ? '已关闭' : '已启用') + '（' + (S.fx && S.fx.W ? S.fx.W + ' × ' + S.fx.H : '原稿') + '）</div>' : '') +
      '</div>';
    return html;
  }

  function commonSection(l) {
    const opacityPct = Math.round(Number.isFinite(Number(l.opacity)) ? Number(l.opacity) * 100 : 100);
    const canAlign = l.type !== 'group' && l.type !== 'adjustment';
    return '<div class="ps-sec"><h4>图层<span>' + (TYPE_LABEL[l.type] || l.type) + '</span></h4>' +
      row('名称', '<input type="text" data-prop="name" value="' + esc(l.name || '') + '">') +
      row('不透明度', '<input type="range" min="0" max="100" data-prop="opacity" data-kind="opacity" value="' + opacityPct + '"><span class="val">' + opacityPct + '%</span>') +
      row('混合模式', '<select data-prop="blend">' + opts(C.BLEND_LIST, l.blend || 'normal') + '</select>') +
      row('旋转', nIn('rotation', l.rotation || 0, 'step="1"') + '<span class="val" style="width:14px">°</span>') +
      '<div class="ps-row">' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px"><input type="checkbox" data-prop="visible" data-kind="bool"' + (l.visible === false ? '' : ' checked') + '>显示</label>' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px;margin-left:10px"><input type="checkbox" data-prop="clip" data-kind="bool"' + (l.clip ? ' checked' : '') + '>剪切蒙版</label>' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px;margin-left:10px"><input type="checkbox" data-prop="locked" data-kind="bool"' + (l.locked ? ' checked' : '') + '>锁定</label>' +
      '</div>' +
      '<div class="ps-btns" style="margin:6px 0">' +
        '<button class="ps-btn sm" data-act="up" title="上移一层">↑ 上移</button>' +
        '<button class="ps-btn sm" data-act="down" title="下移一层">↓ 下移</button>' +
        '<button class="ps-btn sm" data-act="top">置顶</button>' +
        '<button class="ps-btn sm" data-act="bottom">置底</button>' +
      '</div>' +
      '<div class="ps-btns" style="margin-bottom:6px">' +
        '<button class="ps-btn sm" data-act="duplicate">复制图层</button>' +
        '<button class="ps-btn sm danger" data-act="delete">删除</button>' +
        (l.type === 'group'
          ? '<button class="ps-btn sm" data-act="ungroup">取消编组</button>'
          : '<button class="ps-btn sm" data-act="group">编组</button>') +
      '</div>' +
      '<div class="ps-btns" style="margin-bottom:6px">' +
        '<button class="ps-btn sm" data-act="mask-brush">蒙版画笔</button>' +
        (l.mask ? '<button class="ps-btn sm danger" data-act="mask-clear">删除蒙版</button>' : '') +
      '</div>' +
      (canAlign
        ? '<div class="ps-row"><label>对齐画布</label><div class="ps-btns">' +
            '<button class="ps-btn sm" data-act="align" data-align="left" title="左对齐">⇤</button>' +
            '<button class="ps-btn sm" data-act="align" data-align="hcenter" title="水平居中">↔</button>' +
            '<button class="ps-btn sm" data-act="align" data-align="right" title="右对齐">⇥</button>' +
            '<button class="ps-btn sm" data-act="align" data-align="top" title="顶对齐">⤒</button>' +
            '<button class="ps-btn sm" data-act="align" data-align="vcenter" title="垂直居中">↕</button>' +
            '<button class="ps-btn sm" data-act="align" data-align="bottom" title="底对齐">⤓</button>' +
          '</div></div>'
        : '') +
      (l.mask ? '<div class="ps-muted" style="margin-top:4px">已附加图层蒙版：用蒙版画笔（B）在画布上涂抹显示/隐藏，按住 Alt 擦除。</div>' : '') +
      '</div>';
  }

  function textSection(l) {
    const st = l.stroke || { enabled: false, color: '#ffffff', width: 2 };
    const sh = l.shadow || { enabled: false, color: 'rgba(0,0,0,0.45)', blur: 8, x: 0, y: 4 };
    const gr = l.gradient || { enabled: false, c1: '#2f6fed', c2: '#8b5cf6', angle: 0 };
    const paras = String(l.text == null ? '' : l.text).split('\n');
    let paraHtml = '<div class="ps-para-list">';
    paras.forEach(function (ptext, pi) {
      const ps = (Array.isArray(l.paraStyle) && l.paraStyle[pi]) || {};
      paraHtml += '<div class="ps-para-row">' +
        '<textarea data-para-text="' + pi + '" rows="2">' + esc(ptext) + '</textarea>' +
        '<div class="ps-para-opts">' +
          '<input type="number" data-para-prop="size" data-pi="' + pi + '" placeholder="字号" value="' + (ps.size !== undefined ? ps.size : '') + '">' +
          '<input type="number" step="0.05" data-para-prop="lineHeight" data-pi="' + pi + '" placeholder="行高" value="' + (ps.lineHeight !== undefined ? ps.lineHeight : '') + '">' +
          '<input type="number" data-para-prop="letterSpacing" data-pi="' + pi + '" placeholder="字距" value="' + (ps.letterSpacing !== undefined ? ps.letterSpacing : '') + '">' +
          '<select data-para-prop="align" data-pi="' + pi + '">' +
            '<option value=""' + (!ps.align ? ' selected' : '') + '>继承</option>' +
            opts(ALIGNS, ps.align || '') +
          '</select>' +
          '<input type="color" data-para-prop="color" data-pi="' + pi + '" value="' + esc(ps.color || l.color || '#111827') + '" title="本段文字颜色">' +
          '<button class="ps-btn sm" data-act="para-reset" data-pi="' + pi + '" title="重置本段样式">↺</button>' +
        '</div></div>';
    });
    paraHtml += '</div>';

    const curFont = l.font || 'AlibabaPuHuiTi';
    let fontSel = opts(C.FONT_LIST, curFont);
    if (!C.FONT_LIST.some(function (f) { return f[0] === curFont; })) {
      const tag = (C.isFontAvailable && !C.isFontAvailable(curFont)) ? '（平台缺失）' : '';
      fontSel = '<option value="' + esc(curFont) + '" selected>' + esc(curFont + tag) + '</option>' + fontSel;
    }
    return '<div class="ps-sec"><h4>文字排版</h4>' +
      fwBarHtml(fwMissing(l), 'live') +
      row('文案', '<textarea data-prop="text" rows="4" style="flex:1;min-width:0;background:#13151a;border:1px solid #343946;border-radius:4px;padding:4px 6px;color:#e6e8ee;resize:vertical">' + esc(l.text || '') + '</textarea>') +
      row('字体', '<select data-prop="font">' + fontSel + '</select>') +
      row('字号', nIn('size', l.size, 'step="1" min="1"') + '<input type="color" data-prop="color" value="' + esc(l.color || '#111827') + '" title="文字颜色">') +
      '<div class="ps-row" style="flex-wrap:wrap">' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px"><input type="checkbox" data-prop="bold" data-kind="bool"' + (l.bold ? ' checked' : '') + '>加粗</label>' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px"><input type="checkbox" data-prop="italic" data-kind="bool"' + (l.italic ? ' checked' : '') + '>斜体</label>' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px"><input type="checkbox" data-prop="vertical" data-kind="bool"' + (l.vertical ? ' checked' : '') + '>竖排</label>' +
        '<label style="width:auto;display:flex;align-items:center;gap:4px"><input type="checkbox" data-prop="autoFit" data-kind="bool"' + (l.autoFit ? ' checked' : '') + '>自动适配</label>' +
      '</div>' +
      row('对齐', '<select data-prop="align">' + opts(ALIGNS, l.align || 'left') + '</select>') +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>字距</label>' + nIn('letterSpacing', l.letterSpacing || 0, 'step="0.5"') + '</div>' +
        '<div class="ps-field-row"><label>行距</label>' + nIn('lineHeight', l.lineHeight || 1.25, 'step="0.05"') + '</div>' +
      '</div>' +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>段距</label>' + nIn('paragraphSpacing', l.paragraphSpacing || 0, 'step="1"') + '</div>' +
        '<div class="ps-field-row"><label>宽</label>' + nIn('w', l.w, 'step="1" min="1"') + '</div>' +
      '</div>' +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>X</label>' + nIn('x', l.x, 'step="1"') + '</div>' +
        '<div class="ps-field-row"><label>Y</label>' + nIn('y', l.y, 'step="1"') + '</div>' +
      '</div>' +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>高</label>' + nIn('h', l.h, 'step="1" min="1"') + '</div>' +
        '<div class="ps-field-row"><label></label><span></span></div>' +
      '</div>' +
      '</div>' +
      '<div class="ps-sec"><h4>文字样式</h4>' +
        row('描边', '<input type="checkbox" data-prop="stroke.enabled" data-kind="bool"' + (st.enabled ? ' checked' : '') + '><input type="color" data-prop="stroke.color" value="' + esc(st.color || '#ffffff') + '">' +
          '<input type="number" data-prop="stroke.width" data-kind="num" step="0.5" min="0" value="' + numOut(st.width || 0) + '" style="width:56px" title="描边粗细">') +
        row('阴影', '<input type="checkbox" data-prop="shadow.enabled" data-kind="bool"' + (sh.enabled ? ' checked' : '') + '>' +
          '<input type="text" data-prop="shadow.color" value="' + esc(sh.color || 'rgba(0,0,0,0.45)') + '" style="width:96px" title="阴影颜色">') +
        '<div class="ps-grid2">' +
          '<div class="ps-field-row"><label>模糊</label>' + nIn('shadow.blur', sh.blur, 'step="1" min="0"') + '</div>' +
          '<div class="ps-field-row"><label>偏移 X</label>' + nIn('shadow.x', sh.x, 'step="1"') + '</div>' +
        '</div>' +
        '<div class="ps-grid2">' +
          '<div class="ps-field-row"><label>偏移 Y</label>' + nIn('shadow.y', sh.y, 'step="1"') + '</div>' +
          '<div class="ps-field-row"><label></label><span></span></div>' +
        '</div>' +
        row('渐变', '<input type="checkbox" data-prop="gradient.enabled" data-kind="bool"' + (gr.enabled ? ' checked' : '') + '>' +
          '<input type="color" data-prop="gradient.c1" value="' + esc(gr.c1 || '#2f6fed') + '">' +
          '<input type="color" data-prop="gradient.c2" value="' + esc(gr.c2 || '#8b5cf6') + '">' +
          '<input type="number" data-prop="gradient.angle" data-kind="num" step="1" value="' + numOut(gr.angle || 0) + '" style="width:52px" title="渐变角度">') +
      '</div>' +
      '<div class="ps-sec"><h4>多段落样式<span>' + paras.length + ' 段</span></h4>' + paraHtml +
        '<div class="ps-muted">每个段落可单独覆盖字号/行高/字距/对齐/颜色；留空表示继承上方基础样式。</div></div>' +
      '<div class="ps-sec ps-wind-sec" id="psWindSec"></div>';
  }

  function shapeSection(l) {
    return '<div class="ps-sec"><h4>形状</h4>' +
      row('类型', '<select data-prop="shape">' + opts(SHAPES, l.shape || 'rect') + '</select>') +
      row('填充', '<input type="color" data-prop="fill" value="' + esc(l.fill || '#2f6fed') + '">' +
        '<input type="text" data-prop="fill" value="' + esc(l.fill || '') + '" style="width:88px" title="支持 rgba/transparent">') +
      row('描边', '<input type="color" data-prop="stroke" value="' + esc(l.stroke || '#111827') + '">' +
        '<input type="number" data-prop="strokeWidth" data-kind="num" step="1" min="0" value="' + numOut(l.strokeWidth || 0) + '" style="width:56px">') +
      row('圆角', nIn('radius', l.radius || 0, 'step="1" min="0"')) +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>X</label>' + nIn('x', l.x, 'step="1"') + '</div>' +
        '<div class="ps-field-row"><label>Y</label>' + nIn('y', l.y, 'step="1"') + '</div>' +
      '</div>' +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>宽</label>' + nIn('w', l.w, 'step="1"') + '</div>' +
        '<div class="ps-field-row"><label>高</label>' + nIn('h', l.h, 'step="1"') + '</div>' +
      '</div></div>';
  }

  function imageSection(l) {
    return '<div class="ps-sec"><h4>图片</h4>' +
      (l.src ? '<div style="margin-bottom:8px;text-align:center;background:#101217;border:1px solid #2c313c;border-radius:4px;padding:6px"><img src="' + esc(l.src) + '" style="max-width:100%;max-height:110px;object-fit:contain"></div>' : '') +
      row('适配', '<select data-prop="fit">' + opts([['cover', '填充裁剪'], ['contain', '完整显示'], ['stretch', '拉伸']], l.fit || 'cover') + '</select>') +
      '<div class="ps-btns" style="margin-bottom:8px"><button class="ps-btn sm" data-act="pick-image">替换图片…</button></div>' +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>X</label>' + nIn('x', l.x, 'step="1"') + '</div>' +
        '<div class="ps-field-row"><label>Y</label>' + nIn('y', l.y, 'step="1"') + '</div>' +
      '</div>' +
      '<div class="ps-grid2">' +
        '<div class="ps-field-row"><label>宽</label>' + nIn('w', l.w, 'step="1" min="1"') + '</div>' +
        '<div class="ps-field-row"><label>高</label>' + nIn('h', l.h, 'step="1" min="1"') + '</div>' +
      '</div></div>';
  }

  function adjustmentSection(l) {
    const a = l.adjust || (l.adjust = { brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, invert: 0, sepia: 0, grayscale: 0 });
    const rows = [
      ['brightness', '亮度', 0, 200, 1, '%'],
      ['contrast', '对比度', 0, 200, 1, '%'],
      ['saturation', '饱和度', 0, 200, 1, '%'],
      ['hue', '色相', -180, 180, 1, '°'],
      ['blur', '模糊', 0, 40, 0.5, 'px'],
      ['invert', '反相', 0, 100, 1, '%'],
      ['sepia', '复古', 0, 100, 1, '%'],
      ['grayscale', '黑白', 0, 100, 1, '%'],
    ];
    return '<div class="ps-sec"><h4>调整图层</h4>' + rows.map(function (r) {
      const v = Number.isFinite(Number(a[r[0]])) ? Number(a[r[0]]) : (r[0] === 'brightness' || r[0] === 'contrast' || r[0] === 'saturation' ? 100 : 0);
      return row(r[1], '<input type="range" min="' + r[2] + '" max="' + r[3] + '" step="' + r[4] + '" data-prop="adjust.' + r[0] + '" data-kind="num" value="' + v + '">' +
        '<span class="val">' + v + r[5] + '</span>');
    }).join('') +
      '<div class="ps-btns"><button class="ps-btn sm" data-act="adjust-reset">重置调整</button></div>' +
      '<div class="ps-muted" style="margin-top:6px">调整图层作用于其下方所有图层；调整图层自身不支持旋转与对齐。</div></div>';
  }

  function groupSection(l) {
    return '<div class="ps-sec"><h4>图层组</h4>' +
      '<div class="ps-muted">包含 ' + ((l.children && l.children.length) || 0) + ' 个子图层。可在图层面板拖拽图层进入/移出分组。</div>' +
      '<div class="ps-btns" style="margin-top:8px"><button class="ps-btn sm" data-act="ungroup">取消编组</button></div></div>';
  }

  Ap.rebuildProps = function () {
    const wrap = $('propsBody');
    if (!wrap || !S.doc) return;
    let html = docSection();
    const l = Ap.getSelected();
    if (l) {
      html += commonSection(l);
      if (l.type === 'text') html += textSection(l);
      else if (l.type === 'shape') html += shapeSection(l);
      else if (l.type === 'image') html += imageSection(l);
      else if (l.type === 'adjustment') html += adjustmentSection(l);
      else if (l.type === 'group') html += groupSection(l);
    } else if (S.fx && S.fx.ready && S.psdSelTextIdx !== null) {
      const fl = (S.fx.LAYERS || []).find(function (x) { return x.idx === S.psdSelTextIdx; });
      const F = FW();
      const miss = (F && fl) ? F.missingForPsd(fl) : [];
      html += '<div class="ps-sec">' + fwBarHtml(miss, 'psd') + '<div class="ps-muted">当前选中 PSD 原稿文字 #' + S.psdSelTextIdx + '，请在右侧「原稿 PSD」面板中编辑，或切到 AI 面板改写文案。</div></div>';
    } else {
      html += '<div class="ps-sec"><div class="ps-empty">选中一个图层后可在此调整属性。<br>左侧工具可新建文字/形状/图片/调整/分组；双击画布上的原稿文字可直接改字。</div></div>';
    }
    wrap.innerHTML = html;
    if (l && l.type === 'text' && window.PSWind && typeof window.PSWind.renderPanel === 'function') {
      const slot = $('psWindSec');
      if (slot) {
        try { window.PSWind.renderPanel(slot, l); }
        catch (e) { console.warn('[ps-wind] renderPanel', e); }
      }
    }
  };

  /* ---------------- 属性写入 ---------------- */
  function readVal(el) {
    if (el.type === 'checkbox') return el.checked;
    if (el.dataset.kind === 'num') {
      const n = Number(el.value);
      return Number.isFinite(n) ? n : 0;
    }
    if (el.dataset.kind === 'opacity') {
      const n = Number(el.value);
      return C.clamp((Number.isFinite(n) ? n : 100) / 100, 0, 1);
    }
    return el.value;
  }

  function applyProp(el, commit) {
    if (!S.doc) return;
    const prop = el.dataset.prop;
    if (!prop) return;
    const val = readVal(el);
    if (el.dataset.scope === 'doc') {
      const doc = S.doc;
      if (prop === 'width' || prop === 'height') {
        const v = Math.max(64, Math.min(12000, Math.round(Number(val) || 64)));
        doc[prop] = v;
        if (commit) {
          Ap.fitZoom();
          Ap.pushHistory();
        }
        Ap.scheduleRender();
        return;
      }
      if (prop === 'bg') {
        doc.bg = String(val || '#ffffff');
        if (commit) Ap.pushHistory();
        Ap.scheduleRender();
        return;
      }
      return;
    }
    const l = Ap.getSelected();
    if (!l) return;
    let fwFontFrom = null;
    if (l.type === 'text' && prop !== 'font' && fwNeedProp(prop)) {
      const miss = fwMissing(l);
      if (miss.length) { fwGuardProp(el, l, prop, miss, commit); return; }
    }
    if (l.type === 'text' && prop === 'font') {
      // 用户在字体下拉中显式选择字体：直接应用并视为完成转换，不再弹缺失提示
      fwFontFrom = fwMissing(l).map(function (m) { return m.raw; });
    }
    if (prop === 'opacity') {
      l.opacity = val;
      const v = el.parentElement && el.parentElement.querySelector('.val');
      if (v) v.textContent = Math.round(l.opacity * 100) + '%';
    } else if (prop === 'name') {
      l.name = String(val || '').slice(0, 60);
      if (commit) { Ap.rebuildLayers(); Ap.pushHistory(); }
    } else if (prop === 'visible' || prop === 'clip' || prop === 'locked') {
      l[prop] = !!val;
      if (commit) { Ap.rebuildLayers(); Ap.pushHistory(); }
    } else if (prop === 'rotation') {
      l.rotation = Number(val) || 0;
      if (l.type === 'text' && l.psdSrc && l.editBox) l.editBox.rotation = l.rotation;
      if (commit) Ap.pushHistory();
    } else if (prop === 'x' || prop === 'y') {
      const nv = Number(val) || 0;
      const ov = C.num(l[prop], 0);
      l[prop] = nv;
      if (l.type === 'text' && l.psdSrc && l.editBox) l.editBox[prop] = C.num(l.editBox[prop], ov) + (nv - ov);
      if (commit) Ap.pushHistory();
    } else if (prop === 'w' || prop === 'h') {
      const min = l.type === 'text' ? 1 : 1;
      if (l.type === 'text') releasePsdText(l);
      l[prop] = Math.max(min, Number(val) || min);
      if (commit) Ap.pushHistory();
    } else if (prop === 'size') {
      const oldVal = C.num(l.size, 0);
      releasePsdText(l);
      l.size = Math.max(1, Number(val) || 1);
      syncBaseTextProp(l, 'size', oldVal, l.size);
      if (commit) Ap.pushHistory();
    } else if (prop === 'text') {
      releasePsdText(l);
      remapLayerText(l, val);
      if (commit) { Ap.pushHistory(); Ap.rebuildLayers(); Ap.rebuildProps(); }
    } else {
      if (prop.indexOf('.') > 0) {
        const root = prop.split('.')[0];
        if (root === 'stroke' && typeof l.stroke !== 'object') l.stroke = { enabled: false, color: '#ffffff', width: 2 };
        if (root === 'shadow' && typeof l.shadow !== 'object') l.shadow = { enabled: false, color: 'rgba(0,0,0,0.45)', blur: 8, x: 0, y: 4 };
        if (root === 'gradient' && typeof l.gradient !== 'object') l.gradient = { enabled: false, c1: '#2f6fed', c2: '#8b5cf6', angle: 0 };
        if (root === 'adjust' && typeof l.adjust !== 'object') l.adjust = {};
      }
      const oldVal = prop.indexOf('.') > 0 ? undefined : l[prop];
      setPath(l, prop, val);
      if (l.type === 'text' && prop.indexOf('.') < 0) syncBaseTextProp(l, prop, oldVal, l[prop]);
      if (l.type === 'text' && /^(align|color|font|bold|italic|letterSpacing|lineHeight|paragraphSpacing|vertical|autoFit|stroke\.|shadow\.|gradient\.)/.test(prop)) {
        releasePsdText(l);
      }
      if (prop.indexOf('adjust.') === 0) {
        const v = el.parentElement && el.parentElement.querySelector('.val');
        if (v) {
          const unit = prop === 'adjust.hue' ? '°' : (prop === 'adjust.blur' ? 'px' : '%');
          v.textContent = val + unit;
        }
      }
      if (commit) Ap.pushHistory();
    }
    if (l.type === 'text' && prop === 'font') {
      const chosen = String(l.font || 'AlibabaPuHuiTi');
      const rf = C.resolveFontName(chosen);
      l.fontConv = { from: fwFontFrom || [], to: rf.available ? rf.family : chosen };
      try { delete l.psdFontRaw; delete l.psdFontsRaw; } catch (e) { l.psdFontRaw = ''; l.psdFontsRaw = []; }
    }
    Ap.scheduleRender();
    if (commit) Ap.markDirty();
    if (l.type === 'text' && prop === 'font' && commit) Ap.rebuildProps();
  }

  function applyParaProp(el) {
    const l = Ap.getSelected();
    if (!l || l.type !== 'text') return false;
    const F = FW();
    if (F) {
      const miss = fwMissing(l);
      if (miss.length) { fwGuardParaProp(el, l, miss); return false; }
    }
    releasePsdText(l);
    const pi = Number(el.dataset.pi);
    const key = el.dataset.paraProp;
    if (!Array.isArray(l.paraStyle)) l.paraStyle = [];
    const ps = l.paraStyle[pi] || (l.paraStyle[pi] = {});
    if (key === 'align') {
      if (!el.value) delete ps.align; else ps.align = el.value;
    } else if (key === 'color') {
      ps.color = el.value;
    } else {
      if (String(el.value).trim() === '') delete ps[key];
      else {
        const n = Number(el.value);
        if (Number.isFinite(n)) ps[key] = n;
      }
    }
    if (!Object.keys(ps).length) l.paraStyle[pi] = {};
    // 段内 runs 同步：导入/富文本文字的字号/字距/颜色以 runs 覆盖到字符，改段落属性时一并更新本段字符
    if (Array.isArray(l.runs) && l.runs.length) {
      const range = paraRange(l, pi);
      if (key === 'size') {
        const v = ps.size !== undefined ? Math.max(1, C.num(ps.size, l.size)) : Math.max(1, C.num(l.size, 32));
        l.runs = mapRunsRange(l.runs, range.start, range.end, function (st) { st.size = v; });
      } else if (key === 'letterSpacing') {
        const v = ps.letterSpacing !== undefined ? C.num(ps.letterSpacing, C.num(l.letterSpacing, 0)) : C.num(l.letterSpacing, 0);
        l.runs = mapRunsRange(l.runs, range.start, range.end, function (st) { st.letterSpacing = v; });
      } else if (key === 'color') {
        const v = ps.color || l.color || '#111827';
        l.runs = mapRunsRange(l.runs, range.start, range.end, function (st) { st.color = v; });
      }
    }
    Ap.scheduleRender();
    return true;
  }

  function fwGuardParaProp(el, l, miss) {
    const F = FW();
    if (!F) return;
    if (fwPromptBusy && fwPromptBusy.layerId === l.id) { fwPromptBusy.commit = true; return; }
    const token = { layerId: l.id, commit: true };
    fwPromptBusy = token;
    F.prompt({ items: miss }).then(function (res) {
      if (fwPromptBusy === token) fwPromptBusy = null;
      if (!res || !res.ok) {
        const pi = Number(el.dataset.pi), key = el.dataset.paraProp;
        const ps = (Array.isArray(l.paraStyle) && l.paraStyle[pi]) || {};
        if (key === 'align') el.value = ps.align || '';
        else if (key === 'color') el.value = ps.color || l.color || '#111827';
        else el.value = (ps[key] !== undefined && ps[key] !== null) ? ps[key] : '';
        el.__fwSkipChange = true;
        return;
      }
      F.convertLayer(l, res.choice);
      if (applyParaProp(el) !== false) {
        Ap.pushHistory(); Ap.rebuildProps(); Ap.scheduleRender(); Ap.markDirty();
      }
      el.__fwSkipChange = true;
    });
  }

  function applyParaText(el) {
    const l = Ap.getSelected();
    if (!l || l.type !== 'text') return false;
    const F = FW();
    if (F) {
      const miss = fwMissing(l);
      if (miss.length) { fwGuardParaText(el, l, miss); return false; }
    }
    releasePsdText(l);
    const pi = Number(el.dataset.paraText);
    const lines = String(l.text == null ? '' : l.text).split('\n');
    while (lines.length <= pi) lines.push('');
    lines[pi] = el.value;
    remapLayerText(l, lines.join('\n'));
    Ap.scheduleRender();
    return true;
  }

  function fwGuardParaText(el, l, miss) {
    const F = FW();
    if (!F) return;
    if (fwPromptBusy && fwPromptBusy.layerId === l.id) return;
    const token = { layerId: l.id, commit: true };
    fwPromptBusy = token;
    F.prompt({ items: miss }).then(function (res) {
      if (fwPromptBusy === token) fwPromptBusy = null;
      if (!res || !res.ok) {
        const pi = Number(el.dataset.paraText);
        const lines = String(l.text == null ? '' : l.text).split('\n');
        el.value = lines[pi] !== undefined ? lines[pi] : '';
        el.__fwSkipChange = true;
        return;
      }
      F.convertLayer(l, res.choice);
      if (applyParaText(el) !== false) {
        Ap.pushHistory(); Ap.rebuildLayers(); Ap.rebuildProps(); Ap.scheduleRender(); Ap.markDirty();
        el.__fwSkipChange = true;
      }
    });
  }

  // 段内 runs 工具：保持 PSD / 富文本文字在改文案、段落样式、基础属性时样式不丢失、不错位
  const RUN_KEYS = ['size', 'bold', 'italic', 'color', 'font', 'letterSpacing'];
  function runStyleOf(r) {
    const s = {};
    RUN_KEYS.forEach(function (k) { if (r && r[k] !== undefined) s[k] = r[k]; });
    return s;
  }
  function runKeyOf(r) { return JSON.stringify(RUN_KEYS.map(function (k) { return r && r[k] !== undefined ? r[k] : null; })); }
  function pushRun(out, n, style) {
    if (n <= 0) return;
    const cand = Object.assign({ n: n }, style || {});
    const last = out[out.length - 1];
    if (last && runKeyOf(last) === runKeyOf(cand)) { last.n += n; return; }
    out.push(cand);
  }
  function mapRunsRange(runs, start, end, fn) {
    if (!Array.isArray(runs) || !runs.length) return runs;
    const out = [];
    let pos = 0;
    runs.forEach(function (r) {
      const len = Math.max(0, Math.floor(C.num(r && r.n, 0)));
      if (!len) return;
      const s0 = pos, s1 = pos + len;
      pos = s1;
      if (s1 <= start || s0 >= end) { pushRun(out, len, runStyleOf(r)); return; }
      if (s0 < start) pushRun(out, start - s0, runStyleOf(r));
      const hs = Math.max(s0, start), he = Math.min(s1, end);
      if (he > hs) {
        const st = runStyleOf(r);
        if (fn) fn(st);
        pushRun(out, he - hs, st);
      }
      if (s1 > end) pushRun(out, s1 - end, runStyleOf(r));
    });
    return out;
  }
  function paraRange(l, pi) {
    const lines = String(l.text == null ? '' : l.text).split('\n');
    let start = 0;
    for (let i = 0; i < pi && i < lines.length; i++) start += lines[i].length + 1;
    const len = pi < lines.length ? lines[pi].length : 0;
    return { start: start, end: start + len + (pi < lines.length - 1 ? 1 : 0) };
  }
  function remapLayerText(l, next) {
    const oldText = String(l.text == null ? '' : l.text);
    const nt = String(next == null ? '' : next);
    if (oldText === nt) return;
    if (Array.isArray(l.runs) && l.runs.length && C.remapRuns) {
      const nr = C.remapRuns(l.runs, oldText, nt);
      if (nr && nr.length) l.runs = nr; else delete l.runs;
    }
    l.text = nt;
  }
  function syncBaseTextProp(l, prop, oldVal, newVal) {
    if (!l || l.type !== 'text') return;
    const hasRuns = Array.isArray(l.runs) && l.runs.length > 0;
    const hasPs = Array.isArray(l.paraStyle) && l.paraStyle.length > 0;
    if (!hasRuns && !hasPs) return;
    if (prop === 'size') {
      const o = C.num(oldVal, 0), n = Math.max(1, C.num(newVal, 1));
      if (!(o > 0)) return;
      const f = n / o;
      if (hasRuns) l.runs.forEach(function (r) { if (r && r.size != null) r.size = Math.max(1, C.num(r.size, o) * f); });
      if (hasPs) l.paraStyle.forEach(function (ps) { if (ps && ps.size != null) ps.size = Math.max(1, C.num(ps.size, o) * f); });
      return;
    }
    if (prop === 'letterSpacing') {
      const o = C.num(oldVal, 0), d = C.num(newVal, 0) - o;
      if (hasRuns) l.runs.forEach(function (r) { if (r && r.letterSpacing != null) r.letterSpacing = C.num(r.letterSpacing, o) + d; });
      if (hasPs) l.paraStyle.forEach(function (ps) { if (ps && ps.letterSpacing != null) ps.letterSpacing = C.num(ps.letterSpacing, o) + d; });
      return;
    }
    if (prop === 'color') {
      if (hasRuns) l.runs.forEach(function (r) { if (r) r.color = newVal; });
      if (hasPs) l.paraStyle.forEach(function (ps) { if (ps) ps.color = newVal; });
      return;
    }
    if (prop === 'bold' || prop === 'italic') {
      const bv = !!newVal;
      if (hasRuns) l.runs.forEach(function (r) { if (r) r[prop] = bv; });
      if (prop === 'bold' && hasPs) l.paraStyle.forEach(function (ps) { if (ps) ps.bold = bv; });
      return;
    }
    if (prop === 'font') {
      if (hasRuns) l.runs.forEach(function (r) { if (r) r.font = newVal; });
      return;
    }
    if (prop === 'align' || prop === 'lineHeight' || prop === 'paragraphSpacing') {
      if (hasPs) l.paraStyle.forEach(function (ps) { if (ps) ps[prop] = newVal; });
    }
  }

  /* ---------------- 图层操作 ---------------- */
  // 编辑 PSD 导入文字层时，从「PS 原稿像素」切换为可编辑文字实时渲染
  function releasePsdText(l) {
    if (!l || l.type !== 'text' || !l.psdSrc) return;
    if (l.editBox) {
      l.x = C.num(l.editBox.x, l.x);
      l.y = C.num(l.editBox.y, l.y);
      l.w = Math.max(1, C.num(l.editBox.w, l.w));
      l.h = Math.max(1, C.num(l.editBox.h, l.h));
      l.rotation = C.num(l.editBox.rotation, 0);
    }
    l.psdSrc = '';
    delete l.editBox;
  }
  Ap.releasePsdText = releasePsdText;

  function clearPsdSel() {
    if (S.psdSelTextIdx !== null || S.psdSelUnitId !== null) {
      S.psdSelTextIdx = null;
      S.psdSelUnitId = null;
    }
  }

  Ap.addLayer = function (type) {
    if (!S.doc) return;
    const doc = S.doc;
    let layer = null;
    if (type === 'image') {
      S.imagePurpose = 'new';
      S.imagePoint = null;
      const fi = $('imageFileInput');
      if (fi) fi.click();
      return;
    }
    if (type === 'text') {
      const size = Math.max(24, Math.round(Math.min(doc.width, doc.height) * 0.055));
      const w = Math.round(doc.width * 0.62);
      const h = Math.round(size * 1.8);
      layer = R.createLayer('text', {
        name: '文字图层', text: '双击编辑文字', size: size, w: w, h: h,
        x: Math.round((doc.width - w) / 2), y: Math.round((doc.height - h) / 2),
      });
    } else if (type === 'shape') {
      const o = S.options || {};
      const w = Math.round(doc.width * 0.32);
      const h = Math.round(doc.height * 0.2);
      layer = R.createLayer('shape', {
        name: '形状图层', shape: o.shape || 'rect', fill: o.shapeFill || '#2f6fed',
        stroke: o.shapeStroke || '#111827', strokeWidth: o.shapeStrokeWidth || 0,
        w: w, h: h, x: Math.round((doc.width - w) / 2), y: Math.round((doc.height - h) / 2),
      });
    } else if (type === 'adjustment') {
      layer = R.createLayer('adjustment', {});
    } else if (type === 'group') {
      layer = R.createLayer('group', {});
    } else {
      return;
    }
    doc.layers.push(layer);
    clearPsdSel();
    S.selectedId = layer.id;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
    Ap.toast('已新建' + (TYPE_LABEL[layer.type] || '') + '图层');
    if (layer.type === 'text' && window.PSInteract && window.PSInteract.editLayer) {
      setTimeout(function () { window.PSInteract.editLayer(layer.id); }, 0);
    }
  };

  Ap.deleteSelected = function () {
    const l = Ap.getSelected();
    if (!l) return;
    const found = Ap.locate(l.id);
    if (!found) return;
    found.list.splice(found.index, 1);
    S.selectedId = null;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  };

  function cloneWithNewIds(src) {
    const copy = JSON.parse(JSON.stringify(src));
    (function walk(l) {
      l.id = C.uid(l.type);
      if (l.type === 'group' && Array.isArray(l.children)) l.children.forEach(walk);
    })(copy);
    return copy;
  }

  Ap.duplicateSelected = function () {
    const l = Ap.getSelected();
    if (!l) return;
    const found = Ap.locate(l.id);
    if (!found) return;
    const copy = cloneWithNewIds(l);
    copy.name = (copy.name || '图层') + ' 副本';
    copy.x = C.num(copy.x, 0) + 16;
    copy.y = C.num(copy.y, 0) + 16;
    found.list.splice(found.index + 1, 0, copy);
    S.selectedId = copy.id;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  };

  Ap.moveSelected = function (dir) {
    const l = Ap.getSelected();
    if (!l) return;
    const found = Ap.locate(l.id);
    if (!found) return;
    const list = found.list, i = found.index;
    if (dir === 'top') {
      if (i === list.length - 1) return;
      list.splice(i, 1); list.push(l);
    } else if (dir === 'bottom') {
      if (i === 0) return;
      list.splice(i, 1); list.unshift(l);
    } else {
      const j = i + (dir > 0 ? 1 : -1);
      if (j < 0 || j >= list.length) return;
      list[i] = list[j]; list[j] = l;
    }
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  };

  function containsLayer(grp, id) {
    if (!grp || grp.type !== 'group' || !Array.isArray(grp.children)) return false;
    for (let i = 0; i < grp.children.length; i++) {
      const c = grp.children[i];
      if (c.id === id) return true;
      if (c.type === 'group' && containsLayer(c, id)) return true;
    }
    return false;
  }

  Ap.moveLayerRelative = function (dragId, targetId, pos) {
    if (!dragId || !targetId || dragId === targetId) return;
    const src = R.locate(S.doc.layers, dragId);
    const tgt0 = R.locate(S.doc.layers, targetId);
    if (!src || !tgt0) return;
    if (src.layer.type === 'group' && containsLayer(src.layer, targetId)) return;
    src.list.splice(src.index, 1);
    const tgt = R.locate(S.doc.layers, targetId);
    if (!tgt) { src.list.splice(Math.min(src.index, src.list.length), 0, src.layer); return; }
    if (pos === 'inside' && tgt.layer.type === 'group') {
      if (!Array.isArray(tgt.layer.children)) tgt.layer.children = [];
      tgt.layer.children.push(src.layer);
      tgt.layer.expanded = true;
    } else if (pos === 'above') {
      tgt.list.splice(tgt.index + 1, 0, src.layer);
    } else {
      tgt.list.splice(tgt.index, 0, src.layer);
    }
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  };

  Ap.groupSelected = function () {
    const l = Ap.getSelected();
    if (!l) { Ap.toast('请先选中一个图层'); return; }
    if (l.type === 'group') { Ap.toast('该图层已经是图层组'); return; }
    const found = Ap.locate(l.id);
    if (!found) return;
    const grp = R.createLayer('group', { name: '图层组', children: [l] });
    found.list.splice(found.index, 1, grp);
    clearPsdSel();
    S.selectedId = grp.id;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  };

  Ap.ungroupSelected = function () {
    const l = Ap.getSelected();
    if (!l || l.type !== 'group') { Ap.toast('请先选中一个图层组'); return; }
    const found = Ap.locate(l.id);
    if (!found) return;
    const kids = Array.isArray(l.children) ? l.children.slice() : [];
    clearPsdSel();
    found.list.splice.apply(found.list, [found.index, 1].concat(kids));
    S.selectedId = kids.length ? kids[kids.length - 1].id : null;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
    Ap.toast(kids.length ? ('已取消编组，拆出 ' + kids.length + ' 个图层') : '已移除空图层组');
  };

  Ap.alignLayer = function (how) {
    const l = Ap.getSelected();
    if (!l || l.type === 'group' || l.type === 'adjustment') return;
    const b = R.layerBounds(l);
    if (!b) return;
    const doc = S.doc;
    let dx = 0, dy = 0;
    if (how === 'left') dx = -b.x;
    else if (how === 'right') dx = doc.width - (b.x + b.w);
    else if (how === 'hcenter') dx = (doc.width - b.w) / 2 - b.x;
    else if (how === 'top') dy = -b.y;
    else if (how === 'bottom') dy = doc.height - (b.y + b.h);
    else if (how === 'vcenter') dy = (doc.height - b.h) / 2 - b.y;
    if (!dx && !dy) return;
    l.x = C.num(l.x, 0) + dx;
    l.y = C.num(l.y, 0) + dy;
    if (l.type === 'text' && l.psdSrc && l.editBox) {
      l.editBox.x = C.num(l.editBox.x, 0) + dx;
      l.editBox.y = C.num(l.editBox.y, 0) + dy;
    }
    Ap.pushHistory();
    Ap.rebuildProps();
    Ap.scheduleRender();
    Ap.markDirty();
  };

  Ap.clearMask = function () {
    const l = Ap.getSelected();
    if (!l || !l.mask) return;
    delete l.mask;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  };

  /* ---------------- 图片上传 / AI 桥接 ---------------- */
  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      const fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result)); };
      fr.onerror = function () { reject(new Error('读取图片文件失败')); };
      fr.readAsDataURL(file);
    });
  }

  async function uploadDataUrl(dataUrl) {
    const res = await fetch('/api/pscanvas/asset', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: dataUrl }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '上传失败');
    return data.url;
  }
  Ap.uploadDataUrl = uploadDataUrl;

  Ap.insertImageLayer = async function (dataUrl, mode) {
    try {
      if (!S.doc) return;
      if (!dataUrl) { Ap.toast('没有可插入的图片'); return; }
      Ap.toast('正在保存图片…');
      const url = /^data:/.test(dataUrl) ? await uploadDataUrl(dataUrl) : dataUrl;
      const im = await C.loadImage(url);
      const doc = S.doc;
      let layer;
      if (mode === 'bg') {
        layer = R.createLayer('image', {
          name: 'AI 背景', x: 0, y: 0, w: doc.width, h: doc.height, src: url, fit: 'cover', locked: false,
        });
        doc.layers.unshift(layer);
      } else {
        const iw = (im && im.naturalWidth) || 1024;
        const ih = (im && im.naturalHeight) || 1024;
        const maxW = doc.width * 0.82, maxH = doc.height * 0.82;
        const scale = Math.min(1, maxW / iw, maxH / ih);
        const w = Math.max(1, Math.round(iw * scale));
        const h = Math.max(1, Math.round(ih * scale));
        layer = R.createLayer('image', {
          name: 'AI 图片', x: Math.round((doc.width - w) / 2), y: Math.round((doc.height - h) / 2),
          w: w, h: h, src: url, fit: 'cover',
        });
        doc.layers.push(layer);
      }
      clearPsdSel();
      S.selectedId = layer.id;
      Ap.pushHistory();
      Ap.rebuildAll();
      Ap.scheduleRender();
      Ap.markDirty();
      Ap.toast(mode === 'bg' ? '已铺为画布背景' : '已插入为图片图层');
    } catch (e) {
      Ap.toast('插入图片失败：' + String((e && e.message) || e));
    }
  };

  Ap.getRefImageFile = async function () {
    const l = Ap.getSelected();
    if (!l || l.type === 'adjustment') return null;
    try {
      if (l.type === 'image' && l.src) {
        const res = await fetch(l.src);
        const blob = await res.blob();
        return new File([blob], 'reference.png', { type: blob.type || 'image/png' });
      }
      const b = R.layerBounds(l);
      if (!b) return null;
      const doc = S.doc;
      const tmp = R.makeCanvas(doc.width, doc.height);
      const tctx = tmp.getContext('2d');
      R.paintSingleLayer(tctx, l, doc);
      const W = Math.max(1, Math.min(doc.width, Math.round(b.w)));
      const H = Math.max(1, Math.min(doc.height, Math.round(b.h)));
      const out = R.makeCanvas(W, H);
      const octx = out.getContext('2d');
      octx.drawImage(tmp, Math.round(b.x), Math.round(b.y), W, H, 0, 0, W, H);
      const blob = await new Promise(function (resolve) { out.toBlob(resolve, 'image/png'); });
      if (!blob) return null;
      return new File([blob], 'reference.png', { type: 'image/png' });
    } catch (e) {
      return null;
    }
  };

  Ap.getTextContext = function () {
    if (S.fx && S.fx.ready && S.psdSelTextIdx !== null && S.psdSelTextIdx !== undefined) {
      const fl = (S.fx.LAYERS || []).find(function (x) { return x.idx === S.psdSelTextIdx; });
      if (fl) {
        return {
          kind: 'psd',
          name: '原稿文字 #' + fl.idx,
          text: Ap.runTextsOf(fl).join('').replace(/\r|\n/g, ' '),
        };
      }
    }
    const l = Ap.getSelected();
    if (l && l.type === 'text') {
      return { kind: 'layer', name: l.name || '文字图层', text: String(l.text == null ? '' : l.text) };
    }
    return null;
  };

  Ap.applyAIText = function (text, asNew) {
    const t = String(text == null ? '' : text).trim();
    if (!t) { Ap.toast('AI 文案为空'); return false; }
    const doc = S.doc;
    if (!doc) return false;
    if (asNew) {
      const size = Math.max(24, Math.round(Math.min(doc.width, doc.height) * 0.05));
      const w = Math.round(doc.width * 0.78);
      const h = Math.round(size * 2.2);
      const layer = R.createLayer('text', {
        name: t.replace(/\s+/g, ' ').slice(0, 12) || 'AI 文案',
        text: t, size: size, w: w, h: h,
        x: Math.round((doc.width - w) / 2), y: Math.round(doc.height * 0.4),
      });
      doc.layers.push(layer);
      clearPsdSel();
      S.selectedId = layer.id;
      Ap.pushHistory();
      Ap.rebuildAll();
      Ap.scheduleRender();
      Ap.markDirty();
      Ap.toast('已新建文字图层');
      return true;
    }
    const l = Ap.getSelected();
    if (!l || l.type !== 'text') {
      Ap.toast('请先选中一个文字图层，或点击「新建文字图层」');
      return false;
    }
    const F = FW();
    if (F) {
      const miss = fwMissing(l);
      if (miss.length) {
        F.prompt({ items: miss }).then(function (res) {
          if (!res || !res.ok) return;
          F.convertLayer(l, res.choice);
          Ap.applyAIText(t, false);
        });
        return false;
      }
    }
    releasePsdText(l);
    remapLayerText(l, t);
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
    Ap.toast('已替换「' + (l.name || '文字图层') + '」文案');
    return true;
  };

  Ap.applyAITextToPSD = function (text) {
    if (!S.fx || !S.fx.ready) { Ap.toast('当前项目没有可用的 PSD 保真底图'); return false; }
    const idx = S.psdSelTextIdx;
    if (idx === null || idx === undefined) { Ap.toast('请先在「原稿 PSD」面板选中一条原稿文字'); return false; }
    const fl = (S.fx.BY && S.fx.BY[idx]) || (S.fx.LAYERS || []).find(function (x) { return x.idx === idx; });
    if (!fl) { Ap.toast('找不到该原稿文字'); return false; }
    const raw = String(text == null ? '' : text).replace(/\r/g, '').trim();
    if (!raw) { Ap.toast('AI 文案为空'); return false; }
    const F = FW();
    if (F) {
      const miss = F.missingForPsd(fl);
      if (miss.length) {
        F.prompt({ items: miss }).then(function (res) {
          if (!res || !res.ok) return;
          F.convertPsd(fl, res.choice);
          Ap.applyAITextToPSD(text);
        });
        return false;
      }
    }
    const lines = raw.split('\n').filter(function (s) { return s.length; });
    let arr;
    if (fl.runs.length === 1) {
      arr = [raw.replace(/\n+/g, ' ')];
    } else if (lines.length === fl.runs.length) {
      arr = lines.slice();
    } else {
      arr = fl.runs.map(function (r, i) { return i === 0 ? raw.replace(/\n+/g, ' ') : ''; });
    }
    const st = S.fx.state;
    if (!st.edits) st.edits = {};
    st.edits[idx] = arr;
    Ap.pushHistory();
    S.fxDirty = true;
    Ap.rebuildPSD();
    Ap.scheduleRender();
    Ap.markDirty();
    Ap.toast('已写入原稿文字 #' + idx);
    return true;
  };

  /* ---------------- 事件绑定 ---------------- */
  let propsBound = false;
  function bindProps() {
    if (propsBound) return;
    propsBound = true;
    const wrap = $('propsBody');
    if (!wrap) return;

    wrap.addEventListener('input', function (e) {
      const el = e.target;
      if (!el || !el.dataset) return;
      if (el.__fwSkipChange) el.__fwSkipChange = false;
      if (el.dataset.paraText !== undefined) { applyParaText(el); return; }
      if (el.dataset.paraProp) { applyParaProp(el); return; }
      if (el.dataset.prop) applyProp(el, false);
    });

    wrap.addEventListener('change', function (e) {
      const el = e.target;
      if (!el || !el.dataset) return;
      if (el.__fwSkipChange) { el.__fwSkipChange = false; return; }
      if (el.dataset.paraText !== undefined) {
        const sl = Ap.getSelected();
        if (sl && sl.type === 'text' && fwMissing(sl).length) { applyParaText(el); return; }
        Ap.pushHistory(); Ap.rebuildLayers(); return;
      }
      if (el.dataset.paraProp) {
        if (applyParaProp(el) !== false) { Ap.pushHistory(); Ap.markDirty(); }
        return;
      }
      if (el.dataset.prop) {
        applyProp(el, true);
        if (el.dataset.scope === 'doc' && (el.dataset.prop === 'width' || el.dataset.prop === 'height')) Ap.rebuildProps();
        const sl = Ap.getSelected();
        if (sl && sl.type === 'text' && wrap.querySelector('.ps-fw-bar') && !fwMissing(sl).length) Ap.rebuildProps();
      }
    });

    wrap.addEventListener('click', function (e) {
      const fwBtn = e.target.closest ? e.target.closest('[data-fw-act="convert"]') : null;
      if (fwBtn) {
        const F = FW();
        if (!F) return;
        const kind = fwBtn.getAttribute('data-fw-kind');
        if (kind === 'psd') {
          const idx = S.psdSelTextIdx;
          const fl = (S.fx && S.fx.ready && idx !== null && idx !== undefined)
            ? (((S.fx.BY && S.fx.BY[idx])) || (S.fx.LAYERS || []).find(function (x) { return x.idx === idx; })) : null;
          if (!fl) return;
          const miss = F.missingForPsd(fl);
          if (!miss.length) { Ap.rebuildProps(); return; }
          F.prompt({ items: miss }).then(function (res) {
            if (!res || !res.ok) return;
            F.convertPsd(fl, res.choice);
            Ap.pushHistory(); Ap.rebuildPSD(); Ap.rebuildProps(); Ap.scheduleRender(); Ap.markDirty();
          });
          return;
        }
        const l = Ap.getSelected();
        if (!l || l.type !== 'text') return;
        const miss = fwMissing(l);
        if (!miss.length) { Ap.rebuildProps(); return; }
        F.prompt({ items: miss }).then(function (res) {
          if (!res || !res.ok) return;
          fwConvertLive(l, res.choice);
          Ap.pushHistory(); Ap.rebuildLayers(); Ap.rebuildProps(); Ap.scheduleRender(); Ap.markDirty();
        });
        return;
      }
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      if (btn.dataset.act === 'toggle-transparent') {
        S.doc.bg = S.doc.bg === 'transparent' ? '#ffffff' : 'transparent';
        Ap.pushHistory();
        Ap.rebuildProps();
        Ap.scheduleRender();
        return;
      }
      const act = btn.getAttribute('data-act');
      if (act === 'up') { Ap.moveSelected(1); return; }
      if (act === 'down') { Ap.moveSelected(-1); return; }
      if (act === 'top') { Ap.moveSelected('top'); return; }
      if (act === 'bottom') { Ap.moveSelected('bottom'); return; }
      if (act === 'duplicate') { Ap.duplicateSelected(); return; }
      if (act === 'delete') { Ap.deleteSelected(); return; }
      if (act === 'group') { Ap.groupSelected(); return; }
      if (act === 'ungroup') { Ap.ungroupSelected(); return; }
      if (act === 'align') { Ap.alignLayer(btn.getAttribute('data-align')); return; }
      if (act === 'mask-brush') {
        if (window.PSInteract && window.PSInteract.setTool) window.PSInteract.setTool('maskbrush');
        else S.tool = 'maskbrush';
        return;
      }
      if (act === 'mask-clear') { Ap.clearMask(); return; }
      if (act === 'pick-image') {
        S.imagePurpose = 'replace';
        const fi = $('imageFileInput');
        if (fi) fi.click();
        return;
      }
      if (act === 'adjust-reset') {
        const l = Ap.getSelected();
        if (!l || l.type !== 'adjustment') return;
        l.adjust = { brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, invert: 0, sepia: 0, grayscale: 0 };
        Ap.pushHistory(); Ap.rebuildProps(); Ap.scheduleRender(); Ap.markDirty();
        return;
      }
      if (act === 'para-reset') {
        const l = Ap.getSelected();
        if (!l || l.type !== 'text') return;
        const pi = Number(btn.dataset.pi);
        if (Array.isArray(l.paraStyle)) l.paraStyle[pi] = {};
        if (Array.isArray(l.runs) && l.runs.length) {
          const range = paraRange(l, pi);
          const bs = Math.max(1, C.num(l.size, 32));
          const bcol = l.color || '#111827';
          const bls = C.num(l.letterSpacing, 0);
          l.runs = mapRunsRange(l.runs, range.start, range.end, function (st) {
            st.size = bs; st.color = bcol; st.letterSpacing = bls;
            st.bold = !!l.bold; st.italic = !!l.italic;
            if (l.font) st.font = l.font;
          });
        }
        Ap.pushHistory(); Ap.rebuildProps(); Ap.scheduleRender(); Ap.markDirty();
        return;
      }
    });

    // 新建图层按钮
    document.querySelectorAll('[data-add]').forEach(function (btn) {
      btn.addEventListener('click', function () { Ap.addLayer(btn.getAttribute('data-add')); });
    });

    // 图片选择（普通图片 / 替换 / 蒙版贴图）
    const fi = $('imageFileInput');
    if (fi) {
      fi.addEventListener('change', async function (e) {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) { S.imagePurpose = null; return; }
        const purpose = S.imagePurpose || 'new';
        S.imagePurpose = null;
        try {
          const dataUrl = await fileToDataUrl(file);
          const url = await uploadDataUrl(dataUrl);
          const im = await C.loadImage(url);
          const iw = (im && im.naturalWidth) || 400;
          const ih = (im && im.naturalHeight) || 300;
          const doc = S.doc;
          if (purpose === 'replace') {
            const l = Ap.getSelected();
            if (l && l.type === 'image') {
              l.src = url;
              const ratio = iw / Math.max(1, ih);
              const curRatio = (C.num(l.w, 1)) / Math.max(1, C.num(l.h, 1));
              if (Math.abs(ratio - curRatio) / Math.max(0.0001, curRatio) > 0.04) {
                const cx = C.num(l.x, 0) + C.num(l.w, 0) / 2;
                const cy = C.num(l.y, 0) + C.num(l.h, 0) / 2;
                const area = Math.max(1, C.num(l.w, 1) * C.num(l.h, 1));
                const nw = Math.max(1, Math.round(Math.sqrt(area * ratio)));
                const nh = Math.max(1, Math.round(nw / ratio));
                l.w = nw; l.h = nh;
                l.x = Math.round(cx - nw / 2); l.y = Math.round(cy - nh / 2);
              }
              Ap.pushHistory();
              Ap.rebuildAll();
              Ap.scheduleRender();
              Ap.markDirty();
              Ap.toast('图片已替换');
              return;
            }
            Ap.toast('请先选中一个图片图层');
            return;
          }
          if (purpose === 'mask') {
            const l = Ap.getSelected();
            if (l) {
              l.mask = url;
              Ap.pushHistory(); Ap.rebuildAll(); Ap.scheduleRender(); Ap.markDirty();
              Ap.toast('已将图片作为图层蒙版');
            }
            return;
          }
          // 新图片图层
          const maxW = doc.width * 0.82, maxH = doc.height * 0.82;
          const scale = Math.min(1, maxW / iw, maxH / ih);
          const w = Math.max(1, Math.round(iw * scale));
          const h = Math.max(1, Math.round(ih * scale));
          let x, y;
          if (S.imagePoint) {
            x = Math.round(S.imagePoint.x - w / 2);
            y = Math.round(S.imagePoint.y - h / 2);
            S.imagePoint = null;
          } else {
            x = Math.round((doc.width - w) / 2);
            y = Math.round((doc.height - h) / 2);
          }
          const layer = R.createLayer('image', {
            name: String(file.name || '图片').replace(/\.[^.]+$/, '').slice(0, 24) || '图片图层',
            x: x, y: y, w: w, h: h, src: url, fit: 'cover',
          });
          doc.layers.push(layer);
          clearPsdSel();
          S.selectedId = layer.id;
          Ap.pushHistory();
          Ap.rebuildAll();
          Ap.scheduleRender();
          Ap.markDirty();
          Ap.toast('已添加图片图层');
        } catch (err) {
          Ap.toast('图片导入失败：' + String((err && err.message) || err));
        }
      });
    }

    // 拖动面板内 range 后不重建 DOM，仅刷新数值
    wrap.addEventListener('pointerup', function () {
      if (S.dirty && S.doc) Ap.markDirty();
    });
  }

  bindProps();
})();
