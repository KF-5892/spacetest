import type { Building } from './unpack';

// 建物の平面図。ある場所がどの建物の中か、壁まで何mかを調べる。形作り(裏の処理)と、当たり判定の両方で使う

const CELL = 25;

export interface BlockData {
  size: number;         // 受け持つ正方形の一辺(m)。座標は、その角から測る
  outline: Float32Array; // すべての輪の点
  rings: Uint32Array;   // 輪ごとの、点の始まり(最後に終わりを加える)
  first: Uint32Array;   // 建物ごとの、輪の始まり(最後に終わりを加える)
  low: Float32Array;    // 標高
  high: Float32Array;
}

export function outlines(buildings: Pick<Building, 'rings' | 'low' | 'high' | 'base'>[], size: number): BlockData {
  const rings = buildings.flatMap((b) => b.rings);
  const starts = new Uint32Array(rings.length + 1);
  rings.forEach((ring, i) => { starts[i + 1] = starts[i] + ring.length / 2; });
  const outline = new Float32Array(2 * starts[rings.length]);
  rings.forEach((ring, i) => outline.set(ring, 2 * starts[i]));
  const first = new Uint32Array(buildings.length + 1);
  buildings.forEach((b, i) => { first[i + 1] = first[i] + b.rings.length; });
  return {
    size, outline, rings: starts, first,
    low: Float32Array.from(buildings, (b) => (b.low > 0 ? b.base + b.low : -1e3)),
    high: Float32Array.from(buildings, (b) => b.base + b.high),
  };
}

export class Blocks {
  readonly data: BlockData;
  private readonly side: number;
  private readonly starts: Uint32Array;
  private readonly items: Uint32Array;

  constructor(data: BlockData) {
    this.data = data;
    const { size, outline, rings, first } = data;
    const side = (this.side = Math.ceil(size / CELL));
    // 升目ごとに、かかっている建物を並べる。角からはみ出した建物は、端の升目に入れる
    const spans: number[][] = [];
    const counts = new Uint32Array(side * side + 1);
    for (let b = 0; b + 1 < first.length; b++) {
      let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = rings[first[b]]; i < rings[first[b] + 1]; i++) {
        x0 = Math.min(x0, outline[2 * i]);
        x1 = Math.max(x1, outline[2 * i]);
        z0 = Math.min(z0, outline[2 * i + 1]);
        z1 = Math.max(z1, outline[2 * i + 1]);
      }
      const span = [this.cell(x0), this.cell(x1), this.cell(z0), this.cell(z1)];
      spans.push(span);
      for (let j = span[2]; j <= span[3]; j++) for (let i = span[0]; i <= span[1]; i++) counts[j * side + i + 1]++;
    }
    for (let k = 0; k < side * side; k++) counts[k + 1] += counts[k];
    this.starts = counts.slice();
    this.items = new Uint32Array(counts[side * side]);
    spans.forEach((span, b) => {
      for (let j = span[2]; j <= span[3]; j++) for (let i = span[0]; i <= span[1]; i++) this.items[counts[j * side + i]++] = b;
    });
  }

  private cell(v: number): number {
    return Math.min(this.side - 1, Math.max(0, Math.floor(v / CELL)));
  }

  // (x, z) を中心とする半径 reach の範囲にかかる升目の建物を、順に渡す。同じ建物を2度渡すこともある
  near(x: number, z: number, reach: number, visit: (building: number) => void): void {
    const { side, starts, items } = this;
    for (let j = this.cell(z - reach); j <= this.cell(z + reach); j++) {
      for (let i = this.cell(x - reach); i <= this.cell(x + reach); i++) {
        for (let k = starts[j * side + i]; k < starts[j * side + i + 1]; k++) visit(items[k]);
      }
    }
  }

  inside(b: number, x: number, z: number): boolean {
    const { outline, rings, first } = this.data;
    let odd = false;
    for (let r = first[b]; r < first[b + 1]; r++) {
      const end = rings[r + 1];
      for (let i = rings[r], j = end - 1; i < end; j = i++) {
        const [xi, zi, xj, zj] = [outline[2 * i], outline[2 * i + 1], outline[2 * j], outline[2 * j + 1]];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) odd = !odd;
      }
    }
    return odd;
  }

  // 高さ y の点 (x, z) が、壁から gap より近いか建物の中にあれば、壁の外の gap 離れた位置を返す。
  // 屋根までの残りが hop より小さい建物は、上を越えられるので壁とみなさない
  push(x: number, z: number, y: number, hop: number, gap: number): [number, number] | null {
    const { outline, rings, first, low, high } = this.data;
    let best = Infinity;
    let at: [number, number] | null = null;
    this.near(x, z, gap, (b) => {
      if (high[b] < y + hop || low[b] > y + gap) return;
      const within = this.inside(b, x, z);
      let [nearest, nx, nz] = [Infinity, 0, 0];
      for (let r = first[b]; r < first[b + 1]; r++) {
        const end = rings[r + 1];
        for (let i = rings[r], j = end - 1; i < end; j = i++) {
          const [ax, az, bx, bz] = [outline[2 * j], outline[2 * j + 1], outline[2 * i], outline[2 * i + 1]];
          const [dx, dz] = [bx - ax, bz - az];
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / Math.max(dx * dx + dz * dz, 1e-6)));
          const [px, pz] = [ax + dx * t, az + dz * t];
          const d = Math.hypot(x - px, z - pz);
          if (d < nearest) [nearest, nx, nz] = [d, px, pz];
        }
      }
      if (!within && nearest >= gap - 0.01) return;
      // 深く入り込んでいる建物を先に片付ける
      const depth = within ? -nearest : nearest;
      if (depth >= best) return;
      best = depth;
      const k = (within ? -gap : gap) / Math.max(nearest, 1e-3);
      at = [nx + (x - nx) * k, nz + (z - nz) * k];
    });
    return at;
  }

  // (x, z) にある建物の、最も高い屋根の標高。建物がなければ -Infinity
  roofAt(x: number, z: number): number {
    let top = -Infinity;
    this.near(x, z, 0, (b) => {
      if (this.data.high[b] > top && this.inside(b, x, z)) top = this.data.high[b];
    });
    return top;
  }
}
