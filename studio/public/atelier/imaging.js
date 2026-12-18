// imaging.js — 图像处理管线
// 主管线 processExactBlue(app.js 生成流程调用):
//   原生分辨率保留 → 原生透明图直接铺精确 #1677ff 合成;
//   不透明图把全图接近背景蓝的像素(外部背景 + 内部蓝色色块/胶囊填充)统一校色为精确 #1677ff。
//   不缩放、不抠图;白/奶油/浅蓝等主体色与背景蓝距离远,保持不动。
// 其余 process* 为旧版 750×460 管线,仅供兼容,不再从界面调用。

const Imaging = (() => {
  const BG_HEX = "#1677ff";
  const BG = { r: 0x16, g: 0x77, b: 0xff }; // #1677ff
  const OUT_W = 750, OUT_H = 460;

  // ---------- 工具 ----------
  function loadBitmap(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        resolve({ canvas: c, ctx });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("图片解码失败")); };
      img.src = url;
    });
  }

  // 检测 PNG blob 是否含透明像素(用于原生透明管线判定)
  async function detectTransparency(blob) {
    const { ctx, canvas } = await loadBitmap(blob);
    const w = canvas.width, h = canvas.height;
    const d = ctx.getImageData(0, 0, w, h).data;
    let transparent = 0, semi = 0;
    const total = w * h;
    // 抽样检测(全量 1024x1024 也不慢,但抽样更快)
    const step = Math.max(1, Math.floor(Math.sqrt(total / 40000)));
    let sampled = 0;
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const a = d[(y * w + x) * 4 + 3];
        if (a === 0) transparent++;
        else if (a < 255) semi++;
        sampled++;
      }
    }
    return {
      hasAlpha: true, // canvas 总有 alpha,关键是占比
      transparentPct: (transparent / sampled) * 100,
      semiPct: (semi / sampled) * 100,
      isTransparent: transparent / sampled > 0.05, // >5% 全透明像素视为透明底
    };
  }

  // ---------- 泛洪抠图 ----------
  // tolerance: RGB 欧氏距离容差(默认 60,白底浅灰渐变也能吃掉)
  function floodCutout(imageData, tolerance = 60) {
    const { width: w, height: h, data } = imageData;
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h); // 环形队列,BFS
    let qHead = 0, qTail = 0;

    // 颜色距离
    const dist = (i, r, g, b) => {
      const dr = data[i] - r, dg = data[i + 1] - g, db = data[i + 2] - b;
      return dr * dr + dg * dg + db * db;
    };
    const tolSq = tolerance * tolerance;

    // 从四条边的像素作为种子
    const pushSeed = (x, y) => {
      const p = y * w + x;
      if (!visited[p]) {
        visited[p] = 1;
        queue[qTail++] = p;
      }
    };
    for (let x = 0; x < w; x++) { pushSeed(x, 0); pushSeed(x, h - 1); }
    for (let y = 0; y < h; y++) { pushSeed(0, y); pushSeed(w - 1, y); }

    // 收集所有种子点的平均颜色(自适应背景色,不假设纯白)
    let sr = 0, sg = 0, sb = 0, sc = 0;
    for (let i = qHead; i < qTail; i++) {
      const p = queue[i], pi = p * 4;
      sr += data[pi]; sg += data[pi + 1]; sb += data[pi + 2]; sc++;
    }
    const br = sr / sc, bg = sg / sc, bb = sb / sc;

    // BFS
    while (qHead < qTail) {
      const p = queue[qHead++];
      const pi = p * 4;
      if (dist(pi, br, bg, bb) > tolSq) continue;
      // 标记为背景(alpha = 0)
      data[pi + 3] = 0;
      const x = p % w, y = (p / w) | 0;
      // 四邻域
      if (x > 0 && !visited[p - 1]) { visited[p - 1] = 1; queue[qTail++] = p - 1; }
      if (x < w - 1 && !visited[p + 1]) { visited[p + 1] = 1; queue[qTail++] = p + 1; }
      if (y > 0 && !visited[p - w]) { visited[p - w] = 1; queue[qTail++] = p - w; }
      if (y < h - 1 && !visited[p + w]) { visited[p + w] = 1; queue[qTail++] = p + w; }
      // 队列可能溢出(理论最大 w*h),环形处理
      if (qTail >= queue.length) qTail = 0;
      if (qHead >= queue.length) qHead = 0;
      if (qTail === qHead) break; // 满
    }

    // 边缘平滑:对 alpha=0 与 alpha>0 边界做 1px 羽化
    featherEdges(imageData);
    return imageData;
  }

  // 羽化: 背景像素与前景相邻的,按邻居平均 alpha 减淡,消除白边
  function featherEdges(imageData) {
    const { width: w, height: h, data } = imageData;
    const alpha = new Uint8ClampedArray(w * h);
    for (let p = 0; p < w * h; p++) alpha[p] = data[p * 4 + 3];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (alpha[p] !== 0) continue;
        // 检查4邻是否有前景
        let fg = 0;
        if (x > 0 && alpha[p - 1] > 0) fg++;
        if (x < w - 1 && alpha[p + 1] > 0) fg++;
        if (y > 0 && alpha[p - w] > 0) fg++;
        if (y < h - 1 && alpha[p + w] > 0) fg++;
        if (fg > 0) data[p * 4 + 3] = 40; // 半透明过渡带
      }
    }
  }

  // ---------- 合成精确背景色 + 缩放到 750×460 ----------
  // cutoutCanvas: 已抠图(canvas),bgHex: 背景色(默认 #1677ff)
  async function composite(cutoutCanvas, bgHex) {
    const bg = bgHex ? hexToRgb(bgHex) : BG;
    const out = document.createElement("canvas");
    out.width = OUT_W;
    out.height = OUT_H;
    const ctx = out.getContext("2d", { willReadFrequently: true });

    // 1. 填充精确背景色
    ctx.fillStyle = `rgb(${bg.r},${bg.g},${bg.b})`;
    ctx.fillRect(0, 0, OUT_W, OUT_H);

    // 2. 计算贴合缩放(保持比例,最大化填充,不裁切: contain)
    const srcW = cutoutCanvas.width, srcH = cutoutCanvas.height;
    const scale = Math.min(OUT_W / srcW, OUT_H / srcH);
    const dw = srcW * scale, dh = srcH * scale;
    const dx = (OUT_W - dw) / 2, dy = (OUT_H - dh) / 2;

    // 3. 高质量缩放绘制抠图
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cutoutCanvas, dx, dy, dw, dh);
    return out;
  }

  // ---------- 像素级全图校色(skill 同款算法) ----------
  // 密集采样四条边 → 若边缘有“蓝色主导簇”(与 #1677ff 较近占比≥40%)则取该簇中位数测真实旧背景,
  // 否则退回全体中位数(兼容白底图)——避免被顶部/四周贴边的白字、浅色元素拉偏,
  // 导致真正的蓝底被判成非背景而完全不替换。→ 距离 <60 全量替换为精确色,60~96 平滑混合。
  // 全图替换(不限边缘连通):被白边包围的内部蓝色胶囊/色块同样统一;
  // 浅蓝 #82b0fd 与背景蓝距离约 150、白/奶油/鲑色更远,均不受影响。
  function enforceBackgroundColor(imageData, target) {
    const { width: w, height: h, data } = imageData;
    // 采样四条边，收集像素三元组
    const step = 16;
    const samples = [];
    const collect = (x, y) => {
      const i = (y * w + x) * 4;
      samples.push([data[i], data[i + 1], data[i + 2]]);
    };
    for (let x = 0; x < w; x += step) { collect(x, 0); collect(x, h - 1); }
    for (let y = step; y < h; y += step) { collect(0, y); collect(w - 1, y); }
    const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

    // 背景色推断：若边缘像素中有占明显比例的“蓝色系”（与目标 #1677ff 较近）——
    // 说明是 AI 画的近蓝背景，此时取蓝色系簇的中位数作为真实旧背景，
    // 避免被顶部/四周贴边的白字、浅色元素拉偏（旧算法用全体中位数会被污染，
    // 导致真正的蓝底被判成非背景而完全不替换）。
    // 若边缘几乎不含蓝色（如白底图），则退回全体中位数，仍可把浅色背景替换为 #1677ff。
    const blueLike = samples.filter((c) => dist(c, target) < 150);
    const pool = (blueLike.length / samples.length) >= 0.4 ? blueLike : samples;
    const medianChannel = (idx) => {
      const arr = pool.map((c) => c[idx]).sort((a, b) => a - b);
      return arr[Math.floor(arr.length / 2)];
    };
    const avgR = medianChannel(0), avgG = medianChannel(1), avgB = medianChannel(2);

    const threshold = 60;
    const blendEnd = threshold * 1.6; // 96

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const d = Math.sqrt((r - avgR) ** 2 + (g - avgG) ** 2 + (b - avgB) ** 2);
      if (d < threshold) {
        data[i] = target.r;
        data[i + 1] = target.g;
        data[i + 2] = target.b;
      } else if (d < blendEnd) {
        const blend = (d - threshold) / (blendEnd - threshold);
        data[i] = Math.round(r * blend + target.r * (1 - blend));
        data[i + 1] = Math.round(g * blend + target.g * (1 - blend));
        data[i + 2] = Math.round(b * blend + target.b * (1 - blend));
      }
    }
    return { detected: `rgb(${avgR},${avgG},${avgB})`, target: `rgb(${target.r},${target.g},${target.b})` };
  }

  // 只统一从画布边缘连通的背景色，不生成 alpha、不识别主体轮廓、不做抠图。
  // 这比全画面按颜色替换更稳，不会把内部的蓝色图标/数据元素误改成背景。
  function normalizeEdgeConnectedBackground(imageData, target, tolerance = 72) {
    const { width: w, height: h, data } = imageData;
    const edge = [];
    const add = (x, y) => {
      const i = (y * w + x) * 4;
      edge.push([data[i], data[i + 1], data[i + 2]]);
    };
    for (let x = 0; x < w; x += 4) { add(x, 0); add(x, h - 1); }
    for (let y = 0; y < h; y += 4) { add(0, y); add(w - 1, y); }
    const channelMedian = (index) => {
      const values = edge.map((c) => c[index]).sort((a, b) => a - b);
      return values[(values.length / 2) | 0];
    };
    const background = [channelMedian(0), channelMedian(1), channelMedian(2)];
    const tolSq = tolerance * tolerance;
    const matchesBackground = (p) => {
      const i = p * 4;
      const dr = data[i] - background[0], dg = data[i + 1] - background[1], db = data[i + 2] - background[2];
      return dr * dr + dg * dg + db * db <= tolSq;
    };
    const seen = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0, tail = 0, changed = 0;
    const seed = (x, y) => {
      const p = y * w + x;
      if (!seen[p] && matchesBackground(p)) { seen[p] = 1; queue[tail++] = p; }
    };
    for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { seed(0, y); seed(w - 1, y); }
    while (head < tail) {
      const p = queue[head++], i = p * 4;
      data[i] = target.r; data[i + 1] = target.g; data[i + 2] = target.b;
      changed++;
      const x = p % w, y = (p / w) | 0;
      const visit = (next) => {
        if (!seen[next] && matchesBackground(next)) { seen[next] = 1; queue[tail++] = next; }
      };
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (y > 0) visit(p - w);
      if (y < h - 1) visit(p + w);
    }
    return { detected: `rgb(${background.join(",")})`, target: `rgb(${target.r},${target.g},${target.b})`, changed };
  }

  // ---------- 完整管线:校色模式(skill 同款,默认) ----------
  function paintReservedBlue(canvas, bg, startRatio) {
    const ctx = canvas.getContext("2d");
    const y = Math.round(OUT_H * startRatio);
    ctx.fillStyle = `rgb(${bg.r},${bg.g},${bg.b})`;
    ctx.fillRect(0, y, OUT_W, OUT_H - y);
  }

  async function processColorCorrect(blob, { bgHex, reserveBottom = false, reserveSource = true, onStage } = {}) {
    const bg = bgHex ? hexToRgb(bgHex) : BG;
    onStage?.("解码图片…");
    const { canvas: srcCanvas } = await loadBitmap(blob);

    onStage?.("缩放到 750×460…");
    // contain 保留完整图案；露出的区域先确定性填充为固定蓝。
    const out = document.createElement("canvas");
    out.width = OUT_W;
    out.height = OUT_H;
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = `rgb(${bg.r},${bg.g},${bg.b})`;
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    const scale = Math.min(OUT_W / srcCanvas.width, OUT_H / srcCanvas.height);
    const dw = srcCanvas.width * scale, dh = srcCanvas.height * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(srcCanvas, (OUT_W - dw) / 2, (OUT_H - dh) / 2, dw, dh);

    onStage?.("背景校色到精确 #1677ff…");
    const imageData = ctx.getImageData(0, 0, OUT_W, OUT_H);
    const info = normalizeEdgeConnectedBackground(imageData, bg);
    ctx.putImageData(imageData, 0, 0);
    // 固定文案区的画布填色，不涉及主体识别、选区或抠图。
    if (reserveBottom) paintReservedBlue(out, bg, 0.75);
    else if (reserveSource) paintReservedBlue(out, bg, 0.86);
    return { canvas: out, info };
  }

  // ---------- 完整管线:泛洪模式 ----------
  async function processFlood(blob, { bgHex, onStage } = {}) {
    onStage?.("解码图片…");
    const { canvas: srcCanvas, ctx: srcCtx } = await loadBitmap(blob);
    onStage?.("边缘泛洪抠图…");
    const imageData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    floodCutout(imageData, 60);
    const cutoutCanvas = document.createElement("canvas");
    cutoutCanvas.width = srcCanvas.width;
    cutoutCanvas.height = srcCanvas.height;
    cutoutCanvas.getContext("2d").putImageData(imageData, 0, 0);
    onStage?.("合成蓝底 #1677ff…");
    return await composite(cutoutCanvas, bgHex);
  }

  // ---------- 完整管线:原生透明模式 ----------
  async function processNative(blob, { onStage } = {}) {
    onStage?.("解码透明图…");
    const { canvas: srcCanvas } = await loadBitmap(blob);
    onStage?.("合成蓝底 #1677ff…");
    return await composite(srcCanvas, BG_HEX);
  }

  // 非透明结果只做等比例排版，完整保留模型原图。绝不做颜色抠除、泛洪或边缘分割。
  async function processFlat(blob, { onStage } = {}) {
    onStage?.("保留模型原图并排版到 750×460…");
    const { canvas: srcCanvas } = await loadBitmap(blob);
    const out = document.createElement("canvas");
    out.width = OUT_W; out.height = OUT_H;
    const ctx = out.getContext("2d");
    ctx.fillStyle = BG_HEX;
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    const scale = Math.min(OUT_W / srcCanvas.width, OUT_H / srcCanvas.height);
    const dw = srcCanvas.width * scale, dh = srcCanvas.height * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(srcCanvas, (OUT_W - dw) / 2, (OUT_H - dh) / 2, dw, dh);
    return out;
  }

  // ---------- 主管线：原生分辨率精确蓝底(不缩放、不抠图、主体不动) ----------
  // 原生透明图 → 先铺精确 #1677ff 再合成，背景天然精确;
  // 不透明图 → 原样绘制后,把"画布边缘连通"的近似蓝背景统一校色为精确 #1677ff。
  async function processExactBlue(blob, { onStage } = {}) {
    onStage?.("解码图片…");
    const { canvas: src, ctx: srcCtx } = await loadBitmap(blob);
    const w = src.width, h = src.height;

    // 抽样检测源图是否带原生透明底
    const srcData = srcCtx.getImageData(0, 0, w, h).data;
    let transparent = 0, sampled = 0;
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 40000)));
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        if (srcData[(y * w + x) * 4 + 3] === 0) transparent++;
        sampled++;
      }
    }
    const isTransparent = sampled > 0 && transparent / sampled > 0.05;

    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (isTransparent) {
      onStage?.("合成精确蓝底 #1677ff…");
      ctx.fillStyle = BG_HEX;
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(src, 0, 0);
      return { canvas: out, mode: "native-transparent", info: null };
    }

    onStage?.("背景校色到精确 #1677ff…");
    ctx.drawImage(src, 0, 0);
    const imageData = ctx.getImageData(0, 0, w, h);
    // 全图近蓝替换:外部背景与内部蓝色胶囊/色块一起统一,白边描边和主体色不动。
    const info = enforceBackgroundColor(imageData, BG);
    ctx.putImageData(imageData, 0, 0);
    return { canvas: out, mode: "opaque-blue-normalized", info };
  }

  // 原生透明图可直接合成；不透明图走背景色归一，绝不执行抠图或 alpha 分割。
  async function processAdaptive(blob, { reserveBottom = false, reserveSource = true, onStage } = {}) {
    const transparency = await detectTransparency(blob);
    if (transparency.isTransparent) {
      const canvas = await processNative(blob, { onStage });
      if (reserveBottom) paintReservedBlue(canvas, BG, 0.75);
      else if (reserveSource) paintReservedBlue(canvas, BG, 0.86);
      return {
        canvas,
        mode: "native-transparent",
        transparency,
      };
    }
    onStage?.("统一蓝底色号到 #1677ff…");
    const normalized = await processColorCorrect(blob, { bgHex: BG_HEX, reserveBottom, reserveSource, onStage });
    return {
      canvas: normalized.canvas,
      mode: "opaque-blue-normalized",
      transparency,
      info: normalized.info,
    };
  }

  function hexToRgb(hex) {
    const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (!m) return BG;
    return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
  }

  function canvasToBlob(canvas, type = "image/png") {
    return new Promise((resolve) => canvas.toBlob(resolve, type));
  }

  return { processExactBlue, processColorCorrect, processFlood, processNative, processAdaptive, detectTransparency, canvasToBlob, loadBitmap, BG_HEX, OUT_W, OUT_H };
})();

window.Imaging = Imaging;
