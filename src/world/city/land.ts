import * as THREE from 'three';

// 街とそのまわりの標高。中心から離れるほど粗い3枚を重ねる(tools/earth/ground.py が作る)
export const N = 1024;
export const CELLS = [20, 80, 320]; // 標高の点の間隔(m)。それぞれ N×N
const UNITS = [0.2, 1, 4];
const HALVES = CELLS.map((cell) => (N / 2) * cell);
export const EDGE = HALVES[2]; // これより外では、地形を鏡に映して繰り返す

// となりとの差を、縦横に足し戻す
export function readLand(bytes: Uint8Array): Float32Array<ArrayBuffer>[] {
  return UNITS.map((unit, k) => {
    const [low, high] = [2 * k, 2 * k + 1].map((part) => bytes.subarray(part * N * N, (part + 1) * N * N));
    const out = new Float32Array(N * N);
    const above = new Int32Array(N);
    for (let j = 0, i = 0; j < N; j++) {
      let run = 0;
      for (let c = 0; c < N; c++, i++) {
        run += ((low[i] | (high[i] << 8)) << 16) >> 16;
        above[c] += run;
        out[i] = above[c] * unit;
      }
    }
    return out;
  });
}

// 端より外では、端を鏡にして折り返す
export function folded(v: number): number {
  const w = Math.abs(((((v + EDGE) % (4 * EDGE)) + 4 * EDGE) % (4 * EDGE)) - 2 * EDGE);
  return EDGE - w === 0 ? 0 : EDGE - w;
}

// (x, z) の標高。描かれている地面と同じ点を、同じように結ぶ
export function landAt(levels: Float32Array[], x: number, z: number): number {
  const [px, pz] = Math.max(Math.abs(x), Math.abs(z)) < EDGE ? [x, z] : [folded(x), folded(z)];
  const far = Math.max(Math.abs(px), Math.abs(pz));
  const k = far < HALVES[0] - CELLS[0] ? 0 : far < HALVES[1] - CELLS[1] ? 1 : 2;
  const [u, v] = [px / CELLS[k] + N / 2, pz / CELLS[k] + N / 2];
  const [i, j] = [Math.min(N - 2, Math.max(0, Math.floor(u))), Math.min(N - 2, Math.max(0, Math.floor(v)))];
  const [a, b] = [Math.min(1, Math.max(0, u - i)), Math.min(1, Math.max(0, v - j))];
  const level = levels[k];
  const at = j * N + i;
  return (level[at] * (1 - a) + level[at + 1] * a) * (1 - b) + (level[at + N] * (1 - a) + level[at + N + 1] * a) * b;
}

export function landTextures(levels: Float32Array<ArrayBuffer>[]): THREE.DataTexture[] {
  return levels.map((level) => {
    const half = Uint16Array.from(level, (h) => THREE.DataUtils.toHalfFloat(h));
    const texture = new THREE.DataTexture(half, N, N, THREE.RedFormat, THREE.HalfFloatType);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  });
}

// 地面の丸みと、空気で光が曲がる分を合わせた、見かけの地球の半径の2倍
const ROUND = 2 * 6371000 * 1.15;
export const SAG = (d2: number): number => d2 / ROUND;

// 地面の高さ。先に int level と、格子の点から世界の座標への対応を用意しておく(ground.ts)
export const LAND_GLSL = /* glsl */ `
uniform sampler2D uLand0, uLand1, uLand2;
float sag(vec2 rel) { return dot(rel, rel) / ${ROUND.toFixed(1)}; }
float foldedAt(float v) {
  const float E = ${EDGE.toFixed(1)};
  return E - abs(mod(v + E, 4.0 * E) - 2.0 * E);
}
// at は、標高の最も細かい点を単位とする番号
float landAtCell(ivec2 at) {
  ivec2 near = abs(at);
  if (max(near.x, near.y) < ${N / 2 - 1}) return texelFetch(uLand0, at + ${N / 2}, 0).r;
  vec2 p = vec2(at) * ${CELLS[0].toFixed(1)};
  if (max(abs(p.x), abs(p.y)) < ${(HALVES[1] - CELLS[1]).toFixed(1)}) return textureLod(uLand1, (p / ${CELLS[1].toFixed(1)} + ${(N / 2 + 0.5).toFixed(1)}) / ${N.toFixed(1)}, 0.0).r;
  p = vec2(foldedAt(p.x), foldedAt(p.y));
  return textureLod(uLand2, (p / ${CELLS[2].toFixed(1)} + ${(N / 2 + 0.5).toFixed(1)}) / ${N.toFixed(1)}, 0.0).r;
}
`;
