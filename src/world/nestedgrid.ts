import * as THREE from 'three';

// 端のない地面を描くためのメッシュ。カメラを中心に、外側ほど粗い格子を入れ子にする。
// 頂点は (格子番号x, 段, 格子番号z) で、実際の位置と高さは頂点シェーダで決める。
// half は1段あたりの半径(セル数)。段 n の格子間隔は最も細かい段の 2^n 倍になる。
export function createNestedGrid(levels: number, half: number): THREE.BufferGeometry {
  const side = half * 2 + 1;
  const position = new Float32Array(levels * side * side * 3);
  const index: number[] = [];
  let p = 0;
  for (let level = 0; level < levels; level++) {
    const first = p / 3;
    for (let j = -half; j <= half; j++) {
      for (let i = -half; i <= half; i++) {
        position[p++] = i;
        position[p++] = level;
        position[p++] = j;
      }
    }
    // 段どうしは最大1セルずれるので、穴を2セル小さくして重ね、継ぎ目に隙間を作らない
    const hole = level === 0 ? 0 : half / 2 - 2;
    for (let j = -half; j < half; j++) {
      for (let i = -half; i < half; i++) {
        if (i >= -hole && i < hole && j >= -hole && j < hole) continue;
        const a = first + (j + half) * side + (i + half);
        index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(index);
  return geo;
}

// 段の境目で地形の形が跳ばないよう、外縁に近づくほど1段粗い格子の形へ寄せる。
// 先に float gridHeight(ivec2 g) を定義しておくこと。g の偶奇が1段粗い格子に乗るかどうかを表す。
export const MORPH_GLSL = /* glsl */ `
float morphAmount(vec2 fromCamera, float halfExtent) {
  return smoothstep(0.7, 0.95, max(abs(fromCamera.x), abs(fromCamera.y)) / halfExtent);
}

float morphedHeight(ivec2 g, float amount) {
  float h = gridHeight(g);
  ivec2 odd = g & 1;
  if (amount == 0.0 || odd == ivec2(0)) return h;
  float coarse = 0.5 * (gridHeight(g + ivec2(-odd.x, odd.y)) + gridHeight(g + ivec2(odd.x, -odd.y)));
  return mix(h, coarse, amount);
}
`;

// 地面に置く物のために、描かれている地面の高さと傾きを好きな位置で求める。段の選び方も三角形の張り方も
// 上のメッシュと同じにしてあるので、遠くの粗い段の上でも物が浮いたり埋まったりしない。
// p はカメラから見た水平位置。戻り値は x=高さ, yz=傾き。先に次のものを定義しておくこと:
//   int level; float gridSpacing()=その段の格子間隔; vec2 gridOrigin()=格子点0のカメラから見た位置; gridHeight(g)
// 頂点を地平線の丸みに沿って下げている地表では、その下げ幅を drop に書く(at はカメラから見た水平位置)
export function drawnGroundGlsl(levels: number, half: number, drop = '0.0'): string {
  return /* glsl */ `
float nodeHeight(ivec2 g) {
  float s = gridSpacing();
  vec2 at = gridOrigin() + vec2(g) * s;
  return morphedHeight(g, morphAmount(at, s * ${half.toFixed(1)})) - (${drop});
}

void pickLevel(vec2 p) {
  for (level = 0; level < ${levels - 1}; level++) {
    vec2 q = abs(p - gridOrigin());
    if (max(q.x, q.y) < gridSpacing() * ${half.toFixed(1)}) break;
  }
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
