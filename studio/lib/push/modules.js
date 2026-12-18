// 长图生产的四个业务模块。前端通过 /api/push/modules 读取同一份定义，
// 后端用 key 决定文档库命名空间（data/<key>）与素材归属标记。
const MODULES = [
  {
    key: 'push',
    name: '推产品',
    short: '推',
    desc: '把产品卖点、业绩与配置逻辑，做成一张能直接发客户的长图。',
  },
  {
    key: 'hold',
    name: '留存',
    short: '留',
    desc: '面向已持有客户的持续陪伴，把持仓逻辑与后续安排讲清楚。',
  },
  {
    key: 'takeover',
    name: '承接',
    short: '承',
    desc: '接住新客与到期资金，把「接下来怎么做」讲明白。',
  },
  {
    key: 'service',
    name: '主动服务',
    short: '服',
    desc: '在关键时点主动触达，把服务动作做成客户看得懂的内容。',
  },
];

function byKey(key) {
  return MODULES.find((m) => m.key === String(key || '')) || MODULES[0];
}

function nameOf(key) {
  return byKey(key).name;
}

module.exports = { MODULES, byKey, nameOf };
