// PS 画布 · 交互层（工具栏 / 画布拖动缩放旋转 / 裁剪 / 蒙版画笔 / PSD 组件拖拽 / 快捷键 / 悬浮层）
(function () {
  const C = window.PSCore;
  const R = window.PSRender;
  const Ap = window.PSApp;
  const S = Ap.S;
  const $ = Ap.$;

  const TOOL_NAMES = {
    select: '选择工具', hand: '抓手工具', text: '文字工具', shape: '形状工具', image: '图片工具',
    adjust: '调整图层', crop: '裁剪工具', canvas: '画布拉伸 / 尺寸', maskbrush: '蒙版画笔', group: '图层组',
  };
  const HINTS = {
    select: '拖动移动 · 控制点缩放（Shift 等比）· 上方圆点旋转 · 组内图层可直接点选拖动 · 选中组后拖动整体移动（Alt 点选子层 / Ctrl 点击选组）· 右键图层可编组/拆组',
    hand: '拖动平移画布；任意工具下按住空格或鼠标中键也可临时平移',
    text: '在画布上点击放置文字图层',
    shape: '在画布上拖拽绘制形状；单击使用默认尺寸',
    image: '在画布上点击放置图片图层',
    adjust: '在画布上点击添加调整图层',
    crop: '在画布上拖拽框选裁剪区域，Enter 应用 / Esc 取消',
    canvas: '拖拽画布四边 / 四角控制点拉伸画布（拖左侧或上侧会整体平移画布内容）· 也可在上方输入宽高 px 后点「应用尺寸」或回车',
    maskbrush: '按住拖动涂抹蒙版显示图层；Alt 或右键擦除',
    group: '点击画布：将当前选中图层编组；未选中时新建空图层组',
  };
  const SHAPE_NAMES = {
    rect: '矩形', square: '正方形', ellipse: '椭圆', line: '直线', arrow: '箭头',
    triangle: '三角形', diamond: '菱形', star: '星形',
  };

  let drag = null;
  let preview = null;
  let brush = null;
  let brushCursor = null;
  let spaceDown = false;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function kUnit() { return 1 / Math.max(0.04, S.zoom || 1); }
  function fwd(x, y, cx, cy, deg) {
    if (!deg) return { x: x, y: y };
    const rad = (deg * Math.PI) / 180;
    const dx = x - cx, dy = y - cy;
    return { x: cx + dx * Math.cos(rad) - dy * Math.sin(rad), y: cy + dx * Math.sin(rad) + dy * Math.cos(rad) };
  }
  function clampToDoc(pt) {
    const doc = S.doc;
    if (!doc) return pt;
    return { x: clamp(pt.x, 0, doc.width), y: clamp(pt.y, 0, doc.height) };
  }
  function strokeDashRect(ctx, x, y, w, h, color, lw, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.setLineDash(dash || []);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  /* ---------------- 悬浮层（overlay） ---------------- */
  function layerHandleGeom(l) {
    const b = R.layerBounds(l);
    if (!b) return null;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const deg = C.num(l.rotation, 0);
    const local = {
      nw: [b.x, b.y], n: [cx, b.y], ne: [b.x + b.w, b.y], e: [b.x + b.w, cy],
      se: [b.x + b.w, b.y + b.h], s: [cx, b.y + b.h], sw: [b.x, b.y + b.h], w: [b.x, cy],
    };
    const zoom = Math.max(0.04, S.zoom || 1);
    const rotR = 26 / zoom;
    const map = (p) => fwd(p[0], p[1], cx, cy, deg);
    const pts = {};
    Object.keys(local).forEach((key) => {
      const q = map(local[key]);
      pts[key] = { x: q.x, y: q.y };
    });
    const rot = map([cx, b.y - rotR]);
    return { b: b, cx: cx, cy: cy, deg: deg, pts: pts, rot: { x: rot.x, y: rot.y }, radius: 10 / zoom };
  }

  function drawSelectedLayer(ctx, l, k) {
    if (!l) return;
    const g = layerHandleGeom(l);
    if (!g) return;
    const col = l.locked ? '#ff9f43' : '#4c8dff';
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.5 * k;
    ctx.beginPath();
    ctx.moveTo(g.pts.nw.x, g.pts.nw.y);
    ctx.lineTo(g.pts.ne.x, g.pts.ne.y);
    ctx.lineTo(g.pts.se.x, g.pts.se.y);
    ctx.lineTo(g.pts.sw.x, g.pts.sw.y);
    ctx.closePath();
    ctx.stroke();
    if (l.type !== 'group' && !l.locked) {
      ctx.beginPath();
      ctx.moveTo(g.pts.n.x, g.pts.n.y);
      ctx.lineTo(g.rot.x, g.rot.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(g.rot.x, g.rot.y, 4.5 * k, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
      Object.keys(g.pts).forEach((key) => {
        const p = g.pts[key];
        ctx.beginPath();
        ctx.rect(p.x - 3.5 * k, p.y - 3.5 * k, 7 * k, 7 * k);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2 * k;
        ctx.stroke();
      });
    }
    ctx.restore();
  }

  function drawShapePreview(ctx, k) {
    if (!preview) return;
    const r = preview;
    const o = S.options;
    const isLine = o.shape === 'line' || o.shape === 'arrow';
    ctx.save();
    if (isLine) {
      const sw = Math.max(2, C.num(o.shapeStrokeWidth, 0) || 8);
      ctx.strokeStyle = o.shapeStroke || o.shapeFill || '#e11d48';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = sw;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(r.x, r.y);
      ctx.lineTo(r.x + r.w, r.y + r.h);
      ctx.stroke();
      if (o.shape === 'arrow') {
        const ang = Math.atan2(r.h, r.w), hd = Math.max(16, sw * 4.5);
        const tx = r.x + r.w, ty = r.y + r.h;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - hd * Math.cos(ang - 0.48), ty - hd * Math.sin(ang - 0.48));
        ctx.lineTo(tx - hd * Math.cos(ang + 0.48), ty - hd * Math.sin(ang + 0.48));
        ctx.closePath();
        ctx.fill();
      }
    } else {
      const x = Math.min(r.x, r.x + r.w), y = Math.min(r.y, r.y + r.h);
      const w = Math.abs(r.w), h = Math.abs(r.h);
      ctx.fillStyle = 'rgba(47,111,237,0.22)';
      ctx.fillRect(x, y, w, h);
      strokeDashRect(ctx, x, y, w, h, '#4c8dff', 1.5 * k, [6 * k, 4 * k]);
    }
    ctx.restore();
  }

  function drawCropOverlay(ctx, doc, k) {
    if (!S.cropRect) return;
    const r = S.cropRect;
    const x = Math.min(r.x, r.x + r.w), y = Math.min(r.y, r.y + r.h);
    const w = Math.abs(r.w), h = Math.abs(r.h);
    if (w < 0.5 || h < 0.5) return;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, doc.width, y);
    ctx.fillRect(0, y + h, doc.width, doc.height - (y + h));
    ctx.fillRect(0, y, x, h);
    ctx.fillRect(x + w, y, doc.width - (x + w), h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5 * k;
    ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1 * k;
    for (let i = 1; i < 3; i++) {
      const gx = x + (w * i) / 3;
      ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + h); ctx.stroke();
      const gy = y + (h * i) / 3;
      ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); ctx.stroke();
    }
    ctx.restore();
  }

  function drawPsdOverlay(ctx, doc, k) {
    const fid = doc.fidelity;
    if (!fid || fid.enabled === false || !S.fx || !S.fx.ready) return;
    const st = S.fx.state;
    const ox = C.num(fid.ox, 0), oy = C.num(fid.oy, 0);
    if (S.psdSelTextIdx !== null && S.psdSelTextIdx !== undefined) {
      const l = (S.fx.LAYERS || []).find((x) => x.idx === Number(S.psdSelTextIdx));
      if (l && l.patch_box && !(st.hiddenT && st.hiddenT[l.idx])) {
        const owner = S.fx.owner && S.fx.owner.owner ? S.fx.owner.owner[l.idx] : undefined;
        const off = owner !== undefined && st.drags && st.drags[owner] ? st.drags[owner] : { dx: 0, dy: 0 };
        const pb = l.patch_box;
        strokeDashRect(ctx, ox + pb[0] + C.num(off.dx, 0), oy + pb[1] + C.num(off.dy, 0), pb[2] - pb[0], pb[3] - pb[1], '#22d3ee', 2 * k, [6 * k, 4 * k]);
      }
    }
    if (S.psdSelUnitId !== null && S.psdSelUnitId !== undefined) {
      const u = S.fx.UBY && S.fx.UBY[S.psdSelUnitId];
      if (u && u.box) {
        const off = (st.drags && st.drags[u.id]) || { dx: 0, dy: 0 };
        const b = u.box;
        strokeDashRect(ctx, ox + b[0] + C.num(off.dx, 0), oy + b[1] + C.num(off.dy, 0), b[2] - b[0], b[3] - b[1], '#22d3ee', 2.5 * k, [8 * k, 5 * k]);
      }
    }
  }

  function drawBrushCursor(ctx, k) {
    if (!brushCursor) return;
    const b = brushCursor;
    ctx.save();
    ctx.strokeStyle = b.erase ? '#ff6b6b' : '#ffffff';
    ctx.lineWidth = 1.5 * k;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.stroke();
    if (b.feather > 0) {
      ctx.setLineDash([4 * k, 4 * k]);
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(1, b.r * (1 - b.feather)), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  Ap.drawOverlay = function () {
    const doc = S.doc;
    const ov = Ap.els.overlay;
    if (!doc || !ov) return;
    if (ov.width !== doc.width || ov.height !== doc.height) {
      ov.width = doc.width;
      ov.height = doc.height;
    }
    const ctx = ov.getContext('2d');
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, doc.width, doc.height);
    const k = kUnit();
    if (!inline) {
      drawPsdOverlay(ctx, doc, k);
      const sel = Ap.getSelected();
      if (sel && sel.type !== 'adjustment' && S.tool !== 'canvas') drawSelectedLayer(ctx, sel, k);
    }
    drawShapePreview(ctx, k);
    drawCropOverlay(ctx, doc, k);
    drawBrushCursor(ctx, k);
    ctx.restore();
  };

  /* ---------------- 工具选项条 ---------------- */
  function ensureOptBox() {
    let box = $('psToolOpts');
    if (!box) {
      box = document.createElement('div');
      box.id = 'psToolOpts';
      box.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap';
      const host = $('toolOptions');
      if (host) host.appendChild(box);
    }
    return box;
  }

  function refreshToolOptions() {
    const tool = S.tool;
    const host = $('toolOptions');
    const txt = $('toolOptionsText');
    const box = ensureOptBox();
    const ca = $('btnCropApply'), cc = $('btnCropCancel');
    if (ca) ca.style.display = tool === 'crop' ? '' : 'none';
    if (cc) cc.style.display = tool === 'crop' ? '' : 'none';
    if (txt) txt.textContent = HINTS[tool] || '';
    if (!host || !box) return;
    if (tool === 'select' || tool === 'hand') {
      host.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    host.style.display = 'flex';
    const o = S.options;
    if (tool === 'canvas') {
      const doc = S.doc;
      box.innerHTML =
        '<label class="ps-muted">宽 <input type="number" id="optCanvasW" min="64" max="12000" step="1" style="width:78px" value="' + Math.round(doc ? doc.width : 0) + '"></label>' +
        '<label class="ps-muted">高 <input type="number" id="optCanvasH" min="64" max="12000" step="1" style="width:78px" value="' + Math.round(doc ? doc.height : 0) + '"></label>' +
        '<button class="ps-btn sm primary" id="optCanvasApply">应用尺寸</button>';
      syncCanvasSize();
      return;
    }
    if (tool === 'shape') {
      const shapeOpts = Object.keys(SHAPE_NAMES).map((k) => '<option value="' + k + '"' + (o.shape === k ? ' selected' : '') + '>' + SHAPE_NAMES[k] + '</option>').join('');
      box.innerHTML =
        '<label class="ps-muted">形状 <select id="optShape">' + shapeOpts + '</select></label>' +
        '<label class="ps-muted">填充 <input type="color" id="optShapeFill" value="' + escAttr(o.shapeFill) + '"></label>' +
        '<label class="ps-muted">描边 <input type="color" id="optShapeStroke" value="' + escAttr(o.shapeStroke) + '"></label>' +
        '<label class="ps-muted">线宽 <input type="number" id="optShapeStrokeW" min="0" max="200" step="1" style="width:64px" value="' + C.num(o.shapeStrokeWidth, 0) + '"></label>';
    } else if (tool === 'maskbrush') {
      box.innerHTML =
        '<label class="ps-muted">大小 <input type="range" id="optBrushSize" min="4" max="400" step="1" value="' + C.num(o.brushSize, 80) + '"> <span id="optBrushSizeVal">' + Math.round(C.num(o.brushSize, 80)) + '</span></label>' +
        '<label class="ps-muted">边缘 <input type="range" id="optBrushFeather" min="0" max="1" step="0.05" value="' + C.num(o.brushFeather, 0.45) + '"> <span id="optBrushFeatherVal">' + Math.round(C.num(o.brushFeather, 0.45) * 100) + '%</span></label>';
    } else {
      box.innerHTML = '';
    }
  }
  function escAttr(v) { return String(v == null ? '' : v).replace(/"/g, '&quot;'); }

  function bindToolOptions() {
    const host = $('toolOptions');
    if (!host) return;
    const onOpt = (e) => {
      const id = e.target && e.target.id;
      if (!id) return;
      const o = S.options;
      if (id === 'optShape') o.shape = e.target.value;
      else if (id === 'optShapeFill') o.shapeFill = e.target.value;
      else if (id === 'optShapeStroke') o.shapeStroke = e.target.value;
      else if (id === 'optShapeStrokeW') o.shapeStrokeWidth = Math.max(0, C.num(e.target.value, 0));
      else if (id === 'optBrushSize') {
        o.brushSize = Math.max(4, C.num(e.target.value, 80));
        const v = $('optBrushSizeVal');
        if (v) v.textContent = Math.round(o.brushSize);
        if (brushCursor) { brushCursor.r = o.brushSize / 2; Ap.drawOverlay(); }
      } else if (id === 'optBrushFeather') {
        o.brushFeather = clamp(C.num(e.target.value, 0.45), 0, 1);
        const v = $('optBrushFeatherVal');
        if (v) v.textContent = Math.round(o.brushFeather * 100) + '%';
        if (brushCursor) { brushCursor.feather = o.brushFeather; Ap.drawOverlay(); }
      } else if (id === 'optCanvasW' || id === 'optCanvasH') {
        if (e.type === 'change') applyCanvasInputs();
      }
    };
    host.addEventListener('input', onOpt);
    host.addEventListener('change', onOpt);
    host.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'optCanvasApply') applyCanvasInputs();
    });
  }

  /* ---------------- 工具切换 / 光标 ---------------- */
  function cursorForTool(tool) {
    if (tool === 'hand') return 'grab';
    if (tool === 'text') return 'text';
    if (tool === 'shape' || tool === 'crop' || tool === 'image' || tool === 'adjust' || tool === 'maskbrush') return 'crosshair';
    if (tool === 'group') return 'pointer';
    return 'default';
  }
  function updateCursor(panning) {
    const board = Ap.els.board;
    if (!board) return;
    if (panning || (drag && drag.kind === 'pan')) { board.style.cursor = 'grabbing'; return; }
    if (spaceDown) { board.style.cursor = 'grab'; return; }
    board.style.cursor = cursorForTool(S.tool);
  }

  function setTool(name) {
    if (!name) return;
    if (inline) finishInline(true);
    if (S.tool === 'crop' && name !== 'crop') S.cropRect = null;
    if (name !== 'maskbrush') brushCursor = null;
    S.tool = name;
    document.querySelectorAll('.ps-toolbar [data-tool]').forEach((b) => {
      b.classList.toggle('on', b.getAttribute('data-tool') === name);
    });
    const st = $('statusTool');
    if (st) st.textContent = TOOL_NAMES[name] || name;
    const hint = $('statusHint');
    if (hint) hint.textContent = HINTS[name] || '';
    refreshToolOptions();
    syncCanvasSize();
    updateCursor();
    Ap.drawOverlay();
    Ap.scheduleRender();
  }

  /* ---------------- 选择 / 图层创建 ---------------- */
  function clearPsdSel() {
    const had = S.psdSelTextIdx !== null || S.psdSelUnitId !== null;
    S.psdSelTextIdx = null;
    S.psdSelUnitId = null;
    if (had) Ap.rebuildPSD();
  }
  function deselectAll() {
    S.selectedId = null;
    S.psdSelTextIdx = null;
    S.psdSelUnitId = null;
    Ap.rebuildLayers();
    if (Ap.rebuildProps) Ap.rebuildProps();
    Ap.rebuildPSD();
    if (Ap.refreshAI) Ap.refreshAI();
    Ap.drawOverlay();
  }
  function setInputVal(prop, val) {
    const els = document.querySelectorAll('#propsBody [data-prop="' + prop + '"]');
    els.forEach((el) => {
      if (el.dataset.scope === 'doc') return;
      el.value = Math.round(val * 100) / 100;
    });
  }
  // PSD 原稿文字层移动时，同步平移其校准编辑框，避免编辑/提交时跳回导入位置
  function syncEditBoxMove(l, dx, dy) {
    if (!l || l.type !== 'text' || !l.psdSrc || !l.editBox) return;
    l.editBox.x = C.num(l.editBox.x, 0) + dx;
    l.editBox.y = C.num(l.editBox.y, 0) + dy;
  }
  function collectStarts(layer) {
    if (layer.type === 'group') {
      const arr = [];
      (layer.children || []).forEach((c) => arr.push(...collectStarts(c)));
      return arr;
    }
    return [{ l: layer, x: C.num(layer.x, 0), y: C.num(layer.y, 0) }];
  }
  function translateAllLayers(layers, dx, dy) {
    (layers || []).forEach((l) => {
      if (l.type === 'group') {
        translateAllLayers(l.children, dx, dy);
        if (l.x !== undefined) l.x = C.num(l.x, 0) + dx;
        if (l.y !== undefined) l.y = C.num(l.y, 0) + dy;
      } else if (l.type !== 'adjustment') {
        l.x = C.num(l.x, 0) + dx;
        l.y = C.num(l.y, 0) + dy;
        syncEditBoxMove(l, dx, dy);
      }
    });
  }

  /* ---------------- 画布拉伸 / 尺寸 ---------------- */
  function syncCanvasSize() {
    const doc = S.doc;
    const handles = $('canvasHandles');
    if (handles) handles.classList.toggle('on', S.tool === 'canvas' && !!doc);
    const board = Ap.els.board;
    if (board) board.classList.toggle('ps-canvas-active', S.tool === 'canvas');
    if (!doc) return;
    const setVal = (el, v) => {
      if (el && document.activeElement !== el) el.value = v;
    };
    setVal($('optCanvasW'), doc.width);
    setVal($('optCanvasH'), doc.height);
    document.querySelectorAll('#propsBody [data-scope="doc"][data-prop="width"]').forEach((el) => setVal(el, doc.width));
    document.querySelectorAll('#propsBody [data-scope="doc"][data-prop="height"]').forEach((el) => setVal(el, doc.height));
  }

  function applyCanvasInputs() {
    const doc = S.doc;
    if (!doc) return;
    const wEl = $('optCanvasW'), hEl = $('optCanvasH');
    const w = clamp(Math.round(C.num(wEl && wEl.value, doc.width)), 64, 12000);
    const h = clamp(Math.round(C.num(hEl && hEl.value, doc.height)), 64, 12000);
    if (w === doc.width && h === doc.height) { syncCanvasSize(); return; }
    doc.width = w;
    doc.height = h;
    Ap.pushHistory();
    if (Ap.rebuildProps) Ap.rebuildProps();
    if (Ap.rebuildPSD) Ap.rebuildPSD();
    Ap.scheduleRender();
    Ap.markDirty();
    syncCanvasSize();
    Ap.toast('画布尺寸已改为 ' + w + ' × ' + h + ' px');
  }

  function startCanvasResize(e, dir) {
    const doc = S.doc;
    if (!doc) return;
    cancelDrag();
    drag = {
      kind: 'canvasresize', dir: dir || '',
      sx: e.clientX, sy: e.clientY,
      zoom0: S.zoom || 1,
      w0: doc.width, h0: doc.height,
      appliedW: doc.width, appliedH: doc.height,
      moved: false,
    };
  }

  function handleCanvasResizeMove(e) {
    const doc = S.doc, d = drag;
    if (!doc || !d) return;
    const z = Math.max(0.04, d.zoom0 || 1);
    const dx = (e.clientX - d.sx) / z;
    const dy = (e.clientY - d.sy) / z;
    const dir = d.dir || '';
    const hasE = dir.indexOf('e') >= 0, hasW = dir.indexOf('w') >= 0;
    const hasS = dir.indexOf('s') >= 0, hasN = dir.indexOf('n') >= 0;
    let newW = d.appliedW, newH = d.appliedH;
    if (hasE) newW = clamp(Math.round(d.w0 + dx), 64, 12000);
    else if (hasW) newW = clamp(Math.round(d.w0 - dx), 64, 12000);
    if (hasS) newH = clamp(Math.round(d.h0 + dy), 64, 12000);
    else if (hasN) newH = clamp(Math.round(d.h0 - dy), 64, 12000);
    if (newW === d.appliedW && newH === d.appliedH) return;
    const stepX = hasW ? newW - d.appliedW : 0;
    const stepY = hasN ? newH - d.appliedH : 0;
    if (stepX || stepY) {
      translateAllLayers(doc.layers, stepX, stepY);
      if (doc.fidelity) {
        doc.fidelity.ox = C.num(doc.fidelity.ox, 0) + stepX;
        doc.fidelity.oy = C.num(doc.fidelity.oy, 0) + stepY;
        S.fxDirty = true;
        const oxEl = $('fxOx'), oyEl = $('fxOy');
        if (oxEl && document.activeElement !== oxEl) oxEl.value = doc.fidelity.ox;
        if (oyEl && document.activeElement !== oyEl) oyEl.value = doc.fidelity.oy;
      }
    }
    doc.width = newW;
    doc.height = newH;
    d.appliedW = newW;
    d.appliedH = newH;
    d.moved = true;
    Ap.drawOverlay();
    Ap.scheduleRender();
  }

  // 返回最上层命中的具体图层（组也继续向下找，保证组内每一层都能单独选中/拖动）
  function hitSelectable(layers, x, y) {
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (!l || l.visible === false || l.locked) continue;
      if (l.type === 'adjustment') continue;
      if (l.type === 'group') {
        const child = hitSelectable(l.children || [], x, y);
        if (child) return child;
        continue;
      }
      if (R.pointInLayer(l, x, y)) return l;
    }
    return null;
  }

  // 由外到内返回包含指定图层的祖先组
  function groupChainOf(layers, id, chain) {
    const out = chain || [];
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (!l) continue;
      if (l.id === id) return out;
      if (l.type === 'group') {
        const r = groupChainOf(l.children || [], id, out.concat([l]));
        if (r) return r;
      }
    }
    return null;
  }

  function isInsideGroup(group, id) {
    if (!group || group.type !== 'group') return false;
    return !!R.locate(group.children || [], id);
  }

  function psdHit(pt) {
    const doc = S.doc;
    const fx = S.fx;
    if (!doc || !fx || !fx.ready || !doc.fidelity || doc.fidelity.enabled === false) return null;
    const st = fx.state;
    const ox = C.num(doc.fidelity.ox, 0), oy = C.num(doc.fidelity.oy, 0);
    const ownerMap = (fx.owner && fx.owner.owner) || {};
    const cands = [];
    const addCand = (type, id, area, rect) => {
      if (pt.x >= rect[0] && pt.x <= rect[2] && pt.y >= rect[1] && pt.y <= rect[3]) {
        cands.push({ type: type, id: id, area: area, rect: rect });
      }
    };
    (fx.UNITS || []).forEach((u) => {
      if (st.hiddenU && st.hiddenU[u.id]) return;
      const b = u.box;
      if (!b) return;
      const off = (st.drags && st.drags[u.id]) || { dx: 0, dy: 0 };
      const x = ox + b[0] + C.num(off.dx, 0), y = oy + b[1] + C.num(off.dy, 0);
      const w = b[2] - b[0], h = b[3] - b[1];
      addCand('unit', u.id, w * h, [x, y, x + w, y + h]);
    });
    (fx.LAYERS || []).forEach((l) => {
      if (st.hiddenT && st.hiddenT[l.idx]) return;
      const pb = l.patch_box || l.bbox;
      if (!pb) return;
      const owner = ownerMap[l.idx];
      let off = { dx: 0, dy: 0 };
      let type = 'text', id = l.idx;
      if (owner !== undefined) {
        if (st.hiddenU && st.hiddenU[owner]) return;
        if (!fx.UBY || !fx.UBY[owner]) return;
        off = (st.drags && st.drags[owner]) || { dx: 0, dy: 0 };
        type = 'unit'; id = owner;
      }
      const x = ox + pb[0] + C.num(off.dx, 0), y = oy + pb[1] + C.num(off.dy, 0);
      const w = pb[2] - pb[0], h = pb[3] - pb[1];
      addCand(type, id, w * h, [x, y, x + w, y + h]);
    });
    if (!cands.length) return null;
    cands.sort((a, b) => a.area - b.area);
    return cands[0];
  }

  // 仅命中 PSD 原稿文字层（含单元内的文字层），返回最小区域层的 idx
  function psdTextHitAt(pt) {
    const doc = S.doc, fx = S.fx;
    if (!doc || !fx || !fx.ready || !doc.fidelity || doc.fidelity.enabled === false) return null;
    const st = fx.state || C.stateOf(fx);
    const ox = C.num(doc.fidelity.ox, 0), oy = C.num(doc.fidelity.oy, 0);
    const ownerMap = (fx.owner && fx.owner.owner) || {};
    const cands = [];
    (fx.LAYERS || []).forEach((l) => {
      if (st.hiddenT && st.hiddenT[l.idx]) return;
      const pb = l.patch_box || l.bbox;
      if (!pb) return;
      const owner = ownerMap[l.idx];
      let off = { dx: 0, dy: 0 };
      if (owner !== undefined) {
        if (st.hiddenU && st.hiddenU[owner]) return;
        off = (st.drags && st.drags[owner]) || { dx: 0, dy: 0 };
      }
      const x = ox + pb[0] + C.num(off.dx, 0), y = oy + pb[1] + C.num(off.dy, 0);
      const w = pb[2] - pb[0], h = pb[3] - pb[1];
      if (pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h) cands.push({ idx: l.idx, area: w * h });
    });
    if (!cands.length) return null;
    cands.sort((a, b) => a.area - b.area);
    return cands[0].idx;
  }

  function selectPsdUnit(uid) {
    S.psdSelUnitId = uid;
    S.psdSelTextIdx = null;
    S.selectedId = null;
    if (S.fx) C.ensureUnitImages(S.fx, uid);
    Ap.rebuildLayers();
    if (Ap.rebuildProps) Ap.rebuildProps();
    Ap.rebuildPSD();
    if (Ap.refreshAI) Ap.refreshAI();
    Ap.drawOverlay();
  }
  function selectPsdText(idx) {
    S.psdSelTextIdx = idx;
    S.psdSelUnitId = null;
    S.selectedId = null;
    Ap.rebuildLayers();
    if (Ap.rebuildProps) Ap.rebuildProps();
    Ap.rebuildPSD();
    if (Ap.refreshAI) Ap.refreshAI();
    Ap.drawOverlay();
  }

  function openTab(name) {
    const btn = document.querySelector('.ps-dock-tabs button[data-tab="' + name + '"]');
    if (btn && !btn.classList.contains('on')) btn.click();
  }
  function focusProp(prop) {
    setTimeout(() => {
      const el = document.querySelector('#propsBody [data-prop="' + prop + '"]');
      if (el) { el.focus(); if (el.select) el.select(); }
    }, 40);
  }

  /* ---------------- 画布内联文字编辑（双击文字直接改） ---------------- */
  let inline = null;

  function psdTextRect(l) {
    const doc = S.doc, fx = S.fx, st = C.stateOf(fx);
    const f = (doc && doc.fidelity) || {};
    const ox = C.num(f.ox, 0), oy = C.num(f.oy, 0);
    const pb = l.patch_box || l.bbox || [0, 0, 10, 10];
    const owner = fx.owner && fx.owner.owner ? fx.owner.owner[l.idx] : undefined;
    const off = (owner !== undefined && st.drags && st.drags[owner]) ? st.drags[owner] : { dx: 0, dy: 0 };
    return {
      x: ox + pb[0] + C.num(off.dx, 0),
      y: oy + pb[1] + C.num(off.dy, 0),
      w: Math.max(1, pb[2] - pb[0]),
      h: Math.max(1, pb[3] - pb[1]),
    };
  }

  function psdBandHeight(l, mx) {
    const bands = l.bands || [];
    const g = [];
    for (let i = 1; i < bands.length; i++) {
      const d = bands[i].y0 - bands[i - 1].y0;
      if (d > 2) g.push(d);
    }
    g.sort((a, b) => a - b);
    if (g.length) return g[Math.floor(g.length / 2)];
    return Math.max(mx * 1.18, Math.min(Math.max(1, l.bbox[3] - l.bbox[1]), mx * 1.6));
  }

  function createInlineTA(value) {
    const ta = document.createElement('textarea');
    ta.className = 'ps-inline-editor';
    ta.value = value;
    ta.spellcheck = false;
    ta.setAttribute('wrap', 'soft');
    ta.style.cssText = 'position:absolute;z-index:40;margin:0;padding:0;border:0;border-radius:2px;' +
      'background:transparent;outline:none;resize:none;overflow:hidden;box-sizing:border-box;' +
      'white-space:pre-wrap;word-break:break-word;color:#111827;box-shadow:0 0 0 1.5px #4c8dff;caret-color:#4c8dff;';
    return ta;
  }

  function styleLayerEditor(ed) {
    const l = ed.layer, ta = ed.ta;
    const z = Math.max(0.04, S.zoom || 1);
    const b = R.layerBounds(l) || { x: C.num(l.x, 0), y: C.num(l.y, 0), w: Math.max(1, C.num(l.w, 1)), h: Math.max(1, C.num(l.h, 1)) };
    const bx = b.x, by = b.y;
    const bw = Math.max(1, b.w), bh = Math.max(1, b.h);
    const rot = C.num(l.rotation, 0);
    // 编辑期间图层保持可见、由画布实时排版绘制文字；编辑框文字透明、只负责光标与选区，
    // 几何/字体/行高/字距与 layoutText 输出保持一致（无 border/padding，避免挤掉排版宽度）
    ta.classList.add('ps-inline-live');
    ta.style.left = (bx * z) + 'px';
    ta.style.top = (by * z) + 'px';
    ta.style.width = Math.max(1, bw * z) + 'px';
    ta.style.padding = '0';
    ta.style.font = C.fontCss(l.font, l.bold, l.italic, Math.max(1, C.num(l.size, 32) * z));
    ta.style.lineHeight = String(Math.max(0.5, C.num(l.lineHeight, 1.25)));
    ta.style.letterSpacing = (C.num(l.letterSpacing, 0) * z) + 'px';
    ta.style.textAlign = l.align || 'left';
    ta.style.wordBreak = 'break-all';
    ta.style.color = 'transparent';
    ta.style.webkitTextFillColor = 'transparent';
    ta.style.caretColor = '#4c8dff';
    ta.style.whiteSpace = l.vertical ? 'pre' : 'pre-wrap';
    ta.style.transform = rot ? 'rotate(' + rot + 'deg)' : 'none';
    ta.style.transformOrigin = '50% 50%';
    ta.style.height = 'auto';
    ta.style.height = Math.max(16, bh * z, ta.scrollHeight) + 'px';
  }

  function stylePsdEditor(ed) {
    const l = ed.psdLayer, ta = ed.ta;
    const z = Math.max(0.04, S.zoom || 1);
    const rect = psdTextRect(l);
    const runs = l.runs || [];
    const r0 = runs[0] || {};
    const pxs = (runs.length ? runs : [{ s: 12 }]).map((r) => C.px(C.num(r.s, 12)));
    const mx = Math.max.apply(null, pxs.concat([1]));
    const h = psdBandHeight(l, mx);
    const pb = l.patch_box || l.bbox;
    const x0 = Math.max(0, l.bbox[0] - pb[0]);
    const y0 = Math.max(0, l.bbox[1] - pb[1]);
    ta.style.left = (rect.x * z) + 'px';
    ta.style.top = (rect.y * z) + 'px';
    ta.style.width = Math.max(48, rect.w * z) + 'px';
    ta.style.padding = (y0 * z) + 'px 0 0 ' + (x0 * z) + 'px';
    const stFx = S.fx ? C.stateOf(S.fx) : null;
    const ovFont = (stFx && stFx.fonts) ? stFx.fonts[l.idx] : '';
    if (ovFont) ta.style.font = C.legFont(ovFont, Math.max(8, mx * z), /Bold|Heavy|Medium|Semibold/i.test(String(r0.f || '')));
    else ta.style.font = C.legFont(C.fam(r0.f || 'MicrosoftYaHei'), Math.max(8, mx * z));
    ta.style.lineHeight = Math.max(1, h * z) + 'px';
    ta.style.letterSpacing = '0px';
    const center = !!(l.paras && l.paras[0] && Number(l.paras[0].justification) === 2);
    ta.style.textAlign = center ? 'center' : 'left';
    ta.classList.remove('ps-inline-live');
    ta.style.wordBreak = 'break-word';
    ta.style.color = r0.c || '#111827';
    ta.style.webkitTextFillColor = '';
    ta.style.caretColor = '#4c8dff';
    ta.style.whiteSpace = 'pre-wrap';
    ta.style.transform = 'none';
    ta.style.height = 'auto';
    ta.style.height = Math.max(16, rect.h * z, ta.scrollHeight) + 'px';
  }

  function bindEditorEvents(ed) {
    const ta = ed.ta;
    ta.addEventListener('input', () => {
      if (ed.kind === 'layer') {
        const l = ed.layer;
        const next = ta.value;
        // 编辑过程中逐次重映射段内 runs，保持颜色/加粗等字符样式而不会越界错位
        if (Array.isArray(l.runs) && l.runs.length && C.remapRuns) {
          const nr = C.remapRuns(l.runs, String(l.text == null ? '' : l.text), next);
          if (nr && nr.length) l.runs = nr; else delete l.runs;
        }
        l.text = next;
        const tb = C.textBounds(l);
        l.h = Math.max(1, tb.h);
        styleLayerEditor(ed);
        Ap.scheduleRender();
      } else {
        stylePsdEditor(ed);
      }
    });
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); finishInline(false); return; }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finishInline(true); return; }
    });
    ta.addEventListener('pointerdown', (e) => e.stopPropagation());
    ta.addEventListener('dblclick', (e) => e.stopPropagation());
    ta.addEventListener('contextmenu', (e) => e.stopPropagation());
    ed.onBlur = function () { if (inline === ed) finishInline(true); };
    ta.addEventListener('blur', ed.onBlur);
  }

  function focusEditor(ed, selectAll) {
    setTimeout(() => {
      if (inline !== ed) return;
      const ta = ed.ta;
      ta.focus();
      try {
        const n = ta.value.length;
        if (selectAll) ta.select(); else ta.setSelectionRange(n, n);
        ta.scrollTop = 0;
      } catch (err) { /* ignore */ }
    }, 0);
  }

  function startLayerEdit(l, selectAll) {
    if (!l || l.type !== 'text' || !S.doc) return;
    if (l.locked) { Ap.toast('图层已锁定'); return; }
    if (l.visible === false) return;
    const board = Ap.els.board;
    if (!board) return;
    if (window.PSFontWarn) {
      const miss = window.PSFontWarn.missingForLive(l);
      if (miss.length) {
        // 平台缺少该层字体：先确认转换，取消则不进入编辑、不改动数据、不产生历史
        window.PSFontWarn.prompt({ items: miss }).then((res) => {
          if (!res || !res.ok) return;
          if (inline) finishInline(true);
          window.PSFontWarn.convertLayer(l, res.choice);
          if (l.psdSrc && Ap.releasePsdText) Ap.releasePsdText(l);
          Ap.pushHistory();
          if (Ap.rebuildLayers) Ap.rebuildLayers();
          if (Ap.rebuildProps) Ap.rebuildProps();
          Ap.scheduleRender();
          Ap.markDirty();
          startLayerEdit(l, selectAll);
        });
        return;
      }
    }
    if (inline) finishInline(true);
    const origText = String(l.text == null ? '' : l.text);
    const ed = {
      kind: 'layer',
      layer: l,
      origText: origText,
      origPsdSrc: l.psdSrc || '',
      origEditBox: l.editBox ? Object.assign({}, l.editBox) : null,
      origRuns: Array.isArray(l.runs) ? l.runs : null,
      origGeom: { x: C.num(l.x, 0), y: C.num(l.y, 0), w: C.num(l.w, 1), h: C.num(l.h, 1), rotation: C.num(l.rotation, 0) },
      ta: createInlineTA(origText),
    };
    inline = ed;
    // 编辑期间图层保持可见：画布按实时排版绘制文字，编辑框叠在文字上方只显示光标/选区；
    // PSD 原稿像素层先切到校准后的实时几何（原 psdSrc/editBox 记录在 ed 中，取消时原样恢复）
    if (l.psdSrc) {
      const eb = l.editBox;
      l.psdSrc = '';
      if (eb) {
        l.x = C.num(eb.x, l.x);
        l.y = C.num(eb.y, l.y);
        l.w = Math.max(1, C.num(eb.w, l.w));
        l.h = Math.max(1, C.num(eb.h, l.h));
        l.rotation = C.num(eb.rotation, 0);
      }
    }
    board.appendChild(ed.ta);
    styleLayerEditor(ed);
    Ap.scheduleRender();
    bindEditorEvents(ed);
    focusEditor(ed, selectAll);
  }

  function startPsdEdit(idx) {
    const fx = S.fx;
    if (!fx || !fx.ready || !S.doc) return;
    const l = (fx.LAYERS || []).find((x) => x.idx === Number(idx));
    if (!l || !l.runs) return;
    const board = Ap.els.board;
    if (!board) return;
    if (inline) finishInline(true);
    const st = C.stateOf(fx);
    if (st.hiddenT && st.hiddenT[l.idx]) return;
    if (window.PSFontWarn) {
      const miss = window.PSFontWarn.missingForPsd(l, st);
      if (miss.length) {
        // 原稿 PSD 文字层缺少字体：确认转换（写入 state.fonts）后再进入编辑，取消则保持原状
        window.PSFontWarn.prompt({ items: miss }).then((res) => {
          if (!res || !res.ok) return;
          window.PSFontWarn.convertPsd(l, res.choice);
          Ap.pushHistory();
          if (Ap.rebuildPSD) Ap.rebuildPSD();
          if (Ap.rebuildProps) Ap.rebuildProps();
          Ap.scheduleRender();
          Ap.markDirty();
          startPsdEdit(l.idx);
        });
        return;
      }
    }
    const cur = l.runs.map((r, i) => (st.edits[l.idx] && st.edits[l.idx][i] !== undefined ? st.edits[l.idx][i] : r.t));
    const ed = {
      kind: 'psd',
      psdLayer: l,
      psdIdx: l.idx,
      origText: cur.join(''),
      ta: createInlineTA(cur.join('')),
    };
    inline = ed;
    st.hiddenT[l.idx] = 1; // 编辑期间临时清空该层文字像素，露出干净底图
    S.fxDirty = true;
    board.appendChild(ed.ta);
    stylePsdEditor(ed);
    Ap.scheduleRender();
    bindEditorEvents(ed);
    focusEditor(ed);
  }

  function splitPsdRuns(l, text, cur) {
    const old = l.runs.map((r, i) => (cur && cur[i] !== undefined ? cur[i] : (r.t || '')));
    if (l.runs.length <= 1) return [text];
    const lines = String(text).split(/\r|\n/);
    const singleLine = old.every((t) => !/\r|\n/.test(t));
    if (singleLine && lines.length === l.runs.length) return lines;
    let placed = false;
    return old.map((t, i) => {
      if (!placed && (t.length > 0 || i === old.length - 1)) { placed = true; return text; }
      return '';
    });
  }

  function finishInline(commit) {
    if (!inline) return;
    const ed = inline;
    inline = null;
    const ta = ed.ta;
    if (ed.onBlur) ta.removeEventListener('blur', ed.onBlur);
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    if (ed.kind === 'layer') {
      const l = ed.layer;
      const txt = ta.value;
      l.visible = true;
      if (!commit || txt === ed.origText) {
        // 取消或未改动：原样恢复原稿文字/位图/校准框/几何，不产生历史记录
        l.text = ed.origText;
        if (ed.origRuns) l.runs = ed.origRuns;
        if (ed.origPsdSrc) {
          l.psdSrc = ed.origPsdSrc;
          if (ed.origEditBox) l.editBox = ed.origEditBox; else delete l.editBox;
        } else if (ed.origEditBox) {
          l.editBox = ed.origEditBox;
        } else {
          delete l.editBox;
        }
        Object.assign(l, ed.origGeom);
        Ap.drawOverlay();
        Ap.scheduleRender();
        return;
      }
      // 有修改：切到实时排版渲染，沿用校准后的 editBox 几何与 paraStyle/runs 样式
      if (l.psdSrc && Ap.releasePsdText) Ap.releasePsdText(l);
      l.psdSrc = '';
      delete l.editBox;
      if (ed.origRuns && C.remapRuns) {
        const nr = C.remapRuns(ed.origRuns, ed.origText, txt);
        if (nr && nr.length) l.runs = nr; else delete l.runs;
      }
      l.text = txt;
      const tb = C.textBounds(l);
      l.h = Math.max(1, tb.h);
      Ap.pushHistory();
      Ap.rebuildAll();
      Ap.scheduleRender();
      Ap.markDirty();
      return;
    }
    // PSD 原稿文字
    const l = ed.psdLayer;
    const fx = S.fx;
    const st = fx ? C.stateOf(fx) : null;
    if (st && st.hiddenT && st.hiddenT[l.idx]) delete st.hiddenT[l.idx];
    S.fxDirty = true;
    if (commit && ta.value !== ed.origText && st) {
      const cur = l.runs.map((r, i) => (st.edits[l.idx] && st.edits[l.idx][i] !== undefined ? st.edits[l.idx][i] : r.t));
      const arr = splitPsdRuns(l, ta.value, cur);
      if (arr.every((v, i) => v === l.runs[i].t)) delete st.edits[l.idx];
      else st.edits[l.idx] = arr;
      Ap.pushHistory();
      Ap.rebuildPSD();
      if (Ap.rebuildProps) Ap.rebuildProps();
      Ap.scheduleRender();
      Ap.markDirty();
    } else {
      Ap.scheduleRender();
    }
    Ap.drawOverlay();
  }

  function createTextAt(pt) {
    const doc = S.doc;
    const size = Math.max(24, Math.round(Math.min(doc.width, doc.height) * 0.045));
    const w = Math.min(Math.round(doc.width * 0.6), Math.max(240, size * 12));
    const h = Math.round(size * 1.6);
    const l = R.createLayer('text', {
      name: '文字图层', text: '双击编辑文字', size: size, w: w, h: h,
      x: Math.round(pt.x), y: Math.round(pt.y),
    });
    clearPsdSel();
    doc.layers.push(l);
    S.selectedId = l.id;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
    setTool('select');
    startLayerEdit(l, true);
  }

  function shapePreviewRect(start, cur, shape) {
    const doc = S.doc;
    const isLine = shape === 'line' || shape === 'arrow';
    if (isLine) {
      let w = cur.x - start.x, h = cur.y - start.y;
      if (Math.hypot(w, h) < 10) { w = Math.round(doc.width * 0.18); h = 0; }
      return { x: start.x, y: start.y, w: w, h: h };
    }
    let x = Math.min(start.x, cur.x), y = Math.min(start.y, cur.y);
    let w = Math.abs(cur.x - start.x), h = Math.abs(cur.y - start.y);
    if (w < 8 || h < 8) {
      w = Math.max(60, Math.round(doc.width * 0.3));
      h = Math.max(40, Math.round(doc.height * 0.16));
      if (shape === 'square') { const m = Math.min(w, h); w = m; h = m; }
      x = start.x - w / 2;
      y = start.y - h / 2;
    }
    return { x: x, y: y, w: Math.max(1, w), h: Math.max(1, h) };
  }

  function createShapeLayer(r) {
    const o = S.options;
    const l = R.createLayer('shape', {
      name: SHAPE_NAMES[o.shape] || '形状图层',
      shape: o.shape, fill: o.shapeFill, stroke: o.shapeStroke,
      strokeWidth: Math.max(0, C.num(o.shapeStrokeWidth, 0)),
      x: r.x, y: r.y, w: r.w, h: r.h,
    });
    clearPsdSel();
    S.doc.layers.push(l);
    S.selectedId = l.id;
    Ap.pushHistory();
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
  }

  /* ---------------- 裁剪 ---------------- */
  function applyCrop() {
    const doc = S.doc;
    const r = S.cropRect;
    if (!doc || !r) return;
    let x = Math.round(Math.min(r.x, r.x + r.w));
    let y = Math.round(Math.min(r.y, r.y + r.h));
    let w = Math.round(Math.abs(r.w));
    let h = Math.round(Math.abs(r.h));
    x = clamp(x, 0, doc.width - 1);
    y = clamp(y, 0, doc.height - 1);
    w = clamp(w, 1, doc.width - x);
    h = clamp(h, 1, doc.height - y);
    if (w < 8 || h < 8) { Ap.toast('裁剪区域太小'); return; }
    translateAllLayers(doc.layers, -x, -y);
    if (doc.fidelity) {
      doc.fidelity.ox = C.num(doc.fidelity.ox, 0) - x;
      doc.fidelity.oy = C.num(doc.fidelity.oy, 0) - y;
      const oxEl = $('fxOx'), oyEl = $('fxOy');
      if (oxEl) oxEl.value = doc.fidelity.ox;
      if (oyEl) oyEl.value = doc.fidelity.oy;
      if (S.fx) { S.fxDirty = true; }
    }
    doc.width = w;
    doc.height = h;
    S.cropRect = null;
    S.selectedId = S.selectedId && R.locate(doc.layers, S.selectedId) ? S.selectedId : null;
    Ap.pushHistory();
    Ap.fitZoom();
    setTool('select');
    Ap.rebuildAll();
    Ap.scheduleRender();
    Ap.markDirty();
    Ap.toast('已裁剪为 ' + w + ' × ' + h);
  }
  function cancelCrop() {
    S.cropRect = null;
    if (S.tool === 'crop') setTool('select');
    else Ap.scheduleRender();
  }

  /* ---------------- 蒙版画笔 ---------------- */
  function startBrush(e, pt, erase) {
    const l = Ap.getSelected();
    if (!l) { Ap.toast('请先在画布或图层面板选中一个图层'); return; }
    if (l.locked) { Ap.toast('图层已锁定，无法涂抹蒙版'); return; }
    if (l.type === 'adjustment' || l.type === 'group') { Ap.toast('蒙版画笔仅支持文字 / 形状 / 图片图层'); return; }
    const b = R.layerBounds(l);
    if (!b) return;
    const mw = Math.max(1, Math.round(b.w)), mh = Math.max(1, Math.round(b.h));
    const init = (im) => {
      const mk = R.makeCanvas(mw, mh);
      const mc = mk.getContext('2d');
      if (im) mc.drawImage(im, 0, 0, mw, mh);
      else { mc.fillStyle = '#ffffff'; mc.fillRect(0, 0, mw, mh); }
      brush = { layer: l, canvas: mk, ctx: mc, b: { x: b.x, y: b.y, w: b.w, h: b.h }, last: null };
      drag = { kind: 'brush', erase: !!erase };
      paintBrush(pt, !!erase);
      Ap.drawOverlay();
    };
    if (l.mask) {
      const im = C.getImage(l.mask);
      if (im) init(im);
      else {
        C.loadImage(l.mask).then((im2) => {
          if (im2) init(im2);
          else Ap.toast('蒙版图像加载失败，可先删除蒙版再重新涂抹');
        });
      }
    } else {
      init(null);
    }
  }

  function paintBrush(pt, erase) {
    if (!brush) return;
    const l = brush.layer;
    const b = brush.b;
    let q = pt;
    const deg = C.num(l.rotation, 0);
    if (deg) q = R.rotatePoint(pt.x, pt.y, b.x + b.w / 2, b.y + b.h / 2, deg);
    const lx = q.x - b.x, ly = q.y - b.y;
    const radius = Math.max(1, C.num(S.options.brushSize, 80) / 2);
    const feather = clamp(C.num(S.options.brushFeather, 0.45), 0, 1);
    const c = brush.ctx;
    const dot = (x, y) => {
      c.save();
      c.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
      if (feather <= 0.001) {
        c.fillStyle = erase ? 'rgba(0,0,0,1)' : '#ffffff';
      } else {
        const inner = Math.max(0, radius * (1 - feather));
        const g = c.createRadialGradient(x, y, inner, x, y, radius);
        if (erase) { g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)'); }
        else { g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); }
        c.fillStyle = g;
      }
      c.beginPath();
      c.arc(x, y, radius, 0, Math.PI * 2);
      c.fill();
      c.restore();
    };
    if (brush.last) {
      const dx = lx - brush.last.x, dy = ly - brush.last.y;
      const d = Math.hypot(dx, dy);
      const step = Math.max(1, radius * 0.25);
      if (d > step) {
        const n = Math.min(240, Math.ceil(d / step));
        for (let i = 1; i <= n; i++) dot(brush.last.x + (dx * i) / n, brush.last.y + (dy * i) / n);
      } else {
        dot(lx, ly);
      }
    } else {
      dot(lx, ly);
    }
    brush.last = { x: lx, y: ly };
    brushCursor = { x: pt.x, y: pt.y, r: radius, feather: feather, erase: erase };
  }

  function endBrush() {
    if (!brush) return;
    const l = brush.layer;
    let url = '';
    try { url = brush.canvas.toDataURL('image/png'); } catch (err) { url = ''; }
    brush = null;
    brushCursor = null;
    if (!url) return;
    l.mask = url;
    C.loadImage(url).then(() => { Ap.scheduleRender(); });
    Ap.pushHistory();
    Ap.rebuildLayers();
    if (Ap.rebuildProps) Ap.rebuildProps();
    Ap.markDirty();
    Ap.toast('蒙版已更新（属性面板可删除蒙版）');
  }

  /* ---------------- 选择工具：按下 / 拖动 / 抬起 ---------------- */
  function startResize(l, g, name, pt) {
    // PSD 导入文字层缩放会触发 releasePsdText（切换为实时文字）：缺少字体时先确认转换
    if (l.type === 'text' && l.psdSrc && l.editBox && window.PSFontWarn) {
      const miss = window.PSFontWarn.missingForLive(l);
      if (miss.length) {
        window.PSFontWarn.prompt({ items: miss }).then((res) => {
          if (!res || !res.ok) return;
          window.PSFontWarn.convertLayer(l, res.choice);
          if (l.psdSrc && Ap.releasePsdText) Ap.releasePsdText(l);
          Ap.pushHistory();
          if (Ap.rebuildProps) Ap.rebuildProps();
          Ap.scheduleRender();
          Ap.markDirty();
          const g2 = layerHandleGeom(l);
          if (g2) startResize(l, g2, name, pt);
        });
        return;
      }
    }
    const b = g.b;
    const deg = g.deg;
    const lp = deg ? R.rotatePoint(pt.x, pt.y, g.cx, g.cy, deg) : pt;
    drag = {
      kind: 'resize', layer: l, name: name, deg: deg,
      start: { x: b.x, y: b.y, w: b.w, h: b.h }, cx: g.cx, cy: g.cy,
      signX: C.num(l.w, 1) < 0 ? -1 : 1, signY: C.num(l.h, 1) < 0 ? -1 : 1,
      p0: { x: pt.x, y: pt.y }, lp0: lp,
    };
  }
  function startRotate(l, g, pt) {
    const a0 = (Math.atan2(pt.y - g.cy, pt.x - g.cx) * 180) / Math.PI;
    drag = { kind: 'rotate', layer: l, cx: g.cx, cy: g.cy, startRot: C.num(l.rotation, 0), startAngle: a0, p0: { x: pt.x, y: pt.y } };
  }
  function startMove(l, pt) {
    drag = { kind: 'move', layer: l, starts: collectStarts(l), p0: { x: pt.x, y: pt.y }, moved: false };
  }

  function handleSelectDown(e, pt) {
    const sel = Ap.getSelected();
    if (sel && sel.type !== 'adjustment' && sel.type !== 'group' && !sel.locked) {
      const g = layerHandleGeom(sel);
      if (g) {
        if (dist(pt, g.rot) <= g.radius) { startRotate(sel, g, pt); return; }
        const names = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'];
        for (let i = 0; i < names.length; i++) {
          if (dist(pt, g.pts[names[i]]) <= g.radius) { startResize(sel, g, names[i], pt); return; }
        }
      }
    }
    const hit = hitSelectable(S.doc.layers, pt.x, pt.y);
    if (hit) {
      // 已选中图层组时：在组内按住拖动 = 整体移动该组（Alt+点击可跳过组，直接选组内子层）
      if (sel && sel.type === 'group' && !e.altKey && isInsideGroup(sel, hit.id)) {
        if (!sel.locked) startMove(sel, pt);
        return;
      }
      let target = hit;
      if (e.ctrlKey || e.metaKey) {
        const chain = groupChainOf(S.doc.layers, hit.id);
        if (chain && chain.length) target = chain[0];
      }
      if (target.id !== S.selectedId) {
        const hadPsd = S.psdSelTextIdx !== null || S.psdSelUnitId !== null;
        Ap.selectLayer(target.id);
        if (hadPsd) Ap.rebuildPSD();
      }
      if (target.locked) return;
      startMove(target, pt);
      return;
    }
    // 命中原稿 PSD
    const ph = psdHit(pt);
    if (ph) {
      if (ph.type === 'unit') {
        selectPsdUnit(ph.id);
        const st = S.fx.state;
        const start = (st.drags && st.drags[ph.id]) || { dx: 0, dy: 0 };
        drag = { kind: 'psdunit', uid: ph.id, p0: { x: pt.x, y: pt.y }, start: { dx: C.num(start.dx, 0), dy: C.num(start.dy, 0) }, moved: false };
      } else {
        selectPsdText(ph.id);
      }
      return;
    }
    deselectAll();
  }

  function handleResizeMove(pt, e) {
    const d = drag;
    const l = d.layer;
    if (l.locked) return;
    // PSD 原稿文字层缩放时先切换为实时文字，避免只缩放底图尺寸而字体不跟随
    if (l.type === 'text' && l.psdSrc && l.editBox && Ap.releasePsdText) Ap.releasePsdText(l);
    let lp = pt;
    if (d.deg) lp = R.rotatePoint(pt.x, pt.y, d.cx, d.cy, d.deg);
    const s = d.start;
    const name = d.name;
    let x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
    const hasW = name.indexOf('w') >= 0, hasE = name.indexOf('e') >= 0;
    const hasN = name.indexOf('n') >= 0, hasS = name.indexOf('s') >= 0;
    if (hasW) x1 = lp.x;
    if (hasE) x2 = lp.x;
    if (hasN) y1 = lp.y;
    if (hasS) y2 = lp.y;
    if ((hasW || hasE) && (hasN || hasS) && e.shiftKey && s.w > 0 && s.h > 0) {
      const ax = hasW ? x2 : x1;
      const ay = hasN ? y2 : y1;
      let nw = Math.abs(lp.x - ax), nh = Math.abs(lp.y - ay);
      if (nw / s.w > nh / s.h) nh = (nw * s.h) / s.w;
      else nw = (nh * s.w) / s.h;
      if (hasW) { x1 = ax - nw; x2 = ax; } else { x1 = ax; x2 = ax + nw; }
      if (hasN) { y1 = ay - nh; y2 = ay; } else { y1 = ay; y2 = ay + nh; }
    }
    const MIN = 4;
    if (x2 - x1 < MIN) {
      if (hasW) x1 = x2 - MIN;
      else if (hasE) x2 = x1 + MIN;
      else { x1 = s.x; x2 = s.x + MIN; }
    }
    if (y2 - y1 < MIN) {
      if (hasN) y1 = y2 - MIN;
      else if (hasS) y2 = y1 + MIN;
      else { y1 = s.y; y2 = s.y + MIN; }
    }
    const nw = x2 - x1, nh = y2 - y1;
    if (l.type === 'shape' && (l.shape === 'line' || l.shape === 'arrow')) {
      l.x = d.signX > 0 ? x1 : x2;
      l.y = d.signY > 0 ? y1 : y2;
      l.w = nw * d.signX;
      l.h = nh * d.signY;
    } else if (d.deg) {
      const ncx = (x1 + x2) / 2, ncy = (y1 + y2) / 2;
      const rad = (d.deg * Math.PI) / 180;
      const dcx = ncx - d.cx, dcy = ncy - d.cy;
      const wcx = d.cx + dcx * Math.cos(rad) - dcy * Math.sin(rad);
      const wcy = d.cy + dcx * Math.sin(rad) + dcy * Math.cos(rad);
      l.x = wcx - nw / 2;
      l.y = wcy - nh / 2;
      l.w = nw;
      l.h = nh;
    } else {
      l.x = x1;
      l.y = y1;
      l.w = nw;
      l.h = nh;
    }
    setInputVal('x', l.x);
    setInputVal('y', l.y);
    setInputVal('w', l.w);
    setInputVal('h', l.h);
    Ap.scheduleRender();
  }

  function handleRotateMove(pt, e) {
    const d = drag;
    const l = d.layer;
    if (l.locked) return;
    const ang = (Math.atan2(pt.y - d.cy, pt.x - d.cx) * 180) / Math.PI;
    let rot = d.startRot + (ang - d.startAngle);
    if (e.shiftKey) rot = Math.round(rot / 15) * 15;
    l.rotation = Math.round(rot * 100) / 100;
    if (l.type === 'text' && l.psdSrc && l.editBox) l.editBox.rotation = l.rotation;
    setInputVal('rotation', l.rotation);
    Ap.scheduleRender();
  }

  function onDown(e) {
    if (!S.doc) return;
    if (drag) return;
    if (inline) finishInline(true);
    const stage = $('stage');
    if (e.button === 1 || spaceDown || (S.tool === 'hand' && e.button === 0)) {
      e.preventDefault();
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
      updateCursor(true);
      return;
    }
    const pt = Ap.clientToDoc(e.clientX, e.clientY);
    if (S.tool === 'maskbrush') {
      if (e.button === 0 || e.button === 2) {
        e.preventDefault();
        startBrush(e, pt, e.button === 2 || !!e.altKey);
      }
      return;
    }
    if (e.button !== 0) return;
    if (S.tool === 'canvas') return;
    if (S.tool === 'select') { handleSelectDown(e, pt); return; }
    if (S.tool === 'crop') {
      const p = clampToDoc(pt);
      S.cropRect = { x: p.x, y: p.y, w: 0, h: 0 };
      drag = { kind: 'crop', start: p };
      Ap.drawOverlay();
      return;
    }
    if (S.tool === 'shape') {
      const p = clampToDoc(pt);
      drag = { kind: 'shape', start: p, cur: p };
      preview = shapePreviewRect(p, p, S.options.shape);
      Ap.drawOverlay();
      return;
    }
    if (S.tool === 'text') { createTextAt(clampToDoc(pt)); return; }
    if (S.tool === 'image') {
      S.imagePurpose = 'new';
      S.imagePoint = pt;
      const fi = $('imageFileInput');
      if (fi) fi.click();
      return;
    }
    if (S.tool === 'adjust') { Ap.addLayer('adjustment'); setTool('select'); return; }
    if (S.tool === 'group') {
      const sel = Ap.getSelected();
      if (sel && sel.type !== 'adjustment') Ap.groupSelected();
      else Ap.addLayer('group');
      setTool('select');
      return;
    }
  }

  function onMove(e) {
    if (!drag || !S.doc) return;
    const stage = $('stage');
    if (drag.kind === 'pan') {
      stage.scrollLeft = drag.sl - (e.clientX - drag.sx);
      stage.scrollTop = drag.st - (e.clientY - drag.sy);
      return;
    }
    if (drag.kind === 'canvasresize') { handleCanvasResizeMove(e); return; }
    const pt = Ap.clientToDoc(e.clientX, e.clientY);
    const d = drag;
    if (d.kind === 'move') {
      let dx = pt.x - d.p0.x, dy = pt.y - d.p0.y;
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) d.moved = true;
      d.starts.forEach((s) => {
        const px = C.num(s.l.x, 0), py = C.num(s.l.y, 0);
        s.l.x = s.x + dx;
        s.l.y = s.y + dy;
        syncEditBoxMove(s.l, s.l.x - px, s.l.y - py);
      });
      if (d.layer.type !== 'group') {
        setInputVal('x', d.layer.x);
        setInputVal('y', d.layer.y);
      }
      Ap.scheduleRender();
      return;
    }
    if (d.kind === 'resize') { handleResizeMove(pt, e); return; }
    if (d.kind === 'rotate') { handleRotateMove(pt, e); return; }
    if (d.kind === 'psdunit') {
      const dx = pt.x - d.p0.x, dy = pt.y - d.p0.y;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) d.moved = true;
      if (!d.moved) return;
      const st = S.fx && S.fx.state;
      if (!st) return;
      if (!st.drags) st.drags = {};
      st.drags[d.uid] = { dx: Math.round((d.start.dx + dx) * 10) / 10, dy: Math.round((d.start.dy + dy) * 10) / 10 };
      S.fxDirty = true;
      Ap.scheduleRender();
      return;
    }
    if (d.kind === 'crop') {
      const p = clampToDoc(pt);
      S.cropRect = { x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) };
      Ap.drawOverlay();
      return;
    }
    if (d.kind === 'shape') {
      d.cur = clampToDoc(pt);
      preview = shapePreviewRect(d.start, d.cur, S.options.shape);
      Ap.drawOverlay();
      return;
    }
    if (d.kind === 'brush') {
      const erase = !!d.erase || !!e.altKey;
      paintBrush(pt, erase);
      Ap.drawOverlay();
      return;
    }
  }

  function onUp(e) {
    if (!drag) return;
    const d = drag;
    if (d.kind === 'pan') {
      drag = null;
      updateCursor();
      return;
    }
    if (d.kind === 'canvasresize') {
      drag = null;
      updateCursor();
      if (d.moved) {
        const doc = S.doc;
        if (doc) { doc.width = d.appliedW; doc.height = d.appliedH; }
        Ap.pushHistory();
        if (Ap.rebuildProps) Ap.rebuildProps();
        if (Ap.rebuildPSD) Ap.rebuildPSD();
        Ap.scheduleRender();
        syncCanvasSize();
        Ap.toast('画布尺寸：' + d.appliedW + ' × ' + d.appliedH + ' px');
      } else {
        syncCanvasSize();
        Ap.scheduleRender();
      }
      return;
    }
    if (d.kind === 'move') {
      drag = null;
      if (d.moved) {
        Ap.pushHistory();
        if (Ap.rebuildProps) Ap.rebuildProps();
        Ap.scheduleRender();
      }
      return;
    }
    if (d.kind === 'resize' || d.kind === 'rotate') {
      drag = null;
      Ap.pushHistory();
      if (Ap.rebuildProps) Ap.rebuildProps();
      Ap.scheduleRender();
      return;
    }
    if (d.kind === 'psdunit') {
      drag = null;
      if (d.moved) {
        Ap.pushHistory();
        Ap.rebuildPSD();
        Ap.scheduleRender();
      }
      return;
    }
    if (d.kind === 'crop') {
      drag = null;
      if (S.cropRect && (S.cropRect.w < 4 || S.cropRect.h < 4)) S.cropRect = null;
      Ap.drawOverlay();
      return;
    }
    if (d.kind === 'shape') {
      drag = null;
      const r = shapePreviewRect(d.start, d.cur || d.start, S.options.shape);
      preview = null;
      createShapeLayer(r);
      setTool('select');
      return;
    }
    if (d.kind === 'brush') {
      drag = null;
      endBrush();
      Ap.drawOverlay();
      return;
    }
    drag = null;
  }

  /* ---------------- 滚轮缩放（锚点保持不变） ---------------- */
  function onWheel(e) {
    if (!S.doc) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (inline) finishInline(true);
    const stage = $('stage');
    const ri = Ap.els.board.getBoundingClientRect();
    if (!ri.width || !ri.height) return;
    const nx = (e.clientX - ri.left) / ri.width;
    const ny = (e.clientY - ri.top) / ri.height;
    const factor = Math.exp(-e.deltaY * 0.0015);
    const z = clamp((S.zoom || 1) * factor, 0.04, 6);
    if (Math.abs(z - S.zoom) < 0.0005) return;
    Ap.setZoom(z);
    const cx = e.clientX, cy = e.clientY;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const r2 = Ap.els.board.getBoundingClientRect();
      stage.scrollLeft += (r2.left + nx * r2.width) - cx;
      stage.scrollTop += (r2.top + ny * r2.height) - cy;
    }));
  }

  /* ---------------- 双击 ---------------- */
  function onDblClick(e) {
    if (!S.doc || S.tool !== 'select') return;
    const pt = Ap.clientToDoc(e.clientX, e.clientY);
    const l = hitSelectable(S.doc.layers, pt.x, pt.y);
    if (l) {
      if (l.id !== S.selectedId) Ap.selectLayer(l.id);
      if (l.type === 'text') startLayerEdit(l);
      return;
    }
    const ph = psdHit(pt);
    if (ph) {
      if (ph.type === 'text') {
        selectPsdText(ph.id);
        startPsdEdit(ph.id);
      } else {
        const ti = psdTextHitAt(pt);
        if (ti !== null) {
          selectPsdText(ti);
          startPsdEdit(ti);
        } else {
          selectPsdUnit(ph.id);
        }
      }
    }
  }

  /* ---------------- 取消当前拖动 ---------------- */
  function cancelDrag() {
    if (!drag) return;
    const kind = drag.kind;
    drag = null;
    preview = null;
    if (kind === 'brush') { brush = null; brushCursor = null; Ap.drawOverlay(); return; }
    if (kind === 'crop') { S.cropRect = null; Ap.drawOverlay(); return; }
    if (kind === 'shape') { Ap.drawOverlay(); return; }
    if (kind === 'canvasresize') {
      if (S.history && S.history.length) Ap.applySnapshot(S.histIndex);
      else Ap.scheduleRender();
      syncCanvasSize();
      return;
    }
    if (kind === 'move' || kind === 'resize' || kind === 'rotate' || kind === 'psdunit') {
      if (S.history && S.history.length) Ap.applySnapshot(S.histIndex);
      else Ap.scheduleRender();
    }
  }

  /* ---------------- 键盘 ---------------- */
  function isTyping(e) {
    const t = e.target;
    if (!t || !t.tagName) return false;
    const tag = t.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!t.isContentEditable;
  }

  function nudgeSelected(dx, dy) {
    const l = Ap.getSelected();
    if (!l) return;
    if (l.locked) { Ap.toast('图层已锁定'); return; }
    const starts = collectStarts(l);
    starts.forEach((s) => {
      s.l.x = s.x + dx;
      s.l.y = s.y + dy;
      syncEditBoxMove(s.l, dx, dy);
    });
    if (l.type !== 'group') {
      setInputVal('x', l.x);
      setInputVal('y', l.y);
    }
    Ap.pushHistory();
    Ap.scheduleRender();
  }

  function onKeyDown(e) {
    if (document.body.classList.contains('ps-mode-home')) return;
    if (!S.doc) return;
    if (isTyping(e)) {
      if (e.key === 'Escape' && e.target && e.target.blur) e.target.blur();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const low = String(key || '').toLowerCase();
    if (key === ' ' || e.code === 'Space') {
      spaceDown = true;
      e.preventDefault();
      updateCursor();
      return;
    }
    if (mod) {
      if (low === 'z') { e.preventDefault(); if (e.shiftKey) Ap.redo(); else Ap.undo(); return; }
      if (low === 'y') { e.preventDefault(); Ap.redo(); return; }
      if (low === 's') { e.preventDefault(); Ap.save(false); return; }
      if (low === 'd') { e.preventDefault(); Ap.duplicateSelected(); return; }
      if (low === 'g') { e.preventDefault(); if (e.shiftKey) Ap.ungroupSelected(); else Ap.groupSelected(); return; }
      if (low === '0') { e.preventDefault(); Ap.fitZoom(); Ap.scheduleRender(); return; }
      if (low === '1') { e.preventDefault(); Ap.setZoom(1); return; }
      return;
    }
    if (e.altKey) return;
    if (key === 'Escape') {
      if (drag) { cancelDrag(); return; }
      if (S.cropRect) { cancelCrop(); return; }
      deselectAll();
      return;
    }
    if (key === 'Enter') {
      if (S.tool === 'crop' && S.cropRect) { e.preventDefault(); applyCrop(); }
      return;
    }
    if (key === 'Delete' || key === 'Backspace') {
      if (S.selectedId) { e.preventDefault(); Ap.deleteSelected(); }
      return;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
      if (!S.selectedId) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
      nudgeSelected(dx, dy);
      return;
    }
    const map = { v: 'select', h: 'hand', t: 'text', u: 'shape', i: 'image', c: 'crop', r: 'canvas', b: 'maskbrush' };
    if (map[low]) { setTool(map[low]); return; }
    if (low === '0') { Ap.fitZoom(); Ap.scheduleRender(); return; }
    if (low === '1') { Ap.setZoom(1); return; }
    if (key === '+' || key === '=') { Ap.setZoom((S.zoom || 1) * 1.2); return; }
    if (key === '-' || key === '_') { Ap.setZoom((S.zoom || 1) / 1.2); return; }
  }

  function onKeyUp(e) {
    if (e.key === ' ' || e.code === 'Space') {
      spaceDown = false;
      updateCursor();
    }
  }

  /* ---------------- 绑定 ---------------- */
  let bound = false;
  function closeCtxMenu() {
    const old = document.getElementById('psCtxMenu');
    if (old) old.remove();
  }
  function openLayerMenu(e, hit) {
    closeCtxMenu();
    if (hit && hit.id !== S.selectedId) {
      const hadPsd = S.psdSelTextIdx !== null || S.psdSelUnitId !== null;
      Ap.selectLayer(hit.id);
      if (hadPsd) Ap.rebuildPSD();
    }
    const sel = Ap.getSelected();
    if (!sel) return;
    const items = [];
    if (sel.type === 'group') items.push(['取消编组（拆开组）', () => Ap.ungroupSelected()]);
    else items.push(['编组 (Ctrl+G)', () => Ap.groupSelected()]);
    items.push(['上移一层', () => Ap.moveSelected(1)]);
    items.push(['下移一层', () => Ap.moveSelected(-1)]);
    items.push(['置顶', () => Ap.moveSelected('top')]);
    items.push(['置底', () => Ap.moveSelected('bottom')]);
    items.push(['复制图层', () => Ap.duplicateSelected()]);
    items.push(['删除图层', () => Ap.deleteSelected()]);
    const div = document.createElement('div');
    div.id = 'psCtxMenu';
    div.style.cssText = 'position:fixed;z-index:99999;background:#1f232b;border:1px solid #343a46;border-radius:6px;padding:4px 0;min-width:176px;box-shadow:0 8px 24px rgba(0,0,0,.45);font-size:13px;color:#e5e7eb';
    div.style.left = Math.min(window.innerWidth - 196, Math.max(4, e.clientX)) + 'px';
    div.style.top = Math.min(window.innerHeight - items.length * 31 - 12, Math.max(4, e.clientY)) + 'px';
    items.forEach((it) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = it[0];
      b.style.cssText = 'display:block;width:100%;text-align:left;background:none;border:0;color:inherit;padding:7px 14px;cursor:pointer;font-size:13px';
      b.addEventListener('mouseenter', () => { b.style.background = '#2d3442'; });
      b.addEventListener('mouseleave', () => { b.style.background = 'none'; });
      b.addEventListener('click', () => { closeCtxMenu(); it[1](); });
      div.appendChild(b);
    });
    document.body.appendChild(div);
    setTimeout(() => {
      window.addEventListener('pointerdown', function onAway() {
        closeCtxMenu();
        window.removeEventListener('pointerdown', onAway, true);
      }, true);
    }, 0);
  }

  function bind() {
    if (bound) return;
    bound = true;
    const board = Ap.els.board;
    const stage = $('stage');
    if (board) {
      board.addEventListener('pointerdown', onDown);
      board.addEventListener('dblclick', onDblClick);
      board.addEventListener('contextmenu', (e) => {
        if (S.tool === 'maskbrush') { e.preventDefault(); return; }
        if (!S.doc) return;
        e.preventDefault();
        const pt = Ap.clientToDoc(e.clientX, e.clientY);
        openLayerMenu(e, hitSelectable(S.doc.layers, pt.x, pt.y));
      });
    }
    const handles = $('canvasHandles');
    if (handles) {
      handles.addEventListener('pointerdown', (e) => {
        const t = e.target && e.target.closest ? e.target.closest('[data-ch]') : null;
        if (!t || S.tool !== 'canvas' || !S.doc) return;
        e.preventDefault();
        e.stopPropagation();
        if (inline) finishInline(true);
        startCanvasResize(e, t.getAttribute('data-ch'));
      });
      handles.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    window.addEventListener('pointermove', (e) => {
      if (drag && drag.kind === 'brush') {
        const pt = Ap.clientToDoc(e.clientX, e.clientY);
        brushCursor = brushCursor || { x: pt.x, y: pt.y, r: C.num(S.options.brushSize, 80) / 2, feather: C.num(S.options.brushFeather, 0.45), erase: false };
        brushCursor.x = pt.x;
        brushCursor.y = pt.y;
        brushCursor.erase = !!drag.erase || !!e.altKey;
        brushCursor.r = C.num(S.options.brushSize, 80) / 2;
        brushCursor.feather = C.num(S.options.brushFeather, 0.45);
      }
      onMove(e);
    });
    window.addEventListener('pointerup', (e) => {
      if (e && e.type === 'pointercancel') return;
      onUp(e);
    });
    window.addEventListener('pointercancel', () => {
      if (!drag) return;
      if (drag.kind === 'pan') { drag = null; updateCursor(); return; }
      if (drag.kind === 'brush') { drag = null; brush = null; brushCursor = null; Ap.drawOverlay(); return; }
      if (drag.kind === 'shape' || drag.kind === 'crop') { drag = null; preview = null; if (S.cropRect) S.cropRect = null; Ap.drawOverlay(); return; }
      cancelDrag();
    });
    if (stage) stage.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => { spaceDown = false; updateCursor(); });
    document.querySelectorAll('.ps-toolbar [data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => setTool(btn.getAttribute('data-tool')));
    });
    const ca = $('btnCropApply');
    if (ca) ca.addEventListener('click', applyCrop);
    const cc = $('btnCropCancel');
    if (cc) cc.addEventListener('click', cancelCrop);
    bindToolOptions();
    setTool(S.tool || 'select');
  }

  window.PSInteract = {
    bind: bind,
    setTool: setTool,
    applyCrop: applyCrop,
    cancelCrop: cancelCrop,
    syncCanvasSize: syncCanvasSize,
    applyCanvasSize: applyCanvasInputs,
    editLayer: function (id) {
      const hit = S.doc ? R.locate(S.doc.layers, id) : null;
      const l = hit && hit.layer;
      if (!l || l.type !== 'text') return;
      if (S.selectedId !== l.id) Ap.selectLayer(l.id);
      if (S.tool !== 'select') setTool('select');
      startLayerEdit(l);
    },
  };
})();
