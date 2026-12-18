/*
  把下载的 GLB 猫单独渲染成 PNG，四个角度拼一张，用来判断：
  造型是不是 Q 版、贴图在三渲二下好不好看、朝向对不对。
  用法：node scripts/cat-preview.cjs .tmp/catdl/cute2.glb .tmp/cat-look.png
*/
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { SoftRenderer } = require('./lib/softrender.cjs');
const { SoftCanvas } = require('./lib/softcanvas.cjs');
const GLB = require('./lib/glbmesh.cjs');
const Jimp = require('jimp');

const ROOT = path.join(__dirname, '..');
const GRAD_CSS = ['#4a4a52', '#9a9aa6', '#ffffff'];

function toonGradient(THREE, makeCanvas) {
  const cv = makeCanvas(64, 4);
  const g = cv.getContext('2d');
  const cols = GRAD_CSS;
  const w = 64 / cols.length;
  cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(Math.floor(i * w), 0, Math.ceil(w), 4); });
  const t = new THREE.Texture(cv);
  t.needsUpdate = true;
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

(async () => {
  const glbPath = process.argv[2] || path.join(ROOT, '.tmp/catdl/cute2.glb');
  const outPath = process.argv[3] || path.join(ROOT, '.tmp/cat-look.png');
  const flipV = process.argv.includes('--flipv');

  globalThis.document = {
    createElement: (t) => (t === 'canvas' ? new SoftCanvas(1, 1) : { style: {} }),
    getElementById: () => ({ style: {}, textContent: '', innerHTML: '' })
  };
  const THREE = await import(pathToFileURL(path.join(ROOT, 'public/petdemo/vendor/three.module.min.js')).href);
  const makeCanvas = (w, h) => new SoftCanvas(w, h);

  const built = await GLB.buildMesh(THREE, glbPath, { Jimp, flipV });
  const geo = built.geometry;
  const bb0 = geo.boundingBox;
  const size0 = bb0.getSize(new THREE.Vector3());
  /* 归一化到 0.49m 高、落在地面、水平居中——不同模型才能同框对比 */
  const k = 0.49 / size0.y;
  geo.translate(-(bb0.min.x + bb0.max.x) / 2, -bb0.min.y, -(bb0.min.z + bb0.max.z) / 2);
  geo.scale(k, k, k);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const bb = geo.boundingBox;
  console.log('原始 高' + size0.y.toFixed(3) + 'm → 缩放 x' + k.toFixed(3), '归一化后', bb.getSize(new THREE.Vector3()).toArray().map(v => v.toFixed(3)).join('x'));
  console.log('三角面', geo.index.count / 3, ' 贴图', built.tex ? built.tex.width + 'x' + built.tex.height : '无');

  const grad = toonGradient(THREE, makeCanvas);
  const solid = process.argv.includes('--solid');
  const mat = new THREE.MeshToonMaterial({ color: solid ? 0xfbfaf7 : 0xffffff, gradientMap: grad });
  if (built.tex && !solid) {
    /* 软渲染器从 map.image 取像素：需要有 buf 和 toTexture() */
    mat.map = { image: built.tex };
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;

  /* 描边：反向外扩壳。用平滑法线，避免硬边开裂 */
  const outlineMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { uColor: { value: new THREE.Color('#2b2c34') }, uThick: { value: 0.006 } },
    vertexShader: `
      attribute vec3 onormal;
      uniform float uThick;
      void main(){
        vec3 n = normalize(onormal);
        vec3 p = position + n * uThick;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      void main(){ gl_FragColor = vec4(uColor, 1.0); }`
  });
  outlineMat.userData.isOutline = true;
  outlineMat.userData.soft = { baseColor: [0.026, 0.028, 0.038], lit: false };

  const W = 300, H = 340;
  const views = [
    ['front', [0, 0.26, 1.15]],
    ['q34', [0.82, 0.36, 0.86]],
    ['side', [1.15, 0.28, 0.02]],
    ['back', [0, 0.3, -1.15]]
  ];

  const tiles = [];
  for (const [name, pos] of views) {
    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const key = new THREE.DirectionalLight(0xffe8c8, 1.05);
    key.position.set(2.2, 3.0, 2.6);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9ab4e0, 0.5);
    fill.position.set(-2.4, 1.2, 1.0);
    scene.add(fill);

    scene.add(mesh);

    const cam = new THREE.PerspectiveCamera(32, W / H, 0.05, 40);
    cam.position.set(pos[0], pos[1], pos[2]);
    cam.lookAt(0, 0.24, 0);
    cam.updateMatrixWorld(true);

    const r = new SoftRenderer(THREE, W, H);
    r.prepare(scene);
    r.clear([0.14, 0.145, 0.16]);
    r.render(scene, cam, {});
    const p = path.join(ROOT, '.tmp/catdl', 'view-' + name + '.png');
    await r.toPNG(p);
    tiles.push({ name, p });
    console.log('  ' + name + ' 完成');
  }

  /* 拼一张横向对比图 */
  const imgs = await Promise.all(tiles.map(t => Jimp.read(t.p)));
  const sheet = new Jimp(W * imgs.length, H + 22, 0x1b1c20ff);
  imgs.forEach((im, i) => sheet.composite(im, i * W, 22));
  await sheet.writeAsync(outPath);
  console.log('拼接图:', outPath);
})().catch(e => { console.error('失败:', e.message); process.exit(1); });
