/* PS 画布：平台缺少字体提醒 + 类 Photoshop 字体转换确认
   依赖 PSCore（字体可用性判定）、PSApp（运行时状态），由 ps-fontwarn.js 暴露 window.PSFontWarn。 */
(function () {
  'use strict';
  const W = window.PSFontWarn = {};
  let active = null;

  function core() { return window.PSCore || {}; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function curFx() {
    const Ap = window.PSApp;
    const S = Ap && Ap.S;
    return (S && S.fx && S.fx.ready) ? S.fx : null;
  }
  function normFamily(family) {
    const C = core();
    if (!C.resolveFontName) return 'AlibabaPuHuiTi';
    const r = C.resolveFontName(family);
    return r.available ? r.family : 'AlibabaPuHuiTi';
  }
  function pushMiss(out, seen, raw, src) {
    if (raw == null) return;
    const C = core();
    if (!C.resolveFontName) return;
    const s = String(raw).trim();
    if (!s) return;
    const r = C.resolveFontName(s);
    if (r.available) return;
    const known = (r.family === 'SourceHanSansCN' || r.family === 'YouSheBiaoTiHei');
    const key = known ? r.family : ('raw:' + r.raw.toLowerCase());
    if (seen[key]) return;
    seen[key] = 1;
    out.push({
      raw: r.raw, family: r.family, label: r.label || r.raw,
      suggest: C.suggestFont ? C.suggestFont(s) : 'AlibabaPuHuiTi', source: src || '',
    });
  }

  /* 实时/PSD 导入文字层：原始字体名 + 映射后字体家族都参与判定 */
  W.missingForLive = function (l) {
    if (!l || l.type !== 'text') return [];
    const out = [], seen = {};
    if (!l.fontConv) {
      if (Array.isArray(l.psdFontsRaw)) l.psdFontsRaw.forEach(function (v) { pushMiss(out, seen, v, 'psd'); });
      if (l.psdFontRaw) pushMiss(out, seen, l.psdFontRaw, 'psd');
    }
    pushMiss(out, seen, l.font, 'layer');
    if (Array.isArray(l.runs)) l.runs.forEach(function (r) { if (r && r.font) pushMiss(out, seen, r.font, 'run'); });
    return out;
  };

  /* PSD 原稿文字层：runs[].f 原始字体名；fx.state.fonts[idx] 已存在则视为已转换 */
  W.missingForPsd = function (l, st) {
    if (!l || !Array.isArray(l.runs)) return [];
    const fx = curFx();
    const state = st || (fx && core().stateOf ? core().stateOf(fx) : null);
    if (state && state.fonts && state.fonts[l.idx]) return [];
    const out = [], seen = {};
    l.runs.forEach(function (r) { if (r) pushMiss(out, seen, r.f, 'run'); });
    return out;
  };

  W.needsLive = function (l) { return W.missingForLive(l).length > 0; };
  W.needsPsd = function (l) { return W.missingForPsd(l).length > 0; };

  /* 实时文字层字体转换：统一替换为所选可用家族，并记录转换标记、清除 PSD 原始字体名 */
  W.convertLayer = function (l, family) {
    if (!l || l.type !== 'text') return;
    const C = core();
    const fam = normFamily(family);
    const from = [];
    function note(raw) {
      if (raw == null) return;
      const s = String(raw).trim();
      if (!s) return;
      if (C.resolveFontName && !C.resolveFontName(s).available && from.indexOf(s) < 0) from.push(s);
    }
    if (!l.fontConv) {
      if (Array.isArray(l.psdFontsRaw)) l.psdFontsRaw.forEach(note);
      note(l.psdFontRaw);
    }
    note(l.font);
    if (Array.isArray(l.runs)) l.runs.forEach(function (r) { if (r) note(r.font); });
    l.font = fam;
    if (Array.isArray(l.runs)) l.runs.forEach(function (r) { if (r) r.font = fam; });
    l.fontConv = { from: from, to: fam };
    try { delete l.psdFontRaw; delete l.psdFontsRaw; } catch (e) { l.psdFontRaw = ''; l.psdFontsRaw = []; }
  };

  /* PSD 原稿文字层转换：写入 fx.state.fonts[idx]，renderFidelity 优先使用 */
  W.convertPsd = function (lOrIdx, family) {
    const fx = curFx();
    if (!fx) return false;
    const C = core();
    const idx = (lOrIdx && typeof lOrIdx === 'object') ? lOrIdx.idx : lOrIdx;
    if (idx === undefined || idx === null) return false;
    const st = C.stateOf ? C.stateOf(fx) : (fx.state = fx.state || {});
    if (!st.fonts || typeof st.fonts !== 'object') st.fonts = {};
    st.fonts[idx] = normFamily(family);
    return true;
  };

  let promptSeq = 0;
  W.prompt = function (opts) {
    opts = opts || {};
    if (active) return Promise.resolve({ ok: false });
    const C = core();
    let items = Array.isArray(opts.items) ? opts.items.slice() : [];
    items = items.map(function (it) {
      if (typeof it === 'string') {
        const r = C.resolveFontName ? C.resolveFontName(it) : { raw: it, label: it };
        return { raw: r.raw || it, label: r.label || it, suggest: C.suggestFont ? C.suggestFont(it) : 'AlibabaPuHuiTi' };
      }
      const raw = it.raw || it.label || '';
      const r = C.resolveFontName ? C.resolveFontName(raw) : { raw: raw, label: raw };
      return {
        raw: raw || r.raw, label: it.label || r.label || raw || '',
        suggest: it.suggest || (C.suggestFont ? C.suggestFont(raw) : 'AlibabaPuHuiTi'),
      };
    });
    if (!items.length) return Promise.resolve({ ok: true, choice: 'AlibabaPuHuiTi' });

    return new Promise(function (resolve) {
      const mask = document.createElement('div');
      mask.className = 'ps-fw-mask';
      const title = opts.title || '缺少字体';
      const desc = opts.desc || '平台缺少以下字体，继续编辑将使用替代字体显示，文字样式可能与原稿存在差异：';
      const avail = (C.AVAILABLE_FONTS || []).slice();
      const defaultChoice = normFamily(items[0].suggest);
      function selOpts(cur) {
        return avail.map(function (f) {
          return '<option value="' + esc(f[0]) + '"' + (f[0] === cur ? ' selected' : '') + '>' + esc(f[1]) + '</option>';
        }).join('');
      }
      const rows = items.map(function (it, i) {
        const sug = normFamily(it.suggest);
        const hasRaw = it.raw && it.label && it.raw !== it.label;
        return '<div class="ps-fw-row" data-fw-row="' + i + '">' +
          '<div class="ps-fw-name" title="' + esc(it.raw) + '">' +
            '<span class="ps-fw-nm">' + esc(it.label || it.raw) + '</span>' +
            (hasRaw ? '<span class="ps-fw-raw">' + esc(it.raw) + '</span>' : '') +
          '</div>' +
          '<div class="ps-fw-pick"><span class="ps-fw-arrow" aria-hidden="true">→</span>' +
            '<select class="ps-fw-sel" data-fw-i="' + i + '" aria-label="替代字体">' + selOpts(sug) + '</select>' +
          '</div></div>';
      }).join('');
      const svg = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M10.3 3.9 1.8 18.4a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>' +
        '<line x1="12" y1="9" x2="12" y2="13.5"/><circle cx="12" cy="17.4" r="0.9" fill="currentColor" stroke="none"/></svg>';
      mask.innerHTML =
        '<div class="ps-fw-dlg" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
          '<div class="ps-fw-head"><span class="ps-fw-ico">' + svg + '</span><span class="ps-fw-title">' + esc(title) + '</span></div>' +
          '<div class="ps-fw-body">' +
            '<div class="ps-fw-desc">' + esc(desc) + '</div>' +
            '<div class="ps-fw-list">' + rows + '</div>' +
            '<div class="ps-fw-prevwrap"><span class="ps-fw-prevlabel">预览</span>' +
              '<span class="ps-fw-preview" data-fw-prev="1">示例文字 Aa 123</span></div>' +
          '</div>' +
          '<div class="ps-fw-foot">' +
            '<button type="button" class="ps-btn" data-fw-btn="cancel">取消</button>' +
            '<button type="button" class="ps-btn primary" data-fw-btn="ok">转换并继续</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(mask);

      const sels = Array.prototype.slice.call(mask.querySelectorAll('.ps-fw-sel'));
      const prev = mask.querySelector('[data-fw-prev]');
      function curChoice() {
        if (sels.length) return normFamily(sels[0].value);
        return defaultChoice;
      }
      function syncPreview() {
        if (!prev) return;
        const fam = curChoice();
        const lbl = (C.resolveFontName && C.resolveFontName(fam).family) || fam;
        prev.style.fontFamily = '"' + lbl + '", "Microsoft YaHei", "Noto Sans SC", sans-serif';
      }
      sels.forEach(function (sel) {
        sel.addEventListener('change', function () {
          sels.forEach(function (s2) { s2.value = sel.value; });
          syncPreview();
        });
      });
      syncPreview();

      function close(res) {
        document.removeEventListener('keydown', onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        if (active && active.mask === mask) active = null;
        resolve(res);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close({ ok: false }); }
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); close({ ok: true, choice: curChoice() }); }
      }
      document.addEventListener('keydown', onKey, true);
      mask.addEventListener('click', function (e) {
        if (e.target === mask) { close({ ok: false }); return; }
        const b = e.target.closest ? e.target.closest('[data-fw-btn]') : null;
        if (!b) return;
        if (b.getAttribute('data-fw-btn') === 'ok') close({ ok: true, choice: curChoice() });
        else close({ ok: false });
      });
      active = { mask: mask, close: close, seq: ++promptSeq };
      const okBtn = mask.querySelector('[data-fw-btn="ok"]');
      if (okBtn) { try { okBtn.focus(); } catch (e) { /* ignore */ } }
    });
  };
})();
