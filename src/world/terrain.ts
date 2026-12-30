import * as THREE from 'three';
import { marsAir, MARS_FLOOR } from '../atmosphere';
import { HeightWindow } from './heightwindow';
import { createMarsObjects } from './marsobjects';
import { createNestedGrid, drawnGroundGlsl, MORPH_GLSL, nearReach } from './nestedgrid';
import { BAKED_NOISE_GLSL, bakedNoise, NOISE_GLSL } from './noise';
import type { SharedUniforms } from './planets';
import { ViewWedge } from './scatter';
import { landmarkOn, LOW_CEILING, SHORT_RANGE } from './surface';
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

// 暗い筋が並ぶ斜面。壁に沿って約1.2kmごとに、この式が0より大きい所へ現れる。side は谷の中心線のどちら側か(±1)
const LINEAE_TURN = 0.0051;
const LINEAE_SITE_GLSL = `sin(along * ${LINEAE_TURN} + 2.2 * side + 1.9 * index)`;
const LINEAE_X = (Math.PI / 2 + 2.2 - 2 * Math.PI) / LINEAE_TURN; // 0番の谷の、日の当たる壁で、式が1になる所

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

// 地面の格子の読み方。地面のメッシュと、その上に置く物で共有する
const GRID_GLSL = /* glsl */ `
uniform highp sampler2DArray uHeights;
uniform vec4 uPlacement[${LEVELS}];
uniform float uCell;
int level;
float gridSpacing() { return uCell * float(1 << level); }
vec2 gridOrigin() { return uPlacement[level].xy; }
float gridHeight(ivec2 g) {
  // 輪のように使う配列なので、はみ出した番号は反対の端へ折り返す。余りを求める命令は遅いので使わない
  const int n = ${WINDOW};
  ivec2 i = g + ivec2(uPlacement[level].zw);
  i += n * (ivec2(lessThan(i, ivec2(0))) - ivec2(greaterThanEqual(i, ivec2(n))));
  return texelFetch(uHeights, ivec3(i, level), 0).r;
}
${MORPH_GLSL}
`;

// 日の光と霞。これも地面と物で共有し、物だけが浮いた色にならないようにする
const LIGHT_GLSL = /* glsl */ `
uniform float uFogDensity;
uniform float uSkyHaze; // 1 のとき、遠くの霞をその向きの空の色に合わせる。0 なら霞は一色のまま
${SKY_GLSL}
vec3 sunlight(float diff) {
  return (0.30 + 0.95 * diff) * vec3(1.0, 0.93, 0.85);
}
vec3 hazed(vec3 col, vec3 ray) {
  float dist = length(ray);
  float fog = 1.0 - exp(-dist * uFogDensity);
  vec3 haze = uHorizon;
  // 霞が一色だと、太陽のまわりの明るい空を背に、大地の果てが暗い線になって見える
  if (uSkyHaze > 0.0 && fog > 0.90) haze = mix(haze, skyColor(ray / dist), uSkyHaze * smoothstep(0.90, 0.99, fog));
  return mix(col, haze, fog);
}
`;

// 地面の色。斜面(峡谷の壁)は地層の縞、平地は砂。ノイズは重いので、見える方だけ計算する。
// 先に、むらを決める float strata(vec3 at) と float dunes(vec2 at) を定義しておくこと(-1..1 ほどの値)
const COLOR_GLSL = /* glsl */ `
vec3 plainColor(vec3 at, float slope) {
  float rock = smoothstep(0.22, 0.55, slope);
  vec3 col = vec3(0.0);
  if (rock > 0.0) {
    float band = sin(at.y * 0.35 + strata(at) * 2.5) * 0.5 + 0.5;
    col += rock * mix(vec3(0.42, 0.18, 0.10), vec3(0.72, 0.42, 0.24), band);
  }
  if (rock < 1.0) {
    float dust = dunes(at.xz) * 0.5 + 0.5;
    col += (1.0 - rock) * mix(vec3(0.55, 0.28, 0.16), vec3(0.80, 0.55, 0.36), dust);
  }
  return col;
}
`;

// ツアーの地面。景色を変えないよう、元の式のまま計算する
const TOUR_GLSL = /* glsl */ `
${NOISE_GLSL}
float strata(vec3 at) { return fbm(at * 0.02); }
float dunes(vec2 at) { return fbm(vec3(at.x * 0.012, 0.0, at.y * 0.012)); }
${COLOR_GLSL}
vec3 surfaceColor(inout vec3 N) { return plainColor(vWorldPos, 1.0 - N.y); }
`;

// 自由に飛ぶときの地面。ノイズは焼いた画像から読む。地面と、その上に落ちる影で共有する。
// 谷の壁に足した明るい地層と暗い筋の根拠は docs/03_surface-objects.md
const FREE_COLOR_GLSL = /* glsl */ `
${BAKED_NOISE_GLSL}
float strata(vec3 at) { return noises(at.xz * 0.02 + at.y * vec2(0.013, 0.009)).r; }
float dunes(vec2 at) { return noises(at * 0.012).r; }
${COLOR_GLSL}

vec3 hash3(ivec2 cell, uint salt) {
  uvec3 v = uvec3(uvec2(cell), salt) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v) / 4294967295.0;
}

// 急な斜面に並ぶ、細く暗い筋(RSL)。暖かい季節に岩の露頭から下へ伸びる。1=筋の中
float lineae(vec3 at, float pixel) {
  float seen = 1.0 - smoothstep(1.0, 2.6, pixel);
  if (seen <= 0.0 || at.y > -2.0) return 0.0;
  // 筋が斜面をまっすぐ下るよう、最も近い谷の中心線の点で、壁に沿う位置を測る。中心線は canyonCenter() と同じ式
  float index = floor(at.z / ${CANYON_SPACING.toFixed(1)} + 0.5);
  float s = at.x + index * 5300.0;
  vec2 turn = vec2(s * 0.0011, s * 0.0037 + 1.7);
  float aside = at.z - index * ${CANYON_SPACING.toFixed(1)} - dot(vec2(260.0, 90.0), sin(turn));
  float bend = dot(vec2(0.286, 0.333), cos(turn));
  float along = s + aside * bend / (1.0 + bend * bend);
  float side = sign(aside);
  float site = smoothstep(0.0, 0.5, ${LINEAE_SITE_GLSL});
  if (site <= 0.0 || abs(aside) > ${CANYON_REACH.toFixed(1)}) return 0.0;
  float lane = along / 4.0 + 0.5 * noises(vec2(along * 0.006, at.y * 0.05)).g; // 4mおきに1本。わずかに曲がりながら下る
  float id = floor(lane);
  vec3 r = hash3(ivec2(int(id), int(index * 2.0 + side)), 7u);
  float down = (-2.0 - 34.0 * r.x - at.y) / (14.0 + 52.0 * r.y); // 0=始まり, 1=先端
  if (down < 0.0 || down > 1.0 || fract(r.z * 53.0) > site) return 0.0;
  // 幅0.5〜3mの半分を、間隔4mで割った値。両端は細くなる
  float most = mix(0.07, 0.36, r.z * r.z * r.z);
  float wide = most * (0.3 + 0.7 * smoothstep(0.0, 0.3, down)) * (1.0 - 0.8 * smoothstep(0.55, 1.0, down));
  float edge = 0.03 + 0.2 * pixel;
  float middle = 0.5 + (0.5 - most) * (fract(r.x * 41.0) * 1.6 - 0.8);
  return seen * (1.0 - smoothstep(wide - edge, wide + edge, abs(lane - id - middle))) * smoothstep(0.0, 0.05, down);
}

vec3 groundColor(vec3 at, float slope) {
  float pixel = sqrt(length(dFdx(at)) * length(dFdy(at)));
  vec3 col = plainColor(at, slope);
  if (slope < 0.1) return col;
  // 谷の縁のすぐ下に、1枚が厚さ1mほどの明るい地層が、合わせて約43m重なる。所々で崩れて途切れる
  float cut = smoothstep(0.2, 0.45, slope);
  if (cut > 0.0 && at.y > -37.0 && at.y < 23.0) {
    vec4 uneven = noises(at.xz * 0.006);
    float y = at.y + 10.0 * uneven.g;
    float pale = cut * smoothstep(-30.0, -24.0, y) * (1.0 - smoothstep(10.0, 16.0, y))
      * smoothstep(-0.32, 0.05, noises(at.xz * 0.0021).r + 0.35 * uneven.b);
    if (pale > 0.0) {
      float sheet = 0.5 + noises(vec2(at.y * 0.45, dot(at.xz, vec2(0.004, 0.003)))).b;
      col = mix(col, mix(vec3(0.55, 0.36, 0.24), vec3(0.93, 0.76, 0.58), sheet), 0.75 * pale);
    }
  }
  return col * (1.0 - 0.27 * smoothstep(0.1, 0.2, slope) * lineae(at, pixel));
}
`;

// 低く飛んだときに見える、砂の細かな起伏と小石。1個ずつ形を持つ岩(20cm以上)より小さなものを受け持つ
const FREE_GLSL = /* glsl */ `
${FREE_COLOR_GLSL}
// 平原にある、崩れて砂に埋まりかけた浅いクレーター。形は変えず、面の傾きだけで見せる。least は直径の最小で、最大はその2.5倍
void addCrater(inout vec3 col, inout vec3 N, float cell, float least, uint salt, float amount, float pixel) {
  if (amount <= 0.0 || pixel > 0.35 * least) return;
  vec2 q = vWorldPos.xz / cell;
  ivec2 id = ivec2(floor(q));
  vec3 r = hash3(id, salt);
  float radius = 0.5 * least / sqrt(1.0 - 0.84 * r.z);
  vec2 d = ((q - vec2(id) - 0.5) * cell - (r.xy - 0.5) * (cell - 2.8 * radius)) / radius; // 中心から。縁までが1
  float t = length(d);
  float seen = amount * (1.0 - smoothstep(0.05, 0.14, 0.5 * pixel / radius));
  if (t > 1.4 || seen <= 0.0) return;
  float deep = fract(r.z * 71.0);
  float share = 0.016 + 0.04 * deep * deep; // 深さと直径の比。できたばかりなら0.15
  // 断面は、砂のたまった浅い皿と、わずかに盛り上がった縁
  float rim = smoothstep(0.84, 1.04, t);
  float tilt = 4.6 * share * (t * (1.0 - rim) - 0.4 * rim * (1.0 - smoothstep(1.04, 1.4, t)));
  N = normalize(N - vec3(d.x, 0.0, d.y) * (tilt * seen / max(t, 0.01)));
  col = mix(col, vec3(0.78, 0.53, 0.35), 0.45 * seen * (1.0 - smoothstep(0.35, 0.9, t)));
}

// 升目ごとに半球を1つ置く。升目の並びが見えないよう、層ごとに向きを変えて重ねる
void addPebbles(inout vec3 col, inout vec3 N, float cell, float angle, uint salt, float amount, float pixel) {
  float c = cos(angle);
  float s = sin(angle);
  mat2 turn = mat2(c, -s, s, c); // 地面の向き → 升目の向き
  vec2 q = turn * vWorldPos.xz / cell;
  ivec2 id = ivec2(floor(q));
  vec3 r = hash3(id, salt);
  float size = 0.055 + 0.105 * r.z * r.z; // 升目に対する半径
  float seen = 1.0 - smoothstep(0.5, 1.6, pixel / (size * cell));
  if (seen <= 0.0 || fract(r.z * 57.0) > amount) return;
  vec2 d = ((q - vec2(id)) - (0.32 + 0.36 * r.xy)) / size; // 小石の中心から。半径が1
  d.x *= 0.75 + 0.5 * fract(r.x * 31.0);
  float d2 = dot(d, d);
  if (d2 < 1.0) {
    vec2 out2 = d * turn; // 升目の向き → 地面の向き
    N = normalize(mix(N, normalize(vec3(out2.x, sqrt(1.0 - d2) * 1.3, out2.y)), seen));
    col = mix(col, mix(vec3(0.34, 0.24, 0.19), vec3(0.66, 0.44, 0.30), fract(r.y * 13.0)), 0.8 * seen);
  } else {
    // 日の方へ進む線が半球に当たる所は影
    float along = -dot(d, turn * uLightDir.xz);
    if (along > 0.0 && d2 - along * along < 1.0) col *= 1.0 - 0.45 * seen;
  }
}

vec3 surfaceColor(inout vec3 N) {
  float slope = 1.0 - N.y;
  vec3 col = groundColor(vWorldPos, slope);
  float pixel = sqrt(length(dFdx(vWorldPos)) * length(dFdy(vWorldPos)));
  float level = (1.0 - smoothstep(0.02, 0.06, slope)) * smoothstep(-55.0, -40.0, vWorldPos.y); // 谷底にはない
  addCrater(col, N, 380.0, 70.0, 11u, level, pixel);
  addCrater(col, N, 100.0, 20.0, 12u, level, pixel);
  float soft = 1.0 - smoothstep(0.25, 1.4, pixel);
  if (soft <= 0.0) return col;
  // 風がならした砂の、1〜10mほどの起伏
  vec2 at = vWorldPos.xz;
  vec4 wave = noises(at * 0.13);
  float broad = 1.7 * wave.r;
  vec2 bump = 0.17 * wave.gb;
  float fine = 1.0 - smoothstep(0.06, 0.35, pixel);
  if (fine > 0.0) bump += 0.12 * fine * noises(at * 1.1).gb;
  N = normalize(N + vec3(bump.x, 0.0, bump.y) * soft);
  col *= 1.0 + 0.10 * broad * soft;
  // 砂に埋もれた所と、砂が吹き払われて小石が残った所
  float bare = (0.2 + 0.7 * smoothstep(-0.35, 0.6, broad)) * (1.0 - smoothstep(0.03, 0.12, slope));
  addPebbles(col, N, 0.75, 0.5, 1u, bare, pixel);
  addPebbles(col, N, 0.38, -0.9, 2u, bare, pixel);
  return col;
}
`;

function createTerrainMaterial(uniforms: Record<string, THREE.IUniform>, color: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      ${GRID_GLSL}
      vec2 slopeOver(ivec2 g, int reach, float s) {
        ivec2 e = ivec2(reach, 0);
        return vec2(gridHeight(g + e.xy) - gridHeight(g - e.xy), gridHeight(g + e.yx) - gridHeight(g - e.yx)) / (2.0 * float(reach) * s);
      }
      void main() {
        level = int(position.y);
        float s = gridSpacing();
        ivec2 g = ivec2(position.xz);
        vec2 fromCamera = gridOrigin() + position.xz * s;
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
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      ${LIGHT_GLSL}
      ${color}
      void main() {
        vec3 N = normalize(vNormalW);
        vec3 col = surfaceColor(N) * sunlight(max(dot(N, uLightDir), 0.0));
        gl_FragColor = vec4(hazed(col, vWorldPos - cameraPosition), 1.0);
      }
    `,
  });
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
function createDustDeck(): { group: THREE.Group; follow(touring: boolean): void } {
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
  const materials: THREE.SpriteMaterial[] = [];
  const place = (x0: number, x1: number, count: number, y0: number, y1: number, opacity: number) => {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: opacity + Math.random() * 0.18,
        depthWrite: false,
      });
      materials.push(mat);
      const s = new THREE.Sprite(mat);
      const x = x0 + Math.random() * (x1 - x0);
      s.position.set(x, y0 + Math.random() * (y1 - y0), canyonCenter(x) + (Math.random() - 0.5) * 320);
      s.scale.setScalar(420 + Math.random() * 480);
      group.add(s);
    }
  };
  place(-2100, -1450, 7, 250, 450, 0.45); // 進入側: 降下中に突き抜ける
  place(1780, 2350, 5, 430, 640, 0.32);   // 離脱側: 上昇の最後(ヘイズ直前)に抜ける。視界を塞がないよう高めに

  // 円が絵の端で切れているので、近くを飛ぶとまっすぐな縁が見える。自由に飛ぶときは、端へ向けて薄くした絵に替える
  const faded = document.createElement('canvas');
  faded.width = size;
  faded.height = size;
  const thin = faded.getContext('2d')!;
  thin.drawImage(canvas, 0, 0);
  thin.globalCompositeOperation = 'destination-in';
  const fade = thin.createRadialGradient(size / 2, size / 2, size * 0.2, size / 2, size / 2, size / 2);
  for (let t = 0; t <= 1; t += 0.125) fade.addColorStop(t, `rgba(0, 0, 0, ${1 - t * t * (3 - 2 * t)})`);
  thin.fillStyle = fade;
  thin.fillRect(0, 0, size, size);
  const softTex = new THREE.CanvasTexture(faded);
  softTex.colorSpace = THREE.SRGBColorSpace;

  return {
    group,
    follow(touring) {
      for (const mat of materials) mat.map = touring ? tex : softTex;
    },
  };
}

export function createMarsSurface(shared: SharedUniforms): Surface {
  const group = new THREE.Group();
  const skyDome = createSkyDome();
  const heights = new HeightWindow(terrainHeight, CELL, LEVELS, WINDOW);
  const skyHaze = { value: 0 };
  const uniforms = {
    ...SKY_UNIFORMS,
    uHeights: { value: heights.texture },
    uPlacement: { value: heights.placement },
    uCell: { value: CELL },
    uFogDensity: { value: 0.00085 },
    uSkyHaze: skyHaze,
    uNoise: { value: bakedNoise() },
  };
  const objects = createMarsObjects({
    heightAt: terrainHeight,
    canyonCenter,
    canyonSpacing: CANYON_SPACING,
    toSun: SURFACE_LIGHT,
    time: shared.uTime,
    uniforms,
    ground: GRID_GLSL + drawnGroundGlsl(LEVELS, HALF),
    near: nearReach(HALF, CELL),
    light: LIGHT_GLSL,
    color: FREE_COLOR_GLSL,
  });
  group.add(skyDome);
  const grid = createNestedGrid(LEVELS, HALF);
  const tourGround = [createTerrainMaterial(uniforms, TOUR_GLSL)];
  const freeGround = [createTerrainMaterial(uniforms, FREE_GLSL)];
  const ground = new THREE.Mesh(grid.geometry, tourGround);
  ground.frustumCulled = false; // 頂点はシェーダで動かすので、元の位置による判定は使えない
  group.add(ground);
  const dustDeck = createDustDeck();
  group.add(dustDeck.group);
  group.add(objects.group);
  const view = new ViewWedge();
  return {
    id: 'mars',
    kind: 'mars',
    ceiling: LOW_CEILING,
    cruise: 0,
    range: SHORT_RANGE,
    label: '火星地表',
    group,
    sunDir: null,
    sea: false,
    landmarks: [
      landmarkOn(terrainHeight, '斜面の暗い筋', { x: LINEAE_X, z: canyonCenter(LINEAE_X) - 105 }, -125, 65, 72),
      landmarkOn(terrainHeight, '網目状の尾根', objects.boxwork, -260, 120, 95),
    ],
    ready: true,
    prepare() {},
    heightAt: (x, z) => terrainHeight(x, z) + objects.riseAt(x, z),
    wrap() {},
    keepOffWalls() {},
    spawn() {
      const x = -900;
      const y = terrainHeight(x, canyonCenter(x)) + 150;
      return {
        pos: new THREE.Vector3(x, y, canyonCenter(x)),
        look: new THREE.Vector3(x + 300, y - 30, canyonCenter(x + 300)),
      };
    },
    follow(camera, touring, detail) {
      const { position } = camera;
      skyDome.position.copy(position);
      heights.follow(position.x, position.z);
      view.update(camera, detail !== 'full');
      grid.aim(view);
      // ツアーの景色は元のまま変えない
      ground.material = touring ? tourGround : freeGround;
      dustDeck.follow(touring);
      skyHaze.value = touring ? 0 : 1;
      objects.group.visible = !touring;
      if (!touring) objects.follow(position, view, detail === 'lite');
    },
    hear: () => ({ devil: objects.roar() }),
    sense({ y }) {
      const air = marsAir(MARS_FLOOR + y / 1000);
      return { ...air, hpa: air.hpa - objects.dip() };
    },
  };
}
