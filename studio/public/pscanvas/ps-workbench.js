/* PS 画布工作台首页：浅色项目列表 → 点击项目进入深色画布编辑器
 * 依赖：window.PSApp（ps-app.js，先加载）；与现有 project API 通信。 */
(function () {
  if (window.PSWorkbench) return;

  const $ = (id) => document.getElementById(id);
  const Ap = window.PSApp || null;
  const S = Ap ? Ap.S : null;

  let root = null;
  let inited = false;
  let projects = [];
  let loading = false;
  let loadedOnce = false;
  let loadErr = '';
  let keyword = '';
  let view = 'grid';
  let sort = 'recent';
  let busyKind = '';
  let creating = false;
  let modal = null;
  let modalTrigger = null;
  let toastTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function errMsg(e) { return String((e && e.message) || e || '未知错误'); }

  async function api(url, opts) {
    const res = await fetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || ('请求失败（HTTP ' + res.status + '）'));
    }
    return data;
  }

  /* ---------------- 时间 ---------------- */
  function tsOf(s) {
    if (!s) return 0;
    const t = new Date(String(s).replace(' ', 'T')).getTime();
    return isFinite(t) ? t : 0;
  }
  function relTime(s) {
    if (!s) return '';
    const t = tsOf(s);
    if (!t) return String(s);
    const d = Date.now() - t;
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
    if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
    if (d < 7 * 86400000) return Math.floor(d / 86400000) + ' 天前';
    const dt = new Date(t);
    const p = (n) => (n < 10 ? '0' : '') + n;
    return (dt.getMonth() + 1) + '月' + dt.getDate() + '日 ' + p(dt.getHours()) + ':' + p(dt.getMinutes());
  }
  function metaSize(p) {
    const w = Number(p && p.width) || 0;
    const h = Number(p && p.height) || 0;
    return w + ' × ' + h;
  }
  function sortList(list) {
    const arr = list.slice();
    if (sort === 'name') {
      arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }));
    } else {
      arr.sort((a, b) => tsOf(b.updatedAt) - tsOf(a.updatedAt));
    }
    return arr;
  }
  function findProject(id) {
    for (let i = 0; i < projects.length; i++) {
      if (String(projects[i].id) === String(id)) return projects[i];
    }
    return null;
  }

  /* ---------------- 轻提示 ---------------- */
  function wbToast(text, isErr) {
    const el = $('wbToast');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('err', !!isErr);
    el.classList.add('on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.classList.remove('on'); }, isErr ? 3600 : 2200);
  }

  /* ---------------- 忙碌层 ---------------- */
  function showBusy(kind, text) {
    busyKind = kind || 'open';
    const ov = $('wbBusy');
    const tx = $('wbBusyText');
    if (tx) tx.textContent = text || '正在加载…';
    if (ov) ov.classList.add('on');
  }
  function setBusyText(text) {
    if (!text) return;
    const tx = $('wbBusyText');
    if (tx) tx.textContent = text;
  }
  function hideBusy() {
    busyKind = '';
    const ov = $('wbBusy');
    if (ov) ov.classList.remove('on');
  }

  /* ---------------- DOM ---------------- */
  const SVGS = {
    search: '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M13.2 13.2 17 17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    frame: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 15l4.5-4 4 3.5L15 11l6 5"/><circle cx="9" cy="9" r="1.4" fill="currentColor" stroke="none"/></svg>',
    emptySearch: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
    warn: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l9 16H3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none"/></svg>'
  };

  function ensureDom() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'psWb';
    root.className = 'ps-wb';
    root.hidden = true;
    root.innerHTML = [
      '<div class="ps-wb-inner">',
      '  <div class="ps-wb-head">',
      '    <div class="ps-wb-title"><b>PS 画布工作台</b><span>点开即编辑，改完自动存回；想留底稿就「复制一份」</span></div>',
      '    <div class="ps-wb-head-actions">',
      '      <div class="ps-wb-search">' + SVGS.search + '<input id="wbSearch" type="search" placeholder="搜索画布名称" autocomplete="off" spellcheck="false" aria-label="搜索画布名称"></div>',
      '      <button type="button" class="ps-wb-btn" data-act="import" id="wbImportPsd">导入 PSD</button>',
      '      <button type="button" class="ps-wb-btn primary" data-act="new" id="wbNew">＋ 新建画布</button>',
      '    </div>',
      '  </div>',
      '  <div class="ps-wb-body">',
      '    <div class="ps-wb-state" id="wbState" hidden></div>',
      '    <section class="ps-wb-sec" id="wbRecentSec" hidden>',
      '      <div class="ps-wb-sec-head"><b>继续编辑</b><span class="ps-wb-sub" id="wbRecentSub"></span><span class="ps-wb-spacer"></span><button type="button" class="ps-wb-more" data-act="recent-all">全部 →</button></div>',
      '      <div class="ps-wb-recent" id="wbRecent"></div>',
      '    </section>',
      '    <section class="ps-wb-sec" id="wbAllSec" hidden>',
      '      <div class="ps-wb-sec-head"><b>全部画布</b><span class="ps-wb-sub" id="wbAllSub"></span><span class="ps-wb-spacer"></span>',
      '        <div class="ps-wb-seg" id="wbViewSeg" role="tablist" aria-label="视图切换">',
      '          <button type="button" data-act="view" data-view="grid" class="is-on" role="tab" aria-selected="true">网格</button>',
      '          <button type="button" data-act="view" data-view="list" role="tab" aria-selected="false">列表</button>',
      '        </div>',
      '        <select class="ps-wb-sort" id="wbSort" aria-label="排序方式"><option value="recent">最近修改</option><option value="name">按名称</option></select>',
      '      </div>',
      '      <div class="ps-wb-grid" id="wbGrid"></div>',
      '      <div class="ps-wb-table" id="wbList" hidden></div>',
      '    </section>',
      '  </div>',
      '</div>',
      '<div class="ps-wb-busy" id="wbBusy" role="status" aria-live="polite"><span class="ps-wb-spin" aria-hidden="true"></span><span id="wbBusyText">正在加载…</span></div>',
      '<div class="ps-wb-modal" id="wbModal" hidden>',
      '  <div class="ps-wb-dlg" role="dialog" aria-modal="true" aria-labelledby="wbDlgTitle">',
      '    <div class="ps-wb-dlg-head"><b id="wbDlgTitle"></b><button type="button" class="ps-wb-x" data-dlg="cancel" aria-label="关闭">×</button></div>',
      '    <div class="ps-wb-dlg-body" id="wbDlgBody"></div>',
      '    <div class="ps-wb-dlg-foot" id="wbDlgFoot"></div>',
      '  </div>',
      '</div>',
      '<div class="ps-wb-toast" id="wbToast" role="status"></div>'
    ].join('\n');
    document.body.appendChild(root);
    root.addEventListener('click', onRootClick);
    root.addEventListener('input', onRootInput);
    root.addEventListener('search', onRootInput);
    root.addEventListener('change', onRootChange);
    root.addEventListener('keydown', onRootKey);
    return root;
  }

  /* ---------------- 卡片 / 状态模板 ---------------- */
  function coverHtml(p) {
    if (p && p.thumb) {
      return '<img src="' + esc(p.thumb) + '" alt="" loading="lazy" draggable="false">';
    }
    return '<span class="ps-wb-ph">还没有缩略图</span>';
  }
  function demoBadge(p) {
    return p && p.demo ? '<span class="ps-wb-demo">示例</span>' : '';
  }
  function recentCardHtml(p) {
    const id = esc(p.id);
    const name = esc(p.name || '未命名画布');
    return '<div class="ps-wb-rowcard" data-pid="' + id + '">' +
      '<div class="ps-wb-rowcover" data-open="' + id + '" role="button" tabindex="0" aria-label="打开 ' + name + '">' + coverHtml(p) + '</div>' +
      '<div class="ps-wb-rowbody">' +
        '<div class="ps-wb-rowname" data-open="' + id + '" role="button" tabindex="0" title="' + name + '"><span class="ps-wb-ell">' + name + '</span>' + demoBadge(p) + '</div>' +
        '<div class="ps-wb-rowmeta" title="' + esc('更新时间：' + (p.updatedAt || '')) + '">' + metaSize(p) + ' · 更新于 ' + esc(relTime(p.updatedAt)) + '</div>' +
      '</div>' +
      '<button type="button" class="ps-wb-btn primary sm ps-wb-rowgo" data-act="open">继续</button>' +
    '</div>';
  }
  function gridCardHtml(p) {
    const id = esc(p.id);
    const name = esc(p.name || '未命名画布');
    return '<article class="ps-wb-card" data-pid="' + id + '">' +
      '<div class="ps-wb-cover" data-open="' + id + '" role="button" tabindex="0" aria-label="打开 ' + name + '">' + coverHtml(p) + '<span class="ps-wb-covergo">打开编辑</span></div>' +
      '<div class="ps-wb-cardbody">' +
        '<div class="ps-wb-cardnamerow"><button type="button" class="ps-wb-cardname" data-open="' + id + '" title="' + name + '">' + name + '</button>' + demoBadge(p) + '</div>' +
        '<div class="ps-wb-cardmeta" title="' + esc('更新时间：' + (p.updatedAt || '')) + '">' + metaSize(p) + ' · 更新于 ' + esc(relTime(p.updatedAt)) + '</div>' +
        '<div class="ps-wb-cardacts">' +
          '<button type="button" class="ps-wb-act primary" data-act="open">打开</button>' +
          '<button type="button" class="ps-wb-act" data-act="rename">重命名</button>' +
          '<button type="button" class="ps-wb-act" data-act="dup">复制</button>' +
          (p.demo ? '' : '<button type="button" class="ps-wb-act danger" data-act="del">删除</button>') +
        '</div>' +
      '</div>' +
    '</article>';
  }
  function listHtml(items) {
    const rows = items.map(function (p) {
      const id = esc(p.id);
      const name = esc(p.name || '未命名画布');
      const thumb = p.thumb
        ? '<img src="' + esc(p.thumb) + '" alt="" loading="lazy" draggable="false">'
        : '<span class="ps-wb-ph sm">无缩略图</span>';
      return '<div class="ps-wb-tr" data-pid="' + id + '">' +
        '<div class="ps-wb-td-main"><div class="ps-wb-lthumb" data-open="' + id + '" role="button" tabindex="0" aria-label="打开 ' + name + '">' + thumb + '</div>' +
          '<button type="button" class="ps-wb-lname" data-open="' + id + '" title="' + name + '">' + name + '</button>' + demoBadge(p) + '</div>' +
        '<div class="ps-wb-td-size">' + metaSize(p) + '</div>' +
        '<div class="ps-wb-td-time" title="' + esc('更新时间：' + (p.updatedAt || '')) + '">' + esc(relTime(p.updatedAt)) + '</div>' +
        '<div class="ps-wb-td-acts">' +
          '<button type="button" class="ps-wb-link primary" data-act="open">打开</button>' +
          '<button type="button" class="ps-wb-link" data-act="rename">重命名</button>' +
          '<button type="button" class="ps-wb-link" data-act="dup">复制</button>' +
          (p.demo ? '' : '<button type="button" class="ps-wb-link danger" data-act="del">删除</button>') +
        '</div>' +
      '</div>';
    }).join('');
    return '<div class="ps-wb-thead">' +
        '<div class="ps-wb-th-main">画布</div>' +
        '<div class="ps-wb-th-size">尺寸</div>' +
        '<div class="ps-wb-th-time">更新时间</div>' +
        '<div class="ps-wb-th-acts">操作</div>' +
      '</div>' + rows;
  }
  function skeletonHtml() {
    let cards = '';
    for (let i = 0; i < 6; i++) cards += '<div class="ps-wb-skel"></div>';
    return '<div class="ps-wb-skeltip">正在加载画布…</div><div class="ps-wb-skelgrid">' + cards + '</div>';
  }
  function errorHtml(msg) {
    return '<div class="ps-wb-statecard">' +
      '<div class="ps-wb-stateico warn">' + SVGS.warn + '</div>' +
      '<div class="ps-wb-statetitle">画布列表加载失败</div>' +
      '<div class="ps-wb-statenote">' + esc(msg || '网络异常，请稍后重试') + '</div>' +
      '<div class="ps-wb-stateacts"><button type="button" class="ps-wb-btn primary" data-act="retry">重试</button></div>' +
    '</div>';
  }
  function emptyHtml() {
    return '<div class="ps-wb-statecard">' +
      '<div class="ps-wb-stateico">' + SVGS.frame + '</div>' +
      '<div class="ps-wb-statetitle">还没有画布</div>' +
      '<div class="ps-wb-statenote">点「新建画布」开始设计，或导入已有的 PSD 文件保留原稿继续编辑。</div>' +
      '<div class="ps-wb-stateacts">' +
        '<button type="button" class="ps-wb-btn primary" data-act="new">＋ 新建画布</button>' +
        '<button type="button" class="ps-wb-btn" data-act="import">导入 PSD</button>' +
      '</div>' +
    '</div>';
  }
  function searchEmptyHtml(kw) {
    return '<div class="ps-wb-statecard">' +
      '<div class="ps-wb-stateico">' + SVGS.emptySearch + '</div>' +
      '<div class="ps-wb-statetitle">没有找到匹配「' + esc(kw) + '」的画布</div>' +
      '<div class="ps-wb-statenote">换个关键词试试，或清除搜索查看全部 ' + projects.length + ' 幅画布。</div>' +
      '<div class="ps-wb-stateacts"><button type="button" class="ps-wb-btn" data-act="clear-search">清除搜索</button></div>' +
    '</div>';
  }

  /* ---------------- 渲染 ---------------- */
  function renderBody() {
    if (!root) return;
    const stateEl = $('wbState');
    const recentSec = $('wbRecentSec');
    const allSec = $('wbAllSec');
    if (!stateEl || !recentSec || !allSec) return;

    if (loading && !loadedOnce) {
      stateEl.hidden = false; stateEl.innerHTML = skeletonHtml();
      recentSec.hidden = true; allSec.hidden = true;
      return;
    }
    if (!loadedOnce) {
      if (loadErr) {
        stateEl.hidden = false; stateEl.innerHTML = errorHtml(loadErr);
      } else {
        stateEl.hidden = false; stateEl.innerHTML = skeletonHtml();
      }
      recentSec.hidden = true; allSec.hidden = true;
      return;
    }

    const all = projects.slice();
    if (!all.length) {
      stateEl.hidden = false; stateEl.innerHTML = emptyHtml();
      recentSec.hidden = true; allSec.hidden = true;
      return;
    }

    const kw = keyword.trim();
    const kwLow = kw.toLowerCase();
    const filtered = kwLow ? all.filter((p) => String(p.name || '').toLowerCase().indexOf(kwLow) >= 0) : all;
    if (kw && !filtered.length) {
      stateEl.hidden = false; stateEl.innerHTML = searchEmptyHtml(kw);
      recentSec.hidden = true; allSec.hidden = true;
      return;
    }

    stateEl.hidden = true; stateEl.innerHTML = '';

    if (!kw) {
      const recent = all.slice().sort((a, b) => tsOf(b.updatedAt) - tsOf(a.updatedAt)).slice(0, 4);
      recentSec.hidden = false;
      $('wbRecentSub').textContent = '最近改动的 ' + recent.length + ' 幅';
      $('wbRecent').innerHTML = recent.map(recentCardHtml).join('');
    } else {
      recentSec.hidden = true;
      $('wbRecent').innerHTML = '';
    }

    allSec.hidden = false;
    const list = sortList(filtered);
    $('wbAllSub').textContent = kw ? ('找到 ' + list.length + ' 幅 / 共 ' + all.length + ' 幅') : ('共 ' + all.length + ' 幅');
    $('wbGrid').hidden = view !== 'grid';
    $('wbList').hidden = view !== 'list';
    const segBtns = root.querySelectorAll('#wbViewSeg [data-view]');
    for (let i = 0; i < segBtns.length; i++) {
      const on = segBtns[i].getAttribute('data-view') === view;
      segBtns[i].classList.toggle('is-on', on);
      segBtns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    const sel = $('wbSort');
    if (sel && sel.value !== sort) sel.value = sort;
    $('wbGrid').innerHTML = list.map(gridCardHtml).join('');
    $('wbList').innerHTML = listHtml(list);
  }

  function render() {
    ensureDom();
    const inp = $('wbSearch');
    if (inp && document.activeElement !== inp && inp.value !== keyword) inp.value = keyword;
    renderBody();
  }

  async function refresh(silent) {
    if (loading) return;
    loading = true;
    if (!silent || !loadedOnce) { loadErr = ''; render(); }
    try {
      const data = await api('/api/pscanvas/projects');
      projects = Array.isArray(data.list) ? data.list.slice() : [];
      loadedOnce = true;
      loadErr = '';
    } catch (e) {
      const msg = errMsg(e);
      if (!loadedOnce) loadErr = msg;
      else wbToast('刷新列表失败：' + msg, true);
    } finally {
      loading = false;
      render();
    }
  }

  function setKeyword(v) {
    keyword = v || '';
    const inp = $('wbSearch');
    if (inp && inp.value !== keyword) inp.value = keyword;
    renderBody();
  }

  function scrollToAll() {
    const sec = $('wbAllSec');
    if (sec && !sec.hidden && typeof sec.scrollIntoView === 'function') {
      sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /* ---------------- 弹窗（重命名 / 删除） ---------------- */
  function openModalUi() {
    const m = $('wbModal');
    if (m) m.hidden = false;
  }
  function closeModal() {
    const m = $('wbModal');
    if (m) m.hidden = true;
    const b = $('wbDlgBody'); if (b) b.innerHTML = '';
    const f = $('wbDlgFoot'); if (f) f.innerHTML = '';
    modal = null;
    if (modalTrigger && modalTrigger.isConnected && typeof modalTrigger.focus === 'function') {
      try { modalTrigger.focus(); } catch (e) { /* ignore */ }
    }
    modalTrigger = null;
  }
  function openRenameModal(id, trigger) {
    const p = findProject(id);
    if (!p) return;
    modal = { type: 'rename', id: p.id, name: p.name || '' };
    modalTrigger = trigger || null;
    $('wbDlgTitle').textContent = '重命名画布';
    $('wbDlgBody').innerHTML =
      '<input type="text" class="ps-wb-input" id="wbDlgInput" maxlength="60" autocomplete="off" spellcheck="false" placeholder="输入画布名称" value="' + esc(p.name || '') + '">' +
      '<div class="ps-wb-dlg-err" id="wbDlgErr" role="alert"></div>' +
      '<div class="ps-wb-dlg-note">名称最多 60 个字，留空无效。</div>';
    $('wbDlgFoot').innerHTML =
      '<button type="button" class="ps-wb-btn" data-dlg="cancel">取消</button>' +
      '<button type="button" class="ps-wb-btn primary" data-dlg="ok" id="wbDlgOk">保存</button>';
    openModalUi();
    const inp = $('wbDlgInput');
    if (inp) { inp.focus(); inp.select(); }
  }
  function openDeleteModal(id, trigger) {
    const p = findProject(id);
    if (!p) return;
    modal = { type: 'delete', id: p.id, name: p.name || '' };
    modalTrigger = trigger || null;
    $('wbDlgTitle').textContent = '删除画布';
    $('wbDlgBody').innerHTML =
      '<p class="ps-wb-dlg-text">确定删除画布「<b>' + esc(p.name || '未命名画布') + '</b>」吗？</p>' +
      '<p class="ps-wb-dlg-note">删除后不可恢复，画布文件与缩略图会一并移除。</p>' +
      '<div class="ps-wb-dlg-err" id="wbDlgErr" role="alert"></div>';
    $('wbDlgFoot').innerHTML =
      '<button type="button" class="ps-wb-btn" data-dlg="cancel">取消</button>' +
      '<button type="button" class="ps-wb-btn danger" data-dlg="ok" id="wbDlgOk">确认删除</button>';
    openModalUi();
    const ok = $('wbDlgOk');
    if (ok) ok.focus();
  }

  async function confirmModal() {
    if (!modal) return;
    const m = modal;
    if (m.type === 'rename') {
      const inp = $('wbDlgInput');
      const errEl = $('wbDlgErr');
      const val = String(inp ? inp.value : '').trim();
      if (!val) {
        if (errEl) errEl.textContent = '请输入画布名称';
        if (inp) inp.focus();
        return;
      }
      if (val.length > 60) {
        if (errEl) errEl.textContent = '名称不能超过 60 个字（当前 ' + val.length + ' 个字）';
        if (inp) inp.focus();
        return;
      }
      if (val === (m.name || '')) { closeModal(); return; }
      const okBtn = $('wbDlgOk');
      if (okBtn) { okBtn.disabled = true; okBtn.textContent = '保存中…'; }
      try {
        await api('/api/pscanvas/projects/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: m.id, name: val })
        });
        if (S && String(S.projectId) === String(m.id)) {
          S.name = val;
          const dn = $('docName');
          if (dn) dn.value = val;
        }
        closeModal();
        wbToast('已重命名');
        await refresh(true);
      } catch (e) {
        if (errEl) errEl.textContent = '重命名失败：' + errMsg(e);
        if (okBtn) { okBtn.disabled = false; okBtn.textContent = '保存'; }
      }
      return;
    }
    if (m.type === 'delete') {
      const okBtn = $('wbDlgOk');
      const errEl = $('wbDlgErr');
      if (okBtn) { okBtn.disabled = true; okBtn.textContent = '删除中…'; }
      try {
        await api('/api/pscanvas/projects/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: m.id })
        });
        // 若删除的是编辑器当前项目：清空 projectId 并保持 dirty=false，避免后续自动保存把已删项目重建
        if (S && String(S.projectId) === String(m.id)) {
          S.projectId = null;
          S.dirty = false;
          S.name = '未命名画布';
          S.demo = false;
          S.fx = null;
          S.fxLoading = false;
          S.selectedId = null;
          const dn = $('docName');
          if (dn) dn.value = S.name;
          try {
            if (localStorage.getItem('pscanvas.lastId') === String(m.id)) localStorage.removeItem('pscanvas.lastId');
          } catch (e) { /* ignore */ }
        }
        closeModal();
        wbToast('已删除画布');
        await refresh(true);
      } catch (e) {
        if (errEl) errEl.textContent = '删除失败：' + errMsg(e);
        if (okBtn) { okBtn.disabled = false; okBtn.textContent = '确认删除'; }
      }
    }
  }

  /* ---------------- 项目操作 ---------------- */
  async function openProject(id) {
    if (!id || busyKind || creating) return;
    if (!Ap || typeof Ap.loadProject !== 'function') {
      wbToast('画布编辑器未就绪，请刷新页面重试', true);
      return;
    }
    showBusy('open', '正在加载画布…');
    try {
      const ok = await Ap.loadProject(id);
      if (!ok) { hideBusy(); } // 失败提示由 loadProject 的 toast 给出，留在工作台
    } catch (e) {
      hideBusy();
      wbToast('打开画布失败：' + errMsg(e), true);
    }
  }

  async function createNew() {
    if (creating || busyKind) return;
    if (!Ap || typeof Ap.loadProject !== 'function') {
      wbToast('画布编辑器未就绪，请刷新页面重试', true);
      return;
    }
    creating = true;
    const btn = $('wbNew');
    if (btn) btn.disabled = true;
    showBusy('new', '正在新建画布…');
    try {
      const now = new Date();
      const p2 = (n) => (n < 10 ? '0' : '') + n;
      const name = '未命名画布 ' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()) + ' ' + p2(now.getHours()) + ':' + p2(now.getMinutes());
      const data = await api('/api/pscanvas/project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, doc: { version: 1, width: 1080, height: 1440, bg: '#ffffff', fidelity: null, layers: [] } })
      });
      const id = data && data.project && data.project.id;
      if (!id) throw new Error('未返回新画布 ID');
      const ok = await Ap.loadProject(id); // 成功后 loadProject 内自动 enterCanvas
      if (!ok) { hideBusy(); await refresh(true); }
    } catch (e) {
      hideBusy();
      wbToast('新建失败：' + errMsg(e), true);
      await refresh(true);
    } finally {
      creating = false;
      const b = $('wbNew');
      if (b) b.disabled = false;
    }
  }

  function importPsd() {
    if (busyKind || creating) return;
    const input = $('psdFileInput');
    if (!input) { wbToast('导入入口未就绪，请刷新页面重试', true); return; }
    const trigger = $('projPsd');
    if (trigger) trigger.click();
    else input.click();
  }

  async function duplicateProject(id, trigger) {
    if (busyKind || !id) return;
    if (trigger) trigger.disabled = true;
    try {
      await api('/api/pscanvas/projects/duplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id })
      });
      wbToast('已复制画布');
      await refresh(true);
    } catch (e) {
      wbToast('复制失败：' + errMsg(e), true);
      if (trigger && trigger.isConnected) trigger.disabled = false;
    }
  }

  /* ---------------- 事件 ---------------- */
  function onRootClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;

    const dlgBtn = t.closest('[data-dlg]');
    if (dlgBtn) {
      e.preventDefault();
      e.stopPropagation();
      if (dlgBtn.getAttribute('data-dlg') === 'ok') confirmModal();
      else closeModal();
      return;
    }
    if (modal && t.id === 'wbModal') { closeModal(); return; }

    const actBtn = t.closest('[data-act]');
    if (actBtn) {
      const act = actBtn.getAttribute('data-act');
      const card = actBtn.closest('[data-pid]');
      const id = card ? card.getAttribute('data-pid') : '';
      if (act === 'new') { e.preventDefault(); createNew(); return; }
      if (act === 'import') { e.preventDefault(); importPsd(); return; }
      if (act === 'retry') { e.preventDefault(); loadedOnce = false; refresh(false); return; }
      if (act === 'clear-search') { e.preventDefault(); setKeyword(''); return; }
      if (act === 'recent-all') { e.preventDefault(); scrollToAll(); return; }
      if (act === 'view') {
        const v = actBtn.getAttribute('data-view');
        if (v === 'grid' || v === 'list') { if (v !== view) { view = v; renderBody(); } }
        return;
      }
      // 卡片内操作按钮：阻止冒泡，避免误触打开画布
      if (act === 'open') { e.preventDefault(); e.stopPropagation(); openProject(id); return; }
      if (act === 'rename') { e.preventDefault(); e.stopPropagation(); openRenameModal(id, actBtn); return; }
      if (act === 'dup') { e.preventDefault(); e.stopPropagation(); duplicateProject(id, actBtn); return; }
      if (act === 'del') { e.preventDefault(); e.stopPropagation(); openDeleteModal(id, actBtn); return; }
      return;
    }

    const openEl = t.closest('[data-open]');
    if (openEl) {
      e.preventDefault();
      const card = openEl.closest('[data-pid]');
      const id = openEl.getAttribute('data-open') || (card && card.getAttribute('data-pid'));
      if (id) openProject(id);
    }
  }

  function onRootInput(e) {
    if (e.target && e.target.id === 'wbSearch') {
      keyword = e.target.value || '';
      renderBody();
    }
  }

  function onRootChange(e) {
    if (e.target && e.target.id === 'wbSort') {
      sort = e.target.value === 'name' ? 'name' : 'recent';
      renderBody();
    }
  }

  function onRootKey(e) {
    if (modal) {
      if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
      if (e.key === 'Enter' && e.target && e.target.id === 'wbDlgInput') { e.preventDefault(); confirmModal(); return; }
    }
    if (e.key === 'Enter' || e.key === ' ') {
      const t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-open') && t.tagName !== 'BUTTON') {
        e.preventDefault();
        const card = t.closest('[data-pid]');
        const id = t.getAttribute('data-open') || (card && card.getAttribute('data-pid'));
        if (id) openProject(id);
      }
    }
  }

  /* ---------------- 编辑器布局刷新（从 display:none 恢复后） ---------------- */
  function layoutEditor() {
    if (!Ap) return;
    try {
      if (typeof Ap.preloadDocImages === 'function') Ap.preloadDocImages();
      if (typeof Ap.rebuildAll === 'function') Ap.rebuildAll();
      if (typeof Ap.fitZoom === 'function') Ap.fitZoom();
      if (typeof Ap.render === 'function') Ap.render();
      if (typeof Ap.scheduleRender === 'function') Ap.scheduleRender();
      const ss = $('saveState');
      if (ss && S && !S.dirty) { ss.textContent = '已保存'; ss.classList.remove('err'); }
    } catch (e) {
      console.warn('[ps-workbench] layout', e);
    }
  }

  /* ---------------- 进入 / 返回 ---------------- */
  function enterCanvas() {
    ensureDom();
    closeModal();
    hideBusy();
    keyword = '';
    const inp = $('wbSearch');
    if (inp) inp.value = '';
    document.body.classList.remove('ps-mode-home');
    root.hidden = true;
    layoutEditor();
    try {
      requestAnimationFrame(() => {
        if (document.body.classList.contains('ps-mode-home')) return;
        try {
          if (Ap && typeof Ap.fitZoom === 'function') Ap.fitZoom();
          if (Ap && typeof Ap.render === 'function') Ap.render();
        } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  }

  function showHome() {
    ensureDom();
    closeModal();
    hideBusy();
    // 让编辑器内联编辑等先失焦收尾（blur 会走既有提交逻辑），避免状态残留
    try {
      const ae = document.activeElement;
      if (ae && ae !== document.body && typeof ae.blur === 'function' && !root.contains(ae)) ae.blur();
    } catch (e) { /* ignore */ }
    try {
      document.querySelectorAll('.ps-modal.on').forEach((m) => m.classList.remove('on'));
    } catch (e) { /* ignore */ }
    keyword = '';
    const inp = $('wbSearch');
    if (inp) inp.value = '';
    document.body.classList.add('ps-mode-home');
    root.hidden = false;
    render();
    refresh(loadedOnce);
    try { root.scrollTop = 0; } catch (e) { /* ignore */ }
  }

  let leaving = false;
  async function backToHome() {
    if (leaving) return;
    if (!Ap || !S) { showHome(); return; }
    if (S.saving) { Ap.toast('正在保存，请稍候…'); return; }
    leaving = true;
    try {
      if (S.dirty) {
        try { await Ap.save(true); } catch (e) { /* save 内部已消化异常 */ }
        if (S.dirty) {
          // 保存失败：留在画布态并显式提示，不静默丢改动
          Ap.toast('保存失败，仍停留在画布；请检查网络后重试');
          return;
        }
      }
      showHome();
    } finally {
      leaving = false;
    }
  }

  /* ---------------- PSD 导入（首页态）与 loadingMask 联动 ---------------- */
  function onPsdPicked() {
    if (!document.body.classList.contains('ps-mode-home')) return;
    const inp = $('psdFileInput');
    const f = inp && inp.files && inp.files[0];
    if (!f) return;
    showBusy('import', '正在导入 PSD：' + f.name + '…');
  }

  function watchMask() {
    const mask = $('loadingMask');
    if (!mask || typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => {
      if (!document.body.classList.contains('ps-mode-home') || busyKind !== 'import') return;
      if (mask.style.display === 'none') { hideBusy(); return; }
      const txt = String(mask.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt) setBusyText(txt);
    });
    obs.observe(mask, { attributes: true, attributeFilter: ['style'], childList: true, characterData: true, subtree: true });
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    if (inited) return;
    inited = true;
    ensureDom();
    const back = $('wbBack');
    if (back) back.addEventListener('click', backToHome);
    const psdInput = $('psdFileInput');
    if (psdInput) psdInput.addEventListener('change', onPsdPicked);
    watchMask();
    // 首帧即进入浅色工作台态，避免闪一下深色编辑器；Ap.boot 随后初始化隐藏的空白文档并刷新列表
    document.body.classList.add('ps-mode-home');
    root.hidden = false;
    render();
  }

  window.PSWorkbench = {
    showHome: function () { ensureDom(); showHome(); },

    enterCanvas: enterCanvas,
    refresh: function () { return refresh(true); },
    openProject: openProject,
    isHome: function () { return document.body.classList.contains('ps-mode-home'); }
  };

  init();
})();
