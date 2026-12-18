// Wind 数据工作台：独立 AI/Wind 配置、自然语言取数、可编辑表格与 Canvas 图表。
const WindWorkbench = (() => {
  const $ = (s) => document.querySelector(s);
  const COLORS = ["#fcc44c", "#fdfdfd", "#82b0fd", "#febcba", "#ec3051", "#d2e4fe"];
  const state = { columns: [], rows: [], chart: {}, annotations: [], models: [] };

  function toast(message, type = "") { window.__toast?.(message, type); }
  function config() {
    return {
      aiBaseUrl: localStorage.getItem("bgx.wind.aiBaseUrl") || "https://api.openai.com/v1",
      aiApiKey: localStorage.getItem("bgx.wind.aiApiKey") || "",
      aiModel: localStorage.getItem("bgx.wind.aiModel") || "",
      windApiKey: localStorage.getItem("bgx.wind.windApiKey") || "",
    };
  }
  function readForm() {
    return {
      aiBaseUrl: $("#wind-ai-base").value.trim(), aiApiKey: $("#wind-ai-key").value.trim(),
      aiModel: $("#wind-ai-model").value, windApiKey: $("#wind-api-key").value.trim(),
    };
  }
  function saveConfig() {
    const cfg = readForm();
    if (!cfg.aiBaseUrl || !cfg.aiApiKey || !cfg.aiModel || !cfg.windApiKey) { toast("请完整填写 Wind 工作台设置", "error"); return; }
    for (const [key, value] of Object.entries(cfg)) localStorage.setItem(`bgx.wind.${key}`, value);
    window.Api?.scheduleSync?.();
    refreshBadge(); toast("Wind 工作台设置已保存，并已同步到你的账号", "ok");
  }
  function refreshBadge() {
    const cfg = config(); const badge = $("#wind-conn-badge");
    const ready = cfg.aiBaseUrl && cfg.aiApiKey && cfg.aiModel && cfg.windApiKey;
    badge.textContent = ready ? `${cfg.aiModel} · Wind 已配置` : "未配置";
    badge.className = `badge ${ready ? "badge-on" : "badge-off"}`;
  }
  function setStatus(message, error = false) {
    const el = $("#wind-status"); el.hidden = !message; el.textContent = message || ""; el.className = `status-bar${error ? " error" : ""}`;
  }
  async function post(path, body) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
    return data;
  }

  function renderModels() {
    const search = $("#wind-model-search").value.trim().toLowerCase();
    const current = $("#wind-ai-model").value || config().aiModel;
    const filtered = state.models.filter((id) => !search || id.toLowerCase().includes(search));
    $("#wind-ai-model").replaceChildren(...(filtered.length ? filtered : (current ? [current] : [])).map((id) => new Option(id, id)));
    if (current && filtered.includes(current)) $("#wind-ai-model").value = current;
  }
  async function refreshModels() {
    const btn = $("#wind-refresh-models"); btn.disabled = true; btn.textContent = "刷新中…";
    try {
      const cfg = readForm();
      const data = await post("/wind/models", { baseUrl: cfg.aiBaseUrl, apiKey: cfg.aiApiKey });
      state.models = [...new Set(data.models || [])].sort(); renderModels();
      toast(`已刷新 ${state.models.length} 个模型`, "ok");
    } catch (error) { toast(error.message, "error"); }
    finally { btn.disabled = false; btn.textContent = "刷新模型"; }
  }
  async function testWind() {
    const btn = $("#wind-test"); btn.disabled = true; setStatus("正在调用 Wind 轻量行情验证…");
    try {
      const data = await post("/wind/test", { windApiKey: $("#wind-api-key").value.trim() });
      setStatus(data.message); toast(data.message, "ok");
    } catch (error) { setStatus(error.message, true); }
    finally { btn.disabled = false; }
  }

  async function runQuery() {
    const cfg = readForm(); const query = $("#wind-query").value.trim();
    if (!query) { toast("请输入自然语言取数要求", "error"); return; }
    const btn = $("#wind-run"); btn.disabled = true; setStatus("AI 正在识别数据领域和 Wind 工具…");
    try {
      const result = await post("/wind/query", { ...cfg, query });
      state.columns = normalizeColumns(result.data.columns);
      state.rows = normalizeRows(result.data.rows, state.columns);
      state.chart = result.data.chart || {};
      state.annotations = [];
      renderTable(); configureChart(); renderAnnotations(); drawChart();
      $("#wind-route").hidden = false;
      $("#wind-route").textContent = `${result.route.server_type}.${result.route.tool_name} · ${state.rows.length} 行`;
      $("#wind-data-note").textContent = `${result.data.notes || ""} 数据来源于万得 Wind 金融数据服务。`;
      setStatus(`取数完成：${state.rows.length} 行，数据表可直接修改`);
    } catch (error) { setStatus(error.message, true); }
    finally { btn.disabled = false; }
  }

  function normalizeColumns(columns) {
    return (Array.isArray(columns) ? columns : []).map((col, index) => ({
      key: String(col.key || `c${index + 1}`), label: String(col.label || col.key || `列${index + 1}`),
      type: ["number", "date", "string"].includes(col.type) ? col.type : "string", unit: String(col.unit || ""),
    }));
  }
  function normalizeRows(rows, columns) {
    return (Array.isArray(rows) ? rows : []).map((row) => Object.fromEntries(columns.map((col) => [col.key, row?.[col.key] ?? ""])));
  }
  function renderTable() {
    const table = $("#wind-data-table"); table.innerHTML = "";
    if (!state.columns.length) { table.innerHTML = '<tbody><tr><td class="wind-empty-cell">暂无数据</td></tr></tbody>'; return; }
    const thead = table.createTHead(); const hr = thead.insertRow();
    const indexHead = document.createElement("th"); indexHead.textContent = "#"; hr.appendChild(indexHead);
    state.columns.forEach((col, ci) => {
      const th = document.createElement("th"); th.contentEditable = "plaintext-only"; th.textContent = col.label + (col.unit ? ` (${col.unit})` : "");
      th.onblur = () => { col.label = th.innerText.trim() || col.key; populateChartControls(); drawChart(); }; hr.appendChild(th);
    });
    const tbody = table.createTBody();
    state.rows.forEach((row, ri) => {
      const tr = tbody.insertRow(); const idx = tr.insertCell(); idx.className = "wind-row-index"; idx.textContent = ri + 1;
      state.columns.forEach((col) => {
        const td = tr.insertCell(); td.contentEditable = "plaintext-only"; td.textContent = row[col.key] ?? "";
        td.oninput = () => { row[col.key] = coerce(td.innerText, col.type); drawChart(); };
      });
    });
  }
  function coerce(value, type) {
    const raw = String(value).trim();
    if (type === "number" && raw !== "" && Number.isFinite(Number(raw.replace(/,/g, "")))) return Number(raw.replace(/,/g, ""));
    return raw;
  }
  function addRow() {
    if (!state.columns.length) return;
    state.rows.push(Object.fromEntries(state.columns.map((col) => [col.key, ""]))); renderTable(); drawChart();
  }
  function addColumn() {
    const label = prompt("新列名称"); if (!label) return;
    const key = `c${Date.now()}`; state.columns.push({ key, label, type: "number", unit: "" });
    state.rows.forEach((row) => { row[key] = ""; }); renderTable(); populateChartControls(); drawChart();
  }

  function configureChart() {
    const type = ["bar", "line", "candlestick"].includes(state.chart.type) ? state.chart.type : "bar";
    $("#wind-chart-type").value = type; $("#wind-chart-title").value = state.chart.title || "";
    populateChartControls();
  }
  function numericColumns() { return state.columns.filter((col) => col.type === "number" || state.rows.some((row) => Number.isFinite(Number(row[col.key])))); }
  function populateChartControls() {
    const x = $("#wind-x-key"); const currentX = state.chart.xKey || x.value || state.columns[0]?.key || "";
    x.replaceChildren(...state.columns.map((col) => new Option(col.label, col.key))); if (state.columns.some((c) => c.key === currentX)) x.value = currentX;
    const chosen = new Set((state.chart.series || []).map((s) => s.key));
    const box = $("#wind-series"); box.innerHTML = "";
    numericColumns().forEach((col, index) => {
      const label = document.createElement("label"); const input = document.createElement("input"); input.type = "checkbox"; input.value = col.key;
      input.checked = chosen.size ? chosen.has(col.key) : index === 0; input.onchange = drawChart;
      label.append(input, document.createTextNode(col.label)); box.appendChild(label);
    });
  }
  function selectedSeries() {
    const checked = [...$("#wind-series").querySelectorAll("input:checked")].map((el) => el.value);
    return checked.map((key, i) => ({ key, label: state.columns.find((col) => col.key === key)?.label || key, color: COLORS[i % COLORS.length] }));
  }
  function chartSpec() {
    return { type: $("#wind-chart-type").value, title: $("#wind-chart-title").value.trim(), xKey: $("#wind-x-key").value, series: selectedSeries(), showValues: $("#wind-show-values").checked };
  }

  function drawChart() {
    const canvas = $("#wind-chart-canvas"); if (!canvas) return; const ctx = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height, bg = $("#wind-chart-bg").value || "#1677ff";
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const spec = chartSpec();
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = "700 38px Microsoft YaHei, sans-serif";
    if (spec.title) ctx.fillText(spec.title, W / 2, 42);
    if (!state.rows.length || !spec.xKey) { ctx.font = "24px Microsoft YaHei"; ctx.fillStyle = "rgba(255,255,255,.65)"; ctx.fillText("取数或编辑数据后生成图表", W / 2, H / 2); return; }
    if (spec.type === "candlestick") drawCandles(ctx, spec, W, H); else drawCartesian(ctx, spec, W, H);
    drawAnnotations(ctx, W, H);
  }

  function chartRect(W, H) { return { left: 105, right: W - 55, top: 92, bottom: H - 90 }; }
  function valuesFor(spec) { return spec.series.flatMap((series) => state.rows.map((row) => Number(row[series.key])).filter(Number.isFinite)); }
  function drawAxes(ctx, rect, min, max) {
    ctx.strokeStyle = "rgba(255,255,255,.34)"; ctx.lineWidth = 1; ctx.fillStyle = "rgba(255,255,255,.72)"; ctx.font = "18px Microsoft YaHei"; ctx.textAlign = "right";
    for (let i = 0; i <= 5; i++) { const y = rect.bottom - (rect.bottom - rect.top) * i / 5; const value = min + (max - min) * i / 5; ctx.beginPath(); ctx.moveTo(rect.left, y); ctx.lineTo(rect.right, y); ctx.stroke(); ctx.fillText(formatNumber(value), rect.left - 14, y); }
  }
  function drawCartesian(ctx, spec, W, H) {
    const rect = chartRect(W, H), values = valuesFor(spec); if (!values.length) return;
    let min = Math.min(...values, 0), max = Math.max(...values, 0); if (min === max) { min -= 1; max += 1; }
    const yOf = (v) => rect.bottom - (v - min) / (max - min) * (rect.bottom - rect.top); drawAxes(ctx, rect, min, max);
    const n = state.rows.length, groupW = (rect.right - rect.left) / Math.max(1, n), zeroY = yOf(0);
    state.rows.forEach((row, ri) => {
      const center = rect.left + groupW * (ri + .5); const xLabel = String(row[spec.xKey] ?? "");
      ctx.save(); ctx.translate(center, rect.bottom + 17); ctx.rotate(-Math.PI / 7); ctx.fillStyle = "rgba(255,255,255,.82)"; ctx.font = "16px Microsoft YaHei"; ctx.textAlign = "right"; ctx.fillText(xLabel.slice(0, 18), 0, 0); ctx.restore();
      spec.series.forEach((series, si) => {
        const value = Number(row[series.key]); if (!Number.isFinite(value)) return;
        const x = center + (si - (spec.series.length - 1) / 2) * Math.min(34, groupW / Math.max(1, spec.series.length)); const y = yOf(value);
        ctx.strokeStyle = series.color; ctx.fillStyle = series.color; ctx.lineWidth = 4;
        if (spec.type === "bar") { const bw = Math.max(4, Math.min(28, groupW / Math.max(2, spec.series.length + 1))); ctx.fillRect(x - bw / 2, Math.min(y, zeroY), bw, Math.max(1, Math.abs(zeroY - y))); }
        else { if (ri > 0) { const pv = Number(state.rows[ri - 1][series.key]); if (Number.isFinite(pv)) { const px = rect.left + groupW * (ri - .5) + (si - (spec.series.length - 1) / 2) * 8; ctx.beginPath(); ctx.moveTo(px, yOf(pv)); ctx.lineTo(x, y); ctx.stroke(); } } ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); }
        if (spec.showValues) { ctx.fillStyle = "#fff"; ctx.font = "16px Microsoft YaHei"; ctx.textAlign = "center"; ctx.fillText(formatNumber(value), x, y + (value >= 0 ? -16 : 18)); }
      });
    });
    drawLegend(ctx, spec.series, W, H);
  }
  function drawCandles(ctx, spec, W, H) {
    const rect = chartRect(W, H), map = resolveOhlc();
    if (!map.open || !map.high || !map.low || !map.close) { ctx.fillStyle = "#fff"; ctx.font = "22px Microsoft YaHei"; ctx.textAlign = "center"; ctx.fillText("K线图需要开盘、最高、最低、收盘四列", W / 2, H / 2); return; }
    const vals = state.rows.flatMap((row) => [row[map.low], row[map.high]].map(Number).filter(Number.isFinite)); if (!vals.length) return;
    let min = Math.min(...vals), max = Math.max(...vals); if (min === max) { min -= 1; max += 1; } const pad = (max - min) * .05; min -= pad; max += pad;
    const yOf = (v) => rect.bottom - (v - min) / (max - min) * (rect.bottom - rect.top); drawAxes(ctx, rect, min, max);
    const step = (rect.right - rect.left) / Math.max(1, state.rows.length), bodyW = Math.max(3, Math.min(20, step * .55));
    state.rows.forEach((row, i) => { const o=Number(row[map.open]), h=Number(row[map.high]), l=Number(row[map.low]), c=Number(row[map.close]); if (![o,h,l,c].every(Number.isFinite)) return;
      const x=rect.left+step*(i+.5), color=c>=o?"#ec3051":"#55d69e"; ctx.strokeStyle=color; ctx.fillStyle=color; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(x,yOf(h)); ctx.lineTo(x,yOf(l)); ctx.stroke(); ctx.fillRect(x-bodyW/2,Math.min(yOf(o),yOf(c)),bodyW,Math.max(2,Math.abs(yOf(o)-yOf(c))));
      if (i % Math.max(1, Math.ceil(state.rows.length / 10)) === 0) { ctx.fillStyle="rgba(255,255,255,.75)"; ctx.font="15px Microsoft YaHei"; ctx.textAlign="center"; ctx.fillText(String(row[spec.xKey] ?? "").slice(0,10),x,rect.bottom+24); }
    });
  }
  function resolveOhlc() {
    const declared = state.chart.ohlc || {}; const find = (words) => state.columns.find((c) => words.some((w) => c.label.toLowerCase().includes(w)))?.key || "";
    return { open: declared.open || find(["开盘","open"]), high: declared.high || find(["最高","high"]), low: declared.low || find(["最低","low"]), close: declared.close || find(["收盘","close"]) };
  }
  function drawLegend(ctx, series, W, H) { ctx.font="18px Microsoft YaHei"; ctx.textAlign="left"; let x=105; series.forEach((s)=>{ctx.fillStyle=s.color;ctx.fillRect(x,H-38,22,4);ctx.fillStyle="#fff";ctx.fillText(s.label,x+30,H-36);x+=ctx.measureText(s.label).width+72;}); }
  function formatNumber(value) { return Math.abs(value) >= 10000 ? value.toExponential(2) : Number(value.toFixed(4)).toLocaleString("zh-CN"); }

  function addAnnotation() { state.annotations.push({ text: "双击修改标签", x: 50, y: 18, color: "#fef3c2", size: 26 }); renderAnnotations(); drawChart(); }
  function renderAnnotations() {
    const box = $("#wind-label-list"); box.innerHTML = "";
    state.annotations.forEach((a, i) => { const row=document.createElement("div");row.className="wind-label-row";row.innerHTML=`<input class="wl-text" value="${escapeHtml(a.text)}"><label>X<input class="wl-x" type="number" min="0" max="100" value="${a.x}"></label><label>Y<input class="wl-y" type="number" min="0" max="100" value="${a.y}"></label><input class="wl-color" type="color" value="${a.color}"><input class="wl-size" type="number" min="12" max="80" value="${a.size}"><button class="btn btn-line btn-sm">删除</button>`;
      row.querySelector(".wl-text").oninput=e=>{a.text=e.target.value;drawChart();}; row.querySelector(".wl-x").oninput=e=>{a.x=Number(e.target.value);drawChart();}; row.querySelector(".wl-y").oninput=e=>{a.y=Number(e.target.value);drawChart();}; row.querySelector(".wl-color").oninput=e=>{a.color=e.target.value;drawChart();}; row.querySelector(".wl-size").oninput=e=>{a.size=Number(e.target.value);drawChart();}; row.querySelector("button").onclick=()=>{state.annotations.splice(i,1);renderAnnotations();drawChart();}; box.appendChild(row); });
  }
  function drawAnnotations(ctx, W, H) { state.annotations.forEach((a)=>{ctx.save();ctx.fillStyle=a.color;ctx.font=`700 ${a.size}px Microsoft YaHei`;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(a.text,W*a.x/100,H*a.y/100);ctx.restore();}); }
  function escapeHtml(value) { return String(value).replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

  function downloadChart() { drawChart(); const a=document.createElement("a");a.href=$("#wind-chart-canvas").toDataURL("image/png");a.download=`wind-chart-${Date.now()}.png`;a.click(); }
  function exportCsv() { if(!state.columns.length)return; const esc=(v)=>`"${String(v??"").replace(/"/g,'""')}"`; const lines=[state.columns.map(c=>esc(c.label)).join(","),...state.rows.map(r=>state.columns.map(c=>esc(r[c.key])).join(","))]; const blob=new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`wind-data-${Date.now()}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000); }

  function fillForm() {
    const cfg = config();
    $("#wind-ai-base").value = cfg.aiBaseUrl; $("#wind-ai-key").value = cfg.aiApiKey; $("#wind-api-key").value = cfg.windApiKey;
    if (cfg.aiModel) { state.models = [cfg.aiModel]; renderModels(); $("#wind-ai-model").value = cfg.aiModel; }
    refreshBadge();
  }

  function init() {
    fillForm(); drawChart();
    window.addEventListener("ai-config-changed", () => { fillForm(); });
    $("#wind-save-config").onclick=saveConfig; $("#wind-refresh-models").onclick=refreshModels; $("#wind-model-search").oninput=renderModels; $("#wind-test").onclick=testWind; $("#wind-run").onclick=runQuery;
    $("#wind-toggle-ai-key").onclick=()=>{$("#wind-ai-key").type=$("#wind-ai-key").type==="password"?"text":"password";}; $("#wind-toggle-data-key").onclick=()=>{$("#wind-api-key").type=$("#wind-api-key").type==="password"?"text":"password";};
    $("#wind-add-row").onclick=addRow; $("#wind-add-col").onclick=addColumn; $("#wind-export-csv").onclick=exportCsv; $("#wind-add-label").onclick=addAnnotation; $("#wind-download-chart").onclick=downloadChart;
    ["#wind-chart-type","#wind-chart-title","#wind-x-key","#wind-show-values","#wind-chart-bg"].forEach((id)=>$(id).addEventListener(id.includes("title")?"input":"change",drawChart));
  }
  return { init };
})();

window.addEventListener("DOMContentLoaded", () => WindWorkbench.init());
