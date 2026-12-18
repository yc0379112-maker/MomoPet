const http = require("http");
const https = require("https");
const tls = require("tls");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const { spawn, execSync } = require("child_process");

const PORT = Number(process.env.PORT || 5178);
const IS_PACKAGED = Boolean(process.pkg);
const APP_ROOT = path.join(__dirname, "..");
const APP_DIR = IS_PACKAGED ? path.dirname(process.execPath) : APP_ROOT;
const DATA_ROOT = process.env.JIELAN_DATA_DIR || path.join(require("./root").ROOT, "data", "jielan");
const REFERENCE_LIBRARY_DIR = path.join(DATA_ROOT, "reference-library");
const REFERENCE_IMAGE_DIR = path.join(REFERENCE_LIBRARY_DIR, "images");
const REFERENCE_LIBRARY_FILE = path.join(REFERENCE_LIBRARY_DIR, "library.json");
const REFERENCE_IMAGE_PREFIX = "data/jielan/reference-library/images/";
const store = require("./db/docstore");
const blobs = require("./db/blobs");
const WIND_SKILL_DIR = process.env.BG_WIND_SKILL_DIR || path.join(APP_DIR, ".agents", "skills", "wind-mcp-skill");
const WIND_SCRIPT_DIR = path.join(WIND_SKILL_DIR, "scripts");
const WIND_CLI = path.join(WIND_SCRIPT_DIR, "cli.mjs");
const WIND_MANIFEST = path.join(WIND_SCRIPT_DIR, "tool-manifest.json");
const WIND_REFERENCES = path.join(WIND_SKILL_DIR, "references");
const WIND_DOMAINS = new Set(["stock_data", "fund_data", "index_data", "bond_data", "financial_docs", "economic_data", "analytics_data"]);
const CONTRACT_FILES = {
  stock_data: "stock.md", fund_data: "fund.md", index_data: "index.md", bond_data: "bond.md",
  financial_docs: "financial-docs.md", economic_data: "economic.md", analytics_data: "analytics.md",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function ensureReferenceLibrary() {
  fs.mkdirSync(REFERENCE_IMAGE_DIR, { recursive: true });
  store.ensure(REFERENCE_LIBRARY_FILE, { version: 1, categories: [], images: [] });
}

function loadReferenceLibrary() {
  ensureReferenceLibrary();
  const data = store.read(REFERENCE_LIBRARY_FILE, { version: 1, categories: [], images: [] });
  if (!data || typeof data !== "object") throw new Error("参考图库索引损坏：无法解析");
  return {
    version: 1,
    categories: Array.isArray(data.categories) ? data.categories : [],
    images: Array.isArray(data.images) ? data.images : [],
  };
}

function saveReferenceLibrary(data) {
  ensureReferenceLibrary();
  store.write(REFERENCE_LIBRARY_FILE, data);
}

function cleanLibraryName(value, fallback = "未命名") {
  const result = String(value || fallback).trim().replace(/[\u0000-\u001f]/g, " ").slice(0, 160);
  return result || fallback;
}

function safeRecordId(value, prefix) {
  const candidate = String(value || "");
  return new RegExp(`^${prefix}-[a-zA-Z0-9-]{6,}$`).test(candidate)
    ? candidate
    : `${prefix}-${crypto.randomUUID()}`;
}

function extensionForImage(type) {
  return ({
    "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
    "image/gif": ".gif", "image/avif": ".avif", "image/svg+xml": ".svg",
  })[type] || ".img";
}

function publicLibraryState(data) {
  return {
    version: data.version,
    categories: data.categories,
    images: data.images.map(({ file, ...record }) => ({
      ...record,
      url: `/reference-library/files/${encodeURIComponent(record.id)}`,
    })),
  };
}

let cachedProxy = { value: undefined, at: 0 };

function parseProxyUrl(raw) {
  try {
    const s = String(raw || "").trim();
    if (!s) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`;
    const u = new URL(withScheme);
    if (!u.hostname) return null;
    return { host: u.hostname, port: parseInt(u.port || "80", 10) };
  } catch (_) { return null; }
}

function detectSystemProxy() {
  const now = Date.now();
  if (cachedProxy.value !== undefined && now - cachedProxy.at < 60000) return cachedProxy.value;
  cachedProxy = { value: null, at: now };
  const envProxy = parseProxyUrl(
    process.env.HTTPS_PROXY || process.env.https_proxy ||
    process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy
  );
  if (envProxy) { cachedProxy.value = envProxy; return envProxy; }
  try {
    const regKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
    const settings = execSync(`reg query "${regKey}"`, { encoding: "utf8", timeout: 3000, windowsHide: true });
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(settings);
    const m = settings.match(/ProxyServer\s+REG_SZ\s+(\S+)/i);
    if (enabled && m) {
      const raw = m[1];
      const httpsPart = raw.split(";").find((p) => /^https=/i.test(p));
      const candidate = httpsPart ? httpsPart.split("=")[1] : raw.split(";")[0];
      const parsed = parseProxyUrl(candidate);
      if (parsed) { cachedProxy.value = parsed; return parsed; }
    }
  } catch (_) { /* 查询失败 → 直连 */ }
  return null;
}

function proxyImage(req, res) {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const target = u.searchParams.get("url");
  if (!target || !/^https?:\/\//.test(target)) {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("bad url");
    return;
  }
  fetchUpstream(target, 0, res);
}

const UPSTREAM_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  "Accept": "image/avif,image/webp,image/png,image/*,*/*;q=0.8",
  "Referer": "",
};

function upstreamGet(target) {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const proxy = detectSystemProxy();

    if (proxy && u.protocol === "https:") {
      const connectReq = http.request({
        host: proxy.host,
        port: proxy.port,
        method: "CONNECT",
        path: `${u.hostname}:${u.port || 443}`,
        headers: { Host: `${u.hostname}:${u.port || 443}` },
        timeout: 15000,
      });
      connectReq.on("connect", (connectRes, socket) => {
        if (connectRes.statusCode !== 200) {
          socket.destroy();
          reject(new Error(`代理隧道建立失败(HTTP ${connectRes.statusCode})`));
          return;
        }
        const tlsSocket = tls.connect({ socket, servername: u.hostname }, () => {
          const req = https.request({
            createConnection: () => tlsSocket,
            host: u.hostname,
            port: u.port || 443,
            path: `${u.pathname}${u.search}`,
            method: "GET",
            headers: UPSTREAM_HEADERS,
            timeout: 25000,
          }, resolve);
          req.on("error", reject);
          req.on("timeout", () => req.destroy(new Error("upstream timeout")));
          req.end();
        });
        tlsSocket.on("error", reject);
      });
      connectReq.on("error", reject);
      connectReq.on("timeout", () => connectReq.destroy(new Error("代理连接超时")));
      connectReq.end();
    } else if (proxy) {
      const req = http.get({
        host: proxy.host,
        port: proxy.port,
        path: target,
        headers: UPSTREAM_HEADERS,
        timeout: 25000,
      }, resolve);
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("upstream timeout")));
    } else {
      const mod = u.protocol === "https:" ? https : http;
      const req = mod.get(target, { headers: UPSTREAM_HEADERS, timeout: 25000 }, resolve);
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("upstream timeout")));
    }
  });
}

async function fetchUpstream(target, redirects, res) {
  const proxy = detectSystemProxy();
  const host = new URL(target).hostname;
  let upRes;
  const errors = [];
  const channels = proxy ? [
    { label: "经代理", fn: (t) => upstreamGet(t) },
    { label: "直连", fn: (t) => upstreamGet.withoutProxy(t) },
  ] : [
    { label: "直连", fn: (t) => upstreamGet(t) },
  ];
  for (let round = 1; round <= 2 && !upRes; round++) {
    if (round === 2) await new Promise((r) => setTimeout(r, 2500));
    for (const ch of channels) {
      try { upRes = await ch.fn(target); break; }
      catch (e) { errors.push(`${ch.label}(第${round}轮): ${e.message}`); }
    }
  }
  if (!upRes) {
    try {
      const ips = await dohResolve(host);
      for (const ip of ips) {
        try {
          upRes = await upstreamGet.viaIp(target, ip);
          if (!upRes || upRes.statusCode === 404 || upRes.statusCode >= 500) { if (upRes) upRes.resume(); upRes = null; }
          if (upRes) break;
        } catch (_) { /* 换下一个 IP */ }
      }
    } catch (_) { /* DoH 不可用 */ }
  }
  if (!upRes) {
    return fetchUpstreamWithCurl(target, res, errors, host, proxy);
  }

  if ([301, 302, 303, 307, 308].includes(upRes.statusCode) && upRes.headers.location) {
    upRes.resume();
    if (redirects >= 5) {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      res.end("too many redirects");
      return;
    }
    const next = new URL(upRes.headers.location, target).toString();
    fetchUpstream(next, redirects + 1, res);
    return;
  }
  if (upRes.statusCode !== 200) {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
    res.end(`upstream ${upRes.statusCode}`);
    upRes.resume();
    return;
  }
  res.writeHead(200, {
    "Content-Type": upRes.headers["content-type"] || "image/png",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  upRes.pipe(res);
}

function curlDownload(target, tempFile, proxyUrl, resolveIps = []) {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const args = [
      "--location", "--fail", "--silent", "--show-error",
      "--connect-timeout", "15", "--max-time", "180",
      "--retry", "2", "--retry-delay", "3", "--retry-all-errors",
      "--output", tempFile,
    ];
    if (proxyUrl) args.push("--proxy", proxyUrl);
    for (const ip of resolveIps) args.push("--resolve", `${u.hostname}:443:${ip}`);
    args.push(target);
    const child = spawn("curl.exe", args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => { if (stderr.length < 1200) stderr += chunk.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `curl exit ${code}`));
    });
  });
}

async function fetchUpstreamWithCurl(target, res, previousErrors = [], host, proxy) {
  const tempFile = path.join(os.tmpdir(), `blue-ground-image-${crypto.randomUUID()}.bin`);
  const attempts = [];
  const curlChannels = proxy ? [
    { label: `curl经代理(${proxy.host}:${proxy.port})`, url: `http://${proxy.host}:${proxy.port}` },
    { label: "curl直连", url: null },
  ] : [
    { label: "curl直连", url: null },
  ];
  let lastError = null;
  const dohIps = await dohResolve(host).catch(() => []);
  for (const ch of curlChannels) {
    try { await curlDownload(target, tempFile, ch.url, dohIps); lastError = null; break; }
    catch (e) { attempts.push(`${ch.label}: ${e.message}`); lastError = e; }
  }
  if (lastError && dohIps.length) {
    try { await curlDownload(target, tempFile, null, dohIps); lastError = null; }
    catch (e) { attempts.push(`curl真实IP直连: ${e.message}`); }
  }

  const fail = (detail) => {
    try { fs.unlinkSync(tempFile); } catch (_) {}
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    const all = [...previousErrors, ...detail, `目标: ${host}`];
    res.end(all.join(" | "));
  };

  if (lastError) { fail(attempts); return; }

  const stat = await new Promise((resolve) => fs.stat(tempFile, (e, s) => resolve(s)));
  if (!stat?.size) { fail([...attempts, "系统下载未返回图片"]); return; }

  const ext = path.extname(new URL(target).pathname).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  const stream = fs.createReadStream(tempFile);
  stream.on("close", () => { try { fs.unlinkSync(tempFile); } catch (_) {} });
  stream.on("error", () => { try { fs.unlinkSync(tempFile); } catch (_) {} });
  stream.pipe(res);
}

upstreamGet.withoutProxy = (target) => new Promise((resolve, reject) => {
  const u = new URL(target);
  const mod = u.protocol === "https:" ? https : http;
  const req = mod.get(target, { headers: UPSTREAM_HEADERS, timeout: 25000 }, resolve);
  req.on("error", reject);
  req.on("timeout", () => req.destroy(new Error("upstream timeout")));
});

const dohCache = new Map();
async function dohResolve(hostname) {
  const hit = dohCache.get(hostname);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.ips;
  const providers = [
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
    `https://dns.alidns.com/resolve?name=${encodeURIComponent(hostname)}&type=A`,
  ];
  for (const url of providers) {
    const ips = await new Promise((resolve, reject) => {
      const req = https.get(url, { headers: { accept: "application/dns-json" }, timeout: 8000 }, (res) => {
        if (res.statusCode !== 200) { res.resume(); reject(new Error(`DoH HTTP ${res.statusCode}`)); return; }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const list = (data.Answer || []).filter((a) => a.type === 1).map((a) => a.data)
              .filter((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip));
            list.length ? resolve(list) : reject(new Error("DoH 无 A 记录"));
          } catch (e) { reject(e); }
        });
      });
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("DoH 超时")));
    }).catch(() => []);
    if (ips.length) {
      dohCache.set(hostname, { ips, at: Date.now() });
      return ips;
    }
  }
  return [];
}

upstreamGet.viaIp = (target, ip) => new Promise((resolve, reject) => {
  const u = new URL(target);
  const req = https.request({
    hostname: ip,
    port: u.port || 443,
    path: `${u.pathname}${u.search}`,
    method: "GET",
    servername: u.hostname,
    headers: { ...UPSTREAM_HEADERS, Host: u.hostname },
    timeout: 25000,
  }, resolve);
  req.on("error", reject);
  req.on("timeout", () => req.destroy(new Error("upstream timeout")));
  req.end();
});

async function downloadImageBuffer(target, depth = 0) {
  const proxy = detectSystemProxy();
  const channels = proxy ? [
    { label: "经代理", fn: (t) => upstreamGet(t) },
    { label: "直连", fn: (t) => upstreamGet.withoutProxy(t) },
  ] : [
    { label: "直连", fn: (t) => upstreamGet(t) },
  ];
  for (let round = 1; round <= 2; round++) {
    if (round === 2) await new Promise((r) => setTimeout(r, 2500));
    for (const ch of channels) {
      try {
        const upRes = await ch.fn(target);
        if ([301, 302, 303, 307, 308].includes(upRes.statusCode) && upRes.headers.location && depth < 5) {
          upRes.resume();
          const next = new URL(upRes.headers.location, target).toString();
          const redirected = await downloadImageBuffer(next, depth + 1);
          if (redirected) return redirected;
          continue;
        }
        if (upRes.statusCode !== 200) { upRes.resume(); continue; }
        const buf = await new Promise((resolve, reject) => {
          const chunks = [];
          upRes.on("data", (c) => chunks.push(c));
          upRes.on("end", () => resolve(Buffer.concat(chunks)));
          upRes.on("error", reject);
        });
        if (buf.length) return buf;
      } catch (_) { /* 换下一条通道 */ }
    }
  }
  const hostname = new URL(target).hostname;
  try {
    const ips = await dohResolve(hostname);
    for (const ip of ips) {
      try {
        const upRes = await upstreamGet.viaIp(target, ip);
        if (upRes.statusCode !== 200) { upRes.resume(); continue; }
        const buf = await new Promise((resolve, reject) => {
          const chunks = [];
          upRes.on("data", (c) => chunks.push(c));
          upRes.on("end", () => resolve(Buffer.concat(chunks)));
          upRes.on("error", reject);
        });
        if (buf.length) return buf;
      } catch (_) { /* 换下一个 IP */ }
    }
  } catch (_) { /* DoH 不可用,继续 curl */ }

  const tempFile = path.join(os.tmpdir(), `blue-ground-inline-${crypto.randomUUID()}.bin`);
  const curlChannels = proxy ? [`http://${proxy.host}:${proxy.port}`, null] : [null];
  const dohIps = dohCache.get(hostname)?.ips || [];
  for (const proxyUrl of curlChannels) {
    try {
      await curlDownload(target, tempFile, proxyUrl, dohIps);
      const buf = fs.readFileSync(tempFile);
      if (buf.length) return buf;
    } catch (_) { /* 换下一条 */ } finally {
      try { fs.unlinkSync(tempFile); } catch (_) {}
    }
  }
  return null;
}

async function inlineImageUrls(node) {
  if (Array.isArray(node)) { for (const item of node) await inlineImageUrls(item); return; }
  if (node && typeof node === "object") {
    if (typeof node.url === "string" && /^https?:\/\//.test(node.url) && !node.b64_json) {
      const buf = await downloadImageBuffer(node.url);
      if (buf) {
        node.b64_json = buf.toString("base64");
        delete node.url;
      }
    }
    for (const key of Object.keys(node)) {
      if (key !== "b64_json") await inlineImageUrls(node[key]);
    }
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error("请求内容过大")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch (_) { reject(new Error("请求 JSON 格式无效")); }
    });
    req.on("error", reject);
  });
}

function readRawBody(req, limit = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error("模型请求内容超过64MB限制")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function assertLocalRequest(req) {
  const origin = req.headers.origin;
  if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
    throw new Error("模型代理只允许本机页面调用");
  }
}

const MODEL_PROXY_PATHS = [
  /^\/models$/,
  /^\/chat\/completions$/,
  /^\/uploads\/images$/,
  /^\/images\/generations$/,
  /^\/images\/generations\/[A-Za-z0-9._:-]{1,160}$/,
];

function validateModelProxyTarget(baseUrl, endpoint) {
  const normalized = normalizeAiBaseUrl(baseUrl);
  const base = new URL(normalized);
  if (base.username || base.password) throw new Error("模型 Base URL 不能包含账号信息");
  const localHttp = base.protocol === "http:" && /^(127\.0\.0\.1|localhost)$/i.test(base.hostname);
  if (base.protocol !== "https:" && !localHttp) throw new Error("远程模型 Base URL 必须使用 HTTPS");
  if (!MODEL_PROXY_PATHS.some((pattern) => pattern.test(endpoint))) throw new Error("模型代理不允许该接口路径");
  return new URL(normalized + endpoint);
}

function openProxyTls(target, proxy) {
  return new Promise((resolve, reject) => {
    const connectReq = http.request({
      host: proxy.host, port: proxy.port, method: "CONNECT",
      path: `${target.hostname}:${target.port || 443}`,
      headers: { Host: `${target.hostname}:${target.port || 443}` }, timeout: 15000,
    });
    connectReq.on("connect", (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy(); reject(new Error(`系统代理隧道失败（HTTP ${response.statusCode}）`)); return;
      }
      const secure = tls.connect({ socket, servername: target.hostname, rejectUnauthorized: true });
      secure.once("secureConnect", () => resolve(secure));
      secure.once("error", reject);
      secure.setTimeout(20000, () => secure.destroy(new Error("系统代理 TLS 握手超时")));
    });
    connectReq.once("error", reject);
    connectReq.once("timeout", () => connectReq.destroy(new Error("系统代理连接超时")));
    connectReq.end();
  });
}

function openDirectTls(target) {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({
      host: target.hostname, port: Number(target.port || 443),
      servername: target.hostname, rejectUnauthorized: true,
    });
    secure.once("secureConnect", () => resolve(secure));
    secure.once("error", reject);
    secure.setTimeout(20000, () => secure.destroy(new Error("直连 TLS 握手超时")));
  });
}

async function requestModelUpstream(target, { method, headers, body }) {
  let connection = null;
  let channel = "direct";
  if (target.protocol === "https:") {
    const proxy = detectSystemProxy();
    if (proxy) {
      const errors = [];
      for (let round = 1; round <= 3 && !connection; round++) {
        if (round > 1) await new Promise((r) => setTimeout(r, 2500));
        try { connection = await openProxyTls(target, proxy); channel = "system-proxy"; }
        catch (proxyError) {
          errors.push(`系统代理(第${round}轮): ${proxyError.message}`);
          try { connection = await openDirectTls(target); channel = "direct-fallback"; }
          catch (directError) { errors.push(`直连(第${round}轮): ${directError.message}`); }
        }
      }
      if (!connection) throw new Error(errors.join("；"));
    }
  }
  return new Promise((resolve, reject) => {
    const mod = target.protocol === "https:" ? https : http;
    const options = {
      protocol: target.protocol, hostname: target.hostname, port: target.port || undefined,
      path: `${target.pathname}${target.search}`, method, headers, agent: false,
      ...(connection ? { createConnection: () => connection } : {}),
    };
    const upstream = mod.request(options, (response) => { response.blueGroundChannel = channel; resolve(response); });
    upstream.setTimeout(120000, () => upstream.destroy(new Error("上游模型请求超时")));
    upstream.once("error", reject);
    if (body.length) upstream.write(body);
    upstream.end();
  });
}

async function handleModelProxy(req, res) {
  assertLocalRequest(req);
  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const endpoint = parsed.searchParams.get("path") || "";
  const target = validateModelProxyTarget(parsed.searchParams.get("base") || "", endpoint);
  const method = String(req.method || "GET").toUpperCase();
  if (!['GET', 'POST'].includes(method)) throw new Error("模型代理只支持 GET/POST");
  const apiKey = String(req.headers["x-blue-ground-api-key"] || "").trim();
  if (!apiKey) throw new Error("模型 API Key 为空");
  const body = method === "POST" ? await readRawBody(req) : Buffer.alloc(0);
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: req.headers.accept || "application/json",
    "User-Agent": "BlueGroundAtelier/1.0",
    ...(req.headers["content-type"] ? { "Content-Type": req.headers["content-type"] } : {}),
    ...(body.length ? { "Content-Length": body.length } : {}),
  };
  let upstream;
  try { upstream = await requestModelUpstream(target, { method, headers, body }); }
  catch (error) {
    const uncertain = method === "POST" && endpoint === "/images/generations";
    sendJson(res, 502, { error: `模型上游连接失败：${error.message}`, code: "upstream_transport", uncertain });
    return;
  }

  const isImageEndpoint = /^\/images\/generations(\/[A-Za-z0-9._:-]{1,160})?$/.test(endpoint);
  if (isImageEndpoint) {
    const chunks = [];
    let size = 0;
    const buffered = await new Promise((resolve) => {
      upstream.on("data", (c) => {
        size += c.length;
        if (size > 128 * 1024 * 1024) { upstream.destroy(); resolve(null); return; }
        chunks.push(c);
      });
      upstream.on("end", () => resolve(Buffer.concat(chunks)));
      upstream.on("error", () => resolve(chunks.length ? Buffer.concat(chunks) : null));
    });
    let payload = buffered;
    if (buffered) {
      try {
        const data = JSON.parse(buffered.toString("utf8"));
        await inlineImageUrls(data);
        payload = Buffer.from(JSON.stringify(data), "utf8");
      } catch (_) { /* 非 JSON 或解析失败 → 原样透传 */ }
    }
    if (!payload) {
      sendJson(res, 502, { error: "上游图像响应读取失败", code: "upstream_read" });
      return;
    }
    res.writeHead(upstream.statusCode || 502, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Blue-Ground-Upstream": upstream.blueGroundChannel || "direct",
      ...(upstream.headers["x-request-id"] ? { "X-Request-Id": upstream.headers["x-request-id"] } : {}),
    });
    res.end(payload);
    return;
  }

  const responseHeaders = {
    "Content-Type": upstream.headers["content-type"] || "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Blue-Ground-Upstream": upstream.blueGroundChannel || "direct",
    ...(upstream.headers["x-request-id"] ? { "X-Request-Id": upstream.headers["x-request-id"] } : {}),
    ...(upstream.headers["retry-after"] ? { "Retry-After": upstream.headers["retry-after"] } : {}),
  };
  res.writeHead(upstream.statusCode || 502, responseHeaders);
  upstream.pipe(res);
}

function normalizeAiBaseUrl(value) {
  const parsed = new URL(String(value || "").trim());
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("AI Base URL 仅支持 http/https");
  parsed.search = ""; parsed.hash = "";
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = /\/(?:api\/)?v\d+$/i.test(cleanPath) ? cleanPath : `${cleanPath}/v1`;
  return parsed.toString().replace(/\/$/, "");
}

function parseModelJson(text) {
  const raw = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(raw); } catch (_) {
    const start = raw.indexOf("{"); const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
    throw new Error("AI 没有返回有效 JSON");
  }
}

async function callPlanningAi({ baseUrl, apiKey, model, messages }) {
  if (!apiKey || !model) throw new Error("请配置取数 AI 的 API Key 和模型");
  const endpoint = `${normalizeAiBaseUrl(baseUrl)}/chat/completions`;
  const request = async (includeFormat) => {
    const payload = { model, temperature: 0, messages };
    if (includeFormat) payload.response_format = { type: "json_object" };
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch (_) { throw new Error(`取数 AI 返回非 JSON（HTTP ${response.status}）`); }
    return { response, body };
  };
  let { response, body } = await request(true);
  if (!response.ok && response.status === 400 && /response.?format|json.?object/i.test(JSON.stringify(body))) {
    ({ response, body } = await request(false));
  }
  if (!response.ok) throw new Error(body?.error?.message || body?.message || `取数 AI 请求失败（HTTP ${response.status}）`);
  const content = body?.choices?.[0]?.message?.content;
  return parseModelJson(Array.isArray(content) ? content.map((item) => item?.text || "").join("") : content);
}

function loadDomainContract(serverType) {
  const filename = CONTRACT_FILES[serverType];
  if (!filename) throw new Error("AI 无法确定 Wind 数据领域");
  let contract = fs.readFileSync(path.join(WIND_REFERENCES, filename), "utf8");
  const indicators = { stock_data: "stock-indicators.md", fund_data: "fund-indicators.md", index_data: "index-indicators.md" }[serverType];
  if (indicators) contract += `\n\n# 指标附录\n${fs.readFileSync(path.join(WIND_REFERENCES, indicators), "utf8")}`;
  return contract;
}

function validateWindPlan(plan, manifest) {
  if (!WIND_DOMAINS.has(plan?.server_type)) throw new Error("AI 返回了无效的 Wind server_type");
  if (!manifest[plan.server_type]?.includes(plan.tool_name)) throw new Error("AI 返回了不属于该数据领域的 Wind 工具");
  if (!plan.params || typeof plan.params !== "object" || Array.isArray(plan.params)) throw new Error("AI 没有生成有效 Wind 参数");
}

function runWindCli(serverType, toolName, params, windApiKey) {
  return new Promise((resolve, reject) => {
    if (!windApiKey) { reject(new Error("请填写 Wind API Key")); return; }
    if (IS_PACKAGED && !fs.existsSync(WIND_CLI)) {
      reject(new Error("打包版使用 Wind 数据需在 exe 同目录放置 .agents/skills/wind-mcp-skill，并安装 Node.js"));
      return;
    }
    const bundledNode = path.join(APP_DIR, "node.exe");
    const nodeBin = IS_PACKAGED
      ? (process.env.BG_NODE_BIN || (fs.existsSync(bundledNode) ? bundledNode : "node"))
      : process.execPath;
    const requestName = `request-web-${crypto.randomUUID()}.json`;
    const requestPath = path.join(WIND_SCRIPT_DIR, requestName);
    fs.writeFileSync(requestPath, JSON.stringify(params), "utf8");
    const child = spawn(nodeBin, [WIND_CLI, "call", serverType, toolName, `@scripts/${requestName}`], {
      cwd: WIND_SKILL_DIR,
      env: { ...process.env, ...(windApiKey ? { WIND_API_KEY: windApiKey } : {}) },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    const cap = 20 * 1024 * 1024;
    child.stdout.on("data", (chunk) => { if (stdout.length < cap) stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk) => { if (stderr.length < 20000) stderr += chunk.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (code) => {
      try { fs.unlinkSync(requestPath); } catch (_) {}
      let parsed;
      try { parsed = JSON.parse(stdout.trim()); }
      catch (_) { reject(new Error(stderr.trim() || `Wind CLI 返回无效数据（exit ${code}）`)); return; }
      if (code !== 0 || parsed?.ok === false) { reject(new Error(parsed?.message || stderr.trim() || `Wind CLI 调用失败（exit ${code}）`)); return; }
      resolve(parsed);
    });
  });
}

function windPayloadText(result) {
  const text = result?.content?.[0]?.text;
  if (typeof text === "string") return text;
  return JSON.stringify(result);
}

async function handleWindModels(req, res) {
  const body = await readJsonBody(req);
  const response = await fetch(`${normalizeAiBaseUrl(body.baseUrl)}/models`, {
    headers: { "Authorization": `Bearer ${String(body.apiKey || "").trim()}` },
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch (_) { throw new Error(`模型接口返回非 JSON（HTTP ${response.status}）`); }
  if (!response.ok) throw new Error(data?.error?.message || data?.message || `刷新模型失败（HTTP ${response.status}）`);
  sendJson(res, 200, { models: (Array.isArray(data.data) ? data.data : []).map((item) => item?.id).filter(Boolean) });
}

async function handleWindTest(req, res) {
  const body = await readJsonBody(req);
  const result = await runWindCli("stock_data", "get_stock_price_indicators", { windcode: "600519.SH", indexes: "最新成交价" }, String(body.windApiKey || "").trim());
  sendJson(res, 200, { ok: true, message: "Wind 数据连接成功", sample: windPayloadText(result).slice(0, 800) });
}

async function handleWindQuery(req, res) {
  const body = await readJsonBody(req);
  const query = String(body.query || "").trim();
  if (!query) throw new Error("请输入自然语言取数要求");
  const ai = { baseUrl: body.aiBaseUrl, apiKey: String(body.aiApiKey || "").trim(), model: String(body.aiModel || "").trim() };

  const route = await callPlanningAi({ ...ai, messages: [
    { role: "system", content: "你是 Wind 金融数据路由器。只返回 JSON：{\"server_type\":\"stock_data|fund_data|index_data|bond_data|financial_docs|economic_data|analytics_data\"}。行情/K线必须进入对应资产领域；宏观行业汇率进入 economic_data；公告新闻进入 financial_docs。" },
    { role: "user", content: query },
  ] });
  if (!WIND_DOMAINS.has(route.server_type)) throw new Error("取数 AI 无法识别 Wind 数据领域");
  const contract = loadDomainContract(route.server_type);
  const today = new Date().toISOString().slice(0, 10);
  const plan = await callPlanningAi({ ...ai, messages: [
    { role: "system", content: `你是 Wind MCP 参数规划器。今天是 ${today}。严格依据下方唯一领域契约选择工具和参数，不得编造字段。只返回 JSON：{\"server_type\":\"${route.server_type}\",\"tool_name\":\"...\",\"params\":{},\"chart_hint\":\"bar|line|candlestick\"}。相对日期必须换算为 yyyy-MM-dd 绝对日期。\n\n${contract}` },
    { role: "user", content: query },
  ] });
  plan.server_type = route.server_type;
  const manifest = JSON.parse(fs.readFileSync(WIND_MANIFEST, "utf8"));
  validateWindPlan(plan, manifest);
  const windResult = await runWindCli(plan.server_type, plan.tool_name, plan.params, String(body.windApiKey || "").trim());
  const windText = windPayloadText(windResult);

  const normalized = await callPlanningAi({ ...ai, messages: [
    { role: "system", content: "你是金融数据表格转换器。只依据 Wind 返回值，不补数、不换算单位、不做投资判断。返回 JSON：{\"columns\":[{\"key\":\"c1\",\"label\":\"原字段名\",\"type\":\"string|number|date\",\"unit\":\"\"}],\"rows\":[{\"c1\":原值}],\"chart\":{\"type\":\"bar|line|candlestick\",\"title\":\"\",\"xKey\":\"\",\"series\":[{\"key\":\"\",\"label\":\"\"}],\"ohlc\":{\"open\":\"\",\"high\":\"\",\"low\":\"\",\"close\":\"\"}},\"notes\":\"数据单位和口径\"}。列 key 使用 c1/c2...；rows 中必须保留 Wind 原始精度。K线数据优先 candlestick。" },
    { role: "user", content: `用户要求：${query}\n建议图表：${plan.chart_hint || ""}\nWind 原始返回：\n${windText.slice(0, 120000)}` },
  ] });
  if (!Array.isArray(normalized.columns) || !Array.isArray(normalized.rows)) throw new Error("取数 AI 未能把 Wind 结果转换为表格");
  sendJson(res, 200, { ok: true, route: { server_type: plan.server_type, tool_name: plan.tool_name, params: plan.params }, data: normalized, source: "Wind 金融数据服务" });
}

async function handleWindApi(req, res) {
  const origin = req.headers.origin;
  if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) { sendJson(res, 403, { error: "仅允许本机页面调用" }); return; }
  try {
    if (req.url === "/wind/models" && req.method === "POST") return await handleWindModels(req, res);
    if (req.url === "/wind/test" && req.method === "POST") return await handleWindTest(req, res);
    if (req.url === "/wind/query" && req.method === "POST") return await handleWindQuery(req, res);
    if (req.url === "/wind/call" && req.method === "POST") {
      const body = await readJsonBody(req);
      const manifest = JSON.parse(fs.readFileSync(WIND_MANIFEST, "utf8"));
      validateWindPlan(body, manifest);
      const result = await runWindCli(body.server_type, body.tool_name, body.params, String(body.windApiKey || "").trim());
      sendJson(res, 200, result);
      return;
    }
    sendJson(res, 404, { error: "Wind API endpoint not found" });
  } catch (error) {
    sendJson(res, 400, { error: error.message || "Wind 请求失败" });
  }
}

async function handleReferenceLibraryApi(req, res) {
  const origin = req.headers.origin;
  if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
    sendJson(res, 403, { error: "仅允许本机页面调用" });
    return;
  }

  try {
    const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = parsed.pathname;
    let data = loadReferenceLibrary();

    if (pathname === "/reference-library/state" && req.method === "GET") {
      sendJson(res, 200, publicLibraryState(data));
      return;
    }

    const fileMatch = pathname.match(/^\/reference-library\/files\/([^/]+)$/);
    if (fileMatch && req.method === "GET") {
      const id = decodeURIComponent(fileMatch[1]);
      const record = data.images.find((item) => item.id === id);
      if (!record) { sendJson(res, 404, { error: "参考图不存在" }); return; }
      const filename = path.join(REFERENCE_IMAGE_DIR, path.basename(record.file));
      if (!filename.startsWith(REFERENCE_IMAGE_DIR) || !fs.existsSync(filename)) {
        sendJson(res, 404, { error: "参考图文件不存在" }); return;
      }
      res.writeHead(200, {
        "Content-Type": record.type || "application/octet-stream",
        "Content-Length": fs.statSync(filename).size,
        "Cache-Control": "no-store",
      });
      fs.createReadStream(filename).pipe(res);
      return;
    }

    if (pathname === "/reference-library/categories" && req.method === "POST") {
      const body = await readJsonBody(req);
      const name = cleanLibraryName(body.name, "").slice(0, 30);
      if (!name) throw new Error("分类名称不能为空");
      const id = safeRecordId(body.id, "cat");
      const sameId = data.categories.find((item) => item.id === id);
      if (sameId) { sendJson(res, 200, sameId); return; }
      if (data.categories.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new Error(`分类“${name}”已存在`);
      }
      const record = { id, name, createdAt: Number(body.createdAt) || Date.now() };
      data.categories.push(record);
      saveReferenceLibrary(data);
      sendJson(res, 201, record);
      return;
    }

    const categoryMatch = pathname.match(/^\/reference-library\/categories\/([^/]+)$/);
    if (categoryMatch && ["PATCH", "DELETE"].includes(req.method)) {
      const id = decodeURIComponent(categoryMatch[1]);
      const index = data.categories.findIndex((item) => item.id === id);
      if (index < 0) { sendJson(res, 404, { error: "分类不存在" }); return; }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        const name = cleanLibraryName(body.name, "").slice(0, 30);
        if (!name) throw new Error("分类名称不能为空");
        if (data.categories.some((item) => item.id !== id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
          throw new Error(`分类“${name}”已存在`);
        }
        data.categories[index] = { ...data.categories[index], name, updatedAt: Date.now() };
        saveReferenceLibrary(data);
        sendJson(res, 200, data.categories[index]);
      } else {
        data.categories.splice(index, 1);
        data.images = data.images.map((item) => item.categoryId === id ? { ...item, categoryId: null, updatedAt: Date.now() } : item);
        saveReferenceLibrary(data);
        sendJson(res, 200, { ok: true });
      }
      return;
    }

    if (pathname === "/reference-library/images" && req.method === "POST") {
      const body = await readJsonBody(req, 80 * 1024 * 1024);
      const type = String(body.type || "").toLowerCase();
      if (!type.startsWith("image/")) throw new Error("只支持图片文件");
      const id = safeRecordId(body.id, "ref");
      const existing = data.images.find((item) => item.id === id);
      if (existing) { sendJson(res, 200, publicLibraryState({ version: 1, categories: [], images: [existing] }).images[0]); return; }
      const rawBase64 = String(body.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
      if (!rawBase64) throw new Error("图片内容为空");
      const bytes = Buffer.from(rawBase64, "base64");
      if (!bytes.length || bytes.length > 50 * 1024 * 1024) throw new Error("单张参考图必须小于 50MB");
      const filename = `${id}${extensionForImage(type)}`;
      fs.writeFileSync(path.join(REFERENCE_IMAGE_DIR, filename), bytes, { flag: "wx" });
      blobs.pushFile(REFERENCE_IMAGE_DIR, REFERENCE_IMAGE_PREFIX, filename);
      const now = Date.now();
      const record = {
        id,
        name: cleanLibraryName(body.name, "参考图"),
        type,
        size: bytes.length,
        file: filename,
        categoryId: data.categories.some((item) => item.id === body.categoryId) ? body.categoryId : null,
        createdAt: Number(body.createdAt) || now,
        updatedAt: Number(body.updatedAt) || now,
      };
      data.images.push(record);
      saveReferenceLibrary(data);
      sendJson(res, 201, publicLibraryState({ version: 1, categories: [], images: [record] }).images[0]);
      return;
    }

    const imageMatch = pathname.match(/^\/reference-library\/images\/([^/]+)$/);
    if (imageMatch && ["PATCH", "DELETE"].includes(req.method)) {
      const id = decodeURIComponent(imageMatch[1]);
      const index = data.images.findIndex((item) => item.id === id);
      if (index < 0) { sendJson(res, 404, { error: "参考图不存在" }); return; }
      if (req.method === "PATCH") {
        const body = await readJsonBody(req);
        const categoryId = body.categoryId && data.categories.some((item) => item.id === body.categoryId) ? body.categoryId : null;
        data.images[index] = { ...data.images[index], categoryId, updatedAt: Date.now() };
        saveReferenceLibrary(data);
        sendJson(res, 200, publicLibraryState({ version: 1, categories: [], images: [data.images[index]] }).images[0]);
      } else {
        const [record] = data.images.splice(index, 1);
        saveReferenceLibrary(data);
        const filename = path.join(REFERENCE_IMAGE_DIR, path.basename(record.file));
        try { fs.unlinkSync(filename); } catch (error) { if (error.code !== "ENOENT") throw error; }
        blobs.removeFile(REFERENCE_IMAGE_PREFIX, path.basename(record.file));
        sendJson(res, 200, { ok: true });
      }
      return;
    }

    sendJson(res, 404, { error: "参考图库接口不存在" });
  } catch (error) {
    sendJson(res, 400, { error: error.message || "参考图库请求失败" });
  }
}

function handleHealth(req, res) {
  const proxy = detectSystemProxy();
  sendJson(res, 200, { ok: true, app: "blue-ground-atelier", port: PORT, upstreamProxy: proxy ? `${proxy.host}:${proxy.port}` : null });
}

function attachJielan(app) {
  ensureReferenceLibrary();
  app.use((req, res, next) => {
    const url = req.url || "";
    if (url === "/health") return handleHealth(req, res);
    if (url.startsWith("/api-proxy")) {
      return handleModelProxy(req, res).catch((error) => sendJson(res, 400, { error: error.message || "模型代理请求失败" }));
    }
    if (url.startsWith("/img-proxy")) return proxyImage(req, res);
    if (url.startsWith("/wind/")) return handleWindApi(req, res);
    if (url.startsWith("/reference-library/")) return handleReferenceLibraryApi(req, res);
    next();
  });
}

async function syncImages() {
  return blobs.syncDir(REFERENCE_IMAGE_DIR, REFERENCE_IMAGE_PREFIX);
}

module.exports = {
  attachJielan,
  ensureReferenceLibrary,
  REFERENCE_LIBRARY_DIR,
  REFERENCE_IMAGE_DIR,
  REFERENCE_LIBRARY_FILE,
  REFERENCE_IMAGE_PREFIX,
  WIND_SKILL_DIR,
  PORT,
  syncImages,
};
