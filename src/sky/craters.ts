import type { BodyKind } from './bodies';
import { SHEETS, yearsText } from './strata';

// ============================================================
// クレーターの数から、土地の年齢を見積もる(FR-87)
//  - 「大きさの式」は、ある直径より大きいクレーターが、直径1 km より大きい物の何倍できるか。「年代の式」は、直径1 km より大きいクレーターが、ある年数で、1 km² に何個たまるか
//  - 係数は、研究で使われている道具 Craterstats 3.7.1 に入っている物。公表されている密度と年齢の組にも、この道具の答えにも合うことを、tools/planets/check_craters.mjs で確かめてある
//  - 年齢の単位は10億年、長さは km。密度は、ここでは1 km² あたり、画面では100万 km² あたりの個数
// ============================================================

export const COUNTED = ['moon', 'mercury', 'mars'] as const;
export type Counted = (typeof COUNTED)[number];
export const isCounted = (kind: BodyKind): kind is Counted => (COUNTED as readonly BodyKind[]).includes(kind);

const PSJ = 'https://iopscience.iop.org/article/10.3847/PSJ/';
const USRA = 'https://www.hou.usra.edu/meetings/';
export const SOURCES = {
  tool: ['年代を求める道具 Craterstats(式の係数)', 'https://github.com/ggmichael/craterstats'],
  review: ['月の年代の目盛りの見直し(2023年)', `${PSJ}acdc16`],
  apollo: ['アポロ11号の着陸地の地質と年代(2020年)', 'https://arxiv.org/pdf/2003.03292'],
  highlands: ['月の高地のクレーターの密度(2024年)', `${PSJ}ad4ceb`],
  basins: ['水星の盆地の年代(2017年、要旨)', `${USRA}lpsc2017/pdf/2934.pdf`],
  mars: ['火星の地質図の解説(2014年)', 'https://pubs.usgs.gov/sim/3292/pdf/sim3292_pamphlet.pdf'],
  people: ['数える人による違い(2014年)', 'https://arxiv.org/pdf/1404.1334'],
} as const satisfies Record<string, readonly [name: string, url: string]>;
export type SourceKey = keyof typeof SOURCES;

// ------------------------------------------------------------
// 大きさの式と、年代の式
// ------------------------------------------------------------
type Sizes = (d: number) => number;
// 直径の常用対数の多項式。係数は1次から
const curve = (...terms: number[]): Sizes => (d) => {
  const x = Math.log10(d);
  return 10 ** terms.reduceRight((sum, a) => (sum + a) * x, 0);
};
// 直径が√2倍になるごとの個数の表。one は、1 km から始まる欄の番号
const table = (one: number, ...each: number[]): Sizes => {
  let sum = 0;
  const logs = each.reduceRight<number[]>((all, count) => [Math.log10(sum += count), ...all], []);
  return (d) => {
    const at = Math.min(each.length - 1.001, Math.max(0, one + 2 * Math.log2(d)));
    const i = Math.floor(at);
    return 10 ** (logs[i] + (logs[i + 1] - logs[i]) * (at - i) - logs[one]);
  };
};

export interface Model {
  name: string;
  say: string;   // どんな式か
  sizes: Sizes;
  pace: readonly [a: number, b: number, c: number]; // 年代の式 a(e^(bt) − 1) + ct の係数
  eras?: number; // 時代の境の、何番目の値が、この式に当たるか(strata.ts の Sheet.models)
}
const LUNAR = curve(-3.557528, 0.781027, 1.021521, -0.156012, -0.444058, 0.019977, 0.08685, -0.005874, -0.006809, 8.25e-4, 5.54e-5);
export const MODELS: Readonly<Record<Counted, readonly Model[]>> = {
  moon: [
    { name: 'Neukum ほか 2001', say: '長く使われてきた、月の式です。', sizes: LUNAR, pace: [5.44e-14, 6.93, 8.38e-4], eras: 0 },
    { name: 'Yue ほか 2022', say: '嫦娥5号が持ち帰った、若い岩を加えて決め直した式です。', sizes: LUNAR, pace: [1.089e-13, 6.757, 7.66e-4] },
    { name: 'Werner ほか 2023', say: '着陸地のクレーターを数え直して、決め直した式です。', sizes: LUNAR, pace: [2.9e-14, 6.71, 6.9e-4] },
  ],
  mercury: [
    { name: 'Neukum ほか 2001', say: '月をもとにして、水星に当てはめた式です。', sizes: curve(-3.627417, 0.6038601, 1.026714, -0.003767761, -0.4204364, -0.032235, 0.08044575, 0.003170165, -0.006733922, 1.334403e-4, 1.428627e-4), pace: [6.247e-14, 6.93, 9.62e-4] },
    { name: 'Le Feuvre・Wieczorek 2011', say: '水星に来る小天体の数と速さを、計算し直した式です。', sizes: curve(-3.994, -1.116, 1.269, 1.272, -0.8276, -0.3718, 0.2463, 0.02091, -0.02756, 0.003659), pace: [2.74e-24, 14.44, 0.115], eras: 0 },
  ],
  mars: [
    { name: 'Hartmann・Neukum 2001', say: '月をもとにして、火星に当てはめた式です。火星の地質図の年代も、この式で出しています。', sizes: curve(-3.197453, 1.256814, 0.7915374, -0.4860814, -0.3630098, 0.1015683, 0.06755923, -0.01180639, -0.004753462, 6.232845e-4, 5.805492e-5), pace: [3.22e-14, 6.93, 4.875e-4], eras: 1 },
    {
      name: 'Hartmann 2005', say: '別の研究者が、火星のクレーターから決めた式です。', pace: [3.79e-14, 6.93, 5.84e-4], eras: 0,
      sizes: table(16, 4040, 2330, 1140, 458, 191, 66.6, 24, 9.44, 3.3, 1.22, 0.437, 0.147, 0.047, 0.0138, 4.02e-3, 1.15e-3, 3.08e-4, 1.28e-4, 6.85e-5, 3.67e-5, 1.98e-5, 1.06e-5,
        5.68e-6, 3.04e-6, 1.62e-6, 8.71e-7, 4.67e-7, 2.4e-7, 1.12e-7, 5.21e-8, 2.43e-8, 1.13e-8, 5.28e-9, 2.47e-9, 1.15e-9, 5.37e-10),
    },
  ],
};

// t の間に、直径 d より大きいクレーターが、1 km² に何個たまるか
export const madeBy = ({ pace: [a, b, c], sizes }: Model, t: number, d: number): number => (a * (Math.exp(b * t) - 1) + c * t) * sizes(d);
// これより多くは増えない目安(飽和)。1 km² あたり
export const fullAt = (d: number): number => 10 ** (-1.14 - 1.83 * Math.log10(d));

// 図の点を置く直径(km)。研究でよく使われる、10倍ごとに18の刻み
export const EDGES: readonly number[] = [0.1, 1, 10, 100].flatMap((ten) => [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.7, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9].map((d) => Number((d * ten).toPrecision(2))));

export const OLDEST = 4.6; // 太陽系の年齢。これより古い答えは出さない
// 増えていく式の、値が goal になる所
function solve(run: (x: number) => number, goal: number, high: number): number {
  let low = 0;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (run(middle) < goal) low = middle;
    else high = middle;
  }
  return high;
}
export const ageOf = (model: Model, density: number, d: number): number => solve((t) => madeBy(model, t, d), density, OLDEST);

// count 個を数えたとき、本来たまるはずの個数(平均)が、その値より小さい確からしさが part になる値。ポアソン分布による
function meanAt(count: number, part: number): number {
  const beyond = (mean: number) => {
    let [log, sum] = [-mean, Math.exp(-mean)];
    for (let i = 1; i <= count; i++) sum += Math.exp(log += Math.log(mean / i));
    return 1 - sum;
  };
  return solve(beyond, part, count + 20 + 12 * Math.sqrt(count));
}
// 年齢と、その幅(確からしさ68%)。1個もなければ、95%の確からしさの上限だけ
export interface Age {
  mid: number | null;
  low: number;
  high: number;
}
export function estimate(model: Model, count: number, area: number, d: number): Age {
  const at = (part: number) => ageOf(model, meanAt(count, part) / area, d);
  return count ? { mid: at(0.5), low: at(0.158655), high: at(0.841345) } : { mid: null, low: 0, high: at(0.95) };
}

// ------------------------------------------------------------
// 書き方
// ------------------------------------------------------------
export function ageWords({ mid, low, high }: Age): [age: string, range: string] {
  if (low >= OLDEST - 0.001) return ['─', '多すぎて、式に当てはまりません'];
  const end = high >= OLDEST - 0.001 ? '46億年以上' : `${yearsText(high)}年`;
  return mid === null ? [`${end}より若い`, '0個なので、上限だけ'] : [`${yearsText(mid)}年`, `${yearsText(low)}〜${end}`];
}
// その年齢の、時代の名前。境が決められていない式では null
export function eraAt(at: Counted, { eras: column }: Model, t: number): string | null {
  return column === undefined ? null : SHEETS[at].eras.filter(({ from }) => (from[column] ?? Infinity) >= t).at(-1)!.name;
}

// ------------------------------------------------------------
// 火星の地質図の単元ごとの密度。直径1・2・5・16 km より大きいクレーターの、100万 km² あたりの個数(SIM 3292 の表3)
// ------------------------------------------------------------
export const UNIT_SIZES = [1, 2, 5, 16] as const;
export const UNIT_DENSITIES: Readonly<Record<string, readonly number[]>> = Object.fromEntries(`
mAl 1544.9 489.5 121 23.3/lHl 1573.5 512.4 109.7 23.8/lApc 14.3 11.5 10 7.2/lApd 163.4 103.4 46.7 3.3/Apu 271.3 143.6 76.6 32/Ap 808.2 254.3 113.5 22.7/Hp 3378.2 997.4 233.6 62.1/Hpu 465.5 436.4 87.3 0
Hpe 795.4 412.2 162.7 32.5/eAb 1286.6 309.2 75.5 9.2/lHb 939.2 415.2 132.6 20.7/eHb 1649.2 535.5 188 38.1/HNb 1361.1 583.3 203.6 53.2/lAv 551.8 203.9 72.5 19.5/lAvf 192.7 96.4 35.3 9.6/Av 772.6 255.8 74.5 7.4
AHv 1303.3 339.1 85.2 16.4/lHv 2171.5 509.7 98.4 15.4/lHvf 1670.2 402.2 111.5 15.9/eHv 2960.1 820.3 246.7 73.4/lNv 2213.9 804.8 258.7 74.3/Ave 457.7 97.4 15.8 0/Hve 2230 568 175.4 28.8/Nve 2658.4 845.6 330.5 34
lAa 158 63.2 14 0/Aa 130.7 71.4 18.1 2/ANa 1017.7 481.5 195.2 44.2/AHtu 614.5 230.7 62.8 6.7/Htu 2262.8 608.4 176.3 37.1/lHt 1950.2 549.7 160.6 33.3/eHt 2715.1 848.2 238.7 50.9/Ht 1191.6 479.5 184.3 66.9
Hto 1868.6 481.4 130.7 32.5/HNt 2557.4 906.7 328 99.6/HNhu 3125.4 1185.5 379.5 109.6/Nhu 1667.3 504.1 148.5 39.2/eHh 2730.9 727.6 181.8 32.3/lNh 3646.9 1183.8 385.3 116/mNh 4172.3 1487.1 581.1 177.4
eNh 3877.3 1481.7 665.4 249.2/Nhe 3894.6 1459.9 702.8 172.3/mNhm 2669.1 1134.5 468.7 147.3/eNhm 2707.9 1231.9 598.3 217.9`.trim().split(/[/\n]/).map((row) => {
  const [code, ...values] = row.split(' ');
  return [code, values.map(Number)];
}));
