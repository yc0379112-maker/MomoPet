/* 留存「自由搭建」外层控制条
   iframe 内是完整的推产品编辑器，这里只做四件事：
   懒加载 iframe、Word 导入、留存简报风开关、透明底开关。 */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  var frame = $('holdFrame');
  if (!frame) return;

  var fileInput = $('holdWordFile');
  var briefBox = $('holdBrief');
  var clearBox = $('holdTransparent');
  var hintEl = $('holdHint');
  var loading = $('holdLoading');

  function hint(msg, ok) {
    if (!hintEl) return;
    hintEl.textContent = msg || '';
    hintEl.className = 'hold-hint' + (msg ? (ok ? ' ok' : ' bad') : '');
  }

  function bridge() {
    try {
      return frame.contentWindow ? frame.contentWindow.HOLD_BRIDGE : null;
    } catch (e) {
      return null;
    }
  }

  function waitBridge() {
    return new Promise(function (resolve, reject) {
      var n = 0;
      (function tick() {
        var b = bridge();
        if (b && b.ready) { resolve(b); return; }
        n += 1;
        if (n > 240) { reject(new Error('长图工作台加载超时，请刷新页面重试')); return; }
        setTimeout(tick, 250);
      })();
    });
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result || '');
        var i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      fr.onerror = function () { reject(new Error('读取文件失败')); };
      fr.readAsDataURL(file);
    });
  }

  function onWordPick() {
    var file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) { hint('只支持 .docx 文件', false); return; }
    hint('正在解析 ' + file.name + '…', true);
    fileToBase64(file).then(function (b64) {
      return fetch('/api/longimg/docx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataBase64: b64 })
      }).then(function (r) { return r.json(); });
    }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || 'Word 解析失败');
      if (j.warnings && j.warnings.length) hint('解析完成，' + j.warnings.length + ' 处提示已忽略', true);
      else hint('正在生成可编辑长图…', true);
      return waitBridge().then(function (b) { return b.importHtml(j.html, file.name); });
    }).then(function (res) {
      hint('已生成「' + res.floors + ' 个楼层」的底稿，可直接编辑', true);
      if (loading) loading.style.display = 'none';
    }).catch(function (err) {
      hint('导入失败：' + ((err && err.message) || err), false);
    });
  }

  if (fileInput) fileInput.addEventListener('change', onWordPick);

  if (briefBox) {
    briefBox.addEventListener('change', function () {
      var on = briefBox.checked;
      waitBridge().then(function (b) { b.setBrief(on); }).catch(function (e) { hint(e.message, false); });
    });
  }

  if (clearBox) {
    clearBox.addEventListener('change', function () {
      var on = clearBox.checked;
      waitBridge().then(function (b) { b.setTransparent(on); }).catch(function (e) { hint(e.message, false); });
    });
  }

  /* iframe 每次加载完，把两个开关同步成编辑器里记住的状态 */
  frame.addEventListener('load', function () {
    if (loading) loading.style.display = 'none';
    waitBridge().then(function (b) {
      if (briefBox) briefBox.checked = !!b.getBrief();
      if (clearBox) clearBox.checked = !!b.getTransparent();
    }).catch(function () { /* 首屏还没加载完时等下一次 */ });
  });
})();
