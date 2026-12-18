/* 雨夜便利店 · 场景定义（浏览器与 Node 预览共用）
 *
 * 设计依据：用户给的参考图（MiniMax-M4 生成的雨夜便利店 3D 网页）。
 * 关键不是"画得细"，而是这几件事做对：
 *   1. 暗蓝湿夜里一个发光的暖盒子 —— 室外冷、室内暖，对比是全部
 *   2. 长焦（FOV 21°）+ 远机位 —— 微缩模型感来自透视压缩，不是俯视
 *   3. 湿沥青反射 —— 招牌、售货机、橱窗的暖光全部倒映在地上
 *   4. 真实字体的招牌 —— 不是色块
 *   5. 玻璃橱窗里看得见货架纵深
 *
 * 小猫是按 momo-final.png 逐像素量出来的比例重建的方块 Q 版，不是圆球。
 * 局部坐标：脚底 y=0，总高 = S。S = CAT_H（世界单位）。
 */

export const SPEC = {
  W: 520, H: 320,
  CAM: { pos: [-2.4, 1.9, 13.0], look: [-0.1, 0.82, 0], fov: 21 },
  STORE: { x0: -3.5, x1: 3.5, z0: -4.2, z1: 0, h: 3.05 },
  FASCIA: { y0: 2.28, y1: 3.06, x0: -3.45, x1: 3.45, z: 0.10 },
  AWNING: { y: 2.14, z0: 0.10, z1: 1.15 },
  SIDEWALK: { z0: 0, z1: 2.3, h: 0.09 },
  RAIL: { z: 2.45, h: 0.95 },
  CAT: { x: 0.85, z: 3.6, h: 1.15, rotY: -0.25 },
  /* 猫的配色：从 momo-final.png 实测 */
  CAT_COL: {
    white: '#FFFFFF', outline: '#603020', ear: '#534D48',
    bib: '#ED8975', eye: '#3664AA', mouth: '#503020'
  }
};

export function buildScene(THREE, env){
  const { makeCanvas, H } = env;
  const S = SPEC;

  /* ---------- 工具 ---------- */
  const camPos = new THREE.Vector3(S.CAM.pos[0], S.CAM.pos[1], S.CAM.pos[2]);
  const tanHalf = Math.tan(S.CAM.fov * Math.PI / 360);
  /* 屏幕像素 → 世界长度（按该点到相机的距离），保证全场景描边线宽一致 */
  const pxWorld = (px, p) => px * (2 * camPos.distanceTo(p) * tanHalf) / H;

  function mulberry32(a){
    return function(){
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const rnd = mulberry32(20261204);

  /* 三渲二 3 段色阶 */
  const gradData = new Uint8Array([92, 176, 255]);
  const GRAD = new THREE.DataTexture(gradData, 3, 1, THREE.RedFormat);
  GRAD.minFilter = THREE.NearestFilter;
  GRAD.magFilter = THREE.NearestFilter;
  GRAD.needsUpdate = true;

  const toon = (color, o) => new THREE.MeshToonMaterial(Object.assign({
    color: new THREE.Color(color), gradientMap: GRAD
  }, o || {}));

  /* 描边用的平滑法线：硬边模型直接沿法线外扩会在角上裂开，
     按位置合并顶点后取平均法线，外扩才连续。 */
  function addSmoothNormals(geo){
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    if (!pos || !nor) return;
    const map = new Map();
    const key = (x, y, z) => Math.round(x * 4000) + '_' + Math.round(y * 4000) + '_' + Math.round(z * 4000);
    for (let i = 0; i < pos.count; i++){
      const k = key(pos.getX(i), pos.getY(i), pos.getZ(i));
      let e = map.get(k);
      if (!e){ e = [0, 0, 0]; map.set(k, e); }
      e[0] += nor.getX(i); e[1] += nor.getY(i); e[2] += nor.getZ(i);
    }
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++){
      const e = map.get(key(pos.getX(i), pos.getY(i), pos.getZ(i)));
      const l = Math.hypot(e[0], e[1], e[2]) || 1;
      out[i * 3] = e[0] / l; out[i * 3 + 1] = e[1] / l; out[i * 3 + 2] = e[2] / l;
    }
    geo.setAttribute('onormal', new THREE.BufferAttribute(out, 3));
  }

  function outlineMat(color, thick){
    return new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uT: { value: thick } },
      vertexShader: `
        attribute vec3 onormal;
        uniform float uT;
        void main(){
          vec3 p = position + normalize(onormal) * uT;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        void main(){ gl_FragColor = vec4(uColor, 1.0); }`,
      side: THREE.BackSide
    });
  }

  /* 统一出口。opt.px = 描边屏幕像素宽度；opt.lineDiv = 父级缩放（换算到物体空间） */
  function add(parent, geo, opt){
    const o = opt || {};
    if (o.scale) geo.scale(o.scale[0], o.scale[1], o.scale[2]);
    const mesh = new THREE.Mesh(geo, o.mat || toon(o.color, o.matOpt));
    if (o.pos) mesh.position.set(o.pos[0], o.pos[1], o.pos[2]);
    if (o.rot) mesh.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
    mesh.castShadow = o.cast !== false;
    mesh.receiveShadow = o.receive !== false;
    parent.add(mesh);
    if (o.line !== false && o.px){
      const wp = new THREE.Vector3();
      if (o.pos) wp.set(o.pos[0], o.pos[1], o.pos[2]);
      mesh.getWorldPosition(wp);
      addSmoothNormals(geo);
      const line = new THREE.Mesh(geo, outlineMat(o.lineColor || '#20262E', pxWorld(o.px, wp) / (o.lineDiv || 1)));
      line.position.copy(mesh.position);
      line.rotation.copy(mesh.rotation);
      line.castShadow = false; line.receiveShadow = false;
      line.userData.isOutline = true;
      parent.add(line);
    }
    return mesh;
  }

  /* 超椭圆轮廓：wb 底部宽、wt 顶部宽、h 高。n 越大越方。 */
  function superShape(wb, wt, h, n, seg){
    const pts = [];
    const ex = 2 / n;
    for (let i = 0; i < seg; i++){
      const t = i / seg * Math.PI * 2;
      const c = Math.cos(t), s = Math.sin(t);
      const x = Math.sign(c) * Math.pow(Math.abs(c), ex);
      const y = Math.sign(s) * Math.pow(Math.abs(s), ex);
      const half = (wb + (wt - wb) * ((y + 1) / 2)) / 2;
      pts.push(new THREE.Vector2(x * half, y * h / 2));
    }
    return new THREE.Shape(pts);
  }

  /* 圆角板：把 2D 轮廓挤出成有厚度、带倒角的"玩具块" */
  function slab(shape, depth, bevel){
    const b = bevel || 0;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.001, depth - b * 2),
      bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 1
    });
    geo.translate(0, 0, -(depth - b * 2) / 2);
    return geo;
  }

  function rrectShape(w, h, r){
    const s = new THREE.Shape();
    const x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
    return s;
  }

  /* ---------- 场景根 ---------- */
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(S.CAM.fov, S.W / S.H, 0.5, 80);
  camera.position.copy(camPos);
  camera.lookAt(S.CAM.look[0], S.CAM.look[1], S.CAM.look[2]);

  const G = S.STORE, F = S.FASCIA, AW = S.AWNING, SW = S.SIDEWALK;

  /* ===================== 地面 ===================== */
  /* 湿沥青：自定义着色器，采样镜像相机渲染出来的画面做反射 */
  const roadTex = (() => {
    const cv = makeCanvas(1024, 512);
    const g = cv.getContext('2d');
    g.fillStyle = '#1B222C'; g.fillRect(0, 0, 1024, 512);
    const r2 = mulberry32(77);
    /* 平面 30×14m，v=1 在 z=2.3（路缘）、v=0 在 z=16.3（相机身后）。
       画面里只看得到 z 2.3~6.02，对应贴图 y 0~136 行——
       车道线和积水必须画在这一段，否则等于没画。 */
    for (let i = 0; i < 90; i++){
      const x = r2() * 1024, y = r2() * 140, w = 30 + r2() * 120, h = 4 + r2() * 12;
      g.fillStyle = 'rgba(255,255,255,' + (0.014 + r2() * 0.024).toFixed(3) + ')';
      g.fillRect(x, y, w, h);
    }
    /* 车道线：z≈5 处 */
    g.fillStyle = 'rgba(214,222,232,0.5)';
    [380, 500, 620].forEach(x => g.fillRect(x, 92, 84, 11));
    /* 积水：更深，映得更清楚 */
    for (let i = 0; i < 7; i++){
      const x = 200 + r2() * 640, y = 24 + r2() * 100, rx = 50 + r2() * 100, ry = 8 + r2() * 16;
      g.fillStyle = 'rgba(6,8,13,0.55)';
      g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill();
    }
    return cv;
  })();

  const groundMat = new THREE.ShaderMaterial({
    uniforms: {
      tReflect: { value: null },
      uTexMatrix: { value: new THREE.Matrix4() },
      uBase: { value: new THREE.Color('#1B222C') },
      uStrength: { value: 0.44 },
      tBase: { value: null }
    },
    vertexShader: `
      uniform mat4 uTexMatrix;
      varying vec4 vProj;
      varying vec2 vUv;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vProj = uTexMatrix * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform sampler2D tReflect;
      uniform sampler2D tBase;
      uniform vec3 uBase;
      uniform float uStrength;
      varying vec4 vProj;
      varying vec2 vUv;
      void main(){
        vec3 base = uBase;
        #ifdef USE_BASE_TEX
          base = texture2D(tBase, vUv).rgb;
        #endif
        vec2 uv = vProj.xy / vProj.w;
        /* 湿地面反射是竖向拉长的：多采几次往下偏移 */
        vec3 r = texture2D(tReflect, uv).rgb * 0.30
               + texture2D(tReflect, uv + vec2(0.0, 0.016)).rgb * 0.26
               + texture2D(tReflect, uv + vec2(0.0, 0.036)).rgb * 0.20
               + texture2D(tReflect, uv + vec2(0.0, 0.060)).rgb * 0.14
               + texture2D(tReflect, uv + vec2(0.0, 0.090)).rgb * 0.10;
        vec3 c = base + r * uStrength;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    defines: { USE_BASE_TEX: '' }
  });
  groundMat.userData.soft = {
    kind: 'reflect', baseColor: [0.0113, 0.0152, 0.0252], strength: 0.44, tex: null
  };
  const road = new THREE.Mesh(new THREE.PlaneGeometry(30, 14), groundMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, SW.z1 + 7);
  road.receiveShadow = true;
  road.userData.noMirror = true;
  scene.add(road);
  groundMat.uniforms.tBase.value = new THREE.CanvasTexture(roadTex);
  groundMat.uniforms.tBase.value.colorSpace = THREE.SRGBColorSpace;

  /* 人行道：浅冷灰，砖缝 */
  const walkTex = (() => {
    const cv = makeCanvas(1024, 256);
    const g = cv.getContext('2d');
    g.fillStyle = '#96A0AE'; g.fillRect(0, 0, 1024, 256);
    g.strokeStyle = 'rgba(40,48,60,0.42)'; g.lineWidth = 3;
    for (let i = 0; i <= 16; i++){ g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 256); g.stroke(); }
    for (let j = 0; j <= 4; j++){ g.beginPath(); g.moveTo(0, j * 64); g.lineTo(1024, j * 64); g.stroke(); }
    return cv;
  })();
  const walkMat = toon('#FFFFFF', { map: (() => {
    const t = new THREE.CanvasTexture(walkTex); t.colorSpace = THREE.SRGBColorSpace; return t;
  })() });
  const walk = new THREE.Mesh(new THREE.BoxGeometry(18, SW.h, SW.z1 - SW.z0), walkMat);
  walk.position.set(0, SW.h / 2, (SW.z0 + SW.z1) / 2);
  walk.receiveShadow = true;
  walk.castShadow = false;
  scene.add(walk);
  /* 路缘石 */
  add(scene, new THREE.BoxGeometry(18, SW.h + 0.02, 0.10), {
    color: '#59616E', pos: [0, (SW.h + 0.02) / 2, SW.z1 + 0.05], line: false, cast: false
  });

  /* ===================== 建筑 ===================== */
  const WALL = '#39424E';
  /* 注意：这里不能放一个覆盖整个正面的"主体盒"——
     它的前表面在 z=0，会把店内（z<0）全部挡住，橱窗就成了黑洞。
     正面的遮挡只由两侧立柱、踢脚、招牌、雨棚这四样组成。 */
  void WALL;
  /* 两侧立柱 */
  [-1, 1].forEach(s => {
    add(scene, new THREE.BoxGeometry(0.22, G.h, 0.34), {
      color: '#2A303A', pos: [s * (G.x1 - 0.11), G.h / 2, 0.07], px: 1.2, cast: true
    });
  });
  /* 踢脚 */
  add(scene, new THREE.BoxGeometry(G.x1 - G.x0 - 0.44, 0.10, 0.06), {
    color: '#2A303A', pos: [0, 0.05, 0.02], line: false, cast: false
  });
  /* 楼上（画面顶部只露一点） */
  add(scene, new THREE.BoxGeometry(G.x1 - G.x0, 2.6, 4.0), {
    color: '#454E5C', pos: [0, G.h + 1.3, -2.1], line: false, cast: false
  });

  /* ---------- 夜空与两侧邻楼（画面边缘会露出，不能空着） ---------- */
  const skyTex = (() => {
    const cv = makeCanvas(64, 512);
    const g = cv.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 512);
    grd.addColorStop(0, '#070B14');
    grd.addColorStop(0.55, '#101A2C');
    grd.addColorStop(1, '#1D2B44');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 512);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, toneMapped: false });
  skyMat.userData.soft = { kind: 'flat', gain: 1.0 };
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(60, 22), skyMat);
  sky.position.set(0, 10, -9);
  scene.add(sky);

  /* 邻楼：暗色，零星亮窗 */
  function neighbor(x0, x1, h, col, seed){
    const g = new THREE.Group();
    add(g, new THREE.BoxGeometry(x1 - x0, h, 4.0), {
      color: col, pos: [(x0 + x1) / 2, h / 2, -2.1], px: 1.1, cast: false
    });
    const r = mulberry32(seed);
    for (let wy = 1.3; wy < h - 0.6; wy += 1.25){
      for (let wx = x0 + 0.6; wx < x1 - 0.5; wx += 0.95){
        const lit = r() < 0.34;
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(0.5, 0.62),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(lit ? (r() < 0.7 ? '#FFD9A0' : '#BFD8FF') : '#141C28'), toneMapped: false
          })
        );
        m.material.userData.soft = { kind: 'flat', gain: lit ? 1.0 : 1.0 };
        m.position.set(wx, wy, -0.08);
        g.add(m);
      }
    }
    scene.add(g);
  }
  neighbor(-9.2, -3.62, 6.4, '#2C343F', 301);
  neighbor(3.62, 9.2, 5.2, '#333B47', 302);

  /* 右上角的红灯（参考图里有，夜里的一点红） */
  const redLamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 14, 10),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FF3B2E'), toneMapped: false })
  );
  redLamp.material.userData.soft = { kind: 'flat', gain: 1.5 };
  redLamp.position.set(3.9, 3.55, 0.1);
  scene.add(redLamp);

  /* ---------- 招牌灯箱 ---------- */
  const signTex = (() => {
    const cw = 2048, ch = 232;
    const cv = makeCanvas(cw, ch);
    const g = cv.getContext('2d');
    g.fillStyle = '#FBFCFA'; g.fillRect(0, 0, cw, ch);
    /* 底部绿腰线 */
    g.fillStyle = '#3E9E68'; g.fillRect(0, ch - 34, cw, 34);

    /* 绿色圆标 + 白伞 */
    const cx = 148, cy = 100, cr = 76;
    g.fillStyle = '#3E9E68';
    g.beginPath(); g.arc(cx, cy, cr, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#FFFFFF';
    g.beginPath(); g.arc(cx, cy - 4, 44, Math.PI, 0); g.fill();       /* 伞面 */
    g.beginPath();
    g.moveTo(cx - 44, cy - 4);
    g.quadraticCurveTo(cx - 33, cy + 12, cx - 22, cy - 4);
    g.quadraticCurveTo(cx - 11, cy + 12, cx, cy - 4);
    g.quadraticCurveTo(cx + 11, cy + 12, cx + 22, cy - 4);
    g.quadraticCurveTo(cx + 33, cy + 12, cx + 44, cy - 4);
    g.fill();
    g.fillRect(cx - 3, cy - 6, 6, 44);                                 /* 伞柄 */
    g.beginPath(); g.arc(cx - 11, cy + 38, 11, 0, Math.PI); g.fill();  /* 钩 */

    /* 主标题：あまやどり（雨宿り） */
    g.fillStyle = '#2F8F5B';
    g.font = '700 126px "Hiragino Sans","Yu Gothic","Meiryo","Microsoft YaHei","Noto Sans JP",sans-serif';
    g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText('あまやどり', 262, 96);

    /* 右侧英文 + 中文小字 */
    g.fillStyle = '#6E7B74';
    g.font = '600 40px "Helvetica Neue",Arial,sans-serif';
    g.fillText('CONVENIENCE STORE', 1040, 62);
    g.fillStyle = '#3E9E68';
    g.font = '500 33px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
    g.fillText('年中無休 · 24時間営業', 1040, 120);

    /* 24H 角标 */
    const bx = 1730, by = 40, bw = 220, bh = 108;
    g.fillStyle = '#EFA23C';
    g.beginPath(); g.roundRect(bx, by, bw, bh, 22); g.fill();
    g.fillStyle = '#FFFFFF';
    g.font = '700 74px "Helvetica Neue",Arial,sans-serif';
    g.textAlign = 'center';
    g.fillText('24H', bx + bw / 2, by + bh / 2 + 3);

    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  })();
  const fw = F.x1 - F.x0, fh = F.y1 - F.y0;
  const signMat = new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false });
  signMat.userData.soft = { kind: 'flat', gain: 1.0 };
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), signMat);
  /* z 必须明显大于外框前表面（0.07+0.06=0.13），否则共面深度冲突，
     招牌会出一条条竖纹。 */
  sign.position.set((F.x0 + F.x1) / 2, (F.y0 + F.y1) / 2, F.z + 0.05);
  scene.add(sign);
  /* 灯箱外框 */
  add(scene, new THREE.BoxGeometry(fw + 0.10, fh + 0.10, 0.12), {
    color: '#DDE2E6', pos: [(F.x0 + F.x1) / 2, (F.y0 + F.y1) / 2, F.z - 0.03], px: 1.2, cast: false
  });

  /* ---------- 雨棚 ---------- */
  add(scene, new THREE.BoxGeometry(G.x1 - G.x0 + 0.1, 0.09, AW.z1 - AW.z0), {
    color: '#2C7A57', pos: [0, AW.y + 0.045, (AW.z0 + AW.z1) / 2], px: 1.3, cast: true
  });
  /* 雨棚前沿的浅色收边 */
  add(scene, new THREE.BoxGeometry(G.x1 - G.x0 + 0.1, 0.05, 0.05), {
    color: '#3E9E68', pos: [0, AW.y + 0.03, AW.z1], line: false, cast: false
  });

  /* ===================== 店内（透过玻璃可见） ===================== */
  const IZ = -0.08;              /* 玻璃内侧 */
  const inner = new THREE.Group();
  scene.add(inner);
  const warm = (c, k) => toon(c, { emissive: new THREE.Color(c), emissiveIntensity: k === undefined ? 0.42 : k });

  /* 地面 */
  add(inner, new THREE.BoxGeometry(G.x1 - G.x0 - 0.4, 0.02, 4.0), {
    color: '#E9DEC9', pos: [0, SW.h + 0.01, -2.05], line: false, cast: false, mat: warm('#E9DEC9', 0.46)
  });
  /* 后墙 + 侧墙 */
  add(inner, new THREE.BoxGeometry(G.x1 - G.x0 - 0.4, G.h, 0.08), {
    color: '#F1E6D2', pos: [0, G.h / 2, -4.1], line: false, cast: false, mat: warm('#F1E6D2', 0.44)
  });
  [-1, 1].forEach(s => {
    add(inner, new THREE.BoxGeometry(0.08, G.h, 4.0), {
      color: '#F1E6D2', pos: [s * (G.x1 - 0.24), G.h / 2, -2.05], line: false, cast: false, mat: warm('#F1E6D2', 0.38)
    });
  });
  /* 天花 + 灯带 */
  add(inner, new THREE.BoxGeometry(G.x1 - G.x0 - 0.4, 0.06, 4.0), {
    color: '#F6F1E7', pos: [0, G.h - 0.05, -2.05], line: false, cast: false, mat: warm('#F6F1E7', 0.55)
  });
  [-2.2, -0.4, 1.4].forEach(x => {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.03, 3.2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFF7E2'), toneMapped: false })
    );
    strip.material.userData.soft = { kind: 'flat', gain: 1.35 };
    strip.position.set(x, G.h - 0.10, -2.05);
    inner.add(strip);
  });

  /* 货架：沿纵深方向的三组，颜色成块摆放（不是随机彩纸屑） */
  const PAL = ['#E5533D', '#F0A63C', '#F4D24A', '#5FB36A', '#3E9CC0', '#4C7FD8', '#B678D8', '#F2F2F0'];
  function shelf(x, z0, z1, seed){
    const g = new THREE.Group();
    const r = mulberry32(seed);
    const len = z1 - z0, h = 1.46, d = 0.52;
    const fr = '#6E5F55';
    add(g, new THREE.BoxGeometry(0.05, h, len), { color: fr, pos: [0, h / 2, len / 2], line: false, cast: false });
    add(g, new THREE.BoxGeometry(d, h, 0.05), { color: fr, pos: [0, h / 2, 0], line: false, cast: false });
    add(g, new THREE.BoxGeometry(d, h, 0.05), { color: fr, pos: [0, h / 2, len], line: false, cast: false });
    add(g, new THREE.BoxGeometry(0.03, h, len), { color: '#EFE6D6', pos: [0, h / 2, len / 2], line: false, cast: false });
    [0.30, 0.66, 1.02, 1.38].forEach((y, li) => {
      add(g, new THREE.BoxGeometry(d, 0.035, len), { color: fr, pos: [0, y, len / 2], line: false, cast: false });
      /* 每层：左右两侧各摆 3~4 组同色商品 */
      [-1, 1].forEach(side => {
        let z = 0.10;
        while (z < len - 0.14){
          const gw = 0.10 + r() * 0.05, gh = 0.15 + r() * 0.10, n = 3 + Math.floor(r() * 3);
          const col = PAL[Math.floor(r() * PAL.length)];
          for (let k = 0; k < n && z < len - 0.10; k++){
            add(g, new THREE.BoxGeometry(0.16, gh, gw), {
              color: col, pos: [side * (d / 2 - 0.10), y + 0.02 + gh / 2, z + gw / 2],
              line: false, cast: false, mat: warm(col, 0.42)
            });
            z += gw + 0.012;
          }
          z += 0.03;
        }
      });
      void li;
    });
    g.position.set(x, SW.h, z0);
    return g;
  }
  inner.add(shelf(-2.25, -3.7, -1.05, 11));
  inner.add(shelf(-0.55, -3.7, -1.05, 23));
  inner.add(shelf(1.15, -3.7, -1.25, 37));

  /* 靠窗杂志架：彩色封面 */
  const magTex = (() => {
    const cv = makeCanvas(512, 256);
    const g = cv.getContext('2d');
    g.fillStyle = '#F4EFE6'; g.fillRect(0, 0, 512, 256);
    const r = mulberry32(5);
    for (let row = 0; row < 3; row++){
      for (let c = 0; c < 7; c++){
        const col = PAL[Math.floor(r() * PAL.length)];
        g.fillStyle = col; g.fillRect(10 + c * 71, 12 + row * 82, 60, 70);
        g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(16 + c * 71, 20 + row * 82, 48, 14);
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(16 + c * 71, 56 + row * 82, 48, 8);
      }
    }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const magMat = new THREE.MeshBasicMaterial({ map: magTex, toneMapped: false });
  magMat.userData.soft = { kind: 'flat', gain: 0.92 };
  const mag = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.85), magMat);
  mag.position.set(-1.55, SW.h + 0.62, IZ - 0.06);
  inner.add(mag);
  add(inner, new THREE.BoxGeometry(1.78, 1.0, 0.10), {
    color: '#8C7A6C', pos: [-1.55, SW.h + 0.50, IZ - 0.12], px: 1.0, cast: false
  });

  /* 后墙冷柜：冷白光 */
  add(inner, new THREE.BoxGeometry(2.4, 1.75, 0.34), {
    color: '#DCE8EE', pos: [-1.2, SW.h + 0.875, -3.85], px: 1.0, cast: false, mat: warm('#DCE8EE', 0.42)
  });
  const fridgeGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.1, 1.35),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#D6EEFF'), toneMapped: false })
  );
  fridgeGlow.material.userData.soft = { kind: 'flat', gain: 1.15 };
  fridgeGlow.position.set(-1.2, SW.h + 0.92, -3.67);
  inner.add(fridgeGlow);
  for (let row = 0; row < 4; row++){
    for (let c = 0; c < 12; c++){
      const col = PAL[(row * 3 + c) % PAL.length];
      add(inner, new THREE.BoxGeometry(0.11, 0.20, 0.04), {
        color: col, pos: [-2.15 + c * 0.17, SW.h + 0.42 + row * 0.30, -3.65],
        line: false, cast: false, mat: warm(col, 0.42)
      });
    }
  }

  /* 收银台（靠右后） */
  add(inner, new THREE.BoxGeometry(1.3, 0.88, 0.5), {
    color: '#9A7658', pos: [2.35, SW.h + 0.44, -2.3], px: 1.0, cast: false, mat: warm('#9A7658', 0.26)
  });
  add(inner, new THREE.BoxGeometry(1.38, 0.06, 0.58), {
    color: '#D2A678', pos: [2.35, SW.h + 0.91, -2.3], px: 1.0, cast: false, mat: warm('#D2A678', 0.30)
  });
  const scr = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.16, 0.02),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#5B8FF0'), toneMapped: false })
  );
  scr.material.userData.soft = { kind: 'flat', gain: 1.2 };
  scr.position.set(2.35, SW.h + 1.08, -2.25);
  inner.add(scr);

  /* ===================== 橱窗玻璃 ===================== */
  const glassMat = new THREE.MeshToonMaterial({
    color: new THREE.Color('#9DB4D8'), gradientMap: GRAD,
    transparent: true, opacity: 0.14, depthWrite: false
  });
  /* 玻璃只到雨棚底（y 0.08~2.14），再高会被招牌挡住，留着反而露出边界 */
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(G.x1 - G.x0 - 0.44, 2.06), glassMat);
  glass.position.set(0, 1.11, 0.03);
  glass.renderOrder = 2;
  scene.add(glass);
  /* 玻璃上的斜向高光：窄、低透明度，只是"有玻璃"的提示，不能盖住店内 */
  [[-2.15, 1.02, 0.34, 0.13], [-0.75, 0.92, 0.22, 0.09], [1.05, 1.06, 0.28, 0.11]].forEach(([x, y, w, op]) => {
    const s = new THREE.Shape();
    s.moveTo(0, 0); s.lineTo(w, 0); s.lineTo(w + 0.40, 1.5); s.lineTo(0.40, 1.5); s.closePath();
    const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({
      color: new THREE.Color('#FFFFFF'), transparent: true, opacity: op, depthWrite: false, toneMapped: false
    }));
    m.position.set(x, y - 0.75, 0.045);
    m.renderOrder = 3;
    scene.add(m);
  });
  /* 竖框 */
  [-1.35, 0.15].forEach(x => {
    add(scene, new THREE.BoxGeometry(0.07, 2.06, 0.07), {
      color: '#232931', pos: [x, 1.11, 0.05], line: false, cast: false
    });
  });
  /* 门框 + 门把 */
  [1.62, 2.82].forEach(x => {
    add(scene, new THREE.BoxGeometry(0.08, 2.06, 0.08), {
      color: '#232931', pos: [x, 1.11, 0.05], line: false, cast: false
    });
  });
  add(scene, new THREE.BoxGeometry(0.05, 0.42, 0.05), {
    color: '#C9CFD6', pos: [1.78, 1.05, 0.10], line: false, cast: false
  });
  /* 门口地垫 */
  add(scene, new THREE.BoxGeometry(1.15, 0.02, 0.72), {
    color: '#2C7A57', pos: [2.22, SW.h + 0.012, 0.55], line: false, cast: false
  });

  /* ===================== 售货机 ===================== */
  function vendTex(body, accent){
    const cv = makeCanvas(512, 1024);
    const g = cv.getContext('2d');
    g.fillStyle = body; g.fillRect(0, 0, 512, 1024);
    /* 顶部灯箱条 */
    g.fillStyle = accent; g.fillRect(0, 0, 512, 86);
    g.fillStyle = '#FFFFFF';
    g.font = '700 46px "Helvetica Neue",Arial,sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('DRINK', 256, 44);
    /* 展示窗 */
    g.fillStyle = '#F7F9FB'; g.fillRect(34, 106, 444, 560);
    const r = mulberry32(body.length * 97 + accent.length);
    for (let row = 0; row < 4; row++){
      for (let c = 0; c < 6; c++){
        const col = PAL[Math.floor(r() * PAL.length)];
        const x = 52 + c * 70, y = 122 + row * 134;
        g.fillStyle = col; g.beginPath(); g.roundRect(x, y, 54, 92, 10); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillRect(x + 8, y + 16, 38, 16);
        g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x + 8, y + 62, 38, 10);
      }
      g.fillStyle = accent; g.fillRect(34, 122 + row * 134 + 100, 444, 14);
    }
    /* 取货口 + 投币 */
    g.fillStyle = '#20262E'; g.beginPath(); g.roundRect(60, 700, 392, 130, 16); g.fill();
    g.fillStyle = '#39424E'; g.fillRect(84, 730, 344, 60);
    g.fillStyle = '#C9CFD6'; g.fillRect(380, 850, 70, 110);
    g.fillStyle = '#20262E'; g.fillRect(398, 872, 34, 14);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  }
  function vend(x, body, accent){
    const g = new THREE.Group();
    const w = 0.92, h = 1.86, d = 0.72;
    add(g, new THREE.BoxGeometry(w, h, d), { color: body, pos: [0, h / 2, 0], px: 1.3, cast: true });
    const front = new THREE.Mesh(
      new THREE.PlaneGeometry(w - 0.08, h - 0.08),
      new THREE.MeshBasicMaterial({ map: vendTex(body, accent), toneMapped: false })
    );
    front.material.userData.soft = { kind: 'flat', gain: 1.05 };
    front.position.set(0, h / 2, d / 2 + 0.012);
    g.add(front);
    g.position.set(x, SW.h, 0.52);
    return g;
  }
  scene.add(vend(-3.02, '#E8ECEF', '#3E9CC0'));
  scene.add(vend(-2.02, '#CF3B2E', '#EFA23C'));

  /* おでん 立牌 */
  add(scene, new THREE.BoxGeometry(0.05, 1.05, 0.05), { color: '#4A4038', pos: [-1.28, SW.h + 0.52, 0.72], line: false });
  const ban = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.74),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#E8873A'), toneMapped: false })
  );
  ban.material.userData.soft = { kind: 'flat', gain: 0.95 };
  ban.position.set(-1.28, SW.h + 0.72, 0.76);
  scene.add(ban);

  /* ===================== 单车 ===================== */
  function bike(x, z, rotY){
    const g = new THREE.Group();
    const c = '#1E242C';
    const R = 0.30;
    [-0.50, 0.50].forEach(wx => {
      const t = new THREE.Mesh(new THREE.TorusGeometry(R, 0.022, 8, 28), toon(c));
      t.position.set(wx, R, 0); t.castShadow = true; g.add(t);
    });
    const tube = (a, b, r) => {
      const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
      const len = va.distanceTo(vb);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6), toon(c));
      m.position.copy(va).add(vb).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
      m.castShadow = true; g.add(m);
    };
    tube([-0.50, R, 0], [-0.10, R, 0], 0.016);
    tube([-0.10, R, 0], [-0.26, 0.72, 0], 0.018);
    tube([-0.26, 0.72, 0], [0.34, 0.70, 0], 0.018);
    tube([0.34, 0.70, 0], [-0.10, R, 0], 0.018);
    tube([0.50, R, 0], [0.32, 0.80, 0], 0.018);
    tube([0.32, 0.80, 0], [0.30, 0.92, 0], 0.016);
    tube([0.30, 0.92, 0], [0.18, 0.95, 0], 0.014);
    add(g, new THREE.BoxGeometry(0.24, 0.05, 0.12), { color: c, pos: [-0.27, 0.76, 0], px: 0.9 });
    g.position.set(x, SW.h, z);
    g.rotation.y = rotY;
    return g;
  }
  scene.add(bike(-0.55, 1.55, 0.28));

  /* ===================== 栏杆 ===================== */
  const RZ = S.RAIL.z, RH = S.RAIL.h;
  const railC = '#D4DAE0';
  for (let x = -8.4; x <= 8.4; x += 1.2){
    add(scene, new THREE.BoxGeometry(0.055, RH, 0.055), {
      color: railC, pos: [x, RH / 2, RZ], px: 1.0, cast: true
    });
  }
  [RH - 0.04, RH * 0.52].forEach(y => {
    add(scene, new THREE.BoxGeometry(17.4, 0.045, 0.045), {
      color: railC, pos: [0, y, RZ], px: 1.0, cast: true
    });
  });

  /* ===================== 小猫 ===================== */
  const C = S.CAT_COL, CH = S.CAT.h;
  const cat = new THREE.Group();
  /* 必须先摆好位置再建子件：描边厚度按"到相机的距离"换算，
     位置没定就 add，会用局部原点算，线宽会偏粗。 */
  cat.position.set(S.CAT.x, 0, S.CAT.z);
  cat.rotation.y = S.CAT.rotY;
  scene.add(cat);
  {
    const k = CH;                              /* 局部 → 世界 */
    const lp = px => px;                       /* 描边像素 */
    const o = { color: C.white, lineColor: C.outline, lineDiv: 1 };
    const D_HEAD = 0.50 * k, D_BODY = 0.40 * k;

    /* 头：实测宽 0.927、高 0.463（宽是高的 2 倍），上窄下宽。
       n=2.35 够圆；n 再大就像电视机了。 */
    const head = slab(superShape(0.90 * k - 0.06 * k, 0.68 * k - 0.06 * k, 0.463 * k - 0.06 * k, 2.15, 56), D_HEAD, 0.03 * k);
    add(cat, head, Object.assign({ pos: [0, (1 - 0.117 - 0.2315) * k, 0], px: lp(2.1) }, o));

    /* 耳朵：宽三角，根部压在头顶两侧，尖端略圆 */
    [-1, 1].forEach(s => {
      const sh = new THREE.Shape();
      sh.moveTo(-0.130 * k, 0); sh.lineTo(0.130 * k, 0);
      sh.quadraticCurveTo(0.088 * k, 0.16 * k, 0.022 * k, 0.265 * k);
      sh.quadraticCurveTo(0, 0.295 * k, -0.022 * k, 0.265 * k);
      sh.quadraticCurveTo(-0.088 * k, 0.16 * k, -0.130 * k, 0);
      const ear = slab(sh, 0.15 * k, 0.015 * k);
      add(cat, ear, {
        color: C.ear, lineColor: C.outline, px: lp(2.0), lineDiv: 1,
        pos: [s * 0.290 * k, 0.705 * k, -0.02 * k], rot: [0, 0, -s * 0.16]
      });
    });

    /* 身体：宽 0.435 */
    const body = slab(superShape(0.435 * k - 0.05 * k, 0.40 * k - 0.05 * k, 0.50 * k - 0.05 * k, 2.5, 48), D_BODY, 0.025 * k);
    add(cat, body, Object.assign({ pos: [0, 0.25 * k, 0], px: lp(2.1) }, o));

    /* 围兜 */
    const bib = slab(rrectShape(0.275 * k, 0.237 * k, 0.03 * k), 0.02 * k, 0);
    add(cat, bib, {
      color: C.bib, lineColor: C.outline, px: lp(1.8), lineDiv: 1, cast: false,
      pos: [-0.015 * k, (1 - 0.593 - 0.1185) * k, D_BODY / 2 + 0.004 * k]
    });

    /* 爪子：两个圆 */
    [-1, 1].forEach(s => {
      add(cat, new THREE.SphereGeometry(0.066 * k, 20, 14), Object.assign({
        scale: [1, 1, 0.62], pos: [s * 0.305 * k, 0.243 * k, D_BODY / 2 - 0.02 * k], px: lp(2.0)
      }, o));
    });
    /* 脚 */
    [-1, 1].forEach(s => {
      add(cat, new THREE.SphereGeometry(0.062 * k, 18, 12), Object.assign({
        scale: [1.15, 0.62, 1.0], pos: [s * 0.145 * k, 0.040 * k, 0.06 * k], px: lp(2.0)
      }, o));
    });

    /* 尾巴：深灰，向右上翘 */
    const tc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.16 * k, 0.20 * k, -0.14 * k),
      new THREE.Vector3(0.27 * k, 0.16 * k, -0.16 * k),
      new THREE.Vector3(0.36 * k, 0.21 * k, -0.14 * k),
      new THREE.Vector3(0.40 * k, 0.31 * k, -0.10 * k)
    ]);
    add(cat, new THREE.TubeGeometry(tc, 20, 0.040 * k, 10, false), {
      color: C.ear, lineColor: C.outline, px: lp(2.0), lineDiv: 1, cast: false
    });

    /* 眼睛：竖长圆角矩形，长宽比 3:1（实测 0.0375 × 0.113） */
    [-1, 1].forEach(s => {
      const ex = s * 0.119 * k, ey = (1 - 0.390) * k;
      add(cat, slab(rrectShape(0.0375 * k + 0.014 * k, 0.113 * k + 0.014 * k, 0.022 * k), 0.012 * k, 0), {
        color: C.outline, line: false, cast: false,
        pos: [ex, ey, D_HEAD / 2 + 0.002 * k]
      });
      add(cat, slab(rrectShape(0.0375 * k, 0.113 * k, 0.017 * k), 0.012 * k, 0), {
        color: C.eye, line: false, cast: false,
        pos: [ex, ey, D_HEAD / 2 + 0.006 * k]
      });
    });

    /* 嘴：w 形两段弧 */
    [-1, 1].forEach(s => {
      const mo = new THREE.Mesh(
        new THREE.TorusGeometry(0.030 * k, 0.0075 * k, 8, 18, Math.PI),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(C.mouth), toneMapped: false })
      );
      mo.rotation.z = Math.PI;
      mo.position.set(s * 0.030 * k, (1 - 0.415) * k, D_HEAD / 2 + 0.004 * k);
      cat.add(mo);
    });

    /* 腮红：两道斜杠 */
    [-1, 1].forEach(s => {
      add(cat, slab(rrectShape(0.092 * k, 0.030 * k, 0.015 * k), 0.012 * k, 0), {
        color: C.bib, line: false, cast: false,
        pos: [s * 0.206 * k, (1 - 0.476) * k, D_HEAD / 2 + 0.003 * k],
        rot: [0, 0, s * 0.62]
      });
    });
  }
  /* 上面已经把 cat 挂进场景了（位置先定，描边才算得准） */

  /* 猫的接触阴影 */
  const csh = (() => {
    const cv = makeCanvas(128, 128);
    const g = cv.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grd.addColorStop(0, 'rgba(4,6,10,0.62)');
    grd.addColorStop(0.6, 'rgba(4,6,10,0.22)');
    grd.addColorStop(1, 'rgba(4,6,10,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.62),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, toneMapped: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(S.CAT.x, 0.004, S.CAT.z);
    m.userData.noMirror = true;
    return m;
  })();
  scene.add(csh);

  /* ===================== 灯光 ===================== */
  /* 冷暖对比是这张图的全部：室外冷蓝、室内暖黄，猫身上两者都要有。 */
  scene.add(new THREE.AmbientLight(0x6C7EA4, 0.85));

  /* 夜空的冷月光：从左上后方，给猫和栏杆勾冷边 */
  const moon = new THREE.DirectionalLight(0x8CA4D8, 0.75);
  moon.position.set(-6, 9, -4);
  moon.target.position.set(0, 0.5, 2);
  scene.add(moon, moon.target);

  /* 店内暖光：照亮室内 */
  const inWarm = new THREE.PointLight(0xFFD9A0, 7.0, 9, 1.4);
  inWarm.position.set(0, 2.5, -1.6);
  scene.add(inWarm);

  /* 店门暖光外溢：聚光灯，照亮人行道和路面。带阴影。 */
  const spill = new THREE.SpotLight(0xFFD49A, 62, 13, 0.88, 0.6, 1.4);
  spill.position.set(0.4, 2.05, 0.5);
  spill.target.position.set(0.5, 0, 3.6);
  spill.castShadow = true;
  spill.shadow.mapSize.set(2048, 2048);
  spill.shadow.bias = -0.002;
  spill.shadow.camera.near = 0.4;
  spill.shadow.camera.far = 13;
  scene.add(spill, spill.target);

  /* 湿地面把店里的光反射上来 → 从镜头方向给猫正面补暖光。
     没有这一盏，猫面向镜头时正面完全不受光，会是一块灰。
     这也是"外冷内暖"能落到猫身上的关键一盏。 */
  const bounce = new THREE.PointLight(0xFFDCA8, 13, 7.5, 1.35);
  bounce.position.set(1.6, 0.85, 6.4);
  scene.add(bounce);

  /* 售货机冷光/红光，染一点地面 */
  const vCold = new THREE.PointLight(0xBFE0FF, 2.0, 3.4, 2);
  vCold.position.set(-3.02, 1.1, 1.3);
  scene.add(vCold);
  const vRed = new THREE.PointLight(0xFF6A4A, 1.5, 3.2, 2);
  vRed.position.set(-2.02, 1.1, 1.3);
  scene.add(vRed);

  return {
    scene, camera, cat, road, groundMat,
    meta: { store: G, fascia: F, cat: S.CAT }
  };
}

/* ---------- 镜像相机：湿地面反射用 ---------- */
export function makeMirrorCamera(THREE, camera, planeY){
  /* 必须先更新相机世界矩阵：buildScene 里只调了 lookAt（改四元数），
     matrixWorld 还是单位阵，不更新的话镜像相机会被建在原点、反射全空。 */
  camera.updateMatrixWorld(true);
  const v = camera.clone();
  const p = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const fwd = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
  const up = new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld);
  const t = p.clone().add(fwd);
  v.position.set(p.x, 2 * planeY - p.y, p.z);
  v.up.set(up.x, -up.y, up.z);
  v.lookAt(t.x, 2 * planeY - t.y, t.z);
  v.updateMatrixWorld(true);
  v.updateProjectionMatrix();
  return v;
}

/* 世界坐标 → 反射贴图 UV 的投影矩阵（含 0.5 偏置） */
export function mirrorMatrix(THREE, vcam){
  const bias = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1);
  return bias.multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
}
