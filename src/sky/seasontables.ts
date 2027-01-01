import { BODIES, PLANETS, SYSTEMS, homeOf, isSatellite } from './bodies';
import type { BodyKind } from './bodies';
import { toCsv } from './csv';
import { FIRST_DATE, LAST_DATE } from './orbits';
import { SEASONS, Slow, TURNS, backward, dailySun, dayOf, halfDay, leanOf, nearTime, slow, slowSun, sunAt, turnTime, uprightOf, yearAt, yearMs, yearlySun } from './seasons';
import type { Sun } from './seasons';

// ============================================================
// 季節の表と、CSV(FR-83)
// ============================================================

// 太陽に近い順に、衛星は惑星のあとに並べる
export const ORDER: readonly BodyKind[] = PLANETS.flatMap((planet): BodyKind[] => [planet, ...SYSTEMS[planet]]);

// 日付を、どこまで細かく書くか。木星より遠くでは、太陽にいちばん近い日や、暦の範囲の外の日付は、数日から2か月ほどずれる。
// 衛星の春分なども、軌道の傾きの誤差で、数日ずれる
export type Grain = 'day' | 'month' | 'year';
export function grainOf(kind: BodyKind, date: number, near: boolean): Grain {
  const order = PLANETS.indexOf(homeOf(kind));
  if (order < 4) return 'day';
  if (!near && date >= FIRST_DATE && date <= LAST_DATE && !isSatellite(kind)) return 'day';
  return order < 7 ? 'month' : 'year';
}

const LENGTHS = { day: 10, month: 7, year: 4 };
const stampOf = (date: number, grain: Grain): string => new Date(date).toISOString().slice(0, LENGTHS[grain]);
const digits = (value: number, count: number): number => Number(value.toFixed(count));
const short = (value: number): number => (Math.abs(value) < 1e-6 ? 0 : Number(value.toPrecision(4)));

// 比べる値
export interface Summary {
  tilt: number;  // 軸の傾き(度)。逆向きに回る天体では、90度より大きい
  year: number;  // 日
  day: number;   // 昼と夜の1回り(時間)
  spans: readonly number[] | null; // 北半球の春・夏・秋・冬の長さ(日)。季節のない水星では null
  most: number;  // 太陽にいちばん近いときの、太陽に向いた面が受ける光(W/m2)
  least: number; // いちばん遠いとき
  middle: number; // 赤道の地面が受ける光の、1年の平均
  poles: number;  // 両極の平均
}
const NOW = Date.UTC(2027, 0, 1);
export function tiltOf(kind: BodyKind): number {
  const lean = leanOf(kind, NOW);
  return backward(kind) ? 180 - lean : lean;
}
const made = new Map<BodyKind, Summary>();
export function summaryOf(kind: BodyKind): Summary {
  let one = made.get(kind);
  if (!one) {
    const { turns } = yearAt(kind, NOW);
    const [most, least] = [false, true].map((far) => sunAt(kind, nearTime(kind, NOW, far)).flux);
    made.set(kind, one = {
      tilt: tiltOf(kind), year: yearMs(kind) / 86400000, day: dayOf(kind),
      spans: slow(kind) ? null : SEASONS.map((_, i) => (turns[i + 1] - turns[i]) / 86400000),
      most, least, middle: yearlySun(kind, NOW, 0), poles: (yearlySun(kind, NOW, 90) + yearlySun(kind, NOW, -90)) / 2,
    });
  }
  return one;
}

// 全部の天体の値
export const seasonsCsv = (): string => toCsv([
  [
    '天体', '英語名', '軸の傾き(度)', '1年(日)', '昼と夜の1回り(時間)', ...SEASONS.map(([name]) => `北半球の${name}の長さ(日)`),
    '太陽にいちばん近いときの光(W/m2)', 'いちばん遠いときの光(W/m2)', '赤道の1年の平均(W/m2)', '極の1年の平均(W/m2)',
  ],
  ...ORDER.map((kind) => {
    const { tilt, year, day, spans, most, least, middle, poles } = summaryOf(kind);
    return [BODIES[kind].name, kind, digits(tilt, 2), digits(year, 2), digits(day, 3), ...(spans ?? SEASONS.map(() => null)).map((span) => (span === null ? '' : digits(span, 1))), short(most), short(least), short(middle), short(poles)];
  }),
]);

// 1950〜2050年の、季節の変わり目と、太陽にいちばん近い日・遠い日
export function eventsCsv(kind: BodyKind): string {
  const year = yearMs(kind);
  const found: { name: string; at: number; near: boolean }[] = [];
  const gather = (name: string, near: boolean, next: (after: number) => number) => {
    for (let at = next(FIRST_DATE); at <= LAST_DATE; at = next(at + 0.05 * year)) found.push({ name, at, near });
  };
  if (!slow(kind)) TURNS.forEach((name, i) => gather(`北半球の${name}`, false, (after) => turnTime(kind, 90 * i, after)));
  gather('太陽にいちばん近い(近日点)', true, (after) => nearTime(kind, after));
  gather('太陽からいちばん遠い(遠日点)', true, (after) => nearTime(kind, after, true));
  found.sort((a, b) => a.at - b.at);
  return toCsv([
    ['天体', 'できごと', '日付(世界時)', '季節の角度 Ls(度)', '太陽の赤緯(赤道から北へ測った角度、度)', '太陽からの距離(天文単位)', '太陽に向いた面が受ける光(W/m2)'],
    ...found.map(({ name, at, near }) => {
      const { turn, lat, au, flux } = sunAt(kind, at);
      return [BODIES[kind].name, name, stampOf(at, grainOf(kind, at, near)), slow(kind) ? '' : digits(turn, 1) % 360, digits(lat, 2), digits(au, 4), short(flux)];
    }),
  ]);
}

// 緯度と日付ごとの値。水星では、緯度と経度ごと。緯度は、その天体の地図と同じ測り方
export function gridCsv(kind: BodyKind, date: number): string {
  const { name } = BODIES[kind];
  const side = (lat: number) => (lat ? `${lat > 0 ? '北緯' : '南緯'}${Math.abs(lat)}度` : '赤道');
  if (slow(kind)) {
    const { mean } = slowSun();
    return toCsv([
      ['天体', '緯度(度)', ...Array.from({ length: Slow.WIDE }, (_, j) => `経度${5 * j - 180}度の平均の日光(W/m2)`)],
      ...Array.from({ length: Slow.TALL }, (_, i) => [name, 90 - 5 * i, ...Array.from(mean.subarray(i * Slow.WIDE, (i + 1) * Slow.WIDE), short)]),
    ]);
  }
  const { turns } = yearAt(kind, date);
  const lats = Array.from({ length: 19 }, (_, i) => 90 - 10 * i);
  const uprights = lats.map((lat) => uprightOf(kind, lat));
  const STEPS = 72;
  const rows: Sun[] = Array.from({ length: STEPS + 1 }, (_, n) => sunAt(kind, turns[0] + ((turns[4] - turns[0]) * n) / STEPS));
  return toCsv([
    ['天体', '日付(世界時)', '季節の角度 Ls(度)', '太陽の赤緯(赤道から北へ測った角度、度)', '太陽からの距離(天文単位)', ...lats.map((lat) => `${side(lat)}の1日の平均の日光(W/m2)`), ...lats.map((lat) => `${side(lat)}の昼の長さ(時間)`)],
    ...rows.map((sun) => [
      name, stampOf(sun.date, grainOf(kind, sun.date, false)), digits(sun.turn, 1) % 360, digits(sun.lat, 2), digits(sun.au, 4),
      ...uprights.map((lat) => short(dailySun(sun, lat))), ...uprights.map((lat) => digits((dayOf(kind) * halfDay(kind, sun, lat)) / Math.PI, 2)),
    ]),
  ]);
}
