import { MathUtils } from 'three';
import { BODIES } from '../../sky/bodies';
import type { Giant } from '../../giantair';
import { Plane } from '../site/plane';
import type { Degrees } from '../site/plane';

// 巨大惑星に降りる場所の座標。x は東、z は南(m)。
// 木星や土星は大きくつぶれているので、1度の長さが、南北と東西で違う。中心のまわりの形と長さが正しくなるよう、
// つぶれた形をいちど球に写し(ガウスの等角の球)、その球の上で、実際の地形(site/plane.ts)と同じ図法を使う

const { degToRad, radToDeg } = MathUtils;

export class OvalPlane {
  readonly radius: number; // 写した球の半径(m)
  readonly turned: number; // 球の上での、中心の緯度(ラジアン)
  readonly wider: number;  // 経度の差が、球の上で何倍になるか
  readonly bend: readonly [number, number, number]; // 球の上での緯度の差 d から、もとの緯度の差を求める式の係数。d、d²、d³ に掛ける
  private readonly plane: Plane;
  private readonly e: number;     // 離心率
  private readonly shift: number;

  constructor(kind: Giant, private readonly centre: Degrees) {
    const { equator, polar } = BODIES[kind];
    const square = 1 - (polar / equator) ** 2;
    const p = degToRad(centre.lat);
    const w = 1 - square * Math.sin(p) ** 2;
    this.e = Math.sqrt(square);
    this.radius = (1000 * equator * Math.sqrt(1 - square)) / w; // 南北と東西の曲がり方の、相乗平均
    this.wider = Math.sqrt(1 + (square * Math.cos(p) ** 4) / (1 - square));
    this.turned = Math.asin(Math.sin(p) / this.wider);
    this.shift = Math.atanh(Math.sin(this.turned)) - this.wider * this.rise(p);
    this.plane = new Plane({ lat: radToDeg(this.turned), lon: 0 }, this.radius);
    const off = (d: number) => this.unturn(this.turned + d) - p;
    const h = 0.12;
    const [a, b, c, d] = [off(-2 * h), off(-h), off(h), off(2 * h)];
    this.bend = [(8 * (c - b) - (d - a)) / (12 * h), (b + c) / (2 * h * h), (d - a - 2 * (c - b)) / (12 * h ** 3)];
  }

  // 等角の図法での、赤道からの高さ
  private rise(lat: number): number {
    const s = Math.sin(lat);
    return Math.atanh(s) - this.e * Math.atanh(this.e * s);
  }

  // 球の上での緯度から、もとの緯度(ラジアン)
  private unturn(lat: number): number {
    const q = (Math.atanh(Math.sin(lat)) - this.shift) / this.wider;
    let out = lat;
    for (let i = 0; i < 12; i++) out = Math.asin(Math.tanh(q + this.e * Math.atanh(this.e * Math.sin(out))));
    return out;
  }

  degrees(x: number, z: number): Degrees {
    const { lat, lon } = this.plane.degrees(x, z);
    return { lat: radToDeg(this.unturn(degToRad(lat))), lon: MathUtils.euclideanModulo(this.centre.lon + lon / this.wider + 180, 360) - 180 };
  }

  at({ lat, lon }: Degrees): { x: number; z: number } {
    const turned = Math.asin(Math.tanh(this.wider * this.rise(degToRad(MathUtils.clamp(lat, -89.999, 89.999))) + this.shift));
    const east = MathUtils.euclideanModulo(lon - this.centre.lon + 180, 360) - 180;
    return this.plane.at({ lat: radToDeg(turned), lon: this.wider * east });
  }

  // (x, z) での真北の向き。平面の北(-z)から、東へ回る角度(ラジアン)。角度は、球に写しても変わらない
  north(x: number, z: number): number {
    return this.plane.north(x, z);
  }
}
