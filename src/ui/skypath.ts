import * as THREE from 'three';
import { BODIES } from '../sky/bodies';
import { instantOf, localOf } from '../sky/nights';
import { equatorial, orbitPath, toEquatorial } from '../sky/orbits';
import { DAY, GLARE, HOUR, NORTH, SEEN, apartOf, apparent, brightOf, earthAt, eventsOf, leadOf, litOf, spanOf, stationsOf } from '../sky/seen';
import type { Seen, Span } from '../sky/seen';
import { magnitudeText, starName } from '../sky/stars';
import { COLORS, draw, make, wideOf } from './figure';
import { RAD, Tags, brightSide, dateAt, drawStars, fieldOf, litPath, monthDay, timeAt } from './skyparts';
import type { Field, Scene } from './skyparts';
import { number } from './words';

// ============================================================
// 「地球から見た惑星」の、空での動きの図(FR-88)。星座の中を動く道と、そう見えるわけを、北から見下ろした軌道の図で示す。
// 道の色は、東へ動く(順行)か、西へ動く(逆行)か。点線は、太陽に近くて見えない所
// ============================================================

const { abs, atan2, cos, hypot, max, min, sin } = Math;
const PARTS = 160; // 道を分ける数
const HAND = [[10, 'にぎりこぶし'], [5, '指3本'], [1, '小指']] as const; // 腕を伸ばしたときの、手の幅(度)
const RULES: readonly ((day: number, month: number) => boolean)[] = [ // 目盛りを付ける日。細かい順
  () => true, (day) => day % 5 === 1 && day < 30, (day) => day % 10 === 1 && day < 30, (day) => day === 1 || day === 16, (day) => day === 1, (day, month) => day === 1 && month % 2 === 1, (day, month) => day === 1 && month % 3 === 1,
];

interface Stop {
  date: number;
  way: THREE.Vector3;
  back: boolean; // 逆行しているか
  dim: boolean;  // 太陽に近くて見えないか
  x: number;
  y: number;
}
type Tick = Stop & { words: string };

export class PathView {
  readonly box = make('section', '', 'seen-path');
  private readonly head = make('h3');
  private readonly map = draw('svg', { role: 'img', tabindex: 0 }, make('div')) as SVGSVGElement;
  private readonly keys = make('div', '', 'seen-keys');
  private readonly reading = make('p', '', 'chart-reading');
  private readonly topHead = make('h3');
  private readonly top = draw('svg', { role: 'img' }, make('div')) as SVGSVGElement;
  private readonly topNote = make('p', '', 'seen-fine');
  private span: Span = { from: 0, to: 0, middle: null };
  private stops: Stop[] = [];
  private field!: Field;
  private tags!: Tags; // 星図に書いた名前
  private half: [x: number, y: number] = [1, 1];
  private made = ''; // 図に描いてある天体・期間・大きさ
  private marks: SVGElement | null = null; // 動く物
  private sight: SVGElement | null = null;
  private flat: (at: THREE.Vector3) => [x: number, y: number] = () => [0, 0]; // 軌道の図での位置
  private told: number | null = null; // 指している所の日時
  private named = 0; // 名前と日付を書いたときの日時

  constructor(private readonly scene: Scene) {
    const tools = make('div', '', 'seen-tools');
    const step = (words: string, name: string, back: boolean) => {
      const button = make('button', words, 'plain');
      button.setAttribute('aria-label', name);
      button.addEventListener('click', () => {
        const { from, to } = spanOf(scene.kind, back ? this.span.from - DAY : this.span.to + DAY);
        scene.jump((from + to) / 2);
      });
      return button;
    };
    tools.append(this.head, step('‹ 前', '前の期間', true), step('次 ›', '次の期間', false));
    this.reading.setAttribute('aria-live', 'polite');
    this.box.append(tools, this.map, this.keys, this.reading, this.topHead, this.top, this.topNote);
    this.map.classList.add('seen-map');
    this.top.classList.add('seen-top');

    const point = (e: MouseEvent) => {
      const { left, top, width } = this.map.getBoundingClientRect();
      const k = (2 * this.half[0]) / width;
      return this.nearest((e.clientX - left) * k - this.half[0], (e.clientY - top) * k - this.half[1]);
    };
    this.map.addEventListener('click', (e) => { // 押したときでなく、離したとき。指で画面を送るだけなら、日付は変えない
      const date = point(e);
      if (date !== null) scene.jump(date);
    });
    this.map.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.tell(point(e)); });
    this.map.addEventListener('pointerleave', () => this.tell(null));
    this.map.addEventListener('keydown', (e) => {
      const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (!way) return;
      e.preventDefault();
      scene.jump(scene.clock.date + (way * (this.span.to - this.span.from)) / (e.shiftKey ? 12 : 60));
    });
  }

  // 天体・場所・大きさが変わったとき
  build(): void {
    this.made = '';
    this.place(true);
  }

  // 時計の日時に合わせる
  place(listing: boolean): void {
    const { kind, clock, place, sky } = this.scene;
    const { date } = clock;
    const wide = this.box.clientWidth;
    if (!wide) return;
    if (date < this.span.from || date >= this.span.to || !this.made.startsWith(`${kind} `)) this.span = spanOf(kind, date);
    const made = `${kind} ${this.span.from} ${wide} ${place.id} ${!!sky}`;
    // 日時を選び直して、ほかの天体が名前を隠すときは、名前を置き直す
    const hidden = () => listing && this.told === null && clock.rate <= 1 && abs(date - this.named) > DAY / 5 && this.movers(date).some(({ one, x, y, r }) => one !== kind && this.tags.hidden(x, y, r));
    if (made !== this.made || hidden()) {
      this.made = made;
      this.named = date;
      this.told = null;
      this.chart(wide);
      if (kind === 'moon') this.moonTop(wide);
      else this.orbits(wide, kind);
    }
    if (this.told === null) this.mark(date, listing);
  }

  private tell(date: number | null): void {
    if (date === this.told) return;
    this.told = date;
    this.mark(date ?? this.scene.clock.date, true);
  }

  // 図の中の所にいちばん近い、道の上の日時。遠ければ null
  private nearest(x: number, y: number): number | null {
    let [best, least]: [number | null, number] = [null, 46];
    this.stops.slice(1).forEach((b, i) => {
      const a = this.stops[i];
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const along = max(0, min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const far = hypot(a.x + along * dx - x, a.y + along * dy - y);
      if (far < least) [best, least] = [a.date + along * (b.date - a.date), far];
    });
    return best;
  }

  private stop(date: number, turns: readonly { date: number; back: boolean }[]): Stop {
    const { kind } = this.scene;
    const last = turns.filter((turn) => turn.date <= date).at(-1);
    return { date, way: apparent(kind, date).way, back: last ? last.back : turns.length > 0 && !turns[0].back, dim: apartOf(kind, date) < GLARE, x: 0, y: 0 };
  }

  // ---- 星図 ------------------------------------------------------------------
  private chart(wide: number): void {
    const { kind, place, sky } = this.scene;
    const { span: { from, to }, map } = this;
    const { name } = BODIES[kind];
    const tall = Math.round(wide * (wide < 480 ? 0.86 : 0.68));
    const turns = kind === 'moon' ? [] : stationsOf(kind, from - 200 * DAY, to);
    const dates = [...Array.from({ length: PARTS + 1 }, (_, n) => from + ((to - from) * n) / PARTS), ...turns.map(({ date }) => date).filter((date) => date > from)].sort((a, b) => a - b);
    this.stops = dates.map((date) => this.stop(date, turns));
    const field = (this.field = fieldOf(this.stops.map(({ way }) => way), wide, tall, wide < 480 ? 34 : 56, { moon: 40, uranus: 7, neptune: 5 }[kind as 'moon'] ?? 12));
    const put = <T extends Stop>(one: T): T => {
      [one.x, one.y] = field.at(one.way);
      return one;
    };
    this.stops.forEach(put);
    this.half = [wide / 2, tall / 2];
    map.setAttribute('viewBox', `${-wide / 2} ${-tall / 2} ${wide} ${tall}`);
    map.style.cssText = `width: ${wide}px; height: ${tall}px`;
    map.replaceChildren();
    this.head.textContent = `${name}の空での動き ${dateAt(place, from)}〜${dateAt(place, to)}`;
    map.setAttribute('aria-label', `${name}が、${dateAt(place, from)}から${dateAt(place, to)}までに、星座の中を動く道。矢印のキーで、日付を動かせます`);

    const tags = (this.tags = new Tags([-wide / 2, -tall / 2, wide / 2, tall / 2]));
    this.grid(field, wide, tall, tags);
    this.ruler(field, wide, tall, tags);
    const shown = sky ? drawStars(sky, field, wide, tall, Math.round(min(320, (wide * tall) / 750)), map) : [];
    // 太陽の通り道
    const ecliptic = Array.from({ length: 181 }, (_, n) => new THREE.Vector3(cos(2 * n * RAD), sin(2 * n * RAD), 0)).filter((way) => way.dot(field.ahead) > 0).map((way) => field.at(way));
    ecliptic.sort(([a], [b]) => a - b);
    draw('path', { class: 'ecliptic', d: `M${ecliptic.map((spot) => spot.map((n) => n.toFixed(1)).join(' ')).join('L')}` }, map);

    // 道。向きと見えやすさの変わる所で区切る
    const pieces: { d: string; name: string }[] = [];
    this.stops.slice(1).forEach((b, i) => {
      const a = this.stops[i];
      const name = `way${a.back ? ' back' : ''}${a.dim && b.dim ? ' dim' : ''}`;
      if (pieces.at(-1)?.name !== name) pieces.push({ d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}`, name });
      pieces.at(-1)!.d += `L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      tags.line(b.x, b.y);
    });
    for (const { d, name } of pieces) draw('path', { class: name, d }, map);

    const ticks = this.ticks().map((tick) => put({ ...this.stop(tick.date, turns), words: tick.words }));
    const long = this.stops.slice(1).reduce((sum, b, i) => sum + hypot(b.x - this.stops[i].x, b.y - this.stops[i].y), 0);
    const kept = this.thin(ticks, long, wide < 480 ? 34 : 46);
    // 進む向きの矢印。目盛りの間に置く
    kept.slice(1).forEach((b, i) => {
      const mid = this.stops.find(({ date }) => date >= (kept[i].date + b.date) / 2)!;
      const next = this.stops[this.stops.indexOf(mid) + 1] ?? mid;
      if (hypot(b.x - kept[i].x, b.y - kept[i].y) > 24) draw('path', { class: `arrow${mid.back ? ' back' : ''}`, d: 'M-4 -4L4 0L-4 4Z', transform: `translate(${mid.x.toFixed(1)} ${mid.y.toFixed(1)}) rotate(${(atan2(next.y - mid.y, next.x - mid.x) / RAD).toFixed(0)})` }, map);
    });
    const icon = kind === 'moon' ? 7 : 2.4;
    for (const { date, x, y } of kept) {
      if (kind === 'moon') this.moonAt(x, y, icon, date, map);
      else draw('circle', { class: 'tick', cx: x.toFixed(1), cy: y.toFixed(1), r: icon }, map);
      tags.dot(x, y, icon + 1);
    }
    // 節目の印。衝や留の名前を、日付より先に置く。天王星と海王星の両端(合)も入るように、1時間ずつ広く探す
    const events = eventsOf(kind, from - HOUR, to + HOUR, false).filter((event) => !['最接近', '輪が真横', '日面通過', '最大光度'].includes(event.name));
    const spots = events.map((event) => put({ ...this.stop(event.date, turns), words: `${event.name}${kind === 'moon' ? '' : ` ${monthDay(place, event.date)}`}` }));
    for (const { x, y } of spots) {
      draw('circle', { class: 'event', cx: x.toFixed(1), cy: y.toFixed(1), r: kind === 'moon' ? 10 : 5 }, map);
      tags.dot(x, y, 6);
    }
    for (const { x, y, r } of this.movers(this.named)) tags.dot(x, y, r + 1);
    for (const { words, x, y } of spots) tags.put(map, words, x, y, kind === 'moon' ? 9 : 5, 'event-name', 11.5);
    // 両端と、年の変わり目を先に書く。節目のすぐ隣は、節目の日付で分かる
    const apart = kept.filter((tick) => kind === 'moon' || spots.every(({ x, y }) => hypot(x - tick.x, y - tick.y) > 15));
    const first = apart.filter(({ words }, i) => i === 0 || i === apart.length - 1 || words.length > 5);
    for (const { words, x, y } of [...first, ...apart.filter((tick) => !first.includes(tick))]) tags.put(map, words, x, y, icon, 'date');
    if (sky) {
      for (const { name, spots } of sky.constellations) for (const spot of spots) {
        const [x, y] = field.at(spot);
        if (spot.dot(field.ahead) > 0.3) tags.put(map, name, x, y, -4, 'constellation', 11.5);
      }
      for (const { star, x, y } of shown.filter(({ star }) => star.name && star.magnitude < 2.3).slice(0, 5)) tags.put(map, starName(star), x, y, 3, 'star', 10.5);
    }
    const [x, y] = ecliptic.filter(([x, y]) => abs(x) < wide / 2 - 50 && abs(y) < tall / 2 - 12).at(-1) ?? [1e5, 0];
    tags.put(map, '太陽の通り道(黄道)', x, y, 2, 'sun-way', 10.5);
    this.marks = draw('g', {}, map);

    const key = (name: string, words: string) => {
      const node = make('span', words);
      node.prepend(make('i', '', name));
      return node;
    };
    this.keys.replaceChildren(...(kind === 'moon' ? [key('way', '月の道(東へ、1日に12〜13°)')] : [key('way', '東へ動く(順行)'), key('way back', '西へ動く(逆行)')]), ...(this.stops.some(({ dim }) => dim) ? [key('way dim', '太陽に近くて見えない')] : []));
    this.keys.append(make('span', `目盛りは、その日の0時${spots.length && kind !== 'moon' ? `。丸は、${BODIES[kind].name}の節目` : ''}`));
  }

  // 1日ごとの0時と、その日付の書き方
  private ticks(): { date: number; words: string }[] {
    const { span: { from, to }, scene: { place } } = this;
    const first = Math.ceil(localOf(place.zone, from) / DAY) * DAY;
    return Array.from({ length: Math.floor((localOf(place.zone, to) - first) / DAY) + 1 }, (_, n) => {
      const date = instantOf(place.zone, first + n * DAY);
      return { date, words: monthDay(place, date) };
    });
  }

  // 目盛りの間が least(px)より空くように、間引く。始めと、年の変わり目には、年も書く
  private thin(ticks: readonly Tick[], long: number, least: number): Tick[] {
    const { place } = this.scene;
    const local = (date: number) => new Date(localOf(place.zone, date));
    const kept = RULES.map((rule) => ticks.filter(({ date }) => rule(local(date).getUTCDate(), local(date).getUTCMonth() + 1))).find((some, i) => i === RULES.length - 1 || long / (some.length || 1) > least)!;
    return kept.map((tick, i) => (!i || local(kept[i - 1].date).getUTCFullYear() !== local(tick.date).getUTCFullYear() ? { ...tick, words: dateAt(place, tick.date) } : tick));
  }

  // 赤経と赤緯の線。J2000
  private grid(field: Field, wide: number, tall: number, tags: Tags): void {
    const { map } = this;
    const pace = field.scale * RAD; // 1°の長さ(px)
    const narrow = Math.sqrt(1 - field.ahead.dot(NORTH) ** 2); // 赤経の線は、天の赤道から離れるほど、間がせまい
    const across = [1.25, 2.5, 5, 7.5, 15, 30].find((n) => n * pace * narrow > 56) ?? 30;
    const down = [0.5, 1, 2, 5, 10].find((n) => n * pace > 34) ?? 20;
    const rim = Array.from({ length: 41 }, (_, n) => n / 20 - 1).flatMap((t) => [[t, -1], [t, 1], [-1, t], [1, t]]);
    const centre = toEquatorial(field.ahead)[0];
    const spots = rim.map(([x, y]) => toEquatorial(field.from((x * wide) / 2, (y * tall) / 2)));
    const ras = spots.map(([ra]) => atan2(sin(ra - centre), cos(ra - centre)) + centre);
    const decs = spots.map(([, dec]) => dec);
    const [west, east, south, north] = [min(...ras), max(...ras), min(...decs), max(...decs)].map((angle) => angle / RAD);
    const at = (ra: number, dec: number) => field.at(equatorial(ra * RAD, dec * RAD, new THREE.Vector3()));
    const line = (points: [x: number, y: number][], words: string, low: boolean) => {
      draw('path', { class: 'grid', d: `M${points.map((spot) => spot.map((n) => n.toFixed(1)).join(' ')).join('L')}` }, map);
      // 赤経は下の端、赤緯は右の端に書く
      const [edge, i] = low ? [tall / 2 - 1, 1] : [wide / 2 - 1, 0];
      const n = points.findIndex((spot, n) => n > 0 && spot[i] > edge !== points[n - 1][i] > edge);
      if (n < 0) return;
      const [a, b] = [points[n - 1], points[n]];
      const other = a[1 - i] + ((b[1 - i] - a[1 - i]) * (edge - a[i])) / (b[i] - a[i]);
      if (abs(other) > (low ? wide / 2 - 30 : tall / 2 - 22)) return;
      const [x, y] = low ? [other, tall / 2 - 5] : [wide / 2 - 4, other + 3.5];
      draw('text', { class: 'degree', x: x.toFixed(1), y: y.toFixed(1), style: `text-anchor: ${low ? 'middle' : 'end'}` }, map).textContent = words;
      if (low) tags.dot(x, y - 4, 15);
      else tags.dot(x - 10, y - 3, 11);
    };
    const count = 24;
    for (let ra = Math.ceil(west / across) * across; ra <= east; ra += across) {
      const minutes = Math.round((((ra % 360) + 360) % 360) * 4);
      line(Array.from({ length: count + 1 }, (_, n) => at(ra, south - 1 + ((north - south + 2) * n) / count)), `${Math.floor(minutes / 60)}時${minutes % 60 ? `${minutes % 60}分` : ''}`, true);
    }
    for (let dec = Math.ceil(south / down) * down; dec <= north; dec += down) {
      line(Array.from({ length: count + 1 }, (_, n) => at(west - 2 + ((east - west + 4) * n) / count, dec)), `${dec > 0 ? '+' : dec < 0 ? '−' : ''}${number(abs(dec), down < 1 ? 1 : 0)}°`, false);
    }
  }

  // 物差し。腕を伸ばした手の幅で、空の角度が分かる
  private ruler(field: Field, wide: number, tall: number, tags: Tags): void {
    const [degrees, hand] = HAND.find(([degrees]) => 2 * field.scale * Math.tan((degrees * RAD) / 2) < 0.32 * wide) ?? HAND[2];
    const long = 2 * field.scale * Math.tan((degrees * RAD) / 2);
    const words = `${degrees}° (腕を伸ばした${hand})`;
    const [x, y] = [-wide / 2 + 10, -tall / 2 + 20];
    draw('path', { class: 'scale', d: `M${x} ${y - 5}V${y}H${(x + long).toFixed(1)}V${y - 5}` }, this.map);
    draw('text', { class: 'degree', x, y: y + 13, style: 'text-anchor: start' }, this.map).textContent = words;
    tags.block(x - 4, y - 8, x + max(long, wideOf(words, 10)) + 6, y + 17);
  }

  private moonAt(x: number, y: number, r: number, date: number, into: Element): void {
    const moon = draw('g', { class: 'moon-icon', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${brightSide('moon', date).toFixed(0)})` }, into);
    draw('circle', { class: 'dark', r }, moon);
    draw('path', { class: 'lit', d: litPath(litOf('moon', date), r) }, moon);
  }

  // ---- 北から見下ろした軌道 ----------------------------------------------------
  private orbits(wide: number, kind: Exclude<Seen, 'moon'>): void {
    const { top, span: { from, to } } = this;
    const { name } = BODIES[kind];
    const tall = Math.round(min(300, max(210, 0.46 * wide)));
    top.setAttribute('viewBox', `0 0 ${wide} ${tall}`);
    top.style.cssText = `width: ${wide}px; height: ${tall}px`;
    top.replaceChildren();
    const middle = (from + to) / 2;
    const look = apparent(kind, middle).at.clone().sub(earthAt(middle));
    const turn = atan2(look.y, look.x);
    const turned = ({ x, y }: THREE.Vector3): [number, number] => [x * cos(turn) + y * sin(turn), x * sin(turn) - y * cos(turn)]; // 右と下が正
    const few = this.stops.filter((_, i) => i % 8 === 0);
    const all = [[0, 0], ...few.flatMap(({ date }) => [turned(earthAt(date)), turned(apparent(kind, date).at)])];
    const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
    const [left, right, high, low] = [min(...xs), max(...xs), min(...ys), max(...ys)];
    const scale = min((0.72 * wide - 20) / (right - left), (tall - 36) / (low - high));
    const shift = [18 - left * scale + max(0, 0.1 * (0.72 * wide - 20 - (right - left) * scale)), tall / 2 - ((low + high) / 2) * scale];
    this.flat = (at) => {
      const [x, y] = turned(at);
      return [x * scale + shift[0], y * scale + shift[1]];
    };
    const tags = new Tags([0, 0, wide, tall]);
    for (const other of ['earth', kind] as const) {
      const points = orbitPath(other, middle, 240).map((at) => this.flat(at).map((n) => n.toFixed(1)).join(' '));
      draw('path', { class: 'orbit', d: `M${points.join('L')}Z` }, top);
    }
    const ticks = this.thin(this.ticks().map(({ date, words }) => ({ ...this.stops[0], date, words })), (scale * (to - from)) / DAY * 0.0172, 26);
    const turns = stationsOf(kind, from - 200 * DAY, to);
    const spots = ticks.map(({ date, words }) => ({ words, back: this.stop(date, turns).back, earth: this.flat(earthAt(date)), at: this.flat(apparent(kind, date).at) }));
    for (const { back, earth, at } of spots) draw('path', { class: `sight${back ? ' back' : ''}`, d: this.ray(earth, at, wide, tall) }, top);
    const sun = this.flat(new THREE.Vector3());
    draw('circle', { class: 'sun', cx: sun[0].toFixed(1), cy: sun[1].toFixed(1), r: 7 }, top);
    tags.dot(sun[0], sun[1], 7);
    for (const { earth, at } of spots) for (const [n, [x, y]] of [earth, at].entries()) {
      draw('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 2.6, fill: COLORS[n ? kind : 'earth'] }, top);
      tags.dot(x, y, 3);
    }
    tags.put(top, '太陽', sun[0], sun[1], 7, 'sun-name');
    const near = spots.reduce((best, one) => (one.at[1] > best.at[1] ? one : best));
    tags.put(top, name, near.at[0], near.at[1], 4, 'name', 12);
    const own = spots.reduce((best, one) => (one.earth[1] > best.earth[1] ? one : best));
    tags.put(top, '地球', own.earth[0], own.earth[1], 4, 'name', 12);
    for (const { words, earth, at } of spots) for (const [x, y] of [at, earth]) tags.put(top, words, x, y, 3, 'date', 10);
    draw('text', { class: 'degree', x: wide - 6, y: tall - 6, style: 'text-anchor: end' }, top).textContent = '遠くの星空の方へ →';
    this.sight = draw('g', {}, top);
    this.topHead.textContent = `そう見えるわけ(北から見下ろした、地球と${name}の軌道)`;
    top.setAttribute('aria-label', `北から見下ろした、地球と${name}の軌道。同じ日の地球と${name}を、線で結んであります`);
    this.topNote.textContent = '同じ日の2つを結んで延ばした線の向きが、星空の中で見える所です。線が反時計回りに向きを変えるときは順行、時計回りのときは逆行になります。軌道と距離は、実際と同じ比です。';
  }

  // 地球から惑星を通って、図の端まで延びる線
  private ray([x0, y0]: readonly number[], [x1, y1]: readonly number[], wide: number, tall: number): string {
    const [dx, dy] = [x1 - x0, y1 - y0];
    const far = min(...[dx > 0 ? (wide - x0) / dx : dx < 0 ? -x0 / dx : Infinity, dy > 0 ? (tall - y0) / dy : dy < 0 ? -y0 / dy : Infinity]);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)}L${(x0 + far * dx).toFixed(1)} ${(y0 + far * dy).toFixed(1)}`;
  }

  // 月の満ち欠けのわけ。太陽の光は、右から来る
  private moonTop(wide: number): void {
    const { top } = this;
    const tall = Math.round(min(300, max(240, 0.5 * wide)));
    top.setAttribute('viewBox', `0 0 ${wide} ${tall}`);
    top.style.cssText = `width: ${wide}px; height: ${tall}px`;
    top.replaceChildren();
    const [cx, cy, r] = [wide * 0.42, tall / 2, tall / 2 - 46];
    draw('circle', { class: 'orbit', cx, cy, r }, top);
    for (let n = -2; n <= 2; n++) draw('path', { class: 'sunlight', d: `M${wide - 8} ${cy + 34 * n}h-46m7 -4l-7 4l7 4` }, top);
    draw('text', { class: 'sun-name', x: wide - 8, y: cy - 84, style: 'text-anchor: end' }, top).textContent = '太陽の光';
    draw('circle', { cx, cy, r: 9, fill: COLORS.earth }, top);
    draw('path', { class: 'shade', d: `M${cx} ${cy - 9}A9 9 0 0 0 ${cx} ${cy + 9}Z` }, top);
    draw('text', { class: 'name', x: cx, y: cy + 26 }, top).textContent = '地球';
    for (const [lead, words] of [[0, '新月'], [45, ''], [90, '上弦'], [135, ''], [180, '満月'], [225, ''], [270, '下弦'], [315, '']] as const) {
      const [x, y] = [cx + r * cos(lead * RAD), cy - r * sin(lead * RAD)];
      draw('circle', { class: 'moon-day', cx: x.toFixed(1), cy: y.toFixed(1), r: 7 }, top);
      draw('path', { class: 'shade', d: `M${x.toFixed(1)} ${(y - 7).toFixed(1)}a7 7 0 0 0 0 14Z` }, top);
      // 外側に、地球から見た形。光る側は、満ちていく間は右
      const [u, v] = [cx + (r + 24) * cos(lead * RAD), cy - (r + 24) * sin(lead * RAD)];
      const seen = draw('g', { class: 'moon-icon', transform: `translate(${u.toFixed(1)} ${v.toFixed(1)})${lead > 180 ? ' rotate(180)' : ''}` }, top);
      draw('circle', { class: 'dark', r: 8 }, seen);
      draw('path', { class: 'lit', d: litPath((1 - cos(lead * RAD)) / 2, 8) }, seen);
      if (words) draw('text', { class: 'date', x: u.toFixed(1), y: (lead === 90 ? v - 12 : lead === 270 ? v + 20 : v + 21).toFixed(1) }, top).textContent = words;
    }
    this.flat = () => [cx, cy];
    this.sight = draw('g', { 'data-r': r }, top);
    this.topHead.textContent = '満ち欠けのわけ(北から見下ろした、地球のまわりの月)';
    top.setAttribute('aria-label', '北から見下ろした、地球のまわりの月。太陽の光が当たる側は、いつも太陽のほうを向いています');
    this.topNote.textContent = '内側の丸は、太陽の光が当たっている月。外側は、そのとき地球から見える形です(北半球で南の空に見るとき)。大きさと距離は、実際の比ではありません。';
  }

  // ---- その日の印と、読み取り ----------------------------------------------------
  // その日の、太陽・月・惑星の丸のうち、図に入る物
  private movers(date: number): { one: 'sun' | Seen; x: number; y: number; r: number }[] {
    const { scene: { kind, clock }, field, half } = this;
    const quick = clock.rate > DAY / 2000; // 速く進めている間は、月が飛び回るので描かない
    return (['sun', ...SEEN] as const).flatMap((one) => {
      if (!field || (one === 'moon' && kind !== 'moon' && quick)) return [];
      const { way } = apparent(one, date);
      const [x, y] = way.dot(field.ahead) > 0 ? field.at(way) : [1e5, 0];
      if (abs(x) > half[0] - 4 || abs(y) > half[1] - 4) return [];
      return [{ one, x, y, r: one === 'sun' || one === 'moon' ? 8 : one === kind ? 5 : 4 }];
    });
  }

  private mark(date: number, telling: boolean): void {
    const { kind, sky, place } = this.scene;
    const { marks, sight } = this;
    if (!marks || !sight) return;
    marks.replaceChildren();
    sight.replaceChildren();
    const tags = this.tags.copy();
    const movers = this.movers(date);
    for (const { one, x, y, r } of movers) {
      if (one === 'moon') this.moonAt(x, y, r, date, marks);
      else draw('circle', { class: 'body', cx: x.toFixed(1), cy: y.toFixed(1), r, fill: one === 'sun' ? '#ffd76a' : COLORS[one] }, marks);
      if (one === kind) draw('circle', { class: 'ring', cx: x.toFixed(1), cy: y.toFixed(1), r: 12 }, marks);
      tags.dot(x, y, one === kind ? 12 : r);
    }
    for (const { one, x, y, r } of movers) if (one !== kind) tags.put(marks, one === 'sun' ? '太陽' : BODIES[one].name, x, y, r, 'body-name');
    if (kind === 'moon') {
      const [cx, cy] = this.flat(new THREE.Vector3());
      const r = Number(sight.getAttribute('data-r'));
      const lead = leadOf('moon', date) * RAD;
      const [x, y] = [cx + r * cos(lead), cy - r * sin(lead)];
      draw('path', { class: 'sight now', d: `M${cx.toFixed(1)} ${cy.toFixed(1)}L${x.toFixed(1)} ${y.toFixed(1)}` }, sight);
      draw('circle', { class: 'ring', cx: x.toFixed(1), cy: y.toFixed(1), r: 11 }, sight);
    } else {
      const [{ width, height }] = [this.top.viewBox.baseVal];
      const [earth, at] = [this.flat(earthAt(date)), this.flat(apparent(kind, date).at)];
      draw('path', { class: 'sight now', d: this.ray(earth, at, width, height) }, sight);
      for (const [[x, y], color] of [[earth, COLORS.earth], [at, COLORS[kind]]] as const) draw('circle', { class: 'body', cx: x.toFixed(1), cy: y.toFixed(1), r: 5.5, fill: color }, sight);
    }
    if (!telling) return;
    const { way } = apparent(kind, date);
    const lead = leadOf(kind, date);
    const home = sky ? `${sky.at(way).name}` : '';
    const apart = `太陽から${lead > 0 ? '東' : '西'}へ ${number(apartOf(kind, date))}°`;
    const words = kind === 'moon' ? `${home ? `${home}。` : ''}${apart}、${number(100 * litOf(kind, date))}%が光る`
      : `${home ? `${home}を、` : ''}${this.motion(date)}。${magnitudeText(brightOf(kind, date))}、${apart}${apartOf(kind, date) < GLARE ? '(近くて見えない)' : ''}`;
    this.reading.replaceChildren(make('b', `${dateAt(place, date)} ${timeAt(place, date)}`), ` ${words}`);
  }

  // その日の動き方
  private motion(date: number): string {
    const turn = this.stops.find((stop, i) => i > 0 && stop.back !== this.stops[i - 1].back && abs(stop.date - date) < (this.scene.kind === 'mercury' ? 0.5 : 1.5) * DAY);
    if (turn) return `ほぼ止まって見える(留。これから${turn.back ? '西へ' : '東へ'})`;
    const stop = this.stops.filter((one) => one.date <= date).at(-1) ?? this.stops[0];
    return stop.back ? '西へ動く(逆行)' : '東へ動く(順行)';
  }
}
