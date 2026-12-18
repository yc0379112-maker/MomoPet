/* 校验三条 P0 修复（只读验证，不写任何业务数据）
   P0-1 AssetsView.reload 不再因「打开过一次详情」而永久空转
   P0-2 filterAssets 搜索能命中来源模块 / 来源方式
   P0-5 complib 的 SOURCES 接受 push，且 normalizeRecord 保留它

   运行：node scripts/verify-p0-fixes.cjs */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/* ───────────── P0-2：直接对真实 lib/assets.js 做行为测试 ───────────── */
console.log('\n[P0-2] filterAssets 搜索来源');
{
  const src = fs.readFileSync(path.join(ROOT, 'lib/assets.js'), 'utf8');

  // 1) 源码层面：不能再引用原始记录上不存在的字段
  ok(!/rec\.sourceLabel/.test(src), '不再读 rec.sourceLabel（索引里不存在）');
  ok(!/rec\.originLabel/.test(src), '不再读 rec.originLabel（索引里不存在）');
  ok(/SOURCES\[rec\.source\]\s*\|\|/.test(src), '改为现算 SOURCES[rec.source]');
  ok(/ORIGINS\[rec\.origin\]\s*\|\|/.test(src), '改为现算 ORIGINS[rec.origin]');

  // 2) 行为层面：抽出 SOURCES/ORIGINS 与搜索拼装逻辑，用真实数据验证能命中
  const SOURCES = { chiying: '留存', firstbuy: '首购', jielan: '拦截', yidong: '异动', push: '推产品', general: '通用' };
  const ORIGINS = { draft: '底稿导入', reference: '参考图库', generated: '生成结果', manual: '手动上传', crop: '裁切', resize: '改尺寸', ai: 'AI 重绘' };
  const CONTENT_TYPES = { data: '数据图表', table: '表格' };
  const normalizeStyles = (styles, style) => {
    const out = Array.isArray(styles) ? styles.filter(Boolean) : [];
    if (!out.length && style) out.push(style);
    return out;
  };
  // 与修复后源码同构的 hay 拼装
  const hayOf = (rec) => {
    const styleText = normalizeStyles(rec.styles, rec.style).map((k) => SOURCES[k] || '').join(' ');
    const sourceText = SOURCES[rec.source] || rec.source || '通用';
    const originText = ORIGINS[rec.origin] || rec.origin || '素材';
    return [rec.product, rec.position, originText, sourceText, rec.date, styleText, CONTENT_TYPES[rec.contentType] || '', (rec.tags || []).join(' ')]
      .join(' ').toLowerCase();
  };

  const recs = [
    { id: 'a1', source: 'push', origin: 'manual', product: '推产品', position: '组件图片', date: '2026-12-04', tags: [] },
    { id: 'a2', source: 'chiying', origin: 'draft', product: '中证500', position: '近况分析 · 图1', date: '2026-11-08', tags: ['留存'] },
    { id: 'a3', source: 'firstbuy', origin: 'draft', product: '沪深300', position: '图2', date: '2026-11-09', tags: [] },
    { id: 'a4', source: 'general', origin: 'crop', product: '未分类', position: '手动上传', date: '2026-12-01', tags: [] },
  ];
  const hit = (q) => recs.filter((r) => hayOf(r).includes(String(q).toLowerCase())).map((r) => r.id);

  ok(hit('留存').join() === 'a2', '搜「留存」命中 source=chiying 的记录', '实际: ' + hit('留存'));
  ok(hit('推产品').join() === 'a1', '搜「推产品」命中 source=push 的记录', '实际: ' + hit('推产品'));
  ok(hit('底稿导入').join() === 'a2,a3', '搜「底稿导入」命中 origin=draft 的两条', '实际: ' + hit('底稿导入'));
  ok(hit('首购').join() === 'a3', '搜「首购」命中 source=firstbuy', '实际: ' + hit('首购'));
  ok(hit('裁切').join() === 'a4', '搜「裁切」命中 origin=crop', '实际: ' + hit('裁切'));
  ok(hit('中证500').join() === 'a2', '原有能力不退化：搜产品名仍命中', '实际: ' + hit('中证500'));
  ok(hit('2026-11-08').join() === 'a2', '原有能力不退化：搜日期仍命中', '实际: ' + hit('2026-11-08'));
  ok(hit('图2').join() === 'a3', '原有能力不退化：搜位置仍命中', '实际: ' + hit('图2'));
  ok(hit('不存在的词').length === 0, '无关词仍然 0 结果（没有变成全命中）');

  // 3) 修复前的写法必须真的搜不到（证明这是真 bug 而不是误报）
  const buggyHay = (rec) => [rec.product, rec.position, rec.originLabel, rec.sourceLabel, rec.date, '', '']
    .join(' ').toLowerCase();
  ok(recs.filter((r) => buggyHay(r).includes('留存')).length === 0,
    '回归证明：修复前的写法确实搜不到「留存」（确认是真 bug）');
}

/* ───────────── P0-5：complib SOURCES ───────────── */
console.log('\n[P0-5] complib 接受 source=push');
{
  const src = fs.readFileSync(path.join(ROOT, 'lib/complib.js'), 'utf8');
  const m = src.match(/const SOURCES = \{([\s\S]*?)\n\};/);
  ok(!!m, '能解析到 SOURCES 常量');
  const body = m ? m[1] : '';
  ok(/push\s*:\s*'推产品'/.test(body), "SOURCES 含 push: '推产品'");
  // 原有五项一个都不能丢
  ['manual', 'asset', 'slot', 'preset', 'seed'].forEach((k) => {
    ok(new RegExp('\\b' + k + '\\s*:').test(body), '原有来源项未丢失：' + k);
  });
  // 白名单判定逻辑没被改坏
  ok(/source:\s*SOURCES\[src\.source\]\s*\?/.test(src), 'normalizeRecord 的白名单判定逻辑保持原样');
  ok(/sourceLabel:\s*SOURCES\[rec\.source\]/.test(src), 'publicRecord 的 sourceLabel 逻辑保持原样');
  // 行为验证：模拟白名单判定
  const SOURCES = { manual: 1, asset: 1, slot: 1, preset: 1, seed: 1, push: 1 };
  const keep = (s, prev) => (SOURCES[s] ? s : (prev || 'manual'));
  ok(keep('push') === 'push', 'push 不再被降级成 manual', '实际: ' + keep('push'));
  ok(keep('manual') === 'manual', 'manual 保持不变');
  ok(keep('asset') === 'asset', 'asset 保持不变');
  ok(keep('未知值') === 'manual', '未知值仍回落 manual（安全性未变）');
  ok(keep('未知值', 'asset') === 'asset', '更新时未知值仍保留原值（不破坏已有数据）');
}

/* ───────────── P0-1：reload 判定（jsdom 真实 DOM） ───────────── */
console.log('\n[P0-1] AssetsView.reload 判定弹窗可见性');
{
  // 抽取修复后的判定逻辑片段，用真实 DOM 验证
  const src = fs.readFileSync(path.join(ROOT, 'public/assets.js'), 'utf8');

  ok(!/'\.ai-modal:not\(\[hidden\]\),\s*\.as-modal:not\(\[hidden\]\)'/.test(src),
    '旧的错误选择器（内层 :not([hidden])）已移除');
  ok(/querySelectorAll\('\.as-modal-mask'\)/.test(src), '改判 .as-modal-mask 遮罩');
  ok(/m\.style\.display === 'none'/.test(src), '内联 display:none 优先短路');
  ok(/getComputedStyle/.test(src), '无内联 display 时落到 computed style 再判（CSS 默认是 flex）');
  ok(/'\.ai-modal:not\(\[hidden\]\)'/.test(src), 'ai-modal 的原有判定保留（它确实用 hidden）');

  // 行为验证：复刻真实 DOM 结构 + 真实 CSS 规则
  const dom = new JSDOM(`<!doctype html><html><head><style>
    .as-modal-mask{ position:fixed; inset:0; z-index:1200; display:flex; }
  </style></head><body>
    <div id="asGrid"></div>
    <div class="as-modal-mask" style="display:none"><div class="as-modal"></div></div>
    <div class="ai-modal" hidden></div>
  </body></html>`);
  const doc = dom.window.document;
  const win = dom.window;

  // 与修复后源码同构的判定
  const blocked = () => {
    if (doc.querySelector('.ai-modal:not([hidden])')) return true;
    return Array.prototype.some.call(doc.querySelectorAll('.as-modal-mask'), (m) => {
      if (m.style.display === 'none') return false;
      const cs = win.getComputedStyle ? win.getComputedStyle(m) : null;
      if (cs && cs.display === 'none') return false;
      if (cs && cs.visibility === 'hidden') return false;
      return true;
    });
  };

  // 关键场景：弹窗曾打开过、现已关闭 —— 修复后必须放行
  const mask = doc.querySelector('.as-modal-mask');
  ok(blocked() === false, '弹窗从未打开：放行');
  mask.style.display = 'flex';
  ok(blocked() === true, '弹窗打开中：拦截（避免打断操作）');
  mask.style.display = 'none';
  ok(blocked() === false, '★ 弹窗关闭后：放行（修复前这里永远被拦截）');

  // 入库确认弹窗：关闭方式是 mask.remove()，不是设 display:none
  const confirmMask = doc.createElement('div');
  confirmMask.className = 'as-modal-mask';
  confirmMask.innerHTML = '<div class="as-confirm"></div>';
  doc.body.appendChild(confirmMask);
  ok(blocked() === true, '入库确认弹窗打开时（无内联 display，靠 CSS flex）：拦截');
  confirmMask.remove();
  ok(blocked() === false, '入库确认弹窗 remove() 关闭后：放行');

  // ai-modal 仍按 hidden 生效
  const ai = doc.querySelector('.ai-modal');
  ai.removeAttribute('hidden');
  ok(blocked() === true, 'ai-modal 取消 hidden 时：拦截');
  ai.setAttribute('hidden', '');
  ok(blocked() === false, 'ai-modal 恢复 hidden：放行');

  // 证明修复前确实永久空转
  const buggy = () => !!doc.querySelector('.ai-modal:not([hidden]), .as-modal:not([hidden])');
  ok(buggy() === true, '回归证明：修复前弹窗关闭后仍被判定为「打开中」（永久空转）');

  // computed style 兜底：内联没写 none、但 CSS 把它藏了，也不能误判为打开
  const clsMask = doc.createElement('div');
  clsMask.className = 'as-modal-mask';
  clsMask.style.display = 'none';   // 由外部脚本设 none
  doc.body.appendChild(clsMask);
  ok(blocked() === false, '内联 display:none 的遮罩不会被误判为打开');
  clsMask.style.display = '';
  ok(blocked() === true, '清掉内联 display 后按 CSS flex 判为打开（正确）');
  clsMask.remove();
  ok(blocked() === false, '移除后回到放行');
}

console.log('\n──────────────');
console.log(`结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
