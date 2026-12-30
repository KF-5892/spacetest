// 街の立体物(建物・岸壁・高架)の三角形をためる入れ物。頂点1つを20バイトに詰める

export const GRAIN = 0.05; // 頂点の座標の刻み(m)。原点は区画の中心で、±1638m まで表せる

// 面の種類。0〜9 は壁で、建物の見た目の種類と同じ番号
export const FLAT_ROOF = 10, TILES = 11, SLATE = 12, ZINC = 13, MACHINE = 14, DECK = 15, CONCRETE = 16, QUAY = 17, TIMBER = 18, PLAIN = 19, RAILS = 20; // RAILS は、影を落とさない細い物

export interface SolidData {
  place: Int16Array; // x, y, z, 壁に沿った位置 ┆ 足もとの標高, 壁の幅, 壁の上端の標高, 面の種類と乱数
  paint: Uint8Array; // 色(明るさの平方根)と、壁の向き(x軸からz軸へ回る角、1周が256)
  index: Uint32Array;
  main: number;      // 索引のうち、先頭から何個までが建物の本体か。残りは、遠くでは省く小物
  ends: number[];    // 建物は大きい順に並ぶ。大きさの区切りごとの、索引の終わり
}

export class Solid {
  private place = new Int16Array(1 << 16);
  private paint = new Uint8Array(1 << 15);
  private index = new Uint32Array(1 << 15);
  private readonly cx: number;
  private readonly cz: number;
  count = 0;
  indices = 0;
  // これから加える面に共通の値
  base = 0;
  top = 0;
  look = 0;
  colour: ArrayLike<number> = [200, 200, 200];
  private facing = 0;

  constructor(cx: number, cz: number) {
    this.cx = cx;
    this.cz = cz;
  }

  // along: 壁に沿った位置(m)。span: 壁の幅(m)
  vertex(x: number, y: number, z: number, along = 0, span = 0): number {
    if (8 * this.count + 8 > this.place.length) {
      const [place, paint] = [new Int16Array(this.place.length * 2), new Uint8Array(this.paint.length * 2)];
      place.set(this.place);
      paint.set(this.paint);
      [this.place, this.paint] = [place, paint];
    }
    const { place, paint, colour } = this;
    const o = 8 * this.count;
    place[o] = Math.round((x - this.cx) / GRAIN);
    place[o + 1] = Math.round(y / GRAIN);
    place[o + 2] = Math.round((z - this.cz) / GRAIN);
    place[o + 3] = Math.min(32767, Math.round(along / GRAIN));
    place[o + 4] = Math.round(this.base / GRAIN);
    place[o + 5] = Math.min(32767, Math.round(span / GRAIN));
    place[o + 6] = Math.round(this.top / GRAIN);
    place[o + 7] = this.look;
    paint[4 * this.count] = colour[0];
    paint[4 * this.count + 1] = colour[1];
    paint[4 * this.count + 2] = colour[2];
    paint[4 * this.count + 3] = this.facing;
    return this.count++;
  }

  triangle(a: number, b: number, c: number): void {
    if (this.indices + 3 > this.index.length) {
      const index = new Uint32Array(this.index.length * 2);
      index.set(this.index);
      this.index = index;
    }
    this.index[this.indices++] = a;
    this.index[this.indices++] = b;
    this.index[this.indices++] = c;
  }

  // 頂点の高さを変える
  lift(vertex: number, y: number): void {
    this.place[8 * vertex + 1] = Math.round(y / GRAIN);
  }

  // from 番目より後の面を、裏返す
  flip(from: number): void {
    for (let i = from; i < this.indices; i += 3) [this.index[i + 1], this.index[i + 2]] = [this.index[i + 2], this.index[i + 1]];
  }

  // 垂直な壁。外から見て、(ax, az) が左、(bx, bz) が右
  wall(ax: number, az: number, bx: number, bz: number, bottom: number, topA: number, topB = topA): void {
    const span = Math.hypot(bx - ax, bz - az);
    this.facing = Math.round((Math.atan2(bx - ax, az - bz) / (2 * Math.PI)) * 256) & 255;
    const a = this.vertex(ax, bottom, az, 0, span);
    this.vertex(bx, bottom, bz, span, span);
    this.vertex(bx, topB, bz, span, span);
    this.vertex(ax, topA, az, 0, span);
    this.triangle(a, a + 1, a + 2);
    this.triangle(a, a + 2, a + 3);
  }

  // 向き turn の箱。(x, z) は底の中心
  box(x: number, z: number, wide: number, deep: number, bottom: number, top: number, turn: number): void {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([i, j]) => [x + (i * wide * c - j * deep * s) / 2, z + (i * wide * s + j * deep * c) / 2]);
    corners.forEach(([ax, az], i) => {
      const [bx, bz] = corners[(i + 1) % 4];
      this.wall(ax, az, bx, bz, bottom, top);
    });
    const a = this.count;
    for (const [px, pz] of corners) this.vertex(px, top, pz);
    this.triangle(a, a + 1, a + 2);
    this.triangle(a, a + 2, a + 3);
  }

  done(main = this.indices, ends: number[] = []): SolidData {
    return { place: this.place.slice(0, 8 * this.count), paint: this.paint.slice(0, 4 * this.count), index: this.index.slice(0, this.indices), main, ends };
  }
}
