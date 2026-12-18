// 运营街区测试版启动器：独立端口 + 独立沙箱数据目录 + 云端只读禁写
// 不修改正式平台任何默认行为，也不触碰 release/做持营工作台.exe 与博道咪桌面端。
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..');
const dataDir = process.env.STUDIO_DATA_DIR || path.join(SRC, '.street-data');
const port = process.env.PORT || '5278';

fs.mkdirSync(dataDir, { recursive: true });

// 云端开关显式关闭（cloud.json 优先级高于 .env），确保测试版不写 Tablestore / OSS
const cloudFile = path.join(dataDir, 'cloud.json');
let cloud = {};
try { cloud = JSON.parse(fs.readFileSync(cloudFile, 'utf8')) || {}; } catch (e) { cloud = {}; }
if (String(cloud.STUDIO_CLOUD_ENABLED) !== '0') {
  cloud.STUDIO_CLOUD_ENABLED = '0';
  fs.writeFileSync(cloudFile, JSON.stringify(cloud, null, 2), 'utf8');
}

process.env.STREET_TEST = '1';
process.env.PORT = port;
process.env.STUDIO_DATA_DIR = dataDir;
delete process.env.STUDIO_CLOUD_FROM_ENV;

console.log('');
console.log('  运营街区 · 博道电商平台测试版');
console.log('  入口    http://127.0.0.1:' + port + '/street');
console.log('  数据    ' + dataDir + '（独立沙箱，首次启动自动播种）');
console.log('  云端    已关闭写入，仅本机沙箱');
console.log('  影响    默认入口 / 与正式 exe 均不受影响');
console.log('');

require('../server.js');
