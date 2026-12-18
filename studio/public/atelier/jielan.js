// app.js — 主应用逻辑

(() => {
  const $ = (s) => document.querySelector(s);

  // ---------- 金融数据蓝底图规范：准确图表 + 案例级视觉设计 ----------
  const STYLE_PROMPT = `
TASK: Create one quiet, minimal Chinese financial-data infographic in the visual language of an institutional asset-management report. Accuracy, hierarchy and restraint are the design. Never turn it into a promotional poster or decorative dashboard.

REFERENCE PRIORITY — ABSOLUTE ART DIRECTION
- If reference images are supplied, their visual grammar overrides every generic layout suggestion below, except data accuracy, one-title-only, exact solid background and the empty source zone.
- Match the reference's chart-to-canvas ratio, title position, whitespace, palette size, bar/line styling, label density and EXACT decoration count.
- Absence is a constraint: if the reference has no card, frame, ribbon, arrow, banner, sparkle or callout, do not invent one. Never add a new type of decorative element that is absent from the reference.
- A minimal reference must produce a minimal result. Do not “improve” it by adding poster effects. Use only the user's current text and data; never copy reference wording, values, dates or logos.

CANVAS AND BACKGROUND
- Fill the complete native 16:9 output at the requested 1K/2K/4K resolution. Do not draw an inset canvas, white matte, border or simulated 750×460 frame.
- The complete base background is one uniform solid #1677ff. No background gradient, light/dark patches, vignette, texture, checkerboard, paper, frame, glow or scenery.
- The chart sits directly on the blue canvas. Do not place it inside a rounded dashboard panel or darker-blue container.

TEXT HIERARCHY — CRITICAL
- Treat the first non-empty line of the user copy as the ONE AND ONLY primary title.
- Render that primary title exactly once and horizontally centered on the full canvas. Its vertical position must follow the reference; for the supplied minimalist chart style it may sit centered below the chart and above the empty source zone.
- Keep balanced left and right margins. Never shift the title aside to make room for decoration.
- Never repeat, paraphrase, split, echo or restate it in a side card, speech bubble, badge, footer or chart panel.
- Do not create a second headline, conclusion banner or summary strip.
- Preserve every supplied Chinese chart label, name, number, sign, decimal and unit exactly. Never invent wording, data, dates, conclusions or risk disclosures.
- Do NOT render data-source, statistics-period, disclaimer or risk-warning lines. Those lines will be added later as manual text boxes.
- Typography is plain PingFang SC / Microsoft YaHei / Alibaba PuHuiTi. Title white and bold; labels white or pale blue. No outlined, embossed, glowing, metallic or display lettering.

CHART LOGIC — NON-NEGOTIABLE
- Choose one primary chart form that fits the data; do not combine unrelated chart types.
- For signed values, show a visible zero baseline and use a shared scale.
- Vertical bars: positive values extend upward from zero; negative values extend downward from zero.
- Horizontal bars: positive values extend right from zero; negative values extend left from zero.
- Bar length/height must be proportional to the absolute numeric magnitude. A larger absolute value must never have a shorter bar on the same scale.
- Keep the printed plus/minus sign and percentage/unit exactly consistent with the bar direction.
- Line charts must follow chronological x-axis order; every legend color must match its line; highlighted periods must correspond to the correct interval.
- Comparison graphics must align comparable values on the same row/axis and use consistent units.

VISUAL STYLE — REFINED MINIMALISM
- The chart itself is the main visual, but the finished image must feel art-directed rather than merely functional. Beauty comes from optical spacing, consistent bar widths, disciplined typography, balanced margins, aligned labels and a small coherent accent system.
- Use clean geometry, ample breathing room, thin axes, very faint dotted grid lines and precise alignment. Keep the title substantial but not oversized; its height should remain below about 8% of the canvas.
- Default palette is only three foreground colors: #fdfdfd near-white, #82b0fd pale blue and #fef3c2 warm cream. For signed data only, #febcba muted salmon may replace one ordinary series color for negatives. Never exceed four foreground colors including text.
- Highlight exactly one key/winning series with warm cream. All ordinary series remain pale blue. Use muted salmon only for true negative/risk values. Never use saturated metallic gold, orange, bright red, purple, green or black.
- Prefer solid flat fills. At most an extremely subtle two-tone transition inside a bar is allowed when the reference contains it. No glossy highlight, glow, shadow, bevel, metallic effect or strong gradient.
- MICRO-DECORATION SYSTEM — REQUIRED BUT RESTRAINED: use two or three coordinated accent motifs in total, all in warm cream or pale blue. They must look like one visual system, not separate clip-art objects.
- Motif 1: one small flat semantic icon beside the genuinely highlighted series; it may include two or three micro sparkles as part of the same motif.
- Motif 2: one elegant title accent — a short warm-cream hairline/underline with a tiny terminal dot or diamond. Keep it below 16% of canvas width.
- Optional motif 3: one tiny structural accent tied to the chart, such as a short cream cap above the winning bar, a small bracket beside the legend, or a cluster of two or three pale dots in nearby negative space. Choose only one.
- The semantic icon may be one thumbs-up, crown or trophy. Every motif must stay small, flat and secondary to the data.
- FORBIDDEN: sweeping arrows, gold ribbons, large sparkles, starbursts, multiple semantic icons, bottom summary banners, conclusion cards, metric capsules, speech bubbles, large rounded containers, decorative borders, corner ornaments and repeated dividers.
- Main chart should occupy about 70–78% of usable space. Title and legend together use about 14–20%. All decoration combined stays below 6%. Keep the bottom 14% empty for manual source text.

COMPOSITION ARCHETYPES — CHOOSE ONE THAT FITS THE DATA
- Category comparison: one conventional shared-axis bar chart. Highlight the key series in warm cream, keep ordinary series pale blue, and use muted salmon only for negative values. No summary banner or decorative arrow.
- Time series: two or three thin clean lines in cream/white/pale blue, a compact legend and direct labels. Add interval bands only when they encode real periods and the reference uses them.
- Risk/return comparison: balanced mirrored bars with plain labels and, at most, one tiny winner icon.
- Two-number comparison: simple aligned numbers and bars; use cards only when the reference explicitly contains cards.

OUTPUT CHECK
- One title only. One coherent chart only. Exact data. Correct sign direction. Clear labels. Flat blue background. No major decoration absent from the reference; only the permitted coordinated micro-decoration system may be added. No duplicate message, watermark or gibberish.
`.trim();

  const REFERENCE_STYLE_RULE = `
REFERENCE IMAGE USAGE:
- These are STYLE REFERENCES ONLY. Reproduce their restraint, chart proportion, title placement, whitespace, limited palette and decoration count.
- Completely ignore every visible word, title, label, number, date, logo and factual message in these style-reference images. They must never become generated content.
- Keep the current user's typed content and the separately identified content-reference images authoritative. Do not copy any wording or values from style references.
- Do not combine multiple references into a collage. Choose the reference whose chart type best matches the current data.
- Never add a card, arrow, ribbon, banner, frame or extra semantic icon if the chosen reference does not contain it. Beyond the reference, add only the coordinated micro-decoration system: one title hairline and, optionally, one tiny chart-linked accent.
`.trim();

  function contentReferenceRule(styleCount, contentCount) {
    const styleRouting = styleCount > 0
      ? `- Images 1–${styleCount}: STYLE REFERENCES ONLY. Learn only their visual style, composition, spacing, chart styling, palette and decoration density. Ignore and never reuse any visible title, wording, number, label, date, logo or factual content from them.`
      : "- No style-reference images were supplied. Do not treat any content-reference image as a style template.";
    return `
MANDATORY REFERENCE ROUTING — DO NOT MIX THE TWO GROUPS:
${styleRouting}
- Images ${styleCount + 1}–${styleCount + contentCount}: CONTENT REFERENCES. You MUST visually read these ${contentCount} image(s), learn their actual content, and use the relevant visible information to generate the new infographic.
- From the content-reference images, extract and preserve relevant titles, labels, names, numbers, units, dates and plus/minus signs exactly. Their visible content is real input, not merely a visual hint.
- The generated chart/infographic must reflect the relevant facts found in the content-reference images together with the user's typed request. Do not ignore these images and do not substitute invented content.
- Do not invent missing facts and do not silently replace the user's typed content. When typed content and a content reference overlap, preserve the exact supplied wording and numeric values.
- Content-reference images are not visual-style templates. Do not learn or copy their background, layout, decoration, logo or watermark unless the same image was separately supplied in the style-reference group.
`.trim();
  }

  // 底部留白完全依靠图像模型生成；网页只做背景校色，不铺底部色块。
  const BOTTOM_SPACE_RULE = `
OPTIONAL RESERVED BOTTOM ZONE:
- Leave the bottom 25% completely empty, uniform solid #1677ff.
- Put all title, chart, labels and notes above the 75% boundary.
- No object, text, line, shadow, glow, gradient or decoration may enter the reserved zone.
`.trim();

  const SOURCE_ZONE_RULE = `
MANDATORY MANUAL SOURCE-TEXT ZONE:
- Reserve the bottom 14% of the canvas as completely empty, uniform solid #1677ff.
- Never render data-source text, statistics-period text, disclaimer text, risk-warning text, footnotes, chart marks, borders, icons or decoration in this strip.
- If the user copy contains lines beginning with or referring to 数据来源, 来源, 统计区间, 数据截至, WIND/Wind, 风险提示, 免责声明 or 投资须谨慎, omit those lines from the generated image. The user will add them later with manual text boxes.
- Keep all generated title, chart, labels and values above the 86% canvas-height boundary.
`.trim();

  // 不可覆盖输出契约：无论提示词来自 AI 规划还是直接拼接，最后都追加。
  const OUTPUT_CONTRACT = `
NON-OVERRIDABLE OUTPUT CONTRACT (FINAL CHECK):
- Return a complete opaque PNG with a uniform solid #1677ff background across the whole canvas.
- Render the primary title exactly once. Never repeat or paraphrase it anywhere else.
- Horizontally center that one primary title on the full canvas with balanced left/right margins. A non-centered title fails the task.
- Render supplied Chinese text and numbers clearly; never invent text or data.
- Do not render data-source, statistics-period, disclaimer or risk-warning text. Keep the bottom 14% completely empty solid #1677ff for manual text boxes.
- Validate every signed chart value before output: positive and negative marks must extend in opposite directions from a common zero baseline, and lengths must be proportional to absolute values.
- Style-reference images are for visual learning only; never copy their wording, values, dates, logos or content. Content-reference images are factual inputs and must be read according to the separately appended content-reference rules.
- Use at most three foreground colors by default, or four only when muted salmon is needed for actual negative values.
- Forbid sweeping arrows, ribbons, large sparkles, glossy gold, summary banners, conclusion cards, metric capsules, speech bubbles, dashboard containers, frames, shadows, glow, bevel and strong gradients.
- After generation the website unifies every near-background-blue pixel across the whole image (outer background AND interior blue fills/capsules) to exact #1677ff. White, cream, pale blue and salmon subject pixels stay unchanged, so keep all subject colors far from the background blue.
`.trim();

  // ---------- AI 规划系统提示词：把用户输入规划成结构化中文绘图提示词 ----------
  const PROMPT_PLANNER_SYSTEM = `你是“蓝底工坊”的金融信息图策划师。把用户输入规划成一条可直接交给图像模型的中文绘图提示词。只输出提示词正文，不解释、不加前言、不使用 Markdown 代码块。

【先选框架：必须从以下框架中选最匹配的一种，不得默认总用柱状图或逻辑链】
1. 基准柱状图：3–8个同口径对象做高低、正负、排名比较；正负数据必须围绕0轴反向。
2. 趋势折线图：同一指标含4个以上连续时间点，重点展示趋势、拐点或阶段变化。
3. 双翼证据图：一个核心结论由左右两组证据支撑，例如“中证500”居中，“有色/医药”分列两侧，明确写出两侧与核心的归属、权重或贡献关系；不画因果箭头。
4. 核心数字图：只有1个主数字和1–3个辅助数字；主数字居中放大，辅助指标沿下方或两侧排列，不强行造图表。
5. 开放矩阵图：4–6个并列行业、特点、优势或场景，没有先后因果；使用2×2或2×3开放分区、短标题和极简图标，以细线分隔，禁止卡片堆叠。
6. 双边对照图：两类对象、两个维度或“风险/收益”“过去/现在”对照；采用左右镜像条、哑铃图或上下对照，视觉权重平衡。
7. 阶段时间轴：内容有明确日期、阶段或演进顺序；使用一条细时间轴与3–5个节点，不得改写日期和顺序。
8. 构成占比图：强调行业权重、资产组成、贡献结构；使用准确的横向比例条，类别少于等于5时可用单个环形图，所有比例严格对应原值。
9. 逻辑链图：仅当原文确实存在“原因→变化→结果”的连续因果时使用；3步以内，每步不超过8字。
10. 结论＋证据带：标题本身已是明确结论，正文只有2–4条简短事实；上半部突出结论，下半部用一条横向证据带陈列事实，适合轻量内容。

【选型规则】
- 先识别用户真正想说明的结论，再判断数据关系；“有数字”不等于必须画图表。
- 同一主题的行业表现与指数权重，用“双翼证据图”或“构成占比图”，必须明确行业与指数的关系，不能画成互不相干的信息块。
- 并列特点用开放矩阵；两方对照用双边对照；单一结论配少量事实用结论＋证据带。
- 只有真实连续因果才能用逻辑链。没有因果时禁止为了版式硬造箭头和递进关系。
- 一张图只用一个主框架；可加入一条极简辅助数据带，但不得把多个框架塞成复杂仪表盘。

【固定画面标准】
生成一张16:9横版蓝底金融信息图，完整画布背景固定为纯色 #1677ff。风格简洁、专业、精致、低饱和，适合互联网用户手机端查阅和理财小白快速理解。
顶部居中主标题，只出现一次。优先直接使用用户给出的标题；需要提炼时一般不超过28字，不改变原意。
中部按所选框架排版，核心结论一眼可见，文字少而大，留白充足。画面文字只保留标题、必要的小标题、短标签、名称、单位和数据值。
重点对象使用暖米黄色 #fef3c2；普通对象使用近白色 #fdfdfd 或浅蓝色 #82b0fd；真实负值可使用浅珊瑚色 #febcba。前景色默认不超过4种。
只添加1个与结论有关的小皇冠或极简语义图标，再配少量星点、短线或细分隔线。装饰只服务视觉重心，不得抢信息。
禁止大箭头、大面积金色、强渐变、发光、阴影、立体效果、复杂图标、装饰性卡片墙、重复标题、总结横幅和花哨配色。
底部14%保持完全空白的纯蓝色 #1677ff，用于后续手动添加数据来源；不得生成文字、虚线、图标或装饰。

【数据与文字规则】
- 用户提供的名称、数值、日期、单位、正负号必须逐项照抄；禁止四舍五入、改符号、增删系列或发明数据。
- 柱状图柱长、折线点位、比例条长度必须严格符合数据比例；正负混合必须有清晰0轴。
- 用户给出的“数据来源、统计区间、风险提示、免责声明”不写入画面，只保留底部空白。
- 参考图只学习构图、配色、留白和装饰密度，严禁复制其中的文字、数值、日期、Logo和内容。
- 内容参考图是事实来源：读取与任务有关的标题、标签、数字和单位，但不学习其视觉风格，也不得猜测模糊内容。
- 风格覆盖非空时，在提示词最后追加“风格要求：用户原文”，但不得覆盖固定蓝底、数据准确、标题唯一和底部留白规则。

【输出要求】
输出一条完整、具体的绘图提示词，必须明确写出：
- 选择的框架名称及选择理由（一句话，供图像模型理解排版，不是画面文字）；
- 唯一标题；
- 各区域的相对位置、信息层级和全部需显示内容；
- 数据关系及准确绘制规则；
- 配色、装饰上限、禁止项和底部14%空白。
不要输出“模板A/模板B”等内部编号，不要给用户多个候选方案。`;

  // ---------- 状态 ----------
  const state = {
    refs: [],           // 风格参考图 [{ file, dataUrl }]
    contentRefs: [],    // 内容参考图 [{ file, dataUrl, uploadedUrl? }]
    lastRaw: null,      // 最近一次生成的原始图 blob(用于"重新处理")
    lastMeta: null,
    busy: false,
  };

  const QUALITY_LABELS = { low: "低", medium: "中", high: "高" };
  const RESOLUTION_LABELS = { "1k": "1K", "2k": "2K", "4k": "4K" };

  function formatUsd(value) {
    if (value === null || value === undefined) return "—";
    return `$${Number(value).toFixed(5).replace(/0+$/, "").replace(/\.$/, "")}`;
  }

  function updateCreditEstimate() {
    const card = $("#credit-estimate");
    if (!card) return;
    const model = Api.getConfig().imageModel;
    const resolution = $("#sel-resolution").value;
    const quality = $("#sel-quality").value;
    const selected = Api.estimateToapisCredits(model, resolution, quality);
    const pricing = Api.getToapisPricing(model);

    if (!pricing) {
      card.innerHTML = `<div class="credit-current"><span>本次预计积分</span><strong>暂无公开价</strong></div>
        <p>当前模型：${escapeHtml(model)}。ToAPIs 文档没有该模型的公开积分表，实际扣费以账户任务记录为准。</p>`;
      return;
    }

    const rows = ["low", "medium", "high"].map((q) => {
      const cells = ["1k", "2k", "4k"].map((r) => {
        const estimate = Api.estimateToapisCredits(model, r, q);
        const active = q === quality && r === resolution ? " is-active" : "";
        const value = estimate.credits === null ? "—" : `${estimate.credits} 积分`;
        const usd = estimate.usd === null ? "" : `<small>${formatUsd(estimate.usd)}</small>`;
        return `<td class="${active.trim()}"><b>${value}</b>${usd}</td>`;
      }).join("");
      return `<tr><th>${QUALITY_LABELS[q]}</th>${cells}</tr>`;
    }).join("");
    const currentCredits = selected.credits === null ? "未公开" : `${selected.credits} 积分/张`;
    card.innerHTML = `<div class="credit-current"><span>本次预计积分 · ${escapeHtml(model)}</span><strong>${currentCredits}</strong></div>
      <table class="credit-matrix"><thead><tr><th>画质</th><th>1K</th><th>2K</th><th>4K</th></tr></thead><tbody>${rows}</tbody></table>
      <p>${escapeHtml(pricing.note)} 价格快照：${pricing.asOf}；最终以 ToAPIs 账户实时扣费为准。</p>`;
  }

  // ---------- Toast ----------
  function toast(msg, type = "") {
    if (window.UI && UI.toast) return UI.toast(msg, { type });
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    $("#toast-box").appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  // ---------- 顶栏连接状态 ----------
  function refreshConnBadge() {
    const cfg = Api.getConfig();
    const b = $("#conn-badge");
    if (b) {
      if (cfg.baseUrl && cfg.apiKey) {
        const planner = Api.isTextReady() ? ` · 文本：${Api.getTextConfig().textModel}` : "";
        b.textContent = `${cfg.imageModel || "已连接"}`;
        b.className = "badge badge-on";
        b.title = `${cfg.baseUrl} · 图像：${cfg.imageModel}${planner}`;
      } else {
        b.textContent = "未连接";
        b.className = "badge badge-off";
      }
    }
    const pb = $("#pipeline-badge");
    if (pb) {
      pb.textContent = "蓝底校色 · #1677ff";
      pb.title = "生成后把全图近蓝像素（外部背景 + 内部蓝色块）统一为精确 #1677ff；不缩放、不抠图，主体像素保持原样";
    }
  }

  // ---------- 设置入口：统一使用工作台顶栏「AI 配置」，此处不再单独填写 ----------
  function openSettings() {
    if (window.AISettings && typeof window.AISettings.open === "function") {
      window.AISettings.open();
      return;
    }
    toast("AI 配置暂不可用，请刷新页面后重试", "error");
  }

  // ---------- 风格参考图 / 内容参考图 ----------
  function renderRefCollection(items, thumbsSelector, emptySelector, altText, afterRemove) {
    const box = $(thumbsSelector);
    box.innerHTML = "";
    $(emptySelector).style.display = items.length ? "none" : "flex";
    items.forEach((r, i) => {
      const d = document.createElement("div");
      d.className = "ref-thumb";
      const image = document.createElement("img");
      image.src = r.dataUrl;
      image.alt = r.file?.name || altText;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "rm";
      remove.title = "移除";
      remove.textContent = "×";
      remove.onclick = (event) => {
        event.stopPropagation();
        const [removed] = items.splice(i, 1);
        if (removed?.objectUrl) URL.revokeObjectURL(removed.dataUrl);
        afterRemove();
      };
      d.append(image, remove);
      box.appendChild(d);
    });
  }

  function renderRefs() {
    renderRefCollection(state.refs, "#ref-thumbs", "#ref-empty", "风格参考图", renderRefs);
  }

  function renderContentRefs() {
    renderRefCollection(state.contentRefs, "#content-ref-thumbs", "#content-ref-empty", "内容参考图", renderContentRefs);
  }

  async function addFilesToCollection(files, items, render, label) {
    const imgs = [...files].filter((f) => f.type.startsWith("image/"));
    const slots = Math.max(0, 4 - items.length);
    if (!slots) {
      toast(`${label}最多 4 张，请先移除一张`, "error");
      return;
    }
    const selected = imgs.slice(0, slots);
    if (imgs.length > slots) toast(`${label}最多 4 张，已忽略 ${imgs.length - slots} 张`, "error");
    const loaded = await Promise.all(selected.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (event) => resolve({ file, dataUrl: event.target.result });
      reader.onerror = () => reject(reader.error || new Error(`无法读取 ${file.name}`));
      reader.readAsDataURL(file);
    })));
    items.push(...loaded.slice(0, Math.max(0, 4 - items.length)));
    render();
  }

  async function addRefFiles(files) {
    return addFilesToCollection(files, state.refs, renderRefs, "风格参考图");
  }

  async function addContentRefFiles(files) {
    return addFilesToCollection(files, state.contentRefs, renderContentRefs, "内容参考图");
  }

  async function addLibraryReference(record) {
    if (state.refs.some((reference) => reference.libraryId === record.id)) {
      toast("这张图片已经在生图参考图中", "error");
    } else if (state.refs.length >= 4) {
      toast("生图参考图最多 4 张，请先移除一张", "error");
    } else {
      const file = ReferenceLibrary.toFile(record);
      const dataUrl = URL.createObjectURL(record.blob);
      state.refs.push({
        file,
        dataUrl,
        libraryId: record.id,
        objectUrl: true,
      });
      renderRefs();
      toast(`已加入生图参考图（${state.refs.length}/4）`, "ok");
    }

    window.WorkspaceSwitcher?.activate("generate");
    const drop = $("#ref-drop");
    drop.scrollIntoView({ behavior: "smooth", block: "center" });
    drop.focus({ preventScroll: true });
    drop.classList.add("just-added");
    setTimeout(() => drop.classList.remove("just-added"), 1200);
  }

  // ---------- 生成入口：已配置文本模型 → AI 规划 → 确认 → 绘图；未配置 → 直接拼接生成 ----------
  async function generate() {
    if (state.busy) return;
    const cfg = Api.getConfig();
    if (!cfg.baseUrl || !cfg.apiKey) { openSettings(); toast("请先在顶栏「AI 配置」里填写 Base URL 与 Key", "error"); return; }
    const content = $("#inp-content").value.trim();
    if (!content) { toast("请输入内容描述", "error"); $("#inp-content").focus(); return; }

    state.pendingContent = content;

    if (Api.isTextReady()) {
      await planPrompt(content);
    } else {
      await executeGeneration(buildDirectPrompt(content));
    }
  }

  // 未启用 AI 规划时的兜底拼接路径（原直接生成流程）
  function buildDirectPrompt(content) {
    const styleOverride = $("#inp-style").value.trim();
    let prompt = `User-provided Chinese copy and data (render chart content accurately; omit source/risk-note lines as instructed):\n${content}\n\n${STYLE_PROMPT}\n\n${SOURCE_ZONE_RULE}`;
    if (state.refs.length > 0) prompt += `\n\n${REFERENCE_STYLE_RULE}`;
    if (state.contentRefs.length > 0) prompt += `\n\n${contentReferenceRule(state.refs.length, state.contentRefs.length)}`;
    if ($("#chk-bottom-space").checked) prompt += `\n\n${BOTTOM_SPACE_RULE}`;
    if (styleOverride) prompt += `\n\nSTYLE OVERRIDES:\n${styleOverride}`;
    prompt += `\n\n${OUTPUT_CONTRACT}`;
    return prompt;
  }

  // 确认后给图像模型的最终提示词 = AI 中文提示词(可编辑) + 参考图规则 + 底部留白 + 不可覆盖契约
  function buildReviewedPrompt(draft) {
    let prompt = draft;
    if (state.refs.length > 0) prompt += `\n\n${REFERENCE_STYLE_RULE}`;
    if (state.contentRefs.length > 0) prompt += `\n\n${contentReferenceRule(state.refs.length, state.contentRefs.length)}`;
    if ($("#chk-bottom-space").checked) prompt += `\n\n${BOTTOM_SPACE_RULE}`;
    prompt += `\n\n${OUTPUT_CONTRACT}`;
    return prompt;
  }

  // ---------- AI 规划提示词 ----------
  async function planPrompt(content) {
    const styleOverride = $("#inp-style").value.trim();
    const hasRefs = state.refs.length > 0;
    const reserveBottom = $("#chk-bottom-space").checked;
    const hasContentRefs = state.contentRefs.length > 0;

    const userMsg = [
      "【用户输入的原始内容】",
      content,
      "",
      `【风格覆盖】${styleOverride || "无"}`,
      `【风格参考图】${hasRefs ? `${state.refs.length} 张（仅学习风格，严禁复制内容）` : "无"}`,
      `【内容参考图】${hasContentRefs ? `${state.contentRefs.length} 张（必须读取其中可见文字、标签和数据）` : "无"}`,
      `【底部选项】${reserveBottom ? "用户勾选了底部额外留空" : "常规（模板默认底部14%留白已足够）"}`,
    ].join("\n");

    setStatus("AI 正在规划绘图提示词…", false);
    const btn = $("#btn-generate");
    btn.disabled = true;
    try {
      let contentUrls = [];
      if (hasContentRefs) {
        setStatus(`正在上传内容参考图 0/${state.contentRefs.length}…`, false);
        for (let i = 0; i < state.contentRefs.length; i++) {
          const ref = state.contentRefs[i];
          contentUrls.push(await Api.uploadImage(ref.file, i));
          setStatus(`正在上传内容参考图 ${i + 1}/${state.contentRefs.length}…`, false);
        }
        setStatus("文本模型正在读取内容参考图并规划提示词…", false);
      }
      const userContent = hasContentRefs ? [
        { type: "text", text: `${userMsg}\n\n请逐张读取随附内容参考图中的可见信息，把与用户任务有关的标题、标签、名称、数字、单位和正负号纳入提示词；不得猜测。内容参考图只作为事实来源，不作为风格来源。` },
        ...contentUrls.map((url) => ({ type: "image_url", image_url: { url } })),
      ] : userMsg;
      const draft = await Api.chat({
        messages: [
          { role: "system", content: PROMPT_PLANNER_SYSTEM },
          { role: "user", content: userContent },
        ],
      });
      setStatus("");
      const cleaned = String(draft).trim()
        .replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/, "");
      if (!cleaned) throw new Error("文本模型返回了空内容");
      showPromptReview(cleaned);
    } catch (e) {
      const detail = hasContentRefs
        ? `${e.message}。内容参考图需要选择支持图片理解的文本模型，并确保图片上传 URL 可被该模型访问。`
        : e.message;
      setStatus(detail, true);
      toast(`AI 规划失败：${detail}`, "error");
    } finally {
      btn.disabled = false;
    }
  }

  function showPromptReview(draft) {
    const textCfg = Api.getTextConfig();
    $("#prompt-review-model").textContent = textCfg.textModel;
    $("#prompt-review-text").value = draft;
    $("#modal-prompt-review").hidden = false;
    $("#prompt-review-text").focus();
  }

  async function confirmPromptReview() {
    const draft = $("#prompt-review-text").value.trim();
    if (!draft) { toast("提示词内容为空", "error"); return; }
    $("#modal-prompt-review").hidden = true;
    await executeGeneration(buildReviewedPrompt(draft));
  }

  // ---------- 图像生成 + 校色管线 ----------
  async function executeGeneration(prompt) {
    const quality = $("#sel-quality").value;
    const resolution = $("#sel-resolution").value;
    const content = state.pendingContent || $("#inp-content").value.trim();

    state.busy = true;
    const btn = $("#btn-generate");
    btn.disabled = true;
    setStatus("提交生成任务…", false);
    $("#result-empty").hidden = true;
    $("#raw-result").hidden = true;
    $("#result-actions").hidden = true;
    showLoading("正在生成…");

    const ctrl = new AbortController();

    try {
      let r;
      const allRefs = [...state.refs, ...state.contentRefs];
      if (allRefs.length > 0) {
        setStatus("上传参考图并生成…", false);
        r = await Api.edit({
          prompt,
          images: allRefs.map((x) => x.file),
          size: Api.OUTPUT_SIZE,
          quality,
          resolution,
          signal: ctrl.signal,
          onProgress: (t, p) => setProgress(p ?? 0, t),
        });
      } else {
        r = await Api.generate({
          prompt,
          size: Api.OUTPUT_SIZE,
          quality,
          resolution,
          signal: ctrl.signal,
          onProgress: (t, p) => setProgress(p ?? 0, t),
        });
      }

      const rawBlob = r.imageBlob;
      setProgress(96, "背景校色到精确 #1677ff…");
      const processed = await Imaging.processExactBlue(rawBlob, {
        onStage: (text) => setProgress(97, text),
      });
      const finalBlob = await Imaging.canvasToBlob(processed.canvas);
      const url = URL.createObjectURL(finalBlob);
      const width = processed.canvas.width, height = processed.canvas.height;

      const cfg = Api.getConfig();
      const planner = Api.isTextReady() ? `${Api.getTextConfig().textModel} 规划 · ` : "";
      const pipelineUsed = `${planner}${cfg.imageModel} · 蓝底校色 #1677ff`;
      $("#raw-result-img").src = url;
      $("#raw-result").hidden = false;
      const calib = processed.info ? `检测 ${processed.info.detected} → ` : "";
      $("#raw-result-meta").textContent = `${calib}#1677ff · ${width}×${height} · PNG`;

      hideLoading();
      $("#result-actions").hidden = false;
      setStatus("");
      if (processed.info) toast(`背景 ${processed.info.detected} 已校准为 #1677ff`, "ok");

      state.lastRaw = rawBlob;
      state.lastMeta = { rawBlob: finalBlob, url, pipelineUsed, content, width, height, ts: Date.now() };

      if (window.AssetBridge) {
        window.AssetBridge.confirmBlob(finalBlob, {
          source: "jielan",
          origin: "generated",
          date: new Date().toISOString().slice(0, 10),
          product: "未分类",
          position: "蓝底生成",
          name: "蓝底生成",
        }).catch(() => {});
      }
    } catch (e) {
      if (e.name === "AbortError") {
        setStatus("已取消", false);
      } else {
        setStatus(e.message, true);
        toast(e.message, "error");
      }
      hideLoading();
      if (!state.lastMeta) $("#result-empty").hidden = false;
    } finally {
      state.busy = false;
      btn.disabled = false;
    }
  }

  function setStatus(msg, isErr) {
    const bar = $("#status-bar");
    if (!msg) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.textContent = msg;
    bar.className = `status-bar${isErr ? " error" : ""}`;
  }

  function setProgress(p, text) {
    const fill = $("#progress-fill");
    if (fill) fill.style.width = `${Math.min(100, Math.max(0, p))}%`;
    if (text) {
      const lt = $("#loading-text");
      if (lt) lt.textContent = text;
    }
  }

  // ---------- 等待画面 ----------
  function showLoading(text) {
    $("#result-loading").hidden = false;
    const fb = document.querySelector("#result-loading .result-loading-fallback");
    if (fb) fb.hidden = false;
    setProgress(0, text || "正在生成…");
  }

  function hideLoading() {
    $("#result-loading").hidden = true;
  }

  // ---------- 成稿下载：使用校色后的 Blob URL ----------
  function download() {
    if (!state.lastMeta?.url) return;
    const a = document.createElement("a");
    a.href = state.lastMeta.url;
    const mime = state.lastMeta.rawBlob?.type || "image/png";
    const ext = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
    a.download = `blue-bg-1677ff-${new Date(state.lastMeta.ts).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${ext}`;
    a.click();
  }

  // ---------- 工具 ----------
  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---------- 事件绑定 ----------
  function bind() {
    $("#btn-settings").onclick = openSettings;
    window.addEventListener("ai-config-changed", () => {
      refreshConnBadge();
      updateCreditEstimate();
    });

    // AI 提示词确认弹窗
    $("#btn-close-prompt-review").onclick = () => { $("#modal-prompt-review").hidden = true; };
    $("#modal-prompt-review").addEventListener("click", (e) => {
      if (e.target === $("#modal-prompt-review")) $("#modal-prompt-review").hidden = true;
    });
    $("#btn-confirm-prompt").onclick = () => confirmPromptReview().catch((e) => toast(e.message, "error"));
    $("#btn-replan-prompt").onclick = () => {
      $("#modal-prompt-review").hidden = true;
      if (state.pendingContent) planPrompt(state.pendingContent);
    };

    $("#btn-generate").onclick = generate;
    $("#sel-quality").onchange = updateCreditEstimate;
    $("#sel-resolution").onchange = updateCreditEstimate;
    $("#btn-download").onclick = download;

    // 参考图
    $("#ref-drop").onclick = () => $("#inp-refs").click();
    $("#inp-refs").onchange = (e) => {
      addRefFiles(e.target.files).catch((error) => toast(error.message, "error"));
      e.target.value = "";
    };
    const drop = $("#ref-drop");
    drop.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        $("#inp-refs").click();
      }
    });
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("dragover"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("dragover"));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      drop.classList.remove("dragover");
      addRefFiles(e.dataTransfer.files).catch((error) => toast(error.message, "error"));
    });

    // 内容参考图：文本模型读取内容，同时作为图像模型参考输入。
    const contentDrop = $("#content-ref-drop");
    contentDrop.onclick = () => $("#inp-content-refs").click();
    $("#inp-content-refs").onchange = (e) => {
      addContentRefFiles(e.target.files).catch((error) => toast(error.message, "error"));
      e.target.value = "";
    };
    contentDrop.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        $("#inp-content-refs").click();
      }
    });
    contentDrop.addEventListener("dragover", (e) => { e.preventDefault(); contentDrop.classList.add("dragover"); });
    contentDrop.addEventListener("dragleave", () => contentDrop.classList.remove("dragover"));
    contentDrop.addEventListener("drop", (e) => {
      e.preventDefault();
      contentDrop.classList.remove("dragover");
      addContentRefFiles(e.dataTransfer.files).catch((error) => toast(error.message, "error"));
    });

    // 快捷风格
    $("#quick-styles").addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (!chip) return;
      const inp = $("#inp-style");
      const v = chip.dataset.style;
      inp.value = inp.value.includes(v) ? inp.value : (inp.value ? inp.value + "; " : "") + v;
    });

  }

  // ---------- 静态占位文案中文化（仅展示层，不改结构） ----------
  function localizeStaticCopy() {
    const emptyTitle = document.querySelector("#result-empty .empty-frame-title");
    if (emptyTitle) emptyTitle.innerHTML = "等待<br>生成";
  }

  // ---------- 启动 ----------
  localizeStaticCopy();
  bind();
  refreshConnBadge();
  updateCreditEstimate();
  renderRefs();
  renderContentRefs();
  ReferenceLibraryUI.init({ onUse: addLibraryReference, toast });
})();
