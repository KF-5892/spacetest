import type { Clock } from '../sky/almanac';
import { ALL, FACTS, LIGHT_AU, distanceText, factText, factsCsv, lightText, sightsAt, sightsCsv } from '../sky/almanac';
import { AU_KM, BODIES, PLANETS } from '../sky/bodies';
import type { BodyKind, PlanetKind } from '../sky/bodies';
import { FIRST_DATE, LAST_DATE, orbitPath, planetAt } from '../sky/orbits';
import { loadSky, magnitudeText } from '../sky/stars';
import type { Sky } from '../sky/stars';
import { saveCsv } from './save';

// ============================================================
// 太陽系の地図(FR-71)。その日の惑星の並びを北から見下ろし、行き先を選ぶ。惑星を比べる表(FR-73)も、ここで見る
// ============================================================

type Scale = 'even' | 'true' | 'inner';
const SCALES: Record<Scale, (au: number) => number> = { // 太陽からの距離を、図の半径に対する割合に直す
  even: (au) => (au / 31) ** 0.42,
  true: (au) => au / 31,
  inner: (au) => au / 1.72,
};
const COLORS: Record<PlanetKind, string> = {
  mercury: '#b9b1a7', venus: '#f0dca4', earth: '#7fc4ff', mars: '#f08a5c', jupiter: '#e2c39a', saturn: '#efd98f', uranus: '#9fe3e0', neptune: '#7da2ff',
};
const NAKED = 6.5; // 暗い空で、肉眼で見える限りの明るさ(等級)
const DOTS: Record<PlanetKind, number> = { mercury: 4, venus: 5, earth: 5, mars: 4.5, jupiter: 8, saturn: 7.5, uranus: 6.5, neptune: 6.5 };
const SVG = 'http://www.w3.org/2000/svg';

// 図の中の名前。丸の上・右・下・左のうち、重なりの少ない側に置く
interface Label {
  text: SVGElement;
  wide: number;
  r: number;  // 丸の半径
  x: number;
  y: number;
  side: number;
}
const SIDES: readonly ((r: number) => { x: number; y: number; anchor: string })[] = [
  (r) => ({ x: 0, y: -r - 5, anchor: 'middle' }), (r) => ({ x: r + 5, y: 4, anchor: 'start' }),
  (r) => ({ x: 0, y: r + 14, anchor: 'middle' }), (r) => ({ x: -r - 5, y: 4, anchor: 'end' }),
];
type Box = readonly [left: number, top: number, right: number, bottom: number];
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

interface Callbacks {
  onVisit(kind: BodyKind): void;
  onShow(open: boolean): void;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', name = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
}

function draw(tag: string, set: Record<string, string | number>, into: Element): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(set)) node.setAttribute(key, String(value));
  into.append(node);
  return node;
}

export class Chart {
  private readonly panel = document.getElementById('chart')!;
  private readonly map = document.getElementById('chart-map') as unknown as SVGSVGElement;
  private readonly list = document.getElementById('chart-list')!;
  private readonly go = document.getElementById('chart-go') as HTMLButtonElement;
  private readonly note = document.getElementById('chart-note')!;
  private readonly day = document.getElementById('chart-date') as HTMLInputElement;
  private readonly rates = [...document.querySelectorAll<HTMLButtonElement>('#chart-rates button')];
  private readonly scales = [...document.querySelectorAll<HTMLButtonElement>('#chart-scales button')];
  private readonly tabs = [...document.querySelectorAll<HTMLButtonElement>('#chart-tabs button')];
  private readonly marks = new Map<PlanetKind, SVGElement>();
  private readonly labels = new Map<PlanetKind | 'sun', Label>();
  private scale: Scale = 'even';
  private chosen: BodyKind = 'jupiter';
  private here: BodyKind | null = null;
  private drawn = NaN; // 図に描いてある日時
  private listed = 0;  // 表を書き直すまでの時間
  private half = 160;  // 図の半分の大きさ(px)
  private sky: Sky | null = null; // 惑星が見える星座を調べるのに使う
  private returnTo: HTMLElement | null = null;

  constructor(private readonly clock: Clock, private readonly cb: Callbacks) {
    const press = (id: string, run: () => void) => document.getElementById(id)!.addEventListener('click', run);
    press('chart-close', () => this.show(false));
    press('chart-today', () => { this.clock.set(Date.now()); this.play(0); });
    press('chart-sights-csv', () => saveCsv(`cosmoliner-planets-${this.stamp}.csv`, sightsCsv(this.clock.date, this.sky)));
    press('chart-facts-csv', () => saveCsv('cosmoliner-facts.csv', factsCsv()));
    this.go.addEventListener('click', () => { this.show(false); this.cb.onVisit(this.chosen); });
    this.day.min = new Date(FIRST_DATE).toISOString().slice(0, 10);
    this.day.max = new Date(LAST_DATE).toISOString().slice(0, 10);
    this.day.addEventListener('change', () => {
      const at = Date.parse(`${this.day.value}T12:00:00Z`);
      if (Number.isFinite(at)) this.clock.set(at);
      this.play(0);
    });
    for (const button of this.rates) button.addEventListener('click', () => this.play(Number(button.dataset.days)));
    for (const button of this.scales) button.addEventListener('click', () => { this.scale = button.dataset.scale as Scale; this.build(); });
    for (const button of this.tabs) button.addEventListener('click', () => this.turnTo(button.dataset.tab!));
    window.addEventListener('resize', () => { if (this.open) this.build(); });
    this.compare();
    this.turnTo('now');
  }

  get open(): boolean {
    return !this.panel.classList.contains('hidden');
  }

  private get stamp(): string {
    return new Date(this.clock.date).toISOString().slice(0, 10);
  }

  // here は、いまいる惑星。ロビーでは null
  show(open: boolean, here: BodyKind | null = this.here): void {
    if (open === this.open) return;
    this.here = here;
    this.panel.classList.toggle('hidden', !open);
    this.panel.inert = !open;
    document.body.classList.toggle('charting', open);
    if (open) {
      this.play(0);
      loadSky().then((sky) => { this.sky = sky; this.drawn = NaN; this.listed = 0; }, (error) => console.warn('星のデータを読み込めませんでした', error));
      if (this.chosen === here) this.chosen = here === 'jupiter' ? 'saturn' : 'jupiter';
      this.returnTo = document.activeElement as HTMLElement | null;
      this.build();
      this.choose(this.chosen);
      document.getElementById('chart-close')!.focus({ preventScroll: true });
    } else {
      this.returnTo?.blur();
      this.play(0);
    }
    this.cb.onShow(open);
  }

  update(dt: number): void {
    if (!this.open) return;
    this.listed -= dt;
    if (this.clock.date === this.drawn || (this.clock.rate === 1 && this.clock.date - this.drawn < 60000 && this.clock.date > this.drawn)) return;
    this.place();
  }

  // 1秒に何日進めるか。0なら、実際の時間のとおり
  private play(days: number): void {
    this.clock.rate = days ? days * 86400 : 1;
    for (const button of this.rates) button.setAttribute('aria-pressed', String(Number(button.dataset.days) === days));
    this.listed = 0;
    this.drawn = NaN;
  }

  private turnTo(tab: string): void {
    for (const button of this.tabs) button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    this.panel.dataset.tab = tab;
    if (tab === 'now' && this.open) this.build();
  }

  private choose(kind: BodyKind): void {
    this.chosen = kind;
    for (const [planet, mark] of this.marks) mark.classList.toggle('chosen', planet === (kind === 'moon' ? 'earth' : kind));
    this.go.textContent = kind === this.here ? `${BODIES[kind].name}にいます` : `${BODIES[kind].name}へ行く`;
    this.go.disabled = kind === this.here;
    this.listed = 0;
    this.drawn = NaN;
  }

  // 図の枠・軌道・名前を作り直す
  private build(): void {
    const { map } = this;
    for (const button of this.scales) button.setAttribute('aria-pressed', String(button.dataset.scale === this.scale));
    const size = Math.max(230, Math.min(map.parentElement!.clientWidth, 560, window.innerHeight - 190 - (window.innerWidth < 760 ? 110 : 0)));
    this.half = size / 2;
    map.setAttribute('viewBox', `${-this.half} ${-this.half} ${size} ${size}`);
    map.style.width = map.style.height = `${size}px`;
    map.replaceChildren();
    this.marks.clear();
    this.labels.clear();
    const seen = PLANETS.filter((kind) => this.scale !== 'inner' || PLANETS.indexOf(kind) < 4);
    const at = (v: { x: number; y: number }) => {
      const r = Math.hypot(v.x, v.y);
      const k = ((this.half - 16) * SCALES[this.scale](r)) / r;
      return [v.x * k, -v.y * k];
    };
    for (const kind of seen) {
      const points = orbitPath(kind, this.clock.date, 120).map((p) => at(p).map((n) => n.toFixed(1)).join(' '));
      draw('path', { d: `M${points.join('L')}Z`, class: 'orbit' }, map);
    }
    const name = (kind: PlanetKind | 'sun', r: number, into: Element, words: string) => {
      const text = draw('text', kind === 'sun' ? { class: 'sun-name' } : {}, into);
      text.textContent = words;
      this.labels.set(kind, { text, wide: 12 * words.length, r, x: 0, y: 0, side: 0 });
    };
    const sun = this.scale === 'inner' ? 9 : 6;
    draw('circle', { r: sun, class: 'sun' }, map);
    name('sun', this.scale === 'true' ? 12 : sun, map, this.scale === 'true' ? '太陽と内側の惑星' : '太陽');
    for (const kind of seen) {
      const mark = draw('g', { class: 'planet', tabindex: 0, role: 'button', 'aria-label': BODIES[kind].name }, map);
      const small = this.scale === 'true' && PLANETS.indexOf(kind) < 4;
      draw('circle', { r: 15, class: 'touch' }, mark);
      draw('circle', { r: small ? 2.5 : DOTS[kind], fill: COLORS[kind] }, mark);
      if (!small) name(kind, DOTS[kind], mark, BODIES[kind].name);
      mark.addEventListener('click', () => this.choose(kind));
      mark.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.choose(kind); });
      this.marks.set(kind, mark);
    }
    this.choose(this.chosen);
    this.place();
  }

  // 惑星をその日時の位置へ動かす。表は、読めるようにゆっくり書き換える
  private place(): void {
    const { date } = this.clock;
    this.drawn = date;
    for (const [kind, mark] of this.marks) {
      const v = planetAt(kind, date);
      const r = Math.hypot(v.x, v.y);
      const k = ((this.half - 16) * SCALES[this.scale](r)) / r;
      mark.setAttribute('transform', `translate(${(v.x * k).toFixed(1)} ${(-v.y * k).toFixed(1)})`);
      const label = this.labels.get(kind);
      if (label) [label.x, label.y] = [v.x * k, -v.y * k];
    }
    this.arrange();
    if (document.activeElement !== this.day) this.day.value = this.stamp;
    if (this.listed > 0) return;
    this.listed = 0.2;
    const sights = sightsAt(date);
    this.list.replaceChildren(...sights.map(({ kind, sun, earth }) => {
      const row = make('tr', '', kind === this.chosen ? 'chosen' : '');
      const name = make('th');
      const button = make('button', BODIES[kind].name);
      button.style.setProperty('--dot', kind === 'moon' ? '#cfd3da' : COLORS[kind]);
      name.append(button);
      row.append(name, make('td', distanceText(sun * AU_KM)), make('td', earth === null ? '─' : distanceText(earth * AU_KM)), make('td', earth === null ? '─' : lightText(earth * LIGHT_AU)));
      row.addEventListener('click', () => this.choose(kind));
      return row;
    }));
    const { earth, size, apart, lit, way, magnitude } = sights.find(({ kind }) => kind === this.chosen)!;
    const where = Math.abs(apart) < 15 ? '太陽に近くて見えない' : Math.abs(apart) > 150 ? 'ほぼ一晩中、空にある' : apart > 0 ? '夕方の空にある' : '明け方の空にある';
    const bright = magnitude === null ? '' : `${magnitudeText(magnitude)}${magnitude > NAKED ? '(肉眼では見えない)' : ''}、`;
    this.note.textContent = earth === null ? '地球から見た、ほかの天体の様子を下の表に出しています。'
      : `地球から見ると${this.sky ? `${this.sky.at(way).name}にあり` : ''}、${bright}直径 ${size >= 100 ? (size / 60).toFixed(1) + '分角' : size.toFixed(1) + '秒角'}、${Math.round(lit * 100)}%が光る。太陽から ${Math.abs(apart).toFixed(0)}°${apart > 0 ? '東' : '西'}で、${where}。`;
  }

  // 名前を、ほかの名前や丸に重なりにくい側へ置く。混んでいる内側から決める。動いている間にちらつかないよう、今の側を優先する
  private arrange(): void {
    const labels = [...this.labels.values()];
    const dots = labels.map(({ x, y, r }): Box => [x - r - 2, y - r - 2, x + r + 2, y + r + 2]);
    const taken: Box[] = [];
    for (const [i, label] of labels.entries()) {
      const box = (side: number): Box => {
        const { x, y, anchor } = SIDES[side](label.r);
        const left = label.x + x - label.wide * (anchor === 'middle' ? 0.5 : anchor === 'end' ? 1 : 0);
        return [left, label.y + y - 11, left + label.wide, label.y + y + 3];
      };
      const cost = SIDES.map((_, side) => {
        const at = box(side);
        const outside = Math.max(0, -this.half - at[0], at[2] - this.half);
        return taken.reduce((sum, other) => sum + shared(at, other), 0) + dots.reduce((sum, dot, n) => sum + (n === i ? 0 : 1.5 * shared(at, dot)), 0)
          + 20 * outside + 3 * side - (side === label.side ? 25 : 0);
      });
      label.side = cost.indexOf(Math.min(...cost));
      const { x, y, anchor } = SIDES[label.side](label.r);
      label.text.setAttribute('x', String(x));
      label.text.setAttribute('y', String(y));
      label.text.style.textAnchor = anchor;
      taken.push(box(label.side));
    }
  }

  // 比べる表と、同じ縮尺の大きさくらべ
  private compare(): void {
    const table = document.getElementById('chart-facts')!;
    const head = make('tr');
    head.append(make('th'), ...ALL.map((kind) => make('th', BODIES[kind].name)));
    table.append(head, ...FACTS.map((fact) => {
      const row = make('tr');
      const title = make('th', fact.title);
      if (fact.unit) title.append(make('small', fact.unit));
      row.append(title, ...ALL.map((kind) => make('td', factText(fact, kind), typeof fact.value('earth') === 'string' ? 'words' : '')));
      return row;
    }));
    const sizes = document.getElementById('chart-sizes')!;
    const unit = 78 / BODIES.jupiter.equator;
    let x = 8;
    for (const kind of ALL) {
      const r = BODIES[kind].equator * unit;
      const wide = Math.max(2 * r * (kind === 'saturn' ? 2.27 : 1), 34);
      const cx = x + wide / 2;
      const flat = BODIES[kind].polar / BODIES[kind].equator;
      if (kind === 'saturn') draw('ellipse', { cx, cy: 90, rx: r * 1.93, ry: r * 0.5, class: 'ring', 'stroke-width': r * 0.62 }, sizes);
      draw('ellipse', { cx, cy: 90, rx: Math.max(r, 0.8), ry: Math.max(r * flat, 0.8), fill: kind === 'moon' ? '#cfd3da' : COLORS[kind] }, sizes);
      draw('text', { x: cx, y: 188 }, sizes).textContent = BODIES[kind].name;
      x += wide + 8;
    }
    sizes.setAttribute('viewBox', `0 0 ${x.toFixed(0)} 196`);
  }
}
