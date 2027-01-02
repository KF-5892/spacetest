import * as THREE from 'three';
import { AU_KM, BODIES, LIGHT_SPEED, MOONS, PLANETS, density, escape, gravity, homeOf, isMoon, isSatellite, massOf, rotation } from './bodies';
import type { BodyKind, MoonKind, PlanetKind } from './bodies';
import { VISITS } from './crafts';
import { toCsv } from './csv';
import { INSIDES, interiorOf } from './interiors';
import { SUMS, isMagnet, pauseOf } from './magnetism';
import { magnitudeOf } from './magnitude';
import {
  FIRST_DATE, LAST_DATE, eccentricity, inclination, meanDistance, monthOf, obliquity, orbitOf, planetAt, satelliteAt, yearOf,
} from './orbits';
import { SATELLITES } from './satellites';
import type { Sky } from './stars';

// 画面と天体の位置に使う日時。rate は、実際の1秒の間に進める秒数
export class Clock {
  date = Date.now();
  rate = 1;
  still = false; // 実際の時間の流れを止める。実習(FR-84)で、手順の間に空や影が動かないように

  tick(dt: number): void {
    if (!this.still || this.rate !== 1) this.set(this.date + dt * 1000 * this.rate);
  }

  set(date: number): void {
    this.date = Math.min(LAST_DATE, Math.max(FIRST_DATE, date));
  }
}

export const LIGHT_AU = AU_KM / LIGHT_SPEED; // 光が1天文単位を進む時間(秒)
type Compared = PlanetKind | 'moon'; // 惑星の表では、月も惑星とならべる
export const ALL: readonly Compared[] = [...PLANETS.slice(0, 3), 'moon', ...PLANETS.slice(3)];

// 太陽から見た位置(天文単位)。惑星が、衛星と共通の重心のまわりを回る揺れは無視する(地球で、最大約4700km)
export function whereIs(kind: BodyKind, date: number, out = new THREE.Vector3()): THREE.Vector3 {
  return isMoon(kind) ? satelliteAt(kind, date, out).divideScalar(AU_KM).add(planetAt(homeOf(kind), date)) : planetAt(kind, date, out);
}

export interface Sight {
  kind: Compared;
  sun: number;            // 太陽からの距離(天文単位)
  earth: number | null;   // 地球からの距離
  size: number;           // 地球から見た直径(秒角)
  apart: number;          // 太陽から何度離れて見えるか。東(夕方の空)が正
  lit: number;            // 光っている部分の割合
  way: THREE.Vector3;     // 地球から見た向き
  magnitude: number | null; // 地球から見た明るさ(等級)。月の式は持っていない
}

// その日時の、天体の見え方
export function sightsAt(date: number): Sight[] {
  const earth = planetAt('earth', date);
  return ALL.map((kind) => {
    const at = whereIs(kind, date);
    if (kind === 'earth') return { kind, sun: at.length(), earth: null, size: 0, apart: 0, lit: 1, way: at, magnitude: null };
    const way = at.clone().sub(earth);
    const far = way.length();
    const toSun = earth.clone().negate();
    const side = Math.sign(toSun.x * way.y - toSun.y * way.x) || 1; // 黄道の北から見て反時計回りが東
    const alpha = at.clone().negate().angleTo(way.clone().negate());
    return {
      kind, sun: at.length(), earth: far,
      size: (2 * BODIES[kind].equator / (far * AU_KM)) * 206264.8,
      apart: side * THREE.MathUtils.radToDeg(toSun.angleTo(way)),
      lit: (1 + Math.cos(alpha)) / 2,
      way: way.divideScalar(far), magnitude: kind === 'moon' ? null : magnitudeOf(kind, earth, at, date),
    };
  });
}

const comma = (x: number, digits = 0) => x.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const plain = (x: number, digits: number) => x.toFixed(digits);
const short = (x: number) => comma(Number(x.toPrecision(3)), Math.max(0, 2 - Math.floor(Math.log10(x)))); // 有効数字3桁

// 惑星どうしや衛星どうしを比べる表。値は、表と CSV の両方に使う
export interface Fact<K extends BodyKind = Compared> {
  title: string;
  unit: string;
  value(kind: K): number | string | null;
  show?(value: number): string;
}

const asPlanet = (kind: Compared): PlanetKind | null => (kind === 'moon' ? null : kind);
// 1日の長さ(時間)。太陽が真上に来てから、次に来るまで
export function solarDay(kind: BodyKind): number {
  return Math.abs(24 / (isSatellite(kind) ? 1 / monthOf(kind) - 1 / yearOf(homeOf(kind)) : 24 / rotation(kind) - 1 / yearOf(homeOf(kind))));
}

// 自転軸の傾き(度)。逆向きの自転は、90度を超える角度で表す。月は、地球を回る軌道からの傾き
function tilt(kind: Compared): number {
  if (kind === 'moon') return 6.7;
  const angle = obliquity(kind, Date.UTC(2000, 0, 1));
  return rotation(kind) < 0 ? 180 - angle : angle;
}

export const FACTS: readonly Fact[] = [
  { title: '赤道半径', unit: 'km', value: (k) => BODIES[k].equator, show: (x) => comma(x) },
  { title: '質量', unit: '10²⁴ kg', value: massOf, show: (x) => (x >= 100 ? comma(x) : plain(x, x < 0.1 ? 4 : 3)) },
  { title: '密度', unit: 'g/cm³', value: density, show: (x) => plain(x, 2) },
  { title: '重力', unit: 'm/s²', value: gravity, show: (x) => plain(x, 2) },
  { title: '脱出速度', unit: 'km/s', value: escape, show: (x) => plain(x, x < 10 ? 2 : 1) },
  { title: '太陽から(平均)', unit: '天文単位', value: (k) => (asPlanet(k) ? meanDistance(asPlanet(k)!) : 1), show: (x) => plain(x, x < 10 ? 3 : 2) },
  { title: '公転の周期', unit: '日', value: (k) => (asPlanet(k) ? yearOf(asPlanet(k)!) : 27.3217), show: (x) => comma(x, x < 1000 ? 1 : 0) },
  { title: '軌道のつぶれ方(離心率)', unit: '', value: (k) => (asPlanet(k) ? eccentricity(asPlanet(k)!) : 0.055), show: (x) => plain(x, 3) },
  { title: '軌道の傾き', unit: '度', value: (k) => (asPlanet(k) ? inclination(asPlanet(k)!) : 5.1), show: (x) => plain(x, 1) },
  { title: '自転の周期', unit: '時間', value: rotation, show: (x) => comma(x, 1).replace('-', '−') },
  { title: '1日(昼と夜)', unit: '時間', value: solarDay, show: (x) => comma(x, 1) },
  { title: '自転軸の傾き', unit: '度', value: tilt, show: (x) => plain(x, x < 0.1 ? 2 : 1) },
  { title: '中心の圧力', unit: 'GPa。計算', value: (k) => interiorOf(k).look(0).pressure, show: short },
  { title: '慣性モーメント係数', unit: '測定。小さいほど、重い物が中心に集まる', value: (k) => INSIDES[k].inertia?.[0] ?? null, show: (x) => plain(x, 3) },
  { title: '磁場の強さ(平均)', unit: 'µT。地表か、1気圧の高さ', value: (k) => (isMagnet(k) ? SUMS[k].mean / 1000 : k === 'moon' ? '岩に残るだけ' : 'なし'), show: short },
  { title: '磁石としての大きさ', unit: '地球 = 1', value: (k) => (isMagnet(k) && SUMS[k].moment ? SUMS[k].moment / SUMS.earth.moment! : null), show: short },
  { title: '磁場の軸の傾き', unit: '度。自転の軸から', value: (k) => (!isMagnet(k) ? null : SUMS[k].bound ? `${SUMS[k].bound}未満` : SUMS[k].tilt), show: (x) => plain(x, 1) },
  { title: '磁気圏の端', unit: '半径 = 1。太陽の側', value: (k) => (isMagnet(k) ? pauseOf(k) : null) },
  { title: '衛星の数', unit: '', value: (k) => (k === 'moon' ? null : BODIES[k].moons) },
  { title: '輪', unit: '', value: (k) => BODIES[k].ring },
  { title: '天の北極に近い星', unit: '3.5等まで', value: (k) => BODIES[k].star },
  { title: '探査機が初めて訪れた年', unit: '', value: (k) => (k === 'earth' ? null : VISITS[k][0]) },
  { title: '訪れた探査機', unit: '機。2026年まで', value: (k) => (k === 'earth' ? null : VISITS[k][1]) },
  { title: 'いま調べている探査機', unit: '機。2027年1月', value: (k) => (k === 'earth' ? null : VISITS[k][2]) },
  { title: '気温', unit: '', value: (k) => BODIES[k].heat },
  { title: '空気', unit: '', value: (k) => BODIES[k].air },
  { title: '地面の気圧', unit: '', value: (k) => BODIES[k].press },
];

// 衛星どうしを比べる表
export const MOON_FACTS: readonly Fact<MoonKind>[] = [
  { title: '惑星', unit: '', value: (k) => BODIES[homeOf(k)].name },
  { title: '平均の半径', unit: 'km', value: (k) => BODIES[k].mean, show: (x) => comma(x, x < 1000 ? 1 : 0) },
  { title: '惑星の中心から(平均)', unit: '万 km', value: (k) => orbitOf(k) / 1e4, show: (x) => comma(x, x < 10 ? 2 : 1) },
  { title: '惑星を回る周期', unit: '日', value: monthOf, show: (x) => plain(x, x < 10 ? 3 : 2) },
  { title: '軌道のつぶれ方(離心率)', unit: '', value: (k) => (k === 'moon' ? 0.055 : SATELLITES[k].shape[0]), show: (x) => plain(x, 4) },
  { title: '軌道の傾き', unit: '度。惑星の赤道から', value: (k) => (k === 'moon' ? '18.3〜28.6' : SATELLITES[k].shape[1]), show: (x) => plain(x, 1) },
  { title: '質量', unit: '10²⁰ kg', value: (k) => 1e4 * massOf(k), show: (x) => (x >= 1 ? plain(x, x >= 100 ? 0 : 2) : x >= 0.01 ? plain(x, 3) : plain(x, 6)) },
  { title: '密度', unit: 'g/cm³', value: density, show: (x) => plain(x, 2) },
  { title: '重力', unit: 'm/s²', value: gravity, show: (x) => plain(x, x < 0.1 ? 4 : 2) },
  { title: '脱出速度', unit: 'km/s', value: escape, show: (x) => plain(x, x < 0.1 ? 4 : 2) },
  { title: '中心の圧力', unit: 'MPa。計算', value: (k) => 1000 * interiorOf(k).look(0).pressure, show: short },
  { title: '慣性モーメント係数', unit: '測定', value: (k) => INSIDES[k].inertia?.[0] ?? null, show: (x) => plain(x, 3) },
  { title: '自分で作る磁場', unit: 'µT。平均', value: (k) => (k === 'ganymede' ? SUMS[k].mean / 1000 : null), show: short },
  { title: '反射する光の割合', unit: '', value: (k) => (k === 'moon' ? null : BODIES[k].shine), show: (x) => plain(x, 2) },
  { title: '気温', unit: '', value: (k) => BODIES[k].heat || null },
  { title: '空気', unit: '', value: (k) => BODIES[k].air || null },
  { title: '見つけた人', unit: '', value: (k) => (k === 'moon' ? null : BODIES[k].found) },
];

export function factText<K extends BodyKind>(fact: Fact<K>, kind: K): string {
  const value = fact.value(kind);
  return value === null ? '─' : typeof value === 'number' ? (fact.show ? fact.show(value) : String(value)) : value;
}

function listCsv<K extends BodyKind>(kinds: readonly K[], facts: readonly Fact<K>[]): string {
  return toCsv([
    ['天体', ...facts.map(({ title, unit }) => (unit ? `${title}(${unit})` : title))],
    ...kinds.map((kind) => [BODIES[kind].name, ...facts.map((fact) => {
      const value = fact.value(kind);
      return value === null ? '' : typeof value === 'number' ? Number(value.toPrecision(6)) : value;
    })]),
  ]);
}
export const factsCsv = (): string => listCsv(ALL, FACTS);
export const moonFactsCsv = (): string => listCsv(MOONS, MOON_FACTS);

// sky は、星座を調べるための星のデータ。まだ届いていなければ null で、その欄は空になる
export function sightsCsv(date: number, sky: Sky | null): string {
  return toCsv([
    ['日時(世界時)', '天体', '太陽からの距離(天文単位)', '地球からの距離(天文単位)', '光の届く時間(秒)', '見かけの直径(秒角)', '太陽からの離角(度。東が正)', '光っている割合', '明るさ(等級)', '星座'],
    ...sightsAt(date).map(({ kind, sun, earth, size, apart, lit, way, magnitude }) => [
      new Date(date).toISOString().slice(0, 16).replace('T', ' '), BODIES[kind].name, sun.toFixed(5),
      ...(earth === null ? ['', '', '', '', '', '', ''] : [
        earth.toFixed(5), (earth * LIGHT_AU).toFixed(1), size.toFixed(2), apart.toFixed(2), lit.toFixed(3), magnitude?.toFixed(1) ?? '', sky?.at(way).name ?? '',
      ]),
    ]),
  ]);
}

// 距離の読み方。1億km以上は億、1万km以上は万で書く
export function distanceText(km: number): string {
  if (km >= 1e8) return `${(km / 1e8).toFixed(km >= 1e9 ? 1 : 2)}億 km`;
  if (km >= 1e4) return `${(km / 1e4).toFixed(km >= 1e6 ? 0 : 1)}万 km`;
  return `${comma(km, km < 99.95 ? 1 : 0)} km`;
}

export function lightText(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}秒`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒`.replace('60秒', '59秒');
  return `${Math.floor(minutes / 60)}時間${minutes % 60}分`;
}
