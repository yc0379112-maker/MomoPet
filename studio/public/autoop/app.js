/* 自动操作 · 留存底稿自动上传 —— 前端逻辑（原生 JS，无外部依赖） */
(function () {
  'use strict';

  /* 自动操作后端接口统一挂载在 /api/autoop 下；/api/chiying 为主项目只读留存底稿接口 */
  const API_BASE = '/api/autoop';

  /* ================= 工具函数 ================= */
  function $(id) { return document.getElementById(id); }

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function uid(prefix) {
    return (prefix || 'u') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function relTime(iso) {
    if (!iso) return '';
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return '';
    const diff = Date.now() - t;
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    const d = new Date(t);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function clockOf(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function fmtSize(n) {
    const v = Number(n) || 0;
    if (v < 1024) return v + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
    if (v < 1024 * 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB';
    return (v / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function toast(msg, type) {
    const wrap = $('toastWrap');
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = String(msg || '');
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .2s';
      setTimeout(() => el.remove(), 220);
    }, type === 'err' ? 4200 : 2800);
  }

  function apiUrl(path) {
    const p = String(path || '');
    // 完整 API 路径（/api/chiying 底稿接口、/api/autoop/... 自身）保持原样；其余业务接口统一拼上 /api/autoop
    if (p.indexOf(API_BASE) === 0 || p.indexOf('/api/chiying') === 0) return p;
    return API_BASE + (p.charAt(0) === '/' ? p : '/' + p);
  }

  async function api(path, opts) {
    const o = Object.assign({ headers: {} }, opts || {});
    if (o.body !== undefined && !(o.body instanceof Blob) && typeof o.body !== 'string') {
      o.headers['Content-Type'] = 'application/json';
      o.body = JSON.stringify(o.body);
    }
    let resp;
    try {
      resp = await fetch(apiUrl(path), o);
    } catch (e) {
      throw new Error('无法连接本地服务，请确认博道电商平台服务仍在运行');
    }
    let data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok || (data && data.ok === false)) {
      const msg = (data && data.error) || ('请求失败（' + resp.status + '）');
      const err = new Error(msg);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const ACTIONS = ['click', 'type', 'select', 'upload', 'scroll', 'wait', 'submit'];
  const ACTION_LABELS = {
    click: '点击 click',
    type: '输入 type',
    select: '下拉选择 select',
    upload: '上传文件 upload',
    scroll: '滚动 scroll',
    wait: '等待 wait',
    submit: '提交 submit',
  };
  const STATUS_LABELS = {
    running: '运行中',
    waiting_confirm: '等待人工确认',
    waiting_user: '需要你手动处理',
    done: '运行完成',
    failed: '运行失败',
    stopped: '已停止',
  };
  const PENDING_ICONS = {
    pending: '·', running: '▶', ok: '✓', failed: '×', skipped: '–', waiting: '!',
  };

  /* 变量绑定留存底稿的取值（与后端 /api/autoop 契约一致） */
  const BIND_TEXT_OPTIONS = [
    ['', '不绑定（默认值/手动填写）'],
    ['mainTitle', '主标题'],
    ['summary', '简要说明'],
    ['body', '正文（内容段，含小标题）'],
    ['bodyText', '正文（纯文字）'],
    ['tags', '页面四角文案'],
    ['action', '行动卡'],
    ['risk', '风险提示'],
    ['allText', '全部文字'],
    ['product', '产品名称（平台选产品用）'],
    ['productFull', '产品全称（含所选份额）'],
    ['productCode', '基金代码（按所选份额）'],
    ['shareClass', '份额类别（如 A类/C类）'],
    ['shareClassCode', '份额字母（A/C）'],
    ['sec:1', '内容段 1'],
    ['sec:2', '内容段 2'],
    ['sec:3', '内容段 3'],
    ['sec:4', '内容段 4'],
    ['sec:5', '内容段 5'],
    ['sec:6', '内容段 6'],
    ['sec:7', '内容段 7'],
    ['sec:8', '内容段 8'],
  ];
  const BIND_FILE_OPTIONS = [
    ['', '不绑定（运行时选择文件）'],
    ['baseImage', '底图（自动取所选底稿的底图）'],
  ];
  /* 产品/份额绑定：由「从留存底稿发布」面板选择的产品与份额提供取值 */
  const PRODUCT_BINDS = ['product', 'productFull', 'productCode'];
  const SHARE_BINDS = ['shareClass', 'shareClassCode'];
  function normalizeBind(type, bind) {
    const list = type === 'file' ? BIND_FILE_OPTIONS : BIND_TEXT_OPTIONS;
    const b = String(bind || '');
    return list.some((x) => x[0] === b) ? b : '';
  }

  /* ================= 全局状态 ================= */
  const state = {
    health: null,
    settings: null,
    flows: [],
    current: null,
    original: null,
    dirty: false,
    collapsed: new Set(),
    run: null,
    runPollTimer: null,
    shownPendingKey: '',
    runValues: {},
    uploadStates: {},
    videoFile: null,
    learning: false,
    jobId: '',
    jobPollTimer: null,
    jobTimer: null,
    jobStartAt: 0,
    recording: null,
    recTimer: null,
    embedInfo: null,
    embedFrameReady: false,
    embedChooserPending: false,
    embedEs: null,
    embedTimer: null,
    patchReloadedFor: '',
    // 从留存底稿发布
    drafts: [],
    draftsLoaded: false,
    draftsError: '',
    draftId: '',
    draftDetail: null,
    draftDetailLoading: false,
    draftDetailError: '',
    queryDraftId: '',
    queryFlowId: '',
    isEmbed: false,
    contentType: 'draft',
    communityArticles: [],
    communityLoaded: false,
    communityError: '',
    communityArticleId: '',
    communityDetail: null,
    communityDetailLoading: false,
    communityDetailError: '',
    draftQueryWarn: '',
    publishFlowsDetails: {},
    publishFlowId: '',
    publishFlowUserPicked: false,
    publishReady: false,
    publishMode: 'ai',
    publishing: false,
    publishRunId: '',
    // 产品库与份额（从留存底稿发布）
    products: [],
    productsLoaded: false,
    productsError: '',
    productsSource: '',
    productsUpdatedAt: '',
    productMatch: null,
    publishProductId: '',
    publishProductUserPicked: false,
    publishShareClass: '',
    productPickHint: '',
    // 批次（A类+C类 连续两遍）
    batchId: '',
    batch: null,
    batchPollTimer: null,
    aiStepsKey: '',
    aiLogsKey: '',
    // 内嵌浏览器中文输入栏 IME 组合态
    imeComposing: false,
  };

  /* ================= 健康状态与设置 ================= */
  async function refreshHealth() {
    try {
      state.health = await api('/health');
    } catch (e) {
      state.health = null;
    }
    renderHealth();
    renderLearnWarn();
  }

  function renderHealth() {
    const box = $('healthPills');
    const h = state.health;
    if (!h) {
      box.innerHTML = '<span class="pill err"><span class="dot"></span>服务未连接</span>';
      return;
    }
    const items = [];
    items.push({
      cls: h.ffmpeg && h.ffmpeg.ok ? 'ok' : 'err',
      text: h.ffmpeg && h.ffmpeg.ok ? 'ffmpeg 就绪' : 'ffmpeg 未找到',
      title: (h.ffmpeg && h.ffmpeg.path) || '未找到可用的 ffmpeg，请在设置中填写路径',
    });
    items.push({
      cls: h.edge && h.edge.ok ? 'ok' : 'err',
      text: h.edge && h.edge.ok ? 'Edge 就绪' : 'Edge 未找到',
      title: (h.edge && h.edge.path) || '未找到本机 Edge 浏览器',
    });
    items.push({
      cls: h.ai && h.ai.configured ? 'ok' : 'warn',
      text: h.ai && h.ai.configured ? ('AI 已配置 · ' + esc(h.ai.visionModel)) : 'AI 未配置',
      title: (h.ai && h.ai.configured) ? ('接口：' + h.ai.baseUrl) : '请在设置中配置多模态模型接口',
    });
    if (h.aiOps) {
      items.push({
        cls: h.aiOps.ok ? 'ok' : 'err',
        text: h.aiOps.ok ? 'AI 实时操作就绪' : 'AI 实时操作未就绪',
        title: h.aiOps.ok
          ? ('browser-use ' + (h.aiOps.browserUse || '') + ' · Python ' + (h.aiOps.version || ''))
          : (h.aiOps.error || '未找到 browser-use 环境'),
      });
    }
    box.innerHTML = items.map((it) =>
      '<span class="pill ' + it.cls + '" title="' + esc(it.title) + '"><span class="dot"></span>' + it.text + '</span>'
    ).join('');
    renderRecUI();
  }

  function renderLearnWarn() {
    const el = $('learnWarn');
    const h = state.health;
    const msgs = [];
    if (h && !(h.ffmpeg && h.ffmpeg.ok)) msgs.push('未找到 ffmpeg，视频抽帧不可用，请在设置中填写 ffmpeg 路径。');
    if (h && !(h.ai && h.ai.configured)) msgs.push('AI 未配置，无法解析视频，请先在设置中填写接口地址、API Key 与视觉模型。');
    if (!h) msgs.push('本地服务未连接，请确认已启动 start.bat。');
    if (msgs.length) {
      el.textContent = msgs.join(' ');
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
    updateLearnButton();
  }

  async function loadSettings() {
    try {
      const r = await api('/settings');
      state.settings = r.settings;
    } catch (e) {
      state.settings = null;
    }
  }

  function openSettingsModal() {
    const s = state.settings || {};
    const sourceText = s.source === 'lab'
      ? '试验版设置（data/config.json）'
      : '工作台 AI 配置（做持营AI化/data/profile/ai-config.json）';
    const keyHint = s.apiKeySet
      ? ('当前已配置：' + esc(s.apiKeyMasked || '******') + '，留空保持不变')
      : '当前未配置，请填写 API Key';
    const html =
      '<div class="modal-mask" data-modal="settings">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-label="设置">' +
          '<div class="modal-head"><h3>设置</h3><button class="modal-close" type="button" data-act="close-modal" aria-label="关闭">×</button></div>' +
          '<div class="modal-body">' +
            '<div class="settings-form">' +
              '<p class="form-note">当前 AI 配置来源：<strong>' + esc(sourceText) + '</strong>。在下方填写并保存后，将改用试验版自己的配置。</p>' +
              '<label class="field"><span>AI 接口地址（baseUrl）</span><input type="text" id="setBaseUrl" placeholder="https://…/v1" value="' + esc(s.baseUrl || '') + '"></label>' +
              '<label class="field"><span>API Key</span><input type="password" id="setApiKey" placeholder="' + keyHint + '" autocomplete="off"></label>' +
              '<label class="field"><span>AI 模型（visionModel，视频解析与 AI 实时操作共用）</span><input type="text" id="setVisionModel" placeholder="需支持图片输入与工具调用，例如 gemini-4-hydrogen / deepseek-flash" value="' + esc(s.visionModel || '') + '"></label>' +
              '<label class="field"><span>ffmpeg 路径（留空自动查找）</span><input type="text" id="setFfmpeg" placeholder="例如 C:\\…\\ffmpeg.exe" value="' + esc(s.ffmpegPath || '') + '"></label>' +
              '<div class="grid2">' +
                '<label class="field"><span>抽帧频率（帧/秒）</span><input type="number" id="setFps" min="0.1" max="2" step="0.1" value="' + esc(s.frameFps || 0.5) + '"></label>' +
                '<label class="field"><span>最多送给 AI 的帧数</span><input type="number" id="setMaxFrames" min="4" max="60" step="1" value="' + esc(s.maxFrames || 24) + '"></label>' +
              '</div>' +
              '<label class="check"><input type="checkbox" id="setKeepOpen"' + (s.keepBrowserOpen ? ' checked' : '') + '> 运行结束后保留工作浏览器窗口（下次运行直接接管你打开的页面）</label>' +
            '</div>' +
          '</div>' +
          '<div class="modal-foot">' +
            '<button class="btn" type="button" data-act="close-modal">取消</button>' +
            '<button class="btn primary" type="button" id="btnSaveSettings">保存设置</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    const root = $('modalRoot');
    root.innerHTML = html;
    root.querySelector('#btnSaveSettings').addEventListener('click', async () => {
      const payload = {
        baseUrl: $('setBaseUrl').value.trim(),
        apiKey: $('setApiKey').value.trim(),
        visionModel: $('setVisionModel').value.trim(),
        ffmpegPath: $('setFfmpeg').value.trim(),
        frameFps: Number($('setFps').value),
        maxFrames: Number($('setMaxFrames').value),
        keepBrowserOpen: $('setKeepOpen').checked,
      };
      try {
        const r = await api('/settings', { method: 'POST', body: payload });
        state.settings = r.settings;
        root.innerHTML = '';
        toast('设置已保存', 'ok');
        await refreshHealth();
      } catch (e) {
        toast('保存设置失败：' + e.message, 'err');
      }
    });
  }

  /* ================= 流程列表与加载 ================= */
  async function refreshFlows() {
    try {
      const r = await api('/flows');
      state.flows = r.flows || [];
    } catch (e) {
      state.flows = [];
    }
    renderFlowList();
    // 同步刷新「从留存底稿发布」的流程下拉与变量绑定详情
    await loadPublishFlows();
  }

  function renderFlowList() {
    const box = $('flowList');
    if (!state.flows.length) {
      box.innerHTML = '<div class="empty-mini">还没有流程，点上方「示例」或上传视频开始学习</div>';
      return;
    }
    const curId = state.current && state.current.id;
    box.innerHTML = state.flows.map((f) =>
      '<div class="flow-item' + (f.id === curId ? ' active' : '') + '" data-flow-id="' + esc(f.id) + '">' +
        '<div class="fi-main">' +
          '<div class="fi-name">' + esc(f.name || '未命名流程') + '</div>' +
          '<div class="fi-meta">' + f.stepCount + ' 步 · ' + f.variableCount + ' 个变量 · ' + esc(relTime(f.updatedAt)) + '</div>' +
        '</div>' +
        '<button class="fi-del" type="button" data-act="del-flow" data-flow-id="' + esc(f.id) + '" title="删除流程" aria-label="删除流程">' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>' +
        '</button>' +
      '</div>'
    ).join('');
  }

  function normalizeFlow(flow) {
    const f = clone(flow || {});
    f.name = String(f.name || '未命名流程');
    f.description = String(f.description || '');
    f.startUrl = String(f.startUrl || '');
    f.variables = Array.isArray(f.variables) ? f.variables : [];
    f.steps = Array.isArray(f.steps) ? f.steps : [];
    f.variables.forEach((v) => {
      v.key = String(v.key || '');
      v.label = String(v.label || '');
      v.type = v.type === 'file' ? 'file' : 'text';
      v.defaultValue = String(v.defaultValue || '');
      v.required = v.required !== false;
      // 兼容旧数据缺失 bind；类型与绑定不匹配时清空
      v.bind = normalizeBind(v.type, v.bind);
    });
    f.steps.forEach((s) => {
      s._uid = s._uid || uid('s');
      s.action = ACTIONS.includes(s.action) ? s.action : 'click';
      s.label = String(s.label || '');
      s.target = s.target && typeof s.target === 'object' ? s.target : {};
      s.target.text = String(s.target.text || '');
      s.target.selector = String(s.target.selector || '');
      s.target.placeholder = String(s.target.placeholder || '');
      s.value = String(s.value || '');
      s.waitFor = String(s.waitFor || '');
      s.verify = String(s.verify || '');
      s.confirm = !!s.confirm || s.action === 'submit';
      s.timeoutMs = Number(s.timeoutMs) || 15000;
    });
    return f;
  }

  function confirmDiscard() {
    if (!state.dirty) return true;
    return window.confirm('当前流程有未保存的修改，确定放弃这些修改吗？');
  }

  async function selectFlow(id, opts) {
    if (!opts || !opts.force) {
      if (state.dirty && state.current && state.current.id === id) return;
      if (state.current && state.current.id !== id && !confirmDiscard()) return;
    }
    // 运行中切换流程时保留运行状态与轮询，避免运行孤儿化（无法停止/确认）
    if (!runActive()) {
      stopRunPoll();
      state.run = null;
      state.shownPendingKey = '';
    }
    let flow = null;
    try {
      const r = await api('/flows/' + encodeURIComponent(id));
      flow = r.flow;
    } catch (e) {
      toast('打开流程失败：' + e.message, 'err');
      return;
    }
    state.current = normalizeFlow(flow);
    state.original = clone(state.current);
    state.dirty = false;
    state.runValues = {};
    state.uploadStates = {};
    state.collapsed = new Set();
    try { localStorage.setItem('autoop.flowId', state.current.id); } catch (e) { /* ignore */ }
    $('emptyState').classList.add('hidden');
    $('editor').classList.remove('hidden');
    renderFlowList();
    renderEditor();
    renderRunPanel();
    renderRunOutput();
    // 发布面板的流程选择：用户未手动改过时跟随当前正在编辑的流程
    if (!state.publishFlowUserPicked && !state.queryFlowId && state.publishFlowsDetails[state.current.id]) {
      state.publishFlowId = state.current.id;
      const psel = $('publishFlowSelect');
      if (psel) psel.value = state.publishFlowId;
      renderPublishPreview();
    }
  }

  function clearSelection() {
    if (!runActive()) {
      stopRunPoll();
      state.run = null;
    }
    state.current = null;
    state.original = null;
    state.dirty = false;
    $('editor').classList.add('hidden');
    $('emptyState').classList.remove('hidden');
    try { localStorage.removeItem('autoop.flowId'); } catch (e) { /* ignore */ }
    renderFlowList();
  }

  function markDirty() {
    state.dirty = true;
    $('dirtyDot').classList.remove('hidden');
  }

  async function createFlow(preset) {
    if (!confirmDiscard()) return;
    try {
      const body = preset ? { preset: 'demo-shop' } : { name: '新建流程', description: '', startUrl: '/autoop/demo-shop.html', variables: [], steps: [] };
      const r = await api('/flows', { method: 'POST', body });
      await refreshFlows();
      await selectFlow(r.flow.id, { force: true });
      toast(preset ? '已创建示例流程，可先选主图文件后试运行' : '已创建空白流程', 'ok');
    } catch (e) {
      toast('创建流程失败：' + e.message, 'err');
    }
  }

  /* ================= 编辑器渲染 ================= */
  function renderEditor() {
    const f = state.current;
    if (!f) return;
    $('flowName').value = f.name;
    $('flowStartUrl').value = f.startUrl;
    $('flowDesc').value = f.description;
    $('dirtyDot').classList.toggle('hidden', !state.dirty);
    renderVars();
    renderSteps();
    renderRunVars();
    updateToggleAllLabel();
    renderEmbedState();
  }

  function updateToggleAllLabel() {
    const btn = $('btnToggleAll');
    if (!btn) return;
    const f = state.current;
    const anyOpen = !!(f && f.steps && f.steps.some((s) => !state.collapsed.has(s._uid)));
    btn.textContent = anyOpen ? '全部折叠' : '全部展开';
  }

  function renderVars() {
    const box = $('varList');
    const vars = state.current.variables;
    if (!vars.length) {
      box.innerHTML = '<div class="var-empty">还没有变量。可在步骤的输入值里用 {{变量名}} 引用，保存时会自动补全未定义变量。</div>';
      return;
    }
    box.innerHTML = vars.map((v, i) => {
      const bindOpts = (v.type === 'file' ? BIND_FILE_OPTIONS : BIND_TEXT_OPTIONS).map((opt) =>
        '<option value="' + esc(opt[0]) + '"' + (v.bind === opt[0] ? ' selected' : '') + '>' + esc(opt[1]) + '</option>'
      ).join('');
      return (
        '<div class="var-row">' +
          '<input type="text" data-var-field="key" data-vi="' + i + '" value="' + esc(v.key) + '" placeholder="英文 key">' +
          '<input type="text" data-var-field="label" data-vi="' + i + '" value="' + esc(v.label) + '" placeholder="中文标签">' +
          '<select data-var-field="type" data-vi="' + i + '">' +
            '<option value="text"' + (v.type !== 'file' ? ' selected' : '') + '>文本</option>' +
            '<option value="file"' + (v.type === 'file' ? ' selected' : '') + '>文件</option>' +
          '</select>' +
          '<select class="var-bind" data-var-field="bind" data-vi="' + i + '" title="绑定留存底稿后，自动发布时该变量会自动填入选中的留存底稿对应文段">' + bindOpts + '</select>' +
          '<input type="text" data-var-field="defaultValue" data-vi="' + i + '" value="' + esc(v.defaultValue) + '" placeholder="' + (v.type === 'file' ? '文件由运行时选择' : '默认值') + '"' + (v.type === 'file' ? ' disabled' : '') + '>' +
          '<label class="check" title="必填"><input type="checkbox" data-var-field="required" data-vi="' + i + '"' + (v.required ? ' checked' : '') + '></label>' +
          '<button class="var-del" type="button" data-act="del-var" data-vi="' + i + '" title="删除变量" aria-label="删除变量">' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>' +
          '</button>' +
        '</div>'
      );
    }).join('');
  }

  function stepCardHtml(s, i, total) {
    const collapsed = state.collapsed.has(s._uid);
    const isSubmit = s.action === 'submit';
    const confirmOn = isSubmit || !!s.confirm;
    const actionOpts = ACTIONS.map((a) =>
      '<option value="' + a + '"' + (s.action === a ? ' selected' : '') + '>' + esc(ACTION_LABELS[a] || a) + '</option>'
    ).join('');
    const valueHint = s.action === 'upload' ? '文件变量，如 {{mainImage}}'
      : s.action === 'scroll' ? '滚动像素，如 600'
      : s.action === 'wait' ? '等待毫秒数，如 1000'
      : s.action === 'select' ? '选项文本或 {{变量}}'
      : s.action === 'type' ? '输入内容或 {{变量}}'
      : '可选';
    return (
      '<div class="step-card' + (collapsed ? ' collapsed' : '') + (confirmOn ? ' confirm-flag' : '') + '" data-uid="' + esc(s._uid) + '">' +
        '<div class="step-head">' +
          '<span class="step-no">' + (i + 1) + '</span>' +
          '<input type="text" class="step-label" data-step-field="label" data-si="' + i + '" value="' + esc(s.label) + '" placeholder="步骤说明（如：填写商品标题）" maxlength="120">' +
          '<select class="step-action" data-step-field="action" data-si="' + i + '" aria-label="步骤动作">' + actionOpts + '</select>' +
          '<button class="step-icon-btn" type="button" data-act="step-up" data-si="' + i + '" title="上移"' + (i === 0 ? ' disabled' : '') + '>' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg></button>' +
          '<button class="step-icon-btn" type="button" data-act="step-down" data-si="' + i + '" title="下移"' + (i === total - 1 ? ' disabled' : '') + '>' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></button>' +
          '<button class="step-icon-btn" type="button" data-act="step-toggle" data-si="' + i + '" title="' + (collapsed ? '展开' : '折叠') + '">' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + (collapsed ? '<polyline points="6 9 12 15 18 9"></polyline>' : '<polyline points="18 15 12 9 6 15"></polyline>') + '</svg></button>' +
          '<button class="step-icon-btn del" type="button" data-act="step-del" data-si="' + i + '" title="删除步骤">' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg></button>' +
        '</div>' +
        '<div class="step-body">' +
          '<div class="step-grid-3">' +
            '<label class="field"><span>可见文本 / 标签文字</span><input type="text" data-step-field="target.text" data-si="' + i + '" value="' + esc(s.target.text) + '" placeholder="如：提交发布"></label>' +
            '<label class="field"><span>CSS 选择器（可选）</span><input type="text" data-step-field="target.selector" data-si="' + i + '" value="' + esc(s.target.selector) + '" placeholder="如：#title"></label>' +
            '<label class="field"><span>输入框占位符（可选）</span><input type="text" data-step-field="target.placeholder" data-si="' + i + '" value="' + esc(s.target.placeholder) + '" placeholder="如：请输入商品标题"></label>' +
          '</div>' +
          '<div class="step-grid-2">' +
            '<label class="field"><span>输入值 / 选择项</span><input type="text" data-step-field="value" data-si="' + i + '" value="' + esc(s.value) + '" placeholder="' + esc(valueHint) + '"></label>' +
            '<label class="field"><span>动作后等待出现（可选）</span><input type="text" data-step-field="waitFor" data-si="' + i + '" value="' + esc(s.waitFor) + '" placeholder="如：发布成功"></label>' +
          '</div>' +
          '<div class="step-grid-2">' +
            '<label class="field"><span>校验文本（可选，动作后页面上应出现）</span><input type="text" data-step-field="verify" data-si="' + i + '" value="' + esc(s.verify) + '" placeholder="如：连衣裙"></label>' +
            '<label class="field"><span>人工确认</span>' +
              '<span style="display:flex;align-items:center;gap:8px;height:30px">' +
                '<label class="check"><input type="checkbox" data-step-field="confirm" data-si="' + i + '"' + (confirmOn ? ' checked' : '') + (isSubmit ? ' disabled' : '') + '> 执行前需要人工确认</label>' +
                (isSubmit ? '<span class="force-note">提交动作强制确认</span>' : '') +
              '</span>' +
            '</label>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function renderSteps() {
    const box = $('stepList');
    const steps = state.current.steps;
    if (!steps.length) {
      box.innerHTML = '<div class="steps-empty">还没有步骤，点右上角「+ 添加步骤」，或上传操作录屏让 AI 自动生成。</div>';
      return;
    }
    box.innerHTML = steps.map((s, i) => stepCardHtml(s, i, steps.length)).join('');
  }

  function flowPayload(f) {
    return {
      name: f.name,
      description: f.description,
      startUrl: f.startUrl,
      variables: f.variables.map((v) => ({
        key: v.key,
        label: v.label,
        type: v.type === 'file' ? 'file' : 'text',
        defaultValue: v.defaultValue,
        required: !!v.required,
        bind: normalizeBind(v.type, v.bind),
      })),
      steps: f.steps.map((s) => ({
        action: s.action,
        label: s.label,
        target: {
          text: s.target.text,
          selector: s.target.selector,
          placeholder: s.target.placeholder,
          index: Number(s.target.index) || 0,
        },
        value: s.value,
        waitFor: s.waitFor,
        verify: s.verify,
        confirm: !!s.confirm || s.action === 'submit',
        timeoutMs: Number(s.timeoutMs) || 15000,
      })),
    };
  }

  async function saveCurrent(silent) {
    const f = state.current;
    if (!f) return false;
    try {
      const oldUids = f.steps.map((s) => s._uid);
      const oldCollapsed = state.collapsed;
      const r = await api('/flows/' + encodeURIComponent(f.id), { method: 'PUT', body: flowPayload(f) });
      const next = normalizeFlow(r.flow);
      // 尽量沿用原步骤的折叠状态
      const nextCollapsed = new Set();
      next.steps.forEach((s, i) => {
        if (oldUids[i] && oldCollapsed.has(oldUids[i])) nextCollapsed.add(s._uid);
      });
      state.current = next;
      state.collapsed = nextCollapsed;
      state.original = clone(next);
      state.dirty = false;
      renderEditor();
      renderFlowList();
      await refreshFlows();
      if (!silent) toast('流程已保存', 'ok');
      return true;
    } catch (e) {
      toast('保存失败：' + e.message, 'err');
      return false;
    }
  }

  function resetCurrent() {
    if (!state.current || !state.original) return;
    if (state.dirty && !window.confirm('确定放弃当前未保存的修改吗？')) return;
    const copy = normalizeFlow(state.original);
    // 保留原有 _uid，避免折叠状态全部重置
    copy.steps.forEach((s, i) => { if (state.current.steps[i]) s._uid = state.current.steps[i]._uid; });
    state.current = copy;
    state.dirty = false;
    renderEditor();
  }

  function addVariable() {
    const f = state.current;
    if (!f) return;
    let n = f.variables.length + 1;
    let key = 'var_' + n;
    const used = new Set(f.variables.map((v) => v.key));
    while (used.has(key)) { n++; key = 'var_' + n; }
    f.variables.push({ key, label: '新变量', type: 'text', defaultValue: '', required: true, bind: '' });
    markDirty();
    renderVars();
    renderRunVars();
  }

  function addStep() {
    const f = state.current;
    if (!f) return;
    f.steps.push({
      _uid: uid('s'),
      action: 'click',
      label: '步骤 ' + (f.steps.length + 1),
      target: { text: '', selector: '', placeholder: '', index: 0 },
      value: '', waitFor: '', verify: '', confirm: false, timeoutMs: 15000,
    });
    markDirty();
    renderSteps();
    updateToggleAllLabel();
    const box = $('stepList');
    const last = box.lastElementChild;
    if (last) {
      last.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const inp = last.querySelector('.step-label');
      if (inp) inp.focus();
    }
  }

  function handleEditorClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const f = state.current;
    if (act === 'del-var') {
      if (!f) return;
      const i = Number(btn.dataset.vi);
      if (Number.isInteger(i) && f.variables[i]) {
        f.variables.splice(i, 1);
        markDirty();
        renderVars();
        renderRunVars();
      }
      return;
    }
    if (act === 'step-toggle') {
      const i = Number(btn.dataset.si);
      const s = f && f.steps[i];
      if (!s) return;
      if (state.collapsed.has(s._uid)) state.collapsed.delete(s._uid); else state.collapsed.add(s._uid);
      renderSteps();
      updateToggleAllLabel();
      return;
    }
    if (act === 'step-up' || act === 'step-down') {
      if (!f) return;
      const i = Number(btn.dataset.si);
      const j = act === 'step-up' ? i - 1 : i + 1;
      if (j < 0 || j >= f.steps.length) return;
      const tmp = f.steps[i];
      f.steps[i] = f.steps[j];
      f.steps[j] = tmp;
      markDirty();
      renderSteps();
      return;
    }
    if (act === 'step-del') {
      if (!f) return;
      const i = Number(btn.dataset.si);
      if (!f.steps[i]) return;
      if (!window.confirm('确定删除第 ' + (i + 1) + ' 步「' + (f.steps[i].label || f.steps[i].action) + '」吗？')) return;
      f.steps.splice(i, 1);
      markDirty();
      renderSteps();
      updateToggleAllLabel();
      return;
    }
  }

  function handleEditorInput(e) {
    const f = state.current;
    if (!f) return;
    const t = e.target;
    if (t.id === 'flowName') { f.name = t.value; markDirty(); return; }
    if (t.id === 'flowStartUrl') { f.startUrl = t.value; markDirty(); return; }
    if (t.id === 'flowDesc') { f.description = t.value; markDirty(); return; }

    const varField = t.dataset && t.dataset.varField;
    if (varField) {
      const i = Number(t.dataset.vi);
      const v = f.variables[i];
      if (!v) return;
      if (varField === 'required') { v.required = t.checked; markDirty(); return; }
      if (varField === 'key') {
        const oldKey = v.key;
        const newKey = t.value;
        // 变量改名时迁移已填写的运行值，避免丢失
        if (oldKey !== newKey && state.runValues[oldKey]) {
          if (!state.runValues[newKey]) state.runValues[newKey] = state.runValues[oldKey];
          delete state.runValues[oldKey];
        }
        v.key = newKey;
        markDirty();
        return;
      }
      if (varField === 'type') {
        v.type = t.value === 'file' ? 'file' : 'text';
        if (v.type === 'file') v.defaultValue = '';
        // 类型切换时清掉不兼容的绑定（文本可绑文段，文件只能绑底图）
        v.bind = normalizeBind(v.type, v.bind);
        markDirty();
        renderVars();
        renderRunVars();
        return;
      }
      if (varField === 'bind') {
        v.bind = normalizeBind(v.type, t.value);
        if (t.value !== v.bind) t.value = v.bind;
        markDirty();
        return;
      }
      v[varField] = t.value;
      markDirty();
      return;
    }

    const stepField = t.dataset && t.dataset.stepField;
    if (stepField) {
      const i = Number(t.dataset.si);
      const s = f.steps[i];
      if (!s) return;
      if (stepField === 'confirm') {
        if (s.action === 'submit') { s.confirm = true; return; }
        s.confirm = t.checked;
        markDirty();
        renderSteps();
        return;
      }
      if (stepField === 'action') {
        s.action = ACTIONS.includes(t.value) ? t.value : 'click';
        if (s.action === 'submit') s.confirm = true;
        markDirty();
        renderSteps();
        return;
      }
      if (stepField.indexOf('target.') === 0) {
        s.target[stepField.slice(7)] = t.value;
      } else {
        s[stepField] = t.value;
      }
      markDirty();
    }
  }

  /* ================= 运行变量表单 ================= */
  function ensureRunValue(v) {
    let rv = state.runValues[v.key];
    if (!rv) {
      rv = v.type === 'file'
        ? { path: '', name: '', size: 0, state: 'idle', msg: '' }
        : { value: v.defaultValue || '' };
      state.runValues[v.key] = rv;
    }
    return rv;
  }

  function renderRunVars() {
    const box = $('runVars');
    const f = state.current;
    if (!f) { box.innerHTML = ''; return; }
    if (!f.variables.length) {
      box.innerHTML = '<div class="hint" style="margin:0;grid-column:1/-1">该流程没有变量，运行时将直接按步骤执行。</div>';
      return;
    }
    box.innerHTML = f.variables.map((v, i) => {
      const rv = ensureRunValue(v);
      const star = v.required ? '<span class="req-star" title="必填">*</span>' : '';
      const head = '<div class="rv-label">' + star + esc(v.label || v.key) + ' <span class="rv-key">{{' + esc(v.key) + '}}</span></div>';
      if (v.type === 'file') {
        const cls = rv.state === 'ok' ? 'ok' : rv.state === 'err' ? 'err' : '';
        return (
          '<div class="run-var">' + head +
            '<div class="file-box"><input type="file" data-run-file="' + i + '" data-run-key="' + esc(v.key) + '"></div>' +
            '<div class="file-state ' + cls + '" data-run-file-state="' + i + '">' + esc(rv.msg || '请选择要上传的文件') + '</div>' +
          '</div>'
        );
      }
      return (
        '<div class="run-var">' + head +
          '<input type="text" data-run-key="' + esc(v.key) + '" data-run-text="' + i + '" value="' + esc(rv.value) + '" placeholder="' + esc(v.label || v.key) + '">' +
        '</div>'
      );
    }).join('');
  }

  function updateRunFileState(i, key) {
    const el = document.querySelector('[data-run-file-state="' + i + '"]');
    const rv = state.runValues[key];
    if (!el || !rv) return;
    el.className = 'file-state' + (rv.state === 'ok' ? ' ok' : rv.state === 'err' ? ' err' : '');
    el.textContent = rv.msg || '';
  }

  async function uploadRunFile(i, file) {
    const flowAtStart = state.current;
    const startFlowId = flowAtStart ? flowAtStart.id : '';
    const startKey = (flowAtStart && flowAtStart.variables[i]) ? flowAtStart.variables[i].key : '';
    if (!startKey) return;
    state.runValues[startKey] = { path: '', name: file.name, size: file.size, state: 'uploading', msg: '正在上传 ' + file.name + '…' };
    updateRunFileState(i, startKey);
    // 上传返回时若已切换流程，丢弃结果，避免污染其他流程的变量
    const stillSameFlow = () => !!(state.current && state.current.id === startFlowId);
    const keyOf = () => {
      const v = stillSameFlow() && state.current.variables[i];
      return (v && v.key) || startKey;
    };
    try {
      const r = await api('/uploads?name=' + encodeURIComponent(file.name), {
        method: 'POST',
        body: file,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (!stillSameFlow()) return;
      const key = keyOf();
      if (key !== startKey) delete state.runValues[startKey];
      state.runValues[key] = {
        path: r.upload.path,
        name: r.upload.name,
        size: r.upload.size,
        state: 'ok',
        msg: '已上传：' + r.upload.name + '（' + fmtSize(r.upload.size) + '）',
      };
      updateRunFileState(i, key);
    } catch (e) {
      if (!stillSameFlow()) return;
      const key = keyOf();
      if (key !== startKey) delete state.runValues[startKey];
      state.runValues[key] = { path: '', name: file.name, size: file.size, state: 'err', msg: '上传失败：' + e.message };
      updateRunFileState(i, key);
      toast('文件上传失败：' + e.message, 'err');
    }
  }

  /* ================= 运行与轮询 ================= */
  function runActive() {
    return !!(state.run && ['running', 'waiting_confirm', 'waiting_user'].indexOf(state.run.status) >= 0);
  }

  function stopRunPoll() {
    if (state.runPollTimer) {
      clearTimeout(state.runPollTimer);
      state.runPollTimer = null;
    }
  }

  function renderRunPanelState() {
    const run = state.run;
    const badge = $('runBadge');
    const badgeText = $('runBadgeText');
    const btnRun = $('btnRun');
    const btnStop = $('btnStop');
    if (!run) {
      badge.classList.add('hidden');
      btnRun.disabled = false;
      btnStop.classList.add('hidden');
      return;
    }
    badge.classList.remove('hidden');
    badge.className = 'run-badge ' + run.status;
    badge.querySelector('.dot').style.display = '';
    badgeText.textContent = STATUS_LABELS[run.status] || run.status;
    const active = runActive();
    btnRun.disabled = active;
    btnStop.classList.toggle('hidden', !active);
  }

  function renderRunPanel() {
    renderRunVars();
    renderRunPanelState();
    renderRunOutput();
  }

  function renderRunOutput() {
    const run = state.run;
    const out = $('runOutput');
    if (!run) {
      out.classList.add('hidden');
      renderPublishRunNote();
      renderAiProgress();
      return;
    }
    out.classList.remove('hidden');

    const steps = run.steps || [];
    const total = steps.length;
    const finished = steps.filter((s) => ['ok', 'failed', 'skipped'].indexOf(s.status) >= 0).length;
    const pct = total ? Math.round((finished / total) * 100) : 0;
    const prog = $('runProgress');
    prog.className = 'run-progress' + (run.status === 'done' ? ' done' : (run.status === 'failed' ? ' failed' : ''));
    prog.querySelector('i').style.width = (run.status === 'done' ? 100 : pct) + '%';

    $('runSteps').innerHTML = steps.map((st, i) => {
      const icon = PENDING_ICONS[st.status] || '·';
      const cls = ['pending', 'running', 'ok', 'failed', 'skipped', 'waiting'].indexOf(st.status) >= 0 ? st.status : 'pending';
      const thumb = st.screenshot
        ? '<img class="rs-thumb" src="' + esc(st.screenshot) + '" alt="第 ' + (i + 1) + ' 步截图" data-preview="' + esc(st.screenshot) + '" data-preview-caption="第 ' + (i + 1) + ' 步执行后截图">'
        : '';
      const msg = st.message ? '<span class="rs-msg" title="' + esc(st.message) + '">' + esc(st.message) + '</span>' : '';
      return (
        '<div class="run-step ' + cls + '">' +
          '<span class="rs-icon">' + icon + '</span>' +
          '<span class="rs-label" title="' + esc(st.label) + '">' + (i + 1) + '. ' + esc(st.label) + '</span>' +
          msg + thumb +
        '</div>'
      );
    }).join('');

    const logs = run.logs || [];
    const logBox = $('runLogs');
    const nearBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 40;
    logBox.innerHTML = logs.length
      ? logs.map((l) =>
          '<div class="log-line ' + esc(l.level || 'info') + '"><span class="log-ts">' + esc(clockOf(l.ts)) + '</span><span class="log-msg">' + esc(l.msg) + '</span></div>'
        ).join('')
      : '<div class="log-empty">暂无日志</div>';
    if (nearBottom || logs.length <= 3) logBox.scrollTop = logBox.scrollHeight;

    const banner = $('runBanner');
    if (run.status === 'done') {
      banner.className = 'run-banner ok';
      banner.textContent = '流程已全部完成（结束时间 ' + clockOf(run.endedAt) + '）。' + (run.patch ? ' 已记住你的 ' + run.patch.count + ' 个人工操作并更新流程，下次运行会自动执行。' : '');
      banner.classList.remove('hidden');
    } else if (run.status === 'failed') {
      banner.className = 'run-banner err';
      banner.textContent = '运行失败：' + (run.error || '未知原因');
      banner.classList.remove('hidden');
    } else if (run.status === 'stopped') {
      banner.className = 'run-banner warn';
      banner.textContent = '运行已停止。';
      banner.classList.remove('hidden');
    } else if (run.status === 'waiting_confirm') {
      banner.className = 'run-banner warn';
      banner.textContent = (run.pending && run.pending.desktop)
        ? '已在电脑屏幕上弹出确认窗口，请在弹窗中点击「确认继续」或「取消并停止」。'
        : '等待你确认后才继续执行下一步，请在弹窗中确认。';
      banner.classList.remove('hidden');
    } else if (run.status === 'waiting_user') {
      banner.className = 'run-banner warn';
      banner.textContent = (run.pending && run.pending.desktop)
        ? '已在电脑屏幕上弹出处理窗口：请到浏览器里手动处理，完成后点击弹窗中的「我已完成，继续」，你的操作会被记住并更新流程。'
        : '某一步执行失败，等待你手动处理后选择继续或停止。';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
    renderRunPanelState();
    renderPublishRunNote();
    renderAiProgress();
  }

  async function pollRun(runId) {
    if (!runId) return;
    try {
      const r = await api('/runs/' + encodeURIComponent(runId));
      state.run = r.run;
    } catch (e) {
      stopRunPoll();
      // 轮询失败时更新界面，避免停在“运行中”假象
      if (state.run && state.run.id === runId && runActive()) {
        state.run.status = 'failed';
        state.run.error = '与本地服务失去联系：' + e.message;
        state.run.endedAt = new Date().toISOString();
        state.run.pending = null;
        closePendingModal();
        renderRunOutput();
        toast('运行状态轮询失败：' + e.message, 'err');
      }
      return;
    }
    if (!runActive() && state.run && state.run.patch && state.patchReloadedFor !== state.run.id) {
      state.patchReloadedFor = state.run.id;
      await afterManualPatch();
    }
    renderRunOutput();
    if (state.run && state.run.mode === 'ai') renderAiProgress();
    handlePendingModal();
    if (runActive()) {
      stopRunPoll();
      state.runPollTimer = setTimeout(() => pollRun(runId), 400);
    } else {
      stopRunPoll();
      closePendingModal();
    }
  }

  // 从服务端恢复正在运行的运行记录（例如刷新页面或启动时遇到 409）
  async function recoverActiveRun() {
    let savedBatchId = '';
    try { savedBatchId = localStorage.getItem('autoop.batchId') || ''; } catch (e) { savedBatchId = ''; }
    if (savedBatchId) {
      stopRunPoll();
      stopBatchPoll();
      state.batchId = savedBatchId;
      state.batch = { id: savedBatchId, mode: '', status: 'running', currentIndex: 0, currentRunId: '', passes: [] };
      const res = await pollBatch(savedBatchId);
      if (res && res.ok) {
        // 刷新后恢复的若是 AI 批次，自动切到 AI 模式显示实时进度框
        if (state.batch && state.batch.mode === 'ai') setPublishMode('ai');
        return true;
      }
      // 本地记录的批次已不可用（例如服务重启）：清掉后回退到单 run 恢复
      state.batchId = '';
      state.batch = null;
      state.publishRunId = '';
      state.run = null;
      clearBatchLocal();
    }
    try {
      const r = await api('/runs');
      const runId = r.activeRunId || '';
      if (!runId) return false;
      await pollRun(runId);
      if (state.run && state.run.id === runId && state.run.mode === 'ai') {
        // 没有本地批次记录但服务端有 AI 运行：恢复 AI 进度显示（有 batchId 时接着按批次轮询）
        state.publishRunId = runId;
        if (state.publishMode !== 'ai') setPublishMode('ai');
        const bid = state.run.batchId || '';
        if (bid) {
          stopRunPoll();
          stopBatchPoll();
          state.batchId = bid;
          state.batch = {
            id: bid, mode: 'ai', status: state.run.status || 'running',
            currentIndex: Number.isInteger(state.run.passIndex) ? state.run.passIndex : 0,
            currentRunId: runId, flowId: '', flowName: state.run.flowName || 'AI 实时操作',
            draftId: state.run.draftId || '', draftTitle: state.run.draftTitle || '',
            productId: state.run.productId || '', productName: state.run.productName || '',
            passes: [{
              index: Number.isInteger(state.run.passIndex) ? state.run.passIndex : 0,
              shareClass: state.run.shareClass || '', shareClassLabel: state.run.shareClassLabel || '',
              runId, status: state.run.status || 'running', error: state.run.error || '',
            }],
            startedAt: state.run.startedAt || null, endedAt: state.run.endedAt || null, error: state.run.error || null,
          };
          try { localStorage.setItem('autoop.batchId', bid); } catch (e) { /* ignore */ }
          const res2 = await pollBatch(bid);
          if (res2 && res2.ok) return true;
          // 批次接口不可用：退回单 run 轮询
          state.batchId = '';
          state.batch = null;
          clearBatchLocal();
          if (runActive()) { stopRunPoll(); state.runPollTimer = setTimeout(() => pollRun(runId), 400); }
          renderRunOutput();
        }
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function closePendingModal() {
    const root = $('pendingRoot');
    if (root) root.innerHTML = '';
    // 复位去重 key，确保恢复/重试后同一待确认步骤能再次弹出
    state.shownPendingKey = '';
  }

  function handlePendingModal() {
    const run = state.run;
    if (!run || !run.pending) {
      state.shownPendingKey = '';
      closePendingModal();
      return;
    }
    const p = run.pending;
    // 电脑屏幕上已弹出原生窗口时，网页不再重复弹窗
    if (p.desktop) { state.shownPendingKey = ''; closePendingModal(); return; }
    const key = run.id + ':' + p.type + ':' + p.stepIndex + ':' + p.message;
    if (key === state.shownPendingKey) return;
    state.shownPendingKey = key;

    const isManual = p.type === 'manual';
    const title = isManual ? '需要你手动处理' : '提交前确认';
    const tag = isManual ? '人工介入' : '提交前确认';
    const okText = isManual ? '我已完成，继续' : '确认继续';
    const cancelText = isManual ? '停止运行' : '取消并停止';
    const html =
      '<div class="pending-float" data-pending="1">' +
        '<div class="pending-card" id="pendingCard">' +
          '<div class="pending-head">' +
            '<div class="pending-title"><span class="pending-tag">' + esc(tag) + '</span><span>' + esc(title) + '</span></div>' +
            '<button class="btn sm" type="button" id="btnPendingToggle" title="收起/展开确认框">收起</button>' +
          '</div>' +
          '<div class="pending-content" id="pendingContent">' +
            '<p class="pending-step">第 ' + (Number(p.stepIndex) + 1) + ' 步 · ' + esc(p.stepLabel || '') + '</p>' +
            '<p class="pending-msg">' + esc(p.message || '') + '</p>' +
            '<div class="pending-tip">不会遮挡内嵌浏览器：可以先在内嵌浏览器里检查或手动处理，再在这里点按钮。</div>' +
            '<div class="pending-foot">' +
              '<button class="btn danger" type="button" id="btnPendingCancel">' + esc(cancelText) + '</button>' +
              '<button class="btn primary" type="button" id="btnPendingOk">' + esc(okText) + '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    $('pendingRoot').innerHTML = html;
    $('btnPendingOk').addEventListener('click', () => respondPending(run.id, true));
    $('btnPendingCancel').addEventListener('click', () => respondPending(run.id, false));
    $('btnPendingToggle').addEventListener('click', () => {
      const card = $('pendingCard');
      if (!card) return;
      const collapsed = card.classList.toggle('collapsed');
      $('btnPendingToggle').textContent = collapsed ? '展开' : '收起';
    });
  }

  async function respondPending(runId, approve) {
    closePendingModal();
    try {
      await api('/runs/' + encodeURIComponent(runId) + '/confirm', { method: 'POST', body: { approve: !!approve } });
    } catch (e) {
      toast('提交确认失败：' + e.message, 'err');
    }
    // 状态可能已变化，立即拉一次；pending 清空后允许下次再弹
    if (state.run && state.run.id === runId) state.run.pending = null;
    state.shownPendingKey = '';
    refreshCurrentRun(runId, 250);
  }

  async function resumeRunFromCheckpoint(runId) {
    if (!runId) return;
    const btn = document.querySelector('#aiPendingActions [data-ai-act="resume"]');
    if (btn) { btn.disabled = true; btn.textContent = '正在恢复…'; }
    try {
      const r = await api('/runs/' + encodeURIComponent(runId) + '/resume', { method: 'POST' });
      const resid = (r && r.runId) || runId;
      const bid = (r && r.batchId) || '';
      stopRunPoll();
      stopBatchPoll();
      state.shownPendingKey = '';
      state.publishRunId = resid;
      if (state.publishMode !== 'ai') setPublishMode('ai');
      state.run = Object.assign({}, (state.run && state.run.id === resid) ? state.run : {}, {
        id: resid, mode: 'ai', status: 'running', pending: null, error: null,
      });
      if (bid) {
        const shell = (state.batch && state.batch.id === bid) ? state.batch : {
          id: bid, mode: 'ai', status: 'running',
          currentIndex: Number.isInteger(state.run.passIndex) ? state.run.passIndex : 0,
          currentRunId: resid, passes: [],
        };
        shell.status = 'running';
        shell.error = null;
        shell.endedAt = null;
        shell.currentRunId = resid;
        state.batchId = bid;
        state.batch = shell;
        try { localStorage.setItem('autoop.batchId', bid); } catch (e) { /* ignore */ }
        toast('已从断点继续运行', 'ok');
        pollBatch(bid);
      } else {
        state.batchId = '';
        state.batch = null;
        toast('已从断点继续运行', 'ok');
        pollRun(resid);
      }
    } catch (e) {
      toast('从断点继续失败：' + (e && e.message ? e.message : '未知原因'), 'err');
      const b2 = document.querySelector('#aiPendingActions [data-ai-act="resume"]');
      if (b2) { b2.disabled = false; b2.textContent = '从断点继续'; }
    }
  }

  async function startRun() {
    const f = state.current;
    if (!f || runActive()) return;
    if (state.dirty) {
      const ok = await saveCurrent(true);
      if (!ok) return;
    }
    const flow = state.current;
    const values = {};
    const missing = [];
    let uploading = false;
    for (const v of flow.variables) {
      const label = v.label || v.key;
      if (v.type === 'file') {
        const rv = state.runValues[v.key] || { path: '', state: 'idle' };
        if (rv.state === 'uploading') uploading = true;
        if (rv.path) {
          values[v.key] = rv.path;
        } else {
          if (rv.state !== 'uploading' && v.required) missing.push(label);
        }
      } else {
        const rv = state.runValues[v.key];
        const val = rv && rv.value !== undefined ? String(rv.value) : String(v.defaultValue || '');
        if (!val.trim() && v.required) missing.push(label);
        values[v.key] = val;
      }
    }
    if (uploading) { toast('文件还在上传，请稍候再运行', 'warn'); return; }
    if (missing.length) { toast('请填写必填项：' + missing.join('、'), 'err'); return; }

    $('btnRun').disabled = true;
    try {
      const r = await api('/flows/' + encodeURIComponent(flow.id) + '/runs', { method: 'POST', body: { values } });
      state.shownPendingKey = '';
      state.patchReloadedFor = '';
      stopRunPoll();
      stopBatchPoll();
      state.batchId = '';
      state.batch = null;
      state.publishRunId = '';
      clearBatchLocal();
      state.run = {
        id: r.runId,
        flowId: flow.id,
        flowName: flow.name,
        status: 'running',
        startedAt: new Date().toISOString(),
        endedAt: null,
        currentStepIndex: -1,
        pending: null,
        logs: [{ ts: new Date().toISOString(), level: 'info', msg: '运行已提交，正在启动本机 Edge…' }],
        steps: (flow.steps || []).map((s, i) => ({
          index: i, label: s.label || s.action || ('步骤 ' + (i + 1)), action: s.action,
          status: 'pending', message: '', screenshot: null,
        })),
        error: null,
      };
      renderRunOutput();
      toast('已开始运行，正在内嵌浏览器里自动操作', 'info');
      pollRun(r.runId);
    } catch (e) {
      if (e && e.status === 409) {
        toast('已有流程正在运行，已为你恢复运行状态', 'warn');
        const ok = await recoverActiveRun();
        if (!ok) renderRunPanelState();
      } else {
        toast('启动运行失败：' + e.message, 'err');
        renderRunPanelState();
      }
    }
  }

  async function stopRun() {
    const run = state.run;
    if (!run) return;
    try {
      await api('/runs/' + encodeURIComponent(run.id) + '/stop', { method: 'POST' });
      toast('已发送停止指令', 'info');
    } catch (e) {
      toast('停止失败：' + e.message, 'err');
    }
    closePendingModal();
    refreshCurrentRun(run.id, 300);
  }

  /* ================= 图片预览 ================= */
  function openImagePreview(src, caption) {
    if (!src) return;
    const html =
      '<div class="modal-mask img-preview" data-modal="img">' +
        '<div class="modal" style="max-width:900px" role="dialog" aria-modal="true" aria-label="截图预览">' +
          '<div class="modal-head"><h3>截图预览</h3><button class="modal-close" type="button" data-act="close-modal" aria-label="关闭">×</button></div>' +
          '<div class="img-wrap"><img src="' + esc(src) + '" alt="截图"></div>' +
          '<div class="img-caption">' + esc(caption || '') + '</div>' +
          '<div class="modal-foot"></div>' +
        '</div>' +
      '</div>';
    $('modalRoot').innerHTML = html;
  }

  /* ================= 内嵌浏览器（页面内实时画面 + 输入转发） ================= */
  function renderEmbedState() {
    const el = $('pageState');
    const st = $('embedState');
    const info = state.embedInfo;
    if (info && info.open && info.url) {
      const title = info.title ? '「' + info.title + '」' : '';
      if (el) { el.textContent = '内嵌浏览器当前页面：' + title + ' ' + info.url + '（运行时会直接操作这个页面）'; el.classList.add('on'); }
      if (st) st.textContent = title ? (info.title + ' · ' + info.url) : info.url;
      const urlInput = $('embedUrl');
      if (urlInput && document.activeElement !== urlInput && info.url && info.url !== 'about:blank') urlInput.value = info.url;
    } else {
      if (el) { el.textContent = '内嵌浏览器还没打开网页：请在上方「内嵌浏览器」里打开并登录你要操作的页面，然后再点开始运行。'; el.classList.remove('on'); }
      if (st) st.textContent = '未打开';
    }
    const mask = $('embedMask');
    if (mask) mask.classList.toggle('hidden', !!state.embedFrameReady);
  }

  async function refreshEmbedStatus() {
    try {
      const r = await api('/embed/status');
      state.embedInfo = r.browser || { open: false };
      if (r.chooser && r.chooser.pending) setEmbedChooser(true, r.chooser.mode || '');
    } catch (e) { /* 保留上次状态 */ }
    renderEmbedState();
  }

  function connectEmbedStream() {
    if (state.embedEs) return;
    try {
      const es = new EventSource(API_BASE + '/embed/stream');
      state.embedEs = es;
      // 合并到每个动画帧只显示最新一帧，避免高频 data URL 解码拖慢页面
      let pendingFrame = '';
      let frameRaf = 0;
      es.onmessage = (ev) => {
        if (!ev.data) return;
        pendingFrame = ev.data;
        if (frameRaf) return;
        const applyFrame = () => {
          frameRaf = 0;
          const img = $('embedScreen');
          const data = pendingFrame;
          pendingFrame = '';
          if (!img || !data) return;
          img.src = 'data:image/jpeg;base64,' + data;
          if (!state.embedFrameReady) { state.embedFrameReady = true; renderEmbedState(); }
        };
        if (typeof requestAnimationFrame === 'function') frameRaf = requestAnimationFrame(applyFrame);
        else { frameRaf = setTimeout(applyFrame, 30); }
      };
      es.addEventListener('chooser', (ev) => {
        try { const d = JSON.parse(ev.data || '{}'); setEmbedChooser(!!d.pending, d.mode || ''); } catch (e) { /* ignore */ }
      });
      es.onerror = () => { /* EventSource 会自动重连 */ };
    } catch (e) { /* ignore */ }
  }

  async function embedNavigate(inputUrl) {
    const raw = String(inputUrl || '').trim();
    if (!raw) { toast('请输入网址', 'warn'); return; }
    try {
      const r = await api('/embed/navigate', { method: 'POST', body: { url: raw } });
      state.embedInfo = r.browser || { open: true };
      state.embedFrameReady = false;
      renderEmbedState();
    } catch (e) { toast('打开失败：' + e.message, 'err'); }
  }

  async function embedAction(action) {
    try {
      const r = await api('/embed/action', { method: 'POST', body: { action } });
      state.embedInfo = r.browser || state.embedInfo;
      renderEmbedState();
    } catch (e) { /* ignore */ }
  }

  function embedCoords(e) {
    const img = $('embedScreen');
    const rect = img.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 1365);
    const y = Math.round(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) * 859);
    return { x, y };
  }

  async function embedInput(body) {
    try { await api('/embed/input', { method: 'POST', body }); } catch (e) { /* ignore */ }
  }

  // 网页里的上传按钮触发文件选择框：无头浏览器弹不出原生文件框，改为在平台页面提示选本地文件，再注入网页
  function setEmbedChooser(pending, mode) {
    const box = $('embedChooser');
    if (!box) return;
    state.embedChooserPending = !!pending;
    box.classList.toggle('hidden', !pending);
    if (pending) {
      const txt = $('embedChooserText');
      if (txt) txt.textContent = mode === 'selectMultiple' ? '网页正在请求选择文件（可多选）' : '网页正在请求选择要上传的文件/图片';
      const btn = $('embedChooseFile');
      if (btn) { btn.disabled = false; btn.textContent = '选择本地文件'; }
    }
  }

  // 中文输入栏：把输入框里的完整文本送到内嵌浏览器当前聚焦的输入框
  async function sendImeTextToEmbed() {
    const inp = $('embedTypeInput');
    if (!inp) return;
    const text = String(inp.value || '');
    if (!text) {
      toast('请先在中文输入栏里输入文字', 'warn');
      try { inp.focus(); } catch (e) { /* ignore */ }
      return;
    }
    try {
      await api('/embed/input', { method: 'POST', body: { kind: 'text', text: text.slice(0, 20000) } });
    } catch (e) {
      toast('发送到内嵌浏览器失败：' + e.message, 'err');
      return;
    }
    // 发送后保留内容并全选，便于连续发送或修改
    try { inp.focus(); inp.select(); } catch (e) { /* ignore */ }
  }

  async function openStartUrlInEmbed() {
    const f = state.current;
    if (!f) return;
    if (!f.startUrl) { toast('这个流程没有填写起始网址，请在上方内嵌浏览器的网址栏里手动打开目标网页', 'warn'); return; }
    const btn = $('btnOpenPage');
    btn.disabled = true;
    btn.textContent = '正在内嵌浏览器打开…';
    try {
      const r = await api('/embed/open', { method: 'POST', body: { url: f.startUrl } });
      state.embedInfo = r.browser || { open: true };
      state.embedFrameReady = false;
      renderEmbedState();
      toast('已在内嵌浏览器打开流程起始页', 'ok');
    } catch (e) { toast('打开失败：' + e.message, 'err'); }
    btn.disabled = false;
    btn.textContent = '① 在内嵌浏览器打开流程起始页';
  }

  function bindEmbedEvents() {
    const img = $('embedScreen');
    if (!img) return;
    // 鼠标：轻点=点击；按住移动超过几像素=拖动（滑块验证/拖拽排序），松开时一次提交
    let embedDrag = null;
    img.addEventListener('dragstart', (e) => e.preventDefault());
    img.addEventListener('contextmenu', (e) => e.preventDefault());
    img.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { img.focus(); } catch (err) { /* ignore */ }
      const c = embedCoords(e);
      embedDrag = { x1: c.x, y1: c.y, cx: e.clientX, cy: e.clientY, t0: Date.now(), moved: false };
    });
    window.addEventListener('mousemove', (e) => {
      if (!embedDrag) return;
      if (Math.abs(e.clientX - embedDrag.cx) >= 3 || Math.abs(e.clientY - embedDrag.cy) >= 3) embedDrag.moved = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (!embedDrag) return;
      const d = embedDrag;
      embedDrag = null;
      const c = embedCoords(e);
      const dist = Math.sqrt(Math.pow(e.clientX - d.cx, 2) + Math.pow(e.clientY - d.cy, 2));
      if (d.moved || dist >= 4) {
        embedInput({ kind: 'drag', x1: d.x1, y1: d.y1, x2: c.x, y2: c.y, ms: Math.max(120, Math.min(3000, Date.now() - d.t0)) });
      } else {
        embedInput({ kind: 'click', x: c.x, y: c.y });
      }
    });
    img.addEventListener('wheel', (e) => { e.preventDefault(); const c = embedCoords(e); embedInput({ kind: 'wheel', x: c.x, y: c.y, dy: e.deltaY }); }, { passive: false });
    img.addEventListener('keydown', (e) => {
      // Ctrl+V 粘贴：内嵌浏览器画面是 <img>，不一定是可编辑元素，这里主动读取剪贴板再送进内嵌浏览器
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'v' || e.key === 'V')) {
        e.preventDefault();
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
          toast('当前浏览器不支持读取剪贴板，请点击内嵌浏览器上方的「粘贴文字」', 'warn');
          return;
        }
        navigator.clipboard.readText().then((t) => {
          if (t) embedInput({ kind: 'text', text: String(t).slice(0, 20000) });
        }).catch(() => { toast('浏览器未允许读取剪贴板：请重试，或点内嵌浏览器上方「粘贴文字」', 'warn'); });
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const special = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];
      if (special.indexOf(e.key) >= 0) { e.preventDefault(); embedInput({ kind: 'key', key: e.key }); return; }
      if (e.key.length === 1) { e.preventDefault(); embedInput({ kind: 'text', text: e.key }); }
    });
    document.addEventListener('paste', (e) => {
      const im = $('embedScreen');
      if (!im || document.activeElement !== im) return;
      const cd = e.clipboardData || window.clipboardData;
      const t = cd && cd.getData ? cd.getData('text') : '';
      if (t) { e.preventDefault(); embedInput({ kind: 'text', text: String(t).slice(0, 20000) }); }
    });
    const pasteBtn = $('embedPaste');
    if (pasteBtn) pasteBtn.addEventListener('click', () => {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') { toast('当前浏览器不支持读取剪贴板', 'warn'); return; }
      navigator.clipboard.readText().then((t) => {
        if (!t) { toast('剪贴板里没有文字', 'warn'); return; }
        embedInput({ kind: 'text', text: String(t).slice(0, 20000) });
        toast('已粘贴到内嵌浏览器当前输入框', 'ok');
      }).catch(() => toast('读取剪贴板失败：请允许剪贴板权限，或直接在内嵌浏览器画面上按 Ctrl+V', 'warn'));
    });
    const imeInput = $('embedTypeInput');
    const imeSend = $('embedSendText');
    if (imeInput) {
      imeInput.addEventListener('compositionstart', () => { state.imeComposing = true; });
      imeInput.addEventListener('compositionend', () => { state.imeComposing = false; });
      imeInput.addEventListener('keydown', (e) => {
        // 输入法组合输入中按回车是在选候选词，不能当作发送
        if (e.key === 'Enter' && !e.isComposing && !state.imeComposing) {
          e.preventDefault();
          sendImeTextToEmbed();
        }
      });
    }
    if (imeSend) imeSend.addEventListener('click', sendImeTextToEmbed);
    $('embedGo').addEventListener('click', () => embedNavigate($('embedUrl').value));
    $('embedUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); embedNavigate($('embedUrl').value); } });
    $('embedBack').addEventListener('click', () => embedAction('back'));
    $('embedForward').addEventListener('click', () => embedAction('forward'));
    $('embedReload').addEventListener('click', () => embedAction('reload'));
    $('embedToggle').addEventListener('click', () => {
      const zoomed = document.body.classList.toggle('embed-zoomed');
      const btn = $('embedToggle');
      btn.textContent = zoomed ? '还原' : '放大';
      btn.title = zoomed ? '还原左右分栏' : '放大内嵌浏览器，隐藏左右栏';
    });
    const chooseFileBtn = $('embedChooseFile');
    if (chooseFileBtn) chooseFileBtn.addEventListener('click', () => {
      const finp = $('embedFileInput');
      if (!finp) return;
      finp.value = '';
      finp.click();
    });
    const cancelChooseBtn = $('embedChooseCancel');
    if (cancelChooseBtn) cancelChooseBtn.addEventListener('click', () => {
      setEmbedChooser(false);
      api('/embed/chooser-cancel', { method: 'POST', body: {} }).catch(() => {});
    });
    const embedFileInput = $('embedFileInput');
    if (embedFileInput) embedFileInput.addEventListener('change', async () => {
      const file = embedFileInput.files && embedFileInput.files[0];
      if (!file) return;
      const btn = $('embedChooseFile');
      if (btn) { btn.disabled = true; btn.textContent = '正在上传 ' + file.name + '…'; }
      try {
        const up = await api('/uploads?name=' + encodeURIComponent(file.name), {
          method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' },
        });
        const uploadPath = up && up.upload && up.upload.path;
        if (!uploadPath) throw new Error('服务器未返回上传文件路径');
        const rr = await api('/embed/file', { method: 'POST', body: { file: uploadPath } });
        setEmbedChooser(false);
        toast('已把文件交给内嵌浏览器：' + (rr.file || file.name), 'ok');
      } catch (e) {
        toast('文件上传失败：' + e.message, 'err');
        if (btn) { btn.disabled = false; btn.textContent = '重试选择文件'; }
      } finally {
        try { embedFileInput.value = ''; } catch (e) { /* ignore */ }
      }
    });
    $('btnOpenPage').addEventListener('click', openStartUrlInEmbed);
    $('btnRefreshPage').addEventListener('click', refreshEmbedStatus);
  }

  async function afterManualPatch() {
    await refreshFlows();
    const f = state.current;
    const run = state.run;
    if (!f || !run || f.id !== run.flowId) return;
    if (state.dirty) {
      toast('流程已按你的手动处理更新，但当前有未保存修改，请保存或重置后再查看新步骤', 'warn');
      return;
    }
    try {
      const r = await api('/flows/' + encodeURIComponent(f.id));
      const next = normalizeFlow(r.flow);
      next.steps.forEach((s, i) => { if (f.steps[i]) s._uid = f.steps[i]._uid; });
      state.current = next;
      state.original = clone(next);
      state.collapsed = new Set();
      renderEditor();
      renderFlowList();
      toast('已按你的手动处理更新流程，下次运行将走新路径', 'ok');
    } catch (e) { /* ignore */ }
  }

  /* ================= 屏幕录制 ================= */
  function stopRecTimer() {
    if (state.recTimer) {
      clearInterval(state.recTimer);
      state.recTimer = null;
    }
  }

  function renderRecUI() {
    const rec = state.recording;
    const btnRec = $('btnRec');
    const btnStop = $('btnRecStop');
    if (!btnRec || !btnStop) return;
    btnRec.classList.toggle('hidden', !!rec);
    btnStop.classList.toggle('hidden', !rec);
    $('recStatus').classList.toggle('hidden', !rec);
    $('recHint').classList.toggle('hidden', !rec);
    if (!rec) {
      btnRec.disabled = !(state.health && state.health.ok && state.health.ai && state.health.ai.configured);
      btnStop.disabled = false;
      btnStop.textContent = '停止录制并让 AI 学习';
    }
    updateLearnButton();
  }

  function tickRecTime() {
    const rec = state.recording;
    if (!rec) return;
    const started = new Date(rec.startedAt).getTime();
    let ms = Number.isFinite(started) ? Date.now() - started : 0;
    if (ms < 0) ms = 0;
    const total = Math.floor(ms / 1000);
    const p = (n) => String(n).padStart(2, '0');
    const limit = Number(rec.limitSec) || 600;
    $('recTime').textContent = p(Math.floor(total / 60)) + ':' + p(total % 60) + ' / ' + p(Math.floor(limit / 60)) + ':' + p(limit % 60);
  }

  function applyRecording(rec) {
    state.recording = rec || null;
    stopRecTimer();
    if (state.recording) {
      state.recTimer = setInterval(tickRecTime, 250);
      tickRecTime();
    }
    renderRecUI();
  }

  async function refreshRecStatus() {
    try {
      const r = await api('/record/status');
      applyRecording(r.recording && r.recording.recording ? r.recording : null);
    } catch (e) {
      applyRecording(null);
    }
  }

  async function startRecord() {
    if (state.recording) return;
    $('btnRec').disabled = true;
    try {
      const r = await api('/record/start', { method: 'POST', body: {} });
      applyRecording(r.recording);
      toast('已开始录制内嵌浏览器操作：点击/输入/下拉/上传和页面跳转都会作为真实路径记录；直接在内嵌浏览器里操作目标网页即可', 'info');
    } catch (e) {
      toast('开始录制失败：' + e.message, 'err');
      await refreshRecStatus();
    }
  }

  async function stopRecord() {
    if (!state.recording) return;
    const btnStop = $('btnRecStop');
    btnStop.disabled = true;
    btnStop.textContent = '正在结束录制并准备解析…';
    try {
      const r = await api('/record/stop', { method: 'POST', body: {} });
      applyRecording(null);
      stopJobTimer();
      state.learning = true;
      state.jobId = r.jobId;
      state.jobStartAt = Date.now();
      $('learnFrames').classList.add('hidden');
      $('learnFrames').innerHTML = '';
      $('learnTime').textContent = '0.0s';
      state.jobTimer = setInterval(() => {
        $('learnTime').textContent = ((Date.now() - state.jobStartAt) / 1000).toFixed(1) + 's';
      }, 100);
      const rm = r.recording || {};
      const act = Number(rm.actions || 0);
      const recDetail = '录制时长 ' + Number((rm.durationMs || 0) / 1000).toFixed(1) + 's' + (act ? ' · 真实操作事件 ' + act + ' 条' : '') + (rm.frames ? ' · 画面 ' + rm.frames + ' 帧' : (rm.size ? ' · ' + fmtSize(rm.size) : ''));
      showLearnState('', act ? '录制完成，正在按你的真实操作路径让 AI 整理流程…' : '录制完成，正在让 AI 分析内嵌浏览器画面…', recDetail);
      updateLearnButton();
      pollJob();
    } catch (e) {
      toast('停止录制失败：' + e.message, 'err');
      await refreshRecStatus();
    }
  }

  /* ================= 视频学习 ================= */
  function updateLearnButton() {
    const btn = $('btnLearn');
    if (!btn) return;
    const h = state.health;
    const ready = !!(h && h.ffmpeg && h.ffmpeg.ok && h.ai && h.ai.configured);
    btn.disabled = !state.videoFile || !!state.jobId || state.learning || !!state.recording || !ready;
  }

  function setVideoFile(file) {
    state.videoFile = file || null;
    const nameEl = $('learnFileName');
    if (file) {
      nameEl.textContent = file.name + '（' + fmtSize(file.size) + '）';
      nameEl.classList.remove('hidden');
    } else {
      nameEl.textContent = '';
      nameEl.classList.add('hidden');
    }
    updateLearnButton();
  }

  function stopJobTimer() {
    if (state.jobTimer) {
      clearInterval(state.jobTimer);
      state.jobTimer = null;
    }
    if (state.jobPollTimer) {
      clearTimeout(state.jobPollTimer);
      state.jobPollTimer = null;
    }
  }

  function showLearnState(cls, msg, detail) {
    const box = $('learnProgress');
    box.classList.remove('hidden', 'err', 'ok');
    if (cls) box.classList.add(cls);
    $('learnMsg').textContent = msg;
    const d = $('learnDetail');
    if (detail) {
      d.textContent = detail;
      d.classList.remove('hidden');
    } else {
      d.textContent = '';
      d.classList.add('hidden');
    }
  }

  function renderLearnFrames(frames) {
    const box = $('learnFrames');
    if (!frames || !frames.length) {
      box.classList.add('hidden');
      return;
    }
    box.innerHTML = frames.slice(0, 24).map((f) =>
      '<img src="' + esc(f.url) + '" alt="t=' + esc(f.timeSec) + 's" title="t≈' + esc(f.timeSec) + 's" data-preview="' + esc(f.url) + '" data-preview-caption="视频帧 · t≈' + esc(f.timeSec) + 's">'
    ).join('');
    box.classList.remove('hidden');
  }

  async function startLearn() {
    const file = state.videoFile;
    if (!file || state.jobId || state.learning) return;
    state.learning = true;
    showLearnState('', '正在上传视频…', file.name + '（' + fmtSize(file.size) + '）');
    $('learnFrames').classList.add('hidden');
    $('learnFrames').innerHTML = '';
    state.jobStartAt = Date.now();
    $('learnTime').textContent = '0.0s';
    stopJobTimer();
    state.jobTimer = setInterval(() => {
      $('learnTime').textContent = ((Date.now() - state.jobStartAt) / 1000).toFixed(1) + 's';
    }, 100);
    updateLearnButton();
    try {
      const r = await api('/videos/analyze?name=' + encodeURIComponent(file.name), {
        method: 'POST',
        body: file,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      state.jobId = r.jobId;
      updateLearnButton();
      pollJob();
    } catch (e) {
      stopJobTimer();
      state.learning = false;
      showLearnState('err', '上传失败', e.message);
      updateLearnButton();
      toast('视频上传失败：' + e.message, 'err');
    }
  }

  async function pollJob() {
    const id = state.jobId;
    if (!id) return;
    let job;
    try {
      const r = await api('/jobs/' + encodeURIComponent(id));
      job = r.job;
    } catch (e) {
      stopJobTimer();
      state.jobId = '';
      state.learning = false;
      showLearnState('err', '查询任务失败', e.message);
      updateLearnButton();
      return;
    }
    if (job.status === 'running') {
      let detail = job.stage === 'extracting' ? '正在整理录制内容' : job.stage === 'analyzing' ? ((job.video && Number(job.video.eventCount) > 0) ? '正在请 AI 按真实操作事件整理步骤' : '正在请多模态模型识别操作步骤') : '正在整理流程草稿';
      if (job.video) detail += ' · 时长 ' + Number(job.video.durationSec || 0).toFixed(1) + 's' + (Number(job.video.eventCount) > 0 ? ' · 操作事件 ' + job.video.eventCount + ' 条 · 画面 ' + job.video.frameCount + ' 帧' : ' · 已抽帧 ' + job.video.frameCount + ' 帧');
      showLearnState('', job.message || '处理中…', detail);
      state.jobPollTimer = setTimeout(pollJob, 1000);
      return;
    }
    stopJobTimer();
    state.jobId = '';
    state.learning = false;
    updateLearnButton();
    if (job.status === 'done') {
      const v = job.video || {};
      renderLearnFrames(v.frames || []);
      const evN = Number(v.eventCount || 0);
      const doneDetail = (evN > 0 ? '按真实操作事件生成 · 事件 ' + evN + ' 条 · 画面 ' + (v.frameCount || 0) + ' 帧' : '视频时长 ' + Number(v.durationSec || 0).toFixed(1) + 's · 抽帧 ' + (v.frameCount || 0) + ' 帧') + ' · 模型 ' + ((job.analysis && job.analysis.model) || '');
      showLearnState('ok', job.message || '解析完成', doneDetail);
      await refreshFlows();
      if (job.flowId && !state.dirty) {
        await selectFlow(job.flowId, { force: true });
        toast('视频解析完成，已生成流程草稿', 'ok');
      } else if (job.flowId) {
        // 当前有未保存编辑时不强行切换，避免丢失编辑
        toast('视频解析完成，新草稿已保存；当前有未保存修改，请先在左侧列表打开新流程', 'warn');
      } else {
        toast('视频解析完成', 'ok');
      }
    } else {
      const msg = job.error || job.message || '解析失败';
      showLearnState('err', '解析失败', msg);
      toast('视频解析失败：' + msg, 'err');
    }
  }

  /* ================= 从留存底稿发布 ================= */
  function parsePageParams() {
    let draftId = '';
    let flowId = '';
    let embed = false;
    try {
      const q = new URLSearchParams(window.location.search || '');
      draftId = (q.get('draftId') || '').trim();
      flowId = (q.get('flowId') || '').trim();
      embed = q.get('embed') === '1';
    } catch (e) { /* ignore */ }
    state.queryDraftId = draftId;
    state.draftId = draftId;
    state.queryFlowId = flowId;
    state.isEmbed = embed;
    // 平台通过 iframe 加载（?embed=1）时收紧外层留白
    if (embed && document.body) document.body.classList.add('embed');
  }

  function bindLabel(bind) {
    const b = String(bind || '');
    if (!b) return '未绑定（手动/默认值）';
    if (b === 'baseImage') return '底图（自动取所选底稿的底图）';
    if (b.indexOf('sec:') === 0) return '内容段 ' + b.slice(4);
    const found = BIND_TEXT_OPTIONS.find((x) => x[0] === b);
    return found ? found[1] : b;
  }

  function draftLabel(d) {
    if (!d) return '';
    const who = [d.product || d.productName || '', d.dateLabel || d.date || ''].filter(Boolean).join(' ');
    const title = d.title || d.filename || d.id || '';
    return (who ? who + ' · ' : '') + title;
  }

  function hasBaseImageOf(d) {
    if (!d) return false;
    if (d.baseImage && d.baseImage.file) return true;
    return !!d.hasBaseImage;
  }

  async function loadDrafts() {
    state.draftQueryWarn = '';
    try {
      const r = await api('/api/chiying');
      state.drafts = Array.isArray(r.drafts) ? r.drafts : [];
      state.draftsError = '';
    } catch (e) {
      state.drafts = [];
      state.draftsError = e.message;
    }
    state.draftsLoaded = true;
    const ids = state.drafts.map((d) => d.id);
    if (state.draftId && ids.indexOf(state.draftId) < 0) {
      if (state.queryDraftId && state.draftId === state.queryDraftId) {
        state.draftQueryWarn = '没有找到指定的留存底稿（' + state.queryDraftId + '），' + (ids.length ? '已改为选择第一份底稿。' : '请联系管理员确认底稿是否还在。');
      }
      state.draftId = ids.length ? ids[0] : '';
    }
    if (!state.draftId && ids.length) state.draftId = ids[0];
    renderDraftSelect();
    await Promise.all([loadDraftDetail(state.draftId), loadProducts({ draftChanged: true })]);
  }

  function renderDraftSelect() {
    const sel = $('draftSelect');
    if (!sel) return;
    if (!state.drafts.length) {
      sel.innerHTML = '<option value="">（还没有留存底稿）</option>';
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    sel.innerHTML = state.drafts.map((d) =>
      '<option value="' + esc(d.id) + '"' + (d.id === state.draftId ? ' selected' : '') + '>' +
        esc(draftLabel(d) || d.id) +
      '</option>'
    ).join('');
    if (state.draftId) sel.value = state.draftId;
  }

  async function loadDraftDetail(id) {
    state.draftDetailError = '';
    state.draftDetail = null;
    if (!id) {
      state.draftDetailLoading = false;
      renderPublishPreview();
      return;
    }
    state.draftDetailLoading = true;
    renderPublishPreview();
    try {
      const r = await api('/api/chiying/' + encodeURIComponent(id));
      if (state.draftId !== id) return;
      state.draftDetail = r.draft || null;
    } catch (e) {
      if (state.draftId !== id) return;
      state.draftDetail = null;
      state.draftDetailError = e.message;
    }
    state.draftDetailLoading = false;
    if (state.draftId === id) renderPublishPreview();
  }

  async function loadCommunityArticles() {
    state.communityError = '';
    try {
      const r = await api('/community');
      state.communityArticles = Array.isArray(r.articles) ? r.articles : [];
    } catch (e) {
      state.communityArticles = [];
      state.communityError = e.message;
    }
    state.communityLoaded = true;
    const ids = state.communityArticles.map((a) => a.id);
    if (state.communityArticleId && ids.indexOf(state.communityArticleId) < 0) state.communityArticleId = '';
    if (!state.communityArticleId && ids.length) state.communityArticleId = ids[0];
    renderCommunityArticleSelect();
    if (state.communityArticleId) await loadCommunityDetail(state.communityArticleId);
    else renderPublishPreview();
  }

  function renderCommunityArticleSelect() {
    const sel = $('communityArticleSelect');
    if (!sel) return;
    if (!state.communityArticles.length) {
      sel.innerHTML = '<option value="">（还没有社区文章：请先到「社区」上传 Word）</option>';
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    sel.innerHTML = state.communityArticles.map((a) => {
      const col = a.columnName ? ('【' + a.columnName + '】') : '';
      const extra = (a.imageCount ? ' · ' + a.imageCount + ' 图' : '') + (a.hasRich ? ' · 含样式' : '');
      return '<option value="' + esc(a.id) + '"' + (a.id === state.communityArticleId ? ' selected' : '') + '>' + esc(col + (a.title || a.id) + extra) + '</option>';
    }).join('');
    if (state.communityArticleId) sel.value = state.communityArticleId;
  }

  async function loadCommunityDetail(id) {
    state.communityDetailError = '';
    state.communityDetail = null;
    if (!id) {
      state.communityDetailLoading = false;
      renderPublishPreview();
      return;
    }
    state.communityDetailLoading = true;
    renderPublishPreview();
    try {
      const r = await api('/community/' + encodeURIComponent(id));
      if (state.communityArticleId !== id) return;
      state.communityDetail = r.article || null;
    } catch (e) {
      if (state.communityArticleId !== id) return;
      state.communityDetail = null;
      state.communityDetailError = e.message;
    }
    state.communityDetailLoading = false;
    if (state.communityArticleId === id) renderPublishPreview();
  }

  async function loadPublishFlows() {
    const flows = state.flows || [];
    const details = {};
    await Promise.all(flows.map(async (item) => {
      try {
        const r = await api('/flows/' + encodeURIComponent(item.id));
        if (r && r.flow) details[item.id] = normalizeFlow(r.flow);
      } catch (e) { /* 单个流程读取失败时仍保留列表展示 */ }
    }));
    state.publishFlowsDetails = details;
    renderPublishFlows();
  }

  function countBound(flow) {
    if (!flow || !Array.isArray(flow.variables)) return 0;
    return flow.variables.filter((v) => !!v.bind).length;
  }

  function renderPublishFlows() {
    const sel = $('publishFlowSelect');
    if (!sel) return;
    const flows = state.flows || [];
    if (!flows.length) {
      sel.innerHTML = '<option value="">（还没有自动操作流程）</option>';
      sel.disabled = true;
      state.publishFlowId = '';
      renderPublishPreview();
      return;
    }
    sel.disabled = false;
    const ids = flows.map((item) => item.id);
    if (!state.publishFlowUserPicked && state.queryFlowId && ids.indexOf(state.queryFlowId) >= 0) {
      state.publishFlowId = state.queryFlowId;
    } else if (!state.publishFlowId || ids.indexOf(state.publishFlowId) < 0) {
      state.publishFlowId = (state.current && ids.indexOf(state.current.id) >= 0) ? state.current.id : flows[0].id;
    }
    sel.innerHTML = flows.map((item) => {
      const detail = state.publishFlowsDetails[item.id];
      const bound = detail ? countBound(detail) : null;
      const suffix = bound === null ? '' : '（绑定 ' + bound + ' 个变量）';
      return '<option value="' + esc(item.id) + '"' + (item.id === state.publishFlowId ? ' selected' : '') + '>' + esc(item.name || '未命名流程') + suffix + '</option>';
    }).join('');
    sel.value = state.publishFlowId;
    renderPublishPreview();
  }

  /* ---------- 产品库与份额（从留存底稿发布） ---------- */
  function flowHasBindIn(flow, list) {
    if (!flow || !Array.isArray(flow.variables)) return false;
    return flow.variables.some((v) => v && v.type !== 'file' && list.indexOf(v.bind) >= 0);
  }

  function productShares(product) {
    return product && Array.isArray(product.shares)
      ? product.shares.filter((s) => s && typeof s === 'object')
      : [];
  }

  function productHasBothAC(product) {
    const shares = productShares(product);
    return shares.some((s) => shareClassCodeOf(s) === 'A') && shares.some((s) => shareClassCodeOf(s) === 'C');
  }

  function shareClassCodeOf(share) {
    return String((share && share.class) || '').trim().toUpperCase();
  }

  function shareClassTextOf(share) {
    if (!share) return '';
    const c = shareClassCodeOf(share);
    const label = String(share.label || '').trim();
    if (label) return label;
    return c ? (c + '类') : '默认（无份额类别）';
  }

  function productOptionLabel(p) {
    const name = (p && (p.name || p.shortName || p.id)) || '';
    const classes = [];
    productShares(p).forEach((s) => {
      const c = shareClassCodeOf(s);
      if (c && classes.indexOf(c) < 0) classes.push(c);
    });
    return name + (classes.length ? '（' + classes.join('/') + '）' : '');
  }

  function selectedProduct() {
    if (!state.publishProductId) return null;
    return state.products.find((p) => p && p.id === state.publishProductId) || null;
  }

  // 产品可选份额值：各份额的 class（无分类时是 ''），同时有 A、C 时额外可传 'both'
  function shareValuesOf(product) {
    if (!product) return [];
    const shares = productShares(product);
    if (!shares.length) return [''];
    const vals = [];
    shares.forEach((s) => {
      const c = shareClassCodeOf(s);
      if (vals.indexOf(c) < 0) vals.push(c);
    });
    if (productHasBothAC(product)) vals.push('both');
    return vals;
  }

  function defaultShareFor(product) {
    if (!product) return '';
    const shares = productShares(product);
    if (!shares.length) return '';
    if (productHasBothAC(product)) {
      const ds = String(product.defaultShare || '').trim().toUpperCase();
      if (ds === 'A' || ds === 'C') return ds;
      return 'A';
    }
    return shareClassCodeOf(shares[0]);
  }

  function publishShareContext() {
    const product = selectedProduct();
    const shares = productShares(product);
    const cls = state.publishShareClass || '';
    if (!product) return { product: null, both: false, cls: '', shares: [], selected: null, passShares: [], multi: false };
    if (cls === 'both' && productHasBothAC(product)) {
      const a = shares.filter((s) => shareClassCodeOf(s) === 'A');
      const c = shares.filter((s) => shareClassCodeOf(s) === 'C');
      return { product, both: true, cls, shares, selected: null, passShares: a.concat(c), multi: true };
    }
    const selected = shares.find((s) => shareClassCodeOf(s) === String(cls).toUpperCase()) || null;
    return { product, both: false, cls, shares, selected, passShares: selected ? [selected] : [], multi: false };
  }

  function shareSelectionLabel(ctx) {
    if (!ctx || !ctx.product) return '未选择';
    if (ctx.both) return 'A类 + C类（分两遍）';
    if (ctx.selected) return shareClassTextOf(ctx.selected);
    return ctx.shares.length ? '未选择' : '默认（无份额类别）';
  }

  function matchIsAmbiguous(cands) {
    if (!Array.isArray(cands) || cands.length < 2) return false;
    const a = Number(cands[0] && cands[0].score);
    const b = Number(cands[1] && cands[1].score);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return false;
    // 产品匹配分数为 0~100（或 0~1）：领先幅度不足 20% 视为多个高分组难以区分
    return ((a - b) / a) < 0.2;
  }

  async function loadProducts(opts) {
    const o = opts || {};
    const draftChanged = !!o.draftChanged;
    const reqDraftId = state.draftId || '';
    try {
      const r = await api('/products' + (reqDraftId ? '?draftId=' + encodeURIComponent(reqDraftId) : ''));
      if ((state.draftId || '') !== reqDraftId) return; // 底稿已切换，丢弃过期响应
      state.products = Array.isArray(r.products) ? r.products.filter((p) => p && p.id) : [];
      state.productsLoaded = true;
      state.productsError = '';
      state.productsSource = r.source || '';
      state.productsUpdatedAt = r.updatedAt || '';
      state.productMatch = r.match && typeof r.match === 'object' ? r.match : null;
    } catch (e) {
      if ((state.draftId || '') !== reqDraftId) return;
      state.productsLoaded = true;
      state.productsError = e.message || '读取产品库失败';
      state.productMatch = null;
    }
    if (draftChanged) {
      state.publishProductUserPicked = false;
      state.productPickHint = '';
      state.publishProductId = '';
      state.publishShareClass = '';
    }
    // 校验当前已选产品；未手动选过时按底稿匹配自动选中
    let product = state.products.find((p) => p.id === state.publishProductId) || null;
    if (!product) state.publishProductId = '';
    if (!state.publishProductUserPicked) {
      const recId = state.productMatch && state.productMatch.recommendedId ? String(state.productMatch.recommendedId) : '';
      const rec = recId ? state.products.find((p) => p.id === recId) : null;
      if (rec) {
        product = rec;
        state.publishProductId = rec.id;
      } else {
        product = null;
        state.publishProductId = '';
      }
    }
    // 份额：换底稿时重置为该产品默认；否则尽量保留（both 遇支持 A/C 的产品保留）
    const prevShare = draftChanged ? null : state.publishShareClass;
    const vals = shareValuesOf(product);
    if (!product) {
      state.publishShareClass = '';
    } else if (prevShare === 'both' && vals.indexOf('both') >= 0) {
      state.publishShareClass = 'both';
    } else if (prevShare !== null && prevShare !== undefined && vals.indexOf(prevShare) >= 0) {
      state.publishShareClass = prevShare;
    } else {
      state.publishShareClass = defaultShareFor(product);
      if (vals.indexOf(state.publishShareClass) < 0) state.publishShareClass = vals[0] || '';
    }
    renderPublishPreview();
  }

  function renderPublishProductSelect() {
    const sel = $('publishProductSelect');
    if (!sel) return;
    if (!state.products.length) {
      sel.innerHTML = '<option value="">' + (state.productsError ? '（产品库读取失败）' : '（产品库为空）') + '</option>';
      sel.disabled = true;
      sel.value = '';
      return;
    }
    sel.disabled = false;
    if (!state.products.some((p) => p.id === state.publishProductId)) state.publishProductId = '';
    sel.innerHTML = '<option value="">请选择产品</option>' + state.products.map((p) =>
      '<option value="' + esc(p.id) + '"' + (p.id === state.publishProductId ? ' selected' : '') + '>' + esc(productOptionLabel(p)) + '</option>'
    ).join('');
    sel.value = state.publishProductId || '';
  }

  function renderPublishShareSelect() {
    const sel = $('publishShareSelect');
    if (!sel) return;
    const product = selectedProduct();
    if (!product) {
      sel.innerHTML = '<option value="">（请先选择产品）</option>';
      sel.disabled = true;
      sel.value = '';
      state.publishShareClass = '';
      return;
    }
    const shares = productShares(product);
    const bothAC = productHasBothAC(product);
    const vals = shareValuesOf(product);
    if (vals.indexOf(state.publishShareClass) < 0) {
      state.publishShareClass = defaultShareFor(product);
      if (vals.indexOf(state.publishShareClass) < 0) state.publishShareClass = vals[0] || '';
    }
    let html = '';
    if (!shares.length) {
      html = '<option value=""' + (state.publishShareClass === '' ? ' selected' : '') + '>默认（无份额类别）</option>';
    } else {
      shares.forEach((s) => {
        const c = shareClassCodeOf(s);
        const label = c ? (shareClassTextOf(s) + (s.code ? '（' + s.code + '）' : '')) : '默认（无份额类别）';
        html += '<option value="' + esc(c) + '"' + (state.publishShareClass === c ? ' selected' : '') + '>' + esc(label) + '</option>';
      });
      if (bothAC) {
        html += '<option value="both"' + (state.publishShareClass === 'both' ? ' selected' : '') + '>A类 + C类（连续上传两遍）</option>';
      }
    }
    sel.disabled = false;
    sel.innerHTML = html;
    sel.value = state.publishShareClass;
  }

  function renderPublishProductNote() {
    const el = $('publishProductNote');
    if (!el) return;
    const product = selectedProduct();
    const m = state.productMatch;
    let text = '';
    let warn = false;
    if (state.productPickHint) {
      text = state.productPickHint;
      warn = true;
    } else if (!state.productsLoaded) {
      text = '正在读取产品库…';
    } else if (state.productsError && !state.products.length) {
      text = '读取产品库失败：' + state.productsError + '，请点「刷新产品库」重试。';
      warn = true;
    } else if (state.products.length && state.draftId && !state.publishProductUserPicked) {
      const cands = m && Array.isArray(m.candidates) ? m.candidates : [];
      if (!product) {
        text = '未能按底稿自动匹配产品，请手动选择';
        warn = true;
      } else if (m && m.recommendedId === product.id && cands.length > 1 && matchIsAmbiguous(cands)) {
        text = '按底稿简称「' + (m.query || '') + '」匹配到多个产品，已选最可能的 ' + (product.shortName || product.name) + '，请确认';
        warn = true;
      } else if (m && m.recommendedId === product.id && m.query) {
        text = '已按底稿简称「' + m.query + '」自动匹配产品：' + (product.name || '') + '，可手动改选。';
      }
    }
    el.textContent = text;
    el.className = 'hint dp-product-note' + (warn ? ' warn' : '') + (text ? '' : ' hidden');
  }

  function bindPreviewText(bind) {
    const b = String(bind || '');
    if (!b) return '未绑定（手动/默认值）';
    const ctx = publishShareContext();
    if (b === 'product') {
      return '产品：' + (ctx.product ? (ctx.product.platformName || ctx.product.name || '') : '未选择产品');
    }
    if (b === 'productFull') {
      if (!ctx.product) return '产品全称：未选择产品';
      if (ctx.both) {
        const names = ctx.passShares.map((s) => s.name || '').filter(Boolean);
        return '产品全称：' + (names.length ? names.join(' / ') + '（分两遍）' : '未配置份额');
      }
      return '产品全称：' + (ctx.selected ? (ctx.selected.name || '') : '未配置份额');
    }
    if (b === 'productCode') {
      if (!ctx.product) return '基金代码：未选择产品';
      if (ctx.both) {
        const codes = ctx.passShares.map((s) => s.code || '').filter(Boolean);
        return '基金代码：' + (codes.length ? codes.join(' / ') + '（分两遍）' : '未配置份额');
      }
      return '基金代码：' + (ctx.selected ? (ctx.selected.code || '未配置') : '未配置份额');
    }
    if (b === 'shareClass') {
      if (!ctx.product) return '份额类别：未选择产品';
      if (ctx.both) return '份额类别：A类 + C类（分两遍）';
      if (ctx.selected) return '份额类别：' + shareClassTextOf(ctx.selected);
      return '份额类别：' + (ctx.shares.length ? '未选择' : '默认（无份额类别）');
    }
    if (b === 'shareClassCode') {
      if (!ctx.product) return '份额字母：未选择产品';
      if (ctx.both) return '份额字母：A、C';
      if (ctx.selected) return '份额字母：' + (shareClassCodeOf(ctx.selected) || '无');
      return '份额字母：' + (ctx.shares.length ? '未选择' : '无');
    }
    return bindLabel(b);
  }

  /* ---------- 发布批次（A类+C类 连续两遍） ---------- */
  function batchActive(batch) {
    return !!(batch && (batch.status === 'running' || batch.status === 'waiting_confirm' || batch.status === 'waiting_user'));
  }

  function stopBatchPoll() {
    if (state.batchPollTimer) {
      clearTimeout(state.batchPollTimer);
      state.batchPollTimer = null;
    }
  }

  function clearBatchLocal() {
    try { localStorage.removeItem('autoop.batchId'); } catch (e) { /* ignore */ }
  }

  function batchPassClassLabel(pass, batch) {
    if (!pass) return '';
    if (pass.shareClassLabel) return String(pass.shareClassLabel);
    const c = String(pass.shareClass || '').trim().toUpperCase();
    if (!c) return '默认份额';
    const pid = (batch && batch.productId) || state.publishProductId || '';
    const product = (state.products || []).find((p) => p && p.id === pid) || selectedProduct();
    const sh = productShares(product).find((s) => shareClassCodeOf(s) === c);
    if (sh && sh.label) return String(sh.label);
    return c + '类';
  }

  function loadPublishMode() {
    let saved = '';
    try { saved = localStorage.getItem('autoop.publishMode') || ''; } catch (e) { saved = ''; }
    state.publishMode = saved === 'flow' ? 'flow' : 'ai';
    let ct = '';
    try { ct = localStorage.getItem('autoop.contentType') || ''; } catch (e) { ct = ''; }
    state.contentType = ct === 'community' ? 'community' : 'draft';
  }

  function setPublishMode(mode, opts) {
    const next = mode === 'flow' ? 'flow' : 'ai';
    state.publishMode = next;
    try { localStorage.setItem('autoop.publishMode', next); } catch (e) { /* ignore */ }
    renderPublishPreview();
    if (opts && opts.skipNote) return;
    renderPublishRunNote();
    renderAiProgress();
  }

  function applyPublishModeUI() {
    const aiMode = state.publishMode !== 'flow';
    const isCommunity = state.contentType === 'community';
    const card = $('draftPublishCard');
    if (card) card.classList.toggle('dp-mode-ai', aiMode);
    const flowField = $('publishFlowField');
    if (flowField) flowField.classList.remove('hidden');
    const flowLabel = flowField ? flowField.querySelector('span') : null;
    if (flowLabel) flowLabel.textContent = aiMode ? '录制视频流程（AI 按此路径操作）' : '自动操作流程（需已绑定底稿变量）';
    const mapEl = $('publishMap');
    if (mapEl) mapEl.classList.toggle('hidden', aiMode);
    const matEl = $('aiMaterialsPreview');
    if (matEl) matEl.classList.toggle('hidden', !aiMode);
    const aiRadio = $('publishModeAi');
    if (aiRadio) aiRadio.checked = aiMode;
    const flowRadio = $('publishModeFlow');
    if (flowRadio) flowRadio.checked = !aiMode;
    const aiOpt = aiRadio && aiRadio.closest ? aiRadio.closest('.dp-mode-opt') : null;
    if (aiOpt) aiOpt.classList.toggle('active', aiMode);
    const flowOpt = flowRadio && flowRadio.closest ? flowRadio.closest('.dp-mode-opt') : null;
    if (flowOpt) flowOpt.classList.toggle('active', !aiMode);
    const hint = $('publishModeHint');
    if (hint) {
      hint.textContent = isCommunity
        ? '社区文章：选择一篇社区文章 + 录制流程，AI 会按流程把文章标题、带样式正文与正文图片发布到社区文章页面，提交前需要你确认；找不到目标会停下等你处理。'
        : (aiMode
          ? 'AI 实时操作：选择你录制视频生成的流程作为强制操作路径，AI 严格按流程步骤操作（产品/文案以本次底稿、产品、份额为准），提交前会弹窗确认；找不到流程目标会停下等你处理。'
          : '固定流程回放（旧）：先录制/学习并编辑好自动操作流程、把变量绑定到留存底稿，再选择流程和底稿后开始回放。');
    }
    const shareHint = $('publishShareHint');
    if (shareHint) {
      shareHint.textContent = aiMode
        ? '选 A类+C类：AI 会自动连跑两遍，先 A 后 C；每遍提交前仍会弹确认，也可以随时停止。'
        : '选 A类+C类：系统会用同一流程自动连跑两遍，先 A 后 C；每遍提交前仍会弹确认或遵循流程设置。';
    }
    const actionHint = $('publishActionHint');
    if (actionHint) {
      actionHint.textContent = isCommunity
        ? '请先在下方【内嵌浏览器】打开社区文章发布/编辑页面并登录，再点「开始 AI 自动发布」；AI 会按录制流程把标题、带样式正文与正文图片填进去，提交前需要你确认。'
        : (aiMode
          ? '请先在下方【内嵌浏览器】打开流程起点页面并登录（例如能看到左侧「联合运营」的页面），再点「开始 AI 自动发布」；AI 会按录制流程逐步操作，提交前需要你确认。'
          : '请先在下方【内嵌浏览器】打开目标网页并登录，再点开始自动发布；运行中会实时显示进度，提交前需要你确认。');
    }
  }

  function clipText(v, n) {
    const s = String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  function draftSectionText(sec) {
    if (sec === undefined || sec === null) return '';
    if (typeof sec === 'string') return sec.trim();
    if (typeof sec !== 'object') return '';
    const parts = [];
    if (Array.isArray(sec.blocks)) {
      sec.blocks.forEach((b) => {
        if (b === undefined || b === null) return;
        if (typeof b === 'string') { if (b.trim()) parts.push(b.trim()); return; }
        if (typeof b !== 'object') return;
        if (b.type === 'image') return;
        const t = b.text !== undefined ? b.text : (b.value !== undefined ? b.value : (b.content !== undefined ? b.content : ''));
        if (String(t === undefined || t === null ? '' : t).trim()) parts.push(String(t).trim());
      });
    } else if (Array.isArray(sec.paragraphs)) {
      sec.paragraphs.forEach((p) => { if (String(p === undefined || p === null ? '' : p).trim()) parts.push(String(p).trim()); });
    }
    if (!parts.length) {
      const raw = sec.text !== undefined ? sec.text : (sec.content !== undefined ? sec.content : sec.value);
      if (raw !== undefined && raw !== null && String(raw).trim()) parts.push(String(raw).trim());
    }
    return parts.join('\n');
  }

  // 从底稿详情（sections/blocks）提取 AI 将使用的材料摘要
  function draftMaterialParts(detail) {
    const out = { mainTitle: '', summary: '', tags: '', action: '', risk: '', bodyText: '', bodySecCount: 0, bodyLen: 0 };
    if (!detail || typeof detail !== 'object') return out;
    const EXCLUDE = { title: 1, maintitle: 1, summary: 1, tags: 1, action: 1, risk: 1, bg: 1, alltext: 1, bodytext: 1, product: 1, productfull: 1, productcode: 1, shareclass: 1, shareclasscode: 1 };
    const bodyParts = [];
    const sections = Array.isArray(detail.sections) ? detail.sections : [];
    sections.forEach((sec) => {
      if (!sec) return;
      if (typeof sec === 'string') { if (sec.trim()) bodyParts.push(sec.trim()); return; }
      const key = String(sec.key !== undefined ? sec.key : (sec.id !== undefined ? sec.id : (sec.type !== undefined ? sec.type : ''))).trim();
      const lk = key.toLowerCase();
      const text = draftSectionText(sec);
      if (!text) return;
      if (lk === 'maintitle' || lk === 'title') { if (!out.mainTitle) out.mainTitle = text; return; }
      if (lk === 'summary') { if (!out.summary) out.summary = text; return; }
      if (lk === 'tags') { if (!out.tags) out.tags = text; return; }
      if (lk === 'action') { if (!out.action) out.action = text; return; }
      if (lk === 'risk') { if (!out.risk) out.risk = text; return; }
      if (EXCLUDE[lk]) return;
      bodyParts.push(text);
    });
    if (!sections.length && Array.isArray(detail.blocks)) {
      const flat = detail.blocks.map((b) => {
        if (typeof b === 'string') return b.trim();
        if (!b || typeof b !== 'object' || b.type === 'image') return '';
        return String(b.text !== undefined ? b.text : (b.value !== undefined ? b.value : '')).trim();
      }).filter(Boolean);
      if (flat.length) bodyParts.push(flat.join('\n'));
    }
    if (!out.mainTitle && typeof detail.mainTitle === 'string') out.mainTitle = detail.mainTitle.trim();
    if (!out.summary && typeof detail.summary === 'string') out.summary = detail.summary.trim();
    out.bodyText = bodyParts.join('\n');
    out.bodySecCount = bodyParts.length;
    out.bodyLen = bodyParts.join('').replace(/\s+/g, '').length;
    return out;
  }

  function renderAiMaterialsPreview() {
    const el = $('aiMaterialsPreview');
    if (!el) return;
    const isCommunity = state.contentType === 'community';
    if (isCommunity) {
      const row = (k, v) => '<div class="ai-mat-row"><span class="ai-mat-k">' + k + '</span><span class="ai-mat-v">' + v + '</span></div>';
      const a = state.communityDetail || {};
      const pub = a.publish || {};
      let html = '';
      if (state.communityError && !state.communityArticles.length) html = '<div class="dp-map-empty">读取社区文章失败：' + esc(state.communityError) + '</div>';
      else if (!state.communityArticleId) html = '<div class="dp-map-empty">请选择一篇社区文章。</div>';
      else if (state.communityDetailLoading) html = '<div class="dp-map-empty">正在读取社区文章详情…</div>';
      else if (state.communityDetailError) html = '<div class="dp-map-empty">读取社区文章详情失败：' + esc(state.communityDetailError) + '</div>';
      else if (!state.communityDetail) html = '<div class="dp-map-empty">正在读取社区文章详情…</div>';
      else {
        const imgNames = (a.images || []).map((im) => im.file || '').filter(Boolean).join('、');
        html = row('文章标题', pub.title ? esc(clipText(pub.title, 60)) : '<span class="ai-mat-none">（未找到标题）</span>') +
          row('正文', pub.chars ? (pub.chars + ' 字 · ' + (pub.paragraphCount || 0) + ' 段' + (pub.styledParagraphCount ? ' · 带样式段落 ' + pub.styledParagraphCount + ' 段' : '')) : '<span class="ai-mat-none">（未找到正文）</span>') +
          row('样式', pub.styledParagraphCount ? '<span class="dp-tag ok">已保留加粗/颜色</span> 共 ' + pub.styledParagraphCount + ' 段' : '<span class="ai-mat-none">正文无加粗/颜色样式</span>') +
          row('图片', pub.imageCount ? '<span class="dp-tag ok">已保留 ' + pub.imageCount + ' 张</span>' + esc(imgNames) : '<span class="ai-mat-none">正文无图片</span>') +
          row('栏目', esc((a.columnName || '未分组')));
      }
      const flowFromList = (state.flows || []).find((x) => x && x.id === state.publishFlowId) || null;
      const flowDetail = state.publishFlowId ? (state.publishFlowsDetails || {})[state.publishFlowId] : null;
      const flowStepCount = flowDetail && Array.isArray(flowDetail.steps) ? flowDetail.steps.length : ((flowFromList && (Number(flowFromList.stepCount) || (Array.isArray(flowFromList.steps) ? flowFromList.steps.length : 0))) || 0);
      const flowHtml = row('录制流程', flowFromList
        ? (esc(flowFromList.name || '未命名流程') + (flowStepCount ? '（' + flowStepCount + ' 步 · AI 按此路径执行）' : '（AI 按此路径执行）'))
        : '<span class="ai-mat-none">' + (state.flows.length ? '请选择录制视频生成的流程' : '暂无录制流程：AI 仅操作当前页表单') + '</span>');
      el.innerHTML = '<div class="dp-map-title">AI 将使用以下社区文章材料</div>' + flowHtml + html;
      return;
    }
    const ctx = publishShareContext();
    const product = ctx.product;
    const row = (k, v) => '<div class="ai-mat-row"><span class="ai-mat-k">' + k + '</span><span class="ai-mat-v">' + v + '</span></div>';
    const yesNo = (v) => v ? '<span class="dp-tag ok">有</span>' : '<span class="dp-tag warn">无</span>';
    const productText = product
      ? ((product.name || product.shortName || product.id || '') + (product.platformName ? '（平台名：' + product.platformName + '）' : ''))
      : '未选择产品';
    const shareText = !product
      ? '未选择产品'
      : (ctx.both ? 'A类 + C类（分两遍：先 A 后 C）' : (ctx.shares.length ? shareSelectionLabel(ctx) : '默认（无份额类别）'));
    let draftHtml = '';
    if (!state.drafts.length) {
      draftHtml = '<div class="dp-map-empty">还没有留存底稿，请先到留存底稿库导入底稿。</div>';
    } else if (!state.draftId) {
      draftHtml = '<div class="dp-map-empty">请选择一份留存底稿。</div>';
    } else if (state.draftDetailLoading) {
      draftHtml = '<div class="dp-map-empty">正在读取底稿详情…</div>';
    } else if (state.draftDetailError) {
      draftHtml = '<div class="dp-map-empty">读取底稿详情失败：' + esc(state.draftDetailError) + '</div>';
    } else if (!state.draftDetail) {
      draftHtml = '<div class="dp-map-empty">正在读取底稿详情…</div>';
    } else {
      const draftFromList = (state.drafts || []).find((d) => d && d.id === state.draftId) || null;
      const m = draftMaterialParts(state.draftDetail);
      const baseOk = hasBaseImageOf(state.draftDetail) || hasBaseImageOf(draftFromList);
      const baseName = state.draftDetail.baseImage && state.draftDetail.baseImage.name ? '（' + state.draftDetail.baseImage.name + '）' : '';
      draftHtml =
        row('主标题', m.mainTitle ? esc(clipText(m.mainTitle, 60)) : '<span class="ai-mat-none">（未找到主标题）</span>') +
        row('简要说明', m.summary ? esc(clipText(m.summary, 60)) : '<span class="ai-mat-none">（未找到简要说明）</span>') +
        row('正文', m.bodyLen
          ? (m.bodyLen + ' 字 · ' + m.bodySecCount + ' 个文段' + (m.bodyText ? '<div class="ai-mat-none">' + esc(clipText(m.bodyText, 60)) + '</div>' : ''))
          : '<span class="ai-mat-none">（未找到正文内容段）</span>') +
        row('其他文案', '页面四角文案：' + yesNo(m.tags) + ' 行动卡：' + yesNo(m.action) + ' 风险提示：' + yesNo(m.risk)) +
        row('底图', baseOk
          ? '<span class="dp-tag ok">已生成</span>' + esc(baseName) + ' <span class="ai-mat-note">将作为 baseImage 上传材料</span>'
          : '<span class="dp-tag warn">未生成</span> <span class="ai-mat-note">请先回到留存底稿库生成底图</span>');
    }
    const flowFromList = (state.flows || []).find((x) => x && x.id === state.publishFlowId) || null;
    const flowDetail = state.publishFlowId ? (state.publishFlowsDetails || {})[state.publishFlowId] : null;
    const flowStepCount = flowDetail && Array.isArray(flowDetail.steps) ? flowDetail.steps.length
      : ((flowFromList && (Number(flowFromList.stepCount) || (Array.isArray(flowFromList.steps) ? flowFromList.steps.length : 0))) || 0);
    const flowHtml = row('录制流程', flowFromList
      ? (esc(flowFromList.name || '未命名流程') + (flowStepCount ? '（' + flowStepCount + ' 步 · AI 按此路径执行）' : '（AI 按此路径执行）'))
      : '<span class="ai-mat-none">' + (state.flows.length ? '请选择录制视频生成的流程' : '暂无录制流程：AI 仅操作当前页表单') + '</span>');
    el.innerHTML = '<div class="dp-map-title">AI 将使用以下材料</div>' + flowHtml + draftHtml +
      row('产品', esc(productText)) +
      row('份额', esc(shareText));
  }

  function aiPassContext(batch, run) {
    const passes = Array.isArray(batch && batch.passes) ? batch.passes : [];
    const total = passes.length || 1;
    let idx = -1;
    if (batch && batch.currentRunId) idx = passes.findIndex((p) => p && p.runId === batch.currentRunId);
    if (idx < 0 && batch && Number.isInteger(batch.currentIndex)) idx = batch.currentIndex;
    if (idx < 0 && run && Number.isInteger(run.passIndex)) idx = run.passIndex;
    if (idx < 0) idx = 0;
    let pass = passes[idx] || null;
    if (!pass && run) pass = { index: idx, shareClass: run.shareClass || '', shareClassLabel: run.shareClassLabel || '', runId: run.id || '' };
    const passNo = (pass && Number.isInteger(pass.index)) ? pass.index + 1 : idx + 1;
    let label = batchPassClassLabel(pass, batch);
    if (!label && run) label = String(run.shareClassLabel || (run.shareClass ? (String(run.shareClass).toUpperCase() + '类') : '') || '');
    return { passes, total, multi: total > 1, idx, pass, passNo, label: label || '' };
  }

  // AI 批次/单 run 的状态文案（与固定流程文案分开）
  function aiNoteInfo(batch, run) {
    const status = String((batch && batch.status) || '');
    const ctx = aiPassContext(batch, run);
    const total = ctx.total;
    const multi = ctx.multi;
    const passNo = ctx.passNo;
    const label = ctx.label || '';
    const passWord = '第 ' + passNo + '/' + total + ' 遍' + (label ? ' ' + label : '');
    const passPrefix = multi ? (passWord + ' · ') : '';
    const curRunId = (batch && batch.currentRunId) || '';
    const curRun = (run && (!curRunId || run.id === curRunId)) ? run : null;
    const rs = String((curRun && curRun.status) || status);
    const steps = curRun && Array.isArray(curRun.steps) ? curRun.steps : [];
    const doneN = steps.filter((s) => ['ok', 'failed', 'skipped'].indexOf(s && s.status) >= 0).length;
    const pend = (curRun && curRun.pending) || null;
    const passErr = (ctx.pass && ctx.pass.error) || (batch && batch.error) || (curRun && curRun.error) || '未知原因';
    const summary = String((curRun && curRun.summary) || (run && run.summary) || '').trim();

    if (rs === 'waiting_confirm') {
      return { cls: 'warn', text: passPrefix + 'AI 准备提交，等待你确认：' + ((pend && pend.message) || '请在确认弹窗中点击「确认继续」或「取消并停止」。') };
    }
    if (rs === 'waiting_user') {
      return { cls: 'warn', text: passPrefix + 'AI 需要你手动处理：' + ((pend && pend.message) || '请在内嵌浏览器里手动处理后点「我已完成，继续」。') };
    }
    if (status === 'failed' || rs === 'failed') {
      let errText = passErr;
      let head = '';
      if (batch) {
        const passes = ctx.passes || [];
        let failIdx = passes.findIndex((p) => p && p.status === 'failed');
        if (failIdx < 0) failIdx = ctx.idx;
        const fp = passes[failIdx] || ctx.pass;
        const fNo = (fp && Number.isInteger(fp.index)) ? fp.index + 1 : failIdx + 1;
        const fLabel = batchPassClassLabel(fp, batch) || label;
        if (multi) head = '第 ' + fNo + '/' + total + ' 遍' + (fLabel ? ' ' + fLabel : '') + ' · ';
        errText = (fp && fp.error) || (batch && batch.error) || passErr;
      }
      return { cls: 'err', text: 'AI 实时操作失败：' + head + errText };
    }
    if (status === 'stopped' || rs === 'stopped') {
      return { cls: 'warn', text: 'AI 实时操作已停止' + (multi ? '（' + passWord + '）' : '') + '。' };
    }
    if (status === 'done') {
      if (multi) {
        const passes = ctx.passes || [];
        const labels = passes.map((p) => batchPassClassLabel(p, batch)).filter(Boolean);
        const allLabels = labels.length === total ? labels.join('、') : '各遍';
        const times = total === 2 ? '两遍' : (total + ' 遍');
        return { cls: 'ok', text: 'AI 实时操作完成：' + allLabels + ' ' + times + '均已提交。' };
      }
      return { cls: 'ok', text: 'AI 实时操作完成：' + (summary || ('第 ' + passNo + ' 遍已完成')) };
    }
    if (rs === 'done') {
      if (multi) {
        return { cls: '', text: 'AI 正在实时操作（' + passWord + '）· 本遍已完成，正在开始下一遍…' };
      }
      return { cls: 'ok', text: 'AI 实时操作完成：' + (summary || ('第 ' + passNo + ' 遍已完成')) };
    }
    return {
      cls: '',
      text: 'AI 正在实时操作' + (multi ? '（' + passWord + '）' : '') + ' · 已完成 ' + doneN + ' 步，正在逐步点击/输入…',
    };
  }

  function batchNoteInfo(batch, run) {
    const curRunIdForMode = (batch && batch.currentRunId) || '';
    const runForMode = (run && (!curRunIdForMode || run.id === curRunIdForMode)) ? run : null;
    const isAi = !!((batch && batch.mode === 'ai') || (runForMode && runForMode.mode === 'ai') || (run && run.mode === 'ai' && !batch));
    if (isAi) return aiNoteInfo(batch, runForMode || run || null);
    const status = String((batch && batch.status) || '');
    const passes = Array.isArray(batch && batch.passes) ? batch.passes : [];
    const total = passes.length || 1;
    const multi = total > 1;
    let idx = -1;
    if (batch && batch.currentRunId) idx = passes.findIndex((p) => p && p.runId === batch.currentRunId);
    if (idx < 0 && batch && Number.isInteger(batch.currentIndex)) idx = batch.currentIndex;
    if (idx < 0) idx = 0;
    const pass = passes[idx] || null;
    const passNo = (pass && Number.isInteger(pass.index)) ? pass.index + 1 : idx + 1;
    const label = batchPassClassLabel(pass, batch);
    const curRunId = (batch && batch.currentRunId) || '';
    const curRun = (run && (!curRunId || run.id === curRunId)) ? run : null;
    const flowName = (batch && batch.flowName) || (curRun && curRun.flowName) || '';
    const steps = curRun && Array.isArray(curRun.steps) ? curRun.steps : [];
    const doneN = steps.filter((s) => ['ok', 'failed', 'skipped'].indexOf(s.status) >= 0).length;
    const passErr = (pass && pass.error) || (batch && batch.error) || (curRun && curRun.error) || '未知原因';

    if (!multi) {
      // 单遍：沿用原「自动发布」文案思路
      const rs = (curRun && curRun.status) || status;
      if (rs === 'running') {
        return { cls: '', text: '自动发布进行中：' + flowName + ' · 已完成 ' + doneN + '/' + steps.length + ' 步，正在内嵌浏览器里自动上传…' };
      }
      if (rs === 'waiting_confirm') {
        return { cls: 'warn', text: '自动发布等待你确认提交：请在确认弹窗（或电脑屏幕弹窗）中点击「确认继续」或「取消并停止」。' };
      }
      if (rs === 'waiting_user') {
        return { cls: 'warn', text: '自动发布需要你手动处理：请在内嵌浏览器里处理后，在弹窗中点「我已完成，继续」。' };
      }
      if (rs === 'done') {
        return { cls: 'ok', text: '自动发布完成：' + flowName + '（' + clockOf((curRun && curRun.endedAt) || batch.endedAt) + '）。' };
      }
      if (rs === 'failed') {
        return { cls: 'err', text: '自动发布失败：' + ((curRun && curRun.error) || passErr) };
      }
      if (rs === 'stopped') {
        return { cls: 'warn', text: '自动发布已停止。' };
      }
      return { cls: '', text: '' };
    }

    // 多遍（如 A类 + C类）
    if (status === 'running') {
      if (curRun && curRun.status === 'waiting_confirm') {
        return { cls: 'warn', text: '第 ' + passNo + '/' + total + ' 遍 ' + label + ' 等待你确认提交：请在确认弹窗（或电脑屏幕弹窗）中点击「确认继续」或「取消并停止」。' };
      }
      if (curRun && curRun.status === 'waiting_user') {
        return { cls: 'warn', text: '第 ' + passNo + '/' + total + ' 遍 ' + label + ' 需要你手动处理：请在内嵌浏览器里处理后，在弹窗中点「我已完成，继续」。' };
      }
      const stepsText = steps.length ? ('已完成 ' + doneN + '/' + steps.length + ' 步，') : '';
      return { cls: '', text: '自动发布进行中（第 ' + passNo + '/' + total + ' 遍 · ' + label + '）：' + stepsText + '正在内嵌浏览器里自动上传…' };
    }
    if (status === 'waiting_confirm') {
      return { cls: 'warn', text: '第 ' + passNo + '/' + total + ' 遍 ' + label + ' 等待你确认提交：请在确认弹窗（或电脑屏幕弹窗）中点击「确认继续」或「取消并停止」。' };
    }
    if (status === 'done') {
      const labels = passes.map((p) => batchPassClassLabel(p, batch)).filter(Boolean);
      const allLabels = labels.length === total ? labels.join('、') : '各遍';
      const times = total === 2 ? '两遍' : (total + ' 遍');
      return { cls: 'ok', text: '自动发布完成：' + allLabels + ' ' + times + '均已提交。' };
    }
    if (status === 'failed') {
      let failIdx = passes.findIndex((p) => p && p.status === 'failed');
      if (failIdx < 0 && pass && pass.status === 'failed') failIdx = idx;
      if (failIdx < 0) failIdx = idx;
      const fp = passes[failIdx] || pass;
      const fNo = (fp && Number.isInteger(fp.index)) ? fp.index + 1 : failIdx + 1;
      const fLabel = batchPassClassLabel(fp, batch);
      const err = (fp && fp.error) || (batch && batch.error) || passErr;
      return { cls: 'err', text: '第 ' + fNo + '/' + total + ' 遍 ' + fLabel + ' 失败：' + err };
    }
    if (status === 'stopped') {
      return { cls: 'warn', text: '已停止（第 ' + passNo + '/' + total + ' 遍）' };
    }
    return { cls: '', text: '' };
  }

  function renderPublishRunNote() {
    const note = $('publishRunNote');
    const btn = $('btnDraftPublish');
    const run = state.run;
    const batch = (state.batch && state.batchId && state.batch.id === state.batchId) ? state.batch : null;
    const batchBusy = batchActive(batch);
    const singleBusy = !batch && !!(runActive() && run && state.publishRunId && run.id === state.publishRunId);
    if (note) {
      if (batch) {
        const info = batchNoteInfo(batch, run);
        note.className = 'dp-run-note' + (info.cls ? ' ' + info.cls : '') + (info.text ? '' : ' hidden');
        note.textContent = info.text || '';
      } else if (!state.publishRunId || !run || run.id !== state.publishRunId) {
        note.className = 'dp-run-note hidden';
        note.textContent = '';
      } else {
        let cls = 'dp-run-note';
        let text = '';
        const steps = run.steps || [];
        const doneN = steps.filter((s) => ['ok', 'failed', 'skipped'].indexOf(s.status) >= 0).length;
        if (run.mode === 'ai') {
          const info = aiNoteInfo(null, run);
          cls += (info.cls ? ' ' + info.cls : '') + (info.text ? '' : ' hidden');
          text = info.text || '';
        } else if (run.status === 'running') {
          text = '自动发布进行中：' + (run.flowName || '') + ' · 已完成 ' + doneN + '/' + steps.length + ' 步，正在内嵌浏览器里自动上传…';
        } else if (run.status === 'waiting_confirm') {
          cls += ' warn';
          text = '自动发布等待你确认提交：请在确认弹窗（或电脑屏幕弹窗）中点击「确认继续」或「取消并停止」。';
        } else if (run.status === 'waiting_user') {
          cls += ' warn';
          text = '自动发布需要你手动处理：请在内嵌浏览器里处理后，在弹窗中点「我已完成，继续」。';
        } else if (run.status === 'done') {
          cls += ' ok';
          text = '自动发布完成：' + (run.flowName || '') + '（' + clockOf(run.endedAt) + '）。';
        } else if (run.status === 'failed') {
          cls += ' err';
          text = '自动发布失败：' + (run.error || '未知原因');
        } else if (run.status === 'stopped') {
          cls += ' warn';
          text = '自动发布已停止。';
        } else {
          cls += ' hidden';
        }
        note.className = cls;
        note.textContent = text;
      }
    }
    if (btn) {
      const aiMode = state.publishMode !== 'flow';
      const working = !!state.publishing || batchBusy || singleBusy;
      btn.disabled = working || !state.publishReady;
      btn.textContent = working
        ? (aiMode ? (state.publishing ? '正在提交…' : 'AI 正在操作…') : '正在发布…')
        : (aiMode ? '开始 AI 自动发布' : '开始自动发布');
    }
  }

  function renderAiProgress(batch, run) {
    const box = $('aiRunBox');
    if (!box) return;
    const curBatch = (state.batch && state.batchId && state.batch.id === state.batchId) ? state.batch : null;
    const b = batch !== undefined && batch !== null ? batch : curBatch;
    const r = run !== undefined ? run : state.run;
    const isAiBatch = !!(b && b.mode === 'ai');
    const isAiRun = !!(r && r.mode === 'ai');
    const show = isAiBatch || (isAiRun && !curBatch && state.publishRunId && r.id === state.publishRunId);
    if (!show) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    const activeBatch = isAiBatch ? b : null;
    const curRunId = (activeBatch && activeBatch.currentRunId) || '';
    const activeRun = (r && (!curRunId || r.id === curRunId)) ? r : (r || null);
    const ctx = aiPassContext(activeBatch, activeRun);
    const shareLabel = ctx.label || '';
    let title = 'AI 实时操作';
    if (ctx.multi) title += ' · 第 ' + ctx.passNo + '/' + ctx.total + ' 遍' + (shareLabel ? ' · ' + shareLabel : '');
    else if (shareLabel) title += ' · ' + shareLabel;
    const titleEl = $('aiRunTitle');
    if (titleEl) titleEl.textContent = title;

    const status = String((activeRun && activeRun.status) || (activeBatch && activeBatch.status) || '');
    const badge = $('aiRunBadge');
    const badgeText = $('aiRunBadgeText');
    if (badge) {
      if (status) {
        badge.className = 'run-badge ' + status;
        badge.classList.remove('hidden');
        if (badgeText) badgeText.textContent = STATUS_LABELS[status] || status;
      } else {
        badge.classList.add('hidden');
      }
    }
    const stopBtn = $('aiStopBtn');
    if (stopBtn) {
      const canStop = status === 'running';
      stopBtn.classList.toggle('hidden', !canStop);
      if (canStop) { stopBtn.disabled = false; stopBtn.textContent = '停止运行'; }
    }

    // 步骤列表：新步骤 / 状态变化时自动滚到底部
    const steps = activeRun && Array.isArray(activeRun.steps) ? activeRun.steps : [];
    const stepsBox = $('aiRunSteps');
    if (stepsBox) {
      const lastStep = steps.length ? steps[steps.length - 1] : null;
      const stepKey = (activeRun && activeRun.id ? activeRun.id : '') + ':' + steps.length + ':' + ((lastStep && lastStep.status) || '');
      const nearBottom = stepsBox.scrollHeight - stepsBox.scrollTop - stepsBox.clientHeight < 48;
      if (!steps.length) {
        stepsBox.innerHTML = '<div class="ai-empty">' + ((activeRun && activeRun.status === 'running') || (activeBatch && activeBatch.status === 'running')
          ? 'AI 正在查看页面，准备下一步操作…'
          : (status === 'done' ? '本次没有记录操作步骤。' : '暂无操作步骤')) + '</div>';
      } else {
        stepsBox.innerHTML = steps.map((st, i) => {
          const s = st && typeof st === 'object' ? st : {};
          const stStatus = String(s.status || 'pending');
          const cls = ['pending', 'running', 'ok', 'failed', 'waiting', 'skipped'].indexOf(stStatus) >= 0 ? stStatus : 'pending';
          const icon = PENDING_ICONS[stStatus] || '·';
          const statusText = ({ running: '进行中', ok: '完成', failed: '失败', waiting: '等待', skipped: '跳过', pending: '待开始' })[cls] || stStatus;
          const no = Number.isInteger(s.index) ? s.index + 1 : i + 1;
          const thought = s.thought ? '<div class="ai-step-thought">AI 想法：' + esc(s.thought) + '</div>' : '';
          const msg = s.message ? '<div class="ai-step-msg">' + esc(s.message) + '</div>' : '';
          const action = s.action ? '<span class="ai-step-act" title="动作">' + esc(s.action) + '</span>' : '';
          const thumb = s.screenshot ? '<img class="ai-step-thumb" src="' + esc(s.screenshot) + '" alt="第 ' + no + ' 步截图" data-preview="' + esc(s.screenshot) + '" data-preview-caption="AI 第 ' + no + ' 步页面截图">' : '';
          return '<div class="ai-step ' + cls + '">' +
            '<span class="ai-step-icon">' + icon + '</span>' +
            '<div class="ai-step-main">' +
              '<div class="ai-step-head">' +
                '<span class="ai-step-no">第 ' + no + ' 步</span>' +
                '<span class="ai-step-label" title="' + esc(s.label || '') + '">' + esc(s.label || s.action || '操作') + '</span>' +
                action +
                '<span class="ai-step-status">' + esc(statusText) + '</span>' +
              '</div>' +
              thought + msg +
            '</div>' +
            thumb +
          '</div>';
        }).join('');
      }
      if (nearBottom || stepKey !== state.aiStepsKey) {
        stepsBox.scrollTop = stepsBox.scrollHeight;
        state.aiStepsKey = stepKey;
      }
    }

    // 日志：最近 60 条，小字滚动
    const logs = activeRun && Array.isArray(activeRun.logs) ? activeRun.logs : [];
    const logsBox = $('aiRunLogs');
    if (logsBox) {
      const recent = logs.slice(-60);
      const logKey = (activeRun && activeRun.id ? activeRun.id : '') + ':' + logs.length + ':' + ((recent[recent.length - 1] && recent[recent.length - 1].ts) || '');
      const nearBottomLog = logsBox.scrollHeight - logsBox.scrollTop - logsBox.clientHeight < 32;
      logsBox.innerHTML = recent.length
        ? recent.map((l) => '<div class="log-line ' + esc((l && l.level) || 'info') + '"><span class="log-ts">' + esc(clockOf(l && l.ts)) + '</span><span class="log-msg">' + esc((l && l.msg) || '') + '</span></div>').join('')
        : '<div class="log-empty">暂无日志</div>';
      if (nearBottomLog || logKey !== state.aiLogsKey) {
        logsBox.scrollTop = logsBox.scrollHeight;
        state.aiLogsKey = logKey;
      }
    }

    // 待确认 / 等待人工处理 / 断点续跑操作区
    const pendingBox = $('aiPendingBox');
    const pendingMsg = $('aiPendingMsg');
    const pendingActions = $('aiPendingActions');
    if (pendingBox && pendingMsg && pendingActions) {
      let pend = activeRun && activeRun.pending ? activeRun.pending : null;
      const runStatus = activeRun && activeRun.status;
      if (!pend && runStatus === 'waiting_confirm') pend = { type: 'confirm', message: 'AI 准备提交，请确认是否继续。', stepLabel: '', stepIndex: 0 };
      if (!pend && runStatus === 'waiting_user') pend = { type: 'manual', message: '请在内嵌浏览器里手动处理后继续。', stepLabel: '', stepIndex: 0 };
      const cp = activeRun && activeRun.checkpoint && typeof activeRun.checkpoint === 'object' ? activeRun.checkpoint : null;
      const canResume = !runActive() && !!activeRun && (runStatus === 'failed' || runStatus === 'stopped') && !!(cp && cp.canResume);
      if (pend && (pend.type === 'confirm' || pend.type === 'manual') && runActive()) {
        const isManual = pend.type === 'manual';
        let msg = String(pend.message || (isManual ? '请在内嵌浏览器里手动处理后继续。' : 'AI 准备提交，请确认是否继续。'));
        if (pend.stepLabel) msg = '第 ' + ((Number(pend.stepIndex) || 0) + 1) + ' 步 · ' + pend.stepLabel + '\n' + msg;
        pendingMsg.textContent = msg;
        const pendingKey = (activeRun.id || '') + ':' + pend.type + ':' + (pend.stepIndex || 0) + ':' + (pend.message || '');
        if (pendingActions.dataset.key !== pendingKey) {
          pendingActions.dataset.key = pendingKey;
          pendingActions.innerHTML = isManual
            ? '<button class="btn sm primary" type="button" data-ai-act="approve">我已完成，继续</button><button class="btn sm" type="button" data-ai-act="stop">停止运行</button>'
            : '<button class="btn sm primary" type="button" data-ai-act="approve">确认继续</button><button class="btn sm danger" type="button" data-ai-act="reject">取消并停止</button>';
        }
        pendingBox.classList.remove('hidden');
      } else if (canResume) {
        let msg = '上次运行未完成。请保持内嵌浏览器停留在断点所在页面，再点「从断点继续」。';
        if (cp.phase === 'submit') {
          if (cp.submitClicked) msg = '上次运行已点击提交按钮但未确认成功。点「从断点继续」将恢复人工确认状态，不会重复点击提交。';
          else if (cp.fillComplete && !cp.approved) msg = '上次运行停在提交前：内容已填写完成。点「从断点继续」将恢复确认状态，不会自动提交。';
          else msg = '上次运行停在提交阶段。请保持内嵌浏览器在当前页面，点「从断点继续」继续提交发布。';
        } else if (cp.kind === 'replay') {
          msg = '上次回放停在第 ' + ((Number(cp.replayDone) || 0) + 1) + '/' + (Number(cp.total) || 0) + ' 步。请保持内嵌浏览器在断点页面，点「从断点继续」从已完成步骤之后接着回放。';
        } else {
          msg = '上次 AI 填写未完成。请保持内嵌浏览器在当前页面，点「从断点继续」由 AI 接着完成剩余操作。';
        }
        pendingMsg.textContent = msg;
        const resumeKey = (activeRun.id || '') + ':resume:' + runStatus + ':' + (cp.at || '') + ':' + (cp.phase || '') + ':' + (cp.replayDone === undefined || cp.replayDone === null ? '' : cp.replayDone);
        if (pendingActions.dataset.key !== resumeKey) {
          pendingActions.dataset.key = resumeKey;
          pendingActions.innerHTML = '<button class="btn sm primary" type="button" data-ai-act="resume">从断点继续</button>';
        }
        pendingBox.classList.remove('hidden');
      } else {
        pendingBox.classList.add('hidden');
        pendingActions.innerHTML = '';
        pendingActions.dataset.key = '';
        pendingMsg.textContent = '';
      }
    }
  }

  async function stopActiveRun() {
    const aiStopBtn = $('aiStopBtn');
    if (aiStopBtn) { aiStopBtn.disabled = true; aiStopBtn.textContent = '正在停止…'; }
    const run = state.run;
    const runId = (run && run.id && runActive()) ? run.id : '';
    if (runId) {
      await stopRun();
      return;
    }
    const rid = (state.batch && state.batch.currentRunId) || state.publishRunId || '';
    if (!rid) {
      if (aiStopBtn) { aiStopBtn.disabled = false; aiStopBtn.textContent = '停止运行'; }
      return;
    }
    try {
      await api('/runs/' + encodeURIComponent(rid) + '/stop', { method: 'POST' });
      toast('已发送停止指令，AI 正在停止…', 'info');
    } catch (e) {
      toast('停止失败：' + e.message, 'err');
      if (aiStopBtn) { aiStopBtn.disabled = false; aiStopBtn.textContent = '停止运行'; }
    }
    closePendingModal();
    refreshCurrentRun(rid, 300);
  }

  function renderPublishPreview() {
    const flowDetail = state.publishFlowId ? state.publishFlowsDetails[state.publishFlowId] : null;
    const flowFromList = (state.flows || []).find((item) => item.id === state.publishFlowId) || null;
    const draftFromList = state.drafts.find((d) => d.id === state.draftId) || null;
    const draft = state.draftDetail || draftFromList || null;
    const stateEl = $('draftPublishState');
    const summaryEl = $('draftSummary');
    const mapEl = $('publishMap');
    const warnEl = $('publishWarn');
    const fromNote = $('publishFromNote');
    if (!summaryEl || !mapEl || !warnEl) return;
    const warns = [];
    const aiMode = state.publishMode !== 'flow';
    const isCommunity = state.contentType === 'community';
    applyPublishModeUI();

    // 发布内容类型：留存底稿 / 社区文章（切换对应字段）
    const contentTypeSel = $('publishContentType');
    if (contentTypeSel) contentTypeSel.value = isCommunity ? 'community' : 'draft';
    const draftFieldEl = $('publishDraftField');
    if (draftFieldEl) draftFieldEl.classList.toggle('hidden', isCommunity);
    const commFieldEl = $('communityArticleField');
    if (commFieldEl) commFieldEl.classList.toggle('hidden', !isCommunity);
    const prodRowEl = $('publishProductRow');
    if (prodRowEl) prodRowEl.classList.toggle('hidden', isCommunity);
    const shareHintTop = $('publishShareHint');
    if (shareHintTop) shareHintTop.classList.toggle('hidden', isCommunity);

    // 产品与份额下拉同步（社区文章不走产品/份额两遍流程）
    if (!isCommunity) {
      renderPublishProductSelect();
      renderPublishShareSelect();
      renderPublishProductNote();
    } else {
      const pn = $('publishProductNote');
      if (pn) pn.classList.add('hidden');
    }

    const ctx = publishShareContext();
    const product = ctx.product;
    const shareIsBoth = state.publishShareClass === 'both';
    const hasProductBind = flowHasBindIn(flowDetail, PRODUCT_BINDS);
    const hasShareBind = flowHasBindIn(flowDetail, SHARE_BINDS);

    // 顶部状态：已选底稿/社区文章 + 当前流程
    if (stateEl) {
      if (isCommunity) {
        if (!state.communityArticles.length) stateEl.textContent = state.communityLoaded ? '没有可用社区文章' : '正在读取社区文章…';
        else if (!state.communityArticleId) stateEl.textContent = '未选择社区文章';
        else if (aiMode) stateEl.textContent = '社区文章已选 · AI 实时操作';
        else stateEl.textContent = '社区文章已选 · 固定流程不支持';
      } else if (!state.drafts.length) stateEl.textContent = '没有可用底稿';
      else if (!state.draftId) stateEl.textContent = '未选择底稿';
      else if (aiMode) stateEl.textContent = '底稿已选 · AI 实时操作';
      else stateEl.textContent = '底稿已选 · 流程：' + ((flowDetail && flowDetail.name) || (flowFromList && flowFromList.name) || '未选择');
    }
    // 从留存底稿库带 draftId 进入时的醒目提示（不自动运行，等待登录后手动点开始）
    if (fromNote) {
      if (!isCommunity && state.queryDraftId) {
        const label = draft ? (draftLabel(draft) || state.queryDraftId) : state.queryDraftId;
        const fname = (flowDetail && flowDetail.name) || (flowFromList && flowFromList.name) || '';
        const prodText = ctx.product ? (ctx.product.name || '') : '未选择';
        const shareText = ctx.product ? shareSelectionLabel(ctx) : '未选择';
        fromNote.textContent = aiMode
          ? ('已从留存底稿库选中底稿：' + label + '。发布方式：AI 实时操作。产品：' + prodText + '；份额类别：' + shareText + '。请先在下方【内嵌浏览器】打开目标网页并登录，登录好后点「开始 AI 自动发布」（不会自动开始运行）。')
          : ('已从留存底稿库选中底稿：' + label + '。当前自动操作流程：' + (fname || '未选择') + '。产品：' + prodText + '；份额类别：' + shareText + '。请先在下方【内嵌浏览器】打开目标网页并登录，登录好后点「开始自动发布」（不会自动开始运行）。');
        fromNote.classList.remove('hidden');
      } else {
        fromNote.textContent = '';
        fromNote.classList.add('hidden');
      }
    }

    // 底稿 / 社区文章摘要
    if (isCommunity) {
      if (state.communityError && !state.communityArticles.length) summaryEl.innerHTML = '读取社区文章失败：' + esc(state.communityError);
      else if (!state.communityLoaded) summaryEl.innerHTML = '正在读取社区文章…';
      else if (!state.communityArticles.length) summaryEl.innerHTML = '还没有社区文章，请先到「社区」板块上传 Word 文章。';
      else if (!state.communityArticleId) summaryEl.innerHTML = '请选择一篇社区文章。';
      else {
        const a = state.communityDetail || (state.communityArticles.find((x) => x.id === state.communityArticleId) || {});
        const pub = a.publish || {};
        const title = a.title || state.communityArticleId;
        let html = '<b title="' + esc(title) + '">' + esc(title) + '</b>';
        const meta = [];
        if (a.columnName) meta.push('栏目：' + a.columnName);
        const charsN = pub.chars !== undefined ? pub.chars : a.chars;
        if (charsN) meta.push('正文 ' + charsN + ' 字');
        const imgN = pub.imageCount !== undefined ? pub.imageCount : ((a.images || []).length);
        meta.push('图片 ' + (imgN || 0) + ' 张');
        if (pub.styledParagraphCount) meta.push('带样式段落 ' + pub.styledParagraphCount + ' 段');
        if (meta.length) html += '<div class="dp-meta">' + esc(meta.join(' · ')) + '</div>';
        if (state.communityDetailLoading) html += '<div class="dp-meta">正在读取文章详情…</div>';
        else if (state.communityDetailError) html += '<div class="dp-meta">读取文章详情失败：' + esc(state.communityDetailError) + '</div>';
        else html += '<div class="dp-meta">发布时标题、正文样式与正文图片均按这篇社区文章填写。</div>';
        summaryEl.innerHTML = html;
      }
    } else if (state.draftsError && !state.drafts.length) {
      summaryEl.innerHTML = '读取留存底稿失败：' + esc(state.draftsError);
    } else if (!state.drafts.length) {
      summaryEl.innerHTML = '还没有留存底稿，请先到留存底稿库导入底稿。';
    } else if (!state.draftId) {
      summaryEl.innerHTML = '请选择一份留存底稿。';
    } else {
      const d = draft || {};
      const title = d.title || d.filename || state.draftId;
      const product = d.productName || d.product || '';
      const dateStr = d.dateLabel || d.date || '';
      const secCount = state.draftDetail
        ? ((state.draftDetail.sections || []).length)
        : ((draftFromList && draftFromList.sections !== undefined) ? draftFromList.sections : '');
      const baseOk = hasBaseImageOf(state.draftDetail) || hasBaseImageOf(draftFromList);
      let html = '<b title="' + esc(title) + '">' + esc(title) + '</b>';
      const meta = [];
      if (product) meta.push('产品：' + product);
      if (dateStr) meta.push('日期：' + dateStr);
      if (secCount !== '' && secCount !== null && secCount !== undefined) meta.push('文段 ' + secCount + ' 段');
      if (meta.length) html += '<div class="dp-meta">' + esc(meta.join(' · ')) + '</div>';
      html += '<div class="dp-meta">底图：' + (baseOk
        ? '<span class="dp-tag ok">已生成' + (state.draftDetail && state.draftDetail.baseImage ? '（' + esc(state.draftDetail.baseImage.name || '底图') + '）' : '') + '</span>'
        : '<span class="dp-tag warn">未生成</span>') + '</div>';
      if (state.draftDetailLoading) html += '<div class="dp-meta">正在读取底稿详情…</div>';
      else if (state.draftDetailError) html += '<div class="dp-meta">读取底稿详情失败：' + esc(state.draftDetailError) + '</div>';
      summaryEl.innerHTML = html;
    }

    // 流程变量映射预览：变量中文标签 ← 绑定名称（仅在固定流程模式下显示；AI 模式用材料摘要替代）
    if (aiMode) {
      mapEl.innerHTML = '';
    } else if (!state.flows.length) {
      mapEl.innerHTML = '<div class="dp-map-empty">还没有自动操作流程。请先在左侧新建流程并录制/上传发布步骤，再在流程编辑里绑定留存底稿。</div>';
    } else if (!state.publishFlowId) {
      mapEl.innerHTML = '<div class="dp-map-empty">请选择一个自动操作流程。</div>';
    } else if (!flowDetail) {
      mapEl.innerHTML = '<div class="dp-map-empty">正在读取流程变量…' + esc((flowFromList && flowFromList.name) || '') + '</div>';
    } else if (!flowDetail.variables.length) {
      mapEl.innerHTML = '<div class="dp-map-empty">这个流程还没有变量，无法从留存底稿自动填写。请先在流程编辑里添加变量并设置「绑定留存底稿」。</div>';
    } else {
      mapEl.innerHTML = '<div class="dp-map-title">变量映射预览（' + esc(flowDetail.name || '未命名流程') + '）</div>' +
        flowDetail.variables.map((v) => {
          const bound = !!v.bind;
          return '<div class="dp-map-row' + (bound ? '' : ' unbound') + '">' +
            '<span class="dp-var">' + esc(v.label || v.key) + '</span>' +
            '<span class="dp-key">{{' + esc(v.key) + '}}</span>' +
            '<span class="dp-arrow">←</span>' +
            '<span class="dp-bind">' + esc(bound ? bindPreviewText(v.bind) : '未绑定（手动/默认值）') + '</span>' +
          '</div>';
        }).join('');
    }

    // 提示与禁用条件
    if (isCommunity) {
      if (state.communityError && !state.communityArticles.length) warns.push('读取社区文章失败：' + state.communityError);
      else if (!state.communityLoaded) warns.push('正在读取社区文章…');
      else if (!state.communityArticles.length) warns.push('还没有社区文章，请先在「社区」板块上传 Word 文章。');
      else if (!state.communityArticleId) warns.push('请先选择一篇社区文章。');
      else if (state.communityDetailLoading) warns.push('正在读取社区文章详情…');
      else if (!state.communityDetail) warns.push(state.communityDetailError ? ('读取社区文章失败：' + state.communityDetailError) : '正在读取社区文章详情…');
      else if (state.publishMode !== 'ai') warns.push('社区文章发布请选择「AI 实时操作」方式。');
      if (state.flows.length) {
        if (!state.publishFlowId) warns.push('请选择录制视频生成的流程，AI 将按该流程操作。');
        else if (!flowDetail && !flowFromList) warns.push('正在读取录制流程…');
      }
    } else {
      if (state.draftQueryWarn) warns.push(state.draftQueryWarn);
      if (!state.drafts.length) {
        warns.push(state.draftsError ? ('读取留存底稿失败：' + state.draftsError) : '还没有留存底稿，请先到留存底稿库导入底稿。');
      } else if (!state.draftId) {
        warns.push('请先选择一份留存底稿。');
      } else if (state.draftDetailLoading) {
        warns.push('正在读取底稿详情…');
      } else if (!state.draftDetail) {
        warns.push(state.draftDetailError ? ('读取底稿详情失败：' + state.draftDetailError) : '正在读取底稿详情…');
      } else if (!hasBaseImageOf(state.draftDetail)) {
        warns.push('该底稿还没有底图，请回到留存底稿库点「自动发布」或先生成底图。');
      }
      if (!aiMode) {
        if (!state.flows.length) {
          warns.push('还没有自动操作流程，请先在左侧创建流程并录制/上传发布步骤。');
        } else if (!state.publishFlowId) {
          warns.push('请先选择自动操作流程。');
        } else if (!flowDetail) {
          warns.push('正在读取流程变量，请稍候…');
        } else if (countBound(flowDetail) === 0) {
          warns.push('这个流程还没有把变量绑定到留存底稿，请先在流程编辑里设置「绑定留存底稿」。');
        }
      }
      // 产品与份额条件
      if (!state.productsLoaded && !state.products.length) {
        warns.push('正在读取产品库…');
      } else if (state.productsError && !state.products.length) {
        warns.push('读取产品库失败：' + state.productsError + '，请点「刷新产品库」重试。');
      } else if (!state.products.length) {
        warns.push('产品库为空，请点「刷新产品库」或联系管理员确认产品库配置。');
      } else if (!product) {
        warns.push('请选择产品。');
      } else if (productShares(product).length && shareValuesOf(product).indexOf(state.publishShareClass) < 0) {
        warns.push('请选择份额类别。');
      }
      if (aiMode && state.flows.length) {
        if (!state.publishFlowId) warns.push('请选择录制视频生成的流程，AI 将按该流程操作。');
        else if (!flowDetail && !flowFromList) warns.push('正在读取录制流程…');
      }
      if (!aiMode && flowDetail) {
        if (!hasProductBind) {
          warns.push('这个流程没有绑定 {{product}} 变量：选产品不会自动改变页面里的选项，请先在流程编辑里把选产品步骤的值改为 {{product}}');
        }
        if (!hasShareBind) {
          if (shareIsBoth) {
            warns.push('这个流程还没有绑定份额变量（{{shareClass}}），无法同时上传 A 类和 C 类');
          } else {
            warns.push('这个流程没有绑定 {{shareClass}} 变量：选份额类别不会自动改变页面里的选项，请把选份额步骤的值改为 {{shareClass}}');
          }
        }
      }
    }
    const shareOk = !!product && (!productShares(product).length || shareValuesOf(product).indexOf(state.publishShareClass) >= 0);
    const bothOk = !(shareIsBoth && !hasShareBind);
    const draftReady = !!(state.drafts.length && state.draftId && state.draftDetail && hasBaseImageOf(state.draftDetail));
    const productReady = !!(state.products.length && product && shareOk);
    const communityReady = !!(state.communityLoaded && state.communityArticleId && state.communityDetail && state.publishMode === 'ai' && (!state.flows.length || !!state.publishFlowId));
    const ready = isCommunity
      ? communityReady
      : (aiMode
        ? !!(draftReady && productReady && (!state.flows.length || !!state.publishFlowId))
        : !!(draftReady && state.flows.length && state.publishFlowId && flowDetail && countBound(flowDetail) > 0 && productReady && bothOk));
    state.publishReady = ready;
    if (warns.length) {
      warnEl.textContent = warns.join(' ');
      warnEl.classList.remove('hidden');
    } else {
      warnEl.textContent = '';
      warnEl.classList.add('hidden');
    }
    renderAiMaterialsPreview();
    renderPublishRunNote();
    renderAiProgress();
  }

  // 按当前上下文刷新运行状态：批次发布会走 pollBatch，手动运行仍走 pollRun
  function refreshCurrentRun(runId, delayMs) {
    const fn = () => {
      if (state.batchId && state.batch && state.batch.id === state.batchId) pollBatch(state.batchId);
      else if (runId) pollRun(runId);
    };
    if (delayMs) setTimeout(fn, delayMs);
    else fn();
  }

  // 批次轮询（~800ms）：更新批次状态；currentRunId 变化时切到新一遍的 run 详情继续显示步骤与确认弹窗
  async function pollBatch(batchId) {
    if (!batchId || state.batchId !== batchId) return { ok: false, active: false };
    stopBatchPoll();
    let batch = null;
    try {
      const r = await api('/batches/' + encodeURIComponent(batchId));
      if (state.batchId !== batchId) return { ok: false, active: false };
      batch = r && r.batch && typeof r.batch === 'object' ? r.batch : null;
    } catch (e) {
      if (state.batchId !== batchId) return { ok: false, active: false };
      if (e && (e.status === 404 || e.status === 400)) {
        return { ok: false, active: false, notFound: true };
      }
      if (state.batch && state.batch.id === batchId && batchActive(state.batch)) {
        state.batch.status = 'failed';
        state.batch.error = '查询批次状态失败：' + (e.message || '未知原因');
        state.batch.endedAt = new Date().toISOString();
        if (state.run && state.run.id === state.batch.currentRunId) {
          state.run.status = 'failed';
          state.run.error = state.batch.error;
          state.run.pending = null;
        }
        closePendingModal();
        clearBatchLocal();
        renderRunOutput();
        toast('自动发布状态查询失败：' + (e.message || '未知原因'), 'err');
      }
      return { ok: false, active: false };
    }
    if (!batch) batch = { id: batchId, status: 'failed', error: '批次信息为空', passes: [] };
    if (!batch.id) batch.id = batchId;
    if (!Array.isArray(batch.passes)) batch.passes = [];

    const prev = state.batch && state.batch.id === batchId ? state.batch : null;
    const prevCurRunId = prev ? String(prev.currentRunId || '') : '';
    state.batch = batch;

    const passes = batch.passes;
    let curPass = null;
    if (batch.currentRunId) curPass = passes.find((p) => p && p.runId === batch.currentRunId) || null;
    if (!curPass && Number.isInteger(batch.currentIndex)) curPass = passes[batch.currentIndex] || null;
    if (!curPass) curPass = passes[0] || null;
    const curRunId = String(batch.currentRunId || (curPass && curPass.runId) || '');
    const switched = !!(prevCurRunId && curRunId && prevCurRunId !== curRunId);

    if (curRunId) {
      if (switched) {
        // 第二遍开始：切到新 run 显示，并重置确认弹窗去重
        state.shownPendingKey = '';
        state.patchReloadedFor = '';
        closePendingModal();
      }
      state.publishRunId = curRunId;
      if (!state.run || state.run.id !== curRunId) {
        state.shownPendingKey = '';
        closePendingModal();
        try {
          const rr = await api('/runs/' + encodeURIComponent(curRunId));
          if (state.batchId !== batchId) return { ok: false, active: false };
          const liveRunId = String((state.batch && state.batch.currentRunId) || curRunId);
          if (liveRunId === curRunId) state.run = rr.run;
        } catch (e) { /* 单次拉取失败，下一轮再试 */ }
      } else {
        try {
          const rr = await api('/runs/' + encodeURIComponent(curRunId));
          if (state.batchId !== batchId) return { ok: false, active: false };
          const liveRunId = String((state.batch && state.batch.currentRunId) || curRunId);
          if (liveRunId === curRunId) {
            state.run = rr.run;
            if (!runActive() && state.run && state.run.patch && state.patchReloadedFor !== state.run.id) {
              state.patchReloadedFor = state.run.id;
              await afterManualPatch();
              if (state.batchId !== batchId) return { ok: false, active: false };
            }
          }
        } catch (e) { /* 忽略单次失败 */ }
      }
    }

    if (state.batchId !== batchId) return { ok: false, active: false };
    renderRunOutput();
    if (state.batch && (state.batch.mode === 'ai' || (state.run && state.run.mode === 'ai'))) renderAiProgress();
    const active = batchActive(state.batch);
    if (!active) {
      closePendingModal();
      clearBatchLocal();
      renderPublishPreview();
      return { ok: true, active: false };
    }
    handlePendingModal();
    stopBatchPoll();
    state.batchPollTimer = setTimeout(() => pollBatch(batchId), 400);
    return { ok: true, active: true };
  }

  async function startAiDraftPublish(draftId, product, shareClass, flowId, contentType) {
    const isCommunity = contentType === 'community';
    state.publishing = true;
    state.productPickHint = '';
    renderPublishRunNote();
    const btn = $('btnDraftPublish');
    if (btn) { btn.disabled = true; btn.textContent = '正在提交…'; }
    try {
      const payload = isCommunity ? { contentType: 'community', articleId: draftId } : { draftId, productId: product.id, shareClass };
      if (flowId) payload.flowId = flowId;
      const r = await api('/runs/ai-from-draft', { method: 'POST', body: payload });
      const respFlow = r && r.flow && typeof r.flow === 'object' ? r.flow : null;
      const flowIdUsed = (respFlow && respFlow.id) || flowId || '';
      const flowNameUsed = (respFlow && respFlow.name) || (((state.flows || []).find((x) => x && x.id === flowId) || {}).name) || '';
      const flowStepCount = (respFlow && Number(respFlow.stepCount)) || 0;
      state.shownPendingKey = '';
      state.patchReloadedFor = '';
      stopRunPoll();
      stopBatchPoll();
      const batchId = r.batchId || '';
      const classes = Array.isArray(r.shareClasses) && r.shareClasses.length
        ? r.shareClasses.map((c) => String(c || '').trim().toUpperCase())
        : (shareClass === 'both' ? ['A', 'C'] : [shareClass || '']);
      const runIds = Array.isArray(r.runIds) && r.runIds.length ? r.runIds : (r.runId ? [r.runId] : []);
      const firstRunId = r.runId || runIds[0] || '';
      const respProduct = r && r.product && typeof r.product === 'object' ? r.product : null;
      const productId = (respProduct && respProduct.id) || (product && product.id) || '';
      const productName = (respProduct && respProduct.name) || (product && product.name) || '';
      const draftFromList = !isCommunity ? ((state.drafts || []).find((d) => d && d.id === draftId) || null) : null;
      const commFromList = isCommunity ? ((state.communityArticles || []).find((a) => a && a.id === draftId) || null) : null;
      const draftTitle = isCommunity
        ? ((state.communityDetail && state.communityDetail.title) || (commFromList && commFromList.title) || draftId)
        : ((draftFromList && (draftFromList.title || draftFromList.filename)) || (state.draftDetail && (state.draftDetail.title || state.draftDetail.filename)) || state.draftId || '');
      let passes = runIds.map((rid, i) => {
        const c = classes[i] !== undefined ? classes[i] : '';
        return { index: i, shareClass: c, shareClassLabel: c ? (c + '类') : '默认份额', runId: rid, status: i === 0 ? 'running' : 'pending', error: '' };
      });
      if (!passes.length) {
        const c = classes[0] || '';
        passes = [{ index: 0, shareClass: c, shareClassLabel: c ? (c + '类') : '默认份额', runId: firstRunId, status: 'running', error: '' }];
      }
      state.batchId = batchId;
      state.publishRunId = firstRunId;
      state.batch = {
        id: batchId,
        mode: 'ai',
        status: 'running',
        currentIndex: 0,
        currentRunId: firstRunId,
        flowId: flowIdUsed,
        flowName: flowNameUsed || 'AI 实时操作',
        contentType: isCommunity ? 'community' : 'draft',
        articleId: isCommunity ? draftId : '',
        draftId,
        draftTitle,
        productId,
        productName,
        passes,
        startedAt: new Date().toISOString(),
        endedAt: null,
        error: null,
      };
      if (batchId) {
        try { localStorage.setItem('autoop.batchId', batchId); } catch (e) { /* ignore */ }
      }
      const passCount = passes.length;
      const shareLabel = passes[0] && passes[0].shareClassLabel ? passes[0].shareClassLabel : '';
      const shareText = shareClass === 'both' ? 'A类 + C类（分两遍）' : (shareLabel || (shareClass ? (shareClass + '类') : '默认份额'));
      const matNote = r && r.materialsSummary && typeof r.materialsSummary === 'object'
        ? ('；材料：' + (r.materialsSummary.title || draftTitle || (isCommunity ? '已选社区文章' : '已选底稿')) + (r.materialsSummary.hasBaseImage ? '（含底图）' : (Number(r.materialsSummary.imageCount) > 0 ? '（含 ' + r.materialsSummary.imageCount + ' 张正文图片）' : '')))
        : '';
      const flowNote = flowNameUsed ? ('；录制流程：' + flowNameUsed + (flowStepCount ? '（' + flowStepCount + ' 步，AI 按此流程执行）' : '')) : '；未选择录制流程';
      state.run = {
        id: firstRunId,
        mode: 'ai',
        source: 'ai',
        flowId: flowIdUsed,
        flowName: flowNameUsed || 'AI 实时操作',
        contentType: isCommunity ? 'community' : 'draft',
        articleId: isCommunity ? draftId : '',
        draftId,
        draftTitle,
        productId,
        productName,
        shareClass: passes[0] ? passes[0].shareClass : '',
        shareClassLabel: shareLabel || '默认份额',
        batchId,
        passIndex: 0,
        status: 'running',
        startedAt: new Date().toISOString(),
        endedAt: null,
        currentStepIndex: -1,
        pending: null,
        summary: '',
        error: null,
        logs: [{ ts: new Date().toISOString(), level: 'info', msg: '已提交 AI 实时操作任务（' + (productName ? ('产品：' + productName + '，') : (isCommunity ? ('社区文章：' + draftTitle + '，') : '')) + '份额：' + shareText + '，共 ' + passCount + ' 遍' + matNote + flowNote + '），' + (flowNameUsed ? 'AI 正在按录制流程操作…' : 'AI 正在查看内嵌浏览器页面…') }],
        steps: [],
        agent: { goal: '', maxSteps: 0, useImage: true },
      };
      renderRunOutput();
      toast(passCount > 1
        ? ('已开始 AI 实时操作：将依次上传 ' + passCount + ' 遍（先 A 后 C）' + (flowNameUsed ? '，按录制流程执行' : ''))
        : (flowNameUsed ? ('已开始 AI 实时操作，AI 正按录制流程「' + flowNameUsed + '」逐步操作') : '已开始 AI 实时操作，AI 正在查看页面并逐步操作'), 'ok');
      if (batchId) pollBatch(batchId);
      else pollRun(firstRunId);
    } catch (e) {
      const data = e && e.data ? e.data : null;
      const cands = data && Array.isArray(data.candidates) ? data.candidates : [];
      if (cands.length) {
        const names = cands.map((c) => (c && (c.name || c.shortName || c.id)) || '').filter(Boolean).join('、');
        state.productPickHint = '无法确定产品：' + (e.message || '') + (names ? ('（候选：' + names + '）') : '') + '，请在上方「产品」下拉中手动选择后重试。';
        const psel = $('publishProductSelect');
        if (psel) { psel.classList.add('field-invalid'); try { psel.focus(); } catch (err) { /* ignore */ } }
        toast('开始 AI 自动发布失败：' + (e.message || '无法确定产品') + '，请手动选择产品后重试', 'err');
      } else {
        toast('开始 AI 自动发布失败：' + (e && e.message ? e.message : '未知原因'), 'err');
      }
    }
    state.publishing = false;
    renderPublishPreview();
  }

  async function startDraftPublish() {
    if (state.publishing) return;
    if (state.batchId && state.batch && state.batch.id === state.batchId && batchActive(state.batch)) return;
    const aiMode = state.publishMode !== 'flow';
    const flowDetail = state.publishFlowsDetails[state.publishFlowId];
    const draftId = state.draftId;
    const isCommunity = state.contentType === 'community';
    if (isCommunity) {
      if (!aiMode) { toast('社区文章发布请使用「AI 实时操作」方式', 'warn'); return; }
      if (state.communityDetailLoading) { toast('正在读取社区文章详情，请稍候', 'warn'); return; }
      if (!state.communityArticleId || !state.communityDetail) { toast('请先选择一篇社区文章', 'warn'); return; }
      if (state.flows.length && !state.publishFlowId) { toast('请先选择录制视频生成的流程，AI 将按该流程操作', 'warn'); return; }
      await startAiDraftPublish(state.communityArticleId, null, '', state.publishFlowId || '', 'community');
      return;
    }
    if (!aiMode) {
      if (!flowDetail || !draftId) {
        toast('请先选择留存底稿和自动操作流程', 'warn');
        return;
      }
    } else if (!draftId) {
      toast('请先选择留存底稿', 'warn');
      return;
    }
    if (!state.products.length) {
      toast('产品库未加载成功，请点「刷新产品库」后重试', 'warn');
      return;
    }
    const product = selectedProduct();
    if (!product) {
      toast('请选择产品', 'warn');
      const psel = $('publishProductSelect');
      if (psel) { try { psel.focus(); } catch (e) { /* ignore */ } }
      return;
    }
    const shareClass = state.publishShareClass || '';
    if (productShares(product).length && shareValuesOf(product).indexOf(shareClass) < 0) {
      toast('请选择份额类别', 'warn');
      return;
    }
    if (aiMode) {
      if (state.flows.length && !state.publishFlowId) {
        toast('请先选择录制视频生成的流程，AI 将按该流程操作', 'warn');
        return;
      }
      if (!hasBaseImageOf(state.draftDetail)) {
        toast('该底稿还没有底图，请回到留存底稿库点「自动发布」或先生成底图', 'warn');
        return;
      }
      await startAiDraftPublish(draftId, product, shareClass, state.publishFlowId || '', 'draft');
      return;
    }
    if (shareClass === 'both' && !flowHasBindIn(flowDetail, SHARE_BINDS)) {
      toast('这个流程还没有绑定份额变量（{{shareClass}}），无法同时上传 A 类和 C 类', 'err');
      return;
    }
    if (countBound(flowDetail) === 0) {
      toast('这个流程还没有把变量绑定到留存底稿，请先在流程编辑里设置「绑定留存底稿」', 'warn');
      return;
    }
    if (!hasBaseImageOf(state.draftDetail)) {
      toast('该底稿还没有底图，请回到留存底稿库点「自动发布」或先生成底图', 'warn');
      return;
    }
    state.publishing = true;
    state.productPickHint = '';
    renderPublishRunNote();
    const btn = $('btnDraftPublish');
    if (btn) { btn.disabled = true; btn.textContent = '正在发布…'; }
    try {
      const r = await api('/runs/from-draft', { method: 'POST', body: { flowId: flowDetail.id, draftId, productId: product.id, shareClass } });
      state.shownPendingKey = '';
      state.patchReloadedFor = '';
      stopRunPoll();
      stopBatchPoll();
      const batchId = r.batchId || '';
      const classes = Array.isArray(r.shareClasses) && r.shareClasses.length
        ? r.shareClasses.map((c) => String(c || '').trim().toUpperCase())
        : (shareClass === 'both' ? ['A', 'C'] : [shareClass || '']);
      const runIds = Array.isArray(r.runIds) && r.runIds.length ? r.runIds : (r.runId ? [r.runId] : []);
      const firstRunId = r.runId || runIds[0] || '';
      const productName = (r.product && r.product.name) || product.name || '';
      let passes = runIds.map((rid, i) => {
        const c = classes[i] !== undefined ? classes[i] : '';
        return { index: i, shareClass: c, shareClassLabel: c ? (c + '类') : '默认份额', runId: rid, status: i === 0 ? 'running' : 'pending', error: '' };
      });
      if (!passes.length) {
        const c = classes[0] || '';
        passes = [{ index: 0, shareClass: c, shareClassLabel: c ? (c + '类') : '默认份额', runId: firstRunId, status: 'running', error: '' }];
      }
      state.batchId = batchId;
      state.publishRunId = firstRunId;
      state.batch = {
        id: batchId,
        status: 'running',
        currentIndex: 0,
        currentRunId: firstRunId,
        flowId: flowDetail.id,
        flowName: flowDetail.name,
        draftId,
        draftTitle: '',
        productId: product.id,
        productName,
        passes,
        startedAt: new Date().toISOString(),
        endedAt: null,
        error: null,
      };
      if (batchId) {
        try { localStorage.setItem('autoop.batchId', batchId); } catch (e) { /* ignore */ }
      }
      const resolvedCount = Array.isArray(r.resolved) ? r.resolved.length : 0;
      const passCount = passes.length;
      const shareText = shareClass === 'both' ? 'A类 + C类（连续上传两遍）' : (shareClass ? (shareClass + '类') : '默认份额');
      const warnText = (Array.isArray(r.warnings) && r.warnings.length) ? ('；提示：' + r.warnings.join('；')) : '';
      state.run = {
        id: firstRunId,
        flowId: flowDetail.id,
        flowName: flowDetail.name,
        status: 'running',
        startedAt: new Date().toISOString(),
        endedAt: null,
        currentStepIndex: -1,
        pending: null,
        logs: [{ ts: new Date().toISOString(), level: 'info', msg: '已按选中留存底稿解析变量（' + resolvedCount + ' 项），产品：' + productName + '，份额：' + shareText + '（共 ' + passCount + ' 遍）' + warnText + '。正在启动本机 Edge…' }],
        steps: (flowDetail.steps || []).map((s, i) => ({
          index: i, label: s.label || s.action || ('步骤 ' + (i + 1)), action: s.action,
          status: 'pending', message: '', screenshot: null,
        })),
        error: null,
      };
      renderRunOutput();
      toast(passCount > 1 ? ('已开始自动发布：将连续上传 ' + passCount + ' 遍（先 A 后 C）') : '已开始自动发布，正在内嵌浏览器里自动上传', 'ok');
      // 编辑器切到发布流程以显示运行监控；若当前有未保存修改则不切换，避免丢失编辑
      if (!state.current || state.current.id !== flowDetail.id) {
        if (state.dirty) {
          toast('当前流程有未保存修改，未自动切换；保存后可在左侧打开该流程查看运行监控，进度同时显示在上方发布面板', 'warn');
        } else {
          await selectFlow(flowDetail.id, { force: true });
        }
      }
      if (batchId) pollBatch(batchId);
      else pollRun(firstRunId);
    } catch (e) {
      const data = e && e.data ? e.data : null;
      const cands = data && Array.isArray(data.candidates) ? data.candidates : [];
      if (cands.length) {
        const names = cands.map((c) => (c && (c.name || c.shortName || c.id)) || '').filter(Boolean).join('、');
        state.productPickHint = '无法确定产品：' + (e.message || '') + (names ? ('（候选：' + names + '）') : '') + '，请在上方「产品」下拉中手动选择后重试。';
        const psel = $('publishProductSelect');
        if (psel) { psel.classList.add('field-invalid'); try { psel.focus(); } catch (err) { /* ignore */ } }
        toast('开始自动发布失败：' + (e.message || '无法确定产品') + '，请手动选择产品后重试', 'err');
      } else {
        toast('开始自动发布失败：' + e.message, 'err');
      }
    }
    state.publishing = false;
    renderPublishPreview();
  }

  /* ================= 事件绑定与启动 ================= */
  function bindEvents() {
    $('btnSettings').addEventListener('click', async () => {
      await loadSettings();
      openSettingsModal();
    });
    $('btnNewFlow').addEventListener('click', () => createFlow(null));
    $('btnNewFlow2').addEventListener('click', () => createFlow(null));
    $('btnDemoFlow').addEventListener('click', () => createFlow('demo-shop'));
    $('btnDemoFlow2').addEventListener('click', () => createFlow('demo-shop'));
    $('btnSave').addEventListener('click', () => saveCurrent(false));
    $('btnReset').addEventListener('click', resetCurrent);
    $('btnAddVar').addEventListener('click', addVariable);
    $('btnAddStep').addEventListener('click', addStep);
    $('btnToggleAll').addEventListener('click', () => {
      const f = state.current;
      if (!f) return;
      const anyOpen = f.steps.some((s) => !state.collapsed.has(s._uid));
      if (anyOpen) {
        state.collapsed = new Set(f.steps.map((s) => s._uid));
        $('btnToggleAll').textContent = '全部展开';
      } else {
        state.collapsed = new Set();
        $('btnToggleAll').textContent = '全部折叠';
      }
      renderSteps();
    });
    $('btnRun').addEventListener('click', startRun);
    $('btnStop').addEventListener('click', stopRun);

    $('editor').addEventListener('click', handleEditorClick);
    $('editor').addEventListener('input', handleEditorInput);

    $('runVars').addEventListener('input', (e) => {
      const t = e.target;
      if (!t || !t.dataset || t.dataset.runFile !== undefined) return;
      if (t.dataset.runText === undefined) return;
      const i = Number(t.dataset.runText);
      const v = state.current && state.current.variables[i];
      if (!v) return;
      const rv = ensureRunValue(v);
      rv.value = t.value;
    });
    $('runVars').addEventListener('change', (e) => {
      const t = e.target;
      if (!t || !t.dataset || t.dataset.runFile === undefined) return;
      const i = Number(t.dataset.runFile);
      const v = state.current && state.current.variables[i];
      const file = t.files && t.files[0];
      if (v && file) uploadRunFile(i, file);
    });

    // 全局点击：流程条目、删除、关闭弹窗、图片预览
    document.addEventListener('click', (e) => {
      const prev = e.target.closest('[data-preview]');
      if (prev) {
        openImagePreview(prev.dataset.preview, prev.dataset.previewCaption || '');
        return;
      }
      const actBtn = e.target.closest('[data-act]');
      if (actBtn) {
        const act = actBtn.dataset.act;
        if (act === 'close-modal') {
          const mask = actBtn.closest('.modal-mask');
          if (mask) mask.remove();
          return;
        }
        if (act === 'del-flow') {
          e.stopPropagation();
          deleteFlow(actBtn.dataset.flowId);
          return;
        }
      }
      if (e.target.classList && e.target.classList.contains('modal-mask')) {
        if (e.target.dataset.modal === 'settings' || e.target.dataset.modal === 'img') e.target.remove();
        return;
      }
      const item = e.target.closest('.flow-item');
      if (item) {
        const id = item.dataset.flowId;
        if (id) selectFlow(id);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const masks = document.querySelectorAll('.modal-mask');
        masks.forEach((m) => { if (m.dataset.modal === 'settings' || m.dataset.modal === 'img') m.remove(); });
      }
    });

    // 视频学习
    const drop = $('learnDrop');
    const vInput = $('videoInput');
    drop.addEventListener('click', () => vInput.click());
    drop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); vInput.click(); }
    });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.add('drag');
    }));
    ['dragleave', 'dragend'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove('drag');
    }));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove('drag');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) setVideoFile(file);
    });
    vInput.addEventListener('change', () => {
      const file = vInput.files && vInput.files[0];
      if (file) setVideoFile(file);
    });
    $('btnLearn').addEventListener('click', startLearn);
    $('btnRec').addEventListener('click', startRecord);
    $('btnRecStop').addEventListener('click', stopRecord);

    // 发布方式切换（AI 实时操作 / 固定流程回放）
    const modeAiRadio = $('publishModeAi');
    if (modeAiRadio) modeAiRadio.addEventListener('change', () => { if (modeAiRadio.checked) setPublishMode('ai'); });
    const modeFlowRadio = $('publishModeFlow');
    if (modeFlowRadio) modeFlowRadio.addEventListener('change', () => { if (modeFlowRadio.checked) setPublishMode('flow'); });
    const aiRunBoxEl = $('aiRunBox');
    if (aiRunBoxEl) aiRunBoxEl.addEventListener('click', (e) => {
      const aib = e.target && e.target.closest ? e.target.closest('[data-ai-act]') : null;
      if (!aib) return;
      const act = aib.dataset.aiAct;
      if (act === 'approve' || act === 'reject') {
        const rid = (state.run && state.run.id) || (state.batch && state.batch.currentRunId) || state.publishRunId || '';
        if (rid) respondPending(rid, act === 'approve');
      } else if (act === 'stop') {
        stopActiveRun();
      } else if (act === 'resume') {
        const rid = (state.run && state.run.id) || (state.batch && state.batch.currentRunId) || state.publishRunId || '';
        if (rid) resumeRunFromCheckpoint(rid);
      }
    });

    // 从留存底稿 / 社区文章发布
    // 发布内容类型：留存底稿 / 社区文章
    const contentTypeSelEl = $('publishContentType');
    if (contentTypeSelEl) contentTypeSelEl.addEventListener('change', async (e) => {
      state.contentType = e.target.value === 'community' ? 'community' : 'draft';
      try { localStorage.setItem('autoop.contentType', state.contentType); } catch (err) { /* ignore */ }
      if (state.contentType === 'community') {
        if (!state.communityLoaded) await loadCommunityArticles();
        else {
          renderCommunityArticleSelect();
          if (state.communityArticleId && !state.communityDetail) await loadCommunityDetail(state.communityArticleId);
        }
      }
      renderPublishPreview();
    });
    const commSelEl = $('communityArticleSelect');
    if (commSelEl) commSelEl.addEventListener('change', (e) => {
      state.communityArticleId = e.target.value || '';
      state.communityDetail = null;
      state.communityDetailError = '';
      renderPublishPreview();
      loadCommunityDetail(state.communityArticleId);
    });
    $('draftSelect').addEventListener('change', (e) => {
      state.draftId = e.target.value || '';
      state.draftDetail = null;
      state.draftDetailError = '';
      state.productPickHint = '';
      state.publishProductUserPicked = false;
      state.publishProductId = '';
      state.publishShareClass = '';
      state.productMatch = null;
      const pselReset = $('publishProductSelect');
      if (pselReset) pselReset.classList.remove('field-invalid');
      renderPublishPreview();
      loadDraftDetail(state.draftId);
      loadProducts({ draftChanged: true });
    });
    $('publishFlowSelect').addEventListener('change', (e) => {
      state.publishFlowUserPicked = true;
      state.publishFlowId = e.target.value || '';
      renderPublishPreview();
    });
    if ($('publishProductSelect')) {
      $('publishProductSelect').addEventListener('change', (e) => {
        state.publishProductUserPicked = true;
        state.productPickHint = '';
        e.target.classList.remove('field-invalid');
        const prevShare = state.publishShareClass;
        state.publishProductId = e.target.value || '';
        const product = selectedProduct();
        // 换产品：重置为新产品的默认份额；若之前选的是 both 且新产品也有 A/C，则保持 both
        state.publishShareClass = (prevShare === 'both' && productHasBothAC(product)) ? 'both' : defaultShareFor(product);
        renderPublishPreview();
      });
    }
    if ($('publishShareSelect')) {
      $('publishShareSelect').addEventListener('change', (e) => {
        state.publishShareClass = e.target.value || '';
        renderPublishPreview();
      });
    }
    if ($('btnRefreshProducts')) {
      $('btnRefreshProducts').addEventListener('click', async () => {
        const rbtn = $('btnRefreshProducts');
        const oldText = rbtn.textContent;
        rbtn.disabled = true;
        rbtn.textContent = '刷新中…';
        await loadProducts({ draftChanged: false });
        rbtn.disabled = false;
        rbtn.textContent = oldText;
        if (state.productsError) toast('刷新产品库失败：' + state.productsError, 'err');
        else toast('产品库已刷新（共 ' + state.products.length + ' 个产品）', 'ok');
      });
    }
    $('btnDraftPublish').addEventListener('click', startDraftPublish);

    bindEmbedEvents();
  }

  async function deleteFlow(id) {
    if (!id) return;
    if (runActive() && state.run && state.run.flowId === id) {
      toast('该流程正在运行，请先停止运行后再删除', 'err');
      return;
    }
    const item = state.flows.find((x) => x.id === id);
    if (!window.confirm('确定删除流程「' + ((item && item.name) || id) + '」吗？此操作不可恢复。')) return;
    try {
      await api('/flows/' + encodeURIComponent(id), { method: 'DELETE' });
      if (state.current && state.current.id === id) clearSelection();
      await refreshFlows();
      toast('流程已删除', 'ok');
    } catch (e) {
      toast('删除失败：' + e.message, 'err');
    }
  }

  async function init() {
    loadPublishMode();
    parsePageParams();
    bindEvents();
    await Promise.all([refreshHealth(), loadSettings(), refreshFlows(), loadDrafts(), loadCommunityArticles()]);
    await refreshRecStatus();
    connectEmbedStream();
    await refreshEmbedStatus();
    if (!state.embedTimer) {
      state.embedTimer = setInterval(() => { if (state.current) refreshEmbedStatus(); }, 3000);
    }
    let savedId = '';
    try { savedId = localStorage.getItem('autoop.flowId') || ''; } catch (e) { savedId = ''; }
    if (savedId && state.flows.some((x) => x.id === savedId)) {
      await selectFlow(savedId, { force: true });
    } else {
      renderFlowList();
    }
    await recoverActiveRun();
    renderRunPanelState();
    renderPublishPreview();
    updateLearnButton();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
