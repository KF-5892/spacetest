import { Earcut } from 'three/src/extras/Earcut.js';
import type { Blocks } from './blocks';
import { wallColour } from './palette';
import type { CityName } from './palette';
import { FLAT_ROOF, MACHINE, PLAIN, SLATE, Solid, TILES, TIMBER, ZINC } from './solid';
import { CANOPY, GLASS, HOUSE, MASONRY, MONUMENT, SHED, STONE } from './unpack';
import type { Building } from './unpack';

// 平面図と高さから、建物を立ち上げる

const SKIRT = 2.5; // 坂に建つ建物が浮かないよう、壁を地面の下まで延ばす長さ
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

// 輪を、内側へ depth だけ縮める。つぶれる所があれば null
export function inset(ring: Float32Array, depth: number): Float32Array | null {
  const n = ring.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const [px, pz, x, z, qx, qz] = [ring[(i + n - 2) % n], ring[(i + n - 1) % n], ring[i], ring[i + 1], ring[(i + 2) % n], ring[(i + 3) % n]];
    const [d1, d2] = [Math.hypot(x - px, z - pz), Math.hypot(qx - x, qz - z)];
    // 内側を向く法線
    const [n1x, n1z, n2x, n2z] = [-(z - pz) / d1, (x - px) / d1, -(qz - z) / d2, (qx - x) / d2];
    const [mx, mz] = [n1x + n2x, n1z + n2z];
    const k = depth / Math.max(0.25, (mx * mx + mz * mz) / 2);
    out[i] = x + mx * k;
    out[i + 1] = z + mz * k;
  }
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    if ((ring[j] - ring[i]) * (out[j] - out[i]) + (ring[j + 1] - ring[i + 1]) * (out[j + 1] - out[i + 1]) <= 0) return null;
  }
  return areaOf(out) > 1 ? out : null;
}

// 高さが場所で決まる屋根を、平面図いっぱいに張る
function cap(out: Solid, rings: ArrayLike<number>[], height: (x: number, z: number) => number): void {
  const first = out.count;
  for (const ring of rings) for (let i = 0; i < ring.length; i += 2) out.vertex(ring[i], height(ring[i], ring[i + 1]), ring[i + 1]);
  const n = rings[0].length / 2;
  if (rings.length === 1 && (n === 3 || convex(rings[0]))) {
    for (let i = 1; i < n - 1; i++) out.triangle(first, first + i + 1, first + i);
    return;
  }
  const flat: number[] = [];
  const holes: number[] = [];
  for (const ring of rings) {
    if (flat.length) holes.push(flat.length / 2);
    for (let i = 0; i < ring.length; i++) flat.push(ring[i]);
  }
  // earcut の三角形の回り方は、入力の輪の向きによらず同じ
  const cut = Earcut.triangulate(flat, holes, 2);
  for (let i = 0; i < cut.length; i += 3) {
    const [a, b, c] = [cut[i], cut[i + 1], cut[i + 2]];
    const turn = (flat[2 * b] - flat[2 * a]) * (flat[2 * c + 1] - flat[2 * a + 1]) - (flat[2 * b + 1] - flat[2 * a + 1]) * (flat[2 * c] - flat[2 * a]);
    if (turn > 0) out.triangle(first + a, first + c, first + b);
    else out.triangle(first + a, first + b, first + c);
  }
}

// 輪と輪の間を、斜めの面でつなぐ
function slope(out: Solid, lower: Float32Array, y0: number, upper: Float32Array, y1: number): void {
  const n = lower.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const span = Math.hypot(lower[j] - lower[i], lower[j + 1] - lower[i + 1]);
    const a = out.vertex(lower[j], y0, lower[j + 1], 0, span);
    out.vertex(lower[i], y0, lower[i + 1], span, span);
    out.vertex(upper[i], y1, upper[i + 1], span, span);
    out.vertex(upper[j], y1, upper[j + 1], 0, span);
    out.triangle(a, a + 1, a + 2);
    out.triangle(a, a + 2, a + 3);
  }
}

export interface Raising {
  city: CityName;
  roofs: number[][]; // 屋根の色の一覧
  blocks: Blocks;    // となりの建物を調べる
  salt: number;
}

// となりの同じ高さ以上の建物に隠れて、外からは見えない壁か
function hidden(blocks: Blocks, self: number, ax: number, az: number, bx: number, bz: number, bottom: number, top: number): boolean {
  const { low, high } = blocks.data;
  const d = Math.hypot(bx - ax, bz - az);
  // 外側へ 0.4m。輪は左回りなので、外は進む向きの左
  const [ox, oz] = [((bz - az) / d) * 0.4, (-(bx - ax) / d) * 0.4];
  for (const t of [0.12, 0.5, 0.88]) {
    const [x, z] = [ax + (bx - ax) * t + ox, az + (bz - az) * t + oz];
    let covered = false;
    blocks.near(x, z, 0, (b) => {
      if (!covered && b !== self && high[b] >= top - 0.3 && low[b] <= bottom + 0.3 && blocks.inside(b, x, z)) covered = true;
    });
    if (!covered) return false;
  }
  return true;
}

// 建物の本体
export function raise(out: Solid, b: Building, index: number, ctx: Raising): void {
  const { kind, rings } = b;
  const own = b.group < 0 ? index : 65536 + b.group; // 1つの建物の部分どうしは、色と窓の並びをそろえる
  const seed = Math.floor(hash(own * 7919 + ctx.salt) * 1024);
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
    } else if (kind === STONE && simple && b.high > 9) {
      shape = MANSARD;
      rise = Math.min(4.6, b.high * 0.3);
    }
  }
  if (shape === FLAT || kind === CANOPY) rise = 0;
  rise = Math.min(rise, b.high - b.low);

  const bottom = b.low > 0 ? b.base + b.low : b.base - SKIRT;
  const top = b.base + b.high;
  const eaves = top - rise;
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
  for (const line of rings) {
    for (let i = 0; i < line.length; i += 2) {
      const j = (i + 2) % line.length;
      const [ax, az, bx, bz] = [line[i], line[i + 1], line[j], line[j + 1]];
      if (Math.hypot(bx - ax, bz - az) < 0.05) continue;
      if (hidden(ctx.blocks, index, ax, az, bx, bz, bottom, top)) continue;
      out.look = kind | (seed << 5);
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
      if (n === 4 && convex(ring)) hip(out, ring, eaves, top);
      else {
        const depth = Math.min(frame.short * 0.3, 4);
        const upper = inset(ring, depth) ?? inset(ring, depth * 0.45);
        if (upper) {
          slope(out, ring, eaves, upper, top);
          cap(out, [upper], () => top);
        } else cap(out, rings, () => eaves);
      }
      break;
    }
    case MANSARD: {
      // 急な下の面には屋根裏部屋の窓が並び、上の面はゆるく傾く
      const lower = inset(ring, 1.5) ?? inset(ring, 0.8);
      const upper = lower && (inset(lower, Math.min(frame.short * 0.22, 4)) ?? inset(lower, 1));
      const knee = eaves + rise * 0.74;
      out.look = SLATE | (seed << 5);
      if (lower) slope(out, ring, eaves, lower, knee);
      out.look = ZINC | (seed << 5);
      if (lower && upper) slope(out, lower, knee, upper, top);
      const [last, y] = lower ? upper ? [upper, top] : [lower, knee] : [ring, eaves];
      cap(out, [last], () => y);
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
    out.box(x, z, wide, deep, top - 0.1, out.top, turn);
  }
  // ニューヨークの古い建物の、木の給水塔
  if (ctx.city === 'newyork' && b.kind === MASONRY && b.high > 19 && b.high < 95 && luck(80) < 0.6) {
    const [x, z] = put((luck(81) - 0.5) * 0.5, (luck(82) - 0.5) * 0.5);
    if (clear(x, z, 4, 4)) tank(out, x, z, top + 2.6 + 2 * luck(83), 1.5 + 0.5 * luck(84));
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
