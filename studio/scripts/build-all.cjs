// 一键交付：回归检查 -> 工作台 exe -> 嵌入该 exe 的博道咪 -> 时间戳成品与校验信息。
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PROJECT = path.join(__dirname, '..');
const PET_PROJECT = path.resolve(PROJECT, '..', '桌面提醒');
const RELEASE = path.join(PROJECT, 'release');
const STUDIO_EXE = path.join(RELEASE, '做持营工作台.exe');
const startedAt = Date.now();

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    console.log('\n> ' + command + ' ' + args.join(' '));
    const child = spawn(command, args, {
      cwd: options.cwd || PROJECT,
      env: options.env || process.env,
      stdio: 'inherit',
      windowsHide: true,
      shell: Boolean(options.shell),
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(command + ' 退出码 ' + code));
    });
  });
}

function stamp() {
  const d = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function uniqueTarget(file) {
  if (!fs.existsSync(file)) return file;
  const ext = path.extname(file);
  const base = file.slice(0, -ext.length);
  return base + '-' + process.pid + ext;
}

(async () => {
  if (!fs.existsSync(PET_PROJECT)) throw new Error('未找到博道咪项目：' + PET_PROJECT);
  const petBuild = path.join(PET_PROJECT, 'build.ps1');
  if (!fs.existsSync(petBuild)) throw new Error('未找到博道咪构建脚本：' + petBuild);
  fs.mkdirSync(RELEASE, { recursive: true });

  await run(process.execPath, [path.join(__dirname, 'regression.cjs')]);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  await run(npm, ['run', 'build:exe'], { shell: process.platform === 'win32' });
  const studioStat = fs.statSync(STUDIO_EXE);
  if (studioStat.size < 1024 * 1024 || studioStat.mtimeMs + 2000 < startedAt)
    throw new Error('工作台 exe 不是本次新生成的，已停止后续打包');

  // 账号服务包的三处补丁（仅监听本机 / 端口冲突即退出 / 健康检查报告代码指纹），可重复执行
  await run(process.execPath, [path.join(__dirname, 'patch-momo-backend.cjs')]);

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'momopet-stage-'));
  try {
    const env = Object.assign({}, process.env, {
      MOMOPET_STAGE_DIR: stage,
      MOMOPET_STUDIO_EXE: STUDIO_EXE,
    });
    await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', petBuild], {
      cwd: PET_PROJECT, env,
    });
    // build.ps1 在目标目录可写时会把成品移回桌宠项目；受限环境则留在暂存目录。
    // 两处都只接收本次构建新生成的文件，绝不误拿历史 exe。
    const candidates = [stage, PET_PROJECT].flatMap((dir) => fs.readdirSync(dir)
      .filter((name) => /^博道咪.*\.exe$/i.test(name))
      .map((name) => path.join(dir, name)))
      .filter((file) => fs.statSync(file).mtimeMs + 2000 >= startedAt)
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (!candidates.length) throw new Error('博道咪编译完成，但暂存目录和桌宠项目都没有本次新 exe');

    const target = uniqueTarget(path.join(PROJECT, '博道咪.next-' + stamp() + '.exe'));
    fs.copyFileSync(candidates[0], target);
    const result = {
      pet: target,
      studio: STUDIO_EXE,
      petBytes: fs.statSync(target).size,
      studioBytes: studioStat.size,
      petSha256: sha256(target),
      studioSha256: sha256(STUDIO_EXE),
    };
    console.log('\nBUILD_OK ' + JSON.stringify(result, null, 2));
    fs.rmSync(stage, { recursive: true, force: true });
  } catch (e) {
    console.error('构建暂存目录保留用于排查：' + stage);
    throw e;
  }
})().catch((e) => {
  console.error('\nBUILD_FAILED ' + (e && e.stack || e));
  process.exitCode = 1;
});
