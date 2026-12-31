import { MathUtils } from 'three';
import type { Vector3 } from 'three';

// 実際の地形に降りる場所の座標。中心からの距離と方角が正しい平面(正距方位図法)で、x は東、z は南(どちらも m)。
// データを作った tools/planets/window.py と同じ式を使う
export interface Degrees {
  lat: number;
  lon: number; // 東経(-180〜180)
}

const { degToRad, radToDeg } = MathUtils;

export class Plane {
  private readonly sin: number;
  private readonly cos: number;

  // radius は、天体の半径(m)
  constructor(private readonly centre: Degrees, readonly radius: number) {
    this.sin = Math.sin(degToRad(centre.lat));
    this.cos = Math.cos(degToRad(centre.lat));
  }

  degrees(x: number, z: number): Degrees {
    const far = Math.hypot(x, z);
    const c = far / this.radius;
    const share = far > 0 ? Math.sin(c) / far : 0; // 平面の1mあたりの、中心に接する平面での長さ
    const [east, north] = [x * share, -z * share];
    const up = Math.cos(c);
    const lat = Math.asin(MathUtils.clamp(up * this.sin + north * this.cos, -1, 1));
    const lon = degToRad(this.centre.lon) + Math.atan2(east, up * this.cos - north * this.sin);
    return { lat: radToDeg(lat), lon: MathUtils.euclideanModulo(radToDeg(lon) + 180, 360) - 180 };
  }

  at({ lat, lon }: Degrees): { x: number; z: number } {
    const [p, l] = [degToRad(lat), degToRad(lon - this.centre.lon)];
    const east = Math.cos(p) * Math.sin(l);
    const north = this.cos * Math.sin(p) - this.sin * Math.cos(p) * Math.cos(l);
    const up = this.sin * Math.sin(p) + this.cos * Math.cos(p) * Math.cos(l);
    const flat = Math.hypot(east, north);
    const share = flat > 0 ? (this.radius * Math.atan2(flat, up)) / flat : 0;
    return { x: east * share, z: -north * share };
  }

  // (x, z) での真北の向き。平面の北(-z)から、東へ回る角度(ラジアン)
  north(x: number, z: number): number {
    const { lat, lon } = this.degrees(x, z);
    const step = lat > 89.99 ? -0.001 : 0.001;
    const to = this.at({ lat: lat + step, lon });
    return Math.atan2((to.x - x) * Math.sign(step), -(to.z - z) * Math.sign(step));
  }
}

// 天体の丸み。平面での位置 (x, z) と標高 h を、eye から見た位置に直す。地平線の向こうは、下に沈む。
// 描くときの頂点シェーダ(ground.ts の bent)と同じ式
export function bend(radius: number, eye: Vector3, x: number, z: number, h: number, out: Vector3): Vector3 {
  const [dx, dz] = [x - eye.x, z - eye.z];
  const a = Math.hypot(dx, dz) / radius;
  const wide = (1 + h / radius) * (a > 1e-6 ? Math.sin(a) / a : 1);
  return out.set(dx * wide, h - eye.y - 2 * Math.sin(a / 2) ** 2 * (radius + h), dz * wide);
}

// bend の逆。y に標高が入る
export function unbend(radius: number, eye: Vector3, { x, y, z }: Vector3, out: Vector3): Vector3 {
  const across = Math.hypot(x, z);
  const up = radius + eye.y + y;
  const far = across > 0 ? (radius * Math.atan2(across, up)) / across : 0;
  return out.set(eye.x + x * far, (across ** 2 + (eye.y + y) * (2 * radius + eye.y + y)) / (Math.hypot(across, up) + radius), eye.z + z * far);
}
