import * as THREE from 'three';
import type { Clock } from '../sky/almanac';
import { LIGHT_AU, distanceText, lightText } from '../sky/almanac';
import { AU_KM, BODIES, homeOf } from '../sky/bodies';
import type { BodyKind, SatelliteKind } from '../sky/bodies';
import { monthOf, orbitOf, satelliteAt } from '../sky/orbits';
import { Sighting, WATCHED, isWatched, moonsOf, phenomenaOn } from '../sky/phenomena';
import type { Watched } from '../sky/phenomena';
import { SATELLITES } from '../sky/satellites';
import { Labels, draw, make } from './figure';

// ============================================================
// 衛星の位置の図(FR-78)。地球から望遠鏡で見た並びと、惑星の北から見下ろした並びを描き、その日の食・掩蔽・経過を一覧にする
// ============================================================

type Look = 'sky' | 'close' | 'north'; // 地球から / その内側を拡大 / 惑星の北から
const COLORS: Record<Watched, string> = { mars: '#f08a5c', jupiter: '#e2c39a', saturn: '#efd98f', uranus: '#9fe3e0', neptune: '#7da2ff' };
const RING = [74500, 136780] as const; // 土星の輪の、内と外の半径(km)
const DAY = 86400000;
const STEPS = 90; // 軌道を描く点の数
const EDGE = 16;
const DOT = 4; // 衛星の丸と、選んだ印の輪の半径(px)
const RIM = 13;
const ARC = 206264.806;

export const arc = (seconds: number): string => `${seconds.toFixed(seconds < 99.95 ? 1 : 0)}″`;
const hour = (at: number) => new Date(at).toISOString().slice(11, 16);

export class MoonChart {
  planet: Watched = 'jupiter';
  private readonly map = document.getElementById('moons-map') as unknown as SVGSVGElement;
  private readonly list = document.getElementById('moons-list')!;
  private readonly events = document.getElementById('moons-events')!;
  private readonly planets: HTMLButtonElement[];
  private readonly looks = [...document.querySelectorAll<HTMLButtonElement>('#moons-looks button')];
  private readonly labels = new Labels<SatelliteKind>();
  private readonly marks = new Map<SatelliteKind, { mark: SVGElement; shade: SVGElement }>();
  private look: Look = 'sky';
  private half = 160;
  private range = 1;     // 図の端までの距離(km)
  private drawn = NaN;   // 軌道を描いた日時
  private day = '';      // 現象を調べた惑星と日
  private back!: SVGElement; // 惑星の向こう側に描く物、惑星、手前に描く物
  private globe!: SVGElement;
  private front!: SVGElement;
  sighting = new Sighting('jupiter', 0);

  // choose は、図や表の天体を選んだとき。jump は、現象の時刻を選んだとき
  constructor(private readonly clock: Clock, private readonly choose: (kind: BodyKind) => void, private readonly jump: (date: number) => void) {
    const into = document.getElementById('moons-planets')!;
    this.planets = WATCHED.map((planet) => {
      const button = make('button', BODIES[planet].name);
      button.addEventListener('click', () => choose(planet));
      into.append(button);
      return button;
    });
    for (const button of this.looks) button.addEventListener('click', () => { this.look = button.dataset.look as Look; this.build(this.half * 2); });
  }

  // kind のいる惑星に切り替える。衛星を持たない惑星なら、そのまま
  face(kind: BodyKind): void {
    const planet = homeOf(kind);
    if (isWatched(planet)) this.planet = planet;
  }

  build(size: number): void {
    const { map, planet } = this;
    const moons = moonsOf(planet);
    const nearest = Math.min(...moons.map(orbitOf));
    const inner = moons.filter((kind) => orbitOf(kind) < nearest * 3.2);
    if (inner.length === moons.length && this.look === 'close') this.look = 'sky';
    for (const [i, button] of this.planets.entries()) button.setAttribute('aria-pressed', String(WATCHED[i] === planet));
    for (const button of this.looks) {
      button.setAttribute('aria-pressed', String(button.dataset.look === this.look));
      if (button.dataset.look === 'close') button.hidden = inner.length === moons.length;
    }
    const shown = this.look === 'close' ? inner : moons;
    this.half = size / 2;
    this.range = 1.05 * Math.max(...shown.map((kind) => orbitOf(kind) * (1 + SATELLITES[kind].shape[0])));
    map.setAttribute('viewBox', `${-this.half} ${-this.half} ${size} ${size}`);
    map.style.width = map.style.height = `${size}px`;
    map.setAttribute('aria-label', this.look === 'north' ? `北から見た、${BODIES[planet].name}の衛星の並び` : `地球から見た、${BODIES[planet].name}の衛星の並び`);
    map.replaceChildren();
    this.marks.clear();
    this.labels.clear();
    this.back = draw('g', {}, map);
    this.globe = draw('g', { class: 'planet', tabindex: 0, role: 'button', 'aria-label': BODIES[planet].name }, map);
    this.globe.addEventListener('click', () => this.choose(planet));
    this.globe.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.choose(planet); });
    this.front = draw('g', {}, map);
    for (const kind of shown) {
      const shade = draw('circle', { r: 2.5, class: 'shade' }, map);
      const mark = draw('g', { class: 'moon', tabindex: 0, role: 'button', 'aria-label': BODIES[kind].name }, map);
      draw('circle', { r: RIM, class: 'touch' }, mark);
      draw('circle', { r: DOT, class: 'dot' }, mark);
      if (orbitOf(kind) > 0.19 * this.range || this.look === 'north') this.labels.add(kind, BODIES[kind].name, DOT, mark);
      mark.addEventListener('click', () => this.choose(kind));
      mark.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.choose(kind); });
      this.marks.set(kind, { mark, shade });
    }
    this.drawn = NaN;
  }

  // 惑星の中心からの位置(km)を、図の中の位置にする
  private locate(at: THREE.Vector3): [x: number, y: number] {
    const { sighting, range } = this;
    const reach = this.half - EDGE;
    if (this.look !== 'north') {
      const k = (reach * sighting.far) / (ARC * range);
      const [east, north] = sighting.spot(at);
      return [-east * k, -north * k];
    }
    const [x, y] = [at.dot(this.ahead), at.dot(this.aside)];
    const r = Math.hypot(x, y) || 1;
    const k = (reach * Math.sqrt(r / range)) / r;
    return [x * k, -y * k];
  }
  private readonly ahead = new THREE.Vector3(); // 北から見た図の、右(太陽の側)と上の向き
  private readonly aside = new THREE.Vector3();

  // 時計の日時に合わせて動かす。listing なら、表も書き直す
  place(chosen: BodyKind, listing: boolean): void {
    const { planet } = this;
    const sighting = this.sighting = new Sighting(planet, this.clock.date);
    this.ahead.copy(sighting.sun).addScaledVector(sighting.pole, -sighting.sun.dot(sighting.pole)).normalize();
    this.aside.crossVectors(sighting.pole, this.ahead);
    if (!(Math.abs(this.clock.date - this.drawn) < 3 * DAY)) {
      this.drawn = this.clock.date;
      this.outline();
    }
    const moons = moonsOf(planet).map((kind) => ({ kind, ...sighting.moon(kind) }));
    for (const { kind, at, events, shade } of moons) {
      const it = this.marks.get(kind);
      if (!it) continue;
      const [x, y] = this.locate(at);
      const hidden = events.includes('食') || (events.includes('掩蔽') && this.look !== 'north');
      it.mark.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      it.mark.setAttribute('class', `moon${hidden ? ' gone' : ''}${kind === chosen ? ' chosen' : ''}`);
      this.labels.move(kind, x, y);
      this.labels.widen(kind, kind === chosen ? RIM : DOT);
      const fallen = shade && this.look !== 'north' ? this.locate(shade) : null;
      it.shade.style.visibility = fallen ? '' : 'hidden';
      if (fallen) it.shade.setAttribute('transform', `translate(${fallen[0].toFixed(1)} ${fallen[1].toFixed(1)})`);
    }
    this.globe.setAttribute('class', `planet${chosen === planet ? ' chosen' : ''}`);
    this.labels.arrange(this.half);
    if (!listing) return;
    this.list.replaceChildren(...moons.map(({ kind, east, north, events }) => {
      const row = make('tr', '', kind === chosen ? 'chosen' : '');
      const name = make('th');
      name.append(make('button', BODIES[kind].name));
      row.append(name, make('td', `${east < 0 ? '西' : '東'} ${arc(Math.abs(east))}`), make('td', `${north < 0 ? '南' : '北'} ${arc(Math.abs(north))}`), make('td', events.join('・') || '─', 'words'));
      row.addEventListener('click', () => this.choose(kind));
      return row;
    }));
    this.timetable();
  }

  // その日の現象の一覧。選ぶと、その始まりの時刻に合わせる
  private timetable(): void {
    const { date } = this.clock;
    const day = new Date(date).toISOString().slice(0, 10);
    if (this.day !== this.planet + day) {
      this.day = this.planet + day;
      const [from, to] = [Date.parse(day), Date.parse(day) + DAY];
      const found = phenomenaOn(this.planet, date);
      this.events.replaceChildren(...found.map(({ kind, event, start, end }) => {
        const item = make('li');
        const button = make('button', `${start < from ? '前日 ' : ''}${hour(start)}〜${end >= to ? '翌日 ' : ''}${hour(end)} ${BODIES[kind].name} ${event}`);
        button.addEventListener('click', () => { this.choose(kind); this.jump(start); });
        item.dataset.start = String(start);
        item.dataset.end = String(end);
        item.append(button);
        return item;
      }));
      if (!found.length) this.events.append(make('li', 'この日は、ありません。'));
    }
    for (const item of this.events.children as HTMLCollectionOf<HTMLElement>) item.classList.toggle('now', date >= Number(item.dataset.start) && date <= Number(item.dataset.end));
  }

  // 軌道・惑星・影・目盛りを描く。ゆっくり変わるので、数日に一度でよい
  private outline(): void {
    const { sighting, back, front, globe, look } = this;
    for (const group of [back, front, globe]) group.replaceChildren();
    for (const kind of this.marks.keys()) {
      const paths = ['', ''];
      let last: { spot: [number, number]; near: number } | null = null;
      for (let i = 0; i <= STEPS; i++) {
        const at = satelliteAt(kind, sighting.seen + (i / STEPS) * monthOf(kind) * DAY, new THREE.Vector3());
        const next = { spot: this.locate(at), near: -at.dot(sighting.way) };
        const at2 = (spot: [number, number]) => spot.map((n) => n.toFixed(1)).join(' ');
        if (last) paths[look === 'north' || last.near + next.near > 0 ? 1 : 0] += `M${at2(last.spot)}L${at2(next.spot)}`;
        last = next;
      }
      draw('path', { d: paths[0], class: 'orbit far' }, back);
      draw('path', { d: paths[1], class: 'orbit' }, look === 'north' ? back : front);
    }
    if (look === 'north') this.fromNorth();
    else this.fromEarth();
    this.labels.avoid(front.querySelectorAll<SVGElement>('text'));
  }

  private fromEarth(): void {
    const { planet, sighting, back, front, globe, half } = this;
    const { equator, polar } = BODIES[planet];
    const scale = (half - EDGE) / this.range; // km からの倍率
    const open = -sighting.pole.dot(sighting.way); // 地球の側を向いた緯度の正弦
    const turn = THREE.MathUtils.radToDeg(Math.atan2(-sighting.pole.dot(sighting.east), sighting.pole.dot(sighting.north)));
    const rotate = `rotate(${turn.toFixed(2)})`;
    draw('circle', { r: Math.max(RIM, equator * scale + 4), class: 'touch' }, globe);
    draw('ellipse', { rx: Math.max(equator * scale, 1.5), ry: Math.max(Math.sqrt(polar ** 2 * (1 - open * open) + equator ** 2 * open * open) * scale, 1.5), transform: rotate, fill: COLORS[planet] }, globe);
    if (planet === 'saturn') {
      const [r1, r2] = RING.map((r) => r * scale);
      const thin = Math.max(Math.abs(open), 0.004);
      const halfRing = (sweep: number) => `M${-r2} 0A${r2} ${r2 * thin} 0 0 ${sweep} ${r2} 0H${r1}A${r1} ${r1 * thin} 0 0 ${1 - sweep} ${-r1} 0Z`;
      draw('path', { d: halfRing(open > 0 ? 1 : 0), class: 'ring', transform: rotate }, back);
      draw('path', { d: halfRing(open > 0 ? 0 : 1), class: 'ring', transform: rotate }, front);
    }
    const word = (x: number, y: number, text: string, anchor = 'middle') => { draw('text', { x, y, class: 'mark', style: `text-anchor: ${anchor}` }, front).textContent = text; };
    word(0, -half + 12, '北');
    word(-half + 2, 4, '東', 'start');
    word(half - 2, 4, '西', 'end');
    // 物差し
    const per = (ARC * this.range) / sighting.far / (half - EDGE); // 1画素の秒角
    const most = per * half * 0.55;
    const ten = 10 ** Math.floor(Math.log10(most));
    const long = [5, 2, 1].map((n) => n * ten).find((n) => n <= most)!;
    const [x, y] = [-half + 4, half - 8];
    draw('path', { d: `M${x} ${y - 4}V${y}H${(x + long / per).toFixed(1)}V${y - 4}`, class: 'scale' }, front);
    word(x, y - 8, `${long}″ = ${distanceText((long / ARC) * sighting.far)}`, 'start');
  }

  private fromNorth(): void {
    const { planet, sighting, back, front, globe, half, range } = this;
    const reach = half - EDGE;
    const at = (r: number) => reach * Math.sqrt(r / range);
    const { equator } = BODIES[planet];
    const r = at(equator);
    const fixed = (n: number) => n.toFixed(1);
    // 影が赤道の面に落ちる所。太陽が赤道の面から離れるほど短い
    const high = Math.asin(THREE.MathUtils.clamp(sighting.stretch(sighting.sun).normalize().dot(sighting.pole), -1, 1));
    const shadow = Array.from({ length: 61 }, (_, i) => {
      const angle = Math.PI * (0.5 + i / 60);
      const far = Math.min(equator / Math.sqrt(Math.max(1e-9, 1 - (Math.cos(angle) * Math.cos(high)) ** 2)), range * 1.1);
      return `${fixed(at(far) * Math.cos(angle))} ${fixed(-at(far) * Math.sin(angle))}`;
    });
    draw('path', { d: `M${shadow.join('L')}Z`, class: 'umbra' }, back);
    if (planet === 'saturn') {
      const [r1, r2] = RING.map(at);
      draw('path', { d: [r2, r1].map((n) => `M${-n} 0A${n} ${n} 0 1 1 ${n} 0A${n} ${n} 0 1 1 ${-n} 0Z`).join(''), 'fill-rule': 'evenodd', class: 'ring' }, back);
    }
    draw('circle', { r: r + 4, class: 'touch' }, globe);
    draw('circle', { r, fill: COLORS[planet] }, globe);
    draw('path', { d: `M0 ${fixed(-r)}A${fixed(r)} ${fixed(r)} 0 0 0 0 ${fixed(r)}A${fixed(r * Math.abs(Math.sin(high)))} ${fixed(r)} 0 0 ${high > 0 ? 1 : 0} 0 ${fixed(-r)}Z`, class: 'night' }, globe);
    // 太陽と地球の向き
    const earth = [-sighting.way.dot(this.ahead), sighting.way.dot(this.aside)];
    const long = Math.hypot(earth[0], earth[1]);
    const [ex, ey] = earth.map((n) => n / long);
    const edge = half - 3;
    draw('path', { d: `M${fixed(r + 4)} 0H${edge}`, class: 'ray sun' }, back);
    draw('path', { d: `M${fixed(ex * (r + 4))} ${fixed(ey * (r + 4))}L${fixed(ex * edge)} ${fixed(ey * edge)}`, class: 'ray' }, back);
    const word = (x: number, y: number, text: string, name: string) => { draw('text', { x, y, class: `mark ${name}`, style: 'text-anchor: end' }, front).textContent = text; };
    word(half - 2, ey > 0 ? -6 : 16, '太陽の向き', 'sun');
    word(half - 2, ey * edge * Math.min(1, 1 / Math.max(ex, 0.3)) + (ey > 0 ? 16 : -6), '地球の向き', '');
    const tip = Math.min(at(equator / Math.max(1e-9, Math.abs(Math.sin(high)))), half);
    if (tip - r > 24) draw('text', { x: -(r + tip) / 2, y: 4, class: 'mark' }, front).textContent = '影';
  }

  // 選んだ天体の、いまの様子
  note(chosen: BodyKind): string {
    const { planet, sighting } = this;
    const home = BODIES[planet].name;
    const light = lightText((sighting.far / AU_KM) * LIGHT_AU);
    const size = arc(((2 * BODIES[planet].equator) / sighting.far) * ARC);
    if (homeOf(chosen) !== planet || chosen === planet) return `地球から${distanceText(sighting.far)}。見かけの直径は ${size} です。光が届くのに${light}かかるので、その分だけ前の姿を描いています。`;
    const { east, north, near, events } = sighting.moon(chosen as SatelliteKind);
    const words: Record<string, string> = { 経過: `${home}の前を通っています`, 影の経過: `影が${home}に落ちています`, 掩蔽: `${home}の裏に隠れています`, 食: `${home}の影に入って、光を失っています` };
    const apart = Math.hypot(east, north);
    return `地球から見て、${home}の中心から ${arc(apart)} 離れています(${home}の直径は ${size})。${home}より${near > 0 ? '手前' : '向こう'}にいて、${events.length ? events.map((event) => words[event]).join('。') : '見えています'}。訪ねると、時刻はこの姿のとき(${light}前)になります。`;
  }
}
