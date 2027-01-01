import { craftSpot, craftTitle, tell } from '../craftcards';
import { BODIES } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { RECORDED, SITED } from '../sky/crafts';
import {
  ASTRAY, COMING, MARKS, TARGETS, dateText, deedText, endOf, historyOf, markOf, missionsCsv, missionsOf, rankOf, sourceOf, spanText, spotOf, startOf, sumOf, targetOf, vague,
} from '../sky/missions';
import type { Deed, Luck, Mark, Mission, Target } from '../sky/missions';
import type { Spot } from '../world/charted';
import { mapUrl } from '../world/mapped';
import { ORBIT, PASS, drawMark, markIcon, markKeys, wayIcon } from './craftkeys';
import { draw, make } from './figure';
import { rule } from './picture';
import { saveCsv } from './save';
import { number } from './words';

// ============================================================
// 太陽系の地図の「探査」(FR-81)。惑星・月・タイタンを訪れた探査機の、年表・降りた所の地図・一覧を出す。
// 記録(sky/missions.ts)と一緒に、初めて開くときに読み込む(chart.ts)
// ============================================================

type View = 'all' | 'face' | 'close'; // 全体・地球に向いた側(月だけ)・選んだ所を拡大
type Kind = 'all' | 'down' | 'orbit' | 'pass' | 'now';
const [FIRST, LAST] = [Date.UTC(1958, 6, 1), Date.UTC(2032, 6, 1)]; // 年表の両端
const SIDE = 54;     // 年表の左の、天体の名前の幅(px)
const LANE = 10;     // 年表の1段の高さ(px)
const CLOSE = 24;    // 拡大した地図の、上下の幅(緯度の度数)
const NEAR = 22;     // 印から、これより離れた所をたたいたら、選ばない(px)
const LOST = MARKS.lost.color;
const DEEDS: Record<Deed, string> = { pass: '通過', orbit: '周回', air: '突入', land: '着陸', hit: '衝突' }; // 一覧に書く、短い言葉
const LUCK: Record<Luck, string> = { ok: '', part: '(一部成功)', lost: '(失敗)' };
const WAYS: Record<Mark, string> = { land: '降りた所', lost: '落ちた所', hit: 'ぶつかった所', air: '大気に入った所' };
const IMAGES: Partial<Record<Target, string>> = {
  mercury: 'mercury-small', venus: 'venus-radar-small', moon: 'moon-small', mars: 'mars-small', jupiter: 'jupiter-small', saturn: 'saturn-small', titan: 'titan-infra-small',
};
// 天体を選んだときに、始めに選んでおく探査機
const SAMPLES: Record<Target, string> = {
  mercury: 'messenger', venus: 'venera-9/lander', moon: 'apollo-11', mars: 'curiosity', jupiter: 'galileo/probe', saturn: 'cassini', titan: 'cassini/huygens', uranus: 'voyager-2', neptune: 'voyager-2',
};
const FILTERS: Record<Kind, (one: Mission) => boolean> = {
  all: () => true, down: ({ deed, spot }) => deed === 'land' || deed === 'hit' || deed === 'air' || !!spot, orbit: ({ deed }) => deed === 'orbit', pass: ({ deed }) => deed === 'pass', now: ({ to }) => to === 'now',
};

// 文字のおよその幅(px)。かなや漢字は、大きさと同じ
const wideOf = (words: string, size: number): number => [...words].reduce((sum, c) => sum + (c.charCodeAt(0) > 0x2000 ? size : 0.58 * size), 0);
const iconOf = (one: Mission): SVGElement => (one.deed === 'pass' || one.deed === 'orbit' ? wayIcon(one.deed, one.luck === 'lost') : markIcon(markOf(one), !!one.spot && vague(one)));
const linked = (src: readonly (readonly [name: string, url: string])[]): (string | HTMLElement)[] => src.flatMap(([name, url], i) => {
  const link = Object.assign(make('a', name), { href: url, target: '_blank', rel: 'noopener' });
  return i ? ['、', link] : [link];
});

// 年表に描いた、1つの探査機。位置は図の中での px
interface Bar {
  at: Target;
  one: Mission | null; // null なら、これから着く物
  words: string;
  left: number;
  right: number;
  y: number;
}
// 地図に描いた、1つの印
interface Pin {
  one: Mission;
  x: number;
  y: number;
}

export class CraftChart {
  private readonly all = document.getElementById('craft-all')!;
  private readonly time = document.getElementById('craft-time') as unknown as SVGSVGElement;
  private readonly reading = document.getElementById('craft-reading')!;
  private readonly map = document.getElementById('craft-map') as unknown as SVGSVGElement;
  private readonly keys = document.getElementById('craft-map-keys')!;
  private readonly slot = document.getElementById('craft-slot')!; // 地図の下の、選んだ探査機の記録を置く所
  private readonly list = document.getElementById('craft-list')!;
  private readonly go = document.getElementById('craft-go') as HTMLButtonElement;
  private readonly views = [...document.querySelectorAll<HTMLButtonElement>('#craft-views button')];
  private readonly kinds = [...document.querySelectorAll<HTMLButtonElement>('#craft-kinds button')];
  private readonly faces = new Map<Target, HTMLButtonElement>();
  private readonly rows = new Map<Target, SVGElement>();
  private readonly box = make('article', '', 'craft-one'); // 選んだ探査機の記録。地図の下か、一覧の中に置く
  private at: Target = 'moon';
  private here: BodyKind | null = null;
  private one: Mission | null = null; // 選んだ探査機
  private listed = false;             // 一覧から選んだか
  private view: View = 'all';
  private kind: Kind = 'all';
  private bars: Bar[] = [];
  private pins: Pin[] = [];
  private wide = 0; // 描いてある年表の幅
  private cursor: SVGElement | null = null;
  private tag: SVGElement | null = null; // 指している印の名前

  // onPick は、天体を選んだとき。onGo は、その天体へ行くとき。one があれば、その探査機の降りた所を見下ろす
  constructor(private readonly onPick: (kind: BodyKind) => void, private readonly onGo: (kind: BodyKind, sited: boolean, one?: Mission) => void) {
    for (const at of TARGETS) {
      const button = make('button');
      const { craft, active } = sumOf(at);
      const count = make('b', String(craft));
      count.append(make('small', '機'));
      button.append(count, make('span', BODIES[at].name));
      button.setAttribute('aria-label', `${BODIES[at].name}。訪れた探査機は${craft}機${active ? `、いま調べているのは${active}機` : ''}`);
      button.addEventListener('click', () => onPick(at));
      this.faces.set(at, button);
    }
    this.all.replaceChildren(...this.faces.values());
    for (const button of this.views) button.addEventListener('click', () => { this.view = button.dataset.view as View; this.chart(); });
    for (const button of this.kinds) button.addEventListener('click', () => { this.kind = button.dataset.kind as Kind; this.tabulate(); });
    this.go.addEventListener('click', () => onGo(this.at, SITED.includes(this.at)));
    const press = (id: string, run: () => void) => document.getElementById(id)!.addEventListener('click', run);
    press('craft-csv', () => saveCsv(`cosmoliner-spacecraft-${this.at}.csv`, missionsCsv(this.at)));
    press('craft-all-csv', () => saveCsv('cosmoliner-spacecraft.csv', missionsCsv(null)));

    const over = (e: PointerEvent): Bar | null => {
      const { left, top } = this.time.getBoundingClientRect();
      return this.nearest(e.clientX - left, e.clientY - top);
    };
    this.time.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.point(over(e)); });
    this.time.addEventListener('pointerleave', () => this.point(null));
    this.time.addEventListener('click', (e) => {
      const bar = over(e as PointerEvent);
      if (bar?.one) this.choose(bar.one);
      else if (bar) this.point(bar);
      else this.onPick(this.rowAt(e.clientY) ?? this.at);
    });
    this.map.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.name(this.pinAt(e)?.one ?? this.one); });
    this.map.addEventListener('pointerleave', () => this.name(this.one));
    this.map.addEventListener('click', (e) => { const pin = this.pinAt(e); if (pin) this.choose(pin.one); });
    for (const [chart, some] of [[this.time, () => missionsOf(this.at)], [this.map, () => missionsOf(this.at).filter(({ spot }) => spot)]] as const) {
      chart.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        if (chart === this.time && /Up|Down/.test(e.key)) return this.onPick(TARGETS[(TARGETS.indexOf(this.at) + step + TARGETS.length) % TARGETS.length]);
        const all = some();
        const i = this.one ? all.indexOf(this.one) : -1;
        if (all.length) this.choose(all[i < 0 ? (step > 0 ? 0 : all.length - 1) : (i + step + all.length) % all.length]);
      });
    }
    this.explain();
  }

  // chosen の探査の歴史を出す。記録を載せていない天体では、近い物。here は、いまいる天体。one は、始めに選んでおく探査機
  show(chosen: BodyKind, here: BodyKind | null, one: Mission | null = null): void {
    const at = targetOf(chosen);
    if (one) [this.one, this.listed] = [one, false];
    if (this.one?.at !== at) [this.one, this.listed] = [missionsOf(at).find(({ id }) => id === SAMPLES[at])!, false];
    if (at !== this.at && at !== 'moon' && this.view === 'face') this.view = 'all';
    if (!this.one?.spot && this.view === 'close') this.view = 'all';
    this.at = at;
    this.here = here;
    for (const [other, button] of this.faces) button.setAttribute('aria-pressed', String(other === at));
    this.introduce();
    this.draw();
    this.chart();
    this.tabulate();
    this.open();
  }

  private choose(one: Mission, listed = false): void {
    [this.one, this.listed] = [one, listed];
    if (one.at !== this.at) return this.onPick(one.at); // show が呼ばれて、全部を描き直す
    if (!one.spot && this.view === 'close') this.view = 'all';
    this.chart();
    this.point(null);
    this.open();
  }

  // まとめと、行くボタン
  private introduce(): void {
    const { at, here } = this;
    const { name } = BODIES[at];
    const { craft, first, tried, landed } = sumOf(at);
    const active = missionsOf(at).filter(({ to }) => to === 'now');
    const figures: [string, string][] = [
      ['初めて訪れた年', `${first}年`], ['訪れた探査機', `${craft}機`], ...(tried ? [['着陸', `${tried}回のうち${landed}回成功`] as [string, string]] : []),
      ['いま調べている探査機', active.map((one) => one.name).join('、') || 'なし'],
    ];
    document.getElementById('craft-head')!.textContent = craftTitle(at);
    document.getElementById('craft-sum')!.replaceChildren(...figures.map(([title, value]) => {
      const row = make('div');
      row.append(make('dt', title), make('dd', value));
      return row;
    }));
    const astray = ASTRAY[at];
    document.getElementById('craft-note')!.replaceChildren(historyOf(at), ...(astray ? [make('small', astray)] : []));
    const sited = SITED.includes(at);
    this.go.disabled = !sited && at === here;
    this.go.textContent = at === here ? (sited ? `いまいる${name}で、印を見る` : `${name}にいます`) : sited ? `${name}へ行って、印を見る` : `${name}へ行く`;
  }

  // ---- 年表 --------------------------------------------------------------
  private draw(): void {
    const { time } = this;
    const wide = Math.max(260, time.parentElement!.clientWidth);
    if (wide !== this.wide) this.build(wide);
    for (const [at, row] of this.rows) row.classList.toggle('chosen', at === this.at);
    this.point(null);
  }

  private build(wide: number): void {
    const { time } = this;
    this.wide = wide;
    this.bars = [];
    this.rows.clear();
    time.replaceChildren();
    const x = (date: number) => SIDE + ((wide - SIDE - 4) * (date - FIRST)) / (LAST - FIRST);
    const grid = draw('g', {}, time);
    let y = 20;
    for (const at of TARGETS) {
      const row = draw('g', { class: 'row' }, time);
      const back = draw('rect', { class: 'back', y, width: wide, rx: 4 }, row);
      const ends: number[] = []; // 段ごとの、いちばん右の端
      const bars = [
        ...missionsOf(at).map((one) => {
          const dates = [one.from, ...(one.also ?? [])].map(startOf);
          return { one, words: one.name, dates, end: one.to === 'now' ? RECORDED : one.to ? endOf(one.to) : null };
        }),
        ...COMING.filter((one) => one.at === at).map(({ name, due }) => ({ one: null, words: `${name}(${dateText(due)}に着く予定)`, dates: [startOf(due)], end: null })),
      ].map((bar) => ({ ...bar, from: Math.min(...bar.dates), till: Math.max(bar.end ?? -Infinity, ...bar.dates) })).sort((a, b) => a.from - b.from);
      const placed = bars.map((bar) => {
        const [left, right] = [x(bar.from) - 4, x(bar.till) + (bar.one?.to === 'now' ? 7 : 4)];
        let lane = ends.findIndex((end) => end <= left);
        if (lane < 0) lane = ends.length;
        ends[lane] = right + 1;
        return { ...bar, left, right, lane, y: y + 4 + LANE * (lane + 0.5) };
      });
      for (const [i, { one, words, dates, end, left, right, lane, y: middle }] of placed.entries()) {
        this.plot(row, one, dates.map(x), end === null ? null : x(end), middle);
        this.bars.push({ at, one, words, left, right, y: middle });
        const next = placed.slice(i + 1).find((other) => other.lane === lane)?.left ?? wide;
        if (one && right + 8 + wideOf(one.name, 9.5) < next) draw('text', { class: 'name', x: (right + 2).toFixed(1), y: (middle + 3.5).toFixed(1) }, row).textContent = one.name; // すき間があれば、名前を書く
      }
      const tall = LANE * ends.length + 8;
      back.setAttribute('height', String(tall));
      draw('text', { class: 'body', x: 4, y: y + tall / 2 + 4 }, row).textContent = BODIES[at].name;
      this.rows.set(at, row);
      y += tall + 1;
    }
    for (let year = 1960; year <= 2030; year += 10) {
      const at = x(Date.UTC(year, 0, 1));
      draw('line', { class: 'grid', x1: at, x2: at, y1: 16, y2: y }, grid);
      draw('text', { class: 'year', x: at, y: 11 }, grid).textContent = String(year);
    }
    draw('line', { class: 'end', x1: x(RECORDED), x2: x(RECORDED), y1: 16, y2: y }, grid);
    this.cursor = draw('rect', { class: 'cursor', height: LANE, rx: 4 }, time);
    time.setAttribute('viewBox', `0 0 ${wide} ${y}`);
    time.style.height = `${y}px`;
  }

  // 通った日は点、回った期間は帯、降りた所でしたことは印で描く。降りたあと働いた期間は、印から右へ伸ばす
  private plot(into: SVGElement, one: Mission | null, dates: number[], end: number | null, y: number): void {
    const line = (from: number, to: number, height: number, fill: string) => draw('rect', { x: from.toFixed(1), y: y - height / 2, width: Math.max(0.5, to - from).toFixed(1), height, rx: height / 2, fill }, into);
    const dot = (x: number, fill: string) => draw('circle', { cx: x.toFixed(1), cy: y, r: 2.6, fill }, into);
    if (!one) return void draw('circle', { class: 'due', cx: dates[0].toFixed(1), cy: y, r: 3.2 }, into);
    const { deed, luck, to, spot } = one;
    const [from, ...also] = dates;
    const fill = luck === 'lost' ? LOST : deed === 'pass' ? PASS : ORBIT;
    if (also.length) {
      line(Math.min(...dates), Math.max(...dates), 1, fill);
      for (const x of also) dot(x, fill);
    }
    const color = deed === 'pass' || deed === 'orbit' ? fill : MARKS[markOf(one)].color;
    const last = Math.max(end ?? from, from);
    if (deed === 'orbit') line(from, Math.max(last, from + 3), 4, color);
    else if (last > from) line(from, last, deed === 'pass' ? 1 : 2, color);
    if (deed === 'pass') dot(from, color);
    if (to === 'now') draw('path', { d: `M${(last + 1).toFixed(1)} ${y - 4}l5 4-5 4z`, fill: color }, into);
    const at = deed === 'pass' || (deed === 'orbit' && !spot) ? null : deed === 'orbit' ? last : from;
    if (at !== null) drawMark(into, markOf(one), !!spot && vague(one), { transform: `translate(${at.toFixed(1)} ${y}) scale(${deed === 'orbit' ? 0.62 : 0.78})` });
  }

  private nearest(x: number, y: number): Bar | null {
    let [best, least]: [Bar | null, number] = [null, NEAR];
    for (const bar of this.bars) {
      const off = Math.hypot(Math.max(bar.left - x, 0, x - bar.right), 1.3 * (bar.y - y));
      if (off < least) [best, least] = [bar, off];
    }
    return best;
  }

  private rowAt(clientY: number): Target | null {
    for (const [at, row] of this.rows) {
      const { top, bottom } = row.querySelector('.back')!.getBoundingClientRect();
      if (clientY >= top && clientY <= bottom) return at;
    }
    return null;
  }

  // 年表の上で指している物を読む。なければ、選んだ物
  private point(bar: Bar | null): void {
    const at = bar ?? this.bars.find(({ one }) => one !== null && one === this.one) ?? null;
    this.cursor?.classList.toggle('hidden', !at);
    if (at && this.cursor) for (const [key, value] of Object.entries({ x: at.left - 1, y: at.y - LANE / 2, width: at.right - at.left + 2 })) this.cursor.setAttribute(key, String(value));
    if (!at) this.reading.textContent = '印を選ぶと、探査機の名前と、したことを読めます';
    else this.reading.replaceChildren(make('b', at.words), at.one ? ` ${[BODIES[at.at].name, `${deedText(at.one)} ${spanText(at.one) ?? dateText(at.one.from)}`, at.one.by].join(' ┆ ')}` : ` ${BODIES[at.at].name}`);
  }

  // ---- 降りた所の地図 ------------------------------------------------------
  private chart(): void {
    const { map, at, one } = this;
    const sites = missionsOf(at).filter(({ spot }) => spot);
    const frame = map.parentElement!;
    frame.classList.toggle('hidden', !sites.length);
    this.pins = [];
    this.tag = null;
    map.replaceChildren();
    if (!sites.length) return;
    const middle = one && spotOf(one);
    for (const button of this.views) {
      const { view } = button.dataset;
      button.classList.toggle('hidden', view === 'face' && at !== 'moon');
      button.disabled = view === 'close' && !middle;
      button.setAttribute('aria-pressed', String(view === this.view));
    }
    const room = frame.clientWidth;
    const { view } = this;
    const wide = Math.max(200, view === 'face' ? Math.min(room, Math.max(300, innerHeight - 260), 480) : room);
    const tall = Math.round(wide * (view === 'all' ? 0.5 : view === 'face' ? 1 : 0.62));
    const eye: Spot = view === 'close' ? { ...middle! } : { lat: 0, lon: 0 };
    const ky = tall / (view === 'close' ? CLOSE : 180); // 1度の長さ(px)
    const kx = view === 'close' ? ky * Math.max(0.16, Math.cos((eye.lat * Math.PI) / 180)) : ky; // 拡大した地図では、東西の縮みを直す
    if (view === 'close') eye.lat = Math.min(90 - CLOSE / 2, Math.max(CLOSE / 2 - 90, eye.lat));
    const put = ({ lat, lon }: Spot): [x: number, y: number] => [(((((lon - eye.lon + 180) % 360) + 360) % 360) - 180) * kx, (eye.lat - lat) * ky];
    Object.assign(map.style, { width: `${wide}px`, height: `${tall}px` });
    map.setAttribute('viewBox', `${-wide / 2} ${-tall / 2} ${wide} ${tall}`);
    map.setAttribute('aria-label', `${BODIES[at].name}に探査機が降りた所や、落ちた所の地図。左右の矢印のキーで、着いた順に選べます`);
    for (const turn of [-360, 0, 360]) {
      const left = (turn - 180 - eye.lon) * kx;
      if (left < wide / 2 && left + 360 * kx > -wide / 2) draw('image', { href: mapUrl(`${IMAGES[at]}.webp`), x: left, y: (eye.lat - 90) * ky, width: 360 * kx, height: 180 * ky, preserveAspectRatio: 'none' }, map);
    }
    this.grid(put, kx, ky, eye, wide, tall);
    const order = [...sites].sort((a, b) => rankOf(b) - rankOf(a) || startOf(b.from) - startOf(a.from)); // 先に名前を出す物ほど、上に重ねる
    for (const site of order) {
      const [x, y] = put(spotOf(site)!);
      if (Math.abs(x) > wide / 2 + 4 || Math.abs(y) > tall / 2 + 4) continue;
      if (view === 'close' && site.off) { // 位置のずれの見込み
        const r = (site.off / (BODIES[at].mean * (Math.PI / 180))) * ky;
        draw('circle', { class: 'round', cx: x, cy: y, r }, map);
      }
      drawMark(map, markOf(site), vague(site), { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${view === 'all' ? 0.85 : 1})` });
      this.pins.push({ one: site, x, y });
    }
    this.name(one);
    this.label(wide, tall);
    this.keys.replaceChildren(...markKeys(sites));
    if (view !== 'close') return;
    const { long, px } = rule(ky / ((BODIES[at].mean * Math.PI) / 180), wide * 0.3);
    const [left, low] = [10 - wide / 2, tall / 2 - 10];
    draw('path', { class: 'scale', d: `M${left} ${low - 5}v5h${px.toFixed(1)}v-5` }, map);
    draw('text', { class: 'start', x: left + px + 6, y: low + 1 }, map).textContent = `${number(long)} km`;
  }

  // 経緯線
  private grid(put: (spot: Spot) => [number, number], kx: number, ky: number, eye: Spot, wide: number, tall: number): void {
    const { map, view } = this;
    const [step, each] = view === 'close' ? [5, kx < 0.45 * ky ? 30 : 10] : [30, 30];
    for (let lat = -90 + step; lat < 90; lat += step) {
      const [, y] = put({ lat, lon: eye.lon });
      if (Math.abs(y) > tall / 2) continue;
      draw('line', { class: 'grid', x1: -wide / 2, x2: wide / 2, y1: y, y2: y }, map);
      if ((view !== 'close' || lat % 10 === 0) && y - 13 > -tall / 2) draw('text', { class: 'start degree', x: 3 - wide / 2, y: y - 3 }, map).textContent = `${Math.abs(lat)}°${lat ? (lat < 0 ? 'S' : 'N') : ''}`;
    }
    for (let lon = -180; lon < 180; lon += each) {
      const [x] = put({ lat: 0, lon });
      if (Math.abs(x) > wide / 2 - 1) continue;
      draw('line', { class: 'grid', x1: x, x2: x, y1: -tall / 2, y2: tall / 2 }, map);
      if ((view === 'close' || lon % 60 === 0) && Math.abs(x) < wide / 2 - 16) draw('text', { class: 'degree', x, y: 11 - tall / 2 }, map).textContent = `${Math.abs(lon)}°${lon % 180 ? (lon < 0 ? 'W' : 'E') : ''}`;
    }
  }

  // 印の名前。ほかの名前や印に重ならない所があるときだけ書く
  private label(wide: number, tall: number): void {
    const r = 7;
    const taken = this.pins.map(({ x, y }) => [x - r, y - r, x + r, y + r]);
    for (const node of this.map.querySelectorAll<SVGGraphicsElement>('.degree, .tag rect')) { // 経緯度の文字と、選んだ印の名札
      const { x, y, width, height } = node.getBBox();
      taken.push([x, y, x + width, y + height]);
    }
    const order = this.pins.filter(({ one }) => one !== this.one).reverse();
    for (const { one, x, y } of order) {
      const long = wideOf(one.name, 11);
      const spots = [[x - long / 2, y - r - 13], [x + r + 1, y - 6], [x - long / 2, y + r + 1], [x - r - 1 - long, y - 6]];
      const spot = spots.map(([left, top]) => [left, top, left + long, top + 12])
        .find(([a, b, c, d]) => a > 2 - wide / 2 && c < wide / 2 - 2 && b > 14 - tall / 2 && d < tall / 2 - 2 && !taken.some(([e, f, g, h]) => a < g && c > e && b < h && d > f));
      if (!spot) continue;
      taken.push(spot);
      draw('text', { class: 'start site', x: spot[0].toFixed(1), y: (spot[1] + 10).toFixed(1) }, this.map).textContent = one.name;
    }
  }

  private pinAt(e: MouseEvent): Pin | null {
    const { left, top, width, height } = this.map.getBoundingClientRect();
    const [x, y] = [e.clientX - left - width / 2, e.clientY - top - height / 2];
    let [best, least]: [Pin | null, number] = [null, NEAR];
    for (const pin of this.pins) {
      const off = Math.hypot(pin.x - x, pin.y - y);
      if (off <= least) [best, least] = [pin, off]; // 重なっていれば、上に描いた物
    }
    return best;
  }

  // 指している印か、選んだ印を、名前と輪で示す
  private name(one: Mission | null): void {
    this.tag?.remove();
    this.tag = null;
    const pin = one && this.pins.find((other) => other.one === one);
    if (!pin) return;
    const { x, y } = pin;
    const half = this.map.viewBox.baseVal.width / 2;
    const long = wideOf(one.name, 12) / 2 + 5;
    this.tag = draw('g', { class: 'tag' }, this.map);
    draw('circle', { cx: x, cy: y, r: 9.5 }, this.tag);
    const at = Math.min(half - long, Math.max(long - half, x));
    const row = y - 30 < -this.map.viewBox.baseVal.height / 2 ? y + 14 : y - 30;
    draw('rect', { x: at - long, y: row, width: 2 * long, height: 17, rx: 4 }, this.tag);
    draw('text', { x: at, y: row + 12.5 }, this.tag).textContent = one.name;
  }

  // ---- 一覧と、選んだ探査機の記録 ---------------------------------------------
  private tabulate(): void {
    for (const button of this.kinds) {
      const { kind } = button.dataset;
      button.setAttribute('aria-pressed', String(kind === this.kind));
      button.querySelector('small')!.textContent = String(missionsOf(this.at).filter(FILTERS[kind as Kind]).length);
    }
    this.list.replaceChildren(...missionsOf(this.at).filter(FILTERS[this.kind]).map((one) => {
      const row = make('tr');
      const title = make('th');
      const button = make('button');
      button.append(iconOf(one), one.name);
      title.append(button);
      row.append(title, make('td', one.by), make('td', DEEDS[one.deed] + LUCK[one.luck]), make('td', dateText(one.from)), make('td', one.to === 'now' ? 'いまも' : one.to ? `${dateText(one.to)}まで` : one.sent ?? '─'), make('td', one.spot ? craftSpot(one) : '─'));
      row.addEventListener('click', () => {
        if (this.one === one && this.listed) [this.one, this.listed] = [null, false];
        else return this.choose(one, true);
        this.chart();
        this.point(null);
        this.open();
      });
      return row;
    }));
    this.open();
  }

  // 選んだ探査機の記録を、一覧で選んだときはその行の下に、地図や年表で選んだときは地図の下に出す
  private open(): void {
    const { one, box, list, slot } = this;
    list.querySelector('.craft-row')?.remove();
    const shown = missionsOf(this.at).filter(FILTERS[this.kind]);
    for (const [i, row] of [...list.children].entries()) row.classList.toggle('chosen', shown[i] === one);
    slot.classList.toggle('hidden', !one || this.listed);
    if (!one) return box.remove();
    const { figures, text, note, sources } = tell(one);
    const facts = make('dl');
    facts.append(...figures.map(([title, value]) => {
      const row = make('div');
      row.append(make('dt', title), make('dd', value));
      return row;
    }));
    const from = make('p', '出典: ', 'chart-sources');
    from.append(...linked(sources));
    const head = make('h3');
    head.append(iconOf(one), `${one.name}(${BODIES[one.at].name})`);
    box.replaceChildren(head, facts, make('p', `${text}${note ?? ''}`), from);
    if (one.spot) {
      const go = make('button', `${WAYS[markOf(one)]}の上へ行く`, 'plain');
      go.addEventListener('click', () => this.onGo(one.at, true, one));
      box.append(go);
    }
    if (!this.listed) return slot.replaceChildren(box);
    const row = make('tr', '', 'craft-row');
    const cell = make('td');
    cell.colSpan = 6;
    cell.append(box);
    row.append(cell);
    const i = shown.indexOf(one);
    if (i >= 0) list.children[i].after(row);
  }

  // 年表の印の読み方と、これから着く探査機
  private explain(): void {
    const key = (icon: SVGElement | null, words: string, name = '') => {
      const node = make('span', '', name);
      node.append(...(icon ? [icon] : []), words);
      return node;
    };
    document.getElementById('craft-time-keys')!.replaceChildren(
      key(wayIcon('pass'), '通過'), key(wayIcon('orbit'), '周回'), key(markIcon('land'), MARKS.land.name), key(markIcon('hit'), MARKS.hit.name), key(markIcon('air'), MARKS.air.name), key(markIcon('lost'), '着陸の失敗(ほかの失敗も、この色)'),
      key(null, '▶ いまも続いている'), key(null, '点線の丸は、これから着く物'),
    );
    document.getElementById('craft-coming')!.replaceChildren(...COMING.map(({ name, by, at, left, due, note, src }) => {
      const item = make('li');
      item.append(make('b', name), `(${by})。${dateText(left)}に出発し、${dateText(due)}に${BODIES[at].name}に着く予定。${note}`, make('small', '出典: '));
      item.lastElementChild!.append(...linked(src.map(sourceOf)));
      return item;
    }));
  }
}
