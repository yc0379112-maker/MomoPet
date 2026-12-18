// 桌面窗口驱动：对用户桌面上任意浏览器窗口做“截图 → 视觉定位 → 鼠标键盘模拟”的通用自动化
// 依赖同目录的 desktop-helper.exe（C# Win32 辅助程序，源码 desktop-helper.cs）
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const vision = require('./vision');
const bin = require('./bin');

// 打包后从只读快照物化到 ROOT/autoop/bin/ 再 spawn
let helperPath = '';
function resolveHelper() {
  if (!helperPath) helperPath = bin.materializeAsset('desktop-helper.exe');
  return helperPath;
}

function runHelper(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    let done = false;
    let child;
    try {
      child = spawn(resolveHelper(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { return reject(new Error('无法启动桌面辅助程序：' + String(e.message || e))); }
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill(); } catch (e) {}
      reject(new Error('桌面辅助程序执行超时：' + args[0]));
    }, timeoutMs || 15000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => {
      if (done) return;
      done = true; clearTimeout(timer);
      reject(new Error('桌面辅助程序启动失败：' + String(e.message || e)));
    });
    child.on('close', () => {
      if (done) return;
      done = true; clearTimeout(timer);
      const text = String(out || '').trim();
      const line = text.split(/\r?\n/).filter((x) => x.trim()).pop() || '';
      try { resolve(JSON.parse(line)); }
      catch (e) { reject(new Error('桌面辅助程序返回异常：' + (line || err || text || '空').slice(0, 200))); }
    });
  });
}

async function listWindows() {
  const r = await runHelper(['list'], 12000);
  if (!r || !r.ok) throw new Error((r && r.error) || '枚举桌面窗口失败');
  return Array.isArray(r.windows) ? r.windows : [];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class DesktopDriver {
  constructor(opts) {
    const o = opts || {};
    this.hwnd = o.hwnd;
    this.title = o.title || '';
    this.proc = o.proc || '';
    this.labConfig = o.labConfig || {};
    this.screenshotDir = o.screenshotDir;
    this.rect = null;
    this.shotSeq = 0;
    this.shouldStop = o.shouldStop || (() => false);
  }

  async activate() {
    const r = await runHelper(['activate', String(this.hwnd)], 8000);
    if (!r || !r.ok) throw new Error('无法激活目标窗口（可能已关闭或被系统阻止切换）：' + ((r && r.error) || ''));
  }

  // 每次截图/点击/输入前都确认目标窗口在前台；不在前台就重试激活，避免把操作落到别的窗口（比如你正在用的聊天窗口）
  async ensureForeground() {
    for (let i = 0; i < 6; i++) {
      if (this.shouldStop && this.shouldStop()) throw new Error('用户已停止');
      const r = await runHelper(['activate', String(this.hwnd)], 8000);
      if (r && r.ok) return;
      await sleep(700);
    }
    const e = new Error('目标窗口不在前台（你可能正在操作其它窗口）。请切回目标窗口后点弹窗里的「我已完成，继续」再试，或重新运行');
    e.fatal = true;
    throw e;
  }

  async getRect(force) {
    if (force || !this.rect) {
      const r = await runHelper(['rect', String(this.hwnd)], 6000);
      if (!r || !r.ok) throw new Error('目标窗口不存在或已关闭');
      this.rect = r;
    }
    return this.rect;
  }

  async shot(tag) {
    await this.ensureForeground();
    const file = path.join(this.screenshotDir, 'desk-' + String(++this.shotSeq).padStart(2, '0') + '-' + (tag || 'shot') + '.png');
    const r = await runHelper(['shot', String(this.hwnd), file], 20000);
    if (!r || !r.ok) throw new Error('窗口截图失败：' + ((r && r.error) || ''));
    this.rect = r;
    return file;
  }

  async clickNorm(nx, ny) {
    await this.ensureForeground();
    const rect = await this.getRect();
    const x = Math.round(rect.x + (Math.max(0, Math.min(1000, Number(nx))) / 1000) * rect.w);
    const y = Math.round(rect.y + (Math.max(0, Math.min(1000, Number(ny))) / 1000) * rect.h);
    const r = await runHelper(['click', String(x), String(y)], 8000);
    if (!r || !r.ok) throw new Error((r && r.error) || '鼠标点击失败');
  }

  async typeText(text) {
    await this.ensureForeground();
    const r = await runHelper(['type', String(text)], 15000);
    if (!r || !r.ok) throw new Error((r && r.error) || '键盘输入失败');
  }

  async key(spec) {
    const r = await runHelper(['key', String(spec)], 8000);
    if (!r || !r.ok) throw new Error((r && r.error) || ('按键失败：' + spec));
  }

  async scrollPx(px) {
    await this.ensureForeground();
    const rect = await this.getRect();
    const cx = Math.round(rect.x + rect.w / 2);
    const cy = Math.round(rect.y + rect.h * 0.55);
    const delta = (px >= 0 ? -1 : 1) * Math.round(Math.max(120, Math.abs(px)) / 120) * 120;
    const r = await runHelper(['scroll', String(cx), String(cy), String(delta)], 10000);
    if (!r || !r.ok) throw new Error((r && r.error) || '滚动失败');
  }

  async chooseFile(filePath) {
    await this.ensureForeground();
    const r = await runHelper(['filedialog', String(filePath)], 20000);
    if (!r || !r.ok) throw new Error('未能完成文件选择对话框：' + ((r && r.error) || ''));
  }

  async openUrl(url) {
    const r = await runHelper(['openurl', String(this.hwnd), String(url)], 20000);
    if (!r || !r.ok) throw new Error((r && r.error) || '打开网址失败');
  }

  // 对当前窗口截图，请视觉模型定位目标，返回归一化坐标（0-1000）
  async locate(step, actionLabel, fieldAction) {
    const file = await this.shot('locate');
    const t = step.target || {};
    const value = String(step.value === undefined || step.value === null ? '' : step.value);
    const lines = [
      '你是桌面自动化视觉定位助手。下面是一张电脑屏幕上的浏览器窗口截图（包含浏览器顶部的标签栏/地址栏和网页内容）。',
      '请找到接下来要操作的目标控件，给出它中心点的归一化坐标：x 与 y 都是 0-1000 的整数，x=0 是截图最左边、x=1000 是最右边，y=0 是最上边、y=1000 是最下边。',
      '步骤动作：' + actionLabel,
      '步骤说明：' + String(step.label || ''),
    ];
    if (t.text) lines.push('目标可见文字/标签：' + String(t.text));
    if (t.placeholder) lines.push('输入框占位符/提示文字：' + String(t.placeholder));
    if (value && fieldAction) lines.push('要选择/关联的内容：' + value);
    lines.push('要求：点击类要找到真正的按钮/链接/选项本身，不要点中旁边的标题或说明文字；输入类要找对应的输入框/文本域（同名字段输入框，按占位符或标签判断）；只定位当前截图中真实可见的元素，不要猜；找不到就返回 found=false。');
    lines.push('只输出一个 JSON 对象：{"found":true或false,"x":0到1000整数,"y":0到1000整数,"note":"简短说明"}，不要 markdown 代码块。');
    const j = await vision.analyzeImageJson({ imagePath: file, prompt: lines.join('\n'), labConfig: this.labConfig });
    const ok = !!(j && j.found !== false && Number.isFinite(Number(j.x)) && Number.isFinite(Number(j.y)));
    return { found: ok, x: Number(j && j.x) || 0, y: Number(j && j.y) || 0, note: String((j && j.note) || '') };
  }

  // 判断窗口截图里是否出现指定文字
  async textExists(text) {
    if (!String(text || '').trim()) return true;
    const file = await this.shot('check');
    const prompt = '请看这张浏览器窗口截图，判断网页上是否出现了下面这段文字（可以是按钮、提示、标题、正文或输入框里的值；忽略换行与多余空格；在截图中不存在或看不清就返回 false）："' + String(text) + '"。只输出 JSON：{"found":true或false}。';
    const j = await vision.analyzeImageJson({ imagePath: file, prompt, labConfig: this.labConfig });
    return !!(j && j.found);
  }

  // 判断提交后的页面状态：是否有报错/未填完提示，或提交成功提示
  async checkSubmitOutcome() {
    const file = await this.shot('submit');
    const prompt = '这是一张浏览器窗口截图，用户刚点击了页面上的提交/发布/保存按钮。请判断页面上是否出现了“填写不完整/校验失败/提交失败”的提示（例如“请完善以下内容”“不能为空”“请选择…”“请填写…”“格式不正确”“提交失败”“操作失败”等），以及是否出现了提交成功的信息（例如“发布成功”“提交成功”“保存成功”“操作成功”等）。只输出 JSON：{"error":true或false,"success":true或false,"text":"截图里看到的关键提示文字","note":""}。不确定时 error 和 success 都给 false。';
    const j = await vision.analyzeImageJson({ imagePath: file, prompt, labConfig: this.labConfig });
    return {
      error: !!(j && j.error),
      success: !!(j && j.success),
      text: String((j && (j.text || j.note)) || ''),
    };
  }
}

module.exports = { listWindows, DesktopDriver, runHelper, sleep };
