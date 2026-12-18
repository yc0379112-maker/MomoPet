// 极简 CDP 客户端：无第三方依赖，用 Node 内置 WebSocket 驱动本机 Edge
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, execFile } = require('child_process');

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

function findEdge(override) {
  const list = [];
  if (override) list.push(String(override).trim());
  if (process.env.AUTOOP_EDGE) list.push(String(process.env.AUTOOP_EDGE).trim());
  if (process.env.VFLAB_EDGE) list.push(String(process.env.VFLAB_EDGE).trim());
  list.push(...EDGE_CANDIDATES);
  for (const p of list) {
    if (!p) continue;
    try { if (fs.existsSync(p)) return p; } catch (e) { /* ignore */ }
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 不可重试的致命错误（用户停止、业务校验失败等），_waitLocate 遇到后立即抛出
function fatalError(msg) {
  const e = new Error(msg);
  e.fatal = true;
  return e;
}

// 页面内元素语义定位脚本（内嵌进 Runtime.evaluate）
const LOCATOR_SRC = `
function __vflabVisible(el) {
  if (!el || !el.getBoundingClientRect) return false;
  var r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  var s = window.getComputedStyle(el);
  if (!s) return false;
  return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
}
function __vflabText(el) {
  return ((el.innerText || el.textContent || '') + '').replace(/\\s+/g, ' ').trim();
}
function __vflabResolve(el, action) {
  if (!el) return null;
  var tag = (el.tagName || '').toLowerCase();
  if (action === 'upload') {
    if (tag === 'input' && el.type === 'file') return el;
    if (el.htmlFor) { var c0 = document.getElementById(el.htmlFor); if (c0 && c0.type === 'file') return c0; }
    if (el.control && el.control.type === 'file') return el.control;
    if (tag === 'label') { var c1 = el.control || el.querySelector('input[type=file]'); if (c1) return c1; }
    var inside0 = el.querySelector && el.querySelector('input[type=file]');
    if (inside0) return inside0;
    var all = Array.prototype.slice.call(document.querySelectorAll('input[type=file]'));
    if (all.length === 1 && (tag === 'label' || tag === 'button' || __vflabText(el).indexOf('上传') >= 0)) return all[0];
    return el;
  }
  if (action === 'type' || action === 'select') {
    var want = action === 'type' ? 'input,textarea,[contenteditable=true]' : 'select';
    try { if (el.matches && el.matches(want)) return el; } catch (e) {}
    if (el.htmlFor) { var c2 = document.getElementById(el.htmlFor); if (c2 && c2.matches && c2.matches(want)) return c2; }
    if (el.control && el.control.matches && el.control.matches(want)) return el.control;
    if (tag === 'label') { var c3 = el.control || el.querySelector(want); if (c3) return c3; }
    var inside1 = el.querySelector && el.querySelector(want);
    if (inside1) return inside1;
    return el;
  }
  return el;
}
function __vflabLocate(target, action) {
  target = target || {};
  var actionName = action || 'click';
  if (target.selector) {
    try {
      var list = Array.prototype.slice.call(document.querySelectorAll(target.selector));
      var vis = list.filter(__vflabVisible);
      var idx = Math.max(0, Number(target.index) || 0);
      var picked = vis[idx] || vis[0];
      if (!picked && actionName === 'upload') picked = list[idx] || list[0];
      if (picked) return __vflabResolve(picked, actionName);
    } catch (e) {}
  }
  var wantText = String(target.text || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  var wantPh = String(target.placeholder || '').trim().toLowerCase();
  if (!wantText && !wantPh) return null;
  var sel = 'button,a,input,textarea,select,label,[role=button],[contenteditable=true],li,span,div,p,h1,h2,h3,h4,strong,em,img';
  var all = Array.prototype.slice.call(document.querySelectorAll(sel)).filter(__vflabVisible);
  var best = null, bestScore = 0, ties = [];
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    var tag = (el.tagName || '').toLowerCase();
    var score = 0;
    var t = __vflabText(el).toLowerCase();
    var ph = String(el.getAttribute('placeholder') || '').trim().toLowerCase();
    var aria = String(el.getAttribute('aria-label') || '').trim().toLowerCase();
    var title = String(el.getAttribute('title') || '').trim().toLowerCase();
    var name = String(el.getAttribute('name') || '').trim().toLowerCase();
    if (wantText) {
      if (t === wantText) score = Math.max(score, 100);
      else if (t && t.indexOf(wantText) >= 0) score = Math.max(score, 70 - Math.min(30, t.length - wantText.length));
      if (aria === wantText) score = Math.max(score, 95);
      else if (aria && aria.indexOf(wantText) >= 0) score = Math.max(score, 65);
      if (title === wantText) score = Math.max(score, 90);
      if (name === wantText) score = Math.max(score, 60);
      try { if (el.matches && el.matches('label')) { var lt = __vflabText(el).toLowerCase(); if (lt === wantText) score = Math.max(score, 98); } } catch (e2) {}
    }
    if (wantPh) {
      if (ph === wantPh) score = Math.max(score, 120);
      else if (ph && ph.indexOf(wantPh) >= 0) score = Math.max(score, 80);
    }
    if (score <= 0) continue;
    if (el.children && el.children.length > 0) score -= Math.min(20, el.children.length * 2);
    if (wantPh && el.matches && el.matches('input,textarea')) score += 15;
    if (actionName === 'click' || actionName === 'submit') {
      if (tag === 'button' || tag === 'a' || tag === 'label') score += 8;
    }
    if (score > bestScore) { bestScore = score; best = el; ties = [el]; }
    else if (score === bestScore && best) { ties.push(el); }
  }
  if (!best) return null;
  var idx2 = Math.max(0, Number(target.index) || 0);
  var chosen = (ties.length > 1 && idx2 > 0 && ties[idx2]) ? ties[idx2] : best;
  return __vflabResolve(chosen, actionName);
}
`;

const MANUAL_RECORDER_SRC = require('./recorder-src');

function wrapExpr(body) {
  return '(function(){' + LOCATOR_SRC + '\n' + body + '})()';
}


// —— 可编辑控件定位（适配 Quill 等自定义富文本编辑器：占位文字可能是 ::before 伪元素、data-placeholder 或页面上的占位提示节点） ——
function __vflabEditableLocator() {
  function isEd(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea') return !el.disabled && !el.readOnly;
    if (tag === 'input') {
      var ty = (el.type || 'text').toLowerCase();
      if (['hidden', 'file', 'checkbox', 'radio', 'submit', 'button', 'image', 'range', 'color'].indexOf(ty) >= 0) return false;
      return !el.disabled && !el.readOnly;
    }
    return !!el.isContentEditable;
  }
  function isVis(el) {
    try {
      var r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight) return false;
      var s = getComputedStyle(el);
      if (!s || s.display === 'none' || s.visibility === 'hidden') return false;
      return true;
    } catch (e) { return false; }
  }
  function norm(s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function hints(el) {
    var strong = [];
    try { strong.push(el.getAttribute('placeholder') || ''); strong.push(el.getAttribute('aria-label') || ''); strong.push(el.getAttribute('data-placeholder') || ''); } catch (e) {}
    try { var lb = el.labels && el.labels[0]; if (lb) strong.push(lb.innerText || lb.textContent || ''); } catch (e2) {}
    try { var bc = getComputedStyle(el, '::before'); if (bc && bc.content && bc.content !== 'none' && bc.content !== 'normal') strong.push(String(bc.content).replace(/^"|"$/g, '')); } catch (e3) {}
    try { var ac = getComputedStyle(el, '::after'); if (ac && ac.content && ac.content !== 'none' && ac.content !== 'normal') strong.push(String(ac.content).replace(/^"|"$/g, '')); } catch (e4) {}
    try { var own = String(el.innerText || el.value || '').replace(/\s+/g, ' ').trim(); if (own && /^(请|请输入|请在这里|在这里|输入|点击)/.test(own)) strong.push(own.slice(0, 120)); } catch (e5) {}
    var parent = '';
    var grand = '';
    try { if (el.parentElement) parent = (el.parentElement.innerText || '').slice(0, 220); } catch (e6) {}
    try { if (el.parentElement && el.parentElement.parentElement) grand = (el.parentElement.parentElement.innerText || '').slice(0, 320); } catch (e7) {}
    return { strong: norm(strong.join(' ')), parent: norm(parent), grand: norm(grand) };
  }
  return function (target) {
    target = target || {};
    if (target.selector) {
      try {
        var picked = document.querySelector(target.selector);
        if (picked && isEd(picked) && isVis(picked)) return picked;
      } catch (e0) {}
    }
    var wantText = norm(target.text || '');
    var wantPh = norm(target.placeholder || '');
    var all = document.querySelectorAll('textarea,input,[contenteditable="true"],[contenteditable=""],[role="textbox"]');
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (!isEd(el) || !isVis(el)) continue;
      var hint = hints(el);
      var score = 0;
      if (wantPh) {
        if (hint.strong.indexOf(wantPh) >= 0) score = Math.max(score, 130);
        else if (hint.parent.indexOf(wantPh) >= 0) score = Math.max(score, 100);
        else if (hint.grand.indexOf(wantPh) >= 0) score = Math.max(score, 62);
        else {
          var shortPh = wantPh.slice(0, Math.min(8, wantPh.length));
          if (shortPh.length >= 4 && (hint.strong.indexOf(shortPh) >= 0 || hint.parent.indexOf(shortPh) >= 0)) score = Math.max(score, 72);
        }
      }
      if (wantText) {
        if (hint.strong === wantText) score = Math.max(score, 125);
        else if (hint.strong.indexOf(wantText) >= 0) score = Math.max(score, 105);
        else if (hint.parent.indexOf(wantText) >= 0) score = Math.max(score, 80);
        else if (hint.grand.indexOf(wantText) >= 0) score = Math.max(score, 50);
      }
      if (!wantText && !wantPh) score = Math.max(score, 40);
      if (score > bestScore) { bestScore = score; best = el; }
    }
    return bestScore > 0 ? best : null;
  };
}

function wrapEditableExpr(body) {
  return '(function(){ var __vflabFindEditable = (' + __vflabEditableLocator.toString() + ')();\n' + body + '})()';
}

class EdgeBrowser {
  constructor(opts) {
    const o = opts || {};
    this.edgePath = o.edgePath || findEdge(null);
    this.profileDir = o.profileDir;
    this.debugPort = Number(o.debugPort) || 0;
    this.port = 0;
    this.proc = null;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.sessionId = null;
    this.targetId = null;
    this.closed = true;
    this.adopted = false; // 接管已存在的工作浏览器窗口（而非本次拉起）
    this._lastFrameAckAt = 0;
    this._pendingAck = null;
    this._ackTimer = null;
    this.manualEvents = [];
    this._manualCaptureOn = false;
    this._manualScriptId = null;
    // 硬约束：主框架文档请求域名白名单（Fetch 拦截）
    this._fetchGuardOn = false;
    this._guardHosts = [];
    this._mainFrameId = '';
    this.lastBlockedNav = '';
  }

  alive() {
    return !!(this.ws && this.ws.readyState === 1 && !this.closed && (this.adopted || (this.proc && !this.proc.killed)));
  }

  async _probeVersion(port) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1200);
      const resp = await fetch('http://127.0.0.1:' + port + '/json/version', { signal: ctrl.signal });
      clearTimeout(t);
      if (!resp.ok) return null;
      const v = await resp.json();
      return v && v.webSocketDebuggerUrl ? v : null;
    } catch (e) { return null; }
  }

  // 接管工作浏览器里当前可见的标签页（用户在看的那个页面），找不到再退回任一 http 页面
  async _attachToActivePage() {
    let targets = [];
    try { const r = await this._browserSend('Target.getTargets', {}); targets = (r && r.targetInfos) || []; } catch (e) { targets = []; }
    const pages = targets.filter((t) => t && t.type === 'page' && !/^(devtools|chrome-extension|edge-extension):/i.test(String(t.url || '')));
    let fallback = null;
    for (const t of pages) {
      let attached = null;
      try {
        attached = await this._browserSend('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        if (!attached || !attached.sessionId) continue;
        const prevSession = this.sessionId;
        this.sessionId = attached.sessionId;
        let vis = '';
        try { vis = await this.evaluate('document.visibilityState', 3000); } catch (e) { vis = ''; }
        this.sessionId = prevSession;
        const isHttp = /^https?:\/\//i.test(String(t.url || ''));
        if (vis === 'visible' && isHttp) { this.targetId = t.targetId; this.sessionId = attached.sessionId; return true; }
        if (!fallback || (isHttp && !fallback.isHttp)) fallback = { targetId: t.targetId, sessionId: attached.sessionId, isHttp };
        else { try { await this._browserSend('Target.detachFromTarget', { sessionId: attached.sessionId }); } catch (e) { /* ignore */ } }
      } catch (e) {
        if (attached && attached.sessionId) { try { await this._browserSend('Target.detachFromTarget', { sessionId: attached.sessionId }); } catch (e2) { /* ignore */ } }
      }
    }
    if (fallback) { this.targetId = fallback.targetId; this.sessionId = fallback.sessionId; return true; }
    return false;
  }

  async start() {
    if (this.alive()) return;
    if (!this.edgePath) throw new Error('未找到本机 Edge/Chrome，请安装或在设置中配置浏览器路径（AUTOOP_EDGE）');
    if (!this.profileDir) throw new Error('缺少浏览器用户目录配置');
    fs.mkdirSync(this.profileDir, { recursive: true });
    // 默认 9341，与 3980 试验版（9333）隔离；配置项 debugPort 优先，其次环境变量 AUTOOP_DEBUG_PORT
    this.port = Number(this.debugPort) || Number(process.env.AUTOOP_DEBUG_PORT) || 9341;

    // 已有工作浏览器窗口在运行（上次运行后保留、或服务重启后仍在）→ 直接接管，不再新开窗口
    let version = await this._probeVersion(this.port);
    this.adopted = !!version;
    try {
      if (!version) {
        // 无头模式：浏览器不占桌面、不抢焦点；画面通过 CDP screencast 内嵌回平台页面
        const args = [
          '--headless=new',
          '--remote-debugging-port=' + this.port,
          '--user-data-dir=' + this.profileDir,
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-features=msEdgeFirstRunExperience,msEdgeSidebarV2,msEdgeCollections,msEdgeCopilot,msEdgeShoppingAssistant,msEdgeWorkspaces,msEdgeSplitScreen,msEdgeTabPreloading',
          '--disable-background-networking',
          '--disable-component-update',
          '--disable-sync',
          '--disable-default-apps',
          '--disable-extensions',
          '--no-service-autorun',
          '--no-pings',
          '--disable-search-engine-choice-screen',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
          '--window-size=1366,860',
          '--hide-scrollbars',
          'about:blank',
        ];
        // 用独立进程启动（cmd start 脱离工作台进程树）：工作台切换/重启不会连带杀掉浏览器，
        // 登录会话、Cookie、localStorage 都留在同一个 Edge 进程和 profile 里；下次打开直接接管。
        const q = (s) => '"' + String(s).replace(/"/g, '\\"') + '"';
        const cmdLine = 'start "" /b ' + [this.edgePath, ...args].map(q).join(' ');
        try {
          spawn('cmd.exe', ['/d', '/s', '/c', cmdLine], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
        } catch (e) {
          throw new Error('启动浏览器失败：' + (e && e.message ? e.message : e));
        }
        this.proc = null;
        this.adopted = true;
        this.closed = false;
        const deadline = Date.now() + 25000;
        while (Date.now() < deadline) {
          version = await this._probeVersion(this.port);
          if (version) break;
          await sleep(300);
        }
        if (!version || !version.webSocketDebuggerUrl) throw new Error('浏览器调试端口未就绪（可尝试关闭残留的自动化浏览器窗口后重试）');
      }
      await this._connect(version.webSocketDebuggerUrl);
      this.closed = false;
      const ok = await this._attachToActivePage();
      if (!ok) {
        const created = await this._browserSend('Target.createTarget', { url: 'about:blank' });
        this.targetId = created.targetId;
        const attached = await this._browserSend('Target.attachToTarget', { targetId: this.targetId, flatten: true });
        this.sessionId = attached.sessionId;
      }
      await this.send('Page.enable', {});
      await this.send('Runtime.enable', {});
      try {
        await this.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 860, deviceScaleFactor: 1, mobile: false }, 5000);
      } catch (e) { /* ignore */ }
    } catch (e) {
      // 启动失败时清理已拉起的浏览器进程，避免残留窗口占用 profile
      try { await this.close(); } catch (e2) { /* ignore */ }
      throw e;
    }
  }

  _connect(wsUrl) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => { try { ws.close(); } catch (e) { /* ignore */ } reject(new Error('连接浏览器调试通道超时')); }, 10000);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        this.ws = ws;
        ws.addEventListener('message', (ev) => this._onMessage(ev.data));
        ws.addEventListener('close', () => {
          for (const p of this.pending.values()) { try { p.reject(new Error('浏览器连接已断开')); } catch (e) { /* ignore */ } }
          this.pending.clear();
        });
        ws.addEventListener('error', () => { /* close 会处理 */ });
        resolve();
      });
      ws.addEventListener('error', (e) => {
        clearTimeout(timer);
        reject(new Error('连接浏览器调试通道失败'));
      });
    });
  }

  _onMessage(raw) {
    let msg;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8')); } catch (e) { return; }
    if (!msg.id) {
      // 人工处理期间页面把用户操作通过绑定事件实时发回 Node（跨页面跳转也不丢）
      if (msg.method === 'Page.screencastFrame' && msg.params) {
        if (typeof this.onScreencastFrame === 'function') { try { this.onScreencastFrame(msg.params); } catch (e2) { /* ignore */ } }
        this._ackScreencast(msg.params.sessionId);
      }
      if (msg.method === 'Page.fileChooserOpened' && msg.params) {
        try {
          if (msg.params.backendNodeId) this.lastFileChooserNode = msg.params.backendNodeId;
          if (typeof this.onFileChooserOpened === 'function') this.onFileChooserOpened(msg.params);
        } catch (e) { /* ignore */ }
      }
      if (msg.method === 'Runtime.bindingCalled' && msg.params && msg.params.name === 'vflabManualEvent' && this._manualCaptureOn) {
        try {
          const evt = JSON.parse(String(msg.params.payload || '{}'));
          if (evt && typeof evt === 'object' && Array.isArray(this.manualEvents) && this.manualEvents.length < (this._manualMaxEvents || 200)) this.manualEvents.push(evt);
        } catch (e) { /* ignore */ }
      }
      if (msg.method === 'Fetch.requestPaused' && msg.params) {
        this._handleFetchPaused(msg.params).catch(() => {});
      }
      return;
    }
    if (msg.id && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result || {});
    }
  }

  _sendRaw(method, params, timeoutMs, withSession) {
    if (!this.ws || this.ws.readyState !== 1) return Promise.reject(new Error('浏览器连接未建立'));
    const id = this.nextId++;
    const payload = { id, method, params: params || {} };
    if (withSession && this.sessionId) payload.sessionId = this.sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('浏览器操作超时：' + method));
      }, timeoutMs || 15000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.ws.send(JSON.stringify(payload)); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(new Error('发送浏览器指令失败：' + String(e.message || e))); }
    });
  }

  _browserSend(method, params, timeoutMs) {
    return this._sendRaw(method, params, timeoutMs || 20000, false);
  }

  send(method, params, timeoutMs) {
    return this._sendRaw(method, params, timeoutMs || 15000, true);
  }

  async evaluate(expression, timeoutMs) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    }, timeoutMs || 15000);
    if (r && r.exceptionDetails) {
      const d = r.exceptionDetails;
      const msg = (d.exception && (d.exception.description || d.exception.value)) || d.text || '页面脚本执行异常';
      throw new Error(String(msg));
    }
    return r && r.result ? r.result.value : undefined;
  }

  async navigate(url) {
    await this.send('Page.navigate', { url }, 30000);
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
      if (this.shouldStop && this.shouldStop()) throw fatalError('用户已停止');
      await sleep(250);
      try {
        const state = await this.evaluate('document.readyState', 4000);
        if (state === 'complete') { ready = true; break; }
      } catch (e) { /* 导航中页面上下文可能切换，重试 */ }
    }
    if (!ready) throw new Error('打开页面超时：' + url);
    await sleep(400);
  }

  async bodyText() {
    const t = await this.evaluate('(document.body ? (document.body.innerText || "") : "")');
    return String(t || '');
  }

  // 内嵌浏览器：实时画面串流 + 页面内鼠标/键盘输入转发
  // 推流回执节流：浏览器会等收到 ack 再送下一帧，把回执压到约 55ms 一次（≈18fps）；
  // 静态页面首帧与更新帧都能立即送达（不能靠 everyNthFrame 跳帧，否则静态页会一直没画面）
  _ackScreencast(sessionId) {
    this._pendingAck = { sessionId };
    const gap = 55;
    const wait = gap - (Date.now() - (this._lastFrameAckAt || 0));
    if (wait <= 0) {
      this._flushScreencastAck();
    } else if (!this._ackTimer) {
      this._ackTimer = setTimeout(() => { this._ackTimer = null; this._flushScreencastAck(); }, wait);
    }
  }

  _flushScreencastAck() {
    if (this._ackTimer) { clearTimeout(this._ackTimer); this._ackTimer = null; }
    const p = this._pendingAck;
    this._pendingAck = null;
    if (!p) return;
    this._lastFrameAckAt = Date.now();
    try { this.send('Page.screencastFrameAck', { sessionId: p.sessionId }, 4000).catch(() => {}); } catch (e) { /* ignore */ }
  }

  async startScreencast(opts) {
    const o = opts || {};
    this._screencastOn = true;
    this._screencastOpts = o;
    try {
      await this.send('Page.startScreencast', { format: 'jpeg', quality: Number(o.quality) || 55, maxWidth: 1366, maxHeight: 860, everyNthFrame: Math.max(1, Math.min(10, Number(o.everyNthFrame) || 1)) }, 8000);
    } catch (e) { /* ignore */ }
  }

  async stopScreencast() {
    this._screencastOn = false;
    try { await this.send('Page.stopScreencast', {}, 4000); } catch (e) { /* ignore */ }
  }

  async _targetIds() {
    try {
      const r = await this._browserSend('Target.getTargets', {});
      const ids = new Set();
      for (const t of ((r && r.targetInfos) || [])) ids.add(t.targetId);
      return ids;
    } catch (e) { return new Set(); }
  }

  // 切换调试会话到另一个标签页，并把画面串流、人工操作采集一起迁移过去
  async _switchToTarget(targetId) {
    const attached = await this._browserSend('Target.attachToTarget', { targetId, flatten: true });
    if (!attached || !attached.sessionId) throw new Error('切换到新标签页失败');
    this.targetId = targetId;
    this.sessionId = attached.sessionId;
    try { await this.send('Page.enable', {}); } catch (e) { /* ignore */ }
    try { await this.send('Runtime.enable', {}); } catch (e) { /* ignore */ }
    try { await this.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 860, deviceScaleFactor: 1, mobile: false }, 5000); } catch (e) { /* ignore */ }
    if (this._screencastOn) {
      try { const so = this._screencastOpts || {}; await this.send('Page.startScreencast', { format: 'jpeg', quality: Number(so.quality) || 55, maxWidth: 1366, maxHeight: 860, everyNthFrame: Math.max(1, Math.min(10, Number(so.everyNthFrame) || 1)) }, 8000); } catch (e) { /* ignore */ }
    }
    if (this._manualCaptureOn) {
      try { await this.send('Runtime.addBinding', { name: 'vflabManualEvent' }); } catch (e) { /* ignore */ }
      try { await this.send('Page.addScriptToEvaluateOnNewDocument', { source: MANUAL_RECORDER_SRC }); } catch (e) { /* ignore */ }
      try { await this.evaluate(MANUAL_RECORDER_SRC, 5000); } catch (e) { /* ignore */ }
    }
  }

  // 点击后若打开了新标签页（target=_blank / window.open），自动接管新标签页
  // 新标签通常瞬间创建：只等很短窗口，避免每次普通点击都空等 2 秒多；发现新 target 时才多给一点时间等 URL
  async _adoptNewTabSince(beforeIds, waitMs) {
    const started = Date.now();
    const firstWait = Math.max(120, Number(waitMs) || 420);
    const extendWait = 360;
    let picked = null;
    while (true) {
      let infos = [];
      try { const r = await this._browserSend('Target.getTargets', {}); infos = (r && r.targetInfos) || []; } catch (e) { infos = []; }
      const fresh = infos.filter((t) => t && t.type === 'page' && !beforeIds.has(t.targetId) && t.targetId !== this.targetId && !/^(devtools|chrome-extension|edge-extension):/i.test(String(t.url || '')));
      const withHttp = fresh.filter((t) => /^https?:\/\//i.test(String(t.url || '')));
      if (withHttp.length) { picked = withHttp[withHttp.length - 1]; break; }
      if (fresh.length && !picked) picked = fresh[0];
      const limit = picked ? firstWait + extendWait : firstWait;
      if (Date.now() - started >= limit) break;
      await sleep(55);
    }
    if (!picked) return false;
    await sleep(70);
    try {
      await this._switchToTarget(picked.targetId);
      return true;
    } catch (e) { return false; }
  }

  async dispatchClick(x, y, button) {
    const btn = button || 'left';
    const beforeIds = await this._targetIds();
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: btn, clickCount: 1 });
    await sleep(15);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: btn, clickCount: 1 });
    const newTab = await this._adoptNewTabSince(beforeIds);
    return { newTab };
  }

  // 按住拖动（滑块验证/拖拽排序/画线等）：按下 → 多步移动（带缓动与轻微抖动）→ 停一下 → 松开
  async dispatchDrag(x1, y1, x2, y2, opts) {
    const o = opts || {};
    const sx = Math.max(0, Math.min(1365, Number(x1) || 0));
    const sy = Math.max(0, Math.min(859, Number(y1) || 0));
    const ex = Math.max(0, Math.min(1365, Number(x2) || 0));
    const ey = Math.max(0, Math.min(859, Number(y2) || 0));
    const dist = Math.sqrt((ex - sx) * (ex - sx) + (ey - sy) * (ey - sy));
    const steps = Math.max(10, Math.min(90, Number(o.steps) || Math.round(16 + dist / 14)));
    const duration = Math.max(120, Math.min(3000, Number(o.durationMs) || Math.round(220 + dist * 1.4)));
    const jitter = Math.max(0, Math.min(2, o.jitter === undefined ? 1.1 : Number(o.jitter) || 0));
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx, y: sy, button: 'none', buttons: 0 });
    await sleep(35);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(45);
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const cx = Math.round(sx + (ex - sx) * e);
      const cy = Math.round(sy + (ey - sy) * e + (i < steps && jitter ? (Math.random() * 2 - 1) * jitter : 0));
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.max(0, Math.min(1365, cx)), y: Math.max(0, Math.min(859, cy)), button: 'left', buttons: 1 });
      const delay = i === steps ? 70 : Math.max(4, Math.round(duration / steps * (p > 0.8 ? 1.5 : 1)));
      await sleep(delay);
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ex, y: ey, button: 'left', buttons: 1 });
    await sleep(50);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ex, y: ey, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(60);
    return { steps, durationMs: duration };
  }

  async dispatchWheel(x, y, deltaX, deltaY) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: Number(deltaX) || 0, deltaY: Number(deltaY) || 0 });
  }

  async insertTextAt(text) {
    await this.send('Input.insertText', { text: String(text === undefined || text === null ? '' : text) });
  }

  async pressKey(spec) {
    const map = {
      Enter: { key: 'Enter', code: 'Enter', vk: 13 },
      Tab: { key: 'Tab', code: 'Tab', vk: 9 },
      Escape: { key: 'Escape', code: 'Escape', vk: 27 },
      Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
      Delete: { key: 'Delete', code: 'Delete', vk: 46 },
      ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
      ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
      ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
      ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
      Home: { key: 'Home', code: 'Home', vk: 36 },
      End: { key: 'End', code: 'End', vk: 35 },
      PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
      PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
    };
    const k = map[String(spec || '')];
    if (!k) return;
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
    if (k.key === 'Enter') {
      await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown', text: '\r' }, base));
      await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
    } else {
      await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
      await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
    }
  }

  async currentPageInfo() {
    try {
      const info = await this.evaluate('({ url: String(location.href || ""), title: String(document.title || "") })', 4000);
      return { url: String((info && info.url) || ''), title: String((info && info.title) || '') };
    } catch (e) { return { url: '', title: '' }; }
  }

  // 人工处理期间开始记录用户在页面上的真实操作
  pushManualEvent(evt) {
    if (!this._manualCaptureOn || !evt || typeof evt !== 'object') return false;
    if (!Array.isArray(this.manualEvents)) this.manualEvents = [];
    if (this.manualEvents.length >= (this._manualMaxEvents || 200)) return false;
    const e = Object.assign({ ts: Date.now() }, evt);
    this.manualEvents.push(e);
    return true;
  }

  async startManualCapture(opts) {
    this.manualEvents = [];
    this._manualMaxEvents = Math.max(50, Math.min(2000, Number(opts && opts.maxEvents) || 200));
    this._manualCaptureOn = true;
    try { await this.send('Runtime.enable', {}); } catch (e) { /* ignore */ }
    try { await this.send('Runtime.addBinding', { name: 'vflabManualEvent' }); } catch (e) { /* ignore */ }
    try {
      const r = await this.send('Page.addScriptToEvaluateOnNewDocument', { source: MANUAL_RECORDER_SRC });
      this._manualScriptId = (r && r.identifier) || null;
    } catch (e) { /* ignore */ }
    try { await this.evaluate(MANUAL_RECORDER_SRC, 6000); } catch (e) { /* ignore */ }
    return true;
  }

  async stopManualCapture() {
    this._manualCaptureOn = false;
    try { await this.evaluate('(function(){ if (window.__vflabManualRec) window.__vflabManualRec.on = false; return true; })()', 4000); } catch (e) { /* ignore */ }
    if (this._manualScriptId) {
      try { await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this._manualScriptId }); } catch (e) { /* ignore */ }
      this._manualScriptId = null;
    }
    return Array.isArray(this.manualEvents) ? this.manualEvents.slice() : [];
  }

  // 在页面可见文本中查找任一提示词，返回命中的词（未命中返回空串）
  async findTextHint(hints) {
    const list = Array.isArray(hints) ? hints.filter((h) => String(h || '').trim()) : [];
    if (!list.length) return '';
    const res = await this.evaluate(wrapExpr(`
      var hints = ${JSON.stringify(list)};
      var text = (document.body ? (document.body.innerText || '') : '');
      for (var i = 0; i < hints.length; i++) {
        if (text.indexOf(hints[i]) >= 0) return hints[i];
      }
      return '';
    `), 6000);
    return String(res || '');
  }

  async pageContains(text) {
    const want = String(text || '');
    if (!want) return true;
    return this.evaluate(wrapExpr(`
      var want = ${JSON.stringify(want)};
      if ((document.body && (document.body.innerText || '')).indexOf(want) >= 0) return true;
      var fs = Array.prototype.slice.call(document.querySelectorAll('input,textarea'));
      for (var i = 0; i < fs.length; i++) { if (String(fs[i].value || '').indexOf(want) >= 0) return true; }
      return false;
    `));
  }

  // 等待页面出现文本（或选择器）
  async waitFor(cond, timeoutMs) {
    const want = String(cond || '').trim();
    if (!want) return { ok: true };
    const isSelector = /^[#.]/.test(want) || /^\[[^\]]+\]/.test(want);
    const start = Date.now();
    const deadline = start + (Number(timeoutMs) || 15000);
    while (Date.now() < deadline) {
      if (this.shouldStop && this.shouldStop()) throw fatalError('用户已停止');
      let ok = false;
      try {
        if (isSelector) {
          ok = await this.evaluate(wrapExpr('return !!document.querySelector(' + JSON.stringify(want) + ');'), 4000);
        } else {
          ok = await this.pageContains(want);
        }
      } catch (e) { /* 重试 */ }
      if (ok) return { ok: true };
      await sleep(70);
    }
    return { ok: false };
  }

  // 反复尝试定位元素直到超时
  async _waitLocate(action, target, timeoutMs, invoke) {
    const deadline = Date.now() + (Number(timeoutMs) || 15000);
    let lastErr = '';
    while (Date.now() < deadline) {
      if (this.shouldStop && this.shouldStop()) throw fatalError('用户已停止');
      try {
        const res = await invoke();
        if (res && res.found) return res;
      } catch (e) {
        if (e && e.fatal) throw e;
        lastErr = String(e.message || e);
      }
      await sleep(60);
    }
    throw new Error('未找到目标元素（' + action + '：' + describeTarget(target) + '）' + (lastErr ? '：' + lastErr : ''));
  }

  async click(target, timeoutMs, actionName) {
    const act = actionName || 'click';
    const t = target || {};
    return this._waitLocate(act, t, timeoutMs, async () => {
      const res = await this.evaluate(wrapExpr(`
        var el = __vflabLocate(${JSON.stringify(t)}, ${JSON.stringify(act)});
        if (!el) return { found: false };
        try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
        var r = el.getBoundingClientRect();
        var tag = (el.tagName || '').toLowerCase();
        return { found: true, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, tag: tag, text: __vflabText(el).slice(0, 60) };
      `), 6000);
      if (!res || !res.found) return { found: false };
      if (res.w < 1 || res.h < 1) {
        // 不可见元素回退 JS 点击
        await this.evaluate(wrapExpr(`
          var el = __vflabLocate(${JSON.stringify(t)}, ${JSON.stringify(act)});
          if (el && el.click) el.click();
          return true;
        `), 6000);
        return { found: true };
      }
      const x = Math.round(res.x);
      const y = Math.round(res.y);
      const beforeIds = await this._targetIds();
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      const newTab = await this._adoptNewTabSince(beforeIds);
      this.lastNewTab = !!newTab;
      return { found: true, newTab };
    });
  }

  // 输入：先快速尝试标准输入控件，失败则用“按占位/标签找可编辑控件 → 点击聚焦 → 输入 → 读回校验”（适配 Quill 等富文本编辑器）
  async type(target, text, timeoutMs) {
    const t = target || {};
    const value = String(text === undefined || text === null ? '' : text);
    const limit = Math.max(1200, Number(timeoutMs) || 15000);
    const quick = Math.min(limit, 1800);
    let strictErr = '';
    try {
      return await this._typeStrict(t, value, quick);
    } catch (e) {
      strictErr = String((e && e.message) || e);
    }
    try {
      return await this._typeRelaxed(t, value, Math.max(1200, limit - quick));
    } catch (e2) {
      throw new Error('未找到可输入的目标（' + describeTarget(t) + '）：' + String((e2 && e2.message) || e2) + (strictErr ? '；标准定位：' + strictErr.slice(0, 80) : ''));
    }
  }

  async _typeRelaxed(t, value, timeoutMs) {
    const deadline = Date.now() + Math.max(800, timeoutMs || 10000);
    let last = '未找到匹配占位/标签的可编辑控件';
    const isShort = value.replace(/\s+/g, ' ').trim();
    while (Date.now() < deadline) {
      if (this.shouldStop && this.shouldStop()) throw fatalError('用户已停止');
      try {
        const findExpr = wrapEditableExpr(
          'var el = __vflabFindEditable(' + JSON.stringify(t) + ');' +
          'if (!el) return { ok:false };' +
          'try { el.scrollIntoView({ block:"center", inline:"center" }); } catch(e){}' +
          'var r = el.getBoundingClientRect();' +
          'return { ok:true, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: el.tagName };'
        );
        const res = await this.evaluate(findExpr, 6000);
        if (!res || !res.ok) { await sleep(120); continue; }
        const x = Math.max(1, Math.min(1364, Number(res.x) || 0));
        const y = Math.max(1, Math.min(858, Number(res.y) || 0));
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        await sleep(80);
        const focusExpr = wrapEditableExpr(
          'var T = ' + JSON.stringify(t) + ';' +
          'function isEd(x){ if (!x) return false; var tg = (x.tagName || "").toLowerCase(); if (tg === "textarea") return true; if (tg === "input") { var ty = (x.type || "text").toLowerCase(); return ["hidden","file","checkbox","radio","submit","button","image","range","color"].indexOf(ty) < 0; } return !!x.isContentEditable; }' +
          'var c = __vflabFindEditable(T);' +
          'if (!c || !isEd(c)) return { ok:false, why:"no-candidate" };' +
          'var same = function(x, y){ return !!(x && y && (x === y || x.contains(y) || y.contains(x))); };' +
          'var ae = document.activeElement;' +
          'if (!same(ae, c)) { try { c.focus(); } catch(e){} ae = document.activeElement; }' +
          'if (!same(ae, c)) { try { c.focus(); } catch(e2){} ae = document.activeElement; }' +
          'if (!same(ae, c) || !isEd(ae)) return { ok:false, why:"focus-failed" };' +
          'var tag = (ae.tagName || "").toLowerCase();' +
          'if (tag === "input" || tag === "textarea") { try { ae.focus(); ae.select(); } catch(e){} }' +
          'else { try { var rg = document.createRange(); rg.selectNodeContents(ae); var s = window.getSelection(); s.removeAllRanges(); s.addRange(rg); } catch(e){} }' +
          'return { ok:true, tag: tag };'
        );
        const focus = await this.evaluate(focusExpr, 6000);
        if (!focus || !focus.ok) { last = '未能聚焦到输入区域'; await sleep(120); continue; }
        await this.send('Input.insertText', { text: value });
        await sleep(90);
        const readExpr = '(' + JSON.stringify(value) + ')';
        const readbackBody = 'var want = ' + JSON.stringify(value) + '; var ae = document.activeElement; var tg = ae ? (ae.tagName || "").toLowerCase() : ""; var cur = (tg === "input" || tg === "textarea") ? String(ae.value || "") : String((ae && (ae.innerText || ae.textContent)) || ""); var norm = function(s){ return String(s || "").replace(/\\s+/g, " ").trim(); }; return { ok: norm(cur).indexOf(norm(want)) >= 0, cur: cur.slice(0, 120) };';
        let rb = await this.evaluate(wrapEditableExpr(readbackBody), 5000);
        if (!rb || !rb.ok) {
          const fallbackExpr = wrapEditableExpr(
            'var want = ' + JSON.stringify(value) + '; var ae = document.activeElement; if (!ae) return false; var tg = (ae.tagName || "").toLowerCase();' +
            'if (tg === "input" || tg === "textarea") { var proto = tg === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; var desc = Object.getOwnPropertyDescriptor(proto, "value"); if (desc && desc.set) desc.set.call(ae, want); else ae.value = want; ae.dispatchEvent(new Event("input", { bubbles:true })); ae.dispatchEvent(new Event("change", { bubbles:true })); }' +
            'else if (ae.isContentEditable) { try { document.execCommand("insertText", false, want); } catch(e){} }' +
            'return true;'
          );
          try { await this.evaluate(fallbackExpr, 5000); } catch (e) { /* ignore */ }
          await sleep(80);
          rb = await this.evaluate(wrapEditableExpr(readbackBody), 5000);
        }
        if (rb && rb.ok) return { found: true, ok: true };
        last = '输入读回校验失败（当前内容：' + String((rb && rb.cur) || '').slice(0, 40) + '）';
        await sleep(120);
      } catch (e) {
        if (e && e.fatal) throw e;
        last = String((e && e.message) || e);
        await sleep(120);
      }
    }
    throw new Error(last);
  }

  async _typeStrict(target, text, timeoutMs) {
    const t = target || {};
    const value = String(text === undefined || text === null ? '' : text);
    return this._waitLocate('type', t, timeoutMs, async () => {
      const res = await this.evaluate(wrapExpr(`
        var el = __vflabLocate(${JSON.stringify(t)}, 'type');
        if (!el) return { found: false };
        var tag = (el.tagName || '').toLowerCase();
        var isEd = (tag === 'input' && ['hidden','file','checkbox','radio','submit','button','image','range','color'].indexOf(String(el.type || 'text').toLowerCase()) < 0 && !el.disabled && !el.readOnly) || (tag === 'textarea' && !el.disabled && !el.readOnly) || !!el.isContentEditable;
        if (!isEd) return { found: true, notEditable: true, tag: tag };
        try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
        try { el.focus(); } catch (e2) {}
        var ae = document.activeElement;
        var same = ae && (ae === el || el.contains(ae) || ae.contains(el));
        if (!same) { try { el.focus(); } catch (e4) {} ae = document.activeElement; same = ae && (ae === el || el.contains(ae) || ae.contains(el)); }
        if (!same) return { found: true, focusFailed: true, tag: tag };
        if (tag === 'input' || tag === 'textarea') { try { ae.select(); } catch (e3) {} }
        else {
          var range = document.createRange(); range.selectNodeContents(ae);
          var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        }
        return { found: true, tag: tag, editable: true };
      `), 6000);
      if (!res || !res.found) return { found: false };
      if (res.notEditable) throw fatalError('目标元素不可输入（' + describeTarget(t) + '）');
      if (res.focusFailed) throw new Error('输入框未能聚焦（' + describeTarget(t) + '）');
      await this.send('Input.insertText', { text: value });
      await sleep(90);
      // 读回校验；部分页面/框架 insertText 无效时回退原生 setter
      const rb = await this.evaluate(wrapExpr(`
        var el = __vflabLocate(${JSON.stringify(t)}, 'type');
        if (!el) return { ok: false, value: '' };
        var cur = (el.tagName || '').toLowerCase() === 'input' || (el.tagName || '').toLowerCase() === 'textarea'
          ? String(el.value || '') : __vflabText(el);
        if (cur.indexOf(${JSON.stringify(value)}) >= 0) return { ok: true, value: cur.slice(0, 200) };
        var tag = (el.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') {
          var proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          var desc = Object.getOwnPropertyDescriptor(proto, 'value');
          if (desc && desc.set) desc.set.call(el, ${JSON.stringify(value)}); else el.value = ${JSON.stringify(value)};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, value: String(el.value || '').slice(0, 200), fallback: true };
        }
        if (el.isContentEditable) {
          el.textContent = ${JSON.stringify(value)};
          el.dispatchEvent(new InputEvent('input', { bubbles: true }));
          return { ok: true, value: __vflabText(el).slice(0, 200), fallback: true };
        }
        return { ok: false, value: cur.slice(0, 200) };
      `), 6000);
      if (!rb || !rb.ok) return { found: true, bad: true, value: rb && rb.value };
      return { found: true, ok: true };
    }).then((r) => {
      if (r && r.bad) throw fatalError('输入读回校验失败：目标元素不可输入（' + describeTarget(t) + '）');
      return r;
    });
  }

  async select(target, text, timeoutMs) {
    const t = target || {};
    const value = String(text === undefined || text === null ? '' : text).trim();
    return this._waitLocate('select', t, timeoutMs, async () => {
      const res = await this.evaluate(wrapExpr(`
        var el = __vflabLocate(${JSON.stringify(t)}, 'select');
        if (!el) return { found: false };
        if ((el.tagName || '').toLowerCase() !== 'select') return { found: true, matched: false, options: [] };
        var want = ${JSON.stringify(value)};
        var opts = Array.prototype.slice.call(el.options || []);
        var labels = opts.map(function (o) { return (o.textContent || '').trim(); });
        var opt = opts.filter(function (o) { return String(o.value) === want || (o.textContent || '').trim() === want; })[0]
          || opts.filter(function (o) { return (o.textContent || '').trim().indexOf(want) >= 0; })[0];
        if (!opt) return { found: true, matched: false, options: labels };
        try { el.focus(); } catch (e) {}
        var desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
        if (desc && desc.set) desc.set.call(el, opt.value); else el.value = opt.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { found: true, matched: true, value: el.value, label: (opt.textContent || '').trim() };
      `), 6000);
      if (!res || !res.found) return { found: false };
      if (!res.matched) throw fatalError('下拉框中没有匹配项「' + value + '」，可选项：' + (res.options || []).slice(0, 12).join(' / '));
      return res;
    });
  }

  async upload(target, filePath, timeoutMs) {
    const t = target || {};
    const abs = path.resolve(String(filePath || ''));
    if (!fs.existsSync(abs)) throw fatalError('上传文件不存在：' + abs);
    return this._waitLocate('upload', t, timeoutMs, async () => {
      const ev = await this.send('Runtime.evaluate', {
        expression: wrapExpr(`
          var el = __vflabLocate(${JSON.stringify(t)}, 'upload');
          if (!el || (el.tagName || '').toLowerCase() !== 'input' || el.type !== 'file') return null;
          return el;
        `),
        returnByValue: false,
        awaitPromise: false,
      }, 6000);
      const obj = ev && ev.result;
      if (!obj || !obj.objectId) return { found: false };
      await this.send('DOM.setFileInputFiles', { files: [abs], objectId: obj.objectId });
      await sleep(150);
      const name = await this.evaluate(wrapExpr(`
        var el = __vflabLocate(${JSON.stringify(t)}, 'upload');
        if (!el || !el.files || !el.files[0]) return '';
        return String(el.files[0].name || '');
      `), 6000);
      const base = path.basename(abs);
      if (String(name) !== base) throw fatalError('文件选择未生效（期望 ' + base + '，实际 ' + (name || '空') + '）');
      return { found: true, ok: true };
    });
  }

  async scroll(value, timeoutMs) {
    const v = String(value === undefined || value === null ? '600' : value).trim();
    await this.evaluate(wrapExpr(`
      var v = ${JSON.stringify(v)};
      if (v === 'down' || v === 'up') {
        window.scrollBy(0, (v === 'down' ? 1 : -1) * Math.floor(window.innerHeight * 0.8));
      } else if (/^-?\\d+$/.test(v)) {
        window.scrollBy(0, Number(v));
      } else {
        window.scrollBy(0, 600);
      }
      return true;
    `), timeoutMs || 6000);
  }

  // 主框架文档白名单：站外文档请求直接 failRequest（子框架放行，避免误伤页面内嵌组件）
  async setNetworkGuard(origins) {
    const hosts = [];
    for (const o of origins || []) {
      try {
        const u = new URL(String(o));
        if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
        const h = u.hostname.toLowerCase();
        if (h && hosts.indexOf(h) < 0) hosts.push(h);
      } catch (e) { /* ignore */ }
    }
    this._guardHosts = hosts;
    this.lastBlockedNav = '';
    try {
      const tree = await this.send('Page.getFrameTree', {}, 4000);
      this._mainFrameId = (tree && tree.frameTree && tree.frameTree.frame && tree.frameTree.frame.id) || '';
    } catch (e) { this._mainFrameId = ''; }
    if (!hosts.length) {
      await this.clearNetworkGuard();
      return false;
    }
    try {
      await this.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }] }, 5000);
      this._fetchGuardOn = true;
      return true;
    } catch (e) {
      this._fetchGuardOn = false;
      return false;
    }
  }

  async clearNetworkGuard() {
    const wasOn = this._fetchGuardOn;
    this._fetchGuardOn = false;
    this._guardHosts = [];
    this._mainFrameId = '';
    if (!wasOn) return;
    try { await this.send('Fetch.disable', {}, 3000); } catch (e) { /* ignore */ }
  }

  _guardAllowsUrl(url) {
    const raw = String(url || '');
    if (!/^https?:\/\//i.test(raw)) return true;
    let h = '';
    try { h = new URL(raw).hostname.toLowerCase(); } catch (e) { return true; }
    const hosts = this._guardHosts || [];
    if (!hosts.length) return true;
    return hosts.some((x) => h === x || h.endsWith('.' + x) || x.endsWith('.' + h));
  }

  async _handleFetchPaused(p) {
    const id = p && p.requestId;
    if (!id) return;
    try {
      const isSubframe = !!(this._mainFrameId && p.frameId && p.frameId !== this._mainFrameId);
      const url = (p.request && p.request.url) || '';
      if (isSubframe || this._guardAllowsUrl(url)) {
        await this.send('Fetch.continueRequest', { requestId: id }, 5000);
      } else {
        this.lastBlockedNav = url;
        await this.send('Fetch.failRequest', { requestId: id, errorReason: 'BlockedByClient' }, 5000);
      }
    } catch (e) { /* 连接关闭等情况下忽略 */ }
  }

  async screenshot(filePath) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' }, 15000);
    if (!r || !r.data) throw new Error('页面截图失败');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(r.data, 'base64'));
  }

  async close() {
    const proc = this.proc;
    const pid = proc && proc.pid;
    if (this._ackTimer) { clearTimeout(this._ackTimer); this._ackTimer = null; }
    this._pendingAck = null;
    this.closed = true;
    try { if (this.ws && this.ws.readyState === 1) await this._browserSend('Browser.close', {}, 3000); } catch (e) { /* ignore */ }
    try { if (this.ws) this.ws.close(); } catch (e) { /* ignore */ }
    this.ws = null;
    this.sessionId = null;
    this.targetId = null;
    if (pid) {
      await sleep(400);
      try {
        await new Promise((resolve) => {
          execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve());
        });
      } catch (e) { /* ignore */ }
    }
    this.proc = null;
  }
}

function describeTarget(target) {
  const t = target || {};
  const parts = [];
  if (t.selector) parts.push('选择器 ' + t.selector);
  if (t.text) parts.push('文本「' + t.text + '」');
  if (t.placeholder) parts.push('占位符「' + t.placeholder + '」');
  return parts.join(' / ') || '未指定目标';
}

module.exports = { EdgeBrowser, findEdge, describeTarget };
