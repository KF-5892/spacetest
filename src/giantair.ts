import { BODIES } from './sky/bodies';
import { MASS } from './sky/elements';

// ============================================================
// 木星・土星・天王星・海王星の大気(FR-76)。気圧ごとの気温の表と、それを積み上げて求めた高さ
//  - 地面がないので、気圧が1,000 hPa(地球の海面とほぼ同じ)になる所を、高さ0とする
//  - 気温は、木星に落ちた探査機の温度計と、探査機の電波が大気の中で曲がる様子から求めたもの。それより深い所は計算値
//  - 出典と、確認の度合いは docs/05_atmosphere.md
// ============================================================

export type Giant = 'jupiter' | 'saturn' | 'uranus' | 'neptune';
type Row = readonly [hpa: number, kelvin: number];

interface GiantAir {
  rows: readonly Row[]; // 上から順に。間は、気圧の対数に対して直線でつなぐ
  known: number;        // 観測で気温が分かっている、いちばん深い所(hPa)
  // 平均の分子量。天王星と海王星では、メタンが雲になる気圧(hPa)を境に、下のほうが重い
  weight: readonly [above: number, below: number, border: number];
  hydrogen: number;     // 分子の数のうち、水素の割合
  bulge: readonly [j2: number, km: number]; // 赤道のふくらみによる重力のずれと、その値の基準にする半径
}

export const GIANT_AIR: Record<Giant, GiantAir> = {
  // 0.35気圧までは、ボイジャー1号が赤道で測った値。その下は、ガリレオの探査機が落ちながら測った値
  jupiter: {
    rows: [
      [1.18, 175], [1.3, 167.8], [1.42, 159.7], [1.61, 157.1], [2.18, 161.1], [2.65, 161.2], [4.05, 166.8], [4.86, 165.3], [6.21, 171.4], [7.17, 170.1],
      [9.5, 159.2], [11, 148.8], [13.4, 137.7], [17.2, 128.7], [21.9, 123.2], [27.6, 120.6], [30.4, 118.8], [32.5, 116.1], [35.1, 115.5], [43.3, 118.1],
      [63.9, 119.7], [94.6, 116.9], [112, 117.6], [132, 115.5], [157, 115.3], [223, 119.2], [353, 126.6], [464, 132], [749, 151.2], [1100, 168],
      [1820, 196.3], [2170, 209.2], [4820, 271.5], [6300, 296.7], [8820, 326.2], [12300, 359.2], [16700, 394.8], [21700, 421.3],
    ],
    known: 21700, weight: [2.315, 2.315, 1000], hydrogen: 0.862, bulge: [14696.57e-6, 71492],
  },
  saturn: {
    rows: [
      [1.15, 140.7], [2.25, 137.5], [3.87, 131.6], [5.08, 126.9], [15, 103.2], [22.5, 96.7], [33.8, 92.2], [58.2, 89.9], [100, 90], [172, 92.5],
      [258, 97.1], [388, 105], [582, 116.7], [873, 131], [1310, 148.4], [1720, 161.7], [2580, 184.3], [5080, 226.3], [10000, 269.9],
    ],
    known: 1300, weight: [2.3, 2.3, 1000], hydrogen: 0.885, bulge: [16290.57e-6, 60330],
  },
  uranus: {
    rows: [
      [0.5, 129], [0.63, 103.5], [0.71, 96.4], [0.89, 80.8], [1, 76.4], [1.12, 73.9], [1.78, 69.1], [2.51, 68], [3.55, 69.4], [3.98, 69],
      [5.62, 67], [6.31, 64.8], [7.94, 63.4], [10, 63.4], [12.6, 65.9], [14.1, 66.2], [15.9, 61.1], [17.8, 58.8], [31.6, 55.2], [56.2, 53.5],
      [100, 53], [224, 54.7], [355, 57.2], [447, 59.6], [562, 63.2], [794, 70.3], [1580, 89.2], [2310, 100.9], [4990, 131.5], [10000, 165.6],
    ],
    known: 2300, weight: [2.31, 2.9, 1300], hydrogen: 0.85, bulge: [3510.68e-6, 25559],
  },
  neptune: {
    rows: [
      [0.35, 130.6], [0.5, 129.8], [0.71, 127.1], [1.12, 122.9], [1.41, 119.6], [2.24, 109.9], [7.94, 74.9], [11.2, 67.6], [15.9, 62.8], [22.4, 59.2],
      [31.6, 56.7], [70.8, 52.7], [126, 51.7], [224, 52.6], [316, 54.3], [447, 57.2], [794, 66.4], [1120, 74.5], [1410, 81.4], [1780, 90.3],
      [3160, 110.4], [3980, 116.6], [4470, 120.9], [6270, 133.9], [7770, 143.7], [10400, 158.5],
    ],
    known: 6300, weight: [2.31, 2.9, 1400], hydrogen: 0.85, bulge: [3408.43e-6, 25225],
  },
};

const GAS = 8.314462618;     // J/mol/K
const NEWTON = 6.6743e-20;   // km3/kg/s2
const ATOM = 1.66053907e-27; // kg
const STEPS = 640;

// 緯度(表面に垂直な向きから測る)での、重力(m/s2)と、中心からの距離(km)。自転で軽くなる分と、赤道のふくらみの分を含む
export function pull(kind: Giant, lat: number): [gravity: number, km: number] {
  const { equator: a, polar: b, spin } = BODIES[kind];
  const [j2, reference] = GIANT_AIR[kind].bulge;
  const p = (lat * Math.PI) / 180;
  const flat = (b / a) ** 2;
  const n = a / Math.sqrt(1 - (1 - flat) * Math.sin(p) ** 2);
  const [x, z] = [n * Math.cos(p), n * flat * Math.sin(p)];
  const r = Math.hypot(x, z);
  const [s, c] = [z / r, x / r];
  const mass = (NEWTON * MASS[kind] * 1e24) / r ** 2;
  const turn = (((spin[1] * Math.PI) / 180 / 86400) ** 2) * r * c;
  const k = 3 * j2 * (reference / r) ** 2;
  return [1000 * Math.hypot(mass * (1 - k * (1.5 * s * s - 0.5)) - turn * c, mass * k * s * c + turn * s), r];
}

// ある緯度での、大気の柱。高さ(m)から、気圧と気温が分かる
export class Column {
  readonly low: number;  // 表のいちばん深い所と、いちばん高い所の高さ
  readonly high: number;
  readonly air: GiantAir;
  readonly gravity: number;
  private readonly logs = new Float64Array(STEPS + 1);  // 上から順の、気圧の対数と高さ
  private readonly heights = new Float64Array(STEPS + 1);

  constructor(readonly kind: Giant, lat: number) {
    this.air = GIANT_AIR[kind];
    const { logs, heights, air: { rows } } = this;
    const [gravity, km] = pull(kind, lat);
    this.gravity = gravity;
    const [from, to] = [Math.log(rows[0][0]), Math.log(rows[rows.length - 1][0])];
    for (let i = 0; i <= STEPS; i++) logs[i] = from + ((to - from) * i) / STEPS;
    // 層の厚さを積み上げる。重力は高いほど弱いので、1回目に求めた高さを使って、もう1回積む
    for (let pass = 0; pass < 2; pass++) {
      const before = heights.slice();
      for (let i = 1; i <= STEPS; i++) {
        const middle = (logs[i - 1] + logs[i]) / 2;
        const here = gravity * (1 + (before[i - 1] + before[i]) / 2000 / km) ** -2;
        heights[i] = heights[i - 1] - ((GAS * this.kelvin(middle)) / (0.001 * this.weight(middle) * here)) * (logs[i] - logs[i - 1]);
      }
      const zero = this.read(logs, heights, Math.log(1000));
      for (let i = 0; i <= STEPS; i++) heights[i] -= zero;
    }
    this.high = heights[0];
    this.low = heights[STEPS];
  }

  // 気圧(hPa)の対数での、気温(K)
  kelvin(log: number): number {
    const { rows } = this.air;
    const last = rows.length - 1;
    const i = Math.max(1, rows.findIndex(([hpa], k) => Math.log(hpa) >= log || k === last));
    const [[p0, t0], [p1, t1]] = [rows[i - 1], rows[i]];
    const share = (log - Math.log(p0)) / Math.log(p1 / p0);
    return t0 + (t1 - t0) * Math.min(1, Math.max(0, share));
  }

  private weight(log: number): number {
    const [above, below, border] = this.air.weight;
    return log < Math.log(border) ? above : below;
  }

  // 気圧が 1/2.7 になる高さの差(m)
  fall(log: number): number {
    return (GAS * this.kelvin(log)) / (0.001 * this.weight(log) * this.gravity);
  }

  height(hpa: number): number {
    return this.read(this.logs, this.heights, Math.log(hpa));
  }

  // その高さでの、気圧(hPa)の対数。表より上は、気温が変わらないものとして延ばす
  log(y: number): number {
    if (y > this.high) return this.logs[0] - (y - this.high) / this.fall(this.logs[0]);
    return this.read(this.heights, this.logs, y);
  }

  // 真上の空気の、1,000 hPa の高さから見た光学的な厚さ。水素の分子が光を散らす強さは、屈折率から計算した値(m2)
  thick(spread: number): number {
    return (spread * this.air.hydrogen * 1e5) / (this.air.weight[0] * ATOM * this.gravity);
  }

  // 並び順のそろった表から、間を直線でつないで読む
  private read(from: Float64Array, to: Float64Array, at: number): number {
    const up = from[STEPS] > from[0];
    let [a, b] = [0, STEPS];
    while (b - a > 1) {
      const middle = (a + b) >> 1;
      if (from[middle] < at === up) a = middle;
      else b = middle;
    }
    return to[a] + (to[b] - to[a]) * Math.min(1, Math.max(0, (at - from[a]) / (from[b] - from[a])));
  }
}
