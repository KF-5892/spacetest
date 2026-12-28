import * as THREE from 'three';
import { Heightfield } from './heightfield';
import { buildMoonTerrain, MOON_SLOPE_RANGE, MOON_SUN_ELEVATION } from './moonscape';
import type { MoonTerrain } from './moonscape';
import { createMoonObjects } from './moonobjects';
import type { MoonObjects } from './moonobjects';
import { createNestedGrid, drawnGroundGlsl, MORPH_GLSL, nearReach } from './nestedgrid';
import { createEarth } from './planets';
import type { SharedUniforms } from './planets';
import { ViewWedge } from './scatter';
import type { Surface } from './surface';

// ============================================================
// 月面シーン(フリーフライトの地表: FR-25)
//  - 空気がないので霞で遠景を隠せない。地形は端のない周期地形にし、地平線の丸みで果てを隠す
//  - 影は太陽を +z 側に固定して事前計算してある(moonscape.ts)
// ============================================================

const SUN_DIR = new THREE.Vector3(0, Math.sin(MOON_SUN_ELEVATION), Math.cos(MOON_SUN_ELEVATION));

// 格子の最外周(±6144)が、離脱高度からでも地平線の下に沈む丸みにする
const GROUND_RADIUS = 14000;

// 地球は、フリーフライトの宇宙で月の位置から見える大きさ(視直径 約11.6°)に合わせる
const EARTH_DIR = new THREE.Vector3(0.88, 0.2, -0.43).normalize();
const EARTH_DISTANCE = 2900;
const EARTH_APPARENT_RADIUS = 293;

const LEVELS = 5;
const HALF = 96; // 1段あたりの半径(セル数)

// 地面の格子の読み方。地面のメッシュと、その上に置く物で共有する
const GRID_GLSL = /* glsl */ `
uniform sampler2D uHeight;
uniform vec4 uPlacement[${LEVELS}]; // 段ごとの中心。xy=カメラから見た位置, zw=格子番号
uniform float uCell;
uniform float uSize;
uniform float uBend;
int level;
float gridSpacing() { return uCell * float(1 << level); }
vec2 gridOrigin() { return uPlacement[level].xy; }
ivec2 gridCenter() { return ivec2(uPlacement[level].zw); }
float gridHeight(ivec2 g) {
  return texelFetch(uHeight, ((g + gridCenter()) << level) & (textureSize(uHeight, 0).x - 1), 0).r;
}
${MORPH_GLSL}
`;

// 日の光と地球の照り返し。これも地面と物で共有し、物だけが浮いた色にならないようにする
const LIGHT_GLSL = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uEarth;
// 反射率1の面の明るさ。V は視点への向き, sunlit は日の当たる割合
vec3 moonLight(vec3 N, vec3 V, float sunlit) {
  float mu0 = max(dot(N, uSun), 0.0);
  // 月の砂は平らに見える反射をするので、ランバートより明暗差を弱める
  float lit = mix(mu0, mu0 / (mu0 + max(dot(N, V), 0.0) + 0.25), 0.45) * 1.9;
  // 太陽を背にした側が明るくなる(衝効果)
  lit *= 1.0 + 0.35 * pow(max(dot(V, uSun), 0.0), 8.0);
  // 影の中は地球の照り返しで見せる。真っ黒だと地面との距離がつかめない
  vec3 earthshine = vec3(0.036, 0.042, 0.054) + max(dot(N, uEarth), 0.0) * vec3(0.24, 0.30, 0.42);
  return lit * sunlit * vec3(1.0, 0.98, 0.94) + earthshine;
}
`;

// 地面の色。これも地面と、その上に落ちる影で共有する
const COLOR_GLSL = /* glsl */ `
uniform sampler2D uRelief;
uniform sampler2D uPits;
uniform float uSize;
uniform float uSlopeRange;

// 格子(4m)より細かい小クレーター。xy=傾き, z=明るさの増減。1枚の画像を、縮尺と向きを変えて重ねる。
// 画像は 地形の周期 ÷ length(turn) ごとに繰り返す。地形の継ぎ目でずれないよう、turn は整数に限る
vec3 pits(vec2 at, vec2 turn) {
  mat2 m = mat2(turn.x, turn.y, -turn.y, turn.x);
  vec3 pit = (texture2D(uPits, m * (at / uSize)).rgb - 128.0 / 255.0) * 2.0;
  return vec3(pit.xy * m / length(turn), pit.z * 0.1);
}

// 地点 at の色。V は視点への向き。open は日の光をさえぎる物がなければ1、物の影の中では0。
// pitted が false なら、小クレーターを省いて軽くする
vec3 groundColor(vec2 at, vec3 V, float open, bool pitted) {
  vec4 relief = texture2D(uRelief, at / uSize + 0.5 / vec2(textureSize(uRelief, 0)));
  vec2 slope = (relief.rg * 2.0 - 1.0) * uSlopeRange;
  float albedo = relief.a;

  // 1画素の幅が模様の大きさに近づいたら消す(遠景のちらつき防止)
  float px = max(length(dFdx(at)), length(dFdy(at)));
  float wide = 1.0 - smoothstep(1.6, 6.0, px);
  if (pitted && wide > 0.0) {
    vec3 g = pits(at, vec2(15.0, 6.0)) * wide;
    float fine = 1.0 - smoothstep(0.4, 1.6, px);
    if (fine > 0.0) g += pits(at, vec2(-22.0, 60.0)) * fine * 0.8;
    float grain = 1.0 - smoothstep(0.1, 0.4, px);
    if (grain > 0.0) g += pits(at, vec2(239.0, 93.0)) * grain * 0.6;
    slope += g.xy;
    albedo += g.z;
  }
  return albedo * moonLight(normalize(vec3(-slope.x, 1.0, -slope.y)), V, relief.b * open);
}
`;

function createImage(texels: Uint8Array<ArrayBuffer>, anisotropy: number): THREE.DataTexture {
  const n = Math.sqrt(texels.length / 4);
  const image = new THREE.DataTexture(texels, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  image.wrapS = image.wrapT = THREE.RepeatWrapping;
  image.magFilter = THREE.LinearFilter;
  image.minFilter = THREE.LinearMipmapLinearFilter;
  image.generateMipmaps = true;
  image.anisotropy = anisotropy;
  image.needsUpdate = true;
  return image;
}

function createUniforms(t: MoonTerrain, placement: THREE.Vector4[]): Record<string, THREE.IUniform> {
  const height = new THREE.DataTexture(t.height, t.n, t.n, THREE.RedFormat, THREE.FloatType);
  height.needsUpdate = true;
  return {
    uHeight: { value: height },
    uPlacement: { value: placement },
    uCell: { value: t.size / t.n },
    uRelief: { value: createImage(t.texels, 4) },
    uPits: { value: createImage(t.pits, 2) },
    uSun: { value: SUN_DIR },
    uEarth: { value: EARTH_DIR },
    uSize: { value: t.size },
    uBend: { value: 0.5 / GROUND_RADIUS },
    uSlopeRange: { value: MOON_SLOPE_RANGE },
  };
}

function createGroundMaterial(uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vGround;
      varying vec3 vWorldPos;
      ${GRID_GLSL}
      void main() {
        level = int(position.y);
        float cell = gridSpacing();
        ivec2 g = ivec2(position.xz);
        vGround = vec2(g + gridCenter()) * cell;
        vec2 fromCamera = vGround - cameraPosition.xz;
        float h = morphedHeight(g, morphAmount(fromCamera, cell * ${HALF.toFixed(1)}));
        float d = length(fromCamera);
        h *= 1.0 - smoothstep(4800.0, 6000.0, d); // 最外周に近い山頂が地平線から切れて見えないよう低くする
        vWorldPos = vec3(vGround.x, h - d * d * uBend, vGround.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vGround;
      varying vec3 vWorldPos;
      ${LIGHT_GLSL}
      ${COLOR_GLSL}
      void main() {
        gl_FragColor = vec4(groundColor(vGround, normalize(cameraPosition - vWorldPos), 1.0, true), 1.0);
      }
    `,
  });
}

export function createMoonSurface(shared: SharedUniforms): Surface {
  const group = new THREE.Group();
  const earth = createEarth(EARTH_APPARENT_RADIUS, { uTime: shared.uTime, uLightDir: { value: SUN_DIR } }, 0.5);
  group.add(earth.group);

  const grid = createNestedGrid(LEVELS, HALF);
  const view = new ViewWedge();
  const placement = Array.from({ length: LEVELS }, () => new THREE.Vector4());
  let field: Heightfield | null = null;
  let objects: MoonObjects | null = null;
  let loading = false;
  const receive = (t: MoonTerrain) => {
    field = new Heightfield(t.n, t.size, t.height);
    const uniforms = createUniforms(t, placement);
    objects = createMoonObjects({
      field,
      terrain: t,
      toSun: SUN_DIR,
      uniforms,
      ground: GRID_GLSL + drawnGroundGlsl(LEVELS, HALF, 'dot(at, at) * uBend'),
      near: nearReach(HALF, field.cell),
      light: LIGHT_GLSL,
      color: COLOR_GLSL,
    });
    const ground = new THREE.Mesh(grid.geometry, [createGroundMaterial(uniforms)]);
    ground.frustumCulled = false; // 頂点はシェーダで動かすので、元の位置による判定は使えない
    group.add(ground, objects.group);
  };

  return {
    kind: 'moon',
    label: '月面',
    group,
    sunDir: SUN_DIR,
    get ready() {
      return field !== null;
    },
    // 生成に1秒近くかかるので、飛行を止めないよう別スレッドで行う
    prepare() {
      if (loading) return;
      loading = true;
      const worker = new Worker(new URL('./moonscape.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<MoonTerrain>) => {
        worker.terminate();
        receive(e.data);
      };
      worker.onerror = () => {
        worker.terminate();
        receive(buildMoonTerrain());
      };
    },
    heightAt(x, z) {
      return objects ? objects.heightAt(x, z) : 0;
    },
    wrap(pos) {
      if (!field) return;
      pos.x -= field.size * Math.round(pos.x / field.size);
      pos.z -= field.size * Math.round(pos.z / field.size);
    },
    keepOffWalls(pos) {
      objects?.keepOffWalls(pos);
    },
    // 滑り込むうちに大クレーターの縁を越え、中央丘と影が開ける位置
    spawn() {
      const y = this.heightAt(60, 60) + 170;
      return { pos: new THREE.Vector3(60, y, 60), look: new THREE.Vector3(1060, y - 170, -60) };
    },
    follow(camera, _touring, lite) {
      const { position } = camera;
      view.update(camera);
      grid.aim(view);
      if (field) {
        // 格子の2倍きざみでカメラに追従させ、頂点が地形の同じ場所に乗り続けるようにする(波打ち防止)
        placement.forEach((place, level) => {
          const s = field!.cell * 2 ** level;
          const i = Math.floor(position.x / (s * 2)) * 2;
          const j = Math.floor(position.z / (s * 2)) * 2;
          place.set(i * s - position.x, j * s - position.z, i, j);
        });
      }
      objects?.follow(position, view, lite);
      earth.group.position.copy(position).addScaledVector(EARTH_DIR, EARTH_DISTANCE);
    },
  };
}
