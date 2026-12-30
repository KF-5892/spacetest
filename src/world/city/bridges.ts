import type { CityName } from './palette';
import { CONCRETE, RAILS, Solid } from './solid';

// 名のある吊り橋。塔の位置は地図(Overture Maps の bridge_support)に、高さは公表されている値に合わせる

export interface Bridge {
  x: number; // 中央
  z: number;
  reach: number; // この範囲では、ふつうの橋脚を立てない
  towers: [number, number][];
  anchors: [number, number][]; // ケーブルの端
  deck: number;   // 橋の中央での、路面の標高
  height: number; // 塔の頂上の標高
  wide: number;   // ケーブルどうしの間隔
  legs: number;   // 塔の足の太さ
  stone: boolean; // 石積みの塔(ブルックリン橋)
  colour: [number, number, number];
  sideHangers: boolean; // 塔の外側にも吊り材があるか
}

function bridge(towers: [number, number][], anchors: [number, number][], rest: Omit<Bridge, 'x' | 'z' | 'reach' | 'towers' | 'anchors'>): Bridge {
  const [[ax, az], [bx, bz]] = anchors;
  return { x: (ax + bx) / 2, z: (az + bz) / 2, reach: Math.hypot(ax - bx, az - bz) / 2, towers, anchors, ...rest };
}

export const BRIDGES: Partial<Record<CityName, Bridge[]>> = {
  tokyo: [
    // レインボーブリッジ: 中央の間隔570m、塔の高さ126m、桁下約50m
    bridge([[428, 3106], [959, 3313]], [[320, 3064], [1067, 3355]], { deck: 53, height: 126, wide: 30, legs: 5, stone: false, colour: [232, 233, 230], sideHangers: true }),
  ],
  newyork: [
    // ブルックリン橋: 中央の間隔486m、石の塔の高さ84m
    bridge([[-704, 3635], [-368, 3986]], [[-900, 3430], [-160, 4203]], { deck: 41, height: 84.3, wide: 26, legs: 8, stone: true, colour: [166, 146, 122], sideHangers: true }),
    // マンハッタン橋: 448m、98m
    bridge([[-126, 3463], [48, 3874]], [[-224, 3233], [146, 4104]], { deck: 42, height: 98, wide: 36, legs: 5, stone: false, colour: [104, 126, 144], sideHangers: true }),
    // ウィリアムズバーグ橋: 488m、94m
    bridge([[1283, 2843], [1736, 3025]], [[1098, 2770], [1921, 3097]], { deck: 42, height: 94, wide: 36, legs: 5, stone: false, colour: [150, 152, 150], sideHangers: false }),
    // ロバート・F・ケネディ橋の吊り橋: 421m、96m
    bridge([[5238, -4589], [5450, -4225]], [[5130, -4775], [5558, -4039]], { deck: 44, height: 96, wide: 30, legs: 5, stone: false, colour: [138, 146, 146], sideHangers: true }),
  ],
};

// 地図に建物として載っている橋の塔か。作り込んだ塔に置き換えるので、描かない
export function bridgeTower(city: CityName, x: number, z: number): boolean {
  return (BRIDGES[city] ?? []).some((b) => b.towers.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < b.wide / 2 + 14));
}

export function buildBridge(out: Solid, b: Bridge): void {
  const [s, t] = b.towers;
  const long = Math.hypot(t[0] - s[0], t[1] - s[1]);
  const [ux, uz] = [(t[0] - s[0]) / long, (t[1] - s[1]) / long]; // 橋の向き
  const turn = Math.atan2(ux, -uz); // 塔の幅の向き
  const at = (p: [number, number], along: number, across: number): [number, number] => [p[0] + ux * along - uz * across, p[1] + uz * along + ux * across];
  const half = b.wide / 2;
  out.base = -4;
  out.colour = b.colour;
  for (const tower of b.towers) {
    out.top = b.height;
    out.look = CONCRETE;
    const box = (across: number, wide: number, deep: number, bottom: number, top: number) => {
      const [x, z] = at(tower, 0, across);
      out.top = top;
      out.box(x, z, wide, deep, bottom, top, turn);
    };
    // 水の中の土台
    box(0, b.wide + 14, 16, -6, 5);
    if (b.stone) {
      // 尖ったアーチが2つ開いた、石の塔
      for (const across of [-half, 0, half]) box(across, b.legs, 13, 0, b.height - 14);
      box(0, b.wide + b.legs, 13, b.height - 16, b.height);
      box(0, b.wide + b.legs + 2, 14.5, b.height - 2.5, b.height - 0.8);
      for (const across of [-half / 2, half / 2]) {
        for (const [reach, up] of [[0.44, 9], [0.32, 5.5], [0.2, 3], [0.1, 1.2]]) {
          for (const k of [-1, 1]) box(across + k * half * (0.5 - reach / 2) * 0.72, half * reach * 0.72, 12.6, b.height - 16 - up, b.height - 15.5);
        }
      }
      box(0, b.wide, 12, b.deck - 3, b.deck - 0.5);
    } else {
      for (const across of [-half, half]) box(across, b.legs, b.legs * 1.2, 0, b.height);
      for (const y of [b.height - 6, (b.height + b.deck) / 2, b.deck - 6]) box(0, b.wide, b.legs * 0.8, y, y + 3.6);
    }
  }
  // ケーブル。塔の頂上から、中央では路面のすぐ上まで垂れる
  out.look = RAILS;
  const thick = b.stone ? 0.5 : 0.9;
  const beam = (a: [number, number, number], c: [number, number, number], width: number) => tube(out, a, c, width);
  const sag = b.height - 3 - (b.deck + 4);
  const steps = 24;
  for (const across of b.stone ? [-half, -half * 0.18, half * 0.18, half] : [-half, half]) {
    const top = (d: number): number => b.height - 3 - sag * (1 - ((2 * d) / long - 1) ** 2);
    const point = (d: number): [number, number, number] => {
      const [x, z] = at(s, d, across);
      return [x, top(d), z];
    };
    for (let i = 0; i < steps; i++) beam(point((i * long) / steps), point(((i + 1) * long) / steps), thick);
    for (let d = 12; d < long; d += 12) {
      const [x, y, z] = point(d);
      if (y > b.deck + 1.5) beam([x, b.deck, z], [x, y, z], 0.22);
    }
    b.towers.forEach((tower, k) => {
      const anchor = b.anchors[k];
      const far = Math.hypot(anchor[0] - tower[0], anchor[1] - tower[1]);
      const out2 = (d: number): [number, number, number] => {
        const [x, z] = at(tower, (k ? 1 : -1) * d, across);
        const f = d / far;
        return [x, (b.height - 3) * (1 - f) + (b.deck - 2) * f - 0.12 * far * f * (1 - f), z];
      };
      for (let i = 0; i < 8; i++) beam(out2((i * far) / 8), out2(((i + 1) * far) / 8), thick);
      if (b.sideHangers) {
        for (let d = 12; d < far - 6; d += 12) {
          const [x, y, z] = out2(d);
          if (y > b.deck + 1.5) beam([x, b.deck - 1, z], [x, y, z], 0.22);
        }
      }
    });
  }
}

// 四角い断面の棒
export function tube(out: Solid, a: [number, number, number], b: [number, number, number], width: number): void {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = Math.hypot(...d);
  const flat = Math.hypot(d[0], d[2]);
  const side = flat > 0.01 ? [-d[2] / flat, 0, d[0] / flat] : [1, 0, 0];
  const up = [(d[1] * side[2] - d[2] * side[1]) / length, (d[2] * side[0] - d[0] * side[2]) / length, (d[0] * side[1] - d[1] * side[0]) / length];
  const h = width / 2;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const first = out.count;
  for (const p of [a, b]) for (const [i, j] of corners) out.vertex(p[0] + (side[0] * i + up[0] * j) * h, p[1] + (side[1] * i + up[1] * j) * h, p[2] + (side[2] * i + up[2] * j) * h);
  for (let i = 0; i < 4; i++) {
    const [p, q] = [first + i, first + ((i + 1) % 4)];
    out.triangle(p, p + 4, q + 4);
    out.triangle(p, q + 4, q);
  }
}
