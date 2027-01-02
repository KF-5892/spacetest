import * as THREE from 'three';
import type { Clock } from '../sky/almanac';
import { localOf } from '../sky/nights';
import { NORTH, apparent } from '../sky/seen';
import type { Place, Seen } from '../sky/seen';
import type { Sky, Star } from '../sky/stars';
import { slashed } from './daywords';
import { draw, wideOf } from './figure';

// 「地球から見た惑星」(FR-88)の図に共通の、小さな部品

const { PI, abs, hypot, max, min } = Math;
export const RAD = PI / 180;

// 図に渡す、いまの状態
export interface Scene {
  readonly clock: Clock;
  kind: Seen;
  place: Place;
  sky: Sky | null;
  jump(date: number): void; // 図で日時を選んだ
}

// ---- 日付と時刻。見る場所の時刻で書く ------------------------------------------

export const dateAt = (place: Place, date: number): string => slashed(localOf(place.zone, date));
export const timeAt = (place: Place, date: number): string => new Date(localOf(place.zone, date) + 30000).toISOString().slice(11, 16).replace(/^0/, '');
export const monthDay = (place: Place, date: number): string => dateAt(place, date).replace(/^\d+\//, '');
// 時刻の名前。日本の中では、どこでも同じ
export const zoneText = ({ name, zone }: Place): string => (zone === 'Asia/Tokyo' ? '日本時間' : `${name}の時刻`);

// ---- 星図の写し方 ------------------------------------------------------------

// ahead の向きを真ん中に、天の北を上、東を左に置く。平射図法なので、形はゆがまない
export class Field {
  readonly east: THREE.Vector3;
  readonly up: THREE.Vector3;

  // scale は、真ん中での1ラジアンの長さ(px)
  constructor(readonly ahead: THREE.Vector3, readonly scale: number) {
    this.east = new THREE.Vector3().crossVectors(NORTH, ahead).normalize();
    this.up = new THREE.Vector3().crossVectors(ahead, this.east);
  }

  // 真ん中からの位置(px)。右と下が正
  at(way: THREE.Vector3): [x: number, y: number] {
    const k = (2 * this.scale) / max(1e-3, 1 + way.dot(this.ahead));
    return [-way.dot(this.east) * k, -way.dot(this.up) * k];
  }

  from(x: number, y: number): THREE.Vector3 {
    const [e, u] = [-x / this.scale, -y / this.scale];
    const r = (e * e + u * u) / 4;
    return this.ahead.clone().multiplyScalar(1 - r).addScaledVector(this.east, e).addScaledVector(this.up, u).divideScalar(1 + r);
  }
}

// ways が全部おさまる写し方。pad は、まわりに空ける幅(px)、least は、図の横幅に入れる最小の角度(度)
export function fieldOf(ways: readonly THREE.Vector3[], wide: number, tall: number, pad: number, least: number): Field {
  let ahead = ways.reduce((sum, way) => sum.add(way), new THREE.Vector3()).normalize();
  let scale = 1;
  for (let n = 0; n < 4; n++) {
    const field = new Field(ahead, 1);
    const spots = ways.map((way) => field.at(way));
    const [xs, ys] = [spots.map(([x]) => x), spots.map(([, y]) => y)];
    const [left, right, top, bottom] = [min(...xs), max(...xs), min(...ys), max(...ys)];
    scale = min((wide - 2 * pad) / max(1e-6, right - left), (tall - 2 * pad) / max(1e-6, bottom - top), wide / (least * RAD));
    ahead = field.from((left + right) / 2, (top + bottom) / 2);
  }
  return new Field(ahead, scale);
}

// ---- 星と星座 ----------------------------------------------------------------

// 星の丸の半径(px)。明るい星ほど大きい
export const starSize = (magnitude: number): number => min(4.2, 3.2 * 10 ** (-0.115 * magnitude));
const round = (x: number) => x.toFixed(1);
const discPath = (x: number, y: number, r: number): string => `M${round(x - r)} ${round(y)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(2 * r).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-2 * r).toFixed(2)} 0`;

// 枠の中の星を、明るい順に most 個まで描き、描いた星を返す
export function drawStars(sky: Sky, field: Field, wide: number, tall: number, most: number, into: Element): { star: Star; x: number; y: number }[] {
  const inside = (x: number, y: number, gap = 0) => abs(x) < wide / 2 + gap && abs(y) < tall / 2 + gap;
  const reach = Math.cos(min(PI / 2, (1.2 * hypot(wide, tall)) / 2 / field.scale));
  let lines = '';
  for (const { chains } of sky.constellations) {
    for (const chain of chains) {
      if (!chain.some(({ way }) => way.dot(field.ahead) > reach)) continue;
      const spots = chain.map(({ way }) => field.at(way));
      spots.slice(1).forEach(([x, y], i) => {
        const [x0, y0] = spots[i];
        if (hypot(x - x0, y - y0) < 2 * max(wide, tall) && (inside(x, y, 200) || inside(x0, y0, 200))) lines += `M${round(x0)} ${round(y0)}L${round(x)} ${round(y)}`;
      });
    }
  }
  draw('path', { class: 'lines', d: lines }, into);
  const seen: { star: Star; x: number; y: number }[] = [];
  for (const star of sky.stars) {
    if (star.way.dot(field.ahead) < reach) continue;
    const [x, y] = field.at(star.way);
    if (inside(x, y)) seen.push({ star, x, y });
  }
  seen.sort((a, b) => a.star.magnitude - b.star.magnitude);
  const shown = seen.slice(0, most);
  // 明るさで3つに分けて、暗い星ほど淡くする
  for (const [name, low, high] of [['bright', -9, 2.5], ['middle', 2.5, 4.5], ['faint', 4.5, 9]] as const) {
    draw('path', { class: `stars ${name}`, d: shown.filter(({ star: { magnitude } }) => magnitude >= low && magnitude < high).map(({ star, x, y }) => discPath(x, y, starSize(star.magnitude))).join('') }, into);
  }
  return shown;
}

// ---- 名前の置き方 ------------------------------------------------------------

export type Box = readonly [left: number, top: number, right: number, bottom: number];
export const shared = (a: Box, b: Box) => max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]));
const SIDES: readonly (readonly [x: number, y: number, anchor: 'start' | 'middle' | 'end'])[] = [ // 丸の右・左・上・下と、ななめ
  [1, 0, 'start'], [-1, 0, 'end'], [0, -1, 'middle'], [0, 1, 'middle'], [0.75, -0.75, 'start'], [0.75, 0.75, 'start'], [-0.75, -0.75, 'end'], [-0.75, 0.75, 'end'],
];

// 先に書いた名前と丸には、決して重ねず、線にもなるべく重ねないように、名前を書いていく。空いた所がなければ、書かない
export class Tags {
  private hard: Box[] = [];
  private soft: Box[] = [];
  private names: Box[] = []; // 書いた名前

  constructor(private readonly edge: Box) {}

  // いまの置き方の写し。動く物の名前を、書き直すたびに、ここから置き直す
  copy(): Tags {
    const tags = new Tags(this.edge);
    [tags.hard, tags.soft] = [[...this.hard], this.soft];
    return tags;
  }

  dot(x: number, y: number, r: number): void {
    this.hard.push([x - r, y - r, x + r, y + r]);
  }
  block(left: number, top: number, right: number, bottom: number): void {
    this.hard.push([left, top, right, bottom]);
  }
  // 書いた名前を、丸が隠すか
  hidden(x: number, y: number, r: number): boolean {
    return this.names.some((box) => shared(box, [x - r, y - r, x + r, y + r]) > 0);
  }
  // 線の上の点
  line(x: number, y: number): void {
    this.soft.push([x - 4, y - 4, x + 4, y + 4]);
  }

  put(into: Element, words: string, x: number, y: number, r: number, name = '', size = 11): boolean {
    const [wide, tall] = [wideOf(words, size), size + 1];
    let [best, least]: [{ box: Box; anchor: string } | null, number] = [null, Infinity];
    for (const gap of [r + 4, r + 11]) {
      for (const [i, [dx, dy, anchor]] of SIDES.entries()) {
        const at = x + dx * gap - wide * (anchor === 'start' ? 0 : anchor === 'end' ? 1 : 0.5);
        const top = y + dy * gap - tall * (0.5 - 0.5 * Math.sign(dy));
        const box: Box = [at, top, at + wide, top + tall];
        if (box[0] < this.edge[0] + 2 || box[1] < this.edge[1] + 2 || box[2] > this.edge[2] - 2 || box[3] > this.edge[3] - 2) continue;
        if (this.hard.some((other) => shared(box, other) > 3)) continue;
        const cost = this.soft.reduce((sum, other) => sum + shared(box, other), 0) + 3 * i + (gap > r + 5 ? 20 : 0);
        if (cost < least) [best, least] = [{ box, anchor }, cost];
      }
    }
    if (!best) return false;
    const { box, anchor } = best;
    this.hard.push([box[0] - 2, box[1] - 1, box[2] + 2, box[3] + 1]);
    this.names.push(box);
    draw('text', { class: name, x: round(anchor === 'start' ? box[0] : anchor === 'end' ? box[2] : (box[0] + box[2]) / 2), y: round(box[3] - 2.5), style: `text-anchor: ${anchor}; font-size: ${size}px` }, into).textContent = words;
    return true;
  }
}

// ---- 満ち欠けの絵 ------------------------------------------------------------

// 光っている部分の形。右側が光るとして、中心が原点、半径 r
export function litPath(lit: number, r: number): string {
  const wide = abs(1 - 2 * lit) * r;
  return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${wide.toFixed(2)} ${r} 0 0 ${lit > 0.5 ? 1 : 0} 0 ${-r}Z`;
}

// 空での、kind から見た太陽の側。天の北を上、東を左にした図で、右から時計回りに測った角度(度)
export function brightSide(kind: Seen, date: number): number {
  const field = new Field(apparent(kind, date).way, 1);
  const { way } = apparent('sun', date);
  return Math.atan2(-way.dot(field.up), -way.dot(field.east)) / RAD;
}
