import type { Clock } from '../sky/almanac';
import { LIGHT_AU, distanceText, lightText } from '../sky/almanac';
import { AU_KM, BODIES, homeOf } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { LEAST, instantOf, localOf } from '../sky/nights';
import { compass } from '../sky/geodesy';
import { DAY, GLARE, Ground, MINUTE, PLACES, SEEN, apartOf, apparent, brightOf, isInner, isSeen, leadOf, lifted, litOf, meetingsOf, openOf, sizeOf } from '../sky/seen';
import type { Seen, SkyEvent } from '../sky/seen';
import { MEANINGS, around, daysCsv, happeningText, happeningsCsv, isVague, retroOf } from '../sky/seentables';
import type { Retro } from '../sky/seentables';
import { equatorialText, loadSky, magnitudeText } from '../sky/stars';
import { dayText } from './daywords';
import { COLORS, draw, linked, make } from './figure';
import { saveCsv } from './save';
import { poseOf } from './skyball';
import { DiscView, arcText } from './skydisc';
import { NightView } from './skynight';
import { brightSide, dateAt, litPath, monthDay, timeAt, zoneText } from './skyparts';
import type { Scene } from './skyparts';
import { PathView } from './skypath';
import { number } from './words';
import './sky.css';

// ============================================================
// 太陽系の地図の「惑星」のうち、地球から見た惑星と月(FR-88)。星座の中での動き(skypath.ts)、望遠鏡で見た形と大きさ(skydisc.ts)、
// 見える時刻(skynight.ts)と、衝・留・最大離角などの日時を出す。計算は sky/seen.ts と sky/nights.ts。初めて開くときに読み込む(chart.ts)
// ============================================================

export type View = 'path' | 'disc' | 'night';
const KEY = 'cosmoliner-place';
const NASA = 'https://science.nasa.gov';
// 出典。図と天体ごとに、説明と値に使った物だけを出す
type Source = readonly [name: string, url: string];
const SKY: Source = ['NASA「夜空の見方」', `${NASA}/skywatching/faq/`];
const PARADE: Source = ['NASA「惑星の並び」', `${NASA}/solar-system/skywatching/planetary-alignments-and-planet-parades/`];
const LOOP: Source = ['逆行のしくみ(arXiv:1605.01339)', 'https://arxiv.org/pdf/1605.01339'];
const ASPECT: Source = ['太陽との並び方と会合周期(arXiv:1301.2119)', 'https://arxiv.org/pdf/1301.2119'];
const STAFF: Source = ['手作りの道具で測った火星の逆行(arXiv:1610.05750)', 'https://arxiv.org/pdf/1610.05750'];
const GALILEO: Source = ['ガリレオの見た金星の満ち欠け(arXiv:physics/0606255)', 'https://arxiv.org/pdf/physics/0606255'];
const LIGHT: Source = ['明るさの式(arXiv:1808.01973)', 'https://arxiv.org/pdf/1808.01973'];
function sourcesOf(view: View, kind: Seen): Source[] {
  if (view === 'night') return [SKY, PARADE];
  if (kind === 'moon') return [SKY];
  if (view === 'path') return kind === 'mars' ? [LOOP, ASPECT, STAFF] : [LOOP, ASPECT];
  return kind === 'venus' ? [GALILEO, LIGHT] : kind === 'mercury' ? [ASPECT, LIGHT] : [LIGHT];
}
const OFFICIAL = ['国立天文台「惑星現象」', 'https://eco.mtk.nao.ac.jp/koyomi/faq/phenomena.html'] as const;

// いつごろの空にあるか。太陽から15°離れるごとに、日の入りから沈むまで(日の出の前に昇ってから)が、およそ1時間長くなる。分け方は chart.ts と同じ
function partOf(kind: Seen, date: number): string {
  const [east, apart] = [leadOf(kind, date) > 0, apartOf(kind, date)];
  return apart < GLARE ? '見えない' : apart > 150 ? '一晩中' : apart < 50 ? (east ? '夕方' : '明け方') : east ? '夜の前半' : '夜の後半';
}
const dayOfYear = (date: number, year: string): string => (dayText(date).startsWith(year) ? dayText(date).replace(year, '') : dayText(date));

export class SkyChart {
  private readonly scene: Scene;
  private readonly views: Partial<{ path: PathView; disc: DiscView; night: NightView }> = {};
  private readonly faces = new Map<Seen, { button: HTMLButtonElement; icon: SVGElement; small: HTMLElement }>();
  private readonly places = document.getElementById('seen-place') as HTMLSelectElement;
  private readonly main = make('div', '', 'chart-view');
  private readonly go = make('button', '', 'go');
  private readonly facts = make('dl', '', 'seen-facts');
  private readonly note = make('div', '', 'chart-text');
  private readonly nightHead = make('h3');
  private readonly nightTable = make('table', '', 'seen-tonight');
  private readonly list = make('ol', '', 'seen-events');
  private readonly listHead = make('h3');
  private readonly scopes = [make('button'), make('button', 'すべて')];
  private readonly sources = make('p', '', 'chart-sources');
  private readonly days = make('button', '', 'plain');
  private view: View = 'path';
  private all = false; // 節目を、全部の天体について並べるか
  private here: BodyKind | null = null;
  private listed = ''; // 一覧に書いてある節目
  private retro: { kind: Seen; from: number; until: number; found: Retro | null } | null = null;

  // pick は、天体を選んだとき。visit は、そこへ行くとき。jump は、日時を選んだとき
  constructor(private readonly box: HTMLElement, clock: Clock, private readonly pick: (kind: BodyKind) => void, private readonly visit: (kind: BodyKind) => void, jump: (date: number) => void) {
    this.scene = { clock, kind: 'mars', place: this.remembered(), sky: null, jump };
    loadSky().then((sky) => { this.scene.sky = sky; this.show(this.scene.kind, this.here); }, () => {}); // 読めなければ、星のない図になる
    for (const place of PLACES) this.places.append(Object.assign(make('option', zoneText(place) === '日本時間' ? `${place.name}(日本時間)` : `${place.name}の時刻`), { value: place.id }));
    this.places.value = this.scene.place.id;
    this.places.addEventListener('change', () => {
      this.scene.place = PLACES.find(({ id }) => id === this.places.value)!;
      try {
        localStorage.setItem(KEY, this.places.value);
      } catch { /* 覚えられなくても、使える */ }
      this.show(this.scene.kind, this.here);
      jump(clock.date); // 日付と時刻の欄も、書き直す
    });
    this.build();
  }

  // 前に選んだ場所。なければ、使っている機械の時刻の決まりと同じ場所。それもなければ東京
  private remembered() {
    let id: string | null = null;
    try {
      id = localStorage.getItem(KEY);
    } catch { /* 読めなければ、選び直す */ }
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    return PLACES.find((place) => place.id === id) ?? (timeZone === 'Asia/Tokyo' ? undefined : PLACES.find(({ zone }) => zone === timeZone)) ?? PLACES.find((place) => place.id === 'tokyo')!;
  }

  private build(): void {
    const { box, scene } = this;
    const row = make('div', '', 'chart-all');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', '見る天体');
    for (const kind of SEEN) {
      const button = make('button');
      const svg = draw('svg', { viewBox: '-21 -21 42 42', 'aria-hidden': 'true' }, button);
      const icon = draw('g', {}, svg);
      const small = make('small');
      button.append(make('span', BODIES[kind].name), small);
      button.addEventListener('click', () => this.pick(kind));
      row.append(button);
      this.faces.set(kind, { button, icon, small });
    }
    const side = make('div', '', 'chart-side');
    this.go.addEventListener('click', () => this.visit(scene.kind));
    const head = make('div', '', 'seen-tools');
    const choice = make('div', '', 'choice');
    choice.setAttribute('role', 'group');
    choice.setAttribute('aria-label', '節目を並べる天体');
    choice.append(...this.scopes);
    this.scopes.forEach((button, i) => button.addEventListener('click', () => { this.all = i === 1; this.events(); }));
    head.append(this.listHead, choice);
    const words = make('details');
    const meanings = make('dl', '', 'seen-words');
    for (const [name, meaning] of MEANINGS) meanings.append(make('dt', name), make('dd', meaning));
    words.append(make('summary', '言葉の意味'), meanings);
    const year = make('button', 'この年の節目を保存 (CSV)', 'plain');
    const yearOf = () => Number(dateAt(scene.place, scene.clock.date).split('/')[0]);
    year.addEventListener('click', () => saveCsv(`cosmoliner-events-${yearOf()}-${scene.place.id}.csv`, happeningsCsv(yearOf(), scene.place)));
    this.days.addEventListener('click', () => saveCsv(`cosmoliner-${scene.kind}-${yearOf()}-${scene.place.id}.csv`, daysCsv(scene.kind, yearOf(), scene.place, scene.sky)));
    const share = make('button', 'この図のリンクをコピー', 'plain');
    share.addEventListener('click', () => {
      const link = `${location.href.replace(/#.*$/, '')}#seen=${this.key}`;
      const done = () => {
        share.textContent = 'コピーしました';
        window.setTimeout(() => { share.textContent = 'この図のリンクをコピー'; }, 2500);
      };
      const ask = () => window.prompt('この図を開くリンク', link);
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(done, ask);
      else ask();
    });
    side.append(this.go, this.facts, this.nightHead, this.nightTable, this.note, head, this.list, words, year, this.days, share, this.sources);
    const body = make('div', '', 'chart-body');
    body.append(this.main, side);
    box.append(row, body, make('p', '位置は、NASA/JPL の天体暦 DE421 に合わせた軌道から計算しています(1950〜2050年)。光が届くまでの時間と、地球の動きによるずれも入れてあります。節目の決め方は、国立天文台の暦と同じです。日時のずれは、合・衝・留などが、火星で約2時間、ほかの惑星で約0.8時間まで、月の満ち欠けが約10分まで、惑星が並ぶ時と輪が真横になる時が約3時間までです。出入りの時刻は、平らな地平線での値で、ずれは約1分までです。「最も明るいころ」は、明るさの山がなだらかなので、暦の最大光度の日とは数日違います。', 'chart-foot'));
  }

  // ---- 外とのつなぎ --------------------------------------------------------------
  local(date: number): number {
    return localOf(this.scene.place.zone, date);
  }
  instant(local: number): number {
    return instantOf(this.scene.place.zone, local);
  }

  private get key(): string {
    const { kind, clock: { date }, place } = this.scene;
    return [kind, this.view, new Date(date).toISOString().slice(0, 16).replace(/[T:]/g, (c) => (c === 'T' ? '-' : '')), place.id].join(',');
  }

  // リンクの「天体,図,日時(世界時),場所」に従う。図は、chart.ts が見る。戻り値は、天体
  private follow(key: string): Seen | null {
    const [kind, , stamp = '', id] = key.split(',');
    const [, day, hour = '12', minute = '00'] = /^(\d{4}-\d\d-\d\d)(?:-(\d\d)(\d\d))?$/.exec(stamp) ?? [];
    const date = Date.parse(`${day}T${hour}:${minute}Z`);
    const place = PLACES.find((one) => one.id === id);
    if (place) this.scene.place = place;
    this.places.value = this.scene.place.id;
    if (Number.isFinite(date)) this.scene.clock.set(date);
    return isSeen(kind) ? kind : null;
  }

  // chosen を選んだ。地球は見られないので、月にする。衛星なら、回っている惑星。link は、リンクで開いたとき
  show(chosen: BodyKind, here: BodyKind | null, view: View = this.view, link = ''): void {
    const aim = link && this.follow(link);
    if (aim) return this.pick(aim);
    const home = homeOf(chosen);
    const kind: Seen = home === 'earth' ? 'moon' : home;
    const { scene, box } = this;
    scene.kind = kind;
    this.here = here;
    this.view = view;
    box.dataset.view = view;
    for (const [other, { button }] of this.faces) button.setAttribute('aria-pressed', String(other === kind));
    this.go.textContent = kind === here ? `${BODIES[kind].name}にいます` : `${BODIES[kind].name}へ行く`;
    this.go.disabled = kind === here;
    this.scopes[0].textContent = BODIES[kind].name;
    this.sources.replaceChildren('出典: ', ...linked(sourcesOf(view, kind)), '。正式な日時は、', ...linked([OFFICIAL]), 'で確かめてください。');
    const fail = (words: string) => { this.note.replaceChildren(make('p', words)); };
    if (view === 'path') this.views.path ??= this.add(new PathView(scene));
    if (view === 'disc') this.views.disc ??= this.add(new DiscView(scene, fail));
    if (view === 'night') this.views.night ??= this.add(new NightView(scene));
    for (const [name, one] of Object.entries(this.views)) one.box.classList.toggle('hidden', name !== view);
    this.views[view]!.build();
    this.write();
  }
  private add<T extends PathView | DiscView | NightView>(view: T): T {
    this.main.append(view.box);
    return view;
  }

  // 時計の日時に合わせる。listing なら、文字も書き直す
  place(listing: boolean): void {
    const view = this.views[this.view];
    if (!view) return;
    view.place(listing);
    if (listing) this.write();
  }

  // ---- 文字の所 ----------------------------------------------------------------
  private write(): void {
    const { kind, clock: { date }, place } = this.scene;
    for (const [other, face] of this.faces) this.face(other, date, face);
    this.days.textContent = `${BODIES[kind].name}の毎日の値を保存 (CSV)`;
    this.listHead.textContent = `節目(${zoneText(place)})`;
    this.events();
    const numbers = this.view === 'night' ? [] : this.numbers(date);
    this.facts.replaceChildren(...numbers.map(([title, value]) => {
      const row = make('div');
      row.append(make('dt', title), make('dd', value));
      return row;
    }));
    for (const node of [this.nightHead, this.nightTable]) node.classList.toggle('hidden', this.view !== 'night');
    if (this.view === 'night') this.tonight(date);
    this.note.replaceChildren(...this.story(date).map((words) => make('p', words)));
  }

  // 一覧の、天体の姿。満ち欠けと、土星の輪の傾き
  private face(kind: Seen, date: number, { icon, small }: { icon: SVGElement; small: HTMLElement }): void {
    const r = kind === 'saturn' ? 9 : 13;
    icon.replaceChildren();
    const ring = (front: boolean) => {
      const thin = Math.max(0.6, Math.abs(Math.sin((openOf(date) * Math.PI) / 180)) * 18);
      draw('path', { d: `M-18 0A18 ${thin.toFixed(1)} 0 0 ${front === openOf(date) > 0 ? 0 : 1} 18 0`, fill: 'none', stroke: '#cdb877', 'stroke-width': 3.2 }, icon);
    };
    if (kind === 'saturn') ring(false);
    draw('circle', { r, fill: '#1b2540', stroke: '#4a5b80', 'stroke-width': 0.8 }, icon);
    draw('path', { d: litPath(litOf(kind, date), r), fill: COLORS[kind], transform: `rotate(${brightSide(kind, date).toFixed(0)})` }, icon);
    if (kind === 'saturn') ring(true);
    const part = make('b', partOf(kind, date).replace('夜の', '夜の\u200b')); // せまい画面では「夜の」の後で折り返す
    small.replaceChildren(make('b', kind === 'moon' ? `${number(100 * litOf(kind, date))}%` : magnitudeText(brightOf(kind, date))), ' ', part);
  }

  private numbers(date: number): [title: string, value: string][] {
    const { kind, sky } = this.scene;
    const { far, way } = apparent(kind, date);
    const size = sizeOf(kind, far);
    const lead = leadOf(kind, date);
    const rows: [string, string][] = [
      ['見かけの直径', arcText(size)],
      ['光っている部分', `${number(100 * litOf(kind, date))}%`],
      ...(kind === 'moon' ? [] : [['明るさ', magnitudeText(brightOf(kind, date))] as [string, string]]),
      ['地球からの距離', `${kind === 'moon' ? '' : `${number(far, far < 10 ? 3 : 2)}天文単位 = `}${distanceText(far * AU_KM)}`],
      ['光が届く時間', lightText(far * LIGHT_AU)],
      ['太陽から', `${lead > 0 ? '東' : '西'}へ ${number(apartOf(kind, date), 1)}° (${partOf(kind, date)})`],
    ];
    if (this.view === 'path') {
      rows.unshift(['星座', sky ? sky.at(way).name : '─'], ['赤経・赤緯(J2000)', equatorialText(way)]);
    } else {
      const { lat, lon } = poseOf(kind, date);
      if (kind !== 'venus') rows.push(['円盤の真ん中', `${lat < 0 ? '南緯' : '北緯'} ${number(Math.abs(lat))}°、${lon < 0 ? '西経' : '東経'} ${number(Math.abs(lon))}°`]);
      if (kind === 'saturn') rows.push(['輪の傾き', `${number(Math.abs(openOf(date)), 1)}° (${openOf(date) > 0 ? '北' : '南'}の面が見える)`]);
      if (kind === 'moon') {
        const born = meetingsOf('moon', 0, date - 31 * DAY, date).at(-1);
        if (born) rows.unshift(['月齢', number((date - born) / DAY, 1)]);
      }
    }
    return rows;
  }

  // その夜の、全部の天体の見える時間
  private tonight(date: number): void {
    const { place, kind } = this.scene;
    const { noon, sun, watches } = this.views.night!.tonight(date);
    const ground = new Ground(place, noon);
    const at = (time: number | null) => (time === null ? '─' : timeAt(place, time + MINUTE / 2));
    this.nightHead.textContent = `${monthDay(place, noon)}の夜に、${place.name}で見える時間(日の入り ${at(sun.set)}、日の出 ${at(sun.rise)})`;
    const head = make('tr');
    head.append(...['天体', '見える時間', '見やすい時'].map((words) => make('th', words)));
    const top = make('thead');
    top.append(head);
    const body = make('tbody');
    body.append(...watches.map(({ kind: one, spans, best }) => {
      const spot = best !== null && ground.see(one, best);
      const row = make('tr', '', one === kind ? 'chosen' : '');
      const name = make('th');
      name.append(make('button', BODIES[one].name));
      row.append(name, make('td', spans.length ? spans.map(([from, to]) => `${at(from)}〜${at(to)}`).join('、') : '見えない', spans.length ? '' : 'none'), make('td', spot ? `${at(best)} ${compass(spot.turn)}、${number(lifted(spot.high))}°` : '─'));
      row.addEventListener('click', () => this.pick(one));
      return row;
    }));
    this.nightTable.replaceChildren(top, body);
  }

  // 節目の一覧。選ぶと、その日時へ移る
  private events(): void {
    const { scene: { kind, clock: { date }, place, jump }, all } = this;
    this.scopes.forEach((button, i) => button.setAttribute('aria-pressed', String(all === (i === 1))));
    const found: SkyEvent[] = all ? around(SEEN, date, 2, 12, 400) : around([kind], date + 60000, 2, 7, 900);
    const key = `${place.id} ${all} ${found.map((event) => `${event.kind}${event.date}`).join()} ${found.findIndex((event) => event.date > date)}`;
    if (key === this.listed) return;
    this.listed = key;
    this.list.replaceChildren(...found.map((event) => {
      const item = make('li', '', event.date <= date ? 'past' : '');
      const button = make('button');
      button.append(make('time', isVague(event.name) ? `${dateAt(place, event.date)} ごろ` : `${dateAt(place, event.date)} ${timeAt(place, event.date)}`), make('span', `${all ? `${BODIES[event.kind].name} ` : ''}${happeningText(event, place)}`));
      button.addEventListener('click', () => { if (event.kind !== this.scene.kind) this.pick(event.kind); jump(event.date); });
      item.append(button);
      return item;
    }));
  }

  // ---- 説明 --------------------------------------------------------------------
  private story(date: number): string[] {
    const { kind } = this.scene;
    return this.view === 'path' ? this.moving(date) : this.view === 'disc' ? this.shape() : this.hours(kind);
  }

  private moving(date: number): string[] {
    const { kind, place } = this.scene;
    const { name } = BODIES[kind];
    if (kind === 'moon') {
      return ['月は、星空の中を、毎日およそ12〜13°ずつ東へ動きます。そのため、月の出は、毎日およそ50分ずつ遅くなります。約27日で星空を1周し、太陽に追いついて同じ形に戻るには、約29.5日かかります。'];
    }
    if (this.retro?.kind !== kind || date < this.retro.from || date > this.retro.until) {
      const found = retroOf(kind, date);
      this.retro = { kind, from: found && date >= found.from ? found.from : date, until: found ? (date >= found.from ? found.to : found.from) : date + DAY, found };
    }
    const { found } = this.retro;
    const year = `${dateAt(place, date).split('/')[0]}年`;
    const write = (at: number) => dayOfYear(localOf(place.zone, at), year);
    const when = found ? `${write(found.from)}〜${write(found.to)}の${number((found.to - found.from) / DAY)}日間で、幅は${number(found.wide, 1)}°` : '';
    const now = !found ? '' : date >= found.from ? `いまは、西へ動いています(逆行。${when})。` : `いまは、東へ動いています(順行)。次の逆行は、${when}です。`;
    const middle = found?.middle ? `真ん中のころの${write(found.middle)}が、${isInner(kind) ? '内合' : '衝'}です。` : '';
    const why = isInner(kind)
      ? `逆へ動いて見えるのは、内側を速く回る${name}が、地球を追い越すときです。${middle}太陽と同じ方向なので、そのころは見えません。`
      : `逆へ動いて見えるのは、内側を速く回る地球が、外側の${name}を追い越すときです。${middle}このころ、地球にいちばん近づき、明るく見えます。`;
    return [now + why, '逆行の幅は、外側の惑星では遠いほど小さく、火星で10〜20°、木星で10°、土星で7°、天王星で4°、海王星で3°ほどです。軌道の面が少しずつ傾いているので、道は、輪になったり、折り返したりします。'];
  }

  private shape(): string[] {
    const { kind } = this.scene;
    return {
      moon: ['月は、太陽の光が当たった所だけが光って見えます。地球のまわりを回るにつれて、光る所の見え方が変わるのが、満ち欠けです。', '地球までの距離が、約35.7万〜40.6万 km の間で変わるので、大きさは29.4′〜33.5′の間で変わります。'],
      mercury: ['水星は、地球より内側を回るので、月のように満ち欠けします。太陽の向こう側(外合のころ)では丸くて小さく、手前(内合のころ)では細くて大きくなります。', 'いつも太陽の近く(28°以内)にあるので、見られるのは、日の入りの後か、日の出の前の短い間だけです。'],
      venus: ['金星は、地球より内側を回るので、月のように満ち欠けします。太陽の向こう側(外合のころ)では丸くて小さく、手前(内合のころ)では細くて、6倍ほど大きくなります。', 'この変わり方は、ガリレオが望遠鏡で見つけ、1610年の12月に知らせました。金星が太陽のまわりを回っていることを示し、地球を中心に考えるプトレマイオスの説では説明できないものでした(地球が動いている証拠には、まだなりませんでした)。'],
      mars: ['火星は、地球より外側を回るので、三日月の形にはなりません。いちばん欠けるのは、太陽から90°離れるころで、それでも約84%が光って見えます。', '軌道がつぶれた楕円なので、衝のときの距離は、そのたびに変わります。大きいときは約25″、小さいときは約14″です。'],
      jupiter: ['木星は、いつもほとんど丸く見え、いちばん欠けるときでも、約99%が光ります。約10時間で1回りする速い自転のために、上下に約6%つぶれています。', '地球からの距離は、約1.6倍の間で変わり、大きさは30″〜50″の間で変わります。'],
      saturn: ['土星は、軸が傾いたまま太陽のまわりを回るので、輪の傾きが、約29年かけて、北の面、真横、南の面、真横と変わります。', '輪はとても薄いので、真横を向くと、ほとんど見えなくなります。前は2025年3月で、次は2038年から2039年です。'],
      uranus: ['天王星の大きさは、いちばん近いときでも約4″で、望遠鏡でも、小さな円盤にしか見えません。', '軸が横倒しのまま、約84年で太陽のまわりを回ります。2029〜2030年には、北緯82°のあたりが円盤の真ん中に来て、ほぼ北極の側から見ることになります。'],
      neptune: ['海王星の大きさは約2.3″で、望遠鏡でも、点に近い小さな円盤にしか見えません。光が届くまでに、約4時間かかります。'],
    }[kind];
  }

  private hours(kind: Seen): string[] {
    const first = kind === 'moon' ? '月は、満月のころには一晩中見え、上弦のころは夕方から真夜中まで、下弦のころは真夜中から明け方まで見えます。'
      : isInner(kind) ? `${BODIES[kind].name}は、いつも太陽の近くにあるので、日の入りの後の西の空か、日の出の前の東の空に見えます。太陽からいちばん離れる最大離角のころが、見つけやすい時期です。`
        : `${BODIES[kind].name}は、衝のころがいちばん見やすく、一晩中見え、真夜中ごろに、いちばん高くなります。合のころは、太陽と同じ方向になるので見えません。${kind === 'uranus' ? '暗いので、双眼鏡か望遠鏡で探します。' : kind === 'neptune' ? '肉眼では見えず、望遠鏡が要ります。' : ''}`;
    return [first, `「見える」は、地平線から${LEAST}°より高く、太陽が地平線の下6°より低いときとしました。暗い天王星と海王星は、空が真っ暗な間(太陽が18°より低いとき)です。月は、日の入りから日の出まで。昼の月は数えていません。`, '「見やすい時」は、見える間でいちばん高くなる時刻と、その方角と高さです。高さは、腕を伸ばしたにぎりこぶしの幅が、およそ10°です。10°より高いと、ずっと見やすくなります。'];
  }
}
