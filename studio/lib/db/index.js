// 云存储层聚合导出：业务模块一行 require 即可拿到配置、Tablestore、OSS、共享文档存储、共享接口客户端。

const config = require('./config');
const tablestore = require('./tablestore');
const oss = require('./oss');
const studioApi = require('./studioApi');
const docstore = require('./docstore');
const profile = require('./profile');
const release = require('./release');

module.exports = {
  config,
  tablestore,
  oss,
  studioApi,
  docstore,
  profile,
  release,
};
