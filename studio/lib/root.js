// 运行时目录：源码直接跑时就是项目根；打包成 exe 后，代码在只读快照里，
// 所有需要写入的数据（底稿、素材、模板、设置、行情缓存）统一落到 exe 同级的 studio-data 目录。
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_PACKAGED = Boolean(process.pkg);
const SRC = path.join(__dirname, '..');

const SEED_DIRS = ['assets', 'chiying', 'firstbuy', 'community', 'templates', 'data'];
const SEED_FILES = [
  path.join('public', 'atelier', 'datacenter-data.json'),
  path.join('public', 'atelier', 'portfolio-data.json'),
  path.join('public', 'atelier', 'rebound-data.json'),
];

function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch (e) {
    return false;
  }
}

function pickRoot() {
  // 显式指定数据目录时，源码运行与 exe 保持一致，便于隔离测试和便携部署。
  if (!IS_PACKAGED && !process.env.STUDIO_DATA_DIR) return SRC;
  const list = [
    // 显式指定的目录可能是相对路径：必须先转成绝对路径，否则下面所有 path.join 出来的
    // 都是相对路径，res.sendFile 会直接报 "path must be absolute"，素材接口全线 404。
    process.env.STUDIO_DATA_DIR ? path.resolve(process.env.STUDIO_DATA_DIR) : null,
    path.join(path.dirname(process.execPath), 'studio-data'),
    path.join(os.homedir(), 'studio-data'),
    path.join(os.tmpdir(), 'studio-data'),
  ].filter(Boolean);
  for (const dir of list) {
    if (writable(dir)) return dir;
  }
  return SRC;
}

const ROOT = pickRoot();

function copyMissing(from, to) {
  let names = [];
  try {
    names = fs.readdirSync(from);
  } catch (e) {
    return;
  }
  for (const name of names) {
    const src = path.join(from, name);
    const dst = path.join(to, name);
    let st = null;
    try {
      st = fs.statSync(src);
    } catch (e) {
      continue;
    }
    if (st.isDirectory()) {
      try {
        fs.mkdirSync(dst, { recursive: true });
      } catch (e) {
        continue;
      }
      copyMissing(src, dst);
    } else if (!fs.existsSync(dst)) {
      try {
        // 只读快照下 copyFileSync 不一定可用，统一走「读进内存再落盘」
        fs.writeFileSync(dst, fs.readFileSync(src));
      } catch (e) {
        // 单个文件复制失败不阻断启动
      }
    }
  }
}

// 首次运行时把内置的初始数据搬到可写目录，只补齐缺失项，不覆盖用户已有改动
function seed() {
  if (ROOT === SRC) return;
  for (const rel of SEED_DIRS) {
    const from = path.join(SRC, rel);
    const to = path.join(ROOT, rel);
    if (!fs.existsSync(from)) continue;
    try {
      fs.mkdirSync(to, { recursive: true });
    } catch (e) {
      continue;
    }
    copyMissing(from, to);
  }
  for (const rel of SEED_FILES) {
    const from = path.join(SRC, rel);
    const to = path.join(ROOT, rel);
    if (!fs.existsSync(from) || fs.existsSync(to)) continue;
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, fs.readFileSync(from));
    } catch (e) {
      // 种子文件缺失不影响启动，界面会提示重新上传
    }
  }
  try {
    fs.mkdirSync(path.join(ROOT, 'runs'), { recursive: true });
    fs.mkdirSync(path.join(ROOT, 'public', 'generated'), { recursive: true });
  } catch (e) {
    // 目录已存在或不可写，后续写入自行兜底
  }
}

seed();

module.exports = { ROOT, SRC, IS_PACKAGED, seed };
