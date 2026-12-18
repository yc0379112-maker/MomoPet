/* 拼版画布 · 对象与面板：图形创建、属性、图层、对齐、编组、右键菜单、图片特效 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const PROPS = ['assetId', 'kind', 'locked', 'hidden', 'name', 'cvRole', 'cvClip', 'cvId'];
  const FONT = "'Alibaba PuHuiTi', 'PingFang SC', 'Microsoft YaHei', sans-serif";

  let CV = null;
  let menu = null;
  let drawGesture = null;
  let brushPath = null;
  let pasteSeq = 0;
  const FILTER_DEFS = [
    { id: 'cvpBright', cls: 'Brightness', key: 'brightness', scale: 100, prop: 'brightness' },
    { id: 'cvpContrast', cls: 'Contrast', key: 'contrast', scale: 100, prop: 'contrast' },
    { id: 'cvpSat', cls: 'Saturation', key: 'saturation', scale: 100, prop: 'saturation' },
    { id: 'cvpBlur', cls: 'Blur', key: 'blur', scale: 10, prop: 'blur' },
  ];

  function canvas() { return CV.canvas; }

  function init() {
    CV = window.CV;
    if (!CV) return;
    bindDrawing();
    bindContextMenu();
    bindDropFiles();
    bindPasteFiles();
    CV.renderProps = renderProps;
    CV.renderLayers = renderLayers;
    renderProps();
  }

  /* ---------------------------- 基础创建 ---------------------------- */

  function centerOfPointer(opt) {
    const p = canvas().getPointer(opt.e);
    return { x: p.x, y: p.y };
  }

  function addObject(obj, opts) {
    const o = opts || {};
    obj.name = obj.name || '';
    obj.cvId = obj.cvId || ('cvo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7));
    canvas().add(obj);
    if (!o.keepTool) CV.setTool('select');
    canvas().setActiveObject(obj);
    canvas().requestRenderAll();
    CV.commit();
    CV.refreshUI();
    return obj;
  }

  function addImageFromUrl(url, opts) {
    const o = opts || {};
    return new Promise((resolve) => {
      fabric.Image.fromURL(url, (img) => {
        if (!img || !img.width) { CV.notify('图片加载失败'); resolve(null); return; }
        const maxW = CV.state.size.w * 0.7;
        const maxH = CV.state.size.h * 0.7;
        const k = Math.min(1, maxW / img.width, maxH / img.height);
        img.set({
          left: o.x != null ? o.x : Math.round((CV.state.size.w - img.width * k) / 2),
          top: o.y != null ? o.y : Math.round((CV.state.size.h - img.height * k) / 2),
          scaleX: k,
          scaleY: k,
          assetId: o.assetId || '',
          kind: 'image',
          uniScaleKey: 'altKey',
        });
        img.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false });
        addObject(img, o);
        resolve(img);
      }, { crossOrigin: 'anonymous' });
    });
  }

  function addAsset(asset, opts) {
    if (!asset || !asset.id) return Promise.resolve(null);
    return addImageFromUrl('/api/assets/file/' + encodeURIComponent(asset.id), Object.assign({ assetId: asset.id }, opts || {}));
  }

  function addText(text, opts) {
    const o = opts || {};
    const p = o.point || { x: CV.state.size.w / 2 - 120, y: CV.state.size.h / 2 - 20 };
    const t = new fabric.IText(text || (o.placeholder || '双击编辑文字'), {
      left: p.x,
      top: p.y,
      fontFamily: 'Alibaba PuHuiTi',
      fontSize: o.fontSize || 48,
      fontWeight: o.fontWeight || 'normal',
      fontStyle: o.fontStyle || 'normal',
      underline: Boolean(o.underline),
      textAlign: o.textAlign || 'left',
      fill: o.fill || '#1F2329',
      lineHeight: 1.25,
      kind: 'text',
      cvRole: o.role || '',
    });
    addObject(t, { keepTool: o.keepTool });
    if (!o.noEdit) t.enterEditing();
    return t;
  }

  function addRect(opts) {
    const o = opts || {};
    const p = o.point || { x: CV.state.size.w / 2 - 150, y: CV.state.size.h / 2 - 100 };
    const r = new fabric.Rect({
      left: p.x, top: p.y, width: o.w || 300, height: o.h || 200,
      fill: o.fill || '#EAF1FF', stroke: o.stroke || '#2F6FE4', strokeWidth: o.strokeWidth == null ? 2 : o.strokeWidth,
      rx: o.rx || 0, ry: o.rx || 0, kind: 'rect',
    });
    return addObject(r, { keepTool: o.keepTool });
  }

  function addCircle(opts) {
    const o = opts || {};
    const p = o.point || { x: CV.state.size.w / 2 - 110, y: CV.state.size.h / 2 - 110 };
    const c = new fabric.Circle({
      left: p.x, top: p.y, radius: o.r || 110,
      fill: o.fill || '#EAF1FF', stroke: o.stroke || '#2F6FE4', strokeWidth: o.strokeWidth == null ? 2 : o.strokeWidth,
      kind: 'circle',
    });
    return addObject(c, { keepTool: o.keepTool });
  }

  function addLine(opts) {
    const o = opts || {};
    const p = o.point || { x: CV.state.size.w / 2 - 160, y: CV.state.size.h / 2 };
    const l = new fabric.Line([0, 0, 320, 0], {
      left: p.x, top: p.y, stroke: o.stroke || '#1F2329', strokeWidth: o.strokeWidth || 4,
      strokeLineCap: 'round', kind: 'line',
    });
    return addObject(l, { keepTool: o.keepTool });
  }

  function createArrow(len, color) {
    const L = Math.max(48, len || 320);
    const body = new fabric.Rect({ left: 0, top: -4, width: L - 20, height: 8, fill: color, strokeWidth: 0, rx: 4, ry: 4 });
    const head = new fabric.Triangle({ left: L - 22, top: -11, width: 22, height: 22, fill: color, angle: 90, originX: 'left', originY: 'top' });
    return new fabric.Group([body, head], { kind: 'arrow', originX: 'left', originY: 'center' });
  }

  function addArrow(opts) {
    const o = opts || {};
    const p = o.point || { x: CV.state.size.w / 2 - 160, y: CV.state.size.h / 2 };
    const g = createArrow(o.len || 320, o.stroke || '#2F6FE4');
    g.set({ left: p.x, top: p.y, angle: o.angle || 0 });
    return addObject(g, { keepTool: o.keepTool });
  }

  function addQr(url) {
    return addImageFromUrl(url, { kind: 'qr' });
  }

  function addSticker(char) {
    const t = new fabric.IText(char, {
      left: CV.state.size.w / 2 - 60, top: CV.state.size.h / 2 - 60,
      fontFamily: 'Segoe UI Emoji, Apple Color Emoji, sans-serif',
      fontSize: 140, fill: '#1F2329', kind: 'sticker',
    });
    return addObject(t);
  }

  /* ---------------------------- 画布上点选绘制 ---------------------------- */

  const DRAW_TOOLS = ['rect', 'circle', 'line', 'arrow'];

  function bindDrawing() {
    const c = canvas();
    c.on('mouse:down', (opt) => {
      const tool = CV.state.tool;
      if (tool === 'select' || tool === 'image' || tool === 'qr' || tool === 'sticker') return;
      if (opt.e && (opt.e.button === 3 || opt.e.button === 1)) return;
      const p = centerOfPointer(opt);
      if (tool === 'text') {
        if (opt.target && opt.target.type === 'i-text') return;
        addText('', { point: p, noEdit: false });
        return;
      }
      if (tool === 'pen') return;
      if (DRAW_TOOLS.indexOf(tool) >= 0 && !opt.target) {
        drawGesture = { tool, start: p, current: p, obj: null, shift: Boolean(opt.e && opt.e.shiftKey) };
        opt.e.preventDefault();
        c.selection = false;
        c.defaultCursor = 'crosshair';
      }
    });
    c.on('mouse:move', (opt) => {
      if (!drawGesture) return;
      const p = centerOfPointer(opt);
      drawGesture.current = p;
      if (opt.e) {
        drawGesture.shift = Boolean(opt.e.shiftKey);
        drawGesture.alt = Boolean(opt.e.altKey);
      }
      if (!drawGesture.obj && Math.hypot(p.x - drawGesture.start.x, p.y - drawGesture.start.y) < 3) return;
      updateDrawGesture(false);
    });
    c.on('mouse:up', () => {
      if (!drawGesture) return;
      const g = drawGesture;
      drawGesture = null;
      c.selection = true;
      if (g.obj) {
        g.obj.set({ selectable: true, evented: true, opacity: 1 });
        g.obj.setCoords();
        c.setActiveObject(g.obj);
        CV.setTool('select');
        CV.snapshotNow();
        CV.refreshUI();
      } else if (g.tool === 'rect') addRect({ point: { x: g.start.x - 150, y: g.start.y - 100 } });
      else if (g.tool === 'circle') addCircle({ point: { x: g.start.x - 110, y: g.start.y - 110 } });
      else if (g.tool === 'line') addLine({ point: g.start });
      else if (g.tool === 'arrow') addArrow({ point: g.start });
    });
    c.on('path:created', () => {
      c.isDrawingMode = false;
      CV.setTool('select');
      CV.snapshotNow();
      CV.refreshUI();
    });
  }

  function updateDrawGesture(final) {
    const g = drawGesture;
    if (!g) return;
    let x1 = g.start.x; let y1 = g.start.y; let x2 = g.current.x; let y2 = g.current.y;
    if (g.tool === 'line' && (g.shift || g._shift)) {
      if (Math.abs(x2 - x1) > Math.abs(y2 - y1)) y2 = y1; else x2 = x1;
    }
    let left = Math.min(x1, x2); let top = Math.min(y1, y2);
    let w = Math.abs(x2 - x1); let h = Math.abs(y2 - y1);
    if ((g.tool === 'rect' || g.tool === 'circle') && (g.shift || g._shift)) {
      const side = Math.max(w, h);
      w = h = side;
      if (x2 < x1) left = x1 - side;
      if (y2 < y1) top = y1 - side;
    }
    if (!g.obj) {
      const common = { left, top, selectable: false, evented: false, kind: g.tool, originX: 'left', originY: 'top' };
      if (g.tool === 'rect') g.obj = new fabric.Rect(Object.assign({}, common, { width: 1, height: 1, fill: 'rgba(47,111,228,.10)', stroke: '#2F6FE4', strokeWidth: 2 }));
      else if (g.tool === 'circle') g.obj = new fabric.Ellipse(Object.assign({}, common, { rx: 0.5, ry: 0.5, fill: 'rgba(47,111,228,.10)', stroke: '#2F6FE4', strokeWidth: 2 }));
      else if (g.tool === 'line') g.obj = new fabric.Line([x1, y1, x2, y2], { stroke: '#1F2329', strokeWidth: 4, strokeLineCap: 'round', selectable: false, evented: false, kind: 'line' });
      else {
        g.obj = createArrow(320, '#2F6FE4');
        g.obj.set({ left: x1, top: y1, selectable: false, evented: false, opacity: 0.75 });
      }
      canvas().add(g.obj);
    }
    const o = g.obj;
    if (g.tool === 'rect') o.set({ left, top, width: Math.max(1, w), height: Math.max(1, h) });
    else if (g.tool === 'circle') o.set({ left, top, rx: Math.max(0.5, w / 2), ry: Math.max(0.5, h / 2), originX: 'left', originY: 'top' });
    else if (g.tool === 'line') {
      o.set({ x1, y1, x2, y2 });
    } else if (g.tool === 'arrow') {
      const len = Math.max(48, Math.hypot(x2 - x1, y2 - y1));
      const k = len / 320;
      o.set({ left: x1, top: y1, angle: Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI, scaleX: k, scaleY: k });
    }
    o.setCoords();
    canvas().requestRenderAll();
    if (final) o.set({ selectable: true, evented: true, opacity: 1 });
  }

  function onTool(tool) {
    if (!CV || !canvas()) return;
    canvas().isDrawingMode = tool === 'pen';
    if (tool === 'pen') {
      canvas().freeDrawingBrush.color = CV.state.penColor || '#1F2329';
      canvas().freeDrawingBrush.width = CV.state.penWidth || 6;
      canvas().defaultCursor = 'crosshair';
    }
  }

  /* ---------------------------- 选中与删除 / 复制 ---------------------------- */

  function selected() {
    return canvas().getActiveObjects().filter((o) => o && o.type !== 'activeSelection') || [];
  }

  function textStyle(kind) {
    const o = canvas().getActiveObject();
    if (!o || !/^(i-text|text|textbox)$/.test(o.type)) { CV.notify('先选中一个文字对象'); return; }
    if (kind === 'bold') o.set({ fontWeight: (o.fontWeight === 'bold' || Number(o.fontWeight) >= 600) ? 'normal' : 'bold' });
    if (kind === 'italic') o.set({ fontStyle: o.fontStyle === 'italic' ? 'normal' : 'italic' });
    if (kind === 'underline') o.set({ underline: !o.underline });
    o.setCoords();
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.renderProps();
  }

  function removeSelected() {
    const objs = canvas().getActiveObjects();
    if (!objs.length) { CV.notify('先选中要删除的对象'); return; }
    if (objs.length > 1) {
      canvas().discardActiveObject();
    }
    objs.forEach((o) => canvas().remove(o));
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.refreshUI();
  }

  function copy() {
    const active = canvas().getActiveObject();
    const isMulti = active && active.type === 'activeSelection';
    const objs = isMulti ? active.getObjects().slice() : canvas().getActiveObjects();
    if (!objs.length) { CV.notify('先选中要复制的内容'); return; }
    // 先正常取消多选：Fabric 会且只会把组内坐标还原一次。
    // 不能再手动 active.destroy()，否则恢复选择时会二次叠加变换。
    if (isMulti) canvas().discardActiveObject();
    CV.state.clipboard = objs.map((o) => o.toObject(PROPS));
    if (isMulti) {
      const sel = new fabric.ActiveSelection(objs, { canvas: canvas() });
      canvas().setActiveObject(sel);
    }
    try { localStorage.setItem('cv_clipboard', JSON.stringify({ v: 1, objects: CV.state.clipboard, at: Date.now() })); } catch (e) { /* 超出容量时仅保留本次会话 */ }
    CV.notify('已复制 ' + objs.length + ' 个对象');
  }

  function paste() {
    let list = CV.state.clipboard;
    if ((!list || !list.length)) {
      try {
        const saved = JSON.parse(localStorage.getItem('cv_clipboard') || 'null');
        if (saved && Array.isArray(saved.objects) && Date.now() - Number(saved.at || 0) < 7 * 86400000) list = saved.objects;
      } catch (e) { list = null; }
    }
    if (!list || !list.length) { CV.notify('剪贴板是空的；也可以直接 Ctrl+V 粘贴截图'); return; }
    const created = [];
    const seq = ++pasteSeq;
    const offset = 24 + (seq % 6) * 4;
    let pending = list.length;
    let failed = 0;
    list.forEach((raw) => {
      fabric.util.enlivenObjects([JSON.parse(JSON.stringify(raw))], (objs) => {
        objs.forEach((o) => {
          o.cvId = 'cvo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
          o.set({ left: (o.left || 0) + offset, top: (o.top || 0) + offset, evented: true });
          if (o.locked) CV.applyObjectFlags(o);
          o.kind = o.kind || 'image';
          canvas().add(o);
          created.push(o);
        });
        if (!objs.length) failed += 1;
        pending -= 1;
        if (pending === 0) {
          if (created.length) {
            canvas().discardActiveObject();
            if (created.length === 1) canvas().setActiveObject(created[0]);
            else {
              const sel = new fabric.ActiveSelection(created, { canvas: canvas() });
              canvas().setActiveObject(sel);
            }
            canvas().requestRenderAll();
            CV.snapshotNow();
            CV.refreshUI();
            CV.notify(failed ? '部分内容已粘贴，' + failed + ' 项失败' : '已粘贴');
          } else CV.notify('粘贴失败：内容无法恢复');
        }
      });
    });
  }

  function duplicate() {
    const objs = canvas().getActiveObjects();
    if (!objs.length) return;
    copy();
    paste();
  }

  /* ---------------------------- 对齐 / 分布 / 层级 ---------------------------- */

  function clearSelectionForTransform() {
    const active = canvas().getActiveObject();
    const hadMulti = active && active.type === 'activeSelection';
    if (hadMulti) canvas().discardActiveObject();
    return hadMulti;
  }

  function restoreSelection(objs, multi) {
    if (!multi || !objs.length) return;
    const sel = new fabric.ActiveSelection(objs, { canvas: canvas() });
    canvas().setActiveObject(sel);
  }

  function align(mode) {
    const active0 = canvas().getActiveObject();
    const objs0 = active0 && active0.type === 'activeSelection' ? active0.getObjects().slice() : canvas().getActiveObjects();
    if (!objs0.length) { CV.notify('先选中对象'); return; }
    if ((mode === 'hdist' || mode === 'vdist') && objs0.length < 3) { CV.notify('至少选中 3 个对象才能等距分布'); return; }
    const multi = clearSelectionForTransform();
    const objs = objs0;
    const W = CV.state.size.w;
    const H = CV.state.size.h;
    if (objs.length === 1) {
      const o = objs[0];
      const r = o.getBoundingRect(true, true);
      if (mode === 'left') o.left += 0 - r.left;
      if (mode === 'hcenter') o.left += (W - r.width) / 2 - r.left;
      if (mode === 'right') o.left += W - r.width - r.left;
      if (mode === 'top') o.top += 0 - r.top;
      if (mode === 'vcenter') o.top += (H - r.height) / 2 - r.top;
      if (mode === 'bottom') o.top += H - r.height - r.top;
      o.setCoords();
    } else {
      const rects = objs.map((o) => ({ o, r: o.getBoundingRect(true, true) }));
      const minL = Math.min.apply(null, rects.map((x) => x.r.left));
      const maxR = Math.max.apply(null, rects.map((x) => x.r.left + x.r.width));
      const minT = Math.min.apply(null, rects.map((x) => x.r.top));
      const maxB = Math.max.apply(null, rects.map((x) => x.r.top + x.r.height));
      rects.forEach(({ o, r }) => {
        if (mode === 'left') o.left += minL - r.left;
        else if (mode === 'right') o.left += maxR - (r.left + r.width);
        else if (mode === 'hcenter') o.left += (minL + maxR) / 2 - (r.left + r.width / 2);
        else if (mode === 'top') o.top += minT - r.top;
        else if (mode === 'bottom') o.top += maxB - (r.top + r.height);
        else if (mode === 'vcenter') o.top += (minT + maxB) / 2 - (r.top + r.height / 2);
        else if (mode === 'hdist') {
          // 水平等间距
        }
        o.setCoords();
      });
      if (mode === 'hdist' || mode === 'vdist') {
        const axis = mode === 'hdist' ? 'x' : 'y';
        const sorted = rects.slice().sort((a, b) => (axis === 'x' ? a.r.left - b.r.left : a.r.top - b.r.top));
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        const total = axis === 'x'
          ? (last.r.left + last.r.width) - first.r.left
          : (last.r.top + last.r.height) - first.r.top;
        const used = sorted.reduce((n, x) => n + (axis === 'x' ? x.r.width : x.r.height), 0);
        const gap = (total - used) / (sorted.length - 1);
        let cursor = axis === 'x' ? first.r.left : first.r.top;
        sorted.forEach(({ o, r }) => {
          if (axis === 'x') { o.left += cursor - r.left; cursor += r.width + gap; }
          else { o.top += cursor - r.top; cursor += r.height + gap; }
          o.setCoords();
        });
      }
    }
    restoreSelection(objs, multi);
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.renderProps();
  }

  function layerOp(op) {
    const active0 = canvas().getActiveObject();
    const objs = active0 && active0.type === 'activeSelection' ? active0.getObjects().slice() : canvas().getActiveObjects();
    if (!objs.length) { CV.notify('先选中对象'); return; }
    clearSelectionForTransform();
    // 置顶/置底保持多选对象之间的相对顺序
    const ordered = objs.slice().sort((a, b) => canvas().getObjects().indexOf(a) - canvas().getObjects().indexOf(b));
    if (op === 'front') ordered.forEach((o) => canvas().bringToFront(o));
    else if (op === 'back') ordered.slice().reverse().forEach((o) => canvas().sendToBack(o));
    else if (op === 'up') ordered.slice().reverse().forEach((o) => canvas().bringForward(o));
    else if (op === 'down') ordered.forEach((o) => canvas().sendBackwards(o));
    restoreSelection(objs, objs.length > 1);
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.renderLayers();
  }

  function group() {
    const active = canvas().getActiveObject();
    if (!active) { CV.notify('至少选中两个对象才能编组'); return; }
    if (active.type === 'activeSelection') {
      const g = active.toGroup();
      g.set({ kind: 'group', name: g.name || '' });
      g.setCoords();
      canvas().setActiveObject(g);
    } else {
      const objs = canvas().getActiveObjects().filter((o) => o.type !== 'activeSelection');
      if (objs.length < 2) { CV.notify('至少选中两个对象才能编组'); return; }
      const g = new fabric.Group(objs, { kind: 'group' });
      canvas().discardActiveObject();
      objs.forEach((o) => canvas().remove(o));
      canvas().add(g);
      canvas().setActiveObject(g);
    }
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.refreshUI();
    CV.notify('已编组，之后可整体拖动；双击组内对象可单独编辑');
  }

  function ungroup() {
    const active = canvas().getActiveObject();
    if (!active || active.type !== 'group') { CV.notify('选中一个编组再解组'); return; }
    const sel = active.toActiveSelection();
    canvas().setActiveObject(sel);
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.refreshUI();
  }

  function setLocked(o, next) {
    o.locked = Boolean(next);
    o.selectable = !next;
    o.evented = !next;
    o.lockMovementX = o.lockMovementY = next;
    o.lockScalingX = o.lockScalingY = next;
    o.lockRotation = next;
    o.hasControls = !next;
    o.hasBorders = !next;
  }

  function toggleLock() {
    const objs = canvas().getActiveObjects();
    if (!objs.length) { CV.notify('先在图层里选择要锁定的对象'); return; }
    const next = !objs.every((o) => o.locked);
    objs.forEach((o) => setLocked(o, next));
    if (next) canvas().discardActiveObject();
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.refreshUI();
    CV.notify(next ? '已锁定，防止误移动；可在左侧图层解锁' : '已解锁');
  }

  function renameObject(o) {
    const target = o || canvas().getActiveObject();
    if (!target) { CV.notify('先选中一个图层'); return; }
    const name = prompt('给这个图层起个名字', target.name || objectLabel(target));
    if (name == null) return;
    target.name = String(name).trim().slice(0, 40);
    CV.snapshotNow();
    CV.renderLayers();
    CV.renderProps();
  }

  function nudge(dx, dy) {
    const o = canvas().getActiveObject();
    if (!o || o.locked) return false;
    o.set({ left: o.left + dx, top: o.top + dy });
    o.setCoords();
    canvas().requestRenderAll();
    CV.commit();
    if (CV.renderProps) CV.renderProps();
    return true;
  }

  function toggleHide() {
    const objs = canvas().getActiveObjects();
    if (!objs.length) return;
    objs.forEach((o) => { o.hidden = !o.hidden; o.visible = !o.hidden; });
    canvas().discardActiveObject();
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.renderLayers();
  }

  /* ---------------------------- 图层 ---------------------------- */

  function objectLabel(o) {
    if (!o) return '对象';
    if (o.name) return o.name;
    if (o.kind === 'text' || o.type === 'i-text' || o.type === 'text') return '文字：' + String(o.text || '').replace(/\s+/g, ' ').slice(0, 12);
    if (o.kind === 'image' || o.type === 'image') return o.assetId ? '图片素材' : '图片';
    if (o.kind === 'rect') return '矩形';
    if (o.kind === 'circle') return '圆形';
    if (o.kind === 'line' || o.type === 'line') return '直线';
    if (o.kind === 'arrow') return '箭头';
    if (o.kind === 'qr') return '二维码';
    if (o.kind === 'sticker') return '贴纸';
    if (o.type === 'group' || o.type === 'activeSelection') return '编组';
    return o.type || '对象';
  }

  function renderLayers() {
    const box = $('cvLayerList');
    if (!box) return;
    const objs = canvas().getObjects().slice().reverse();
    if (!objs.length) {
      box.innerHTML = '<div class="cv-empty">画布还是空的，从左侧素材库拖图进来，或用上方工具画一个。</div>';
      return;
    }
    box.innerHTML = '<div class="cv-layer-tip">拖动行可排序；双击名称可重命名</div>' + objs.map((o, i) => ''
      + '<div class="cv-layer' + (canvas().getActiveObjects().indexOf(o) >= 0 ? ' on' : '') + '" data-idx="' + i + '" draggable="true">'
      +   '<span class="cv-layer-ico">' + layerIcon(o) + '</span>'
      +   '<button class="cv-layer-name" data-act="select" title="单击选择，双击改名">' + CV.escapeHtml(objectLabel(o)) + '</button>'
      +   '<span class="cv-layer-ops">'
      +     '<button data-act="up" title="上移一层">↑</button>'
      +     '<button data-act="down" title="下移一层">↓</button>'
      +     '<button data-act="hide" title="显示/隐藏">' + (o.hidden ? '🚫' : '👁') + '</button>'
      +     '<button data-act="lock" title="锁定/解锁">' + (o.locked ? '🔒' : '🔓') + '</button>'
      +   '</span>'
      + '</div>').join('');
    box.querySelectorAll('.cv-layer').forEach((row) => {
      const rowIndex = Number(row.dataset.idx);
      const o = objs[rowIndex];
      row.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]');
        if (!act) return;
        e.stopPropagation();
        if (act.dataset.act === 'hide') {
          o.hidden = !o.hidden; o.visible = !o.hidden;
          if (o.hidden && canvas().getActiveObjects().indexOf(o) >= 0) canvas().discardActiveObject();
          canvas().requestRenderAll(); CV.snapshotNow(); CV.refreshUI(); return;
        }
        if (act.dataset.act === 'lock') { setLocked(o, !o.locked); canvas().requestRenderAll(); CV.snapshotNow(); CV.refreshUI(); return; }
        if (act.dataset.act === 'up' || act.dataset.act === 'down') {
          if (act.dataset.act === 'up') canvas().bringForward(o); else canvas().sendBackwards(o);
          canvas().requestRenderAll(); CV.snapshotNow(); renderLayers(); return;
        }
        if (act.dataset.act === 'select') {
          if (o.locked) { CV.notify('这个图层已锁定，点右侧解锁后可编辑'); return; }
          if (e.shiftKey) {
            const list = canvas().getActiveObjects().slice();
            if (list.indexOf(o) < 0) list.push(o);
            canvas().discardActiveObject();
            if (list.length > 1) canvas().setActiveObject(new fabric.ActiveSelection(list, { canvas: canvas() }));
            else canvas().setActiveObject(o);
          } else {
            canvas().discardActiveObject();
            canvas().setActiveObject(o);
          }
          canvas().requestRenderAll();
          CV.refreshUI();
        }
      });
      row.addEventListener('dblclick', (e) => {
        if (e.target.closest('[data-act="hide"],[data-act="lock"],[data-act="up"],[data-act="down"]')) return;
        renameObject(o);
      });
      row.addEventListener('dragstart', (e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(rowIndex));
        row.classList.add('dragging');
      });
      row.addEventListener('dragend', () => row.classList.remove('dragging'));
      row.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = Number(e.dataTransfer.getData('text/plain'));
        if (!isFinite(from) || from === rowIndex) return;
        // 列表是倒序显示：拖到目标行的位置，再换算成画布堆栈索引
        const objects = canvas().getObjects();
        const fromObj = objs[from];
        const targetObj = o;
        if (!fromObj || !targetObj || fromObj === targetObj) return;
        const targetIndex = objects.indexOf(targetObj);
        canvas().remove(fromObj);
        const corrected = Math.max(0, Math.min(canvas().getObjects().length, targetIndex + (from < rowIndex ? 0 : 1)));
        canvas().insertAt(fromObj, corrected);
        canvas().requestRenderAll();
        CV.snapshotNow();
        renderLayers();
      });
    });
  }

  function layerIcon(o) {
    if (o.type === 'image') return '图';
    if (o.type === 'i-text' || o.type === 'text' || o.type === 'textbox') return 'T';
    if (o.type === 'group') return '组';
    if (o.type === 'line') return '线';
    if (o.type === 'path') return '笔';
    return '形';
  }

  /* ---------------------------- 属性面板 ---------------------------- */

  function row(label, inner) {
    return '<div class="cv-row"><label>' + label + '</label><div class="cv-field">' + inner + '</div></div>';
  }

  function num(id, value, step) {
    return '<input id="' + id + '" type="number" step="' + (step || 1) + '" value="' + Math.round(Number(value) || 0) + '">';
  }

  /* 滑块 + 数字框双联：拖动和手填都改同一个值 */
  function rangeNum(id, min, max, value, step) {
    const st = step || 1;
    return '<span class="cv-rangenum">'
      + '<input id="' + id + '" type="range" min="' + min + '" max="' + max + '" step="' + st + '" value="' + value + '">'
      + '<input class="cv-num" data-range="' + id + '" type="number" min="' + min + '" max="' + max + '" step="' + st + '" value="' + value + '">'
      + '</span>';
  }

  /* 把每个数字框与其滑块绑定，任一侧变动都同步另一侧并触发原有监听 */
  function bindNumSync(scope) {
    scope.querySelectorAll('input.cv-num[data-range]').forEach((box) => {
      const rng = scope.querySelector('#' + box.dataset.range);
      if (!rng) return;
      const mn = Number(rng.min);
      const mx = Number(rng.max);
      const clamp = (v) => {
        if (isFinite(mn)) v = Math.max(mn, v);
        if (isFinite(mx)) v = Math.min(mx, v);
        return v;
      };
      const fire = () => {
        rng.dispatchEvent(new Event('input', { bubbles: true }));
        rng.dispatchEvent(new Event('change', { bubbles: true }));
      };
      box.addEventListener('input', () => {
        if (box.value === '') return;
        const v = Number(box.value);
        if (!isFinite(v)) return;
        rng.value = String(clamp(v));
        fire();
      });
      box.addEventListener('change', () => {
        const v = clamp(Number(box.value));
        if (!isFinite(v)) { box.value = rng.value; return; }
        box.value = String(v);
        rng.value = String(v);
        fire();
      });
      rng.addEventListener('input', () => { box.value = rng.value; });
    });
  }

  function color(id, value) {
    return '<input id="' + id + '" type="color" value="' + (value || '#1F2329') + '">';
  }

  function renderProps() {
    const box = $('cvProps');
    if (!box || !CV.canvas) return;
    const objs = canvas().getActiveObjects();
    if (!objs.length) return renderPageProps(box);
    if (objs.length > 1) return renderMultiProps(box, objs);
    const o = objs[0];
    if (o.type === 'i-text' || o.type === 'text' || o.type === 'textbox') return renderTextProps(box, o);
    if (o.type === 'image') return renderImageProps(box, o);
    return renderShapeProps(box, o);
  }

  function renderPageProps(box) {
    const page = CV.currentPage() || {};
    const bg = page.bg || { type: 'color', color: '#ffffff' };
    box.innerHTML = ''
      + '<div class="cv-group-title">当前页面</div>'
      + row('名称', '<input id="cvpPageName" type="text" maxlength="30" value="' + CV.escapeHtml(page.name || '') + '">')
      + '<div class="cv-actions"><button class="cv-btn" id="cvpPageDup" type="button">复制本页</button><button class="cv-btn" id="cvpPageDel" type="button">删除本页</button></div>'
      + '<div class="cv-group-title">画布尺寸</div>'
      + row('宽 / 高', num('cvpW', CV.state.size.w) + num('cvpH', CV.state.size.h))
      + '<div class="cv-tip">改尺寸不会拉伸已有内容；如需等比适配，可选中对象后用“适应画布”。</div>'
      + '<div class="cv-group-title">背景</div>'
      + row('背景色', color('cvpBg', bg.color || '#ffffff') + '<label class="cv-check"><input id="cvpTransparent" type="checkbox"' + (bg.type === 'transparent' ? ' checked' : '') + '> 透明</label>')
      + row('背景图', '<button class="cv-btn" id="cvpBgImg" type="button">从素材库选</button>' + (bg.type === 'image' ? '<button class="cv-btn" id="cvpBgClear" type="button">清除</button>' : ''))
      + '<div class="cv-group-title">辅助与吸附</div>'
      + '<label class="cv-check cv-block-check"><input id="cvpSnap" type="checkbox"' + (CV.state.snap ? ' checked' : '') + '> 智能吸附（对象边缘 / 中心 / 参考线）</label>'
      + '<label class="cv-check cv-block-check"><input id="cvpGrid" type="checkbox"' + (CV.state.grid ? ' checked' : '') + '> 显示网格（20px 小格 / 100px 大格）</label>'
      + '<div class="cv-actions"><button class="cv-btn" id="cvpCenterGuides" type="button">添加居中参考线</button><button class="cv-btn" id="cvpClearGuides" type="button">清空参考线</button></div>'
      + '<div class="cv-tip">从上方或左侧标尺按住往外拖，可以拉出参考线；双击参考线删除。Ctrl+滚轮缩放，空格+拖动平移。</div>';

    const w = box.querySelector('#cvpW');
    const h = box.querySelector('#cvpH');
    const apply = () => {
      const nw = Math.max(64, Math.min(8000, Number(w.value) || CV.state.size.w));
      const nh = Math.max(64, Math.min(8000, Number(h.value) || CV.state.size.h));
      CV.state.size = { w: nw, h: nh };
      CV.applySizeToCanvas();
      CV.commit();
      CV.renderProps();
    };
    w.addEventListener('change', apply);
    h.addEventListener('change', apply);
    const pageName = box.querySelector('#cvpPageName');
    if (pageName) pageName.addEventListener('change', () => {
      const page2 = CV.currentPage();
      if (!page2) return;
      page2.name = pageName.value.trim().slice(0, 30) || page2.name;
      CV.renderPageBar(); CV.commit();
    });
    const dupPage = box.querySelector('#cvpPageDup');
    if (dupPage) dupPage.addEventListener('click', () => CVProjectDuplicatePage());
    const delPage = box.querySelector('#cvpPageDel');
    if (delPage) delPage.addEventListener('click', async () => {
      if (CV.state.pages.length <= 1) { CV.notify('至少保留一个页面'); return; }
      if (!await askConfirmPage('删除当前页面？删除后可从之前保存的历史版本找回。')) return;
      CV.deletePage(CV.state.active);
      CV.snapshotNow();
    });
    const transparent = box.querySelector('#cvpTransparent');
    if (transparent) transparent.addEventListener('change', () => {
      const page2 = CV.currentPage();
      if (!page2) return;
      page2.bg = transparent.checked ? { type: 'transparent' } : { type: 'color', color: box.querySelector('#cvpBg').value };
      CV.applyPageBackground(); CV.snapshotNow(); CV.renderProps();
    });
    box.querySelector('#cvpBg').addEventListener('input', (e) => {
      const page2 = CV.currentPage();
      if (!page2) return;
      page2.bg = { type: 'color', color: e.target.value };
      if (transparent) transparent.checked = false;
      CV.applyPageBackground();
      CV.commit();
    });
    const bgBtn = box.querySelector('#cvpBgImg');
    if (bgBtn) bgBtn.addEventListener('click', () => {
      if (window.CVProject) CVProject.pickAssets((asset) => {
        const page2 = CV.currentPage();
        if (!page2) return;
        page2.bg = { type: 'image', image: '/api/assets/file/' + encodeURIComponent(asset.id) };
        CV.applyPageBackground();
        CV.commit();
        CV.renderProps();
      }, { title: '选择背景图' });
    });
    const bgClear = box.querySelector('#cvpBgClear');
    if (bgClear) bgClear.addEventListener('click', () => {
      const page2 = CV.currentPage();
      if (!page2) return;
      page2.bg = { type: 'color', color: '#ffffff' };
      CV.applyPageBackground();
      CV.commit();
      CV.renderProps();
    });
    const snap = box.querySelector('#cvpSnap');
    if (snap) snap.addEventListener('change', () => { CV.toggleSnap(snap.checked); CV.notify(snap.checked ? '已开启智能吸附' : '已关闭吸附'); });
    const grid = box.querySelector('#cvpGrid');
    if (grid) grid.addEventListener('change', () => CV.toggleGrid(grid.checked));
    const centerGuides = box.querySelector('#cvpCenterGuides');
    if (centerGuides) centerGuides.addEventListener('click', () => {
      CV.state.guides = { x: [CV.state.size.w / 2], y: [CV.state.size.h / 2] };
      CV.drawRulers(); CV.commit(); CV.notify('已添加水平、垂直居中参考线');
    });
    box.querySelector('#cvpClearGuides').addEventListener('click', () => {
      CV.state.guides = { x: [], y: [] };
      CV.drawRulers(); CV.commit();
    });
  }

  function askConfirmPage(message) {
    if (window.UI && UI.confirm) return UI.confirm({ title: '删除页面', message, danger: true, confirmText: '删除' });
    return Promise.resolve(window.confirm(message));
  }

  function CVProjectDuplicatePage() {
    if (window.CVProject && CVProject.duplicateCurrentPage) CVProject.duplicateCurrentPage();
  }

  function visualRect(o) {
    const r = o.getBoundingRect(true, true);
    return { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  }

  function propNameAndTransform(o) {
    const r = visualRect(o);
    return '<div class="cv-group-title">图层</div>'
      + row('名称', '<input id="cvpName" type="text" maxlength="40" value="' + CV.escapeHtml(o.name || '') + '" placeholder="' + CV.escapeHtml(objectLabel(o)) + '">')
      + '<div class="cv-actions cv-mini-actions">'
      + '<button class="cv-btn" data-common="flipH" type="button" title="水平翻转">水平翻转</button>'
      + '<button class="cv-btn" data-common="flipV" type="button" title="垂直翻转">垂直翻转</button>'
      + '<button class="cv-btn" data-common="centerH" type="button">水平居中</button>'
      + '<button class="cv-btn" data-common="centerV" type="button">垂直居中</button>'
      + '<button class="cv-btn" data-common="fit" type="button">适应画布</button>'
      + '</div>'
      + '<div class="cv-group-title">位置与大小</div>'
      + row('X / Y', num('cvpX', r.left) + num('cvpY', r.top))
      + row('宽 / 高', num('cvpW2', r.width) + num('cvpH2', r.height))
      + row('比例', '<label class="cv-check"><input id="cvpRatio" type="checkbox"' + (o.type === 'image' ? ' checked' : '') + '> 锁定宽高比（推荐图片使用）</label>')
      + row('旋转', '<input id="cvpRot" type="number" min="-360" max="360" value="' + Math.round(o.angle || 0) + '">')
      + row('透明', rangeNum('cvpOpacity', 0, 100, Math.round((o.opacity == null ? 1 : o.opacity) * 100)));
  }

  function bindCommon(box, o) {
    const get = (id) => box.querySelector('#' + id);
    const set = (patch) => {
      o.set(patch);
      o.setCoords();
      canvas().requestRenderAll();
      CV.commit();
    };
    const name = get('cvpName');
    if (name) name.addEventListener('change', () => { o.name = name.value.trim().slice(0, 40); CV.commit(); CV.renderLayers(); });
    const x = get('cvpX'); const y = get('cvpY');
    if (x) x.addEventListener('change', () => { const r = visualRect(o); set({ left: o.left + (Number(x.value) - r.left) }); });
    if (y) y.addEventListener('change', () => { const r = visualRect(o); set({ top: o.top + (Number(y.value) - r.top) }); });
    const w = get('cvpW2'); const h = get('cvpH2');
    const ratio = get('cvpRatio');
    const resize = (axis) => {
      const r = visualRect(o);
      const keep = ratio && ratio.checked;
      if (axis === 'w' && w) {
        const tw = Math.max(4, Number(w.value) || r.width);
        const k = tw / r.width;
        o.set({ scaleX: (o.scaleX || 1) * k });
        if (keep) o.set({ scaleY: (o.scaleY || 1) * k });
      } else if (h) {
        const th = Math.max(4, Number(h.value) || r.height);
        const k = th / r.height;
        o.set({ scaleY: (o.scaleY || 1) * k });
        if (keep) o.set({ scaleX: (o.scaleX || 1) * k });
      }
      o.setCoords();
      // 保持左上角不动，避免输入尺寸后对象跳到别处
      const nr = visualRect(o);
      o.left += r.left - nr.left;
      o.top += r.top - nr.top;
      o.setCoords();
      canvas().requestRenderAll();
      CV.snapshotNow();
      CV.renderProps();
    };
    if (w) w.addEventListener('change', () => resize('w'));
    if (h) h.addEventListener('change', () => resize('h'));
    const rot = get('cvpRot');
    if (rot) rot.addEventListener('change', () => set({ angle: Number(rot.value) || 0 }));
    const op = get('cvpOpacity');
    if (op) op.addEventListener('input', () => set({ opacity: Math.max(0, Math.min(1, Number(op.value) / 100)) }));
    box.querySelectorAll('[data-common]').forEach((b) => b.addEventListener('click', () => {
      const act = b.dataset.common;
      if (act === 'flipH' || act === 'flipV') flipObject(o, act === 'flipH' ? 'flipX' : 'flipY');
      else if (act === 'centerH') align('hcenter');
      else if (act === 'centerV') align('vcenter');
      else if (act === 'fit') fitObject(o);
    }));
    bindNumSync(box);
  }

  function flipObject(o, prop) {
    const r = visualRect(o);
    o.set(prop, !o[prop]);
    o.setCoords();
    const nr = visualRect(o);
    o.left += r.cx - nr.cx;
    o.top += r.cy - nr.cy;
    o.setCoords();
    canvas().requestRenderAll();
    CV.snapshotNow();
    CV.renderProps();
  }

  function flipSelected(prop) {
    const active = canvas().getActiveObject();
    const objs = active && active.type === 'activeSelection' ? active.getObjects().slice() : canvas().getActiveObjects();
    if (!objs.length) return;
    clearSelectionForTransform();
    objs.forEach((o) => {
      const r = visualRect(o);
      o.set(prop, !o[prop]);
      o.setCoords();
      const nr = visualRect(o);
      o.left += r.cx - nr.cx;
      o.top += r.cy - nr.cy;
      o.setCoords();
    });
    restoreSelection(objs, objs.length > 1);
    canvas().requestRenderAll();
    CV.snapshotNow();
  }

  function fitObject(o) {
    const r = visualRect(o);
    const k = Math.min((CV.state.size.w * 0.9) / r.width, (CV.state.size.h * 0.9) / r.height, 20);
    o.set({ scaleX: (o.scaleX || 1) * k, scaleY: (o.scaleY || 1) * k });
    o.setCoords();
    align('hcenter');
    align('vcenter');
    CV.snapshotNow();
    CV.renderProps();
  }

  function fitSelectedToCanvas() {
    const objs = canvas().getActiveObjects();
    if (!objs.length) return;
    objs.forEach((o) => fitObject(o));
  }

  function renderTextProps(box, o) {
    const fontFamilies = [
      ['Alibaba PuHuiTi', '阿里普惠体 / 思源黑体'], ['Microsoft YaHei', '微软雅黑'], ['PingFang SC', '苹方'],
      ['SimSun', '宋体'], ['KaiTi', '楷体'], ['Arial', 'Arial'], ['Georgia', 'Georgia'],
    ];
    box.innerHTML = ''
      + '<div class="cv-group-title">快捷文字样式</div>'
      + '<div class="cv-text-presets">'
      + '<button type="button" data-preset="title"><b>大标题</b><em>64px 加粗</em></button>'
      + '<button type="button" data-preset="subtitle"><b>副标题</b><em>38px 中等</em></button>'
      + '<button type="button" data-preset="body"><b>正文</b><em>28px 常规</em></button>'
      + '<button type="button" data-preset="note"><b>注释</b><em>20px 灰色</em></button>'
      + '</div>'
      + '<div class="cv-group-title">文字内容</div>'
      + row('内容', '<textarea id="cvpText" rows="3" placeholder="输入文字；也可以直接在画布上双击修改">' + CV.escapeHtml(o.text || '') + '</textarea>')
      + row('字体', '<select id="cvpFont">' + fontFamilies.map((f) => '<option value="' + f[0] + '"' + (String(o.fontFamily || '').indexOf(f[0]) >= 0 ? ' selected' : '') + '>' + f[1] + '</option>').join('') + '</select>')
      + row('字号', '<input id="cvpSize" type="number" min="8" max="600" value="' + Math.round(o.fontSize || 48) + '">')
      + row('样式', '<div class="cv-seg" id="cvpFontStyle">'
        + '<button type="button" data-style="bold"' + (o.fontWeight === 'bold' || Number(o.fontWeight) >= 600 ? ' class="on"' : '') + ' title="加粗 Ctrl+B"><b>B</b></button>'
        + '<button type="button" data-style="italic"' + (o.fontStyle === 'italic' ? ' class="on"' : '') + ' title="斜体 Ctrl+I"><i>I</i></button>'
        + '<button type="button" data-style="underline"' + (o.underline ? ' class="on"' : '') + ' title="下划线 Ctrl+U"><u>U</u></button>'
        + '</div>')
      + row('行高', '<input id="cvpLh" type="number" step="0.05" min="0.8" max="3" value="' + (o.lineHeight || 1.25) + '">')
      + row('字距', '<input id="cvpLs" type="number" min="-200" max="800" value="' + Math.round(o.charSpacing || 0) + '">')
      + row('颜色', color('cvpColor', typeof o.fill === 'string' ? o.fill : '#1F2329'))
      + row('对齐', '<div class="cv-seg" id="cvpAlignText">'
        + ['left', 'center', 'right', 'justify'].map((v) => '<button type="button" data-v="' + v + '"' + (o.textAlign === v ? ' class="on"' : '') + '>' + ({ left: '左', center: '中', right: '右', justify: '两端' })[v] + '</button>').join('')
        + '</div>')
      + row('描边', color('cvpStroke', typeof o.stroke === 'string' && o.stroke ? o.stroke : '#FFFFFF') + '<input id="cvpStrokeW" type="number" min="0" max="40" value="' + (o.strokeWidth || 0) + '">')
      + propNameAndTransform(o);

    const text = box.querySelector('#cvpText');
    text.addEventListener('input', () => { o.set({ text: text.value }); o.setCoords(); canvas().requestRenderAll(); CV.commit(); });
    const font = box.querySelector('#cvpFont');
    font.addEventListener('change', () => { o.set({ fontFamily: font.value }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); });
    const size = box.querySelector('#cvpSize');
    size.addEventListener('change', () => { o.set({ fontSize: Math.max(8, Number(size.value) || 48) }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); CV.renderProps(); });
    const lh = box.querySelector('#cvpLh');
    lh.addEventListener('change', () => { o.set({ lineHeight: Math.max(0.8, Number(lh.value) || 1.25) }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); });
    const ls = box.querySelector('#cvpLs');
    ls.addEventListener('change', () => { o.set({ charSpacing: Number(ls.value) || 0 }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); });
    const c = box.querySelector('#cvpColor');
    c.addEventListener('input', () => { o.set({ fill: c.value }); canvas().requestRenderAll(); CV.commit(); });
    box.querySelectorAll('#cvpAlignText button').forEach((b) => {
      b.addEventListener('click', () => { o.set({ textAlign: b.dataset.v }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); renderProps(); });
    });
    box.querySelectorAll('#cvpFontStyle button').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.style === 'bold') o.set({ fontWeight: o.fontWeight === 'bold' ? 'normal' : 'bold' });
        if (b.dataset.style === 'italic') o.set({ fontStyle: o.fontStyle === 'italic' ? 'normal' : 'italic' });
        if (b.dataset.style === 'underline') o.set({ underline: !o.underline });
        o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); renderProps();
      });
    });
    box.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
      const p = b.dataset.preset;
      const presets = {
        title: { fontSize: 64, fontWeight: 'bold', fill: '#1F2329', lineHeight: 1.18 },
        subtitle: { fontSize: 38, fontWeight: 'bold', fill: '#1F2329', lineHeight: 1.25 },
        body: { fontSize: 28, fontWeight: 'normal', fill: '#46505F', lineHeight: 1.7 },
        note: { fontSize: 20, fontWeight: 'normal', fill: '#8A93A3', lineHeight: 1.5 },
      };
      o.set(presets[p]); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); renderProps();
    }));
    const sc = box.querySelector('#cvpStroke');
    sc.addEventListener('input', () => { o.set({ stroke: sc.value }); canvas().requestRenderAll(); CV.commit(); });
    const sw = box.querySelector('#cvpStrokeW');
    sw.addEventListener('change', () => { o.set({ strokeWidth: Math.max(0, Number(sw.value) || 0) }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); });
    bindCommon(box, o);
  }

  function filterValue(o, prop) {
    const f = (o.filters || []).find((x) => x && x[prop] != null && x.type !== 'Grayscale');
    return f ? Number(f[prop]) || 0 : 0;
  }

  function renderImageProps(box, o) {
    const src = o.getSrc();
    const safeSrc = /^(\/|data:image\/|https?:\/\/)/i.test(src) ? CV.escapeHtml(src) : '';
    box.innerHTML = ''
      + '<div class="cv-group-title">图片</div>'
      + (safeSrc ? '<div class="cv-thumb"><img src="' + safeSrc + '" alt=""></div>' : '')
      + '<div class="cv-actions">'
      +   '<button class="cv-btn" id="cvpReplace" type="button">替换图片</button>'
      +   '<button class="cv-btn" id="cvpCrop" type="button">裁剪</button>'
      +   '<button class="cv-btn" id="cvpRound" type="button">圆角</button>'
      +   '<button class="cv-btn" id="cvpResetClip" type="button">还原形状</button>'
      +   '<button class="cv-btn" id="cvpWhite" type="button">白底转透明</button>'
      + '</div>'
      + propNameAndTransform(o)
      + '<div class="cv-group-title">滤镜</div>'
      + row('亮度', rangeNum('cvpBright', -60, 60, Math.round(filterValue(o, 'brightness') * 100)))
      + row('对比', rangeNum('cvpContrast', -60, 60, Math.round(filterValue(o, 'contrast') * 100)))
      + row('饱和', rangeNum('cvpSat', -80, 80, Math.round(filterValue(o, 'saturation') * 100)))
      + row('模糊', rangeNum('cvpBlur', 0, 30, Math.round(filterValue(o, 'blur') * 10)))
      + '<div class="cv-actions"><button class="cv-btn' + (((o.filters || []).some((f) => f.type === 'Grayscale')) ? ' on' : '') + '" id="cvpGray" type="button">黑白</button><button class="cv-btn" id="cvpReset" type="button">重置滤镜</button></div>';

    box.querySelector('#cvpReplace').addEventListener('click', () => {
      if (window.CVProject) CVProject.pickAssets((asset) => {
        o.setSrc('/api/assets/file/' + encodeURIComponent(asset.id), () => {
          o.assetId = asset.id;
          o.setCoords();
          canvas().requestRenderAll();
          CV.snapshotNow();
          renderProps();
        });
      }, { title: '替换成哪张图片' });
    });
    box.querySelector('#cvpCrop').addEventListener('click', () => openCrop(o));
    box.querySelector('#cvpRound').addEventListener('click', () => applyRound(o));
    box.querySelector('#cvpResetClip').addEventListener('click', () => {
      o.cvClip = null;
      o.clipPath = null;
      o.set({ clipPath: null });
      o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); CV.notify('已还原为完整图片');
    });
    box.querySelector('#cvpWhite').addEventListener('click', () => whiteToTransparent(o));

    FILTER_DEFS.forEach((def) => {
      const el = box.querySelector('#' + def.id);
      if (!el) return;
      const apply = () => {
        const v = Number(el.value) / def.scale;
        const Cls = fabric.Image.filters[def.cls];
        o.filters = (o.filters || []).filter((f) => !(f instanceof Cls));
        if (Math.abs(v) > 0.001) o.filters.push(new Cls({ [def.key]: v }));
        o.applyFilters();
        canvas().requestRenderAll();
        CV.commit();
      };
      el.addEventListener('input', apply);
      el.addEventListener('change', () => CV.snapshotNow());
    });
    box.querySelector('#cvpGray').addEventListener('click', () => {
      const has = (o.filters || []).some((f) => f.type === 'Grayscale');
      o.filters = has ? o.filters.filter((f) => f.type !== 'Grayscale') : (o.filters || []).concat([new fabric.Image.filters.Grayscale()]);
      o.applyFilters();
      canvas().requestRenderAll();
      CV.snapshotNow();
      renderProps();
    });
    box.querySelector('#cvpReset').addEventListener('click', () => {
      o.filters = [];
      o.applyFilters();
      canvas().requestRenderAll();
      CV.snapshotNow();
      renderProps();
    });
    bindCommon(box, o);
  }

  function renderShapeProps(box, o) {
    const isLine = o.type === 'line';
    const isRect = o.type === 'rect';
    const noFill = !o.fill || o.fill === 'transparent' || o.fill === 'rgba(0,0,0,0)';
    box.innerHTML = ''
      + '<div class="cv-group-title">' + CV.escapeHtml(objectLabel(o)) + '</div>'
      + (isLine ? '' : row('填充', '<label class="cv-check"><input id="cvpNoFill" type="checkbox"' + (noFill ? ' checked' : '') + '> 无填充</label>' + color('cvpFill', typeof o.fill === 'string' && /^#/.test(o.fill) ? o.fill : '#EAF1FF')))
      + row('描边', color('cvpStroke', typeof o.stroke === 'string' && /^#/.test(o.stroke) ? o.stroke : '#2F6FE4') + '<input id="cvpStrokeW" type="number" min="0" max="80" value="' + (o.strokeWidth || 0) + '">')
      + (isRect ? row('圆角', '<input id="cvpRadius" type="number" min="0" max="500" value="' + Math.round((o.rx || 0) * (o.scaleX || 1)) + '">') : '')
      + propNameAndTransform(o);
    const fill = box.querySelector('#cvpFill');
    const noFillEl = box.querySelector('#cvpNoFill');
    if (fill) fill.addEventListener('input', () => { o.set({ fill: noFillEl && noFillEl.checked ? 'transparent' : fill.value }); canvas().requestRenderAll(); CV.commit(); });
    if (noFillEl) noFillEl.addEventListener('change', () => { o.set({ fill: noFillEl.checked ? 'transparent' : fill.value }); canvas().requestRenderAll(); CV.snapshotNow(); });
    const stroke = box.querySelector('#cvpStroke');
    if (stroke) stroke.addEventListener('input', () => { o.set({ stroke: stroke.value }); canvas().requestRenderAll(); CV.commit(); });
    const sw = box.querySelector('#cvpStrokeW');
    if (sw) sw.addEventListener('change', () => { o.set({ strokeWidth: Math.max(0, Number(sw.value) || 0) }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow(); });
    const radius = box.querySelector('#cvpRadius');
    if (radius) radius.addEventListener('change', () => {
      const r = Math.max(0, Number(radius.value) || 0) / (o.scaleX || 1);
      o.set({ rx: r, ry: r }); o.setCoords(); canvas().requestRenderAll(); CV.snapshotNow();
    });
    bindCommon(box, o);
  }

  function renderMultiProps(box, objs) {
    box.innerHTML = ''
      + '<div class="cv-group-title">已选 ' + objs.length + ' 个对象</div>'
      + '<div class="cv-actions">'
      +   '<button class="cv-btn" data-multi="hdist" type="button">水平等距</button>'
      +   '<button class="cv-btn" data-multi="vdist" type="button">垂直等距</button>'
      +   '<button class="cv-btn" data-multi="centerH" type="button">水平居中</button>'
      +   '<button class="cv-btn" data-multi="centerV" type="button">垂直居中</button>'
      +   '<button class="cv-btn" data-multi="flipH" type="button">水平翻转</button>'
      +   '<button class="cv-btn" data-multi="flipV" type="button">垂直翻转</button>'
      +   '<button class="cv-btn" data-multi="group" type="button">编组</button>'
      +   '<button class="cv-btn" data-multi="lock" type="button">锁定</button>'
      +   '<button class="cv-btn" data-multi="delete" type="button">删除</button>'
      + '</div>';
    box.querySelectorAll('[data-multi]').forEach((b) => {
      b.addEventListener('click', () => {
        const act = b.dataset.multi;
        if (act === 'group') group();
        else if (act === 'lock') toggleLock();
        else if (act === 'delete') removeSelected();
        else if (act === 'flipH') flipSelected('flipX');
        else if (act === 'flipV') flipSelected('flipY');
        else if (act === 'centerH') align('hcenter');
        else if (act === 'centerV') align('vcenter');
        else if (act === 'fitCanvas') fitSelectedToCanvas();
        else align(act);
      });
    });
  }

  /* ---------------------------- 裁剪 / 圆角 / 白底透明 ---------------------------- */

  function modal(title, bodyHtml, onOk, okText) {
    const mask = document.createElement('div');
    mask.className = 'cv-mask';
    mask.innerHTML = '<div class="cv-dialog"><div class="cv-dialog-head"><b>' + title + '</b><button class="cv-dialog-x" type="button">×</button></div>'
      + '<div class="cv-dialog-body">' + bodyHtml + '</div>'
      + '<div class="cv-dialog-foot"><button class="cv-btn" data-cancel type="button">取消</button>'
      + '<button class="cv-btn is-primary" data-ok type="button">' + (okText || '确定') + '</button></div></div>';
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
    mask.querySelector('.cv-dialog-x').addEventListener('click', close);
    mask.querySelector('[data-cancel]').addEventListener('click', close);
    mask.querySelector('[data-ok]').addEventListener('click', () => { if (onOk(mask) !== false) close(); });
    return mask;
  }

  function applyImageClip(o) {
    const data = o.cvClip;
    if (!data) { o.set({ clipPath: null }); return; }
    const W = o.width || 1;
    const H = o.height || 1;
    const cw = Math.max(1, W * Math.max(0.05, Math.min(1, Number(data.cw) || 1)));
    const ch = Math.max(1, H * Math.max(0.05, Math.min(1, Number(data.ch) || 1)));
    const ox = Math.max(-1, Math.min(1, Number(data.ox) || 0));
    const oy = Math.max(-1, Math.min(1, Number(data.oy) || 0));
    const sx = Math.abs(o.scaleX) || 1;
    const sy = Math.abs(o.scaleY) || 1;
    const radius = Math.max(0, Number(data.radius) || 0);
    const clip = new fabric.Rect({
      width: cw,
      height: ch,
      rx: radius / sx,
      ry: radius / sy,
      originX: 'center',
      originY: 'center',
      left: ox * (W - cw) / 2,
      top: oy * (H - ch) / 2,
      absolutePositioned: false,
    });
    o.set({ clipPath: clip });
  }

  function restoreClip(o) {
    try { applyImageClip(o); } catch (e) { o.clipPath = null; }
  }

  function openCrop(o) {
    const cur = o.cvClip || { cw: 1, ch: 1, ox: 0, oy: 0, radius: 0 };
    const mask = modal('裁剪图片', ''
      + '<div class="cv-field-row"><label>比例</label><select id="cvCropRatio">'
      + '<option value="original">保持原图</option>'
      + '<option value="1">1:1 方图</option><option value="1.7778">16:9 横图</option>'
      + '<option value="1.3333">4:3</option><option value="0.75">3:4 竖图</option>'
      + '<option value="0.5625">9:16</option>'
      + '</select></div>'
      + '<div class="cv-field-row"><label>水平位置</label>' + rangeNum('cvCropX', -100, 100, Math.round((cur.ox || 0) * 100)) + '</div>'
      + '<div class="cv-field-row"><label>垂直位置</label>' + rangeNum('cvCropY', -100, 100, Math.round((cur.oy || 0) * 100)) + '</div>'
      + '<div class="cv-tip">裁剪只改显示区域，不破坏原图；之后可重新裁剪或点“还原形状”。</div>', (m) => {
      const ratioSel = m.querySelector('#cvCropRatio').value;
      const ratio = ratioSel === 'original' ? (o.width || 1) / (o.height || 1) : Number(ratioSel);
      let cw = o.width;
      let ch = cw / ratio;
      if (ch > o.height) { ch = o.height; cw = ch * ratio; }
      o.cvClip = {
        cw: cw / o.width,
        ch: ch / o.height,
        ox: Number(m.querySelector('#cvCropX').value) / 100,
        oy: Number(m.querySelector('#cvCropY').value) / 100,
        radius: cur.radius || 0,
      };
      applyImageClip(o);
      o.setCoords();
      canvas().requestRenderAll();
      CV.snapshotNow();
      renderProps();
    }, '应用裁剪');
    bindNumSync(mask);
  }

  function applyRound(o) {
    const cur = o.cvClip || { cw: 1, ch: 1, ox: 0, oy: 0, radius: 0 };
    const r = prompt('圆角半径（px，0 表示直角）', String(Math.round(cur.radius || 24)));
    if (r == null) return;
    const radius = Math.max(0, Math.min(1000, Number(r) || 0));
    o.cvClip = Object.assign({}, cur, { radius });
    applyImageClip(o);
    o.setCoords();
    canvas().requestRenderAll();
    CV.snapshotNow();
  }

  // 白底转透明：把接近白色的像素抠掉，做 LOGO / 二维码去底很实用
  function whiteToTransparent(o) {
    const el = o._element;
    if (!el) { CV.notify('这张图暂时不能处理'); return; }
    try {
      const cv = document.createElement('canvas');
      cv.width = el.naturalWidth || el.width;
      cv.height = el.naturalHeight || el.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(el, 0, 0);
      const data = ctx.getImageData(0, 0, cv.width, cv.height);
      const px = data.data;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] > 238 && px[i + 1] > 238 && px[i + 2] > 238) px[i + 3] = 0;
      }
      ctx.putImageData(data, 0, 0);
      o.setSrc(cv.toDataURL('image/png'), () => {
        canvas().requestRenderAll();
        CV.commit();
        CV.notify('已把白底转成透明');
      });
    } catch (e) {
      CV.notify('处理失败：' + e.message);
    }
  }

  /* ---------------------------- 右键菜单 ---------------------------- */

  function bindContextMenu() {
    canvas().on('mouse:down', (opt) => {
      const e = opt.e;
      if (!e || e.button !== 3) return;
      e.preventDefault();
      openMenu(e.clientX, e.clientY);
    });
    window.addEventListener('pointerdown', (e) => {
      if (menu && !menu.contains(e.target)) closeMenu();
    }, true);
  }

  function openMenu(x, y) {
    closeMenu();
    menu = document.createElement('div');
    menu.className = 'cv-menu';
    const items = [
      ['复制 Ctrl+C', copy],
      ['粘贴 Ctrl+V', paste],
      ['原位复制 Ctrl+D', duplicate],
      ['---', null],
      ['置顶', () => layerOp('front')],
      ['置底', () => layerOp('back')],
      ['编组 Ctrl+G', group],
      ['解组', ungroup],
      ['---', null],
      ['锁定/解锁', toggleLock],
      ['隐藏/显示', toggleHide],
      ['---', null],
      ['删除 Delete', removeSelected],
    ];
    items.forEach(([label, fn]) => {
      if (label === '---') { menu.appendChild(document.createElement('i')); return; }
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', () => { closeMenu(); fn(); });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.min(x, window.innerWidth - rect.width - 8) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - rect.height - 8) + 'px';
  }

  function closeMenu() {
    if (menu && menu.parentNode) menu.parentNode.removeChild(menu);
    menu = null;
  }

  /* ---------------------------- 拖文件进画布 ---------------------------- */

  function bindPasteFiles() {
    window.addEventListener('paste', (e) => {
      const view = $('view-canvas');
      if (!view || !view.classList.contains('on')) return;
      if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      const files = [];
      Array.from(items).forEach((it) => { if (it.kind === 'file' && /^image\//.test(it.type || '')) files.push(it.getAsFile()); });
      e.preventDefault();
      if (files.length) files.forEach((file) => readImageFile(file));
      else paste();
    });
  }

  function readImageFile(file) {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { CV.notify('单张图片请控制在 25MB 以内'); return; }
    const reader = new FileReader();
    reader.onload = () => addImageFromUrl(String(reader.result || ''));
    reader.onerror = () => CV.notify('图片读取失败，请换一张试试');
    reader.readAsDataURL(file);
  }

  function bindDropFiles() {
    const stage = $('cvStage');
    if (!stage) return;
    stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('is-drop'); });
    stage.addEventListener('dragleave', (e) => { if (e.target === stage) stage.classList.remove('is-drop'); });
    stage.addEventListener('drop', (e) => {
      e.preventDefault();
      stage.classList.remove('is-drop');
      const files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      Array.from(files).forEach((file) => {
        if (!/^image\//.test(file.type || '')) { CV.notify('只能拖入图片文件'); return; }
        readImageFile(file);
      });
    });
  }

  window.CVObjects = {
    init,
    onTool,
    addAsset,
    addImageFromUrl,
    addText,
    addRect,
    addCircle,
    addLine,
    addArrow,
    addQr,
    addSticker,
    removeSelected,
    copy,
    paste,
    duplicate,
    align,
    layerOp,
    group,
    ungroup,
    toggleLock,
    toggleHide,
    renameObject,
    nudge,
    textStyle,
    flipSelected,
    restoreClip,
    renderLayers,
    renderProps,
    objectLabel,
    modal,
  };
})();
