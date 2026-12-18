/* PS 画布 · 文字图层 Wind 数据绑定
 * 复用 /push/bind.js 的字段级绑定面板（PushBind），把绑定信息存到图层 windBind 上。
 * 代理出一个最小 block（tpl:'text'，content.text，bind 与 layer.windBind 同引用）交给 PushBind。
 */
(function () {
  'use strict';

  function App() { return window.PSApp || null; }

  function toast(msg) {
    const A = App();
    if (A && typeof A.toast === 'function') A.toast(String(msg || ''));
  }

  function isSpec(v) {
    return !!(v && typeof v === 'object' && (v.tool || v.fn || (Array.isArray(v.steps) && v.steps.length)));
  }

  function bindKeys(layer) {
    const b = layer && layer.windBind;
    if (!b || typeof b !== 'object') return [];
    return Object.keys(b).filter(function (k) { return isSpec(b[k]); });
  }

  function eachLayer(layers, fn) {
    (layers || []).forEach(function (l) {
      if (!l) return;
      fn(l);
      if (l.type === 'group' && Array.isArray(l.children)) eachLayer(l.children, fn);
    });
  }

  function eachTextLayer(fn) {
    const A = App();
    const doc = A && A.S && A.S.doc;
    if (!doc || !Array.isArray(doc.layers)) return;
    eachLayer(doc.layers, function (l) { if (l.type === 'text') fn(l); });
  }

  function findLayerById(id, doc) {
    const A = App();
    const d = doc || (A && A.S && A.S.doc);
    if (!d || !Array.isArray(d.layers) || id == null) return null;
    const target = String(id);
    let hit = null;
    eachLayer(d.layers, function (l) {
      if (!hit && l.id != null && String(l.id) === target) hit = l;
    });
    return hit;
  }

  /* 代理 block：bind 必须与图层上的层 windBind 保持同一引用/读写落点 */
  function proxyOf(layer) {
    const proxy = {
      id: layer.id,
      name: layer.name || '文字图层',
      tpl: 'text',
      content: { text: String(layer.text == null ? '' : layer.text) },
    };
    Object.defineProperty(proxy, 'bind', {
      enumerable: true,
      configurable: false,
      get: function () {
        if (!layer.windBind || typeof layer.windBind !== 'object') layer.windBind = {};
        return layer.windBind;
      },
      set: function (v) {
        layer.windBind = (v && typeof v === 'object') ? v : {};
      },
    });
    return proxy;
  }

  function fetchLayerBinds(layer) {
    return fetch('/api/complib/wind/binds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item: {
          kind: 'block',
          tpl: 'text',
          content: { text: String(layer.text == null ? '' : layer.text) },
          bind: layer.windBind || {},
          span: 100,
        },
        blockIds: null,
      }),
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok || !j || j.ok === false) {
          throw new Error((j && (j.error || j.msg)) || ('HTTP ' + r.status));
        }
        return j;
      });
    });
  }

  function applyResult(layer, j) {
    const blk = j && Array.isArray(j.blocks) ? j.blocks[0] : null;
    if (!blk) throw new Error('返回数据异常');
    const before = String(layer.text == null ? '' : layer.text);
    const nextText = (blk.content && blk.content.text != null) ? String(blk.content.text) : before;
    const nextBind = (blk.bind && typeof blk.bind === 'object') ? blk.bind : layer.windBind;
    const textChanged = nextText !== before;
    if (textChanged) {
      if (Array.isArray(layer.runs) && layer.runs.length) {
        let remapped = null;
        try {
          if (window.PSCore && typeof window.PSCore.remapRuns === 'function') {
            remapped = window.PSCore.remapRuns(layer.runs, before, nextText);
          }
        } catch (e) { remapped = null; }
        if (Array.isArray(remapped) && remapped.length) layer.runs = remapped;
        else layer.runs = [];
      }
      layer.text = nextText;
    }
    if (nextBind) layer.windBind = nextBind;
    layer.windAt = Date.now();
    return { changed: textChanged, text: nextText, ok: true };
  }

  function refreshCanvas(A, withHistory) {
    const app = A || App();
    if (!app) return;
    if (withHistory && typeof app.pushHistory === 'function') app.pushHistory();
    if (typeof app.markDirty === 'function') app.markDirty();
    if (typeof app.scheduleRender === 'function') app.scheduleRender();
    if (typeof app.rebuildLayers === 'function') app.rebuildLayers();
    if (typeof app.rebuildProps === 'function') app.rebuildProps();
  }

  async function runBindsInternal(ids, opts) {
    const o = opts || {};
    const A = App();
    if (!A || !A.S || !A.S.doc) return { ok: true, changed: 0, failed: 0, okFields: 0, results: [] };
    const doc = A.S.doc;
    const list = Array.isArray(ids) ? ids.slice() : (ids != null ? [ids] : []);
    const targets = [];
    const seen = Object.create(null);
    list.forEach(function (id) {
      const key = String(id);
      if (seen[key]) return;
      seen[key] = 1;
      const l = findLayerById(id, doc);
      if (l && l.type === 'text' && bindKeys(l).length) targets.push(l);
    });
    const results = [];
    let changed = 0, failed = 0, okFields = 0;
    for (let i = 0; i < targets.length; i++) {
      if (o.docRef && A.S.doc !== o.docRef) break;
      const layer = targets[i];
      try {
        const j = await fetchLayerBinds(layer);
        if (o.docRef && A.S.doc !== o.docRef) break;
        const r = applyResult(layer, j);
        if (r.changed) changed += 1;
        okFields += 1;
        results.push({ id: layer.id, ok: r.ok, changed: r.changed, text: r.text });
      } catch (e) {
        failed += 1;
        results.push({ id: layer.id, ok: false, error: String((e && e.message) || e) });
      }
    }
    const j = {
      ok: failed === 0 || okFields > 0,
      changed: changed,
      failed: failed,
      okFields: okFields,
      results: results,
      blocks: results,
    };
    if (o.silent) {
      j.__anyChanged = changed > 0 || okFields > 0;
    } else {
      refreshCanvas(A, changed > 0);
    }
    return j;
  }

  /* ---------------------- PushBind host 契约 ---------------------- */

  const HOST = {
    editing: function () { return true; },
    getBlock: function (bid) {
      const layer = findLayerById(bid);
      if (!layer || layer.type !== 'text') return null;
      return proxyOf(layer);
    },
    getBlockEl: function () { return null; },
    idOf: function (block) { return block && block.id != null ? block.id : ''; },
    fields: function (block) {
      let layer = block && block.id != null ? findLayerById(block.id) : null;
      let val = layer ? layer.text : (block && block.content ? block.content.text : '');
      return [{ path: 'text', value: String(val == null ? '' : val), label: '文字内容' }];
    },
    save: function () {
      const A = App();
      if (!A) return Promise.resolve();
      try { if (typeof A.markDirty === 'function') A.markDirty(); } catch (e) {}
      try {
        if (typeof A.save === 'function') return Promise.resolve(A.save(true));
      } catch (e) {}
      return Promise.resolve();
    },
    refresh: function (block) {
      const A = App();
      if (!A) return;
      try { if (typeof A.markDirty === 'function') A.markDirty(); } catch (e) {}
      try { if (typeof A.scheduleRender === 'function') A.scheduleRender(); } catch (e) {}
      try { if (typeof A.rebuildProps === 'function') A.rebuildProps(); } catch (e) {}
    },
    runBinds: function (ids) {
      return runBindsInternal(ids, {});
    },
    toast: function (msg) { toast(msg); },
  };

  /* ---------------------- 属性面板区块 ---------------------- */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '';
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function statusText(layer) {
    const n = bindKeys(layer).length;
    if (!n) return '可接入 Wind 数据源自动更新';
    const t = fmtTime(layer.windAt);
    return '已绑定 ' + n + ' 项' + (t ? ' · 上次更新 ' + t : '');
  }

  function renderPanel(container, layer) {
    if (!container) return;
    container.innerHTML = '';
    if (!layer || layer.type !== 'text') return;
    const title = document.createElement('div');
    title.className = 'ps-wind-title';
    const b = document.createElement('b');
    b.textContent = 'Wind 数据';
    const st = document.createElement('span');
    st.className = 'ps-wind-state';
    st.textContent = statusText(layer);
    title.appendChild(b);
    title.appendChild(st);
    container.appendChild(title);
    if (!window.PushBind || typeof window.PushBind.renderPanel !== 'function') {
      const tip = document.createElement('div');
      tip.className = 'ps-wind-tip';
      tip.textContent = '绑定组件尚未加载，暂时无法接入 Wind 数据源。';
      container.appendChild(tip);
      return;
    }
    try {
      window.PushBind.renderPanel(container, proxyOf(layer), HOST);
    } catch (e) {
      console.warn('[ps-wind] renderPanel failed', e);
      const tip = document.createElement('div');
      tip.className = 'ps-wind-tip';
      tip.textContent = '绑定面板渲染失败，请刷新后重试。';
      container.appendChild(tip);
    }
  }

  function open(layerId) {
    if (!window.PushBind || typeof window.PushBind.open !== 'function') {
      toast('绑定组件尚未加载');
      return;
    }
    const layer = findLayerById(layerId);
    if (!layer || layer.type !== 'text') {
      toast('找不到这个文字图层');
      return;
    }
    window.PushBind.open(layerId, HOST);
  }

  /* ---------------------- 打开项目时自动刷新 ---------------------- */

  let autoRunning = false;
  let autoPending = false;

  async function autoRefresh() {
    const A = App();
    if (!A || !A.S || !A.S.doc) return;
    if (autoRunning) { autoPending = true; return; }
    autoRunning = true;
    try {
      do {
        autoPending = false;
        const doc = A.S.doc;
        if (!doc) break;
        const targets = [];
        eachTextLayer(function (l) { if (bindKeys(l).length) targets.push(l); });
        if (!targets.length) continue;
        const res = await runBindsInternal(targets.map(function (l) { return l.id; }), { silent: true, docRef: doc });
        if (A.S.doc !== doc) continue; /* 项目已切换：丢弃本次结果，等待下一轮 */
        if (res && res.changed > 0) {
          refreshCanvas(A, true);
        } else if (res && res.okFields > 0) {
          /* 没有内容变化：只刷新属性面板上的状态，不标脏不写盘 */
          try { if (typeof A.rebuildProps === 'function') A.rebuildProps(); } catch (e) {}
          try { if (typeof A.scheduleRender === 'function') A.scheduleRender(); } catch (e) {}
        }
        if (res && res.failed) console.warn('[ps-wind] 自动刷新部分失败', res.results);
      } while (autoPending);
    } catch (e) {
      console.warn('[ps-wind] 自动刷新失败', e);
    } finally {
      autoRunning = false;
      autoPending = false;
    }
  }

  window.PSWind = {
    open: open,
    renderPanel: renderPanel,
    runBinds: function (ids) { return runBindsInternal(ids, {}); },
    autoRefresh: autoRefresh,
    _host: HOST,
  };
})();
