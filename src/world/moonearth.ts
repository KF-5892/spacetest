import * as THREE from 'three';
import { BODIES } from '../sky/bodies';
import type { StillSky } from '../sky/horizon';
import { attitude, moonAt } from '../sky/orbits';
import { createEarth } from './globe';

// 月の空に見える地球。大きさ、見えている側、満ち欠けは、空の時刻(sky/horizon.ts)の実際のもの
export class MoonEarth {
  readonly group: THREE.Group;
  private readonly light = { value: new THREE.Vector3() };
  private readonly way = new THREE.Vector3();
  private readonly turned = new THREE.Quaternion();
  private half = 0; // 見かけの半径(ラジアン)
  private date = NaN;

  constructor(time: { value: number }) {
    const globe = createEarth(1, { uTime: time, uLightDir: this.light }, 0.5);
    globe.update(0);
    this.group = globe.group;
  }

  // カメラ(eye)から見て、far だけ離れた所に置く。sun は、地表の座標での日ざしの向き
  place({ date, turn }: StillSky, sun: THREE.Vector3, eye: THREE.Vector3, far: number): void {
    if (date !== this.date) {
      this.date = date;
      this.half = Math.asin(BODIES.earth.equator / moonAt(date, this.way).length());
      this.way.normalize().negate();
      attitude('earth', date, this.turned);
    }
    this.light.value = sun;
    this.group.position.copy(this.way).applyQuaternion(turn).multiplyScalar(far).add(eye);
    this.group.quaternion.copy(this.turned).premultiply(turn);
    this.group.scale.setScalar(far * Math.sin(this.half));
  }
}
