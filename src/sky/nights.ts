import { AU_KM, BODIES } from './bodies';
import { DAY, EDGE, HOUR, MINUTE, SEEN, SUN_EDGE, apparent, crossing, lifted, lowest, starTime, toDate } from './seen';
import type { Place, Seen } from './seen';

// ============================================================
// 場所ごとの夜の空(FR-88)。その場所の時刻と、太陽と惑星の高さの移り変わり、見える時間を求める
//  - 「夜」は、正午から次の正午まで。始まりの日の日付で呼ぶ
//  - 見えるのは、地平線から5°より高く、空が暗い間とする。明るい惑星なら太陽が地平線の下6°より低いとき、暗い天王星と海王星なら18°より低いとき
// ============================================================

// ---- その場所の時刻 ----------------------------------------------------------

const clocks = new Map<string, Intl.DateTimeFormat>();
// 世界時からの進み(ミリ秒)。夏時間も入る
export function aheadOf(zone: string, date: number): number {
  let clock = clocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    clocks.set(zone, clock);
  }
  const part = Object.fromEntries(clock.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute) - Math.floor(date / MINUTE) * MINUTE;
}
// その場所の時刻を、世界時のように書いた日時と、その逆
export const localOf = (zone: string, date: number): number => date + aheadOf(zone, date);
export const instantOf = (zone: string, local: number): number => local - aheadOf(zone, local - aheadOf(zone, local));

// date を含む夜の、始まりの正午
export function noonOf(zone: string, date: number): number {
  return instantOf(zone, Math.floor((localOf(zone, date) - DAY / 2) / DAY) * DAY + DAY / 2);
}

// ---- 高さの移り変わり --------------------------------------------------------

const RAD = Math.PI / 180;
const { asin, ceil, cos, floor, hypot, max, min, sin } = Math;
const SAMPLES = 96; // 出入りを探すときに、1日を分ける数

// 正午から次の正午までの、出・南中(いちばん高い時)・入。出入りがなければ null
interface Passage {
  rise: number | null;
  top: number;
  high: number; // いちばん高い時の高さ(度)。空気で浮き上がる分を含む
  set: number | null;
}

// 太陽や惑星の高さを、たくさんの日時について、すばやく求める。位置を間をあけて求めておき、その間をまっすぐつなぐ
export class Sweep {
  private readonly step: number;
  private readonly spots: Float64Array; // その日の赤道の座標での向きと、地球の半径 ÷ 距離
  private readonly up: readonly [cos: number, sin: number];

  constructor(private readonly kind: Seen | 'sun', private readonly place: Place, private readonly from: number, to: number) {
    this.step = kind === 'moon' ? 2 * HOUR : DAY / 2;
    const count = ceil((to - from) / this.step) + 2;
    this.spots = new Float64Array(4 * count);
    for (let i = 0; i < count; i++) {
      const date = from + i * this.step;
      const { way, far } = apparent(kind, date);
      const { x, y, z } = way.applyMatrix4(toDate(date));
      this.spots.set([x, y, z, BODIES.earth.mean / (far * AU_KM)], 4 * i);
    }
    this.up = [cos(place.lat * RAD), sin(place.lat * RAD)];
  }

  // 高さ(度)。空気で浮き上がる分は含まない
  high(date: number): number {
    const { spots, up } = this;
    const at = (date - this.from) / this.step;
    const i = floor(at);
    const f = at - i;
    const mix = (k: number) => spots[4 * i + k] * (1 - f) + spots[4 * i + 4 + k] * f;
    const [x, y, z] = [mix(0), mix(1), mix(2)];
    const hour = starTime(this.place.lon, date);
    const high = asin(((x * cos(hour) + y * sin(hour)) * up[0] + z * up[1]) / hypot(x, y, z));
    return (high - asin(mix(3) * cos(high))) / RAD;
  }

  passage(noon: number): Passage {
    const edge = this.kind === 'sun' ? SUN_EDGE : EDGE;
    const above = (date: number) => this.high(date) - edge;
    const at = (n: number) => noon + (n * DAY) / SAMPLES;
    const highs = Array.from({ length: SAMPLES + 1 }, (_, n) => above(at(n)));
    const cross = (up: boolean) => {
      const n = highs.findIndex((high, n) => n > 0 && (up ? high > 0 && highs[n - 1] <= 0 : high <= 0 && highs[n - 1] > 0));
      return n < 0 ? null : crossing(above, at(n - 1), at(n));
    };
    const most = highs.indexOf(max(...highs));
    const top = lowest((date) => -above(date), at(max(0, most - 1)), at(min(SAMPLES, most + 1)));
    return { rise: cross(true), top, high: lifted(this.high(top)), set: cross(false) };
  }
}

// ---- 一夜の見え方 ------------------------------------------------------------

export const LEAST = 5; // これより低いと、地平線の近くの空気と建物に隠れて見えない(度)
// 見えはじめる、空の暗さ。太陽の高さ(度)で表す
export const darkFor = (kind: Seen): number => (kind === 'moon' ? -50 / 60 : kind === 'uranus' || kind === 'neptune' ? -18 : -6);
export const BLACK = -18; // 空が真っ暗になる

interface Watch {
  kind: Seen;
  passage: Passage;
  spans: [from: number, to: number][]; // 見える時間
  best: number | null; // 見える間で、いちばん高い時
}
export interface Night {
  place: Place;
  noon: number;
  sun: Passage;
  dark: [from: number, to: number] | null; // 空が真っ暗な間
  watches: Watch[];
}
const PACE = 2 * MINUTE;

// 条件を満たす間を、正午から次の正午まで調べる
function spansOf(noon: number, seen: (date: number) => boolean): [number, number][] {
  const spans: [number, number][] = [];
  let start: number | null = null;
  for (let date = noon; date <= noon + DAY; date += PACE) {
    const ok = seen(date);
    if (ok && start === null) start = date;
    if (!ok && start !== null) {
      spans.push([start, date]);
      start = null;
    }
  }
  if (start !== null) spans.push([start, noon + DAY]);
  return spans;
}

export function nightOf(place: Place, date: number): Night {
  const noon = noonOf(place.zone, date);
  const sun = new Sweep('sun', place, noon, noon + DAY);
  return {
    place, noon, sun: sun.passage(noon), dark: spansOf(noon, (at) => sun.high(at) < BLACK)[0] ?? null,
    watches: SEEN.map((kind) => {
      const sweep = new Sweep(kind, place, noon, noon + DAY);
      const dark = darkFor(kind);
      const passage = sweep.passage(noon);
      const spans = spansOf(noon, (at) => sun.high(at) < dark && lifted(sweep.high(at)) > LEAST);
      const times = [...spans.flat(), ...(spans.some(([from, to]) => from < passage.top && passage.top < to) ? [passage.top] : [])];
      return { kind, passage, spans, best: times.length ? times.reduce((a, b) => (sweep.high(b) > sweep.high(a) ? b : a)) : null };
    }),
  };
}

// ---- 1年の見え方 -------------------------------------------------------------

export const ROWS = 288; // 正午から次の正午までを分ける数(5分ごと)
export const isUp = (high: number): boolean => high > EDGE;

// その年の、毎日の、時刻ごとの太陽と kind の高さ。i 日目の、正午から n × 5分後の値が、i × (ROWS + 1) + n 番目にある
export interface Year {
  first: number; // 1月1日の正午(その場所の時刻。localOf の書き方)
  days: number;
  sun: Float32Array;
  body: Float32Array;
}
export function yearOfNights(kind: Seen, place: Place, year: number): Year {
  const first = Date.UTC(year, 0, 1, 12);
  const days = (Date.UTC(year + 1, 0, 1, 12) - first) / DAY;
  const [from, to] = [first - 1.5 * DAY, first + (days + 2.5) * DAY];
  const [sun, body] = [new Sweep('sun', place, from, to), new Sweep(kind, place, from, to)];
  const out: Year = { first, days, sun: new Float32Array(days * (ROWS + 1)), body: new Float32Array(days * (ROWS + 1)) };
  for (let i = 0; i < days; i++) {
    const noon = first + i * DAY;
    const ahead = [aheadOf(place.zone, noon), aheadOf(place.zone, noon + DAY)]; // 夏時間の変わり目は、夜中とみなす
    for (let n = 0; n <= ROWS; n++) {
      const date = noon + (n * DAY) / ROWS - ahead[n * 2 < ROWS ? 0 : 1];
      out.sun[i * (ROWS + 1) + n] = sun.high(date);
      out.body[i * (ROWS + 1) + n] = body.high(date);
    }
  }
  return out;
}
