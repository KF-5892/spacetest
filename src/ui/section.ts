import { MathUtils } from 'three';
import type { Path } from '../sky/geodesy';
import type { Charted, Spot } from '../world/charted';
import { about, number } from './words';

// 測った線に沿った断面(FR-75)。画面の欄にも、保存する画像にも、同じ描き方で描く

export interface Stop extends Spot {
  km: number;     // 始点からの道のり
  height: number; // 標高(m)
  grain: number;  // その値のもとになった、標高の点の間隔(m)
}

export interface Section {
  km: number;
  stops: readonly Stop[]; // 等しい間隔に並ぶ
  low: number;    // いちばん低い所と高い所(m)
  high: number;
  fine: number;   // 標高の点の間隔(m)の、いちばん細かい所と粗い所での値
  coarse: number;
  waits: boolean; // もっと細かい標高を、取り寄せている途中か
  lacks: boolean; // もっと細かい標高が、まだ届いていない所があるか
}

const [FEWEST, MOST] = [60, 600]; // 断面の、区切りの数

// 線に沿って標高を読む。標高が届いていなければ null
export function cut(chart: Charted, path: Path): Section | null {
  const metres = 1000 * path.km;
  let [finest, late, lacks] = [Infinity, false, false];
  const note = (waits?: boolean) => {
    late ||= !!waits;
    lacks ||= waits !== undefined;
  };
  for (let i = 0; i <= 40; i++) {
    const sample = chart.sample(path.at(i / 40), metres / MOST);
    if (!sample) return null;
    finest = Math.min(finest, sample.grain);
    note(sample.waits);
  }
  const count = Math.min(MOST, Math.max(FEWEST, Math.ceil(metres / finest)));
  const stops = Array.from({ length: count + 1 }, (_, i): Stop => {
    const spot = path.at(i / count);
    const { height, grain, waits } = chart.sample(spot, metres / count)!;
    note(waits);
    return { ...spot, km: (path.km * i) / count, height, grain: Math.max(grain, metres / count) };
  });
  const [heights, grains] = [stops.map(({ height }) => height), stops.map(({ grain }) => grain)];
  return { km: path.km, stops, low: Math.min(...heights), high: Math.max(...heights), fine: Math.min(...grains), coarse: Math.max(...grains), waits: late, lacks };
}

// 線の途中の、道のりの割合が share の所
export function stopAt({ stops }: Section, share: number): Stop {
  const at = share * (stops.length - 1);
  const i = Math.min(Math.floor(at), stops.length - 2);
  const mix = (a: number, b: number) => a + (b - a) * (at - i);
  const [a, b] = [stops[i], stops[i + 1]];
  return { ...(at - i < 0.5 ? a : b), km: mix(a.km, b.km), height: mix(a.height, b.height) };
}

// ---- 描き方 ----

export type Box = readonly [x: number, y: number, w: number, h: number];
const [LEFT, RIGHT, TOP, BOTTOM] = [48, 14, 7, 17]; // 図のまわりの余白(px)
export const INK = { line: '#ffd75e', text: '#a9bddd', strong: '#e6f2ff', grid: 'rgba(127, 212, 255, 0.17)' };
let family = '';
export const font = (size: number, weight = 400): string => `${weight} ${size}px ${family ||= getComputedStyle(document.body).fontFamily}`;

// 切りのよい間隔のうち、目盛りが least 個以上になる、いちばん広いもの
function ticks(low: number, high: number, least: number): number[] {
  for (let base = 10 ** Math.ceil(Math.log10(high - low)); ; base /= 10) {
    for (const step of [base, base / 2, base / 5]) {
      const [first, last] = [Math.ceil(low / step - 1e-9), Math.floor(high / step + 1e-9)];
      if (last - first + 1 >= least) return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
    }
  }
}
const digitsOf = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

// 横の位置を、道のりの割合に直す
export const shareAt = (x: number, wide: number): number => Math.min(1, Math.max(0, (x - LEFT) / (wide - LEFT - RIGHT)));

// 図の縦の範囲(m)。平らな所で、わずかな起伏を山のように見せないよう、狭くなりすぎないようにする
function rangeOf({ km, low, high }: Section): [low: number, high: number] {
  const reach = 0.54 * Math.max(high - low, 5, km / 2);
  return [(low + high) / 2 - reach, (low + high) / 2 + reach];
}

// 縦が、横の何倍に伸びているか
export function stretchOf(section: Section, [, , w, h]: Box): number {
  const [low, high] = rangeOf(section);
  return ((h - TOP - BOTTOM) / (high - low)) / ((w - LEFT - RIGHT) / (1000 * section.km));
}

// 断面図を描く。traced は、なぞっている所の割合
export function drawSection(c: CanvasRenderingContext2D, section: Section, [x, y, w, h]: Box, traced: number | null, sea: boolean): void {
  const { stops, km } = section;
  const [left, top, wide, tall] = [x + LEFT, y + TOP, w - LEFT - RIGHT, h - TOP - BOTTOM];
  const [low, high] = rangeOf(section);
  const px = (at: number) => left + (wide * at) / km;
  const py = (height: number) => top + (tall * (high - height)) / (high - low);

  c.save();
  c.font = font(10);
  c.lineWidth = 1;
  const rows = ticks(low, high, Math.max(2, Math.floor(tall / 30)));
  const inKm = rows[1] - rows[0] >= 500;
  c.textAlign = 'right';
  c.textBaseline = 'middle';
  for (const [i, height] of rows.entries()) {
    const at = Math.round(py(height)) + 0.5;
    c.strokeStyle = sea && height === 0 ? 'rgba(127, 212, 255, 0.55)' : INK.grid;
    c.beginPath();
    c.moveTo(left, at);
    c.lineTo(left + wide, at);
    c.stroke();
    c.fillStyle = INK.text;
    const value = inKm ? height / 1000 : height;
    c.fillText(number(value, digitsOf((rows[1] - rows[0]) / (inKm ? 1000 : 1))) + (i === rows.length - 1 ? (inKm ? ' km' : ' m') : ''), left - 6, at);
  }
  const metres = km < 2;
  const long = metres ? 1000 * km : km;
  const columns = ticks(0, long, Math.max(2, Math.floor(wide / 90)));
  c.textBaseline = 'alphabetic';
  for (const [i, at] of columns.entries()) {
    const spot = px(metres ? at / 1000 : at);
    const last = i === columns.length - 1;
    c.textAlign = spot > left + wide - 14 ? 'right' : 'center';
    c.fillText(number(at, digitsOf(columns[1] - columns[0])) + (last ? (metres ? ' m' : ' km') : ''), spot > left + wide - 14 ? left + wide + RIGHT - 2 : spot, y + h - 4);
  }

  c.beginPath();
  stops.forEach(({ km: at, height }, i) => (i ? c.lineTo(px(at), py(height)) : c.moveTo(px(at), py(height))));
  c.strokeStyle = INK.line;
  c.lineWidth = 2;
  c.lineJoin = c.lineCap = 'round';
  c.stroke();
  c.lineTo(left + wide, top + tall);
  c.lineTo(left, top + tall);
  c.fillStyle = 'rgba(255, 215, 94, 0.13)';
  c.fill();
  c.font = font(11, 700);
  c.fillStyle = INK.strong;
  for (const [name, { km: at, height }, side] of [['A', stops[0], 1], ['B', stops[stops.length - 1], -1]] as const) {
    c.textAlign = side > 0 ? 'left' : 'right';
    c.fillText(name, px(at) + 4 * side, height > (low + high) / 2 ? top + tall - 4 : top + 9); // 線にかからない側に書く
  }

  if (traced !== null) {
    const { km: at, height } = stopAt(section, traced);
    c.strokeStyle = 'rgba(230, 242, 255, 0.75)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(px(at), top);
    c.lineTo(px(at), top + tall);
    c.stroke();
    c.beginPath();
    c.arc(px(at), py(height), 4.5, 0, 2 * Math.PI);
    c.fillStyle = INK.strong;
    c.strokeStyle = '#040a16';
    c.lineWidth = 2;
    c.fill();
    c.stroke();
  }
  c.restore();
}

// 図の下に添える言葉。stretch は、縦が横の何倍に伸びているか
export function sectionNote({ km, stops, low, high, fine, coarse }: Section, stretch: number): string {
  const inKm = high - low >= 2000;
  const height = (metres: number) => (inKm ? number(metres / 1000, 1) : number(metres));
  const slope = Math.abs(MathUtils.radToDeg(Math.atan((stops[stops.length - 1].height - stops[0].height) / (1000 * km))));
  const times = stretch >= 9.95 ? number(Number(stretch.toPrecision(2))) : number(stretch, 1);
  const grain = coarse > 1.5 * fine ? `${about(fine)}〜${about(coarse).slice(1)}` : about(fine);
  return `標高 ${height(low)}〜${height(high)} ${inKm ? 'km' : 'm'}、平均の傾き ${number(slope, slope < 1 ? 2 : slope < 10 ? 1 : 0)}°。縦は横の${times}倍。標高は${grain}ごとの値`;
}
