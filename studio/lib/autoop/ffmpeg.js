// 本机 ffmpeg 定位与视频抽帧
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const BUILTIN_CANDIDATES = [
  'C:\\Users\\lenovo\\AppData\\Local\\JianyingPro\\Apps\\11.4.2.14459\\ffmpeg.exe',
];

function findFfmpeg(override) {
  const list = [];
  if (override) list.push(String(override).trim());
  if (process.env.VFLAB_FFMPEG) list.push(String(process.env.VFLAB_FFMPEG).trim());
  list.push(...BUILTIN_CANDIDATES);
  for (const p of list) {
    if (!p) continue;
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile() && fs.statSync(p).size > 0) return p;
    } catch (e) { /* ignore */ }
  }
  // PATH 回退
  try {
    const r = spawnSync('ffmpeg', ['-version'], { windowsHide: true, timeout: 5000 });
    if (r && r.status === 0) return 'ffmpeg';
  } catch (e) { /* ignore */ }
  return null;
}

function runFfmpeg(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    let child;
    try {
      child = spawn(bin, args, { windowsHide: true });
    } catch (e) {
      return reject(new Error('无法启动 ffmpeg：' + String(e.message || e)));
    }
    const timer = setTimeout(() => {
      try { child.kill(); } catch (e) { /* ignore */ }
      reject(new Error('ffmpeg 执行超时'));
    }, timeoutMs || 180000);
    child.stderr.on('data', (d) => { stderr += d.toString(); if (stderr.length > 200000) stderr = stderr.slice(-100000); });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error('ffmpeg 启动失败：' + String(e.message || e))); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

function parseDuration(stderr) {
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(stderr || ''));
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function extractFrames({ ffmpegPath, videoPath, outDir, fps, maxFrames }) {
  const bin = findFfmpeg(ffmpegPath);
  if (!bin) throw new Error('未找到可用的 ffmpeg，请在本机安装或在设置中填写 ffmpeg 路径');
  if (!fs.existsSync(videoPath)) throw new Error('视频文件不存在');

  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) {
    if (/^frame_\d+\.jpg$/i.test(f)) { try { fs.unlinkSync(path.join(outDir, f)); } catch (e) { /* ignore */ } }
  }

  const useFps = Math.min(2, Math.max(0.1, Number(fps) || 0.5));
  const pattern = path.join(outDir, 'frame_%03d.jpg');
  const args = ['-hide_banner', '-y', '-i', videoPath, '-vf', 'fps=' + useFps, '-q:v', '3', pattern];
  const { code, stderr } = await runFfmpeg(bin, args);
  const durationSec = parseDuration(stderr);
  if (code !== 0) {
    const tail = String(stderr || '').trim().split(/\r?\n/).slice(-3).join(' ');
    throw new Error('抽帧失败（ffmpeg 退出码 ' + code + '）：' + tail);
  }

  const files = fs.readdirSync(outDir).filter((f) => /^frame_\d+\.jpg$/i.test(f)).sort();
  if (!files.length) throw new Error('视频未能抽出任何画面帧，请确认视频可正常播放');

  const frames = files.map((f, i) => ({
    index: i + 1,
    timeSec: Number((i / useFps).toFixed(2)),
    file: path.join(outDir, f),
    name: f,
  }));

  let sampled = frames;
  const cap = Math.max(4, Math.min(60, Number(maxFrames) || 24));
  if (frames.length > cap) {
    sampled = [];
    for (let i = 0; i < cap; i++) {
      const idx = Math.round((i * (frames.length - 1)) / (cap - 1));
      sampled.push(frames[idx]);
    }
  }

  return { durationSec: durationSec || Number((frames.length / useFps).toFixed(1)), fps: useFps, frames, sampled };
}

module.exports = { findFfmpeg, extractFrames, parseDuration };
