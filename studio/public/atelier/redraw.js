// redraw.js — AI 蓝底重绘
// 上传一张参考图 + 写下改造要求 → 让图像模型读出原图的构图与内容，
// 重绘成 #1677ff 纯色底的扁平矢量插画，最后走 Imaging.processExactBlue 校色。

(() => {
  const $ = (s) => document.querySelector(s);
  const els = {
    drop: $("#redraw-drop"),
    input: $("#redraw-input"),
    preview: $("#redraw-preview"),
    ask: $("#redraw-ask"),
    quick: $("#redraw-quick"),
    resolution: $("#redraw-resolution"),
    quality: $("#redraw-quality"),
    calibrate: $("#redraw-calibrate"),
    run: $("#btn-redraw"),
    status: $("#redraw-status"),
    meta: $("#redraw-meta"),
    origin: $("#redraw-origin"),
    originEmpty: $("#redraw-origin-empty"),
    result: $("#redraw-result"),
    resultEmpty: $("#redraw-result-empty"),
    actions: $("#redraw-actions"),
    tip: $("#redraw-tip"),
    download: $("#redraw-download"),
  };
  if (!els.drop || !els.run) return;

  const state = { file: null, dataUrl: null, busy: false, last: null };

  const REDRAW_RULES = `
TASK: Redraw the supplied image as ONE flat-vector blue-background business illustration for a Chinese financial-education article.
SOURCE IMAGE = CONTENT REFERENCE ONLY. Read its structure, subject matter, comparison order, labels and numbers. Never copy its colors, textures, photographic detail, shadows, gradients, page furniture or logos.

CANVAS AND BACKGROUND
- Fill the complete native 16:9 output at the requested 1K/2K/4K resolution. No inset canvas, white matte, border or simulated frame.
- The complete base background is one uniform solid #1677ff. No background gradient, light/dark patches, vignette, texture, checkerboard, paper, frame, glow or scenery.

SUBJECT AND STRUCTURE
- Preserve the source's semantic structure: the same number of primary groups, the same comparison order, the same key figures and labels.
- Simplify everything into flat geometric shapes, thin clean outlines and solid fills. No photo-real faces, no stock-photo people, no 3D, no bevel, no drop shadow, no glossy highlight.
- Keep every supplied Chinese label, number, sign, decimal and unit exactly as given. Never invent wording, data, dates, conclusions or risk disclosures.
- Do not render data-source, statistics-period, disclaimer or risk-warning lines.

PALETTE
- At most five flat foreground colors: #ffffff, #cfe2ff, #82b0fd, #fef3c2, #febcba. Warm cream #fef3c2 highlights exactly one key element.
- Never use saturated metallic gold, orange, neon, purple, green or black.

TYPOGRAPHY
- Plain PingFang SC / Microsoft YaHei / Alibaba PuHuiTi. One primary title only, white and bold, horizontally centered, its height below about 8% of the canvas. No outlined, embossed, glowing or display lettering.

RESTRAINT
- Ample whitespace, generous balanced margins, precise alignment.
- At most two or three coordinated micro-accents, all in warm cream or pale blue.
- FORBIDDEN: sweeping arrows, gold ribbons, starbursts, multiple semantic icons, summary banners, metric capsules, speech bubbles, heavy rounded containers, decorative borders, corner ornaments.

USER'S REDRAW REQUIREMENT — highest priority after data accuracy and the exact solid #1677ff background:
`.trim();

  function toast(msg, type = "") {
    if (window.UI && UI.toast) return UI.toast(msg, { type });
    const box = $("#toast-box");
    if (!box) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`.trim();
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.classList.add("toast-leave"); setTimeout(() => el.remove(), 300); }, 2600);
  }

  function setStatus(msg, isErr = false) {
    if (!msg) { els.status.hidden = true; els.status.textContent = ""; return; }
    els.status.hidden = false;
    els.status.textContent = msg;
    els.status.className = `status-bar${isErr ? " error" : ""}`;
  }

  function setBusy(busy) {
    state.busy = busy;
    els.run.disabled = busy;
    els.drop.classList.toggle("is-busy", busy);
    els.drop.setAttribute("aria-busy", String(busy));
  }

  function resetResult(text = "等待生成…") {
    els.result.hidden = true;
    els.resultEmpty.hidden = false;
    els.resultEmpty.textContent = text;
    els.actions.hidden = true;
    els.meta.hidden = true;
    els.tip.textContent = "";
  }

  function renderPreview() {
    els.preview.innerHTML = "";
    if (!state.dataUrl) { els.preview.hidden = true; return; }
    const thumb = document.createElement("div");
    thumb.className = "ref-thumb";
    const img = document.createElement("img");
    img.src = state.dataUrl;
    img.alt = state.file?.name || "待改造的图";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "rm";
    remove.title = "移除";
    remove.textContent = "×";
    remove.onclick = (event) => { event.stopPropagation(); clearSource(); };
    thumb.append(img, remove);
    els.preview.appendChild(thumb);
    els.preview.hidden = false;
  }

  function clearSource() {
    state.file = null;
    state.dataUrl = null;
    renderPreview();
    els.origin.hidden = true;
    els.origin.removeAttribute("src");
    els.originEmpty.hidden = false;
    els.originEmpty.textContent = "尚未上传";
    resetResult();
    setStatus("");
  }

  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (event) => resolve(event.target.result);
      reader.onerror = () => reject(reader.error || new Error(`无法读取 ${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  async function handleFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast("请选择图片文件", "error"); return; }
    if (file.size > 12 * 1024 * 1024) { toast("图片请控制在 12MB 以内", "error"); return; }

    state.file = file;
    try {
      state.dataUrl = await readAsDataUrl(file);
    } catch (e) {
      state.file = null;
      toast(e.message || "读取图片失败", "error");
      return;
    }
    renderPreview();
    els.origin.src = state.dataUrl;
    els.origin.hidden = false;
    els.originEmpty.hidden = true;
    resetResult();
    setStatus("");
  }

  function buildPrompt(ask) {
    return `${REDRAW_RULES}\n${ask}`;
  }

  async function run() {
    if (state.busy) return;
    const ask = els.ask.value.trim();
    if (!state.file) { setStatus("请先上传一张待改造的图", true); els.drop.focus(); return; }
    if (!ask) { setStatus("请写下改造要求，例如要保留什么、强调什么", true); els.ask.focus(); return; }

    setBusy(true);
    setStatus("");
    els.result.hidden = true;
    els.actions.hidden = true;
    els.meta.hidden = true;
    els.resultEmpty.hidden = false;
    els.resultEmpty.textContent = "AI 正在重绘…";

    const ctrl = new AbortController();
    try {
      const r = await Api.edit({
        prompt: buildPrompt(ask),
        images: [state.file],
        size: Api.OUTPUT_SIZE,
        quality: els.quality.value,
        resolution: els.resolution.value,
        signal: ctrl.signal,
        onProgress: (text) => { if (text) els.resultEmpty.textContent = text; },
      });

      let finalBlob = r.imageBlob;
      let detected = 0;
      if (els.calibrate.checked) {
        els.resultEmpty.textContent = "背景校色到精确 #1677ff…";
        const processed = await Imaging.processExactBlue(finalBlob, {
          onStage: (text) => { els.resultEmpty.textContent = text; },
        });
        finalBlob = await Imaging.canvasToBlob(processed.canvas);
        detected = processed.info?.detected ?? 0;
      }

      const url = URL.createObjectURL(finalBlob);
      const dims = await measure(finalBlob);
      els.result.src = url;
      els.result.hidden = false;
      els.resultEmpty.hidden = true;

      if (state.last?.url) URL.revokeObjectURL(state.last.url);
      state.last = { blob: finalBlob, url, name: state.file.name };

      const model = Api.getConfig().imageModel || "图像模型";
      const calib = detected ? `检测 ${detected} → ` : "";
      els.meta.textContent = `${model} · ${calib}#1677ff · ${dims}`;
      els.meta.hidden = false;
      els.tip.textContent = els.calibrate.checked
        ? "已校色为精确 #1677ff，主体像素保持原样"
        : "未校色：颜色由模型直接产出，可能与 #1677ff 有偏差";
      els.actions.hidden = false;
      toast("蓝底重绘完成", "ok");

      if (window.AssetBridge) {
        window.AssetBridge.confirmBlob(finalBlob, {
          source: "jielan",
          origin: "generated",
          date: new Date().toISOString().slice(0, 10),
          product: "未分类",
          position: "AI 蓝底重绘",
          name: "AI 蓝底重绘",
        }).catch(() => {});
      }
    } catch (e) {
      if (e.name === "AbortError") {
        setStatus("已取消");
      } else {
        setStatus(e.message || "重绘失败", true);
        toast(e.message || "重绘失败", "error");
      }
      els.resultEmpty.hidden = true;
      els.resultEmpty.textContent = "重绘失败，请调整要求后重试";
      if (state.last) { els.result.hidden = false; els.actions.hidden = false; }
      else { els.resultEmpty.hidden = false; }
    } finally {
      setBusy(false);
    }
  }

  function measure(blob) {
    return new Promise((resolve) => {
      const img = new Image();
      const url = URL.createObjectURL(blob);
      img.onload = () => { URL.revokeObjectURL(url); resolve(`${img.naturalWidth}×${img.naturalHeight} · PNG`); };
      img.onerror = () => { URL.revokeObjectURL(url); resolve("PNG"); };
      img.src = url;
    });
  }

  function download() {
    if (!state.last) return;
    const a = document.createElement("a");
    const base = (state.last.name || "redraw").replace(/\.(png|jpe?g|webp)$/i, "");
    a.href = state.last.url;
    a.download = `${base}-blue-1677ff.png`;
    a.click();
  }

  els.drop.addEventListener("click", () => els.input.click());
  els.drop.addEventListener("keydown", (e) => {
    if (["Enter", " "].includes(e.key)) { e.preventDefault(); els.input.click(); }
  });
  els.input.addEventListener("change", () => {
    if (els.input.files.length) handleFile(els.input.files[0]);
    els.input.value = "";
  });
  ["dragenter", "dragover"].forEach((ev) =>
    els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.add("is-dragover"); }));
  ["dragleave", "drop"].forEach((ev) =>
    els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.remove("is-dragover"); }));
  els.drop.addEventListener("drop", (e) => {
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
  });

  els.quick.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    const v = chip.dataset.style;
    if (!v) return;
    els.ask.value = els.ask.value.includes(v) ? els.ask.value : (els.ask.value ? `${els.ask.value}；${v}` : v);
    els.ask.focus();
  });

  els.run.addEventListener("click", run);
  els.download.addEventListener("click", download);

  clearSource();
})();
