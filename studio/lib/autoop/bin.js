// 打包后 lib/autoop 位于只读快照中，desktop-helper.exe / desktop-popup.ps1 不能直接从快照 spawn：
// 首次使用时从模块目录读入并物化到可写的 ROOT/autoop/bin/，之后统一使用物化后的真实路径。
const fs = require('fs');
const path = require('path');
const store = require('./store');

const BIN_DIR = path.join(store.DATA, 'bin');

function materializeAsset(name) {
  const base = path.basename(String(name || ''));
  if (!base || base === '.' || base === '..') throw new Error('辅助程序名称无效');
  const src = path.join(__dirname, base);
  const dst = path.join(BIN_DIR, base);
  let need = true;
  try {
    const want = fs.readFileSync(src);
    let cur = null;
    try { cur = fs.readFileSync(dst); } catch (e) { cur = null; }
    need = !cur || !cur.equals(want);
    if (need) {
      fs.mkdirSync(BIN_DIR, { recursive: true });
      const tmp = dst + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 6);
      fs.writeFileSync(tmp, want);
      try { fs.renameSync(tmp, dst); } catch (e2) { try { fs.unlinkSync(tmp); } catch (e3) { /* ignore */ } }
    }
  } catch (e) {
    // 并发/只读时若已有可用文件则复用
    if (!fs.existsSync(dst)) throw new Error('辅助程序物化失败：' + String((e && e.message) || e));
  }
  return dst;
}

module.exports = { BIN_DIR, materializeAsset };
