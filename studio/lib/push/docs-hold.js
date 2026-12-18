// 留存长图 · 独立文档库实例
//
// docs.js 顶部的目录常量在加载时读取 STUDIO_PUSH_NS 决定落盘位置。
// 这里先切环境变量、清掉 require 缓存再加载一次，得到指向 data/hold 的独立实例。
// 加载完立刻还原环境变量与缓存，保证其它模块继续拿到原来的 push 实例。
const key = require.resolve('./docs');

const base = require('./docs');
const baseCache = require.cache[key];

process.env.STUDIO_PUSH_NS = 'hold';
delete require.cache[key];
let inst;
try {
  inst = require('./docs');
} finally {
  delete process.env.STUDIO_PUSH_NS;
  require.cache[key] = baseCache;
}

module.exports = inst || base;
