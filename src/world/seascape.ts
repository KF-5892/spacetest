import { Heightfield, periodicNoise, seededRandom } from './heightfield';

// 地球の海の地形データを作る。Web Worker で動かすので、ここでは three.js や DOM に触れない。
// 海面の高さを0とし、火山島・サンゴ礁・深い海底を1枚の高さ場にまとめる。根拠は docs/03_surface-objects.md

export const SEA_SIZE = 8192; // 地形の周期。遠くは霞に溶けるので、同じ景色が同時に見えることはない
const TEXELS = 2048;
// 勾配を8bitに詰めるときの上限。描画側のシェーダと共有する
export const SEA_SLOPE_RANGE = 3;

export const BASIN = -820;                         // 深い海底。熱水噴出孔のある東青ヶ島カルデラの底に合わせた
export const VENTS = { x: -500, y: -751, z: 300 }; // いちばん高い熱水噴出孔の根元。降下地点の真下
export const ISLAND = { x: 2800, z: 1250 };        // 火山島の中心。大きさと形は2020年の噴火の後の西之島に合わせた
export const REEF_PASSES = [2.5, 5.3]; // 環礁の切れ目(外の海へ通じる水路)の向き
export const REEF = { x: 1200, z: -1000, a: 760, b: 520, turn: 0.35 }; // 環礁。縁の楕円の半径と向き
// 1つの群体としては世界最大級のサンゴの中心と、その下の砂地の高さ。大きさはソロモン諸島で見つかった群体に合わせた
export const COLONY = { x: 529, y: -12.5, z: -760, a: 17, b: 16, tall: 5.5 };

function sstep(edge0: number, edge1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 折れ線を1mきざみの表にしておく。points は (位置, 高さ) を位置の順に並べたもの
function createProfile(points: readonly (readonly [number, number])[]): (v: number) => number {
  const first = points[0][0];
  const table = new Float32Array(points[points.length - 1][0] - first + 2);
  let i = 1;
  for (let k = 0; k < table.length; k++) {
    while (i < points.length - 1 && first + k > points[i][0]) i++;
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    table[k] = y0 + (y1 - y0) * Math.min(1, (first + k - x0) / (x1 - x0));
  }
  return (v) => {
    const u = Math.min(table.length - 2, Math.max(0, v - first));
    const k = Math.floor(u);
    return table[k] + (table[k + 1] - table[k]) * (u - k);
  };
}

// 斜面の断面。すそは海底の起伏の下にもぐるまで、同じ傾きで伸ばしてある。
// 環礁の断面。位置は縁(波の砕ける所)から外へ測った距離。
// 深さ28mまでは10°前後で、その先で急に落ちる。縁から深さ500mまでの平均は28°ほど(モーレア島の測量に合わせた)
const reefProfile = createProfile([
  [-330, -8], [-230, -6.5], [-170, -2.2], [-120, -1.5], [-14, -1.1], [0, -0.6],
  [12, -2.5], [70, -11], [165, -28], [185, -40], [270, -130], [950, -500], [1500, BASIN], [1780, BASIN - 160],
]);

// 火山島の、海の中の断面。位置は海岸から外へ測った距離。棚の先は23°ほどで深みへ落ちる(アナタハン島の測量に合わせた)
const shelfProfile = createProfile([[0, 0], [60, -6], [330, -32], [420, -60], [1150, -370], [2150, BASIN], [2510, BASIN - 160]]);

export interface SeaTerrain {
  n: number;
  size: number;
  height: Float32Array<ArrayBuffer>;
  texels: Uint8Array<ArrayBuffer>;  // RG=勾配(dx, dz), B=岩やサンゴに覆われた割合(残りは砂), A=黒い火山の岩や砂の割合
  chart: Uint8Array<ArrayBuffer>;   // 海面の様子。一辺は n の半分。R=磯波の強さ, G=火山の成分で変色した海水, B=深さ(CHART_DEPTH に対する割合の平方根), A=波の高さの割合
  ripples: Uint8Array<ArrayBuffer>; // 水の模様。RG=水面の傾き(±RIPPLE_SLOPE), B=底に落ちる光の網目(1が平均の4倍), A=泡のむら
  carpet: Uint8Array<ArrayBuffer>;  // 丸い塊が敷きつめられた模様。サンゴの群体と枕状溶岩に使う。RG=傾き(±CARPET_SLOPE), B=高さ(隣の塊との境目で0), A=塊ごとの乱数
}

// 同じ地形が繰り返すうち、at のいちばん近くにある home の位置
export function nearestCopy<T extends { x: number; z: number }>(home: T, at: { x: number; z: number }): { x: number; z: number } {
  return {
    x: home.x + SEA_SIZE * Math.round((at.x - home.x) / SEA_SIZE),
    z: home.z + SEA_SIZE * Math.round((at.z - home.z) / SEA_SIZE),
  };
}

// 地点の、岩やサンゴに覆われた割合を調べる関数を作る。火山の岩が多い所は0とみなす
export function coverOf({ texels, n, size }: SeaTerrain): (x: number, z: number) => number {
  const at = (v: number) => Math.round((v / size) * n) & (n - 1);
  return (x, z) => {
    const k = (at(z) * n + at(x)) * 4;
    return texels[k + 3] > 90 ? 0 : texels[k + 2] / 255;
  };
}

export const CHART_DEPTH = 60;
export const RIPPLE_SLOPE = 0.5;
export const CARPET_SLOPE = 2;

export function buildSeaTerrain(): SeaTerrain {
  const rand = seededRandom(1973);
  const n = TEXELS;
  const f = new Heightfield(n, SEA_SIZE);
  const h = f.data;
  const cell = f.cell;
  const wrap = (d: number) => d - SEA_SIZE * Math.round(d / SEA_SIZE);
  const noise = (cells: number) => {
    const out = new Float32Array(n * n);
    periodicNoise(n, cells, rand, out);
    return out;
  };
  const broad = noise(5);
  const hills = noise(17);
  const mid = noise(61);
  const small = noise(190);
  const rough = noise(560);

  // 島から海へ流れた溶岩。根元から先へ向かう向き・幅・長さ・厚み
  const flows = Array.from({ length: 34 }, () => ({
    angle: rand() * Math.PI * 2,
    sway: 0.05 + 0.13 * rand(),
    phase: rand() * 6.28,
    wide: 55 + 85 * rand(),
    length: 1020 + 400 * rand() ** 1.6,
    thick: 7 + 9 * rand(),
  }));
  // 礁湖の中の、サンゴの小山
  const heads = Array.from({ length: 70 }, () => {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 0.62;
    return { u: Math.cos(a) * r * REEF.a, v: Math.sin(a) * r * REEF.b, radius: 7 + 22 * rand() ** 2 };
  });
  const reefCos = Math.cos(REEF.turn);
  const reefSin = Math.sin(REEF.turn);

  // 島の陸地の高さ。中心からの距離 r と向き a で決める。0以下なら海。coast は海岸線までの距離
  const landAt = (k: number, r: number, a: number, coast: number): number => {
    let land = 34 * (1 - r / coast);
    land += (1.1 * small[k] + 0.9 * rough[k]) * sstep(0, 5, land);
    if (r > 500) {
      for (const flow of flows) {
        const turn = a - flow.angle - flow.sway * Math.sin(r / 260 + flow.phase) - 0.04 * mid[k];
        const s = (Math.abs(turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))) * r) / (flow.wide * (0.3 + 0.75 * (r / 1200))) + 0.12 * small[k];
        if (s > 1.15) continue;
        // 両脇に土手を残し、丸い先端で厚くなって終わる
        const left = flow.length - 150 * s * s - r + 26 * mid[k];
        if (left < 0) continue;
        const edge = (s - 0.84) / 0.16;
        const body = (0.78 + 0.26 * Math.exp(-edge * edge)) * (1 - sstep(0.92, 1.15, s)) * sstep(0, 26, left);
        land = Math.max(land, Math.max(land, -3) * 0.4 + flow.thick * body + 34 * Math.max(0, 1 - r / 1250) * body);
      }
    }
    // 中央の火砕丘と、噴火で広がった火口(直径570m, 底は標高50m)。雨で削れた溝が放射状に走る
    if (r < 720) {
      const rim = 250 + 9 * hills[k] + 4 * mid[k];
      const gully = 2.4 * Math.sin(a * 31 + 3 * mid[k]) + 1.5 * Math.sin(a * 53 + 2 * hills[k]);
      const outside = rim - Math.max(0, r - 285) * 0.6 + gully * sstep(295, 420, r);
      const inside = 50 + 200 * sstep(70, 300, r) ** 0.8 + 2 * mid[k];
      land = Math.max(land, Math.min(outside, inside));
    }
    return land > 0 ? land + 3.2 * sstep(0.2, 2.2, land) * sstep(-0.4, 0.3, mid[k]) : land; // 所々に、波が削った低い崖
  };

  const texels = new Uint8Array(n * n * 4);
  const chart = new Uint8ClampedArray(n * n); // (n/2)² × 4成分

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = i * cell;
      const z = j * cell;

      // 深い海底: 泥の積もった、なだらかな起伏
      let y = BASIN + 60 * broad[k] + 24 * hills[k] + 4 * mid[k] + 0.5 * small[k];
      let hard = sstep(0.5, 1.1, hills[k] + 0.6 * mid[k]) * 0.7; // 岩やサンゴに覆われた割合
      let dark = 0.25; // 黒い火山の岩や砂の割合
      let surf = 0;
      let tint = 0;
      let open = 1;    // 波の高さの割合。礁の内側では低くなる

      // ---- 火山島 ----
      const ix = wrap(x - ISLAND.x) + 26 * mid[k];
      const iz = wrap(z - ISLAND.z) + 26 * hills[k];
      const r = Math.sqrt(ix * ix + iz * iz);
      if (r < 3760) {
        const a = Math.atan2(iz, ix);
        const coast = 1140 + 75 * hills[k] + 14 * small[k];
        const out = r - coast; // 溶岩の先端はこれより沖へ張り出す
        const isle = r < 1480 ? landAt(k, r, a, coast) : -1;
        let rise = isle;
        if (isle <= 0) {
          rise = shelfProfile(out) - 0.6 + 1.2 * mid[k] * sstep(0, 80, out) + 0.4 * small[k];
          if (out > 330) rise += 13 * (Math.sin(a * 23 + 2 * hills[k]) + 0.6 * Math.sin(a * 41 + 1)) * sstep(330, 900, out) * (1 - sstep(1500, 2150, out));
        }
        const merged = join(y, rise);
        if (rise > y) {
          dark = 1 - 0.55 * sstep(900, 2100, out);
          hard = isle > 0 ? 1 : sstep(-0.1, 0.7, mid[k] + 0.6 * small[k]) * (0.35 + 0.65 * sstep(300, 500, out));
        }
        y = merged;
        if (out < 900) tint = (1 - sstep(-40, 520, out + 170 * mid[k] + 120 * hills[k])) * (0.55 + 0.45 * sstep(-0.3, 0.6, Math.sin(a * 2 + 0.6) + 0.5 * hills[k]));
        open = 0.35 + 0.65 * sstep(0, 180, out);
        if (y < 0.5) surf = 0.8 * sstep(-5, -1.5, y); // 島の岸でも波が砕ける
      }

      // ---- 環礁 ----
      const rx = wrap(x - REEF.x) + 30 * mid[k] + 60 * hills[k];
      const rz = wrap(z - REEF.z) + 30 * small[k] + 60 * mid[k];
      const u = rx * reefCos + rz * reefSin;
      const v = -rx * reefSin + rz * reefCos;
      const [ua, vb] = [u / REEF.a, v / REEF.b];
      const q = Math.sqrt(ua * ua + vb * vb);
      const out = q > 0.05 ? (q * (q - 1)) / Math.sqrt((ua / REEF.a) ** 2 + (vb / REEF.b) ** 2) : -REEF.b; // 楕円の縁からの、おおよその距離
      if (out < 1780) {
        const a = Math.atan2(vb, ua);
        let floor = reefProfile(out);
        let coral = 0;
        if (out >= 140) {
          floor += (5 * small[k] + 2 * rough[k]) * sstep(140, 220, out) + 9 * Math.sin(a * 37 + 2 * hills[k]) * sstep(200, 420, out);
          coral = 0.95 - 0.5 * sstep(260, 700, out);
        } else if (out > -10) {
          // 波の当たる斜面には、海へ向かって張り出すサンゴの尾根と、砂のたまる溝が、約26mおきに並ぶ
          const groove = sstep(0.35, 0.95, Math.sin(a * 150 + 1.5 * hills[k] + 0.8 * mid[k])) * sstep(4, 22, out) * (1 - sstep(70, 118, out));
          floor += (0.8 - 2.8 * groove) * sstep(2, 20, out) + 0.4 * rough[k];
          coral = (0.95 - 0.9 * groove) * sstep(-10, 6, out);
        } else if (out > -190) {
          floor += 0.35 * small[k] + 0.25 * rough[k];
          coral = 0.6 * sstep(-0.1, 0.5, small[k] + 0.5 * rough[k]) * sstep(-190, -140, out);
        } else {
          floor += 1.2 * mid[k] + 0.3 * small[k];
          for (const head of heads) {
            const [du, dv] = [u - head.u, v - head.v];
            const away = Math.sqrt(du * du + dv * dv) / head.radius;
            if (away > 1.6) continue;
            const lift = 1 - sstep(0.55, 1.5, away + 0.12 * rough[k]);
            floor += (-1.6 - floor) * lift;
            coral = Math.max(coral, sstep(0.25, 0.6, lift));
          }
        }
        if (out > -330 && out < 150) {
          // 外の海へ通じる水路
          for (const at of REEF_PASSES) {
            const turn = a - at;
            const across = (Math.abs(turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))) * Math.sqrt(u * u + v * v)) / 46;
            const cut = (1 - sstep(0.55, 1.1, across + 0.1 * small[k])) * sstep(-330, -220, out) * (1 - sstep(80, 150, out));
            floor += Math.min(0, -14 - floor) * cut;
            coral *= 1 - 0.85 * cut;
            surf = -cut;
          }
          // 風下の礁の上に、砕けたサンゴや有孔虫の殻が積もった砂の島
          const [du, dv] = [(u + 0.8 * REEF.a) / 62, (v - 40) / 150];
          const cay = 5.2 * Math.exp(-((du * du + dv * dv) ** 1.5));
          floor += cay;
          coral *= 1 - Math.min(1, cay);
        }
        if (floor > y) {
          hard = coral;
          dark = 0.3 * sstep(300, 1100, out);
        }
        y = join(y, floor);
        // 風上(+x の側)の縁ほど、強く波が砕ける
        const exposed = 0.35 + 0.65 * sstep(-0.6, 0.5, Math.cos(a + REEF.turn));
        surf = Math.max(0, surf + exposed * sstep(-75, -12, out) * (1 - sstep(8, 34, out)));
        open = Math.min(open, 0.1 + 0.9 * sstep(-30, 40, out));
      }

      h[k] = y;
      texels[k * 4 + 2] = hard * 255;
      texels[k * 4 + 3] = dark * 255;
      if (((i | j) & 1) === 0) {
        const o = (j / 2) * n * 2 + i * 2;
        chart[o] = surf * 255;
        chart[o + 1] = tint * 255;
        chart[o + 2] = Math.sqrt(Math.min(1, Math.max(0, -y / CHART_DEPTH))) * 255;
        chart[o + 3] = open * 255;
      }
    }
  }
  // center から reach までの範囲だけを直す
  const around = (center: { x: number; z: number }, reach: number, edit: (k: number, away: number) => void) => {
    for (let j = Math.floor((center.z - reach) / cell); j <= (center.z + reach) / cell; j++) {
      for (let i = Math.floor((center.x - reach) / cell); i <= (center.x + reach) / cell; i++) {
        edit((j & (n - 1)) * n + (i & (n - 1)), Math.hypot(i * cell - center.x, j * cell - center.z));
      }
    }
  };
  // 熱水噴出孔のある、溶岩の小さな高まり
  around(VENTS, 280, (k, away) => {
    const t = 1 - sstep(60, 270, away + 40 * mid[k]);
    h[k] += (VENTS.y - h[k]) * t + t * sstep(5, 26, away) * (5 * small[k] + 2.4 * rough[k]);
    texels[k * 4 + 2] = Math.max(texels[k * 4 + 2], 255 * t);
    texels[k * 4 + 3] = Math.max(texels[k * 4 + 3], 242 * t);
  });
  // 巨大な群体が載る、斜面の途中の平らな砂地
  around(COLONY, 50, (k, away) => {
    const t = 1 - sstep(20, 48, away);
    h[k] += (COLONY.y - h[k]) * t;
    texels[k * 4 + 2] *= 1 - t;
  });

  packSlope(f, texels, rand);
  return { n, size: SEA_SIZE, height: h, texels, chart: new Uint8Array(chart.buffer), ripples: bakeRipples(), carpet: bakeCarpet() };
}

// 深い所の斜面どうしは、折れ目をつけずになめらかにつなぐ
function join(a: number, b: number): number {
  const soft = 70 * sstep(-120, -300, Math.max(a, b));
  const near = soft - Math.abs(a - b);
  return Math.max(a, b) + (near > 0 ? (near * near) / (4 * soft) : 0);
}

// 勾配を8bitに詰める。丸めると、なだらかな所で明暗の段差が出るので、丸める前に1段分のむらを混ぜて散らす
function packSlope(f: Heightfield, texels: Uint8Array, rand: () => number): void {
  const { n, cell, data } = f;
  const mask = n - 1;
  const k = 127.5 / SEA_SLOPE_RANGE / (2 * cell);
  const pack = (rise: number, dither: number) => Math.min(255, Math.max(0, 128 + rise * k + dither));
  for (let j = 0; j < n; j++) {
    const row = j * n;
    const up = ((j + 1) & mask) * n;
    const down = ((j - 1) & mask) * n;
    for (let i = 0; i < n; i++) {
      const dither = rand() - 0.5;
      texels[(row + i) * 4] = pack(data[row + ((i + 1) & mask)] - data[row + ((i - 1) & mask)], dither);
      texels[(row + i) * 4 + 1] = pack(data[up + i] - data[down + i], -dither);
    }
  }
}

// 水の模様。いろいろな向きと長さのさざ波を重ねて傾きを求め、その面で曲がった日の光が集まる所を数える
function bakeRipples(): Uint8Array<ArrayBuffer> {
  const n = 512;
  const mask = n - 1;
  const rand = seededRandom(47);
  const turn = Float32Array.from({ length: n }, (_, i) => Math.cos((i / n) * 2 * Math.PI));
  const slopes = (count: number, longest: number, shortest: number, spread: number): Float32Array => {
    const out = new Float32Array(n * n * 2);
    for (let w = 0; w < count; w++) {
      // 波の数は1枚に収まる整数に限る。向きは風(-x)を中心に散らばる
      const cycles = longest * (shortest / longest) ** ((w + rand()) / count);
      const angle = Math.PI + (rand() + rand() - 1) * spread;
      const [a, b] = [Math.round(Math.cos(angle) * cycles), Math.round(Math.sin(angle) * cycles)];
      const l = Math.hypot(a, b);
      if (l === 0) continue;
      const phase = Math.floor(rand() * n);
      const amount = Math.sqrt(2 / count); // 傾きの二乗平均を1にそろえる
      const [sx, sz] = [(a / l) * amount, (b / l) * amount];
      for (let j = 0, o = 0; j < n; j++) {
        for (let i = 0; i < n; i++, o += 2) {
          const c = turn[(a * i + b * j + phase) & mask];
          out[o] += sx * c;
          out[o + 1] += sz * c;
        }
      }
    }
    return out;
  };
  const fine = slopes(48, 3, 56, 1.7);
  const long = slopes(26, 3, 15, 3.1);
  const light = new Float32Array(n * n);
  const reach = 9; // 底へ届くまでに、光が横へずれる長さ(画素)
  for (let j = 0; j < n * 2; j++) {
    for (let i = 0; i < n * 2; i++) {
      const o = ((j >> 1) * n + (i >> 1)) * 2;
      const [x, z] = [i / 2 + long[o] * reach, j / 2 + long[o + 1] * reach];
      const [u, v] = [Math.floor(x), Math.floor(z)];
      const [fu, fv] = [x - u, z - v];
      const [r0, r1, c0, c1] = [(v & mask) * n, ((v + 1) & mask) * n, u & mask, (u + 1) & mask];
      light[r0 + c0] += (1 - fu) * (1 - fv);
      light[r0 + c1] += fu * (1 - fv);
      light[r1 + c0] += (1 - fu) * fv;
      light[r1 + c1] += fu * fv;
    }
  }
  const patch = new Float32Array(n * n);
  const lace = new Float32Array(n * n);
  periodicNoise(n, 14, rand, patch);
  periodicNoise(n, 52, rand, lace);
  const texels = new Uint8ClampedArray(n * n * 4);
  for (let j = 0; j < n; j++) {
    const [r0, r1, r2] = [((j - 1) & mask) * n, j * n, ((j + 1) & mask) * n];
    for (let i = 0; i < n; i++) {
      const [c0, c2] = [(i - 1) & mask, (i + 1) & mask];
      const k = r1 + i;
      // 光の筋を数えた刻みが縞になって残るので、隣どうしでならす
      const net = 4 * light[k] + 2 * (light[r1 + c0] + light[r1 + c2] + light[r0 + i] + light[r2 + i])
        + light[r0 + c0] + light[r0 + c2] + light[r2 + c0] + light[r2 + c2];
      texels[k * 4] = 128 + (fine[k * 2] * 0.16 * 127.5) / RIPPLE_SLOPE;
      texels[k * 4 + 1] = 128 + (fine[k * 2 + 1] * 0.16 * 127.5) / RIPPLE_SLOPE;
      texels[k * 4 + 2] = (net / 16 / 4) * 63.75;
      texels[k * 4 + 3] = 255 * sstep(-0.9, 1.1, patch[k] + 0.9 * (1 - 2.4 * Math.abs(lace[k])));
    }
  }
  return new Uint8Array(texels.buffer);
}

// 大小の丸い塊を、すきまなく敷きつめる。一辺を1としたときの塊の半径は 0.012〜0.07
function bakeCarpet(): Uint8Array<ArrayBuffer> {
  const n = 512;
  const mask = n - 1;
  const rand = seededRandom(83);
  // 塊どうしの境目は、そのままではまっすぐな線になって石畳に見えるので、形をゆがめて不ぞろいにする
  const noise = (octaves: [number, number][]) => {
    const sum = new Float32Array(n * n);
    const one = new Float32Array(n * n);
    for (const [cells, amount] of octaves) {
      periodicNoise(n, cells, rand, one);
      for (let k = 0; k < sum.length; k++) sum[k] += amount * one[k];
    }
    return sum;
  };
  const [bendX, bendZ, rough] = [noise([[24, 5], [58, 2.4]]), noise([[24, 5], [58, 2.4]]), noise([[90, 1.1], [170, 0.7]])];
  const bend = 9; // ゆがめる幅の上限(画素)
  const height = new Float32Array(n * n);
  const second = new Float32Array(n * n); // 隠れた塊のうち、いちばん高いもの
  const owner = new Uint8Array(n * n);
  for (let d = 0; d < 700; d++) {
    const radius = n * (0.012 + 0.058 * rand() ** 2.5);
    const [x, z] = [rand() * n, rand() * n];
    const [squash, turn, id] = [0.7 + 0.3 * rand(), rand() * Math.PI, 1 + Math.floor(rand() * 254)];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const reach = Math.ceil(radius / squash) + bend;
    for (let j = Math.floor(z) - reach; j <= z + reach; j++) {
      for (let i = Math.floor(x) - reach; i <= x + reach; i++) {
        const k = (j & mask) * n + (i & mask);
        const dx = i - x + bendX[k];
        const dz = j - z + bendZ[k];
        const u = (dx * c + dz * s) / radius;
        const v = ((dz * c - dx * s) / radius) * squash;
        const left = 1 - u * u - v * v;
        if (left <= 0) continue;
        const h = Math.sqrt(left) * (0.35 * radius + 7);
        if (h <= height[k]) {
          second[k] = Math.max(second[k], h);
          continue;
        }
        second[k] = height[k];
        height[k] = h;
        owner[k] = id;
      }
    }
  }
  const tall = height.reduce((a, b) => Math.max(a, b), 0);
  for (let k = 0; k < height.length; k++) height[k] += rough[k]; // 塊の表面のでこぼこ
  const texels = new Uint8ClampedArray(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const across = height[j * n + ((i + 1) & mask)] - height[j * n + ((i - 1) & mask)];
      const along = height[((j + 1) & mask) * n + i] - height[((j - 1) & mask) * n + i];
      texels[k * 4] = 128 + (across / 2 / CARPET_SLOPE) * 127.5;
      texels[k * 4 + 1] = 128 + (along / 2 / CARPET_SLOPE) * 127.5;
      texels[k * 4 + 2] = Math.min(0.35 + (0.65 * height[k]) / tall, (3.2 * (height[k] - second[k])) / tall) * 255;
      texels[k * 4 + 3] = owner[k];
    }
  }
  return new Uint8Array(texels.buffer);
}
