import { Earcut } from 'three/src/extras/Earcut.js';
import { Blocks, outlines } from './blocks';
import type { BlockData } from './blocks';
import { landAt } from './land';
import type { CityName } from './palette';
import { chimneys, furnish, raise } from './raise';
import { bridgeWork } from './ribbons';
import type { BridgeWork } from './ribbons';
import { GRAIN, QUAY, Solid } from './solid';
import type { SolidData } from './solid';
import { readBuildings, readPlots, readRibbons, readRoads, readTrees, sections } from './unpack';
import type { Building, Plot, Road, Trees } from './unpack';
import { bridgeTower } from './bridges';

// 1km 四方のデータから、描くための形を作る。裏の処理(city.worker.ts)で動かす。
// 平らな物の座標は GRAIN 単位で、区画の中心から測る

export const TILE = 1000;
export const BLOCK = 2000; // 高い建物をまとめる区画
export const MAPPED = 7000; // 街の中心から、すべての建物と道路のデータがある所まで(m)
export const TALL_STEPS = [28, 45, 70, 110, 170]; // 高い建物を、遠くで間引くときの高さの区切り(m)
export const BULK_STEPS = [700, 2500];            // ふつうの建物を、遠くで間引くときの体積の区切り(m³)

export const CROSSING = 11;
const PIER = 14;
const TERTIARY = 4;

export interface Fill { // 三角形で埋めた平らな形。頂点は x, z, 値, 0
  place: Int16Array;
  index: Uint32Array;
  split: number; // 索引のうち、先に描くもの(桟橋より前)の数
}

export interface TileParts {
  solid: SolidData;
  blocks: BlockData;
  plots: Fill;
  pools: Fill;
  roads: Int16Array; // 線分ごとに8個: 両端の x, z ┆ 幅(GRAIN 単位), 種類と端の印, 始点までの道のりと全長(0.1m単位)
  main: number;      // 線分のうち、先頭から何本までが幅の広い道か
  trees: Int16Array; // 木ごとに4個: x, 根もとの標高, z ┆ 大きさと乱数
}

export interface CityFacts {
  name: CityName;
  roofs: number[][];
  land: Float32Array[];
}

function transferables(parts: object): ArrayBuffer[] {
  return Object.values(parts).flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer as ArrayBuffer] : v && typeof v === 'object' ? transferables(v) : []));
}
export { transferables };

function area(ring: Float32Array): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return sum / 2;
}

function fill(plots: Plot[], centre: number, later: (value: number) => boolean): Fill {
  const place: number[] = [];
  const [first, second]: number[][] = [[], []];
  for (const { value, rings } of plots) {
    const base = place.length / 4;
    const flat: number[] = [];
    const holes: number[] = [];
    rings.forEach((ring, k) => {
      if (k) holes.push(flat.length / 2);
      flat.push(...ring);
    });
    for (let i = 0; i < flat.length; i += 2) place.push(Math.round((flat[i] - centre) / GRAIN), Math.round((flat[i + 1] - centre) / GRAIN), value, 0);
    const into = later(value) ? second : first;
    for (const i of Earcut.triangulate(flat, holes, 2)) into.push(base + i);
  }
  return { place: Int16Array.from(place), index: Uint32Array.from([...first, ...second]), split: first.length };
}

function strips(roads: Road[]): { data: Int16Array; main: number } {
  const out: number[] = [];
  let main = 0;
  for (const { code, width, gapped, line } of roads) {
    let total = 0;
    for (let i = 2; i < line.length; i += 2) total += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    let start = 0;
    for (let i = 2; i < line.length; i += 2) {
      const d = Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
      for (const v of [line[i - 2], line[i - 1], line[i], line[i + 1]]) out.push(Math.round((v - TILE / 2) / GRAIN));
      const ends = (gapped[0] ? 32 : 0) | (gapped[1] ? 64 : 0) | (i === 2 ? 128 : 0) | (i === line.length - 2 ? 256 : 0);
      out.push(Math.round(width / GRAIN), code | ends, Math.round(start * 10), Math.round(total * 10));
      start += d;
    }
    if (code <= TERTIARY) main = out.length / 8;
  }
  return { data: Int16Array.from(out), main };
}

// 道路と水面と建物を避けて、木を置く。地図に載っている木に、衛星写真で木に覆われている割合の分だけ足す
const SIDE = 500; // 2m おきの升目
function plant(trees: Trees, roads: Road[], pools: Plot[], blocks: Blocks, land: (x: number, z: number) => number, seed: number): Int16Array {
  const taken = new Uint8Array(SIDE * SIDE);
  const mark = (x: number, z: number) => {
    const [i, j] = [Math.floor(x / 2), Math.floor(z / 2)];
    if (i >= 0 && i < SIDE && j >= 0 && j < SIDE) taken[j * SIDE + i] = 1;
  };
  for (const { code, width, line } of roads) {
    if (code === CROSSING) continue;
    const reach = width / 2 + 0.6;
    for (let i = 2; i < line.length; i += 2) {
      const [ax, az, dx, dz] = [line[i - 2], line[i - 1], line[i] - line[i - 2], line[i + 1] - line[i - 1]];
      const d = Math.hypot(dx, dz);
      for (let s = 0; s <= d; s += 1.5) {
        for (let c = -reach; c <= reach; c += 1.5) mark(ax + (dx * s - dz * c) / d, az + (dz * s + dx * c) / d);
      }
    }
  }
  for (const { rings } of pools) {
    for (let j = 0; j < SIDE; j++) {
      const z = 2 * j + 1;
      const cuts: number[] = [];
      for (const ring of rings) {
        for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) {
          if (ring[i + 1] > z !== ring[k + 1] > z) cuts.push(ring[i] + ((z - ring[i + 1]) / (ring[k + 1] - ring[i + 1])) * (ring[k] - ring[i]));
        }
      }
      cuts.sort((a, b) => a - b);
      for (let c = 0; c + 1 < cuts.length; c += 2) for (let x = cuts[c]; x < cuts[c + 1]; x += 2) mark(x, z);
    }
  }

  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  const put = (x: number, z: number, size: number) => {
    out.push(Math.round((x - TILE / 2) / GRAIN), Math.round(land(x, z) / GRAIN), Math.round((z - TILE / 2) / GRAIN), Math.round(size * 100) | (Math.floor(rand() * 16) << 11));
  };
  const counts = new Uint8Array(50 * 50);
  for (let i = 0; i < trees.spots.length; i += 2) {
    const [x, z] = [trees.spots[i], trees.spots[i + 1]];
    counts[Math.min(49, Math.floor(z / 20)) * 50 + Math.min(49, Math.floor(x / 20))]++;
    put(x, z, 5.5 + 6 * rand());
  }
  for (let j = 0; j < 50; j++) {
    for (let i = 0; i < 50; i++) {
      const share = trees.shade[j * 50 + i] / 15;
      const want = share < 0.12 ? 0 : share * 8.5 - counts[j * 50 + i];
      for (let k = 0; k < want; k++) {
        if (k + 1 > want && rand() > want - k) break;
        for (let trial = 0; trial < 3; trial++) {
          const [x, z] = [20 * (i + rand()), 20 * (j + rand())];
          const cell = Math.floor(z / 2) * SIDE + Math.floor(x / 2);
          if (taken[cell] || blocks.roofAt(x, z) > -Infinity) continue;
          taken[cell] = 1;
          put(x, z, 6 + 8 * rand() * Math.min(1, share + 0.4));
          break;
        }
      }
    }
  }
  return Int16Array.from(out);
}

// 水ぎわの垂直な壁。地面は、描くときに水面の形に切り抜かれる
function quays(out: Solid, pools: Plot[], land: (x: number, z: number) => number, colour: number[]): void {
  out.look = QUAY;
  out.colour = colour;
  for (const { value, rings } of pools) {
    const level = value / 4;
    rings.forEach((ring, r) => {
      const inward = area(ring) > 0 === (r === 0); // 外側の輪なら、輪の順に進むと、上から見て右手が水
      for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) {
        const [ax, az, bx, bz] = inward ? [ring[k], ring[k + 1], ring[i], ring[i + 1]] : [ring[i], ring[i + 1], ring[k], ring[k + 1]];
        // 区画の境目で切られた辺には、壁を作らない
        if ((ax < 0.3 && bx < 0.3) || (az < 0.3 && bz < 0.3) || (ax > TILE - 0.3 && bx > TILE - 0.3) || (az > TILE - 0.3 && bz > TILE - 0.3)) continue;
        const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 15);
        for (let s = 0; s < steps; s++) {
          const at = (t: number): [number, number] => [ax + ((bx - ax) * t) / steps, az + ((bz - az) * t) / steps];
          const [p, q] = [at(s), at(s + 1)];
          const [hp, hq] = [Math.max(land(...p), level) + 0.35, Math.max(land(...q), level) + 0.35];
          out.base = level;
          out.top = Math.max(hp, hq);
          out.wall(...p, ...q, level - 1.5, hp, hq);
        }
      }
    });
  }
}

const QUAYS: Record<CityName, number[]> = { tokyo: [178, 176, 170], newyork: [160, 156, 150], paris: [206, 194, 170] };

export interface RawTile { // 区画の中にある物。座標は、区画の角から測る
  buildings: Building[];
  roads: Road[]; // 広い順
  plots: Plot[];
  pools: Plot[];
  trees: Trees;
}

export function readTile(bytes: Uint8Array, tx: number, tz: number, facts: CityFacts): RawTile {
  const [body, roads, plots, pools, trees] = sections(bytes, 5);
  const buildings = readBuildings(body).filter((b) => !bridgeTower(facts.name, tx * TILE + b.rings[0][0], tz * TILE + b.rings[0][1]));
  return { buildings, roads: readRoads(roads), plots: readPlots(plots), pools: readPlots(pools), trees: readTrees(trees) };
}

export function buildTile({ buildings, roads, plots, pools, trees }: RawTile, tx: number, tz: number, facts: CityFacts): TileParts {
  const [x0, z0] = [tx * TILE, tz * TILE];
  const land = (x: number, z: number) => landAt(facts.land, x0 + x, z0 + z);
  // 大きな建物から並べ、遠い区画では小さい物を省けるようにする
  const bulk = (b: Building) => Math.abs(area(b.rings[0])) * b.high;
  buildings.sort((a, b) => bulk(b) - bulk(a));
  const data = outlines(buildings, TILE);
  const blocks = new Blocks(data);
  const ctx = { city: facts.name, roofs: facts.roofs, blocks, stacks: [], salt: (tx * 73856093) ^ (tz * 19349663) };
  const solid = new Solid(TILE / 2, TILE / 2);
  quays(solid, pools, land, QUAYS[facts.name]);
  const ends = BULK_STEPS.map(() => solid.indices);
  buildings.forEach((b, i) => {
    raise(solid, b, i, ctx);
    BULK_STEPS.forEach((size, s) => { if (bulk(b) >= size) ends[s] = solid.indices; });
  });
  const main = solid.indices;
  buildings.forEach((b, i) => furnish(solid, b, i, ctx));
  chimneys(solid, ctx.stacks);
  const { data: strip, main: wide } = strips(roads);
  return {
    solid: solid.done(main, ends),
    blocks: data,
    plots: fill(plots, TILE / 2, (value) => value === PIER),
    pools: fill(pools, TILE / 2, () => false),
    roads: strip,
    main: wide,
    trees: plant(trees, roads, pools, blocks, land, ctx.salt),
  };
}

export interface TallBlock {
  x: number; // 区画の番号
  z: number;
  solid: SolidData;
  blocks: BlockData;
}

export interface TallParts extends BridgeWork { // 高い建物と、高架や橋
  blocks: TallBlock[];
}

export function buildTall(bytes: Uint8Array, corners: [number, number][], facts: CityFacts): TallParts {
  const parts = sections(bytes, corners.length + 1);
  const blocks = corners.map(([x, z], k) => {
    const buildings = readBuildings(parts[k]).filter((b) => !bridgeTower(facts.name, x * BLOCK + b.rings[0][0], z * BLOCK + b.rings[0][1]));
    const data = outlines(buildings, BLOCK);
    const ctx = { city: facts.name, roofs: facts.roofs, blocks: new Blocks(data), stacks: [], salt: (x * 83492791) ^ (z * 2971215073) };
    const solid = new Solid(BLOCK / 2, BLOCK / 2);
    const ends: number[] = TALL_STEPS.map(() => 0);
    // データは、建物全体の高さの順に並んでいる。区切りの高さを下回ったら、それより高い物だけの範囲が決まる
    buildings.forEach((b, i) => {
      raise(solid, b, i, ctx);
      TALL_STEPS.forEach((h, s) => { if (b.high >= h) ends[s] = solid.indices; });
    });
    ends[0] = solid.indices;
    const main = solid.indices;
    buildings.forEach((b, i) => furnish(solid, b, i, ctx));
    chimneys(solid, ctx.stacks);
    return { x, z, solid: solid.done(main, ends), blocks: data };
  });
  return { blocks, ...bridgeWork(readRibbons(parts[corners.length]), facts) };
}
