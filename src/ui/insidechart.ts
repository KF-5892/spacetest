import { insideCard, insideTitle } from '../insidecards';
import { BODIES } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { STUFF, WITHIN, depthsCsv, interiorOf, shellsCsv } from '../sky/interiors';
import type { Depth, Interior } from '../sky/interiors';
import { draw, make } from './figure';
import { saveCsv } from './save';
import { atmospheres, number, pressure, three, within } from './words';

// ============================================================
// 太陽系の地図の「内部」(FR-79)。全部の天体の輪切りを、同じ大きさにそろえて並べ、
// 選んだ天体の、深さごとの密度・圧力・重力のグラフと、層の表を出す
// ============================================================

type Mark = 'density' | 'pressure' | 'gravity';
const MARKS: Record<Mark, string> = { density: 'g/cm³', pressure: 'GPa', gravity: 'm/s²' };
const HINT = 'グラフをなぞると、その深さの値を読めます';
const [LEFT, RIGHT, TOP, BAND, FOOT] = [44, 8, 6, 13, 34]; // グラフの枠の外の幅と、層の帯の高さ(px)
const TALL = 200; // グラフの枠の高さ(px)
const FINE = 24;  // 1つの層を、いくつに分けて線を引くか

// 切りのよい目盛り。0から top までを、およそ count 個に分ける
function ticks(top: number, count: number): number[] {
  const rough = top / count;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * unit).find((n) => n >= rough)!;
  return Array.from({ length: Math.floor(top / step + 1e-9) + 1 }, (_, i) => i * step);
}

// 輪切りの図。r は外側の半径(px)
function rings({ shells, radius }: Interior, r: number): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `${-r - 1} ${-r - 1} ${2 * r + 2} ${2 * r + 2}`);
  for (const [i, { stuff, top }] of [...shells.entries()].reverse()) {
    const size = (r * top) / radius;
    const thin = Math.min(size - (i ? (r * shells[i - 1].top) / radius : 0), i < shells.length - 1 ? (r * shells[i + 1].top) / radius - size : r) < 3;
    draw('circle', { r: size.toFixed(2), fill: STUFF[stuff].color, ...(thin || i === shells.length - 1 ? {} : { class: 'edge' }) }, svg);
  }
  return svg;
}

const chipOf = (color: string): HTMLElement => {
  const chip = make('i', '', 'chip');
  chip.style.background = color;
  return chip;
};

export class InsideChart {
  private readonly all = document.getElementById('inside-all')!;
  private readonly head = document.getElementById('inside-head')!;
  private readonly plot = document.getElementById('inside-plot') as unknown as SVGSVGElement;
  private readonly reading = document.getElementById('inside-reading')!;
  private readonly list = document.getElementById('inside-list')!;
  private readonly go = document.getElementById('inside-go') as HTMLButtonElement;
  private readonly marks = [...document.querySelectorAll<HTMLButtonElement>('#inside-marks button')];
  private readonly faces = new Map<BodyKind, HTMLButtonElement>();
  private kind: BodyKind = 'earth';
  private mark: Mark = 'density';
  private pointer: { line: SVGElement; dot: SVGElement } | null = null;
  private at = 0; // 読んでいる深さの、半径に対する割合
  private frame = { x: (_share: number) => 0, y: (_value: number) => 0, wide: 1 }; // グラフの枠の中の位置

  constructor(onPick: (kind: BodyKind) => void, onGo: (kind: BodyKind) => void) {
    for (const kind of WITHIN) {
      const button = make('button');
      button.append(rings(interiorOf(kind), 21), make('span', BODIES[kind].name));
      button.addEventListener('click', () => onPick(kind));
      this.faces.set(kind, button);
    }
    this.all.replaceChildren(...this.faces.values());
    document.getElementById('inside-keys')!.replaceChildren(...Object.values(STUFF).map(({ name, color }) => {
      const key = make('span', name);
      key.prepend(chipOf(color));
      return key;
    }));
    for (const button of this.marks) button.addEventListener('click', () => {
      const held = this.plot.classList.contains('pointed') ? this.at : null; // 読んでいる深さは、値の種類を替えても残す
      this.mark = button.dataset.mark as Mark;
      this.chart();
      this.point(held);
    });
    this.go.addEventListener('click', () => onGo(this.kind));
    document.getElementById('inside-csv')!.addEventListener('click', () => saveCsv(`cosmoliner-inside-${this.kind}.csv`, depthsCsv(this.kind)));
    document.getElementById('inside-all-csv')!.addEventListener('click', () => saveCsv('cosmoliner-layers.csv', shellsCsv()));

    const point = (e: PointerEvent) => this.point((e.clientX - this.plot.getBoundingClientRect().left - LEFT) / this.frame.wide);
    this.plot.addEventListener('pointerdown', point);
    this.plot.addEventListener('pointermove', point);
    this.plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== this.plot as unknown) this.point(null); }); // 指では、離したあとも残す
    this.plot.addEventListener('keydown', (e) => {
      const to = { ArrowLeft: this.at - 0.01, ArrowRight: this.at + 0.01, Home: 0, End: 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      this.point(to);
    });
  }

  // kind の天体を出す。here は、いまそこにいるか
  show(kind: BodyKind, here: boolean): void {
    this.kind = kind;
    for (const [other, button] of this.faces) button.setAttribute('aria-pressed', String(other === kind));
    const face = this.faces.get(kind)!;
    if (this.all.scrollWidth > this.all.clientWidth) this.all.scrollLeft = face.offsetLeft - (this.all.clientWidth - face.offsetWidth) / 2;
    const { name } = BODIES[kind];
    const inside = interiorOf(kind);
    const { figures, text, sources } = insideCard(insideTitle(kind))!;
    this.go.textContent = here ? `いまいる${name}を切り開いて見る` : `${name}へ行って、切り開いて見る`;

    const facts = make('dl');
    facts.append(...[['平均の半径', within(inside.radius, inside.radius)], ...figures].map(([title, value]) => {
      const row = make('div');
      row.append(make('dt', title), make('dd', value));
      return row;
    }));
    const words = make('div');
    words.append(make('h3', insideTitle(kind)), facts);
    this.head.replaceChildren(rings(inside, 60), words);

    this.list.replaceChildren(...inside.shells.map(({ name, what, stuff, top, heat }, i) => {
      const row = make('tr');
      const title = make('th', name);
      const share = 100 * inside.share(i);
      title.prepend(chipOf(STUFF[stuff].color));
      title.append(make('small', `${number(inside.radius - top)}〜${within(inside.radius - inside.floor(i), inside.radius)}`), make('small', `${what}${heat ? `。温度 ${heat}` : ''}`));
      row.append(title, make('td', three(inside.meanDensity(i))), make('td', pressure(inside.look(inside.floor(i) + 1e-5).pressure)), make('td', `${number(share, share >= 9.95 ? 0 : share >= 0.995 ? 1 : 2)}%`));
      row.addEventListener('click', () => this.point(1 - (inside.floor(i) + top) / 2 / inside.radius));
      return row;
    }).reverse());
    document.getElementById('inside-note')!.textContent = text;
    document.getElementById('inside-sources')!.replaceChildren('出典: ', ...sources.flatMap(([source, url], i) => {
      const link = Object.assign(make('a', source), { href: url, target: '_blank', rel: 'noopener' });
      return i ? ['、', link] : [link];
    }));
    this.chart();
  }

  // 深さごとの値のグラフ。上に、層の帯を、同じ深さの目盛りで添える
  private chart(): void {
    for (const button of this.marks) button.setAttribute('aria-pressed', String(button.dataset.mark === this.mark));
    const { plot, mark } = this;
    const inside = interiorOf(this.kind);
    const { radius, shells } = inside;
    const wide = Math.max(180, plot.parentElement!.clientWidth - LEFT - RIGHT);
    const [top, bottom] = [TOP + BAND + 8, TOP + BAND + 8 + TALL];
    const points: [share: number, value: number][] = shells.flatMap((shell, i) => Array.from({ length: FINE + 1 }, (_, n): [number, number] => {
      const floor = inside.floor(i);
      const r = floor + ((shell.top - floor) * n) / FINE;
      return [1 - r / radius, inside.look(n === 0 ? r + 1e-5 : n === FINE ? r - 1e-5 : r)[mark]];
    }));
    const most = Math.max(...points.map(([, value]) => value));
    const small = mark === 'pressure' && most < 1; // 小さな天体の圧力は、MPa で
    const unit = small ? 'MPa' : MARKS[mark];
    const high = most * 1.06;
    const x = (share: number) => LEFT + wide * share;
    const y = (value: number) => bottom - (TALL * value) / high;
    this.frame = { x, y, wide };

    plot.setAttribute('viewBox', `0 0 ${LEFT + wide + RIGHT} ${bottom + FOOT}`);
    plot.style.width = `${LEFT + wide + RIGHT}px`;
    plot.style.height = `${bottom + FOOT}px`;
    plot.replaceChildren();
    const { name } = BODIES[this.kind];
    const title = this.marks.find((button) => button.dataset.mark === mark)!.textContent;
    plot.setAttribute('aria-label', `${name}の深さごとの${title}のグラフ。矢印の左と右のキーで、深さを変えて読めます`);

    const label = (set: Record<string, string | number>, text: string) => { draw('text', set, plot).textContent = text; };
    for (const value of ticks(small ? high * 1000 : high, 4)) {
      const at = y(small ? value / 1000 : value);
      draw('line', { class: value ? 'grid' : 'base', x1: LEFT, x2: LEFT + wide, y1: at, y2: at }, plot);
      label({ x: LEFT - 6, y: at + 4, class: 'end' }, value.toLocaleString('ja-JP', { maximumSignificantDigits: 3 }));
    }
    for (const depth of ticks(radius, wide > 300 ? 6 : 4)) {
      draw('line', { class: 'tick', x1: x(depth / radius), x2: x(depth / radius), y1: bottom, y2: bottom + 4 }, plot);
      label({ x: x(depth / radius), y: bottom + 17 }, number(depth));
    }
    label({ x: LEFT, y: bottom + 31, class: 'start' }, '表面');
    label({ x: LEFT + wide / 2, y: bottom + 31 }, '表面からの深さ(km)');
    label({ x: LEFT + wide, y: bottom + 31, class: 'end' }, '中心');
    label({ x: LEFT - 6, y: TOP + BAND - 2, class: 'end' }, unit);
    for (const [i, { stuff, top: outer }] of shells.entries()) {
      const [from, to] = [x(1 - outer / radius), x(1 - inside.floor(i) / radius)];
      const gap = i && to - from > 4 ? 2 : 0; // 隣の層との間を、少し空ける
      draw('rect', { x: from.toFixed(1), y: TOP, width: Math.max(0.8, to - from - gap).toFixed(1), height: BAND, fill: STUFF[stuff].color }, plot);
      if (i) draw('line', { class: 'edge', x1: to, x2: to, y1: top, y2: bottom }, plot);
    }
    draw('path', { class: 'line', d: `M${[...points].reverse().map(([share, value]) => `${x(share).toFixed(1)} ${y(value).toFixed(1)}`).join('L')}` }, plot);
    this.pointer = { line: draw('line', { class: 'cross', y1: TOP, y2: bottom }, plot), dot: draw('circle', { class: 'dot', r: 4.5 }, plot) };
    draw('rect', { class: 'touch', x: LEFT, y: 0, width: wide, height: bottom + FOOT }, plot);
    this.point(null);
  }

  // share(表面が0、中心が1)の深さの値を読む。null なら、読むのをやめる
  private point(share: number | null): void {
    const { plot, reading, pointer, frame, mark } = this;
    plot.classList.toggle('pointed', share !== null);
    if (share === null || !pointer) { reading.textContent = HINT; return; }
    this.at = Math.min(1, Math.max(0, share));
    const inside = interiorOf(this.kind);
    const depth: Depth = inside.look((1 - this.at) * inside.radius);
    const x = frame.x(this.at);
    for (const end of ['x1', 'x2']) pointer.line.setAttribute(end, String(x));
    pointer.dot.setAttribute('cx', String(x));
    pointer.dot.setAttribute('cy', String(frame.y(depth[mark])));
    const { name, stuff } = inside.shells[depth.shell];
    const layer = make('b', name);
    layer.prepend(chipOf(STUFF[stuff].color));
    reading.replaceChildren(layer, ` ${[
      `深さ ${within(depth.depth, inside.radius)}`, `密度 ${three(depth.density)} g/cm³`, `圧力 ${pressure(depth.pressure)}(${atmospheres(depth.pressure)})`,
      `重力 ${three(depth.gravity)} m/s²`, `ここより内側の質量 ${number(100 * depth.mass, 1)}%`,
    ].map((words) => words.replaceAll(' ', '\u00a0')).join(' ┆ ')}`); // 数字と単位の間では、行を変えない
  }
}
