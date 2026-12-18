/* 自动操作模块启动桥：懒加载内嵌 iframe，并支持从留存底稿携带 draftId 打开 */
(function () {
  var EMBED_BASE = '/autoop/index.html?embed=1';

  function getFrame() {
    return document.getElementById('autoopFrame');
  }

  /* 确保 iframe 已加载自动操作页面；已有地址（含 draftId）时不重复赋值 */
  function ensureFrame() {
    var f = getFrame();
    if (!f) return null;
    var src = f.getAttribute('src') || '';
    if (!src || src === 'about:blank') f.setAttribute('src', EMBED_BASE);
    return f;
  }

  /* 带 draftId 打开自动操作：每次都刷新 iframe（ts 防缓存），保证读取最新底图 */
  function openDraft(id) {
    var draftId = id == null ? '' : String(id).trim();
    if (!draftId) {
      try { console.warn('AutoOp.openDraft：缺少底稿 id'); } catch (e) { /* noop */ }
      return false;
    }
    var f = ensureFrame();
    if (!f) {
      try { console.warn('AutoOp.openDraft：未找到 #autoopFrame'); } catch (e) { /* noop */ }
      return false;
    }
    f.setAttribute('src', EMBED_BASE + '&draftId=' + encodeURIComponent(draftId) + '&ts=' + Date.now());
    /* switchSystem('autoop') 内部会调用 switchView('autoop')，避免重复触发 */
    if (typeof window.switchSystem === 'function') window.switchSystem('autoop');
    else if (typeof window.switchView === 'function') window.switchView('autoop');
    return true;
  }

  window.AutoOp = { openDraft: openDraft, ensureFrame: ensureFrame };
})();
