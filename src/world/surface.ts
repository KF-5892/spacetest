import type * as THREE from 'three';

export interface Pose {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

// 地表の景色。カメラについて動く空などを持つ
export interface Landscape {
  readonly group: THREE.Group;
  // 空気がなく星空がそのまま見える地表だけが持つ太陽の向き。自前の空を持つ地表は null
  readonly sunDir: THREE.Vector3 | null;
  follow(camera: THREE.Vector3): void;
}

// 降下して自由に飛べる地表。操縦側は地形の中身を知らず、この形だけに依存する。
// 座標は地表ごとのローカル座標で、1単位 = 1m として表示する。
export interface Surface extends Landscape {
  readonly kind: 'moon' | 'mars';
  readonly label: string;
  // false の間は、降下の暗転を保ったまま待つ
  readonly ready: boolean;
  prepare(): void;
  heightAt(x: number, z: number): number;
  confine(pos: THREE.Vector3): void;
  spawn(): Pose;
}
