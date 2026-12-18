/* 留存底稿库：按文段归档、按产品/时间归类、图片素材区按内容去重 */
(function () {
  const $ = (id) => document.getElementById(id);

  function askConfirm(opts) {
    if (window.UI && UI.confirm) return UI.confirm(opts);
    return Promise.resolve(window.confirm((opts && opts.message) || ''));
  }

  const CY = (window.CY = {
    loaded: false,
    loading: false,
    drafts: [],
    images: [],
    sections: [],
    sel: null,
    mode: 'drafts',
  });

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function imgUrl(md5) {
    return '/api/chiying/image/' + encodeURIComponent(md5);
  }

  function safeRunColor(c) {
    const s = String(c == null ? '' : c).trim();
    if (/^#[0-9A-Fa-f]{6}$/.test(s)) return s;
    if (/^[0-9A-Fa-f]{6}$/.test(s)) return '#' + s;
    return '';
  }

  // 底稿正文富文本：把 Word 里的加粗/字体颜色等 runs 渲染成 span（无 runs 时退回纯文本）
  function richTextHtml(runs, fallbackText) {
    if (!Array.isArray(runs) || !runs.length) return esc(fallbackText);
    let html = '';
    runs.forEach((r) => {
      if (!r || typeof r !== 'object') return;
      const t = String(r.text == null ? '' : r.text);
      if (!t) return;
      const styles = [];
      const color = safeRunColor(r.color);
      if (color) styles.push('color:' + color);
      if (r.bold) styles.push('font-weight:700');
      if (r.italic) styles.push('font-style:italic');
      if (r.underline || r.strike) {
        const deco = [];
        if (r.underline) deco.push('underline');
        if (r.strike) deco.push('line-through');
        styles.push('text-decoration:' + deco.join(' '));
      }
      html += styles.length ? '<span style="' + esc(styles.join(';')) + '">' + esc(t) + '</span>' : esc(t);
    });
    return html || esc(fallbackText);
  }

  function productLabel(d) {
    return d.productName || d.product || d.id;
  }

  async function load(quiet) {
    if (CY.loading) return;
    CY.loading = true;
    try {
      const emptyEl = $('cyEmpty');
      if (!CY.loaded && emptyEl) {
        emptyEl.textContent = '正在加载底稿库…';
        emptyEl.style.display = 'block';
      }
      // 偶发网络失败时重试一次，避免刚生成完底图就因为一次列表请求抖动把界面打成报错
      let d = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const r = await fetch('/api/chiying', { cache: 'no-store' });
          const j = await r.json();
          if (!j.ok) throw new Error(j.error);
          d = j;
          break;
        } catch (e) {
          if (attempt === 1) throw e;
        }
      }
      CY.drafts = d.drafts || [];
      CY.images = d.images || [];
      CY.sections = d.sections || [];
      CY.loaded = true;
      renderStats();
      renderFilter();
      renderList();
      renderImages();
      if (CY.sel && CY.drafts.some((x) => x.id === CY.sel)) openDraft(CY.sel, quiet);
      else closeDetail();
    } catch (e) {
      // 已经加载过列表时不覆盖现有内容，只做提示；首次加载失败才显示错误占位
      if (!CY.loaded) {
        const host = $('cyList');
        if (host) host.innerHTML = '<div class="empty">读取底稿库失败：' + esc(e.message || e) + '</div>';
        const emptyEl = $('cyEmpty');
        if (emptyEl) emptyEl.style.display = 'none';
      } else if (window.UI && typeof UI.toast === 'function') {
        UI.toast('刷新底稿列表失败：' + String((e && e.message) || e), 'warn');
      }
    } finally {
      CY.loading = false;
    }
  }

  function renderStats() {
    const d = $('cyStatDrafts');
    const p = $('cyStatProducts');
    const i = $('cyStatImages');
    if (d) d.textContent = CY.drafts.length;
    if (i) i.textContent = CY.images.length;
    if (p) {
      const set = [];
      CY.drafts.forEach((x) => {
        const label = productLabel(x);
        if (label && !set.includes(label)) set.push(label);
      });
      p.textContent = set.length;
    }
  }

  function renderFilter() {
    const sel = $('cyFilter');
    if (!sel) return;
    const cur = sel.value;
    const prods = [];
    CY.drafts.forEach((d) => {
      const p = productLabel(d);
      if (p && !prods.includes(p)) prods.push(p);
    });
    prods.sort((a, b) => a.localeCompare(b, 'zh'));
    sel.innerHTML = '<option value="">全部产品</option>'
      + prods.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    if (cur && prods.includes(cur)) sel.value = cur;
  }

  function visibleDrafts() {
    const q = ($('cySearch') ? $('cySearch').value : '').trim().toLowerCase();
    const pf = $('cyFilter') ? $('cyFilter').value : '';
    return CY.drafts.filter((d) => {
      const hay = [d.product, d.productName, d.date, d.dateLabel, d.filename, d.title, d.id]
        .filter(Boolean).join(' ').toLowerCase();
      return (!q || hay.includes(q)) && (!pf || productLabel(d) === pf);
    });
  }

  function renderList() {
    const host = $('cyList');
    if (!host) return;
    const list = visibleDrafts();
    const empty = $('cyEmpty');
    /* 库里一条底稿都没有 → 显示首次引导卡（带主行动按钮）；
       有底稿但被搜索/筛选过滤空了 → 仍走原来的 #cyEmpty 提示。 */
    const first = $('cyFirstRun');
    const noData = !CY.drafts.length;
    if (first) first.style.display = (!list.length && noData) ? 'flex' : 'none';
    if (empty) {
      empty.style.display = (list.length || noData) ? 'none' : 'block';
      empty.textContent = '没有匹配的底稿，换个关键词试试';
    }
    if (!list.length) { host.innerHTML = ''; return; }

    // 按产品归类，组内按时间倒序
    const groups = new Map();
    list.forEach((d) => {
      const key = productLabel(d);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    });
    const groupKeys = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'zh'));

    host.innerHTML = groupKeys.map((key) => {
      const items = groups.get(key).sort((a, b) => {
        const da = a.dateKey || '', db = b.dateKey || '';
        if (da && db && da !== db) {
          const na = da.split('-').map(Number), nb = db.split('-').map(Number);
          return (nb[0] - na[0]) || (nb[1] - na[1]);
        }
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });
      const cards = items.map((d) => `
        <div class="tpl-card${CY.sel === d.id ? ' is-sel' : ''}" data-cy="${esc(d.id)}">
          <div class="tpl-card-top">
            <b>${esc(d.date || d.dateLabel || '未标日期')}</b>
            <span class="tpl-status ready">${d.sections || 0} 文段</span>
          </div>
          <div class="tpl-card-meta">${esc(d.title || d.id)}</div>
          <div class="tpl-card-meta">${esc(d.filename || '')}</div>
          <div class="tpl-card-meta">图 ${d.images || 0} 张 · ${esc(d.updatedAt || '')}</div>
        </div>`).join('');
      return `
        <div class="fb-group">
          <div class="fb-group-head"><b>${esc(key)}</b><span>${items.length} 份底稿</span></div>
          <div class="tpl-list">${cards}</div>
        </div>`;
    }).join('');

    host.querySelectorAll('[data-cy]').forEach((el) => {
      el.onclick = () => openDraft(el.dataset.cy);
    });
  }

  async function openDraft(id, quiet) {
    try {
      const r = await fetch('/api/chiying/' + encodeURIComponent(id));
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      CY.sel = id;
      CY.vectorInfo = d.vector || null;
      renderList();
      renderDetail(d.draft, quiet);
    } catch (e) {
      if (quiet) { closeDetail(); return; }
      alert('读取底稿失败：' + String(e.message || e));
    }
  }

  function closeDetail() {
    CY.sel = null;
    const host = $('cyDetail');
    if (host) { host.style.display = 'none'; host.innerHTML = ''; }
  }

  function renderDetail(draft, quiet) {
    const host = $('cyDetail');
    if (!host) return;
    host.style.display = 'block';

    const meta = `<div class="fb-detail-meta">
      ${draft.product ? `<span class="fb-chip">产品：${esc(draft.product)}</span>` : ''}
      ${draft.date ? `<span class="fb-chip">日期：${esc(draft.date)}</span>` : ''}
      <span class="fb-chip">${(draft.sections || []).length} 个文段</span>
      ${draft.warnings && draft.warnings.length ? `<span class="fb-chip is-warn">${draft.warnings.length} 条提示</span>` : ''}
    </div>`;

    const cornerRe = /^(?:左侧|右侧)(?:上方|下方)文案$/;
    const renderBlock = (b, sec) => {
      if (b.type !== 'text') return `<img class="fb-sec-img" src="${imgUrl(b.image)}" alt="${esc(sec.label)}图片" loading="lazy">
          <div class="fb-sec-imgcap">图片 ${esc(b.image || '')}</div>`;
      const richHtml = richTextHtml(b.runs, b.text);
      if (cornerRe.test(b.text)) return `<div class="fb-corner-h">${richHtml}</div>`;
      return `<p class="fb-txt">${richHtml}</p>`;
    };
    const secHtml = (draft.sections || []).map((sec) => {
      const headingIsCorner = cornerRe.test(sec.heading || '');
      const headExtra = sec.heading && sec.heading !== sec.label && !headingIsCorner ? `<i>${esc(sec.heading)}</i>` : '';
      const headBlock = headingIsCorner ? `<div class="fb-corner-h">${esc(sec.heading)}</div>` : '';
      const blocks = headBlock + (sec.blocks || []).map((b) => renderBlock(b, sec)).join('');
      return `<div class="fb-sec">
        <div class="fb-sec-h">${esc(sec.label)}${headExtra}</div>
        ${blocks || '<p class="fb-txt" style="color:var(--ink-3)">（该文段暂无内容）</p>'}
      </div>`;
    }).join('');

    const bi = draft.baseImage;
    const biUrl = bi ? '/api/chiying/' + encodeURIComponent(draft.id) + '/baseimage?v=' + encodeURIComponent(String(bi.updatedAt || Date.now())) : '';
    const vinfo = CY.vectorInfo && CY.vectorInfo.key ? CY.vectorInfo : null;
    const vec = vinfo && vinfo.vector ? vinfo.vector : null;
    const vecName = (vinfo && vinfo.productName) || draft.productName || draft.product || '未匹配产品';
    const vecHtml = `<div class="cy-vec" id="cyVectorBox">
      <div class="cy-vec-info">
        <b>产品矢量图</b>
        <span>${esc(vecName)} · ${vec ? ('当前素材：' + esc(vec.fileName) + (vec.builtin ? '（科创默认）' : '（自定义）')) : '未设置，可上传当前产品的专属矢量图（同产品底稿共用）'}</span>
      </div>
      <div class="cy-vec-acts">
        ${vec ? `<img class="cy-vec-thumb" src="${esc(vec.url)}" alt="产品矢量图">` : ''}
        <label class="btn cy-vec-upload">${vec ? '更换矢量图' : '上传矢量图'}<input type="file" id="cyVectorFile" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden></label>
        ${vec && !vec.builtin ? '<button class="btn" type="button" id="cyVectorReset">恢复默认</button>' : ''}
      </div>
    </div>`;
    const biSections = bi && Array.isArray(bi.sections) ? bi.sections.map((x) => x.label || x.key).filter(Boolean).join('、') : '';
    const baseImgHtml = `<div class="cy-baseimg" id="cyBaseImgBox">
      <div class="cy-baseimg-head">
        <b>底图</b>
        <span>${bi ? `已存入本底稿 · ${esc(bi.width || '')} × ${esc(bi.height || '')} px · 生成于 ${esc(bi.updatedAt || '')} · 自动选取：${esc(biSections || '—')}` : '尚未生成：自动选取「近况分析 / 后市展望 / 看好理由」等文段（不含主标题、简要说明、四角文案、行动卡、风险提示）渲染成长图并存进底稿'}</span>
      </div>
      ${bi ? `<div class="cy-baseimg-body"><img id="cyBaseImgPreview" src="${esc(biUrl)}" alt="底图" loading="lazy"></div>
      <div class="cy-baseimg-acts"><a class="btn" id="cyBaseImgDownload" href="${esc(biUrl)}" download="底图-${esc(draft.product || draft.id)}${draft.date ? '-' + esc(draft.date) : ''}.png">下载底图</a></div>` : ''}
    </div>`;

    host.innerHTML = `
      <div class="tpl-detail-head">
        <div class="tpl-detail-title">
          <b>${esc(draft.title || draft.id)}</b>
          <span class="tpl-id">${esc(draft.id)}</span>
        </div>
        <div class="tpl-detail-acts">
          <button class="btn primary" id="cyDetailAutoPublish" type="button" title="先生成底图存入本底稿，再进入自动操作：在内嵌浏览器登录目标网页后按流程自动上传">自动发布</button>
          <button class="btn" id="cyDetailBaseImage" type="button">${bi ? '重新生成底图' : '生成底图'}</button>
          <button class="btn" id="cyDetailClose">收起</button>
          <button class="btn danger" id="cyDetailDel">删除底稿</button>
        </div>
      </div>
      ${meta}
      ${baseImgHtml}
      ${vecHtml}
      ${secHtml}`;

    $('cyDetailClose').onclick = closeDetail;
    $('cyDetailAutoPublish').onclick = () => startAutoPublish(draft);
    $('cyDetailBaseImage').onclick = () => generateBaseImage(draft);
    $('cyDetailDel').onclick = () => deleteDraft(draft);
    const vecFile = $('cyVectorFile');
    if (vecFile) vecFile.onchange = async () => { const f = vecFile.files && vecFile.files[0]; if (f) await uploadVector(draft, f); };
    const vecReset = $('cyVectorReset');
    if (vecReset) vecReset.onclick = async () => { await resetVector(draft); };
    if (!quiet) host.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // 上传/更换当前产品对应的矢量图（按产品保存，同产品所有底稿共用），并重新渲染底图
  async function uploadVector(draft, file) {
    try {
      const dataBase64 = await readFileBase64(file);
      const r = await fetch('/api/chiying/vector', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId: draft.id, filename: file.name, dataBase64 }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || '上传失败');
      CY.vectorInfo = { key: d.productKey || '', productId: d.productId || '', productName: d.productName || '', vector: d.vector || null };
      if (window.UI && typeof UI.toast === 'function') UI.toast('产品矢量图已更新，正在重新渲染底图…', 'ok');
      renderDetail(draft, true);
      await generateBaseImage(draft);
    } catch (e) {
      alert('上传矢量图失败：' + String(e.message || e));
    }
  }

  async function resetVector(draft) {
    try {
      const r = await fetch('/api/chiying/vector', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId: draft.id }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || '恢复默认失败');
      CY.vectorInfo = { key: d.productKey || '', productId: d.productId || '', productName: d.productName || '', vector: d.vector || null };
      if (window.UI && typeof UI.toast === 'function') UI.toast('已恢复默认矢量图，正在重新渲染底图…', 'ok');
      renderDetail(draft, true);
      await generateBaseImage(draft);
    } catch (e) {
      alert('恢复默认矢量图失败：' + String(e.message || e));
    }
  }

  // 生成「底图」：自动选取 近况分析/后市展望/看好理由 等文段 → 前端渲染长图 → 保存进当前底稿
  async function generateBaseImage(draft) {
    if (!window.BaseImage || typeof window.BaseImage.generateAndSave !== 'function') {
      alert('底图渲染模块未加载，请刷新页面后重试');
      return;
    }
    const btn = $('cyDetailBaseImage');
    if (btn && btn.disabled) return;
    const originText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '正在渲染底图…'; }
    try {
      const res = await window.BaseImage.generateAndSave(draft);
      if (window.UI && typeof UI.toast === 'function') UI.toast('底图已生成并存入本底稿', 'ok');
      // 先用保存接口返回的最新底稿立刻重绘详情：即使随后列表刷新被占用或偶发网络失败，
      // 底图预览、下载与「重新生成底图」按钮也会马上恢复，不会卡在「正在渲染底图…」。
      if (res && res.draft && CY.sel === draft.id) renderDetail(res.draft, true);
      await load(true);
    } catch (e) {
      const curBtn = $('cyDetailBaseImage') || btn;
      if (curBtn) { curBtn.disabled = false; curBtn.textContent = originText || '生成底图'; }
      alert('生成底图失败：' + String((e && e.message) || e));
    }
  }

  // 自动发布：每次都先强制重新渲染最新底图并存进本底稿，再进入「自动操作」带上 draftId
  async function startAutoPublish(draft) {
    const btn = $('cyDetailAutoPublish');
    if (btn && btn.disabled) return;
    const originText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '正在渲染底图…'; }
    const restoreBtn = () => {
      const curBtn = $('cyDetailAutoPublish') || btn;
      if (curBtn) { curBtn.disabled = false; curBtn.textContent = originText || '自动发布'; }
    };
    try {
      if (!window.BaseImage || typeof window.BaseImage.generateAndSave !== 'function') {
        restoreBtn();
        alert('准备底图失败：底图渲染模块未加载，请刷新页面后重试');
        return;
      }
      let res = null;
      try {
        res = await window.BaseImage.generateAndSave(draft);
      } catch (e) {
        restoreBtn();
        alert('准备底图失败：' + String((e && e.message) || e));
        return;
      }
      // 先用保存接口返回的最新底稿立刻重绘详情：底图预览、尺寸、时间马上更新
      if (res && res.draft && CY.sel === draft.id) renderDetail(res.draft, true);
      await load(true);
      if (!window.AutoOp || typeof window.AutoOp.openDraft !== 'function') {
        restoreBtn();
        alert('自动操作模块未加载，请刷新页面后重试');
        return;
      }
      const opened = window.AutoOp.openDraft(draft.id);
      if (opened === false) {
        restoreBtn();
        alert('自动操作模块未加载，请刷新页面后重试');
        return;
      }
      if (window.UI && typeof UI.toast === 'function') UI.toast('底图已更新，正在进入自动操作', 'ok');
    } catch (e) {
      restoreBtn();
      alert('自动发布准备失败：' + String((e && e.message) || e));
    }
  }

  async function deleteDraft(draft) {
    if (!await askConfirm({ title: '删除底稿', message: `确定删除底稿「${draft.title || draft.id}」？仅删除该底稿归档，其他底稿引用的图片不受影响。`, danger: true, confirmText: '删除' })) return;
    try {
      const r = await fetch('/api/chiying/' + encodeURIComponent(draft.id), { method: 'DELETE' });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      closeDetail();
      await load();
    } catch (e) {
      alert('删除失败：' + String(e.message || e));
    }
  }

  function renderImages() {
    const host = $('cyImgGrid');
    if (!host) return;
    const empty = $('cyImgEmpty');
    if (empty) empty.style.display = CY.images.length ? 'none' : 'block';
    host.innerHTML = CY.images.map((img) => {
      const used = (img.usedBy || []).map((u) => {
        const where = `${u.product || u.draftId}${u.date ? ' · ' + u.date : ''} · ${u.section}${u.index ? ' #' + u.index : ''}`;
        return `<span title="${esc(u.filename || '')}">${esc(where)}</span>`;
      }).join('');
      const refCount = (img.usedBy || []).length;
      const name = '素材-' + (img.md5 || '').slice(0, 8) + '.' + (img.ext || 'png');
      return `<div class="fb-img-card">
        <div class="fb-img-thumb"><img src="${imgUrl(img.md5)}" alt="素材" loading="lazy"></div>
        <div class="fb-img-meta">
          <div class="fb-img-md5">${esc((img.md5 || '').slice(0, 12))} · ${esc(img.ext || '')} · ${(img.size / 1024).toFixed(0)}KB</div>
          <div>被 ${refCount} 处引用：</div>
          <div class="fb-used">${used || '<span>（无引用）</span>'}</div>
        </div>
        <div class="fb-img-actions">
          <a class="btn" href="${imgUrl(img.md5)}" download="${esc(name)}">下载</a>
          <button class="btn danger" type="button" data-del-img="${esc(img.md5)}" data-refs="${refCount}">删除</button>
        </div>
      </div>`;
    }).join('');
    host.onclick = (ev) => {
      const btn = ev.target.closest('[data-del-img]');
      if (!btn) return;
      deleteImage(btn.getAttribute('data-del-img'), Number(btn.getAttribute('data-refs') || 0));
    };
  }

  async function deleteImage(md5, refs) {
    const tip = refs > 0
      ? `该图片正被 ${refs} 处底稿引用，删除后将从这些底稿中一并移除，且不可恢复。确定删除？`
      : '删除该图片素材？此操作不可恢复。';
    if (!await askConfirm({ title: '删除图片', message: tip, danger: true, confirmText: '删除' })) return;
    try {
      const r = await fetch('/api/chiying/image/' + encodeURIComponent(md5), { method: 'DELETE' });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      await load();
    } catch (e) {
      alert('删除失败：' + String(e.message || e));
    }
  }

  function showMode(mode) {
    CY.mode = mode;
    if ($('cyDraftsWrap')) $('cyDraftsWrap').style.display = mode === 'images' ? 'none' : 'block';
    if ($('cyImagesWrap')) $('cyImagesWrap').style.display = mode === 'images' ? 'block' : 'none';
    if ($('btnCyView')) {
      $('btnCyView').textContent = mode === 'images' ? '返回底稿列表' : '图片素材区';
      $('btnCyView').className = 'btn';
    }
    if ($('cySearch')) $('cySearch').style.display = mode === 'images' ? 'none' : '';
    if ($('cyFilter')) $('cyFilter').style.display = mode === 'images' ? 'none' : '';
    if ($('btnCyImport')) $('btnCyImport').style.display = mode === 'images' ? 'none' : '';
  }

  function readFileBase64(file) {
    return new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onload = () => resolve(String(rd.result));
      rd.onerror = () => reject(new Error('读取文件失败'));
      rd.readAsDataURL(file);
    });
  }

  async function importFiles(files) {
    const arr = [...files];
    if (!arr.length) return;
    const hint = $('cyImportHint');
    const btn = $('btnCyParse');
    btn.disabled = true;
    const okList = [], failList = [];
    const candidates = [];
    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      hint.className = 'hint';
      hint.textContent = `正在导入 ${i + 1}/${arr.length}：${f.name} …`;
      try {
        const dataBase64 = await readFileBase64(f);
        const r = await fetch('/api/chiying/import', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: f.name, dataBase64 }),
        });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error);
        okList.push(f.name);
        if (Array.isArray(d.candidates)) candidates.push(...d.candidates);
      } catch (e) {
        failList.push(f.name + '：' + String(e.message || e));
      }
    }
    if (candidates.length && window.AssetBridge) {
      try { await window.AssetBridge.forModule('chiying', candidates); } catch (_) {}
    }
    btn.disabled = false;
    $('cyImportFile').value = '';
    syncPickName();
    await load();
    showMode('drafts');
    hint.className = 'hint' + (failList.length ? ' err' : '');
    hint.textContent = `导入完成：成功 ${okList.length} 份`
      + (failList.length ? `，失败 ${failList.length} 份\n${failList.join('\n')}` : '')
      + `。当前共 ${CY.drafts.length} 份底稿、${CY.images.length} 张去重图片。`;
  }

  // 自定义文件选择器：同步已选文件名
  function syncPickName() {
    const input = $('cyImportFile');
    const name = $('cyImportName');
    if (!input || !name) return;
    const files = Array.from(input.files || []);
    name.textContent = files.length
      ? (files.length === 1 ? files[0].name : '已选 ' + files.length + ' 份：' + files.map((f) => f.name).join('、'))
      : '未选择任何文件';
    name.classList.toggle('is-set', files.length > 0);
  }

  function wire() {
    if (!$('panel-archive')) return;
    if ($('cySearch')) $('cySearch').oninput = renderList;
    if ($('cyFilter')) $('cyFilter').onchange = renderList;
    if ($('cyImportFile')) $('cyImportFile').onchange = syncPickName;
    if ($('btnCyView')) $('btnCyView').onclick = () => showMode(CY.mode === 'images' ? 'drafts' : 'images');
    if ($('btnCyImport')) $('btnCyImport').onclick = () => {
      const box = $('cyImportBox');
      const open = box.style.display === 'none';
      box.style.display = open ? 'block' : 'none';
      if (open) {
        $('cyImportHint').className = 'hint';
        $('cyImportHint').textContent = '选择一份或多份 .docx 底稿';
      }
    };
    if ($('btnCyParse')) $('btnCyParse').onclick = () => importFiles($('cyImportFile').files);
    /* 首次引导卡上的「导入底稿」：直接复用工具栏那个按钮的逻辑，不另写一套 */
    if ($('cyFirstRunImport')) $('cyFirstRunImport').onclick = () => {
      const box = $('cyImportBox');
      if (box && box.style.display === 'none') $('btnCyImport').click();
      if (box && box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    if ($('btnCyImportCancel')) $('btnCyImportCancel').onclick = () => {
      $('cyImportBox').style.display = 'none';
      $('cyImportFile').value = '';
      syncPickName();
    };
    if (!CY.loaded) load();
  }

  CY.load = load;
  CY.wire = wire;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
