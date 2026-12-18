// 推产品 · AI 提示词库（文字改写 / 图片生成 两个独立库，落在可写的 ROOT/data/push）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT } = require('../root');
const store = require('../db/docstore');

const DIR = path.join(ROOT, 'data', 'push');
const FILE = path.join(DIR, 'prompt-library.json');

const KINDS = ['text', 'image'];

function newId() {
  return 'pr-' + crypto.randomBytes(5).toString('hex');
}

function nowText() {
  return new Date().toISOString();
}

function normalizeItem(it) {
  if (!it || typeof it !== 'object') return null;
  const prompt = String(it.prompt || '').trim();
  if (!prompt) return null;
  const createdAt = String(it.createdAt || '').trim() || nowText();
  return {
    id: String(it.id || '').trim() || newId(),
    name: String(it.name || '').trim().slice(0, 40) || '未命名提示词',
    usage: String(it.usage || '').trim().slice(0, 80),
    prompt: prompt.slice(0, 4000),
    createdAt,
    updatedAt: String(it.updatedAt || '').trim() || createdAt
  };
}

function emptyLib() {
  return { version: 1, text: [], image: [] };
}

function read() {
  const raw = store.read(FILE, null);
  const out = emptyLib();
  if (!raw || typeof raw !== 'object') return out;
  KINDS.forEach((k) => {
    const arr = Array.isArray(raw[k]) ? raw[k] : [];
    out[k] = arr.map(normalizeItem).filter(Boolean);
  });
  return out;
}

function write(lib) {
  const next = emptyLib();
  KINDS.forEach((k) => {
    const arr = Array.isArray(lib && lib[k]) ? lib[k] : [];
    next[k] = arr.map(normalizeItem).filter(Boolean);
  });
  fs.mkdirSync(DIR, { recursive: true });
  store.write(FILE, next);
  return next;
}

function kindOf(k) {
  const key = String(k || '').trim();
  if (KINDS.indexOf(key) < 0) throw new Error('提示词库分类只能是 text 或 image');
  return key;
}

// 有 id 且命中则更新，否则新增
function upsert(kind, item) {
  const k = kindOf(kind);
  const lib = read();
  const norm = normalizeItem(item);
  if (!norm) throw new Error('提示词内容不能为空');
  const idx = item && item.id ? lib[k].findIndex((x) => x.id === String(item.id)) : -1;
  if (idx >= 0) {
    lib[k][idx] = Object.assign({}, norm, {
      id: lib[k][idx].id,
      createdAt: lib[k][idx].createdAt,
      updatedAt: nowText()
    });
  } else {
    norm.createdAt = nowText();
    norm.updatedAt = norm.createdAt;
    lib[k].unshift(norm);
  }
  return write(lib);
}

function remove(kind, id) {
  const k = kindOf(kind);
  const lib = read();
  const key = String(id || '').trim();
  if (!key) throw new Error('缺少要删除的提示词 id');
  lib[k] = lib[k].filter((x) => x.id !== key);
  return write(lib);
}

module.exports = {
  DIR,
  FILE,
  read,
  write,
  upsert,
  remove
};
