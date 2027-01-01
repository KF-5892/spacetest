import * as THREE from 'three';
import { solarDay, whereIs } from './almanac';
import type { BodyKind } from './bodies';
import { moonAt, poleAt, primeAt } from './orbits';

// ============================================================
// 空気のない地表に立ったときの空(FR-77)。地形の光と影は写真のものなので、日時を変えても動かない。
// そこで、太陽が写真と同じ向きに来る、いちばん近い時刻を探し、その時刻の空を出す
// ============================================================

interface Spot { lat: number; lon: number }

const { degToRad } = THREE.MathUtils;
const HOUR = 3600e3;
const STEPS = 48;
const CLOSE = degToRad(2.2); // 太陽の向きが、写真とこれより近ければよしとする。月から見た太陽は、季節によって赤道から1.5度まで離れる
const DAYS = 13;             // 月の極では、太陽が地平線の下にある季節もあるので、この日数(その天体の昼と夜)まで前後に探す
const DAY = 24 * HOUR;

// 黄道の座標から、地面に立ったときの座標(x が東、y が真上、z が南)への回転
export function standing(kind: BodyKind, { lat, lon }: Spot, date: number, out = new THREE.Quaternion()): THREE.Quaternion {
  const [p, l] = [degToRad(lat), degToRad(lon)];
  const pole = poleAt(kind, date);
  const over = primeAt(kind, date).applyAxisAngle(pole, l); // この経度の、赤道の真上
  const up = over.clone().multiplyScalar(Math.cos(p)).addScaledVector(pole, Math.sin(p));
  const south = over.multiplyScalar(Math.sin(p)).addScaledVector(pole, -Math.cos(p));
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, south), up, south).transpose());
}

// 天体から見た太陽の向き(黄道の座標)
export const sunFrom = (kind: BodyKind, date: number, out = new THREE.Vector3()) => whereIs(kind, date, out).negate().normalize();

// cost がいちばん小さくなる時刻を、around の前後 reach の間で探す
export function seek(cost: (date: number) => number, around: number, reach: number): number {
  let best = around;
  let least = Infinity;
  for (let i = 0; i <= STEPS; i++) {
    const date = around + reach * ((2 * i) / STEPS - 1);
    const now = cost(date);
    if (now < least) [best, least] = [date, now];
  }
  let [from, to] = [best - (2 * reach) / STEPS, best + (2 * reach) / STEPS];
  for (let i = 0; i < 24; i++) {
    const [a, b] = [from + (to - from) * 0.382, from + (to - from) * 0.618];
    if (cost(a) < cost(b)) to = b;
    else from = a;
  }
  return (from + to) / 2;
}

// 日ざしの動かない地表の空
export class StillSky {
  date = NaN; // この空の時刻
  readonly turn = new THREE.Quaternion(); // 黄道の座標から、地表の座標への回転
  private asked = NaN;

  constructor(private readonly find: (around: number) => number, private readonly turnAt: (date: number, out: THREE.Quaternion) => THREE.Quaternion) {}

  // around に近い時刻の空にする。変わったら true
  set(around: number): boolean {
    if (Math.abs(around - this.asked) < HOUR) return false;
    this.asked = around;
    this.date = this.find(around);
    this.turnAt(this.date, this.turn);
    return true;
  }
}

// 緯度と経度の分かる地表の空。sun は、写真の日ざしの向き(地表の座標)
export function skyOver(kind: BodyKind, spot: Spot, sun: THREE.Vector3): StillSky {
  const [way, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
  const seen = (date: number) => sunFrom(kind, date, way).applyQuaternion(standing(kind, spot, date, turn));
  const off = (date: number) => seen(date).angleTo(sun);
  const day = solarDay(kind) * HOUR;
  return new StillSky((around) => {
    const first = seek(off, around, day / 2);
    for (let n = 0; n <= DAYS; n++) {
      for (const side of n ? [1, -1] : [1]) {
        const date = n ? seek(off, first + side * n * day, day / 20) : first;
        if (off(date) < CLOSE && seen(date).y > 0) return date;
      }
    }
    return first;
  }, (date, out) => {
    standing(kind, spot, date, out);
    const rest = new THREE.Quaternion().setFromUnitVectors(sunFrom(kind, date).applyQuaternion(out), sun); // 残りのずれ(2度以内)は、空のほうを回して合わせる
    return out.premultiply(rest);
  });
}

// 緯度と経度のない、見本の月の地形の空。太陽と地球の離れ方が、地形の光と同じになる時刻の空にする。北が上に来る半月を選ぶ
export function skyBetween(sun: THREE.Vector3, earth: THREE.Vector3): StillSky {
  const basis = (a: THREE.Vector3, b: THREE.Vector3) => {
    const up = new THREE.Vector3().crossVectors(a, b).normalize();
    return new THREE.Matrix4().makeBasis(a, up, new THREE.Vector3().crossVectors(a, up));
  };
  const ways = (date: number) => [sunFrom('moon', date), moonAt(date).negate().normalize()] as const;
  const here = basis(sun, earth);
  const turnAt = (date: number, out: THREE.Quaternion) => out.setFromRotationMatrix(basis(...ways(date)).transpose().premultiply(here));
  const apart = sun.angleTo(earth);
  const turn = new THREE.Quaternion();
  const off = (date: number) => {
    const [a, b] = ways(date);
    return Math.abs(a.angleTo(b) - apart) + (poleAt('moon', date).applyQuaternion(turnAt(date, turn)).y < 0 ? 9 : 0);
  };
  return new StillSky((around) => seek(off, around, 14.8 * DAY), turnAt);
}
