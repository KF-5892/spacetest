import { Earcut } from 'three/src/extras/Earcut.js';
import type { Blocks } from './blocks';
import { wallColour } from './palette';
import type { CityName } from './palette';
import { FLAT_ROOF, MACHINE, PLAIN, QUIET, SLATE, Solid, STACK, TILES, TIMBER, ZINC } from './solid';
import { CANOPY, GLASS, HOUSE, MASONRY, MONUMENT, PALACE, SHED, STONE } from './unpack';
import type { Building } from './unpack';

// 平面図と高さから、建物を立ち上げる

const SKIRT = 2.5; // 坂に建つ建物が浮かないよう、壁を地面の下まで延ばす長さ
const WELL = 60;   // これより狭い中庭(m²)は、吹き抜けとみる
const FLAT = 0, HIP = 1, GABLE = 2, MANSARD = 3, DOME = 4, ONION = 5, SHEDROOF = 6, BARREL = 7, PYRAMID = 8;

function hash(n: number): number {
  let t = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

// 地図に書かれた色は「赤」のような大まかなものが多い。日にさらされた塗装や石の色まで、鮮やかさを落とす
function weathered([r, g, b]: number[]): number[] {
  const grey = 0.3 * r + 0.55 * g + 0.15 * b;
  const vivid = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  const keep = 1 - 0.68 * Math.max(0, vivid - 0.12);
  const level = Math.min(222, Math.max(74, grey));
  const dull = [r, g, b].map((v) => Math.min(255, Math.max(0, level + (v - grey) * keep)));
  // 鮮やかな赤は、煉瓦や丹塗りの色に寄せる
  const red = Math.max(0, r - Math.max(g, b)) / 255;
  const brick = Math.min(0.75, Math.max(0, red - 0.35) * 2);
  return dull.map((v, i) => v + ([158, 82, 62][i] - v) * brick);
}

interface Frame { // 平面図をちょうど囲む、傾いた長方形
  x: number;
  z: number;
  ux: number; // 長い辺の向き
  uz: number;
  long: number;
  short: number;
}

// 外側の輪の、いちばん長い辺に合わせて囲む
function frameOf(ring: Float32Array): Frame {
  let [ux, uz, best] = [1, 0, 0];
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [dx, dz] = [ring[i] - ring[j], ring[i + 1] - ring[j + 1]];
    const d = Math.hypot(dx, dz);
    if (d > best) [ux, uz, best] = [dx / d, dz / d, d];
  }
  let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    const a = ring[i] * ux + ring[i + 1] * uz;
    const b = -ring[i] * uz + ring[i + 1] * ux;
    a0 = Math.min(a0, a);
    a1 = Math.max(a1, a);
    b0 = Math.min(b0, b);
    b1 = Math.max(b1, b);
  }
  const [a, b] = [(a0 + a1) / 2, (b0 + b1) / 2];
  const frame = { x: a * ux - b * uz, z: a * uz + b * ux, ux, uz, long: a1 - a0, short: b1 - b0 };
  return frame.long >= frame.short ? frame : { ...frame, ux: -uz, uz: ux, long: frame.short, short: frame.long };
}

function areaOf(ring: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return sum / 2;
}

function convex(ring: ArrayLike<number>): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i += 2) {
    const [ax, az, bx, bz, cx, cz] = [ring[i], ring[i + 1], ring[(i + 2) % n], ring[(i + 3) % n], ring[(i + 4) % n], ring[(i + 5) % n]];
    if ((bx - ax) * (cz - bz) - (bz - az) * (cx - bx) < -0.02) return false;
  }
  return true;
}

interface Edge {
  from: number; // 輪の何番目の点から始まるか
  x: number;    // 内側へ動かした直線の、始まりの点と向き
  z: number;
  dx: number;
  dz: number;
  long: number; // もとの長さ
}

// 内側へ動かした2本の直線の交わる点。a の終わりから b の始まりまでの辺は、縮めると消える。交わらなければ null
function meet(ring: Float32Array, a: Edge, b: Edge, depth: number): [number, number] | null {
  const n = ring.length;
  const [end, start] = [(2 * a.from + 2) % n, 2 * b.from];
  const [mx, mz] = [(ring[end] + ring[start]) / 2, (ring[end + 1] + ring[start + 1]) / 2];
  const cross = a.dx * b.dz - a.dz * b.dx;
  if (Math.abs(cross) < 0.06) {
    if (a.dx * b.dx + a.dz * b.dz < 0) return null;
    // ほぼまっすぐ続く2辺
    const [s, t] = [(mx - a.x) * a.dx + (mz - a.z) * a.dz, (mx - b.x) * b.dx + (mz - b.z) * b.dz];
    const [px, pz, qx, qz] = [a.x + a.dx * s, a.z + a.dz * s, b.x + b.dx * t, b.z + b.dz * t];
    return Math.hypot(qx - px, qz - pz) < 0.8 ? [(px + qx) / 2, (pz + qz) / 2] : null;
  }
  const t = ((b.x - a.x) * b.dz - (b.z - a.z) * b.dx) / cross;
  const [x, z] = [a.x + a.dx * t, a.z + a.dz * t];
  const reach = 6 * depth + Math.hypot(ring[end] - ring[start], ring[end + 1] - ring[start + 1]);
  return Math.hypot(x - mx, z - mz) < reach ? [x, z] : null;
}

// 輪を、内側へ縮める。depths は、辺ごとの深さ。縮めると消える短い辺は、両端を同じ点にする。形がつぶれるなら null
function inset(ring: Float32Array, depths: ArrayLike<number>): Float32Array | null {
  const n = ring.length / 2;
  const depth = Math.max(...Array.from(depths));
  if (depth === 0) return ring;
  let live: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [x, z, wx, wz] = [ring[2 * i], ring[2 * i + 1], ring[2 * j] - ring[2 * i], ring[2 * j + 1] - ring[2 * i + 1]];
    const d = Math.hypot(wx, wz);
    if (d > 0.05) live.push({ from: i, x: x - (wz / d) * depths[i], z: z + (wx / d) * depths[i], dx: wx / d, dz: wz / d, long: d });
  }
  for (let pass = 0; pass < 60 && live.length > 2; pass++) {
    const m = live.length;
    const corners = live.map((b, k) => meet(ring, live[(k + m - 1) % m], b, depth));
    const lengths = live.map((e, k) => {
      const [p, q] = [corners[k], corners[(k + 1) % m]];
      return p && q ? (q[0] - p[0]) * e.dx + (q[1] - p[1]) * e.dz : Infinity;
    });
    // 向かい合って重なった2辺は、出っぱりごと消える。向きが逆になった辺は、ひどいものから消す
    const gone = live.map((_, k) => !corners[k] || !corners[(k + 1) % m]
      || lengths[k] <= 0 && lengths[k] <= lengths[(k + m - 1) % m] && lengths[k] <= lengths[(k + 1) % m]);
    if (!gone.includes(true)) {
      const out = new Float32Array(2 * n);
      for (let k = 0; k < m; k++) {
        const [x, z] = corners[k]!;
        for (let i = (live[(k + m - 1) % m].from + 1) % n; ; i = (i + 1) % n) {
          out[2 * i] = x;
          out[2 * i + 1] = z;
          if (i === live[k].from) break;
        }
      }
      return areaOf(out) * Math.sign(areaOf(ring)) > 1 ? out : null;
    }
    if (live.some((e, k) => gone[k] && e.long > 4 * depth)) return null; // 消えてよいのは、小さな出入りだけ
    live = live.filter((_, k) => !gone[k]);
  }
  return null;
}

// 外側の輪は内側へ縮め、中庭の輪は広げる。輪どうしがぶつかる所があれば null。free は、縮める辺に1、動かさない辺に0
function shrink(rings: Float32Array[], depth: number, free?: Uint8Array[]): Float32Array[] | null {
  const out: Float32Array[] = [];
  for (let k = 0; k < rings.length; k++) {
    const ring = rings[k];
    const next = inset(ring, Array.from({ length: ring.length / 2 }, (_, i) => (free && !free[k][i] ? 0 : depth)));
    if (!next) return null;
    out.push(next);
  }
  if (out.length === 1 && convex(out[0])) return out;
  const [flat, holes] = joined(out);
  const cut = Earcut.triangulate(flat, holes, 2);
  let covered = 0;
  for (let i = 0; i < cut.length; i += 3) covered += Math.abs(turning(flat, cut[i], cut[i + 1], cut[i + 2])) / 2;
  const whole = out.reduce((sum, ring) => sum + areaOf(ring), 0); // 中庭の輪は逆回りなので、引かれる
  return Math.abs(covered - whole) < 0.01 * whole ? out : null;
}

// 3点の作る平行四辺形の面積。符号は、回る向き
function turning(flat: number[], a: number, b: number, c: number): number {
  return (flat[2 * b] - flat[2 * a]) * (flat[2 * c + 1] - flat[2 * a + 1]) - (flat[2 * b + 1] - flat[2 * a + 1]) * (flat[2 * c] - flat[2 * a]);
}

// 輪をつなげた座標の列と、中庭の輪の始まる番号
function joined(rings: ArrayLike<number>[]): [number[], number[]] {
  const flat: number[] = [];
  const holes: number[] = [];
  for (const ring of rings) {
    if (flat.length) holes.push(flat.length / 2);
    for (let i = 0; i < ring.length; i++) flat.push(ring[i]);
  }
  return [flat, holes];
}

// 高さが場所で決まる屋根を、平面図いっぱいに張る
function cap(out: Solid, rings: ArrayLike<number>[], height: (x: number, z: number) => number): void {
  const first = out.count;
  for (const ring of rings) for (let i = 0; i < ring.length; i += 2) out.vertex(ring[i], height(ring[i], ring[i + 1]), ring[i + 1]);
  fill(out, rings, first);
}

// 輪の中を三角形で埋める。輪の頂点は、first 番目から順に並んでいる
function fill(out: Solid, rings: ArrayLike<number>[], first: number): void {
  const n = rings[0].length / 2;
  if (rings.length === 1 && (n === 3 || convex(rings[0]))) {
    for (let i = 1; i < n - 1; i++) out.triangle(first, first + i + 1, first + i);
    return;
  }
  const [flat, holes] = joined(rings);
  // earcut の三角形の回り方は、入力の輪の向きによらず同じ
  const cut = Earcut.triangulate(flat, holes, 2);
  for (let i = 0; i < cut.length; i += 3) {
    const [a, b, c] = [cut[i], cut[i + 1], cut[i + 2]];
    if (turning(flat, a, b, c) > 0) out.triangle(first + a, first + c, first + b);
    else out.triangle(first + a, first + b, first + c);
  }
}

// 輪と輪の間を、斜めの面でつなぐ。free は、面を張る辺
function slope(out: Solid, lower: Float32Array, y0: number, upper: Float32Array, y1: number, free?: Uint8Array): void {
  const n = lower.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    if (free?.[i / 2] === 0 || lower[i] === lower[j] && lower[i + 1] === lower[j + 1]) continue;
    const span = Math.hypot(lower[j] - lower[i], lower[j + 1] - lower[i + 1]);
    const a = out.vertex(lower[j], y0, lower[j + 1], 0, span);
    out.vertex(lower[i], y0, lower[i + 1], span, span);
    out.vertex(upper[i], y1, upper[i + 1], span, span);
    out.vertex(upper[j], y1, upper[j + 1], 0, span);
    out.triangle(a, a + 1, a + 2);
    if (upper[i] !== upper[j] || upper[i + 1] !== upper[j + 1]) out.triangle(a, a + 2, a + 3);
  }
}

// 斜めの面と、その上の平らな面。模様が続くので、頂点を共有する
function crown(out: Solid, lower: Float32Array[], y0: number, upper: Float32Array[], y1: number, free?: Uint8Array[]): void {
  const first = out.count;
  const around = upper.map((ring, k) => {
    const low = lower[k];
    let along = 0; // 下の輪に沿った道のり
    return Float32Array.from({ length: ring.length / 2 + 1 }, (_, i) => {
      const [p, q] = [2 * i, (2 * i + 2) % ring.length];
      const at = along;
      if (p === ring.length) return at;
      out.vertex(ring[p], y1, ring[p + 1], at, 1);
      along += Math.hypot(low[q] - low[p], low[q + 1] - low[p + 1]);
      return at;
    });
  });
  fill(out, upper, first);
  let start = first;
  for (let k = 0; k < upper.length; k++) {
    const [low, high] = [lower[k], upper[k]];
    const n = high.length / 2;
    let left = -1; // 前の辺と共有する、下の頂点
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (free?.[k][i] === 0 || low[2 * i] === low[2 * j] && low[2 * i + 1] === low[2 * j + 1]) {
        left = -1;
        continue;
      }
      if (left < 0) left = out.vertex(low[2 * i], y0, low[2 * i + 1], around[k][i], 1);
      const right = out.vertex(low[2 * j], y0, low[2 * j + 1], around[k][i + 1], 1);
      out.triangle(right, left, start + i);
      if (high[2 * i] !== high[2 * j] || high[2 * i + 1] !== high[2 * j + 1]) {
        // 輪の終わりでは、道のりが 0 に戻らないよう、上の頂点を作り直す
        out.triangle(right, start + i, j ? start + j : out.vertex(high[0], y1, high[1], around[k][n], 1));
      }
      left = right;
    }
    start += n;
  }
}

// 斜めの屋根のわきの、まっすぐな壁。足もとから屋根の上まで、1枚で張る。
// rings は、heights の高さ(軒、折れ目、屋根の上)での輪で、壁の両端はそれに沿って引っ込む
function gable(out: Solid, edge: number, bottom: number, heights: number[], rings: Float32Array[]): void {
  const foot = rings[0];
  const [i, j] = [2 * edge, (2 * edge + 2) % foot.length];
  out.face(foot[j], foot[j + 1], foot[i], foot[i + 1]);
  const [ux, uz] = [foot[i] - foot[j], foot[i + 1] - foot[j + 1]];
  const span = Math.hypot(ux, uz);
  // 片方の端を、下から上へたどる。まっすぐな所の、途中の点は省く
  const chain = (p: number): [height: number, vertex: number][] => {
    const last = rings.length - 1;
    const bent = (k: number) => rings[k][p] !== rings[k + 1][p] || rings[k][p + 1] !== rings[k + 1][p + 1];
    const put = (ring: Float32Array, y: number): [number, number] => [y, out.vertex(ring[p], y, ring[p + 1], ((ring[p] - foot[j]) * ux + (ring[p + 1] - foot[j + 1]) * uz) / span, span)];
    const points = [put(foot, bottom)];
    for (let k = 0; k < last; k++) if (bent(k) || (k > 0 && bent(k - 1))) points.push(put(rings[k], heights[k]));
    points.push(put(rings[last], heights[last]));
    return points;
  };
  const [left, right] = [chain(j), chain(i)];
  let [a, b] = [0, 0];
  while (a + 1 < left.length || b + 1 < right.length) {
    const climb = b + 1 >= right.length || a + 1 < left.length && left[a + 1][0] < right[b + 1][0]; // 低いほうの次の点へ進む
    out.triangle(left[a][1], right[b][1], climb ? left[a + 1][1] : right[b + 1][1]);
    if (climb) a++;
    else b++;
  }
}

interface Stack { // となりとの境の壁に立つ、煙突の列
  x: number;
  z: number;
  turn: number;
  long: number;
  base: number;
  bottom: number;
  top: number;
  colour: number[];
}

export interface Raising {
  city: CityName;
  roofs: number[][]; // 屋根の色の一覧
  blocks: Blocks;    // となりの建物を調べる
  stacks: Stack[];   // 本体を立ち上げながらためて、あとで描く
  salt: number;
}

// 壁が、となりの建物でどの高さ(標高)まで隠れているか。壁の3か所で調べ、いちばん低い所を返す。
// least より低くしか隠れない所があれば -Infinity。enough より上は調べない
function cover(blocks: Blocks, self: number, ax: number, az: number, bx: number, bz: number, bottom: number, least: number, enough: number): number {
  const { low, high } = blocks.data;
  const d = Math.hypot(bx - ax, bz - az);
  // 外側へ 0.4m。輪は左回りなので、外は進む向きの左
  const [ox, oz] = [((bz - az) / d) * 0.4, (-(bx - ax) / d) * 0.4];
  let shown = Infinity;
  for (const t of [0.12, 0.5, 0.88]) {
    const [x, z] = [ax + (bx - ax) * t + ox, az + (bz - az) * t + oz];
    let most = least;
    blocks.near(x, z, 0, (b) => {
      if (most < enough && b !== self && high[b] > most && low[b] <= bottom + 0.3 && blocks.inside(b, x, z)) most = high[b];
    });
    if (most === least) return -Infinity;
    shown = Math.min(shown, most);
  }
  return shown;
}

// 屋根の斜めの面を付ける辺。となりの建物と接する辺と、小さな吹き抜けでは、壁がそのまま屋根の高さまで立ち上がる
function open(rings: Float32Array[], covers: Float32Array[]): Uint8Array[] {
  return rings.map((ring, k) => {
    const n = ring.length / 2;
    const well = k > 0 && Math.abs(areaOf(ring)) < WELL;
    const free = Uint8Array.from(covers[k], (c) => (well || c > -Infinity ? 0 : 1));
    // まっすぐ続く辺どうしは、そろえる
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < n; i++) {
        const [h, j] = [(i + n - 1) % n, (i + 1) % n];
        const [ax, az, bx, bz] = [ring[2 * i] - ring[2 * h], ring[2 * i + 1] - ring[2 * h + 1], ring[2 * j] - ring[2 * i], ring[2 * j + 1] - ring[2 * i + 1]];
        const long = Math.hypot(ax, az) * Math.hypot(bx, bz);
        if (ax * bx + az * bz > 0 && Math.abs(ax * bz - az * bx) < 0.07 * long) free[h] = free[i] = Math.max(free[h], free[i]);
      }
    }
    return free;
  });
}

// 建物の本体
export function raise(out: Solid, b: Building, index: number, ctx: Raising): void {
  const { rings } = b;
  const kind = b.kind === PALACE ? STONE : b.kind;
  const own = b.group < 0 ? index : 65536 + b.group; // 1つの建物の部分どうしは、色と窓の並びをそろえる
  const seed = b.kind === PALACE ? QUIET : Math.floor(hash(own * 7919 + ctx.salt) * QUIET);
  const luck = (k: number) => hash(seed * 31 + own * 17 + k * 101 + ctx.salt);
  const roofColour = weathered(ctx.roofs[b.tint]);
  const wall = b.colour >= 0 ? weathered([((b.colour >> 11) & 31) * 8.2, ((b.colour >> 5) & 63) * 4.05, (b.colour & 31) * 8.2]) : wallColour(ctx.city, kind, luck(1));
  const ring = rings[0];
  const simple = rings.length === 1;
  const n = ring.length / 2;
  const frame = frameOf(ring);

  // 屋根の形が分からない建物は、種類と街に合わせて決める
  let shape = b.roof;
  let rise = b.rise;
  if (shape < 0) {
    shape = FLAT;
    if (kind === HOUSE && simple && b.high < 12) {
      // 東京では、平らな屋根の家は測量で分かっている
      const pitched = ctx.city === 'tokyo' ? 1 : ctx.city === 'paris' ? 0.85 : 0.4;
      if (luck(2) < pitched && frame.short > 3 && frame.short < 16) shape = n === 4 && luck(3) < 0.55 ? GABLE : HIP;
      rise = Math.min(frame.short * (ctx.city === 'paris' ? 0.36 : 0.25), 3.2, b.high * 0.4);
    } else if (kind === STONE && b.high > 9) {
      shape = MANSARD;
      rise = Math.min(4.6, b.high * 0.3);
    }
  }
  if (!simple && (shape === GABLE || shape === BARREL)) shape = HIP; // 中庭をふさがない
  if (shape === FLAT || kind === CANOPY) rise = 0;
  rise = Math.min(rise, b.high - b.low);
  let top = b.base + b.high;
  const bottom = b.low > 0 ? b.base + b.low : b.base - SKIRT;
  // 屋根裏のある建物では、となりが半分より高ければ、境の壁とみる
  const least = shape === MANSARD ? b.base + 0.55 * b.high : top - 0.3;
  const covers = rings.map((line) => Float32Array.from({ length: line.length / 2 }, (_, i) => {
    const [p, q] = [2 * i, (2 * i + 2) % line.length];
    return cover(ctx.blocks, index, line[p], line[p + 1], line[q], line[q + 1], bottom, least, top + 0.31);
  }));
  // 斜めの面の、上の縁。形が複雑で作れなければ、屋根は平らにする
  let lower: Float32Array[] | null = null;
  let upper: Float32Array[] | null = null;
  let free: Uint8Array[] | null = null; // 斜めの面を付ける辺
  const boxy = simple && n === 4 && convex(ring);
  if (shape === MANSARD) {
    free = open(rings, covers);
    lower = shrink(rings, 1.5, free) ?? shrink(rings, 0.8, free);
    if (!lower && !simple) {
      free = free.map((edges, k) => (k > 0 ? new Uint8Array(edges.length) : edges)); // 中庭の側は、まっすぐな壁にする
      lower = shrink(rings, 1.5, free) ?? shrink(rings, 0.8, free);
    }
    upper = lower && (shrink(lower, simple ? Math.min(frame.short * 0.22, 4) : 2.5, free) ?? shrink(lower, 1, free));
    if (!lower) rise = 0;
  } else if (shape === HIP && !boxy) {
    const depth = Math.min(frame.short * 0.3, 4);
    upper = shrink(rings, depth) ?? shrink(rings, depth * 0.45);
    if (!upper) {
      top -= rise / 2;
      rise = 0;
    }
  }

  const eaves = top - rise;
  const knee = upper ? eaves + rise * 0.74 : top; // 屋根裏の、急な面の上の端
  out.base = b.base;
  out.top = eaves;
  out.colour = wall;

  // 切妻と片流れの屋根では、壁の上の端が屋根に沿って傾く
  let crest: ((x: number, z: number) => number) | null = null;
  if (shape === GABLE || shape === BARREL) {
    const half = frame.short / 2;
    const curve = shape === GABLE ? (t: number) => 1 - t : (t: number) => Math.sqrt(Math.max(0, 1 - t * t));
    crest = (x, z) => eaves + rise * curve(Math.min(1, Math.abs(-(x - frame.x) * frame.uz + (z - frame.z) * frame.ux) / half));
  } else if (shape === SHEDROOF) {
    const turn = Number.isNaN(b.turn) ? Math.atan2(frame.ux, frame.uz) : b.turn;
    const [dx, dz] = [Math.sin(turn), -Math.cos(turn)]; // この向きへ下がる
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = 0; i < ring.length; i += 2) {
      const d = ring[i] * dx + ring[i + 1] * dz;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    crest = (x, z) => eaves + rise * (hi - (x * dx + z * dz)) / Math.max(hi - lo, 0.1);
  }

  out.look = kind | (seed << 5);
  for (let k = 0; k < rings.length; k++) {
    const line = rings[k];
    for (let i = 0; i < line.length; i += 2) {
      const j = (i + 2) % line.length;
      const [ax, az, bx, bz] = [line[i], line[i + 1], line[j], line[j + 1]];
      if (Math.hypot(bx - ax, bz - az) < 0.05) continue;
      if (covers[k][i / 2] >= top - 0.3) continue;
      const party = free !== null && !free[k][i / 2] && covers[k][i / 2] > -Infinity; // となりとの境の壁には、窓がない
      out.look = (party ? PLAIN : kind) | (seed << 5);
      if (lower && free && !free[k][i / 2]) {
        out.top = top;
        gable(out, i / 2, bottom, upper ? [eaves, knee, top] : [eaves, top], upper ? [line, lower[k], upper[k]] : [line, lower[k]]);
        out.top = eaves;
        continue;
      }
      if (!crest) {
        out.wall(bx, bz, ax, az, bottom, eaves);
        continue;
      }
      if (eaves > bottom + 0.2) out.wall(bx, bz, ax, az, bottom, eaves);
      // 妻側の三角の壁。棟をまたぐ辺は、棟の所で折る
      out.look = PLAIN | (seed << 5);
      const side = (x: number, z: number) => -(x - frame.x) * frame.uz + (z - frame.z) * frame.ux;
      const [sa, sb] = [side(ax, az), side(bx, bz)];
      const steps = [0];
      if (shape !== SHEDROOF && sa * sb < 0) steps.push(...(shape === BARREL ? [0.25, 0.5, 0.75].map((t) => t) : [sa / (sa - sb)]));
      steps.push(1);
      for (let k = 0; k + 1 < steps.length; k++) {
        const at = (t: number): [number, number] => [ax + (bx - ax) * t, az + (bz - az) * t];
        const [p, q] = [at(steps[k]), at(steps[k + 1])];
        const [hp, hq] = [crest(...p), crest(...q)];
        if (hp > eaves + 0.05 || hq > eaves + 0.05) out.wall(...q, ...p, eaves, hq, hp);
      }
    }
  }

  const pitched = kind === HOUSE ? TILES : kind === STONE ? ZINC : kind === MONUMENT && ctx.city === 'tokyo' ? TILES : ZINC;
  out.top = top;
  out.colour = roofColour;
  switch (shape) {
    case GABLE:
    case BARREL: {
      // 棟で2つに割って、それぞれに屋根を張る
      out.look = pitched | (seed << 5);
      const cuts = shape === GABLE ? [0] : [-0.8, -0.5, 0, 0.5, 0.8].map((t) => (t * frame.short) / 2);
      let rest: number[] = Array.from(ring);
      for (const cut of cuts) {
        const [near, far] = split(rest, frame, cut);
        if (near.length >= 6) cap(out, [near], crest!);
        rest = far;
      }
      if (rest.length >= 6) cap(out, [rest], crest!);
      break;
    }
    case SHEDROOF:
      out.look = (b.low > 0 || b.high > 30 ? kind : ZINC) | (seed << 5);
      if (b.low > 0 || b.high > 30) out.colour = wall;
      cap(out, rings, crest!);
      break;
    case HIP: {
      out.look = pitched | (seed << 5);
      if (boxy) hip(out, ring, eaves, top);
      else {
        if (upper) crown(out, rings, eaves, upper, top);
        else cap(out, rings, () => top);
      }
      break;
    }
    case MANSARD: {
      // 急な下の面には屋根裏部屋の窓が並び、上の面はゆるく傾く。中庭の側も同じ
      if (lower && free) {
        out.look = SLATE | (seed << 5);
        for (let k = 0; k < rings.length; k++) slope(out, rings[k], eaves, lower[k], knee, free[k]);
        for (let i = 0; i < n; i++) {
          const [p, q] = [2 * i, (2 * i + 2) % ring.length];
          const [dx, dz] = [ring[q] - ring[p], ring[q + 1] - ring[p + 1]];
          const long = Math.hypot(dx, dz);
          // 同じ高さのとなりとは、どちらか一方が立てる
          if (free[0][i] || long < 6 || covers[0][i] > top + 0.3 || luck(20 + i) > (covers[0][i] > top - 0.3 ? 0.45 : 0.8)) continue;
          const t = 0.35 + 0.3 * luck(50 + i);
          const warm = luck(80 + i);
          ctx.stacks.push({
            x: ring[p] + dx * t - (dz / long) * 0.35, z: ring[p + 1] + dz * t + (dx / long) * 0.35, turn: Math.atan2(dz, dx),
            long: Math.min(0.5 * long, 2.4 + 2.6 * luck(110 + i)), base: b.base, bottom: knee, top: top + 1.5 + 0.7 * warm,
            colour: warm < 0.45 ? [178, 134, 108] : warm < 0.75 ? [206, 190, 162] : [160, 150, 138],
          });
        }
      }
      out.look = ZINC | (seed << 5);
      if (lower && upper) crown(out, lower, knee, upper, top, free ?? undefined);
      else cap(out, lower ?? rings, () => top);
      break;
    }
    case DOME:
    case ONION:
    case PYRAMID: {
      out.look = (kind === GLASS ? GLASS : ZINC) | (seed << 5);
      const profile = shape === PYRAMID ? [[1, 0], [0, 1]]
        : shape === DOME ? [[1, 0], [0.96, 0.28], [0.82, 0.57], [0.56, 0.83], [0.28, 0.96], [0, 1]]
        : [[0.92, 0], [1.08, 0.14], [1.04, 0.3], [0.78, 0.48], [0.4, 0.66], [0.14, 0.82], [0, 1]];
      const steps = simple ? profile : [[1, 0]];
      const scaled = (k: number) => ring.map((v, i) => (i % 2 ? frame.z : frame.x) + (v - (i % 2 ? frame.z : frame.x)) * k);
      for (let k = 0; k + 1 < steps.length; k++) slope(out, scaled(steps[k][0]), eaves + rise * steps[k][1], scaled(steps[k + 1][0]), eaves + rise * steps[k + 1][1]);
      if (!simple) cap(out, rings, () => top);
      break;
    }
    default:
      out.look = (kind === CANOPY || kind === SHED ? ZINC : FLAT_ROOF) | (seed << 5);
      cap(out, rings, () => top);
  }
  // 宙に浮いた部分の底。下の段に載っている塔には要らない
  if (b.low > 2 && b.low < 200 && !(b.roof === FLAT && b.rise > 0)) {
    out.look = CANOPY | (seed << 5);
    out.colour = wall;
    const first = out.indices;
    cap(out, rings, () => bottom);
    out.flip(first);
  }
}

// 四角い平面図に、寄棟の屋根をのせる
function hip(out: Solid, ring: Float32Array, eaves: number, top: number): void {
  const at = (i: number): [number, number] => [ring[(2 * i) % 8], ring[(2 * i + 1) % 8]];
  const length = (i: number) => Math.hypot(at(i + 1)[0] - at(i)[0], at(i + 1)[1] - at(i)[1]);
  const o = length(0) + length(2) >= length(1) + length(3) ? 0 : 1; // 長い辺から始める
  const middle = (i: number): [number, number] => [(at(i)[0] + at(i + 1)[0]) / 2, (at(i)[1] + at(i + 1)[1]) / 2];
  const [p, q] = [middle(o + 1), middle(o + 3)];
  const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
  const t = Math.min(0.5, (0.5 * Math.min(length(o + 1), length(o + 3))) / d);
  const [r, s] = [[p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t]];
  const face = (...points: number[][]) => {
    const first = out.count;
    for (const [x, z, y] of points) out.vertex(x, y, z);
    for (let i = 1; i + 1 < points.length; i++) out.triangle(first, first + i + 1, first + i);
  };
  face([...at(o), eaves], [...at(o + 1), eaves], [...r, top], [...s, top]);
  face([...at(o + 1), eaves], [...at(o + 2), eaves], [...r, top]);
  face([...at(o + 2), eaves], [...at(o + 3), eaves], [...s, top], [...r, top]);
  face([...at(o + 3), eaves], [...at(o), eaves], [...s, top]);
}

// 輪を、棟に平行な線で2つに切る。cut は棟からの隔たり
function split(ring: number[], frame: Frame, cut: number): [number[], number[]] {
  const near: number[] = [];
  const far: number[] = [];
  const side = (i: number) => -(ring[i] - frame.x) * frame.uz + (ring[i + 1] - frame.z) * frame.ux - cut;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const [a, b] = [side(i), side(j)];
    (a <= 0 ? near : far).push(ring[i], ring[i + 1]);
    if ((a <= 0) !== (b <= 0)) {
      const t = a / (a - b);
      const [x, z] = [ring[i] + (ring[j] - ring[i]) * t, ring[i + 1] + (ring[j + 1] - ring[i + 1]) * t];
      near.push(x, z);
      far.push(x, z);
    }
  }
  return [near, far];
}

// 平らな屋根の上の、階段室・空調・給水塔
export function furnish(out: Solid, b: Building, index: number, ctx: Raising): void {
  const ring = b.rings[0];
  if (b.roof > 0 || b.rise > 0 || b.kind === HOUSE || b.kind === STONE || b.kind >= SHED || b.low > 0 || b.high < 9) return;
  const area = areaOf(ring);
  if (area < 70) return;
  const luck = (k: number) => hash(index * 53 + k * 977 + ctx.salt * 3);
  const frame = frameOf(ring);
  const top = b.base + b.high;
  const turn = Math.atan2(frame.uz, frame.ux);
  out.base = b.base;
  const put = (a: number, c: number): [number, number] => [frame.x + a * frame.long * frame.ux - c * frame.short * frame.uz, frame.z + a * frame.long * frame.uz + c * frame.short * frame.ux];
  const clear = (x: number, z: number, wide: number, deep: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([i, j]) => ctx.blocks.inside(index,
    x + (i * wide * frame.ux - j * deep * frame.uz) / 2, z + (i * wide * frame.uz + j * deep * frame.ux) / 2));
  const count = Math.min(6, 1 + Math.floor(area / 260));
  for (let k = 0; k < count; k++) {
    const [x, z] = put((luck(k * 5) - 0.5) * 0.7, (luck(k * 5 + 1) - 0.5) * 0.6);
    const wide = k === 0 ? 3 + 0.14 * Math.sqrt(area) * (1 + luck(k * 5 + 2)) : 1.6 + 2.5 * luck(k * 5 + 2);
    const deep = k === 0 ? 2.6 + 0.1 * Math.sqrt(area) : 1.4 + 1.6 * luck(k * 5 + 3);
    if (!clear(x, z, wide, deep)) continue;
    out.top = top + (k === 0 ? 2.8 + 1.4 * luck(k * 5 + 4) : 1.2 + luck(k * 5 + 4));
    out.look = MACHINE | (Math.floor(luck(k + 40) * 1024) << 5);
    const shade = 120 + 90 * luck(k + 60);
    out.colour = [shade, shade, shade * 0.98];
    out.block(x, z, wide, deep, top - 0.1, out.top, turn);
  }
  // ニューヨークの古い建物の、木の給水塔
  if (ctx.city === 'newyork' && b.kind === MASONRY && b.high > 19 && b.high < 95 && luck(80) < 0.6) {
    const [x, z] = put((luck(81) - 0.5) * 0.5, (luck(82) - 0.5) * 0.5);
    if (clear(x, z, 4, 4)) tank(out, x, z, top + 2.6 + 2 * luck(83), 1.5 + 0.5 * luck(84));
  }
}

// 煙突の列。筒は、面の模様で描く
export function chimneys(out: Solid, stacks: Stack[]): void {
  for (const { x, z, turn, long, base, bottom, top, colour } of stacks) {
    out.base = base;
    out.top = top;
    out.look = STACK;
    out.colour = colour;
    out.block(x, z, long, 0.6, bottom, top, turn);
  }
}

function tank(out: Solid, x: number, z: number, bottom: number, radius: number): void {
  out.look = TIMBER;
  out.colour = [112, 88, 70];
  out.top = bottom + 3.6;
  const at = (i: number, r: number): [number, number] => [x + r * Math.cos((i * Math.PI) / 4), z + r * Math.sin((i * Math.PI) / 4)];
  for (const i of [1, 3, 5, 7]) {
    const [px, pz] = at(i, radius * 0.8);
    out.box(px, pz, 0.25, 0.25, bottom - 5, bottom, 0);
  }
  for (let i = 0; i < 8; i++) {
    const [a, b] = [at(i, radius), at(i + 1, radius)];
    out.wall(...b, ...a, bottom, out.top);
    const first = out.vertex(b[0], out.top, b[1]);
    out.vertex(a[0], out.top, a[1]);
    out.vertex(x, out.top + 1.5, z);
    out.triangle(first, first + 1, first + 2);
  }
}
