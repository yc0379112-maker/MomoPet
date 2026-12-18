// 长图文档库命名空间
//
// 背景：长图生产是独立入口，推产品 / 留存 / 承接 / 主动服务四个模块
// 各自有一份独立的文档库，生成的长图默认存回进入时的模块。
// 做法：请求进来时用 AsyncLocalStorage 标记 ns，server.js 里的 PD 代理
// 据此把调用分发给对应模块的文档实例。
const { AsyncLocalStorage } = require('async_hooks');

const MODULES = ['push', 'hold', 'takeover', 'service'];
const als = new AsyncLocalStorage();

function valid(ns) {
  return MODULES.indexOf(String(ns || '')) >= 0;
}

function current() {
  const s = als.getStore();
  return s && valid(s.ns) ? s.ns : 'push';
}

module.exports = { als, current, valid, MODULES };
