import * as THREE from 'three';
import type { Spot } from '../world/charted';
import { BODIES } from './bodies';
import type { BodyKind } from './bodies';

// ============================================================
// 天体の形と、その上の2点を結ぶ道
//  - 形は楕円体。北極が +Y、経度0度が +X、東経90度が -Z を向く。惑星に引かれて伸びた衛星では、赤道も楕円になる
//  - 道は、2点と天体の中心を通る平面で切った楕円の弧。いちばん短い道との差は、惑星と月では、中心から見て90度までの所なら0.12%以内(docs/06 の5.5)
// ============================================================

const { degToRad, radToDeg } = THREE.MathUtils;
const STEPS = 512; // 道のりを足し合わせるときの、区切りの数
const GRAPHIC: readonly BodyKind[] = ['earth', 'jupiter', 'saturn', 'uranus', 'neptune']; // 緯度を、表面に垂直な向きから測る天体

export class Figure {
  // flat は、極半径 ÷ 赤道半径。graphic なら、緯度を表面に垂直な向きから測り、そうでなければ中心から測る。
  // wide は、東経90度へ向いた赤道の半径の、経度0度へ向いた半径に対する割合
  constructor(readonly flat: number, readonly graphic: boolean, readonly wide = 1) {}

  // その地点の、中心から見た位置。赤道半径を1とする
  place({ lat, lon }: Spot, out: THREE.Vector3): THREE.Vector3 {
    const [p, l] = [degToRad(lat), degToRad(lon)];
    const { flat } = this;
    let r: number;
    let y: number;
    if (this.graphic) {
      const size = 1 / Math.hypot(Math.cos(p), flat * Math.sin(p));
      [r, y] = [size * Math.cos(p), size * flat * flat * Math.sin(p)];
    } else {
      const size = 1 / Math.hypot(Math.cos(p) * Math.cos(l), Math.sin(p) / flat, (Math.cos(p) * Math.sin(l)) / this.wide);
      [r, y] = [size * Math.cos(p), size * Math.sin(p)];
    }
    return out.set(r * Math.cos(l), y, -r * Math.sin(l));
  }

  // 中心から見て、その向きにある地点
  spot({ x, y, z }: THREE.Vector3): Spot {
    const tall = this.graphic ? y / this.flat ** 2 : y;
    return { lat: radToDeg(Math.atan2(tall, Math.hypot(x, z))), lon: radToDeg(Math.atan2(-z, x)) };
  }

  // その地点での、真上と真北の向き。極では、経度のとおりの向きを北とする
  axes(spot: Spot, up: THREE.Vector3, north: THREE.Vector3): void {
    this.place(spot, up);
    up.set(up.x, up.y / this.flat ** 2, up.z / this.wide ** 2).normalize();
    const l = degToRad(spot.lon);
    north.set(-Math.sin(l), 0, -Math.cos(l)); // 東
    north.crossVectors(up, north).normalize();
  }
}

// 測るときの形。地球の緯度は、地図と同じく、表面に垂直な向きから測った値
export function figureOf(kind: BodyKind): Figure {
  const { equator, across = equator, polar } = BODIES[kind];
  return new Figure(polar / equator, GRAPHIC.includes(kind), across / equator);
}

const COMPASS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
export const compass = (degrees: number): string => COMPASS[Math.round(degrees / 45) & 7];

export class Path {
  readonly km: number;      // 道のり
  readonly bearing: number; // 始点を出る向き。北から東へ回る角度(0〜360度)
  private readonly figure: Figure;
  private readonly start = new THREE.Vector3(); // 始点の向きと、平面の中でそれに垂直な、終点の側の向き
  private readonly side = new THREE.Vector3();
  private readonly angle: number;
  private readonly far = new Float64Array(STEPS + 1); // 角度を等しく区切った所までの、道のり
  private readonly tmp = new THREE.Vector3();

  constructor(kind: BodyKind, readonly from: Spot, readonly to: Spot) {
    this.figure = figureOf(kind);
    const { figure, start, side, far, tmp } = this;
    figure.place(from, start).normalize();
    figure.place(to, side).normalize();
    this.angle = Math.atan2(tmp.crossVectors(start, side).length(), start.dot(side));
    side.addScaledVector(start, -side.dot(start));
    if (side.length() < 1e-12) side.set(0, 1, 0).addScaledVector(start, -start.y); // 同じ地点か、真裏。どの向きへ進んでも同じなので、北を通る
    side.normalize();
    const last = new THREE.Vector3();
    this.turn(0, last);
    for (let i = 1; i <= STEPS; i++) {
      this.turn((this.angle * i) / STEPS, tmp);
      far[i] = far[i - 1] + tmp.distanceTo(last);
      last.copy(tmp);
    }
    this.km = far[STEPS] * BODIES[kind].equator;
    const [up, north, east] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    figure.axes(from, up, north);
    east.crossVectors(north, up);
    this.turn(1e-5, tmp).sub(this.turn(0, last));
    this.bearing = (radToDeg(Math.atan2(tmp.dot(east), tmp.dot(north))) + 360) % 360;
  }

  // 始点から、角度 a だけ進んだ所の位置
  private turn(a: number, out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.start).multiplyScalar(Math.cos(a)).addScaledVector(this.side, Math.sin(a));
    return out.divideScalar(Math.hypot(out.x, out.y / this.figure.flat, out.z / this.figure.wide));
  }

  // 始点からの道のりが、全体の share(0..1)になる地点
  at(share: number): Spot {
    const { far, angle } = this;
    const want = share * far[STEPS];
    let [low, high] = [0, STEPS];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (far[middle] <= want) low = middle;
      else high = middle;
    }
    const step = far[high] - far[low];
    return this.figure.spot(this.turn((angle * (low + (step > 0 ? (want - far[low]) / step : 0))) / STEPS, this.tmp));
  }
}
