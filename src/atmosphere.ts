// 機体の外の温度と圧力(FR-34)。計器(ui/gauges.ts)と、大気の解説に使う。
// 数値と式の根拠は、確認の度合いとともに docs/05_atmosphere.md にまとめてある

export type Zone = 'space' | 'earth' | 'sea' | 'moon' | 'mars';

export interface Outside {
  zone: Zone;      // 計器の名前と、大気の解説の中身を決める
  celsius: number; // 気温。水の中では水温。空気のない所では、地面や船体の温度
  hpa: number;     // 気圧。水の中では水圧
  when: string;    // 温度に添える言葉。季節と時刻、または日なたか日かげか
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

// 乾いた空気の成分。多い順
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

const LOG_ENTRY = MARS_ENTRY.map(([km, , hpa]) => [km, Math.log(hpa)]);
export function marsAir(km: number): Outside {
  return { zone: 'mars', celsius: along(MARS_ENTRY, km), hpa: Math.exp(along(LOG_ENTRY, km)), when: '午後4時ごろ' };
}

const MOON_NOON = 392;  // 真上から日の当たる、月の地面の温度(K)
const MOON_SHADE = 155; // 日かげの地面(K)。まわりの日なたから届く光と赤外線で、わずかに暖まる
export const MOON_HPA = 3e-12;

// 月の地面の温度。sunlit は日の当たる割合(0..1)、slant は地面に対する太陽の高さの正弦。
// 受けた熱をすべて赤外線で返すとして、温度は熱の4乗根に比例する
export function moonGround(sunlit: number, slant: number): number {
  return (MOON_NOON ** 4 * sunlit * Math.max(slant, 0) + MOON_SHADE ** 4) ** 0.25 - KELVIN;
}

// 空気のない宇宙での、船体の表面の温度。au は太陽からの距離で、shadow は、日をさえぎっている天体の名前
export function hull(au: number, shadow: string | null): Outside {
  return { zone: 'space', celsius: (shadow ? 116 : 394 / Math.sqrt(au)) - KELVIN, hpa: 0, when: shadow ? `${shadow}のかげ` : '日なた' };
}
export const MARS_AU = 1.524;
