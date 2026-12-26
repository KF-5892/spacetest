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
