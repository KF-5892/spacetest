// 端と端がつながる(周期的な)高さ場。どこまで飛んでも世界の端が出ない地形に使う。

// 訪れるたびに同じ地形になるよう、Math.random ではなくシード付き乱数を使う
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Heightfield {
  readonly n: number;
  readonly size: number;
  readonly cell: number;
  readonly data: Float32Array<ArrayBuffer>;

  // n は2の冪に限る(添字の折り返しをビット演算で行うため)
  constructor(n: number, size: number, data = new Float32Array(n * n)) {
    this.n = n;
    this.size = size;
    this.cell = size / n;
    this.data = data;
  }

  // 座標を、原点を中心とする1周期の中へ折り返す
  wrap(v: number): number {
    return v - this.size * Math.round(v / this.size);
  }

  // 双線形補間。格子点 i は world = i * cell に対応する
  at(x: number, z: number): number {
    const { n, data } = this;
    const mask = n - 1;
    const u = x / this.cell;
    const v = z / this.cell;
    const iu = Math.floor(u);
    const iv = Math.floor(v);
    const fu = u - iu;
    const fv = v - iv;
    const i0 = iu & mask;
    const i1 = (iu + 1) & mask;
    const r0 = (iv & mask) * n;
    const r1 = ((iv + 1) & mask) * n;
    const a = data[r0 + i0] + (data[r0 + i1] - data[r0 + i0]) * fu;
    const b = data[r1 + i0] + (data[r1 + i1] - data[r1 + i0]) * fu;
    return a + (b - a) * fv;
  }
}

function bsplineWeights(t: number, out: Float32Array, o: number): void {
  const s = 1 - t;
  out[o] = (s * s * s) / 6;
  out[o + 1] = (3 * t * t * t - 6 * t * t + 4) / 6;
  out[o + 2] = (3 * s * s * s - 6 * s * s + 4) / 6;
  out[o + 3] = (t * t * t) / 6;
}

// cells×cells の乱数格子を3次Bスプラインでならした周期ノイズ(おおよそ ±1)。
// 値ノイズと違って格子の継ぎ目が法線に出ないので、斜めから光が当たる地形でも目立たない。
export function periodicNoise(n: number, cells: number, rand: () => number, out: Float32Array): void {
  const lattice = new Float32Array(cells * cells);
  for (let i = 0; i < lattice.length; i++) lattice[i] = (rand() * 2 - 1) * 2.4;

  const w = new Float32Array(n * 4);
  const base = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i * cells) / n;
    base[i] = Math.floor(u);
    bsplineWeights(u - base[i], w, i * 4);
  }

  // row[c] は格子の列 c-1。両端に折り返し分を足し、内側のループから剰余計算をなくす
  const row = new Float32Array(cells + 3);
  for (let j = 0; j < n; j++) {
    const o = j * 4;
    const r0 = ((base[j] + cells - 1) % cells) * cells;
    const r1 = base[j] * cells;
    const r2 = ((base[j] + 1) % cells) * cells;
    const r3 = ((base[j] + 2) % cells) * cells;
    for (let c = 0; c < cells + 3; c++) {
      const k = (c + cells - 1) % cells;
      row[c] = w[o] * lattice[r0 + k] + w[o + 1] * lattice[r1 + k] + w[o + 2] * lattice[r2 + k] + w[o + 3] * lattice[r3 + k];
    }
    const r = j * n;
    for (let i = 0; i < n; i++) {
      const b = base[i];
      const k = i * 4;
      out[r + i] = w[k] * row[b] + w[k + 1] * row[b + 1] + w[k + 2] * row[b + 2] + w[k + 3] * row[b + 3];
    }
  }
}

// 太陽が +z 側・仰角の正接 tan にあるときの日照率(0=影, 1=日向)。
// 太陽を格子軸にそろえているので、奥から手前へ1回なめるだけで長い影まで求まる。
export function sunlitFraction(field: Heightfield, tan: number, softness: number): Float32Array {
  const { n, data } = field;
  const mask = n - 1;
  const drop = field.cell * tan;
  const out = new Float32Array(n * n);
  const horizon = new Float32Array(n).fill(-Infinity);
  // 周期地形なので、1周目で影の高さを行き渡らせ、2周目で判定する
  for (let pass = 0; pass < 2; pass++) {
    for (let j = n - 1; j >= 0; j--) {
      const r = j * n;
      const up = ((j + 1) & mask) * n;
      const down = ((j - 1) & mask) * n;
      for (let i = 0; i < n; i++) {
        const h = data[r + i];
        const shadow = horizon[i];
        if (pass === 1) {
          // 急斜面ほど1画素あたりの高低差が大きい。その分だけ境をぼかし、影の縁のギザつきを防ぐ
          const step = Math.abs(data[r + ((i + 1) & mask)] - data[r + ((i - 1) & mask)]) + Math.abs(data[up + i] - data[down + i]);
          out[r + i] = Math.min(1, Math.max(0, 0.5 + (h - shadow) / (softness + 1.6 * step)));
        }
        horizon[i] = (h > shadow ? h : shadow) - drop;
      }
    }
  }
  return out;
}
