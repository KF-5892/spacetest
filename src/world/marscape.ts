import { Heightfield } from './heightfield';

// 火星の地形データを作る。Web Worker でも動かすので、ここでは three.js や DOM に触れない。
//  - terrainHeight: 元の地形。ツアーの飛行経路と峡谷はこの関数だけで決まる。周期的ではない
//  - buildMarsTerrain: 自由飛行用に、元の地形の端どうしをつないだ周期地形

const SIZE = 10240; // 地形の周期。霞で見通せる距離より広く取り、同じ景色が同時に映らないようにする
const TEXELS = 1024; // 格子は10m。ツアーの地形メッシュと同じ間隔で、頂点の位置もそろう
const SEAM = 1000; // 周期の端の手前、この幅で反対側の地形へ移る

// --- 決定論的な2D値ノイズ ---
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

// --- 地形の部品 ---
type Noise = (x: number, z: number) => number;

const dunes: Noise = (x, z) => fbm2(x * 0.004, z * 0.004);
const mesas: Noise = (x, z) => fbm2(x * 0.0015 + 10, z * 0.0015 - 5);
const mesaTops: Noise = (x, z) => fbm2(x * 0.006 - 3, z * 0.006 + 8);
const canyonFloor: Noise = (x, z) => fbm2(x * 0.008, z * 0.008);

// 峡谷の中心線(xに対するz)
export function canyonCenter(x: number): number {
  return 260 * Math.sin(x * 0.0011) + 90 * Math.sin(x * 0.0037 + 1.7);
}

// 峡谷の中心から縁までの幅
function canyonHalfWidth(x: number): number {
  return 150 + 45 * fbm2(x * 0.0021, 3.7);
}

// 部品の組み立て: 砂丘 + 台地(メサ) を峡谷が切り裂く。noise は、その地点での各ノイズの値を返す
function assemble(fromCenter: number, halfW: number, noise: (f: Noise) => number): number {
  const mesaMask = sstep(0.05, 0.45, noise(mesas));
  const mesa = mesaMask > 0 ? mesaMask * (58 + 22 * noise(mesaTops)) : 0;
  const h = noise(dunes) * 14 + mesa + 14;
  const wall = sstep(halfW, halfW * 0.42, fromCenter); // 峡谷内で1
  if (wall === 0) return h;
  const floor = -85 + noise(canyonFloor) * 6;
  return h + (floor - h) * wall;
}

// 元の地形の高さ
export function terrainHeight(x: number, z: number): number {
  return assemble(Math.abs(z - canyonCenter(x)), canyonHalfWidth(x), (f) => f(x, z));
}

// 周期地形の1座標。端の近くでは、反対側から続く地形の座標 other を重み w で混ぜる(端でちょうど半々)
interface Station {
  at: number;
  other: number;
  w: number;
  // ノイズ用の重み。単純に混ぜると起伏が打ち消し合って平らになるので、振れ幅を保つよう割り増す
  near: number;
  far: number;
}

function station(at: number): Station {
  const w = 0.5 * sstep(SIZE / 2 - SEAM, SIZE / 2, Math.abs(at));
  const gain = 1 / Math.hypot(1 - w, w);
  return { at, other: at - SIZE * Math.sign(at), w, near: (1 - w) * gain, far: w * gain };
}

function blend(f: (v: number) => number, s: Station): number {
  return s.w === 0 ? f(s.at) : f(s.at) * (1 - s.w) + f(s.other) * s.w;
}

function blendNoise(f: Noise, x: Station, z: Station): number {
  const across = (zv: number) => (x.w === 0 ? f(x.at, zv) : f(x.at, zv) * x.near + f(x.other, zv) * x.far);
  return z.w === 0 ? across(z.at) : across(z.at) * z.near + across(z.other) * z.far;
}

export interface MarsTerrain {
  n: number;
  size: number;
  height: Float32Array<ArrayBuffer>;
  normal: Uint8Array<ArrayBuffer>; // RG=法線の(x, z)
}

function packNormals({ n, cell, data }: Heightfield): Uint8Array<ArrayBuffer> {
  const mask = n - 1;
  const out = new Uint8Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    const row = j * n;
    const up = ((j + 1) & mask) * n;
    const down = ((j - 1) & mask) * n;
    for (let i = 0; i < n; i++) {
      const dx = (data[row + ((i + 1) & mask)] - data[row + ((i - 1) & mask)]) / (2 * cell);
      const dz = (data[up + i] - data[down + i]) / (2 * cell);
      const k = 127.5 / Math.sqrt(1 + dx * dx + dz * dz);
      out[(row + i) * 2] = Math.round(127.5 - dx * k);
      out[(row + i) * 2 + 1] = Math.round(127.5 - dz * k);
    }
  }
  return out;
}

// 端から SEAM より内側は terrainHeight と同じ地形になるので、自由飛行でもツアーと同じ峡谷を飛べる
export function buildMarsTerrain(): MarsTerrain {
  const field = new Heightfield(TEXELS, SIZE);
  const { n, cell, data } = field;
  const stations = Array.from({ length: n }, (_, i) => station(field.wrap(i * cell)));
  // 高さどうしを混ぜると、ずれた2本の峡谷が半分の深さで重なってしまう。
  // 中心線と幅のほうを混ぜ、1本の峡谷のまま反対側へつなぐ
  const centers = stations.map((x) => blend(canyonCenter, x));
  const halfWidths = stations.map((x) => blend(canyonHalfWidth, x));
  for (let j = 0; j < n; j++) {
    const z = stations[j];
    for (let i = 0; i < n; i++) {
      const x = stations[i];
      data[j * n + i] = assemble(Math.abs(z.at - centers[i]), halfWidths[i], (f) => blendNoise(f, x, z));
    }
  }
  return { n, size: SIZE, height: data, normal: packNormals(field) };
}
