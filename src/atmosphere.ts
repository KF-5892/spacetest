// 機体の外の温度と圧力(FR-34)。計器(ui/gauges.ts)と、大気の解説に使う。
// 数値と式の根拠は、確認の度合いとともに docs/05_atmosphere.md にまとめてある

export type Zone = 'space' | 'earth' | 'sea' | 'moon' | 'mars' | 'mercury' | 'venus' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';

export interface Outside {
  zone: Zone;      // 計器の名前と、大気の解説の中身を決める
  celsius: number; // 気温。水の中では水温。空気のない所では、地面や船体の温度
  hpa: number;     // 気圧。水の中では水圧
  when: string;    // 温度に添える言葉。季節と時刻、または日なたか日かげか
  at?: number;     // 大気の解説のグラフの、縦の軸での位置。省くと、機体の高さ(km)
}

// 海面の高さでの、その季節と時刻の空気
export interface Climate {
  celsius: number;
  hpa: number;
  when: string;
}

export interface Gas {
  name: string;
  percent: number;
  color: string;
}

const NITROGEN = '#338ced';
const OXYGEN = '#00a888';
const ARGON = '#d28e05';
const CARBON_DIOXIDE = '#e76624';
const HYDROGEN = '#9887ef';
const HELIUM = '#e24d8b';
const METHANE = '#0aac23';

// 乾いた空気の成分。多い順。天王星と海王星は、メタンが凍らずに残る、深い所のもの
export const GASES: Readonly<Partial<Record<Zone, readonly Gas[]>>> = {
  earth: [
    { name: '窒素', percent: 78.08, color: NITROGEN },
    { name: '酸素', percent: 20.95, color: OXYGEN },
    { name: 'アルゴン', percent: 0.93, color: ARGON },
    { name: '二酸化炭素', percent: 0.043, color: CARBON_DIOXIDE },
  ],
  mars: [
    { name: '二酸化炭素', percent: 95.1, color: CARBON_DIOXIDE },
    { name: '窒素', percent: 2.59, color: NITROGEN },
    { name: 'アルゴン', percent: 1.94, color: ARGON },
    { name: '酸素', percent: 0.16, color: OXYGEN },
  ],
  venus: [
    { name: '二酸化炭素', percent: 96.5, color: CARBON_DIOXIDE },
    { name: '窒素', percent: 3.5, color: NITROGEN },
  ],
  jupiter: [
    { name: '水素', percent: 86.2, color: HYDROGEN },
    { name: 'ヘリウム', percent: 13.6, color: HELIUM },
    { name: 'メタン', percent: 0.2, color: METHANE },
  ],
  saturn: [
    { name: '水素', percent: 88.5, color: HYDROGEN },
    { name: 'ヘリウム', percent: 11, color: HELIUM },
    { name: 'メタン', percent: 0.47, color: METHANE },
  ],
  uranus: [
    { name: '水素', percent: 82, color: HYDROGEN },
    { name: 'ヘリウム', percent: 15, color: HELIUM },
    { name: 'メタン', percent: 3, color: METHANE },
  ],
  neptune: [
    { name: '水素', percent: 82, color: HYDROGEN },
    { name: 'ヘリウム', percent: 14, color: HELIUM },
    { name: 'メタン', percent: 4, color: METHANE },
  ],
};

type Row = readonly [at: number, celsius: number];

// 地球の標準大気。高さ(km)と気温
export const EARTH_AIR: readonly Row[] = [
  [0, 15], [11, -56.5], [20, -56.5], [32, -44.5], [47, -2.5], [51, -2.5], [71, -58.5], [86, -86.3],
  [91, -86.3], [95, -84.7], [100, -78.1], [105, -64.3], [110, -33.2], [120, 86.9],
];

// 火星の大気。バイキング1号が、着陸する途中に測った値。着陸した所からの高さ(km)と、気温、気圧
const MARS_ENTRY: readonly (readonly [km: number, celsius: number, hpa: number])[] = [
  [0, -35.9, 7.62], [4.5, -51.1, 5.16], [28, -89.4, 0.483], [32, -98.1, 0.312], [36, -107.1, 0.198],
  [40, -115.8, 0.123], [44, -125.7, 0.0746], [48, -124.6, 0.0445], [52, -126.9, 0.0267],
  [80, -136.6, 6.7e-4], [100, -118.4, 4.94e-5],
];
export const MARS_AIR: readonly Row[] = MARS_ENTRY.map(([km, celsius]) => [km, celsius]);
export const MARS_FLOOR = -1.4; // 峡谷の底の高さ。着陸した所より、これだけ低い
export const MARS_EDGE = 120;   // これより上は、宇宙とみなす

// 小笠原の近くの海。深さ(m)と水温。500 mまでは、沖の18地点の、9月の平均。その下は、気象庁の観測船の測定の平均
export const SEA_WATER: readonly Row[] = [
  [0, 28], [100, 20.9], [200, 18.1], [300, 16.7], [400, 14.6], [500, 11.8], [600, 9.4], [800, 5.6], [1000, 4],
];

// 金星の大気の標準の表(VIRA)。平均の地面からの高さ(km)と、気温、気圧
const VENUS_ENTRY: readonly (readonly [km: number, celsius: number, hpa: number])[] = [
  [0, 462.2, 92100], [10, 385.1, 47390], [20, 307.6, 22520], [30, 223.8, 9581], [40, 144.5, 3501], [50, 77.4, 1066], [60, -10.4, 235.7],
];
export const VENUS_AIR: readonly Row[] = VENUS_ENTRY.map(([km, celsius]) => [km, celsius]);

const KELVIN = 273.15;
export const ATMOSPHERE = 1013.25; // 1気圧(hPa)

// 表の値を直線でつなぐ。両端の外は、端の傾きのまま延ばす
export function along(rows: readonly (readonly number[])[], at: number, column = 1): number {
  const last = rows.length - 1;
  const i = Math.max(1, rows.findIndex((row, k) => row[0] >= at || k === last));
  const [a, b] = [rows[i - 1], rows[i]];
  return a[column] + ((b[column] - a[column]) * (at - a[0])) / (b[0] - a[0]);
}

// 地球の、海面からの高さ(m)での空気。1 km昇るごとに6.5℃下がるとして、気圧も釣り合いから求める
export function earthAir({ celsius, hpa, when }: Climate, height: number): Outside {
  const cooled = 0.0065 * height;
  return { zone: 'earth', celsius: celsius - cooled, hpa: hpa * (1 - cooled / (celsius + KELVIN)) ** 5.256, when };
}

// 海の中。海水の重さで、10 mごとに約1気圧ずつ増える
export function seaWater({ hpa }: Climate, depth: number): Outside {
  return { zone: 'sea', celsius: along(SEA_WATER, depth), hpa: hpa + 100.45 * depth, when: '小笠原の海' };
}

const logged = (rows: readonly (readonly [number, number, number])[]) => rows.map(([km, , hpa]) => [km, Math.log(hpa)]);
const LOG_ENTRY = logged(MARS_ENTRY);
export function marsAir(km: number): Outside {
  return { zone: 'mars', celsius: along(MARS_ENTRY, km), hpa: Math.exp(along(LOG_ENTRY, km)), when: '午後4時ごろ', at: km };
}
export const VIKING_FLOOR = -3.62; // バイキング1号の着陸した所の標高(km)。火星の標高の地図(MOLA)から読み取った

const LOG_VENUS = logged(VENUS_ENTRY);
export function venusAir(km: number): Outside {
  return { zone: 'venus', celsius: along(VENUS_ENTRY, km), hpa: Math.exp(along(LOG_VENUS, km)), when: '昼も夜もほぼ同じ', at: km };
}

const MOON_NOON = 392;  // 真上から日の当たる、月の地面の温度(K)
const MOON_SHADE = 155; // 日かげの地面(K)。まわりの日なたから届く光と赤外線で、わずかに暖まる
const POLAR_SHADE = 90; // 極の近くの、日のまったく当たらないクレーターの底(K)
export const MOON_HPA = 3e-12;

// 日の当たる地面の温度(℃)。noon は真上から日が当たるとき、shade は日かげの温度(K)。sunlit は日の当たる割合(0..1)、slant は地面に対する太陽の高さの正弦。
// 受けた熱をすべて赤外線で返すとして、温度は熱の4乗根に比例する
function ground(noon: number, shade: number, sunlit: number, slant: number): number {
  return (noon ** 4 * sunlit * Math.max(slant, 0) + shade ** 4) ** 0.25 - KELVIN;
}

export function moonGround(sunlit: number, slant: number, polar = false): number {
  return ground(MOON_NOON, polar ? POLAR_SHADE : MOON_SHADE, sunlit, slant);
}

// 水星の地面。太陽にいちばん近づくときに真昼になる経度(0度と180度)では、その間の経度(東西90度)より、昼の温度が高い
const MERCURY_NOON = [570, 700] as const; // K
const MERCURY_NIGHT = 100;
export function mercuryGround(lon: number, sunlit: number, slant: number): number {
  const [cool, hot] = MERCURY_NOON.map((kelvin) => kelvin ** 4);
  return ground((cool + (hot - cool) * Math.cos((lon * Math.PI) / 180) ** 2) ** 0.25, MERCURY_NIGHT, sunlit, slant);
}

// 空気のない宇宙での、船体の表面の温度。au は太陽からの距離で、shadow は、日をさえぎっている天体の名前
export function hull(au: number, shadow: string | null): Outside {
  return { zone: 'space', celsius: (shadow ? 116 : 394 / Math.sqrt(au)) - KELVIN, hpa: 0, when: shadow ? `${shadow}のかげ` : '日なた' };
}
export const MARS_AU = 1.524;
