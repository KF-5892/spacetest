import { outlines } from './blocks';
import type { BlockData } from './blocks';
import { landAt } from './land';
import { BRIDGES, buildBridge } from './bridges';
import { CONCRETE, DECK, Solid } from './solid';
import type { SolidData } from './solid';
import type { CityFacts } from './tile';
import type { Ribbon } from './unpack';

// 高架の道路と線路、橋。路面・側壁・裏側・橋脚を作る

const SIDE = 2000; // まとめる区画の一辺
const CELL = 30;
const SEAM = 7; // 埋めるすき間の幅の上限(m)
const RAIL = 9, TRAM = 10, PATH = 8, PLAZA = 7;

const PALETTE = {
  tokyo: { side: [186, 187, 184], under: [150, 152, 150] },
  newyork: { side: [140, 142, 138], under: [104, 106, 104] },
  paris: { side: [206, 196, 176], under: [170, 160, 142] },
};

interface Piece { // 路面の1区間。となりの路面と重なる側壁を、省くために使う
  ribbon: number;
  a: [number, number, number];
  b: [number, number, number];
  half: number;
}

export interface BridgeWork {
  decks: { x: number; z: number; solid: SolidData }[];
  tops: { x: number; z: number; blocks: BlockData }[]; // 地面から離れた路面の、平面図と高さ。当たり判定に使う
}

export function bridgeWork(ribbons: Ribbon[], facts: CityFacts): BridgeWork {
  const grid = new Map<string, Piece[]>();
  const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  ribbons.forEach(({ line, width }, ribbon) => {
    for (let i = 3; i < line.length; i += 3) {
      const piece: Piece = { ribbon, a: [line[i - 3], line[i - 2], line[i - 1]], b: [line[i], line[i + 1], line[i + 2]], half: width / 2 };
      const k = key((piece.a[0] + piece.b[0]) / 2, (piece.a[2] + piece.b[2]) / 2);
      const list = grid.get(k);
      if (list) list.push(piece);
      else grid.set(k, [piece]);
    }
  });
  // 点 (x, y, z) が、ほかの路面の上か、その縁から0.2m以内の内側にあるか
  const onOther = (self: number, x: number, y: number, z: number): boolean => {
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        for (const p of grid.get(key(x + i * CELL, z + j * CELL)) ?? []) {
          if (p.ribbon === self) continue;
          const [dx, dz] = [p.b[0] - p.a[0], p.b[2] - p.a[2]];
          const t = Math.min(1, Math.max(0, ((x - p.a[0]) * dx + (z - p.a[2]) * dz) / Math.max(dx * dx + dz * dz, 0.01)));
          const off = Math.hypot(x - p.a[0] - dx * t, z - p.a[2] - dz * t);
          if (off < p.half - 0.2 && Math.abs(p.a[1] + (p.b[1] - p.a[1]) * t - y) < 1.6) return true;
        }
      }
    }
    return false;
  };

  const solids = new Map<string, Solid>();
  const solidFor = (x: number, z: number): Solid => {
    const [i, j] = [Math.floor(x / SIDE), Math.floor(z / SIDE)];
    const name = `${i},${j}`;
    let solid = solids.get(name);
    if (!solid) solids.set(name, (solid = new Solid((i + 0.5) * SIDE, (j + 0.5) * SIDE)));
    return solid;
  };
  const tops = new Map<string, { rings: Float32Array[]; low: number; high: number; base: number }[]>();
  const cover = (corners: [number, number][], high: number) => { // 路面の1区間を、かかっている区画のすべてに加える
    const span = (k: 0 | 1) => [Math.min, Math.max].map((pick) => Math.floor(pick(...corners.map((c) => c[k])) / SIDE));
    const [[i0, i1], [j0, j1]] = [span(0), span(1)];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const list = tops.get(`${i},${j}`) ?? [];
        list.push({ rings: [Float32Array.from(corners.flatMap(([x, z]) => [x - i * SIDE, z - j * SIDE]))], low: 0, high, base: 0 });
        tops.set(`${i},${j}`, list);
      }
    }
  };
  const colours = PALETTE[facts.name];
  const spans = BRIDGES[facts.name] ?? [];

  ribbons.forEach(({ code, width, line, overWater }, self) => {
    const n = line.length / 3;
    const half = width / 2;
    const middle = 3 * (n >> 1);
    const out = solidFor(line[middle], line[middle + 2]);
    const thin = code === PATH || code === PLAZA;
    const depth = thin ? 0.7 : code === RAIL || code === TRAM ? 1.6 : Math.min(2.2, 1 + width * 0.06);
    const rail = thin ? 1.1 : 0.95;
    // 折れ目での、横向きの単位ベクトル
    const side: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const [p, q] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
      const [dx, dz] = [line[3 * q] - line[3 * p], line[3 * q + 2] - line[3 * p + 2]];
      const d = Math.hypot(dx, dz) || 1;
      side.push([-dz / d, dx / d]);
    }
    // 並んで走る路面との細いすき間は、路面を広げて埋める
    const grown = [-1, 1].map((k) => {
      const room = Array.from({ length: n }, (_, i) => {
        for (let gap = 0; gap <= SEAM; gap++) {
          const d = half + gap + 0.4;
          if (onOther(self, line[3 * i] + side[i][0] * d * k, line[3 * i + 1], line[3 * i + 2] + side[i][1] * d * k)) return gap ? gap + 0.5 : 0;
        }
        return 0;
      });
      return room;
    });
    const edge = (i: number, k: number): [number, number] => {
      const w = half + grown[k < 0 ? 0 : 1][i];
      return [line[3 * i] + side[i][0] * w * k, line[3 * i + 2] + side[i][1] * w * k];
    };
    let run = 0;
    let sincePier = 12;
    for (let i = 0; i + 1 < n; i++) {
      const [ya, yb] = [line[3 * i + 1], line[3 * i + 4]];
      const d = Math.hypot(line[3 * i + 3] - line[3 * i], line[3 * i + 5] - line[3 * i + 2]);
      const [mx, mz] = [(line[3 * i] + line[3 * i + 3]) / 2, (line[3 * i + 2] + line[3 * i + 5]) / 2];
      const floor = landAt(facts.land, mx, mz);
      const [la, lb, ra, rb] = [edge(i, -1), edge(i + 1, -1), edge(i, 1), edge(i + 1, 1)];
      // 路面。壁の属性の置き場所を借りて、道の種類(base)と道のり(top)を渡す
      out.look = DECK;
      out.colour = [92, 93, 95];
      out.base = code;
      const v = (p: [number, number], y: number, across: number, s: number) => {
        out.top = Math.min(1600, s);
        return out.vertex(p[0], y, p[1], across, width);
      };
      const first = v(la, ya, 0, run);
      v(ra, ya, width, run);
      v(rb, yb, width, run + d);
      v(lb, yb, 0, run + d);
      out.triangle(first, first + 1, first + 2);
      out.triangle(first, first + 2, first + 3);
      run += d;
      if (Math.max(ya, yb) > floor + 3) cover([la, ra, rb, lb], Math.max(ya, yb));

      out.look = CONCRETE;
      out.base = floor;
      // 裏側
      if (Math.min(ya, yb) > floor + 1.5) {
        out.colour = colours.under;
        const u = out.vertex(la[0], ya - depth, la[1]);
        out.vertex(ra[0], ya - depth, ra[1]);
        out.vertex(rb[0], yb - depth, rb[1]);
        out.vertex(lb[0], yb - depth, lb[1]);
        out.triangle(u, u + 2, u + 1);
        out.triangle(u, u + 3, u + 2);
      }
      // 側壁。ほかの路面へつながる所にはない
      out.colour = colours.side;
      for (const [k, a, b] of [[-1, la, lb], [1, ra, rb]] as [number, [number, number], [number, number]][]) {
        const [ex, ez] = [(a[0] + b[0]) / 2 + side[i][0] * k * 0.3, (a[1] + b[1]) / 2 + side[i][1] * k * 0.3];
        if (onOther(self, ex, (ya + yb) / 2, ez)) continue;
        out.top = Math.max(ya, yb) + rail;
        // 坂に沿って傾く壁。外側と内側の2枚
        const [p, q, yp, yq] = k < 0 ? [a, b, ya, yb] : [b, a, yb, ya];
        slanted(out, q, p, yq - depth, yp - depth, yq + rail, yp + rail);
        slanted(out, p, q, yp, yq, yp + rail, yq + rail);
      }

      // 橋脚
      sincePier += d;
      const clear = Math.min(ya, yb) - depth - floor;
      const wet = overWater[i] || overWater[i + 1];
      const spanned = spans.some((s) => Math.hypot(mx - s.x, mz - s.z) < s.reach);
      if (sincePier >= (wet ? 42 : 34) && clear > 2.5 && !spanned && !(wet && clear > 24)) {
        sincePier = 0;
        const turn = Math.atan2(side[i][1], side[i][0]);
        out.colour = colours.under;
        const y = (ya + yb) / 2 - depth;
        out.top = y;
        if (thin) out.box(mx, mz, 0.6, 0.6, floor - 1.5, y, turn);
        else {
          out.box(mx, mz, wet ? width * 0.92 : Math.min(width * 0.4, 3.4), wet ? 2.4 : 1.8, floor - 2.5, y - 1.2, turn);
          out.box(mx, mz, width * 0.88, 2, y - 1.2, y, turn);
        }
      }
    }
  });
  for (const bridge of spans) buildBridge(solidFor(bridge.x, bridge.z), bridge);
  const corner = (name: string) => {
    const [x, z] = name.split(',').map(Number);
    return { x, z };
  };
  return {
    decks: [...solids].map(([name, solid]) => ({ ...corner(name), solid: solid.done() })),
    tops: [...tops].map(([name, list]) => ({ ...corner(name), blocks: outlines(list, SIDE) })),
  };
}

// 下の辺も上の辺も傾いた壁。外から見て、a が左、b が右
function slanted(out: Solid, a: [number, number], b: [number, number], bottomA: number, bottomB: number, topA: number, topB: number): void {
  const before = out.count;
  out.wall(a[0], a[1], b[0], b[1], bottomA, topA, topB);
  out.lift(before + 1, bottomB);
}
