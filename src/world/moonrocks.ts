import { seededRandom } from './heightfield';
import type { Heightfield } from './heightfield';
import { fromPit, PIT } from './moonpit';

// 月面の岩の置き場所を決める。地形と同じく Web Worker で動くので、three.js や DOM に触れない。
// 岩は、若いクレーターの周りと急な斜面の下に集まる。根拠は docs/03_surface-objects.md

export interface Crater {
  x: number;
  z: number;
  r: number;
  fresh: number; // 0=古く風化して浅い, 1=新しく鋭い
  rays?: boolean;
}

export interface MoonRocks {
  boulders: Float32Array<ArrayBuffer>; // 直径2m以上の岩。x, z, 直径, 乱数 の4つ組
  tracks: Float32Array<ArrayBuffer>;   // 斜面を転がった跡の点。x, z, 転がった距離, 幅 の4つ組。距離0が1本の始まり
}

export const SMALLEST_BOULDER = 2;
// 直径 D 以上の個数は D の -2.75 乗に比例させる。4.5m以上の岩の平均が、全球地図の約6.5mに近くなる傾き
const SIZE_POWER = 2.75;
// 転がり落ちた岩の形。平たい岩は転がりにくいので、丸みのある形になる乱数だけを選んである
const ROUND = [0.9301, 0.0624, 0.5172, 0.2067, 0.2655, 0.4823, 0.651, 0.89];

// 岩は微小な隕石に砕かれて減っていく。縁の岩の半分が消えるまでに約6千万年、99%が消えるまでに約2億年
function survival(fresh: number): number {
  const age = 600 * (1 - fresh); // 百万年
  return 0.5 ** ((age / 60) ** 1.43);
}

export function scatterBoulders(
  f: Heightfield,
  craters: readonly Crater[],
  landmark: Crater,
  highland: Float32Array,
  rilleCenter: (z: number) => number,
): MoonRocks {
  const rand = seededRandom(2025);
  const { size, n, cell } = f;
  const mod = (v: number) => ((v % size) + size) % size;
  const boulders: number[] = [];
  const tracks: number[] = [];

  const slopeAt = (x: number, z: number): [number, number] =>
    [(f.at(x + 6, z) - f.at(x - 6, z)) / 12, (f.at(x, z + 6) - f.at(x, z - 6)) / 12];
  const highlandAt = (x: number, z: number) => highland[Math.floor(mod(z) / cell) * n + Math.floor(mod(x) / cell)];
  const nearPit = (x: number, z: number) => Math.hypot(...fromPit(x, z, size)) < PIT.funnel + 12;
  const put = (x: number, z: number, d: number, random = rand()) => {
    if (Math.hypot(...slopeAt(x, z)) > 0.62 || nearPit(x, z)) return; // 急な斜面にはとどまれない
    boulders.push(mod(x), mod(z), d, random);
  };
  const diameter = (max: number) =>
    SMALLEST_BOULDER / (1 - rand() * (1 - (SMALLEST_BOULDER / max) ** SIZE_POWER)) ** (1 / SIZE_POWER);
  // 大きな岩の一部は、寒暖の差や隕石の衝突で割れている
  const drop = (x: number, z: number, d: number) => {
    if (d < 8 || rand() > 0.35) return put(x, z, d);
    const a = rand() * Math.PI * 2;
    put(x - Math.cos(a) * d * 0.33, z - Math.sin(a) * d * 0.33, d * 0.66);
    put(x + Math.cos(a) * d * 0.36, z + Math.sin(a) * d * 0.36, d * 0.52);
    for (let i = 0; i < 9; i++) {
      const b = rand() * Math.PI * 2;
      const away = d * (0.6 + 0.7 * rand());
      put(x + Math.cos(b) * away, z + Math.sin(b) * away, 2 + rand() * 0.16 * d);
    }
  };

  // クレーターが掘り出した岩
  for (const c of craters) {
    const bedrock = 14 + 30 * highlandAt(c.x, c.z); // これより小さいクレーターは、積もった砂の下の岩盤まで届かない
    const left = survival(c.fresh);
    if (c.r < bedrock || left < 0.01) continue;
    const largest = Math.max(2.6, 0.29 * (2 * c.r) ** (2 / 3)); // 大きなクレーターほど大きな岩を飛ばす
    const lobes = Array.from({ length: 5 }, () => rand() * Math.PI * 2);
    const count = 0.032 * c.r * c.r * left * Math.min(1, c.r / bedrock - 0.6);
    for (let i = Math.floor(count + rand()); i > 0; i--) {
      // 縁に最も多く、離れるほど減る。飛び散った筋にも偏る
      const t = 1.0 - 0.5 * Math.log(1 - rand() * 0.98);
      const a = rand() < 0.45 ? lobes[Math.floor(rand() * 5)] + (rand() - 0.5) * 0.5 : rand() * Math.PI * 2;
      drop(c.x + Math.cos(a) * c.r * t, c.z + Math.sin(a) * c.r * t, diameter(largest * (1.15 - 0.2 * Math.min(t - 1, 2))));
    }
  }

  // 急な壁のふもとにたまった岩。崩れた筋の下に集まる
  for (const c of craters) {
    if (c.r < 60 || c.fresh < 0.35) continue;
    const foot = c.r > 200 ? 0.7 : 0.45; // 壁が終わって底になる所
    const falls = Array.from({ length: 6 + Math.floor(c.r / 30) }, () => ({ a: rand() * Math.PI * 2, wide: 0.03 + 0.1 * rand() }));
    for (let i = Math.floor(0.012 * c.r * c.r * c.fresh); i > 0; i--) {
      const fall = falls[Math.floor(rand() ** 1.6 * falls.length)];
      const a = rand() < 0.8 ? fall.a + (rand() + rand() - 1) * fall.wide * 2 : rand() * Math.PI * 2;
      const t = foot + 0.05 + 0.2 * (rand() ** 1.5 - 0.6 * rand());
      drop(c.x + Math.cos(a) * c.r * t, c.z + Math.sin(a) * c.r * t, diameter(12));
    }
  }
  // 谷の壁のふもとと縁
  for (let i = 0; i < 1500; i++) {
    const z = rand() * size;
    const side = rand() < 0.5 ? -1 : 1;
    const tilt = (rilleCenter(z + 4) - rilleCenter(z - 4)) / 8;
    const across = rand() < 0.7 ? 8 + 24 * rand() : 96 + 26 * rand() ** 2;
    drop(rilleCenter(z) + side * across * Math.sqrt(1 + tilt * tilt), z, diameter(11));
  }
  // どこにでもある、まばらな岩。暗い海のほうが多いが小ぶり
  for (let i = (size / 1000) ** 2 * 70; i > 0; i--) {
    const x = rand() * size;
    const z = rand() * size;
    const m = highlandAt(x, z);
    if (rand() < 1 - 0.5 * m) put(x, z, diameter(7 + 8 * m));
  }

  // 斜面を転がり落ちた岩と、砂に残った跡
  const STEP = 5;
  const roll = (x: number, z: number, d: number): boolean => {
    let [gx, gz] = slopeAt(x, z);
    let l = Math.hypot(gx, gz) || 1;
    let [vx, vz] = [-gx / l, -gz / l];
    let energy = 3;
    const path: number[] = [];
    for (let s = 0; s < 900; s += STEP) {
      if (nearPit(x, z)) return false;
      path.push(x, z, s, d * 0.85); // 跡の幅は岩の大きさとほぼ同じ
      [gx, gz] = slopeAt(x, z);
      vx -= 0.5 * gx;
      vz -= 0.5 * gz;
      l = Math.hypot(vx, vz);
      vx /= l;
      vz /= l;
      energy += f.at(x, z) - f.at(x + vx * STEP, z + vz * STEP) - 0.3 * STEP;
      if (energy < 0) break;
      x += vx * STEP;
      z += vz * STEP;
    }
    if (path.length < 16 * 4 || Math.hypot(...slopeAt(x, z)) > 0.5) return false;
    tracks.push(...path);
    boulders.push(mod(x), mod(z), d, ROUND[Math.floor(rand() * ROUND.length)]);
    return true;
  };
  // 転がった岩の多くは直径7〜10m
  const fallen = () => (rand() < 0.75 ? 7 + 3 * rand() : 4 + 11 * rand() ** 2);
  for (const c of craters) {
    if (c.r < 90 || c.fresh < 0.45) continue;
    let left = c === landmark ? 18 : 1 + Math.floor(3 * c.fresh);
    for (let tries = left * 5; tries > 0 && left > 0; tries--) {
      const a = rand() * Math.PI * 2;
      const t = c.r * (0.9 + 0.08 * rand());
      if (roll(c.x + Math.cos(a) * t, c.z + Math.sin(a) * t, fallen())) left--;
    }
  }

  // 大クレーターの縁に残る、家ほどの大きさの岩。アポロ16号がノースレイ・クレーターの縁で調べた岩に合わせ、
  // 高さ12m・差し渡し20×16mになる形を選んである
  boulders.push(mod(352), mod(116), 16, 0.51658, mod(339), mod(121), 8, 0.21);
  for (let i = 0; i < 14; i++) {
    const a = rand() * Math.PI * 2;
    put(350 + Math.cos(a) * (13 + 9 * rand()), 116 + Math.sin(a) * (13 + 9 * rand()), 2 + 1.6 * rand());
  }

  return { boulders: new Float32Array(boulders), tracks: new Float32Array(tracks) };
}
