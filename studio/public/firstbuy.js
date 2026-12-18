/* 首购底稿库：按文段归档、按产品/时间归类、图片素材区按内容去重 */
(function () {
  const $ = (id) => document.getElementById(id);

  function askConfirm(opts) {
    if (window.UI && UI.confirm) return UI.confirm(opts);
    return Promise.resolve(window.confirm((opts && opts.message) || ''));
  }

  const FB = (window.FB = {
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
    return '/api/firstbuy/image/' + encodeURIComponent(md5);
  }

  function productLabel(d) {
    return d.productName || d.product || d.id;
  }

  async function load(quiet) {
    if (FB.loading) return;
    FB.loading = true;
    try {
      const emptyEl = $('fbEmpty');
      if (!FB.loaded && emptyEl) {
        emptyEl.textContent = '正在加载底稿库…';
        emptyEl.style.display = 'block';
      }
      const r = await fetch('/api/firstbuy');
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      FB.drafts = d.drafts || [];
      FB.images = d.images || [];
      FB.sections = d.sections || [];
      FB.loaded = true;
      renderStats();
      renderFilter();
      renderList();
      renderImages();
      if (FB.sel && FB.drafts.some((x) => x.id === FB.sel)) openDraft(FB.sel, quiet);
      else closeDetail();
    } catch (e) {
      const host = $('fbList');
      if (host) host.innerHTML = '<div class="empty">读取底稿库失败：' + esc(e.message || e) + '</div>';
      const emptyEl = $('fbEmpty');
      if (emptyEl) emptyEl.style.display = 'none';
    } finally {
      FB.loading = false;
    }
  }

  function renderStats() {
    const d = $('fbStatDrafts');
    const p = $('fbStatProducts');
    const i = $('fbStatImages');
    if (d) d.textContent = FB.drafts.length;
    if (i) i.textContent = FB.images.length;
    if (p) {
      const set = [];
      FB.drafts.forEach((x) => {
        const label = productLabel(x);
        if (label && !set.includes(label)) set.push(label);
      });
      p.textContent = set.length;
    }
  }

  function renderFilter() {
    const sel = $('fbFilter');
    if (!sel) return;
    const cur = sel.value;
    const prods = [];
    FB.drafts.forEach((d) => {
      const p = productLabel(d);
      if (p && !prods.includes(p)) prods.push(p);
    });
    prods.sort((a, b) => a.localeCompare(b, 'zh'));
    sel.innerHTML = '<option value="">全部产品</option>'
      + prods.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    if (cur && prods.includes(cur)) sel.value = cur;
  }

  function visibleDrafts() {
    const q = ($('fbSearch') ? $('fbSearch').value : '').trim().toLowerCase();
    const pf = $('fbFilter') ? $('fbFilter').value : '';
    return FB.drafts.filter((d) => {
      const hay = [d.product, d.productName, d.date, d.dateLabel, d.filename, d.title, d.id]
        .filter(Boolean).join(' ').toLowerCase();
      return (!q || hay.includes(q)) && (!pf || productLabel(d) === pf);
    });
  }

  function renderList() {
    const host = $('fbList');
    if (!host) return;
    const list = visibleDrafts();
    const empty = $('fbEmpty');
    if (empty) {
      empty.style.display = list.length ? 'none' : 'block';
      empty.textContent = FB.drafts.length
        ? '没有匹配的底稿，换个关键词试试'
        : '还没有底稿。点「导入底稿」上传 .docx，系统会按文段归档并按产品、时间归类。';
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
        <div class="tpl-card${FB.sel === d.id ? ' is-sel' : ''}" data-fb="${esc(d.id)}">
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

    host.querySelectorAll('[data-fb]').forEach((el) => {
      el.onclick = () => openDraft(el.dataset.fb);
    });
  }

  async function openDraft(id, quiet) {
    try {
      const r = await fetch('/api/firstbuy/' + encodeURIComponent(id));
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      FB.sel = id;
      renderList();
      renderDetail(d.draft, quiet);
    } catch (e) {
      if (quiet) { closeDetail(); return; }
      alert('读取底稿失败：' + String(e.message || e));
    }
  }

  function closeDetail() {
    FB.sel = null;
    const host = $('fbDetail');
    if (host) { host.style.display = 'none'; host.innerHTML = ''; }
  }

  function renderDetail(draft, quiet) {
    const host = $('fbDetail');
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
      if (cornerRe.test(b.text)) return `<div class="fb-corner-h">${esc(b.text)}</div>`;
      return `<p class="fb-txt">${esc(b.text)}</p>`;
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

    host.innerHTML = `
      <div class="tpl-detail-head">
        <div class="tpl-detail-title">
          <b>${esc(draft.title || draft.id)}</b>
          <span class="tpl-id">${esc(draft.id)}</span>
        </div>
        <div class="tpl-detail-acts">
          <button class="btn" id="fbDetailClose">收起</button>
          <button class="btn danger" id="fbDetailDel">删除底稿</button>
        </div>
      </div>
      ${meta}
      ${secHtml}`;

    $('fbDetailClose').onclick = closeDetail;
    $('fbDetailDel').onclick = () => deleteDraft(draft);
    if (!quiet) host.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function deleteDraft(draft) {
    if (!await askConfirm({ title: '删除底稿', message: `确定删除底稿「${draft.title || draft.id}」？仅删除该底稿归档，其他底稿引用的图片不受影响。`, danger: true, confirmText: '删除' })) return;
    try {
      const r = await fetch('/api/firstbuy/' + encodeURIComponent(draft.id), { method: 'DELETE' });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      closeDetail();
      await load();
    } catch (e) {
      alert('删除失败：' + String(e.message || e));
    }
  }

  function renderImages() {
    const host = $('fbImgGrid');
    if (!host) return;
    const empty = $('fbImgEmpty');
    if (empty) empty.style.display = FB.images.length ? 'none' : 'block';
    host.innerHTML = FB.images.map((img) => {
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
      const r = await fetch('/api/firstbuy/image/' + encodeURIComponent(md5), { method: 'DELETE' });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      await load();
    } catch (e) {
      alert('删除失败：' + String(e.message || e));
    }
  }

  function showMode(mode) {
    FB.mode = mode;
    if ($('fbDraftsWrap')) $('fbDraftsWrap').style.display = mode === 'images' ? 'none' : 'block';
    if ($('fbImagesWrap')) $('fbImagesWrap').style.display = mode === 'images' ? 'block' : 'none';
    if ($('btnFbView')) {
      $('btnFbView').textContent = mode === 'images' ? '返回底稿列表' : '图片素材区';
      $('btnFbView').className = 'btn';
    }
    if ($('fbSearch')) $('fbSearch').style.display = mode === 'images' ? 'none' : '';
    if ($('fbFilter')) $('fbFilter').style.display = mode === 'images' ? 'none' : '';
    if ($('btnFbImport')) $('btnFbImport').style.display = mode === 'images' ? 'none' : '';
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
    const hint = $('fbImportHint');
    const btn = $('btnFbParse');
    btn.disabled = true;
    const okList = [], failList = [];
    const candidates = [];
    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      hint.className = 'hint';
      hint.textContent = `正在导入 ${i + 1}/${arr.length}：${f.name} …`;
      try {
        const dataBase64 = await readFileBase64(f);
        const r = await fetch('/api/firstbuy/import', {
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
      try { await window.AssetBridge.forModule('firstbuy', candidates); } catch (_) {}
    }
    btn.disabled = false;
    $('fbImportFile').value = '';
    syncPickName();
    await load();
    showMode('drafts');
    hint.className = 'hint' + (failList.length ? ' err' : '');
    hint.textContent = `导入完成：成功 ${okList.length} 份`
      + (failList.length ? `，失败 ${failList.length} 份\n${failList.join('\n')}` : '')
      + `。当前共 ${FB.drafts.length} 份底稿、${FB.images.length} 张去重图片。`;
  }

  // 自定义文件选择器：同步已选文件名
  function syncPickName() {
    const input = $('fbImportFile');
    const name = $('fbImportName');
    if (!input || !name) return;
    const files = Array.from(input.files || []);
    name.textContent = files.length
      ? (files.length === 1 ? files[0].name : '已选 ' + files.length + ' 份：' + files.map((f) => f.name).join('、'))
      : '未选择任何文件';
    name.classList.toggle('is-set', files.length > 0);
  }

  function wire() {
    if (!$('panel-firstbuy')) return;
    if ($('fbSearch')) $('fbSearch').oninput = renderList;
    if ($('fbFilter')) $('fbFilter').onchange = renderList;
    if ($('fbImportFile')) $('fbImportFile').onchange = syncPickName;
    if ($('btnFbView')) $('btnFbView').onclick = () => showMode(FB.mode === 'images' ? 'drafts' : 'images');
    if ($('btnFbImport')) $('btnFbImport').onclick = () => {
      const box = $('fbImportBox');
      const open = box.style.display === 'none';
      box.style.display = open ? 'block' : 'none';
      if (open) {
        $('fbImportHint').className = 'hint';
        $('fbImportHint').textContent = '选择一份或多份 .docx 底稿';
      }
    };
    if ($('btnFbParse')) $('btnFbParse').onclick = () => importFiles($('fbImportFile').files);
    if ($('btnFbImportCancel')) $('btnFbImportCancel').onclick = () => {
      $('fbImportBox').style.display = 'none';
      $('fbImportFile').value = '';
      syncPickName();
    };
  }

  FB.load = load;
  FB.wire = wire;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
