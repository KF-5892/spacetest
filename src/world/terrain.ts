import * as THREE from 'three';
import { HeightWindow } from './heightwindow';
import { createNestedGrid, MORPH_GLSL } from './nestedgrid';
import { NOISE_GLSL } from './noise';
import type { Surface } from './surface';

// ============================================================
// 火星地表シーン(ソアリン型の地表飛行: FR-47/48)
//  - 地形はJS側の高さ関数で生成(レールのクリアランス計算と共有するため)
//  - 高さ関数はどの座標でも計算できるので、カメラの周りだけを随時計算して端をなくす
//  - 峡谷(マリネリス風)が x 方向に蛇行し、レールはその中を縫って飛ぶ
// ============================================================

// --- 決定論的な2D値ノイズ(JS側) ---
function hash2(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

function vnoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

function fbm2(x: number, y: number, oct = 4): number {
  let f = 0;
  let amp = 0.5;
  let fx = x;
  let fy = y;
  for (let i = 0; i < oct; i++) {
    f += amp * vnoise(fx, fy);
    fx = fx * 2.03 + 19.1;
    fy = fy * 2.03 + 7.7;
    amp *= 0.5;
  }
  return f;
}

function sstep(edge0: number, edge1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 峡谷は z 方向に一定間隔で並び、1本ごとに曲がり方が違う。ツアーが通るのは 0 番
const CANYON_SPACING = 3200;

// 峡谷の中心線(xに対するz)
export function canyonCenter(x: number, index = 0): number {
  const s = x + index * 5300;
  return index * CANYON_SPACING + 260 * Math.sin(s * 0.0011) + 90 * Math.sin(s * 0.0037 + 1.7);
}

const CANYON_REACH = 193; // これより離れると峡谷の影響がない(下の halfW の最大値)

// 地形の高さ関数: 砂丘 + 台地(メサ) を峡谷が切り裂く。
// 飛びながら毎フレーム呼ぶので、結果に効かないノイズは計算しない
export function terrainHeight(x: number, z: number): number {
  const dunes = fbm2(x * 0.004, z * 0.004) * 14;
  const m = fbm2(x * 0.0015 + 10, z * 0.0015 - 5);
  const mesaMask = sstep(0.05, 0.45, m);
  const mesa = mesaMask > 0 ? mesaMask * (58 + 22 * fbm2(x * 0.006 - 3, z * 0.006 + 8)) : 0;
  let h = dunes + mesa + 14;
  const index = Math.round(z / CANYON_SPACING);
  const d = Math.abs(z - canyonCenter(x, index));
  if (d > CANYON_REACH) return h;
  const halfW = 150 + 45 * fbm2(x * 0.0021 + index * 17.3, 3.7);
  const wall = sstep(halfW, halfW * 0.42, d); // 峡谷内で1
  const floor = -85 + fbm2(x * 0.008, z * 0.008) * 6;
  h = h + (floor - h) * wall;
  return h;
}

// 地表レールの制御点を生成: 峡谷中心線に沿い、高度プロファイル+クリアランスを保証
export function buildSurfaceRailPoints(): [number, number, number][] {
  const stations: { x: number; alt: number; weave: number }[] = [
    { x: -1850, alt: 235, weave: 0 },   // 砂塵の層から進入
    { x: -1550, alt: 120, weave: 15 },
    { x: -1250, alt: 55, weave: -40 },
    { x: -950, alt: 38, weave: 45 },
    { x: -650, alt: 34, weave: -45 },
    { x: -350, alt: 46, weave: 35 },
    { x: -60, alt: 100, weave: 0 },     // 尾根越えのビスタ
    { x: 240, alt: 42, weave: -40 },
    { x: 540, alt: 33, weave: 45 },
    { x: 840, alt: 36, weave: -40 },
    { x: 1140, alt: 55, weave: 25 },
    { x: 1440, alt: 140, weave: 0 },    // 出口へ上昇開始
    { x: 1750, alt: 330, weave: 0 },
    { x: 2000, alt: 540, weave: 0 },
  ];
  return stations.map((s) => {
    const z = canyonCenter(s.x) + s.weave;
    // 周辺の最大地形高を調べ、最低クリアランス24を確保(スプラインの膨らみ余裕込み)
    let ground = -Infinity;
    for (let dx = -60; dx <= 60; dx += 30) {
      for (let dz = -45; dz <= 45; dz += 22.5) {
        ground = Math.max(ground, terrainHeight(s.x + dx, z + dz));
      }
    }
    const y = Math.max(terrainHeight(s.x, z) + s.alt, ground + 24);
    return [s.x, y, z];
  });
}

// 地表の太陽方向(演出優先で軌道シーンより高めの「黄金時間」光)
const SURFACE_LIGHT = new THREE.Vector3(0.35, 0.5, 0.79).normalize();
const FOG_COLOR = new THREE.Color(0.85, 0.63, 0.42); // バタースコッチの地平

const SKY_UNIFORMS = {
  uLightDir: { value: SURFACE_LIGHT },
  uHorizon: { value: FOG_COLOR },
  uZenith: { value: new THREE.Color(0.30, 0.17, 0.12) },
};

const SKY_GLSL = /* glsl */ `
uniform vec3 uLightDir;
uniform vec3 uHorizon;
uniform vec3 uZenith;
vec3 skyColor(vec3 dir) {
  float t = clamp(dir.y * 1.4, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(t, 0.7));
  float sunD = max(dot(dir, uLightDir), 0.0);
  col += vec3(1.0, 0.85, 0.65) * pow(sunD, 260.0) * 1.6; // 太陽
  col += vec3(0.95, 0.70, 0.48) * pow(sunD, 10.0) * 0.30; // グレア
  return col;
}
`;

const DOME_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CELL = 10;   // 最も細かい段の格子間隔
const LEVELS = 4;  // 最外周(±7360)は霞に完全に溶ける
const HALF = 92;   // 1段あたりの半径(セル数)
const WINDOW = 192; // 高さを持つ範囲(セル数)。法線の計算に使う両端2セルぶん広い

// skyHaze が 1 のとき、遠くの霞をその向きの空の色に合わせる。0 なら霞は一色のまま
function createTerrainMesh(heights: HeightWindow, skyHaze: THREE.IUniform<number>): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...SKY_UNIFORMS,
      uHeights: { value: heights.texture },
      uPlacement: { value: heights.placement },
      uCell: { value: CELL },
      uFogDensity: { value: 0.00085 },
      uSkyHaze: skyHaze,
    },
    vertexShader: /* glsl */ `
      uniform highp sampler2DArray uHeights;
      uniform vec4 uPlacement[${LEVELS}];
      uniform float uCell;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      int level;
      float gridHeight(ivec2 g) {
        int n = textureSize(uHeights, 0).x;
        return texelFetch(uHeights, ivec3((g + ivec2(uPlacement[level].zw) + n) % n, level), 0).r;
      }
      ${MORPH_GLSL}
      vec2 slopeOver(ivec2 g, int reach, float s) {
        ivec2 e = ivec2(reach, 0);
        return vec2(gridHeight(g + e.xy) - gridHeight(g - e.xy), gridHeight(g + e.yx) - gridHeight(g - e.yx)) / (2.0 * float(reach) * s);
      }
      void main() {
        level = int(position.y);
        float s = uCell * float(1 << level);
        ivec2 g = ivec2(position.xz);
        vec2 fromCamera = uPlacement[level].xy + position.xz * s;
        float morph = morphAmount(fromCamera, s * ${HALF.toFixed(1)});
        float y = morphedHeight(g, morph);
        vec2 slope = slopeOver(g, 1, s);
        if (morph > 0.0) slope = mix(slope, slopeOver(g, 2, s), morph);
        vNormalW = normalize(vec3(-slope.x, 1.0, -slope.y));
        vWorldPos = vec3(cameraPosition.x + fromCamera.x, y, cameraPosition.z + fromCamera.y);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vec3(fromCamera.x, y - cameraPosition.y, fromCamera.y), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFogDensity;
      uniform float uSkyHaze;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      ${SKY_GLSL}
      ${NOISE_GLSL}
      void main() {
        vec3 N = normalize(vNormalW);
        float slope = 1.0 - N.y;

        // 斜面(峡谷の壁)は地層の縞、平地は砂。ノイズは重いので、見える方だけ計算する
        float rock = smoothstep(0.22, 0.55, slope);
        vec3 col = vec3(0.0);
        if (rock > 0.0) {
          float band = sin(vWorldPos.y * 0.35 + fbm(vWorldPos * 0.02) * 2.5) * 0.5 + 0.5;
          col += rock * mix(vec3(0.42, 0.18, 0.10), vec3(0.72, 0.42, 0.24), band);
        }
        if (rock < 1.0) {
          float dust = fbm(vec3(vWorldPos.x * 0.012, 0.0, vWorldPos.z * 0.012)) * 0.5 + 0.5;
          col += (1.0 - rock) * mix(vec3(0.55, 0.28, 0.16), vec3(0.80, 0.55, 0.36), dust);
        }

        float diff = max(dot(N, uLightDir), 0.0);
        col *= (0.30 + 0.95 * diff) * vec3(1.0, 0.93, 0.85);

        vec3 ray = vWorldPos - cameraPosition;
        float dist = length(ray);
        float fog = 1.0 - exp(-dist * uFogDensity);
        // 霞が一色だと、太陽のまわりの明るい空を背に、大地の果てが暗い線になって見える
        vec3 haze = mix(uHorizon, skyColor(ray / dist), uSkyHaze * smoothstep(0.90, 0.99, fog));
        gl_FragColor = vec4(mix(col, haze, fog), 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(createNestedGrid(LEVELS, HALF), mat);
  mesh.frustumCulled = false; // 頂点はシェーダで動かすので、元の位置による判定は使えない
  return mesh;
}

function createSkyDome(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: SKY_UNIFORMS,
    vertexShader: DOME_VERT,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldPos;
      ${SKY_GLSL}
      void main() {
        gl_FragColor = vec4(skyColor(normalize(vWorldPos - cameraPosition)), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(2600, 48, 24), mat);
  dome.renderOrder = -5;
  dome.frustumCulled = false;
  return dome;
}

// 進入/離脱時に突き抜ける砂塵の層
function createDustDeck(): THREE.Group {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    const x = size / 2 + (Math.random() - 0.5) * size * 0.55;
    const y = size / 2 + (Math.random() - 0.5) * size * 0.55;
    const r = size * (0.18 + Math.random() * 0.24);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(226, 178, 128, 0.32)');
    g.addColorStop(1, 'rgba(226, 178, 128, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const group = new THREE.Group();
  const place = (x0: number, x1: number, count: number, y0: number, y1: number, opacity: number) => {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: opacity + Math.random() * 0.18,
        depthWrite: false,
      });
      const s = new THREE.Sprite(mat);
      const x = x0 + Math.random() * (x1 - x0);
      s.position.set(x, y0 + Math.random() * (y1 - y0), canyonCenter(x) + (Math.random() - 0.5) * 320);
      s.scale.setScalar(420 + Math.random() * 480);
      group.add(s);
    }
  };
  place(-2100, -1450, 7, 250, 450, 0.45); // 進入側: 降下中に突き抜ける
  place(1780, 2350, 5, 430, 640, 0.32);   // 離脱側: 上昇の最後(ヘイズ直前)に抜ける。視界を塞がないよう高めに
  return group;
}

export function createMarsSurface(): Surface {
  const group = new THREE.Group();
  const skyDome = createSkyDome();
  const heights = new HeightWindow(terrainHeight, CELL, LEVELS, WINDOW);
  const skyHaze = { value: 0 };
  group.add(skyDome);
  group.add(createTerrainMesh(heights, skyHaze));
  group.add(createDustDeck());
  return {
    kind: 'mars',
    label: '火星地表',
    group,
    sunDir: null,
    ready: true,
    prepare() {},
    heightAt: terrainHeight,
    wrap() {},
    spawn() {
      const x = -900;
      const y = terrainHeight(x, canyonCenter(x)) + 150;
      return {
        pos: new THREE.Vector3(x, y, canyonCenter(x)),
        look: new THREE.Vector3(x + 300, y - 30, canyonCenter(x + 300)),
      };
    },
    follow(camera, touring) {
      skyDome.position.copy(camera);
      heights.follow(camera.x, camera.z);
      skyHaze.value = touring ? 0 : 1; // ツアーの景色は元のまま変えない
    },
  };
}
