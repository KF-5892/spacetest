import { Heightfield, periodicNoise, seededRandom } from '../heightfield';

// 雲の形のもとになる、端と端がつながる2枚の模様。Web Worker で作るので、ここでは three.js や DOM に触れない。
// 巨大惑星の雲を近くから写した写真はないので、形は、計算で作った想像のもの
//  - puffs: もくもくした塊。大きな丸の上に、小さな丸を何段も重ねる
//  - flow: 風に流された筋。うねりを、別のうねりで引き伸ばす。値の分布をならしてあり、c より大きい所の面積が 1 - c になる

export const TILE = 512;       // 1辺の画素数
export const PUFF_SLOPE = 24;  // 傾きの、色で表せる最大。高さの幅と、模様の1周期を、どちらも1とする
export const FLOW_SLOPE = 12;

export interface CloudTiles {
  puffs: Uint8Array<ArrayBuffer>; // 1画素に4つずつ。高さ、x と z の向きの傾き、もう1つの高さ(flow では、別の筋)
  flow: Uint8Array<ArrayBuffer>;
}

// 丸を敷きつめる。rise は、丸の中心をどれだけ下の面から持ち上げるか(半径に対する割合)
function heap(field: Float32Array, count: number, small: number, large: number, rise: number, rand: () => number): void {
  const under = field.slice();
  const mask = TILE - 1;
  for (let k = 0; k < count; k++) {
    const [x, z] = [rand() * TILE, rand() * TILE];
    const r = small + (large - small) * rand() ** 2;
    const base = under[(Math.floor(z) & mask) * TILE + (Math.floor(x) & mask)] + rise * r;
    for (let j = Math.ceil(z - r); j <= z + r; j++) {
      const left = r * r - (j - z) ** 2;
      const row = (j & mask) * TILE;
      for (let i = Math.ceil(x - r); i <= x + r; i++) {
        const deep = left - (i - x) ** 2;
        if (deep <= 0) continue;
        const h = base + Math.sqrt(deep);
        const at = row + (i & mask);
        if (h > field[at]) field[at] = h;
      }
    }
  }
}

// 隣どうしをならす。丸の境目のとがりを取る
function soften(field: Float32Array): Float32Array {
  const mask = TILE - 1;
  const pass = (from: Float32Array, step: (i: number, j: number, k: number) => number) =>
    from.map((v, at) => 0.5 * v + 0.25 * (from[step(at % TILE, Math.floor(at / TILE), -1)] + from[step(at % TILE, Math.floor(at / TILE), 1)]));
  const once = (from: Float32Array) => pass(pass(from, (i, j, k) => j * TILE + ((i + k) & mask)), (i, j, k) => ((j + k) & mask) * TILE + i);
  return once(once(field));
}

function blend(cells: readonly number[], rand: () => number, fade = 0.5): Float32Array {
  const [sum, part] = [new Float32Array(TILE * TILE), new Float32Array(TILE * TILE)];
  cells.forEach((count, k) => {
    periodicNoise(TILE, count, rand, part);
    const weight = fade ** k;
    for (let i = 0; i < sum.length; i++) sum[i] += weight * part[i];
  });
  return sum;
}

// 値の小さい順に並べたときの、位置(0..1)に置き換える
function level(field: Float32Array): void {
  const order = Float32Array.from(field).sort();
  const last = order.length - 1;
  for (let i = 0; i < field.length; i++) {
    let [a, b] = [0, last];
    while (b - a > 1) {
      const middle = (a + b) >> 1;
      if (order[middle] <= field[i]) a = middle;
      else b = middle;
    }
    field[i] = a / last;
  }
}

// もとの模様を、(east, south) の分だけずらして読む
function warped(field: Float32Array, east: Float32Array, south: Float32Array, reach: number): Float32Array {
  const from = new Heightfield(TILE, TILE, field as Float32Array<ArrayBuffer>);
  return field.map((_, at) => from.at((at % TILE) + reach * east[at], Math.floor(at / TILE) + reach * south[at]));
}

function pack(height: Float32Array, other: Float32Array, steep: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(TILE * TILE * 4);
  const mask = TILE - 1;
  const byte = (x: number) => Math.round(255 * Math.min(1, Math.max(0, x)));
  const slope = (rise: number) => byte(0.5 + ((rise * TILE) / 2 / steep) * 0.5);
  for (let j = 0; j < TILE; j++) {
    const [row, up, down] = [j, (j - 1) & mask, (j + 1) & mask].map((k) => k * TILE);
    for (let i = 0; i < TILE; i++) {
      const at = 4 * (row + i);
      out[at] = byte(height[row + i]);
      out[at + 1] = slope(height[row + ((i + 1) & mask)] - height[row + ((i - 1) & mask)]);
      out[at + 2] = slope(height[down + i] - height[up + i]);
      out[at + 3] = byte(other[row + i]);
    }
  }
  return out;
}

export function buildCloudTiles(): CloudTiles {
  const rand = seededRandom(1610);
  const puffs = blend([3, 6, 12], rand).map((v) => 10 * v);
  heap(puffs, 70, 30, 74, -0.45, rand);
  heap(puffs, 620, 10, 30, -0.35, rand);
  heap(puffs, 4200, 4, 12, -0.45, rand);
  const top = puffs.reduce((a, b) => Math.max(a, b));
  const low = puffs.reduce((a, b) => Math.min(a, b));
  const round = soften(puffs.map((v) => (v - low) / (top - low)));

  const [east, south] = [blend([3, 6, 12, 24], rand), blend([3, 6, 12, 24], rand)];
  const flow = warped(blend([4, 8, 16, 32, 64, 128], rand, 0.56), east, south, 46);
  const wisps = warped(blend([6, 12, 24, 48, 96], rand, 0.62), south, east, 30);
  level(flow);
  level(wisps);
  return { puffs: pack(round, wisps, PUFF_SLOPE), flow: pack(flow, wisps, FLOW_SLOPE) };
}
