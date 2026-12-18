// 电脑屏幕原生弹窗：通过 PowerShell WinForms 在桌面弹出置顶确认/人工处理窗口，用户点击按钮后以退出码返回结果
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const bin = require('./bin');

// 打包后从只读快照物化到 ROOT/autoop/bin/ 再执行
let ps1Path = '';
function resolvePs1() {
  if (ps1Path) return ps1Path;
  try { ps1Path = bin.materializeAsset('desktop-popup.ps1'); } catch (e) { return ''; }
  return ps1Path;
}

function available() {
  if (process.platform !== 'win32') return false;
  const p = resolvePs1();
  return !!(p && fs.existsSync(p));
}

// 返回 Promise<'ok'|'cancel'|'unavailable'>，并带 cancel() 用于从网页端响应后关闭弹窗
function ask(opts) {
  const o = opts || {};
  let child = null;
  let payloadFile = '';
  let settled = false;
  let resolveFn = null;
  const p = new Promise((resolve) => { resolveFn = resolve; });
  const done = (choice) => {
    if (settled) return;
    settled = true;
    if (payloadFile) { try { fs.unlinkSync(payloadFile); } catch (e) { /* ignore */ } payloadFile = ''; }
    resolveFn(choice);
  };
  try {
    payloadFile = path.join(os.tmpdir(), 'vflab-popup-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.json');
    fs.writeFileSync(payloadFile, JSON.stringify({
      kind: o.kind || 'confirm',
      title: o.title || '视频教学自动填写',
      head: o.head || '',
      message: o.message || '',
      okText: o.okText || '继续',
      cancelText: o.cancelText || '停止',
    }), 'utf8');
    // 不能用 windowsHide:true：那会让 CREATE_NO_WINDOW 把 WinForms 弹窗也隐藏；-WindowStyle Hidden 已能隐藏控制台
    child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', resolvePs1(), '-Payload', payloadFile], { windowsHide: false, stdio: 'ignore' });
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* ignore */ } done('cancel'); }, Number(o.timeoutMs) || 20 * 60 * 1000);
    child.on('error', () => { clearTimeout(timer); done('unavailable'); });
    child.on('close', (code) => { clearTimeout(timer); done(code === 0 ? 'ok' : 'cancel'); });
  } catch (e) {
    done('unavailable');
  }
  p.cancel = () => { try { if (child && !settled) child.kill(); } catch (e) { /* ignore */ } done('cancel'); };
  return p;
}

module.exports = { available, ask };
