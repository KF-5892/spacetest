import { crafts } from '../sky/crafts';
import type { Mark, Mission } from '../sky/missions';
import { draw, make } from './figure';

// 探査機の印(FR-81)を、画面の部品や図に描く。形と大きさは、惑星の上の印(world/craftmarks.ts)と同じ

// 中心が (0, 0) で、丸の半径が5
export const SHAPES: Record<Mark, string> = {
  land: 'M5 0A5 5 0 1 1-5 0A5 5 0 1 1 5 0Z',
  lost: 'M-2.97-4.81 0-1.84 2.97-4.81 4.81-2.97 1.84 0 4.81 2.97 2.97 4.81 0 1.84-2.97 4.81-4.81 2.97-1.84 0-4.81-2.97Z',
  hit: 'M0-6.1 6.1 0 0 6.1-6.1 0Z',
  air: 'M-5.75-3.75H5.75L0 6.2Z',
};

export const PASS = '#d5dce8'; // 通過の点
export const ORBIT = '#8ba0c9'; // 周回の帯

// 印の図形を置く。hollow なら、中を抜く
export function drawMark(into: Element, mark: Mark, hollow: boolean, set: Record<string, string | number> = {}): SVGElement {
  const { color } = crafts()!.MARKS[mark];
  const shape = draw('path', { d: SHAPES[mark], class: 'craft-mark', fill: hollow ? '#0a1220' : color, stroke: hollow ? color : '#040914', 'stroke-width': hollow ? 1.8 : 1, ...set }, into);
  return shape;
}

function blank(): SVGElement {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '-7.5 -7.5 15 15');
  icon.setAttribute('class', 'craft-icon');
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}
export function markIcon(mark: Mark, hollow = false): SVGElement {
  const icon = blank();
  drawMark(icon, mark, hollow);
  return icon;
}
// 通った物は点、回った物は帯
export function wayIcon(deed: 'pass' | 'orbit', lost = false): SVGElement {
  const icon = blank();
  const fill = lost ? crafts()!.MARKS.lost.color : deed === 'pass' ? PASS : ORBIT;
  draw(deed === 'pass' ? 'circle' : 'rect', { fill, ...(deed === 'pass' ? { r: 3 } : { x: -6.5, y: -2, width: 13, height: 4, rx: 2 }) }, icon);
  return icon;
}

// 印の読み方。その天体にある印だけを並べる
export function markKeys(of: readonly Mission[]): HTMLElement[] {
  const { MARKS, markOf, vague } = crafts()!;
  const marks = (Object.keys(MARKS) as Mark[]).filter((mark) => of.some((one) => markOf(one) === mark));
  const unsure = of.find(vague);
  return [...marks.map((mark) => [mark, false, MARKS[mark].name] as const), ...(unsure ? [[markOf(unsure), true, '中抜きは、位置が不確か'] as const] : [])].map(([mark, hollow, words]) => {
    const key = make('span');
    key.append(markIcon(mark, hollow), words);
    return key;
  });
}
