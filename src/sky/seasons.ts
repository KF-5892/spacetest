import * as THREE from 'three';
import type { Legend } from '../world/charted';
import { solarDay } from './almanac';
import { AU_KM, BODIES, homeOf, isMoon, isSatellite } from './bodies';
import type { BodyKind, PlanetKind } from './bodies';
import { figureOf } from './geodesy';
import { moonAt, orbitNormal, orbitOf, planetAt, poleAt, primeAt, turnsBack, yearOf } from './orbits';

// ============================================================
// 季節と、日の当たり方(FR-83)。位置と自転の軸の計算(orbits.ts)だけから求める。確かめ方は tools/planets/check_seasons.py
//  - 緯度は、地面に垂直な向きから測る。日の当たり方は、地面の向きで決まるため。地図の緯度からは、uprightOf で直す
//  - 日光の強さは、大気の上での値。雲・塵・山の影と、土星の輪の影は考えない
//  - 1日は、昼と夜の1回り(太陽日)。時刻は、太陽がいちばん高くなるときを12時として、1日を24に分けて数える
// ============================================================

const { degToRad, radToDeg, clamp } = THREE.MathUtils;
const FLUX = 1361;     // 1天文単位での、太陽に向いた1 m2に届く光(W)。国際天文学連合が決めた値
const SUN_KM = 695700; // 太陽の半径
const BENT = 34 / 60;  // 地球で、空気が光を曲げて、地平線の太陽を持ち上げる角度(度)
const PULL = 1 / 82.3; // 地球と月の重心から、地球の中心までの長さ。月までの距離に対する割合

// 日光の色。0から、その天体の1年でいちばん多い値まで。明るさだけを、同じ幅で上げる
export const SUN_COLORS: Legend['colors'] = [
  [0, '#2a200d'], [0.15, '#4e3805'], [0.3, '#725200'], [0.45, '#986e02'], [0.6, '#bf8b00'], [0.75, '#e5ab27'], [0.88, '#ffce71'], [1, '#fff2db'],
];
// 1年でいちばん多い値に対する割合から、色(赤・緑・青、0〜255)を求める
export function sunColor(share: number): [number, number, number] {
  const n = Math.max(1, SUN_COLORS.findIndex(([at]) => at >= Math.min(1, share)));
  const [[low, from], [high, to]] = [SUN_COLORS[n - 1], SUN_COLORS[n]];
  return [1, 3, 5].map((i) => Math.round(THREE.MathUtils.mapLinear(Math.min(1, share), low, high, parseInt(from.slice(i, i + 2), 16), parseInt(to.slice(i, i + 2), 16)))) as [number, number, number];
}
// 季節の変わり目と、そこから始まる季節。北半球での呼び方で、季節の角度の90度ごと
export const TURNS = ['春分', '夏至', '秋分', '冬至'] as const;
export const SEASONS = [['春', '#2f9f83'], ['夏', '#cb8f12'], ['秋', '#b04a3c'], ['冬', '#5f8be4']] as const;
export const seasonOf = (turn: number, south = false): string => SEASONS[(Math.floor(turn / 90) + (south ? 2 : 0)) % 4][0];

export interface Sun {
  date: number;
  lat: number;  // 太陽が真上に来る地点(度)
  lon: number;
  au: number;   // 太陽からの距離(天文単位)
  turn: number; // 季節の角度(度)。北半球の春分が0、夏至が90、秋分が180、冬至が270
  flux: number; // 太陽に向いた1 m2に届く光(W)
}

const [S, P, X, N, V, W] = Array.from({ length: 6 }, () => new THREE.Vector3());

export function sunAt(kind: BodyKind, date: number): Sun {
  const home = homeOf(kind);
  const au = planetAt(home, date, S).length();
  S.divideScalar(-au); // 太陽の向き
  poleAt(kind, date, P);
  primeAt(kind, date, X);
  orbitNormal(home, date, N);
  V.crossVectors(P, N).normalize(); // 北半球の春分に、太陽が見える向き
  W.crossVectors(N, V);
  const turn = radToDeg(Math.atan2(S.dot(W), S.dot(V)));
  return {
    date, au, lat: radToDeg(Math.asin(clamp(S.dot(P), -1, 1))), lon: radToDeg(Math.atan2(S.dot(N.crossVectors(P, X)), S.dot(X))),
    turn: turn < 0 ? turn + 360 : turn, flux: FLUX / au ** 2,
  };
}

// 地図の緯度を、地面に垂直な向きから測った緯度に直す(back なら、その逆)。火星や衛星の地図では、緯度を中心から測るので、
// つぶれている分だけ違う(火星で最大0.3度、フォボスとダイモスで最大16〜17度)。細長い衛星では、赤道の長い半径と短い半径の間をとる
export function uprightOf(kind: BodyKind, lat: number, back = false): number {
  const { equator, across = equator, polar } = BODIES[kind];
  const bulge = figureOf(kind).graphic ? 1 : (equator * across) / polar ** 2;
  return radToDeg(Math.atan((back ? 1 / bulge : bulge) * Math.tan(degToRad(lat))));
}

// 自転が、北から見て時計回りか。そのような天体では、太陽は西から昇る
export const backward = (kind: BodyKind): boolean => (isSatellite(kind) ? turnsBack(kind) : BODIES[kind].spin[1] < 0);

// 軌道に対する、自転の軸の傾き(度)。太陽が真上に来る緯度は、この幅で南北に動く。逆向きに回る天体でも、90度以下で表す
export function leanOf(kind: BodyKind, date: number): number {
  return radToDeg(poleAt(kind, date, P).angleTo(orbitNormal(homeOf(kind), date, N)));
}

// 1年(ミリ秒)。衛星では、惑星の1年
export const yearMs = (kind: BodyKind): number => yearOf(homeOf(kind)) * 86400000;

const around = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180; // -180〜180度に直す

// after より後で、季節の角度が初めて turn(度)になる日時
export function turnTime(kind: BodyKind, turn: number, after: number): number {
  const rate = 360 / yearMs(kind);
  let date = after + ((((turn - sunAt(kind, after).turn) % 360) + 360) % 360) / rate;
  for (let n = 0; n < 60; n++) {
    const off = around(turn - sunAt(kind, date).turn) / rate;
    date += off;
    if (Math.abs(off) < 1000) break;
  }
  return date > after + 1000 ? date : turnTime(kind, turn, after + 0.5 * yearMs(kind));
}

// date を含む1年。北半球の春分から、次の春分まで
export interface Year {
  turns: readonly number[]; // 春分・夏至・秋分・冬至・次の春分の日時
  near: number | null;      // 太陽にいちばん近づく日時と、遠ざかる日時。この1年になければ null
  far: number | null;
}
export function yearAt(kind: BodyKind, date: number): Year {
  const year = yearMs(kind);
  let start = turnTime(kind, 0, date - 1.3 * year); // 軸の向きが動く天体(月とトリトン)では、公転の1年と、1割ほど違う
  for (let next = start; next <= date; next = turnTime(kind, 0, start + 0.1 * year)) start = next;
  const turns = [start];
  for (const turn of [90, 180, 270, 0]) turns.push(turnTime(kind, turn, turns[turns.length - 1] + 0.01 * year));
  const [near, far] = [false, true].map((away) => valleys(kind, start, turns[4], away).reduce((best: Valley | null, one) => (best && best.depth < one.depth ? best : one), null)?.at ?? null);
  return { turns, near, far };
}

// 太陽からの距離(天文単位)。地球は、月に引かれて揺れる分も入れる。近日点の日が、2日ほどずれるため
function gap(home: PlanetKind, date: number): number {
  planetAt(home, date, S);
  return (home === 'earth' ? S.addScaledVector(moonAt(date, X), -PULL / AU_KM) : S).length();
}

// from から to までの間に、太陽にいちばん近づく日時(far なら、いちばん遠ざかる日時)の候補。
// 遠い惑星では、太陽が木星などに引かれて揺れるので、距離が小さく波打ち、いくつも見つかる。depth が小さいほど、近い(遠い)
function valleys(kind: BodyKind, from: number, to: number, far: boolean): { at: number; depth: number }[] {
  const home = homeOf(kind);
  const off = (date: number) => (far ? -1 : 1) * gap(home, date);
  const steps = Math.ceil((48 * (to - from)) / yearMs(kind));
  const step = (to - from) / steps;
  const rough = Array.from({ length: steps + 3 }, (_, n) => off(from + (n - 1) * step));
  const found: { at: number; depth: number }[] = [];
  for (let n = 1; n < steps + 2; n++) {
    if (rough[n - 1] < rough[n] || rough[n + 1] < rough[n]) continue;
    let [a, b] = [from + (n - 2) * step, from + n * step]; // 谷をはさんで、詰めていく
    while (b - a > 60000) {
      const [p, q] = [a + (b - a) / 3, b - (b - a) / 3];
      if (off(p) < off(q)) b = q;
      else a = p;
    }
    if (a > from && a < to) found.push({ at: a, depth: off(a) });
  }
  return found;
}
type Valley = ReturnType<typeof valleys>[number];

// after より後で、太陽に初めて、いちばん近づく日時。far なら、いちばん遠ざかる日時
export function nearTime(kind: BodyKind, after: number, far = false): number {
  const year = yearMs(kind);
  return valleys(kind, after, after + 1.04 * year, far).reduce((best, one) => (one.depth < best.depth && one.at - best.at < 0.9 * year ? one : best)).at;
}

// 昼の長さの半分を、天体の回る角度(ラジアン)で表す。0なら1日じゅう夜、π なら1日じゅう昼。
// 太陽の上の縁が地平線に出ている間を昼とし、地球では、空気が光を曲げる分も入れる
export function halfDay(kind: BodyKind, { lat: sun, au }: Sun, lat: number): number {
  return arc(sun, lat, -radToDeg(SUN_KM / (au * AU_KM)) - (kind === 'earth' ? BENT : 0));
}

// 太陽が、高さ low(度)より上にある間の、半分の角度
function arc(sun: number, lat: number, low: number): number {
  const [s, l] = [degToRad(sun), degToRad(clamp(lat, -89.9999, 89.9999))];
  return Math.acos(clamp((Math.sin(degToRad(low)) - Math.sin(l) * Math.sin(s)) / (Math.cos(l) * Math.cos(s)), -1, 1));
}

// 1日じゅう昼(full)か、1日じゅう夜になる所の、端の緯度。なければ null
export function edgeOf(kind: BodyKind, sun: Sun, full: boolean): number | null {
  const all = (lat: number) => halfDay(kind, sun, lat) === (full ? Math.PI : 0);
  let [inside, outside] = [sun.lat >= 0 === full ? 90 : -90, 0];
  if (!all(inside)) return null;
  for (let n = 0; n < 24; n++) {
    const middle = (inside + outside) / 2;
    if (all(middle)) inside = middle;
    else outside = middle;
  }
  return inside;
}

// 水平な地面が、いま受けている日光(W/m2)
export function lightAt({ lat: sun, lon: noon, flux }: Sun, lat: number, lon: number): number {
  const [s, l] = [degToRad(sun), degToRad(lat)];
  return flux * Math.max(0, Math.sin(l) * Math.sin(s) + Math.cos(l) * Math.cos(s) * Math.cos(degToRad(lon - noon)));
}

// 1日の平均の日光(W/m2)。水星のほかは、経度によらない
export function dailySun({ lat: sun, flux }: Sun, lat: number): number {
  const [s, l, h] = [degToRad(sun), degToRad(lat), arc(sun, lat, 0)];
  return (flux / Math.PI) * (h * Math.sin(l) * Math.sin(s) + Math.cos(l) * Math.cos(s) * Math.sin(h));
}

// 1年の平均の日光(W/m2)
export function yearlySun(kind: BodyKind, date: number, lat: number): number {
  if (slow(kind)) return slowSun().around(lat);
  const COUNT = 360;
  let sum = 0;
  for (let n = 0; n < COUNT; n++) sum += dailySun(sunAt(kind, date + (yearMs(kind) * n) / COUNT), lat);
  return sum / COUNT;
}

// 衛星が惑星の影に入る間(食)の半分を、衛星の回る角度(ラジアン)で表す。影に入らなければ0。
// 影は、太陽から見た惑星の形の筒とみなす。衛星は、赤道の真上を、同じ面をいつも惑星に向けて回るとする。
// 月の食は、年に数回しか起きないので、0とする
export function shadeOf(kind: BodyKind, { lat }: Sun): number {
  if (!isMoon(kind) || kind === 'moon') return 0;
  const { equator, polar } = BODIES[homeOf(kind)];
  const [far, rise, flat] = [(orbitOf(kind) / equator) ** 2, Math.sin(degToRad(lat)) ** 2, (polar / equator) ** 2];
  const edge = (far - 1) / (far * (1 - rise / (flat * (1 - rise) + rise))); // 影のふちを通るときの、角度の余弦の2乗
  return edge > 0 && edge < 1 ? Math.acos(Math.sqrt(edge)) : 0;
}

// 食がなければ日が当たっていた範囲。太陽が真上に来る経度から測った角度(ラジアン)で返す。half は、昼の長さの半分。
// 食は、惑星に向いた側(経度0度)の、正午ごろに起きる
function missed(lon: number, half: number, shade: number): [from: number, to: number][] {
  return [-1, 0, 1]
    .map((n) => 2 * Math.PI * n - degToRad(lon))
    .map((noon): [number, number] => [Math.max(noon - shade, -half), Math.min(noon + shade, half)])
    .filter(([from, to]) => to > from);
}
// 食で減る分の、1日の平均の日光(W/m2)
export function lostSun(sun: Sun, lat: number, lon: number, shade: number): number {
  const [s, l] = [degToRad(sun.lat), degToRad(lat)];
  const [up, out] = [Math.sin(l) * Math.sin(s), Math.cos(l) * Math.cos(s)];
  return (sun.flux / (2 * Math.PI)) * missed(lon, arc(sun.lat, lat, 0), shade).reduce((sum, [from, to]) => sum + up * (to - from) + out * (Math.sin(to) - Math.sin(from)), 0);
}
// 昼のうち、食で暗くなる分の角度(ラジアン)
export const lostDay = (lon: number, half: number, shade: number): number => missed(lon, half, shade).reduce((sum, [from, to]) => sum + to - from, 0);

// 1日の長さ(時間)
export const dayOf = solarDay;

// 1日の平均の日光が、1年のうちでいちばん多くなる所の値(W/m2)
export function peakOf(kind: BodyKind, date: number): number {
  if (slow(kind)) return Math.max(...slowSun().mean);
  let most = 0;
  for (let n = 0; n < 90; n++) {
    const sun = sunAt(kind, date + (yearMs(kind) * n) / 90);
    for (let lat = -90; lat <= 90; lat += 2) most = Math.max(most, dailySun(sun, lat));
  }
  return most;
}

// 水星は、太陽のまわりを2周する間に、1日が過ぎる。近日点で太陽が真上に来る経度(0度と180度)ほど、受ける光が多い。
// 1日の平均を、経度と緯度の升目で求める
export const slow = (kind: BodyKind): kind is 'mercury' => kind === 'mercury';
export class Slow {
  static readonly WIDE = 72; // 5度ごと
  static readonly TALL = 37;
  readonly mean = new Float32Array(Slow.WIDE * Slow.TALL); // 北極から、経度-180度から

  constructor(date: number) {
    const STEPS = 704; // 1日を、4時間ごとに
    const long = dayOf('mercury') * 3600000;
    const { mean } = this;
    for (let n = 0; n < STEPS; n++) {
      const { lat: sun, lon, flux } = sunAt('mercury', date + (long * n) / STEPS);
      const [up, out] = [Math.sin(degToRad(sun)), Math.cos(degToRad(sun))];
      for (let i = 0; i < Slow.TALL; i++) {
        const l = degToRad(90 - 5 * i);
        const [y, r] = [Math.sin(l) * up, Math.cos(l) * out];
        for (let j = 0; j < Slow.WIDE; j++) mean[i * Slow.WIDE + j] += (flux * Math.max(0, y + r * Math.cos(degToRad(5 * j - 180 - lon)))) / STEPS;
      }
    }
  }

  at(lat: number, lon: number): number {
    const [x, y] = [(lon + 180) / 5, (90 - lat) / 5];
    const [i, j] = [Math.min(Math.floor(y), Slow.TALL - 2), Math.floor(x)];
    const read = (row: number, col: number) => this.mean[row * Slow.WIDE + (col % Slow.WIDE)];
    const { lerp } = THREE.MathUtils;
    return lerp(lerp(read(i, j), read(i, j + 1), x - j), lerp(read(i + 1, j), read(i + 1, j + 1), x - j), y - i);
  }

  // その緯度をひとまわりした平均
  around(lat: number): number {
    let sum = 0;
    for (let j = 0; j < Slow.WIDE; j++) sum += this.at(lat, 5 * j - 180);
    return sum / Slow.WIDE;
  }
}
// 1日がちょうど公転の2回分なので、模様は年によらない(1950〜2050年の差は0.15%以内)。1回だけ計算する
let still: Slow | null = null;
export const slowSun = (): Slow => (still ??= new Slow(Date.UTC(2000, 0, 1)));
