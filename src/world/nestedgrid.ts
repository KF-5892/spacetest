import * as THREE from 'three';
import type { ViewWedge } from './scatter';

const SECTORS = 64; // 方角を何等分して、描く範囲を選ぶか
const CORE = 32;    // 中心からこのセル数までは、方角によらずいつも描く
// 格子の中心はカメラから最大2セルずれる。頂点がその分だけ別の方角に見えても欠けないよう、視野を広げて選ぶ
const MARGIN = Math.asin((2.5 * Math.SQRT2) / CORE);

export interface NestedGrid {
  geometry: THREE.BufferGeometry; // 材質は配列で渡すこと(描く範囲を groups で選ぶため)
  aim(view: ViewWedge): void;     // 画面に入る方角の三角形だけを描く
}

// 端のない地面を描くためのメッシュ。カメラを中心に、外側ほど粗い格子を入れ子にする。
// 頂点は (格子番号x, 段, 格子番号z) で、実際の位置と高さは頂点シェーダで決める。
// half は1段あたりの半径(セル数)。段 n の格子間隔は最も細かい段の 2^n 倍になる。
export function createNestedGrid(levels: number, half: number): NestedGrid {
  const side = half * 2 + 1;
  const position = new Float32Array(levels * side * side * 3);
  let p = 0;
  for (let level = 0; level < levels; level++) {
    for (let j = -half; j <= half; j++) {
      for (let i = -half; i <= half; i++) {
        position[p++] = i;
        position[p++] = level;
        position[p++] = j;
      }
    }
  }

  // 三角形は、中心部、続いて段ごとに方角順で並べる。同じ方角の中では並び順を変えない
  const index: number[] = [];
  const push = (quads: number[]) => {
    for (const a of quads) index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
  };
  const core: number[] = [];
  const rings = Array.from({ length: levels }, (_, level) => {
    const sectors = Array.from({ length: SECTORS }, (): number[] => []);
    // 段どうしは最大1セルずれるので、穴を2セル小さくして重ね、継ぎ目に隙間を作らない
    const hole = level === 0 ? 0 : half / 2 - 2;
    for (let j = -half; j < half; j++) {
      for (let i = -half; i < half; i++) {
        const ring = Math.max(i, -i - 1, j, -j - 1);
        if (ring < hole) continue;
        const turn = Math.atan2(j + 0.5, i + 0.5) / (2 * Math.PI);
        const quads = level === 0 && ring < CORE ? core : sectors[Math.floor((turn - Math.floor(turn)) * SECTORS)];
        quads.push((level * side + j + half) * side + i + half);
      }
    }
    return sectors;
  });
  push(core);
  const coreEnd = index.length;
  // [段][方角] = 索引の始まり。最後の1つは、その段の終わり
  const starts = rings.map((sectors) => [
    ...sectors.map((quads) => {
      const start = index.length;
      push(quads);
      return start;
    }),
    index.length,
  ]);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex(index);
  const draw = (from: number, to: number) => {
    if (to > from) geometry.addGroup(from, to - from, 0);
  };
  return {
    geometry,
    aim({ from, to }) {
      const width = (2 * Math.PI) / SECTORS;
      const first = Math.floor((from - MARGIN) / width);
      const count = Math.min(SECTORS, Math.floor((to + MARGIN) / width) - first + 1);
      const a = ((first % SECTORS) + SECTORS) % SECTORS;
      geometry.clearGroups();
      draw(0, coreEnd);
      for (const start of starts) {
        draw(start[a], start[Math.min(a + count, SECTORS)]);
        draw(start[0], start[Math.max(a + count - SECTORS, 0)]); // 1周して先頭に戻る分
      }
    },
  };
}

// 段の境目で地形の形が跳ばないよう、外縁に近づくほど1段粗い格子の形へ寄せる。
// 先に float gridHeight(ivec2 g) を定義しておくこと。g の偶奇が1段粗い格子に乗るかどうかを表す。
const MORPH_FROM = 0.7; // 段の半径に対する割合
export const MORPH_GLSL = /* glsl */ `
float morphAmount(vec2 fromCamera, float halfExtent) {
  return smoothstep(${MORPH_FROM}, 0.95, max(abs(fromCamera.x), abs(fromCamera.y)) / halfExtent);
}

float morphedHeight(ivec2 g, float amount) {
  float h = gridHeight(g);
  ivec2 odd = g & 1;
  if (amount == 0.0 || odd == ivec2(0)) return h;
  float coarse = 0.5 * (gridHeight(g + ivec2(-odd.x, odd.y)) + gridHeight(g + ivec2(odd.x, -odd.y)));
  return mix(h, coarse, amount);
}
`;

// 最も細かい段が、そのままの形で描かれるカメラからの距離。cell はその格子間隔
export function nearReach(half: number, cell: number): number {
  return (MORPH_FROM * half - 1.5) * cell;
}

// 地面に置く物のために、描かれている地面の高さと傾きを好きな位置で求める。段の選び方も三角形の張り方も
// 上のメッシュと同じにしてあるので、遠くの粗い段の上でも物が浮いたり埋まったりしない。
// p はカメラから見た水平位置。戻り値は x=高さ, yz=傾き。先に次のものを定義しておくこと:
//   int level; float gridSpacing()=その段の格子間隔; vec2 gridOrigin()=格子点0のカメラから見た位置; gridHeight(g)
// 頂点を地平線の丸みに沿って下げている地表では、その下げ幅を drop に書く(at はカメラから見た水平位置)。
// カメラから nearReach() 以内にしか置かない物は、NEAR を定義すると計算が軽くなる
export function drawnGroundGlsl(levels: number, half: number, drop = '0.0'): string {
  return /* glsl */ `
#ifdef NEAR
// 最も細かい段が、そのままの形で描かれる範囲
void pickLevel(vec2 p) { level = 0; }
float morphAt(vec2 at) { return 0.0; }
#else
void pickLevel(vec2 p) {
  for (level = 0; level < ${levels - 1}; level++) {
    vec2 q = abs(p - gridOrigin());
    if (max(q.x, q.y) < gridSpacing() * ${half.toFixed(1)}) break;
  }
}
float morphAt(vec2 at) { return morphAmount(at, gridSpacing() * ${half.toFixed(1)}); }
#endif

float nodeHeight(ivec2 g) {
  vec2 at = gridOrigin() + vec2(g) * gridSpacing();
  return morphedHeight(g, morphAt(at)) - (${drop});
}

vec3 drawnGround(vec2 p) {
  pickLevel(p);
  float s = gridSpacing();
  vec2 q = (p - gridOrigin()) / s;
  ivec2 g = ivec2(floor(q));
  vec2 f = q - vec2(g);
  float right = nodeHeight(g + ivec2(1, 0));
  float down = nodeHeight(g + ivec2(0, 1));
  if (f.x + f.y < 1.0) {
    float h = nodeHeight(g);
    vec2 rise = vec2(right, down) - h;
    return vec3(h + dot(rise, f), rise / s);
  }
  float h = nodeHeight(g + ivec2(1, 1));
  vec2 rise = h - vec2(down, right);
  return vec3(h - dot(rise, 1.0 - f), rise / s);
}

// p にある物が画面に入りようがなければ true。頂点の重い計算をする前に捨てるために使う。
// size は影まで含めた物の広がり。高さは最寄りの格子点で代用するので、そのずれの分も広めに見る
bool offscreen(vec2 p, float size) {
  pickLevel(p);
  float s = gridSpacing();
  vec2 at = p;
  float h = gridHeight(ivec2(round((p - gridOrigin()) / s))) - (${drop});
  vec3 v = mat3(viewMatrix) * vec3(p.x, h - cameraPosition.y, p.y);
  vec2 k = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vec2 out2 = (abs(v.xy) * k + v.z) / sqrt(k * k + 1.0);
  return max(out2.x, out2.y) > size + 1.5 * s + 0.03 * length(p);
}
`;
}
