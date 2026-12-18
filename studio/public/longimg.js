/* 长图编辑器：750px 设计画布，元素级拖拽/改字/调样式/导出 PNG */
(function () {
  const $ = (id) => document.getElementById(id);
  const PAGE_W = 750;
  const PAD = 40;
  const GAP = 18;
  const CARD_GAP = 18;
  // 与 .li-page 保持一致，量字与出图都用阿里巴巴普惠体
  const PAGE_FONT = "'Alibaba PuHuiTi', 'PingFang SC', 'Microsoft YaHei', sans-serif";

  const LI = window.LI = {
    els: [],
    sel: null,
    height: 1200,
    zoom: 0.6,
    outW: 1080,
    pageTransparent: false,
    history: [],
    hi: -1,
    doc: null,
    auto: true,
  };

  let page, stage;

  const TRANS_KEY = 'li_page_transparent';

  /* 透明底：画布背景透明、导出 PNG 不做白底填充；文字与卡片自身样式不变 */
  function applyPageTransparent(on) {
    LI.pageTransparent = !!on;
    if (page) page.classList.toggle('li-transparent', LI.pageTransparent);
    const box = $('liTransBg');
    if (box) box.checked = LI.pageTransparent;
    try { localStorage.setItem(TRANS_KEY, LI.pageTransparent ? '1' : '0'); } catch (e) { /* 忽略 */ }
  }
  try { LI.pageTransparent = localStorage.getItem(TRANS_KEY) === '1'; } catch (e) { /* 忽略 */ }

  // 草稿持久化：刷新/重开不丢未导出的长图
  const DRAFT_KEY = 'li_longimg_draft';
  const DRAFT_MAX = 3.4 * 1024 * 1024;
  let draftTimer = 0;
  let draftOffered = false;

  const uid = () => 'e' + Math.random().toString(36).slice(2, 8);
  const byId = (id) => LI.els.find((e) => e.id === id);
  const topEls = () => LI.els.filter((e) => !e.parent);
  const kids = (id) => LI.els.filter((e) => e.parent === id);

  /* ---------- 度量 ---------- */
  const ruler = document.createElement('div');
  ruler.style.cssText = 'position:absolute;visibility:hidden;left:-99999px;top:0;box-sizing:border-box;word-break:break-word;white-space:normal;';
  ruler.style.fontFamily = PAGE_FONT;
  document.body.appendChild(ruler);

  function measure(el) {
    if (el.type !== 'text') return el.h || 40;
    ruler.style.width = el.w + 'px';
    ruler.style.fontSize = el.fs + 'px';
    ruler.style.lineHeight = el.lh;
    ruler.style.fontWeight = el.bold;
    ruler.style.textAlign = el.align;
    ruler.innerHTML = el.html || '';
    ruler.style.height = 'auto';
    return Math.ceil(ruler.getBoundingClientRect().height);
  }

  // 单行宽度（用于章节标题后面的高亮带，避免高亮铺满整行）
  function measureW(el) {
    if (el.type !== 'text') return el.w;
    ruler.style.whiteSpace = 'nowrap';
    ruler.style.width = 'auto';
    ruler.style.fontSize = el.fs + 'px';
    ruler.style.lineHeight = el.lh;
    ruler.style.fontWeight = el.bold;
    ruler.style.textAlign = 'left';
    ruler.innerHTML = el.html || '';
    const w = Math.ceil(ruler.getBoundingClientRect().width);
    ruler.style.whiteSpace = 'normal';
    return w;
  }

  /* ---------- 样式应用 ---------- */
  function apply(el, node) {
    node.style.left = el.x + 'px';
    node.style.top = el.y + 'px';
    node.style.width = el.w + 'px';
    if (el.type === 'text') node.style.height = 'auto';
    else node.style.height = el.h + 'px';
    node.style.background = el.bg || 'transparent';
    node.style.borderRadius = (el.radius || 0) + 'px';
    node.style.border = el.border || 'none';
    node.style.boxShadow = el.shadow || 'none';
    node.style.zIndex = el.z || 1;
    if (el.type === 'text') {
      node.style.fontSize = el.fs + 'px';
      node.style.lineHeight = el.lh;
      node.style.fontWeight = el.bold;
      node.style.color = el.color;
      node.style.textAlign = el.align;
      node.style.padding = (el.pad || 0) + 'px';
    }
  }

  /* ---------- 渲染 ---------- */
  function nodeFor(el) {
    const n = document.createElement('div');
    n.className = 'li-el';
    n.dataset.id = el.id;
    if (el.type === 'text') {
      const t = document.createElement('div');
      t.className = 'li-txt';
      t.innerHTML = el.html || '';
      n.appendChild(t);
    }
    if (el.type === 'html') {
      n.dataset.html = '1';
      const wrap = document.createElement('div');
      wrap.className = 'li-html';
      wrap.style.width = (el.baseW || HTML_BASE_W) + 'px';
      wrap.innerHTML = el.html || '';
      n.appendChild(wrap);
      n.addEventListener('dblclick', (e) => {
        if (e.target.closest('.li-h')) return;
        e.preventDefault();
        e.stopPropagation();
        replaceComp(el);
      });
    }
    if (el.type === 'image') {
      const img = document.createElement('img');
      img.src = el.src;
      img.onload = () => {
        if (!el.h) {
          el.h = Math.round((img.naturalHeight / img.naturalWidth) * el.w);
          n.style.height = el.h + 'px';
          computeHeight();
        }
      };
      n.appendChild(img);
    }
    const h = document.createElement('div');
    h.className = 'li-h';
    n.appendChild(h);
    apply(el, n);
    bindDrag(el, n);
    bindResize(el, n, h);
    bindEdit(el, n);
    if (!el.parent) LI.els.filter((c) => c.parent === el.id).forEach((c) => n.appendChild(nodeFor(c)));
    return n;
  }

  function renderAll() {
    if (window.PushRender && window.PushRender.disposeCharts) {
      try { window.PushRender.disposeCharts(page); } catch (e) { /* noop */ }
    }
    page.innerHTML = '';
    topEls().forEach((el) => page.appendChild(nodeFor(el)));
    syncHtmlSizes();
    computeHeight();
    if (LI.sel) markSel();
  }

  function computeHeight() {
    let max = 0;
    topEls().forEach((e) => { max = Math.max(max, e.y + (e.type === 'text' ? measure(e) : e.h || 0)); });
    LI.height = Math.max(max + PAD, 900);
    page.style.height = LI.height + 'px';
    updateOutSize();
  }

  // 导出宽度与设计宽度（750）的比值：整幅画布按此比例等比缩放，宽高同步变化，绝不变形
  function outScale() { return (LI.outW || PAGE_W) / PAGE_W; }
  function clampOutW(w) { return Math.max(480, Math.min(2160, Math.round(w))); }
  function updateOutSize() {
    const t = $('liOutSize');
    if (!t) return;
    const w = clampOutW(LI.outW || PAGE_W);
    t.textContent = w + ' × ' + Math.round(LI.height * (w / PAGE_W)) + ' px';
  }

  function markSel() {
    page.querySelectorAll('.li-el.sel').forEach((n) => n.classList.remove('sel'));
    const n = page.querySelector(`[data-id="${LI.sel}"]`);
    if (n) n.classList.add('sel');
    fillInspector();
  }

  /* ---------- 交互 ---------- */
  function setSel(id) {
    LI.sel = id;
    markSel();
  }

  function bindDrag(el, n) {
    n.addEventListener('pointerdown', (e) => {
      // 编辑态：文字可自由框选，并且必须拦截冒泡，否则会拖动父级卡片
      if (n.classList.contains('editing')) { e.stopPropagation(); return; }
      if (e.target.classList.contains('li-h')) return;
      if (e.button !== 0) return;
      // 阻止冒泡：卡片内的子元素被点击时，避免事件冒泡到父级盒子把父级选走
      e.stopPropagation();
      const wasSel = LI.sel === el.id;
      setSel(el.id);
      const sx = e.clientX, sy = e.clientY, ox = el.x, oy = el.y;
      const z = LI.zoom || 1;
      let moved = false;
      const move = (ev) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        // 5px 阈值：轻点只选中，不误拖
        if (!moved && Math.abs(dx) + Math.abs(dy) < 5) return;
        moved = true;
        let nx = ox + dx / z;
        let ny = oy + dy / z;
        if (!ev.altKey) { nx = Math.round(nx / 4) * 4; ny = Math.round(ny / 4) * 4; }
        el.x = nx; el.y = ny;
        apply(el, n);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (moved) { computeHeight(); pushHistory(); }
        // 再次轻点已选中的文字 → 直接进入编辑，无需记住双击
        else if (wasSel && el.type === 'text') { startEdit(el, n); }
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function bindResize(el, n, handle) {
    handle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY, ow = el.w, oh = el.h;
      const z = LI.zoom || 1;
      const move = (ev) => {
        el.w = Math.max(60, Math.round(ow + (ev.clientX - sx) / z));
        if (el.type === 'html') { apply(el, n); layoutHtml(el, n); return; }
        if (el.type !== 'text') el.h = Math.max(30, Math.round(oh + (ev.clientY - sy) / z));
        apply(el, n);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        afterResize(el);
        pushHistory();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function afterResize(el) {
    if (el.type === 'text') {
      el.h = measure(el);
      if (el.parent) growParent(el.parent);
    }
    if (el.type === 'html') {
      const n = page.querySelector('[data-id="' + el.id + '"]');
      if (n) layoutHtml(el, n);
    }
    computeHeight();
  }

  function bindEdit(el, n) {
    if (el.type !== 'text') return;
    n.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      startEdit(el, n);
    });
  }

  function startEdit(el, n) {
    if (n.classList.contains('editing')) return;
    const t = n.querySelector('.li-txt');
    if (!t) return;
    n.classList.add('editing');
    t.contentEditable = 'true';
    t.focus();
    const r = document.createRange();
    r.selectNodeContents(t);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    s.collapseToEnd();
    t.onblur = () => finishEdit(el, n, t);
    t.oninput = () => {
      el.html = t.innerHTML;
      el.h = measure(el);
      if (el.parent) growParent(el.parent);
      computeHeight();
    };
    t.onkeydown = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); t.blur(); }
    };
  }

  function finishEdit(el, n, t) {
    if (!n.classList.contains('editing')) return;
    t.contentEditable = 'false';
    t.onblur = null;
    t.oninput = null;
    t.onkeydown = null;
    n.classList.remove('editing');
    el.html = t.innerHTML;
    el.h = measure(el);
    if (el.parent) growParent(el.parent);
    computeHeight();
    pushHistory();
  }

  function growParent(id) {
    const box = byId(id);
    if (!box) return;
    let bottom = 0;
    kids(id).forEach((c) => {
      if (c.type === 'text') c.h = measure(c);
      bottom = Math.max(bottom, c.y + (c.h || 0));
    });
    box.h = bottom + 22;
    const node = page.querySelector(`[data-id="${id}"]`);
    if (node) node.style.height = box.h + 'px';
  }

  /* ---------- 检查器 ---------- */
  const fields = ['liFs', 'liLh', 'liColor', 'liBg', 'liBold', 'liAlign', 'liW', 'liRadius'];

  function fillInspector() {
    const el = byId(LI.sel);
    $('liInspector').querySelector('.li-empty').style.display = el ? 'none' : 'block';
    $('liFields').style.display = el ? 'block' : 'none';
    const note = $('liHtmlNote');
    if (note) note.style.display = el && el.type === 'html' ? 'block' : 'none';
    if (!el) return;
    $('liFs').value = el.fs || 14;
    $('liLh').value = el.lh || 1.8;
    $('liColor').value = toHex(el.color || '#333333');
    $('liBg').value = toHex(el.bg || '#ffffff');
    $('liBold').value = String(el.bold || 400);
    $('liAlign').value = el.align || 'left';
    $('liW').value = Math.round(el.w);
    $('liRadius').value = el.radius || 0;
  }

  function toHex(c) {
    if (/^#[0-9a-f]{6}$/i.test(c)) return c;
    if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map((x) => x + x).join('');
    return '#ffffff';
  }

  function updateSel(patch) {
    const el = byId(LI.sel);
    if (!el) return;
    Object.assign(el, patch);
    const n = page.querySelector(`[data-id="${el.id}"]`);
    if (n) apply(el, n);
    if (el.type === 'text') { el.h = measure(el); if (el.parent) growParent(el.parent); }
    if (el.type === 'html') layoutHtml(el, n);
    computeHeight();
  }

  /* ---------- 结构操作 ---------- */
  function pushHistory() {
    const snap = JSON.stringify({ els: LI.els, height: LI.height, doc: LI.doc });
    if (LI.history[LI.hi] === snap) return;
    LI.history = LI.history.slice(0, LI.hi + 1);
    LI.history.push(snap);
    if (LI.history.length > 40) LI.history.shift();
    LI.hi = LI.history.length - 1;
    scheduleDraft();
  }

  /* ---------- 草稿 ---------- */
  function scheduleDraft() {
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, 800);
  }

  function writeDraft() {
    if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
    if (!LI.els || !LI.els.length) return;
    try {
      const raw = JSON.stringify({
        els: LI.els, height: LI.height, doc: LI.doc, outW: LI.outW, zoom: LI.zoom,
        savedAt: Date.now(),
      });
      if (raw.length > DRAFT_MAX) return;   // 图片过大时放弃，避免反复写失败
      localStorage.setItem(DRAFT_KEY, raw);
    } catch (e) { /* 超出存储配额时静默跳过 */ }
  }

  function clearDraft() {
    if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* noop */ }
  }

  function readDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!d || !Array.isArray(d.els) || !d.els.length) return null;
      return d;
    } catch (e) { return null; }
  }

  function applyDraft(d) {
    LI.els = d.els;
    LI.height = d.height || 1200;
    LI.doc = d.doc || null;
    LI.docRef = (window.__state && window.__state.doc) || LI.doc;
    LI.outW = clampOutW(d.outW || LI.outW || PAGE_W);
    LI.zoom = Math.max(0.3, Math.min(1, Number(d.zoom) || LI.zoom));
    LI.sel = null;
    LI.builtFromDocx = true;
    LI.history = [];
    LI.hi = -1;
    if (page) page.style.zoom = LI.zoom;
    if (stage) stage.scrollTop = 0;
    renderAll();
    pushHistory();
  }

  function offerDraft() {
    if (draftOffered) return;
    const d = readDraft();
    if (!d) return;
    draftOffered = true;
    const t = d.savedAt ? new Date(d.savedAt) : null;
    const when = t ? (t.getMonth() + 1) + '/' + t.getDate() + ' ' +
      String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') : '';
    const msg = '发现未导出的长图草稿' + (when ? '（' + when + '）' : '') + '，是否恢复上次的排版？';
    if (window.UI && UI.toast) {
      UI.toast(msg, {
        type: 'warn',
        duration: 10000,
        action: {
          label: '恢复',
          onClick: () => { applyDraft(d); UI.toast('已恢复草稿', { type: 'ok' }); },
        },
      });
    }
  }

  function restore(snap) {
    const d = JSON.parse(snap);
    LI.els = d.els;
    LI.doc = d.doc;
    LI.sel = null;
    renderAll();
  }

  function undo() {
    if (LI.hi <= 0) return;
    LI.hi -= 1;
    restore(LI.history[LI.hi]);
  }

  function redo() {
    if (LI.hi >= LI.history.length - 1) return;
    LI.hi += 1;
    restore(LI.history[LI.hi]);
  }

  function addText(x, y) {
    const el = {
      id: uid(), type: 'text', parent: null, x: x || 60, y: y || 60, w: 300,
      html: '双击编辑文字', fs: 14, lh: 1.8, bold: 400, color: '#3f4856', align: 'left',
      pad: 0, bg: '', radius: 0, border: 'none', z: 2, h: 20,
    };
    LI.els.push(el);
    el.h = measure(el);
    renderAll();
    setSel(el.id);
    pushHistory();
    return el;
  }

  function addBox() {
    const el = {
      id: uid(), type: 'box', parent: null, x: 60, y: 60, w: 400, h: 160,
      html: '', fs: 14, bg: '#f2f7ff', radius: 12, border: '1px solid #e2ecfa', z: 1,
    };
    LI.els.push(el);
    renderAll();
    setSel(el.id);
    pushHistory();
  }

  function dupSel() {
    const el = byId(LI.sel);
    if (!el) return;
    const copy = JSON.parse(JSON.stringify(el));
    copy.id = uid();
    copy.x = el.x + 16;
    copy.y = el.y + 16;
    LI.els.push(copy);
    renderAll();
    setSel(copy.id);
    pushHistory();
  }

  function delSel() {
    if (!LI.sel) return;
    LI.els = LI.els.filter((e) => e.id !== LI.sel && e.parent !== LI.sel);
    LI.sel = null;
    renderAll();
    fillInspector();
    pushHistory();
  }

  function layer(dir) {
    const el = byId(LI.sel);
    if (!el) return;
    el.z = Math.max(0, (el.z || 1) + dir);
    renderAll();
    markSel();
    pushHistory();
  }

  /* ---------- 自动排版 ---------- */
  function tidy() {
    let y = PAD;
    topEls().forEach((el) => {
      if (el.type === 'text') el.h = measure(el);
      el.y = y;
      y += (el.h || 0) + CARD_GAP;
    });
    renderAll();
    LI.auto = true;
  }

  /* ---------- 生成模板 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function addFloor(els, title, sub, items, heading, subheading) {
    const box = {
      id: uid(), type: 'box', parent: null, x: PAD, y: 0, w: PAGE_W - PAD * 2, h: 0,
      bg: '#ffffff', radius: 14, border: '1px solid #e7edf6', z: 1, html: '',
    };
    els.push(box);
    const innerW = box.w - 44;
    let cy = 20;
    const head = {
      id: uid(), type: 'text', parent: box.id, x: 22, y: cy, w: innerW,
      html: esc(title), fs: 21, lh: 1.5, bold: 700, color: '#2459a8', align: 'left', z: 2,
    };
    els.push(head);
    head.h = measure(head);
    cy += head.h + 6;

    if (sub) {
      const s = {
        id: uid(), type: 'text', parent: box.id, x: 22, y: cy, w: innerW,
        html: esc(sub), fs: 13, lh: 1.6, bold: 400, color: '#8b96a5', align: 'left', z: 2,
      };
      els.push(s);
      s.h = measure(s);
      cy += s.h + 12;
    }

    items.forEach((it, i) => {
      const label = it.label ? `<b class="li-blue">${i + 1}）${esc(it.label)}</b>` : '';
      const body = esc(it.text);
      const html = label ? label + (it.text ? '<br>' + body : '') : body;
      const t = {
        id: uid(), type: 'text', parent: box.id, x: 22, y: cy, w: innerW,
        html, fs: 16, lh: 1.9, bold: 400, color: '#3f4856', align: 'left', z: 2,
      };
      els.push(t);
      t.h = measure(t);
      cy += t.h + 12;
      if (it.source) {
        const src = {
          id: uid(), type: 'text', parent: box.id, x: 22, y: cy, w: innerW,
          html: '<span style="color:#9aa5b4">' + esc(it.source) + '</span>', fs: 12, lh: 1.7,
          bold: 400, color: '#9aa5b4', align: 'left', z: 2,
        };
        els.push(src);
        src.h = measure(src);
        cy += src.h + 12;
      }
    });

    box.h = cy + 8;
    return box;
  }

  /* ---------- Word 自动排版 ---------- */
  const DOCX_THEME = {
    h1: '#15508a',
    body: '#24282e',
    lead: '#c2202c',
    sub: '#1d63c7',
    muted: '#5d6b80',
    source: '#8fa1b8',
    risk: '#6b7686',
    accent: '#2f7fe0',
    cardBorder: '#cfe0f2',
  };

  // 去掉「近况分析」这类栏目前缀，只留主问题，和参考长图的居中标题一致
  function cleanHeading(text) {
    const s = String(text || '').trim();
    return s.replace(/^(近况分析|后市展望|市场展望|行情展望|近期分析|核心观点)\s*[：:·、\-]?\s*/, '').trim() || s;
  }

  function plainOf(html) {
    const d = document.createElement('div');
    d.innerHTML = String(html || '');
    return (d.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // 保留加粗/斜体等行内格式，其余按纯文本处理。
  // emphasis 传入颜色时，正文里的加粗片段才染成重点色（正文内强调）；
  // 不传则只加粗、保留段落自身颜色（整段加粗的小标题不应被染红）。
  function inlineHtml(node, emphasis) {
    let out = '';
    node.childNodes.forEach((n) => {
      if (n.nodeType === 3) {
        out += esc(n.nodeValue.replace(/\s+/g, ' '));
      } else if (n.nodeType === 1) {
        const tag = n.tagName.toLowerCase();
        if (tag === 'br') out += '<br>';
        else if (tag === 'strong' || tag === 'b') {
          const style = emphasis ? ' style="color:' + emphasis + '"' : '';
          out += '<b' + style + '>' + inlineHtml(n, emphasis) + '</b>';
        }
        else if (tag === 'em' || tag === 'i') out += '<i>' + inlineHtml(n, emphasis) + '</i>';
        else if (tag === 'img') { /* 图片单独成层 */ }
        else if (tag === 'a') out += '<span style="color:' + DOCX_THEME.lead + ';text-decoration:underline">' + inlineHtml(n, emphasis) + '</span>';
        else out += inlineHtml(n, emphasis);
      }
    });
    return out;
  }

  function boldOnly(node) {
    let saw = false;
    let ok = true;
    const walk = (n) => {
      n.childNodes.forEach((c) => {
        if (c.nodeType === 3 && c.nodeValue.trim()) {
          saw = true;
          let p = c.parentElement;
          let bold = false;
          while (p && p !== node) {
            if (/^(strong|b)$/i.test(p.tagName)) { bold = true; break; }
            p = p.parentElement;
          }
          if (!bold) ok = false;
        } else if (c.nodeType === 1 && !/^(img|br)$/i.test(c.tagName)) {
          walk(c);
        }
      });
    };
    walk(node);
    return saw && ok;
  }

  // mammoth 输出的 HTML → 顺序块（标题 / 段落 / 图片）
  function blocksFromDocx(html) {
    const doc = new DOMParser().parseFromString('<div id="__root">' + html + '</div>', 'text/html');
    const root = doc.getElementById('__root');
    const blocks = [];
    if (!root) return blocks;

    const emitImages = (node) => {
      [...node.querySelectorAll('img')].forEach((img) => {
        const src = img.getAttribute('src');
        if (src) blocks.push({ type: 'image', src });
      });
    };

    const walk = (node) => {
      [...node.children].forEach((child) => {
        const tag = child.tagName.toLowerCase();
        if (/^(h1|h2|h3|h4|h5|h6)$/.test(tag)) {
          const t = plainOf(child.innerHTML);
          if (t) blocks.push({ type: 'section', text: t });
          emitImages(child);
          return;
        }
        if (tag === 'p') {
          const plain = plainOf(child.innerHTML);
          if (plain) {
            blocks.push({
              type: 'para',
              html: inlineHtml(child, DOCX_THEME.lead),
              plain,
              boldOnly: boldOnly(child),
            });
          }
          emitImages(child);
          return;
        }
        if (tag === 'img') {
          const src = child.getAttribute('src');
          if (src) blocks.push({ type: 'image', src });
          return;
        }
        if (tag === 'ul' || tag === 'ol') {
          [...child.querySelectorAll('li')].forEach((li) => {
            const t = plainOf(li.innerHTML);
            if (t) blocks.push({ type: 'para', html: '· ' + inlineHtml(li, DOCX_THEME.lead), plain: '· ' + t, boldOnly: false });
          });
          emitImages(child);
          return;
        }
        if (tag === 'table') {
          [...child.querySelectorAll('tr')].forEach((tr) => {
            const cells = [...tr.children].map((td) => plainOf(td.innerHTML)).filter(Boolean);
            if (cells.length) blocks.push({ type: 'para', html: esc(cells.join(' ｜ ')), plain: cells.join(' ｜ '), boldOnly: false });
          });
          emitImages(child);
          return;
        }
        if (tag === 'div') {
          if (child.children.length) walk(child);
          else {
            const t = plainOf(child.innerHTML);
            if (t) blocks.push({ type: 'para', html: esc(t), plain: t, boldOnly: false });
          }
        }
      });
    };
    walk(root);
    return blocks;
  }

  // 识别标题/风险/标签等结构，把 Word 原文整理成可排版的块
  function prepareDocxBlocks(blocks) {
    let heroTitle = '';
    let heroSub = '';
    let docTitle = '';
    let riskText = '';
    const out = [];

    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === 'image') { out.push(b); continue; }
      if (b.type === 'section') {
        if (!heroTitle && !out.some((x) => x.type === 'section')) heroTitle = b.text;
        else out.push(b);
        continue;
      }
      if (b.type !== 'para') { out.push(b); continue; }

      const plain = b.plain || '';
      if (/^留存配置底稿/.test(plain)) { docTitle = plain.replace(/^留存配置底稿[-—:]?\s*/, ''); continue; }
      if (plain === '主标题') {
        const n = blocks[i + 1];
        if (n && n.type === 'para') { heroTitle = n.plain; i++; }
        continue;
      }
      if (/^简要说明/.test(plain)) {
        const n = blocks[i + 1];
        if (n && n.type === 'para') { heroSub = n.plain; i++; }
        continue;
      }
      if (plain === '页面四角文案') {
        const n = blocks[i + 1];
        if (n && n.type === 'para') i++;
        continue;
      }
      if (plain === '风险提示') {
        const parts = [];
        let j = i + 1;
        while (j < blocks.length && blocks[j].type === 'para') {
          if (blocks[j].plain) parts.push(blocks[j].plain);
          j++;
        }
        riskText = parts.join('\n');
        i = j - 1;
        continue;
      }
      if (/^原因来自/.test(plain)) { out.push({ type: 'sub', text: plain }); continue; }
      if (/^(数据来源|资料来源|注[:：])/.test(plain)) { out.push({ type: 'source', text: plain }); continue; }

      const numLead = /^\d+[）).、]/.test(plain);
      const known = /^(近况分析|后市展望|看好|您可以怎么做|最新|.*后市.*|.*展望.*|.*为何.*|.*为什么.*|.*怎么走.*|.*怎么看.*|.*如何.*|.*投资怎么操作.*)/.test(plain);
      const heading = !numLead && plain.length <= 40 && !/[。！]$/.test(plain) && (
        (b.boldOnly && (plain.length <= 28 || /[？?]$/.test(plain) || known)) ||
        (known && /[？?：:]$/.test(plain) && plain.length <= 26)
      );
      if (heading) {
        if (!heroTitle && !out.some((x) => x.type === 'section')) heroTitle = plain;
        else out.push({ type: 'section', text: plain });
        continue;
      }
      out.push({ type: 'para', html: b.html, plain, boldOnly: b.boldOnly });
    }

    // 「1）」「①」这类独立编号段，与下一段合并，避免单独占一行
    const merged = [];
    for (let i = 0; i < out.length; i++) {
      const b = out[i];
      const marker = b.type === 'para' ? (b.plain || '').trim() : '';
      const isMarker = /^(\d+[）)]|[①②③④⑤⑥⑦⑧⑨⑩])$/.test(marker);
      if (isMarker && i + 1 < out.length && out[i + 1].type === 'para') {
        const n = out[i + 1];
        n.html = esc(marker) + ' ' + n.html;
        n.plain = marker + ' ' + n.plain;
        merged.push(n);
        i++;
        continue;
      }
      merged.push(b);
    }

    // 「1）小标题」这类短句：单独占一行、加粗排版（保留原文换行），不并入正文
    merged.forEach((b) => {
      if (b.type !== 'para') return;
      const p = (b.plain || '').trim();
      const isNumHead = /^(\d+[）).、]|[①②③④⑤⑥⑦⑧⑨⑩])/.test(p)
        && !/[。！？；]$/.test(p) && p.length <= 34;
      if (isNumHead) { b.type = 'subitem'; b.text = p; }
    });

    if (!heroTitle) {
      const first = merged.find((x) => x.type === 'para' && x.plain && x.plain.length <= 30);
      heroTitle = first ? first.plain : (docTitle || '留存长图');
      if (first) first.skipHero = true;
    }
    return {
      blocks: merged,
      heroTitle: heroTitle || docTitle || '留存长图',
      heroSub,
      docTitle,
      riskText,
    };
  }

  async function preloadImages(blocks) {
    await Promise.all(blocks.filter((b) => b.type === 'image').map((b) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { b.nw = img.naturalWidth; b.nh = img.naturalHeight; resolve(); };
      img.onerror = () => { b.bad = true; resolve(); };
      img.src = b.src;
    })));
  }

  LI.buildFromDocxHtml = async function (html) {
    clearDraft();   // 显式导入 Word = 重排画布，旧草稿作废
    // 先等字体加载完再量高度，否则普惠体未生效会量错
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (e) { /* 量字失败不影响排版 */ }
    }
    const prepared = prepareDocxBlocks(blocksFromDocx(html));
    await preloadImages(prepared.blocks);

    const els = [];
    // 与参考长图对齐：左右页边距约 20px（750 画布）
    const MX = 20;
    const W = PAGE_W - MX * 2;
    const INNER = 30;          // 卡片内边距（收紧，避免正文与卡片框之间空隙过大）
    const CARD_GAP_Y = 34;     // 卡片之间间距
    const heroTitle = prepared.heroTitle;
    const heroSub = prepared.heroSub;

    // 统一的小渐变色条：标题下的装饰条，替代原先的大面积蓝色背景带
    const ACCENT_BAR = 'linear-gradient(90deg,#2f7fe0,#9ccbf3)';
    // 所有标题（顶部主标题与章节标题）共用同一套样式，确保各层级并列平等、完全一致
    const HEAD_FS = 32, HEAD_BAR_W = 46, HEAD_BAR_H = 5, HEAD_BAR_GAP = 10;

    // 主标题：与章节标题完全一致（居中深蓝粗体 + 其下居中小渐变色条）
    const title = {
      id: uid(), type: 'text', parent: null, x: MX, y: 32, w: W,
      html: esc(heroTitle), fs: HEAD_FS, lh: 1.3, bold: 800, color: DOCX_THEME.h1, align: 'center', z: 2,
    };
    els.push(title); title.h = measure(title);
    els.push({
      id: uid(), type: 'box', parent: null, x: Math.round((PAGE_W - HEAD_BAR_W) / 2), y: title.y + title.h + HEAD_BAR_GAP,
      w: HEAD_BAR_W, h: HEAD_BAR_H, bg: ACCENT_BAR, radius: 3, border: 'none', z: 1, html: '',
    });
    // 装饰条之后只留呼吸感的小间距，直接进入内容
    let y = title.y + title.h + HEAD_BAR_GAP + HEAD_BAR_H + (heroSub ? 12 : 18);

    if (heroSub) {
      const sub = {
        id: uid(), type: 'text', parent: null, x: MX + 10, y, w: W - 20,
        html: esc(heroSub), fs: 19, lh: 1.9, bold: 400, color: DOCX_THEME.muted, align: 'center', z: 2,
      };
      els.push(sub); sub.h = measure(sub);
      y += sub.h + 12;
    }

    // 每个章节一张浅蓝描边卡片，标题做成浮在卡片顶边的居中高亮带
    const cards = [];
    let cur = null;

    const startCard = (headingText) => {
      const box = {
        id: uid(), type: 'box', parent: null, x: MX, y: 0, w: W, h: 0,
        bg: '#ffffff', radius: 22,
        border: '1px solid ' + DOCX_THEME.cardBorder, shadow: '0 6px 22px rgba(28,79,151,.07)', z: 1, html: '',
      };
      els.push(box);

      let top = 24;
      if (headingText) {
        // 章节标题：与顶部主标题完全一致的居中深蓝粗体 + 小渐变色条
        const head = {
          id: uid(), type: 'text', parent: box.id, x: INNER, y: top, w: W - INNER * 2,
          html: esc(cleanHeading(headingText)), fs: HEAD_FS, lh: 1.3, bold: 800, color: DOCX_THEME.h1, align: 'center', z: 2,
        };
        els.push(head); head.h = measure(head);
        els.push({
          id: uid(), type: 'box', parent: box.id, x: Math.round((W - HEAD_BAR_W) / 2), y: top + head.h + HEAD_BAR_GAP,
          w: HEAD_BAR_W, h: HEAD_BAR_H, bg: ACCENT_BAR, radius: 3, border: 'none', z: 2, html: '',
        });
        top = top + head.h + HEAD_BAR_GAP + HEAD_BAR_H + 16;
      }
      box.cy = top;
      cur = { box, head: null, ribbon: null };
      cards.push(cur);
    };

    const addText = (html, st) => {
      const t = {
        id: uid(), type: 'text', parent: cur.box.id, x: INNER, y: cur.box.cy, w: W - INNER * 2,
        html, fs: st.fs, lh: st.lh, bold: st.bold, color: st.color,
        align: st.align || 'left', z: 2,
      };
      els.push(t); t.h = measure(t);
      cur.box.cy += t.h + st.gap;
      return t;
    };

    // 卡片内二级小标题：左侧蓝色竖条 + 左对齐蓝字（与章节高亮带形成层级）
    const addSubHead = (text) => {
      cur.box.cy += 8;
      const t = {
        id: uid(), type: 'text', parent: cur.box.id, x: INNER + 20, y: cur.box.cy, w: W - INNER * 2 - 20,
        html: esc(text), fs: 28, lh: 1.32, bold: 700, color: DOCX_THEME.sub, align: 'left', z: 2,
      };
      els.push(t); t.h = measure(t);
      els.push({
        id: uid(), type: 'box', parent: cur.box.id, x: INNER, y: t.y + Math.round((t.h - 26) / 2),
        w: 6, h: 26, bg: '#2f7fe0', radius: 3, border: 'none', z: 2, html: '',
      });
      cur.box.cy += t.h + 12;
      return t;
    };

    // 卡片内「1）小标题」：单独占一行、仅加粗深色，保留原文换行（不并入正文）
    const addMinorHead = (text) => {
      cur.box.cy += 6;
      const t = {
        id: uid(), type: 'text', parent: cur.box.id, x: INNER, y: cur.box.cy, w: W - INNER * 2,
        html: esc(text), fs: 27, lh: 1.5, bold: 700, color: DOCX_THEME.body, align: 'left', z: 2,
      };
      els.push(t); t.h = measure(t);
      cur.box.cy += t.h + 8;
      return t;
    };

    prepared.blocks.forEach((b) => {
      if (b.skipHero) return;
      if (b.type === 'section') { startCard(b.text); return; }
      if (!cur) startCard('');

      if (b.type === 'subitem') {
        addMinorHead(b.text);
      } else if (b.type === 'sub') {
        addSubHead(b.text);
      } else if (b.type === 'source') {
        addText(esc(b.text), { fs: 14, lh: 1.75, bold: 400, color: DOCX_THEME.source, gap: 14 });
      } else if (b.type === 'para') {
        addText(b.html, { fs: 28, lh: 1.8, bold: 400, color: DOCX_THEME.body, align: 'justify', gap: 12 });
      } else if (b.type === 'image' && !b.bad) {
        const iw = W - INNER * 2;
        const ih = b.nw && b.nw > 0 ? Math.round(iw * (b.nh / b.nw)) : Math.round(iw * 0.6);
        els.push({
          id: uid(), type: 'image', parent: cur.box.id, x: INNER, y: cur.box.cy,
          w: iw, h: ih, src: b.src, radius: 10, border: 'none', bg: '#ffffff', z: 2,
        });
        cur.box.cy += ih + 14;
      }
    });

    cards.forEach((c) => { c.box.h = c.box.cy + 20; });

    // 卡片纵向排布：标题已在卡片内部，直接顺序堆叠即可
    y += 16;
    cards.forEach((c) => {
      c.box.y = y;
      y += c.box.h + CARD_GAP_Y;
    });

    // 风险提示：分割线 + 灰字
    if (prepared.riskText) {
      y += 4;
      els.push({
        id: uid(), type: 'box', parent: null, x: MX, y, w: W, h: 1,
        bg: '#e8eff8', radius: 0, border: 'none', z: 1, html: '',
      });
      y += 18;
      const risk = {
        id: uid(), type: 'text', parent: null, x: MX, y, w: W,
        html: esc(prepared.riskText).replace(/\n/g, '<br>'),
        fs: 17, lh: 1.9, bold: 400, color: DOCX_THEME.risk, align: 'justify', z: 2,
      };
      els.push(risk); risk.h = measure(risk);
      y += risk.h;
    }
    y += 30;

    LI.els = els;
    LI.doc = { mainTitle: heroTitle, summary: heroSub, riskText: prepared.riskText };
    LI.docRef = window.__state ? window.__state.doc : null;
    LI.builtFromDocx = true;
    LI.height = Math.max(y, 900);
    LI.sel = null;
    renderAll();
    pushHistory();
    LI.zoom = Math.max(0.3, Math.min(1, LI.zoom || 0.6));
    if (page) page.style.zoom = LI.zoom;
    if (stage) stage.scrollTop = 0;
    return { els: els.length, risk: !!prepared.riskText, images: prepared.blocks.filter((b) => b.type === 'image' && !b.bad).length };
  };

  LI.build = function (doc, force, slots) {
    if (!doc) return;
    if (!force && LI.els.length && LI.doc && LI.doc.mainTitle === doc.mainTitle && !(slots && slots.length)) return;
    LI.doc = JSON.parse(JSON.stringify(doc));
    LI.docRef = doc;
    LI.auto = true;
    const els = [];
    const W = PAGE_W - PAD * 2;

    // 灰稿里确认好的配图，按锚点注入到长图对应位置
    const slotImgs = (slots || []).filter((s) => s && s.src && !s.bad);
    const addSlotImages = (anchor) => {
      slotImgs.filter((s) => (s.anchor || 'summary') === anchor).forEach((s) => {
        const iw = W;
        const ih = s.nw && s.nw > 0 ? Math.round(iw * (s.nh / s.nw)) : Math.round(iw * 0.6);
        els.push({ id: uid(), type: 'image', parent: null, x: PAD, y: 0, w: iw, h: ih, src: s.src, radius: 12, border: 'none', bg: '#ffffff', z: 2 });
      });
    };

    // 顶部标题
    const title = {
      id: uid(), type: 'text', parent: null, x: PAD, y: PAD, w: W,
      html: esc(doc.mainTitle || ''), fs: 30, lh: 1.45, bold: 700, color: '#2459a8', align: 'center', z: 2,
    };
    els.push(title); title.h = measure(title);

    const sum = {
      id: uid(), type: 'text', parent: null, x: PAD, y: 0, w: W,
      html: esc(doc.summary || ''), fs: 16, lh: 1.9, bold: 400, color: '#4a5464', align: 'left', z: 2,
    };
    els.push(sum); sum.h = measure(sum);

    addSlotImages('summary');
    if (doc.floor1) { addFloor(els, doc.floor1.heading, doc.floor1.subheading, doc.floor1.items || []); addSlotImages('floor1'); }
    if (doc.floor2) { addFloor(els, doc.floor2.heading, doc.floor2.subheading, doc.floor2.items || []); addSlotImages('floor2'); }
    if (doc.floor3) { addFloor(els, doc.floor3.heading, doc.floor3.subheading, doc.floor3.items || []); addSlotImages('floor3'); }

    // 行动卡
    const actBox = {
      id: uid(), type: 'box', parent: null, x: PAD, y: 0, w: W, h: 0,
      bg: '#f3f8ff', radius: 14, border: '1px solid #dce9fa', z: 1, html: '',
    };
    els.push(actBox);
    let ay = 20;
    const actTitle = {
      id: uid(), type: 'text', parent: actBox.id, x: 22, y: ay, w: W - 44,
      html: esc(doc.actionTitle || '您可以怎么做？'), fs: 20, lh: 1.5, bold: 700, color: '#2459a8', align: 'left', z: 2,
    };
    els.push(actTitle); actTitle.h = measure(actTitle);
    ay += actTitle.h + 8;
    const actText = {
      id: uid(), type: 'text', parent: actBox.id, x: 22, y: ay, w: W - 44,
      html: esc(doc.actionText || ''), fs: 16, lh: 1.9, bold: 400, color: '#3f4856', align: 'left', z: 2,
    };
    els.push(actText); actText.h = measure(actText);
    actBox.h = ay + actText.h + 20;

    // 风险提示
    const risk = {
      id: uid(), type: 'text', parent: null, x: PAD, y: 0, w: W,
      html: '<span style="color:#9aa5b4">' + esc(doc.riskText || '') + '</span>',
      fs: 13, lh: 1.8, bold: 400, color: '#9aa5b4', align: 'left', z: 2,
    };
    els.push(risk); risk.h = measure(risk);

    LI.els = els;
    // 依次排布（含卡片高度）
    let y = PAD;
    title.y = y; y += title.h + 14;
    sum.y = y; y += sum.h + 26;
    const order = topEls().filter((e) => e !== title && e !== sum && e !== risk);
    order.forEach((box) => { box.y = y; y += (box.h || 0) + GAP; });
    risk.y = y + 6;
    LI.els.forEach((e) => { if (e.type === 'text') e.h = measure(e); });

    renderAll();
    pushHistory();
    return LI.els.length;
  };

  // 灰稿 → 完整长图：先量好占位图真实尺寸，再强制重建画布
  LI.buildWithSlots = async function (doc, slots) {
    if (doc) {
      await Promise.all((slots || []).filter((s) => s && s.src).map((s) => new Promise((resolve) => {
        const im = new Image();
        im.onload = () => { s.nw = im.naturalWidth; s.nh = im.naturalHeight; resolve(); };
        im.onerror = () => { s.bad = true; resolve(); };
        im.src = s.src;
      })));
      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (e) { /* 字体未就绪不阻塞 */ }
      }
    }
    return LI.build(doc, true, slots);
  };

  /* ---------- 通用素材库（组件库）→ 长图 ---------- */
  const HTML_BASE_W = 1080;

  // 组件按 1080 宽排版，等比缩进 750 画布：transform 不参与布局，所以高度手工折算
  function layoutHtml(el, n) {
    if (!n) return;
    const wrap = n.querySelector('.li-html');
    if (!wrap) return;
    const baseW = el.baseW || HTML_BASE_W;
    wrap.style.width = baseW + 'px';
    wrap.style.transform = 'scale(' + (el.w / baseW) + ')';
    const h = Math.round(wrap.offsetHeight * (el.w / baseW));
    if (h > 0) { el.h = h; n.style.height = h + 'px'; }
  }

  function syncHtmlSizes() {
    page.querySelectorAll('.li-el[data-html="1"]').forEach((n) => {
      const el = byId(n.dataset.id);
      if (!el) return;
      layoutHtml(el, n);
      if (el._doc && window.PushRender && window.PushRender.mountIn) {
        try { window.PushRender.mountIn(n, el._doc); } catch (e) { /* noop */ }
      }
    });
  }

  function htmlOfItem(item) {
    if (!window.CompLib || !window.CompLib.toFloor || !window.PushRender) return null;
    const floor = window.CompLib.toFloor(item);
    if (!floor) return null;
    return { floor: floor, html: window.PushRender.floorHTML(floor, false) };
  }

  function replaceComp(el) {
    if (!window.CompLib || !window.CompLib.pick) return;
    window.CompLib.pick({ title: '替换组件：选一个组件或整层版式' }).then((item) => {
      if (!item) return;
      const made = htmlOfItem(item);
      if (!made) return;
      el.html = made.html;
      el._doc = { floors: [made.floor] };
      el._name = item.name || '';
      renderAll();
      setSel(el.id);
      pushHistory();
    });
  }

  // 任何业务模块都能调：LI.insertComp(item) —— item 来自 CompLib.pick
  LI.insertComp = function (item) {
    if (!item) return null;
    const made = htmlOfItem(item);
    if (!made) { alert('组件库还没就绪，请稍后重试'); return null; }
    const el = {
      id: uid(), type: 'html', parent: null, x: PAD, y: 0, w: PAGE_W - PAD * 2, h: 0,
      baseW: HTML_BASE_W, html: made.html, bg: '', radius: 0, border: 'none', z: 2,
      _doc: { floors: [made.floor] }, _name: item.name || '',
    };
    let bottom = PAD;
    topEls().forEach((e) => { bottom = Math.max(bottom, e.y + (e.h || 0)); });
    el.y = bottom + GAP;
    LI.els.push(el);
    renderAll();
    setSel(el.id);
    pushHistory();
    if (stage) stage.scrollTop = stage.scrollHeight;
    return el;
  };

  LI.insertItem = function (ref) {
    return LI.insertComp(window.CompLib ? window.CompLib.get(ref) : null);
  };

  /* ---------- 导出 ---------- */
  async function exportPNG() {
    if (!LI.els.length) return;
    const btn = $('liExport');
    btn.disabled = true;
    const text = btn.textContent;
    btn.textContent = '正在渲染…';
    const prevZoom = page.style.zoom;
    page.style.zoom = '1';
    // 去掉画布投影，避免 html2canvas 把阴影画到成图右侧，保证纯白底
    const prevShadow = page.style.boxShadow;
    page.style.boxShadow = 'none';
    // 同步关掉所有元素的投影（卡片阴影会被 html2canvas 误画成右侧浅色带，破坏纯白底）
    const shadowNodes = [...page.querySelectorAll('.li-el')];
    const prevElShadows = shadowNodes.map((n) => n.style.boxShadow);
    shadowNodes.forEach((n) => { n.style.boxShadow = 'none'; });
    // 导出前清掉选中框与缩放手柄，避免被 html2canvas 画进成图
    page.querySelectorAll('.li-el.sel').forEach((n) => { n.classList.add('__sel-restore'); n.classList.remove('sel'); });
    page.querySelectorAll('.li-el.editing').forEach((n) => n.classList.remove('editing'));
    const handles = [...page.querySelectorAll('.li-h')];
    handles.forEach((h) => { h.style.display = 'none'; });
    try {
      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (e) { /* ignore */ }
      }
      await new Promise((r) => setTimeout(r, 100));
      const canvas = await html2canvas(page, {
        scale: outScale(), backgroundColor: LI.pageTransparent ? null : '#ffffff', useCORS: true, logging: false,
        width: PAGE_W, height: LI.height, windowWidth: PAGE_W,
      });
      const name = '留存长图-' + ((LI.doc && LI.doc.mainTitle) || '未命名').replace(/[\\/:*?"<>|]/g, '');
      canvas.toBlob((blob) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name + '.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      }, 'image/png');
      btn.textContent = '已导出';
      setTimeout(() => { btn.textContent = text; }, 1500);
    } catch (e) {
      alert('导出失败：' + e.message);
      btn.textContent = text;
    } finally {
      page.querySelectorAll('.li-el.__sel-restore').forEach((n) => { n.classList.remove('__sel-restore'); n.classList.add('sel'); });
      handles.forEach((h) => { h.style.display = ''; });
      shadowNodes.forEach((n, i) => { n.style.boxShadow = prevElShadows[i]; });
      page.style.zoom = prevZoom;
      page.style.boxShadow = prevShadow;
      btn.disabled = false;
    }
  }

  /* ---------- 绑定 ---------- */
  function init() {
    page = $('liPage');
    stage = $('liStage');
    if (!page) return;

    $('liAddText').onclick = () => addText();
    $('liAddBox').onclick = addBox;
    $('liAddImg').onclick = () => $('liFile').click();
    if ($('liFromLib')) {
      $('liFromLib').onclick = async () => {
        if (!window.CompLib || !window.CompLib.pick) { alert('组件库还没加载完成，请稍后再试'); return; }
        const item = await window.CompLib.pick({ title: '从组件库插入到长图' });
        if (item) LI.insertComp(item);
      };
    }
    if ($('liCompSwap')) {
      $('liCompSwap').onclick = () => {
        const el = byId(LI.sel);
        if (el && el.type === 'html') replaceComp(el);
      };
    }
    $('liFile').onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        addImg(rd.result);
        e.target.value = '';
      };
      rd.readAsDataURL(f);
    };
    $('liUndo').onclick = undo;
    $('liRedo').onclick = redo;
    $('liTidy').onclick = () => { tidy(); pushHistory(); };
    $('liExport').onclick = exportPNG;

    if ($('liTransBg')) {
      $('liTransBg').onchange = (e) => applyPageTransparent(e.target.checked);
      applyPageTransparent(LI.pageTransparent);
    }

    // 上传 Word：正文 + 图片 → 自动排版成可编辑长图
    $('liImportDocx').onclick = () => $('liDocxFile').click();
    $('liDocxFile').onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      if (!/\.docx$/i.test(f.name)) { alert('目前只支持 .docx（Word 2007 及以上）'); return; }
      const btn = $('liImportDocx');
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '正在排版…';
      try {
        const dataBase64 = await new Promise((res, rej) => {
          const rd = new FileReader();
          rd.onload = () => res(String(rd.result || ''));
          rd.onerror = () => rej(new Error('读取文件失败'));
          rd.readAsDataURL(f);
        });
        const r = await fetch('/api/longimg/docx', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: f.name, dataBase64 }),
        });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error);
        await LI.buildFromDocxHtml(d.html);
        if (d.warnings && d.warnings.length) console.warn('[docx 解析警告]', d.warnings);
        btn.textContent = '已排版';
      } catch (err) {
        alert('Word 排版失败：' + String(err.message || err));
        btn.textContent = label;
      } finally {
        btn.disabled = false;
      }
      setTimeout(() => { btn.textContent = label; }, 1500);
    };
    $('liZoom').oninput = (e) => {
      LI.zoom = Number(e.target.value) / 100;
      page.style.zoom = LI.zoom;
    };
    page.style.zoom = LI.zoom;

    // 长图宽度（导出像素）：只改变导出尺寸，画布按比例等比缩放，高度自动跟随
    if ($('liOutW')) {
      $('liOutW').value = clampOutW(LI.outW);
      $('liOutW').oninput = (e) => {
        LI.outW = clampOutW(Number(e.target.value) || PAGE_W);
        updateOutSize();
      };
      $('liOutW').onchange = () => { $('liOutW').value = clampOutW(LI.outW); };
    }
    updateOutSize();

    $('liDup').onclick = dupSel;
    $('liDel').onclick = delSel;
    $('liFront').onclick = () => layer(1);
    $('liBack').onclick = () => layer(-1);

    $('liFs').oninput = (e) => updateSel({ fs: Number(e.target.value) || 14 });
    $('liLh').oninput = (e) => updateSel({ lh: Number(e.target.value) || 1.8 });
    $('liColor').oninput = (e) => updateSel({ color: e.target.value });
    $('liBg').oninput = (e) => updateSel({ bg: e.target.value });
    $('liBold').onchange = (e) => updateSel({ bold: Number(e.target.value) });
    $('liAlign').onchange = (e) => updateSel({ align: e.target.value });
    $('liW').oninput = (e) => updateSel({ w: Math.max(40, Number(e.target.value) || 100) });
    $('liRadius').oninput = (e) => updateSel({ radius: Number(e.target.value) || 0 });

    // mousedown 阻止默认行为，避免按钮抢焦点导致文字选区丢失
    ['liFmtB', 'liFmtBlue', 'liFmtHl', 'liFmtClr'].forEach((id) => {
      const b = $(id);
      if (b) b.onmousedown = (e) => e.preventDefault();
    });
    $('liFmtB').onclick = () => applyFmt('bold');
    $('liFmtBlue').onclick = () => applyFmt('blue');
    $('liFmtHl').onclick = () => applyFmt('hl');
    $('liFmtClr').onclick = () => applyFmt('clear');

    document.addEventListener('keydown', (e) => {
      if (document.getElementById('panel-long').classList.contains('on') === false) return;
      const el = byId(LI.sel);
      if (!el) return;
      const editing = page.querySelector('.li-el.editing');
      if (editing) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delSel(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); el.y -= e.shiftKey ? 10 : 2; apply(el, page.querySelector(`[data-id="${el.id}"]`)); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); el.y += e.shiftKey ? 10 : 2; apply(el, page.querySelector(`[data-id="${el.id}"]`)); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); el.x -= e.shiftKey ? 10 : 2; apply(el, page.querySelector(`[data-id="${el.id}"]`)); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); el.x += e.shiftKey ? 10 : 2; apply(el, page.querySelector(`[data-id="${el.id}"]`)); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); dupSel(); }
    });

    stage.addEventListener('dragover', (e) => e.preventDefault());

    // 启动后稍等主流程把默认长图铺好，再提示是否有可恢复的草稿
    setTimeout(offerDraft, 700);
  }

  function wrapSel(cls, styleObj) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
    const r = sel.getRangeAt(0);
    const span = document.createElement('span');
    if (cls) span.className = cls;
    if (styleObj) Object.assign(span.style, styleObj);
    span.appendChild(r.extractContents());
    r.insertNode(span);
    sel.removeAllRanges();
    const nr = document.createRange();
    nr.selectNodeContents(span);
    sel.addRange(nr);
  }

  function hasTextSelection(t) {
    const s = window.getSelection();
    if (!s || !s.rangeCount || s.isCollapsed || !t) return false;
    return t.contains(s.anchorNode) && t.contains(s.focusNode);
  }

  function stripTags(html) {
    const d = document.createElement('div');
    d.innerHTML = html;
    d.querySelectorAll('span,b,strong,i,em').forEach((x) => {
      x.replaceWith(...Array.from(x.childNodes));
    });
    return d.innerHTML;
  }

  function stripSelection() {
    const s = window.getSelection();
    if (!s || !s.rangeCount) return;
    const r = s.getRangeAt(0);
    const tmp = document.createElement('div');
    tmp.appendChild(r.extractContents());
    const span = document.createElement('span');
    span.textContent = tmp.textContent;
    r.insertNode(span);
    s.removeAllRanges();
    const nr = document.createRange();
    nr.selectNodeContents(span);
    s.addRange(nr);
  }

  // 格式按钮：有选区只作用于选区，无选区作用于整个文字图层
  function applyFmt(kind) {
    let n = page.querySelector('.li-el.editing');
    if (!n) {
      const selEl = byId(LI.sel);
      if (!selEl || selEl.type !== 'text') return;
      n = page.querySelector(`[data-id="${selEl.id}"]`);
    }
    if (!n) return;
    const el = byId(n.dataset.id);
    const t = n.querySelector('.li-txt');
    if (!el || !t) return;

    if (hasTextSelection(t)) {
      if (kind === 'bold') wrapSel('', { fontWeight: '700' });
      else if (kind === 'blue') wrapSel('li-blue');
      else if (kind === 'hl') wrapSel('li-hl');
      else stripSelection();
    } else {
      const cur = t.innerHTML;
      if (kind === 'bold') t.innerHTML = '<span style="font-weight:700">' + cur + '</span>';
      else if (kind === 'blue') t.innerHTML = '<span class="li-blue">' + cur + '</span>';
      else if (kind === 'hl') t.innerHTML = '<span class="li-hl">' + cur + '</span>';
      else t.innerHTML = stripTags(cur);
    }

    el.html = t.innerHTML;
    el.h = measure(el);
    if (el.parent) growParent(el.parent);
    computeHeight();
    pushHistory();
  }

  function addImg(src) {
    const el = {
      id: uid(), type: 'image', parent: null, x: 80, y: 80, w: 260, h: 0,
      src, radius: 10, bg: '', border: 'none', z: 3,
    };
    LI.els.push(el);
    renderAll();
    setSel(el.id);
    pushHistory();
  }

  document.addEventListener('DOMContentLoaded', init);
  if (document.readyState !== 'loading') init();
})();
