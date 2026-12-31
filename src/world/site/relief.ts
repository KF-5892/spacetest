import { MathUtils } from 'three';

// 実際の地形の標高。中心が同じ正方形を、4倍ずつ広げながら数枚重ねたもので、中心に近いほど細かい。
// データは tools/planets/sites.py が作る

export interface LevelInfo {
  half: number;   // 中心から端まで(km)
  photo: number;  // 写真の画素数
  points: number; // 標高の点の数
  unit: number;   // 標高の刻み(m)
  base: number;   // 標高の基準(m)
}

// site.json の中身
export interface SiteInfo {
  centre: [lat: number, lon: number];
  sun: [azimuth: number, elevation: number]; // 写真に写っている日ざしの、方位と高さ(度)
  top: number;  // 写真のいちばん明るい値にあたる、宇宙から見た地図での明るさ
  mean: number; // 写真の明るさの平均。いちばん明るい値を1とする
  levels: LevelInfo[]; // 外側から順に
}

export interface Level {
  half: number; // m
  step: number; // 点の間隔(m)
  n: number;
  unit: number;
  base: number;
  values: Uint16Array;
  low: number;  // いちばん低い所と高い所(m)
  high: number;
}

export const EDGE = 0.985; // この割合より外は、1つ外側の正方形を使う
const BLEND = 0.94;        // ここから外へ向かって、1つ外側の値へ移す

// 値は、左と上との差になっている。上位と下位のバイトは分けてある
function unpack(bytes: Uint8Array, from: number, { half, points: n, unit, base }: LevelInfo): Level {
  const values = new Uint16Array(n * n);
  const above = new Int32Array(n);
  const high = from + n * n;
  let [least, most] = [65535, 0];
  for (let j = 0, at = 0; j < n; j++) {
    let run = 0;
    for (let i = 0; i < n; i++, at++) {
      const u = bytes[from + at] | (bytes[high + at] << 8);
      run += (u >>> 1) ^ -(u & 1);
      above[i] += run;
      const value = above[i] & 0xffff;
      values[at] = value;
      if (value < least) least = value;
      if (value > most) most = value;
    }
  }
  return { half: half * 1000, step: (2000 * half) / n, n, unit, base, values, low: base + least * unit, high: base + most * unit };
}

export class Relief {
  // beyond は、いちばん外の正方形より外の標高
  private constructor(readonly levels: readonly Level[], private readonly beyond: (x: number, z: number) => number) {}

  static async read(info: SiteInfo, packed: ReadableStream<Uint8Array<ArrayBuffer>>, beyond: (x: number, z: number) => number): Promise<Relief> {
    const bytes = new Uint8Array(await new Response(packed.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    const levels: Level[] = [];
    let at = 0;
    for (const level of info.levels) {
      levels.push(unpack(bytes, at, level));
      at += 2 * level.points ** 2;
      await new Promise((next) => setTimeout(next)); // 画面を止めないよう、1枚ごとに区切る
    }
    return new Relief(levels, beyond);
  }

  // その地点を覆う、いちばん細かい正方形の番号。どれにも入らなければ -1
  levelAt(x: number, z: number): number {
    const far = Math.max(Math.abs(x), Math.abs(z)) / EDGE;
    let i = this.levels.length - 1;
    while (i >= 0 && far >= this.levels[i].half) i--;
    return i;
  }

  // 標高(m)。grain は、値を使う間隔(m)。間隔が広いときは、その広さでならした値を使う
  at(x: number, z: number, grain = 0): number {
    const { levels } = this;
    const far = Math.max(Math.abs(x), Math.abs(z));
    let i = this.levelAt(x, z);
    while (i > 0 && levels[i - 1].step <= 1.5 * grain) i--;
    if (i < 0) return this.beyond(x, z);
    const share = MathUtils.smoothstep(far / levels[i].half, BLEND, EDGE);
    const here = this.sample(levels[i], x, z);
    if (share === 0) return here;
    return MathUtils.lerp(here, i > 0 ? this.sample(levels[i - 1], x, z) : this.beyond(x, z), share);
  }

  // 傾き(度)。その正方形の、隣り合う点の差から求める
  slope(level: number, x: number, z: number): number {
    const { half, step, n, unit, values } = this.levels[level];
    const i = MathUtils.clamp(Math.floor((x + half) / step), 1, n - 2);
    const j = MathUtils.clamp(Math.floor((z + half) / step), 1, n - 2);
    const at = j * n + i;
    const rise = (Math.hypot(values[at + 1] - values[at - 1], values[at + n] - values[at - n]) * unit) / (2 * step);
    return MathUtils.radToDeg(Math.atan(rise));
  }

  // その正方形の、すべての点の傾き。unit 度を1とする
  slopes(level: number, unit: number): Uint8Array<ArrayBuffer> {
    const { step, n, unit: rise, values } = this.levels[level];
    const out = new Uint8Array(n * n);
    const share = rise / (2 * step);
    for (let j = 0; j < n; j++) {
      const [up, down] = [n * Math.max(j - 1, 0), n * Math.min(j + 1, n - 1)];
      for (let i = 0; i < n; i++) {
        const dx = values[j * n + Math.min(i + 1, n - 1)] - values[j * n + Math.max(i - 1, 0)];
        const dz = values[down + i] - values[up + i];
        out[j * n + i] = Math.min(255, (Math.atan(Math.sqrt(dx * dx + dz * dz) * share) * 180) / Math.PI / unit + 0.5);
      }
    }
    return out;
  }

  // 点の間は、なめらかな曲線(3次式)でつなぐ
  private sample({ half, step, n, unit, base, values }: Level, x: number, z: number): number {
    const u = (x + half) / step - 0.5;
    const v = (z + half) / step - 0.5;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [s, t] = [u - i, v - j];
    const last = n - 1;
    const c0 = i < 1 ? 0 : i > n ? last : i - 1;
    const c1 = i < 0 ? 0 : i > last ? last : i;
    const c2 = i < -1 ? 0 : i >= last ? last : i + 1;
    const c3 = i < -2 ? 0 : i >= last - 1 ? last : i + 2;
    const a0 = ((-0.5 * s + 1) * s - 0.5) * s;
    const a1 = (1.5 * s - 2.5) * s * s + 1;
    const a2 = ((-1.5 * s + 2) * s + 0.5) * s;
    const a3 = (0.5 * s - 0.5) * s * s;
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const row = n * Math.min(last, Math.max(0, j + k - 1));
      const w = k === 0 ? ((-0.5 * t + 1) * t - 0.5) * t : k === 1 ? (1.5 * t - 2.5) * t * t + 1 : k === 2 ? ((-1.5 * t + 2) * t + 0.5) * t : (0.5 * t - 0.5) * t * t;
      sum += w * (a0 * values[row + c0] + a1 * values[row + c1] + a2 * values[row + c2] + a3 * values[row + c3]);
    }
    return base + unit * sum;
  }
}
