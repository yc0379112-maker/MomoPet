/* ps-replicate.js — AI 组件复刻：视觉模型识别图片版式 → 在画布上生成编组好的可编辑文字/形状/图片组件 */
(function () {
  const C = window.PSCore;
  const R = window.PSRender;
  const Ap = window.PSApp;
  const S = Ap.S;
  const $ = (id) => document.getElementById(id);

  let repAbort = null;
  let busy = false;

  function api() {
    if (window.Api) return window.Api;
    try { return (window.parent && window.parent !== window && window.parent.Api) || null; } catch (e) { return null; }
  }

  function setStatus(msg) {
    const el = $('aiRepStatus');
    if (el) el.textContent = String(msg == null ? '' : msg);
  }

  function refreshConfig() {
    const el = $('aiRepCfg');
    if (!el) return;
    const A = api();
    if (!A) { el.textContent = '未加载 AI 模块'; return; }
    try {
      if (typeof A.visionReady === 'function') {
        const v = A.visionReady();
        el.textContent = v && v.ok ? '模型：' + v.model : '视觉模型未配置';
      } else {
        el.textContent = '';
      }
    } catch (e) {
      el.textContent = '';
    }
  }

  /* ---------------- 目标判定 ---------------- */
  const TYPE_LABEL = { text: '文字图层', shape: '形状图层', image: '图片图层', group: '图层组', adjustment: '调整图层' };

  function pickTarget() {
    const doc = S.doc;
    if (!doc) return null;
    let sel = Ap.getSelected();
    let implicit = false;
    if (!sel) {
      const top = (doc.layers || []).filter(function (l) { return l.visible !== false && l.type !== 'adjustment'; });
      if (top.length === 1) { sel = top[0]; implicit = true; }
    }
    if (sel && sel.type !== 'adjustment') {
      const b = R.layerBounds(sel);
      if (b) {
        const bx = Math.max(0, Math.floor(b.x));
        const by = Math.max(0, Math.floor(b.y));
        const bx2 = Math.min(doc.width, Math.ceil(b.x + b.w));
        const by2 = Math.min(doc.height, Math.ceil(b.y + b.h));
        const bw = bx2 - bx, bh = by2 - by;
        if (bw >= 8 && bh >= 8) {
          return {
            kind: 'layer', layer: sel, implicit: implicit,
            bx: bx, by: by, bw: bw, bh: bh,
            label: sel.name || TYPE_LABEL[sel.type] || '图层',
          };
        }
      }
    }
    return {
      kind: 'doc', layer: null, implicit: false,
      bx: 0, by: 0, bw: Math.max(1, doc.width), bh: Math.max(1, doc.height),
      label: '整份画布',
    };
  }

  function refreshTarget() {
    const el = $('aiRepTarget');
    if (!el) return;
    const doc = S.doc;
    if (!doc) {
      el.textContent = '选中图片图层，或在画布项目里导入图片后复刻';
      return;
    }
    const t = pickTarget();
    if (!t) {
      el.textContent = '选中图片图层，或在画布项目里导入图片后复刻';
      return;
    }
    if (t.kind === 'layer') {
      el.textContent = '复刻目标：' + String(t.label).slice(0, 24) + '（' + t.bw + ' × ' + t.bh + '）' + (t.implicit ? ' · 画布中唯一可见图层' : '');
    } else {
      el.textContent = '复刻目标：整份画布（' + t.bw + ' × ' + t.bh + '，未选中图层时将渲染整个画布）';
    }
  }

  /* ---------------- 渲染目标图 ---------------- */
  async function renderTarget(target) {
    const doc = S.doc;
    if (target.kind === 'layer' && target.layer && target.layer.type === 'image' && target.layer.src && !C.getImage(target.layer.src)) {
      try { await C.loadImage(target.layer.src); } catch (e) { /* ignore */ }
    }
    const tmp = R.makeCanvas(doc.width, doc.height);
    const tctx = tmp.getContext('2d');
    if (target.kind === 'doc') {
      R.renderDoc(tctx, doc, S.fx);
    } else {
      R.paintSingleLayer(tctx, target.layer, doc);
    }
    const out = R.makeCanvas(target.bw, target.bh);
    const octx = out.getContext('2d');
    octx.drawImage(tmp, target.bx, target.by, target.bw, target.bh, 0, 0, target.bw, target.bh);
    return out;
  }

  // 给视觉模型的输入图：最长边缩到 1400，铺白底转 JPEG
  function visionDataUrl(canvas) {
    const MAX = 1400;
    const s = Math.min(1, MAX / Math.max(1, canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * s));
    const h = Math.max(1, Math.round(canvas.height * s));
    const c = R.makeCanvas(w, h);
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, w, h);
    x.drawImage(canvas, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.9);
  }

  /* ---------------- 提示词 ---------------- */
  function buildPrompt(W, H, extra) {
    const lines = [
      '你是一名资深平面设计还原与分层重构专家。请把这张设计图完整还原为「可编辑分层组件」JSON。',
      '图片尺寸：' + W + ' × ' + H + ' px（坐标原点在左上角，x 向右，y 向下；所有 x/y/w/h/size 都以该像素尺寸为单位，务必按真实像素估算）。',
      '',
      '只输出一个 JSON 对象，不要解释文字、不要 markdown 代码块。JSON 结构如下：',
      '{"background":"#rrggbb 或 transparent","components":[{"name":"组件名","layers":[图层...]}]}',
      '',
      '图层只允许三种类型：',
      '1) 文字：{"type":"text","name":"...","x":0,"y":0,"w":200,"h":48,"text":"原文","size":36,"bold":false,"italic":false,"color":"#rrggbb","align":"left|center|right","lineHeight":1.3,"letterSpacing":0,"opacity":1}',
      '2) 形状：{"type":"shape","name":"...","shape":"rect|square|ellipse|line|arrow|triangle|diamond|star","x":0,"y":0,"w":200,"h":120,"fill":"#rrggbb 或 none","stroke":"#rrggbb 或 none","strokeWidth":0,"radius":0,"opacity":1}',
      '3) 图片：{"type":"image","name":"...","x":0,"y":0,"w":200,"h":150}',
      '',
      '还原规则：',
      '- 纯色/圆角卡片、按钮底色、色块、分割线、装饰几何图形、标签胶囊用 shape（矩形圆角填 radius，分割线用 line 或极扁 rect）；',
      '- 所有可见文字（标题、正文、数字、百分比、标签、注释）必须逐字还原为 text，保留原文与标点，不得省略或改写；size 按图中文字实际高度估算，w 足够容纳整行文字（多行文字 w 为整段宽度，h 为首行位置到末行底部高度）；align 与图中一致；',
      '- 照片、插画、头像、Logo、图标、复杂渐变、折线图/柱状图/饼图等无法用纯色形状和文字精确还原的区域，用 image 框选（只给矩形区域 x/y/w/h，前端会自动从原图裁剪对应像素区域），框选要尽量贴合内容；',
      '- 先画底层（整图背景色块、卡片底色），再画上层内容（文字、图标、装饰）；同一组件内 layers 必须按从底到顶顺序排列；',
      '- components 按语义分组（建议 2~8 个组件，例如「背景」「顶部标题」「数据卡片」「图表」「底部说明」），按从整体到底层到局部的顺序排列，不要把整张图塞进一个组件；',
      '- 颜色尽量准确取色并用 #rrggbb；background 为整张图的底色（透明背景填 transparent）；',
      '- 不要编造图中不存在的元素；总图层数控制在 70 个以内。',
    ];
    if (extra) lines.push('', '【本次补充要求】' + extra);
    return lines.join('\n');
  }

  /* ---------------- JSON 解析容错 ---------------- */
  function parseJsonLoose(text) {
    let s = String(text == null ? '' : text).trim();
    s = s.replace(/^\uFEFF/, '');
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) s = s.slice(a, b + 1);
    s = s.replace(/,\s*([}\]])/g, '$1');
    try { return JSON.parse(s); } catch (e) { /* 继续尝试 */ }
    // 去掉 // 行注释与 /* */ 块注释再试一次
    const stripped = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n\r]*/g, '$1');
    return JSON.parse(stripped);
  }

  /* ---------------- 颜色 / 字体 ---------------- */
  function safeColor(v, fallback) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return fallback;
    const low = s.toLowerCase();
    if (low === 'none' || low === 'transparent') return low;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return s;
    if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/i.test(s)) return s;
    return fallback;
  }

  function mapFont(v) {
    const s = String(v == null ? '' : v).toLowerCase();
    if (!s) return 'AlibabaPuHuiTi';
    if (s.indexOf('yahei') >= 0 || s.indexOf('雅黑') >= 0) return 'Microsoft YaHei';
    if (s.indexOf('kai') >= 0 || s.indexOf('楷') >= 0) return 'KaiTi';
    if (s.indexOf('song') >= 0 || s.indexOf('serif') >= 0 || s.indexOf('宋') >= 0) return 'SimSun';
    if (s.indexOf('georgia') >= 0) return 'Georgia';
    if (s.indexOf('hei') >= 0 || s.indexOf('黑') >= 0) return 'SimHei';
    if (s.indexOf('source') >= 0 || s.indexOf('思源') >= 0) return 'SourceHanSansCN';
    return 'AlibabaPuHuiTi';
  }

  /* ---------------- 组件构建 ---------------- */
  const SHAPES = ['rect', 'square', 'ellipse', 'line', 'arrow', 'triangle', 'diamond', 'star'];
  const ALIGNS = ['left', 'center', 'right', 'justify'];

  function normalizeComponents(data) {
    let comps = Array.isArray(data && data.components) ? data.components : null;
    if (!comps && data && Array.isArray(data.layers)) comps = [{ name: '复刻组件', layers: data.layers }];
    if (!comps) comps = [];
    const out = [];
    comps.slice(0, 12).forEach(function (comp) {
      if (!comp) return;
      if (Array.isArray(comp)) { out.push({ name: '', layers: comp }); return; }
      const layers = Array.isArray(comp.layers) ? comp.layers : [];
      out.push({ name: comp.name || '', layers: layers });
    });
    return out;
  }

  function countImageItems(comps) {
    let n = 0;
    comps.forEach(function (c) {
      (c.layers || []).forEach(function (it) {
        if (it && String(it.type || '').toLowerCase() === 'image') n += 1;
      });
    });
    return n;
  }

  function buildReplica(data, target, sourceUrl, W, H) {
    const sx = target.bw / Math.max(1, W);
    const sy = target.bh / Math.max(1, H);
    const sc = (sx + sy) / 2;
    const mapX = (v) => target.bx + C.num(v, 0) * sx;
    const mapY = (v) => target.by + C.num(v, 0) * sy;

    function relBox(item, allowZero) {
      let rx = C.clamp(C.num(item.x, 0), 0, W);
      let ry = C.clamp(C.num(item.y, 0), 0, H);
      if (rx >= W - 0.5 || ry >= H - 0.5) return null;
      let rw = Math.max(0, C.num(item.w, 1));
      let rh = Math.max(0, C.num(item.h, 1));
      if (!allowZero) {
        if (rw < 0.5 || rh < 0.5) return null;
        rw = Math.max(1, rw);
        rh = Math.max(1, rh);
      } else if (rw < 0.5 && rh < 0.5) {
        return null;
      }
      rw = Math.min(rw, W - rx);
      rh = Math.min(rh, H - ry);
      if (!allowZero) {
        if (rw < 1 || rh < 1) return null;
      }
      return { x: rx, y: ry, w: rw, h: rh };
    }

    function buildOne(item) {
      if (!item || typeof item !== 'object') return null;
      const type = String(item.type || '').toLowerCase();
      const opacity = C.clamp(C.num(item.opacity, 1), 0, 1);
      const name = String(item.name || '').trim().slice(0, 40);

      if (type === 'text') {
        const rawText = String(item.text == null ? '' : item.text);
        if (!rawText.trim()) return null;
        const box = relBox(item, false);
        if (!box) return null;
        const size = Math.max(4, C.num(item.size, 16) * sc);
        const lh = C.clamp(C.num(item.lineHeight, 1.25), 0.8, 3);
        const ls = C.clamp(C.num(item.letterSpacing, 0) * sc, -5, 60);
        const align = ALIGNS.indexOf(String(item.align || '').toLowerCase()) >= 0 ? String(item.align).toLowerCase() : 'left';
        const layer = R.createLayer('text', {
          name: name || ('文字 · ' + rawText.replace(/\s+/g, ' ').slice(0, 14)),
          x: Math.round(mapX(box.x) * 100) / 100,
          y: Math.round(mapY(box.y) * 100) / 100,
          w: Math.max(4, Math.round(box.w * sx * 100) / 100),
          h: Math.max(4, Math.round(box.h * sy * 100) / 100),
          text: rawText,
          font: mapFont(item.font),
          size: Math.round(size * 100) / 100,
          bold: !!item.bold,
          italic: !!item.italic,
          color: safeColor(item.color, '#111827') === 'none' ? '#111827' : safeColor(item.color, '#111827'),
          align: align,
          lineHeight: lh,
          letterSpacing: Math.round(ls * 100) / 100,
          opacity: opacity,
        });
        return layer;
      }

      if (type === 'shape') {
        const shape = SHAPES.indexOf(String(item.shape || '').toLowerCase()) >= 0 ? String(item.shape).toLowerCase() : 'rect';
        const isLine = shape === 'line' || shape === 'arrow';
        const box = relBox(item, isLine);
        if (!box) return null;
        let strokeWidth = Math.max(0, C.num(item.strokeWidth, 0) * sc);
        if (isLine && strokeWidth <= 0) strokeWidth = Math.max(1, 8 * sc);
        let fill = safeColor(item.fill, isLine ? 'none' : '#2f6fed');
        let stroke = safeColor(item.stroke, 'none');
        if (isLine) {
          if (fill === 'none' && stroke === 'none') fill = '#111827';
          if (stroke === 'none' && fill !== 'none') stroke = fill;
        } else if (strokeWidth > 0 && stroke === 'none') {
          stroke = '#111827';
        }
        const layer = R.createLayer('shape', {
          name: name || ('形状 · ' + shape),
          shape: shape,
          x: Math.round(mapX(box.x) * 100) / 100,
          y: Math.round(mapY(box.y) * 100) / 100,
          w: Math.max(0.5, Math.round(box.w * sx * 100) / 100),
          h: Math.max(0.5, Math.round(box.h * sy * 100) / 100),
          fill: fill,
          stroke: stroke,
          strokeWidth: Math.round(strokeWidth * 100) / 100,
          radius: Math.max(0, Math.round(C.num(item.radius, 0) * sc * 100) / 100),
          opacity: opacity,
        });
        return layer;
      }

      if (type === 'image') {
        if (!sourceUrl) return null;
        const box = relBox(item, false);
        if (!box) return null;
        const layer = R.createLayer('image', {
          name: name || '图片块',
          x: Math.round(mapX(box.x) * 100) / 100,
          y: Math.round(mapY(box.y) * 100) / 100,
          w: Math.max(1, Math.round(box.w * sx * 100) / 100),
          h: Math.max(1, Math.round(box.h * sy * 100) / 100),
          src: sourceUrl,
          fit: 'stretch',
          crop: {
            x: C.clamp(box.x / Math.max(1, W), 0, 1),
            y: C.clamp(box.y / Math.max(1, H), 0, 1),
            w: C.clamp(box.w / Math.max(1, W), 0.0001, 1),
            h: C.clamp(box.h / Math.max(1, H), 0.0001, 1),
          },
          opacity: opacity,
        });
        return layer;
      }

      return null;
    }

    const comps = normalizeComponents(data);
    const children = [];
    let leafCount = 0;

    const bg = safeColor(data && data.background, 'transparent');
    if (bg && bg !== 'transparent' && bg !== 'none') {
      const bgLayer = R.createLayer('shape', {
        name: '背景底色', shape: 'rect',
        x: target.bx, y: target.by, w: target.bw, h: target.bh,
        fill: bg, stroke: 'none', strokeWidth: 0, radius: 0,
      });
      children.push(R.createLayer('group', { name: '背景', children: [bgLayer], expanded: true }));
      leafCount += 1;
    }

    let total = leafCount;
    comps.forEach(function (comp, ci) {
      if (total >= 120) return;
      const layers = [];
      const items = (comp.layers || []).slice(0, 50);
      for (let i = 0; i < items.length; i++) {
        if (total >= 120) break;
        const l = buildOne(items[i]);
        if (!l) continue;
        layers.push(l);
        total += 1;
      }
      if (!layers.length) return;
      children.push(R.createLayer('group', {
        name: String(comp.name || ('组件 ' + (ci + 1))).slice(0, 40),
        children: layers,
        expanded: true,
      }));
      leafCount += layers.length;
    });

    if (!children.length) return null;
    return { children: children, leafCount: leafCount, groupCount: children.length };
  }

  /* ---------------- 主流程 ---------------- */
  async function goReplicate() {
    if (busy) { Ap.toast('正在复刻，请稍候…'); return; }
    const A = api();
    if (!A || typeof A.visionChat !== 'function') {
      setStatus('未检测到平台 AI 模块（请确认从平台内打开画布）。');
      return;
    }
    let ready = null;
    try {
      ready = typeof A.visionReady === 'function' ? A.visionReady() : { ok: true, model: '' };
    } catch (e) {
      ready = { ok: false, reason: String((e && e.message) || e) };
    }
    if (!ready || !ready.ok) {
      setStatus('视觉模型不可用：' + ((ready && ready.reason) || '请先在「AI 配置」中选择支持看图的文本模型') + '。');
      return;
    }
    if (!S.doc) { setStatus('当前没有打开的画布。'); return; }

    const target = pickTarget();
    if (!target) { setStatus('没有可复刻的目标。'); return; }
    const keep = !!($('aiRepKeep') && $('aiRepKeep').checked);
    const extra = (($('aiRepPrompt') && $('aiRepPrompt').value) || '').trim();

    if (repAbort) { try { repAbort.abort(); } catch (e) { /* ignore */ } }
    repAbort = new AbortController();
    const signal = repAbort.signal;
    busy = true;
    const goBtn = $('aiRepGo'), stopBtn = $('aiRepStop');
    if (goBtn) goBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;

    try {
      setStatus('正在渲染目标图片…');
      const canvas = await renderTarget(target);
      if (signal.aborted) throw Object.assign(new Error('已停止复刻'), { name: 'AbortError' });
      const W = canvas.width, H = canvas.height;

      setStatus('视觉模型（' + (ready.model || '') + '）正在识别版式与文字…');
      const messages = [
        { role: 'system', content: '你是平面设计还原与分层重构专家。只输出严格 JSON，不要解释、不要 markdown 代码块。' },
        { role: 'user', content: [
          { type: 'text', text: buildPrompt(W, H, extra) },
          { type: 'image_url', image_url: { url: visionDataUrl(canvas) } },
        ] },
      ];
      const reply = await A.visionChat({ messages: messages, temperature: 0, maxTokens: 6000, signal: signal });
      if (signal.aborted) throw Object.assign(new Error('已停止复刻'), { name: 'AbortError' });

      let data = null;
      try {
        data = parseJsonLoose(reply);
      } catch (e) {
        throw new Error('模型返回内容不是有效 JSON：' + String((e && e.message) || e).slice(0, 80));
      }
      const comps = normalizeComponents(data);
      if (!comps.length) throw new Error('模型没有识别出任何可复刻的组件');

      let sourceUrl = '';
      if (countImageItems(comps) > 0) {
        setStatus('正在保存图片区域素材…');
        let dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.length > 18 * 1024 * 1024) dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        sourceUrl = await Ap.uploadDataUrl(dataUrl);
      }
      if (signal.aborted) throw Object.assign(new Error('已停止复刻'), { name: 'AbortError' });

      setStatus('正在生成可编辑组件…');
      const built = buildReplica(data, target, sourceUrl, W, H);
      if (!built) throw new Error('模型返回的图层全部无效，未能生成组件');

      const doc = S.doc;
      const outer = R.createLayer('group', {
        name: 'AI 复刻 · ' + String(target.label).slice(0, 26),
        children: built.children,
        expanded: true,
      });
      doc.layers.push(outer);
      if (!keep && target.kind === 'layer' && target.layer) {
        target.layer.visible = false;
      }
      S.selectedId = outer.id;
      if (S.psdSelTextIdx !== null || S.psdSelUnitId !== null) {
        S.psdSelTextIdx = null;
        S.psdSelUnitId = null;
      }
      Ap.pushHistory();
      Ap.rebuildAll();
      Ap.scheduleRender();
      Ap.markDirty();
      const msg = '复刻完成：' + built.groupCount + ' 个组件 / ' + built.leafCount + ' 个可编辑图层，已叠加到画布。';
      setStatus(msg + (keep ? '' : ' 原图层已隐藏（可在图层面板重新显示）。'));
      Ap.toast('AI 组件复刻完成');
    } catch (e) {
      if (e && e.name === 'AbortError') {
        setStatus('已停止复刻。');
      } else {
        setStatus('复刻失败：' + String((e && e.message) || e));
      }
    } finally {
      busy = false;
      repAbort = null;
      if (goBtn) goBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;
    }
  }

  function bind() {
    const go = $('aiRepGo');
    if (go) go.addEventListener('click', goReplicate);
    const stop = $('aiRepStop');
    if (stop) stop.addEventListener('click', () => { if (repAbort) { try { repAbort.abort(); } catch (e) { /* ignore */ } } });
    const A = api();
    if (A && A.hydrateConfig) {
      Promise.resolve().then(() => A.hydrateConfig()).catch(() => {}).then(refreshConfig);
    }
    window.addEventListener('ai-config-changed', refreshConfig);
    refreshConfig();
    refreshTarget();
  }

  window.PSReplicate = {
    refreshTarget: refreshTarget,
    refreshConfig: refreshConfig,
    goReplicate: goReplicate,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
