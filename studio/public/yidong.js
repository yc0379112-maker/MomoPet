/* 业务四：异动 —— 今日异动 / 后市观点 图片排版与导出 */
(function () {
  'use strict';

  const root = document.getElementById('view-yidong');
  if (!root) return;

  const $ = (sel, ctx = root) => ctx.querySelector(sel);

  const noteEvents = $('#yd-note-events');
  const noteOutlook = $('#yd-note-outlook');
  const inputEvents = $('#yd-input-events');
  const inputOutlook = $('#yd-input-outlook');
  const canvasEvents = $('#yd-canvas-events');
  const canvasOutlook = $('#yd-canvas-outlook');
  const stageEvents = $('#yd-stage-events');
  const stageOutlook = $('#yd-stage-outlook');
  if (!inputEvents || !inputOutlook || !canvasEvents || !canvasOutlook) return;

  const W = 662;
  const H = 436;
  const MAX_ITEMS = 6;

  const SAMPLE_EVENTS = [
    '地缘冲突延续，通胀与利率担忧升温\n海外地缘冲突延续，油价维持高位。能源价格波动加大了市场对通胀粘性的担忧，也让投资者担心美联储降息继续延后。',
    '存量资金调整，市场风格切换\n市场持续震荡，资金部分转向高股息、低估值红利、消费及低位周期等方向，这背后显示出在近期市场震荡的情景下，市场的风险偏好或有所回落，短期或更倾向于配置红利等防御性资产。',
    '海外科技巨头财报将披露\n近期，海外科技巨头财报将陆续披露，市场关注AI需求能否持续转化为订单、现金流与盈利增长。而出于财报还未披露的谨慎考虑，今日市场资金观望情绪或较强。',
  ].join('\n\n');

  const SAMPLE_OUTLOOK = '整体来看，今日调整是外部不确定性变化等因素共同作用的结果。短期震荡或延续，但后续市场能否有所修复，还需关注市场成交量、政策效果以及产业动态等情况。';

  const LS_EVENTS = 'yd.events.v1';
  const LS_OUTLOOK = 'yd.outlook.v1';
  const LS_NOTE_EVENTS = 'yd.note.events.v1';
  const LS_NOTE_OUTLOOK = 'yd.note.outlook.v1';
  const LS_LAYOUT = 'yd.layout.v1';

  /* 排版设置：字号 / 是否自动铺满 / 垂直位置 / 行距（两个模块各存一份） */
  const DEFAULT_LAYOUT = { auto: true, fontSize: 24, lineHeight: 1.9, valign: 'center' };
  const copyCfg = (o) => ({ auto: o.auto, fontSize: o.fontSize, lineHeight: o.lineHeight, valign: o.valign });
  const layout = { events: copyCfg(DEFAULT_LAYOUT), outlook: copyCfg(DEFAULT_LAYOUT) };
  const bars = {};

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  /* 输入解析：优先按空行分条；否则按行首序号分条；每段首行作小标题，其余作正文 */
  function parseEvents(text) {
    const raw = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!raw) return [];
    let blocks;
    const byBlank = raw.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
    if (byBlank.length > 1) {
      blocks = byBlank;
    } else {
      const lines = raw.split('\n');
      const marker = /^\s*(?:\d{1,2}\s*[.、)）]|[①②③④⑤⑥⑦⑧⑨⑩]|[-•·●])\s*/;
      const starts = [];
      lines.forEach((line, i) => { if (marker.test(line)) starts.push(i); });
      if (starts.length > 1) {
        blocks = [];
        for (let k = 0; k < starts.length; k++) {
          const s = starts[k];
          const e = k + 1 < starts.length ? starts[k + 1] : lines.length;
          blocks.push(lines.slice(s, e).join('\n').trim());
        }
      } else {
        blocks = [raw];
      }
    }
    return blocks.map((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return null;
      const title = lines[0].replace(/^\s*(?:\d{1,2}\s*[.、)）]|[①②③④⑤⑥⑦⑧⑨⑩]|[-•·●])\s*/, '').trim();
      const body = lines.slice(1).join(' ').trim();
      return title ? { title, body } : null;
    }).filter(Boolean);
  }

  function buildCanvas(canvas) {
    canvas.innerHTML = ''
      + '<span class="ydcv-blob ydcv-blob-1"></span>'
      + '<span class="ydcv-blob ydcv-blob-2"></span>'
      + '<span class="ydcv-blob ydcv-blob-3"></span>'
      + '<div class="ydcv-card"><div class="ydcv-content"></div></div>';
  }

  /* 自适应字号：二分查找出「既不溢出、又尽量大」的字号，
     让内容自然填满卡片，消除大片空白（同时避免过小） */
  function autoFit(canvas) {
    const card = $('.ydcv-card', canvas);
    const content = $('.ydcv-content', canvas);
    if (!card || !content) return;
    // 视图隐藏时量不到真实高度：保留上一次字号，等可见后由 ResizeObserver 重算
    if (card.clientHeight <= 0) return;

    // 空态：固定舒适字号，不参与填充，避免被撑大
    if ($('.ydcv-empty', content)) {
      content.style.fontSize = '17px';
      return;
    }

    const cs = getComputedStyle(card);
    const padTop = parseFloat(cs.paddingTop) || 0;
    const padBottom = parseFloat(cs.paddingBottom) || 0;
    const available = card.clientHeight - padTop - padBottom;
    if (available <= 0) return;

    const MIN = 11;
    const MAX = 48;
    const fits = (fs) => {
      content.style.fontSize = fs + 'px';
      return content.scrollHeight <= available + 1;
    };

    // 先确认最小字号是否能放下
    if (!fits(MIN)) {
      content.style.fontSize = MIN + 'px';
      return;
    }
    // 最大字号也能放下，直接用最大
    if (fits(MAX)) {
      content.style.fontSize = MAX + 'px';
      return;
    }
    // 二分逼近：lo 可放下，hi 放不下
    let lo = MIN;
    let hi = MAX;
    for (let i = 0; i < 24 && hi - lo > 0.2; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid; else hi = mid;
    }
    content.style.fontSize = (Math.floor(lo * 10) / 10) + 'px';
  }

  /* 把一组排版设置套到画布上（预览与导出克隆共用同一套，保证所见即所得） */
  function applyLayout(canvas, cfg) {
    const card = $('.ydcv-card', canvas);
    const content = $('.ydcv-content', canvas);
    if (!card || !content) return;
    const c = cfg || DEFAULT_LAYOUT;
    card.classList.toggle('is-top', c.valign === 'top');
    card.classList.toggle('is-bottom', c.valign === 'bottom');
    content.style.setProperty('--yd-lh', String(c.lineHeight));
    if (c.auto) autoFit(canvas);
    else content.style.fontSize = c.fontSize + 'px';
  }

  function saveLayout() {
    try { localStorage.setItem(LS_LAYOUT, JSON.stringify(layout)); } catch (_) {}
  }

  function loadLayout() {
    try {
      const raw = localStorage.getItem(LS_LAYOUT);
      if (!raw) return;
      const data = JSON.parse(raw);
      ['events', 'outlook'].forEach((k) => {
        const s = data && data[k];
        if (!s) return;
        const fs = parseFloat(s.fontSize);
        const lh = parseFloat(s.lineHeight);
        layout[k].auto = !!s.auto;
        layout[k].fontSize = Math.min(48, Math.max(11, isNaN(fs) ? DEFAULT_LAYOUT.fontSize : fs));
        layout[k].lineHeight = Math.min(2.6, Math.max(1.2, isNaN(lh) ? DEFAULT_LAYOUT.lineHeight : lh));
        layout[k].valign = (s.valign === 'top' || s.valign === 'bottom') ? s.valign : 'center';
      });
    } catch (_) {}
  }

  function canvasOf(key) {
    return key === 'events' ? canvasEvents : canvasOutlook;
  }

  function syncLayoutBar(key) {
    const refs = bars[key];
    if (!refs) return;
    const cfg = layout[key];
    const content = $('.ydcv-content', canvasOf(key));
    const shown = content && content.style.fontSize ? parseFloat(content.style.fontSize) : 0;
    if (refs.size) {
      refs.size.disabled = cfg.auto;
      refs.size.value = String(Math.round(shown || cfg.fontSize));
    }
    if (refs.sizeOut) {
      const v = shown ? (Math.round(shown * 10) / 10) : cfg.fontSize;
      if (refs.sizeOut.tagName === 'INPUT') refs.sizeOut.value = String(v);
      else refs.sizeOut.textContent = v + 'px';
    }
    if (refs.auto) refs.auto.checked = cfg.auto;
    if (refs.lh) refs.lh.value = String(cfg.lineHeight);
    if (refs.lhOut) {
      const v = Number(cfg.lineHeight).toFixed(2);
      if (refs.lhOut.tagName === 'INPUT') refs.lhOut.value = v;
      else refs.lhOut.textContent = v;
    }
    if (refs.seg) {
      refs.seg.querySelectorAll('button').forEach((b) => {
        b.classList.toggle('on', b.getAttribute('data-val') === cfg.valign);
      });
    }
  }

  function bindLayoutBar(key, barId) {
    const bar = document.getElementById(barId);
    if (!bar) return;
    const refs = {
      size: bar.querySelector('[data-role="size"]'),
      sizeOut: bar.querySelector('[data-out="size"]'),
      auto: bar.querySelector('[data-role="auto"]'),
      lh: bar.querySelector('[data-role="lh"]'),
      lhOut: bar.querySelector('[data-out="lh"]'),
      seg: bar.querySelector('[data-role="valign"]'),
    };
    bars[key] = refs;

    const canvas = canvasOf(key);
    const apply = () => {
      applyLayout(canvas, layout[key]);
      syncLayoutBar(key);
      saveLayout();
    };

    if (refs.size) {
      refs.size.addEventListener('input', () => {
        layout[key].auto = false;
        layout[key].fontSize = Number(refs.size.value) || DEFAULT_LAYOUT.fontSize;
        apply();
      });
    }
    if (refs.auto) {
      refs.auto.addEventListener('change', () => {
        layout[key].auto = !!refs.auto.checked;
        if (!layout[key].auto) {
          const content = $('.ydcv-content', canvas);
          const cur = content && parseFloat(content.style.fontSize);
          if (cur) layout[key].fontSize = Math.min(48, Math.max(11, Math.round(cur)));
        }
        apply();
      });
    }
    if (refs.lh) {
      refs.lh.addEventListener('input', () => {
        layout[key].lineHeight = Number(refs.lh.value) || DEFAULT_LAYOUT.lineHeight;
        apply();
      });
    }
    // 数字框直接输入
    if (refs.sizeOut && refs.sizeOut.tagName === 'INPUT') {
      refs.sizeOut.addEventListener('change', () => {
        const v = Math.max(11, Math.min(48, Number(refs.sizeOut.value)));
        if (!isFinite(v)) return;
        layout[key].auto = false;
        layout[key].fontSize = Math.round(v);
        apply();
      });
    }
    if (refs.lhOut && refs.lhOut.tagName === 'INPUT') {
      refs.lhOut.addEventListener('change', () => {
        const v = Math.max(1.2, Math.min(2.6, Number(refs.lhOut.value)));
        if (!isFinite(v)) return;
        layout[key].lineHeight = Math.round(v * 100) / 100;
        apply();
      });
    }
    if (refs.seg) {
      refs.seg.querySelectorAll('button').forEach((b) => {
        b.addEventListener('click', () => {
          layout[key].valign = b.getAttribute('data-val') || 'center';
          apply();
        });
      });
    }
  }

  function renderEvents() {
    const items = parseEvents(inputEvents.value).slice(0, MAX_ITEMS);
    const content = $('.ydcv-content', canvasEvents);
    if (!items.length) {
      content.innerHTML = '<div class="ydcv-empty">在上方「图片文案」里输入今日异动后，这里自动生成排版</div>';
    } else {
      content.innerHTML = '<div class="ydcv-list">' + items.map((it, i) => (
        '<div class="ydcv-item">'
        + '<div class="ydcv-item-head">'
        + '<span class="ydcv-num">' + (i + 1) + '</span>'
        + '<span class="ydcv-bar"></span>'
        + '<span class="ydcv-title">' + esc(it.title) + '</span>'
        + '</div>'
        + (it.body ? '<p class="ydcv-body">' + esc(it.body) + '</p>' : '')
        + (i < items.length - 1 ? '<div class="ydcv-sep"></div>' : '')
        + '</div>'
      )).join('') + '</div>';
    }
    applyLayout(canvasEvents, layout.events);
    syncLayoutBar('events');
    updateCounts();
  }

  function renderOutlook() {
    const text = inputOutlook.value.trim();
    const content = $('.ydcv-content', canvasOutlook);
    if (!text) {
      content.innerHTML = '<div class="ydcv-empty">在上方「图片文案」里输入后市观点后，这里自动生成排版</div>';
    } else {
      content.innerHTML = ''
        + '<div class="ydcv-outlook">'
        + '<span class="ydcv-dot"></span>'
        + '<span class="ydcv-bar"></span>'
        + '<p class="ydcv-outlook-text">' + esc(text).replace(/\n/g, '<br>') + '</p>'
        + '</div>';
    }
    applyLayout(canvasOutlook, layout.outlook);
    syncLayoutBar('outlook');
    updateCounts();
  }

  function updateCounts() {
    const ec = $('#yd-count-events');
    const oc = $('#yd-count-outlook');
    if (ec) ec.textContent = parseEvents(inputEvents.value).length + ' 条';
    if (oc) oc.textContent = inputOutlook.value.replace(/\s/g, '').length + ' 字';
  }

  /* 预览等比缩放：封顶 1:1，所见即所得（预览永远不超过导出尺寸） */
  function fitStage(stage, canvas) {
    if (!stage) return;
    const w = stage.clientWidth;
    if (!w) return;
    canvas.style.transform = 'scale(' + Math.min(1, w / W) + ')';
  }
  function fitAll() {
    fitStage(stageEvents, canvasEvents);
    fitStage(stageOutlook, canvasOutlook);
  }

  /* 导出 PNG（2~3 倍分辨率，保证清晰；布局与预览一致，所见即所得） */
  async function exportCanvas(canvas, filename, meta, key) {
    if (typeof window.html2canvas !== 'function') {
      alert('图片导出组件未加载，请刷新页面重试');
      return;
    }
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-100000px;top:0;width:' + W + 'px;height:' + H + 'px;overflow:visible;';
    const clone = canvas.cloneNode(true);
    clone.style.transform = 'none';
    clone.style.position = 'absolute';
    clone.style.left = '0';
    clone.style.top = '0';
    clone.style.width = W + 'px';
    clone.style.height = H + 'px';
    holder.appendChild(clone);
    // 放进 #view-yidong 内，确保作用域 CSS 变量生效
    root.appendChild(holder);
    // 导出前把同一套排版设置套到克隆上，保证与页面预览完全一致（所见即所得）
    applyLayout(clone, layout[key] || DEFAULT_LAYOUT);
    try {
      // 以 2~3 倍分辨率渲染，文字/边缘更清晰（布局不变，仍与预览一致）
      const RATIO = Math.max(2, Math.min(3, Math.round(window.devicePixelRatio || 1)));
      const shot = await window.html2canvas(clone, {
        backgroundColor: '#ffffff',
        scale: RATIO,
        width: W,
        height: H,
        windowWidth: W,
        windowHeight: H,
        useCORS: true,
        logging: false,
      });
      // 严格输出 662×436：先高分辨率渲染，再重采样到目标尺寸，保证尺寸精确且清晰
      let out = shot;
      if (shot.width !== W || shot.height !== H) {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(shot, 0, 0, shot.width, shot.height, 0, 0, W, H);
        out = c;
      }
      const url = out.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();

      // 导出后统一收录进全局素材库（确认后入库）
      if (window.AssetBridge) {
        try {
          const blob = await new Promise((resolve) => shot.toBlob(resolve, 'image/png'));
          if (blob) {
            await window.AssetBridge.confirmBlob(blob, {
              source: 'yidong',
              origin: 'generated',
              product: '未分类',
              date: localDate(),
              position: (meta && meta.position) || '异动',
              name: '异动 · ' + ((meta && meta.position) || '图片'),
              title: '把本次导出的图片加入素材库？',
            });
          }
        } catch (_) {}
      }
    } catch (err) {
      alert('导出失败：' + (err && err.message ? err.message : err));
    } finally {
      holder.remove();
    }
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
  }

  function localDate() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function restore() {
    try {
      const e = localStorage.getItem(LS_EVENTS);
      const o = localStorage.getItem(LS_OUTLOOK);
      const ne = localStorage.getItem(LS_NOTE_EVENTS);
      const no = localStorage.getItem(LS_NOTE_OUTLOOK);
      inputEvents.value = e !== null ? e : SAMPLE_EVENTS;
      inputOutlook.value = o !== null ? o : SAMPLE_OUTLOOK;
      if (noteEvents) noteEvents.value = ne !== null ? ne : '';
      if (noteOutlook) noteOutlook.value = no !== null ? no : '';
    } catch (_) {
      inputEvents.value = SAMPLE_EVENTS;
      inputOutlook.value = SAMPLE_OUTLOOK;
      if (noteEvents) noteEvents.value = '';
      if (noteOutlook) noteOutlook.value = '';
    }
  }

  function bindNotes() {
    if (noteEvents) noteEvents.addEventListener('input', () => {
      try { localStorage.setItem(LS_NOTE_EVENTS, noteEvents.value); } catch (_) {}
    });
    if (noteOutlook) noteOutlook.addEventListener('input', () => {
      try { localStorage.setItem(LS_NOTE_OUTLOOK, noteOutlook.value); } catch (_) {}
    });
  }

  function bind() {
    bindNotes();
    inputEvents.addEventListener('input', () => {
      try { localStorage.setItem(LS_EVENTS, inputEvents.value); } catch (_) {}
      renderEvents();
    });
    inputOutlook.addEventListener('input', () => {
      try { localStorage.setItem(LS_OUTLOOK, inputOutlook.value); } catch (_) {}
      renderOutlook();
    });

    const clearEvents = $('#yd-clear-events');
    if (clearEvents) clearEvents.addEventListener('click', () => {
      inputEvents.value = '';
      try { localStorage.setItem(LS_EVENTS, ''); } catch (_) {}
      renderEvents();
      inputEvents.focus();
    });
    const clearOutlook = $('#yd-clear-outlook');
    if (clearOutlook) clearOutlook.addEventListener('click', () => {
      inputOutlook.value = '';
      try { localStorage.setItem(LS_OUTLOOK, ''); } catch (_) {}
      renderOutlook();
      inputOutlook.focus();
    });

    const dlEvents = $('#yd-download-events');
    if (dlEvents) dlEvents.addEventListener('click', () => {
      exportCanvas(canvasEvents, '异动-今天发生了什么-' + stamp() + '.png', { position: '今天发生了什么' }, 'events');
    });
    const dlOutlook = $('#yd-download-outlook');
    if (dlOutlook) dlOutlook.addEventListener('click', () => {
      exportCanvas(canvasOutlook, '异动-后市怎么看-' + stamp() + '.png', { position: '后市怎么看' }, 'outlook');
    });
  }

  /* 预览等比缩放 + 排版复算：视图显示 / 窗口变化时统一走这里 */
  function reflow() {
    fitAll();
    applyLayout(canvasEvents, layout.events);
    applyLayout(canvasOutlook, layout.outlook);
    syncLayoutBar('events');
    syncLayoutBar('outlook');
  }

  function init() {
    buildCanvas(canvasEvents);
    buildCanvas(canvasOutlook);
    loadLayout();
    restore();
    bind();
    bindLayoutBar('events', 'yd-layout-events');
    bindLayoutBar('outlook', 'yd-layout-outlook');
    renderEvents();
    renderOutlook();

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(reflow);
      ro.observe(stageEvents);
      ro.observe(stageOutlook);
    } else {
      window.addEventListener('resize', reflow);
    }
    // 视图从隐藏切到显示时量不到高度，补一次复算（自动铺满才能拿到真实尺寸）
    if (typeof MutationObserver === 'function') {
      new MutationObserver(() => { if (!root.hidden) reflow(); })
        .observe(root, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    }
    requestAnimationFrame(reflow);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
