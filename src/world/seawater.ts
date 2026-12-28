import * as THREE from 'three';
import { visibleSectors } from './nestedgrid';
import type { ViewWedge } from './scatter';
import { CHART_DEPTH, RIPPLE_SLOPE, SEA_SIZE } from './seascape';
import type { SeaTerrain } from './seascape';
import { createImage } from './images';

// ============================================================
// 海の水(地球の海: FR-27)
//  - 光の弱まり方と波の形は、水面・海底・海の中の物で同じ式を使う
//  - 水面は1枚のメッシュ。上からは空の映り込み、下からは空が見える丸い窓(スネルの窓)として描く
//  - カメラが水面をまたいでいる間は、水の中から見ているかを画素ごとに判定する。水の上と中の境目が途切れない
//  - 光の計算は明るさに比例する値で行い、最後に develop() で画面の色に直す
// ============================================================

// 描く順。海の中では影を重ねないので、物を海底より先に描き、隠れる海底を塗らずに済ませる
export const THING_ORDER = -1;
export const SKY_ORDER = 4;   // 海底(0)と物に隠れない所だけを塗る
export const WATER_ORDER = 5; // 水面は、海底と空の上に重ねる
export const PLUME_ORDER = 6; // 透き通る物は、水面より後に重ねる
export const DRIFT_ORDER = 7;

const SUN = new THREE.Vector3(0.55, 0.9, 0.62).normalize();
const INDEX = 1.34; // 海水の屈折率
const SUN_BELOW = new THREE.Vector3(SUN.x / INDEX, 0, SUN.z / INDEX); // 水に入って折れ曲がった日の光
SUN_BELOW.y = Math.sqrt(1 - SUN_BELOW.lengthSq());
// SUN_BELOW に垂直な2つの向き
const ACROSS = new THREE.Vector3(SUN.z, 0, -SUN.x).normalize();
const ALONG = new THREE.Vector3().crossVectors(SUN_BELOW, ACROSS);

// 1周期でちょうど1回繰り返す波の、1mあたりの位相。これの整数倍なら、地形が繰り返しても模様がつながる
const UNIT = (2 * Math.PI) / SEA_SIZE;

// 貿易風の吹く海の波。有義波高1.9m・最も長い波72mで、風は +x から吹く
const WAVES = [
  { length: 72, height: 0.5, turn: 0 },
  { length: 47, height: 0.33, turn: 0.45 },
  { length: 31, height: 0.22, turn: -0.5 },
  { length: 19, height: 0.13, turn: 0.25 },
  { length: 12.5, height: 0.08, turn: -0.2 },
].map(({ length, height, turn }) => {
  const kx = UNIT * Math.round((-Math.cos(turn) * SEA_SIZE) / length);
  const kz = UNIT * Math.round((-Math.sin(turn) * SEA_SIZE) / length);
  return { kx, kz, height, length, pace: Math.sqrt(9.8 * Math.hypot(kx, kz)) };
});

const f = (n: number) => n.toFixed(6);
const v3 = (v: THREE.Vector3) => `vec3(${f(v.x)}, ${f(v.y)}, ${f(v.z)})`;

const WAVE_GLSL = /* glsl */ `
uniform float uPhase[${WAVES.length}];
const vec4 WAVES[${WAVES.length}] = vec4[](${WAVES.map((w) => `vec4(${f(w.kx)}, ${f(w.kz)}, ${f(w.height)}, ${f(w.length)})`).join(', ')});
// 地点 p の波。x=高さ, yz=傾き。open は波の高さの割合。
// メッシュの目が粗くなる遠くでは、短い波から順に消す
vec3 wave(vec2 p, float open, float away) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${WAVES.length}; i++) {
    vec4 w = WAVES[i];
    float q = dot(w.xy, p) - uPhase[i];
    sum += open * w.z * (1.0 - smoothstep(2.0, 4.0, away / w.w)) * vec3(sin(q), cos(q) * w.xy);
  }
  return sum;
}
`;

// 空気と水を通して見た色。海底と、海にある物のシェーダの先頭に置く。rel はすべてカメラから見た位置
export const SEA_GLSL = /* glsl */ `
uniform vec4 uEye;    // カメラの、波の面からの高さ, その面の傾き(x, z), カメラから画面の面までの距離
uniform vec3 uClear;  // 水の中を1m進むごとに失われる光の割合
uniform vec3 uGlow;   // 水の中で、水平に見たときの明るさ
uniform vec4 uLamp;   // 機体の灯り。xyz=向き, w=強さ
uniform vec3 uAdapt;  // 暗さと青い光に目が慣れて、明るく見える倍率
uniform vec4 uShafts; // 水の中に差し込む光の筋。xyz=模様の動き, w=強さ
const vec3 SUN = ${v3(SUN)};
const vec3 SUN_BELOW = ${v3(SUN_BELOW)};
const vec3 FADE = vec3(0.32, 0.067, 0.030);  // 日の光が、1m深くなるごとに失われる割合
const vec3 DEEP = vec3(0.003, 0.021, 0.060); // 真上から見下ろした、底の見えない海

vec3 develop(vec3 light) { return sqrt(1.0 - exp(-1.7 * light)); }

vec3 skyLight(vec3 dir) {
  vec3 c = mix(vec3(0.43, 0.65, 1.02), vec3(0.018, 0.085, 0.35), 1.0 - exp(-3.2 * max(dir.y, 0.0)));
  float s = max(dot(dir, SUN), 0.0);
  float s4 = s * s * s * s;
  return c + vec3(1.0, 0.92, 0.78) * (0.12 * s4 * s + 0.35 * pow(s4, 16.0));
}

// 遠くの物を、水平線ぎわの空の色に溶かす。高さのある物ほど空の青に近づく
vec3 throughAir(vec3 light, vec3 rel) {
  float d2 = dot(rel, rel);
  vec3 dir = rel / sqrt(d2);
  return mix(skyLight(vec3(dir.x, max(dir.y, 0.0), dir.z)), light, exp(-d2 / ${f(4270 * 4270)}));
}

// その画素の視線が、水の中から始まっているか。カメラから画面の面までのわずかな隙間も、波の面より下なら水の中とみなす
bool fromWater(vec3 rel) {
  vec3 start = rel * (uEye.w * gl_FragCoord.w);
  return uEye.x + start.y < dot(uEye.yz, start.xz);
}

float lampBeam(vec3 dir) { return 0.3 + 0.7 * smoothstep(0.60, 0.97, dot(dir, uLamp.xyz)); }

// うねる水面で束ねられた、日の光の筋。平行に差す光なので、日の向きの1点から放射状に広がって見える
float shafts(vec3 dir) {
  if (uShafts.w <= 0.0) return 0.0;
  vec2 q = vec2(dot(dir, ${v3(ACROSS)}), dot(dir, ${v3(ALONG)}));
  float a = atan(q.y, q.x);
  float s = sin(8.0 * a + uShafts.x) + sin(19.0 * a + uShafts.y + sin(5.0 * a)) + 0.7 * sin(43.0 * a + uShafts.z);
  return uShafts.w * smoothstep(-0.2, 2.7, s) * smoothstep(0.05, 0.6, length(q)) * (0.35 + 0.65 * max(dot(dir, SUN_BELOW), 0.0));
}

// 水のほかに何もない向きの明るさ。上ほど明るい
vec3 waterGlow(vec3 dir) {
  return uGlow * exp(1.3 * dir.y) * (1.0 + shafts(dir)) + uLamp.w * 0.00045 * lampBeam(dir) * vec3(0.10, 0.50, 1.0);
}

vec3 throughWater(vec3 light, vec3 rel) {
  float d = length(rel);
  vec3 dir = rel / d;
  return mix(waterGlow(dir), light, exp(-uClear * d));
}

vec3 sunlit(vec3 N) {
  return vec3(1.30, 1.22, 1.08) * max(dot(N, SUN), 0.0) + vec3(0.17, 0.23, 0.33) * (0.65 + 0.35 * N.y);
}
// 水の中の、深さ depth での日の光。net は水面で曲がった光の濃淡(1が平均)
vec3 sunlitBelow(vec3 N, float depth, float net) {
  return exp(-FADE * depth) * (vec3(0.98, 0.95, 0.90) * net * max(dot(N, SUN_BELOW), 0.0) + vec3(0.17, 0.22, 0.28) * (0.6 + 0.4 * N.y));
}
// 機体の灯り。近くの物が白く飛ばないよう、明るさに目が慣れる分だけ、近くを暗くする
vec3 lamplit(vec3 N, vec3 rel) {
  float d2 = dot(rel, rel);
  float d = sqrt(d2);
  vec3 dir = rel / d;
  float reach = (0.05 + d2 / (d2 + 900.0)) / (1.0 + d2 / 2500.0);
  return uLamp.w * vec3(1.35, 1.0, 0.88) * lampBeam(dir) * mix(0.1, 1.0, max(dot(N, -dir), 0.0)) * reach * exp(-0.5 * uClear * d);
}

// 上から見下ろした、底の見えない海。霞は、視線が水面に入る所までの距離で決まる
vec3 openSea(vec3 dir) {
  return throughAir(DEEP, dir * (max(cameraPosition.y, 0.01) / max(-dir.y, 1e-4)));
}

// 反射率 albedo, 向き N の面を、空気や水を通して見た色。画面の色に直して返す
vec3 seen(vec3 albedo, vec3 N, vec3 rel, float net) {
  float depth = -(cameraPosition.y + rel.y);
  if (depth < 0.0) return develop(throughAir(albedo * sunlit(N), rel));
  vec3 light = albedo * sunlitBelow(N, depth, net);
  if (fromWater(rel)) return develop(throughWater(uAdapt * light + albedo * lamplit(N, rel), rel));
  // 上から見下ろすと、光は水面で折れ曲がって深い角度で入るので、水の中を進む距離は深さの1.5倍までしか延びない
  float slant = length(rel.xz) / (${f(INDEX)} * length(rel));
  float path = depth / sqrt(1.0 - slant * slant);
  float entry = cameraPosition.y / (cameraPosition.y + depth); // 視線が水面に入る所
  return develop(throughAir(mix(DEEP, light, exp(-1.1 * FADE * path)), rel * max(entry, 0.001)));
}
`;

// 水面で曲がった日の光が、浅い底に落とす網目。1が平均の明るさ
export const NET_GLSL = /* glsl */ `
uniform sampler2D uRipples;
uniform float uTime;
float lightNet(vec2 at, float depth) {
  float amount = smoothstep(0.0, 1.5, depth) * (1.0 - smoothstep(6.0, 26.0, depth));
  if (amount <= 0.0) return 1.0;
  vec2 p = at / ${f(SEA_SIZE)};
  float a = texture2D(uRipples, p * 830.0 + uTime * vec2(0.021, 0.013)).b;
  float b = texture2D(uRipples, p.yx * 610.0 - uTime * vec2(0.016, -0.019)).b;
  return mix(1.0, min(a, b) * 7.6, amount * 0.8);
}
`;

const CHART_GLSL = /* glsl */ `
uniform sampler2D uChart;
// 海面の様子。x=磯波の強さ, y=火山の成分によるにごり, z=深さ(CHART_DEPTH に対する割合の平方根), w=波の高さの割合
vec4 chartAt(vec2 p) { return texture2D(uChart, p / ${f(SEA_SIZE)} + 0.5 / vec2(textureSize(uChart, 0))); }
`;

const VERTEX = /* glsl */ `
varying vec3 vRel;
varying vec2 vAt;
varying vec2 vTilt;
${CHART_GLSL}
${WAVE_GLSL}
void main() {
  vAt = cameraPosition.xz + position.xz;
  vec3 w = wave(vAt, chartAt(vAt).w, length(position.xz));
  vTilt = w.yz;
  vRel = vec3(position.x, w.x - cameraPosition.y, position.z);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vRel;
varying vec2 vAt;
varying vec2 vTilt;
uniform sampler2D uRipples;
uniform float uTime;
${CHART_GLSL}
${SEA_GLSL}

// さざ波の模様を重ねた、波の傾きと、画素より細かくて傾きとして出せない分のばらつき
struct Ripples { vec2 slope; float rough; };

// turn は画像を並べる向き。長さが、地形1周期の中で繰り返す回数になる
void add(inout Ripples r, vec2 turn, float pace, float weight, float px) {
  float repeat = length(turn);
  float side = ${f(SEA_SIZE)} / repeat;
  float fine = 1.0 - smoothstep(side / 90.0, side / 8.0, px);
  r.rough += weight * weight * 0.0186 * (1.0 - fine);
  if (fine <= 0.0) return;
  mat2 m = mat2(turn.x, turn.y, -turn.y, turn.x);
  vec2 s = texture2D(uRipples, m * (vAt / ${f(SEA_SIZE)}) + vec2(pace * uTime, 0.0)).rg - 128.0 / 255.0;
  r.slope += weight * ${f(2 * RIPPLE_SLOPE)} * (s * m) / repeat;
}

// 上から見た水面。戻り値の a は、下に描いてある海底を隠す割合
vec4 fromAbove(vec3 dir, vec4 chart, Ripples r, float px) {
  vec3 N = normalize(vec3(-r.slope.x, 1.0, -r.slope.y));
  float c = clamp(-dot(dir, N), 0.04, 1.0);
  // 細かな波のある海面は、水平線の近くでも鏡のようにはならない (Bruneton 2010)
  float s = sqrt(2.0 * r.rough);
  float mirror = 0.02 + 0.98 * pow(1.0 - c, 5.0 * exp(-2.69 * s)) / (1.0 + 22.7 * pow(s, 1.5));
  vec3 R = reflect(dir, N);
  R.y = abs(R.y) + 0.5 * s;
  vec3 light = mirror * skyLight(normalize(R));

  // 日の照り返し。日をこちらへ返す傾きの波が、その画素にどれだけあるか (Cox & Munk 1954)
  vec3 H = normalize(SUN - dir);
  vec2 off = -H.xz / H.y - r.slope;
  float glint = exp(-0.5 * dot(off, off) / r.rough) / (2.0 * r.rough);
  float h2 = H.y * H.y;
  glint = min(glint * (0.02 + 0.98 * pow(1.0 - max(dot(H, -dir), 0.0), 5.0)) / (4.0 * c * h2 * h2), 5.0);

  // 水の色。底まで見通せる所は、下に描いてある海底に任せる。水平に近い視線は、折れ曲がらずに浅瀬を通り過ぎてしまうので、
  // 平均の色の海底があるものとして、ここで塗る
  float depth = ${f(CHART_DEPTH)} * chart.z * chart.z;
  float bottom = (1.0 - smoothstep(0.72, 0.95, chart.z)) * (1.0 - 0.92 * chart.y) * smoothstep(0.02, 0.09, -dir.y);
  float slant = length(dir.xz) / ${f(INDEX)};
  vec3 body = mix(DEEP, vec3(0.38, 0.33, 0.23) * exp(-FADE * depth), exp(-1.1 * FADE * depth / sqrt(1.0 - slant * slant)));
  // 火山の成分が溶け出した海は、茶色から黄緑色ににごる
  body = mix(body, mix(vec3(0.030, 0.090, 0.052), vec3(0.105, 0.080, 0.028), smoothstep(0.45, 1.0, chart.y)), smoothstep(0.0, 0.5, chart.y));
  float hide = mirror + (1.0 - mirror) * (1.0 - bottom);
  light += (1.0 - mirror) * (1.0 - bottom) * body;
  light += vec3(1.30, 1.20, 1.02) * glint;
  hide = max(hide, min(glint, 1.0));

  // 泡。礁の縁と岸では、浅い方へ進む波に沿って並ぶ。沖の白波は海面の0.4%ほど
  vec2 p = vAt / ${f(SEA_SIZE)};
  float patchy = texture2D(uRipples, p.yx * 47.0 + uTime * vec2(0.002, 0.005)).a;
  float roll = 0.5 + 0.5 * sin(6.2832 * (1.3 * sqrt(depth) + 0.13 * uTime + 0.7 * patchy));
  float spread = chart.x * (0.55 + 0.75 * roll) + (1.0 - smoothstep(0.15, 1.1 + 0.6 * roll, depth)) * 0.75;
  float caps = smoothstep(0.90, 0.92, patchy * chart.w) * smoothstep(0.5, 1.0, chart.z);
  float foam = 0.0;
  if (spread > 0.01 || caps > 0.0) {
    float lace = texture2D(uRipples, p * 331.0 + uTime * vec2(0.011, 0.004)).a;
    foam = smoothstep(1.0 - spread, 1.35 - 0.6 * spread, 0.62 * lace + 0.38 * patchy) * step(0.01, spread);
    // 遠くでは模様がならされて薄まるので、その分だけ白波とみなす範囲を広げ、どこでも同じ割合にする
    float crest = 0.95 - 0.32 * min(px, 1.5);
    foam = max(foam, 0.8 * caps * smoothstep(crest, crest + 0.1, lace));
  }
  if (foam > 0.0 && px < 0.25) {
    // 近くでは、細かな泡の集まりに見せる
    float bits = texture2D(uRipples, p * 2600.0 + uTime * vec2(0.03, 0.02)).a * texture2D(uRipples, p.yx * 1490.0).a;
    foam *= mix(1.0, smoothstep(0.05, 0.42, bits * (0.5 + foam)), 1.0 - smoothstep(0.03, 0.25, px));
  }
  light = mix(light, vec3(0.82, 0.84, 0.84) * sunlit(N), foam);
  hide = mix(hide, 1.0, foam);
  return vec4(develop(throughAir(light / hide, vRel)), hide);
}

// 水の中から見上げた水面。真上から48°までの丸い窓に空が集まって見え、その外側は海の中を映す
vec3 fromBelow(vec3 dir, vec4 chart, Ripples r) {
  vec3 N = normalize(vec3(-r.slope.x, 1.0, -r.slope.y));
  float c = max(dot(dir, N), 0.0);
  vec3 light = waterGlow(reflect(dir, N));
  // 窓の縁では、水面を抜ける光が急に減って、海の中の映り込みに変わる
  float k = 1.0 - ${f(INDEX * INDEX)} * (1.0 - c * c);
  float pass = smoothstep(-0.02, 0.20, k);
  if (pass > 0.0) {
    vec3 T = normalize(${f(INDEX)} * dir + (sqrt(max(k, 0.0)) - ${f(INDEX)} * c) * N);
    vec3 sky = skyLight(T) + vec3(9.0, 8.4, 7.2) * pow(max(dot(T, SUN), 0.0), 0.9 / (0.002 + r.rough));
    // 泡の下は、光が散って白く濁る
    sky = mix(sky, vec3(0.9), 0.7 * chart.x);
    light = mix(light, min(uAdapt, vec3(1.2, 1.5, 1.6) * uAdapt.b) * sky, 0.98 * pass);
  }
  return develop(throughWater(light, vRel));
}

void main() {
  vec3 dir = normalize(vRel);
  vec4 chart = chartAt(vAt);
  float px = max(length(dFdx(vAt)), length(dFdy(vAt)));
  Ripples r = Ripples(vTilt, 0.0015);
  add(r, vec2(24.0, 7.0), 0.027, 0.35, px);
  add(r, vec2(165.0, -45.0), 0.073, 0.55, px);
  add(r, vec2(158.0, 71.0), 0.066, 0.50, px);
  add(r, vec2(1150.0, 215.0), 0.18, 0.60, px);
  float calm = mix(0.35, 1.0, chart.w);
  r.slope = mix(vTilt, r.slope, calm);
  r.rough *= calm;
  if (gl_FrontFacing) {
    vec4 c = fromAbove(dir, chart, r, px);
    gl_FragColor = vec4(c.rgb * c.a, c.a);
  } else {
    gl_FragColor = vec4(fromBelow(dir, chart, r), 1.0);
  }
}
`;

const SPOKES = 144;       // 方角の分け方
const CLOSE = 130;        // 水の中から見える範囲の水面は、これより内側だけで足りる
const REACH = 9000;       // 水面の果て。霞に溶けて見えない
const MARGIN = 0.02;

// カメラを中心にした円盤。外側ほど目を粗くする
function createDisc(): { geometry: THREE.BufferGeometry; aim(view: ViewWedge, closeOnly: boolean): void } {
  const radii = [0];
  while (radii[radii.length - 1] < REACH) {
    const r = radii[radii.length - 1];
    radii.push(r + Math.max(0.8, r * 0.06));
  }
  const position = new Float32Array(radii.length * SPOKES * 3);
  radii.forEach((r, i) => {
    for (let s = 0; s < SPOKES; s++) {
      const a = (s / SPOKES) * 2 * Math.PI;
      // 中心をわずかにずらす。カメラの真下にあると、水平を向いたときに奥行きがちょうど0になり、手前の水面が欠ける
      position.set([r * Math.cos(a) + 0.011, 0, r * Math.sin(a) + 0.007], (i * SPOKES + s) * 3);
    }
  });
  const index: number[] = [];
  // 内側の円と外側の輪のそれぞれで、方角の順に並べる。[方角] = 索引の始まり
  const split = radii.findIndex((r) => r > CLOSE);
  const starts = [[0, split], [split, radii.length - 1]].map(([from, to]) => {
    const start: number[] = [];
    for (let s = 0; s < SPOKES; s++) {
      start.push(index.length);
      const next = (s + 1) % SPOKES;
      for (let i = from; i < to; i++) {
        const [a, b, c, d] = [i * SPOKES + s, i * SPOKES + next, (i + 1) * SPOKES + s, (i + 1) * SPOKES + next];
        index.push(a, d, c);
        if (i > 0) index.push(a, b, d);
      }
    }
    start.push(index.length);
    return start;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex(index);
  return {
    geometry,
    aim(view, closeOnly) {
      geometry.clearGroups();
      const sectors = visibleSectors(view, SPOKES, MARGIN);
      for (const start of closeOnly ? starts.slice(0, 1) : starts) {
        for (const [a, b] of sectors) geometry.addGroup(start[a], start[b] - start[a], 0);
      }
    },
  };
}

// 地形データの画像を、CPUからも読む
function readChart({ chart, n, size }: SeaTerrain): (x: number, z: number, channel: number) => number {
  const side = n / 2;
  const mask = side - 1;
  return (x, z, channel) => {
    const u = (x / size) * side;
    const v = (z / size) * side;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [fu, fv] = [u - i, v - j];
    const at = (a: number, b: number) => chart[((b & mask) * side + (a & mask)) * 4 + channel];
    return ((at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv) / 255;
  };
}

export interface SeaWater {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>; // SEA_GLSL と NET_GLSL が使う値
  readonly depth: number;      // カメラの深さ。波の面より上では負
  readonly submerged: boolean; // 画面のどこにも、水の上が見えない
  readonly sight: number;      // 水の中で見通せる距離
  readonly froth: number;      // 水面を抜けた直後の、泡やしぶきの多さ 0..1
  update(camera: THREE.PerspectiveCamera, view: ViewWedge, time: number): void;
}

const FOAM = new THREE.Vector3(0.30, 0.46, 0.55); // 泡に濁った水の色
const FROTH_LIFE = 1.8; // 泡やしぶきが消えるまでの秒数

const mix = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;

export function createSeaWater(terrain: SeaTerrain, time: THREE.IUniform<number>): SeaWater {
  const at = readChart(terrain);
  const phase = WAVES.map(() => 0);
  const eye = new THREE.Vector4();
  const clear = new THREE.Vector3();
  const glow = new THREE.Vector3();
  const lamp = new THREE.Vector4();
  const adapt = new THREE.Vector3();
  const shafts = new THREE.Vector4();
  const uniforms = {
    uEye: { value: eye },
    uClear: { value: clear },
    uGlow: { value: glow },
    uLamp: { value: lamp },
    uAdapt: { value: adapt },
    uShafts: { value: shafts },
    uTime: time,
    uRipples: { value: createImage(terrain.ripples, 1) },
  };
  const disc = createDisc();
  const mesh = new THREE.Mesh(disc.geometry, [new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uPhase: { value: phase }, uChart: { value: createImage(terrain.chart, 1) } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  })]);
  mesh.frustumCulled = false; // 頂点はシェーダで動かす

  const forward = new THREE.Vector3();
  let depth = NaN;
  let submerged = false;
  let crossed = -FROTH_LIFE; // 水面を抜けた時刻
  let froth = 0;
  return {
    mesh,
    uniforms,
    get depth() {
      return depth;
    },
    get submerged() {
      return submerged;
    },
    get sight() {
      return 5.3 / clear.z;
    },
    get froth() {
      return froth;
    },
    update(camera, view, now) {
      const { x, y, z } = camera.position;
      let [height, sx, sz] = [0, 0, 0];
      const open = at(x, z, 3);
      WAVES.forEach((w, i) => {
        phase[i] = (w.pace * now) % (2 * Math.PI);
        const q = w.kx * x + w.kz * z - phase[i];
        height += open * w.height * Math.sin(q);
        sx += open * w.height * w.kx * Math.cos(q);
        sz += open * w.height * w.kz * Math.cos(q);
      });
      eye.set(y - height, sx, sz, camera.near);
      const before = depth;
      depth = height - y;
      if (before * depth < 0 && Math.abs(depth - before) < 40) crossed = now; // 遠くへ置き直されたときは数えない
      froth = Math.max(0, 1 - (now - crossed) / FROTH_LIFE);
      const corner = Math.hypot(1, 1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]) * camera.near;
      submerged = depth > corner * 1.2;

      // 深いほど暗くなるが、目が慣れる分だけ明るく見せる。日の光が届かない深さでは、機体の灯りで照らす
      const d = Math.max(0, depth);
      const murky = at(x, z, 1);
      const abyss = smooth(d, 100, 400);
      const settle = 1 + 1.1 * (1 - Math.exp(-d / 3));
      adapt.set(Math.exp(0.26 * Math.min(d, 11)), Math.exp(0.026 * Math.min(d, 90)), Math.exp(0.017 * Math.min(d, 115))).multiplyScalar(settle);
      clear.set(mix(0.13, 0.050, abyss) + 0.25 * murky, mix(0.058, 0.036, abyss) + 0.16 * murky, mix(0.045, 0.030, abyss) + 0.30 * murky);
      glow.set(
        mix(0.010, 0.075, murky) * Math.exp(-0.32 * d),
        mix(0.082, 0.09, murky) * Math.exp(-0.067 * d),
        mix(0.195, 0.035, murky) * Math.exp(-0.030 * d),
      ).multiply(adapt);
      // 飛び込んだ直後は、巻き込んだ泡で白く濁る
      const foam = Math.min(1, d) * froth ** 4;
      clear.addScalar(0.45 * foam);
      glow.lerp(FOAM, 0.75 * foam);
      camera.getWorldDirection(forward);
      lamp.set(forward.x, forward.y, forward.z, 0.35 + 22 * smooth(d, 40, 260));

      shafts.set(0.37 * now + 65 * UNIT * x, 78 * UNIT * z - 0.29 * now, 0.43 * now + 52 * UNIT * (x + z), 0.95 * smooth(d, 0.3, 3) * Math.exp(-d / 18) * (1 - murky));

      disc.aim(view, submerged);
      mesh.visible = depth < 110;
    },
  };
}
