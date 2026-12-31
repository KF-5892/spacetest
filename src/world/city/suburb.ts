import { folded, landAt } from './land';
import type { CityName } from './palette';
import { TILE } from './tile';
import type { CityFacts, RawTile } from './tile';
import { FLATS, HOUSE, MASONRY, OFFICE, SHED, SHOP } from './unpack';
import type { Building, Road } from './unpack';

// 地図のデータがある範囲の外に続く、郊外の家並みと林。
// 道と家の並び方は架空のもので、市街地と木の割合だけを、衛星データ(cover.webp、cover-wide.webp)に合わせてある

export interface Cover { // 街の中心から ±half m の、市街地・木・陸の割合(0..255)。side×side
  side: number;
  half: number;
  built: Uint8Array;
  wood: Uint8Array;
  land: Uint8Array;
}

interface Style {
  block: [number, number]; // 街区の大きさ(m)
  lot: number;             // 1軒の間口
  turn: number;            // 街路の向き(ラジアン)
  homes: number;           // 一戸建ての割合
  tall: number;            // 集合住宅の高さの幅
  rows: number;            // 何本おきに広い道を通すか
}
type Share = 'built' | 'wood' | 'land';
const STYLES: Record<CityName, Style> = {
  tokyo: { block: [74, 34], lot: 11.5, turn: 0.45, homes: 0.86, tall: 26, rows: 7 },
  newyork: { block: [168, 62], lot: 12.5, turn: 0.5, homes: 0.84, tall: 22, rows: 6 },
  paris: { block: [112, 58], lot: 14, turn: 0.32, homes: 0.74, tall: 24, rows: 6 },
};
const WARP = 160;   // 街路のうねりの大きさ(m)
const TRUNK = 1500; // 町と町を結ぶ道の、おおよその間隔(m)
const FINE = 100;   // これより升目の粗い地図(m)では、割合を林や集落のまとまりに直す
const SHORE = 0.57; // 陸の割合がこれより多い所に、道や家を置く。水ぎわは、割合が 0.5 の所に描かれる

function random(a: number, b: number, c: number): number {
  let t = Math.imul(a ^ 0x9e3779b1, 0x85ebca77) ^ Math.imul(b ^ 0xc2b2ae3d, 0x27d4eb2f) ^ Math.imul(c + 1, 0x165667b1);
  t = Math.imul(t ^ (t >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

// なめらかに変わる乱数(-1..1)。模様1つの大きさが 1
function ripple(x: number, z: number, salt: number): number {
  const [i, j] = [Math.floor(x), Math.floor(z)];
  const [u, v] = [x - i, z - j].map((t) => t * t * (3 - 2 * t));
  const row = (n: number) => random(i, j + n, salt) * (1 - u) + random(i + 1, j + n, salt) * u;
  return 2 * (row(0) * (1 - v) + row(1) * v) - 1;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

// covers は、細かく狭いものから順に
export function suburb(tx: number, tz: number, facts: CityFacts, covers: Cover[], taken: (x: number, z: number) => boolean): RawTile {
  const style = STYLES[facts.name];
  const [c, s] = [Math.cos(style.turn), Math.sin(style.turn)];
  // 街路の座標 (u, v) から、街の中心から測った位置へ。ゆるくうねらせて、碁盤の目に見えないようにする
  const place = (u: number, v: number): [number, number] => {
    const a = u + WARP * Math.sin(v / 830 + 1.7 * Math.sin(u / 2100)) + 60 * Math.sin(v / 310 + 2);
    const b = v + WARP * Math.sin(u / 970 + 1.3 * Math.sin(v / 1900)) + 45 * Math.sin(u / 270);
    return [a * c - b * s, a * s + b * c];
  };
  const read = (share: Share, x: number, z: number): number => {
    const [px, pz] = [folded(x), folded(z)];
    const cover = covers.find(({ half }) => Math.max(Math.abs(px), Math.abs(pz)) < 0.97 * half) ?? covers[covers.length - 1];
    const { side, half } = cover;
    const cell = (2 * half) / side;
    const [u, v] = [px, pz].map((p) => Math.min(side - 1.001, Math.max(0, (p + half) / cell - 0.5)));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const row = (n: number) => cover[share][(j + n) * side + i] * (1 - u + i) + cover[share][(j + n) * side + i + 1] * (u - i);
    const part = (row(0) * (1 - v + j) + row(1) * (v - j)) / 255;
    if (cell < FINE || share === 'land') return part;
    // 半分が林の所は、木がまばらなのではなく、林と畑が半分ずつある。家と林は、別の所に集める
    const patch = 0.75 * ripple(x / 210, z / 210, 1) + 0.35 * ripple(x / 85, z / 85, 2);
    return clamp(0.5 + 3 * (part - 0.5 - 0.62 * Math.min(1, 6 * part * (1 - part)) * (share === 'wood' ? patch : -patch)));
  };
  const [x0, z0] = [tx * TILE, tz * TILE];
  const within = (x: number, z: number) => x >= x0 && x < x0 + TILE && z >= z0 && z < z0 + TILE;
  const [bw, bh] = style.block;
  // この区画にかかりうる街区の範囲
  const reach = TILE * 0.72 + 2 * WARP + 110;
  const [mx, mz] = [x0 + TILE / 2, z0 + TILE / 2];
  const [mu, mv] = [mx * c + mz * s, -mx * s + mz * c];
  const buildings: Building[] = [];
  const roads: Road[] = [];

  const street = (points: [number, number][], wide: boolean) => {
    if (points.some(([x, z]) => read('land', x, z) < SHORE)) return;
    const line = new Float32Array(points.flatMap(([x, z]) => [x - x0, z - z0]));
    roads.push({ code: wide ? 3 : 5, width: wide ? 13 : 5.5, gapped: [true, true], line });
  };
  // 広い道は、町と町を結ぶ道(TRUNK おき)にぶつかるまで続ける。途中に家のある所を通るか、町を結ぶ道そのものなら、通す
  const { rows } = style;
  const [everyI, everyJ] = [bw, bh].map((b) => rows * Math.max(1, Math.round(TRUNK / (b * rows))));
  const known = new Map<string, boolean>();
  const runs = (i: number, j: number, across: boolean): boolean => {
    const [line, step, every] = across ? [j, i, everyI] : [i, j, everyJ];
    const from = Math.floor(step / every) * every;
    const key = `${across},${line},${from}`;
    let run = known.get(key);
    if (run === undefined) {
      const spots = Array.from({ length: 9 }, (_, n) => {
        const along = from + (every * n) / 8;
        return across ? place(along * bw, line * bh) : place(line * bw, along * bh);
      });
      const climb = spots.reduce((sum, spot, n) => (n ? sum + Math.abs(landAt(facts.land, ...spot) - landAt(facts.land, ...spots[n - 1])) : 0), 0);
      const gentle = climb < 0.05 * every * (across ? bw : bh);
      run = line % (across ? everyJ : everyI) === 0 ? gentle || spots.some((spot) => read('built', ...spot) > 0.25) : spots.some((spot) => read('built', ...spot) > 0.25);
      known.set(key, run);
    }
    return run;
  };
  for (let j = Math.floor((mv - reach) / bh); j <= Math.ceil((mv + reach) / bh); j++) {
    for (let i = Math.floor((mu - reach) / bw); i <= Math.ceil((mu + reach) / bw); i++) {
      const [u, v] = [i * bw, j * bh];
      const [px, pz] = place(u + bw / 2, v + bh / 2);
      if (!within(px, pz)) continue;
      const built = read('built', px, pz);
      const [wideU, wideV] = [j % rows === 0, i % rows === 0]; // 街区の上の辺と左の辺が、広い道
      if (wideU ? runs(i, j, true) : built > 0.28) street([place(u, v), place(u + bw / 2, v), place(u + bw, v)], wideU);
      if (wideV ? runs(i, j, false) : built > 0.28) street([place(u, v), place(u, v + bh)], wideV);
      if (built < 0.2) continue;

      // 街区を、背中合わせの2列に分けて、家を並べる
      const [left, top] = [wideV ? 9 : 4.5, wideU ? 9 : 4.5];
      const depth = (bh - top - 3.5) / 2;
      let along = left;
      for (let k = 0; along < bw - 6; k++) {
        const big = random(i, j, 40 + (k >> 2)) > style.homes + 0.1 * (1 - built);
        const wide = (big ? 2.1 : 1) * style.lot * (0.85 + 0.4 * random(i * 31 + k, j, 1));
        for (const row of [0, 1]) {
          const luck = (n: number) => random(i * 101 + k * 7 + row, j * 13 + k, n);
          if (luck(2) > 0.25 + 1.1 * built) continue;
          const [cu, cv] = [u + along + wide / 2, v + top + depth * (row + 0.5)];
          const [hw, hd] = [(wide * (big ? 0.86 : 0.62 + 0.2 * luck(3))) / 2, (depth * (big ? 0.8 : 0.52 + 0.24 * luck(4))) / 2];
          if (along + wide > bw - 1) continue;
          const [x, z] = place(cu, cv);
          if (read('land', x, z) < SHORE + 0.05 || taken(x, z)) continue;
          const [ax, az] = place(cu + 1, cv);
          const d = Math.hypot(ax - x, az - z);
          const [ex, ez] = [(ax - x) / d, (az - z) / d];
          const corner = (p: number, q: number) => [x + p * hw * ex - q * hd * ez - x0, z + p * hw * ez + q * hd * ex - z0];
          const ring = [...corner(-1, -1), ...corner(1, -1)];
          if (!big && luck(5) < 0.4) { // 角の欠けた家
            const [p, q] = [0.1 + 0.5 * luck(6), 0.1 + 0.5 * luck(7)];
            ring.push(...corner(1, q), ...corner(p, q), ...corner(p, 1));
          } else ring.push(...corner(1, 1));
          ring.push(...corner(-1, 1));
          const base = landAt(facts.land, x, z);
          const large = luck(8);
          const kind = !big ? HOUSE
            : large < 0.5 ? (facts.name === 'newyork' ? MASONRY : FLATS)
            : large < 0.75 ? SHOP : large < 0.88 ? OFFICE : SHED;
          const high = !big ? (facts.name === 'newyork' ? 7 : 6.2) + 2.6 * luck(9) : kind === SHED ? 7 + 4 * luck(9) : 9 + style.tall * luck(9) ** 2.2;
          const flat = !big && facts.name === 'tokyo' && luck(20) < 0.25; // 測量では、小さい建物の4棟に1棟が平らな屋根
          let tint = 0;
          let vivid = Infinity;
          for (let n = 0; n < 3; n++) { // 屋根は、目立たない色を選ぶ
            const t = Math.floor(luck(10 + n) * facts.roofs.length);
            const range = Math.max(...facts.roofs[t]) - Math.min(...facts.roofs[t]);
            if (range < vivid) [tint, vivid] = [t, range];
          }
          buildings.push({ kind, rings: [Float32Array.from(ring)], low: 0, high, base, colour: -1, roof: flat ? 0 : -1, rise: 0, turn: NaN, group: -1, tint });
        }
        along += wide;
      }
    }
  }
  const shade = new Uint8Array(50 * 50);
  for (let j = 0; j < 50; j++) {
    for (let i = 0; i < 50; i++) {
      const [x, z] = [x0 + 20 * i + 10, z0 + 20 * j + 10];
      if (read('land', x, z) > SHORE + 0.05) shade[j * 50 + i] = Math.round(15 * read('wood', x, z));
    }
  }
  roads.sort((a, b) => a.code - b.code);
  return { buildings, roads, plots: [], pools: [], trees: { spots: new Float32Array(0), shade } };
}
