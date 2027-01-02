import { PerspectiveCamera } from 'three';
import { LATE_CARDS } from '../cards';
import { FEATURES } from '../features';
import type { Feature } from '../features';
import { setFov } from '../rail';
import { ALL } from '../sky/almanac';
import { BODIES, PLANETS, homeOf } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { Path } from '../sky/geodesy';
import type { Charted, Spot, Views } from '../world/charted';
import type { Pose } from '../world/surface';
import { make } from './figure';
import { reframe } from './framing';
import type { Ruler } from './ruler';
import './trail.css';

// ============================================================
// 惑星の見どころをめぐる道具(FR-86)。一覧から選ぶか、順にたどると、その上へ飛んで、見る所と測り方を案内する
//  - 天体ごとの一覧のほかに、衝突や火山など、同じ種類の所を、天体をまたいで比べる一覧がある
//  - 中身は features.ts にある。飛ぶ・測る・降りるのは、main.ts が受け持つ
// ============================================================

// この画面の外で行うこと
export interface Pilot {
  readonly ruler: Ruler;
  readonly views: Readonly<Views>;
  flip(view: keyof Views): void;
  seen(): Charted | null;    // 見下ろしている天体。地表にいるときや、移動の途中と、天体から離れた所では null
  near(): BodyKind;          // いちばん近い天体
  bound(): string | null;    // 自動操縦の行き先
  noon(kind: BodyKind): Spot; // 太陽が真上に来ている所
  fly(name: string, spot: Spot, wide: number, aim?: (pose: Pose) => void): void; // その地点の上へ飛ぶ。wide は、画面に入れる幅(km)。aim は、決まった位置と向きを直す
  visit(kind: BodyKind, run: () => void): void;      // 天体へ行く。run は、着いたらすること
  land(id: string): void;
}

interface Stop extends Feature {
  readonly kind: BodyKind;
  readonly card: string; // 解説カードを引く名前
}
// 景色に出す、番号のついた印
interface Post {
  readonly name: string;
  readonly no: number;
  readonly spot: Spot;
  pick(): void;
}

const STOPS: readonly Stop[] = ALL.flatMap((kind) => (FEATURES[kind] ?? []).map((one) => ({ ...one, kind, card: `trail:${one.id}` })));
const SORTS = ['衝突', '火山', '地殻変動', '水', '風', '氷', '大気', '輪', '諸説あり']; // 天体をまたいで比べる種類
const GIANTS = PLANETS.slice(4); // 固い地面がなく、断面の出ない惑星
const KEY = 'cosmoliner-trail'; // 見た所の名前を、ブラウザに残す
const WHOLE = 2; // 半径のこの倍より広く写す所は、天体の全体や輪を見るので、印を付けない
const FAR = 5.5; // 線に合わせて離れてよい、地面からの距離(半径の倍数)。もっと離れると、地図の道具がしまわれる
const NARROW = 30; // 線を入れる所の、幅と高さの下限(px)。これより狭ければ、線に合わせて動かない
const sortsOf = ({ by }: Feature) => by.split('・');

for (const { card, name, latin, figures, text, note, sources, ground } of STOPS) {
  LATE_CARDS[card] = { title: name, figures: [...figures, ...(latin ? [['正式な名前', latin] as const] : [])], text, note, sources, ground };
}

export class Trail {
  private readonly root = make('section', '', 'hidden');
  private readonly count = make('small');
  private readonly title = make('b');
  private readonly tags = make('span', '', 'trail-tags');
  private readonly say = make('p');
  private readonly kinds = make('div', '', 'trail-kinds');
  private readonly list = make('div', '', 'trail-list');
  private readonly turn = this.button('', () => (this.now ? this.leave() : this.show(this.sort ? null : SORTS[0])));
  private readonly swap = this.button('', () => this.pilot.seen()?.setLayer(this.other));
  private readonly line = this.button('', () => this.measure());
  private readonly land = this.button('ここへ降りる', () => this.pilot.land(this.now!.ground!));
  private readonly back = this.button('前へ', () => this.go(this.before!));
  private readonly main = this.button('', () => this.ahead(), 'trail-main');

  private open = false;
  private body: BodyKind = 'mercury';   // 一覧を出す天体
  private sort: string | null = null;   // 天体をまたいで比べている種類。天体ごとの一覧では null
  private now: Stop | null = null;      // いま見ているか、向かっている所
  private shown = '';                   // 書いてある中身
  private fit: 'off' | 'wait' | 'on' = 'off'; // 測る間は、線の全体が見える所へ動く。線を引いてから、断面図が出るまで待つ
  private readonly done: Set<string>;   // 見た所

  posts: readonly Post[] | null = null; // 景色に出す印。道具を出していなければ null

  constructor(private readonly pilot: Pilot) {
    this.done = new Set(kept());
    this.root.id = 'trail';
    this.root.setAttribute('aria-label', '見どころ');
    this.say.setAttribute('aria-live', 'polite');
    const head = make('div', '', 'trail-head');
    head.append(this.count, this.title, this.tags);
    const tools = make('div', '', 'trail-tools');
    const close = this.button('×', () => this.close(), 'trail-close');
    close.title = close.ariaLabel = '見どころを閉じる';
    tools.append(this.turn, close);
    const acts = make('div', '', 'trail-acts');
    acts.append(this.swap, this.line, this.land, this.back, this.main);
    this.root.append(head, tools, this.say, this.kinds, this.list, acts);
    document.getElementById('map')!.before(this.root);
    const below = new ResizeObserver(() => document.body.style.setProperty('--trail', `${this.root.getBoundingClientRect().bottom}px`)); // 狭い窓では、解説を、この下に出す
    for (const one of [this.root, this.root.parentElement!]) below.observe(one); // 画面の向きが変わると、帯の大きさは同じでも、場所が変わる
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || !this.posts || !document.getElementById('chart')!.inert) return;
      if (!(e.target as Element).closest?.('button, input, textarea, select, a, summary, [tabindex]')) this.ahead();
    });
  }

  private button(words: string, run: () => void, name = ''): HTMLButtonElement {
    const button = make('button', words, name);
    button.addEventListener('click', () => { button.blur(); run(); });
    return button;
  }

  // いま見ているか、向かっている所
  get stop(): Feature | null {
    return this.posts && this.now;
  }

  // その解説カードの名前
  get place(): string | null {
    return this.posts && (this.now?.card ?? null);
  }

  // to は、天体か、見どころの id。どちらでもなければ、いまいる天体。fly でなければ、飛ばずに、to の案内だけを出す
  start(to: string | null, fly: boolean): void {
    const stop = STOPS.find(({ id }) => id === to) ?? null;
    const kind = stop?.kind ?? ALL.find((one) => one === to) ?? this.pilot.near();
    this.open = true;
    this.body = FEATURES[kind] ? kind : homeOf(kind);
    this.sort = null;
    this.now = fly ? null : stop;
    if (stop && fly) this.go(stop);
    else if (fly && this.pilot.seen()?.kind !== kind) this.pilot.visit(kind, () => {});
  }

  close(): void {
    this.leave();
    this.open = false;
    this.update();
  }

  // 毎コマ呼ぶ。いる所と、していることに合わせて、出す物を替える
  update(): void {
    const { pilot } = this;
    const chart = this.open ? pilot.seen() : null;
    if (chart) {
      const to = pilot.bound();
      // ほかの所へ向かったら、一覧に戻す
      if (this.now && (to === null ? this.now.kind !== chart.kind : to !== this.now.name && to !== BODIES[this.now.kind].name)) this.now = null;
      if (!this.now && FEATURES[chart.kind]) this.body = chart.kind;
    }
    const key = chart ? [this.body, this.sort, this.now?.id, chart.kind, chart.layer, this.lined, this.done.size].join() : '';
    if (key === this.shown) return this.settle(chart);
    this.shown = key;
    this.root.classList.toggle('hidden', !chart);
    document.body.classList.toggle('trailing', !!chart);
    document.body.classList.toggle('listing', !!chart && !this.now);
    this.posts = chart && this.route.flatMap((stop, i) => (stop.kind !== chart.kind || stop.shade || stop.at[2] > WHOLE * BODIES[stop.kind].mean ? []
      : [{ name: stop.name, no: i + 1, spot: { lat: stop.at[0], lon: stop.at[1] }, pick: () => this.go(stop) }]));
    if (chart) this.paint(chart);
  }

  // 順にたどる並び
  private get route(): readonly Stop[] {
    return STOPS.filter((stop) => (this.sort ? sortsOf(stop).includes(this.sort) : stop.kind === this.body));
  }

  // 次へ進む先。天体の最後からは、次の天体へ続く。種類ごとの一覧では、最後で終わる
  private get after(): Stop | null {
    const { route, now } = this;
    if (!now) return route.find(({ id }) => !this.done.has(id)) ?? route[0];
    return (this.sort ? route : STOPS)[(this.sort ? route : STOPS).indexOf(now) + 1] ?? null;
  }

  private get before(): Stop | null {
    const among = this.sort ? this.route : STOPS;
    return among[among.indexOf(this.now!) - 1] ?? null;
  }

  // 見どころの線を引いているか。リンクで開いた線も、同じ線なら数える
  private get lined(): boolean {
    const [line, own] = [this.pilot.ruler.line, this.now?.line];
    return !!line && !!own && line.flatMap(({ lat, lon }) => [lat, lon]).every((value, i) => Math.abs(value - own[i]) < 1e-3);
  }

  // 見くらべる地図
  private get other() {
    const { maps } = this.now!;
    return maps[(maps.indexOf(this.pilot.seen()!.layer) + 1) % maps.length];
  }

  private ahead(): void {
    if (this.after) this.go(this.after);
    else this.leave();
  }

  private leave(): void {
    if (this.lined) this.pilot.ruler.close();
    this.now = null;
    this.fit = 'off';
  }

  // 天体ごとの一覧か、種類ごとの一覧を出す
  private show(sort: string | null): void {
    this.leave();
    this.sort = sort;
  }

  // その上へ飛ぶ。ほかの天体にあれば、まず、その天体へ行く
  private go(stop: Stop): void {
    const { pilot } = this;
    this.now = stop;
    if (!this.sort) this.body = stop.kind;
    this.fit = 'off';
    pilot.ruler.close();
    const chart = pilot.seen();
    if (chart?.kind !== stop.kind) return pilot.visit(stop.kind, () => { if (this.open && this.now === stop) this.go(stop); });
    for (const view of ['spin', 'year'] as const) if (pilot.views[view]) pilot.flip(view);
    if (pilot.views.plain === !!stop.shade) pilot.flip('plain'); // 影を見る所のほかは、夜の側も照らす
    chart.setLayer(stop.maps[0]);
    this.hover(stop);
    this.done.add(stop.id);
    try {
      localStorage.setItem(KEY, JSON.stringify([...this.done]));
    } catch { /* 残せないブラウザ */ }
  }

  // その所を見下ろす位置へ飛ぶ
  private hover({ kind, name, at: [lat, lon, wide], shade }: Stop): void {
    const noon = this.pilot.noon(kind);
    this.pilot.fly(name, shade ? { lat: noon.lat > 0 ? -lat : lat, lon: ((noon.lon + lon + 540) % 360) - 180 } : { lat, lon }, wide);
  }

  // 見どころの線を引いて測る。引いてあれば、しまう
  private measure(): void {
    const { pilot: { ruler }, lined, now } = this;
    ruler.close();
    this.fit = lined ? 'on' : 'wait';
    if (lined) return;
    const [latA, lonA, latB, lonB] = now!.line!;
    ruler.show(now!.kind, [{ lat: latA, lon: lonA }, { lat: latB, lon: lonB }]);
  }

  // 断面図が出たら、線の全体が見える所へ動く。線をしまったら、もとの所へ戻る
  private settle(chart: Charted | null): void {
    if (!chart || !this.now || this.fit === 'off') return;
    if (!this.pilot.ruler.active) {
      this.fit = 'off';
      this.hover(this.now);
    } else if (this.fit === 'wait' && this.lined && document.querySelector(chart.layers.includes('height') ? '#ruler.cut' : '.measuring')) {
      this.fit = 'on';
      this.frame(chart);
    }
  }

  // 測る線の全体が、帯や断面の欄に隠れずに見える所まで離れて、線の真ん中を、空いている所の真ん中に写す
  private frame(chart: Charted): void {
    const { name, kind, line, at: [, , span] } = this.now!;
    const [latA, lonA, latB, lonB] = line!;
    const path = new Path(kind, { lat: latA, lon: lonA }, { lat: latB, lon: lonB });
    const spots = Array.from({ length: 9 }, (_, i) => path.at(i / 8));
    const [wide, high] = [window.innerWidth, window.innerHeight];
    const [strip, ruler, card, map, floor] = ['trail', 'ruler', 'card', 'map', 'console'].map((id) => document.getElementById(id)!.getBoundingClientRect());
    const side = card.width && card.right;
    // 線を入れられる所は、解説と地図の間か、どの欄よりも下。帯と断面の欄が横に並ぶ画面では、その左。縁から、印と文字の分をあける
    const rooms = (ruler.top < strip.bottom ? [[side, strip.bottom, ruler.left, floor.top]] : [
      [side, strip.bottom, map.width ? map.left : wide, ruler.top],
      [0, Math.max(strip.bottom, card.bottom, map.bottom), wide, ruler.top],
    ]).map(([left, top, right, bottom]) => ({ x: (left + right) / 2, y: (top + bottom) / 2 + 8, w: right - left - 60, h: bottom - top - 40 })).filter(({ w, h }) => Math.min(w, h) > NARROW);
    if (!rooms.length) return;
    const eye = new PerspectiveCamera(62, wide / high);
    setFov(eye, 62);
    this.pilot.fly(name, path.at(0.5), span, (pose) => reframe(pose, rooms, {
      eye,
      wide,
      high,
      count: spots.length,
      most: (FAR * BODIES[kind].mean) / chart.unit,
      find: (i, from, out) => chart.find(spots[i], from, out),
    }));
  }

  private paint(chart: Charted): void {
    const { now, sort, route } = this;
    this.root.classList.toggle('at', !!now);
    const where = BODIES[this.body].name;
    const seen = route.filter(({ id }) => this.done.has(id)).length;
    this.count.textContent = now ? `${route.indexOf(now) + 1}/${route.length}` : seen ? `見た所 ${seen}/${route.length}` : `${route.length}か所`;
    this.title.textContent = now ? `${sort ? `${BODIES[now.kind].name} ` : ''}${now.name}` : sort ? `種類で比べる: ${sort}` : `${where}の見どころ`;
    this.tags.replaceChildren(...(now ? sortsOf(now) : []).map((name) => {
      const tag = this.button(name, () => this.show(name));
      tag.disabled = !SORTS.includes(name);
      tag.title = tag.disabled ? '' : `${name}を、ほかの天体と比べる`;
      return tag;
    }));
    this.turn.textContent = now ? '一覧' : sort ? `${where}の一覧` : '種類で比べる';
    this.say.textContent = now ? now.kind !== chart.kind ? `${BODIES[now.kind].name}へ向かっています。` : this.lined ? now.ask! : now.look
      : sort ? '同じ種類の所を、天体をまたいで見くらべます。' : '番号の印か、名前を押すと、その上へ飛んで、見る所と、測り方を案内します。';
    this.kinds.replaceChildren(...(now || !sort ? [] : SORTS).map((name) => {
      const button = this.button(name, () => this.show(name));
      button.setAttribute('aria-pressed', String(name === sort));
      return button;
    }));
    this.list.replaceChildren(...(now ? [] : route).map((stop, i) => {
      const button = this.button('', () => this.go(stop));
      button.append(make('i', String(i + 1)), make('span', stop.name), make('small', sort ? BODIES[stop.kind].name : stop.by));
      button.classList.toggle('done', this.done.has(stop.id));
      return button;
    }));
    const here = now?.kind === chart.kind;
    this.swap.hidden = !here || now.maps.length < 2;
    if (!this.swap.hidden) this.swap.textContent = `${chart.nameOf(this.other)}${this.other === 'strong' ? 'して' : 'で'}見る`;
    this.line.hidden = !here || !now.line;
    this.line.textContent = this.lined ? '測るのをやめる' : GIANTS.includes(now?.kind as never) ? '長さを測る' : '断面で測る';
    this.land.hidden = !here || !now.ground;
    this.back.hidden = !now || !this.before;
    const { after } = this;
    this.main.textContent = after ? `${now ? '次へ' : '順にめぐる'}: ${(now ? after.kind !== now.kind : sort) ? `${BODIES[after.kind].name} ` : ''}${after.name}` : '一覧へ戻る';
  }
}

// 前に見た所
function kept(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? STOPS.map(({ id }) => id).filter((id) => ids.includes(id)) : [];
  } catch {
    return [];
  }
}
