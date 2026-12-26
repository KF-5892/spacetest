import * as THREE from 'three';
import { createEndlessGround, createTileTexture, EndlessTerrain } from './endless';
import { buildMarsTerrain, canyonCenter, terrainHeight } from './marscape';
import type { MarsTerrain } from './marscape';
import { NOISE_GLSL } from './noise';
import type { Landscape, Surface } from './surface';

// ============================================================
// 火星地表シーン(ソアリン型の地表飛行: FR-47/48、自由飛行: FR-25)
//  - 地形はJS側の高さ関数で生成(レールのクリアランス計算と共有するため。marscape.ts)
//  - 峡谷(マリネリス風)が x 方向に蛇行し、レールはその中を縫って飛ぶ
//  - ツアーは決まった範囲だけの地形、自由飛行は同じ峡谷を含む端のない地形を使う
// ============================================================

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
const FOG_DENSITY = 0.00085;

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

// 霞がかかる前の大地の色
const GROUND_GLSL = /* glsl */ `
${NOISE_GLSL}
vec3 groundColor(vec3 p, vec3 N, vec3 lightDir) {
  // 斜面(峡谷の壁)は地層の縞、平地は砂。ノイズの計算が重いので、見えないほうは省く
  float rock = smoothstep(0.22, 0.55, 1.0 - N.y);
  vec3 strata = vec3(0.0);
  vec3 sand = vec3(0.0);
  if (rock > 0.0) {
    float band = sin(p.y * 0.35 + fbm(p * 0.02) * 2.5) * 0.5 + 0.5;
    strata = mix(vec3(0.42, 0.18, 0.10), vec3(0.72, 0.42, 0.24), band);
  }
  if (rock < 1.0) {
    float dust = fbm(vec3(p.x * 0.012, 0.0, p.z * 0.012)) * 0.5 + 0.5;
    sand = mix(vec3(0.55, 0.28, 0.16), vec3(0.80, 0.55, 0.36), dust);
  }
  vec3 col = mix(sand, strata, rock);
  float diff = max(dot(N, lightDir), 0.0);
  return col * ((0.30 + 0.95 * diff) * vec3(1.0, 0.93, 0.85));
}
`;

const TERRAIN_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// ツアーのレールが通る範囲の地形
function createCanyonMesh(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(4400, 2200, 440, 220);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: SURFACE_LIGHT },
      uFogColor: { value: FOG_COLOR },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: TERRAIN_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uLightDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      ${GROUND_GLSL}
      void main() {
        vec3 col = groundColor(vWorldPos, normalize(vNormalW), uLightDir);
        float dist = distance(cameraPosition, vWorldPos);
        float fog = 1.0 - exp(-dist * uFogDensity);
        col = mix(col, uFogColor, fog);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

// 自由飛行の、端のない大地。origin は折り返しで飛び越えた距離
function createEndlessCanyon(t: MarsTerrain, origin: THREE.Vector2): THREE.Mesh {
  return createEndlessGround(t, 4, {
    uniforms: {
      ...SKY_UNIFORMS,
      uNormal: { value: createTileTexture(t.normal, t.n, THREE.RGFormat) },
      uOrigin: { value: origin },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        float h = liftGrid();
        vWorldPos = vec3(vGround.x, h, vGround.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNormal;
      uniform float uSize;
      uniform vec2 uOrigin;
      uniform float uFogDensity;
      varying vec2 vGround;
      varying vec3 vWorldPos;
      ${SKY_GLSL}
      ${GROUND_GLSL}
      void main() {
        vec2 n = texture2D(uNormal, vGround / uSize + 0.5 / vec2(textureSize(uNormal, 0))).rg * 2.0 - 1.0;
        vec3 N = normalize(vec3(n.x, sqrt(max(1.0 - dot(n, n), 0.0)), n.y));
        vec3 col = groundColor(vWorldPos + vec3(uOrigin.x, 0.0, uOrigin.y), N, uLightDir);

        vec3 ray = vWorldPos - cameraPosition;
        float dist = length(ray);
        float fog = 1.0 - exp(-dist * uFogDensity);
        // 遠くほど、その向きの空の色へ溶かす。格子の最外周(約7.7km)に届く前に見分けがつかなくなる
        vec3 haze = mix(uHorizon, skyColor(ray / dist), smoothstep(0.90, 0.99, fog));
        gl_FragColor = vec4(mix(col, haze, fog), 1.0);
      }
    `,
  });
}

function createSkyDome(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: SKY_UNIFORMS,
    vertexShader: TERRAIN_VERT,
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

// ツアーで飛ぶ峡谷
export function createMarsCanyon(): Landscape {
  const group = new THREE.Group();
  const skyDome = createSkyDome();
  group.add(skyDome);
  group.add(createCanyonMesh());
  group.add(createDustDeck());
  return {
    group,
    sunDir: null,
    follow(camera) {
      skyDome.position.copy(camera);
    },
  };
}

// 自由飛行で降りる地表
export function createMarsSurface(): Surface {
  const group = new THREE.Group();
  const skyDome = createSkyDome();
  const dust = createDustDeck();
  const puffs = (dust.children as THREE.Sprite[]).map((sprite) => ({ sprite, opacity: sprite.material.opacity }));
  group.add(skyDome, dust);
  const terrain = new EndlessTerrain(
    () => new Worker(new URL('./marscape.worker.ts', import.meta.url), { type: 'module' }),
    buildMarsTerrain,
    (t) => group.add(createEndlessCanyon(t, terrain.origin)),
  );
  return {
    kind: 'mars',
    label: '火星地表',
    group,
    sunDir: null,
    get ready() {
      return terrain.ready;
    },
    prepare: () => terrain.prepare(),
    heightAt: (x, z) => terrain.heightAt(x, z),
    confine: (pos) => terrain.confine(pos),
    spawn() {
      const x = -900;
      const y = this.heightAt(x, canyonCenter(x)) + 150;
      return {
        pos: new THREE.Vector3(x, y, canyonCenter(x)),
        look: new THREE.Vector3(x + 300, y - 30, canyonCenter(x + 300)),
      };
    },
    follow(camera) {
      skyDome.position.copy(camera);
      for (const { sprite, opacity } of puffs) {
        terrain.bringNear(sprite.position, camera);
        // 半周期(約5.1km)先で反対側へ飛び移るので、そこまでに消しておく
        const far = THREE.MathUtils.smoothstep(sprite.position.distanceTo(camera), 3000, 5000);
        sprite.material.opacity = opacity * (1 - far);
      }
    },
  };
}
