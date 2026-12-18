// 事件级录制结果整理：时间归一化、合并连续输入、合并“上传按钮点击+选文件”、整理给 AI 的事件列表
const KINDS = ['nav', 'click', 'type', 'select', 'upload', 'scroll'];
const UPLOAD_TEXT = /(上传|选择文件|选择图片|添加图片|点击上传|上传图片|上传底图|上传封面|更换封面|替换图片|选择附件)/;

function clean(v, max) {
  return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 80);
}

function isUploadishClick(p) {
  if (!p || p.kind !== 'click') return false;
  if (p.tag === 'label') return true;
  if (p.tag === 'input' && /file/i.test(String(p.inputType || ''))) return true;
  if (UPLOAD_TEXT.test(String(p.text || '')) || UPLOAD_TEXT.test(String(p.field || ''))) return true;
  return false;
}

function lastActionIndex(out) {
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].kind !== 'scroll') return i;
  }
  return -1;
}

// raw: EdgeBrowser.manualEvents（浏览器内 Date.now() 毫秒时间戳）
function normalizeEvents(raw, startedAt) {
  const base = Number(startedAt) || Date.now();
  const list = Array.isArray(raw) ? raw.slice(0, 1500) : [];
  const out = [];
  let scrollCount = 0;
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const kind = String(r.kind || '').toLowerCase();
    if (KINDS.indexOf(kind) < 0) continue;
    const ts = Number(r.ts) || base;
    const t = Math.max(0, Math.round((ts - base) / 100) / 10);

    if (kind === 'nav') {
      const url = clean(r.url, 500);
      if (!url || /^about:blank/i.test(url)) continue;
      const title = clean(r.title, 120);
      const prev = out[out.length - 1];
      if (prev && prev.kind === 'nav' && prev.url === url) { if (!prev.title && title) prev.title = title; continue; }
      out.push({ kind: 'nav', t, url, title });
      continue;
    }

    if (kind === 'scroll') {
      const dy = Math.round(Number(r.value) || 0);
      if (!dy || scrollCount >= 80) continue;
      scrollCount += 1;
      out.push({ kind: 'scroll', t, value: String(dy) });
      continue;
    }

    if (kind === 'click') {
      const ev = {
        kind: 'click', t,
        text: clean(r.text, 100),
        field: clean(r.field, 60),
        selector: clean(r.selector, 250),
        placeholder: clean(r.placeholder, 80),
        tag: clean(r.tag, 20),
        role: clean(r.role, 20),
      };
      if (r.href) ev.href = clean(r.href, 200);
      if (r.submitHint) ev.submitHint = true;
      if (r.checked !== undefined) ev.checked = !!r.checked;
      if (r.inputType) ev.inputType = clean(r.inputType, 20);
      if (!ev.text && !ev.selector) continue;
      const pi = lastActionIndex(out);
      const prev = pi >= 0 ? out[pi] : null;
      if (prev && prev.kind === 'click' && (t - prev.t) < 0.5) {
        if (ev.text && ev.text === prev.text) continue;
        if (prev.tag === 'label' && ev.tag === 'input') continue;
      }
      out.push(ev);
      continue;
    }

    if (kind === 'type') {
      const value = clean(r.value, 2000);
      if (!value) continue;
      const selector = clean(r.selector, 250);
      const field = clean(r.field || r.text, 60);
      const placeholder = clean(r.placeholder, 80);
      const key = selector || ((field || '') + '|' + (placeholder || '')) || clean(r.text, 100) || 'input';
      const ev = { kind: 'type', t, text: clean(r.text, 80), field, selector, placeholder, value };
      // 同一个输入框连续输入 → 合并为一步，取最终值（直到出现别的操作或页面跳转）
      const pi = lastActionIndex(out);
      const prev = pi >= 0 ? out[pi] : null;
      if (prev && prev.kind === 'type' && prev._key === key && (t - prev.t) < 30) {
        prev.value = value;
        prev.t = Math.min(prev.t, t);
        if (field && !prev.field) prev.field = field;
        if (selector && !prev.selector) prev.selector = selector;
        if (placeholder && !prev.placeholder) prev.placeholder = placeholder;
        continue;
      }
      ev._key = key;
      out.push(ev);
      continue;
    }

    if (kind === 'select') {
      const value = clean(r.value, 200);
      if (!value) continue;
      const ev = {
        kind: 'select', t,
        text: clean(r.text, 80),
        field: clean(r.field || r.text, 60),
        selector: clean(r.selector, 250),
        placeholder: '',
        value,
      };
      const pi = lastActionIndex(out);
      const prev = pi >= 0 ? out[pi] : null;
      if (prev && prev.kind === 'select' && prev.selector === ev.selector && prev.text === ev.text && prev.value === value && (t - prev.t) < 1.5) continue;
      out.push(ev);
      continue;
    }

    if (kind === 'upload') {
      const value = clean(r.value, 200);
      if (!value) continue;
      const ev = {
        kind: 'upload', t,
        text: clean(r.text, 80),
        field: clean(r.field || r.text, 60),
        selector: clean(r.selector, 250),
        placeholder: clean(r.placeholder, 80),
        value,
      };
      // 触发文件选择框的那次点击合并进 upload 步骤（upload 动作本身会直接给 input[type=file] 赋值）
      for (let i = out.length - 1; i >= 0; i--) {
        const p = out[i];
        if (p.kind === 'scroll') continue;
        if (ev.t - p.t > 10) break;
        if (isUploadishClick(p)) {
          if (!ev.text) ev.text = p.text || p.field || '';
          if (!ev.field) ev.field = p.field || p.text || '';
          if (!ev.selector && p.selector) ev.selector = p.selector;
          out.splice(i, 1);
        }
        break;
      }
      const pi = lastActionIndex(out);
      const prev = pi >= 0 ? out[pi] : null;
      if (prev && prev.kind === 'upload' && prev.value === ev.value && prev.selector === ev.selector && (t - prev.t) < 2) continue;
      out.push(ev);
      continue;
    }
  }
  return out.map((e) => {
    const c = Object.assign({}, e);
    delete c._key;
    return c;
  });
}

function summarizeEvents(events) {
  const counts = { total: 0, click: 0, type: 0, select: 0, upload: 0, scroll: 0, nav: 0 };
  for (const e of (Array.isArray(events) ? events : [])) {
    if (!e || !e.kind) continue;
    counts.total += 1;
    if (counts[e.kind] !== undefined) counts[e.kind] += 1;
  }
  counts.actionable = counts.click + counts.type + counts.select + counts.upload;
  return counts;
}

// 给 AI 的精简事件列表：去掉滚动（只统计数量）；保留 nav 作为页面上下文
function eventsForAi(events, opts) {
  const max = Math.max(20, Math.min(400, Number(opts && opts.maxEvents) || 180));
  const all = Array.isArray(events) ? events : [];
  const scrollCount = all.filter((e) => e && e.kind === 'scroll').length;
  const list = [];
  for (const e of all) {
    if (!e || !e.kind) continue;
    if (e.kind === 'scroll') continue;
    const o = { t: Number(e.t) || 0, kind: e.kind };
    if (e.kind === 'nav') {
      o.url = e.url || '';
      if (e.title) o.title = e.title;
    } else {
      if (e.text) o.text = e.text;
      if (e.field && e.field !== e.text) o.field = e.field;
      if (e.placeholder) o.placeholder = e.placeholder;
      if (e.selector) o.selector = e.selector;
      if (e.value !== undefined && e.value !== '') o.value = e.value;
      if (e.href) o.href = e.href;
      if (e.tag) o.tag = e.tag;
      if (e.role) o.role = e.role;
      if (e.submitHint) o.submitHint = true;
      if (e.checked !== undefined) o.checked = e.checked;
      if (e.inputType) o.inputType = e.inputType;
    }
    list.push(o);
  }
  // 超长时优先保留全部可操作事件：截掉最早的多余 nav，若仍超限则取前 max 条
  let trimmed = list;
  if (list.length > max) {
    const navIdx = list.map((e, i) => (e.kind === 'nav' ? i : -1)).filter((i) => i >= 0);
    const drop = new Set(navIdx.slice(0, Math.max(0, list.length - max)));
    trimmed = list.filter((e, i) => !drop.has(i));
    if (trimmed.length > max) trimmed = trimmed.slice(0, max);
  }
  return { events: trimmed, scrollCount, truncated: list.length > max };
}

function firstPageUrl(events) {
  for (const e of (Array.isArray(events) ? events : [])) {
    if (e && e.kind === 'nav' && /^https?:\/\//i.test(String(e.url || ''))) return String(e.url);
  }
  return '';
}

module.exports = { normalizeEvents, summarizeEvents, eventsForAi, firstPageUrl, KINDS };
