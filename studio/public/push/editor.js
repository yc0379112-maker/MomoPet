/* 推产品 · 编辑器：所见即改 / 拖拽搭楼 / 属性面板 / 换版式 */
(function () {
  'use strict';

  var T = window.PushTpl;
  var R = window.PushRender;
  if (!T || !R) { console.error('[push/editor] 依赖未加载'); return; }

  var state = {
    page: null,
    right: null,
    /* 查找停靠槽 / 图层树的根节点：推产品传 document，
       组件库工作区传自己的工作区根节点，避免同一页面里两套 DOM 抢同一个 id */
    scope: null,
    doc: null,
    editing: true,
    selBlock: null,
    selFloor: null,
    drop: null,
    drag: null,
    dropTip: null,
    onChange: null,
    onBlockAdded: null,
    onHistory: null,
    editEl: null,
    editBlockId: null,
    pendingBlock: null,
    pendingRender: null,
    inspFold: null,
    inspQuery: ''
  };

  var FREQ_LABEL = { high: '短期·热点', mid: '中期·数据', fixed: '长期·固定' };
  var FREQ_SHORT = { high: '短期', mid: '中期', fixed: '长期' };
  var SPANS = [100, 50, 33.33, 25];

  var treeFold = {};
  var treeBound = false;
  /* 键盘快捷键全局只绑一次：反复 init 不能越绑越多，否则一个按键会触发好几遍。
     这个开关以前只写不声明，严格模式下读它就抛 ReferenceError，bindPage 直接中断，
     画布渲染全部不执行，推产品和组件创建两个工作区于是都变成空白。 */
  var keyBound = false;
  var treeBodyRef = null;
  var treeHtmlCache = null;

  /* 左栏停靠区的幂等缓存：记录当前停靠的是哪条工具条、标题最近一次写了什么 */
  var dockedBar = null;
  var dockTitleEl = null;
  var dockTitleCache = null;

  /* 命令式撤销：同一「操作标签」的连续改动合并成一步（拖动 / 每个组件的输入各自合并），
     标签一变立刻断开边界，避免拖完紧接着打字被并成一步。 */
  var hist = { list: [], idx: -1, limit: 80, timer: null, lock: false, tag: '' };
  var HIST_WAIT = 320;

  function canUndo() {
    if (hist.timer) return true;
    return hist.idx > 0;
  }

  function canRedo() {
    if (hist.timer) return false;
    return hist.idx >= 0 && hist.idx < hist.list.length - 1;
  }

  function updateHistUI() {
    if (typeof state.onHistory !== 'function') return;
    try { state.onHistory({ undo: canUndo(), redo: canRedo() }); } catch (e) {}
  }

  function histCommit() {
    hist.timer = null;
    if (hist.lock || !state.doc) return;
    var snap = T.clone(state.doc);
    if (hist.idx >= 0) {
      try {
        if (JSON.stringify(hist.list[hist.idx]) === JSON.stringify(snap)) return;
      } catch (e) {}
    }
    hist.list = hist.list.slice(0, hist.idx + 1);
    hist.list.push(snap);
    if (hist.list.length > hist.limit) hist.list.shift();
    hist.idx = hist.list.length - 1;
    updateHistUI();
  }

  function histPush(tag) {
    if (state.silent || hist.lock || !state.doc) return;
    if (hist.idx < 0) { histReset(); return; }
    tag = tag == null ? '' : String(tag);
    if (hist.timer) {
      /* 标签换了：先把上一个操作落成一步，再为当前操作重新计时 */
      if (tag && hist.tag && tag !== hist.tag) {
        clearTimeout(hist.timer);
        hist.timer = null;
        histCommit();
      } else {
        clearTimeout(hist.timer);
      }
    }
    hist.tag = tag;
    hist.timer = setTimeout(histCommit, HIST_WAIT);
    updateHistUI();
  }

  function histReset() {
    if (hist.timer) { clearTimeout(hist.timer); hist.timer = null; }
    hist.tag = '';
    hist.list = state.doc ? [T.clone(state.doc)] : [];
    hist.idx = hist.list.length ? 0 : -1;
    updateHistUI();
  }

  function histFlush() {
    if (!hist.timer) return;
    clearTimeout(hist.timer);
    hist.timer = null;
    histCommit();
  }

  function histRestore(snap) {
    hist.lock = true;
    state.doc = T.clone(snap);
    state.selBlock = null;
    state.selFloor = null;
    state.selFloors = [];
    state.silent = true;
    render();
    state.silent = false;
    emit();
    hist.lock = false;
    updateHistUI();
  }

  function undo() {
    histFlush();
    /* 撤销后清掉合并标签：否则紧接着的编辑会被并进刚撤销的那一步 */
    hist.tag = '';
    if (hist.idx <= 0) { updateHistUI(); return false; }
    hist.idx -= 1;
    histRestore(hist.list[hist.idx]);
    return true;
  }

  function redo() {
    histFlush();
    hist.tag = '';
    if (hist.idx < 0 || hist.idx >= hist.list.length - 1) { updateHistUI(); return false; }
    hist.idx += 1;
    histRestore(hist.list[hist.idx]);
    return true;
  }

  function emit(tag) {
    histPush(tag);
    if (typeof state.onChange === 'function') state.onChange(state.doc);
  }

  function toast(msg) {
    if (window.UI && UI.toast) return UI.toast(msg);
    var box = document.createElement('div');
    box.className = 'ps-toast';
    box.textContent = msg;
    document.body.appendChild(box);
    requestAnimationFrame(function () { box.classList.add('show'); });
    setTimeout(function () { box.classList.remove('show'); box.classList.add('out'); }, 2200);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 2800);
  }

  /* 作用域内按 id 找槽位：推产品里等价于 document.getElementById，
     组件库工作区里只在工作区根节点下找，避免拿到背后隐藏的推产品节点 */
  function scopeEl(id) {
    var scope = state.scope || document;
    if (!scope || !scope.querySelector) return null;
    return scope.querySelector('#' + id);
  }

  function getFloor(fid) {
    var fs = (state.doc && state.doc.floors) || [];
    for (var i = 0; i < fs.length; i++) { if (fs[i].id === fid) return fs[i]; }
    return null;
  }

  function floorIndex(fid) {
    var fs = (state.doc && state.doc.floors) || [];
    for (var i = 0; i < fs.length; i++) { if (fs[i].id === fid) return i; }
    return -1;
  }

  function blockIndex(floor, bid) {
    var bs = (floor && floor.blocks) || [];
    for (var i = 0; i < bs.length; i++) { if (bs[i].id === bid) return i; }
    return -1;
  }

  function locate(bid) {
    var fs = (state.doc && state.doc.floors) || [];
    for (var i = 0; i < fs.length; i++) {
      var j = blockIndex(fs[i], bid);
      if (j >= 0) return { floor: fs[i], fi: i, bi: j, block: fs[i].blocks[j] };
    }
    return null;
  }

  /* ============================ 渲染 ============================ */

  function decorateBlock(el) {
    if (!el || el.querySelector(':scope > .ps-tools')) return;
    var bid = el.getAttribute('data-block');
    /* 组件块本身不再可拖：只有工具条里的「小手」能拖，
       否则鼠标按在文字上会被判成拖组件，双击 / 拖选文字全都失灵 */
    el.setAttribute('draggable', 'false');

    var tools = document.createElement('div');
    tools.className = 'ps-tools';
    tools.setAttribute('data-tools-for', bid);
    /* 图片类组件额外给一个「换图」：图片上的浮标可能被工具条或滚动挡住，
       这里兜一个永远点得到的入口 */
    var slotEl = el.querySelector('.ps-slot');
    var hasSlot = !!slotEl;
    var slotFilled = hasSlot && !slotEl.classList.contains('is-empty');
    var swapBtn = hasSlot
      ? '<button type="button" data-act="swap" title="换一张图片">换图</button>'
      : '';
    /* 长图里已经有图的图片块可以就地复刻成可编辑组件：
       复刻完能直接覆盖回这张图，也能在组件工作区里存进组件库 */
    var replicateBtn = slotFilled
      ? '<button type="button" data-act="replicate" title="把这张图复刻成可编辑组件（可覆盖回这里或存入组件库）">复刻成组件</button>'
      : '';
    /* 自由版式（图片复刻产物）插进楼层后是它自己的一份：
       给一个「编辑」，就地进内核编辑器；改完只写回这一块。 */
    var loc0 = locate(bid);
    var freeBlock = loc0 && loc0.block && loc0.block.tpl === 'free-html' ? loc0.block : null;
    var freeBtn = freeBlock
      ? '<button type="button" data-act="freeedit" title="进入编辑器改文字、数据、拖动标签和图例">编辑</button>'
      : '';
    /* 一键套风格时被图像化替换的组件：原 tpl / 内容 / Wind 绑定都藏在 _backup 里，
       给一个「还原」直接变回可编辑组件（数值与绑定一起回来）。
       「重新生成」= 按这一块【现在的内容】照风格样板再美化成图：
         · 还是位图时 → 先按备份还原成原组件，再生成；
         · 已经还原过（你可能改过内容）→ 直接按现在的内容生成，不再覆盖你的修改。
       所以还原之后必须留着 _backup 和「曾经被美化成图」的记号，否则改完内容就没有入口重新生成了。 */
    var blk0 = loc0 && loc0.block;
    var isRestored = !!(blk0 && blk0._styled && blk0._styled.mode === 'restored');
    var restoreBtn = blk0 && blk0._backup && !isRestored
      ? '<button type="button" data-act="restore" title="还原成原来的可编辑组件（含数值与 Wind 绑定）">还原</button>'
      : '';
    var regenBtn = blk0 && blk0._backup && blk0._styled &&
      (blk0._styled.mode === 'image' || isRestored)
      ? '<button type="button" data-act="regen" title="按这一块现在的内容重新美化成图">重新生成</button>'
      : '';
    tools.innerHTML =
      '<span class="ps-grip" draggable="true" title="按住小手拖动组件">✋</span>' +
      swapBtn +
      replicateBtn +
      freeBtn +
      restoreBtn +
      regenBtn +
      '<button type="button" data-act="up" title="上移">↑</button>' +
      '<button type="button" data-act="down" title="下移">↓</button>' +
      '<button type="button" data-act="wind" title="Wind 数据绑定">Wind</button>' +
      '<button type="button" data-act="dup" title="复制">复制</button>' +
      '<button type="button" data-act="del" class="danger" title="删除">删除</button>';
    tools.addEventListener('click', function (e) {
      var act = e.target.getAttribute && e.target.getAttribute('data-act');
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      if (act === 'swap') {
        var swLoc = locate(bid);
        if (swLoc) uploadSlotImage(swLoc.block);
      }
      else if (act === 'replicate') {
        var rLoc = locate(bid);
        if (!rLoc || !rLoc.block) { toast('找不到这个图片块'); return; }
        var imgEl = el.querySelector('.ps-slot img') || el.querySelector('img');
        var rSrc = (imgEl && imgEl.getAttribute('src')) ||
          (rLoc.block.content && rLoc.block.content.src) || '';
        if (!rSrc) { toast('这张图还没有图片内容，先换一张再复刻'); return; }
        if (!window.PUSH || typeof window.PUSH.replicateImage !== 'function') {
          toast('长图还没准备好，稍等一下再点');
          return;
        }
        window.PUSH.replicateImage({ fid: rLoc.floor && rLoc.floor.id, bid: bid, src: rSrc });
      }
      else if (act === 'freeedit') {
        var fLoc = locate(bid);
        if (!fLoc || !fLoc.block) { toast('找不到这个组件'); return; }
        if (!window.PushFreeEdit) { toast('编辑器还没加载完，稍等一下再点'); return; }
        window.PushFreeEdit.open(fLoc.block, function (content) {
          fLoc.block.content = content;
          render();
          emit('freeedit');
        });
      }
      else if (act === 'up') moveBlock(bid, -1);
      else if (act === 'down') moveBlock(bid, 1);
      else if (act === 'restore') {
        if (window.PushStyleKit && window.PushStyleKit.restoreBlock) window.PushStyleKit.restoreBlock(bid);
        else toast('还原功能还没加载完，稍等一下再点');
      }
      else if (act === 'regen') {
        if (window.PushStyleKit && window.PushStyleKit.regenBlock) window.PushStyleKit.regenBlock(bid);
        else toast('重新生成功能还没加载完，稍等一下再点');
      }
      else if (act === 'wind') { if (window.PushBind) window.PushBind.open(bid); }
      else if (act === 'dup') duplicateBlock(bid);
      else if (act === 'del') removeBlock(bid);
    });
    el.appendChild(tools);

    /* 组件里可能还贴着「换一张」这类小浮标，让它知道工具条实际占多高：
       窄栏里工具条会换行变高，浮标要跟着往下让，不然又被压住 */
    var syncToolsSpan = function () {
      var h = tools.offsetHeight;
      el.style.setProperty('--ps-tools-h', (h > 0 ? h : 32) + 'px');
    };
    syncToolsSpan();
    if (!el.__toolsSpanBound && window.ResizeObserver) {
      el.__toolsSpanBound = 1;
      new ResizeObserver(syncToolsSpan).observe(tools);
    }

    if (!el.__dragBound) {
      el.__dragBound = 1;
      el.addEventListener('dragstart', function (e) {
        if (!state.editing) return;
        /* 只有工具条上的小手能发起拖动：组件里的图片、链接、被选中的文字
           在浏览器里天然可拖，dragstart 会冒泡到组件块，表现成「拖哪儿都能拖组件」。
           这里统一拦掉，只放行小手自己发起的拖动 */
        var grip = e.target && e.target.closest ? e.target.closest('.ps-grip') : null;
        if (!grip || !el.contains(grip)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        e.dataTransfer.setData('text/ps-block', bid);
        e.dataTransfer.effectAllowed = 'move';
        var fl = el.closest('[data-floor]');
        state.drag = {
          bid: bid,
          height: el.offsetHeight,
          fromFloor: fl ? fl.getAttribute('data-floor') : null
        };
        el.classList.add('is-dragging');
      });
      el.addEventListener('dragend', function () {
        el.classList.remove('is-dragging');
        state.drag = null;
        stopAutoScroll();
        clearDrop();
      });
    }
  }

  function decorateFloor(el) {
    if (!el || el.querySelector(':scope > .ps-float-bar')) return;
    var fid = el.getAttribute('data-floor');
    var floor = getFloor(fid);
    if (!floor) return;
    var shell = T.shellMap[floor.tpl] || null;
    var floorName = (shell && shell.name) || '楼层';
    var locked = floor.lock === 'fixed';

    var bar = document.createElement('div');
    bar.className = 'ps-float-bar';

    var name = document.createElement('b');
    name.textContent = floorName;
    bar.appendChild(name);

    var sep = document.createElement('span'); sep.className = 'sep'; bar.appendChild(sep);

    var tag = document.createElement('span');
    tag.textContent = FREQ_LABEL[floor.freq] || floor.freq || '中期';
    if (locked) tag.className = 'lock';
    bar.appendChild(tag);

    // Wind 参与过更新的楼层必须打标；浮动栏导出前会被隐藏，所以标签不会进长图
    if (floor.wind && floor.wind.source === 'wind') {
      var wtag = document.createElement('button');
      wtag.type = 'button';
      wtag.className = 'wind';
      wtag.textContent = 'Wind · ' + (floor.wind.at || '') + ' ⟳';
      wtag.title = '本层数据由 Wind 抓取：' + ((floor.wind.groups || []).join(' / ') || '—') + '（点击刷新）';
      wtag.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        refreshWind(fid);
      });
      bar.appendChild(wtag);
    }

    var sel = document.createElement('select');
    sel.className = 'ps-floor-preset';
    sel.title = '换容器样式';
    T.shells.forEach(function (s) {
      var o = document.createElement('option');
      o.value = s.key;
      o.textContent = s.name;
      if (s.key === floor.tpl) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function (e) {
      e.stopPropagation();
      changeShell(fid, sel.value);
    });
    bar.appendChild(sel);

    var tsel = document.createElement('select');
    tsel.className = 'ps-floor-type';
    tsel.title = '楼层类型（决定风格库怎么渲染这一层）';
    var curType = R.floorTypeOf(floor, shell ? shell.pad : 'card');
    (T.floorTypes || []).forEach(function (t) {
      var o = document.createElement('option');
      o.value = t.key;
      o.textContent = t.name;
      if (t.key === curType) o.selected = true;
      tsel.appendChild(o);
    });
    tsel.addEventListener('change', function (e) {
      e.stopPropagation();
      setFloorType(fid, tsel.value);
    });
    bar.appendChild(tsel);

    el.insertBefore(bar, el.firstChild);
  }

  /* 楼层 / 组件工具条不再浮在画布上，统一停靠到左侧工具区；
     停靠只是把节点搬到左栏，画布里同样位置的条一律不显示。 */
  function dockTitle(text) {
    var t = scopeEl('pushDockTitle');
    if (!t) return;
    var next = String(text == null ? '' : text);
    if (dockTitleEl === t && dockTitleCache === next && t.textContent === next) return;
    dockTitleEl = t;
    dockTitleCache = next;
    t.textContent = next;
  }

  /* 停靠只有一条路：搬进目标槽位 + 打 is-docked；判定也只认这个类。
     之前画布工具条、属性面板、排版条各写一套「搬过去 + 猜父节点」，是面板错位的根源。 */
  function dockNode(node, slot) {
    if (!node || !slot) return false;
    /* 已经在目标槽里就别再搬一次：反复搬节点会让左栏整块重排，表现为「点一下就跳一下」 */
    if (node.parentNode === slot) {
      slot.hidden = false;
      node.classList.add('is-docked');
      return true;
    }
    slot.innerHTML = '';
    slot.appendChild(node);
    slot.hidden = false;
    node.classList.add('is-docked');
    return true;
  }

  function isDocked(node) {
    return !!(node && node.classList && node.classList.contains('is-docked'));
  }

  function dockTools() {
    var page = state.page;
    if (!page) return;
    var dock = scopeEl('pushDockOps');
    if (!dock) return;

    var wantBar = null;
    var toolsFor = null;
    var titleTxt = '未选中';

    if (state.selBlock) {
      var blockEl = page.querySelector('[data-block="' + state.selBlock + '"]');
      if (blockEl) {
        var blockTools = blockEl.querySelector(':scope > .ps-tools');
        if (!blockTools) {
          decorateBlock(blockEl);
          blockTools = blockEl.querySelector(':scope > .ps-tools');
        }
        if (blockTools) {
          toolsFor = state.selBlock;
          if (!blockTools.classList.contains('is-on')) blockTools.classList.add('is-on');
        }
      }
      var loc = locate(state.selBlock);
      var comp = loc && T.compMap[loc.block.tpl];
      titleTxt = '组件 · ' + ((comp && comp.name) || (loc ? loc.block.tpl : '—'));
    } else if (state.selFloor) {
      var floorEl = page.querySelector('.push-floor[data-floor="' + state.selFloor + '"]');
      if (floorEl) {
        wantBar = floorEl.querySelector(':scope > .ps-float-bar');
        if (!wantBar) {
          decorateFloor(floorEl);
          wantBar = floorEl.querySelector(':scope > .ps-float-bar');
        }
      }
      var fl = getFloor(state.selFloor);
      var shell = fl && (T.shellMap[fl.tpl] || null);
      var selN = (state.selFloors || []).length;
      titleTxt = selN > 1 ? ('已选 ' + selN + ' 层 · 可存为多层版式')
        : ('第 ' + (floorIndex(state.selFloor) + 1) + ' 层 · ' + ((shell && shell.name) || '楼层'));
    }

    /* 只有「该停靠谁」真的变了才动 DOM；
       滚动、缩放、悬停都会调用这里，重复清空重建会让左栏一跳一跳 */
    if (wantBar !== dockedBar) {
      if (dockedBar && dockedBar !== wantBar) dockedBar.classList.remove('is-docked');
      Array.prototype.slice.call(dock.children).forEach(function (n) {
        if (n !== wantBar) dock.removeChild(n);
      });
      dockedBar = wantBar || null;
      if (dockedBar) {
        if (dockedBar.parentNode !== dock) dock.appendChild(dockedBar);
        if (!dockedBar.classList.contains('is-docked')) dockedBar.classList.add('is-docked');
        dockedBar.style.top = '';
        dockedBar.style.right = '';
      }
    }

    /* 组件工具条的选中态只保留当前选中块，其余清掉；不反复清 DOM */
    Array.prototype.forEach.call(page.querySelectorAll('.ps-tools.is-on'), function (t) {
      if (toolsFor && t.getAttribute('data-tools-for') === toolsFor) return;
      t.classList.remove('is-on');
    });

    dockTitle(titleTxt);
  }

  function decorateAll() {
    var page = state.page;
    if (!page) return;
    Array.prototype.forEach.call(page.querySelectorAll('[data-floor]'), decorateFloor);
    Array.prototype.forEach.call(page.querySelectorAll('[data-block]'), decorateBlock);
    Array.prototype.forEach.call(page.querySelectorAll('.ps-tools:not([data-tools-for])'), function (t) {
      var host = t.closest('[data-block]');
      if (host) t.setAttribute('data-tools-for', host.getAttribute('data-block'));
    });
    requestAnimationFrame(function () {
      Array.prototype.forEach.call(page.querySelectorAll('.push-floor'), function (f) { f.style.zIndex = ''; });
      dockTools();
    });
  }

  /* 画布外框默认 overflow:hidden；编辑态要放行，否则挂在卡片上沿的楼层工具条会被裁掉 */
  function syncFrameClip() {
    var page = state.page;
    if (!page || !page.closest) return;
    var fr = page.closest('.push-frame');
    if (fr) fr.classList.toggle('is-canvas-edit', !!state.editing);
  }

  function render(tag) {
    var page = state.page;
    if (!page) return;
    /* 正在就地编辑文字：整页重绘会把正在输入的那段换掉（表现为“后面的字打不进去/前面的字消失”）。
       先挂起，等编辑结束再重绘 */
    if (state.editEl && state.editEl.isConnected && page.contains(state.editEl)) {
      state.pendingRender = true;
      return;
    }
    page.classList.toggle('is-edit', state.editing);
    syncFrameClip();

    var snap = renderSnapshot();
    var patchable = lastRender &&
      lastRender.styleId === snap.styleId &&
      lastRender.canvasBg === snap.canvasBg &&
      lastRender.editing === snap.editing &&
      lastRender.floors.length === snap.floors.length &&
      lastRender.floors.every(function (f, i) { return f.id === snap.floors[i].id; });

    if (patchable) {
      // 只重绘真正变化的楼层：撤销/改一格文字不再把整张长图推倒重建
      snap.floors.forEach(function (f, i) {
        if (f.json === lastRender.floors[i].json) return;
        R.rerenderFloor(page, state.doc, f.id);
        var el = page.querySelector('[data-floor="' + f.id + '"]');
        if (el) {
          decorateFloor(el);
          /* 只重绘一层时，这一层里的块也要补工具条：
             否则插入 / 粘贴进来的新块没有工具条，看起来像「点了没反应」 */
          Array.prototype.forEach.call(el.querySelectorAll('[data-block]'), decorateBlock);
        }
      });
      requestAnimationFrame(dockTools);
    } else {
      R.renderPage(page, state.doc, { editing: state.editing, keepTheme: true });
      decorateAll();
    }
    lastRender = snap;

    if (state.selBlock && !locate(state.selBlock)) state.selBlock = null;
    if (state.selFloor && floorIndex(state.selFloor) < 0) state.selFloor = null;
    if (state.selFloors && state.selFloors.length) {
      state.selFloors = state.selFloors.filter(function (fid) { return floorIndex(fid) >= 0; });
      if (!state.selFloors.length) state.selFloor = null;
      else if (state.selFloors.indexOf(state.selFloor) < 0) state.selFloor = state.selFloors[state.selFloors.length - 1];
    }
    renderTree();
    paintSelection();
    renderInspector();
    if (!state.silent) emit(tag);
  }

  var lastRender = null;

  function renderSnapshot() {
    var doc = state.doc || {};
    return {
      styleId: String((doc.meta && doc.meta.styleId) || ''),
      /* 整幅背景色改在 meta 上，不体现在任何楼层里；
         不纳入快照的话只会走「按楼层局部重绘」，页面底色永远不更新 */
      canvasBg: String((doc.meta && doc.meta.canvasBg) || ''),
      editing: !!state.editing,
      floors: (doc.floors || []).map(function (f) {
        return { id: f.id, json: JSON.stringify(f) };
      })
    };
  }

  function invalidateRenderCache() { lastRender = null; }

  function paintSelection() {
    var page = state.page;
    Array.prototype.forEach.call(page.querySelectorAll('.ps-block.is-sel'), function (n) { n.classList.remove('is-sel'); });
    Array.prototype.forEach.call(page.querySelectorAll('.push-floor.is-sel'), function (n) { n.classList.remove('is-sel'); });
    if (state.selBlock) {
      var el = page.querySelector('[data-block="' + state.selBlock + '"]');
      if (el) el.classList.add('is-sel');
    }
    if (state.selFloor || (state.selFloors && state.selFloors.length)) {
      (state.selFloors || []).forEach(function (fid) {
        var fe = page.querySelector('[data-floor="' + fid + '"]');
        if (fe) fe.classList.add('is-sel');
      });
    }
    paintTree();
  }

  function refreshBlock(block, tag) {
    if (!block) return;
    /* 正在这个块里打字：先记下待重绘，等编辑结束再刷，避免把用户刚输入的内容换掉 */
    if (state.editEl && state.editEl.isConnected && block.id === state.editBlockId) {
      state.pendingBlock = block.id;
      return;
    }
    var oldTools = state.page.querySelector('.ps-tools[data-tools-for="' + block.id + '"]');
    if (oldTools && oldTools.parentNode) oldTools.parentNode.removeChild(oldTools);
    R.rerenderBlock(state.page, state.doc, block.id);
    var el = state.page.querySelector('[data-block="' + block.id + '"]');
    if (el) {
        decorateBlock(el);
        if (state.selBlock === block.id) el.classList.add('is-sel');
        var tb = el.querySelector('.ps-tools');
        if (tb) tb.setAttribute('data-tools-for', block.id);
        requestAnimationFrame(dockTools);
      }
      /* 没显式给标签时按组件合并：同一个组件的连续输入（改字、拖数值、方向键微调）算一步 */
      emit(tag || ('edit:' + block.id));
  }

  /* 刷新 Wind：字段级绑定与整表绑定共用同一个后端端点，一次提交 */
  function windIdsOf(floor) {
    var ids = [];
    ((floor && floor.blocks) || []).forEach(function (b) {
      if (b && b.bind && Object.keys(b.bind).length) ids.push(b.id);
    });
    return ids;
  }

  function refreshWind(floorId) {
    if (!window.PushBind || typeof PushBind.refresh !== 'function') { toast('数据绑定模块还没加载好'); return; }
    var floor = floorId ? getFloor(floorId) : null;
    var ids = floor ? windIdsOf(floor) : [];
    if (!ids.length) { toast('这一层没有 Wind 绑定'); return; }
    PushBind.refresh(ids);
  }

  function refreshWindAll() {
    if (!window.PushBind || typeof PushBind.refresh !== 'function') { toast('数据绑定模块还没加载好'); return; }
    var ids = [];
    ((state.doc && state.doc.floors) || []).forEach(function (f) {
      windIdsOf(f).forEach(function (id) { ids.push(id); });
    });
    if (!ids.length) { toast('画布上还没有 Wind 绑定'); return; }
    PushBind.refresh(ids);
  }

  function select(bid) {
    state.selBlock = bid || null;
    if (bid) {
      var loc = locate(bid);
      if (loc) {
        state.selFloor = loc.floor.id;
        state.selFloors = [loc.floor.id];
        if (treeFold[loc.floor.id]) {
          delete treeFold[loc.floor.id];
          renderTree();
        }
      }
    }
    paintSelection();
    renderInspector();
    requestAnimationFrame(function () {
      if (window.PushAI && PushAI.sync) PushAI.sync({ bid: state.selBlock, fid: state.selFloor });
      dockTools();
    });
  }

  /* add=true（Shift / Ctrl / Cmd）时累选楼层：再点一次取消该层 */
  function selectFloor(fid, add) {
    if (add) {
      var list = (state.selFloors || []).slice();
      var i = list.indexOf(fid);
      if (i >= 0) list.splice(i, 1);
      else if (fid) list.push(fid);
      state.selFloors = list;
      state.selFloor = list.indexOf(fid) >= 0 ? fid : (list.length ? list[list.length - 1] : null);
    } else {
      state.selFloor = fid || null;
      state.selFloors = fid ? [fid] : [];
    }
    state.selBlock = null;
    paintSelection();
    renderInspector();
    requestAnimationFrame(function () {
      if (window.PushAI && PushAI.sync) PushAI.sync({ bid: state.selBlock, fid: state.selFloor });
      dockTools();
    });
  }

  /* 按画布顺序返回当前选中的楼层 id（存多层版式 / 批量操作都用它） */
  function getSelectedFloorIds() {
    var floors = (state.doc && state.doc.floors) || [];
    var picked = state.selFloors || [];
    return floors.filter(function (f) { return picked.indexOf(f.id) >= 0; })
      .map(function (f) { return f.id; });
  }

  /* ============================ 左侧：楼层分层树 ============================ */

  function treeBodyEl() {
    return scopeEl('pushTreeBody');
  }

  function treeEsc(v) {
    return T.esc(String(v == null ? '' : v));
  }

  function treeOps() {
    return '<span class="pt-ops">' +
      '<button type="button" data-act="up" title="上移">↑</button>' +
      '<button type="button" data-act="down" title="下移">↓</button>' +
      '<button type="button" data-act="dup" title="复制">⧉</button>' +
      '<button type="button" data-act="del" title="删除" class="danger">✕</button>' +
      '</span>';
  }

  function treeRow(o) {
    var cls = 'pt-row pt-' + o.kind + (o.kind === 'block' ? ' pt-child' : '');
    var html = '<div class="' + cls + '" data-kind="' + o.kind + '" data-id="' + treeEsc(o.id) +
      '" data-depth="' + o.depth + '" title="' + treeEsc(o.tip || o.label) + '">';

    if (o.kind === 'floor') {
      html += '<button type="button" class="pt-caret' + (o.open ? ' is-open' : '') + '" data-act="fold"' +
        (o.hasKids ? '' : ' disabled') + ' aria-label="' + (o.open ? '折叠' : '展开') + '"></button>';
      html += '<span class="pt-no">' + treeEsc(o.no) + '</span>';
    } else {
      html += '<i class="pt-dot"></i>';
    }

    html += '<span class="pt-label">' + treeEsc(o.label) + '</span>';
    html += '<span class="pt-meta">';
    if (o.freqText) html += '<i class="pt-freq is-' + treeEsc(o.freq || 'mid') + '">' + treeEsc(o.freqText) + '</i>';
    if (o.span) html += '<i class="pt-span">' + treeEsc(o.span) + '</i>';
    if (o.n != null) html += '<i class="pt-n">' + o.n + '</i>';
    if (o.locked) html += '<i class="pt-lock">定型</i>';
    if (o.windText) html += '<i class="pt-wind' + (o.windStale ? ' is-stale' : '') + '" title="本层数据来自 Wind">' + treeEsc(o.windText) + '</i>';
    else if (o.wind) html += '<i class="pt-wind" title="本层数据来自 Wind">W</i>';
    html += '</span>';
    html += treeOps(o.kind);
    html += '</div>';
    return html;
  }

  function shortText(v, max) {
    var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    var lim = max || 18;
    return s.length > lim ? s.slice(0, lim) + '…' : s;
  }

  function blockHeading(b) {
    if (!b) return '';
    var tpl = String(b.tpl || '');
    if (tpl.indexOf('heading') !== 0 && tpl.indexOf('kicker') !== 0) return '';
    var c = b.content || {};
    return shortText(c.text || c.title || '', 18);
  }

  function floorHeading(floor) {
    var bs = (floor && floor.blocks) || [];
    for (var i = 0; i < bs.length; i++) {
      var s = blockHeading(bs[i]);
      if (s) return s;
    }
    return '';
  }

  function windAge(at) {
    var raw = String(at || '').trim().replace(/[./]/g, '-');
    var t = Date.parse(raw);
    if (!raw || isNaN(t)) return { text: '', stale: false };
    var days = Math.floor((Date.now() - t) / 86400000);
    if (days < 0) days = 0;
    return {
      text: days <= 0 ? '数据·今天' : ('数据·' + days + '天前'),
      stale: days >= 7,
    };
  }

  function renderTree() {
    var body = treeBodyEl();
    if (!body) return;
    if (body !== treeBodyRef) {
      /* 视图被重新挂载过：旧缓存不能复用，否则会认为「结构没变」而留下一棵空树 */
      treeBodyRef = body;
      treeHtmlCache = null;
      treeBound = false;
    }
    if (!treeBound) {
      treeBound = true;
      body.addEventListener('click', onTreeClick);
    }

    var floors = (state.doc && state.doc.floors) || [];
    var countEl = (state.scope || document).querySelector('.push-tree-count');
    if (countEl) countEl.textContent = String(floors.length);

    var keep = body.scrollTop;
    var parts = [];
    floors.forEach(function (floor, i) {
      var shell = T.shellMap[floor.tpl] || null;
      var shellName = (shell && shell.name) || '楼层';
      var blocks = floor.blocks || [];
      var open = !treeFold[floor.id];
      var title = floorHeading(floor);
      var wa = (floor.wind && floor.wind.source === 'wind') ? windAge(floor.wind.at) : { text: '', stale: false };
      parts.push(treeRow({
        kind: 'floor',
        id: floor.id,
        depth: 0,
        no: (i + 1 < 10 ? '0' : '') + (i + 1),
        label: title || shellName,
        tip: '第 ' + (i + 1) + ' 层 · ' + shellName + (title ? ' · ' + title : '') + ' · ' + blocks.length + ' 个组件',
        freq: floor.freq,
        freqText: FREQ_SHORT[floor.freq] || '',
        n: blocks.length,
        locked: floor.lock === 'fixed',
        wind: !!(floor.wind && floor.wind.source === 'wind'),
        windText: wa.text,
        windStale: wa.stale,
        hasKids: blocks.length > 0,
        open: open
      }));
      if (!open) return;
      blocks.forEach(function (b) {
        var c = T.compMap[b.tpl];
        var name = (c && c.name) || b.tpl || '组件';
        var text = blockHeading(b);
        parts.push(treeRow({
          kind: 'block',
          id: b.id,
          depth: 1,
          label: text || name,
          tip: text ? (name + ' · ' + text) : name,
          span: b.span ? (Math.round(b.span * 100) / 100) + '%' : ''
        }));
      });
    });

    var html = parts.length ? parts.join('') :
      '<div class="pt-empty">画布还是空的<br>从右侧素材库插一个楼层</div>';
    /* 结构没变就不重建 DOM：改一个字、点一下选中都不再让左栏图层整列闪一下 */
    if (html !== treeHtmlCache) {
      treeHtmlCache = html;
      body.innerHTML = html;
    }
    body.scrollTop = keep;

    var foldBtn = scopeEl('pushTreeFold');
    if (foldBtn) {
      var anyOpen = floors.some(function (f) { return !treeFold[f.id]; });
      foldBtn.textContent = anyOpen ? '⇤' : '⇥';
      foldBtn.title = anyOpen ? '全部折叠' : '全部展开';
    }
    paintTree();
  }

  function paintTree() {
    var body = treeBodyEl();
    if (!body) return;
    var hostFloor = null;
    if (state.selBlock) {
      var loc = locate(state.selBlock);
      if (loc) hostFloor = loc.floor.id;
    }
    Array.prototype.forEach.call(body.querySelectorAll('.pt-row'), function (row) {
      var id = row.getAttribute('data-id');
      if (row.getAttribute('data-kind') === 'floor') {
        row.classList.toggle('is-parent', hostFloor === id);
        row.classList.toggle('is-active', !state.selBlock && (state.selFloors || []).indexOf(id) >= 0);
      } else {
        row.classList.toggle('is-active', state.selBlock === id);
      }
    });
    var act = body.querySelector('.pt-row.is-active');
    if (!act || body.scrollHeight <= body.clientHeight) return;
    var br = body.getBoundingClientRect();
    var ar = act.getBoundingClientRect();
    if (ar.top < br.top + 4) body.scrollTop -= (br.top + 4 - ar.top);
    else if (ar.bottom > br.bottom - 4) body.scrollTop += (ar.bottom - br.bottom + 4);
  }

  function toggleTreeFold(fid) {
    if (treeFold[fid]) delete treeFold[fid];
    else treeFold[fid] = true;
    renderTree();
  }

  function toggleTreeFoldAll() {
    var floors = (state.doc && state.doc.floors) || [];
    var anyOpen = floors.some(function (f) { return !treeFold[f.id]; });
    treeFold = {};
    if (anyOpen) floors.forEach(function (f) { treeFold[f.id] = true; });
    renderTree();
  }

  function scrollToFloor(fid) {
    var el = state.page && state.page.querySelector('[data-floor="' + fid + '"]');
    if (!el) return;
    var stage = state.page.closest('.push-stage');
    if (stage) {
      var er = el.getBoundingClientRect();
      var sr = stage.getBoundingClientRect();
      stage.scrollTop += (er.top - sr.top) - 26;
      reposition();
      return;
    }
    if (el.scrollIntoView) el.scrollIntoView({ block: 'start', behavior: 'auto' });
  }

  function onTreeClick(e) {
    var row = e.target.closest && e.target.closest('.pt-row');
    if (!row) return;
    var kind = row.getAttribute('data-kind');
    var id = row.getAttribute('data-id');
    var btn = e.target.closest('[data-act]');

    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      var act = btn.getAttribute('data-act');
      if (act === 'fold') { toggleTreeFold(id); return; }
      if (kind === 'floor') {
        if (act === 'up') moveFloor(id, -1);
        else if (act === 'down') moveFloor(id, 1);
        else if (act === 'dup') duplicateFloor(id);
        else if (act === 'del') removeFloor(id);
      } else if (act === 'up') moveBlock(id, -1);
      else if (act === 'down') moveBlock(id, 1);
      else if (act === 'dup') duplicateBlock(id);
      else if (act === 'del') removeBlock(id);
      return;
    }

    if (kind === 'floor') {
      selectFloor(id, e.shiftKey || e.ctrlKey || e.metaKey);
      scrollToFloor(id);
    } else {
      select(id);
      scrollToBlock(id);
    }
  }

  /* ============================ 双击就地改字 ============================ */

  /* 把光标落到鼠标点的位置（而不是全选整段），否则一打字就把原文整个替换掉 */
  function caretRangeAt(el, x, y) {
    var r = null;
    try {
      if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
      else if (document.caretPositionFromPoint) {
        var p = document.caretPositionFromPoint(x, y);
        if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); r.collapse(true); }
      }
    } catch (e) { r = null; }
    if (r && r.startContainer && el.contains(r.startContainer)) return r;
    return null;
  }

  function placeCaret(el, x, y) {
    var sel = window.getSelection();
    if (!sel) return;
    var r = caretRangeAt(el, x, y);
    if (!r) {
      r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /* 双击手动选词：组件块带 draggable，浏览器可能不给原生选词，
     这里按点击位置把所在的那个词选出来，双击就能直接改这一段 */
  var WORD_BREAK = /[\s\u00a0，。、；：！？,.;:!?·…—\-()（）【】\[\]{}《》<>"'"'“”‘’\/\\|+*=~`@#$%^&]/;
  function selectWordAt(el, x, y) {
    var r = caretRangeAt(el, x, y);
    if (!r || !r.startContainer) return false;
    var node = r.startContainer;
    if (node.nodeType !== 3) return false;
    var text = node.nodeValue || '';
    var s = r.startOffset;
    var e = r.startOffset;
    while (s > 0 && !WORD_BREAK.test(text.charAt(s - 1))) s -= 1;
    while (e < text.length && !WORD_BREAK.test(text.charAt(e))) e += 1;
    if (s === e) return false;
    var sel = window.getSelection();
    if (!sel) return false;
    var range = document.createRange();
    range.setStart(node, s);
    range.setEnd(node, e);
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }

  function beginEdit(el, ev) {
    if (!state.editing) return;
    if (el.getAttribute('contenteditable') === 'true') return;
    var multi = el.hasAttribute('data-multi');
    /* 双击已经选好的词必须原样保留：以前这里无条件 placeCaret，
       把刚选中的词折叠成光标，看起来就是「怎么双击都选不中文字」 */
    var sel0 = window.getSelection();
    var keepRange = null;
    if (sel0 && sel0.rangeCount) {
      var r0 = sel0.getRangeAt(0);
      if (r0 && !r0.collapsed && el.contains(r0.startContainer) && el.contains(r0.endContainer)) {
        try { keepRange = r0.cloneRange(); } catch (err) { keepRange = null; }
      }
    }
    /* 记住当前查看位置：双击改字时浏览器会把聚焦的节点滚进视野，
       导致长图看到一半突然跳走。聚焦时不滚动，落完光标再把滚动位置原样还原 */
    var stage = el.closest('.push-stage');
    var keepTop = stage ? stage.scrollTop : 0;
    var keepLeft = stage ? stage.scrollLeft : 0;
    el.setAttribute('contenteditable', 'true');
    el.classList.add('ps-editing');
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }

    var host0 = el.closest('[data-block]');
    state.editEl = el;
    state.editBlockId = host0 ? host0.getAttribute('data-block') : null;
    state.pendingBlock = null;
    state.pendingRender = null;

    if (keepRange) {
      try { sel0.removeAllRanges(); sel0.addRange(keepRange); } catch (err) { keepRange = null; }
    }
    if (!keepRange) placeCaret(el, ev ? ev.clientX : 0, ev ? ev.clientY : 0);
    if (stage) { stage.scrollTop = keepTop; stage.scrollLeft = keepLeft; }

    function done(save) {
      el.removeEventListener('blur', onBlur);
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('paste', onPaste);
      if (window.PushBind && PushBind.hideSelbar) PushBind.hideSelbar();
      var pendingId = state.pendingBlock;
      state.editEl = null;
      state.editBlockId = null;
      state.pendingBlock = null;
      /* 结束编辑后把左侧停靠区收回，不然会留下空的组件标题 */
      requestAnimationFrame(dockTools);
      if (!el.isConnected) return;
      el.removeAttribute('contenteditable');
      el.classList.remove('ps-editing');
      if (save) commitEdit(el);
      else {
        renderInspector();
        var pb = pendingId ? R.findBlock(state.doc, pendingId) : null;
        if (pb) refreshBlock(pb);
      }
      /* 编辑期间被挂起的整页重绘，这里补上 */
      if (state.pendingRender) {
        state.pendingRender = false;
        render();
      }
    }
    function onBlur(ev) {
      /* 点到左侧排版条里的输入框（字号/字距）时先别收工，否则一改字号就把整块重绘、工具栏失效 */
      var to = ev && ev.relatedTarget;
      if (to && to.closest && to.closest('.push-left-dock')) {
        var onDocDown = function (ev2) {
          if (ev2.target && ev2.target.closest && ev2.target.closest('.push-left-dock')) return;
          document.removeEventListener('mousedown', onDocDown, true);
          done(true);
        };
        document.addEventListener('mousedown', onDocDown, true);
        return;
      }
      done(true);
    }
    function onPaste(ev) {
      var cd = ev.clipboardData || window.clipboardData;
      var html = '';
      try { html = cd ? (cd.getData('text/html') || '') : ''; } catch (err) { html = ''; }
      var segs = html && T.segFromHTML ? T.segFromHTML(html) : null;
      var styled = false;
      if (segs && segs.length) styled = segs.some(function (o) { return !!(o.c || o.size || o.weight || o.font || o.i || o.u || o.s || o.hl || o.sp || o.va); });
      if (styled && T.insertRuns) {
        ev.preventDefault();
        T.insertRuns(segs, el);
        return;
      }
      ev.preventDefault();
      var txt = (cd ? (cd.getData('text') || '') : '');
      document.execCommand('insertText', false, txt.replace(/\r/g, ''));
    }
    function onKey(ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); done(false); return; }
      if (ev.key === 'Enter' && !multi) { ev.preventDefault(); done(true); return; }
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); done(true); }
    }
    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKey);
    el.addEventListener('paste', onPaste);
    if (window.PushBind && PushBind.attachSpanPicker) PushBind.attachSpanPicker(el, null);
  }

  function commitEdit(el) {
    var host = el.closest('[data-block]');
    if (!host) return;
    var block = R.findBlock(state.doc, host.getAttribute('data-block'));
    if (!block) return;
    var path = el.getAttribute('data-edit');
    if (!path) return;
    var txt = String(el.innerText || '').replace(/\u00a0/g, ' ');
    var isSeg = el.hasAttribute('data-h2seg');
    var multi = el.hasAttribute('data-multi');
    if (isSeg) {
      var hw = el.closest('.ps-h2');
      var hl = hw ? hw.querySelector('[data-h2seg="l"]') : null;
      var hr = hw ? hw.querySelector('[data-h2seg="r"]') : null;
      var lt = hl ? String(hl.innerText || '').trim() : '';
      var rt = hr ? String(hr.innerText || '').trim() : '';
      /* 左右两段用「|」连接，只有显式分段时才拆，普通一句话保持整段 */
      txt = rt ? (lt + ' | ' + rt) : lt;
    }
    if (multi) {
      txt = txt.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    } else {
      txt = txt.replace(/\s+/g, ' ').trim();
    }
    if (!block.content) block.content = {};
    T.setPath(block.content, path, txt);
    if (!isSeg && T.setRunsOf) {
      var runs = null;
      var segs = null;
      try { segs = T.segFromNode(el); } catch (err) { segs = null; }
      if (segs && segs.length) {
        var nr = T.normRuns(segs, multi);
        var styled = nr.some(function (o) { return !!(o.c || o.size || o.weight || o.font || o.i || o.u || o.s || o.hl || o.sp || o.va); });
        if (styled && T.runsText(nr) === txt) runs = nr;
      }
      T.setRunsOf(block, path, runs);
    }
    refreshBlock(block);
    renderInspector();
  }

  /* ============================ 结构操作 ============================ */

  function moveBlock(bid, dir) {
    var loc = locate(bid);
    if (!loc) return;
    var fs = state.doc.floors;
    var target = loc.bi + dir;
    if (target >= 0 && target < loc.floor.blocks.length) {
      var tmp = loc.floor.blocks[loc.bi];
      loc.floor.blocks[loc.bi] = loc.floor.blocks[target];
      loc.floor.blocks[target] = tmp;
    } else {
      var other = fs[loc.fi + dir];
      if (!other) return;
      loc.floor.blocks.splice(loc.bi, 1);
      if (dir < 0) other.blocks.push(loc.block);
      else other.blocks.unshift(loc.block);
    }
    render('drag');
  }

  function duplicateBlock(bid) {
    var loc = locate(bid);
    if (!loc) return;
    var cp = T.clone(loc.block);
    cp.id = T.uid('b');
    loc.floor.blocks.splice(loc.bi + 1, 0, cp);
    render();
    select(cp.id);
  }

  function removeBlock(bid) {
    var loc = locate(bid);
    if (!loc) return;
    loc.floor.blocks.splice(loc.bi, 1);
    if (state.selBlock === bid) state.selBlock = null;
    render();
  }

  function addBlock(compKey, floorId, index) {
    var floor = getFloor(floorId) || state.doc.floors[state.doc.floors.length - 1];
    if (!floor) { addFloor('blank'); floor = state.doc.floors[state.doc.floors.length - 1]; }
    var b = T.makeBlock(compKey, 100);
    if (state.onBlockAdded) state.onBlockAdded(b);
    var at = (index == null) ? floor.blocks.length : index;
    floor.blocks.splice(at, 0, b);
    render();
    select(b.id);
    scrollToBlock(b.id);
    return b;
  }

  function addBlockObject(block, floorId, index) {
    if (!block || !block.tpl) return null;
    var floor = getFloor(floorId) || state.doc.floors[state.doc.floors.length - 1];
    if (!floor) { addFloor('blank'); floor = state.doc.floors[state.doc.floors.length - 1]; }
    var b = T.clone(block);
    b.id = T.uid('b');
    var at = (index == null) ? floor.blocks.length : index;
    floor.blocks.splice(at, 0, b);
    render();
    select(b.id);
    scrollToBlock(b.id);
    return b;
  }

  function moveBlockTo(bid, fid, beforeId) {
    var loc = locate(bid);
    var dest = getFloor(fid);
    if (!loc || !dest) return;
    if (beforeId === bid) return;
    var at = beforeId ? blockIndex(dest, beforeId) : dest.blocks.length;
    if (at < 0) at = dest.blocks.length;
    loc.floor.blocks.splice(loc.bi, 1);
    if (loc.floor === dest && loc.bi < at) at -= 1;
    dest.blocks.splice(at, 0, loc.block);
    render('drag');
    select(bid);
  }

  function setSpan(bid, span) {
    var loc = locate(bid);
    if (!loc) return;
    loc.block.span = span;
    refreshBlock(loc.block);
    renderInspector();
  }

  function addFloor(presetKey, at) {
    var f = T.floorFromPreset(presetKey || 'blank');
    var idx = (at == null) ? state.doc.floors.length : at;
    state.doc.floors.splice(idx, 0, f);
    render();
    selectFloor(f.id);
    return f;
  }

  function addFloorObject(floor, at) {
    if (!floor) return null;
    var f = T.clone(floor);
    f.id = T.uid('f');
    (f.blocks || []).forEach(function (b) { b.id = T.uid('b'); });
    var idx = (at == null) ? state.doc.floors.length : at;
    state.doc.floors.splice(idx, 0, f);
    render();
    selectFloor(f.id);
    return f;
  }

  /* 批量插入（多层版式组件）：一次 splice 全部楼层，只重绘一次 */
  function addFloorObjects(list, at) {
    if (!list || !list.length) return [];
    var fs = state.doc.floors;
    var idx = (at == null) ? fs.length : Math.max(0, Math.min(fs.length, at));
    var made = [];
    list.forEach(function (floor) {
      if (!floor) return;
      var f = T.clone(floor);
      f.id = T.uid('f');
      (f.blocks || []).forEach(function (b) { b.id = T.uid('b'); });
      fs.splice(idx + made.length, 0, f);
      made.push(f);
    });
    if (!made.length) return [];
    render();
    selectFloor(made[0].id);
    return made;
  }

  function duplicateFloor(fid) {
    var loc = floorIndex(fid);
    if (loc < 0) return;
    var src = state.doc.floors[loc];
    var cp = T.clone(src);
    cp.id = T.uid('f');
    (cp.blocks || []).forEach(function (b) { b.id = T.uid('b'); });
    state.doc.floors.splice(loc + 1, 0, cp);
    render();
    selectFloor(cp.id);
  }

  function removeFloor(fid) {
    var i = floorIndex(fid);
    if (i < 0) return;
    state.doc.floors.splice(i, 1);
    state.selFloors = (state.selFloors || []).filter(function (x) { return x !== fid; });
    if (state.selFloor === fid) state.selFloor = state.selFloors.length ? state.selFloors[state.selFloors.length - 1] : null;
    if (state.selBlock && !locate(state.selBlock)) state.selBlock = null;
    render();
  }

  function moveFloor(fid, dir) {
    var i = floorIndex(fid);
    if (i < 0) return;
    var j = i + dir;
    var fs = state.doc.floors;
    if (j < 0 || j >= fs.length) return;
    var tmp = fs[i];
    fs[i] = fs[j];
    fs[j] = tmp;
    render();
    selectFloor(fid);
  }

  function changeShell(fid, shellKey) {
    var i = floorIndex(fid);
    if (i < 0) return;
    if (!T.shellMap[shellKey]) return;
    state.doc.floors[i].tpl = shellKey;
    render();
  }

  function setFloorType(fid, type) {
    var i = floorIndex(fid);
    if (i < 0) return false;
    if (type !== 'hero' && type !== 'hot' && type !== 'normal' && type !== 'risk') return false;
    /* 头图楼层全图唯一：已经有别的头图时不再重复设置 */
    if (type === 'hero' && heroFloorId() && heroFloorId() !== fid) return false;
    state.doc.floors[i].type = type;
    render();
    return true;
  }

  /* 找到当前唯一的头图楼层（老数据可能只有 tpl 没有 type） */
  function heroFloorId() {
    var floors = (state.doc && state.doc.floors) || [];
    for (var i = 0; i < floors.length; i++) {
      var f = floors[i];
      if (f && (f.type === 'hero' || f.tpl === 'floor-hero')) return f.id;
    }
    return '';
  }

  /* 按楼层类型新增一层：一律「纯空白楼层」——不带预设里那些标题/正文/图表/数据来源，
     让用户从右侧组件库自己挑组件摆。头图楼层只需一张可换的图片位（AI 套风格时在这张图上重绘文字）。
     新增后把 type 设成目标类型，套风格时按这个 type 匹配对应的头图/热点/普通卡片皮。 */
  function addFloorOfType(type) {
    if (type !== 'hero' && type !== 'hot' && type !== 'normal' && type !== 'risk') return null;
    /* 整张长图只能有一个头图楼层 */
    if (type === 'hero' && heroFloorId()) return null;
    var shell = { hero: 'floor-hero', hot: 'floor-card', normal: 'floor-card', risk: 'floor-plain' }[type];
    var f = {
      id: T.uid('f'),
      tpl: shell,
      preset: 'blank',
      freq: (type === 'risk' || type === 'hero') ? 'fixed' : 'mid',
      lock: (type === 'risk' || type === 'hero') ? 'fixed' : 'stage',
      type: type,
      blocks: []
    };
    if (type === 'hero') {
      /* 头图楼层放一个空图片位，可上传/换图；不写死文字 */
      f.blocks = [T.makeBlock('image-slot', 100, null)];
    }
    var idx = state.doc.floors.length;
    /* 头图固定加在最上面；风险提示固定沉到底部；其它类型追加到末尾 */
    if (type === 'hero') idx = 0;
    else if (type === 'risk') {
      while (idx > 0 && state.doc.floors[idx - 1] && state.doc.floors[idx - 1].type === 'risk') idx--;
    }
    state.doc.floors.splice(idx, 0, f);
    render();
    selectFloor(f.id);
    return f;
  }

  function scrollToBlock(bid) {
    var el = state.page.querySelector('[data-block="' + bid + '"]');
    if (!el) return;
    var stage = state.page.closest('.push-stage');
    if (stage) {
      var er = el.getBoundingClientRect();
      var sr = stage.getBoundingClientRect();
      stage.scrollTop += (er.top + er.height / 2) - (sr.top + sr.height / 2);
      reposition();
      return;
    }
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'auto' });
  }

  /* ============================ 拖拽 ============================ */

  /* 边缘自动滚动：拖到画布上下边缘附近时，滚动条自己走，不用来回松手 */
  var autoScroll = { raf: 0, dir: 0 };

  function autoScrollTick() {
    autoScroll.raf = 0;
    if (!autoScroll.dir || !state.page) return;
    var stage = state.page.closest('.push-stage');
    if (!stage) { autoScroll.dir = 0; return; }
    var before = stage.scrollTop;
    stage.scrollTop += autoScroll.dir;
    if (stage.scrollTop === before) { autoScroll.dir = 0; return; }
    autoScroll.raf = requestAnimationFrame(autoScrollTick);
  }

  function setAutoScroll(dir) {
    autoScroll.dir = dir;
    if (dir && !autoScroll.raf) autoScroll.raf = requestAnimationFrame(autoScrollTick);
    if (!dir && autoScroll.raf) { cancelAnimationFrame(autoScroll.raf); autoScroll.raf = 0; }
  }

  function stopAutoScroll() { setAutoScroll(0); }

  function updateAutoScroll(clientY) {
    if (!state.page || !state.editing) { stopAutoScroll(); return; }
    var stage = state.page.closest('.push-stage');
    if (!stage) { stopAutoScroll(); return; }
    var sr = stage.getBoundingClientRect();
    var EDGE = 90;
    var dir = 0;
    if (clientY < sr.top + EDGE) dir = -Math.ceil((sr.top + EDGE - clientY) / 5);
    else if (clientY > sr.bottom - EDGE) dir = Math.ceil((clientY - (sr.bottom - EDGE)) / 5);
    setAutoScroll(Math.max(-18, Math.min(18, dir)));
  }

  /* 跨楼层提示：拖动悬停到别的楼层时，在光标旁提示「移至：楼层名」 */
  function dropTip(text, x, y) {
    var tip = state.dropTip;
    if (!text) {
      if (tip && tip.parentNode) tip.parentNode.removeChild(tip);
      state.dropTip = null;
      return;
    }
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'ps-drop-tip';
      document.body.appendChild(tip);
      state.dropTip = tip;
    }
    if (tip.textContent !== text) tip.textContent = text;
    tip.style.left = Math.round(x + 16) + 'px';
    tip.style.top = Math.round(y + 18) + 'px';
  }

  function clearDrop() {
    if (state.drop && state.drop.line && state.drop.line.parentNode) {
      state.drop.line.parentNode.removeChild(state.drop.line);
    }
    state.drop = null;
    dropTip('');
  }

  function pickBefore(flow, x, y) {
    var blocks = Array.prototype.slice.call(flow.querySelectorAll(':scope > .ps-block'));
    for (var i = 0; i < blocks.length; i++) {
      var r = blocks[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return blocks[i];
      if (y < r.bottom && x < r.left + r.width / 2) return blocks[i];
    }
    return null;
  }

  function showDrop(flow, beforeEl) {
    if (!state.drop || state.drop.flow !== flow) {
      clearDrop();
      var line = document.createElement('div');
      line.className = 'ps-drop-line';
      line.style.flex = '0 0 100%';
      /* 落点空隙按被拖组件的高度撑开，松手后的落位和视觉预览一致 */
      var h = state.drag && state.drag.height ? state.drag.height : 56;
      line.style.height = Math.round(Math.max(36, Math.min(220, h))) + 'px';
      state.drop = { flow: flow, line: line, beforeId: null };
    }
    var lineEl = state.drop.line;
    if (beforeEl) flow.insertBefore(lineEl, beforeEl);
    else flow.appendChild(lineEl);
    state.drop.beforeId = beforeEl ? beforeEl.getAttribute('data-block') : null;
  }

  /* ============================ 属性面板 ============================ */

  function el(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function rowsToText(block, arr) {
    arr = arr || [];
    return arr.map(function (r) {
      if (block.tpl === 'table-ck') return [r.k].concat(r.vals || []).join(', ');
      if (block.tpl === 'chart-radar') return [r.name, r.value].join(', ');
      if (r.values && r.values.length != null) return [r.name].concat(r.values).join(', ');
      if (r.value != null) return [r.name, r.value].join(', ');
      if (r.k != null) return [r.k, r.v].join(', ');
      return String(r.name || '');
    }).join('\n');
  }

  function textToRows(block, txt) {
    var out = [];
    String(txt || '').split('\n').forEach(function (line) {
      if (!line.trim()) return;
      var parts = line.split(',');
      var name = (parts[0] || '').trim();
      var rest = parts.slice(1).map(function (s) { return s.trim(); }).filter(function (s) { return s !== ''; });
      if (block.tpl === 'table-ck') {
        out.push({ k: name, vals: parts.slice(1).map(function (s) { return s.trim(); }) });
      } else if (block.tpl === 'chart-radar') {
        out.push({ name: name, value: rest.join('/') });
      } else if (block.tpl === 'chart-donut') {
        out.push({ name: name, value: Number(rest[0]) || 0 });
      } else if (block.tpl === 'chart-bar' || block.tpl === 'chart-line') {
        out.push({ name: name, values: rest.map(function (s) { var n = Number(s); return isFinite(n) ? n : 0; }) });
      } else {
        out.push({ name: name, value: rest.join(', ') });
      }
    });
    return out;
  }

  function fieldNode(block, f, comp) {
    if (window.CompLib && CompLib.fieldNode) {
      var node = CompLib.fieldNode(comp || { key: block.tpl, fields: [] }, f, block.content, function (light) {
        /* 「内容」里改了文本对齐 / 行高，就把「排版」留下的同名 style 清掉，
           否则旧值会一直挂在 doc 里，下次保存 / 重开后又会把新选择压回去 */
        if (f.k === 'align' || f.k === 'lh') {
          var sk = f.k === 'align' ? 'align' : 'line';
          if (block.style && Object.prototype.hasOwnProperty.call(block.style, sk)) {
            delete block.style[sk];
            if (!Object.keys(block.style).length) delete block.style;
          }
        }
        refreshBlock(block);
        if (!light) renderInspector();
      }, block);
      node.classList.add('ps-field');
      return node;
    }
    var wrap = el('div', 'ps-field');
    wrap.appendChild(el('label', null, f.label));
    var val = T.getPath(block.content, f.k);

    if (f.type === 'lines') {
      if (f.csv) {
        var ta = document.createElement('textarea');
        ta.value = rowsToText(block, val || []);
        ta.spellcheck = false;
        var timer = null;
        ta.addEventListener('input', function () {
          if (timer) clearTimeout(timer);
          timer = setTimeout(function () {
            if (!block.content) block.content = {};
            var prevRows = T.getPath(block.content, f.k) || [];
            var nextRows = textToRows(block, ta.value);
            nextRows.forEach(function (r, i) {
              var p = prevRows[i];
              if (!p) return;
              Object.keys(p).forEach(function (k) { if (r[k] === undefined) r[k] = p[k]; });
            });
            T.setPath(block.content, f.k, nextRows);
            refreshBlock(block);
          }, 150);
        });
        wrap.appendChild(ta);
        if (!f.hint) wrap.appendChild(el('div', 'hint', '每行一条：名称, 数值, 数值…'));
      } else {
        var arr = val || [];
        var grid = el('div');
        arr.forEach(function (item, i) {
          var row = el('div', 'ps-row-grid');
          (f.cols || []).forEach(function (col, ci) {
            var inp = document.createElement('input');
            inp.value = item[col] == null ? '' : item[col];
            inp.placeholder = (f.heads && f.heads[ci]) || col;
            inp.addEventListener('input', function () {
              item[col] = inp.value;
              refreshBlock(block);
            });
            row.appendChild(inp);
          });
          var del = el('button', 'ps-row-del', '×');
          del.type = 'button';
          del.title = '删掉这一行';
          del.addEventListener('click', function () {
            arr.splice(i, 1);
            T.setPath(block.content, f.k, arr);
            refreshBlock(block);
            renderInspector();
          });
          row.appendChild(del);
          grid.appendChild(row);
        });
        var add = el('button', 'ps-row-add', '＋ 加一行');
        add.type = 'button';
        add.addEventListener('click', function () {
          var blank = {};
          (f.cols || []).forEach(function (col) { blank[col] = ''; });
          arr.push(blank);
          T.setPath(block.content, f.k, arr);
          refreshBlock(block);
          renderInspector();
        });
        grid.appendChild(add);
        wrap.appendChild(grid);
      }
      return wrap;
    }

    if (f.type === 'area') {
      var area = document.createElement('textarea');
      area.value = val == null ? '' : val;
      area.addEventListener('input', function () {
        if (!block.content) block.content = {};
        T.setPath(block.content, f.k, area.value);
        refreshBlock(block);
      });
      wrap.appendChild(area);
    } else {
      var input = document.createElement('input');
      input.type = 'text';
      input.value = val == null ? '' : val;
      input.addEventListener('input', function () {
        if (!block.content) block.content = {};
        T.setPath(block.content, f.k, input.value);
        refreshBlock(block);
      });
      wrap.appendChild(input);
    }
    if (f.hint) wrap.appendChild(el('div', 'hint', f.hint));
    return wrap;
  }

  function heroImageField(floor) {
    var box = el('div', 'ps-hero-set');

    var sub = el('div', 'ps-insp-sub');
    sub.appendChild(el('span', null, '头图图片'));
    box.appendChild(sub);

    var thumb = el('div', 'ps-hero-thumb');
    if (floor.heroimg) {
      var thumbImg = document.createElement('img');
      thumbImg.src = floor.heroimg;
      thumbImg.alt = '';
      thumb.appendChild(thumbImg);
    } else {
      thumb.style.display = 'flex';
      thumb.style.alignItems = 'center';
      thumb.style.justifyContent = 'center';
      thumb.style.minHeight = '64px';
      var emptyTip = el('i', null, '还没有上传头图，可直接点画布里的图片位上传');
      emptyTip.style.fontStyle = 'normal';
      emptyTip.style.fontSize = '12px';
      emptyTip.style.color = '#93A0B6';
      thumb.appendChild(emptyTip);
    }
    box.appendChild(thumb);

    var row = el('div', 'ps-hero-btns');

    var upBtn = el('button', 'ps-mini-btn', '上传图片');
    upBtn.type = 'button';
    var file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.style.display = 'none';
    upBtn.addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      var C = window.CompLib;
      if (!C || !C.imageFileToDataUrl) { toast('图片处理模块还没加载好，刷新页面再试'); return; }
      C.imageFileToDataUrl(f, 1080).then(function (url) {
        floor.heroimg = url;
        if (floor.heromask == null) floor.heromask = true;
        render();
      }).catch(function (e) { toast('上传失败：' + (e && e.message ? e.message : e)); });
    });
    row.appendChild(upBtn);
    row.appendChild(file);

    var pickBtn = el('button', 'ps-mini-btn', '从素材库选');
    pickBtn.type = 'button';
    pickBtn.addEventListener('click', function () {
      var C = window.CompLib;
      if (!C || !C.pickImage) { toast('素材库模块还没加载好，刷新页面再试'); return; }
      C.pickImage(function (url) {
        floor.heroimg = url;
        if (floor.heromask == null) floor.heromask = true;
        render();
      });
    });
    row.appendChild(pickBtn);

    if (floor.heroimg) {
      var resetBtn = el('button', 'ps-mini-btn is-flat', '移除图片');
      resetBtn.type = 'button';
      resetBtn.addEventListener('click', function () { delete floor.heroimg; delete floor.heroFull; render(); });
      row.appendChild(resetBtn);
    }
    box.appendChild(row);

    var swField = el('div', 'ps-field');
    var swLabel = el('label', 'ps-switch');
    var sw = document.createElement('input');
    sw.type = 'checkbox';
    sw.checked = floor.heromask !== false;
    swLabel.appendChild(sw);
    swLabel.appendChild(el('span', null, '底部渐变成透明'));
    swField.appendChild(swLabel);
    box.appendChild(swField);

    /* 头图是一整张带字的成品图时，文字层必须能关掉 —— 否则标题块会叠在图片上出重影 */
    var tlField = el('div', 'ps-field');
    var tlLabel = el('label', 'ps-switch');
    var tl = document.createElement('input');
    tl.type = 'checkbox';
    tl.checked = !floor.heroFull;
    tlLabel.appendChild(tl);
    tlLabel.appendChild(el('span', null, '显示头图上的文字层'));
    tlField.appendChild(tlLabel);
    box.appendChild(tlField);
    tl.addEventListener('change', function () {
      if (tl.checked) delete floor.heroFull;
      else floor.heroFull = true;
      render();
    });

    var a = Number(floor.heromaskA);
    if (!isFinite(a)) a = 100;
    a = Math.max(0, Math.min(100, a));
    var h = Number(floor.heromaskH);
    if (!isFinite(h)) h = 160;
    h = Math.max(40, Math.min(600, h));

    var aField = el('div', 'ps-field');
    aField.appendChild(el('label', null, '透明程度'));
    var aRange = document.createElement('input');
    aRange.type = 'range';
    aRange.min = 0;
    aRange.max = 100;
    aRange.step = 5;
    aRange.value = a;
    var aNum = document.createElement('input');
    aNum.type = 'number';
    aNum.className = 'ps-num';
    aNum.min = 0;
    aNum.max = 100;
    aNum.step = 1;
    aNum.value = String(a);
    aField.appendChild(aRange);
    aField.appendChild(aNum);
    aField.appendChild(el('span', 'ps-num-unit', '%'));
    box.appendChild(aField);

    var hField = el('div', 'ps-field');
    hField.appendChild(el('label', null, '透明范围'));
    var hRange = document.createElement('input');
    hRange.type = 'range';
    hRange.min = 40;
    hRange.max = 600;
    hRange.step = 10;
    hRange.value = h;
    var hNum = document.createElement('input');
    hNum.type = 'number';
    hNum.className = 'ps-num';
    hNum.min = 40;
    hNum.max = 600;
    hNum.step = 1;
    hNum.value = String(Math.round(h));
    hField.appendChild(hRange);
    hField.appendChild(hNum);
    hField.appendChild(el('span', 'ps-num-unit', 'px'));
    box.appendChild(hField);

    function live() {
      var fe = state.page && state.page.querySelector('[data-floor="' + floor.id + '"]');
      if (!fe) return;
      var fig = fe.querySelector('.ps-heroimg');
      if (!fig) return;
      fig.style.setProperty('--ps-hm-h', Math.round(h) + 'px');
      fig.style.setProperty('--ps-hm-o', String((100 - a) / 100));
      fig.classList.toggle('has-hm', !!sw.checked && h > 0);
    }

    sw.addEventListener('change', function () {
      floor.heromask = sw.checked;
      if (floor.heromask && !(Number(floor.heromaskH) > 0)) floor.heromaskH = Math.round(h);
      live();
      emit();
    });

    aRange.addEventListener('input', function () {
      var n = Number(aRange.value);
      if (!isFinite(n)) return;
      a = Math.max(0, Math.min(100, Math.round(n)));
      aNum.value = String(a);
      floor.heromaskA = a;
      live();
      emit();
    });
    aRange.addEventListener('change', function () { render(); });
    aNum.addEventListener('input', function () {
      var raw = String(aNum.value == null ? '' : aNum.value).trim();
      if (!raw || raw === '-') return;
      var n = Number(raw);
      if (!isFinite(n)) return;
      a = Math.max(0, Math.min(100, Math.round(n)));
      aRange.value = String(a);
      floor.heromaskA = a;
      live();
      emit();
    });
    aNum.addEventListener('change', function () { render(); });

    hRange.addEventListener('input', function () {
      var n = Number(hRange.value);
      if (!isFinite(n)) return;
      h = Math.max(40, Math.min(600, Math.round(n)));
      hNum.value = String(h);
      floor.heromaskH = h;
      live();
      emit();
    });
    hRange.addEventListener('change', function () { render(); });
    hNum.addEventListener('input', function () {
      var raw = String(hNum.value == null ? '' : hNum.value).trim();
      if (!raw || raw === '-') return;
      var n = Number(raw);
      if (!isFinite(n)) return;
      h = Math.max(40, Math.min(600, Math.round(n)));
      hRange.value = String(h);
      floor.heromaskH = h;
      live();
      emit();
    });
    hNum.addEventListener('change', function () { render(); });

    return box;
  }

  /* 长图套用 v2：把套用时存在楼层上的原稿整层还原。
     只替换当前这一层，其他楼层不动；可再用 Ctrl+Z 撤销本次还原。 */
  function restoreFloorOriginal(fid) {
    var cur = getFloor(fid);
    if (!cur || !cur._applyOriginal) { toast('这一层没有套用前的备份'); return false; }
    var idx = floorIndex(fid);
    if (idx < 0) return false;
    var ok = window.confirm('还原本层？\n\n会把这一层恢复成套用前的组件、文字、图片与 Wind 绑定；当前这一层的 AI 版式 / 图片会被替换。其他楼层不受影响，还原后仍可按 Ctrl+Z 撤销。');
    if (!ok) return false;
    var original = T.clone(cur._applyOriginal);
    original.id = cur.id;
    /* 原稿自身不应再带旧的还原备份，避免无限套娃；当前备份先临时挂回，便于撤销栈恢复 */
    state.doc.floors[idx] = original;
    state.selBlock = null;
    state.selFloor = original.id;
    emit('还原本层');
    render();
    toast('已还原本层；按 Ctrl+Z 可以回到还原前');
    return true;
  }

  function renderFloorInspector(right) {
    right.innerHTML = '';
    if (!state.selFloor) { right.hidden = true; return; }
    var floor = getFloor(state.selFloor);
    if (!floor) { right.innerHTML = ''; right.hidden = true; return; }

    var head = el('div', 'ps-insp-head');
    var back2 = inspBack(right);
    if (back2) head.appendChild(back2);
    head.appendChild(el('b', null, '楼层容器'));
    head.appendChild(el('span', 'tpl-tag', floor.tpl));
    right.appendChild(head);

    var meta = el('div', 'hint');
    meta.style.marginBottom = '10px';
    meta.textContent = (FREQ_LABEL[floor.freq] || '') + ' · ' + (floor.blocks || []).length + ' 个组件';
    right.appendChild(meta);

    /* 楼层间距：这一层与上一层的空隙（px），第一层没有上层不生效 */
    var gapDef = 26;
    var gapIdx = floorIndex(floor.id);
    var gapCur = Number(floor.gap);
    if (floor.gap == null || floor.gap === '' || !isFinite(gapCur)) gapCur = gapDef;
    gapCur = Math.max(0, Math.min(120, Math.round(gapCur)));
    var gapField = el('div', 'ps-field');
    gapField.appendChild(el('label', null, '楼层间距'));
    var gapRange = document.createElement('input');
    gapRange.type = 'range';
    gapRange.min = 0;
    gapRange.max = 120;
    gapRange.step = 2;
    gapRange.value = String(gapCur);
    var gapNum = document.createElement('input');
    gapNum.type = 'number';
    gapNum.className = 'ps-num';
    gapNum.min = 0;
    gapNum.max = 120;
    gapNum.step = 1;
    gapNum.value = String(gapCur);
    if (gapIdx <= 0) {
      gapRange.disabled = true;
      gapNum.disabled = true;
      gapRange.value = String(gapDef);
      gapNum.value = String(gapDef);
    } else {
      var applyGap = function (v) {
        var n = Number(v);
        if (!isFinite(n)) return;
        n = Math.max(0, Math.min(120, Math.round(n)));
        if (n === gapDef) delete floor.gap;
        else floor.gap = n;
        gapRange.value = String(n);
        gapNum.value = String(n);
        var fe = state.page && state.page.querySelector('[data-floor="' + floor.id + '"]');
        if (fe) {
          if (n === gapDef) fe.style.removeProperty('--floor-gap');
          else fe.style.setProperty('--floor-gap', n + 'px');
        }
        emit('floor-gap:' + floor.id);
      };
      gapRange.addEventListener('input', function () { applyGap(gapRange.value); });
      gapRange.addEventListener('change', function () { render(); });
      gapNum.addEventListener('input', function () {
        var raw = String(gapNum.value == null ? '' : gapNum.value).trim();
        if (!raw || raw === '-' || raw === '.') return;
        applyGap(raw);
      });
      gapNum.addEventListener('change', function () { render(); });
    }
    gapField.appendChild(gapRange);
    gapField.appendChild(gapNum);
    gapField.appendChild(el('span', 'ps-num-unit', 'px'));
    right.appendChild(gapField);
    var gapHint = el('div', 'hint');
    gapHint.style.marginBottom = '10px';
    gapHint.textContent = gapIdx <= 0
      ? '第一层没有上一层，楼层间距从第 2 层起生效'
      : '调整这一层与上一层的空隙，默认 26px';
    right.appendChild(gapHint);

    /* 本层组件：这里只做「选中 / 新增」，排序和复制删除统一交给左侧图层树与画布工具条，
       不再在这里重复第四套按钮 */
    var listSub = el('div', 'ps-insp-sub');
    listSub.appendChild(el('span', null, '本层组件 · ' + (floor.blocks || []).length));
    var addBtn = el('button', 'ps-insp-reset', '＋ 加组件');
    addBtn.type = 'button';
    addBtn.title = '往这一层插入组件（打开大屏组件库）';
    addBtn.addEventListener('click', function (ev) {
      ev.preventDefault();
      if (state.onPickComp) state.onPickComp(floor.id);
    });
    listSub.appendChild(addBtn);
    right.appendChild(listSub);

    var listHint = el('div', 'hint');
    listHint.style.marginBottom = '6px';
    listHint.textContent = '点一行即选中该组件；排序 / 复制 / 删除请用左侧图层树或画布上的组件工具条';
    right.appendChild(listHint);

    var blist = el('div', 'ps-blk-list');
    if (!(floor.blocks || []).length) {
      blist.appendChild(el('div', 'ps-blk-empty', '这一层还没有组件，点右上「＋ 加组件」'));
    }
    (floor.blocks || []).forEach(function (b, i) {
      var comp = T.compMap[b.tpl];
      var name = (comp && comp.name) || b.tpl || '组件';
      var text = blockHeading(b);
      var row = el('div', 'ps-blk-row');
      row.appendChild(el('i', 'ps-blk-no', String(i + 1)));
      row.appendChild(el('span', 'ps-blk-name', text || name));
      if (b.id === state.selBlock) row.classList.add('is-sel');
      row.addEventListener('click', function () { select(b.id); });
      blist.appendChild(row);
    });

    right.appendChild(blist);

    var shellNow = T.shellMap[floor.tpl] || null;
    var ftypeNow = R.floorTypeOf(floor, shellNow ? shellNow.pad : 'card');
    if (ftypeNow === 'hot') {
      var fsDef = 34;
      var cur = Number(floor.fsBadge) > 0 ? Number(floor.fsBadge) : fsDef;
      var fsField = el('div', 'ps-field');
      fsField.appendChild(el('label', null, '吊牌字号'));
      var fsRange = document.createElement('input');
      fsRange.type = 'range';
      fsRange.min = 12;
      fsRange.max = 96;
      fsRange.step = 2;
      fsRange.value = cur;
      var fsNum = document.createElement('input');
      fsNum.type = 'number';
      fsNum.className = 'ps-num';
      fsNum.min = 12;
      fsNum.max = 96;
      fsNum.step = 1;
      fsNum.value = String(cur);
      var applyFs = function (v) {
        var n = Number(v);
        if (!isFinite(n)) return;
        n = Math.max(12, Math.min(96, Math.round(n)));
        floor.fsBadge = n;
        fsRange.value = String(n);
        fsNum.value = String(n);
        var fe = state.page && state.page.querySelector('[data-floor="' + floor.id + '"]');
        if (fe) fe.style.setProperty('--ps-badge-fs', n + 'px');
        emit();
      };
      fsRange.addEventListener('input', function () { applyFs(fsRange.value); });
      fsRange.addEventListener('change', function () { render(); });
      fsNum.addEventListener('input', function () {
        var raw = String(fsNum.value == null ? '' : fsNum.value).trim();
        if (!raw || raw === '-') return;
        applyFs(raw);
      });
      fsNum.addEventListener('change', function () { render(); });
      fsField.appendChild(fsRange);
      fsField.appendChild(fsNum);
      fsField.appendChild(el('span', 'ps-num-unit', 'px'));
      right.appendChild(fsField);
    }

    if (ftypeNow === 'hero') right.appendChild(heroImageField(floor));

    if (floor._applyOriginal) {
      var restore = el('button', 'ps-insp-reset psa-restore-floor', '↩ 还原本层（套用前原稿）');
      restore.type = 'button';
      restore.title = '恢复成套用前的组件、文字、图片和 Wind 绑定；只影响这一层';
      restore.addEventListener('click', function () { restoreFloorOriginal(floor.id); });
      right.appendChild(restore);
      var rh = el('div', 'hint');
      rh.textContent = '这一层由「精装套用 / 高清直出」生成，原稿完整保留在本层备份里。';
      right.appendChild(rh);
    }

    T.shells.forEach(function (s) {
      var b = el('button', 'ps-preset-item');
      b.type = 'button';
      b.appendChild(el('span', null, s.name));
      b.appendChild(el('small', null, s.desc || ''));
      if (s.key === floor.tpl) b.style.borderColor = 'var(--accent-line)';
      b.addEventListener('click', function () { changeShell(floor.id, s.key); });
      right.appendChild(b);
    });
  }

  var APPEAR_FIELDS = [
    { k: 'fs', label: '整体缩放', type: 'range', min: 60, max: 180, step: 5, def: 100, unit: ' %', hint: '整块一起缩放（文字、图表、间距按同一比例），与上方文字条里的「字号 px」不是一回事；100% 为原始大小' },
    { k: 'bg', label: '组件底色', type: 'color', def: '#F6F8FB', hint: '点「无」就是透明，跟随楼层底色' },
    { k: 'border', label: '描边色', type: 'color', def: '#E4E8EF' },
    { k: 'radius', label: '圆角', type: 'range', min: 0, max: 40, step: 2, def: 0, unit: ' px' },
    { k: 'pad', label: '内边距', type: 'range', min: 0, max: 48, step: 2, def: 0, unit: ' px' },
    { k: 'alpha', label: '不透明度', type: 'range', min: 20, max: 100, step: 5, def: 100, unit: ' %' }
  ];

  function pruneStyle(s) {
    if (!s) return;
    Object.keys(s).forEach(function (k) {
      var v = s[k];
      if (v === '' || v == null) { delete s[k]; return; }
      if (k === 'radius' || k === 'pad') { if (!Number(v)) delete s[k]; return; }
      if (k === 'dx' || k === 'dy') {
        if (!isFinite(Number(v)) || !Number(v)) delete s[k];
        return;
      }
      if (k === 'fs') {
        if (!isFinite(Number(v)) || Number(v) === 100) delete s[k];
        return;
      }
      if (k === 'alpha') {
        if (!isFinite(Number(v)) || Number(v) >= 100) delete s[k];
      }
    });
  }

  function appearanceNode(block, f, target, commit) {
    var node = null;
    if (window.CompLib && CompLib.fieldNode) {
      node = CompLib.fieldNode({ key: 'appearance', fields: [] }, f, target, commit, block);
    } else {
      node = el('div', 'ps-field');
      node.appendChild(el('label', null, f.label));
      var inp = document.createElement('input');
      if (f.type === 'color') {
        inp.type = 'text';
        inp.value = target[f.k] || '';
        inp.placeholder = f.def || '';
        inp.addEventListener('input', function () {
          target[f.k] = inp.value.trim();
          commit();
        });
      } else {
        inp.type = 'range';
        inp.min = f.min;
        inp.max = f.max;
        inp.step = f.step;
        inp.value = target[f.k] != null ? target[f.k] : f.def;
        var numInp = document.createElement('input');
        numInp.type = 'number';
        numInp.className = 'ps-num';
        numInp.min = f.min;
        numInp.max = f.max;
        numInp.step = f.step;
        numInp.value = String(inp.value);
        var setV = function (v, fromBox) {
          var n = Number(v);
          if (!isFinite(n)) return;
          n = Math.max(Number(f.min), Math.min(Number(f.max), n));
          inp.value = String(n);
          if (!fromBox) numInp.value = String(n);
          target[f.k] = n;
          commit();
        };
        inp.addEventListener('input', function () { setV(inp.value, false); });
        numInp.addEventListener('input', function () {
          var raw = String(numInp.value == null ? '' : numInp.value).trim();
          if (!raw || raw === '-' || raw === '.') return;
          setV(raw, true);
        });
        node.appendChild(inp);
        node.appendChild(numInp);
        if (f.unit) node.appendChild(el('span', 'ps-num-unit', String(f.unit).trim()));
      }
    }
    if (!node.classList.contains('ps-field')) node.classList.add('ps-field');
    return node;
  }

  function renderAppearance(right, block) {
    var sub = el('div', 'ps-insp-sub');
    sub.appendChild(el('span', null, '外观 · 整个组件'));
    var reset = el('button', 'ps-insp-reset', '还原');
    reset.type = 'button';
    reset.title = '清掉底色、描边、圆角、内边距和不透明度';
    reset.addEventListener('click', function () {
      var keep = {};
      if (block.style) {
        if (Number(block.style.dx)) keep.dx = block.style.dx;
        if (Number(block.style.dy)) keep.dy = block.style.dy;
      }
      if (Object.keys(keep).length) block.style = keep;
      else delete block.style;
      refreshBlock(block);
      renderInspector();
    });
    sub.appendChild(reset);
    right.appendChild(sub);
    var target = block.style || {};
    var commit = function () {
      pruneStyle(target);
      if (Object.keys(target).length) block.style = target;
      else delete block.style;
      refreshBlock(block);
    };
    APPEAR_FIELDS.forEach(function (f) {
      right.appendChild(appearanceNode(block, f, target, commit));
    });
  }

  var POS_LIMIT = 300;

  /* 楼层内自由定位：dx 左右、dy 上下；0 会从 style 里清掉，不污染文档
     滑块拖动与直接输入px两种方式都可以 */
  function posRow(block, k, label) {
    var row = el('div', 'ps-pos-row');
    row.appendChild(el('span', 'ps-pos-lb', label));
    var inp = document.createElement('input');
    inp.type = 'range';
    inp.min = -POS_LIMIT;
    inp.max = POS_LIMIT;
    inp.step = 2;
    inp.value = String(Number(block.style && block.style[k]) || 0);
    var box = document.createElement('input');
    box.type = 'number';
    box.className = 'ps-num';
    box.min = -POS_LIMIT;
    box.max = POS_LIMIT;
    box.step = 1;
    box.value = inp.value;
    box.title = '可直接输入像素值，负数向左/向上';
    var paint = function (v, fromBox) {
      var n = Number(v);
      if (!isFinite(n)) return;
      n = Math.max(-POS_LIMIT, Math.min(POS_LIMIT, Math.round(n)));
      inp.value = String(n);
      if (!fromBox) box.value = String(n);
      var s = block.style || {};
      s[k] = n;
      pruneStyle(s);
      if (Object.keys(s).length) block.style = s;
      else delete block.style;
      refreshBlock(block);
    };
    inp.addEventListener('input', function () { paint(inp.value, false); });
    box.addEventListener('input', function () {
      var raw = String(box.value == null ? '' : box.value).trim();
      if (!raw || raw === '-') return;
      paint(raw, true);
    });
    box.addEventListener('change', function () {
      if (String(box.value == null ? '' : box.value).trim() === '') box.value = String(Number(inp.value) || 0);
    });
    row.appendChild(inp);
    row.appendChild(box);
    row.appendChild(el('span', 'ps-num-unit', 'px'));
    return row;
  }

  function positionWrap(block) {
    var wrap = el('div', 'ps-field ps-pos-field');
    var head = el('div', 'ps-pos-head');
    head.appendChild(el('label', null, '位置微调'));
    var reset = el('button', 'ps-insp-reset', '归位');
    reset.type = 'button';
    reset.title = '把组件放回它原来的位置';
    reset.addEventListener('click', function () {
      if (block.style) {
        delete block.style.dx;
        delete block.style.dy;
        if (!Object.keys(block.style).length) delete block.style;
      }
      refreshBlock(block);
      renderInspector();
    });
    head.appendChild(reset);
    wrap.appendChild(head);
    wrap.appendChild(posRow(block, 'dx', '左右'));
    wrap.appendChild(posRow(block, 'dy', '上下'));
    wrap.appendChild(el('div', 'hint', '选中组件后也可以直接按方向键微调，按住 Shift 每次 10px'));
    return wrap;
  }

  /* 段落级排版：对齐 / 行距 / 段前段后 / 缩进，统一写到 style，由渲染层作用在整块内容上 */
  var PARA_NUMS = [
    { k: 'line', label: '行距', min: 0.8, max: 3, step: 0.1, def: 1.5, unit: ' 倍' },
    { k: 'mt', label: '段前', min: 0, max: 80, step: 2, def: 0, unit: ' px' },
    { k: 'mb', label: '段后', min: 0, max: 80, step: 2, def: 0, unit: ' px' },
    { k: 'indent', label: '首行缩进', min: 0, max: 96, step: 2, def: 0, unit: ' px' },
    { k: 'pl', label: '左缩进', min: 0, max: 96, step: 2, def: 0, unit: ' px' },
    { k: 'hind', label: '悬挂缩进', min: 0, max: 96, step: 2, def: 0, unit: ' px' }
  ];

  function paraFieldOf(block, k) {
    var comp = T.compMap[block.tpl];
    var fs = (comp && comp.fields) || [];
    for (var i = 0; i < fs.length; i++) if (fs[i].k === k) return fs[i];
    return null;
  }

  /* 「排版」和「内容」里都有一份对齐 / 行高，必须显示同一个值，
     否则会出现两个按钮同时高亮、滑杆与画面不一致。
     取值顺序要和 render.js 的 paraResolved 完全一致：有对齐字段的组件以 content 为准 */
  function alignNow(block) {
    var f = paraFieldOf(block, 'align');
    var c = String((block.content && block.content.align) || '');
    if (f && /^(left|center|right|justify)$/.test(c)) return c;
    var a = String((block.style && block.style.align) || '');
    if (/^(left|center|right|justify)$/.test(a)) return a;
    if (/^(left|center|right|justify)$/.test(c)) return c;
    return f ? String(f.def || '') : '';
  }

  function alignSync(block, v) {
    var f = paraFieldOf(block, 'align');
    if (!f) return;
    if (!block.content) block.content = {};
    block.content.align = v || f.def || '';
  }

  function paraNumRow(block, f) {
    var row = el('div', 'ps-pos-row');
    row.appendChild(el('span', 'ps-pos-lb', f.label));
    var inp = document.createElement('input');
    inp.type = 'range';
    inp.min = f.min;
    inp.max = f.max;
    inp.step = f.step;
    /* 行距和文本组件的「行高」字段是同一个语义，两处必须显示同一个数 */
    var lf = f.k === 'line' ? paraFieldOf(block, 'lh') : null;
    var cur = NaN;
    if (lf) cur = Number(T.getPath(block.content, lf.k));
    if (!isFinite(cur) && block.style && block.style[f.k] != null && block.style[f.k] !== '') {
      cur = Number(block.style[f.k]);
    }
    if (!isFinite(cur)) cur = f.def;
    cur = Math.max(f.min, Math.min(f.max, cur));
    inp.value = String(cur);
    var box = document.createElement('input');
    box.type = 'number';
    box.className = 'ps-num';
    box.min = f.min;
    box.max = f.max;
    box.step = f.step;
    box.value = String(cur);
    box.title = '可直接输入数字' + (f.unit ? '（单位：' + String(f.unit).trim() + '）' : '');
    var paint = function (v, fromBox) {
      var n = Number(v);
      if (!isFinite(n)) return;
      n = Math.max(f.min, Math.min(f.max, n));
      n = Math.round(n / f.step) * f.step;
      n = Math.round(n * 1000) / 1000;
      inp.value = String(n);
      if (!fromBox) box.value = String(n);
      var s = block.style || {};
      if (f.k === 'line' ? n <= 0 : n === 0) delete s[f.k];
      else s[f.k] = n;
      if (Object.keys(s).length) block.style = s; else delete block.style;
      if (lf) {
        if (!block.content) block.content = {};
        block.content[lf.k] = isFinite(n) && n > 0 ? n : (lf.def != null ? lf.def : n);
      }
      refreshBlock(block);
    };
    inp.addEventListener('input', function () { paint(inp.value, false); });
    inp.addEventListener('change', function () { renderInspector(); });
    box.addEventListener('input', function () {
      var raw = String(box.value == null ? '' : box.value).trim();
      if (!raw || raw === '-') return;
      paint(raw, true);
    });
    box.addEventListener('change', function () {
      if (String(box.value == null ? '' : box.value).trim() === '') box.value = String(inp.value);
      renderInspector();
    });
    row.appendChild(inp);
    row.appendChild(box);
    row.appendChild(el('span', 'ps-num-unit', String(f.unit || '').trim()));
    return row;
  }

  function paraGroup(block) {
    var wrap = el('div', 'ps-field ps-pos-field');
    var head = el('div', 'ps-pos-head');
    head.appendChild(el('label', null, '段落排版'));
    var reset = el('button', 'ps-insp-reset', '还原');
    reset.type = 'button';
    reset.title = '清掉对齐、行距、段距与缩进';
    reset.addEventListener('click', function () {
      if (block.style) {
        ['align', 'line', 'mt', 'mb', 'indent', 'pl', 'hind'].forEach(function (k) {
          delete block.style[k];
        });
        if (!Object.keys(block.style).length) delete block.style;
      }
      var af = paraFieldOf(block, 'align');
      var lf = paraFieldOf(block, 'lh');
      if (block.content) {
        if (af) block.content.align = af.def;
        if (lf) block.content.lh = lf.def;
      }
      refreshBlock(block);
      renderInspector();
    });
    head.appendChild(reset);
    wrap.appendChild(head);

    var curAl = alignNow(block);
    var aRow = el('div', 'ps-pos-row');
    aRow.appendChild(el('span', 'ps-pos-lb', '对齐'));
    var seg = el('div', 'ps-spans');
    [['left', '左'], ['center', '中'], ['right', '右'], ['justify', '两端']].forEach(function (p) {
      var b = el('button', curAl === p[0] ? 'on' : '', p[1]);
      b.type = 'button';
      b.title = '整块内容对齐：' + p[1];
      b.addEventListener('click', function () {
        setBlockPara(block.id, 'align', p[0]);
      });
      seg.appendChild(b);
    });
    aRow.appendChild(seg);
    wrap.appendChild(aRow);

    PARA_NUMS.forEach(function (f) { wrap.appendChild(paraNumRow(block, f)); });
    return wrap;
  }

  /* 图片占位：画布上点占位框直接上传；先存进素材库拿稳定地址，失败再退回内嵌 data URL */  function uploadSlotImage(block) {
    var file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.style.display = 'none';
    document.body.appendChild(file);
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (file.parentNode) file.parentNode.removeChild(file);
      if (!f) return;
      var C = window.CompLib;
      if (!C || !C.imageFileToDataUrl) { toast('图片处理模块还没加载好，刷新页面再试'); return; }
      C.imageFileToDataUrl(f, 2160).then(function (dataUrl) {
        return fetch('/api/assets/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dataBase64: dataUrl,
            meta: { source: 'push', origin: 'manual', product: '推产品', position: '组件图片', tags: ['推产品'] }
          })
        }).then(function (r) { return r.ok ? r.json() : null; })
          .catch(function () { return null; })
          .then(function (j) {
            var asset = j && j.asset;
            var url = (asset && asset.id)
              ? ('/api/assets/file/' + encodeURIComponent(asset.id))
              : dataUrl;
            if (!block.content) block.content = {};
            block.content.src = url;
            refreshBlock(block);
            renderInspector();
            // 入库后自动打样式 / 内容类型标签，方便素材库统一筛选
            if (asset && window.AssetMeta && window.AssetMeta.autoTag) window.AssetMeta.autoTag(asset).catch(function () {});
          });
      }).catch(function (e) { toast('上传失败：' + (e && e.message ? e.message : e)); });
    });
    file.click();
  }

  /* 空头图楼层：画布上那块占位直接上传成楼层整图（heroimg），结果与属性页里的上传一致 */
  function uploadHeroImage(floor) {
    var file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.style.display = 'none';
    document.body.appendChild(file);
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (file.parentNode) file.parentNode.removeChild(file);
      if (!f) return;
      var C = window.CompLib;
      if (!C || !C.imageFileToDataUrl) { toast('图片处理模块还没加载好，刷新页面再试'); return; }
      C.imageFileToDataUrl(f, 1080).then(function (url) {
        floor.heroimg = url;
        if (floor.heromask == null) floor.heromask = true;
        render('hero');
      }).catch(function (e) { toast('上传失败：' + (e && e.message ? e.message : e)); });
    });
    file.click();
  }

  var INSP_FOLD_KEY = 'push.inspFold';

  function inspFoldState() {
    if (!state.inspFold) {
      var saved = null;
      try { saved = JSON.parse(localStorage.getItem(INSP_FOLD_KEY) || 'null'); } catch (e) { saved = null; }
      state.inspFold = (saved && typeof saved === 'object') ? saved : {};
    }
    return state.inspFold;
  }

  function inspFoldSet(key, open) {
    var f = inspFoldState();
    f[key] = !!open;
    try { localStorage.setItem(INSP_FOLD_KEY, JSON.stringify(f)); } catch (e) {}
  }

  function inspSection(key, title) {
    var sec = el('div', 'ps-sec');
    sec.setAttribute('data-sec', key);
    var head = el('button', 'ps-sec-head');
    head.type = 'button';
    head.appendChild(el('i', 'ps-sec-caret', '▸'));
    head.appendChild(el('span', 'ps-sec-name', title));
    head.appendChild(el('span', 'ps-sec-count', ''));
    var body = el('div', 'ps-sec-body');
    sec.appendChild(head);
    sec.appendChild(body);
    head.addEventListener('click', function () {
      var open = !sec.classList.contains('is-open');
      sec.classList.toggle('is-open', open);
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      inspFoldSet(key, open);
    });
    return { sec: sec, body: body, head: head };
  }

  /* 按字段标题过滤：关键词分词后全部命中才显示；搜索时强制展开所有命中分组 */
  function applyInspFilter(root) {
    var kw = String(state.inspQuery || '').trim().toLowerCase();
    var parts = kw ? kw.split(/\s+/) : [];
    var secs = root.querySelectorAll('.ps-sec');
    Array.prototype.forEach.call(secs, function (sec) {
      var body = sec.querySelector('.ps-sec-body');
      if (!body) return;
      var hits = 0;
      var total = 0;
      Array.prototype.forEach.call(body.children, function (item) {
        if (item.classList.contains('ps-insp-sub')) { item.hidden = false; return; }
        total += 1;
        var txt = String(item.textContent || '').toLowerCase();
        var show = true;
        for (var i = 0; i < parts.length; i++) {
          if (parts[i] && txt.indexOf(parts[i]) < 0) { show = false; break; }
        }
        item.hidden = !show;
        if (show) hits += 1;
      });
      var badge = sec.querySelector('.ps-sec-count');
      sec.hidden = !!kw && hits === 0;
      if (kw) {
        sec.classList.add('is-open');
        if (badge) badge.textContent = hits + '/' + total;
      } else {
        var open = inspFoldState()[sec.getAttribute('data-sec')] !== false;
        sec.classList.toggle('is-open', open);
        sec.querySelector('.ps-sec-head').setAttribute('aria-expanded', open ? 'true' : 'false');
        if (badge) badge.textContent = '';
      }
    });
  }

  function renderBlockInspector(right) {
    var block = R.findBlock(state.doc, state.selBlock);
    if (!block) { renderFloorInspector(right); return; }
    var comp = T.compMap[block.tpl];
    right.hidden = false;
    right.innerHTML = '';

    var head = el('div', 'ps-insp-head');
    var back1 = inspBack(right);
    if (back1) head.appendChild(back1);
    head.appendChild(el('b', null, comp ? comp.name : block.tpl));
    head.appendChild(el('span', 'tpl-tag', block.tpl));
    right.appendChild(head);

    var search = el('div', 'ps-insp-search');
    var searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索属性：字号 / 对齐 / 底色 …';
    searchInput.value = state.inspQuery || '';
    searchInput.addEventListener('input', function () {
      state.inspQuery = searchInput.value;
      applyInspFilter(right);
    });
    search.appendChild(searchInput);
    right.appendChild(search);

    function addSection(key, title) {
      var s = inspSection(key, title);
      right.appendChild(s.sec);
      return s;
    }

    var sLayout = addSection('layout', '版式');
    var spanWrap = el('div', 'ps-field');
    spanWrap.appendChild(el('label', null, '宽度占比'));
    var spans = el('div', 'ps-spans');
    SPANS.forEach(function (s) {
      var b = el('button', null, s >= 100 ? '通栏' : (s >= 50 ? '半栏' : (s >= 33 ? '三分之一' : '四分之一')));
      b.type = 'button';
      if (Math.abs((Number(block.span) || 100) - s) < 1) b.className = 'on';
      b.addEventListener('click', function () { setSpan(block.id, s); });
      spans.appendChild(b);
    });
    spanWrap.appendChild(spans);
    sLayout.body.appendChild(spanWrap);
    sLayout.body.appendChild(positionWrap(block));

    var sPara = addSection('para', '排版');
    sPara.body.appendChild(paraGroup(block));

    var sLook = addSection('look', '外观');
    renderAppearance(sLook.body, block);

    if (window.PushBind && window.PushBind.renderPanel) {
      var sBind = addSection('bind', '数据源');
      window.PushBind.renderPanel(sBind.body, block);
    }

    var sFields = addSection('fields', '内容');
    if (!comp || !comp.fields.length) {
      sFields.body.appendChild(el('div', 'hint', '这个组件没有可填内容。'));
    } else {
      comp.fields.forEach(function (f) {
        sFields.body.appendChild(fieldNode(block, f, comp));
      });
    }

    applyInspFilter(right);
  }

  function inspBack(right) {
    if (!isDocked(right)) return null;
    var b = el('button', 'ps-insp-back', '← 返回');
    b.type = 'button';
    b.title = '收起属性面板，回到楼层与数据源';
    b.addEventListener('click', function () { selectFloor(null); });
    return b;
  }

  /* 属性面板固定停靠在左栏，不再跟着画布浮动；滚动/缩放时只需把工具条重新停靠一次。
     对外仍保留 reposition 这个名字，push.js 里的滚动、缩放回调无需改动。 */
  function reposition() {
    dockTools();
  }

  /* 属性面板会被整体重建：重建前记住焦点所在的控件和滚动位置，重建后放回去，
     否则拖数值时每动一下就丢焦点、面板滚回顶部，用起来像被抢了操作 */
  function inspFocusPath(root) {
    var node = document.activeElement;
    if (!root || !node || node === root || !root.contains(node)) return null;
    var path = [];
    var cur = node;
    while (cur && cur !== root) {
      var parent = cur.parentNode;
      if (!parent) return null;
      var idx = Array.prototype.indexOf.call(parent.children, cur);
      if (idx < 0) return null;
      path.unshift(idx);
      cur = parent;
    }
    if (cur !== root) return null;
    var caret = -1;
    try {
      if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') caret = node.selectionStart;
    } catch (e) { caret = -1; }
    return { path: path, caret: caret };
  }

  function inspNodeAt(root, path) {
    var cur = root;
    for (var i = 0; i < (path || []).length; i++) {
      if (!cur || !cur.children) return null;
      cur = cur.children[path[i]];
      if (!cur) return null;
    }
    return cur;
  }

  function renderInspector() {
    var right = state.right;
    if (!right) return;
    var keep = inspFocusPath(right);
    var keepTop = right.scrollTop;
    if (!state.selBlock && !state.selFloor) {
      if (isDocked(right)) {
        right.hidden = false;
        right.innerHTML = '<div class="ps-insp-empty">在画布或左侧图层里点选楼层 / 组件<br>这里会显示它的全部设置</div>';
      } else {
        right.hidden = true;
        right.innerHTML = '';
      }
    } else {
      right.hidden = false;
      if (state.selBlock) renderBlockInspector(right);
      else renderFloorInspector(right);
    }
    if (keep) {
      var node = inspNodeAt(right, keep.path);
      if (node && typeof node.focus === 'function') {
        try {
          node.focus({ preventScroll: true });
          if (keep.caret >= 0 && (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA')) {
            node.setSelectionRange(keep.caret, keep.caret);
          }
        } catch (e) { /* 控件已不存在就放弃恢复 */ }
      }
    }
    if (right.scrollTop !== keepTop) right.scrollTop = keepTop;
  }

  /* ============================ 事件绑定 ============================ */

  function bindPage() {
    var page = state.page;
    /* 同一个画布节点只绑一次：反复 init 会造成一次点击跑多遍 */
    if (!page || page.__psBound) return;
    page.__psBound = true;

    page.addEventListener('click', function (e) {
      if (!state.editing) return;
      if (e.target.closest('.ps-tools') || e.target.closest('.ps-float-bar')) return;
      if (e.target.closest('.ps-e') && e.target.closest('.ps-e').isContentEditable) return;
      var slotEl = e.target.closest('.ps-slot');
      if (slotEl) {
        var slotHost = slotEl.closest('[data-block]');
        var sbid = slotHost ? slotHost.getAttribute('data-block') : null;
        if (sbid) {
          select(sbid);
          if (state.onPane) state.onPane('props');
          if (slotEl.classList.contains('is-empty') || e.target.closest('[data-slot-swap]')) {
            var sb = R.findBlock(state.doc, sbid);
            if (sb) uploadSlotImage(sb);
          }
          return;
        }
      }
      var hb = e.target.closest('[data-hero-blank]');
      if (hb) {
        var hfe = hb.closest('[data-floor]');
        var hfid = hfe ? hfe.getAttribute('data-floor') : '';
        var hfloor = hfid ? getFloor(hfid) : null;
        if (hfloor) {
          selectFloor(hfid);
          if (state.onPane) state.onPane('props');
          uploadHeroImage(hfloor);
          return;
        }
      }
      var be = e.target.closest('[data-block]');
      if (be) {
        select(be.getAttribute('data-block'));
        if (state.onPane) state.onPane('props');
        /* 自由版式块：点它的内容直接进编辑器。
           以前只有右上角那个「编辑」按钮能进，用户点图表 / 点文字什么都没发生，
           看起来就像「点进去没有编辑栏」。工具条上的按钮保留，两条路都能进。 */
        var fbe = e.target.closest('.ps-free');
        if (fbe && !e.target.closest('.ps-free-blank') && window.PushFreeEdit) {
          var fbid = be.getAttribute('data-block');
          var fLoc = locate(fbid);
          if (fLoc && fLoc.block && fLoc.block.tpl === 'free-html') {
            e.preventDefault();
            window.PushFreeEdit.open(fLoc.block, function (content) {
              fLoc.block.content = content;
              render();
              emit('freeedit');
            });
          }
        }
        return;
      }
      var fe = e.target.closest('[data-floor]');
      if (fe) {
        var fid = fe.getAttribute('data-floor');
        selectFloor(fid, e.shiftKey || e.ctrlKey || e.metaKey);
        /* 点有图的头图直接进 AI 面板（重绘 / 换图）；空头图仍留在属性页上传 */
        var heroOn = false;
        var fls = (state.doc && state.doc.floors) || [];
        for (var fi = 0; fi < fls.length; fi++) {
          if (fls[fi] && fls[fi].id === fid) { heroOn = fls[fi].type === 'hero' && !!fls[fi].heroimg; break; }
        }
        if (state.onPane) state.onPane(heroOn ? 'ai' : 'props');
        return;
      }
      /* 点画布空白不再清掉选中：想取消选中按 Esc，避免刚选好组件、随手点一下就没了 */
    });

    if (!keyBound) {
    keyBound = true;
    document.addEventListener('keydown', function (e) {
      if (!state.editing) return;
      var t = e.target;
      var tag = t && t.tagName ? t.tagName : '';
      var typing = !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tag)));

      if (e.key === 'Escape' && !typing) {
        if (state.selBlock || state.selFloor) {
          e.preventDefault();
          state.selBlock = null;
          state.selFloor = null;
          state.selFloors = [];
          paintSelection();
          renderInspector();
          dockTools();
        }
        if (window.PushBind && PushBind.hideSelbar) PushBind.hideSelbar();
        return;
      }

      /* 方向键微调改成 Alt + 方向：光按方向键留给浏览器的滚动 / 光标移动，
         免得「想滚一下画布」却把组件挪了 2px */
      if (!state.selBlock) return;
      if (e.ctrlKey || e.metaKey || !e.altKey) return;
      if (typing) return;
      var dx = 0, dy = 0;
      if (e.key === 'ArrowLeft') dx = -1;
      else if (e.key === 'ArrowRight') dx = 1;
      else if (e.key === 'ArrowUp') dy = -1;
      else if (e.key === 'ArrowDown') dy = 1;
      else return;
      e.preventDefault();
      var block = R.findBlock(state.doc, state.selBlock);
      if (!block) return;
      var step = (e.shiftKey ? 10 : 2);
      var s = block.style || {};
      if (dx) s.dx = Math.max(-POS_LIMIT, Math.min(POS_LIMIT, (Number(s.dx) || 0) + dx * step));
      if (dy) s.dy = Math.max(-POS_LIMIT, Math.min(POS_LIMIT, (Number(s.dy) || 0) + dy * step));
      pruneStyle(s);
      if (Object.keys(s).length) block.style = s;
      else delete block.style;
      refreshBlock(block);
      renderInspector();
    });
    }

    page.addEventListener('dblclick', function (e) {
      if (!state.editing) return;
      var target = e.target.closest('.ps-e');
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();
      /* 浏览器没自动选词时（组件块带 draggable）手动把双击位置的词选中 */
      var sel = window.getSelection();
      var hasSel = sel && sel.rangeCount && !sel.isCollapsed
        && target.contains(sel.anchorNode) && target.contains(sel.focusNode);
      /* 长段中文里浏览器常把整段当成一个「词」全选，
         一进编辑整段就变蓝（看着像自动加了蓝底）。选中范围几乎等于全文时，
         改用我们自己的断词规则，只选双击位置的那个词 */
      if (hasSel) {
        var allTxt = String(target.innerText || '').replace(/\s+/g, '');
        var pickTxt = '';
        try { pickTxt = String(sel.toString() || ''); } catch (errPick) { pickTxt = ''; }
        pickTxt = pickTxt.replace(/\s+/g, '');
        if (!allTxt || pickTxt.length >= allTxt.length) hasSel = false;
      }
      if (!hasSel) selectWordAt(target, e.clientX, e.clientY);
      beginEdit(target, e);
    });

    page.addEventListener('dragover', function (e) {
      if (!state.editing) return;
      updateAutoScroll(e.clientY);
      var flow = e.target.closest('.ps-flow');
      if (!flow) { dropTip(''); return; }
      e.preventDefault();
      /* 从右侧组件库拖进来属于「复制」，拖动画布里的块才是「移动」；
         两者 dropEffect 必须与实际 effectAllowed 匹配，否则浏览器直接拒绝落下 */
      var copyDrag = false;
      try {
        var types = e.dataTransfer.types || [];
        for (var ti = 0; ti < types.length; ti++) {
          var tp = String(types[ti] || '');
          if (tp === 'text/ps-compitem' || tp === 'text/ps-comp') { copyDrag = true; break; }
        }
      } catch (err) { /* 部分浏览器拿不到 types，按移动处理 */ }
      e.dataTransfer.dropEffect = copyDrag ? 'copy' : 'move';
      showDrop(flow, pickBefore(flow, e.clientX, e.clientY));
      var floorEl = flow.closest('[data-floor]');
      var fid2 = floorEl ? floorEl.getAttribute('data-floor') : null;
      if (state.drag && fid2 && state.drag.fromFloor && fid2 !== state.drag.fromFloor) {
        var fl = getFloor(fid2);
        var sh = fl ? (T.shellMap[fl.tpl] || null) : null;
        dropTip('移至：' + ((sh && sh.name) || '其他楼层'), e.clientX, e.clientY);
      } else {
        dropTip('');
      }
    });

    page.addEventListener('dragleave', function (e) {
      if (!e.target.closest('.ps-flow')) { clearDrop(); dropTip(''); }
      if (!e.relatedTarget || !page.contains(e.relatedTarget)) stopAutoScroll();
    });

    page.addEventListener('drop', function (e) {
      if (!state.editing) return;
      stopAutoScroll();
      dropTip('');
      var flow = e.target.closest('.ps-flow');
      if (!flow) return;
      e.preventDefault();
      var wasFlow = state.drop && state.drop.flow === flow ? state.drop : null;
      var itemJson = e.dataTransfer.getData('text/ps-compitem');
      var compKey = e.dataTransfer.getData('text/ps-comp');
      var bid = e.dataTransfer.getData('text/ps-block');
      var beforeId = wasFlow ? wasFlow.beforeId : null;
      var floorEl = flow.closest('[data-floor]');
      var fid = floorEl ? floorEl.getAttribute('data-floor') : null;
      clearDrop();
      if (!fid) return;
      if (itemJson) {
        try {
          var item = JSON.parse(itemJson);
          selectFloor(fid);
          if (window.PUSH && window.PUSH.insertComp) window.PUSH.insertComp(item, { direct: true });
        } catch (err) { /* 组件数据损坏时忽略 */ }
        return;
      }
      if (compKey) {
        var floor = getFloor(fid);
        var at = beforeId ? blockIndex(floor, beforeId) : (floor ? floor.blocks.length : 0);
        addBlock(compKey, fid, at);
      } else if (bid) {
        moveBlockTo(bid, fid, beforeId);
      }
    });
  }

  /* ============================ 对外 ============================ */

  function init(opts) {
    state.page = opts.page;
    state.right = opts.right;
    state.doc = opts.doc;
    state.scope = opts.scope || document;
    state.editing = opts.editing !== false;
    state.onChange = opts.onChange || null;
    state.onBlockAdded = opts.onBlockAdded || null;
    state.onHistory = opts.onHistory || null;
    state.onPane = opts.onPane || null;
    state.onPickComp = opts.onPickComp || null;
    /* 视图重挂载后旧的停靠引用失效，必须清掉，否则会继续往已移除的节点上挂东西 */
    dockedBar = null;
    dockTitleEl = null;
    dockTitleCache = null;
    treeBodyRef = null;
    treeHtmlCache = null;
    bindPage();
    bindFloatOutside();
    state.silent = true;
    render();
    state.silent = false;
    histReset();
  }

  /* 以前这里监听整页 mousedown：点顶部工具栏、点滚动条、点画布空白都会把选中清掉，
     表现为「刚选中就被推到别的操作上」。现在只在 Esc 时取消选中。 */
  function bindFloatOutside() {
    var box = state.right;
    if (!box) return;
    box.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  }

  function setDoc(doc) {
    state.doc = doc;
    state.selBlock = null;
    state.selFloor = null;
    state.selFloors = [];
    state.silent = true;
    render();
    state.silent = false;
    histReset();
  }

  function replaceDoc(doc) {
    histFlush();
    histCommit();
    hist.lock = true;
    state.doc = doc;
    state.selBlock = null;
    state.selFloor = null;
    state.selFloors = [];
    state.silent = true;
    render();
    state.silent = false;
    hist.lock = false;
    histCommit();
    hist.lock = true;
    emit();
    hist.lock = false;
    updateHistUI();
  }

  function setEditing(on) {
    state.editing = !!on;
    state.page.classList.toggle('is-edit', state.editing);
    syncFrameClip();
    Array.prototype.forEach.call(state.page.querySelectorAll('.push-floor'), function (f) {
      f.classList.toggle('is-edit', state.editing);
    });
    if (!state.editing) {
      Array.prototype.forEach.call(state.page.querySelectorAll('.ps-tools.is-on'), function (t) {
        t.classList.remove('is-on');
      });
      clearDrop();
    }
    /* 组件块永远不可整体拖动，拖动只走工具条里的小手 */
    Array.prototype.forEach.call(state.page.querySelectorAll('[data-block]'), function (n) {
      n.setAttribute('draggable', 'false');
    });
  }

  /* 把一个字段替换成新文案（AI 改写用）：保留原有段内样式，并走全局撤销栈 */
  function runStyleOf(r) {
    return {
      c: (r && r.c) || '', size: (r && r.size) || 0, weight: (r && r.weight) || '',
      font: (r && r.font) || '', i: (r && r.i) || '', u: (r && r.u) || '',
      s: (r && r.s) || '', hl: (r && r.hl) || '', sp: (r && r.sp) || 0, va: (r && r.va) || ''
    };
  }

  function sameRunStyle(a, b) {
    return JSON.stringify(runStyleOf(a)) === JSON.stringify(runStyleOf(b));
  }

  // 旧 runs → 新文本：主样式铺满，短的高亮片段（数字/关键词）按原文匹配贴回去
  function runsForText(oldRuns, newText, multi) {
    if (!oldRuns || !oldRuns.length) return null;
    if (T.runsText && T.runsText(oldRuns) === newText) return oldRuns;
    var base = oldRuns.slice().sort(function (a, b) {
      return String(b.t || '').length - String(a.t || '').length;
    })[0];
    var baseStyle = runStyleOf(base);
    var marks = [];
    oldRuns.forEach(function (r) {
      var txt = String((r && r.t) || '');
      if (!txt || txt.length > 12) return;
      if (sameRunStyle(r, base)) return;
      var idx = newText.indexOf(txt);
      if (idx < 0) return;
      marks.push({ start: idx, end: idx + txt.length, style: runStyleOf(r) });
    });
    marks.sort(function (a, b) { return a.start - b.start; });
    var picked = [];
    var last = -1;
    marks.forEach(function (m) {
      if (m.start < last) return;
      picked.push(m);
      last = m.end;
    });
    if (!picked.length) {
      var plain = Object.assign({ t: newText }, baseStyle);
      var styled = ['c', 'size', 'weight', 'font', 'i', 'u', 's', 'hl', 'sp', 'va'].some(function (k) { return baseStyle[k]; });
      return styled ? [plain] : null;
    }
    var out = [];
    var pos = 0;
    picked.forEach(function (m) {
      if (m.start > pos) out.push(Object.assign({ t: newText.slice(pos, m.start) }, baseStyle));
      out.push(Object.assign({ t: newText.slice(m.start, m.end) }, m.style));
      pos = m.end;
    });
    if (pos < newText.length) out.push(Object.assign({ t: newText.slice(pos) }, baseStyle));
    return out.length ? out : null;
  }

  function replaceField(bid, path, text, opts) {
    var loc = locate(bid);
    if (!loc || !path) return false;
    var block = loc.block;
    if (!block.content) block.content = {};
    var o = opts || {};
    var next = String(text == null ? '' : text);
    T.setPath(block.content, path, next);
    if (o.runs !== undefined) {
      T.setRunsOf(block, path, o.runs);
    } else if (o.keepRuns !== false) {
      var st = block.style || {};
      var oldRuns = st.runs && st.runs[path];
      T.setRunsOf(block, path, runsForText(oldRuns, next, !!o.multi));
    }
    refreshBlock(block);
    renderInspector();
    return true;
  }

  /* 段落级排版：把选区工具条的段落设置写到组件 style，
     渲染层统一作用在 .ps-block-inner（align / line / ls / mt / mb / indent） */
  function setBlockPara(bid, key, val) {
    if (!key) return;
    var loc = locate(bid);
    if (!loc) return;
    var block = loc.block;
    var s = block.style || {};
    if (key === 'align') {
      if (val === '' || val == null || !/^(left|center|right|justify)$/.test(String(val))) delete s.align;
      else s.align = String(val);
      alignSync(block, s.align || '');
    } else {
      var n = Number(val);
      if (val === '' || val == null || !isFinite(n) || n === 0) delete s[key];
      else s[key] = n;
    }
    pruneStyle(s);
    if (Object.keys(s).length) block.style = s;
    else delete block.style;
    refreshBlock(block);
    renderInspector();
  }

  window.PushEditor = {
    init: init,
    setDoc: setDoc,
    replaceDoc: replaceDoc,
    getDoc: function () { return state.doc; },
    render: render,
    renderInspector: renderInspector,
    setBlockPara: setBlockPara,
    undo: undo,
    redo: redo,
    canUndo: canUndo,
    canRedo: canRedo,
    resetHistory: histReset,
    setEditing: setEditing,
    select: select,
    selectFloor: selectFloor,
    selectFloors: function (ids) {
      state.selFloors = (ids || []).slice();
      state.selFloor = state.selFloors.length ? state.selFloors[state.selFloors.length - 1] : null;
      state.selBlock = null;
      paintSelection();
      renderInspector();
      requestAnimationFrame(dockTools);
    },
    getSelectedFloorIds: getSelectedFloorIds,
    renderTree: renderTree,
    toggleTreeFoldAll: toggleTreeFoldAll,
    scrollToFloor: scrollToFloor,
    addBlock: addBlock,
    addBlockObject: addBlockObject,
    addFloor: addFloor,
    addFloorObject: addFloorObject,
    addFloorObjects: addFloorObjects,
    removeFloor: removeFloor,
    moveFloor: moveFloor,
    duplicateFloor: duplicateFloor,
    changeShell: changeShell,
    setFloorType: setFloorType,
    addFloorOfType: addFloorOfType,
    restoreFloorOriginal: restoreFloorOriginal,
    setSpan: setSpan,
    replaceField: replaceField,
    invalidateRenderCache: invalidateRenderCache,
    removeBlock: removeBlock,
    duplicateBlock: duplicateBlock,
    moveBlockTo: moveBlockTo,
    refreshBlock: refreshBlock,
    refreshWind: refreshWind,
    refreshWindAll: refreshWindAll,
    reposition: reposition,
    dockNode: dockNode,
    isDocked: isDocked,
    toast: toast,
    state: state
  };
})();
