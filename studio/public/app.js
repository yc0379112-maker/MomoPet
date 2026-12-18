const $ = (id) => document.getElementById(id);

/* 留存「自由搭建」用 iframe 复用推产品整套编辑环境，首次切到该页签再加载 */
function ensureHoldFrame() {
  const f = $('holdFrame');
  if (!f) return;
  const want = f.getAttribute('data-src') || '/index.html?embed=push&ns=hold';
  if (!f.getAttribute('src')) f.src = want;
}

const state = { doc: null };
window.__state = state;

/* ---------- 视图 / 标签页切换 ---------- */
const VIEW_STATE_KEY = 'li_view_state';

function persistView() {
  /* 以 iframe 嵌入的方式打开（留存「自由搭建」）时，不写父页面的视图记忆 */
  if (window.__EMBED_PUSH__) return;
  try {
    const sysEl = document.querySelector('#topsys button.on');
    const viewEl = document.querySelector('#appnav button.on');
    const tabEl = document.querySelector('#tabs button.on');
    sessionStorage.setItem(VIEW_STATE_KEY, JSON.stringify({
      sys: sysEl ? sysEl.dataset.sys : '',
      view: viewEl ? viewEl.dataset.view : '',
      tab: tabEl ? tabEl.dataset.tab : '',
    }));
  } catch (e) { /* noop */ }
}

function switchTab(name) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('on', p.id === 'panel-' + name));
  if (name === 'long' && window.LI && state.doc) {
    if (LI.docRef !== state.doc) LI.build(state.doc, true);
  }
  if (name === 'hold') ensureHoldFrame();
  persistView();
}

const BIZ_VIEWS = ['chiying', 'firstbuy', 'jielan', 'yidong', 'charts'];
let currentBizView = 'chiying';

function switchView(name) {
  document.querySelectorAll('#appnav button').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.id === 'view-' + name));
  if (BIZ_VIEWS.indexOf(name) >= 0) currentBizView = name;
  if (name === 'chiying' && window.CY && !CY.loaded) CY.load();
  if (name === 'firstbuy' && window.FB && !FB.loaded) FB.load();
  if (name === 'charts' && window.CW && !CW.loaded) CW.load();
  if (name === 'community' && window.CM && !CM.loaded) CM.load();
  if (name === 'datacenter' && window.DC && !DC.loaded) DC.load();
  if (name === 'longmake' && window.PUSH && !PUSH.loaded) PUSH.load();
  if (name === 'push' && window.PUSH && !PUSH.loaded) PUSH.load();
  if (name === 'canvas' && window.CV && typeof CV.fit === 'function') { try { CV.fit(); } catch (e) { /* 拼版画布未就绪时忽略 */ } }
  if (name === 'autoop' && window.AutoOp && typeof AutoOp.ensureFrame === 'function') AutoOp.ensureFrame();
  if (!window.__EMBED_PUSH__ && window.MODULES && MODULES.enter) MODULES.enter(name);
  persistView();
  /* 切页之后再补上云同步挂起的刷新：此时刚离开的页面已经不可见，重绘不会打断操作 */
  if (window.__cloudFlushStale) setTimeout(window.__cloudFlushStale, 60);
}

/* ---------- 顶级板块切换：做持营 / 素材库 / 社区 / 数据中心 / 推产品 ---------- */
function switchSystem(sys) {
  document.querySelectorAll('#topsys button').forEach((b) => b.classList.toggle('on', b.dataset.sys === sys));
  const nav = document.getElementById('appnav');
  const isBiz = sys === 'chiying';
  if (nav) nav.classList.toggle('hide', !isBiz);
  switchView(isBiz ? currentBizView : sys);
}

/* 页面刷新（含云同步自动刷新）后回到原来的板块 / 视图 / 标签页 */
function restoreView() {
  /* 嵌入模式固定进推产品视图，也不读父页面 sessionStorage 里的视图状态 */
  if (window.__EMBED_PUSH__) {
    try { switchSystem('push'); } catch (e) { /* noop */ }
    return;
  }
  let raw = null;
  try { raw = sessionStorage.getItem(VIEW_STATE_KEY); } catch (e) { return; }
  if (!raw) return;
  let s = null;
  try { s = JSON.parse(raw); } catch (e) { return; }
  if (!s) return;
  try {
    if (s.sys) switchSystem(s.sys);
    if (s.sys === 'chiying' && s.view && s.view !== currentBizView) switchView(s.view);
    if (s.tab) switchTab(s.tab);
  } catch (e) { /* noop */ }
}
window.addEventListener('load', restoreView);

document.querySelectorAll('#topsys button').forEach((b) => { b.onclick = () => switchSystem(b.dataset.sys); });
document.querySelectorAll('#appnav button').forEach((b) => { b.onclick = () => switchView(b.dataset.view); });
document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });

/* ---------- 使用指南弹窗 ---------- */
function openGuide(on) {
  const g = $('guide');
  if (!g) return;
  const show = on !== false;
  g.classList.toggle('on', show);
  g.setAttribute('aria-hidden', show ? 'false' : 'true');
}
if ($('btnGuide')) $('btnGuide').onclick = () => openGuide(true);
document.querySelectorAll('[data-guide-close]').forEach((el) => {
  el.onclick = () => { openGuide(false); try { localStorage.setItem('li_guide_seen', '1'); } catch (e) {} };
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openGuide(false); });
if (!window.__EMBED_PUSH__) {
  try { if (!localStorage.getItem('li_guide_seen')) openGuide(true); } catch (e) {}
}

/* ---------- 全站 AI 配置入口（顶栏按钮 + 全局弹窗，任意视图均可打开） ---------- */
(function initAiSettings() {
  const modal = $('modal-ai-settings');
  if (!modal) return;

  let imageModelList = [];
  let textModelList = [];

  function aiToast(msg, type) {
    if (typeof window.__toast === 'function') { window.__toast(msg, type || ''); return; }
    let box = $('ai-toast-box');
    if (!box) { box = document.createElement('div'); box.id = 'ai-toast-box'; box.className = 'ai-toast-box'; document.body.appendChild(box); }
    const el = document.createElement('div');
    el.className = 'ai-toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }

  function renderOptions(select, ids, selected, allowEmpty, emptyLabel) {
    const seen = new Set();
    const opts = [];
    if (allowEmpty) { opts.push(new Option(emptyLabel || '未启用', '')); seen.add(''); }
    const list = ids.slice();
    if (selected && !list.includes(selected)) list.unshift(selected);
    list.forEach((id) => { if (id && !seen.has(id)) { opts.push(new Option(id, id)); seen.add(id); } });
    select.replaceChildren(...opts);
    select.value = selected && seen.has(selected) ? selected : (allowEmpty ? '' : (opts[0] ? opts[0].value : ''));
  }

  function refreshBadge() {
    const dot = $('ai-set-dot');
    if (!dot) return;
    const Api = window.Api;
    if (!Api || typeof Api.getConfig !== 'function') { dot.classList.remove('on'); return; }
    const cfg = Api.getConfig();
    const ready = Boolean(cfg.baseUrl && cfg.apiKey);
    dot.classList.toggle('on', ready);
    const btn = $('btn-ai-settings');
    if (btn) btn.title = ready ? `AI 已连接 · ${cfg.baseUrl} · 图像：${cfg.imageModel}` : '配置 AI 接口（Base URL / API Key / 模型）';
  }

  function openAiSettings() {
    const Api = window.Api;
    if (!Api || typeof Api.getConfig !== 'function') { aiToast('AI 模块尚未加载', 'error'); return; }
    const cfg = Api.getConfig();
    $('ai-base').value = cfg.baseUrl || '';
    $('ai-key').value = cfg.apiKey || '';
    imageModelList = cfg.imageModel ? [cfg.imageModel] : [];
    renderOptions($('ai-image-model'), imageModelList, cfg.imageModel, false);
    $('ai-image-model-search').value = '';

    const tcfg = Api.getTextConfig();
    $('ai-text-base').value = localStorage.getItem('bgx.textBaseUrl') || '';
    $('ai-text-key').value = localStorage.getItem('bgx.textApiKey') || '';
    textModelList = tcfg.textModel ? [tcfg.textModel] : [];
    renderOptions($('ai-text-model'), textModelList, tcfg.textModel, true, '未启用 · 跳过 AI');
    $('ai-text-model-search').value = '';

    modal.hidden = false;
    fillWindSettings();
    $('ai-base').focus();
  }

  /* ---------- Wind 数据源（Key / Skill 目录 / 刷新口径 / 多步缓存） ---------- */
  function applyWindCaliber() {
    const mode = ($('ai-wind-caliber-mode') || {}).value || 'latest';
    const anchor = $('ai-wind-caliber-anchor');
    const date = $('ai-wind-caliber-date');
    if (anchor) anchor.hidden = mode !== 'annual';
    if (date) date.hidden = mode !== 'fixed';
  }

  function fillWindSettings() {
    return fetch('/api/settings')
      .then((r) => r.json())
      .then((j) => {
        const s = (j && j.settings) || {};
        const state = $('ai-wind-key-state');
        if (state) {
          state.textContent = s.windMcpKeySet ? '已配置' : '未配置';
          state.className = s.windMcpKeySet ? 'is-ok' : 'is-err';
        }
        if ($('ai-wind-key')) $('ai-wind-key').value = '';
        if ($('ai-wind-url')) {
          $('ai-wind-url').value = s.windMcpUrl || '';
          $('ai-wind-url').placeholder = (j && j.defaultWindUrl) || 'https://mcp.wind.com.cn/vserver_wind_tools/mcp/';
        }
        if ($('ai-wind-dir')) {
          $('ai-wind-dir').value = s.windSkillDir || '';
          $('ai-wind-dir').placeholder = j && j.skillDir ? ('自动探测：' + j.skillDir) : '包含 scripts/cli.mjs 的 wind-mcp-skill 目录';
        }
        const cal = s.windCaliber || {};
        if ($('ai-wind-caliber-mode')) $('ai-wind-caliber-mode').value = cal.mode || 'latest';
        if ($('ai-wind-caliber-anchor')) $('ai-wind-caliber-anchor').value = cal.anchor || '12-31';
        if ($('ai-wind-caliber-date')) $('ai-wind-caliber-date').value = cal.date || '';
        const ttl = s.windCacheTtl == null ? 86400000 : Number(s.windCacheTtl);
        if ($('ai-wind-ttl')) $('ai-wind-ttl').value = ttl > 0 ? String(Math.round(ttl / 360000) / 10) : '0';
        applyWindCaliber();
      })
      .catch(() => {});
  }

  function collectWind() {
    const key = $('ai-wind-key') ? $('ai-wind-key').value.trim() : '';
    const mode = $('ai-wind-caliber-mode') ? $('ai-wind-caliber-mode').value : 'latest';
    const anchor = $('ai-wind-caliber-anchor') ? $('ai-wind-caliber-anchor').value : '12-31';
    const date = $('ai-wind-caliber-date') ? $('ai-wind-caliber-date').value : '';
    const hours = $('ai-wind-ttl') ? Number($('ai-wind-ttl').value) : 24;
    const body = {
      windSkillDir: $('ai-wind-dir') ? $('ai-wind-dir').value.trim() : '',
      windMcpUrl: $('ai-wind-url') ? $('ai-wind-url').value.trim() : '',
      windCaliber: { mode, anchor, date: mode === 'fixed' ? date : '' },
      windCacheTtl: isFinite(hours) && hours >= 0 ? Math.round(hours * 3600000) : 86400000
    };
    if (key) body.windMcpKey = key;
    return body;
  }

  function saveWind(body) {
    return fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then((r) => r.json()).then((j) => {
      if (!j || j.ok === false) throw new Error((j && j.error) || '保存 Wind 配置失败');
      return j;
    });
  }

  function clearWindKey() {
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearWindMcpKey: true })
    }).then((r) => r.json()).then(() => {
      if ($('ai-wind-key')) $('ai-wind-key').value = '';
      const state = $('ai-wind-key-state');
      if (state) { state.textContent = '未配置'; state.className = 'is-err'; }
      aiToast('已清除 Wind Key', 'ok');
    }).catch((e) => aiToast((e && e.message) || String(e), 'error'));
  }

  function testWind() {
    const btn = $('ai-wind-test');
    if (!btn) return;
    btn.disabled = true; btn.textContent = '测试中…';
    saveWind(collectWind())
      .then(() => fetch('/api/wind/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      }).then((r) => r.json().then((j) => ({ ok: r.ok, j }))))
      .then((res) => {
        if (!res.ok || !res.j || res.j.ok === false) throw new Error((res.j && res.j.error) || '连接失败');
        aiToast('Wind 连接正常：' + (res.j.summary || res.j.dir || 'OK'), 'ok');
      })
      .catch((e) => aiToast('Wind 连接失败：' + ((e && e.message) || e), 'error'))
      .then(() => { btn.disabled = false; btn.textContent = '测试连接'; });
  }

  function closeAiSettings() { modal.hidden = true; }

  async function detectImageModels() {
    const Api = window.Api;
    const btn = $('ai-detect-image');
    const baseUrl = $('ai-base').value.trim();
    const apiKey = $('ai-key').value.trim();
    btn.disabled = true; btn.textContent = '刷新中…';
    try {
      const ids = await Api.listModels({ baseUrl, apiKey });
      imageModelList = ids.slice();
      const current = $('ai-image-model').value || Api.DEFAULT_MODEL;
      renderOptions($('ai-image-model'), imageModelList, current, false);
      aiToast(ids.length ? `已刷新 ${ids.length} 个图像模型` : '当前接口未返回模型', ids.length ? 'ok' : 'error');
    } catch (e) { aiToast((e && e.message) || String(e), 'error'); }
    finally { btn.disabled = false; btn.textContent = '刷新模型'; }
  }

  async function detectTextModels() {
    const Api = window.Api;
    const btn = $('ai-detect-text');
    const baseUrl = $('ai-text-base').value.trim() || $('ai-base').value.trim();
    const apiKey = $('ai-text-key').value.trim() || $('ai-key').value.trim();
    btn.disabled = true; btn.textContent = '刷新中…';
    try {
      const ids = await Api.listModels({ baseUrl, apiKey });
      textModelList = ids.slice();
      renderOptions($('ai-text-model'), textModelList, $('ai-text-model').value, true, '未启用 · 跳过 AI');
      aiToast(ids.length ? `已刷新 ${ids.length} 个文本模型，请选择` : '当前接口未返回模型', ids.length ? 'ok' : 'error');
    } catch (e) { aiToast((e && e.message) || String(e), 'error'); }
    finally { btn.disabled = false; btn.textContent = '刷新模型'; }
  }

  async function saveAiSettings() {
    const Api = window.Api;
    const baseUrl = $('ai-base').value.trim();
    const apiKey = $('ai-key').value.trim();
    const hasAi = Boolean(baseUrl || apiKey);
    if (hasAi) {
      if (!Api || typeof Api.saveConfig !== 'function') { aiToast('AI 模块尚未加载', 'error'); return; }
      if (!baseUrl) { aiToast('请填写图像模型 Base URL', 'error'); $('ai-base').focus(); return; }
      if (!apiKey) { aiToast('请填写图像模型 API Key', 'error'); $('ai-key').focus(); return; }
    }
    try {
      if (hasAi) {
        Api.saveConfig({ baseUrl, apiKey, imageModel: $('ai-image-model').value || Api.DEFAULT_MODEL });
        Api.saveTextConfig({ baseUrl: $('ai-text-base').value.trim(), apiKey: $('ai-text-key').value.trim(), textModel: $('ai-text-model').value.trim() });
        refreshBadge();
        window.dispatchEvent(new CustomEvent('ai-config-changed'));
      }
      await saveWind(collectWind());
      closeAiSettings();
      aiToast(hasAi ? 'AI 与 Wind 配置已保存' : 'Wind 配置已保存', 'ok');
      window.dispatchEvent(new CustomEvent('wind-config-changed'));
    } catch (e) { aiToast((e && e.message) || String(e), 'error'); }
  }

  function bindKeyToggle(btnId, inputId) {
    const b = $(btnId);
    const i = $(inputId);
    if (b && i) b.onclick = () => { i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? '显' : '隐'; };
  }

  $('btn-ai-settings').onclick = openAiSettings;
  $('ai-save').onclick = saveAiSettings;
  $('btn-close-ai-settings').onclick = closeAiSettings;
  $('ai-detect-image').onclick = detectImageModels;
  $('ai-detect-text').onclick = detectTextModels;
  bindKeyToggle('ai-toggle-key', 'ai-key');
  bindKeyToggle('ai-toggle-text-key', 'ai-text-key');
  bindKeyToggle('ai-wind-toggle-key', 'ai-wind-key');
  if ($('ai-wind-test')) $('ai-wind-test').onclick = testWind;
  if ($('ai-wind-clear-key')) $('ai-wind-clear-key').onclick = clearWindKey;
  if ($('ai-wind-caliber-mode')) $('ai-wind-caliber-mode').onchange = applyWindCaliber;
  $('ai-image-model-search').oninput = () => {
    const q = $('ai-image-model-search').value.trim().toLowerCase();
    const ids = q ? imageModelList.filter((m) => m.toLowerCase().includes(q)) : imageModelList;
    renderOptions($('ai-image-model'), ids.length ? ids : imageModelList, $('ai-image-model').value, false);
  };
  $('ai-text-model-search').oninput = () => {
    const q = $('ai-text-model-search').value.trim().toLowerCase();
    const ids = q ? textModelList.filter((m) => m.toLowerCase().includes(q)) : textModelList;
    renderOptions($('ai-text-model'), ids, $('ai-text-model').value, true, '未启用 · 跳过 AI');
  };
  modal.addEventListener('click', (e) => { if (e.target === modal) closeAiSettings(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeAiSettings(); });

  window.AISettings = { open: openAiSettings, refreshBadge };
  document.addEventListener('DOMContentLoaded', refreshBadge);
  window.addEventListener('load', refreshBadge);
  refreshBadge();
})();
