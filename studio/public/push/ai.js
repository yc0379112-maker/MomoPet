/* 推产品 · 左侧常驻 AI 面板
   文字：对话式改写（走文本模型），可把提示词命名存库、下次一键调用
   图片：文生图 / 参考图生图 / 重绘文字 / 按文字改图 / 提取文字 + 比例·分辨率·画质·透明底
   提示词库分 text / image 两个独立库，落 data/push/prompt-library.json */
(function () {
  'use strict';

  var API = '/api';
  var IMAGE_TPLS = { 'image-free': 1, 'image-slot': 1 };

  var REDRAW_PREFIX = '保留图片构图、人物、颜色和非文字元素不变，只重新绘制图片中的文字，文字内容与排版严格按以下要求：';

  var SYS_TEXT = [
    '你是资深的中国公募基金投教文案编辑，熟悉「博道基金」的口径。',
    '用户会给你一段画布上已有的文案，以及改写要求。',
    '你的任务是把这段文案改写到位：保持事实与数据不变、不改写数字、不新增未提供的信息。',
    '只输出改写后的最终文案本身，不要解释、不要加引号、不要用 markdown、不要写「改写后：」这类前缀。',
    '文案里如果有换行需求，用 \\n 表示。'
  ].join('');

  var IMG_MODES = [
    { k: 't2i', label: '文生图', tip: '只按提示词画一张新图' },
    { k: 'ref', label: '参考图生图', tip: '拿参考图（默认当前图）重画一张新图' },
    { k: 'redraw', label: '重绘文字', tip: '保留构图配色，只重绘图中的文字' },
    { k: 'edit', label: '按文字改图', tip: '按提示词把当前这张图改掉' },
    { k: 'ocr', label: '提取文字', tip: '识别图中所有文字，逐条列出' }
  ];

  var RATIOS = ['16:9', '1:1', '4:3', '3:4', '9:16', '2:1', '1:2', '3:2', '2:3'];
  var RESOLUTIONS = [['1k', '1K'], ['2k', '2K'], ['4k', '4K']];
  var QUALITIES = [['low', '低'], ['medium', '中'], ['high', '高']];

  var cur = {
    key: '',
    mode: 'text',
    target: null,
    apiMsgs: [],
    imgMode: 't2i',
    refFile: null,
    /* 套风格重绘头图：用风格头图当底图（refUrl），生成后收文字层（heroStyle） */
    refUrl: '',
    heroStyle: false,
    imgPrev: null,
    busy: false,
    fields: []
  };

  var lib = { text: [], image: [] };
  var libReady = false;

  function E() { return window.PushEditor || null; }
  function T() { return window.PushTpl || null; }
  function A() { return window.Api || null; }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(msg) {
    var ed = E();
    if (ed && ed.toast) { ed.toast(msg); return; }
    console.log('[push-ai] ' + msg);
  }

  function openSettings() {
    if (window.AISettings && typeof window.AISettings.open === 'function') window.AISettings.open();
    else toast('请先到「AI 配置」里填好模型');
  }

  function hasTextModel() {
    var a = A();
    if (!a || typeof a.isTextReady !== 'function') return false;
    try { return !!a.isTextReady(); } catch (e) { return false; }
  }

  function hasImageModel() {
    var a = A();
    if (!a || typeof a.getConfig !== 'function') return false;
    try {
      var c = a.getConfig() || {};
      return !!(c.apiKey && c.imageModel);
    } catch (e) { return false; }
  }

  /* ---------------------------- 目标解析 ---------------------------- */

  function findBlock(bid) {
    var ed = E();
    var doc = ed && ed.getDoc ? ed.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) {
      var bs = floors[i].blocks || [];
      for (var j = 0; j < bs.length; j++) {
        if (bs[j] && bs[j].id === bid) return { block: bs[j], floor: floors[i] };
      }
    }
    return null;
  }

  function findFloor(fid) {
    var ed = E();
    var doc = ed && ed.getDoc ? ed.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) if (floors[i].id === fid) return floors[i];
    return null;
  }

  function labelOfNode(node, value) {
    var p = node && node.parentElement;
    if (!p) return '';
    var whole = String(p.innerText || p.textContent || '').replace(/\s+/g, ' ').trim();
    var t = whole.replace(value, '').replace(/^[\s:：·|\-—]+|[\s:：·|\-—]+$/g, '');
    return t.slice(0, 20);
  }

  function textFields(blockEl) {
    var out = [];
    var seen = {};
    if (!blockEl) return out;
    var nodes = blockEl.querySelectorAll('.ps-e[data-edit]');
    Array.prototype.forEach.call(nodes, function (n) {
      var p = n.getAttribute('data-edit');
      if (!p || seen[p]) return;
      var v = String(n.innerText || n.textContent || '');
      if (n.hasAttribute('data-h2seg')) {
        var hw = n.closest ? n.closest('.ps-h2') : null;
        v = String(hw ? hw.innerText : v);
      }
      v = v.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      seen[p] = 1;
      out.push({ path: p, value: v, label: labelOfNode(n, v) || p, multi: n.hasAttribute('data-multi') });
    });
    return out;
  }

  function pageEl() {
    var ed = E();
    return (ed && ed.state && ed.state.page) || document.getElementById('pushPage');
  }

  function resolveTarget(sel) {
    if (!sel) return null;
    var page = pageEl();
    if (sel.bid) {
      var loc = findBlock(sel.bid);
      if (!loc || !loc.block) return null;
      var blockEl = page ? page.querySelector('[data-block="' + String(sel.bid).replace(/"/g, '\\"') + '"]') : null;
      var fields = textFields(blockEl);
      var tplName = String(loc.block.tpl || '');
      if (IMAGE_TPLS[tplName]) {
        return { kind: 'image', id: sel.bid, block: loc.block, floor: loc.floor, srcPath: 'src', fields: fields };
      }
      if (!fields.length) return null;
      return { kind: 'text', id: sel.bid, block: loc.block, floor: loc.floor, fields: fields };
    }
    if (sel.fid) {
      var floor = findFloor(sel.fid);
      if (!floor) return null;
      var fe = page ? page.querySelector('.push-floor[data-floor="' + String(sel.fid).replace(/"/g, '\\"') + '"]') : null;
      var hero = fe ? fe.querySelector('.ps-heroimg img') : null;
      if (!hero && !floor.heroimg) return null;
      return { kind: 'hero', id: 'hero:' + sel.fid, floor: floor, srcPath: 'heroimg', fields: [] };
    }
    return null;
  }

  function targetKey(t, mode) {
    if (!t) return '';
    var extra = mode === 'text' && t.kind !== 'text' ? ':txt' : '';
    return t.kind + ':' + t.id + extra;
  }

  /* ---------------------------- 面板容器 ---------------------------- */

  function ensureHost() {
    var pane = document.getElementById('pushAIPane');
    if (!pane) return null;
    var host = document.getElementById('pushAi');
    if (!host) {
      host = document.createElement('div');
      host.className = 'ps-ai';
      host.id = 'pushAi';
      host.hidden = true;
      pane.appendChild(host);
    }
    return host;
  }

  function hidePanel() {
    var host = document.getElementById('pushAi');
    if (host) { host.hidden = true; host.innerHTML = ''; }
    var empty = document.getElementById('pushAIEmpty');
    if (empty) empty.hidden = false;
    var left = document.getElementById('pushLeft');
    if (left) left.classList.remove('has-ai');
    cur.key = '';
    cur.target = null;
    cur.refUrl = '';
    cur.heroStyle = false;
  }

  /* ---------------------------- 通用小工具 ---------------------------- */

  function host() { return document.getElementById('pushAi'); }
  function q(role) { var h = host(); return h ? h.querySelector('[data-role="' + role + '"]') : null; }
  function val(role) { var n = q(role); return n ? String(n.value || '') : ''; }
  function chk(role) { var n = q(role); return !!(n && n.checked); }

  function setBusy(on) {
    cur.busy = !!on;
    var h = host();
    if (!h) return;
    Array.prototype.forEach.call(h.querySelectorAll('.ps-ai-btn'), function (b) {
      if (b.getAttribute('data-act') === 'save' || b.getAttribute('data-act') === 'run' || b.getAttribute('data-act') === 'send') {
        b.disabled = !!on;
      }
    });
  }

  function logLine(text, type) {
    var box = q('log');
    if (!box) return null;
    var line = document.createElement('div');
    line.className = 'ps-ai-line is-' + (type || 'info');
    line.textContent = text;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
    return line;
  }

  function setProgress(text) {
    var box = q('progress');
    if (box) { box.textContent = text || ''; box.hidden = !text; }
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('读取图片失败')); };
      r.readAsDataURL(blob);
    });
  }

  function dataUrlToBlob(du) {
    var m = /^data:([^;,]+)?(;base64)?,/.exec(du);
    var mime = (m && m[1]) || 'image/png';
    var body = du.slice(du.indexOf(',') + 1);
    var bin = atob(body);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  function toDataUrl(src) {
    var s = String(src || '').trim();
    if (!s) return Promise.reject(new Error('这张图还没有图片内容'));
    if (/^data:/i.test(s)) return Promise.resolve(s);
    var url = /^https?:/i.test(s) ? ('/img-proxy?url=' + encodeURIComponent(s)) : s;
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('读取图片失败 HTTP ' + r.status);
      return r.blob();
    }).then(blobToDataUrl);
  }

  function saveAsset(blob, name) {
    return blobToDataUrl(blob).then(function (du) {
      return fetch(API + '/assets/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataBase64: du,
          meta: { origin: 'generated', source: 'push', product: '推产品', name: name || '推送图 AI', tags: ['AI 生成', '推产品'] }
        })
      }).then(function (r) { return r.json().catch(function () { return {}; }); })
        .then(function (j) {
          if (!j || !j.ok || !j.asset) throw new Error((j && j.error) || '保存图片到素材库失败');
          if (window.AssetMeta && window.AssetMeta.autoTag) window.AssetMeta.autoTag(j.asset).catch(function () {});
          return j.asset;
        });
    });
  }

  /* ---------------------------- 提示词库 ---------------------------- */

  function loadLib(force) {
    if (libReady && !force) return Promise.resolve(lib);
    return fetch(API + '/push/prompts')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok && j.data) lib = j.data;
        libReady = true;
        return lib;
      })
      .catch(function () { libReady = true; return lib; });
  }

  function postLib(kind, payload) {
    var body = Object.assign({ kind: kind }, payload || {});
    return fetch(API + '/push/prompts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || '提示词库保存失败');
        if (j.data) lib = j.data;
        libReady = true;
        return lib;
      });
  }

  function renderLib(kind) {
    var box = q('lib');
    if (!box) return;
    var list = lib[kind] || [];
    if (!list.length) {
      box.innerHTML = '<span class="ps-ai-libempty">还没存提示词，写好要求后点「存提示词」</span>';
      return;
    }
    box.innerHTML = list.map(function (it) {
      return '<span class="ps-ai-chip" data-id="' + esc(it.id) + '" title="' + esc((it.usage ? '用途：' + it.usage + ' · ' : '') + it.prompt) + '">' +
        esc(it.name) +
        '<em data-role="del" title="删除这条提示词">✕</em></span>';
    }).join('');
  }

  function openSaveForm(kind) {
    var form = q('saveform');
    if (!form) return;
    var prompt = kind === 'text' ? val('ask') : val('prompt');
    if (!String(prompt || '').trim()) { toast('先把提示词写出来再存'); return; }
    form.hidden = false;
    form.innerHTML = [
      '<input type="text" data-role="sname" placeholder="起个名字，如「标题压到 13 字」">',
      '<input type="text" data-role="susage" placeholder="用在哪里，如「长图标题 / 首屏主标题」">',
      '<div class="ps-ai-ops">',
      '  <button type="button" class="ps-ai-btn" data-act="sf-cancel">取消</button>',
      '  <button type="button" class="ps-ai-btn primary" data-act="sf-ok">保存</button>',
      '</div>'
    ].join('');
    var nameEl = form.querySelector('[data-role="sname"]');
    if (nameEl) nameEl.focus();
  }

  function commitSaveForm(kind) {
    var form = q('saveform');
    if (!form) return;
    var name = String((form.querySelector('[data-role="sname"]') || {}).value || '').trim();
    var usage = String((form.querySelector('[data-role="susage"]') || {}).value || '').trim();
    var prompt = kind === 'text' ? val('ask') : val('prompt');
    prompt = String(prompt || '').trim();
    if (!prompt) { toast('提示词不能为空'); return; }
    if (!name) name = prompt.slice(0, 12);
    postLib(kind, { item: { name: name, usage: usage, prompt: prompt } })
      .then(function () {
        form.hidden = true;
        form.innerHTML = '';
        renderLib(kind);
        toast('已存进' + (kind === 'text' ? '文字' : '图片') + '提示词库');
      })
      .catch(function (e) { toast(e.message || '保存失败'); });
  }

  function bindLibEvents(kind) {
    var box = q('lib');
    if (!box) return;
    box.addEventListener('click', function (ev) {
      var chip = ev.target.closest ? ev.target.closest('.ps-ai-chip') : null;
      if (!chip) return;
      var id = chip.getAttribute('data-id');
      var item = (lib[kind] || []).filter(function (x) { return x.id === id; })[0];
      if (!item) return;
      if (ev.target.getAttribute && ev.target.getAttribute('data-role') === 'del') {
        ev.stopPropagation();
        if (!window.confirm('删除提示词「' + item.name + '」？')) return;
        postLib(kind, { action: 'delete', id: id })
          .then(function () { renderLib(kind); })
          .catch(function (e) { toast(e.message || '删除失败'); });
        return;
      }
      var box2 = q(kind === 'text' ? 'ask' : 'prompt');
      if (box2) { box2.value = item.prompt; box2.focus(); }
    });
  }

  /* ---------------------------- 整层 / 整篇改写 ---------------------------- */

  function scopeFields(scope) {
    var ed = E();
    var doc = ed && ed.getDoc ? ed.getDoc() : null;
    if (!doc) return [];
    var floors = doc.floors || [];
    if (scope === 'floor') {
      var fid = (ed.state && ed.state.selFloor) || '';
      floors = floors.filter(function (f) { return f.id === fid; });
      if (!floors.length) return [];
    }
    var pg = pageEl();
    var out = [];
    floors.forEach(function (f) {
      (f.blocks || []).forEach(function (b) {
        if (!b || b.tpl === 'source-s' || b.tpl === 'divider' || b.tpl === 'spacer') return;
        var el = pg ? pg.querySelector('[data-block="' + String(b.id).replace(/"/g, '\\"') + '"]') : null;
        var fields = textFields(el);
        fields.forEach(function (fd) {
          if (!String(fd.value || '').trim()) return;
          out.push({ bid: b.id, path: fd.path, label: fd.label, value: fd.value, multi: !!fd.multi, tpl: b.tpl });
        });
      });
    });
    return out;
  }

  function parseJsonLoose(raw) {
    var s = String(raw || '').trim().replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '');
    var a = s.indexOf('{');
    var b = s.lastIndexOf('}');
    if (a >= 0 && b > a) s = s.slice(a, b + 1);
    try { return JSON.parse(s); } catch (e) { return null; }
  }

  function aiDialog(title, sub) {
    var mask = document.createElement('div');
    mask.className = 'psb-mask';
    var panel = document.createElement('div');
    panel.className = 'psb-panel ai-scope-panel';
    panel.innerHTML = '<div class="psb-head"><b>' + esc(title) + '</b><span class="psb-sub">' + esc(sub || '') + '</span>' +
      '<button type="button" class="psb-x">×</button></div>';
    mask.appendChild(panel);
    document.body.appendChild(mask);
    var close = function () { if (mask.parentNode) mask.parentNode.removeChild(mask); };
    panel.querySelector('.psb-x').addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    return { mask: mask, panel: panel, close: close };
  }

  function showRewritePreview(entries, scope) {
    var d = aiDialog(scope === 'doc' ? '整篇改写预览' : '整层改写预览', '共 ' + entries.length + ' 段，应用后可 Ctrl+Z 撤回');
    var list = document.createElement('div');
    list.className = 'ai-scope-list';
    entries.forEach(function (e) {
      var row = document.createElement('div');
      row.className = 'ai-scope-row';
      row.innerHTML = '<div class="ai-scope-label">' + esc(e.label || e.path) + '</div>' +
        '<div class="ai-scope-old">' + esc(String(e.before || '').slice(0, 220)) + '</div>' +
        '<div class="ai-scope-new">' + esc(String(e.after || '').slice(0, 220)) + '</div>';
      list.appendChild(row);
    });
    d.panel.appendChild(list);
    var foot = document.createElement('div');
    foot.className = 'ptl-tools';
    var apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'psb-btn is-primary';
    apply.textContent = '应用到画布';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'psb-btn is-ghost';
    cancel.textContent = '取消';
    foot.appendChild(apply);
    foot.appendChild(cancel);
    d.panel.appendChild(foot);
    cancel.addEventListener('click', d.close);
    apply.addEventListener('click', function () {
      var ed = E();
      var n = 0;
      entries.forEach(function (e) {
        var ok = ed.replaceField ? ed.replaceField(e.bid, e.path, e.after, { keepRuns: true, multi: !!e.multi }) : false;
        if (ok) n += 1;
      });
      d.close();
      toast('已改写 ' + n + ' 段，按 Ctrl+Z 可以整批撤回');
    });
  }

  function doRewriteScope(scope) {
    var a = A();
    if (!a) return;
    if (!hasTextModel()) { openSettings(); return; }
    var fields = scopeFields(scope);
    if (!fields.length) {
      toast(scope === 'doc' ? '画布上还没有可改写的文字' : '当前楼层没有可改写的文字，先在左侧选一个楼层');
      return;
    }
    var ask = val('ask').trim();
    var payload = fields.map(function (f) {
      return { id: f.bid + '::' + f.path, label: f.label, text: f.value };
    });
    var sys = [
      '你是资深中国公募基金投教长图编辑，熟悉「博道基金」口径。',
      '用户会给你一组长图里的文字字段，请统一语气、压缩冗余、让上下段衔接自然。',
      '硬性要求：不改变任何数字、日期、产品名、指数名、统计区间；不新增未提供的事实；风险提示类文字保持原意。',
      '只输出一个 JSON 对象：{"字段id":"改写后的文案"}，不要解释、不要 markdown、不要代码块。',
      '字段id 必须原样使用输入里的 id；每个字段都要返回；文案里需要换行时用 \\n。'
    ].join('');
    var user = '改写范围：' + (scope === 'doc' ? '整张长图' : '当前楼层') +
      (ask ? '\n额外要求：' + ask : '') +
      '\n字段列表：\n' + JSON.stringify(payload);
    setBusy(true);
    setProgress(scope === 'doc' ? '整篇改写中…' : '整层改写中…');
    a.chat({
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
      temperature: 0.4
    }).then(function (raw) {
      setProgress('');
      setBusy(false);
      var obj = parseJsonLoose(raw);
      if (!obj || typeof obj !== 'object') throw new Error('模型返回的不是合法 JSON，可以再试一次');
      var map = {};
      fields.forEach(function (f) { map[f.bid + '::' + f.path] = f; });
      var entries = [];
      Object.keys(obj).forEach(function (k) {
        var f = map[k];
        if (!f) return;
        var after = String(obj[k] == null ? '' : obj[k]).trim();
        if (!after || after === f.value) return;
        entries.push({ bid: f.bid, path: f.path, label: f.label, before: f.value, after: after, multi: f.multi });
      });
      if (!entries.length) { toast('模型没有给出有效改动'); return; }
      showRewritePreview(entries, scope);
    }).catch(function (e) {
      setProgress('');
      setBusy(false);
      toast('改写失败：' + ((e && e.message) || e));
    });
  }

  /* ---------------------------- 文本改写 ---------------------------- */

  function textTargetOf(t) {
    if (!t) return null;
    if (t.kind === 'text') return t;
    if (!t.fields || !t.fields.length) return null;
    return {
      kind: 'text',
      id: t.id,
      block: t.block,
      floor: t.floor,
      fields: t.fields,
      fromImage: true
    };
  }

  function buildTextPanel(t) {
    var h = host();
    var fields = t.fields || [];
    var opts = fields.map(function (f, i) {
      return '<option value="' + i + '">' + esc(f.label) + ' · ' + esc(String(f.value || '').slice(0, 12)) + '</option>';
    }).join('');
    var ready = hasTextModel();
    h.innerHTML = [
      '<div class="ps-ai-head">',
      '  <b>AI 改写</b>',
      '  <span class="ps-ai-tag">文本模型</span>',
      '  <span class="sp"></span>',
      '  <button type="button" class="ps-ai-x" data-act="reset" title="清空这轮对话">清空</button>',
      '</div>',
      '<div class="ps-ai-body">',
      ready ? '' : '<div class="ps-ai-warn">还没配置文本模型，先在「AI 配置」里选一个模型。<button type="button" class="ps-ai-btn primary" data-act="settings">去配置</button></div>',
      t.fromImage ? '<div class="ps-ai-subtabs"><button type="button" data-act="sub" data-sub="text" class="is-on">文字</button><button type="button" data-act="sub" data-sub="image">图片</button></div>' : '',
      '  <label class="ps-ai-row"><span>改哪段</span><select data-role="field">' + opts + '</select></label>',
      '  <div class="ps-ai-cur" data-role="cur"></div>',
      '  <div class="ps-ai-lib" data-role="lib"></div>',
      '  <div class="ps-ai-log" data-role="log"></div>',
      '  <div class="ps-ai-save" data-role="saveform" hidden></div>',
      '  <div class="ps-ai-input">',
      '    <textarea data-role="ask" rows="2" placeholder="说怎么改：更口语 / 压到 13 字以内 / 突出数据 / 换成对仗句式…"></textarea>',
      '    <div class="ps-ai-ops">',
      '      <button type="button" class="ps-ai-btn" data-act="rewrite-floor" title="把当前楼层的所有文字一起改写，保持口径统一">整层改写</button>',
      '      <button type="button" class="ps-ai-btn" data-act="rewrite-doc" title="把整张长图的所有文字一起改写，先预览再应用">整篇改写</button>',
      '      <button type="button" class="ps-ai-btn" data-act="save">存提示词</button>',
      '      <button type="button" class="ps-ai-btn primary" data-act="send">发送</button>',
      '    </div>',
      '  </div>',
      '</div>'
    ].join('');
  }

  function currentField() {
    var t = cur.target;
    if (!t || !t.fields || !t.fields.length) return null;
    var sel = q('field');
    var idx = sel ? parseInt(sel.value, 10) : 0;
    if (!isFinite(idx) || idx < 0 || idx >= t.fields.length) idx = 0;
    return t.fields[idx];
  }

  function currentText() {
    var t = cur.target;
    var f = currentField();
    if (!t || !t.block || !f) return '';
    var T2 = T();
    var content = t.block.content || {};
    var v = T2 && T2.getPath ? T2.getPath(content, f.path) : '';
    return String(v == null ? '' : v);
  }

  function refreshCurLine() {
    var box = q('cur');
    if (!box) return;
    var txt = currentText();
    box.innerHTML = txt
      ? '<span class="ps-ai-curlab">当前文案</span>' + esc(txt)
      : '<span class="ps-ai-curlab">当前文案</span><i>这一段还是空的</i>';
  }

  function syncTextFields() {
    var t = cur.target;
    if (!t || !t.block) return;
    var loc = findBlock(t.block.id);
    var page = pageEl();
    var el = page && loc ? page.querySelector('[data-block="' + String(t.block.id).replace(/"/g, '\\"') + '"]') : null;
    if (el) t.fields = textFields(el);
    else if (t.fields) {
      t.fields = t.fields.map(function (f) {
        var v = f.value;
        var cur2 = T().getPath(t.block.content || {}, f.path);
        return { path: f.path, label: f.label, value: String(cur2 == null ? v : cur2) };
      });
    }
  }

  function cleanText(raw) {
    var s = String(raw || '').trim();
    s = s.replace(/^```[a-zA-Z]*\s*/,'').replace(/\s*```$/,'');
    s = s.replace(/^(改写后|改写结果|修改后|文案|结果)\s*[:：]\s*/,'');
    s = s.replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '');
    return s.trim();
  }

  function applyText(text) {
    var t = cur.target;
    var f = currentField();
    if (!t || !t.block || !f) return;
    var T2 = T();
    var ed = E();
    if (!T2 || !ed) return;
    var block = t.block;
    if (!block.content) block.content = {};

    var st = ed.state || {};
    if (st.editEl && st.editBlockId === block.id) {
      try {
        var ae = document.activeElement;
        if (ae && ae.blur) ae.blur();
      } catch (e) { /* ignore */ }
    }

    var prev = T2.getPath(block.content, f.path);
    cur.textPrev = { path: f.path, value: String(prev == null ? '' : prev) };

    // 走编辑器事务：保留原段内样式，并进入全局撤销栈（Ctrl+Z 可撤回）
    var ok = ed.replaceField ? ed.replaceField(block.id, f.path, text, { keepRuns: true, multi: !!f.multi }) : false;
    if (!ok) {
      T2.setPath(block.content, f.path, text);
      if (ed.refreshBlock) ed.refreshBlock(block);
    }
    if (f) f.value = text;
    refreshCurLine();
  }

  function undoText() {
    var t = cur.target;
    if (!t || !t.block || !cur.textPrev) { toast('没有可撤销的 AI 改写'); return; }
    var T2 = T();
    var ed = E();
    if (!T2 || !ed) return;
    var ok = ed.replaceField ? ed.replaceField(t.block.id, cur.textPrev.path, cur.textPrev.value, { keepRuns: false }) : false;
    if (!ok) {
      T2.setPath(t.block.content || (t.block.content = {}), cur.textPrev.path, cur.textPrev.value);
      ed.refreshBlock(t.block);
    }
    refreshCurLine();
    toast('已撤回上一版');
  }

  function doSendText() {
    var a = A();
    var t = cur.target;
    var f = currentField();
    if (!a || !t || !f) return;
    if (cur.busy) return;
    if (!hasTextModel()) { openSettings(); return; }
    var ask = val('ask').trim();
    if (!ask) { toast('先说要怎么改'); return; }

    var current = currentText();
    if (!current) { toast('这一段还是空的，先写点内容再用 AI 改'); return; }

    if (!cur.apiMsgs.length) {
      cur.apiMsgs.push({ role: 'system', content: SYS_TEXT });
      cur.apiMsgs.push({
        role: 'user',
        content: '待改写文案（字段：' + (f.label || '') + '）：\n' + current + '\n\n改写要求：' + ask
      });
    } else {
      cur.apiMsgs.push({ role: 'user', content: '改写要求：' + ask });
    }

    logLine('我：' + ask, 'user');
    setBusy(true);
    setProgress('文本模型改写中…');

    // 流式输出：先实时写回画布上的这一段，生成结束再走一次正规事务（进撤销栈）
    var liveNode = null;
    try {
      var ed0 = E();
      var pg = ed0 && ed0.state && ed0.state.page;
      var escSel = function (s) { return String(s || '').replace(/"/g, '\\"'); };
      liveNode = pg ? pg.querySelector('[data-block="' + escSel(t.block.id) + '"] .ps-e[data-edit="' + escSel(f.path) + '"]') : null;
    } catch (e) { liveNode = null; }
    var streamed = '';
    var onDelta = function (d, full) {
      streamed = full;
      if (liveNode) liveNode.innerText = full;
      setProgress('生成中… ' + full.length + ' 字');
    };

    var run = (a.chatStream ? a.chatStream({ messages: cur.apiMsgs.slice(), temperature: 0.5, onDelta: onDelta }) : a.chat({ messages: cur.apiMsgs.slice(), temperature: 0.5 }));
    run
      .then(function (raw) {
        var out = cleanText(raw || streamed);
        if (!out) throw new Error('模型没有返回可用文案');
        cur.apiMsgs.push({ role: 'assistant', content: out });
        applyText(out);
        logLine(out, 'ai');
        setProgress('');
        var box = q('ask');
        if (box) { box.value = ''; box.focus(); }
      })
      .catch(function (e) {
        setProgress('');
        if (liveNode && t.block && E() && E().refreshBlock) E().refreshBlock(t.block);
        logLine('出错：' + (e.message || e), 'err');
      })
      .then(function () { setBusy(false); });
  }

  /* ---------------------------- 图片面板 ---------------------------- */

  function currentImageSrc() {
    var t = cur.target;
    if (!t) return '';
    if (t.kind === 'hero') return String((t.floor && t.floor.heroimg) || '');
    if (!t.block) return '';
    var c = t.block.content || {};
    return String(c.src || '');
  }

  /* 当前文档所套风格自带的复刻头图，用作头图 AI 重绘的参考图 */
  function styleHeroForDoc() {
    var ed = E();
    var doc = ed && ed.getDoc ? ed.getDoc() : null;
    var key = (doc && doc.meta && doc.meta.styleId) || 'none';
    if (!key || key === 'none') return '';
    var list = (T() && T().styles) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].key !== key) continue;
      var rp = list[i].replica;
      if (rp && Number(rp.v) >= 3 && rp.hero && rp.hero.assetUrl) return rp.hero.assetUrl;
      return '';
    }
    return '';
  }

  function setPreview(url) {
    var img = q('prev');
    var none = q('prevnone');
    if (img) {
      if (url) { img.src = url; img.hidden = false; }
      else { img.removeAttribute('src'); img.hidden = true; }
    }
    if (none) none.hidden = !!url;
  }

  function buildImagePanel(t) {
    var h = host();
    var ready = hasImageModel();
    var modes = IMG_MODES.map(function (m) {
      return '<button type="button" class="ps-ai-mode' + (m.k === cur.imgMode ? ' is-on' : '') + '" data-act="mode" data-mode="' + m.k + '" title="' + esc(m.tip) + '">' + m.label + '</button>';
    }).join('');
    var ratioOpts = RATIOS.map(function (r) {
      return '<option value="' + r + '"' + (r === '16:9' ? ' selected' : '') + '>' + r + '</option>';
    }).join('');
    var resOpts = RESOLUTIONS.map(function (p) {
      return '<option value="' + p[0] + '"' + (p[0] === '2k' ? ' selected' : '') + '>' + p[1] + '</option>';
    }).join('');
    var qualOpts = QUALITIES.map(function (p) {
      return '<option value="' + p[0] + '"' + (p[0] === 'high' ? ' selected' : '') + '>' + p[1] + '</option>';
    }).join('');

    h.innerHTML = [
      '<div class="ps-ai-head">',
      '  <b>AI 图片</b>',
      '  <span class="ps-ai-tag">图像模型</span>',
      '  <span class="sp"></span>',
      '  <button type="button" class="ps-ai-x" data-act="undoimg" title="退回上一张图">撤销</button>',
      '</div>',
      '<div class="ps-ai-body">',
      ready ? '' : '<div class="ps-ai-warn">还没配置图像模型，先在「AI 配置」里填 Key 和模型。<button type="button" class="ps-ai-btn primary" data-act="settings">去配置</button></div>',
      (t.fields && t.fields.length) ? '<div class="ps-ai-subtabs"><button type="button" data-act="sub" data-sub="image" class="is-on">图片</button><button type="button" data-act="sub" data-sub="text">文字</button></div>' : '',
      '  <div class="ps-ai-modes" data-role="modes">' + modes + '</div>',
      '  <div class="ps-ai-prev">',
      '    <img data-role="prev" alt="" hidden>',
      '    <span class="ps-ai-prevnone" data-role="prevnone">这张图还没有内容</span>',
      '  </div>',
      '  <textarea data-role="prompt" rows="3" placeholder="描述想要的画面 / 要怎么改"></textarea>',
      '  <div class="ps-ai-lib" data-role="lib"></div>',
      '  <div class="ps-ai-opt">',
      '    <label><span>比例</span><select data-role="ratio">' + ratioOpts + '</select></label>',
      '    <label><span>分辨率</span><select data-role="res">' + resOpts + '</select></label>',
      '    <label><span>画质</span><select data-role="quality">' + qualOpts + '</select></label>',
      '    <label class="ps-ai-check"><input type="checkbox" data-role="alpha"><span>透明底</span></label>',
      '  </div>',
      '  <div class="ps-ai-ref" data-role="refrow" hidden>',
      '    <label class="ps-ai-file">＋ 参考图<input type="file" accept="image/*" data-role="ref"></label>',
      '    <span data-role="refname">不选就用当前图</span>',
      '  </div>',
      '  <label class="ps-ai-stylehero" data-role="stylehero" hidden>',
      '    <input type="checkbox" data-role="stylehero-cb"><span>用当前风格的头图作参考图</span>',
      '  </label>',
      '  <div class="ps-ai-save" data-role="saveform" hidden></div>',
      '  <div class="ps-ai-ops">',
      '    <button type="button" class="ps-ai-btn" data-act="save">存提示词</button>',
      '    <button type="button" class="ps-ai-btn primary" data-act="run">开始生成</button>',
      '  </div>',
      '  <div class="ps-ai-progress" data-role="progress" hidden></div>',
      '  <div class="ps-ai-log" data-role="log"></div>',
      '</div>'
    ].join('');

    setPreview(currentImageSrc());
    syncModeUi();
  }

  function syncModeUi() {
    var h = host();
    if (!h) return;
    Array.prototype.forEach.call(h.querySelectorAll('.ps-ai-mode'), function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-mode') === cur.imgMode);
    });
    var refrow = q('refrow');
    if (refrow) refrow.hidden = cur.imgMode !== 'ref';
    /* 头图目标且当前风格带头图时，才给「用风格头图作参考图」的勾选项 */
    var shRow = q('stylehero');
    if (shRow) shRow.hidden = !(cur.target && cur.target.kind === 'hero' && cur.refUrl);
    var shCb = q('stylehero-cb');
    if (shCb) shCb.checked = !!(cur.target && cur.target.kind === 'hero' && cur.heroStyle);
    var promptEl = q('prompt');
    if (promptEl) {
      var ph = '描述想要的画面';
      if (cur.imgMode === 'redraw') ph = '只写要画上去的文字内容，如：标题「稳中求进」副标题「近一年 +18.6%」';
      else if (cur.imgMode === 'edit') ph = '写要改的地方，如：把背景换成深蓝科技风';
      else if (cur.imgMode === 'ocr') ph = '不用写提示词，直接点「开始生成」识别图中文字';
      else if (cur.imgMode === 'ref') ph = '描述想要的画面，参考图负责构图与风格';
      promptEl.placeholder = ph;
    }
    var runBtn = h.querySelector('[data-act="run"]');
    if (runBtn) runBtn.textContent = cur.imgMode === 'ocr' ? '识别文字' : '开始生成';
  }

  function applyImage(url) {
    var t = cur.target;
    var ed = E();
    var T2 = T();
    if (!t || !ed) return;
    if (t.kind === 'hero') {
      var fl = t.floor;
      if (!fl) return;
      cur.imgPrev = fl.heroimg == null ? null : String(fl.heroimg);
      fl.heroimg = url;
      if (fl.heromask == null) fl.heromask = true;
      /* 套风格重绘生成的是一整张带字成品图：收起文字层避免重影 */
      if (cur.heroStyle) fl.heroFull = true;
      if (ed.render) ed.render();
      setPreview(url);
      return;
    }
    var b = t.block;
    if (!b) return;
    if (!b.content) b.content = {};
    cur.imgPrev = b.content.src == null ? null : String(b.content.src);
    if (T2 && T2.setPath) T2.setPath(b.content, 'src', url);
    else b.content.src = url;
    if (ed.refreshBlock) ed.refreshBlock(b);
    setPreview(url);
  }

  function undoImage() {
    var t = cur.target;
    if (!t) return;
    if (cur.imgPrev === null || cur.imgPrev === undefined) { toast('没有可撤销的生成记录'); return; }
    var prev = cur.imgPrev;
    cur.imgPrev = null;
    applyImage(prev || '');
    toast('已退回上一张图');
  }

  function imageBlobForRef() {
    if (cur.imgMode === 'ref' && cur.refFile) return Promise.resolve(cur.refFile);
    /* 套风格重绘头图：底图用风格头图，而不是底稿当前那张头图 */
    if (cur.heroStyle && cur.refUrl) {
      return toDataUrl(cur.refUrl).then(function (du) {
        var blob = dataUrlToBlob(du);
        return new File([blob], 'style-hero.png', { type: blob.type || 'image/png' });
      });
    }
    var src = currentImageSrc();
    if (!src) return Promise.reject(new Error('这张图还没有内容，先用「文生图」生成一张'));
    return toDataUrl(src).then(function (du) {
      var blob = dataUrlToBlob(du);
      return new File([blob], 'push-current.png', { type: blob.type || 'image/png' });
    });
  }

  function doRunImage() {
    var a = A();
    var t = cur.target;
    if (!a || !t) return;
    if (cur.busy) return;
    if (!hasImageModel()) { openSettings(); return; }

    var mode = cur.imgMode;
    var prompt = val('prompt').trim();
    var opts = {
      size: val('ratio') || '16:9',
      resolution: val('res') || '2k',
      quality: val('quality') || 'high',
      transparent: chk('alpha'),
      onProgress: function (msg) { setProgress(msg || ''); }
    };
    var snapshotKey = cur.key;

    if (mode !== 'ocr' && mode !== 't2i' && !prompt && mode !== 'redraw') {
      toast('先写要改成什么样'); return;
    }

    setBusy(true);
    logLine('开始 · ' + (IMG_MODES.filter(function (m) { return m.k === mode; })[0] || {}).label, 'info');

    var task;
    if (mode === 'ocr') {
      setProgress('把当前图交给视觉模型…');
      task = toDataUrl(currentImageSrc()).then(function (du) {
        return a.recognizeImageText({ imageUrl: du });
      });
    } else if (mode === 't2i') {
      task = prompt
        ? a.generate(Object.assign({ prompt: prompt }, opts))
        : Promise.reject(new Error('先写提示词，再生成图片'));
    } else {
      task = imageBlobForRef().then(function (file) {
        var text = mode === 'redraw' ? (REDRAW_PREFIX + (prompt || '按原图文字内容重绘，保持字号与位置')) : prompt;
        return a.edit(Object.assign({ prompt: text, images: [file] }, opts));
      });
    }

    Promise.resolve(task)
      .then(function (r) {
        if (mode === 'ocr') {
          var items = Array.isArray(r) ? r : [];
          setProgress('');
          if (!items.length) { logLine('没识别到文字', 'info'); return; }
          var html = items.map(function (it, i) {
            return '<div class="ps-ai-ocr" data-text="' + esc(it.text) + '"><i>' + (it.role || 'text') + '</i><span>' + esc(it.text) + '</span></div>';
          }).join('');
          var box = q('log');
          if (box) box.innerHTML = '<div class="ps-ai-ocrhead">识别到 ' + items.length + ' 条，点一条复制</div>' + html;
          return;
        }
        setProgress('保存进素材库…');
        return saveAsset(r.imageBlob, '推送图 AI · ' + mode).then(function (asset) {
          var url = asset.url;
          setProgress('');
          if (cur.key !== snapshotKey) {
            logLine('画布已切换，新图已存进素材库：' + url, 'info');
            return;
          }
          applyImage(url);
          logLine('已写入画布（' + (asset.width || '') + '×' + (asset.height || '') + '）', 'ai');
        });
      })
      .catch(function (e) {
        setProgress('');
        logLine('出错：' + (e.message || e), 'err');
      })
      .then(function () { setBusy(false); });
  }

  /* ---------------------------- 面板事件 ---------------------------- */

  function bindEvents(t) {
    var h = host();
    if (!h || h.__aiBound) return;
    h.__aiBound = 1;

    h.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('[data-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      var kind = cur.target && cur.target.kind === 'text' ? 'text' : 'image';

      if (act === 'settings') { openSettings(); return; }
      if (act === 'reset') {
        cur.apiMsgs = [];
        var log = q('log');
        if (log) log.innerHTML = '';
        toast('对话已清空');
        return;
      }
      if (act === 'send') { doSendText(); return; }
      if (act === 'rewrite-floor') { doRewriteScope('floor'); return; }
      if (act === 'rewrite-doc') { doRewriteScope('doc'); return; }
      if (act === 'save') { openSaveForm(kind); return; }
      if (act === 'sf-cancel') {
        var f1 = q('saveform');
        if (f1) { f1.hidden = true; f1.innerHTML = ''; }
        return;
      }
      if (act === 'sf-ok') { commitSaveForm(kind); return; }
      if (act === 'mode') {
        cur.imgMode = btn.getAttribute('data-mode') || 't2i';
        syncModeUi();
        return;
      }
      if (act === 'run') { doRunImage(); return; }
      if (act === 'undoimg') { undoImage(); return; }
      if (act === 'sub') {
        var sub = btn.getAttribute('data-sub');
        if (sub === 'text') {
          var tt = textTargetOf(cur.baseTarget || cur.target);
          if (!tt) { toast('这个组件没有可改的文字'); return; }
          cur.mode = 'text';
          cur.key = targetKey(tt, 'text');
          cur.target = tt;
          cur.apiMsgs = [];
          buildTextPanel(tt);
          bindEvents(tt);
          refreshCurLine();
        } else {
          var bt = cur.baseTarget || cur.target;
          cur.mode = 'image';
          cur.key = targetKey(bt, 'image');
          cur.target = bt;
          buildImagePanel(bt);
          bindEvents(bt);
        }
        return;
      }
    });

    h.addEventListener('change', function (ev) {
      var el = ev.target;
      if (!el) return;
      if (el.getAttribute && el.getAttribute('data-role') === 'field') {
        cur.apiMsgs = [];
        refreshCurLine();
        return;
      }
      if (el.getAttribute && el.getAttribute('data-role') === 'ref') {
        var f = el.files && el.files[0];
        cur.refFile = f || null;
        var nm = q('refname');
        if (nm) nm.textContent = f ? f.name : '不选就用当前图';
        return;
      }
      if (el.getAttribute && el.getAttribute('data-role') === 'stylehero-cb') {
        var on = !!el.checked;
        cur.heroStyle = on;
        if (on && (cur.imgMode === 't2i' || cur.imgMode === 'ref')) cur.imgMode = 'redraw';
        syncModeUi();
        setPreview(on ? cur.refUrl : currentImageSrc());
        return;
      }
    });

    h.addEventListener('keydown', function (ev) {
      if (!ev.target) return;
      if (ev.target.getAttribute && ev.target.getAttribute('data-role') === 'ask' && ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        doSendText();
      }
    });

    /* 点 OCR 结果复制 */
    h.addEventListener('click', function (ev) {
      var row = ev.target.closest ? ev.target.closest('.ps-ai-ocr') : null;
      if (!row) return;
      var text = row.getAttribute('data-text') || '';
      if (!text) return;
      var done = function () { toast('已复制：' + text.slice(0, 16)); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () { toast(text); });
      } else { toast(text); }
    });
  }

  /* ---------------------- 套风格 · 头图重绘 ----------------------
     套复刻风格时不直接贴头图，而是打开 AI 面板：
       底图 = 风格头图（保留它的构图、配色、装饰）
       文字 = 底稿头图上的文字（有头图组件图片就 OCR 取字；没有就取楼层里写的文字块）
     用户点「开始生成」后走 redraw，把风格头图上的字换成底稿的字。 */
  function findHeroFloor() {
    var ed = E();
    var doc = ed && ed.getDoc ? ed.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) {
      if (floors[i] && floors[i].type === 'hero') return floors[i];
    }
    return null;
  }

  /* 底稿头图楼层里写的文字块（heading-xl / text-body 等），按文档顺序拼起来 */
  function heroFloorText(floor) {
    var bs = (floor && floor.blocks) || [];
    var out = [];
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i];
      if (!b || !b.content) continue;
      var v = String(b.content.text || '').replace(/\s+/g, ' ').trim();
      if (v) out.push(v);
    }
    return out.join('；');
  }

  /* 头图楼层里放的图片组件（image-slot / image-free），返回第一张有内容的图 */
  function heroBlockImage(floor) {
    var bs = (floor && floor.blocks) || [];
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i];
      if (!b || !IMAGE_TPLS[b.tpl]) continue;
      var c = b.content || {};
      var src = String(c.src || '');
      if (src && src !== '/push/hero-default.jpg') return src;
    }
    return '';
  }

  /* 底稿头图文字源：优先 OCR 头图里的图片组件；没有图片组件就取楼层文字块。
     返回 Promise<{ text, from }>。OCR 失败自动退回文字块。 */
  function collectHeroText(floor) {
    var fallback = heroFloorText(floor);
    var img = heroBlockImage(floor);
    var a = A();
    if (!img || !a || typeof a.recognizeImageText !== 'function') {
      return Promise.resolve({ text: fallback, from: fallback ? 'blocks' : '' });
    }
    return toDataUrl(img).then(function (du) {
      return a.recognizeImageText({ imageUrl: du });
    }).then(function (items) {
      var list = Array.isArray(items) ? items : [];
      var text = list.map(function (it) {
        return String((it && it.text) || '').trim();
      }).filter(Boolean).join('；');
      if (text) return { text: text, from: 'ocr' };
      return { text: fallback, from: fallback ? 'blocks' : '' };
    }).catch(function () {
      return { text: fallback, from: fallback ? 'blocks' : '' };
    });
  }

  /* opts: { styleName, heroUrl } —— 由套风格流程调用 */
  function openHeroStyle(opts) {
    opts = opts || {};
    var a = A();
    if (!a || typeof a.edit !== 'function') { openSettings(); return false; }

    var floor = findHeroFloor();
    if (!floor) { toast('这份稿子还没有头图楼层，先加一个'); return false; }

    var target = {
      kind: 'hero',
      id: 'hero:' + floor.id,
      floor: floor,
      srcPath: 'heroimg',
      fields: []
    };

    setProgress('正在读取底稿头图上的文字…');
    return collectHeroText(floor).then(function (got) {
      setProgress('');
      cur.key = targetKey(target, 'image');
      cur.mode = 'image';
      cur.baseTarget = target;
      cur.apiMsgs = [];
      cur.refFile = null;
      cur.imgPrev = floor.heroimg == null ? null : String(floor.heroimg);
      cur.busy = false;
      cur.textPrev = null;
      cur.imgMode = 'redraw';
      cur.refUrl = String(opts.heroUrl || '');
      cur.heroStyle = true;

      showPanel();
      cur.target = target;
      buildImagePanel(target);
      /* 预览用风格头图，让用户看清「按这张图的风格重绘」 */
      setPreview(cur.refUrl || currentImageSrc());
      bindEvents(target);

      var styleLabel = String(opts.styleName || '这套风格');
      var promptEl = q('prompt');
      if (promptEl) {
        if (got.text) {
          promptEl.value = '标题「' + got.text + '」';
        } else {
          promptEl.value = '';
          promptEl.placeholder = '底稿头图没有文字，写一句要画上去的文字，例如：标题「稳中求进」';
        }
      }
      var tip = got.from === 'ocr'
        ? '已按「' + styleLabel + '」头图准备好重绘：图中文字取自底稿头图（OCR 识别）。'
        : (got.from === 'blocks'
          ? '已按「' + styleLabel + '」头图准备好重绘：文字取自底稿头图楼层。'
          : '已按「' + styleLabel + '」头图准备好重绘：底稿没有文字，请在下方填写要画上去的字。');
      logLine(tip, 'ai');
      logLine('底图用风格头图，字用底稿的；点「开始生成」即可，撤销可退回原图。', 'info');
      return true;
    }).catch(function (e) {
      setProgress('');
      toast('读取底稿头图文字失败：' + (e && e.message ? e.message : e));
      return false;
    });
  }

  /* ---------------------------- 对外入口 ---------------------------- */

  function showPanel() {
    var host2 = ensureHost();
    if (host2) host2.hidden = false;
    var empty = document.getElementById('pushAIEmpty');
    if (empty) empty.hidden = true;
    var left = document.getElementById('pushLeft');
    if (left) left.classList.add('has-ai');
  }

  function sync(sel) {
    var t = resolveTarget(sel);
    if (!t) { hidePanel(); return false; }

    var mode;
    if (t.kind === 'text') mode = 'text';
    else {
      var wantText = cur.mode === 'text' && cur.baseTarget && cur.baseTarget.id === t.id;
      mode = wantText ? 'text' : 'image';
    }

    var key = t.kind === 'text' ? targetKey(t, 'text') : (mode === 'text' ? targetKey(t, 'text') : targetKey(t, 'image'));

    if (key === cur.key && host() && !host().hidden) {
      cur.target = t;
      cur.baseTarget = t;
      return true;
    }

    cur.key = key;
    cur.mode = mode;
    cur.baseTarget = t;
    cur.apiMsgs = [];
    cur.refFile = null;
    cur.imgPrev = null;
    cur.busy = false;
    cur.textPrev = null;
    cur.refUrl = '';
    cur.heroStyle = false;

    showPanel();
    var h = host();
    if (mode === 'text') {
      var tt = textTargetOf(t);
      if (!tt) { hidePanel(); return false; }
      cur.target = tt;
      buildTextPanel(tt);
      refreshCurLine();
    } else {
      cur.target = t;
      if (t.kind === 'hero') {
        cur.refUrl = styleHeroForDoc();
        cur.imgMode = 'redraw';
      }
      buildImagePanel(t);
    }
    bindEvents(t);
    loadLib().then(function (lx) {
      var k = cur.target && cur.target.kind === 'text' ? 'text' : 'image';
      renderLib(k);
      bindLibEvents(k);
    });
    return true;
  }

  window.PushAI = {
    sync: sync,
    hide: hidePanel,
    openHeroStyle: openHeroStyle,
    __state: cur
  };
})();
