// 高さごとの気温(海では深さごとの水温、巨大惑星では気圧ごとの気温)のグラフ。大気の解説に入れる(FR-34, FR-76)

import { along } from '../atmosphere';
import { degrees } from './gauges';

export interface Line {
  name: string;
  points: readonly (readonly [at: number, celsius: number])[];
  known?: number; // 縦の軸でここより先は、計算した値。点線で描く
  left?: boolean; // 名前を、線の左に書くか
}

export interface Profile {
  title: string;
  measure: string; // 縦の軸の呼び名と単位
  unit: string;
  down: boolean;   // 縦の軸が、下へ行くほど大きいか
  log?: boolean;   // 縦の軸の値が、どれも10を底とする対数か。画面には、元の値を出す
  ticks: readonly number[];    // 縦の軸の目盛り
  ends?: readonly [from: number, to: number]; // 描く範囲の両端。省くと、目盛りの最初と最後
  heat: readonly number[];     // 横の軸(℃)の目盛り。同じく両端を兼ねる
  lines: readonly Line[];      // 最初の線を目立たせ、ほかは比べるために薄く描く
  names?: number;              // 線の名前を書く所の、縦の軸の値。省くと、真ん中の少し先
  layers?: readonly (readonly [name: string, at: number, to?: number])[]; // 層の名前と、その高さ。to があれば、そこまでの帯も描く
  tall?: number; // 枠の縦の長さ。省くと122
}

const WIDTH = 288;
const [LEFT, RIGHT, TOP] = [42, 272, 8]; // グラフの枠
const HINT = 'グラフをなぞると、値を読めます';

const svg = (name: string, attributes: Record<string, string | number>, text = ''): SVGElement => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
};

export class ProfileChart {
  private readonly host: HTMLElement;
  private profile: Profile | undefined;
  private bottom = 0; // 枠の下の端
  private here: SVGElement | null = null; // 今いる所の印

  constructor(host: HTMLElement) {
    this.host = host;
  }

  draw(profile: Profile | undefined): void {
    this.profile = profile;
    this.here = null;
    this.host.replaceChildren();
    if (!profile) return;
    const { title, measure, unit, log, ticks, heat, lines, layers } = profile;
    const [from, to] = this.ends;
    const { names = from + 0.52 * (to - from), tall = 122 } = profile;
    const bottom = this.bottom = TOP + tall;
    const height = bottom + 20;
    const value = (at: number): string => {
      const shown = log ? 10 ** at : at;
      return shown < 9.95 && log ? shown.toFixed(1) : Math.round(shown).toLocaleString();
    };
    const words = (text: string, style = '') => {
      const node = document.createElement('span');
      node.className = style;
      node.textContent = text;
      return node;
    };
    const caption = document.createElement('figcaption');
    const reading = words(HINT, 'reading'); // なぞっている間は、その高さでの値
    caption.append(words(title), ...(lines.some(({ known }) => known !== undefined) ? [words('計算', 'guess')] : []), words('現在地', 'here'), reading);

    const chart = svg('svg', { viewBox: `0 0 ${WIDTH} ${height}`, role: 'img' });
    chart.setAttribute('aria-label', `${title}。` + lines.map(({ name, points, known = Infinity }) =>
      `${name}: ${points.map(([at, celsius]) => `${log ? value(at) : at} ${unit}で${degrees(celsius)} ℃${at > known ? '(計算)' : ''}`).join('、')}`).join('。'));
    for (const [, top, base] of layers ?? []) {
      if (base !== undefined) chart.append(svg('rect', { x: LEFT, y: this.y(top), width: RIGHT - LEFT, height: this.y(base) - this.y(top) }));
    }
    const named = log ? 0 : ticks.length - 1; // 単位を付ける目盛り。1万を超える数に付けると、枠からはみ出す
    ticks.forEach((at, i) => {
      chart.append(
        svg('line', { class: 'grid', x1: LEFT, x2: RIGHT, y1: this.y(at), y2: this.y(at) }),
        svg('text', { x: LEFT - 5, y: this.y(at) + 3.5, 'text-anchor': 'end' }, `${log ? Math.round(10 ** at).toLocaleString() : at.toLocaleString()}${i === named ? ` ${unit}` : ''}`),
      );
    });
    for (const celsius of heat) {
      chart.append(
        svg('line', { class: 'grid', x1: this.x(celsius), x2: this.x(celsius), y1: TOP, y2: bottom }),
        svg('text', { x: this.x(celsius), y: bottom + 14, 'text-anchor': 'middle' }, `${String(celsius).replace('-', '−')}${celsius === heat[heat.length - 1] ? '℃' : ''}`),
      );
    }
    for (const [name, at, base = at] of layers ?? []) chart.append(svg('text', { x: RIGHT - 4, y: this.y((at + base) / 2) + 3.5, 'text-anchor': 'end' }, name));
    [...lines].reverse().forEach(({ name, points, known = Infinity, left }, i) => {
      const style = i === lines.length - 1 ? 'main' : 'other';
      const draw = (part: Line['points'], kind: string) =>
        chart.append(svg('polyline', { class: kind, points: part.map(([at, celsius]) => `${this.x(celsius).toFixed(1)},${this.y(at).toFixed(1)}`).join(' ') }));
      const beyond = points.filter(([at]) => at > known);
      const border = beyond.length ? [[known, along(points, known)] as const] : [];
      draw([...points.filter(([at]) => at <= known), ...border], style);
      if (beyond.length) draw([...border, ...beyond], `${style} guess`);
      if (lines.length > 1) {
        chart.append(svg('text', { class: style, x: this.x(along(points, names)) + (left ? -7 : 7), y: this.y(names) + 3.5, 'text-anchor': left ? 'end' : 'start' }, name));
      }
    });
    this.here = svg('circle', { class: 'here', r: 4.5 });
    const cross = svg('line', { class: 'cross', x1: LEFT, x2: RIGHT });
    chart.append(this.here, cross);

    const point = (e: PointerEvent) => {
      const box = chart.getBoundingClientRect();
      const share = (((e.clientY - box.top) / box.height) * height - TOP) / tall;
      const at = from + (to - from) * Math.min(1, Math.max(0, profile.down ? share : 1 - share));
      for (const end of ['y1', 'y2']) cross.setAttribute(end, String(this.y(at)));
      chart.classList.add('pointed');
      const given = lines.filter(({ points }) => at >= points[0][0] && at <= points[points.length - 1][0]); // 値のない高さでは、何も言わない
      reading.replaceChildren(`${measure}${value(at)} ${unit}: `, ...given.flatMap(({ name, points, known = Infinity }, i) =>
        [`${i ? ' ┆ ' : ''}${lines.length > 1 ? `${name} ` : ''}`, words(`${degrees(along(points, at))}℃`, at > known ? 'guessed' : '')]));
    };
    const leave = () => {
      chart.classList.remove('pointed');
      reading.textContent = HINT;
    };
    chart.addEventListener('pointerdown', point as EventListener);
    chart.addEventListener('pointermove', point as EventListener);
    chart.addEventListener('pointerleave', ((e: PointerEvent) => { if (e.pointerType === 'mouse') leave(); }) as EventListener); // 指では、離したあとも残す
    this.host.append(caption, chart);
  }

  // 今いる所。at は、縦の軸の値
  mark(at: number, celsius: number): void {
    const { here, profile } = this;
    if (!here || !profile) return;
    here.setAttribute('cx', this.x(celsius).toFixed(1));
    here.setAttribute('cy', this.y(Math.min(at, this.ends[1])).toFixed(1));
  }

  private get ends(): readonly [from: number, to: number] {
    const { ticks, ends } = this.profile!;
    return ends ?? [ticks[0], ticks[ticks.length - 1]];
  }

  private x(celsius: number): number {
    const { heat } = this.profile!;
    return LEFT + ((RIGHT - LEFT) * (celsius - heat[0])) / (heat[heat.length - 1] - heat[0]);
  }

  private y(at: number): number {
    const { down } = this.profile!;
    const [from, to] = this.ends;
    const share = (at - from) / (to - from);
    return TOP + (this.bottom - TOP) * (down ? share : 1 - share);
  }
}
