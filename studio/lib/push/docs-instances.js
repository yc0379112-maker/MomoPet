// 为每个业务模块各建一份文档库实例。
// docs.js 在加载时读取 STUDIO_PUSH_NS 决定数据目录，所以这里清掉 require 缓存、
// 换一次环境变量再重新加载；加载完立刻还原缓存，避免污染默认的 push 实例。
const key = require.resolve('./docs');

function make(ns) {
  const cached = require.cache[key];
  process.env.STUDIO_PUSH_NS = ns;
  delete require.cache[key];
  let inst = null;
  try {
    inst = require('./docs');
  } finally {
    delete process.env.STUDIO_PUSH_NS;
    if (cached) require.cache[key] = cached;
    else delete require.cache[key];
  }
  return inst;
}

const push = require('./docs');
const hold = make('hold');
const takeover = make('takeover');
const service = make('service');

const ALL = { push, hold, takeover, service };

function get(ns) {
  return ALL[String(ns || '')] || push;
}

module.exports = { push, hold, takeover, service, get, all: ALL };
