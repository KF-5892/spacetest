import * as THREE from 'three';
import { LIGHT_AU } from './almanac';
import { AU_KM, BODIES } from './bodies';
import type { PlanetKind } from './bodies';
import { magnitudeOf } from './magnitude';
import { equatorial, moonAt, planetAt, poleAt, yearOf } from './orbits';

// ============================================================
// 地球から見た惑星と月(FR-88)。見かけの位置・明るさと、合・衝・最大離角・留などの日時、場所ごとの高さと方位を求める
//  - 見かけの向きは、地球の中心から見たもの。光が届くまでの時間と、地球が動くためのずれ(光行差)を含む。J2000 の黄道の座標で表す
//  - 現象の決め方は、国立天文台の暦と同じ。合・衝・矩は黄経の差、留は赤経、最大離角は太陽との間の角度で決める
//  - 高さは、その場所の地面から見たもの。空気で光が曲がって浮き上がる分を含む
//  - 確かめ方は tools/planets/check_seen.py
// ============================================================

export type Seen = Exclude<PlanetKind, 'earth'> | 'moon';
export const SEEN: readonly Seen[] = ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
export const isSeen = (kind: string): kind is Seen => (SEEN as readonly string[]).includes(kind);
export const isInner = (kind: Seen): boolean => kind === 'mercury' || kind === 'venus';
export type Planet = Exclude<Seen, 'moon'>;

export const MINUTE = 60000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const J2000 = Date.UTC(2000, 0, 1, 12);
const { PI, abs, asin, atan2, ceil, cos, floor, hypot, min, round, sin, tan } = Math;
const RAD = PI / 180;
const ARC = RAD / 3600; // 1秒角
const TILT = 84381.448 * ARC; // J2000 での、赤道に対する黄道の傾き
const PULL = 1 / 82.30057; // 地球と月を合わせた重さの中の、月の割合
export const SUN_KM = 695700;
export const turned = (angle: number): number => ((angle % 360) + 540) % 360 - 180; // −180〜180度に直す

// ---- 見かけの位置 ------------------------------------------------------------

// 太陽から見た、地球の中心の位置(天文単位)。planetAt が表すのは、地球と月の重心
const moon = new THREE.Vector3();
export const earthAt = (date: number, out = new THREE.Vector3()): THREE.Vector3 => planetAt('earth', date, out).addScaledVector(moonAt(date, moon), -PULL / AU_KM);

// 同じ日時の地球の位置と速さは、使い回す。速さは、光の速さを1とする
const eyes = new Map<number, { at: THREE.Vector3; pace: THREE.Vector3 }>();
function eyeAt(date: number) {
  let eye = eyes.get(date);
  if (!eye) {
    const step = 3 * HOUR;
    const pace = earthAt(date + step).sub(earthAt(date - step)).multiplyScalar((1000 * LIGHT_AU) / (2 * step));
    if (eyes.size > 400) eyes.clear();
    eyes.set(date, (eye = { at: earthAt(date), pace }));
  }
  return eye;
}

interface Apparent {
  way: THREE.Vector3; // 地球の中心から見た向き(長さ1)
  far: number;        // 地球の中心からの距離(天文単位)
  at: THREE.Vector3;  // 光が出たときの、太陽から見た位置(天文単位)
  left: number;       // 光が出た日時
}

export function apparent(kind: Seen | 'sun', date: number): Apparent {
  const { at: eye, pace } = eyeAt(date);
  const at = new THREE.Vector3();
  if (kind === 'moon') { // 月は地球と一緒に動くので、光行差はない
    const way = moonAt(date - 1300);
    const far = way.length() / AU_KM;
    return { way: way.normalize(), far, at: at.copy(eye).addScaledVector(way, far), left: date - 1300 };
  }
  let far = 1;
  let left = date;
  for (let n = 0; n < (kind === 'sun' ? 1 : 3); n++) {
    if (kind !== 'sun') planetAt(kind, left, at);
    far = at.distanceTo(eye);
    left = date - far * LIGHT_AU * 1000;
  }
  return { way: at.clone().sub(eye).divideScalar(far).add(pace).normalize(), far, at, left };
}

const lonOf = ({ x, y }: THREE.Vector3): number => atan2(y, x) / RAD;

// 太陽から見て、東へ何度進んだ所にあるか(黄経の差、−180〜180度)。正は、夕方の空
export const leadOf = (kind: Seen, date: number): number => turned(lonOf(apparent(kind, date).way) - lonOf(apparent('sun', date).way));
// 太陽との間の角度(度)
export const apartOf = (kind: Seen, date: number): number => apparent(kind, date).way.angleTo(apparent('sun', date).way) / RAD;
// 月は、明るさの式を持っていない
export function brightOf(kind: Planet, date: number): number {
  return magnitudeOf(kind, eyeAt(date).at, apparent(kind, date).at, date);
}
// 見かけの直径(秒角)
export const sizeOf = (kind: Seen, far: number): number => (2 * asin(BODIES[kind].equator / (far * AU_KM))) / ARC;
// 光っている部分の割合
export function litOf(kind: Seen, date: number): number {
  const { at } = apparent(kind, date);
  const { at: eye } = eyeAt(date);
  return (1 + cos(at.clone().negate().angleTo(eye.clone().sub(at)))) / 2;
}
// 地球から見た、土星の輪の傾き(度)。正は、北の面が見える
export function openOf(date: number): number {
  const { way, left } = apparent('saturn', date);
  return -asin(poleAt('saturn', left).dot(way)) / RAD;
}

// ---- その日の赤道と春分点 ----------------------------------------------------

// J2000 の黄道の座標から、その日の赤道と春分点の座標(x が春分点、z が天の北極)への回転。歳差は IAU 1976、章動は大きな4項
export function toDate(date: number): THREE.Matrix4 {
  const d = (date - J2000) / DAY;
  const T = d / 36525;
  const [zeta, z, theta] = [[2306.2181, 0.30188, 0.017998], [2306.2181, 1.09468, 0.018203], [2004.3109, -0.42665, -0.041833]]
    .map(([a, b, c]) => (a + (b + c * T) * T) * T * ARC);
  const [node, sun, far] = [125.04452 - 1934.136261 * T, 2 * (280.4665 + 36000.7698 * T), 2 * (218.3165 + 481267.8813 * T)].map((angle) => angle * RAD);
  const nod = (-17.2 * sin(node) - 1.32 * sin(sun) - 0.23 * sin(far) + 0.21 * sin(2 * node)) * ARC;
  const lean = (9.2 * cos(node) + 0.57 * cos(sun) + 0.1 * cos(far) - 0.09 * cos(2 * node)) * ARC;
  const tilt = TILT - 46.815 * T * ARC;
  const turn = (way: 'X' | 'Y' | 'Z', angle: number) => new THREE.Matrix4()[`makeRotation${way}`](angle);
  return turn('X', tilt + lean).multiply(turn('Z', nod)).multiply(turn('X', -tilt))
    .multiply(turn('Z', z)).multiply(turn('Y', -theta)).multiply(turn('Z', zeta)).multiply(turn('X', TILT));
}

// その日の赤経(度)
const risingOf = (kind: Seen, date: number): number => lonOf(apparent(kind, date).way.applyMatrix4(toDate(date)));
// 天の北極と、黄道の北極の向き(J2000)
export const NORTH: Readonly<THREE.Vector3> = equatorial(0, PI / 2, new THREE.Vector3());

// ---- 現象 --------------------------------------------------------------------

export type Happening =
  | '内合' | '外合' | '日面通過' | '東方最大離角' | '西方最大離角' | '最大光度' | '留' // 水星と金星
  | '合' | '西矩' | '衝' | '最接近' | '東矩' | '輪が真横' // 火星より外
  | '新月' | '上弦' | '満月' | '下弦'
  | '並ぶ'; // 2つの惑星が近づいて見える

export interface SkyEvent {
  kind: Seen;
  name: Happening;
  date: number;
  value?: number; // 最大離角と、並ぶときの角度(度)、日面通過のときの太陽の中心からの角度(分角)
  other?: Seen;   // 並ぶ相手
  back?: boolean; // 留で、これから逆行するか
  span?: readonly [start: number, end: number]; // 日面通過の、始まりと終わり(縁どうしが触れる時)
}

type Curve = (date: number) => number;

const SHARP = 2000; // 日時を絞る細かさ(ミリ秒)

// f の符号が変わる日時
export function crossing(f: Curve, from: number, to: number): number {
  const after = f(to) > 0;
  while (to - from > SHARP) {
    const mid = (from + to) / 2;
    if (f(mid) > 0 === after) to = mid;
    else from = mid;
  }
  return (from + to) / 2;
}

// f がいちばん小さくなる日時。黄金比で分けると、1回ごとに、新しく調べるのは1か所で済む
export function lowest(f: Curve, from: number, to: number): number {
  const part = (Math.sqrt(5) - 1) / 2;
  let [a, b] = [to - part * (to - from), from + part * (to - from)];
  let [low, high] = [f(a), f(b)];
  while (to - from > SHARP) {
    if (low < high) {
      [to, b, high] = [b, a, low];
      a = to - part * (to - from);
      low = f(a);
    } else {
      [from, a, low] = [a, b, high];
      b = from + part * (to - from);
      high = f(b);
    }
  }
  return (from + to) / 2;
}

// from から to までを step ごとに調べて、符号が変わる所か、谷の底を、すべて探す。角度の折り返し(大きな飛び)は数えない。
// 調べる日時は、いつも step の倍数にそろえる。同じ現象なら、どの期間から探しても、同じ日時になる
function changes(f: Curve, from: number, to: number, step: number, leap = Infinity): number[] {
  const found: number[] = [];
  let last = floor(from / step) * step;
  let value = f(last);
  for (let at = last + step; last < to; at += step) {
    const next = f(at);
    if (next > 0 !== value > 0 && abs(next - value) < leap) found.push(crossing(f, last, at));
    [last, value] = [at, next];
  }
  return found.filter((date) => date >= from && date < to);
}
function valleys(f: Curve, from: number, to: number, step: number): number[] {
  const found: number[] = [];
  const first = floor(from / step) * step;
  let [a, b] = [f(first - step), f(first)];
  for (let at = first; at < to + step; at += step) {
    const c = f(at + step);
    if (b < a && b <= c) found.push(lowest(f, at - step, at + step));
    [a, b] = [b, c];
  }
  return found.filter((date) => date >= from && date < to);
}

const STRIDE: Record<Seen, number> = { moon: 1, mercury: 2, venus: 4, mars: 5, jupiter: 5, saturn: 5, uranus: 5, neptune: 5 }; // 調べる間隔(日)
const NEXT_TO = 1.5; // 2つの惑星が、これより近づけば「並ぶ」とする(度)
export const GLARE = 12; // 太陽からこれより近ければ、空が明るくて見えない(度)

// 太陽との黄経の差が、ちょうど angle になる日時
export const meetingsOf = (kind: Seen, angle: number, from: number, to: number): number[] => changes((date) => turned(leadOf(kind, date) - angle), from, to, STRIDE[kind] * DAY, 180);
const isNear = (kind: Seen, date: number): boolean => apparent(kind, date).far < apparent('sun', date).far; // 太陽より手前にいるか

// 留。赤経の動く向きが変わる日時
export function stationsOf(kind: Planet, from: number, to: number): { date: number; back: boolean }[] {
  const drift = (date: number) => turned(risingOf(kind, date + 3 * HOUR) - risingOf(kind, date - 3 * HOUR));
  return changes(drift, from, to, STRIDE[kind] * DAY).map((date) => ({ date, back: drift(date + DAY) < 0 }));
}

// from から to までの、kind の現象。早い順。日時は、分に丸める。pairs でなければ、惑星どうしが並ぶ日は調べない
export function eventsOf(kind: Seen, from: number, to: number, pairs = true): SkyEvent[] {
  const step = STRIDE[kind] * DAY;
  const found: SkyEvent[] = [];
  const add = (name: Happening, dates: readonly number[], more: (date: number) => Partial<SkyEvent> | null = () => ({})) => {
    for (const date of dates) {
      const rest = more(date);
      if (rest) found.push({ kind, name, ...rest, date: round((rest.date ?? date) / MINUTE) * MINUTE });
    }
  };
  const meet = (names: readonly (readonly [Happening, number])[]) => { for (const [name, angle] of names) add(name, meetingsOf(kind, angle, from, to)); };
  const early = () => found.sort((a, b) => a.date - b.date);
  if (kind === 'moon') {
    meet([['新月', 0], ['上弦', 90], ['満月', 180], ['下弦', -90]]);
    return early();
  }
  if (isInner(kind)) {
    for (const date of meetingsOf(kind, 0, from, to)) {
      const near = isNear(kind, date);
      add(near ? '内合' : '外合', [date]);
      if (near) add('日面通過', [date], (date) => crossingSun(kind, date));
    }
    for (const date of valleys((date) => -apartOf(kind, date), from, to, step)) add(leadOf(kind, date) > 0 ? '東方最大離角' : '西方最大離角', [date], () => ({ value: apartOf(kind, date) }));
    if (kind === 'venus') add('最大光度', valleys((date) => brightOf(kind, date), from, to, step), (date) => (apartOf(kind, date) > 30 ? { value: brightOf(kind, date) } : null));
  } else {
    meet([['合', 0], ['西矩', -90], ['衝', 180], ['東矩', 90]]);
    if (kind === 'mars') add('最接近', valleys((date) => apparent(kind, date).far, from, to, step), (date) => (abs(leadOf(kind, date)) > 90 ? { value: apparent(kind, date).far } : null));
    if (kind === 'saturn') add('輪が真横', changes(openOf, from, to, step));
  }
  for (const { date, back } of stationsOf(kind, from, to)) add('留', [date], () => ({ back }));
  for (const other of pairs ? SEEN : []) {
    if (other === kind || other === 'moon') continue;
    const gap = (date: number) => gapOf(kind, other, date);
    add('並ぶ', valleys(gap, from, to, min(step, STRIDE[other] * DAY)), (date) => (gap(date) < NEXT_TO && apartOf(kind, date) > GLARE ? { other, value: gap(date) } : null));
  }
  return early();
}

// 2つの天体の間の角度(度)
const gapOf = (one: Seen, other: Seen, date: number): number => apparent(one, date).way.angleTo(apparent(other, date).way) / RAD;

// ---- 空での動きを、1枚の図に収める期間 ------------------------------------------

export interface Span {
  from: number;
  to: number;
  middle: number | null; // 衝か内合。なければ null
}
const AROUND: Partial<Record<Seen, readonly [half: number, piece: number]>> = { mercury: [28, 30], venus: [55, 50], mars: [105, 80], jupiter: [115, 180], saturn: [120, 160] }; // 衝か内合の前後の日数と、そのほかの時期を区切る長さ
// 太陽との並び方が、ひとめぐりする長さ(会合周期、日)
export const lapOf = (kind: Seen): number => (kind === 'moon' ? 29.530589 : 1 / abs(1 / yearOf(kind) - 1 / yearOf('earth')));

// date を含む期間。水星から土星までは、逆行の前後と、そのほかの時期とに分ける。ゆっくり動く天王星と海王星は、合から次の合まで。月は5日
export function spanOf(kind: Seen, date: number): Span {
  if (kind === 'moon') {
    const long = 5 * DAY;
    const from = floor(date / long) * long;
    return { from, to: from + long, middle: null };
  }
  const lap = 1.2 * lapOf(kind) * DAY;
  const split = (dates: readonly number[]): [last: number, next: number] => [Math.max(...dates.filter((one) => one <= date)), min(...dates.filter((one) => one > date))];
  const around = AROUND[kind];
  if (!around) {
    const [from, to] = split(meetingsOf(kind, 0, date - lap, date + lap));
    return { from, to, middle: meetingsOf(kind, 180, from, to)[0] ?? null };
  }
  const [half, piece] = around.map((days) => days * DAY);
  const [last, next] = split(isInner(kind) ? meetingsOf(kind, 0, date - lap, date + lap).filter((one) => isNear(kind, one)) : meetingsOf(kind, 180, date - lap, date + lap));
  for (const middle of [last, next]) if (abs(date - middle) <= half) return { from: middle - half, to: middle + half, middle };
  const long = next - last - 2 * half;
  const count = ceil(long / piece);
  const n = min(count - 1, floor(((date - last - half) / long) * count));
  return { from: last + half + (long * n) / count, to: last + half + (long * (n + 1)) / count, middle: null };
}

// 内合のころ、惑星が太陽の前を通るか
function crossingSun(kind: Seen, around: number): Partial<SkyEvent> | null {
  const gap = (date: number) => apartOf(kind, date) * 60;
  const edge = (date: number) => (asin(SUN_KM / (apparent('sun', date).far * AU_KM)) / RAD) * 60 + sizeOf(kind, apparent(kind, date).far) / 120; // 縁どうしが触れるときの角度
  const date = lowest(gap, around - DAY, around + DAY);
  if (gap(date) > edge(date)) return null;
  const inside = (date: number) => edge(date) - gap(date);
  return { date, value: gap(date), span: [crossing(inside, date - DAY / 2, date), crossing(inside, date, date + DAY / 2)] };
}

// ---- 場所ごとの空 ------------------------------------------------------------

export interface Place {
  id: string;
  name: string;
  lat: number;
  lon: number;
  zone: string; // 時刻の決まり
}
// 緯度・経度と時刻の決まりは、GeoNames(geonamescache 3.0.2)
export const PLACES: readonly Place[] = [
  { id: 'sapporo', name: '札幌', lat: 43.07, lon: 141.35, zone: 'Asia/Tokyo' },
  { id: 'sendai', name: '仙台', lat: 38.27, lon: 140.87, zone: 'Asia/Tokyo' },
  { id: 'tokyo', name: '東京', lat: 35.69, lon: 139.69, zone: 'Asia/Tokyo' },
  { id: 'nagoya', name: '名古屋', lat: 35.18, lon: 136.91, zone: 'Asia/Tokyo' },
  { id: 'osaka', name: '大阪', lat: 34.69, lon: 135.5, zone: 'Asia/Tokyo' },
  { id: 'fukuoka', name: '福岡', lat: 33.6, lon: 130.42, zone: 'Asia/Tokyo' },
  { id: 'naha', name: '那覇', lat: 26.21, lon: 127.68, zone: 'Asia/Tokyo' },
  { id: 'singapore', name: 'シンガポール', lat: 1.29, lon: 103.85, zone: 'Asia/Singapore' },
  { id: 'sydney', name: 'シドニー', lat: -33.87, lon: 151.21, zone: 'Australia/Sydney' },
  { id: 'reykjavik', name: 'レイキャビク', lat: 64.14, lon: -21.9, zone: 'Atlantic/Reykjavik' },
  { id: 'london', name: 'ロンドン', lat: 51.51, lon: -0.13, zone: 'Europe/London' },
  { id: 'paris', name: 'パリ', lat: 48.85, lon: 2.35, zone: 'Europe/Paris' },
  { id: 'newyork', name: 'ニューヨーク', lat: 40.71, lon: -74.01, zone: 'America/New_York' },
];

// 出入りの時の、中心の高さ(度)。空気で光が曲がって、地平線では34分角だけ浮き上がって見える。太陽は、上の縁で決める
export const EDGE = -34 / 60;
export const SUN_EDGE = EDGE - 16 / 60;

// 空気で浮き上がる分を足した高さ(度)。Saemundsson の式。地平線の下では、少しずつ0に戻す
export function lifted(high: number): number {
  const at = Math.max(high, -1);
  return high + (1.02 / tan((at + 10.3 / (at + 5.11)) * RAD) / 60) * (high < -1 ? Math.max(0, 1 + (high + 1) / 3) : 1);
}

// 東経 lon 度での、恒星時(ラジアン)。真南に見える赤経
export function starTime(lon: number, date: number): number {
  const d = (date - J2000) / DAY;
  return ((280.46061837 + 360.98564736629 * d + 0.000387933 * (d / 36525) ** 2 + lon) % 360) * RAD;
}

// 地球の上の1つの場所から見た空。date の前後の数日に使う
export class Ground {
  private readonly turn: THREE.Matrix4;
  private readonly flat: readonly [out: number, north: number]; // 地球の中心からの位置。自転の軸からの離れと、赤道の面からの高さ(km)

  constructor(readonly place: Place, date: number) {
    this.turn = toDate(date);
    const { equator, polar } = BODIES.earth;
    const [c, s] = [cos(place.lat * RAD), sin(place.lat * RAD)];
    const long = equator ** 2 / hypot(equator * c, polar * s);
    this.flat = [long * c, long * (polar / equator) ** 2 * s];
  }

  // その日時の、天頂と、真北の地平線の向き(J2000 の黄道)
  axes(date: number): { zenith: THREE.Vector3; north: THREE.Vector3 } {
    const hour = starTime(this.place.lon, date);
    const [c, s] = [cos(this.place.lat * RAD), sin(this.place.lat * RAD)];
    const back = this.turn.clone().transpose();
    return { zenith: new THREE.Vector3(c * cos(hour), c * sin(hour), s).applyMatrix4(back), north: new THREE.Vector3(-s * cos(hour), -s * sin(hour), c).applyMatrix4(back) };
  }

  // 向き way(J2000 の黄道)、距離 far(天文単位)の物の、高さと方位(度。北が0、東が90)。空気で浮き上がる分は含まない
  look(way: THREE.Vector3, far: number, date: number): { high: number; turn: number } {
    const { x, y, z } = way.clone().applyMatrix4(this.turn).multiplyScalar(far * AU_KM);
    const hour = starTime(this.place.lon, date);
    const [c, s] = [cos(this.place.lat * RAD), sin(this.place.lat * RAD)];
    const [ahead, east, north] = [x * cos(hour) + y * sin(hour) - this.flat[0], y * cos(hour) - x * sin(hour), z - this.flat[1]];
    const [up, toNorth] = [ahead * c + north * s, north * c - ahead * s];
    return { high: atan2(up, hypot(east, toNorth)) / RAD, turn: (atan2(east, toNorth) / RAD + 360) % 360 };
  }

  see(kind: Seen | 'sun', date: number): { high: number; turn: number } {
    const { way, far } = apparent(kind, date);
    return this.look(way, far, date);
  }
}
