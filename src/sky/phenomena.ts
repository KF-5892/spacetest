import * as THREE from 'three';
import { toCsv } from './almanac';
import { AU_KM, BODIES, LIGHT_SPEED, SYSTEMS } from './bodies';
import type { SatelliteKind } from './bodies';
import { equatorial, monthOf, planetAt, poleAt, satelliteAt } from './orbits';

// ============================================================
// 地球から見た衛星の位置と、食・掩蔽・経過(FR-78)
//  - 向きは、地球の中心から見た値。光が届くまでの時間だけ、前の姿を見る
//  - 惑星は、つぶれた回転楕円体とみなす。現象は衛星の中心で判定し、衛星どうしの食や掩蔽は扱わない
//  - 時刻の確かめ方は、tools/planets/check_events.py
// ============================================================

const DAY = 86400000;
const MINUTE = 60000;
const ARC = 206264.806; // 1ラジアンの秒角

export const WATCHED = ['mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const; // 月のほかの衛星を持つ惑星
export type Watched = (typeof WATCHED)[number];
export const isWatched = (kind: string): kind is Watched => (WATCHED as readonly string[]).includes(kind);
export const moonsOf = (planet: Watched): readonly SatelliteKind[] => SYSTEMS[planet] as readonly SatelliteKind[];

// 惑星の前を通る、影が惑星の上を通る、惑星の裏に隠れる、惑星の影に入る
export const EVENTS = ['経過', '影の経過', '掩蔽', '食'] as const;
export type PhenomenonName = (typeof EVENTS)[number];

export interface MoonSight {
  at: THREE.Vector3;   // 惑星の中心からの位置(km)
  east: number;        // 惑星の中心から、天の東と北へ何秒角か
  north: number;
  near: number;        // 惑星の中心より、地球にどれだけ近いか(km)
  events: PhenomenonName[];
  shade: THREE.Vector3 | null; // 惑星に落ちた影の位置(km)。地球から見えなければ null
}

// ある日時に、地球から惑星を見た様子
export class Sighting {
  readonly seen: number;  // 見えているのは、いつの姿か
  readonly far: number;   // 地球からの距離(km)
  readonly way: THREE.Vector3;  // 地球から惑星への向き
  readonly sun: THREE.Vector3;  // 惑星から太陽への向き
  readonly pole: THREE.Vector3; // 惑星の北極の向き
  readonly east: THREE.Vector3; // 空の東と北
  readonly north: THREE.Vector3;
  private readonly fromSun: THREE.Vector3; // 太陽と地球の位置を、惑星の中心から見た物(km)
  private readonly earth: THREE.Vector3;
  private readonly flat: number;

  constructor(readonly planet: Watched, readonly date: number) {
    const earth = planetAt('earth', date).multiplyScalar(AU_KM);
    const at = planetAt(planet, date).multiplyScalar(AU_KM);
    this.seen = date - (at.distanceTo(earth) / LIGHT_SPEED) * 1000;
    planetAt(planet, this.seen, at).multiplyScalar(AU_KM);
    this.fromSun = at.clone().negate();
    this.earth = earth.sub(at);
    this.far = this.earth.length();
    this.way = this.earth.clone().divideScalar(-this.far);
    this.sun = this.fromSun.clone().normalize();
    this.pole = poleAt(planet, this.seen);
    this.east = new THREE.Vector3().crossVectors(equatorial(0, Math.PI / 2, new THREE.Vector3()), this.way).normalize();
    this.north = new THREE.Vector3().crossVectors(this.way, this.east);
    this.flat = BODIES[planet].equator / BODIES[planet].polar;
  }

  // 惑星の中心からの位置(km)が、空のどこに見えるか(秒角)
  spot(at: THREE.Vector3): [east: number, north: number] {
    const k = ARC / (this.far + at.dot(this.way));
    return [at.dot(this.east) * k, at.dot(this.north) * k];
  }

  // 自転の軸の向きに伸ばして、惑星を球にする。k を逆数にすれば、もとに戻る
  stretch(v: THREE.Vector3, k = this.flat): THREE.Vector3 {
    return v.clone().addScaledVector(this.pole, v.dot(this.pole) * (k - 1));
  }

  // from から toward へ進むと、惑星のどこに当たるか(球に直した座標)。当たらなければ null
  private hit(from: THREE.Vector3, toward: THREE.Vector3): THREE.Vector3 | null {
    const [start, step] = [this.stretch(from), this.stretch(toward).normalize()];
    const ahead = -start.dot(step);
    const inside = BODIES[this.planet].equator ** 2 - start.lengthSq() + ahead * ahead;
    return ahead > 0 && inside > 0 ? start.addScaledVector(step, ahead - Math.sqrt(inside)) : null;
  }

  moon(kind: SatelliteKind): MoonSight {
    const at = satelliteAt(kind, this.seen);
    const [toSun, toEarth] = [this.fromSun.clone().sub(at), this.earth.clone().sub(at)];
    const [east, north] = this.spot(at);
    const events: PhenomenonName[] = [];
    if (this.hit(at, toEarth.clone().negate())) events.push('経過');
    let shade = this.hit(at, toSun.clone().negate());
    if (shade && shade.dot(this.stretch(toEarth)) <= 0) shade = null;
    if (shade) events.push('影の経過');
    if (this.hit(at, toEarth)) events.push('掩蔽');
    if (this.hit(at, toSun)) events.push('食');
    return { at, east, north, near: -at.dot(this.way), events, shade: shade && this.stretch(shade, 1 / this.flat) };
  }
}

export interface Phenomenon {
  kind: SatelliteKind;
  event: PhenomenonName;
  start: number;
  end: number;
}
const STEP = 4 * MINUTE; // これより短い現象は、抜けることがある
const AROUND = 12 * 60 * MINUTE; // 日をまたぐ現象の、始まりと終わりを探す範囲

// その日(世界時)に見られる現象。時刻は、地球に光が届いた時
export function phenomenaOn(planet: Watched, date: number): Phenomenon[] {
  const day = Math.floor(date / DAY) * DAY;
  const found: Phenomenon[] = [];
  const begun = new Map<string, number>();
  // from と to の間で、起きているかどうかが変わる時刻を、1秒まで絞る
  const edge = (kind: SatelliteKind, event: PhenomenonName, from: number, to: number): number => {
    const after = new Sighting(planet, to).moon(kind).events.includes(event);
    while (to - from > 1000) {
      const mid = (from + to) / 2;
      if (new Sighting(planet, mid).moon(kind).events.includes(event) === after) to = mid;
      else from = mid;
    }
    return to;
  };
  for (let at = day - AROUND; at <= day + DAY + AROUND; at += STEP) {
    const sighting = new Sighting(planet, at);
    for (const kind of moonsOf(planet)) {
      const { events } = sighting.moon(kind);
      for (const event of EVENTS) {
        const start = begun.get(kind + event);
        if (events.includes(event) === (start !== undefined)) continue;
        if (start === undefined) {
          begun.set(kind + event, edge(kind, event, at - STEP, at));
          continue;
        }
        begun.delete(kind + event);
        const end = edge(kind, event, at - STEP, at);
        if (start < day + DAY && end >= day) found.push({ kind, event, start, end });
      }
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

// 見かけの位置の移り変わり。表計算ソフトで、周期と軌道の大きさを求められるだけの長さにする
export function tracksCsv(planet: Watched, date: number): string {
  const moons = moonsOf(planet);
  const step = (planet === 'mars' ? 10 : 60) * MINUTE;
  const start = Math.ceil(date / step) * step;
  const days = Math.max(7, 1.05 * Math.max(...moons.map(monthOf)));
  const rows: (string | number)[][] = [['日時(世界時)', '地球からの距離(天文単位)', ...moons.flatMap((kind) => {
    const { name } = BODIES[kind];
    return [`${name} 東(秒角)`, `${name} 北(秒角)`, `${name} 現象`];
  })]];
  for (let at = start; at <= start + days * DAY; at += step) {
    const sighting = new Sighting(planet, at);
    rows.push([new Date(at).toISOString().slice(0, 16).replace('T', ' '), (sighting.far / AU_KM).toFixed(5), ...moons.flatMap((kind) => {
      const { east, north, events } = sighting.moon(kind);
      return [east.toFixed(2), north.toFixed(2), events.join('・')];
    })]);
  }
  return toCsv(rows);
}
