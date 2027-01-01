// ============================================================
// 天体の磁場を、球面調和関数の和で計算する(FR-80)。正規化は、地球や惑星の磁場の研究で使われるシュミットの準正規化
//  - 係数 g, h から、天体の外のどこでも、磁場の強さと向きを求める。単位は、係数と同じ nT
//  - 座標は、ほかの計算と同じで、北極が +Y、経度0度が +X、東経90度が -Z。長さは赤道半径を1とする
//  - three.js や画面を使わないので、ワーカー(world/magnetics.worker.ts)でも動く
// ============================================================

export interface Coefficients {
  top: number;     // 次数の上限
  radius: number;  // 基準の半径。天体の赤道半径を1とする
  g: Float64Array; // 番号は place(n, m)
  h: Float64Array;
}
export const place = (n: number, m: number): number => (n * (n + 1)) / 2 + m;

// 天体の形。flat は、極半径 ÷ 赤道半径。graphic なら、緯度を表面に垂直な向きから測る
export interface Shape {
  flat: number;
  graphic: boolean;
}

// その緯度の地表の、自転の軸からの距離と高さ、中心からの距離、中心から測った緯度、真上の向きの傾き(中心からの向きより、北へ倒れている角度)
export function groundAt({ flat, graphic }: Shape, lat: number): { x: number; y: number; r: number; sin: number; cos: number; lean: number } {
  const p = (lat * Math.PI) / 180;
  const [c, s] = [Math.cos(p), Math.sin(p)];
  const size = 1 / (graphic ? Math.hypot(c, flat * s) : Math.hypot(c, s / flat));
  const x = size * c;
  const y = size * s * (graphic ? flat * flat : 1);
  const r = Math.hypot(x, y);
  return { x, y, r, sin: y / r, cos: x / r, lean: Math.atan2(y / (flat * flat), x) - Math.atan2(y, x) };
}

export class Harmonics {
  // 直前の turn() の答え: 中心から外向き、北向き、東向きの成分
  up = 0;
  north = 0;
  east = 0;
  private readonly start: Int32Array;  // m ごとの、並べ直した係数の始まり
  private readonly g: Float64Array;    // m ごとに、n の小さい順
  private readonly h: Float64Array;
  private readonly a: Float64Array;    // ルジャンドルの陪関数の漸化式の係数
  private readonly b: Float64Array;
  private readonly root: Float64Array; // √(n² - m²)
  private readonly power: Float64Array;
  private readonly sums: Float64Array; // m ごとに6つ。cos と sin に掛ける、外向き・北向き・東向きの和
  private last = 0; // 足した m の上限

  // fine は、無視してよい項の大きさ。遠くでは、細かい成分を省く
  constructor(readonly model: Coefficients, private readonly fine = 1e-9) {
    const { top, g, h } = model;
    const count = place(top, top) + 1;
    this.start = new Int32Array(top + 1);
    [this.g, this.h, this.a, this.b, this.root] = Array.from({ length: 5 }, () => new Float64Array(count));
    this.power = new Float64Array(top + 1);
    this.sums = new Float64Array(6 * (top + 1));
    let i = 0;
    for (let m = 0; m <= top; m++) {
      this.start[m] = i;
      for (let n = m; n <= top; n++, i++) {
        [this.g[i], this.h[i]] = [g[place(n, m)], h[place(n, m)]];
        this.root[i] = Math.sqrt(n * n - m * m);
        if (n > m) {
          this.a[i] = (2 * n - 1) / this.root[i];
          this.b[i] = Math.sqrt((n - 1) ** 2 - m * m || 0) / this.root[i];
        }
      }
    }
  }

  // 中心からの距離 r と、中心から測った緯度の sin と cos。経度によらない部分を、先に足し合わせておく
  row(r: number, sin: number, cos: number): void {
    const { model: { top, radius }, start, g, h, a, b, root, power, sums, fine } = this;
    const near = radius / r;
    let size = near * near;
    let most = top;
    for (let n = 0; n <= top; n++, size *= near) {
      power[n] = size;
      if (size < fine && n > 2) { most = n; break; }
    }
    this.last = most;
    let first = 1; // m = n の所の値を、sin(θ) で割ったもの。極で0で割らないよう、m ≧ 1 では、いつも割った値で計算する
    for (let m = 0; m <= most; m++) {
      if (m > 1) first *= Math.sqrt((2 * m - 1) / (2 * m)) * cos;
      let [before, now] = [0, first];
      let slope = 0; // m = 0 のときだけ使う、sin(緯度) での微分
      let [uc, us, nc, ns, ec, es] = [0, 0, 0, 0, 0, 0];
      for (let n = m, i = start[m]; n <= most; n++, i++) {
        if (n > m) {
          const next = a[i] * sin * now - b[i] * before;
          if (m === 0) slope = n * now + sin * slope;
          before = now;
          now = next;
        }
        if (n === 0) continue;
        const q = power[n] * now;
        const turn = m === 0 ? -power[n] * cos * slope : power[n] * (n * sin * now - root[i] * (n > m ? before : 0)); // θ での微分
        uc += (n + 1) * q * g[i];
        us += (n + 1) * q * h[i];
        nc += turn * g[i];
        ns += turn * h[i];
        ec += q * h[i];
        es += q * g[i];
      }
      const k = 6 * m;
      const width = m === 0 ? 1 : cos;
      sums[k] = uc * width;
      sums[k + 1] = us * width;
      sums[k + 2] = nc;
      sums[k + 3] = ns;
      sums[k + 4] = -m * ec;
      sums[k + 5] = m * es;
    }
  }

  // row() で決めた距離と緯度の、経度 lon(ラジアン)の磁場
  turn(lon: number): void {
    const { sums, last } = this;
    const [c1, s1] = [Math.cos(lon), Math.sin(lon)];
    let [c, s] = [1, 0];
    let [up, north, east] = [0, 0, 0];
    for (let m = 0, k = 0; m <= last; m++, k += 6) {
      up += sums[k] * c + sums[k + 1] * s;
      north += sums[k + 2] * c + sums[k + 3] * s;
      east += sums[k + 4] * c + sums[k + 5] * s;
      [c, s] = [c * c1 - s * s1, s * c1 + c * s1];
    }
    this.up = up;
    this.north = north;
    this.east = east;
  }
}

// 地表の磁場の地図。升目は、左上が北緯90度・西経180度の正距円筒図法で、値は升目の真ん中のもの
export interface FieldMap {
  wide: number;
  tall: number;
  up: Float32Array;   // 地面に垂直な成分。上向きが正(nT)
  size: Float32Array; // 強さ(nT)
  mean: number;       // 強さの、地表全体の平均
  most: Peak;         // いちばん強い所と、弱い所
  least: Peak;
}
export interface Peak {
  lat: number;
  lon: number;
  size: number;
}

// 地表を、緯度で tall 本の帯に分けたときの、それぞれの面積の割合(足して1)
function bands(shape: Shape, tall: number): Float64Array {
  const edges = Array.from({ length: tall + 1 }, (_, j) => groundAt(shape, 90 - (j * 180) / tall));
  const areas = Float64Array.from({ length: tall }, (_, j) => (edges[j].x + edges[j + 1].x) * Math.hypot(edges[j].x - edges[j + 1].x, edges[j].y - edges[j + 1].y));
  const all = areas.reduce((sum, area) => sum + area, 0);
  return areas.map((area) => area / all);
}

export function mapOf(model: Coefficients, shape: Shape, tall: number): FieldMap {
  const wide = 2 * tall;
  const sum = new Harmonics(model);
  const [up, size] = [new Float32Array(wide * tall), new Float32Array(wide * tall)];
  const areas = bands(shape, tall);
  let [mean, most, least] = [0, 0, 0];
  for (let j = 0; j < tall; j++) {
    const { r, sin, cos, lean } = groundAt(shape, 90 - ((j + 0.5) * 180) / tall);
    sum.row(r, sin, cos);
    const [c, s] = [Math.cos(lean), Math.sin(lean)];
    for (let i = 0; i < wide; i++) {
      const k = j * wide + i;
      sum.turn(((i + 0.5) / wide - 0.5) * 2 * Math.PI);
      up[k] = sum.up * c + sum.north * s;
      size[k] = Math.hypot(sum.up, sum.north, sum.east);
      mean += (size[k] * areas[j]) / wide;
      if (size[k] > size[most]) most = k;
      if (size[k] < size[least]) least = k;
    }
  }
  const peak = (k: number): Peak => ({ lat: 90 - ((Math.floor(k / wide) + 0.5) * 180) / tall, lon: (((k % wide) + 0.5) * 360) / wide - 180, size: size[k] });
  return { wide, tall, up, size, mean, most: peak(most), least: peak(least) };
}

// 磁力線。1本は、点(x, y, z)と、そこでの向き(1なら真上、-1なら真下)を4つずつ並べたもの
export type Line = Float32Array;

const TURN = 0.11;      // 1歩で曲がってよい角度(ラジアン)の目安。曲がりの急な所ほど、細かく進む
const SHORT = 0.0015;   // 1歩の長さの下限と、中心からの距離に対する上限
const LONG = 0.12;
const MOST_STEPS = 700;
const BEND = 0.07;      // 描くときに、1つの線分で曲がってよい角度(ラジアン)

// 磁力線を引く道具。far は、線を切る、中心からの距離
export class Tracer {
  private readonly sum: Harmonics;
  private readonly way = new Float64Array(4); // 直前に調べた所の、磁場の向きと、真上の成分

  constructor(model: Coefficients, private readonly shape: Shape, private readonly far: number) {
    this.sum = new Harmonics(model, 2e-4);
  }

  // (x, y, z) での磁場の向き
  private look(x: number, y: number, z: number): void {
    const { sum, way } = this;
    const r = Math.hypot(x, y, z);
    const across = Math.hypot(x, z);
    const [sin, cos] = [y / r, across / r];
    const [c, s] = across > 0 ? [x / across, -z / across] : [1, 0];
    sum.row(r, sin, cos);
    sum.turn(Math.atan2(s, c));
    const { up, north, east } = sum;
    const size = Math.hypot(up, north, east) || 1;
    const out = up * cos - north * sin;
    way[0] = (out * c - east * s) / size;
    way[1] = (up * sin + north * cos) / size;
    way[2] = (-out * s - east * c) / size;
    way[3] = up / size;
  }

  private under(x: number, y: number, z: number): boolean {
    return x * x + z * z + (y / this.shape.flat) ** 2 < 1;
  }

  // 地表の点から、磁場の向き(sign が-1なら、逆の向き)へたどる。地表に戻るか、far に届いたら終わる
  trace(from: readonly [number, number, number], sign: 1 | -1): { line: Line; back: boolean } {
    const { way, far } = this;
    let [x, y, z] = from;
    const out: number[] = [];
    let step = 2 * SHORT; // 低い輪では、大きく踏み出すと、すぐ地面の下に入ってしまう
    let back = false;
    this.look(x, y, z);
    for (let i = 0; i < MOST_STEPS; i++) {
      const [a0, a1, a2, tone] = way;
      out.push(x, y, z, tone);
      if (i && Math.hypot(x, y, z) >= far) break;
      const d = sign * step;
      this.look(x + (a0 * d) / 2, y + (a1 * d) / 2, z + (a2 * d) / 2);
      const [b0, b1, b2] = way;
      this.look(x + (b0 * d) / 2, y + (b1 * d) / 2, z + (b2 * d) / 2);
      const [c0, c1, c2] = way;
      this.look(x + c0 * d, y + c1 * d, z + c2 * d);
      const [nx, ny, nz] = [x + (d * (a0 + 2 * b0 + 2 * c0 + way[0])) / 6, y + (d * (a1 + 2 * b1 + 2 * c1 + way[1])) / 6, z + (d * (a2 + 2 * b2 + 2 * c2 + way[2])) / 6];
      if (i && this.under(nx, ny, nz)) {
        // 地表と交わる所まで
        let [low, high] = [0, 1];
        for (let k = 0; k < 24; k++) {
          const half = (low + high) / 2;
          if (this.under(x + (nx - x) * half, y + (ny - y) * half, z + (nz - z) * half)) high = half;
          else low = half;
        }
        [x, y, z] = [x + (nx - x) * low, y + (ny - y) * low, z + (nz - z) * low];
        this.look(x, y, z);
        out.push(x, y, z, way[3]);
        back = true;
        break;
      }
      this.look(nx, ny, nz);
      const bend = Math.acos(Math.min(1, Math.max(-1, a0 * way[0] + a1 * way[1] + a2 * way[2])));
      const r = Math.hypot(nx, ny, nz);
      if (bend > 2.5 * TURN && step > 2 * SHORT) { // 曲がりすぎた。戻って、細かく進み直す
        step /= 2;
        this.look(x, y, z);
        for (let k = 0; k < 4; k++) out.pop();
        continue;
      }
      step = Math.min(LONG * r, Math.max(SHORT, step * Math.min(1.5, Math.max(0.5, TURN / Math.max(bend, 1e-4)))));
      [x, y, z] = [nx, ny, nz];
    }
    return { line: Float32Array.from(out), back };
  }
}

const GOLDEN = (Math.sqrt(5) - 1) / 2;

// 折れ線の点の間に、なめらかな曲線の点を足す。近くで見ても、角が立たないように
export function smooth(line: Line): Line {
  const count = line.length / 4;
  if (count < 3) return line;
  const at = (i: number, k: number) => line[4 * i + k];
  const long = Array.from({ length: count - 1 }, (_, i) => Math.hypot(at(i + 1, 0) - at(i, 0), at(i + 1, 1) - at(i, 1), at(i + 1, 2) - at(i, 2)) || 1e-9);
  const pace = (i: number) => [0, 1, 2, 3].map((k) => (at(i + 1, k) - at(i, k)) / long[i]);
  // 点ごとの進む向き。前後の向きを、近いほうを重くして平均する
  const inner = Array.from({ length: count - 2 }, (_, i) => {
    const [before, after] = [pace(i), pace(i + 1)];
    return before.map((value, k) => (value * long[i + 1] + after[k] * long[i]) / (long[i] + long[i + 1]));
  });
  const way = [pace(0).map((value, k) => 2 * value - inner[0][k]), ...inner, pace(count - 2).map((value, k) => 2 * value - inner[count - 3][k])];
  const out: number[] = [];
  for (let i = 0; i < count - 1; i++) {
    const [a, b, d] = [way[i], way[i + 1], long[i]];
    const turn = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const parts = Math.min(8, Math.max(1, Math.ceil(turn / BEND)));
    for (let j = 0; j < parts; j++) {
      const t = j / parts;
      const [h, u, v] = [t * t * (3 - 2 * t), t * (1 - t) * (1 - t), t * t * (t - 1)];
      for (let k = 0; k < 4; k++) out.push(at(i, k) + (at(i + 1, k) - at(i, k)) * h + d * (a[k] * u + b[k] * v));
    }
  }
  out.push(...line.subarray(4 * count - 4));
  return Float32Array.from(out);
}

// 磁力線を出発させる地表の点。どの点も、同じ量の磁束を受け持つように、磁場の強い所ほど、つめて並べる。
// sign が1なら磁力線が出る所に、-1なら入る所に並べる
export function footsteps({ wide, tall, up }: FieldMap, shape: Shape, count: number, sign: 1 | -1): [number, number, number][] {
  const rows = new Float64Array(tall + 1);
  const areas = bands(shape, tall);
  const fluxOf = (j: number) => up.subarray(j * wide, (j + 1) * wide).reduce((sum, value) => sum + Math.max(0, sign * value), 0);
  for (let j = 0; j < tall; j++) rows[j + 1] = rows[j] + fluxOf(j) * areas[j];
  const out: [number, number, number][] = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const want = ((k + 0.5) / count) * rows[tall];
    while (j < tall - 1 && rows[j + 1] < want) j++;
    const { x, y } = groundAt(shape, 90 - ((j + (want - rows[j]) / (rows[j + 1] - rows[j] || 1)) * 180) / tall);
    // その緯度の中では、黄金比でずらしながら、磁束の割合で経度を選ぶ
    let left = ((k * GOLDEN) % 1) * fluxOf(j);
    let i = 0;
    for (; i < wide - 1; i++) {
      const part = Math.max(0, sign * up[j * wide + i]);
      if (left <= part) break;
      left -= part;
    }
    const lon = ((i + Math.min(1, left / Math.max(1e-9, sign * up[j * wide + i]))) / wide - 0.5) * 2 * Math.PI;
    out.push([x * Math.cos(lon), y, -x * Math.sin(lon)]);
  }
  return out;
}

// 磁場のうち、棒磁石(双極子)の形をした部分
export interface Dipole {
  size: number;  // 磁気の赤道での強さ(nT)。基準の半径での値
  axis: readonly [number, number, number];   // 磁力線が出る側へ向いた軸
  tilt: number;  // 自転の軸との角度(度)。0〜90
  lat: number;   // 軸のうち、北にある端の緯度と経度
  lon: number;
  outward: boolean; // その北の端から、磁力線が出ているか
  centre: readonly [number, number, number]; // 磁石の中心。天体の中心からのずれ
  share: number; // 地表の磁場の強さの2乗の平均のうち、双極子の割合
}

// 中心のずれは、四重極の成分から求める(Bartels の式)。赤道半径を1とする
export function dipoleOf({ g, h, top, radius }: Coefficients, mean: number): Dipole {
  const c = (n: number, m: number) => (n <= top ? g[place(n, m)] : 0);
  const s = (n: number, m: number) => (n <= top ? h[place(n, m)] : 0);
  const [g10, g11, h11] = [c(1, 0), c(1, 1), s(1, 1)];
  const size = Math.hypot(g10, g11, h11);
  const r3 = Math.sqrt(3);
  const l0 = 2 * g10 * c(2, 0) + r3 * (g11 * c(2, 1) + h11 * s(2, 1));
  const l1 = -g11 * c(2, 0) + r3 * (g10 * c(2, 1) + g11 * c(2, 2) + h11 * s(2, 2));
  const l2 = -h11 * c(2, 0) + r3 * (g10 * s(2, 1) - h11 * c(2, 2) + g11 * s(2, 2));
  const e = (l0 * g10 + l1 * g11 + l2 * h11) / (4 * size * size);
  const k = radius / (3 * size * size);
  const axis = [g11 / size, g10 / size, -h11 / size] as const;
  const up = axis[1] >= 0 ? 1 : -1;
  let [all, first] = [0, 0];
  for (let n = 1; n <= top; n++) {
    let power = 0;
    for (let m = 0; m <= n; m++) power += c(n, m) ** 2 + s(n, m) ** 2;
    power *= (n + 1) * (radius / mean) ** (2 * n + 4);
    all += power;
    if (n === 1) first = power;
  }
  return {
    size, axis, outward: up > 0,
    tilt: (Math.acos(Math.min(1, Math.abs(axis[1]))) * 180) / Math.PI,
    lat: (Math.asin(Math.min(1, Math.abs(axis[1]))) * 180) / Math.PI,
    lon: g11 || h11 ? (Math.atan2(up * h11, up * g11) * 180) / Math.PI : 0,
    centre: [k * (l1 - g11 * e), k * (l0 - g10 * e), -k * (l2 - h11 * e)],
    share: first / all,
  };
}
