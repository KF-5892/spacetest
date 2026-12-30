import * as THREE from 'three';

export interface Pose {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

// 地表の見どころ。自動操縦では、pos が見渡せる from まで飛ぶ
export interface Landmark {
  name: string;
  pos: THREE.Vector3;
  from: THREE.Vector3;
}

// 地面の上の見どころ。(dx, dz) は、そこから見渡せる場所までの隔たりで、up はその場所の、地面からの高さ
export function landmarkOn(heightAt: (x: number, z: number) => number, name: string, { x, z }: { x: number; z: number }, dx: number, dz: number, up: number): Landmark {
  const point = (px: number, pz: number, h: number) => new THREE.Vector3(px, heightAt(px, pz) + h, pz);
  return { name, pos: point(x, z, 0), from: point(x + dx, z + dz, up) };
}

// 近くで音を立てている物の、聞こえる強さ(0..1)
export interface Nearby {
  reef?: number;   // サンゴ礁
  vent?: number;   // 熱水噴出孔
  crater?: number; // 火山の火口
  devil?: number;  // 塵旋風
}

// 音源からの距離に応じた、聞こえる強さ。near までは変わらず、far で聞こえなくなる
export function loudness(distance: number, near: number, far: number): number {
  return THREE.MathUtils.clamp((far - distance) / (far - near), 0, 1) ** 2;
}

// 地面に置く物の細かさ。full: すべて。coarse: 岩やサンゴの形を粗くする。lite: さらに、小さな物を省く
export type Detail = 'full' | 'coarse' | 'lite';

// 降下して自由に飛べる地表。操縦側は地形の中身を知らず、この形だけに依存する。
// 座標は地表ごとのローカル座標で、1単位 = 1m として表示する。
export interface Surface {
  readonly kind: 'earth' | 'moon' | 'mars';
  readonly label: string;
  readonly group: THREE.Group;
  // 空気がなく星空がそのまま見える地表だけが持つ太陽の向き。自前の空を持つ地表は null
  readonly sunDir: THREE.Vector3 | null;
  readonly sea: boolean; // 高さ0に水面があり、もぐれる。その下にある地面の heightAt() は負になる
  readonly landmarks: Landmark[]; // 画面に名前と距離を出す場所。3つまで
  // false の間は、降下の暗転を保ったまま待つ
  readonly ready: boolean;
  prepare(): void;
  heightAt(x: number, z: number): number;
  wrap(pos: THREE.Vector3): void; // 同じ地形が繰り返す地表では、座標を1周期の範囲へ折り返す
  keepOffWalls(pos: THREE.Vector3): void; // 垂直な壁や柱があれば、その手前まで押し戻す
  spawn(): Pose;
  // touring: ツアーで飛んでいる間は true
  follow(camera: THREE.PerspectiveCamera, touring: boolean, detail: Detail): void;
  hear(pos: THREE.Vector3): Nearby;
}
