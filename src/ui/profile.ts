// 高さごとの気温(海では、深さごとの水温)のグラフ。大気の解説に入れる(FR-34)

import { along } from '../atmosphere';
import { degrees } from './gauges';

export interface Line {
  name: string;
  points: readonly (readonly [at: number, celsius: number])[];
}

export interface Profile {
  title: string;
  measure: string; // 縦の軸の呼び名と単位
  unit: string;
  down: boolean;   // 縦の軸が、下へ行くほど大きいか
  ticks: readonly number[];    // 縦の軸の目盛り。最初と最後が、描く範囲の両端になる
  heat: readonly number[];     // 横の軸(℃)の目盛り。同じく両端を兼ねる
  lines: readonly Line[];      // 最初の線を目立たせ、ほかは比べるために薄く描く
  layers?: readonly (readonly [name: string, at: number])[]; // 高さごとの層の名前と、その高さ
}

const WIDTH = 288;
const HEIGHT = 150;
const [LEFT, RIGHT, TOP, BOTTOM] = [42, 272, 8, 130]; // グラフの枠
const NAME_AT = 0.52; // 線の名前を書く高さ。範囲に対する割合

const svg = (name: string, attributes: Record<string, string | number>, text = ''): SVGElement => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
};

export class ProfileChart {
  private readonly host: HTMLElement;
  private profile: Profile | undefined;
  private here: SVGElement | null = null; // 今いる所の印

  constructor(host: HTMLElement) {
    this.host = host;
  }

  draw(profile: Profile | undefined): void {
    this.profile = profile;
    this.here = null;
    this.host.replaceChildren();
    if (!profile) return;
    const { title, measure, unit, ticks, heat, lines, layers } = profile;
    const caption = document.createElement('figcaption');
    const reading = document.createElement('span'); // グラフの題。なぞっている間は、その高さでの値
    const legend = document.createElement('span');
    legend.className = 'here';
    legend.textContent = '現在地';
    reading.textContent = title;
    caption.append(reading, legend);

    const chart = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img' });
    chart.setAttribute('aria-label', `${title}。` + lines.map(({ name, points }) =>
      `${name}: ${points.map(([at, celsius]) => `${at} ${unit}で${degrees(celsius)} ℃`).join('、')}`).join('。'));
    for (const at of ticks) {
      chart.append(
        svg('line', { class: 'grid', x1: LEFT, x2: RIGHT, y1: this.y(at), y2: this.y(at) }),
        svg('text', { x: LEFT - 5, y: this.y(at) + 3.5, 'text-anchor': 'end' }, at === ticks[ticks.length - 1] ? `${at.toLocaleString()} ${unit}` : at.toLocaleString()),
      );
    }
    for (const celsius of heat) {
      chart.append(
        svg('line', { class: 'grid', x1: this.x(celsius), x2: this.x(celsius), y1: TOP, y2: BOTTOM }),
        svg('text', { x: this.x(celsius), y: BOTTOM + 14, 'text-anchor': 'middle' }, `${String(celsius).replace('-', '−')}${celsius === heat[heat.length - 1] ? '℃' : ''}`),
      );
    }
    for (const [name, at] of layers ?? []) chart.append(svg('text', { x: RIGHT - 4, y: this.y(at) + 3.5, 'text-anchor': 'end' }, name));
    [...lines].reverse().forEach((line, i) => {
      const main = i === lines.length - 1;
      chart.append(svg('polyline', { class: main ? 'main' : 'other', points: line.points.map(([at, celsius]) => `${this.x(celsius).toFixed(1)},${this.y(at).toFixed(1)}`).join(' ') }));
      if (lines.length > 1) {
        const at = NAME_AT * ticks[ticks.length - 1];
        chart.append(svg('text', { class: main ? 'main' : 'other', x: this.x(along(line.points, at)) + 7, y: this.y(at) + 3.5 }, line.name));
      }
    });
    this.here = svg('circle', { class: 'here', r: 4.5 });
    const cross = svg('line', { class: 'cross', x1: LEFT, x2: RIGHT });
    chart.append(this.here, cross);

    const point = (e: PointerEvent) => {
      const box = chart.getBoundingClientRect();
      const share = (((e.clientY - box.top) / box.height) * HEIGHT - TOP) / (BOTTOM - TOP);
      const [from, to] = [ticks[0], ticks[ticks.length - 1]];
      const at = from + (to - from) * Math.min(1, Math.max(0, profile.down ? share : 1 - share));
      for (const end of ['y1', 'y2']) cross.setAttribute(end, String(this.y(at)));
      chart.classList.add('pointed');
      const known = lines.filter(({ points }) => at <= points[points.length - 1][0]); // 測った値のない高さでは、何も言わない
      const values = known.map(({ name, points }) => `${lines.length > 1 ? `${name} ` : ''}${degrees(along(points, at))}℃`);
      reading.textContent = `${measure}${Math.round(at).toLocaleString()} ${unit}: ${values.join(' ┆ ')}`;
    };
    const leave = () => {
      chart.classList.remove('pointed');
      reading.textContent = title;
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
    here.setAttribute('cy', this.y(Math.min(at, profile.ticks[profile.ticks.length - 1])).toFixed(1));
  }

  private x(celsius: number): number {
    const { heat } = this.profile!;
    return LEFT + ((RIGHT - LEFT) * (celsius - heat[0])) / (heat[heat.length - 1] - heat[0]);
  }

  private y(at: number): number {
    const { ticks, down } = this.profile!;
    const share = (at - ticks[0]) / (ticks[ticks.length - 1] - ticks[0]);
    return TOP + (BOTTOM - TOP) * (down ? share : 1 - share);
  }
}
