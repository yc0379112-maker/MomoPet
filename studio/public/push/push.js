/* 推产品 · 页面装配：素材导入 / 版式搭楼 / 存盘 / 导出 PNG */
(function () {
  'use strict';

  var T = window.PushTpl;
  var R = window.PushRender;
  var E = window.PushEditor;
  var X = window.PushExport;
  if (!T || !R || !E || !X) { console.error('[push] 依赖未加载'); return; }

  var API = '/api/push';
  var STEP = 0.05;

  var PUSH = window.PUSH = {
    loaded: false,
    load: load,
    isDirty: function () { return Boolean(dirty); },
    saveNow: function () { dirty = true; return save(false); },
    setStyle: setStyle,
    applySkinHero: applySkinHero,
    openDoc: openDoc,
    produce: produceBlank,
    showHome: showHome,
    isEditing: function () { return viewMode === 'editor'; },
    setModule: setModule,
    getModule: function () { return currentModule(); },
    getDoc: function () { return PUSH.loaded && E && E.getDoc ? E.getDoc() : null; },
    getDocId: function () { return docId; },
    getDocName: function () { return docName; },
    reloadStyles: reloadStyles,
    insertComp: function (item, opts) { insertComp(item, opts); },
    replicateImage: function (opts) { replicateImage(opts); },
    replaceImageWithHTML: function (fid, bid, payload) { return replaceImageWithHTML(fid, bid, payload); },
    auth: function () { return { id: docId, token: clientToken(), by: userLabel() }; },
    // 云端更新时就地重绘首页列表：编辑器里一律不动，避免抢缩放/滚动；也不显示骨架屏
    refreshQuiet: function () {
      if (!PUSH.loaded) return;
      if (viewMode !== 'home') return;
      loadHome(true);
    },
    // 组件级数据绑定在服务端落盘后，同步本地 revision 与基线，避免下一次保存被判冲突
    syncRevision: function (rev, doc) {
      revision = Number(rev) || revision;
      if (doc) {
        lastSavedDoc = clone(doc);
        dirty = false;
      }
    },
    /* 组件库工作区会临时借用同一个 PushEditor 实例（单例），
       借用前先把推产品当前的文档与选中状态暂存，关掉工作区后原样还回来 */
    stash: function () {
      if (!PUSH.loaded) return;
      stashed = {
        doc: clone(E.getDoc()),
        selBlock: E.state.selBlock,
        selFloor: E.state.selFloor
      };
    },
    restore: function () {
      if (!PUSH.loaded || !stashed) return;
      var keep = stashed;
      stashed = null;
      E.init({
        page: page,
        right: rightBox,
        doc: keep.doc || blankDoc(),
        editing: true,
        onPane: setLeftPane,
        onPickComp: pickForFloor,
        onChange: function () { afterChange(false); },
        onHistory: function (s) { updateHistBtns(s); }
      });
      if (keep.selFloor) {
        try { E.selectFloor(keep.selFloor); } catch (e) { /* 楼层可能已不存在 */ }
      }
    }
  };

  var host = null;
  var page = null;
  var scaleBox = null;
  var frame = null;
  var rightBox = null;
  var statusEl = null;
  var countEl = null;
  var zoomVal = null;

  var zoom = 0.62;
  var ZOOM_MIN = 0.1;
  var ZOOM_MAX = 1;
  var zoomMode = 'width';
  var dirty = false;
  var saving = false;
  var saveTimer = 0;
  var dockBox = null;
  var libPane = 'lib';
  var libGroup = '';
  var libQuery = '';
  var libItems = [];
  var libGroups = {};
  var libLoading = false;
  var libObserver = null;
  var libTimer = 0;
  var compTimer = 0;
  var imgGroup = '';
  var imgItems = [];
  var imgLoading = false;
  var busy = false;

  /* /api/push/modules 下发的四个业务模块，用于跨模块复制长图 */
  var pqModules = [];

  /* 组件库工作区借用编辑器前暂存的推产品现场 */
  var stashed = null;

  /* 多文档 / 版本 / 本地草稿（不再使用编辑锁，所有人可直接编辑） */
  var docId = '';
  var docName = '未命名长图';
  var revision = 0;
  var mergeRetry = 0;
  var mergedPeer = false;
  var draftTimer = 0;
  var saveRetry = 0;
  var lastSavedDoc = null;

  /* 工作台（首页）状态 */
  var viewMode = 'home';           // home | editor
  var homeBox = null;
  var editorBox = null;
  var homeData = { docs: [], categories: [] };
  var homeState = { q: '', chip: 'all', sort: 'recent', view: 'grid', loading: false, pending: false };

  function clientToken() {
    var k = 'push_client_token';
    var v = '';
    try { v = localStorage.getItem(k) || ''; } catch (e) { v = ''; }
    if (!v) {
      v = 'ct-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      try { localStorage.setItem(k, v); } catch (e) { /* 隐私模式忽略 */ }
    }
    return v;
  }

  function userLabel() {
    var v = '';
    try { v = localStorage.getItem('push_user_label') || ''; } catch (e) { v = ''; }
    return v || '本机用户';
  }

  function clone(v) {
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function pushApi(url, opts) {
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'HTTP ' + res.status }; }).then(function (j) {
        if (!res.ok || (j && j.ok === false)) {
          var err = new Error((j && j.error) || ('HTTP ' + res.status));
          err.status = res.status;
          err.code = (j && j.code) || '';
          err.data = j || {};
          throw err;
        }
        return j;
      });
    });
  }

  function postJson(url, body) {
    return pushApi(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
  }

  function makeDialog(title, sub, cls) {
    var mask = el('div', 'psb-mask');
    var panel = el('div', 'psb-panel ' + (cls || ''));
    var head = el('div', 'psb-head');
    head.appendChild(el('b', null, title));
    if (sub) head.appendChild(el('span', 'psb-sub', sub));
    var x = el('button', 'psb-x', '×');
    x.type = 'button';
    x.title = '关闭';
    head.appendChild(x);
    panel.appendChild(head);
    mask.appendChild(panel);
    document.body.appendChild(mask);
    var api = {
      mask: mask,
      panel: panel,
      onClose: null,
      body: function (node) { panel.appendChild(node); return node; },
      close: close
    };
    function close() {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      if (typeof api.onClose === 'function') {
        try { api.onClose(); } catch (e) { /* 忽略 */ }
      }
    }
    x.addEventListener('click', close);
    mask.addEventListener('click', function (ev) { if (ev.target === mask) close(); });
    return api;
  }

  /* ---------------------------- 小工具 ---------------------------- */

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function q(id) {
    var node = host ? host.querySelector('#' + id) : null;
    return node || document.getElementById(id);
  }

  function toast(msg) { E.toast(msg); }

  function nowLabel() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function blankDoc() {
    var doc = {
      meta: {
        /* 产品与标题不写死：以前这里是「中证500 / 000905.SH / 中证500增强长图」，
           导致每篇新建长图都顶着中证500 的标签，导出文件名也跟着错。
           现在留空，标题由文档名兜底，产品由用户自己归类。 */
        product: '',
        index: '',
        as_of: '',
        canvasW: 1080,
        outputW: 2160,
        styleId: 'blue-classic',
        title: '',
        updatedAt: ''
      },
      floors: []
    };
    return doc;
  }

  function req(url, opts) {
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; });
    });
  }

  /* ---------------------------- 业务模块 ---------------------------- */

  function currentModule() {
    /* 留存「自由搭建」的嵌入用 ns 锁定文档库，模块选择器在嵌入态不展示 */
    if (window.__EMBED_PUSH_NS__) return window.__EMBED_PUSH_NS__;
    return window.STUDIO_MODULE || 'push';
  }

  function fillModuleSel() {
    req('/api/push/modules').then(function (res) {
      var sel = q('phModuleSel');
      var list = (res && res.items) || [];
      pqModules = list;
      if (!sel) return;
      sel.innerHTML = list.map(function (m) {
        return '<option value="' + m.key + '">' + m.name + '</option>';
      }).join('');
      sel.value = currentModule();
      sel.addEventListener('change', function () { setModule(this.value); });
    }).catch(function () { /* 模块列表拉不到时按默认模块使用 */ });
  }

  /* 切换模块：先把当前长图存回原模块，再清掉首页缓存按新模块重新拉取 */
  function setModule(key) {
    if (!key || key === currentModule()) return;
    var apply = function () {
      window.STUDIO_MODULE = key;
      var sel = q('phModuleSel');
      if (sel) sel.value = key;
      var search = q('phSearch');
      if (search) search.value = '';
      homeState.q = '';
      homeState.chip = 'all';
      homeData.docs = [];
      homeData.categories = [];
      if (viewMode === 'editor') showHome(); else loadHome();
      reloadStyles();
      var opt = sel && sel.options[sel.selectedIndex];
      toast('已切到「' + (opt ? opt.textContent : key) + '」，新增长图会存进该模块的模板库');
    };
    if (viewMode === 'editor' && dirty && docId) save(false).then(apply);
    else apply();
  }

  /* ---------------------------- 骨架 ---------------------------- */

  function mount() {
    /* 长图生产独立成顶级视图后，编辑工作台挂在 #view-longmake；
       留存「自由搭建」的 iframe 仍复用 #view-push 这一套 DOM。 */
    host = (!window.__EMBED_PUSH__ && document.getElementById('view-longmake')) ||
      document.getElementById('view-push');
    if (!host) { console.error('[push] 缺少 #view-push / #view-longmake'); return false; }
    if (host.dataset.mounted === '1') return true;

    host.innerHTML = [
      '<div class="push-home" id="pushHome">',
      '  <div class="ph-head">',
      '    <div class="ph-title"><b>长图工作台</b><span>点开即编辑，改完自动存回；想留底稿就「复制一份」</span></div>',
      '    <div class="ph-head-actions">',
      '      <label class="ph-module" title="长图会存进这个模块的模板库"><span>当前模块</span><select id="phModuleSel"></select></label>',
      '      <div class="ph-search"><input type="search" id="phSearch" placeholder="搜索长图（按 / 聚焦）" autocomplete="off"></div>',
      '      <button type="button" class="push-btn" id="phTrashBtn" title="查看被删除的长图，可恢复">回收站</button>',
      '      <button type="button" class="push-btn primary ph-new" id="phNewBlank">＋ 新建长图</button>',
      '    </div>',
      '  </div>',
      '  <div class="ph-body">',
      '    <section class="ph-sec" id="phRecentSec">',
      '      <div class="ph-sec-head"><b>继续编辑</b><span class="ph-sub" id="phRecentSub"></span><span class="sp"></span><button type="button" class="ph-more" id="phRecentAll">全部 →</button></div>',
      '      <div class="ph-recent" id="phRecent"></div>',
      '    </section>',
      '    <section class="ph-sec" id="phDocsSec">',
      '      <div class="ph-sec-head"><b>全部长图</b><span class="ph-sub" id="phDocsSub"></span><span class="sp"></span>',
      '        <button type="button" class="ph-more" id="phCatManage">管理分类</button>',
      '        <div class="ph-seg" id="phViewSeg"><button type="button" data-view="grid" class="is-on">网格</button><button type="button" data-view="list">列表</button></div>',
      '        <div class="ph-seg" id="phDocsSort"><button type="button" data-sort="recent" class="is-on">最近修改</button><button type="button" data-sort="name">按名称</button></div>',
      '      </div>',
      '      <div class="ph-chips" id="phDocsChips"></div>',
      '      <div class="ph-grid" id="phDocsGrid"></div>',
      '      <div class="ph-table" id="phDocsList" hidden></div>',
      '    </section>',
      '  </div>',
      '</div>',
      '<div class="push-editor" id="pushEditor" hidden>',
      '<div class="push-toolbar">',
      '  <button type="button" class="push-btn push-home-back" id="pushBackHome" title="返回长图工作台">← 工作台</button>',
      '  <button type="button" class="push-doc-name" id="pushDocName" title="点击重命名这篇长图">未命名长图</button>',
      '  <span class="tag" id="pushStatus">未载入</span>',
      '  <span class="tag" id="pushCount">0 层</span>',
      '  <button type="button" class="push-btn push-hist" id="pushUndo" title="撤销（Ctrl+Z）" disabled>↶ 撤销</button>',
      '  <button type="button" class="push-btn push-hist" id="pushRedo" title="重做（Ctrl+Shift+Z）" disabled>↷ 重做</button>',
      '  <span class="sp"></span>',
      '  <label class="push-style"><span>风格</span><select id="pushStyle" title="切换当前长图的整体风格"></select></label>',
      '  <span class="push-style push-style-bg" title="整幅长图的背景色：点色块挑颜色，或点「吸管」从屏幕上取色">',
      '    <span>背景</span><input type="color" id="pushBgColor" value="#FFFFFF">',
      '    <button type="button" class="push-bg-pick" id="pushBgPick" title="吸管取色：点一下，再从屏幕上任意位置取一个颜色">吸管</button>',
      '    <button type="button" class="push-bg-reset" id="pushBgReset" title="恢复为当前风格的默认背景色">默认</button>',
      '  </span>',
      '  <button type="button" class="push-btn" id="pushWind" title="按各自绑定规则，刷新整篇长图的 Wind 数据与公式（全图所有楼层）">更新数据</button>',
      '  <button type="button" class="push-btn" id="pushNewDoc" title="新建一篇空白长图，独立保存">＋ 新建</button>',
      '  <button type="button" class="push-btn" id="pushSave" title="保存（Ctrl+S）">保存</button>',
      '  <button type="button" class="push-btn" id="pushExportAll" title="一键把全部楼层导出为单张长图（PNG · 2160px · 无水印）">一键长图</button>',
      '  <button type="button" class="push-btn primary" id="pushExport" title="导出 PNG / JPG / WebP / PDF，可选楼层与水印">导出</button>',
      '  <div class="push-more" id="pushMore">',
      '    <button type="button" class="push-btn" id="pushMoreBtn" title="更多操作（Ctrl+K 也能搜到全部命令）" aria-haspopup="menu" aria-expanded="false">⋯ 更多</button>',
      '    <div class="push-more-menu" id="pushMoreMenu" role="menu" hidden>',
      '      <button type="button" role="menuitem" id="pushSaveFloor" title="把选中的楼层（Shift / Ctrl 可多选）存进组件库，下次当整层 / 多层版式复用">存选中楼层到组件库</button>',
      '      <button type="button" role="menuitem" id="pushExportDocx" title="把这张长图里的文字、数据表、图片按楼层顺序导出为 Word 文段">导出 Word</button>',
      '      <button type="button" role="menuitem" id="pushTpl" title="查看被删除的长图，可恢复">回收站</button>',
      '    </div>',
      '  </div>',
      '  <div class="push-zoom">',
      '    <button type="button" id="pushZoomOut" title="缩小（Ctrl+滚轮）">−</button>',
      '    <span class="val" id="pushZoomVal">62%</span>',
      '    <button type="button" id="pushZoomIn" title="放大（Ctrl+滚轮）">+</button>',
      '  </div>',
      '  <div class="push-zoom-seg">',
      '    <button type="button" id="pushZoom_page">整页</button>',
      '    <button type="button" id="pushZoom_width">适应宽度</button>',
      '    <button type="button" id="pushZoom_full">100%</button>',
      '  </div>',
      '</div>',
      '<div class="push-wrap">',
      '  <aside class="push-left" id="pushLeft">',
      '    <button type="button" class="push-left-rail" id="pushLeftRail" title="展开工具面板" hidden><span>工具</span></button>',
      '    <div class="push-left-tabs" id="pushLeftTabs">',
      '      <button type="button" data-pane="tree" class="is-on">图层</button>',
      '      <button type="button" data-pane="props">属性</button>',
      '      <button type="button" data-pane="ai">AI</button>',
      '    </div>',
      '    <div class="push-left-dock" id="pushLeftDock">',
      '      <div class="ps-ld-head"><b id="pushDockTitle">未选中</b><span class="sp"></span><button type="button" class="push-tree-btn" id="pushTreeMin" title="收起面板">⟨</button></div>',
      '      <div class="ps-ld-ops" id="pushDockOps"></div>',
      '      <div class="ps-ld-text" id="pushDockText" hidden></div>',
      '    </div>',
      '    <div class="push-left-panes">',
      '      <div class="push-left-pane" data-pane="tree">',
      '        <aside class="push-tree" id="pushTree">',
      '          <div class="push-tree-main">',
      '            <div class="push-tree-head">',
      '              <b>楼层</b>',
      '              <span class="push-tree-count" id="pushTreeCount">0</span>',
      '              <span class="sp"></span>',
      '              <button type="button" class="push-tree-btn" id="pushWindAll" title="刷新全部 Wind 数据">⟳</button>',
      '              <button type="button" class="push-tree-btn" id="pushTreeFold" title="全部折叠">⇤</button>',
      '            </div>',
      '            <div class="push-tree-body" id="pushTreeBody"></div>',
      '          </div>',
      '        </aside>',
      '      </div>',
      '      <div class="push-left-pane" data-pane="props" hidden>',
      '        <div class="push-left-props" id="pushProps"></div>',
      '      </div>',
      '      <div class="push-left-pane" data-pane="ai" hidden>',
      '        <div class="push-left-ai" id="pushAIPane">',
      '          <div class="ps-ai-empty" id="pushAIEmpty">选中文字或图片组件后，即可在这里用 AI 改写文案 / 生成图片。</div>',
      '        </div>',
      '      </div>',
      '    </div>',
      '  </aside>',
      '  <section class="push-canvas">',
      '    <div class="push-stage" id="pushStage">',
      '      <div class="push-frame" id="pushFrame">',
      '        <div class="push-scale" id="pushScale">',
      '          <div class="push-page" id="pushPage"></div>',
      '        </div>',
      '      </div>',
      '    </div>',
      '  </section>',
      '  <aside class="push-dock">',
      '    <div class="push-panel push-quick-panel">',
      '      <div class="push-panel-title">楼层与基础组件<span class="sp"></span><span class="tag" id="pqFloorTag">未选楼层</span></div>',
      '      <div class="pq-floor-types" id="pqFloorTypes" title="点击新增一个对应类型的楼层；右键点击可把选中楼层设为该类型。套风格时按类型匹配对应的头图/热点/普通卡片皮">',
      '        <button type="button" data-ftype="hero">头图楼层</button>',
      '        <button type="button" data-ftype="hot">热点楼层</button>',
      '        <button type="button" data-ftype="normal">普通楼层</button>',
      '        <button type="button" data-ftype="risk">风险提示</button>',
      '      </div>',
      '      <div class="pq-base-grid" id="pqBaseGrid"></div>',
      '      <div class="hint" id="pqHint" style="margin-top:6px">点楼层类型新增对应楼层（右键=设选中楼层类型）；点基础组件插到选中楼层。套风格时按类型匹配对应卡片皮。</div>',
      '    </div>',
      '    <div class="push-panel">',
      '      <div class="push-panel-title">素材库<span class="sp"></span><button type="button" class="push-lib-zoom" id="pushLibZoom" title="打开大屏组件库查找">⌕ 放大查找</button><span class="tag" id="pushLibTag">未载入</span></div>',
      '      <div class="push-lib-tabs" id="pushLibTabs">',
      '        <button type="button" data-pane="lib" class="is-on" title="素材库组件库里已保存的组件与整层">组件</button>',
      '        <button type="button" data-pane="img">图片</button>',
      '      </div>',
      '      <input type="search" class="push-lib-search" id="pushLibSearch" placeholder="搜索组件：名称 / 分组">',
      '      <div class="push-lib-chips" id="pushLibChips"></div>',
      '      <div class="push-lib-grid" id="pushLibGrid"></div>',
      '      <div class="hint" id="pushLibHint" style="margin-top:8px">点卡片插到鼠标停留的位置（楼层 / 组件旁）；没在画布上停留过就插到选中楼层，再没有才追加到最后一层。按住 Shift / Ctrl 点楼层可多选。</div>',
      '    </div>',
      '    <div class="push-panel">',
      '      <button type="button" class="push-btn" id="pushSaveSel" style="width:100%;margin-bottom:8px" title="把选中的楼层（Shift / Ctrl 多选）打包成一个组件存进组件库">存选中楼层为组件</button>',
      '      <div style="display:flex;gap:8px;margin-bottom:8px">',
      '        <button type="button" class="push-btn" id="pushNewComp" style="flex:1" title="在组件库里新建一个可编辑组件，和素材库双向同步">＋ 新建组件</button>',
      '        <button type="button" class="push-btn" id="pushOpenLib" style="flex:1" title="打开组件库大屏：新建 / 编辑 / 删除 / 管理分类">管理组件库</button>',
      '      </div>',
      '      <button type="button" class="push-btn primary" id="pushAddFloor" style="width:100%;margin-bottom:8px">＋ 新增空白楼层</button>',
      '      <button type="button" class="push-btn" id="pushReset" style="width:100%">清空画布</button>',
      '    </div>',
      '  </aside>',
      '</div>',
      '<div class="ps-insp-float" id="pushInspector" hidden></div>',
      '</div>',
      '<div class="ps-cmdk" id="pushCmdk" hidden>',
      '  <div class="ps-cmdk-box">',
      '    <input type="text" id="pushCmdkInput" placeholder="输入命令：保存 / 导出 / 撤销 / 100% …（↑↓ 选择，回车执行）" autocomplete="off" spellcheck="false">',
      '    <div class="ps-cmdk-list" id="pushCmdkList"></div>',
      '  </div>',
      '</div>'
    ].join('\n');

    homeBox = q('pushHome');
    editorBox = q('pushEditor');
    if (window.__EMBED_PUSH__) {
      var modBox = host.querySelector('.ph-module');
      if (modBox) modBox.style.display = 'none';
    } else {
      fillModuleSel();
    }
    syncToolbarOffset();
    if (window.ResizeObserver) {
      var tbEl = host.querySelector('.push-toolbar');
      if (tbEl) new ResizeObserver(syncToolbarOffset).observe(tbEl);
    }

    page = q('pushPage');
    scaleBox = q('pushScale');
    frame = q('pushFrame');
    rightBox = q('pushInspector');
    dockBox = host.querySelector('.push-dock');
    statusEl = q('pushStatus');
    countEl = q('pushCount');
    zoomVal = q('pushZoomVal');
    var propsBox = q('pushProps');
    if (propsBox && rightBox && window.PushEditor && window.PushEditor.dockNode) {
      window.PushEditor.dockNode(rightBox, propsBox);
    }

    host.dataset.mounted = '1';
    trackCanvasSpot();

    bindLeftTabs();
    bindTree();
    bindToolbar();
    bindLibrary();
    renderQuickPanel();
    bindHome();
    fetchAssets();
    return true;
  }

  /* ---------------------------- 左栏：图层 / 属性 双页签 ---------------------------- */

  var leftPane = 'tree';

  function setLeftPane(pane, skipSync) {
    leftPane = pane === 'props' ? 'props' : (pane === 'ai' ? 'ai' : 'tree');
    var tabs = q('pushLeftTabs');
    if (tabs) {
      Array.prototype.forEach.call(tabs.querySelectorAll('button[data-pane]'), function (b) {
        b.classList.toggle('is-on', b.getAttribute('data-pane') === leftPane);
      });
    }
    Array.prototype.forEach.call(host.querySelectorAll('.push-left-pane'), function (p) {
      p.hidden = p.getAttribute('data-pane') !== leftPane;
    });
    var leftEl = document.getElementById('pushLeft');
    if (leftEl) leftEl.classList.toggle('is-ai', leftPane === 'ai');
    if (leftPane === 'props' && E.renderInspector) E.renderInspector();
    if (leftPane === 'ai' && !skipSync && window.PushAI && PushAI.sync && E.state) {
      PushAI.sync({ bid: E.state.selBlock, fid: E.state.selFloor });
    }
  }

  function bindLeftTabs() {
    var tabs = q('pushLeftTabs');
    if (tabs) {
      tabs.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('button[data-pane]') : null;
        if (b) setLeftPane(b.getAttribute('data-pane'));
      });
    }
  }

  /* ---------------------------- 左侧：楼层分层树（外壳交互） ---------------------------- */

  function bindTree() {
    var box = host.querySelector('.push-left');
    var rail = q('pushLeftRail');
    var minBtn = q('pushTreeMin');
    var foldBtn = q('pushTreeFold');
    if (!box) return;

    if (rail && minBtn) {
      minBtn.addEventListener('click', function () {
        box.classList.add('is-collapsed');
        rail.hidden = false;
      });
      rail.addEventListener('click', function () {
        box.classList.remove('is-collapsed');
        rail.hidden = true;
        if (E.reposition) E.reposition();
      });
    }

    if (foldBtn) {
      foldBtn.addEventListener('click', function () {
        if (E.toggleTreeFoldAll) E.toggleTreeFoldAll();
      });
    }

    var windAllBtn = q('pushWindAll');
    if (windAllBtn) {
      windAllBtn.addEventListener('click', function () {
        if (E.refreshWindAll) E.refreshWindAll();
      });
    }
  }

  /* ---------------------------- 右侧：素材库面板 ---------------------------- */

  function compGroupLabel(key) { return libGroups[key] || key; }

  function setLibTag() {
    var tag = q('pushLibTag');
    if (!tag) return;
    var n = libItems.length;
    var m = imgItems.length;
    if (libLoading && !n) { tag.className = 'tag'; tag.textContent = '载入中'; return; }
    tag.className = 'tag' + (n || m ? ' ok' : '');
    tag.textContent = n + ' 组件 · ' + m + ' 图片';
  }

  function bindLibrary() {
    var tabs = q('pushLibTabs');
    if (tabs) {
      tabs.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-pane]') : null;
        if (btn) setLibPane(btn.getAttribute('data-pane'));
      });
    }
    var search = q('pushLibSearch');
    if (search) {
      search.addEventListener('input', function () {
        libQuery = String(search.value || '').trim();
        if (libTimer) clearTimeout(libTimer);
        libTimer = setTimeout(renderLib, 220);
      });
    }
    var zoomBtn = q('pushLibZoom');
    if (zoomBtn) {
      zoomBtn.addEventListener('click', function () {
        if (!window.CompLib || !window.CompLib.pick) { toast('组件库模块还没加载好'); return; }
        window.CompLib.pick({ title: '从组件库插入组件', hint: '大屏检索，点选即插入；单个组件会进当前选中楼层' })
          .then(function (item) { if (item) insertComp(item); });
      });
    }
    window.addEventListener('complib:changed', function () { scheduleFetchComponents(); });
    window.addEventListener('assets:changed', function () {
      // 素材库已改为按页加载，这里重新拉一次全量，保证大屏检索能搜到所有图片
      fetchAssets();
    });
  }

  /* ---------- 右侧「楼层与基础组件」快捷面板 ----------
     5 类基础组件固定列出，楼层类型一键切换；套风格时按楼层类型匹配对应卡片皮。 */
  var PQ_BASE = [
    { tpl: 'image-slot', icon: '▧', name: '图片占位' },
    { tpl: 'source-s', icon: '§', name: '风险提示 / 数据来源' },
    { tpl: 'text-body', icon: '¶', name: '正文' },
    { tpl: 'heading-xl', icon: 'H', name: '楼层大标题' },
    { tpl: 'heading-l', icon: 'h', name: '楼层小标题' }
  ];
  var PQ_FTYPE_CN = { hero: '头图楼层', hot: '热点楼层', normal: '普通楼层', risk: '风险提示' };

  function pqSelectedFloor() {
    if (!E || !E.getSelectedFloorIds) return null;
    var ids = E.getSelectedFloorIds() || [];
    if (!ids.length) return null;
    var doc = E.getDoc ? E.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) if (floors[i] && floors[i].id === ids[ids.length - 1]) return floors[i];
    return null;
  }

  /* 头图楼层全图唯一（老数据可能只有 tpl 没有 type） */
  function pqHeroFloor() {
    var doc = E.getDoc ? E.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) {
      var f = floors[i];
      if (f && (f.type === 'hero' || f.tpl === 'floor-hero')) return f;
    }
    return null;
  }

  function renderQuickPanel() {
    var grid = q('pqBaseGrid');
    if (!grid) return;
    if (!grid.__pqBound) {
      grid.__pqBound = true;
      grid.innerHTML = PQ_BASE.map(function (b, i) {
        return '<button type="button" class="pq-base-item" data-i="' + i + '" title="插入「' + b.name + '」到选中楼层">' +
          '<span class="pq-ico">' + b.icon + '</span><span>' + b.name + '</span></button>';
      }).join('');
      grid.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('.pq-base-item') : null;
        if (!btn) return;
        var b = PQ_BASE[Number(btn.getAttribute('data-i'))];
        if (!b || !T.makeBlock) return;
        var fid = targetFloorId();
        if (!fid) { toast('先点画布上的楼层，再插入基础组件'); return; }
        insertBlockNear(T.makeBlock(b.tpl, 100, (T.defContent ? T.defContent(b.tpl) : {}) || {}), fid);
        afterChange(true);
        toast('已插入「' + b.name + '」');
      });
    }
    var wrap = q('pqFloorTypes');
    if (wrap && !wrap.__pqBound) {
      wrap.__pqBound = true;
      /* 左键：新增对应类型的楼层（空白画布也能直接加） */
      wrap.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-ftype]') : null;
        if (!btn) return;
        var type = btn.getAttribute('data-ftype');
        if (!E.addFloorOfType) return;
        if (type === 'hero') {
          var hero = pqHeroFloor();
          if (hero) {
            if (E.selectFloor) E.selectFloor(hero.id);
            toast('整张长图只能有一个头图楼层');
            return;
          }
        }
        var f = E.addFloorOfType(type);
        if (!f) { toast(type === 'hero' ? '整张长图只能有一个头图楼层' : '新增楼层失败'); return; }
        afterChange(true);
        renderQuickPanel();
        toast('已新增「' + PQ_FTYPE_CN[type] + '」，套风格时会按类型匹配卡片皮');
      });
      /* 右键：把当前选中楼层设为该类型（保留原来的设置能力） */
      wrap.addEventListener('contextmenu', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-ftype]') : null;
        if (!btn) return;
        ev.preventDefault();
        var f = pqSelectedFloor();
        if (!f) { toast('先点画布上的楼层，再右键设置类型'); return; }
        var type = btn.getAttribute('data-ftype');
        if (type === 'hero') {
          var hero = pqHeroFloor();
          if (hero && hero.id !== f.id) { toast('整张长图只能有一个头图楼层'); return; }
        }
        if (E.setFloorType) E.setFloorType(f.id, type);
        afterChange(true);
        renderQuickPanel();
        toast('已把选中楼层设为「' + PQ_FTYPE_CN[type] + '」');
      });
    }
    /* 同步高亮 + 楼层标签 */
    var floor = pqSelectedFloor();
    var heroFloor = pqHeroFloor();
    var tag = q('pqFloorTag');
    if (tag) tag.textContent = floor ? (PQ_FTYPE_CN[floor.type] || '楼层') : '未选楼层';
    if (wrap) {
      Array.prototype.forEach.call(wrap.querySelectorAll('button[data-ftype]'), function (btn) {
        var ft = btn.getAttribute('data-ftype');
        btn.classList.toggle('is-on', !!floor && ft === floor.type);
        /* 头图只能有一个：已有头图时置灰；其余按钮任何时候都能加楼层 */
        var heroTaken = ft === 'hero' && !!heroFloor;
        btn.disabled = heroTaken;
        btn.title = heroTaken
          ? '已经有头图楼层了，整张长图只能有一个'
          : '点击新增一个「' + PQ_FTYPE_CN[ft] + '」；右键可把选中楼层设为该类型';
      });
    }
  }

  function setLibPane(pane) {
    libPane = (pane === 'img') ? 'img' : 'lib';
    var tabs = q('pushLibTabs');
    if (tabs) {
      Array.prototype.forEach.call(tabs.querySelectorAll('button[data-pane]'), function (b) {
        b.classList.toggle('is-on', b.getAttribute('data-pane') === libPane);
      });
    }
    var search = q('pushLibSearch');
    if (search) {
      search.value = libQuery;
      if (libPane === 'img') search.placeholder = '搜索图片：产品 / 日期 / 位置';
      else search.placeholder = '搜索组件：名称 / 分组';
    }
    renderLib();
  }

  function setLibHint() {
    var hint = q('pushLibHint');
    if (!hint) return;
    if (libPane === 'img') hint.textContent = '点图片插到选中楼层；没选楼层就追加到最后一层。';
    else hint.textContent = '点卡片直接插进选中的楼层；没选楼层就追加到最后一层。';
  }

  function clearLibGrid() {
    var grid = q('pushLibGrid');
    if (!grid) return null;
    if (libObserver) { libObserver.disconnect(); libObserver = null; }
    Array.prototype.forEach.call(grid.querySelectorAll('.push-lib-stage'), function (st) {
      try { R.disposeCharts(st); } catch (e) { /* noop */ }
    });
    grid.innerHTML = '';
    return grid;
  }

  function renderLib() {
    var grid = clearLibGrid();
    if (!grid) return;
    setLibHint();
    renderLibChips();
    if (libPane === 'img') renderLibImages(grid);
    else renderLibComps(grid);
  }

  function renderLibChips() {
    var box = q('pushLibChips');
    if (!box) return;
    box.innerHTML = '';
    var keys = [];
    if (libPane === 'img') {
      imgItems.forEach(function (a) {
        if (a.product && keys.indexOf(a.product) < 0) keys.push(a.product);
      });
      if (!keys.length) { box.hidden = true; return; }
      box.hidden = false;
      [''].concat(keys).forEach(function (k) {
        var b = el('button', 'push-lib-chip' + (imgGroup === k ? ' is-on' : ''), k || '全部');
        b.type = 'button';
        b.addEventListener('click', function () { imgGroup = k; renderLib(); });
        box.appendChild(b);
      });
      return;
    }
    /* 组件分类完全由组件库里的自定义分类决定（不再写死一批分组） */
    keys = Object.keys(libGroups || {});
    if (!keys.length) { box.hidden = true; return; }
    box.hidden = false;
    [''].concat(keys).forEach(function (k) {
      var b = el('button', 'push-lib-chip' + (libGroup === k ? ' is-on' : ''), k ? compGroupLabel(k) : '全部');
      b.type = 'button';
      b.addEventListener('click', function () { libGroup = k; renderLib(); });
      box.appendChild(b);
    });
  }

  function libMatch(hay) {
    if (!libQuery) return true;
    return String(hay || '').toLowerCase().indexOf(libQuery.toLowerCase()) >= 0;
  }

  /* 组件库的收藏 / 最近使用 / 使用次数（本机记忆，不占云端） */
  function libStoreGet(key, def) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return def;
      var v = JSON.parse(raw);
      return v == null ? def : v;
    } catch (e) { return def; }
  }

  function libStoreSet(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* 忽略 */ }
  }

  function libIsFav(key) {
    return libStoreGet('push_lib_fav', []).indexOf(key) >= 0;
  }

  function libToggleFav(key) {
    var list = libStoreGet('push_lib_fav', []);
    var i = list.indexOf(key);
    if (i >= 0) list.splice(i, 1);
    else list.unshift(key);
    libStoreSet('push_lib_fav', list.slice(0, 200));
    return i < 0;
  }

  function libMarkUsed(key) {
    if (!key) return;
    var recent = libStoreGet('push_lib_recent', []);
    var i = recent.indexOf(key);
    if (i >= 0) recent.splice(i, 1);
    recent.unshift(key);
    libStoreSet('push_lib_recent', recent.slice(0, 60));
    var use = libStoreGet('push_lib_use', {});
    use[key] = (Number(use[key]) || 0) + 1;
    libStoreSet('push_lib_use', use);
  }

  function libSortByMemory(items, keyFn) {
    var fav = libStoreGet('push_lib_fav', []);
    var recent = libStoreGet('push_lib_recent', []);
    var use = libStoreGet('push_lib_use', {});
    return items.slice().sort(function (a, b) {
      var ka = keyFn(a);
      var kb = keyFn(b);
      var fa = fav.indexOf(ka) >= 0 ? 0 : 1;
      var fb = fav.indexOf(kb) >= 0 ? 0 : 1;
      if (fa !== fb) return fa - fb;
      var ra = recent.indexOf(ka);
      var rb = recent.indexOf(kb);
      ra = ra < 0 ? 999 : ra;
      rb = rb < 0 ? 999 : rb;
      if (ra !== rb) return ra - rb;
      return (Number(use[kb]) || 0) - (Number(use[ka]) || 0);
    });
  }

  function libFavBtn(key) {
    var b = el('span', 'push-lib-fav' + (libIsFav(key) ? ' is-on' : ''), libIsFav(key) ? '★' : '☆');
    b.title = libIsFav(key) ? '取消收藏' : '收藏';
    b.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      var on = libToggleFav(key);
      b.textContent = on ? '★' : '☆';
      b.classList.toggle('is-on', on);
      toast(on ? '已收藏，下次排在最前' : '已取消收藏');
    });
    return b;
  }

  function renderLibComps(grid) {
    var items = libItems.filter(function (it) {
      if (libGroup && it.group !== libGroup) return false;
      return libMatch([it.name, it.group, it.tpl, it.kind === 'floor'
        ? ((it.floors && it.floors.length > 1) ? '多层 整层' : '整层')
        : ''].join(' '));
    });
    if (!items.length) {
      var emptyTxt = libLoading ? '组件库加载中…' : (libQuery ? '没有匹配的组件'
        : (libGroup ? '「' + compGroupLabel(libGroup) + '」分区还没有素材，去素材库把组件归到这个分组就行' : '组件库还是空的，先去素材库建一个'));
      grid.appendChild(el('div', 'push-lib-empty', emptyTxt));
      return;
    }
    items = libSortByMemory(items, function (it) { return it.id; });
    items.forEach(function (it) {
      var card = el('button', 'push-lib-card');
      card.type = 'button';
      card.draggable = true;
      card.title = (it.name || '组件') + ' · 点击插入，也可以拖到画布指定位置';
      var stage = el('div', 'push-lib-stage');
      var meta = el('div', 'push-lib-meta');
      meta.appendChild(el('b', null, it.name || '组件'));
      meta.appendChild(el('span', null, it.kind === 'floor'
        ? ((it.floors && it.floors.length > 1) ? (it.floors.length + ' 层版式') : (it.group === 'hero' ? '头图' : '整层版式'))
        : compGroupLabel(it.group)));
      card.appendChild(libFavBtn(it.id));
      card.appendChild(stage);
      card.appendChild(meta);
      card.addEventListener('click', function () { insertComp(it); });
      card.addEventListener('dragstart', function (ev) {
        try {
          ev.dataTransfer.effectAllowed = 'copy';
          ev.dataTransfer.setData('text/ps-compitem', JSON.stringify(it));
        } catch (e) { /* 组件太大时退回点击插入 */ }
      });
      grid.appendChild(card);
      watchLibCard(card, stage, it);
    });
  }


  function watchLibCard(card, stage, item) {
    function paint() {
      if (!window.CompLib || !window.CompLib.preview) return;
      if (card.dataset.painted === '1') return;
      card.dataset.painted = '1';
      try { window.CompLib.preview(stage, item, { fixed: 150 }); } catch (e) { /* noop */ }
    }
    if (!('IntersectionObserver' in window)) { paint(); return; }
    if (!libObserver) {
      var root = q('pushLibGrid');
      libObserver = new IntersectionObserver(function (rows) {
        rows.forEach(function (row) {
          if (!row.isIntersecting) return;
          var node = row.target;
          libObserver.unobserve(node);
          if (node.__paint) node.__paint();
        });
      }, { root: root || null, rootMargin: '200px' });
    }
    card.__paint = paint;
    libObserver.observe(card);
  }

  function renderLibImages(grid) {
    var items = imgItems.filter(function (a) {
      if (imgGroup && a.product !== imgGroup) return false;
      return libMatch([a.product, a.date, a.position, a.sourceLabel, a.originLabel].join(' '));
    });
    if (!items.length) {
      grid.appendChild(el('div', 'push-lib-empty',
        imgLoading ? '图片加载中…' : (libQuery ? '没有匹配的图片' : '图片素材库还是空的，先去素材库上传')));
      return;
    }
    items.forEach(function (a) {
      var card = el('button', 'push-lib-card');
      card.type = 'button';
      var thumb = el('div', 'push-lib-thumb');
      var img = document.createElement('img');
      img.src = a.url;
      img.alt = a.product || '素材';
      img.loading = 'lazy';
      thumb.appendChild(img);
      var meta = el('div', 'push-lib-meta');
      meta.appendChild(el('b', null, a.product || '未分类'));
      meta.appendChild(el('span', null, [a.date || '', a.position || a.sourceLabel || ''].filter(Boolean).join(' · ')));
      card.appendChild(thumb);
      card.appendChild(meta);
      card.addEventListener('click', function () { insertImage(a); });
      grid.appendChild(card);
    });
  }

  function fetchAssets() {
    if (imgLoading) return;
    imgLoading = true;
    setLibTag();
    req('/api/assets').then(function (j) {
      imgLoading = false;
      imgItems = (j && j.assets) || [];
      setLibTag();
      if (libPane === 'img') renderLib();
    }).catch(function () {
      imgLoading = false;
      setLibTag();
      if (libPane === 'img') renderLib();
    });
  }

  function scheduleFetchComponents() {
    if (compTimer) clearTimeout(compTimer);
    compTimer = setTimeout(function () { compTimer = 0; fetchComponents(); }, 100);
  }

  function fetchComponents() {
    if (libLoading) return;
    libLoading = true;
    setLibTag();
    if (!libItems.length) renderLib();
    req('/api/complib').then(function (j) {
      libLoading = false;
      libItems = (j && j.items) || [];
      libGroups = (j && j.groups) || libGroups || {};
      setLibTag();
      if (libPane === 'lib') renderLib();
    }).catch(function () {
      libLoading = false;
      setLibTag();
      if (libPane === 'lib') renderLib();
    });
  }

  function currentFloorId() {
    return (E.state && E.state.selFloor) || '';
  }

  /* 记住鼠标最后一次在画布上停留的楼层 / 组件：
     从右栏点卡片插入时，就插在鼠标刚刚停留的位置，不用再翻到最底下 */
  var hoverSpot = null;

  function trackCanvasSpot() {
    if (!page) return;
    /* 点画布任意位置：选中楼层可能变了，延迟一拍同步右侧楼层类型高亮 */
    page.addEventListener('click', function () { setTimeout(renderQuickPanel, 0); }, true);
    page.addEventListener('mousemove', function (ev) {
      var t = ev.target;
      var fe = t && t.closest ? t.closest('[data-floor]') : null;
      if (!fe) return;
      var fid = fe.getAttribute('data-floor') || '';
      if (!fid) return;
      pendingFloorId = '';
      var be = t.closest('[data-block]');
      if (be) {
        var rect = be.getBoundingClientRect();
        hoverSpot = {
          fid: fid,
          bid: be.getAttribute('data-block') || '',
          after: ev.clientY > rect.top + rect.height / 2
        };
      } else {
        hoverSpot = { fid: fid, bid: '', after: true };
      }
    }, true);
  }

  function hoverFloorId() {
    if (!hoverSpot || !hoverSpot.fid) return '';
    var floors = (E.getDoc && E.getDoc() && E.getDoc().floors) || [];
    for (var i = 0; i < floors.length; i++) {
      if (floors[i].id === hoverSpot.fid) return hoverSpot.fid;
    }
    hoverSpot = null;
    return '';
  }

  /* 同一楼层里：插到鼠标停留的组件上方 / 下方（按鼠标在组件的上半还是下半判断） */
  function insertIndexOf(fid) {
    if (!hoverSpot || hoverSpot.fid !== fid || !hoverSpot.bid) return null;
    var floors = (E.getDoc && E.getDoc() && E.getDoc().floors) || [];
    var blocks = [];
    for (var i = 0; i < floors.length; i++) {
      if (floors[i].id === fid) blocks = floors[i].blocks || [];
    }
    for (var j = 0; j < blocks.length; j++) {
      if (blocks[j].id === hoverSpot.bid) return hoverSpot.after ? j + 1 : j;
    }
    return null;
  }

  /* 插入目标层：鼠标停留的楼层 → 当前选中楼层 → 最后一层，画布空了就先建一层 */
  function targetFloorId() {
    var fid = hoverFloorId() || currentFloorId();
    if (fid) return fid;
    var doc = E.getDoc ? E.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    if (floors.length) return floors[floors.length - 1].id;
    var f = E.addFloor('blank');
    return (f && f.id) || '';
  }

  /* 按落点插块：插完把落点挪到新块上，连续点卡片会依次往下排 */
  function insertBlockNear(blk, fid) {
    var added = E.addBlockObject(blk, fid, insertIndexOf(fid));
    if (added && hoverSpot && hoverSpot.fid === fid) {
      hoverSpot = { fid: fid, bid: added.id, after: true };
    }
    return added;
  }

  function insertAtomic(c) {
    if (!c || !c.key) return;
    askInsertWhere(c.name || c.key, function (fid) {
      if (!fid) { toast('没找到可插入的楼层'); return; }
      insertBlockNear(T.makeBlock(c.key, 100), fid);
      libMarkUsed(c.key);
      afterChange(true);
      toast('已插入「' + (c.name || c.key) + '」');
    });
  }

  /* 点击添加组件时，先让用户选：放进当前楼层，还是单独新建一层 */
  var pendingFloorId = '';

  function floorLabelOf(fid) {
    var doc = E.getDoc ? E.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) {
      if (floors[i].id === fid) return '第 ' + (i + 1) + ' 层';
    }
    return '';
  }

  function askInsertWhere(name, done, direct) {
    /* 「＋ 加组件」已经明确指定楼层时不再追问 */
    if (pendingFloorId) {
      var fixed = pendingFloorId;
      pendingFloorId = '';
      done(fixed);
      return;
    }
    /* 拖拽落点已由用户指定，直接插到落点楼层，不再弹窗 */
    if (direct) {
      var hit = currentFloorId() || targetFloorId();
      if (!hit) { toast('没找到可插入的楼层'); return; }
      done(hit);
      return;
    }
    var fid = targetFloorId();
    if (!fid) { toast('没找到可插入的楼层'); return; }
    var where = floorLabelOf(fid);
    var d = makeDialog('添加到哪一层', '「' + (name || '组件') + '」');
    var box = el('div', 'ph-cat-list');
    box.appendChild(el('div', 'psb-tip', '当前落点：' + where + '（鼠标最后停留的楼层）'));

    var foot = el('div', 'ph-cat-foot');
    var cur = el('button', 'push-btn primary', '添加到当前楼层');
    var nf = el('button', 'push-btn', '新建楼层添加');
    var cancel = el('button', 'push-btn', '取消');
    cur.type = nf.type = cancel.type = 'button';
    foot.appendChild(cur);
    foot.appendChild(nf);
    foot.appendChild(cancel);
    box.appendChild(foot);
    d.body(box);

    cur.addEventListener('click', function () { d.close(); done(fid); });
    nf.addEventListener('click', function () {
      d.close();
      var doc = E.getDoc ? E.getDoc() : null;
      var floors = (doc && doc.floors) || [];
      var idx = -1;
      floors.forEach(function (f, i) { if (f.id === fid) idx = i; });
      var f = E.addFloor('blank', idx >= 0 ? idx + 1 : null);
      done((f && f.id) || '');
    });
    cancel.addEventListener('click', d.close);
  }

  /* 组件库整层 / 多层版式插到鼠标停留楼层（或选中楼层）之后；都没有就追加到末尾 */
  function insertAtAfterSelected() {
    var fid = hoverFloorId() || currentFloorId();
    var doc = E.getDoc ? E.getDoc() : null;
    var floors = (doc && doc.floors) || [];
    if (!fid || !floors.length) return null;
    var idx = -1;
    floors.forEach(function (f, i) { if (f.id === fid) idx = i; });
    return idx >= 0 ? idx + 1 : null;
  }

  function insertComp(item, opts) {
    if (!item || !window.CompLib) return;
    var direct = !!(opts && opts.direct);
    libMarkUsed(item.id || item.tpl || item.key || '');
    /* 大屏检索里并进来的「基础」原子组件，直接按模板建块 */
    if (item.__base && item.tpl) {
      askInsertWhere(item.name || '基础组件', function (fid) {
        if (!fid) { toast('没找到可插入的楼层'); return; }
        insertBlockNear(T.makeBlock(item.tpl, 100, item.content || {}), fid);
        afterChange(true);
        toast('已插入「' + (item.name || '基础组件') + '」');
      }, direct);
      return;
    }
    if (item.kind === 'floor') {
      var floors = window.CompLib.toFloors ? window.CompLib.toFloors(item) : null;
      if (!floors || !floors.length) { toast('这个组件暂时插不进来'); return; }
      var at = insertAtAfterSelected();
      if (E.addFloorObjects) E.addFloorObjects(floors, at);
      else floors.forEach(function (f, i) {
        E.addFloorObject(f, at == null ? null : at + i);
      });
      afterChange(true);
      toast(floors.length > 1
        ? ('已插入「' + (item.name || '多层版式') + '」（' + floors.length + ' 层）')
        : ('已插入「' + (item.name || '整层版式') + '」'));
      return;
    }
    var blk = window.CompLib.toBlock(item);
    if (!blk) { toast('这个组件暂时插不进来'); return; }
    askInsertWhere(item.name || '组件', function (fid) {
      if (!fid) { toast('没找到可插入的楼层'); return; }
      insertBlockNear(blk, fid);
      afterChange(true);
      toast('已插入「' + (item.name || '组件') + '」');
    }, direct);
  }

  function insertImage(a) {
    if (!a) return;
    var blk = T.makeBlock('image-free', 100, { src: a.url, alt: a.product || '配图' });
    var fid = targetFloorId();
    insertBlockNear(blk, fid);
    afterChange(true);
    toast('已插入图片');
  }

  /* 长图里的图片直接复刻成组件：把这张图交给组件创造工作区的「图片复刻」 */
  function imgToDataUrl(src) {
    var s = String(src || '').trim();
    if (!s) return Promise.reject(new Error('这张图还没有图片内容'));
    if (/^data:/i.test(s)) return Promise.resolve(s);
    var url = /^https?:/i.test(s) ? ('/img-proxy?url=' + encodeURIComponent(s)) : s;
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('图片读取失败 HTTP ' + r.status);
      return r.blob();
    }).then(function (blob) {
      return new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result || '')); };
        fr.onerror = function () { reject(new Error('图片读取失败')); };
        fr.readAsDataURL(blob);
      });
    });
  }

  function replicateImage(opts) {
    if (!window.CompStudio || typeof window.CompStudio.open !== 'function') {
      toast('组件创造工作区还没准备好，稍后再试');
      return;
    }
    var src = String((opts && opts.src) || '');
    if (!src) { toast('这张图还没有图片内容'); return; }
    imgToDataUrl(src).then(function (du) {
      window.CompStudio.open('image', {
        image: du,
        name: (docName || '长图') + ' 图片',
        launch: { fid: opts.fid, bid: opts.bid },
        autoStart: true
      });
    }).catch(function (e) {
      toast('读取图片失败：' + (e && e.message ? e.message : e));
    });
  }

  /* 组件工作区里点「覆盖到这里」：用复刻出来的 free-html 块原位替换那张图片 */
  function replaceImageWithHTML(fid, bid, payload) {
    if (!fid || !bid || !payload || !payload.html) return false;
    var doc = E.getDoc ? E.getDoc() : null;
    if (!doc) return false;
    var floor = null;
    var bi = -1;
    (doc.floors || []).forEach(function (f) {
      (f.blocks || []).forEach(function (b, i) {
        if (b && b.id === bid) { floor = f; bi = i; }
      });
    });
    if (!floor || bi < 0) return false;
    var old = floor.blocks[bi] || {};
    var blk = T.makeBlock('free-html', old.span || 100, {
      html: String(payload.html),
      w: Number(payload.w) || 0,
      h: Number(payload.h) || 0
    });
    floor.blocks.splice(bi, 1, blk);
    E.render();
    try { E.select(blk.id); } catch (e) { /* 选中失败不影响替换 */ }
    afterChange(true);
    return true;
  }

  /* 楼层属性页「＋ 加组件」：定位到该层并切到「基础」页签，点卡片直接插进这一层 */
  function pickForFloor(fid) {
    if (!fid) return;
    E.selectFloor(fid);
    /* 明确指定了这一层，插入落点也跟着固定到它，避免鼠标残留在别处 */
    hoverSpot = { fid: fid, bid: '', after: true };
    pendingFloorId = fid;
    setLibPane('lib');
    var doc = E.getDoc ? E.getDoc() : null;
    var idx = -1;
    ((doc && doc.floors) || []).forEach(function (f, i) { if (f.id === fid) idx = i; });
    toast('第 ' + (idx + 1) + ' 层已选中，在右侧「组件」里点卡片即可插入');
  }

  function clampZoom(z) {
    if (!isFinite(z)) return zoom;
    return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(z * 1000) / 1000));
  }

  function pageHeight() {
    return (page && (page.scrollHeight || page.offsetHeight)) || 800;
  }

  function applyZoom() {
    if (!page || !frame || !scaleBox) return;
    scaleBox.style.transform = 'scale(' + zoom + ')';
    page.style.setProperty('--push-inv', Math.min(2.6, Math.max(1, 1 / zoom)).toFixed(3));
    frame.style.width = Math.round(1080 * zoom) + 'px';
    frame.style.height = Math.round(pageHeight() * zoom) + 'px';
    if (zoomVal) zoomVal.textContent = Math.round(zoom * 100) + '%';
    if (window.PushEditor && E.reposition) requestAnimationFrame(function () { E.reposition(); });
  }

  var frameSizeTimer = null;

  /* 内容改完只同步外框高度：不再重算缩放、不再重新停靠工具条。
     正在正文里打字时直接跳过，等编辑结束由下一次 onChange 补上，避免画布一跳一跳 */
  function syncFrameSize() {
    if (!page || !frame) return;
    if (E && E.state && E.state.editEl && E.state.editEl.isConnected) return;
    var h = Math.round(pageHeight() * zoom) + 'px';
    if (frame.style.height !== h) frame.style.height = h;
  }

  function scheduleFrameSize() {
    if (frameSizeTimer) clearTimeout(frameSizeTimer);
    frameSizeTimer = setTimeout(function () {
      frameSizeTimer = null;
      syncFrameSize();
    }, 220);
  }

  /* 顶部工具栏常驻后，左 / 右栏的吸附起点要让出它的实际高度（宽度变化时工具条可能折行） */
  function syncToolbarOffset() {
    var tb = host ? host.querySelector('.push-toolbar') : null;
    if (!tb) return;
    var h = Math.round(tb.offsetHeight);
    if (h > 0) document.documentElement.style.setProperty('--push-tb', h + 'px');
  }

  function setZoom(z) {
    zoom = clampZoom(z);
    applyZoom();
  }

  /* 以鼠标位置为锚点缩放：缩放后光标下那个点在画布上保持不动 */
  function setZoomAt(z, cx, cy) {
    var stage = q('pushStage');
    if (!stage || !scaleBox) { setZoom(z); return; }
    var next = clampZoom(z);
    if (next === zoom) return;
    var r0 = scaleBox.getBoundingClientRect();
    var px = (cx - r0.left) / zoom;
    var py = (cy - r0.top) / zoom;
    zoom = next;
    applyZoom();
    var r1 = scaleBox.getBoundingClientRect();
    stage.scrollLeft += (r1.left + px * zoom) - cx;
    stage.scrollTop += (r1.top + py * zoom) - cy;
  }

  function typingIn(node) {
    if (!node) return false;
    var tag = String(node.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!node.isContentEditable;
  }

  function markZoom(mode) {
    zoomMode = mode || '';
    ['page', 'width', 'full'].forEach(function (m) {
      var b = q('pushZoom_' + m);
      if (b) b.classList.toggle('is-on', mode === m);
    });
  }

  function stagePad(stage) {
    var cs = window.getComputedStyle(stage);
    return {
      x: (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0),
      y: (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
    };
  }

  function fitWidth() {
    var stage = q('pushStage');
    if (!stage) { applyZoom(); return; }
    var w = stage.clientWidth - stagePad(stage).x - 2;
    if (w > 120) setZoom(w / 1080);
    else applyZoom();
    markZoom('width');
  }

  function fitPage() {
    var stage = q('pushStage');
    if (!stage) { applyZoom(); return; }
    var pad = stagePad(stage);
    var w = (stage.clientWidth - pad.x - 2) / 1080;
    var h = (stage.clientHeight - pad.y - 2) / pageHeight();
    setZoom(Math.min(w, h));
    markZoom('page');
  }

  function zoomFull() {
    setZoom(1);
    markZoom('full');
  }

  function refit() {
    if (zoomMode === 'page') fitPage();
    else if (zoomMode === 'full') applyZoom();
    else fitWidth();
  }

  /* ---------------------------- 状态 ---------------------------- */

  function setStatus(text, kind) {
    if (!statusEl) return;
    statusEl.className = 'tag' + (kind ? ' ' + kind : '');
    statusEl.textContent = text;
  }

  function refreshCount() {
    var doc = E.getDoc();
    if (!countEl || !doc) return;
    var n = (doc.floors || []).length;
    var m = 0;
    (doc.floors || []).forEach(function (f) { m += (f.blocks || []).length; });
    countEl.textContent = n + ' 层 · ' + m + ' 块';
  }

  function updateHistBtns(flags) {
    var u = q('pushUndo');
    var r = q('pushRedo');
    if (!u || !r) return;
    var on = flags || null;
    u.disabled = on ? !on.undo : !(window.PushEditor && E.canUndo());
    r.disabled = on ? !on.redo : !(window.PushEditor && E.canRedo());
  }

  function afterChange(immediate) {
    dirty = true;
    setStatus('未保存', 'warn');
    refreshCount();
    renderQuickPanel();
    updateHistBtns();
    scheduleFrameSize();
    if (immediate) scheduleSave(400);
    else scheduleSave(1600);
    scheduleThumb();
  }

  var thumbTimer = null;
  function scheduleThumb() {
    if (thumbTimer) clearTimeout(thumbTimer);
    if (!docId || !page || !X || !X.thumbDataUrl) return;
    /* 有首图就用首图当封面，不用再截图：省一次整页渲染，也不会截出白图 */
    if (docHasCover(E.getDoc())) return;
    thumbTimer = setTimeout(function () {
      thumbTimer = null;
      var id = docId;
      if (!id || !page || !X || !X.thumbDataUrl) return;
      if (docHasCover(E.getDoc())) return;
      X.thumbDataUrl({ page: page, doc: E.getDoc() })
        .then(function (url) {
          if (!url) return null;
          return postJson('/api/push/docs/thumb', { id: id, thumb: url });
        })
        .catch(function () { /* 封面失败不影响正文 */ });
    }, 3200);
  }

  function syncUserLabel() {
    var label = userLabel();
    var nodes = document.querySelectorAll('[data-user-label], #pushUserLabel');
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = label;
  }

  function scheduleSave(ms) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { save(false); }, ms || 1500);
  }

  /* ---------------------------- 存盘（增量 + 冲突 + 重试） ---------------------------- */

  function diffFloors(doc) {
    var cur = {};
    var order = [];
    (doc.floors || []).forEach(function (f) { cur[f.id] = f; order.push(f.id); });
    if (!lastSavedDoc) return { floors: (doc.floors || []).slice(), removed: [], order: order };
    var old = {};
    (lastSavedDoc.floors || []).forEach(function (f) { old[f.id] = f; });
    var changed = [];
    var removed = [];
    order.forEach(function (fid) {
      if (JSON.stringify(cur[fid]) !== JSON.stringify(old[fid])) changed.push(cur[fid]);
    });
    Object.keys(old).forEach(function (fid) { if (!cur[fid]) removed.push(fid); });
    return { floors: changed, removed: removed, order: order };
  }

  function savePayload(manual, thumb, force) {
    var doc = E.getDoc();
    var diff = diffFloors(doc);
    return {
      id: docId,
      token: clientToken(),
      by: userLabel(),
      revision: revision,
      force: !!force,
      name: docName,
      meta: doc.meta || {},
      order: diff.order,
      floors: diff.floors,
      removed: diff.removed,
      thumb: thumb || '',
      _manual: !!manual,
    };
  }

  function clearDraft() {
    try { localStorage.removeItem('push_draft:' + docId); } catch (e) { /* 忽略 */ }
  }

  function startDraftTimer() {
    if (draftTimer) clearInterval(draftTimer);
    draftTimer = setInterval(function () {
      if (!dirty || !docId) return;
      try {
        localStorage.setItem('push_draft:' + docId, JSON.stringify({
          at: Date.now(),
          revision: revision,
          doc: E.getDoc(),
        }));
      } catch (e) { /* 本地存储满了就跳过 */ }
    }, 3000);
  }

  function save(manual) {
    if (saving) return Promise.resolve(false);
    if (!E.getDoc()) return Promise.resolve(false);
    if (!docId) {
      if (manual) toast('这篇长图还没建立，先点「我的长图」新建一篇');
      return Promise.resolve(false);
    }
    if (!manual && !dirty) return Promise.resolve(true);
    saving = true;
    if (manual) {
      setStatus('保存中…', '');
      var sb = q('pushSave');
      if (sb) sb.disabled = true;
    }
    var thumbPromise = (manual && X.thumbDataUrl && !docHasCover(E.getDoc()))
      ? X.thumbDataUrl({ page: page, doc: E.getDoc() }).catch(function () { return ''; })
      : Promise.resolve('');
    return thumbPromise.then(function (thumb) {
      var payload = savePayload(manual, thumb, false);
      delete payload._manual;
      return postJson('/api/push/doc/save', payload);
    }).then(function (j) {
      saving = false;
      if (manual) { var sb2 = q('pushSave'); if (sb2) sb2.disabled = false; }
      revision = Number(j.revision) || revision;
      if (j.name) { docName = j.name; paintDocName(); }
      lastSavedDoc = clone(E.getDoc());
      dirty = false;
      saveRetry = 0;
      setStatus('已保存 ' + nowLabel(), 'ok');
      clearDraft();
      var merged = mergedPeer;
      mergedPeer = false;
      mergeRetry = 0;
      if (merged) {
        toast('已保存，同事在其他楼层的改动已一并保留');
      } else if (manual) {
        toast('已保存并留了一份历史版本');
        postJson('/api/push/docs/version', { id: docId, name: docName, by: userLabel() })
          .then(function () { /* 版本静默保留 */ })
          .catch(function () { /* 版本失败不影响保存结果 */ });
      }
      return true;
    }).catch(function (e) {
      saving = false;
      if (manual) { var sb3 = q('pushSave'); if (sb3) sb3.disabled = false; }
      return handleSaveError(e, manual);
    });
  }

  function handleSaveError(e, manual) {
    var code = e && e.code;
    var status = e && e.status;
    if (status === 409 || code === 'conflict') {
      // 同事刚保存过：拿最新版本号重发一次，服务端按楼层合并，不同楼层互不影响
      if (mergeRetry < 2) {
        mergeRetry += 1;
        mergedPeer = true;
        var latestRev = Number(e.data && e.data.revision) || 0;
        if (latestRev) revision = latestRev;
        setStatus('同步同事的改动…', '');
        return save(manual);
      }
      mergeRetry = 0;
      setStatus('保存冲突', 'err');
      if (manual) toast('这篇长图刚被同事改过，请再点一次保存');
      return false;
    }
    setStatus('保存失败', 'err');
    if (manual) {
      toast('保存失败：' + (e.message || e));
    } else {
      saveRetry += 1;
      if (saveRetry <= 5) {
        var wait = Math.min(30000, 1500 * Math.pow(2, saveRetry));
        setStatus('保存失败，' + Math.round(wait / 1000) + ' 秒后重试', 'err');
        scheduleSave(wait);
      } else {
        setStatus('保存失败（已停止重试）', 'err');
      }
    }
    return false;
  }

  // 关闭页面/切换文档时的兜底保存
  function saveBeacon() {
    if (!dirty || !docId) return;
    try {
      var payload = savePayload(false, '', false);
      delete payload._manual;
      var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/push/doc/beacon', blob);
    } catch (e) { /* 忽略 */ }
  }

  /* ---------------------------- 多文档 UI ---------------------------- */

  function paintDocName() {
    var b = q('pushDocName');
    if (!b) return;
    b.textContent = docName || '未命名长图';
    b.title = '点击重命名：' + (docName || '');
  }

  function removeBar(id) {
    var n = host ? host.querySelector('#' + id) : null;
    if (n && n.parentNode) n.parentNode.removeChild(n);
  }

  function hideDraftBar() { removeBar('pushDraftBar'); }

  function offerDraft(serverDoc) {
    hideDraftBar();
    var raw = null;
    try { raw = localStorage.getItem('push_draft:' + docId); } catch (e) { raw = null; }
    if (!raw) return;
    var d = null;
    try { d = JSON.parse(raw); } catch (e) { d = null; }
    if (!d || !d.doc || !Array.isArray(d.doc.floors)) { clearDraft(); return; }
    if (JSON.stringify(d.doc) === JSON.stringify(serverDoc)) { clearDraft(); return; }
    var when = new Date(d.at || Date.now());
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    var stamp = p(when.getMonth() + 1) + '-' + p(when.getDate()) + ' ' + p(when.getHours()) + ':' + p(when.getMinutes());
    var bar = el('div', 'push-draft-bar');
    bar.id = 'pushDraftBar';
    bar.appendChild(el('span', null, '检测到本地草稿（' + stamp + ' · ' + ((d.doc.floors || []).length) + ' 层），可能是上次异常退出的修改。'));
    var use = el('button', 'psb-btn is-primary', '恢复草稿');
    var drop = el('button', 'psb-btn is-ghost', '丢弃');
    use.type = drop.type = 'button';
    use.addEventListener('click', function () {
      E.setDoc(clone(d.doc));
      dirty = true;
      setStatus('已恢复本地草稿', 'warn');
      afterChange(true);
      hideDraftBar();
      toast('草稿已恢复，正在保存');
    });
    drop.addEventListener('click', function () {
      clearDraft();
      hideDraftBar();
      toast('已丢弃本地草稿');
    });
    bar.appendChild(use);
    bar.appendChild(drop);
    host.insertBefore(bar, host.querySelector('.push-wrap'));
  }

  function openDoc(id, opts) {
    if (!id) return Promise.resolve(false);
    var o = opts || {};
    hideDraftBar();
    return pushApi('/api/push/doc?id=' + encodeURIComponent(id)).then(function (j) {
      showEditor();   // 先显示画布再灌数据，避免在隐藏容器里量不到宽度
      docId = id;
      docName = j.name || '未命名长图';
      revision = Number(j.revision) || 1;
      var doc = j.doc || blankDoc();
      doc.meta = doc.meta || {};
      if (!doc.meta.styleId) doc.meta.styleId = 'blue-classic';
      var sid = doc.meta.styleId;
      var needStyle = sid.charAt(0) === 'c' && !(T.styles || []).some(function (s) { return s.key === sid; });
      var finish = function () {
        E.setDoc(doc);
        lastSavedDoc = clone(doc);
        dirty = false;
        saveRetry = 0;
        mergeRetry = 0;
        paintDocName();
        syncStyleSel();
        syncBgUi();
        refreshCount();
        try { localStorage.setItem('push_last_doc', id); } catch (e) { /* 忽略 */ }
        startDraftTimer();
        PUSH.loaded = true;
        setStatus('已载入 ' + nowLabel(), 'ok');
        offerDraft(doc);
        requestAnimationFrame(function () { fitWidth(); });
        if (!o.silent) toast('已打开「' + docName + '」');
      };
      /* 自定义风格的配色来自风格库，先把风格拉齐再渲染，避免先白一版再跳色 */
      if (needStyle && T.loadStyles) T.loadStyles(finish, true);
      else finish();
      return true;
    }).catch(function (e) {
      PUSH.loaded = true;
      setStatus('载入失败', 'err');
      toast('载入长图失败：' + (e.message || e));
      return false;
    });
  }

  function renameCurrentDoc() {
    var next = window.prompt('给这篇长图起个名字', docName);
    if (next == null) return;
    var clean = String(next).trim().slice(0, 60);
    if (!clean) return;
    postJson('/api/push/docs/rename', { id: docId, name: clean, by: userLabel() }).then(function () {
      docName = clean;
      paintDocName();
      toast('已改名为「' + clean + '」');
    }).catch(function (e) { toast('改名失败：' + (e.message || e)); });
  }

  /* ---------------------------- 工作台（首页） ---------------------------- */

  /* 长图分类：全局共享，没有默认分类，由用户自己创建 */

  function phCats() {
    return Array.isArray(homeData.categories) ? homeData.categories : [];
  }

  function phCatName(id) {
    if (!id) return '未分类';
    var hit = phCats().filter(function (c) { return c.id === id; })[0];
    return hit ? hit.name : '未分类';
  }

  function phSetCat(t, catId) {
    return postJson('/api/push/docs/meta', { id: t.id, category: catId || '', by: userLabel() }).then(function () {
      t.category = catId || '';
      phRenderChips();
      phRenderDocs();
      toast(catId ? '已归到「' + phCatName(catId) + '」' : '已移到未分类');
    }).catch(function (e) { toast('设置分类失败：' + (e.message || e)); });
  }

  function phSaveCats(list) {
    return postJson('/api/push/doc-categories', { items: list }).then(function (j) {
      homeData.categories = (j && j.list) || [];
      phRenderChips();
      phRenderDocs();
      return homeData.categories;
    });
  }

  function phAgo(iso) {
    if (!iso) return '';
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return '';
    var d = Date.now() - t;
    if (d < 60 * 1000) return '刚刚';
    if (d < 3600 * 1000) return Math.floor(d / 60000) + ' 分钟前';
    if (d < 24 * 3600 * 1000) return Math.floor(d / 3600000) + ' 小时前';
    if (d < 7 * 24 * 3600 * 1000) return Math.floor(d / 86400000) + ' 天前';
    var dt = new Date(t);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + p(dt.getHours()) + ':' + p(dt.getMinutes());
  }

  /* 长图封面取「从上到下的第一张图」：头图优先，其次内容块里的图片。
     只要这张图没换，封面就不变，也不需要再截一次图 —— 以前每次改动都重截，
     页面顶部还没渲染完就截，截出来是一整张白图，卡片就一直白着。 */
  function imgLike(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return false;
    return /^data:image\//i.test(s) || /^https?:\/\//i.test(s) || s.charAt(0) === '/';
  }

  function docHasCover(doc) {
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) {
      var f = floors[i] || {};
      if (imgLike(f.heroimg)) return true;
      var blocks = f.blocks || [];
      for (var j = 0; j < blocks.length; j++) {
        var c = (blocks[j] && blocks[j].content) || {};
        if (imgLike(c.src) || imgLike(c.img) || imgLike(c.url) || imgLike(c.cover)) return true;
        var arrs = [c.images, c.items, c.urls];
        for (var k = 0; k < arrs.length; k++) {
          var arr = arrs[k];
          if (!arr || !arr.length) continue;
          for (var n = 0; n < arr.length; n++) {
            var one = arr[n];
            if (typeof one === 'string' ? imgLike(one) : imgLike(one && (one.src || one.url || one.img))) return true;
          }
        }
        if (/url\(/i.test(String(c.bg || ''))) return true;
      }
    }
    return false;
  }

  function phDocCard(it) {
    var card = el('div', 'ph-card' + (it.id === docId ? ' is-current' : ''));
    var cover = el('div', 'ph-cover');
    var src = it.cover || it.thumb;
    if (src) {
      var img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.loading = 'lazy';
      /* 封面打不开时退回旧的截图，别留一张破图 */
      img.addEventListener('error', function () {
        if (it.thumb && img.src !== it.thumb) img.src = it.thumb;
      });
      cover.appendChild(img);
    } else {
      cover.appendChild(el('span', 'ph-cover-ph', '还没有缩略图'));
    }
    var ops = el('div', 'ph-ops');
    var open = el('button', 'ph-op is-primary', '打开');
    var dup = el('button', 'ph-op', '复制');
    var ver = el('button', 'ph-op', '历史');
    var more = el('button', 'ph-op', '⋯');
    var del = el('button', 'ph-op is-danger', '删除');
    [open, dup, ver, more, del].forEach(function (b) { b.type = 'button'; });
    more.title = '分类 / 收藏 / 改名';
    ops.appendChild(open); ops.appendChild(dup); ops.appendChild(ver); ops.appendChild(more); ops.appendChild(del);
    cover.appendChild(ops);
    var body = el('div', 'ph-card-body');
    var nameRow = el('div', 'ph-card-namerow');
    nameRow.appendChild(el('b', 'ph-card-name', it.name || '未命名长图'));
    if (it.favorite) {
      var star = el('span', 'ph-card-fav', '★');
      star.title = '已收藏';
      nameRow.appendChild(star);
    }
    body.appendChild(nameRow);
    body.appendChild(el('div', 'ph-card-meta', [
      it.category ? phCatName(it.category) : '',
      it.product || '',
      (it.floors || 0) + ' 层',
      phAgo(it.updatedAt) || '—',
      it.updatedBy || ''
    ].filter(Boolean).join(' · ')));
    card.appendChild(cover);
    card.appendChild(body);

    var openIt = function () { openDoc(it.id, { silent: true }); };
    card.addEventListener('click', openIt);
    open.addEventListener('click', function (e) { e.stopPropagation(); openIt(); });
    dup.addEventListener('click', function (e) {
      e.stopPropagation();
      postJson('/api/push/docs/duplicate', { id: it.id, by: userLabel() }).then(function (j) {
        toast('已复制一篇');
        var nid = (j && j.doc && j.doc.id) || '';
        if (openHomeDoc(nid)) return;
        loadHome();
      }).catch(function (e2) { toast('复制失败：' + (e2.message || e2)); });
    });
    ver.addEventListener('click', function (e) { e.stopPropagation(); openDocVersions(it.id); });
    more.addEventListener('click', function (e) {
      e.stopPropagation();
      openCardMenu(more, it);
    });
    del.addEventListener('click', function (e) {
      e.stopPropagation();
      trashDoc(it);
    });
    return card;
  }

  var PQ_MOD_DEFAULT = [
    { key: 'push', name: '推产品' },
    { key: 'hold', name: '留存' },
    { key: 'takeover', name: '承接' },
    { key: 'service', name: '主动服务' }
  ];

  function pqOtherModules() {
    var list = (pqModules && pqModules.length) ? pqModules : PQ_MOD_DEFAULT;
    var cur = currentModule();
    return list.filter(function (m) { return m.key !== cur; });
  }

  /* 把当前模块的一篇长图复制到别的模块：独立副本，原模块不受影响 */
  function copyDocToModule(it, mod) {
    postJson('/api/push/docs/copy-to', { id: it.id, to: mod.key, by: userLabel() }).then(function () {
      toast('已复制到「' + mod.name + '」的模板库，切到那个模块就能看到');
    }).catch(function (e) {
      toast('复制失败：' + (e.message || e));
    });
  }

  /* 软删除：移入回收站，全员列表都看不到，但随时可以恢复 */
  function trashDoc(it) {    var name = (it && it.name) || '未命名长图';
    var ask = window.UI && UI.confirm
      ? UI.confirm({
        title: '移入回收站',
        message: '「' + name + '」会从所有人的列表里消失，可在回收站里恢复。',
        danger: true,
        confirmText: '移入回收站'
      })
      : Promise.resolve(window.confirm('把「' + name + '」移入回收站？'));
    ask.then(function (ok) {
      if (!ok) return;
      postJson('/api/push/docs/delete', { id: it.id, by: userLabel() }).then(function () {
        if (it.id === docId) { docId = ''; dirty = false; }
        toast('已移入回收站');
        loadHome();
      }).catch(function (e) { toast('删除失败：' + (e.message || e)); });
    });
  }

  /* 长图卡「⋯」菜单：设置分类 / 收藏 / 改名 / 删除 */
  function openCardMenu(anchor, t) {
    var old = document.getElementById('phCardMenu');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var menu = el('div', 'ph-menu');
    menu.id = 'phCardMenu';
    var rect = anchor.getBoundingClientRect();

    var head = el('div', 'ph-menu-head', '设为分类');
    menu.appendChild(head);
    var list = el('div', 'ph-menu-list');
    var mk = function (label, active, fn) {
      var b = el('button', 'ph-menu-item' + (active ? ' is-on' : ''), label);
      b.type = 'button';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        closeMenu();
        fn();
      });
      list.appendChild(b);
    };
    mk('未分类', !t.category, function () { phSetCat(t, ''); });
    phCats().forEach(function (c) {
      mk(c.name, t.category === c.id, function () { phSetCat(t, c.id); });
    });
    if (!phCats().length) {
      list.appendChild(el('div', 'ph-menu-empty', '还没有分类，点下面「管理分类」创建'));
    }
    menu.appendChild(list);

    var foot = el('div', 'ph-menu-foot');
    var manage = el('button', 'ph-menu-item', '管理分类…');
    manage.type = 'button';
    manage.addEventListener('click', function (e) { e.stopPropagation(); closeMenu(); openCatManager(); });
    var fav = el('button', 'ph-menu-item', t.favorite ? '取消收藏' : '收藏');
    fav.type = 'button';
    fav.addEventListener('click', function (e) {
      e.stopPropagation();
      closeMenu();
      postJson('/api/push/docs/meta', { id: t.id, favorite: !t.favorite, by: userLabel() }).then(function () {
        t.favorite = !t.favorite;
        phRenderChips();
        phRenderDocs();
        toast(t.favorite ? '已收藏' : '已取消收藏');
      }).catch(function (e2) { toast('操作失败：' + (e2.message || e2)); });
    });
    var ren = el('button', 'ph-menu-item', '改名字');
    ren.type = 'button';
    ren.addEventListener('click', function (e) {
      e.stopPropagation();
      closeMenu();
      var next = window.prompt('新的名字', t.name);
      if (next == null) return;
      var clean = String(next).trim().slice(0, 60);
      if (!clean) return;
      postJson('/api/push/docs/rename', { id: t.id, name: clean, by: userLabel() }).then(function () {
        t.name = clean;
        if (t.id === docId) { docName = clean; paintDocName(); }
        toast('已改名为「' + clean + '」');
        loadHome();
      }).catch(function (e2) { toast('改名失败：' + (e2.message || e2)); });
    });
    var del = el('button', 'ph-menu-item is-danger', '删除');
    del.type = 'button';
    del.addEventListener('click', function (e) {
      e.stopPropagation();
      closeMenu();
      trashDoc(t);
    });
    foot.appendChild(manage); foot.appendChild(fav); foot.appendChild(ren);
    /* 各模块模板库互相独立，但可以主动把这篇长图复制到别的模块使用 */
    pqOtherModules().forEach(function (m) {
      var cp = el('button', 'ph-menu-item', '复制到「' + m.name + '」');
      cp.type = 'button';
      cp.addEventListener('click', function (e) {
        e.stopPropagation();
        closeMenu();
        copyDocToModule(t, m);
      });
      foot.appendChild(cp);
    });
    foot.appendChild(del);
    menu.appendChild(foot);

    document.body.appendChild(menu);
    var w = menu.offsetWidth || 190;
    var h = menu.offsetHeight || 200;
    var left = Math.min(rect.left, window.innerWidth - w - 12);
    var top = rect.bottom + 6;
    if (top + h > window.innerHeight - 12) top = Math.max(12, rect.top - h - 6);
    menu.style.left = Math.max(12, left) + 'px';
    menu.style.top = top + 'px';

    setTimeout(function () {
      document.addEventListener('click', closeMenu, { once: true });
      window.addEventListener('resize', closeMenu, { once: true });
    }, 0);

    function closeMenu() {
      if (menu.parentNode) menu.parentNode.removeChild(menu);
    }
  }

  /* 分类管理：新建 / 改名 / 配色 / 排序 / 删除（全局共享） */
  function openCatManager() {
    var draft = phCats().map(function (c) { return { id: c.id, name: c.name, color: c.color }; });
    var d = makeDialog('管理长图分类', '分类全局共享，所有人看到的都一样；没有默认分类，按需自己建');
    var box = el('div', 'ph-cat-list');
    d.body(box);

    function render() {
      box.innerHTML = '';
      if (!draft.length) {
        box.appendChild(el('div', 'ph-cat-empty', '还没有分类。在下面输入名字，点「添加分类」。'));
      }
      draft.forEach(function (c, i) {
        var row = el('div', 'ph-cat-row');
        var dot = el('input', 'ph-cat-color');
        dot.type = 'color';
        dot.value = c.color || '#0969da';
        dot.title = '分类配色（可选）';
        dot.addEventListener('input', function () { c.color = dot.value; });

        var name = el('input', 'ph-cat-name');
        name.type = 'text';
        name.maxLength = 20;
        name.value = c.name;
        name.placeholder = '分类名称';
        name.addEventListener('input', function () { c.name = name.value; });

        var up = el('button', 'psb-btn is-ghost', '↑');
        var down = el('button', 'psb-btn is-ghost', '↓');
        var rm = el('button', 'psb-btn is-ghost', '删除');
        [up, down, rm].forEach(function (b) { b.type = 'button'; });
        up.disabled = i === 0;
        down.disabled = i === draft.length - 1;
        up.addEventListener('click', function () {
          var t2 = draft[i - 1]; draft[i - 1] = draft[i]; draft[i] = t2; render();
        });
        down.addEventListener('click', function () {
          var t2 = draft[i + 1]; draft[i + 1] = draft[i]; draft[i] = t2; render();
        });
        rm.addEventListener('click', function () {
          draft.splice(i, 1);
          render();
        });
        row.appendChild(dot); row.appendChild(name);
        row.appendChild(up); row.appendChild(down); row.appendChild(rm);
        box.appendChild(row);
      });
    }
    render();

    var addRow = el('div', 'ph-cat-add');
    var addInput = el('input', 'ph-cat-name');
    addInput.type = 'text';
    addInput.maxLength = 20;
    addInput.placeholder = '新分类名称，例如：业绩长图';
    var addBtn = el('button', 'push-btn primary', '添加分类');
    addBtn.type = 'button';
    var doAdd = function () {
      var v = String(addInput.value || '').trim();
      if (!v) return;
      if (draft.some(function (c) { return c.name === v; })) { toast('已经有同名分类'); return; }
      draft.push({ id: '', name: v, color: '' });
      addInput.value = '';
      render();
    };
    addBtn.addEventListener('click', doAdd);
    addInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') doAdd(); });
    addRow.appendChild(addInput); addRow.appendChild(addBtn);
    d.body(addRow);

    var tools = el('div', 'ph-cat-foot');
    var save = el('button', 'push-btn primary', '保存分类');
    var cancel = el('button', 'push-btn', '取消');
    save.type = cancel.type = 'button';
    tools.appendChild(save); tools.appendChild(cancel);
    d.body(tools);

    cancel.addEventListener('click', function () { d.close(); });
    save.addEventListener('click', function () {
      var clean = draft.filter(function (c) { return String(c.name || '').trim(); });
      save.disabled = true;
      phSaveCats(clean).then(function () {
        toast('分类已保存');
        d.close();
        loadHome();
      }).catch(function (e) { save.disabled = false; toast('保存失败：' + (e.message || e)); });
    });
  }

  function phFilterDocs() {
    var kw = homeState.q.trim().toLowerCase();
    var chip = homeState.chip;
    var list = homeData.docs.filter(function (d) {
      if (chip === 'fav' && !d.favorite) return false;
      if (chip === 'none' && d.category) return false;
      if (chip !== 'all' && chip !== 'fav' && chip !== 'none' && d.category !== chip) return false;
      if (!kw) return true;
      return [d.name, d.product, (d.tags || []).join(' ')].join(' ').toLowerCase().indexOf(kw) >= 0;
    });
    if (homeState.sort === 'name') {
      list.sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'); });
    }
    return list;
  }

  function phRecentRow(it) {
    var row = el('div', 'ph-row-card');
    var cover = el('div', 'ph-row-cover');
    var src = it.cover || it.thumb;
    if (src) {
      var img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', function () {
        if (it.thumb && img.src !== it.thumb) img.src = it.thumb;
      });
      cover.appendChild(img);
    } else {
      cover.appendChild(el('span', 'ph-cover-ph', '无缩略图'));
    }
    var body = el('div', 'ph-row-body');
    body.appendChild(el('b', 'ph-row-name', it.name || '未命名长图'));
    body.appendChild(el('div', 'ph-row-meta', [
      it.product || '',
      (it.floors || 0) + ' 层',
      phAgo(it.updatedAt) || '',
      it.updatedBy || ''
    ].filter(Boolean).join(' · ')));
    var go = el('button', 'push-btn primary ph-row-go', '继续');
    go.type = 'button';
    row.appendChild(cover);
    row.appendChild(body);
    row.appendChild(go);
    var openIt = function () { openDoc(it.id, { silent: true }); };
    row.addEventListener('click', openIt);
    row.addEventListener('dblclick', openIt);
    go.addEventListener('click', function (e) { e.stopPropagation(); openIt(); });
    return row;
  }

  function phRenderRecent() {
    var box = q('phRecent');
    if (!box) return;
    box.innerHTML = '';
    var list = phFilterDocs().slice(0, 4);
    var sub = q('phRecentSub');
    if (sub) sub.textContent = homeData.docs.length ? '最近改动的 4 篇' : '';
    if (!list.length) {
      var empty = el('div', 'ph-empty');
      empty.appendChild(el('div', 'ph-empty-title', homeState.q ? '没有匹配的长图' : '还没有长图'));
      empty.appendChild(el('div', 'ph-empty-note', homeState.q ? '换个关键词试试' : '新建一张空白画布，做好的长图会自动存进这里'));
      if (!homeState.q) {
        var acts = el('div', 'ph-empty-actions');
        var a1 = el('button', 'push-btn primary', '＋ 新建长图');
        var a2 = el('button', 'push-btn', '回收站');
        a1.type = a2.type = 'button';
        a1.addEventListener('click', openNewDoc);
        a2.addEventListener('click', openTrash);
        acts.appendChild(a1); acts.appendChild(a2);
        empty.appendChild(acts);
      }
      box.appendChild(empty);
      return;
    }
    list.forEach(function (d) { box.appendChild(phRecentRow(d)); });
  }

  function phRenderDocs() {
    var grid = q('phDocsGrid');
    var table = q('phDocsList');
    if (!grid || !table) return;
    var list = phFilterDocs();
    var isList = homeState.view === 'list';
    var sub = q('phDocsSub');
    if (sub) sub.textContent = '共 ' + list.length + ' 篇';
    grid.hidden = isList;
    table.hidden = !isList;
    grid.innerHTML = '';
    table.innerHTML = '';
    if (!list.length) {
      var box = isList ? table : grid;
      box.appendChild(el('div', 'ph-empty', homeState.q ? '没有匹配的长图' : '还没有长图'));
      return;
    }
    if (isList) { phRenderDocTable(table, list); return; }
    list.forEach(function (d) { grid.appendChild(phDocCard(d)); });
  }

  function phRenderDocTable(box, list) {
    var head = el('div', 'ph-tr ph-th');
    ['名称', '产品', '层数', '更新时间', '修改人', ''].forEach(function (t) {
      head.appendChild(el('span', null, t));
    });
    box.appendChild(head);
    list.forEach(function (it) {
      var row = el('div', 'ph-tr');
      row.appendChild(el('span', 'ph-td-name', it.name || '未命名长图'));
      row.appendChild(el('span', 'ph-td', it.product || '—'));
      row.appendChild(el('span', 'ph-td', (it.floors || 0) + ' 层'));
      row.appendChild(el('span', 'ph-td', phAgo(it.updatedAt) || '—'));
      row.appendChild(el('span', 'ph-td', it.updatedBy || '—'));
      var ops = el('span', 'ph-td-ops');
      var open = el('button', 'ph-link', '打开');
      var ver = el('button', 'ph-link', '历史');
      var dup = el('button', 'ph-link', '复制');
      var ren = el('button', 'ph-link', '改名');
      var del = el('button', 'ph-link is-danger', '删除');
      [open, ver, dup, ren, del].forEach(function (b) { b.type = 'button'; });
      open.addEventListener('click', function () { openDoc(it.id, { silent: true }); });
      ver.addEventListener('click', function () { openDocVersions(it.id); });
      dup.addEventListener('click', function () {
        postJson('/api/push/docs/duplicate', { id: it.id, by: userLabel() }).then(function (j) {
          toast('已复制一篇');
          var nid = (j && j.doc && j.doc.id) || '';
          if (openHomeDoc(nid)) return;
          loadHome();
        }).catch(function (e) { toast('复制失败：' + (e.message || e)); });
      });
      ren.addEventListener('click', function () {
        var next = window.prompt('新的名字', it.name);
        if (next == null) return;
        var clean = String(next).trim().slice(0, 60);
        if (!clean) return;
        postJson('/api/push/docs/rename', { id: it.id, name: clean, by: userLabel() }).then(function () {
          if (it.id === docId) { docName = clean; paintDocName(); }
          loadHome();
        }).catch(function (e) { toast('改名失败：' + (e.message || e)); });
      });
      del.addEventListener('click', function () { trashDoc(it); });
      ops.appendChild(open); ops.appendChild(ver); ops.appendChild(dup); ops.appendChild(ren); ops.appendChild(del);
      row.appendChild(ops);
      box.appendChild(row);
    });
  }

  /* 回收站：删掉的长图先留在这里，可以恢复；彻底删除才真正清掉 */
  function openTrash() {
    var d = makeDialog('回收站', '被删除的长图会留在这里，随时可以恢复；彻底删除后不可恢复');
    var box = el('div', 'ph-trash-list');
    d.body(box);
    var foot = el('div', 'ph-trash-foot');
    var purgeAll = el('button', 'push-btn ph-trash-clear', '清空回收站');
    purgeAll.type = 'button';
    foot.appendChild(purgeAll);
    d.body(foot);

    function render() {
      box.innerHTML = '';
      box.appendChild(el('div', 'ph-empty', '读取回收站…'));
      pushApi('/api/push/docs/trash').then(function (j) {
        box.innerHTML = '';
        var list = (j && j.list) || [];
        if (!list.length) {
          box.appendChild(el('div', 'ph-empty', '回收站是空的'));
          purgeAll.disabled = true;
          return;
        }
        purgeAll.disabled = false;
        list.forEach(function (it) {
          var name = it.name || '未命名长图';
          var row = el('div', 'ph-trash-row');
          var cover = el('div', 'ph-trash-cover');
          var csrc = it.cover || it.thumb;
          if (csrc) {
            var img = document.createElement('img');
            img.src = csrc;
            img.alt = '';
            img.loading = 'lazy';
            img.addEventListener('error', function () {
              if (it.thumb && img.src !== it.thumb) img.src = it.thumb;
            });
            cover.appendChild(img);
          } else {
            cover.appendChild(el('span', 'ph-cover-ph', '无缩略图'));
          }
          var body = el('div', 'ph-trash-body');
          body.appendChild(el('b', 'ph-trash-name', name));
          body.appendChild(el('div', 'ph-trash-meta', [
            phAgo(it.trashedAt) ? phAgo(it.trashedAt) + '删除' : '',
            it.trashedBy ? 'by ' + it.trashedBy : '',
            (it.floors || 0) + ' 层'
          ].filter(Boolean).join(' · ')));
          var ops = el('div', 'ph-trash-ops');
          var back = el('button', 'push-btn primary', '恢复');
          var gone = el('button', 'push-btn', '彻底删除');
          back.type = gone.type = 'button';
          back.addEventListener('click', function () {
            back.disabled = true;
            postJson('/api/push/docs/restore', { id: it.id, by: userLabel() }).then(function () {
              toast('已恢复「' + name + '」');
              render();
              loadHome();
            }).catch(function (e) {
              back.disabled = false;
              toast('恢复失败：' + (e.message || e));
            });
          });
          gone.addEventListener('click', function () {
            var ask = window.UI && UI.confirm
              ? UI.confirm({ title: '彻底删除', message: '「' + name + '」将被永久删除，无法恢复。', danger: true, confirmText: '彻底删除' })
              : Promise.resolve(window.confirm('彻底删除「' + name + '」？不可恢复。'));
            ask.then(function (ok) {
              if (!ok) return;
              gone.disabled = true;
              postJson('/api/push/docs/purge', { id: it.id }).then(function () {
                toast('已彻底删除');
                render();
              }).catch(function (e) {
                gone.disabled = false;
                toast('删除失败：' + (e.message || e));
              });
            });
          });
          ops.appendChild(back);
          ops.appendChild(gone);
          row.appendChild(cover);
          row.appendChild(body);
          row.appendChild(ops);
          box.appendChild(row);
        });
      }).catch(function (e) {
        box.innerHTML = '';
        box.appendChild(el('div', 'ph-empty', '读取回收站失败：' + (e.message || e)));
      });
    }

    purgeAll.addEventListener('click', function () {
      var ask = window.UI && UI.confirm
        ? UI.confirm({ title: '清空回收站', message: '回收站里的长图会被永久删除，无法恢复。', danger: true, confirmText: '清空' })
        : Promise.resolve(window.confirm('清空回收站？不可恢复。'));
      ask.then(function (ok) {
        if (!ok) return;
        purgeAll.disabled = true;
        postJson('/api/push/docs/purge-all', {}).then(function (j) {
          toast('已清空回收站' + (j && j.purged ? '（' + j.purged + ' 篇）' : ''));
          render();
        }).catch(function (e) {
          purgeAll.disabled = false;
          toast('清空失败：' + (e.message || e));
        });
      });
    });

    render();
  }

  function phRenderChips() {
    var box = q('phDocsChips');
    if (!box) return;
    box.innerHTML = '';
    var counts = {};
    homeData.docs.forEach(function (d) {
      var k = d.category || '';
      counts[k] = (counts[k] || 0) + 1;
    });
    var favCount = homeData.docs.filter(function (d) { return d.favorite; }).length;

    var addChip = function (key, label, n) {
      var b = el('button', 'ph-chip' + (homeState.chip === key ? ' is-on' : ''), label + (n ? ' ' + n : ''));
      b.type = 'button';
      b.addEventListener('click', function () {
        homeState.chip = key;
        phRenderChips();
        phRenderDocs();
      });
      box.appendChild(b);
    };
    addChip('all', '全部', homeData.docs.length);
    phCats().forEach(function (c) { addChip(c.id, c.name, counts[c.id] || 0); });
    var none = counts[''] || 0;
    if (none) addChip('none', '未分类', none);
    if (favCount) addChip('fav', '收藏', favCount);

    var mk = el('button', 'ph-chip ph-chip-add', '＋ 新建分类');
    mk.type = 'button';
    mk.addEventListener('click', openCatManager);
    box.appendChild(mk);
  }

  // 首页卡片缺封面时，用离屏画布渲一次顶部截图，回填到 /api/push/docs/thumb
  var coverState = { busy: false };
  function waitImages(root) {
    var imgs = [].slice.call(root.querySelectorAll('img'));
    return Promise.all(imgs.map(function (im) {
      if (im.complete) return null;
      return new Promise(function (res) {
        im.addEventListener('load', res, { once: true });
        im.addEventListener('error', res, { once: true });
        setTimeout(res, 1500);
      });
    }));
  }

  function backfillCovers(docs) {
    if (coverState.busy) return;
    if (!R || !R.renderPage || !X || !X.thumbDataUrl) return;
    var todo = (docs || []).filter(function (d) {
      if (!d || !d.id || d.hasImage) return false;  // 有图的直接用首图当封面，不必再截图
      return !d.thumb || d.thumbStale;              // 没封面，或旧算法截出来的（可能是白图）
    });
    if (!todo.length) return;
    coverState.busy = true;
    var host = document.createElement('div');
    host.className = 'push-page';
    /* 必须留在正常视口里（透明 + 压到最底层），图表才会真的挂载。
       以前把它摆到 left:-12000px，echarts 不初始化，封面上的图表区域就是一块白。 */
    host.setAttribute('style', 'position:absolute;left:0;top:0;width:1080px;background:#FFFFFF;opacity:0;pointer-events:none;z-index:-1;');
    document.body.appendChild(host);
    var changed = false;
    var i = 0;

    function finish() {
      if (host.parentNode) host.parentNode.removeChild(host);
      coverState.busy = false;
      if (changed) { phRenderRecent(); phRenderDocs(); }
    }

    function next() {
      if (i >= todo.length) { finish(); return; }
      var item = todo[i++];
      pushApi('/api/push/doc?id=' + encodeURIComponent(item.id)).then(function (j) {
        var doc = j && j.doc;
        if (!doc || !doc.floors || !doc.floors.length) return null;
        doc.meta = doc.meta || {};
        if (!doc.meta.styleId) doc.meta.styleId = 'blue-classic';
        R.renderPage(host, doc, { editing: false });
        /* 图表是异步画的，截图前先让它按容器重排一次，再等图和字体，避免封面上半截是白块 */
        try { if (window.PushRender && window.PushRender.resizeCharts) window.PushRender.resizeCharts(); } catch (e) { /* 没有图表就跳过 */ }
        return waitImages(host).then(function () {
          return new Promise(function (res) { setTimeout(res, 560); });
        }).then(function () {
          return X.thumbDataUrl({ page: host });
        })        .then(function (url) {
          if (!url) return null;
          return postJson('/api/push/docs/thumb', { id: item.id, thumb: url }).then(function (r) {
            /* 服务端会把文件落盘并给一个带版本号的地址，别把 dataURL 直接塞回列表 */
            item.thumb = (r && r.thumb) || url;
            item.thumbStale = false;
            changed = true;
          });
        });
      }).catch(function () { /* 单篇失败不影响其它 */ }).then(next, next);
    }
    next();
  }

  function loadHome(quiet) {
    if (!homeBox) return;
    if (homeState.loading) { homeState.pending = true; return; }
    homeState.loading = true;
    if (!quiet) {
      var recentBox = q('phRecent');
      if (recentBox) {
        recentBox.innerHTML = '';
        for (var i = 0; i < 4; i++) recentBox.appendChild(el('div', 'ph-skel ph-skel-row'));
      }
      ['phDocsGrid'].forEach(function (id) {
        var b = q(id);
        if (!b) return;
        b.innerHTML = '';
        for (var j = 0; j < 4; j++) b.appendChild(el('div', 'ph-skel'));
      });
      var listBox = q('phDocsList');
      if (listBox) listBox.innerHTML = '';
    }
    Promise.all([
      pushApi('/api/push/docs').catch(function () { return { list: [] }; }),
      pushApi('/api/push/doc-categories').catch(function () { return { list: [] }; }),
    ]).then(function (res) {
      homeState.loading = false;
      // 加载途中又被要求刷新（比如刚删完），直接弃用这批旧数据重来一次
      if (homeState.pending) { homeState.pending = false; loadHome(quiet); return; }
      homeData.docs = (res[0] && res[0].list) || [];
      homeData.categories = (res[1] && res[1].list) || [];
      // 选中的分类被删掉了就退回「全部」
      if (homeState.chip !== 'all' && homeState.chip !== 'none' && homeState.chip !== 'fav') {
        var alive = homeData.categories.some(function (c) { return c.id === homeState.chip; });
        if (!alive) homeState.chip = 'all';
      }
      phRenderRecent();
      phRenderChips();
      phRenderDocs();
      backfillCovers(homeData.docs);
    });
  }

  function openHomeDoc(id) {
    if (!id) return false;
    openDoc(id, { silent: true });
    return true;
  }

  function showHome(section) {
    viewMode = 'home';
    if (homeBox) homeBox.hidden = false;
    if (editorBox) editorBox.hidden = true;
    loadHome();
    if (section && homeBox) {
      var map = { docs: 'phDocsSec', recent: 'phRecentSec' };
      var target = map[section] ? q(map[section]) : null;
      if (target && target.scrollIntoView) setTimeout(function () { target.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 60);
    } else if (homeBox) {
      homeBox.scrollTop = 0;
    }
  }

  function showEditor() {
    viewMode = 'editor';
    if (homeBox) homeBox.hidden = true;
    if (editorBox) editorBox.hidden = false;
    requestAnimationFrame(function () { fitWidth(); });
  }

  function goHome() {
    var back = function () { showHome(); };
    if (dirty && docId) { save(false).then(back); return; }
    back();
  }

  function bindHome() {
    if (!homeBox) return;
    var search = q('phSearch');
    if (search) {
      search.addEventListener('input', function () {
        homeState.q = search.value || '';
        phRenderChips();
        phRenderRecent();
        phRenderDocs();
      });
      search.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        search.value = '';
        homeState.q = '';
        phRenderChips();
        phRenderRecent();
        phRenderDocs();
        search.blur();
      });
    }
    var nb = q('phNewBlank');
    if (nb) nb.addEventListener('click', openNewDoc);
    var trash = q('phTrashBtn');
    if (trash) trash.addEventListener('click', openTrash);
    var catManage = q('phCatManage');
    if (catManage) catManage.addEventListener('click', openCatManager);
    var recentAll = q('phRecentAll');
    if (recentAll) recentAll.addEventListener('click', function () {
      var target = q('phDocsSec');
      if (target && target.scrollIntoView) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    var viewBox = q('phViewSeg');
    if (viewBox) {
      viewBox.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-view]');
        if (!b) return;
        homeState.view = b.getAttribute('data-view') === 'list' ? 'list' : 'grid';
        Array.prototype.forEach.call(viewBox.querySelectorAll('button'), function (x) {
          x.classList.toggle('is-on', x === b);
        });
        phRenderDocs();
      });
    }
    var sortBox = q('phDocsSort');
    if (sortBox) {
      sortBox.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-sort]');
        if (!b) return;
        homeState.sort = b.getAttribute('data-sort') || 'recent';
        Array.prototype.forEach.call(sortBox.querySelectorAll('button'), function (x) {
          x.classList.toggle('is-on', x === b);
        });
        phRenderDocs();
      });
    }
    var back = q('pushBackHome');
    if (back) back.addEventListener('click', goHome);
  }

  function createNewDoc(silent, name) {
    var make = function () {
      var doc = blankDoc();
      postJson('/api/push/docs/create', { name: String(name || '').trim().slice(0, 60) || '未命名长图', doc: doc, by: userLabel() }).then(function (j) {
        openDoc(j.id, { silent: !!silent });
      }).catch(function (e) { toast('新建失败：' + (e.message || e)); });
    };
    if (dirty && docId) { save(false).then(make); return; }
    make();
  }

  /* 侧栏模块 / 长图生产入口：直接给一篇空白长图并进编辑器，不停在工作台列表 */
  function produceBlank() {
    if (!PUSH.loaded) {
      try { load(); } catch (e) { /* 容器还没挂好就等下一拍 */ }
      if (!PUSH.loaded) { setTimeout(produceBlank, 80); return; }
    }
    createNewDoc(true, phDefaultDocName());
  }

  function phDefaultDocName() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return '未命名长图 ' + (d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  // 新建前先起名，避免工作台里堆一堆「未命名长图」
  function askDocName() {
    return new Promise(function (resolve) {
      var d = makeDialog('新建长图', '起个名字，方便以后在工作台里找');
      var input = el('input', 'ph-name-input');
      input.type = 'text';
      input.maxLength = 60;
      input.value = phDefaultDocName();
      input.placeholder = '长图名称';
      d.body(input);
      var foot = el('div', 'ph-cat-foot');
      var ok = el('button', 'push-btn primary', '创建并打开');
      var cancel = el('button', 'push-btn', '取消');
      ok.type = cancel.type = 'button';
      foot.appendChild(ok); foot.appendChild(cancel);
      d.body(foot);
      var done = function (v) {
        try { d.close(); } catch (e) { /* 忽略 */ }
        resolve(v);
      };
      ok.addEventListener('click', function () {
        done(String(input.value || '').trim().slice(0, 60) || phDefaultDocName());
      });
      cancel.addEventListener('click', function () { done(null); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
      });
      setTimeout(function () {
        try { input.focus(); input.select(); } catch (e) { /* 忽略 */ }
      }, 30);
    });
  }

  function openNewDoc() {
    askDocName().then(function (name) {
      if (name == null) return;
      createNewDoc(false, name);
    });
  }

  function openDocVersions(id) {
    var d = makeDialog('历史版本', '每次手动保存会留一份，最多 20 份');
    var tools = el('div', 'ptl-tools');
    var snap = el('button', 'psb-btn is-primary', '现在存一份版本');
    snap.type = 'button';
    tools.appendChild(snap);
    tools.appendChild(el('span', 'ptl-tools-tip', '版本只存在本机，恢复前建议先存一份当前状态'));
    d.body(tools);
    var list = el('div', 'psb-list');
    d.body(list);

    function load() {
      list.innerHTML = '';
      list.appendChild(el('div', 'psb-empty', '读取版本…'));
      pushApi('/api/push/docs/versions?id=' + encodeURIComponent(id)).then(function (j) {
        var items = (j && j.list) || [];
        list.innerHTML = '';
        if (!items.length) {
          list.appendChild(el('div', 'psb-empty', '还没有历史版本。点上面「现在存一份版本」即可。'));
          return;
        }
        items.forEach(function (v) {
          var row = el('div', 'ptl-card push-ver-card');
          var main = el('div', 'ptl-main');
          main.appendChild(el('b', null, (v.name || '版本') + ' · ' + (v.at || '')));
          main.appendChild(el('div', 'ptl-meta', (v.floors || 0) + ' 层' + (v.by ? ' · ' + v.by : '')));
          var acts = el('div', 'ptl-acts');
          var restore = el('button', 'psb-btn is-primary', '恢复');
          restore.type = 'button';
          acts.appendChild(restore);
          main.appendChild(acts);
          row.appendChild(main);
          list.appendChild(row);
          restore.addEventListener('click', function () {
            if (!window.confirm('恢复到 ' + v.at + '？当前内容会被替换（可以用 Ctrl+Z 撤回一次）。')) return;
            pushApi('/api/push/docs/version?id=' + encodeURIComponent(id) + '&at=' + encodeURIComponent(v.at)).then(function (r) {
              var ver = r.version;
              var apply = function () {
                lastSavedDoc = clone(E.getDoc());
                E.replaceDoc(clone(ver.doc));
                dirty = true;
                d.close();
                save(true);
                setStatus('已恢复到 ' + v.at, 'warn');
              };
              if (id !== docId) openDoc(id).then(function (ok) { if (ok) apply(); });
              else apply();
            }).catch(function (e) { toast('恢复失败：' + (e.message || e)); });
          });
        });
      }).catch(function (e) {
        list.innerHTML = '';
        list.appendChild(el('div', 'psb-empty', '读取失败：' + (e.message || e)));
      });
    }

    snap.addEventListener('click', function () {
      snap.disabled = true;
      postJson('/api/push/docs/version', { id: id, name: docName, by: userLabel() }).then(function () {
        snap.disabled = false;
        toast('已存一份版本');
        load();
      }).catch(function (e) { snap.disabled = false; toast('存版本失败：' + (e.message || e)); });
    });
    load();
  }

  function duplicateCurrentFloor() {
    var fid = E.state && E.state.selFloor;
    if (!fid) { toast('先在左侧选中一个楼层'); return; }
    if (E.duplicateFloor) E.duplicateFloor(fid);
    afterChange(true);
  }

  /* ---------------------------- 导出对话框 ---------------------------- */

  function openExportDialog() {
    var doc = E.getDoc();
    if (!doc || !doc.floors || !doc.floors.length) { toast('画布还是空的'); return; }
    var d = makeDialog('导出长图', '可选格式、倍率、楼层范围与水印');
    var wrap = el('div', 'push-ex-form');
    function field(label, node) {
      var row = el('div', 'cv-field-row');
      var l = el('label', null, label);
      row.appendChild(l);
      row.appendChild(node);
      return row;
    }
    var fmt = document.createElement('select');
    [['png', 'PNG（透明支持）'], ['jpeg', 'JPG（体积小）'], ['webp', 'WebP'], ['pdf', 'PDF（整张单页）']].forEach(function (p) {
      var o = document.createElement('option');
      o.value = p[0]; o.textContent = p[1];
      fmt.appendChild(o);
    });
    var size = document.createElement('select');
    [['1080', '1x · 1080px'], ['2160', '2x · 2160px'], ['3240', '3x · 3240px']].forEach(function (p) {
      var o = document.createElement('option');
      o.value = p[0]; o.textContent = p[1];
      if (p[0] === '2160') o.selected = true;
      size.appendChild(o);
    });
    var wm = document.createElement('input');
    wm.type = 'text';
    wm.placeholder = '不填则不加水印，例如：博道基金 · 内部资料';
    wm.maxLength = 40;
    wrap.appendChild(field('格式', fmt));
    wrap.appendChild(field('倍率', size));
    wrap.appendChild(field('水印', wm));
    d.body(wrap);

    var foot = el('div', 'ptl-tools');
    var go = el('button', 'psb-btn is-primary', '开始导出');
    go.type = 'button';
    foot.appendChild(go);
    d.body(foot);

    go.addEventListener('click', function () {
      if (busy) return;
      var format = fmt.value;
      busy = true;
      go.disabled = true;
      setStatus('导出中…', '');
      var runner = format === 'pdf' ? X.exportPDF : X.exportPNG;
      runner({
        page: page,
        doc: doc,
        format: format === 'pdf' ? 'png' : format,
        outputW: Number(size.value) || 2160,
        floorIds: null,
        watermark: wm.value.trim(),
        onProgress: function (msg, pct) { setStatus(msg + (pct != null ? ' ' + pct + '%' : ''), ''); }
      }).then(function (r) {
        busy = false; go.disabled = false;
        X.saveBlob(r.blob, r.filename);
        setStatus('已导出 ' + nowLabel(), 'ok');
        toast('已导出 ' + (r.format || format).toUpperCase() + '：' + r.width + ' × ' + r.height);
        d.close();
      }).catch(function (e) {
        busy = false; go.disabled = false;
        setStatus('导出失败', 'err');
        toast('导出失败：' + (e.message || e));
        if (E.render) E.render();
      });
    });
  }

  /* 一键直出：全部楼层 → 单张长图（PNG / 2160px / 无水印） */
  function exportAllOneShot() {
    var doc = E.getDoc();
    if (!doc || !doc.floors || !doc.floors.length) { toast('画布还是空的'); return; }
    if (busy) return;
    busy = true;
    var btn = q('pushExportAll');
    if (btn) btn.disabled = true;
    setStatus('导出中…', '');
    X.exportPNG({
      page: page,
      doc: doc,
      format: 'png',
      outputW: 2160,
      floorIds: null,
      watermark: '',
      onProgress: function (msg, pct) { setStatus(msg + (pct != null ? ' ' + pct + '%' : ''), ''); }
    }).then(function (r) {
      busy = false;
      if (btn) btn.disabled = false;
      X.saveBlob(r.blob, r.filename);
      setStatus('已导出 ' + nowLabel(), 'ok');
      toast('已导出长图：' + r.width + ' × ' + r.height);
    }).catch(function (e) {
      busy = false;
      if (btn) btn.disabled = false;
      setStatus('导出失败', 'err');
      toast('导出失败：' + (e.message || e));
      if (E.render) E.render();
    });
  }

  /* ---------------------------- Wind 数据更新 ---------------------------- */

  function openWindRefresh() {
    if (!docId) { toast('先把画布保存成一篇长图'); return; }
    if (busy) return;
    if (dirty) {
      save(false).then(fetchWindPreview);
    } else {
      fetchWindPreview();
    }
  }

  function fetchWindPreview() {
    busy = true;
    setStatus('正在取 Wind 数据…', '');
    pushApi('/api/push/wind?id=' + encodeURIComponent(docId)).then(function (j) {
      busy = false;
      setStatus('数据已取回', 'ok');
      showWindDialog(j);
    }).catch(function (e) {
      busy = false;
      setStatus('取数失败', 'err');
      toast('取数失败：' + (e.message || e));
    });
  }

  function showWindDialog(r) {
    var d = makeDialog('更新数据', '数据截至 ' + (r.asOfDot || r.asOf || '—'));
    var s = r.summary || {};
    var changed = s.changed || 0;
    var hint = el('div', 'psb-hint',
      '整篇长图共 ' + (s.floors || 0) + ' 层，其中 ' + (s.boundFloors || 0) + ' 层接了 Wind / 公式绑定（字段 ' +
      (s.bindFields || 0) + ' 处、整表 ' + (s.tableBinds || 0) + ' 处），本次共识别 ' + changed +
      ' 处需要更新。应用后按各自绑定规则写回画布、标出改动，并给没有来源行的楼层补一条口径脚注。');
    d.body(hint);
    var failed = (s.bindFailed || 0) + (s.tableFailed || 0);
    if (failed) {
      d.body(el('div', 'psb-hint',
        '有 ' + failed + ' 处绑定这次没取到数，已保留原值；可稍后重试或检查对应绑定。'));
    }
    var list = el('div', 'psb-list push-wind-list');
    (r.floors || []).forEach(function (f) {
      if (!f.changes || !f.changes.length) return;
      var card = el('div', 'ptl-card push-wind-card');
      var main = el('div', 'ptl-main');
      var curDoc = E.getDoc() || {};
      var idx = -1;
      (curDoc.floors || []).forEach(function (x, i) { if (x.id === f.fid) idx = i; });
      main.appendChild(el('b', null, '第 ' + (idx >= 0 ? idx + 1 : '?') + ' 层 · ' + (f.name || f.preset)));
      f.changes.forEach(function (c) {
        var line = el('div', 'push-wind-change');
        line.appendChild(el('span', 'push-wind-label', c.label || '数据'));
        line.appendChild(el('span', 'push-wind-before', String(c.before == null ? '' : c.before)));
        line.appendChild(el('span', 'push-wind-arrow', '→'));
        line.appendChild(el('span', 'push-wind-after', String(c.after == null ? '' : c.after)));
        main.appendChild(line);
      });
      card.appendChild(main);
      list.appendChild(card);
    });
    if (!changed) list.appendChild(el('div', 'psb-empty', '没有可更新的数据，当前内容已是最新。'));
    d.body(list);

    var foot = el('div', 'ptl-tools');
    var apply = el('button', 'psb-btn is-primary', '应用并保存');
    apply.type = 'button';
    apply.disabled = !changed;
    foot.appendChild(apply);
    d.body(foot);

    apply.addEventListener('click', function () {
      apply.disabled = true;
      setStatus('正在写回数据…', '');
      postJson('/api/push/wind', { id: docId, token: clientToken(), by: userLabel() }).then(function (out) {
        var doc = out.doc;
        var serverDoc = clone(doc);
        var added = ensureWindFootnotes(doc, out);
        E.replaceDoc(doc);
        revision = Number(out.revision) || revision;
        // 服务端已保存 Wind 数字；脚注是本地补的，留成待保存差异再自动补一次
        lastSavedDoc = serverDoc;
        dirty = added > 0;
        setStatus('数据已更新 ' + nowLabel(), 'ok');
        toast('已更新 ' + ((out.summary && out.summary.changed) || 0) + ' 处数据' +
          (((out.summary && out.summary.changedFloors) || 0) ? '（' + out.summary.changedFloors + ' 层）' : '') +
          (added ? '，并补了 ' + added + ' 条口径脚注' : ''));
        d.close();
        if (added) save(false);
      }).catch(function (e) {
        apply.disabled = false;
        setStatus('写回失败', 'err');
        toast('写回失败：' + (e.message || e));
      });
    });
  }

  function ensureWindFootnotes(doc, r) {
    var asOf = r.asOfDot || r.asOf || '';
    var added = 0;
    (r.floors || []).forEach(function (info) {
      if (info.mode !== 'wind' || !info.changes || !info.changes.length) return;
      var floor = null;
      (doc.floors || []).forEach(function (f) { if (f.id === info.fid) floor = f; });
      if (!floor) return;
      floor.blocks = floor.blocks || [];
      var has = floor.blocks.some(function (b) { return b && b.tpl === 'source-s'; });
      if (has) return;
      try {
        floor.blocks.push(T.makeBlock('source-s', 100, { text: '数据来源：Wind，数据截至 ' + asOf + '。' }));
        added += 1;
      } catch (e) { /* 组件创建失败不影响其它楼层 */ }
    });
    return added;
  }

  /* ------------------- 选中楼层存进组件库（单层 / 多层） ------------------- */

  function saveFloorsToLib() {
    var doc = E.getDoc();
    if (!doc || !doc.floors || !doc.floors.length) { toast('画布还是空的'); return; }
    var ids = E.getSelectedFloorIds ? E.getSelectedFloorIds() : [];
    if (!ids.length) {
      var fid = currentFloorId() || hoverFloorId() || doc.floors[doc.floors.length - 1].id;
      ids = [fid];
    }
    var picked = doc.floors.filter(function (f) { return ids.indexOf(f.id) >= 0; });
    if (!picked.length) { toast('先选中一个楼层'); return; }
    var multi = picked.length > 1;
    var defName = multi ? ('多层版式 · ' + picked.length + ' 层') : ((picked[0] && picked[0].name) || '整层版式');

    var d = makeDialog('存为组件', multi ? ('已选 ' + picked.length + ' 层，插入时一次还原') : '保存这一层，下次直接复用');
    var box = el('div', 'ph-cat-list');
    var input = el('input', 'ph-cat-name');
    input.type = 'text';
    input.maxLength = 60;
    input.value = defName;
    input.placeholder = '组件名称';
    box.appendChild(input);
    box.appendChild(el('div', 'psb-tip', multi
      ? '存入组件库「多层版式」，插入时按当前顺序一次还原这些楼层。'
      : '存入组件库「整层版式」，插入时还原这一层的全部组件。'));
    d.body(box);

    var foot = el('div', 'ph-cat-foot');
    var cancel = el('button', 'push-btn', '取消');
    var save = el('button', 'push-btn primary', '保存到组件库');
    cancel.type = save.type = 'button';
    foot.appendChild(save);
    foot.appendChild(cancel);
    d.body(foot);

    setTimeout(function () { try { input.focus(); input.select(); } catch (e) { /* 忽略 */ } }, 30);

    function submit() {
      var clean = String(input.value || '').trim();
      if (!clean) { toast('给组件起个名字'); return; }
      save.disabled = true;
      var body = {
        kind: 'floor',
        name: clean,
        group: '',
        preset: picked[0].preset || '',
        shell: picked[0].tpl || 'floor-card',
        blocks: picked[0].blocks || [],
        tags: multi ? ['推产品', '多层'] : ['推产品', '整层'],
        source: 'push',
      };
      if (multi) {
        body.floors = picked.map(function (f) {
          return { shell: f.tpl || 'floor-card', preset: f.preset || '', name: f.name || '', blocks: f.blocks || [] };
        });
      }
      postJson('/api/complib', body).then(function () {
        d.close();
        toast(multi
          ? ('已存进组件库「多层版式」（' + picked.length + ' 层），下次一次插入')
          : '已存进组件库「整层版式」，下次可直接插入');
        scheduleFetchComponents();
      }).catch(function (e) {
        save.disabled = false;
        toast('存组件失败：' + (e.message || e));
      });
    }

    save.addEventListener('click', submit);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
    });
    cancel.addEventListener('click', function () { d.close(); });
    d.onClose = function () { };
  }

  /* 兼容旧命令 / 菜单 id */
  var saveFloorToLib = saveFloorsToLib;

  /* 推产品右侧组件库 = 全局组件库的同一份数据：这里直接调用它的新建 / 管理能力 */
  function openCompLibNew() {
    if (!window.CompLib || !window.CompLib.EDITOR) { toast('组件库模块还没加载好'); return; }
    window.CompLib.EDITOR.openBlank();
  }

  function openCompLibManage() {
    if (!window.CompLib) { toast('组件库模块还没加载好'); return; }
    if (window.switchSystem) window.switchSystem('assets');
    window.CompLib.open();
  }


  function exportPng() {
    if (busy) return;
    var doc = E.getDoc();
    if (!doc || !doc.floors || !doc.floors.length) { toast('画布还是空的'); return; }
    busy = true;
    setStatus('导出中…', '');
    X.downloadPNG({
      page: page,
      doc: doc,
      onProgress: function (msg, pct) {
        setStatus(msg + (pct != null ? ' ' + pct + '%' : ''), '');
      }
    }).then(function (r) {
      busy = false;
      setStatus('已导出 ' + nowLabel(), 'ok');
      toast('已导出 PNG：' + r.width + ' × ' + r.height);
    }).catch(function (e) {
      busy = false;
      setStatus('导出失败', 'err');
      toast('导出失败：' + (e.message || e));
      if (window.PushEditor) E.render();
    });
  }

  /* ---------------------------- 导出 Word（楼层截图） ---------------------------- */

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      a.remove();
      URL.revokeObjectURL(url);
    }, 2000);
  }

  /* Word 导出规则：
     - 按楼层顺序直接导出，不再写「热点楼层 / 第几楼层」这类小标题；
     - 只有标题、正文、数据来源、引用、列表这类「文段型」组件导出为真实文字；
     - 其余一律算非文本组件（表格、数据卡、圆形指标、图表、图片等），整块渲染成图片按原位置插入。 */
  var WORD_TEXT_TPL = {
    'heading-xl': 1, 'heading-l': 1,
    'text-body': 1, 'style-text': 1,
    'source-s': 1,
    'insight-quote': 1, 'quote-hero': 1,
    'bullet-list': 1, 'icon-list': 1, 'insight-list': 1,
    'steps-flow': 1, 'timeline-v': 1, 'timeline-cards': 1, 'pyramid-3': 1
  };
  var WORD_SKIP_TPL = { divider: 1, spacer: 1, 'free-canvas': 1 };

  function wordNeedShot(block) {
    if (!block) return false;
    var tpl = String(block.tpl || '');
    if (WORD_SKIP_TPL[tpl]) return false;
    if (tpl === 'image-slot' && !(block.content && block.content.src)) return false;
    return !WORD_TEXT_TPL[tpl];
  }

  function exportWord() {
    if (busy) return;
    var doc = E.getDoc();
    if (!doc || !doc.floors || !doc.floors.length) { toast('画布还是空的'); return; }
    busy = true;
    /* 文件名必须跟当前长图名称一致，不再用模板里的产品名 */
    var product = String(docName || '').trim() || '未命名长图';

    var comps = {};
    (T.components || []).forEach(function (c) { if (c && c.key) comps[c.key] = c; });
    /* 所有楼层（含首层）一律按组件切分：文段型组件导出为真实文字，
       其余非文本组件各自渲染成一张图，不再整层截成一张大图 */
    var shotIds = [];
    doc.floors.forEach(function (f) {
      (f.blocks || []).forEach(function (b) {
        if (wordNeedShot(b)) shotIds.push(b.id);
      });
    });

    setStatus(shotIds.length ? '正在渲染图表与图片…' : '正在整理文案…', '');
    X.exportBlocks({
      page: page,
      doc: doc,
      ids: shotIds,
      onProgress: function (msg, pct) {
        setStatus(msg + (pct != null ? ' ' + pct + '%' : ''), '');
      }
    }).then(function (blockImages) {
      setStatus('正在生成 Word…', '');
      return fetch(API + '/export/docx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'mixed',
          doc: doc,
          comps: comps,
          blockImages: blockImages || {},
          head: { title: product, sub: '导出时间：' + new Date().toLocaleString('zh-CN') },
          filename: product
        })
      });
    }).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j.error || ('HTTP ' + r.status));
        });
      }
      return r.blob();
    }).then(function (blob) {
      busy = false;
      downloadBlob(blob, product + '.docx');
      setStatus('已导出 Word ' + nowLabel(), 'ok');
      toast('已导出 Word（按楼层顺序输出）');
    }).catch(function (e) {
      busy = false;
      setStatus('导出失败', 'err');
      toast('导出 Word 失败：' + (e.message || e));
    });
  }

  /* ---------------------------- 事件 ---------------------------- */

  /* ---------------------------- 风格 ---------------------------- */

  function styleName(key) {
    var list = T.styles || [];
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i].name;
    return '灰稿';
  }

  function syncStyleSel() {
    var sel = q('pushStyle');
    if (!sel) return;
    var doc = E.getDoc();
    var cur = (doc && doc.meta && doc.meta.styleId) || 'none';
    if (sel.value !== cur) sel.value = cur;
  }

  /* 风格里带了复刻头图：把头图楼层的图换成它，并标记为「整张成品图」收起文字层。
     只动头图楼层，其他楼层与组件一律不碰。返回是否真的换了。 */
  function applySkinHero(url) {
    var doc = E.getDoc();
    if (!doc || !url) return false;
    var floors = doc.floors || [];
    var hero = null;
    for (var i = 0; i < floors.length; i++) {
      if (floors[i] && floors[i].type === 'hero') { hero = floors[i]; break; }
    }
    if (!hero) return false;
    if (hero.heroimg === url && hero.heroFull === true) return true;
    hero.heroimg = url;
    hero.heroFull = true;
    hero.heromask = false;
    return true;
  }

  function styleHeroOf(key) {
    var list = T.styles || [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (s.key !== key) continue;
      var rp = s.replica;
      if (rp && Number(rp.v) >= 3 && rp.hero && rp.hero.assetUrl) return rp.hero.assetUrl;
      return '';
    }
    return '';
  }

  /* 把风格上保存的文字样式（style.typo）套到当前文稿命中的基础文字组件上。
     只覆盖 typo 里显式设置的键，保留 block 其它字段（parts/runs/span 等）；不增删楼层。
     对齐/行距规则与 render.js 的 paraResolved 一致：
     组件自身有 align / lh 字段时写 content，否则写 block.style。 */
  function applyStyleTypo(style, doc) {
    var typo = style && style.typo;
    if (!typo || typeof typo !== 'object' || !doc) return false;
    var floors = Array.isArray(doc.floors) ? doc.floors : [];
    var changed = false;
    var AL_RE = /^(left|center|right|justify)$/;
    function numClamp(v, f) {
      var n = Number(v);
      if (!isFinite(n)) return null;
      if (f && f.min != null) n = Math.max(Number(f.min), n);
      if (f && f.max != null) n = Math.min(Number(f.max), n);
      return n;
    }
    floors.forEach(function (fl) {
      var blocks = fl && Array.isArray(fl.blocks) ? fl.blocks : [];
      blocks.forEach(function (blk) {
        if (!blk || !blk.tpl) return;
        var rule = typo[blk.tpl];
        if (!rule || typeof rule !== 'object') return;
        var comp = T.compMap[blk.tpl] || null;
        var fields = (comp && comp.fields) || [];
        var fmap = {};
        fields.forEach(function (f) { if (f && f.k) fmap[f.k] = f; });
        var hasAlignF = !!(fmap.align && fmap.align.type === 'align');
        var hasLhF = !!fmap.lh;
        var rc = rule.content && typeof rule.content === 'object' ? rule.content : {};
        var rp = rule.para && typeof rule.para === 'object' ? rule.para : {};
        var pc = {}, ps = {};
        ['size', 'weight', 'color', 'accent'].forEach(function (k) {
          var f = fmap[k];
          var v = rc[k];
          if (!f || v == null || v === '') return;
          if (f.type === 'color') {
            var hx = String(v).trim();
            if (!/^#[0-9a-fA-F]{3,8}$/.test(hx)) return;
            pc[k] = hx;
          } else if (f.type === 'select') {
            var ok = (f.options || []).some(function (o) { return String(o.v) === String(v); });
            if (!ok) return;
            pc[k] = String(v);
          } else {
            var n = numClamp(v, f);
            if (n != null) pc[k] = n;
          }
        });
        /* 行距：content.lh 优先，其次 para.line；组件有 lh 字段写 content，否则写 style.line */
        var lhN = null;
        if (rc.lh != null && rc.lh !== '' && isFinite(Number(rc.lh)) && Number(rc.lh) > 0) lhN = Number(rc.lh);
        else if (rp.line != null && rp.line !== '' && isFinite(Number(rp.line)) && Number(rp.line) > 0) lhN = Number(rp.line);
        if (lhN != null) {
          var lhC = numClamp(lhN, fmap.lh);
          if (lhC != null && lhC > 0) {
            if (hasLhF) pc.lh = lhC;
            else ps.line = lhC;
          }
        }
        /* 对齐：content.align 优先，其次 para.align；组件有 align 字段写 content，否则写 style.align */
        var al = AL_RE.test(String(rc.align || '')) ? String(rc.align)
          : (AL_RE.test(String(rp.align || '')) ? String(rp.align) : '');
        if (al) {
          if (hasAlignF) pc.align = al;
          else ps.align = al;
        }
        ['mt', 'mb', 'indent', 'pl', 'hind', 'ls'].forEach(function (k) {
          var v = rp[k];
          if (v == null || v === '') return;
          var n = Number(v);
          if (isFinite(n)) ps[k] = n;
        });
        if (Object.keys(pc).length) {
          blk.content = blk.content && typeof blk.content === 'object' ? blk.content : {};
          Object.keys(pc).forEach(function (k) {
            if (blk.content[k] !== pc[k]) { blk.content[k] = pc[k]; changed = true; }
          });
        }
        if (Object.keys(ps).length) {
          blk.style = blk.style && typeof blk.style === 'object' ? blk.style : {};
          Object.keys(ps).forEach(function (k) {
            if (blk.style[k] !== ps[k]) { blk.style[k] = ps[k]; changed = true; }
          });
        }
      });
    });
    return changed;
  }

  function styleTypoOf(key) {
    var list = T.styles || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].key === key) return list[i];
    }
    return null;
  }

  function setStyle(key) {
    var doc = E.getDoc();
    if (!doc) return false;
    doc.meta = doc.meta || {};
    doc.meta.styleId = key || 'none';
    /* 只换壳，不碰头图：头图楼层始终保持灰稿样式。
       需要风格化头图时，用户点开头图的 AI 面板，勾选「用当前风格的头图作参考图」再生成。 */
    /* 风格里存了文字样式（style.typo）时，顺手套到命中的文字组件上；没有则保持灰稿原样 */
    applyStyleTypo(styleTypoOf(key), doc);
    E.render();
    afterChange(true);
    syncStyleSel();
    /* 没手调过背景时，色块要跟着新风格的默认底色走 */
    requestAnimationFrame(function () { syncBgUi(); });
    return true;
  }

  /* ---------------------------- 整幅背景色 ---------------------------- */

  function bgHex(v) {
    var s = String(v || '').trim();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
    }
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    return '';
  }

  /* 色块没手调过时，回读画布实际背景，保证显示的是当前风格真实底色 */
  function syncBgUi() {
    var inp = q('pushBgColor');
    if (!inp) return;
    var doc = E.getDoc();
    var set = bgHex(doc && doc.meta && doc.meta.canvasBg);
    if (set) { inp.value = set; return; }
    var node = document.querySelector('.push-page');
    var bg = node ? getComputedStyle(node).backgroundColor : '';
    var m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(bg);
    if (!m) { inp.value = '#FFFFFF'; return; }
    var hex = '#' + [1, 2, 3].map(function (i) {
      var h = Number(m[i]).toString(16);
      return h.length < 2 ? '0' + h : h;
    }).join('');
    inp.value = hex.toUpperCase();
  }

  /* commit=false 只实时刷画布；commit=true 才落一步撤销并触发保存 */
  function applyCanvasBg(value, commit) {
    var doc = E.getDoc();
    if (!doc) return;
    doc.meta = doc.meta || {};
    var c = bgHex(value);
    if (c) doc.meta.canvasBg = c;
    else delete doc.meta.canvasBg;
    E.render();
    if (commit) afterChange(true);
  }

  function bindCanvasBg() {
    var inp = q('pushBgColor');
    if (!inp) return;
    if (inp.__psBgBound) return;
    inp.__psBgBound = true;
    var timer = 0;
    inp.addEventListener('input', function () {
      clearTimeout(timer);
      var v = inp.value;
      timer = setTimeout(function () { applyCanvasBg(v, false); }, 120);
    });
    inp.addEventListener('change', function () {
      clearTimeout(timer);
      applyCanvasBg(inp.value, true);
    });
    var pick = q('pushBgPick');
    if (pick) pick.addEventListener('click', function () {
      /* 系统吸管：Chromium 自带，可从屏幕任意位置取色 */
      if (!window.EyeDropper) { toast('当前环境不支持吸管，请点色块用调色板里的取色器'); return; }
      try {
        new window.EyeDropper().open().then(function (r) {
          var c = bgHex(r && r.sRGBHex);
          if (!c) return;
          var box = q('pushBgColor');
          if (box) box.value = c;
          applyCanvasBg(c, true);
        }).catch(function () { /* 用户取消取色 */ });
      } catch (e) {
        toast('吸管打开失败，请点色块用调色板里的取色器');
      }
    });
    var reset = q('pushBgReset');
    if (reset) reset.addEventListener('click', function () {
      applyCanvasBg('', true);
      requestAnimationFrame(function () { syncBgUi(); });
      toast('已恢复当前风格的默认背景');
    });
    requestAnimationFrame(function () { syncBgUi(); });
  }

  function fillStyleOptions() {
    var sel = q('pushStyle');
    if (!sel) return;
    sel.innerHTML = '';
    (T.styles || []).forEach(function (s) {
      var o = document.createElement('option');
      o.value = s.key;
      o.textContent = s.name;
      o.title = s.desc || '';
      sel.appendChild(o);
    });
    var none = document.createElement('option');
    none.value = 'none';
    none.textContent = '灰稿（不套风格）';
    sel.appendChild(none);
    syncStyleSel();
  }

  function bindStyle() {
    var sel = q('pushStyle');
    if (!sel) return;
    fillStyleOptions();
    if (sel.__psStyleBound) return;
    sel.__psStyleBound = true;
    sel.addEventListener('change', function () {
      setStyle(sel.value);
      toast('已套用风格：' + styleName(sel.value));
    });
  }

  /* 风格库改了自定义风格后，重新拉一遍并刷新下拉，不动当前文档 */
  function reloadStyles() {
    if (!T.loadStyles) return;
    T.loadStyles(function () {
      fillStyleOptions();
    }, true);
  }

  /* ---------------------------- 命令面板（Ctrl+K） ---------------------------- */

  var cmdkBox = null, cmdkInput = null, cmdkList = null, cmdkOpened = false, cmdkSel = 0, cmdkShown = [];

  function commandList() {
    return [
      { id: 'save', title: '保存当前长图', hint: 'Ctrl+S', run: function () { save(true); } },
      { id: 'undo', title: '撤销', hint: 'Ctrl+Z', run: function () { if (!E.undo()) toast('没有可撤销的操作'); } },
      { id: 'redo', title: '重做', hint: 'Ctrl+Shift+Z', run: function () { if (!E.redo()) toast('没有可重做的操作'); } },
      { id: 'newdoc', title: '新建一篇长图', run: openNewDoc },
      { id: 'export', title: '导出图片 / PDF', run: openExportDialog },
      { id: 'exportdocx', title: '导出 Word', run: exportWord },
      { id: 'savefloor', title: '把选中楼层存进组件库（整层 / 多层）', run: saveFloorsToLib },
      { id: 'newcomp', title: '组件库：新建组件', run: openCompLibNew },
      { id: 'openlib', title: '组件库：打开管理面板', run: openCompLibManage },
      { id: 'dupfloor', title: '复制当前楼层', hint: 'Ctrl+D', run: duplicateCurrentFloor },
      { id: 'addfloor', title: '新增空白楼层', run: function () { E.addFloor('blank'); afterChange(true); } },
      { id: 'wind', title: '按 Wind 最新数据更新', run: openWindRefresh },
      { id: 'trash', title: '打开回收站', run: openTrash },
      { id: 'zoompage', title: '缩放：整页', run: fitPage },
      { id: 'zoomwidth', title: '缩放：适应宽度', run: fitWidth },
      { id: 'zoomfull', title: '缩放：回到 100%', run: zoomFull },
      { id: 'panetree', title: '切到「图层」面板', run: function () { setLeftPane('tree'); } },
      { id: 'paneprops', title: '切到「属性」面板', run: function () { setLeftPane('props'); } },
      { id: 'paneai', title: '切到「AI」面板', run: function () { setLeftPane('ai'); } },
      { id: 'libsaved', title: '素材库：组件', run: function () { setLibPane('lib'); } },
      { id: 'back', title: '返回长图工作台', run: function () { var b = q('pushBackHome'); if (b) b.click(); } }
    ];
  }

  function cmdkMatch(cmd, kw) {
    if (!kw) return true;
    var hay = (cmd.title + ' ' + (cmd.hint || '')).toLowerCase();
    var parts = kw.toLowerCase().split(/\s+/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && hay.indexOf(parts[i]) < 0) return false;
    }
    return true;
  }

  function cmdkPaint() {
    var kw = cmdkInput.value.trim();
    cmdkShown = commandList().filter(function (c) { return cmdkMatch(c, kw); });
    if (cmdkSel > cmdkShown.length - 1) cmdkSel = Math.max(0, cmdkShown.length - 1);
    cmdkList.innerHTML = '';
    if (!cmdkShown.length) {
      var empty = document.createElement('div');
      empty.className = 'ps-cmdk-empty';
      empty.textContent = '没有匹配的命令';
      cmdkList.appendChild(empty);
      return;
    }
    cmdkShown.forEach(function (c, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ps-cmdk-item' + (i === cmdkSel ? ' is-on' : '');
      b.innerHTML = '<span>' + c.title + '</span>' + (c.hint ? '<kbd>' + c.hint + '</kbd>' : '');
      b.addEventListener('mousedown', function (ev) { ev.preventDefault(); cmdkRun(i); });
      cmdkList.appendChild(b);
    });
  }

  function cmdkRun(i) {
    var c = cmdkShown[i];
    if (!c) return;
    cmdkClose();
    try { c.run(); } catch (err) { console.error('[push/cmdk]', err); }
  }

  function cmdkOpen() {
    if (!cmdkBox) return;
    cmdkOpened = true;
    cmdkBox.hidden = false;
    cmdkInput.value = '';
    cmdkSel = 0;
    cmdkPaint();
    requestAnimationFrame(function () { cmdkInput.focus(); });
  }

  function cmdkClose() {
    cmdkOpened = false;
    if (cmdkBox) cmdkBox.hidden = true;
  }

  function cmdkToggle() {
    if (cmdkOpened) cmdkClose();
    else cmdkOpen();
  }

  function bindCommandPalette() {
    cmdkBox = q('pushCmdk');
    cmdkInput = q('pushCmdkInput');
    cmdkList = q('pushCmdkList');
    if (!cmdkBox || !cmdkInput || !cmdkList) return;
    cmdkInput.addEventListener('input', function () { cmdkSel = 0; cmdkPaint(); });
    cmdkInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); cmdkSel = Math.min(cmdkShown.length - 1, cmdkSel + 1); cmdkPaint(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); cmdkSel = Math.max(0, cmdkSel - 1); cmdkPaint(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); cmdkRun(cmdkSel); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cmdkClose(); }
    });
    cmdkBox.addEventListener('mousedown', function (ev) { if (ev.target === cmdkBox) cmdkClose(); });
    document.addEventListener('keydown', function (ev) {
      if (!host || !host.classList.contains('on')) return;
      var k = String(ev.key || '').toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && k === 'k') { ev.preventDefault(); cmdkToggle(); }
      else if (ev.key === 'Escape' && cmdkOpened) { ev.preventDefault(); cmdkClose(); }
    });
  }

  function bindMoreMenu() {
    var wrap = q('pushMore');
    var btn = q('pushMoreBtn');
    var menu = q('pushMoreMenu');
    if (!wrap || !btn || !menu) return;
    function close() {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      wrap.classList.remove('is-open');
    }
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var open = menu.hidden;
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      wrap.classList.toggle('is-open', open);
    });
    menu.addEventListener('click', function (ev) {
      if (ev.target.closest('button')) close();
    });
    document.addEventListener('click', function (ev) {
      if (!menu.hidden && !wrap.contains(ev.target)) close();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !menu.hidden) close();
    });
  }

  function bindToolbar() {
    bindStyle();
    bindMoreMenu();
    bindCommandPalette();
    q('pushSave').addEventListener('click', function () { save(true); });
    q('pushTpl').addEventListener('click', openTrash);
    q('pushExport').addEventListener('click', openExportDialog);
    q('pushExportAll').addEventListener('click', exportAllOneShot);
    bindCanvasBg();
    q('pushExportDocx').addEventListener('click', exportWord);
    q('pushNewDoc').addEventListener('click', openNewDoc);
    q('pushWind').addEventListener('click', openWindRefresh);
    q('pushSaveFloor').addEventListener('click', saveFloorsToLib);
    q('pushSaveSel').addEventListener('click', saveFloorsToLib);
    q('pushNewComp').addEventListener('click', openCompLibNew);
    q('pushOpenLib').addEventListener('click', openCompLibManage);
    q('pushDocName').addEventListener('click', renameCurrentDoc);
    q('pushZoomIn').addEventListener('click', function () { setZoom(zoom + STEP); markZoom(''); });
    q('pushZoomOut').addEventListener('click', function () { setZoom(zoom - STEP); markZoom(''); });
    q('pushZoom_page').addEventListener('click', fitPage);
    q('pushZoom_width').addEventListener('click', fitWidth);
    q('pushZoom_full').addEventListener('click', zoomFull);

    var stageEl = q('pushStage');
    if (stageEl) {
      stageEl.addEventListener('wheel', function (ev) {
        if (!ev.ctrlKey && !ev.metaKey) return;
        ev.preventDefault();
        setZoomAt(zoom + (ev.deltaY > 0 ? -STEP : STEP), ev.clientX, ev.clientY);
        markZoom('');
      }, { passive: false });

      /* Space 按住 = 抓手平移画布 */
      var spacePan = false;
      var panState = null;
      document.addEventListener('keydown', function (ev) {
        if (!host || !host.classList.contains('on')) return;
        if (ev.code !== 'Space' && ev.key !== ' ') return;
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        if (typingIn(document.activeElement)) return;
        /* 焦点在按钮 / 工具栏 / 左栏上时，空格该触发它自己，不能抢成抓手 */
        var ae = document.activeElement;
        if (ae && ae !== document.body && ae.closest &&
            ae.closest('button, a, [role="button"], .push-toolbar, .push-left, .push-dock, .ps-cmdk, .ai-modal')) return;
        if (spacePan) { ev.preventDefault(); return; }
        spacePan = true;
        ev.preventDefault();
        stageEl.classList.add('is-panning');
      });
      document.addEventListener('keyup', function (ev) {
        if (ev.code !== 'Space' && ev.key !== ' ') return;
        spacePan = false;
        stageEl.classList.remove('is-panning');
        stageEl.classList.remove('is-grabbing');
      });
      window.addEventListener('blur', function () {
        spacePan = false;
        panState = null;
        stageEl.classList.remove('is-panning');
        stageEl.classList.remove('is-grabbing');
      });
      stageEl.addEventListener('mousedown', function (ev) {
        if (!spacePan || ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        panState = { x: ev.clientX, y: ev.clientY, l: stageEl.scrollLeft, t: stageEl.scrollTop };
        stageEl.classList.add('is-grabbing');
      });
      document.addEventListener('mousemove', function (ev) {
        if (!panState) return;
        ev.preventDefault();
        stageEl.scrollLeft = panState.l - (ev.clientX - panState.x);
        stageEl.scrollTop = panState.t - (ev.clientY - panState.y);
      });
      document.addEventListener('mouseup', function () {
        if (!panState) return;
        panState = null;
        stageEl.classList.remove('is-grabbing');
      });

      /* 双击画布留白回到 100%：只认真正点在画布外留白上的双击，
         双击组件 / 正文 / 长图内部一律不改缩放，避免查看位置突然跳走 */
      stageEl.addEventListener('dblclick', function (ev) {
        if (ev.target !== stageEl) return;
        zoomFull();
      });
    }

    q('pushReset').addEventListener('click', function () {
      if (!window.confirm('清空画布？这会把所有楼层恢复成一张空白纸（已保存的文档会被覆盖）。')) return;
      E.replaceDoc(blankDoc());
      afterChange(true);
      syncStyleSel();
      toast('已清空，按 Ctrl+Z 可撤销');
    });

    var undoBtn = q('pushUndo');
    if (undoBtn) {
      undoBtn.addEventListener('click', function () {
        if (!E.undo()) { toast('没有可撤销的操作'); return; }
        toast('已撤销');
      });
    }

    var redoBtn = q('pushRedo');
    if (redoBtn) {
      redoBtn.addEventListener('click', function () {
        if (!E.redo()) { toast('没有可重做的操作'); return; }
        toast('已重做');
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (!host || !host.classList.contains('on')) return;
      if (!(ev.ctrlKey || ev.metaKey)) return;
      var k = String(ev.key || '').toLowerCase();
      var ae0 = document.activeElement;
      var tag0 = ae0 ? String(ae0.tagName || '').toLowerCase() : '';
      var typing0 = tag0 === 'input' || tag0 === 'textarea' || tag0 === 'select' || (ae0 && ae0.isContentEditable);
      if (k === 's' && !typing0) { ev.preventDefault(); save(true); return; }
      if (k === 'd' && !typing0) { ev.preventDefault(); duplicateCurrentFloor(); return; }
      if (k !== 'z' && k !== 'y') return;
      /* 正在正文里改字：Ctrl+Z 交给浏览器自己的撤销，别抢 */
      if (ae0 && ae0.isContentEditable) return;
      ev.preventDefault();
      /* 焦点还停在输入框 / 下拉上时先失焦，让最后一次改动落盘，再走全局撤销 */
      if (ae0 && ae0 !== document.body && typeof ae0.blur === 'function') {
        try { ae0.blur(); } catch (e) { /* 控件已经没了就别管 */ }
      }
      var wantRedo = (k === 'y') || (k === 'z' && ev.shiftKey);
      if (wantRedo) {
        if (!E.redo()) toast('没有可重做的操作');
      } else if (!E.undo()) {
        toast('没有可撤销的操作');
      }
    }, true);

    var addFloorBtn = q('pushAddFloor');
    if (addFloorBtn) addFloorBtn.addEventListener('click', function () { E.addFloor('blank'); afterChange(true); });

    window.addEventListener('resize', function () {
      if (!host || !PUSH.loaded) return;
      syncToolbarOffset();
      refit();
    });
  }

  /* ---------------------------- 载入 ---------------------------- */

  function load() {
    if (!mount()) return;
    fetchComponents();
    reloadStyles();
    if (PUSH.loaded) {
      if (viewMode === 'editor') requestAnimationFrame(function () { fitWidth(); });
      else loadHome();
      return;
    }

    E.init({
      page: page,
      right: rightBox,
      doc: blankDoc(),
      editing: true,
      onPane: setLeftPane,
      onPickComp: pickForFloor,
      onChange: function () { afterChange(false); },
      onHistory: function (s) { updateHistBtns(s); }
    });

    PUSH.loaded = true;
    syncStyleSel();
    refreshCount();
    showHome();
    syncUserLabel();

    var stage = q('pushStage');
    if (stage) {
      stage.addEventListener('scroll', function () { E.reposition(); }, { passive: true });
    }

    window.addEventListener('resize', function () {
      if (host && PUSH.loaded) E.reposition();
    });

    window.addEventListener('beforeunload', function (e) {
      saveBeacon();
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = '';
    });

    // 切到后台/关闭窗口：先把改动 beacon 出去
    window.addEventListener('pagehide', function () {
      saveBeacon();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveBeacon();
    });
  }
})();
