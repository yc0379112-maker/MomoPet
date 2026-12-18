// PS 画布 · 平台 AI 接入（AI 文案改写/生成 + AI 图像生成/图生图）
(function () {
  const $ = (id) => document.getElementById(id);
  let hooks = null;
  let textMode = 'rewrite';
  let textAbort = null;
  let imgAbort = null;
  let lastText = '';
  let lastImage = '';

  const MODE_PROMPT = {
    rewrite: '在不改变核心含义的前提下改写这段文案，使其更自然、更有传播力。',
    polish: '润色这段文案，优化措辞、节奏与专业度，保持原意。',
    expand: '扩写这段文案，补充细节与价值点，风格保持一致，长度约为原文的 1.5~2 倍。',
    shorten: '精简这段文案，保留核心信息、去除冗余，长度不超过原文的 60%。',
    title: '根据这段内容提炼 5 个吸睛标题，每行一个，不要序号和引号。',
    translate: '翻译成自然、地道的英文，保留专业术语的准确性。',
    custom: '按补充要求处理这段文案。',
  };

  function api() { return window.Api || (window.parent && window.parent.Api) || null; }

  function refreshConfig() {
    const A = api();
    const tcfg = $('aiTextCfg');
    const icfg = $('aiImgCfg');
    if (!A) {
      if (tcfg) tcfg.textContent = '未加载 AI 模块';
      if (icfg) icfg.textContent = '未加载 AI 模块';
      return;
    }
    try {
      if (tcfg) tcfg.textContent = A.isTextReady ? (A.isTextReady() ? '模型：' + A.getTextConfig().textModel : '未配置文本模型') : '';
    } catch (e) { if (tcfg) tcfg.textContent = ''; }
    try {
      if (icfg) {
        const c = A.getConfig ? A.getConfig() : null;
        icfg.textContent = c ? (c.apiKey ? '模型：' + c.imageModel : '未配置图像 Key') : '';
      }
    } catch (e) { if (icfg) icfg.textContent = ''; }
  }

  function refreshTarget() {
    const el = $('aiTextTarget');
    if (!el || !hooks) return;
    const ctx = hooks.getTextContext ? hooks.getTextContext() : null;
    if (!ctx || ctx.source === 'none') {
      el.textContent = '未选中文字：将根据下方要求直接生成新文案';
    } else {
      const preview = String(ctx.text || '').replace(/\s+/g, ' ').slice(0, 28);
      el.textContent = '当前目标：' + ctx.name + ' · "' + preview + (String(ctx.text || '').length > 28 ? '…' : '') + '"';
    }
  }

  function setTextOut(text) {
    lastText = text || '';
    const out = $('aiTextOut');
    if (out) out.textContent = lastText;
  }

  function buildPrompt(ctx, extra) {
    const mode = textMode;
    const req = extra ? ('\n【补充要求】' + extra) : '';
    if (!ctx || ctx.source === 'none' || !String(ctx.text || '').trim()) {
      return '请按以下要求创作一段中文文案：\n' + (MODE_PROMPT[mode] || MODE_PROMPT.custom) + req + '\n如果补充要求为空，则围绕基金运营/投资者教育主题写一段 80~150 字的通用文案。只输出文案本身。';
    }
    return '【原文案】\n' + ctx.text + '\n\n【任务】\n' + MODE_PROMPT[mode] + req + '\n\n只输出处理后的文案本身，不要解释、不要加引号、不要代码块。';
  }

  async function goText() {
    const A = api();
    const status = $('aiTextStatus');
    if (!A) { if (status) status.textContent = '未检测到平台 AI 模块。'; return; }
    if (!A.isTextReady || !A.isTextReady()) {
      if (status) status.textContent = '请先在平台「AI 配置」里填写文本模型（Base URL / Key / 模型名）。';
      return;
    }
    if (textAbort) textAbort.abort();
    textAbort = new AbortController();
    const goBtn = $('aiTextGo'), stopBtn = $('aiTextStop');
    if (goBtn) goBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;
    if (status) status.textContent = 'AI 正在思考…';
    setTextOut('');
    const ctx = hooks.getTextContext ? hooks.getTextContext() : null;
    const extra = ($('aiTextPrompt') && $('aiTextPrompt').value || '').trim();
    const messages = [
      { role: 'system', content: '你是博道基金运营平台的专业内容编辑，擅长基金营销、投教与运营文案。严格遵守用户的任务要求，只输出结果文案。' },
      { role: 'user', content: buildPrompt(ctx, extra) },
    ];
    try {
      let full = '';
      const run = A.chatStream
        ? A.chatStream({ messages: messages, temperature: 0.7, signal: textAbort.signal, onDelta: (d, f) => { full = f || (full + d); setTextOut(full); if (status) status.textContent = '生成中… ' + full.length + ' 字'; } })
        : A.chat({ messages: messages, temperature: 0.7, signal: textAbort.signal });
      const out = await run;
      const finalText = String(out || full || '').trim();
      if (finalText) setTextOut(finalText);
      if (status) status.textContent = finalText ? '完成 · ' + finalText.length + ' 字' : '没有返回内容';
    } catch (e) {
      if (e && e.name === 'AbortError') { if (status) status.textContent = '已停止生成'; }
      else if (status) status.textContent = '生成失败：' + String((e && e.message) || e);
    } finally {
      textAbort = null;
      if (goBtn) goBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('图片读取失败'));
      fr.readAsDataURL(blob);
    });
  }

  async function goImage() {
    const A = api();
    const status = $('aiImgStatus');
    if (!A) { if (status) status.textContent = '未检测到平台 AI 模块。'; return; }
    const c = A.getConfig ? A.getConfig() : null;
    if (!c || !c.apiKey) {
      if (status) status.textContent = '请先在平台「AI 配置」里填写图像模型 API Key。';
      return;
    }
    const prompt = ($('aiImgPrompt') && $('aiImgPrompt').value || '').trim();
    if (!prompt) { if (status) status.textContent = '请先输入图像描述。'; return; }
    if (imgAbort) imgAbort.abort();
    imgAbort = new AbortController();
    const goBtn = $('aiImgGo'), stopBtn = $('aiImgStop');
    if (goBtn) goBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;
    const opts = {
      prompt: prompt,
      size: ($('aiImgSize') && $('aiImgSize').value) || '1:1',
      quality: ($('aiImgQuality') && $('aiImgQuality').value) || 'medium',
      resolution: ($('aiImgRes') && $('aiImgRes').value) || '2k',
      transparent: !!($('aiImgTransparent') && $('aiImgTransparent').checked),
      signal: imgAbort.signal,
      onProgress: (msg) => { if (status) status.textContent = String(msg || '生成中…'); },
    };
    try {
      const useRef = !!($('aiImgUseSel') && $('aiImgUseSel').checked);
      let res;
      if (useRef) {
        const file = hooks.getRefImageFile ? await hooks.getRefImageFile() : null;
        if (!file) throw new Error('当前没有可用于图生图的选中图层（请选择一个图片图层，或关闭「用选中图层作为参考图」）');
        if (status) status.textContent = '使用选中图层作为参考图…';
        res = await A.edit(Object.assign({ images: [file] }, opts));
      } else {
        res = await A.generate(opts);
      }
      if (!res) throw new Error('接口未返回图片');
      let dataUrl = '';
      if (res.imageBlob) dataUrl = await blobToDataUrl(res.imageBlob);
      else if (res.b64) dataUrl = 'data:image/png;base64,' + res.b64;
      else if (res.rawUrl) dataUrl = res.rawUrl;
      if (!dataUrl) throw new Error('无法解析返回的图片');
      lastImage = dataUrl;
      const wrap = $('aiImgResult'), img = $('aiImgPreview');
      if (img) img.src = dataUrl;
      if (wrap) wrap.style.display = 'block';
      if (status) status.textContent = '生成完成，可插入画布。';
    } catch (e) {
      if (e && e.name === 'AbortError') { if (status) status.textContent = '已停止生成'; }
      else if (status) status.textContent = '生成失败：' + String((e && e.message) || e);
    } finally {
      imgAbort = null;
      if (goBtn) goBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;
    }
  }

  function bind() {
    const modes = $('aiTextModes');
    if (modes) {
      modes.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-mode]');
        if (!b) return;
        textMode = b.getAttribute('data-mode');
        modes.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      });
    }
    const goT = $('aiTextGo'); if (goT) goT.addEventListener('click', goText);
    const stopT = $('aiTextStop'); if (stopT) stopT.addEventListener('click', () => { if (textAbort) textAbort.abort(); });
    const apply = $('aiTextApply');
    if (apply) apply.addEventListener('click', () => {
      if (!lastText) return hooks.toast('还没有可应用的文案');
      if (!hooks.applyText(lastText, false)) hooks.toast('请先选中一个文字图层，或改用「新建文字图层」');
    });
    const applyNew = $('aiTextApplyNew');
    if (applyNew) applyNew.addEventListener('click', () => {
      if (!lastText) return hooks.toast('还没有可应用的文案');
      hooks.applyText(lastText, true);
    });
    const applyPSD = $('aiTextApplyPSD');
    if (applyPSD) applyPSD.addEventListener('click', () => {
      if (!lastText) return hooks.toast('还没有可应用的文案');
      if (!hooks.applyTextToPSD(lastText)) hooks.toast('请先在「PSD 原稿」面板选中一个原稿文字层');
    });
    const goI = $('aiImgGo'); if (goI) goI.addEventListener('click', goImage);
    const stopI = $('aiImgStop'); if (stopI) stopI.addEventListener('click', () => { if (imgAbort) imgAbort.abort(); });
    const ins = $('aiImgInsert');
    if (ins) ins.addEventListener('click', () => {
      if (!lastImage) return hooks.toast('还没有生成的图片');
      hooks.insertImage(lastImage, 'layer');
    });
    const insBg = $('aiImgInsertBg');
    if (insBg) insBg.addEventListener('click', () => {
      if (!lastImage) return hooks.toast('还没有生成的图片');
      hooks.insertImage(lastImage, 'bg');
    });
    const A = api();
    if (A && A.hydrateConfig) {
      Promise.resolve().then(() => A.hydrateConfig()).catch(() => {}).then(refreshConfig);
    }
    window.addEventListener('ai-config-changed', refreshConfig);
    refreshConfig();
  }

  window.PSAI = {
    init(h) {
      hooks = h;
      bind();
      refreshTarget();
    },
    refreshConfig: refreshConfig,
    refreshTarget: refreshTarget,
  };
})();
