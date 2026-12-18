// 工作台 ↔ 本机账号服务的连接信息（地址 + 登录令牌）。
//
// 来源有两处：
//   1) 桌宠拉起工作台时注入的环境变量 STUDIO_API_BASE / STUDIO_TOKEN / STUDIO_CLOUD_ERROR —— 起点；
//   2) 桌宠随时改写的 studio-data/studio-cloud.json —— 之后以它为准。
// 环境变量进了进程就改不了，而账号服务换端口（更新后重启）、退出重登换令牌，都发生在工作台运行期间。
// 以前工作台一直拿着启动那一刻的地址和令牌，于是「一更新就连不上」「退出重登反而更糟，必须重启工作台」。
//
// 读取策略：按文件的修改时间判断有没有更新，最多每 2 秒查一次，平时几乎零开销；
// 文件不存在或损坏时退回环境变量。只接受本机回环地址，文件万一被改写成外网地址也不会把令牌送出去。

const fs = require('fs');
const path = require('path');
const { ROOT } = require('../root');

const FILE = path.join(ROOT, 'studio-cloud.json');
const CHECK_GAP_MS = 2000;

function fromEnv() {
  return {
    base: String(process.env.STUDIO_API_BASE || '').trim().replace(/\/+$/, ''),
    token: String(process.env.STUDIO_TOKEN || '').trim(),
    error: String(process.env.STUDIO_CLOUD_ERROR || '').trim(),
    source: 'env',
  };
}

function loopback(url) {
  return /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//i.test(String(url || ''));
}

function fromFile() {
  let data = null;
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    data = null;
  }
  if (!data || typeof data !== 'object') return null;
  const base = String(data.base || '').trim().replace(/\/+$/, '');
  return {
    base: base && loopback(base + '/') ? base : '',
    token: String(data.token || '').trim(),
    error: String(data.error || '').trim(),
    source: 'file',
  };
}

let state = Object.assign(fromEnv(), { mtimeMs: -1, checkedAt: 0 });
let seq = 0;

// force 为 true 时跳过 2 秒节流，立即重读（请求失败时用）
function read(force) {
  const now = Date.now();
  if (!force && now - state.checkedAt < CHECK_GAP_MS) return state;
  state.checkedAt = now;

  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(FILE).mtimeMs;
  } catch (e) {
    mtimeMs = 0;
  }
  if (mtimeMs === state.mtimeMs) return state;

  const next = mtimeMs ? fromFile() : fromEnv();
  if (!next) return state; // 文件正在改写或已损坏：保持现状，等下一次检查
  state = Object.assign(next, { mtimeMs, checkedAt: now, seq: (seq += 1) });
  return state;
}

function accountMode() {
  const live = read();
  return Boolean(live.base && live.token);
}

function connection() {
  const live = read();
  return { base: live.base, token: live.token, error: live.error, source: live.source, seq: live.seq };
}

module.exports = { FILE, read, accountMode, connection, loopback };
