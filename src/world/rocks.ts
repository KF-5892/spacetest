import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { seededRandom } from './heightfield';
import { NOISE_GLSL } from './noise';
import { Scatter } from './scatter';
import type { ScatterOptions, ViewWedge } from './scatter';

// ============================================================
// 地面に散らばる岩とその影
//  - 形は「球を平面で削った多面体」。平面の組だけを持ち、頂点と画素の両方で同じ式から形と面の向きを求める
//  - 高さは頂点シェーダで、描かれている地面に合わせる
// ============================================================

const PLANES = 12; // 1個の岩を削る平面の数
const SHAPES = 64; // 形の種類

const BULK = 4;    // 中心から、最も長い影の先までの距離が、直径の何倍に収まるか
const LIFT = 0.55; // 岩の中心を、高さの半分の何倍まで地面から出すか(残りは埋まる)

interface Shape {
  planes: THREE.Vector3[]; // (外向きの法線 ÷ 中心からの距離)
  top: number;             // 中心から上端までと、横の端まで。平均の半径を1とする
  reach: number;
}

// 中心から d の向きの表面までの距離。12乗の和で平面どうしをつなぐ。乗数が大きいほど角が鋭い
function surfaceAt(planes: THREE.Vector3[], d: THREE.Vector3): number {
  let sum = 0;
  for (const p of planes) {
    const t = Math.max(0, d.dot(p));
    const t3 = t * t * t;
    sum += t3 * t3 * t3 * t3;
  }
  return sum ** (-1 / 12);
}

function createShapes(): Shape[] {
  const rand = seededRandom(7);
  const d = new THREE.Vector3();
  return Array.from({ length: SHAPES }, () => {
    const planes: THREE.Vector3[] = [];
    const turn = rand() * 6.28;
    for (let i = 0; i < PLANES; i++) {
      // 球面に均等に並ぶ向き(フィボナッチ格子)を少しずつずらす
      const y = 1 - (2 * i + 1) / PLANES;
      const a = i * 2.39996 + turn;
      const r = Math.sqrt(1 - y * y);
      const n = new THREE.Vector3(r * Math.cos(a) + rand() - 0.5, y + (rand() - 0.5) * 0.7, r * Math.sin(a) + rand() - 0.5);
      planes.push(n.normalize().divideScalar(0.68 + 0.42 * rand()));
    }
    // 真上から見た平均の半径を1にそろえ、どの形でも指定した直径になるようにする
    let radius = 0;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      radius += surfaceAt(planes, d.set(Math.cos(a), 0, Math.sin(a))) / 24;
    }
    for (const p of planes) p.multiplyScalar(radius);

    let top = 0;
    let reach = 0;
    for (let i = 0; i < 400; i++) {
      const y = 1 - (2 * i + 1) / 400;
      const r = Math.sqrt(1 - y * y);
      const w = surfaceAt(planes, d.set(r * Math.cos(i * 2.39996), y, r * Math.sin(i * 2.39996)));
      top = Math.max(top, w * y);
      reach = Math.max(reach, w * r);
    }
    return { planes, top, reach };
  });
}

const shapes = createShapes();

function createTable(columns: number, format: THREE.PixelFormat, data: Float32Array<ArrayBuffer>): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, columns, SHAPES, format, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

// 岩の中心から見た向きごとの、そこにある面の向き。画素ごとに12枚の平面を調べる代わりに、1回読むだけで済ませる。
// 全方向を正八面体に写して正方形に広げ、形の種類ごとに1ますずつ並べてある
const FACE_TILE = 64; // 1ますの一辺(画素)。隣のますの色が混ざらないよう、外側の1画素は続きの向きを重ねて持つ
const FACE_SIDE = Math.sqrt(SHAPES);
function createFaceTable(): THREE.DataTexture {
  const width = FACE_TILE * FACE_SIDE;
  const texels = new Uint8Array(width * width * 4);
  const n = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (let row = 0; row < width; row++) {
    for (let col = 0; col < width; col++) {
      const { planes } = shapes[Math.floor(row / FACE_TILE) * FACE_SIDE + Math.floor(col / FACE_TILE)];
      let u = ((col % FACE_TILE) - 0.5) / (FACE_TILE / 2 - 1) - 1;
      let v = ((row % FACE_TILE) - 0.5) / (FACE_TILE / 2 - 1) - 1;
      // 正方形の外は、辺の中点で裏返した所につながる
      if (Math.abs(u) > 1) [u, v] = [Math.sign(u) * 2 - u, -v];
      if (Math.abs(v) > 1) [u, v] = [-u, Math.sign(v) * 2 - v];
      const y = 1 - Math.abs(u) - Math.abs(v);
      if (y < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
      d.set(u, y, v).normalize();
      n.set(0, 0, 0);
      for (const p of planes) n.addScaledVector(p, Math.max(0, d.dot(p)) ** 11); // surfaceAt() の式の傾き
      n.normalize();
      const k = (row * width + col) * 4;
      texels[k] = n.x * 127.5 + 127.5;
      texels[k + 1] = n.y * 127.5 + 127.5;
      texels[k + 2] = n.z * 127.5 + 127.5;
    }
  }
  const texture = new THREE.DataTexture(texels, width, width, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
const faceTable = createFaceTable();

// 岩のもとになる球に近い多面体。細かさ0は八面体、1は正二十面体で、2からは面をさらに分ける
interface Ball {
  geometry: THREE.BufferGeometry;
  reach: THREE.DataTexture; // 中心から、削ったあとの表面までの距離。行=形の種類, 列=多面体の頂点
}
const knownBalls = new Map<number, Ball>();
function ballOf(facets: number): Ball {
  const known = knownBalls.get(facets);
  if (known) return known;
  const solid = facets === 0 ? new THREE.OctahedronGeometry() : new THREE.IcosahedronGeometry(1, facets - 1);
  solid.deleteAttribute('normal');
  solid.deleteAttribute('uv');
  // 球に内接する多面体は、粗いほど小さく見える。どの向きから見ても平均が同じ大きさになるよう広げる(見かけの面積の平均は、表面積の1/4)
  const position = solid.getAttribute('position');
  const triangle = new THREE.Triangle();
  let area = 0;
  for (let i = 0; i < position.count; i += 3) area += triangle.setFromAttributeAndIndices(position, i, i + 1, i + 2).getArea();
  const swell = Math.sqrt((4 * Math.PI) / area);

  const geometry = mergeVertices(solid);
  const corner = geometry.getAttribute('position');
  const d = new THREE.Vector3();
  const reach = new Float32Array(SHAPES * corner.count);
  shapes.forEach(({ planes }, s) => {
    for (let i = 0; i < corner.count; i++) reach[s * corner.count + i] = swell * surfaceAt(planes, d.fromBufferAttribute(corner, i));
  });
  const ball = { geometry, reach: createTable(corner.count, THREE.RedFormat, reach) };
  knownBalls.set(facets, ball);
  return ball;
}

// 岩の当たり判定。機体は地面から5mまで下がれるので、それに届く高さの岩は地面の盛り上がりとして扱い、上を越えさせる
export interface Obstacle { top: number; reach: number } // 地面から出ている高さと、中心から横の端までの長さ
export const ROCK_SKIRT = 12; // 岩の手前から持ち上がり始める距離

// 直径 d の岩が機体に届くなら、その大きさ。乱数の使い方は、下の VERTEX と同じ
export function obstacleOf(d: number, random: number): Obstacle | null {
  const shape = shapes[Math.min(Math.floor(random * SHAPES), SHAPES - 1)];
  const tall = 0.5 + 0.35 * ((random * 29) % 1);
  const top = 0.5 * d * tall * (shape.top + LIFT);
  return top < 3.5 ? null : { top, reach: 0.5 * d * 1.12 * shape.reach };
}

// 岩の中心から away 離れた所の、盛り上がりの高さ
export function riseOver({ top, reach }: Obstacle, away: number): number {
  const t = Math.min(1, Math.max(0, (away - reach) / ROCK_SKIRT));
  return top * (1 - t * t * (3 - 2 * t));
}

// 岩1個の値は (x, z, 直径, 乱数 0..1)。乱数1つから、形・向き・高さの違いをすべて決める
const VERTEX = (ground: string) => /* glsl */ `
attribute vec4 place;
uniform vec2 uOrigin;
uniform float uRange;
uniform vec3 uToSun;
uniform highp sampler2D uReach;
varying vec3 vRel;
varying vec3 vShape;
varying float vAbove;
flat varying int vKind;
flat varying float vRandom;
flat varying vec3 vStretch;
flat varying vec2 vTurn;
flat varying vec2 vSlope;
flat varying vec2 vSite;
${ground}
void main() {
  vec2 center = uOrigin + place.xy;
  if (offscreen(center, ${BULK.toFixed(1)} * place.z)) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec3 g = drawnGround(center);
  vSlope = g.yz;
  // 遠くの岩と、岩がとどまれないほど急な斜面の岩は、縮めて消す
  float radius = 0.5 * place.z * (1.0 - smoothstep(0.8, 1.0, length(center) / uRange)) * (1.0 - smoothstep(0.7, 0.9, length(g.yz)));
  vec3 r = fract(place.w * vec3(17.0, 29.0, 43.0));
  vKind = min(int(place.w * ${SHAPES}.0), ${SHAPES - 1});
  vRandom = place.w;
  vStretch = vec3(1.12, 0.5 + 0.35 * r.y, 0.78 + 0.2 * r.z);
  vTurn = vec2(cos(r.x * 6.2832), sin(r.x * 6.2832));
  vShape = position * texelFetch(uReach, ivec2(gl_VertexID, vKind), 0).r;

  vec3 q = vShape * vStretch * radius;
  q.xz = mat2(vTurn.x, vTurn.y, -vTurn.y, vTurn.x) * q.xz;
  float above = q.y + ${LIFT} * vStretch.y * radius; // 地面からの高さ
  vAbove = above / max(radius, 1e-4);
  vSite = rockSite(center);
  vec3 p = vec3(center.x + q.x, g.x + dot(vSlope, q.xz) + above, center.y + q.z);
#ifdef SHADOW
  // 日の光に沿って地面まで下ろす。遠い側は、影が落ちた先の地面の高さに合わせる
  p.xz -= uToSun.xz * max(above, 0.0) / max(uToSun.y - dot(g.yz, uToSun.xz), 0.12);
  g = drawnGround(p.xz);
  p.y = g.x;
#endif
  vRel = vec3(p.x, p.y - cameraPosition.y, p.z);
  vec3 seen = vRel;
#ifdef SHADOW
  // 地面と重なってちらつかないよう、わずかに手前で描く。地面からの高さにして岩の大きさ相応までに抑え、
  // 網目状の尾根に埋もれた岩の影が、尾根の上に浮き出ないようにする
  float lift = (0.1 + 0.1 * place.z) / abs(dot(vRel, vec3(-g.y, 1.0, -g.z)));
  seen *= 1.0 - min(min(0.02, 2.0 / length(vRel) + 0.002), lift);
#endif
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * seen, 1.0);
}
`;

const ROCK_FRAGMENT = (light: string) => /* glsl */ `
varying vec3 vRel;
varying vec3 vShape;
varying float vAbove;
flat varying int vKind;
flat varying float vRandom;
flat varying vec3 vStretch;
flat varying vec2 vTurn;
flat varying vec2 vSlope;
flat varying vec2 vSite;
uniform sampler2D uFaces;
${NOISE_GLSL}
${light}
// 岩の中心から d の向きにある面の向き
vec3 faceAt(int kind, vec3 d) {
  d /= abs(d.x) + abs(d.y) + abs(d.z);
  vec2 p = d.y >= 0.0 ? d.xz : (1.0 - abs(d.zx)) * vec2(d.x < 0.0 ? -1.0 : 1.0, d.z < 0.0 ? -1.0 : 1.0);
  vec2 tile = vec2(kind % ${FACE_SIDE}, kind / ${FACE_SIDE});
  vec2 at = (tile + 0.5 + p * ${(0.5 - 1 / FACE_TILE).toFixed(6)}) / ${FACE_SIDE}.0;
  return textureLod(uFaces, at, 0.0).xyz * 2.0 - 1.0;
}
void main() {
  // 岩の形の上で求めた面の向きを、伸び縮み・回転・地面の傾きに合わせて直す
  vec3 N = faceAt(vKind, vShape) / vStretch;
  N.xz = mat2(vTurn.x, vTurn.y, -vTurn.y, vTurn.x) * N.xz;
  N = normalize(vec3(N.xz - vSlope * N.y, N.y).xzy);

  // 近くで見たときだけ、細かな凹凸を足す
  float grain = 0.0;
  vec3 px = dFdx(vRel);
  vec3 py = dFdy(vRel);
  float near = 1.0 - smoothstep(0.02, 0.12, length(fwidth(vShape)));
  if (near > 0.0) {
    vec3 s = vShape + vRandom * 40.0;
    grain = (0.55 * snoise(s * 1.9) + 0.3 * snoise(s * 4.7) + 0.15 * snoise(s * 11.0)) * near;
    vec3 a = cross(py, N);
    vec3 b = cross(N, px);
    float det = dot(px, a);
    float bump = 0.034 * length(px) / max(length(dFdx(vShape)), 1e-5);
    N = normalize(abs(det) * N - bump * sign(det) * (dFdx(grain) * a + dFdy(grain) * b));
  }
  gl_FragColor = vec4(rockColor(N, grain), 1.0);
}
`;

const SHADOW_FRAGMENT = (shade: string) => /* glsl */ `
varying vec3 vRel;
flat varying vec2 vSlope;
${shade}
void main() {
  gl_FragColor = vec4(shadedGround(), 1.0);
}
`;

// 岩を置く地表の側が用意するもの
export interface RockSetting {
  uniforms: Record<string, THREE.IUniform>;
  toSun: THREE.Vector3;
  // 頂点シェーダ: drawnGroundGlsl() と、岩の場所の性質を返す vec2 rockSite(vec2 p)
  ground: string;
  near: number;   // 地面の nearReach()
  light: string;  // 岩の画素シェーダ: vec3 rockColor(vec3 N, float grain)
  // 影の画素シェーダ: 影の中の地面の色 vec3 shadedGround()。LARGEST は岩の直径の最大。影が要らなければ省く
  shade?: string;
}

export interface RockOptions extends Omit<ScatterOptions, 'bulk'> {
  facets: number[]; // 形の細かさ。detail の距離ごとに粗くしていく
  largest: number;  // 直径の最大
}

// 描く順。地面(0)に、砂や地肌の模様をなじませ、影を掛けてから、岩を描く
export const COVER_ORDER = 1;
export const SHADOW_ORDER = 2;
export const ROCK_ORDER = 3;

// 地面にほぼ重ねて描く物は、奥行きだけをわずかに手前へずらし、地面とのちらつきを防ぐ
export const NUDGE = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8 };

export interface RockLayer { rocks: THREE.Mesh[]; shadows: THREE.Mesh[]; scatter: Scatter }

export function createRocks(setting: RockSetting, options: RockOptions): RockLayer {
  const bulk = BULK * options.largest;
  const balls = options.facets.map(ballOf);
  const scatter = new Scatter(balls.map((ball) => ball.geometry), 4, { ...options, bulk });
  // 影は輪郭しか見えないので、粗い形で足りる
  const shadowBalls = options.facets.map((facets) => ballOf(Math.ceil(facets / 2)));
  const uniforms = {
    ...setting.uniforms,
    uFaces: { value: faceTable },
    uOrigin: scatter.origin,
    uRange: { value: options.range },
    uToSun: { value: setting.toSun },
  };
  const near = options.range + bulk < setting.near ? { NEAR: '' } : {};
  const meshes = (order: number, from: Ball[], geometries: THREE.BufferGeometry[], { defines, ...material }: THREE.ShaderMaterialParameters) => geometries.map((geometry, i) => {
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uReach: { value: from[i].reach } },
      vertexShader: VERTEX(setting.ground),
      defines: { ...near, ...defines },
      ...material,
    }));
    mesh.renderOrder = order;
    mesh.frustumCulled = false; // 頂点はシェーダで動かす
    return mesh;
  });
  return {
    scatter,
    rocks: meshes(ROCK_ORDER, balls, scatter.geometries, { fragmentShader: ROCK_FRAGMENT(setting.light) }),
    // 下の色と影の中の色の、暗い方を残す。岩が込み合って影が重なっても、1つ分より暗くならない
    shadows: !setting.shade ? [] : meshes(SHADOW_ORDER, shadowBalls, scatter.instance(shadowBalls.map((ball) => ball.geometry)), {
      defines: { SHADOW: '', LARGEST: options.largest.toFixed(1) },
      fragmentShader: SHADOW_FRAGMENT(setting.shade),
      blending: THREE.CustomBlending,
      blendEquation: THREE.MinEquation,
      depthWrite: false,
      ...NUDGE,
    }),
  };
}

// 大きさ別に並べた岩をまとめて扱う。先頭の minor 層は、数が多いわりに小さな岩で、低画質では省く
export function gatherRocks(layers: RockLayer[], minor: number): { group: THREE.Group; follow(camera: THREE.Vector3, view: ViewWedge, lite: boolean): void } {
  const group = new THREE.Group();
  const small = new THREE.Group();
  group.add(small);
  layers.forEach(({ rocks, shadows }, i) => (i < minor ? small : group).add(...shadows, ...rocks));
  return {
    group,
    follow({ x, z }, view, lite) {
      small.visible = !lite;
      for (let i = lite ? minor : 0; i < layers.length; i++) layers[i].scatter.follow(x, z, view);
    },
  };
}
