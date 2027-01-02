import type * as THREE from 'three';
import type { BodyKind } from '../sky/bodies';
import type { Depth } from '../sky/interiors';
import type { Reading } from '../sky/magnetism';
import type { Mission } from '../sky/missions';
import type { Unit } from '../sky/strata';

// 緯度と経度で読める景色。宇宙から見た惑星(mapped.ts)と、実際の地形に降りた地表(site/site.ts)が、同じ道具(ui/maptools.ts)で使える

export type Layer = 'look' | 'strong' | 'photo' | 'radar' | 'infra' | 'height' | 'slope' | 'deep' | 'rock' | 'era' | 'field' | 'sun'; // rock は地質図、era は、地質図を時代で塗った物、sun は日当たり

// 景色に重ねるものと、その切り替え
export interface Views {
  names: boolean;
  grid: boolean;
  plain: boolean;
  spin: boolean;
  year: boolean;    // 1年を早送りする。日当たりの地図で使う
  figures: boolean; // 星座
  circles: boolean; // 天球の線
  inside: boolean;  // 切り開いて、内部を見せる
  field: boolean;   // 磁力線
  craft: boolean;   // 探査機が降りた所や、落ちた所
}

export interface Spot {
  lat: number;
  lon: number; // 東経(-180〜180)
}

// 照準の先の地点
export interface Readout extends Spot {
  at: THREE.Vector3;     // 景色の中での位置
  height: number | null; // 基準面からの高さ(m)
  slope?: number;        // 地面の傾き(度)
  grain?: readonly [photo: number | null, height: number | null]; // 使っているデータの細かさ。写真の1画素と、標高の点の間隔(m)
  layer?: { name: string; bars: string }; // 地面がなく、雲の層に当たったときの、層の名前と気圧
  inside?: Depth; // 切り口に当たったときの、内部の様子。緯度と経度は、中心から見た向き
  field?: Reading & { unit: 'nT' | 'µT' }; // 磁場の地図か磁力線を出しているときの、そこの磁場と、書くときの単位
  rock?: { unit: Unit | null; color: string | null }; // 地質図を出しているときの、そこの単元と、塗ってある色。地図のない所では null
  sun?: { mean: number; high: number; hour: number; color: string; lines: readonly string[] }; // 日当たりの地図を出しているときの、1日の平均の日光(W/m2)と、いまの太陽の高さ(度)と時刻と、塗ってある色と、昼の長さなど
  craft?: Mission; // 探査機の印に当たったときの、その記録
  note?: string; // 値についての断り書き
}

// ある地点の標高
export interface Sample {
  height: number; // m
  grain: number;  // その値のもとになった、標高の点の間隔(m)
  waits?: boolean; // もっと細かい値がまだ届いていないときだけ書く。いま取り寄せている途中なら true、失敗して、次に試すのを待っていれば false
}

// 色で表した値の読み方
export interface Legend {
  low: number;
  high: number;
  unit: string;
  colors: readonly (readonly [value: number, color: string])[];
  ticks: readonly number[];
  value(at: Readout): number | null;
  note?: string;
}

// 名前と色を並べる凡例(地質図)。1つを選ぶと、そこだけを塗る
export interface Keyed {
  by: 'rock' | 'era'; // 成り立ちの仲間か、時代か
  items: readonly { name: string; color: string; more: string; area: readonly [only: number, also: number] }[]; // area は、全表面に占める割合(%)。also は、ほかの時代にもまたがる土地
  chosen: number | null;
  note: string;
}

// 日当たりの地図で、日付を季節の変わり目へ移すボタン
export interface Jump {
  name: string;
  more: string;      // その日付。暦の範囲の外なら、年だけ
  at: number | null; // 移る日時。暦の範囲の外なら null
  now: boolean;      // いまが、その日か
}

// 切り口に見えている層や、磁場の軸の名前と、それを置ける所。見えている所を、先のものから選ぶ
export interface Part {
  title: string;
  color: string;
  aside?: boolean; // 指す所を隠さないように、必ず drop だけずらす
  spots: readonly ((out: THREE.Vector3) => void)[]; // 景色の中での位置を out に入れる
  drop?: number; // ほかの名前と重なるときに、上下へずらしてよい幅(px)
}

export interface Charted {
  readonly kind: BodyKind;
  readonly unit: number; // この座標での1の長さ(km)
  readonly layers: readonly Layer[];
  readonly layer: Layer;
  readonly views: readonly (keyof Views)[]; // 使える切り替え
  readonly legend: Legend | null;
  readonly keyed?: Keyed | null;
  choose?(item: number | null): void; // 名前と色の凡例の、1つを選ぶ。null なら、全部に戻す
  readonly jumps?: readonly Jump[] | null;
  readonly about?: string | null; // 地図の見方。保存する画像にも添える
  later?(from: number, part: number): number | null; // from から、1年の part 倍だけあとの日時。日当たりの地図を出していなければ null
  readonly credit: string; // 写真や標高の出典
  grid?: boolean; // 経緯線を引くか。宇宙から見た惑星では、別に受け取る
  readonly lit?: boolean; // 夜の側も照らして見せる地図か
  nameOf(layer: Layer): string;
  setLayer(layer: Layer): void;
  request(near: boolean): void;
  // その地点の、景色の中での位置を out に入れる。戻り値は、正面からどれだけ見えているか。1で真正面、0より小さければ裏側
  find(spot: Spot, eye: THREE.Vector3, out: THREE.Vector3): number;
  hides?(at: THREE.Vector3, eye: THREE.Vector3): boolean; // at が、手前の地形の陰になっているか
  aim(eye: THREE.Vector3, way: THREE.Vector3, reach?: number): Readout | null; // eye から way の向きに見える地点。reach(ラジアン)より近くに探査機の印があれば、その地点
  parts?(eye: THREE.Vector3): readonly Part[];
  readonly sites?: readonly { one: Mission; spot: Spot }[]; // 見えている探査機の印。名前を先に出す順
  ringAt?(eye: THREE.Vector3, way: THREE.Vector3): { name: string; km: number } | null; // eye から way の向きに見える輪と、惑星の中心からの距離
  // 標高。grain(m)より細かい起伏は、ならす。標高のデータがなければ null
  sample(spot: Spot, grain: number): Sample | null;
  axes(spot: Spot, up: THREE.Vector3, north: THREE.Vector3): void; // その地点での、真上と真北の向き
}
