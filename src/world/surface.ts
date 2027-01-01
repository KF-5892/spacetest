import * as THREE from 'three';
import type { Outside } from '../atmosphere';
import type { StillSky } from '../sky/horizon';
import type { Charted, Spot } from './charted';

export interface Pose {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

// 地表の見どころ。自動操縦では、pos が見渡せる from まで飛ぶ
export interface Landmark {
  name: string;
  card?: string; // 解説カードの名前。省くと、name と同じ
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
  waves?: number;  // 海の波
  town?: number;   // 街のざわめき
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

// 建物のない地表の、飛べる高さと描く範囲
export const LOW_CEILING = 760;
export const SHORT_RANGE: readonly [number, number] = [0.5, 12000];

export type LandKind = 'earth' | 'moon' | 'mars' | 'mercury' | 'venus' | 'jupiter' | 'saturn' | 'uranus' | 'neptune'; // 降りられる天体

// 降下して自由に飛べる地表。操縦側は地形の中身を知らず、この形だけに依存する。
// 座標は地表ごとのローカル座標で、1単位 = 1m として表示する。
export interface Surface {
  readonly id: string; // 地表ごとに違う名前
  readonly kind: LandKind; // どの天体の上か
  readonly label: string;
  readonly group: THREE.Group;
  // 空気がなく星空がそのまま見える地表だけが持つ、太陽の向きと、星の向き。自前の空を持つ地表は null
  readonly sunDir: THREE.Vector3 | null;
  readonly sky?: StillSky | null;
  hides?(way: THREE.Vector3, eye: THREE.Vector3): boolean; // 星空の way の向きが、地面に隠れるか
  readonly sea: boolean; // 高さ0に水面があり、もぐれる。その下にある地面の heightAt() は負になる
  readonly landmarks: Landmark[]; // 画面に名前と距離を出す場所。6つまで
  readonly ceiling: number; // これより高く昇ったら、宇宙へ戻る
  readonly bottom?: string; // 固い地面がないのに、それより下へ行けない所に着いたとき、わけを伝える言葉
  readonly cruise: number;  // 自動操縦で遠くへ向かうときの、地面からの高さ。0なら、まっすぐ向かう
  readonly range: readonly [number, number]; // 描く範囲。カメラからの最短と最長の距離
  readonly wide?: boolean; // 高く昇るほど速く飛んで、遠くまで行ける地表か
  // false の間は、降下の暗転を保ったまま待つ
  readonly ready: boolean;
  readonly progress?: number; // ready になるまでの進み具合(0..1)。データを取り寄せる地表だけが持つ
  readonly busy?: boolean; // 見えている範囲の一部を、まだ作っている途中か
  readonly chart?: Charted | null; // 緯度と経度を読み取れる地表だけが持つ
  readonly credit?: string; // 待っている間に出す、データの出典
  prepare(): void;
  close?(): void; // 使い終わったら、大きなデータを手放す
  // 地面の標高。機体の高さ y を渡すと、その下にある屋根も地面とみなす
  heightAt(x: number, z: number, y?: number): number;
  clearance?(x: number, z: number): number; // 地面に近づける距離。省くと、操縦側の決まった値になる
  room?(pos: THREE.Vector3): number; // 地面のない空で、いちばん近い雲までの距離。飛ぶ速さを、地面からの高さの代わりに決める
  drawn?(pos: THREE.Vector3, eye: THREE.Vector3, out: THREE.Vector3): THREE.Vector3; // 天体の丸みで沈んで見える位置
  strayed?(pos: THREE.Vector3): boolean; // 描ける範囲の果てまで来たか
  over?(pos: THREE.Vector3): Spot; // 真下の緯度と経度
  locate?(spot: Spot): { x: number; z: number }; // その緯度と経度の、この座標での位置
  overlook?(spot: Spot, size: number, from: THREE.Vector3): Landmark | null; // その地点(さしわたし size km)を、from の側から見渡せる所。遠すぎれば null
  wrap(pos: THREE.Vector3): void; // 同じ地形が繰り返す地表では、座標を1周期の範囲へ折り返す
  keepOffWalls(pos: THREE.Vector3): void; // 垂直な壁や柱があれば、その手前まで押し戻す
  spawn(): Pose;
  // touring: ツアーで飛んでいる間は true
  follow(camera: THREE.PerspectiveCamera, touring: boolean, detail: Detail): void;
  hear(pos: THREE.Vector3): Nearby;
  sense(pos: THREE.Vector3): Outside; // 機体の外の温度と圧力
}
