// 自动操作数据存储：流程 / 运行记录 / 视频 / 上传 / 配置
// 数据根目录：可写 ROOT 下的 autoop/（开发时 ROOT=项目根，打包后 ROOT=studio-data）
const fs = require('fs');
const path = require('path');

const { ROOT } = require('../root');
const DATA = path.join(ROOT, 'autoop');
const dirs = {
  flows: path.join(DATA, 'flows'),
  runs: path.join(DATA, 'runs'),
  videos: path.join(DATA, 'videos'),
  uploads: path.join(DATA, 'uploads'),
  batches: path.join(DATA, 'batches'),
  profile: path.join(ROOT, 'autoop', 'edge-profile'),
};

function ensureDirs() {
  for (const d of [DATA, ...Object.values(dirs)]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch (e) { /* ignore */ }
  }
}

function safeId(s) {
  return String(s || '').replace(/[^A-Za-z0-9_-]/g, '');
}

function safeFile(name) {
  const base = path.basename(String(name || 'file')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '');
  return base.slice(0, 120) || 'file';
}

function newId(prefix) {
  return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback === undefined ? null : fallback;
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 6);
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function flowFile(id) { return path.join(dirs.flows, safeId(id) + '.json'); }
function runFile(id) { return path.join(dirs.runs, safeId(id) + '.json'); }
function videoDir(id) { return path.join(dirs.videos, safeId(id)); }
function runDir(id) { return path.join(dirs.runs, safeId(id)); }
function configFile() { return path.join(DATA, 'config.json'); }

function getConfig() {
  const c = readJson(configFile(), {});
  return c && typeof c === 'object' ? c : {};
}

function saveConfig(cfg) {
  writeJson(configFile(), cfg || {});
}

// 主项目工作台 AI 配置（只读复用）：ROOT/data/profile/ai-config.json
// 结构 { values: { 'bgx.baseUrl', 'bgx.apiKey', 'bgx.textModel', 'bgx.model', ... } }
function readWorkbenchAiConfig() {
  try {
    const p = path.join(ROOT, 'data', 'profile', 'ai-config.json');
    const file = readJson(p, null);
    const v = (file && file.values) || {};
    return {
      baseUrl: String(v['bgx.baseUrl'] || '').trim(),
      apiKey: String(v['bgx.apiKey'] || '').trim(),
      textModel: String(v['bgx.textModel'] || '').trim(),
      model: String(v['bgx.model'] || '').trim(),
    };
  } catch (e) {
    return { baseUrl: '', apiKey: '', textModel: '', model: '' };
  }
}

ensureDirs();

module.exports = {
  ROOT, DATA, dirs, ensureDirs, safeId, safeFile, newId, readJson, writeJson,
  flowFile, runFile, videoDir, runDir, configFile, getConfig, saveConfig, readWorkbenchAiConfig,
};
