// api.js — OpenAI 兼容 Images API 浏览器直连封装
// 文生图: POST /v1/images/generations
// 参考图: POST /v1/uploads/images 获取公开 URL,再 POST /v1/images/generations (reference_images)

const Api = (() => {
  const OFFICIAL_BASE_URL = "https://api.openai.com/v1";
  const DEFAULT_MODEL = "gpt-image-2";
  const API_SIZE = "16:9"; // ToAPIs 图像接口使用比例字符串
  const OUTPUT_SIZE = API_SIZE; // 兼容调用参数；不再映射到页面内部画布
  const API_RESOLUTION = "2k";
  const RESOLUTIONS = ["1k", "2k", "4k"];
  const QUALITIES = ["low", "medium", "high"];
  // 2026-08-24 ToAPIs 模型页公开价。积分按其普通版公开口径 $0.005/积分向上取整，仅作提交前预算。
  const TOAPIS_PRICING = {
    "gpt-image-2": {
      usd: { low: { "1k": 0.015, "2k": 0.02, "4k": 0.025 }, medium: { "1k": 0.015, "2k": 0.02, "4k": 0.025 }, high: { "1k": 0.015, "2k": 0.02, "4k": 0.025 } },
      credits: { low: { "1k": 3, "2k": 4, "4k": 5 }, medium: { "1k": 3, "2k": 4, "4k": 5 }, high: { "1k": 3, "2k": 4, "4k": 5 } },
      note: "ToAPIs 公开价按分辨率计费，未区分画质。",
    },
    "gpt-image-2-vip": {
      usd: {
        low: { "1k": 0.0019, "2k": 0.00425, "4k": 0.00525 },
        medium: { "1k": 0.0169, "2k": 0.0373, "4k": 0.0473 },
        high: { "1k": 0.0675, "2k": 0.1491, "4k": 0.189 },
      },
      credits: {
        low: { "1k": 1, "2k": 1, "4k": 2 },
        medium: { "1k": 4, "2k": 8, "4k": 10 },
        high: { "1k": 14, "2k": 30, "4k": 38 },
      },
      note: "预计积分按 ToAPIs 公开美元价 ÷ $0.005/积分向上取整。",
    },
    "gpt-image-2-official": {
      credits: Object.fromEntries(QUALITIES.map((q) => [q, Object.fromEntries(RESOLUTIONS.map((r) => [r, 27]))])),
      note: "模型页公开为 27 积分/次，未按分辨率或画质细分。",
    },
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function normalizeBaseUrl(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return OFFICIAL_BASE_URL;

    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_) {
      throw new Error("Base URL 格式无效，请填写完整的 http:// 或 https:// 地址");
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      throw new Error("Base URL 仅支持 http:// 或 https:// 地址");
    }
    if (parsed.search || parsed.hash) {
      throw new Error("Base URL 不能包含查询参数或锚点");
    }

    const path = parsed.pathname.replace(/\/+$/, "");
    // 兼容各类网关:路径已以 /v1 /v2 /v3 等版本段结尾时保持原样(如火山方舟 /api/v3);
    // 同时把历史版本强行补 /v1 造成的 /v3/v1 双版本错误拼接纠正回来。
    const migrated = path.replace(/(\/(?:api\/)?v\d+)\/v1$/i, "$1");
    parsed.pathname = /\/(?:api\/)?v\d+$/i.test(migrated) ? migrated : `${migrated}/v1`;
    return parsed.toString().replace(/\/$/, "");
  }

  function getBaseUrl() {
    const saved = localStorage.getItem("bgx.baseUrl");
    try {
      const normalized = normalizeBaseUrl(saved || OFFICIAL_BASE_URL);
      if (saved !== normalized) localStorage.setItem("bgx.baseUrl", normalized);
      return normalized;
    } catch (_) {
      // 遗留配置损坏时保持应用可打开，并回退到官方默认地址。
      localStorage.setItem("bgx.baseUrl", OFFICIAL_BASE_URL);
      return OFFICIAL_BASE_URL;
    }
  }

  function getConfig() {
    // 兼容旧版单模型设置：旧值自动成为图像模型。
    const savedImageModel = localStorage.getItem("bgx.imageModel") || localStorage.getItem("bgx.model") || DEFAULT_MODEL;
    return {
      baseUrl: getBaseUrl(),
      apiKey: localStorage.getItem("bgx.apiKey") || "",
      imageModel: String(savedImageModel).trim() || DEFAULT_MODEL,
      // model 是旧代码和第三方脚本的兼容别名。
      model: String(savedImageModel).trim() || DEFAULT_MODEL,
    };
  }

  function saveConfig(cfg) {
    if (cfg.baseUrl !== undefined) {
      localStorage.setItem("bgx.baseUrl", normalizeBaseUrl(cfg.baseUrl));
    }
    if (cfg.apiKey !== undefined) localStorage.setItem("bgx.apiKey", String(cfg.apiKey).trim());
    const imageModel = cfg.imageModel ?? cfg.model;
    if (imageModel !== undefined) {
      const model = String(imageModel).trim();
      if (model) {
        localStorage.setItem("bgx.imageModel", model);
        localStorage.setItem("bgx.model", model);
      }
    }
    // 清理旧版第三方网关的透明底探测缓存。
    localStorage.removeItem("bgx.transparentOk");
    scheduleSync();
  }

  function headers(json = true, apiKey = getConfig().apiKey) {
    const result = { Authorization: `Bearer ${apiKey}` };
    if (json) result["Content-Type"] = "application/json";
    return result;
  }

  // ---------- 统一上游请求入口 ----------
  // 本地 server 模式下所有模型/图像请求走 /api-proxy:
  //   1. 生成与轮询响应中的图床 URL 由服务端下载并内联为 base64,前端完全不接触图床(消灭下载第二跳);
  //   2. 上游连接由服务端代理/直连双通道保障。
  // file:// 直开模式退回浏览器直连(旧行为)。
  async function endpointFetch(baseUrl, path, { method = "GET", apiKey, json, body, signal, accept } = {}) {
    const normalized = normalizeBaseUrl(baseUrl);
    const key = apiKey || getConfig().apiKey;
    const viaLocal = location.protocol.startsWith("http");
    const url = viaLocal
      ? `/api-proxy?base=${encodeURIComponent(normalized)}&path=${encodeURIComponent(path)}`
      : `${normalized}${path}`;
    const h = {};
    if (json === true) h["Content-Type"] = "application/json";
    if (accept) h["Accept"] = accept;
    if (key) {
      if (viaLocal) h["x-blue-ground-api-key"] = key;
      else h["Authorization"] = `Bearer ${key}`;
    }
    return fetch(url, { method, headers: h, body, signal });
  }

  // ---------- 文本大模型(独立配置，用于生成前的提示词规划) ----------
  // 未单独配置时回退到图像模型的地址与 Key，只需再选一个文本模型即可启用。
  function getTextConfig() {
    const image = getConfig();
    const baseUrlRaw = localStorage.getItem("bgx.textBaseUrl");
    let baseUrl = image.baseUrl;
    if (baseUrlRaw) {
      try { baseUrl = normalizeBaseUrl(baseUrlRaw); } catch (_) { /* 沿用图像地址 */ }
    }
    return {
      baseUrl,
      apiKey: localStorage.getItem("bgx.textApiKey") || image.apiKey,
      textModel: String(localStorage.getItem("bgx.textModel") || "").trim(),
    };
  }

  function saveTextConfig(cfg) {
    if (cfg.baseUrl !== undefined) {
      const v = String(cfg.baseUrl).trim();
      // 留空 = 继承图像模型的地址与 Key
      if (v) localStorage.setItem("bgx.textBaseUrl", normalizeBaseUrl(v));
      else localStorage.removeItem("bgx.textBaseUrl");
    }
    if (cfg.apiKey !== undefined) {
      const v = String(cfg.apiKey).trim();
      if (v) localStorage.setItem("bgx.textApiKey", v);
      else localStorage.removeItem("bgx.textApiKey");
    }
    if (cfg.textModel !== undefined) {
      localStorage.setItem("bgx.textModel", String(cfg.textModel).trim());
    }
    scheduleSync();
  }

  // ---------- 账号级配置同步 ----------
  // 这些配置以前只存在浏览器 localStorage，换版本 / 换端口 / 换机器就全丢。
  // 现在保存时顺手推到云端 profile/<账号>/ai-config，启动时再自动拉回来。
  const SYNC_SKIP = new Set([
    "bgx.charts.workspace",
    "bgx.activeWorkspace",
    "bgx.referenceLibrary.diskMigrated.v1",
    "bgx.transparentOk",
  ]);
  const SAVED_AT_KEY = "bgx.configSavedAt";
  let syncTimer = null;
  let syncing = false;
  let suppressPush = false;
  let hydrateTask = null;

  function syncEnabled() {
    return typeof location !== "undefined" && /^https?:$/.test(location.protocol);
  }

  function collectSyncValues() {
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || key.indexOf("bgx.") !== 0 || SYNC_SKIP.has(key)) continue;
        const value = localStorage.getItem(key);
        if (typeof value !== "string" || value.length > 4096) continue;
        out[key] = value;
      }
    } catch (_) {
      // 隐私模式下 localStorage 不可用，静默跳过
    }
    return out;
  }

  function applySyncValues(values) {
    if (!values || typeof values !== "object") return 0;
    let changed = 0;
    Object.keys(values).forEach((key) => {
      if (key.indexOf("bgx.") !== 0 || SYNC_SKIP.has(key)) return;
      const value = values[key];
      if (typeof value !== "string" || value.length > 4096) return;
      try {
        if (localStorage.getItem(key) !== value) {
          localStorage.setItem(key, value);
          changed++;
        }
      } catch (_) {}
    });
    return changed;
  }

  async function pushConfig(values) {
    const payload = values || collectSyncValues();
    const savedAt = new Date().toISOString();
    payload[SAVED_AT_KEY] = savedAt;
    try { localStorage.setItem(SAVED_AT_KEY, savedAt); } catch (_) {}
    const res = await fetch("/api/ai-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: payload, savedAt }),
    });
    return res.ok ? res.json().catch(() => null) : null;
  }

  // 保存后延迟合并推送：连续改多个字段只打一次请求
  function scheduleSync() {
    if (!syncEnabled() || suppressPush) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncNow();
    }, 800);
  }

  async function syncNow() {
    if (!syncEnabled() || syncing) return null;
    const values = collectSyncValues();
    if (!Object.keys(values).length) return null;
    syncing = true;
    try {
      return await pushConfig(values);
    } catch (_) {
      return null;
    } finally {
      syncing = false;
    }
  }

  // 启动水合：云端有值就覆盖本机；本机更新（离线改过）就反向补推。
  async function hydrateConfig() {
    if (!syncEnabled()) return null;
    if (hydrateTask) return hydrateTask;
    hydrateTask = (async () => {
      let out = null;
      try {
        const res = await fetch("/api/ai-config");
        if (!res.ok) return null;
        out = await res.json();
      } catch (_) {
        return null;
      }
      const remote = out && out.config;
      const remoteValues = (remote && remote.values) || {};
      const remoteAt = String((remote && remote.savedAt) || "");
      let localAt = "";
      try { localAt = localStorage.getItem(SAVED_AT_KEY) || ""; } catch (_) {}

      if (!Object.keys(remoteValues).length) {
        // 云端还没有：把本机已有配置补推上去（升级后的第一次）
        const local = collectSyncValues();
        if (Object.keys(local).length) {
          const saved = await syncNow();
          return { applied: false, pushed: Boolean(saved) };
        }
        return { applied: false, pushed: false };
      }
      if (localAt && remoteAt && localAt > remoteAt) {
        const saved = await syncNow();
        return { applied: false, pushed: Boolean(saved) };
      }

      suppressPush = true;
      let changed = 0;
      try {
        changed = applySyncValues(remoteValues);
        if (remoteAt) localStorage.setItem(SAVED_AT_KEY, remoteAt);
      } finally {
        suppressPush = false;
      }
      if (changed > 0) {
        try { window.dispatchEvent(new CustomEvent("ai-config-changed")); } catch (_) {}
        try {
          if (window.AISettings && typeof window.AISettings.refreshBadge === "function") {
            window.AISettings.refreshBadge();
          }
        } catch (_) {}
      }
      return { applied: changed > 0, changed, pushed: false };
    })();
    try { return await hydrateTask; } finally { hydrateTask = null; }
  }

  // 文本模型是否已配置完整(地址/Key 继承或独立均可，必须有模型名)
  function isTextReady() {
    const cfg = getTextConfig();
    return Boolean(cfg.baseUrl && cfg.apiKey && cfg.textModel);
  }

  // OpenAI 兼容 Chat Completions：把用户输入规划成图像生成提示词
  // maxTokens：长输出场景（如整页版式源码）显式放开输出上限；上游不认这个参数时自动去掉重发
  async function chat({ messages, temperature = 0.3, signal, maxTokens }) {
    const cfg = getTextConfig();
    if (!cfg.apiKey) throw new Error("请先填写文本模型 API Key");
    if (!cfg.textModel) throw new Error("请先在设置中选择文本模型");
    // 带图场景同样要先转成 data URL，否则本地素材地址会让上游返回「messages 参数格式无效」
    const safeMessages = await inlineMessageImages(messages);
    const body = { model: cfg.textModel, temperature, messages: safeMessages };
    if (maxTokens) body.max_tokens = maxTokens;
    const res = await endpointFetch(cfg.baseUrl, "/chat/completions", {
      method: "POST",
      apiKey: cfg.apiKey,
      json: true,
      body: JSON.stringify(body),
      signal,
    });
    const out = await readJson(res);
    if (!res.ok) {
      if (maxTokens && looksLikeMaxTokensIssue(out, res.status)) return chat({ messages, temperature, signal });
      throw apiError("文本模型请求失败", res, out);
    }
    return readAssistantText(out);
  }

  function looksLikeMaxTokensIssue(body, status) {
    const text = JSON.stringify(body || {}).toLowerCase();
    return status === 400 || status === 422 ? /max_tokens|maxtokens|max_completion_tokens|maximum.*tokens|context length/.test(text) : false;
  }

  // 流式改写：边生成边回调，返回完整文本；上游或代理不支持流时自动退回普通 chat
  async function chatStream({ messages, temperature = 0.5, onDelta, signal }) {
    const cfg = getTextConfig();
    if (!cfg.apiKey) throw new Error("请先填写文本模型 API Key");
    if (!cfg.textModel) throw new Error("请先在设置中选择文本模型");
    let res;
    try {
      res = await endpointFetch(cfg.baseUrl, "/chat/completions", {
        method: "POST",
        apiKey: cfg.apiKey,
        json: true,
        accept: "text/event-stream",
        body: JSON.stringify({ model: cfg.textModel, temperature, stream: true, messages }),
        signal,
      });
    } catch (e) {
      return chat({ messages, temperature, signal });
    }
    if (!res.ok || !res.body) {
      try {
        const body = await res.json();
        throw apiError("文本模型请求失败", res, body);
      } catch (e) {
        if (e && e.message && !/Unexpected token/.test(e.message)) throw e;
        return chat({ messages, temperature, signal });
      }
    }
    const ctype = String(res.headers.get("content-type") || "");
    if (ctype.indexOf("text/event-stream") < 0) {
      // 上游忽略了 stream=true，直接按普通响应读，避免再发一次请求
      const body = await res.json();
      return readAssistantText(body);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      buffer += decoder.decode(step.value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        let line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line || line.charAt(0) === ":") continue;
        if (line.indexOf("data:") === 0) line = line.slice(5).trim();
        if (!line || line === "[DONE]") continue;
        try {
          const obj = JSON.parse(line);
          const choice = obj && obj.choices && obj.choices[0];
          const delta = choice && (choice.delta ? choice.delta.content : (choice.message && choice.message.content));
          if (delta) {
            full += delta;
            if (typeof onDelta === "function") onDelta(delta, full);
          }
        } catch (e) { /* 心跳或半包，忽略 */ }
      }
    }
    const rest = buffer.trim();
    if (rest && rest.indexOf("data:") === 0) {
      try {
        const obj = JSON.parse(rest.slice(5).trim());
        const delta = obj && obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content;
        if (delta) { full += delta; if (typeof onDelta === "function") onDelta(delta, full); }
      } catch (e) { /* 忽略尾部半包 */ }
    }
    if (!full) return chat({ messages, temperature, signal });
    return full;
  }

  function isVipModel(model) {
    return /gpt-image-2-vip/i.test(String(model || ""));
  }

  function normalizeResolution(value) {
    const normalized = String(value || API_RESOLUTION).toLowerCase();
    return RESOLUTIONS.includes(normalized) ? normalized : API_RESOLUTION;
  }

  function normalizeQuality(value) {
    const normalized = String(value || "high").toLowerCase();
    return QUALITIES.includes(normalized) ? normalized : "high";
  }

  function pricingKey(model) {
    const value = String(model || "").toLowerCase();
    if (value.includes("gpt-image-2-vip")) return "gpt-image-2-vip";
    if (value.includes("gpt-image-2-official") || value.includes("gpt-image-1.5-official")) return "gpt-image-2-official";
    if (value === "gpt-image-2" || /^gpt-image-2-\d/.test(value)) return "gpt-image-2";
    return "";
  }

  function getToapisPricing(model) {
    const key = pricingKey(model);
    return key ? { key, ...TOAPIS_PRICING[key], asOf: "2026-08-24" } : null;
  }

  function estimateToapisCredits(model, resolution, quality) {
    const pricing = getToapisPricing(model);
    const r = normalizeResolution(resolution);
    const q = normalizeQuality(quality);
    if (!pricing) return { known: false, model, resolution: r, quality: q };
    return {
      known: true, model, resolution: r, quality: q,
      credits: pricing.credits?.[q]?.[r] ?? null,
      usd: pricing.usd?.[q]?.[r] ?? null,
      note: pricing.note,
      asOf: pricing.asOf,
    };
  }

  // 火山方舟:尺寸只接受 WIDTHxHEIGHT 像素串(总像素下限 921600),
  // 比例字符串与 resolution/quality 字段均不被识别。16:9 各档映射如下。
  const ARK_SIZES = { "1k": "1280x720", "2k": "2048x1152", "4k": "3840x2160" };
  function isArkBaseUrl() {
    try { return /volces\.com$/i.test(new URL(getBaseUrl()).hostname); } catch (_) { return false; }
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`读取参考图失败: ${file.name || ""}`));
      reader.readAsDataURL(file);
    });
  }

  function applyImageOptions(payload, model, quality, resolution, size, transparent) {
    const selectedResolution = normalizeResolution(resolution);
    const selectedQuality = normalizeQuality(quality);
    const ratio = String(size || API_SIZE);
    if (isArkBaseUrl()) {
      payload.size = ARK_SIZES[selectedResolution] || ARK_SIZES["2k"];
      payload.response_format = "url";
      return payload;
    }
    if (transparent) payload.background = "transparent";
    if (isVipModel(model)) {
      // ToAPIs VIP 接口使用 16:9 / 1k|2k|4k / low|medium|high。
      // 此接口用比例字符串，不接受 OpenAI 风格的 1280x720 尺寸值。
      payload.size = ratio;
      payload.resolution = selectedResolution;
      payload.quality = selectedQuality;
      payload.response_format = "url";
      return payload;
    }
    payload.size = ratio;
    payload.resolution = selectedResolution;
    if (/official/i.test(String(model || ""))) payload.quality = selectedQuality;
    payload.response_format = "url";
    return payload;
  }

  function assertReady() {
    const cfg = getConfig();
    if (!cfg.apiKey) throw new Error("请先填写 OpenAI API Key");
    if (!cfg.imageModel) throw new Error("请先选择图像模型");
    return cfg;
  }

  // 视觉/排版解析复用文本模型：优先独立文本模型配置，回退图像模型的地址与 Key。
  function resolveVisionConfig(cfg = getConfig()) {
    const text = getTextConfig();
    return {
      model: String(text.textModel || "").trim(),
      baseUrl: text.baseUrl || cfg.baseUrl,
      apiKey: text.apiKey || cfg.apiKey,
    };
  }

  async function readJson(res) {
    const text = await res.text();
    if (!text) return {};
    try { return JSON.parse(text); } catch (_) {
      throw new Error(`接口返回了非 JSON 内容 (HTTP ${res.status}): ${text.slice(0, 180)}`);
    }
  }

  function apiError(prefix, res, body) {
    const message = body?.error?.message || body?.message || JSON.stringify(body).slice(0, 260);
    const requestId = res.headers.get("x-request-id");
    return new Error(`${prefix} (HTTP ${res.status})${requestId ? ` [${requestId}]` : ""}: ${message}`);
  }

  // 展示中转站返回的全部模型。模型是否支持图片生成由实际接口决定。
  async function listModels(overrides = {}) {
    const saved = getConfig();
    const baseUrl = overrides.baseUrl !== undefined
      ? normalizeBaseUrl(overrides.baseUrl)
      : saved.baseUrl;
    const apiKey = String(overrides.apiKey ?? saved.apiKey).trim();
    if (!apiKey) throw new Error("请先填写 OpenAI API Key");
    const res = await endpointFetch(baseUrl, "/models", { apiKey });
    const body = await readJson(res);
    if (!res.ok) throw apiError("刷新模型失败", res, body);

    const models = Array.isArray(body.data) ? body.data : [];
    return models
      .filter((model) => model && model.id)
      .sort((a, b) => {
        return (b.created || 0) - (a.created || 0) || b.id.localeCompare(a.id);
      })
      .map((model) => model.id);
  }

  // ---------- 文生图 ----------
  async function generate({ prompt, size = OUTPUT_SIZE, quality = "high", resolution = API_RESOLUTION, transparent = false, signal, onProgress }) {
    const { baseUrl, imageModel: model } = assertReady();
    const payload = applyImageOptions({
      model,
      prompt,
      n: 1,
    }, model, quality, resolution, size, transparent);

    onProgress?.(`${model} 正在提交生成任务…`, 10);
    const res = await endpointFetch(baseUrl, "/images/generations", {
      method: "POST",
      json: true,
      body: JSON.stringify(payload),
      signal,
    });
    const body = await readJson(res);
    if (!res.ok) throw apiError("生成请求失败", res, body);
    onProgress?.("图片已生成,正在解码…", 90);
    return resolveResult(body, { signal, onProgress });
  }

  async function uploadImage(file, index, { signal } = {}) {
    const { baseUrl } = assertReady();
    const form = new FormData();
    form.append("file", file, file.name || `reference-${index + 1}.png`);
    form.append("purpose", "generation");
    const res = await endpointFetch(baseUrl, "/uploads/images", {
      method: "POST",
      body: form,
      signal,
    });
    const body = await readJson(res);
    if (!res.ok) throw apiError("参考图上传失败", res, body);
    const url = body.data?.url || body.url;
    if (!url) throw new Error(`参考图上传成功但响应中没有 URL: ${JSON.stringify(body).slice(0, 260)}`);
    return url;
  }

  // ---------- 参考图生成/编辑 ----------
  async function edit({ prompt, images, size = OUTPUT_SIZE, quality = "high", resolution = API_RESOLUTION, transparent = false, signal, onProgress }) {
    const { baseUrl, imageModel: model } = assertReady();
    if (!Array.isArray(images) || images.length === 0) throw new Error("参考图不能为空");

    const files = images.map((image, index) => image instanceof File
      ? image
      : new File([image.blob || image], image.name || `reference-${index + 1}.png`, {
        type: image.type || image.blob?.type || "image/png",
      }));
    const payload = applyImageOptions({ model, prompt, n: 1 }, model, quality, resolution, size, transparent);

    if (isArkBaseUrl()) {
      // 火山方舟没有 /uploads/images:参考图以 base64 数据 URL 直接放进 image 字段
      onProgress?.(`编码 ${files.length} 张参考图…`, 8);
      payload.image = await Promise.all(files.map((file) => fileToDataUrl(file)));
      onProgress?.("参考图已就绪，提交生图请求…", 26);
    } else {
      onProgress?.(`上传 ${files.length} 张参考图并获取 URL…`, 8);
      const imageUrls = [];
      for (let i = 0; i < files.length; i++) {
        imageUrls.push(await uploadImage(files[i], i, { signal }));
        onProgress?.(`参考图已上传 ${i + 1}/${files.length}`, 8 + Math.round((i + 1) / files.length * 18));
      }
      payload.reference_images = imageUrls;
    }
    onProgress?.("使用参考图提交正常生图请求…", 30);
    const res = await endpointFetch(baseUrl, "/images/generations", {
      method: "POST",
      json: true,
      body: JSON.stringify(payload),
      signal,
    });
    const body = await readJson(res);
    if (!res.ok) throw apiError("参考图生成失败", res, body);
    onProgress?.("图片已生成,正在解码…", 90);
    return resolveResult(body, { signal, onProgress });
  }

  // ---------- 响应解析(官方同步响应 + 兼容少量异步代理) ----------
  function isAsyncTask(result) {
    return result && result.id && result.status && !result.data &&
      (result.object === "generation.task" || ["pending", "queued", "in_progress"].includes(result.status));
  }

  function extractImageRef(result) {
    const items = result.result?.data || result.data?.data || result.result?.images ||
      result.data?.result?.data || (Array.isArray(result.data) ? result.data : null);
    return Array.isArray(items) && items.length > 0 ? items[0] : null;
  }

  async function resolveResult(body, { signal, onProgress, maxWaitMs = 300000 }) {
    const result = isAsyncTask(body)
      ? await pollTask(body.id, { signal, onProgress, maxWaitMs })
      : body;
    const ref = extractImageRef(result);
    if (!ref) throw new Error(`响应中没有图片数据: ${JSON.stringify(result).slice(0, 300)}`);

    if (ref.b64_json) {
      onProgress?.("正在解码接口原图…", 95);
      return { imageBlob: b64ToBlob(ref.b64_json), rawUrl: null, b64: ref.b64_json };
    }
    if (ref.url) {
      onProgress?.("正在下载生成图片…", 92);
      return { imageBlob: await fetchImageBlob(ref.url, onProgress), rawUrl: ref.url };
    }
    throw new Error(`未知的图片数据格式: ${JSON.stringify(ref).slice(0, 200)}`);
  }

  async function fetchImageBlob(url, onProgress) {
    const attempts = [];
    if (location.protocol.startsWith("http")) {
      try {
        onProgress?.("正在通过本机可靠通道下载接口原图…", 94);
        const res = await fetch(`/img-proxy?url=${encodeURIComponent(url)}`);
        if (res.ok) return await res.blob();
        const detail = (await res.text()).slice(0, 240);
        attempts.push(`本地代理 HTTP ${res.status}${detail ? `(${detail})` : ""}`);
      } catch (_) { attempts.push("本地代理不可达"); }
    } else {
      try {
        const res = await fetch(url);
        if (res.ok) return await res.blob();
        attempts.push(`直连 HTTP ${res.status}`);
      } catch (_) { attempts.push("直连失败(CORS 或网络不可达)"); }
    }

    const launchHint = location.protocol === "file:"
      ? "当前页面是直接打开的文件模式，请使用桌面上的“蓝底工坊”快捷方式启动完整模式"
      : "本机可靠下载通道仍失败，请检查代理软件是否允许 curl.exe 访问图片 CDN";
    throw new Error(`图片下载失败: ${attempts.join(";")}。${launchHint}`);
  }

  function readAssistantText(body) {
    const choice = body?.choices?.[0];
    const content = choice?.message?.content;
    let text = null;
    if (typeof content === "string") text = content;
    else if (Array.isArray(content)) text = content.map((item) => item?.text || item?.content || "").join("");
    if (text == null) {
      throw new Error(`编程模型响应中没有文本内容: ${JSON.stringify(body).slice(0, 300)}`);
    }
    /* 上游 200 但正文为空（推理吃满输出上限 / 中转限流）时别把空串往下传，
       否则调用方只能报「没有返回 HTML 代码」，看不出真实原因。 */
    if (!text.trim()) {
      const fr = choice?.finish_reason ? `，finish_reason=${choice.finish_reason}` : "";
      const reasoning = choice?.message?.reasoning_content || choice?.message?.reasoning;
      const why = reasoning ? "，只有推理过程没有正文" : "";
      throw new Error(`文本模型返回空内容${fr}${why}：输出上限被推理吃满或上游限流，请重试`);
    }
    return text;
  }

  function parseJsonObject(text) {
    const cleaned = String(text || "").trim()
      .replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("编程模型没有返回 JSON 文本框方案");
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch (_) {
      throw new Error("编程模型返回的文本框方案不是合法 JSON");
    }
  }

  // 生成图上传为 ToAPIs 可公开访问 URL，再交给编程模型做视觉排版解析。
  async function uploadGeneratedImage(blob, { signal } = {}) {
    return uploadImage(new File([blob], "generated-artwork.png", { type: "image/png" }), 0, { signal });
  }

  async function planTextLayout({ imageUrl, sourceText, styleOverride = "", signal, onProgress }) {
    const cfg = assertReady();
    const vision = resolveVisionConfig(cfg);
    if (!vision.model) throw new Error("请先在「AI 配置」中选择文本模型，用于自动生成标题与文本框");
    if (!/^https?:\/\//i.test(String(imageUrl || ""))) throw new Error("编程模型需要可公开访问的生成图 URL");

    const instruction = `You are a production layout engineer. Inspect the supplied business illustration and turn the user's Chinese source text into editable text boxes for a 750x460 blue business poster. The illustration itself contains NO text.

Return JSON only, no markdown, with this exact schema:
{"boxes":[{"text":"...","x":0,"y":0,"w":0,"h":0,"size":0,"color":"#ffffff","align":"center","bold":true}]}

Rules:
- Extract a clear Chinese title from the source; never omit it. Add supporting labels/data only when present in the source.
- Place boxes so they do not cover important illustration content. Prefer the empty lower area for the title.
- x/y/w/h use the 750x460 canvas. Keep all boxes inside it.
- Use only #ffffff, #fef3c2, #fcc44c, #d2e4fe. Title size 30-40 and bold; secondary text 16-26.
- No text may be invented, translated, or changed. Do not output any image-generation instruction.

User source text:
${sourceText}

Optional style notes:
${styleOverride || "none"}`;

    onProgress?.(`${vision.model} 正在解析标题和文本框…`, 96);
    const res = await endpointFetch(vision.baseUrl, "/chat/completions", {
      method: "POST",
      apiKey: vision.apiKey,
      json: true,
      body: JSON.stringify({
        model: vision.model,
        temperature: 0.1,
        messages: [
          { role: "system", content: "Return only valid JSON. You design editable text-box layouts, never rasterized text." },
          { role: "user", content: [
            { type: "text", text: instruction },
            { type: "image_url", image_url: { url: imageUrl } },
          ] },
        ],
      }),
      signal,
    });
    const body = await readJson(res);
    if (!res.ok) throw apiError("文本框解析失败", res, body);
    const plan = parseJsonObject(readAssistantText(body));
    if (!Array.isArray(plan.boxes) || plan.boxes.length === 0) throw new Error("编程模型没有生成任何文本框");
    return plan;
  }

  // 通用视觉对话：把图片（data URL 或公网 URL）连同指令交给支持看图的文本模型，返回模型输出的纯文本。
  // 供「风格复刻」楼层切分等需要看图判断的场景使用；不改动既有 recognizeImageText 行为。
  // 上游只接受 data URL 或公网地址：本地素材（/api/assets/file/xxx、127.0.0.1）先取字节转 data URL，
  // 否则整条请求会被判成「messages 参数格式无效」。
  async function inlineOne(url) {
    const s = String(url || "");
    if (!s || s.indexOf("data:") === 0) return s;
    let local = true;
    if (/^https?:\/\//i.test(s)) {
      try {
        const u = new URL(s);
        local = u.host === location.host || u.hostname === "127.0.0.1" || u.hostname === "localhost";
      } catch (e) {
        local = false;
      }
    }
    if (!local) return s;
    try {
      const res = await fetch(s);
      if (!res.ok) return s;
      const blob = await res.blob();
      return await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || s));
        fr.onerror = () => resolve(s);
        fr.readAsDataURL(blob);
      });
    } catch (e) {
      return s;
    }
  }

  async function inlineMessageImages(messages) {
    if (!Array.isArray(messages)) return messages;
    const out = [];
    for (const m of messages) {
      if (!m || !Array.isArray(m.content)) { out.push(m); continue; }
      const parts = [];
      for (const p of m.content) {
        if (p && p.type === "image_url" && p.image_url && p.image_url.url) {
          parts.push(Object.assign({}, p, { image_url: Object.assign({}, p.image_url, { url: await inlineOne(p.image_url.url) }) }));
        } else {
          parts.push(p);
        }
      }
      out.push(Object.assign({}, m, { content: parts }));
    }
    return out;
  }

  async function visionChat({ messages, temperature = 0, signal, maxTokens }) {
    const cfg = assertReady();
    const vision = resolveVisionConfig(cfg);
    if (!vision.model) throw new Error("请先在「AI 配置」中选择支持看图的文本模型");
    const safeMessages = await inlineMessageImages(messages);
    const payload = { model: vision.model, temperature, messages: safeMessages };
    if (maxTokens) payload.max_tokens = maxTokens;
    const res = await endpointFetch(vision.baseUrl, "/chat/completions", {
      method: "POST", apiKey: vision.apiKey, json: true, signal,
      body: JSON.stringify(payload),
    });
    const out = await readJson(res);
    if (!res.ok) throw apiError("视觉模型请求失败", res, out);
    return readAssistantText(out);
  }

  // 视觉通道是否可用：返回 { ok, model, reason }，供界面显示"AI 有没有真的参与"。
  function visionReady() {
    try {
      const cfg = getConfig();
      if (!cfg.apiKey) return { ok: false, model: "", reason: "还没填写 API Key" };
      const vision = resolveVisionConfig(cfg);
      if (!vision.model) return { ok: false, model: "", reason: "还没在「AI 配置」里选文本模型" };
      if (!vision.apiKey) return { ok: false, model: "", reason: "文本模型没有 API Key" };
      return { ok: true, model: vision.model, reason: "" };
    } catch (e) {
      return { ok: false, model: "", reason: String(e && e.message || e) };
    }
  }

  async function recognizeImageText({ imageUrl, signal }) {
    const cfg = assertReady();
    const vision = resolveVisionConfig(cfg);
    if (!vision.model) throw new Error("请先在「AI 配置」中选择支持看图的文本模型");
    const res = await endpointFetch(vision.baseUrl, "/chat/completions", {
      method: "POST", apiKey: vision.apiKey, json: true, signal,
      body: JSON.stringify({ model: vision.model, temperature: 0,
        messages: [{ role: "system", content: "Return JSON only." }, { role: "user", content: [
          { type: "text", text: "Read every visible text element in this Chinese infographic. Return JSON only: {\\\"items\\\":[{\\\"id\\\":\\\"t1\\\",\\\"text\\\":\\\"exact text\\\",\\\"role\\\":\\\"title|label|data|note\\\"}]}. Preserve text exactly; no explanation." },
          { type: "image_url", image_url: { url: imageUrl } },
        ] }] }),
    });
    const body = await readJson(res);
    if (!res.ok) throw apiError("文字识别失败", res, body);
    const plan = parseJsonObject(readAssistantText(body));
    if (!Array.isArray(plan.items)) throw new Error("编程模型没有识别到可编辑文字");
    return plan.items;
  }

  async function pollTask(taskId, { signal, onProgress, maxWaitMs }) {
    const { baseUrl } = assertReady();
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      await sleep(4000);
      if (signal?.aborted) throw new DOMException("已取消", "AbortError");
      const res = await endpointFetch(baseUrl, `/images/generations/${taskId}`, { signal });
      const body = await readJson(res);
      if (!res.ok) throw apiError("任务查询失败", res, body);
      const status = body.status || body.data?.status;
      const progress = body.progress ?? body.data?.progress;
      if (progress !== undefined) onProgress?.(`生成中 ${progress}%`, progress);
      if (["completed", "succeeded"].includes(status)) return body;
      if (["failed", "error"].includes(status)) {
        const detail = body.error?.message || body.fail_reason || body.message || "上游模型处理失败";
        const failedModel = body.model || "当前模型";
        const spec = isVipModel(failedModel)
          ? "该模型按 ToAPIs 规范发送 16:9 / 所选分辨率 / 所选画质"
          : "该模型按 ToAPIs 规范发送 16:9 / 所选分辨率";
        throw new Error(`生成任务失败 [${failedModel} · ${body.id || taskId}]: ${detail}。${spec}；若仍失败，说明任务已被 ToAPIs 接收但上游处理失败，可检查账户余额/模型可用性后重试。`);
      }
    }
    throw new Error("生成任务超时(5分钟)");
  }

  function b64ToBlob(b64, mime = "image/png") {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  return {
    getConfig,
    saveConfig,
    getTextConfig,
    saveTextConfig,
    isTextReady,
    hydrateConfig,
    syncNow,
    scheduleSync,
    collectSyncValues,
    chat,
    chatStream,
    planTextLayout,
    recognizeImageText,
    visionChat,
    visionReady,
    listModels,
    generate,
    edit,
    uploadImage,
    getToapisPricing,
    estimateToapisCredits,
    b64ToBlob,
    OUTPUT_SIZE,
    DEFAULT_MODEL,
    OFFICIAL_BASE_URL,
    __debug: { normalizeBaseUrl, getBaseUrl, normalizeResolution, normalizeQuality },
    __version: "v9-account-sync",
  };
})();

window.Api = Api;

// 打开页面即按账号把云端配置拉回本机，避免每次换版本都要重填。
try {
  if (typeof location !== "undefined" && /^https?:$/.test(location.protocol)) {
    Promise.resolve()
      .then(() => Api.hydrateConfig())
      .catch(() => {});
  }
} catch (_) {}
