import * as THREE from 'three';
import { BODIES, homeOf, isSatellite } from './bodies';
import type { BodyKind, MoonKind, PlanetKind, SatelliteKind } from './bodies';
import { ELEMENTS, MOON_FAR, MOON_LAT, MOON_LON, SWAY } from './elements';
import { SATELLITES } from './satellites';
import type { Satellite, Wave } from './satellites';

// ============================================================
// 惑星と衛星の位置と向き。日時は、1970年からのミリ秒(世界時)で渡す
//  - 惑星の位置は、楕円軌道の要素(ELEMENTS)と、互いの引力によるゆれ(SWAY)から求める。
//    1950〜2050年で、DE421 との差は、火星が1.7分角以内、ほかは0.5分角以内
//  - 衛星の位置は、ゆっくり回る楕円と、少ない数の波で表す(SATELLITES)。JPL の衛星暦との差は、惑星から見て0.06度以内
//  - 座標は J2000 の黄道。x が春分点、z が黄道の北。惑星の位置は天文単位、衛星は km
// ============================================================

const DAY = 86400000;
const J2000 = Date.UTC(2000, 0, 1, 12) - 69184; // 力学時の2000年1月1日正午。世界時との差は69.184秒(2017年から)
export const FIRST_DATE = Date.UTC(1950, 0, 1);
export const LAST_DATE = Date.UTC(2050, 11, 31);
const rad = THREE.MathUtils.degToRad;
const SWAYS: Partial<Record<PlanetKind, { turn: readonly Wave[]; swell: readonly Wave[] }>> = SWAY;
const TILT = rad(23.4392911); // J2000 での、赤道に対する黄道の傾き

const centuries = (date: number) => (date - J2000) / DAY / 36525;
const sumOf = (waves: readonly Wave[], t: number, scale: (x: number) => number): number => waves.reduce((total, [size, start, rate]) => total + size * scale(rad(start + rate * t)), 0);

function elementsAt(kind: PlanetKind, date: number): number[] {
  const T = centuries(date);
  const p = ELEMENTS[kind];
  return [0, 1, 2, 3, 4, 5].map((i) => p[i] + p[i + 6] * T);
}

// 軌道の上の点。E は離心近点角、ahead は軌道の上を余分に進む角度(度)
function onOrbit([a, e, i, , w, N]: number[], E: number, out: THREE.Vector3, ahead = 0): THREE.Vector3 {
  const [x, y] = [a * (Math.cos(E) - e), a * Math.sqrt(1 - e * e) * Math.sin(E)];
  const [turn, node, slope] = [rad(w - N + ahead), rad(N), rad(i)];
  const u = x * Math.cos(turn) - y * Math.sin(turn);
  const v = x * Math.sin(turn) + y * Math.cos(turn);
  return out.set(
    u * Math.cos(node) - v * Math.cos(slope) * Math.sin(node),
    u * Math.sin(node) + v * Math.cos(slope) * Math.cos(node),
    v * Math.sin(slope),
  );
}

// 太陽から見た惑星の位置(天文単位)
export function planetAt(kind: PlanetKind, date: number, out = new THREE.Vector3()): THREE.Vector3 {
  const p = elementsAt(kind, date);
  const M = rad(p[3] - p[4]);
  let E = M + p[1] * Math.sin(M);
  for (let n = 0; n < 6; n++) E -= (E - p[1] * Math.sin(E) - M) / (1 - p[1] * Math.cos(E));
  const sway = SWAYS[kind];
  if (!sway) return onOrbit(p, E, out);
  const T = centuries(date);
  return onOrbit(p, E, out, sumOf(sway.turn, T, Math.sin)).multiplyScalar(1 + sumOf(sway.swell, T, Math.sin));
}

// 軌道の形。太陽系の地図に描く
export function orbitPath(kind: PlanetKind, date: number, steps: number): THREE.Vector3[] {
  const p = elementsAt(kind, date);
  return Array.from({ length: steps }, (_, n) => onOrbit(p, (2 * Math.PI * n) / steps, new THREE.Vector3()));
}

// 軌道面に垂直な向き(北側)
export function orbitNormal(kind: PlanetKind, date: number, out: THREE.Vector3): THREE.Vector3 {
  const p = elementsAt(kind, date);
  const [slope, node] = [rad(p[2]), rad(p[5])];
  return out.set(Math.sin(slope) * Math.sin(node), -Math.sin(slope) * Math.cos(node), Math.cos(slope));
}

export function yearOf(kind: PlanetKind): number {
  return (360 / ELEMENTS[kind][9]) * 36525; // 日
}

export const eccentricity = (kind: PlanetKind) => ELEMENTS[kind][1];
export const inclination = (kind: PlanetKind) => Math.abs(ELEMENTS[kind][2]);
export const meanDistance = (kind: PlanetKind) => ELEMENTS[kind][0];

// 地球から見た月の位置(km)。経度と緯度のずれは0.1度以内、距離は約1200km以内
export function moonAt(date: number, out = new THREE.Vector3()): THREE.Vector3 {
  const d = (date - J2000) / DAY;
  const [m, s, f, e] = [rad(134.963 + 13.064993 * d), rad(357.529 + 0.98560028 * d), rad(93.272 + 13.22935 * d), rad(297.85 + 12.190749 * d)];
  const sum = (coef: number[], angles: number[], wave: (x: number) => number) => angles.reduce((total, angle, n) => total + coef[n] * wave(angle), 0);
  const lon = 218.316 + 13.176396 * d - (1.396971 * d) / 36525 + MOON_LON[13] + (MOON_LON[14] * d) / 36525
    + sum(MOON_LON, [m, 2 * e - m, 2 * e, 2 * m, s, 2 * f, 2 * e - 2 * m, 2 * e - m - s, 2 * e + m, 2 * e - s, m - s, e, m + s], Math.sin);
  const lat = sum(MOON_LAT, [f, m + f, m - f, 2 * e - f, 2 * e + f - m, 2 * e - m - f], Math.sin);
  const far = sum(MOON_FAR, [0, m, 2 * e - m, 2 * e, 2 * m], Math.cos);
  return out.set(Math.cos(rad(lat)) * Math.cos(rad(lon)), Math.cos(rad(lat)) * Math.sin(rad(lon)), Math.sin(rad(lat))).multiplyScalar(far);
}

// 月のほかの衛星の、その日時の軌道。平均経度と、離心率・傾きを表す矢(satellites.ts)を、波の和から求める
class Orbit {
  private readonly p: Satellite;
  private readonly longitude: number;
  private readonly z: readonly [number, number];
  private readonly lean: readonly [number, number];
  private readonly axes: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3]; // 基準の面の、節の向き・それに直角な向き・極

  constructor(kind: SatelliteKind, date: number) {
    const d = (date - J2000) / DAY;
    const p: Satellite = (this.p = SATELLITES[kind]);
    this.longitude = rad((p.lon[0] + p.lon[1] * d + p.lon[2] * d * d + sumOf(p.sway, d, Math.sin)) % 360);
    this.z = [sumOf(p.round, d, Math.cos), sumOf(p.round, d, Math.sin)];
    this.lean = [sumOf(p.lean, d, Math.cos), sumOf(p.lean, d, Math.sin)];
    const T = d / 36525;
    const [ra, dec] = [rad(p.pole[0] + p.pole[1] * T), rad(p.pole[2] + p.pole[3] * T)];
    const [node, up] = [equatorial(ra + Math.PI / 2, 0, new THREE.Vector3()), equatorial(ra, dec, new THREE.Vector3())];
    this.axes = [node, new THREE.Vector3().crossVectors(up, node), up];
  }

  // 軌道面の上の向き (u, v) を、節を軸に傾けて、黄道の座標にする
  private lay(u: number, v: number, out: THREE.Vector3): THREE.Vector3 {
    const [a, b] = this.lean;
    const k = 2 * (a * v - b * u);
    const [x, y, z] = this.axes;
    return out.set(0, 0, 0).addScaledVector(x, u + b * k).addScaledVector(y, v - a * k).addScaledVector(z, k * Math.sqrt(1 - a * a - b * b));
  }

  // 惑星から見た位置(km)
  place(out: THREE.Vector3): THREE.Vector3 {
    const e = Math.hypot(...this.z);
    const near = Math.atan2(this.z[1], this.z[0]); // 近点の経度
    const M = this.longitude - near;
    let E = M + e * Math.sin(M);
    for (let n = 0; n < 4; n++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    const [x, y] = [this.p.far * (Math.cos(E) - e), this.p.far * Math.sqrt(1 - e * e) * Math.sin(E)];
    return this.lay(x * Math.cos(near) - y * Math.sin(near), x * Math.sin(near) + y * Math.cos(near), out);
  }

  // 回っていく向きが左回りに見える側の、軌道面に垂直な向き
  normal(out: THREE.Vector3): THREE.Vector3 {
    const [a, b] = this.lean;
    const c = 2 * Math.sqrt(1 - a * a - b * b);
    return out.set(0, 0, 0).addScaledVector(this.axes[0], b * c).addScaledVector(this.axes[1], -a * c).addScaledVector(this.axes[2], 1 - 2 * (a * a + b * b));
  }

  // 平均の位置から見た、惑星の向き
  toward(out: THREE.Vector3): THREE.Vector3 {
    return this.lay(-Math.cos(this.longitude), -Math.sin(this.longitude), out);
  }
}

// 同じ日時の軌道は、位置と向きの計算で使い回す
const kept = new Map<SatelliteKind, readonly [date: number, orbit: Orbit]>();
function orbitAt(kind: SatelliteKind, date: number): Orbit {
  const last = kept.get(kind);
  if (last?.[0] === date) return last[1];
  const orbit = new Orbit(kind, date);
  kept.set(kind, [date, orbit]);
  return orbit;
}

// 惑星の中心からの、平均の距離(km)
export const orbitOf = (kind: MoonKind): number => (kind === 'moon' ? 384400 : SATELLITES[kind].far);

// 惑星の中心から見た、衛星の位置(km)
export function satelliteAt(kind: MoonKind, date: number, out = new THREE.Vector3()): THREE.Vector3 {
  return kind === 'moon' ? moonAt(date, out) : orbitAt(kind, date).place(out);
}

// 衛星が惑星を1周する時間(日)
export const monthOf = (kind: MoonKind): number => 360 / (kind === 'moon' ? BODIES.moon.spin[1] : SATELLITES[kind].lon[1]);

// 赤経と赤緯(ラジアン)の向きを、黄道の座標で表す
export function equatorial(ra: number, dec: number, out: THREE.Vector3): THREE.Vector3 {
  const [x, y, z] = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  return out.set(x, y * Math.cos(TILT) + z * Math.sin(TILT), z * Math.cos(TILT) - y * Math.sin(TILT));
}

// その逆。黄道の座標の向きの、赤経(0〜2π)と赤緯
export function toEquatorial({ x, y, z }: THREE.Vector3): [ra: number, dec: number] {
  const [north, south] = [Math.cos(TILT), Math.sin(TILT)];
  const ra = Math.atan2(y * north - z * south, x);
  return [ra < 0 ? ra + 2 * Math.PI : ra, Math.asin(THREE.MathUtils.clamp((z * north + y * south) / Math.hypot(x, y, z), -1, 1))];
}

// 北極の赤経・赤緯と、本初子午線の角度(度)。月と海王星では、軸のゆらぎの主な項を足す
function axis(kind: PlanetKind | 'moon', date: number): [ra: number, dec: number, turned: number] {
  const { pole, spin } = BODIES[kind];
  const T = centuries(date);
  const d = (date - J2000) / DAY;
  const at: [number, number, number] = [pole[0] + pole[1] * T, pole[2] + pole[3] * T, (spin[0] + spin[1] * d) % 360];
  const add = (angle: number, [ra, dec, turned]: [number, number, number]) => {
    at[0] += ra * Math.sin(rad(angle));
    at[1] += dec * Math.cos(rad(angle));
    at[2] += turned * Math.sin(rad(angle));
  };
  if (kind === 'neptune') add(357.85 + 52.316 * T, [0.7, -0.51, -0.48]);
  if (kind === 'moon') {
    add(125.045 - 0.0529921 * d, [-3.8787, 1.5419, 3.561]);
    add(250.089 - 0.1059842 * d, [-0.1204, 0.0239, 0.1208]);
    add(260.008 + 13.0120009 * d, [0.07, -0.0278, -0.0642]);
    add(176.625 + 13.3407154 * d, [-0.0172, 0.0068, 0.0158]);
  }
  return at;
}

// 月のほかの衛星は、いつも同じ面を惑星へ向けて回るので、自転の軸は軌道面に垂直とみなす(IAU の式との差は0.9度以内)。
// 北極は、太陽系の北側を向くほう。天王星の衛星とトリトンでは、回っていく向きと逆になる
export const turnsBack = (kind: SatelliteKind) => kind === 'triton' || homeOf(kind) === 'uranus';

// 自転の軸の、北極の向き
export function poleAt(kind: BodyKind, date: number, out = new THREE.Vector3()): THREE.Vector3 {
  if (isSatellite(kind)) return orbitAt(kind, date).normal(out).multiplyScalar(turnsBack(kind) ? -1 : 1);
  const [ra, dec] = axis(kind, date);
  return equatorial(rad(ra), rad(dec), out);
}

// 経度0度・緯度0度の向き。その時刻の、実際の自転の向き
export function primeAt(kind: BodyKind, date: number, out = new THREE.Vector3()): THREE.Vector3 {
  if (isSatellite(kind)) return orbitAt(kind, date).toward(out).applyAxisAngle(poleAt(kind, date), -rad(SATELLITES[kind].lock));
  const [ra, , turned] = axis(kind, date);
  const cross = equatorial(rad(ra) + Math.PI / 2, 0, out); // 天の赤道を、北へ横切る所
  return cross.applyAxisAngle(poleAt(kind, date), rad(turned));
}

// 天体の座標(北極が +Y、経度0度が +X、東経90度が -Z)から、黄道の座標への回転
export function attitude(kind: BodyKind, date: number, out: THREE.Quaternion): THREE.Quaternion {
  const [pole, prime] = [poleAt(kind, date), primeAt(kind, date)];
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(prime, pole, new THREE.Vector3().crossVectors(prime, pole)));
}

// 赤道の傾き。軌道面に垂直な向きと、北極の向きの間の角度(度)
export function obliquity(kind: PlanetKind, date: number): number {
  return THREE.MathUtils.radToDeg(poleAt(kind, date).angleTo(orbitNormal(kind, date, new THREE.Vector3())));
}

// 黄道の座標から、訪れている惑星のまわりの座標への変換。
// 太陽がいつも sun の向きに、軌道面の北が上(+Y)に来るように回す
export class Frame {
  private readonly up: THREE.Vector3;
  private readonly side: THREE.Vector3;
  private readonly s = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly t = new THREE.Vector3();
  private readonly turned = new THREE.Quaternion();

  constructor(readonly kind: PlanetKind, private readonly sun: THREE.Vector3) {
    this.up = new THREE.Vector3(0, 1, 0).addScaledVector(sun, -sun.y).normalize();
    this.side = new THREE.Vector3().crossVectors(this.up, sun);
  }

  set(date: number): void {
    planetAt(this.kind, date, this.s).normalize().negate();
    orbitNormal(this.kind, date, this.n);
    this.t.crossVectors(this.n, this.s).normalize();
    this.n.crossVectors(this.s, this.t);
  }

  turn(v: THREE.Vector3): THREE.Vector3 {
    const [a, b, c] = [v.dot(this.s), v.dot(this.t), v.dot(this.n)];
    return v.copy(this.sun).multiplyScalar(a).addScaledVector(this.side, b).addScaledVector(this.up, c);
  }

  // 黄道の座標から、まわりの座標への回転
  turning(out: THREE.Quaternion): THREE.Quaternion {
    const [x, y, z] = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)].map((axis) => this.turn(axis));
    return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }

  // 天体の座標(北極が +Y、経度0度が +X、東経90度が -Z)から、まわりの座標への回転
  orient(kind: BodyKind, date: number, out: THREE.Quaternion): THREE.Quaternion {
    return attitude(kind, date, out).premultiply(this.turning(this.turned));
  }
}
