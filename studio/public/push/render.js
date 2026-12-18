/* 推产品 · 渲染器：编辑态与导出态共用同一套 DOM，editing 只控制装饰层 */
(function () {
  'use strict';

  var T = window.PushTpl;
  if (!T) { console.error('[push/render] PushTpl 未加载'); return; }
  var C = T.C;

  var GAP = 24;
  var W = 1080;

  function spanStyle(span) {
    var s = Number(span) || 100;
    if (s >= 100) return 'flex:0 0 100%';
    if (s < 10) s = 10;
    return 'flex:0 0 calc(' + s + '% - ' + (GAP * (1 - s / 100)).toFixed(2) + 'px)';
  }

  function shellOf(floor) {
    return T.shellMap[floor.tpl] || T.shellMap['floor-card'];
  }

  function pxOf(v, max) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0) return 0;
    return Math.min(max || 200, Math.round(n));
  }

  function hexOf(v) {
    var s = String(v == null ? '' : v).trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : '';
  }

  function fsOf(v) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0) return 1;
    n = Math.max(60, Math.min(180, Math.round(n)));
    return n === 100 ? 1 : n / 100;
  }

  /* 外框：描边 / 圆角 / 内边距挂在 .ps-block 上，才是一整块真正可见的卡片底板；
     底色不走 background，改为 --ps-bg 变量交给 .ps-block.has-bg::after 图层渲染，
     这样组件内部自己的底色字段不会被父级背景盖住。 */
  function blockFrame(block) {
    var s = (block && block.style) || null;
    if (!s) return '';
    var out = [];
    var border = hexOf(s.border);
    if (border) out.push('border:1px solid ' + border);
    var radius = pxOf(s.radius, 80);
    if (radius) out.push('border-radius:' + radius + 'px');
    var pad = pxOf(s.pad, 96);
    if (pad) { out.push('box-sizing:border-box'); out.push('padding:' + pad + 'px'); }
    return out.join(';');
  }

  /* 段落对齐 / 行距的唯一真值来源。
     「排版」写 block.style.align / block.style.line，「内容」写 block.content.align / block.content.lh，
     两处若各算各的，就会出现「在内容里改了对齐，画面被陈旧的 style.align 压回去」。
     规则：组件本身就声明了文本对齐 / 行高字段时以 content 为准（那才是叶子节点的真实渲染来源），
     没有该字段的组件才退回 style。 */
  function paraResolved(block) {
    var s = (block && block.style) || {};
    var c = (block && block.content) || {};
    var comp = block && T.compMap[block.tpl];
    var fields = (comp && comp.fields) || [];
    var hasAlign = false, hasLh = false;
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].k === 'align' && fields[i].type === 'align') hasAlign = true;
      if (fields[i].k === 'lh') hasLh = true;
    }
    var al = '';
    if (hasAlign && /^(left|center|right|justify)$/.test(String(c.align || ''))) al = String(c.align);
    if (!al && /^(left|center|right|justify)$/.test(String(s.align || ''))) al = String(s.align);
    var lh = '';
    if (hasLh && Number(c.lh) > 0) lh = String(Number(c.lh));
    if (!lh && Number(s.line) > 0) lh = String(Number(s.line));
    return { al: al, lh: lh };
  }

  /* 内层：只放不透明度和整体缩放，不动布局框 */
  function blockInnerStyle(block, para) {
    var s = (block && block.style) || {};
    var out = [];
    if (s.alpha != null && s.alpha !== '' && isFinite(Number(s.alpha))) {
      var a = Math.max(5, Math.min(100, Math.round(Number(s.alpha))));
      if (a < 100) out.push('opacity:' + (a / 100).toFixed(2));
    }
    var r = fsOf(s.fs);
    if (r !== 1) {
      out.push('zoom:' + r);
      out.push('width:calc(100% / ' + r + ')');
    }
    /* 段落级排版：所有组件统一作用在 .ps-block-inner 上。
       取值必须和 data-al / data-lh 完全一致，否则 inner 上的值
       会和子节点的强制继承值对不上，表现成「改了没反应」 */
    var pr = para || paraResolved(block);
    if (pr.al) out.push('text-align:' + pr.al);
    if (pr.lh) out.push('line-height:' + pr.lh);
    if (isFinite(Number(s.ls)) && Number(s.ls)) out.push('letter-spacing:' + Number(s.ls) + 'px');
    if (isFinite(Number(s.mt)) && Number(s.mt)) out.push('margin-top:' + Number(s.mt) + 'px');
    if (isFinite(Number(s.mb)) && Number(s.mb)) out.push('margin-bottom:' + Number(s.mb) + 'px');
    var pl = isFinite(Number(s.pl)) ? Math.max(0, Number(s.pl)) : 0;
    var hind = isFinite(Number(s.hind)) ? Math.max(0, Number(s.hind)) : 0;
    if (hind > 0) {
      /* 悬挂缩进：首行顶格，其余行整体内缩 */
      out.push('padding-left:' + Math.max(pl, hind) + 'px');
      out.push('text-indent:-' + hind + 'px');
    } else {
      if (pl > 0) out.push('padding-left:' + pl + 'px');
      if (isFinite(Number(s.indent)) && Number(s.indent)) out.push('text-indent:' + Number(s.indent) + 'px');
    }
    return out.join(';');
  }

  function blockHTML(block, editing) {
    var comp = T.compMap[block.tpl];
    var body;
    if (!comp) {
      body = '<div class="ps-miss">未知组件：' + T.esc(block.tpl) + '</div>';
    } else {
      if (T.setParts) T.setParts(block.style && block.style.parts);
      if (T.setRuns) T.setRuns(block.style && block.style.runs);
      try {
        body = comp.render(block.content || {}, { editing: editing !== false });
      } catch (e) {
        body = '<div class="ps-miss">组件渲染失败：' + T.esc(block.tpl) + ' · ' + T.esc(e.message || e) + '</div>';
      } finally {
        if (T.setParts) T.setParts(null);
        if (T.setRuns) T.setRuns(null);
      }
    }
    var frame = blockFrame(block);
    var pr = paraResolved(block);
    var inner = blockInnerStyle(block, pr);
    var al = pr.al;
    var lh = pr.lh;
    var bg = hexOf(block.style && block.style.bg);
    var hasBg = !!bg;
    var pos = blockOffset(block);
    return '<div class="ps-block' + (hasBg ? ' has-bg' : '') + (pos ? ' has-offset' : '') +
      '" data-block="' + T.esc(block.id) + '" data-tpl="' + T.esc(block.tpl) +
      '" style="' + spanStyle(block.span) + (hasBg ? ';--ps-bg:' + bg : '') +
      (frame ? ';' + frame : '') + (pos ? ';' + pos : '') + '">' +
      '<div class="ps-block-inner"' + (al ? ' data-al="' + al + '"' : '') +
      (lh ? ' data-lh="' + lh + '"' : '') + ' style="' + inner + '">' + body + '</div></div>';
  }

  /* 楼层内自由定位：dx 左右、dy 上下，relative 不破坏 flex 排版，重叠时提到上层 */
  function blockOffset(block) {
    var s = (block && block.style) || null;
    if (!s) return '';
    var dx = Math.round(Number(s.dx) || 0);
    var dy = Math.round(Number(s.dy) || 0);
    if (!dx && !dy) return '';
    return 'position:relative;left:' + dx + 'px;top:' + dy + 'px;z-index:2';
  }

  function floorTypeOf(floor, pad) {
    var t = floor && floor.type;
    if (t === 'hero' || t === 'hot' || t === 'normal' || t === 'risk') return t;
    return pad === 'hero' ? 'hero' : 'normal';
  }

  /* 风格皮肤：只取徽标文案等少量渲染期信息，真正的配色交给 CSS */
  function styleOf(key) {
    var list = T.styles || [];
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return null;
  }

  /* 文档级背景色（meta.canvasBg），只接受 #RGB / #RRGGBB */
  function bgHex(v) {
    var s = String(v || '').trim();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
    }
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    return '';
  }

  function clampNum(v, min, max, def) {
    var n = Number(v);
    if (!isFinite(n)) n = def;
    return Math.max(min, Math.min(max, n));
  }

  /* 头图楼层 = 一张整图。图下方可做渐隐蒙层：透明度(heromaskA) + 渐变高度(heromaskH)。
     自定义风格选了「图片头图」时，加 is-stylebg 让 CSS 把这张图铺成楼层背景，文字反白叠在上面。 */
  function heroImgHTML(floor, style) {
    /* 头图楼层不预置任何图片：没上传就不渲染 <img>，
       编辑态交给楼层里的图片占位（占满左右与顶部）来提示上传。 */
    if (!floor.heroimg) return '';
    var src = String(floor.heroimg);
    var h = clampNum(floor.heromaskH, 0, 900, 160);
    var a = clampNum(floor.heromaskA, 0, 100, 100);
    var on = floor.heromask !== false && h > 0;
    var pack = style && style.custom && style.pack && typeof style.pack === 'object' ? style.pack : null;
    var stylebg = !!(pack && pack.heroMode === 'image');
    return '<figure class="ps-heroimg' + (on ? ' has-hm' : '') + (stylebg ? ' is-stylebg' : '') + '"' +
      ' style="--ps-hm-h:' + Math.round(h) + 'px;--ps-hm-o:' + ((100 - a) / 100) + '">' +
      '<img src="' + T.esc(src) + '" alt=""></figure>';
  }

  /* 复刻皮（v4）卡片的真实结构：壳 → 标题区 → 内容面板。
     皮里最显眼的就是这三层（淡黄/天蓝外壳 + 胶囊标题 + 白底大圆角面板），
     所以楼层也照这个结构渲染，而不是把所有内容直接平铺在壳上。
     标题块（主标题 / 版块标题）提到面板外面，才能像皮里那样坐在壳上。 */
  function skinCardOn(style, ftype) {
    var rp = style && style.custom && style.replica;
    return !!(rp && rp.skins && (ftype === 'hot' || ftype === 'normal'));
  }
  /* 皮 HTML 直出（万能套）：v5 起两张皮保存完整视觉骨架，
     楼层直接挂载皮 DOM；老皮走旧的 CSS 变量降级路径。 */
  function skinHtmlOf(style, ftype) {
    var rp = style && style.custom && style.replica;
    if (!rp || !rp.skins) return '';
    var sk = rp.skins[ftype] || rp.skins.normal || rp.skins.hot;
    return (sk && String(sk.html || '').trim()) || '';
  }
  function skinInsetOf(style) {
    var rp = style && style.replica;
    var n = Number(rp && rp.layout && rp.layout.cardInsetX);
    return isFinite(n) ? Math.max(0, Math.min(200, n)) : 40;
  }

  /* ---------------- 皮里设定的「基础组件规则」 ----------------
     复刻完在「编辑风格样式」里用真实组件做过套用测试后，可以把每类基础组件的
     位置与样式（字号 / 颜色 / 对齐 / 上下距 / 内边距 / 宽度占比 / 偏移 / 底色 / 圆角）
     调好保存。套用时灰稿里同类型的组件直接按这套规则摆进卡片，中间区域照常向下延伸。 */
  function skinRulesOf(style, ftype) {
    var rp = (style && style.custom && style.replica) || (style && style.replica);
    var sk = rp && rp.skins && rp.skins[ftype];
    var r = sk && sk.rules;
    return (r && typeof r === 'object') ? r : {};
  }

  var RULE_CONTENT = { size: 1, color: 1, align: 1, lh: 1, weight: 1 };
  var RULE_BLOCK = { mt: 1, mb: 1, pad: 1, radius: 1, bg: 1, dx: 1, dy: 1 };

  function withSkinRules(block, rules) {
    if (!block || !rules) return block;
    var r = rules[block.tpl];
    if (!r || typeof r !== 'object') return block;
    var keys = Object.keys(r);
    if (!keys.length) return block;
    var nb = {};
    Object.keys(block).forEach(function (k) { nb[k] = block[k]; });
    nb.content = {};
    Object.keys(block.content || {}).forEach(function (k) { nb.content[k] = block.content[k]; });
    nb.style = {};
    Object.keys(block.style || {}).forEach(function (k) { nb.style[k] = block.style[k]; });
    var used = false;
    keys.forEach(function (key) {
      var v = r[key];
      if (v == null || v === '') return;
      if (key === 'span') {
        var sp = Number(v);
        if (isFinite(sp) && sp > 0) { nb.span = Math.max(10, Math.min(100, sp)); used = true; }
      } else if (RULE_CONTENT[key]) {
        nb.content[key] = (key === 'size' || key === 'lh') ? Number(v) : v;
        /* 对齐 / 行高在组件与段落两处都可能被读，两边一起写 */
        if (key === 'align') nb.style.align = v;
        if (key === 'lh') nb.style.line = Number(v);
        used = true;
      } else if (RULE_BLOCK[key]) {
        nb.style[key] = (key === 'bg') ? v : Number(v);
        used = true;
      }
    });
    return used ? nb : block;
  }
  var HEAD_TPLS = { 'heading-xl': 1, 'heading-l': 1 };
  var BLANK_TPLS = { 'text-body': 1, 'source-s': 1 };

  /* 楼层开头夹着的空块（没填字的正文 / 来源 / 注释）不影响标题区：
     允许跨过它们继续找标题，避免标题被空块挤进白面板里退化成默认黑字。 */
  function blockTextOf(b) {
    var c = (b && b.content) || {};
    var keys = ['text', 'kicker', 'title', 'label', 'note', 'value'];
    for (var i = 0; i < keys.length; i++) {
      var v = c[keys[i]];
      if (v != null && String(v).trim() !== '') return String(v).trim();
    }
    return '';
  }
  function isBlankBlock(b) {
    if (!b) return true;
    if (HEAD_TPLS[b.tpl] || BLANK_TPLS[b.tpl]) return !blockTextOf(b);
    return false;
  }

  function floorHTML(floor, editing, style) {
    var shell = shellOf(floor);
    var pad = shell ? shell.pad : 'card';
    var ftype = floorTypeOf(floor, pad);
    var isHero = (ftype === 'hero');
    var skinCard = skinCardOn(style, ftype);
    var skinLiveHtml = skinCard ? skinHtmlOf(style, ftype) : '';
    var skinLive = !!(skinLiveHtml && window.PushSkinLive && window.PushSkinLive.render);
    var cls = ['push-floor', 'push-pad-' + pad];
    if (isHero && floor.heroimg) cls.push('has-heroimg');
    if (isHero && !floor.heroimg) cls.push('ps-hero-empty');
    if (skinCard) cls.push('ps-skin-card');
    if (skinLive) cls.push('ps-skin-live');
    /* 胶囊标题才骑面板顶边；纯文字标题走正常流（见 skinTitlePill 注释） */
    var titlePill = skinCard && (!T.skinTitlePill || T.skinTitlePill(style, ftype));
    if (titlePill) cls.push('ps-skin-title-pill');
    if (editing) cls.push('is-edit');
    if (floor.lock === 'fixed') cls.push('is-fixed');
    /* 只读态：没放图的图片占位不占位，避免导出长图里留空档 */
    var list = (floor.blocks || []).filter(function (b) {
      if (editing !== false) return true;
      if (b.tpl !== 'image-slot') return true;
      return !!(b.content && b.content.src);
    });
    if (isHero && floor.heroimg) {
      /* 头图已经由楼层整图（heroimg）渲染了，楼层里那张空图片占位就该收起来，
         否则会叠在整图上再出现一个「点击上传图片」 */
      list = list.filter(function (b) {
        return !(b.tpl === 'image-slot' && !(b.content && b.content.src));
      });
    }
    /* 头图已经是一整张带字的成品图（heroFull）：文字层收起来，不叠在图片上。
       文字块仍留在文档里，随时可以在楼层属性里把「文字层」打开。 */
    if (isHero && floor.heroFull) list = [];
    /* 导出长图时直接丢掉空楼层：既不能印出占位文案，也不该留一段空白 */
    if (editing === false && !isHero && !list.length) return '';
    /* 套了复刻皮：大标题提到面板外（皮的标题区在壳顶），小标题留在面板里、正文上方 */
    var head = [];
    var liveTitleHTML = '', liveSubHTML = '', liveFootHTML = '';
    if (skinLive) {
      /* 直出模式：标题块只取文案结构，具体字形/配色由皮槽自己决定；
         第一个 heading-xl 进大标题槽，第一个 heading-l 进小标题槽；
         没有 xl 时第一个 heading-l 顶替大标题。其余块全部进正文。 */
      var rest = [];
      /* 皮里没画标题区（参考图本来就没有大 / 小标题）：标题必须留在卡片内部，
         回落到正文区顶部、跟着正文一起排在白框里 —— 绝不甩到卡片外面去。 */
      var inBody = [];
      var gotXl = false, titleFromL = false, gotL = false;
      var footBlocks = [];
      var slotsInfo = window.PushSkinLive.scanSlots(skinLiveHtml, true);
      /* 皮里设定好的基础组件规则：先套到块上，再按槽位分流 */
      var skinRules = skinRulesOf(style, ftype);
      if (Object.keys(skinRules).length) {
        list = list.map(function (b) { return withSkinRules(b, skinRules); });
      }
      for (var li = 0; li < list.length; li++) {
        var lb = list[li];
        if (!gotXl && lb.tpl === 'heading-xl' && blockTextOf(lb)) {
          /* 皮里有大标题槽才往槽里灌；没有就排进正文区顶部 */
          if (slotsInfo.floorTitle) liveTitleHTML = blockHTML(lb, editing);
          else inBody.push(lb);
          gotXl = true; continue;
        }
        if (lb.tpl === 'heading-l' && blockTextOf(lb)) {
          if (!gotXl && !titleFromL) {
            /* 没有 xl 时，第一个版块标题当大标题（与旧套皮逻辑一致） */
            if (slotsInfo.floorTitle) liveTitleHTML = blockHTML(lb, editing);
            else inBody.push(lb);
            titleFromL = true; continue;
          }
          if (!gotL) {
            /* 第二个版块标题（或有 xl 时的第一个）进小标题槽 */
            if (slotsInfo.floorSub) liveSubHTML = blockHTML(lb, editing);
            else inBody.push(lb);
            gotL = true; continue;
          }
        }
        if (slotsInfo.floorFoot && lb.tpl === 'source-s') { footBlocks.push(blockHTML(lb, editing)); continue; }
        rest.push(lb);
      }
      list = inBody.concat(rest);
      liveFootHTML = footBlocks.join('');
    } else if (skinCard) {
      for (var hi = 0; hi < list.length && head.length < 1; ) {
        if (HEAD_TPLS[list[hi].tpl]) { head.push(list.splice(hi, 1)[0]); continue; }
        if (isBlankBlock(list[hi])) { hi += 1; continue; }
        break;
      }
    }
    var blocks = list.map(function (b) { return blockHTML(b, editing); }).join('');
    /* 空楼层占位只是编辑器提示：导出长图时不能把这句话印进图片里 */
    if (!blocks && !isHero && editing !== false) blocks = '<div class="ps-empty-floor">这个楼层还是空的，从右侧组件库拖一个进来</div>';
    /* 头图楼层既没有整图、里面又一个组件都没有时，整层高度是 0：画布上看不见也点不到，
       但它照样占着「唯一头图」名额，右侧「头图楼层」按钮会被置灰。
       编辑态补一块贴边的上传占位（点它直接上传头图）；导出态不印占位。 */
    if (isHero && !floor.heroimg && !blocks && editing !== false) {
      blocks = '<div class="ps-hero-blank" data-hero-blank="1">' +
        '<i class="ps-slot-plus">+</i><b class="ps-slot-t">点击上传头图</b>' +
        '<small class="ps-slot-s">也可以在左侧「属性」里上传，或从素材库选</small></div>';
    }
    var badge = floor.badge || (style && style.badge) || '';
    /* 外壳装饰放到独立的 .ps-frame 实体层：section 自身不裁切，浮动工具条与溢出内容才不会被切掉 */
    var framed = (ftype === 'hot' || ftype === 'normal');
    var badgeFs = Number(floor.fsBadge);
    var styleParts = [];
    if (ftype === 'hot' && badgeFs > 0) styleParts.push('--ps-badge-fs:' + badgeFs + 'px');
    /* 楼层间距：存 floor.gap（px，0–120），由该层的 --floor-gap 驱动与上一层的 margin-top；
       第一层没有上一层，规则不命中，保持顶部贴边不变 */
    if (floor.gap != null && floor.gap !== '') {
      var gapNum = Number(floor.gap);
      if (isFinite(gapNum)) {
        var gapPx = Math.max(0, Math.min(120, Math.round(gapNum)));
        styleParts.push('--floor-gap:' + gapPx + 'px');
      }
    }
    var styleAttr = styleParts.length ? ' style="' + styleParts.join(';') + '"' : '';
    var flowHTML = blocks ? '<div class="ps-flow">' + blocks + '</div>' : '';
    var badgeHTML = (ftype === 'hot') ? '<i class="ps-fs-badge">' + T.esc(badge) + '</i>' : '';
    var bodyHTML = flowHTML;
    if (skinLive) {
      /* 皮直出：整棵皮 DOM 原样挂载，内容按槽位灌入。
         缩放比 = 楼层可用宽 / 皮画布宽（复刻画布固定 1080）。 */
      var inset = skinInsetOf(style);
      var avail = 1080 - inset * 2;
      var skinW = 1080;
      try {
        /* 只认皮根的 width：以前扫整份 HTML 的第一个 width:NNNpx，
           会抓到丝带 / 装饰的宽度，同风格两张皮缩放比不同 → 卡片宽窄不一。 */
        skinW = window.PushSkinLive.designWidth(skinLiveHtml) || 1080;
      } catch (e) { /* noop */ }
      var k = avail / skinW;
      var skinRec = (style && style.replica && style.replica.skins && style.replica.skins[ftype]) || {};
      bodyHTML = window.PushSkinLive.render(skinLiveHtml, {
        title: liveTitleHTML,
        sub: liveSubHTML,
        body: flowHTML,
        foot: liveFootHTML ? '<div class="ps-flow ps-flow-foot">' + liveFootHTML + '</div>' : ''
      }, k, { placeholder: editing !== false, tune: skinRec.tune || {} });
    } else if (skinCard) {
      var headHTML = head.map(function (b) { return blockHTML(b, editing); }).join('');
      var headBox = headHTML ? '<div class="ps-skin-head">' + headHTML + '</div>' : '';
      var flowBox = flowHTML || '<div class="ps-flow"></div>';
      /* 套皮楼层不再输出楼层徽标（皮里只有壳 + 标题胶囊 + 白面板）。
         胶囊标题挂进面板里做绝对定位，才能骑在面板顶边框上；
         纯文字标题放在面板前面正常流里，完整显示在壳上。 */
      bodyHTML = titlePill
        ? '<div class="ps-skin-panel">' + headBox + flowBox + '</div>'
        : headBox + '<div class="ps-skin-panel">' + flowBox + '</div>';
    }
    return '<section class="' + cls.join(' ') + '"' + styleAttr + ' data-floor="' + T.esc(floor.id) + '"' +
      ' data-pad="' + pad + '" data-lock="' + T.esc(floor.lock || '') + '"' +
      ' data-fstype="' + T.esc(ftype) + '" data-fs-badge="' + T.esc(badge) + '">' +
      (framed ? '<div class="ps-frame" aria-hidden="true"></div>' : '') +
      (!skinCard ? badgeHTML : '') +
      (isHero ? heroImgHTML(floor, style) : '') +
      bodyHTML + '</section>';
  }

  /* ============================ 图表 option ============================ */

  function titleParts(t) {
    var s = String(t == null ? '' : t);
    var ix = s.indexOf('|');
    if (ix < 0) return { lead: '', main: s };
    return { lead: s.slice(0, ix).trim(), main: s.slice(ix + 1).trim() };
  }

  function titleRich(t, tri) {
    var p = titleParts(t);
    var out = p.lead ? '{r|' + p.lead + '}{k|' + p.main + '}' : '{k|' + p.main + '}';
    return tri ? '{t|▶} ' + out + ' {t|◀}' : out;
  }

  function titleRichMap(fs) {
    return {
      r: { color: C.red, fontSize: fs, fontWeight: 700 },
      k: { color: C.ink, fontSize: fs, fontWeight: 700 },
      t: { color: C.red, fontSize: Math.round(fs * 0.72), fontWeight: 700 }
    };
  }

  function baseTitle(c, fs, w) {
    if (!c.title) return undefined;
    var f = fs || 34;
    var ts = { fontSize: f, fontWeight: 700, fontFamily: 'inherit', overflow: 'truncate', rich: titleRichMap(f) };
    if (w > 0) ts.width = Math.max(120, Math.round(w * 0.94));
    return { text: titleRich(c.title, false), left: 'center', top: 4, textStyle: ts };
  }

  function axisCommon(fs) {
    return {
      axisLine: { lineStyle: { color: C.line } },
      axisTick: { show: false },
      axisLabel: { color: C.ink3, fontSize: fs || 20 },
      splitLine: { lineStyle: { color: C.line2, type: 'dashed' } }
    };
  }

  function rowsOf(c) {
    return (c.rows || []).filter(function (r) {
      return r && r.name != null && String(r.name).trim() !== '';
    });
  }

  function seriesNamesOf(c) {
    return (c.series && c.series.length) ? c.series : ['系列一'];
  }

  function colorArr(v) {
    if (Array.isArray(v)) return v.map(function (s) { return s == null ? '' : String(s).trim(); });
    return String(v || '').split(',').map(function (s) { return s.trim(); });
  }

  function unitShort(u) {
    var s = String(u || '').trim();
    if (!s) return '';
    if (s === '亿元') return '亿';
    if (s === '万元') return '万';
    if (s === '个百分点') return 'pct';
    return s;
  }

  function lighten(hex, amt) {
    var m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || ''));
    if (!m) return hex;
    var n = parseInt(m[1], 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    function f(x) { return Math.round(x + (255 - x) * amt); }
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }

  function darken(hex, amt) {
    var m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || ''));
    if (!m) return hex;
    var n = parseInt(m[1], 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    function f(x) { return Math.round(x * (1 - amt)); }
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }

  function gradOf(color, horizontal, amt, dk) {
    var ec = window.echarts;
    if (!ec || !ec.graphic || !ec.graphic.LinearGradient) return color;
    var a = typeof amt === 'number' ? amt : 0.36;
    var d = typeof dk === 'number' ? dk : 0.15;
    return new ec.graphic.LinearGradient(
      horizontal ? 0 : 0, horizontal ? 0 : 0,
      horizontal ? 1 : 0, horizontal ? 0 : 1,
      [
        { offset: 0, color: lighten(color, a) },
        { offset: 0.5, color: color },
        { offset: 1, color: darken(color, d) }
      ]
    );
  }

  function niceCeil(v) {
    if (!isFinite(v) || v <= 0) return 1;
    var exp = Math.floor(Math.log(v) / Math.LN10);
    var base = Math.pow(10, exp);
    var f = v / base;
    var nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 4 ? 4 : f <= 5 ? 5 : f <= 8 ? 8 : 10;
    return nf * base;
  }

  function noteLines(c) {
    var arr = [], map = {};
    String(c.cols_note || '').split('\n').forEach(function (ln) {
      var s = String(ln || '').trim();
      if (!s) return;
      var ix = s.indexOf('|');
      var name = ix >= 0 ? s.slice(0, ix).trim() : '';
      var txt = ix >= 0 ? s.slice(ix + 1).trim() : s;
      if (!txt) return;
      arr.push(txt);
      if (name) map[name] = txt;
    });
    return { arr: arr, map: map };
  }

  function noteOf(row, i, notes) {
    if (row && row.note != null && String(row.note).trim()) return String(row.note).trim();
    var nm = (row && row.name != null) ? String(row.name) : '';
    if (nm && notes.map[nm]) return notes.map[nm];
    return notes.arr[i] || '';
  }

  function noteKey(note) {
    if (/^\s*[-−]\s*\d/.test(note)) return 'neg';
    if (/[Ee]\s*[）)]|预测/.test(note)) return 'pos';
    return 'base';
  }

  function fmtNum(n) {
    if (!isFinite(n)) return String(n);
    var r = Math.round(n * 100) / 100;
    return String(r);
  }

  /* 图表外观参数：用户没填（'' / null / 非数字）就回落到原来的硬编码默认值，
     这样老稿件视觉不变，新加的右栏控件又能真正生效 */
  function numOr(v, def) {
    if (v === '' || v == null) return def;
    var n = Number(v);
    return isFinite(n) ? n : def;
  }

  /* 百分比型参数（柱间距 / 分类间距）：ECharts 只认 '34%' 这种字符串 */
  function pctOr(v, def) {
    var n = numOr(v, NaN);
    if (!isFinite(n)) return def;
    n = Math.max(0, Math.min(400, n));
    return (Math.round(n * 100) / 100) + '%';
  }

  function onOff(v, def) {
    if (v === '' || v == null) return def;
    var n = Number(v);
    if (!isFinite(n)) return def;
    return !!n;
  }

  function barOption(c, w) {
    var rows = rowsOf(c);
    if (!rows.length) return null;
    var narrow = w > 0 && w < 560;
    var horizontal = !!Number(c.horizontal);
    var names = rows.map(function (r) { return r.name; });
    var sns = seriesNamesOf(c);
    var palette = T.SERIES_COLORS;
    var single = sns.length === 1;
    var multi = !single;
    var unit = unitShort(c.unit);
    var notes = noteLines(c);
    var hasNote = rows.some(function (r, i) { return !!noteOf(r, i, notes); });
    var style = String(c.style || '').trim().toLowerCase();
    if (style !== 'label' && style !== 'grid') style = (hasNote && !horizontal) ? 'label' : 'grid';
    if (horizontal) style = 'grid';
    if (multi) style = 'grid';
    var explicit = colorArr(c.colors);
    var top = c.title ? (style === 'label' ? 96 : (multi ? 92 : 88)) : (multi ? 40 : 34);
    if (narrow) top = c.title ? (multi ? 76 : 52) : (multi ? 46 : 18);
    var MULTI3 = ['#A9C8EF', '#2F6FD0', '#E8453C'];
    var MULTI3L = ['#4C86D6', '#2F6FD0', '#E8453C'];
    var TH = T.theme ? T.theme() : null;
    if (TH && TH.multi3) { MULTI3 = TH.multi3; MULTI3L = TH.multi3l || TH.multi3; }
    var flatGrid = !multi && style === 'grid';
    var gradAmt = single ? 0.1 : 0.36;
    var gradDk = single ? 0.06 : 0.15;

    /* ===== 右栏可调的外观参数（全部可空，空了走原来的默认值） ===== */
    var titleFs = numOr(c.titleFs, narrow ? 24 : 34);
    var catFs = numOr(c.catFs, narrow ? 15 : 17);
    var valFs = numOr(c.valFs, narrow ? 16 : 20);
    var legendFs = numOr(c.legendFs, narrow ? 15 : 19);
    var showVal = onOff(c.showVal, true);
    var barWfix = numOr(c.barW, 0);
    var barGapRaw = pctOr(c.barGap, multi ? '34%' : '12%');
    var catGapRaw = pctOr(c.catGap, multi ? (narrow ? '24%' : '10%') : '30%');
    function barWidthFor() {
      if (barWfix > 0) return barWfix;
      return style === 'label' ? (narrow ? 46 : 82)
        : (multi ? (narrow ? 26 : 60) : (horizontal ? 44 : 52));
    }

    function seriesColor(si) {
      if (explicit[si]) return explicit[si];
      if (sns.length === 3) return MULTI3[si];
      return palette[si % palette.length];
    }

    function barColor(r, i, n) {
      if (explicit[i] && single) return explicit[i];
      var nm = String(r.name || '');
      var note = noteOf(r, i, notes);
      if (/[Ee]\s*$/.test(nm) || /预测/.test(note)) return C.red;
      if (/^\s*[-−]/.test(note) || n < 0) return C.green;
      return style === 'label' ? C.blue : C.red;
    }

    var series = sns.map(function (sn, si) {
      var scol = multi ? seriesColor(si) : '';
      return {
        name: sn,
        type: 'bar',
        barMaxWidth: barWidthFor(),
        barGap: barGapRaw,
        barCategoryGap: catGapRaw,
        labelLayout: { moveOverlap: 'shiftY', hideOverlap: true },
        data: rows.map(function (r, ri) {
          var v = (r.values || [])[si];
          var n = Number(v);
          if (v == null || v === '' || !isFinite(n)) return null;
          var col = multi ? scol : barColor(r, ri, n);
          var item = { value: n, itemStyle: { color: gradOf(col, horizontal, gradAmt, gradDk) } };
          if (multi) {
            var lastRI = rows.length - 1;
            var showTag = showVal && (!narrow || ri === lastRI);
            if (showTag) {
              var mcol = (sns.length === 3 && !explicit[si]) ? MULTI3L[si] : col;
              var mValFs = numOr(c.valFs, narrow ? 14 : 20);
              item.label = {
                show: true,
                position: n < 0 ? 'bottom' : 'top',
                distance: narrow ? 6 + si * 14 : 10 + si * 22,
                formatter: '{v|' + fmtNum(n) + '}{u|' + unit + '}',
                rich: {
                  v: { fontSize: mValFs, fontWeight: 700, color: mcol },
                  u: { fontSize: Math.max(8, Math.round(mValFs * 0.75)), fontWeight: 700, color: mcol, padding: [0, 0, 2, 1] }
                }
              };
            }
          } else if (style === 'label') {
            var nl = noteKey(noteOf(r, ri, notes));
            var lcol = n < 0 ? C.green : (nl === 'pos' ? C.red : C.ink);
            var lValFs = numOr(c.valFs, narrow ? 22 : 32);
            item.label = {
              show: showVal,
              position: 'top',
              distance: 12,
              formatter: '{v|' + fmtNum(n) + '}{u|' + unit + '}',
              rich: {
                v: { fontSize: lValFs, fontWeight: 700, color: lcol },
                u: { fontSize: Math.max(9, Math.round(lValFs * 0.63)), fontWeight: 700, color: lcol, padding: [0, 0, 3, 2] }
              }
            };
          }
          return item;
        }),
        itemStyle: multi
          ? { color: scol, borderRadius: 0 }
          : { borderRadius: 0 },
        label: { show: false }
      };
    });

    var cat = { type: 'category', data: names, axisTick: { show: false }, splitLine: { show: false } };
    var val = {
      type: 'value',
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: { show: style === 'grid' && !multi, color: C.ink3, fontSize: numOr(c.tickFs, narrow ? 15 : 18) },
      splitLine: { show: style === 'grid' && !multi, lineStyle: { color: '#EEF1F5', type: 'solid' } }
    };
    if (multi) {
      val.max = function (v) { return Math.ceil((v.max || 1) * 1.24); };
      val.min = function (v) { return Math.floor((v.min || 0) * 1.34); };
    }
    if (flatGrid && !horizontal) {
      var vmaxRaw = 0;
      rows.forEach(function (r) {
        (r.values || []).forEach(function (x) {
          var n = Number(x);
          if (isFinite(n) && n > vmaxRaw) vmaxRaw = n;
        });
      });
      var vmax = niceCeil(vmaxRaw * 1.15);
      val.max = vmax;
      val.interval = vmax / 4;
    }

    /* 类目名旋转：0 = 自动（按名字长度和每个类目可用宽度算），非 0 = 用户指定角度。
       以前是硬拆两行，10 个长行业名挤在 640px 里必然糊成一坨；这里改成 Excel 那套自动倾斜：
       能横排就横排，放不下就逐级 30 / 45 / 60 / 90，保证任意字数都不重叠。 */
    var rotUser = numOr(c.rot, 0);
    var rotDeg = 0;
    var catFsBase = numOr(c.catFs, 17);
    if (!horizontal) {
      if (Math.abs(rotUser) >= 0.01) {
        rotDeg = Math.max(-90, Math.min(90, rotUser));
      } else if (!multi && style !== 'label') {
        var nameW = 0;
        names.forEach(function (s) {
          var t = String(s == null ? '' : s), lw = 0, ci;
          for (ci = 0; ci < t.length; ci++) {
            lw += /[\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]/.test(t.charAt(ci)) ? 1 : 0.56;
          }
          if (lw > nameW) nameW = lw;
        });
        var slot = w > 0 ? Math.max(22, (w - 56) / Math.max(1, names.length)) : 56;
        var need = nameW * catFsBase + 10;
        var ANGLES = [0, 30, 45, 60, 90];
        var lineBox = catFsBase * 1.3;
        rotDeg = 90;
        for (var ai = 0; ai < ANGLES.length; ai++) {
          var rad = ANGLES[ai] * Math.PI / 180;
          var foot = need * Math.cos(rad) + lineBox * Math.sin(rad);
          if (foot <= slot) { rotDeg = ANGLES[ai]; break; }
        }
      }
    }
    var rotated = Math.abs(rotDeg) > 0.01;

    if (style === 'label') {
      var labFs = numOr(c.catFs, narrow ? 18 : 22);
      var labLineH = Math.round(labFs * 1.55);
      cat.axisLine = { lineStyle: { color: C.line } };
      cat.axisLabel = {
        margin: rotated ? 12 : 20,
        interval: 0,
        rich: {
          neg: { color: C.green, fontSize: labFs, fontWeight: 600, lineHeight: labLineH },
          pos: { color: C.red, fontSize: labFs, fontWeight: 600, lineHeight: labLineH },
          base: { color: C.ink3, fontSize: labFs, fontWeight: 400, lineHeight: labLineH },
          y: { color: C.ink3, fontSize: Math.round(labFs * 1.05), lineHeight: labLineH }
        },
        formatter: function (v, i) {
          var note = noteOf(rows[i], i, notes);
          if (!note) return '{y|' + v + '}';
          return '{' + noteKey(note) + '|' + note + '}\n{y|' + v + '}';
        }
      };
      if (rotated) cat.axisLabel.rotate = rotDeg;
    } else if (multi) {
      var mFs = numOr(c.catFs, narrow ? 17 : 23);
      var mNFs = Math.max(8, Math.round(mFs * 0.79));
      cat.axisLine = { show: false };
      cat.axisTick = { show: false };
      cat.axisLabel = {
        interval: 0,
        margin: rotated ? 8 : (narrow ? 8 : 12),
        formatter: function (v, i) {
          var note = noteOf(rows[i], i, notes);
          return note ? '{g|' + v + '}\n{n|' + note + '}' : '{g|' + v + '}';
        },
        rich: {
          g: { color: C.ink2, fontSize: mFs, fontWeight: 700, lineHeight: Math.round(mFs * (narrow ? 1.41 : 1.48)) },
          n: { color: C.ink3, fontSize: mNFs, fontWeight: 400, lineHeight: Math.round(mNFs * 1.43) }
        }
      };
      if (rotated) cat.axisLabel.rotate = rotDeg;
    } else {
      cat.axisLine = { lineStyle: { color: C.line } };
      cat.axisLabel = { color: horizontal ? C.ink3 : C.ink2, fontSize: catFsBase, interval: 0, margin: 14 };
      if (!horizontal) {
        cat.axisLabel.lineHeight = Math.round(catFsBase * 1.29);
        if (rotated) {
          cat.axisLabel.rotate = rotDeg;
        } else {
          cat.axisLabel.formatter = function (v) {
            var s = String(v == null ? '' : v);
            if (s.length <= 4) return s;
            var TAILS = ['公用事业', '金融', '石化', '金属', '设备', '饮料', '运输', '材料', '化工', '生物', '零售', '服饰', '制造', '服务', '装饰', '护理'];
            for (var k = 0; k < TAILS.length; k++) {
              var t = TAILS[k];
              if (s.length - t.length >= 2 && s.slice(-t.length) === t) {
                return s.slice(0, s.length - t.length) + '\n' + t;
              }
            }
            var cut = Math.ceil(s.length / 2);
            return s.slice(0, cut) + '\n' + s.slice(cut);
          };
        }
      }
    }

    var titleText = String(c.title || '');
    var titles = [];
    if (titleText) {
      var tri = Number(c.tri) === 1;
      var tf = titleFs;
      var tts = { fontSize: tf, fontWeight: 700, fontFamily: 'inherit', overflow: 'truncate', rich: titleRichMap(tf) };
      if (narrow) tts.width = Math.max(120, Math.round(w * 0.92));
      titles.push({
        text: titleRich(titleText, tri),
        left: 'center',
        top: style === 'label' ? 8 : 6,
        textStyle: tts
      });
    }
    if (c.unit && style === 'grid' && !multi) {
      titles.push({
        text: '（' + c.unit + '）',
        left: 0,
        top: 4,
        textStyle: { color: C.ink3, fontSize: Math.max(10, Math.round(tf * (narrow ? 0.58 : 0.53))), fontWeight: 400 }
      });
    }

    /* 标题字号调大后要相应下移绘图区，否则标题会压到最高那根柱子 */
    if (c.title) top = Math.max(top, Math.round(titleFs * 2.2) + 8);

    var option = {
      animation: false,
      textStyle: { fontFamily: 'Alibaba PuHuiTi, sans-serif' },
      grid: { left: (multi && !horizontal) ? (narrow ? 26 : 80) : 8, right: (multi && !horizontal) ? (narrow ? 26 : 80) : (horizontal ? 48 : 10), top: top, bottom: multi ? (narrow ? 34 : 44) : 6, containLabel: true },
      tooltip: { show: false },
      series: series
    };
    if (multi) {
      option.color = sns.map(function (sn, si) { return seriesColor(si); });
      option.legend = {
        bottom: 2,
        left: 'center',
        icon: 'roundRect',
        itemWidth: narrow ? 12 : 16,
        itemHeight: narrow ? 11 : 14,
        itemGap: narrow ? 14 : 28,
        textStyle: { color: C.ink2, fontSize: legendFs, fontWeight: 500 },
        data: sns.map(function (sn, si) {
          return { name: sn, icon: 'roundRect', itemStyle: { color: seriesColor(si) } };
        })
      };
    }
    if (titles.length) option.title = titles;
    if (horizontal) {
      option.xAxis = val;
      option.yAxis = cat;
      option.yAxis.inverse = true;
    } else {
      option.xAxis = cat;
      option.yAxis = val;
    }
    return option;
  }

  function lineOption(c, w) {
    var rows = rowsOf(c);
    if (!rows.length) return null;
    var sns = seriesNamesOf(c);
    var explicit = colorArr(c.colors);
    var tf = numOr(c.titleFs, 34);
    var catFs = numOr(c.catFs, 20);
    var tickFs = numOr(c.tickFs, 20);
    var lineW = numOr(c.lineW, 3);
    var dotSize = numOr(c.dotSize, 7);
    var showVal = onOff(c.showVal, false);
    var valFs = numOr(c.valFs, 18);
    var top = c.title ? Math.max(74, Math.round(tf * 2.2) + 8) : 24;
    var option = {
      animation: false,
      textStyle: { fontFamily: 'Alibaba PuHuiTi, sans-serif' },
      title: baseTitle(c, tf, w),
      grid: { left: 8, right: 30, top: top, bottom: 8, containLabel: true },
      tooltip: { show: false },
      xAxis: Object.assign(axisCommon(catFs), {
        type: 'category',
        data: rows.map(function (r) { return r.name; }),
        splitLine: { show: false },
        boundaryGap: false
      }),
      yAxis: Object.assign(axisCommon(tickFs), { type: 'value' }),
      series: sns.map(function (sn, si) {
        var col = explicit[si] || T.SERIES_COLORS[si % T.SERIES_COLORS.length];
        return {
          name: sn,
          type: 'line',
          smooth: true,
          symbol: dotSize > 0 ? 'circle' : 'none',
          symbolSize: dotSize,
          lineStyle: { width: lineW, color: col },
          itemStyle: { color: col },
          label: {
            show: showVal,
            position: 'top',
            distance: 6,
            color: col,
            fontSize: valFs,
            fontWeight: 700,
            formatter: function (p) { return fmtNum(p.value); }
          },
          data: rows.map(function (r) {
            var v = (r.values || [])[si];
            var n = Number(v);
            return (v == null || v === '' || !isFinite(n)) ? null : n;
          })
        };
      })
    };
    if (c.unit) {
      option.title = option.title || {};
      option.title.subtext = '单位：' + c.unit;
      option.title.subtextStyle = { color: C.ink3, fontSize: Math.max(10, Math.round(tf * 0.53)) };
    }
    return option;
  }

  function donutOption(c, w) {
    var rows = rowsOf(c);
    if (!rows.length) return null;
    var pal = T.DONUT_COLORS;
    var explicit = colorArr(c.colors);
    var narrow = w > 0 && w < 560;
    var labFs = numOr(c.labelFs, narrow ? 20 : 26);
    var total = rows.reduce(function (a, r) {
      var n = Number(r.value);
      return a + (isFinite(n) ? n : 0);
    }, 0) || 1;
    return {
      animation: false,
      textStyle: { fontFamily: 'Alibaba PuHuiTi, sans-serif' },
      title: baseTitle(c, numOr(c.titleFs, 32), w),
      tooltip: { show: false },
      series: [{
        type: 'pie',
        radius: ['17%', '66%'],
        center: ['50%', '54%'],
        avoidLabelOverlap: true,
        padAngle: 0,
        itemStyle: { borderColor: '#FFFFFF', borderWidth: 2 },
        labelLine: { show: false },
        label: { show: false },
        data: rows.map(function (r, i) {
          var nm = String(r.name || '');
          var other = /其他|其它/.test(nm);
          var n = Number(r.value) || 0;
          var pct = n / total * 100;
          var col = explicit[i] || (other ? '#C9CDD6' : pal[i % pal.length]);
          var inside = pct >= 8;
          var lab;
          if (other) {
            lab = {
              show: true,
              position: 'inside',
              formatter: nm,
              color: '#8A93A3',
              fontSize: inside ? Math.round(labFs * 1.08) : Math.max(9, Math.round(labFs * 0.85)),
              fontWeight: 700
            };
          } else {
            lab = {
              show: true,
              position: inside ? 'inside' : 'outside',
              formatter: '{d}%',
              color: inside ? '#FFFFFF' : C.ink2,
              fontSize: inside
                ? Math.min(Math.round(labFs * 1.54), Math.round(labFs * 0.77 + pct * 0.42))
                : Math.max(9, Math.round(labFs * 0.85)),
              fontWeight: 700
            };
          }
          return { name: nm, value: n, itemStyle: { color: col }, label: lab };
        })
      }]
    };
  }

  function radarOption(c, w) {
    var dims = String(c.dims || '').split('/').map(function (s) { return s.trim(); }).filter(Boolean);
    var rows = rowsOf(c);
    if (!dims.length || !rows.length) return null;
    var pal = T.RADAR_COLORS;
    var explicit = colorArr(c.colors);
    var hasTitle = !!c.title;
    var narrow = w > 0 && w < 560;
    var ord = dims.map(function (d, i) { return i; });
    if (dims.length === 3) ord = [0, 2, 1];
    return {
      animation: false,
      textStyle: { fontFamily: 'Alibaba PuHuiTi, sans-serif' },
      title: baseTitle(c, numOr(c.titleFs, 32), w),
      tooltip: { show: false },
      legend: { show: false },
      color: pal,
      radar: {
        center: ['50%', hasTitle ? '60%' : '54%'],
        radius: hasTitle ? '82%' : '96%',
        indicator: ord.map(function (i) { return { name: dims[i] }; }),
        axisName: { color: C.ink2, fontSize: numOr(c.nameFs, narrow ? 15 : (hasTitle ? 20 : 22)), fontWeight: 400 },
        axisLabel: { show: false },
        splitNumber: 1,
        splitLine: { lineStyle: { color: '#333333', width: 1.2 } },
        axisLine: { lineStyle: { color: '#333333', width: 1 } },
        splitArea: { show: false }
      },
      series: [{
        type: 'radar',
        symbol: 'none',
        data: rows.map(function (r, i) {
          var col = explicit[i] || pal[i % pal.length];
          var vals = String(r.value == null ? '' : r.value).split('/').map(function (s) {
            var n = Number(s.trim());
            return isFinite(n) ? n : 0;
          });
          while (vals.length < dims.length) vals.push(0);
          return {
            name: r.name,
            value: ord.map(function (k) { return vals[k]; }),
            lineStyle: { width: 1.5, color: col },
            itemStyle: { color: col },
            areaStyle: { opacity: 0.3, color: col }
          };
        }).reverse()
      }]
    };
  }

  function buildOption(tpl, content, w) {
    var c = content || {};
    if (tpl === 'chart-bar') return barOption(c, w);
    if (tpl === 'chart-line') return lineOption(c, w);
    if (tpl === 'chart-donut') return donutOption(c, w);
    if (tpl === 'chart-radar') return radarOption(c, w);
    /* 图表工坊图表：spec 由 charts.js 统一转 ECharts 配置，避免两套图表引擎行为不一致 */
    if (tpl === 'chart-studio') {
      if (!c || !c.spec) return null;
      if (!window.CW || typeof window.CW.optionOf !== 'function') return null;
      try { return window.CW.optionOf(c.spec); } catch (e) { return null; }
    }
    return null;
  }

  /* ============================ 图表挂载 ============================ */

  var charts = [];

  function disposeCharts(root) {
    charts = charts.filter(function (inst) {
      var dom = null;
      try { dom = inst.getDom(); } catch (e) { dom = null; }
      var hit = !root || !dom || !document.body.contains(dom) || root.contains(dom);
      if (!hit) return true;
      try { inst.dispose(); } catch (e2) { /* noop */ }
      if (dom && dom.__chart === inst) { try { delete dom.__chart; } catch (e3) { dom.__chart = null; } }
      if (dom && dom.__chartRO) { try { dom.__chartRO.disconnect(); } catch (e4) { /* noop */ } dom.__chartRO = null; }
      if (dom) {
        lazyCharts.delete(dom);
        try { if (chartObserver.inst) chartObserver.inst.unobserve(dom); } catch (e5) { /* noop */ }
      }
      return false;
    });
    if (root) {
      Array.prototype.forEach.call(root.querySelectorAll('.ps-chart'), function (el) {
        lazyCharts.delete(el);
        try { if (chartObserver.inst) chartObserver.inst.unobserve(el); } catch (e6) { /* noop */ }
      });
    }
  }

  function findBlock(doc, bid) {
    var floors = (doc && doc.floors) || [];
    for (var i = 0; i < floors.length; i++) {
      var bs = floors[i].blocks || [];
      for (var j = 0; j < bs.length; j++) {
        if (bs[j].id === bid) return bs[j];
      }
    }
    return null;
  }

  var lazyCharts = new WeakMap();

  /* 图表是懒加载的，真正 setOption 时全局主题可能已被另一篇文档（如封面缩略图）换掉。
     每个画布把自己的主题挂在 __fsTheme 上，构图时临时切回画布主题，画完再还原。 */
  function withHostTheme(el, fn) {
    var page = el && el.closest ? el.closest('.push-page') : null;
    if (!page || page.__fsTheme === undefined || !T.restoreTheme) return fn();
    var prev = T.theme ? T.theme() : null;
    T.restoreTheme(page.__fsTheme);
    try { return fn(); } finally { T.restoreTheme(prev); }
  }

  function initChart(el, doc) {
    if (!el || el.__chart) return;
    var host = el.closest('[data-block]');
    if (!host) return;
    var block = findBlock(doc, host.getAttribute('data-block'));
    if (!block) return;
    var hasData = withHostTheme(el, function () { return buildOption(block.tpl, block.content); });
    if (!hasData) {
      el.innerHTML = '<div class="ps-chart-empty">数据待填</div>';
      return;
    }
    var inst = window.echarts.init(el, null, { renderer: 'canvas' });
    var cw = 0;
    try { cw = inst.getWidth() || el.clientWidth || 0; } catch (e6) { cw = el.clientWidth || 0; }
    var option = withHostTheme(el, function () { return buildOption(block.tpl, block.content, cw); });
    inst.setOption(option || hasData, true);
    el.__chart = inst;
    el.__chartW = cw;
    function retune(force) {
      if (!el.__chart || el.__chart !== inst) return;
      var w2 = el.clientWidth || 0;
      var h2 = el.clientHeight || 0;
      if (!w2) return;
      var prevN = (el.__chartW || 0) > 0 && (el.__chartW || 0) < 560;
      var nextN = w2 < 560;
      var dw = Math.abs(w2 - (el.__chartW || 0));
      if (prevN === nextN && dw <= 1 && !force) return;
      el.__chartW = w2;
      try {
        if (h2) inst.resize({ width: w2, height: h2 });
        else inst.resize({ width: w2 });
      } catch (e7) { try { inst.resize(); } catch (e8) { /* noop */ } }
      if (prevN !== nextN) {
        try {
          var opt = withHostTheme(el, function () { return buildOption(block.tpl, block.content, w2); });
          inst.setOption(opt || {}, true);
        } catch (e9) { /* noop */ }
      }
    }
    el.__chartRetune = retune;
    requestAnimationFrame(function () {
      retune(true);
      requestAnimationFrame(function () { retune(false); });
    });
    if (window.ResizeObserver) {
      if (el.__chartRO) { try { el.__chartRO.disconnect(); } catch (e4) { /* noop */ } }
      var ro = new ResizeObserver(function () { retune(false); });
      ro.observe(el);
      el.__chartRO = ro;
    }
    charts.push(inst);
  }

  function chartObserver() {
    if (!window.IntersectionObserver) return null;
    if (!chartObserver.inst) {
      chartObserver.inst = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          var el = entry.target;
          var rec = lazyCharts.get(el);
          lazyCharts.delete(el);
          if (chartObserver.inst) chartObserver.inst.unobserve(el);
          if (rec) initChart(el, rec.doc);
        });
      }, { rootMargin: '900px 0px' });
    }
    return chartObserver.inst;
  }

  function mountIn(scope, doc, forceAll) {
    if (!window.echarts) return;
    var nodes = scope.querySelectorAll('.ps-chart');
    var obs = forceAll ? null : chartObserver();
    Array.prototype.forEach.call(nodes, function (el) {
      if (el.__chart) return;
      // 数据为空的图表不用进懒加载队列，直接给占位
      if (!obs) { initChart(el, doc); return; }
      lazyCharts.set(el, { doc: doc });
      obs.observe(el);
    });
  }

  // 导出前强制把所有图表挂载出来（懒加载的还没进视口，截图会是空的）
  function mountAllCharts(scope, doc) {
    if (!window.echarts) return;
    var nodes = scope.querySelectorAll('.ps-chart');
    Array.prototype.forEach.call(nodes, function (el) { initChart(el, doc); });
  }

  function resizeCharts() {
    charts.forEach(function (inst) {
      try { inst.resize(); } catch (e) { /* noop */ }
    });
  }

  /* 自由版式（图片复刻产物）内部是固定像素绝对坐标，按外层可用宽度等比缩放 */
  function fitFreeOne(wrap) {
    if (!wrap || !wrap.firstElementChild) return;
    var inner = wrap.firstElementChild;
    if (!inner.className || String(inner.className).indexOf('ps-free-in') < 0) return;
    /* 图表补画要和缩放解耦：容器宽度为 0（隐藏 tab / 还没进文档）时也要先画出来，
       否则导出那一刻卡片上就是一块白。保存下来的 HTML 里没有图表本体
       （序列化时引擎容器被摘掉了），全靠这里按 data-chart-* 补画。 */
    if (window.FreeReplica && window.FreeReplica.repaintCharts) {
      try { window.FreeReplica.repaintCharts(inner); } catch (e) { /* 画不出来就保留原图 */ }
    }
    var fw = parseFloat(wrap.getAttribute('data-fr-w')) || 1080;
    var fh = parseFloat(wrap.getAttribute('data-fr-h')) || 0;
    var avail = wrap.clientWidth || 0;
    /* 容器还没进文档 / 处在隐藏 tab 时宽度为 0，交给 ResizeObserver 在可见后重算 */
    if (avail <= 0) return;
    var k = Math.round((avail / fw) * 100000) / 100000;
    inner.style.transform = 'scale(' + k + ')';
    /* 老数据里的 data-fr-h 可能记的是 iframe 视口高度（600），比内容高一大截。
       这种「写死高度远大于内容」的情况按内容实际底边收一收，
       否则卡片会浮在容器上半、下面留一大片空白，看着像被压扁 */
    var useH = fh;
    var real = freeContentBottom(inner, k);
    if (real > 0 && fh > 0 && real < fh * 0.8) useH = real;
    /* aspect-ratio 兜底：浏览器不支持时高度会塌成 0，这里直接按缩放比写死 */
    if (useH > 0) wrap.style.height = Math.round(useH * k) + 'px';
    wrap.style.setProperty('--ps-free-k', String(k));
  }

  /* 量出自由版式内容在「未缩放坐标」下的底边：根容器自己的写死高度不算，只看它里面的东西。
     注意：getBoundingClientRect 里已经包含了外层舞台（.cl-stage）的缩放，只除以 inner 自己的
     k 会算小一大截（640px 的版式被量成 135px，再被 overflow:hidden 裁成一条）。
     所以用「inner 的屏幕高 / inner 的布局高」反推真实总缩放。 */
  function freeContentBottom(inner, k) {
    if (!k || k <= 0) return 0;
    var ih = inner.offsetHeight || 0;
    var rh = inner.getBoundingClientRect().height || 0;
    var total = (ih > 0 && rh > 0) ? rh / ih : k;
    if (!total || total <= 0) return 0;
    var base = inner.getBoundingClientRect().top;
    var max = 0;
    var nodes = inner.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i += 1) {
      var n = nodes[i];
      if (n.getAttribute && n.getAttribute('data-fr-root') != null) continue;
      var r = n.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) continue;
      var b = (r.bottom - base) / total;
      if (b > max) max = b;
    }
    return Math.ceil(max);
  }

  var freeRO = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(function (entries) {
    for (var i = 0; i < entries.length; i += 1) fitFreeOne(entries[i].target);
  }) : null;

  function fitFree(scope) {
    if (!scope || !scope.querySelectorAll) return;
    var list = scope.querySelectorAll('.ps-free');
    for (var i = 0; i < list.length; i += 1) {
      fitFreeOne(list[i]);
      if (freeRO && !list[i].__psFreeRO) {
        list[i].__psFreeRO = 1;
        try { freeRO.observe(list[i]); } catch (e) { /* noop */ }
      }
    }
  }

  if (window.addEventListener) {
    window.addEventListener('resize', function () { fitFree(document); });
  }

  /* ============================ 对外 ============================ */

  function renderPage(host, doc, opts) {
    opts = opts || {};
    /* 封面缩略图会在隐藏容器里渲染别的文档：必须保存/恢复全局主题，
       否则渲染完一张内置风格的封面后，正在编辑的自定义风格色板会被还原成默认色。 */
    var prevTheme = T.theme ? T.theme() : null;
    var editing = opts.editing !== false;
    var styleId = (doc && doc.meta && doc.meta.styleId) || '';
    var style = styleOf(styleId);
    /* 自定义风格统一用 custom 皮肤，颜色走内联 --fs-* 变量；找不到定义时也按 custom 渲染，避免样式丢失后一片白 */
    var isCustom = !!styleId && ((style && style.custom) || styleId.charAt(0) === 'c');
    if (isCustom) {
      host.setAttribute('data-fstyle', 'custom');
      var vars = T.styleVars ? T.styleVars(style) : '';
      if (vars) host.setAttribute('style', vars);
      else host.removeAttribute('style');
      /* 复刻卡片皮：只换外壳，卡片内部文字/数字/图表保持灰稿色 */
      if (/--fs-shell-only\s*:/.test(vars)) {
        host.setAttribute('data-fskin', 'shell');
        /* 皮里抽到了标题槽的真实样式：打开「标题套皮」开关，
           让楼层大标题/小标题组件显示成复刻确定的样子。 */
        if (/--fs-(hot|normal)-title-(bg|color|size|radius)\s*:/.test(vars)) host.setAttribute('data-fs-title', '1');
        else host.removeAttribute('data-fs-title');
        /* 任意一张皮带可用 HTML 就启用「皮直出」模式：
           皮的渐变 / 丝带 / 折角 / 斜纹 / 反白文字原样保留 */
        var rpLive = style && style.replica && style.replica.skins;
        var hasLive = false;
        if (rpLive) {
          ['hot', 'normal'].forEach(function (k) {
            if (rpLive[k] && String(rpLive[k].html || '').trim()) hasLive = true;
          });
        }
        if (hasLive && window.PushSkinLive) host.setAttribute('data-fskin-live', '1');
        else host.removeAttribute('data-fskin-live');
      } else {
        host.removeAttribute('data-fskin');
        host.removeAttribute('data-fs-title');
        host.removeAttribute('data-fskin-live');
      }
      /* 风格包选了图片头图：让 CSS 把 generated 头图铺成背景、文字反白 */
      if (style && style.pack && style.pack.heroMode === 'image') host.setAttribute('data-fshero', 'img');
      else host.removeAttribute('data-fshero');
    } else {
      host.setAttribute('data-fstyle', styleId || 'none');
      host.removeAttribute('style');
      host.removeAttribute('data-fshero');
      host.removeAttribute('data-fskin');
      host.removeAttribute('data-fskin-live');
      host.removeAttribute('data-fs-title');
    }
    /* 用户手调的整幅背景色优先于风格自带底色；清空后回到风格默认 */
    var canvasBg = bgHex(doc && doc.meta && doc.meta.canvasBg);
    if (canvasBg) {
      if (isCustom) host.style.setProperty('--fs-canvas-bg', canvasBg);
      host.style.setProperty('background-color', canvasBg);
    }
    /* 组件与图表的颜色来自 JS 常量，必须在渲染前按风格改写，否则只有外壳换肤 */
    if (T.applyTheme) T.applyTheme(style);
    host.__fsTheme = T.theme ? T.theme() : null;
    disposeCharts(host);
    host.innerHTML = (doc.floors || []).map(function (f) { return floorHTML(f, editing, style); }).join('');
    mountIn(host, doc);
    fitFree(host);
    if (!opts.keepTheme && T.restoreTheme) T.restoreTheme(prevTheme);
    else if (!opts.keepTheme && prevTheme && T.applyTheme) T.applyTheme(prevTheme);
    return host;
  }

  function rerenderBlock(host, doc, bid) {
    if (host.__fsTheme && T.restoreTheme) T.restoreTheme(host.__fsTheme);
    var el = host.querySelector('[data-block="' + bid + '"]');
    if (!el) return false;
    var block = findBlock(doc, bid);
    if (!block) return false;
    var wrap = document.createElement('div');
    wrap.innerHTML = blockHTML(block, host.classList.contains('is-edit'));
    var next = wrap.firstChild;
    disposeCharts(el);
    el.parentNode.replaceChild(next, el);
    mountIn(next, doc);
    fitFree(next);
    return true;
  }

  function rerenderFloor(host, doc, fid) {
    if (host.__fsTheme && T.restoreTheme) T.restoreTheme(host.__fsTheme);
    var el = host.querySelector('[data-floor="' + fid + '"]');
    if (!el) return false;
    var floor = (doc.floors || []).filter(function (f) { return f.id === fid; })[0];
    if (!floor) return false;
    var editing = el.classList.contains('is-edit');
    var wrap = document.createElement('div');
    wrap.innerHTML = floorHTML(floor, editing, styleOf((doc.meta || {}).styleId));
    var next = wrap.firstChild;
    disposeCharts(el);
    el.parentNode.replaceChild(next, el);
    mountIn(next, doc);
    fitFree(next);
    return true;
  }

  /* 数据绑定：b.bind = { 'items.0.v': {from:'g2_structure.market_cap_median_yi', fmt:0} } */
  function applyBind(doc, snap) {
    if (!snap) return 0;
    var n = 0;
    (doc.floors || []).forEach(function (f) {
      (f.blocks || []).forEach(function (b) {
        var bind = b.bind || {};
        Object.keys(bind).forEach(function (dst) {
          var spec = bind[dst];
          if (!spec) return;
          if (String(dst).charAt(0) === '@') return;   // 段内绑定由服务端按锚点替换，不走整字段快照
          var src = typeof spec === 'string' ? spec : spec.from;
          if (!src) return;
          var val = T.getPath(snap, src);
          if (val == null || val === '') return;
          var out = val;
          if (spec.fmt != null) {
            var num = Number(val);
            if (!isFinite(num)) return;
            out = num.toFixed(spec.fmt);
          } else if (typeof val === 'number' && spec.round != null) {
            out = String(Math.round(val * Math.pow(10, spec.round)) / Math.pow(10, spec.round));
          }
          if (spec.prefix) out = spec.prefix + out;
          if (spec.suffix) out = out + spec.suffix;
          if (!b.content) b.content = {};
          T.setPath(b.content, dst, String(out));
          n++;
        });
      });
    });
    return n;
  }

  window.PushRender = {
    GAP: GAP,
    W: W,
    spanStyle: spanStyle,
    blockHTML: blockHTML,
    blockFrame: blockFrame,
    blockInnerStyle: blockInnerStyle,
    floorHTML: floorHTML,
    floorTypeOf: floorTypeOf,
    buildOption: buildOption,
    renderPage: renderPage,
    rerenderBlock: rerenderBlock,
    rerenderFloor: rerenderFloor,
    mountIn: mountIn,
    mountAllCharts: mountAllCharts,
    fitFree: fitFree,
    disposeCharts: disposeCharts,
    resizeCharts: resizeCharts,
    applyBind: applyBind,
    findBlock: findBlock,
    charts: function () { return charts; }
  };
})();
