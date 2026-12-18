// 小猫 3D 场景的构建校验（不需要浏览器、不需要 GPU）。
//
// 为什么需要它：Three.js 的参数错误只有真跑才会暴露——几何体参数写反、
// 材质属性名拼错、五官坐标被头球挡住，这些在浏览器里表现为"一片空白"或"猫没脸"，
// 但在 Node 里构建场景就能直接抓到。
//
// 做法：从 public/petdemo/index.html 抽出「场景构建」那一段（不包含 WebGLRenderer），
// 用最小的 DOM 桩在 Node 里跑一遍，然后断言关键几何与朝向。
//
// 运行：node scripts/verify-pet-scene.cjs

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const HTML = path.join(ROOT, 'public', 'petdemo', 'index.html');
const THREE_PATH = path.join(ROOT, 'public', 'petdemo', 'vendor', 'three.module.min.js');

let pass = 0, fail = 0;
const fails = [];

function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

function near(a, b, tol) { return Math.abs(a - b) <= (tol == null ? 1e-4 : tol); }

async function main() {
  console.log('小猫 3D 场景校验\n');

  // ---------- 1. 源文件与依赖 ----------
  console.log('文件与依赖');
  ok('index.html 存在', fs.existsSync(HTML));
  ok('three.module.min.js 已本地化（不走 CDN）', fs.existsSync(THREE_PATH));

  const html = fs.readFileSync(HTML, 'utf8');
  ok('没有从 CDN 引 three', !/https?:\/\/[^"']*three/i.test(html));
  ok('引的是本地 vendor 路径', /\.\/vendor\/three\.module\.min\.js/.test(html));
  ok('使用 ES module 方式引入', /<script type="module">/.test(html));

  // ---------- 2. 抽出场景构建段 ----------
  const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  if (!m) { ok('能抽出模块脚本', false); return finish(); }
  const script = m[1];

  const a = script.indexOf('/* ===================== 三渲二材质工具');
  const b = script.indexOf('/* ===================== 渲染（按需');
  ok('能定位场景构建段', a > 0 && b > a, a > 0 && b > a ? '' : '标记被改动');

  const body = script.slice(a, b);

  // ---------- 3. 在 Node 里跑起来 ----------
  console.log('\n场景构建（Node 内实跑）');
  const stub = `
import * as THREE from ${JSON.stringify(pathToFileURL(THREE_PATH).href)};
function ctx2d(){
  return {
    fillStyle:'', font:'', textAlign:'', textBaseline:'',
    fillRect(){}, beginPath(){}, arc(){}, fill(){}, fillText(){}, moveTo(){},
    arcTo(){}, closePath(){}, stroke(){}, save(){}, restore(){},
    measureText(){ return { width: 10 }; },
    createRadialGradient(){ return { addColorStop(){} }; }
  };
}
globalThis.document = {
  createElement(){ return { width:0, height:0, getContext(){ return ctx2d(); } }; },
  getElementById(){ return { style:{}, textContent:'', innerHTML:'' }; }
};
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(29, 420/260, 0.1, 60);
camera.position.set(1.35, 2.75, 5.15);
`;

  const probe = `
export const __probe = { scene, camera, THREE };
`;

  const file = path.join(os.tmpdir(), 'pet-scene-verify-' + Date.now() + '.mjs');
  fs.writeFileSync(file, stub + body + probe, 'utf8');

  let mod;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (e) {
    ok('场景能构建（无异常）', false, e.message);
    try { fs.unlinkSync(file); } catch (_){}
    return finish();
  }
  ok('场景能构建（无异常）', true);

  const { scene, camera, THREE } = mod.__probe;

  // ---------- 4. 统计 ----------
  let meshes = 0, tris = 0, outlineCount = 0, toonCount = 0;
  const lights = [];
  scene.traverse(o => {
    if (o.isMesh) {
      meshes++;
      if (o.material && o.material.isShaderMaterial) outlineCount++;
      if (o.material && o.material.isMeshToonMaterial) toonCount++;
      const g = o.geometry;
      const idx = g.index ? g.index.count : 0;
      const pos = g.attributes.position ? g.attributes.position.count : 0;
      tris += Math.floor((idx || pos) / 3);
    }
    if (o.isLight) lights.push(o);
  });

  console.log('\n规模');
  ok('Mesh 数量在合理区间（100~400）', meshes > 100 && meshes < 400, '实际 ' + meshes);
  ok('三角面 < 50000（微缩场景够用）', tris > 0 && tris < 50000, '实际 ' + tris);
  ok('有三渲二 toon 材质', toonCount > 0, '实际 ' + toonCount);
  ok('有描边（背面外扩 shader）', outlineCount > 0, '实际 ' + outlineCount);

  // ---------- 5. 灯光 ----------
  console.log('\n灯光（外冷内暖）');
  const byHex = hex => lights.filter(l => l.color && l.color.getHexString() === hex);
  ok('店内主灯 #FFD9A0 有 2 盏', byHex('ffd9a0').length === 2, '实际 ' + byHex('ffd9a0').length);
  ok('冷柜冷光 #CFE8FF 存在', byHex('cfe8ff').length >= 1);
  ok('门外冷蓝 #7C93C9 存在', byHex('7c93c9').length >= 1);
  ok('环境光存在', lights.some(l => l.type === 'AmbientLight'));
  const shadowLight = lights.filter(l => l.castShadow);
  ok('有灯投影（猫脚下有影子）', shadowLight.length >= 1, '实际 ' + shadowLight.length);

  // ---------- 6. 小猫 ----------
  console.log('\n小猫');
  /* 猫的落点写在页面的 CAT_POS 里，这里读出来，避免校验脚本和页面各写一份坐标 */
  const posMatch = script.match(/const CAT_POS\s*=\s*\{\s*x:\s*(-?[\d.]+)\s*,\s*z:\s*(-?[\d.]+)\s*\}/);
  ok('页面里能找到 CAT_POS 落点常量', !!posMatch);
  const CAT_POS = posMatch ? { x: Number(posMatch[1]), z: Number(posMatch[2]) } : { x: 0.2, z: 0.9 };

  const catRoot = scene.children.find(c =>
    c.type === 'Group' &&
    Math.abs(c.position.x - CAT_POS.x) < 0.001 &&
    Math.abs(c.position.z - CAT_POS.z) < 0.001
  );
  ok('猫是独立 Group 放在店内', !!catRoot);

  if (catRoot) {
    const bb = new THREE.Box3().setFromObject(catRoot);
    const size = bb.getSize(new THREE.Vector3());
    /* 基础模型 0.416m（规格 420mm），页面再乘 CAT_SCALE 让它在小画布里读得清。
       这里按「基础尺寸 × 缩放」验，缩放系数从页面读，避免两处各写一份。 */
    const scaleMatch = script.match(/const CAT_SCALE\s*=\s*([\d.]+)/);
    const CAT_SCALE = scaleMatch ? Number(scaleMatch[1]) : 1;
    ok('页面里有 CAT_SCALE 缩放常量', !!scaleMatch);
    const expectH = 0.416 * CAT_SCALE;
    ok('猫高 = 基础 0.416m × 缩放 ' + CAT_SCALE, near(size.y, expectH, 0.03),
      '实际 ' + size.y.toFixed(3) + '，期望 ' + expectH.toFixed(3));
    ok('猫宽 < 高（不是扁的）', size.x < size.y, size.x.toFixed(3) + ' vs ' + size.y.toFixed(3));
    ok('猫落地（包围盒底部 ≈ 0）', Math.abs(bb.min.y) < 0.02, '底部 ' + bb.min.y.toFixed(4));

    // 眼睛：必须是竖长圆角矩形（胶囊），不是圆
    const capsules = [];
    catRoot.children.forEach(o => {
      if (o.isMesh && o.geometry.type === 'CapsuleGeometry' && Math.abs(o.position.y - 0.2935) < 0.002) {
        capsules.push(o);
      }
    });
    ok('眼睛用胶囊（竖长圆角矩形）', capsules.length >= 2, '找到 ' + capsules.length);
    if (capsules.length >= 1) {
      const p = capsules[0].geometry.parameters;
      const h = (p.length || 0) + 2 * (p.radius || 0);
      const w = 2 * (p.radius || 0);
      ok('眼睛是竖长的（高 > 宽）', h > w * 1.5, '高 ' + h.toFixed(4) + ' 宽 ' + w.toFixed(4));
    }

    // 左右对称（局部坐标，不受整只猫朝向影响）
    const eyeX = capsules.map(o => o.position.x).sort((x, y) => x - y);
    if (eyeX.length >= 2) {
      ok('眼睛左右对称', Math.abs(eyeX[0] + eyeX[eyeX.length - 1]) < 0.0005,
        eyeX.map(v => v.toFixed(4)).join(' / '));
    }
    const blush = catRoot.children.filter(o => o.isMesh && o.geometry.type === 'CircleGeometry');
    ok('有腮红（≥2 个圆点）', blush.length >= 2, '实际 ' + blush.length);
    if (blush.length >= 2) {
      const bx = blush.map(o => o.position.x).sort((x, y) => x - y);
      ok('腮红左右对称', Math.abs(bx[0] + bx[bx.length - 1]) < 0.0005,
        bx.map(v => v.toFixed(4)).join(' / '));
    }

    // 五官必须露在头球之外，不能被头挡住
    const HEAD = { cy: 0.285, cz: 0.012, a: 0.098 * 1.06, b: 0.098, c: 0.098 };
    function headSurfaceZ(x, y) {
      const dx = x / HEAD.a, dy = (y - HEAD.cy) / HEAD.b;
      const k = 1 - dx * dx - dy * dy;
      if (k <= 0.0001) return null;
      return HEAD.cz + HEAD.c * Math.sqrt(k);
    }
    const faceParts = [
      ['左眼', -0.0443, 0.2935], ['右眼', 0.0443, 0.2935],
      ['左腮红', -0.0688, 0.2599], ['右腮红', 0.0688, 0.2599]
    ];
    let buried = 0;
    faceParts.forEach(([name, x, y]) => {
      const hz = headSurfaceZ(x, y);
      if (hz === null) return;
      let front = -9;
      catRoot.children.forEach(o => {
        if (!o.isMesh) return;
        if (Math.abs(o.position.x - x) < 0.006 && Math.abs(o.position.y - y) < 0.006) {
          front = Math.max(front, o.position.z);
        }
      });
      if (front <= hz) { buried++; console.log('      ' + name + ' 被埋：表面 ' + hz.toFixed(4) + ' 实际 ' + front.toFixed(4)); }
    });
    ok('五官全部露在脸外（没被头球挡住）', buried === 0, buried + ' 处被埋');

    // 猫的描边必须是棕色，不是黑
    const brown = catRoot.children.filter(o => o.isMesh && o.material && o.material.uniforms &&
      o.material.uniforms.uColor && o.material.uniforms.uColor.value.getHexString() === '603020');
    ok('猫描边是 #603020 棕色', brown.length > 0, '实际 ' + brown.length + ' 个');
  }

  // ---------- 7. 场景元素 ----------
  console.log('\n店内陈设');
  const types = {};
  scene.traverse(o => { if (o.isMesh) types[o.geometry.type] = (types[o.geometry.type] || 0) + 1; });
  ok('有货架商品（大量 Box）', (types.BoxGeometry || 0) > 60, '实际 Box ' + (types.BoxGeometry || 0));
  ok('有冷柜冷饮（圆柱）', (types.CylinderGeometry || 0) > 8, '实际 ' + (types.CylinderGeometry || 0));
  ok('有吊灯', (types.CylinderGeometry || 0) > 2);

  // ---------- 8. 机位 ----------
  console.log('\n机位');
  ok('FOV 在 28~32°（微缩压缩感）', camera.fov >= 28 && camera.fov <= 32, '实际 ' + camera.fov);
  ok('相机在店外上方（y > 2.0）', camera.position.y > 2.0, 'y=' + camera.position.y.toFixed(2));
  ok('画布宽高比 420:260', near(camera.aspect, 420 / 260, 1e-6), '实际 ' + camera.aspect.toFixed(4));

  // ---------- 8b. 构图（猫在画面里要读得清，房间要完整） ----------
  console.log('\n构图');
  if (catRoot) {
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    scene.updateMatrixWorld(true);

    function projectBox(box) {
      const xs = [], ys = [];
      const corners = [
        [box.min.x, box.min.y, box.min.z], [box.max.x, box.min.y, box.min.z],
        [box.min.x, box.max.y, box.min.z], [box.max.x, box.max.y, box.min.z],
        [box.min.x, box.min.y, box.max.z], [box.max.x, box.min.y, box.max.z],
        [box.min.x, box.max.y, box.max.z], [box.max.x, box.max.y, box.max.z]
      ];
      corners.forEach(([x, y, z]) => {
        const v = new THREE.Vector3(x, y, z).project(camera);
        xs.push(v.x); ys.push(v.y);
      });
      return { w: (Math.max(...xs) - Math.min(...xs)) / 2, h: (Math.max(...ys) - Math.min(...ys)) / 2 };
    }

    const catBox = new THREE.Box3().setFromObject(catRoot);
    const catProj = projectBox(catBox);
    const catPxH = catProj.h * 260;
    ok('猫在画布上高度 ≥ 70px（五官读得清）', catPxH >= 70, '实际 ' + catPxH.toFixed(0) + 'px');
    ok('猫占画面高度 25%~45%（是主角但不挤满）', catPxH / 260 >= 0.25 && catPxH / 260 <= 0.45,
      '实际 ' + (catPxH / 260 * 100).toFixed(0) + '%');

    const roomBox = new THREE.Box3(new THREE.Vector3(-2, 0, -1.5), new THREE.Vector3(2, 2.4, 1.5));
    const roomProj = projectBox(roomBox);
    ok('房间轻微出血但不失控（宽 110%~145%）',
      roomProj.w * 100 >= 110 && roomProj.w * 100 <= 145,
      '实际 ' + (roomProj.w * 100).toFixed(0) + '%');
  }

  // ---------- 8c. 猫不能穿进家具 ----------
  console.log('\n穿模');
  if (catRoot) {
    const catBox = new THREE.Box3().setFromObject(catRoot);
    /* 地板与接触阴影本来就和猫相交，排除掉 */
    const skipGeom = new Set(['PlaneGeometry']);
    const pierced = [];
    scene.children.forEach(o => {
      if (o === catRoot) return;
      if (!(o.isMesh || o.type === 'Group')) return;
      if (o.isMesh && skipGeom.has(o.geometry.type)) return;
      const b = new THREE.Box3().setFromObject(o);
      /* 地板：范围覆盖整个房间且很薄，跳过 */
      if (o.isMesh && o.geometry.type === 'BoxGeometry') {
        const sz = b.getSize(new THREE.Vector3());
        if (sz.x > 3.5 && sz.y < 0.2) return;
      }
      if (catBox.intersectsBox(b)) pierced.push(o.geometry ? o.geometry.type : 'Group');
    });
    ok('猫没有穿进家具（柜台 / 货架 / 冷柜）', pierced.length === 0,
      pierced.length ? '穿进：' + pierced.join(', ') : '');
  }

  // ---------- 9. 性能约束 ----------
  console.log('\n性能约束');
  ok('静止时不持续重绘（无 requestAnimationFrame 主循环）',
    !/requestAnimationFrame\s*\(\s*loop/.test(script), '发现无限循环');
  ok('按需渲染函数存在', /function render\s*\(/.test(script));
  ok('像素比有上限（不超过 2）', /setPixelRatio\(\s*Math\.min\([^)]*,\s*2\s*\)\s*\)/.test(script));

  // ---------- 10. 不越界 ----------
  console.log('\n边界');
  ok('只动 petdemo 目录（未引入其它业务模块）',
    !/from\s+['"](?!\.\/vendor|three)/.test(script.replace(/from\s+['"]\.\/vendor\/three\.module\.min\.js['"]/g, '')));

  try { fs.unlinkSync(file); } catch (_){}
  finish();
}

function finish() {
  console.log('\n' + '='.repeat(52));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) {
    console.log('\n失败项：');
    fails.forEach(f => console.log('  · ' + f));
    process.exitCode = 1;
  } else {
    console.log('PET_SCENE PASS');
  }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
