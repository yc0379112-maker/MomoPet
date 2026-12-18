// bgswap.js — 背景替换工作台
// 上传任意图片 → 复用 Imaging.processExactBlue 管线：
//   保留原分辨率、不缩放、不抠图；透明底直接铺精确 #1677ff，
//   不透明图把全图接近检测到背景色的像素统一为精确 #1677ff，主体像素不受影响。
// 全程本机处理，无需 AI、无需网络、不上传服务器。

(() => {
  const $ = (s) => document.querySelector(s);
  const els = {
    drop: $("#bgswap-drop"),
    input: $("#bgswap-input"),
    origin: $("#bgswap-origin"),
    originEmpty: $("#bgswap-origin-empty"),
    result: $("#bgswap-result"),
    resultEmpty: $("#bgswap-result-empty"),
    meta: $("#bgswap-meta"),
    detect: $("#bgswap-detect"),
    download: $("#bgswap-download"),
    actions: $("#bgswap-actions"),
  };

  let current = null; // { resultBlob, url, originalUrl, info, name }

  function toast(msg, type = "") {
    if (window.UI && UI.toast) return UI.toast(msg, { type });
    const box = $("#toast-box");
    const el = document.createElement("div");
    el.className = `toast ${type}`.trim();
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.classList.add("toast-leave"); setTimeout(() => el.remove(), 300); }, 2600);
  }

  function setDropBusy(busy) {
    els.drop.classList.toggle("is-busy", busy);
    els.drop.setAttribute("aria-busy", String(busy));
  }

  async function handleFile(file) {
    if (!file || !/^image\//.test(file.type)) { toast("请选择图片文件", "error"); return; }
    els.originEmpty.hidden = false;
    els.resultEmpty.hidden = false;
    els.origin.hidden = true;
    els.result.hidden = true;
    els.actions.hidden = true;
    els.meta.hidden = true;
    els.detect.textContent = "";

    const originalUrl = URL.createObjectURL(file);
    els.origin.src = originalUrl;
    els.origin.hidden = false;
    els.originEmpty.hidden = true;

    setDropBusy(true);
    els.resultEmpty.textContent = "处理中…";
    try {
      const processed = await Imaging.processExactBlue(file, {
        onStage: (text) => { els.resultEmpty.textContent = text; },
      });
      const resultBlob = await Imaging.canvasToBlob(processed.canvas);
      const resultUrl = URL.createObjectURL(resultBlob);
      els.result.src = resultUrl;
      els.result.hidden = false;
      els.resultEmpty.hidden = true;

      const { width, height } = processed.canvas;
      const modeText =
        processed.mode === "native-transparent" ? "透明底 · 合成" :
        processed.mode === "opaque-blue-normalized" ? "背景校色" : processed.mode || "";
      const calib = processed.info ? `检测 ${processed.info.detected} → ` : "";
      els.meta.textContent = `${calib}#1677ff · ${width}×${height} · ${modeText} · PNG`.trim();
      els.meta.hidden = false;
      if (processed.info) els.detect.textContent = `背景 ${processed.info.detected} 已校准为 #1677ff · ${processed.info.changed?.toLocaleString() ?? ""} 像素`.trim();
      else if (processed.mode === "native-transparent") els.detect.textContent = "检测到透明底，已直接铺 #1677ff 合成";

      if (current?.originalUrl) URL.revokeObjectURL(current.originalUrl);
      if (current?.url) URL.revokeObjectURL(current.url);
      current = { resultBlob, url: resultUrl, originalUrl, info: processed.info, name: file.name };
      els.actions.hidden = false;
      toast("背景已替换为 #1677ff", "ok");
    } catch (e) {
      console.error(e);
      els.resultEmpty.textContent = "处理失败";
      toast(e.message || "处理失败", "error");
    } finally {
      setDropBusy(false);
    }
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

  els.download.addEventListener("click", () => {
    if (!current) return;
    const a = document.createElement("a");
    const base = (current.name || "blue-bg").replace(/\.(png|jpe?g|webp)$/i, "");
    a.href = current.url;
    a.download = `${base}-1677ff.png`;
    a.click();
  });
})();