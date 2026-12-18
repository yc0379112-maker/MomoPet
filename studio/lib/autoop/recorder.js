// 屏幕录制：用 ffmpeg gdigrab 录制整个桌面，停止后交给“抽帧 → AI 解析”流程
// 说明：录制在服务端进程里进行，不依赖浏览器录屏权限；用户需保持本机桌面处于解锁状态。
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_FPS = 2;
const DEFAULT_LIMIT_SEC = 600; // 单次录制最长 10 分钟，避免忘记停止占满磁盘

let session = null; // { child, file, startedAt, limitSec, fps, exited, exitInfo, stderr }

function isRecording() { return !!session; }

function status() {
  if (!session) return { recording: false };
  return {
    recording: !session.exited,
    startedAt: new Date(session.startedAt).toISOString(),
    elapsedMs: Math.max(0, Date.now() - session.startedAt),
    limitSec: session.limitSec,
    fps: session.fps,
  };
}

function start({ ffmpegPath, file, fps, limitSec }) {
  if (session) throw new Error('当前已有录制正在进行，请先停止');
  if (!ffmpegPath) throw new Error('未找到可用的 ffmpeg，无法录制屏幕，请在设置中填写 ffmpeg 路径');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) { /* ignore */ }

  const useFps = Math.min(6, Math.max(1, Number(fps) || DEFAULT_FPS));
  const limit = Math.min(1800, Math.max(10, Number(limitSec) || DEFAULT_LIMIT_SEC));
  // 剪映自带 ffmpeg 没有 libx264，这里用 mpeg4(avi)，体积小且抽帧完全兼容
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'gdigrab', '-framerate', String(useFps), '-i', 'desktop',
    '-t', String(limit),
    '-an', '-c:v', 'mpeg4', '-q:v', '5',
    file,
  ];
  const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  const s = {
    child, file, startedAt: Date.now(), limitSec: limit, fps: useFps,
    exited: false, stopping: false, exitInfo: null, stderr: '',
  };
  session = s;
  child.stderr.on('data', (d) => { if (s.stderr.length < 20000) s.stderr += d.toString(); });
  child.on('error', (e) => { s.exited = true; s.exitInfo = { error: String(e.message || e) }; });
  child.on('close', (code) => { s.exited = true; s.exitInfo = Object.assign({}, s.exitInfo || {}, { code }); });

  // 等一小段时间确认 ffmpeg 没有启动即失败
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (s.exited) {
        if (session === s) session = null;
        try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) { /* ignore */ }
        const detail = s.stderr.trim().split(/\r?\n/).slice(-2).join(' ') || (s.exitInfo && (s.exitInfo.error || ('退出码 ' + s.exitInfo.code))) || '';
        reject(new Error('录屏启动失败' + (detail ? '：' + detail : '')));
      } else {
        resolve(status());
      }
    }, 700);
  });
}

function stop() {
  return new Promise((resolve, reject) => {
    const s = session;
    if (!s) return reject(new Error('当前没有正在进行的录制'));
    const finish = () => {
      if (session === s) session = null;
      let size = 0;
      try { size = fs.statSync(s.file).size; } catch (e) { size = 0; }
      if (!size) {
        const detail = s.stderr.trim().split(/\r?\n/).slice(-2).join(' ');
        return reject(new Error('录制未产生任何画面数据' + (detail ? '：' + detail : '，请确认桌面处于解锁状态')));
      }
      resolve({
        file: s.file,
        size,
        durationMs: Math.max(0, Date.now() - s.startedAt),
        fps: s.fps,
        startedAt: new Date(s.startedAt).toISOString(),
      });
    };
    if (s.exited) return finish();

    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      try { s.child.kill(); } catch (e) { /* ignore */ }
      setTimeout(() => { if (!done) { done = true; finish(); } }, 1500);
    }, 5000);
    s.child.once('close', () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      finish();
    });
    s.stopping = true;
    try { s.child.stdin.write('q\n'); } catch (e) { /* ignore */ }
  });
}

// 服务退出时尽量让 ffmpeg 正常收尾
function abort() {
  const s = session;
  session = null;
  if (!s) return;
  try { s.child.stdin.write('q\n'); } catch (e) { /* ignore */ }
  setTimeout(() => { try { if (!s.exited) s.child.kill(); } catch (e) { /* ignore */ } }, 800);
}

module.exports = { start, stop, abort, status, isRecording };
