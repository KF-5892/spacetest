import * as THREE from 'three';
import { AU_KM, BODIES, LIGHT_SPEED, PLANETS, density, escape, gravity, rotation } from './bodies';
import type { BodyKind, PlanetKind } from './bodies';
import { MASS } from './elements';
import { magnitudeOf } from './magnitude';
import { FIRST_DATE, LAST_DATE, eccentricity, inclination, meanDistance, moonAt, obliquity, planetAt, yearOf } from './orbits';
import type { Sky } from './stars';

// 画面と天体の位置に使う日時。rate は、実際の1秒の間に進める秒数
export class Clock {
  date = Date.now();
  rate = 1;

  tick(dt: number): void {
    this.set(this.date + dt * 1000 * this.rate);
  }

  set(date: number): void {
    this.date = Math.min(LAST_DATE, Math.max(FIRST_DATE, date));
  }
}

export const LIGHT_AU = AU_KM / LIGHT_SPEED; // 光が1天文単位を進む時間(秒)
export const ALL: readonly BodyKind[] = [...PLANETS.slice(0, 3), 'moon', ...PLANETS.slice(3)];

// 太陽から見た位置(天文単位)。月は、地球と月の重心のまわりを回る地球の揺れを無視する(最大で約4700km)
export function whereIs(kind: BodyKind, date: number, out = new THREE.Vector3()): THREE.Vector3 {
  if (kind !== 'moon') return planetAt(kind, date, out);
  return moonAt(date, out).divideScalar(AU_KM).add(planetAt('earth', date));
}

export interface Sight {
  kind: BodyKind;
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

// 惑星どうしを比べる表。値は、表と CSV の両方に使う
export interface Fact {
  title: string;
  unit: string;
  value(kind: BodyKind): number | string | null;
  show?(value: number): string;
}

const asPlanet = (kind: BodyKind): PlanetKind | null => (kind === 'moon' ? null : kind);
// 1日の長さ(時間)。太陽が真上に来てから、次に来るまで
export function solarDay(kind: BodyKind): number {
  const year = kind === 'moon' ? yearOf('earth') : yearOf(kind);
  return Math.abs(24 / (24 / rotation(kind) - 1 / year));
}

// 自転軸の傾き(度)。逆向きの自転は、90度を超える角度で表す。月は、地球を回る軌道からの傾き
function tilt(kind: BodyKind): number {
  if (kind === 'moon') return 6.7;
  const angle = obliquity(kind, Date.UTC(2000, 0, 1));
  return rotation(kind) < 0 ? 180 - angle : angle;
}

export const FACTS: readonly Fact[] = [
  { title: '赤道半径', unit: 'km', value: (k) => BODIES[k].equator, show: (x) => comma(x) },
  { title: '質量', unit: '10²⁴ kg', value: (k) => MASS[k], show: (x) => (x >= 100 ? comma(x) : plain(x, x < 0.1 ? 4 : 3)) },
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
  { title: '衛星の数', unit: '', value: (k) => (k === 'moon' ? null : BODIES[k].moons) },
  { title: '輪', unit: '', value: (k) => BODIES[k].ring },
  { title: '天の北極に近い星', unit: '3.5等まで', value: (k) => BODIES[k].star },
  { title: '気温', unit: '', value: (k) => BODIES[k].heat },
  { title: '空気', unit: '', value: (k) => BODIES[k].air },
  { title: '地面の気圧', unit: '', value: (k) => BODIES[k].press },
];

export function factText(fact: Fact, kind: BodyKind): string {
  const value = fact.value(kind);
  return value === null ? '─' : typeof value === 'number' ? (fact.show ? fact.show(value) : String(value)) : value;
}

// 表計算ソフトで開ける形。先頭の目印は、Excel に文字の種類を伝えるため
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  return '\ufeff' + rows.map((row) => row.map((cell) => (/[",\n]/.test(String(cell)) ? `"${String(cell).replaceAll('"', '""')}"` : cell)).join(',')).join('\r\n') + '\r\n';
}

export function factsCsv(): string {
  return toCsv([
    ['天体', ...FACTS.map(({ title, unit }) => (unit ? `${title}(${unit})` : title))],
    ...ALL.map((kind) => [BODIES[kind].name, ...FACTS.map((fact) => {
      const value = fact.value(kind);
      return value === null ? '' : typeof value === 'number' ? Number(value.toPrecision(6)) : value;
    })]),
  ]);
}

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
  return `${Math.round(km).toLocaleString('ja-JP')} km`;
}

export function lightText(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}秒`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒`.replace('60秒', '59秒');
  return `${Math.floor(minutes / 60)}時間${minutes % 60}分`;
}
