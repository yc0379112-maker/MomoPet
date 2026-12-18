// 内嵌浏览器/人工处理期间的真实操作录制脚本（注入页面，通过 CDP binding vflabManualEvent 回传）
// 事件：nav / click / type / select / upload / scroll；密码框不记录值。
function autoopRecorder() {
  if (window.__vflabManualRec && window.__vflabManualRec.on) return true;
  var rec = window.__vflabManualRec = { on: true };
  function send(evt) {
    try {
      evt.ts = Date.now();
      if (typeof window.vflabManualEvent === 'function') window.vflabManualEvent(JSON.stringify(evt));
    } catch (e) {}
  }
  function clean(s, max) { return String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 80); }
  function txtOf(el) { try { return clean((el.innerText || el.textContent || ''), 80); } catch (e) { return ''; } }
  function cssEsc(s) {
    try {
      if (window.CSS && CSS.escape) return CSS.escape(String(s));
      return String(s).replace(/[^a-zA-Z0-9_-]/g, function (c) { return '\\' + c; });
    } catch (e) { return String(s); }
  }
  function simpleSel(el) {
    try {
      if (el.id) return '#' + cssEsc(el.id);
      var tag = (el.tagName || '').toLowerCase();
      var name = el.getAttribute && el.getAttribute('name');
      if (name) return tag + '[name="' + String(name).replace(/"/g, '\\"') + '"]';
      var ph = el.getAttribute && (el.getAttribute('placeholder') || el.getAttribute('data-placeholder'));
      if (ph && (tag === 'input' || tag === 'textarea')) return tag + '[placeholder="' + String(ph).replace(/"/g, '\\"') + '"]';
      var parts = String(el.className || '').trim().split(/\s+/).filter(function (c) {
        return c && !/^(ql-blank|ql-active|ql-focus|active|is-|hover|focus|selected|open)/.test(c) && !/\d{4,}/.test(c);
      });
      for (var i = 0; i < parts.length; i++) {
        try { if (document.querySelectorAll('.' + cssEsc(parts[i])).length === 1) return '.' + cssEsc(parts[i]); } catch (e2) {}
      }
    } catch (e) {}
    return '';
  }
  function cssPath(el) {
    try {
      if (!el || el.nodeType !== 1) return '';
      var parts = [];
      var cur = el;
      for (var depth = 0; cur && cur.nodeType === 1 && depth < 6; depth++) {
        var tag = (cur.tagName || '').toLowerCase();
        if (tag === 'html' || tag === 'body') { parts.unshift(tag); break; }
        if (cur.id) { parts.unshift('#' + cssEsc(cur.id)); break; }
        var sibs = cur.parentElement ? Array.prototype.filter.call(cur.parentElement.children, function (c) { return c.tagName === cur.tagName; }) : [cur];
        var idx = Math.max(1, sibs.indexOf(cur) + 1);
        parts.unshift(tag + (sibs.length > 1 ? ':nth-of-type(' + idx + ')' : ''));
        if (cur.parentElement && cur.parentElement.id) { parts.unshift('#' + cssEsc(cur.parentElement.id)); break; }
        cur = cur.parentElement;
      }
      var sel = parts.join(' > ').replace(/^html > /, '').replace(/^body > /, '');
      if (!sel) return '';
      try { if (document.querySelectorAll(sel).length >= 1) return sel; } catch (e2) {}
    } catch (e3) {}
    return '';
  }
  function selOf(el) { return simpleSel(el) || cssPath(el); }
  function labelText(labelEl, control) {
    if (!labelEl) return '';
    try {
      var t = '';
      for (var n = labelEl.firstChild; n; n = n.nextSibling) {
        if (n === control) continue;
        if (n.nodeType === 3) t += ' ' + n.nodeValue;
        else if (n.nodeType === 1) {
          var tg = (n.tagName || '').toLowerCase();
          if (tg === 'select' || tg === 'input' || tg === 'textarea') continue;
          if (control && n.contains && n.contains(control)) continue;
          t += ' ' + (n.innerText || n.textContent || '');
        }
      }
      t = clean(t, 60);
      if (t) return t;
    } catch (e) {}
    return control ? '' : txtOf(labelEl).slice(0, 60);
  }
  function labelOf(el) {
    if (!el) return '';
    try { var aria = el.getAttribute('aria-label'); if (aria) return clean(aria, 60); } catch (e) {}
    try { if (el.labels && el.labels.length) { var lt = labelText(el.labels[0], el); if (lt) return lt; } } catch (e2) {}
    try {
      var lbid = el.getAttribute('aria-labelledby');
      if (lbid) {
        var out = lbid.split(/\s+/).map(function (id) { var n = document.getElementById(id); return n ? txtOf(n) : ''; }).filter(Boolean).join(' ');
        if (out) return out.slice(0, 60);
      }
    } catch (e3) {}
    try {
      var box = el.closest ? el.closest('.ant-form-item,.el-form-item,.form-item,.field,.form-group,.field-wrap,.form-line') : null;
      if (!box && el.parentElement && el.parentElement.children.length <= 4) box = el.parentElement;
      if (box && box !== el && box.tagName !== 'LABEL') {
        var cands = box.querySelectorAll('label,.ant-form-item-label,.el-form-item__label,.label,.form-label,.field-label,[class*="label"]');
        for (var i = 0; i < cands.length; i++) {
          var c = cands[i];
          if (c === el || c.contains(el) || el.contains(c)) continue;
          if (c.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
            var t = c.tagName === 'LABEL' ? labelText(c, el) : txtOf(c);
            if (t && t.length <= 40) return t;
          }
        }
      }
    } catch (e4) {}
    try {
      var prev = el.previousElementSibling;
      if (prev && prev.children.length === 0) { var pt = txtOf(prev); if (pt && pt.length <= 24) return pt; }
    } catch (e5) {}
    return '';
  }
  function placeholderOf(el) {
    try {
      var ph = String((el.getAttribute && (el.getAttribute('placeholder') || el.getAttribute('data-placeholder'))) || '').trim();
      if (ph) return ph.slice(0, 60);
      if (el.isContentEditable) {
        var box = el.closest && el.closest('[data-placeholder]');
        var attr = (box && box.getAttribute('data-placeholder')) || '';
        if (attr) return String(attr).trim().slice(0, 60);
        var mm = String((el.parentElement && el.parentElement.innerText) || '').match(/请[^\n]{0,4}输入[^\n]{0,18}/);
        if (mm) return String(mm[0]).trim().slice(0, 40);
      }
    } catch (e) {}
    return '';
  }
  function visibleTextOf(el) {
    try {
      var t = String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t) { var aria = el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title')); t = String(aria || '').trim(); }
      if (!t) { var img = el.querySelector && el.querySelector('img[alt]'); if (img) t = String(img.getAttribute('alt') || '').trim(); }
      if (!t) { var inp = el.querySelector && el.querySelector('input[placeholder]'); if (inp) t = String(inp.getAttribute('placeholder') || '').trim(); }
      return t.slice(0, 80);
    } catch (e) { return ''; }
  }
  function isTextControl(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea') return true;
    if (tag !== 'input') return false;
    var t = (el.type || 'text').toLowerCase();
    return ['checkbox', 'radio', 'file', 'submit', 'button', 'hidden', 'image', 'range', 'color'].indexOf(t) < 0;
  }
  function valueOfControl(el) {
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return String(el.value || '').trim();
    return String(el.innerText || el.textContent || '').trim();
  }
  function fieldDesc(el) {
    return { text: labelOf(el), selector: selOf(el), placeholder: placeholderOf(el) };
  }
  function sendType(el) {
    try {
      if (!rec.on || !el) return;
      if ((el.type || '').toLowerCase() === 'password') return;
      var val = valueOfControl(el);
      if (!val) return;
      if (el.__vflabLastSent === val) return;
      el.__vflabLastSent = val;
      var d = fieldDesc(el);
      send({ kind: 'type', tag: (el.tagName || '').toLowerCase(), text: d.text, field: d.text, selector: d.selector, placeholder: d.placeholder, value: val.slice(0, 2000) });
    } catch (e) {}
  }
  function flushType(el) {
    if (!el) return;
    try { if (el.__vflabTimer) { clearTimeout(el.__vflabTimer); el.__vflabTimer = null; } } catch (e) {}
    if (isTextControl(el)) sendType(el);
  }
  var lastClick = { text: '', ts: 0, tag: '' };
  document.addEventListener('click', function (e) {
    if (!rec.on) return;
    var el = e.target;
    if (!el || !el.closest) return;
    var tag = (el.tagName || '').toLowerCase();
    var type = String((el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
    if (tag === 'input' && ['checkbox', 'radio', 'file', 'submit', 'button', 'image'].indexOf(type || 'text') < 0) return;
    if (tag === 'select' || tag === 'textarea') return;
    if ((el.isContentEditable || (el.closest && el.closest('[contenteditable="true"]'))) && !(el.closest && el.closest('button,a,label,[role=button]'))) return;
    var ae2 = document.activeElement;
    if (ae2 && ae2 !== el && isTextControl(ae2)) flushType(ae2);
    var target;
    if (tag === 'input') target = el;
    else target = el.closest('button,a,label,[role=button],[role=option],[role=menuitem],[role=tab],[role=checkbox],[role=radio]') || el;
    var text = visibleTextOf(target);
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      text = labelOf(el) || labelText(el.parentElement, el) || text;
    } else if (target.tagName === 'LABEL' && target.control) {
      text = labelText(target, target.control) || text;
    }
    var selector = selOf(target) || '';
    var now = Date.now();
    if (lastClick.ts && now - lastClick.ts < 450 && (text === lastClick.text || lastClick.tag === 'label')) return;
    var role = String((el.getAttribute && el.getAttribute('role')) || (target.getAttribute && target.getAttribute('role')) || '').toLowerCase();
    var href = '';
    try { var a = target.closest && target.closest('a[href]'); if (a) href = String(a.getAttribute('href') || '').slice(0, 200); } catch (e2) {}
    var submitHint = false;
    try {
      if ((tag === 'button' || tag === 'input') && (type === 'submit' || type === 'image')) submitHint = true;
      if (/(提交|发布|提报|保存|确认发布|保存并发布|提交审核)/.test(text || '')) submitHint = true;
    } catch (e3) {}
    if (!text && !selector) return;
    lastClick = { text: text, ts: now, tag: tag };
    var ev = { kind: 'click', tag: (target.tagName || el.tagName || '').toLowerCase(), role: role, text: String(text || '').slice(0, 80), field: labelOf(el), selector: selector, placeholder: '', href: href, originalTag: tag };
    if (submitHint) ev.submitHint = true;
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      try { ev.checked = !!el.checked; ev.inputType = type; } catch (e4) {}
    }
    send(ev);
  }, true);
  document.addEventListener('input', function (e) {
    if (!rec.on) return;
    var el = e.target;
    if (!el || !isTextControl(el)) return;
    try { if ((el.type || '').toLowerCase() === 'password') return; } catch (e2) {}
    if (el.__vflabTimer) clearTimeout(el.__vflabTimer);
    el.__vflabTimer = setTimeout(function () {
      el.__vflabTimer = null;
      try { if (rec.on) sendType(el); } catch (e3) {}
    }, 600);
  }, true);
  document.addEventListener('change', function (e) {
    if (!rec.on) return;
    var el = e.target;
    if (!el) return;
    var tag = (el.tagName || '').toLowerCase();
    var type = String((el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
    if (tag === 'select') {
      var d = fieldDesc(el);
      var opt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
      var v = opt ? String(opt.textContent || '').trim() : '';
      if (!v) return;
      send({ kind: 'select', tag: 'select', text: d.text, field: d.text, selector: d.selector, placeholder: '', value: v.slice(0, 200) });
      return;
    }
    if (tag === 'input' && type === 'file') {
      var f = el.files && el.files[0];
      if (!f) return;
      var du = fieldDesc(el);
      send({ kind: 'upload', tag: 'input', text: du.text, field: du.text, selector: du.selector, placeholder: du.placeholder, value: String(f.name || '').slice(0, 200) });
      return;
    }
    if (isTextControl(el)) flushType(el);
  }, true);
  document.addEventListener('focusout', function (e) {
    if (!rec.on) return;
    var el = e.target;
    if (el && isTextControl(el)) flushType(el);
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!rec.on || !e || e.key !== 'Enter') return;
    var el = e.target;
    if (el && isTextControl(el)) flushType(el);
  }, true);
  var lastScrollY = Number(window.pageYOffset || 0);
  var scrollTimer = null;
  window.addEventListener('scroll', function () {
    if (!rec.on) return;
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function () {
      scrollTimer = null;
      try {
        var y = Math.round(Number(window.pageYOffset || document.documentElement.scrollTop || 0));
        var dy = y - lastScrollY;
        if (Math.abs(dy) >= 80) { lastScrollY = y; send({ kind: 'scroll', value: String(dy) }); }
        else lastScrollY = y;
      } catch (e) {}
    }, 300);
  }, true);
  var navSent = '';
  function sendNav() {
    try {
      var u = String(location.href || '');
      if (!u || u === navSent) return;
      navSent = u;
      send({ kind: 'nav', url: u.slice(0, 500), title: String(document.title || '').slice(0, 120) });
    } catch (e) {}
  }
  setTimeout(sendNav, 180);
  window.addEventListener('load', function () { setTimeout(sendNav, 80); });
  try {
    var _ps = history.pushState, _rs = history.replaceState;
    history.pushState = function () { var r = _ps.apply(this, arguments); setTimeout(sendNav, 150); return r; };
    history.replaceState = function () { var r = _rs.apply(this, arguments); setTimeout(sendNav, 150); return r; };
  } catch (e6) {}
  return true;
}
module.exports = '(' + autoopRecorder.toString() + ')()';
