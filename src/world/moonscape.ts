import { Heightfield, periodicNoise, seededRandom, sunlitFraction } from './heightfield';
import { PIT } from './moonpit';
import { scatterBoulders } from './moonrocks';
import type { Crater, MoonRocks, Ridge } from './moonrocks';

// 月面の地形データを作る。Web Worker で動かすので、ここでは three.js や DOM に触れない。

const SIZE = 8192; // 地形の周期。通常の高度で見える範囲より広く取り、同じ景色が同時に映らないようにする
const TEXELS = 2048;
// 約20°。低い太陽が長い影を引き、起伏が最もよく見える(アポロの着陸も同じ理由で朝の低い太陽を選んだ)
export const MOON_SUN_ELEVATION = 0.34;
// 勾配を8bitに詰めるときの上限。描画側のシェーダと共有する
export const MOON_SLOPE_RANGE = 1.5;

function sstep(edge0: number, edge1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 降下地点の正面に置く、中央丘のある大クレーター
const LANDMARK: Crater = { x: 780, z: -40, r: 430, fresh: 0.9 };
// 2024年の春にできた、直径222mのクレーター(マクゲッチン)。根拠は docs/03_surface-objects.md
export const NEWEST: Crater = { x: 1080, z: 1130, r: 111, fresh: 1 };
// 海の小さな尾根が集まっている所
export const RIDGES = { x: 1950, z: 1960 };

// 谷(蛇行する溝)の中心線。周期地形なので整数回の波だけで作る
function rilleCenter(z: number): number {
  const a = (2 * Math.PI * z) / SIZE;
  return -760 + 170 * Math.sin(2 * a + 0.6) + 105 * Math.sin(5 * a + 2.1) + 42 * Math.sin(12 * a) + 14 * Math.sin(29 * a + 1);
}

function stampCrater(f: Heightfield, albedo: Float32Array, warpX: Float32Array, warpZ: Float32Array, c: Crater): void {
  const { n, cell, data } = f;
  const mask = n - 1;
  const { r, fresh } = c;
  const peaked = c === LANDMARK; // 底が平らで中央丘がある。ほかはお椀形
  // できたばかりのときの、縁から底までの深さと直径の比。小さいものは、崩れやすい砂の層だけを掘るので浅い
  const share = peaked ? 0.08 : 0.12 + 0.05 * sstep(20, 130, r);
  const depth = 1.61 * r * share * (0.35 + 0.65 * fresh);
  const rim = depth * 0.24 * (0.4 + 0.6 * fresh);
  const flat = peaked ? 0.66 : 0;
  const big = r > 50;
  const level = peaked ? 0.85 : 0.35; // 元の起伏をどれだけ均してから掘るか
  const worn = (1 - fresh) ** 1.5;

  let ref = 0;
  if (big) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      ref += f.at(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r) / 12;
    }
  }

  const reach = r * (c.rays ? 6 : 2.3);
  const i0 = Math.floor((c.x - reach) / cell);
  const i1 = Math.ceil((c.x + reach) / cell);
  const j0 = Math.floor((c.z - reach) / cell);
  const j1 = Math.ceil((c.z + reach) / cell);
  for (let j = j0; j <= j1; j++) {
    const row = (j & mask) * n;
    for (let i = i0; i <= i1; i++) {
      const k = row + (i & mask);
      let dx = i * cell - c.x;
      let dz = j * cell - c.z;
      if (big) {
        // 縁が真円にならないよう、距離を測る前に座標をゆがめる
        dx += warpX[k] * r * 0.07;
        dz += warpZ[k] * r * 0.07;
      }
      const t = Math.sqrt(dx * dx + dz * dz) / r;

      if (c.rays && t > 1 && t < 6) {
        const a = Math.atan2(dz, dx);
        const streak = Math.max(0, Math.sin(a * 9 + 1.3) * 0.5 + Math.sin(a * 23 + 4) * 0.35 + Math.sin(a * 41) * 0.25);
        albedo[k] += 0.3 * streak * streak * (1 - sstep(1.2, 6, t));
      }
      if (t >= 2.3) continue;

      let p: number;
      if (t < 1) {
        const s = Math.max(0, (t - flat) / (1 - flat));
        p = -depth + (depth + rim) * s * s;
        if (peaked) p += depth * 0.62 * Math.exp(-(t * t) / 0.022) * (1 + 0.35 * warpX[k]);
      } else {
        const s = 1 - (t - 1) / 1.3;
        p = rim * s * s * s;
      }
      // 古いクレーターは縁が崩れ、なだらかな皿になる
      p += (-0.8 * depth * (1 - sstep(0, 1.3, t)) - p) * worn;
      if (big) data[k] += (ref - data[k]) * level * (1 - sstep(0.55, 1.35, t));
      data[k] += p;
      albedo[k] += fresh * fresh * 0.12 * Math.exp(-(t * t) / 1.8);
    }
  }
}

// 不規則なむら(およそ -1..1)。x, z の1単位が、いちばん大きなむら1つぶん
function createBlotches(seed: number): (x: number, z: number) => number {
  const rand = seededRandom(seed);
  const n = 128;
  const lattice = Float32Array.from({ length: n * n }, () => rand() * 2 - 1);
  const layer = (x: number, z: number) => {
    const [i, j] = [Math.floor(x), Math.floor(z)];
    const [u, v] = [sstep(0, 1, x - i), sstep(0, 1, z - j)];
    const at = (p: number, q: number) => lattice[(q & (n - 1)) * n + (p & (n - 1))];
    const near = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
    const far = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
    return near + (far - near) * v;
  };
  return (x, z) => 0.75 * layer(x, z) + 0.45 * layer(x * 2.3 + 17, z * 2.3 + 5) + 0.25 * layer(x * 5.1 + 41, z * 5.1 + 23);
}

// 真新しいクレーター。明るい岩くずが、中心から130〜360mまでをまだらに覆う。向きごとの違いも、探査機の画像に合わせてある
function stampNewest(f: Heightfield, albedo: Float32Array, warpX: Float32Array, warpZ: Float32Array): void {
  const { n, cell, data } = f;
  const mask = n - 1;
  const { x, z, r } = NEWEST;
  const [below, rim] = [35, 7.7]; // まわりの地面から底までと、縁の盛り上がり
  const blotches = createBlotches(222);
  let ref = 0;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    ref += f.at(x + Math.cos(a) * r * 1.6, z + Math.sin(a) * r * 1.6) / 12;
  }
  const reach = Math.ceil((r * 7) / cell);
  const [ci, cj] = [Math.round(x / cell), Math.round(z / cell)];
  for (let j = cj - reach; j <= cj + reach; j++) {
    for (let i = ci - reach; i <= ci + reach; i++) {
      const k = (j & mask) * n + (i & mask);
      const dx = i * cell - x + warpX[k] * 5;
      const dz = j * cell - z + warpZ[k] * 5;
      const t = Math.hypot(dx, dz) / r;
      const a = Math.atan2(dz, dx); // 0=東, π/2=南
      const toward = (to: number, wide: number) => Math.exp(-(((a - to) / wide) ** 2));
      const lumps = blotches(dx / 34, dz / 34);
      const splash = blotches(a * 7 + 60, Math.sqrt(t) * 2.2); // 外へ流れる向きに伸びたむら
      data[k] += (ref - data[k]) * 0.8 * (1 - sstep(0.9, 1.9, t));
      if (t < 1) data[k] += (below + rim) * t ** 1.6 - below + 2.4 * lumps * (1 - sstep(0.35, 0.75, t));
      else data[k] += rim * Math.max(0, 1 - (t - 1) / 1.8) ** 3 * (1 + 0.25 * splash);
      data[k] += 5 * Math.exp(-(((dx - 94) / 8) ** 2) - (dz / 15) ** 2); // 東の壁を滑り落ちかけた、差し渡し32mの塊

      const lobe = 0.55 * Math.sin(a * 3 + 1) + 0.3 * Math.sin(a * 5 + 2.2);
      const edge = 2.3 + 0.6 * lobe + 0.5 * splash;
      const streak = sstep(0.15, 0.9, splash + 0.35 * lobe) * (1 - sstep(edge, 6.5, t));
      const cover = Math.max(1 - sstep(edge - 0.3, edge + 0.4, t), 0.55 * streak);
      const tone = 0.62 + 0.12 * lumps + 0.12 * splash
        + 0.16 * (toward(-1.72, 0.2) + toward(-0.93, 0.2) + toward(1.95, 0.25)) // 特に明るい所
        - 0.2 * toward(-1.33, 0.14)                                             // 北へ伸びる、細く暗い舌
        - 0.14 * toward(0.97, 0.45) * (1 - sstep(1.4, 2.2, t));                 // 南南東の縁のすぐ外
      const dark = 1 - sstep(0.3, 0.62, t + 0.22 * lumps); // 底には、溶けて固まった暗い岩が混じる
      albedo[k] += (tone + (0.28 - tone) * dark - albedo[k]) * cover;
    }
  }
}

// 海の小さな尾根。月が冷えて縮み、ここ数億年のうちに表面が押し上げられた。長さ1kmほどのものが何本も並ぶ
function raiseRidges(f: Heightfield): Ridge[] {
  const { n, cell, data } = f;
  const mask = n - 1;
  const rand = seededRandom(2026);
  const turn = -0.42; // 群れの向き
  return Array.from({ length: 8 }, (_, i) => {
    const s = (rand() - 0.5) * 900;
    const u = (i - 3.5) * 170 + (rand() - 0.5) * 70;
    const height = 7 + 7 * rand();
    const ridge = {
      x: RIDGES.x + Math.cos(turn) * s - Math.sin(turn) * u,
      z: RIDGES.z + Math.sin(turn) * s + Math.cos(turn) * u,
      angle: turn + (rand() - 0.5) * 0.3,
      half: 380 + 340 * rand(),
      wide: 28 + 2.2 * height,
      height,
    };
    const [c, d] = [Math.cos(ridge.angle), Math.sin(ridge.angle)];
    const phase = rand() * 6.28;
    const reach = Math.ceil((ridge.half + 60) / cell);
    const [ci, cj] = [Math.round(ridge.x / cell), Math.round(ridge.z / cell)];
    for (let q = cj - reach; q <= cj + reach; q++) {
      for (let p = ci - reach; p <= ci + reach; p++) {
        const [dx, dz] = [p * cell - ridge.x, q * cell - ridge.z];
        const along = dx * c + dz * d;
        const end = 1 - (along / ridge.half) ** 2;
        if (end <= 0) continue;
        const bend = 14 * Math.sin(along * 0.011 + phase) + 5 * Math.sin(along * 0.031 + phase * 3);
        const across = (dz * c - dx * d - bend) / (ridge.wide * (0.55 + 0.45 * end));
        if (Math.abs(across) >= 1) continue;
        data[(q & mask) * n + (p & mask)] += height * (1 - across * across) ** 2 * end * (0.85 + 0.15 * Math.sin(along * 0.023 + phase * 5));
      }
    }
    return ridge;
  });
}

// 縦孔のまわりの、すり鉢状の部分だけを地形に彫る。その底から垂直に落ちる穴は、描画の側が別の形で受け持つ
function carvePit(f: Heightfield): void {
  const { n, cell, data } = f;
  const mask = n - 1;
  const { x, z, radius, funnel, lip } = PIT;
  const floor = f.at(x, z) - lip;
  const ledge = radius + 9; // 穴の縁は、粗い段の格子でも形が崩れないよう平らにしておく
  const reach = Math.ceil((funnel + 8) / cell);
  for (let j = Math.floor(z / cell) - reach; j <= Math.ceil(z / cell) + reach; j++) {
    for (let i = Math.floor(x / cell) - reach; i <= Math.ceil(x / cell) + reach; i++) {
      const k = (j & mask) * n + (i & mask);
      const d = Math.hypot(i * cell - x, j * cell - z);
      const t = Math.min(1, Math.max(0, (d - ledge) / (funnel - ledge)));
      data[k] = Math.min(data[k], floor + (data[k] - floor) * t ** 0.8);
    }
  }
}

export interface MoonTerrain extends MoonRocks {
  n: number;
  size: number;
  height: Float32Array<ArrayBuffer>;
  texels: Uint8Array<ArrayBuffer>; // RG=勾配(dx, dz), B=日照率, A=反射率
  pits: Uint8Array<ArrayBuffer>; // 小クレーターの画像。正方形の RGBA。RG=傾き(±1), B=明るさの増減(±0.1)
}

// 8bitに丸めると、低い太陽の下では平地に明暗の段差が出る。丸める前に1段分のむらを混ぜて散らす
function pack(f: Heightfield, albedo: Float32Array, rand: () => number): Uint8Array<ArrayBuffer> {
  const { n, cell, data } = f;
  const mask = n - 1;
  const sunlit = sunlitFraction(f, Math.tan(MOON_SUN_ELEVATION), 3);
  const out = new Uint8ClampedArray(n * n * 4);
  const k = 127.5 / MOON_SLOPE_RANGE / (2 * cell);
  for (let j = 0; j < n; j++) {
    const row = j * n;
    const up = ((j + 1) & mask) * n;
    const down = ((j - 1) & mask) * n;
    for (let i = 0; i < n; i++) {
      const o = (row + i) * 4;
      const dither = rand() - 0.5;
      out[o] = 127.5 + (data[row + ((i + 1) & mask)] - data[row + ((i - 1) & mask)]) * k + dither;
      out[o + 1] = 127.5 + (data[up + i] - data[down + i]) * k - dither;
      out[o + 2] = sunlit[row + i] * 255;
      out[o + 3] = albedo[row + i] * 255 + dither;
    }
  }
  return new Uint8Array(out.buffer);
}

// 地形の格子(4m)より細かい小クレーター。画素ごとに計算すると重いので、端と端がつながる1枚の画像に焼いておく
function bakePits(): Uint8Array<ArrayBuffer> {
  const n = 1024;
  const cells = 16; // 1ますに1つずつ
  const cell = n / cells;
  const rand = seededRandom(99);
  const sum = new Float32Array(n * n * 3);
  for (let k = 0; k < cells * cells; k++) {
    const cx = ((k % cells) + 0.1 + 0.8 * rand()) * cell;
    const cz = (Math.floor(k / cells) + 0.1 + 0.8 * rand()) * cell;
    const radius = (0.05 + 0.3 * rand() ** 3) * cell;
    const age = rand(); // 0=新しく鋭い, 1=崩れて浅い
    const worn = sstep(0, 0.6, age);
    const reach = 1.7 * radius;
    for (let j = Math.floor(cz - reach); j <= cz + reach; j++) {
      for (let i = Math.floor(cx - reach); i <= cx + reach; i++) {
        const [dx, dz] = [i + 0.5 - cx, j + 0.5 - cz];
        const away = Math.hypot(dx, dz);
        const t = away / radius;
        if (t >= 1.7) continue;
        const s = (1.7 - t) / 0.7;
        const sharp = t < 1 ? 0.62 * t : -0.26 * s * s;
        const soft = 0.34 * Math.sin(Math.min(t * 0.6, 1) * Math.PI);
        const slope = (sharp + (soft - sharp) * worn) / (away + 1e-4);
        const o = ((j & (n - 1)) * n + (i & (n - 1))) * 3;
        sum[o] += dx * slope;
        sum[o + 1] += dz * slope;
        sum[o + 2] += (1 - age) * (t < 1 ? -0.3 : 0.5 * s);
      }
    }
  }
  const texels = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    for (let c = 0; c < 3; c++) texels[k * 4 + c] = Math.min(255, Math.max(0, sum[k * 3 + c] * 127.5 + 128));
  }
  return texels;
}

export function buildMoonTerrain(): MoonTerrain {
  const rand = seededRandom(1969);
  const n = TEXELS;
  const f = new Heightfield(n, SIZE);
  const h = f.data;
  const albedo = new Float32Array(n * n);
  const highland = new Float32Array(n * n); // 0=海(暗く平坦), 1=高地(明るく険しい)
  const a = new Float32Array(n * n);
  const b = new Float32Array(n * n);

  periodicNoise(n, 3, rand, a);
  periodicNoise(n, 7, rand, b);
  for (let i = 0; i < h.length; i++) highland[i] = sstep(-0.35, 0.55, a[i] + 0.45 * b[i]);

  // 山塊: ノイズの0近辺を丸く盛り上げて連なりにする(月の山は水や氷に削られておらず、稜線が丸い)
  periodicNoise(n, 9, rand, a);
  periodicNoise(n, 19, rand, b);
  for (let i = 0; i < h.length; i++) {
    const m = highland[i];
    const v = (a[i] + 0.5 * b[i]) / 0.42;
    h[i] = 24 * a[i] + m * m * (165 * Math.exp(-v * v) + 34 * b[i]);
    albedo[i] = 0.3 + 0.24 * m;
  }
  // 細かな起伏。高地ほど荒い
  for (const [cells, sea, land] of [[37, 4, 19], [83, 1.6, 7], [181, 0.7, 2.2]] as const) {
    periodicNoise(n, cells, rand, a);
    for (let i = 0; i < h.length; i++) h[i] += a[i] * (sea + (land - sea) * highland[i]);
  }

  periodicNoise(n, 47, rand, a);
  periodicNoise(n, 53, rand, b);
  const craters: Crater[] = [LANDMARK];
  const nearLandmark = (x: number, z: number, r: number): boolean => {
    const wrap = (d: number) => d - SIZE * Math.round(d / SIZE);
    return Math.hypot(wrap(x - LANDMARK.x), wrap(z - LANDMARK.z)) < LANDMARK.r * 1.15 + r;
  };
  const scatter = (count: number, rMin: number, rMax: number) => {
    const k = 1 - (rMin / rMax) ** 2;
    for (let i = 0; i < count; i++) {
      const x = rand() * SIZE;
      const z = rand() * SIZE;
      // 個数は半径の2乗に反比例(おおよそ実際のクレーターのサイズ分布)
      const r = rMin / Math.sqrt(1 - rand() * k);
      const fresh = 0.12 + 0.88 * rand() ** 1.8;
      const keep = rand();
      const m = highland[(Math.floor(z / f.cell) % n) * n + (Math.floor(x / f.cell) % n)];
      if (keep > 0.4 + 0.6 * m) continue;
      if (r > 45 && nearLandmark(x, z, r)) continue;
      craters.push({ x, z, r, fresh, rays: r > 70 && r < 120 && fresh > 0.9 });
    }
  };
  scatter(150, 75, 300);
  scatter(9000, 9, 75);
  craters.sort((p, q) => q.r - p.r); // 小さい(新しい)ものほど後から上書きする

  let next = 0;
  while (next < craters.length && craters[next].r > 75) stampCrater(f, albedo, a, b, craters[next++]);
  for (let j = 0; j < n; j++) {
    const z = j * f.cell;
    const xc = rilleCenter(z);
    const slope = (rilleCenter(z + 4) - rilleCenter(z - 4)) / 8;
    const width = 92 * Math.sqrt(1 + slope * slope); // 斜めに横切る分だけ広げ、幅を一定に見せる
    for (let i = Math.floor((xc - width) / f.cell); i <= Math.ceil((xc + width) / f.cell); i++) {
      const k = j * n + (i & (n - 1));
      const t = Math.abs(i * f.cell - xc) / width + 0.07 * a[k];
      h[k] -= 84 * (1 - sstep(0.22, 1, t));
    }
  }
  while (next < craters.length) stampCrater(f, albedo, a, b, craters[next++]);
  const ridges = raiseRidges(f);
  stampNewest(f, albedo, a, b);
  craters.push(NEWEST);
  carvePit(f);

  return {
    n,
    size: SIZE,
    height: h,
    texels: pack(f, albedo, rand),
    pits: bakePits(),
    ...scatterBoulders(f, craters, { landmark: LANDMARK, newest: NEWEST }, ridges, highland, rilleCenter),
  };
}
